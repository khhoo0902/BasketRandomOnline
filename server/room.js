"use strict";

const crypto = require("crypto");
const { acquireHeadlessGame, releaseHeadlessGame } = require("./c3-headless");
const { computePerformanceScore } = require("./db");
const {
	MSG_INPUT,
	MSG_PING,
	MSG_PONG,
	STATE_PACKET_BYTES,
	packStateBuffer,
	decodeInputBuffer,
	decodePingClientRtt
} = require("./protocol");

const FRAME_MS = 1000 / 60;
const MAX_SPECTATORS = 6;
const SEAT_KEYS = ["redFront", "redBack", "blueFront", "blueBack"];
const RED_SEATS = ["redFront", "redBack"];
const BLUE_SEATS = ["blueFront", "blueBack"];

const VALID_CHARS = new Set([-1, 0, 1, 2]);
const VALID_ARMS = new Set([0, 1, 2]);
const VALID_COURTS = new Set([0, 1, 2, 3]);
const VALID_BALLS = new Set([-1, 0, 1, 2]);
const VALID_HOOPS = new Set([-1, 0, 1, 2]);

// Original Construct 3 bonusEvent probabilities
const CHAR_WEIGHTS = { [-1]: 12, 2: 2, 0: 1, 1: 1 };
const BALL_WEIGHTS = { [-1]: 3, 0: 1, 1: 1, 2: 1 };
const HOOP_WEIGHTS = { [-1]: 6, 0: 1, 1: 1, 2: 1 };
const ARM_WEIGHTS = { 0: 4, 1: 1, 2: 1 };
const COURT_WEIGHTS = { 0: 2, 1: 1, 2: 1, 3: 1 };

const DEFAULT_SETTINGS = {
	winScore: 5,
	halftimeSwap: false,
	chars: [-1, 0, 1, 2],
	arms: [0, 1, 2],
	courts: [0, 1, 2, 3],
	balls: [-1, 0, 1, 2],
	hoops: [-1, 0, 1, 2]
};

const RANKED_SETTINGS = {
	winScore: 10,
	halftimeSwap: true,
	chars: [-1, 0, 1, 2],
	arms: [0, 1, 2],
	courts: [0, 1, 2, 3],
	balls: [-1, 0, 1, 2],
	hoops: [-1, 0, 1, 2]
};

const ALLOWED_EMOTES = new Set(["😂", "🔥", "👏", "😱", "😭", "😎", "🏀", "GG"]);

function sanitizeName(raw, fallback) {
	const collapsed = String(raw || "").replace(/\s+/g, " ").trim();
	const sliced = Array.from(collapsed).slice(0, 16).join("").trim();
	return sliced || fallback;
}

function sanitizeArrayPool(rawArr, validSet, fallbackArr) {
	if (!Array.isArray(rawArr)) return [...fallbackArr];
	const out = [];
	for (const val of rawArr) {
		const n = Number(val);
		if (Number.isInteger(n) && validSet.has(n) && !out.includes(n)) {
			out.push(n);
		}
	}
	return out.length > 0 ? out : [...fallbackArr];
}

function sanitizeSettings(raw, prev = DEFAULT_SETTINGS) {
	const src = raw && typeof raw === "object" ? raw : {};
	let winScore = parseInt(src.winScore ?? prev.winScore, 10);
	if (!Number.isFinite(winScore)) winScore = prev.winScore || 5;
	winScore = Math.max(1, Math.min(20, winScore));

	return {
		winScore,
		halftimeSwap: src.halftimeSwap !== undefined ? Boolean(src.halftimeSwap) : Boolean(prev.halftimeSwap),
		chars: src.chars !== undefined ? sanitizeArrayPool(src.chars, VALID_CHARS, prev.chars) : [...prev.chars],
		arms: src.arms !== undefined ? sanitizeArrayPool(src.arms, VALID_ARMS, prev.arms) : [...prev.arms],
		courts: src.courts !== undefined ? sanitizeArrayPool(src.courts, VALID_COURTS, prev.courts) : [...prev.courts],
		balls: src.balls !== undefined ? sanitizeArrayPool(src.balls, VALID_BALLS, prev.balls) : [...prev.balls],
		hoops: src.hoops !== undefined ? sanitizeArrayPool(src.hoops, VALID_HOOPS, prev.hoops) : [...prev.hoops]
	};
}

function pickWeighted(arr, weightMap) {
	if (!arr || arr.length === 0) return undefined;
	if (arr.length === 1) return arr[0];
	let total = 0;
	for (let i = 0; i < arr.length; i++) {
		total += weightMap[arr[i]] || 1;
	}
	let r = crypto.randomInt(0, total);
	for (let i = 0; i < arr.length; i++) {
		r -= weightMap[arr[i]] || 1;
		if (r < 0) return arr[i];
	}
	return arr[arr.length - 1];
}

function sanitizePlayerMeta(raw, fallbackName) {
	const m = raw && typeof raw === "object" ? raw : {};
	const cc = String(m.countryCode || "").trim().toUpperCase();
	return {
		name: sanitizeName(m.name, fallbackName),
		userId: m.userId ? String(m.userId) : null,
		username: m.username ? String(m.username) : "",
		countryCode: /^[A-Z]{2}$/.test(cc) ? cc : "",
		flag: String(m.flag || "🌐"),
		device: m.device === "Mobile" ? "Mobile" : "Desktop",
		rttMs: Math.max(0, Math.min(9999, Number(m.rttMs) || 0)),
		elo: Number.isFinite(Number(m.elo)) ? Math.round(Number(m.elo)) : 1000,
		wins: m.wins | 0,
		losses: m.losses | 0,
		tier: String(m.tier || "Guest")
	};
}

class GameRoom {
	constructor(pin, rootDir, callbacks = {}) {
		this.pin = pin;
		this.rootDir = rootDir;
		this.onClose = typeof callbacks === "function" ? callbacks : callbacks.onClose;
		this.onStateChange = typeof callbacks === "object" ? callbacks.onStateChange : null;
		this.onMatchComplete = typeof callbacks === "object" ? callbacks.onMatchComplete : null;
		this.onDetachSocket = typeof callbacks === "object" ? callbacks.onDetachSocket : null;

		this.hostWs = null;
		this.members = new Map(); // ws -> member
		this.seats = {
			redFront: null,
			redBack: null,
			blueFront: null,
			blueBack: null
		};

		this.phase = "waiting"; // "waiting" | "room" | "playing" | "gameover"
		this.closed = false;

		this.ranked = false;
		this.isPrivate = false;
		this.customSettings = sanitizeSettings(DEFAULT_SETTINGS);
		this.swapTeams = false; // false: Red=Left, Blue=Right; true: Blue=Left, Red=Right
		this.redOrderFlipped = false;
		this.blueOrderFlipped = false;
		this.pendingFlipSide = null;
		this.halftimeSwapped = false;
		this.pendingHalftimeSwap = false;
		this.halftimeFreezeUntilMs = 0;

		this.headlessGame = null;
		this.roundId = 0;
		this.roundTicks = 0;
		this.currentSeed = 0;
		this.currentRoundConfig = null;
		this.stateTick = 0;
		this.simTickCount = 0;
		this.prevP1Score = 0;
		this.prevP2Score = 0;
		this.goalBroadcastSentForRound = false;
		this.roundActiveStarted = false;
		this.roundEndedOutOfBounds = false;
		this.matchOverSent = false;
		this.goalTimerStartMs = 0;
		this.pendingNextRound = false;
		this.halftimeFreezeUntilMs = 0;
		this._cachedSides = null;
		this._anyAway = false;
		this._inputsDirty = true;

		this.loopTimer = null;
		this.loopRunning = false;
		this.latencyTimer = null;
		this.nextFrameMs = 0;
		this.lastActivityMs = Date.now();
		this.startingMatch = false;

		this.stateBufs = Array.from({ length: 4 }, () => Buffer.allocUnsafe(STATE_PACKET_BYTES));
		this.stateBufIdx = 0;
		this.pongBuf = Buffer.allocUnsafe(6);
	}

