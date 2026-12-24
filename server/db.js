"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const util = require("util");

const scryptAsync = util.promisify(crypto.scrypt);

const DEFAULT_DB_PATH = process.env.DB_PATH || path.join(__dirname, "data", "db.json");
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_MATCHES = 2000;
const SCHEMA_VERSION = 5;
const TEMP_USERNAMES_TO_REMOVE = new Set([
	"tester_host",
	"tester_p2",
	"muse_test_p1",
	"muse_test_p2"
]);
const DEFAULT_ELO = 1000;
const ELO_FLOOR = 100;

const ELO_TIERS = [
	{ minElo: 1800, maxElo: null, name: "Master" },
	{ minElo: 1700, maxElo: 1799, name: "Immortal" },
	{ minElo: 1600, maxElo: 1699, name: "Ascendant" },
	{ minElo: 1500, maxElo: 1599, name: "Diamond" },
	{ minElo: 1400, maxElo: 1499, name: "Platinum" },
	{ minElo: 1300, maxElo: 1399, name: "Gold" },
	{ minElo: 1200, maxElo: 1299, name: "Silver" },
	{ minElo: 1100, maxElo: 1199, name: "Bronze" },
	{ minElo: 1000, maxElo: 1099, name: "Iron" },
	{ minElo: 0, maxElo: 999, name: "Rookie" }
];

const ELO_TIERS_ASC = [...ELO_TIERS].reverse();

const STAT_WEIGHTS = {
	longGoals: 3.5,
	shortGoals: 2.0,
	assists: 1.5,
	steals: 1.25,
	blocks: 0.8,
	rebounds: 0.5,
	turnovers: -1.0,
	ownGoals: -1.5
};

function emptyStats() {
	return {
		longGoals: 0,
		shortGoals: 0,
		rebounds: 0,
		assists: 0,
		steals: 0,
		blocks: 0,
		turnovers: 0,
		ownGoals: 0
	};
}

function normalizeStats(raw) {
	const s = raw && typeof raw === "object" ? raw : {};
	return {
		longGoals: Math.max(0, s.longGoals | 0),
		shortGoals: Math.max(0, s.shortGoals | 0),
		rebounds: Math.max(0, s.rebounds | 0),
		assists: Math.max(0, s.assists | 0),
		steals: Math.max(0, s.steals | 0),
		blocks: Math.max(0, s.blocks | 0),
		turnovers: Math.max(0, s.turnovers | 0),
		ownGoals: Math.max(0, s.ownGoals | 0)
	};
}

function computePerformanceScore(raw) {
	const s = normalizeStats(raw);
	const ps =
		s.longGoals * STAT_WEIGHTS.longGoals +
		s.shortGoals * STAT_WEIGHTS.shortGoals +
		s.blocks * STAT_WEIGHTS.blocks +
		s.assists * STAT_WEIGHTS.assists +
		s.steals * STAT_WEIGHTS.steals +
		s.rebounds * STAT_WEIGHTS.rebounds +
		s.turnovers * STAT_WEIGHTS.turnovers +
		s.ownGoals * STAT_WEIGHTS.ownGoals;
	return Math.round(ps * 100) / 100;
}

function getKFactorForElo(elo) {
	const r = Number.isFinite(elo) ? elo : DEFAULT_ELO;
	if (r < 1200) return 36;
	if (r < 1500) return 28;
	if (r < 1700) return 22;
	return 18;
}

function getTierByElo(elo) {
	const r = Math.max(ELO_FLOOR, Number.isFinite(elo) ? Math.round(elo) : DEFAULT_ELO);
	for (const tier of ELO_TIERS) {
		if (r >= tier.minElo) return tier.name;
	}
	return "Rookie";
}

function getEloTierProgress(elo) {
	const r = Math.max(ELO_FLOOR, Number.isFinite(elo) ? Math.round(elo) : DEFAULT_ELO);
	let currentIdx = 0;
	for (let i = 0; i < ELO_TIERS_ASC.length; i++) {
		if (r >= ELO_TIERS_ASC[i].minElo) currentIdx = i;
	}
	const cur = ELO_TIERS_ASC[currentIdx];
	const next = currentIdx + 1 < ELO_TIERS_ASC.length ? ELO_TIERS_ASC[currentIdx + 1] : null;
	return {
		name: cur.name,
		minElo: cur.minElo,
		nextTier: next
			? {
				name: next.name,
				minElo: next.minElo,
				eloNeeded: Math.max(0, next.minElo - r)
			}
			: null
	};
}

