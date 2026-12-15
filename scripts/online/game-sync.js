import {
	OnlinePeer,
	MSG_INPUT,
	MSG_STATE,
	STATE_PACKET_BYTES,
	decodeStatePacket,
	normalizeRad
} from "./net.js";

const LOGIC_HZ = 120;
const LOGIC_STEP_MS = 1000 / LOGIC_HZ;
const RENDER_STEP_MS = 1000 / 60;

export function sanitizePlayerName(raw, fallback = "Player") {
	const collapsed = String(raw || "").replace(/\s+/g, " ").trim();
	const sliced = Array.from(collapsed).slice(0, 16).join("").trim();
	return sliced || fallback;
}

const CLUTTER_OBJECTS = [
	"title",
	"titleBG",
	"titleChars",
	"startButton",
	"startButton2",
	"moreButton",
	"Game_1",
	"Game_2",
	"Game_3",
	"Game_4",
	"ADS_getItOnApple",
	"ADS_getItOnGoogle",
	"TPG",
	"yandexTrademark",
	"tutorial",
	"pauseButtons",
	"fadeOut"
];

const DISABLED_TOUCH_NAMES = new Set([
	"buttonLeft",
	"buttonRight",
	"pause",
	"pauseButtons",
	"TPG",
	"moreButton",
	"startButton",
	"startButton2",
	"Game_1",
	"Game_2",
	"Game_3",
	"Game_4",
	"ADS_getItOnApple",
	"ADS_getItOnGoogle"
]);

const HOST_DISABLED_GROUPS = ["CPU"];

const GUEST_DISABLED_GROUPS = ["CPU", "Goal", "End"];

const ALWAYS_DISABLED_GROUPS = ["Menu", "MoreGamesButtons", "RHM_ADS"];

const SOUND_BITS = [
	["jump", 1],
	["press", 2],
	["file", 4],
	["metal", 8],
	["bup", 16],
	["refsoc", 32],
	["wrong", 64],
	["goasoc", 128],
	["bellsoc", 256],
	["win", 512]
];

