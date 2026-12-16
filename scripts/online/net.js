export const MSG_INPUT = 1;
export const MSG_STATE = 2;
export const MSG_PING = 3;
export const MSG_PONG = 4;

export const STATE_PACKET_BYTES = 116;
export const INPUT_PACKET_BYTES = 8;

const DEFAULT_PROD_WS_URL = "wss://34-92-75-246.sslip.io/ws";
const DEFAULT_PROD_HTTP_URL = "https://34-92-75-246.sslip.io";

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

export function resolveServerHttpUrl() {
	try {
		const params = new URLSearchParams(window.location.search);
		const override = params.get("server");
		if (override && (override.startsWith("ws://") || override.startsWith("wss://"))) {
			const u = new URL(override);
			const proto = u.protocol === "wss:" ? "https:" : "http:";
			return `${proto}//${u.host}`;
		}
	} catch (_) {}

	const host = window.location.hostname || "";
	if (host.endsWith(".github.io")) {
		return DEFAULT_PROD_HTTP_URL;
	}
	return window.location.origin;
}

export async function apiRequest(apiPath, { method = "GET", body = null, token = "" } = {}) {
	const base = resolveServerHttpUrl();
	const headers = {};
	if (token) headers.Authorization = `Bearer ${token}`;
	if (body !== null && body !== undefined) {
		headers["Content-Type"] = "application/json";
	}
	const res = await fetch(`${base}${apiPath}`, {
		method,
		headers,
		body: body !== null && body !== undefined ? JSON.stringify(body) : undefined,
		cache: "no-store"
	});
	let data = null;
	try {
		data = await res.json();
	} catch (_) {
		data = { ok: false, error: `HTTP ${res.status}` };
	}
	if (!res.ok && data && data.ok !== false) {
		data.ok = false;
	}
	return data;
}

export function normalizeRad(a) {
	a = a % (Math.PI * 2);
	if (a > Math.PI) a -= Math.PI * 2;
	else if (a < -Math.PI) a += Math.PI * 2;
	return a;
}

export function detectDeviceType() {
	const ua = navigator.userAgent || "";
	const coarse = window.matchMedia?.("(pointer: coarse)")?.matches;
	if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (coarse && Math.min(screen.width, screen.height) <= 900)) {
		return "Mobile";
	}
	return "Desktop";
}

export function guessCountryCode() {
	try {
		const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
		const tzMap = {
			"Asia/Hong_Kong": "HK",
			"Asia/Taipei": "TW",
			"Asia/Tokyo": "JP",
			"Asia/Seoul": "KR",
			"Asia/Singapore": "SG",
			"Asia/Shanghai": "CN",
			"Asia/Macau": "MO",
			"Asia/Bangkok": "TH",
			"Asia/Manila": "PH",
			"Asia/Kuala_Lumpur": "MY",
			"Asia/Jakarta": "ID",
			"Asia/Ho_Chi_Minh": "VN",
			"Europe/London": "GB",
			"Europe/Paris": "FR",
			"Europe/Berlin": "DE",
			"Australia/Sydney": "AU",
			"Australia/Melbourne": "AU"
		};
		if (tzMap[tz]) return tzMap[tz];
		if (tz.startsWith("America/")) return "US";
	} catch (_) {}

	const lang = navigator.language || "";
	const m = lang.match(/[-_]([A-Za-z]{2})$/);
	if (m) return m[1].toUpperCase();
	return "";
}

export class OnlinePeer {
	constructor() {
		this.ws = null;
		this.role = null;
		this.pin = "";
		this.connected = false;
		this.closed = false;
		this.pingTimer = null;
		this.reconnectTimer = null;
		this.rttMs = 0;

		this.helloInfo = {
			token: "",
			guestName: "Player",
			device: detectDeviceType(),
			countryCode: guessCountryCode()
		};

		this.inputBuf = new ArrayBuffer(INPUT_PACKET_BYTES);
		this.inputView = new DataView(this.inputBuf);
		this.pingBuf = new ArrayBuffer(8);
		this.pingView = new DataView(this.pingBuf);

		this.onConnectionState = null;
		this.onWelcome = null;
		this.onRoomsList = null;
		this.onRoomCreated = null;
		this.onRoomState = null;
		this.onJoinRequest = null;
		this.onJoinRequestResult = null;
		this.onJoinRequestExpired = null;
		this.onMatchInvite = null;
		this.onKicked = null;
		this.onGuestLeft = null;
		this.onNotice = null;
		this.onLatencySync = null;
		this.onEmote = null;
		this.onProfileUpdate = null;
		this.onFriendsUpdate = null;
		this.onError = null;
		this.onDisconnected = null;
		this.onFastMessage = null;
		this.onReliableMessage = null;
		this.onRtt = null;
	}

