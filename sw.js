const CACHE_NAME = 'steep-app-v22';
const APP_SHELL = [
  './',
  './index.html',
  './tailwind.css',
  './vendor/fflate.js',
  './books-core.js',
  './cards.js',
  './sites.js',
  './manifest.webmanifest',
  './favicon.svg',
  './favicon-32.png',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];
const CDN_ASSETS = [
  'https://cdn.jsdelivr.net/npm/@mozilla/readability@0.6.0/Readability.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(APP_SHELL);
      await Promise.all(
        CDN_ASSETS.map((url) =>
          fetch(url, { mode: 'cors' })
            .then((res) => (res.ok ? cache.put(url, res) : null))
            .catch(() => null)
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Never intercept GitHub API or article extractor proxies
  if (
    url.hostname === 'api.github.com' ||
    url.hostname.includes('allorigins.win') ||
    url.hostname.includes('corsproxy.io') ||
    url.hostname.includes('codetabs.com') ||
    url.hostname === 'r.jina.ai'
  ) {
    return;
  }

  // Cache-first for pinned CDN scripts
  if (CDN_ASSETS.includes(event.request.url)) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  // Fonts never change: serve from cache, download once on first use
  if (url.origin === self.location.origin && url.pathname.includes('/fonts/')) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  // Network-first with offline cache fallback for Steep's own files
  if (url.origin === self.location.origin) {
    // Links like ?save=... are the same app page: keep one cached copy, not one per link
    const cacheKey = event.request.mode === 'navigate' && url.search ? './index.html' : event.request;
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(cacheKey, copy));
          }
          return res;
        })
        .catch(() => caches.match(cacheKey).then((cached) => cached || caches.match('./index.html')))
    );
  }
});
