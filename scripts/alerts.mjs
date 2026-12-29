// Phone alerts: when a watched pass changes (chain rule, road rating band, closure, black ice risk),
// send a push through ntfy.sh to the topic in NTFY_TOPIC. Subscribe to that topic in the free ntfy app.
// Runs in the GitHub Action every ~15 minutes, right after the ODOT data is copied.
// It remembers the last state in the history branch (ALERT_STATE) so it only alerts on a change.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const TOPIC = process.env.NTFY_TOPIC;
const STATE = process.env.ALERT_STATE || 'history/alerts-state.json';
const APP = 'https://cproden01.github.io/pass-report/';
if (!TOPIC) { console.log('No NTFY_TOPIC secret: alerts are off.'); process.exit(0); }

// what to watch: [label, source, highway, report name, place in the app]
const WATCH = [
  ['Willamette Pass', 'odot', 'ORE58', 'WILLAMETTE PASS', 'willamette'],
  ['Willamette Pass east side', 'odot', 'ORE58', 'WILLAMETTE PASS EAST', 'willamette'],
  ['Santiam Pass (Hoodoo)', 'odot', 'US20', 'SANTIAM PASS SMT', 'hoodoo'],
  ['Santiam Junction (OR 22 / OR 126, toward Hoodoo)', 'odot', 'ORE22', 'SANTIAM JCT', 'hoodoo'],
  ['Government Camp (Mt Hood)', 'odot', 'US26', 'GOVERNMENT CAMP', 'mthood'],
  ['Tombstone Pass (US 20)', 'odot', 'US20', 'TOMBSTONE', 'hoodoo'],
  ['Snoqualmie Pass', 'wsdot', '', 'Snoqualmie Pass I-90', 'snoqualmie'],
];

const noRep = (x) => (!x || /^\s*(no report|n\/a|none|unknown)\s*$/i.test(x) ? '' : x);
// the same 0-10 scale as the app (crew report part)
function score(pave, rule) {
  pave = String(noRep(pave) || '').toLowerCase(); rule = String(rule || '').toLowerCase();
  if (/closed/.test(rule + pave)) return 10;
  let s;
  if (/black ice|spots? of ice|patch(y|es)( of)? ice|icy spots|isolated ice|scattered ice/.test(pave)) s = 6;
  else if (/ice|icy/.test(pave)) s = 8;
  else if (/packed|compact/.test(pave)) s = 6;
  else if (/snow(,| and| &| or) slush|slush(,| and| &| or) snow\b(?! pack)/.test(pave) && !/in places|areas of|in spots|spotty|isolated|scattered|occasional|patches/.test(pave)) s = 6;
  else if (/slush/.test(pave) && /in places|areas of|in spots|spotty|isolated|scattered|occasional|patches/.test(pave)) s = 3;
  else if (/slush|breaking up/.test(pave)) s = 5;
  else if (/snow/.test(pave)) s = 6;
  else if (/wet/.test(pave)) s = 1;
  else if (/dry|bare/.test(pave) || !pave) s = 0;
  else s = 2;
  if (/chains? (are )?required/.test(rule) && /required on (vehicles )?(towing|over 10,?000)/.test(rule) && !/chains required\.|all vehicles/.test(rule)) s = Math.max(s, /traction tires (are )?required/.test(rule) ? 5 : 3); // trucks and towing only
  else if (/chains? (are )?required/.test(rule)) s = Math.max(s, /all vehicles(?! except)/.test(rule) ? 8 : 7);
  else if (/traction tires required/.test(rule)) s = Math.max(s, 5);
  else if (/advised/.test(rule)) s = Math.max(s, 3);
  else if (/carry chains/.test(rule)) s = Math.max(s, 1);
  return s;
}
const band = (s) => (s >= 10 ? 'closed' : s >= 6 ? 'bad' : s >= 3 ? 'fair' : 'good');
const chainStep = (rule) => {
  rule = String(rule || '').toLowerCase();
  return /closed/.test(rule) ? 4 : /chains? (are )?required/.test(rule) ? 3 : /traction tires required/.test(rule) ? 2 : /advised/.test(rule) ? 1 : 0;
};
const km = (a, b, c, d) => Math.hypot((a - c) * 111.2, (b - d) * 111.2 * Math.cos(a * Math.PI / 180));

