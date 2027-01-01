/*
 * OpennJob service worker. Deliberately conservative so the server's auto-updater always wins:
 *  - API requests and the runtime config are NEVER cached or intercepted (auth and data stay live).
 *  - Navigations are network-first, falling back to a cached offline page only when truly offline.
 *  - Same-origin static assets use stale-while-revalidate (Next hashes its assets, so this is safe).
 * Bump CACHE when the shell changes to drop old entries.
 */
const CACHE = 'opennjob-v1';
const OFFLINE_URL = '/offline.html';
const PRECACHE = [OFFLINE_URL, '/brand/opennjob-logo-192.png', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

function isApiRequest(url) {
  // Same-origin proxied API ("/api/…") and the runtime config must always hit the network.
  return url.pathname === '/api' || url.pathname.startsWith('/api/') || url.pathname === '/opennjob-config.json';
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // never touch cross-origin (the API on another host, fonts CDN, …)
  if (isApiRequest(url)) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL).then((r) => r || Response.error())));
    return;
  }

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      const network = fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') cache.put(request, response.clone());
          return response;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
