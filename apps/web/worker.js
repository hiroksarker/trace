// Lets Trace open without a connection. The build (worker.ts) puts in this version's files and writes sw.js.
// It only looks after the app's own files: the API's answers are kept by src/offline.
const VERSION = '__VERSION__';
const FILES = __FILES__;
const CACHE = `trace-app-${VERSION}`;

self.addEventListener('install', (e) => e.waitUntil(install()));
async function install() {
  const cache = await caches.open(CACHE);
  // File names change with their content, so what the last version had doesn't have to be downloaded again.
  await Promise.all(FILES.map(async (path) => {
    const have = path !== '/' && (await caches.match(path, { ignoreVary: true }));
    await cache.put(path, have || (await fresh(path)));
  }));
  await self.skipWaiting();
}
async function fresh(path) {
  const res = await fetch(path, { cache: path === '/' ? 'reload' : 'default' });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res;
}

self.addEventListener('activate', (e) => e.waitUntil(activate()));
async function activate() {
  // A tab left open may still ask for the last version's files, so those stay until the next one.
  const old = (await caches.keys()).filter((k) => k.startsWith('trace-app-') && k !== CACHE);
  await Promise.all(old.slice(0, -1).map((k) => caches.delete(k)));
  await self.clients.claim();
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || /^\/(v1|mqtt|health)\b/.test(url.pathname)) return;
  if (e.request.mode === 'navigate') e.respondWith(page());
  else if (url.pathname.startsWith('/assets/')) e.respondWith(asset(e.request));
  else e.respondWith(fetch(e.request).catch(async (err) => (await caches.match(url.pathname, { ignoreVary: true })) ?? Promise.reject(err)));
});

/** The newest page when the server answers in a few seconds, else the one from this device. */
async function page() {
  try {
    const res = await fetch('/', { signal: AbortSignal.timeout(4000), cache: 'no-cache' });
    if (res.ok) return res;
  } catch {
    // Offline, or too slow.
  }
  return (await caches.match('/', { cacheName: CACHE, ignoreVary: true })) ?? fetch('/');
}

async function asset(request) {
  // File names change with their content, so what the request looked like doesn't matter.
  const have = await caches.match(request, { ignoreVary: true });
  if (have) return have;
  const res = await fetch(request);
  if (res.ok) (await caches.open(CACHE)).put(request, res.clone());
  return res;
}

// The first visit loads the language and fonts before this file runs, so the page says which it used.
self.addEventListener('message', (e) => {
  if (!Array.isArray(e.data)) return;
  e.waitUntil(caches.open(CACHE).then((cache) => Promise.all(e.data.map(async (path) => {
    if (typeof path === 'string' && path.startsWith('/assets/') && !(await cache.match(path, { ignoreVary: true }))) await cache.put(path, await fresh(path)).catch(() => undefined);
  }))));
});
