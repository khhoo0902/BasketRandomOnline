export const MSG_INPUT = 1;
export const MSG_STATE = 2;
export const MSG_PING = 3;
export const MSG_PONG = 4;

export const STATE_PACKET_BYTES = 116;
export const INPUT_PACKET_BYTES = 8;

const DEFAULT_PROD_WS_URL = "wss://34-92-75-246.sslip.io/ws";

export function resolveServerWsUrl() {
	try {
		const params = new URLSearchParams(window.location.search);
		const override = params.get("server");
		if (override && (override.startsWith("ws://") || override.startsWith("wss://"))) {
			return override;
		}
	} catch (_) {}

	const host = window.location.hostname || "";
	if (host.endsWith(".github.io")) {
		return DEFAULT_PROD_WS_URL;
	}
	const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
	return `${proto}//${window.location.host}/ws`;
}

export function normalizeRad(a) {
	a = a % (Math.PI * 2);
	if (a > Math.PI) a -= Math.PI * 2;
	else if (a < -Math.PI) a += Math.PI * 2;
	return a;
}

export class OnlinePeer {
	constructor() {
		this.ws = null;
		this.role = null; // "host" | "guest"
		this.pin = "";
		this.transportMode = "server";
		this.connected = false;
		this.paired = false;
		this.closed = false;
		this.pingTimer = null;
		this.connectTimeoutTimer = null;
		this.rttMs = 0;

		this.inputBuf = new ArrayBuffer(INPUT_PACKET_BYTES);
		this.inputView = new DataView(this.inputBuf);
		this.pingBuf = new ArrayBuffer(6);
		this.pingView = new DataView(this.pingBuf);

		this.onStatus = null;
		this.onPinAssigned = null;
		this.onConnected = null;
		this.onDisconnected = null;
		this.onError = null;
		this.onFastMessage = null;
		this.onReliableMessage = null;
		this.onRtt = null;
	}

	_emitStatus(msg) {
		this.onStatus?.(msg);
	}

	hostRoom(playerName = "") {
		this._connect("host", "", playerName);
		return "";
	}

	joinRoom(pin, playerName = "") {
		this._connect("guest", String(pin).trim(), playerName);
	}

	_connect(role, pin, playerName) {
		this.close();
		this.closed = false;
		this.role = role;
		this.pin = pin;
		this.paired = false;
		this.transportMode = "server";

		const wsUrl = resolveServerWsUrl();
		this._emitStatus(role === "host" ? "Connecting to game server..." : `Joining lobby ${pin}...`);

		let ws;
		try {
			ws = new WebSocket(wsUrl);
		} catch (err) {
			this.onError?.("Failed to connect to game server: " + err.message);
			this.close();
			return;
		}

		this.ws = ws;
		ws.binaryType = "arraybuffer";

		this.connectTimeoutTimer = setTimeout(() => {
			if (!this.connected && !this.closed) {
				this.onError?.("Could not reach game server. Please check your connection and try again.");
				this.close();
			}
		}, 12000);

		ws.onopen = () => {
			if (this.closed || this.ws !== ws) return;
			this.connected = true;
			if (this.connectTimeoutTimer) {
				clearTimeout(this.connectTimeoutTimer);
				this.connectTimeoutTimer = null;
			}
			if (this.pingTimer) clearInterval(this.pingTimer);
			this.pingTimer = setInterval(() => this.sendPing(), 1000);

			if (role === "host") {
				this._sendJson({ type: "create-room", name: playerName });
			} else {
				this._sendJson({ type: "join-room", pin, name: playerName });
			}
		};

		ws.onmessage = (evt) => {
			if (this.closed || this.ws !== ws) return;
			if (evt.data instanceof ArrayBuffer) {
				this._handleBinaryPacket(evt.data);
				return;
			}
			if (typeof evt.data !== "string") return;
			let msg = null;
			try {
				msg = JSON.parse(evt.data);
			} catch (_) {
				return;
			}
			if (!msg || !msg.type) return;

			if (msg.type === "error") {
				const errText = msg.message || "Server error.";
				this.close();
				this.onError?.(errText);
				return;
			}

			if (msg.type === "room-created") {
				this.pin = String(msg.pin || "");
				this._emitStatus("Waiting for opponent to enter PIN...");
				this.onPinAssigned?.(this.pin);
				this.sendPing();
				return;
			}

			if (msg.type === "room-state" && !this.paired && msg.remoteJoined) {
				this.paired = true;
				this.sendPing();
				this.onConnected?.();
			}

			this.onReliableMessage?.(msg);
		};

		ws.onclose = () => {
			if (this.closed || this.ws !== ws) return;
			const wasConnected = this.connected;
			this.close();
			if (wasConnected) {
				this.onDisconnected?.("Disconnected from game server.");
			} else {
				this.onError?.("Could not connect to game server.");
			}
		};

		ws.onerror = () => {
			// handled by onclose cleanly
		};
	}

