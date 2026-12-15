import {
	OnlinePeer,
	MSG_INPUT,
	MSG_STATE,
	MSG_GUEST_STATE,
	decodeStatePacket,
	decodeGuestStatePacket,
	normalizeRad
} from "./net.js";

const LOGIC_HZ = 120;
const LOGIC_STEP_MS = 1000 / LOGIC_HZ;
const RENDER_STEP_MS = 1000 / 60;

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

const HOST_DISABLED_GROUPS = ["P3", "P4"];

const GUEST_DISABLED_GROUPS = [
	"P1",
	"P2",
	"Control P1",
	"Control P2",
	"Arm P1",
	"Arm P2",
	"Arm P3",
	"Arm P4",
	"Ball",
	"Goal",
	"CPU",
	"End"
];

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
		this.phase = "lobby"; // "lobby" | "playing" | "gameover"
		this.role = null; // "host" | "guest"
		this.pin = "";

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
		this.guestTickCounter = 0;

		// Round & simulation tracking
		this.roundId = 0;
		this.hostTick = 0;
		this.pendingSeed = null;
		this.waitingForLayoutStart = false;
		this.guestGroupsLockedForRound = -1;
		this.hostSplitLockedForRound = -1;
		this.hasGuestStateForRound = -1;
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

		// Remote guest state (received by Host)
		this.remoteJump = false;
		this.remoteSeq = -1;
		this.remoteLastRecvMs = 0;
		this.guestTransforms = Array.from({ length: 6 }, () => ({ x: 0, y: 0, a: 0 }));

		// Preallocated guest transform packet payload (sent by Guest)
		this._txGuestTransforms = Array.from({ length: 6 }, () => ({ x: 0, y: 0, a: 0 }));
		this._txGuestState = {
			roundId: 0,
			seq: 0,
			pressed: false,
			historyBits: 0,
			clientTimeMs: 0,
			transforms: this._txGuestTransforms
		};

		// Guest snapshot ring buffer & adaptive interpolation
		this.snapshots = [];
		this.renderTick = 0;
		this.hasRenderTick = false;
		this.lastSoundTick = -1;
		this.lastRenderTimeMs = 0;
		this.guestLastArrivalMs = 0;
		this.guestJitterMs = 2;
		this._guestFrameSnap = null;
		this.guestSound = new GuestSoundPlayer();

		// Preallocated snapshot payload object on Host
		this._txTransforms = Array.from({ length: 12 }, () => ({ x: 0, y: 0, a: 0 }));
		this._txBall = { x: 0, y: 0, a: 0, vx: 0, vy: 0 };
		this._txState = {
			roundId: 0,
			tick: 0,
			flags: 0,
			p1Score: 0,
			p2Score: 0,
			timeScale: 1,
			soundBits: 0,
			hostTimeMs: 0,
			scrollX: 145,
			scrollY: 95,
			layoutScale: 1,
			transforms: this._txTransforms,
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
			if (which === 38 || which === "ArrowUp") return false;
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

	createLobby() {
		this.guestSound.unlock();
		this._resetPeer();
		this.peer = new OnlinePeer();
		this.role = "host";
		this.phase = "lobby";
		this._wirePeer();
		this.pin = this.peer.hostRoom();
		return this.pin;
	}

	joinLobby(pin) {
		this.guestSound.unlock();
		this._resetPeer();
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
		this._applyLobbyPause();
	}

	requestRematch() {
		if (!this.peer || !this.peer.connected) return;
		if (this.role === "host") {
			this._hostStartNextRound(true);
		} else {
			this.peer.sendReliable("rematch-request", {});
			this.ui?.setGameOverStatus("Rematch requested. Waiting for host...");
		}
	}

	_clearAllInputs() {
		this.localKeysDown.clear();
		this.localPointerDown = false;
		this.localJump = false;
		this.remoteJump = false;
		if (this.edgeBurstTimer) {
			clearTimeout(this.edgeBurstTimer);
			this.edgeBurstTimer = null;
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
		this.hostSplitLockedForRound = -1;
		this.hasGuestStateForRound = -1;
		this.guestGroupsLockedForRound = -1;
		this.snapshots.length = 0;
		this.hasRenderTick = false;
		this.lastSoundTick = -1;
		this.guestLastArrivalMs = 0;
		this.guestJitterMs = 2;
		this._guestFrameSnap = null;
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
			this._applyLobbyPause();
			this._resetPeer();
			this.role = null;
			this.ui?.onDisconnected(reason);
		};
		this.peer.onRtt = (ms) => {
			this.ui?.updateHud(ms, this.currentFps, this.peer?.transportMode || "p2p", this.currentLogicHz);
		};
		this.peer.onConnected = () => {
			this.ui?.onPaired(this.role, this.pin);
			this.ui?.updateHud(this.peer?.rttMs || 0, this.currentFps, this.peer?.transportMode || "p2p", this.currentLogicHz);
			if (this.role === "host") {
				setTimeout(() => {
					if (this.peer && this.peer.connected) {
						this._hostStartNextRound(true);
					}
				}, 350);
			} else {
				this._startGuestInputKeepalive();
			}
		};
		this.peer.onFastMessage = (msgType, dv) => {
			if (msgType === MSG_INPUT && this.role === "host") {
				this._onHostReceiveInput(dv);
			} else if (msgType === MSG_GUEST_STATE && this.role === "host") {
				this._onHostReceiveGuestState(dv);
			} else if (msgType === MSG_STATE && this.role === "guest") {
				this._onGuestReceiveState(dv);
			}
		};
		this.peer.onReliableMessage = (msg) => {
			if (!msg || !msg.type) return;
			if (msg.type === "round-start" && this.role === "guest") {
				this._onGuestRoundStart(msg);
			} else if (msg.type === "goal-scored" && this.role === "guest") {
				this._onGuestGoalScored(msg);
			} else if (msg.type === "match-over" && this.role === "guest") {
				this._onMatchOver(msg.winner, msg.p1Score, msg.p2Score);
			} else if (msg.type === "rematch-request" && this.role === "host") {
				this._hostStartNextRound(true);
			} else if (msg.type === "player-away") {
				this.remoteAway = !!msg.away;
				this._updateTabPauseState();
			} else if (msg.type === "leave") {
				this.phase = "lobby";
				this.ui?.setTabPause(false);
				this._applyLobbyPause();
				this._resetPeer();
				this.role = null;
				this.ui?.onDisconnected("Opponent left the match.");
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
		this.hostSplitLockedForRound = -1;
		this.hasGuestStateForRound = -1;
		this.remoteSeq = -1;
		this.lastRafMs = 0;
		this.logicAccumMs = 0;
		this.lastRenderGateMs = 0;
		this.soundBitsThisTick = 0;
		this.matchOverSent = false;
		this.goalTimerStart = 0;
		this.goalBroadcastSentForRound = false;
		this.hostBallZMode = 5;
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

		this.ui?.enterMatch(this.role, this.pin);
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

		this.snapshots.length = 0;
		this.hasRenderTick = false;
		this.lastSoundTick = -1;
		this.guestLastArrivalMs = 0;
		this.guestJitterMs = 2;
		this._guestFrameSnap = null;
		this.guestGroupsLockedForRound = -1;
		this.guestTickCounter = 0;
		this.lastRafMs = 0;
		this.logicAccumMs = 0;
		this.lastRenderGateMs = 0;
		this.guestAppliedBallZMode = 5;
		this.guestGoalPlayedForRound = -1;
		this.pauseSavedTimeScale = 1;
		this.localAway = document.visibilityState !== "visible";
		this.remoteAway = false;
		this._clearAllInputs();
		this.pendingSeed = msg.seed >>> 0;
		this.phase = "playing";

		this.ui?.enterMatch(this.role, this.pin);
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
			if (ball?.behaviors?.Physics && this.role === "host") {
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
		} else if (this.role === "guest" && this.roundTicksElapsed >= 4) {
			this.guestTickCounter++;
			if (!isRelay || (this.guestTickCounter & 1) === 0) {
				this._packAndSendGuestState(this.runtime, performance.now());
			}
		}
	}

	onPrePhysicsTick() {
		if (
			this.phase !== "playing" ||
			this.waitingForLayoutStart ||
			this.isTabPaused() ||
			!this.runtime ||
			this.roundTicksElapsed < 4
		) {
			return;
		}
		const runtime = this.runtime;
		const objs = runtime.objects;

		if (this.role === "host") {
			this._ensureHostSplitLocked(runtime);
			const kinBodies = [
				objs.body3?.getFirstInstance(),
				objs.body4?.getFirstInstance(),
				objs.head3?.getFirstInstance(),
				objs.head4?.getFirstInstance()
			];
			if (this.hasGuestStateForRound === this.roundId) {
				for (let i = 0; i < 4; i++) {
					const inst = kinBodies[i];
					if (!inst) continue;
					const t = this.guestTransforms[i];
					if (inst.behaviors?.Physics?.driveKinematic) {
						inst.behaviors.Physics.driveKinematic(t.x, t.y, t.a);
					} else {
						inst.x = t.x;
						inst.y = t.y;
						inst.angle = t.a;
					}
				}
				const a3 = objs.arm3?.getFirstInstance();
				const a4 = objs.arm4?.getFirstInstance();
				if (a3) {
					a3.x = this.guestTransforms[4].x;
					a3.y = this.guestTransforms[4].y;
					a3.angle = this.guestTransforms[4].a;
				}
				if (a4) {
					a4.x = this.guestTransforms[5].x;
					a4.y = this.guestTransforms[5].y;
					a4.angle = this.guestTransforms[5].a;
				}
			} else {
				for (const inst of kinBodies) {
					inst?.behaviors?.Physics?.stopKinematic?.();
				}
			}
			return;
		}

		if (this.role === "guest") {
			this._ensureGuestSplitLocked(runtime);
			const rightBodies = [
				[0, objs.body?.getFirstInstance()],
				[1, objs.body2?.getFirstInstance()],
				[4, objs.head?.getFirstInstance()],
				[5, objs.head2?.getFirstInstance()]
			];
			const sample = this._sampleGuestSnapshot(performance.now());
			this._guestFrameSnap = sample;
			if (!sample) {
				for (const [, inst] of rightBodies) {
					inst?.behaviors?.Physics?.stopKinematic?.();
				}
				return;
			}

			const { s0, s1, alpha } = sample;
			for (let i = 0; i < rightBodies.length; i++) {
				const [idx, inst] = rightBodies[i];
				if (!inst) continue;
				const p0 = s0.transforms[idx];
				const p1 = s1.transforms[idx];
				const tx = lerp(p0.x, p1.x, alpha);
				const ty = lerp(p0.y, p1.y, alpha);
				const ta = angleLerp(p0.a, p1.a, alpha);
				if (inst.behaviors?.Physics?.driveKinematic) {
					inst.behaviors.Physics.driveKinematic(tx, ty, ta);
				} else {
					inst.x = tx;
					inst.y = ty;
					inst.angle = ta;
				}
			}
		}
	}

	_ensureHostSplitLocked(runtime) {
		if (this.hostSplitLockedForRound === this.roundId) return;
		this.hostSplitLockedForRound = this.roundId;
		this._setGroupsActive(HOST_DISABLED_GROUPS, false);
		const objs = runtime.objects;
		const lockBodies = [
			objs.body3?.getFirstInstance(),
			objs.body4?.getFirstInstance(),
			objs.head3?.getFirstInstance(),
			objs.head4?.getFirstInstance()
		];
		for (const inst of lockBodies) {
			if (inst?.behaviors?.Physics?.setKinematic) {
				inst.behaviors.Physics.setKinematic(true);
			} else if (inst?.behaviors?.Physics) {
				inst.behaviors.Physics.isImmovable = true;
			}
		}
	}

	_ensureGuestSplitLocked(runtime) {
		if (this.guestGroupsLockedForRound === this.roundId) return;
		this.guestGroupsLockedForRound = this.roundId;
		this._setGroupsActive(GUEST_DISABLED_GROUPS, false);
		const objs = runtime.objects;
		const lockBodies = [
			objs.body?.getFirstInstance(),
			objs.body2?.getFirstInstance(),
			objs.head?.getFirstInstance(),
			objs.head2?.getFirstInstance()
		];
		for (const inst of lockBodies) {
			if (inst?.behaviors?.Physics?.setKinematic) {
				inst.behaviors.Physics.setKinematic(true);
			} else if (inst?.behaviors?.Physics) {
				inst.behaviors.Physics.isImmovable = true;
			}
		}
		const balls = objs.balls?.getAllInstances() || [];
		for (const ball of balls) {
			if (ball?.behaviors?.Physics) {
				ball.behaviors.Physics.isEnabled = false;
			}
		}
	}

	_clampLocalHeads(runtime) {
		const objs = runtime.objects;
		const pairs = this.role === "host"
			? [
				[objs.body?.getFirstInstance(), objs.head?.getFirstInstance()],
				[objs.body2?.getFirstInstance(), objs.head2?.getFirstInstance()]
			]
			: [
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
			this._ensureHostSplitLocked(runtime);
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
		const parts = [
			objs.body?.getFirstInstance(),
			objs.body2?.getFirstInstance(),
			objs.body3?.getFirstInstance(),
			objs.body4?.getFirstInstance(),
			objs.head?.getFirstInstance(),
			objs.head2?.getFirstInstance(),
			objs.head3?.getFirstInstance(),
			objs.head4?.getFirstInstance(),
			objs.arm?.getFirstInstance(),
			objs.arm2?.getFirstInstance(),
			objs.arm3?.getFirstInstance(),
			objs.arm4?.getFirstInstance()
		];

		for (let i = 0; i < 12; i++) {
			const inst = parts[i];
			const t = this._txTransforms[i];
			if (inst) {
				t.x = inst.x;
				t.y = inst.y;
				t.a = inst.angle;
			}
		}

		const ball = objs.balls?.getFirstInstance();
		const zMode = this.hostBallZMode & 7;
		let flags =
			(gv.P1Control ? 1 : 0) |
			(gv.P2Control ? 2 : 0) |
			(gv.goal ? 4 : 0) |
			(zMode << 4);

		if (ball) {
			flags |= 128; // ballValid
			if (ball.instVars?.hold) flags |= 8;

			this._txBall.x = ball.x;
			this._txBall.y = ball.y;
			this._txBall.a = ball.angle;
			const vel = ball.behaviors?.Physics?.getVelocity?.() || [0, 0];
			this._txBall.vx = vel[0] || 0;
			this._txBall.vy = vel[1] || 0;
		}

		const st = this._txState;
		st.roundId = this.roundId;
		st.tick = this.hostTick;
		st.flags = flags;
		st.p1Score = gv.p1Score | 0;
		st.p2Score = gv.p2Score | 0;
		st.timeScale = runtime.timeScale;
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

	_onHostReceiveGuestState(dv) {
		if (dv.byteLength < 44) return;
		const gs = decodeGuestStatePacket(dv);
		if (gs.roundId !== this.roundId) return;
		const diff = (gs.seq - this.remoteSeq + 65536) & 0xffff;
		if (this.remoteSeq === -1 || (diff > 0 && diff < 32768) || diff === 0) {
			this.remoteSeq = gs.seq;
			this.remoteJump = gs.pressed;
			this.remoteLastRecvMs = performance.now();
			for (let i = 0; i < 6; i++) {
				this.guestTransforms[i].x = gs.transforms[i].x;
				this.guestTransforms[i].y = gs.transforms[i].y;
				this.guestTransforms[i].a = gs.transforms[i].a;
			}
			this.hasGuestStateForRound = this.roundId;
		}
	}

	_onGuestReceiveState(dv) {
		if (dv.byteLength < 116) return;
		const snap = decodeStatePacket(dv);
		if (snap.roundId !== this.roundId) return;

		const now = performance.now();
		if (this.guestLastArrivalMs) {
			const deltaMs = now - this.guestLastArrivalMs;
			if (deltaMs < 150) {
				const expectedMs = this.peer?.transportMode === "relay" ? 16.6667 : LOGIC_STEP_MS;
				const dev = Math.abs(deltaMs - expectedMs);
				this.guestJitterMs = clamp(this.guestJitterMs * 0.85 + dev * 0.15, 0, 60);
			}
		}
		this.guestLastArrivalMs = now;

		if (snap.soundBits && snap.tick !== this.lastSoundTick) {
			this.lastSoundTick = snap.tick;
			// Skip press (2) and Guest's own jump (1 unless P1 is jumping) since Guest runs Control locally;
			// skip goasoc (128) if goalText already played it.
			const skipMask =
				2 |
				((snap.flags & 1) ? 0 : 1) |
				(this.guestGoalPlayedForRound === this.roundId ? 128 : 0);
			this.guestSound.playBits(snap.soundBits, skipMask);

			if ((snap.soundBits & (8 | 16 | 256)) && this.runtime) {
				try {
					this.runtime.callFunction("createBallFX2");
				} catch (_) {}
			}
		}

		const buf = this.snapshots;
		if (!buf.length) {
			buf.push(snap);
			this.renderTick = snap.tick - 1.4;
			this.hasRenderTick = true;
			this.lastRenderTimeMs = now;
			return;
		}

		const newest = buf[buf.length - 1];
		const delta = (snap.tick - newest.tick + 65536) & 0xffff;
		if (delta === 0) return;
		if (delta < 32768) {
			buf.push(snap);
			if (buf.length > 32) buf.shift();
		}
	}

	_sampleGuestSnapshot(now) {
		const buf = this.snapshots;
		if (!buf.length || !this.hasRenderTick) return null;

		const dtSec = this.lastRenderTimeMs ? Math.min((now - this.lastRenderTimeMs) / 1000, 0.05) : 1 / LOGIC_HZ;
		this.lastRenderTimeMs = now;

		const newestTick = buf[buf.length - 1].tick;
		const oldestTick = buf[0].tick;

		const targetDelayTicks = clamp(1.2 + (this.guestJitterMs / LOGIC_STEP_MS) * 1.2, 1.2, 5.0);
		this.renderTick += dtSec * LOGIC_HZ;
		const targetTick = newestTick - targetDelayTicks;
		const err = targetTick - this.renderTick;
		if (Math.abs(err) > 24) {
			this.renderTick = targetTick;
		} else {
			this.renderTick += err * 0.16;
		}
		if (this.renderTick < oldestTick) {
			this.renderTick = oldestTick;
		}

		let s0 = buf[0];
		let s1 = buf[buf.length - 1];
		let alpha = 1;
		let extrapTicks = 0;

		if (this.renderTick >= newestTick) {
			s0 = s1 = buf[buf.length - 1];
			extrapTicks = Math.min(this.renderTick - newestTick, 4);
		} else {
			for (let i = 0; i < buf.length - 1; i++) {
				if (buf[i].tick <= this.renderTick && this.renderTick <= buf[i + 1].tick) {
					s0 = buf[i];
					s1 = buf[i + 1];
					const span = s1.tick - s0.tick;
					alpha = span > 0 ? (this.renderTick - s0.tick) / span : 1;
					break;
				}
			}
		}

		return { s0, s1, alpha, extrapTicks };
	}

	_tickGuest(runtime, now) {
		// Wait until Tick 4 so OnLayoutStart finishes pinning outlines & skins before disabling Host groups or moving bodies
		if (this.roundTicksElapsed < 4) return;

		this._ensureGuestSplitLocked(runtime);
		this._clampLocalHeads(runtime);

		const objs = runtime.objects;
		// Keep Guest's Left Team arms attached to their bodies and clear grab vars since Host owns ball physics
		const b3 = objs.body3?.getFirstInstance();
		const b4 = objs.body4?.getFirstInstance();
		const a3 = objs.arm3?.getFirstInstance();
		const a4 = objs.arm4?.getFirstInstance();
		const hc3 = objs.handCollision3?.getFirstInstance();
		const hc4 = objs.handCollision4?.getFirstInstance();
		if (b3 && a3) {
			const [ax, ay] = b3.getImagePoint("arm1");
			a3.x = ax;
			a3.y = ay;
			if (a3.instVars) {
				a3.instVars.have = 0;
				a3.instVars.ready = 0;
			}
			if (hc3) {
				const [hx, hy] = a3.getImagePoint(1);
				hc3.x = hx;
				hc3.y = hy;
			}
		}
		if (b4 && a4) {
			const [ax, ay] = b4.getImagePoint("arm1");
			a4.x = ax;
			a4.y = ay;
			if (a4.instVars) {
				a4.instVars.have = 0;
				a4.instVars.ready = 0;
			}
			if (hc4) {
				const [hx, hy] = a4.getImagePoint(1);
				hc4.x = hx;
				hc4.y = hy;
			}
		}
		const balls = objs.balls?.getAllInstances() || [];
		for (const ball of balls) {
			if (ball?.behaviors?.Physics && ball.behaviors.Physics.isEnabled) {
				ball.behaviors.Physics.isEnabled = false;
			}
		}

		const sample = this._guestFrameSnap;
		this._guestFrameSnap = null;
		if (!sample) return;

		this._applyGuestSnapshot(runtime, sample.s0, sample.s1, sample.alpha, sample.extrapTicks);
	}

	_applyGuestSnapshot(runtime, s0, s1, alpha, extrapTicks) {
		const objs = runtime.objects;
		const b1 = objs.body?.getFirstInstance();
		const b2 = objs.body2?.getFirstInstance();
		const a1 = objs.arm?.getFirstInstance();
		const a2 = objs.arm2?.getFirstInstance();
		const a3 = objs.arm3?.getFirstInstance();
		const a4 = objs.arm4?.getFirstInstance();

		// Right Team body/body2/head/head2 were already swept kinematically before world.Step();
		// pin Right Team arms tightly to their shoulders while interpolating arm angles.
		if (a1) {
			if (b1) {
				const [ax, ay] = b1.getImagePoint("arm1");
				a1.x = ax;
				a1.y = ay;
			} else {
				a1.x = lerp(s0.transforms[8].x, s1.transforms[8].x, alpha);
				a1.y = lerp(s0.transforms[8].y, s1.transforms[8].y, alpha);
			}
			a1.angle = angleLerp(s0.transforms[8].a, s1.transforms[8].a, alpha);
		}
		if (a2) {
			if (b2) {
				const [ax, ay] = b2.getImagePoint("arm1");
				a2.x = ax;
				a2.y = ay;
			} else {
				a2.x = lerp(s0.transforms[9].x, s1.transforms[9].x, alpha);
				a2.y = lerp(s0.transforms[9].y, s1.transforms[9].y, alpha);
			}
			a2.angle = angleLerp(s0.transforms[9].a, s1.transforms[9].a, alpha);
		}
		// Note: playerLine & headLine are updated natively by Construct 3 Pin.Tick2() after onTick(),
		// avoiding Pin._dAngle drift when characters tilt!

		const hostTs = s1.timeScale;
		if (!this.isTabPaused()) {
			runtime.timeScale = hostTs;
		}
		if (runtime.layout) {
			runtime.layout.scrollTo(
				lerp(s0.scrollX, s1.scrollX, alpha),
				lerp(s0.scrollY, s1.scrollY, alpha)
			);
			runtime.layout.scale = lerp(s0.layoutScale, s1.layoutScale, alpha);
		}

		const rims = objs.potaSprite?.getAllInstances() || [];
		for (let i = 0; i < rims.length; i++) {
			const r = rims[i];
			if (r.instVars?.which === 0) {
				r.angle = angleLerp(s0.leftRimA, s1.leftRimA, alpha);
			} else if (r.instVars?.which === 1) {
				r.angle = angleLerp(s0.rightRimA, s1.rightRimA, alpha);
			}
		}

		const nets = objs.potaFile?.getAllInstances() || [];
		let lowestNet = null;
		for (let i = 0; i < nets.length; i++) {
			const n = nets[i];
			if (!lowestNet || n.zIndex < lowestNet.zIndex) lowestNet = n;
			if (n.instVars?.which === 0) {
				n.angle = angleLerp(s0.leftNetA, s1.leftNetA, alpha);
				n.width = lerp(s0.leftNetW, s1.leftNetW, alpha);
				n.height = lerp(s0.leftNetH, s1.leftNetH, alpha);
			} else if (n.instVars?.which === 1) {
				n.angle = angleLerp(s0.rightNetA, s1.rightNetA, alpha);
				n.width = lerp(s0.rightNetW, s1.rightNetW, alpha);
				n.height = lerp(s0.rightNetH, s1.rightNetH, alpha);
			}
		}

		const ball = objs.balls?.getFirstInstance();
		if (ball && (s1.flags & 128)) {
			const held = (s1.flags & 8) !== 0;
			const zMode = (s1.flags >> 4) & 7;
			if (ball.instVars) {
				ball.instVars.hold = held ? 1 : 0;
				ball.instVars.who = held && zMode >= 1 && zMode <= 4 ? zMode : 0;
			}

			let bx = lerp(s0.ball.x, s1.ball.x, alpha);
			let by = lerp(s0.ball.y, s1.ball.y, alpha);
			if (held && zMode === 3 && a3) {
				[bx, by] = a3.getImagePoint(1);
			} else if (held && zMode === 4 && a4) {
				[bx, by] = a4.getImagePoint(1);
			} else if (extrapTicks > 0) {
				const extrapSec = (extrapTicks / LOGIC_HZ) * hostTs;
				bx += s1.ball.vx * extrapSec;
				by += s1.ball.vy * extrapSec;
			}
			const ba = angleLerp(s0.ball.a, s1.ball.a, alpha);
			ball.x = bx;
			ball.y = by;
			ball.angle = ba;

			const ballCol = objs.ballCol?.getFirstInstance();
			if (ballCol) {
				ballCol.x = bx;
				ballCol.y = by;
			}

			const ballLine = objs.ballLine?.getFirstInstance();
			if (ballLine) {
				ballLine.x = bx;
				ballLine.y = by;
				ballLine.angle = ba;

				if (zMode !== this.guestAppliedBallZMode) {
					this.guestAppliedBallZMode = zMode;
					let zTarget = null;
					if (zMode === 0) zTarget = lowestNet;
					else if (zMode === 1) zTarget = a1;
					else if (zMode === 2) zTarget = a2;
					else if (zMode === 3) zTarget = a3;
					else if (zMode === 4) zTarget = a4;
					if (zTarget) {
						ballLine.moveAdjacentToInstance(zTarget, false);
					}
				}
			}

			const ballShadow = objs.ballShadow?.getFirstInstance();
			const ground = objs.groundCollision?.getFirstInstance();
			if (ballShadow && ground) {
				ballShadow.x = bx;
				const scale = Math.max(0.2, Math.min(1, 1 - (ground.y - by) / 150));
				ballShadow.width = 16 * scale;
				ballShadow.height = 4 * scale;
			}
		}

		const gv = runtime.globalVars;
		gv.P1Control = s1.flags & 1 ? 1 : 0;
		gv.goal = s1.flags & 4 ? 1 : 0;
		if (gv.p1Score !== s1.p1Score || gv.p2Score !== s1.p2Score) {
			gv.p1Score = s1.p1Score;
			gv.p2Score = s1.p2Score;
			this._syncScoreboardUI(runtime, s1.p1Score, s1.p2Score);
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
		this._clearAllInputs();
		this.ui?.setTabPause(false);
		if (this.runtime) {
			this.runtime.timeScale = 0;
			this._syncScoreboardUI(this.runtime, p1Score, p2Score);
		}
		this.ui?.showGameOver(winner, p1Score, p2Score, this.role);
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
					this._sendGuestInputNow();
					if (this.edgeBurstTimer) clearTimeout(this.edgeBurstTimer);
					this.edgeBurstTimer = setTimeout(() => {
						this.edgeBurstTimer = null;
						this._sendGuestInputNow();
					}, 6);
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

	_packAndSendGuestState(runtime, now) {
		if (!this.peer || !this.peer.connected) return;
		const objs = runtime.objects;
		const parts = [
			objs.body3?.getFirstInstance(),
			objs.body4?.getFirstInstance(),
			objs.head3?.getFirstInstance(),
			objs.head4?.getFirstInstance(),
			objs.arm3?.getFirstInstance(),
			objs.arm4?.getFirstInstance()
		];
		for (let i = 0; i < 6; i++) {
			const inst = parts[i];
			const t = this._txGuestTransforms[i];
			if (inst) {
				t.x = inst.x;
				t.y = inst.y;
				t.a = inst.angle;
			}
		}
		this.inputSeq = (this.inputSeq + 1) & 0xffff;
		this.inputHistoryBits = ((this.inputHistoryBits << 1) | (this.localJump ? 1 : 0)) & 0xff;
		const gs = this._txGuestState;
		gs.roundId = this.roundId;
		gs.seq = this.inputSeq;
		gs.pressed = this.localJump;
		gs.historyBits = this.inputHistoryBits;
		gs.clientTimeMs = Math.floor(now) & 0xffff;
		this.peer.packAndSendGuestState(gs);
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
