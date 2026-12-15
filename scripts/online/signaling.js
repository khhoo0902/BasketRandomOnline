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

function buildSubscribePacket(packetId, topic) {
	const pid = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
	const tf = encodeUtf8String(topic);
	const qos = new Uint8Array([0x00]);
	return buildMqttPacket(0x82, [pid, tf, qos]);
}

function buildPublishPacket(topic, payloadStr) {
	const t = encodeUtf8String(topic);
	const p = encoder.encode(payloadStr);
	return buildMqttPacket(0x30, [t, p]);
}

function concatBytes(a, b) {
	if (!a.length) return b;
	const out = new Uint8Array(a.length + b.length);
	out.set(a, 0);
	out.set(b, a.length);
	return out;
}

class MqttSocketTransport {
	constructor(url, topic, clientId, onReady, onPayload, onError) {
		this.url = url;
		this.topic = topic;
		this.clientId = clientId;
		this.onReady = onReady;
		this.onPayload = onPayload;
		this.onError = onError;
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
				// CONNACK
				clearTimeout(connectTimeout);
				if (payload.length >= 2 && payload[1] === 0) {
					this.ws.send(buildSubscribePacket(1, this.topic));
					this.pingTimer = setInterval(() => {
						if (this.ws && this.ws.readyState === WebSocket.OPEN) {
							this.ws.send(new Uint8Array([0xc0, 0x00]));
						}
					}, 25000);
				} else {
					this.onError(new Error("MQTT CONNACK rejected"));
				}
			} else if (type === 9) {
				// SUBACK
				if (!this.ready) {
					this.ready = true;
					this.onReady(this);
				}
			} else if (type === 3) {
				// PUBLISH
				const qos = (header >> 1) & 0x03;
				if (payload.length >= 2) {
					const topicLen = (payload[0] << 8) | payload[1];
					let pOffset = 2 + topicLen;
					if (qos > 0) pOffset += 2;
					if (pOffset <= payload.length) {
						const bodyStr = decoder.decode(payload.subarray(pOffset));
						this.onPayload(bodyStr);
					}
				}
			}
		}
	}

	publish(str) {
		if (!this.ready || this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
			return false;
		}
		this.ws.send(buildPublishPacket(this.topic, str));
		return true;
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
	constructor(pin, selfId) {
		this.pin = String(pin);
		this.selfId = selfId;
		this.topic = `br-online/v1/room/${this.pin}`;
		this.closed = false;
		this.seenIds = new Set();
		this.pendingOut = [];
		this.transports = [];
		this.readyCount = 0;
		this.bc = null;
		this.onMessage = null;
		this.onReady = null;
		this.onStatus = null;

		this._initBroadcastChannel();
		this._initMqtt();
	}

	_initBroadcastChannel() {
		if (typeof BroadcastChannel === "undefined") return;
		try {
			this.bc = new BroadcastChannel(`br-online-pin-${this.pin}`);
			this.bc.onmessage = (evt) => {
				if (evt && typeof evt.data === "string") {
					this._handleIncoming(evt.data);
				}
			};
		} catch (_) {
			this.bc = null;
		}
	}

	_initMqtt() {
		let failedCount = 0;
		for (let i = 0; i < MQTT_BROKERS.length; i++) {
			const url = MQTT_BROKERS[i];
			const clientId = `bro-${this.selfId}-${i}`;
			const t = new MqttSocketTransport(
				url,
				this.topic,
				clientId,
				() => {
					if (this.closed) return;
					this.readyCount++;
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
				(raw) => this._handleIncoming(raw),
				() => {
					failedCount++;
					if (failedCount === MQTT_BROKERS.length && this.readyCount === 0 && !this.closed) {
						if (this.onStatus) {
							this.onStatus("Public relays unreachable (same-browser tabs still work)");
						}
					}
				}
			);
			this.transports.push(t);
		}
	}

	_handleIncoming(raw) {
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
		let sent = false;
		for (const t of this.transports) {
			if (t.publish(raw)) sent = true;
		}
		return sent;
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
