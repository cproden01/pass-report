// Check of the live app four times a day, run by .github/workflows/audit.yml in a real browser (and, for the phone and Mac pages,
// in Safari's engine).
// For each pass it opens every page and looks for: script errors, cards that couldn't load, broken text (NaN, undefined…),
// and three accuracy checks against the original sources:
//   1. the snow on each Day by day tile vs the NWS gridded forecast it comes from (next 3 days)
//   2. "Snow on the ground" vs the SNOTEL sensor's latest reading
//   3. the cards built on Open-Meteo have real numbers in them
// At every built-in place it also checks that the cards don't contradict each other (consistency.mjs).
// Writes $HISTORY_DIR/audit.json (shown on the Sources page through source-health.mjs) and pushes to ntfy when something is wrong.
import { createRequire } from 'node:module';
const { chromium, webkit } = createRequire(import.meta.url)('playwright'); // CommonJS load, so a global install works too
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { cardsAgree } from './consistency.mjs';

const SITE = process.env.SITE || 'https://cproden01.github.io/pass-report/';
const OUT = `${process.env.HISTORY_DIR || 'history'}/audit.json`;
const TOPIC = process.env.NTFY_TOPIC;
const PLACES = (process.env.PLACES || 'willamette,hoodoo,mthood,snoqualmie').split(',');
const VIEWS = ['today', 'road', 'weather', 'snow', 'avalanche', 'trip', 'sources'];
const OM_CARDS = { 's-powder': 'Snow coming', 's-bands': 'By elevation', 's-snow': 'Every source side by side', 's-level': 'Snow level', 's-spread': 'Every model, 10 days' };
const BROKEN = /\bNaN\b|\bundefined\b|\[object |\bInfinity\b|null ?°|\bnull in\b/;
const UA = { 'User-Agent': 'PassReport audit (github.com/cproden01/pass-report)', Accept: 'application/geo+json, application/json' };
const get = async (u, h) => { const r = await fetch(u, { headers: { ...UA, ...h }, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`HTTP ${r.status} ${u}`); return r.json(); };
const STATIONS = JSON.parse(readFileSync(new URL('../site/data/snotel-stations.json', import.meta.url), 'utf8')).stations || [];
// each pass's coordinates, read from the app's own built-in list
const APPJS = readFileSync(new URL('../site/app.js', import.meta.url), 'utf8');
const COORD = Object.fromEntries(PLACES.map((id) => { const m = APPJS.match(new RegExp(`\\{ id: '${id}'[^}]*?lat: ([-\\d.]+), lon: ([-\\d.]+)`)); return [id, m ? { lat: +m[1], lon: +m[2] } : null]; }));

const problems = [], notes = [], compared = [], grids = new Map();
let checks = 0;
const bad = (place, where, what) => problems.push({ place, where, what: String(what).slice(0, 220) });

// NWS gridded snow per local day, spread evenly over each period (the same way the app does it)
async function nwsSnowDays(lat, lon, own = []) {
  const pt = await get(`https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`);
  // NWS hands out copies up to an hour or so apart in age, so the page is checked against the copy it was given itself
  // (`own`: the grid answers this page received), and separately that copy may not be much older than the newest one
  const gs = []; for (const accept of ['*/*', 'application/geo+json', 'application/json']) gs.push((await get(pt.properties.forecastGridData, { Accept: accept })).properties);
  const up = (x) => Date.parse(x.updateTime) || 0, newest = (a) => a.reduce((x, y) => (up(y) > up(x) ? y : x));
  const mine = (await Promise.all(own.filter((x) => x.u.split('?')[0] === pt.properties.forecastGridData).map((x) => x.j))).filter(Boolean);
  const top = newest([...gs, ...mine]), g = mine.length ? newest(mine) : top, behind = Math.round((up(top) - up(g)) / 60e3), tz = pt.properties.timeZone;
  const day = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
  const dur = (d) => { const m = d.match(/P(?:(\d+)D)?T?(?:(\d+)H)?/); return (+(m[1] || 0)) * 24 + (+(m[2] || 0)) || 1; };
  const out = {};
  for (const { validTime, value } of g.snowfallAmount?.values || []) {
    if (value == null) continue;
    const [st, d] = validTime.split('/'), t0 = Date.parse(st), n = dur(d);
    for (let i = 0; i < n; i++) { const k = day(t0 + i * 3600e3); out[k] = (out[k] || 0) + value / 25.4 / n; }
  }
  return { days: out, behind };
}
async function snotelDepth(name) { // every reading of the last week, and the newest water in the snow
  const st = STATIONS.find((s) => s.n && name && s.n.toLowerCase() === name.toLowerCase()); if (!st) return null;
  const t = Date.now(), f = (x) => new Date(x).toISOString().slice(0, 10);
  const d = await get(`https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=${encodeURIComponent(st.t)}&elements=SNWD,WTEQ&duration=HOURLY&beginDate=${f(t - 7 * 864e5)}&endDate=${f(t + 864e5)}`);
  const el = (c) => (d?.[0]?.data || []).find((x) => x.stationElement.elementCode === c)?.values?.filter((x) => x.value != null) || [], v = el('SNWD'), w = el('WTEQ');
  return v.length ? { now: v[v.length - 1].value, all: v.map((x) => x.value), water: w.length ? w[w.length - 1].value : null } : null;
}

// GitHub's machines share addresses, and Open-Meteo's free daily limit is per address: when it is refusing this machine,
// cards built on it are not counted as problems (your own devices have their own address)
let omLimited = '';
try {
  const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=44&longitude=-122&hourly=temperature_2m&forecast_days=1', { signal: AbortSignal.timeout(20000) });
  if (!r.ok) omLimited = `Open-Meteo answered ${r.status}${r.status === 429 ? ' (limit for this shared address)' : ''}: ${(await r.text()).slice(0, 90)}`;
} catch (e) { omLimited = `Open-Meteo didn't answer: ${e.message}`; }
const refused = new Map();
if (omLimited) notes.push(`${omLimited}. Cards built on Open-Meteo weren't counted.`);
const OM_TEXT = /Open-Meteo|model comparison|powder board|forecast by elevation|forecast models|backpacking forecast/;
const b = await chromium.launch();
for (const pl of PLACES) {
  const c = await b.newContext({ viewport: { width: 1000, height: 900 }, timezoneId: 'America/Los_Angeles' });
  const p = await c.newPage(), errs = [];
  grids.set(p, []); p.on('response', (r) => { if (r.ok() && /\/gridpoints\/[A-Z]+\/\d+,\d+(\?|$)/.test(r.url())) grids.get(p).push({ u: r.url(), j: r.json().then((x) => x.properties).catch(() => null) }); });
  p.on('pageerror', (e) => errs.push(e.message));
  // a source that fails for a moment leaves out the header browsers want, which Chrome words as a CORS error: not a script error
  p.on('console', (m) => { const x = /^Access to fetch at '(https:\/\/[^/']+)/.exec(m.text()); if (x) { if (!refused.has(x[1])) refused.set(x[1], new Set()); refused.get(x[1]).add(pl); return; } if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|images\.wsdot|radar\.weather\.gov/.test(m.text())) errs.push(m.text()); });
  try {
    await p.goto(`${SITE}?audit=${Date.now()}#${pl}`, { waitUntil: 'load', timeout: 60000 });
    await p.waitForTimeout(15000);
    for (const v of VIEWS) {
      await p.evaluate((v) => document.querySelector(`[data-goto-nav="${v}"]`)?.click(), v);
      await p.waitForTimeout(v === 'today' ? 1500 : 7000);
      // the Sources page's health box quotes this check's own last report: leave it out, or old problems would be found again
      const cards = await p.evaluate(() => { const hb = [...document.querySelectorAll('.health')]; hb.forEach((e) => { e.style.display = 'none'; });
        const r = [...document.querySelectorAll('main section.card')].filter((s) => s.offsetParent).map((s) => ({ id: s.id, h: s.querySelector('h2')?.innerText || s.id, t: s.innerText }));
        hb.forEach((e) => { e.style.display = ''; }); return r; });
      for (const k of cards) {
        checks++;
        if (/Couldn.t reach/.test(k.t) && !(omLimited && (OM_CARDS[k.id] || OM_TEXT.test(k.t.match(/Couldn.t reach[^.]*\./)?.[0] || '')))) bad(pl, `${v} · ${k.h}`, k.t.match(/Couldn.t reach[^.]*\./)?.[0] || "couldn't load");
        const m = k.t.match(BROKEN); if (m) bad(pl, `${v} · ${k.h}`, `broken text "${k.t.slice(Math.max(0, m.index - 40), m.index + 30).replace(/\s+/g, ' ')}"`);
        if (OM_CARDS[k.id] && !/Couldn.t reach/.test(k.t) && !/\d/.test(k.t.replace(k.h, ''))) bad(pl, `${v} · ${k.h}`, 'card has no numbers (Open-Meteo data missing?)');
      }
      if (v === 'weather') {
        // 1. day tiles vs NWS
        const tiles = await p.evaluate(() => [...document.querySelectorAll('#s-days .day')].slice(0, 3).map((d) => ({ k: d.dataset.day, s: parseFloat(d.querySelector('.ds')?.innerText) || 0, snowText: /snow/.test(d.querySelector('.ds')?.innerText || '') })));
        const src = await p.evaluate(() => document.querySelector('#s-days')?.innerText.match(/From ([^.]*?) at/)?.[1] || '');
        if (/NWS/.test(src)) {
          const place = COORD[pl];
          if (place?.lat != null) {
            try {
              const { days: nws, behind } = await nwsSnowDays(place.lat, place.lon, grids.get(p));
              if (behind > 120) bad(pl, 'weather · Day by day', `the page uses an NWS forecast ${behind} minutes older than the newest one`);
              for (const t of tiles) {
                checks++;
                const want = nws[t.k] || 0, have = t.snowText ? t.s : 0;
                compared.push(`${pl} ${t.k}: tile ${have}", NWS ${want.toFixed(1)}"`);
                if (Math.abs(have - want) > 0.3 + 0.1 * want) bad(pl, `weather · Day by day ${t.k}`, `tile says ${have}" snow, NWS gridded forecast says ${want.toFixed(1)}"`);
              }
            } catch (e) { notes.push(`${pl}: NWS check skipped (${e.message})`); }
          }
        } else notes.push(`${pl}: hours came from ${src || 'an unknown source'}, NWS snow check skipped`);
      }
      if (v === 'snow') {
        // 2. snow on the ground vs SNOTEL
        const o = await p.evaluate(() => { const t = document.querySelector('#s-obs')?.innerText || ''; return { depth: parseFloat(t.match(/On the ground\s*([\d.]+)/)?.[1]), st: t.match(/Measured by the (.+?) SNOTEL/)?.[1], faulty: /depth sensor is misreading/.test(t) }; });
        if (o.st && Number.isFinite(o.depth)) {
          try {
            const d = await snotelDepth(o.st); checks++;
            if (d != null) compared.push(`${pl} snow depth: app ${o.depth}", SNOTEL ${d.now}"${o.faulty ? ' (the app says the sensor is misreading)' : ''}`);
            if (d == null) notes.push(`${pl}: SNOTEL ${o.st} had no recent depth`);
            // when the app says the sensor is misreading, its number must still be one the sensor gave this week, and the newest one must look wrong
            else if (o.faulty ? !d.all.some((x) => Math.abs(x - o.depth) <= 1) || (Math.abs(d.now - o.depth) < 4 && d.all.filter((x) => Math.abs(x - o.depth) > 15).length < 3) : Math.abs(d.now - o.depth) > 2) bad(pl, 'snow · Snow on the ground', `app says ${o.depth}" at ${o.st}${o.faulty ? ' and that the sensor is misreading' : ''}, SNOTEL's latest reading is ${d.now}"`);
            if (d?.water > 2 && o.depth > 40 && d.water / o.depth < 0.08) bad(pl, 'snow · Snow on the ground', `app says ${o.depth}" at ${o.st}, too deep for ${d.water}" of water`);
          } catch (e) { notes.push(`${pl}: SNOTEL check skipped (${e.message})`); }
        } else notes.push(`${pl}: couldn't read the snow depth or sensor name off the card, SNOTEL check skipped`);
      }
    }
  } catch (e) { bad(pl, 'loading', e.message); }
  for (const e of [...new Set(errs)].slice(0, 5)) bad(pl, 'script error', e);
  await c.close();
}
// 4. phone sizes: every page fits the screen (nothing slides sideways) and has no broken text
// the newest Safari here, an older one in the gate: Safari 26 let the Road page slide sideways, 27 didn't (Jan 2 2027)
const safari = await webkit.launch().catch((e) => { bad('Safari', 'loading', `its engine didn't start: ${e.message.split('\n')[0]}`); return null; });
await Promise.all([['iPhone', 393, 'bellsbeach', safari], ['iPhone', 393, 'willamette', safari], ['Mac (Safari)', 1440, 'hoodoo', safari], ['Pixel', 412, 'snoqualmie', b], ['small phone', 320, 'willamette', b]].filter((x) => x[3]).map(async ([name, width, pl, br]) => {
  const c = await br.newContext({ viewport: { width, height: 760 }, isMobile: width < 1000, hasTouch: width < 1000, deviceScaleFactor: 1, timezoneId: 'America/Los_Angeles', serviceWorkers: 'block' }), p = await c.newPage(), errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  try {
    await p.goto(`${SITE}?audit=${Date.now()}#${pl}`, { waitUntil: 'load', timeout: 60000 });
    await p.waitForTimeout(12000);
    (await p.evaluate(cardsAgree)).out.forEach((o) => bad(name, `cards disagree (${pl})`, o));
    for (const v of ['today', 'road', 'weather', 'snow', 'avalanche', 'trip', 'coast', 'ask', 'sources']) {
      await p.evaluate((v) => document.querySelector(`[data-goto-nav="${v}"]`)?.click(), v);
      await p.waitForTimeout(v === 'coast' ? 8000 : 2500); checks++;
      const r = await p.evaluate(() => ({ wide: document.documentElement.scrollWidth - document.documentElement.clientWidth, t: document.querySelector('main').innerText }));
      if (r.wide > 2) bad(name, `${v} (${pl})`, `page is ${r.wide} px wider than the screen`);
      const m = v !== 'sources' && r.t.match(BROKEN); if (m) bad(name, `${v} (${pl})`, `broken text "${r.t.slice(Math.max(0, m.index - 40), m.index + 30).replace(/\s+/g, ' ')}"`);
    }
  } catch (e) { bad(name, 'loading', e.message); }
  for (const e of [...new Set(errs)].slice(0, 3)) bad(name, 'script error', e);
  await c.close();
}));

