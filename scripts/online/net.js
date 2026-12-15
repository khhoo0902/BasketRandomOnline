import { RoomSignaling } from "./signaling.js";

export const MSG_INPUT = 1;
export const MSG_STATE = 2;
export const MSG_PING = 3;
export const MSG_PONG = 4;

export const STATE_PACKET_BYTES = 116;
export const INPUT_PACKET_BYTES = 8;

const ICE_SERVERS = [
	{ urls: "stun:stun.l.google.com:19302" },
	{ urls: "stun:stun1.l.google.com:19302" },
	{ urls: "stun:stun.cloudflare.com:3478" }
];

export function normalizeRad(a) {
	a = a % (Math.PI * 2);
	if (a > Math.PI) a -= Math.PI * 2;
	else if (a < -Math.PI) a += Math.PI * 2;
	return a;
}

function clampI16(v) {
	const r = Math.round(v);
	return r > 32767 ? 32767 : r < -32768 ? -32768 : r;
}

function clampU16(v) {
	const r = Math.round(v);
	return r > 65535 ? 65535 : r < 0 ? 0 : r;
}

function clampU8(v) {
	const r = Math.round(v);
	return r > 255 ? 255 : r < 0 ? 0 : r;
}

export function generatePin() {
	if (typeof crypto !== "undefined" && crypto.getRandomValues) {
		const arr = new Uint32Array(1);
		crypto.getRandomValues(arr);
		return String(100000 + (arr[0] % 900000));
	}
	return String(Math.floor(100000 + Math.random() * 900000));
}

export class OnlinePeer {
	constructor() {
		this.selfId = Math.random().toString(36).slice(2, 10);
		this.role = null; // "host" | "guest"
		this.pin = "";
		this.signaling = null;
		this.pc = null;
		this.fastCh = null;
		this.reliableCh = null;
		this.remotePeerId = null;
		this.pendingIce = [];
		this.remoteDescSet = false;
		this.connected = false;
		this.closed = false;
		this.helloTimer = null;
		this.timeoutTimer = null;
		this.pingTimer = null;
		this.signalingCloseTimer = null;
		this.rttMs = 0;

		this.inputBuf = new ArrayBuffer(INPUT_PACKET_BYTES);
		this.inputView = new DataView(this.inputBuf);
		this.stateBuf = new ArrayBuffer(STATE_PACKET_BYTES);
		this.stateView = new DataView(this.stateBuf);
		this.pingBuf = new ArrayBuffer(6);
		this.pingView = new DataView(this.pingBuf);

		this.onStatus = null;
		this.onConnected = null;
		this.onDisconnected = null;
		this.onError = null;
		this.onFastMessage = null;
		this.onReliableMessage = null;
		this.onRtt = null;
	}

	_emitStatus(msg) {
		if (this.onStatus) this.onStatus(msg);
	}

	hostRoom(customPin = "") {
		this.close();
		this.closed = false;
		this.role = "host";
		this.pin = /^\d{6}$/.test(customPin) ? customPin : generatePin();
		this._emitStatus("Connecting to signaling relay...");

		this.signaling = new RoomSignaling(this.pin, this.selfId);
		this.signaling.onStatus = (s) => {
			if (!this.connected && !this.remotePeerId) this._emitStatus(s);
		};
		this.signaling.onReady = () => {
			if (!this.connected && !this.remotePeerId) {
				this._emitStatus("Waiting for opponent to enter PIN...");
			}
		};
		this.signaling.onMessage = (msg) => this._onHostSignal(msg);
		return this.pin;
	}

	joinRoom(pin) {
		this.close();
		this.closed = false;
		this.role = "guest";
		this.pin = String(pin).trim();
		this._emitStatus("Looking up lobby " + this.pin + "...");

		this.signaling = new RoomSignaling(this.pin, this.selfId);
		this.signaling.onStatus = (s) => {
			if (!this.connected && !this.remotePeerId) this._emitStatus(s);
		};
		this.signaling.onMessage = (msg) => this._onGuestSignal(msg);

		const sendHello = () => {
			if (this.closed || this.remotePeerId || !this.signaling) return;
			this.signaling.send("guest-hello", {});
		};
		sendHello();
		this.helloTimer = setInterval(sendHello, 1000);
		this.timeoutTimer = setTimeout(() => {
			if (!this.connected && !this.closed) {
				if (this.onError) {
					this.onError("Could not find host for PIN " + this.pin + ". Check the code and try again.");
				}
				this.close();
			}
		}, 20000);
	}