function calculateEloDelta({ winnerElo = DEFAULT_ELO, loserElo = DEFAULT_ELO, winnerStats = null, loserStats = null, forfeit = false }) {
	const rW = Math.max(ELO_FLOOR, Number.isFinite(winnerElo) ? Math.round(winnerElo) : DEFAULT_ELO);
	const rL = Math.max(ELO_FLOOR, Number.isFinite(loserElo) ? Math.round(loserElo) : DEFAULT_ELO);

	const expectedW = 1 / (1 + Math.pow(10, (rL - rW) / 400));

	// Base Elo delta in [10, 30]: equal Elo -> 20, favorite -> down to 10, underdog -> up to 30
	const rawW = 10 + 20 * (1 - expectedW);
	const rawL = -(10 + 20 * (1 - expectedW));

	const psW = computePerformanceScore(winnerStats);
	const psL = computePerformanceScore(loserStats);

	let deltaW;
	let deltaL;

	if (forfeit) {
		deltaW = Math.max(10, Math.min(30, Math.round(rawW)));
		deltaL = Math.min(-10, Math.max(-30, Math.round(rawL - 3)));
	} else {
		const dW = Math.tanh((psW - psL) / 20);
		const perfShiftW = dW >= 0 ? 5 * dW : 3 * dW;
		const perfShiftL = dW >= 0 ? -4 * dW : 4 * (-dW);
		deltaW = Math.max(10, Math.min(30, Math.round(rawW + perfShiftW)));
		deltaL = Math.min(-10, Math.max(-30, Math.round(rawL + perfShiftL)));
	}

	const newWinnerElo = Math.max(ELO_FLOOR, rW + deltaW);
	const newLoserElo = Math.max(ELO_FLOOR, rL + deltaL);

	return {
		winnerBefore: rW,
		winnerAfter: newWinnerElo,
		winnerDelta: newWinnerElo - rW,
		loserBefore: rL,
		loserAfter: newLoserElo,
		loserDelta: newLoserElo - rL,
		winnerPs: psW,
		loserPs: psL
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
			schemaVersion: SCHEMA_VERSION,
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
				this.data.schemaVersion = Number(parsed.schemaVersion) || 1;
				this.data.users = parsed.users && typeof parsed.users === "object" ? parsed.users : {};
				this.data.sessions = parsed.sessions && typeof parsed.sessions === "object" ? parsed.sessions : {};
				this.data.matches = Array.isArray(parsed.matches) ? parsed.matches : [];
			}
			if (this.data.schemaVersion !== SCHEMA_VERSION) {
				this._migrateSchema();
			} else {
				for (const user of Object.values(this.data.users)) {
					if (!Number.isFinite(user.elo)) user.elo = DEFAULT_ELO;
					user.stats = normalizeStats(user.stats);
				}
			}
			this._pruneExpiredSessions(false);
		} catch (err) {
			console.error("[DB] Failed to parse database, initializing empty store:", err.message);
			this.data = { schemaVersion: SCHEMA_VERSION, users: {}, sessions: {}, matches: [] };
			this._saveSync();
		}
	}

	_migrateSchema() {
		const prevVersion = Number(this.data.schemaVersion) || 1;
		if (prevVersion < 4) {
			const removedIds = new Set();
			for (const [id, user] of Object.entries(this.data.users)) {
				const lower = String(user?.usernameLower || user?.username || "").trim().toLowerCase();
				if (TEMP_USERNAMES_TO_REMOVE.has(lower)) {
					removedIds.add(id);
					delete this.data.users[id];
				}
			}

			if (removedIds.size > 0) {
				for (const [token, sess] of Object.entries(this.data.sessions)) {
					if (sess && removedIds.has(sess.userId)) {
						delete this.data.sessions[token];
					}
				}
				for (const user of Object.values(this.data.users)) {
					if (Array.isArray(user.friends)) {
						user.friends = user.friends.filter((id) => !removedIds.has(id));
					}
					if (Array.isArray(user.friendRequestsIn)) {
						user.friendRequestsIn = user.friendRequestsIn.filter((id) => !removedIds.has(id));
					}
					if (Array.isArray(user.friendRequestsOut)) {
						user.friendRequestsOut = user.friendRequestsOut.filter((id) => !removedIds.has(id));
					}
				}
			}

			const remainingCount = Object.keys(this.data.users).length;
			console.log(`[DB] Schema v4 migration: removed ${removedIds.size} temp account(s); resetting Elo, stats & match history for ${remainingCount} user(s)`);
			for (const user of Object.values(this.data.users)) {
				user.elo = DEFAULT_ELO;
				user.wins = 0;
				user.losses = 0;
				user.stats = emptyStats();
			}
			this.data.matches = [];
		}

		if (prevVersion < 5) {
			let userOgCleared = 0;
			let matchOgCleared = 0;
			for (const user of Object.values(this.data.users)) {
				if (!Number.isFinite(user.elo)) user.elo = DEFAULT_ELO;
				const stats = normalizeStats(user.stats);
				if (stats.ownGoals > 0) userOgCleared += stats.ownGoals;
				stats.ownGoals = 0;
				user.stats = stats;
			}
			for (const match of this.data.matches) {
				if (!match || typeof match !== "object") continue;
				const leftStats = normalizeStats(match.leftStats);
				const rightStats = normalizeStats(match.rightStats);
				if (leftStats.ownGoals > 0 || rightStats.ownGoals > 0) {
					matchOgCleared += leftStats.ownGoals + rightStats.ownGoals;
				}
				leftStats.ownGoals = 0;
				rightStats.ownGoals = 0;
				match.leftStats = leftStats;
				match.rightStats = rightStats;
				match.leftPs = computePerformanceScore(leftStats);
				match.rightPs = computePerformanceScore(rightStats);
			}
			console.log(`[DB] Schema v5 migration: reset ownGoals (${userOgCleared} profile OG, ${matchOgCleared} match history OG) and recomputed match PS`);
		}

		this.data.schemaVersion = SCHEMA_VERSION;
		this._dirty = true;
		this._saveSync();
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
		}, 500);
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
		const elo = Number.isFinite(user.elo) ? Math.max(ELO_FLOOR, Math.round(user.elo)) : DEFAULT_ELO;
		const stats = normalizeStats(user.stats);
		return {
			id: user.id,
			username: user.username,
			nickname: user.nickname,
			elo,
			wins,
			losses,
			winRate,
			tier: getTierByElo(elo),
			tierProgress: getEloTierProgress(elo),
			stats,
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
			elo: DEFAULT_ELO,
			wins: 0,
			losses: 0,
			stats: emptyStats(),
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

	recordMatch({
		leftUserId,
		leftName,
		rightUserId,
		rightName,
		leftScore,
		rightScore,
		winnerSide,
		winScore,
		forfeit = false,
		leftStats = null,
		rightStats = null
	}) {
		const leftUser = leftUserId ? this.data.users[leftUserId] : null;
		const rightUser = rightUserId ? this.data.users[rightUserId] : null;
		const cleanLeftStats = normalizeStats(leftStats);
		const cleanRightStats = normalizeStats(rightStats);
		const winnerIsLeft = winnerSide === "left";

		const leftEloBefore = Number.isFinite(leftUser?.elo) ? Math.round(leftUser.elo) : DEFAULT_ELO;
		const rightEloBefore = Number.isFinite(rightUser?.elo) ? Math.round(rightUser.elo) : DEFAULT_ELO;

		const eloCalc = calculateEloDelta({
			winnerElo: winnerIsLeft ? leftEloBefore : rightEloBefore,
			loserElo: winnerIsLeft ? rightEloBefore : leftEloBefore,
			winnerStats: winnerIsLeft ? cleanLeftStats : cleanRightStats,
			loserStats: winnerIsLeft ? cleanRightStats : cleanLeftStats,
			forfeit: Boolean(forfeit)
		});

		const leftEloAfter = winnerIsLeft ? eloCalc.winnerAfter : eloCalc.loserAfter;
		const leftEloDelta = winnerIsLeft ? eloCalc.winnerDelta : eloCalc.loserDelta;
		const rightEloAfter = winnerIsLeft ? eloCalc.loserAfter : eloCalc.winnerAfter;
		const rightEloDelta = winnerIsLeft ? eloCalc.loserDelta : eloCalc.winnerDelta;

		const addUserStats = (u, s) => {
			const cur = normalizeStats(u.stats);
			u.stats = {
				longGoals: cur.longGoals + s.longGoals,
				shortGoals: cur.shortGoals + s.shortGoals,
				rebounds: cur.rebounds + s.rebounds,
				assists: cur.assists + s.assists,
				steals: cur.steals + s.steals,
				blocks: cur.blocks + s.blocks,
				turnovers: cur.turnovers + s.turnovers,
				ownGoals: cur.ownGoals + s.ownGoals
			};
		};

		if (leftUser) {
			leftUser.elo = leftEloAfter;
			if (winnerIsLeft) leftUser.wins = (leftUser.wins | 0) + 1;
			else leftUser.losses = (leftUser.losses | 0) + 1;
			addUserStats(leftUser, cleanLeftStats);
		}
		if (rightUser) {
			rightUser.elo = rightEloAfter;
			if (!winnerIsLeft) rightUser.wins = (rightUser.wins | 0) + 1;
			else rightUser.losses = (rightUser.losses | 0) + 1;
			addUserStats(rightUser, cleanRightStats);
		}

		const leftPs = computePerformanceScore(cleanLeftStats);
		const rightPs = computePerformanceScore(cleanRightStats);

		const match = {
			id: crypto.randomUUID(),
			playedAt: Date.now(),
			ranked: true,
			leftUserId: leftUserId || null,
			leftName: sanitizeNickname(leftName, "Left"),
			rightUserId: rightUserId || null,
			rightName: sanitizeNickname(rightName, "Right"),
			leftScore: leftScore | 0,
			rightScore: rightScore | 0,
			winnerUserId: winnerIsLeft ? (leftUserId || null) : (rightUserId || null),
			winnerSide: winnerIsLeft ? "left" : "right",
			winScore: Math.max(1, winScore | 0),
			forfeit: Boolean(forfeit),
			leftStats: cleanLeftStats,
			rightStats: cleanRightStats,
			leftPs,
			rightPs,
			leftEloBefore,
			leftEloAfter,
			leftEloDelta,
			rightEloBefore,
			rightEloAfter,
			rightEloDelta
		};

		this.data.matches.unshift(match);
		if (this.data.matches.length > MAX_MATCHES) {
			this.data.matches.length = MAX_MATCHES;
		}
		this._scheduleSave();

		return {
			match,
			eloResult: {
				left: {
					userId: leftUserId || null,
					before: leftEloBefore,
					after: leftEloAfter,
					delta: leftEloDelta,
					tierBefore: getTierByElo(leftEloBefore),
					tierAfter: getTierByElo(leftEloAfter),
					ps: leftPs
				},
				right: {
					userId: rightUserId || null,
					before: rightEloBefore,
					after: rightEloAfter,
					delta: rightEloDelta,
					tierBefore: getTierByElo(rightEloBefore),
					tierAfter: getTierByElo(rightEloAfter),
					ps: rightPs
				}
			}
		};
	}

	getUserHistory(userId, limit = 30) {
		const items = [];
		for (const m of this.data.matches) {
			if (m.leftUserId !== userId && m.rightUserId !== userId) continue;
			const isLeft = m.leftUserId === userId;
			items.push({
				id: m.id,
				playedAt: m.playedAt,
				ranked: m.ranked !== false,
				yourSide: isLeft ? "left" : "right",
				yourScore: isLeft ? m.leftScore : m.rightScore,
				oppScore: isLeft ? m.rightScore : m.leftScore,
				oppName: isLeft ? m.rightName : m.leftName,
				oppUserId: isLeft ? m.rightUserId : m.leftUserId,
				won: isLeft ? m.winnerSide === "left" : m.winnerSide === "right",
				winScore: m.winScore,
				forfeit: Boolean(m.forfeit),
				yourStats: normalizeStats(isLeft ? m.leftStats : m.rightStats),
				oppStats: normalizeStats(isLeft ? m.rightStats : m.leftStats),
				yourPs: isLeft ? (m.leftPs ?? 0) : (m.rightPs ?? 0),
				eloBefore: isLeft ? (m.leftEloBefore ?? DEFAULT_ELO) : (m.rightEloBefore ?? DEFAULT_ELO),
				eloAfter: isLeft ? (m.leftEloAfter ?? DEFAULT_ELO) : (m.rightEloAfter ?? DEFAULT_ELO),
				eloDelta: isLeft ? (m.leftEloDelta ?? 0) : (m.rightEloDelta ?? 0)
			});
			if (items.length >= limit) break;
		}
		return items;
	}

	_getSortedLeaderboardRows() {
		return Object.values(this.data.users)
			.map((u) => {
				const wins = u.wins | 0;
				const losses = u.losses | 0;
				const total = wins + losses;
				const winRate = total > 0 ? wins / total : 0;
				const elo = Number.isFinite(u.elo) ? Math.max(ELO_FLOOR, Math.round(u.elo)) : DEFAULT_ELO;
				return {
					id: u.id,
					username: u.username,
					nickname: u.nickname,
					elo,
					wins,
					losses,
					winRatePct: Math.round(winRate * 100),
					_winRate: winRate,
					createdAt: u.createdAt,
					tier: getTierByElo(elo)
				};
			})
			.sort((a, b) => {
				if (b.elo !== a.elo) return b.elo - a.elo;
				if (b.wins !== a.wins) return b.wins - a.wins;
				if (Math.abs(b._winRate - a._winRate) > 1e-6) return b._winRate - a._winRate;
				if (a.losses !== b.losses) return a.losses - b.losses;
				return a.createdAt - b.createdAt;
			});
	}

	getLeaderboard(limit = 50, viewerUserId = null) {
		const sorted = this._getSortedLeaderboardRows();

		let me = null;
		const top = [];
		for (let i = 0; i < sorted.length; i++) {
			const entry = {
				rank: i + 1,
				id: sorted[i].id,
				username: sorted[i].username,
				nickname: sorted[i].nickname,
				elo: sorted[i].elo,
				wins: sorted[i].wins,
				losses: sorted[i].losses,
				winRate: sorted[i].winRatePct,
				tier: sorted[i].tier
			};
			if (i < limit) top.push(entry);
			if (viewerUserId && entry.id === viewerUserId) {
				const prog = getEloTierProgress(sorted[i].elo);
				me = {
					...entry,
					tierMinElo: prog.minElo,
					nextTier: prog.nextTier
				};
			}
		}
		return { top, me, tiers: ELO_TIERS_ASC };
	}

	getUserProfile(targetUserId, viewerUserId = null, onlinePresenceResolver = null) {
		const user = this.data.users[targetUserId];
		if (!user) return null;
		const pub = this.getPublicUser(user);
		const sorted = this._getSortedLeaderboardRows();
		const rankIdx = sorted.findIndex((r) => r.id === targetUserId);
		const presence = onlinePresenceResolver ? onlinePresenceResolver(targetUserId) : null;

		let friendStatus = "none";
		if (viewerUserId) {
			if (viewerUserId === targetUserId) {
				friendStatus = "self";
			} else {
				const viewer = this.data.users[viewerUserId];
				if (viewer?.friends?.includes(targetUserId)) friendStatus = "friends";
				else if (viewer?.friendRequestsOut?.includes(targetUserId)) friendStatus = "outgoing";
				else if (viewer?.friendRequestsIn?.includes(targetUserId)) friendStatus = "incoming";
			}
		}

		return {
			user: {
				...pub,
				rank: rankIdx >= 0 ? rankIdx + 1 : null,
				totalPlayers: sorted.length,
				online: Boolean(presence?.online),
				countryCode: presence?.countryCode || "",
				flag: presence?.flag || ""
			},
			friendStatus,
			history: this.getUserHistory(targetUserId, 20)
		};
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
			friends: (user.friends || []).map(mapEntry).filter(Boolean).sort((a, b) => Number(b.online) - Number(a.online) || (b.elo - a.elo)),
			incoming: (user.friendRequestsIn || []).map(mapEntry).filter(Boolean),
			outgoing: (user.friendRequestsOut || []).map(mapEntry).filter(Boolean)
		};
	}
}

module.exports = {
	JsonStore,
	DEFAULT_ELO,
	ELO_FLOOR,
	ELO_TIERS,
	ELO_TIERS_ASC,
	STAT_WEIGHTS,
	emptyStats,
	normalizeStats,
	computePerformanceScore,
	calculateEloDelta,
	getTierByElo,
	getEloTierProgress,
	sanitizeUsername,
	sanitizeNickname
};
