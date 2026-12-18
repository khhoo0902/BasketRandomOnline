import {
	OnlinePeer,
	apiRequest,
	MSG_STATE,
	STATE_PACKET_BYTES,
	createEmptyStateSnapshot,
	decodeStatePacketInto,
	normalizeRad
} from "./net.js";

const PART_NAMES = [
	"body",
	"body2",
	"body3",
	"body4",
	"head",
	"head2",
	"head3",
	"head4",
	"arm",
	"arm2",
	"arm3",
	"arm4"
];

function isInstAlive(inst) {
	return Boolean(inst && !inst.wasDestroyed);
}

const LOGIC_HZ = 60;
const FRAME_MS = 1000 / LOGIC_HZ;
const VOLUME_STORAGE_KEY = "br_online_game_volume";
const TOKEN_STORAGE_KEY = "br_online_auth_token";
const NAME_STORAGE_KEY = "br_online_player_name";

export const QUICK_EMOTES = ["😂", "🔥", "👏", "😱", "😭", "😎"];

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
	constructor(initialVol = 0.8) {
		this.ctx = null;
		this.masterGain = null;
		this.volume = clamp(initialVol, 0, 1);
		this.buffers = new Map();
		this.lastPlayedMs = new Map();
		this.loading = false;
	}

	setVolume(vol01) {
		this.volume = clamp(Number(vol01) || 0, 0, 1);
		if (this.masterGain && this.ctx) {
			this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
		}
	}

	unlock() {
		if (!this.ctx) {
			const AC = window.AudioContext || window.webkitAudioContext;
			if (!AC) return;
			this.ctx = new AC();
			this.masterGain = this.ctx.createGain();
			this.masterGain.gain.value = this.volume;
			this.masterGain.connect(this.ctx.destination);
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
		if (!effective || this.volume <= 0.001 || !this.ctx || this.ctx.state !== "running") return;
		const dest = this.masterGain || this.ctx.destination;
		const now = performance.now();
		for (const [name, mask] of SOUND_BITS) {
			if (effective & mask) {
				const cooldown = mask & (4 | 8 | 16) ? 45 : mask & (1 | 2) ? 30 : 0;
				if (cooldown > 0) {
					const last = this.lastPlayedMs.get(name) || 0;
					if (now - last < cooldown) continue;
					this.lastPlayedMs.set(name, now);
				}
				const buf = this.buffers.get(name);
				if (buf) {
					const src = this.ctx.createBufferSource();
					src.buffer = buf;
					src.connect(dest);
					src.start();
				}
			}
		}
	}

	_tone(freqStart, freqEnd, durationSec, type = "sine", gainPeak = 0.08, delaySec = 0, fullVolume = false) {
		if ((!fullVolume && this.volume <= 0.001) || !this.ctx || this.ctx.state !== "running") return;
		const t0 = this.ctx.currentTime + delaySec;
		const osc = this.ctx.createOscillator();
		const g = this.ctx.createGain();
		osc.type = type;
		osc.frequency.setValueAtTime(freqStart, t0);
		if (freqEnd !== freqStart) {
			osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + durationSec);
		}
		g.gain.setValueAtTime(0.0001, t0);
		g.gain.linearRampToValueAtTime(gainPeak, t0 + 0.008);
		g.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);
		osc.connect(g);
		g.connect(fullVolume ? this.ctx.destination : (this.masterGain || this.ctx.destination));
		osc.start(t0);
		osc.stop(t0 + durationSec + 0.01);
	}

	playUi(kind = "click") {
		this.unlock();
		if (!this.ctx || this.ctx.state !== "running") return;
		if (kind === "click") {
			this._tone(540, 420, 0.045, "sine", 0.06, 0, true);
		} else if (kind === "tab") {
			this._tone(440, 580, 0.055, "sine", 0.05, 0, true);
		} else if (kind === "toggle") {
			this._tone(640, 760, 0.045, "triangle", 0.055, 0, true);
		} else if (kind === "open") {
			this._tone(380, 540, 0.075, "sine", 0.055, 0, true);
		} else if (kind === "ready") {
			this._tone(523.25, 523.25, 0.07, "triangle", 0.07, 0, true);
			this._tone(783.99, 783.99, 0.11, "triangle", 0.075, 0.065, true);
		} else if (kind === "notify") {
			this._tone(659.25, 659.25, 0.08, "sine", 0.075, 0, true);
			this._tone(880, 880, 0.12, "sine", 0.08, 0.08, true);
		} else if (kind === "error") {
			this._tone(240, 175, 0.14, "sawtooth", 0.055, 0, true);
		} else if (kind === "win") {
			this._tone(523.25, 523.25, 0.09, "triangle", 0.08, 0, true);
			this._tone(659.25, 659.25, 0.09, "triangle", 0.08, 0.08, true);
			this._tone(783.99, 783.99, 0.1, "triangle", 0.08, 0.16, true);
			this._tone(1046.5, 1046.5, 0.22, "triangle", 0.09, 0.25, true);
		} else if (kind === "lose") {
			this._tone(392, 349.23, 0.12, "triangle", 0.075, 0, true);
			this._tone(329.63, 261.63, 0.22, "triangle", 0.075, 0.13, true);
		}
	}
}

class BasketRandomOnline {
	constructor() {
		this.runtime = null;
		this.peer = new OnlinePeer();
		this.ui = null;
		this.phase = "lobby"; // "lobby" | "room" | "playing" | "gameover"
		this.role = null; // "host" | "guest" | null
		this.pin = "";

		// Auth & profile state
		this.authToken = this._readStorage(TOKEN_STORAGE_KEY, "");
		this.user = null;
		this.isGuestMode = false;
		this.authResolved = false;
		this.countryCode = "";
		this.flag = "🌐";
		this.roomsList = [];
		this.friendsData = { friends: [], incoming: [], outgoing: [] };
		this.pendingInviteUserId = "";
		this.startingMatch = false;
		this.colorsSwapped = false;
		this.halftimeFreezeUntilMs = 0;

		// Side & room state
		this.localName = sanitizePlayerName(this._readStorage(NAME_STORAGE_KEY, ""), "Player");
		this.isHost = false;
		this.hostName = "";
		this.myMemberId = "";
		this.mySeat = "play"; // "play" | "spectate"
		this.mySeatKey = null; // "redFront" | "redBack" | "blueFront" | "blueBack" | null
		this.isSpectator = false;
		this.ranked = false;
		this.matchFormat = "1v1";
		this.maxPlayers = 4;
		this.seats = { redFront: null, redBack: null, blueFront: null, blueBack: null };
		this.players = [];
		this.spectators = [];
		this.maxSpectators = 6;
		this.canStartMatch = false;
		this.hostMeta = null;
		this.guestMeta = null;
		this.hostSide = "right";
		this.mySide = "right"; // "left" | "right" | "spectator"
		this.yourCharIndices = [];
		this.charNames = ["Right", "Right", "Left", "Left"];
		this.leftName = "Left";
		this.rightName = "Right";
		this.leftRttMs = 0;
		this.rightRttMs = 0;
		this.roomSettings = {
			winScore: 5,
			chars: [-1, 0, 1, 2],
			arms: [0, 1, 2],
			courts: [0, 1, 2, 3],
			balls: [-1, 0, 1, 2],
			hoops: [-1, 0, 1, 2]
		};
		this.localRoomReady = false;
		this.remoteRoomReady = false;
		this.remoteHelloReceived = false;
		this.localRematchReady = false;
		this.remoteRematchReady = false;
		this.rematchDisabled = false;
		this.rematchReadyCount = 0;
		this.rematchTotalCount = 2;
		this.myRttMs = 0;
		this.oppRttMs = 0;
		this.packetLossPct = 0;
		this._lossSamples = [];

		// Game volume (persisted, default 50%)
		const savedVol = parseFloat(this._readStorage(VOLUME_STORAGE_KEY, "0.5"));
		this.masterVolume = Number.isFinite(savedVol) ? clamp(savedVol, 0, 1) : 0.5;
		this.soundPlayer = new ClientSoundPlayer(this.masterVolume);

		// Auto-fullscreen intent
		this.wantAutoFullscreen = false;

		// Emotes above character heads (indexed 0..3 matching parts 0..3)
		this.activeEmotes = [null, null, null, null];

		// Display FPS tracking (uncapped during playing)
		this.lastStepMs = 0;
		this.fpsFrames = 0;
		this.fpsLastMs = 0;
		this.currentFps = 60;

		// Round & thin visual state
		this.roundId = 0;
		this.pendingSeed = null;
		this.activeRoundConfig = null;
		this.waitingForLayoutStart = false;
		this.clientGroupsLockedForRound = -1;
		this.roundTicksElapsed = 0;
		this.appliedBallZMode = 5;
		this.goalPlayedForRound = -1;
		this.winScore = 5;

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
		this.snapshotPool = Array.from({ length: 16 }, () => createEmptyStateSnapshot());
		this.snapshotPoolIdx = 0;
		this.snapshots = [];
		this.renderTick = 0;
		this.hasRenderTick = false;
		this.lastSoundTick = -1;
		this.lastBallFxMs = 0;
		this.lastRenderTimeMs = 0;
		this.lastArrivalMs = 0;
		this.jitterMs = 2;

		// Pre-allocated C3 instance cache & name tag buffers (zero alloc per render frame)
		this._cachedRefs = {
			parts: new Array(12).fill(null),
			pause: null,
			ball: null,
			ballCol: null,
			ballLine: null,
			ballShadow: null,
			ground: null,
			leftRim: null,
			rightRim: null,
			leftNet: null,
			rightNet: null,
			lowestNet: null
		};
		this._controlledSkinNames = new Set();
		this._controlledArmNames = new Set();
		this._glowHookInstalled = false;
		this._glowBlinkStartMs = 0;
		this._nameTagCoords = Array.from({ length: 4 }, () => ({ x: 0, y: 0, valid: false }));
		this._emoteCoords = Array.from({ length: 4 }, () => ({ x: 0, y: 0, valid: false }));
		this._nameTagPayload = {
			coords: this._nameTagCoords,
			emoteCoords: this._emoteCoords,
			charNames: this.charNames,
			yourCharIndices: this.yourCharIndices,
			mySide: "",
			colorsSwapped: false,
			emotes: this.activeEmotes
		};

		this._wirePeer();
		this._bindInputListeners();
		this._bindVisibilityListeners();
		this._startInputKeepalive();
	}

