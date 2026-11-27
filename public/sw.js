const CACHE_NAME = 'ckyc-merger-v1';
const PRECACHE_ASSETS = __PRECACHE_ASSETS__;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.all(
        PRECACHE_ASSETS.map(async (asset) => {
          const req = new Request(asset, { cache: 'reload' });
          const res = await fetch(req);
          if (res.ok) {
            await cache.put(new URL(asset, self.location.href).href, res);
          }
        })
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Navigation requests fall back to cached index.html when offline
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const indexUrl = new URL('./index.html', self.location.href).href;
        const cached = await cache.match(indexUrl, { ignoreVary: true });
        if (cached) return cached;
        const res = await fetch(request);
        if (res && res.ok) {
          await cache.put(indexUrl, res.clone());
        }
        return res;
      })
    );
    return;
  }

  // Cache-first for static bundled assets (matching by normalized URL, ignoring Vary/CORS mismatch)
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached =
        (await cache.match(url.href, { ignoreVary: true })) ||
        (await cache.match(request, { ignoreVary: true }));
      if (cached) return cached;

      const res = await fetch(request);
      if (res && res.status === 200) {
        await cache.put(url.href, res.clone());
      }
      return res;
    })
  );
});