	touch() {
		this.lastActivityMs = Date.now();
	}

	isPlaying() {
		return (this.phase === "playing" || this.phase === "gameover") && !this.closed;
	}

	hasUserId(userId, excludeWs = null) {
		if (!userId) return false;
		for (const m of this.members.values()) {
			if (excludeWs && m.ws === excludeWs) continue;
			if (m.meta?.userId && m.meta.userId === userId) return true;
		}
		return false;
	}

	getEffectiveSettings() {
		return this.ranked ? RANKED_SETTINGS : this.customSettings;
	}

	getSeatedPlayers() {
		const out = [];
		for (const k of SEAT_KEYS) {
			if (this.seats[k]) out.push(this.seats[k]);
		}
		return out;
	}

	getTeamMembers() {
		const red = RED_SEATS.map((k) => this.seats[k]).filter(Boolean);
		const blue = BLUE_SEATS.map((k) => this.seats[k]).filter(Boolean);
		return { red, blue };
	}

	getPlayerCount() {
		let count = 0;
		for (const k of SEAT_KEYS) {
			if (this.seats[k]) count++;
		}
		return count;
	}

	getMaxPlayers() {
		return this.ranked ? 2 : 4;
	}

	getMatchFormat() {
		const { red, blue } = this.getTeamMembers();
		if (red.length === 0 || blue.length === 0) return null;
		if (red.length === 1 && blue.length === 1) return "1v1";
		if (red.length === 2 && blue.length === 2) return "2v2";
		return "1v2";
	}

	getSeatKey(member) {
		if (!member) return null;
		for (const k of SEAT_KEYS) {
			if (this.seats[k] === member) return k;
		}
		return null;
	}

	getSpectators() {
		const out = [];
		for (const m of this.members.values()) {
			if (m.seat === "spectate") out.push(m);
		}
		return out;
	}

	_getHostMember() {
		return this.hostWs ? this.members.get(this.hostWs) || null : null;
	}

	_updatePhaseFromSlots() {
		if (this.phase === "playing" || this.phase === "gameover") return;
		this.phase = this.getMatchFormat() ? "room" : "waiting";
	}

	_findAutoPlaySeat(isGuest) {
		if (this.ranked && isGuest) return null;

		const { red, blue } = this.getTeamMembers();
		const redOpen = this.ranked
			? (!this.seats.redFront ? ["redFront"] : [])
			: RED_SEATS.filter((k) => !this.seats[k]);
		const blueOpen = this.ranked
			? (!this.seats.blueFront ? ["blueFront"] : [])
			: BLUE_SEATS.filter((k) => !this.seats[k]);

		if (red.length < blue.length && redOpen.length > 0) return redOpen[0];
		if (blue.length < red.length && blueOpen.length > 0) return blueOpen[0];
		if (blueOpen.length > 0) return blueOpen[0];
		if (redOpen.length > 0) return redOpen[0];
		return null;
	}

	canStartMatch() {
		if (this.closed || this.startingMatch) return false;
		if (this.phase !== "room" && this.phase !== "waiting" && this.phase !== "gameover") return false;
		const fmt = this.getMatchFormat();
		if (!fmt) return false;
		if (this.ranked && fmt !== "1v1") return false;

		const seated = this.getSeatedPlayers();
		const seenUsers = new Set();
		for (const p of seated) {
			if (p.inGameover) return false;
			if (this.ranked && !p.meta?.userId) return false;
			if (p.meta?.userId) {
				if (seenUsers.has(p.meta.userId)) return false;
				seenUsers.add(p.meta.userId);
			}
			if (p.ws !== this.hostWs && !p.ready) return false;
		}
		return true;
	}

	_getSidesMap() {
		const { red, blue } = this.getTeamMembers();
		const leftTeam = this.swapTeams ? blue : red;
		const rightTeam = this.swapTeams ? red : blue;

		const leftIndependent = leftTeam.length === 2;
		const rightIndependent = rightTeam.length === 2;

		const leftFlipped = this.swapTeams ? this.blueOrderFlipped : this.redOrderFlipped;
		const rightFlipped = this.swapTeams ? this.redOrderFlipped : this.blueOrderFlipped;
		const leftOrdered = leftTeam.length === 2 && leftFlipped ? [leftTeam[1], leftTeam[0]] : leftTeam;
		const rightOrdered = rightTeam.length === 2 && rightFlipped ? [rightTeam[1], rightTeam[0]] : rightTeam;

		const leftFrontM = leftOrdered[0] || null;
		const leftBackM = leftOrdered.length === 2 ? leftOrdered[1] : leftFrontM;
		const rightFrontM = rightOrdered[0] || null;
		const rightBackM = rightOrdered.length === 2 ? rightOrdered[1] : rightFrontM;

		const leftName = leftTeam.length ? leftTeam.map((m) => m.meta.name).join(" & ") : "Left";
		const rightName = rightTeam.length ? rightTeam.map((m) => m.meta.name).join(" & ") : "Right";

		return {
			red,
			blue,
			leftTeam,
			rightTeam,
			leftIndependent,
			rightIndependent,
			leftFrontM,
			leftBackM,
			rightFrontM,
			rightBackM,
			leftName,
			rightName
		};
	}

	_getCharIndicesForMember(member, sides) {
		if (!member || member.seat !== "play") return [];
		const out = [];
		if (sides.rightFrontM === member) out.push(0);
		if (sides.rightBackM === member) out.push(1);
		if (sides.leftFrontM === member) out.push(2);
		if (sides.leftBackM === member) out.push(3);
		return out;
	}

	getSummary() {
		const hostMeta = this._getHostMember()?.meta || sanitizePlayerMeta({}, "Host");
		const s = this.getEffectiveSettings();
		const isCustomized =
			!this.ranked &&
			(s.winScore !== 5 ||
				Boolean(s.halftimeSwap) ||
				s.chars.length !== 4 ||
				s.arms.length !== 3 ||
				s.courts.length !== 4 ||
				s.balls.length !== 4 ||
				s.hoops.length !== 4);
		return {
			pin: this.pin,
			hostName: hostMeta.name,
			hostCountryCode: hostMeta.countryCode,
			hostFlag: hostMeta.flag,
			hostDevice: hostMeta.device,
			hostTier: hostMeta.tier,
			hostElo: hostMeta.elo,
			hostWins: hostMeta.wins,
			playerCount: this.getPlayerCount(),
			maxPlayers: this.getMaxPlayers(),
			format: this.getMatchFormat() || (this.ranked ? "1v1" : "Open"),
			ranked: this.ranked,
			isPrivate: this.isPrivate,
			spectatorCount: this.getSpectators().length,
			maxSpectators: MAX_SPECTATORS,
			status: this.phase,
			winScore: s.winScore,
			customized: isCustomized
		};
	}

	_startLatencySync() {
		this._stopLatencySync();
		this.latencyTimer = setInterval(() => {
			if (this.closed) {
				this._stopLatencySync();
				return;
			}
			const pings = {};
			for (const m of this.members.values()) {
				pings[m.id] = m.meta.rttMs || 0;
			}
			const { leftTeam, rightTeam } = this._getSidesMap();
			const leftRttMs = leftTeam.reduce((mx, m) => Math.max(mx, m.meta?.rttMs || 0), 0);
			const rightRttMs = rightTeam.reduce((mx, m) => Math.max(mx, m.meta?.rttMs || 0), 0);
			this._broadcastJson({
				type: "latency-sync",
				pings,
				leftRttMs,
				rightRttMs
			});
		}, 1000);
	}

