// Copies ODOT TripCheck's statewide map data (crew road reports, road weather stations,
// incidents and closures) into site/data/oregon-roads.json. These are the public files the
// TripCheck map itself loads; browsers can't read them from another site, so this runs in
// GitHub Actions on the same schedule as fetch-oregon.mjs.
import { writeFile, mkdir } from 'node:fs/promises';

const BASE = 'https://tripcheck.com/Scripts/map/data/';
const OUT = new URL('../site/data/oregon-roads.json', import.meta.url);
const LIVE = 'https://cproden01.github.io/pass-report/data/oregon-roads.json'; // the copy that is live now, kept when ODOT refuses
const UA = { 'User-Agent': 'pass-report-personal-app (GitHub Actions)' };

let waits = [5, 20]; // seconds between tries, shared by all layers so a refusal isn't asked about over and over
async function layer(name) {
  for (;;) {
    try {
      const r = await fetch(`${BASE}${name}.js?t=${Date.now()}`, { headers: UA, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()).features || [];
    } catch (e) {
      if (!waits.length) throw new Error(`${name}: ${e.name === 'TimeoutError' ? 'no answer in 30 seconds' : e.message}`);
      await new Promise((ok) => setTimeout(ok, waits.shift() * 1000));
    }
  }
}
// Web Mercator (EPSG:3857) to lat/lon
const toLL = (g) => (g && g.x != null ? { lat: +(Math.atan(Math.exp(g.y / 6378137)) * 360 / Math.PI - 90).toFixed(5), lon: +(g.x / 6378137 * 180 / Math.PI).toFixed(5) } : {});
const clean = (s) => String(s ?? '').replace(/<No Restriction>/gi, 'No restriction').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const n = (s) => { const v = parseFloat(s); return isNaN(v) ? null : v; };

const now = new Date().toISOString();
const out = { source: 'ODOT TripCheck map data', fetched: now, reports: [], cams: [], stations: [], incidents: [], errors: [], at: {} };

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

// A part that couldn't be read keeps the copy that is live now, with the time it was really read (`at`), instead of going empty.
// Jan 1 2027: one refusal (HTTP 403) emptied all of Oregon's reports and closures until the next run.
const bad = { reports: /^rw:/, cams: /^cameras:/, stations: /^RWIS:/, incidents: /^(INCD|EVENT):/ };
const failed = Object.keys(bad).filter((k) => out.errors.some((e) => bad[k].test(e)) || (k !== 'incidents' && !out[k].length));
for (const k of Object.keys(bad)) out.at[k] = failed.includes(k) ? null : now;
if (failed.length) {
  try {
    const r = await fetch(`${LIVE}?t=${Date.now()}`, { headers: UA, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const prev = await r.json();
    for (const k of failed) {
      const at = prev.at ? prev.at[k] : prev.errors?.some((e) => bad[k].test(e)) ? null : prev.fetched;
      if (!at || !prev[k]) continue;
      out[k] = prev[k]; out.at[k] = at;
    }
  } catch (e) { console.log(`no last copy (${e.message})`); }
  out.fetched = Object.values(out.at).filter(Boolean).sort()[0] || now;
  console.log('kept from the last copy:', failed.map((k) => `${k} (${out.at[k] || 'none'})`).join(', '));
}

await mkdir(new URL('.', OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(out));
console.log(`Wrote ${out.reports.length} road reports, ${out.stations.length} stations, ${out.incidents.length} incidents`, out.errors.join('; '));
if (!out.reports.length) process.exit(1);
