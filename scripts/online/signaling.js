const MQTT_BROKERS = [
	"wss://broker.emqx.io:8084/mqtt",
	"wss://broker.hivemq.com:8884/mqtt",
	"wss://test.mosquitto.org:8081"
];

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function encodeUtf8String(str) {
	const bytes = encoder.encode(str);
	const out = new Uint8Array(2 + bytes.length);
	out[0] = (bytes.length >> 8) & 0xff;
	out[1] = bytes.length & 0xff;
	out.set(bytes, 2);
	return out;
}

function encodeRemainingLength(len) {
	const bytes = [];
	do {
		let digit = len % 128;
		len = Math.floor(len / 128);
		if (len > 0) digit |= 0x80;
		bytes.push(digit);
	} while (len > 0);
	return new Uint8Array(bytes);
}

function buildMqttPacket(headerByte, bodyParts) {
	let totalLen = 0;
	for (const part of bodyParts) totalLen += part.length;
	const remLen = encodeRemainingLength(totalLen);
	const packet = new Uint8Array(1 + remLen.length + totalLen);
	packet[0] = headerByte;
	packet.set(remLen, 1);
	let offset = 1 + remLen.length;
	for (const part of bodyParts) {
		packet.set(part, offset);
		offset += part.length;
	}
	return packet;
}

function buildConnectPacket(clientId) {
	const proto = new Uint8Array([0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0x02, 0x00, 0x3c]);
	const cid = encodeUtf8String(clientId);
	return buildMqttPacket(0x10, [proto, cid]);
}

function buildSubscribePacket(packetId, topics) {
	const parts = [new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff])];
	for (const topic of topics) {
		parts.push(encodeUtf8String(topic));
		parts.push(new Uint8Array([0x00]));
	}
	return buildMqttPacket(0x82, parts);
}

function buildPublishBytesPacket(topic, payloadBytes) {
	const t = encodeUtf8String(topic);
	return buildMqttPacket(0x30, [t, payloadBytes]);
}

function concatBytes(a, b) {
	if (!a.length) return b;
	const out = new Uint8Array(a.length + b.length);
	out.set(a, 0);
	out.set(b, a.length);
	return out;
}

class MqttSocketTransport {
	constructor(url, topics, clientId, onReady, onPacket, onError, onClose = null) {
		this.url = url;
		this.topics = topics;
		this.clientId = clientId;
		this.onReady = onReady;
		this.onPacket = onPacket;
		this.onError = onError;
		this.onClose = onClose;
		this.ws = null;
		this.ready = false;
		this.closed = false;
		this.buf = new Uint8Array(0);
		this.pingTimer = null;
		this.connect();
	}

	connect() {
		if (this.closed) return;
		try {
			this.ws = new WebSocket(this.url, "mqtt");
			this.ws.binaryType = "arraybuffer";
		} catch (err) {
			this.onError(err);
			return;
		}

		const connectTimeout = setTimeout(() => {
			if (!this.ready && !this.closed) {
				try { this.ws.close(); } catch (_) {}
				this.onError(new Error("MQTT timeout: " + this.url));
			}
		}, 5000);

		this.ws.onopen = () => {
			if (this.closed) return;
			this.ws.send(buildConnectPacket(this.clientId));
		};

		this.ws.onmessage = (evt) => {
			if (this.closed) return;
			const chunk = new Uint8Array(evt.data);
			this.buf = concatBytes(this.buf, chunk);
			this._drainPackets(connectTimeout);
		};

		this.ws.onerror = () => {
			clearTimeout(connectTimeout);
			this.ready = false;
			this.onError(new Error("WebSocket error: " + this.url));
		};

		this.ws.onclose = () => {
			clearTimeout(connectTimeout);
			this.ready = false;
			if (this.pingTimer) {
				clearInterval(this.pingTimer);
				this.pingTimer = null;
			}
			if (!this.closed && this.onClose) {
				this.onClose(this);
			}
		};
	}

