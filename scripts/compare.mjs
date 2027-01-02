// What does a change to the site change? Opens every built-in place on one frozen moment, keeps the words on every card,
// and compares two versions of the site card by card. A change that should alter nothing must show nothing.
//   node scripts/compare.mjs record <data.json.gz>                       read every source once (needs internet)
//   node scripts/compare.mjs shot <data.json.gz> <out.json> [site folder] [part/of] [down]    the words on every card
//   node scripts/compare.mjs diff <before.json> <after.json>             what moved
// SHUFFLE=n: the sources answer in a different order, so a card that depends on who answers first shows up as a change
// "down" breaks a source on purpose: nws, odot, wsdot, bc, om, snotel, avy, alerts, tides
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { serve, chrome } from './local-site.mjs';
import { cardsAgree } from './consistency.mjs';
import { modelAnswer } from '../tests/model-weather.mjs';

const [cmd, A, B, SITE, PART = '1/1', DOWN = ''] = process.argv.slice(2), t0 = Date.now();
const BROKEN = /\bNaN\b|\bundefined\b|\[object |\bInfinity\b|null ?°|\bnull in\b|Invalid Date/;
const DOWNS = { nws: /api\.weather\.gov\/(points|gridpoints)/, alerts: /weather\.gov\/alerts|weather-alerts\/items/, odot: /oregon-(roads|passes)/, wsdot: /data\.wsdot/, bc: /open511|bc-roads/, om: /open-meteo|data\/om/, snotel: /usda\.gov/, avy: /avalanche/, tides: /tidesandcurrents/ };

if (cmd === 'diff') {
  const a = JSON.parse(readFileSync(A)), b = JSON.parse(readFileSync(B)), by = new Map(); let n = 0, same = 0;
  for (const id of Object.keys(b.cards)) for (const k of new Set([...Object.keys(a.cards[id] || {}), ...Object.keys(b.cards[id])])) {
    const x = a.cards[id]?.[k] ?? '', y = b.cards[id][k] ?? ''; if (x === y) { same++; continue; } n++;
    const w = x.split(' '), z = y.split(' '); let i = 0, j = 0; while (i < w.length && w[i] === z[i]) i++; while (j < w.length - i && j < z.length - i && w.at(-1 - j) === z.at(-1 - j)) j++;
    const cut = (s) => s.slice(Math.max(0, i - 4), s.length - j + 2).join(' ').slice(0, 260), key = k; if (!by.has(key)) by.set(key, []); by.get(key).push(`${id}\n      was: ${cut(w)}\n      now: ${cut(z)}`);
  }
  console.log(`${same} cards the same, ${n} changed`); for (const [k, v] of by) { console.log(`\n${k}: ${v.length} places`); v.slice(0, +(process.env.N || 4)).forEach((s) => console.log('   ', s)); }
  const say = (o) => Object.entries(o.bad || {}).flatMap(([id, l]) => l.map((m) => `${id}: ${m}`)), old = new Set(say(a)); say(b).filter((m) => !old.has(m)).forEach((m) => console.log(' ✗ new:', m.slice(0, 260))); console.log(`problems before ${old.size}, after ${say(b).length}`);
  process.exit(0);
}
const REC = cmd === 'record', day = REC ? { now: Date.now(), a: {} } : JSON.parse(gunzipSync(readFileSync(A))), LIVE = 'https://cproden01.github.io/pass-report/data/';
const { home, close } = await serve(SITE && SITE !== '.' ? pathToFileURL(SITE.endsWith('/') ? SITE : `${SITE}/`) : undefined), browser = await chrome();
const bare = (u) => { const x = new URL(u); return x.origin + x.pathname + (x.searchParams.get('stationTriplets') || ''); }, byPath = new Map(Object.keys(day.a).map((u) => [bare(u), u])), busy = new Map(), missed = new Set(), down = DOWNS[DOWN];
const read = (key, accept) => busy.get(key) || busy.set(key, fetch(key, { headers: { 'User-Agent': 'PassReport (github.com/cproden01/pass-report)', Accept: accept || '*/*' }, signal: AbortSignal.timeout(25000) }).then(async (x) => { if (x.ok) day.a[key] = { t: x.headers.get('content-type') || 'application/json', b: await x.text() }; else missed.add(`${x.status} ${key.slice(0, 110)}`); }).catch((e) => missed.add(`${e.name} ${key.slice(0, 110)}`))).get(key);
// 0, 0.4, 0.8 or 1.2 s late, by source, different for each place and each shuffle
const slowBy = (id, u) => { let h = +process.env.SHUFFLE * 7919; for (const c of id + (u.includes('/data/') ? u.split('/data/')[1].split(/[/?.]/)[0] : new URL(u).hostname + new URL(u).pathname.split('/')[1])) h = (h * 31 + c.charCodeAt(0)) >>> 0; return ((h >>> 7) % 4) * 400; };
const VIEWS = ['road', 'weather', 'snow', 'avalanche', 'trip', 'coast', 'sources', 'today'], cards = {}, bad = {};
async function one(id) {
  const c = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'America/Los_Angeles', viewport: { width: 1300, height: 1000 } }); await c.addInitScript(() => localStorage.setItem('rw.safety', '1'));
  const p = await c.newPage(), er = []; p.on('pageerror', (e) => er.push(`script error: ${e.message}`)); p.on('console', (m) => { if (/^code error/.test(m.text())) er.push(m.text()); }); await p.clock.setFixedTime(day.now);
  await p.route(/.*/, async (r) => {
    const u = r.request().url(), own = u.startsWith(home), type = r.request().resourceType(), data = own && /\/data\/(ratings|bc-roads|mtcams|oregon-roads|oregon-passes|ski|health|road-verify|verify|om\/|snow-depth)/.test(u);
    if (own && !data) return r.continue(); if (['image', 'font', 'media'].includes(type) || r.request().method() !== 'GET') return r.abort(); if (down?.test(u)) return r.abort();
    if (/data\/ratings/.test(u)) return r.fulfill({ status: 404, body: '' }); // work the rating out here
    if (process.env.SHUFFLE && /open-meteo/.test(u)) await new Promise((ok) => setTimeout(ok, slowBy(id, u)));
    if (/open-meteo\.com/.test(u) && !/geocoding|elevation\?/.test(u)) return r.fulfill({ json: modelAnswer(u, day.now / 1000) });
    if (process.env.SHUFFLE) await new Promise((ok) => setTimeout(ok, slowBy(id, u)));
    const key = data ? LIVE + u.split('/data/')[1].split('?')[0] : u; if (REC && !day.a[key]) await read(key, r.request().headers().accept);
    const hit = day.a[key] || day.a[byPath.get(bare(key))]; if (!hit) return r.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '' });
    return r.fulfill({ headers: { 'content-type': hit.t, 'access-control-allow-origin': '*' }, body: hit.b });
  });
  try {
    await p.goto(`${home}#${id}`);
    await p.waitForFunction(() => { const s = document.querySelector('#s-sum .body')?.textContent || ''; return s && !/Reading every/.test(s) && !document.querySelector('#refresh.spin'); }, null, { timeout: 40000 }).catch(() => er.push('the bottom line never finished'));
    // the coast page switches to a place on the water, so only that place opens it
    for (const v of VIEWS) { if (v === 'coast' && id !== 'bellsbeach' && !REC) continue; await p.evaluate((n) => document.querySelector(`[data-goto-nav="${n}"]`)?.click(), v); await p.waitForTimeout(REC ? 2500 : 200); }
    await p.waitForFunction((coast) => ![...document.querySelectorAll('main section.card')].some((x) => !x.hidden && (coast || !x.closest('[data-v="coast"]')) && /(Loading|Reading [\w ]+)$/.test(x.textContent.trim())), id === 'bellsbeach', { timeout: 8000 }).catch(() => {});
    await p.waitForTimeout(300); const g = await p.evaluate(cardsAgree); er.push(...g.out);
    cards[id] = await p.evaluate((coast) => Object.fromEntries([['top', document.querySelector('.hero') || document.querySelector('#hero')], ...[...document.querySelectorAll('main section.card')].filter((x) => coast || !x.closest('[data-v="coast"]')).map((x) => [x.id, x])].filter(([, e]) => e).map(([k, e]) => { const c = e.cloneNode(true); c.querySelectorAll('script,style').forEach((x) => x.remove()); c.querySelectorAll('*').forEach((x) => x.append(' ')); return [k, e.hidden ? '(hidden)' : c.textContent.replace(/\s+/g, ' ').trim()]; })), id === 'bellsbeach');
    for (const [k, t] of Object.entries(cards[id])) { const m = t.match(BROKEN); if (m) er.push(`${k}: broken text "${t.slice(Math.max(0, m.index - 40), m.index + 30)}"`); }
  } catch (e) { er.push(`failed: ${e.message.slice(0, 120)}`); }
  if (er.length) bad[id] = er; await c.close();
}
const f = await (await browser.newContext({ serviceWorkers: 'block' })).newPage(); await f.goto(`${home}?rate=1`); await f.waitForFunction(() => window.rateIds, null, { timeout: 20000 });
let ids = await f.evaluate(() => window.rateIds); await f.close(); const [pt, of] = PART.split('/').map(Number); ids = ids.filter((_, i) => i % of === pt - 1); if (process.env.IDS) ids = process.env.IDS.split(',');
const todo = [...ids]; await Promise.all(Array.from({ length: +(process.env.TABS || 5) }, async () => { for (let id; (id = todo.shift());) await one(id); }));
await browser.close(); close();
if (REC) { writeFileSync(A, gzipSync(JSON.stringify(day))); console.log(`recorded ${Object.keys(day.a).length} answers; not read: ${missed.size}`); [...missed].slice(0, 25).forEach((m) => console.log('  ', m)); } else writeFileSync(B, JSON.stringify({ cards, bad }));
console.log(`${Object.keys(cards).length} places, ${Object.values(bad).flat().length} problems, ${Math.round((Date.now() - t0) / 1000)} s`); Object.entries(bad).slice(0, 30).forEach(([k, v]) => console.log(' ✗', k, v.join(' | ').slice(0, 300)));
process.exit(0);
