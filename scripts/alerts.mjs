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
  ['Mt Bachelor road', 'odot', 'HWY372', 'MT BACHELOR', ''],
  ['Government Camp (Mt Hood)', 'odot', 'US26', 'GOVERNMENT CAMP', 'mthood'],
  ['US 97 south of Bend', 'odot', 'US97', 'SOUTH OF BEND', ''],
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
  else if (/slush|breaking up/.test(pave)) s = 5;
  else if (/snow/.test(pave)) s = 6;
  else if (/wet/.test(pave)) s = 1;
  else if (/dry|bare/.test(pave) || !pave) s = 0;
  else s = 2;
  if (/chains? (are )?required/.test(rule) && /required on (vehicles )?(towing|over 10,?000)/.test(rule) && !/chains required\.|all vehicles/.test(rule)) s = Math.max(s, 3); // trucks and towing only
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

const now = {};
for (const [label, src, hwy, name, place] of WATCH) {
  let x = null;
  if (src === 'odot') {
    const r = roads.reports?.find((y) => y.hwy === hwy && y.name === name);
    if (r) {
      // black ice: a road sensor within 10 km reads the road surface at or below freezing while the road is wet
      const st = (roads.stations || []).filter((s) => s.road != null && s.lat != null && km(r.lat, r.lon, s.lat, s.lon) < 10)
        .sort((a, b) => km(r.lat, r.lon, a.lat, a.lon) - km(r.lat, r.lon, b.lat, b.lon))[0];
      const wet = /wet|slush|rain|snow|shower|drizzle|sleet|fog/i.test(`${r.pavement} ${r.weather}`);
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
  now[label] = { ...x, place };
}

const before = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : null;
const msgs = [];
const line = (label, x) => `${label}: ${x.s}/10. ${String(x.rule).split(/\.\s+/)[0]}. ${x.pave || 'Pavement not reported'}${x.temp != null ? `, ${x.temp}°F` : ''}.`;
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
    else title = `${label} is now ${x.band === 'good' ? 'good' : x.band === 'fair' ? 'fair' : 'poor'} (${x.s}/10)`;
    const body = `${line(label, x)}${x.ice ? `\nRoad sensor reads ${Math.round(x.roadT)}°F at the surface on a wet road: black ice likely.` : ''}\nWas ${b.s}/10.`;
    msgs.push({ title, body, pri: x.band === 'closed' || x.step >= 3 ? 4 : 3, place: x.place });
    if (iceNew) { before.iceAt ||= {}; before.iceAt[label] = Date.now(); }
  }
}

for (const m of msgs) {
  try {
    const r = await fetch(`https://ntfy.sh/${encodeURIComponent(TOPIC)}`, {
      method: 'POST', body: m.body,
      headers: { Title: m.title, Priority: String(m.pri), Tags: m.pri >= 4 ? 'warning' : 'car', Click: `${APP}${m.place ? `#${m.place}` : ''}` },
    });
    console.log('sent:', m.title, r.status);
  } catch (e) { console.log('could not send:', m.title, e.message); }
}
// keep the last state; a pass missing from this run keeps its old state so a gap in the data does not alert
writeFileSync(STATE, JSON.stringify({ at: Date.now(), passes: { ...(before?.passes || {}), ...now }, iceAt: before?.iceAt || {} }, null, 1));
console.log(`${Object.keys(now).length} passes checked, ${msgs.length} alerts`);