	_drainPackets(connectTimeout) {
		while (this.buf.length >= 2) {
			const header = this.buf[0];
			const type = header >> 4;
			let multiplier = 1;
			let remLen = 0;
			let pos = 1;
			let encodedByte = 0;
			let incomplete = false;
			do {
				if (pos >= this.buf.length) {
					incomplete = true;
					break;
				}
				encodedByte = this.buf[pos++];
				remLen += (encodedByte & 0x7f) * multiplier;
				multiplier *= 128;
			} while ((encodedByte & 0x80) !== 0);

			if (incomplete || this.buf.length < pos + remLen) break;

			const payload = this.buf.subarray(pos, pos + remLen);
			this.buf = this.buf.subarray(pos + remLen);

			if (type === 2) {
				clearTimeout(connectTimeout);
				if (payload.length >= 2 && payload[1] === 0) {
					this.ws.send(buildSubscribePacket(1, this.topics));
					this.pingTimer = setInterval(() => {
						if (this.ws && this.ws.readyState === WebSocket.OPEN) {
							this.ws.send(new Uint8Array([0xc0, 0x00]));
						}
					}, 25000);
				} else {
					this.onError(new Error("MQTT CONNACK rejected"));
				}
			} else if (type === 9) {
				if (!this.ready) {
					this.ready = true;
					this.onReady(this);
				}
			} else if (type === 3) {
				const qos = (header >> 1) & 0x03;
				if (payload.length >= 2) {
					const topicLen = (payload[0] << 8) | payload[1];
					const topicStr = decoder.decode(payload.subarray(2, 2 + topicLen));
					let pOffset = 2 + topicLen;
					if (qos > 0) pOffset += 2;
					if (pOffset <= payload.length) {
						this.onPacket(topicStr, payload.subarray(pOffset));
					}
				}
			}
		}
	}

	publishBytes(topic, bytes) {
		if (!this.ready || this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
			return false;
		}
		this.ws.send(buildPublishBytesPacket(topic, bytes));
		return true;
	}

	publishString(topic, str) {
		return this.publishBytes(topic, encoder.encode(str));
	}

	close() {
		this.closed = true;
		this.ready = false;
		if (this.pingTimer) {
			clearInterval(this.pingTimer);
			this.pingTimer = null;
		}
		if (this.ws) {
			try { this.ws.close(); } catch (_) {}
			this.ws = null;
		}
	}
}

export class RoomSignaling {
	constructor(pin, selfId, role = "host") {
		this.pin = String(pin);
		this.selfId = selfId;
		this.role = role;
		this.roomTopic = `br-online/v1/room/${this.pin}`;
		this.binRecvTopic = `br-online/v1/bin/${this.pin}/${role === "host" ? "g2h" : "h2g"}`;
		this.binSendTopic = `br-online/v1/bin/${this.pin}/${role === "host" ? "h2g" : "g2h"}`;
		this.closed = false;
		this.seenIds = new Set();
		this.pendingOut = [];
		this.transports = [];
		this.primaryRelay = null;
		this.relayMode = false;
		this.preferredBrokerMatched = true;
		this.readyCount = 0;
		this.bc = null;
		this.onMessage = null;
		this.onBinaryMessage = null;
		this.onReady = null;
		this.onStatus = null;
		this.onRelayClosed = null;

		this._initBroadcastChannel();
		this._initMqtt();
	}

	_initBroadcastChannel() {
		if (typeof BroadcastChannel === "undefined") return;
		try {
			this.bc = new BroadcastChannel(`br-online-pin-${this.pin}`);
			this.bc.onmessage = (evt) => {
				if (!evt || this.closed) return;
				if (typeof evt.data === "string") {
					this._handleIncomingJson(evt.data);
				} else if (evt.data instanceof ArrayBuffer && this.onBinaryMessage) {
					this.onBinaryMessage(evt.data);
				}
			};
		} catch (_) {
			this.bc = null;
		}
	}

	_initMqtt() {
		let failedCount = 0;
		const topics = [this.roomTopic, this.binRecvTopic];
		for (let i = 0; i < MQTT_BROKERS.length; i++) {
			const url = MQTT_BROKERS[i];
			const clientId = `bro-${this.selfId}-${i}`;
			const t = new MqttSocketTransport(
				url,
				topics,
				clientId,
				(readyTransport) => {
					if (this.closed) return;
					this.readyCount++;
					if (!this.primaryRelay) this.primaryRelay = readyTransport;
					if (this.onStatus) {
						this.onStatus(`Relay connected (${this.readyCount}/${MQTT_BROKERS.length})`);
					}
					if (this.readyCount === 1) {
						this._flushPending();
						if (this.onReady) this.onReady();
					} else {
						this._flushPending();
					}
				},
				(topic, bytes) => {
					if (this.closed) return;
					if (topic === this.binRecvTopic) {
						if (this.onBinaryMessage) {
							const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
							this.onBinaryMessage(copy);
						}
					} else if (topic === this.roomTopic) {
						this._handleIncomingJson(decoder.decode(bytes));
					}
				},
				() => {
					failedCount++;
					if (failedCount === MQTT_BROKERS.length && this.readyCount === 0 && !this.closed) {
						if (this.onStatus) {
							this.onStatus("Public relays unreachable (same-browser tabs still work)");
						}
					}
				},
				() => {
					if (this.closed || !this.relayMode) return;
					const anyReady = this.transports.some((tr) => tr.ready);
					if (!anyReady && this.onRelayClosed) {
						this.onRelayClosed();
					}
				}
			);
			this.transports.push(t);
		}
	}