	_stopLatencySync() {
		if (this.latencyTimer) {
			clearInterval(this.latencyTimer);
			this.latencyTimer = null;
		}
	}

	_createMember(ws, meta, seat, ready = false) {
		const fallback = seat === "play" ? `Player ${this.getPlayerCount() + 1}` : "Spectator";
		return {
			id: crypto.randomBytes(4).toString("hex"),
			ws,
			meta: sanitizePlayerMeta(meta, fallback),
			seat,
			ready,
			away: false,
			rematchReady: false,
			jump: false,
			seq: -1,
			lastEmoteMs: 0
		};
	}

	attachHost(ws, meta) {
		this.hostWs = ws;
		const member = this._createMember(ws, meta, "play", true);
		this.members.set(ws, member);
		this.seats.redFront = member;
		this.phase = "waiting";
		this.touch();
		this._startLatencySync();
		this._sendJson(ws, {
			type: "room-created",
			pin: this.pin,
			role: "host",
			name: member.meta.name
		});
		this._broadcastRoomState();
		this.onStateChange?.();
	}

	attachMember(ws, meta, preferredSeat = "auto") {
		if (this.closed || !this.hostWs) {
			return { ok: false, error: "Room does not exist." };
		}
		if (meta?.userId && this.hasUserId(meta.userId)) {
			return { ok: false, error: "You are already in this room on another device." };
		}
		if (this.members.has(ws)) {
			return { ok: true, seat: this.members.get(ws).seat };
		}

		const isGuest = !meta?.userId;
		let seatKey = null;
		let seat = "spectate";
		let notice = "";

		if (preferredSeat !== "spectate" && (this.phase === "waiting" || this.phase === "room" || this.phase === "gameover")) {
			if (SEAT_KEYS.includes(preferredSeat) && !this.seats[preferredSeat]) {
				if (this.ranked && (isGuest || preferredSeat === "redBack" || preferredSeat === "blueBack")) {
					seatKey = null;
				} else {
					seatKey = preferredSeat;
				}
			} else {
				seatKey = this._findAutoPlaySeat(isGuest);
			}
			if (seatKey) {
				seat = "play";
			} else if (this.ranked && isGuest) {
				notice = "Guests cannot play Ranked matches. Joined as spectator.";
			}
		}

		if (seat === "spectate" && this.getSpectators().length >= MAX_SPECTATORS) {
			return { ok: false, error: "Spectator slots are full." };
		}

		const member = this._createMember(ws, meta, seat, false);
		this.members.set(ws, member);
		if (seat === "play" && seatKey) {
			this.seats[seatKey] = member;
		}

		this._updatePhaseFromSlots();
		this.touch();
		if (notice) {
			this._sendJson(ws, { type: "notice", message: notice });
		}
		this._broadcastRoomState();
		this.onStateChange?.();

		if (this.phase === "playing" && member.seat === "spectate" && this.headlessGame) {
			this._sendLiveMatchToSpectator(member);
		}
		return { ok: true, seat };
	}

	_sendLiveMatchToSpectator(member) {
		const sides = this._getSidesMap();
		const scores = this.headlessGame ? this.headlessGame.getScores() : { p1Score: this.prevP1Score, p2Score: this.prevP2Score };
		const leftRttMs = sides.leftTeam.reduce((mx, m) => Math.max(mx, m.meta?.rttMs || 0), 0);
		const rightRttMs = sides.rightTeam.reduce((mx, m) => Math.max(mx, m.meta?.rttMs || 0), 0);
		const s = this.getEffectiveSettings();
		this._sendJson(member.ws, {
			type: "round-start",
			roundId: this.roundId,
			seed: this.currentSeed,
			p1Score: scores.p1Score | 0,
			p2Score: scores.p2Score | 0,
			winScore: s.winScore,
			ranked: this.ranked,
			format: this.getMatchFormat() || "1v1",
			leftName: sides.leftName,
			rightName: sides.rightName,
			charNames: [
				sides.rightFrontM?.meta?.name || "Right",
				sides.rightBackM?.meta?.name || "Right",
				sides.leftFrontM?.meta?.name || "Left",
				sides.leftBackM?.meta?.name || "Left"
			],
			leftRttMs,
			rightRttMs,
			roundConfig: this.currentRoundConfig,
			colorsSwapped: Boolean(this.halftimeSwapped),
			yourSeat: "spectate",
			yourSide: "spectator",
			yourCharIndices: []
		});
		const awayNames = this.getSeatedPlayers().filter((p) => p.away).map((p) => p.meta.name);
		if (awayNames.length > 0) {
			this._sendJson(member.ws, {
				type: "tab-pause",
				paused: true,
				awayNames
			});
		}
	}

	updateMemberMetaByWs(ws, metaPatch) {
		const member = this.members.get(ws);
		if (!member) return;
		member.meta = sanitizePlayerMeta({ ...member.meta, ...metaPatch }, member.meta.name);
		if (this.ranked && !member.meta.userId && member.seat === "play") {
			const k = this.getSeatKey(member);
			if (k) this.seats[k] = null;
			member.seat = "spectate";
			member.ready = false;
			this._updatePhaseFromSlots();
		}
		this._broadcastRoomState();
		this.onStateChange?.();
	}

	syncUserMeta(userId, metaPatch) {
		if (!userId) return;
		let changed = false;
		for (const member of this.members.values()) {
			if (member.meta?.userId === userId) {
				member.meta = sanitizePlayerMeta({ ...member.meta, ...metaPatch }, member.meta.name);
				changed = true;
			}
		}
		if (changed) {
			this._broadcastRoomState();
			this.onStateChange?.();
		}
	}

	setSeat(ws, targetSeat) {
		if (this.closed || (this.phase !== "waiting" && this.phase !== "room" && this.phase !== "gameover")) return;
		const member = this.members.get(ws);
		if (!member) return;

		if (targetSeat === "spectate") {
			if (member.seat === "spectate") return;
			if (this.getSpectators().length >= MAX_SPECTATORS) {
				this._sendJson(ws, { type: "notice", message: "Spectator slots are full." });
				return;
			}
			const curKey = this.getSeatKey(member);
			if (curKey) this.seats[curKey] = null;
			member.seat = "spectate";
			member.ready = false;
			member.rematchReady = false;
			member.jump = false;
			this._updatePhaseFromSlots();
			this._broadcastRoomState();
			this.onStateChange?.();
			return;
		}

		let desiredKey = null;
		if (SEAT_KEYS.includes(targetSeat)) {
			desiredKey = targetSeat;
		} else if (targetSeat === "play") {
			if (member.seat === "play") return;
			desiredKey = this._findAutoPlaySeat(!member.meta?.userId);
			if (!desiredKey) {
				this._sendJson(ws, {
					type: "notice",
					message: this.ranked && !member.meta?.userId ? "Guests cannot play Ranked matches." : "All player seats are full."
				});
				return;
			}
		} else {
			return;
		}

		if (this.ranked && !member.meta?.userId) {
			this._sendJson(ws, { type: "notice", message: "Guests cannot play Ranked matches." });
			return;
		}
		if (this.ranked && (desiredKey === "redBack" || desiredKey === "blueBack")) {
			this._sendJson(ws, { type: "notice", message: "Ranked mode is 1v1 only." });
			return;
		}
		if (this.seats[desiredKey] && this.seats[desiredKey] !== member) {
			this._sendJson(ws, { type: "notice", message: "That seat is already occupied." });
			return;
		}

		const curKey = this.getSeatKey(member);
		if (curKey === desiredKey) return;
		if (curKey) this.seats[curKey] = null;
		this.seats[desiredKey] = member;
		member.seat = "play";
		member.ready = ws === this.hostWs ? true : false;
		member.rematchReady = false;
		this._updatePhaseFromSlots();
		this._broadcastRoomState();
		this.onStateChange?.();
	}

