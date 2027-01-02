// The gate: a new version of the site must pass this before it goes live (see deploy.yml).
// It opens the app on one recorded day (tests/day.json.gz, clock stopped at that moment) with no internet, so the same code always
// gives the same result, and checks: made-up calm, storm and road-report days against answers known in advance; that no two cards
// contradict each other; no script errors or broken text; nothing wider than a phone; and that a source being down never leaves a
// card stuck on "Loading".
//   node scripts/gate.mjs            check
//   node scripts/gate.mjs --record   record a new day (needs internet)
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { serve, chrome } from './local-site.mjs';
import { cardsAgree } from './consistency.mjs';
import { modelAnswer } from '../tests/model-weather.mjs';

const DAY = new URL('../tests/day.json.gz', import.meta.url), REC = process.argv.includes('--record');
const PLACES = ['willamette', 'snoqualmie', 'bellsbeach', 'm-whistler-blackcomb'], VIEWS = ['today', 'road', 'weather', 'snow', 'avalanche', 'trip', 'coast', 'sources'];
const BROKEN = /\bNaN\b|\bundefined\b|\[object |\bInfinity\b|null ?°|\bnull in\b|Invalid Date/;
const day = REC ? { now: Date.now(), a: {} } : JSON.parse(gunzipSync(readFileSync(DAY))), NOW = day.now;
const { home, close } = await serve(), browser = await chrome(), t0 = Date.now(), fails = [];
const bare = (u) => { const x = new URL(u); return x.origin + x.pathname + (x.searchParams.get('stationTriplets') || ''); }, byPath = new Map(Object.keys(day.a).map((u) => [bare(u), u]));
const LIVE = 'https://cproden01.github.io/pass-report/data/';

// one NWS value for every hour of the forecast, in the units NWS uses
const flat = (v, sum) => Array.from({ length: 32 }, (_, i) => ({ validTime: `${new Date(Math.floor(NOW / 216e5) * 216e5 + (i - 1) * 216e5).toISOString().slice(0, 19)}+00:00/PT6H`, value: sum ? v * 6 : v }));
const MOODS = { // °C, mm an hour
  calm: { temperature: flat(7.2), snowfallAmount: flat(0, 1), quantitativePrecipitation: flat(0, 1), snowLevel: flat(2750), probabilityOfPrecipitation: flat(3), windGust: flat(15), iceAccumulation: flat(0, 1), weather: { values: [] } },
  storm: { temperature: flat(-5), snowfallAmount: flat(12.7, 1), quantitativePrecipitation: flat(0.9, 1), snowLevel: flat(300), probabilityOfPrecipitation: flat(95), windGust: flat(30), iceAccumulation: flat(0, 1), weather: { values: [] } },
  freeze: { temperature: flat(-5), snowfallAmount: flat(0, 1), quantitativePrecipitation: flat(0, 1), snowLevel: flat(300), probabilityOfPrecipitation: flat(3), windGust: flat(15), iceAccumulation: flat(0, 1), weather: { values: [] } }, // after five days at 45°F
};
async function open(id, { mood, crew, crewAge, bc, down, slow, jump, phone, shut } = {}) {
  const c = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'America/Los_Angeles', viewport: phone ? { width: 375, height: 740 } : { width: 1300, height: 1000 }, isMobile: !!phone, hasTouch: !!phone });
  await c.addInitScript(() => localStorage.setItem('rw.safety', '1'));
  const p = await c.newPage(), err = []; p.on('pageerror', (e) => err.push(e.message));
  await p.clock.setFixedTime(NOW);
  await p.route(/.*/, async (r) => {
    const u = r.request().url(), own = u.startsWith(home), type = r.request().resourceType();
    const data = own && /\/data\/(ratings|bc-roads|mtcams|oregon-roads|oregon-passes|ski|health|road-verify|verify|om\/)/.test(u);
    if (own && !data) return r.continue();
    if (type === 'image' || type === 'font') return r.abort();
    if (down?.test(u)) return r.abort();
    if (bc && /open511|bc-roads/.test(u)) { // DriveBC: a crew report and maybe a closure, on the highway at Whistler (Hwy 99)
      const ev = (type, d, state) => ({ id: d, event_type: type, severity: 'MINOR', updated: new Date(NOW - 40 * 6e4).toISOString(), description: `${d} between A Street (Squamish) and B Street (Whistler). Last update: just now.`, schedule: { intervals: ['2026-12-01T00:00/'] }, geography: { type: 'LineString', coordinates: [[-123.1, 49.8], [-122.958, 50.1], [-122.9, 50.2]] }, roads: [{ name: 'Highway 99', state }] });
      return r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { at: NOW - 20 * 6e4, events: [ev('ROAD_CONDITION', bc[0], 'ALL_LANES_OPEN'), ...(bc[1] ? [ev('INCIDENT', 'Vehicle incident. Road closure', bc[1])] : [])] } });
    }
    if (slow?.test(u)) return; // never answers
    if (/data\/mtcams/.test(u)) return r.fulfill({ json: { at: NOW, errors: [], pics: {}, resorts: [{ id: 'willamette', name: 'Willamette Pass Resort', lat: 43.5966, lon: -122.0336, page: 'https://example.com/', cams: [
      { n: 'Base Area', src: 'live video', play: 'https://www.youtube.com/embed/aaaaaaaaaaa?autoplay=1' }, { n: 'Old photo', src: 'photo', img: 'https://example.com/a.jpg', photoAt: NOW - 5 * 36e5 }] }] } });
    if (/open-meteo\.com/.test(u) && !/geocoding|elevation\?/.test(u)) return r.fulfill({ json: modelAnswer(u, NOW / 1000, mood === 'freeze' ? 'calm' : mood) });
    if (/data\/(ratings|om\/)/.test(u)) return r.fulfill({ status: 404, body: '' }); // work everything out here
    const key = data ? LIVE + u.split('/data/')[1].split('?')[0] : u;
    if (REC && !day.a[key]) { try { const x = await fetch(key, { headers: { 'User-Agent': 'PassReport (github.com/cproden01/pass-report)', Accept: r.request().headers().accept || '*/*' }, signal: AbortSignal.timeout(20000) }); if (x.ok) day.a[key] = { t: x.headers.get('content-type') || 'application/json', b: await x.text() }; } catch {} }
    const hit = day.a[key] || day.a[byPath.get(bare(key))];
    if (!hit) return r.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '' });
    let b = hit.b;
    if (mood && /\/gridpoints\/[A-Z]+\/\d+,\d+$/.test(bare(u))) { const j = JSON.parse(b), P = j.properties; for (const [k, v] of Object.entries(MOODS[mood])) P[k] = Array.isArray(v) ? { ...P[k], values: v } : v; b = JSON.stringify(j); }
    if (jump && /usda\.gov/.test(u)) { // a depth sensor that fails for its last 9 hours
      const j = JSON.parse(b); for (const e of j[0]?.data || []) if (e.stationElement.elementCode === 'SNWD') { const v = e.values.filter((x) => x.value != null); v.slice(-9).forEach((x, i) => { x.value = [88, 31, 90, 64, 120, 84, 7, 95, 100][i]; }); } b = JSON.stringify(j);
    }
    if (shut && /oregon-roads/.test(u)) { const j = JSON.parse(b), [route, lat, lon] = shut; j.incidents.push({ route, where: `${route}, test closure`, sub: 'Landslide', type: 'Hazard', text: 'The road is closed.', closed: true, seasonal: false, severity: '', updated: new Date(NOW - 36e5).toISOString(), lat, lon }); b = JSON.stringify(j); }
    if (shut && /RoadAlerts\/FeatureServer\/2/.test(u)) { const [route, lat, lon] = shut; b = JSON.stringify({ features: [{ attributes: { HeadlineMessage: `${route} is closed by a slide (test).`, RoadClosedFlag: 1, Road: route, EventCategoryDescription: 'Closure', EventPriorityID: 1 }, geometry: { paths: [[[lon, lat], [lon + 0.01, lat]]] } }] }); }
    if (crew) {
      const [w, road, rule] = crew;
      if (/oregon-roads/.test(u)) { const j = JSON.parse(b); for (const x of j.reports) Object.assign(x, { weather: w, pavement: road, chains: rule, updated: new Date(NOW - (crewAge || 2 / 3) * 36e5).toISOString() }); b = JSON.stringify(j); }
      if (/oregon-passes/.test(u)) { const j = JSON.parse(b); j.passes = []; b = JSON.stringify(j); }
      if (/TravelInfoMtPassReports/.test(u)) { const j = JSON.parse(b); for (const f of j.features) Object.assign(f.attributes, { Weather: w, RoadCondition: road, PublicMessage1: rule, PublicMessage2: rule }); b = JSON.stringify(j); }
    }
    return r.fulfill({ headers: { 'content-type': hit.t, 'access-control-allow-origin': '*' }, body: b });
  });
  await p.goto(`${home}#${id}`);
  await p.waitForFunction(() => { const s = document.querySelector('#s-sum .body')?.textContent || ''; return s && !/Reading every/.test(s) && !document.querySelector('#refresh.spin'); }, null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(1200);
  return { p, err, done: () => c.close() };
}
const num = (re, t) => { const m = re.exec(t || ''); return m ? +m[1] : null; };
const face = (p) => p.evaluate(() => { const t = (s) => (document.querySelector(s)?.innerText || '').replace(/\s+/g, ' '); return { sign: t('#sign'), sum: t('#s-sum'), rate: t('#s-rate') || document.querySelector('#s-rate')?.textContent.replace(/\s+/g, ' ') || '', days: [...document.querySelectorAll('#s-days .day')].map((x) => x.innerText.replace(/\s+/g, ' ')) }; });

