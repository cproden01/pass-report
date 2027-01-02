// The gate: a new version of the site must pass this before it goes live (see deploy.yml).
// It opens the app on one recorded day (tests/day.json.gz, clock stopped at that moment) with no internet, so the same code always
// gives the same result, and checks: made-up calm, storm and road-report days against answers known in advance; that no two cards
// contradict each other; no script errors or broken text; nothing wider than a phone; and that a source being down never leaves a
// card stuck on "Loading".
//   node scripts/gate.mjs            check
//   node scripts/gate.mjs --record   record a new day (needs internet)
//   node scripts/gate.mjs --clock [1/2]   every place as the hour and the day change, a page left open past midnight, and both
//                                         daylight saving days
//   node scripts/gate.mjs --places [1/3]   every place in a dry spell, a storm, a thaw and with old crew reports, then with each
//                                          source down (tests/places.json.gz, from compare.mjs record). 1/3: the first third of it
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { serve, chrome } from './local-site.mjs';
import { cardsAgree } from './consistency.mjs';
import { modelAnswer } from '../tests/model-weather.mjs';

const CLOCK = process.argv.includes('--clock'), ALL = CLOCK || process.argv.includes('--places'), PART = (/^\d+\/\d+$/.exec(process.argv.at(-1)) || ['1/1'])[0].split('/').map(Number);
const DAY = new URL(ALL ? '../tests/places.json.gz' : '../tests/day.json.gz', import.meta.url), REC = process.argv.includes('--record');
const PLACES = ['willamette', 'snoqualmie', 'bellsbeach', 'm-whistler-blackcomb'], VIEWS = ['today', 'road', 'weather', 'snow', 'avalanche', 'trip', 'coast', 'sources'];
const BROKEN = /\bNaN\b|\bundefined\b|\[object |\bInfinity\b|null ?°|\bnull in\b|Invalid Date/;
const day = REC ? { now: Date.now(), a: {} } : JSON.parse(gunzipSync(readFileSync(DAY))), NOW = day.now;
const { home, close } = await serve(), browser = await chrome(), t0 = Date.now(), fails = [];
const bare = (u) => { const x = new URL(u); return x.origin + x.pathname + (x.searchParams.get('stationTriplets') || ''); }, byPath = new Map(Object.keys(day.a).map((u) => [bare(u), u]));
const LIVE = 'https://cproden01.github.io/pass-report/data/';

// one NWS value for every hour of the forecast, in the units NWS uses
const moodsAt = (NOW) => {
  const flat = (v, sum) => Array.from({ length: 32 }, (_, i) => ({ validTime: `${new Date(Math.floor(NOW / 216e5) * 216e5 + (i - 1) * 216e5).toISOString().slice(0, 19)}+00:00/PT6H`, value: sum ? v * 6 : v }));
  const two = (a, b, sum) => flat(0).map((x, i) => ({ ...x, value: (i < 7 ? a : b) * (sum ? 6 : 1) })); // a for the first day and a half, then b
  const M = { // °C, mm an hour
    calm: { temperature: flat(7.2), snowfallAmount: flat(0, 1), quantitativePrecipitation: flat(0, 1), snowLevel: flat(2750), probabilityOfPrecipitation: flat(3), windGust: flat(15), iceAccumulation: flat(0, 1), weather: { values: [] } },
    storm: { temperature: flat(-5), snowfallAmount: flat(12.7, 1), quantitativePrecipitation: flat(0.9, 1), snowLevel: flat(300), probabilityOfPrecipitation: flat(95), windGust: flat(30), iceAccumulation: flat(0, 1), weather: { values: [] } },
    thaw: { temperature: two(-5, 7), snowfallAmount: two(12.7, 0, 1), quantitativePrecipitation: flat(0.9, 1), snowLevel: two(300, 3600), probabilityOfPrecipitation: flat(95), windGust: flat(30), iceAccumulation: flat(0, 1), weather: { values: [] } },
    freeze: { temperature: flat(-5), snowfallAmount: flat(0, 1), quantitativePrecipitation: flat(0, 1), snowLevel: flat(300), probabilityOfPrecipitation: flat(3), windGust: flat(15), iceAccumulation: flat(0, 1), weather: { values: [] } }, // after five days at 45°F
  };
  // it snowed until this hour and is dry and cold from now on, with a forecast that starts now (NWS drops the hours that are over)
  M.over = Object.fromEntries(Object.entries(M.freeze).map(([k, v]) => [k, Array.isArray(v) ? v.map((x, i) => ({ ...x, validTime: `${new Date(Math.floor(NOW / 36e5) * 36e5 + i * 216e5).toISOString().slice(0, 19)}+00:00/PT6H` })) : v]));
  return M;
};
const MOODS = { [NOW]: moodsAt(NOW) };
const WA = ['Snoqualmie Pass I-90', 'Stevens Pass US 2', 'White Pass US 12'];
let bcAll; const bcCopy = (now) => ({ at: now - 12e5, events: (bcAll ||= [...new Map(Object.entries(day.a).filter(([k]) => /open511/.test(k)).flatMap(([, x]) => JSON.parse(x.b).events || []).map((e) => [e.id, e])).values()]) });
async function open(id, { mood, crew, crewAge, bc, down, slow, jump, phone, shut, late, ice, warm, noSensors, shared, at: now = NOW, rate, run } = {}) {
  const c = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'America/Los_Angeles', viewport: phone ? { width: 375, height: 740 } : { width: 1300, height: 1000 }, isMobile: !!phone, hasTouch: !!phone });
  await c.addInitScript(() => localStorage.setItem('rw.safety', '1'));
  const p = await c.newPage(), err = []; p.on('pageerror', (e) => err.push(e.message)); p.on('console', (m) => { if (/^code error/.test(m.text())) err.push(m.text()); });
  if (run) await p.clock.install({ time: now }); else await p.clock.setFixedTime(now); // run: the clock ticks, and a check can wind it on
  let moved = 0;
  await p.route(/.*/, async (r) => {
    const u = r.request().url(), own = u.startsWith(home), type = r.request().resourceType();
    const data = own && /\/data\/(ratings|bc-roads|mtcams|oregon-roads|oregon-passes|ski|health|road-verify|road-ice|verify|om\/)/.test(u);
    if (own && !data) return r.continue();
    if (type === 'image' || type === 'font') return r.abort();
    if (down?.test(u)) return r.abort();
    if (bc && /open511|bc-roads/.test(u)) { // DriveBC: a crew report and maybe a closure, on the highway at Whistler (Hwy 99)
      const ev = (type, d, state) => ({ id: d, event_type: type, severity: 'MINOR', updated: new Date(now - 40 * 6e4).toISOString(), description: `${d} between A Street (Squamish) and B Street (Whistler). Last update: just now.`, schedule: { intervals: ['2026-12-01T00:00/'] }, geography: { type: 'LineString', coordinates: [[-123.1, 49.8], [-122.958, 50.1], [-122.9, 50.2]] }, roads: [{ name: 'Highway 99', state }] });
      return r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { at: now - 20 * 6e4, events: [ev('ROAD_CONDITION', bc[0], 'ALL_LANES_OPEN'), ...(bc[1] ? [ev('INCIDENT', 'Vehicle incident. Road closure', bc[1])] : [])] } });
    }
    if (slow?.test(u)) return; // never answers
    if (/data\/road-ice/.test(u) && ice) return r.fulfill({ json: { at: now, wa: Object.fromEntries(WA.map((n) => [n, { at: now - ice * 36e5, p: 'Packed snow' }])) } });
    if (late) { let h = late * 7919; for (const c of u.includes('/data/') ? u.split('/data/')[1].split(/[/?.]/)[0] : new URL(u).hostname + new URL(u).pathname.split('/')[1]) h = (h * 31 + c.charCodeAt(0)) >>> 0; await new Promise((ok) => setTimeout(ok, ((h >>> 7) % 4) * 400)); } // the sources answer in another order
    if (/data\/mtcams/.test(u)) return r.fulfill({ json: { at: now, errors: [], pics: {}, resorts: [{ id: 'willamette', name: 'Willamette Pass Resort', lat: 43.5966, lon: -122.0336, page: 'https://example.com/', cams: [
      { n: 'Base Area', src: 'live video', play: 'https://www.youtube.com/embed/aaaaaaaaaaa?autoplay=1' }, { n: 'Old photo', src: 'photo', img: 'https://example.com/a.jpg', photoAt: now - 5 * 36e5 }] }] } });
    if (/open-meteo\.com/.test(u) && !/geocoding|elevation\?/.test(u)) return r.fulfill({ json: modelAnswer(u, (now + moved) / 1000, mood === 'freeze' ? 'calm' : mood) });
    if (typeof shared === 'function' && /data\/ratings/.test(u)) return r.fulfill({ json: shared() });
    if (shared && /data\/ratings/.test(u)) return r.fulfill({ json: { at: now - 9 * 6e4, places: { [id]: shared } } });
    if (/data\/(ratings|om\/)/.test(u)) return r.fulfill({ status: 404, body: '' }); // work everything out here
    const key = data ? LIVE + u.split('/data/')[1].split('?')[0] : u;
    if (REC && !day.a[key]) { try { const x = await fetch(key, { headers: { 'User-Agent': 'PassReport (github.com/cproden01/pass-report)', Accept: r.request().headers().accept || '*/*' }, signal: AbortSignal.timeout(20000) }); if (x.ok) day.a[key] = { t: x.headers.get('content-type') || 'application/json', b: await x.text() }; } catch {} }
    if (/data\/bc-roads/.test(u) && !day.a[key]) return r.fulfill({ json: bcCopy(now) }); // the job's own copy of DriveBC, always fresh
    const hit = day.a[key] || day.a[byPath.get(bare(key))];
    if (!hit) return r.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '' });
    let b = hit.b;
    if (mood && /\/gridpoints\/[A-Z]+\/\d+,\d+$/.test(bare(u))) { const j = JSON.parse(b), P = j.properties; for (const [k, v] of Object.entries((MOODS[now] ||= moodsAt(now))[mood])) P[k] = Array.isArray(v) ? { ...P[k], values: v } : v; b = JSON.stringify(j); }
    if (jump && /usda\.gov/.test(u)) { // a depth sensor that fails for its last 9 hours
      const j = JSON.parse(b); for (const e of j[0]?.data || []) if (e.stationElement.elementCode === 'SNWD') { const v = e.values.filter((x) => x.value != null); (jump === 'earlier' ? v.slice(-14, -3) : v.slice(-9)).forEach((x, i) => { x.value = [88, 31, 90, 64, 120, 84, 7, 95, 100, 110, 6][i]; }); } b = JSON.stringify(j);
    }
    if (shut && /oregon-roads/.test(u)) { const j = JSON.parse(b), [route, lat, lon] = shut; j.incidents.push({ route, where: `${route}, test closure`, sub: 'Landslide', type: 'Hazard', text: 'The road is closed.', closed: true, seasonal: false, severity: '', updated: new Date(now - 36e5).toISOString(), lat, lon }); b = JSON.stringify(j); }
    if (shut && /RoadAlerts\/FeatureServer\/2/.test(u)) { const [route, lat, lon] = shut; b = JSON.stringify({ features: [{ attributes: { HeadlineMessage: `${route} is closed by a slide (test).`, RoadClosedFlag: 1, Road: route, EventCategoryDescription: 'Closure', EventPriorityID: 1 }, geometry: { paths: [[[lon, lat], [lon + 0.01, lat]]] } }] }); }
    if (crew) {
      const [w, road, rule] = crew;
      if (/oregon-roads/.test(u)) { const j = JSON.parse(b); for (const x of j.reports) Object.assign(x, { weather: w, pavement: road, chains: rule, updated: new Date(now - (crewAge || 2 / 3) * 36e5).toISOString(), ice: ice ? { at: now - ice * 36e5, p: 'Spots of Ice' } : undefined }); if (noSensors) j.stations = []; if (warm) for (const x of j.stations) { x.temp = warm; x.road = warm; x.updated = new Date(now - 6e5).toISOString(); } b = JSON.stringify(j); }
      if (/oregon-passes/.test(u)) { const j = JSON.parse(b); j.passes = []; b = JSON.stringify(j); }
      if (/TravelInfoMtPassReports/.test(u)) { const j = JSON.parse(b); for (const f of j.features) Object.assign(f.attributes, { Weather: w, RoadCondition: road, PublicMessage1: rule, PublicMessage2: rule }); b = JSON.stringify(j); }
    }
    return r.fulfill({ headers: { 'content-type': hit.t, 'access-control-allow-origin': '*' }, body: b });
  });
  if (rate) { await p.goto(`${home}?rate=1`); await p.waitForFunction(() => window.ratePlace, null, { timeout: 20000 }); return { p, err, done: () => c.close() }; }
  await p.goto(`${home}#${id}`);
  await p.waitForFunction(() => { const s = document.querySelector('#s-sum .body')?.textContent || ''; return s && !/Reading every/.test(s) && !document.querySelector('#refresh.spin'); }, null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(1200);
  return { p, err, done: () => c.close(), wind: async (ms) => { moved += ms; await p.clock.runFor(ms); } };
}
const num = (re, t) => { const m = re.exec(t || ''); return m ? +m[1] : null; };
const face = (p) => p.evaluate(() => { const t = (s) => (document.querySelector(s)?.innerText || '').replace(/\s+/g, ' '); return { sign: t('#sign'), sum: t('#s-sum'), rate: t('#s-rate') || document.querySelector('#s-rate')?.textContent.replace(/\s+/g, ' ') || '', days: [...document.querySelectorAll('#s-days .day')].map((x) => x.innerText.replace(/\s+/g, ' ')) }; });