	_handleIncomingJson(raw) {
		if (this.closed) return;
		let msg;
		try {
			msg = JSON.parse(raw);
		} catch (_) {
			return;
		}
		if (!msg || !msg.id || !msg.from || msg.from === this.selfId) return;
		if (this.seenIds.has(msg.id)) return;
		this.seenIds.add(msg.id);
		if (this.seenIds.size > 500) {
			const first = this.seenIds.values().next().value;
			this.seenIds.delete(first);
		}
		if (this.onMessage) this.onMessage(msg);
	}

	_flushPending() {
		if (!this.pendingOut.length) return;
		const queue = this.pendingOut.splice(0, this.pendingOut.length);
		for (const raw of queue) {
			this._sendRawMqtt(raw);
		}
	}

	_sendRawMqtt(raw) {
		if (this.primaryRelay && this.primaryRelay.ready && this.transports.length === 1) {
			return this.primaryRelay.publishString(this.roomTopic, raw);
		}
		let sent = false;
		for (const t of this.transports) {
			if (t.publishString(this.roomTopic, raw)) sent = true;
		}
		return sent;
	}

	getReadyBrokerUrl() {
		if (this.primaryRelay && this.primaryRelay.ready) {
			return this.primaryRelay.url;
		}
		const active = this.transports.find((t) => t.ready);
		return active ? active.url : null;
	}

	keepSingleRelay(preferredUrl = null) {
		this.relayMode = true;
		let active = null;
		if (preferredUrl) {
			active = this.transports.find((t) => t.ready && t.url === preferredUrl) || null;
		}
		if (active) {
			this.preferredBrokerMatched = true;
			this.primaryRelay = active;
			for (const t of this.transports) {
				if (t !== active) t.close();
			}
			this.transports = [active];
			return;
		}
		if (preferredUrl) {
			this.preferredBrokerMatched = false;
			const firstReady = this.transports.find((t) => t.ready) || null;
			if (firstReady) {
				this.primaryRelay = firstReady;
			}
			const keep = [];
			for (const t of this.transports) {
				if (t.ready) keep.push(t);
				else t.close();
			}
			this.transports = keep;
			return;
		}
		const fallback = this.transports.find((t) => t.ready);
		if (!fallback) return;
		this.preferredBrokerMatched = true;
		this.primaryRelay = fallback;
		for (const t of this.transports) {
			if (t !== fallback) t.close();
		}
		this.transports = [fallback];
	}

	sendBinary(arrayBuffer) {
		if (this.closed) return false;
		const bytes = new Uint8Array(arrayBuffer);
		const target = (this.primaryRelay && this.primaryRelay.ready)
			? this.primaryRelay
			: this.transports.find((t) => t.ready);
		if (!target) {
			if (this.bc) {
				try { this.bc.postMessage(arrayBuffer); } catch (_) {}
			}
			return false;
		}
		if (this.relayMode && this.transports.length > 1 && !this.preferredBrokerMatched) {
			let sent = false;
			for (const t of this.transports) {
				if (t.publishBytes(this.binSendTopic, bytes)) sent = true;
			}
			return sent;
		}
		return target.publishBytes(this.binSendTopic, bytes);
	}

	send(type, payload = {}) {
		if (this.closed) return;
		const msg = {
			id: `${this.selfId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
			from: this.selfId,
			type,
			payload
		};
		const raw = JSON.stringify(msg);
		if (this.bc) {
			try { this.bc.postMessage(raw); } catch (_) {}
		}
		if (!this._sendRawMqtt(raw)) {
			if (this.pendingOut.length < 32) {
				this.pendingOut.push(raw);
			}
		}
	}

	close() {
		this.closed = true;
		this.pendingOut.length = 0;
		this.primaryRelay = null;
		if (this.bc) {
			try { this.bc.close(); } catch (_) {}
			this.bc = null;
		}
		for (const t of this.transports) {
			t.close();
		}
		this.transports.length = 0;
	}
}
