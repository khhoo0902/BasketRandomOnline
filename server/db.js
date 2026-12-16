"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const util = require("util");

const scryptAsync = util.promisify(crypto.scrypt);

const DEFAULT_DB_PATH = process.env.DB_PATH || path.join(__dirname, "data", "db.json");
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_MATCHES = 2000;

const TIERS = [
	{ minWins: 60, name: "Master" },
	{ minWins: 40, name: "Diamond" },
	{ minWins: 25, name: "Platinum" },
	{ minWins: 15, name: "Gold" },
	{ minWins: 8, name: "Silver" },
	{ minWins: 3, name: "Bronze" },
	{ minWins: 0, name: "Rookie" }
];

const TIERS_ASC = [...TIERS].reverse();

function getTier(wins) {
	const w = Math.max(0, wins | 0);
	for (const tier of TIERS) {
		if (w >= tier.minWins) return tier.name;
	}
	return "Rookie";
}

function getTierProgress(wins) {
	const w = Math.max(0, wins | 0);
	let currentIdx = 0;
	for (let i = 0; i < TIERS_ASC.length; i++) {
		if (w >= TIERS_ASC[i].minWins) currentIdx = i;
	}
	const cur = TIERS_ASC[currentIdx];
	const next = currentIdx + 1 < TIERS_ASC.length ? TIERS_ASC[currentIdx + 1] : null;
	return {
		name: cur.name,
		minWins: cur.minWins,
		nextTier: next
			? {
				name: next.name,
				minWins: next.minWins,
				winsNeeded: Math.max(0, next.minWins - w)
			}
			: null
	};
}

function sanitizeUsername(raw) {
	return String(raw || "").trim();
}

function validateUsername(username) {
	if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
		return "Username must be 3-20 characters using letters, numbers, or _.";
	}
	return "";
}

function sanitizeNickname(raw, fallback = "") {
	const collapsed = String(raw || "").replace(/\s+/g, " ").trim();
	const sliced = Array.from(collapsed).slice(0, 16).join("").trim();
	return sliced || fallback;
}

function validateNickname(nickname) {
	const clean = sanitizeNickname(nickname, "");
	const len = Array.from(clean).length;
	if (len < 1 || len > 16) {
		return "Nickname must be 1-16 characters.";
	}
	return "";
}

function validatePassword(password) {
	const pw = String(password || "");
	if (pw.length < 6 || pw.length > 64) {
		return "Password must be 6-64 characters.";
	}
	return "";
}

async function hashPasswordAsync(password, salt) {
	const buf = await scryptAsync(String(password), String(salt), 64);
	return buf.toString("hex");
}

async function verifyPasswordAsync(password, salt, expectedHex) {
	try {
		const computed = await scryptAsync(String(password), String(salt), 64);
		const expected = Buffer.from(String(expectedHex), "hex");
		if (computed.length !== expected.length) return false;
		return crypto.timingSafeEqual(computed, expected);
	} catch (_) {
		return false;
	}
}

class JsonStore {
	constructor(dbPath = DEFAULT_DB_PATH) {
		this.dbPath = path.resolve(dbPath);
		this.data = {
			users: {},
			sessions: {},
			matches: []
		};
		this._dirty = false;
		this._saving = false;
		this._saveTimer = null;
		this._load();
	}

	_load() {
		const dir = path.dirname(this.dbPath);
		fs.mkdirSync(dir, { recursive: true });
		if (!fs.existsSync(this.dbPath)) {
			this._saveSync();
			return;
		}
		try {
			const raw = fs.readFileSync(this.dbPath, "utf8");
			const parsed = JSON.parse(raw);
			if (parsed && typeof parsed === "object") {
				this.data.users = parsed.users && typeof parsed.users === "object" ? parsed.users : {};
				this.data.sessions = parsed.sessions && typeof parsed.sessions === "object" ? parsed.sessions : {};
				this.data.matches = Array.isArray(parsed.matches) ? parsed.matches : [];
			}
			this._pruneExpiredSessions(false);
		} catch (err) {
			console.error("[DB] Failed to parse database, initializing empty store:", err.message);
			this.data = { users: {}, sessions: {}, matches: [] };
			this._saveSync();
		}
	}