	connect(helloPatch = {}) {
		this.helloInfo = { ...this.helloInfo, ...helloPatch };
		if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
			if (this.ws.readyState === WebSocket.OPEN) {
				this.sendHello();
			}
			return;
		}
		this._openSocket();
	}

	_openSocket() {
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}
		this._cleanupSocketOnly();
		this.closed = false;

		const wsUrl = resolveServerWsUrl();
		let ws;
		try {
			ws = new WebSocket(wsUrl);
		} catch (err) {
			this._scheduleReconnect();
			return;
		}

		this.ws = ws;
		ws.binaryType = "arraybuffer";

		ws.onopen = () => {
			if (this.closed || this.ws !== ws) return;
			this.connected = true;
			this.onConnectionState?.(true);
			if (this.pingTimer) clearInterval(this.pingTimer);
			this.pingTimer = setInterval(() => this.sendPing(), 1000);
			this.sendHello();
			this.sendPing();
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
				this.onError?.(msg.message || "Server error.");
				return;
			}
			if (msg.type === "notice") {
				this.onNotice?.(msg.message || "");
				return;
			}
			if (msg.type === "welcome") {
				this.onWelcome?.(msg);
				return;
			}
			if (msg.type === "rooms-list") {
				this.onRoomsList?.(msg.rooms || []);
				return;
			}
			if (msg.type === "room-created") {
				this.role = "host";
				this.pin = String(msg.pin || "");
				this.onRoomCreated?.(msg);
				return;
			}
			if (msg.type === "room-state") {
				this.pin = String(msg.pin || this.pin);
				this.onRoomState?.(msg);
				return;
			}
			if (msg.type === "join-request") {
				this.onJoinRequest?.(msg);
				return;
			}
			if (msg.type === "join-request-result") {
				this.onJoinRequestResult?.(msg);
				return;
			}
			if (msg.type === "join-request-expired") {
				this.onJoinRequestExpired?.(msg);
				return;
			}
			if (msg.type === "match-invite") {
				this.onMatchInvite?.(msg);
				return;
			}
			if (msg.type === "kicked") {
				this.role = null;
				this.pin = "";
				this.onKicked?.(msg.reason || "You were removed from the room.");
				return;
			}
			if (msg.type === "guest-left") {
				this.onGuestLeft?.(msg.reason || "Opponent left the room.");
				return;
			}
			if (msg.type === "latency-sync") {
				this.onLatencySync?.(msg);
				return;
			}
			if (msg.type === "emote") {
				this.onEmote?.(msg);
				return;
			}
			if (msg.type === "profile-update") {
				this.onProfileUpdate?.(msg.user);
				return;
			}
			if (msg.type === "friends-update") {
				this.onFriendsUpdate?.(msg);
				return;
			}

			this.onReliableMessage?.(msg);
		};

		ws.onclose = () => {
			if (this.ws !== ws) return;
			const wasConnected = this.connected;
			this._cleanupSocketOnly();
			this.onConnectionState?.(false);
			if (wasConnected && (this.role || this.pin)) {
				const hadRole = this.role;
				this.role = null;
				this.pin = "";
				this.onDisconnected?.("Connection lost. Reconnecting...");
				void hadRole;
			}
			if (!this.closed) {
				this._scheduleReconnect();
			}
		};

		ws.onerror = () => {};
	}

	_scheduleReconnect() {
		if (this.closed || this.reconnectTimer) return;
		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null;
			if (!this.closed) this._openSocket();
		}, 1800);
	}

	_cleanupSocketOnly() {
		this.connected = false;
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

	sendHello() {
		return this._sendJson({
			type: "hello",
			token: this.helloInfo.token || "",
			guestName: this.helloInfo.guestName || "Player",
			device: this.helloInfo.device || detectDeviceType(),
			countryCode: this.helloInfo.countryCode || guessCountryCode()
		});
	}

	updateAuth(token, guestName) {
		this.helloInfo.token = token || "";
		if (guestName !== undefined) this.helloInfo.guestName = guestName;
		if (this.connected) {
			return this._sendJson({
				type: "auth-update",
				token: this.helloInfo.token,
				guestName: this.helloInfo.guestName
			});
		}
		this.connect();
		return true;
	}

	refreshRooms() {
		return this._sendJson({ type: "list-rooms" });
	}

	hostRoom(playerName = "") {
		this.role = "host";
		this.pin = "";
		if (playerName) this.helloInfo.guestName = playerName;
		return this._sendJson({ type: "create-room", name: playerName });
	}

	joinRoom(pin, playerName = "") {
		this.role = "guest";
		this.pin = String(pin).trim();
		if (playerName) this.helloInfo.guestName = playerName;
		return this._sendJson({ type: "join-room", pin: this.pin, name: playerName });
	}

	spectateRoom(pin, playerName = "") {
		this.role = "spectator";
		this.pin = String(pin).trim();
		if (playerName) this.helloInfo.guestName = playerName;
		return this._sendJson({ type: "spectate-room", pin: this.pin, name: playerName });
	}

	setSeat(seat) {
		return this._sendJson({ type: "set-seat", seat: seat === "spectate" ? "spectate" : "play" });
	}

	requestJoinRoom(pin, playerName = "") {
		this.role = "guest";
		const cleanPin = String(pin).trim();
		if (playerName) this.helloInfo.guestName = playerName;
		return this._sendJson({ type: "request-join", pin: cleanPin, name: playerName });
	}

	cancelJoinRequest(pin) {
		return this._sendJson({ type: "cancel-join-request", pin: String(pin).trim() });
	}

	respondJoinRequest(requestId, accept) {
		return this._sendJson({ type: "respond-join-request", requestId, accept: Boolean(accept) });
	}

	inviteFriend(targetUserId) {
		return this._sendJson({ type: "invite-friend", targetUserId });
	}

	leaveRoom() {
		this.role = null;
		this.pin = "";
		return this._sendJson({ type: "leave-room" });
	}

	kickMember(memberId) {
		return this._sendJson({ type: "kick-member", memberId });
	}

	kickGuest() {
		return this._sendJson({ type: "kick-guest" });
	}

	updateRoomSettings(settings) {
		return this._sendJson({ type: "update-settings", settings });
	}

	sendEmote(emoji) {
		return this._sendJson({ type: "emote", emoji });
	}

	sendPing() {
		if (!this.connected || this.closed) return;
		this.pingView.setUint8(0, MSG_PING);
		this.pingView.setUint8(1, 0);
		this.pingView.setUint32(2, Math.floor(performance.now()) >>> 0, true);
		this.pingView.setUint16(6, Math.min(9999, this.rttMs | 0), true);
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
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}
		this.role = null;
		this.pin = "";
		this._cleanupSocketOnly();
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
