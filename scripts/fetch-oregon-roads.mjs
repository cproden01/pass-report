// Copies ODOT TripCheck's statewide map data (crew road reports, road weather stations,
// incidents and closures) into site/data/oregon-roads.json. These are the public files the
// TripCheck map itself loads; browsers can't read them from another site, so this runs in
// GitHub Actions on the same schedule as fetch-oregon.mjs.
import { writeFile, mkdir } from 'node:fs/promises';

const BASE = 'https://tripcheck.com/Scripts/map/data/';
const OUT = new URL('../site/data/oregon-roads.json', import.meta.url);
const UA = { 'User-Agent': 'pass-report-personal-app (GitHub Actions)' };

async function layer(name) {
  const r = await fetch(`${BASE}${name}.js?t=${Date.now()}`, { headers: UA, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return (await r.json()).features || [];
}
// Web Mercator (EPSG:3857) to lat/lon
const toLL = (g) => (g && g.x != null ? { lat: +(Math.atan(Math.exp(g.y / 6378137)) * 360 / Math.PI - 90).toFixed(5), lon: +(g.x / 6378137 * 180 / Math.PI).toFixed(5) } : {});
const clean = (s) => String(s ?? '').replace(/<No Restriction>/gi, 'No restriction').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const n = (s) => { const v = parseFloat(s); return isNaN(v) ? null : v; };

const out = { source: 'ODOT TripCheck map data', fetched: new Date().toISOString(), reports: [], stations: [], incidents: [], errors: [] };

try {
  out.reports = (await layer('rw')).filter((f) => f.attributes.activeReport).map((f) => {
    const a = f.attributes;
    return {
      name: a.locationName, hwy: a.linkName, mp: [a.linkStartMP, a.linkEndMP], ...toLL(f.geometry),
      chains: clean(a.chainRestrictionDesc), commercial: clean(a.commercialRestrictionDesc),
      pavement: clean(a.pavementConditionDesc), weather: clean(a.weatherConditionDesc),
      temp: a.tempCurr, snowDepth: a.snowDepth, newSnow: a.snowfall, note: clean(a.furtherText),
      updated: a.entryTime, expires: a.expirationTime,
      zones: (a.snowZones || []).filter((z) => z.active !== false).map((z) => clean(z.description)),
    };
  });
} catch (e) { out.errors.push(e.message); }

try {
  // every ODOT road camera: title, image file (served at tripcheck.com/RoadCams/cams/<file>) and place
  out.cams = (await layer('cctvinventory')).map((f) => f.attributes).filter((a) => a.latitude && a.filename)
    .map((a) => ({ t: clean(a.title), f: a.filename, lat: +a.latitude.toFixed(5), lon: +a.longitude.toFixed(5) }));
} catch (e) { out.errors.push(`cameras: ${e.message}`); }

try {
  out.stations = (await layer('RWIS')).map((f) => f.attributes).filter((a) => a.latitude && a.opStatus !== 'Inactive').map((a) => ({
    name: a.tripcheckName || a.locationName, lat: a.latitude, lon: a.longitude, temp: n(a.currTemp), road: n(a.roadTemp),
    wind: clean(`${a.windDirection || ''} ${a.windSpeed || ''}`), gust: n(a.windSpeedGust), vis: clean(a.visibility), updated: a.updateTime,
  }));
} catch (e) { out.errors.push(e.message); }

for (const name of ['INCD', 'EVENT']) {
  try {
    for (const f of await layer(name)) {
      const a = f.attributes;
      if (a.startLatitude == null) continue;
      out.incidents.push({
        type: a.eventTypeName, sub: a.eventSubTypeName, severity: a.odotSeverityDescript, route: a.route,
        where: clean(a.beginMarker || a.locationName), text: clean(a.comments), lat: a.startLatitude, lon: a.startLongitude,
        closed: /^closure/i.test(a.odotSeverityDescript || ''), seasonal: /seasonal/i.test(a.odotSeverityDescript || ''),
        updated: a.lastUpdated,
      });
    }
  } catch (e) { out.errors.push(e.message); }
}

await mkdir(new URL('.', OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(out));
console.log(`Wrote ${out.reports.length} road reports, ${out.stations.length} stations, ${out.incidents.length} incidents`, out.errors.join('; '));
if (!out.reports.length) process.exit(1);
