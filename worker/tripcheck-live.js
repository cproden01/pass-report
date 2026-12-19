// Cloudflare Worker: serves ODOT TripCheck's statewide map data (crew road reports, road sensors,
// incidents) to the Pass Report app live, with the cross-site permission browsers need.
// Same output as scripts/fetch-oregon-roads.mjs. Cached for 2 minutes so TripCheck sees at most
// one request per file per 2 minutes, however many people use the app.
const BASE = 'https://tripcheck.com/Scripts/map/data/';
const ALLOW = ['https://cproden01.github.io', 'http://localhost:8765'];

const toLL = (g) => (g && g.x != null ? { lat: +(Math.atan(Math.exp(g.y / 6378137)) * 360 / Math.PI - 90).toFixed(5), lon: +(g.x / 6378137 * 180 / Math.PI).toFixed(5) } : {});
const clean = (s) => String(s ?? '').replace(/<No Restriction>/gi, 'No restriction').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const n = (s) => { const v = parseFloat(s); return isNaN(v) ? null : v; };

async function layer(name, ctx) {
  const r = await fetch(`${BASE}${name}.js`, { headers: { 'User-Agent': 'pass-report-personal-app (Cloudflare Worker)' }, cf: { cacheTtl: 120, cacheEverything: true } });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return (await r.json()).features || [];
}

async function build(ctx) {
  const out = { source: 'ODOT TripCheck map data (live)', fetched: new Date().toISOString(), reports: [], stations: [], incidents: [], errors: [] };
  const [rw, rwis, incd, ev] = await Promise.allSettled(['rw', 'RWIS', 'INCD', 'EVENT'].map((x) => layer(x, ctx)));
  if (rw.status === 'fulfilled') out.reports = rw.value.filter((f) => f.attributes.activeReport).map((f) => {
    const a = f.attributes;
    return { name: a.locationName, hwy: a.linkName, mp: [a.linkStartMP, a.linkEndMP], ...toLL(f.geometry),
      chains: clean(a.chainRestrictionDesc), commercial: clean(a.commercialRestrictionDesc), pavement: clean(a.pavementConditionDesc),
      weather: clean(a.weatherConditionDesc), temp: a.tempCurr, snowDepth: a.snowDepth, newSnow: a.snowfall, note: clean(a.furtherText),
      updated: a.entryTime, expires: a.expirationTime, zones: (a.snowZones || []).filter((z) => z.active !== false).map((z) => clean(z.description)) };
  }); else out.errors.push(String(rw.reason));
  if (rwis.status === 'fulfilled') out.stations = rwis.value.map((f) => f.attributes).filter((a) => a.latitude && a.opStatus !== 'Inactive').map((a) => ({
    name: a.tripcheckName || a.locationName, lat: a.latitude, lon: a.longitude, temp: n(a.currTemp), road: n(a.roadTemp),
    wind: clean(`${a.windDirection || ''} ${a.windSpeed || ''}`), gust: n(a.windSpeedGust), vis: clean(a.visibility), updated: a.updateTime }));
  for (const x of [incd, ev]) if (x.status === 'fulfilled') for (const f of x.value) {
    const a = f.attributes;
    if (a.startLatitude == null) continue;
    out.incidents.push({ type: a.eventTypeName, sub: a.eventSubTypeName, severity: a.odotSeverityDescript, route: a.route,
      where: clean(a.beginMarker || a.locationName), text: clean(a.comments), lat: a.startLatitude, lon: a.startLongitude,
      closed: /^closure/i.test(a.odotSeverityDescript || ''), seasonal: /seasonal/i.test(a.odotSeverityDescript || ''), updated: a.lastUpdated });
  }
  return out;
}

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('Origin') || '';
    const cors = { 'Access-Control-Allow-Origin': ALLOW.includes(origin) ? origin : ALLOW[0], 'Vary': 'Origin' };
    if (req.method === 'OPTIONS') return new Response(null, { headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } });
    const url = new URL(req.url);
    if (url.pathname !== '/oregon-roads.json') return new Response('Not found', { status: 404, headers: cors });
    const cache = caches.default, key = new Request(`${url.origin}/oregon-roads.json`);
    let res = await cache.match(key);
    if (!res) {
      const body = JSON.stringify(await build(ctx));
      res = new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=120' } });
      ctx.waitUntil(cache.put(key, res.clone()));
    }
    return new Response(res.body, { headers: { ...Object.fromEntries(res.headers), ...cors } });
  },
};
