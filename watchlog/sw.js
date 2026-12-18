// Makes Watchlog open without internet. The app's own files are kept in a
// cache; when online, fresh copies are fetched first so updates show up on
// their own. Requests to other sites are never touched here.

const CACHE = 'watchlog-app-v6';
const FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/app.js',
  'js/add.js',
  'js/db.js',
  'js/detail.js',
  'js/github.js',
  'js/icons.js',
  'js/importer.js',
  'js/install.js',
  'js/links.js',
  'js/lock.js',
  'js/lookup.js',
  'js/merge.js',
  'js/model.js',
  'js/netflix.js',
  'js/passkey.js',
  'js/posters.js',
  'js/resolve.js',
  'js/settings.js',
  'js/share.js',
  'js/sheet.js',
  'js/store.js',
  'js/sync.js',
  'js/util.js',
  'js/vault.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await Promise.race([fetch(request), timeout(4000)]);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    if (request.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
    return Response.error();
  }
}

// Something shared to Watchlog arrives as a page address with the shared words
// in it. Answer it from the cache so those words never reach the web server.
async function sharePage() {
  const scope = self.registration.scope;
  return (await caches.match(new URL('index.html', scope).href))
    || (await caches.match(scope))
    || fetch(scope);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.includes('/__gh/')) return;
  if (request.mode === 'navigate' && /\/share-target\/?$/.test(url.pathname)) {
    event.respondWith(sharePage());
    return;
  }
  event.respondWith(networkFirst(request));
});
