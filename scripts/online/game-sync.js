import {
	OnlinePeer,
	MSG_INPUT,
	MSG_STATE,
	decodeStatePacket,
	normalizeRad
} from "./net.js";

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
	"pause",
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

const HOST_ONLY_GROUPS = [
	"P1",
	"P2",
	"P3",
	"P4",
	"Control P1",
	"Control P2",
	"Control P3",
	"Control P4",
	"Arm P1",
	"Arm P2",
	"Arm P3",
	"Arm P4",
	"Control",
	"Players",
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
	["goasoc", 128]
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
	let diff = normalizeRad(b - a);
	return a + diff * t;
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

	playBits(bits) {
		if (!bits || !this.ctx || this.ctx.state !== "running") return;
		for (const [name, mask] of SOUND_BITS) {
			if (bits & mask) {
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

		// Fixed 60 Hz pacing state
		this.lastStepMs = 0;
		this.fpsFrames = 0;
		this.fpsLastMs = 0;
		this.currentFps = 60;

		// Round & simulation tracking
		this.roundId = 0;
		this.hostTick = 0;
		this.pendingSeed = null;
		this.guestGroupsLockedForRound = -1;
		this.roundTicksElapsed = 0;
		this.soundBitsThisTick = 0;
		this.matchOverSent = false;
		this.goalTimerStart = 0;

		// Local input state
		this.localKeysDown = new Set();
		this.localPointerDown = false;
		this.localJump = false;
		this.inputSeq = 0;
		this.inputHistoryBits = 0;
		this.keepaliveTimer = null;

		// Remote guest input state (read by Host)
		this.remoteJump = false;
		this.remoteSeq = -1;
		this.remoteLastRecvMs = 0;

		// Guest snapshot ring buffer & interpolation
		this.snapshots = [];
		this.renderTick = 0;
		this.hasRenderTick = false;
		this.lastSoundTick = -1;
		this.lastRenderTimeMs = 0;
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
			soundBits: 0,
			hostTimeMs: 0,
			transforms: this._txTransforms,
			ball: this._txBall
		};

		this._bindInputListeners();
	}

	attachRuntime(runtime) {
		this.runtime = runtime;
		this._applyLobbyPause();
	}

	registerUI(ui) {
		this.ui = ui;
	}

	isOnlineActive() {
		return this.phase === "playing" && (this.role === "host" || this.role === "guest");
	}

	isFixedDtActive() {
		return this.phase === "playing";
	}

	isGuestPhysicsLocked() {
		return this.role === "guest" && this.phase === "playing";
	}

	shouldSkipRafTick(timestamp) {
		if (!this.runtime) return false;
		const now = timestamp || performance.now();
		if (!this.lastStepMs) {
			this.lastStepMs = now;
			return false;
		}
		const elapsed = now - this.lastStepMs;
		// Allow 60 Hz (~16.67 ms) frames with 1.5 ms jitter tolerance so 60Hz displays never skip
		if (elapsed < 15.1) {
			return true;
		}
		// Advance cleanly by 16.6667 ms without accumulating multi-frame spirals
		this.lastStepMs = elapsed > 40 ? now : this.lastStepMs + 16.6666667;
		return false;
	}

	overrideKeyDown(which) {
		if (this.role !== "host" || this.phase !== "playing") return false;
		if (which === 38 || which === "ArrowUp") return this.localJump;
		if (which === 87 || which === "KeyW") return this.remoteJump;
		return false;
	}

	overrideTouchObject(objName) {
		if (DISABLED_TOUCH_NAMES.has(objName)) return false;
		return null;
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

	_resetPeer() {
		if (this.keepaliveTimer) {
			clearInterval(this.keepaliveTimer);
			this.keepaliveTimer = null;
		}
		if (this.peer) {
			this.peer.close();
			this.peer = null;
		}
		this.remoteJump = false;
		this.remoteSeq = -1;
		this.snapshots.length = 0;
		this.hasRenderTick = false;
		this.lastSoundTick = -1;
		this.matchOverSent = false;
		this.goalTimerStart = 0;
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
			this._applyLobbyPause();
			this._resetPeer();
			this.role = null;
			this.ui?.onDisconnected(reason);
		};
		this.peer.onRtt = (ms) => {
			this.ui?.updateHud(ms, this.currentFps);
		};
		this.peer.onConnected = () => {
			this.ui?.onPaired(this.role, this.pin);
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
			} else if (msgType === MSG_STATE && this.role === "guest") {
				this._onGuestReceiveState(dv);
			}
		};
		this.peer.onReliableMessage = (msg) => {
			if (!msg || !msg.type) return;
			if (msg.type === "round-start" && this.role === "guest") {
				this._onGuestRoundStart(msg);
			} else if (msg.type === "match-over" && this.role === "guest") {
				this._onMatchOver(msg.winner, msg.p1Score, msg.p2Score);
			} else if (msg.type === "rematch-request" && this.role === "host") {
				this._hostStartNextRound(true);
			} else if (msg.type === "leave") {
				this.phase = "lobby";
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
		gv.goal = 0;
		gv.P1Control = 0;
		gv.P2Control = 0;
		gv.menu = 1;
		gv.CPU = 0;
		gv.pause = 0;

		this.roundId = (this.roundId + 1) & 0xff;
		if (this.roundId === 0) this.roundId = 1;
		this.hostTick = 0;
		this.soundBitsThisTick = 0;
		this.matchOverSent = false;
		this.goalTimerStart = 0;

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
		this.guestGroupsLockedForRound = -1;
		this.pendingSeed = msg.seed >>> 0;
		this.phase = "playing";

		this.ui?.enterMatch(this.role, this.pin);
		this._triggerSeededLayoutRestart(this.pendingSeed);
	}

	_triggerSeededLayoutRestart(seed) {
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
		gv.ScnRefreshRate = 60;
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
		this.roundTicksElapsed = 0;
		this._cleanupOriginalUI(runtime);
		this._setGroupsActive(ALWAYS_DISABLED_GROUPS, false);

		if (this.phase === "playing") {
			runtime.timeScale = 1;
			// Ensure ground collisions & ball physics are active when skipping menu
			const ground = runtime.objects.groundCollision?.getFirstInstance();
			if (ground) ground.isCollisionEnabled = true;
			const ball = runtime.objects.balls?.getFirstInstance();
			if (ball?.behaviors?.Physics && this.role === "host") {
				ball.behaviors.Physics.isImmovable = false;
			}
			this._syncScoreboardUI(runtime, runtime.globalVars.p1Score, runtime.globalVars.p2Score);
		} else {
			this._applyLobbyPause();
		}
	}

	onTick(runtime) {
		this.runtime = runtime;
		const now = performance.now();
		this.fpsFrames++;
		if (!this.fpsLastMs) this.fpsLastMs = now;
		if (now - this.fpsLastMs >= 500) {
			this.currentFps = Math.round((this.fpsFrames * 1000) / (now - this.fpsLastMs));
			this.fpsFrames = 0;
			this.fpsLastMs = now;
			this.ui?.updateHud(this.peer?.rttMs || 0, this.currentFps);
		}

		this._cleanupOriginalUI(runtime);

		if (this.phase !== "playing") {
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

	_tickHost(runtime, now) {
		const gv = runtime.globalVars;
		gv.CPU = 0;
		gv.menu = 1;

		// Check win condition before original gameOver recreates menu UI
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

		// Safety timeout if a remote guest packet stalled while holding jump (>1.5s without heartbeat)
		if (this.remoteJump && this.remoteLastRecvMs && now - this.remoteLastRecvMs > 1500) {
			this.remoteJump = false;
		}

		this.hostTick = (this.hostTick + 1) & 0xffff;
		this._packAndBroadcastHostState(runtime, now);
		this.soundBitsThisTick = 0;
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
		let flags =
			(gv.P1Control ? 1 : 0) |
			(gv.P2Control ? 2 : 0) |
			(gv.goal ? 4 : 0);

		if (ball) {
			flags |= 128; // ballValid
			if (ball.instVars?.hold) flags |= 8;
			const who = (ball.instVars?.who | 0) & 7;
			flags |= who << 4;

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
		st.soundBits = this.soundBitsThisTick;
		st.hostTimeMs = Math.floor(now) & 0xffff;

		this.peer.packAndSendState(st);
	}

	_onHostReceiveInput(dv) {
		if (dv.byteLength < 8) return;
		const seq = dv.getUint16(2, true);
		const pressed = dv.getUint8(4) !== 0;
		// Handle u16 wraparound
		const diff = (seq - this.remoteSeq + 65536) & 0xffff;
		if (this.remoteSeq === -1 || (diff > 0 && diff < 32768) || diff === 0) {
			this.remoteSeq = seq;
			this.remoteJump = pressed;
			this.remoteLastRecvMs = performance.now();
		}
	}

	_onGuestReceiveState(dv) {
		if (dv.byteLength < 92) return;
		const snap = decodeStatePacket(dv);
		if (snap.roundId !== this.roundId) return;

		if (snap.soundBits && snap.tick !== this.lastSoundTick) {
			this.lastSoundTick = snap.tick;
			this.guestSound.playBits(snap.soundBits);
		}

		// Insert ordered by wrapping u16 tick
		const buf = this.snapshots;
		if (!buf.length) {
			buf.push(snap);
			this.renderTick = snap.tick - 1.5;
			this.hasRenderTick = true;
			this.lastRenderTimeMs = performance.now();
			return;
		}

		const newest = buf[buf.length - 1];
		const delta = (snap.tick - newest.tick + 65536) & 0xffff;
		if (delta === 0) return;
		if (delta < 32768) {
			buf.push(snap);
			if (buf.length > 16) buf.shift();
		}
	}

	_tickGuest(runtime, now) {
		// Disable Host simulation groups after Tick 1's OnLayoutStart finishes pinning playerLine/headLine/skins
		if (this.roundTicksElapsed >= 2 && this.guestGroupsLockedForRound !== this.roundId) {
			this.guestGroupsLockedForRound = this.roundId;
			this._setGroupsActive(HOST_ONLY_GROUPS, false);
		}

		const buf = this.snapshots;
		if (!buf.length || !this.hasRenderTick) return;

		const dtSec = this.lastRenderTimeMs ? Math.min((now - this.lastRenderTimeMs) / 1000, 0.05) : 1 / 60;
		this.lastRenderTimeMs = now;

		const newestTick = buf[buf.length - 1].tick;
		const oldestTick = buf[0].tick;

		// Advance renderTick at 60 ticks/sec with smooth drift correction toward newest - 1.5
		this.renderTick += dtSec * 60;
		const targetTick = newestTick - 1.5;
		const err = targetTick - this.renderTick;
		if (Math.abs(err) > 12) {
			this.renderTick = targetTick;
		} else {
			this.renderTick += err * 0.14;
		}
		if (this.renderTick < oldestTick) {
			this.renderTick = oldestTick;
		}

		// Find bracketing snapshots [s0, s1] around renderTick
		let s0 = buf[0];
		let s1 = buf[buf.length - 1];
		let alpha = 1;
		let extrapTicks = 0;

		if (this.renderTick >= newestTick) {
			s0 = s1 = buf[buf.length - 1];
			extrapTicks = Math.min(this.renderTick - newestTick, 2);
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

		this._applyGuestSnapshot(runtime, s0, s1, alpha, extrapTicks);
	}

	_applyGuestSnapshot(runtime, s0, s1, alpha, extrapTicks) {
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
			if (!inst) continue;
			const a0 = s0.transforms[i];
			const a1 = s1.transforms[i];
			inst.x = lerp(a0.x, a1.x, alpha);
			inst.y = lerp(a0.y, a1.y, alpha);
			inst.angle = angleLerp(a0.a, a1.a, alpha);
		}

		const ball = objs.balls?.getFirstInstance();
		if (ball && (s1.flags & 128)) {
			let bx = lerp(s0.ball.x, s1.ball.x, alpha);
			let by = lerp(s0.ball.y, s1.ball.y, alpha);
			if (extrapTicks > 0) {
				const extrapSec = extrapTicks / 60;
				bx += s1.ball.vx * extrapSec;
				by += s1.ball.vy * extrapSec;
			}
			const ba = angleLerp(s0.ball.a, s1.ball.a, alpha);
			ball.x = bx;
			ball.y = by;
			ball.angle = ba;

			const ballLine = objs.ballLine?.getFirstInstance();
			if (ballLine) {
				ballLine.x = bx;
				ballLine.y = by;
				ballLine.angle = ba;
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
		gv.P2Control = s1.flags & 2 ? 1 : 0;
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
		for (const bg of bgs) bg.isVisible = true;
	}

	_onMatchOver(winner, p1Score, p2Score) {
		this.phase = "gameover";
		if (this.runtime) {
			this.runtime.timeScale = 0;
			this._syncScoreboardUI(this.runtime, p1Score, p2Score);
		}
		this.ui?.showGameOver(winner, p1Score, p2Score, this.role);
	}

	_applyLobbyPause() {
		if (!this.runtime) return;
		this.runtime.timeScale = 0;
		this._cleanupOriginalUI(this.runtime);
	}

	_cleanupOriginalUI(runtime) {
		const layout = runtime.layout;
		if (!layout) return;
		const topLayer = layout.getLayer("Top");
		if (topLayer) {
			topLayer.isVisible = false;
			topLayer.opacity = 0;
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

		const fonts = runtime.objects.fontWonder?.getAllInstances() || [];
		for (const f of fonts) f.isVisible = true;
		const bgs = runtime.objects.scoreBG?.getAllInstances() || [];
		for (const bg of bgs) bg.isVisible = true;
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

	_bindInputListeners() {
		const isJumpKey = (e) =>
			e.code === "Space" || e.code === "KeyW" || e.code === "ArrowUp";

		const isBlockedTarget = (target) => {
			if (!target || !target.closest) return false;
			return Boolean(target.closest("dialog, button, input, a, .hud-interactive"));
		};

		const recomputeLocalJump = () => {
			const next =
				this.phase === "playing" &&
				(this.localKeysDown.size > 0 || this.localPointerDown);
			if (next !== this.localJump) {
				this.localJump = next;
				this.guestSound.unlock();
				if (this.role === "guest" && this.peer?.connected) {
					this._sendGuestInputNow();
				}
			}
		};

		window.addEventListener("keydown", (e) => {
			if (this.phase !== "playing") return;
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
			if (this.phase !== "playing") return;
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
			if (this.role !== "guest" || this.phase !== "playing" || !this.peer?.connected) return;
			counter++;
			// 30 Hz keepalive while holding jump, 10 Hz heartbeat when idle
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
