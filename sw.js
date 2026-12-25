// Network first, so updates arrive whenever you're online; cache when offline.
const CACHE = 'sourdough-v1';
const FILES = ['./', 'style.css', 'convert.js', 'app.js', 'recipes.js', 'sync.js', 'water.js', 'scale.js', 'bakes.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(e.request.url, { cache: 'no-cache' });
      if (fresh.ok) await cache.put(e.request.url, fresh.clone());
      return fresh;
    } catch {
      return (await cache.match(e.request.url)) || Response.error();
    }
  })());
});
