"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");
const { GameRoom } = require("./room");

const ROOT_DIR = path.resolve(__dirname, "..");
const PORT = parseInt(process.env.PORT || "3000", 10);
const HOST = process.env.HOST || "0.0.0.0";
const MAX_ROOMS = parseInt(process.env.MAX_ROOMS || "20", 10);
const MAX_ACTIVE_MATCHES = parseInt(process.env.MAX_ACTIVE_MATCHES || "6", 10);
const ROOM_IDLE_MS = 10 * 60 * 1000;

const MIME_TYPES = {
	".html": "text/html; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".mjs": "application/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".wasm": "application/wasm",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".svg": "image/svg+xml",
	".ico": "image/x-icon",
	".webm": "audio/webm",
	".ogg": "audio/ogg",
	".mp3": "audio/mpeg",
	".mp4": "audio/mp4"
};

const rooms = new Map();

function generateUniquePin() {
	for (let i = 0; i < 100; i++) {
		const pin = String(100000 + crypto.randomInt(0, 900000));
		if (!rooms.has(pin)) return pin;
	}
	return null;
}

function activeMatchCount() {
	let n = 0;
	for (const r of rooms.values()) {
		if (r.isPlaying()) n++;
	}
	return n;
}

function sendStaticFile(reqPath, res) {
	let rel = decodeURIComponent(reqPath.split("?")[0]);
	if (rel === "/") rel = "/index.html";
	const cleanRel = rel.replace(/^\/+/, "");
	if (!cleanRel || cleanRel.startsWith("server/") || cleanRel === "server" || cleanRel.startsWith(".git")) {
		res.writeHead(403, { "Content-Type": "text/plain" });
		res.end("Forbidden");
		return;
	}

	const absPath = path.resolve(ROOT_DIR, cleanRel);
	if (absPath !== ROOT_DIR && !absPath.startsWith(ROOT_DIR + path.sep)) {
		res.writeHead(403, { "Content-Type": "text/plain" });
		res.end("Forbidden");
		return;
	}

	fs.stat(absPath, (err, stat) => {
		if (err || !stat.isFile()) {
			res.writeHead(404, { "Content-Type": "text/plain" });
			res.end("Not Found");
			return;
		}
		const ext = path.extname(absPath).toLowerCase();
		const mime = MIME_TYPES[ext] || "application/octet-stream";
		const noCache = ext === ".html" || ext === ".js" || ext === ".css" || cleanRel === "sw.js";
		res.writeHead(200, {
			"Content-Type": mime,
			"Content-Length": stat.size,
			"Cache-Control": noCache ? "no-cache" : "public, max-age=3600"
		});
		fs.createReadStream(absPath).pipe(res);
	});
}

const server = http.createServer((req, res) => {
	const urlPath = (req.url || "/").split("?")[0];
	if (urlPath === "/health") {
		const payload = JSON.stringify({
			ok: true,
			rooms: rooms.size,
			activeMatches: activeMatchCount(),
			rssMb: Math.round((process.memoryUsage().rss / 1048576) * 10) / 10,
			uptimeSec: Math.round(process.uptime())
		});
		res.writeHead(200, {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store",
			"Access-Control-Allow-Origin": "*"
		});
		res.end(payload);
		return;
	}
	sendStaticFile(req.url || "/", res);
});

const wss = new WebSocketServer({
	server,
	path: "/ws",
	perMessageDeflate: false,
	maxPayload: 4096
});

wss.on("connection", (ws, req) => {
	if (req?.socket?.setNoDelay) {
		try { req.socket.setNoDelay(true); } catch (_) {}
	}

	let attachedRoom = null;
	let attachedRole = null;

	ws.on("message", (data, isBinary) => {
		if (isBinary) {
			if (attachedRoom && attachedRole) {
				attachedRoom.handleBinaryMessage(attachedRole, data);
			}
			return;
		}

		let msg = null;
		try {
			msg = JSON.parse(data.toString("utf8"));
		} catch (_) {
			return;
		}
		if (!msg || !msg.type) return;

		if (!attachedRoom) {
			if (msg.type === "create-room") {
				if (rooms.size >= MAX_ROOMS || activeMatchCount() >= MAX_ACTIVE_MATCHES) {
					ws.send(JSON.stringify({
						type: "error",
						message: "Server is currently at capacity. Please try again in a moment."
					}));
					return;
				}
				const pin = generateUniquePin();
				if (!pin) {
					ws.send(JSON.stringify({
						type: "error",
						message: "Server could not allocate a lobby PIN. Please try again."
					}));
					return;
				}
				const room = new GameRoom(pin, ROOT_DIR, (closedPin) => {
					rooms.delete(closedPin);
				});
				rooms.set(pin, room);
				attachedRoom = room;
				attachedRole = "host";
				room.attachHost(ws, msg.name);
				return;
			}

			if (msg.type === "join-room") {
				const pin = String(msg.pin || "").trim();
				const room = rooms.get(pin);
				if (!room || room.closed) {
					ws.send(JSON.stringify({
						type: "error",
						message: `Could not find host for PIN ${pin}. Check the code and try again.`
					}));
					return;
				}
				if (room.guestWs) {
					ws.send(JSON.stringify({
						type: "error",
						message: "That lobby already has 2 players."
					}));
					return;
				}
				attachedRoom = room;
				attachedRole = "guest";
				room.attachGuest(ws, msg.name);
				return;
			}
			return;
		}

		attachedRoom.handleJsonMessage(attachedRole, msg);
	});

	ws.on("close", () => {
		if (attachedRoom && attachedRole) {
			attachedRoom.handleDisconnect(attachedRole, "Opponent disconnected.");
			attachedRoom = null;
			attachedRole = null;
		}
	});

	ws.on("error", () => {
		if (attachedRoom && attachedRole) {
			attachedRoom.handleDisconnect(attachedRole, "Opponent connection error.");
			attachedRoom = null;
			attachedRole = null;
		}
	});
});

setInterval(() => {
	const now = Date.now();
	for (const room of rooms.values()) {
		if (now - room.lastActivityMs > ROOM_IDLE_MS) {
			room.close();
		}
	}
}, 60000);

server.listen(PORT, HOST, () => {
	console.log(`[BasketRandomServer] Listening on http://${HOST}:${PORT} (WS /ws)`);
});
