/* Shelf Finder — service worker: installable + works with spotty in-store signal. */
const VERSION = 'sf-v9';
const SHELL = [
  './', './index.html', './styles.css', './app.js', './worker.js', './tracker.js', './catalog.js', './shelf.html',
  './manifest.webmanifest', './icons/icon-192.png', './icons/apple-touch-icon.png', './icons/favicon.png',
];
const OPENCV = 'https://docs.opencv.org/4.10.0/opencv.js';
const RUNTIME = 'sf-runtime';

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const shell = await caches.open(VERSION);
    // cache: 'reload' skips the browser's HTTP cache, so a new version never installs old files.
    await shell.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })));
    // The vision engine is big (~10 MB): cache it, but don't fail install if it can't be fetched.
    try {
      const rt = await caches.open(RUNTIME);
      if (!(await rt.match(OPENCV))) await rt.put(OPENCV, await fetch(new Request(OPENCV, { mode: 'no-cors' })));
    } catch (err) { /* fetched again on first scan */ }
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== VERSION && key !== RUNTIME) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Vision engine + fonts: cache-first (they're versioned and never change).
  if (req.url === OPENCV || url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith((async () => {
      const rt = await caches.open(RUNTIME);
      const hit = await rt.match(req.url);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') rt.put(req.url, res.clone());
      return res;
    })());
    return;
  }

  // App files: network first (so updates land), cached copy if the store's signal is bad.
  if (url.origin === self.location.origin) {
    e.respondWith((async () => {
      const shell = await caches.open(VERSION);
      const key = req.mode === 'navigate' ? './index.html' : req;
      // no-cache = always ask the server (cheap 304 if unchanged), never a stale HTTP-cache copy.
      const net = fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' }).then((res) => {
        if (res.ok) shell.put(key, res.clone());
        return res;
      }).catch(() => null);
      const timeout = new Promise((r) => setTimeout(() => r(null), 3000));
      const res = await Promise.race([net, timeout]);
      if (res) return res;
      const hit = await shell.match(key, { ignoreSearch: true });
      return hit || (await net) || new Response('Offline', { status: 503 });
    })());
  }
});