// 5. the shared road ratings are fresh, and the page shows that number
try {
  const d = await get(`${SITE}data/ratings.json?t=${Date.now()}`), min = Math.round((Date.now() - d.at) / 60e3); checks++;
  if (min > 110) bad('all', 'road ratings', `the shared ratings are ${min} minutes old`);
  const gone = PLACES.filter((x) => !d.places[x]); if (gone.length) notes.push(`no shared rating for ${gone.join(', ')} right now`);
  const c = await b.newContext({ timezoneId: 'America/Los_Angeles', serviceWorkers: 'block' }), p = await c.newPage(), pl = PLACES[0];
  await p.goto(`${SITE}?audit=${Date.now()}#${pl}`); await p.waitForSelector('#s-rate .score b', { state: 'attached', timeout: 60000 }); await p.waitForTimeout(12000);
  const r = await p.evaluate(() => ({ s: +document.querySelector('#s-rate .score b').textContent, shared: /same on every device/.test(document.querySelector('#s-rate').textContent) }));
  if (r.shared && d.places[pl]) { checks++; compared.push(`${pl} rating: page ${r.s}, shared ${d.places[pl].s}`); if (r.s !== d.places[pl].s) { const d2 = await get(`${SITE}data/ratings.json?t=${Date.now()}`); if (r.s !== d2.places[pl]?.s) bad(pl, 'road rating', `page shows ${r.s}, the shared rating is ${d.places[pl].s}`); } }
  await c.close();
} catch (e) { bad('all', 'road ratings', e.message); }