	_saveSync() {
		const dir = path.dirname(this.dbPath);
		fs.mkdirSync(dir, { recursive: true });
		const tmpPath = `${this.dbPath}.tmp`;
		fs.writeFileSync(tmpPath, JSON.stringify(this.data), "utf8");
		fs.renameSync(tmpPath, this.dbPath);
	}

	_scheduleSave() {
		this._dirty = true;
		if (this._saving || this._saveTimer) return;
		this._saveTimer = setTimeout(() => {
			this._saveTimer = null;
			this._flushAsync();
		}, 50);
		if (typeof this._saveTimer.unref === "function") {
			this._saveTimer.unref();
		}
	}

	async _flushAsync() {
		if (this._saving || !this._dirty) return;
		this._saving = true;
		try {
			while (this._dirty) {
				this._dirty = false;
				const dir = path.dirname(this.dbPath);
				await fs.promises.mkdir(dir, { recursive: true });
				const tmpPath = `${this.dbPath}.tmp`;
				const payload = JSON.stringify(this.data);
				await fs.promises.writeFile(tmpPath, payload, "utf8");
				await fs.promises.rename(tmpPath, this.dbPath);
			}
		} catch (err) {
			console.error("[DB] Async save failed:", err.message);
		} finally {
			this._saving = false;
			if (this._dirty && !this._saveTimer) {
				this._scheduleSave();
			}
		}
	}

	flushSync() {
		if (this._saveTimer) {
			clearTimeout(this._saveTimer);
			this._saveTimer = null;
		}
		if (!this._dirty && fs.existsSync(this.dbPath)) return;
		this._dirty = false;
		this._saveSync();
	}

	_pruneExpiredSessions(saveIfChanged = true) {
		const now = Date.now();
		let changed = false;
		for (const [token, sess] of Object.entries(this.data.sessions)) {
			if (!sess || !this.data.users[sess.userId] || now - (sess.lastUsedAt || sess.createdAt || 0) > SESSION_TTL_MS) {
				delete this.data.sessions[token];
				changed = true;
			}
		}
		if (changed && saveIfChanged) this._scheduleSave();
	}

	_findUserByUsernameLower(usernameLower) {
		for (const user of Object.values(this.data.users)) {
			if (user.usernameLower === usernameLower) return user;
		}
		return null;
	}

	getPublicUser(userOrId) {
		const user = typeof userOrId === "string" ? this.data.users[userOrId] : userOrId;
		if (!user) return null;
		const wins = user.wins | 0;
		const losses = user.losses | 0;
		const total = wins + losses;
		const winRate = total > 0 ? Math.round((wins / total) * 100) : 0;
		return {
			id: user.id,
			username: user.username,
			nickname: user.nickname,
			wins,
			losses,
			winRate,
			tier: getTier(wins),
			createdAt: user.createdAt
		};
	}

	_createSession(userId) {
		this._pruneExpiredSessions(false);
		const token = crypto.randomBytes(32).toString("hex");
		const now = Date.now();
		this.data.sessions[token] = {
			userId,
			createdAt: now,
			lastUsedAt: now
		};
		this._scheduleSave();
		return token;
	}

