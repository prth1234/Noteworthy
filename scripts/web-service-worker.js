const files = __NOTEWORTHY_PRECACHE__;
const scope = new URL(self.registration.scope);
const cachePrefix = `noteworthy-shell:${scope.pathname}:`;
const cacheName = cachePrefix + "__NOTEWORTHY_BUILD__";
const shell = new URL("index.html", scope).href;
const assets = new Set(files.map((file) => new URL(file, scope).href));

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...assets].map((url) => new Request(url, { cache: "reload" })));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(cachePrefix) && key !== cacheName) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const isHome = request.mode === "navigate" && url.origin === scope.origin &&
    (url.pathname === scope.pathname || url.pathname === new URL(shell).pathname);
  if (!isHome && !assets.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    // These static files have one representation. Preview and CDN servers
    // can vary CORS headers between preloads and module requests.
    return (await cache.match(isHome ? shell : url.href, { ignoreVary: true })) || fetch(request);
  })());
});