function mulberry32(seed) {
	let a = seed >>> 0;
	return function () {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function lerp(a, b, t) {
	return a + (b - a) * t;
}

function angleLerp(a, b, t) {
	const diff = normalizeRad(b - a);
	return a + diff * t;
}

function clamp(v, min, max) {
	return v < min ? min : v > max ? max : v;
}

class GuestSoundPlayer {
	constructor() {
		this.ctx = null;
		this.buffers = new Map();
		this.loading = false;
	}

	unlock() {
		if (!this.ctx) {
			const AC = window.AudioContext || window.webkitAudioContext;
			if (!AC) return;
			this.ctx = new AC();
		}
		if (this.ctx.state === "suspended") {
			this.ctx.resume().catch(() => {});
		}
		if (!this.loading) {
			this.loading = true;
			this._preload();
		}
	}

	async _preload() {
		for (const [name] of SOUND_BITS) {
			try {
				const res = await fetch(`media/${name}.webm`);
				if (!res.ok) continue;
				const arr = await res.arrayBuffer();
				const buf = await this.ctx.decodeAudioData(arr);
				this.buffers.set(name, buf);
			} catch (_) {}
		}
	}

	playBits(bits, skipMask = 0) {
		const effective = bits & ~skipMask;
		if (!effective || !this.ctx || this.ctx.state !== "running") return;
		for (const [name, mask] of SOUND_BITS) {
			if (effective & mask) {
				const buf = this.buffers.get(name);
				if (buf) {
					const src = this.ctx.createBufferSource();
					src.buffer = buf;
					src.connect(this.ctx.destination);
					src.start();
				}
			}
		}
	}
}

class BasketRandomOnline {
	constructor() {
		this.runtime = null;
		this.peer = null;
		this.ui = null;
		this.phase = "lobby"; // "lobby" | "room" | "playing" | "gameover"
		this.role = null; // "host" | "guest"
		this.pin = "";

		// Player names, room & mutual rematch state
		this.localName = "";
		this.hostName = "Host";
		this.guestName = "Guest";
		this.localRoomReady = false;
		this.remoteRoomReady = false;
		this.remoteHelloReceived = false;
		this.localRematchReady = false;
		this.remoteRematchReady = false;

		// Fixed 120 Hz logic / 60 FPS render pacing state
		this.lastStepMs = 0;
		this.lastRafMs = 0;
		this.logicAccumMs = 0;
		this.lastRenderGateMs = 0;
		this.fpsFrames = 0;
		this.renderFrames = 0;
		this.logicFrames = 0;
		this.fpsLastMs = 0;
		this.currentFps = 60;
		this.currentLogicHz = LOGIC_HZ;

		// Round & simulation tracking
		this.roundId = 0;
		this.hostTick = 0;
		this.pendingSeed = null;
		this.waitingForLayoutStart = false;
		this.hostGroupsLockedForRound = -1;
		this.guestGroupsLockedForRound = -1;
		this.roundTicksElapsed = 0;
		this.soundBitsThisTick = 0;
		this.matchOverSent = false;
		this.goalTimerStart = 0;
		this.goalBroadcastSentForRound = false;
		this.prevP1Score = 0;
		this.prevP2Score = 0;
		this.hostBallZMode = 5;
		this.guestAppliedBallZMode = 5;
		this.guestGoalPlayedForRound = -1;

		// Tab-away pause state
		this.localAway = false;
		this.remoteAway = false;
		this.pauseSavedTimeScale = 1;

		// Local input state
		this.localKeysDown = new Set();
		this.localPointerDown = false;
		this.localJump = false;
		this.inputSeq = 0;
		this.inputHistoryBits = 0;
		this.keepaliveTimer = null;
		this.edgeBurstTimer = null;
		this.edgeBurstTimer2 = null;

		// Remote guest jump (received by Host)
		this.remoteJump = false;
		this.remoteSeq = -1;
		this.remoteLastRecvMs = 0;

		// Guest full-sim + host soft reconciliation state
		this.remoteHostJump = false;
		this.latestHostSnap = null;
		this.lastHostSnapTick = -1;
		this.lastGuestJumpEdgeMs = 0;
		this.possessionMismatchSinceMs = 0;
		this.guestSound = new GuestSoundPlayer();

		// Preallocated 128-byte snapshot payload object on Host
		this._txBodies = Array.from({ length: 4 }, () => ({ x: 0, y: 0, a: 0, vx: 0, vy: 0, av: 0 }));
		this._txHeads = Array.from({ length: 4 }, () => ({ x: 0, y: 0, a: 0 }));
		this._txArmAngles = [0, 0, 0, 0];
		this._txBall = { x: 0, y: 0, a: 0, vx: 0, vy: 0, av: 0 };
		this._txState = {
			roundId: 0,
			tick: 0,
			flags: 0,
			ballMeta: 0,
			p1Score: 0,
			p2Score: 0,
			timeScale: 1,
			hostFlags: 0,
			soundBits: 0,
			hostTimeMs: 0,
			scrollX: 145,
			scrollY: 95,
			layoutScale: 1,
			bodies: this._txBodies,
			heads: this._txHeads,
			armAngles: this._txArmAngles,
			ball: this._txBall,
			leftRimA: 0,
			rightRimA: 0,
			leftNetA: 0,
			leftNetW: 15,
			leftNetH: 15,
			rightNetA: 0,
			rightNetW: 15,
			rightNetH: 15
		};

		this._bindInputListeners();
		this._bindVisibilityListeners();
	}

	attachRuntime(runtime) {
		this.runtime = runtime;
		this._applyLobbyPause();
	}

	registerUI(ui) {
		this.ui = ui;
	}

	isOnlineActive() {
		return this.phase === "playing" && (this.role === "host" || this.role === "guest") && !this.isTabPaused();
	}

	isFixedDtActive() {
		return this.phase === "playing" && !this.localAway && !this.remoteAway;
	}

	getFixedDt() {
		return 1 / LOGIC_HZ;
	}

	isGuestPhysicsLocked() {
		return false;
	}

	isTabPaused() {
		return this.phase === "playing" && (this.localAway || this.remoteAway);
	}

	shouldBlockTimescaleChange() {
		return this.phase !== "playing" || this.isTabPaused();
	}

	getSubstepPlan(timestamp) {
		if (!this.runtime) return { steps: 1, shouldRender: true };
		const now = timestamp || performance.now();

		if (this.phase !== "playing" || this.isTabPaused()) {
			this.lastRafMs = 0;
			this.logicAccumMs = 0;
			this.lastRenderGateMs = 0;
			if (!this.lastStepMs) {
				this.lastStepMs = now;
				return { steps: 1, shouldRender: true };
			}
			const elapsed = now - this.lastStepMs;
			if (elapsed < 15.1) {
				return { steps: 0, shouldRender: false };
			}
			this.lastStepMs = elapsed > 40 ? now : this.lastStepMs + RENDER_STEP_MS;
			return { steps: 1, shouldRender: true };
		}

		const elapsed = this.lastRafMs ? clamp(now - this.lastRafMs, 0, 50) : LOGIC_STEP_MS;
		this.lastRafMs = now;
		this.logicAccumMs += elapsed;
		let steps = Math.floor(this.logicAccumMs / LOGIC_STEP_MS);
		if (steps <= 0) {
			return { steps: 0, shouldRender: false };
		}
		if (steps > 4) {
			steps = 4;
			this.logicAccumMs = 0;
		} else {
			this.logicAccumMs -= steps * LOGIC_STEP_MS;
		}

		let shouldRender = false;
		if (!this.lastRenderGateMs || (now - this.lastRenderGateMs >= 15.2)) {
			this.lastRenderGateMs = (!this.lastRenderGateMs || now - this.lastRenderGateMs > 40)
				? now
				: this.lastRenderGateMs + RENDER_STEP_MS;
			shouldRender = true;
			this.renderFrames++;
		}
		return { steps, shouldRender };
	}

	overrideKeyDown(which) {
		if (this.phase !== "playing" || this.isTabPaused()) return false;
		if (this.role === "host") {
			if (which === 38 || which === "ArrowUp") return this.localJump;
			if (which === 87 || which === "KeyW") return this.remoteJump;
			return false;
		}
		if (this.role === "guest") {
			if (which === 87 || which === "KeyW") return this.localJump;
			if (which === 38 || which === "ArrowUp") return this.remoteHostJump;
			return false;
		}
		return false;
	}

	overrideTouchObject(objName) {
		if (!this.isOnlineActive()) return false;
		if (DISABLED_TOUCH_NAMES.has(objName)) return false;
		return null;
	}

	onZMoveToObject(inst, where, objectClass) {
		if (this.role !== "host" || this.phase !== "playing" || !inst || !objectClass) return;
		if (where !== 1) return; // 1 = behind
		const instName = inst.GetObjectClass?.().GetName?.();
		if (instName !== "ballLine") return;
		const targetName = objectClass.GetName?.();
		if (targetName === "potaFile") this.hostBallZMode = 0;
		else if (targetName === "arm") this.hostBallZMode = 1;
		else if (targetName === "arm2") this.hostBallZMode = 2;
		else if (targetName === "arm3") this.hostBallZMode = 3;
		else if (targetName === "arm4") this.hostBallZMode = 4;
	}

	onAudioPlay(fileName) {
		if (this.role !== "host" || this.phase !== "playing" || !fileName) return;
		for (const [name, mask] of SOUND_BITS) {
			if (fileName === name || fileName.startsWith(name)) {
				this.soundBitsThisTick |= mask;
				break;
			}
		}
	}

	onInterceptRestartLayout() {
		if (this.phase !== "playing") return true;
		if (this.role === "guest") return true;
		if (this.role === "host") {
			this._hostStartNextRound(false);
			return true;
		}
		return false;
	}

	createLobby(playerName) {
		this.guestSound.unlock();
		this._resetPeer();
		this.localName = sanitizePlayerName(playerName, "Player 1");
		this.hostName = this.localName;
		this.guestName = "Opponent";
		this.peer = new OnlinePeer();
		this.role = "host";
		this.phase = "lobby";
		this._wirePeer();
		this.pin = this.peer.hostRoom();
		return this.pin;
	}

	joinLobby(pin, playerName) {
		this.guestSound.unlock();
		this._resetPeer();
		this.localName = sanitizePlayerName(playerName, "Player 2");
		this.guestName = this.localName;
		this.hostName = "Host";
		this.peer = new OnlinePeer();
		this.role = "guest";
		this.pin = String(pin).trim();
		this.phase = "lobby";
		this._wirePeer();
		this.peer.joinRoom(this.pin);
	}

	leaveLobbyOrMatch() {
		if (this.peer && this.peer.connected) {
			this.peer.sendReliable("leave", {});
		}
		this._resetPeer();
		this.role = null;
		this.pin = "";
		this.phase = "lobby";
		this.localAway = false;
		this.remoteAway = false;
		this.ui?.setTabPause(false);
		this.ui?.hideNameTags?.();
		this._applyLobbyPause();
	}

	getRoomState() {
		return {
			role: this.role,
			pin: this.pin,
			hostName: this.hostName,
			guestName: this.guestName,
			hostReady: this.role === "host" ? true : this.remoteHelloReceived,
			guestReady: this.role === "guest" ? this.localRoomReady : this.remoteRoomReady,
			remoteJoined: this.remoteHelloReceived,
			transportMode: this.peer?.transportMode || "p2p",
			rttMs: this.peer?.rttMs || 0
		};
	}

	getRemoteName() {
		return this.role === "host" ? this.guestName : this.hostName;
	}

	hostStartMatch() {
		if (this.role !== "host" || this.phase !== "room" || !this.peer?.connected) return;
		this._hostStartNextRound(true);
	}

	toggleRoomReady() {
		if (this.phase !== "room" || !this.peer?.connected) return;
		this.localRoomReady = !this.localRoomReady;
		this.peer.sendReliable("room-ready", { ready: this.localRoomReady });
		this.ui?.updateRoom?.(this.getRoomState());
	}

	returnToRoom() {
		if (this.phase !== "gameover" || !this.peer?.connected) return;
		this.peer.sendReliable("back-to-room", {});
		this._enterRoomFromMatch();
	}

	_enterRoomFromMatch() {
		this.phase = "room";
		this.localRoomReady = false;
		this.remoteRoomReady = false;
		this.localRematchReady = false;
		this.remoteRematchReady = false;
		this.localAway = false;
		this.remoteAway = false;
		this.ui?.setTabPause(false);
		this.ui?.hideNameTags?.();
		this._applyLobbyPause();
		this.ui?.enterRoom?.(this.getRoomState());
	}

	requestRematch() {
		if (this.phase !== "gameover" || !this.peer || !this.peer.connected || this.localRematchReady) return;
		this.localRematchReady = true;
		this.peer.sendReliable("rematch-vote", { ready: true });
		this.ui?.updateRematchState?.(this.localRematchReady, this.remoteRematchReady, this.getRemoteName());
		if (this.role === "host" && this.localRematchReady && this.remoteRematchReady) {
			this._hostStartNextRound(true);
		}
	}

	_clearAllInputs() {
		this.localKeysDown.clear();
		this.localPointerDown = false;
		this.localJump = false;
		this.remoteJump = false;
		this.remoteHostJump = false;
		if (this.edgeBurstTimer) {
			clearTimeout(this.edgeBurstTimer);
			this.edgeBurstTimer = null;
		}
		if (this.edgeBurstTimer2) {
			clearTimeout(this.edgeBurstTimer2);
			this.edgeBurstTimer2 = null;
		}
		if (this.runtime) {
			this.runtime.globalVars.P1Control = 0;
			this.runtime.globalVars.P2Control = 0;
		}
	}

	_resetPeer() {
		if (this.keepaliveTimer) {
			clearInterval(this.keepaliveTimer);
			this.keepaliveTimer = null;
		}
		if (this.peer) {
			this.peer.close();
			this.peer = null;
		}
		this._clearAllInputs();
		this.remoteSeq = -1;
		this.hostGroupsLockedForRound = -1;
		this.guestGroupsLockedForRound = -1;
		this.latestHostSnap = null;
		this.lastHostSnapTick = -1;
		this.lastGuestJumpEdgeMs = 0;
		this.possessionMismatchSinceMs = 0;
		this.localRoomReady = false;
		this.remoteRoomReady = false;
		this.remoteHelloReceived = false;
		this.localRematchReady = false;
		this.remoteRematchReady = false;
		this.matchOverSent = false;
		this.goalTimerStart = 0;
		this.goalBroadcastSentForRound = false;
		this.localAway = false;
		this.remoteAway = false;
	}

	_wirePeer() {
		this.peer.onStatus = (msg) => {
			this.ui?.setStatus(msg);
		};
		this.peer.onError = (msg) => {
			this.ui?.showError(msg);
		};
		this.peer.onDisconnected = (reason) => {
			this.phase = "lobby";
			this.ui?.setTabPause(false);
			this.ui?.hideNameTags?.();
			this._applyLobbyPause();
			this._resetPeer();
			this.role = null;
			this.ui?.onDisconnected(reason);
		};
		this.peer.onRtt = (ms) => {
			this.ui?.updateHud(ms, this.currentFps, this.peer?.transportMode || "p2p", this.currentLogicHz);
			if (this.phase === "room") {
				this.ui?.updateRoom?.(this.getRoomState());
			}
		};
		this.peer.onConnected = () => {
			this.phase = "room";
			this.localRoomReady = false;
			this.remoteRoomReady = false;
			this.remoteHelloReceived = false;
			this.localRematchReady = false;
			this.remoteRematchReady = false;
			this.peer?.sendReliable("room-hello", {
				name: this.localName,
				ready: false
			});
			this.ui?.enterRoom?.(this.getRoomState());
			if (this.role === "guest") {
				this._startGuestInputKeepalive();
			}
		};
		this.peer.onFastMessage = (msgType, dv) => {
			if (msgType === MSG_INPUT && this.role === "host") {
				this._onHostReceiveInput(dv);
			} else if (msgType === MSG_STATE && this.role === "guest") {
				this._onGuestReceiveState(dv);
			}
		};
		this.peer.onReliableMessage = (msg) => {
			if (!msg || !msg.type) return;
			if (msg.type === "room-hello") {
				const remoteName = sanitizePlayerName(msg.name, this.role === "host" ? "Guest" : "Host");
				if (this.role === "host") {
					this.guestName = remoteName;
					if (typeof msg.ready === "boolean") {
						this.remoteRoomReady = msg.ready;
					}
				} else {
					this.hostName = remoteName;
				}
				this.remoteHelloReceived = true;
				if (!msg.isReply) {
					this.peer?.sendReliable("room-hello", {
						name: this.localName,
						ready: this.localRoomReady,
						isReply: true
					});
				}
				this.ui?.updateRoom?.(this.getRoomState());
			} else if (msg.type === "room-ready") {
				this.remoteRoomReady = !!msg.ready;
				this.ui?.updateRoom?.(this.getRoomState());
			} else if (msg.type === "back-to-room") {
				if (this.phase === "gameover") {
					this._enterRoomFromMatch();
				}
			} else if (msg.type === "rematch-vote") {
				if (this.phase !== "gameover") return;
				this.remoteRematchReady = !!msg.ready;
				this.ui?.updateRematchState?.(this.localRematchReady, this.remoteRematchReady, this.getRemoteName());
				if (this.role === "host" && this.localRematchReady && this.remoteRematchReady) {
					this._hostStartNextRound(true);
				}
			} else if (msg.type === "round-start" && this.role === "guest") {
				this._onGuestRoundStart(msg);
			} else if (msg.type === "goal-scored" && this.role === "guest") {
				this._onGuestGoalScored(msg);
			} else if (msg.type === "match-over" && this.role === "guest") {
				this._onMatchOver(msg.winner, msg.p1Score, msg.p2Score);
			} else if (msg.type === "player-away") {
				this.remoteAway = !!msg.away;
				this._updateTabPauseState();
			} else if (msg.type === "leave") {
				this.phase = "lobby";
				this.ui?.setTabPause(false);
				this.ui?.hideNameTags?.();
				this._applyLobbyPause();
				this._resetPeer();
				this.role = null;
				this.ui?.onDisconnected("Opponent left the room.");
			}
		};
	}

	_hostStartNextRound(resetScores) {
		if (!this.runtime || this.role !== "host") return;
		const gv = this.runtime.globalVars;
		if (resetScores) {
			gv.p1Score = 0;
			gv.p2Score = 0;
		}
		this.prevP1Score = gv.p1Score | 0;
		this.prevP2Score = gv.p2Score | 0;
		gv.goal = 0;
		gv.P1Control = 0;
		gv.P2Control = 0;
		gv.menu = 1;
		gv.CPU = 0;
		gv.pause = 0;

		this.roundId = (this.roundId + 1) & 0xff;
		if (this.roundId === 0) this.roundId = 1;
		this.hostTick = 0;
		this.hostGroupsLockedForRound = -1;
		this.guestGroupsLockedForRound = -1;
		this.remoteSeq = -1;
		this.lastRafMs = 0;
		this.logicAccumMs = 0;
		this.lastRenderGateMs = 0;
		this.soundBitsThisTick = 0;
		this.matchOverSent = false;
		this.goalTimerStart = 0;
		this.goalBroadcastSentForRound = false;
		this.hostBallZMode = 5;
		this.localRoomReady = false;
		this.remoteRoomReady = false;
		this.localRematchReady = false;
		this.remoteRematchReady = false;
		this.pauseSavedTimeScale = 1;
		this.localAway = document.visibilityState !== "visible";
		this.remoteAway = false;
		this._clearAllInputs();

		const seed = (Math.random() * 0xffffffff) >>> 0;
		this.pendingSeed = seed;
		this.phase = "playing";
		this.peer?.sendReliable("round-start", {
			roundId: this.roundId,
			seed,
			p1Score: gv.p1Score,
			p2Score: gv.p2Score
		});

		this.ui?.enterMatch(this.role, this.pin, this.localName);
		this._triggerSeededLayoutRestart(seed);
	}

	_onGuestRoundStart(msg) {
		if (!this.runtime || this.role !== "guest") return;
		const gv = this.runtime.globalVars;
		this.roundId = msg.roundId & 0xff;
		gv.p1Score = msg.p1Score | 0;
		gv.p2Score = msg.p2Score | 0;
		gv.goal = 0;
		gv.P1Control = 0;
		gv.P2Control = 0;
		gv.menu = 1;
		gv.CPU = 0;
		gv.pause = 0;

		this.latestHostSnap = null;
		this.lastHostSnapTick = -1;
		this.possessionMismatchSinceMs = 0;
		this.hostGroupsLockedForRound = -1;
		this.guestGroupsLockedForRound = -1;
		this.lastRafMs = 0;
		this.logicAccumMs = 0;
		this.lastRenderGateMs = 0;
		this.guestAppliedBallZMode = 5;
		this.guestGoalPlayedForRound = -1;
		this.localRoomReady = false;
		this.remoteRoomReady = false;
		this.localRematchReady = false;
		this.remoteRematchReady = false;
		this.pauseSavedTimeScale = 1;
		this.localAway = document.visibilityState !== "visible";
		this.remoteAway = false;
		this._clearAllInputs();
		this.pendingSeed = msg.seed >>> 0;
		this.phase = "playing";

		this.ui?.enterMatch(this.role, this.pin, this.localName);
		this._triggerSeededLayoutRestart(this.pendingSeed);
	}

	_onGuestGoalScored(msg) {
		if (!this.runtime || this.role !== "guest" || this.phase !== "playing") return;
		const gv = this.runtime.globalVars;
		gv.p1Score = msg.p1Score | 0;
		gv.p2Score = msg.p2Score | 0;
		this._syncScoreboardUI(this.runtime, gv.p1Score, gv.p2Score);
		this.guestGoalPlayedForRound = this.roundId;

		try {
			this.runtime.callFunction("goalText", msg.scorer ? 1 : 0);
		} catch (_) {}
	}

	_triggerSeededLayoutRestart(seed) {
		this.waitingForLayoutStart = true;
		const ir = self.__c3InternalRuntime;
		if (ir && typeof ir.SetRandomNumberGeneratorCallback === "function") {
			ir.SetRandomNumberGeneratorCallback(mulberry32(seed));
		}
		if (this.runtime) {
			this.runtime.timeScale = 1;
		}
		if (ir) {
			const lm = ir.GetLayoutManager();
			const running = lm.GetMainRunningLayout();
			if (running && !lm.IsPendingChangeMainLayout()) {
				lm.ChangeMainLayout(running);
				ir.GetEventSheetManager().ResetAllGroupsInitialActivation();
			}
		}
	}

	onBeforeLayoutStart(runtime) {
		this.runtime = runtime;
		const gv = runtime.globalVars;
		gv.ScnRefreshRate = LOGIC_HZ;
		gv.divideSmooth_Hz = 1.15;
		gv.angularOffset_Hz = 40;
		gv.angularForce_Hz = 90;
		gv.jumpPower_Hz = 80;
		gv.jumpAddForce_Hz = 3500;
		gv.ballSpeed_Hz = 115;
		gv.armAngleSpeed_Hz = 6;
		gv.snowFrictionValue_Hz = 0;
		gv.ballMaxHeight_Hz = 180;
		gv.menu = 1;
		gv.CPU = 0;
		gv.pause = 0;
		if (this.pendingSeed !== null) {
			const ir = self.__c3InternalRuntime;
			if (ir && typeof ir.SetRandomNumberGeneratorCallback === "function") {
				ir.SetRandomNumberGeneratorCallback(mulberry32(this.pendingSeed));
			}
		}
		this._setGroupsActive(ALWAYS_DISABLED_GROUPS, false);
	}

	onAfterLayoutStart(runtime) {
		this.runtime = runtime;
		this.waitingForLayoutStart = false;
		this.roundTicksElapsed = 0;
		this._cleanupOriginalUI(runtime);
		this._setGroupsActive(ALWAYS_DISABLED_GROUPS, false);

		if (this.phase === "playing") {
			runtime.timeScale = this.isTabPaused() ? 0 : 1;
			this._disablePlayerEnvCollisions(runtime);
			const ground = runtime.objects.groundCollision?.getFirstInstance();
			if (ground) ground.isCollisionEnabled = true;
			const ball = runtime.objects.balls?.getFirstInstance();
			if (ball?.behaviors?.Physics) {
				ball.behaviors.Physics.isImmovable = false;
			}
			this._syncScoreboardUI(runtime, runtime.globalVars.p1Score, runtime.globalVars.p2Score);
			this._updateTabPauseState();
		} else {
			this._applyLobbyPause();
		}
	}

	_disablePlayerEnvCollisions(runtime) {
		const objs = runtime.objects;
		const envInsts = [
			objs.potaP?.getFirstInstance(),
			objs.potaP2?.getFirstInstance(),
			objs.landPhysics2?.getFirstInstance()
		];
		const playerInsts = [
			objs.body?.getFirstInstance(),
			objs.head?.getFirstInstance(),
			objs.body2?.getFirstInstance(),
			objs.head2?.getFirstInstance(),
			objs.body3?.getFirstInstance(),
			objs.head3?.getFirstInstance(),
			objs.body4?.getFirstInstance(),
			objs.head4?.getFirstInstance()
		];
		for (const env of envInsts) {
			const setCol = env?.behaviors?.Physics?.setCollisionsWithInstance;
			if (!setCol) continue;
			for (const p of playerInsts) {
				if (p) {
					try {
						env.behaviors.Physics.setCollisionsWithInstance(p, false);
					} catch (_) {}
				}
			}
		}
	}

	onTick(runtime) {
		this.runtime = runtime;
		const now = performance.now();
		this.fpsFrames++;
		this.logicFrames++;
		if (!this.fpsLastMs) this.fpsLastMs = now;
		if (now - this.fpsLastMs >= 500) {
			const spanMs = now - this.fpsLastMs;
			this.currentLogicHz = Math.round((this.logicFrames * 1000) / spanMs);
			this.currentFps = this.phase === "playing" && !this.isTabPaused()
				? Math.round((this.renderFrames * 1000) / spanMs)
				: Math.round((this.fpsFrames * 1000) / spanMs);
			this.fpsFrames = 0;
			this.renderFrames = 0;
			this.logicFrames = 0;
			this.fpsLastMs = now;
			this.ui?.updateHud(this.peer?.rttMs || 0, this.currentFps, this.peer?.transportMode || "p2p", this.currentLogicHz);
		}

		this._cleanupOriginalUI(runtime);

		if (this.phase !== "playing") {
			if (runtime.timeScale !== 0) runtime.timeScale = 0;
			return;
		}

		if (this.waitingForLayoutStart) {
			return;
		}

		if (this.localAway || this.remoteAway) {
			if (runtime.timeScale !== 0) runtime.timeScale = 0;
			return;
		}

		this.roundTicksElapsed++;

		if (this.role === "host") {
			this._tickHost(runtime, now);
		} else if (this.role === "guest") {
			this._tickGuest(runtime, now);
		}
	}

	onPostTick() {
		if (
			this.phase !== "playing" ||
			this.waitingForLayoutStart ||
			this.isTabPaused() ||
			!this.runtime
		) {
			return;
		}
		const isRelay = this.peer?.transportMode === "relay";
		if (this.role === "host" && this.roundTicksElapsed >= 2) {
			this.hostTick = (this.hostTick + 1) & 0xffff;
			if (!isRelay || (this.hostTick & 1) === 0) {
				this._packAndBroadcastHostState(this.runtime, performance.now());
				this.soundBitsThisTick = 0;
			}
		}
	}

	onPrePhysicsTick() {}

	onAfterRender() {
		if (this.phase !== "playing" || !this.runtime || this.waitingForLayoutStart) {
			this.ui?.hideNameTags?.();
			return;
		}
		const objs = this.runtime.objects;
		const targets = [
			objs.head?.getFirstInstance() || objs.body?.getFirstInstance(),
			objs.head2?.getFirstInstance() || objs.body2?.getFirstInstance(),
			objs.head3?.getFirstInstance() || objs.body3?.getFirstInstance(),
			objs.head4?.getFirstInstance() || objs.body4?.getFirstInstance()
		];
		const fallbackLayer = this.runtime.layout?.getLayer(0) || null;
		const coords = new Array(4);
		for (let i = 0; i < 4; i++) {
			const inst = targets[i];
			const layer = inst?.layer || fallbackLayer;
			if (!inst || !layer || typeof layer.layerToCssPx !== "function") {
				coords[i] = null;
				continue;
			}
			const bb = inst.getBoundingBox();
			const [x, y] = layer.layerToCssPx((bb.left + bb.right) * 0.5, bb.top - 4);
			coords[i] = Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
		}
		this.ui?.updateNameTags?.(coords, this.hostName, this.guestName);
	}

	_clampLocalHeads(runtime) {
		const objs = runtime.objects;
		const pairs = [
			[objs.body?.getFirstInstance(), objs.head?.getFirstInstance()],
			[objs.body2?.getFirstInstance(), objs.head2?.getFirstInstance()],
			[objs.body3?.getFirstInstance(), objs.head3?.getFirstInstance()],
			[objs.body4?.getFirstInstance(), objs.head4?.getFirstInstance()]
		];
		for (const [b, h] of pairs) {
			if (!b || !h || !h.behaviors?.Physics?.clampToAnchor) continue;
			const [nx, ny] = b.getImagePoint("head");
			const vel = b.behaviors?.Physics?.getVelocity?.() || [0, 0];
			h.behaviors.Physics.clampToAnchor(nx, ny, b.angle, vel[0] || 0, vel[1] || 0, 2.5);
		}
	}

	_tickHost(runtime, now) {
		const gv = runtime.globalVars;
		gv.CPU = 0;
		gv.menu = 1;

		if (this.roundTicksElapsed >= 4) {
			if (this.hostGroupsLockedForRound !== this.roundId) {
				this.hostGroupsLockedForRound = this.roundId;
				this._setGroupsActive(HOST_DISABLED_GROUPS, false);
			}
			this._clampLocalHeads(runtime);
		}

		if (!this.goalBroadcastSentForRound && gv.goal === 1 && (gv.p1Score !== this.prevP1Score || gv.p2Score !== this.prevP2Score)) {
			this.goalBroadcastSentForRound = true;
			const scorer = gv.p1Score > this.prevP1Score ? 1 : 0;
			this.prevP1Score = gv.p1Score | 0;
			this.prevP2Score = gv.p2Score | 0;
			this.peer?.sendReliable("goal-scored", {
				scorer,
				p1Score: this.prevP1Score,
				p2Score: this.prevP2Score
			});
			this._syncScoreboardUI(runtime, this.prevP1Score, this.prevP2Score);
		}

		if (!this.matchOverSent && gv.goal === 1 && (gv.p1Score >= 5 || gv.p2Score >= 5)) {
			if (!this.goalTimerStart) this.goalTimerStart = now;
			if (now - this.goalTimerStart >= 900) {
				this.matchOverSent = true;
				const winner = gv.p1Score >= 5 ? 1 : 2;
				this.peer?.sendReliable("match-over", {
					winner,
					p1Score: gv.p1Score,
					p2Score: gv.p2Score
				});
				this._onMatchOver(winner, gv.p1Score, gv.p2Score);
				return;
			}
		} else if (gv.goal === 0) {
			this.goalTimerStart = 0;
		}

		if (this.remoteJump && this.remoteLastRecvMs && now - this.remoteLastRecvMs > 1500) {
			this.remoteJump = false;
		}
	}

	_packAndBroadcastHostState(runtime, now) {
		if (!this.peer || !this.peer.connected) return;
		const gv = runtime.globalVars;
		const objs = runtime.objects;

		const bodyInsts = [
			objs.body?.getFirstInstance(),
			objs.body2?.getFirstInstance(),
			objs.body3?.getFirstInstance(),
			objs.body4?.getFirstInstance()
		];
		for (let i = 0; i < 4; i++) {
			const inst = bodyInsts[i];
			const b = this._txBodies[i];
			if (inst) {
				b.x = inst.x;
				b.y = inst.y;
				b.a = inst.angle;
				const vel = inst.behaviors?.Physics?.getVelocity?.() || [0, 0];
				b.vx = vel[0] || 0;
				b.vy = vel[1] || 0;
				b.av = inst.behaviors?.Physics?.angularVelocity || 0;
			}
		}

		const headInsts = [
			objs.head?.getFirstInstance(),
			objs.head2?.getFirstInstance(),
			objs.head3?.getFirstInstance(),
			objs.head4?.getFirstInstance()
		];
		for (let i = 0; i < 4; i++) {
			const inst = headInsts[i];
			const h = this._txHeads[i];
			if (inst) {
				h.x = inst.x;
				h.y = inst.y;
				h.a = inst.angle;
			}
		}

		const armInsts = [
			objs.arm?.getFirstInstance(),
			objs.arm2?.getFirstInstance(),
			objs.arm3?.getFirstInstance(),
			objs.arm4?.getFirstInstance()
		];
		let armHaveBits = 0;
		for (let i = 0; i < 4; i++) {
			const arm = armInsts[i];
			if (arm) {
				this._txArmAngles[i] = arm.angle;
				if (arm.instVars?.have) armHaveBits |= (1 << i);
			}
		}

		const ball = objs.balls?.getFirstInstance();
		const zMode = this.hostBallZMode & 7;
		let flags =
			(gv.P1Control ? 1 : 0) |
			(gv.P2Control ? 2 : 0) |
			(gv.goal ? 4 : 0) |
			(zMode << 4);
		let ballWho = 0;
		let hostFlags = this.localJump ? 1 : 0;

		if (ball) {
			flags |= 128; // ballValid
			if (ball.instVars?.hold) flags |= 8;
			ballWho = (ball.instVars?.who | 0) & 7;
			const phys = ball.behaviors?.Physics;
			if (phys?.isEnabled) hostFlags |= 2;
			if (phys?.isImmovable) hostFlags |= 4;

			this._txBall.x = ball.x;
			this._txBall.y = ball.y;
			this._txBall.a = ball.angle;
			const vel = phys?.getVelocity?.() || [0, 0];
			this._txBall.vx = vel[0] || 0;
			this._txBall.vy = vel[1] || 0;
			this._txBall.av = phys?.angularVelocity || 0;
		}

		const st = this._txState;
		st.roundId = this.roundId;
		st.tick = this.hostTick;
		st.flags = flags;
		st.ballMeta = ballWho | ((armHaveBits & 0x0f) << 4);
		st.p1Score = gv.p1Score | 0;
		st.p2Score = gv.p2Score | 0;
		st.timeScale = runtime.timeScale;
		st.hostFlags = hostFlags;
		st.soundBits = this.soundBitsThisTick;
		st.hostTimeMs = Math.floor(now) & 0xffff;

		if (runtime.layout) {
			const [sx, sy] = runtime.layout.getScrollPosition();
			st.scrollX = sx;
			st.scrollY = sy;
			st.layoutScale = runtime.layout.scale;
		}

		const rims = objs.potaSprite?.getAllInstances() || [];
		for (let i = 0; i < rims.length; i++) {
			const r = rims[i];
			if (r.instVars?.which === 0) st.leftRimA = r.angle;
			else if (r.instVars?.which === 1) st.rightRimA = r.angle;
		}

		const nets = objs.potaFile?.getAllInstances() || [];
		for (let i = 0; i < nets.length; i++) {
			const n = nets[i];
			if (n.instVars?.which === 0) {
				st.leftNetA = n.angle;
				st.leftNetW = n.width;
				st.leftNetH = n.height;
			} else if (n.instVars?.which === 1) {
				st.rightNetA = n.angle;
				st.rightNetW = n.width;
				st.rightNetH = n.height;
			}
		}

		this.peer.packAndSendState(st);
	}

	_onHostReceiveInput(dv) {
		if (dv.byteLength < 8) return;
		const seq = dv.getUint16(2, true);
		const pressed = dv.getUint8(4) !== 0;
		const diff = (seq - this.remoteSeq + 65536) & 0xffff;
		if (this.remoteSeq === -1 || (diff > 0 && diff < 32768) || diff === 0) {
			this.remoteSeq = seq;
			this.remoteJump = pressed;
			this.remoteLastRecvMs = performance.now();
		}
	}

	_onGuestReceiveState(dv) {
		if (dv.byteLength < STATE_PACKET_BYTES) return;
		const snap = decodeStatePacket(dv);
		if (snap.roundId !== this.roundId) return;

		if (this.lastHostSnapTick !== -1) {
			const delta = (snap.tick - this.lastHostSnapTick + 65536) & 0xffff;
			if (delta === 0 || delta >= 32768) return;
		}
		this.lastHostSnapTick = snap.tick;
		snap.recvMs = performance.now();
		this.latestHostSnap = snap;
		this.remoteHostJump = (snap.hostFlags & 1) !== 0;

		if (snap.soundBits) {
			// Only play referee/end sounds from Host; local sim triggers jump/metal/bup/file/bellsoc natively.
			const refSoundMask = 32 | 64 | 512;
			this.guestSound.playBits(snap.soundBits & refSoundMask, 0);
		}
	}

	_tickGuest(runtime, now) {
		if (this.roundTicksElapsed < 4) return;

		if (this.guestGroupsLockedForRound !== this.roundId) {
			this.guestGroupsLockedForRound = this.roundId;
			this._setGroupsActive(GUEST_DISABLED_GROUPS, false);
		}

		if (this.latestHostSnap) {
			this._reconcileGuestFromHost(runtime, this.latestHostSnap, now);
		}
		this._clampLocalHeads(runtime);
	}

	_applyBallLineZOrder(runtime, zMode) {
		if (zMode === this.guestAppliedBallZMode) return;
		this.guestAppliedBallZMode = zMode;
		const objs = runtime.objects;
		const ballLine = objs.ballLine?.getFirstInstance();
		if (!ballLine) return;

		let zTarget = null;
		if (zMode === 0) {
			const nets = objs.potaFile?.getAllInstances() || [];
			for (let i = 0; i < nets.length; i++) {
				if (!zTarget || nets[i].zIndex < zTarget.zIndex) zTarget = nets[i];
			}
		} else if (zMode === 1) {
			zTarget = objs.arm?.getFirstInstance();
		} else if (zMode === 2) {
			zTarget = objs.arm2?.getFirstInstance();
		} else if (zMode === 3) {
			zTarget = objs.arm3?.getFirstInstance();
		} else if (zMode === 4) {
			zTarget = objs.arm4?.getFirstInstance();
		}
		if (zTarget) {
			ballLine.moveAdjacentToInstance(zTarget, false);
		}
	}

	_reconcileGuestFromHost(runtime, snap, now) {
		const objs = runtime.objects;
		const hostTs = snap.timeScale;
		if (!this.isTabPaused()) {
			runtime.timeScale = hostTs;
		}

		const oneWaySec = Math.min((this.peer?.rttMs || 0) * 0.0005, 0.045);
		const ageSec = clamp((now - snap.recvMs) / 1000, 0, 0.04);
		const predSec = Math.min(ageSec + oneWaySec, 0.065) * hostTs;

		const predPos = (obj) => ({
			x: obj.x + clamp((obj.vx || 0) * predSec, -14, 14),
			y: obj.y + clamp((obj.vy || 0) * predSec, -14, 14),
			a: obj.a + clamp((obj.av || 0) * predSec, -0.35, 0.35)
		});

		const graceMs = clamp((this.peer?.rttMs || 0) + 55, 80, 190);
		const inGuestGrace = (now - this.lastGuestJumpEdgeMs) < graceMs;

		const bodyInsts = [
			objs.body?.getFirstInstance(),
			objs.body2?.getFirstInstance(),
			objs.body3?.getFirstInstance(),
			objs.body4?.getFirstInstance()
		];
		for (let i = 0; i < 4; i++) {
			const inst = bodyInsts[i];
			if (!inst || !inst.behaviors?.Physics?.reconcileBody) continue;
			const b = snap.bodies[i];
			const p = predPos(b);
			const isLeft = i >= 2;
			const posBlend = isLeft ? (inGuestGrace ? 0.03 : 0.12) : 0.22;
			const velBlend = isLeft ? (inGuestGrace ? 0.05 : 0.16) : 0.28;
			const snapDist = isLeft ? (inGuestGrace ? 55 : 34) : 26;
			inst.behaviors.Physics.reconcileBody(p.x, p.y, p.a, b.vx, b.vy, b.av, posBlend, velBlend, snapDist);
		}

		const headInsts = [
			objs.head?.getFirstInstance(),
			objs.head2?.getFirstInstance(),
			objs.head3?.getFirstInstance(),
			objs.head4?.getFirstInstance()
		];
		for (let i = 0; i < 4; i++) {
			const inst = headInsts[i];
			if (!inst || !inst.behaviors?.Physics?.reconcileBody) continue;
			const h = snap.heads[i];
			const b = snap.bodies[i];
			const isLeft = i >= 2;
			const bodyPosBlend = isLeft ? (inGuestGrace ? 0.03 : 0.12) : 0.22;
			const hx = h.x + clamp(b.vx * predSec, -14, 14);
			const hy = h.y + clamp(b.vy * predSec, -14, 14);
			inst.behaviors.Physics.reconcileBody(hx, hy, h.a, b.vx, b.vy, 0, bodyPosBlend * 0.65, 0.10, 24);
		}

		const armInsts = [
			objs.arm?.getFirstInstance(),
			objs.arm2?.getFirstInstance(),
			objs.arm3?.getFirstInstance(),
			objs.arm4?.getFirstInstance()
		];
		for (let i = 0; i < 4; i++) {
			const arm = armInsts[i];
			if (!arm) continue;
			if (i < 2) {
				arm.angle = angleLerp(arm.angle, snap.armAngles[i], 0.25);
			} else if (!inGuestGrace) {
				arm.angle = angleLerp(arm.angle, snap.armAngles[i], 0.14);
			}
		}

		const ball = objs.balls?.getFirstInstance();
		if (ball && (snap.flags & 128)) {
			const hostHold = (snap.flags & 8) !== 0 ? 1 : 0;
			const hostWho = snap.ballMeta & 7;
			const zMode = (snap.flags >> 4) & 7;
			const hostPhysEnabled = (snap.hostFlags & 2) !== 0;
			const hostImmovable = (snap.hostFlags & 4) !== 0;
			const localHold = ball.instVars?.hold ? 1 : 0;
			const localWho = (ball.instVars?.who | 0) & 7;

			if (localHold !== hostHold || localWho !== hostWho) {
				if (!this.possessionMismatchSinceMs) {
					this.possessionMismatchSinceMs = now;
				}
				if (now - this.possessionMismatchSinceMs >= graceMs) {
					if (ball.instVars) {
						ball.instVars.hold = hostHold;
						ball.instVars.who = hostWho;
					}
					for (let i = 0; i < 4; i++) {
						const arm = armInsts[i];
						if (arm?.instVars) {
							arm.instVars.have = (snap.ballMeta >> (4 + i)) & 1;
							arm.instVars.ready = 0;
						}
					}
					if (ball.behaviors?.Physics) {
						ball.behaviors.Physics.isEnabled = hostPhysEnabled;
						ball.behaviors.Physics.isImmovable = hostImmovable;
					}
					this._applyBallLineZOrder(runtime, zMode);
					this.possessionMismatchSinceMs = 0;
				}
			} else {
				this.possessionMismatchSinceMs = 0;
			}

			if (!hostHold && ball.behaviors?.Physics?.isEnabled && ball.behaviors.Physics.reconcileBody) {
				const bp = predPos(snap.ball);
				ball.behaviors.Physics.reconcileBody(
					bp.x,
					bp.y,
					bp.a,
					snap.ball.vx,
					snap.ball.vy,
					snap.ball.av,
					0.20,
					0.25,
					28
				);
			} else if (hostHold) {
				this._applyBallLineZOrder(runtime, zMode);
			}
		}

		const camBlend = (snap.flags & 4) ? 0.45 : 0.22;
		if (runtime.layout) {
			const [sx, sy] = runtime.layout.getScrollPosition();
			runtime.layout.scrollTo(
				lerp(sx, snap.scrollX, camBlend),
				lerp(sy, snap.scrollY, camBlend)
			);
			runtime.layout.scale = lerp(runtime.layout.scale, snap.layoutScale, camBlend);
		}

		const rims = objs.potaSprite?.getAllInstances() || [];
		for (let i = 0; i < rims.length; i++) {
			const r = rims[i];
			if (r.instVars?.which === 0) {
				r.angle = angleLerp(r.angle, snap.leftRimA, 0.22);
			} else if (r.instVars?.which === 1) {
				r.angle = angleLerp(r.angle, snap.rightRimA, 0.22);
			}
		}

		const nets = objs.potaFile?.getAllInstances() || [];
		for (let i = 0; i < nets.length; i++) {
			const n = nets[i];
			if (n.instVars?.which === 0) {
				n.angle = angleLerp(n.angle, snap.leftNetA, 0.22);
				n.width = lerp(n.width, snap.leftNetW, 0.22);
				n.height = lerp(n.height, snap.leftNetH, 0.22);
			} else if (n.instVars?.which === 1) {
				n.angle = angleLerp(n.angle, snap.rightNetA, 0.22);
				n.width = lerp(n.width, snap.rightNetW, 0.22);
				n.height = lerp(n.height, snap.rightNetH, 0.22);
			}
		}

		const gv = runtime.globalVars;
		gv.goal = snap.flags & 4 ? 1 : 0;
		if (gv.p1Score !== snap.p1Score || gv.p2Score !== snap.p2Score) {
			gv.p1Score = snap.p1Score;
			gv.p2Score = snap.p2Score;
			this._syncScoreboardUI(runtime, snap.p1Score, snap.p2Score);
		}
	}

	_syncScoreboardUI(runtime, p1Score, p2Score) {
		const fonts = runtime.objects.fontWonder?.getAllInstances() || [];
		for (const f of fonts) {
			f.isVisible = true;
			if (f.instVars?.which === 1) {
				f.text = String(p1Score);
			} else if (f.instVars?.which === 0) {
				f.text = String(p2Score);
			}
		}
		const bgs = runtime.objects.scoreBG?.getAllInstances() || [];
		for (const bg of bgs) {
			bg.isVisible = true;
			bg.animationFrame = 0;
		}
	}

	_onMatchOver(winner, p1Score, p2Score) {
		this.phase = "gameover";
		this.localAway = false;
		this.remoteAway = false;
		this.localRematchReady = false;
		this.remoteRematchReady = false;
		this._clearAllInputs();
		this.ui?.setTabPause(false);
		this.ui?.hideNameTags?.();
		if (this.runtime) {
			this.runtime.timeScale = 0;
			this._syncScoreboardUI(this.runtime, p1Score, p2Score);
		}
		this.ui?.showGameOver(winner, p1Score, p2Score, this.role, this.hostName, this.guestName);
	}

	_applyLobbyPause() {
		this._clearAllInputs();
		if (!this.runtime) return;
		this.runtime.timeScale = 0;
		this._cleanupOriginalUI(this.runtime);
	}

	_cleanupOriginalUI(runtime) {
		const layout = runtime.layout;
		if (!layout) return;
		const topLayer = layout.getLayer("Top");
		if (topLayer) {
			topLayer.isVisible = true;
			topLayer.opacity = 1;
		}
		const opLayer = layout.getLayer("OP");
		if (opLayer) {
			opLayer.isVisible = false;
		}
		const uiLayer = layout.getLayer("UI");
		if (uiLayer) {
			uiLayer.isVisible = true;
			uiLayer.opacity = 1;
		}

		for (const name of CLUTTER_OBJECTS) {
			const objClass = runtime.objects[name];
			if (!objClass) continue;
			const insts = objClass.getAllInstances();
			for (let i = 0; i < insts.length; i++) {
				insts[i].destroy();
			}
		}

		const pauses = runtime.objects.pause?.getAllInstances() || [];
		for (let i = 0; i < pauses.length; i++) {
			pauses[i].isVisible = false;
			pauses[i].x = -9999;
			pauses[i].y = -9999;
		}

		const fonts = runtime.objects.fontWonder?.getAllInstances() || [];
		for (const f of fonts) f.isVisible = true;
		const bgs = runtime.objects.scoreBG?.getAllInstances() || [];
		for (const bg of bgs) {
			bg.isVisible = true;
			bg.animationFrame = 0;
		}
	}

	_setGroupsActive(names, active) {
		const ir = self.__c3InternalRuntime;
		const esm = ir?.GetEventSheetManager?.();
		if (!esm) return;
		for (const name of names) {
			const grp = esm.GetEventGroupByName(name);
			if (grp) grp.SetGroupActive(active);
		}
	}

	_updateTabPauseState() {
		if (this.phase !== "playing") {
			this.ui?.setTabPause(false);
			return;
		}
		const paused = this.localAway || this.remoteAway;
		if (paused) {
			this._clearAllInputs();
			if (this.runtime) {
				if (this.runtime.timeScale > 0) {
					this.pauseSavedTimeScale = this.runtime.timeScale;
				}
				this.runtime.timeScale = 0;
			}
			this.ui?.setTabPause(true, this.localAway, this.remoteAway);
		} else {
			this.lastStepMs = 0;
			this.lastRafMs = 0;
			this.logicAccumMs = 0;
			this.lastRenderGateMs = 0;
			this.lastRenderTimeMs = 0;
			if (this.runtime) {
				this.runtime.timeScale = this.pauseSavedTimeScale || 1;
			}
			this.ui?.setTabPause(false);
		}
	}

	_bindVisibilityListeners() {
		document.addEventListener("visibilitychange", () => {
			if (this.phase !== "playing") return;
			const away = document.visibilityState !== "visible";
			if (away === this.localAway) return;
			this.localAway = away;
			this.peer?.sendReliable("player-away", { away });
			if (away && this.role === "guest" && this.peer?.connected) {
				this._clearAllInputs();
				this._sendGuestInputNow();
			}
			this._updateTabPauseState();
		});
	}

	_bindInputListeners() {
		const isJumpKey = (e) =>
			e.code === "Space" || e.code === "KeyW" || e.code === "ArrowUp";

		const isBlockedTarget = (target) => {
			if (document.querySelector("dialog[open]")) return true;
			if (!target || !target.closest) return false;
			return Boolean(target.closest("dialog, button, input, a, .hud-interactive"));
		};

		const recomputeLocalJump = () => {
			const next =
				this.phase === "playing" &&
				!this.isTabPaused() &&
				!document.querySelector("dialog[open]") &&
				(this.localKeysDown.size > 0 || this.localPointerDown);
			if (next !== this.localJump) {
				this.localJump = next;
				this.guestSound.unlock();

				if (this.role === "guest" && this.peer?.connected) {
					this.lastGuestJumpEdgeMs = performance.now();
					this._sendGuestInputNow();
					if (this.edgeBurstTimer) clearTimeout(this.edgeBurstTimer);
					this.edgeBurstTimer = setTimeout(() => {
						this.edgeBurstTimer = null;
						this._sendGuestInputNow();
					}, 6);
					if (this.edgeBurstTimer2) clearTimeout(this.edgeBurstTimer2);
					this.edgeBurstTimer2 = setTimeout(() => {
						this.edgeBurstTimer2 = null;
						this._sendGuestInputNow();
					}, 16);
				}
			}
		};

		window.addEventListener("keydown", (e) => {
			if (this.phase !== "playing" || this.isTabPaused()) return;
			if (isBlockedTarget(e.target)) return;
			if (isJumpKey(e)) {
				e.preventDefault();
				if (!this.localKeysDown.has(e.code)) {
					this.localKeysDown.add(e.code);
					recomputeLocalJump();
				}
			}
		});

		window.addEventListener("keyup", (e) => {
			if (this.localKeysDown.delete(e.code)) {
				recomputeLocalJump();
			}
		});

		window.addEventListener("pointerdown", (e) => {
			if (this.phase !== "playing" || this.isTabPaused()) return;
			if (isBlockedTarget(e.target)) return;
			this.localPointerDown = true;
			recomputeLocalJump();
		});

		const releasePointer = () => {
			if (this.localPointerDown) {
				this.localPointerDown = false;
				recomputeLocalJump();
			}
		};
		window.addEventListener("pointerup", releasePointer);
		window.addEventListener("pointercancel", releasePointer);
		window.addEventListener("blur", () => {
			this.localKeysDown.clear();
			this.localPointerDown = false;
			recomputeLocalJump();
		});
	}

	_sendGuestInputNow() {
		if (this.role !== "guest" || !this.peer?.connected) return;
		this.inputSeq = (this.inputSeq + 1) & 0xffff;
		this.inputHistoryBits = ((this.inputHistoryBits << 1) | (this.localJump ? 1 : 0)) & 0xff;
		this.peer.sendInput(
			2,
			this.inputSeq,
			this.localJump,
			this.inputHistoryBits,
			Math.floor(performance.now()) & 0xffff
		);
	}

	_startGuestInputKeepalive() {
		if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
		let counter = 0;
		this.keepaliveTimer = setInterval(() => {
			if (this.role !== "guest" || this.phase !== "playing" || this.isTabPaused() || !this.peer?.connected) return;
			counter++;
			if (this.localJump || counter % 3 === 0) {
				this._sendGuestInputNow();
			}
		}, 33);
	}
}

self.__BROnline = new BasketRandomOnline();
window.__BROnline = self.__BROnline;
if (window.__c3PublicRuntime) {
	self.__BROnline.attachRuntime(window.__c3PublicRuntime);
}
export const brOnline = self.__BROnline;