// 5b. at every built-in place, the cards agree with each other. Open-Meteo is left out at US places (their forecast is the
// Weather Service's), so this doesn't use up its daily limit; Canadian places need it.
try {
  const c = await b.newContext({ viewport: { width: 1300, height: 1000 }, timezoneId: 'America/Los_Angeles', serviceWorkers: 'block' });
  await c.route(/\.(png|jpg|jpeg|pbf|webp)(\?|$)/i, (r) => r.abort());
  // place ids from the shared ratings; Canadian ones by their region in the mountain list
  const slug = (x) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const p0 = await c.newPage(); await p0.goto(SITE); const mt = await p0.evaluate(() => (window.MOUNTAINS || []).map((m) => [m[0], m[1]])); await p0.close();
  const ca = new Set(mt.filter(([, r]) => /(British Columbia|Alberta|\bBC|\bAB)$/.test(r)).map(([x]) => `m-${slug(x)}`));
  const ids = [...new Set([...Object.keys((await get(`${SITE}data/ratings.json?t=${Date.now()}`)).places), ...mt.map(([x]) => `m-${slug(x)}`)])].map((id) => [id, ca.has(id)]);
  if (ids.length < 40) throw new Error(`only ${ids.length} places found`);
  const look = async ([id, ca]) => { const p = await c.newPage(); try {
    if (!ca) await p.route(/open-meteo\.com/, (r) => r.abort());
    await p.goto(`${SITE}?audit=${Date.now()}#${id}`);
    await p.waitForFunction(() => { const t = document.querySelector('#s-sum .body')?.textContent || ''; return t && !/Reading every/.test(t) && !document.querySelector('#refresh.spin'); }, null, { timeout: 60000 }).catch(() => {});
    await p.waitForTimeout(1500); return await p.evaluate(cardsAgree); } finally { await p.close(); } };
  let n = 0, clash = 0; const todo = ids.filter(([, ca]) => !(ca && omLimited));
  await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = todo.shift());) { try {
    let r = await look(x); if (r.out.length) r = await look(x); // a card caught mid-refresh is not a contradiction: look again
    n++; checks += r.checks; if (r.out.length) { clash++; r.out.forEach((o) => bad(x[0], 'cards disagree', o)); } } catch (e) { bad(x[0], 'cards disagree check', e.message); } } }));
  await c.close(); compared.push(`cards compared with each other at ${n} places, ${clash} with a contradiction`);
} catch (e) { bad('all', 'cards disagree check', e.message); }

