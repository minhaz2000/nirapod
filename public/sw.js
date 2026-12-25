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
// v7: family notification tap opens the item (voice plays); push carries item id + kind.
// v6: real strips — blister side, embossed expiry code, Bangla brand matching.
const VERSION = 'v7';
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
  const str = (v) => String(v || '').slice(0, 200);
  const texts = {
    title: str(d.title),
    body: str(d.body),
    urgentTitle: str(d.urgentTitle),
    urgentBody: str(d.urgentBody),
    voiceBody: str(d.voiceBody),
    messageBody: str(d.messageBody),
    open: str(d.open),
    locale: d.locale === 'en' ? 'en' : 'bn',
  };
  event.waitUntil(caches.open(TEXT_CACHE).then((c) => c.put('/__family-texts', new Response(JSON.stringify(texts)))));
});

/** Where a tap on a family notification goes: the Family page, opening that item (and playing it if it is a voice). */
function familyUrl(locale, id) {
  const base = `/${locale === 'en' ? 'en' : 'bn'}/family`;
  return id && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? `${base}?item=${encodeURIComponent(id)}` : base;
}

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
      const texts = hit ? await hit.json() : { title: 'Nirapod', body: '', urgentTitle: 'Nirapod', urgentBody: '', locale: 'bn' };
      const urgent = data.urgent === true;
      const id = typeof data.id === 'string' ? data.id : '';
      const kind = typeof data.k === 'string' ? data.k : '';
      for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'family-new' });
      const body = urgent ? texts.urgentBody : kind === 'voice' && texts.voiceBody ? texts.voiceBody : kind === 'message' && texts.messageBody ? texts.messageBody : texts.body;
      await self.registration.showNotification(urgent ? texts.urgentTitle : texts.title, {
        body,
        tag: urgent ? 'family-urgent' : id ? `family-${id}` : 'family',
        renotify: urgent,
        requireInteraction: urgent,
        icon: '/icons/icon-192.png',
        data: { url: familyUrl(texts.locale, id), id, kind },
        actions: [{ action: 'open', title: texts.open || (texts.locale === 'en' ? 'Open' : 'খুলুন') }],
      });
    })(),
  );
});

/**
 * Tap on a notification or on its "Open" button: close it, then bring the app to the item. An open app window is
 * focused, moved to the Family page and told which item to open; otherwise a new window opens the deep link.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/bn/family';
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const win = wins.find((w) => new URL(w.url).pathname.includes('/family')) || wins[0];
      if (win) {
        let target = win;
        try {
          target = (await win.focus()) || win;
        } catch {
          /* focus can be refused; the message still opens the item */
        }
        if (!new URL(target.url).pathname.includes('/family') && 'navigate' in target) {
          try {
            return await target.navigate(url);
          } catch {
            /* not controlled by this worker: fall through to the message */
          }
        }
        target.postMessage({ type: 'family-open', id: data.id || '', kind: data.kind || '' });
        return;
      }
      return self.clients.openWindow(url);
    })(),
  );
});
