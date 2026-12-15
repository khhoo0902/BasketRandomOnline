import { RoomSignaling } from "./signaling.js";

export const MSG_INPUT = 1;
export const MSG_STATE = 2;
export const MSG_PING = 3;
export const MSG_PONG = 4;
export const MSG_GUEST_STATE = 5;

export const STATE_PACKET_BYTES = 128;
export const INPUT_PACKET_BYTES = 8;
export const GUEST_STATE_PACKET_BYTES = 44;

const ICE_SERVERS = [
	{ urls: "stun:stun.l.google.com:19302" },
	{ urls: "stun:stun1.l.google.com:19302" },
	{ urls: "stun:stun.cloudflare.com:3478" },
	{ urls: "stun:openrelay.metered.ca:80" },
	{
		urls: [
			"turn:openrelay.metered.ca:80",
			"turn:openrelay.metered.ca:443",
			"turn:openrelay.metered.ca:443?transport=tcp"
		],
		username: "openrelayproject",
		credential: "openrelayproject"
	}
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
		this.transportMode = "p2p"; // "p2p" | "relay"
		this.pendingIceByPeer = new Map();
		this.remoteDescSet = false;
		this.connected = false;
		this.closed = false;
		this.helloTimer = null;
		this.timeoutTimer = null;
		this.p2pFallbackTimer = null;
		this.relayActivityTimer = null;
		this.relayTrimTimer = null;
		this.pingTimer = null;
		this.signalingCloseTimer = null;
		this.lastRemoteActivityMs = 0;
		this.rttMs = 0;

		this.inputBuf = new ArrayBuffer(INPUT_PACKET_BYTES);
		this.inputView = new DataView(this.inputBuf);
		this.stateBuf = new ArrayBuffer(STATE_PACKET_BYTES);
		this.stateView = new DataView(this.stateBuf);
		this.guestStateBuf = new ArrayBuffer(GUEST_STATE_PACKET_BYTES);
		this.guestStateView = new DataView(this.guestStateBuf);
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

		this.signaling = new RoomSignaling(this.pin, this.selfId, "host");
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

		this.signaling = new RoomSignaling(this.pin, this.selfId, "guest");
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
		if (payload?.target && payload.target !== this.selfId) return;

		if (type === "guest-hello") {
			if (this.remotePeerId && this.remotePeerId !== from) {
				this.signaling?.send("room-full", { target: from });
				return;
			}
			if (this.remotePeerId === from && this.pc) {
				if (!this.remoteDescSet && this.pc.localDescription && this.transportMode === "p2p") {
					this.signaling?.send("offer", {
						target: from,
						sdp: {
							type: this.pc.localDescription.type,
							sdp: this.pc.localDescription.sdp
						}
					});
				}
				return;
			}
			if (this.transportMode === "relay") return;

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
					sdp: {
						type: this.pc.localDescription.type,
						sdp: this.pc.localDescription.sdp
					}
				});
				this._startP2pFallbackTimer();
			} catch (err) {
				this.onError?.("Failed to create WebRTC offer: " + err.message);
			}
			return;
		}

		if (type === "ice" && payload?.candidate) {
			this._queueOrAddIce(from, payload.candidate);
			return;
		}

		if (from !== this.remotePeerId) return;

		if (type === "relay-fallback") {
			this._switchToWssRelay(false, payload?.brokerUrl || null);
			return;
		}

		if (type === "rel" && this.transportMode === "relay") {
			this.lastRemoteActivityMs = Date.now();
			if (payload?.data) {
				this.onReliableMessage?.(payload.data);
			}
			return;
		}

		if (type === "answer" && this.pc && !this.remoteDescSet && this.transportMode === "p2p") {
			try {
				await this.pc.setRemoteDescription(payload.sdp);
				this.remoteDescSet = true;
				await this._flushPendingIce();
			} catch (err) {
				this.onError?.("Failed to set remote answer: " + err.message);
			}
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

		if (type === "ice" && payload?.candidate) {
			if (!this.remotePeerId || from === this.remotePeerId) {
				this._queueOrAddIce(from, payload.candidate);
			}
			return;
		}

		if (type === "relay-fallback") {
			if (!this.remotePeerId) {
				this.remotePeerId = from;
			}
			if (from === this.remotePeerId) {
				this._switchToWssRelay(false, payload?.brokerUrl || null);
			}
			return;
		}

		if (type === "rel" && this.transportMode === "relay" && from === this.remotePeerId) {
			this.lastRemoteActivityMs = Date.now();
			if (payload?.data) {
				this.onReliableMessage?.(payload.data);
			}
			return;
		}

		if (type === "offer") {
			if (this.transportMode === "relay") return;
			if (this.remotePeerId && this.remotePeerId !== from) return;
			this.remotePeerId = from;
			if (this.helloTimer) {
				clearInterval(this.helloTimer);
				this.helloTimer = null;
			}
			if (this.timeoutTimer) {
				clearTimeout(this.timeoutTimer);
				this.timeoutTimer = null;
			}
			this._emitStatus("Host found! Connecting P2P...");
			if (!this.pc) this._createPeerConnection();
			this._startP2pFallbackTimer();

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
					sdp: {
						type: this.pc.localDescription.type,
						sdp: this.pc.localDescription.sdp
					}
				});
			} catch (err) {
				this.onError?.("Failed to answer WebRTC offer: " + err.message);
			}
		}
	}

	_createPeerConnection() {
		this.pc = new RTCPeerConnection({
			iceServers: ICE_SERVERS,
			iceCandidatePoolSize: 2
		});
		this.remoteDescSet = false;

		this.pc.onicecandidate = (evt) => {
			if (evt.candidate && this.remotePeerId && this.signaling && !this.closed && this.transportMode === "p2p") {
				const candObj = evt.candidate.toJSON
					? evt.candidate.toJSON()
					: {
						candidate: evt.candidate.candidate,
						sdpMid: evt.candidate.sdpMid,
						sdpMLineIndex: evt.candidate.sdpMLineIndex
					};
				this.signaling.send("ice", {
					target: this.remotePeerId,
					candidate: candObj
				});
			}
		};

		const handleStateChange = () => {
			if (!this.pc || this.closed || this.transportMode === "relay") return;
			const st = this.pc.connectionState;
			const iceSt = this.pc.iceConnectionState;
			if (!this.connected && (iceSt === "failed" || st === "failed")) {
				this._switchToWssRelay(true);
				return;
			}
			if (st === "disconnected" || st === "failed" || st === "closed") {
				if (this.connected) {
					this.connected = false;
					this.onDisconnected?.("Opponent disconnected (" + st + ")");
				}
			}
		};

		this.pc.onconnectionstatechange = handleStateChange;
		this.pc.oniceconnectionstatechange = handleStateChange;
	}

	_startP2pFallbackTimer() {
		if (this.p2pFallbackTimer) clearTimeout(this.p2pFallbackTimer);
		this.p2pFallbackTimer = setTimeout(() => {
			this.p2pFallbackTimer = null;
			this._switchToWssRelay(true);
		}, 5000);
	}

	_teardownPeerConnection() {
		if (this.fastCh) {
			this.fastCh.onopen = null;
			this.fastCh.onclose = null;
			this.fastCh.onmessage = null;
			try { this.fastCh.close(); } catch (_) {}
			this.fastCh = null;
		}
		if (this.reliableCh) {
			this.reliableCh.onopen = null;
			this.reliableCh.onclose = null;
			this.reliableCh.onmessage = null;
			try { this.reliableCh.close(); } catch (_) {}
			this.reliableCh = null;
		}
		if (this.pc) {
			this.pc.onicecandidate = null;
			this.pc.onconnectionstatechange = null;
			this.pc.oniceconnectionstatechange = null;
			this.pc.ondatachannel = null;
			try { this.pc.close(); } catch (_) {}
			this.pc = null;
		}
	}

	_switchToWssRelay(initiate, preferredBrokerUrl = null) {
		if (this.closed || this.connected || this.transportMode === "relay" || !this.signaling) {
			return;
		}
		if (this.p2pFallbackTimer) { clearTimeout(this.p2pFallbackTimer); this.p2pFallbackTimer = null; }
		if (this.helloTimer) { clearInterval(this.helloTimer); this.helloTimer = null; }
		if (this.timeoutTimer) { clearTimeout(this.timeoutTimer); this.timeoutTimer = null; }

		this.transportMode = "relay";
		this._teardownPeerConnection();

		const brokerUrl = preferredBrokerUrl || this.signaling.getReadyBrokerUrl();
		if (initiate && this.remotePeerId) {
			this.signaling.send("relay-fallback", {
				target: this.remotePeerId,
				brokerUrl
			});
		}

		this.signaling.relayMode = true;
		this.signaling.onBinaryMessage = (buf) => this._handleFastPacket(buf);
		this.signaling.onRelayClosed = () => {
			if (this.connected && this.transportMode === "relay") {
				this.connected = false;
				this.onDisconnected?.("Relay connection closed");
			}
		};
		this.relayTrimTimer = setTimeout(() => {
			this.relayTrimTimer = null;
			if (!this.closed && this.signaling && this.transportMode === "relay") {
				this.signaling.keepSingleRelay(brokerUrl);
			}
		}, 250);

		this.connected = true;
		this.lastRemoteActivityMs = Date.now();
		this._emitStatus("Connected via Relay!");
		this.pingTimer = setInterval(() => this.sendPing(), 1000);
		this.sendPing();
		this.relayActivityTimer = setInterval(() => {
			if (this.connected && this.transportMode === "relay" && Date.now() - this.lastRemoteActivityMs > 8000) {
				this.connected = false;
				this.onDisconnected?.("Opponent disconnected (relay timeout)");
			}
		}, 2000);
		this.onConnected?.();
	}

	async _queueOrAddIce(peerId, candidate) {
		if (!this.pc || !this.remoteDescSet || peerId !== this.remotePeerId) {
			let list = this.pendingIceByPeer.get(peerId);
			if (!list) {
				list = [];
				this.pendingIceByPeer.set(peerId, list);
			}
			list.push(candidate);
			return;
		}
		try {
			await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
		} catch (_) {}
	}

	async _flushPendingIce() {
		if (!this.pc || !this.remoteDescSet || !this.remotePeerId) return;
		const list = this.pendingIceByPeer.get(this.remotePeerId);
		if (!list || !list.length) return;
		this.pendingIceByPeer.delete(this.remotePeerId);
		for (const c of list) {
			try {
				await this.pc.addIceCandidate(new RTCIceCandidate(c));
			} catch (_) {}
		}
	}

	_wireFastChannel(ch) {
		ch.binaryType = "arraybuffer";
		ch.onopen = () => this._checkBothChannelsOpen();
		ch.onclose = () => {
			if (this.connected && this.transportMode === "p2p") {
				this.connected = false;
				this.onDisconnected?.("Fast data channel closed");
			}
		};
		ch.onmessage = (evt) => this._handleFastPacket(evt.data);
	}

	_handleFastPacket(data) {
		if (!(data instanceof ArrayBuffer) || data.byteLength < 1) return;
		this.lastRemoteActivityMs = Date.now();
		const dv = new DataView(data);
		const msgType = dv.getUint8(0);
		if (msgType === MSG_PING && data.byteLength >= 6) {
			this.pingView.setUint8(0, MSG_PONG);
			this.pingView.setUint8(1, 0);
			this.pingView.setUint32(2, dv.getUint32(2, true), true);
			this._sendFastBuffer(this.pingBuf);
			return;
		}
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

	_wireReliableChannel(ch) {
		ch.onopen = () => this._checkBothChannelsOpen();
		ch.onclose = () => {
			if (this.connected && this.transportMode === "p2p") {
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
		if (this.connected || this.closed || this.transportMode !== "p2p") return;
		if (
			this.fastCh && this.fastCh.readyState === "open" &&
			this.reliableCh && this.reliableCh.readyState === "open"
		) {
			this.connected = true;
			if (this.p2pFallbackTimer) {
				clearTimeout(this.p2pFallbackTimer);
				this.p2pFallbackTimer = null;
			}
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
				if (this.signaling && this.transportMode === "p2p") {
					this.signaling.close();
					this.signaling = null;
				}
			}, 1500);
			this.onConnected?.();
		}
	}

	_sendFastBuffer(arrayBuffer) {
		if (!this.connected || this.closed) return;
		if (this.transportMode === "relay") {
			this.signaling?.sendBinary(arrayBuffer);
			return;
		}
		if (this.fastCh && this.fastCh.readyState === "open") {
			try {
				this.fastCh.send(arrayBuffer);
			} catch (_) {}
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

	packAndSendGuestState(gs) {
		if (!this.connected || this.closed) return;
		const dv = this.guestStateView;
		dv.setUint8(0, MSG_GUEST_STATE);
		dv.setUint8(1, gs.roundId & 0xff);
		dv.setUint16(2, gs.seq & 0xffff, true);
		dv.setUint8(4, gs.pressed ? 1 : 0);
		dv.setUint8(5, gs.historyBits & 0xff);
		dv.setUint16(6, gs.clientTimeMs & 0xffff, true);

		let off = 8;
		for (let i = 0; i < 6; i++) {
			const t = gs.transforms[i];
			dv.setInt16(off, clampI16(t.x * 16), true);
			dv.setInt16(off + 2, clampI16(t.y * 16), true);
			dv.setInt16(off + 4, clampI16(normalizeRad(t.a) * 4000), true);
			off += 6;
		}
		this._sendFastBuffer(this.guestStateBuf);
	}

	packAndSendState(state) {
		if (!this.connected || this.closed) return;
		const dv = this.stateView;
		dv.setUint8(0, MSG_STATE);
		dv.setUint8(1, state.roundId & 0xff);
		dv.setUint16(2, state.tick & 0xffff, true);
		dv.setUint8(4, state.flags & 0xff);
		dv.setUint8(5, state.ballMeta & 0xff);
		dv.setUint8(6, state.p1Score & 0xff);
		dv.setUint8(7, state.p2Score & 0xff);
		dv.setUint8(8, clampU8(state.timeScale * 100));
		dv.setUint8(9, state.hostFlags & 0xff);
		dv.setUint16(10, state.soundBits & 0xffff, true);
		dv.setUint16(12, state.hostTimeMs & 0xffff, true);
		dv.setInt16(14, clampI16(state.scrollX * 16), true);
		dv.setInt16(16, clampI16(state.scrollY * 16), true);
		dv.setUint16(18, clampU16(state.layoutScale * 1000), true);

		let off = 20;
		for (let i = 0; i < 4; i++) {
			const b = state.bodies[i];
			dv.setInt16(off, clampI16(b.x * 16), true);
			dv.setInt16(off + 2, clampI16(b.y * 16), true);
			dv.setInt16(off + 4, clampI16(normalizeRad(b.a) * 4000), true);
			dv.setInt16(off + 6, clampI16(b.vx * 8), true);
			dv.setInt16(off + 8, clampI16(b.vy * 8), true);
			dv.setInt16(off + 10, clampI16(b.av * 200), true);
			off += 12;
		}
		for (let i = 0; i < 4; i++) {
			const h = state.heads[i];
			dv.setInt16(off, clampI16(h.x * 16), true);
			dv.setInt16(off + 2, clampI16(h.y * 16), true);
			dv.setInt16(off + 4, clampI16(normalizeRad(h.a) * 4000), true);
			off += 6;
		}
		for (let i = 0; i < 4; i++) {
			dv.setInt16(off, clampI16(normalizeRad(state.armAngles[i]) * 4000), true);
			off += 2;
		}

		dv.setInt16(off, clampI16(state.ball.x * 16), true);
		dv.setInt16(off + 2, clampI16(state.ball.y * 16), true);
		dv.setInt16(off + 4, clampI16(normalizeRad(state.ball.a) * 4000), true);
		dv.setInt16(off + 6, clampI16(state.ball.vx * 8), true);
		dv.setInt16(off + 8, clampI16(state.ball.vy * 8), true);
		dv.setInt16(off + 10, clampI16(state.ball.av * 200), true);
		off += 12;

		dv.setInt16(off, clampI16(normalizeRad(state.leftRimA) * 4000), true);
		dv.setInt16(off + 2, clampI16(normalizeRad(state.rightRimA) * 4000), true);
		dv.setInt16(off + 4, clampI16(normalizeRad(state.leftNetA) * 4000), true);
		dv.setUint16(off + 6, clampU16(state.leftNetW * 16), true);
		dv.setUint16(off + 8, clampU16(state.leftNetH * 16), true);
		dv.setInt16(off + 10, clampI16(normalizeRad(state.rightNetA) * 4000), true);
		dv.setUint16(off + 12, clampU16(state.rightNetW * 16), true);
		dv.setUint16(off + 14, clampU16(state.rightNetH * 16), true);

		this._sendFastBuffer(this.stateBuf);
	}

	sendReliable(type, payload = {}) {
		if (!this.connected || this.closed) return false;
		if (this.transportMode === "relay") {
			if (!this.signaling || !this.remotePeerId) return false;
			this.signaling.send("rel", {
				target: this.remotePeerId,
				data: { type, ...payload }
			});
			return true;
		}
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
		this.transportMode = "p2p";
		this.remotePeerId = null;
		this.remoteDescSet = false;
		this.pendingIceByPeer.clear();
		this.lastRemoteActivityMs = 0;
		this.rttMs = 0;

		if (this.helloTimer) { clearInterval(this.helloTimer); this.helloTimer = null; }
		if (this.timeoutTimer) { clearTimeout(this.timeoutTimer); this.timeoutTimer = null; }
		if (this.p2pFallbackTimer) { clearTimeout(this.p2pFallbackTimer); this.p2pFallbackTimer = null; }
		if (this.relayActivityTimer) { clearInterval(this.relayActivityTimer); this.relayActivityTimer = null; }
		if (this.relayTrimTimer) { clearTimeout(this.relayTrimTimer); this.relayTrimTimer = null; }
		if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
		if (this.signalingCloseTimer) { clearTimeout(this.signalingCloseTimer); this.signalingCloseTimer = null; }

		this._teardownPeerConnection();
		if (this.signaling) { this.signaling.close(); this.signaling = null; }
	}
}

export function decodeGuestStatePacket(dv) {
	const transforms = new Array(6);
	let off = 8;
	for (let i = 0; i < 6; i++) {
		transforms[i] = {
			x: dv.getInt16(off, true) / 16,
			y: dv.getInt16(off + 2, true) / 16,
			a: dv.getInt16(off + 4, true) / 4000
		};
		off += 6;
	}
	return {
		roundId: dv.getUint8(1),
		seq: dv.getUint16(2, true),
		pressed: dv.getUint8(4) !== 0,
		historyBits: dv.getUint8(5),
		clientTimeMs: dv.getUint16(6, true),
		transforms
	};
}

export function decodeStatePacket(dv) {
	const bodies = new Array(4);
	let off = 20;
	for (let i = 0; i < 4; i++) {
		bodies[i] = {
			x: dv.getInt16(off, true) / 16,
			y: dv.getInt16(off + 2, true) / 16,
			a: dv.getInt16(off + 4, true) / 4000,
			vx: dv.getInt16(off + 6, true) / 8,
			vy: dv.getInt16(off + 8, true) / 8,
			av: dv.getInt16(off + 10, true) / 200
		};
		off += 12;
	}
	const heads = new Array(4);
	for (let i = 0; i < 4; i++) {
		heads[i] = {
			x: dv.getInt16(off, true) / 16,
			y: dv.getInt16(off + 2, true) / 16,
			a: dv.getInt16(off + 4, true) / 4000
		};
		off += 6;
	}
	const armAngles = new Array(4);
	for (let i = 0; i < 4; i++) {
		armAngles[i] = dv.getInt16(off, true) / 4000;
		off += 2;
	}
	const ball = {
		x: dv.getInt16(off, true) / 16,
		y: dv.getInt16(off + 2, true) / 16,
		a: dv.getInt16(off + 4, true) / 4000,
		vx: dv.getInt16(off + 6, true) / 8,
		vy: dv.getInt16(off + 8, true) / 8,
		av: dv.getInt16(off + 10, true) / 200
	};
	off += 12;
	return {
		roundId: dv.getUint8(1),
		tick: dv.getUint16(2, true),
		flags: dv.getUint8(4),
		ballMeta: dv.getUint8(5),
		p1Score: dv.getUint8(6),
		p2Score: dv.getUint8(7),
		timeScale: dv.getUint8(8) / 100,
		hostFlags: dv.getUint8(9),
		soundBits: dv.getUint16(10, true),
		hostTimeMs: dv.getUint16(12, true),
		scrollX: dv.getInt16(14, true) / 16,
		scrollY: dv.getInt16(16, true) / 16,
		layoutScale: dv.getUint16(18, true) / 1000,
		bodies,
		heads,
		armAngles,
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