// 5c. British Columbia: a highway DriveBC says is closed, or covered in compact snow or ice, right at one of our places must show in its rating
try {
  const c = await b.newContext({ serviceWorkers: 'block' }), p0 = await c.newPage(); await p0.goto(SITE); const mt = await p0.evaluate(() => (window.MOUNTAINS || []).map((m) => m.slice(0, 4))); await c.close();
  const rate = (await get(`${SITE}data/ratings.json?t=${Date.now()}`)).places, bc = () => get('https://api.open511.gov.bc.ca/events?format=json&status=ACTIVE&limit=500'), rest = () => new Promise((r) => setTimeout(r, 30000)), // it refuses after many requests: wait and ask again
    ev = (await bc().catch(() => rest().then(bc)).catch(() => rest().then(bc))).events || [];
  const flat = (x) => (Array.isArray(x?.[0]) ? x.flatMap(flat) : x ? [x] : []), km = (la, lo, q) => Math.hypot((q[1] - la) * 111.2, (q[0] - lo) * 111.2 * Math.cos(la * Math.PI / 180));
  let n = 0;
  for (const [name, reg, la, lo] of mt.filter((m) => /British Columbia/.test(m[1]))) {
    const id = `m-${name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`, s = rate[id]?.s; if (s == null) continue; n++; checks++;
    for (const e of ev) { // the shared ratings can be an hour behind, and older reports count for less
      const age = Date.now() - Date.parse(e.updated), near = Math.min(Infinity, ...flat(e.geography?.coordinates).map((q) => km(la, lo, q))); if (age < 90 * 6e4 || near > 2) continue;
      if ((e.roads || []).some((x) => x.state === 'CLOSED' && /^Highway/.test(x.name)) && !e.schedule?.recurring_schedules && s < 10) bad(id, 'road · DriveBC', `rated ${s}, but DriveBC has it closed: ${e.description.slice(0, 120)}`);
      if (e.event_type === 'ROAD_CONDITION' && age < 20 * 36e5 && /compact snow|compact ice|black ice/i.test(e.description.split(' between ')[0]) && s < 5) bad(id, 'road · DriveBC', `rated ${s}, but DriveBC crews say: ${e.description.slice(0, 120)}`);
    }
  }
  compared.push(`${n} British Columbia places checked against DriveBC's own road reports and closures`);
} catch (e) { notes.push(`DriveBC check skipped (${e.message})`); }

