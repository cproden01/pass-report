// One-off (rerun by hand when a resort adds a lift): ski lift lines from OpenStreetMap around every ski area in mountains.js,
// saved to site/data/lifts.json as [name, type, [[lon, lat], ...]].
// Data © OpenStreetMap contributors, ODbL.
import { readFileSync, writeFileSync } from 'node:fs';
const src = readFileSync(new URL('../site/mountains.js', import.meta.url), 'utf8');
const areas = [...src.matchAll(/^\s*\['((?:[^'\\]|\\.)*)', '[^']*', ([-\d.]+), ([-\d.]+), \d+, 'Ski area'/gm)].map((m) => [m[1], +m[2], +m[3]]);
const kinds = 'chair_lift|gondola|cable_car|mixed_lift|t-bar|j-bar|platter|drag_lift|rope_tow|magic_carpet';
const els = [], seen = new Set(), wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
for (let i = 0; i < areas.length; i += 9) { // small batches: one big request gets cut off
  const q = `[out:json][timeout:25];(${areas.slice(i, i + 9).map(([, la, lo]) => `way["aerialway"~"^(${kinds})$"](around:6500,${la},${lo});`).join('')});out tags geom;`;
  for (let k = 0; ; k++) {
    try {
      const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', headers: { 'User-Agent': 'ski-lift-map/1.0', 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(q)}`, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`overpass ${r.status}`);
      for (const e of (await r.json()).elements) if (e.geometry?.length > 1 && !seen.has(e.id) && !e.tags.proposed && !e.tags.disused && !e.tags.abandoned) { seen.add(e.id); els.push(e); }
      break;
    } catch (e) { console.log(`batch ${i / 9}: ${e.message}`); if (k === 2) throw e; await wait(4000); }
  }
  await wait(1000);
}
if (els.length < 50) throw new Error(`only ${els.length} lifts came back`);
const lifts = els.map((e) => [e.tags.name || '', e.tags.aerialway, e.geometry.map((g) => [+g.lon.toFixed(5), +g.lat.toFixed(5)])]);
writeFileSync(new URL('../site/data/lifts.json', import.meta.url), JSON.stringify({ source: '© OpenStreetMap contributors (ODbL)', lifts }));
const d = (a, b) => Math.hypot((a[1] - b[1]) * 111, (a[0] - b[0]) * 78);
for (const [n, la, lo] of areas) console.log(String(lifts.filter((l) => l[2].some((p) => d(p, [lo, la]) < 6.5)).length).padStart(3), n);
