const CACHE_NAME = "campusflow-v4";

const APP_SHELL = [
    "/",
    "/static/static.css",
    "/static/app.js",
    "/static/manifest.json"
];

// Install: cache the app shell. A missing optional asset must not break install.
self.addEventListener("install", event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE_NAME);
        await Promise.all(
            APP_SHELL.map(async path => {
                try {
                    const response = await fetch(path, { cache: "reload" });
                    if (response.ok) await cache.put(path, response);
                } catch (error) {
                    console.warn("CampusFlow: could not precache", path, error);
                }
            })
        );
        await self.skipWaiting();
    })());
});

// Activate: remove older CampusFlow caches and control open pages.
self.addEventListener("activate", event => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(
            keys
                .filter(key => key.startsWith("campusflow-") && key !== CACHE_NAME)
                .map(key => caches.delete(key))
        );
        await self.clients.claim();
    })());
});

self.addEventListener("fetch", event => {
    const request = event.request;
    if (request.method !== "GET") return;

    const url = new URL(request.url);

    // Never cache API responses: reports and live data must come from the server.
    if (url.origin === self.location.origin && url.pathname.startsWith("/api/")) {
        return;
    }

    // For page navigation: try the server first, then show the last cached app shell.
    if (request.mode === "navigate") {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE_NAME);
            try {
                const response = await fetch(request);
                if (response && response.ok) {
                    await cache.put("/", response.clone());
                }
                return response;
            } catch (error) {
                const cachedPage = await cache.match("/");
                if (cachedPage) return cachedPage;
                return new Response(
                    "<!doctype html><html><body style='font-family:Arial;text-align:center;padding:40px;color:#173b70'><h2>CampusFlow is offline</h2><p>Please check your internet connection and try again.</p></body></html>",
                    { headers: { "Content-Type": "text/html; charset=utf-8" }, status: 503 }
                );
            }
        })());
        return;
    }

    // Same-origin static assets: serve cached content immediately and refresh it.
    if (url.origin === self.location.origin && url.pathname.startsWith("/static/")) {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE_NAME);
            const cached = await cache.match(request);

            const networkUpdate = fetch(request).then(response => {
                if (response && response.ok) cache.put(request, response.clone());
                return response;
            }).catch(() => null);

            if (cached) {
                event.waitUntil(networkUpdate);
                return cached;
            }

            const fresh = await networkUpdate;
            return fresh || new Response("", { status: 503 });
        })());
    }
});
