const CACHE_NAME = "campusflow-v5";

const APP_SHELL = [
    "/",
    "/static/static.css",
    "/static/app.js",
    "/static/manifest.json"
];

// Install: save the main app shell for fast repeat launches.
self.addEventListener("install", event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE_NAME);

        await Promise.all(APP_SHELL.map(async path => {
            try {
                const response = await fetch(path, { cache: "reload" });
                if (response.ok) {
                    await cache.put(path, response.clone());
                }
            } catch (error) {
                console.warn("CampusFlow precache skipped:", path, error);
            }
        }));

        await self.skipWaiting();
    })());
});

// Activate the new worker and remove older CampusFlow caches.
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

    // Never cache API responses. Reports, admin actions and live data
    // must continue to use the server.
    if (
        url.origin === self.location.origin &&
        url.pathname.startsWith("/api/")
    ) {
        return;
    }

    // CACHE-FIRST navigation:
    // show the previously cached CampusFlow page immediately, then refresh
    // the cache in the background for the next launch.
    if (request.mode === "navigate") {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE_NAME);
            const cachedPage = await cache.match("/");

            const networkUpdate = fetch(request)
                .then(async response => {
                    if (response && response.ok) {
                        await cache.put("/", response.clone());
                    }
                    return response;
                })
                .catch(error => {
                    console.warn("CampusFlow navigation update failed:", error);
                    return null;
                });

            if (cachedPage) {
                event.waitUntil(networkUpdate);
                return cachedPage;
            }

            const freshPage = await networkUpdate;
            if (freshPage) return freshPage;

            return new Response(
                "<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head><body style='font-family:Arial;text-align:center;padding:40px;color:#173b70'><h2>CampusFlow is offline</h2><p>Please check your internet connection and try again.</p></body></html>",
                {
                    status: 503,
                    headers: { "Content-Type": "text/html; charset=utf-8" }
                }
            );
        })());

        return;
    }

    // Same-origin static assets: cache-first for instant rendering,
    // with a background network refresh to keep assets updated.
    if (
        url.origin === self.location.origin &&
        url.pathname.startsWith("/static/")
    ) {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE_NAME);
            const cachedAsset = await cache.match(request);

            const networkUpdate = fetch(request)
                .then(async response => {
                    if (response && response.ok) {
                        await cache.put(request, response.clone());
                    }
                    return response;
                })
                .catch(() => null);

            if (cachedAsset) {
                event.waitUntil(networkUpdate);
                return cachedAsset;
            }

            const freshAsset = await networkUpdate;
            return freshAsset || new Response("", { status: 503 });
        })());
    }
});
