// Checks that every outside source the app depends on still answers with real data, each time the GitHub job runs.
// Writes site/data/health.json for the app's Sources page, and sends one ntfy push when a source has failed
// two runs in a row (about 80 minutes), and one when it works again. Remembers that in the history branch.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const OUT = new URL('../site/data/health.json', import.meta.url);
const DATA = (f) => JSON.parse(readFileSync(new URL(`../site/data/${f}`, import.meta.url), 'utf8'));
const STATE = process.env.HEALTH_STATE || 'history/source-health.json';
const TOPIC = process.env.NTFY_TOPIC;
const APP = 'https://cproden01.github.io/pass-report/#sources';
const UA = { 'User-Agent': 'PassReport (github.com/cproden01/pass-report)', Accept: 'application/json, application/geo+json' };
const get = async (u) => { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
const need = (ok, why) => { if (!ok) throw new Error(why); };
const day = (t) => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');

// [name, what it feeds in the app, check] : a check throws with a short reason when the answer is missing or empty
const CHECKS = [
  ['ODOT TripCheck', 'Oregon road reports, cameras and closures', () => {
    const d = DATA('oregon-roads.json');
    const e = d.errors || [], code = [...new Set(e.map((x) => (/HTTP \d+/.exec(x) || ['no answer'])[0]))].join(', ');
    need(!e.length, `${e.length >= 5 ? 'it refused every request' : `${e.length} of 5 lists could not be read`} (${code})`); need(d.reports?.length > 20, `only ${d.reports?.length || 0} road reports`);
  }],
  ['WSDOT pass reports', 'Snoqualmie Pass conditions', async () => {
    const d = await get('https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation/TravelInfoMtPassReports/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=json');
    need(d.features?.length > 3, 'no pass reports in the answer');
  }],
  ['DriveBC', 'British Columbia road reports and closures', () => {
    let d; try { d = DATA('bc-roads.json'); } catch { need(false, 'no road reports'); }
    need(d.events?.length > 5, `only ${d.events?.length || 0} road events`); need(Date.now() - d.at < 2 * 3600e3, 'could not be read for over 2 hours');
  }],
  ['National Weather Service', 'forecasts, alerts, observations', async () => {
    const d = await get('https://api.weather.gov/points/43.5895,-122.0336');
    need(d.properties?.forecastHourly, 'no forecast link for Willamette Pass');
    const h = await get(d.properties.forecastHourly);
    need(h.properties?.periods?.length > 24, 'hourly forecast is empty');
  }],
  // visitors read the copy this job collects (fetch-models.mjs), so what counts is how old that copy is, not one test request
  ['Open-Meteo', 'weather models, snow and rain amounts', () => {
    let ix; try { ix = DATA('om/index.json'); } catch { need(false, 'the shared copy is missing'); }
    const hours = { meteo: 4, ens: 12, air: 24 }, all = Object.values(ix.places || {}).flatMap(Object.entries), old = all.filter(([k, at]) => Date.now() - at > (hours[k] || 8) * 3600e3);
    need(all.length > 300, 'the shared copy is missing most places'); need(old.length < all.length * 0.1, `the shared copy is too old for ${old.length} of ${all.length} forecasts`);
  }],
  ['Avalanche centers', 'avalanche danger (NWAC, COAC)', async () => {
    const d = await get('https://api.avalanche.org/v2/public/products/map-layer');
    need(d.features?.length > 20, 'no forecast zones in the answer');
  }],
  ['SNOTEL (USDA)', 'measured snow depth', async () => {
    const t = Date.now(), f = (x) => new Date(x).toISOString().slice(0, 10);
    const d = await get(`https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=672:WA:SNTL&elements=SNWD&duration=DAILY&beginDate=${f(t - 4 * 864e5)}&endDate=${f(t)}`);
    need(d?.[0]?.data?.[0]?.values?.some((v) => v.value != null), 'no readings in the last 4 days');
  }],
  ['Ski area cameras', 'Mountain cameras card', () => {
    let d; try { d = DATA('mtcams.json'); } catch { need(false, 'the camera list is missing'); }
    const gone = d.resorts.filter((r) => !r.cams.length && r.id !== 'skibowl').map((r) => r.name); need(!gone.length, `no cameras found for ${gone.join(', ')}`);
  }],
  ['NOAA tides', 'Greenbank tide table and Seattle surge', async () => {
    const d = await get(`https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&station=9447883&begin_date=${day(Date.now())}&range=24&datum=MLLW&interval=hilo&units=english&time_zone=gmt&format=json&application=pass-report`);
    need(d.predictions?.length >= 2, d.error?.message || 'no tide predictions');
  }],
  ...(() => { try { const d = DATA('ski.json'); return ['hoodoo', 'timberline', 'willamette', 'summit'].map((id) => {
    const r = d.resorts?.find((x) => x.id === id), name = r?.name || id;
    return [`${name} snow report`, 'Ski area snow reports card', () => {
      const e = d.errors?.find((x) => x.startsWith(`${name}:`));
      need(!e && r && !r.stale, e ? e.slice(name.length + 2) : 'not read');
    }];
  }); } catch { return [['Ski area snow reports', 'Ski area snow reports card', () => need(false, 'ski.json missing')]]; } })(),
];

const now = Date.now(), results = [];
for (const [name, feeds, check] of CHECKS) {
  try { await check(); results.push({ name, feeds, ok: true }); }
  catch (e) { results.push({ name, feeds, ok: false, why: String(e.name === 'TimeoutError' ? 'no answer in 20 seconds' : e.message === 'fetch failed' ? 'could not connect' : e.message).slice(0, 200) }); }
}

// two failures in a row before a push (one blip is common); one push down, one push back
const before = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { sources: {} };
const st = before.sources || {}, pushes = [], downNow = [];
for (const r of results) {
  const s = st[r.name] || { fails: 0 };
  if (r.ok) { if (s.sent) pushes.push(`✓ ${r.name} is working again.`); st[r.name] = { fails: 0 }; continue; }
  s.fails += 1; s.since ||= now; s.why = r.why;
  if (s.fails >= 2 && !s.sent) { pushes.push(`✗ ${r.name} isn't working (${r.why}). Affects: ${r.feeds}.`); downNow.push(s); }
  st[r.name] = s; r.since = s.since; r.fails = s.fails;
}
const hour = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(Date.now()), night = hour >= 21 || hour < 7; // at night, without a sound
if (pushes.length && TOPIC) {
  try {
    const res = await fetch(`https://ntfy.sh/${encodeURIComponent(TOPIC)}`, { method: 'POST', body: pushes.join('\n'),
      headers: { Title: 'Pass Report: data source', Priority: night ? '2' : '3', Tags: pushes.some((p) => p.startsWith('✗')) ? 'warning' : 'white_check_mark', Click: APP } });
    if (res.ok) downNow.forEach((s) => { s.sent = now; }); // otherwise it tries again next run
  } catch (e) { console.log('ntfy failed', e.message); }
}
// the daily in-browser check of the app itself (scripts/audit-site.mjs, run by audit.yml), passed on to the Sources page
let audit = null;
try { const a = JSON.parse(readFileSync('history/audit.json', 'utf8')); audit = { at: a.at, checks: a.checks, problems: (a.problems || []).slice(0, 12), more: Math.max(0, (a.problems || []).length - 12), notes: (a.notes || []).filter((n) => /Open-Meteo/.test(n)).length ? ['The Open-Meteo cards were skipped: Open-Meteo was refusing GitHub\'s shared address that day.'] : [] }; } catch {}
writeFileSync(OUT, JSON.stringify({ at: now, results, audit }));
if (existsSync('history')) writeFileSync(STATE, JSON.stringify({ at: now, sources: st }, null, 1));
console.log('health:', results.map((r) => `${r.name} ${r.ok ? 'ok' : `FAIL (${r.why})`}`).join(' | '), pushes.length ? `pushed ${pushes.length}` : '');
