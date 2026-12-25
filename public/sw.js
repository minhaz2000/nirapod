/* Nirapod service worker — offline shell.
 * - Precaches the app shell (both locales + their static chunks) and an offline fallback page.
 * - Navigations: network first, fall back to cache, then the offline page.
 * - Static assets, model weights (/models/*.onnx?v=…), ONNX runtime (/ort/) and OCR files (/tesseract/): cache first,
 *   so on-device features work offline after first use.
 * - Model metadata (/models/*.json): network first, so a new model version is picked up when online.
 * - /api/*: never cached (nothing about the user is stored server-side or in the SW cache).
 * - Family Plan push: the push says only "new item" (or "urgent"); the app fetches and decrypts it. The notification
 *   wording comes from the app in the user's language (message 'family-texts'), kept in a small cache entry.
 */
// v5: pack-scan fix — drops every cached OCR / ORT file and app chunk from earlier versions, so no phone keeps a stale copy.
// v6: real strips — blister side, embossed expiry code, Bangla brand matching.
const VERSION = 'v6';
const SHELL_CACHE = `nirapod-shell-${VERSION}`;
const TEXT_CACHE = 'nirapod-family-texts';
const ASSET_CACHE = `nirapod-assets-${VERSION}`;
const SHELL_PAGES = ['/bn', '/en', '/bn/emergency', '/en/emergency'];
const SHELL_FILES = [
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll(SHELL_FILES);
      const assets = new Set();
      for (const page of SHELL_PAGES) {
        try {
          const res = await fetch(page, { credentials: 'same-origin' });
          if (!res.ok) continue;
          await cache.put(page, res.clone());
          const html = await res.text();
          for (const m of html.matchAll(/\/_next\/static\/[^"'\s)]+/g)) assets.add(m[0]);
        } catch {
          /* offline during install — skip */
        }
      }
      const assetCache = await caches.open(ASSET_CACHE);
      await Promise.all([...assets].map((u) => assetCache.add(u).catch(() => undefined)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, ASSET_CACHE, TEXT_CACHE]);
      for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        try {
          const res = await fetch(req);
          if (res.ok) cache.put(url.pathname, res.clone());
          return res;
        } catch {
          const locale = url.pathname.startsWith('/en') ? '/en' : '/bn';
          return (
            (await cache.match(url.pathname)) ||
            (await cache.match(locale)) ||
            (await cache.match('/offline.html')) ||
            Response.error()
          );
        }
      })(),
    );
    return;
  }

  if (url.pathname.startsWith('/models/') && url.pathname.endsWith('.json')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSET_CACHE);
        try {
          const res = await fetch(req);
          if (res.ok) cache.put(req, res.clone());
          return res;
        } catch {
          return (await cache.match(req)) || Response.error();
        }
      })(),
    );
    return;
  }

  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/ort/') ||
    url.pathname.startsWith('/models/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/tesseract/') ||
    url.pathname.startsWith('/samples/') ||
    /\.(?:woff2?|png|svg|wasm|json|onnx|gz)$/.test(url.pathname)
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSET_CACHE);
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok && req.method === 'GET') cache.put(req, res.clone());
        return res;
      })(),
    );
  }
});

self.addEventListener('message', (event) => {
  const d = event.data;
  if (!d || d.type !== 'family-texts') return;
  const texts = { title: String(d.title || ''), body: String(d.body || ''), urgentTitle: String(d.urgentTitle || ''), urgentBody: String(d.urgentBody || '') };
  event.waitUntil(caches.open(TEXT_CACHE).then((c) => c.put('/__family-texts', new Response(JSON.stringify(texts)))));
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  event.waitUntil(
    (async () => {
      const hit = await (await caches.open(TEXT_CACHE)).match('/__family-texts');
      const texts = hit ? await hit.json() : { title: 'Nirapod', body: '', urgentTitle: 'Nirapod', urgentBody: '' };
      const urgent = data.urgent === true;
      for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'family-new' });
      await self.registration.showNotification(urgent ? texts.urgentTitle : texts.title, {
        body: urgent ? texts.urgentBody : texts.body,
        tag: urgent ? 'family-urgent' : 'family',
        renotify: urgent,
        requireInteraction: urgent,
        icon: '/icons/icon-192.png',
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (wins.length) {
        wins[0].postMessage({ type: 'family-new' });
        return wins[0].focus();
      }
      return self.clients.openWindow('/');
    })(),
  );
});