	async _onHostSignal(msg) {
		if (this.closed) return;
		const { from, type, payload } = msg;
		if (type === "guest-hello") {
			if (this.remotePeerId && this.remotePeerId !== from) {
				this.signaling?.send("room-full", { target: from });
				return;
			}
			if (this.remotePeerId === from && this.pc) return;

			this.remotePeerId = from;
			this._emitStatus("Opponent found! Establishing direct P2P link...");
			this._createPeerConnection();

			this.fastCh = this.pc.createDataChannel("fast", {
				ordered: false,
				maxRetransmits: 0
			});
			this._wireFastChannel(this.fastCh);

			this.reliableCh = this.pc.createDataChannel("reliable", {
				ordered: true
			});
			this._wireReliableChannel(this.reliableCh);

			try {
				const offer = await this.pc.createOffer();
				await this.pc.setLocalDescription(offer);
				this.signaling?.send("offer", {
					target: from,
					sdp: this.pc.localDescription
				});
			} catch (err) {
				this.onError?.("Failed to create WebRTC offer: " + err.message);
			}
			return;
		}

		if (from !== this.remotePeerId || (payload?.target && payload.target !== this.selfId)) return;

		if (type === "answer" && this.pc && !this.remoteDescSet) {
			try {
				await this.pc.setRemoteDescription(payload.sdp);
				this.remoteDescSet = true;
				await this._flushPendingIce();
			} catch (err) {
				this.onError?.("Failed to set remote answer: " + err.message);
			}
		} else if (type === "ice" && payload.candidate) {
			this._addIceCandidate(payload.candidate);
		}
	}

	async _onGuestSignal(msg) {
		if (this.closed) return;
		const { from, type, payload } = msg;
		if (payload?.target && payload.target !== this.selfId) return;

		if (type === "room-full") {
			this.onError?.("That lobby already has 2 players.");
			this.close();
			return;
		}

		if (type === "offer") {
			if (this.remotePeerId && this.remotePeerId !== from) return;
			this.remotePeerId = from;
			if (this.helloTimer) {
				clearInterval(this.helloTimer);
				this.helloTimer = null;
			}
			this._emitStatus("Host found! Connecting P2P...");
			if (!this.pc) this._createPeerConnection();

			this.pc.ondatachannel = (evt) => {
				const ch = evt.channel;
				if (ch.label === "fast") {
					this.fastCh = ch;
					this._wireFastChannel(ch);
				} else if (ch.label === "reliable") {
					this.reliableCh = ch;
					this._wireReliableChannel(ch);
				}
			};

			try {
				await this.pc.setRemoteDescription(payload.sdp);
				this.remoteDescSet = true;
				await this._flushPendingIce();
				const answer = await this.pc.createAnswer();
				await this.pc.setLocalDescription(answer);
				this.signaling?.send("answer", {
					target: from,
					sdp: this.pc.localDescription
				});
			} catch (err) {
				this.onError?.("Failed to answer WebRTC offer: " + err.message);
			}
		} else if (type === "ice" && from === this.remotePeerId && payload.candidate) {
			this._addIceCandidate(payload.candidate);
		}
	}

	_createPeerConnection() {
		this.pc = new RTCPeerConnection({
			iceServers: ICE_SERVERS,
			iceCandidatePoolSize: 2
		});
		this.pendingIce = [];
		this.remoteDescSet = false;

		this.pc.onicecandidate = (evt) => {
			if (evt.candidate && this.remotePeerId && this.signaling && !this.closed) {
				this.signaling.send("ice", {
					target: this.remotePeerId,
					candidate: evt.candidate
				});
			}
		};

		this.pc.onconnectionstatechange = () => {
			if (!this.pc || this.closed) return;
			const st = this.pc.connectionState;
			if (st === "disconnected" || st === "failed" || st === "closed") {
				if (this.connected) {
					this.connected = false;
					this.onDisconnected?.("Opponent disconnected (" + st + ")");
				}
			}
		};
	}

