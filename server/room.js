"use strict";

const crypto = require("crypto");
const { createHeadlessGame } = require("./c3-headless");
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

const VALID_CHARS = new Set([-1, 0, 1, 2]);
const VALID_ARMS = new Set([0, 1, 2]);
const VALID_COURTS = new Set([0, 1, 2, 3]);
const VALID_BALLS = new Set([-1, 0, 1, 2]);
const VALID_HOOPS = new Set([-1, 0, 1, 2]);

const DEFAULT_SETTINGS = {
	winScore: 5,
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
		chars: src.chars !== undefined ? sanitizeArrayPool(src.chars, VALID_CHARS, prev.chars) : [...prev.chars],
		arms: src.arms !== undefined ? sanitizeArrayPool(src.arms, VALID_ARMS, prev.arms) : [...prev.arms],
		courts: src.courts !== undefined ? sanitizeArrayPool(src.courts, VALID_COURTS, prev.courts) : [...prev.courts],
		balls: src.balls !== undefined ? sanitizeArrayPool(src.balls, VALID_BALLS, prev.balls) : [...prev.balls],
		hoops: src.hoops !== undefined ? sanitizeArrayPool(src.hoops, VALID_HOOPS, prev.hoops) : [...prev.hoops]
	};
}

function pickFrom(arr) {
	return arr[crypto.randomInt(0, arr.length)];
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
		this.guestWs = null;
		this.hostMeta = sanitizePlayerMeta({}, "Player 1");
		this.guestMeta = null;

		this.phase = "waiting"; // "waiting" | "room" | "playing" | "gameover"
		this.closed = false;

		this.settings = sanitizeSettings(DEFAULT_SETTINGS);
		this.hostSide = "right"; // randomized on start, swapped on rematch

		this.guestReady = false;
		this.hostRematchReady = false;
		this.guestRematchReady = false;
		this.hostAway = false;
		this.guestAway = false;

		this.hostJump = false;
		this.guestJump = false;
		this.hostSeq = -1;
		this.guestSeq = -1;

		this.lastEmoteMs = { host: 0, guest: 0 };
		this.pendingRequests = new Map(); // requestId -> { ws, meta, timer }

		this.headlessGame = null;
		this.roundId = 0;
		this.stateTick = 0;
		this.simTickCount = 0;
		this.prevP1Score = 0;
		this.prevP2Score = 0;
		this.goalBroadcastSentForRound = false;
		this.matchOverSent = false;
		this.goalTimerStartMs = 0;
		this.pendingNextRound = false;

		this.loopTimer = null;
		this.latencyTimer = null;
		this.nextFrameMs = 0;
		this.lastActivityMs = Date.now();
		this.startingMatch = false;

		this.stateBuf = Buffer.allocUnsafe(STATE_PACKET_BYTES);
		this.pongBuf = Buffer.allocUnsafe(6);
	}

	touch() {
		this.lastActivityMs = Date.now();
	}

	isPlaying() {
		return (this.phase === "playing" || this.phase === "gameover") && !this.closed;
	}

	getSummary() {
		const isCustomized =
			this.settings.winScore !== 5 ||
			this.settings.chars.length !== 4 ||
			this.settings.arms.length !== 3 ||
			this.settings.courts.length !== 4 ||
			this.settings.balls.length !== 4 ||
			this.settings.hoops.length !== 4;
		return {
			pin: this.pin,
			hostName: this.hostMeta.name,
			hostCountryCode: this.hostMeta.countryCode,
			hostFlag: this.hostMeta.flag,
			hostDevice: this.hostMeta.device,
			hostTier: this.hostMeta.tier,
			hostWins: this.hostMeta.wins,
			playerCount: this.guestWs ? 2 : 1,
			status: this.phase,
			winScore: this.settings.winScore,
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
			this._broadcastJson({
				type: "latency-sync",
				hostRttMs: this.hostMeta?.rttMs || 0,
				guestRttMs: this.guestMeta?.rttMs || 0
			});
		}, 1000);
	}

	_stopLatencySync() {
		if (this.latencyTimer) {
			clearInterval(this.latencyTimer);
			this.latencyTimer = null;
		}
	}

	attachHost(ws, meta) {
		this.hostWs = ws;
		this.hostMeta = sanitizePlayerMeta(meta, "Player 1");
		this.phase = "waiting";
		this.touch();
		this._startLatencySync();
		this._sendJson(ws, {
			type: "room-created",
			pin: this.pin,
			role: "host",
			name: this.hostMeta.name
		});
		this._broadcastRoomState();
		this.onStateChange?.();
	}

	attachGuest(ws, meta) {
		if (this.closed || !this.hostWs || this.guestWs) return false;
		this.guestWs = ws;
		this.guestMeta = sanitizePlayerMeta(meta, "Player 2");
		this.phase = "room";
		this.guestReady = false;
		this.hostAway = false;
		this.guestAway = false;
		this.touch();
		this._rejectAllPendingRequests("Room is now full.");
		this._broadcastRoomState("guest");
		this.onStateChange?.();
		return true;
	}

	updatePlayerMeta(role, metaPatch) {
		const target = role === "host" ? this.hostMeta : this.guestMeta;
		if (!target) return;
		const clean = sanitizePlayerMeta({ ...target, ...metaPatch }, target.name);
		if (role === "host") this.hostMeta = clean;
		else this.guestMeta = clean;
		this._broadcastRoomState();
		this.onStateChange?.();
	}

	addJoinRequest(ws, meta, clientCtx) {
		if (this.closed || !this.hostWs) {
			return { ok: false, error: "Room does not exist." };
		}
		if (this.guestWs) {
			return { ok: false, error: "Room already has 2 players." };
		}
		if (this.phase !== "waiting") {
			return { ok: false, error: "Room is currently unavailable." };
		}
		for (const req of this.pendingRequests.values()) {
			if (req.ws === ws) {
				return { ok: false, error: "Join request already pending." };
			}
		}

		const requestId = crypto.randomBytes(8).toString("hex");
		const cleanMeta = sanitizePlayerMeta(meta, "Player");
		const timer = setTimeout(() => {
			if (!this.pendingRequests.has(requestId)) return;
			this.pendingRequests.delete(requestId);
			this._sendJson(ws, {
				type: "join-request-result",
				pin: this.pin,
				accepted: false,
				reason: "Join request timed out."
			});
			this._sendJson(this.hostWs, {
				type: "join-request-expired",
				requestId
			});
		}, 30000);

		this.pendingRequests.set(requestId, { ws, meta: cleanMeta, clientCtx, timer });
		this.touch();

		this._sendJson(this.hostWs, {
			type: "join-request",
			requestId,
			pin: this.pin,
			player: cleanMeta
		});

		return { ok: true, requestId };
	}

	cancelJoinRequestBySocket(ws) {
		for (const [requestId, req] of this.pendingRequests.entries()) {
			if (req.ws === ws) {
				clearTimeout(req.timer);
				this.pendingRequests.delete(requestId);
				this._sendJson(this.hostWs, {
					type: "join-request-expired",
					requestId
				});
			}
		}
	}

	resolveJoinRequest(requestId, accept) {
		const req = this.pendingRequests.get(requestId);
		if (!req) return { ok: false, error: "Request expired or not found." };
		clearTimeout(req.timer);
		this.pendingRequests.delete(requestId);

		if (!accept) {
			this._sendJson(req.ws, {
				type: "join-request-result",
				pin: this.pin,
				accepted: false,
				reason: "Host declined your request."
			});
			return { ok: true, accepted: false };
		}

		if (this.closed || this.guestWs || req.ws.readyState !== 1) {
			this._sendJson(req.ws, {
				type: "join-request-result",
				pin: this.pin,
				accepted: false,
				reason: "Room is no longer available."
			});
			return { ok: false, error: "Room unavailable." };
		}

		if (req.clientCtx && req.clientCtx.attachedRoom) {
			req.clientCtx.attachedRoom.handleDisconnect(req.clientCtx.attachedRole, "Left room.", { keepSocket: true });
		}
		if (req.clientCtx) {
			req.clientCtx.attachedRoom = this;
			req.clientCtx.attachedRole = "guest";
		}

		this._sendJson(req.ws, {
			type: "join-request-result",
			pin: this.pin,
			accepted: true
		});
		this.attachGuest(req.ws, req.meta);
		return { ok: true, accepted: true };
	}

	_rejectAllPendingRequests(reason) {
		for (const [requestId, req] of this.pendingRequests.entries()) {
			clearTimeout(req.timer);
			this._sendJson(req.ws, {
				type: "join-request-result",
				pin: this.pin,
				accepted: false,
				reason
			});
			this._sendJson(this.hostWs, {
				type: "join-request-expired",
				requestId
			});
		}
		this.pendingRequests.clear();
	}

	_sendJson(ws, obj) {
		if (!ws || ws.readyState !== 1) return;
		try {
			ws.send(JSON.stringify(obj));
		} catch (_) {}
	}

	_broadcastJson(obj) {
		const raw = JSON.stringify(obj);
		if (this.hostWs && this.hostWs.readyState === 1) {
			try { this.hostWs.send(raw); } catch (_) {}
		}
		if (this.guestWs && this.guestWs.readyState === 1) {
			try { this.guestWs.send(raw); } catch (_) {}
		}
	}

	_broadcastBinary(buf) {
		if (this.hostWs && this.hostWs.readyState === 1) {
			try { this.hostWs.send(buf, { binary: true }); } catch (_) {}
		}
		if (this.guestWs && this.guestWs.readyState === 1) {
			try { this.guestWs.send(buf, { binary: true }); } catch (_) {}
		}
	}

	_buildRoomStatePayload(justJoinedRole = null) {
		const guestJoined = Boolean(this.guestWs && this.guestMeta);
		return {
			type: "room-state",
			pin: this.pin,
			phase: this.phase,
			hostSide: this.hostSide,
			host: this.hostMeta,
			guest: guestJoined ? this.guestMeta : null,
			hostName: this.hostMeta.name,
			guestName: guestJoined ? this.guestMeta.name : "",
			hostReady: true,
			guestReady: this.guestReady,
			remoteJoined: Boolean(this.hostWs && guestJoined),
			settings: this.settings,
			justJoinedRole
		};
	}

	_broadcastRoomState(justJoinedRole = null) {
		const base = this._buildRoomStatePayload(justJoinedRole);
		if (this.hostWs && this.hostWs.readyState === 1) {
			this._sendJson(this.hostWs, { ...base, yourRole: "host" });
		}
		if (this.guestWs && this.guestWs.readyState === 1) {
			this._sendJson(this.guestWs, { ...base, yourRole: "guest" });
		}
	}

	_syncInputs() {
		if (!this.headlessGame) return;
		const rightJump = this.hostSide === "right" ? this.hostJump : this.guestJump;
		const leftJump = this.hostSide === "left" ? this.hostJump : this.guestJump;
		this.headlessGame.setInputs(rightJump, leftJump);
	}

	handleBinaryMessage(role, data) {
		this.touch();
		const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
		if (buf.byteLength < 1) return;
		const msgType = buf.readUInt8(0);

		if (msgType === MSG_PING && buf.byteLength >= 6) {
			const clientRtt = decodePingClientRtt(buf);
			if (clientRtt !== null && clientRtt < 9999) {
				if (role === "host" && this.hostMeta) this.hostMeta.rttMs = clientRtt;
				else if (role === "guest" && this.guestMeta) this.guestMeta.rttMs = clientRtt;
			}
			const ws = role === "host" ? this.hostWs : this.guestWs;
			if (ws && ws.readyState === 1) {
				this.pongBuf.writeUInt8(MSG_PONG, 0);
				this.pongBuf.writeUInt8(0, 1);
				this.pongBuf.writeUInt32LE(buf.readUInt32LE(2), 2);
				try { ws.send(this.pongBuf, { binary: true }); } catch (_) {}
			}
			return;
		}

		if (msgType === MSG_INPUT && buf.byteLength >= 8) {
			if (this.phase !== "playing" || this.hostAway || this.guestAway) return;
			const pkt = decodeInputBuffer(buf);
			if (!pkt) return;
			if (role === "host") {
				const diff = (pkt.seq - this.hostSeq + 65536) & 0xffff;
				if (this.hostSeq === -1 || (diff > 0 && diff < 32768) || diff === 0) {
					this.hostSeq = pkt.seq;
					this.hostJump = pkt.pressed;
				}
			} else if (role === "guest") {
				const diff = (pkt.seq - this.guestSeq + 65536) & 0xffff;
				if (this.guestSeq === -1 || (diff > 0 && diff < 32768) || diff === 0) {
					this.guestSeq = pkt.seq;
					this.guestJump = pkt.pressed;
				}
			}
			this._syncInputs();
		}
	}

	async handleJsonMessage(role, msg) {
		if (this.closed || !msg || !msg.type) return;
		this.touch();

		if (msg.type === "update-settings" && role === "host" && (this.phase === "waiting" || this.phase === "room")) {
			this.settings = sanitizeSettings(msg.settings, this.settings);
			this._broadcastRoomState();
			this.onStateChange?.();
			return;
		}

		if (msg.type === "respond-join-request" && role === "host") {
			this.resolveJoinRequest(String(msg.requestId || ""), Boolean(msg.accept));
			return;
		}

		if (msg.type === "kick-guest" && role === "host" && this.phase === "room" && this.guestWs) {
			const kickedWs = this.guestWs;
			this.onDetachSocket?.(kickedWs);
			this._sendJson(kickedWs, {
				type: "kicked",
				reason: "You were kicked by the host."
			});
			this._clearGuestState();
			this._broadcastRoomState();
			this.onStateChange?.();
			return;
		}

		if (msg.type === "room-ready" && role === "guest" && this.phase === "room") {
			this.guestReady = !this.guestReady;
			this._broadcastRoomState();
			return;
		}

		if (msg.type === "start-match" && role === "host" && this.phase === "room") {
			if (!this.guestWs || !this.guestReady || this.startingMatch) {
				if (this.guestWs && !this.guestReady) {
					this._sendJson(this.hostWs, {
						type: "notice",
						message: "Waiting for opponent to press Ready."
					});
				}
				return;
			}
			await this._startMatch(false);
			return;
		}

		if (msg.type === "rematch-vote" && this.phase === "gameover") {
			if (!this.guestWs) return;
			if (role === "host") this.hostRematchReady = true;
			else if (role === "guest") this.guestRematchReady = true;
			this._broadcastJson({
				type: "rematch-state",
				hostReady: this.hostRematchReady,
				guestReady: this.guestRematchReady
			});
			if (this.hostRematchReady && this.guestRematchReady && !this.startingMatch) {
				await this._startMatch(true);
			}
			return;
		}

		if (msg.type === "back-to-room" && this.phase === "gameover") {
			this._stopLoop();
			this._destroyHeadless();
			this.phase = this.guestWs ? "room" : "waiting";
			this.guestReady = false;
			this.hostRematchReady = false;
			this.guestRematchReady = false;
			this.hostAway = false;
			this.guestAway = false;
			this._broadcastJson({ type: "back-to-room" });
			this._broadcastRoomState();
			this.onStateChange?.();
			return;
		}

		if (msg.type === "emote" && this.phase === "playing") {
			const emoji = String(msg.emoji || "");
			if (!ALLOWED_EMOTES.has(emoji)) return;
			const now = Date.now();
			if (now - (this.lastEmoteMs[role] || 0) < 700) return;
			this.lastEmoteMs[role] = now;
			const side = role === "host" ? this.hostSide : (this.hostSide === "left" ? "right" : "left");
			this._broadcastJson({
				type: "emote",
				side,
				emoji
			});
			return;
		}

		if (msg.type === "player-away" && this.phase === "playing") {
			const away = Boolean(msg.away);
			if (role === "host") this.hostAway = away;
			else if (role === "guest") this.guestAway = away;
			const paused = this.hostAway || this.guestAway;
			if (paused) {
				this.hostJump = false;
				this.guestJump = false;
				this._syncInputs();
			}
			this.headlessGame?.setPaused(paused);
			this._broadcastJson({
				type: "tab-pause",
				hostAway: this.hostAway,
				guestAway: this.guestAway
			});
			if (!paused) {
				this.nextFrameMs = performance.now() + FRAME_MS;
			}
			return;
		}

		if (msg.type === "leave-room" || msg.type === "leave") {
			this.handleDisconnect(role, "Opponent left the room.");
		}
	}

	_clearGuestState() {
		this.guestWs = null;
		this.guestMeta = null;
		this.guestReady = false;
		this.guestRematchReady = false;
		this.guestAway = false;
		this.guestJump = false;
		this.guestSeq = -1;
		this.phase = "waiting";
	}

	_rollRoundConfig(isFirstRound) {
		const s = this.settings;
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

		const rndChar = pickFrom(s.chars);
		const rndBall = pickFrom(s.balls);
		let hoopPool = s.hoops;
		// Avoid invalid tall hoop if user allowed other hoops while Heavy Ball is active
		if (rndBall === 0 && hoopPool.length > 1 && hoopPool.includes(0)) {
			const filtered = hoopPool.filter((h) => h !== 0);
			if (filtered.length > 0) hoopPool = filtered;
		}
		const rndGoal = pickFrom(hoopPool);
		const rndPlace = pickFrom(s.courts);
		const rndArm = pickFrom(s.arms);
		return { rndChar, rndBall, rndGoal, rndPlace, rndArm };
	}

	async _startMatch(isRematch = false) {
		this.startingMatch = true;
		try {
			this._stopLoop();
			if (!this.headlessGame) {
				this.headlessGame = await createHeadlessGame(this.rootDir, {
					onRequestNextRound: () => {
						this.pendingNextRound = true;
					}
				});
			}
			if (this.closed || !this.hostWs || !this.guestWs) {
				this._destroyHeadless();
				return;
			}

			if (isRematch) {
				this.hostSide = this.hostSide === "left" ? "right" : "left";
			} else {
				this.hostSide = crypto.randomInt(0, 2) === 0 ? "left" : "right";
			}

			this.phase = "playing";
			this.guestReady = false;
			this.hostRematchReady = false;
			this.guestRematchReady = false;
			this.hostAway = false;
			this.guestAway = false;
			this.hostJump = false;
			this.guestJump = false;
			this.hostSeq = -1;
			this.guestSeq = -1;
			this.headlessGame.setInputs(false, false);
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
			this.close("Server error");
		} finally {
			this.startingMatch = false;
		}
	}

	_beginRound(resetScores) {
		this.roundId = (this.roundId + 1) & 0xff;
		if (this.roundId === 0) this.roundId = 1;
		this.stateTick = 0;
		this.goalBroadcastSentForRound = false;
		this.matchOverSent = false;
		this.goalTimerStartMs = 0;
		this.pendingNextRound = false;

		const seed = (Math.random() * 0xffffffff) >>> 0;
		const roundConfig = this._rollRoundConfig(resetScores);
		if (resetScores) {
			this.prevP1Score = 0;
			this.prevP2Score = 0;
		}

		this.headlessGame.startRound(this.roundId, seed, resetScores, roundConfig);
		const scores = resetScores ? { p1Score: 0, p2Score: 0 } : { p1Score: this.prevP1Score, p2Score: this.prevP2Score };

		const leftName = this.hostSide === "left" ? this.hostMeta.name : (this.guestMeta?.name || "Opponent");
		const rightName = this.hostSide === "right" ? this.hostMeta.name : (this.guestMeta?.name || "Opponent");

		this._broadcastJson({
			type: "round-start",
			roundId: this.roundId,
			seed,
			p1Score: scores.p1Score,
			p2Score: scores.p2Score,
			winScore: this.settings.winScore,
			hostSide: this.hostSide,
			leftName,
			rightName,
			roundConfig
		});
	}

	_startLoop() {
		this._stopLoop();
		this.nextFrameMs = performance.now() + FRAME_MS;
		const winScore = this.settings.winScore;

		const tickStep = async () => {
			if (this.closed || this.phase !== "playing" || !this.headlessGame) return;

			const now = performance.now();
			if (!this.hostAway && !this.guestAway) {
				this._syncInputs();
				this.simTickCount++;
				const simTimeMs = 1000 + this.simTickCount * FRAME_MS;
				await this.headlessGame.stepTick(simTimeMs);

				if (!this.closed && this.phase === "playing" && this.headlessGame) {
					const scores = this.headlessGame.getScores();
					if (!this.goalBroadcastSentForRound && scores.goal >= 1 && (scores.p1Score !== this.prevP1Score || scores.p2Score !== this.prevP2Score)) {
						this.goalBroadcastSentForRound = true;
						this.goalTimerStartMs = now;
						const scorer = scores.p1Score > this.prevP1Score ? 1 : 0;
						this.prevP1Score = scores.p1Score;
						this.prevP2Score = scores.p2Score;
						this._broadcastJson({
							type: "goal-scored",
							scorer,
							p1Score: this.prevP1Score,
							p2Score: this.prevP2Score
						});
					}

					const reachedWin = scores.p1Score >= winScore || scores.p2Score >= winScore;
					if (!this.matchOverSent && scores.goal >= 1 && reachedWin) {
						if (!this.goalTimerStartMs) this.goalTimerStartMs = now;
						if (now - this.goalTimerStartMs >= 900) {
							this.matchOverSent = true;
							const winner = scores.p1Score >= winScore ? 1 : 2; // 1 = right (p1), 2 = left (p2)
							const winnerSide = winner === 1 ? "right" : "left";
							const winnerRole = this.hostSide === winnerSide ? "host" : "guest";
							const leftMeta = this.hostSide === "left" ? this.hostMeta : this.guestMeta;
							const rightMeta = this.hostSide === "right" ? this.hostMeta : this.guestMeta;

							this.phase = "gameover";
							this.hostJump = false;
							this.guestJump = false;
							this.hostRematchReady = false;
							this.guestRematchReady = false;
							this._stopLoop();

							this.onMatchComplete?.({
								hostRole: "host",
								hostSide: this.hostSide,
								winner,
								winnerSide,
								winnerRole,
								leftUserId: leftMeta?.userId || null,
								leftName: leftMeta?.name || "Left",
								rightUserId: rightMeta?.userId || null,
								rightName: rightMeta?.name || "Right",
								leftScore: scores.p2Score,
								rightScore: scores.p1Score,
								winScore,
								hostWs: this.hostWs,
								guestWs: this.guestWs
							});

							this._broadcastJson({
								type: "match-over",
								winner,
								winnerSide,
								winnerRole,
								hostSide: this.hostSide,
								leftName: leftMeta?.name || "Left",
								rightName: rightMeta?.name || "Right",
								p1Score: scores.p1Score,
								p2Score: scores.p2Score,
								winScore
							});
							this.onStateChange?.();
							return;
						}
					} else if (scores.goal === 0) {
						this.goalTimerStartMs = 0;
					}

					// Start next round either when C3 requests RestartLayout (scores < 5)
					// OR after the 2s goal celebration if scores >= 5 when custom winScore > 5
					const needNextRoundFallback =
						!reachedWin &&
						scores.goal >= 1 &&
						this.goalTimerStartMs > 0 &&
						now - this.goalTimerStartMs >= 2000;

					if ((this.pendingNextRound || needNextRoundFallback) && !reachedWin) {
						this._beginRound(false);
					} else if (this.headlessGame.getRoundTicksElapsed() >= 2) {
						this.stateTick = (this.stateTick + 1) & 0xffff;
						const st = this.headlessGame.readState(this.roundId, this.stateTick, now);
						packStateBuffer(this.stateBuf, st);
						this._broadcastBinary(this.stateBuf);
					}
				}
			}

			if (!this.closed && this.phase === "playing") {
				const after = performance.now();
				if (after - this.nextFrameMs > FRAME_MS * 4) {
					this.nextFrameMs = after + FRAME_MS;
				} else {
					this.nextFrameMs += FRAME_MS;
				}
				const delay = Math.max(0, this.nextFrameMs - after);
				this.loopTimer = setTimeout(tickStep, delay);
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
			try { this.headlessGame.destroy(); } catch (_) {}
			this.headlessGame = null;
		}
	}

	handleDisconnect(role, reason = "Opponent disconnected.") {
		if (this.closed) return;

		if (role === "guest") {
			const gWs = this.guestWs;
			if (gWs) this.onDetachSocket?.(gWs);
			this._stopLoop();
			this._destroyHeadless();
			this._clearGuestState();
			if (this.hostWs && this.hostWs.readyState === 1) {
				this._sendJson(this.hostWs, {
					type: "guest-left",
					reason
				});
				this._broadcastRoomState();
				this.onStateChange?.();
			} else {
				this.close(reason);
			}
			return;
		}

		// Host disconnected or left: notify guest and close room
		if (this.guestWs && this.guestWs.readyState === 1) {
			this.onDetachSocket?.(this.guestWs);
			this._sendJson(this.guestWs, {
				type: "opponent-left",
				reason
			});
		}
		if (this.hostWs) {
			this.onDetachSocket?.(this.hostWs);
		}
		this.close(reason);
	}

	close() {
		if (this.closed) return;
		this.closed = true;
		this._rejectAllPendingRequests("Room closed.");
		this._stopLatencySync();
		this._stopLoop();
		this._destroyHeadless();
		if (this.hostWs) this.onDetachSocket?.(this.hostWs);
		if (this.guestWs) this.onDetachSocket?.(this.guestWs);
		this.hostWs = null;
		this.guestWs = null;
		this.onClose?.(this.pin);
	}
}

module.exports = {
	GameRoom,
	sanitizeName,
	sanitizeSettings,
	ALLOWED_EMOTES
};
