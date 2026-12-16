"use strict";

const MSG_INPUT = 1;
const MSG_STATE = 2;
const MSG_PING = 3;
const MSG_PONG = 4;

const STATE_PACKET_BYTES = 116;
const INPUT_PACKET_BYTES = 8;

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

function normalizeRad(a) {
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

function packStateBuffer(buf, state) {
	buf.writeUInt8(MSG_STATE, 0);
	buf.writeUInt8(state.roundId & 0xff, 1);
	buf.writeUInt16LE(state.tick & 0xffff, 2);
	buf.writeUInt8(state.flags & 0xff, 4);
	buf.writeUInt8(state.p1Score & 0xff, 5);
	buf.writeUInt8(state.p2Score & 0xff, 6);
	buf.writeUInt8(clampU8(state.timeScale * 100), 7);
	buf.writeUInt16LE(state.soundBits & 0xffff, 8);
	buf.writeUInt16LE(state.serverTimeMs & 0xffff, 10);
	buf.writeInt16LE(clampI16(state.scrollX * 16), 12);
	buf.writeInt16LE(clampI16(state.scrollY * 16), 14);
	buf.writeUInt16LE(clampU16(state.layoutScale * 1000), 16);

	let off = 18;
	for (let i = 0; i < 12; i++) {
		const t = state.transforms[i];
		buf.writeInt16LE(clampI16(t.x * 16), off);
		buf.writeInt16LE(clampI16(t.y * 16), off + 2);
		buf.writeInt16LE(clampI16(normalizeRad(t.a) * 4000), off + 4);
		off += 6;
	}

	buf.writeInt16LE(clampI16(state.ball.x * 16), off);
	buf.writeInt16LE(clampI16(state.ball.y * 16), off + 2);
	buf.writeInt16LE(clampI16(normalizeRad(state.ball.a) * 4000), off + 4);
	buf.writeInt16LE(clampI16(state.ball.vx * 8), off + 6);
	buf.writeInt16LE(clampI16(state.ball.vy * 8), off + 8);
	off += 10;

	buf.writeInt16LE(clampI16(normalizeRad(state.leftRimA) * 4000), off);
	buf.writeInt16LE(clampI16(normalizeRad(state.rightRimA) * 4000), off + 2);
	buf.writeInt16LE(clampI16(normalizeRad(state.leftNetA) * 4000), off + 4);
	buf.writeUInt16LE(clampU16(state.leftNetW * 16), off + 6);
	buf.writeUInt16LE(clampU16(state.leftNetH * 16), off + 8);
	buf.writeInt16LE(clampI16(normalizeRad(state.rightNetA) * 4000), off + 10);
	buf.writeUInt16LE(clampU16(state.rightNetW * 16), off + 12);
	buf.writeUInt16LE(clampU16(state.rightNetH * 16), off + 14);
}

function decodeInputBuffer(buf) {
	if (!buf || buf.byteLength < INPUT_PACKET_BYTES) return null;
	return {
		type: buf.readUInt8(0),
		slot: buf.readUInt8(1),
		seq: buf.readUInt16LE(2),
		pressed: buf.readUInt8(4) !== 0,
		historyBits: buf.readUInt8(5),
		clientTimeMs: buf.readUInt16LE(6)
	};
}

function decodePingClientRtt(buf) {
	if (!buf || buf.byteLength < 8) return null;
	return buf.readUInt16LE(6);
}

module.exports = {
	MSG_INPUT,
	MSG_STATE,
	MSG_PING,
	MSG_PONG,
	STATE_PACKET_BYTES,
	INPUT_PACKET_BYTES,
	SOUND_BITS,
	normalizeRad,
	packStateBuffer,
	decodeInputBuffer,
	decodePingClientRtt
};
