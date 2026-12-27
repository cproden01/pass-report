// Checks the app's "when you get there" road ratings against what ODOT crews later report.
// Every hour it saves a prediction for a few watched stretches 3, 6, 12 and 24 hours ahead, made the same way the
// app makes them (today's crew report easing toward the Open-Meteo forecast). When a crew report comes in near a
// prediction's target time, the prediction is scored against it. It also scores "no change" (assume the
// current report stays the same) so there is a baseline to beat.
// History lives on the history branch (HISTORY_DIR); the summary goes to site/data/road-verify.json.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';

const DIR = `${process.env.HISTORY_DIR || 'history'}/road-verify`;
const OUT = new URL('../site/data/road-verify.json', import.meta.url);
const LEADS = [3, 6, 12, 24];
const WATCH = [['ORE58', 'WILLAMETTE PASS'], ['ORE58', 'WILLAMETTE PASS EAST'], ['US20', 'SANTIAM PASS SMT'], ['US26', 'GOVERNMENT CAMP'],
  ['HWY372', 'MT BACHELOR'], ['US26', 'BLUE BOX PASS'], ['ORE22', 'SANTIAM JCT']];
const H = 3600e3, now = Date.now();
mkdirSync(DIR, { recursive: true });
const load = (f, d) => (existsSync(`${DIR}/${f}`) ? JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) : d);
const save = (f, v) => writeFileSync(`${DIR}/${f}`, JSON.stringify(v));

