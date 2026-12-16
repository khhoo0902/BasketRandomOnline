"use strict";

const { createHeadlessGame } = require("./c3-headless");
const {
	MSG_INPUT,
	MSG_PING,
	MSG_PONG,
	STATE_PACKET_BYTES,
	packStateBuffer,
	decodeInputBuffer
} = require("./protocol");

const FRAME_MS = 1000 / 60;

function sanitizeName(raw, fallback) {
	const collapsed = String(raw || "").replace(/\s+/g, " ").trim();
	const sliced = Array.from(collapsed).slice(0, 16).join("").trim();
	return sliced || fallback;
}

class GameRoom {
	constructor(pin, rootDir, onClose) {
		this.pin = pin;
		this.rootDir = rootDir;
		this.onClose = onClose;

		this.hostWs = null; // Right Team (slot 1 / P1)
		this.guestWs = null; // Left Team (slot 2 / P2)
		this.hostName = "Host";
		this.guestName = "Opponent";

		this.phase = "waiting"; // "waiting" | "room" | "playing" | "gameover"
		this.closed = false;

		this.guestReady = false;
		this.hostRematchReady = false;
		this.guestRematchReady = false;
		this.hostAway = false;
		this.guestAway = false;

		this.hostJump = false;
		this.guestJump = false;
		this.hostSeq = -1;
		this.guestSeq = -1;

		this.headlessGame = null;
		this.roundId = 0;
		this.stateTick = 0;
		this.simTickCount = 0;
		this.prevP1Score = 0;
		this.prevP2Score = 0;
		this.goalBroadcastSentForRound = false;
		this.matchOverSent = false;
		this.goalTimerStartMs = 0;
		this.pendingNextRound = false;

		this.loopTimer = null;
		this.nextFrameMs = 0;
		this.lastActivityMs = Date.now();
		this.startingMatch = false;

		this.stateBuf = Buffer.allocUnsafe(STATE_PACKET_BYTES);
		this.pongBuf = Buffer.allocUnsafe(6);
	}

	touch() {
		this.lastActivityMs = Date.now();
	}

	isPlaying() {
		return this.phase === "playing" && !this.closed;
	}

	attachHost(ws, name) {
		this.hostWs = ws;
		this.hostName = sanitizeName(name, "Player 1");
		this.touch();
		this._sendJson(ws, {
			type: "room-created",
			pin: this.pin,
			role: "host",
			name: this.hostName
		});
	}

	attachGuest(ws, name) {
		if (this.closed || !this.hostWs) return false;
		if (this.guestWs) return false;
		this.guestWs = ws;
		this.guestName = sanitizeName(name, "Player 2");
		this.phase = "room";
		this.guestReady = false;
		this.hostAway = false;
		this.guestAway = false;
		this.touch();
		this._broadcastRoomState("guest");
		return true;
	}

	_sendJson(ws, obj) {
		if (!ws || ws.readyState !== 1) return;
		try {
			ws.send(JSON.stringify(obj));
		} catch (_) {}
	}

	_broadcastJson(obj) {
		const raw = JSON.stringify(obj);
		if (this.hostWs && this.hostWs.readyState === 1) {
			try { this.hostWs.send(raw); } catch (_) {}
		}
		if (this.guestWs && this.guestWs.readyState === 1) {
			try { this.guestWs.send(raw); } catch (_) {}
		}
	}

	_broadcastBinary(buf) {
		if (this.hostWs && this.hostWs.readyState === 1) {
			try { this.hostWs.send(buf, { binary: true }); } catch (_) {}
		}
		if (this.guestWs && this.guestWs.readyState === 1) {
			try { this.guestWs.send(buf, { binary: true }); } catch (_) {}
		}
	}

	_broadcastRoomState(justJoinedRole = null) {
		this._broadcastJson({
			type: "room-state",
			pin: this.pin,
			phase: this.phase,
			hostName: this.hostName,
			guestName: this.guestName,
			hostReady: true,
			guestReady: this.guestReady,
			remoteJoined: Boolean(this.hostWs && this.guestWs),
			justJoinedRole
		});
	}

