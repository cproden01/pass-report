import { chromium, webkit } from 'playwright-core';
import { cardsAgree } from './consistency.mjs';
const SITE = 'https://cproden01.github.io/pass-report/'; let checks = 0; const bad = (...a) => console.log('DIAG bad', ...a); const BROKEN = /\bNaN\b|\bundefined\b|\[object |\bInfinity\b|null ?°|\bnull in\b/;
const b = null;
const safari = await webkit.launch().then((x) => { console.log('DIAG version', x.version()); return x; }).catch((e) => { bad('Safari', 'loading', `its engine didn't start: ${e.message.split('\n')[0]}`); return null; });
await Promise.all([['iPhone', 393, 'bellsbeach', safari], ['iPhone', 393, 'willamette', safari], ['Mac (Safari)', 1440, 'hoodoo', safari], ['iPhone', 375, 'willamette', safari]].filter((x) => x[3]).map(async ([name, width, pl, br]) => {
  const c = await br.newContext({ viewport: { width, height: 760 }, isMobile: width < 1000, hasTouch: width < 1000, deviceScaleFactor: 1, timezoneId: 'America/Los_Angeles', serviceWorkers: 'block' }), p = await c.newPage(), errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  try {
    await p.goto(`${SITE}?audit=${Date.now()}#${pl}`, { waitUntil: 'load', timeout: 60000 });
    await p.waitForTimeout(12000);
    (await p.evaluate(cardsAgree)).out.forEach((o) => bad(name, `cards disagree (${pl})`, o));
    for (const v of ['today', 'road', 'weather', 'road']) {
      await p.evaluate((v) => document.querySelector(`[data-goto-nav="${v}"]`)?.click(), v);
      await p.waitForTimeout(v === 'coast' ? 8000 : 2500); checks++;
      const r = await p.evaluate(() => ({ wide: document.documentElement.scrollWidth - document.documentElement.clientWidth, t: document.querySelector('main').innerText }));
      if (v === 'road') console.log('DIAG', name, width, pl, r.wide, await p.evaluate(() => JSON.stringify({ sel: !!document.querySelector('#routesel'), vis: document.querySelector('#routesel')?.offsetWidth, sw: document.documentElement.scrollWidth, y: scrollY, h: document.documentElement.scrollHeight, view: document.body.dataset.view || document.body.className })));
      if (r.wide > 2) bad(name, `${v} (${pl})`, `page is ${r.wide} px wider than the screen`);
      const m = v !== 'sources' && r.t.match(BROKEN); if (m) bad(name, `${v} (${pl})`, `broken text "${r.t.slice(Math.max(0, m.index - 40), m.index + 30).replace(/\s+/g, ' ')}"`);
    }
  } catch (e) { bad(name, 'loading', e.message); }
  for (const e of [...new Set(errs)].slice(0, 3)) bad(name, 'script error', e);
  await c.close();
}));


await safari.close();