const roads = JSON.parse(readFileSync('site/data/oregon-roads.json', 'utf8'));
let wsdot = null;
try {
  const r = await fetch('https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation/TravelInfoMtPassReports/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=json');
  if (r.ok) wsdot = await r.json();
} catch {}

// the number in a message is the shared rating every device shows (it adds the weather); what sets off a message is still
// the crew report alone, so passing snow showers don't send one after another
let shared = {};
try { const d = JSON.parse(readFileSync('site/data/ratings.json', 'utf8')); if (Date.now() - d.at < 30 * 60e3) shared = d.places; } catch {}
const SAME = { 'Willamette Pass': 'willamette', 'Santiam Pass (Hoodoo)': 'hoodoo', 'Government Camp (Mt Hood)': 'mthood', 'Tombstone Pass (US 20)': 'm-tombstone-pass', 'Snoqualmie Pass': 'snoqualmie' };
const word = (s) => (s >= 10 ? 'closed' : s >= 8 ? 'very poor' : s >= 6 ? 'poor' : s >= 4 ? 'fair' : s >= 2 ? 'good' : 'excellent'); // the app's words
const now = {};
for (const [label, src, hwy, name, place] of WATCH) {
  let x = null;
  if (src === 'odot') {
    const r = roads.reports?.find((y) => y.hwy === hwy && y.name === name);
    if (r) {
      // black ice: a road sensor within 10 km reads the road surface at or below freezing while the road is wet
      const st = (roads.stations || []).filter((s) => s.road != null && s.lat != null && km(r.lat, r.lon, s.lat, s.lon) < 10)
        .sort((a, b) => km(r.lat, r.lon, a.lat, a.lon) - km(r.lat, r.lon, b.lat, b.lon))[0];
      // liquid water only: snow on a cold road makes a snowy road, not black ice (freezing fog does glaze)
      const wet = /wet|slush|breaking up|rain|drizzle|sleet|freezing|fog/i.test(`${r.pavement} ${r.weather}`);
      x = { pave: noRep(r.pavement), rule: r.chains || '', weather: r.weather || '', temp: r.temp, roadT: st?.road ?? null,
        ice: !!(st && st.road <= 32 && wet && !/ice|icy/i.test(r.pavement || '')) };
    }
  } else {
    const f = wsdot?.features?.find((y) => y.attributes.PassName === name);
    if (f) {
      const a = f.attributes, msgs = [a.PublicMessage1, a.PublicMessage2].filter((m) => m && !/^no restrictions/i.test(m));
      x = { pave: a.RoadCondition || '', rule: msgs.sort((p, q) => chainStep(q) - chainStep(p))[0] || 'No restrictions', weather: a.Weather || '', temp: null, roadT: null, ice: false };
    }
  }
  if (!x) continue;
  x.s = score(x.pave, x.rule); x.band = band(x.s); x.step = chainStep(x.rule);
  x.show = x.s >= 10 ? 10 : shared[SAME[label]]?.s ?? x.s;
  now[label] = { ...x, place };
}