	async _addIceCandidate(candidate) {
		if (!this.pc) return;
		if (!this.remoteDescSet) {
			this.pendingIce.push(candidate);
			return;
		}
		try {
			await this.pc.addIceCandidate(candidate);
		} catch (_) {}
	}

	async _flushPendingIce() {
		if (!this.pc || !this.remoteDescSet) return;
		const list = this.pendingIce.splice(0, this.pendingIce.length);
		for (const c of list) {
			try {
				await this.pc.addIceCandidate(c);
			} catch (_) {}
		}
	}

	_wireFastChannel(ch) {
		ch.binaryType = "arraybuffer";
		ch.onopen = () => this._checkBothChannelsOpen();
		ch.onclose = () => {
			if (this.connected) {
				this.connected = false;
				this.onDisconnected?.("Fast data channel closed");
			}
		};
		ch.onmessage = (evt) => {
			if (!(evt.data instanceof ArrayBuffer) || evt.data.byteLength < 1) return;
			const dv = new DataView(evt.data);
			const msgType = dv.getUint8(0);
			if (msgType === MSG_PING && evt.data.byteLength >= 6) {
				this.pingView.setUint8(0, MSG_PONG);
				this.pingView.setUint8(1, 0);
				this.pingView.setUint32(2, dv.getUint32(2, true), true);
				if (this.fastCh && this.fastCh.readyState === "open") {
					this.fastCh.send(this.pingBuf);
				}
				return;
			}
			if (msgType === MSG_PONG && evt.data.byteLength >= 6) {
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
		};
	}

	_wireReliableChannel(ch) {
		ch.onopen = () => this._checkBothChannelsOpen();
		ch.onclose = () => {
			if (this.connected) {
				this.connected = false;
				this.onDisconnected?.("Reliable data channel closed");
			}
		};
		ch.onmessage = (evt) => {
			if (typeof evt.data !== "string") return;
			try {
				const msg = JSON.parse(evt.data);
				this.onReliableMessage?.(msg);
			} catch (_) {}
		};
	}

	_checkBothChannelsOpen() {
		if (this.connected || this.closed) return;
		if (
			this.fastCh && this.fastCh.readyState === "open" &&
			this.reliableCh && this.reliableCh.readyState === "open"
		) {
			this.connected = true;
			if (this.helloTimer) {
				clearInterval(this.helloTimer);
				this.helloTimer = null;
			}
			if (this.timeoutTimer) {
				clearTimeout(this.timeoutTimer);
				this.timeoutTimer = null;
			}
			this._emitStatus("Connected!");
			this.pingTimer = setInterval(() => this.sendPing(), 1000);
			this.sendPing();
			this.signalingCloseTimer = setTimeout(() => {
				if (this.signaling) {
					this.signaling.close();
					this.signaling = null;
				}
			}, 1500);
			this.onConnected?.();
		}
	}

	sendPing() {
		if (!this.fastCh || this.fastCh.readyState !== "open") return;
		this.pingView.setUint8(0, MSG_PING);
		this.pingView.setUint8(1, 0);
		this.pingView.setUint32(2, Math.floor(performance.now()) >>> 0, true);
		try {
			this.fastCh.send(this.pingBuf);
		} catch (_) {}
	}

	sendInput(slot, seq, pressed, historyBits, clientTimeMs) {
		if (!this.fastCh || this.fastCh.readyState !== "open") return;
		const dv = this.inputView;
		dv.setUint8(0, MSG_INPUT);
		dv.setUint8(1, slot & 0xff);
		dv.setUint16(2, seq & 0xffff, true);
		dv.setUint8(4, pressed ? 1 : 0);
		dv.setUint8(5, historyBits & 0xff);
		dv.setUint16(6, clientTimeMs & 0xffff, true);
		try {
			this.fastCh.send(this.inputBuf);
		} catch (_) {}
	}

	packAndSendState(state) {
		if (!this.fastCh || this.fastCh.readyState !== "open") return;
		const dv = this.stateView;
		dv.setUint8(0, MSG_STATE);
		dv.setUint8(1, state.roundId & 0xff);
		dv.setUint16(2, state.tick & 0xffff, true);
		dv.setUint8(4, state.flags & 0xff);
		dv.setUint8(5, state.p1Score & 0xff);
		dv.setUint8(6, state.p2Score & 0xff);
		dv.setUint8(7, clampU8(state.timeScale * 100));
		dv.setUint16(8, state.soundBits & 0xffff, true);
		dv.setUint16(10, state.hostTimeMs & 0xffff, true);
		dv.setInt16(12, clampI16(state.scrollX * 16), true);
		dv.setInt16(14, clampI16(state.scrollY * 16), true);
		dv.setUint16(16, clampU16(state.layoutScale * 1000), true);

		let off = 18;
		for (let i = 0; i < 12; i++) {
			const t = state.transforms[i];
			dv.setInt16(off, clampI16(t.x * 16), true);
			dv.setInt16(off + 2, clampI16(t.y * 16), true);
			dv.setInt16(off + 4, clampI16(normalizeRad(t.a) * 4000), true);
			off += 6;
		}
		dv.setInt16(off, clampI16(state.ball.x * 16), true);
		dv.setInt16(off + 2, clampI16(state.ball.y * 16), true);
		dv.setInt16(off + 4, clampI16(normalizeRad(state.ball.a) * 4000), true);
		dv.setInt16(off + 6, clampI16(state.ball.vx * 8), true);
		dv.setInt16(off + 8, clampI16(state.ball.vy * 8), true);
		off += 10;

		dv.setInt16(off, clampI16(normalizeRad(state.leftRimA) * 4000), true);
		dv.setInt16(off + 2, clampI16(normalizeRad(state.rightRimA) * 4000), true);
		dv.setInt16(off + 4, clampI16(normalizeRad(state.leftNetA) * 4000), true);
		dv.setUint16(off + 6, clampU16(state.leftNetW * 16), true);
		dv.setUint16(off + 8, clampU16(state.leftNetH * 16), true);
		dv.setInt16(off + 10, clampI16(normalizeRad(state.rightNetA) * 4000), true);
		dv.setUint16(off + 12, clampU16(state.rightNetW * 16), true);
		dv.setUint16(off + 14, clampU16(state.rightNetH * 16), true);

		try {
			this.fastCh.send(this.stateBuf);
		} catch (_) {}
	}

	sendReliable(type, payload = {}) {
		if (!this.reliableCh || this.reliableCh.readyState !== "open") return false;
		try {
			this.reliableCh.send(JSON.stringify({ type, ...payload }));
			return true;
		} catch (_) {
			return false;
		}
	}

	close() {
		this.closed = true;
		this.connected = false;
		this.remotePeerId = null;
		this.remoteDescSet = false;
		this.pendingIce.length = 0;
		this.rttMs = 0;

		if (this.helloTimer) { clearInterval(this.helloTimer); this.helloTimer = null; }
		if (this.timeoutTimer) { clearTimeout(this.timeoutTimer); this.timeoutTimer = null; }
		if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
		if (this.signalingCloseTimer) { clearTimeout(this.signalingCloseTimer); this.signalingCloseTimer = null; }

		if (this.fastCh) { try { this.fastCh.close(); } catch (_) {} this.fastCh = null; }
		if (this.reliableCh) { try { this.reliableCh.close(); } catch (_) {} this.reliableCh = null; }
		if (this.pc) { try { this.pc.close(); } catch (_) {} this.pc = null; }
		if (this.signaling) { this.signaling.close(); this.signaling = null; }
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
		hostTimeMs: dv.getUint16(10, true),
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
