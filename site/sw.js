// Pass Report offline copy. Pages and data come from the network first; with no signal
// (a dead zone on the pass) the last good copy is served, marked with the time it was saved.
const SHELL = 'shell-v123', DATA = 'data-v1';
const FILES = ['./', 'index.html', 'app.js', 'style.css', 'mountains.js', 'map3d.js', 'data/snotel-stations.json', 'data/oregon-roads.json', 'data/oregon-passes.json', 'data/routes.json', 'data/tide-stations.json', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css'];
const KEEP_DAYS = 4;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL), data = await caches.open(DATA);
    await Promise.all(FILES.map(async (f) => { const res = await fetch(f, { cache: 'no-cache' }); if (res.ok) await (f.includes('data/') ? data : shell).put(new URL(f, location).href, f.includes('data/') ? await stamp(res) : res); }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (![SHELL, DATA].includes(k)) await caches.delete(k);
    const c = await caches.open(DATA);
    for (const req of await c.keys()) { const r = await c.match(req); if (Date.now() - +(r?.headers.get('x-saved-at') || 0) > KEEP_DAYS * 864e5) await c.delete(req); }
    await self.clients.claim();
  })());
});

// outside requests that carry the time in the address (observations since 27 h ago, SNOTEL from 4 days ago…) are saved
// without it, so the newest copy is what comes back offline, whatever time it is now
const TIME_PARAMS = ['start', 'end', 'sdate', 'edate', 'beginDate', 'endDate', 'start_date', 'end_date', 'begin_date', 't'];
function dataKey(url) {
  const u = new URL(url); let cut = false;
  for (const k of TIME_PARAMS) if (u.searchParams.has(k)) { u.searchParams.delete(k); cut = true; }
  return cut ? new Request(u.href) : null;
}
// Open-Meteo's free plan has a daily limit per internet address (shared by everyone in the house) and its models only
// update every hour or more, so an answer is reused for 30 minutes instead of being asked for on every 10-minute reload
const OM_REUSE = 30 * 60e3;
const isOM = (url) => /(^|\.)open-meteo\.com$/.test(url.hostname);
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);
async function stamp(res) {
  const h = new Headers(res.headers); h.set('x-saved-at', String(Date.now()));
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: h });
}
async function fromCache(cacheName, req, opts) {
  const hit = await caches.match(req, { cacheName, ...opts });
  if (!hit) return null;
  const h = new Headers(hit.headers); 
  return new Response(await hit.blob(), { status: hit.status, statusText: hit.statusText, headers: h });
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || req.destination === 'image' || /claude\.ai$/.test(url.hostname) || /(^|\.)(nationalmap\.gov|openfreemap\.org|eox\.at)$|^s3\.amazonaws\.com$/.test(url.hostname) /* map tiles go straight through */) return;
  const same = url.origin === location.origin;
  const isData = same ? url.pathname.includes('/data/') : true;
  const cacheName = same && !isData ? SHELL : DATA;
  const key = same ? new Request(url.origin + url.pathname) : dataKey(req.url) || req; // our own files: ignore ?t= cache busters
  e.respondWith((async () => {
    if (isOM(url)) {
      const hit = await fromCache(DATA, key, { ignoreVary: true }), age = Date.now() - +(hit?.headers.get('x-saved-at') || 0);
      if (hit && age >= 0 && age < OM_REUSE) { const h = new Headers(hit.headers); h.delete('x-saved-at'); return new Response(await hit.blob(), { status: hit.status, headers: h }); }
    }
    try {
      const res = await withTimeout(fetch(req), same && !isData ? 6000 : 14000);
      if (res.ok && (res.type === 'basic' || res.type === 'cors')) {
        const ct = res.headers.get('content-type') || '';
        if (!isData || /json|text|xml/.test(ct)) { const copy = await stamp(res.clone()); (await caches.open(cacheName)).put(key, copy); }
      }
      // refused (over a limit) or broken on their side: the last good copy, marked as saved, beats an error
      if (!same && (res.status === 429 || res.status >= 500)) { const old = await fromCache(DATA, key, { ignoreVary: true }); if (old) return old; }
      return res;
    } catch (err) {
      // the page files themselves aren't "saved data": serve them without the offline mark
      if (same && !isData) { const hit = await caches.match(key, { cacheName: SHELL }) || await caches.match(new Request(url.origin + url.pathname.replace(/[^/]*$/, 'index.html')), { cacheName: SHELL }); if (hit) return hit; }
      const old = await fromCache(DATA, key, { ignoreVary: true });
      if (old) return old;
      throw err;
    }
  })());
});
