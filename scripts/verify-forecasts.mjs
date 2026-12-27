// Forecast scorecard. Once a day it saves what each source forecast for the next 3 days at a set of
// SNOTEL snow sensors, then checks old forecasts against what those sensors measured.
// History lives on the "history" branch (HISTORY_DIR); the summary goes to site/data/verify.json.
import { readFile, writeFile, appendFile, mkdir } from 'node:fs/promises';

const HIST = process.env.HISTORY_DIR || 'history';
const LOG = `${HIST}/forecasts.jsonl`;
const OUT = new URL('../site/data/verify.json', import.meta.url);
const UA = { 'User-Agent': 'pass-report-personal-app (GitHub Actions)' };
const TZ = 'America/Los_Angeles';
// Forecasts are made for the sensor's own spot and elevation, so they can be compared fairly.
const STATIONS = [
  { id: '388:OR:SNTL', name: 'Cascade Summit', near: 'Willamette Pass', lat: 43.5904, lon: -122.0601, ft: 5100 },
  { id: '526:OR:SNTL', name: 'Hogg Pass', near: 'Santiam Pass / Hoodoo', lat: 44.4204, lon: -121.8565, ft: 4800 },
  { id: '651:OR:SNTL', name: 'Mt Hood Test Site', near: 'Mt Hood', lat: 45.321, lon: -121.7158, ft: 5380 },
  { id: '815:OR:SNTL', name: 'Three Creeks Meadow', near: 'Central Oregon', lat: 44.1442, lon: -121.641, ft: 5680 },
  { id: '672:WA:SNTL', name: 'Olallie Meadows', near: 'Snoqualmie Pass', lat: 47.3741, lon: -121.4421, ft: 4010 },
  { id: '791:WA:SNTL', name: 'Stevens Pass', near: 'Stevens Pass', lat: 47.7461, lon: -121.0929, ft: 3940 },
];
const MODELS = { gfs_seamless: 'GFS', ecmwf_ifs025: 'ECMWF', gem_seamless: 'GEM', icon_seamless: 'ICON', ncep_nbm_conus: 'NBM' };
// On trial: scored here only, not used in the app's forecasts until it proves itself at these sensors.
// Asked for in its own request, so a problem with it can't knock out the other models' scores.
const TRIAL = { ecmwf_aifs025_single: 'ECMWF AI (trial)' };