	setRanked(ws, nextRanked) {
		if (this.closed || ws !== this.hostWs || (this.phase !== "waiting" && this.phase !== "room" && this.phase !== "gameover")) return;
		const wantRanked = Boolean(nextRanked);
		if (wantRanked === this.ranked) return;

		if (wantRanked) {
			const seated = this.getSeatedPlayers();
			if (seated.some((p) => !p.meta?.userId)) {
				this._sendJson(ws, { type: "notice", message: "Guests cannot play Ranked matches. Ask guest players to spectate first." });
				return;
			}
			const { red, blue } = this.getTeamMembers();
			if (red.length > 1 || blue.length > 1) {
				this._sendJson(ws, { type: "notice", message: "Ranked mode is 1v1 only (max 1 player per team)." });
				return;
			}
			// Normalize any single player sitting in a back seat to the front seat
			if (!this.seats.redFront && this.seats.redBack) {
				this.seats.redFront = this.seats.redBack;
				this.seats.redBack = null;
			}
			if (!this.seats.blueFront && this.seats.blueBack) {
				this.seats.blueFront = this.seats.blueBack;
				this.seats.blueBack = null;
			}
		}

		this.ranked = wantRanked;
		this._updatePhaseFromSlots();
		this._broadcastRoomState();
		this.onStateChange?.();
	}

	setPrivate(ws, nextPrivate) {
		if (this.closed || ws !== this.hostWs || (this.phase !== "waiting" && this.phase !== "room" && this.phase !== "gameover")) return;
		const wantPrivate = Boolean(nextPrivate);
		if (wantPrivate === this.isPrivate) return;
		this.isPrivate = wantPrivate;
		this._broadcastRoomState();
		this.onStateChange?.();
	}

	_sendJson(ws, obj) {
		if (!ws || ws.readyState !== 1) return;
		try {
			ws.send(JSON.stringify(obj));
		} catch (_) {}
	}

	_broadcastJson(obj) {
		const raw = JSON.stringify(obj);
		for (const ws of this.members.keys()) {
			if (ws && ws.readyState === 1) {
				try { ws.send(raw); } catch (_) {}
			}
		}
	}

	_broadcastStateBinary(buf, important = false) {
		for (const ws of this.members.keys()) {
			if (!ws || ws.readyState !== 1) continue;
			if (ws.bufferedAmount > 24576) continue;
			if (!important && ws.bufferedAmount > 4096) continue;
			try { ws.send(buf, { binary: true }); } catch (_) {}
		}
	}

	_serializeMember(m, seatKey = null) {
		if (!m) return null;
		return {
			id: m.id,
			...m.meta,
			isHost: m.ws === this.hostWs,
			seat: m.seat,
			seatKey,
			ready: Boolean(m.ready || m.ws === this.hostWs)
		};
	}

	_broadcastRoomState() {
		const seatsOut = {
			redFront: this._serializeMember(this.seats.redFront, "redFront"),
			redBack: this._serializeMember(this.seats.redBack, "redBack"),
			blueFront: this._serializeMember(this.seats.blueFront, "blueFront"),
			blueBack: this._serializeMember(this.seats.blueBack, "blueBack")
		};
		const spectators = this.getSpectators().map((m) => this._serializeMember(m, null));
		const canStart = this.canStartMatch();
		const format = this.getMatchFormat();
		const settings = this.getEffectiveSettings();
		const hostName = this._getHostMember()?.meta?.name || "Host";

		for (const member of this.members.values()) {
			if (!member.ws || member.ws.readyState !== 1) continue;
			const isHost = member.ws === this.hostWs;
			const yourSeatKey = this.getSeatKey(member);
			this._sendJson(member.ws, {
				type: "room-state",
				pin: this.pin,
				hostName,
				phase: this.phase,
				isHost,
				yourRole: isHost ? "host" : (member.seat === "spectate" ? "spectator" : "guest"),
				yourId: member.id,
				yourSeat: member.seat,
				yourSeatKey,
				yourReady: Boolean(member.ready || isHost),
				ranked: this.ranked,
				isPrivate: this.isPrivate,
				format,
				maxPlayers: this.getMaxPlayers(),
				seats: seatsOut,
				spectators,
				maxSpectators: MAX_SPECTATORS,
				canStart,
				settings
			});
		}
	}

	_syncInputs(force = false) {
		if (!this.headlessGame) return;
		if (!force && !this._inputsDirty) return;
		this._inputsDirty = false;
		const sides = this._cachedSides || this._getSidesMap();
		const rightFront = Boolean(sides.rightFrontM?.jump);
		const rightBack = Boolean(sides.rightBackM?.jump);
		const leftFront = Boolean(sides.leftFrontM?.jump);
		const leftBack = Boolean(sides.leftBackM?.jump);
		this.headlessGame.setInputs(rightFront, rightBack, leftFront, leftBack, {
			rightIndependent: sides.rightIndependent,
			leftIndependent: sides.leftIndependent
		});
	}

	handleBinaryMessage(ws, data) {
		this.touch();
		const member = this.members.get(ws);
		if (!member) return;
		const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
		if (buf.byteLength < 1) return;
		const msgType = buf.readUInt8(0);

		if (msgType === MSG_PING && buf.byteLength >= 6) {
			const clientRtt = decodePingClientRtt(buf);
			if (clientRtt !== null && clientRtt < 9999) {
				member.meta.rttMs = clientRtt;
			}
			if (ws.readyState === 1) {
				this.pongBuf.writeUInt8(MSG_PONG, 0);
				this.pongBuf.writeUInt8(0, 1);
				this.pongBuf.writeUInt32LE(buf.readUInt32LE(2), 2);
				try { ws.send(this.pongBuf, { binary: true }); } catch (_) {}
			}
			return;
		}

		if (msgType === MSG_INPUT && buf.byteLength >= 8) {
			if (this.phase !== "playing" || member.seat !== "play" || !this.getSeatKey(member)) return;
			if (this._anyAway) return;

			const pkt = decodeInputBuffer(buf);
			if (!pkt) return;
			const diff = (pkt.seq - member.seq + 65536) & 0xffff;
			if (member.seq === -1 || (diff > 0 && diff < 32768) || diff === 0) {
				member.seq = pkt.seq;
				member.jump = pkt.pressed;
				this._inputsDirty = true;
			}
			this._syncInputs();
		}
	}

