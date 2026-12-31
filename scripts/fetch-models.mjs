// Collects the weather model data (Open-Meteo) for every built-in place, once for everyone, so visitors don't each use up the
// free service's daily limit. Runs with every update of the site but only asks for what is due.
// Result: site/data/om/<place>/<kind>.json { at, u, d } and site/data/om/index.json { places: { id: { kind: at } } }.
// The addresses come from the app itself (window.omUrlsOf), so there is no second list to keep in step.
import { mkdir, readFile, writeFile, readdir, rm, appendFile } from 'node:fs/promises';
import { serve, chrome } from './local-site.mjs';

const OUT = new URL('../site/data/om/', import.meta.url), H = 3600e3, now = Date.now();
// how often each kind is asked for, in hours. All together about 6,500 of the 10,000 a day the free service allows.
const EVERY = { meteo: 1.8, prof: 3.8, precip: 3.8, spread: 3.8, models: 3.8, coast: 3.8, ens: 5.8, trip: 5.8, air: 11.5 };
const MAX_COST = 450, TIME = 150e3; // per run: the limit is 600 a minute
// the service counts more than 10 variables, or more than 14 days, as several requests
const cost = (u) => { const q = new URL(u).searchParams, n = (k) => (q.get(k) || '').split(',').filter(Boolean).length;
  return Math.max(1, ((n('hourly') + n('daily') + n('current')) * Math.max(1, n('models'))) / 10); };

const { home, close } = await serve(), browser = await chrome();
const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
await page.route((u) => u.hostname !== '127.0.0.1', (r) => r.abort());
await page.goto(`${home}?rate=1`); await page.waitForFunction(() => window.omUrlsOf, null, { timeout: 20000 });
const urls = await page.evaluate(() => window.omUrlsOf());
await browser.close(); close();

const file = (id, k) => new URL(`${id}/${k}.json`, OUT), have = {};
await mkdir(OUT, { recursive: true });
for (const e of await readdir(OUT, { withFileTypes: true })) if (e.isDirectory() && !urls[e.name]) await rm(new URL(`${e.name}/`, OUT), { recursive: true });
const jobs = [];
for (const [id, ks] of Object.entries(urls)) for (const [k, u] of Object.entries(ks)) {
  const j = await readFile(file(id, k), 'utf8').then(JSON.parse).catch(() => null), ok = j?.u === u && now - j.at < 36 * H;
  if (ok) (have[id] ||= {})[k] = j.at;
  const late = ok ? (now - j.at) / H / (EVERY[k] || 4) : 99;
  if (late >= 1) jobs.push({ id, k, u, late, cost: cost(u) });
}
jobs.sort((a, b) => b.late - a.late || (a.k === 'meteo' ? -1 : 0) - (b.k === 'meteo' ? -1 : 0));
let spent = 0, done = 0, stop = '', failed = 0; const due = jobs.length;
const work = async () => { for (let x; !stop && (x = jobs.shift());) {
  if (spent + x.cost > MAX_COST || Date.now() - now > TIME) { stop ||= 'the rest next time'; break; }
  spent += x.cost;
  try {
    const r = await fetch(x.u, { signal: AbortSignal.timeout(20000) }), d = await r.json().catch(() => null);
    // GitHub's machines share addresses: another one asking at the same moment is a short wait, not the daily limit
    if (r.status === 429 && /concurrent/i.test(d?.reason || '') && (x.tries = (x.tries || 0) + 1) < 4) { jobs.unshift(x); spent -= x.cost; await new Promise((ok) => setTimeout(ok, 4000)); continue; }
    if (r.status === 429) { stop = `refused: ${String(d?.reason || 'over the limit').slice(0, 90)}`; break; } // no retry: keep what we have, the next run tries again
    if (!r.ok || !d?.hourly?.time?.length) throw new Error(`HTTP ${r.status}`);
    const at = Date.now();
    await mkdir(new URL(`${x.id}/`, OUT), { recursive: true });
    await writeFile(file(x.id, x.k), JSON.stringify({ at, u: x.u, d })); (have[x.id] ||= {})[x.k] = at; done++;
  } catch (e) { if (++failed > 8) stop = `too many failures (${e.message})`; }
} };
await Promise.all([1, 2, 3].map(work));
await writeFile(new URL('index.json', OUT), JSON.stringify({ at: Date.now(), places: have }));
if (done && process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'changed=1\n');
const total = Object.values(urls).reduce((a, k) => a + Object.keys(k).length, 0), n = Object.values(have).reduce((a, k) => a + Object.keys(k).length, 0);
console.log(`models: ${done} of ${due} due collected (cost ${Math.round(spent)}), ${n} of ${total} files ready in ${Math.round((Date.now() - now) / 1000)} s`, failed ? `${failed} failed` : '', stop);
process.exit(0);
