"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { monitorEventLoopDelay } = require("perf_hooks");
const { WebSocketServer } = require("ws");
const { JsonStore, sanitizeNickname } = require("./db");
const { GameRoom, MAX_SPECTATORS } = require("./room");
const { getHeadlessPoolStats, destroyHeadlessPool } = require("./c3-headless");
const { MSG_PING, MSG_PONG, decodePingClientRtt } = require("./protocol");

const elDelay = monitorEventLoopDelay({ resolution: 20 });
elDelay.enable();

const ROOT_DIR = path.resolve(__dirname, "..");
const PORT = parseInt(process.env.PORT || "3000", 10);
const HOST = process.env.HOST || "0.0.0.0";
const MAX_ROOMS = parseInt(process.env.MAX_ROOMS || "20", 10);
const MAX_ACTIVE_MATCHES = parseInt(process.env.MAX_ACTIVE_MATCHES || "6", 10);
const ROOM_IDLE_MS = 10 * 60 * 1000;

const db = new JsonStore(process.env.DB_PATH);
const rooms = new Map();
const clients = new Set(); // clientCtx
const socketToCtx = new WeakMap();
const onlineUsers = new Map(); // userId -> Set<clientCtx>
const ipCountryCache = new Map(); // ip -> { flag, ts }

const MIME_TYPES = {
	".html": "text/html; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".mjs": "application/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".webmanifest": "application/manifest+json; charset=utf-8",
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

function normalizeCountryCode(cc) {
	const code = String(cc || "").trim().toUpperCase();
	return /^[A-Z]{2}$/.test(code) ? code : "";
}

function countryCodeToFlag(cc) {
	const code = normalizeCountryCode(cc);
	if (!code) return "🌐";
	return String.fromCodePoint(
		0x1f1e6 + (code.charCodeAt(0) - 65),
		0x1f1e6 + (code.charCodeAt(1) - 65)
	);
}

function getClientIp(req) {
	const fwd = req.headers["x-forwarded-for"];
	let ip = typeof fwd === "string" && fwd ? fwd.split(",")[0].trim() : req.socket?.remoteAddress || "";
	if (ip.startsWith("::ffff:")) ip = ip.slice(7);
	return ip;
}

function isPrivateIp(ip) {
	if (!ip) return true;
	return (
		ip === "127.0.0.1" ||
		ip === "::1" ||
		ip.startsWith("10.") ||
		ip.startsWith("192.168.") ||
		/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)
	);
}

