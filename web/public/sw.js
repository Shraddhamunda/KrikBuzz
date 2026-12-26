/**
 * Lets the app open with no connection. It stores the page and its files. The match
 * itself is stored by the page (see src/saved.ts), so live data never comes from here.
 */
const CACHE = 'krikbuzz-app';

/** Stores a page together with the scripts, styles and fonts it needs, then clears old ones. */
async function storeApp(response) {
  const cache = await caches.open(CACHE);
  const html = await response.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1]);
  for (const style of files.filter((file) => file.endsWith('.css'))) {
    const css = await (await fetch(style)).text();
    // The basic Latin fonts. Others are stored when a page first uses them.
    files.push(...[...css.matchAll(/url\(([^)]+latin-\d+[^)]+\.woff2)\)/g)].map((match) => match[1].replace(/["']/g, '')));
  }
  const missing = [];
  for (const file of new Set(files)) if (!(await cache.match(file))) missing.push(file);
  await cache.addAll(missing);
  // Last, so a half-finished update never replaces a working page.
  await cache.put('/', response);
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (/^\/assets\/.*\.(js|css)$/.test(pathname) && !files.includes(pathname)) await cache.delete(request);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(fetch('/', { cache: 'reload' }).then(storeApp).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;

  if (request.mode === 'navigate') {
    event.respondWith(openPage(event));
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(fromCacheFirst(request)); // these files never change once built
  } else {
    event.respondWith(fetch(request).catch(async () => (await caches.match(request)) ?? Response.error()));
  }
});

/** The newest page when online, the stored one when offline or when the server is too slow. */
async function openPage(event) {
  try {
    const response = await fetch(event.request, { signal: AbortSignal.timeout(6000) });
    if (response.ok) {
      event.waitUntil(storeApp(response.clone()).catch(() => {}));
      return response;
    }
    return (await caches.match('/')) ?? response;
  } catch {
    return (await caches.match('/')) ?? Response.error();
  }
}

async function fromCacheFirst(request) {
  const stored = await caches.match(request);
  if (stored) return stored;
  const response = await fetch(request);
  if (response.ok) await (await caches.open(CACHE)).put(request, response.clone());
  return response;
}