	handleBinaryMessage(role, data) {
		this.touch();
		const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
		if (buf.byteLength < 1) return;
		const msgType = buf.readUInt8(0);

		if (msgType === MSG_PING && buf.byteLength >= 6) {
			const ws = role === "host" ? this.hostWs : this.guestWs;
			if (ws && ws.readyState === 1) {
				this.pongBuf.writeUInt8(MSG_PONG, 0);
				this.pongBuf.writeUInt8(0, 1);
				this.pongBuf.writeUInt32LE(buf.readUInt32LE(2), 2);
				try { ws.send(this.pongBuf, { binary: true }); } catch (_) {}
			}
			return;
		}

		if (msgType === MSG_INPUT && buf.byteLength >= 8) {
			if (this.phase !== "playing" || this.hostAway || this.guestAway) return;
			const pkt = decodeInputBuffer(buf);
			if (!pkt) return;
			if (role === "host") {
				const diff = (pkt.seq - this.hostSeq + 65536) & 0xffff;
				if (this.hostSeq === -1 || (diff > 0 && diff < 32768) || diff === 0) {
					this.hostSeq = pkt.seq;
					this.hostJump = pkt.pressed;
				}
			} else if (role === "guest") {
				const diff = (pkt.seq - this.guestSeq + 65536) & 0xffff;
				if (this.guestSeq === -1 || (diff > 0 && diff < 32768) || diff === 0) {
					this.guestSeq = pkt.seq;
					this.guestJump = pkt.pressed;
				}
			}
			this.headlessGame?.setInputs(this.hostJump, this.guestJump);
		}
	}

	async handleJsonMessage(role, msg) {
		if (this.closed || !msg || !msg.type) return;
		this.touch();

		if (msg.type === "room-ready" && role === "guest" && this.phase === "room") {
			this.guestReady = !this.guestReady;
			this._broadcastRoomState();
			return;
		}

		if (msg.type === "start-match" && role === "host" && this.phase === "room") {
			if (!this.guestWs || this.startingMatch) return;
			await this._startMatch();
			return;
		}

		if (msg.type === "rematch-vote" && this.phase === "gameover") {
			if (role === "host") this.hostRematchReady = true;
			else if (role === "guest") this.guestRematchReady = true;
			this._broadcastJson({
				type: "rematch-state",
				hostReady: this.hostRematchReady,
				guestReady: this.guestRematchReady
			});
			if (this.hostRematchReady && this.guestRematchReady && !this.startingMatch) {
				await this._startMatch();
			}
			return;
		}

		if (msg.type === "back-to-room" && this.phase === "gameover") {
			this._stopLoop();
			this._destroyHeadless();
			this.phase = "room";
			this.guestReady = false;
			this.hostRematchReady = false;
			this.guestRematchReady = false;
			this.hostAway = false;
			this.guestAway = false;
			this._broadcastJson({ type: "back-to-room" });
			this._broadcastRoomState();
			return;
		}

		if (msg.type === "player-away" && this.phase === "playing") {
			const away = Boolean(msg.away);
			if (role === "host") this.hostAway = away;
			else if (role === "guest") this.guestAway = away;
			const paused = this.hostAway || this.guestAway;
			if (paused) {
				this.hostJump = false;
				this.guestJump = false;
			}
			this.headlessGame?.setPaused(paused);
			this._broadcastJson({
				type: "tab-pause",
				hostAway: this.hostAway,
				guestAway: this.guestAway
			});
			if (!paused) {
				this.nextFrameMs = performance.now() + FRAME_MS;
			}
			return;
		}

		if (msg.type === "leave") {
			this.handleDisconnect(role, "Opponent left the room.");
		}
	}

	async _startMatch() {
		this.startingMatch = true;
		try {
			this._stopLoop();
			if (!this.headlessGame) {
				this.headlessGame = await createHeadlessGame(this.rootDir, {
					onRequestNextRound: () => {
						this.pendingNextRound = true;
					}
				});
			}
			if (this.closed || !this.hostWs || !this.guestWs) {
				this._destroyHeadless();
				return;
			}

			this.phase = "playing";
			this.guestReady = false;
			this.hostRematchReady = false;
			this.guestRematchReady = false;
			this.hostAway = false;
			this.guestAway = false;
			this.hostJump = false;
			this.guestJump = false;
			this.hostSeq = -1;
			this.guestSeq = -1;
			this.headlessGame.setInputs(false, false);
			this.headlessGame.setPaused(false);

			this.prevP1Score = 0;
			this.prevP2Score = 0;
			this._beginRound(true);
			this._startLoop();
		} catch (err) {
			console.error(`[Room ${this.pin}] Failed to start match:`, err);
			this._broadcastJson({
				type: "error",
				message: "Failed to initialize game server runtime."
			});
			this.close("Server error");
		} finally {
			this.startingMatch = false;
		}
	}