	async registerUser({ username, nickname, password }) {
		const cleanUsername = sanitizeUsername(username);
		const uErr = validateUsername(cleanUsername);
		if (uErr) return { ok: false, status: 400, error: uErr };

		const cleanNickname = sanitizeNickname(nickname, "");
		const nErr = validateNickname(cleanNickname);
		if (nErr) return { ok: false, status: 400, error: nErr };

		const pErr = validatePassword(password);
		if (pErr) return { ok: false, status: 400, error: pErr };

		const lower = cleanUsername.toLowerCase();
		if (this._findUserByUsernameLower(lower)) {
			return { ok: false, status: 409, error: "Username is already taken." };
		}

		const id = crypto.randomUUID();
		const salt = crypto.randomBytes(16).toString("hex");
		const passwordHash = await hashPasswordAsync(password, salt);
		if (this._findUserByUsernameLower(lower)) {
			return { ok: false, status: 409, error: "Username is already taken." };
		}
		const user = {
			id,
			username: cleanUsername,
			usernameLower: lower,
			nickname: cleanNickname,
			passwordHash,
			passwordSalt: salt,
			wins: 0,
			losses: 0,
			createdAt: Date.now(),
			friends: [],
			friendRequestsIn: [],
			friendRequestsOut: []
		};
		this.data.users[id] = user;
		const token = this._createSession(id);
		return {
			ok: true,
			token,
			user: this.getPublicUser(user)
		};
	}

	async loginUser({ username, password }) {
		const cleanUsername = sanitizeUsername(username);
		if (!cleanUsername || !password) {
			return { ok: false, status: 400, error: "Enter username and password." };
		}
		const user = this._findUserByUsernameLower(cleanUsername.toLowerCase());
		if (!user || !(await verifyPasswordAsync(password, user.passwordSalt, user.passwordHash))) {
			return { ok: false, status: 401, error: "Invalid username or password." };
		}
		const token = this._createSession(user.id);
		return {
			ok: true,
			token,
			user: this.getPublicUser(user)
		};
	}

	logoutToken(token) {
		if (!token || !this.data.sessions[token]) return false;
		delete this.data.sessions[token];
		this._scheduleSave();
		return true;
	}

	getUserByToken(token) {
		if (!token) return null;
		const sess = this.data.sessions[String(token)];
		if (!sess) return null;
		const now = Date.now();
		if (now - (sess.lastUsedAt || sess.createdAt || 0) > SESSION_TTL_MS) {
			delete this.data.sessions[String(token)];
			this._scheduleSave();
			return null;
		}
		const user = this.data.users[sess.userId];
		if (!user) {
			delete this.data.sessions[String(token)];
			this._scheduleSave();
			return null;
		}
		if (now - (sess.lastUsedAt || 0) > 60 * 60 * 1000) {
			sess.lastUsedAt = now;
			this._scheduleSave();
		}
		return this.getPublicUser(user);
	}

	updateNickname(userId, nickname) {
		const user = this.data.users[userId];
		if (!user) return { ok: false, status: 404, error: "Account not found." };
		const cleanNickname = sanitizeNickname(nickname, "");
		const nErr = validateNickname(cleanNickname);
		if (nErr) return { ok: false, status: 400, error: nErr };
		user.nickname = cleanNickname;
		this._scheduleSave();
		return { ok: true, user: this.getPublicUser(user) };
	}

	recordMatch({ leftUserId, leftName, rightUserId, rightName, leftScore, rightScore, winnerUserId, winnerSide, winScore, forfeit = false }) {
		if (leftUserId && this.data.users[leftUserId]) {
			if (winnerSide === "left") this.data.users[leftUserId].wins = (this.data.users[leftUserId].wins | 0) + 1;
			else this.data.users[leftUserId].losses = (this.data.users[leftUserId].losses | 0) + 1;
		}
		if (rightUserId && this.data.users[rightUserId]) {
			if (winnerSide === "right") this.data.users[rightUserId].wins = (this.data.users[rightUserId].wins | 0) + 1;
			else this.data.users[rightUserId].losses = (this.data.users[rightUserId].losses | 0) + 1;
		}

		const match = {
			id: crypto.randomUUID(),
			playedAt: Date.now(),
			leftUserId: leftUserId || null,
			leftName: sanitizeNickname(leftName, "Left"),
			rightUserId: rightUserId || null,
			rightName: sanitizeNickname(rightName, "Right"),
			leftScore: leftScore | 0,
			rightScore: rightScore | 0,
			winnerUserId: winnerUserId || null,
			winnerSide: winnerSide === "left" ? "left" : "right",
			winScore: Math.max(1, winScore | 0),
			forfeit: Boolean(forfeit)
		};

		this.data.matches.unshift(match);
		if (this.data.matches.length > MAX_MATCHES) {
			this.data.matches.length = MAX_MATCHES;
		}
		this._scheduleSave();
		return match;
	}

