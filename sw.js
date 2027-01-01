// Keeps the app's own files on the tablet so it opens without internet. Holds no customer or sales data.
const CACHE = 'cv-12';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'config.js', 'manifest.webmanifest', 'img/logo.png', 'img/group.webp', 'img/p/S01.webp', 'img/p/S08.webp', 'img/p/S11.webp', 'img/p/S12.webp', 'img/p/S14.webp', 'img/p/S19.webp', 'img/icon-192.png', 'font/anuphan-thai-wght-normal.woff2', 'font/anuphan-latin-wght-normal.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('cv-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE), stop = new AbortController(), t = setTimeout(() => stop.abort(), 4000);
    try { const r = await fetch(e.request, { signal: stop.signal, cache: 'no-cache' }); if (r.ok) c.put(e.request, r.clone()); return r; }
    catch (err) { return (await c.match(e.request, { ignoreSearch: true })) || Response.error(); }
    finally { clearTimeout(t); }
  })());
});