	_beginRound(resetScores) {
		this.roundId = (this.roundId + 1) & 0xff;
		if (this.roundId === 0) this.roundId = 1;
		this.stateTick = 0;
		this.goalBroadcastSentForRound = false;
		this.matchOverSent = false;
		this.goalTimerStartMs = 0;
		this.pendingNextRound = false;

		const seed = (Math.random() * 0xffffffff) >>> 0;
		if (resetScores) {
			this.prevP1Score = 0;
			this.prevP2Score = 0;
		}

		this.headlessGame.startRound(this.roundId, seed, resetScores);
		const scores = resetScores ? { p1Score: 0, p2Score: 0 } : { p1Score: this.prevP1Score, p2Score: this.prevP2Score };

		this._broadcastJson({
			type: "round-start",
			roundId: this.roundId,
			seed,
			p1Score: scores.p1Score,
			p2Score: scores.p2Score
		});
	}

	_startLoop() {
		this._stopLoop();
		this.nextFrameMs = performance.now() + FRAME_MS;
		const tickStep = async () => {
			if (this.closed || this.phase !== "playing" || !this.headlessGame) return;

			const now = performance.now();
			if (!this.hostAway && !this.guestAway) {
				this.headlessGame.setInputs(this.hostJump, this.guestJump);
				this.simTickCount++;
				const simTimeMs = 1000 + this.simTickCount * FRAME_MS;
				await this.headlessGame.stepTick(simTimeMs);

				if (!this.closed && this.phase === "playing" && this.headlessGame) {
					const scores = this.headlessGame.getScores();
					if (!this.goalBroadcastSentForRound && scores.goal === 1 && (scores.p1Score !== this.prevP1Score || scores.p2Score !== this.prevP2Score)) {
						this.goalBroadcastSentForRound = true;
						const scorer = scores.p1Score > this.prevP1Score ? 1 : 0;
						this.prevP1Score = scores.p1Score;
						this.prevP2Score = scores.p2Score;
						this._broadcastJson({
							type: "goal-scored",
							scorer,
							p1Score: this.prevP1Score,
							p2Score: this.prevP2Score
						});
					}

					if (!this.matchOverSent && scores.goal === 1 && (scores.p1Score >= 5 || scores.p2Score >= 5)) {
						if (!this.goalTimerStartMs) this.goalTimerStartMs = now;
						if (now - this.goalTimerStartMs >= 900) {
							this.matchOverSent = true;
							const winner = scores.p1Score >= 5 ? 1 : 2;
							this.phase = "gameover";
							this.hostJump = false;
							this.guestJump = false;
							this.hostRematchReady = false;
							this.guestRematchReady = false;
							this._stopLoop();
							this._broadcastJson({
								type: "match-over",
								winner,
								p1Score: scores.p1Score,
								p2Score: scores.p2Score
							});
							return;
						}
					} else if (scores.goal === 0) {
						this.goalTimerStartMs = 0;
					}

					if (this.pendingNextRound) {
						this._beginRound(false);
					} else if (this.headlessGame.getRoundTicksElapsed() >= 2) {
						this.stateTick = (this.stateTick + 1) & 0xffff;
						const st = this.headlessGame.readState(this.roundId, this.stateTick, now);
						packStateBuffer(this.stateBuf, st);
						this._broadcastBinary(this.stateBuf);
					}
				}
			}

			if (!this.closed && this.phase === "playing") {
				const after = performance.now();
				if (after - this.nextFrameMs > FRAME_MS * 4) {
					this.nextFrameMs = after + FRAME_MS;
				} else {
					this.nextFrameMs += FRAME_MS;
				}
				const delay = Math.max(0, this.nextFrameMs - after);
				this.loopTimer = setTimeout(tickStep, delay);
			}
		};
		this.loopTimer = setTimeout(tickStep, FRAME_MS);
	}

	_stopLoop() {
		if (this.loopTimer) {
			clearTimeout(this.loopTimer);
			this.loopTimer = null;
		}
	}

	_destroyHeadless() {
		if (this.headlessGame) {
			try { this.headlessGame.destroy(); } catch (_) {}
			this.headlessGame = null;
		}
	}

	handleDisconnect(role, reason = "Opponent disconnected.") {
		if (this.closed) return;
		const other = role === "host" ? this.guestWs : this.hostWs;
		if (other && other.readyState === 1) {
			this._sendJson(other, {
				type: "opponent-left",
				reason
			});
		}
		this.close(reason);
	}

	close() {
		if (this.closed) return;
		this.closed = true;
		this._stopLoop();
		this._destroyHeadless();
		this.hostWs = null;
		this.guestWs = null;
		this.onClose?.(this.pin);
	}
}

module.exports = {
	GameRoom,
	sanitizeName
};