	_readStorage(key, fallback) {
		try {
			const v = localStorage.getItem(key);
			return v !== null ? v : fallback;
		} catch (_) {
			return fallback;
		}
	}

	_writeStorage(key, val) {
		try {
			if (val === null || val === undefined || val === "") localStorage.removeItem(key);
			else localStorage.setItem(key, String(val));
		} catch (_) {}
	}

	startNetwork() {
		this.peer.connect({
			token: this.authToken,
			guestName: this.localName
		});
	}

	attachRuntime(runtime) {
		this.runtime = runtime;
		this._syncC3Volume();
		this._installSpriteGlowHook();
		this._applyLobbyPause();
	}

	registerUI(ui) {
		this.ui = ui;
		this.ui?.setVolumeUI?.(this.masterVolume);
	}

	setMasterVolume(vol01) {
		this.masterVolume = clamp(Number(vol01) || 0, 0, 1);
		this._writeStorage(VOLUME_STORAGE_KEY, this.masterVolume);
		this.soundPlayer.setVolume(this.masterVolume);
		this._syncC3Volume();
		this.ui?.setVolumeUI?.(this.masterVolume);
	}

	playUiSound(kind) {
		this.soundPlayer?.playUi?.(kind);
	}

	_syncC3Volume() {
		try {
			const ir = self.__c3InternalRuntime;
			const audioOc = ir?.GetObjectClassByName?.("Audio");
			const audioSdk = audioOc?.GetSingleGlobalInstance?.()?.GetSdkInstance?.();
			if (!audioSdk) return;
			// Always mute C3's built-in Audio plugin during online play so ClientSoundPlayer
			// (driven by server soundBits) is the single audio source (prevents double whistle).
			audioSdk.SetSilent?.(0);
			audioSdk._isSilent = true;
		} catch (_) {}
	}

	_updateControlledGlowSets() {
		this._controlledSkinNames.clear();
		this._controlledArmNames.clear();
		if (
			this.phase === "playing" &&
			!this.isSpectator &&
			this.mySide !== "spectator" &&
			Array.isArray(this.yourCharIndices)
		) {
			for (let i = 0; i < this.yourCharIndices.length; i++) {
				const idx = this.yourCharIndices[i];
				if (idx >= 0 && idx < 4) {
					this._controlledSkinNames.add(PART_NAMES[idx]);
					this._controlledSkinNames.add(PART_NAMES[4 + idx]);
					this._controlledArmNames.add(PART_NAMES[8 + idx]);
				}
			}
		}
	}

	_getRoundBlinkIntensity(now) {
		if (this.phase !== "playing" || !this._glowBlinkStartMs) return 0;
		const elapsed = now - this._glowBlinkStartMs;
		const BLINK_MS = 360; // 2 smooth blinks = 720 ms at round start, then OFF
		if (elapsed < 0 || elapsed >= BLINK_MS * 2) return 0;
		const phase = (elapsed % BLINK_MS) / BLINK_MS;
		return Math.sin(phase * Math.PI);
	}

	_recomputePacketLoss(now) {
		const cutoff = now - 3000;
		while (this._lossSamples.length > 0 && this._lossSamples[0].t < cutoff) {
			this._lossSamples.shift();
		}
		let rx = 0;
		let lost = 0;
		for (let i = 0; i < this._lossSamples.length; i++) {
			rx += this._lossSamples[i].rx;
			lost += this._lossSamples[i].lost;
		}
		if (
			this.phase === "playing" &&
			!this.isTabPaused() &&
			!this.waitingForLayoutStart &&
			this.roundTicksElapsed > 10 &&
			this.lastArrivalMs > 0 &&
			now - this.lastArrivalMs > 120
		) {
			lost += Math.min(180, Math.max(0, Math.floor((now - this.lastArrivalMs) / FRAME_MS) - 1));
		}
		const total = rx + lost;
		this.packetLossPct = total > 0 ? Math.min(100, Math.round((lost / total) * 100)) : 0;
	}

	_installSpriteGlowHook() {
		if (this._glowHookInstalled) return;
		const C3 = self.C3;
		const proto = C3?.Plugins?.Sprite?.Instance?.prototype;
		if (!proto || typeof proto._DrawStandard !== "function" || !C3.Quad) return;
		this._glowHookInstalled = true;

		const origDraw = proto._DrawStandard;
		const tmpQuad = new C3.Quad();
		const INNER_OFFSETS = [[-0.95, 0], [0.95, 0], [0, -0.95], [0, 0.95]];
		const OUTER_OFFSETS = [[-1.35, -1.35], [1.35, -1.35], [1.35, 1.35], [-1.35, 1.35]];
		const ARM_OFFSETS = [[-1.05, 0], [1.05, 0], [0, -1.05], [0, 1.05]];

		proto._DrawStandard = function (wi, renderer) {
			const online = self.__BROnline;
			const name = this._objectClass?.GetName?.();
			if (online && (online.phase === "playing" || online.phase === "gameover") && name === "scoreBG") {
				origDraw.call(this, wi, renderer);
				let quad = this._bquadRef;
				if (this._runtime.IsPixelRoundingEnabled()) quad = wi.PixelRoundQuad(quad);
				const tex = this._currentQuadTex;
				const c = wi.GetUnpremultipliedColor();
				const r = c.getR();
				const b = c.getB();
				if (r > b + 0.1) {
					renderer.SetNamedBlendMode("additive");
					renderer.SetColorRgba(0.857, 0.0, 0.0, 1);
					renderer.Quad4(quad, tex);
					renderer.SetBlendMode(wi.GetBlendMode());
					renderer.SetColor(wi.GetPremultipliedColor());
				} else if (b > r + 0.1) {
					renderer.SetNamedBlendMode("additive");
					renderer.SetColorRgba(0.0, 0.136, 0.582, 1);
					renderer.Quad4(quad, tex);
					renderer.Quad4(quad, tex);
					renderer.SetBlendMode(wi.GetBlendMode());
					renderer.SetColor(wi.GetPremultipliedColor());
				}
				return;
			}

			if (
				!online ||
				online.phase !== "playing" ||
				(online._controlledSkinNames.size === 0 && online._controlledArmNames.size === 0)
			) {
				return origDraw.call(this, wi, renderer);
			}

			const isSkin = online._controlledSkinNames.has(name);
			const isArm = !isSkin && online._controlledArmNames.has(name);
			if (!isSkin && !isArm) {
				return origDraw.call(this, wi, renderer);
			}

			const intensity = online._getRoundBlinkIntensity(performance.now());
			if (intensity <= 0.01) {
				return origDraw.call(this, wi, renderer);
			}

			let quad = this._bquadRef;
			if (this._runtime.IsPixelRoundingEnabled()) quad = wi.PixelRoundQuad(quad);
			const tex = this._currentQuadTex;
			const drawOffset = (ox, oy) => {
				tmpQuad.set(
					quad._tlx + ox, quad._tly + oy,
					quad._trx + ox, quad._try + oy,
					quad._brx + ox, quad._bry + oy,
					quad._blx + ox, quad._bly + oy
				);
				renderer.Quad4(tmpQuad, tex);
			};

			if (isSkin) {
				// 1. Soft pixel-fitted golden outer aura behind skin sprite
				const aOut = 0.28 * intensity;
				const aIn = 0.62 * intensity;
				renderer.SetAlphaBlend();
				renderer.SetColorRgba(1.0 * aOut, 0.86 * aOut, 0.10 * aOut, aOut);
				for (let k = 0; k < 4; k++) drawOffset(OUTER_OFFSETS[k][0], OUTER_OFFSETS[k][1]);
				renderer.SetColorRgba(1.0 * aIn, 0.85 * aIn, 0.12 * aIn, aIn);
				for (let k = 0; k < 4; k++) drawOffset(INNER_OFFSETS[k][0], INNER_OFFSETS[k][1]);

				// 2. Normal sprite
				renderer.SetBlendMode(wi.GetBlendMode());
				renderer.SetColor(wi.GetPremultipliedColor());
				renderer.Quad4(quad, tex);

				// 3. Subtle warm yellow glow on the skin itself
				renderer.SetNamedBlendMode("additive");
				renderer.SetColorRgba(0.28 * intensity, 0.24 * intensity, 0.02 * intensity, 1);
				renderer.Quad4(quad, tex);
			} else {
				// Arm has a 1px black border: additive aura keeps black pixels at 0 (no dark smudge)
				renderer.SetNamedBlendMode("additive");
				renderer.SetColorRgba(0.30 * intensity, 0.25 * intensity, 0.02 * intensity, 1);
				for (let k = 0; k < 4; k++) drawOffset(ARM_OFFSETS[k][0], ARM_OFFSETS[k][1]);

				// 2. Normal arm
				renderer.SetBlendMode(wi.GetBlendMode());
				renderer.SetColor(wi.GetPremultipliedColor());
				renderer.Quad4(quad, tex);

				// 3. Subtle warm yellow sheen on arm skin
				renderer.SetNamedBlendMode("additive");
				renderer.SetColorRgba(0.26 * intensity, 0.22 * intensity, 0.02 * intensity, 1);
				renderer.Quad4(quad, tex);
			}

			// Restore exact instance state for subsequent batch items
			renderer.SetBlendMode(wi.GetBlendMode());
			renderer.SetColor(wi.GetPremultipliedColor());
		};
	}