async function resolveCountry(ip, fallbackCountryCode) {
	const fallbackCc = normalizeCountryCode(fallbackCountryCode);
	const fallbackOut = { countryCode: fallbackCc, flag: countryCodeToFlag(fallbackCc) };
	if (isPrivateIp(ip)) return fallbackOut;

	const cached = ipCountryCache.get(ip);
	if (cached && Date.now() - cached.ts < 24 * 60 * 60 * 1000) {
		return cached.countryCode ? { countryCode: cached.countryCode, flag: cached.flag } : fallbackOut;
	}

	if (process.env.DISABLE_GEOIP === "1") return fallbackOut;

	try {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 1400);
		const res = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=countryCode`, {
			signal: controller.signal
		});
		clearTimeout(timer);
		if (res.ok) {
			const data = await res.json();
			const cc = normalizeCountryCode(data?.countryCode);
			const flag = countryCodeToFlag(cc);
			if (ipCountryCache.size > 2000) ipCountryCache.clear();
			ipCountryCache.set(ip, { countryCode: cc, flag, ts: Date.now() });
			return cc ? { countryCode: cc, flag } : fallbackOut;
		}
	} catch (_) {}

	return fallbackOut;
}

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
		if (r.phase === "playing" && !r.closed) n++;
	}
	return n;
}

function getRoomsList() {
	const list = [];
	for (const room of rooms.values()) {
		if (!room.closed) list.push(room.getSummary());
	}
	list.sort((a, b) => a.playerCount - b.playerCount);
	return list;
}

function sendWsJson(ws, obj) {
	if (!ws || ws.readyState !== 1) return;
	try {
		ws.send(JSON.stringify(obj));
	} catch (_) {}
}

function broadcastRoomsList() {
	const msg = JSON.stringify({ type: "rooms-list", rooms: getRoomsList() });
	for (const ctx of clients) {
		if (ctx.ws.readyState === 1 && !ctx.attachedRoom) {
			try { ctx.ws.send(msg); } catch (_) {}
		}
	}
}

function addOnlineUser(userId, ctx) {
	if (!userId) return;
	let set = onlineUsers.get(userId);
	if (!set) {
		set = new Set();
		onlineUsers.set(userId, set);
	}
	set.add(ctx);
}

function removeOnlineUser(userId, ctx) {
	if (!userId) return;
	const set = onlineUsers.get(userId);
	if (!set) return;
	set.delete(ctx);
	if (set.size === 0) onlineUsers.delete(userId);
}

function getUserPresence(userId) {
	const set = onlineUsers.get(userId);
	if (!set || set.size === 0) return null;
	for (const ctx of set) {
		return {
			online: true,
			countryCode: ctx.countryCode || "",
			flag: ctx.flag,
			device: ctx.device,
			roomPin: ctx.attachedRoom ? ctx.attachedRoom.pin : ""
		};
	}
	return null;
}

function notifyUsersFriendsUpdate(userIds) {
	for (const uid of userIds) {
		const set = onlineUsers.get(uid);
		if (!set) continue;
		const payload = JSON.stringify({
			type: "friends-update",
			...db.getFriendsOverview(uid, getUserPresence)
		});
		for (const ctx of set) {
			if (ctx.ws.readyState === 1) {
				try { ctx.ws.send(payload); } catch (_) {}
			}
		}
	}
}

function notifyFriendsOfUser(userId) {
	if (!userId) return;
	const friendIds = db.getFriendIds(userId);
	notifyUsersFriendsUpdate([userId, ...friendIds]);
}

function buildPlayerMeta(ctx, explicitName = "") {
	const user = ctx.userId ? db.getPublicUser(ctx.userId) : null;
	const name = user
		? user.nickname
		: sanitizeNickname(explicitName || ctx.guestName, "Player");
	return {
		name,
		userId: user ? user.id : null,
		username: user ? user.username : "",
		countryCode: ctx.countryCode || "",
		flag: ctx.flag || "🌐",
		device: ctx.device === "Mobile" ? "Mobile" : "Desktop",
		rttMs: ctx.rttMs || 0,
		elo: user ? user.elo : 1000,
		wins: user ? user.wins : 0,
		losses: user ? user.losses : 0,
		tier: user ? user.tier : "Guest"
	};
}

function readJsonBody(req) {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		req.on("data", (chunk) => {
			size += chunk.length;
			if (size > 16384) {
				reject(new Error("Payload too large"));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => {
			if (size === 0) return resolve({});
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
			} catch (_) {
				reject(new Error("Invalid JSON"));
			}
		});
		req.on("error", reject);
	});
}

function extractBearerToken(req) {
	const auth = req.headers.authorization || "";
	if (auth.startsWith("Bearer ")) return auth.slice(7).trim();
	return "";
}

function sendJsonResponse(res, status, obj) {
	const payload = JSON.stringify(obj);
	res.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
		"Access-Control-Allow-Origin": "*",
		"Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
		"Access-Control-Allow-Headers": "Content-Type, Authorization"
	});
	res.end(payload);
}

async function handleApiRequest(req, res, urlPath) {
	if (req.method === "OPTIONS") {
		res.writeHead(204, {
			"Access-Control-Allow-Origin": "*",
			"Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
			"Access-Control-Allow-Headers": "Content-Type, Authorization"
		});
		res.end();
		return;
	}

	const token = extractBearerToken(req);
	const authedUser = token ? db.getUserByToken(token) : null;

	try {
		if (urlPath === "/api/rooms" && req.method === "GET") {
			sendJsonResponse(res, 200, { ok: true, rooms: getRoomsList() });
			return;
		}

		if (urlPath === "/api/auth/register" && req.method === "POST") {
			const body = await readJsonBody(req);
			const out = await db.registerUser({
				username: body.username,
				nickname: body.nickname,
				password: body.password
			});
			sendJsonResponse(res, out.ok ? 201 : (out.status || 400), out);
			return;
		}

		if (urlPath === "/api/auth/login" && req.method === "POST") {
			const body = await readJsonBody(req);
			const out = await db.loginUser({
				username: body.username,
				password: body.password
			});
			sendJsonResponse(res, out.ok ? 200 : (out.status || 401), out);
			return;
		}

		if (urlPath === "/api/auth/logout" && req.method === "POST") {
			db.logoutToken(token);
			sendJsonResponse(res, 200, { ok: true });
			return;
		}

		if (urlPath === "/api/auth/me" && req.method === "GET") {
			if (!authedUser) {
				sendJsonResponse(res, 401, { ok: false, error: "Not signed in." });
				return;
			}
			sendJsonResponse(res, 200, { ok: true, user: authedUser });
			return;
		}

		if (urlPath === "/api/auth/profile" && req.method === "POST") {
			if (!authedUser) {
				sendJsonResponse(res, 401, { ok: false, error: "Sign in required." });
				return;
			}
			const body = await readJsonBody(req);
			const out = db.updateNickname(authedUser.id, body.nickname);
			if (out.ok) {
				const set = onlineUsers.get(authedUser.id);
				if (set) {
					for (const ctx of set) {
						ctx.guestName = out.user.nickname;
						if (ctx.attachedRoom) {
							ctx.attachedRoom.updateMemberMetaByWs(ctx.ws, buildPlayerMeta(ctx));
						}
					}
				}
				notifyFriendsOfUser(authedUser.id);
			}
			sendJsonResponse(res, out.ok ? 200 : (out.status || 400), out);
			return;
		}

		if (urlPath === "/api/leaderboard" && req.method === "GET") {
			const board = db.getLeaderboard(50, authedUser?.id || null);
			sendJsonResponse(res, 200, { ok: true, ...board });
			return;
		}

		if (urlPath === "/api/history" && req.method === "GET") {
			if (!authedUser) {
				sendJsonResponse(res, 401, { ok: false, error: "Sign in required." });
				return;
			}
			const history = db.getUserHistory(authedUser.id, 30);
			sendJsonResponse(res, 200, { ok: true, history });
			return;
		}

		if (urlPath.startsWith("/api/users/") && urlPath.endsWith("/profile") && req.method === "GET") {
			const targetId = decodeURIComponent(urlPath.slice("/api/users/".length, -"/profile".length));
			const profile = db.getUserProfile(targetId, authedUser?.id || null, getUserPresence);
			if (!profile) {
				sendJsonResponse(res, 404, { ok: false, error: "Player profile not found." });
				return;
			}
			sendJsonResponse(res, 200, { ok: true, ...profile });
			return;
		}

		if (urlPath === "/api/friends" && req.method === "GET") {
			if (!authedUser) {
				sendJsonResponse(res, 401, { ok: false, error: "Sign in required." });
				return;
			}
			sendJsonResponse(res, 200, {
				ok: true,
				...db.getFriendsOverview(authedUser.id, getUserPresence)
			});
			return;
		}

		if (urlPath === "/api/friends/request" && req.method === "POST") {
			if (!authedUser) {
				sendJsonResponse(res, 401, { ok: false, error: "Sign in required." });
				return;
			}
			const body = await readJsonBody(req);
			const out = db.sendFriendRequest(authedUser.id, body.username);
			if (out.ok) {
				const notifyIds = [authedUser.id];
				if (out.targetId) notifyIds.push(out.targetId);
				if (out.requesterId) notifyIds.push(out.requesterId);
				notifyUsersFriendsUpdate(notifyIds);
			}
			sendJsonResponse(res, out.ok ? 200 : (out.status || 400), out);
			return;
		}

		if (urlPath === "/api/friends/respond" && req.method === "POST") {
			if (!authedUser) {
				sendJsonResponse(res, 401, { ok: false, error: "Sign in required." });
				return;
			}
			const body = await readJsonBody(req);
			const out = db.respondFriendRequest(authedUser.id, String(body.userId || ""), Boolean(body.accept));
			if (out.ok) {
				notifyUsersFriendsUpdate([authedUser.id, out.requesterId]);
			}
			sendJsonResponse(res, out.ok ? 200 : (out.status || 400), out);
			return;
		}

		if (urlPath.startsWith("/api/friends/") && req.method === "DELETE") {
			if (!authedUser) {
				sendJsonResponse(res, 401, { ok: false, error: "Sign in required." });
				return;
			}
			const targetId = decodeURIComponent(urlPath.slice("/api/friends/".length));
			const out = db.removeFriend(authedUser.id, targetId);
			if (out.ok) {
				notifyUsersFriendsUpdate([authedUser.id, targetId]);
			}
			sendJsonResponse(res, out.ok ? 200 : (out.status || 400), out);
			return;
		}

		sendJsonResponse(res, 404, { ok: false, error: "API route not found." });
	} catch (err) {
		sendJsonResponse(res, 400, { ok: false, error: err.message || "Bad request" });
	}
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
		const noCache =
			ext === ".html" ||
			ext === ".js" ||
			ext === ".css" ||
			cleanRel === "sw.js" ||
			cleanRel === "appmanifest.json";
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
		const mem = process.memoryUsage();
		sendJsonResponse(res, 200, {
			ok: true,
			rooms: rooms.size,
			activeMatches: activeMatchCount(),
			clients: clients.size,
			rssMb: Math.round((mem.rss / 1048576) * 10) / 10,
			heapUsedMb: Math.round((mem.heapUsed / 1048576) * 10) / 10,
			pool: getHeadlessPoolStats(),
			eventLoopLagMs: Math.round((elDelay.percentile(95) / 1e6) * 10) / 10,
			uptimeSec: Math.round(process.uptime())
		});
		return;
	}
	if (urlPath.startsWith("/api/")) {
		handleApiRequest(req, res, urlPath);
		return;
	}
	sendStaticFile(req.url || "/", res);
});

const wss = new WebSocketServer({
	server,
	path: "/ws",
	perMessageDeflate: false,
	maxPayload: 8192
});

function detachCtxFromRoom(ctx, notifyRoom = false, reason = "Left room.") {
	const room = ctx.attachedRoom;
	if (!room) return;
	ctx.attachedRoom = null;
	if (notifyRoom) {
		room.handleDisconnect(ctx.ws, reason);
	}
	notifyFriendsOfUser(ctx.userId);
	broadcastRoomsList();
}

function createManagedRoom(pin) {
	const room = new GameRoom(pin, ROOT_DIR, {
		onClose: (closedPin) => {
			rooms.delete(closedPin);
			broadcastRoomsList();
		},
		onStateChange: () => {
			broadcastRoomsList();
		},
		onDetachSocket: (ws) => {
			const targetCtx = socketToCtx.get(ws);
			if (targetCtx) {
				targetCtx.attachedRoom = null;
				notifyFriendsOfUser(targetCtx.userId);
			}
		},
		onMatchComplete: (info) => {
			const winnerUserId = info.winnerSide === "left" ? info.leftUserId : info.rightUserId;
			const recorded = db.recordMatch({
				leftUserId: info.leftUserId,
				leftName: info.leftName,
				rightUserId: info.rightUserId,
				rightName: info.rightName,
				leftScore: info.leftScore,
				rightScore: info.rightScore,
				winnerUserId,
				winnerSide: info.winnerSide,
				winScore: info.winScore,
				forfeit: Boolean(info.forfeit),
				leftStats: info.leftStats || null,
				rightStats: info.rightStats || null
			});

			const uids = new Set([info.leftUserId, info.rightUserId].filter(Boolean));
			for (const uid of uids) {
				const updated = db.getPublicUser(uid);
				if (!updated) continue;
				room.syncUserMeta(uid, {
					elo: updated.elo,
					wins: updated.wins,
					losses: updated.losses,
					tier: updated.tier,
					name: updated.nickname
				});
				const set = onlineUsers.get(uid);
				if (set) {
					for (const targetCtx of set) {
						sendWsJson(targetCtx.ws, { type: "profile-update", user: updated });
					}
				}
				notifyFriendsOfUser(uid);
			}
			return recorded;
		}
	});
	return room;
}

wss.on("connection", (ws, req) => {
	if (req?.socket?.setNoDelay) {
		try { req.socket.setNoDelay(true); } catch (_) {}
	}
	ws.isAlive = true;
	ws.on("pong", () => {
		ws.isAlive = true;
	});

	const clientIp = getClientIp(req);
	const ctx = {
		ws,
		ip: clientIp,
		userId: null,
		guestName: "Player",
		device: "Desktop",
		countryCode: "",
		flag: "🌐",
		rttMs: 0,
		attachedRoom: null,
		pongBuf: Buffer.allocUnsafe(6)
	};
	clients.add(ctx);
	socketToCtx.set(ws, ctx);

	ws.on("message", async (data, isBinary) => {
		if (isBinary) {
			const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
			if (buf.byteLength >= 1 && buf.readUInt8(0) === MSG_PING && buf.byteLength >= 6) {
				const clientRtt = decodePingClientRtt(buf);
				if (clientRtt !== null && clientRtt < 9999) {
					ctx.rttMs = clientRtt;
				}
				if (ctx.attachedRoom) {
					ctx.attachedRoom.handleBinaryMessage(ws, buf);
				} else if (ws.readyState === 1) {
					ctx.pongBuf.writeUInt8(MSG_PONG, 0);
					ctx.pongBuf.writeUInt8(0, 1);
					ctx.pongBuf.writeUInt32LE(buf.readUInt32LE(2), 2);
					try { ws.send(ctx.pongBuf, { binary: true }); } catch (_) {}
				}
				return;
			}
			if (ctx.attachedRoom) {
				ctx.attachedRoom.handleBinaryMessage(ws, buf);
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

		if (msg.type === "hello") {
			const prevUserId = ctx.userId;
			const user = msg.token ? db.getUserByToken(msg.token) : null;
			if (prevUserId && prevUserId !== user?.id) {
				removeOnlineUser(prevUserId, ctx);
				notifyFriendsOfUser(prevUserId);
			}
			ctx.userId = user ? user.id : null;
			ctx.guestName = sanitizeNickname(msg.guestName || msg.name, "Player");
			ctx.device = msg.device === "Mobile" ? "Mobile" : "Desktop";
			const resolved = await resolveCountry(ctx.ip, msg.countryCode);
			ctx.countryCode = resolved.countryCode;
			ctx.flag = resolved.flag;

			if (ctx.userId) addOnlineUser(ctx.userId, ctx);

			sendWsJson(ws, {
				type: "welcome",
				user,
				countryCode: ctx.countryCode,
				flag: ctx.flag,
				rooms: getRoomsList(),
				friends: ctx.userId ? db.getFriendsOverview(ctx.userId, getUserPresence) : null
			});
			if (ctx.userId) notifyFriendsOfUser(ctx.userId);
			return;
		}

		if (msg.type === "auth-update") {
			const prevUserId = ctx.userId;
			const user = msg.token ? db.getUserByToken(msg.token) : null;
			if (prevUserId && prevUserId !== user?.id) {
				removeOnlineUser(prevUserId, ctx);
				notifyFriendsOfUser(prevUserId);
			}
			ctx.userId = user ? user.id : null;
			if (msg.guestName !== undefined) {
				ctx.guestName = sanitizeNickname(msg.guestName, "Player");
			}
			if (ctx.userId) addOnlineUser(ctx.userId, ctx);
			if (ctx.attachedRoom) {
				if (ctx.userId && ctx.attachedRoom.hasUserId(ctx.userId, ws)) {
					detachCtxFromRoom(ctx, true, "Duplicate account in room.");
					sendWsJson(ws, { type: "kicked", reason: "You are already in this room on another device." });
				} else {
					ctx.attachedRoom.updateMemberMetaByWs(ws, buildPlayerMeta(ctx));
				}
			}
			sendWsJson(ws, {
				type: "welcome",
				user,
				countryCode: ctx.countryCode,
				flag: ctx.flag,
				rooms: getRoomsList(),
				friends: ctx.userId ? db.getFriendsOverview(ctx.userId, getUserPresence) : null
			});
			if (ctx.userId) notifyFriendsOfUser(ctx.userId);
			return;
		}

		if (msg.type === "list-rooms") {
			sendWsJson(ws, { type: "rooms-list", rooms: getRoomsList() });
			return;
		}

		if (msg.type === "create-room") {
			if (ctx.attachedRoom) detachCtxFromRoom(ctx, true);
			if (rooms.size >= MAX_ROOMS || activeMatchCount() >= MAX_ACTIVE_MATCHES) {
				sendWsJson(ws, {
					type: "error",
					message: "Server is currently at capacity. Try again shortly."
				});
				return;
			}
			const pin = generateUniquePin();
			if (!pin) {
				sendWsJson(ws, {
					type: "error",
					message: "Could not allocate a lobby PIN."
				});
				return;
			}
			const room = createManagedRoom(pin);
			rooms.set(pin, room);
			ctx.attachedRoom = room;
			if (msg.name) ctx.guestName = sanitizeNickname(msg.name, ctx.guestName);
			room.attachHost(ws, buildPlayerMeta(ctx, msg.name));
			notifyFriendsOfUser(ctx.userId);
			broadcastRoomsList();
			return;
		}

		if (msg.type === "join-room") {
			const pin = String(msg.pin || "").trim();
			const room = rooms.get(pin);
			if (!room || room.closed) {
				sendWsJson(ws, {
					type: "error",
					message: `Room ${pin} not found.`
				});
				return;
			}
			if (ctx.userId && room.hasUserId(ctx.userId, ctx.attachedRoom === room ? ws : null)) {
				sendWsJson(ws, {
					type: "error",
					message: "You are already in this room on another device."
				});
				return;
			}
			if (ctx.attachedRoom) detachCtxFromRoom(ctx, true);
			if (msg.name) ctx.guestName = sanitizeNickname(msg.name, ctx.guestName);
			const res = room.attachMember(ws, buildPlayerMeta(ctx, msg.name), "auto");
			if (!res.ok) {
				sendWsJson(ws, {
					type: "error",
					message: res.error || "Could not join room."
				});
				return;
			}
			ctx.attachedRoom = room;
			notifyFriendsOfUser(ctx.userId);
			broadcastRoomsList();
			return;
		}

		if (msg.type === "spectate-room") {
			const pin = String(msg.pin || "").trim();
			const room = rooms.get(pin);
			if (!room || room.closed) {
				sendWsJson(ws, {
					type: "error",
					message: `Room ${pin} not found.`
				});
				return;
			}
			if (ctx.userId && room.hasUserId(ctx.userId, ctx.attachedRoom === room ? ws : null)) {
				sendWsJson(ws, {
					type: "error",
					message: "You are already in this room on another device."
				});
				return;
			}
			if (ctx.attachedRoom) detachCtxFromRoom(ctx, true);
			if (msg.name) ctx.guestName = sanitizeNickname(msg.name, ctx.guestName);
			const res = room.attachMember(ws, buildPlayerMeta(ctx, msg.name), "spectate");
			if (!res.ok) {
				sendWsJson(ws, {
					type: "error",
					message: res.error || "Could not spectate room."
				});
				return;
			}
			ctx.attachedRoom = room;
			notifyFriendsOfUser(ctx.userId);
			broadcastRoomsList();
			return;
		}

		if (msg.type === "request-join") {
			const pin = String(msg.pin || "").trim();
			const room = rooms.get(pin);
			if (!room || room.closed) {
				sendWsJson(ws, {
					type: "join-request-result",
					pin,
					accepted: false,
					reason: "Room not found."
				});
				return;
			}
			if (msg.name) ctx.guestName = sanitizeNickname(msg.name, ctx.guestName);
			const out = room.addJoinRequest(ws, buildPlayerMeta(ctx, msg.name), ctx);
			if (!out.ok) {
				sendWsJson(ws, {
					type: "join-request-result",
					pin,
					accepted: false,
					reason: out.error
				});
			}
			return;
		}

		if (msg.type === "cancel-join-request") {
			const pin = String(msg.pin || "").trim();
			const room = rooms.get(pin);
			if (room && !room.closed) {
				room.cancelJoinRequestBySocket(ws);
			}
			return;
		}

		if (msg.type === "invite-friend") {
			if (!ctx.userId) {
				sendWsJson(ws, { type: "notice", message: "Sign in to invite friends." });
				return;
			}
			const targetUserId = String(msg.targetUserId || "");
			if (!db.areFriends(ctx.userId, targetUserId)) {
				sendWsJson(ws, { type: "notice", message: "Player is not in your friend list." });
				return;
			}
			const room = ctx.attachedRoom;
			if (!room || room.closed || (room.getPlayerCount() >= room.getMaxPlayers() && room.getSpectators().length >= MAX_SPECTATORS)) {
				sendWsJson(ws, { type: "notice", message: "Room is full." });
				return;
			}
			if (targetUserId === ctx.userId || room.hasUserId(targetUserId)) {
				sendWsJson(ws, { type: "notice", message: "Player is already in this room." });
				return;
			}
			const targetSet = onlineUsers.get(targetUserId);
			if (!targetSet || targetSet.size === 0) {
				sendWsJson(ws, { type: "notice", message: "Friend is offline." });
				return;
			}
			const me = db.getPublicUser(ctx.userId);
			for (const tCtx of targetSet) {
				sendWsJson(tCtx.ws, {
					type: "match-invite",
					pin: room.pin,
					fromUserId: me?.id || ctx.userId,
					fromName: me?.nickname || ctx.guestName,
					fromUsername: me?.username || "",
					fromCountryCode: ctx.countryCode || "",
					fromFlag: ctx.flag
				});
			}
			sendWsJson(ws, { type: "notice", message: "Invite sent!" });
			return;
		}

		if (msg.type === "leave-room") {
			detachCtxFromRoom(ctx, true, "Opponent left the room.");
			sendWsJson(ws, { type: "rooms-list", rooms: getRoomsList() });
			return;
		}

		if (ctx.attachedRoom) {
			await ctx.attachedRoom.handleJsonMessage(ws, msg);
		}
	});

	const onCloseOrError = (reason) => {
		clients.delete(ctx);
		for (const r of rooms.values()) {
			r.cancelJoinRequestBySocket(ws);
		}
		if (ctx.attachedRoom) {
			detachCtxFromRoom(ctx, true, reason);
		}
		if (ctx.userId) {
			removeOnlineUser(ctx.userId, ctx);
			notifyFriendsOfUser(ctx.userId);
		}
	};

	ws.on("close", () => onCloseOrError("Opponent disconnected."));
	ws.on("error", () => onCloseOrError("Opponent connection error."));
});

const roomIdleInterval = setInterval(() => {
	const now = Date.now();
	for (const room of rooms.values()) {
		if (now - room.lastActivityMs > ROOM_IDLE_MS) {
			room.close();
		}
	}
}, 60000);

const wsHeartbeatInterval = setInterval(() => {
	for (const ctx of clients) {
		const ws = ctx.ws;
		if (!ws) continue;
		if (ws.isAlive === false) {
			try { ws.terminate(); } catch (_) {}
			continue;
		}
		ws.isAlive = false;
		try { ws.ping(); } catch (_) {}
	}
}, 25000);

let shuttingDown = false;
function gracefulShutdown() {
	if (shuttingDown) return;
	shuttingDown = true;
	clearInterval(roomIdleInterval);
	clearInterval(wsHeartbeatInterval);
	for (const room of [...rooms.values()]) {
		try { room.close(); } catch (_) {}
	}
	try { destroyHeadlessPool(); } catch (_) {}
	try { db.flushSync(); } catch (_) {}
	try { elDelay.disable(); } catch (_) {}
	try { wss.close(); } catch (_) {}
	server.close(() => process.exit(0));
	setTimeout(() => process.exit(0), 1500).unref();
}

process.on("SIGINT", gracefulShutdown);
process.on("SIGTERM", gracefulShutdown);

server.listen(PORT, HOST, () => {
	console.log(`[BasketRandomServer] Listening on http://${HOST}:${PORT} (WS /ws)`);
});
