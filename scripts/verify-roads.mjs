// Checks the app's "when you get there" road ratings against what ODOT crews later report.
// Every hour it saves a prediction for a few watched stretches 3, 6, 12 and 24 hours ahead, made the same way the
// app makes them (today's crew report easing toward the Open-Meteo forecast). When a crew report comes in near a
// prediction's target time, the prediction is scored against it. It also scores "no change" (assume the
// current report stays the same) so there is a baseline to beat.
// History lives on the history branch (HISTORY_DIR); the summary goes to site/data/road-verify.json.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { appRules } from './app-rules.mjs';

const DIR = `${process.env.HISTORY_DIR || 'history'}/road-verify`;
const OUT = new URL('../site/data/road-verify.json', import.meta.url);
const LEADS = [3, 6, 12, 24];
const WATCH = [['ORE58', 'WILLAMETTE PASS'], ['ORE58', 'WILLAMETTE PASS EAST'], ['US20', 'SANTIAM PASS SMT'], ['US26', 'GOVERNMENT CAMP'],
  ['HWY372', 'MT BACHELOR'], ['US26', 'BLUE BOX PASS'], ['ORE22', 'SANTIAM JCT']];
const H = 3600e3, now = Date.now();
mkdirSync(DIR, { recursive: true });
const load = (f, d) => (existsSync(`${DIR}/${f}`) ? JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) : d);
const save = (f, v) => writeFileSync(`${DIR}/${f}`, JSON.stringify(v));

// The ratings come from the site's own code (see app-rules.mjs), so what is graded here is what the page shows.
const app = appRules();
const crew = (pave, rule) => app.segScore({ pavement: pave, chains: rule }, null).s;
const TZ = 'America/Los_Angeles';
const dkey = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
const lhour = (ms) => +new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(ms);
// the day-by-day rating for day k, with today's crew report at s0
function dayRate(s0, pave, hrs, k) {
  app.F = { allHours: hrs, tz: TZ, score: { s: s0, base: s0, est: false }, road: { pave } };
  const d = app.theDays().find((x) => x.k === k), noon = d?.hs.find((h) => lhour(h.t) === 12);
  return d && noon ? { s: app.dayScore(d).s, noon: noon.t } : null;
}
// the "when you get there" rating
const predict = (s0, rule, hrs, target, pave) => app.etaScore({ sc: { s: s0 }, x: { chains: rule, pavement: pave } }, hrs, target)?.s ?? null;

const roads = JSON.parse(readFileSync(new URL('../site/data/oregon-roads.json', import.meta.url), 'utf8'));
const reps = WATCH.map(([h, n]) => roads.reports?.find((r) => r.hwy === h && r.name === n)).filter(Boolean);

// 1. the crew reports as they come in: [time of the report, rating]
const actual = load('actual.json', {});
for (const r of reps) {
  const k = `${r.hwy}|${r.name}`, t = new Date(r.updated).getTime();
  if (!t) continue;
  const a = (actual[k] ||= []);
  if (!a.length || a.at(-1)[0] !== t) a.push([t, crew(r.pavement, r.chains)]);
  actual[k] = a.filter(([x]) => now - x < 45 * 24 * H);
}
save('actual.json', actual);

