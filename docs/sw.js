const CACHE_VERSION = 'v1';
const SHELL = `purofutbol-shell-${CACHE_VERSION}`;
const DATA = `purofutbol-data-${CACHE_VERSION}`;
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'manifest.json',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    await (await caches.open(SHELL)).addAll(FILES);
    await (await caches.open(DATA)).addAll(['data/partidos.json', 'data/canales.json']);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== SHELL && k !== DATA) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.includes('/data/') && u.pathname.endsWith('.json')) {
    e.respondWith((async () => {
      try { const res = await fetch(r); if (res.ok) (await caches.open(DATA)).put(r, res.clone()); return res; }
      catch { return (await caches.match(r)) || Response.error(); }
    })());
    return;
  }
  e.respondWith((async () => (await caches.match(r, { ignoreSearch: true })) || fetch(r))());
});