// 5d. the ski areas' live video really plays inside this site (YouTube sometimes asks automated visitors to sign in: that is not a fault)
try {
  const c = await b.newContext({ viewport: { width: 1300, height: 900 }, timezoneId: 'America/Los_Angeles', serviceWorkers: 'block' });
  await Promise.all([['willamette', 2], ['snoqualmie', 3], ['m-mt-ashland', 1]].map(async ([id, n]) => {
    const p = await c.newPage(); await p.goto(`${SITE}?audit=${Date.now()}#${id}`); await p.waitForFunction(() => document.querySelector('#s-mtcams .camopen'), null, { timeout: 45000 });
    await p.evaluate(() => { document.querySelector('[data-goto-nav="snow"]').click(); document.querySelector('#s-mtcams .camopen').click(); });
    for (let i = 0; i < n; i++) {
      await p.waitForTimeout(11000); checks++;
      const title = await p.evaluate(() => document.querySelector('.cvtitle').textContent), f = p.frames().find((x) => /youtube\.com\/embed|brownrice/.test(x.url()));
      const s = f ? await f.evaluate(() => ({ t: (document.querySelector('.ytp-error-content, .ytp-error')?.textContent || '').replace(/\s+/g, ' ').slice(0, 140), v: document.querySelector('video')?.currentTime || 0, r: document.querySelector('video')?.readyState || 0 })).catch((e) => ({ t: e.message.slice(0, 80), v: 0, r: 0 })) : { t: 'no player', v: 0, r: 0 };
      if (s.t && !/bot|sign in/i.test(s.t)) bad(id, 'mountain cameras', `${title}: ${s.t}`); else compared.push(`camera ${title}: ${s.v > 0 || s.r > 1 ? 'video plays' : s.t || 'player open, no video seen yet'}`);
      await p.evaluate(() => document.querySelector('.cvnext').click());
    }
    await p.close();
  }));
  await c.close();
} catch (e) { notes.push(`mountain camera check skipped (${e.message.slice(0, 120)})`); }

