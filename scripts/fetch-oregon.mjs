// Pulls ODOT TripCheck mountain pass pages and writes site/data/oregon-passes.json.
// TripCheck does not allow browsers on other sites to read its data directly,
// so this runs on a schedule (GitHub Actions) and the app reads the JSON file.
import { writeFile, mkdir } from 'node:fs/promises';

const BASE = 'https://tripcheck.com';
const OUT = new URL('../site/data/oregon-passes.json', import.meta.url);
const LIVE = 'https://cproden01.github.io/pass-report/data/oregon-passes.json';
const UA = { 'User-Agent': 'pass-report-personal-app (GitHub Actions)' };

const decode = (s) =>
  s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
   .replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const text = (html) =>
  decode(html.replace(/<No Restriction>/gi, 'No restriction').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim();

async function get(path) {
  const r = await fetch(BASE + path, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.text();
}

function pairs(html) {
  const out = {};
  for (const m of html.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)) out[text(m[1])] = text(m[2]);
  return out;
}

function records(section) {
  return section.split('mountain-pass-detail-record').slice(1).map((b) => {
    const h4 = (b.match(/<h4[^>]*>([\s\S]*?)<\/h4>/) || [])[1] || '';
    const name = text((h4.match(/<span>([\s\S]*?)<\/span>/) || [])[1] || '');
    const segment = text(h4.replace(/<span>[\s\S]*?<\/span>/, ''));
    const station = text((b.match(/mountain-pass-report-station">([\s\S]*?)<\/p>/) || [])[1] || '');
    return { segment, name, station, fields: pairs(b) };
  });
}

function parsePass(html, slug) {
  const mapJson = (html.match(/window\.mountainPassDetailMapData\s*=\s*(\{[\s\S]*?\});\s*\n/) || [])[1];
  const camJson = (html.match(/window\.mountainPassHeroCameras\s*=\s*(\[[\s\S]*?\]);\s*\n/) || [])[1];
  const map = mapJson ? JSON.parse(mapJson) : {};
  const cams = camJson ? JSON.parse(camJson) : [];

  const sections = {};
  const parts = html.split('<h2 class="panel-title">').slice(1);
  for (const p of parts) {
    const title = text(p.slice(0, p.indexOf('</h2>')));
    sections[title] = p;
  }

  const stations = (sections['Weather Stations'] || '').split('mountain-pass-rwis-card"').slice(1).map((c) => {
    const s = { name: text((c.match(/<h3>([\s\S]*?)<\/h3>/) || [])[1] || '') };
    for (const m of c.matchAll(/<strong>([^<]+):<\/strong>([\s\S]*?)<\/div>/g)) s[text(m[1])] = text(m[2]);
    const loc = (map.rwisStations || []).find((r) => r.title === s.name);
    if (loc) { s.lat = loc.latitude; s.lon = loc.longitude; }
    return s;
  });

  const reports = records(sections['Road Weather Reports'] || '').map((r) => ({
    segment: r.segment, name: r.name, station: r.station,
    weather: r.fields['Weather Condition'] || '',
    pavement: r.fields['Pavement Condition'] || '',
    chains: r.fields['Chain Restrictions'] || '',
    commercial: r.fields['Commercial Restrictions'] || '',
    temp: r.fields['Current Temp'] || '',
    newSnow: r.fields['New Snow'] || '',
    snowDepth: r.fields['Roadside Snow'] || '',
    updated: r.fields['Last Updated'] || '',
  }));

  const zones = records(sections['Snow Zones'] || '').map((r) => ({
    segment: r.segment,
    area: r.fields['Affected Area'] || '',
    rule: (r.fields['Minimum Chain Restriction'] || '').replace(/View more information on Chain Laws\.?/i, '').trim(),
  }));

  const known = new Set(['Cameras', 'Weather Stations', 'Road Weather Reports', 'Snow Zones', 'Current Conditions']);
  const other = Object.entries(sections)
    .filter(([t]) => !known.has(t))
    .map(([title, h]) => ({ title, text: text(h.slice(h.indexOf('</h2>') + 5)).slice(0, 800) }))
    .filter((o) => o.text);

  const summary = {};
  const ul = (html.match(/<h3>Pass Summary<\/h3>\s*<ul>([\s\S]*?)<\/ul>/) || [])[1] || '';
  for (const m of ul.matchAll(/<li>([\s\S]*?)<\/li>/g)) {
    const t = text(m[1]); const i = t.indexOf(':');
    if (i > 0) summary[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }

  const p = map.pass || {};
  return {
    slug, name: p.title || slug, lat: p.markerLatitude ?? p.latitude, lon: p.markerLongitude ?? p.longitude,
    url: `${BASE}/Pages/Mountain-Passes/${slug}`,
    elevation: summary['Elevation'] || '', route: summary['Route'] || '', region: summary['Region'] || '',
    stations, reports, zones, other,
    cams: cams.map((c) => ({ title: c.title, url: BASE + encodeURI(c.imageUrl.split('?')[0]) })),
  };
}

// When ODOT refuses, each pass keeps the copy that is live now, and `fetched` stays at the time it was really read.
let prev = null;
const last = async () => (prev ||= await fetch(`${LIVE}?t=${Date.now()}`, { headers: UA, signal: AbortSignal.timeout(20000) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))));
const passes = [];
const errors = [];
let index = '';
for (const wait of [5, 20, 0]) {
  try { index = await get('/Pages/Mountain-Passes'); break; }
  catch (e) {
    if (wait) { await new Promise((ok) => setTimeout(ok, wait * 1000)); continue; }
    const d = await last(); // no last copy either: fail, and the step says so in the log
    await writeFile(OUT, JSON.stringify(d, null, 1));
    console.log(`${e.message}: kept the last copy, read ${d.fetched}`);
    process.exit(0);
  }
}
const slugs = [...new Set([...index.matchAll(/\/Pages\/Mountain-Passes\/([a-z0-9-]+)/g)].map((m) => m[1]))];
let oldest = null;
for (const slug of slugs) {
  try { passes.push(parsePass(await get(`/Pages/Mountain-Passes/${slug}`), slug)); }
  catch (e) {
    errors.push(`${slug}: ${e.message}`);
    const d = await last().catch(() => null), was = d?.passes?.find((x) => x.slug === slug);
    if (was) { passes.push(was); if (!oldest || d.fetched < oldest) oldest = d.fetched; }
  }
}
await mkdir(new URL('.', OUT), { recursive: true });
await writeFile(OUT, JSON.stringify({ source: 'ODOT TripCheck', fetched: oldest || new Date().toISOString(), passes, errors }, null, 1));
console.log(`Wrote ${passes.length} passes`, errors.length ? `(${errors.length} errors: ${errors.join('; ')})` : '');
if (!passes.length) process.exit(1);
