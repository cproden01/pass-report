// Works out the road rating once for every built-in place, so all devices show the same number.
// It opens the app itself in Chrome (?rate=1), so there is no second copy of the rating rules to keep in step.
// Result: site/data/ratings.json { at, places: { id: { s, est, why, w, add } } }. A place that is missing a source is
// left out (devices then work it out themselves).
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const SITE = new URL('../site/', import.meta.url), TYPES = { js: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json' };
const srv = createServer(async (q, r) => {
  const path = decodeURIComponent(new URL(q.url, 'http://x').pathname).slice(1) || 'index.html';
  try { if (path.includes('..')) throw 0; const b = await readFile(new URL(path, SITE)); r.writeHead(200, { 'content-type': TYPES[path.split('.').pop()] || 'application/octet-stream' }); r.end(b); } catch { r.writeHead(404); r.end(); }
}).listen(0, '127.0.0.1');
await new Promise((ok) => srv.once('listening', ok));
const HOME = `http://127.0.0.1:${srv.address().port}/`;

const at = Date.now(), places = {}, missing = [];
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });
const ctx = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'America/Los_Angeles' });
// outside data goes through Node and is shared between the tabs; only the sources the rating reads get through
const seen = new Map(), OK = /^https:\/\/(api\.weather\.gov\/(points|gridpoints)|data\.wsdot\.wa\.gov|wcc\.sc\.egov\.usda\.gov|api\.open-meteo\.com|api\.open511\.gov\.bc\.ca)/;
const load = (u) => seen.get(u) || seen.set(u, fetch(u, { headers: { 'User-Agent': 'PassReport (github.com/cproden01/pass-report)' }, signal: AbortSignal.timeout(15000) })
  .then(async (x) => { if (!x.ok) seen.delete(u); return { status: x.status, type: x.headers.get('content-type') || 'application/json', body: Buffer.from(await x.arrayBuffer()) }; })
  .catch((e) => { seen.delete(u); throw e; })).get(u);
await ctx.route((u) => u.hostname !== '127.0.0.1', async (r) => {
  const q = r.request(), u = q.url();
  if (q.method() !== 'GET' || !OK.test(u)) return r.abort();
  try { const x = await load(u); await r.fulfill({ status: x.status, headers: { 'content-type': x.type, 'access-control-allow-origin': '*' }, body: x.body }); } catch { await r.abort().catch(() => {}); }
});
const tab = async () => { const p = await ctx.newPage(); await p.goto(`${HOME}?rate=1`); await p.waitForFunction(() => window.ratePlace, null, { timeout: 20000 }); return p; };
const first = await tab(), ids = process.argv.length > 2 ? process.argv.slice(2) : await first.evaluate(() => window.rateIds), todo = [...ids];
const work = async (p) => { for (let id; (id = todo.shift());) {
  try {
    const { id: _, ...x } = await Promise.race([p.evaluate((i) => window.ratePlace(i), id), new Promise((_, no) => setTimeout(() => no(new Error('too slow')), 45000))]);
    if (x.miss) missing.push(`${id} (${x.miss.map((v, i) => (v ? '' : ['hours', 'NWS', 'road', 'WSDOT'][i])).filter(Boolean)})`); else places[id] = x;
  } catch (e) { missing.push(`${id} (${e.message.slice(0, 60)})`); await p.reload().catch(() => {}); await p.waitForFunction(() => window.ratePlace, null, { timeout: 20000 }).catch(() => {}); }
} };
await Promise.all([first, ...await Promise.all([1, 2, 3, 4, 5].map(tab))].map(work));
await browser.close(); srv.close();
await writeFile(new URL('data/ratings.json', SITE), JSON.stringify({ at, places }));
console.log(`ratings: ${Object.keys(places).length} of ${ids.length} places in ${Math.round((Date.now() - at) / 1000)} s`, missing.length ? `left out: ${missing.join(', ')}` : '');
process.exit(0);