// 6. links to other sites still exist (only "not found" and dead addresses count: many sites refuse automated visits)
{
  const src = ['app.js', 'mountains.js', 'index.html'].map((f) => readFileSync(new URL(`../site/${f}`, import.meta.url), 'utf8')).join('\n');
  const links = [...new Set(src.match(/https:\/\/[^\s'"`<>${}\\]+/g))].map((x) => x.replace(/[.,)]+$/, ''))
    .filter((x) => !/\/\/(api|data|air-quality|marine|basemap|elevation|tiles|services\d*|mapservices)[.-]|MapServer|FeatureServer|ImageServer|\/rest\/|awdbRest|[=?@/]cams\/$|[=?@]$|github\.com\/$|pass-report-live/.test(x)); // the last one is only an example in a comment
  const dead = [];
  const one = async (x) => { for (let i = 0; i < 2; i++) { try { const r = await fetch(x, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' }, signal: AbortSignal.timeout(20000) }); return r.status === 404 || r.status === 410 ? dead.push(`${x} (${r.status})`) : 0; } catch (e) { if (i && /ENOTFOUND/.test(String(e.cause?.code))) dead.push(`${x} (no such site)`); } } };
  const todo = [...links]; await Promise.all(Array.from({ length: 10 }, async () => { while (todo.length) await one(todo.shift()); }));
  checks += links.length; compared.push(`${links.length} links checked, ${dead.length} dead`);
  if (dead.length) notes.push(`Dead links: ${dead.join(', ')}`);
}
await b.close(); await safari?.close();

if (!compared.length) bad('all', 'audit', 'none of the accuracy comparisons ran: the audit needs fixing');
for (const [host, at] of refused) if (at.size >= 3) bad('sources', 'refused', `${host} did not answer the page at ${[...at].join(', ')}`); else notes.push(`${host} did not answer for a moment at ${[...at].join(', ')}`);
// a problem is sent once, and again in the morning if it's still there. Between 9 PM and 7 AM it comes without a sound.
const keyOf = (x) => `${x.place}|${x.where}|${x.what.replace(/[\d.]+/g, '#').slice(0, 60)}`, last = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
const known = new Set((last.problems || []).map(keyOf)), hour = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(Date.now());
const night = hour >= 21 || hour < 7, morning = !!process.env.MORNING, tell = problems.filter((x) => morning || !known.has(keyOf(x)));
writeFileSync(OUT, JSON.stringify({ at: Date.now(), checks, problems, notes, compared }, null, 1));
console.log(`audit: ${checks} checks, ${problems.length} problems`); problems.forEach((x) => console.log(' ✗', x.place, '|', x.where, '|', x.what)); notes.forEach((n) => console.log(' ·', n)); compared.forEach((n) => console.log(' =', n));
if (tell.length && TOPIC) {
  const lines = tell.slice(0, 8).map((x) => `✗ ${x.place}, ${x.where}: ${x.what}`);
  await fetch(`https://ntfy.sh/${encodeURIComponent(TOPIC)}`, { method: 'POST', body: `${lines.join('\n')}${tell.length > 8 ? `\n…and ${tell.length - 8} more` : ''}`,
    headers: { Title: `Pass Report check: ${tell.length} problem${tell.length === 1 ? '' : 's'}`, Priority: night ? '2' : '3', Tags: 'mag', Click: `${SITE}#sources` } }).catch(() => {});
}
