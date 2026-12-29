// one-off: open every page at many places, keep all the text, the raw source answers, and whether pictures load
import { createRequire } from 'node:module'; import { mkdirSync, writeFileSync } from 'node:fs'; import { gzipSync } from 'node:zlib';
const dump = (n, o) => { const z = gzipSync(JSON.stringify(o)).toString('base64'); for (let i = 0; i < z.length; i += 8000) console.log(`@@${n}@@${z.slice(i, i + 8000)}`); };
const { chromium } = createRequire(import.meta.url)('playwright');
const LIVE = 'https://cproden01.github.io/pass-report/', U = 'http://localhost:8765/', b = await chromium.launch(), ids = process.env.IDS.split(','); mkdirSync('out/raw', { recursive: true });
const one = async (id) => {
  const ph = id.startsWith('ph:'); if (ph) id = id.slice(3);
  const c = await b.newContext({ serviceWorkers: 'block', viewport: ph ? { width: 393, height: 852 } : { width: 1300, height: 950 }, isMobile: ph, hasTouch: ph, timezoneId: 'America/Los_Angeles' }), p = await c.newPage(), err = [], bad = {}, raw = [], out = {}, wide = [];
  p.on('pageerror', (e) => err.push(e.message)); const n = id.replace(/[^\w.-]/g, '_') + (ph ? '-ph' : '');
  p.on('requestfailed', (r) => { const e = r.failure()?.errorText || ''; if (!/ABORT/.test(e)) { const k = 'x ' + new URL(r.url()).host + ' ' + e; bad[k] = (bad[k] || 0) + 1; } });
  p.on('response', async (r) => { const u = new URL(r.url()); if (r.status() >= 400) { const k = r.status() + ' ' + u.host + u.pathname.slice(0, 50); bad[k] = (bad[k] || 0) + 1; return; } if (/open-meteo|tidesandcurrents|ndbc/.test(u.host)) { try { raw.push({ u: r.url(), b: await r.text() }); } catch {} } });
  await p.route(/localhost:8765\/data\//, async (r) => { const f = r.request().url().split('/data/')[1]; try { const x = await fetch(LIVE + 'data/' + f); await r.fulfill({ status: x.status, contentType: x.headers.get('content-type'), body: Buffer.from(await x.arrayBuffer()) }); } catch { await r.abort(); } });
  await p.goto(U + '#' + id); await p.waitForTimeout(12000);
  for (const v of ['today', 'road', 'weather', 'snow', 'avalanche', 'trip', 'coast', 'ask', 'sources', 'map3d']) {
    await p.evaluate((v) => document.querySelector(`[data-goto-nav="${v}"]`).click(), v); await p.waitForTimeout(/trip|coast|snow|weather|map3d/.test(v) ? 9000 : 2500);
    await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 700) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 250)); } }); await p.waitForTimeout(1500);
    const r = await p.evaluate(() => ({ w: document.documentElement.scrollWidth - innerWidth, h: (document.querySelector('header')?.innerText || '').replace(/\s+/g, ' '), c: [...document.querySelectorAll('main .card')].filter((k) => k.offsetParent).map((k) => [k.id, k.textContent.replace(/\s+/g, ' ').trim()]), img: [...document.querySelectorAll('main img')].filter((i) => i.offsetParent).map((i) => [i.closest('.card')?.id, i.complete && i.naturalWidth > 0, i.currentSrc.slice(0, 110)]) }));
    out[v] = r; if (r.w > 0) wide.push(`${v}:${r.w}`); await p.screenshot({ path: `out/${n}-${v}.png`, fullPage: v !== 'map3d' });
  }
  writeFileSync(`out/${n}.json`, JSON.stringify(out, null, 1)); for (const v in out) delete out[v].img0; dump(n, { out, raw: raw.filter((x) => x.b.length < 400000) }); await c.close();
  const odd = []; for (const v in out) { for (const [k, t] of out[v].c) { const m = t.match(/.{0,40}(undefined|NaN|\[object|Infinity|\bnull\b|Invalid Date).{0,30}/); if (m) odd.push(`${v}/${k}: ${m[0]}`); if (/Couldn't reach|isn't available right now|Loading$|Reading every/.test(t)) odd.push(`${v}/${k} FAIL ${t.match(/.{0,40}(Couldn't reach[^.]*|isn't available right now|Loading$|Reading every)/)[0]}`); if (t.length < 25) odd.push(`${v}/${k} EMPTY ${t}`); } const g = out[v].img, d = g.filter((x) => !x[1]); if (d.length) odd.push(`${v} pictures not loaded ${d.length}/${g.length}: ${[...new Set(d.map((x) => x[0] + ' ' + x[2]))].slice(0, 4).join(' ; ')}`); }
  console.log('##', n, 'err', JSON.stringify(err), 'wide', wide.join(), 'bad', JSON.stringify(bad), '\n   ' + odd.join('\n   '));
};
const todo = [...ids]; await Promise.all(Array.from({ length: 2 }, async () => { while (todo.length) { const id = todo.shift(); await one(id).catch((e) => console.log('##', id, 'FAILED', e.message)); } })); await b.close();
