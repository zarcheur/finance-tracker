// Only the empty entry form and its public assets belong in offline storage.
const cacheName = "finance-entry-v18";
const assets = [
  "/offline", "/static/css/styles.css", "/static/css/fonts.css", "/static/css/themes.css",
  "/static/fonts/fraunces.woff2", "/static/fonts/nunito-sans.woff2",
  "/static/js/theme-boot.js", "/static/js/appearance.js", "/static/js/icons.js",
  "/static/js/modal.js", "/static/js/format.js", "/static/js/queue.js", "/static/js/offline-key.js", "/static/js/offline.js", "/static/js/wallet-data.js",
  "/static/site.webmanifest", "/static/favicon.ico", "/static/apple-touch-icon.png",
  "/static/android-chrome-192x192.png", "/static/android-chrome-512x512.png",
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(assets.map(path => new Request(path, {cache: "reload", redirect: "error"})))));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith("finance-entry-") && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const {request} = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  const entry = request.mode === "navigate" && ["/", "/offline", "/login"].includes(url.pathname);
  if (!entry && !assets.includes(url.pathname)) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.status < 500) return response;
    } catch { /* Fall back to public files only. */ }
    const cache = await caches.open(cacheName);
    return await cache.match(entry ? "/offline" : url.pathname) || Response.error();
  })());
});
