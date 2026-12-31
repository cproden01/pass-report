// Copies 511 Alberta's road conditions and events near our Alberta places: site/data/ab-roads.json { at, roads, events }.
// Needs a free developer key (https://511.alberta.ca/developers/doc) in the repository secret ALBERTA_511_KEY; does nothing without it.
// Free for non-commercial use. Limit: 10 calls a minute, and this makes 2 per update. The key is never written to the log or the file.
import { readFile, writeFile } from 'node:fs/promises';
const KEY = (process.env.ALBERTA_511_KEY || '').trim(), BASE = process.env.ALBERTA_511_BASE || 'https://511.alberta.ca/api/';
const OUT = new URL(process.env.ALBERTA_511_OUT || '../site/data/ab-roads.json', import.meta.url), LIVE = 'https://cproden01.github.io/pass-report/data/ab-roads.json';
if (!KEY) { console.log('alberta: no key saved yet (ALBERTA_511_KEY), skipped'); process.exit(0); }

const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
const get = async (path) => {
  for (let i = 0; ; i++) {
    let why;
    try {
      const r = await fetch(`${BASE}${path}?format=json&lang=en&key=${encodeURIComponent(KEY)}`, { headers: { 'User-Agent': 'PassReport (github.com/cproden01/pass-report)' }, signal: AbortSignal.timeout(20000) });
      if (r.ok) { const d = await r.json(); if (Array.isArray(d)) return d; why = 'the answer is not a list'; }
      else { const t = (await r.text()).slice(0, 200); if (/invalid key/i.test(t)) throw Object.assign(new Error('511 Alberta says the key is not valid'), { stop: 1 }); why = `HTTP ${r.status}`; }
    } catch (e) { if (e.stop) throw e; why = e.name === 'TimeoutError' ? 'no answer in 20 seconds' : 'could not connect or read'; } // never e.message: it can hold the address, key and all
    if (i >= 2) throw new Error(`${path}: ${why}`);
    await wait([4, 12][i]);
  }
};
// Google's packed line format -> [[lat, lon], ...]
const line = (s) => { const out = []; let i = 0, la = 0, lo = 0; const n = () => { let r = 0, k = 0, c; do { c = s.charCodeAt(i++) - 63; r |= (c & 31) << k; k += 5; } while (c >= 32 && i < s.length); return r & 1 ? ~(r >> 1) : r >> 1; }; while (i < s.length) { la += n(); lo += n(); out.push([la / 1e5, lo / 1e5]); } return out; };
const src = await readFile(new URL('../site/mountains.js', import.meta.url), 'utf8');
const places = [...src.matchAll(/\['([^']+)', '[^']*Alberta', ([\d.]+), (-[\d.]+)/g)].map((m) => [+m[2], +m[3]]);
const near = (pts) => pts.some(([la, lo]) => places.some(([a, b]) => Math.hypot((la - a) * 111.2, (lo - b) * 111.2 * Math.cos(a * Math.PI / 180)) < 40));
const pts = (x) => [].concat(x.EncodedPolyline || []).filter(Boolean).flatMap(line);
try {
  if (!places.length) throw new Error('no Alberta places in mountains.js');
  const roads = await get('v3/get/winterroads'), events = await get('v2/get/event').catch((e) => { console.log(`alberta: ${e.message}`); return null; });
  if (!roads.length) throw new Error('no road conditions in the answer');
  const r = roads.map((x) => ({ ...x, EncodedPolyline: undefined, pts: pts(x) })).filter((x) => near(x.pts));
  const e = events?.filter((x) => near([[x.Latitude, x.Longitude], ...pts(x)])).map((x) => ({ ...x, EncodedPolyline: undefined, DetourPolyline: undefined, pts: pts(x) }));
  await writeFile(OUT, JSON.stringify({ at: Date.now(), roads: r, events: e || null }));
  console.log(`alberta: ${r.length} of ${roads.length} road reports and ${e ? e.length : 'no'} events near ${places.length} places`);
} catch (e) { // keep the copy that is live now: whoever reads it checks its age
  console.log(`alberta: ${e.message}, keeping the last copy`);
  try { const x = await fetch(LIVE, { signal: AbortSignal.timeout(20000) }); if (x.ok) await writeFile(OUT, await x.text()); } catch {}
}
