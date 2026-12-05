const CACHE_VERSION = 'aurum-shell-v3';
const SHELL = [
  '/',
  '/offline.html',
  '/manifest.json',
  '/css/tokens.css',
  '/css/base.css',
  '/css/components.css',
  '/css/legal.css',
  '/assets/icons/favicon.svg',
  '/assets/icons/pwa-192.svg',
  '/assets/icons/pwa-512.svg',
];
const CACHEABLE_PAGES = new Set([
  '/',
  '/index.html',
  '/restaurants.html',
  '/restaurant.html',
  '/journal.html',
  '/article.html',
  '/chef.html',
  '/smart-pick.html',
  '/legal/privacy.html',
  '/legal/terms.html',
  '/legal/cookies.html',
  '/legal/delivery.html',
]);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_VERSION).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('aurum-shell-') && key !== CACHE_VERSION)
            .map((key) => caches.delete(key)),
        ),
      ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && CACHEABLE_PAGES.has(url.pathname) && !url.search) {
            const copy = response.clone();
            void caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || (await caches.match('/offline.html'))),
    );
    return;
  }
  if (!['style', 'script', 'image', 'font'].includes(request.destination)) return;
  event.respondWith(
    caches.match(request).then((cached) => {
      const update = fetch(request).then((response) => {
        if (response.ok)
          void caches.open(CACHE_VERSION).then((cache) => cache.put(request, response.clone()));
        return response;
      });
      return cached || update;
    }),
  );
});