	async handleJsonMessage(ws, msg) {
		if (this.closed || !msg || !msg.type) return;
		const member = this.members.get(ws);
		if (!member) return;
		const isHost = ws === this.hostWs;
		this.touch();

		if (msg.type === "update-settings" && isHost && (this.phase === "waiting" || this.phase === "room" || this.phase === "gameover")) {
			if (this.ranked) {
				this._sendJson(ws, { type: "notice", message: "Settings are locked to First to 10 in Ranked mode." });
				return;
			}
			this.customSettings = sanitizeSettings(msg.settings, this.customSettings);
			this._broadcastRoomState();
			this.onStateChange?.();
			return;
		}

		if (msg.type === "set-ranked" && isHost && (this.phase === "waiting" || this.phase === "room" || this.phase === "gameover")) {
			this.setRanked(ws, Boolean(msg.ranked));
			return;
		}

		if (msg.type === "set-private" && isHost && (this.phase === "waiting" || this.phase === "room" || this.phase === "gameover")) {
			this.setPrivate(ws, Boolean(msg.isPrivate));
			return;
		}

		if (msg.type === "set-seat" && (this.phase === "waiting" || this.phase === "room" || this.phase === "gameover")) {
			this.setSeat(ws, String(msg.seat || "spectate"));
			return;
		}

		if (msg.type === "kick-member" && isHost && (this.phase === "waiting" || this.phase === "room" || this.phase === "gameover")) {
			let target = null;
			if (msg.memberId) {
				for (const m of this.members.values()) {
					if (m.id === msg.memberId) {
						target = m;
						break;
					}
				}
			}
			if (!target || target.ws === this.hostWs) return;

			const kickedWs = target.ws;
			const seatKey = this.getSeatKey(target);
			if (seatKey) this.seats[seatKey] = null;
			this.members.delete(kickedWs);
			this.onDetachSocket?.(kickedWs);
			this._sendJson(kickedWs, {
				type: "kicked",
				reason: "You were kicked by the host."
			});
			this._updatePhaseFromSlots();
			this._broadcastRoomState();
			this.onStateChange?.();
			return;
		}

		if (msg.type === "room-ready" && member.seat === "play" && !isHost && (this.phase === "waiting" || this.phase === "room" || this.phase === "gameover")) {
			member.inGameover = false;
			member.ready = !member.ready;
			this._broadcastRoomState();
			return;
		}

		if (msg.type === "start-match" && isHost && (this.phase === "room" || this.phase === "waiting" || this.phase === "gameover")) {
			if (!this.getMatchFormat()) {
				this._sendJson(ws, { type: "notice", message: "Need at least 1 player on both Red and Blue teams." });
				return;
			}
			if (this.ranked && this.getMatchFormat() !== "1v1") {
				this._sendJson(ws, { type: "notice", message: "Ranked matches are 1v1 only." });
				return;
			}
			if (this.ranked && this.getSeatedPlayers().some((p) => !p.meta?.userId)) {
				this._sendJson(ws, { type: "notice", message: "Guests cannot play Ranked matches." });
				return;
			}
			if (!this.canStartMatch()) {
				const stillViewing = this.getSeatedPlayers().some((p) => p.inGameover);
				this._sendJson(ws, {
					type: "notice",
					message: stillViewing
						? "Waiting for all players to return to the room and press Ready."
						: "Waiting for all players to press Ready."
				});
				return;
			}
			await this._startMatch(false);
			return;
		}

		if (msg.type === "rematch-vote" && this.phase === "gameover") {
			if (member.seat !== "play" || !this.getMatchFormat()) return;
			const seated = this.getSeatedPlayers();
			const returnedNames = seated.filter((m) => !m.inGameover).map((m) => m.meta?.name || "Player");
			if (returnedNames.length > 0) {
				this._broadcastJson({
					type: "rematch-state",
					readyIds: [],
					readyCount: 0,
					totalCount: seated.length,
					returnedNames,
					rematchDisabled: true
				});
				return;
			}
			member.rematchReady = true;
			const readyIds = seated.filter((m) => m.rematchReady).map((m) => m.id);
			this._broadcastJson({
				type: "rematch-state",
				readyIds,
				readyCount: readyIds.length,
				totalCount: seated.length,
				returnedNames: [],
				rematchDisabled: false
			});
			if (seated.length >= 2 && readyIds.length === seated.length && !this.startingMatch) {
				await this._startMatch(true);
			}
			return;
		}

		if (msg.type === "back-to-room" && this.phase === "gameover") {
			member.inGameover = false;
			member.rematchReady = false;
			member.ready = member.seat === "play" && member.ws === this.hostWs;
			const seated = this.getSeatedPlayers();
			const anyPlayerStillViewing = seated.some((m) => m.inGameover);
			if (!anyPlayerStillViewing) {
				for (const m of this.members.values()) {
					if (m.inGameover) {
						m.inGameover = false;
						this._sendJson(m.ws, { type: "back-to-room" });
					}
				}
				this._finishGameoverToRoom();
				return;
			}
			const returnedNames = seated.filter((m) => !m.inGameover).map((m) => m.meta?.name || "Player");
			const rematchDisabled = returnedNames.length > 0 || !this.getMatchFormat();
			if (rematchDisabled) {
				for (const m of seated) m.rematchReady = false;
			}
			const readyIds = seated.filter((m) => m.rematchReady).map((m) => m.id);
			this._broadcastJson({
				type: "rematch-state",
				readyIds,
				readyCount: readyIds.length,
				totalCount: seated.length,
				returnedNames,
				rematchDisabled
			});
			this._broadcastRoomState();
			this.onStateChange?.();
			return;
		}

		if (msg.type === "emote" && this.phase === "playing") {
			const emoji = String(msg.emoji || "");
			if (!ALLOWED_EMOTES.has(emoji)) return;
			const now = Date.now();
			const cooldownMs = member.seat === "spectate" ? 450 : 700;
			if (now - (member.lastEmoteMs || 0) < cooldownMs) return;
			member.lastEmoteMs = now;
			if (member.seat === "spectate") {
				this._broadcastJson({
					type: "emote",
					spectator: true,
					senderId: member.id,
					emoji,
					senderName: member.meta?.name || "Spectator"
				});
				return;
			}
			const sides = this._getSidesMap();
			const charIndices = this._getCharIndicesForMember(member, sides);
			if (charIndices.length === 0) return;
			const side = charIndices[0] < 2 ? "right" : "left";
			this._broadcastJson({
				type: "emote",
				side,
				charIndices,
				emoji
			});
			return;
		}

		if (msg.type === "player-away" && this.phase === "playing" && member.seat === "play") {
			member.away = Boolean(msg.away);
			const seated = this.getSeatedPlayers();
			const awayNames = seated.filter((p) => p.away).map((p) => p.meta.name);
			const paused = awayNames.length > 0;
			this._anyAway = paused;
			if (paused) {
				for (const p of seated) p.jump = false;
				this._syncInputs(true);
			}
			this.headlessGame?.setPaused(paused);
			this._broadcastJson({
				type: "tab-pause",
				paused,
				awayNames
			});
			if (!paused) {
				this.nextFrameMs = performance.now() + FRAME_MS;
			}
			return;
		}

		if (msg.type === "leave-room" || msg.type === "leave") {
			this.handleDisconnect(ws, "Left the room.");
		}
	}

	_finishGameoverToRoom() {
		this._stopLoop();
		this._destroyHeadless();
		this.phase = "room";
		this.pendingFlipSide = null;
		this.halftimeSwapped = false;
		this.pendingHalftimeSwap = false;
		this.halftimeFreezeUntilMs = 0;
		for (const m of this.members.values()) {
			m.inGameover = false;
			m.rematchReady = false;
			m.away = false;
			m.jump = false;
			m.seq = -1;
			if (m.ws === this.hostWs) {
				m.ready = m.seat === "play";
			}
		}
		this._updatePhaseFromSlots();
		this._broadcastRoomState();
		this.onStateChange?.();
	}

