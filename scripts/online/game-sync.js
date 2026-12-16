import {
	OnlinePeer,
	MSG_STATE,
	STATE_PACKET_BYTES,
	decodeStatePacket,
	normalizeRad
} from "./net.js";

const LOGIC_HZ = 60;
const FRAME_MS = 1000 / LOGIC_HZ;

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

const SERVER_ONLY_GROUPS = [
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

class ClientSoundPlayer {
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
		this.guestName = "Opponent";
		this.localRoomReady = false;
		this.remoteRoomReady = false;
		this.remoteHelloReceived = false;
		this.localRematchReady = false;
		this.remoteRematchReady = false;

		// Fixed 60 Hz pacing state
		this.lastStepMs = 0;
		this.fpsFrames = 0;
		this.fpsLastMs = 0;
		this.currentFps = 60;

		// Round & thin visual state
		this.roundId = 0;
		this.pendingSeed = null;
		this.waitingForLayoutStart = false;
		this.clientGroupsLockedForRound = -1;
		this.roundTicksElapsed = 0;
		this.appliedBallZMode = 5;
		this.goalPlayedForRound = -1;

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

		// Server snapshot ring buffer & adaptive jitter interpolation
		this.snapshots = [];
		this.renderTick = 0;
		this.hasRenderTick = false;
		this.lastSoundTick = -1;
		this.lastRenderTimeMs = 0;
		this.lastArrivalMs = 0;
		this.jitterMs = 2;
		this.soundPlayer = new ClientSoundPlayer();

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

	isGuestPhysicsLocked() {
		// Both clients act as symmetric thin renderers; server runs authoritative Box2D.
		return this.phase === "playing";
	}

	isTabPaused() {
		return this.phase === "playing" && (this.localAway || this.remoteAway);
	}

	shouldBlockTimescaleChange() {
		return this.phase !== "playing" || this.isTabPaused();
	}

	shouldSkipRafTick(timestamp) {
		if (!this.runtime) return false;
		const now = timestamp || performance.now();
		if (!this.lastStepMs) {
			this.lastStepMs = now;
			return false;
		}
		const elapsed = now - this.lastStepMs;
		if (elapsed < 15.1) return true;
		this.lastStepMs = elapsed > 40 ? now : this.lastStepMs + FRAME_MS;
		return false;
	}

	overrideKeyDown() {
		// Server owns all gameplay simulation & jump triggers.
		return false;
	}

	overrideTouchObject(objName) {
		if (!this.isOnlineActive()) return false;
		if (DISABLED_TOUCH_NAMES.has(objName)) return false;
		return null;
	}

	onZMoveToObject() {}

	onAudioPlay() {}

	onInterceptRestartLayout() {
		// Server initiates all layout restarts via round-start.
		return true;
	}

	createLobby(playerName) {
		this.soundPlayer.unlock();
		this._resetPeer();
		this.localName = sanitizePlayerName(playerName, "Player 1");
		this.hostName = this.localName;
		this.guestName = "Opponent";
		this.peer = new OnlinePeer();
		this.role = "host";
		this.pin = "";
		this.phase = "lobby";
		this._wirePeer();
		this.peer.hostRoom(this.localName);
		return "";
	}

	joinLobby(pin, playerName) {
		this.soundPlayer.unlock();
		this._resetPeer();
		this.localName = sanitizePlayerName(playerName, "Player 2");
		this.guestName = this.localName;
		this.hostName = "Host";
		this.peer = new OnlinePeer();
		this.role = "guest";
		this.pin = String(pin).trim();
		this.phase = "lobby";
		this._wirePeer();
		this.peer.joinRoom(this.pin, this.localName);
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
			hostReady: true,
			guestReady: this.role === "guest" ? this.localRoomReady : this.remoteRoomReady,
			remoteJoined: this.remoteHelloReceived,
			transportMode: "server",
			rttMs: this.peer?.rttMs || 0
		};
	}

	getRemoteName() {
		return this.role === "host" ? this.guestName : this.hostName;
	}

	hostStartMatch() {
		this.soundPlayer.unlock();
		if (this.role !== "host" || this.phase !== "room" || !this.peer?.connected) return;
		this.peer.sendReliable("start-match", {});
	}

	toggleRoomReady() {
		this.soundPlayer.unlock();
		if (this.role !== "guest" || this.phase !== "room" || !this.peer?.connected) return;
		this.peer.sendReliable("room-ready", {});
	}

	returnToRoom() {
		if (this.phase !== "gameover" || !this.peer?.connected) return;
		this.peer.sendReliable("back-to-room", {});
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
		this.soundPlayer.unlock();
		if (this.phase !== "gameover" || !this.peer || !this.peer.connected || this.localRematchReady) return;
		this.localRematchReady = true;
		this.peer.sendReliable("rematch-vote", { ready: true });
		this.ui?.updateRematchState?.(this.localRematchReady, this.remoteRematchReady, this.getRemoteName());
	}

	_clearAllInputs() {
		this.localKeysDown.clear();
		this.localPointerDown = false;
		this.localJump = false;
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
		this.snapshots.length = 0;
		this.hasRenderTick = false;
		this.lastSoundTick = -1;
		this.lastRenderTimeMs = 0;
		this.lastArrivalMs = 0;
		this.jitterMs = 2;
		this.clientGroupsLockedForRound = -1;
		this.localRoomReady = false;
		this.remoteRoomReady = false;
		this.remoteHelloReceived = false;
		this.localRematchReady = false;
		this.remoteRematchReady = false;
		this.localAway = false;
		this.remoteAway = false;
	}

	_wirePeer() {
		this.peer.onStatus = (msg) => {
			this.ui?.setStatus(msg);
		};
		this.peer.onPinAssigned = (pin) => {
			this.pin = pin;
			this.ui?.setPin?.(pin);
		};
		this.peer.onError = (msg) => {
			this.phase = "lobby";
			this.ui?.setTabPause(false);
			this.ui?.hideNameTags?.();
			this._applyLobbyPause();
			this._resetPeer();
			this.role = null;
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
			this.ui?.updateHud(ms, this.currentFps, "server");
			if (this.phase === "room") {
				this.ui?.updateRoom?.(this.getRoomState());
			}
		};
		this.peer.onConnected = () => {
			this.phase = "room";
			this._startInputKeepalive();
		};
		this.peer.onFastMessage = (msgType, dv) => {
			if (msgType === MSG_STATE && this.phase === "playing") {
				this._onServerReceiveState(dv);
			}
		};
		this.peer.onReliableMessage = (msg) => {
			if (!msg || !msg.type) return;

			if (msg.type === "room-state") {
				this.pin = msg.pin || this.pin;
				this.hostName = sanitizePlayerName(msg.hostName, "Host");
				this.guestName = sanitizePlayerName(msg.guestName, "Opponent");
				this.remoteHelloReceived = Boolean(msg.remoteJoined);
				if (this.role === "host") {
					this.remoteRoomReady = Boolean(msg.guestReady);
					this.localRoomReady = true;
				} else {
					this.localRoomReady = Boolean(msg.guestReady);
					this.remoteRoomReady = true;
				}
				if (msg.phase === "room" && this.phase !== "room") {
					this.phase = "room";
					this.ui?.enterRoom?.(this.getRoomState());
				} else if (this.phase === "room") {
					this.ui?.updateRoom?.(this.getRoomState());
				}
			} else if (msg.type === "back-to-room") {
				if (this.phase === "gameover") {
					this._enterRoomFromMatch();
				}
			} else if (msg.type === "rematch-state") {
				if (this.phase !== "gameover") return;
				if (this.role === "host") {
					this.localRematchReady = Boolean(msg.hostReady);
					this.remoteRematchReady = Boolean(msg.guestReady);
				} else {
					this.localRematchReady = Boolean(msg.guestReady);
					this.remoteRematchReady = Boolean(msg.hostReady);
				}
				this.ui?.updateRematchState?.(this.localRematchReady, this.remoteRematchReady, this.getRemoteName());
			} else if (msg.type === "round-start") {
				this._onServerRoundStart(msg);
			} else if (msg.type === "goal-scored") {
				this._onServerGoalScored(msg);
			} else if (msg.type === "match-over") {
				this._onMatchOver(msg.winner, msg.p1Score, msg.p2Score);
			} else if (msg.type === "tab-pause") {
				const hostAway = Boolean(msg.hostAway);
				const guestAway = Boolean(msg.guestAway);
				this.localAway = this.role === "host" ? hostAway : guestAway;
				this.remoteAway = this.role === "host" ? guestAway : hostAway;
				this._updateTabPauseState();
			} else if (msg.type === "opponent-left") {
				this.phase = "lobby";
				this.ui?.setTabPause(false);
				this.ui?.hideNameTags?.();
				this._applyLobbyPause();
				this._resetPeer();
				this.role = null;
				this.ui?.onDisconnected(msg.reason || "Opponent left the room.");
			}
		};
	}

	_onServerRoundStart(msg) {
		if (!this.runtime) return;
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
		this.lastRenderTimeMs = 0;
		this.lastArrivalMs = 0;
		this.clientGroupsLockedForRound = -1;
		this.lastStepMs = 0;
		this.appliedBallZMode = 5;
		this.goalPlayedForRound = -1;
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

		if (this.localAway && this.peer?.connected) {
			this.peer.sendReliable("player-away", { away: true });
		}
	}

	_onServerGoalScored(msg) {
		if (!this.runtime || this.phase !== "playing") return;
		const gv = this.runtime.globalVars;
		gv.p1Score = msg.p1Score | 0;
		gv.p2Score = msg.p2Score | 0;
		this._syncScoreboardUI(this.runtime, gv.p1Score, gv.p2Score);
		this.goalPlayedForRound = this.roundId;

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
		this.waitingForLayoutStart = false;
		this.roundTicksElapsed = 0;
		this._cleanupOriginalUI(runtime);
		this._setGroupsActive(ALWAYS_DISABLED_GROUPS, false);

		if (this.phase === "playing") {
			runtime.timeScale = this.isTabPaused() ? 0 : 1;
			const ground = runtime.objects.groundCollision?.getFirstInstance();
			if (ground) ground.isCollisionEnabled = true;
			this._syncScoreboardUI(runtime, runtime.globalVars.p1Score, runtime.globalVars.p2Score);
			this._updateTabPauseState();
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
			const spanMs = now - this.fpsLastMs;
			this.currentFps = Math.round((this.fpsFrames * 1000) / spanMs);
			this.fpsFrames = 0;
			this.fpsLastMs = now;
			this.ui?.updateHud(this.peer?.rttMs || 0, this.currentFps, "server");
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
		this._tickClientRender(runtime, now);
	}

	onPostTick() {}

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

	_onServerReceiveState(dv) {
		if (dv.byteLength < STATE_PACKET_BYTES) return;
		const snap = decodeStatePacket(dv);
		if (snap.roundId !== this.roundId) return;

		const now = performance.now();
		if (this.lastArrivalMs) {
			const deltaMs = now - this.lastArrivalMs;
			if (deltaMs < 150) {
				const dev = Math.abs(deltaMs - FRAME_MS);
				this.jitterMs = clamp(this.jitterMs * 0.85 + dev * 0.15, 0, 60);
			}
		}
		this.lastArrivalMs = now;

		if (snap.soundBits && snap.tick !== this.lastSoundTick) {
			this.lastSoundTick = snap.tick;
			// Skip goasoc (128) if goalText already triggered it for this round
			const skipMask = this.goalPlayedForRound === this.roundId ? 128 : 0;
			this.soundPlayer.playBits(snap.soundBits, skipMask);

			if ((snap.soundBits & (8 | 16 | 256)) && this.runtime) {
				try {
					this.runtime.callFunction("createBallFX2");
				} catch (_) {}
			}
		}

		const buf = this.snapshots;
		if (!buf.length) {
			buf.push(snap);
			this.renderTick = snap.tick - 0.6;
			this.hasRenderTick = true;
			this.lastRenderTimeMs = now;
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

	_tickClientRender(runtime, now) {
		// Wait until Tick 1's OnLayoutStart finishes pinning outlines & skins before disabling sim groups
		if (this.roundTicksElapsed < 2) return;

		if (this.clientGroupsLockedForRound !== this.roundId) {
			this.clientGroupsLockedForRound = this.roundId;
			this._setGroupsActive(SERVER_ONLY_GROUPS, false);
		}

		const buf = this.snapshots;
		if (!buf.length || !this.hasRenderTick) return;

		const dtSec = this.lastRenderTimeMs ? Math.min((now - this.lastRenderTimeMs) / 1000, 0.05) : 1 / 60;
		this.lastRenderTimeMs = now;

		const newestTick = buf[buf.length - 1].tick;
		const oldestTick = buf[0].tick;

		const targetDelayTicks = clamp(0.5 + (this.jitterMs / FRAME_MS) * 1.1, 0.5, 2.2);
		this.renderTick += dtSec * 60;
		const targetTick = newestTick - targetDelayTicks;
		const err = targetTick - this.renderTick;
		if (Math.abs(err) > 12) {
			this.renderTick = targetTick;
		} else {
			this.renderTick += err * 0.18;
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

		this._applyServerSnapshot(runtime, s0, s1, alpha, extrapTicks);
	}

	_applyServerSnapshot(runtime, s0, s1, alpha, extrapTicks) {
		const objs = runtime.objects;
		const a1 = objs.arm?.getFirstInstance();
		const a2 = objs.arm2?.getFirstInstance();
		const a3 = objs.arm3?.getFirstInstance();
		const a4 = objs.arm4?.getFirstInstance();

		const parts = [
			objs.body?.getFirstInstance(),
			objs.body2?.getFirstInstance(),
			objs.body3?.getFirstInstance(),
			objs.body4?.getFirstInstance(),
			objs.head?.getFirstInstance(),
			objs.head2?.getFirstInstance(),
			objs.head3?.getFirstInstance(),
			objs.head4?.getFirstInstance(),
			a1,
			a2,
			a3,
			a4
		];

		for (let i = 0; i < 12; i++) {
			const inst = parts[i];
			if (!inst) continue;
			const p0 = s0.transforms[i];
			const p1 = s1.transforms[i];
			inst.x = lerp(p0.x, p1.x, alpha);
			inst.y = lerp(p0.y, p1.y, alpha);
			inst.angle = angleLerp(p0.a, p1.a, alpha);
		}
		// playerLine & headLine update natively in Construct 3 Pin.Tick2() right after onTick().

		const serverTs = s1.timeScale;
		if (!this.isTabPaused()) {
			runtime.timeScale = serverTs;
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
			let bx = lerp(s0.ball.x, s1.ball.x, alpha);
			let by = lerp(s0.ball.y, s1.ball.y, alpha);
			if (extrapTicks > 0) {
				const extrapSec = (extrapTicks / 60) * serverTs;
				bx += s1.ball.vx * extrapSec;
				by += s1.ball.vy * extrapSec;
			}
			const ba = angleLerp(s0.ball.a, s1.ball.a, alpha);
			ball.x = bx;
			ball.y = by;
			ball.angle = ba;
			if (ball.instVars) {
				ball.instVars.hold = (s1.flags & 8) ? 1 : 0;
			}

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

				const zMode = (s1.flags >> 4) & 7;
				if (zMode !== this.appliedBallZMode) {
					this.appliedBallZMode = zMode;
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
			if (away && this.peer?.connected) {
				this._clearAllInputs();
				this._sendInputNow();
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
				this.soundPlayer.unlock();
				if (this.peer?.connected) {
					this._sendInputNow();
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

	_sendInputNow() {
		if (!this.peer?.connected || (this.role !== "host" && this.role !== "guest")) return;
		this.inputSeq = (this.inputSeq + 1) & 0xffff;
		this.inputHistoryBits = ((this.inputHistoryBits << 1) | (this.localJump ? 1 : 0)) & 0xff;
		const slot = this.role === "host" ? 1 : 2;
		this.peer.sendInput(
			slot,
			this.inputSeq,
			this.localJump,
			this.inputHistoryBits,
			Math.floor(performance.now()) & 0xffff
		);
	}

	_startInputKeepalive() {
		if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
		this.keepaliveTimer = setInterval(() => {
			if (this.phase !== "playing" || this.isTabPaused() || !this.peer?.connected) return;
			if (this.localJump) {
				this._sendInputNow();
			}
		}, 250);
	}
}

self.__BROnline = new BasketRandomOnline();
window.__BROnline = self.__BROnline;
if (window.__c3PublicRuntime) {
	self.__BROnline.attachRuntime(window.__c3PublicRuntime);
}
export const brOnline = self.__BROnline;