const before = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : null;
const msgs = [];
const line = (label, x) => `${label}: ${x.show}/10. ${String(x.rule).split(/\.\s+/)[0]}. ${x.pave || 'Pavement not reported'}${x.temp != null ? `, ${x.temp}°F` : ''}.`;
if (!before) {
  msgs.push({ title: 'Pass Report alerts are on', body: `You'll get a message when a pass changes. Right now:\n${Object.entries(now).map(([l, x]) => line(l, x)).join('\n')}`, pri: 3, place: '' });
} else {
  for (const [label, x] of Object.entries(now)) {
    const b = before.passes?.[label];
    if (!b) continue;
    const ruleUp = x.step > b.step, ruleDown = x.step < b.step && b.step >= 2;
    const bandChange = x.band !== b.band;
    const iceNew = x.ice && !b.ice && Date.now() - (before.iceAt?.[label] || 0) > 12 * 3600e3;
    if (!ruleUp && !ruleDown && !bandChange && !iceNew) continue;
    let title;
    if (x.band === 'closed') title = `${label} is closed`;
    else if (ruleUp) title = `${label}: ${String(x.rule).split(/[,.]/)[0].toLowerCase()}`;
    else if (ruleDown) title = `${label}: chain rule eased`;
    else if (iceNew) title = `${label}: black ice likely`;
    else title = `${label} is now ${word(x.show)} (${x.show}/10)`;
    const body = `${line(label, x)}${x.ice ? `\nRoad sensor reads ${Math.round(x.roadT)}°F at the surface on a wet road: black ice likely.` : ''}\nWas ${b.show ?? b.s}/10.`;
    msgs.push({ title, body, pri: x.band === 'closed' || x.step >= 3 ? 4 : 3, place: x.place });
    if (iceNew) { before.iceAt ||= {}; before.iceAt[label] = Date.now(); }
  }
}