	isMobileOrTablet() {
		try {
			const ua = navigator.userAgent || "";
			if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
				return true;
			}
			if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) {
				return true;
			}
			if (window.matchMedia?.("(pointer: coarse)")?.matches && navigator.maxTouchPoints > 0) {
				return true;
			}
		} catch (_) {}
		return false;
	}

	isStandalonePwa() {
		try {
			return Boolean(
				window.matchMedia?.("(display-mode: fullscreen)")?.matches ||
				window.matchMedia?.("(display-mode: standalone)")?.matches ||
				navigator.standalone === true
			);
		} catch (_) {
			return false;
		}
	}

	tryAutoFullscreen() {
		if (!this.isMobileOrTablet()) return;
		this.tryEnterFullscreen();
	}

	tryEnterFullscreen() {
		try {
			const el = document.documentElement;
			const req = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
			if (req && !document.fullscreenElement && !document.webkitFullscreenElement) {
				const ret = req.call(el);
				if (ret && typeof ret.catch === "function") ret.catch(() => {});
			}
			if (screen.orientation && typeof screen.orientation.lock === "function") {
				screen.orientation.lock("landscape").catch(() => {});
			}
		} catch (_) {}
	}

	toggleFullscreen() {
		try {
			if (document.fullscreenElement || document.webkitFullscreenElement) {
				this.wantAutoFullscreen = false;
				this.exitFullscreen(true);
			} else {
				this.wantAutoFullscreen = this.isMobileOrTablet();
				this.tryEnterFullscreen();
			}
		} catch (_) {}
	}

	exitFullscreen(force = false) {
		if (!force && this.isStandalonePwa()) {
			return;
		}
		try {
			if (document.fullscreenElement || document.webkitFullscreenElement) {
				const exit = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
				if (exit) {
					const ret = exit.call(document);
					if (ret && typeof ret.catch === "function") ret.catch(() => {});
				}
			}
			if (screen.orientation && typeof screen.orientation.unlock === "function") {
				screen.orientation.unlock();
			}
		} catch (_) {}
	}

	isOnlineActive() {
		return (
			this.phase === "playing" &&
			(this.role === "host" || this.role === "guest" || this.role === "spectator") &&
			!this.isTabPaused()
		);
	}

	isFixedDtActive() {
		// Clients render uncapped (up to device Hz) using time interpolation; server simulates locked 60 Hz.
		return false;
	}

	isGuestPhysicsLocked() {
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
		// Uncap display FPS during active matches! Throttle only when idle in lobby/room.
		if (this.phase === "playing" && !this.isTabPaused()) {
			return false;
		}
		const now = timestamp || performance.now();
		if (!this.lastStepMs) {
			this.lastStepMs = now;
			return false;
		}
		const elapsed = now - this.lastStepMs;
		if (elapsed < 31) return true;
		this.lastStepMs = now;
		return false;
	}

	overrideKeyDown() {
		return false;
	}

	overrideTouchObject(objName) {
		if (!this.isOnlineActive()) return false;
		if (DISABLED_TOUCH_NAMES.has(objName)) return false;
		return null;
	}

	overrideEventVar(name) {
		if (this.phase !== "playing" || !this.activeRoundConfig) return undefined;
		if (Object.prototype.hasOwnProperty.call(this.activeRoundConfig, name)) {
			return this.activeRoundConfig[name];
		}
		return undefined;
	}

	onZMoveToObject() {}

	onAudioPlay() {}

	onInterceptRestartLayout() {
		return true;
	}

	async registerAccount({ username, nickname, password }) {
		const res = await apiRequest("/api/auth/register", {
			method: "POST",
			body: { username, nickname, password }
		});
		if (res.ok && res.token && res.user) {
			this.authToken = res.token;
			this.user = res.user;
			this.isGuestMode = false;
			this.authResolved = true;
			this.localName = res.user.nickname;
			this._writeStorage(TOKEN_STORAGE_KEY, res.token);
			this._writeStorage(NAME_STORAGE_KEY, res.user.nickname);
			this.peer.updateAuth(this.authToken, this.localName);
		}
		return res;
	}

	async loginAccount({ username, password }) {
		const res = await apiRequest("/api/auth/login", {
			method: "POST",
			body: { username, password }
		});
		if (res.ok && res.token && res.user) {
			this.authToken = res.token;
			this.user = res.user;
			this.isGuestMode = false;
			this.authResolved = true;
			this.localName = res.user.nickname;
			this._writeStorage(TOKEN_STORAGE_KEY, res.token);
			this._writeStorage(NAME_STORAGE_KEY, res.user.nickname);
			this.peer.updateAuth(this.authToken, this.localName);
		}
		return res;
	}

	enterAsGuest(nickname) {
		const safe = sanitizePlayerName(nickname || this.localName, "Player");
		this.authToken = "";
		this.user = null;
		this.isGuestMode = true;
		this.authResolved = true;
		this.localName = safe;
		this._writeStorage(TOKEN_STORAGE_KEY, "");
		this._writeStorage(NAME_STORAGE_KEY, safe);
		this.peer.updateAuth("", safe);
		return safe;
	}

	async logoutAccount() {
		const oldToken = this.authToken;
		this.authToken = "";
		this.user = null;
		this.isGuestMode = false;
		this.friendsData = { friends: [], incoming: [], outgoing: [] };
		this._writeStorage(TOKEN_STORAGE_KEY, "");
		this.peer.updateAuth("", this.localName);
		if (oldToken) {
			apiRequest("/api/auth/logout", { method: "POST", token: oldToken }).catch(() => {});
		}
	}

	async updateNickname(nickname) {
		if (!this.authToken) return { ok: false, error: "Sign in required." };
		const res = await apiRequest("/api/auth/profile", {
			method: "POST",
			token: this.authToken,
			body: { nickname }
		});
		if (res.ok && res.user) {
			this.user = res.user;
			this.localName = res.user.nickname;
			this._writeStorage(NAME_STORAGE_KEY, res.user.nickname);
			this.peer.updateAuth(this.authToken, this.localName);
		}
		return res;
	}

	async fetchLeaderboard() {
		return apiRequest("/api/leaderboard", { token: this.authToken });
	}

	async fetchHistory() {
		if (!this.authToken) return { ok: false, error: "Sign in required." };
		return apiRequest("/api/history", { token: this.authToken });
	}

	async fetchUserProfile(userId) {
		return apiRequest(`/api/users/${encodeURIComponent(userId)}/profile`, {
			token: this.authToken
		});
	}

	async fetchFriends() {
		if (!this.authToken) return { ok: false, error: "Sign in required." };
		const res = await apiRequest("/api/friends", { token: this.authToken });
		if (res.ok) {
			this.friendsData = {
				friends: res.friends || [],
				incoming: res.incoming || [],
				outgoing: res.outgoing || []
			};
		}
		return res;
	}

	async addFriend(username) {
		return apiRequest("/api/friends/request", {
			method: "POST",
			token: this.authToken,
			body: { username }
		});
	}

	async respondFriendRequest(userId, accept) {
		return apiRequest("/api/friends/respond", {
			method: "POST",
			token: this.authToken,
			body: { userId, accept }
		});
	}

	async removeFriend(targetId) {
		return apiRequest(`/api/friends/${encodeURIComponent(targetId)}`, {
			method: "DELETE",
			token: this.authToken
		});
	}

	setGuestName(name) {
		const safe = sanitizePlayerName(name, "Player");
		this.localName = safe;
		this._writeStorage(NAME_STORAGE_KEY, safe);
		if (!this.user) {
			this.peer.updateAuth(this.authToken, safe);
		}
		return safe;
	}

	createLobby(playerName, autoInviteUserId = "") {
		this.soundPlayer.unlock();
		this._clearMatchBuffers();
		const displayName = this.user ? this.user.nickname : sanitizePlayerName(playerName || this.localName, "Player");
		this.localName = displayName;
		this.role = "host";
		this.pin = "";
		this.phase = "room";
		this.pendingInviteUserId = autoInviteUserId || "";
		this.wantAutoFullscreen = this.isMobileOrTablet();
		this.tryAutoFullscreen();
		this.peer.connect({ token: this.authToken, guestName: displayName });
		this.peer.hostRoom(displayName);
	}

	joinByPin(pin, playerName) {
		this.soundPlayer.unlock();
		this._clearMatchBuffers();
		if (this.phase === "gameover") this.phase = "lobby";
		const displayName = this.user ? this.user.nickname : sanitizePlayerName(playerName || this.localName, "Player");
		this.localName = displayName;
		this.role = "guest";
		this.pin = String(pin).trim();
		this.wantAutoFullscreen = this.isMobileOrTablet();
		this.tryAutoFullscreen();
		this.peer.connect({ token: this.authToken, guestName: displayName });
		this.peer.joinRoom(this.pin, displayName);
	}

	spectateRoom(pin, playerName) {
		this.soundPlayer.unlock();
		this._clearMatchBuffers();
		if (this.phase === "gameover") this.phase = "lobby";
		const displayName = this.user ? this.user.nickname : sanitizePlayerName(playerName || this.localName, "Player");
		this.localName = displayName;
		this.role = "spectator";
		this.pin = String(pin).trim();
		this.wantAutoFullscreen = this.isMobileOrTablet();
		this.tryAutoFullscreen();
		this.peer.connect({ token: this.authToken, guestName: displayName });
		this.peer.spectateRoom(this.pin, displayName);
	}

	setSeat(seat) {
		if (this.phase !== "room" || !this.peer.connected) return;
		this.peer.setSeat(seat);
	}

	setRanked(ranked) {
		if (!this.isHost || this.phase !== "room" || !this.peer.connected) return;
		this.peer.setRanked(ranked);
	}

	kickMember(memberId) {
		if (!this.isHost || this.phase !== "room" || !this.peer.connected) return;
		this.peer.kickMember(memberId);
	}

	inviteFriend(targetUserId) {
		this.peer.inviteFriend(targetUserId);
	}

	updateSettings(nextSettings) {
		if (!this.isHost || this.phase !== "room") return;
		this.peer.updateRoomSettings(nextSettings);
	}

	kickGuest() {
		if (!this.isHost || this.phase !== "room") return;
		this.peer.kickGuest();
	}

	leaveLobbyOrMatch() {
		this.wantAutoFullscreen = false;
		this.exitFullscreen();
		this._clearMatchBuffers();
		this.peer.leaveRoom();
		this.role = null;
		this.isHost = false;
		this.hostName = "";
		this.pendingInviteUserId = "";
		this.myMemberId = "";
		this.mySeat = "play";
		this.mySeatKey = null;
		this.isSpectator = false;
		this.ranked = false;
		this.matchFormat = "1v1";
		this.seats = { redFront: null, redBack: null, blueFront: null, blueBack: null };
		this.players = [];
		this.spectators = [];
		this.canStartMatch = false;
		this.pin = "";
		this.hostMeta = null;
		this.guestMeta = null;
		this.phase = "lobby";
		this.localAway = false;
		this.remoteAway = false;
		this.activeEmotes.fill(null);
		this.ui?.setTabPause?.(false);
		this.ui?.hideNameTags?.();
		this.ui?.hideHalftimeNotice?.();
		this._applyLobbyPause();
	}

	getRoomState() {
		return {
			role: this.role,
			isHost: this.isHost,
			hostName: this.hostName,
			myId: this.myMemberId,
			mySeat: this.mySeat,
			mySeatKey: this.mySeatKey,
			myReady: this.localRoomReady,
			pin: this.pin,
			phase: this.phase,
			ranked: this.ranked,
			format: this.matchFormat,
			maxPlayers: this.maxPlayers,
			seats: this.seats,
			players: this.players,
			spectators: this.spectators,
			maxSpectators: this.maxSpectators,
			canStart: this.canStartMatch,
			host: this.hostMeta,
			guest: this.guestMeta,
			hostReady: true,
			guestReady: this.remoteRoomReady,
			remoteJoined: this.remoteHelloReceived,
			settings: this.roomSettings,
			rttMs: this.myRttMs
		};
	}

	getRemoteName() {
		const opp = this.players.find((p) => p && p.id !== this.myMemberId);
		return opp?.name || "Opponent";
	}

	hostStartMatch() {
		this.soundPlayer.unlock();
		if (!this.isHost || this.phase !== "room" || !this.peer.connected) return;
		if (!this.canStartMatch || this.startingMatch) return;
		this.startingMatch = true;
		this.ui?.setStartingMatch?.(true);
		this.wantAutoFullscreen = this.isMobileOrTablet();
		if (this.mySeat === "play") this.tryAutoFullscreen();
		this.peer.sendReliable("start-match", {});
	}

	toggleRoomReady() {
		this.soundPlayer.unlock();
		if (this.isHost || this.mySeat !== "play" || this.phase !== "room" || !this.peer.connected) return;
		this.wantAutoFullscreen = this.isMobileOrTablet();
		this.peer.sendReliable("room-ready", {});
	}

	returnToRoom() {
		if (this.phase !== "gameover" || !this.peer.connected) return;
		this._enterRoomFromMatch();
		this.peer.sendReliable("back-to-room", {});
	}

	requestRematch() {
		this.soundPlayer.unlock();
		if (this.phase !== "gameover" || !this.peer.connected || this.localRematchReady || this.rematchDisabled || this.isSpectator) return;
		this.wantAutoFullscreen = this.isMobileOrTablet();
		this.tryAutoFullscreen();
		this.localRematchReady = true;
		this.peer.sendReliable("rematch-vote", { ready: true });
		this.ui?.updateRematchState?.(this.localRematchReady, this.rematchReadyCount + (this.rematchReadyCount === 0 ? 1 : 0), this.rematchTotalCount, this.isSpectator);
	}

	sendEmote(emoji) {
		if (this.phase !== "playing" || !this.peer.connected) return;
		if (this.isSpectator) {
			const now = performance.now();
			if (now - (this._lastSpecEmoteMs || 0) < 450) return;
			this._lastSpecEmoteMs = now;
			this.ui?.spawnSpectatorReaction?.(emoji);
		}
		this.peer.sendEmote(emoji);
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

	_invalidateCachedRefs() {
		const refs = this._cachedRefs;
		refs.parts.fill(null);
		refs.pause = null;
		refs.ball = null;
		refs.ballCol = null;
		refs.ballLine = null;
		refs.ballShadow = null;
		refs.ground = null;
		refs.leftRim = null;
		refs.rightRim = null;
		refs.leftNet = null;
		refs.rightNet = null;
		refs.lowestNet = null;
	}

	_ensureCachedRefs(runtime) {
		const refs = this._cachedRefs;
		const objs = runtime.objects;
		for (let i = 0; i < 12; i++) {
			if (!isInstAlive(refs.parts[i])) {
				refs.parts[i] = objs[PART_NAMES[i]]?.getFirstInstance() || null;
			}
		}
		if (!isInstAlive(refs.pause)) refs.pause = objs.pause?.getFirstInstance() || null;
		if (!isInstAlive(refs.ball)) refs.ball = objs.balls?.getFirstInstance() || null;
		if (!isInstAlive(refs.ballCol)) refs.ballCol = objs.ballCol?.getFirstInstance() || null;
		if (!isInstAlive(refs.ballLine)) refs.ballLine = objs.ballLine?.getFirstInstance() || null;
		if (!isInstAlive(refs.ballShadow)) refs.ballShadow = objs.ballShadow?.getFirstInstance() || null;
		if (!isInstAlive(refs.ground)) refs.ground = objs.groundCollision?.getFirstInstance() || null;

		if (!isInstAlive(refs.leftRim) || !isInstAlive(refs.rightRim)) {
			const rims = objs.potaSprite?.getAllInstances() || [];
			for (let i = 0; i < rims.length; i++) {
				const r = rims[i];
				if (r.instVars?.which === 0) refs.leftRim = r;
				else if (r.instVars?.which === 1) refs.rightRim = r;
			}
		}

		if (!isInstAlive(refs.leftNet) || !isInstAlive(refs.rightNet) || !isInstAlive(refs.lowestNet)) {
			const nets = objs.potaFile?.getAllInstances() || [];
			let lowestNet = null;
			for (let i = 0; i < nets.length; i++) {
				const n = nets[i];
				if (!lowestNet || n.zIndex < lowestNet.zIndex) lowestNet = n;
				if (n.instVars?.which === 0) refs.leftNet = n;
				else if (n.instVars?.which === 1) refs.rightNet = n;
			}
			refs.lowestNet = lowestNet;
		}
		return refs;
	}

	_clearMatchBuffers() {
		this._clearAllInputs();
		this._invalidateCachedRefs();
		this._controlledSkinNames?.clear();
		this._controlledArmNames?.clear();
		this._glowBlinkStartMs = 0;
		this._lossSamples.length = 0;
		this.packetLossPct = 0;
		this.snapshots.length = 0;
		this.snapshotPoolIdx = 0;
		this.hasRenderTick = false;
		this.lastSoundTick = -1;
		this.lastBallFxMs = 0;
		this.lastRenderTimeMs = 0;
		this.lastArrivalMs = 0;
		this.jitterMs = 2;
		this.lastStepMs = 0;
		this.clientGroupsLockedForRound = -1;
		this.localRoomReady = false;
		this.remoteRoomReady = false;
		this.remoteHelloReceived = false;
		this.localRematchReady = false;
		this.remoteRematchReady = false;
		this.rematchDisabled = false;
		this.localAway = false;
		this.remoteAway = false;
		this.activeEmotes.fill(null);
	}

	_wirePeer() {
		this.peer.onConnectionState = (connected) => {
			this.ui?.updateServerConnection?.(connected, this.myRttMs);
		};

		this.peer.onWelcome = (msg) => {
			this.authResolved = true;
			if (msg.user) {
				this.user = msg.user;
				this.isGuestMode = false;
				this.localName = msg.user.nickname;
				this._writeStorage(NAME_STORAGE_KEY, msg.user.nickname);
			} else if (this.authToken) {
				this.authToken = "";
				this.user = null;
				this._writeStorage(TOKEN_STORAGE_KEY, "");
			}
			this.countryCode = msg.countryCode || "";
			this.flag = msg.flag || "🌐";
			this.roomsList = Array.isArray(msg.rooms) ? msg.rooms : [];
			if (msg.friends) {
				this.friendsData = msg.friends;
			}
			this.ui?.onWelcome?.({
				user: this.user,
				countryCode: this.countryCode,
				flag: this.flag,
				rooms: this.roomsList,
				friends: this.friendsData
			});
		};

		this.peer.onRoomsList = (rooms) => {
			this.roomsList = Array.isArray(rooms) ? rooms : [];
			this.ui?.renderRoomsList?.(this.roomsList);
		};

		this.peer.onProfileUpdate = (user) => {
			if (user) {
				this.user = user;
				this.localName = user.nickname;
				this.ui?.onProfileUpdate?.(user);
			}
		};

		this.peer.onFriendsUpdate = (friends) => {
			this.friendsData = {
				friends: friends.friends || [],
				incoming: friends.incoming || [],
				outgoing: friends.outgoing || []
			};
			this.ui?.onFriendsUpdate?.(this.friendsData);
		};

		this.peer.onRoomCreated = (msg) => {
			this.role = "host";
			this.pin = String(msg.pin || "");
			this.hostName = msg.name || this.localName || "Host";
			this.phase = "room";
			if (this.pendingInviteUserId) {
				const uid = this.pendingInviteUserId;
				this.pendingInviteUserId = "";
				this.peer.inviteFriend(uid);
			}
			this.ui?.enterRoom?.(this.getRoomState());
			if (this.wantAutoFullscreen && !document.fullscreenElement && !document.webkitFullscreenElement) {
				this.tryAutoFullscreen();
			}
		};

		this.peer.onRoomState = (msg) => {
			this.isHost = Boolean(msg.isHost);
			this.role = msg.yourRole || (this.isHost ? "host" : (msg.yourSeat === "spectate" ? "spectator" : "guest"));
			this.myMemberId = msg.yourId || "";
			this.mySeat = msg.yourSeat || "play";
			this.mySeatKey = msg.yourSeatKey || null;
			this.isSpectator = this.mySeat === "spectate";
			this.localRoomReady = Boolean(msg.yourReady);
			this.pin = msg.pin || this.pin;
			this.ranked = Boolean(msg.ranked);
			this.matchFormat = msg.format || null;
			this.maxPlayers = msg.maxPlayers || (this.ranked ? 2 : 4);
			this.seats = msg.seats || { redFront: null, redBack: null, blueFront: null, blueBack: null };
			this.players = [this.seats.redFront, this.seats.redBack, this.seats.blueFront, this.seats.blueBack].filter(Boolean);
			this.spectators = Array.isArray(msg.spectators) ? msg.spectators : [];
			this.maxSpectators = msg.maxSpectators || 6;
			this.canStartMatch = Boolean(msg.canStart);
			this.hostMeta = [...this.players, ...this.spectators].find((p) => p?.isHost) || this.players[0] || null;
			this.hostName = msg.hostName || this.hostMeta?.name || this.hostName || "Host";
			this.guestMeta = this.players.find((p) => p && p !== this.hostMeta) || null;
			this.remoteHelloReceived = Boolean(this.matchFormat);
			this.remoteRoomReady = this.canStartMatch;
			if (msg.settings) this.roomSettings = msg.settings;
			this.winScore = this.roomSettings?.winScore || 5;

			if (this.phase !== "playing" && this.phase !== "gameover") {
				const enterNeeded = this.phase !== "room";
				this.phase = "room";
				if (enterNeeded) {
					this.ui?.enterRoom?.(this.getRoomState());
					if (this.wantAutoFullscreen && !document.fullscreenElement && !document.webkitFullscreenElement) {
						this.tryAutoFullscreen();
					}
				}
				else this.ui?.updateRoom?.(this.getRoomState());
			}
		};

		this.peer.onMatchInvite = (msg) => {
			this.ui?.showMatchInvite?.(msg);
		};

		this.peer.onKicked = (reason) => {
			this.wantAutoFullscreen = false;
			this.exitFullscreen();
			this._clearMatchBuffers();
			this.role = null;
			this.isHost = false;
			this.hostName = "";
			this.pendingInviteUserId = "";
			this.mySeat = "play";
			this.isSpectator = false;
			this.pin = "";
			this.players = [null, null];
			this.spectators = [];
			this.hostMeta = null;
			this.guestMeta = null;
			this.phase = "lobby";
			this._applyLobbyPause();
			this.ui?.enterLobby?.();
			this.ui?.showError?.(reason || "You were removed by the host.");
		};

		this.peer.onGuestLeft = (reason) => {
			this.startingMatch = false;
			this.ui?.setStartingMatch?.(false);
			if (this.phase === "playing" || this.phase === "gameover") {
				this._clearMatchBuffers();
				this.guestMeta = null;
				this.remoteHelloReceived = false;
				this.phase = "room";
				this.ui?.setTabPause?.(false);
				this.ui?.hideNameTags?.();
				this.ui?.hideHalftimeNotice?.();
				this._applyLobbyPause();
				this.ui?.enterRoom?.(this.getRoomState());
				this.ui?.showToast?.(reason || "Opponent left the room.", "info");
			} else {
				this.guestMeta = null;
				this.remoteHelloReceived = false;
				this.remoteRoomReady = false;
				this.ui?.updateRoom?.(this.getRoomState());
			}
		};

		this.peer.onNotice = (msg) => {
			this.startingMatch = false;
			this.ui?.setStartingMatch?.(false);
			if (msg) this.ui?.showToast?.(msg, "info");
		};

		this.peer.onError = (msg) => {
			this.startingMatch = false;
			this.ui?.setStartingMatch?.(false);
			if (this.phase === "playing" || this.phase === "gameover") {
				this.leaveLobbyOrMatch();
				this.ui?.enterLobby?.();
			} else if (this.phase === "lobby") {
				this.wantAutoFullscreen = false;
				this.exitFullscreen();
			}
			this.ui?.showError?.(msg);
		};

		this.peer.onDisconnected = (reason) => {
			this.startingMatch = false;
			this.ui?.setStartingMatch?.(false);
			this.wantAutoFullscreen = false;
			this.exitFullscreen();
			this._clearMatchBuffers();
			this.role = null;
			this.isHost = false;
			this.hostName = "";
			this.pendingInviteUserId = "";
			this.mySeat = "play";
			this.isSpectator = false;
			this.players = [null, null];
			this.spectators = [];
			this.pin = "";
			this.phase = "lobby";
			this.ui?.setTabPause?.(false);
			this.ui?.hideNameTags?.();
			this._applyLobbyPause();
			this.ui?.onDisconnected?.(reason);
		};

		this.peer.onRtt = (ms) => {
			this.myRttMs = ms | 0;
			this.ui?.updateServerConnection?.(this.peer.connected, this.myRttMs);
			if (this.phase === "playing") {
				this.ui?.updateHud?.(this.myRttMs, this.packetLossPct, this.currentFps);
			}
		};

		this.peer.onLatencySync = (msg) => {
			this.leftRttMs = msg.leftRttMs | 0;
			this.rightRttMs = msg.rightRttMs | 0;
			if (!this.isSpectator) {
				this.oppRttMs = this.mySide === "left" ? this.rightRttMs : this.leftRttMs;
			}
			const pings = msg.pings || {};
			for (const p of this.players) {
				if (p && pings[p.id] !== undefined) p.rttMs = pings[p.id] | 0;
			}
			for (const s of this.spectators) {
				if (s && pings[s.id] !== undefined) s.rttMs = pings[s.id] | 0;
			}
			if (this.phase === "room") {
				this.ui?.updateRoomPings?.(pings);
			}
		};

		this.peer.onEmote = (msg) => {
			if (this.phase !== "playing") return;
			const emoji = String(msg.emoji || "");
			if (!emoji) return;
			if (msg.spectator) {
				if (msg.senderId && msg.senderId === this.myMemberId) return;
				this.ui?.spawnSpectatorReaction?.(emoji);
				return;
			}
			const expiresAt = performance.now() + 2200;
			const indices = Array.isArray(msg.charIndices) && msg.charIndices.length
				? msg.charIndices
				: (msg.side === "left" ? [2] : [0]);
			for (const idx of indices) {
				if (idx >= 0 && idx < 4) {
					this.activeEmotes[idx] = { emoji, expiresAt };
				}
			}
		};

		this.peer.onFastMessage = (msgType, dv) => {
			if (msgType === MSG_STATE && this.phase === "playing") {
				this._onServerReceiveState(dv);
			}
		};

		this.peer.onReliableMessage = (msg) => {
			if (!msg || !msg.type) return;

			if (msg.type === "back-to-room") {
				if (this.phase === "gameover" || this.phase === "playing") {
					this._enterRoomFromMatch();
				}
			} else if (msg.type === "match-aborted") {
				if (this.phase === "playing" || this.phase === "gameover") {
					this._enterRoomFromMatch();
				}
				if (msg.reason) this.ui?.showToast?.(msg.reason, "info");
			} else if (msg.type === "rematch-state") {
				if (this.phase !== "gameover") return;
				const readyIds = Array.isArray(msg.readyIds) ? msg.readyIds : [];
				const returnedNames = Array.isArray(msg.returnedNames) ? msg.returnedNames : [];
				this.rematchDisabled = Boolean(msg.rematchDisabled || returnedNames.length > 0);
				if (!this.isSpectator) {
					this.localRematchReady = !this.rematchDisabled && readyIds.includes(this.myMemberId);
				}
				this.rematchReadyCount = msg.readyCount | 0;
				this.rematchTotalCount = msg.totalCount || Math.max(2, this.players.length);
				this.ui?.updateRematchState?.(this.localRematchReady, this.rematchReadyCount, this.rematchTotalCount, this.isSpectator, returnedNames, this.rematchDisabled);
			} else if (msg.type === "round-start") {
				this._onServerRoundStart(msg);
			} else if (msg.type === "goal-scored") {
				this._onServerGoalScored(msg);
			} else if (msg.type === "match-over") {
				this._onMatchOver(msg);
			} else if (msg.type === "tab-pause") {
				const paused = Boolean(msg.paused ?? (msg.p0Away || msg.p1Away));
				const awayNames = Array.isArray(msg.awayNames) ? msg.awayNames : [];
				if (this.isSpectator) {
					this.localAway = false;
					this.remoteAway = paused;
				} else {
					const meAway = awayNames.includes(this.localName);
					this.localAway = meAway && paused;
					this.remoteAway = paused && !this.localAway;
				}
				this._updateTabPauseState();
			} else if (msg.type === "opponent-left") {
				this.wantAutoFullscreen = false;
				this.exitFullscreen();
				this._clearMatchBuffers();
				this.role = null;
				this.isHost = false;
				this.hostName = "";
				this.pendingInviteUserId = "";
				this.mySeat = "play";
				this.mySeatKey = null;
				this.isSpectator = false;
				this.seats = { redFront: null, redBack: null, blueFront: null, blueBack: null };
				this.players = [];
				this.spectators = [];
				this.pin = "";
				this.hostMeta = null;
				this.guestMeta = null;
				this.phase = "lobby";
				this.ui?.setTabPause?.(false);
				this.ui?.hideNameTags?.();
				this.ui?.hideHalftimeNotice?.();
				this._applyLobbyPause();
				this.ui?.onDisconnected?.(msg.reason || "Host closed the room.");
			}
		};
	}

	_enterRoomFromMatch() {
		this._clearMatchBuffers();
		this.phase = "room";
		this.ui?.setTabPause?.(false);
		this.ui?.hideNameTags?.();
		this.ui?.hideHalftimeNotice?.();
		this._applyLobbyPause();
		this.ui?.enterRoom?.(this.getRoomState());
	}

	_onServerRoundStart(msg) {
		if (!this.runtime) return;
		this.startingMatch = false;
		this.ui?.setStartingMatch?.(false);
		const gv = this.runtime.globalVars;
		this.roundId = msg.roundId & 0xff;
		this.ranked = Boolean(msg.ranked);
		this.matchFormat = msg.format || "1v1";
		this.yourCharIndices = Array.isArray(msg.yourCharIndices) ? msg.yourCharIndices : [];
		if (msg.yourSeat === "spectate" || msg.yourSide === "spectator") {
			this.mySeat = "spectate";
			this.isSpectator = true;
			this.mySide = "spectator";
		} else if (msg.yourSide === "left" || msg.yourSide === "right") {
			this.mySeat = "play";
			this.isSpectator = false;
			this.mySide = msg.yourSide;
		}
		this.leftName = sanitizePlayerName(msg.leftName, "Left");
		this.rightName = sanitizePlayerName(msg.rightName, "Right");
		this.charNames = Array.isArray(msg.charNames) && msg.charNames.length === 4
			? msg.charNames
			: [this.rightName, this.rightName, this.leftName, this.leftName];
		this.leftRttMs = msg.leftRttMs | 0;
		this.rightRttMs = msg.rightRttMs | 0;
		if (!this.isSpectator) {
			this.oppRttMs = this.mySide === "left" ? this.rightRttMs : this.leftRttMs;
		}
		this.winScore = msg.winScore || 5;
		this.activeRoundConfig = msg.roundConfig || null;
		this.colorsSwapped = Boolean(msg.colorsSwapped);
		const freezeMs = Number(msg.bannerFreezeMs || msg.halftimeFreezeMs || 0);
		this.halftimeFreezeUntilMs = freezeMs > 0 ? performance.now() + freezeMs : 0;

		gv.p1Score = msg.p1Score | 0;
		gv.p2Score = msg.p2Score | 0;
		gv.goal = 0;
		gv.P1Control = 0;
		gv.P2Control = 0;
		gv.menu = 1;
		gv.CPU = 0;
		gv.pause = 0;

		this._invalidateCachedRefs();
		this.snapshots.length = 0;
		this.snapshotPoolIdx = 0;
		this.hasRenderTick = false;
		this.lastSoundTick = -1;
		this.lastBallFxMs = 0;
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
		this.rematchDisabled = false;
		this.pauseSavedTimeScale = 1;
		this.localAway = this.isSpectator ? false : document.visibilityState !== "visible";
		this.remoteAway = false;
		this.activeEmotes.fill(null);
		this._clearAllInputs();
		this.pendingSeed = msg.seed >>> 0;
		this.phase = "playing";
		this._glowBlinkStartMs = 0;
		this._updateControlledGlowSets();

		if (this.wantAutoFullscreen && !this.isSpectator) {
			this.tryAutoFullscreen();
		}

		this.ui?.enterMatch?.({
			side: this.mySide,
			isSpectator: this.isSpectator,
			format: this.matchFormat,
			ranked: this.ranked,
			colorsSwapped: this.colorsSwapped,
			leftName: this.leftName,
			rightName: this.rightName,
			pin: this.pin,
			localName: this.localName,
			winScore: this.winScore,
			myRttMs: this.myRttMs,
			lossPct: this.packetLossPct,
			fps: this.currentFps
		});
		this._triggerSeededLayoutRestart(this.pendingSeed);

		if (msg.halftimeSwitch) {
			this.playUiSound("matchStart");
			this.ui?.showHalftimeNotice?.({
				badge: "HALF TIME",
				title: "SWITCHING SIDES",
				durationMs: msg.halftimeFreezeMs || 2600
			});
		} else if (msg.matchStart || msg.roundId === 1) {
			this.ui?.showHalftimeNotice?.({
				badge: this.ranked ? "RANKED 1V1" : `${(this.matchFormat || "1v1").toUpperCase()} MATCH`,
				title: `FIRST TO ${this.winScore} WINS`,
				durationMs: msg.bannerFreezeMs || 2200
			});
		}

		if (this.localAway && !this.isSpectator && this.peer.connected) {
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
			const scoringSide = msg.scorer ? "right" : "left";
			const swapped = msg.colorsSwapped !== undefined ? Boolean(msg.colorsSwapped) : this.colorsSwapped;
			const isBlueTeam = (scoringSide === "right") !== swapped;
			this.runtime.callFunction("goalText", isBlueTeam ? 1 : 0);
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
				ir.GetEventSheetManager().ClearAllScheduledWaits();
				lm.ChangeMainLayout(running);
				ir.GetEventSheetManager().ResetAllGroupsInitialActivation();
			}
		}
	}

	onBeforeLayoutStart(runtime) {
		this.runtime = runtime;
		this._invalidateCachedRefs();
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
		this._invalidateCachedRefs();
		this.waitingForLayoutStart = false;
		this.roundTicksElapsed = 0;
		this._cleanupOriginalUI(runtime);
		this._syncC3Volume();
		this._setGroupsActive(ALWAYS_DISABLED_GROUPS, false);

		const bgLayer = runtime.layout?.getLayer(0);
		const place = this.activeRoundConfig?.rndPlace;
		if (bgLayer) {
			if (place === 1) bgLayer.backgroundColor = [229 / 255, 229 / 255, 229 / 255];
			else if (place === 2) bgLayer.backgroundColor = [162 / 255, 226 / 255, 253 / 255];
			else if (place === 3) bgLayer.backgroundColor = [100 / 255, 100 / 255, 100 / 255];
		}

		if (this.phase === "playing") {
			runtime.timeScale = this.isTabPaused() ? 0 : 1;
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
			if (this.phase === "playing") {
				this._recomputePacketLoss(now);
				this.ui?.updateHud?.(this.myRttMs, this.packetLossPct, this.currentFps);
			}
		}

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

		if (this.roundTicksElapsed < 3) {
			this._cleanupOriginalUI(runtime);
		}
		const refs = this._ensureCachedRefs(runtime);
		if (isInstAlive(refs.pause)) {
			if (refs.pause.isVisible) refs.pause.isVisible = false;
			if (refs.pause.opacity !== 0) refs.pause.opacity = 0;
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
		const refs = this._ensureCachedRefs(this.runtime);
		const fallbackLayer = this.runtime.layout?.getLayer(0) || null;
		const coords = this._nameTagCoords;
		const emoteCoords = this._emoteCoords;

		for (let i = 0; i < 4; i++) {
			const bodyInst = isInstAlive(refs.parts[i]) ? refs.parts[i] : null;
			const headInst = isInstAlive(refs.parts[4 + i]) ? refs.parts[4 + i] : bodyInst;
			const layer = bodyInst?.layer || headInst?.layer || fallbackLayer;
			const c = coords[i];
			const ec = emoteCoords[i];

			if (!bodyInst || !layer || typeof layer.layerToCssPx !== "function") {
				c.valid = false;
				ec.valid = false;
				continue;
			}

			// Pin name tag anchor directly underneath character's feet (body origin is 0.5, 1.0)
			const [x, y] = layer.layerToCssPx(bodyInst.x, bodyInst.y + 4);
			if (Number.isFinite(x) && Number.isFinite(y)) {
				c.x = x;
				c.y = y;
				c.valid = true;
			} else {
				c.valid = false;
			}

			if (headInst) {
				const hbb = headInst.getBoundingBox();
				const [ex, ey] = layer.layerToCssPx((hbb.left + hbb.right) * 0.5, hbb.top - 6);
				if (Number.isFinite(ex) && Number.isFinite(ey)) {
					ec.x = ex;
					ec.y = ey;
					ec.valid = true;
				} else {
					ec.valid = false;
				}
			} else {
				ec.valid = false;
			}
		}

		const now = performance.now();
		for (let i = 0; i < 4; i++) {
			if (this.activeEmotes[i] && now > this.activeEmotes[i].expiresAt) {
				this.activeEmotes[i] = null;
			}
		}

		const payload = this._nameTagPayload;
		payload.charNames = this.charNames;
		payload.yourCharIndices = this.yourCharIndices;
		payload.mySide = this.mySide;
		payload.colorsSwapped = this.colorsSwapped;
		this.ui?.updateNameTags?.(payload);
	}

	_onServerReceiveState(dv) {
		if (dv.byteLength < STATE_PACKET_BYTES) return;
		const snap = this.snapshotPool[this.snapshotPoolIdx];
		decodeStatePacketInto(dv, snap);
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
			const skipMask = this.goalPlayedForRound === this.roundId ? 128 : 0;
			this.soundPlayer.playBits(snap.soundBits, skipMask);

			if ((snap.soundBits & (8 | 16 | 256)) && this.runtime && now - this.lastBallFxMs >= 90) {
				this.lastBallFxMs = now;
				try {
					this.runtime.callFunction("createBallFX2");
				} catch (_) {}
			}
		}

		const buf = this.snapshots;
		if (!buf.length) {
			buf.push(snap);
			this.snapshotPoolIdx = (this.snapshotPoolIdx + 1) & 15;
			this.renderTick = snap.tick - 0.6;
			this.hasRenderTick = true;
			this.lastRenderTimeMs = now;
			return;
		}

		const newest = buf[buf.length - 1];
		const delta = (snap.tick - newest.tick + 65536) & 0xffff;
		if (delta === 0) return;
		if (delta < 32768) {
			const lost = delta > 1 ? Math.min(60, delta - 1) : 0;
			this._lossSamples.push({ t: now, rx: 1, lost });
			const cutoff = now - 3000;
			while (this._lossSamples.length > 0 && this._lossSamples[0].t < cutoff) {
				this._lossSamples.shift();
			}
			if (buf.length >= 15) buf.shift();
			buf.push(snap);
			this.snapshotPoolIdx = (this.snapshotPoolIdx + 1) & 15;
		}
	}

	_tickClientRender(runtime, now) {
		if (this.roundTicksElapsed < 2) return;

		if (!this._glowBlinkStartMs && this.snapshots.length > 0 && this.hasRenderTick) {
			this._glowBlinkStartMs = now;
		}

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
		if (Math.abs(err) > 8) {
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
		const refs = this._ensureCachedRefs(runtime);
		if (isInstAlive(refs.pause)) {
			if (refs.pause.isVisible) refs.pause.isVisible = false;
			if (refs.pause.opacity !== 0) refs.pause.opacity = 0;
		}
		const parts = refs.parts;

		for (let i = 0; i < 12; i++) {
			const inst = parts[i];
			if (!isInstAlive(inst)) continue;
			const p0 = s0.transforms[i];
			const p1 = s1.transforms[i];
			inst.x = lerp(p0.x, p1.x, alpha);
			inst.y = lerp(p0.y, p1.y, alpha);
			inst.angle = angleLerp(p0.a, p1.a, alpha);
		}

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

		if (isInstAlive(refs.leftRim)) {
			refs.leftRim.angle = angleLerp(s0.leftRimA, s1.leftRimA, alpha);
		}
		if (isInstAlive(refs.rightRim)) {
			refs.rightRim.angle = angleLerp(s0.rightRimA, s1.rightRimA, alpha);
		}

		if (isInstAlive(refs.leftNet)) {
			refs.leftNet.angle = angleLerp(s0.leftNetA, s1.leftNetA, alpha);
			refs.leftNet.width = lerp(s0.leftNetW, s1.leftNetW, alpha);
			refs.leftNet.height = lerp(s0.leftNetH, s1.leftNetH, alpha);
		}
		if (isInstAlive(refs.rightNet)) {
			refs.rightNet.angle = angleLerp(s0.rightNetA, s1.rightNetA, alpha);
			refs.rightNet.width = lerp(s0.rightNetW, s1.rightNetW, alpha);
			refs.rightNet.height = lerp(s0.rightNetH, s1.rightNetH, alpha);
		}

		const ball = refs.ball;
		if (isInstAlive(ball) && (s1.flags & 128)) {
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

			if (isInstAlive(refs.ballCol)) {
				refs.ballCol.x = bx;
				refs.ballCol.y = by;
			}

			const ballLine = refs.ballLine;
			if (isInstAlive(ballLine)) {
				ballLine.x = bx;
				ballLine.y = by;
				ballLine.angle = ba;

				const zMode = (s1.flags >> 4) & 7;
				if (zMode !== this.appliedBallZMode) {
					this.appliedBallZMode = zMode;
					let zTarget = null;
					if (zMode === 0) zTarget = refs.lowestNet;
					else if (zMode === 1) zTarget = parts[8];
					else if (zMode === 2) zTarget = parts[9];
					else if (zMode === 3) zTarget = parts[10];
					else if (zMode === 4) zTarget = parts[11];
					if (isInstAlive(zTarget)) {
						ballLine.moveAdjacentToInstance(zTarget, false);
					}
				}
			}

			const ballShadow = refs.ballShadow;
			const ground = refs.ground;
			if (isInstAlive(ballShadow) && isInstAlive(ground)) {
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

	_getSideColorRgb(side) {
		const isRed = (side === "left") !== Boolean(this.colorsSwapped);
		return isRed ? [1.0, 0.287, 0.506] : [0.0, 1.0, 1.0];
	}

	_applyScoreColors(runtime) {
		const bgs = runtime.objects.scoreBG?.getAllInstances() || [];
		for (const bg of bgs) {
			bg.isVisible = true;
			bg.animationFrame = 0; // base grey sprite
			const isLeftTag = bg.instVars?.which === 0;
			const tagSide = isLeftTag ? "left" : "right";
			try {
				if (this.isSpectator || this.mySide === "spectator") {
					bg.colorRgb = this._getSideColorRgb(tagSide);
				} else {
					const isMyTag = tagSide === this.mySide;
					if (isMyTag) {
						bg.colorRgb = this._getSideColorRgb(this.mySide);
					} else {
						bg.colorRgb = [1, 1, 1]; // keep opponent score tag grey
					}
				}
			} catch (_) {}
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
		this._applyScoreColors(runtime);
	}

	_onMatchOver(msg) {
		this.phase = "gameover";
		this.soundPlayer.unlock();
		this.soundPlayer.playBits(512);
		this._glowBlinkStartMs = 0;
		this._updateControlledGlowSets();
		this.localAway = false;
		this.remoteAway = false;
		this.localRematchReady = false;
		this.remoteRematchReady = false;
		this.rematchDisabled = false;
		this.rematchReadyCount = 0;
		this.rematchTotalCount = Math.max(2, this.players.length);
		this._clearAllInputs();
		this.ui?.setTabPause?.(false);
		this.ui?.hideNameTags?.();
		this.ui?.hideHalftimeNotice?.();
		if (this.runtime) {
			this.runtime.timeScale = 0;
			this._syncScoreboardUI(this.runtime, msg.p1Score, msg.p2Score);
		}
		this.ui?.showGameOver?.({
			winner: msg.winner,
			winnerSide: msg.winnerSide,
			winnerName: msg.winnerName,
			winnerRole: msg.winnerRole,
			ranked: Boolean(msg.ranked),
			format: msg.format || this.matchFormat,
			colorsSwapped: this.colorsSwapped,
			mySide: this.mySide,
			isSpectator: this.isSpectator,
			isHost: this.isHost,
			role: this.role,
			myUserId: this.user?.id || null,
			p1Score: msg.p1Score,
			p2Score: msg.p2Score,
			leftName: msg.leftName || this.leftName,
			rightName: msg.rightName || this.rightName,
			stats: msg.stats || null,
			eloResult: msg.eloResult || null,
			rematchTotal: this.rematchTotalCount,
			forfeit: Boolean(msg.forfeit),
			forfeitReason: msg.forfeitReason || "",
			roomClosed: Boolean(msg.roomClosed)
		});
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
			pauses[i].opacity = 0;
			pauses[i].x = -9999;
			pauses[i].y = -9999;
		}

		const fonts = runtime.objects.fontWonder?.getAllInstances() || [];
		for (const f of fonts) f.isVisible = true;
		this._applyScoreColors(runtime);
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
			this.ui?.setTabPause?.(false);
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
			this.ui?.setTabPause?.(true, this.localAway, this.remoteAway);
		} else {
			this.lastStepMs = 0;
			if (this.runtime) {
				this.runtime.timeScale = this.pauseSavedTimeScale || 1;
			}
			this.ui?.setTabPause?.(false);
		}
	}

	_bindVisibilityListeners() {
		document.addEventListener("visibilitychange", () => {
			if (this.phase !== "playing" || this.isSpectator) return;
			const away = document.visibilityState !== "visible";
			if (away === this.localAway) return;
			this.localAway = away;
			this.peer.sendReliable("player-away", { away });
			if (away && this.peer.connected) {
				this._clearAllInputs();
				this._sendInputNow();
			}
			this._updateTabPauseState();
		});
	}

	_bindInputListeners() {
		const isJumpKey = (e) =>
			e.code === "Space" || e.code === "KeyW" || e.code === "ArrowUp";

		const isUiGateOpen = () => {
			const gate = document.getElementById("auth-gate");
			if (gate && !gate.hidden) return true;
			const shell = document.getElementById("app-shell");
			if (shell && !shell.hidden) return true;
			if (document.querySelector("dialog[open]")) return true;
			return false;
		};

		const isBlockedPointerTarget = (target) => {
			if (isUiGateOpen()) return true;
			if (!target || !target.closest) return false;
			return Boolean(target.closest("dialog, button, input, select, label, a, .hud-interactive, .volume-popover"));
		};

		const isBlockedKeyTarget = (target) => {
			if (isUiGateOpen()) return true;
			if (!target || !target.closest) return false;
			return Boolean(target.closest('dialog, input:not([type="range"]), textarea, select'));
		};

		const recomputeLocalJump = () => {
			const next =
				this.phase === "playing" &&
				!this.isTabPaused() &&
				!isUiGateOpen() &&
				(this.localKeysDown.size > 0 || this.localPointerDown);
			if (next !== this.localJump) {
				this.localJump = next;
				this.soundPlayer.unlock();
				if (this.peer.connected) {
					this._sendInputNow();
				}
			}
		};

		window.addEventListener("keydown", (e) => {
			if (this.phase !== "playing" || this.isTabPaused()) return;
			if (isBlockedKeyTarget(e.target)) return;

			if (e.code >= "Digit1" && e.code <= "Digit6") {
				const idx = Number(e.code.slice(5)) - 1;
				if (QUICK_EMOTES[idx]) {
					this.sendEmote(QUICK_EMOTES[idx]);
					return;
				}
			}

			if (this.isSpectator) return;

			if (isJumpKey(e)) {
				const activeEl = document.activeElement;
				if (activeEl && activeEl.closest && activeEl.closest("#online-hud, #emote-bar")) {
					activeEl.blur();
				}
				e.preventDefault();
				if (this.wantAutoFullscreen && !document.fullscreenElement) {
					this.tryAutoFullscreen();
				}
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
			if (this.phase !== "playing" || this.isTabPaused() || this.isSpectator) return;
			if (isBlockedPointerTarget(e.target)) return;
			if (this.wantAutoFullscreen && !document.fullscreenElement) {
				this.tryAutoFullscreen();
			}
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
		if (!this.peer.connected || this.isSpectator || (this.role !== "host" && this.role !== "guest")) return;
		const frozen = this.halftimeFreezeUntilMs > 0 && performance.now() < this.halftimeFreezeUntilMs;
		const jumpNow = frozen ? false : this.localJump;
		this.inputSeq = (this.inputSeq + 1) & 0xffff;
		this.inputHistoryBits = ((this.inputHistoryBits << 1) | (jumpNow ? 1 : 0)) & 0xff;
		const slot = this.role === "host" ? 1 : 2;
		this.peer.sendInput(
			slot,
			this.inputSeq,
			jumpNow,
			this.inputHistoryBits,
			Math.floor(performance.now()) & 0xffff
		);
	}

	_startInputKeepalive() {
		if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
		this.keepaliveTimer = setInterval(() => {
			if (this.phase !== "playing" || this.isSpectator || this.isTabPaused() || !this.peer.connected) return;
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