	_rollRoundConfig(isFirstRound) {
		const s = this.getEffectiveSettings();
		const isFullDefault =
			s.chars.length === 4 &&
			s.arms.length === 3 &&
			s.courts.length === 4 &&
			s.balls.length === 4 &&
			s.hoops.length === 4;

		if (isFirstRound && isFullDefault) {
			return {
				rndChar: -1,
				rndBall: -1,
				rndGoal: -1,
				rndPlace: 0,
				rndArm: 0
			};
		}

		const prev = this.currentRoundConfig;
		const hasVariety =
			s.chars.length > 1 ||
			s.arms.length > 1 ||
			s.courts.length > 1 ||
			s.balls.length > 1 ||
			s.hoops.length > 1;

		let cfg = null;
		for (let attempt = 0; attempt < 10; attempt++) {
			const rndChar = pickWeighted(s.chars, CHAR_WEIGHTS);
			const rndBall = pickWeighted(s.balls, BALL_WEIGHTS);
			let hoopPool = s.hoops;
			if (rndBall === 0 && hoopPool.length > 1 && hoopPool.includes(0)) {
				const filtered = hoopPool.filter((h) => h !== 0);
				if (filtered.length > 0) hoopPool = filtered;
			}
			const rndGoal = pickWeighted(hoopPool, HOOP_WEIGHTS);
			const rndPlace = pickWeighted(s.courts, COURT_WEIGHTS);
			const rndArm = pickWeighted(s.arms, ARM_WEIGHTS);
			cfg = { rndChar, rndBall, rndGoal, rndPlace, rndArm };

			if (!prev || !hasVariety) break;
			const identicalAll =
				cfg.rndChar === prev.rndChar &&
				cfg.rndBall === prev.rndBall &&
				cfg.rndGoal === prev.rndGoal &&
				cfg.rndPlace === prev.rndPlace &&
				cfg.rndArm === prev.rndArm;
			const identicalVisible =
				cfg.rndChar === prev.rndChar &&
				cfg.rndBall === prev.rndBall &&
				cfg.rndPlace === prev.rndPlace;
			if (!identicalAll && !identicalVisible) break;
		}
		return cfg;
	}

	async _startMatch(isRematch = false) {
		this.startingMatch = true;
		try {
			this._stopLoop();
			if (!this.headlessGame) {
				this.headlessGame = await acquireHeadlessGame(this.rootDir, {
					onRequestNextRound: () => {
						if (this.goalBroadcastSentForRound || this.roundEndedOutOfBounds) {
							this.pendingNextRound = true;
						}
					}
				});
			}
			const format = this.getMatchFormat();
			if (this.closed || !format || (this.ranked && format !== "1v1")) {
				this._destroyHeadless();
				return;
			}

			if (isRematch) {
				this.swapTeams = !this.swapTeams;
			} else {
				this.swapTeams = crypto.randomInt(0, 2) === 1;
			}
			this.redOrderFlipped = crypto.randomInt(0, 2) === 1;
			this.blueOrderFlipped = crypto.randomInt(0, 2) === 1;
			this.pendingFlipSide = null;
			this.halftimeSwapped = false;
			this.pendingHalftimeSwap = false;

			this.phase = "playing";
			for (const m of this.members.values()) {
				m.inGameover = false;
				m.ready = false;
				m.rematchReady = false;
				m.away = false;
				m.jump = false;
				m.seq = -1;
			}
			this._anyAway = false;
			this._cachedSides = this._getSidesMap();
			this._syncInputs(true);
			this.headlessGame.setPaused(false);

			this.prevP1Score = 0;
			this.prevP2Score = 0;
			this._beginRound(true);
			this._startLoop();
			this.onStateChange?.();
		} catch (err) {
			console.error(`[Room ${this.pin}] Failed to start match:`, err);
			this._broadcastJson({
				type: "error",
				message: "Failed to initialize game server runtime."
			});
			this.close();
		} finally {
			this.startingMatch = false;
		}
	}

	_beginRound(resetScores) {
		this.roundId = (this.roundId + 1) & 0xff;
		if (this.roundId === 0) this.roundId = 1;
		this.stateTick = 0;
		this.goalBroadcastSentForRound = false;
		this.roundActiveStarted = false;
		this.roundEndedOutOfBounds = false;
		this.matchOverSent = false;
		this.goalTimerStartMs = 0;
		this.pendingNextRound = false;
		this.halftimeFreezeUntilMs = 0;
		this._cachedSides = null;
		this._anyAway = false;
		this._inputsDirty = true;

		const seed = (Math.random() * 0xffffffff) >>> 0;
		const roundConfig = this._rollRoundConfig(resetScores);
		this.currentSeed = seed;
		this.currentRoundConfig = roundConfig;

		let halftimeSwitch = false;
		let bannerFreezeMs = 0;
		if (resetScores) {
			this.prevP1Score = 0;
			this.prevP2Score = 0;
			this.pendingFlipSide = null;
			bannerFreezeMs = 2200;
			this.halftimeFreezeUntilMs = performance.now() + bannerFreezeMs;
		} else {
			if (this.pendingHalftimeSwap) {
				halftimeSwitch = true;
				this.halftimeSwapped = true;
				this.pendingHalftimeSwap = false;
				bannerFreezeMs = 2600;
				this.halftimeFreezeUntilMs = performance.now() + bannerFreezeMs;
				this.swapTeams = !this.swapTeams;
				const tmp = this.prevP1Score;
				this.prevP1Score = this.prevP2Score;
				this.prevP2Score = tmp;
				if (this.pendingFlipSide === "left") this.pendingFlipSide = "right";
				else if (this.pendingFlipSide === "right") this.pendingFlipSide = "left";
			}
			if (this.pendingFlipSide) {
				if (this.pendingFlipSide === "left") {
					if (this.swapTeams) this.blueOrderFlipped = !this.blueOrderFlipped;
					else this.redOrderFlipped = !this.redOrderFlipped;
				} else if (this.pendingFlipSide === "right") {
					if (this.swapTeams) this.redOrderFlipped = !this.redOrderFlipped;
					else this.blueOrderFlipped = !this.blueOrderFlipped;
				}
				this.pendingFlipSide = null;
			}
		}

		const sides = this._getSidesMap();
		this._cachedSides = sides;
		this._inputsDirty = true;
		const scores = resetScores ? { p1Score: 0, p2Score: 0 } : { p1Score: this.prevP1Score, p2Score: this.prevP2Score };
		const whoToPlayerId = {
			0: sides.rightFrontM?.id || "right",
			2: sides.rightBackM?.id || sides.rightFrontM?.id || "right",
			3: sides.leftFrontM?.id || "left",
			4: sides.leftBackM?.id || sides.leftFrontM?.id || "left"
		};
		this.headlessGame.startRound(this.roundId, seed, resetScores, roundConfig, {
			p1Score: scores.p1Score,
			p2Score: scores.p2Score,
			whoToPlayerId
		});
		const s = this.getEffectiveSettings();
		const format = this.getMatchFormat() || "1v1";
		const leftRttMs = sides.leftTeam.reduce((mx, m) => Math.max(mx, m.meta?.rttMs || 0), 0);
		const rightRttMs = sides.rightTeam.reduce((mx, m) => Math.max(mx, m.meta?.rttMs || 0), 0);
		const charNames = [
			sides.rightFrontM?.meta?.name || "Right",
			sides.rightBackM?.meta?.name || "Right",
			sides.leftFrontM?.meta?.name || "Left",
			sides.leftBackM?.meta?.name || "Left"
		];

		for (const member of this.members.values()) {
			const charIndices = this._getCharIndicesForMember(member, sides);
			const yourSide =
				charIndices.length === 0
					? "spectator"
					: (charIndices[0] < 2 ? "right" : "left");
			this._sendJson(member.ws, {
				type: "round-start",
				roundId: this.roundId,
				seed,
				p1Score: scores.p1Score,
				p2Score: scores.p2Score,
				winScore: s.winScore,
				ranked: this.ranked,
				format,
				leftName: sides.leftName,
				rightName: sides.rightName,
				charNames,
				leftRttMs,
				rightRttMs,
				roundConfig,
				matchStart: Boolean(resetScores),
				halftimeSwitch,
				halftimeFreezeMs: halftimeSwitch ? bannerFreezeMs : 0,
				bannerFreezeMs,
				colorsSwapped: Boolean(this.halftimeSwapped),
				yourSeat: member.seat,
				yourSide,
				yourCharIndices: charIndices
			});
		}
	}