	_handleBinaryPacket(data) {
		if (!(data instanceof ArrayBuffer) || data.byteLength < 1) return;
		const dv = new DataView(data);
		const msgType = dv.getUint8(0);
		if (msgType === MSG_PONG && data.byteLength >= 6) {
			const sent = dv.getUint32(2, true);
			const now = Math.floor(performance.now()) >>> 0;
			const sample = (now - sent) >>> 0;
			if (sample < 5000) {
				this.rttMs = this.rttMs ? Math.round(this.rttMs * 0.65 + sample * 0.35) : sample;
				this.onRtt?.(this.rttMs);
			}
			return;
		}
		this.onFastMessage?.(msgType, dv);
	}

	_sendFastBuffer(arrayBuffer) {
		if (!this.connected || this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
		try {
			this.ws.send(arrayBuffer);
		} catch (_) {}
	}

	_sendJson(obj) {
		if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
		try {
			this.ws.send(JSON.stringify(obj));
			return true;
		} catch (_) {
			return false;
		}
	}

	sendPing() {
		if (!this.connected || this.closed) return;
		this.pingView.setUint8(0, MSG_PING);
		this.pingView.setUint8(1, 0);
		this.pingView.setUint32(2, Math.floor(performance.now()) >>> 0, true);
		this._sendFastBuffer(this.pingBuf);
	}

	sendInput(slot, seq, pressed, historyBits, clientTimeMs) {
		if (!this.connected || this.closed) return;
		const dv = this.inputView;
		dv.setUint8(0, MSG_INPUT);
		dv.setUint8(1, slot & 0xff);
		dv.setUint16(2, seq & 0xffff, true);
		dv.setUint8(4, pressed ? 1 : 0);
		dv.setUint8(5, historyBits & 0xff);
		dv.setUint16(6, clientTimeMs & 0xffff, true);
		this._sendFastBuffer(this.inputBuf);
	}

	sendReliable(type, payload = {}) {
		if (!this.connected || this.closed) return false;
		return this._sendJson({ type, ...payload });
	}

	close() {
		this.closed = true;
		this.connected = false;
		this.paired = false;
		this.rttMs = 0;

		if (this.connectTimeoutTimer) {
			clearTimeout(this.connectTimeoutTimer);
			this.connectTimeoutTimer = null;
		}
		if (this.pingTimer) {
			clearInterval(this.pingTimer);
			this.pingTimer = null;
		}
		if (this.ws) {
			const ws = this.ws;
			this.ws = null;
			ws.onopen = null;
			ws.onmessage = null;
			ws.onclose = null;
			ws.onerror = null;
			try { ws.close(); } catch (_) {}
		}
	}
}

export function decodeStatePacket(dv) {
	const transforms = new Array(12);
	let off = 18;
	for (let i = 0; i < 12; i++) {
		transforms[i] = {
			x: dv.getInt16(off, true) / 16,
			y: dv.getInt16(off + 2, true) / 16,
			a: dv.getInt16(off + 4, true) / 4000
		};
		off += 6;
	}
	const ball = {
		x: dv.getInt16(off, true) / 16,
		y: dv.getInt16(off + 2, true) / 16,
		a: dv.getInt16(off + 4, true) / 4000,
		vx: dv.getInt16(off + 6, true) / 8,
		vy: dv.getInt16(off + 8, true) / 8
	};
	off += 10;
	return {
		roundId: dv.getUint8(1),
		tick: dv.getUint16(2, true),
		flags: dv.getUint8(4),
		p1Score: dv.getUint8(5),
		p2Score: dv.getUint8(6),
		timeScale: dv.getUint8(7) / 100,
		soundBits: dv.getUint16(8, true),
		serverTimeMs: dv.getUint16(10, true),
		scrollX: dv.getInt16(12, true) / 16,
		scrollY: dv.getInt16(14, true) / 16,
		layoutScale: dv.getUint16(16, true) / 1000,
		transforms,
		ball,
		leftRimA: dv.getInt16(off, true) / 4000,
		rightRimA: dv.getInt16(off + 2, true) / 4000,
		leftNetA: dv.getInt16(off + 4, true) / 4000,
		leftNetW: dv.getUint16(off + 6, true) / 16,
		leftNetH: dv.getUint16(off + 8, true) / 16,
		rightNetA: dv.getInt16(off + 10, true) / 4000,
		rightNetW: dv.getUint16(off + 12, true) / 16,
		rightNetH: dv.getUint16(off + 14, true) / 16
	};
}