	getUserHistory(userId, limit = 30) {
		const items = [];
		for (const m of this.data.matches) {
			if (m.leftUserId !== userId && m.rightUserId !== userId) continue;
			const isLeft = m.leftUserId === userId;
			items.push({
				id: m.id,
				playedAt: m.playedAt,
				yourSide: isLeft ? "left" : "right",
				yourScore: isLeft ? m.leftScore : m.rightScore,
				oppScore: isLeft ? m.rightScore : m.leftScore,
				oppName: isLeft ? m.rightName : m.leftName,
				won: isLeft ? m.winnerSide === "left" : m.winnerSide === "right",
				winScore: m.winScore,
				forfeit: Boolean(m.forfeit)
			});
			if (items.length >= limit) break;
		}
		return items;
	}

	getLeaderboard(limit = 50, viewerUserId = null) {
		const sorted = Object.values(this.data.users)
			.map((u) => {
				const wins = u.wins | 0;
				const losses = u.losses | 0;
				const total = wins + losses;
				const winRate = total > 0 ? wins / total : 0;
				return {
					id: u.id,
					username: u.username,
					nickname: u.nickname,
					wins,
					losses,
					winRatePct: Math.round(winRate * 100),
					_winRate: winRate,
					createdAt: u.createdAt,
					tier: getTier(wins)
				};
			})
			.sort((a, b) => {
				if (Math.abs(b._winRate - a._winRate) > 1e-6) return b._winRate - a._winRate;
				if (b.wins !== a.wins) return b.wins - a.wins;
				if (a.losses !== b.losses) return a.losses - b.losses;
				return a.createdAt - b.createdAt;
			});

		let me = null;
		const top = [];
		for (let i = 0; i < sorted.length; i++) {
			const entry = {
				rank: i + 1,
				id: sorted[i].id,
				username: sorted[i].username,
				nickname: sorted[i].nickname,
				wins: sorted[i].wins,
				losses: sorted[i].losses,
				winRate: sorted[i].winRatePct,
				tier: sorted[i].tier
			};
			if (i < limit) top.push(entry);
			if (viewerUserId && entry.id === viewerUserId) {
				const prog = getTierProgress(sorted[i].wins);
				me = {
					...entry,
					tierMinWins: prog.minWins,
					nextTier: prog.nextTier
				};
			}
		}
		return { top, me, tiers: TIERS_ASC };
	}

	getFriendIds(userId) {
		const user = this.data.users[userId];
		if (!user) return [];
		return Array.isArray(user.friends) ? [...user.friends] : [];
	}

	areFriends(userIdA, userIdB) {
		const user = this.data.users[userIdA];
		if (!user || !Array.isArray(user.friends)) return false;
		return user.friends.includes(userIdB);
	}

