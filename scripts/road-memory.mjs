// Remembers each road's last report of snow or ice, because DOT feeds only hold the newest report and a road called bare at midday
// is often icy again by evening (see iceLately in site/app.js). The memory lives in the history branch (HISTORY_DIR/road-ice.json).
// Oregon's goes into site/data/oregon-roads.json next to each report; Washington's, which the page reads straight from WSDOT, into
// site/data/road-ice.json.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { appRules } from './app-rules.mjs';
const { icyRoad } = appRules(), DAY = 24 * 3600e3, now = Date.now();
const DIR = process.env.HISTORY_DIR || 'history', STATE = `${DIR}/road-ice.json`, OR = 'site/data/oregon-roads.json';
const mem = { or: {}, wa: {}, ...(existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}) };
// the newest icy report of each road; one older than a day no longer counts
const keep = (m, key, pave, at) => { if (at && icyRoad(pave) && !(m[key]?.at > at)) m[key] = { at, p: pave }; };
const trim = (m) => { for (const k of Object.keys(m)) if (now - m[k].at > DAY) delete m[k]; };
try {
  const d = JSON.parse(readFileSync(OR, 'utf8'));
  for (const r of d.reports) keep(mem.or, `${r.hwy}|${r.name}`, r.pavement, new Date(r.updated).getTime());
  trim(mem.or);
  for (const r of d.reports) { const i = mem.or[`${r.hwy}|${r.name}`]; if (i) r.ice = i; else delete r.ice; }
  writeFileSync(OR, JSON.stringify(d));
} catch (e) { console.log('Oregon:', e.message); }
try {
  const r = await fetch('https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation/TravelInfoMtPassReports/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=json', { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  for (const { attributes: a } of (await r.json()).features || []) keep(mem.wa, a.PassName, a.RoadCondition, a.DisplayDate || now);
} catch (e) { console.log('Washington:', e.message); }
trim(mem.wa);
writeFileSync('site/data/road-ice.json', JSON.stringify({ at: now, wa: mem.wa }));
mkdirSync(DIR, { recursive: true }); writeFileSync(STATE, JSON.stringify(mem));
console.log(`road memory: snow or ice in the last day on ${Object.keys(mem.or).length} Oregon and ${Object.keys(mem.wa).length} Washington stretches`);
