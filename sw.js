/* Spellbound Chess: the offline helper (v1.11.0).
   - The page itself is always fetched fresh when there's a connection (so new versions arrive as before); the last
     copy is kept for when there isn't one.
   - Files with a version tag (?v=…) never change, so they're served from the phone once saved.
   - Other files of the game (Stockfish, the puzzles, icons) are served from the phone and refreshed in the background.
   - Nothing from other sites is kept (leaderboard, friends, counters), except the fonts.
   - v1.12.0: shows notifications (your move, challenges, the streak reminder); tapping one opens the game there.
   The cache's name carries the game's version; older caches are removed when a new version takes over. */
const V = new URL(self.location.href).searchParams.get('v') || '0';
const CACHE = 'spellbound-' + V;
const HOME = new URL('./index.html', self.location.href).href;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([HOME])).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('spellbound-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
// the page tells us which of its files it loaded before this helper was running, so they're saved for offline use too
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'warm' && Array.isArray(e.data.urls)) e.waitUntil(warm(e.data.urls.slice(0, 80)));
});
async function warm(urls) {
  const c = await caches.open(CACHE);
  for (const u of urls) {
    try {
      if (new URL(u).origin !== self.location.origin || (await c.match(u))) continue;
      const r = await fetch(u, { credentials: 'same-origin' });
      if (r.ok) await c.put(u, r);
    } catch (err) { /* offline or gone: skip */ }
  }
}
async function fromCache(req) { const c = await caches.open(CACHE); return c.match(req, { ignoreVary: true }); }
async function save(req, res) { if (res && res.ok && res.type !== 'opaque') { const c = await caches.open(CACHE); await c.put(req, res.clone()); } return res; }
async function cacheFirst(req) {
  const hit = await fromCache(req);
  return hit || save(req, await fetch(req));
}
async function staleWhileRevalidate(req, ev) {
  const hit = await fromCache(req);
  const fresh = fetch(req).then((res) => save(req, res)).catch(() => null);
  if (hit) { ev.waitUntil(fresh); return hit; }
  return (await fresh) || Response.error();
}
const SCOPE = new URL('./', self.location.href).pathname;
const isGame = (url) => url.pathname === SCOPE || url.pathname === SCOPE + 'index.html';   // the game's own page, not privacy.html etc.
async function page(req) {
  const game = isGame(new URL(req.url));
  try {
    const res = await (game ? Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 6000))]) : fetch(req));
    if (game && res.ok && res.type === 'basic') { const c = await caches.open(CACHE); await c.put(HOME, res.clone()); }
    return res;
  } catch (err) {
    if (!game) return (await caches.match(req)) || Response.error();
    return (await fromCache(HOME)) || (await caches.match(HOME)) || Response.error();
  }
}
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) e.respondWith(cacheFirst(req).catch(() => Response.error()));
    return;                                                   // leaderboard, friends, counters: always the network
  }
  if (req.mode === 'navigate') { e.respondWith(page(req)); return; }
  if (url.searchParams.has('check') || url.pathname.endsWith('/sw.js')) return;   // the version check always asks the site
  if (url.searchParams.has('v')) { e.respondWith(cacheFirst(req).catch(() => Response.error())); return; }
  e.respondWith(staleWhileRevalidate(req, e));
});

// v1.12.0 notifications: show what arrives; a tap opens (or focuses) the game at the right place
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch (err) { m = { title: 'Spellbound Chess', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'Spellbound Chess', {
    body: m.body || '', tag: m.tag || 'spellbound', renotify: true, icon: 'icon-192.png', badge: 'icon-192.png',
    data: { url: new URL(m.url || './', self.registration.scope).href },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find((c) => c.url.startsWith(self.registration.scope));
    if (w) { try { await w.navigate(url); } catch (err) { /* not ours to steer */ } return w.focus(); }
    return self.clients.openWindow(url);
  })());
});