	_buildMatchStatsSummary(rawStats, sides, format) {
		if (!rawStats) return null;
		const emptyStat = { longGoals: 0, shortGoals: 0, rebounds: 0, assists: 0, steals: 0, blocks: 0, turnovers: 0, ownGoals: 0 };
		const getPStat = (member) => {
			const base = (member && rawStats.players?.[member.id]) || emptyStat;
			return { ...base, ps: computePerformanceScore(base) };
		};
		const playersStats = [
			...sides.leftTeam.map((m) => ({
				id: m.id,
				name: m.meta?.name || "Left",
				side: "left",
				countryCode: m.meta?.countryCode || "",
				...getPStat(m)
			})),
			...sides.rightTeam.map((m) => ({
				id: m.id,
				name: m.meta?.name || "Right",
				side: "right",
				countryCode: m.meta?.countryCode || "",
				...getPStat(m)
			}))
		];
		return format === "1v1"
			? {
				left: getPStat(sides.leftFrontM),
				right: getPStat(sides.rightFrontM),
				players: playersStats
			}
			: { players: playersStats };
	}

	_startLoop() {
		this._stopLoop();
		this.nextFrameMs = performance.now() + FRAME_MS;
		const winScore = this.getEffectiveSettings().winScore;

		const tickStep = async () => {
			this.loopTimer = null;
			if (this.closed || this.phase !== "playing" || !this.headlessGame || this.loopRunning) return;
			this.loopRunning = true;

			try {
				const now = performance.now();
				const anyAway = this._anyAway;
				if (this.halftimeFreezeUntilMs > 0 && now >= this.halftimeFreezeUntilMs) {
					this.halftimeFreezeUntilMs = 0;
				}
				const halftimeFrozen = this.halftimeFreezeUntilMs > 0 && this.roundTicks >= 2 && now < this.halftimeFreezeUntilMs;
				if (halftimeFrozen) {
					const s = this._cachedSides;
					if (s) {
						if (s.rightFrontM) s.rightFrontM.jump = false;
						if (s.rightBackM) s.rightBackM.jump = false;
						if (s.leftFrontM) s.leftFrontM.jump = false;
						if (s.leftBackM) s.leftBackM.jump = false;
					}
					this._syncInputs(true);
				}
				if (!anyAway && !halftimeFrozen) {
					this._syncInputs();
					this.simTickCount++;
					this.roundTicks++;
					await this.headlessGame.stepTick();

					if (!this.closed && this.phase === "playing" && this.headlessGame) {
						const scores = this.headlessGame.getScores();
						if (scores.goal === 0) {
							this.roundActiveStarted = true;
						}
						if (!this.goalBroadcastSentForRound && scores.goal >= 1 && (scores.p1Score !== this.prevP1Score || scores.p2Score !== this.prevP2Score)) {
							this.goalBroadcastSentForRound = true;
							this.goalTimerStartMs = now;
							const scorer = scores.p1Score > this.prevP1Score ? 1 : 0;
							this.pendingFlipSide = scorer === 1 ? "left" : "right";
							this.prevP1Score = scores.p1Score;
							this.prevP2Score = scores.p2Score;
							const effectiveSettings = this.getEffectiveSettings();
							const halfScore = Math.ceil(winScore / 2);
							const reachedWinNow = scores.p1Score >= winScore || scores.p2Score >= winScore;
							if (
								effectiveSettings.halftimeSwap &&
								winScore >= 2 &&
								!this.halftimeSwapped &&
								!reachedWinNow &&
								Math.max(scores.p1Score, scores.p2Score) >= halfScore
							) {
								this.pendingHalftimeSwap = true;
							}
							this._broadcastJson({
								type: "goal-scored",
								scorer,
								colorsSwapped: Boolean(this.halftimeSwapped),
								p1Score: this.prevP1Score,
								p2Score: this.prevP2Score
							});
						} else if (this.roundActiveStarted && !this.goalBroadcastSentForRound && !this.roundEndedOutOfBounds && scores.goal >= 1) {
							this.roundEndedOutOfBounds = true;
							this.goalTimerStartMs = now;
						}

						const reachedWin = scores.p1Score >= winScore || scores.p2Score >= winScore;
						if (!this.matchOverSent && scores.goal >= 1 && reachedWin) {
							if (!this.goalTimerStartMs) this.goalTimerStartMs = now;
							if (now - this.goalTimerStartMs >= 900) {
								this.matchOverSent = true;
								const winner = scores.p1Score >= winScore ? 1 : 2; // 1 = right (p1), 2 = left (p2)
								const winnerSide = winner === 1 ? "right" : "left";
								const sides = this._getSidesMap();
								const winnerName = winnerSide === "left" ? sides.leftName : sides.rightName;
								const format = this.getMatchFormat() || "1v1";

								const rawStats = this.headlessGame.getMatchStats?.();
								const statsSummary = this._buildMatchStatsSummary(rawStats, sides, format);

								let eloResult = null;
								const isRanked1v1 = this.ranked && format === "1v1" && sides.leftFrontM?.meta?.userId && sides.rightFrontM?.meta?.userId;
								if (isRanked1v1 && this.onMatchComplete) {
									const recorded = this.onMatchComplete({
										leftUserId: sides.leftFrontM.meta.userId,
										leftName: sides.leftName,
										rightUserId: sides.rightFrontM.meta.userId,
										rightName: sides.rightName,
										leftScore: scores.p2Score | 0,
										rightScore: scores.p1Score | 0,
										winnerSide,
										winScore,
										forfeit: false,
										leftStats: statsSummary?.left || null,
										rightStats: statsSummary?.right || null
									});
									if (recorded?.eloResult) eloResult = recorded.eloResult;
								}

								this.phase = "gameover";
								for (const m of this.members.values()) {
									m.inGameover = true;
									m.ready = m.seat === "play" && m.ws === this.hostWs;
									m.jump = false;
									m.rematchReady = false;
								}
								this._stopLoop();

								this._broadcastJson({
									type: "match-over",
									winner,
									winnerSide,
									winnerName,
									ranked: Boolean(isRanked1v1),
									format,
									leftName: sides.leftName,
									rightName: sides.rightName,
									p1Score: scores.p1Score,
									p2Score: scores.p2Score,
									winScore,
									stats: statsSummary,
									eloResult
								});
								this.onStateChange?.();
								return;
							}
						} else if (scores.goal === 0) {
							this.goalTimerStartMs = 0;
						}

						const needNextRoundFallback =
							!reachedWin &&
							(this.goalBroadcastSentForRound || this.roundEndedOutOfBounds) &&
							scores.goal >= 1 &&
							this.goalTimerStartMs > 0 &&
							now - this.goalTimerStartMs >= 2350;

						if ((this.pendingNextRound || needNextRoundFallback) && !reachedWin) {
							this._beginRound(false);
						} else {
							const elapsedTicks = this.headlessGame.getRoundTicksElapsed();
							if (elapsedTicks >= 2) {
								this.stateTick = (this.stateTick + 1) & 0xffff;
								const st = this.headlessGame.readState(this.roundId, this.stateTick, now);
								const buf = this.stateBufs[this.stateBufIdx];
								this.stateBufIdx = (this.stateBufIdx + 1) & 3;
								packStateBuffer(buf, st);
								const hasImportantEvent =
									Boolean(st.soundBits) ||
									Boolean(st.flags & 4) ||
									elapsedTicks <= 3 ||
									st.p1Score !== this.prevP1Score ||
									st.p2Score !== this.prevP2Score;
								this._broadcastStateBinary(buf, hasImportantEvent);
							}
						}
					}
				}

				if (!this.closed && this.phase === "playing" && !this.loopTimer) {
					const after = performance.now();
					if (after - this.nextFrameMs > FRAME_MS * 4) {
						this.nextFrameMs = after + FRAME_MS;
					} else {
						this.nextFrameMs += FRAME_MS;
					}
					const delay = Math.max(0, this.nextFrameMs - after);
					this.loopTimer = setTimeout(tickStep, delay);
				}
			} finally {
				this.loopRunning = false;
			}
		};
		this.loopTimer = setTimeout(tickStep, FRAME_MS);
	}