const jobs = [], job = (name, id, o, check) => jobs.push(async () => {
  const say = (m) => fails.push(`${name} · ${id}: ${m}`);
  let x; try {
    x = await open(id, o); const r = await x.p.evaluate(cardsAgree); r.out.forEach(say);
    if (check) await check(x.p, say, x);
    x.err.forEach((e) => say(`script error: ${e}`));
  } catch (e) { say(e.message.slice(0, 160)); } finally { await x?.done(); }
});
// 0. every place, on bad days and with each source down
if (ALL) {
  const q = await (await browser.newContext({ serviceWorkers: 'block' })).newPage(); await q.goto(`${home}?rate=1`); await q.waitForFunction(() => window.rateIds, null, { timeout: 20000 });
  const ids = await q.evaluate(() => window.rateIds); await q.close();
  if (CLOCK) {
    // Jan 2 2027: a rating shared at 10:57 PM, read at 11:03, stood beside a sentence from a newer forecast, and one from before
    // midnight was used for the new day. So: work the shared ratings out just before the hour, and open every place just after.
    const LA = (d, h, m) => { const x = Date.parse(`${d}T${h}:${m}:00Z`); return x + (+new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(x) === (+h + 16) % 24 ? 8 : 7) * 36e5; };
    const before = async (t) => { const todo = [...ids], places = {}; await Promise.all([1, 2, 3, 4].map(async () => { const x = await open('', { at: t, rate: true }); for (let id; (id = todo.shift());) { const { id: _, miss, ...r } = await x.p.evaluate((i) => window.ratePlace(i), id); if (!miss) places[id] = r; } x.err.forEach((e) => fails.push(`rating job: ${e}`)); await x.done(); })); return { at: t, places }; };
    const dayOf = (p) => p.evaluate(() => [...document.querySelectorAll('#s-days .day')].map((x) => x.textContent.replace(/\s+/g, ' ')));
    for (const [name, t0, t1] of [['11 PM', LA('2027-01-01', 22, 57), LA('2027-01-01', 23, '03')], ['midnight', LA('2027-01-01', 23, 57), LA('2027-01-02', '00', '04')]]) {
      const rates = await before(t0); if (Object.keys(rates.places).length < ids.length - 3) fails.push(`only ${Object.keys(rates.places).length} places rated before ${name}`);
      for (const id of ids) job(`as it turns ${name}`, id, { at: t1, shared: () => rates }, async (p, say) => {
        const f = await face(p), s = num(/^(\d+) ?\/10/, f.sign), r = rates.places[id]; if (s == null) say('no rating');
        else if (r && !(r.until <= t1) && s !== r.s && !(r.s < 3 && s === 3)) say(`shows ${s}, the shared rating is ${r.s}`);
      });
    }
    const first = (t, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric' }).format(t), MT = 'America/Denver', PT = 'America/Los_Angeles';
    // the page is left open and the day changes under it: within its own 10-minute refresh it has to be the new day everywhere
    for (const [id, tz, t] of [['willamette', PT, LA('2027-01-01', 23, 57)], ['m-heavenly', PT, LA('2027-01-01', 23, 57)], ['bellsbeach', PT, LA('2027-01-01', 23, 57)], ['m-snowbird', MT, LA('2027-01-01', 22, 57)]]) job('left open past midnight', id, { at: t, run: true }, async (p, say, x) => {
      const d0 = (await dayOf(p))[0] || ''; if (!d0.includes(first(t, tz))) say(`starts on "${d0.slice(0, 30)}"`);
      await x.wind(11 * 6e4); await p.waitForTimeout(6000); const d1 = (await dayOf(p))[0] || ''; if (!d1.includes(first(t + 11 * 6e4, tz))) say(`still shows "${d1.slice(0, 30)}"`);
      (await p.evaluate(cardsAgree)).out.forEach((m) => say(`after midnight: ${m}`));
    });
    // the days the clocks change have 23 and 25 hours: seven days in a row, the right one first, and 12 in on a full day of storm
    for (const [name, d, near] of [['clocks go forward', '2027-03-14', '2027-03-13'], ['clocks go back', '2027-11-07', '2027-11-06']]) for (const [day, h, m] of [[near, 23, 50], [d, '00', 30], [d, '03', 30], [d, 15, '05'], [d, 23, 40]]) for (const [id, tz] of [['willamette', PT], ['m-snowbird', MT], ['bellsbeach', PT]]) {
      const t = LA(day, h, m); job(`${name}, ${day} ${h}:${m}`, id, { at: t, mood: 'storm', down: /oregon-(roads|passes)/ }, async (p, say) => {
        const ds = await dayOf(p), base = Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(t)}T12:00:00Z`);
        for (let i = 0; i < 6; i++) { const want = first(base + i * 864e5, 'UTC'), n = num(/([\d.]+)″ snow/, ds[i]); if (!new RegExp(`${want}(?!\\d.?°?\\d* *°)`).test(ds[i] || '')) say(`day ${i + 1} is "${(ds[i] || '').slice(0, 24)}", should be ${want}`); if (i && i < 5 && !(n >= 11 && n <= 13)) say(`${want} has ${n} in of snow, should be about 12`); }
      });
    }
  }
  const DAYS = {
    'dry spell': [{ mood: 'calm', crew: ['Clear', 'Bare and dry', 'No restrictions'] }, (f, say, s) => { f.days.forEach((d) => { if (/″ snow/.test(d)) say(`a dry day shows snow: ${d}`); }); if (s > 4 && !/DriveBC crews/.test(f.sign)) say(`road rating is ${s} on a dry spell`); }],
    storm: [{ mood: 'storm', crew: ['Snowing', 'Packed snow', 'Chains required'] }, (f, say, s) => { if (s == null || s < 5) say(`road rating is ${s} in a storm`); if (/^Bottom line (Good|Nothing bad)/i.test(f.sum)) say(`the headline sounds good in a storm: ${f.sum.slice(0, 90)}`); f.days.slice(1, 4).forEach((d) => { if (!/″ snow/.test(d)) say(`a storm day shows no snow: ${d}`); }); }],
    thaw: [{ mood: 'thaw', crew: ['Snowing', 'Packed snow', 'Chains required'] }, (f, say, s) => { if (s == null || s < 5) say(`road rating is ${s} before a thaw`); f.days.slice(3, 6).forEach((d) => { if (/″ snow/.test(d)) say(`a 45°F day shows snow: ${d}`); }); }],
    'old crew report': [{ mood: 'calm', crew: ['Cloudy', 'Packed snow', 'Chains required'], crewAge: 120 }, (f, say) => { if (/TripCheck|ODOT crews/.test(f.sign) && /chains required/i.test(f.sign)) say(`a five-day-old chain rule leads the page: ${f.sign.slice(0, 120)}`); }],
  };
  if (!CLOCK) for (const [name, [o, test]] of Object.entries(DAYS)) for (const id of ids) job(name, id, o, async (p, say) => { const f = await face(p); test(f, say, num(/^(\d+) ?\/10/, f.sign)); });
  // the order the sources answer in may not change a word (Jan 2 2027: the temperature by elevation and the snow conditions did)
  const words = (p) => p.evaluate(() => Object.fromEntries([document.querySelector('#sign'), ...document.querySelectorAll('main section.card')].filter((x) => x && !/^s-(map|fresh|radar)$/.test(x.id) && !x.closest('[data-v="coast"]')).map((x) => [x.id, x.hidden ? '' : x.textContent.replace(/\s+/g, ' ')])));
  if (!CLOCK) for (const id of ['willamette', 'snoqualmie', 'm-donner-pass', 'm-whistler-blackcomb', 'hoodoo', 'm-mt-baker-ski-area']) for (const late of [1, 4]) job('sources answer in another order', id, {}, async (p, say) => {
    await p.waitForTimeout(1500); const a = await words(p), y = await open(id, { late }); try { await y.p.waitForTimeout(3000); const b = await words(y.p);
      for (const k of Object.keys(a)) if (a[k] !== b[k]) { let i = 0; while (a[k][i] === b[k][i]) i++; say(`${k} changes: "${a[k].slice(Math.max(0, i - 30), i + 50)}" or "${b[k].slice(Math.max(0, i - 30), i + 50)}"`); } } finally { await y.done(); }
  });
  // a source that is down has to be named, and nothing may read as good news about it
  const LOST = [
    ['weather alerts', /weather\.gov\/alerts|weather-alerts\/items/, ['willamette', 'snoqualmie', 'm-mammoth-mountain', 'm-whistler-blackcomb'], /Couldn't check.*?weather alerts/i, /None right now for this spot|No Environment Canada alerts/],
    ['the Weather Service', /api\.weather\.gov/, ['willamette', 'hoodoo', 'm-mammoth-mountain'], /Couldn't check.*?(National Weather Service|weather alerts)/i, /only covers the United States|No Environment Canada alerts|None right now for this spot/],
    ['ODOT', /oregon-(roads|passes)/, ['willamette', 'mthood', 'm-mt-bachelor'], /Couldn't check.*?ODOT/i, /No crew report here|No pass report wired|No DOT cameras? (found )?near/],
    ['WSDOT', /data\.wsdot/, ['snoqualmie', 'm-stevens-pass', 'm-white-pass'], /Couldn't check.*?WSDOT/i, /No crew report here|No pass report wired|No DOT cameras? (found )?near/],
    ['DriveBC', /open511|bc-roads/, ['m-whistler-blackcomb'], /Couldn't check.*?DriveBC/i, /No crew report here|No pass report wired|No closures reported/],
    ['the forecast', /open-meteo|data\/om|weather\.gov/, ['willamette', 'm-whistler-blackcomb'], /Couldn't check.*?hourly forecast/i, /No rain or snow forecast, next|0″ in 48 h|No big change/],
    ['the avalanche centers', /avalanche/, ['snoqualmie', 'm-whistler-blackcomb'], /Also not read.*?avalanche forecast/i, /No forecast here|No avalanche center forecasts this spot/],
    ['the snow sensor', /usda\.gov/, ['willamette', 'hoodoo'], /Also not read.*?snow sensor/i, /No measured snow/],
  ];
  if (!CLOCK) for (const [name, down, at, named, good] of LOST) for (const id of at.filter((x) => ids.includes(x) || fails.push(`${name}: there is no place "${x}"`) < 0)) job(`${name} down`, id, { down }, async (p, say) => {
    const t = await p.evaluate(() => Object.fromEntries(['sign', 's-sum', 's-tiles', 's-alerts', 's-road', 's-cams', 's-cam1', 's-avy', 's-fcst', 's-obs'].map((k) => [k, (document.getElementById(k)?.textContent || '').replace(/\s+/g, ' ')])));
    if (!named.test(t['s-sum'])) say(`the bottom line doesn't say it couldn't be checked: ${t['s-sum'].slice(0, 160)}`);
    if (/^Bottom line ?Good\. Normal/.test(t['s-sum']) && !/avalanche|snow sensor/.test(name)) say('the headline says "Good"');
    for (const [k, x] of Object.entries(t)) { const m = x.match(good); if (m) say(`${k} still reads as good news: "${m[0]}"`); }
  });
}
// 1. every page on the recorded day, computer and phone
if (!ALL) for (const id of PLACES) for (const phone of [false, true]) job(phone ? 'phone' : 'computer', id, { phone }, async (p, say) => {
  for (const v of VIEWS) {
    await p.evaluate((n) => document.querySelector(`[data-goto-nav="${n}"]`)?.click(), v); await p.waitForTimeout(REC ? 6000 : 900);
    const s = await p.evaluate(() => ({ w: document.documentElement.scrollWidth - innerWidth, c: [...document.querySelectorAll('main section.card')].filter((x) => x.offsetParent).map((x) => [x.id, x.innerText]) }));
    if (s.w > 1) say(`the ${v} page is ${s.w} px too wide`);
    for (const [k, t] of s.c) { const m = t.match(BROKEN); if (m) say(`${v}/${k}: broken text "${t.slice(Math.max(0, m.index - 30), m.index + 30).replace(/\s+/g, ' ')}"`); }
  }
});
if (!REC && !ALL) {
  // 2. days with known answers. Storm: 12.7 mm (half an inch) of snow every hour is 12 in on a full day
  for (const id of ['willamette', 'snoqualmie']) {
    const score = (lo, hi) => async (p, say) => { const f = await face(p), s = num(/^(\d+) ?\/10/, f.sign); if (s == null || s < lo || s > hi) say(`road rating is ${s}, should be ${lo === hi ? lo : `${lo} to ${hi}`}`); return f; };
    job('calm, dry road', id, { mood: 'calm', crew: ['Clear', 'Bare and dry', 'No restrictions'] }, async (p, say) => { const f = await score(0, 1)(p, say); f.days.forEach((d) => { if (/″ snow/.test(d)) say(`a calm day shows snow: ${d}`); }); });
    job('storm, packed snow, chains', id, { mood: 'storm', crew: ['Snowing', 'Packed snow', 'Chains required'] }, async (p, say) => {
      const f = await score(8, 9)(p, say); f.days.slice(1, 4).forEach((d) => { const n = num(/([\d.]+)″ snow/, d); if (n !== 12) say(`a day with 12 in of snow shows ${n}: ${d}`); });
      if (!/chains/i.test(f.sum)) say('the bottom line does not mention chains');
    });
    // bare at midday, icy again by evening (24 of 27 times in Dec 2026): at least 3 within a day of ice while it is cold
    for (const ice of [5, 30]) job(`bare road, ice ${ice} hours ago`, id, { mood: 'freeze', crew: ['Clear', 'Bare Pavement', 'No restrictions'], ice }, async (p, say) => {
      const f = await score(ice === 5 ? 3 : 0, ice === 5 ? 4 : 2)(p, say), t = await p.evaluate(() => Object.fromEntries(['s-rate', 's-ice', 's-road'].map((k) => [k, document.getElementById(k)?.textContent || ''])));
      for (const k of Object.keys(t)) if (/crews reported (spots of ice|packed snow) 5 h/i.test(t[k]) !== (ice === 5)) say(`${k} ${ice === 5 ? 'does not mention' : 'still mentions'} the ice: ${t[k].replace(/\s+/g, ' ').slice(0, 200)}`);
    });
    job('calm, slush in places', id, { mood: 'calm', crew: ['Cloudy', 'Bare and wet with slush in places', 'No restrictions'] }, async (p, say) => { await score(3, 4)(p, say); });
    job('calm, compact snow', id, { mood: 'calm', crew: ['Cloudy', 'Compact snow and ice', 'Traction tires advised'] }, async (p, say) => { await score(6, 8)(p, say); });
    job('road closed', id, { mood: 'storm', crew: ['Snowing', 'Closed', 'Pass closed'] }, async (p, say) => { const f = await face(p); if (!/closed/i.test(f.sign + f.sum)) say('a closed pass is not shown as closed'); });
  }
  // a closed road makes the pass closed only when it is the pass's own highway, or right there; a side road 7 miles off is only named
  for (const [name, id, shut, want] of [['its own highway closed', 'willamette', ['OR-58', 43.66, -122.2], true], ['a side road closed 7 miles off', 'willamette', ['OR-429', 43.55, -121.91], false], ['its own highway closed', 'snoqualmie', ['I-90', 47.36, -121.3], true], ['a side road closed 6 miles off', 'snoqualmie', ['SR 903', 47.36, -121.33], false]])
    job(name, id, { mood: 'calm', crew: ['Clear', 'Bare and dry', 'No restrictions'], shut }, async (p, say) => { const f = await face(p), s = num(/^(\d+) ?\/10/, f.sign); if ((s === 10) !== want) say(`road rating is ${s}`); if (!want && !/Closure on/i.test(f.sum)) say('the closure is not named under Watch for'); });
  // "no closures" may only be said when the closures were read (Jan 1 2027: ODOT refused, and the card said there were none)
  for (const [id, who, down] of [['willamette', 'ODOT', /oregon-roads/], ['snoqualmie', 'WSDOT', /RoadAlerts\/FeatureServer\/2/], ['m-whistler-blackcomb', 'DriveBC', /open511|bc-roads/], ['willamette', '', null]]) job(who ? `${who} closures unreadable` : 'closures readable', id, { down }, async (p, say) => {
    await p.evaluate(() => document.querySelector('[data-goto-nav="road"]').click()); await p.waitForTimeout(1500);
    const t = await p.evaluate(() => (document.querySelector('#s-inc')?.innerText || '').replace(/\s+/g, ' '));
    if (who && (!t.includes(`Couldn't read ${who}`) || /No crashes, closures or hazards reported/.test(t))) say(`the closures card does not say it could not check: ${t.slice(0, 160)}`);
    if (!who && /Couldn't read|list is from/.test(t)) say(`the closures card says it could not check, but it could: ${t.slice(0, 160)}`);
  });
  // a crew report from five days ago may not lead the page (Jan 1 2027: "Expect to need chains" from Dec 27, next to 4/10)
  for (const id of ['willamette', 'hoodoo']) job('crew report five days old', id, { mood: 'calm', crew: ['Cloudy', 'Packed snow', 'Chains required'], crewAge: 120 }, async (p, say) => {
    const f = await face(p); if (/chains required|need chains/i.test(f.sign + f.sum)) say(`an old chain rule is shown as current: ${f.sign.slice(0, 120)}`);
    if (!/too old/i.test(f.sign)) say(`the sign does not say the report is too old: ${f.sign.slice(0, 120)}`);
  });
  job('no agency covers it', 'm-mammoth-mountain', {}, async (p, say) => {
    await p.evaluate(() => document.querySelector('[data-goto-nav="road"]').click()); await p.waitForTimeout(1500);
    const t = await p.evaluate(() => (document.querySelector('#s-inc')?.innerText || '').replace(/\s+/g, ' '));
    if (/No crashes, closures or hazards reported/.test(t) || !/can't tell you whether a road is closed/.test(t)) say(`the closures card claims to have checked: ${t.slice(0, 160)}`);
  });
  // 3. a source that is down: nothing may stay on "Loading", and the page still has a bottom line
  for (const [n, down] of Object.entries({ 'Weather Service': /weather\.gov/, 'Open-Meteo': /open-meteo|data\/om/, 'road reports': /wsdot|oregon-(roads|passes)|open511/, SNOTEL: /usda\.gov/, 'tides and avalanche': /tidesandcurrents|avalanche/, everything: /^https:/ })) for (const id of ['willamette', 'bellsbeach']) job(`${n} down`, id, { down }, async (p, say) => {
    for (const v of ['road', 'weather', 'snow', 'trip', 'coast']) { await p.evaluate((n) => document.querySelector(`[data-goto-nav="${n}"]`)?.click(), v); await p.waitForTimeout(500); } // some cards load when their page is opened
    await p.waitForTimeout(9000);
    const stuck = await p.evaluate(() => [...document.querySelectorAll('main section.card')].filter((x) => !x.hidden && !x.classList.contains('noroute') && /(Loading|Reading [\w ]+)$/.test(x.textContent.trim())).map((x) => x.id));
    if (stuck.length) say(`stuck on Loading: ${stuck.join(', ')}`);
  });
}
if (!REC && !ALL) {
  for (const [bc, lo, hi] of [[['Slippery sections and Compact snow'], 6, 8], [['Black ice, Slippery sections, Compact snow and Compact ice'], 8, 9], [['Slushy sections'], 3, 5], [['Limited visibility with fog'], 0, 4], [['Slippery sections', 'SOME_LANES_CLOSED'], 4, 6], [['Compact snow', 'CLOSED'], 10, 10]])
    job(`DriveBC: ${bc.join(', ')}`, 'm-whistler-blackcomb', { mood: 'calm', bc }, async (p, say) => { const f = await face(p), s = num(/^(\d+) ?\/10/, f.sign); if (s == null || s < lo || s > hi) say(`road rating is ${s}, should be ${lo} to ${hi}`); if (hi === 10 && !/No opening time/.test(f.sum)) say('a closed road is given a time to open'); });
  job('DriveBC refuses: the copy is used', 'm-whistler-blackcomb', { mood: 'calm', bc: ['Compact snow'], down: /open511/ }, async (p, say) => { const f = await face(p), s = num(/^(\d+) ?\/10/, f.sign); if (s == null || s < 6) say(`road rating is ${s} with compact snow in the site's own copy`); });
  // snow conditions with known answers: cold half-inch-an-hour snow is powder, 45°F is slush, 45°F and then a hard freeze is ice
  for (const [mood, want] of [['storm', /^(Powder|Windblown)$/], ['calm', /^Slushy$/], ['freeze', /^Icy$/]]) job(`snow conditions: ${mood}`, 'willamette', { mood }, async (p, say) => {
    await p.evaluate(() => document.querySelector('[data-goto-nav="snow"]').click());
    const w = await p.evaluate(() => [...document.querySelectorAll('#s-best .day')].map((x) => x.querySelector('.cchip')?.textContent || 'nothing')); w.slice(1, 5).forEach((x) => { if (!want.test(x)) say(`a day is rated ${x}`); });
    const hr = await p.evaluate(() => { document.querySelectorAll('#s-cond [data-cday]')[1].click(); document.querySelectorAll('#s-cond .shr')[20].click(); return { n: document.querySelectorAll('#s-cond .shr').length, d: document.querySelector('#s-cond .cdet')?.textContent || '', on: [...document.querySelectorAll('#s-cond .shr')].findIndex((x) => x.getAttribute('aria-pressed') === 'true') }; });
    if (hr.n < 20 || hr.on !== 20 || !/Wet-bulb/.test(hr.d) || BROKEN.test(hr.d)) say(`hour by hour does not work: ${hr.n} hours, picked ${hr.on}, "${hr.d.slice(0, 80)}"`);
  });
  job('mountain cameras', 'willamette', { mood: 'calm' }, async (p, say) => {
    const t = await p.evaluate(() => ({ hid: document.getElementById('s-mtcams').hidden, n: document.querySelectorAll('#s-mtcams figure').length, x: document.getElementById('s-mtcams').textContent }));
    if (t.hid || t.n !== 2) say(`shows ${t.n} of 2 cameras`); if (!/photo from 5 h/.test(t.x)) say('an old photo does not say so');
    await p.evaluate(() => { document.querySelector('[data-goto-nav="snow"]').click(); document.querySelector('#s-mtcams .camopen').click(); });
    const v = await p.evaluate(() => document.querySelector('.cvimg iframe')?.src || ''); if (!/youtube/.test(v)) say('the live video does not open');
    await p.evaluate(() => document.getElementById('refresh').click()); await p.waitForFunction(() => !document.getElementById('refresh').classList.contains('spin'), null, { timeout: 20000 }).catch(() => {}); // a refresh while watching must not swap in the road cameras
    await p.evaluate(() => document.querySelector('.cvnext').click()); const nx = await p.evaluate(() => document.querySelector('.cvtitle').textContent); if (!/Old photo/.test(nx)) say(`"next" went to ${nx}`);
    await p.evaluate(() => document.querySelector('.cvx').click()); if (await p.evaluate(() => document.querySelectorAll('.cvimg iframe').length)) say('the video keeps playing after closing');
  });
  job('mountain cameras: none at the beach', 'bellsbeach', { mood: 'calm' }, async (p, say) => { if (await p.evaluate(() => !document.getElementById('s-mtcams').hidden)) say('shows ski area cameras'); });
  // Jan 1 2027: "gained 2 in" from a sensor that had read 6 to 120 in all day, with no new water weighed
  job('bare road, ice 5 hours ago, now 45°F', 'willamette', { mood: 'calm', crew: ['Clear', 'Bare Pavement', 'No restrictions'], ice: 5, warm: 45 }, async (p, say) => { const s = num(/^(\d+) ?\/10/, (await face(p)).sign); if (s == null || s > 2) say(`road rating is ${s}, should be 0 to 2`); });
  // crews report rain with the air at freezing and no road sensor near: this crashed the rating until Jan 2 2027
  job('rain at freezing, no road sensor', 'willamette', { mood: 'freeze', crew: ['Rain', 'Bare Pavement', 'No restrictions'], down: /observations/, noSensors: true }, async (p, say) => { const s = num(/^(\d+) ?\/10/, (await face(p)).sign); if (!(s >= 4)) say(`road rating is ${s}, should be at least 4`); });
  // a road with no crew report: snow that just ended still counts, the sentence belongs to the shared number, and an estimate made
  // before midnight is not used after it (Jan 2 2027: "4/10, mostly dry", and 2/10 on a day with 15 in of snow coming)
  const noCrew = /oregon-(roads|passes)|usda\.gov/, est = { s: 5, est: true, base: 5, why: ['No crew report here (shared).'], text: 'Shared sentence about snow.', w: '', add: 0 };
  const day1 = async (p) => { const f = await face(p); return { s: num(/^(\d+) ?\/10/, f.sign), rate: f.rate, drive: await p.evaluate(() => document.querySelector('#daydetail .drive')?.textContent || '') }; };
  job('no crew report, snow just ended', 'willamette', { mood: 'over', down: noCrew }, async (p, say) => { const x = await day1(p); if (!(x.s >= 4) || !/in the last 6 hours/.test(x.rate)) say(`rated ${x.s}: ${x.rate.slice(0, 300)}`); });
  job('no crew report, shared estimate', 'willamette', { mood: 'freeze', down: noCrew, shared: { ...est, until: NOW + 36e5 } }, async (p, say) => { const x = await day1(p); if (x.s !== 5 || !/Shared sentence/.test(x.drive)) say(`rated ${x.s} with "${x.drive.slice(0, 200)}"`); });
  job('no crew report, estimate from before midnight', 'willamette', { mood: 'freeze', down: noCrew, shared: { ...est, until: NOW - 6e4 } }, async (p, say) => { const x = await day1(p); if (x.s === 5 || /Shared sentence/.test(x.drive)) say(`still uses it: ${x.s}, "${x.drive.slice(0, 200)}"`); });
  for (const jump of [true, 'earlier']) job(`snow sensor misreading${jump === true ? '' : ' earlier today'}`, 'willamette', { jump }, async (p, say) => {
    const t = await p.evaluate(() => ({ obs: document.querySelector('#s-obs')?.textContent || '', tile: document.querySelector('#s-tiles')?.textContent || '' })), d = num(/On the ground\s*([\d.]+) in/, t.obs), q = num(/· ([\d.]+)″ on the ground/, t.tile);
    if (!/depth sensor is misreading/.test(t.obs)) say('does not say the depth sensor is misreading'); if (d == null || d > 45 || q !== d) say(`shows ${d} in (tile ${q}) from a sensor that is misreading`); if (/gained [\d.]+ in of snow/.test(await p.evaluate(() => document.body.textContent))) say('quotes a gain from a sensor that is misreading');
  });
  job('tides never answer', 'bellsbeach', { slow: /tidesandcurrents/ }, async (p, say) => {
    await p.evaluate(() => document.querySelector('[data-goto-nav="coast"]')?.click()); await p.waitForTimeout(5000);
    const stuck = await p.evaluate(() => ['s-cwind', 's-baro', 's-humid', 's-sun', 's-crain', 's-cpast'].filter((x) => /(Loading|Reading [\w ]+)$/.test(document.getElementById(x)?.textContent.trim() || 'Loading'))); if (stuck.length) say(`waiting on the tides: ${stuck.join(', ')}`);
  });
}
if (PART[1] > 1) jobs.splice(0, jobs.length, ...jobs.filter((_, i) => i % PART[1] === PART[0] - 1));
const total = jobs.length;
await Promise.all(Array.from({ length: REC ? 2 : 5 }, async () => { for (let j; (j = jobs.shift());) await j(); }));
await browser.close(); close();
if (REC) { writeFileSync(DAY, gzipSync(JSON.stringify(day), { level: 9 })); console.log(`recorded ${Object.keys(day.a).length} answers`); }
console.log(`gate${process.env.BROWSER === 'webkit' ? ' in Safari\'s engine' : ''}: ${total} situations, ${fails.length} problems, ${Math.round((Date.now() - t0) / 1000)} s`); fails.slice(0, 40).forEach((f) => console.log(' ✗', f.slice(0, 300)));
process.exit(fails.length ? 1 : 0);