// Snow alerts: models' snow for the next 48 h at the watched ski areas and passes, checked every 3 hours.
// One message per storm: again only after 36 hours, or if the forecast grows by half and 4 inches or more.
const CFG = existsSync('scripts/alert-config.json') ? JSON.parse(readFileSync('scripts/alert-config.json', 'utf8')) : {};
const snowState = before?.snow || {};
if (CFG.snowSpots?.length && Date.now() - (snowState.checked || 0) > 3 * 3600e3) {
  const ratio = (tF) => { const T = [[36, 5], [34, 6], [32, 8], [28, 10], [24, 12], [20, 14], [14, 15]]; if (tF >= 36) return 5; for (let i = 1; i < T.length; i++) if (tF >= T[i][0]) { const [a, x] = T[i - 1], [b, y] = T[i]; return y + (x - y) * (tF - b) / (a - b); } return 15; };
  // same method as the site's By elevation card: the model's air temperature at the spot's height
  // (pressure levels, real heights each hour) decides snow or rain; checked against SNOTEL sensors, Dec 2026
  const PLV = [925, 850, 800, 750, 700, 650, 600, 550];
  const tAt = (d, i, zFt) => {
    const h = d.hourly, g = (d.elevation || 0) * 3.28084, pts = [], toFt = (k, z) => (d.hourly_units?.[k] === 'ft' ? z : z * 3.28084); // heights come in feet with precipitation_unit=inch
    if (h.temperature_2m[i] != null) pts.push([g, h.temperature_2m[i]]);
    for (const l of PLV) { const z = h[`geopotential_height_${l}hPa`]?.[i], t = h[`temperature_${l}hPa`]?.[i]; if (z != null && t != null && toFt(`geopotential_height_${l}hPa`, z) > g + 150) pts.push([toFt(`geopotential_height_${l}hPa`, z), t]); }
    if (!pts.length) return null;
    pts.sort((a, b) => a[0] - b[0]);
    if (zFt <= pts[0][0]) return pts[0][1] + (pts[0][0] - zFt) * 0.0035;
    for (let k = 1; k < pts.length; k++) if (zFt <= pts[k][0]) { const [z0, t0] = pts[k - 1], [z1, t1] = pts[k]; return t0 + (t1 - t0) * (zFt - z0) / (z1 - z0); }
    return pts[pts.length - 1][1];
  };
  const share = (tF) => (tF <= 33 ? 1 : tF >= 38 ? 0 : (38 - tF) / 5);
  const sp = CFG.snowSpots, q = (k) => sp.map(k).join(',');
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${q((x) => x[1])}&longitude=${q((x) => x[2])}&hourly=temperature_2m,precipitation,${PLV.flatMap((l) => [`temperature_${l}hPa`, `geopotential_height_${l}hPa`]).join(',')}&forecast_days=3&temperature_unit=fahrenheit&precipitation_unit=inch&timeformat=unixtime&timezone=America%2FLos_Angeles`);
    const j = r.ok ? await r.json() : null;
    const arr = Array.isArray(j) ? j : j ? [j] : [];
    // amounts: plain average of four models (Open-Meteo's default is GFS alone in the US, often the wettest)
    const rm = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${q((x) => x[1])}&longitude=${q((x) => x[2])}&hourly=precipitation&models=gfs_seamless,ecmwf_ifs025,gem_seamless,icon_seamless&forecast_days=3&precipitation_unit=inch&timeformat=unixtime&timezone=America%2FLos_Angeles`).catch(() => null);
    const jm = rm?.ok ? await rm.json() : null, am = Array.isArray(jm) ? jm : jm ? [jm] : [];
    arr.forEach((d, k) => { const m = am[k]?.hourly; if (!m) return; const ks = Object.keys(m).filter((x) => x.startsWith('precipitation_')); const at = new Map(m.time.map((t, i) => [t, i]));
      d.hourly.precipitation = d.hourly.time.map((t, i) => { const j = at.get(t), v = j == null ? [] : ks.map((x) => m[x][j]).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : d.hourly.precipitation[i] || 0; }); });
    // Open-Meteo stamps amounts at the end of their hour: move them to its start
    for (const d of arr) d.hourly.precipitation = [...d.hourly.precipitation.slice(1), 0];
    if (arr.length === sp.length) {
      snowState.checked = Date.now();
      const nowS = Math.floor(Date.now() / 3600e3) * 3600;
      sp.forEach(([label, , , elev, place], k) => {
        const h = arr[k].hourly;
        let tot = 0; const byDay = {};
        h.time.forEach((t, i) => { if (t < nowS || t >= nowS + 48 * 3600) return; const tf = tAt(arr[k], i, elev), v = tf == null ? 0 : (h.precipitation[i] || 0) * share(tf) * ratio(tf); tot += v;
          const d = new Date((t - 8 * 3600) * 1000).toISOString().slice(0, 10); byDay[d] = (byDay[d] || 0) + v; });
        const last = snowState[label];
        const fresh = !last || Date.now() - last.at > 36 * 3600e3 || (tot >= last.inches * 1.5 && tot - last.inches >= 4);
        if (tot >= (CFG.snow48 || 6) && fresh) {
          const peak = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
          const day = peak ? new Date(`${peak[0]}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }) : '';
          msgs.push({ title: `Snow coming: ${label}, about ${Math.round(tot)} in`, body: `About ${Math.round(tot)} in in the next 48 hours at ${elev.toLocaleString()} ft${day ? `, most on ${day}` : ''} (average of four models, Open-Meteo). Check the road and the avalanche forecast before you go.`, pri: 3, place, tag: 'snowflake' });
          snowState[label] = { at: Date.now(), inches: Math.round(tot) };
        }
      });
    }
  } catch (e) { console.log('snow check failed:', e.message); }
}

for (const m of msgs) {
  try {
    const r = await fetch(`https://ntfy.sh/${encodeURIComponent(TOPIC)}`, {
      method: 'POST', body: m.body,
      headers: { Title: m.title, Priority: String(m.pri), Tags: m.tag || (m.pri >= 4 ? 'warning' : 'car'), Click: `${APP}${m.place ? `#${m.place}` : ''}` },
    });
    console.log('sent:', m.title, r.status);
  } catch (e) { console.log('could not send:', m.title, e.message); }
}
// keep the last state; a pass missing from this run keeps its old state so a gap in the data does not alert
writeFileSync(STATE, JSON.stringify({ at: Date.now(), passes: { ...(before?.passes || {}), ...now }, iceAt: before?.iceAt || {}, snow: snowState }, null, 1));
console.log(`${Object.keys(now).length} passes checked, ${msgs.length} alerts`);