	_stopLoop() {
		if (this.loopTimer) {
			clearTimeout(this.loopTimer);
			this.loopTimer = null;
		}
	}

	_destroyHeadless() {
		if (this.headlessGame) {
			try { releaseHeadlessGame(this.headlessGame); } catch (_) {}
			this.headlessGame = null;
		}
	}

	handleDisconnect(ws, reason = "Player disconnected.") {
		if (this.closed) return;
		const member = this.members.get(ws);
		if (!member) return;

		const isHost = ws === this.hostWs;
		const seatKey = this.getSeatKey(member);
		const wasActivePlayer = member.seat === "play" && Boolean(seatKey);

		if (!wasActivePlayer) {
			this.members.delete(ws);
			this.onDetachSocket?.(ws);
			if (isHost) {
				this._stopLoop();
				this._destroyHeadless();
				for (const other of this.members.values()) {
					this.onDetachSocket?.(other.ws);
					this._sendJson(other.ws, { type: "opponent-left", reason: "Host closed the room." });
				}
				this.members.clear();
				this.close();
			} else {
				if (this.phase === "waiting" || this.phase === "room") {
					this._broadcastRoomState();
				}
				this.onStateChange?.();
			}
			return;
		}

		// Active player left during live match -> forfeit victory + show match summary to remaining players
		let forfeitPayload = null;
		let forfeitMsg = "";
		if (this.phase === "playing" && !this.matchOverSent) {
			this.matchOverSent = true;
			const scores = this.headlessGame
				? this.headlessGame.getScores()
				: { p1Score: this.prevP1Score, p2Score: this.prevP2Score };
			const p1Score = scores.p1Score | 0; // Right
			const p2Score = scores.p2Score | 0; // Left
			const hasScored = p1Score > 0 || p2Score > 0;
			const format = this.getMatchFormat() || "1v1";
			const sides = this._getSidesMap();
			const rawStats = this.headlessGame?.getMatchStats?.() || null;
			const statsSummary = this._buildMatchStatsSummary(rawStats, sides, format);

			const leaverSide = sides.leftTeam.includes(member) ? "left" : "right";
			const winnerSide = leaverSide === "left" ? "right" : "left";
			const winner = winnerSide === "right" ? 1 : 2;
			const winnerName = winnerSide === "left" ? sides.leftName : sides.rightName;

			let eloResult = null;
			let isRankedCounted = false;
			if (this.ranked && format === "1v1") {
				const otherPlayer = member === sides.leftFrontM ? sides.rightFrontM : sides.leftFrontM;
				if (hasScored && otherPlayer && sides.leftFrontM?.meta?.userId && sides.rightFrontM?.meta?.userId) {
					isRankedCounted = true;
					const recorded = this.onMatchComplete?.({
						leftUserId: sides.leftFrontM.meta.userId,
						leftName: sides.leftName,
						rightUserId: sides.rightFrontM.meta.userId,
						rightName: sides.rightName,
						leftScore: p2Score,
						rightScore: p1Score,
						winnerSide,
						winScore: RANKED_SETTINGS.winScore,
						forfeit: true,
						leftStats: statsSummary?.left || null,
						rightStats: statsSummary?.right || null
					});
					eloResult = recorded?.eloResult || null;
					const wDelta = winnerSide === "left" ? eloResult?.left?.delta : eloResult?.right?.delta;
					forfeitMsg = `${member.meta.name} left the match — ${winnerName} wins by forfeit${Number.isFinite(wDelta) ? ` (+${wDelta} Elo)` : ""}!`;
				} else {
					forfeitMsg = `${member.meta.name} left at 0–0. Ranked match not counted.`;
				}
			} else {
				forfeitMsg = `${member.meta.name} left the match — ${winnerName} wins by forfeit!`;
			}

			forfeitPayload = {
				type: "match-over",
				winner,
				winnerSide,
				winnerName,
				ranked: Boolean(isRankedCounted),
				format,
				leftName: sides.leftName,
				rightName: sides.rightName,
				p1Score,
				p2Score,
				winScore: this.getEffectiveSettings().winScore,
				stats: statsSummary,
				eloResult,
				forfeit: true,
				forfeitReason: forfeitMsg,
				roomClosed: isHost
			};
		}

		const wasPlaying = this.phase === "playing";
		const wasGameover = this.phase === "gameover";
		if (wasPlaying || wasGameover) {
			this._stopLoop();
			this._destroyHeadless();
			this._anyAway = false;
			this._cachedSides = null;
		}

		this.seats[seatKey] = null;
		this.members.delete(ws);
		this.onDetachSocket?.(ws);

		if (isHost) {
			const closeReason = forfeitMsg || "Host closed the room.";
			for (const other of this.members.values()) {
				this.onDetachSocket?.(other.ws);
				if (forfeitPayload) {
					this._sendJson(other.ws, forfeitPayload);
				} else {
					this._sendJson(other.ws, {
						type: "opponent-left",
						reason: closeReason
					});
				}
			}
			this.members.clear();
			this.seats = { redFront: null, redBack: null, blueFront: null, blueBack: null };
			this.close();
			return;
		}

		for (const m of this.members.values()) {
			m.ready = m.seat === "play" && m.ws === this.hostWs;
			m.away = false;
			m.rematchReady = false;
			m.jump = false;
			m.seq = -1;
		}

		if (forfeitPayload) {
			this.phase = "gameover";
			for (const m of this.members.values()) {
				m.inGameover = true;
			}
			this._broadcastJson(forfeitPayload);
			this._broadcastRoomState();
			this.onStateChange?.();
			return;
		}

		if (wasGameover) {
			const seated = this.getSeatedPlayers();
			const anyPlayerStillViewing = seated.some((m) => m.inGameover);
			if (!anyPlayerStillViewing) {
				for (const m of this.members.values()) {
					if (m.inGameover) {
						m.inGameover = false;
						this._sendJson(m.ws, { type: "back-to-room" });
					}
				}
				this.phase = "waiting";
				this._updatePhaseFromSlots();
			} else {
				const returnedNames = seated.filter((m) => !m.inGameover).map((m) => m.meta?.name || "Player");
				const rematchDisabled = returnedNames.length > 0 || !this.getMatchFormat();
				if (rematchDisabled) {
					for (const m of seated) m.rematchReady = false;
				}
				const readyIds = seated.filter((m) => m.rematchReady).map((m) => m.id);
				this._broadcastJson({
					type: "rematch-state",
					readyIds,
					readyCount: readyIds.length,
					totalCount: seated.length,
					returnedNames,
					rematchDisabled
				});
			}
			this._broadcastRoomState();
			this.onStateChange?.();
			return;
		}

		this.phase = "waiting";
		this._updatePhaseFromSlots();

		if (wasPlaying) {
			this._broadcastJson({
				type: "match-aborted",
				reason: forfeitMsg || `${member.meta.name} left the match.`
			});
		}
		this._broadcastRoomState();
		this.onStateChange?.();
	}

	close() {
		if (this.closed) return;
		this.closed = true;
		this._stopLatencySync();
		this._stopLoop();
		this._destroyHeadless();
		for (const ws of this.members.keys()) {
			this.onDetachSocket?.(ws);
		}
		this.members.clear();
		this.seats = { redFront: null, redBack: null, blueFront: null, blueBack: null };
		this.hostWs = null;
		this.onClose?.(this.pin);
	}
}

module.exports = {
	GameRoom,
	MAX_SPECTATORS,
	SEAT_KEYS,
	DEFAULT_SETTINGS,
	RANKED_SETTINGS,
	sanitizeName,
	sanitizeSettings,
	ALLOWED_EMOTES
};
