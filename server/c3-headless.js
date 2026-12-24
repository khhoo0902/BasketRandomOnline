"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { SOUND_BITS } = require("./protocol");

const ALWAYS_DISABLED_GROUPS = ["Menu", "MoreGamesButtons", "RHM_ADS", "CPU", "Trail", "End"];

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

function mulberry32(seed) {
	let a = seed >>> 0;
	return function () {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

let cachedAssets = null;

function getAssets(rootDir) {
	if (cachedAssets) return cachedAssets;

	const box2dWasmBuf = fs.readFileSync(path.join(rootDir, "box2d.wasm"));
	const box2dScript = new vm.Script(
		fs.readFileSync(path.join(rootDir, "box2d.wasm.js"), "utf8"),
		{ filename: "box2d.wasm.js" }
	);
	const c3RuntimeScript = new vm.Script(
		fs.readFileSync(path.join(rootDir, "scripts/c3runtime.js"), "utf8"),
		{ filename: "scripts/c3runtime.js" }
	);
	const scriptsInEventsScript = new vm.Script(
		fs.readFileSync(path.join(rootDir, "scripts/project/scriptsInEvents.js"), "utf8"),
		{ filename: "scripts/project/scriptsInEvents.js" }
	);
	const dataJson = JSON.parse(fs.readFileSync(path.join(rootDir, "data.json"), "utf8"));

	cachedAssets = {
		box2dWasmBuf,
		box2dScript,
		c3RuntimeScript,
		scriptsInEventsScript,
		dataJson
	};
	return cachedAssets;
}

const dummyCtx2d = {
	fillStyle: "",
	strokeStyle: "",
	font: "",
	textAlign: "",
	textBaseline: "",
	fillRect() {},
	clearRect() {},
	strokeRect() {},
	drawImage() {},
	fillText() {},
	measureText: () => ({ width: 10 }),
	save() {},
	restore() {},
	scale() {},
	translate() {},
	rotate() {},
	beginPath() {},
	closePath() {},
	moveTo() {},
	lineTo() {},
	arc() {},
	fill() {},
	stroke() {},
	getImageData: () => ({ data: new Uint8ClampedArray(16) }),
	putImageData() {},
	createImageData: () => ({ data: new Uint8ClampedArray(16) })
};

const dummyTex = new Proxy(
	{
		GetWidth: () => 32,
		GetHeight: () => 32,
		GetOriginalWidth: () => 32,
		GetOriginalHeight: () => 32,
		IsLoaded: () => true,
		Release() {}
	},
	{ get: (t, k) => (k in t ? t[k] : () => {}) }
);

const dummyImageAsset = new Proxy(
	{
		Load: async () => {},
		IsLoaded: () => true,
		GetSize: () => 0,
		GetURL: () => "",
		GetTexture: () => null,
		LoadStaticTexture: async () => dummyTex,
		Release() {}
	},
	{ get: (t, k) => (k in t ? t[k] : () => {}) }
);

const noopProxy = new Proxy({}, { get: () => () => {} });

const dummyRenderer = new Proxy(
	{
		HasMajorPerformanceCaveat: () => false,
		IsContextLost: () => true,
		IsWebGL: () => false,
		IsWebGPU: () => false,
		SupportsGPUProfiling: () => false,
		GetMaxTextureSize: () => 2048,
		CreateStaticTextureAsync: async () => dummyTex,
		CreateDynamicTexture: () => dummyTex,
		CreateRenderTarget: () => dummyTex,
		LoadTexture: async () => dummyTex,
		AcquireStateGroup: () => ({}),
		GetTextureFillShaderProgram: () => ({})
	},
	{ get: (t, k) => (k in t ? t[k] : () => {}) }
);

function createDummyCanvasManager() {
	return {
		Release() {},
		CreateCanvas() {},
		InitLoadingScreen() {},
		StartLoadingScreen() {},
		EndLoadingScreen() {},
		HideCordovaSplashScreen() {},
		SetFullscreenMode() {},
		SetDocumentFullscreenMode() {},
		SetFullscreenScalingQuality() {},
		SetMipmapsEnabled() {},
		_SetGPUPowerPreference() {},
		_SetTextureAnisotropy() {},
		_SetWebGPUEnabled() {},
		_SetZAxisScale() {},
		_SetZDistances() {},
		_SetFieldOfView() {},
		_SetLimitedToWebGL1() {},
		_UpdateTick() {},
		_Update1sFrameRange() {},
		GetFullscreenMode() { return "letterbox-scale"; },
		GetCurrentFullscreenMode() { return "letterbox-scale"; },
		GetCurrentFullscreenScalingQuality() { return "high"; },
		GetTextureAnisotropy() { return 0; },
		GetWebGLRenderer() { return null; },
		GetWebGPURenderer() { return null; },
		GetRenderer() { return dummyRenderer; },
		IsRendererContextLost() { return true; },
		GetEffectChainManager() { return noopProxy; },
		GetRenderScale() { return 1; },
		GetDisplayScale() { return 1; },
		GetEffectLayerScaleParam() { return 1; },
		GetEffectDevicePixelRatioParam() { return 1; },
		GetCssWidth() { return 290; },
		GetCssHeight() { return 190; },
		GetDeviceWidth() { return 290; },
		GetDeviceHeight() { return 190; },
		GetLastWidth() { return 290; },
		GetLastHeight() { return 190; },
		GetCanvasClientX() { return 0; },
		GetCanvasClientY() { return 0; },
		GetZNear() { return 1; },
		GetZFar() { return 10000; },
		GetFieldOfView() { return Math.PI / 4; },
		GetZAxisScale() { return 1; },
		GetDrawWidth() { return 290; },
		GetDrawHeight() { return 190; },
		GetViewportWidth() { return 290; },
		GetViewportHeight() { return 190; },
		GetCanvasClientWidth() { return 290; },
		GetCanvasClientHeight() { return 190; }
	};
}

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

async function createHeadlessGame(rootDir, initialCallbacks = {}) {
	const assets = getAssets(rootDir);

	let activeCallbacks = initialCallbacks && typeof initialCallbacks === "object" ? initialCallbacks : {};
	const ctrl = {
		rightFront: false,
		rightBack: false,
		leftFront: false,
		leftBack: false
	};
	const prevCtrl = {
		rightFront: false,
		rightBack: false,
		leftFront: false,
		leftBack: false
	};
	const teamMode = {
		rightIndependent: false,
		leftIndependent: false
	};
	const controlGroups = { p1: null, p2: null, p3: null, p4: null };

	function createEmptyTeamStats() {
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

	const playerStatsById = new Map();
	let activeWhoToPlayerId = { 0: "right", 2: "right", 3: "left", 4: "left" };

	function ensurePlayerStats(pid) {
		const key = String(pid || "unknown");
		let s = playerStatsById.get(key);
		if (!s) {
			s = createEmptyTeamStats();
			playerStatsById.set(key, s);
		}
		return s;
	}

	function whoToPlayerId(who) {
		if (who === 0 || who === 2 || who === 3 || who === 4) {
			return activeWhoToPlayerId[who] || whoToSide(who);
		}
		return null;
	}

	const matchStats = {
		left: createEmptyTeamStats(),
		right: createEmptyTeamStats()
	};
	const roundTracker = {
		prevP1Score: 0,
		prevP2Score: 0,
		curWho: -1,
		curHeldTicks: 0,
		ballFreeTicks: 0,
		ballHitGround: false,
		lastEstablishedWho: -1,
		lastEstablishedSide: null,
		lastEstablishedPlayerId: null,
		pendingSteal: null,
		possSide: null,
		possWhos: new Set(),
		possPrevWho: -1,
		possPrevPid: null,
		possLastOtherPid: null,
		releaseX: null,
		releaseSide: null,
		releasePlayerId: null,
		lastReleaseWho: -1,
		lastContactSide: null,
		lastContactPlayerId: null,
		lastContactX: null,
		lastContactWasDeflection: false,
		rimHitActive: false,
		anyRimHit: false,
		shotBlockedThisFlight: false,
		flightBlock: null,
		ownGoalCandidate: null,
		prevBallVx: 0,
		prevBallVy: 0,
		hasPrevBallVel: false,
		goalRecorded: false,
		oobRecorded: false
	};

	function clearAssistChain() {
		roundTracker.possSide = null;
		roundTracker.possWhos = new Set();
		roundTracker.possPrevWho = -1;
		roundTracker.possPrevPid = null;
		roundTracker.possLastOtherPid = null;
	}

	function resetRoundTracker(resetMatchTotals) {
		if (resetMatchTotals) {
			playerStatsById.clear();
			matchStats.left = createEmptyTeamStats();
			matchStats.right = createEmptyTeamStats();
			roundTracker.prevP1Score = 0;
			roundTracker.prevP2Score = 0;
		}
		roundTracker.curWho = -1;
		roundTracker.curHeldTicks = 0;
		roundTracker.ballFreeTicks = 0;
		roundTracker.ballHitGround = false;
		roundTracker.lastEstablishedWho = -1;
		roundTracker.lastEstablishedSide = null;
		roundTracker.lastEstablishedPlayerId = null;
		roundTracker.pendingSteal = null;
		clearAssistChain();
		roundTracker.releaseX = null;
		roundTracker.releaseSide = null;
		roundTracker.releasePlayerId = null;
		roundTracker.lastReleaseWho = -1;
		roundTracker.lastContactSide = null;
		roundTracker.lastContactPlayerId = null;
		roundTracker.lastContactX = null;
		roundTracker.lastContactWasDeflection = false;
		roundTracker.rimHitActive = false;
		roundTracker.anyRimHit = false;
		roundTracker.shotBlockedThisFlight = false;
		roundTracker.flightBlock = null;
		roundTracker.ownGoalCandidate = null;
		roundTracker.prevBallVx = 0;
		roundTracker.prevBallVy = 0;
		roundTracker.hasPrevBallVel = false;
		roundTracker.goalRecorded = false;
		roundTracker.oobRecorded = false;
	}

	function whoToSide(who) {
		if (who === 0 || who === 2) return "right";
		if (who === 3 || who === 4) return "left";
		return null;
	}

	function getActiveBall() {
		let ball = cachedRefs.ball;
		if (!isInstAlive(ball)) {
			ball = publicRuntime?.objects?.balls?.getFirstInstance?.() || null;
			cachedRefs.ball = ball;
		}
		return ball;
	}

	let pendingSeed = (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0;
	let ballZMode = 5;
	let soundBitsThisTick = 0;
	let roundTicksElapsed = 0;
	let groupsLockedRound = -1;
	let activeRoundId = 0;
	let activeRoundConfig = null;
	let internalSimTimeMs = 1000;
	let destroyed = false;

	const cachedRefs = {
		parts: new Array(12).fill(null),
		ball: null,
		leftRim: null,
		rightRim: null,
		leftNet: null,
		rightNet: null
	};

	function invalidateCachedRefs() {
		cachedRefs.parts.fill(null);
		cachedRefs.ball = null;
		cachedRefs.leftRim = null;
		cachedRefs.rightRim = null;
		cachedRefs.leftNet = null;
		cachedRefs.rightNet = null;
	}

	const timers = new Set();
	const intervals = new Set();

	const trackedSetTimeout = (fn, ms, ...args) => {
		const id = setTimeout(() => {
			timers.delete(id);
			if (!destroyed) fn(...args);
		}, ms);
		timers.add(id);
		return id;
	};
	const trackedClearTimeout = (id) => {
		timers.delete(id);
		clearTimeout(id);
	};
	const trackedSetInterval = (fn, ms, ...args) => {
		const id = setInterval(() => {
			if (!destroyed) fn(...args);
		}, ms);
		intervals.add(id);
		return id;
	};
	const trackedClearInterval = (id) => {
		intervals.delete(id);
		clearInterval(id);
	};

	const sandbox = {
		console,
		setTimeout: trackedSetTimeout,
		clearTimeout: trackedClearTimeout,
		setInterval: trackedSetInterval,
		clearInterval: trackedClearInterval,
		Promise,
		ArrayBuffer,
		DataView,
		Uint8Array,
		Int8Array,
		Uint16Array,
		Int16Array,
		Uint32Array,
		Int32Array,
		Float32Array,
		Float64Array,
		Uint8ClampedArray,
		Map,
		Set,
		WeakMap,
		WeakSet,
		Symbol,
		Proxy,
		Reflect,
		Error,
		TypeError,
		RangeError,
		Math,
		Date,
		JSON,
		RegExp,
		Number,
		String,
		Boolean,
		Array,
		Object,
		Function,
		BigInt,
		URL,
		URLSearchParams,
		TextEncoder,
		TextDecoder,
		WebAssembly,
		performance,
		queueMicrotask,
		structuredClone,
		MessageChannel,
		MessagePort,
		EventTarget,
		Event,
		CustomEvent,
		Blob,
		AbortController,
		process: { argv: [], on() {}, exit() {} },
		require,
		Buffer,
		createImageBitmap: async () => ({ width: 32, height: 32, close() {} }),
		navigator: {
			userAgent: "Mozilla/5.0 (Linux) Chrome/120.0.0.0",
			language: "en-US",
			languages: ["en-US"],
			hardwareConcurrency: 2
		},
		location: {
			href: "http://localhost/",
			origin: "http://localhost",
			pathname: "/",
			protocol: "http:",
			search: "",
			hash: ""
		},
		devicePixelRatio: 1,
		innerWidth: 290,
		innerHeight: 190,
		requestAnimationFrame: () => 0,
		cancelAnimationFrame: () => {},
		addEventListener: () => {},
		removeEventListener: () => {},
		fetch: async (url) => {
			const clean = String(url).replace(/^https?:\/\/[^/]+\//, "").replace(/^\/+/, "");
			if (clean === "data.json") {
				return {
					ok: true,
					status: 200,
					json: async () => structuredClone(assets.dataJson),
					text: async () => JSON.stringify(assets.dataJson)
				};
			}
			const safePath = path.resolve(rootDir, clean);
			if (!safePath.startsWith(rootDir + path.sep) && safePath !== rootDir) {
				throw new Error("Blocked path: " + clean);
			}
			const buf = fs.readFileSync(safePath);
			return {
				ok: true,
				status: 200,
				json: async () => JSON.parse(buf.toString("utf8")),
				text: async () => buf.toString("utf8"),
				blob: async () => new Blob([buf]),
				arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
			};
		},
		document: {
			hidden: false,
			visibilityState: "visible",
			documentElement: {},
			body: { appendChild: () => {}, removeChild: () => {} },
			head: { appendChild: () => {} },
			querySelector: () => null,
			querySelectorAll: () => [],
			addEventListener: () => {},
			removeEventListener: () => {},
			createElement: () => ({
				width: 1,
				height: 1,
				style: {},
				getContext: () => dummyCtx2d,
				addEventListener: () => {}
			})
		}
	};
	sandbox.self = sandbox;
	sandbox.window = sandbox;
	sandbox.globalThis = sandbox;

	vm.createContext(sandbox);
	assets.box2dScript.runInContext(sandbox);
	const origBox2D = sandbox.Box2DWasmModule;
	sandbox.Box2DWasmModule = function (opts) {
		return origBox2D(
			Object.assign({}, opts, {
				ENVIRONMENT: "NODE",
				wasmBinary: new Uint8Array(assets.box2dWasmBuf),
				locateFile: (p) => path.join(rootDir, p)
			})
		);
	};

	assets.c3RuntimeScript.runInContext(sandbox);
	assets.scriptsInEventsScript.runInContext(sandbox);

	// Skip texture, layout image & DrawingCanvas allocations cleanly on headless server
	sandbox.C3.Layout.prototype._Load = () => Promise.resolve();
	sandbox.C3.ObjectClass.prototype.LoadTextures = () => Promise.resolve();
	sandbox.C3.ObjectClass.prototype.PreloadTexturesWithInstances = () => Promise.resolve();
	if (sandbox.C3.Plugins?.DrawingCanvas?.Instance?.prototype) {
		sandbox.C3.Plugins.DrawingCanvas.Instance.prototype.Tick2 = () => {};
	}

	let publicRuntime = null;
	let internalRuntime = null;

	function setGroupsActive(names, active) {
		const esm = internalRuntime?.GetEventSheetManager?.();
		if (!esm) return;
		for (const name of names) {
			const grp = esm.GetEventGroupByName(name);
			if (grp) grp.SetGroupActive(active);
		}
	}

	function cleanupOriginalUI(runtime) {
		for (const name of CLUTTER_OBJECTS) {
			const objClass = runtime.objects[name];
			if (!objClass) continue;
			const insts = objClass.getAllInstances();
			for (let i = 0; i < insts.length; i++) {
				insts[i].destroy();
			}
		}
	}

	function applySeedRng() {
		if (internalRuntime && typeof internalRuntime.SetRandomNumberGeneratorCallback === "function") {
			internalRuntime.SetRandomNumberGeneratorCallback(mulberry32(pendingSeed));
		}
	}

	function apply60HzPhysicsVars(gv) {
		gv.ScnRefreshRate = 60;
		gv.divideSmooth_Hz = 0.9;
		gv.angularOffset_Hz = 40;
		gv.angularForce_Hz = 50;
		gv.jumpPower_Hz = 110;
		gv.jumpAddForce_Hz = 2500;
		gv.ballSpeed_Hz = 61;
		gv.ballSpeedDefaultVal_Hz = 61;
		gv.snowFrictionValue_Hz = 0.001;
		gv.armAngleSpeed_Hz = 10;
		gv.ballMaxHeight_Hz = 180;
	}

	sandbox.__BROnline = {
		isOnlineActive: () => !destroyed,
		isFixedDtActive: () => !destroyed,
		isGuestPhysicsLocked: () => false,
		shouldBlockTimescaleChange: () => false,
		shouldSkipRafTick: () => false,
		overrideKeyDown: (which) => {
			const gv = publicRuntime?.globalVars;
			if (!gv || gv.goal !== 0 || gv.pause !== 0) return false;
			if (which === 38 || which === "ArrowUp") return ctrl.rightFront || ctrl.rightBack;
			if (which === 87 || which === "KeyW") return ctrl.leftFront || ctrl.leftBack;
			return false;
		},
		overrideTouchObject: () => false,
		overrideEventVar: (name) => {
			if (!activeRoundConfig) return undefined;
			if (Object.prototype.hasOwnProperty.call(activeRoundConfig, name)) {
				return activeRoundConfig[name];
			}
			return undefined;
		},
		onZMoveToObject: (inst, where, objectClass) => {
			if (!inst || !objectClass || where !== 1) return;
			const instName = inst.GetObjectClass?.().GetName?.();
			if (instName !== "ballLine") return;
			const targetName = objectClass.GetName?.();
			if (targetName === "potaFile") ballZMode = 0;
			else if (targetName === "arm") ballZMode = 1;
			else if (targetName === "arm2") ballZMode = 2;
			else if (targetName === "arm3") ballZMode = 3;
			else if (targetName === "arm4") ballZMode = 4;
		},
		onAudioPlay: (fileName) => {
			if (!fileName) return;
			for (const [name, mask] of SOUND_BITS) {
				if (fileName === name || fileName.startsWith(name)) {
					soundBitsThisTick |= mask;
					break;
				}
			}
		},
		onInterceptRestartLayout: () => {
			if (internalRuntime?.GetLayoutManager?.()?.IsPendingChangeMainLayout?.()) {
				return true;
			}
			if (activeCallbacks.onRequestNextRound) {
				activeCallbacks.onRequestNextRound();
				return true;
			}
			return false;
		},
		onPostTick: () => {
			activeCallbacks.onPostTick?.();
		}
	};

	const port = {
		onmessage: null,
		postMessage(msg) {
			if (msg && msg.type === "event" && msg.responseId !== null && msg.responseId !== undefined) {
				let res = {};
				if (msg.handler === "before-start-ticking") {
					res = { isSuspended: true };
				} else if (msg.handler === "get-initial-state") {
					res = {
						location: "http://localhost/",
						isOnline: true,
						referrer: "",
						title: "",
						isCookieEnabled: false,
						screenWidth: 290,
						screenHeight: 190,
						devicePixelRatio: 1
					};
				}
				setImmediate(() => {
					if (!destroyed && this.onmessage) {
						this.onmessage({ data: { type: "result", responseId: msg.responseId, isOk: true, result: res } });
					}
				});
			}
		}
	};

	const rt = sandbox.C3_CreateRuntime({
		messagePort: port,
		runtimeBaseUrl: "http://localhost/",
		headless: true,
		hasDom: false,
		isInWorker: false,
		useAudio: false,
		exportType: "html5",
		canvas: null,
		windowInnerWidth: 290,
		windowInnerHeight: 190,
		devicePixelRatio: 1,
		supportedAudioFormats: { "audio/webm; codecs=opus": true },
		jobScheduler: { inputPort: { postMessage() {} }, outputPort: {}, maxNumWorkers: 0 },
		wrapperComponentIds: [],
		runOnStartupFunctions: []
	});
	rt._assetManager.LoadImage = () => dummyImageAsset;
	rt._canvasManager = createDummyCanvasManager();

	const onStartup = async (runtime) => {
		publicRuntime = runtime;
		internalRuntime = sandbox.__c3InternalRuntime;
		const gv = runtime.globalVars;
		apply60HzPhysicsVars(gv);
		gv.menu = 1;
		gv.CPU = 0;
		gv.pause = 0;

		const gameLayout = runtime.getLayout("game");
		if (gameLayout) {
			gameLayout.addEventListener("beforelayoutstart", () => {
				invalidateCachedRefs();
				apply60HzPhysicsVars(gv);
				gv.menu = 1;
				gv.CPU = 0;
				gv.pause = 0;
				internalRuntime?.SetMinimumFramerate?.(60);
				const ground = runtime.objects.groundCollision?.getFirstInstance();
				if (ground) ground.isCollisionEnabled = false;
				applySeedRng();
				setGroupsActive(ALWAYS_DISABLED_GROUPS, false);
			});
			gameLayout.addEventListener("afterlayoutstart", () => {
				invalidateCachedRefs();
				roundTicksElapsed = 0;
				ballZMode = 5;
				soundBitsThisTick = 0;
				runtime.timeScale = 1;
				cleanupOriginalUI(runtime);
				setGroupsActive(ALWAYS_DISABLED_GROUPS, false);
			});
		}
	};

	await rt.Init({ runOnStartupFunctions: [onStartup] });
	internalRuntime = rt;
	publicRuntime = rt.GetIRuntime();

	// Wrap Control P1..P4 groups to allow independent 4-character control (1v1 / 1v2 / 2v2)
	try {
		const esm = rt.GetEventSheetManager?.();
		const wrapControlGroup = (groupName, sideKey, getPressed, teammateWho) => {
			const grp = esm?.GetEventGroupByName?.(groupName);
			if (!grp || grp._brWrapped) return null;
			const origRun = grp.Run.bind(grp);
			grp._brWrapped = true;
			grp.Run = (frame) => {
				const gv = publicRuntime?.globalVars;
				if (!gv) return origRun(frame);
				const prevVal = gv[sideKey];
				const canControl = gv.goal === 0 && gv.pause === 0;
				const pressed = canControl && getPressed() ? 1 : 0;
				gv[sideKey] = pressed;

				let swappedBall = null;
				let savedWho = 0;
				const independent = sideKey === "P1Control" ? teamMode.rightIndependent : teamMode.leftIndependent;
				if (independent) {
					const b = getActiveBall();
					if (b && b.instVars && b.instVars.who === teammateWho) {
						swappedBall = b;
						savedWho = teammateWho;
						b.instVars.who = -2;
					}
				}
				try {
					return origRun(frame);
				} finally {
					if (swappedBall && swappedBall.instVars && swappedBall.instVars.who === -2) {
						swappedBall.instVars.who = savedWho;
					}
					gv[sideKey] = prevVal;
				}
			};
			return grp;
		};
		controlGroups.p1 = wrapControlGroup("Control P1", "P1Control", () => ctrl.rightFront, 2);
		controlGroups.p2 = wrapControlGroup("Control P2", "P1Control", () => ctrl.rightBack, 0);
		controlGroups.p3 = wrapControlGroup("Control P3", "P2Control", () => ctrl.leftFront, 4);
		controlGroups.p4 = wrapControlGroup("Control P4", "P2Control", () => ctrl.leftBack, 3);
	} catch (err) {
		console.warn("[Headless] Failed to wrap control groups:", err.message);
	}

	// Silence Construct 3 Audio plugin DOM calls cleanly (onAudioPlay still captures all sounds)
	try {
		const audioOc = rt.GetObjectClassByName("Audio");
		const audioSdk = audioOc?.GetSingleGlobalInstance?.()?.GetSdkInstance?.();
		if (audioSdk) audioSdk._isSilent = true;
	} catch (_) {}

	// Clear initial suspend so server loop drives rt.Tick deterministically
	rt._suspendCount = 0;
	rt._lastTickTime = 1000 - 1000 / 60;

	const txTransforms = Array.from({ length: 12 }, () => ({ x: 0, y: 0, a: 0 }));
	const txBall = { x: 0, y: 0, a: 0, vx: 0, vy: 0 };
	const txState = {
		roundId: 0,
		tick: 0,
		flags: 0,
		p1Score: 0,
		p2Score: 0,
		timeScale: 1,
		soundBits: 0,
		serverTimeMs: 0,
		scrollX: 145,
		scrollY: 95,
		layoutScale: 1,
		transforms: txTransforms,
		ball: txBall,
		leftRimA: 0,
		rightRimA: 0,
		leftNetA: 0,
		leftNetW: 15,
		leftNetH: 15,
		rightNetA: 0,
		rightNetW: 15,
		rightNetH: 15
	};

	let ticking = false;

	return {
		setCallbacks(nextCallbacks = {}) {
			activeCallbacks = nextCallbacks && typeof nextCallbacks === "object" ? nextCallbacks : {};
		},

		isDestroyed() {
			return destroyed;
		},

		parkForPool() {
			if (destroyed) return;
			activeCallbacks = {};
			ctrl.rightFront = false;
			ctrl.rightBack = false;
			ctrl.leftFront = false;
			ctrl.leftBack = false;
			prevCtrl.rightFront = false;
			prevCtrl.rightBack = false;
			prevCtrl.leftFront = false;
			prevCtrl.leftBack = false;
			teamMode.rightIndependent = false;
			teamMode.leftIndependent = false;
			resetRoundTracker(true);
			activeRoundConfig = null;
			soundBitsThisTick = 0;
			invalidateCachedRefs();
			if (publicRuntime) {
				publicRuntime.timeScale = 0;
			}
		},

		startRound(roundId, seed, resetScores, roundConfig = null, opts = null) {
			if (destroyed || !publicRuntime || !internalRuntime) return;
			invalidateCachedRefs();
			activeRoundId = roundId & 0xff;
			activeRoundConfig = roundConfig && typeof roundConfig === "object" ? { ...roundConfig } : null;
			pendingSeed = seed >>> 0;
			if (opts && opts.whoToPlayerId && typeof opts.whoToPlayerId === "object") {
				activeWhoToPlayerId = {
					0: opts.whoToPlayerId[0] || "right",
					2: opts.whoToPlayerId[2] || "right",
					3: opts.whoToPlayerId[3] || "left",
					4: opts.whoToPlayerId[4] || "left"
				};
			} else {
				activeWhoToPlayerId = { 0: "right", 2: "right", 3: "left", 4: "left" };
			}
			const gv = publicRuntime.globalVars;
			if (resetScores) {
				gv.p1Score = 0;
				gv.p2Score = 0;
			} else if (opts && typeof opts.p1Score === "number" && typeof opts.p2Score === "number") {
				gv.p1Score = opts.p1Score | 0;
				gv.p2Score = opts.p2Score | 0;
				roundTracker.prevP1Score = gv.p1Score;
				roundTracker.prevP2Score = gv.p2Score;
			} else {
				roundTracker.prevP1Score = (gv.p1Score | 0) || 0;
				roundTracker.prevP2Score = (gv.p2Score | 0) || 0;
			}
			resetRoundTracker(Boolean(resetScores));
			gv.goal = 2;
			gv.P1Control = 0;
			gv.P2Control = 0;
			gv.menu = 1;
			gv.CPU = 0;
			gv.pause = 0;
			apply60HzPhysicsVars(gv);
			soundBitsThisTick = 0;
			ballZMode = 5;
			roundTicksElapsed = 0;
			groupsLockedRound = -1;
			publicRuntime.timeScale = 1;
			applySeedRng();

			const lm = internalRuntime.GetLayoutManager();
			const running = lm.GetMainRunningLayout();
			if (running && !lm.IsPendingChangeMainLayout()) {
				internalRuntime.GetEventSheetManager().ClearAllScheduledWaits();
				lm.ChangeMainLayout(running);
				internalRuntime.GetEventSheetManager().ResetAllGroupsInitialActivation();
			}
		},

		setInputs(rightFrontOrBoth, rightBackOrLeft, leftFront, leftBack, modeOpts = null) {
			if (arguments.length <= 2) {
				const r = !!rightFrontOrBoth;
				const l = !!rightBackOrLeft;
				ctrl.rightFront = r;
				ctrl.rightBack = r;
				ctrl.leftFront = l;
				ctrl.leftBack = l;
				teamMode.rightIndependent = false;
				teamMode.leftIndependent = false;
			} else {
				ctrl.rightFront = !!rightFrontOrBoth;
				ctrl.rightBack = !!rightBackOrLeft;
				ctrl.leftFront = !!leftFront;
				ctrl.leftBack = !!leftBack;
				teamMode.rightIndependent = Boolean(modeOpts?.rightIndependent);
				teamMode.leftIndependent = Boolean(modeOpts?.leftIndependent);
			}
		},

		setPaused(paused) {
			if (destroyed || !publicRuntime) return;
			if (paused) {
				ctrl.rightFront = false;
				ctrl.rightBack = false;
				ctrl.leftFront = false;
				ctrl.leftBack = false;
				prevCtrl.rightFront = false;
				prevCtrl.rightBack = false;
				prevCtrl.leftFront = false;
				prevCtrl.leftBack = false;
				publicRuntime.timeScale = 0;
			} else if (publicRuntime.timeScale === 0) {
				publicRuntime.timeScale = 1;
			}
		},

		async stepTick(simTimeMs) {
			if (destroyed || ticking) return false;
			ticking = true;
			try {
				soundBitsThisTick = 0;
				roundTicksElapsed++;
				const gv = publicRuntime.globalVars;
				gv.CPU = 0;
				gv.menu = 1;
				gv.ScnRefreshRate = 60;
				if (roundTicksElapsed >= 4 && groupsLockedRound !== activeRoundId) {
					groupsLockedRound = activeRoundId;
					setGroupsActive(ALWAYS_DISABLED_GROUPS, false);
				}
				if (roundTicksElapsed <= 2) {
					cleanupOriginalUI(publicRuntime);
				}
				if (typeof simTimeMs === "number" && Number.isFinite(simTimeMs) && simTimeMs > internalSimTimeMs) {
					internalSimTimeMs = simTimeMs;
				} else {
					internalSimTimeMs += 1000 / 60;
				}
				await rt.Tick(internalSimTimeMs, false, "skip-render");

				// Ensure independent jumpers trigger press/jump sounds when teammate held control first
				if (gv.goal === 0 && gv.pause === 0 && roundTicksElapsed >= 2) {
					const keys = ["rightFront", "rightBack", "leftFront", "leftBack"];
					for (let i = 0; i < 4; i++) {
						const k = keys[i];
						const isInd = i < 2 ? teamMode.rightIndependent : teamMode.leftIndependent;
						if (ctrl[k] && !prevCtrl[k] && isInd) {
							soundBitsThisTick |= 2; // press
							let inst = cachedRefs.parts[i];
							if (!isInstAlive(inst)) {
								inst = publicRuntime.objects?.[PART_NAMES[i]]?.getFirstInstance?.() || null;
								cachedRefs.parts[i] = inst;
							}
							if (inst && inst.y >= 122) {
								soundBitsThisTick |= 1; // jump
							}
						}
						prevCtrl[k] = ctrl[k];
					}

					// Update 1v1 / multi-player stat tracker
					const ball = getActiveBall();
					const who = ball?.instVars ? ball.instVars.who : -1;
					const bx = ball ? ball.x : 145;
					const by = ball ? ball.y : 95;
					const bVel = ball?.behaviors?.Physics?.getVelocity?.() || [0, 0];
					const bvx = bVel[0] || 0;
					const bvy = bVel[1] || 0;

					const isBallHeld = who === 0 || who === 2 || who === 3 || who === 4;
					const curTickSide = isBallHeld ? whoToSide(who) : null;

					// Pending steal only counts down while the stealing team actively holds the ball continuously for 1s
					if (roundTracker.pendingSteal) {
						if (curTickSide !== roundTracker.pendingSteal.thiefSide) {
							roundTracker.pendingSteal = null;
						} else {
							roundTracker.pendingSteal.ticksRemaining--;
							if (roundTracker.pendingSteal.ticksRemaining <= 0) {
								const ps = roundTracker.pendingSteal;
								matchStats[ps.thiefSide].steals++;
								ensurePlayerStats(ps.thiefPid).steals++;
								matchStats[ps.victimSide].turnovers++;
								ensurePlayerStats(ps.victimPid).turnovers++;
								roundTracker.pendingSteal = null;
							}
						}
					}

					// Rim hit detection: bellsoc (256) or metal (8) near hoop height (y < 112), only when ball is free in flight
					// Only count as a reboundable rim hit when it hits the opponent's rim (not the shooter's own rim).
					// Do NOT clear the assist chain here — a shot that bounces off the rim/backboard and still goes in
					// must still award the assist; any subsequent catch after a rim hit resets the chain via anyRimHit.
					if (!isBallHeld && ((soundBitsThisTick & 256) || ((soundBitsThisTick & 8) && by < 112))) {
						roundTracker.anyRimHit = true;
						const rimSide = bx < 145 ? "left" : "right";
						const shooterSide = roundTracker.lastContactSide || roundTracker.releaseSide;
						if (shooterSide && shooterSide !== rimSide) {
							roundTracker.rimHitActive = true;
						}
					}

					// Reset ownGoalCandidate on any non-allowed collision while the ball is free:
					// only own rim (bellsoc/metal at y < 112) and own backboard (bup at y < 115 near own hoop) keep it armed.
					if (!isBallHeld && roundTracker.ownGoalCandidate) {
						const ogSide = roundTracker.ownGoalCandidate.side;
						if ((soundBitsThisTick & 256) || (soundBitsThisTick & 8)) {
							const rimSide = bx < 145 ? "left" : "right";
							if (!(by < 112 && rimSide === ogSide)) {
								roundTracker.ownGoalCandidate = null;
							}
						}
						if (roundTracker.ownGoalCandidate && (soundBitsThisTick & 16)) {
							const onOwnBackboard = by < 115 && (ogSide === "left" ? bx < 75 : bx > 215);
							if (!onOwnBackboard) {
								roundTracker.ownGoalCandidate = null;
							}
						}
					}

					if (isBallHeld) {
						const newSide = whoToSide(who);
						const newPid = whoToPlayerId(who);
						if (who !== roundTracker.curWho) {
							const prevWho = roundTracker.curWho;
							const prevHeldSide = prevWho >= 0 ? whoToSide(prevWho) : null;
							const prevHeldPid = prevWho >= 0 ? whoToPlayerId(prevWho) : null;
							const rippedFromHands = Boolean(prevHeldSide && prevHeldSide !== newSide && !roundTracker.ballHitGround);
							const wasFree = prevWho === -1 && roundTracker.ballFreeTicks >= 2;
							const blockerPartIdx = who === 0 ? 0 : (who === 2 ? 1 : (who === 3 ? 2 : 3));
							const blockerBody = cachedRefs.parts[blockerPartIdx];
							const isAirborne = !roundTracker.ballHitGround && (by < 138 || (isInstAlive(blockerBody) && blockerBody.y < 122));

							let wasRimRebound = false;
							let wasCatchBlock = false;
							if (roundTracker.rimHitActive) {
								wasRimRebound = true;
								matchStats[newSide].rebounds++;
								ensurePlayerStats(newPid).rebounds++;
								roundTracker.rimHitActive = false;
								roundTracker.flightBlock = null;
								roundTracker.lastEstablishedWho = who;
								roundTracker.lastEstablishedSide = newSide;
								roundTracker.lastEstablishedPlayerId = newPid;
							} else if (
								!roundTracker.shotBlockedThisFlight &&
								roundTracker.lastEstablishedSide &&
								roundTracker.lastEstablishedSide !== newSide &&
								wasFree &&
								isAirborne
							) {
								wasCatchBlock = true;
								roundTracker.shotBlockedThisFlight = true;
								roundTracker.flightBlock = { side: newSide, pid: newPid };
								matchStats[newSide].blocks++;
								ensurePlayerStats(newPid).blocks++;
								roundTracker.lastEstablishedWho = who;
								roundTracker.lastEstablishedSide = newSide;
								roundTracker.lastEstablishedPlayerId = newPid;
							} else if (rippedFromHands) {
								roundTracker.flightBlock = null;
								roundTracker.pendingSteal = {
									thiefPid: newPid,
									thiefSide: newSide,
									victimPid: prevHeldPid || prevHeldSide,
									victimSide: prevHeldSide,
									ticksRemaining: 60
								};
								roundTracker.lastEstablishedWho = who;
								roundTracker.lastEstablishedSide = newSide;
								roundTracker.lastEstablishedPlayerId = newPid;
							} else {
								roundTracker.flightBlock = null;
							}

							if (roundTracker.possSide !== newSide || wasRimRebound || roundTracker.anyRimHit || who === roundTracker.possPrevWho) {
								roundTracker.possSide = newSide;
								roundTracker.possWhos = new Set([who]);
								roundTracker.possPrevWho = who;
								roundTracker.possPrevPid = newPid;
								roundTracker.possLastOtherPid = null;
							} else {
								const prevPasserWho = roundTracker.possPrevWho;
								roundTracker.possLastOtherPid = roundTracker.possPrevPid;
								roundTracker.possPrevWho = who;
								roundTracker.possPrevPid = newPid;
								roundTracker.possWhos = new Set([prevPasserWho, who]);
							}

							roundTracker.anyRimHit = false;
							roundTracker.shotBlockedThisFlight = false;
							if (!wasCatchBlock) {
								roundTracker.flightBlock = null;
							}
							roundTracker.ballFreeTicks = 0;
							roundTracker.ballHitGround = false;
							roundTracker.curWho = who;
							roundTracker.curHeldTicks = 1;
							roundTracker.releaseX = bx;
							roundTracker.releaseSide = newSide;
							roundTracker.releasePlayerId = newPid;
							roundTracker.lastContactSide = newSide;
							roundTracker.lastContactPlayerId = newPid;
							roundTracker.lastContactX = bx;
							roundTracker.lastContactWasDeflection = false;
							roundTracker.ownGoalCandidate = { side: newSide, pid: newPid };
						} else {
							roundTracker.ballFreeTicks = 0;
							roundTracker.ballHitGround = false;
							roundTracker.curHeldTicks++;
							roundTracker.releaseX = bx;
							roundTracker.releaseSide = newSide;
							roundTracker.releasePlayerId = newPid;
							roundTracker.lastContactSide = newSide;
							roundTracker.lastContactPlayerId = newPid;
							roundTracker.lastContactX = bx;
							roundTracker.lastContactWasDeflection = false;
							roundTracker.ownGoalCandidate = { side: newSide, pid: newPid };
							if (roundTracker.curHeldTicks >= 8) {
								roundTracker.flightBlock = null;
								roundTracker.lastEstablishedWho = who;
								roundTracker.lastEstablishedSide = newSide;
								roundTracker.lastEstablishedPlayerId = newPid;
							}
						}
					} else {
						if (roundTracker.curWho >= 0) {
							roundTracker.lastReleaseWho = roundTracker.curWho;
							if (roundTracker.curHeldTicks >= 3) {
								roundTracker.lastEstablishedWho = roundTracker.curWho;
								roundTracker.lastEstablishedSide = whoToSide(roundTracker.curWho);
								roundTracker.lastEstablishedPlayerId = whoToPlayerId(roundTracker.curWho);
							}
							roundTracker.curWho = -1;
							roundTracker.curHeldTicks = 0;
						}
						roundTracker.ballFreeTicks++;
						if (by >= 145 || ((soundBitsThisTick & 16) && by >= 135)) {
							roundTracker.ballHitGround = true;
							roundTracker.ownGoalCandidate = null;
							clearAssistChain();
						}
						if (roundTracker.hasPrevBallVel && roundTracker.ballFreeTicks >= 2) {
							const dvAll = Math.hypot(bvx - roundTracker.prevBallVx, bvy - roundTracker.prevBallVy);
							if (dvAll >= 16) {
								const allWhos = [0, 2, 3, 4];
								let bestContactDistSq = 24 * 24;
								let bestContactWho = -1;
								for (let ci = 0; ci < 4; ci++) {
									for (const pIdx of [ci, 4 + ci]) {
										let inst = cachedRefs.parts[pIdx];
										if (!isInstAlive(inst)) {
											inst = publicRuntime.objects?.[PART_NAMES[pIdx]]?.getFirstInstance?.() || null;
											cachedRefs.parts[pIdx] = inst;
										}
										if (isInstAlive(inst)) {
											const dx = inst.x - bx;
											const dy = inst.y - by;
											const distSq = dx * dx + dy * dy;
											if (distSq <= bestContactDistSq) {
												bestContactDistSq = distSq;
												bestContactWho = allWhos[ci];
											}
										}
									}
								}
								if (
									bestContactWho !== -1 &&
									!(roundTracker.ballFreeTicks <= 4 && bestContactWho === roundTracker.lastReleaseWho)
								) {
									const contactSide = whoToSide(bestContactWho);
									roundTracker.lastContactSide = contactSide;
									roundTracker.lastContactPlayerId = whoToPlayerId(bestContactWho);
									roundTracker.lastContactX = bx;
									roundTracker.lastContactWasDeflection = true;
									if (roundTracker.ownGoalCandidate && contactSide !== roundTracker.ownGoalCandidate.side) {
										roundTracker.ownGoalCandidate = null;
									}
									if (roundTracker.possSide && contactSide !== roundTracker.possSide) {
										clearAssistChain();
									}
								}
							}
						}
						if (
							!roundTracker.shotBlockedThisFlight &&
							!roundTracker.rimHitActive &&
							!roundTracker.ballHitGround &&
							roundTracker.ballFreeTicks >= 2 &&
							roundTracker.lastEstablishedSide &&
							by < 142 &&
							roundTracker.hasPrevBallVel
						) {
							const dv = Math.hypot(bvx - roundTracker.prevBallVx, bvy - roundTracker.prevBallVy);
							if (dv >= 22) {
								const defSide = roundTracker.lastEstablishedSide === "left" ? "right" : "left";
								const defIndices = defSide === "right" ? [0, 1] : [2, 3];
								const defWhos = defSide === "right" ? [0, 2] : [3, 4];
								let bestDistSq = 22 * 22;
								let bestWho = -1;
								for (let di = 0; di < 2; di++) {
									const bIdx = defIndices[di];
									const hIdx = 4 + bIdx;
									for (const pIdx of [bIdx, hIdx]) {
										let inst = cachedRefs.parts[pIdx];
										if (!isInstAlive(inst)) {
											inst = publicRuntime.objects?.[PART_NAMES[pIdx]]?.getFirstInstance?.() || null;
											cachedRefs.parts[pIdx] = inst;
										}
										if (isInstAlive(inst)) {
											const dx = inst.x - bx;
											const dy = inst.y - by;
											const distSq = dx * dx + dy * dy;
											if (distSq <= bestDistSq) {
												bestDistSq = distSq;
												bestWho = defWhos[di];
											}
										}
									}
								}
								if (bestWho !== -1) {
									const defPid = whoToPlayerId(bestWho);
									roundTracker.shotBlockedThisFlight = true;
									roundTracker.flightBlock = { side: defSide, pid: defPid };
									roundTracker.ownGoalCandidate = null;
									matchStats[defSide].blocks++;
									ensurePlayerStats(defPid).blocks++;
									clearAssistChain();
								}
							}
						}
					}
					roundTracker.prevBallVx = bvx;
					roundTracker.prevBallVy = bvy;
					roundTracker.hasPrevBallVel = true;
				} else {
					prevCtrl.rightFront = ctrl.rightFront;
					prevCtrl.rightBack = ctrl.rightBack;
					prevCtrl.leftFront = ctrl.leftFront;
					prevCtrl.leftBack = ctrl.leftBack;
				}

				// Out-of-bounds: clear any pending steal, and count a TO if a player directly shot the ball out of bounds
				if ((soundBitsThisTick & 64) && !roundTracker.oobRecorded && !roundTracker.goalRecorded) {
					roundTracker.oobRecorded = true;
					roundTracker.pendingSteal = null;
					roundTracker.ownGoalCandidate = null;
					if (
						roundTracker.releaseSide &&
						roundTracker.releasePlayerId &&
						!roundTracker.shotBlockedThisFlight &&
						!roundTracker.rimHitActive &&
						!roundTracker.lastContactWasDeflection &&
						roundTracker.lastContactSide === roundTracker.releaseSide &&
						roundTracker.lastContactPlayerId === roundTracker.releasePlayerId
					) {
						matchStats[roundTracker.releaseSide].turnovers++;
						ensurePlayerStats(roundTracker.releasePlayerId).turnovers++;
					}
				}

				// Goal stat tracking (p1Score = right side, p2Score = left side)
				const p1Now = (gv.p1Score | 0) || 0;
				const p2Now = (gv.p2Score | 0) || 0;
				if (!roundTracker.goalRecorded && gv.goal >= 1 && (p1Now > roundTracker.prevP1Score || p2Now > roundTracker.prevP2Score)) {
					roundTracker.goalRecorded = true;
					const scoringSide = p1Now > roundTracker.prevP1Score ? "right" : "left";
					roundTracker.prevP1Score = p1Now;
					roundTracker.prevP2Score = p2Now;
					roundTracker.pendingSteal = null;

					const ball = getActiveBall();
					const concedingSide = scoringSide === "left" ? "right" : "left";
					// Cancel any failed block on the conceding side if the ball still went in
					if (roundTracker.flightBlock && roundTracker.flightBlock.side === concedingSide) {
						matchStats[roundTracker.flightBlock.side].blocks = Math.max(0, matchStats[roundTracker.flightBlock.side].blocks - 1);
						const bp = ensurePlayerStats(roundTracker.flightBlock.pid);
						bp.blocks = Math.max(0, bp.blocks - 1);
						roundTracker.flightBlock = null;
					}
					if (roundTracker.ownGoalCandidate && roundTracker.ownGoalCandidate.side === concedingSide && roundTracker.ownGoalCandidate.pid) {
						matchStats[concedingSide].ownGoals++;
						ensurePlayerStats(roundTracker.ownGoalCandidate.pid).ownGoals++;
					} else {
						const isDeflectionGoal = Boolean(
							roundTracker.lastContactWasDeflection &&
							roundTracker.lastContactSide === scoringSide &&
							roundTracker.lastContactPlayerId
						);
						const shotX = isDeflectionGoal
							? (Number.isFinite(roundTracker.lastContactX) ? roundTracker.lastContactX : (ball ? ball.x : 145))
							: (roundTracker.releaseSide === scoringSide && Number.isFinite(roundTracker.releaseX)
								? roundTracker.releaseX
								: (ball ? ball.x : 145));
						const isLong = scoringSide === "left" ? shotX < 145 : shotX > 145;
						if (isLong) matchStats[scoringSide].longGoals++;
						else matchStats[scoringSide].shortGoals++;

						const scorerPid = isDeflectionGoal
							? roundTracker.lastContactPlayerId
							: (
								(roundTracker.releaseSide === scoringSide && roundTracker.releasePlayerId) ||
								(roundTracker.lastEstablishedSide === scoringSide && roundTracker.lastEstablishedPlayerId) ||
								whoToPlayerId(scoringSide === "right" ? 0 : 3)
							);
						ensurePlayerStats(scorerPid)[isLong ? "longGoals" : "shortGoals"]++;

						if (!isDeflectionGoal && roundTracker.possSide === scoringSide && roundTracker.possWhos && roundTracker.possWhos.size >= 2) {
							matchStats[scoringSide].assists++;
							if (roundTracker.possLastOtherPid) {
								ensurePlayerStats(roundTracker.possLastOtherPid).assists++;
							}
						}
					}
					roundTracker.flightBlock = null;
					roundTracker.ownGoalCandidate = null;
				}

				return true;
			} finally {
				ticking = false;
			}
		},

		getMatchStats() {
			const players = {};
			for (const [k, v] of playerStatsById.entries()) {
				players[k] = { ...v };
			}
			return {
				left: { ...matchStats.left },
				right: { ...matchStats.right },
				players
			};
		},

		getRoundTicksElapsed() {
			return roundTicksElapsed;
		},

		getScores() {
			const gv = publicRuntime?.globalVars;
			return {
				p1Score: (gv?.p1Score | 0) || 0,
				p2Score: (gv?.p2Score | 0) || 0,
				goal: (gv?.goal | 0) || 0
			};
		},

		readState(roundId, tick, nowMs) {
			const gv = publicRuntime.globalVars;
			const objs = publicRuntime.objects;
			for (let i = 0; i < 12; i++) {
				let inst = cachedRefs.parts[i];
				if (!isInstAlive(inst)) {
					inst = objs[PART_NAMES[i]]?.getFirstInstance() || null;
					cachedRefs.parts[i] = inst;
				}
				const t = txTransforms[i];
				if (inst) {
					t.x = inst.x;
					t.y = inst.y;
					t.a = inst.angle;
				}
			}

			let ball = cachedRefs.ball;
			if (!isInstAlive(ball)) {
				ball = objs.balls?.getFirstInstance() || null;
				cachedRefs.ball = ball;
			}
			const zMode = ballZMode & 7;
			let flags =
				(gv.P1Control ? 1 : 0) |
				(gv.P2Control ? 2 : 0) |
				(gv.goal ? 4 : 0) |
				(zMode << 4);

			if (ball) {
				flags |= 128;
				if (ball.instVars?.hold) flags |= 8;
				txBall.x = ball.x;
				txBall.y = ball.y;
				txBall.a = ball.angle;
				const vel = ball.behaviors?.Physics?.getVelocity?.() || [0, 0];
				txBall.vx = vel[0] || 0;
				txBall.vy = vel[1] || 0;
			}

			txState.roundId = roundId & 0xff;
			txState.tick = tick & 0xffff;
			txState.flags = flags;
			txState.p1Score = gv.p1Score | 0;
			txState.p2Score = gv.p2Score | 0;
			txState.timeScale = publicRuntime.timeScale;
			txState.soundBits = soundBitsThisTick;
			txState.serverTimeMs = Math.floor(nowMs) & 0xffff;

			if (publicRuntime.layout) {
				const [sx, sy] = publicRuntime.layout.getScrollPosition();
				txState.scrollX = sx;
				txState.scrollY = sy;
				txState.layoutScale = publicRuntime.layout.scale;
			}

			if (!isInstAlive(cachedRefs.leftRim) || !isInstAlive(cachedRefs.rightRim)) {
				const rims = objs.potaSprite?.getAllInstances() || [];
				for (let i = 0; i < rims.length; i++) {
					const r = rims[i];
					if (r.instVars?.which === 0) cachedRefs.leftRim = r;
					else if (r.instVars?.which === 1) cachedRefs.rightRim = r;
				}
			}
			if (isInstAlive(cachedRefs.leftRim)) txState.leftRimA = cachedRefs.leftRim.angle;
			if (isInstAlive(cachedRefs.rightRim)) txState.rightRimA = cachedRefs.rightRim.angle;

			if (!isInstAlive(cachedRefs.leftNet) || !isInstAlive(cachedRefs.rightNet)) {
				const nets = objs.potaFile?.getAllInstances() || [];
				for (let i = 0; i < nets.length; i++) {
					const n = nets[i];
					if (n.instVars?.which === 0) cachedRefs.leftNet = n;
					else if (n.instVars?.which === 1) cachedRefs.rightNet = n;
				}
			}
			if (isInstAlive(cachedRefs.leftNet)) {
				txState.leftNetA = cachedRefs.leftNet.angle;
				txState.leftNetW = cachedRefs.leftNet.width;
				txState.leftNetH = cachedRefs.leftNet.height;
			}
			if (isInstAlive(cachedRefs.rightNet)) {
				txState.rightNetA = cachedRefs.rightNet.angle;
				txState.rightNetW = cachedRefs.rightNet.width;
				txState.rightNetH = cachedRefs.rightNet.height;
			}

			return txState;
		},

		destroy() {
			if (destroyed) return;
			destroyed = true;
			activeCallbacks = {};
			invalidateCachedRefs();
			for (const id of timers) clearTimeout(id);
			for (const id of intervals) clearInterval(id);
			timers.clear();
			intervals.clear();
			try {
				rt.Release();
			} catch (_) {}
			port.onmessage = null;
			sandbox.__BROnline = null;
			sandbox.self = null;
			sandbox.window = null;
			sandbox.globalThis = null;
			publicRuntime = null;
			internalRuntime = null;
		}
	};
}

const idlePool = [];
const inUseSet = new Set();
const MAX_POOL_SIZE = Math.max(1, parseInt(process.env.MAX_HEADLESS_POOL || process.env.MAX_ACTIVE_MATCHES || "4", 10));

async function acquireHeadlessGame(rootDir, callbacks = {}) {
	while (idlePool.length > 0) {
		const pooled = idlePool.pop();
		if (pooled && !pooled.isDestroyed()) {
			pooled.setCallbacks(callbacks);
			pooled.setInputs(false, false);
			pooled.setPaused(false);
			inUseSet.add(pooled);
			return pooled;
		}
	}
	const created = await createHeadlessGame(rootDir, callbacks);
	inUseSet.add(created);
	return created;
}

function releaseHeadlessGame(game) {
	if (!game) return;
	inUseSet.delete(game);
	if (game.isDestroyed()) return;
	if (idlePool.length < MAX_POOL_SIZE) {
		game.parkForPool();
		idlePool.push(game);
	} else {
		game.destroy();
	}
}

function getHeadlessPoolStats() {
	for (const g of inUseSet) {
		if (!g || g.isDestroyed()) inUseSet.delete(g);
	}
	return {
		total: idlePool.length + inUseSet.size,
		idle: idlePool.length,
		inUse: inUseSet.size,
		max: MAX_POOL_SIZE
	};
}

function destroyHeadlessPool() {
	while (idlePool.length > 0) {
		const g = idlePool.pop();
		try { g?.destroy(); } catch (_) {}
	}
	for (const g of inUseSet) {
		try { g?.destroy(); } catch (_) {}
	}
	inUseSet.clear();
}

module.exports = {
	createHeadlessGame,
	acquireHeadlessGame,
	releaseHeadlessGame,
	getHeadlessPoolStats,
	destroyHeadlessPool
};