const jobs = [], job = (name, id, o, check) => jobs.push(async () => {
  const say = (m) => fails.push(`${name} · ${id}: ${m}`);
  let x; try {
    x = await open(id, o); const r = await x.p.evaluate(cardsAgree); r.out.forEach(say);
    if (check) await check(x.p, say);
    x.err.forEach((e) => say(`script error: ${e}`));
  } catch (e) { say(e.message.slice(0, 160)); } finally { await x?.done(); }
});
// 1. every page on the recorded day, computer and phone
for (const id of PLACES) for (const phone of [false, true]) job(phone ? 'phone' : 'computer', id, { phone }, async (p, say) => {
  for (const v of VIEWS) {
    await p.evaluate((n) => document.querySelector(`[data-goto-nav="${n}"]`)?.click(), v); await p.waitForTimeout(REC ? 6000 : 900);
    const s = await p.evaluate(() => ({ w: document.documentElement.scrollWidth - innerWidth, c: [...document.querySelectorAll('main section.card')].filter((x) => x.offsetParent).map((x) => [x.id, x.innerText]) }));
    if (s.w > 1) say(`the ${v} page is ${s.w} px too wide`);
    for (const [k, t] of s.c) { const m = t.match(BROKEN); if (m) say(`${v}/${k}: broken text "${t.slice(Math.max(0, m.index - 30), m.index + 30).replace(/\s+/g, ' ')}"`); }
  }
});
if (!REC) {
  // 2. days with known answers. Storm: 12.7 mm (half an inch) of snow every hour is 12 in on a full day
  for (const id of ['willamette', 'snoqualmie']) {
    const score = (lo, hi) => async (p, say) => { const f = await face(p), s = num(/^(\d+) ?\/10/, f.sign); if (s == null || s < lo || s > hi) say(`road rating is ${s}, should be ${lo === hi ? lo : `${lo} to ${hi}`}`); return f; };
    job('calm, dry road', id, { mood: 'calm', crew: ['Clear', 'Bare and dry', 'No restrictions'] }, async (p, say) => { const f = await score(0, 1)(p, say); f.days.forEach((d) => { if (/″ snow/.test(d)) say(`a calm day shows snow: ${d}`); }); });
    job('storm, packed snow, chains', id, { mood: 'storm', crew: ['Snowing', 'Packed snow', 'Chains required'] }, async (p, say) => {
      const f = await score(8, 9)(p, say); f.days.slice(1, 4).forEach((d) => { const n = num(/([\d.]+)″ snow/, d); if (n !== 12) say(`a day with 12 in of snow shows ${n}: ${d}`); });
      if (!/chains/i.test(f.sum)) say('the bottom line does not mention chains');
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
if (!REC) {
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
  job('snow sensor misreading', 'willamette', { jump: true }, async (p, say) => {
    const t = await p.evaluate(() => ({ obs: document.querySelector('#s-obs')?.textContent || '', tile: document.querySelector('#s-tiles')?.textContent || '' })), d = num(/On the ground\s*([\d.]+) in/, t.obs), q = num(/· ([\d.]+)″ on the ground/, t.tile);
    if (!/depth sensor is misreading/.test(t.obs)) say('does not say the depth sensor is misreading'); if (d == null || d > 45 || q !== d) say(`shows ${d} in (tile ${q}) from a sensor that is misreading`);
  });
  job('tides never answer', 'bellsbeach', { slow: /tidesandcurrents/ }, async (p, say) => {
    await p.evaluate(() => document.querySelector('[data-goto-nav="coast"]')?.click()); await p.waitForTimeout(5000);
    const stuck = await p.evaluate(() => ['s-cwind', 's-baro', 's-humid', 's-sun', 's-crain', 's-cpast'].filter((x) => /(Loading|Reading [\w ]+)$/.test(document.getElementById(x)?.textContent.trim() || 'Loading'))); if (stuck.length) say(`waiting on the tides: ${stuck.join(', ')}`);
  });
}
const total = jobs.length;
await Promise.all(Array.from({ length: REC ? 2 : 5 }, async () => { for (let j; (j = jobs.shift());) await j(); }));
await browser.close(); close();
if (REC) { writeFileSync(DAY, gzipSync(JSON.stringify(day), { level: 9 })); console.log(`recorded ${Object.keys(day.a).length} answers`); }
console.log(`gate: ${total} situations, ${fails.length} problems, ${Math.round((Date.now() - t0) / 1000)} s`); fails.slice(0, 40).forEach((f) => console.log(' ✗', f.slice(0, 300)));
process.exit(fails.length ? 1 : 0);
