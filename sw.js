const CACHE_NAME = "br-online-v45";

function isStaticAsset(pathname) {
	return (
		pathname.includes("/images/") ||
		pathname.includes("/media/") ||
		pathname.includes("/icons/") ||
		pathname.endsWith("/box2d.wasm") ||
		pathname.endsWith("/box2d.wasm.js") ||
		pathname.endsWith("/scripts/c3runtime.js") ||
		pathname.endsWith("/data.json")
	);
}

self.addEventListener("install", (event) => {
	event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			const keys = await caches.keys();
			await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
			await self.clients.claim();
		})()
	);
});

self.addEventListener("fetch", (event) => {
	const req = event.request;
	if (req.method !== "GET") return;
	const url = new URL(req.url);
	if (url.origin !== self.location.origin) return;
	if (url.pathname.includes("/api/") || url.pathname.endsWith("/ws") || url.pathname.endsWith("/health")) {
		return;
	}

	if (isStaticAsset(url.pathname)) {
		event.respondWith(
			(async () => {
				const cached = await caches.match(req);
				if (cached) return cached;
				const res = await fetch(req);
				if (res && res.ok && res.type === "basic") {
					const cache = await caches.open(CACHE_NAME);
					cache.put(req, res.clone()).catch(() => {});
				}
				return res;
			})()
		);
		return;
	}

	event.respondWith(
		(async () => {
			try {
				const res = await fetch(req, { cache: "no-cache" });
				if (res && res.ok && res.type === "basic") {
					const cache = await caches.open(CACHE_NAME);
					cache.put(req, res.clone()).catch(() => {});
				}
				return res;
			} catch (_) {
				const cached = await caches.match(req);
				if (cached) return cached;
				throw _;
			}
		})()
	);
});