// the same crew-report scale as the app (standard vehicle)
const noRep = (x) => (!x || /^\s*(no report|n\/a|none|unknown)\s*$/i.test(x) ? '' : x);
function crew(pave, rule) {
  pave = String(noRep(pave) || '').toLowerCase(); rule = String(rule || '').toLowerCase();
  if (/closed/.test(rule + pave)) return 10;
  let s;
  if (/black ice|spots? of ice|patch(y|es)( of)? ice|icy spots|isolated ice|scattered ice/.test(pave) || (/\bice|icy/.test(pave) && /in places|areas of|in spots|spotty|isolated|scattered|occasional|patches/.test(pave))) s = 6;
  else if (/ice|icy/.test(pave)) s = 8;
  else if (/packed|compact/.test(pave)) s = 6;
  else if (/snow(,| and| &| or) slush|slush(,| and| &| or) snow\b(?! pack)/.test(pave) && !/in places|areas of|in spots|spotty|isolated|scattered|occasional|patches/.test(pave)) s = 6;
  else if (/slush|breaking up/.test(pave)) s = 5;
  else if (/snow/.test(pave)) s = 6;
  else if (/wet/.test(pave)) s = 1;
  else if (/dry|bare/.test(pave) || !pave) s = 0;
  else s = 2;
  if (/chains? (are )?required/.test(rule) && /required on (vehicles )?(towing|over 10,?000)/.test(rule) && !/chains required\.|all vehicles/.test(rule)) s = Math.max(s, /traction tires (are )?required/.test(rule) ? 5 : 3);
  else if (/chains? (are )?required/.test(rule)) s = Math.max(s, /all vehicles(?! except)/.test(rule) ? 8 : 7);
  else if (/traction tires required/.test(rule)) s = Math.max(s, 5);
  else if (/advised/.test(rule)) s = Math.max(s, 3);
  else if (/carry chains/.test(rule)) s = Math.max(s, 1);
  return s;
}
// the forecast-only rating for hour i (same rules as the app's fcRate)
function fcRate(all, i) {
  const h = all[i], sum = (a, b) => all.slice(Math.max(0, i - a), i + b).reduce((s, x) => s + x.snow, 0);
  const snow6 = sum(6, 1), snow24 = sum(24, 1), snow48 = sum(48, 1), wet12 = all.slice(Math.max(0, i - 12), i).some((x) => x.type !== 'dry'), T = h.temp ?? 40;
  let s;
  if (snow6 >= 3) s = 7; else if (snow6 >= 1) s = 6; else if (snow6 >= 0.3) s = 5;
  else if (snow24 >= 4) s = T <= 32 ? 5 : 4; else if (snow48 >= 6 && T <= 32) s = 4; else if (h.type === 'snow') s = 4;
  else if (h.type !== 'dry' && T <= 32) s = 4; else if (h.type === 'mix') s = 3; else if (h.type === 'rain') s = 1;
  else if (T <= 31 && wet12) s = 2; else s = 0;
  if ((h.gust || 0) >= 45) s += 1;
  return s;
}
// the app's day-by-day rating (dayScore), for the day starting at local midnight d0
const TZ = 'America/Los_Angeles';
const dkey = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
const lhour = (ms) => +new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(ms);
function dayRate(s0, hrs, k) {
  const stats = (key) => { const hs = hrs.filter((h) => dkey(h.t) === key); if (!hs.length) return null;
    return { hs, snow: hs.reduce((a, h) => a + h.snow, 0), rain: hs.filter((h) => h.type !== 'snow').reduce((a, h) => a + (h.rain || 0), 0),
      hi: Math.max(...hs.map((h) => h.temp)), lo: Math.min(...hs.map((h) => h.temp)), gust: Math.max(0, ...hs.map((h) => h.gust || 0)) }; };
  const d = stats(k); if (!d) return null;
  const t0 = d.hs[0].t, prev = stats(dkey(t0 - 12 * H)), prev2 = stats(dkey(t0 - 36 * H));
  const prevWet = prev ? prev.snow >= 0.3 || prev.rain >= 0.1 : false, prevSnow = (prev?.snow || 0) + (prev2?.snow || 0);
  const cold = d.lo <= 31, wet = d.snow >= 0.1 || d.rain >= 0.03;
  let s;
  if (d.snow >= 12) s = 8; else if (d.snow >= 6) s = 7; else if (d.snow >= 2) s = 5; else if (d.snow >= 0.3) s = 4;
  else if (wet && cold) s = 3; else if (cold && prevWet) s = 2; else if (wet) s = 1; else s = 0;
  if (prevSnow >= 6 && d.hi <= 34 && s < 4) s = prevSnow >= 12 && d.hi <= 32 ? 5 : 4;
  if (d.gust >= 45) s += 1;
  // the app's carryRate at midday, for the next two days
  const noon = d.hs.find((h) => lhour(h.t) === 12);
  if (noon && s0 < 10 && noon.t - now < 48 * H) {
    const melt = hrs.filter((x) => x.t > now && x.t < noon.t).reduce((a, x) => a + (x.temp >= 35 ? 1 : x.temp >= 33 ? 0.5 : 0) + (x.type === 'rain' ? 0.5 : 0), 0);
    s = Math.max(s, Math.max(0, Math.round(s0 - melt - Math.max(0, ((noon.t - now) / H - 12) / 24))));
  }
  return { s: Math.min(9, s), noon: noon?.t };
}
// the app's etaScore
function predict(s0, rule, hrs, target, pave) {
  const dH = (target - now) / H, i = hrs.findIndex((h) => h.t <= target && target < h.t + H);
  if (i < 0) return null;
  const fc = fcRate(hrs, i);
  if (dH < 3) {
    // the app's snowAdd: heavy snow in the 3 hours from then adds 2, steady snow 1
    const s3 = hrs.slice(i, i + 3).reduce((a, h) => a + (h.snow || 0), 0), sA = s0 < 10 ? Math.min(9, s0 + (s3 >= 1 ? 2 : s3 >= 0.3 ? 1 : 0)) : s0;
    return fc >= 4 && fc > sA ? fc : sA;
  }
  let s = fc;
  // the app's carryRate: ease only for hours above freezing, plus slow plowing and traffic wear after 12 hours
  if (dH < 48 && s0 < 10) {
    const melt = hrs.filter((x) => x.t > now && x.t < target).reduce((a, x) => a + (x.temp >= 35 ? 1 : x.temp >= 33 ? 0.5 : 0) + (x.type === 'rain' ? 0.5 : 0), 0);
    s = Math.max(s, Math.max(0, Math.round(s0 - melt - Math.max(0, (dH - 12) / 24))));
  }
  if (s0 >= 7 && s0 < 10 && fc >= 5 && s < s0 - 1) s = s0 - 1;
  if (/carry chains|traction/i.test(rule) && s < 1) s = 1;
  if (s < 3 && dH < 24 && hrs[i].temp <= 32 && /wet|slush|ice|icy|breaking up/i.test(pave || '')) s = 3; // water on the road now, freezing then
  return Math.min(9, s);
}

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
        return { t: s * 1000, snow, rain, temp, gust: d.wind_gusts_10m[i + 1], type: snow >= 0.02 ? (rain >= 0.01 ? 'mix' : 'snow') : rain >= 0.01 ? (temp <= 34 ? 'mix' : 'rain') : 'dry' }; });
      const s0 = crew(r.pavement, r.chains);
      for (const L of LEADS) { const s = predict(s0, r.chains, hrs, now + L * H, r.pavement); if (s != null) preds.push({ k: `${r.hwy}|${r.name}`, m: now, L, s, s0 }); }
      // the day-by-day ratings for the next 3 days, once a day (early morning), aimed at midday
      if (makeDays) for (const D of [1, 2, 3]) {
        const dr = dayRate(s0, hrs, dkey(now + D * 24 * H));
        if (dr?.noon) dpreds.push({ k: `${r.hwy}|${r.name}`, m: now, D, t: dr.noon, s: dr.s, s0 });
      }
    });
  } catch (e) { console.log('no predictions this hour:', e.message); }
}

// 3. score predictions whose target time now has a crew report within 90 minutes of it
// only predictions made with the current rules count: when the rules change, move this date, or the page grades retired ones
const RULES_SINCE = Date.UTC(2026, 11, 27, 20, 30);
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
  dayScores: [1, 2, 3].map((D) => { const xs = dkeep.filter((x) => x.D === D); return { D, n: xs.length, app: stat(xs, (x) => x.s - x.a), same: stat(xs, (x) => x.s0 - x.a) }; }) };
writeFileSync(OUT, JSON.stringify(out));
console.log(`road verify: ${preds.length} waiting, ${keep.length} scored`, out.leads.map((l) => `${l.L}h n=${l.n}`).join(' '));