const getJSON = async (url, h = {}) => {
  const r = await fetch(url, { headers: { ...UA, ...h }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
};
const dayKey = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
const addDays = (k, n) => { const d = new Date(`${k}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const slr = (tF) => { const T = [[36, 5], [34, 6], [32, 8], [28, 10], [24, 12], [20, 14], [14, 15]];
  if (tF >= 36) return 5; for (let i = 1; i < T.length; i++) if (tF >= T[i][0]) { const [a, x] = T[i - 1], [b, y] = T[i]; return y + (x - y) * (tF - b) / (a - b); } return 15; };
const durH = (s) => { const m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?)?/.exec(s || ''); return m ? (+(m[1] || 0)) * 24 + (+(m[2] || 0)) || 1 : 1; };

async function forecastsFor(st, days) {
  const rows = [];
  // NWS forecasters' gridded forecast
  try {
    const geo = { Accept: 'application/geo+json' };
    const pt = await getJSON(`https://api.weather.gov/points/${st.lat},${st.lon}`, geo);
    const g = (await getJSON(pt.properties.forecastGridData, geo)).properties;
    const sum = (series) => { const by = {}; for (const { validTime, value } of series?.values || []) {
      if (value == null) continue; const [t0, d] = validTime.split('/'); const n = durH(d), start = new Date(t0).getTime();
      for (let i = 0; i < n; i++) { const k = dayKey(start + i * 3600e3); by[k] = (by[k] || 0) + value / n / 25.4; } } return by; };
    const q = sum(g.quantitativePrecipitation), sn = sum(g.snowfallAmount);
    for (const k of days) if (k in q) rows.push({ src: 'NWS', day: k, prec: +q[k].toFixed(2), snow: k in sn ? +sn[k].toFixed(1) : null });
  } catch (e) { console.log('NWS', st.name, e.message); }
  // Models via Open-Meteo, at the sensor's elevation
  for (const set of [MODELS, TRIAL]) {
    try {
      const d = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${st.lat}&longitude=${st.lon}&elevation=${Math.round(st.ft / 3.28084)}&timezone=${TZ}&precipitation_unit=inch&temperature_unit=fahrenheit&forecast_days=5&daily=precipitation_sum,snowfall_sum&hourly=snowfall_water_equivalent,temperature_2m&models=${Object.keys(set).join(',')}`);
      const one = Object.keys(set).length === 1;
      const key = (v, m) => (one && d.hourly[v] !== undefined ? v : `${v}_${m}`), dkey = (v, m) => (one && d.daily[v] !== undefined ? v : `${v}_${m}`);
      for (const [m, name] of Object.entries(set)) {
        const by = {};
        const swe = d.hourly[key('snowfall_water_equivalent', m)], tmp = d.hourly[key('temperature_2m', m)];
        if (swe) d.hourly.time.forEach((tm, i) => { if (swe[i + 1] != null) by[tm.slice(0, 10)] = (by[tm.slice(0, 10)] || 0) + swe[i + 1] * slr(tmp?.[i] ?? 32); });
        d.daily.time.forEach((k, i) => {
          const prec = d.daily[dkey('precipitation_sum', m)]?.[i];
          if (!days.includes(k) || prec == null) return;
          rows.push({ src: name, day: k, prec: +prec.toFixed(2), snow: m === 'ncep_nbm_conus' ? d.daily[dkey('snowfall_sum', m)]?.[i] ?? null : by[k] != null ? +by[k].toFixed(1) : null });
        });
      }
    } catch (e) { console.log('Open-Meteo', st.name, Object.keys(set).join(','), e.message); }
  }
  // The number the app shows: the plain average of the four global models (not NBM)
  const APP = 'App (4-model average)', four = ['GFS', 'ECMWF', 'GEM', 'ICON'];
  for (const k of days) {
    const m = rows.filter((x) => x.day === k && four.includes(x.src));
    if (m.length < 3) continue;
    const sn = m.filter((x) => x.snow != null);
    rows.push({ src: APP, day: k, prec: +(m.reduce((a, x) => a + x.prec, 0) / m.length).toFixed(2), snow: sn.length >= 3 ? +(sn.reduce((a, x) => a + x.snow, 0) / sn.length).toFixed(1) : null });
  }
  return rows;
}

// What the app says already fell yesterday (the "Snowfall, past" columns): the four models' own first hours
async function pastFor(st, day) {
  const d = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${st.lat}&longitude=${st.lon}&elevation=${Math.round(st.ft / 3.28084)}&timezone=${TZ}&precipitation_unit=inch&past_days=2&forecast_days=1&daily=precipitation_sum&models=gfs_seamless,ecmwf_ifs025,gem_seamless,icon_seamless`);
  const i = d.daily.time.indexOf(day);
  const v = ['gfs_seamless', 'ecmwf_ifs025', 'gem_seamless', 'icon_seamless'].map((m) => d.daily[`precipitation_sum_${m}`]?.[i]).filter((x) => x != null);
  return i < 0 || v.length < 3 ? null : { src: 'App (4-model average)', day, prec: +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2), snow: null };
}

async function observed(st, from, to) {
  // SNOTEL daily values: PREC is the season's running total of water; SNWD is snow depth
  const d = await getJSON(`https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=${st.id}&elements=PREC,SNWD&duration=DAILY&beginDate=${addDays(from, -1)}&endDate=${to}`);
  const el = (c) => Object.fromEntries((d[0]?.data || []).find((x) => x.stationElement.elementCode === c)?.values?.filter((v) => v.value != null).map((v) => [v.date.slice(0, 10), v.value]) || []);
  const pr = el('PREC'), sd = el('SNWD'), out = {};
  // a daily value is the reading at the end of its date (checked against the hourly readings: Dec 24's daily value is the
  // one at midnight going into Dec 25), so day k's precipitation is the change from the day before to k
  for (let k = from; k <= to; k = addDays(k, 1)) {
    const prev = addDays(k, -1);
    if (pr[k] != null && pr[prev] != null) out[k] = { prec: Math.max(0, +(pr[k] - pr[prev]).toFixed(2)), snow: sd[k] != null && sd[prev] != null ? Math.max(0, sd[k] - sd[prev]) : null };
  }
  return out;
}

await mkdir(HIST, { recursive: true });
let log = [];
try { log = (await readFile(LOG, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch {}

// 1. Save today's forecasts once a day, after about 5 AM Pacific
const now = Date.now(), today = dayKey(now);
const hourPT = +new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }).format(now) % 24;
if (hourPT >= 5 && !log.some((r) => r.made === today)) {
  const days = [1, 2, 3].map((n) => addDays(today, n));
  const add = [];
  for (const st of STATIONS) {
    for (const r of await forecastsFor(st, days)) add.push({ made: today, st: st.id, lead: days.indexOf(r.day) + 1, ...r });
    try { const r = await pastFor(st, addDays(today, -1)); if (r) add.push({ made: today, st: st.id, lead: 0, ...r }); } catch (e) { console.log('past', st.name, e.message); }
  }
  if (add.length) { await appendFile(LOG, add.map((r) => JSON.stringify(r)).join('\n') + '\n'); log.push(...add); }
  console.log(`Saved ${add.length} forecasts for ${days.join(', ')}`);
}

// 2. Score every saved forecast whose day is over
const done = log.filter((r) => r.day < today);
const result = { made: new Date().toISOString(), since: log[0]?.made || today, stations: [] };
for (const st of STATIONS) {
  const mine = done.filter((r) => r.st === st.id);
  let obs = {};
  if (mine.length) {
    try { obs = await observed(st, mine.reduce((a, r) => (r.day < a ? r.day : a), today), addDays(today, -1)); } catch (e) { console.log('SNOTEL', st.name, e.message); }
  }
  const scores = {};
  for (const r of mine) {
    const o = obs[r.day];
    if (!o) continue;
    const k = `${r.src}|${r.lead}`;
    const s = (scores[k] ||= { src: r.src, lead: r.lead, n: 0, err: 0, bias: 0, sn: 0, serr: 0, hit: 0 });
    s.n++; s.err += Math.abs(r.prec - o.prec); s.bias += r.prec - o.prec;
    if (Math.abs(r.prec - o.prec) <= Math.max(0.1, o.prec * 0.25)) s.hit++;
    if (r.snow != null && o.snow != null) { s.sn++; s.serr += Math.abs(r.snow - o.snow); }
  }
  result.stations.push({ ...st, scores: Object.values(scores).map((s) => ({ src: s.src, lead: s.lead, days: s.n,
    mae: +(s.err / s.n).toFixed(2), bias: +(s.bias / s.n).toFixed(2), within: Math.round((s.hit / s.n) * 100),
    snowMae: s.sn ? +(s.serr / s.sn).toFixed(1) : null })) });
}
await writeFile(OUT, JSON.stringify(result));
console.log(`Scored ${done.length} saved forecasts`);