const SLR = [[36, 5], [34, 6], [32, 8], [28, 10], [24, 12], [20, 14], [14, 15]];
const snowRatio = (f) => { if (f >= 36) return 5; for (let i = 1; i < SLR.length; i++) if (f >= SLR[i][0]) { const [a, x] = SLR[i - 1], [b, y] = SLR[i]; return y + (x - y) * (f - b) / (a - b); } return 15; };
// 2. new predictions, once an hour (and the day-by-day ones once a day, in the morning)
let preds = load('preds.json', []);
let dpreds = load('dpreds.json', []);
const makeDays = process.env.FORCE_DAYS === '1' || lhour(now) >= 5 && lhour(now) <= 10 && now - Math.max(0, ...dpreds.map((p) => p.m)) > 18 * H;
const lastMade = Math.max(0, ...preds.map((p) => p.m));
if (now - lastMade > 55 * 60e3 && reps.length) {
  try {
    const q = (k) => reps.map((r) => (+r[k]).toFixed(3)).join(',');
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${q('lat')}&longitude=${q('lon')}&hourly=temperature_2m,precipitation,snowfall_water_equivalent,wind_gusts_10m&past_days=2&forecast_days=5&timeformat=unixtime&temperature_unit=fahrenheit&precipitation_unit=inch&wind_speed_unit=mph`);
    if (!res.ok) throw new Error(`open-meteo ${res.status}`);
    let js = await res.json(); if (!Array.isArray(js)) js = [js];
    reps.forEach((r, k) => {
      const d = js[k].hourly;
      // as in the app's omHours and omWet: amounts are stamped at the end of their hour, and snow depth depends on temperature
      const hrs = d.time.slice(0, -1).map((s, i) => { const water = d.snowfall_water_equivalent[i + 1] || 0, temp = d.temperature_2m[i], snow = water * snowRatio(temp ?? 32), rain = Math.max(0, (d.precipitation[i + 1] || 0) - water);
        return { t: s * 1000, day: dkey(s * 1000), snow, rain, qpf: rain + water, temp, gust: d.wind_gusts_10m[i + 1], type: snow >= 0.02 ? (rain >= 0.01 ? 'mix' : 'snow') : rain >= 0.01 ? (temp <= 34 ? 'mix' : 'rain') : 'dry' }; });
      // the site starts from its own rating now (with the bare-after-ice rule); "no change" starts from the crew report alone
      const s0 = crew(r.pavement, r.chains), tNow = hrs.find((h) => h.t <= now && now < h.t + H)?.temp ?? null;
      const s1 = app.iceLately(r.pavement, r.ice, new Date(r.updated).getTime(), tNow) ? Math.max(3, s0) : s0;
      for (const L of LEADS) { const s = predict(s1, r.chains, hrs, now + L * H, r.pavement); if (s != null) preds.push({ k: `${r.hwy}|${r.name}`, m: now, L, s, s0 }); }
      // the day-by-day ratings for the next 3 days, once a day (early morning), aimed at midday
      if (makeDays) for (const D of [1, 2, 3]) {
        const dr = dayRate(s1, r.pavement, hrs.filter((h) => h.day >= dkey(now - 24 * H)), dkey(now + D * 24 * H));
        if (dr?.noon) dpreds.push({ k: `${r.hwy}|${r.name}`, m: now, D, t: dr.noon, s: dr.s, s0 });
      }
    });
  } catch (e) { console.log('no predictions this hour:', e.message); }
}

// 3. score predictions whose target time now has a crew report within 90 minutes of it
// only predictions made with the current rules count: when the rules change, move this date, or the page grades retired ones
const RULES_SINCE = Date.UTC(2027, 0, 2, 7, 45), DAYS_SINCE = Date.UTC(2027, 0, 2, 6);
const scored = load('scored.json', []);
preds = preds.filter((p) => {
  const target = p.m + p.L * H;
  if (now < target + 90 * 60e3) return true;
  const a = (actual[p.k] || []).filter(([t]) => Math.abs(t - target) <= 90 * 60e3 && t > p.m)
    .sort((x, y) => Math.abs(x[0] - target) - Math.abs(y[0] - target))[0];
  if (a) scored.push({ k: p.k, t: target, L: p.L, s: p.s, s0: p.s0, a: a[1] });
  return false;  // scored, or no report came near the target: either way it is done
});
save('preds.json', preds);
// day ratings: scored against the crew report closest to midday that day (within 4 hours)
const dscored = load('dscored.json', []);
dpreds = dpreds.filter((p) => {
  if (now < p.t + 4 * H) return true;
  const a = (actual[p.k] || []).filter(([t]) => Math.abs(t - p.t) <= 4 * H).sort((x, y) => Math.abs(x[0] - p.t) - Math.abs(y[0] - p.t))[0];
  if (a) dscored.push({ k: p.k, t: p.t, D: p.D, s: p.s, s0: p.s0, a: a[1] });
  return false;
});
save('dpreds.json', dpreds);
const dkeep = dscored.filter((x) => now - x.t < 60 * 24 * H);
save('dscored.json', dkeep);
const keep = scored.filter((x) => now - x.t < 60 * 24 * H);
save('scored.json', keep);

// 4. the summary the app shows
const stat = (xs, f) => { const e = xs.map(f); const n = e.length; return n ? { within1: Math.round(100 * e.filter((x) => Math.abs(x) <= 1).length / n), bias: Math.round(10 * e.reduce((a, b) => a + b, 0) / n) / 10 } : null; };
const out = { updated: now, days: 60, since: RULES_SINCE, leads: LEADS.map((L) => { const xs = keep.filter((x) => x.L === L && x.t - L * H >= RULES_SINCE);
  return { L, n: xs.length, app: stat(xs, (x) => x.s - x.a), same: stat(xs, (x) => x.s0 - x.a) }; }),
  dayScores: [1, 2, 3].map((D) => { const xs = dkeep.filter((x) => x.D === D && x.t - D * 24 * H >= DAYS_SINCE); return { D, n: xs.length, app: stat(xs, (x) => x.s - x.a), same: stat(xs, (x) => x.s0 - x.a) }; }) };
writeFileSync(OUT, JSON.stringify(out));
console.log(`road verify: ${preds.length} waiting, ${keep.length} scored`, out.leads.map((l) => `${l.L}h n=${l.n}`).join(' '));