	sendFriendRequest(fromUserId, targetUsername) {
		const fromUser = this.data.users[fromUserId];
		if (!fromUser) return { ok: false, status: 401, error: "Sign in required." };
		const cleanTarget = sanitizeUsername(targetUsername).toLowerCase();
		if (!cleanTarget) return { ok: false, status: 400, error: "Enter a username." };
		const target = this._findUserByUsernameLower(cleanTarget);
		if (!target) return { ok: false, status: 404, error: "Player not found." };
		if (target.id === fromUser.id) return { ok: false, status: 400, error: "Cannot add yourself." };

		fromUser.friends = fromUser.friends || [];
		fromUser.friendRequestsIn = fromUser.friendRequestsIn || [];
		fromUser.friendRequestsOut = fromUser.friendRequestsOut || [];
		target.friends = target.friends || [];
		target.friendRequestsIn = target.friendRequestsIn || [];
		target.friendRequestsOut = target.friendRequestsOut || [];

		if (fromUser.friends.includes(target.id)) {
			return { ok: false, status: 409, error: "Already friends." };
		}

		// Auto-accept if target already sent us a request
		if (fromUser.friendRequestsIn.includes(target.id)) {
			return this.respondFriendRequest(fromUser.id, target.id, true);
		}

		if (!fromUser.friendRequestsOut.includes(target.id)) {
			fromUser.friendRequestsOut.push(target.id);
		}
		if (!target.friendRequestsIn.includes(fromUser.id)) {
			target.friendRequestsIn.push(fromUser.id);
		}
		this._scheduleSave();
		return {
			ok: true,
			status: "pending",
			targetId: target.id,
			targetUser: this.getPublicUser(target)
		};
	}

	respondFriendRequest(userId, requesterId, accept) {
		const user = this.data.users[userId];
		const requester = this.data.users[requesterId];
		if (!user || !requester) {
			return { ok: false, status: 404, error: "Player not found." };
		}
		user.friends = user.friends || [];
		user.friendRequestsIn = (user.friendRequestsIn || []).filter((id) => id !== requesterId);
		requester.friends = requester.friends || [];
		requester.friendRequestsOut = (requester.friendRequestsOut || []).filter((id) => id !== userId);

		if (accept) {
			if (!user.friends.includes(requesterId)) user.friends.push(requesterId);
			if (!requester.friends.includes(userId)) requester.friends.push(userId);
		}
		this._scheduleSave();
		return {
			ok: true,
			accepted: Boolean(accept),
			requesterId
		};
	}

	removeFriend(userId, targetId) {
		const user = this.data.users[userId];
		if (!user) return { ok: false, status: 404, error: "Account not found." };
		const target = this.data.users[targetId];
		user.friends = (user.friends || []).filter((id) => id !== targetId);
		user.friendRequestsIn = (user.friendRequestsIn || []).filter((id) => id !== targetId);
		user.friendRequestsOut = (user.friendRequestsOut || []).filter((id) => id !== targetId);
		if (target) {
			target.friends = (target.friends || []).filter((id) => id !== userId);
			target.friendRequestsIn = (target.friendRequestsIn || []).filter((id) => id !== userId);
			target.friendRequestsOut = (target.friendRequestsOut || []).filter((id) => id !== userId);
		}
		this._scheduleSave();
		return { ok: true };
	}

	getFriendsOverview(userId, onlinePresenceResolver = null) {
		const user = this.data.users[userId];
		if (!user) return { friends: [], incoming: [], outgoing: [] };

		const mapEntry = (id) => {
			const u = this.data.users[id];
			if (!u) return null;
			const pub = this.getPublicUser(u);
			const presence = onlinePresenceResolver ? onlinePresenceResolver(id) : null;
			return {
				...pub,
				online: Boolean(presence?.online),
				countryCode: presence?.countryCode || "",
				flag: presence?.flag || "",
				device: presence?.device || "",
				inRoomPin: presence?.roomPin || ""
			};
		};

		return {
			friends: (user.friends || []).map(mapEntry).filter(Boolean).sort((a, b) => Number(b.online) - Number(a.online) || b.wins - a.wins),
			incoming: (user.friendRequestsIn || []).map(mapEntry).filter(Boolean),
			outgoing: (user.friendRequestsOut || []).map(mapEntry).filter(Boolean)
		};
	}
}

module.exports = {
	JsonStore,
	TIERS,
	TIERS_ASC,
	getTier,
	getTierProgress,
	sanitizeUsername,
	sanitizeNickname
};
