// Pass Report: road conditions + weather for saved passes and any searched place.
// Every source is fetched straight from the browser except ODOT TripCheck,
// which a scheduled GitHub Action copies into data/oregon-passes.json.
{
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// WARM: this copy runs in a hidden frame only to fill the offline cache for a saved place, so it changes nothing
const WARM = new URLSearchParams(location.search).has('warm');
// RATE: the GitHub job (scripts/rate-places.mjs) opens the app this way to work out the shared road ratings
const RATE = new URLSearchParams(location.search).has('rate');
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { if (WARM || RATE) return; try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }, // quiet: storage full or blocked: nothing to tell
};

// ---------- settings (kept on this device) ----------
const SET_DEF = { theme: 'forest', mode: 'auto', vehicle: 'std', mph: 55, start: 'last', page: 'last', text: '100', density: 'comfy', contrast: 'normal', black: 'no', nav: 'side', chips: 'show', clock: '12', map: 'topo', motion: 'auto', units: 'us', skiH: 'mid', hide: [] };
const SET = { ...SET_DEF, ...store.get('rw.settings', {}) };
const THEMES = [['forest', 'Forest', '#0f3b29'], ['lake', 'Lake', '#123a66'], ['glacier', 'Glacier', '#0d4a4f'], ['dusk', 'Dusk', '#3a2163'], ['graphite', 'Graphite', '#2a2f36'], ['ember', 'Ember', '#5c2412'], ['midnight', 'Midnight', '#141c38'], ['basalt', 'Basalt', '#3b3129'], ['fjord', 'Fjord', '#1f3a4a'], ['sandstone', 'Sandstone', '#5a4220']];
function applySettings() {
  const h = document.documentElement;
  if (!THEMES.some((t) => t[0] === SET.theme)) SET.theme = 'forest'; // a removed theme falls back to the default
  h.dataset.theme = SET.theme;
  h.style.colorScheme = SET.mode === 'light' ? 'light' : SET.mode === 'dark' ? 'dark' : '';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', (THEMES.find((t) => t[0] === SET.theme) || THEMES[0])[2]);
  // interface options: each is a data attribute that style.css reads
  Object.assign(h.dataset, { density: SET.density, contrast: SET.contrast, black: SET.black, nav: SET.nav, chips: SET.chips, motion: SET.motion });
  h.style.setProperty('zoom', SET.text === '100' ? '' : `${SET.text}%`);
  let hs = document.getElementById('hidecss');
  if (!hs) { hs = document.createElement('style'); hs.id = 'hidecss'; document.head.append(hs); }
  hs.textContent = (SET.hide || []).length ? `${SET.hide.map((id) => `#${CSS.escape(id)}`).join(',')}{display:none!important}` : '';
  if (typeof rainFit === 'function') try { rainFit(); } catch {} // quiet: only the picture's size
}
// 24-hour clock: every display time asks for an hour, so add the cycle there (never to parsing, which sets its own)
const H24 = (o) => (SET.clock === '24' && o && o.hour && !('hourCycle' in o) && !('hour12' in o) ? { minute: '2-digit', ...o, hourCycle: 'h23' } : o);
for (const m of ['toLocaleString', 'toLocaleTimeString']) { const f = Date.prototype[m]; Date.prototype[m] = function (l, o) { return f.call(this, l, H24(o)); }; }
applySettings();
const isDark = () => SET.mode === 'dark' || (SET.mode !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
// the floor a chain rule puts on the rating. "Chains required on vehicles towing or over 10,000 GVW" is a rule for
// trucks and trailers only; ODOT and WSDOT accept traction tires / AWD in place of chains on some rules.
// The number describes the road, so it is the same on every device: the vehicle setting only adds a note (vehicleNote).
function chainFloor(rule) {
  rule = String(rule || '').toLowerCase();
  if (/chains? (are )?required/.test(rule)) {
    if (/required on (vehicles )?(towing|over 10,?000)/.test(rule) && !/chains required\.|all vehicles/.test(rule)) return /traction tires (are )?required/.test(rule) ? { f: 5, why: 'Traction tires are required, and chains on vehicles over 10,000 lb: at least 5.' }
      : { f: 3, why: 'Chains are required only on trucks over 10,000 lb and on vehicles towing. For a car that still means poor conditions: at least 3.' };
    const all = /all vehicles(?! except)/.test(rule);
    return { f: all ? 8 : 7, why: `Chains are required${all ? ' on all vehicles' : ''}: at least ${all ? 8 : 7}.` };
  }
  if (/traction tires required/.test(rule)) return { f: 5, why: 'Traction tires are required: at least 5.' };
  if (/advised/.test(rule)) return { f: 3, why: 'Traction tires advised: at least 3.' };
  if (/carry chains/.test(rule)) return { f: 1, why: 'Carry chains or traction tires (a standing winter rule on passes, not a sign of bad road): at least 1.' };
  return { f: 0, why: '' };
}
function vehicleNote(rule) {
  rule = String(rule || '').toLowerCase();
  if (SET.vehicle !== 'traction') return '';
  if (/chains? (are )?required/.test(rule) && /traction tires allowed|except all.wheel drive/.test(rule)) return 'This chain rule accepts AWD or 4WD with traction tires in place of chains, which your settings say you have. The rating is for the road itself.';
  if (/traction tires required/.test(rule)) return 'Traction tires are required, and your settings say you have them. The rating is for the road itself.';
  return '';
}

const PRESETS = [
  { id: 'willamette', name: 'Willamette Pass', sub: 'OR 58 · Oregon', lat: 43.5966, lon: -122.0336, elevFt: 5128,
    tc: 'willamette-pass', os: 'willamettepass', state: 'OR', ski: 'https://www.willamettepass.ski/' },
  { id: 'hoodoo', name: 'Hoodoo / Santiam Pass', sub: 'US 20 · Oregon', lat: 44.4087, lon: -121.8706, elevFt: 4817,
    tc: 'santiam-pass', os: 'hoodoo', state: 'OR', ski: 'https://www.skihoodoo.com/' },
  { id: 'snoqualmie', name: 'Snoqualmie Pass', sub: 'I-90 · Washington', lat: 47.4245, lon: -121.4137, elevFt: 3022,
    wsdot: 'Snoqualmie Pass', wsdotUrl: 'https://wsdot.com/travel/real-time/mountainpasses/snoqualmie',
    os: 'snoqualmie-pass-wa-us', state: 'WA', ski: 'https://www.summitatsnoqualmie.com/' },
  { id: 'mthood', name: 'Mt Hood / Government Camp', sub: 'US 26 · Oregon', lat: 45.3018, lon: -121.7537, elevFt: 4000,
    tc: 'mt-hood', state: 'OR' },
  { id: 'bellsbeach', name: 'Bells Beach', sub: 'Whidbey Island · Washington', lat: 48.08, lon: -122.47, // the neighborhood, not one house (the tides come from the Greenbank station either way)
    elevFt: 20, state: 'WA',
    coast: { tide: '9447883', compare: '9447856', face: 45, gauge: '9447130',
      marks: [[131, 'toward Langley', 'from the Langley side'], [50, 'across the water toward Camano Island', 'from across the water (Camano Island)'], [212, 'over the island toward Freeland', 'off the island (Freeland side)'], [292, 'toward Greenbank', 'from the Greenbank side'], [325, 'up Saratoga Passage', 'down the Passage from the north'], [118, 'toward Everett', 'from Everett and Possession Sound']] } }
];

const ROADS_511 = {
  OR: ['ODOT TripCheck', 'https://tripcheck.com/'], WA: ['WSDOT travel map', 'https://wsdot.com/travel/real-time/map/'],
  CA: ['Caltrans QuickMap', 'https://quickmap.dot.ca.gov/'], ID: ['Idaho 511', 'https://511.idaho.gov/'],
  NV: ['Nevada NVRoads', 'https://www.nvroads.com/'], UT: ['UDOT Traffic', 'https://udottraffic.utah.gov/'],
  MT: ['Montana 511', 'https://www.511mt.net/'], WY: ['WYDOT 511', 'https://map.wyoroad.info/'],
  CO: ['COtrip', 'https://www.cotrip.org/'], AZ: ['AZ 511', 'https://www.az511.com/'],
  NM: ['NMRoads', 'https://nmroads.com/'], AK: ['Alaska 511', 'https://511.alaska.gov/'],
  BC: ['DriveBC', 'https://www.drivebc.ca/'], AB: ['511 Alberta', 'https://511.alberta.ca/'],
  ON: ['Ontario 511', 'https://511on.ca/'], QC: ['Québec 511', 'https://www.quebec511.info/'],
};
const PROVINCES = { 'British Columbia': 'BC', Alberta: 'AB', Ontario: 'ON', Quebec: 'QC', 'Québec': 'QC' };
const STATES = { Oregon: 'OR', Washington: 'WA', California: 'CA', Idaho: 'ID', Nevada: 'NV', Utah: 'UT', Montana: 'MT',
  Wyoming: 'WY', Colorado: 'CO', Arizona: 'AZ', 'New Mexico': 'NM', Alaska: 'AK' };

const MODELS = [
  { k: 'gfs_seamless', n: 'GFS (US)', c: 'gfs' },
  { k: 'ecmwf_ifs025', n: 'ECMWF (Euro)', c: 'ecmwf' },
  { k: 'gem_seamless', n: 'GEM (Canada)', c: 'gem' },
  { k: 'icon_seamless', n: 'ICON (German)', c: 'icon' },
  { k: 'ncep_nbm_conus', n: 'NBM (US blend)', c: 'nbm' },
];

const WMO = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog', 51: 'Light drizzle',
  53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
  66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Rain showers',
  81: 'Rain showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm, hail', 99: 'Thunderstorm, hail' };

// ---------- helpers ----------
function srcName(u) { const h = new URL(u, location.href).hostname; return /weather\.gov/.test(h) ? 'NWS' : /open-meteo|\/data\/om\//.test(h === location.hostname ? u : h) ? 'Open-Meteo' : /wsdot/.test(h) ? 'WSDOT' : /avalanche/.test(h) ? 'avalanche center' : /usda/.test(h) ? 'SNOTEL' : h === location.hostname ? 'ODOT copy' : h; }
async function getJSON(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(opts.timeout || 15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const saved = +r.headers.get('x-saved-at');
  // a saved copy comes back when one source was too slow or down; that alone is not "no connection"
  if (typeof F === 'object' && F) {
    if (saved) { F.offline = Math.min(F.offline || Infinity, saved); (F.oldSrc ||= new Set()).add(srcName(url)); } else F.freshN = (F.freshN || 0) + 1;
  }
  return /open-meteo\.com\/v1\/(forecast|ensemble)/.test(url) ? omHours(await r.json()) : r.json();
}
// Some of the Weather Service's servers hand out a forecast hours older than others do, and browsers keep their copy for an
// hour. So always ask, and when the answer is over an hour old ask twice more and keep the newest: every device then agrees.
async function newestGrid(url) {
  const at = (g) => Date.parse(g?.properties?.updateTime) || 0;
  const a = await again(() => getJSON(url, { timeout: 20000, cache: 'no-cache' }));
  if (Date.now() - at(a) < 3600e3 || !navigator.onLine) return a;
  const more = await Promise.all([{ cache: 'no-store', headers: { Accept: 'application/geo+json' } }, { cache: 'reload' }].map((o) =>
    fetch(url, { ...o, signal: AbortSignal.timeout(7000) }).then((r) => (r.ok && !r.headers.get('x-saved-at') ? r.json() : null)).catch(() => null))); // quiet: only warms the saved copy
  return more.reduce((x, y) => (at(y) > at(x) ? y : x), a);
}
// Open-Meteo stamps rain, snow, gusts and rain chances with the END of the hour they cover (its docs: "preceding hour").
// This site labels an hour by its start, like the NWS does, so those columns move one hour earlier here, once, for every page.
const OM_ENDS = /^(precipitation|rain|showers|snowfall|wind_gusts_10m|weather_code)(_|$)/;
function omHours(j) {
  for (const d of Array.isArray(j) ? j : [j]) if (d?.hourly?.time) for (const k of Object.keys(d.hourly)) if (OM_ENDS.test(k) && Array.isArray(d.hourly[k])) d.hourly[k] = [...d.hourly[k].slice(1), null];
  return j;
}
// ---------- weather model data (Open-Meteo), collected once for everyone ----------
// The free service allows 10,000 requests a day per internet address, shared by everyone behind it. So the job on GitHub
// collects the data for every built-in place (scripts/fetch-models.mjs) and the app reads that copy: data/om/<place>/<kind>.json
// = { at, u: the exact address asked, d: the answer }. Only other spots, or a copy that is too old, are asked for directly.
const OM_MAX = { meteo: 4, ens: 12, air: 24 }; // hours a copy is good for (the models themselves run every 6 hours); others 8
const omBase = (p) => `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}${p.elevFt ? `&elevation=${Math.round(p.elevFt / 3.28084)}` : ''}&timezone=auto&temperature_unit=fahrenheit&precipitation_unit=inch&wind_speed_unit=mph`;
const tripUrl = (c) => `https://api.open-meteo.com/v1/forecast?latitude=${c.lat.toFixed(4)}&longitude=${c.lon.toFixed(4)}&forecast_days=16&${OM_UNITS}&hourly=temperature_2m,precipitation,weather_code,cape,wind_speed_10m,wind_gusts_10m,freezing_level_height,cloud_cover,${PL_VARS}&daily=sunrise,sunset`;
const omUrls = (p) => {
  const b = omBase(p), all = MODELS.map((m) => m.k).join(',');
  const k = skiSpot(p), sk = `https://api.open-meteo.com/v1/forecast?latitude=${(+k.lat).toFixed(4)}&longitude=${(+k.lon).toFixed(4)}&forecast_days=7&past_days=7&${OM_UNITS}`;
  return {
    meteo: `${b}&forecast_days=7&past_days=5&timeformat=unixtime&current=temperature_2m,weather_code,wind_speed_10m,wind_gusts_10m&hourly=freezing_level_height,precipitation,snowfall_water_equivalent,temperature_2m,wind_gusts_10m,precipitation_probability,weather_code,wind_speed_10m,wind_direction_10m,relative_humidity_2m,dew_point_2m,cloud_cover,snow_depth&daily=weather_code,sunrise,sunset`,
    prof: `${sk}&hourly=temperature_2m,wind_speed_10m,precipitation,${PL_VARS}`,
    precip: `${sk}&hourly=precipitation&models=${MEAN_MODELS}`,
    spread: `${b}&forecast_days=10&timeformat=unixtime&hourly=temperature_2m,precipitation,wind_gusts_10m&models=${all}`,
    models: `${b}&forecast_days=7&daily=snowfall_sum,precipitation_sum,temperature_2m_max,temperature_2m_min&hourly=snowfall_water_equivalent,temperature_2m&models=${all}`,
    ens: `https://ensemble-api.open-meteo.com/v1/ensemble?latitude=${p.lat}&longitude=${p.lon}${p.elevFt ? `&elevation=${Math.round(p.elevFt / 3.28084)}` : ''}&hourly=snowfall_water_equivalent,temperature_2m&models=gfs_seamless,ecmwf_ifs025&forecast_days=7&timezone=auto&timeformat=unixtime&precipitation_unit=inch&temperature_unit=fahrenheit`,
    air: `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${p.lat.toFixed(2)}&longitude=${p.lon.toFixed(2)}&hourly=us_aqi&forecast_days=5&timeformat=unixtime&timezone=auto`,
    trip: tripUrl(p), // the backpacking page before the camp is moved
    ...(p.coast ? { coast: coastUrl(p) } : {}),
  };
};
const omBuiltIn = (p) => PRESETS.some((x) => x.id === p.id) || MTNS.some((x) => x.id === p.id);
// A copy made hours ago starts at an earlier day or hour than a fresh answer would: cut the days gone by, and take "now" from its hours
function omFresh(d, u) {
  const past = +new URL(u).searchParams.get('past_days') || 0, off = d.utc_offset_seconds || 0, now = Date.now() / 1000;
  const from = Math.floor((now + off) / 86400) * 86400 - past * 86400, iso = new Date(from * 1000).toISOString().slice(0, 10);
  for (const b of [d.hourly, d.daily]) if (b?.time?.length) {
    const i = b.time.findIndex((t) => (typeof t === 'number' ? t + off >= from : t >= iso));
    if (i < 0) throw new Error('copy too old');
    if (i) for (const k of Object.keys(b)) b[k] = b[k].slice(i);
  }
  const h = d.hourly;
  if (d.current && h?.time) {
    const i = h.time.findIndex((t) => t <= now && t + 3600 > now); if (i < 0) throw new Error('copy too old');
    const f = (now - h.time[i]) / 3600, a = h.temperature_2m[i], z = h.temperature_2m[i + 1];
    d.current = { ...d.current, time: h.time[i], temperature_2m: a != null && z != null ? a + (z - a) * f : a, weather_code: h.weather_code[i], wind_speed_10m: h.wind_speed_10m[i], wind_gusts_10m: h.wind_gusts_10m[i] };
  }
  return d;
}
async function omCopy(p, kind, u, hours) {
  if (!omBuiltIn(p)) return null;
  try {
    const ix = await cached('omix', 5 * 60e3, () => getJSON(`data/om/index.json?t=${Math.floor(Date.now() / 300e3)}`)), at = ix?.places?.[p.id]?.[kind];
    if (!at || Date.now() - at > hours * 3600e3) return null;
    const j = await getJSON(`data/om/${p.id}/${kind}.json?t=${at}`);
    if (j.u !== u || Date.now() - j.at > hours * 3600e3) return null;
    const d = omFresh(kind === 'air' ? j.d : omHours(j.d), u);
    Object.defineProperty(d, 'madeAt', { value: j.at });
    return d;
  } catch { return null; }
}
async function omGet(p, kind, opts) {
  const u = omUrls(p)[kind] || coastUrl(p), d = await omCopy(p, kind, u, OM_MAX[kind] || 8);
  if (d) return d;
  try { return await getJSON(u, opts); } catch (e) { const old = await omCopy(p, kind, u, 36); if (old) return old; throw e; } // an older copy beats none
}
// "The next 24 hours" starts with the hour under way, everywhere
const hourNow = () => Math.floor(Date.now() / 3600e3) * 3600e3;
// Snow depth and rain for one Open-Meteo hour, inches. Its own "snowfall" is always 7 times the water, too little for cold
// mountain snow, and its "rain" leaves out showers: so both are worked out here from the total and the frozen part.
function omWet(h, i) {
  const all = h.precipitation?.[i] || 0, sw = h.snowfall_water_equivalent?.[i], water = sw ?? (h.snowfall?.[i] || 0) / 7;
  return { all: Math.max(all, water), snow: water * snowRatio(h.temperature_2m?.[i] ?? 32), rain: Math.max(0, all - water) };
}
const km = (a, b, c, d) => {
  const R = 6371, t = Math.PI / 180, x = (c - a) * t, y = (d - b) * t;
  const h = Math.sin(x / 2) ** 2 + Math.cos(a * t) * Math.cos(c * t) * Math.sin(y / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const fmtTime = (d) => new Date(d).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const fmtDay = (iso) => new Date(iso + 'T12:00').toLocaleDateString([], { weekday: 'short' });
const num = (v, d = 0) => (v == null || isNaN(v) ? '–' : (+v).toFixed(d));
const ft = (m) => Math.round(m * 3.28084);
// ---------- metric units: convert every number shown with a US unit as it is drawn ----------
// Quoted official text (NWS and Environment Canada forecasts, alerts, the forecaster discussion) stays as published.
const NOUNITS = 'pre, .awhat, .afdlead, .dtext, .nounits, .rlegend, script, style, textarea, input, select, option';
const NUM = String.raw`[-−]?\d[\d,]*(?:\.\d+)?`, RNG = String.raw`(${NUM})(?:\s*(?:–|-|to)\s*(${NUM}))?`;
const toN = (x) => parseFloat(String(x).replace(/,/g, '').replace('−', '-'));
const rj = (x, y) => `${x}${String(x).startsWith('−') || String(y).startsWith('−') ? ' to ' : '–'}${y}`; // "−3 to 1", not "−3–1"
const fmtN = (v, d = 0) => { const r = Math.round(v * 10 ** d) / 10 ** d; return (Object.is(r, -0) ? 0 : r).toLocaleString('en-US', { maximumFractionDigits: d }).replace(/^-/, '−'); };
const UNIT_RULES = [
  // differences ("within 10°F", "3.3°F per 1,000 ft", "10°F colder than") scale without the 32° offset
  [new RegExp(String.raw`(within|than|by|miss(?:ed)?|of) (${NUM})\s*°F(?! or)`, 'g'), (m, w, a) => `${w} ${fmtN(toN(a) * 5 / 9, toN(a) < 5 ? 1 : 0)}°C`],
  [new RegExp(String.raw`(${NUM})\s*°F( per| colder than| warmer than)`, 'g'), (m, a, w) => `${fmtN(toN(a) * 5 / 9, 1)}°C${w}`],
  [new RegExp(String.raw`${RNG}\s*°(?:F|(?![CF\d]))`, 'g'), (m, a, b) => `${b ? rj(fmtN((toN(a) - 32) * 5 / 9), fmtN((toN(b) - 32) * 5 / 9)) : fmtN((toN(a) - 32) * 5 / 9)}°C`],
  [/°F\b/g, () => '°C'],
  [new RegExp(String.raw`${RNG}\s?(?:ft|feet|foot)\b`, 'g'), (m, a, b) => `${fmtN(toN(a) * 0.3048)}${b ? `–${fmtN(toN(b) * 0.3048)}` : ''} m`],
  [new RegExp(String.raw`${RNG}\s?mph\b`, 'g'), (m, a, b) => `${fmtN(toN(a) * 1.609)}${b ? `–${fmtN(toN(b) * 1.609)}` : ''} km/h`],
  [new RegExp(String.raw`${RNG}\s?(?:mi|miles?)\b`, 'g'), (m, a, b) => `${fmtN(toN(a) * 1.609, toN(a) < 6 ? 1 : 0)}${b ? `–${fmtN(toN(b) * 1.609, toN(b) < 6 ? 1 : 0)}` : ''} km`],
  // inches: under an inch as mm (rain and water), otherwise cm (snow)
  [new RegExp(String.raw`${RNG}\s?(″|"|in\b(?!-)|inch(?:es)?\b)`, 'g'), (m, a, b, u, off, str) => {
    // ″ marks snow on this site, and so does "snow" next to the number: snow in cm, small rain and water amounts in mm
    const near = str.slice(Math.max(0, off - 12), off + m.length + 12).toLowerCase();
    const hi = toN(b ?? a), mm = hi < 1 && u !== '″' && !/snow/.test(near), f = (v) => (mm ? fmtN(v * 25.4) : fmtN(v * 2.54, v * 2.54 < 10 ? 1 : 0));
    return `${f(toN(a))}${b ? `–${f(toN(b))}` : ''} ${mm ? 'mm' : 'cm'}`; }],
];
function metricText(t) { for (const [re, fn] of UNIT_RULES) t = t.replace(re, fn); return t; }
function toMetric(root) {
  if (SET.units !== 'metric' || !root) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const todo = [];
  for (let n = w.nextNode(); n; n = w.nextNode()) if (/\d/.test(n.data) && /°|ft|feet|mph|mi\b|miles?|in\b|inch|″/.test(n.data) && !n.parentElement?.closest(NOUNITS)) todo.push(n);
  for (const n of todo) { const v = metricText(n.data); if (v !== n.data) n.data = v; }
  // headings without a number ("Wind gusts, mph") follow when their numbers did
  root.querySelectorAll?.('[title]').forEach((e) => { if (!e.closest(NOUNITS)) { const v = metricText(e.title); if (v !== e.title) e.title = v; } });
}
// redraw on the next frame: changing a size while Safari is still reporting one makes it log an error
function onResize(f) { return new ResizeObserver(() => requestAnimationFrame(f)); }
let unitObs = null;
function watchUnits() {
  document.documentElement.classList.toggle('metric', SET.units === 'metric');
  unitObs?.disconnect(); unitObs = null;
  if (SET.units !== 'metric') return;
  toMetric(document.body);
  unitObs = new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'characterData') { const n = m.target; if (!n.parentElement?.closest(NOUNITS)) { const v = metricText(n.data); if (v !== n.data) n.data = v; } } else m.addedNodes.forEach((n) => (n.nodeType === 3 ? toMetric(n.parentElement) : toMetric(n))); } });
  unitObs.observe(document.body, { childList: true, subtree: true, characterData: true });
}
const set = (id, html) => { const el = document.querySelector(`#${id} .body`); if (el) { el.innerHTML = html; foldNotes(el); } };
// The gray small print at the end of a card (how it works, sources, caveats) folds under one link, so the answer reads first
function foldNotes(body) {
  const kids = [...body.children];
  let i = kids.length;
  while (i > 0 && kids[i - 1].matches('p.small.muted:not(.keep)')) i--;
  const notes = kids.slice(i);
  if (!notes.length || i === 0 || notes.reduce((n, e) => n + e.textContent.length, 0) < 90) return;
  const d = document.createElement('details');
  d.className = 'notes';
  d.innerHTML = '<summary>How this works</summary>';
  notes.forEach((n) => d.appendChild(n));
  body.appendChild(d);
}
// What couldn't be checked for this place. Every card asks here, so a source that is down never reads as good news: the bottom
// line names it, and no card may say "none", "nothing" or "no report" about it. side: worth a line in More detail only.
function miss(key, what, link, side) {
  (F.miss ||= new Map()).set(key, { what, link, side });
  if (F.loaded && !F.missSoon) { const t = token; F.missSoon = setTimeout(() => { if (t === token) { F.missSoon = 0; summarize(current); } }, 300); }
}
const missed = (key) => !!F.miss?.has(key);
// "ODOT road reports" and "ODOT closures" read as one line
function missList(side) {
  const out = [];
  for (const [k, m] of F.miss || []) {
    if (!!m.side !== !!side) continue;
    const [kind, who] = k.split(':');
    if (kind === 'inc' && missed(`road:${who}`)) continue;
    out.push({ ...m, what: kind === 'road' && missed(`inc:${who}`) ? `${m.what} and closures` : m.what });
  }
  return out;
}
const roadLost = () => [...(F.miss || [])].filter(([k]) => k.startsWith('road:')).map(([k]) => k.slice(5)).join(' or ');
const ROAD_SITE = { ODOT: 'https://tripcheck.com/', WSDOT: 'https://wsdot.com/travel/real-time/mountainpasses', DriveBC: 'https://www.drivebc.ca/' };
// For work that only draws: a source being down is handled where it is read, so anything else caught here is a mistake in the
// code. It goes to the console, and the gate fails on it.
const oops = (e) => { if (/^(TypeError|ReferenceError|RangeError|SyntaxError)$/.test(e?.name) && !/fetch|network|load failed/i.test(e.message)) console.error(`code error: ${e.message}`); };
const fail = (what, link) => { (F.fails ||= []).includes(what) || F.fails.push(what); return failHtml(what, link); };
const failHtml = (what, link) => `<p class="err">Couldn't reach ${esc(what)} right now.${link ? ` <a href="${esc(link)}" target="_blank" rel="noopener">Open it directly</a>.` : ''}</p>`;

// Grade a road phrase: 4 closed, 3 chains required, 2 carry/advised, 1 clear, 0 unknown.
function grade(t) {
  t = (t || '').toLowerCase();
  if (!t) return 0;
  if (/\bclosed\b/.test(t) && !/not closed|lane closed|rest area/.test(t)) return 4;
  if (/required|chains on/.test(t)) return 3;
  if (/advised|carry chains|traction tires|chains/.test(t)) return 2;
  if (/no restriction|no chain|bare/.test(t)) return 1;
  return 0;
}

// ---------- built-in mountains (ski areas and passes) + forgiving search ----------
const slug = (x) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const MTNS = (window.MOUNTAINS || []).map(([name, region, lat, lon, elevFt, kind, ski, words, x]) => {
  const st = Object.entries({ ...STATES, ...PROVINCES }).find(([k]) => region.endsWith(k));
  return { id: `m-${slug(name)}`, name, sub: `${kind} · ${region}`, lat, lon, elevFt, kind, ski: ski || undefined, state: st ? st[1] : undefined, words: `${name} ${words || ''}`, ...(x || {}) };
});
const norm = (q) => q.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ')
  .replace(/\bmt\b|\bmtn\b/g, (w) => (w === 'mt' ? 'mount' : 'mountain')).replace(/\s+/g, ' ').trim();
function edits(a, b) { // Levenshtein distance, small strings only
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function mountainMatches(q) {
  const qt = norm(q).split(' ').filter((w) => w && !['mount', 'mountain', 'ski', 'area', 'resort', 'pass', 'the'].includes(w));
  if (!qt.length) return [];
  return MTNS.map((m) => {
    const words = norm(m.words).split(' ');
    let score = 0;
    for (const w of qt) {
      let best = 0;
      for (const v of words) {
        if (v === w) best = Math.max(best, 3);
        else if (w.length >= 2 && v.startsWith(w)) best = Math.max(best, 2.5);
        else if (w.length >= 4 && edits(w, v.slice(0, w.length + 1)) <= (w.length >= 7 ? 2 : 1)) best = Math.max(best, 2);
        else if (w.length >= 4 && edits(w, v) <= (w.length >= 7 ? 2 : 1)) best = Math.max(best, 2);
      }
      if (!best) return null;
      score += best;
    }
    return { m, score };
  }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 5).map((x) => x.m);
}

// ---------- places ----------
let saved = store.get('rw.places', null) || PRESETS.map((p) => p.id);
// one time: add Bells Beach (the Coast page's home) to an existing list of saved places
if (!store.get('rw.addedBells', false)) { if (!saved.includes('bellsbeach')) saved.push('bellsbeach'); store.set('rw.places', saved); store.set('rw.addedBells', true); }
let extra = store.get('rw.extra', {}); // searched places the user saved
let current = null;
let token = 0;

const allPlaces = () => saved.map((id) => PRESETS.find((p) => p.id === id) || extra[id]).filter(Boolean);

// each saved place's rating on its chip: the shared rating every device shows, or this device's own full rating from the
// last 30 minutes for places without one. A crew report alone never shows as the rating (it leaves the snow out).
const CHIPSC = store.get('rw.chipsc', {});
function chipScore(id, s, full) { CHIPSC[id] = { s, t: Date.now(), full }; store.set('rw.chipsc', CHIPSC); }
async function crewReports(needWA) {
  const [d, wd] = await Promise.all([oregonRoads().catch(() => null), needWA ? wsdotPasses().catch(() => null) : null]); // quiet: only for the numbers on the place buttons, which then keep the last one
  return [...(d?.reports || []), ...((wd?.features || []).map(wsdotReport))].filter((x) => x.lat != null);
}
const nearCrew = (p, reps) => reps.map((r) => [r, km(p.lat, p.lon, r.lat, r.lon)]).filter(([, k]) => k < 12).sort((a, b) => a[1] - b[1])[0]?.[0];
let chipT = 0;
async function loadChipScores() {
  if (Date.now() - chipT < 2 * 60e3) return;
  chipT = Date.now();
  await loadRates();
  const list = allPlaces();
  const reps = await crewReports(list.some((p) => inWA(p) && !inOR(p)));
  for (const p of list) {
    if (p.id === current?.id && F.score) continue; // the open place shows the number on its page
    const sh = sharedRate(p.id), x = nearCrew(p, reps), c = CHIPSC[p.id];
    if (sh) {
      // the crews changed their report after the shared rating: their new one, plus what the weather added
      const moved = x?.wsdot && sh.w && x.sig !== sh.w, cs = moved ? segScore(x, sh.t ?? null).s : 0;
      chipScore(p.id, moved ? (cs >= 10 ? 10 : Math.max(0, Math.min(9, cs + (sh.add || 0)))) : sh.s, true);
    } else if (x && segScore(x, null).s >= 10) chipScore(p.id, 10, true);
    else if (!c?.full || Date.now() - c.t > 30 * 60e3) delete CHIPSC[p.id];
  }
  drawChips();
}
function drawChips() {
  $('#chips').innerHTML = allPlaces().map((p) => { const c = CHIPSC[p.id], fresh = c && Date.now() - c.t < 3 * 3600e3;
    return `<a href="#${esc(p.id)}" aria-current="${current && current.id === p.id}">${fresh ? `<span class="chipsc" style="--sc:${SCORE_COL[c.s]}" title="Road ${c.s}/10">${c.s}</span>` : ''}${esc(p.name)}</a>`; }).join('');
  const isSaved = current && saved.includes(current.id);
  $('#star').setAttribute('aria-pressed', String(!!isSaved));
  $('#star').textContent = isSaved ? '★ Saved' : '☆ Save';
}

function placeFromHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (!id) return null;
  const known = PRESETS.find((p) => p.id === id) || MTNS.find((p) => p.id === id) || extra[id] || store.get('rw.last', {})[id];
  if (known) return known;
  const m = id.match(/^@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/);
  if (m) return { id, name: `${(+m[1]).toFixed(3)}, ${(+m[2]).toFixed(3)}`, sub: 'Coordinates', lat: +m[1], lon: +m[2] };
  return null;
}

function go(place) {
  const last = store.get('rw.last', {});
  last[place.id] = place;
  const keys = Object.keys(last);
  if (keys.length > 20) delete last[keys[0]];
  store.set('rw.last', last);
  if (location.hash.slice(1) !== place.id) location.hash = place.id; else show(place);
}

// ---------- shared data with short caches ----------
const cache = {};
function cached(key, ms, fn) {
  const c = cache[key];
  if (c && Date.now() - c.t < ms) return c.p;
  const p = fn();
  cache[key] = { t: Date.now(), p };
  p.catch(() => { delete cache[key]; });
  return p;
}
const oregonData = () => cached('or', 5 * 60e3, () => getJSON(`data/oregon-passes.json?t=${Math.floor(Date.now() / 60e3)}`));
// Live Oregon data from the Cloudflare Worker when it is set up; the GitHub copy otherwise.
const LIVE_OR = ''; // e.g. 'https://pass-report-live.<account>.workers.dev'
const oregonRoads = () => cached('orr', 3 * 60e3, async () => {
  if (LIVE_OR) { try { const d = await getJSON(`${LIVE_OR}/oregon-roads.json`, { timeout: 8000 }); if (d.reports?.length) return d; } catch {} } // quiet: falls back to the site's own copy
  return getJSON(`data/oregon-roads.json?t=${Math.floor(Date.now() / 60e3)}`);
});
const wsdotPasses = () => cached('wa', 5 * 60e3, async () => {
  const [d, m] = await Promise.all([getJSON('https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation/TravelInfoMtPassReports/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=json'),
    getJSON(`data/road-ice.json?t=${Math.floor(Date.now() / 60e3)}`).catch(() => null)]); // quiet: the site's own file, and the shared rating has already used it
  for (const f of d.features || []) f.attributes.lastIce = m?.wa?.[f.attributes.PassName] || null;
  return d;
});
const avyLayer = () => cached('avy', 30 * 60e3, () => getJSON('https://api.avalanche.org/v2/public/products/map-layer'));
// null outside the US (the Weather Service says 404 there). Any other failure means it is down, which P.pointDown remembers.
const nwsPoint = (p, own = P) => cached(`pt${p.lat.toFixed(4)},${p.lon.toFixed(4)}`, 60 * 60e3, () =>
  again(() => getJSON(`https://api.weather.gov/points/${p.lat.toFixed(4)},${p.lon.toFixed(4)}`))).catch((e) => { own.pointDown = !/HTTP 4(?!29|08)/.test(e.message) && inUS(p); return null; });
// NWS often fails for a moment: two more tries before the app settles for another forecast (outside the US it says 404: no retry)
async function again(fn, n = 2) {
  for (let i = 0; ; i++) try { return await fn(); } catch (e) { if (i >= n || /HTTP 4(?!29)/.test(e.message) || !navigator.onLine) throw e; await new Promise((ok) => setTimeout(ok, 1200 * (i + 1))); }
}

const inOR = (p) => p.lat > 41.9 && p.lat < 46.4 && p.lon > -124.8 && p.lon < -116.3;
const inWA = (p) => p.lat > 45.5 && p.lat < 49.1 && p.lon > -124.9 && p.lon < -116.8;
// British Columbia: north of the 49th parallel, plus southern Vancouver Island (not Washington, Idaho, Montana or Alberta)
const inBC = (p) => !(p.state && p.state !== 'BC') && p.lat < 60.1 && p.lon > -139.1 && p.lon < -114 && (p.lat > 49 || (p.lat > 48.3 && p.lon < -123.2 && !(p.lat < 48.45 && p.lon < -124.4)));
const inUS = (p) => !inBC(p) && p.lat < 49.05 && !PROVINCES[p.admin1];
const envelope = (p, d) => `geometry=${p.lon - d},${p.lat - d},${p.lon + d},${p.lat + d}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects`;

// ---------- facts gathered for the summary ----------
// Each loader fills F (facts) as it goes; summarize() reads it once everything has settled.
let F = {};
let P = {}; // shared promises for the current place
const srcNote = (name, at, note) => { (F.src ||= []).push({ name, at, note }); };
const twice = (f) => f().catch(() => new Promise((ok) => setTimeout(ok, 2500)).then(f)); // one more try: a single blip shouldn't hide an alert
const ago = (ms) => {
  if (!ms || isNaN(ms)) return '';
  const m = Math.round((Date.now() - ms) / 60e3);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ${m % 60 ? `${m % 60} min ` : ''}ago` : `${Math.floor(h / 24)} d ago`;
};
// DOT times like "12/18/2026 3:42 PM" are Pacific wall-clock times, whatever zone the viewer is in.
function parseLocal(s, tz = 'America/Los_Angeles') {
  const m = /(\d+)\/(\d+)\/(\d{4})\s+(\d+):(\d+)\s*(am|pm)?/i.exec(s || '');
  if (!m) return null;
  let h = +m[4] % 12; if (/pm/i.test(m[6] || '')) h += 12; if (!m[6]) h = +m[4];
  const guess = Date.UTC(+m[3], +m[1] - 1, +m[2], h, +m[5]);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(guess).map((x) => [x.type, x.value]));
  const wall = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute);
  return guess - (wall - guess);
}
const tzFmt = {};
const fmtIn = (ms, tz, o) => { o = H24(o); const k = tz + JSON.stringify(o); return (tzFmt[k] ||= new Intl.DateTimeFormat([], { ...o, timeZone: tz || undefined })).format(ms); };
const dayFmt = {}, dayKey = (ms, tz) => { const o = Object.fromEntries((dayFmt[tz] ||= new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' })).formatToParts(ms).map((x) => [x.type, x.value])); return `${o.year}-${o.month}-${o.day}`; };
const hourLbl = (ms, tz) => fmtIn(ms, tz, { weekday: 'short', hour: 'numeric' });
const hourOnly = (ms, tz) => fmtIn(ms, tz, { hour: 'numeric' });
const localHour = (ms, tz) => +fmtIn(ms, tz, { hour: 'numeric', hour12: false }) % 24;
const inch = (v) => (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10);

// ---------- hero ----------
let hero = {};
// ODOT's legal wording, said briefly; the full rule stays one tap away
function shortRule(t) {
  t = String(t || '');
  if (!t) return '';
  if (/traction tires allowed in place of chains/i.test(t)) return /towing/i.test(t) ? 'Traction tires OK for cars not towing' : 'Traction tires OK instead of chains';
  return t.length <= 60 ? t : '';
}
function drawHero() {
  const p = current;
  $('#pname').textContent = p.name;
  const elev = hero.elevFt || p.elevFt;
  $('#psub').textContent = [p.sub, elev ? `${elev.toLocaleString()} ft` : ''].filter(Boolean).join(' · ');
  $('#pnow').innerHTML = hero.temp != null
    ? `<b>${esc(Math.round(hero.temp))}°F</b> ${esc(hero.wx || '')} <span class="small">· ${esc(hero.tempSrc || '')}</span>${hero.model ? `<br><span class="small">Models now: ${esc(hero.model)}</span>` : ''}` : '&nbsp;';
  $('#ppills').innerHTML = (hero.alerts || []).slice(0, 3).map((a) =>
    `<button type="button" class="pill ${/warning/i.test(a) ? 'warn' : 'watch'}" data-jump="s-alerts">${esc(a)}</button>`).join('');
  const v = hero.road, sc = hero.score;
  $('#sign').dataset.g = v ? v.g : 0;
  $('#sign').style.setProperty('--sc', sc ? SCORE_COL[sc.s] : '#9aa3a0');
  $('#signscore').innerHTML = sc ? `<b>${sc.s}</b><i>/10</i>` : '';
  $('#signk').textContent = sc ? `Road · ${RATE_WORD(sc)}` : 'Road';
  $('#signtext').textContent = v ? v.text : (hero.roadDone ? (hero.oldRoad ? 'No current crew report' : roadLost() ? `Couldn't reach ${roadLost()}` : 'No crew report here') : 'Checking…');
  const old = v?.at && Date.now() - v.at > 6 * 3600e3;
  $('#sign').classList.toggle('stale', !!old);
  $('#signsub').innerHTML = v ? `${esc(`${old ? `Old report (${ago(v.at)}): check the cameras. ` : ''}${v.sub}`)}${v.rule ? `<details class="rulefull"><summary>Full chain rule</summary>${esc(v.rule)}</details>` : ''}` : esc(hero.roadDone ? (sc ? `${hero.oldRoad ? `The last one is from ${ago(hero.oldRoad)}, too old to use. ` : ''}${roadLost() ? 'There may be a crew report. Until it can be read, the rating is' : 'Rating'} estimated from the forecast` : 'See the official road links') : '');
}
// A sensor only speaks for this spot if it sits at about the same elevation (Government Camp is 2,000 ft below Timberline).
async function pickSensor(list, p, maxKm) {
  const c = list.filter((x) => x.lat != null && km(p.lat, p.lon, x.lat, x.lon) < maxKm)
    .sort((a, b) => km(p.lat, p.lon, a.lat, a.lon) - km(p.lat, p.lon, b.lat, b.lon)).slice(0, 6);
  if (!c.length) return null;
  const pe = p.elevFt || hero.elevFt;
  if (!pe) return c[0];
  // land heights of the ODOT and WSDOT sensors, kept with the site; only a sensor newer than that list needs a lookup
  const z = (await cached('stelev', 864e5, () => getJSON('data/station-elev.json')).catch(() => null))?.ft || {}; // quiet: only leaves out a sensor's elevation
  for (const x of c) x.elevFt ??= z[`${(+x.lat).toFixed(4)},${(+x.lon).toFixed(4)}`];
  const fit = c.find((x) => x.elevFt != null && Math.abs(x.elevFt - pe) <= 800);
  if (fit || c.every((x) => x.elevFt != null)) return fit || null;
  try {
    const d = await cached(`el${c.map((x) => `${x.lat},${x.lon}`).join(';')}`, 864e5, () =>
      getJSON(`https://api.open-meteo.com/v1/elevation?latitude=${c.map((x) => x.lat).join(',')}&longitude=${c.map((x) => x.lon).join(',')}`));
    const i = d.elevation.findIndex((e) => Math.abs(ft(e) - pe) <= 800);
    if (i >= 0) c[i].elevFt = ft(d.elevation[i]);
    return i >= 0 ? c[i] : null;
  } catch {
    // the elevation lookup failed (rate limit, offline): a sensor within about 3 miles is still far better than none
    return km(p.lat, p.lon, c[0].lat, c[0].lon) < 5 ? c[0] : null;
  }
}
// a sensor reading more than 2 hours old ranks below the model's estimate for now (it can be well off by then)
function setTemp(v, src, rank, at) {
  if (v == null || isNaN(v)) return;
  const at2 = typeof at === 'number' ? at : at ? new Date(at).getTime() : NaN;
  if (rank < 9 && at2 && Date.now() - at2 > 2 * 3600e3) rank += 10;
  if (hero.rank != null && hero.rank <= rank) return;
  if (hero.wx && rank < 9) { hero.model = hero.wx; hero.wx = ''; }
  hero.temp = v; hero.tempSrc = src; hero.rank = rank;
  F.obsTemp = { v, src, model: rank >= 9 };
}

// ---------- road conditions ----------
// ice in patches, not an iced-over road: "spots of ice", "black ice", WSDOT's "areas of compact snow and ice", "snow and ice in places"
// snow and slush covering the road, not just "slush in places"
const PATCHY = /in places|areas of|in spots|spotty|isolated|scattered|occasional|patches/;
const SLUSH_SPOTS = (pave) => /slush/.test(pave) && PATCHY.test(pave); // a wet road with slush here and there, not a slushy road
const SNOWY_SLUSH = (pave) => /snow(,| and| &| or) slush|slush(,| and| &| or) snow\b(?! pack)/.test(pave) && !/in places|areas of|in spots|spotty|isolated|scattered|occasional|patches/.test(pave);
// what the road crews say is falling right now, from the report's weather line ('' when nothing is, or it doesn't say)
function falling(wx) {
  // only the parts about right now: "Snowing lightly, more snow expected tonight" means it is snowing
  const w = String(noRep(wx) || '').toLowerCase().split(/[.;,]+\s*/).filter((x) => x && !/\bno (precip|rain|snow)|chance|possible|expected|forecast|likely|tonight|later/.test(x)).join(', ');
  if (!w) return '';
  const sn = /snow(?!pack| pack)|flurr|blizzard/.test(w) && !(/blowing|drifting/.test(w) && !/snowing|falling|flurr/.test(w)), ra = /rain|drizzle|shower|sleet/.test(w.replace(/snow showers?/g, ''));
  return /freezing (rain|drizzle)/.test(w) ? 'freezing rain' : sn && ra ? 'rain and snow' : sn ? 'snowing' : ra ? 'raining' : '';
}
// the crews' eyes beat the hourly forecast for right now, while their report is fresh (WSDOT gives no time)
function crewSky() {
  const r = F.road, w = r?.wx ? falling(r.wx) : '';
  return w && !(r.at && Date.now() - r.at > 3 * 3600e3) ? { w, by: r.src === 'WSDOT' ? 'WSDOT\'s latest report, no time given' : `crews, ${ago(r.at)}` } : null;
}
// the hour under way shows what is measured and reported now, not the forecast for it, so every card says the same
// The temperature now: what the nearest sensor measured, else the forecast for this hour. Every card asks here.
const tempNow = () => (F.obsTemp ? F.obsTemp.v : F.hours?.[0]?.temp ?? null);
// What is falling now: the crews' word while it is fresh, else the forecast for this hour
const fallWord = (h) => (h.fzra ? 'freezing rain' : { snow: 'snowing', rain: 'raining', mix: 'rain and snow', dry: 'no rain or snow' }[h.type]);
const skyNow = () => crewSky() || (F.hours?.[0] ? { w: fallWord(F.hours[0]), by: '' } : null);
const isNowHr = (h) => h.t <= Date.now() && Date.now() < h.t + 3600e3;
const hrTemp = (h) => (isNowHr(h) ? tempNow() ?? h.temp : h.temp); // the temperature at the top of the page, measured or not
const hrType = (h) => { const w = isNowHr(h) && h.type === 'dry' ? crewSky()?.w : ''; return w ? (/and/.test(w) ? 'mix' : /snow/.test(w) ? 'snow' : 'rain') : h.type; };
const paveTxt = (p) => String(p || '').trim().replace(/[.\s]+$/, '').toLowerCase();
// a road the crews call wet, slushy or icy has water on it to freeze; packed snow alone does not
const wetRoad = (p) => /wet|slush|slippery|ice|icy|breaking up/i.test(String(p || ''));
// the snow sensor, when it is close enough in distance and height to say what fell on this road
const nearSnow = () => (F.snotel && (!F.snotel.far || (F.snotel.d < 16 && Math.abs(F.snotel.dE) <= 1500)) ? F.snotel : null);
// the gauge's last 6 hours in words (it reads in steps of 0.1 in of water, so one step says little)
const gaugeTxt = (o) => (o.dep >= 1 && o.type === 'snow' ? `About ${o.dep} in of new snow` : o.wat < 0.05 ? 'No measurable rain or snow' : o.wat < 0.15 ? 'Little or nothing (one step of the gauge)' : `${o.wat} in of water, as ${{ snow: 'snow', rain: 'rain', mix: 'wet snow or rain', dry: 'rain or snow' }[o.type]}`);
const PATCHY_ICE = (pave) => !/compact ice/.test(pave) && (/black ice|spots? of ice|patch(y|es)( of)? ice|icy spots|isolated ice|scattered ice/.test(pave) || (/\bice|icy/.test(pave) && /in places|areas of|in spots|spotty|isolated|scattered|occasional|patches/.test(pave)));
// DriveBC's crews describe the road in set phrases: "Compact snow, Slippery sections and Slushy sections between <a> and <b>
// (<town>). Last update: ...". Gives the words about the surface, what is falling, and the stretch.
const paveSays = (v) => `${String(v.pave).toLowerCase()}${v.paveFrom ? ` ${v.paveFrom.mi} mi away at ${v.paveFrom.name}` : ''}`; // a surface from the next crew along says so
const paveToo = (v) => v?.pave && v.pave !== v.text; // DriveBC gives the surface alone, with no rule beside it
// DriveBC's events around a place. It refuses callers who ask too often, so the site's own copy (scripts/fetch-drivebc.mjs) stands in; the rating job only uses that copy
async function bcEvents(p) {
  const d = 0.6;
  const copy = async () => {
    const c = await getJSON('data/bc-roads.json'); if (!(Date.now() - c.at < 3 * 3600e3)) throw new Error('old copy');
    const near = (x) => (Array.isArray(x?.[0]) ? x.some(near) : !!x && Math.abs(x[0] - p.lon) <= d && Math.abs(x[1] - p.lat) <= d);
    return { events: c.events.filter((e) => near(e.geography?.coordinates)), at: c.at };
  };
  if (RATE) return copy();
  try { const r = await getJSON(`https://api.open511.gov.bc.ca/events?status=ACTIVE&limit=200&bbox=${p.lon - d},${p.lat - d},${p.lon + d},${p.lat + d}`); if (!r.events) throw new Error('no events'); return { events: r.events, at: Date.now() }; } catch { return copy(); }
}
function bcRoad(e) {
  const m = /^(.+?) (between|from|at|on|in|along|near) (.+?)\. Last update/i.exec(String(e.description || '').replace(/\s+/g, ' ')); if (!m) return null;
  const w = m[1].split(/, | and /).map((x) => x.trim()).filter(Boolean), pave = w.filter((x) => !/visib|fog|snowing|raining|blowing|smoke|wind|freezing rain/i.test(x)).join(', ');
  const p = pave.toLowerCase(), bad = /compact ice/.test(p) ? 8 : /black ice|compact|packed/.test(p) ? 6 : /slushy with|winter driving/.test(p) ? 5 : /slippery/.test(p) ? 4 : /slush/.test(p) ? 3 : p ? 1 : 0;
  return { all: m[1], pave: pave ? pave[0] + pave.slice(1).toLowerCase() : '', bad, wx: (w.find((x) => /snowing|raining|freezing rain/i.test(x)) || ''), where: `${m[2]} ${m[3]}`, road: (e.roads || []).map((x) => x.name).join(', '), at: Date.parse(e.updated) || null };
}
// ODOT fills an empty pavement field with "No Report": treat that as no pavement information
const noRep = (x) => (!x || /^\s*(no report|n\/a|none|unknown)\s*$/i.test(x) ? '' : x);
// ---------- crashes, closures, hazards and road work from ODOT, WSDOT and DriveBC, in one list ----------
const incRoad = (x) => (x.route || String(x.where || '').split(',')[0]).replace(/^HWY372$/, 'Century Dr').replace(/^ORE(\d)/, 'OR $1').replace(/^US(\d)/, 'US $1').replace(/^(OR|US|I)-(\d)/, '$1 $2');
function incMiss(who, at, drive) { (F.incGap ||= {})[who] = at || 0; if (!at && !drive) miss(`inc:${who}`, `${who} closures`, ROAD_SITE[who]); } // an agency whose closures couldn't be read: 0, or the time of the old copy
function addInc(x) { (F.inc ||= []).push({ ...x, route: incRoad(x) }); }
// ODOT's types: chain notices are covered by the pass report; agency assists and long-term notes are background, not hazards
const odotKind = (x) => (x.seasonal ? 'season' : x.closed ? 'closed' : /crash/i.test(x.sub) ? 'crash' : /Weather Event/.test(x.type) ? null
  : /Road Work|Other Agency|Miscellaneous/.test(x.type) ? 'work' : 'hazard');
const wsdotInc = (f, untag) => {
  const a = f.attributes, cat = `${a.EventCategoryDescription || ''} ${a.EventCategoryTypeDescription || ''}`, h = untag(a.HeadlineMessage);
  if (!h || /rest area|road report|pass report/i.test(cat)) return null;
  const g = f.geometry || {}, pt0 = g.paths?.[0]?.[0] || (g.x != null ? [g.x, g.y] : null);
  const kind = /for the season|seasonal|winter closure/i.test(h) ? 'season' : a.RoadClosedFlag ? 'closed' : /collision|crash/i.test(cat) ? 'crash' : /construction|maintenance/i.test(cat) ? 'work' : 'hazard';
  return { kind, route: `${a.Road || ''} ${a.RoadDirection || ''}`.trim(), title: a.EventCategoryDescription || 'Alert', where: '', text: h, at: a.LastModifiedDate || null, lat: pt0?.[1], lon: pt0?.[0], src: 'WSDOT' };
};
function segKm(p, a, b) { // distance from a point to a line segment, in km
  const kx = 111.32 * Math.cos(p.lat * Math.PI / 180), ky = 110.57;
  const ax = (a[1] - p.lon) * kx, ay = (a[0] - p.lat) * ky, dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * ky, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}
function offRoute(p, runs) { let m = Infinity; for (const r of runs) for (let i = 1; i < r.pts.length; i++) m = Math.min(m, segKm(p, r.pts[i - 1], r.pts[i])); return m; }
const INC_KIND = { closed: ['Closed', 'closed'], crash: ['Crash', 'crash'], hazard: ['Hazard', 'hazard'], work: ['Road work', 'work'], season: ['Seasonal closure', 'season'] };
const INC_ORDER = ['closed', 'crash', 'hazard', 'work', 'season'];
function incList(list, from) {
  const seen = new Set();
  return list.filter((x) => { const k = `${x.title}|${x.where}|${x.text}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .map((x) => ({ ...x, d: from && x.lat != null ? km(from.lat, from.lon, x.lat, x.lon) : null }))
    .sort((a, b) => INC_ORDER.indexOf(a.kind) - INC_ORDER.indexOf(b.kind) || (a.d ?? 99) - (b.d ?? 99));
}
function incLi(x) {
  const [lbl, cls] = INC_KIND[x.kind];
  const delay = x.delay && !/informational|no to minimum/i.test(x.delay) ? x.delay.replace(/^Estimated delay/i, 'Delay') : '';
  return `<li class="inc ${cls}"><span class="ikind">${lbl}</span><div><b>${esc(x.route ? `${x.route}: ` : '')}${esc(x.title)}</b>${x.where ? ` <span class="muted">· ${esc(x.where)}</span>` : ''}
    ${x.text ? `<br><span class="small">${esc(String(x.text).slice(0, 240))}</span>` : ''}
    <br><span class="small muted">${[delay && `<b>${esc(delay)}</b>`, x.d != null ? `${esc(Math.round(x.d * 0.621))} mi away` : '', x.at ? `updated ${esc(ago(x.at))}` : '', esc(x.src)].filter(Boolean).join(' · ')}</span></div></li>`;
}
const INC_SITE = { ODOT: 'https://tripcheck.com/', WSDOT: 'https://wsdot.com/travel/real-time/map/', DriveBC: 'https://www.drivebc.ca/' };
async function drawIncidents() {
  if (!current) return;
  // ODOT incidents for anywhere in or near Oregon, whether or not a pass report is close
  if (!F.odotIncDone && current.lat > 41.5 && current.lat < 46.6 && current.lon > -125 && current.lon < -116.2) {
    F.odotIncDone = true;
    const at = current;
    const d = await oregonRoads().catch(() => null); // quiet: incMiss just below says ODOT couldn't be read
    if (at !== current) return;
    // the last copy stands in when ODOT can't be read; with none, or an old one, the card has to say so
    const got = d && (d.at ? Date.parse(d.at.incidents) : d.errors?.length && !d.incidents?.length ? NaN : Date.parse(d.fetched));
    if (!got) incMiss('ODOT'); else if (Date.now() - got > 2 * 3600e3) incMiss('ODOT', got);
    for (const x of d?.incidents || []) {
      const kind = odotKind(x);
      if (kind && x.lat != null) addInc({ kind, route: x.route, title: x.sub, where: x.where, text: x.text, delay: x.severity, at: new Date(x.updated).getTime(), lat: x.lat, lon: x.lon, src: 'ODOT' });
    }
  }
  const here = incList((F.inc || []).filter((x) => x.lat == null || km(current.lat, current.lon, x.lat, x.lon) < (x.kind === 'work' ? 15 : 40)), current);
  const rt = F.routeInc ? incList(F.routeInc.list.map((x) => ({ ...x, route: incRoad(x) })), current) : [];
  const onRoute = new Set(rt.map((x) => `${x.title}|${x.where}|${x.text}`));
  const hereOnly = here.filter((x) => !onRoute.has(`${x.title}|${x.where}|${x.text}`));
  const urgent = (l) => l.filter((x) => x.kind === 'closed' || x.kind === 'crash' || x.kind === 'hazard');
  const minor = (l) => l.filter((x) => x.kind === 'work' || x.kind === 'season');
  F.incWatch = [...urgent(rt), ...urgent(here)].find((x) => x.kind === 'closed' || x.kind === 'crash') || null;
  const cover = inOR(current) || inWA(current) || inBC(current), site = F.roadSite;
  const block = (title, l) => {
    const u = urgent(l), m = minor(l);
    return `<h3>${esc(title)}</h3>${u.length ? `<ul class="inclist">${u.slice(0, 8).map(incLi).join('')}</ul>` : `<p class="muted">${!cover ? `No crash or closure list this site can read covers this area, so it can't tell you whether a road is closed. Check ${site ? `<a href="${esc(site[1])}" target="_blank" rel="noopener">${esc(site[0])}</a>` : 'the state or province road site'} before you drive.` : Object.values(F.incGap || {}).includes(0) ? 'Nothing from the sources that answered.' : 'No crashes, closures or hazards reported.'}</p>`}
      ${m.length ? `<details class="more"><summary>Road work and seasonal closures (${m.length})</summary><ul class="inclist">${m.slice(0, 15).map(incLi).join('')}</ul></details>` : ''}`;
  };
  // an empty list means "nothing reported" only if every agency was read
  const gaps = Object.entries(F.incGap || {}), none = gaps.filter(([, t]) => !t).map(([w]) => w), old = gaps.filter(([, t]) => t);
  const gap = `${none.length ? `<p class="err"><b>Couldn't read ${esc(none.join(' or '))} just now</b>, so a closure or crash may be missing here. Check ${none.map((w) => `<a href="${INC_SITE[w]}" target="_blank" rel="noopener">${w === 'ODOT' ? 'TripCheck' : w}</a>`).join(' or ')} before you drive.</p>` : ''}${old.map(([w, t]) => `<p class="small note">${esc(w)}'s list is from ${esc(ago(t))}, so something newer may be missing.</p>`).join('')}`;
  const traffic = `https://www.google.com/maps/@${current.lat.toFixed(4)},${current.lon.toFixed(4)},11z/data=!5m1!1e1`;
  set('s-inc', `${gap}${F.routeInc ? block(`Along your drive: ${F.routeInc.name}`, rt) : ''}${block(F.routeInc ? `Also within about 25 miles of ${current.name}` : `Within about 25 miles of ${current.name}`, F.routeInc ? hereOnly : here)}
    <p class="small">Live traffic speeds and slowdowns aren't in any free DOT feed. <a href="${esc(traffic)}" target="_blank" rel="noopener">Open the traffic map</a> (Google Maps).</p>
    <p class="small muted">From ODOT TripCheck, WSDOT and DriveBC. Crews add a crash when they hear of it, so a fresh one can take a few minutes to show, and the site's ODOT copy updates about every 40 minutes.</p>`);
  if (typeof summarize === 'function' && F.allHours && F.incWatchShown !== (F.incWatch?.text || '')) { F.incWatchShown = F.incWatch?.text || ''; summarize(current); }
}
// nearest point of a closure's marker or line, in km (coordinates are [lon, lat], nested or not)
const geoKm = (p, c) => (!Array.isArray(c) ? Infinity : typeof c[0] === 'number' ? km(p.lat, p.lon, c[1], c[0]) : Math.min(Infinity, ...c.map((x) => geoKm(p, x))));
// When does a closed road make this spot "closed"? One rule for Oregon, Washington and BC: right here (2 miles), or on this spot's
// own highway within 18 miles. A closed side road further off is listed and named under "Watch for", but the spot isn't closed.
// With no highway known for the spot, 3 miles.
const roadNo = (r) => (/(\d+)/.exec(String(r || '')) || [])[1] || '';
const ownNo = (p) => roadNo((/\b(?:I-|US |OR |SR |Hwy )\d+/.exec(p.sub || '') || [])[0]);
const closesHere = (away, road, own) => away <= 3 || (own ? roadNo(road) === own && away <= 30 : away <= 5);
// Crew reports in order for a place: a pass on a named highway takes that highway's report first (within 10 miles), then the
// nearest. Siskiyou Summit on I-5 is closer to the Mt Ashland ski road's report than to I-5's own.
function ownRoad(p, dist) {
  const hw = (String(p.sub || '').match(/\b(I-|US |OR )\d+/) || [''])[0].replace(/^OR /, 'ORE').replace(' ', '');
  const off = (x) => (hw && x.hwy === hw && dist(x) < 16 ? 0 : 1);
  return (a, b) => off(a) - off(b) || dist(a) - dist(b);
}
async function loadRoads(p, t) {
  const out = [];
  let verdict = null, passRoad = '';
  const cams = [], lost = []; let camLost = ''; // lost: an agency that should cover this spot and couldn't be read
  const links = [];

  // Oregon (TripCheck pass pages via the scheduled copy)
  try {
    const d = await oregonData();
    let best = d.passes.find((x) => p.tc && x.slug === p.tc);
    if (!best) {
      let min = 30;
      for (const x of d.passes) { const k = km(p.lat, p.lon, x.lat, x.lon); if (k < min) { min = k; best = x; } }
    }
    if (best) {
      const age = Date.now() - new Date(d.fetched);
      srcNote('ODOT TripCheck copy (GitHub, about every 40 min)', new Date(d.fetched).getTime(), age > 75 * 60e3 ? 'Older than usual: GitHub may be running the update late.' : '');
      // TripCheck lists a pass page's crew segments in its own order (Mt Hood's page starts with Ochoco Summit),
      // so sort them by distance from this spot, using the statewide copy's locations for each segment
      const sw = inOR(p) ? await oregonRoads().catch(() => null) : null; // quiet: only the order of the segments
      const swOf = (r) => sw?.reports?.find((x) => x.name === r.name && x.lat != null), segKm = (r) => { const m = swOf(r); return m ? km(p.lat, p.lon, m.lat, m.lon) : 999; };
      const reps = best.reports.map((r) => ({ ...r, g: Math.max(grade(r.chains), grade(r.pavement) === 4 ? 4 : 0) || (r.chains ? 1 : 0), km: segKm(r) }))
        .sort((a, b) => a.km - b.km);
      const top = reps[0];
      if (top) {
        const at = parseLocal(top.updated);
        const pv = noRep(top.pavement);
        const rule = String(top.chains || pv || 'See report').split(/\.\s+/), brief = rule.length > 1 ? shortRule(rule.slice(1).join('. ')) : '';
        verdict = { g: top.g || 1, text: rule[0].replace(/\.$/, ''), rule: rule.length > 1 ? rule.join('. ') : '', sub: `${brief ? `${brief} · ` : ''}${pv ? `${pv} · ` : ''}ODOT crew report, ${ago(at) || top.updated}`, at, src: 'ODOT crews', pave: pv, ice: swOf(top)?.ice, wx: top.weather, snowDepth: top.snowDepth };
        srcNote('ODOT crew report', at);
      }
      out.push(`<p class="take">__TAKE__</p>
        __PASSOPEN__<h3 class="small muted">ODOT TripCheck · ${esc(best.name)} (${esc(best.route)})${age > 45 * 60e3 ? ` · <b>copy is ${esc(ago(new Date(d.fetched)))}</b>` : ''}</h3>
        <div class="reports">${reps.map((r) => `<div class="rep" data-g="${r.g}">
          <h3>${esc(r.name)} <span class="muted small">${esc(r.segment)}${r.km < 999 ? ` · ${esc(Math.round(r.km * 0.621))} mi away` : ''}</span></h3>
          <p class="rule">${esc(r.chains || 'No chain info')}</p>
          <div class="kv"><span><b>Road</b> ${esc(r.pavement)}</span><span><b>Weather</b> ${esc(r.weather)}</span><span><b>Temp</b> ${esc(r.temp)}</span>
          <span><b>New snow</b> ${esc(r.newSnow)}</span><span><b>Roadside snow</b> ${esc(r.snowDepth)}</span></div>
          ${iceLine(r.pavement, swOf(r)?.ice, parseLocal(r.updated))}<p class="small muted">Updated ${esc(r.updated)}${r.commercial && !/no restriction/i.test(r.commercial) ? ` · Trucks: ${esc(r.commercial)}` : ''}</p></div>`).join('')}</div>__PASSCLOSE__
        ${best.zones.length ? `<details><summary>Snow zones and minimum chain rules (${best.zones.length})</summary><ul class="list small">${best.zones.map((z) => `<li><b>${esc(z.segment)}</b>${esc(z.area)}<br>${esc(z.rule)}</li>`).join('')}</ul></details>` : ''}
        ${best.stations.length ? `<details><summary>Road weather stations (${best.stations.length})</summary><ul class="list small">${best.stations.map((s) => `<li><b>${esc(s.name)}</b>${['Temp', 'Road Surface Temp', 'Wind', 'Visibility'].filter((k) => s[k]).map((k) => `${esc(k)}: ${esc(s[k])}`).join(' · ')} <span class="muted">· ${esc(s.Updated || '')}</span></li>`).join('')}</ul></details>` : ''}
        ${best.other.map((o) => `<p class="small"><b>${esc(o.title)}:</b> ${esc(o.text)}</p>`).join('')}`);
      const st = await pickSensor(best.stations.filter((s) => s.Temp), p, 15);
      if (st && t === token) {
        setTemp(parseFloat(st.Temp), `ODOT road sensor, ${st.name.replace(/ MP [\d.]+$/, '')}${st.elevFt ? ` (${st.elevFt.toLocaleString()} ft)` : ''}, ${ago(parseLocal(st.Updated)) || st.Updated || ''}`, 1, parseLocal(st.Updated));
        if (st['Road Surface Temp'] && !(Date.now() - parseLocal(st.Updated) > 3 * 3600e3)) F.surface = parseFloat(st['Road Surface Temp']);
        srcNote('ODOT road weather sensor', parseLocal(st.Updated));
      }
      if (best.zones.length) F.zoneRule = best.zones[0].rule;
      best.cams.forEach((c) => cams.push({ title: c.title, url: c.url, src: 'ODOT', page: best.url, pageName: 'TripCheck' }));
      links.push([`TripCheck: ${best.name}`, best.url]);
    }
  } catch (e) {
    lost.push('ODOT'); if (p.tc) out.push(fail('the Oregon TripCheck copy', `https://tripcheck.com/Pages/Mountain-Passes/${p.tc}`));
  }

  // Oregon statewide: every ODOT crew report, road weather station and closure (TripCheck map data)
  if (inOR(p)) {
    try {
      const d = await oregonRoads();
      const dist = (x) => km(p.lat, p.lon, x.lat, x.lon);
      // ODOT's other cameras (towns, valleys, side roads) within about 8 miles, after the mountain-pass ones
      const have = new Set(cams.map((c) => decodeURIComponent(c.url).split('/').pop().toLowerCase()));
      (d.cams || []).filter((c) => c.lat != null && dist(c) < 13 && !have.has(String(c.f).toLowerCase())).sort((a, b) => dist(a) - dist(b)).slice(0, 8)
        .forEach((c) => cams.push({ title: c.t, url: `https://tripcheck.com/RoadCams/cams/${encodeURIComponent(c.f)}`, src: 'ODOT', page: 'https://tripcheck.com/', pageName: 'TripCheck' }));
      const reps = d.reports.filter((x) => x.lat != null && dist(x) < 16).sort(ownRoad(p, dist));
      const near = reps.filter((x, i) => i === 0 || dist(x) < dist(reps[0]) + 6).slice(0, 3);
      const hwy = (x) => String(x.hwy || '').replace(/^ORE/, 'OR ').replace(/^HWY/, 'Hwy ').replace(/^US(\d)/, 'US $1');
      const nm = (x) => x.name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\b(Mt|Smt|Nb|Sb|Eb|Wb|Jct)\b/g, (w) => ({ Mt: 'Mt', Smt: 'Summit', Nb: 'NB', Sb: 'SB', Eb: 'EB', Wb: 'WB', Jct: 'Jct' }[w]));
      if (near.length) {
        const top = near[0], at = new Date(top.updated).getTime();
        const g = Math.max(grade(top.chains), grade(top.pavement) === 4 ? 4 : 0) || 1;
        // the nearest crew report wins over the pass page when it is closer to this spot (e.g. Timberline vs Government Camp)
        // and so does a statewide report much newer than the pass page's (the pass page copy can lag or stall)
        if (!verdict || !verdict.pave || dist(top) < 3 || !out.join('').includes(top.name) || (verdict.at && at - verdict.at > 3 * 3600e3 && dist(top) < 10)) {
          const rule = (top.chains || top.pavement).split(/\.\s+/);
          verdict = { g, text: rule[0].replace(/\.$/, ''), rule: rule.length > 1 ? rule.join('. ') : '', sub: `${rule.length > 1 && shortRule(rule.slice(1).join('. ')) ? `${shortRule(rule.slice(1).join('. '))} · ` : ''}${noRep(top.pavement) ? `${top.pavement} · ` : 'Pavement not reported · '}ODOT crews at ${nm(top)} (${hwy(top)}), ${ago(at)}`, at, src: `ODOT crews at ${nm(top)}`, pave: noRep(top.pavement), ice: top.ice, wx: top.weather };
        }
        srcNote(`ODOT crew report, ${nm(top)}`, at, Date.now() - at > 8 * 3600e3 ? 'Older than 8 hours: crews may not have updated it since this morning.' : '');
        F.zoneRule ||= top.zones?.length ? `Snow zone: ${top.zones[0]}.` : '';
        F.nearShown = true;
        const tr = (v) => (v < 0 ? 'Trace' : `${v} in`); // ODOT's feed writes a trace of snow as -1
        out.unshift(`<h3 class="small muted">ODOT crew report${near.length > 1 ? 's' : ''} nearest this spot</h3>
          <div class="reports">${near.map((x) => { const gg = Math.max(grade(x.chains), grade(x.pavement) === 4 ? 4 : 0) || 1; return `<div class="rep" data-g="${gg}">
            <h3>${esc(nm(x))} <span class="muted small">${esc(hwy(x))} · ${esc(Math.round(dist(x) * 0.621 * 10) / 10)} mi away</span></h3>
            <p class="rule">${esc(x.chains || 'No chain info')}</p>
            <div class="kv"><span><b>Road</b> ${esc(x.pavement)}</span><span><b>Weather</b> ${esc(x.weather)}</span>${x.temp != null ? `<span><b>Temp</b> ${esc(x.temp)}°F</span>` : ''}
            ${x.newSnow != null ? `<span><b>New snow</b> ${esc(tr(x.newSnow))}</span>` : ''}${x.snowDepth != null ? `<span><b>Roadside snow</b> ${esc(tr(x.snowDepth))}</span>` : ''}</div>
            ${iceLine(x.pavement, x.ice, new Date(x.updated).getTime())}${x.note ? `<p class="small">${esc(x.note)}</p>` : ''}
            <p class="small muted">Reported ${esc(ago(new Date(x.updated).getTime()))} (${esc(fmtTime(x.updated))})${x.commercial && !/no restriction/i.test(x.commercial) ? ` · Trucks: ${esc(x.commercial)}` : ''}</p></div>`; }).join('')}</div>`);
      }
      const st = await pickSensor(d.stations.filter((x) => x.temp != null), p, 12);
      if (st && t === token) {
        setTemp(st.temp, `ODOT road sensor, ${st.name}${st.elevFt ? ` (${st.elevFt.toLocaleString()} ft)` : ''}, ${ago(parseLocal(st.updated)) || st.updated}`, 0.9, parseLocal(st.updated));
        if (st.road != null && !(Date.now() - parseLocal(st.updated) > 3 * 3600e3)) F.surface = st.road;
      }
      const own = ownNo(p) || roadNo(near[0]?.hwy), closure = d.incidents.filter((x) => x.closed && !x.seasonal && x.lat != null && closesHere(dist(x), x.route, own)).sort((x, y) => dist(x) - dist(y))[0];
      if (closure) F.closureNearby = `${closure.route} ${closure.where}: ${closure.sub}. ${closure.text}`.trim();
      if (!links.some(([, u]) => /tripcheck/.test(u))) links.push(['TripCheck map', `https://tripcheck.com/?lat=${p.lat}&lon=${p.lon}`]);
    } catch { lost.push('ODOT'); }
  }

  // Washington (WSDOT)
  if (inWA(p)) {
    try {
      const d = await wsdotPasses();
      let best = null, min = 45;
      for (const f of d.features) {
        const a = f.attributes, k = km(p.lat, p.lon, f.geometry.y, f.geometry.x);
        if (p.wsdot && a.PassName.startsWith(p.wsdot)) { best = a; break; }
        if (k < min) { min = k; best = a; }
      }
      if (best) {
        F.wsig = wsig(best); if (min < 12 || (p.wsdot && best.PassName.startsWith(p.wsdot))) passRoad = roadNo((/\b(I|US|SR)[- ]?\d+/.exec(best.PassName) || [])[0]);
        const msgs = [[best.TravelDirection1, best.PublicMessage1], [best.TravelDirection2, best.PublicMessage2]].filter((m) => m[1]);
        const g = Math.max(grade(best.RoadCondition) === 4 ? 4 : 0, ...msgs.map((m) => grade(m[1])), grade(best.RoadCondition) ? 1 : 0);
        const worst = msgs.slice().sort((a, b) => grade(b[1]) - grade(a[1]))[0];
        // the nearest pass can be 25 miles off: then the page has to say whose report this is
        const own = p.wsdot && best.PassName.startsWith(p.wsdot), bestKm = own ? 0 : min, away = bestKm >= 12 ? `at ${best.PassName}, ${Math.round(bestKm * 0.621)} mi away` : '';
        const v = { g: g || 1, away, text: worst ? worst[1] : best.RoadCondition, sub: `${best.RoadCondition} · WSDOT${away ? ` ${away}` : ''}${best.DisplayDate ? '' : ' (WSDOT gives no update time)'}`, at: best.DisplayDate || null, src: 'WSDOT', pave: best.RoadCondition, ice: best.lastIce, wx: (p.wsdot && best.PassName.startsWith(p.wsdot)) || min < 12 ? best.Weather : '' };
        const seasonal = /season/i.test(`${best.RoadCondition} ${msgs.map((m) => m[1]).join(' ')}`);
        const isThisPass = p.wsdot && best.PassName.startsWith(p.wsdot);
        if (seasonal && !isThisPass) {
          out.push(`<p class="take">${esc(best.PassName)} is closed for the winter, as it is every year. That is the road beyond, not necessarily the road to this spot: check the WSDOT map for your route.</p>`);
        } else if (!verdict || v.g > verdict.g) verdict = v;
        srcNote('WSDOT pass report', best.DisplayDate || null, best.DisplayDate ? '' : 'WSDOT does not publish a time for this report.');
        out.push(`<p class="take">${esc(`${worst ? worst[1] : 'No restrictions listed'} ${best.RoadCondition ? `Road: ${best.RoadCondition.length < 90 ? best.RoadCondition.toLowerCase() : best.RoadCondition}` : ''}`)}</p>
          <h3 class="small muted">WSDOT · ${esc(best.PassName)} · ${esc(best.Elevation)} ft</h3>
          <div class="reports"><div class="rep" data-g="${g || 1}">
            <h3>${esc(best.PassName)}</h3>
            ${msgs.map((m) => `<p><b>${esc(m[0])}:</b> <span class="rule">${esc(m[1])}</span></p>`).join('')}
            <div class="kv"><span><b>Road</b> ${esc(best.RoadCondition)}</span>${best.Weather ? `<span><b>Weather</b> ${esc(best.Weather)}</span>` : ''}</div>
            ${iceLine(best.RoadCondition, best.lastIce, best.DisplayDate)}${best.DisplayDate ? `<p class="small muted">Updated ${esc(fmtTime(best.DisplayDate))}</p>` : ''}</div></div>`);
        links.push([`WSDOT: ${best.PassName}`, p.wsdotUrl || 'https://wsdot.com/travel/real-time/mountainpasses']);
      }
    } catch { lost.push('WSDOT'); out.push(fail('WSDOT pass reports', 'https://wsdot.com/travel/real-time/mountainpasses')); }

    try {
      const base = 'https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation';
      const q = `query?where=1%3D1&outFields=*&outSR=4326&f=json&${envelope(p, 0.3)}`;
      const [pt, cl, cm, ws] = await Promise.all([
        getJSON(`${base}/TravelInfoRoadAlerts/FeatureServer/0/${q}`),
        getJSON(`${base}/TravelInfoRoadAlerts/FeatureServer/2/${q}`).catch(() => ({ features: [], miss: true })), // quiet: miss makes incMiss say so below
        getJSON(`${base}/TravelInfoCamerasWeather/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=json&${envelope(p, 0.12)}`).catch(() => { camLost = 'WSDOT'; return { features: [] }; }),
        getJSON(`${base}/TravelInfoCamerasWeather/FeatureServer/1/query?where=1%3D1&outFields=*&outSR=4326&f=json&${envelope(p, 0.12)}`).catch(() => ({ features: [] })), // quiet: the temperature then comes from another source, which it names
      ]);
      const seen = new Set();
      const untag = (x) => String(x || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      const alerts = [...cl.features, ...pt.features].map((f) => ({ ...f.attributes, HeadlineMessage: untag(f.attributes.HeadlineMessage), km: geoKm(p, f.geometry?.paths || (f.geometry?.x != null ? [f.geometry.x, f.geometry.y] : null)) }))
        .filter((a) => a.HeadlineMessage && !seen.has(a.HeadlineMessage) && seen.add(a.HeadlineMessage) && !/rest area/i.test(a.EventCategoryDescription || ''))
        .sort((a, b) => (b.RoadClosedFlag || 0) - (a.RoadClosedFlag || 0) || (a.EventPriorityID || 9) - (b.EventPriorityID || 9)).slice(0, 8);
      F.roadAlerts = alerts.length; F.waOK = !cl.miss; if (cl.miss) incMiss('WSDOT');
      const realClosure = alerts.find((a) => a.RoadClosedFlag && closesHere(a.km, a.Road, ownNo(p) || passRoad) && !/for the season|seasonal|winter closure/i.test(a.HeadlineMessage));
      if (realClosure) F.closureNearby = realClosure.HeadlineMessage;
      for (const f of [...cl.features, ...pt.features]) { const x = wsdotInc(f, untag); if (x) addInc(x); }
      cm.features.slice(0, 8).forEach((f) => cams.push({ title: f.attributes.CameraTitle, url: f.attributes.ImageURL, src: 'WSDOT', page: p.wsdotUrl || 'https://wsdot.com/travel/real-time/mountainpasses', pageName: 'WSDOT' }));
      const wst = await pickSensor(ws.features.filter((f) => f.attributes.TemperatureFarhenheit && !isNaN(+f.attributes.TemperatureFarhenheit)).map((f) => ({ ...f, lat: f.geometry.y, lon: f.geometry.x })), p, 10);
      if (wst && t === token) {
        const a = wst.attributes;
        setTemp(+a.TemperatureFarhenheit, `WSDOT road sensor, ${a.WeatherStationDescription}${wst.elevFt ? ` (${wst.elevFt.toLocaleString()} ft)` : ''}, ${ago(a.WeatherReportDateTime)}`, 1, a.WeatherReportDateTime);
        const sf = parseFloat(a.SurfaceTemperature); // the road itself, in whole °C ('N/A' where it isn't measured)
        if (!isNaN(sf) && !(Date.now() - a.WeatherReportDateTime > 3 * 3600e3)) F.surface = sf * 1.8 + 32;
        srcNote('WSDOT road weather sensor', a.WeatherReportDateTime);
      }
    } catch { if (t === token && !F.waOK) incMiss('WSDOT'); }
  }

  // British Columbia (DriveBC Open511)
  if (inBC(p)) {
    try {
      const r = await bcEvents(p); F.bcOK = true;
      const order = ['MAJOR', 'MODERATE', 'MINOR', 'UNKNOWN'];
      const ev = r.events.filter((e) => e.event_type !== 'ROAD_CONDITION').sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity)).slice(0, 10);
      // fully closed (not "some lanes closed"), right now (not a nightly schedule), and on this spot's own highway or right at it
      const shut = (e) => (e.roads || []).some((x) => x.state === 'CLOSED') && !e.schedule?.recurring_schedules, own0 = ownNo(p) || roadNo(r.events.filter((e) => e.event_type === 'ROAD_CONDITION').map((e) => [e.roads?.[0]?.name, geoKm(p, e.geography?.coordinates)]).filter(([, k]) => k <= 6.5).sort((a, b) => a[1] - b[1])[0]?.[0]);
      const closed = r.events.find((e) => { const k = geoKm(p, e.geography?.coordinates), names = (e.roads || []).map((x) => x.name || ''); return shut(e) && names.some((n) => /^Highway/.test(n) && closesHere(k, n, own0)); });
      if (closed && (!verdict || verdict.g < 4)) { verdict = { g: 4, text: `${closed.roads[0].name} is closed here`, sub: `DriveBC, ${ago(Date.parse(closed.updated))}`, at: Date.parse(closed.updated), src: 'DriveBC' }; F.closureNearby = String(closed.description || '').replace(/ Last update:.*/, ''); }
      else if (!verdict) verdict = { g: 0, text: ev.length ? `${ev.length} DriveBC event${ev.length > 1 ? 's' : ''} nearby` : 'No DriveBC events nearby', sub: 'No closures reported close to this spot · DriveBC', src: 'DriveBC' };
      // the crews' road report for the stretch this place is on: the nearest within 4 miles, and the worse one where two meet
      const cond = r.events.filter((e) => e.event_type === 'ROAD_CONDITION').map((e) => ({ ...bcRoad(e), km: geoKm(p, e.geography?.coordinates) })).filter((x) => x.all).sort((a, b) => a.km - b.km);
      const here = cond.filter((x) => x.pave && x.km <= 6.5), own = here.filter((x) => x.km <= here[0].km + 1).sort((a, b) => b.bad - a.bad || a.km - b.km)[0];
      const bcRow = (x) => `<div class="rep" data-g="${x.bad >= 5 ? 2 : 1}"><h3>${esc(x.road)} <span class="muted small">${x.km < 1 ? '' : `${esc(Math.round(x.km * 0.621))} mi away`}</span></h3><p class="rule">${esc(x.all)}</p><p class="small">${esc(x.where.replace(/^./, (c) => c.toUpperCase()))}</p><p class="small muted">Reported ${esc(ago(x.at))} · DriveBC</p></div>`;
      if (own) {
        if (verdict.g === 4) verdict.pave = own.pave;
        else verdict = { g: 1, text: own.pave, pave: own.pave, sub: `${own.road} · DriveBC crews, ${ago(own.at)}`, at: own.at, src: 'DriveBC crews', wx: own.wx };
        srcNote(`DriveBC road report, ${own.road}`, own.at);
        out.push(`<p class="take">${esc(own.all)}, per DriveBC crews ${esc(ago(own.at))}.</p><h3 class="small muted">DriveBC road report for this stretch</h3><div class="reports">${bcRow(own)}</div>`);
      }
      const more = cond.filter((x) => x !== own && x.km < 60).slice(0, 8);
      if (more.length) out.push(`<details class="more"><summary>Other DriveBC road reports nearby (${more.length})</summary><div class="reports">${more.map(bcRow).join('')}</div></details>`);
      srcNote('DriveBC events', r.at);
      for (const e of r.events) {
        const c = e.geography?.type === 'Point' ? e.geography.coordinates : e.geography?.coordinates?.[0];
        const closed = shut(e);
        const kind = closed ? 'closed' : /CONSTRUCTION/.test(e.event_type) ? 'work' : /INCIDENT/.test(e.event_type) && /collision|crash|vehicle incident|accident/i.test(e.description || '') ? 'crash' : /WEATHER|ROAD_CONDITION/.test(e.event_type) ? null : 'hazard';
        if (kind) addInc({ kind, route: (e.roads || []).map((x) => x.name).join(', '), title: String(e.event_type || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (x) => x.toUpperCase()), where: '', text: e.description, delay: e.severity, at: e.updated ? new Date(e.updated).getTime() : null, lat: c?.[1], lon: c?.[0], src: 'DriveBC' });
      }
    } catch { lost.push('DriveBC'); out.push(fail('DriveBC', 'https://www.drivebc.ca/')); if (t === token && !F.bcOK) incMiss('DriveBC'); }
  }

  // Official road links for wherever this is
  const pt = await P.point;
  const st = p.state || pt?.properties?.relativeLocation?.properties?.state || STATES[p.admin1] || PROVINCES[p.admin1] || (inBC(p) && !pt ? 'BC' : null);
  if (st && ROADS_511[st]) links.unshift([ROADS_511[st][0], ROADS_511[st][1]]);
  else if (pt) links.unshift(['US road info by state (FHWA)', 'https://ops.fhwa.dot.gov/trafficinfo/']);
  F.roadSite = st && ROADS_511[st] ? ROADS_511[st] : null;

  // ODOT sometimes leaves the pavement as "No Report" on the nearest segment: borrow the closest report on the
  // same highway that has one (within about 20 miles and 12 hours), and say so, rather than rating it as if dry
  if (verdict && !verdict.pave && inOR(p)) {
    try {
      const d = await oregonRoads();
      const dist = (x) => km(p.lat, p.lon, x.lat, x.lon);
      const near = d.reports.filter((x) => x.lat != null).sort(ownRoad(p, dist));
      const hw = near[0] && dist(near[0]) < 16 ? near[0].hwy : null;
      const ok = (x) => x.hwy === hw && noRep(x.pavement) && dist(x) < 32 && Date.now() - new Date(x.updated) < 12 * 3600e3;
      const zn = new Set(near[0]?.zones || []);
      const nb = hw && (near.find((x) => ok(x) && (x.zones || []).some((z) => zn.has(z))) || near.find(ok)); // same snow zone first
      if (nb) {
        const nm0 = nb.name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bSmt\b/g, 'Summit');
        verdict.pave = noRep(nb.pavement); verdict.ice = nb.ice; verdict.paveFrom = { name: nm0, mi: Math.round(dist(nb) * 0.621), at: new Date(nb.updated).getTime() };
        verdict.sub = `${verdict.pave} at ${nm0}, ${verdict.paveFrom.mi} mi away (no pavement report here) · ${verdict.sub}`;
      }
    } catch {} // quiet: the same ODOT copy as above, already counted as lost
  }
  if (t !== token) return;
  // after three days a report says nothing about today: its chain rule must not lead the page either (a closed road stays closed)
  F.oldRoad = null;
  if (verdict?.at && Date.now() - verdict.at > 72 * 3600e3 && verdict.g !== 4 && !/\bclosed\b/i.test(verdict.pave || '')) { F.oldRoad = verdict.at; verdict = null; }
  if (!verdict) for (const who of new Set(lost)) if (who !== 'ODOT' || inOR(p)) miss(`road:${who}`, `${who} road reports`, ROAD_SITE[who]);
  hero.road = verdict; hero.roadDone = true; F.road = verdict; hero.oldRoad = F.oldRoad;
  // the one-line summary always matches the report the rating uses
  const far = verdict?.paveFrom, take = verdict ? `${verdict.text}${!far && paveToo(verdict) ? `, ${verdict.pave.toLowerCase()}` : ''}, per ${verdict.src}${verdict.at ? ` ${ago(verdict.at)}` : ''}.${far ? ` They gave no road surface here; ${far.mi} mi away it is ${verdict.pave.toLowerCase()}.` : ''}` : '';
  for (let i = 0; i < out.length; i++) out[i] = out[i].replace('<p class="take">__TAKE__</p>', take ? `<p class="take">${esc(take)}</p>` : '')
    .replace('__PASSOPEN__', F.nearShown ? '<details class="more"><summary>All crew reports on the TripCheck pass page</summary>' : '').replace('__PASSCLOSE__', F.nearShown ? '</details>' : '');
  if (!out.length && roadLost()) out.push(fail(`${roadLost()} road reports`, ROAD_SITE[lost[0]]));
  if (!out.length) out.push(`<p>No state DOT pass report is wired up for this spot. ${st && ROADS_511[st] ? `Check <a href="${esc(ROADS_511[st][1])}" target="_blank" rel="noopener">${esc(ROADS_511[st][0])}</a>.` : 'Use the official road links below.'}</p>`);
  set('s-road', out.join(''));
  drawIncidents().catch(oops);
  const camWho = camLost || (!cams.length && lost.find((w) => w !== 'DriveBC')) || '', noCam = camWho ? failHtml(`the ${camWho} cameras`, ROAD_SITE[camWho]) : '<p class="muted">No DOT cameras found near this spot.</p>';
  placeCams = cams.slice(0, 9); // the open viewer keeps its own list (camList), so a refresh doesn't swap cameras under it
  set('s-cams', (cams.length ? `<div class="cams">${placeCams.map((c, i) => `<figure><button type="button" class="camopen" data-cam="${i}" aria-label="Open the live camera: ${esc(c.title)}"><img loading="lazy" src="${esc(camSrc(c))}" alt="${esc(c.title)}" onerror="this.closest('figure').classList.add('camoff')" onload="this.closest('figure').classList.remove('camoff')"></button><figcaption>${esc(c.title)} <span class="muted">· ${esc(c.src)}</span></figcaption></figure>`).join('')}</div>
    <p class="small muted">Tap a camera to watch it: the newest photo loads every 30 seconds. These are still cameras that the DOT updates about once a minute, not video.</p>` : noCam) + '<p><button type="button" class="mtjump" data-jump="s-mtcams" hidden></button></p>');
  const c1 = cams[0];
  set('s-cam1', c1 ? (() => { const u = `${c1.url}${c1.url.includes('?') ? '&' : '?'}t=${Math.floor(Date.now() / 120e3)}`;
    return `<figure class="cam1"><button type="button" class="camopen" data-cam="0" aria-label="Open the live camera: ${esc(c1.title)}"><img src="${esc(u)}" alt="${esc(c1.title)}" onerror="this.closest('figure').classList.add('noimg')"></button>
      <figcaption>${esc(c1.title)} <span class="muted">· ${esc(c1.src)}</span> <button type="button" data-jump="s-cams">${cams.length > 1 ? `All ${Math.min(cams.length, 9)} cameras` : 'Cameras'}</button><button type="button" class="mtjump" data-jump="s-mtcams" hidden></button></figcaption>
      <p class="small muted nocam">The camera image didn't load (no connection or the camera is offline).</p></figure>`; })() : `${noCam}<p><button type="button" class="mtjump" data-jump="s-mtcams" hidden></button></p>`);
  mtJump();
  roadLinks = links;
  drawLinks();
  drawHero();
}

// ---------- Environment Canada (Meteorological Service of Canada): the official forecast and alerts in Canada ----------
// City forecasts are for the nearest town Environment Canada forecasts for, which often sits in a valley below a pass.
async function loadECCC(p, t, usMsg) {
  const EC = 'https://api.weather.gc.ca/collections';
  $('#s-fcst h2').textContent = 'Environment Canada forecast';
  const box = (d) => `${(p.lon - d).toFixed(3)},${(p.lat - d).toFixed(3)},${(p.lon + d).toFixed(3)},${(p.lat + d).toFixed(3)}`;
  const en = (x) => (x && typeof x === 'object' && 'en' in x ? x.en : x);
  const cF = (c) => Math.round(c * 9 / 5 + 32);
  // alerts: the polygons that cover this point (one alert can come as several polygons: show each once)
  const aP = getJSON(`${EC}/weather-alerts/items?f=json&lang=en&limit=50&bbox=${box(0.01)}`).then((d) => {
    if (t !== token) return;
    const seen = new Set(), now = Date.now();
    const a = d.features.map((f) => f.properties)
      .filter((x) => !/ended|cancel/i.test(x.status_en || '') && (!x.event_end_datetime || new Date(x.event_end_datetime).getTime() > now || new Date(x.expiration_datetime).getTime() > now))
      .filter((x) => { const k = `${x.alert_name_en}|${x.alert_text_en}`; if (seen.has(k)) return false; seen.add(k); return true; });
    const name = (x) => (x.alert_name_en || 'alert').replace(/\b\w/g, (c) => c.toUpperCase());
    hero.alerts = a.map(name); drawHero();
    F.alerts = a.map((x) => ({ event: name(x), ends: x.event_end_datetime || x.expiration_datetime, severity: x.alert_type === 'warning' ? 'Severe' : 'Moderate' }));
    srcNote('Environment Canada alerts', Date.now());
    set('s-alerts', a.length ? a.map((x) => `<div class="alert ${x.alert_type === 'warning' ? 'sev' : ''}">
      <h3>${esc(name(x))}</h3><p class="small muted">${x.event_end_datetime ? `Until about ${esc(fmtTime(x.event_end_datetime))}` : `Issued ${esc(fmtTime(x.publication_datetime))}`} · Environment Canada${x.feature_name_en ? ` · ${esc(x.feature_name_en)}` : ''}</p>
      <p class="awhat">${esc((x.alert_text_en || '').split('\n')[0].slice(0, 200))}</p><details><summary>Full alert text</summary><pre>${esc(x.alert_text_en || '')}</pre></details></div>`).join('')
      : '<p class="muted">No Environment Canada alerts for this spot right now.</p>');
  }).catch(() => { if (t !== token) return; F.alerts = null; miss('alerts', 'weather alerts', 'https://weather.gc.ca/?layers=alert'); set('s-alerts', fail('Environment Canada alerts', 'https://weather.gc.ca/?layers=alert')); });
  // forecast: the nearest Environment Canada forecast town within about 60 miles
  const fP = (async () => {
    let feats = [];
    for (const d of [0.4, 0.9]) { feats = (await getJSON(`${EC}/citypageweather-realtime/items?f=json&lang=en&limit=50&bbox=${box(d)}`)).features; if (feats.length) break; }
    if (t !== token) return;
    const c = feats.map((f) => ({ f, d: km(p.lat, p.lon, f.geometry.coordinates[1], f.geometry.coordinates[0]) })).filter((x) => x.d < 100).sort((a, b) => a.d - b.d)[0];
    if (!c) { set('s-fcst', usMsg); return; }
    const pr = c.f.properties, fg = pr.forecastGroup || {}, fc = fg.forecasts || [];
    const temp = (x) => { const tt = x.temperatures?.temperature; const v = Array.isArray(tt) ? tt[0] : tt; const n = en(v?.value); return n == null ? null : Number(n); };
    // kept apart from F.periods (NWS periods carry start/end times that the summary math needs; these don't)
    F.ecPeriods = { town: en(pr.name), list: fc.map((x) => `${en(x.period?.textForecastName)}: ${en(x.textSummary)}`) };
    srcNote(`Environment Canada forecast for ${en(pr.name)}`, new Date(en(fg.timestamp) || pr.lastUpdated).getTime());
    set('s-fcst', `<p class="small muted">Environment Canada forecast for <b>${esc(en(pr.name))}</b> (${Math.round(c.d * 0.621)} mi away${c.d > 8 ? '; that forecast point is usually lower than a pass, so expect colder, snowier weather up high' : ''}), issued ${esc(fmtTime(en(fg.timestamp) || pr.lastUpdated))}. Environment Canada writes in °C and cm.</p>
      <ul class="periods">${fc.slice(0, 8).map((x) => { const v = temp(x); return `<li>${v != null ? `<span class="t">${cF(v)}° <span class="small muted cdup">${v}°C</span></span>` : ''}<b>${esc(en(x.period?.textForecastName) || '')}</b>${x.abbreviatedForecast ? ` · ${esc(en(x.abbreviatedForecast.textSummary) || '')}` : ''}<br><span class="small">${esc(en(x.textSummary) || '')}</span></li>`; }).join('')}</ul>
      <p class="small"><a href="${esc(en(pr.url) || 'https://weather.gc.ca/')}" target="_blank" rel="noopener">Full forecast on weather.gc.ca</a></p>`);
  })().catch(() => set('s-fcst', fail('the Environment Canada forecast', 'https://weather.gc.ca/')));
  await Promise.allSettled([aP, fP]);
}

// ---------- NWS: alerts, forecast, discussion ----------
function nwsAlerts(p, t) {
  return twice(() => getJSON(`https://api.weather.gov/alerts/active?point=${p.lat.toFixed(4)},${p.lon.toFixed(4)}`)).then((d) => {
    if (t !== token) return;
    const a = d.features.map((f) => f.properties);
    hero.alerts = a.map((x) => x.event); drawHero();
    F.alerts = a.map((x) => ({ event: x.event, ends: x.ends || x.expires, severity: x.severity }));
    srcNote('NWS alerts', Date.now());
    set('s-alerts', a.length ? a.map((x) => `<div class="alert ${/Severe|Extreme/.test(x.severity) ? 'sev' : ''}">
      <h3>${esc(x.event)}</h3><p class="small muted">Until ${esc(x.ends || x.expires ? fmtTime(x.ends || x.expires) : 'further notice')}${x.sent ? ` · issued ${esc(fmtTime(x.sent))}` : ''} · ${esc(x.senderName)}</p>
      ${alertWhat(x.description, x.event) ? `<p class="awhat">${esc(alertWhat(x.description, x.event))}</p>` : ''}
      <details><summary>Full alert text</summary><pre>${esc(x.description)}${x.instruction ? `\n\n${esc(x.instruction)}` : ''}</pre></details></div>`).join('')
      : '<p class="muted">None right now for this spot.</p>');
  }).catch(() => { if (t !== token) return; F.alerts = null; miss('alerts', 'weather alerts', 'https://www.weather.gov/alerts'); set('s-alerts', fail('NWS alerts', 'https://www.weather.gov/alerts')); });
}
async function loadNWS(p, t) {
  const pt = await P.point;
  if (t !== token) return;
  if (!pt && P.pointDown) {
    for (const [id, what] of [['s-fcst', 'the NWS forecast'], ['s-afd', 'the NWS forecaster discussion'], ['s-radar', 'the NWS radar']]) set(id, fail(what, 'https://www.weather.gov/'));
    await nwsAlerts(p, t); // these can still answer when the forecast side is down
    return;
  }
  if (!pt) {
    const msg = '<p class="muted">The US National Weather Service only covers the United States. The model forecasts still work here.</p>';
    set('s-alerts', inBC(p) || p.lat > 41.6 ? `${msg}<p><a href="https://weather.gc.ca/" target="_blank" rel="noopener">Environment Canada alerts</a></p>` : msg);
    set('s-fcst', msg); set('s-afd', '<p class="muted">Not available outside the US.</p>');
    set('s-radar', '<p class="muted">NWS radar only covers the US. <a href="https://weather.gc.ca/?layers=radar" target="_blank" rel="noopener">Environment Canada radar</a></p>');
    hero.alerts = []; F.alerts = []; drawHero();
    if (p.lat > 41.6) await loadECCC(p, t, msg);
    return;
  }
  const pr = pt.properties;
  if (pr.radarStation) {
    const st = pr.radarStation, u = `https://radar.weather.gov/ridge/standard/${st}_loop.gif`;
    set('s-radar', `<a href="https://radar.weather.gov/station/${esc(st.toLowerCase())}/standard" target="_blank" rel="noopener"><img class="radar" src="${esc(u)}?t=${Math.floor(Date.now() / 300e3)}" alt="Animated radar loop from NWS radar ${esc(st)}" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('p'),{textContent:'The radar image did not load. Tap to open it on weather.gov.'}))"></a>
      <p class="small muted">The last hour from NWS radar ${esc(st)}, refreshed every 5 minutes. Tap for the full map. Mountains can block the beam, so radar often misses snow falling right at a pass: check the cameras too.</p>`);
  }
  nwsLink = `https://forecast.weather.gov/MapClick.php?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}`;
  drawLinks();

  const a1 = nwsAlerts(p, t);

  const a2 = getJSON(pr.forecast).then((d) => {
    if (t !== token) return;
    const ps = d.properties.periods.slice(0, 7);
    const el = d.properties.elevation?.value;
    F.periods = d.properties.periods;
    srcNote('NWS forecast text', new Date(d.properties.updateTime || d.properties.generatedAt).getTime());
    set('s-fcst', `<p class="small muted">For the ${esc(el ? `${ft(el).toLocaleString()} ft` : '')} forecast grid near ${esc(pr.relativeLocation?.properties?.city || '')}, issued ${esc(fmtTime(d.properties.updateTime || d.properties.generatedAt))}</p>
      <ul class="periods">${ps.map((x) => `<li><span class="t">${esc(x.temperature)}°</span><b>${esc(x.name)}</b> · ${esc(x.shortForecast)}<br><span class="small nounits">${esc(x.detailedForecast)}</span></li>`).join('')}</ul>`);
  }).catch(() => set('s-fcst', fail('the NWS forecast', nwsLink)));

  const a3 = getJSON(`https://api.weather.gov/products/types/AFD/locations/${pr.gridId}`).then(async (d) => {
    const id = d['@graph']?.[0]?.id;
    if (!id) throw new Error('none');
    const prod = await getJSON(`https://api.weather.gov/products/${id}`);
    if (t !== token) return;
    const txt = prod.productText || '';
    srcNote('NWS forecaster discussion', new Date(prod.issuanceTime).getTime());
    set('s-afd', `<p class="small muted">NWS ${esc(pr.gridId)} forecasters, issued ${esc(fmtTime(prod.issuanceTime))}. Their reasoning: what the models show, where they disagree and how sure they are.</p>
      ${afdLead(txt) ? `<p class="afdlead">${esc(afdLead(txt))}</p>` : ''}
      <details><summary>Read the full discussion</summary><pre class="afd">${esc(txt.replace(/^[\s\S]*?(\.(SYNOPSIS|KEY MESSAGES|UPDATE|DISCUSSION))/, '$1'))}</pre></details>`);
  }).catch(() => set('s-afd', fail('the forecaster discussion')));
  await Promise.allSettled([a1, a2, a3]);
}

// ---------- hourly data for the next 48 hours (NWS grid in the US, Open-Meteo elsewhere) ----------
const durH = (s) => { const m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?)?/.exec(s || ''); return m ? (+(m[1] || 0)) * 24 + (+(m[2] || 0)) || 1 : 1; };
function hourly(series, amount) {
  const out = new Map();
  for (const { validTime, value } of series?.values || []) {
    if (value == null) continue;
    const [st, d] = validTime.split('/');
    const t0 = new Date(st).getTime(), n = durH(d);
    for (let i = 0; i < n; i++) out.set(t0 + i * 3600e3, amount ? value / n : value);
  }
  return out;
}
// Which NWS period (start, hours) each hour falls in: snow and rain come as 2- to 6-hour totals, not hourly amounts
function blocks(series) {
  const out = new Map();
  for (const { validTime } of series?.values || []) {
    const [st, d] = validTime.split('/'), t0 = new Date(st).getTime(), n = durH(d);
    for (let i = 0; i < n; i++) out.set(t0 + i * 3600e3, [t0, n]);
  }
  return out;
}
// What the air feels like on skin, with the National Weather Service's own formulas:
// wind chill (2001 NWS/Environment Canada) at 50°F or below with wind of 3 mph or more,
// heat index (Rothfusz) at 80°F or above; otherwise the plain temperature.
function feelsLike(T, wind, rh) {
  if (T == null) return null;
  if (T <= 50 && wind != null && wind >= 3) { const v = wind ** 0.16; return { v: 35.74 + 0.6215 * T - 35.75 * v + 0.4275 * T * v, k: 'Wind chill' }; }
  if (T >= 80 && rh != null) { const R = rh;
    return { v: -42.379 + 2.04901523 * T + 10.14333127 * R - 0.22475541 * T * R - 0.00683783 * T * T - 0.05481717 * R * R + 0.00122874 * T * T * R + 0.00085282 * T * R * R - 0.00000199 * T * T * R * R, k: 'Heat index' }; }
  return { v: T, k: null };
}
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compass = (d) => (d == null ? '' : COMPASS[Math.round(((d % 360) + 360) % 360 / 22.5) % 16]);
// The place's last midnight. Counting back the hours on the clock is an hour off on the days it changes (on March 14 2027 that made
// Saturday "Today" all Sunday).
function dayStart(t, tz) {
  let x = Math.floor(t / 3600e3) * 3600e3 - localHour(t, tz) * 3600e3; const k = dayKey(t, tz);
  while (dayKey(x, tz) < k) x += 3600e3;
  while (dayKey(x - 3600e3, tz) === k) x -= 3600e3;
  return x;
}
// Hours from local midnight today through 7 days out. NWS gridded forecast in the US, Open-Meteo elsewhere.
async function buildHours(p) {
  const [grid, om] = await Promise.all([P.grid, P.meteo.catch(() => null)]); // quiet: no hours at all is caught as miss('hours') once everything has answered
  const tz = (await P.point)?.properties?.timeZone || om?.timezone;
  const elev = p.elevFt || (om?.elevation != null ? ft(om.elevation) : null);
  const now = Math.floor(Date.now() / 3600e3) * 3600e3;
  const start = dayStart(now, tz);
  const code = new Map();
  if (om?.hourly?.time) om.hourly.time.forEach((s, i) => code.set(s * 1000, om.hourly.weather_code?.[i]));
  const hrs = [];
  // the last 24 hours (rain and snow that fell), for the black-ice estimate
  if (om?.hourly?.time) { const o = om.hourly; F.pastAll = o.time.map((s, i) => { const w = omWet(o, i); return { t: s * 1000, qpf: w.all, rain: w.rain, snow: w.snow, temp: o.temperature_2m?.[i], dew: o.dew_point_2m?.[i], wind: o.wind_speed_10m?.[i], gust: o.wind_gusts_10m?.[i], ground: o.snow_depth?.[i] }; }).filter((h) => h.t <= now); // and the last 5 days, for the snow conditions
    F.past = F.pastAll.filter((h) => h.t >= now - 24 * 3600e3 && h.t < now); }
  if (grid) {
    const g = grid.properties;
    const sn = hourly(g.snowfallAmount, true), q = hourly(g.quantitativePrecipitation, true), lv = hourly(g.snowLevel), tp = hourly(g.temperature),
      gu = hourly(g.windGust), pp = hourly(g.probabilityOfPrecipitation),
      ws = hourly(g.windSpeed), wd = hourly(g.windDirection), rh = hourly(g.relativeHumidity), dp = hourly(g.dewpoint), sk = hourly(g.skyCover),
      bs = blocks(g.snowfallAmount), bq = blocks(g.quantitativePrecipitation), ic = hourly(g.iceAccumulation, true);
    // visibility: only real forecasts (a value stretched over more than 12 hours is a placeholder, not a forecast)
    const vis = new Map();
    for (const { validTime, value } of g.visibility?.values || []) { if (value == null) continue; const [st, d] = validTime.split('/'), t0 = new Date(st).getTime(), n = durH(d); if (n > 12) continue; for (let i = 0; i < n; i++) vis.set(t0 + i * 3600e3, value / 1609.34); }
    const fog = new Map();
    for (const { validTime, value } of g.weather?.values || []) { const f = (value || []).find((w) => /fog/.test(w?.weather || '')); if (!f) continue; const [st, d] = validTime.split('/'), t0 = new Date(st).getTime(), n = durH(d);
      for (let i = 0; i < n; i++) fog.set(t0 + i * 3600e3, `${f.coverage ? `${String(f.coverage).replace(/_/g, ' ')} ` : ''}${String(f.weather).replace(/_/g, ' ')}`); }
    for (let t = start; t < start + 7 * 864e5; t += 3600e3) {
      if (!tp.has(t)) { if (t > now) break; continue; }
      hrs.push({ t, snow: (sn.get(t) || 0) / 25.4, qpf: (q.get(t) || 0) / 25.4, level: lv.has(t) ? ft(lv.get(t)) : null,
        temp: tp.get(t) * 9 / 5 + 32, gust: gu.has(t) ? gu.get(t) / 1.609 : null, pop: pp.get(t) ?? null, code: code.get(t),
        wind: ws.has(t) ? ws.get(t) / 1.609 : null, dir: wd.get(t) ?? null, rh: rh.get(t) ?? null, dew: dp.has(t) ? dp.get(t) * 9 / 5 + 32 : null,
        sky: sk.get(t) ?? null, bSnow: bs.get(t), bQpf: bq.get(t), ice: (ic.get(t) || 0) / 25.4, vis: vis.get(t) ?? null, fog: fog.get(t) || null });
    }
    // The NWS grid cell (about 1.5 miles across) has its own average elevation, often a few hundred feet off the pass.
    // Shift its temperature to the pass with a typical stormy lapse rate (3.3°F per 1,000 ft).
    const gFt = g.elevation?.value != null ? ft(g.elevation.value) : null;
    if (gFt && elev && Math.abs(gFt - elev) >= 100 && Math.abs(gFt - elev) < 2500) {
      const dT = (gFt - elev) * 0.0033;
      hrs.forEach((h) => { if (h.temp != null) h.temp += dT; if (h.dew != null) h.dew = Math.min(h.dew + dT * 0.3, h.temp); });
      F.gridElev = gFt;
    }
    hrs.forEach((h) => {
      h.grid = true;
      // the icon's sky and fog follow the NWS numbers shown under it, not the weather model's own guess
      if (h.fog || (h.vis != null && h.vis < 0.6)) h.code = 45;
      else if (h.sky != null) h.code = h.sky >= 70 ? 3 : h.sky >= 35 ? 2 : 0;
    });
    F.hoursSrc = 'NWS forecasters (gridded forecast)';
    srcNote('NWS gridded forecast (snow, snow level, wind)', new Date(g.updateTime).getTime());
  } else if (om?.hourly?.time) {
    const h = om.hourly;
    h.time.forEach((s, i) => {
      const t = s * 1000;
      if (t < start) return;
      const w = omWet(h, i);
      hrs.push({ t, snow: w.snow, qpf: w.all, liq: w.rain, level: h.freezing_level_height[i] != null ? hFt(om, 'freezing_level_height', h.freezing_level_height[i]) - 1000 : null,
        temp: h.temperature_2m[i], gust: h.wind_gusts_10m[i], pop: h.precipitation_probability?.[i] ?? null, code: h.weather_code?.[i],
        wind: h.wind_speed_10m?.[i] ?? null, dir: h.wind_direction_10m?.[i] ?? null, rh: h.relative_humidity_2m?.[i] ?? null, dew: h.dew_point_2m?.[i] ?? null, sky: h.cloud_cover?.[i] ?? null,
        ice: [66, 67].includes(h.weather_code?.[i]) ? w.rain : 0 });
    });
    F.hoursSrc = "Open-Meteo (its best model for this area)";
  }
  for (const h of hrs) {
    h.feels = feelsLike(h.temp, h.wind, h.rh);
    const wet = h.snow > 0.02 || h.qpf > 0.01;
    const lvlOk = h.level != null && elev != null;
    const cold = h.temp != null && h.temp <= 32.5;
    h.snowAll = h.snow;
    // NWS snow is for the grid cell, which can sit above the pass. When the snow level is above the pass,
    // that snow falls as rain or wet snow at road level: count half within 300 ft of the snow level, none above that.
    if (h.grid && lvlOk && h.snow > 0 && h.level > elev && !cold) {
      const keep = h.level - elev <= 300 ? 0.5 : 0;
      h.snowHigh = h.snow * (1 - keep); h.snow *= keep;
    }
    // the model itself splits its water into rain and snow, so use that; the NWS grid doesn't, so there the snow level decides
    h.type = !wet ? 'dry'
      : h.liq != null && !cold ? (h.snow >= 0.02 ? (h.liq >= 0.01 ? 'mix' : 'snow') : h.temp != null && h.temp <= 34 ? 'mix' : 'rain')
      : cold || (lvlOk && h.level <= elev) || (!lvlOk && h.snow > 0.05) ? 'snow'
      : (lvlOk && h.level <= elev + 1000) || (h.temp != null && h.temp <= 35) || h.snow > 0.05 ? 'mix' : 'rain';
    // freezing rain or drizzle: NWS forecasters' ice accumulation in the US, the model's weather code elsewhere
    h.fzra = (h.ice || 0) >= 0.01 || ([56, 57, 66, 67].includes(h.code) && (h.qpf > 0.005 || h.pop >= 40));
    h.day = dayKey(h.t, tz);
  }
  return { all: hrs, hrs: hrs.filter((h) => h.t >= now), tz, elev };
}

async function loadHours(p, t) {
  try {
    const { all, hrs, tz, elev } = await buildHours(p);
    if (t !== token) return;
    if (!hrs.length) throw new Error('no hours');
    F.hours = hrs; F.allHours = all; F.tz = tz; F.elev = elev;
    // no fresh sensor nearby: the Weather Service's temperature for this hour, set to this elevation, beats a raw model's
    if (hrs[0].grid && hrs[0].temp != null && (hero.temp == null || hero.rank >= 9)) {
      const old = hero.rank > 9 ? hero.tempSrc : ''; hero.rank = null;
      setTemp(hrs[0].temp, old ? `NWS forecast for this hour (the nearest sensor last reported ${old.split(', ').pop()})` : 'NWS forecast for this hour', 9); drawHero();
    } setTimeout(() => { if (view === 'map3d') pass3d?.hours(); });
    drawNext();
    const blocks = [];
    for (let i = 0; i < 48; i += 6) {
      const b = hrs.slice(i, i + 6);
      if (!b.length) break;
      blocks.push({ t: b[0].t, end: b[b.length - 1].t + 3600e3, snow: snowIn(b) });
    }
    F.blocks = blocks;
    drawDays();
  } catch {
    if (t === token) for (const id of ['s-days', 's-next', 's-best']) set(id, fail('the hourly forecast'));
  }
}

// ---------- day by day (tap a day) ----------
let selDay = null, selFor = null;
const icon = (type, code, night) => type === 'snow' ? '❄️' : type === 'mix' ? '🌨️' : type === 'rain' ? '🌧️'
  : code === 45 || code === 48 ? '🌫️' : code >= 3 ? '☁️' : code === 2 ? (night ? '☁️' : '⛅') : night ? '🌙' : '☀️';
const iconWord = { '❄️': 'Snow', '🌨️': 'Rain and snow', '🌧️': 'Rain', '🌫️': 'Fog', '☁️': 'Cloudy', '⛅': 'Partly cloudy', '🌙': 'Clear', '☀️': 'Sunny' };

function dayStats(k) {
  const hs = (F.allHours || []).filter((h) => h.day === k);
  if (!hs.length) return null;
  const om = F.om?.daily, i = om ? om.time.findIndex((x) => dayKeyOM(x) === k) : -1;
  const temps = hs.map((h) => h.temp).filter((x) => x != null);
  // today: a measured reading outside the forecast range widens it (the forecast high can't be below what the sensor saw)
  if (F.obsTemp && F.hours?.[0]?.day === k) temps.push(F.obsTemp.v);
  const snow = snowShown(hs);
  const rain = hs.filter((h) => h.type !== 'snow').reduce((s, h) => s + h.qpf, 0);
  const lv = hs.map((h) => h.level).filter((x) => x != null);
  const gust = Math.max(0, ...hs.map((h) => h.gust || 0));
  const pop = Math.max(0, ...hs.map((h) => h.pop || 0));
  const day = hs.filter((h) => { const l = localHour(h.t, F.tz); return l >= 7 && l <= 18; });
  const type = snow >= 0.3 ? (hs.some((h) => h.type === 'rain' || h.type === 'mix') && snow < 2 ? 'mix' : 'snow') : rain >= 0.03 ? (snow >= 0.1 ? 'mix' : 'rain') : 'dry';
  const codes = (day.length ? day : hs).map((h) => h.code).filter((x) => x != null);
  const code = om && i >= 0 ? om.weather_code?.[i] : codes.sort((a, b) => codes.filter((x) => x === b).length - codes.filter((x) => x === a).length)[0];
  return { k, hs, hi: Math.max(...temps), lo: Math.min(...temps), snow, rain, lvLo: lv.length ? Math.min(...lv) : null, lvHi: lv.length ? Math.max(...lv) : null,
    gust, pop, type, code, sunrise: om && i >= 0 ? om.sunrise?.[i] * 1000 : null, sunset: om && i >= 0 ? om.sunset?.[i] * 1000 : null };
}
const dayKeyOM = (x) => (typeof x === 'number' ? dayKey(x * 1000 + 6 * 3600e3, F.tz) : x); // unixtime = local midnight

// ---------- the facts about a day: worked out once, here ----------
// Every card that shows a day (the day row, the day's detail, the rating card, best snow days, the model table, Ask Claude) reads
// this list, so a day has one high and low, one snow total, one road number, and one sentence that goes with that number.
// scripts/rules.mjs holds back an update in which a card works one of these out by itself.
const snowIn = (hs) => hs.reduce((a, h) => a + (h.snow || 0), 0); // inches over any run of hours, not rounded
function theDays() {
  if (!F.allHours?.length) return [];
  const sig = [F.allHours, F.obsTemp, F.om, F.snotel], c = F.dayList;
  if (c && c.sig.every((x, i) => x === sig[i])) return c.v;
  const v = [...new Set(F.allHours.map((h) => h.day))].slice(0, 7).map(dayStats).filter(Boolean);
  v.forEach((d, i) => { const a = v[i - 1], b = v[i - 2]; d.i = i; d.prevWet = a ? a.snow >= 0.3 || a.rain >= 0.1 : nearSnow()?.d24 > 0; d.prevSnow = (a?.snow || 0) + (b?.snow || 0); });
  F.dayList = { sig, v };
  return v;
}
// a day's road: { s: the 0 to 10 number, why, text: what to expect, g: color group }. Today it is the rating at the top of the page.
function dayRoad(d) {
  const today = d.i === 0, e = today && !F.road ? estToday() : dayScore(d), sc = today && F.score ? F.score : e;
  const shut = today && (F.road?.g === 4 || F.closureNearby || sc.s === 10);
  const text = shut ? 'Closed until the crews say otherwise.' : today && sc.est && sc.text ? sc.text : today && F.road ? restToday(F.road, e) : e.text;
  return { ...sc, text, g: shut ? 4 : (sc.est ? sc.base ?? sc.s : e.s) >= 6 ? 3 : (sc.est ? sc.base ?? sc.s : e.s) >= 2 ? 2 : 1 };
}
// "mostly dry" can't follow a report of snow on the road: with little new snow, what is there now stays
const restToday = (road, e) => (e.s >= 3 ? e.text
  : /rain/.test(crewSky()?.w || '') && tempNow() != null && tempNow() <= 32 ? 'Crews report rain with the air at or below freezing, so the road can ice over. Watch for black ice.'
  : bareIce() ? `Little or no new snow. The latest report is clear, but crews reported ${iceWas(bareIce())}, and it can come back as it gets colder. Watch for black ice.`
  : /wet/i.test(road.pave || '') && !/snow|ice|icy|slush|frost/i.test(road.pave) && (F.hours || []).slice(0, 12).some((h) => h.temp != null && h.temp <= 32) ? 'Little or no new rain or snow, but the road is wet now and can freeze as it gets colder. Watch for black ice.'
  : road.g >= 3 || (F.score && !F.score.est && roadBase() >= 3) || /snow|ice|icy|slush|frost/i.test(road.pave || '') ? 'Little or no new snow, so expect much the same road as reported until crews clear it, and ice where anything melts and refreezes.' : e.text);

// the NWS block an hour belongs to: its total snow, how heavy (0-1 for the bar), and whether this is the first hour shown in it
function snowBlock(h, hs, i) {
  if (!h.bSnow) return { v: h.snow || 0, a: (h.snow || 0) < 0.05 ? 0 : (0.3 + 0.7 * Math.min(1, h.snow / 0.3)).toFixed(2), first: true };
  // only the block's hours that are in this row, so the numbers under the row add up to the day's total
  const [t0, n] = h.bSnow;
  const v = snowIn(hs.filter((x) => x.t >= t0 && x.t < t0 + n * 3600e3)); // snow-sum
  const prev = hs[i - 1];
  return { v, a: v < 0.05 ? 0 : (0.3 + 0.7 * Math.min(1, v / n / 0.3)).toFixed(2), first: !prev || !prev.bSnow || prev.bSnow[0] !== t0 };
}
// air quality for a day (Open-Meteo air quality, US AQI): only when it's worse than Moderate
const AQ_WORDS = [[300, 'Hazardous', '#a0153e'], [200, 'Very unhealthy', '#8f3f97'], [150, 'Unhealthy', '#e5484d'], [100, 'Unhealthy for sensitive groups', '#e8700a']];
function airDay(k) {
  const a = F.aq; if (!a?.hourly?.time) return null;
  const tz = F.tz; let best = null;
  a.hourly.time.forEach((s, i) => { const t = s * 1000, v = a.hourly.us_aqi?.[i]; if (v == null || dayKey(t, tz) !== k) return; if (!best || v > best.v) best = { v: Math.round(v), t }; });
  if (!best || best.v <= 100) return null;
  const w = AQ_WORDS.find(([lim]) => best.v > lim);
  return { v: best.v, word: w[1], col: w[2], at: fmtIn(best.t, tz, { hour: 'numeric' }) };
}
async function loadAir(p, t) {
  try {
    const a = await cached(`aq${p.lat.toFixed(2)},${p.lon.toFixed(2)}`, 60 * 60e3, () => omGet(p, 'air'));
    if (t !== token) return;
    F.aq = a;
    if (Object.values(a.hourly?.us_aqi || {}).some((v) => v > 100)) { srcNote('Open-Meteo air quality (CAMS)', a.madeAt || Date.now()); if (F.allHours && typeof drawDay === 'function' && document.getElementById('s-days')) drawDay(selDay); }
  } catch { if (t === token) miss('air', 'the air quality forecast', 'https://www.airnow.gov/', true); }
}
// a day's snow as the hourly row shows it (each block's part, rounded the same way), so tile, total and row agree
const snowShown = (hs) => (!hs.some((h) => h.bSnow) ? snowIn(hs) : hs.reduce((a, h, i) => { const b = snowBlock(h, hs, i); return a + (b.first && b.v >= 0.05 ? inch(b.v) : 0); }, 0));
// one day's tile, the same on Today and in the Snow report's best snow days
function dayTile(d, i, fresh) {
  const r = (x) => Math.round(x), sc = dayRoad(d).s;
  return `
      <span class="dn">${esc(i === 0 ? 'Today' : fmtDay(d.k))}</span><span class="dd">${esc(new Date(d.k + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric' }))}</span>
      <span class="di" aria-label="${esc(iconWord[icon(d.type, d.code)])}">${icon(d.type, d.code)}</span>
      <span class="dt"><b>${r(d.hi)}°</b> ${r(d.lo)}°</span>
      <span class="ds">${d.snow >= 0.1 ? `${inch(d.snow)}″ snow` : d.rain >= 0.03 ? `${Math.round(d.rain * 100) / 100}″ rain` : '&nbsp;'}</span>${fresh == null ? '' : `
      <span class="df">${fresh || '&nbsp;'}</span>`}
      <span class="dr" style="--sc:${SCORE_COL[sc]}">Road ${sc}</span>
    `;
}
function drawDays() {
  if (!F.allHours?.length) return;
  const days = theDays(), keys = days.map((d) => d.k);
  if (selFor !== current.id || !keys.includes(selDay)) { selDay = keys[0]; selFor = current.id; }
  set('s-days', `<div class="days" role="tablist" aria-label="Pick a day">${days.map((d, i) => `<button type="button" role="tab" class="day" data-day="${d.k}" aria-selected="${d.k === selDay}">${dayTile(d, i)}</button>`).join('')}</div><div id="daydetail"></div>`);
  drawDay(selDay);
  drawBest();
}

// ---------- snow conditions: powder, heavy, slushy, icy, hour by hour ----------
// No ski area here publishes this, so it is worked out: the last 5 days (model weather at this height, with the measured new snow) and then
// the same forecast hours as the rest of the page are stepped through one at a time, keeping track of the new snow, how dry it is, and
// whether the surface has thawed or been rained on and frozen again.
// Wet-bulb temperature, °F: what a falling flake or a snow surface feels once evaporation has cooled it; it decides snow or rain better than air temperature
function wetBulb(T, dew, elevFt) {
  if (T == null || dew == null) return null;
  const es = (c) => 6.112 * Math.exp(17.67 * c / (c + 243.5)), t = (T - 32) / 1.8, d = Math.min((dew - 32) / 1.8, t), P = 1013.25 * (1 - 2.25577e-5 * (elevFt || 0) / 3.28084) ** 5.25588;
  let lo = d, hi = t; for (let i = 0; i < 30; i++) { const w = (lo + hi) / 2; if (es(w) - 0.000665 * P * (t - w) > es(d)) hi = w; else lo = w; }
  return (lo + hi) / 2 * 1.8 + 32;
}
const COND = { // short word, the words in full, stars (5 is best), color
  deep: ['Powder', 'Deep, light powder', 5, '#1d6fd1'], powder: ['Powder', 'Light powder', 4, '#1d6fd1'], fresh: ['Fresh', 'Fresh snow', 4, '#3f7fb8'],
  soft: ['Soft', 'A little new snow on top', 3, '#4d7f97'], windy: ['Windblown', 'New snow, packed and moved by wind', 3, '#6f7480'], packed: ['Packed', 'Packed snow', 3, '#5f7d72'], firm: ['Firm', 'Old, firm snow', 2, '#70767a'],
  heavy: ['Heavy', 'Heavy, wet new snow', 2, '#a8680c'], damp: ['Damp', 'Soft, damp snow', 2, '#9a6f1e'], slush: ['Slushy', 'Slushy snow', 1, '#a5561b'], rain: ['Rainy', 'Rain-soaked snow', 1, '#a5561b'], mixed: ['Wet', 'Wet, with rain and snow mixed', 1, '#a8680c'],
  crust: ['Crusty', 'Thin new snow over ice', 2, '#8a5aa8'], icy: ['Icy', 'Hard, icy snow', 1, '#a1306a'] };
const condStars = (s) => `<span class="cstars" role="img" aria-label="${s} out of 5 stars">${'★'.repeat(s)}<i>${'★'.repeat(5 - s)}</i></span>`;
const condChip = (k) => `<span class="cchip" style="--q:${COND[k][3]}">${COND[k][0]}</span>`;
function snowCond(up = 0) { // up: feet above this spot
  if (!F.hours?.length || !F.pastAll?.length) return null;
  const H = 3600e3, t0 = hourNow(), dT = -up * 0.0033, sk = F.skiHere, skOk = sk && Date.now() - (sk.at || sk.seen || 0) < 30 * H;
  const past = F.pastAll.filter((h) => h.t < F.hours[0].t).map((h) => ({ ...h }));
  // new snow that was measured (the sensor nearby, the ski area's stake) corrects the model's past; a sensor reads low as snow settles
  const sn = F.snotel && !F.snotel.far && !F.snotel.depthBad ? F.snotel : null;
  const fix = (a, b, seen) => { const hs = past.filter((h) => h.t >= t0 - b * H && h.t < t0 - a * H), m = snowIn(hs), v = seen.filter((x) => x != null && x >= 0); if (!hs.length || !v.length) return;
    const want = Math.max(...v, 0.5 * m); if (m >= 0.2) hs.forEach((h) => { h.snow *= want / m; }); else if (want >= 0.5) { const c = hs.filter((h) => h.temp <= 33), l = c.length ? c : hs; l.forEach((h) => { h.snow += (want - m) / l.length; }); } };
  fix(0, 24, [sn?.d24, skOk ? sk.new24 : null]); fix(24, 72, [sn?.d72 != null && sn.d24 != null ? sn.d72 - sn.d24 : null, skOk && sk.new72 != null && sk.new24 != null ? sk.new72 - sk.new24 : null]);
  const hs = [...past, ...F.hours.map((h) => ({ t: h.t, temp: hrTemp(h), dew: h.dew, qpf: h.qpf || 0, rain: h.type === 'rain' ? h.qpf || 0 : h.type === 'mix' ? (h.qpf || 0) / 2 : 0, mix: h.type === 'mix', level: h.level, snow: h.snow || 0, snowAll: h.snowAll, wind: h.wind, gust: h.gust, h }))];
  const elev = (F.elev || 0) + up, out = new Map(), depth = [sn?.depth, skOk ? sk.base : null].filter((x) => x != null);
  let bare = depth.length ? Math.max(...depth) < 3 : !(hs.find((h) => h.t >= t0 - H)?.ground > 0), wet = 0, peak = 0, ice = false, since = 0, thawAt = null, thawBy = '', added = 0;
  hs.forEach((x, i) => {
    let { temp: T, dew, snow, rain } = x; if (T == null) return;
    if (up) { T += dT; if (dew != null) dew = Math.min(dew + dT * 0.8, T); if (rain > 0) { if (x.level != null ? x.level <= elev : T <= 32.5) { T = Math.min(T, 32.5); snow += rain * snowRatio(T); rain = 0; } else T = Math.max(T, 33); } }
    const tw = wetBulb(T, dew, elev) ?? T, melting = T >= 33.5 && tw > 32;
    // water at the surface, 0 to 1: rain and thaw add to it, cold freezes it
    if (rain >= 0.01 && T > 31) wet += rain * 8;
    if (melting) wet += (tw - 32) * 0.06; else if (tw < 32) wet -= (32 - tw) * 0.05;
    wet = Math.max(0, Math.min(1, wet));
    if (wet >= 0.3) { peak = 1; since = 0; thawAt = x.t; thawBy = rain >= 0.01 ? 'rain' : melting ? 'thaw' : thawBy || 'thaw'; ice = false; } else { if (peak && wet < 0.15 && T <= 32) ice = true; since += snow; }
    if (x.t >= t0) added += snow; if (added >= 2) bare = false;
    x.s = snow; x.w = snow > 0 ? snow / Math.max(3, Math.min(25, !up && x.h && x.qpf > 0.005 && x.h.type === 'snow' ? (x.snowAll ?? snow) / x.qpf : snowRatio(T))) : 0;
    if (x.t < t0) return;
    const win = (n) => hs.slice(Math.max(0, i - n + 1), i + 1), sum = (a, f) => a.reduce((s, h) => s + (h[f] || 0), 0), d1 = sum(win(24), 's'), d2 = sum(win(48), 's'), d4 = sum(win(96), 's'), w2 = sum(win(48), 'w'), ratio = w2 > 0.01 ? d2 / w2 : null, f = d1 + 0.5 * (d2 - d1);
    const blow = win(12).some((h) => h.wind >= 20 || h.gust >= 35);
    let k;
    if (bare) k = null;
    else if (rain >= 0.01 && T > 31.5) k = x.mix ? 'mixed' : 'rain';
    else if (wet >= 0.3) k = d1 >= 2 ? 'heavy' : T >= 38 || wet >= 0.9 ? 'slush' : 'damp';
    else if (ice && since < 3 && melting && T >= 35) k = 'damp'; // an icy surface softens well above freezing
    else if (ice && since < 1) k = 'icy';
    else if (ice && since < 3) k = 'crust';
    else if (d1 >= 2 && ratio < 8) k = 'heavy';
    else if (f >= 1.5 && blow) k = 'windy';
    else if (d1 >= 3 && ratio >= 11 && !(ice && since < 6)) k = d1 >= 6 ? 'deep' : 'powder';
    else if (f >= 2.5) k = 'fresh';
    else if (f >= 0.8) k = 'soft';
    else k = d4 >= 1 ? 'packed' : 'firm';
    out.set(x.t, { t: x.t, day: x.h?.day ?? dayKey(x.t, F.tz), lh: localHour(x.t, F.tz), k, T, tw, d1, d2, d4, ratio, since, ice, wet, thawAt, thawBy, blow, wind: x.wind, gust: x.gust, rain, snow });
  });
  return out;
}
// a ski day, 9 AM to 4 PM: the condition most of its hours have, and the morning and afternoon when they differ
function dayCond(k, map) {
  const c = [...(map || new Map()).values()].filter((x) => x.k && x.day === k && x.lh >= 9 && x.lh < 16);
  const most = (a) => { const n = {}; a.forEach((x) => { n[x.k] = (n[x.k] || 0) + 1; }); return Object.keys(n).sort((p, q) => n[q] - n[p])[0] || null; };
  return c.length ? { k: most(c), am: most(c.filter((x) => x.lh < 12)), pm: most(c.filter((x) => x.lh >= 12)), hs: c } : null;
}
let condSel = null, condFor = null, condHr = null, condPick = 0; // condPick: 0 the card picks, 1 you picked the day, 2 you picked the hour
function condWhy(x) {
  const at = (t) => `${esc(fmtIn(t, F.tz, { weekday: 'short', hour: 'numeric' }))}`, fell = x.d1 >= 0.1 ? `${inch(x.d1)} in of new snow in 24 hours` : 'no new snow in 24 hours', dry = x.ratio == null ? '' : x.ratio >= 13 ? 'light and dry' : x.ratio >= 11 ? 'fairly dry' : x.ratio >= 9 ? 'a little dense' : x.ratio >= 7.5 ? 'dense' : 'heavy and wet', T = `${Math.round(x.T)}°F`;
  const thaw = x.thawBy === 'rain' ? 'rain soaked it' : 'it thawed';
  return { rain: `Rain is falling on the snow at ${T}.`, mixed: `Rain and snow are mixed at ${T}, so the surface is getting wet.`, slush: `It is ${T} and the surface is melting.`, damp: `It is ${T}, and the surface has started to melt.`, heavy: x.wet >= 0.3 && x.T > 32 ? `There is ${fell}, but it is ${T} and getting wet.` : `There is ${fell}, and it fell warm or got damp, so it is heavy.`,
    icy: `Until ${at(x.thawAt)} ${thaw}, then it froze. ${x.since >= 0.1 ? `Only ${inch(x.since)} in has` : 'Nothing has'} fallen on top since.`, crust: `Until ${at(x.thawAt)} ${thaw}, then it froze. ${inch(x.since)} in of new snow lies on top, so edges can reach the ice.`,
    windy: `There is ${inch(x.d2)} in of new snow in 2 days, but wind up to ${Math.round(Math.max(x.gust || 0, x.wind || 0))} mph ${x.gust >= 35 || x.wind >= 20 ? 'is moving it' : 'now, and more in the hours before, has moved it'}: expect scoured spots and stiff drifts.`, deep: `There is ${fell}, ${dry}.`, powder: `There is ${fell}, ${dry}.`,
    fresh: x.d1 >= 2.5 ? `There is ${fell}, ${dry}.` : `${inch(x.d2)} in fell in the last 2 days, ${dry}.`, soft: `${inch(x.d2)} in fell in the last 2 days on top of packed snow.`, packed: `${inch(x.d4)} in fell in the last 4 days, with ${x.d1 >= 0.1 ? `${inch(x.d1)} in` : 'nothing new'} in the last 24 hours.`, firm: 'Under an inch has fallen in 4 days.' }[x.k];
}
function drawCond() {
  const box = document.getElementById('s-cond'), week = theDays(), map = F.cond; if (!box) return;
  const days = (week || []).map((d, i) => ({ d, i, c: dayCond(d.k, map), hs: [...(map || new Map()).values()].filter((x) => (i === 0 ? x.t < hourNow() + 24 * 3600e3 : x.day === d.k)) }));
  const any = days.some((x) => x.hs.some((h) => h.k)); box.hidden = !any; if (!any) return; // no snow on the ground here
  if (condFor !== current.id || !days.some((x) => x.d.k === condSel)) { condFor = current.id; condPick = 0; }
  if (!condPick) condSel = (days.find((x) => x.c) || days[0]).d.k; // picked anew each time, so a source that answers late still counts
  const X = days.find((x) => x.d.k === condSel), c = X.c, hs = X.hs, nm = X.i === 0 ? 'Today' : new Date(`${X.d.k}T12:00`).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
  if (condPick < 2 || !hs.some((h) => h.t === condHr)) condHr = (c?.hs.find((h) => h.k === c.k) || hs.find((h) => h.k) || hs[0])?.t;
  const x = hs.find((h) => h.t === condHr), dir = (h) => (h.lh ?? localHour(h.t, F.tz));
  const split = c?.am && c?.pm && c.am !== c.pm, res = SUMMITS.find(([re]) => re.test(current.name || '')), up = res && F.elev && res[3] - F.elev >= 800 ? res[3] - F.elev : 0, top = up ? dayCond(X.d.k, F.condTop) : null;
  const ratio = (c?.hs.find((h) => h.k === c.k) || x)?.ratio, fresh = (c?.hs.find((h) => h.k === c.k) || x)?.d2, soaked = c && /rain|mixed|slush|damp|heavy/.test(c.k), pos = soaked ? Math.min(0.28, Math.max(0.04, ((ratio || 5) - 3) / 20)) : Math.max(0.05, Math.min(0.96, ((ratio || 8) - 4) / 12));
  const row = (k, v) => (v == null || v === '' ? '' : `<div><span class="k">${k}</span><b>${v}</b></div>`);
  set('s-cond', `<div class="cpills" role="group" aria-label="Pick a day">${days.map((y) => `<button type="button" data-cday="${y.d.k}" aria-pressed="${y.d.k === condSel}">${esc(y.i === 0 ? 'Today' : fmtDay(y.d.k))}</button>`).join('')}</div>
    ${c ? `<p class="chead">${condChip(c.k)} <b>${COND[c.k][1]}</b> ${condStars(COND[c.k][2])}<span class="small muted">${esc(nm)}, 9 AM to 4 PM</span></p>${split ? `<p><b>Morning:</b> ${COND[c.am][1].toLowerCase()}. <b>Afternoon:</b> ${COND[c.pm][1].toLowerCase()}.</p>` : ''}
      ${fresh >= 0.5 || soaked ? `<div class="cwet" role="img" aria-label="${soaked ? 'Wet' : ratio >= 11 ? 'Toward powdery' : 'In between wet and powdery'}"><span>Wet</span><div><i style="left:${Math.round(pos * 100)}%"></i></div><span>Powdery</span></div>` : ''}
      ${top && top.k && X.i < 4 ? `<p><b>At the top</b> (${res[3].toLocaleString()} ft, about ${Math.round(up * 0.0033)}°F colder): ${top.k === c.k ? 'much the same' : /deep|powder|fresh|windy/.test(top.k) ? 'more new snow, and drier' : COND[top.k][1].toLowerCase()}. Wind up there isn't counted.</p>` : ''}` : `<p class="muted">${X.i === 0 ? 'The ski day is over. The hours ahead:' : 'No rating for this day.'}</p>`}
    <div class="scroll"><div class="shours" role="group" aria-label="Pick an hour">${hs.map((h) => `<button type="button" class="shr" data-chour="${h.t}" aria-pressed="${h.t === condHr}"><span class="ht">${esc(h.t === hourNow() ? 'Now' : hourOnly(h.t, F.tz))}</span><b>${Math.round(h.T)}°</b><span class="sbit">${h.snow >= 0.05 ? `+${inch(h.snow)}″` : h.rain >= 0.01 ? 'rain' : '&nbsp;'}</span>${h.k ? condChip(h.k) : ''}</button>`).join('')}</div></div>
    ${x ? `<div class="hrd cdet">${x.k ? `<p class="chead">${condChip(x.k)} <b>${COND[x.k][1]}</b> ${condStars(COND[x.k][2])}<span class="small muted">${esc(fmtIn(x.t, F.tz, { weekday: 'short', hour: 'numeric' }))}</span></p><p>${condWhy(x)}</p>` : ''}
      <div class="dstats">${row('New snow, last 24 h', x.d1 >= 0.05 ? `${inch(x.d1)} in` : 'None')}${row('Water in the new snow', x.d2 >= 0.5 && x.ratio ? `${Math.round(100 / x.ratio)}%<span class="per">${x.ratio >= 13 ? 'light and dry' : x.ratio >= 11 ? 'fairly dry' : x.ratio >= 9 ? 'a little dense' : x.ratio >= 7.5 ? 'dense' : 'heavy and wet'}</span>` : null)}
      ${row('Temperature', `${Math.round(x.T)}°F`)}${row('Wet-bulb', `${Math.round(x.tw)}°F`)}${row('Gusts', x.gust != null ? `${Math.round(x.gust)} mph` : null)}</div></div>` : ''}
    ${X.i >= 3 ? '<p class="small">This far out, the amount and the temperature can still change, so take it as a hint.</p>' : ''}
    <p class="small muted">An estimate, not a report: the ski areas here don't publish how the snow skis. 5 stars is best (the road rating runs the other way: 10 is closed). It steps through the last 5 days of weather and the forecast at ${F.elev ? `${Math.round(F.elev).toLocaleString()} ft` : 'this spot'}: new snow, how much water is in it (about 7% is average Utah powder, 14% is heavy and wet), thaw or rain that froze again, and wind. Measured new snow from the sensor nearby or the ski area corrects the past days. It describes ungroomed snow: a groomed run is usually better than "icy" or "crusty" sounds, and sun can soften slopes that shade keeps hard. It says nothing about avalanche danger.</p>`);
}
document.addEventListener('click', (e) => {
  const d = e.target.closest('[data-cday]'), h = e.target.closest('[data-chour]'); if (!d && !h) return;
  const x = document.querySelector('#s-cond .shours')?.parentElement.scrollLeft || 0;
  if (d) { condSel = d.dataset.cday; condPick = 1; } else { condHr = +h.dataset.chour; condPick = 2; }
  drawCond(); const s = document.querySelector('#s-cond .shours')?.parentElement; if (h && s) s.scrollLeft = x;
  document.querySelector(d ? `#s-cond [data-cday="${condSel}"]` : `#s-cond [data-chour="${condHr}"]`)?.focus({ preventScroll: true });
});

// ---------- snow report: the best snow days of the week ----------
// Built from the same hours as the day-by-day tiles. The best day to be out is often not the day the most snow falls: what counts is
// what fell since the lifts closed (4 PM) by 9 AM, plus some of what falls during the day, less for wind, rain, wet snow and a bad road.
function bestDays() {
  const all = F.allHours, week = theDays(); if (!all?.length || !week?.length) return [];
  const H = 3600e3, sum = (a, f) => a.reduce((s, h) => s + (f(h) || 0), 0);
  return week.map((d, i) => {
    const at = (hr) => d.hs.find((h) => localHour(h.t, F.tz) === hr)?.t, close = at(16) ?? (at(9) != null ? at(9) + 7 * H : null), nine = at(9) ?? (close != null ? close - 7 * H : null);
    if (close == null || (i === 0 && Date.now() > close - 3 * H)) return null; // today is over by early afternoon
    const from = close - 24 * H, hs = all.filter((h) => h.t >= from && h.t < close), night = hs.filter((h) => h.t < nine), day = hs.filter((h) => h.t >= nine);
    let fresh = sum(night, (h) => h.snow), seen = false;
    if (i === 0) { const sk = F.skiHere, m = Math.max(F.snotel && !F.snotel.far && !F.snotel.depthBad ? F.snotel.d24 || 0 : 0, sk && Date.now() - (sk.at || sk.seen || 0) < 30 * H ? sk.new24 || 0 : 0); if (m > fresh) { fresh = m; seen = true; } } // already on the ground this morning
    const more = sum(day, (h) => h.snow), snowy = hs.filter((h) => h.type === 'snow' && h.qpf > 0), wat = sum(snowy, (h) => h.qpf), ratio = wat > 0.05 ? sum(snowy, (h) => h.snowAll ?? h.snow) / wat : null;
    const rain = sum(hs.filter((h) => h.type === 'rain' || h.type === 'mix'), (h) => h.qpf), gust = Math.max(0, ...day.map((h) => h.gust || 0)), skies = day.map((h) => h.sky).filter((x) => x != null);
    const sky = skies.length ? skies.reduce((a, b) => a + b, 0) / skies.length : null, temps = day.map((h) => h.temp).filter((x) => x != null), hi = temps.length ? Math.max(...temps) : null;
    const q = dayCond(d.k, F.cond), road = dayRoad(d).s, wet = rain >= 0.05 ? 'rain' : q ? (/heavy|slush|damp|rain|mixed/.test(q.k) ? 'heavy' : '') : ratio != null && ratio < 9 ? 'heavy' : '', ride = fresh + 0.5 * more;
    const score = (Math.min(fresh, 14) + 0.4 * Math.min(more, 8)) * (gust >= 55 ? 0.5 : gust >= 40 ? 0.8 : 1) * (q ? q.hs.reduce((a, x) => a + [0, 0.4, 0.7, 0.9, 1, 1.1][COND[x.k][2]], 0) / q.hs.length : wet === 'rain' ? 0.5 : wet ? 0.8 : 1) * (road >= 8 ? 0.7 : 1) * (1 - 0.04 * i);
    return { k: d.k, i, q, fresh, more, seen, ride, ratio, wet, gust, sky, hi, road, score, from, close, late: hs.length && hs[0].t > from + H && !seen, total: fresh + more, past9: i === 0 && nine != null && Date.now() > nine };
  }).filter(Boolean);
}
// share of the ensemble's runs with at least `min` inches between two times (each stamp covers the hour before it)
function runsWith(min, a, b) {
  const e = F.ensRuns; if (!e?.runs.length) return null;
  let p = 0, tot = 0; for (const r of e.runs) { let s = 0; e.time.forEach((tm, j) => { const t = tm * 1000 - 3600e3; if (t >= a && t < b) s += r.hr[j]; }); tot += r.wt; if (s >= min) p += r.wt; }
  return p / tot;
}
let bestSel = null, bestFor = null; // a day tapped in the best-days row
function drawBest() {
  const week = theDays(); if (!week?.length || !current) return;
  if (bestFor !== current.id || !week.some((d) => d.k === bestSel)) { bestSel = null; bestFor = current.id; }
  F.cond = snowCond(); { const r = SUMMITS.find(([re]) => re.test(current.name || '')), up = r && F.elev ? r[3] - F.elev : 0; F.condTop = up >= 800 ? snowCond(up) : null; } drawCond();
  const days = bestDays(), nm = (k, o = { weekday: 'short', month: 'short', day: 'numeric' }) => (k === week[0].k ? 'Today' : new Date(`${k}T12:00`).toLocaleDateString([], o)), dy = (k) => esc(nm(k, { weekday: 'long' })).replace('Today', 'today');
  const top = [...week].sort((a, b) => b.snow - a.snow)[0], most = top.snow;
  const rank = days.filter((d) => d.ride >= 0.5).sort((a, b) => b.score - a.score), best = rank[0], good = (d) => [d.q?.k, d.q?.am, d.q?.pm].some((k) => /deep|powder/.test(k)) || (d.ride >= 3 && !/rain|mixed|slush|icy/.test(d.q?.k)), real = best && rank.some(good), pow = real ? rank.filter(good) : rank, b = pow[0], min = real ? 3 : 1;
  // every day with fresh snow, best first: the real powder days, then the rest
  const order = b ? [...pow, ...days.filter((d) => !pow.includes(d) && d.total >= 0.1).sort((x, y) => y.score - x.score)] : [], nth = (n) => (n === 1 ? 'Best' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
  // the spot can sit far below the lifts (Government Camp and Timberline)
  const resort = SUMMITS.find(([re]) => re.test(current.name || '')), up = resort && F.elev && resort[3] - F.elev > 1500 ? `These amounts are for ${Math.round(F.elev).toLocaleString()} ft. More usually falls higher up at ${esc(resort[1].replace(/ \(.*/, ''))}: see Snow coming.` : '';
  const amt = (d) => [d.fresh >= 0.1 ? `<b>${inch(d.fresh)} in</b> ${d.seen ? 'new in the last 24 hours (measured)' : d.past9 ? 'forecast to have fallen by 9 AM' : `${d.late ? 'more ' : 'fresh '}by 9 AM`}` : '', d.more >= 0.1 ? `<b>${inch(d.more)} in</b>${d.fresh >= 0.1 ? ' more' : ''} from 9 AM to 4 PM` : ''].filter(Boolean).join(', ');
  const odds = (d) => { const p = d.i === 0 ? null : runsWith(min, d.from, d.close); return p == null ? '' : `${p >= 0.75 ? 'Likely' : p >= 0.4 ? 'Fair chance' : 'Uncertain'}: ${p > 0.99 ? 'nearly all' : p < 0.01 ? 'almost no' : `${Math.round(p * 100)}% of`} model runs have ${min} in or more by 4 PM.`; };
  const bad = (d) => [d.gust >= 40 ? `gusts reach ${Math.round(d.gust)} mph${d.gust >= 55 ? ' and lifts may stop' : ''}` : '', d.wet === 'rain' ? 'some rain is mixed in' : d.wet ? 'the snow is heavy and wet' : '', d.q?.k === 'icy' || d.q?.k === 'crust' ? 'there is ice under it' : '', d.road >= 8 ? `the road is rated about ${d.road}/10 and may close` : ''].filter(Boolean);
  const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '');
  const tile = (d, i) => { const x = days.find((e) => e.k === d.k); return `<button type="button" class="day${b && d.k === b.k ? ' isbest' : ''}" data-bday="${d.k}" aria-pressed="${d.k === bestSel}">${order.some((e) => e.k === d.k) ? `<span class="btag">${nth(order.findIndex((e) => e.k === d.k) + 1)}</span>` : ''}${dayTile(d, i, x && x.fresh >= 0.1 ? `${inch(x.fresh)}″ ${x.seen ? 'new, last 24 h' : 'fresh by 9 AM'}` : '')}${((q) => (q ? condChip(q) : ''))(dayCond(d.k, F.cond)?.k)}</button>`; };
  let say, ranks = '';
  if (!b) {
    say = `<p class="pwin"><b>${most >= 0.5 ? 'No good snow day' : 'Little or no snow'}</b> in the next week.</p>${most >= 0.5 ? `<p class="small">The most falls ${top.k === week[0].k ? 'today' : `on ${dy(top.k)}`} (${inch(most)} in)${top.k === week[week.length - 1].k ? ', too late for that day, so the next morning may be better' : ', and too little of it is down in time to ski'}.</p>` : ''}`;
  } else {
    const why = [], up1 = (t) => t.replace(/^./, (c) => c.toUpperCase());
    // days with more to ski, and what is wrong with them
    const more = rank.filter((d) => d !== b && d.ride > b.ride + 0.3).sort((x, y) => y.ride - x.ride).slice(0, 2);
    const plus = b.more >= 0.1 ? `, plus ${inch(b.more)} in more by 4 PM` : '';
    if (b.seen) why.push(`<b>${inch(b.fresh)} in</b> of new snow was measured here in the last 24 hours, so it is already on the ground${plus}.`);
    else if (b.fresh < 0.1) why.push(`It has the most snow to ski, but it falls during the day: <b>${inch(b.more)} in</b> from 9 AM to 4 PM.`);
    else why.push(`${more.length ? (b.fresh >= 3 ? 'It has plenty of fresh snow' : 'Its new snow should be in better shape') : days.every((d) => d === b || d.fresh <= b.fresh) ? 'It has the most fresh snow when the lifts open' : 'It has the most snow to ski over the whole day'}: <b>${inch(b.fresh)} in by 9 AM</b>${plus}.`);
    for (const d of more) { const w = bad(d); why.push(`${up1(dy(d.k))} has more (${inch(d.total)} in by 4 PM), but ${w.length ? list(w) : d.i > b.i ? 'it is further out, so less certain' : 'conditions are not as good'}.`); }
    if (most >= 0.5 && top.k === b.k) why.push(`It is also the day the most snow falls (${inch(most)} in, midnight to midnight).`);
    else if (most >= 0.5 && !more.some((d) => d.k === top.k)) {
      const all = snowIn(top.hs), eve = snowIn(top.hs.filter((h) => localHour(h.t, F.tz) >= 16)), next = week[week.findIndex((d) => d.k === top.k) + 1]?.k === b.k, tx = days.find((d) => d.k === top.k), tw = tx ? bad(tx) : [];
      why.push(`The most snow falls ${top.k === week[0].k ? 'today' : `on ${dy(top.k)}`} (${inch(most)} in)${next && eve >= 0.35 * all ? `, but much of it comes after the lifts close at 4 PM, so it is fresh for ${dy(b.k)} morning` : tw.length ? `, but ${list(tw)}` : tx && tx.fresh < b.fresh - 0.3 ? `, but only ${inch(tx.fresh)} in of fresh snow is down by 9 AM` : ''}.`);
    }
    if (b.q?.k) why.push(`Snow on the slopes: ${b.q.am && b.q.pm && b.q.am !== b.q.pm ? `${COND[b.q.am][1].toLowerCase()} in the morning, ${COND[b.q.pm][1].toLowerCase()} in the afternoon` : COND[b.q.k][1].toLowerCase()} (estimate).`);
    const w = bad(b);
    if (w.length) why.push(`Watch out: ${list(w)}.`);
    if (b.hi != null && b.wet !== 'rain' && b.hi >= 33) why.push(`The high is ${Math.round(b.hi)}°F, so go early: the snow can turn heavy by afternoon.`);
    else if (b.hi != null && b.hi <= 28 && !b.wet) why.push(`It stays cold (high ${Math.round(b.hi)}°F), so the snow should stay light.`);
    const o = odds(b); if (o) why.push(o);
    const none = week.filter((d) => !order.some((e) => e.k === d.k));
    if (order.length > 1) ranks = `<h3 class="bh">Best to worst</h3><ol class="brank">${order.map((d, i) => { const w = bad(d), up2 = order.slice(0, i).some((e) => d.ride > e.ride + 0.3);
      return `<li><b>${esc(nm(d.k))}:</b> ${amt(d).replace(/<\/?b>/g, '')}${w.length ? `, but ${list(w)}` : up2 ? ', but it is further out and less certain' : ''}.</li>`; }).join('')}</ol>${none.length ? `<p class="small">Not ranked: ${none.map((d) => `${esc(nm(d.k, { weekday: 'short' }))} (${days.some((e) => e.k === d.k) ? (d.snow >= 0.1 ? 'its snow falls after the lifts close' : 'no new snow') : 'too late in the day'})`).join(', ')}.</p>` : ''}`;
    say = `<p class="pwin"><b>Best ${real ? 'powder' : 'snow'} day: ${esc(nm(b.k))}</b>${real ? '' : (/deep|powder/.test(dayCond(week[0].k, F.cond)?.k) ? ', but no real powder day is coming after today' : ', but it\'s a light week with no real powder day')}</p><ul class="bwhy">${why.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  }
  const x = bestSel && days.find((d) => d.k === bestSel);
  const pick = !bestSel ? '' : `<p class="bpick"><b>${esc(nm(bestSel))}:</b> ${!x ? 'too late in the day to count.' : x.total < 0.1 ? (week[x.i].snow >= 0.1 ? 'its snow falls after the lifts close at 4 PM, so it counts for the next day.' : 'no snow.') : `${amt(x)}.`}${x ? ` High ${Math.round(x.hi)}°F, gusts to ${Math.round(x.gust)} mph.${bad(x).filter((q) => !/^gusts/.test(q)).map((q) => ` ${q.replace(/^./, (c) => c.toUpperCase())}.`).join('')}${x.total >= 0.1 && odds(x) ? ` ${odds(x)}` : ''}` : ''}</p>`;
  set('s-best', `<div class="days" role="group" aria-label="The next 7 days">${week.map(tile).join('')}</div>${pick}
    <div data-most="${inch(most)}">${say}</div>${ranks}
    ${up && most >= 0.1 ? `<p class="small">${up}</p>` : ''}
    ${pow.some((d) => d.total >= 8) ? '<p class="small"><b>Backcountry:</b> big snow days are also when avalanches are most likely. <button type="button" class="linkish" data-goto-nav="avalanche">Check the avalanche forecast</button></p>' : ''}
    <p class="small muted">From the ${F.hours?.[0]?.grid ? 'National Weather Service' : 'Open-Meteo'} forecast at ${F.elev ? `${Math.round(F.elev).toLocaleString()} ft` : 'this spot'}. The snow on each tile is what falls that day, midnight to midnight. Fresh by 9 AM counts from 4 PM the day before, when lifts close, so it can be more than the day's own number. Wind, rain, wet snow and a bad road move a day down. Days further out change the most. The model runs often come in low on mountain snow, so a low percent means the timing or amount is less certain, not that it won't snow.</p>`);
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-bday]'); if (!b) return; bestSel = bestSel === b.dataset.bday ? null : b.dataset.bday; if (bestSel) { condSel = bestSel; condPick = 1; } const x = b.parentElement.scrollLeft; drawBest(); const row = document.querySelector('#s-best .days'); if (row) row.scrollLeft = x; document.querySelector(`#s-best [data-bday="${b.dataset.bday}"]`)?.focus({ preventScroll: true }); });

function drawDay(k) {
  const el = document.getElementById('daydetail');
  if (!el) return;
  const d = theDays().find((x) => x.k === k);
  if (!d) return;
  const i = d.i;
  const tz = F.tz, today = i === 0;
  const date = fmtIn(d.hs[0].t, tz, { weekday: 'long', month: 'short', day: 'numeric' });
  const r = Math.round;
  const ftR = (x) => (Math.round(x / 100) * 100).toLocaleString();

  // NWS text for the day and the night after it
  const per = (F.periods || []).filter((x) => dayKey(new Date(x.startTime).getTime(), tz) === k);
  // every source's snowfall for this day
  const md = F.modelDays, j = md ? md.days.indexOf(k) : -1;
  const src = j >= 0 ? md.cols.map((c) => [c.n, c.vals[j], c.c]).filter((x) => x[1] != null) : [];
  const mv = src.filter((x) => x[2] !== 'nws').map((x) => x[1]);
  // road: report for today, estimate for every day
  const dr = dayRoad(d), road = F.road;
  // every hour, tap one for its details
  const now = Math.floor(Date.now() / 3600e3) * 3600e3;
  // today runs on through the next 24 hours, like a phone weather app, so late evening still shows the night
  const hs = today ? F.allHours.filter((h) => h.t >= now && h.t < now + 24 * 3600e3) : d.hs;
  const sbs = hs.map((h, i) => snowBlock(h, hs, i));
  const rowSnow = snowShown(hs);
  const anySnow = rowSnow >= 0.05, anyVis = hs.some((h) => (h.vis != null && h.vis < 1) || h.fog);
  const aqDay = airDay(k);
  if (!hs.some((h) => h.t === selHour)) selHour = hs[0]?.t ?? null;
  el.innerHTML = `<h3 class="dh">${esc(today ? `Today, ${date}` : date)}</h3>
    <div class="dstats">
      <div><span class="k">High / low</span><b>${r(d.hi)}° / ${r(d.lo)}°F</b></div>
      ${today ? `<div><span class="k">Snow, next 24 h</span><b>${rowSnow >= 0.05 ? `${inch(rowSnow)} in` : 'None'}</b><span class="per">${d.snow >= 0.05 ? `${inch(d.snow)} in for all of ${esc(fmtIn(Date.now(), tz, { weekday: 'long' }))}` : `none for the rest of ${esc(fmtIn(Date.now(), tz, { weekday: 'long' }))}`}</span></div>`
        : `<div><span class="k">Snow</span><b>${d.snow >= 0.05 ? `${inch(d.snow)} in` : 'None'}</b></div>`}
      <div><span class="k">Rain</span><b>${d.rain >= 0.01 ? `${Math.round(d.rain * 100) / 100} in` : 'None'}</b></div>
      <div><span class="k">Snow level</span><b>${d.lvLo != null ? `${ftR(Math.max(0, d.lvLo))}–${ftR(d.lvHi)} ft` : '–'}</b></div>
      <div><span class="k">Max gusts</span><b>${d.gust ? `${r(d.gust)} mph` : '–'}</b></div>
      <div><span class="k">Chance of precip</span><b>${d.pop ? `${r(d.pop)}%` : '–'}</b></div>
      ${aqDay ? `<div class="aq"><span class="k">Air quality</span><b style="color:${aqDay.col}">${esc(aqDay.word)}</b><span class="per">AQI up to ${aqDay.v}${aqDay.at ? `, worst around ${esc(aqDay.at)}` : ''}</span></div>` : ''}
      ${d.sunrise ? `<div><span class="k">Sunrise / sunset</span><b>${esc(fmtIn(d.sunrise, tz, { hour: 'numeric', minute: '2-digit' }))} / ${esc(fmtIn(d.sunset, tz, { hour: 'numeric', minute: '2-digit' }))}</b></div>` : ''}
    </div>
    <div class="scroll"><div class="hours" role="tablist" aria-label="Pick an hour">${hs.map((h, hi) => { const lh = localHour(h.t, tz), ic = icon(hrType(h), h.code, lh < 7 || lh >= 17), T = hrTemp(h), fl = T === h.temp ? h.feels : feelsLike(T, h.wind, h.rh);
      const sb = sbs[hi], lowVis = h.vis != null && h.vis < 1;
      return `<button type="button" role="tab" class="hr" data-hour="${h.t}" aria-selected="${h.t === selHour}">
        <span class="ht">${esc(today && h.t === now ? 'Now' : today && h.day !== k && lh === 0 ? `${fmtDay(h.day)} ${hourOnly(h.t, tz)}` : hourOnly(h.t, tz))}</span>
        <span class="hi" aria-label="${esc(iconWord[ic])}">${ic}</span>
        <b>${T != null ? `${r(T)}°` : '–'}</b>
        <span class="hf">${fl?.k && Math.abs(fl.v - T) >= 2 ? `feels ${r(fl.v)}°` : '&nbsp;'}</span>
        <span class="hp${(h.pop || 0) < 20 ? ' lo' : ''}">${h.pop != null ? `${r(h.pop)}%` : '&nbsp;'}</span>
        ${anyVis ? `<span class="hv${lowVis ? ' bad' : ''}">${lowVis ? (h.fog && h.vis >= 0.25 ? 'fog' : `${h.vis < 0.25 ? '<¼' : h.vis < 0.5 ? '¼' : h.vis < 0.75 ? '½' : '¾'} mi`) : h.fog ? 'fog' : '&nbsp;'}</span>` : ''}
        ${anySnow ? `<span class="hsn${sb.first && sb.v >= 0.05 ? ' first' : ''}" style="--a:${sb.a}">${sb.first && sb.v >= 0.05 ? `${inch(sb.v)}″` : '&nbsp;'}</span>` : ''}
      </button>`; }).join('')}</div></div>
    <div id="hrdetail"></div>
    ${anySnow ? `<p class="small muted">Blue bars: snow. ${hs.some((h) => h.bSnow && h.bSnow[1] > 1) ? 'NWS gives snow as a total for each 2- to 6-hour block, so the number is the block\'s snow during the hours shown here and the bar spans the block; darker means heavier. The numbers add up to the Snow total above.' : 'The number is that hour\'s snow; darker means heavier.'}</p>` : ''}
    ${anyVis ? '<p class="small muted"><b class="vtag">fog</b> or <b class="vtag">½ mi</b> under an hour: visibility forecast below 1 mile (NWS). NWS only forecasts visibility a day or two ahead.</p>' : ''}
    <p class="small muted">Every hour: temperature, feels-like when wind or heat changes it, and chance of precipitation. Tap an hour for wind, humidity and amounts. From ${esc(F.hoursSrc || 'the forecast')}${F.elev ? ` at ${F.elev.toLocaleString()} ft` : ''}.</p>
    <div class="drive" data-g="${today && road ? Math.max(road.g, dr.g) : dr.g}">
      <h4>Driving${today ? '' : ' (forecast estimate)'} ${scoreBadge(dr)}</h4>
      ${today && road ? `<p><b>Reported now:</b> ${esc(String(road.text).replace(/[.\s]+$/, ''))}${paveToo(road) ? `, ${esc(paveSays(road))}` : ''} <span class="small muted">(${esc(road.src)}${road.away ? ` ${esc(road.away)}` : ''}${road.at ? `, ${esc(ago(road.at))}` : ''})</span></p><p><b>Rest of today:</b> ${esc(dr.text)}</p>`
        : `<p>${esc(dr.text)}</p>`}
      ${F.zoneRule ? `<p class="small"><b>Standing rule here:</b> ${esc(F.zoneRule)}</p>` : ''}
      ${today ? '' : '<p class="small muted">No DOT publishes road conditions ahead of time. This is worked out from the forecast snow, rain, snow level and temperature. Check the live report the day you drive.</p>'}
    </div>
    ${per.length ? `<div class="dtext">${per.map((x) => `<p><b>${esc(x.name)}:</b> ${esc(x.detailedForecast)}</p>`).join('')}<p class="small muted">National Weather Service forecasters</p></div>` : ''}
    ${src.length ? `<h4 class="dsub">Snow this day, by source</h4><div class="bysrc">${src.map(([n, v, c]) => `<span><i style="background:var(--${c})"></i>${esc(n)} <b>${v >= 10 ? r(v) : Math.round(v * 10) / 10}″</b></span>`).join('')}</div>
      ${mv.length > 1 ? `<p class="small">${Math.max(...mv) - Math.min(...mv) <= Math.max(1, Math.max(...mv) * 0.4) ? 'The models agree on this day.' : `The models range from ${Math.round(Math.min(...mv) * 10) / 10} to ${Math.round(Math.max(...mv) * 10) / 10} in, so the amount is uncertain.`}${i >= 3 ? ' Forecasts this far out often change.' : ''}</p>` : ''}` : ''}`;
  drawHour();
}
let selHour = null;
// the forecast's humidity belongs to the forecast temperature: with a measured temperature, work it out again from the dew point
const vap = (f) => { const c = (f - 32) / 1.8; return Math.exp(17.625 * c / (243.04 + c)); };
const rhAt = (h, T) => (T == null || T === h.temp || h.dew == null ? h.rh : Math.min(100, 100 * vap(Math.min(h.dew, T)) / vap(T)));
function drawHour() {
  const el = document.getElementById('hrdetail'), all = F.allHours || [], h = all.find((x) => x.t === selHour);
  if (!el || !h) return;
  const tz = F.tz, r = Math.round, lh = localHour(h.t, tz), ic = icon(hrType(h), h.code, lh < 7 || lh >= 17), T = hrTemp(h);
  const tm = (t) => fmtIn(t, tz, { hour: 'numeric' });
  // NWS amounts are totals for a 2- to 6-hour period: show the period, not a made-up hourly split
  const span = (b, key) => { if (!b) return null; const [t0, n] = b, hs = all.filter((x) => x.t >= t0 && x.t < t0 + n * 3600e3);
    return { v: hs.reduce((s, x) => s + (key === 'rain' ? (x.type !== 'snow' ? x.qpf : 0) : x.snow), 0), txt: n > 1 ? `${tm(t0)}–${tm(t0 + n * 3600e3)}` : 'this hour' }; };
  const rn = h.bQpf ? span(h.bQpf, 'rain') : { v: h.type !== 'snow' ? h.qpf : 0, txt: 'this hour' };
  const fl = T === h.temp ? h.feels : feelsLike(T, h.wind, h.rh), word = { snow: 'Snow', mix: 'Rain and snow', rain: 'Rain' }[hrType(h)] || iconWord[ic];
  const row = (k, v) => (v == null || v === '' ? '' : `<div><span class="k">${k}</span><b>${v}</b></div>`);
  const ftR = (x) => (Math.round(x / 100) * 100).toLocaleString();
  const lvl = h.level != null && F.elev ? (h.level <= F.elev ? `${ftR(Math.max(0, h.level))} ft<span class="per">below this spot</span>` : `${ftR(h.level)} ft<span class="per">${ftR(h.level - F.elev)} ft above this spot</span>`) : null;
  const sc = typeof crossScore === 'function' ? crossScore(h) : null, tw = wetBulb(T, h.dew != null ? Math.min(h.dew, T) : null, F.elev);
  el.innerHTML = `<div class="hrd">
    <div class="hrtop"><span class="hrbig">${ic}</span><div><div class="hrt">${esc(fmtIn(h.t, tz, { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</div>
      <b class="hrtemp">${T != null ? `${r(T)}°F` : '–'}</b> <span>${esc(word)}${T !== h.temp ? ' · measured now' : ''}</span>
      ${fl ? `<div class="hrfeel">Feels like <b>${r(fl.v)}°</b>${fl.k ? ` <span class="small muted">(${esc(fl.k.toLowerCase())})</span>` : ''}</div>` : ''}</div>
      ${sc ? `<div class="hrsc">${scoreBadge(sc)}<small>road</small></div>` : ''}</div>
    <div class="dstats">
      ${row('Wind', h.wind != null ? `${esc(compass(h.dir))} ${r(h.wind)} mph` : null)}
      ${row('Gusts', h.gust != null ? `${r(h.gust)} mph` : null)}
      ${row('Chance of precip', h.pop != null ? `${r(h.pop)}%` : null)}
      ${row('Rain', rn && rn.v >= 0.01 ? `${Math.round(rn.v * 100) / 100} in <span class="per">${esc(rn.txt)}</span>` : 'None')}
      ${row('Humidity', h.rh != null ? `${r(rhAt(h, T))}%` : null)}
      ${row('Dew point', h.dew != null ? `${r(h.dew)}°F` : null)}
      ${row('Wet-bulb temperature', tw != null ? `${r(tw)}°F${tw > 45 ? '' : `<span class="per">${hrType(h) !== 'dry' ? { snow: 'falling as snow', mix: 'rain and snow mixed', rain: 'falling as rain' }[hrType(h)] : tw <= 32.5 ? 'cold enough for snow' : tw <= 35 ? 'snow or rain' : 'rain, not snow'}</span>`}` : null)}
      ${isNowHr(h) && F.surface != null && !isNaN(F.surface) ? row('Road surface', `${r(F.surface)}°F<span class="per">measured${F.surface <= 32 ? ', freezing' : ''}</span>`) : ''}
      ${row('Cloud cover', h.sky != null ? `${r(h.sky)}%` : null)}
      ${row('Snow level', lvl)}
      ${row('Visibility', h.vis != null ? `${h.vis >= 10 ? '10+' : h.vis < 1 ? (Math.round(h.vis * 4) / 4 || 0.1) : Math.round(h.vis)} mi${h.fog ? `<span class="per">${esc(h.fog)}</span>` : ''}` : h.fog ? `<span class="per">${esc(h.fog)}</span>` : null)}
    </div>
    ${fl?.k === 'Wind chill' && fl.v <= 0 ? '<p class="small"><b>Frostbite risk:</b> at this wind chill, exposed skin can freeze in 30 minutes or less.</p>' : ''}
  </div>`;
}
document.addEventListener('click', (e) => {
  const hb = e.target.closest('button.hr[data-hour]');
  if (hb) { selHour = +hb.dataset.hour; document.querySelectorAll('button.hr').forEach((x) => x.setAttribute('aria-selected', String(x === hb))); drawHour(); return; }
  const b = e.target.closest('button.day[data-day]');
  if (!b) return;
  selDay = b.dataset.day;
  document.querySelectorAll('button.day').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  drawDay(selDay);
  if (view === 'today') setView('weather', 's-days'); // Today keeps just the strip; the full day opens on the Weather page
});

// ---------- Open-Meteo: model comparison + snow level + current ----------
// snow-to-liquid ratio by temperature (°F), interpolated: wet 5:1 near 36°F up to fluffy 15:1 in the cold
function snowRatio(tF) { const T = [[36, 5], [34, 6], [32, 8], [28, 10], [24, 12], [20, 14], [14, 15]];
  if (tF >= T[0][0]) return T[0][1]; for (let i = 1; i < T.length; i++) if (tF >= T[i][0]) { const [a, x] = T[i - 1], [b, y] = T[i]; return y + (x - y) * (tF - b) / (a - b); } return 15; }
// ---------- snow odds: 82 ensemble runs (US GEFS 31 + European ECMWF 51) ----------
// Each run is the same model started from slightly different conditions; the share of runs that reach
// an amount is the chance of it. Snow is built from each run's snow-water and temperature with the same
// snow-to-liquid table as the model comparison. The two ensembles get equal weight.
const ODDS_AT = [1, 3, 6, 12, 24];
async function loadEnsemble(p, t) {
  try {
    const d = await omGet(p, 'ens', { timeout: 25000 });
    if (t !== token) return;
    const h = d.hourly, now = hourNow() / 1000;
    if (!h?.time) throw new Error('no data');
    const runs = [];
    for (const m of ['ncep_gefs_seamless', 'ecmwf_ifs025_ensemble']) {
      const keys = Object.keys(h).filter((k) => k.startsWith('snowfall_water_equivalent') && k.endsWith(m) && Array.isArray(h[k]));
      const mine = [];
      for (const k of keys) {
        const tk = k.replace('snowfall_water_equivalent', 'temperature_2m');
        const w = { 24: 0, 48: 0, 168: 0 }, hr = h.time.map(() => 0);
        let ok = false;
        h.time.forEach((tm, i) => {
          const v = h[k][i];
          if (v == null) return;
          const snow = v * snowRatio(h[tk]?.[i] ?? 32);
          hr[i] = snow;
          if (tm < now) return;
          ok = true;
          for (const hh of [24, 48, 168]) if (tm < now + hh * 3600) w[hh] += snow;
        });
        if (ok) mine.push({ w, hr });
      }
      mine.forEach((x) => runs.push({ ...x, wt: 0.5 / mine.length, m }));
    }
    if (runs.length < 10) throw new Error('too few runs');
    const totW = runs.reduce((s, r) => s + r.wt, 0);
    const stat = (hh) => {
      const v = runs.map((r) => ({ x: r.w[hh], wt: r.wt / totW })).sort((a, b) => a.x - b.x);
      const q = (p) => { let c = 0; for (const e of v) { c += e.wt; if (c >= p) return e.x; } return v[v.length - 1].x; };
      return { p10: q(0.1), p50: q(0.5), p90: q(0.9), prob: Object.fromEntries(ODDS_AT.map((a) => [a, v.filter((e) => e.x >= a).reduce((s, e) => s + e.wt, 0)])) };
    };
    const n = { gefs: runs.filter((r) => r.m.includes('gefs')).length, ecmwf: runs.filter((r) => r.m.includes('ecmwf')).length };
    F.ens = { 24: stat(24), 48: stat(48), 168: stat(168), n };
    F.ensRuns = { time: h.time, runs }; drawBest();
    srcNote(`Ensembles: ${n.gefs} US GEFS + ${n.ecmwf} European ECMWF runs (Open-Meteo)`, d.madeAt || Date.now());
    const pct = (x) => (x >= 0.995 ? '>99%' : x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`);
    const rows = [[24, '24 h'], [48, '48 h'], [168, '7 days']];
    set('s-odds', `<p class="small">Chance of at least this much new snow at ${esc((p.elevFt || 0).toLocaleString())} ft, from ${n.gefs + n.ecmwf} runs of the US and European ensemble models.</p>
      <div class="oddswrap"><table class="vt odds"><thead><tr><th>Next</th>${ODDS_AT.map((a) => `<th>${a}″+</th>`).join('')}<th>Range</th></tr></thead><tbody>
      ${rows.map(([k, l]) => { const s = F.ens[k]; return `<tr><th>${l}</th>${ODDS_AT.map((a) => `<td style="--p:${s.prob[a].toFixed(2)}">${pct(s.prob[a])}</td>`).join('')}<td>${inch(s.p10)}–${inch(s.p90)}″</td></tr>`; }).join('')}
      </tbody></table></div>
      <p class="small muted">Range: 8 in 10 runs fall inside it. These models run on 15–30 km grids that smooth out the mountains, so they often come in low on mountain snow: use them for the odds and the spread, and the NWS forecast for the most likely amount. They don't know about plowing or the snow level at the road.</p>`);
  } catch {
    if (t === token) set('s-odds', '<p class="muted">The ensemble forecast (snow odds) isn\'t available right now.</p>');
  }
}

async function loadModels(p, t) {
  const multiP = omGet(p, 'models');

  P.meteo.then(async (d) => {
    if (t !== token) return;
    if (!p.elevFt && d.elevation != null) hero.elevFt = ft(d.elevation);
    const wx = [WMO[d.current.weather_code], d.current.wind_gusts_10m ? `gusts ${Math.round(d.current.wind_gusts_10m)} mph` : ''].filter(Boolean).join(', ');
    if (hero.temp == null || hero.rank > 9) { const old = hero.tempSrc; hero.rank = null; hero.wx = wx; setTemp(d.current.temperature_2m, old ? `model estimate for now (the nearest sensor last reported ${old.split(', ').pop()})` : 'model estimate', 9); } else hero.model = wx;
    drawHero();
    // snow level by day: NWS forecasters' snow level where we have it, else model freezing level minus 1,000 ft
    const grid = await P.grid;
    const tz = (await P.point)?.properties?.timeZone || d.timezone;
    const elevFt = p.elevFt || ft(d.elevation || 0);
    const days = {};
    let src = 'model freezing level minus 1,000 ft (Open-Meteo)';
    if (grid?.properties?.snowLevel) {
      for (const [tm, v] of hourly(grid.properties.snowLevel)) if (tm > Date.now() - 3600e3) (days[dayKey(tm, tz)] ||= []).push(ft(v));
      src = 'NWS forecasters\' snow level';
    } else {
      d.hourly.time.forEach((s, i) => { const v = d.hourly.freezing_level_height[i]; if (v != null && s * 1000 > Date.now() - 3600e3) (days[dayKey(s * 1000, tz)] ||= []).push(hFt(d, 'freezing_level_height', v) - 1000); });
    }
    const rows = Object.entries(days).sort().slice(0, 7);
    const maxScale = Math.max(elevFt + 3000, ...rows.map(([, v]) => Math.max(...v))) * 1.05;
    set('s-level', `<p class="small">Each bar is the day's lowest to highest snow level. The black line is this spot (${elevFt.toLocaleString()} ft). Bar left of the line: snow on the road. Bar right of the line: rain.</p>
      <div class="fl">${rows.map(([k, v]) => {
        const lo = Math.max(0, Math.min(...v)), hi = Math.max(0, ...v);
        return `<div class="row"><b>${esc(fmtDay(k))}</b><div class="track" aria-label="${esc(`${lo} to ${hi} ft`)}"><i style="left:${(lo / maxScale) * 100}%;width:${Math.max(1, ((hi - lo) / maxScale) * 100)}%"></i><b style="left:${(elevFt / maxScale) * 100}%"></b></div><span class="r">${hi < 50 ? 'sea level' : `${esc((Math.round(lo / 100) * 100).toLocaleString())}–${esc((Math.round(hi / 100) * 100).toLocaleString())} ft`}</span></div>`;
      }).join('')}</div><p class="small muted">Source: ${esc(src)}.</p>`);
  }).catch(() => set('s-level', fail('Open-Meteo', 'https://open-meteo.com/')));

  try {
    const [d, grid] = await Promise.all([multiP, P.grid]);
    if (t !== token) return;
    srcNote('Open-Meteo models (GFS, ECMWF, GEM, ICON, NBM)', d.madeAt || Date.now());
    const days = d.daily.time;
    // Open-Meteo turns each global model's snow water into depth with a fixed 7:1 ratio. Mountain snow is
    // usually fluffier than that, so we redo it hour by hour with a temperature-based ratio. NBM has its own snowfall.
    const slrAt = snowRatio;
    const ratioSnow = (m) => {
      const swe = d.hourly?.[`snowfall_water_equivalent_${m.k}`], tmp = d.hourly?.[`temperature_2m_${m.k}`];
      if (!swe?.some((v) => v != null)) return null;
      const by = {};
      d.hourly.time.forEach((tm, i) => { if (swe[i] != null) by[tm.slice(0, 10)] = (by[tm.slice(0, 10)] || 0) + swe[i] * slrAt(tmp?.[i] ?? 32); });
      return days.map((k) => (k in by ? Math.round(by[k] * 10) / 10 : null));
    };
    const cols = MODELS.filter((m) => d.daily[`snowfall_sum_${m.k}`]?.some((v) => v != null))
      .map((m) => ({ ...m, vals: (m.k !== 'ncep_nbm_conus' && ratioSnow(m)) || days.map((_, i) => d.daily[`snowfall_sum_${m.k}`]?.[i]) }));
    F.ratioNote = true;
    if (grid?.properties?.snowfallAmount) {
      // the same hours, and the same snow at this spot's height, that the day row adds up, so the two always match
      await P.hours; if (t !== token) return;
      const mine = theDays().filter((d) => d.hs[0].grid), vals = days.map((k) => { const d = mine.find((x) => x.k === k); return d ? Math.round(d.snow * 10) / 10 : null; });
      if (vals.some((v) => v != null)) cols.unshift({ k: 'nws', n: 'NWS forecasters', c: 'nws', vals });
    }
    const maxDay = Math.max(1, ...cols.flatMap((c) => c.vals.map((v) => v || 0)));
    const tot = (c) => c.vals.reduce((s, v) => s + (v || 0), 0);
    const models = cols.filter((c) => c.k !== 'nws'), totals = models.map(tot);
    const lo = Math.min(...totals), hi = Math.max(...totals);
    const nws = cols.find((c) => c.k === 'nws');
    const nwsDays = nws ? nws.vals.filter((v) => v != null).length : 0;
    const agree = hi < 1 || hi - lo <= Math.max(2, hi * 0.35);
    F.models = { lo, hi, agree, nws7: nws ? tot(nws) : null, nwsDays };
    // each model's snow hour by hour (same snow-to-water table), for the planner's bad case
    const off = (d.utc_offset_seconds || 0) * 1000;
    F.modelHours = MODELS.map((m) => {
      const swe = d.hourly?.[`snowfall_water_equivalent_${m.k}`], tmp = d.hourly?.[`temperature_2m_${m.k}`];
      if (!swe?.some((v) => v != null)) return null;
      const snow = new Map();
      d.hourly.time.forEach((tm, i) => { if (swe[i] != null) snow.set(Date.parse(`${tm}:00Z`) - off, swe[i] * slrAt(tmp?.[i] ?? 32)); });
      return { n: m.n, snow };
    }).filter(Boolean);
    if (typeof drawPlan === 'function' && F.allHours) drawPlan();
    F.modelDays = { days, cols };
    setTimeout(drawWeighted, 0);
    let verdict;
    if (hi < 1 && !(nws && tot(nws) >= 1)) verdict = 'Little or no snow in the next 7 days. The forecasts agree.';
    else if (agree) verdict = `The models agree: about ${Math.round(lo)}–${Math.round(hi)} in over 7 days${nws ? `; NWS forecasters say ${Math.round(tot(nws))} in over the ${nwsDays} days they cover` : ''}.`;
    else verdict = `The models disagree: ${Math.round(lo)} to ${Math.round(hi)} in over 7 days${nws ? `; NWS forecasters say ${Math.round(tot(nws))} in over ${nwsDays} days` : ''}. Treat any one number as uncertain.`;
    const cell = (v, c) => `<td><div class="cell"><div class="barbox"><i style="width:${((v || 0) / maxDay) * 100}%;background:var(--${c.c})"></i></div><span class="n">${v == null ? '–' : num(v, v >= 10 ? 0 : 1)}</span></div></td>`;
    set('s-snow', `<p class="verdict">${esc(verdict)}</p>
      <div class="scroll"><table class="mt"><thead><tr><th>Day</th>${cols.map((c) => `<th class="th-${c.c}">${esc(c.n)}</th>`).join('')}<th class="hl" style="text-align:right">High / low</th></tr></thead><tbody>
      ${days.map((dy, i) => {
        const hiT = models.map((m) => d.daily[`temperature_2m_max_${m.k}`]?.[i]).filter((x) => x != null);
        const loT = models.map((m) => d.daily[`temperature_2m_min_${m.k}`]?.[i]).filter((x) => x != null);
        const avg = (a) => (a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : '–');
        return `<tr><td>${esc(fmtDay(dy))}</td>${cols.map((c) => cell(c.vals[i], c)).join('')}<td class="rng hl">${avg(hiT)}° / ${avg(loT)}°</td></tr>`;
      }).join('')}
      <tr class="tot"><td>Total</td>${cols.map((c) => `<td><span class="n">${num(tot(c), 0)} in</span></td>`).join('')}<td class="hl"></td></tr>
      </tbody></table></div>
      <p class="small" id="wtline"></p>
      <p class="small muted">Snowfall in inches. <b>NWS forecasters</b> is the National Weather Service's own forecast, made by people who weigh all the models (it covers about the next ${nwsDays || 7} days). <b>NBM</b> is the National Blend of Models, a bias-corrected US blend. The others are global models via Open-Meteo, with snow depth worked out here from each model's snow water using a temperature-based snow-to-liquid ratio (about 8:1 near freezing, up to 15:1 in cold snow) instead of a fixed 7:1${p.elevFt ? `, adjusted to ${p.elevFt.toLocaleString()} ft` : ''}. Where they agree, trust the number more.</p>`);
  } catch (e) {
    set('s-snow', fail('the forecast models (Open-Meteo)', 'https://open-meteo.com/'));
  }
}

// Weight the models by how close each came at the nearest scored sensor. Off until there are
// enough scored days to mean something; weights are kept within half to double an equal share.
const WT_DAYS = 20;
function drawWeighted() {
  const el = document.getElementById('wtline'), md = F.modelDays, rows = F.vrows;
  if (!el || !md) return;
  if (!rows?.length) { el.innerHTML = ''; return; }
  const models = md.cols.filter((c) => c.k !== 'nws');
  const sc = models.map((c) => ({ c, r: rows.find((r) => r.src.toUpperCase() === c.c.toUpperCase()) })).filter((x) => x.r);
  const minDays = sc.length ? Math.min(...sc.map((x) => x.r.days)) : 0;
  if (sc.length < 3 || minDays < WT_DAYS) { el.innerHTML = `<span class="muted">Scorecard weighting turns on after ${WT_DAYS} scored days at the ${esc(F.verify?.station || 'nearest')} sensor (${minDays} so far). Until then every model counts the same.</span>`; return; }
  const raw = sc.map((x) => 1 / (x.r.mae + 0.05)), eq = 1 / sc.length, sum0 = raw.reduce((a, b) => a + b, 0);
  let w = raw.map((v) => Math.min(2 * eq, Math.max(0.5 * eq, v / sum0)));
  const sw = w.reduce((a, b) => a + b, 0); w = w.map((v) => v / sw);
  const tot = (c) => c.vals.reduce((s, v) => s + (v || 0), 0);
  const wtd = sc.reduce((s, x, i) => s + w[i] * tot(x.c), 0), flat = sc.reduce((s, x) => s + tot(x.c), 0) / sc.length;
  const top = sc.map((x, i) => [x.c.n, w[i]]).sort((a, b) => b[1] - a[1]);
  el.innerHTML = `<b>Weighted by the Scorecard: about ${num(wtd, 0)} in</b> over 7 days (equal weights: ${num(flat, 0)} in). Counts most: ${esc(top[0][0])} (${Math.round(top[0][1] * 100)}%); least: ${esc(top[top.length - 1][0])} (${Math.round(top[top.length - 1][1] * 100)}%), from ${minDays}+ scored days at ${esc(F.verify.station)}.`;
}

// ---------- snow on the ground: nearest SNOTEL sensor ----------
// Outside SNOTEL country (SNOTEL is western US only): daily snow depth from NWS co-op observers and CoCoRaHS volunteers,
// through ACIS (NOAA's Regional Climate Centers). Read once a day, usually around 7 AM, mostly in towns rather than on passes.
async function loadAcis(p, t) {
  const none = '<p class="muted">No measured snow depth near this spot. In the western US that comes from SNOTEL sensors; elsewhere in the US from daily volunteer and co-op reports; neither covers this spot.</p>';
  if (inBC(p) || p.lat > 49.05) { if (t === token) set('s-obs', '<p class="muted">No measured snow depth source wired up in Canada yet. The model snow forecasts still work here.</p>'); return; }
  try {
    const day = (ms) => new Date(ms).toISOString().slice(0, 10), d = 0.35;
    const r = await getJSON(`https://data.rcc-acis.org/MultiStnData?bbox=${(p.lon - d).toFixed(3)},${(p.lat - d).toFixed(3)},${(p.lon + d).toFixed(3)},${(p.lat + d).toFixed(3)}&sdate=${day(Date.now() - 5 * 864e5)}&edate=${day(Date.now())}&elems=snwd,snow&meta=name,ll,elev`);
    if (t !== token) return;
    const sdate = Date.now() - 5 * 864e5;
    const num = (v) => (v == null || v === 'M' || v === 'S' ? null : v === 'T' ? 0 : parseFloat(v));
    const pe = current.elevFt || hero.elevFt || null;
    const st = (r.data || []).map((x) => {
      const rows = x.data || [];
      let i = rows.length - 1; while (i >= 0 && num(rows[i][0]) == null) i--;
      if (i < rows.length - 3) return null; // nothing in the last 2 days: stale
      const sn = (k) => rows.slice(Math.max(0, i - k + 1), i + 1).reduce((a, v) => a + (num(v[1]) || 0), 0);
      const [lo, la] = x.meta.ll, dist = km(p.lat, p.lon, la, lo), dE = pe && x.meta.elev != null ? x.meta.elev - pe : 0;
      return { n: x.meta.name.replace(/\b([A-Z])([A-Z]+)\b/g, (m, a, b) => a + b.toLowerCase()).replace(/\b([NSEW][nsew]{0,2})$/, (m) => m.toUpperCase()), e: Math.round(x.meta.elev || 0), d: dist, dE, depth: num(rows[i][0]), new24: num(rows[i][1]), new72: sn(3), at: day(sdate + i * 864e5), score: dist + Math.abs(dE) / 100 };
    }).filter(Boolean).sort((a, b) => a.score - b.score);
    if (!st.length) { set('s-obs', none); return; }
    const b = st[0];
    const far = b.d > 8 || Math.abs(b.dE) > 600 ? `${Math.round(b.d * 0.621)} mi away and ${Math.abs(b.dE).toLocaleString()} ft ${b.dE > 0 ? 'higher' : 'lower'} than this spot, so it is only a rough guide` : '';
    F.snotel = { far, name: `${b.n} (daily report)`, elev: b.e, depth: b.depth, d24: b.new24, d72: b.new72, temp: null, at: b.at, daily: true }; pass3d?.ground();
    srcNote(`Daily snow report, ${b.n} (NWS co-op / CoCoRaHS via ACIS)`, null, `Morning of ${b.at}`);
    const sign = (v) => (v == null ? '–' : `${v} in`);
    set('s-obs', `<div class="obs">
        <div><span class="k">On the ground</span><b>${esc(b.depth)} in</b></div>
        <div><span class="k">New snow, 24 h</span><b>${esc(sign(b.new24))}</b></div>
        <div><span class="k">New snow, 3 days</span><b>${esc(sign(Math.round(b.new72 * 10) / 10))}</b></div>
      </div>
      <p class="small">Reported by the <b>${esc(b.n)}</b> observer (${esc(b.e.toLocaleString())} ft, ${esc(Math.round(b.d * 0.621))} mi away) on the morning of ${esc(new Date(b.at + 'T12:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }))}. Observers read a snow board and stake once a day, usually around 7 AM, so this can be up to a day old.</p>
      ${far ? `<p class="small"><b>Note:</b> this report is ${esc(far)}.</p>` : ''}
      ${st.length > 1 ? `<p class="small muted">Other reports nearby: ${st.slice(1, 4).map((x) => `${esc(x.n)} ${esc(x.depth)} in (${esc(x.e.toLocaleString())} ft, ${Math.round(x.d * 0.621)} mi)`).join(' · ')}</p>` : ''}
      <p class="small muted">NWS cooperative observers and CoCoRaHS volunteers, via ACIS (NOAA Regional Climate Centers). Volunteer data is checked later, so treat a single odd number with care.</p>`);
  } catch {
    if (t === token) set('s-obs', fail('daily snow reports', 'https://www.cocorahs.org/'));
  }
}
// ---------- the ski areas' own snow reports (copied from each resort's site by the GitHub job, scripts/fetch-ski.mjs) ----------
async function loadSki(p, t) {
  try {
    const d = await cached('ski', 10 * 60e3, () => getJSON('data/ski.json'));
    if (t !== token) return;
    const rs = d.resorts || [];
    if (!rs.length) { set('s-ski', '<p class="muted">No ski area reports right now.</p>'); return; }
    // the one at this place first, otherwise the nearest by our saved places
    const here = rs.find((x) => x.place === p.id); F.skiHere = here || null; if (here && F.allHours) drawBest();
    for (const x of rs) if (x.new7d != null && x.new7d < Math.max(x.new24 || 0, x.new48 || 0, x.new72 || 0)) { x.bad7 = x.new7d; x.new7d = null; }
    const v = (n, u = '"') => (n == null ? '–' : `${inch(n)}${u}`);
    const when = (x) => x.at ? `${ago(x.at)}` : `numbers first seen ${ago(x.seen)} (the resort gives no time)`;
    const one = (x) => `<div class="tnowrow"><div><span class="k">New snow, 24 h</span><b>${v(x.new24)}</b>${x.since5am != null ? `<span class="small muted">${v(x.since5am)} since 5 AM</span>` : ''}</div>
        ${x.new48 != null ? `<div><span class="k">48 h</span><b>${v(x.new48)}</b></div>` : x.new72 != null ? `<div><span class="k">72 h</span><b>${v(x.new72)}</b></div>` : ''}
        ${x.new7d != null ? `<div><span class="k">7 days</span><b>${v(x.new7d)}</b></div>` : ''}
        <div><span class="k">Base</span><b>${v(x.base)}</b>${x.baseAt ? `<span class="small muted">at ${esc(x.baseAt)}</span>` : ''}</div></div>
      ${x.newText ? `<p class="small">"${esc(x.newText)}"</p>` : ''}
      ${x.new48 != null && x.new24 != null && x.new48 < x.new24 ? `<p class="small note">The resort lists less snow in 48 hours (${v(x.new48)}) than in 24 (${v(x.new24)}), so one of its numbers is out of date.</p>` : ''}
      ${x.bad7 != null ? `<p class="small note">The resort lists ${v(x.bad7)} for 7 days, less than for its last day or two, so that number is left out.</p>` : ''}
      <p class="small muted">${esc(x.name)} report, ${esc(when(x))}${x.season != null ? ` · season total ${v(x.season)}` : ''}${x.lifts ? ` · lifts open ${esc(x.lifts)}` : ''}${x.stale ? ' · <b>could not be read on the last check</b>, so this is the earlier copy' : ''}. <a href="${esc(x.url)}" target="_blank" rel="noopener">Resort page</a></p>`;
    const others = rs.filter((x) => x !== here);
    set('s-ski', `${here ? one(here) : '<p class="small muted">No ski area report wired up for this spot. The four below are the ones at your passes.</p>'}
      ${others.length ? `<${here ? 'details class="more"><summary>The other ski areas</summary' : 'div'}>
        <div class="scroll"><table class="ptab ctab"><thead><tr><th>Ski area</th><th>24 h</th><th>7 days</th><th>Base</th><th>Report</th></tr></thead><tbody>${others.map((x) => `<tr><th><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a></th><td>${v(x.new24)}</td><td>${x.new7d != null ? v(x.new7d) : x.new72 != null ? `${v(x.new72)} <span class="small muted">(72 h)</span>` : '–'}</td><td>${v(x.base)}</td><td class="small">${esc(x.at ? ago(x.at) : `seen ${ago(x.seen)}`)}</td></tr>`).join('')}</tbody></table></div></${here ? 'details' : 'div'}>` : ''}
      <details class="more"><summary>How this works</summary><p class="small muted">Each resort's own numbers, read from its website about every 40 minutes. Resorts measure at their own snow stake (usually at 5 AM) and at their own height, so they often differ from the model numbers and the SNOTEL sensor above: that's expected, and seeing all three is the point. Willamette Pass doesn't date its report, so the time shown is when those numbers first appeared.</p></details>`);
    srcNote(`Ski area report${here ? `, ${here.name}` : 's'}`, here?.at || here?.seen || d.fetched);
    drawSources();
  } catch { if (t === token) set('s-ski', fail('the ski area reports', 'https://skihoodoo.com/')); }
}
// A depth sensor that is failing jumps about (31, 88, 31, 64, 100) while the water it weighs barely moves. This keeps the longest
// run of readings that fit each other: a gain no bigger than the measured water could make (30 in of snow per inch), a drop no
// bigger than settling, and a deep pack that isn't lighter than snow can be. Tried on 217,000 readings from 250 sensors, storms
// included: it dropped 0.2%, all of them faults.
function goodDepths(sd, we, pr) {
  const hr = (v) => Date.parse(`${v.date.replace(' ', 'T')}:00Z`) / 3600e3;
  const at = (arr) => { let i = -1; return (h) => { while (i + 1 < arr.length && hr(arr[i + 1]) <= h) i++; return i < 0 ? null : arr[i].value; }; };
  const wA = at(we), pA = at(pr), r = sd.map((v) => { const h = hr(v); return { v, h, d: v.value, w: wA(h), p: pA(h) }; }).filter((x) => x.d >= 0 && !(x.w != null && x.d > 40 && x.w / x.d < 0.09));
  const fits = (a, b) => {
    const dd = b.d - a.d, dw = Math.max(0, b.w != null && a.w != null ? b.w - a.w : 0, b.p != null && a.p != null ? b.p - a.p : 0);
    return dd <= 30 * dw + 4 && (dd >= -(a.d * (b.h - a.h <= 24 ? 0.3 : 0.45) + 4) || (a.w != null && b.w - a.w < -0.2));
  };
  const n = [], from = []; let end = -1;
  r.forEach((b, i) => { n[i] = 1; from[i] = -1; for (let j = i - 1; j >= 0; j--) if (n[j] + 1 > n[i] && fits(r[j], b)) { n[i] = n[j] + 1; from[i] = j; } if (end < 0 || n[i] >= n[end]) end = i; });
  const out = []; for (let i = end; i >= 0; i = from[i]) out.unshift(r[i].v);
  return out;
}
async function loadSnotel(p, t) {
  try {
    const list = await cached('snotel', 24 * 3600e3, () => getJSON('data/snotel-stations.json'));
    // nearest SNOTEL within 16 km; failing that, within 32 km (flagged as a rough guide), which still beats a valley observer
    const all = list.stations.map((s) => ({ ...s, d: km(p.lat, p.lon, s.la, s.lo) })).sort((a, b) => a.d - b.d);
    const st = all.find((s) => s.d < 16) || all.find((s) => s.d < 32 && Math.abs(s.e - (current.elevFt || hero.elevFt || s.e)) <= 3500);
    if (!st) return loadAcis(p, t);
    const day = (ms) => new Date(ms).toISOString().slice(0, 10);
    const r = await again(() => getJSON(`https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=${encodeURIComponent(st.t)}&elements=SNWD,WTEQ,TOBS,PREC&duration=HOURLY&beginDate=${day(Date.now() - 7 * 864e5)}&endDate=${day(Date.now() + 864e5)}&periodRef=END`), 1);
    if (t !== token) return;
    const el = (code) => (r[0]?.data || []).find((e) => e.stationElement.elementCode === code)?.values?.filter((v) => v.value != null) || [];
    const tb = el('TOBS'), we = el('WTEQ');
    // Depth sensors misread now and then: keep the readings that fit each other, then smooth the one-inch wobble with the
    // median of the neighbors.
    const raw = el('SNWD'), sd0 = goodDepths(raw, we, el('PREC')), sd = sd0.map((v, i) => { const w = sd0.slice(Math.max(0, i - 2), i + 3).map((x) => x.value).sort((a, b) => a - b); return { ...v, value: w[Math.floor(w.length / 2)] }; });
    // SNOTEL times are Pacific standard time. A sensor that has gone quiet must not pass for the current reading.
    const age = (v) => (v ? Date.now() - (Date.parse(`${v.date.replace(' ', 'T')}:00Z`) + 8 * 3600e3) : 1e15);
    if (!raw.length || !sd.length || age(raw[raw.length - 1]) > 36 * 3600e3) throw new Error('no data');
    const tbNow = age(tb[tb.length - 1]) <= 3 * 3600e3;
    // the sensor's newest readings can't be right: show the last one that can be, say so, and leave its changes out
    const last = sd[sd.length - 1], newest = raw[raw.length - 1], stuck = age(last) - age(newest) > 2.5 * 3600e3,
      // or it has been jumping about today (4 or more readings that can't be right): the depth may hold, but a gain of an inch or two means nothing
      wild = raw.filter((v) => age(v) - age(newest) <= 24 * 3600e3 && !sd0.includes(v)).length, depthBad = stuck || wild >= 4, tooOld = age(last) > 4 * 864e5;
    const lastAt = fmtIn(Date.now() - age(last), F.tz || 'America/Los_Angeles', { weekday: 'short', hour: 'numeric' });
    const back = (arr, h) => { const tl = new Date(arr[arr.length - 1].date.replace(' ', 'T')).getTime(); return arr.slice().reverse().find((v) => new Date(v.date.replace(' ', 'T')).getTime() <= tl - h * 3600e3); };
    const d24 = back(sd, 24), d72 = back(sd, 72);
    const ch = (a) => (a && !depthBad ? last.value - a.value : null);
    const sign = (v) => (v == null ? '–' : `${v > 0 ? '+' : ''}${v} in`);
    const dE = st.e - (current.elevFt || hero.elevFt || st.e);
    const far = st.d > 8 || Math.abs(dE) > 600 ? `${Math.round(st.d * 0.621)} mi away and ${Math.abs(dE).toLocaleString()} ft ${dE > 0 ? 'higher' : 'lower'} than this spot, so it is only a rough guide` : '';
    const wch = (h) => { const a = we.length ? back(we, h) : null; return a ? Math.round((we[we.length - 1].value - a.value) * 10) / 10 : null; };
    const c24 = ch(d24), c72 = ch(d72);
    F.snotel = { far, d: st.d, dE, name: st.n, elev: st.e, depth: tooOld ? null : last.value, d24: c24, d72: c72, depthBad, depthAt: depthBad ? lastAt : '', w24: wch(24), w72: wch(72), temp: tbNow ? tb[tb.length - 1].value : null, at: last.date }; pass3d?.ground();
    // What is falling, measured: the gauge's water over the last 6 hours plus the change in snow depth
    const pr = el('PREC');
    if (pr.length > 6 && age(pr[pr.length - 1]) <= 4 * 3600e3 && st.d < 10 && Math.abs(st.e - (current.elevFt || hero.elevFt || st.e)) <= 600) {
      const p6 = back(pr, 6), s6 = back(sd, 6);
      const wat = p6 ? Math.round((pr[pr.length - 1].value - p6.value) * 100) / 100 : null;
      const dep = s6 && !depthBad ? last.value - s6.value : null;
      const tNow = F.snotel.temp;
      if (wat != null) {
        // Depth sensors wobble by about an inch, and rain soaks into the pack, so a +1 in reading in rain is noise.
        // Snow needs a depth gain that fits the water (3:1 or more), or a sensor at or below freezing.
        const T = tNow == null ? 34 : tNow, fits = dep != null && dep >= Math.max(2, 3 * wat);
        const type = wat < 0.05 ? (dep >= 2 && T <= 36 ? 'snow' : 'dry')
          : T >= 37 ? (fits ? 'mix' : 'rain')
          : T <= 32 || fits ? 'snow'
          : dep != null && dep > 0 && T <= 34 ? 'mix' : T >= 35 ? 'rain' : 'mix';
        F.obsNow = { type, wat, dep, station: st.n, elev: st.e, at: pr[pr.length - 1].date };
      }
    }
    srcNote(`SNOTEL ${st.n} snow sensor`, null, `Last reading ${last.date} (station local time)`);
    if (tbNow && st.d < 10 && Math.abs(st.e - (current.elevFt || hero.elevFt || st.e)) <= 800) setTemp(tb[tb.length - 1].value, `SNOTEL sensor, ${st.n} (${st.e.toLocaleString()} ft), ${ago(Date.now() - age(tb[tb.length - 1]))}`, 3);
    drawHero();
    set('s-obs', `<div class="obs">
        <div><span class="k">On the ground</span><b>${tooOld ? '–' : `${esc(last.value)} in`}</b>${depthBad && !tooOld ? `<span class="small muted">${esc(lastAt)}</span>` : ''}</div>
        <div><span class="k">Last 24 h</span><b>${esc(sign(c24))}</b></div>
        <div><span class="k">Last 3 days</span><b>${esc(sign(c72))}</b></div>
        ${we.length ? `<div><span class="k">Water in snow</span><b>${esc(we[we.length - 1].value)} in</b></div>` : ''}
      </div>
      ${depthBad ? `<p class="note">The depth sensor is misreading. ${!stuck ? `${wild} of its readings in the last 24 hours can't be right, so the depth is the last believable one, from ${esc(lastAt)}` : `Its newest number, ${esc(newest.value)} in, doesn't fit the ${we.length ? `${esc(we[we.length - 1].value)} in of water it weighs` : 'readings before it'}${tooOld ? ', and it has been wrong for days, so no depth is shown' : `, so this is its last believable reading, from ${esc(lastAt)}`}`}. Changes in depth are left out until it recovers. The water in the snow is still reliable.</p>` : ''}
      <p class="small">Measured by the <b>${esc(st.n)}</b> SNOTEL sensor (${esc(st.e.toLocaleString())} ft, ${esc(Math.round(st.d * 0.621))} mi away), last reading ${esc(newest.date)}. Changes show settling as well as new snow, so a drop doesn't always mean melting.</p>
      ${far ? `<p class="small"><b>Note:</b> this sensor is ${esc(far)}.</p>` : ''}
      <p class="small muted">Hourly sensor data is provisional (not yet checked by NRCS), and gauges catch 20–50% less snow than falls in strong wind.</p>`);
  } catch {
    if (t === token) miss('sensor', 'the snow sensor', 'https://www.nrcs.usda.gov/wps/portal/wcc/home/', true);
    if (t === token) set('s-obs', fail('the SNOTEL snow sensor', 'https://www.nrcs.usda.gov/programs-initiatives/sswsf-snow-survey-and-water-supply-forecasting-program'));
  }
}

// ---------- avalanche: the official forecast in full ----------
function inPoly(x, y, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}
const DANGER = ['No rating', 'Low', 'Moderate', 'Considerable', 'High', 'Extreme'];
const DCOL = ['#c9cfcc', '#50b848', '#fff200', '#f7941e', '#ed1c24', '#231f20'];
const DINK = ['#333', '#fff', '#111', '#111', '#fff', '#fff'];
const BANDS = [['upper', 'Above treeline'], ['middle', 'Near treeline'], ['lower', 'Below treeline']];
const ASPECTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const untag = (h) => String(h || '').replace(/<\/p>\s*<p>/g, '\n\n').replace(/<br\s*\/?>/g, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"').trim();

// The classic avalanche rose: 8 aspects, 3 rings (inner = above treeline, outer = below treeline)
function rose(cells) {
  const cx = 50, cy = 50, R = [16, 31, 46];
  const pt = (r, a) => `${(cx + r * Math.sin(a)).toFixed(2)} ${(cy - r * Math.cos(a)).toFixed(2)}`;
  let out = '';
  ASPECTS.forEach((asp, i) => {
    const a0 = (i - 0.5) * Math.PI / 4, a1 = (i + 0.5) * Math.PI / 4;
    BANDS.forEach(([band], j) => {
      const r0 = j === 0 ? 0 : R[j - 1], r1 = R[j];
      const on = cells.has(`${asp} ${band}`);
      const d = r0 === 0 ? `M${cx} ${cy}L${pt(r1, a0)}A${r1} ${r1} 0 0 1 ${pt(r1, a1)}Z`
        : `M${pt(r0, a0)}L${pt(r1, a0)}A${r1} ${r1} 0 0 1 ${pt(r1, a1)}L${pt(r0, a1)}A${r0} ${r0} 0 0 0 ${pt(r0, a0)}Z`;
      out += `<path d="${d}" fill="${on ? 'var(--rose-on)' : 'var(--rose-off)'}" stroke="var(--card)" stroke-width="1.2"><title>${asp} ${{ upper: 'above treeline', middle: 'near treeline', lower: 'below treeline' }[band]}${on ? '' : ' (not listed)'}</title></path>`;
    });
  });
  const lab = (t, x, y) => `<text x="${x}" y="${y}" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor">${t}</text>`;
  return `<svg class="rose" viewBox="-8 -8 116 124" role="img" aria-label="${esc([...cells].join(', ') || 'no aspects listed')}">${out}${lab('N', 50, -1)}${lab('E', 104, 53)}${lab('S', 50, 104)}${lab('W', -4, 53)}</svg>`;
}

async function avyForecast(p) {
  let usDown = false;
  // US centers (avalanche.org): find the zone, then read its full forecast
  try {
    const d = await avyLayer();
    const polysOf = (g) => (!g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);
    let f = d.features.find((z) => polysOf(z.geometry).some((rings) => inPoly(p.lon, p.lat, rings)));
    let away = 0;
    if (!f) {
      let min = 20;
      // true distance to the nearest edge of each zone outline (flat-earth math is fine at this range)
      const kx = 111.32 * Math.cos(p.lat * Math.PI / 180), ky = 110.57;
      const segKm = ([ax, ay], [bx, by]) => { const x1 = (ax - p.lon) * kx, y1 = (ay - p.lat) * ky, x2 = (bx - p.lon) * kx, y2 = (by - p.lat) * ky, dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
        const u = L2 ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / L2)) : 0; return Math.hypot(x1 + u * dx, y1 + u * dy); };
      for (const z of d.features) for (const rings of polysOf(z.geometry)) for (const r of rings) for (let i = 1; i < r.length; i++) {
        if (Math.abs(r[i][1] - p.lat) > 0.4 || Math.abs(r[i][0] - p.lon) > 0.55) continue;
        const k = segKm(r[i - 1], r[i]);
        if (k < min) { min = k; f = z; }
      }
      away = f ? (min * 0.621 < 1 ? 'less than 1' : Math.round(min * 0.621)) : 0;
    }
    if (f) {
      const a = f.properties;
      const near = d.features.filter((z) => polysOf(z.geometry).some((rings) => rings[0].some(([lo, la], i) => i % 4 === 0 && km(p.lat, p.lon, la, lo) < 140)));
      const warn = a.warning && (a.warning.product || a.warning.type) ? untag(a.warning.product?.bottom_line || a.warning.product?.hazard_discussion || a.warning.type || '') : '';
      // with no rating here, the closest zone that has one (within about 40 mi)
      let nearRated = null;
      if (!(a.danger_level > 0)) {
        let mn = 65;
        for (const z of d.features) {
          if (!(z.properties.danger_level > 0) || z.properties.off_season) continue;
          for (const rings of polysOf(z.geometry)) for (const [lo, la] of rings[0]) { const k = km(p.lat, p.lon, la, lo); if (k < mn) { mn = k; nearRated = { name: z.properties.name, center: z.properties.center, level: z.properties.danger_level, mi: Math.round(k * 0.621) }; } }
        }
      }
      const base = { zone: a.name, center: a.center, link: a.link || a.center_link, away, offSeason: a.off_season, travel: a.travel_advice, zoneF: f, zones: near, warn, nearRated };
      try {
        const x = await getJSON(`https://api.avalanche.org/v2/public/product?type=forecast&center_id=${encodeURIComponent(a.center_id)}&zone_id=${encodeURIComponent(f.id)}`);
        if (!x?.danger?.length) throw new Error('no ratings');
        const exp = new Date(x.expires_time).getTime();
        const tz = (await P.point)?.properties?.timeZone || 'America/Los_Angeles';
        const day0 = exp - 3 * 3600e3;
        const days = x.danger.map((r) => ({ label: fmtIn(r.valid_day === 'current' ? day0 : day0 + 864e5, tz, { weekday: 'long' }), upper: r.upper || 0, middle: r.middle || 0, lower: r.lower || 0 }));
        const problems = (x.forecast_avalanche_problems || []).sort((m, n) => m.rank - n.rank).map((m) => ({
          name: m.name, likelihood: m.likelihood, size: (m.size || []).length ? `Size ${[...new Set(m.size)].join('–')}` : '',
          cells: new Set(m.location || []), text: untag(m.discussion).slice(0, 900), what: untag(m.problem_description).slice(0, 500),
          icon: m.icon ? String(m.icon).replace(/^http:/, 'https:') : '',
        }));
        const media = (x.media || []).filter((m) => m.type === 'image' && m.url?.medium).slice(0, 8)
          .map((m) => ({ src: m.url.medium, big: m.url.large || m.url.original, title: /\.(jpe?g|png|heic)$/i.test(untag(m.title)) ? '' : untag(m.title), cap: untag(m.caption).slice(0, 220) }));
        return { ...base, source: 'avalanche.org', issued: new Date(x.published_time).getTime(), expires: exp, author: x.author, days, problems,
          bottom: untag(x.bottom_line), discussion: untag(x.hazard_discussion), media, wxd: untag(x.weather_discussion === 'None' ? '' : x.weather_discussion) };
      } catch {
        return { ...base, source: 'avalanche.org', days: [{ label: 'Today', upper: a.danger_level, middle: null, lower: null, only: true }], problems: [] };
      }
    }
  } catch { usDown = true; }
  // Canada (Avalanche Canada)
  if (p.lat > 48.3) {
    const d = await getJSON(`https://api.avalanche.ca/forecasts/en/products/point?lat=${p.lat}&long=${p.lon}`);
    const r = d.report;
    const lv = (b) => ({ low: 1, moderate: 2, considerable: 3, high: 4, extreme: 5 }[b?.rating?.value] || 0);
    const elevMap = { alpine: 'upper', treeline: 'middle', 'below treeline': 'lower' };
    const list = (s) => String(s || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    return {
      source: 'Avalanche Canada', zone: r.title, center: 'Avalanche Canada', link: d.url, away: 0,
      issued: new Date(r.dateIssued).getTime(), expires: new Date(r.validUntil).getTime(), author: r.forecaster,
      days: (r.dangerRatings || []).map((x) => ({ label: x.date?.display || '', upper: lv(x.ratings?.alp), middle: lv(x.ratings?.tln), lower: lv(x.ratings?.btl) })),
      problems: (r.problems || []).map((m) => {
        const fac = (k) => (m.factors || []).find((x) => x.type?.value === k)?.graphic?.alt || '';
        const els = list(fac('elevation')).map((e) => elevMap[e]).filter(Boolean), asp = list(fac('aspect'));
        return { name: m.type?.display, likelihood: fac('likelihood').trim().toLowerCase(), size: fac('expectedSize').trim() ? `Size ${fac('expectedSize').trim()}` : '',
          cells: new Set(asp.flatMap((x) => els.map((e) => `${x} ${e}`))), text: untag(m.comment) };
      }),
      bottom: untag(r.highlights), discussion: untag((r.summaries || []).map((x) => `<p><b>${x.type?.display}</b></p>${x.content}`).join('')),
    };
  }
  if (usDown) throw new Error('avalanche.org did not answer'); // not the same as "no center covers this spot"
  return null;
}

async function loadAvy(p, t) {
  let a;
  try { a = await avyForecast(p); } catch { a = undefined; }
  if (t !== token) return;
  if (a === undefined) { miss('avy', 'the avalanche forecast', 'https://avalanche.org/', true); set('s-avy', fail('the avalanche forecast', 'https://avalanche.org/')); return; }
  if (!a) { set('s-avy', '<p class="muted">No avalanche center forecasts this spot.</p>'); return; }
  avyLink = [`${a.center}: ${a.zone}`, a.link]; drawLinks();
  const today = a.days[0] || {};
  const top = Math.max(today.upper || 0, today.middle || 0, today.lower || 0);
  F.avy = { level: top, name: a.zone, away: a.away };
  srcNote(`${a.center} avalanche forecast`, a.issued || null, a.expires && Date.now() > a.expires ? 'Expired: the next forecast is not out yet.' : '');
  const chip = (v) => `<span class="dchip" style="background:${DCOL[v || 0]};color:${DINK[v || 0]}">${v ? `${v}<i> · </i><span>${DANGER[v]}</span>` : 'No rating'}</span>`;
  const expired = a.expires && Date.now() > a.expires;
  const when = (ms) => fmtTime(ms);
  set('s-avy', `
    ${a.offSeason ? '<p class="note">This center is in its off season, so there is no daily forecast.</p>' : !top ? '<p class="note">This zone has no danger rating today. Some centers, like the Southern Oregon exchange, publish only general advice, so there is no rated avalanche forecast for this spot. Read their notes below.</p>' : ''}
    ${expired ? `<p class="note warn">This forecast expired ${esc(ago(a.expires))}. The new one usually comes out in the evening; the ratings below may be out of date.</p>` : ''}
    ${a.away ? `<p class="note">This spot is ${a.away === 'less than 1' ? 'less than 1 mi' : `about ${esc(a.away)} mi`} outside the ${esc(a.zone)} zone, the nearest one, so use it as a rough guide.</p>` : ''}
    ${!top && !a.offSeason && a.nearRated ? `<p class="note">The nearest rated zone is <b>${esc(a.nearRated.name)}</b> (${esc(a.nearRated.center)}), about ${esc(a.nearRated.mi)} mi away: <b>${a.nearRated.level} · ${esc(DANGER[a.nearRated.level])}</b> today. Snow and terrain change over that distance, so treat it as a hint, not this spot's rating.</p>` : ''}
    <div class="avyhead">
      <div class="avybig" style="background:${DCOL[top]};color:${DINK[top]}"><b>${top || '–'}</b><span>${esc(DANGER[top])}</span></div>
      <div><p class="avyzone">${esc(a.zone)}</p><p class="small muted">${esc(a.center)}${a.author && a.author !== a.center ? ` · ${esc(a.author)}` : ''}${a.issued ? ` · issued ${esc(when(a.issued))}` : ''}${a.expires ? ` · ${expired ? 'expired' : 'valid until'} ${esc(when(a.expires))}` : ''}</p></div>
    </div>
    ${today.only ? '' : `<table class="dtab"><thead><tr><th></th>${a.days.map((d) => `<th>${esc(d.label)}</th>`).join('')}</tr></thead><tbody>
      ${BANDS.map(([k, n]) => `<tr><th>${n}</th>${a.days.map((d) => `<td>${chip(d[k])}</td>`).join('')}</tr>`).join('')}</tbody></table>`}
    ${a.bottom ? `<div class="bline"><h3>Bottom line</h3>${a.bottom.split(/\n\n/).map((x) => `<p>${esc(x)}</p>`).join('')}</div>` : a.travel ? `<p>${esc(a.travel)}</p>` : ''}
    ${top ? `<div class="scale"><b>What ${top} (${esc(DANGER[top])}) means</b><p class="small">${esc(SCALE[top][0])}</p><p class="small muted">${esc(SCALE[top][1])}</p></div>` : ''}
    ${a.warn ? `<p class="note warn"><b>Avalanche warning.</b> ${esc(a.warn.slice(0, 300))}</p>` : ''}
    ${a.problems.length ? `<h3 class="avysub">Avalanche problems <span class="small muted">where and how big</span></h3><div class="probs">${a.problems.map((m, i) => `<div class="prob">
        ${rose(m.cells)}
        <div><p class="pn">${m.icon ? `<img class="picon" src="${esc(m.icon)}" alt="" loading="lazy">` : ''}${i + 1}. ${esc(m.name)}</p>
        <p class="small">${esc([m.likelihood && m.likelihood[0].toUpperCase() + m.likelihood.slice(1), m.size].filter(Boolean).join(' · '))}</p>
        <p class="small muted">${esc(roseWords(m.cells))}</p>
        ${m.text || m.what ? `<details><summary class="small">Details</summary>${m.text ? `<p class="small">${esc(m.text)}</p>` : ''}${m.what ? `<p class="small muted"><b>What a ${esc(m.name.toLowerCase())} is:</b> ${esc(m.what)}</p>` : ''}</details>` : ''}</div></div>`).join('')}</div>
      <p class="small muted">Colored sectors on each rose are the slopes where the problem exists: the direction a slope faces (north at top), and its elevation (center ring above treeline, middle near treeline, outer ring below). Sizes run 1 (harmless to people) to 5 (could destroy a village); size 2 can bury or kill a person.</p>` : ''}
    <h3 class="avysub">Map <span class="small muted">forecast zones by today's danger, and steep slopes</span></h3>
    <div id="avymap" class="avymap"></div>
    <div class="rlegend small">${[1, 2, 3, 4, 5].map((v) => `<span><i style="background:${DCOL[v]}"></i>${v} ${DANGER[v]}</span>`).join('')}</div>
    <div class="rlegend small"><b>Steep slopes</b>${SLOPE_KEY.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('')}<span class="muted">${a.source === 'Avalanche Canada' ? 'US only: the USGS elevation model stops at the border' : 'shown when zoomed in'}</span></div>
    <p class="small muted">Most avalanches start on slopes of 30 to 45 degrees, and they run out far below onto flatter ground, so stay off and out from under the colored slopes that face the directions on the roses. Slope angles from the USGS 10 m elevation model: a guide, not a substitute for checking the slope you are on.</p>
    <div id="avywx"></div>
    ${a.media?.length ? `<h3 class="avysub">Field photos <span class="small muted">from forecasters and observers</span></h3><div class="avyph">${a.media.map((m) => `<a href="${esc(m.big)}" target="_blank" rel="noopener"><img src="${esc(m.src)}" alt="${esc(m.title || 'Avalanche photo')}" loading="lazy"><span class="small">${esc(m.title || '')}${m.cap ? `<br><span class="muted">${esc(m.cap)}</span>` : ''}</span></a>`).join('')}</div>` : ''}
    ${a.wxd ? `<details><summary>Mountain weather discussion</summary>${a.wxd.split(/\n\n/).map((x) => `<p class="small">${esc(x)}</p>`).join('')}</details>` : ''}
    ${a.discussion ? `<details><summary>Forecaster's discussion</summary>${a.discussion.split(/\n\n/).map((x) => `<p class="small">${esc(x)}</p>`).join('')}</details>` : ''}
    <p class="small muted">This is about backcountry slopes (skiing, snowshoeing, sno-parks), not the plowed highway. Read the <a href="${esc(a.link)}" target="_blank" rel="noopener">full forecast</a> before you go out.</p>`);
  AVY = a; drawAvyWx();
  drawAvyMap(p, a).catch((e) => {  const b = document.getElementById('avymap'); if (b) b.innerHTML = '<p class="muted small">The map could not load.</p>'; });
}
// the North American Public Avalanche Danger Scale, in its own words: travel advice, then likelihood and size
const SCALE = [null,
  ['Generally safe avalanche conditions. Watch for unstable snow on isolated terrain features.', 'Natural and human-triggered avalanches unlikely. Small avalanches in isolated areas or extreme terrain.'],
  ['Heightened avalanche conditions on specific terrain features. Evaluate snow and terrain carefully; identify features of concern.', 'Natural avalanches unlikely; human-triggered avalanches possible. Small avalanches in specific areas, or large avalanches in isolated areas.'],
  ['Dangerous avalanche conditions. Careful snowpack evaluation, cautious route-finding and conservative decision-making essential.', 'Natural avalanches possible; human-triggered avalanches likely. Small avalanches in many areas, or large avalanches in specific areas, or very large avalanches in isolated areas.'],
  ['Very dangerous avalanche conditions. Travel in avalanche terrain not recommended.', 'Natural avalanches likely; human-triggered avalanches very likely. Large avalanches in many areas, or very large avalanches in specific areas.'],
  ['Avoid all avalanche terrain.', 'Natural and human-triggered avalanches certain. Large to very large avalanches in many areas.']];
const SLOPE_KEY = [['#ffe600', '27–30°'], ['#ff9600', '30–35°'], ['#eb281e', '35–45°'], ['#9628c8', '45°+']];
let AVY = null, amap = null;
// the rose in words: "all aspects, all elevations" or "N, NE, E above and near treeline"
function roseWords(cells) {
  if (!cells.size) return 'No aspects listed.';
  const ab = { north: 'N', northeast: 'NE', east: 'E', southeast: 'SE', south: 'S', southwest: 'SW', west: 'W', northwest: 'NW' };
  const bandName = { upper: 'above treeline', middle: 'near treeline', lower: 'below treeline' };
  const byBand = BANDS.map(([b]) => [b, ASPECTS.filter((x) => cells.has(`${x} ${b}`))]).filter(([, l]) => l.length);
  const same = byBand.every(([, l]) => l.join() === byBand[0][1].join());
  const asp = (l) => (l.length === 8 ? 'all aspects' : l.map((x) => ab[x]).join(', ') + ' facing');
  if (same) return `${asp(byBand[0][1])[0].toUpperCase()}${asp(byBand[0][1]).slice(1)}, ${byBand.length === 3 ? 'all elevations' : byBand.map(([b]) => bandName[b]).join(' and ')}.`;
  return byBand.map(([b, l]) => `${bandName[b][0].toUpperCase()}${bandName[b].slice(1)}: ${asp(l)}`).join('. ') + '.';
}
// Avalanche weather at this spot, from the same forecast and sensors as the rest of the page
function drawAvyWx() {
  const el = document.getElementById('avywx');
  if (!el || !AVY) return;
  const hrs = (F.hours || []).slice(0, 24);
  if (!hrs.length) { el.innerHTML = ''; return; }
  const comp = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], c8 = (deg) => comp[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
  const snow24 = hrs.reduce((a, h) => a + (h.snowAll ?? h.snow ?? 0), 0), rate = Math.max(0, ...hrs.map((h) => h.snowAll ?? h.snow ?? 0));
  const gust = Math.max(0, ...hrs.map((h) => h.gust || 0)), wind = Math.max(0, ...hrs.map((h) => h.wind || 0));
  const windy = hrs.filter((h) => (h.wind || 0) >= 10 && h.dir != null);
  let from = null;
  if (windy.length) { const x = windy.reduce((a, h) => a + h.wind * Math.sin(h.dir * Math.PI / 180), 0), y = windy.reduce((a, h) => a + h.wind * Math.cos(h.dir * Math.PI / 180), 0); from = (Math.atan2(x, y) * 180 / Math.PI + 360) % 360; }
  const temps = hrs.map((h) => h.temp).filter((v) => v != null), tLo = Math.min(...temps), tHi = Math.max(...temps);
  const rainOn = hrs.some((h) => h.type === 'rain' || h.type === 'mix') && (F.snotel?.depth > 0 || snow24 > 0 || (F.elev || 0) > 3000);
  const lvHi = Math.max(...hrs.map((h) => h.level ?? -1e9));
  const past = F.snotel && !F.snotel.far && F.snotel.d72 != null && F.snotel.d24 != null ? `${F.snotel.d24 > 0 ? '+' : ''}${F.snotel.d24} in in 24 h, ${F.snotel.d72 > 0 ? '+' : ''}${F.snotel.d72} in in 3 days at ${F.snotel.name} (snow depth change; settling counts too)` : '';
  const flags = [];
  if (snow24 >= 12 || rate >= 1) flags.push(`Heavy snow loading: ${inch(snow24)} in in 24 h${rate >= 1 ? `, up to ${inch(rate)} in an hour` : ''}. Storm slabs build fast.`);
  if ((gust >= 30 || wind >= 18) && from != null && (snow24 >= 1 || (F.snotel?.d72 || 0) >= 3)) flags.push(`Wind from the ${c8(from)} (gusts to ${Math.round(gust)} mph) with new snow to move: wind slabs likely on ${c8(from + 180)}-facing slopes and below ridges.`);
  if (rainOn) flags.push('Rain or wet snow on the snowpack: wet avalanches and weak, heavy surface snow.');
  if (tHi >= 34 && snow24 < 1 && (F.snotel?.d72 || 0) >= 3) flags.push(`Warming to ${Math.round(tHi)}°F on recent snow: wet loose avalanches on sun-facing and lower slopes.`);
  el.innerHTML = `<h3 class="avysub">Avalanche weather here <span class="small muted">next 24 hours, at ${esc((F.elev || current?.elevFt || '').toLocaleString())} ft</span></h3>
    <div class="obs">
      <div><span class="k">New snow</span><b>${inch(snow24)} in</b></div>
      <div><span class="k">Wind</span><b>${from != null ? `${c8(from)} ` : ''}${Math.round(wind)} mph</b><span class="small muted"> gusts ${Math.round(gust)}</span></div>
      <div><span class="k">Temperature</span><b>${Math.round(tLo)} to ${Math.round(tHi)}°F</b></div>
      ${lvHi > -1e9 ? `<div><span class="k">Snow level, highest</span><b>${lvHi < 1000 ? 'below 1,000 ft' : `${(Math.round(lvHi / 100) * 100).toLocaleString()} ft`}</b></div>` : ''}
    </div>
    ${past ? `<p class="small">Measured: ${esc(past)}.</p>` : ''}
    ${flags.length ? `<ul class="flags">${flags.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : '<p class="small muted">No weather red flags in the next 24 hours (heavy snow, strong wind with snow to move, rain on snow, or warming on new snow). The snowpack can still be unstable: go by the danger rating.</p>'}
    <p class="small muted">Model forecast for this spot. Ridgetop winds are usually stronger than this, and wind direction is the main clue to where wind slabs form.</p>`;
}
async function drawAvyMap(p, a) {
  const box = document.getElementById('avymap');
  if (!box) return;
  await loadLeaflet();
  if (amap) { amap.remove(); amap = null; }
  amap = L.map(box, { scrollWheelZoom: false, dragging: !L.Browser.mobile, maxZoom: 15 }).setView([p.lat, p.lon], 12);
  amap.attributionControl.setPrefix('');
  const usgs = (n) => L.tileLayer(`https://basemap.nationalmap.gov/arcgis/rest/services/${n}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 16, attribution: `Map: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS</a> · Zones: ${esc(a.source)}` });
  const topo = usgs('USGSTopo'), sat = usgs('USGSImageryOnly');
  (SET.map === 'sat' ? sat : topo).addTo(amap);
  // slope angle shading from the USGS 3DEP elevation model, drawn by its server for each tile
  const rr = JSON.stringify({ rasterFunction: 'Colormap', rasterFunctionArguments: { Colormap: [[1, 255, 230, 0], [2, 255, 150, 0], [3, 235, 40, 30], [4, 150, 40, 200]],
    Raster: { rasterFunction: 'Remap', rasterFunctionArguments: { InputRanges: [27, 30, 30, 35, 35, 45, 45, 90], OutputValues: [1, 2, 3, 4], AllowUnmatched: false, Raster: { rasterFunction: 'Slope Degrees' } } } } });
  const Slope = L.TileLayer.extend({ getTileUrl(c) {
    const W = 20037508.342789244, sz = 2 * W / 2 ** c.z, x0 = -W + c.x * sz, y1 = W - c.y * sz;
    return `https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?bbox=${x0},${y1 - sz},${x0 + sz},${y1}&bboxSR=3857&imageSR=3857&size=256,256&format=png&transparent=true&f=image&renderingRule=${encodeURIComponent(rr)}`;
  } });
  const slope = new Slope('', { minZoom: 11, maxZoom: 16, opacity: 0.6, attribution: 'Slopes: USGS 3DEP' });
  const zones = L.layerGroup();
  const zoneStyle = (z) => { const lv = z.properties.danger_level; return { color: z === a.zoneF ? '#111' : '#444', weight: z === a.zoneF ? 2.5 : 1, fillColor: lv > 0 ? DCOL[lv] : '#9aa3a0', fillOpacity: lv > 0 ? 0.35 : 0.15 }; };
  for (const z of a.zones || []) {
    const lv = z.properties.danger_level;
    L.geoJSON(z, { style: () => zoneStyle(z) }).bindTooltip(`<b>${esc(z.properties.name)}</b><br>${lv > 0 ? `${lv} ${DANGER[lv]}` : 'No rating'} · ${esc(z.properties.center_id)}`, { sticky: true }).addTo(zones);
  }
  zones.addTo(amap); slope.addTo(amap);
  L.control.layers({ Topo: topo, Satellite: sat }, { 'Danger zones': zones, 'Steep slopes': slope }, { position: 'topright' }).addTo(amap);
  L.circleMarker([p.lat, p.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#1d4ed8', fillOpacity: 1 }).bindTooltip(esc(p.name || 'This spot')).addTo(amap);
  // start on this spot close enough to see the steep slopes; zoom out for the zones. Zones tint lightly when zoomed in, so the slopes read
  const tint = () => { const zin = amap.getZoom() >= 11; zones.eachLayer((g) => g.setStyle({ fillOpacity: zin ? 0.1 : 0.4 })); };
  amap.on('zoomend', tint); tint();
  onResize(() => amap && amap.invalidateSize()).observe(box);
}

// ---------- road rating: 0 = dry road, 10 = closed ----------
// A translation of the DOT crews' words plus current weather into one number. Not an official score.
// a rating without a crew report behind it is only an estimate: never call that road "Excellent"
const RATE_WORD = (sc) => (sc.est && sc.s < 10 ? 'Estimate only' : SCORE_WORD(sc.s));
const SCORE_WORD = (s) => (s >= 10 ? 'Closed' : s >= 8 ? 'Very poor' : s >= 6 ? 'Poor' : s >= 3 ? 'Fair' : s >= 2 ? 'Good' : 'Excellent');
// a later hour or day has only a forecast behind it
const FC_WORD = (s) => (s < 2 ? 'Looks clear' : SCORE_WORD(s));
const SCORE_COL = ['#2e9d5b', '#46a85a', '#8cbf3f', '#c2c62f', '#f2c40f', '#f6a313', '#f2820f', '#ea5a12', '#d9361a', '#b81d1d', '#7a0f14'];
// ---------- one rating for everyone ----------
// Each device used to work out its own number, and they came apart: a forecast that failed to load on one, a saved place
// showing only the crew report on another. The GitHub job now works it out once for every built-in place (data/ratings.json)
// and all devices, the place chips and the iPhone widget show that one. A device falls back to its own only when the shared
// number is old, the place isn't in the list, or the crews have changed their report since.
const RATE_MAX = 80 * 60e3;
let RATES = null;
const wsig = (a) => [a.RoadCondition, a.PublicMessage1, a.PublicMessage2].map((x) => String(x || '').trim()).join('|');
async function loadRates() {
  if (RATE) return null;
  try { const d = await cached('rates', 60e3, () => getJSON(`data/ratings.json?t=${Math.floor(Date.now() / 60e3)}`)); if (d?.places) RATES = d; } catch {} // quiet: the rating is then worked out on this device
  return RATES;
}
const sharedRate = (id) => { const x = RATES && Date.now() - RATES.at < RATE_MAX ? RATES.places[id] : null; return x && !(x.until <= Date.now()) ? { ...x, at: RATES.at } : null; };
function roadScore() {
  const sh = current && sharedRate(current.id), live = roadScore0();
  if (!sh) return live;
  const shut = !!F.closureNearby || F.road?.g === 4;
  if ((F.wsig != null && F.wsig !== sh.w) || (shut && sh.s < 10) || (sh.s === 10 && !shut && F.waOK) || (sh.why?.includes(SENSOR_LOST) && !missed('sensor'))) return live;
  // the shared number can be half an hour old: high black ice risk right now still counts
  if (sh.s < 3 && live && blackIce()?.lvl === 'High') return { s: 3, est: sh.est, base: live.base ?? sh.base, why: live.s === 3 ? live.why : [...(sh.why || []), 'Black ice risk is high (see the Black ice card): at least 3.'], at: sh.at };
  const same = live?.s === sh.s;
  return { s: sh.s, est: sh.est, base: live && (same || !sh.est) ? live.base : sh.base, why: same ? live.why : sh.why, text: same ? live.text : sh.text, at: sh.at };
}
// Today's rating with no crew report: the forecast, but never forgetting the snow that already fell. Fresh snow in the last
// three days with the air still near freezing, or a snowpack with freezing nights, means the road may not be clear.
function estToday() {
  const d0 = F.hours?.length ? theDays()[0] : null; if (!d0) return null;
  const sn = nearSnow();
  // hours that are over drop out of the forecast, but what fell in them is still on the road (until Jan 2 2027 a road went from
  // "a little snow: 4" to "dry: 0" as the hour passed). Not if the sensor here measured nothing.
  const none = F.obsNow && F.obsNow.wat < 0.05 && !(F.obsNow.dep >= 1), past = none ? [] : (F.past || []).filter((h) => h.t < d0.hs[0].t);
  const s6 = snowIn(past.filter((h) => h.t >= Date.now() - 7 * 3600e3)), s24 = snowIn(past);
  const d = { ...d0, snow: d0.snow + s6, prevSnow: d0.prevSnow + s24, prevWet: d0.prevWet || s24 >= 0.3 || past.reduce((a, h) => a + (h.rain || 0), 0) >= 0.1 };
  const e = dayScore(d); if (s6 >= 0.1) e.why = [`${inch(s6)} in of snow fell here in the last 6 hours (model estimate), and it still counts.`, ...e.why];
  const T = tempNow(), cold = d.hi <= 36 || (T != null && T <= 34);
  if (sn && cold && e.s < 4 && (sn.d72 >= 3 || sn.w72 >= 0.4)) return { s: 4, text: 'Snow from the last few days may still be on the road. Carry chains.', why: [`It snowed at the ${sn.name} sensor in the last 3 days${sn.d72 >= 3 ? ` (+${sn.d72} in)` : ''} and it is still near freezing, so snow or ice may still be on the road: at least 4.`] };
  if (sn && e.s < 2 && sn.depth >= 6 && d.lo <= 31) return { s: 2, text: 'Mostly dry, but melt from the snow on the ground can refreeze. Watch for black ice early and late.', why: [`${sn.depth} in of snow on the ground and below freezing at the coldest: melt can refreeze on the road: at least 2.`] };
  return e;
}
// the crews' words about the surface, as a number
function surface(pave, wetNow, raw = pave) {
  // "black ice" / "spots of ice" means patches, not an iced-over road: serious, but not the same as solid ice
  if (PATCHY_ICE(pave)) return { s: 6, why: `Crews report patches of ice (${pave}): 6.` };
  if (/ice|icy/.test(pave)) return { s: 8, why: `Crews report ice (${pave}): 8.` };
  if (/packed|compact/.test(pave)) return { s: 6, why: `Crews report packed or compact snow: 6.` };
  if (SNOWY_SLUSH(pave)) return { s: 6, why: 'Crews report snow and slush on the road: 6.' };
  if (/winter driving/.test(pave) && !/slushy with/.test(pave)) return { s: 5, why: `Crews report winter driving conditions (${pave}): 5.` };
  if (/slippery sections/.test(pave) && !/slushy with/.test(pave)) return { s: 4, why: `Crews report slippery stretches (${pave}), which in winter means snow or ice in places: 4.` };
  if (SLUSH_SPOTS(pave) || /slushy sections/.test(pave)) return { s: 3, why: `Crews report slush only in places (${pave}): 3.` };
  if (/slush|breaking up/.test(pave)) return { s: 5, why: `Crews report slush: 5.` };
  if (/snow/.test(pave)) return { s: 6, why: `Crews report snow on the road: 6.` };
  if (/wet|water pooling/.test(pave)) return { s: 1, why: /water pooling/.test(pave) ? 'Water on the road: 1.' : 'Bare and wet road: 1.' };
  if (/dry/.test(pave)) return { s: 0, why: 'Bare and dry road: 0.' };
  if (/bare/.test(pave)) return { s: (wetNow ? 1 : 0), why: `Bare pavement${wetNow ? ', and rain or snow is falling, so likely wet' : ''}: ${wetNow ? 1 : 0}.` };
  if (!pave) return { s: (wetNow ? 1 : 0), why: `Pavement not reported, so going by the chain rule and the weather${wetNow ? ' (rain or snow falling: likely wet)' : ''}: ${wetNow ? 1 : 0}.` };
  return { s: 2, why: `Road reported as "${raw}": 2.` };
}
// what is on the road for later hours and days: the rating without its short-lived add-ons or, while it is closed, what crews last said is on it
const roadBase = () => (!F.score ? null : F.score.s < 10 ? F.score.base ?? F.score.s : F.road?.pave && !/closed/i.test(F.road.pave) ? surface(F.road.pave.toLowerCase(), false).s : null);
const SENSOR_LOST = 'The snow sensor couldn\'t be read, so new snow it may have measured isn\'t counted.';
function roadScore0() {
  const r = F.road, why = [];
  const hrs = (F.hours || []).slice(0, 3);
  let s = null, est = false, text; const tNow = tempNow();
  if (F.closureNearby) return { s: 10, why: [`Closure reported nearby: ${F.closureNearby.slice(0, 140)}`], est: false };
  // no DriveBC road report on this stretch says nothing about snow or ice (they only write one up when there is something), so use the forecast
  if (r && (r.pave || r.text) && !(r.src === 'DriveBC' && r.g !== 4)) {
    const pave = String(r.pave || '').toLowerCase(), rule = String(r.text || '').toLowerCase(), g = r.g;
    if (r.paveFrom) why.push(`No pavement report for this segment, so using the nearest crew report on the same highway: ${r.paveFrom.name}, ${r.paveFrom.mi} mi away, ${ago(r.paveFrom.at)}.`);
    if (g === 4 || /\bclosed\b/.test(pave)) return { s: 10, why: ['The road is reported closed.'], est: false };
    const wetNow = !!crewSky() || hrs.some((h) => h.type !== 'dry');
    { const x = surface(pave, wetNow, r.pave); s = x.s; why.push(x.why); }
    let cf = chainFloor(rule);
    if (g === 3 && cf.f < 3) cf = { f: 7, why: 'Chains are required: at least 7.' };
    if (cf.f && s < cf.f) { why.push(cf.why); s = cf.f; }
    const age = r.at ? Date.now() - r.at : 0;
    // ice reported in the cold of early morning often melts by midday: if it has warmed well above freezing since, ease off
    if (/ice|icy/.test(pave) && age >= 2 * 3600e3 && tNow != null && tNow >= 38 && !hrs.some((h) => h.type !== 'dry')) {
      s -= 2; why.push(`That report is from ${ago(r.at)}, and it has since warmed to ${Math.round(tNow)}°F with nothing falling, so much of the ice has probably melted (shaded spots can stay icy): -2.`); }
    if (age > 6 * 3600e3 && hrs.some((h) => h.type === 'snow')) { s += 1; why.push(`The report is ${ago(r.at)} and it is snowing now, so it is likely worse: +1.`); }
    // a day-old report no longer describes the road (or a feed has frozen): the forecast takes over, and until three days
    // the old report can only keep the rating higher, never lower. No forecast either means no rating.
    if (age > 24 * 3600e3) {
      const e = estToday(), old = s;
      if (!e) return null;
      est = true; why.length = 0;
      if (age < 72 * 3600e3 && old > e.s) why.push(`The last crew report is ${ago(r.at)}, so this is uncertain. It was ${old}, and the forecast alone gives ${e.s}: keeping the higher.`);
      else { s = e.s; text = e.text; why.push(`The last crew report is ${ago(r.at)}, too old to use, so this is estimated from today's forecast.`, ...e.why); }
    }
  } else if (F.allHours?.length) {
    const e = estToday();
    if (e) { s = e.s; text = e.text; est = true; why.push(F.oldRoad ? `The last crew report is from ${ago(F.oldRoad)}, too old to use, so this is estimated from today's forecast.` : roadLost() ? `Couldn't reach ${roadLost()} for the crew report, so this is estimated from today's forecast.` : 'No crew report here, so this is estimated from today\'s forecast.', ...e.why); }
  }
  if (s == null) return null;
  const iced = r && !est ? bareIce() : null;
  const base = Math.max(iced ? 3 : 0, Math.min(10, s)); // the road itself, before what only counts for the next few hours
  if (missed('sensor')) why.push(SENSOR_LOST);
  const snow3 = snowIn(hrs);
  if (snow3 >= 1) { s += 2; why.push(`Heavy snow in the next 3 hours (${inch(snow3)} in): +2.`); }
  else if (snow3 >= 0.3) { s += 1; why.push(`Snow falling in the next 3 hours (${inch(snow3)} in): +1.`); }
  const ice3 = hrs.reduce((a, h) => a + (h.ice || 0), 0);
  if (ice3 >= 0.05 && s < 8) { s = 8; why.push(`Freezing rain in the next 3 hours (about ${ice3.toFixed(2)} in of ice): at least 8.`); }
  else if (crewSky()?.w === 'freezing rain' && s < 7) { s = 7; why.push(`Crews report freezing rain (${crewSky().by}): at least 7.`); }
  else if (hrs.some((h) => h.fzra) && s < 7) { s = 7; why.push('Freezing rain or drizzle in the next 3 hours: at least 7.'); }
  if (F.obsNow?.type === 'snow' && snow3 < 0.3 && F.obsNow.dep >= 1) { s += 1; why.push(`The ${F.obsNow.station} sensor measured ${F.obsNow.dep} in of new snow in 6 hours: +1.`); }
  // ice risk means liquid water meeting a frozen road; falling snow is already counted above
  const liq = (h) => h.type === 'rain' || h.type === 'mix' || h.fzra, wetPave = /wet|slush|breaking up/i.test(r?.pave || ''), rainNow = /rain/.test(crewSky()?.w || '');
  if (F.surface != null && F.surface <= 32 && (wetPave || rainNow || hrs.some(liq))) { s += 1; why.push(`Road surface ${Math.round(F.surface)}°F, and ${wetPave ? `crews report "${paveTxt(r.pave)}"` : 'rain'}: ice risk, +1.`); }
  else if (F.surface != null && F.surface <= 35 && F.obsTemp && !F.obsTemp.model && F.obsTemp.v <= 32 && (wetPave || rainNow)) { s += 1; why.push(`Road surface ${Math.round(F.surface)}°F with the air at ${Math.round(F.obsTemp.v)}°F, and ${wetPave ? `crews report "${paveTxt(r.pave)}"` : 'rain'}: close to freezing, +1.`); }
  else if (F.surface == null && F.obsTemp && !F.obsTemp.model && F.obsTemp.v <= 32 && (wetPave || rainNow || hrs.some(liq))) {
    s += 1; why.push(`Air ${Math.round(F.obsTemp.v)}°F at the nearest sensor, and ${wetPave ? `crews report "${paveTxt(r.pave)}"` : 'rain'}: ice risk, +1.`); }
  // no road surface sensor here: rain the crews report, with the air at freezing, can ice the road
  if (rainNow && s < 4 && F.surface == null && tNow != null && tNow <= 32) { s = 4; why.push(`Crews report rain and it is about ${Math.round(tNow)}°F, so it may freeze on the road: at least 4.`); }
  const gust = Math.max(0, ...hrs.map((h) => h.gust || 0));
  if (gust >= 45 && !why.some((w) => /^Gusts/.test(w))) { s += 1; why.push(`Gusts to ${Math.round(gust)} mph (blowing snow, poor visibility): +1.`); }
  if (s < 3 && iced) { s = 3; why.push(`${/bare/i.test(r.pave || '') ? 'Bare now' : r.pave ? `"${paveTxt(r.pave)}" now` : 'The latest report gives no road surface'}, but crews reported ${iceWas(iced)}${tNow != null ? ` and it is still ${Math.round(tNow)}°F` : ''}. Ice often comes back: at least 3.`); }
  if (s < 3 && blackIce()?.lvl === 'High') { s = 3; why.push('Black ice risk is high (see the Black ice card): at least 3.'); }
  return { s: Math.max(0, Math.min(9, Math.round(s))), why, est, base, text };
}
// Forecast-only estimate for a day (no DOT predicts road conditions ahead of time)
function dayScore(d) {
  const why = [];
  const cold = d.lo <= 31, wet = d.snow >= 0.1 || d.rain >= 0.03;
  let [s, text, w] = d.snow >= 12 ? [8, 'Snow-covered road likely. Chains or traction tires will probably be required at times.', `${inch(d.snow)} in of snow forecast: 8.`]
    : d.snow >= 6 ? [7, 'Snow-covered road likely. Chains or traction tires will probably be required at times.', `${inch(d.snow)} in of snow forecast: 7.`]
    : d.snow >= 2 ? [5, 'Snow and slush on the road likely. Carry chains; traction tires will probably be advised.', `${inch(d.snow)} in of snow forecast: 5.`]
    // wet snow on a day that never gets near freezing melts on the road
    : d.snow >= 0.3 && d.lo >= 35 ? [2, 'Wet road, with wet snow at times that mostly melts.', `A little wet snow (${inch(d.snow)} in), but it stays ${Math.round(d.lo)}°F or warmer, so it mostly melts on the road: 2.`]
    : d.snow >= 0.3 ? [4, 'Some snow on the road possible. Carry chains.', `A little snow forecast (${inch(d.snow)} in): 4.`]
    : wet && cold ? [3, 'Wet road with temperatures near or below freezing. Watch for ice, especially at night and in shade.', 'Wet with temperatures below freezing (ice risk): 3.']
    : cold && d.prevWet ? [2, 'Mostly dry, but melt from earlier snow or rain can freeze. Watch for black ice early and late.', 'Dry but cold after wet weather (black ice risk): 2.']
    : wet ? [1, d.snow >= 0.1 ? 'Wet road, with a little wet snow at times.' : 'Wet road.', 'Rain, wet road: 1.'] : [0, 'Mostly dry road expected.', 'Dry: 0.'];
  why.push(w);
  // a big storm in the 2 days before, and it stays cold: packed snow and ice usually linger (plows clear the lanes, not to bare road)
  if (d.prevSnow >= 6 && d.hi <= 34 && s < 4) { const f = d.prevSnow >= 12 && d.hi <= 32 ? 5 : 4; why.push(`${inch(d.prevSnow)} in of snow in the 2 days before and a high of ${Math.round(d.hi)}°F, so packed snow likely lingers: ${f}.`); s = f; text = 'Little new snow, but the snow from the days before likely leaves packed snow and ice, worst early and late. Carry chains.'; }
  if (d.gust >= 45) { s += 1; why.push(`Gusts to ${Math.round(d.gust)} mph: +1.`); }
  // the next two days: what is on the road now still counts, unless it gets warm enough to melt (see carryRate)
  if (F.score && !F.score.est && roadBase() != null && d.k && F.allHours) {
    const noon = F.allHours.find((h) => h.day === d.k && localHour(h.t, F.tz) === 12);
    if (noon && noon.t > Date.now() + 3 * 3600e3 && noon.t < Date.now() + 48 * 3600e3) {
      const road = roadBase(), c = carryRate(road, F.allHours, Date.now(), noon.t);
      if (c.s > s) { why.push(`The road rates ${road} now, and ${c.s >= road ? 'too little melting is forecast to clear it by midday' : 'some melting before midday should ease it'}: ${c.s}.`); s = c.s; text = bareIce() && s === 3 && d.snow < 0.3 ? 'Crews reported snow or ice here in the last day and it stays cold, so some can come back in places. Watch for black ice.' : left(s, d.snow >= 0.3); }
    } else if (noon && s < 3 && noon.t > Date.now() && noon.t < Date.now() + 96 * 3600e3 && roadBase() >= 5 && carryRate(roadBase(), F.allHours, Date.now(), noon.t).melt < 1) { // 2 to 4 days on and still no thaw
      s = 3; why.push(`Crews report snow or ice on the road now (${roadBase()}) and it stays too cold to melt, so some may be left in places: at least 3.`); text = 'Some of the snow or ice on the road now may be left in places. Carry chains.';
    }
  }
  // no crew report, but it snowed here lately (see estToday): that snow is still on the road for the next two cold days too
  if (F.score?.est && s < 3 && d.k && d.hi <= 34 && F.allHours) {
    const sn = nearSnow(), noon = F.allHours.find((h) => h.day === d.k && localHour(h.t, F.tz) === 12);
    if (sn && (sn.d72 >= 3 || sn.w72 >= 0.4) && noon && noon.t > Date.now() + 3 * 3600e3 && noon.t < Date.now() + 48 * 3600e3) { s = 3; why.push(`It snowed at the ${sn.name} sensor in the last 3 days and the high is only ${Math.round(d.hi)}°F, so snow or ice may still be on the road: at least 3.`); text = 'Snow from the last few days may still be on the road in places. Carry chains.'; }
  }
  return { s: Math.min(9, s), why, text };
}
// the words for a road that keeps what is on it now
const left = (s, more) => (s >= 6 ? `The snow or ice on the road now will probably still be there${more ? ', with more falling on top' : ''}. Carry chains.` : s >= 4 ? `Some of the snow, slush or ice on the road now will probably still be there${more ? ', with more falling on top' : ''}. Carry chains.`
  : s >= 2 ? 'What is on the road now should mostly clear, but slush or ice can linger in places.' : 'Mostly clear road expected, wet in places.');
const scoreBadge = (sc, big) => sc ? `<span class="score${big ? ' big' : ''}" style="--sc:${SCORE_COL[sc.s]}"><b>${sc.s}</b><i>/10</i></span>` : '';

// ---------- road page: the rating and why ----------
function drawRate(sc) { drawRate0(sc); drawWssi(); if (sc && current) { chipScore(current.id, sc.s, true); drawChips(); } loadChipScores().catch(oops); }
function drawRate0(sc) {
  const days = theDays();
  set('s-rate', `${sc ? `<div class="ratehead">${scoreBadge(sc, true)}<div><p class="rw">${esc(RATE_WORD(sc))}${sc.est ? ' <span class="small muted">(from the forecast: no current crew report)</span>' : ''}</p>
      <p class="small muted">0 is a dry road, 10 is closed${sc.at ? ` · worked out ${esc(ago(sc.at))}, the same on every device` : ' · worked out on this device just now'}</p></div></div>
      ${vehicleNote(F.road?.rule || F.road?.text) ? `<p class="note small">${esc(vehicleNote(F.road?.rule || F.road?.text))}</p>` : ''}
      <h3 class="avysub">Why ${sc.s}</h3><ul class="why">${sc.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '<p class="muted">Not enough road data here for a rating.</p>'}
    ${days.length ? `<h3 class="avysub">Next 7 days (forecast estimate)</h3><div class="rdays">${days.map((d, i) => { const e = dayRoad(d); return `<button type="button" class="rday" data-day="${d.k}" data-goto="weather">
      <span>${esc(i === 0 ? 'Today' : fmtDay(d.k))}</span>${scoreBadge(e)}<small>${esc(i === 0 && sc ? RATE_WORD(sc) : FC_WORD(e.s))}</small></button>`; }).join('')}</div>` : ''}
    <div id="wssi"></div>
    <details class="small"><summary>How the rating works</summary>
      <p>It turns the DOT crews' words into a number: dry 0, wet 1, slush in places 3, slush 5, packed snow 6, ice 8, closed 10. A chain rule sets a floor: carry chains 1 (it is a standing winter rule on most passes, so a dry road under it is still a 1), traction tires advised 3, chains required 7 (8 for all vehicles). Heavy snow in the next 3 hours, a road surface at or below freezing while it is wet, very strong gusts, or an old report while it snows each add a point. A bare road rates at least 3 if crews reported snow or ice there in the last 24 hours and it is still below 38°F, because it often comes back.</p>
      <p>Future days have no DOT report, so their rating comes only from the forecast snow, rain, temperature and wind. No DOT publishes a numeric rating: this is this app's scale, a guide rather than a measurement.</p></details>
    `);
  F.checkSc = sc; const lc = document.getElementById('logchk'); if (lc) lc.innerHTML = sc ? checkBox(sc) : '';
  drawRoadVerify();
}
// how the "when you get there" ratings have done against the crew reports that came in later (checked every hour
// by the GitHub job, scripts/verify-roads.mjs)
async function drawRoadVerify() {
  try {
    const v = await cached('rverify', 30 * 60e3, () => getJSON('data/road-verify.json'));
    const el = document.querySelector('#s-rverify .body');
    if (!el || !v?.leads) return;
    const n = v.leads.reduce((a, l) => a + l.n, 0);
    const rows = v.leads.filter((l) => l.n >= 10);
    el.innerHTML = `${rows.length ? `<table class="rvt"><thead><tr><th>Ahead</th><th>Within 1 point</th><th>"No change" guess</th><th>Leans</th><th>Checks</th></tr></thead><tbody>${rows.map((l) => `<tr><td>${l.L} h</td><td><b>${l.app.within1}%</b></td><td>${l.same.within1}%</td><td>${l.app.bias > 0.3 ? `high by ${l.app.bias}` : l.app.bias < -0.3 ? `low by ${-l.app.bias}` : 'even'}</td><td>${l.n}</td></tr>`).join('')}</tbody></table>
      <p class="small muted">Every hour the app's rating for ${v.leads.map((l) => l.L).join(', ')} hours ahead is saved for 7 Oregon pass stretches, then checked against the ODOT crew report that comes in near that time (since ${esc(new Date(v.since || Date.now() - 60 * 864e5).toLocaleDateString([], { month: 'short', day: 'numeric' }))}, when the rules last changed). The rating counts falling snow and a crew report doesn't, so in a storm it reads a little high here. "No change" is the score from just assuming the current report stays the same: the ratings ahead are only worth trusting where they beat it.</p>`
      : `<p class="small muted">Still collecting: ${n} check${n === 1 ? '' : 's'} so far. Every hour the app saves its rating for 3, 6, 12 and 24 hours ahead on 7 Oregon pass stretches and later checks it against the ODOT crew report. Results show here after 10 checks at a lead time, usually within a week or two.</p>`}
      <h3 class="avysub">Day-by-day ratings</h3>
      ${(() => { const dl = v.dayScores || (Array.isArray(v.days) ? v.days : []), ds = dl.filter((l) => l.n >= 10), dn = dl.reduce((a, l) => a + l.n, 0);
        const lab = (D) => (D === 1 ? 'Tomorrow' : `${D} days ahead`);
        return ds.length ? `<table class="rvt"><thead><tr><th>Day</th><th>Within 1 point</th><th>"No change" guess</th><th>Leans</th><th>Checks</th></tr></thead><tbody>${ds.map((l) => `<tr><td>${lab(l.D)}</td><td><b>${l.app.within1}%</b></td><td>${l.same.within1}%</td><td>${l.app.bias > 0.3 ? `high by ${l.app.bias}` : l.app.bias < -0.3 ? `low by ${-l.app.bias}` : 'even'}</td><td>${l.n}</td></tr>`).join('')}</tbody></table>
          <p class="small muted">Each morning the "Road" number in the day-by-day row for the next 3 days is saved for the same 7 stretches, then checked against the crew report closest to midday on that day.</p>`
          : `<p class="small muted">Still collecting: ${dn} check${dn === 1 ? '' : 's'} so far. Each morning the "Road" number in the day-by-day row for the next 3 days is saved for 7 Oregon pass stretches, then checked against the crew report closest to midday on that day. Results show here after 10 checks per day ahead, in about two weeks.</p>`; })()}`;
  } catch {} // quiet: the scorecard only: it stays empty
}
// ---------- "was this right?": your own checks of the rating, kept on this device ----------
const CHECKS = 'rw.checks';
function checkBox(sc) {
  const list = store.get(CHECKS, []), id = current?.id || `${current?.lat},${current?.lon}`;
  const mine = list.find((c) => c.place === id && Date.now() - c.t < 3 * 3600e3);
  const n = list.length, cnt = (v) => list.filter((c) => c.v === v).length;
  const off = n ? list.reduce((a, c) => a + c.v, 0) / n : 0;
  const lean = n >= 5 && Math.abs(off) >= 0.3 ? ` So far the rating has run ${off > 0 ? 'high' : 'low'} for you more often than ${off > 0 ? 'low' : 'high'}.` : '';
  const b = (v, t) => `<button type="button" class="chk${mine?.v === v ? ' on' : ''}" data-check="${v}" aria-pressed="${mine?.v === v}">${t}</button>`;
  return `<div class="rfb" data-s="${sc.s}"><p><b>Driving it?</b> Was ${sc.s}/10 right for what you saw?</p>
    <div class="chks">${b(1, 'Too high')}${b(0, 'About right')}${b(-1, 'Too low')}</div>
    ${mine ? '<p class="small muted">Saved. Tap another answer to change it.</p>' : ''}
    ${n ? `<p class="small muted">Your checks: ${n} (about right ${cnt(0)}, too high ${cnt(1)}, too low ${cnt(-1)}).${lean} They stay on this device.
      <button type="button" class="linkish" id="chkcopy">Copy them</button></p>` : '<p class="small muted">Your answers stay on this device. After 20 or so, they show whether the scale runs high or low on the roads you drive.</p>'}</div>`;
}
document.addEventListener('click', async (e) => {
  const c = e.target.closest('[data-check]');
  if (c) {
    const sc = +c.closest('.rfb').dataset.s, id = current?.id || `${current?.lat},${current?.lon}`;
    const list = store.get(CHECKS, []).filter((x) => !(x.place === id && Date.now() - x.t < 3 * 3600e3));
    list.push({ t: Date.now(), place: id, name: current?.name || '', s: sc, v: +c.dataset.check, pave: F.road?.pave || '' });
    store.set(CHECKS, list.slice(-500));
    c.closest('.rfb').outerHTML = checkBox({ s: sc });
  }
  if (e.target.id === 'chkcopy') {
    const rows = store.get(CHECKS, []).map((x) => [new Date(x.t).toISOString(), x.name || x.place, x.s, ['too low', 'right', 'too high'][x.v + 1], x.pave].join('\t'));
    try { await navigator.clipboard.writeText(['time\tplace\trating\tyou said\tcrew report', ...rows].join('\n')); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Copy failed'; }
  }
});

// ---------- today page: one tile per section ----------
function drawTiles(sc, snow24, snow48) {
  const hrs = F.hours || [];
  const now = hrs[0];
  const gust = Math.max(0, ...hrs.slice(0, 24).map((h) => h.gust || 0));
  const kinds = new Set(hrs.slice(0, 24).map((h) => h.type));
  const wx = kinds.has('snow') && (kinds.has('rain') || kinds.has('mix')) ? 'Rain and snow' : kinds.has('snow') ? 'Snow' : kinds.has('rain') || kinds.has('mix') ? 'Rain' : inch(snow24) >= 0.1 ? 'A trace of snow' : 'No rain or snow';
  const a = F.avy, sky = crewSky()?.w, noFc = F.loaded || F.miss?.has('hours') ? 'The forecast couldn\'t be read' : 'Waiting for the forecast';
  // feels-like from the measured temperature when there is one, with the forecast wind for this hour
  const tNow = tempNow(), fl = now ? feelsLike(tNow, now.wind, now.rh) : null;
  const t = (view, k, big, sub, col) => `<button type="button" class="tile" data-goto="${view}"${col ? ` style="--sc:${col}"` : ''}><span class="k">${k}</span><b>${big}</b><span class="sub">${sub}</span></button>`;
  set('s-tiles', `<div class="tiles">
    ${t('road', 'Road', sc ? `${sc.s}<small>/10</small> ${esc(RATE_WORD(sc))}` : '–', esc(F.road ? F.road.text : F.oldRoad ? 'No current crew report' : roadLost() ? `Couldn't reach ${roadLost()}` : 'No crew report'), sc ? SCORE_COL[sc.s] : '')}
    ${t('weather', 'Weather', tNow != null ? `${Math.round(tNow)}°F` : '–', esc(`${fl?.k && Math.abs(fl.v - tNow) >= 2 ? `Feels like ${Math.round(fl.v)}° · ` : ''}${sky ? `${sky[0].toUpperCase()}${sky.slice(1)} now, crews say · ` : ''}${hrs.length ? `${wx} forecast, next 24 h` : noFc}${gust >= 25 ? `, gusts to ${Math.round(gust)} mph` : ''}`))}
    ${t('snow', 'Snow report', hrs.length ? `${inch(snow24)}″ <small>next 24 h</small>` : '–', esc(`${hrs.length ? `${inch(snow48)}″ in 48 h` : noFc}${F.snotel?.depth != null ? ` · ${F.snotel.depth}″ on the ground${F.snotel.far ? ` at ${F.snotel.name.replace(/ \(daily report\)$/, '')} (${F.snotel.elev.toLocaleString()} ft)` : ''}` : ''}`))}
    ${t('avalanche', 'Avalanche', a ? esc(a.level ? `${a.level} ${DANGER[a.level]}` : 'No rating') : '–', esc(a ? a.name : missed('avy') ? 'Couldn\'t be checked' : 'No forecast here'), a?.level ? DCOL[a.level] : '')}
  </div>`);
}

// ---------- your drive: every ODOT crew report along a route, in driving order ----------
// Each leg is an ODOT report segment [highway, segment name]. ODOT reports the mountain stretches only;
// valleys in between (Bend to Sisters, Madras) have no crew report.
const ROUTES = [
  { id: 'eug58', a: 'Bend', b: 'Eugene', via: 'Willamette Pass (US 97, Crescent Cutoff, OR 58)', places: ['willamette'], passes: ['willamette-pass'],
    legs: [['US97', 'SOUTH OF BEND'], ['ORE58', 'WILLAMETTE PASS EAST'], ['ORE58', 'WILLAMETTE PASS']] },
  { id: 'sal22', a: 'Bend', b: 'Salem', via: 'Santiam Pass (US 20, OR 22)', places: ['hoodoo'], passes: ['santiam-pass'],
    legs: [['US20', 'SISTERS'], ['US20', 'SANTIAM PASS SMT'], ['ORE22', 'SANTIAM JCT'], ['ORE22', 'MARION FORKS']] },
  { id: 'alb20', a: 'Bend', b: 'Albany', via: 'Santiam Pass (US 20)', places: [], passes: ['santiam-pass'],
    legs: [['US20', 'SISTERS'], ['US20', 'SANTIAM PASS SMT'], ['US20', 'TOMBSTONE']] },
  { id: 'pdx26', a: 'Bend', b: 'Portland', via: 'Mt Hood (US 97, US 26)', places: ['mthood'], passes: ['mt-hood'],
    legs: [['US26', 'WARM SPRINGS GRADE'], ['US26', 'WARM SPRINGS JCT'], ['US26', 'BLUE BOX PASS'], ['US26', 'GOVERNMENT CAMP']] },
  { id: 'kla97', a: 'Bend', b: 'Klamath Falls', via: 'US 97', places: [], passes: [],
    legs: [['US97', 'SOUTH OF BEND'], ['US97', 'CHEMULT'], ['US97', 'CHILOQUIN'], ['US97', 'KLAMATH FALLS']] },
  { id: 'bach372', a: 'Bend', b: 'Mt Bachelor', via: 'Century Drive', places: [], passes: [],
    legs: [['HWY372', 'MT BACHELOR']] },
  { id: 'sea90', a: 'Seattle', b: 'Ellensburg', via: 'Snoqualmie Pass (I-90)', places: ['snoqualmie'], passes: [],
    legs: [['WSDOT', 'Snoqualmie Pass I-90']] },
  { id: 'evt2', a: 'Everett', b: 'Leavenworth', via: 'Stevens Pass (US 2)', places: [], passes: [],
    legs: [['WSDOT', 'Stevens Pass US 2']] },
];
let routeCams = [], placeCams = [];
const NOREP_COL = '#8d949c';
let rmap = null, routeGeo = null, leafletP = null, routeLeave = 0;
const routeFc = {};
const ROUTE_TOWNS = [['Bend', 44.0582, -121.3153], ['Sunriver', 43.884, -121.438], ['La Pine', 43.6704, -121.5036], ['Crescent', 43.4615, -121.6956],
  ['Chemult', 43.2165, -121.7828], ['Chiloquin', 42.5776, -121.8664], ['Klamath Falls', 42.2249, -121.7817], ['Oakridge', 43.7465, -122.4617],
  ['Eugene', 44.0521, -123.0868], ['Sisters', 44.2910, -121.5492], ['Santiam Jct', 44.4357, -121.9471], ['Detroit', 44.7340, -122.1490],
  ['Salem', 44.9429, -123.0351], ['Sweet Home', 44.3976, -122.7362], ['Albany', 44.6365, -123.1059], ['Redmond', 44.2726, -121.1739],
  ['Madras', 44.6335, -121.1295], ['Warm Springs', 44.7629, -121.2659], ['Government Camp', 45.3029, -121.7539], ['Sandy', 45.3973, -122.2612],
  ['Portland', 45.5152, -122.6784], ['Mt Bachelor', 43.9792, -121.6886],
  ['Seattle', 47.6062, -122.3321], ['Issaquah', 47.5301, -122.0326], ['North Bend', 47.4957, -121.7868], ['Snoqualmie Pass', 47.4246, -121.4134],
  ['Easton', 47.2376, -121.1795], ['Cle Elum', 47.1954, -120.9392], ['Ellensburg', 46.9965, -120.5478], ['Everett', 47.9790, -122.2021],
  ['Monroe', 47.8554, -121.9709], ['Skykomish', 47.7090, -121.3590], ['Stevens Pass', 47.7448, -121.0890], ['Leavenworth', 47.5962, -120.6615]];
const routePick = () => store.get('rw.route', null);
// Routes that pass within 10 km of the place: the drives that lead there (or through it). Others are for a different place
const geoP = () => routeGeo ? Promise.resolve(routeGeo) : fetch('data/routes.json').then((r) => (r.ok ? r.json() : null)).catch(() => null).then((g) => (routeGeo = g)); // quiet: the map then has no road line
function routeKm(id, p) {
  const k = Math.cos(p.lat * Math.PI / 180); let best = Infinity;
  for (const run of routeGeo?.[id] || []) {
    const q = run.pts;
    for (let i = 0; i < q.length; i++) {
      const ax = (q[i][1] - p.lon) * k, ay = q[i][0] - p.lat, b = q[i + 1] || q[i], bx = (b[1] - p.lon) * k, by = b[0] - p.lat;
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy) * 111.2);
    }
  }
  return best;
}
const nearRoutes = (p) => (p && routeGeo ? ROUTES.filter((r) => r.places.includes(p.id) || routeKm(r.id, p) <= 10) : ROUTES);
// The road rating for one crew report, on the same scale as the main rating (without the forecast parts)
// Crews often call a road bare at midday and icy again by evening: of 27 such reports in Dec 2026, 24 were icy at the next one.
// So a bare report within a day of snow or ice rates at least 3 while it is still near freezing. `ice` is the last icy report
// { at, p }, kept by scripts/road-memory.mjs; `at` is the time of the newest report. Gives back the icy report when it counts.
const icyRoad = (pave) => surface(String(noRep(pave) || '').toLowerCase(), false).s >= 4;
const iceLately = (pave, ice, at, temp) => (ice && surface(String(noRep(pave) || '').toLowerCase(), false).s < 3 && (!at || ice.at < at) && Date.now() - ice.at <= 24 * 3600e3 && !(temp >= 38) ? ice : null);
const bareIce = (temp = tempNow()) => { const r = F.road; return r && r.g !== 4 ? iceLately(r.pave, r.ice, r.paveFrom?.at || r.at, temp) : null; };
const iceLine = (pave, ice, at) => { const i = iceLately(pave, ice, at, null); return i ? `<p class="small">Before that, crews reported ${esc(iceWas(i))}.</p>` : ''; };
const iceWas = (ice) => `${ice.p.toLowerCase()} ${ago(ice.at)}`;
function segScore(x, temp) {
  const pave = String(noRep(x.pavement) || '').toLowerCase(), rule = String(x.chains || '').toLowerCase(), why = [];
  if (/closed/.test(rule + pave)) return { s: 10, why: ['Closed.'] };
  let s = surface(pave, false).s;
  s = Math.max(s, chainFloor(rule).f);
  const age = x.updated ? Date.now() - new Date(x.updated).getTime() : null;
  let melt = false;
  if (/ice|icy/.test(pave) && age >= 2 * 3600e3 && temp != null && temp >= 38 && s < 7) { s = Math.max(/carry chains/.test(rule) ? 1 : 0, s - 2); melt = true; }
  const iced = s < 3 ? iceLately(pave, x.ice, x.updated ? new Date(x.updated).getTime() : null, temp) : null;
  if (iced) s = 3;
  return { s, melt, age, iced };
}
// WSDOT pass reports, in the shape of an ODOT crew report
function wsdotReport(f) {
  const a = f.attributes, msgs = [a.PublicMessage1, a.PublicMessage2].filter((m) => m && !/^no restrictions/i.test(m));
  const rank = (m) => /closed/i.test(m) ? 4 : /chains? (are )?required/i.test(m) ? 3 : /required/i.test(m) ? 2 : /advised/i.test(m) ? 1 : 0;
  const worst = msgs.sort((p, q) => rank(q) - rank(p))[0];
  return { hwy: 'WSDOT', name: a.PassName, pavement: a.RoadCondition, chains: worst || 'No restrictions', weather: a.Weather, temp: null,
    updated: a.DisplayDate || null, lat: f.geometry.y, lon: f.geometry.x, wsdot: true, ice: a.lastIce, sig: wsig(a), elevFt: a.Elevation };
}
// distance along the route (miles) from its start to the middle of each reported stretch
function legMiles(runs, rev) {
  const mi = (p, q) => km(p[0], p[1], q[0], q[1]) * 0.621371;
  let d = 0; const span = {};
  for (const r of runs) {
    const a = d;
    for (let i = 1; i < r.pts.length; i++) d += mi(r.pts[i - 1], r.pts[i]);
    if (r.leg) span[r.leg] = [Math.min(span[r.leg]?.[0] ?? a, a), d];
  }
  const out = {};
  for (const [k, [a, b]] of Object.entries(span)) out[k] = { mid: rev ? d - (a + b) / 2 : (a + b) / 2, lat: null };
  out.total = d;
  return out;
}
// hourly forecast at each reported stretch, one Open-Meteo call per route (it takes a list of places)
async function routeForecast(id, pts) {
  const c = routeFc[id];
  if (c && Date.now() - c.at < 30 * 60e3) return c.p;
  const p = fetchRouteFc(pts);
  routeFc[id] = { at: Date.now(), p };
  p.catch(() => { delete routeFc[id]; });
  return p;
}
async function fetchRouteFc(pts) {
  const q = (k) => pts.map((p) => p[k].toFixed(3)).join(',');
  const raw = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${q('lat')}&longitude=${q('lon')}&hourly=temperature_2m,precipitation,snowfall_water_equivalent,wind_gusts_10m&past_days=2&forecast_days=3&timeformat=unixtime&temperature_unit=fahrenheit&precipitation_unit=inch&wind_speed_unit=mph`);
  const hrs = (Array.isArray(raw) ? raw : [raw]).map((d) => d.hourly.time.map((s, i) => {
    const { snow, rain, all } = omWet(d.hourly, i), temp = d.hourly.temperature_2m[i];
    const type = snow >= 0.02 ? (rain >= 0.01 ? 'mix' : 'snow') : rain >= 0.01 ? (temp != null && temp <= 34 ? 'mix' : 'rain') : 'dry';
    return { t: s * 1000, snow, qpf: all, temp, gust: d.hourly.wind_gusts_10m[i], type };
  }));
  return hrs;
}
// the same snow add-on as the main rating: heavy snow in the 3 hours from hour i adds 2, steady snow 1
function snowAdd(hrs, i) {
  const s3 = snowIn(hrs.slice(i, i + 3));
  return s3 >= 1 ? { n: 2, why: `heavy snow in the next 3 hours (${inch(s3)} in)` } : s3 >= 0.3 ? { n: 1, why: `snow in the next 3 hours (${inch(s3)} in)` } : null;
}
// the rating at a stretch when you get there: the crew report for the next few hours, then the forecast
function etaScore(g, hrs, arrive) {
  const dH = (arrive - Date.now()) / 3600e3;
  const i = hrs.findIndex((h) => h.t <= arrive && arrive < h.t + 3600e3);
  if (i < 0) return null;
  const fc = fcRate(hrs, i), s0 = g.sc.base ?? g.sc.s;
  let s, why;
  if (dH < 3) {
    const add = s0 < 10 ? snowAdd(hrs, i) : null, sA = add ? Math.min(9, s0 + add.n) : s0;
    if (fc.s >= 4 && fc.s > sA) { s = fc.s; why = `It rates ${s0} now, but the forecast has ${fc.why[0].replace(/: \d+\.$/, '').toLowerCase()} by then.`; }
    else if (add && sA > s0) { s = sA; why = `Today's rating (${s0}) plus ${add.why}.`; }
    else { s = s0; why = s0 >= 10 ? 'Closed now.' : 'About the same as now.'; }
  } else {
    s = fc.s; why = `Forecast: ${fc.why[0].replace(/: \d+\.$/, '').toLowerCase()}.`;
    if (dH < 48 && s0 < 10) { const c = carryRate(s0, hrs, Date.now(), arrive); if (c.s > s) { s = c.s; why = c.s >= s0 ? `Today's rating (${s0}) should still hold: ${c.warm ? 'too little melting is forecast before then' : 'it stays near or below freezing until then'}.` : `Today's rating (${s0}), eased for ${c.melt >= c.wear ? 'the hours above freezing' : 'plowing and traffic'} before then.`; } }
    // chains required now and still snowing hard then: chains will likely still be required
    if (s0 >= 7 && s0 < 10 && fc.s >= 5 && s < s0 - 1) { s = s0 - 1; why = `Chains are required now and the forecast keeps it snowing (${fc.why[0].replace(/: \d+\.$/, '').toLowerCase()}), so the rule will likely still be on.`; }
    if (/carry chains|traction/i.test(g.x.chains || '') && s < 1) s = 1;
    if (s < 3 && dH < 24 && hrs[i].temp <= 32 && wetRoad(g.x.pavement)) { s = 3; why = 'The road is wet now and it is forecast to be at or below freezing then: ice risk.'; }
    s = Math.min(9, s);
  }
  return { s, why, at: arrive, temp: hrs[i].temp };
}
// every report along a route, its rating now, and its rating when you get there (leaving at `leave`)
async function computeRoute(R, rev, leave) {
  const wa = R.legs.some(([h]) => h === 'WSDOT');
  const [d, pd, wd, geo] = await Promise.all([oregonRoads().catch(() => (wa ? { reports: [], stations: [], incidents: [], lost: true } : Promise.reject())), oregonData().catch(() => null), // quiet: lost makes each stretch say ODOT couldn't be reached
    wa ? wsdotPasses() : null, routeGeo || fetch('data/routes.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)]); // quiet: the map then has no road line
  routeGeo = geo;
  const legs = rev ? R.legs.slice().reverse() : R.legs;
  const near = (list, x, k) => list.filter((y) => y.lat != null && km(x.lat, x.lon, y.lat, y.lon) < k).sort((a, b) => km(x.lat, x.lon, a.lat, a.lon) - km(x.lat, x.lon, b.lat, b.lon));
  const segs = legs.map(([h, n]) => {
    const x = h === 'WSDOT' ? (wd?.features || []).filter((f) => f.attributes.PassName === n).map(wsdotReport)[0] : d.reports.find((r) => r.hwy === h && r.name === n);
    if (!x) return { h, n, missing: true, lost: h !== 'WSDOT' && d.lost };
    const st = near(d.stations.filter((s) => s.temp != null), x, 10)[0];
    const temp = st ? st.temp : x.temp;
    const inc = near(d.incidents.filter((i) => !/Road Work/.test(i.type) || i.closed), x, 8).slice(0, 2);
    const sc = inc.some((i) => i.closed && !i.seasonal) ? { s: 10, why: ['Closure reported'] } : segScore(x, temp);
    return { h, n, x, st, inc, sc };
  });
  const ok = segs.filter((s) => !s.missing);
  // when you reach each stretch, and its rating then
  const runs = geo?.[R.id];
  const lm = runs ? legMiles(runs, rev) : null;
  let fcErr = false;
  if (lm && ok.length) {
    try {
      const hrs = await routeForecast(R.id, ok.map((g) => g.x));
      ok.forEach((g, k) => { const iN = hrs[k].findIndex((h) => h.t <= Date.now() && Date.now() < h.t + 3600e3), add = iN >= 0 && g.sc.s < 10 ? snowAdd(hrs[k], iN) : null;
        if (add) g.sc = { ...g.sc, base: g.sc.s, s: Math.min(9, g.sc.s + add.n), add: add.why }; });
      ok.forEach((g, k) => { const m = lm[`${g.h}|${g.n}`]?.mid; if (m != null) { g.miles = m; g.eta = etaScore(g, hrs[k], leave + (m / SET.mph) * 3600e3); } });
    } catch { fcErr = true; }
  }
  return { wa, d, pd, wd, segs, ok, lm, fcErr };
}
// is the sun down at a place and time? (sun more than 0.833 degrees below the horizon, the usual sunset rule)
function isDarkAt(lat, lon, t) {
  const r = Math.PI / 180, d = t / 864e5 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * r, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * r, e = (23.439 - 0.00000036 * d) * r;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const H = ((18.697374558 + 24.06570982441908 * d) * 15 + lon) * r - ra;
  return Math.asin(Math.sin(lat * r) * Math.sin(dec) + Math.cos(lat * r) * Math.cos(dec) * Math.cos(H)) / r < -0.833;
}
// ---------- which pass? the main ways from Bend over the Cascades, side by side ----------
const COMPARE = ['eug58', 'alb20', 'sal22', 'pdx26'];
let cmpRev = false;
async function drawCompare() {
  const el = document.getElementById('s-compare');
  if (!el) return;
  await geoP();
  const near = nearRoutes(current).filter((r) => COMPARE.includes(r.id));
  el.classList.toggle('noroute', near.length < 3);
  if (near.length < 3) return;
  try {
    const leave = routeLeave && routeLeave > Date.now() ? routeLeave : Date.now();
    const res = await Promise.all(COMPARE.map((id) => { const R = ROUTES.find((r) => r.id === id); return computeRoute(R, cmpRev, leave).then((c) => ({ R, ...c })); }));
    const nm = (x) => (/[a-z]/.test(x) ? x : x.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bSmt\b/, 'Summit'));
    const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' });
    const rows = res.map((c) => {
      const rate = (g) => (g.eta ? g.eta.s : g.sc.s);
      const w = c.ok.slice().sort((a, b) => rate(b) - rate(a))[0];
      const hrs = c.lm ? c.lm.total / SET.mph : null;
      const rule = c.ok.map((g) => g.x.chains || '').sort((a, b) => chainFloor(b).f - chainFloor(a).f)[0] || '';
      const darkPass = c.ok.some((g) => g.eta && isDarkAt(g.x.lat, g.x.lon, g.eta.at));
      return { c, w, s: w ? rate(w) : null, hrs, rule, darkPass, missing: c.segs.length - c.ok.length };
    });
    const ranked = rows.filter((r) => r.s != null).sort((a, b) => a.s - b.s || a.hrs - b.hrs);
    const best = ranked[0];
    const tie = ranked.filter((r) => r.s === best?.s).length > 1;
    const t0 = Math.ceil(Date.now() / 3600e3) * 3600e3;
    const hourOpt = (t) => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', timeZone: 'America/Los_Angeles' });
    set('s-compare', `<div class="rpick"><label class="rleave">Leave <select id="cmpleave" aria-label="When you leave">${[0, ...Array.from({ length: 48 }, (_, k) => t0 + k * 3600e3)].map((t) => `<option value="${t}"${(t === 0 ? !routeLeave || routeLeave <= Date.now() : t === routeLeave) ? ' selected' : ''}>${t === 0 ? 'now' : esc(hourOpt(t))}</option>`).join('')}</select></label>
        <button type="button" class="linkish" id="cmprev">${cmpRev ? 'Show from Bend' : 'Show toward Bend'}</button></div>
      <ol class="cmp">${rows.map((r) => { const R = r.c.R, a = cmpRev ? R.b : R.a, b = cmpRev ? R.a : R.b;
        return `<li><button type="button" class="cmprow${r === best ? ' best' : ''}" data-route="${R.id}">${r.s != null ? scoreBadge({ s: r.s }) : '<span class="score" style="--sc:#9aa3a0"><b>?</b></span>'}
          <span class="cmpmain"><b>${esc(R.via)}</b> <span class="muted small">${esc(a)} → ${esc(b)}</span>${r === best ? ` <span class="cmpbest">${tie ? 'Tied best' : 'Best now'}</span>` : ''}
            <span class="small">${r.hrs ? `${Math.round(r.c.lm.total)} mi, about ${fmtDur(r.hrs)}, arrive ~${esc(clock(leave + r.hrs * 3600e3))}` : ''}</span>
            <span class="small muted">${r.w ? `Worst when you get there: ${esc(nm(r.w.n))}. ` : ''}${esc(String(r.rule || 'No chain info').split(/\.\s+/)[0])} now.${r.darkPass ? ' Over the pass after dark.' : ''}${r.missing ? ` ${r.missing} stretch${r.missing > 1 ? 'es' : ''} not reported.` : ''}</span></span></button></li>`; }).join('')}</ol>
      <p class="small muted">Ranked by the worst stretch when you would reach it, then by drive time. The routes end in different valley towns, so pick among the ones that suit your trip. Tap one to see every stretch and the map.</p>`);
  } catch {
    set('s-compare', fail('the DOT route reports', 'https://tripcheck.com/'));
  }
}
document.addEventListener('click', (e) => {
  const r = e.target.closest('.cmprow');
  if (r) { store.set('rw.route', { id: r.dataset.route, rev: cmpRev }); drawRoute().then(() => document.getElementById('s-route')?.scrollIntoView({ behavior: SET.motion === 'less' ? 'auto' : 'smooth', block: 'start' })); return; }
  if (e.target.id === 'cmprev') { cmpRev = !cmpRev; drawCompare(); }
});
async function drawRoute() {
  const el = document.getElementById('s-route');
  if (!el) return;
  try {
    await geoP();
    const near = nearRoutes(current);
    el.classList.toggle('noroute', !near.length);
    if (!near.length) { if (rmap) { rmap.remove(); rmap = null; } return; }
    const saved = routePick();
    const def = near.find((r) => r.places.includes(current?.id)) || near[0];
    const pick = saved && near.some((r) => r.id === saved.id) ? saved : { id: def.id, rev: false };
    const R = ROUTES.find((r) => r.id === pick.id);
    const leave = routeLeave && routeLeave > Date.now() ? routeLeave : Date.now();
    const { wa, d, pd, segs, ok, lm, fcErr } = await computeRoute(R, pick.rev, leave);
    // crashes and closures anywhere along the drive's line, not only near the pass reports
    const runs = routeGeo?.[R.id];
    F.routeInc = runs ? { name: `${pick.rev ? R.b : R.a} → ${pick.rev ? R.a : R.b}`, list: (d.incidents || []).filter((x) => x.lat != null && odotKind(x) && offRoute(x, runs) < 1.5)
      .map((x) => ({ kind: odotKind(x), route: incRoad(x), title: x.sub, where: x.where, text: x.text, delay: x.severity, at: new Date(x.updated).getTime(), lat: x.lat, lon: x.lon, src: 'ODOT' })) } : null;
    if (F.routeInc && R.legs.some(([h]) => h === 'WSDOT')) {
      const all = runs.flatMap((x) => x.pts), la = all.map((q) => q[0]), lo = all.map((q) => q[1]);
      const box = `geometry=${Math.min(...lo) - 0.05},${Math.min(...la) - 0.05},${Math.max(...lo) + 0.05},${Math.max(...la) + 0.05}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects`;
      const base = 'https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation/TravelInfoRoadAlerts/FeatureServer';
      const got = await Promise.all([0, 2].map((n) => getJSON(`${base}/${n}/query?where=1%3D1&outFields=*&outSR=4326&f=json&${box}`).catch(() => { incMiss('WSDOT', 0, true); return { features: [] }; })));
      const untag = (x) => String(x || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      for (const f of got.flatMap((g) => g.features || [])) { const x = wsdotInc(f, untag); if (x && x.lat != null && offRoute(x, runs) < 1.5) F.routeInc.list.push(x); }
    }
    drawIncidents().catch(oops);
    const legs = pick.rev ? R.legs.slice().reverse() : R.legs;
    const nm = (s) => (/[a-z]/.test(s) ? s : s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bSmt\b/, 'Summit'));
    const hw = (h) => String(h).replace(/^ORE/, 'OR ').replace(/^US(\d)/, 'US $1').replace(/^HWY372$/, 'Century Dr');
    const rate = (g) => (g.eta ? g.eta.s : g.sc.s);
    const worst = ok.slice().sort((a, b) => rate(b) - rate(a))[0];
    routeCams = [];
    for (const slug of pick.rev ? R.passes.slice().reverse() : R.passes) {
      const ps = pd?.passes?.find((q) => q.slug === slug);
      (ps?.cams || []).forEach((c) => { const dir = (decodeURIComponent(c.url).match(/\b(EB|WB|NB|SB)\b/) || [])[1];
        routeCams.push({ title: dir ? `${c.title}, looking ${{ EB: 'east', WB: 'west', NB: 'north', SB: 'south' }[dir]}` : c.title, url: c.url, src: 'ODOT', page: ps.url, pageName: 'TripCheck' }); });
    }
    const a = pick.rev ? R.b : R.a, b = pick.rev ? R.a : R.b;
    const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' });
    const hourOpt = (t) => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', timeZone: 'America/Los_Angeles' });
    const t0 = Math.ceil(Date.now() / 3600e3) * 3600e3;
    const leaveOpts = [0, ...Array.from({ length: 48 }, (_, k) => t0 + k * 3600e3)];
    const arrive = lm ? leave + (lm.total / SET.mph) * 3600e3 : null;
    if (rmap) { rmap.remove(); rmap = null; }
    el.querySelector('.body').innerHTML = `<div class="rpick"><select id="routesel" aria-label="Pick a route">${near.map((r) => `<option value="${r.id}"${r.id === R.id ? ' selected' : ''}>${esc(r.a)} – ${esc(r.b)} via ${esc(r.via)}</option>`).join('')}</select>
        <button type="button" id="routerev" class="linkish">Reverse: ${esc(b)} → ${esc(a)}</button>
        <label class="rleave">Leave <select id="routeleave" aria-label="When you leave">${leaveOpts.map((t) => `<option value="${t}"${(t === 0 ? !routeLeave || routeLeave <= Date.now() : t === routeLeave) ? ' selected' : ''}>${t === 0 ? 'now' : esc(hourOpt(t))}</option>`).join('')}</select></label></div>
      <div class="rgrid"><div class="rlist"><p class="rhead"><b>${esc(a)} → ${esc(b)}</b>${lm ? ` <span class="muted small">· ${Math.round(lm.total)} mi, about ${fmtDur(lm.total / SET.mph)}, arrive ~${esc(clock(arrive))}</span>` : ''}${worst ? `<br>worst stretch when you get there: <b>${esc(nm(worst.n))}</b> ${scoreBadge({ s: rate(worst) })}` : ''}</p>
      <ol class="route">${segs.map((s) => s.missing ? `<li class="rseg"><p class="muted small">${esc(hw(s.h))} ${esc(nm(s.n))}: ${s.lost ? 'couldn\'t reach ODOT for this stretch, so check TripCheck' : `no report ${s.h === 'WSDOT' ? 'from WSDOT' : 'from ODOT'} right now`}.</p></li>` : `<li class="rseg${s === worst && rate(worst) >= 3 ? ' worst' : ''}">
        <div class="rtop">${scoreBadge({ s: s.sc.s })}<div><b>${esc(nm(s.n))}</b> <span class="muted small">${s.x.wsdot ? `WSDOT pass report, ${esc(s.x.elevFt?.toLocaleString() || '')} ft` : `${esc(hw(s.h))}, mileposts ${esc(Math.min(...s.x.mp))}–${esc(Math.max(...s.x.mp))}`}</span>
          <p class="rrule">${esc(String(s.x.chains || 'No chain info').split(/\.\s+/)[0])}</p>${s.sc.add ? `<p class="small muted">Rated ${s.sc.base}, plus ${esc(s.sc.add)}: ${s.sc.s}.</p>` : ''}</div></div>
        <p class="small">${esc(noRep(s.x.pavement) || 'Pavement not reported')} · ${esc(s.x.weather || '')}${s.x.temp != null ? ` · ${esc(s.x.temp)}°F` : ''} <span class="muted">· ${s.x.wsdot ? 'WSDOT' : 'crews'}${s.sc.age != null ? `, ${esc(ago(new Date(s.x.updated).getTime()))}${s.sc.age > 6 * 3600e3 ? ' (old)' : ''}` : ', time not published'}</span></p>
        ${s.eta ? `<p class="reta">${scoreBadge({ s: s.eta.s })}<span><b>When you get there, ~${esc(clock(s.eta.at))}</b>${s.eta.temp != null ? ` · ${Math.round(s.eta.temp)}°F` : ''}${isDarkAt(s.x.lat, s.x.lon, s.eta.at) ? ' · after dark' : ''}<br><span class="small muted">${esc(s.eta.why)}</span></span></p>` : ''}
        ${s.st ? `<p class="small muted">Sensor ${esc(s.st.name)}: air ${esc(Math.round(s.st.temp))}°F${s.st.road != null ? `, road surface ${esc(Math.round(s.st.road))}°F` : ''}${s.st.updated ? `, ${esc(s.st.updated.replace(/^\d+\/\d+\/\d+ /, ''))}` : ''}</p>` : ''}
        ${s.sc.iced ? `<p class="small">The latest report is clear, but crews reported ${esc(iceWas(s.sc.iced))}. Ice often comes back, so this rates at least 3.</p>` : ''}
        ${s.sc.melt ? '<p class="small">Ice was reported a while ago and it has warmed above 38°F since, so most of it has probably melted. Shaded spots can stay icy.</p>' : ''}
        ${s.inc.map((i) => `<p class="small ${i.closed ? 'bad' : ''}"><b>${esc(i.type)}${i.closed ? ' (closed)' : ''}:</b> ${esc(String(i.where || i.text || '').slice(0, 140))}</p>`).join('')}
      </li>`).join('')}</ol>
      ${fcErr ? '<p class="small muted">The forecast for the stretches did not load, so the ratings are for now only.</p>' : ''}</div>
      <div class="rmapbox"><div id="routemap" role="img" aria-label="Map of the drive from ${esc(a)} to ${esc(b)}, each stretch colored by its road rating when you get there"></div>
        <div class="rlegend"><span><i style="background:linear-gradient(90deg,${SCORE_COL.slice(0, 3).join(',')})"></i>0–2 good</span><span><i style="background:linear-gradient(90deg,${SCORE_COL.slice(3, 6).join(',')})"></i>3–5 fair</span><span><i style="background:linear-gradient(90deg,${SCORE_COL.slice(6).join(',')})"></i>6–10 bad</span><span><i style="background:${NOREP_COL}"></i>no report</span></div>
        <p class="small muted rmapnote">Colored by the rating when you get there.</p></div></div>
      ${routeCams.length ? `<details class="more"><summary>Cameras along this drive (${Math.min(6, routeCams.length)})</summary><div class="rcams">${routeCams.slice(0, 6).map((c, i) => `<button type="button" class="camopen" data-cam="${i}" data-camset="route" aria-label="Open the live camera: ${esc(c.title)}"><img loading="lazy" src="${esc(camSrc(c))}" alt="${esc(c.title)}" onerror="this.closest('button').hidden=true"><span>${esc(c.title)}</span></button>`).join('')}</div></details>` : ''}
      <details class="notes"><summary>How this works</summary><p class="small muted">${wa ? 'WSDOT reports each pass as one stretch and does not give its limits; the colored part is where its chain rules usually apply (I-90: mileposts 47–70; US 2: 58–72).' : 'ODOT crews report the mountain stretches; the valleys in between (like Bend to Sisters) have no crew report, and show gray on the map.'} Ratings use the same 0–10 scale as the pass rating. "When you get there" assumes about ${SET.mph} mph with no stops; within 3 hours it is the crew report (unless the forecast has snow by then), after that it eases toward the Open-Meteo forecast for that stretch, which cannot know what plows or the DOT will do. Map lines: ${wa ? 'WSDOT' : 'ODOT'} state highways; background map: USGS.</p></details>`;
    drawRouteMap(R, segs, d, pick.rev, rate).catch(() => { const m = document.getElementById('routemap'); if (m) m.closest('.rmapbox').hidden = true; });
  } catch {
    set('s-route', fail('the DOT route reports', 'https://tripcheck.com/'));
  }
}
const fmtDur = (h) => (h < 1 ? `${Math.round(h * 60)} min` : `${Math.floor(h)} h ${String(Math.round((h % 1) * 60)).padStart(2, '0')} min`);
// ---------- the route map: the DOT's highway lines, each reported stretch colored by its rating ----------
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  return leafletP ||= new Promise((ok, no) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'vendor/leaflet/leaflet.css'; document.head.append(css);
    const js = document.createElement('script'); js.src = 'vendor/leaflet/leaflet.js'; js.onload = ok; js.onerror = () => { leafletP = null; no(new Error('leaflet')); }; document.head.append(js);
  });
}
async function drawRouteMap(R, segs, d, rev, rate) {
  await loadLeaflet();
  const runs = routeGeo?.[R.id], box = document.getElementById('routemap');
  if (!runs || !box) throw new Error('no map');
  const dark = isDark();
  rmap = L.map(box, { scrollWheelZoom: false, dragging: !L.Browser.mobile, zoomSnap: 0.25, maxZoom: 16 });
  rmap.attributionControl.setPrefix('');
  // USGS National Map: public domain, no key. Satellite by default (like Google's), or the USGS topo map with names.
  const usgs = (n) => L.tileLayer(`https://basemap.nationalmap.gov/arcgis/rest/services/${n}/MapServer/tile/{z}/{y}/{x}`,
    { maxZoom: 16, attribution: `Map: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS</a> · Roads: ${R.legs[0][0] === 'WSDOT' ? 'WSDOT' : 'ODOT'}` });
  const sat = usgs('USGSImageryOnly'), topo = usgs('USGSTopo');
  (SET.map === 'topo' ? topo : sat).addTo(rmap);
  L.control.layers({ Satellite: sat, Map: topo }, null, { position: 'topright' }).addTo(rmap);
  const nm = (s) => (/[a-z]/.test(s) ? s : s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bSmt\b/, 'Summit'));
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' });
  const byKey = {};
  segs.forEach((g) => { if (!g.missing) byKey[`${g.h}|${g.n}`] = g; });
  const all = [];
  for (const run of runs) {
    let g = run.leg && byKey[run.leg];
    if (run.leg && !g && !run.leg.startsWith('WSDOT')) {  // a report on the route that isn't in the list
      const [h, n] = run.leg.split('|'), x = d.reports.find((r) => r.hwy === h && r.name === n);
      if (x) g = { n, x, sc: segScore(x, x.temp) };
    }
    const s = g ? (g.eta ? g.eta.s : g.sc.s) : null;
    const col = g ? SCORE_COL[s] : NOREP_COL;
    const tip = g ? `<b>${esc(nm(g.n))}</b>: ${g.sc.s}/10 now${g.eta ? `, ${g.eta.s}/10 at ~${esc(clock(g.eta.at))}` : ''}<br>${esc(noRep(g.x.pavement) || 'Pavement not reported')}${g.sc.iced ? ` (crews reported ${esc(iceWas(g.sc.iced))})` : ''}${g.x.chains ? `<br>${esc(String(g.x.chains).split(/\.\s+/)[0])}` : ''}`
      : run.leg ? `<b>${esc(nm(run.leg.split('|')[1]))}</b>: ${d.lost ? 'couldn\'t reach ODOT' : 'no report right now'}` : 'No crew report for this stretch';
    L.polyline(run.pts, { color: dark ? '#000' : '#fff', weight: g ? 9 : 7, opacity: 0.85, interactive: false }).addTo(rmap);
    L.polyline(run.pts, { color: col, weight: g ? 6 : 4, opacity: 1, lineCap: 'round' }).addTo(rmap).bindTooltip(tip, { sticky: true });
    all.push(...run.pts);
  }
  const first = runs[0].pts[0], last = runs.at(-1).pts.at(-1), [pa, pb] = rev ? [last, first] : [first, last];
  const dot = (ll, t, cls) => L.marker(ll, { icon: L.divIcon({ className: `rpin ${cls}`, html: esc(t), iconSize: [22, 22] }), keyboard: false, title: t }).addTo(rmap);
  dot(pa, 'A', 'a'); dot(pb, 'B', 'b');
  // town names, since the satellite layer has none
  const bounds = L.latLngBounds(all);
  for (const [t, la, lo] of ROUTE_TOWNS) if (bounds.pad(0.05).contains([la, lo]))
    L.marker([la, lo], { icon: L.divIcon({ className: 'rtown', html: `<span>${esc(t)}</span>`, iconSize: [0, 0] }), keyboard: false, interactive: false }).addTo(rmap);
  const fit = () => { rmap.invalidateSize(); rmap.fitBounds(bounds, { padding: [30, 30] }); };
  fit();
  // the Road page may be hidden while this draws: fit again once the map has a size
  let w0 = box.clientWidth;
  onResize(() => { if (rmap && box.clientWidth && box.clientWidth !== w0) { w0 = box.clientWidth; fit(); } }).observe(box);
}
document.addEventListener('change', (e) => {
  if (e.target.id === 'routeleave' || e.target.id === 'cmpleave') { routeLeave = +e.target.value; drawRoute(); drawCompare(); return; }
  if (e.target.id !== 'routesel') return;
  store.set('rw.route', { id: e.target.value, rev: false }); drawRoute();
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#routerev')) return;
  const cur = routePick() || { id: document.getElementById('routesel').value, rev: false };
  store.set('rw.route', { id: document.getElementById('routesel').value, rev: cur.id === document.getElementById('routesel').value ? !cur.rev : true }); drawRoute();
});

// ---------- black ice: is there likely ice on the road right now, and when could it refreeze? ----------
// Black ice is a thin clear layer that cameras can't show. It needs water on the road and a road at or below freezing.
// Inputs: the crew report (and its age), the measured air and road temperatures, rain or snow in the last 24 hours,
// and the hourly forecast for tonight.
function blackIce() {
  const r = F.road, hrs = F.hours || [], past = F.past || [];
  if (!hrs.length) return null;
  const pave = paveTxt(r?.pave), sky = crewSky()?.w || '', sn = nearSnow();
  const awayTxt = r?.paveFrom ? ` ${r.paveFrom.mi} mi away` : r?.away ? ` ${r.away},` : ''; // the surface is from the next crew along
  const iceRep = /ice|icy/.test(pave), age = r?.at ? Date.now() - r.at : null;
  const T = tempNow(), Ts = F.surface;
  const cold = (Ts != null ? Ts : T) <= 32, nearCold = (Ts != null ? Ts : T) <= 36.5;
  // Black ice is liquid water that freezes: rain, drizzle, slush or melt. Snow alone leaves a snowy road, not black ice.
  const wet24 = past.reduce((s, h) => s + (h.rain ?? h.qpf ?? 0), 0);
  const wetRep = wetRoad(pave), snowRep = /snow/.test(pave) && !wetRep;
  const liquidNow = hrs[0].type === 'rain' || hrs[0].type === 'mix' || hrs[0].fzra || /rain/.test(sky);
  const fellSnow = sn ? (sn.d24 >= 1 ? `${sn.d24} in of snow in the last 24 hours` : sn.d72 >= 3 ? `${sn.d72} in of snow in the last 3 days` : '') : '';
  const wet = wet24 >= 0.05 || wetRep || liquidNow;
  const falling = liquidNow, snowing = (hrs[0].type === 'snow' && !hrs[0].fzra) || sky === 'snowing';
  const lh = localHour(Date.now(), F.tz), day = lh >= 8 && lh < 16;
  const why = [];
  let lvl;
  const tTxt = `${Math.round(T)}°F${Ts != null ? ` (road surface ${Math.round(Ts)}°F)` : ''}`;
  if (falling && cold) { lvl = 'High'; why.push(`${hrs[0].fzra || /freezing/.test(sky) ? 'Freezing rain' : 'Rain or wet snow'} is falling with the road at or below freezing (${tTxt}).`); }
  else if (iceRep && age != null && age < 3 * 3600e3 && T <= 36) { lvl = 'High'; why.push(`Crews reported ${pave}${awayTxt} ${ago(r.paveFrom?.at || r.at)}, and it is still ${tTxt}.`); }
  else if (cold && iceRep) { lvl = 'High'; why.push(`Crews report ${pave}${awayTxt}${r?.at ? ` (${ago(r.paveFrom?.at || r.at)})` : ''} and it is ${tTxt}, so the ice is staying.`); }
  else if (cold && wet) { lvl = 'High'; why.push(`It is ${tTxt} after ${wet24 >= 0.05 ? `${Math.round(wet24 * 100) / 100} in of rain in the last 24 hours` : `a report of "${pave || 'rain'}"`}: any water left on the road freezes.`); }
  else if (cold && (snowing || snowRep)) { lvl = 'Moderate'; why.push(`${snowing ? 'Snow is falling' : `Crews report ${pave}${awayTxt}`} at ${tTxt}: expect a snowy road more than black ice, but plowed, sanded or worn-through stretches can glaze over.`); }
  else if (iceRep && T >= 38 && !falling) { lvl = 'Low'; why.push(`Crews reported ${pave}${awayTxt} ${ago(r.paveFrom?.at || r.at)}, but it has warmed to ${tTxt} with nothing falling, so most of it has probably melted. Shaded spots and bridges can stay icy.`); }
  else if (nearCold && wet) { lvl = 'Moderate'; why.push(`It is ${tTxt}, close to freezing, after wet weather. Shade, bridges and overpasses freeze first${day ? '' : ', and it is dark'}.`); }
  else if (iceRep) { lvl = 'Moderate'; why.push(`Crews reported ${pave}${awayTxt} ${ago(r.paveFrom?.at || r.at)} and it is ${tTxt}.`); }
  else if (bareIce()) { lvl = 'Moderate'; why.push(`The latest report is clear, but crews reported ${iceWas(bareIce())}${awayTxt && `,${awayTxt.replace(/,$/, '')},`} and it is ${tTxt}: what melted can freeze again.`); }
  else if (nearCold && fellSnow) { lvl = 'Moderate'; why.push(`The ${sn.name} sensor gained ${fellSnow} and it is ${tTxt}: snow left on the road can melt in the sun or under tires and freeze again.`); }
  else if (!wet) { lvl = 'Low'; why.push(`${past.length ? 'No rain in the last 24 hours' : 'No rain forecast now'} and no wet or icy road reported, so there is little water on the road to freeze.`); }
  else { lvl = 'Low'; why.push(`It is ${tTxt}, above freezing${T >= 40 ? '' : ', but watch shaded spots and bridges'}.`); }
  // when it could (re)freeze: the first coming hour at or below freezing, while the road may still be wet
  let later = '';
  if (!cold) {
    const fz = hrs.slice(1, 19).find((h) => h.temp != null && h.temp <= 32);
    const wetBefore = fz && (wet || hrs.slice(0, hrs.indexOf(fz) + 1).some((h) => h.type !== 'dry'));
    if (fz && wetBefore && F.obsTemp && !F.obsTemp.model && F.obsTemp.v <= 32) later = `The air is already at ${Math.round(F.obsTemp.v)}°F, so wet spots can freeze from now on.`;
    else if (fz && wetBefore) later = `Refreeze likely from about ${hourLbl(fz.t, F.tz)}, when the forecast drops to ${Math.round(fz.temp)}°F${fz.type === 'snow' ? (hrs.slice(0, hrs.indexOf(fz)).some((h) => h.type === 'snow') ? ', with snow still falling' : ' as snow starts') : ''}.`;
  }
  return { lvl, why: why.join(' '), later };
}
function drawIce() {
  const b = blackIce();
  if (!b) { set('s-ice', '<p class="muted">No hourly forecast here, so no black-ice estimate.</p>'); return; }
  set('s-ice', `<div class="ice" data-l="${b.lvl}"><b class="icel">${esc(b.lvl)}</b><p>${esc(b.why)}</p></div>
    ${b.later ? `<p><b>Later:</b> ${esc(b.later)}</p>` : ''}
    <p class="small muted">Black ice is a thin clear layer that looks like wet or dry pavement, so cameras can't show it. This estimate combines the crew report and its age, the measured air${F.surface != null ? ' and road' : ''} temperature, rain or snow in the last 24 hours, and tonight's forecast.</p>`);
}

// ---------- crossing planner: the forecast for the hour you'll be on the pass ----------
let planT = null;
// the forecast-only rating for one hour (i) of an hourly list: snow, rain at freezing, wind
function fcRate(all, i) {
  const h = all[i], why = [];
  const sum = (a, b) => snowIn(all.slice(Math.max(0, i - a), i + b));
  const snow6 = sum(6, 1), snow24 = sum(24, 1), snow48 = sum(48, 1);
  const wet12 = all.slice(Math.max(0, i - 12), i).some((x) => x.type !== 'dry');
  const T = h.temp ?? 40;
  let s;
  if (snow6 >= 3) { s = 7; why.push(`${inch(snow6)} in of snow in the 6 hours before: 7.`); }
  else if (snow6 >= 1) { s = 6; why.push(`${inch(snow6)} in of snow in the 6 hours before: 6.`); }
  else if (snow6 >= 0.3) { s = 5; why.push(`Snow falling (${inch(snow6)} in in 6 hours): 5.`); }
  else if (snow24 >= 4) { s = T <= 32 ? 5 : 4; why.push(`${inch(snow24)} in of snow earlier that day${T <= 32 ? ' and below freezing, so packed snow likely remains' : ', likely slush'}: ${s}.`); }
  else if (snow48 >= 6 && T <= 32) { s = 4; why.push(`${inch(snow48)} in of snow in the 2 days before and below freezing, so packed snow and ice likely linger: 4.`); }
  else if (h.type === 'snow') { s = 4; why.push('Light snow: 4.'); }
  else if (h.type !== 'dry' && T <= 32) { s = 4; why.push(`Rain or mix at ${Math.round(T)}°F (ice risk): 4.`); }
  else if (h.type === 'mix') { s = 3; why.push('Rain mixed with snow: 3.'); }
  else if (h.type === 'rain') { s = 1; why.push('Rain, wet road: 1.'); }
  else if (T <= 31 && wet12) { s = 2; why.push('Dry but below freezing after wet weather (black ice risk): 2.'); }
  else { s = 0; why.push('Dry: 0.'); }
  // freezing rain glazes the road: at least 7, at least 8 with a tenth of an inch of ice; it lingers while it stays below freezing
  const win6 = all.slice(Math.max(0, i - 6), i + 1), ice6 = win6.reduce((a, x) => a + (x.ice || 0), 0);
  const ice24 = all.slice(Math.max(0, i - 24), i + 1).reduce((a, x) => a + (x.ice || 0), 0);
  if (ice6 >= 0.1 && s < 8) { s = 8; why.push(`Freezing rain: about ${ice6.toFixed(2)} in of ice in the 6 hours before: at least 8.`); }
  else if (win6.some((x) => x.fzra) && s < 7) { s = 7; why.push('Freezing rain or drizzle forecast: at least 7.'); }
  else if (ice24 >= 0.05 && T <= 32 && s < 6) { s = 6; why.push(`${ice24.toFixed(2)} in of ice earlier and still below freezing: at least 6.`); }
  if ((h.gust || 0) >= 45) { s += 1; why.push(`Gusts to ${Math.round(h.gust)} mph: +1.`); }
  return { s, why };
}
// Bad case: rerun the same hour with each model's snow in place of the blend, and report the worst
function badCase(h, sc) {
  const all = F.allHours || [], i = all.indexOf(h), mh = F.modelHours || [];
  if (i < 0 || mh.length < 2) return '';
  const runs = mh.map((m) => {
    const alt = all.slice(0, i + 1).map((x) => { const v = m.snow.get(x.t); return v == null ? x : { ...x, snow: v, type: v >= 0.05 ? 'snow' : x.type === 'snow' ? 'dry' : x.type }; });
    if (alt.slice(Math.max(0, i - 6)).every((x, k) => !m.snow.has(x.t))) return null;
    const r = fcRate(alt, i), snow6 = snowIn(alt.slice(Math.max(0, i - 6), i + 1));
    let s = r.s; if (F.road?.g === 2 && s < 1) s = 1;
    return { n: m.n, s: Math.min(9, s), snow6 };
  }).filter(Boolean);
  if (runs.length < 2) return '';
  const worst = runs.reduce((a, b) => (b.s > a.s || (b.s === a.s && b.snow6 > a.snow6) ? b : a));
  const best = runs.reduce((a, b) => (b.s < a.s ? b : a));
  const nWorse = runs.filter((r) => r.s >= sc.s + 2).length;
  if (worst.s <= sc.s) return `<p class="small"><b>Bad case:</b> none of the ${runs.length} models rates it worse than ${sc.s}, so the forecast for this hour looks settled.</p>`;
  if (nWorse * 2 >= runs.length) {
    const ss = runs.map((r) => r.s).sort((x, y) => x - y), mid = ss[Math.floor(ss.length / 2)];
    return `<p class="small note warn"><b>The models are snowier:</b> ${nWorse} of ${runs.length} rate this hour 2 or more points worse than ${sc.s} (middle model about ${mid}/10, worst ${worst.s}/10 from ${esc(worst.n)}). The forecast above may be too low; check again closer to the time.</p>`;
  }
  return `<p class="small"><b>Bad case: about ${worst.s}/10</b> if ${esc(worst.n)} is right${worst.snow6 >= 0.1 ? ` (${inch(worst.snow6)} in of snow in the 6 hours before)` : ''}. ${nWorse > 1 ? `${nWorse} of ${runs.length} models` : `Only ${nWorse || 1} of ${runs.length} models`} put it 2 or more points worse than ${sc.s}${best.s < sc.s ? `; the mildest (${esc(best.n)}) gives ${best.s}` : ''}. ${worst.s >= 6 && sc.s < 6 ? 'Carry chains and leave room in your plans.' : ''}</p>`;
}
function crossScore(h) {
  const all = F.allHours || [], i = all.indexOf(h);
  const dH = (h.t - Date.now()) / 3600e3;
  if (F.score && Math.abs(dH) < 3) return { ...F.score, now: true };
  let { s, why } = fcRate(all, i);
  if (F.road?.g === 2 && s < 1) { s = 1; why.push('The carry-chains rule is in place now and usually stays all winter: at least 1.'); }
  // hours out, today's crew report still counts. Snow and ice on the road melt only above freezing: count the hours
  // since now and how warm they are (see carryRate), and keep it while it stays cold
  // an estimate carries too, less a point: part of it is snow falling right now
  if (F.score?.s === 10) why.push('The road is closed now, with no opening time here. This assumes it has reopened by then.');
  if (roadBase() != null && dH >= 3 && dH < 48) {
    const est = F.score.est, road = roadBase(), from = est ? Math.max(0, road - 1) : road, c = carryRate(from, all, Date.now(), h.t), carry = c.s, now = est ? `It's estimated at ${road} now` : `The road rates ${road} now`;
    if (carry > s) {
      why.push(carry >= from ? `${now}, and ${c.warm ? 'too little melting is forecast before then to change it much' : 'it stays near or below freezing until then, so what is on the road should still be there'}: ${carry}.`
        : `${now}; ${c.melt >= c.wear && c.warm ? `about ${c.warm} hour${c.warm > 1 ? 's' : ''} above freezing` : 'plowing and traffic'} before then should ease it: ${carry}.`);
      s = carry;
    }
  }
  if (s < 3 && dH < 24 && h.temp <= 32 && wetRoad(F.road?.pave)) { s = 3; why.push(`Crews report water on the road now ("${paveTxt(F.road.pave)}"), and it is forecast to be ${Math.round(h.temp)}°F then, so it can freeze: at least 3.`); }
  return { s: Math.min(9, s), why, est: true };
}
// How much of today's crew-report rating should still hold at a later hour. Snow and ice on the road melt only above
// freezing: ease 0.03 points per hour for each degree above 32°F (a point in about 8 hours at 36°F, 3 hours at 43°F),
// a little more for rain, plus slow plowing and traffic wear after a day. Melting snow leaves a wet road, not a dry one.
// Fitted to 9 days of ODOT crew reports (Dec 2026): the old "a point for each hour at 35°F" ran 1.4 to 2 points low.
function carryRate(s0, hrs, from, to) {
  const dH = (to - from) / 3600e3, xs = hrs.filter((x) => x.t > from && x.t < to);
  const melt = xs.reduce((a, x) => a + Math.max(0, (x.temp ?? 32) - 32) * 0.03 + (x.type === 'rain' ? 0.1 : 0), 0), wear = Math.max(0, (dH - 24) / 48);
  return { s: Math.max(s0 >= 2 ? 1 : 0, Math.round(s0 - melt - wear)), melt, wear, warm: xs.filter((x) => x.temp >= 33.5).length };
}
// every hour of the chosen day as a colored chip, so the best and worst times show at a glance; tap one to pick it
function hourStrip(hrs, cur, tz) {
  if (hrs.length < 2) return '';
  const r = hrs.map((x) => ({ x, s: crossScore(x).s }));
  const lo = Math.min(...r.map((o) => o.s)), hi = Math.max(...r.map((o) => o.s));
  const best = r.filter((o) => o.s === lo), fmt = (t) => hourOnly(t, tz);
  // the longest run of hours at the lowest rating
  let run = [], top = [];
  for (const o of r) { if (o.s === lo && (!run.length || o.x.t - run[run.length - 1].x.t <= 3600e3)) run.push(o); else run = o.s === lo ? [o] : []; if (run.length > top.length) top = [...run]; }
  const say = lo === hi ? `Same all day: ${lo}/10.` : `Best: ${fmt(top[0].x.t)}${top.length > 1 ? `–${fmt(top[top.length - 1].x.t + 3600e3)}` : ''} (${lo}/10). Worst: ${hi}/10.`;
  return `<p class="small hsay"><b>${esc(say)}</b> Tap an hour.</p>
    <div class="hstrip" role="group" aria-label="Rating by hour">${r.map((o) => `<button type="button" data-ph="${o.x.t}" aria-pressed="${o.x.t === cur.t}" style="--sc:${SCORE_COL[o.s]}" title="${esc(fmt(o.x.t))}: ${o.s}/10"><span>${esc(fmt(o.x.t).replace(/:00/, '').replace(' ', ''))}</span><b>${o.s}</b></button>`).join('')}</div>`;
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-ph]'); if (b) { planT = +b.dataset.ph; drawPlan(); } });
function drawPlan() {
  const all = F.allHours || [], tz = F.tz;
  const future = all.filter((h) => h.t >= Date.now() - 3600e3);
  if (!future.length) { set('s-plan', '<p class="muted">No hourly forecast here.</p>'); return; }
  if (!planT || !future.some((h) => h.t === planT)) planT = future[0].t;
  const days = [...new Set(future.map((h) => h.day))];
  const h = future.find((x) => x.t === planT);
  const sc = crossScore(h);
  const elev = F.elev;
  const typ0 = fallWord(h);
  const sky = h.t <= Date.now() ? crewSky() : null, typ = sky ? `${sky.w} (${sky.by})${h.type === 'dry' ? '; the hourly forecast shows none' : ''}` : typ0;
  const i = all.indexOf(h), snow6 = snowIn(all.slice(Math.max(0, i - 6), i + 1));
  const sun = F.om?.daily?.sunrise ? F.om.daily.sunrise.map((r, k) => [r * 1000, F.om.daily.sunset[k] * 1000]).find(([r]) => dayKey(r, tz) === h.day) : null;
  const dark = sun && (h.t < sun[0] || h.t > sun[1]);
  const lead = (h.t - Date.now()) / 3600e3;
  const facts = [
    `${Math.round(hrTemp(h))}°F, ${typ}${h.snow >= 0.05 ? ` (${inch(h.snow)} in that hour)` : ''}`,
    h.level != null && elev ? `Snow level about ${(Math.round(Math.max(0, h.level) / 100) * 100).toLocaleString()} ft, ${h.level <= elev ? 'below' : 'above'} ${/pass/i.test(`${current?.name} ${current?.kind || ''}`) ? 'the pass' : 'this spot'} (${elev.toLocaleString()} ft)` : '',
    snow6 >= 0.1 ? `${inch(snow6)} in of snow in the 6 hours before` : '',
    h.gust ? `Gusts ${Math.round(h.gust)} mph` : '',
    sun ? (dark ? `Dark (daylight ${fmtIn(sun[0], tz, { hour: 'numeric', minute: '2-digit' })} to ${fmtIn(sun[1], tz, { hour: 'numeric', minute: '2-digit' })})` : `Daylight until ${fmtIn(sun[1], tz, { hour: 'numeric', minute: '2-digit' })}`) : '',
  ].filter(Boolean);
  set('s-plan', `<form class="plan" onsubmit="return false">
      <label>Day <select id="planday">${days.map((d) => `<option value="${d}"${d === h.day ? ' selected' : ''}>${esc(d === dayKey(Date.now(), tz) ? 'Today' : fmtDay(d))}</option>`).join('')}</select></label>
      <label>Time <select id="planhour">${future.filter((x) => x.day === h.day).map((x) => `<option value="${x.t}"${x.t === h.t ? ' selected' : ''}>${esc(hourOnly(x.t, tz))}</option>`).join('')}</select></label>
    </form>
    ${hourStrip(future.filter((x) => x.day === h.day), h, tz)}
    <div class="ratehead">${scoreBadge(sc, true)}<div><p class="rw">${esc(sc.now ? RATE_WORD(sc) : FC_WORD(sc.s))}${sc.now ? ` <span class="small muted rwnote">${lead < 1 ? 'Now: the current rating' : sc.est ? 'From the current estimate (next 3 hours)' : 'From the current crew report (next 3 hours)'}</span>` : ' <span class="small muted rwnote">Forecast estimate</span>'}</p>
      <p class="small">${esc(facts.join(' · '))}</p></div></div>
    ${sc.now ? '' : `<ul class="why small">${sc.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`}
    ${sc.now ? '' : badCase(h, sc)}
    ${lead > 48 ? '<p class="small">More than 2 days out, the timing and snow level often miss by hours and 1,000 ft or more, so check again the day before.</p>' : ''}<p class="small muted">Chain rules are set by the DOT on the day, and plows can make a road better than this. Check the official report before you leave.</p>`);
}
document.addEventListener('change', (e) => {
  if (e.target.id === 'planday') { const h = (F.allHours || []).find((x) => x.day === e.target.value && x.t >= Date.now() - 3600e3 && localHour(x.t, F.tz) >= (e.target.value === dayKey(Date.now(), F.tz) ? 0 : 8)); if (h) planT = h.t; drawPlan(); }
  if (e.target.id === 'planhour') { planT = +e.target.value; drawPlan(); }
});

// ---------- your road log: rate the road after a drive, next to what the app said ----------
const HIST = 'rw.hist', LOG = 'rw.log';
function keepScore(p, sc) {
  if (!sc) return;
  const now = Date.now(), h = store.get(HIST, []).filter((x) => now - x.t < 30 * 864e5);
  const last = h.filter((x) => x.id === p.id).pop();
  if (!last || now - last.t > 20 * 60e3 || last.s !== sc.s) h.push({ id: p.id, t: now, s: sc.s });
  store.set(HIST, h.slice(-600));
}
function appScoreAt(id, t) {
  const h = store.get(HIST, []).filter((x) => x.id === id && Math.abs(x.t - t) <= 2.5 * 3600e3).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t));
  return h.length ? h[0].s : null;
}
let logPick = { you: null, surf: '' };
function drawLog() {
  const p = current, log = store.get(LOG, []);
  const pairs = log.filter((x) => x.app != null);
  const diff = pairs.length ? pairs.reduce((s, x) => s + (x.app - x.you), 0) / pairs.length : 0;
  const SURF = ['Dry', 'Wet', 'Slush', 'Packed snow', 'Ice'];
  set('s-log', `<div id="logchk">${F.checkSc ? checkBox(F.checkSc) : ''}</div>
    <p class="small">Want more detail? Give your own 0–10 and what the surface was. It is saved on this device next to what the app said at that time.</p>
    <form class="logf" onsubmit="return false">
      <label>When <select id="logwhen">${[[0, 'Just now'], [1, '1 hour ago'], [2, '2 hours ago'], [3, '3 hours ago'], [5, '5 hours ago']].map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
      <div class="pick" role="group" aria-label="Your rating, 0 dry to 10 closed">${[...Array(11).keys()].map((n) => `<button type="button" data-you="${n}" aria-pressed="${logPick.you === n}" style="--sc:${SCORE_COL[n]}">${n}</button>`).join('')}</div>
      <div class="pick" role="group" aria-label="Road surface">${SURF.map((x) => `<button type="button" data-surf="${x}" aria-pressed="${logPick.surf === x}">${x}</button>`).join('')}</div>
      <input id="lognote" maxlength="140" placeholder="Note (optional), e.g. heavy rain, standing water">
      <button type="button" id="logsave" class="go"${logPick.you == null ? ' disabled' : ''}>Save for ${esc(p.name)}</button>
    </form>
    <p class="small"><button type="button" class="linkish" data-devs>Get my log and settings on another device</button></p>
    ${log.length ? `${pairs.length >= 3 ? `<p class="take">${Math.abs(diff) < 0.75 ? `Across ${pairs.length} drives the app has been close to you (off by ${Math.abs(diff).toFixed(1)} on average).` : `Across ${pairs.length} drives the app rated roads ${Math.abs(diff).toFixed(1)} ${diff > 0 ? 'worse' : 'better'} than you did on average.`}</p>` : `<p class="small muted">${pairs.length} of 3 drives needed before a comparison means anything.</p>`}
      <table class="vt"><thead><tr><th>When</th><th>Place</th><th>You</th><th>App</th><th>Road</th></tr></thead><tbody>
      ${log.slice().reverse().slice(0, 15).map((x) => `<tr><td>${esc(fmtTime(x.t))}</td><td>${esc(x.name)}</td><td><b>${x.you}</b></td><td>${x.app ?? '–'}</td><td>${esc([x.surf, x.note].filter(Boolean).join(': '))}</td></tr>`).join('')}</tbody></table>
      <p><button type="button" id="logcopy">Copy my log</button> <span class="small muted">Paste it to Claude to retune the rating. "App –" means the app wasn't opened within about 2 hours of that drive.</span></p>` : ''}`);
}
document.addEventListener('click', (e) => {
  const y = e.target.closest('[data-you]'), sf = e.target.closest('[data-surf]');
  if (y) { logPick.you = +y.dataset.you; drawLog(); return; }
  if (sf) { logPick.surf = logPick.surf === sf.dataset.surf ? '' : sf.dataset.surf; drawLog(); return; }
  if (e.target.id === 'logsave' && logPick.you != null) {
    const t = Date.now() - (+$('#logwhen').value) * 3600e3;
    const app = appScoreAt(current.id, t) ?? (Date.now() - t < 3600e3 && F.score ? F.score.s : null);
    const log = store.get(LOG, []);
    log.push({ t, id: current.id, name: current.name, you: logPick.you, app, surf: logPick.surf, note: $('#lognote').value.trim().slice(0, 140) });
    store.set(LOG, log.slice(-300));
    logPick = { you: null, surf: '' };
    drawLog();
  }
  if (e.target.id === 'logcopy') {
    const rows = store.get(LOG, []).map((x) => [new Date(x.t).toISOString(), x.name, x.you, x.app ?? '', x.surf, x.note].join('\t'));
    navigator.clipboard?.writeText(['when\tplace\tyou\tapp\tsurface\tnote', ...rows].join('\n')).then(() => { e.target.textContent = 'Copied'; }, () => { e.target.textContent = 'Copy failed'; });
  }
});

// ---------- offline: last good data, served by the service worker ----------
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {}); // quiet: no offline copy, everything else works

// ---------- the ski areas' own cameras (scripts/fetch-mtcams.mjs) ----------
let mtCams = [];
const mtJump = () => document.querySelectorAll('.mtjump').forEach((b) => { b.hidden = !mtCams.length; b.textContent = `Mountain cameras (${mtCams.length})`; });
async function loadMtCams(p, t) {
  mtCams = []; mtJump(); const box = document.getElementById('s-mtcams'); box.hidden = true;
  let d; try { d = await cached('mtcams', 10 * 60e3, () => getJSON('data/mtcams.json')); } catch { d = null; }
  if (t !== token) return;
  const near = (d?.resorts || []).map((r) => ({ ...r, km: km(p.lat, p.lon, r.lat, r.lon) })).filter((r) => r.km <= 14).sort((a, b) => !a.cams.length - !b.cams.length || a.km - b.km), own = near.some((r) => r.km < 4);
  const shot = (r, c) => { const i = mtCams.push({ title: c.n, url: c.img || c.pic, play: c.play, src: c.src === 'WSDOT' ? 'WSDOT' : r.name, page: r.page, pageName: `${r.name}'s site`, about: c.play ? 'live video, in the ski area\'s own player' : c.src === 'WSDOT' ? 'a still camera run by WSDOT' : 'a still camera run by the ski area' }) - 1;
    const late = c.photoAt && d.at - c.photoAt > 90 * 60e3, pic = c.big ? null : c.img || c.pic; // an old photo says so; a very big one only loads on tap
    return `<figure><button type="button" class="camopen${c.play ? ' vid' : ''}${pic ? '' : ' nopic'}" data-cam="${i}" data-camset="mt" aria-label="Open the camera: ${esc(c.n)}, ${esc(r.name)}">${pic ? `<img loading="lazy" src="${esc(`${pic}?t=${Math.floor(Date.now() / 300e3)}`)}" alt="${esc(c.n)}" onerror="${c.play ? "this.parentNode.classList.add('nopic');this.remove()" : "this.closest('figure').classList.add('camoff')"}">` : ''}</button><figcaption>${esc(c.n)}${c.src === 'WSDOT' ? ' <span class="muted">· WSDOT</span>' : ''}${late ? ` <span class="muted">· photo from ${esc(ago(c.photoAt))}</span>` : ''}</figcaption></figure>`; };
  const html = near.filter((r) => r.cams.length || r.page).map((r) => (r.cams.length ? `<h3>${esc(r.name)}${r.km >= 4 ? ` <span class="muted small">${Math.round(r.km * 0.621)} mi away</span>` : ''}</h3><div class="cams">${r.cams.map((c) => shot(r, c)).join('')}</div><p class="small"><a href="${esc(r.page)}" target="_blank" rel="noopener">Camera page on ${esc(r.name)}'s site</a></p>`
    : `<p><a href="${esc(r.page)}" target="_blank" rel="noopener">${esc(r.name)}'s cameras</a> <span class="muted">play only on its own site.</span></p>`));
  if (!own && p.ski && p.kind === 'Ski area') html.unshift(`<p class="muted">This ski area's cameras aren't connected here. <a href="${esc(p.ski)}" target="_blank" rel="noopener">Open its own site</a></p>`);
  if (!html.length) return;
  set('s-mtcams', html.join('') + (mtCams.length ? `<p class="small muted">Tap one to watch.${mtCams.some((c) => c.play) ? ' ▶ is live video. A dark tile has no current picture to show until you open it.' : ''} They come from the ski areas, so one can be off at night or iced over.</p>` : ''));
  box.hidden = false; mtJump(); if (mtCams.length) srcNote('Ski area cameras', d.at);
}

// ---------- live camera viewer: the newest photo, reloaded every 30 seconds ----------
let camList = [], camAt = 0, camTimer = null;
const camSrc = (c, fresh) => `${c.url}${c.url.includes('?') ? '&' : '?'}t=${fresh ? Date.now() : Math.floor(Date.now() / 60e3)}`;
const camBox = document.createElement('div');
camBox.id = 'camview'; camBox.hidden = true;
camBox.setAttribute('role', 'dialog'); camBox.setAttribute('aria-modal', 'true');
camBox.innerHTML = `<div class="cvpanel"><div class="cvtop"><p class="cvtitle"></p><button type="button" class="cvx" aria-label="Close">×</button></div>
  <div class="cvimg"><img alt=""><p class="cverr" hidden>Couldn't load the newest photo. Showing the last one.</p></div>
  <div class="cvbar"><button type="button" class="cvprev" aria-label="Previous camera">‹</button><p class="cvinfo small"></p><button type="button" class="cvnext" aria-label="Next camera">›</button></div>
  <p class="small cvlink"></p></div>`;
document.body.appendChild(camBox);
const camPlayer = (src, title) => { camBox.querySelector('.cvimg iframe')?.remove(); camBox.querySelector('.cvimg img').hidden = !!src;
  if (src) { const f = document.createElement('iframe'); f.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture'; f.allowFullscreen = true; f.referrerPolicy = 'strict-origin-when-cross-origin'; f.title = title; f.src = src; camBox.querySelector('.cvimg').prepend(f); } };
function camLoad() {
  const c = camList[camAt]; if (!c || c.play) return;
  const img = camBox.querySelector('.cvimg img'), pre = new Image(), want = camAt;
  pre.onload = () => { if (want !== camAt) return; img.src = pre.src; camBox.querySelector('.cverr').hidden = true;
    camBox.querySelector('.cvinfo').textContent = `${c.about ? 'Photo' : 'Live'} · checked ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })} · next check in 30 s`; };
  pre.onerror = () => { if (want === camAt) camBox.querySelector('.cverr').hidden = false; };
  pre.src = camSrc(c, true);
}
function camOpen(i) {
  camAt = (i + camList.length) % camList.length;
  const c = camList[camAt];
  camBox.querySelector('.cvtitle').textContent = `${c.title} · ${c.src}${camList.length > 1 ? ` (${camAt + 1} of ${camList.length})` : ''}`;
  const img = camBox.querySelector('.cvimg img'); img.alt = c.title; camPlayer(c.play, c.title); camBox.querySelector('.cverr').hidden = true;
  if (c.play) img.removeAttribute('src'); else img.src = camSrc(c);
  camBox.querySelector('.cvinfo').textContent = c.play ? 'Live video from the ski area' : 'Loading the newest photo';
  camBox.querySelector('.cvlink').innerHTML = c.page ? `<a href="${esc(c.page)}" target="_blank" rel="noopener">Open on ${esc(c.pageName)}</a> · ${esc(c.about || 'a still camera, updated by the DOT about once a minute')}` : '';
  camBox.querySelectorAll('.cvprev, .cvnext').forEach((b) => { b.hidden = camList.length < 2; });
  camBox.hidden = false; document.body.classList.add('noscroll');
  camLoad(); clearInterval(camTimer); camTimer = setInterval(() => { if (!document.hidden) camLoad(); }, 30e3);
}
function camClose() { camPlayer(null); camBox.hidden = true; document.body.classList.remove('noscroll'); clearInterval(camTimer); camTimer = null; }
document.addEventListener('click', (e) => {
  const o = e.target.closest('[data-cam]');
  if (o) { camList = o.dataset.camset === 'route' ? routeCams : o.dataset.camset === 'mt' ? mtCams : placeCams; camOpen(+o.dataset.cam); return; }
  if (camBox.hidden) return;
  if (e.target.closest('.cvx') || e.target === camBox) camClose();
  else if (e.target.closest('.cvprev')) camOpen(camAt - 1);
  else if (e.target.closest('.cvnext')) camOpen(camAt + 1);
});
document.addEventListener('keydown', (e) => {
  if (camBox.hidden) return;
  if (e.key === 'Escape') camClose(); else if (e.key === 'ArrowLeft') camOpen(camAt - 1); else if (e.key === 'ArrowRight') camOpen(camAt + 1);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && !camBox.hidden) camLoad(); });

// ---------- pages ----------
// ---------- page menu: press and hold a page, then drag it to reorder; the order is saved ----------
const NAV_DEFAULT = ['today', 'road', 'weather', 'snow', 'map3d', 'avalanche', 'trip', 'coast', 'ask', 'sources'];
// your own names for the pages: { id: name }; the original labels (and the phone's short ones) are kept to restore
const NAV_LABELS = {};
document.querySelectorAll('nav.side [data-goto-nav]').forEach((b) => { const sp = b.querySelector('svg + span'); if (!sp) return;
  NAV_LABELS[b.dataset.gotoNav] = { html: sp.innerHTML, lg: (sp.querySelector('.lg') || sp).textContent.trim() }; });
function applyNavNames() {
  const names = store.get('rw.navNames', {}) || {};
  document.querySelectorAll('nav.side [data-goto-nav]').forEach((b) => {
    const sp = b.querySelector('svg + span'), d = NAV_LABELS[b.dataset.gotoNav], nm = String(names[b.dataset.gotoNav] || '').trim();
    if (!sp || !d) return;
    if (nm) { sp.textContent = nm; b.title = nm === d.lg ? '' : `${nm} (${d.lg})`; } else { sp.innerHTML = d.html; b.removeAttribute('title'); }
  });
}
applyNavNames();
document.addEventListener('input', (e) => {
  const id = e.target.dataset?.pname; if (!id) return;
  const names = { ...(store.get('rw.navNames', {}) || {}) }, v = e.target.value.trim();
  if (v && v !== NAV_LABELS[id]?.lg) names[id] = v; else delete names[id];
  store.set('rw.navNames', Object.keys(names).length ? names : null);
  applyNavNames(); navEdges(); drawGroupsUI?.();
  const rb = document.getElementById('pnreset'); if (rb) rb.disabled = !Object.keys(names).length;
});
document.addEventListener('click', (e) => {
  if (e.target.id !== 'pnreset') return;
  store.set('rw.navNames', null); applyNavNames(); navEdges();
  document.querySelectorAll('[data-pname]').forEach((i) => { i.value = ''; }); e.target.disabled = true;
});
// your own groups of pages: [{ name, ids }]; pages in no group sit at the top, in their saved order
const navGroups = () => (store.get('rw.navGroups', null) || []).filter((g) => g && typeof g.name === 'string' && Array.isArray(g.ids));
const navLabel = (id) => { const b = document.querySelector(`nav.side [data-goto-nav="${id}"]`); return (b?.querySelector('.lg')?.textContent || b?.textContent || id).trim(); };
function applyNavOrder() {
  const n = document.querySelector('nav.side'); if (!n) return;
  n.querySelectorAll('.navhead').forEach((h) => h.remove());
  const order = [...(store.get('rw.navOrder', null) || NAV_DEFAULT)], groups = navGroups();
  // a page added after you saved your own order goes where it sits by default, not to the end
  NAV_DEFAULT.forEach((id, i) => { if (!order.includes(id)) order.splice(order.indexOf(NAV_DEFAULT[i - 1]) + 1, 0, id); });
  const inGroup = new Set(groups.flatMap((g) => g.ids));
  const btns = [...n.querySelectorAll('[data-goto-nav]')], by = (id) => btns.find((b) => b.dataset.gotoNav === id);
  const rank = (b) => { const i = order.indexOf(b.dataset.gotoNav); return i < 0 ? 99 : i; };
  btns.forEach((b) => b.classList.remove('navhid'));
  btns.filter((b) => !inGroup.has(b.dataset.gotoNav)).sort((a, b) => rank(a) - rank(b)).forEach((b) => n.append(b));
  groups.forEach((g, i) => {
    const shut = navShut().includes(g.name);
    const h = document.createElement('button'); h.type = 'button'; h.className = `navhead${shut ? ' shut' : ''}`; h.dataset.group = i;
    h.setAttribute('aria-expanded', String(!shut)); h.title = shut ? `Show ${g.name}` : `Hide ${g.name}`;
    h.innerHTML = `<svg class="navcaret" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${esc(g.name || 'Group')}</span>${shut ? `<span class="navcount">${g.ids.length}</span>` : ''}`;
    n.append(h);
    g.ids.map(by).filter(Boolean).forEach((b) => { b.classList.toggle('navhid', shut); n.append(b); });
  });
}
// groups you folded shut, by name
const navShut = () => store.get('rw.navShut', []);
document.addEventListener('click', (e) => {
  const h = e.target.closest?.('nav.side .navhead'); if (!h) return;
  const g = navGroups()[+h.dataset.group]; if (!g) return;
  const shut = navShut().filter((x) => x !== g.name);
  if (h.getAttribute('aria-expanded') === 'true') shut.push(g.name);
  store.set('rw.navShut', shut); applyNavOrder(); navEdges();
  document.querySelector(`nav.side .navhead[data-group="${h.dataset.group}"]`)?.focus();
});
// read groups and order back from the menu after a drag
function saveNavFromMenu() {
  const n = document.querySelector('nav.side'); if (!n) return;
  const groups = navGroups().map((g) => ({ name: g.name, ids: [] })), top = [];
  let cur = null;
  for (const el of n.children) {
    if (el.classList.contains('navhead')) cur = groups[+el.dataset.group];
    else if (el.dataset.gotoNav) (cur ? cur.ids : top).push(el.dataset.gotoNav);
  }
  store.set('rw.navGroups', groups.length ? groups : null);
  store.set('rw.navOrder', !groups.length && top.join() === NAV_DEFAULT.join() ? null : [...top, ...groups.flatMap((g) => g.ids)]);
  drawGroupsUI();
}
function setGroups(groups) { store.set('rw.navGroups', groups.length ? groups : null); applyNavOrder(); navEdges(); drawGroupsUI(); }
function drawGroupsUI() {
  const box = document.getElementById('navgroups'); if (!box) return;
  const groups = navGroups(), ids = [...document.querySelectorAll('nav.side [data-goto-nav]')].map((b) => b.dataset.gotoNav);
  const gOf = (id) => groups.findIndex((g) => g.ids.includes(id));
  box.innerHTML = `${groups.length ? `<div class="glist">${groups.map((g, i) => `<div class="grow"><input type="text" maxlength="24" value="${esc(g.name)}" data-gname="${i}" aria-label="Group name">
      <button type="button" class="btn ghost" data-gup="${i}" aria-label="Move ${esc(g.name)} up"${i ? '' : ' disabled'}>↑</button>
      <button type="button" class="btn ghost" data-gdel="${i}">Remove</button></div>`).join('')}</div>` : '<p class="small muted">No groups yet.</p>'}
    <p><button type="button" class="btn" id="gadd">Add a group</button></p>
    ${groups.length ? `<div class="gpages">${ids.map((id) => `<label class="gpage"><span>${esc(navLabel(id))}</span><select data-gpage="${esc(id)}"><option value="-1">No group (top)</option>${groups.map((g, i) => `<option value="${i}"${gOf(id) === i ? ' selected' : ''}>${esc(g.name || 'Group')}</option>`).join('')}</select></label>`).join('')}</div>` : ''}`;
  const rb = document.getElementById('navreset'); if (rb) rb.disabled = !store.get('rw.navOrder', null) && !store.get('rw.navGroups', null);
}
document.addEventListener('click', (e) => {
  const t = e.target; if (!t.closest?.('#navgroups')) return;
  const g = navGroups();
  if (t.id === 'gadd') { g.push({ name: `Group ${g.length + 1}`, ids: [] }); setGroups(g); document.querySelector(`[data-gname="${g.length - 1}"]`)?.select(); }
  else if (t.dataset.gdel != null) { g.splice(+t.dataset.gdel, 1); setGroups(g); }
  else if (t.dataset.gup != null) { const i = +t.dataset.gup; if (i > 0) { [g[i - 1], g[i]] = [g[i], g[i - 1]]; setGroups(g); } }
});
document.addEventListener('change', (e) => {
  const t = e.target; if (!t.closest?.('#navgroups')) return;
  const g = navGroups();
  if (t.dataset.gname != null) { const old = g[+t.dataset.gname].name, nw = t.value.trim() || 'Group'; g[+t.dataset.gname].name = nw; store.set('rw.navShut', navShut().map((x) => (x === old ? nw : x))); setGroups(g); }
  else if (t.dataset.gpage) { const id = t.dataset.gpage, to = +t.value; g.forEach((x) => { x.ids = x.ids.filter((y) => y !== id); }); if (to >= 0) g[to].ids.push(id); setGroups(g); }
});
applyNavOrder();
(() => {
  const n = document.querySelector('nav.side'); if (!n) return;
  let hold = null, drag = null, start = null, swallow = false, last = null, edge = null;
  const horiz = () => getComputedStyle(n).flexDirection === 'row';
  const stop = () => { clearTimeout(hold); hold = null; };
  n.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-goto-nav]'); if (!b || e.button > 0) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    hold = setTimeout(() => { // held long enough: pick it up
      drag = b; b.classList.add('navdrag'); n.classList.add('navsorting'); last = null; edge = requestAnimationFrame(tick);
      try { b.setPointerCapture(start.id); } catch {} // quiet: an old browser without it can still drag
      navigator.vibrate?.(15);
    }, e.pointerType === 'mouse' ? 300 : 420);
  });
  n.addEventListener('pointermove', (e) => {
    if (!drag) { if (hold && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) stop(); return; } // moved first: a scroll or a click, not a hold
    e.preventDefault();
    last = e; place();
  });
  const place = () => {
    if (!drag || !last) return;
    const h = horiz(), pos = h ? last.clientX : last.clientY;
    const others = [...n.querySelectorAll('[data-goto-nav], .navhead')].filter((x) => x !== drag && getComputedStyle(x).display !== 'none');
    const before = others.find((x) => { const r = x.getBoundingClientRect(); return pos < (h ? r.left + r.width / 2 : r.top + r.height / 2); });
    if (before) { if (drag.nextElementSibling !== before) n.insertBefore(drag, before); } else if (n.lastElementChild !== drag) n.append(drag);
  };
  // on the phone bar, holding near an edge keeps scrolling so you can reach pages off screen
  const tick = () => { if (!drag) { edge = null; return; } if (horiz() && last) { const r = n.getBoundingClientRect(); const d = last.clientX < r.left + 40 ? -6 : last.clientX > r.right - 40 ? 6 : 0; if (d) { n.scrollLeft += d; place(); } } edge = requestAnimationFrame(tick); };
  const end = () => {
    stop();
    if (!drag) return;
    drag.classList.remove('navdrag'); n.classList.remove('navsorting'); drag = null; swallow = true; setTimeout(() => { swallow = false; }, 120); navEdges();
    saveNavFromMenu();
  };
  n.addEventListener('pointerup', end); n.addEventListener('pointercancel', end);
  n.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false }); // no page scroll while dragging
  n.addEventListener('contextmenu', (e) => { if (hold || drag) e.preventDefault(); }); // a long press must not open the phone's menu
  n.addEventListener('click', (e) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true); // dropping is not a tap
  document.addEventListener('click', (e) => { if (e.target.id !== 'navreset') return; store.set('rw.navOrder', null); store.set('rw.navGroups', null); store.set('rw.navShut', []); applyNavOrder(); navEdges(); drawGroupsUI(); });
})();

// ---------- your own "More detail" folds: highlight part of a card, right-click (or tap Options on a phone), More detail ----------
// A fold is saved as where its pieces sit in the card (tag, class and position), so it comes back after every refresh
// even when the numbers inside change. Saved in rw.folds: [{ id, card, paths: [[seg, ...], ...] }]
const FOLD_SKIP = 'ufold';
const segOf = (el) => { const cls = [...el.classList].filter((c) => c !== FOLD_SKIP).sort().join('.'); return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`; };
const realKids = (el) => [...el.children].flatMap((c) => (c.classList.contains(FOLD_SKIP) ? [...c.children].filter((x) => x.tagName !== 'SUMMARY') : [c]));
function foldPath(el, body) {
  const path = [];
  for (let e = el; e && e !== body; e = e.parentElement) {
    if (e.classList.contains(FOLD_SKIP)) continue;
    let par = e.parentElement; while (par && par.classList.contains(FOLD_SKIP)) par = par.parentElement;
    const sib = realKids(par).filter((x) => segOf(x) === segOf(e));
    path.unshift(`${segOf(e)}#${sib.indexOf(e)}`);
  }
  return path;
}
function foldFind(body, path) {
  let e = body;
  for (const p of path) {
    const [seg, n] = p.split('#');
    e = realKids(e).filter((x) => segOf(x) === seg)[+n];
    if (!e) return null;
  }
  return e;
}
const foldRules = () => store.get('rw.folds', []) || [];
const foldOpen = new Set(); // folds you opened stay open across refreshes until you reload
let foldBusy = false, foldObs = null;
function applyFolds(card) {
  const body = card?.querySelector(':scope > .body'); if (!body) return;
  const rules = foldRules().filter((r) => r.card === card.id);
  if (!rules.length && !body.querySelector(`.${FOLD_SKIP}`)) return;
  foldBusy = true;
  body.querySelectorAll(`details.${FOLD_SKIP}`).forEach((d) => { if (d.open) foldOpen.add(d.dataset.fold); d.replaceWith(...[...d.childNodes].filter((n) => n.nodeName !== 'SUMMARY')); });
  for (const r of rules) {
    const els = r.paths.map((pt) => foldFind(body, pt)).filter(Boolean);
    if (!els.length || els.some((e) => e.closest(`.${FOLD_SKIP}`))) continue;
    // one fold per run of neighbours sharing a parent
    const groups = [];
    els.forEach((e) => { const g = groups[groups.length - 1]; if (g && g[0].parentElement === e.parentElement) g.push(e); else groups.push([e]); });
    for (const g of groups) {
      const d = document.createElement('details');
      d.className = `more ${FOLD_SKIP}`; d.dataset.fold = r.id; if (foldOpen.has(r.id)) d.open = true;
      d.innerHTML = `<summary>${esc(r.name || 'More detail')}</summary>`;
      g[0].before(d); g.forEach((e) => d.append(e));
    }
  }
  foldObs?.takeRecords(); // these changes are ours, not a card redrawing
  foldBusy = false;
}
const applyAllFolds = () => { const ids = new Set(foldRules().map((r) => r.card)); document.querySelectorAll('main .card').forEach((c) => { if (ids.has(c.id) || c.querySelector(`.${FOLD_SKIP}`)) applyFolds(c); }); };
{ // re-fold whenever a card redraws itself (every refresh, a tapped day, a changed menu)
  let q = new Set(), raf = 0;
  foldObs = new MutationObserver((ms) => {
    if (foldBusy || !foldRules().length) return;
    for (const m of ms) { const c = m.target.closest?.('main .card'); if (c && !(m.target.closest?.(`.${FOLD_SKIP}`) && m.addedNodes.length === 0)) q.add(c); }
    if (q.size && !raf) raf = requestAnimationFrame(() => { raf = 0; const cs = [...q]; q = new Set(); cs.forEach(applyFolds); });
  });
  foldObs.observe(document.querySelector('main.grid') || document.body, { childList: true, subtree: true });
}
document.addEventListener('toggle', (e) => { const d = e.target; if (!d.dataset?.fold) return; if (d.open) foldOpen.add(d.dataset.fold); else foldOpen.delete(d.dataset.fold); }, true);
function setFoldName(id, name) { store.set('rw.folds', foldRules().map((r) => (r.id === id ? { ...r, name: name || undefined } : r))); }
function unfold(d) { const card = d.closest('.card'); store.set('rw.folds', foldRules().filter((r) => r.id !== d.dataset.fold)); foldOpen.delete(d.dataset.fold); applyFolds(card); drawFoldCount(); }
// what the highlight covers: whole paragraphs, lines, tables or lists (never half a table)
function selBlocks(range) {
  let c = range.commonAncestorContainer; if (c.nodeType !== 1) c = c.parentElement;
  const card = c.closest('main .card'), body = card?.querySelector(':scope > .body');
  if (!body || !body.contains(c)) return null;
  const BAD = /^(TR|TD|TH|TBODY|THEAD|TFOOT|LI|DT|DD|SUMMARY|OPTION|CAPTION|COLGROUP)$/;
  const inline = (e) => /^inline/.test(getComputedStyle(e).display) && !/^(TABLE)$/.test(e.tagName);
  // climb out of text, inline bits and table/list insides to a real block
  while (c !== body && (inline(c) || BAD.test(c.tagName) || c.classList.contains(FOLD_SKIP))) c = c.parentElement;
  let blocks;
  const kids = realKids(c).filter((k) => range.intersectsNode(k) && k.tagName !== 'SUMMARY');
  if (c === body || kids.length > 1 && kids.every((k) => !BAD.test(k.tagName) && !inline(k))) blocks = kids;
  else blocks = [c];
  // a table sits in a .scroll box: fold the box
  blocks = blocks.map((b) => (b.tagName === 'TABLE' && b.parentElement.classList.contains('scroll') ? b.parentElement : b));
  if (!blocks.length || blocks.some((b) => b === body)) return null;
  return { card, body, blocks };
}
function addFold(sel) {
  const paths = sel.blocks.map((b) => foldPath(b, sel.body));
  const id = `f${Date.now().toString(36)}`;
  store.set('rw.folds', [...foldRules(), { id, card: sel.card.id, paths }]);
  applyFolds(sel.card); drawFoldCount();
}
function drawFoldCount() {
  const n = foldRules().length, b = document.getElementById('foldreset'), t = document.getElementById('foldcount');
  if (b) b.disabled = !n; if (t) t.textContent = n ? `You have ${n} fold${n === 1 ? '' : 's'}.` : 'No folds yet.';
}
document.addEventListener('click', (e) => { if (e.target.id !== 'foldreset') return; store.set('rw.folds', null); foldOpen.clear(); applyAllFolds(); drawFoldCount(); });
// the menu
{
  const menu = document.createElement('div'); menu.id = 'selmenu'; menu.setAttribute('role', 'menu'); menu.hidden = true; document.body.append(menu);
  const pill = document.createElement('button'); pill.id = 'selpill'; pill.type = 'button'; pill.textContent = 'Options'; pill.hidden = true; document.body.append(pill);
  let cur = null;
  const hide = () => { menu.hidden = true; cur = null; };
  let lastXY = [0, 0];
  const place = (x, y) => { lastXY = [x, y]; menu.hidden = false; const w = menu.offsetWidth, h = menu.offsetHeight; menu.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`; menu.style.top = `${Math.max(8, Math.min(y, innerHeight - h - 8))}px`; };
  // the menu for one of your folds: the only way to remove it, so it can't be hit by accident
  var renameFold = (d, b) => {
    const rule = foldRules().find((x) => x.id === d.dataset.fold); if (!rule) return;
    menu.innerHTML = `<form class="fname"><label><b>Name for this fold</b><input type="text" maxlength="40" value="${esc(rule.name || '')}" placeholder="More detail" autocomplete="off" spellcheck="false"></label>
      <div class="fbtns"><button type="submit" class="fsave"><b>Save</b></button><button type="button" data-m="cancel"><b>Cancel</b></button></div><span class="small muted">Leave it empty for "More detail".</span></form>`;
    place(...lastXY); cur = { fold: d, renaming: true };
    const inp = menu.querySelector('input'); inp.focus(); inp.select();
    menu.querySelector('form').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const nm = inp.value.trim(), card = d.closest('.card');
      setFoldName(rule.id, nm === 'More detail' ? '' : nm); hide(); applyFolds(card);
    });
  };
  const foldMenu = (d, x, y) => {
    cur = { fold: d };
    const rule = foldRules().find((x) => x.id === d.dataset.fold);
    menu.innerHTML = `<button type="button" role="menuitem" data-m="rename"><b>Rename</b><span>Now: "${esc(rule?.name || 'More detail')}"</span></button>
      <button type="button" role="menuitem" data-m="unfold"><b>Stop folding this</b><span>Show it always, without the "More detail" link</span></button>
      <button type="button" role="menuitem" data-m="cancel"><b>Cancel</b></button>`;
    place(x, y);
  };
  document.addEventListener('contextmenu', (e) => { const sm = e.target.closest?.('details.ufold > summary'); if (!sm) return; e.preventDefault(); e.stopImmediatePropagation(); foldMenu(sm.parentElement, e.clientX, e.clientY); }, true);
  // iPhone Safari has no contextmenu event: hold "More detail" for half a second instead
  let lp = 0, lpAt = null;
  document.addEventListener('touchstart', (e) => { const sm = e.target.closest?.('details.ufold > summary'); if (!sm) return; const t = e.touches[0]; lpAt = { x: t.clientX, y: t.clientY };
    const x = t.clientX, y = t.clientY;
    lp = setTimeout(() => { lp = 0; lpAt = 'done'; getSelection()?.removeAllRanges(); foldMenu(sm.parentElement, x, y + 10); }, 550); }, { passive: true });
  document.addEventListener('touchmove', (e) => { if (lp && lpAt && typeof lpAt === 'object') { const t = e.touches[0]; if (Math.hypot(t.clientX - lpAt.x, t.clientY - lpAt.y) > 10) { clearTimeout(lp); lp = 0; } } }, { passive: true });
  document.addEventListener('touchend', (e) => { if (lp) { clearTimeout(lp); lp = 0; } else if (lpAt === 'done' && e.target.closest?.('details.ufold > summary')) { e.preventDefault(); } lpAt = null; }, { passive: false });
  const open = (x, y) => {
    const s = getSelection(); if (!s || s.isCollapsed || !s.rangeCount) return false;
    const txt = s.toString().trim(); if (!txt) return false;
    const blocks = selBlocks(s.getRangeAt(0));
    if (!blocks && !s.getRangeAt(0).commonAncestorContainer.parentElement?.closest('main')) return false;
    cur = { txt, blocks };
    menu.innerHTML = `${blocks ? `<button type="button" role="menuitem" data-m="fold"><b>More detail</b><span>Fold this away under a "More detail" link${blocks.blocks.length > 1 ? ` (${blocks.blocks.length} parts)` : ''}</span></button>` : ''}
      <button type="button" role="menuitem" data-m="copy"><b>Copy</b></button>
      <button type="button" role="menuitem" data-m="ask"><b>Ask Claude about this</b></button>`;
    place(x, y);
    return true;
  };
  document.addEventListener('contextmenu', (e) => { if (!e.target.closest?.('main')) return; if (open(e.clientX, e.clientY)) e.preventDefault(); });
  menu.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-m]'); if (!b || !cur) return;
    const c = cur; hide(); pill.hidden = true;
    if (b.dataset.m === 'rename' && c.fold) { renameFold(c.fold, b); return; }
    if (b.dataset.m === 'unfold' && c.fold) unfold(c.fold);
    else if (b.dataset.m === 'fold' && c.blocks) { addFold(c.blocks); getSelection()?.removeAllRanges(); }
    else if (b.dataset.m === 'copy') { try { await navigator.clipboard.writeText(c.txt); } catch {} } // quiet: the text stays on screen to copy by hand
    else if (b.dataset.m === 'ask') askClaude(`About this part of the page: "${c.txt.slice(0, 600)}". What does it mean for me, and how sure is it?`, 'From a highlight');
  });
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target)) hide(); if (e.target !== pill) pill.hidden = true; }, true);
  addEventListener('scroll', () => { if (cur?.renaming) return; hide(); pill.hidden = true; }, { passive: true }); // the phone keyboard scrolls the page while you type a name
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  // phones have no right-click: after you finish a highlight, an Options button appears under it
  let t = 0;
  document.addEventListener('selectionchange', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const s = getSelection();
      if (!matchMedia('(pointer: coarse)').matches || !s || s.isCollapsed || !s.rangeCount || !s.toString().trim()) { pill.hidden = true; return; }
      const r = s.getRangeAt(0); if (!r.commonAncestorContainer.parentElement?.closest('main .card')) { pill.hidden = true; return; }
      const box = r.getBoundingClientRect();
      pill.hidden = false;
      pill.style.left = `${Math.max(8, Math.min(box.left + box.width / 2 - pill.offsetWidth / 2, innerWidth - pill.offsetWidth - 8))}px`;
      pill.style.top = `${Math.min(box.bottom + 46, innerHeight - 110)}px`; // below the phone's own copy bar
    }, 450);
  });
  pill.addEventListener('click', () => { const r = pill.getBoundingClientRect(); pill.hidden = true; open(r.left, r.bottom + 6); });
}
// ---------- hold a card's heading and drag it to reorder the cards on a page (saved in rw.cardOrder) ----------
const cardKey = (el) => (el.classList.contains('wcol') ? 'wcol' : el.id);
const cardUnits = () => [...document.querySelectorAll('main.grid > .card, main.grid > .wcol')];
const CARD_DEFAULT = cardUnits().map(cardKey);
function applyCardOrder() {
  const m = document.querySelector('main.grid'); if (!m) return;
  const saved = (store.get('rw.cardOrder', null) || []).filter((k) => CARD_DEFAULT.includes(k));
  const ord = saved.slice();
  // a card added in a later version goes after the card it followed originally
  CARD_DEFAULT.forEach((k, i) => { if (ord.includes(k)) return; const prev = CARD_DEFAULT.slice(0, i).reverse().find((x) => ord.includes(x)); ord.splice(prev ? ord.indexOf(prev) + 1 : 0, 0, k); });
  const by = Object.fromEntries(cardUnits().map((e) => [cardKey(e), e]));
  const afd = document.getElementById('s-afd'); if (afd && afd.parentElement !== m) m.prepend(afd); // back out of the weather column before sorting
  const tail = [...m.children].filter((e) => !by[cardKey(e)] || !(e.classList.contains('card') || e.classList.contains('wcol')));
  ord.forEach((k) => by[k] && m.append(by[k]));
  tail.forEach((e) => m.append(e));
  afd?.classList.remove('incol');
  requestAnimationFrame(() => typeof fitWx === 'function' && fitWx());
}
applyCardOrder();
(() => {
  const m = document.querySelector('main.grid'); if (!m) return;
  let hold = null, drag = null, start = null, swallow = false, last = null, raf = null, moved = false, lastT = null;
  const stop = () => { clearTimeout(hold); hold = null; };
  const unitOf = (el) => { const c = el.closest('main.grid > .card, main.grid > .wcol, .wcol > .card'); if (!c) return null; return c.parentElement.classList.contains('wcol') && c.id !== 's-afd' ? c.parentElement : c; };
  m.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.card > h2'); if (!h || e.button > 0 || e.target.closest('input, select, textarea')) return;
    const u = unitOf(h); if (!u) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    hold = setTimeout(() => {
      drag = u; moved = false; lastT = null; u.classList.add('carddrag'); document.body.classList.add('cardsorting'); last = { clientX: start.x, clientY: start.y };
      getSelection()?.removeAllRanges();
      try { h.setPointerCapture(start.id); } catch {} // quiet: an old browser without it can still drag
      navigator.vibrate?.(15); raf = requestAnimationFrame(tick);
    }, e.pointerType === 'mouse' ? 300 : 420);
  });
  addEventListener('pointermove', (e) => {
    if (!drag) { if (hold && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) stop(); return; }
    e.preventDefault(); last = e; place();
  }, { passive: false });
  const place = () => {
    if (!drag || !last) return;
    const x = last.clientX, y = last.clientY;
    const others = cardUnits().filter((u) => u !== drag && u.offsetParent && getComputedStyle(u).display !== 'none');
    const t = others.find((u) => { const r = u.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
    const dr = drag.getBoundingClientRect();
    if (x >= dr.left && x <= dr.right && y >= dr.top && y <= dr.bottom) { lastT = null; return; } // over the card itself
    if (!t) {
      // past the last card or above the first: go to that end
      const rs = others.map((u) => u.getBoundingClientRect()); if (!rs.length) return;
      if (y > Math.max(...rs.map((r) => r.bottom))) { const lastU = others[others.length - 1]; if (lastU.nextElementSibling !== drag) { lastU.after(drag); moved = true; } }
      else if (y < Math.min(...rs.map((r) => r.top))) { if (others[0].previousElementSibling !== drag) { others[0].before(drag); moved = true; } }
      return;
    }
    // swap as soon as you enter a neighbour (tall cards would otherwise need a drag past their middle, often off screen);
    // only on entering, so the card doesn't flip back and forth while you stay over it
    if (t === lastT) return;
    lastT = t;
    if (drag.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) t.after(drag); else t.before(drag);
    moved = true;
  };
  // near the top or bottom of the window, keep scrolling so far-off places are reachable
  const tick = () => { if (!drag) { raf = null; return; } if (last) { const d = last.clientY < 70 ? -14 : last.clientY > innerHeight - 70 ? 14 : 0; if (d) { scrollBy(0, d); place(); } } raf = requestAnimationFrame(tick); };
  const end = () => {
    stop(); if (!drag) return;
    const k = cardKey(drag);
    drag.classList.remove('carddrag'); document.body.classList.remove('cardsorting'); drag = null;
    swallow = true; setTimeout(() => { swallow = false; }, 120);
    if (!moved) return;
    store.set('rw.cardOrder', cardUnits().map(cardKey));
    const mv = new Set(store.get('rw.cardMoved', []) || []); mv.add(k); store.set('rw.cardMoved', [...mv]);
    const rb = document.getElementById('cardreset'); if (rb) rb.disabled = false;
    if (typeof fitWx === 'function') fitWx(); if (typeof rainFit === 'function') rainFit();
  };
  addEventListener('pointerup', end); addEventListener('pointercancel', end);
  m.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
  m.addEventListener('contextmenu', (e) => { if (hold || drag) e.preventDefault(); });
  m.addEventListener('click', (e) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
  document.addEventListener('click', (e) => { if (e.target.id !== 'cardreset') return; store.set('rw.cardOrder', null); store.set('rw.cardMoved', null); applyCardOrder(); e.target.disabled = true; });
})();
const VIEWS = ['today', 'road', 'weather', 'snow', 'map3d', 'avalanche', 'trip', 'coast', 'ask', 'sources'];
let view = SET.page !== 'last' ? SET.page : store.get('rw.view', 'today');
// phone tab bar scrolls sideways: fade the edge that has more, and keep the current page in view
function navEdges(center) {
  const n = document.querySelector('nav.side'); if (!n) return;
  if (center) n.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  n.classList.toggle('more-l', n.scrollLeft > 4);
  n.classList.toggle('more-r', n.scrollLeft + n.clientWidth < n.scrollWidth - 4);
}
document.querySelector('nav.side')?.addEventListener('scroll', () => navEdges(), { passive: true });
addEventListener('resize', () => navEdges());
let coastFrom = null; // the place you were on when Coast opened Bells Beach for you
function setView(v, scrollTo) {
  if (!VIEWS.includes(v)) v = 'today';
  if (v !== 'coast' && coastFrom && current?.id === 'bellsbeach') {
    const back = store.get('rw.last', {})[coastFrom.id] || PRESETS.find((x) => x.id === coastFrom.id);
    coastFrom = null;
    if (back) { view = v; store.set('rw.view', v); go(back); }
  } else if (v !== 'coast' && current?.id !== 'bellsbeach') coastFrom = null;
  if (view === 'map3d' && v !== 'map3d') pass3d?.close();
  view = v; store.set('rw.view', v); document.body.dataset.view = v;
  document.querySelectorAll('main > [data-v]').forEach((el) => el.classList.toggle('off', !el.dataset.v.split(' ').includes(v)));
  document.querySelectorAll('[data-goto-nav]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.gotoNav === v)));
  lazyViews();
  navEdges(true);
  if (scrollTo) document.getElementById(scrollTo)?.scrollIntoView({ behavior: SET.motion === 'less' ? 'auto' : 'smooth', block: 'start' });
  else window.scrollTo({ top: 0 });
}
document.addEventListener('click', (e) => {
  const n = e.target.closest('[data-goto-nav]');
  if (n) { setView(n.dataset.gotoNav); return; }
  const g = e.target.closest('[data-goto]');
  if (g) {
    if (g.dataset.day) { selDay = g.dataset.day; drawDays(); setView(g.dataset.goto, 's-days'); return; }
    setView(g.dataset.goto); return;
  }
});
setView(view);

// ---------- scorecard: which source has actually been right here ----------
async function loadVerify(p, t) {
  try {
    const v = await cached('verify', 30 * 60e3, () => getJSON(`data/verify.json?t=${Math.floor(Date.now() / 600e3)}`));
    if (t !== token) return;
    const st = v.stations.map((x) => ({ ...x, d: km(p.lat, p.lon, x.lat, x.lon) })).sort((a, b) => a.d - b.d)[0];
    const since = new Date(`${v.since}T12:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric' });
    const list = `<p class="small muted">Tracked sensors: ${v.stations.map((x) => `${esc(x.name)} (${esc(x.near)})`).join(', ')}.</p>`;
    if (!st || st.d > 30) { set('s-verify', `<p>No scorecard for this spot. Forecasts are scored at a few snow sensors near the main passes.</p>${list}`); return; }
    const rows = st.scores.filter((s) => s.lead === 1).sort((a, b) => a.mae - b.mae);
    const days = Math.max(0, ...rows.map((r) => r.days));
    F.verify = rows.length ? { station: st.name, best: rows[0].src, days } : null;
    F.vrows = rows; drawWeighted();
    const head = `<p>Each morning the app saves what every source forecasts for the next 3 days at the <b>${esc(st.name)}</b> snow sensor (${esc(st.ft.toLocaleString())} ft, ${esc(Math.round(st.d * 0.621))} mi from here), then checks it against what the sensor measured. Collecting since ${esc(since)}.</p>`;
    if (!rows.length || days < 1) { set('s-verify', `${head}<p class="note">No scores yet: the first forecast day still has to pass. Expect a useful picture after a few weeks with several storms; a handful of days says little.</p>${list}`); return; }
    set('s-verify', `${head}
      ${days < 14 ? `<p class="note warn">Only ${days} day${days > 1 ? 's' : ''} scored so far. Too few to trust: one storm can flip the order.</p>` : ''}
      <div class="scroll"><table class="vt"><thead><tr><th>Source</th><th>Days</th><th>Avg miss</th><th>Leaning</th><th>Close calls</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr${i === 0 ? ' class="best"' : ''}><td><b>${esc(r.src === 'NWS' ? 'NWS forecasters' : r.src)}</b></td><td>${r.days}</td><td>${r.mae.toFixed(2)} in</td>
        <td>${Math.abs(r.bias) < 0.05 ? 'About right' : r.bias > 0 ? `Too wet by ${r.bias.toFixed(2)}` : `Too dry by ${Math.abs(r.bias).toFixed(2)}`}</td><td>${r.within}%</td></tr>`).join('')}
      </tbody></table></div>
      ${(() => { const p0 = st.scores.find((x) => x.lead === 0); return p0 ? `<p class="small"><b>Snowfall, past (what the app says already fell):</b> over ${p0.days} day${p0.days > 1 ? 's' : ''} it missed the sensor's measured water by ${p0.mae.toFixed(2)} in a day on average, ${Math.abs(p0.bias) < 0.05 ? 'about right overall' : p0.bias > 0 ? `too wet by ${p0.bias.toFixed(2)} in` : `too dry by ${Math.abs(p0.bias).toFixed(2)} in`}.</p>` : '<p class="small muted">The past-snowfall estimate is checked here too, starting tomorrow.</p>'; })()}
      <p class="small muted">"App (4-model average)" is the number the Snow coming card uses. For the next day's forecast. "Avg miss" is the average gap between forecast and measured precipitation (as water, which the gauge measures reliably). "Close calls" are days within 0.1 in or 25%. Snow amounts are not scored: the sensor measures snow depth, and fresh snow settles by a fifth to a third within a day, so the rise in depth undercounts what fell. Water is the fair test.</p>`);
  } catch {
    if (t === token) set('s-verify', '<p class="muted">The scorecard is not available yet.</p>');
  }
}

// ---------- the bottom line ----------
// "New snow accumulation of 10 to 16 inches possible" -> [10, 16]; sums the periods that start in the next 48 hours
function nwsRange48() {
  const a = Date.now(), b = a + 48 * 3600e3;
  const per = (F.periods || []).map((x) => { const s0 = new Date(x.startTime).getTime(), e0 = new Date(x.endTime).getTime(); return { ...x, f: Math.max(0, Math.min(e0, b) - Math.max(s0, a)) / (e0 - s0) }; }).filter((x) => x.f > 0);
  if (!per.length) return null;
  let lo = 0, hi = 0, any = false;
  const n = (w) => ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }[w] ?? parseFloat(w));
  for (const x of per) {
    const t = x.detailedForecast || '';
    let m;
    if ((m = /accumulation of (\w+(?:\.\d+)?) to (\w+(?:\.\d+)?) inch/i.exec(t))) { lo += n(m[1]) * x.f; hi += n(m[2]) * x.f; any = true; }
    else if ((m = /accumulation of around (\w+(?:\.\d+)?) inch/i.exec(t))) { const v = n(m[1]); lo += Math.max(0, v - 1) * x.f; hi += (v + 1) * x.f; any = true; }
    else if (/accumulation of less than (half an|one) inch/i.test(t)) { hi += (/half/.test(t) ? 0.5 : 1) * x.f; any = true; }
  }
  return any && !isNaN(lo + hi) ? [lo, hi] : null;
}
function summarize(p) {
  const road = F.road, hrs = F.hours || [], tz = F.tz, elev = F.elev || p.elevFt;
  const alerts = F.alerts || [];
  const snow24 = snowShown(hrs.slice(0, 24)), snow48 = snowShown(hrs.slice(0, 48)); // the same totals the day row shows
  const all48 = hrs.slice(0, 48).reduce((s, h) => s + (h.snowAll ?? h.snow), 0), high48 = all48 - snowIn(hrs.slice(0, 48));
  // forecasters' range, scaled down by the share that falls above the snow level at this spot
  const rng = nwsRange48(), share = all48 > 0.5 ? snow48 / all48 : 1;
  // the NWS text forecast and its hourly grid often differ; show the spread between them as the range
  const txtR = rng ? [rng[0] * share, rng[1] * share] : null;
  // the ensemble median (82 runs) joins too, so the range never contradicts the snow odds
  const e50 = F.ens?.[48]?.p50;
  const lows = [snow48, txtR?.[0], e50].filter((x) => x != null), highs = [snow48, txtR?.[1], e50].filter((x) => x != null);
  const range = txtR || e50 != null ? [Math.min(...lows), Math.max(...highs)] : null;
  const rtxt = range && range[1] >= 1 && Math.round(range[1]) > Math.round(range[0]) ? `${Math.round(range[0])}–${Math.round(range[1])} in` : '';
  const nowH = hrs[0];
  const wintry = alerts.filter((a) => /Winter|Blizzard|Ice|Snow|Wind|Freez/i.test(a.event));
  const gust24 = Math.max(0, ...hrs.slice(0, 24).map((h) => h.gust || 0));
  const firstSnow = hrs.slice(0, 48).find((h) => h.type === 'snow' && h.snow >= 0.05);
  const heavy0 = (F.blocks || []).slice().sort((a, b) => b.snow - a.snow)[0];
  // the heaviest 6-hour block, trimmed to start at its first snowy hour (so it never starts before the snow does)
  const heavy = heavy0 && { ...heavy0, t: (hrs.find((h) => h.t >= heavy0.t && h.t < heavy0.end && h.snow >= 0.05) || heavy0).t };
  const when = (ms) => hourLbl(ms, tz).replace(/ (\d)/, ' $1');

  // chains for trucks and towing only: 5 when everyone needs traction tires, 3 when not
  const cfl = road?.g === 3 ? chainFloor(road.text).f : 0, carOk = cfl === 5 || cfl === 3 ? cfl : 0;
  let lvl, head;
  if (road?.g === 4 || F.closureNearby) { lvl = 4; head = 'Closed. Don\'t plan to cross right now.'; }
  else if ((road?.g === 3 && !carOk) || alerts.some((a) => /Blizzard|Ice Storm/i.test(a.event))) { lvl = 3; head = road?.g === 3 && /traction tires (are )?allowed/i.test(road.rule || '') ? 'Hard driving. Chains required; traction tires are enough on most cars.' : 'Hard driving. Expect to need chains.'; }
  else if (carOk === 5) { lvl = 2; head = 'Go prepared. Traction tires are required.'; }
  else if (road?.g === 2 || carOk || (crewSky() && crewSky().w !== 'raining') || snow24 >= 1 || wintry.length || nowH?.type === 'snow') { lvl = 2; head = 'Go prepared. Carry chains or have traction tires.'; }
  else if (roadScore()?.est && snow48 < 6 && (F.snotel?.depth > 0 || Math.min(99, ...hrs.slice(0, 24).map((h) => h.temp ?? 99)) <= 34)) { lvl = 0; head = roadLost() ? `Couldn't read the ${roadLost()} road report. The forecast alone looks quiet, so check before you go.` : 'No current road report here. The forecast alone looks quiet, so check before you go.'; }
  else if (hrs.length || (road && road.src !== 'DriveBC')) { lvl = 1; head = 'Good. Normal driving for now.'; }
  else { lvl = 0; head = 'Not enough data for a summary here.'; }
  // the headline never sounds better than the rating under it
  const rs = roadScore()?.s ?? 0;
  if (rs >= 8 && lvl < 3) { lvl = 3; head = 'Hard driving. Expect snow or ice on the road, and carry chains.'; }
  else if (lvl < 2 && blackIce()?.lvl === 'High') { lvl = 2; head = 'Go prepared. Black ice is likely where the road is wet or shaded.'; }
  else if (rs === 3 && lvl === 1) { lvl = 2; head = 'Take care. The road may be wet or slick.'; }
  else if (rs >= 4 && lvl < 2) { lvl = 2; head = 'Go prepared. Snow or ice on the road is likely.'; }
  if (lvl && lvl < 3 && (snow48 >= 6 || snow24 >= 6)) {
    lvl = 3;
    const soon = /snow/.test(crewSky()?.w || '') || !firstSnow || firstSnow.t - Date.now() < 3 * 3600e3;
    head = `Getting worse: ${rtxt ? `${rtxt} of snow` : `about ${Math.round(snow48)} in of snow`} in the next 48 hours${soon ? '' : `, starting around ${when(firstSnow.t)}`}. Expect chains${soon ? '' : ' after that'}.`;
  }
  if (lvl === 1 && missList().length) head = 'Nothing bad in what could be checked, but not everything could be.';
  const later = F.models ? Math.max(F.models.nws7 || 0, F.models.agree ? F.models.lo : 0) - snow48 : 0;

  // pts: the short Today summary. det: the full detail, shown on the Snow page.
  const pts = [], det = [];
  if (road) {
    const age = road.at ? Date.now() - road.at : null;
    const clean = (x) => String(x || '').trim().replace(/[.\s]+$/, '');
    const stale = age > 6 * 3600e3;
    const sensed = [F.obsTemp && !F.obsTemp.model ? `air ${Math.round(F.obsTemp.v)}°F` : '', F.surface != null ? `road surface ${Math.round(F.surface)}°F` : ''].filter(Boolean).join(', ');
    pts.push([stale ? 'Road (old report)' : 'Road', `${stale ? `Out of date: the crews last reported ${ago(road.at)}. ` : ''}${clean(road.text)}${paveToo(road) ? `; ${clean(paveSays(road))}` : ''}. ${road.src}${road.away ? ` ${road.away}` : ''}${road.at && !stale ? `, ${ago(road.at)}` : ''}.${stale ? ` Go by what is measured now${sensed ? ` (${sensed})` : ''}, the forecast and the road cameras, not this report.` : ''}`]);
  } else if (F.oldRoad) pts.push(['Road', `No current crew report: the last one is from ${ago(F.oldRoad)}, too old to go by. Check the cameras${F.roadSite ? ` and ${F.roadSite[0]}` : ''} before you go.`]);
  else if (roadLost()) pts.push(['Road', `Couldn't reach ${roadLost()}, so there may be a crew report or a chain rule that isn't shown here.`]);
  else if (F.roadSite) pts.push(['Road', `No pass report wired up here. Check ${F.roadSite[0]}.`]);
  if (F.closureNearby) pts.push(['Closure', F.closureNearby]);
  if (F.obsTemp || nowH) {
    const sky = skyNow(), typ = sky && !sky.by ? sky.w : '', t = tempNow() != null ? `${Math.round(tempNow())}°F` : '';
    const ob = F.obsNow;
    const what = sky?.by ? `${sky.w[0].toUpperCase()}${sky.w.slice(1)} (${sky.by})` : typ ? `${typ[0].toUpperCase()}${typ.slice(1)} (forecast${ob && ob.wat < 0.05 && nowH.type === 'dry' ? ', and none measured in the last 6 hours' : ''})` : '';
    pts.push(['Now', `${[what, t].filter(Boolean).join(', ')}${nowH?.level != null ? (elev && nowH.level <= elev - 500 ? '. Snow level well below this spot (any precipitation falls as snow)' : `. Snow level about ${(Math.round(Math.max(0, nowH.level) / 100) * 100).toLocaleString()} ft`) : ''}${F.surface != null && F.surface <= 32 ? `. Road surface ${Math.round(F.surface)}°F: watch for ice` : ''}.`]);
    if (ob) det.push(['Measured (last 6 h)', `${gaugeTxt(ob)} at the ${ob.station} snow sensor (${ob.elev.toLocaleString()} ft): ${ob.wat} in of water, ${ob.dep == null ? 'depth reading unreliable right now' : `snow depth ${ob.dep > 0 ? '+' : ''}${ob.dep} in`}. Last reading ${ob.at.slice(11)} local standard time.`]);
    if (F.surface != null) det.push(['Road surface', `${Math.round(F.surface)}°F at the nearest DOT road sensor${F.surface <= 32 ? ', at or below freezing, so watch for ice' : ''}.`]);
  }
  const bi = blackIce();
  if (bi && (bi.lvl !== 'Low' || bi.later)) pts.push(['Black ice', `${bi.lvl}${bi.lvl !== 'Low' ? `. ${bi.why}` : ' now.'}${bi.later ? ` ${bi.later}` : ''}`]);
  if (hrs.length) {
    let txt = snow24 >= 0.5 ? `${inch(snow24)} in of snow in the next 24 hours, ${inch(snow48)} in through 48 hours.` : snow48 >= 0.5 ? `Little snow in the next 24 hours, then ${inch(snow48 - snow24)} in more by ${when(hrs[47].t)}.` : `No meaningful snow in the next 48 hours${elev ? ` at ${Math.round(elev).toLocaleString()} ft` : ''}.`;
    const skySnow = /snow/.test(crewSky()?.w || ''), flakes = hrs.slice(0, 48).find((h) => h.type === 'snow' && h.t < (firstSnow?.t ?? 0)),
      startTxt = (x) => (skySnow ? `more forecast from around ${x}` : snow48 >= 0.5 && flakes ? `light from around ${when(flakes.t)}, picking up around ${x}` : snow48 >= 0.5 ? `starts around ${x}` : `a little (under half an inch) possible from around ${x}`);
    if (nowH && nowH.type !== 'snow' && firstSnow) txt += ` Snow: ${startTxt(when(firstSnow.t))}.`;
    if (heavy && heavy.snow >= 1) txt += ` Heaviest: ${when(heavy.t)} to ${hourOnly(heavy.end, tz)} (${inch(heavy.snow)} in).`;
    if (txtR && txtR[1] >= 1) txt += ` The NWS text forecast says ${Math.round(txtR[0])}–${Math.round(txtR[1])} in for the same 48 hours${share < 0.97 ? ' at this elevation' : ''}; its hourly numbers above are ${Math.abs(txtR[0] - snow48) < 2 ? 'in line with that' : snow48 < txtR[0] ? 'lower' : 'higher'}${Math.abs(txtR[0] - snow48) < 2 ? '' : ', so expect anywhere in ' + rtxt}.`;
    if (high48 >= 0.5) txt += ` Another ${inch(high48)} in is forecast to fall while the snow level is above this spot (${(elev || 0).toLocaleString()} ft), so it lands as rain or wet snow here and builds up only higher.`;
    det.push(['Next 48 h', txt]);
    // short timing line for Today
    const timing = [];
    if (nowH && nowH.type !== 'snow' && firstSnow && (flakes || !head.includes(when(firstSnow.t)))) timing.push(skySnow ? `falling now, ${startTxt(when(firstSnow.t))}` : startTxt(when(firstSnow.t)));
    else if (nowH?.type === 'snow' && (nowH.snow >= 0.05 || !firstSnow || firstSnow.t <= nowH.t)) timing.push('falling now');
    else if (nowH?.type === 'snow' && firstSnow) timing.push(`light now, picking up around ${when(firstSnow.t)}`);
    if (heavy && heavy.snow >= 1) timing.push(`heaviest ${when(heavy.t)} to ${hourOnly(heavy.end, tz)}`);
    let win = '';
    if (snow48 >= 1 && road?.g !== 4) {
      const day = hrs.slice(0, 36).filter((h) => { const lh = localHour(h.t, tz); return lh >= 8 && lh <= 15; });
      const ok = day.filter((h) => h.snow < 0.05);
      if (ok.length) {
        const first = ok[0]; let end = first;
        for (const h of ok) { if (h.t - end.t === 3600e3) end = h; else if (h !== first) break; }
        if (end.t > first.t) win = `${when(first.t)} to ${hourOnly(end.t + 3600e3, tz)} (little or no snow${hrs.some((h) => h.t >= first.t && h.t <= end.t && (h.type === 'rain' || h.type === 'mix')) ? ', but some rain' : ''} forecast)`;
      }
    }
    if (timing.length || win) pts.push(['Snow timing', `${timing.length ? `${timing.join(', ').replace(/^./, (c) => c.toUpperCase())}.` : ''}${win ? ` Best daylight window: ${win}.` : ''}`.trim()]);
  }
  if (F.ens && F.ens[48].prob[1] >= 0.1) {
    const e = F.ens[48], pc = (x) => (x >= 0.995 ? '>99%' : x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`);
    const big = [24, 12, 6, 3, 1].find((a) => e.prob[a] >= 0.1) || 1, mid = [12, 6, 3, 1].find((a) => a < big && e.prob[a] >= 0.5);
    pts.push(['Snow odds, 48 h', `${mid ? `${mid}+ in: ${pc(e.prob[mid])} · ` : ''}${big}+ in: ${pc(e.prob[big])}`]);
  }
  if (gust24 >= 45) pts.push(['Wind', `Gusts to ${Math.round(gust24)} mph in the next 24 hours: expect blowing snow and poor visibility.`]);
  else if (gust24 >= 35) det.push(['Wind', `Gusts to ${Math.round(gust24)} mph in the next 24 hours.`]);
  if (wintry.length) pts.push(['Alerts', wintry.map((a) => `${a.event}${a.ends ? ` until ${fmtTime(a.ends)}` : ''}`).join('; ') + '.']);
  if (later >= 8) det.push(['Later this week', `Roughly ${Math.round(later)} in more after the next 2 days.`]);
  if (F.models && (F.models.hi >= 1 || (F.models.nws7 || 0) >= 1)) det.push(['Next 7 days', `${F.models.nws7 != null ? `NWS forecasters: ${Math.round(F.models.nws7)} in. ` : ''}Models: ${Math.round(F.models.lo)}–${Math.round(F.models.hi)} in. ${F.models.agree ? 'They mostly agree.' : 'They disagree, so this is uncertain.'}`]);
  if (F.snotel?.depth != null) det.push(['Snow on the ground', `${F.snotel.depth} in at ${F.snotel.name} (${F.snotel.elev.toLocaleString()} ft)${F.snotel.d24 != null ? `, ${F.snotel.d24 > 0 ? '+' : ''}${F.snotel.d24} in in 24 h` : ''}${F.snotel.depthAt ? ` (last believable reading, ${F.snotel.depthAt}; the sensor is misreading now)` : ''}.${F.snotel.far ? ` That sensor is ${F.snotel.far}.` : ''}`]);
  if (F.avy && F.avy.level >= 3) pts.push(['Backcountry', `${DANGER[F.avy.level]} avalanche danger. Matters only off the road.`]);
  set('s-snowsum', det.length ? `<dl class="pts">${det.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : '<p class="muted">No snow detail for this spot.</p>');

  if (missList(true).length) pts.push(['Also not read', `${missList(true).map((m) => m.what).join(', ').replace(/^./, (c) => c.toUpperCase())}.`]);

  // road rating
  const sc = roadScore();
  hero.score = sc; F.score = sc; drawHero();
  keepScore(p, sc);
  drawDays(); drawPlan(); drawLog(); drawAsk();
  drawRate(sc);
  drawTiles(sc, snow24, snow48); drawBest();
  if (sc && sc.est) pts.unshift(['Road rating', `${sc.s}/10, ${sc.est ? 'an estimate, with no crew report behind it' : SCORE_WORD(sc.s).toLowerCase()} (0 dry, 10 closed).`]);
  $('#s-sum').dataset.lvl = lvl;
  const three = bottomThree(sc, road, nowH, bi, wintry, gust24);
  set('s-sum', `${F.offline ? (!navigator.onLine || !F.freshN ? `<p class="offline">No connection. Showing what was saved ${esc(ago(F.offline))} (${esc(fmtTime(F.offline))}). Road reports may have changed since.</p>` : `<p class="offline soft">${esc([...(F.oldSrc || [])].join(', '))} did not answer, so its part uses the copy saved ${esc(ago(F.offline))}. The rest is current.</p>`) : ''}<p class="bl">${esc(head)}</p>
    <dl class="three">${three.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>
    <details class="more"><summary>More detail</summary><dl class="pts">${pts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>
    <p class="small muted">A guide, not a guarantee. Check the official road report before you leave. <button type="button" class="linkish" data-goto-nav="snow">Snow in detail</button></p>`);
  // freshness
  drawSources();
}
// every source the app reads, grouped by the page that shows it; "loaded" times come from what this place actually used
const SOURCES = [
  ['Today', [
    ['NWS gridded forecast', 'hourly temperature, wind, gusts, humidity, snow and snow level (US)', 'https://www.weather.gov/documentation/services-web-api', /NWS gridded/],
    ['Open-Meteo weather models', 'GFS, ECMWF, Canadian GEM, German ICON and the NBM blend; the forecast outside the US', 'https://open-meteo.com/', /Open-Meteo models/],
    ['NWS alerts', 'warnings, watches and advisories for the spot', 'https://www.weather.gov/alerts', /^NWS alerts/],
    ['Road rating', "this app's own 0 to 10 score from the crew report, chain rules and the next 3 hours of snow", null, null]]],
  ['Road', [
    ['ODOT TripCheck', 'Oregon crew reports, chain rules, road sensors, cameras, crashes and closures (copied by GitHub about every 40 minutes)', 'https://tripcheck.com/', /ODOT/],
    ['WSDOT', 'Washington pass reports, road alerts and crashes, road sensors and cameras', 'https://wsdot.com/travel/real-time/mountainpasses', /WSDOT/],
    ['DriveBC (Open511)', 'British Columbia crew road reports, events and closures', 'https://www.drivebc.ca/', /DriveBC/],
    ['Google Maps traffic', 'live traffic speeds (a link only; no free DOT feed has them)', 'https://www.google.com/maps', null]]],
  ['Weather', [
    ['NWS forecast text and forecaster discussion', 'the forecasters\' words for the spot and their reasoning', 'https://forecast.weather.gov/', /NWS forecast text|discussion/],
    ['NWS radar', 'the radar loop', 'https://radar.weather.gov/', null],
    ['NWS Winter Storm Severity Index (WPC)', 'how disruptive a winter storm will be', 'https://www.wpc.ncep.noaa.gov/wwd/wssi/wssi.php', /Severity/],
    ['Open-Meteo, every model', 'the 10-day model spread', 'https://open-meteo.com/', /Open-Meteo models/],
    ['Environment Canada', 'forecasts and alerts in Canada', 'https://weather.gc.ca/', /Environment Canada/]]],
  ['Snow report', [
    ['Open-Meteo models', 'snow coming and past snow at each place, by elevation, snow level', 'https://open-meteo.com/', /Open-Meteo models/],
    ['GEFS and ECMWF ensembles (Open-Meteo)', 'the odds of different snow amounts', 'https://open-meteo.com/en/docs/ensemble-api', /Ensembles/],
    ['NRCS SNOTEL', 'measured snow depth and snow water at mountain sensors', 'https://www.nrcs.usda.gov/resources/data-and-reports/snow-and-water-interactive-map', /SNOTEL/],
    ['NWS co-op and CoCoRaHS (ACIS)', 'daily snowfall measured by observers', 'https://www.cocorahs.org/', /ACIS/],
    ['Forecast check', "this app's own record of how past forecasts compared with what fell", null, null]]],
  ['Ski area reports', [
    ['Ski area cameras', 'live video and photos from Willamette Pass, the Summit at Snoqualmie, Timberline, Hoodoo, Mt Bachelor, Mt Ashland and White Pass', null, /Ski area cameras/],
    ['Hoodoo', 'the morning conditions report: base and new snow', 'https://skihoodoo.com/the-mountain/mountain-lift-status/', /Ski area report/],
    ['Timberline Lodge', 'new snow since 5 AM, 24 and 72 hours, base at 6,000 ft, season total', 'https://timberlinelodge.com/conditions', /Ski area report/],
    ['Willamette Pass Resort', 'new snow 24 h, 48 h and 7 days, base, lifts open', 'https://www.willamettepass.ski/weather-conditions-webcams', /Ski area report/],
    ['Summit at Snoqualmie', 'new snow, base by area (Summit West, Alpental), lifts open', 'https://www.summitatsnoqualmie.com/conditions', /Ski area report/]]],
  ['Avalanche', [
    ['avalanche.org', 'US avalanche centers (NWAC, COAA and others): danger ratings and problems', 'https://avalanche.org/', /avalanche forecast/],
    ['Avalanche Canada', 'avalanche forecasts in Canada', 'https://avalanche.ca/', /avalanche forecast/],
    ['USGS 3DEP elevation', 'slope-angle shading on the map', 'https://www.usgs.gov/3d-elevation-program', null]]],
  ['3D map', [
    ['Terrain Tiles', 'the shape of the land, and the steepness and slope direction worked out from it (in the US, mostly USGS 3DEP)', 'https://registry.opendata.aws/terrain-tiles/', null],
    ['OpenStreetMap', 'where the ski lifts are (a saved copy from December 2026)', 'https://www.openstreetmap.org/copyright', null],
    ['NOAA snow analysis', 'the estimated snow on the ground, made daily (SNODAS)', 'https://www.nohrsc.noaa.gov/', null],
    ['OpenFreeMap', 'roads, towns, lakes and peak names, from OpenStreetMap', 'https://openfreemap.org/', null],
    ['Sentinel-2 cloudless by EOX', 'the pictures on the land outside the US (2020)', 'https://s2maps.eu/', null],
    ['Open-Meteo', 'the freezing level, and the other forecast models you can pick', 'https://open-meteo.com/', null],
    ['USGS imagery and topo', 'the pictures on the land (US only)', 'https://www.usgs.gov/programs/national-geospatial-program/national-map', null],
    ['NWS gridded forecast', 'the snow level, snow, rain and wind for each hour (US)', 'https://www.weather.gov/documentation/services-web-api', /NWS gridded/]]],
  ['Backpacking', [
    ['Open-Meteo', 'the forecast at your camp and high point, and air quality', 'https://open-meteo.com/', null],
    ['NIFC wildfire perimeters', 'current fire outlines near your trip', 'https://data-nifc.opendata.arcgis.com/', null],
    ['USGS', 'ground elevation and the topo map', 'https://www.usgs.gov/programs/national-geospatial-program/national-map', null]]],
  ['Coast', [
    ['NOAA tide predictions', 'high and low tides and the tide curve at the nearest NOAA station (Greenbank for Bells Beach)', 'https://tidesandcurrents.noaa.gov/', /NOAA tide/],
    ['NOAA live water level', 'how far the sea is running above or below the tide table (Seattle gauge for Puget Sound)', 'https://tidesandcurrents.noaa.gov/stationhome.html?id=9447130', /NOAA live/],
    ['NWS marine forecast and alerts', 'wind and waves on the water, small craft and gale warnings, coastal flooding', 'https://forecast.weather.gov/product.php?site=SEW&issuedby=SEW&product=CWF', /marine forecast/],
    ['NWS gridded forecast', 'wind speed, gusts and direction, humidity, and the rain amounts that check Open-Meteo', 'https://www.weather.gov/documentation/services-web-api', /NWS gridded|NWS rain/],
    ['NWS station observations', 'the barometer and measured humidity (the nearest airport, Paine Field for Bells Beach)', 'https://www.weather.gov/', /station observations/],
    ['Open-Meteo', 'rain coming, the pressure forecast, the past week, sunrise and sunset', 'https://open-meteo.com/', /Open-Meteo \(rain/],
    ['USGS', 'the wind map', 'https://www.usgs.gov/programs/national-geospatial-program/national-map', null]]],
  ['Everywhere', [
    ['Open-Meteo geocoding', 'the place search', 'https://open-meteo.com/en/docs/geocoding-api', null],
    ['GitHub Pages', 'hosts this app and the Oregon road copy', 'https://github.com/', null]]]];
// ---------- is every source working? (data/health.json from scripts/source-health.mjs, run by the GitHub job) ----------
let HEALTH = null;
async function checkHealth() {
  try { HEALTH = await cached('health', 5 * 60e3, () => getJSON(`data/health.json?t=${Math.floor(Date.now() / 300e3)}`)); } catch { HEALTH = { missing: true }; }
  const r = healthState();
  const b = document.querySelector('nav.side [data-goto-nav="sources"]');
  if (b) { b.classList.toggle('navwarn', r.bad); b.setAttribute('aria-label', r.bad ? `${b.innerText.trim()}, a source isn't working` : b.innerText.trim()); }
  if (view === 'sources') drawSources();
}
function healthState() {
  // one missed check is common and the last copy covers it; two in a row is a problem
  const h = HEALTH || {}, all = (h.results || []).filter((x) => !x.ok), down = all.filter((x) => !(x.fails < 2)), blip = all.filter((x) => x.fails < 2);
  // the job runs about every 40 minutes; 2 hours without a check means the job itself has stopped
  const stale = h.at && Date.now() - h.at > 2 * 3600e3;
  return { h, down, blip, stale, bad: down.length > 0 || !!stale };
}
function healthHtml() {
  const { h, down, blip, stale } = healthState(), mine = F.fails || [];
  if (!HEALTH) return '';
  const rows = [];
  if (h.missing) rows.push('<p class="small muted">The source check hasn\'t run yet.</p>');
  else if (!down.length && !blip.length && !stale) rows.push(`<p class="hok"><b>✓ All ${h.results.length} sources working</b> <span class="small muted">· checked ${esc(ago(h.at))}</span></p>`);
  if (stale) rows.push(`<p class="err"><b>The automatic data copy hasn't run for ${esc(ago(h.at).replace(/ ago$/, ''))}.</b> Oregon road reports, ski reports and this check are all frozen at that time. Usually GitHub catches up by itself; if it lasts a day, the GitHub Action needs a look.</p>`);
  if (down.length) rows.push(`<div class="hbad"><p><b>${down.length === 1 ? '1 source isn\'t' : `${down.length} sources aren't`} working</b> <span class="small muted">· checked ${esc(ago(h.at))}</span></p><ul>${down.map((x) => `<li><b>${esc(x.name)}</b>: ${esc(x.why)}${x.since ? `, since ${esc(ago(x.since))}` : ''}<br><span class="small muted">Affects ${esc(x.feeds)}. Cards that use it show the last copy or say they couldn't load.</span></li>`).join('')}</ul></div>`);
  if (blip.length) rows.push(`<p class="small note">${blip.map((x) => `<b>${esc(x.name)}</b> didn't answer the last check (${esc(ago(h.at))}): ${esc(x.why)}`).join('. ')}. That happens now and then. Cards that use it show the last copy or say they couldn't load, and the site tries again at its next update${down.length ? '' : '. Everything else is working'}.</p>`);
  const au = h.audit;
  // one plain line for visitors; what it found is in the audit job's log and data/health.json
  if (au?.at) rows.push(au.problems.length
    ? `<p class="small note">The last full check of this site found something to look at <span class="muted">· ${esc(ago(au.at))}</span></p>`
    : `<p class="hok"><b>✓ The last full check of this site passed</b> <span class="small muted">· ${esc(ago(au.at))}</span></p>`);
  if (mine.length) rows.push(`<p class="small note">On this device just now, couldn't load: ${esc(mine.join(', '))}. ${down.length || blip.length ? '' : 'The server check found those working, so it\'s probably this connection, or a brief blip.'}</p>`);
  return `<div class="health">${rows.join('')}</div>`;
}
function drawSources() {
  const src = F.src || [];
  const used = (re) => (re ? src.filter((x) => re.test(x.name)).sort((a, b) => (b.at || 0) - (a.at || 0))[0] : null);
  set('s-fresh', `${healthHtml()}${SOURCES.map(([pg, list]) => `<h3>${esc(pg)}</h3><ul class="srclist">${list.map(([n, what, url, re]) => { const u = used(re);
    return `<li><b>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(n)}</a>` : esc(n)}</b> <span class="muted">${esc(what)}</span>${u ? `<br><span class="small fresh">${esc(u.name)}${u.at ? `: updated ${esc(ago(u.at))}` : ''}${u.note ? ` ${esc(u.note)}` : ''}</span>` : ''}</li>`; }).join('')}</ul>`).join('')}
    <p class="small muted">Green lines show what ${esc(current?.name || 'this place')} used and how fresh it is. The app reloads everything every 10 minutes while it is open, and when you come back after 10 minutes away.</p>`);
}

// the forecasters' key messages or synopsis, first paragraph only
function afdLead(t) { const m = String(t || '').match(/\.(KEY MESSAGES|SYNOPSIS)\.*\s*([\s\S]*?)(?=\n\s*\n|&&)/); if (!m) return ''; const x = m[2].replace(/\s+/g, ' ').replace(/^[*\-]\s*/, '').trim(); return x.length > 420 ? `${x.slice(0, 400).replace(/\s\S*$/, '')}…` : x; }
// NWS alerts start with "* WHAT...Heavy snow. Additional accumulations of 8 to 14 inches." : the one line worth reading first
function alertWhat(d, ev) {
  const m = String(d || '').match(/\*\s*WHAT\.\.\.([\s\S]*?)(?=\n\s*\n|\n\*|$)/);
  if (!m) return '';
  let x = m[1].replace(/\s+/g, ' ').trim();
  // one WHAT paragraph often covers two alerts ("For the Winter Weather Advisory, ... For the Winter Storm Warning, ..."): keep this alert's part
  const parts = x.split(/(?=For the [A-Z][A-Za-z ]+?,)/).map((y) => y.trim()).filter(Boolean);
  if (parts.length > 1) { const mine = parts.find((y) => ev && y.toLowerCase().startsWith(`for the ${ev.toLowerCase()},`)); if (mine) x = mine.replace(/^For the [^,]+,\s*/, '').replace(/^./, (c) => c.toUpperCase()); }
  return x.length > 220 ? `${x.slice(0, 210).replace(/\s\S*$/, '')}…` : x;
}
// Bottom line in three lines: what it is now, when it next changes, what to watch for
function bottomThree(sc, road, nowH, bi, wintry, gust24) {
  const tz = F.tz, rows = [];
  const badge = (n) => `<span class="mini" style="--sc:${SCORE_COL[n]}">${n}/10</span>`;
  const rule = road ? String(road.text || '').split(/\.\s+/)[0].replace(/\.$/, '') : '';
  const wx = skyNow()?.w || '', t = tempNow() != null ? Math.round(tempNow()) : null;
  const gone = missList();
  if (gone.length) rows.push(["Couldn't check", `<span class="lost">${gone.map((m) => `<a href="${esc(m.link)}" target="_blank" rel="noopener">${esc(m.what.replace(/^the /, ''))}</a>`).join(', ')}.</span> Bad news there wouldn't show on this page, so open ${gone.length > 1 ? 'them' : 'it'} yourself.`]);
  rows.push(['Now', `${sc ? `${badge(sc.s)} ` : ''}${esc([rule, [wx, t != null ? `${t}°F` : ''].filter(Boolean).join(', ')].filter(Boolean).join(' · '))}`]);
  const hs = (F.allHours || []).filter((h) => h.t >= Date.now() - 3600e3 && h.t < Date.now() + 48 * 3600e3);
  let next = sc && hs.length > 1 ? 'No big change in the next 24 hours.' : F.loaded ? "The hourly forecast couldn't be read, so this can't be worked out." : "The hourly forecast isn't here yet, so this can't be worked out.";
  if (sc && hs.length > 1) {
    const r = hs.map((h) => ({ h, s: crossScore(h).s })), s0 = r[0].s;
    const when = (o) => `around ${esc(hourOnly(o.h.t, tz))}${o.h.day !== r[0].h.day ? ` ${esc(fmtDay(o.h.day).split(',')[0])}` : ''}`;
    const k = r.findIndex((o) => Math.abs(o.s - s0) >= 2 && o.h.t < Date.now() + 24 * 3600e3);
    if (k >= 0) {
      const ch = r[k], down = ch.s < s0;
      // a lull before the next storm (or a brief worsening): say where it goes next, within 48 hours
      const back = r.slice(k).find((o) => (down ? o.s - ch.s : ch.s - o.s) >= 1);
      next = s0 === 10 ? `No opening time here: check the road agency. Once it is open, expect about ${badge(r.find((o) => o.h.t > Date.now() + 3 * 3600e3)?.s ?? ch.s)} by the forecast.` : `${down ? 'Eases' : 'Worsens'} to ${badge(ch.s)} ${when(ch)}${back ? `, then ${down ? 'worsens' : 'eases'} to ${badge(back.s)} ${when(back)}` : ''}.`;
    }
  }
  rows.push(['Next change', next]);
  const watch = [];
  if (F.closureNearby) watch.push('closure nearby');
  else if (F.incWatch) watch.push(`${F.incWatch.kind === 'closed' ? 'closure' : 'crash'} on ${F.incWatch.route || 'the road'}${F.incWatch.d != null ? `, ${Math.round(F.incWatch.d * 0.621)} mi away` : ''}`);
  const fz = (F.allHours || []).find((h) => h.fzra && h.t >= Date.now() - 3600e3 && h.t < Date.now() + 24 * 3600e3);
  if (fz) watch.push(`freezing rain ${fz.t <= Date.now() ? 'now' : `around ${hourOnly(fz.t, tz)}`}`);
  if (wintry?.length) watch.push(`${wintry[0].event}${wintry[0].ends ? ` until ${fmtTime(wintry[0].ends)}` : ''}`);
  if (bi && bi.lvl !== 'Low') watch.push(`${bi.lvl.toLowerCase()} black ice risk`);
  else if (bi?.later) watch.push('black ice after dark');
  if (gust24 >= 45) watch.push(`gusts to ${Math.round(gust24)} mph`);
  rows.push(['Watch for', watch.length ? esc(watch.slice(0, 3).join(' · ').replace(/^./, (c) => c.toUpperCase())) : (hs.length > 1 ? (gone.length ? 'Nothing unusual in what could be checked.' : 'Nothing unusual.') : 'Unknown without the hourly forecast.')]);
  return rows;
}
// ---------- links ----------
let roadLinks = [], nwsLink = null, avyLink = null;
function drawLinks() {
  const p = current;
  const L = [...roadLinks];
  if (p.os) L.push(['OpenSnow forecast + Daily Snow', `https://opensnow.com/location/${p.os}`]);
  else if (p.lat > 41 && p.lat < 50 && p.lon < -116) L.push(['OpenSnow Pacific Northwest', 'https://opensnow.com/explore/regions/pacificnorthwest/snow-forecast']);
  if (p.ski) L.push(['Ski area snow report', p.ski]);
  if (nwsLink) L.push(['NWS point forecast', nwsLink]);
  if (avyLink && avyLink[1]) L.push(avyLink);
  L.push(['Windy model maps', `https://www.windy.com/${p.lat.toFixed(3)}/${p.lon.toFixed(3)}?${p.lat.toFixed(3)},${p.lon.toFixed(3)},10`]);
  const seen = new Set();
  set('s-links', `<div class="links">${L.filter(([, u]) => u && !seen.has(u) && seen.add(u)).map(([n, u]) =>
    `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join('')}</div>`);
}

// ---------- show a place ----------
let lastShown = 0;
function tick() {
  if (!lastShown) return;
  const s = `Updated ${ago(lastShown)} (${new Date(lastShown).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}) · refreshes itself every 10 min`;
  $('#updated').textContent = s;
  $('#stamp').textContent = s;
}
setInterval(tick, 30e3);
// Weather page: when the forecast runs much taller than the alerts and radar beside it, the forecaster
// discussion moves up into that space; otherwise it sits full width below
function fitWx() {
  const f = document.getElementById('s-fcst'), col = document.querySelector('.wcol'), afd = document.getElementById('s-afd');
  if (!f || !col || !afd || !f.offsetParent) return;
  // you placed these cards yourself: leave them where you put them
  if ((store.get('rw.cardMoved', []) || []).some((id) => ['s-afd', 's-fcst', 'wcol'].includes(id))) { if (afd.parentElement === col) col.after(afd); afd.classList.remove('incol'); return; }
  const inCol = afd.parentElement === col;
  if (innerWidth < 761) { if (inCol) (f.compareDocumentPosition(col) & 4 ? col : f).after(afd); return; }
  const top = f.getBoundingClientRect().top, last = f.querySelector('.body')?.lastElementChild || f.lastElementChild;
  const fH = last ? last.getBoundingClientRect().bottom - top + 18 : f.offsetHeight;
  const colH = [...col.children].filter((e) => e !== afd).reduce((a, e) => a + e.querySelector('.body').getBoundingClientRect().bottom - e.getBoundingClientRect().top + 18 + 16, -16);
  const room = fH - colH;
  if (room > 300 && !inCol) col.append(afd);
  else if (room <= 260 && inCol) (f.compareDocumentPosition(col) & 4 ? col : f).after(afd);
  afd.classList.toggle('incol', afd.parentElement === col);
}
{ const ro = onResize(() => fitWx());
  ['s-fcst', 's-alerts', 's-radar'].forEach((id) => { const e = document.getElementById(id); if (e) ro.observe(e); }); }
// jump buttons (not links, so the #place in the address stays put)
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-jump]');
  if (!b) return;
  const el = document.getElementById(b.dataset.jump);
  if (!el) return;
  const vEl = el.closest('[data-v]');
  if (vEl?.classList.contains('off')) { setView(vEl.dataset.v.split(' ')[0], el.id); return; }
  el.scrollIntoView({ behavior: SET.motion === 'less' ? 'auto' : 'smooth', block: 'start' });
});
// the sources the road rating needs
function startSources(p) {
  P.point = nwsPoint(p);
  P.grid = P.point.then((pt) => (pt?.properties?.forecastGridData ? newestGrid(pt.properties.forecastGridData) : null)).catch(() => null); // quiet: the model's hours take over, and miss('nws') says so
  P.meteo = omGet(p, 'meteo');
  P.meteo.then((d) => { roundSun(d); F.om = d; }).catch(() => {}); // quiet: miss('models') says so once everything has answered
}
// an estimate is for today's forecast, so the shared one ends at the place's midnight
const dayEnds = () => { const d = theDays()[0]; return d ? d.hs.at(-1).t + 3600e3 : undefined; };
// one place's rating worked out for everyone (only in the GitHub job)
async function ratePlace(id) {
  const p = PRESETS.find((x) => x.id === id) || MTNS.find((x) => x.id === id);
  current = p; const t = ++token; hero = {}; F = {}; P = {};
  startSources(p); P.meteo.catch(() => {}); // quiet: the rating job: a place without hours is left out
  await Promise.allSettled([loadRoads(p, t), loadHours(p, t), loadSnotel(p, t)]);
  // no sensor and no Weather Service: the model's temperature for right now, the same one the page shows
  if (!F.hours?.[0]?.grid && (hero.temp == null || hero.rank > 9)) { const m = await P.meteo.catch(() => null); if (m?.current?.temperature_2m != null) { hero.rank = null; setTemp(m.current.temperature_2m, 'model estimate', 9); } } // quiet: the rating job: no temperature to add
  const sc = roadScore0();
  // no number at all beats one missing a source
  const need = [F.hours?.length, F.hoursSrc?.startsWith('NWS') || !(await P.point), !(p.tc || p.wsdot) || F.road, !inWA(p) || F.waOK, !inBC(p) || F.bcOK];
  if (!sc || need.some((x) => !x)) return { id, miss: need.map((x) => !!x) };
  const list = await crewReports(true), x = nearCrew(p, list);
  return { id, s: sc.s, est: !!sc.est, base: sc.base, why: sc.why, text: sc.text, until: sc.est ? dayEnds() : undefined, w: F.wsig || '', t: tempNow(), add: x ? sc.s - segScore(x, tempNow()).s : 0 };
}
if (RATE) { window.rateIds = [...PRESETS, ...MTNS].map((p) => p.id); window.omUrlsOf = () => Object.fromEntries([...PRESETS, ...MTNS].map((p) => [p.id, omUrls(p)])); window.ratePlace = ratePlace; }
let shownAt = 0;
function show(p) {
  current = p; shownAt = Date.now();
  const t = ++token;
  hero = {}; roadLinks = []; nwsLink = null; avyLink = null; F = {};
  P = {};
  startSources(p);
  P.prof = omGet(p, 'prof'); P.prof.catch(() => {}); // quiet: its cards say so themselves
  P.precip = omGet(p, 'precip'); P.precip.catch(() => {}); // quiet: its cards say so themselves
  P.spread = omGet(p, 'spread'); P.spread.catch(() => {}); // quiet: its cards say so themselves
  spreadData = null; mapFor = null;
  if (!TRIP.moved || TRIP.lat == null) tripFromPlace(p);
  P.meteo.catch(() => {}); // quiet: miss('models') says so once everything has answered
  document.title = `${p.name} · Pass Report`;
  drawChips(); drawHero(); drawLinks();
  document.getElementById('s-cond').hidden = true;
  for (const id of ['s-road', 's-alerts', 's-avy', 's-snow', 's-level', 's-fcst', 's-cams', 's-afd', 's-days', 's-obs', 's-fresh', 's-rate', 's-tiles', 's-radar', 's-verify', 's-cam1', 's-plan', 's-log', 's-odds', 's-snowsum', 's-route', 's-ice', 's-compare', 's-next', 's-best', 's-bands', 's-spread']) set(id, '<p class="loading">Loading</p>');
  $('#s-fcst h2').textContent = 'National Weather Service forecast';
  set('s-sum', '<p class="loading">Reading every source</p>');
  $('#s-sum').dataset.lvl = '';
  $('#refresh').classList.add('spin');
  drawRoute(); drawCompare();
  loadBands(p, t); loadSpread(p, t); loadWssi(p, t); loadMtCams(p, t); lazyViews();
  checkHealth();
  // one source that hangs must not hold back the bottom line and the rating: from 10 seconds on, show what there is, and say so
  let whole = false;
  const early = (n) => setTimeout(() => {
    if (whole || t !== token) return;
    if (F.road || F.hours) {
      drawDays(); summarize(p); drawIce();
      $('#s-sum .body')?.insertAdjacentHTML('beforeend', '<p class="small muted">Still waiting for a slow source, so this may change in a moment.</p>');
    }
    if (n < 6) early(n + 1);
  }, n ? 5000 : 10000);
  early(0);
  P.hours = loadHours(p, t);
  Promise.allSettled([loadRates(), loadRoads(p, t), loadNWS(p, t), loadModels(p, t), loadAvy(p, t), P.hours, loadSnotel(p, t), loadSki(p, t), loadAir(p, t), loadVerify(p, t), loadEnsemble(p, t)]).then(() => {
    if (t === token) { F.loaded = true; drawAvyWx(); drawAsk(); if (F.hours) drawNext(); if (view === 'coast') drawCoastWx().catch(oops); }
    whole = true;
    if (t !== token) return;
    if (!F.hours?.length) miss('hours', 'the hourly forecast', 'https://www.weather.gov/');
    else if (!F.hoursSrc?.startsWith('NWS') && inUS(p) && !missed('nws')) miss('nws', 'the National Weather Service forecast (a weather model fills in)', 'https://www.weather.gov/');
    if (!F.om) miss('models', 'the weather models (Open-Meteo)', 'https://open-meteo.com/', true);
    drawDays();
    summarize(p);
    drawIce(); drawBands();
    $('#refresh').classList.remove('spin');
    lastShown = Date.now();
    warmSaved();
    tick();
  });
  store.set('rw.current', p.id);
}

// keep an offline copy of every saved place, not just the last one opened: every 3 hours, load each one
// in a hidden frame so the offline copy (service worker) saves its data
let warming = false;
function warmSaved() {
  if (WARM || warming || !navigator.onLine || !('serviceWorker' in navigator) || Date.now() - store.get('rw.warmAt', 0) < 3 * 3600e3) return;
  const ids = allPlaces().map((p) => p.id).filter((id) => id !== current?.id);
  if (!ids.length) return;
  warming = true; store.set('rw.warmAt', Date.now());
  const next = () => {
    const id = ids.shift();
    if (!id) { warming = false; return; }
    const f = document.createElement('iframe');
    f.hidden = true; f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
    f.src = `./?warm=1#${encodeURIComponent(id)}`;
    document.body.append(f);
    setTimeout(() => { f.remove(); next(); }, 45000);
  };
  setTimeout(next, 5000);
}
// share a short text summary (the phone's share sheet, or copy on a computer)
async function shareSummary(btn) {
  const sc = hero.score, v = hero.road;
  const head = document.querySelector('#s-sum .bl')?.textContent || '';
  const alerts = [...document.querySelectorAll('#ppills .pill')].map((x) => x.textContent).join(', ');
  const text = [`${current?.name || 'Pass Report'}${sc ? `: road ${sc.s}/10 (${RATE_WORD(sc).toLowerCase()})` : ''}`,
    v ? `${v.text}${paveToo(v) ? `, ${paveSays(v)}` : ''} (${v.src || 'DOT'}${v.at ? `, ${ago(v.at)}` : ''})` : '',
    head, alerts ? `Alerts: ${alerts}` : '', missList().length ? `Couldn't check: ${missList().map((m) => m.what).join(', ')}` : ''].filter(Boolean).join('\n');
  const url = `${location.origin}${location.pathname}#${current?.id || ''}`;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ title: `${current?.name} · Pass Report`, text, url }); return; }
    await navigator.clipboard.writeText(`${text}\n${url}`);
    btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Share'; }, 2000);
  } catch {} // quiet: the person closed the share sheet
}
document.addEventListener('click', (e) => { const b = e.target.closest('#share'); if (b) shareSummary(b); });
// share the app itself (top bar): the device's own share sheet where there is one (iPhone, Pixel, Mac Safari), else a small menu
const APP_URL = `${location.origin}${location.pathname}`;
const APP_TEXT = 'Pass Report: live road conditions, a 0-10 road rating, snow, avalanche and weather for the mountain passes.';
document.addEventListener('click', async (e) => {
  const b = e.target.closest('#shareapp'); if (!b) return;
  if (navigator.share) { try { await navigator.share({ title: 'Pass Report', text: APP_TEXT, url: APP_URL }); return; } catch (err) { if (err?.name === 'AbortError') return; } }
  let m = document.getElementById('sharemenu');
  if (m) { m.remove(); return; }
  m = document.createElement('div'); m.id = 'sharemenu'; m.setAttribute('role', 'menu');
  const enc = encodeURIComponent;
  m.innerHTML = `<p class="small muted">${esc(APP_URL)}</p>
    <button type="button" role="menuitem" data-s="copy"><b>Copy link</b></button>
    <a role="menuitem" href="sms:?&body=${enc(`${APP_TEXT} ${APP_URL}`)}"><b>Text message</b></a>
    <a role="menuitem" href="mailto:?subject=${enc('Pass Report')}&body=${enc(`${APP_TEXT}\n\n${APP_URL}`)}"><b>Email</b></a>`;
  (b.closest('dialog') || document.body).append(m); // inside Settings, so it shows above it
  const r = b.getBoundingClientRect();
  m.style.top = `${r.bottom + 8}px`; m.style.left = `${Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8))}px`;
  m.addEventListener('click', async (ev) => {
    const c = ev.target.closest('[data-s="copy"]');
    if (c) { try { await navigator.clipboard.writeText(APP_URL); c.innerHTML = '<b>Copied ✓</b>'; setTimeout(() => m.remove(), 900); } catch {} return; } // quiet: the address stays on screen to copy by hand
    if (ev.target.closest('a')) setTimeout(() => m.remove(), 300);
  });
});
document.addEventListener('pointerdown', (e) => { const m = document.getElementById('sharemenu'); if (m && !m.contains(e.target) && !e.target.closest('#shareapp')) m.remove(); });


function route() {
  const startId = !location.hash && SET.start !== 'last' ? SET.start : store.get('rw.current', '');
  const p = placeFromHash() || PRESETS.find((x) => x.id === startId) || extra[startId] || MTNS.find((x) => x.id === startId) || PRESETS.find((x) => x.id === store.get('rw.current', '')) || extra[store.get('rw.current', '')] || allPlaces()[0] || PRESETS[0];
  show(p);
}

// ---------- ask Claude about this place ----------
function contextText() {
  const p = current, L = [];
  const tz = F.tz;
  L.push(`Place: ${p.name} (${p.sub || ''}), ${(F.elev || p.elevFt || '?').toLocaleString()} ft, lat ${p.lat.toFixed(3)}, lon ${p.lon.toFixed(3)}.`);
  L.push(`Data as of ${new Date().toLocaleString()} (from my Pass Report app).`);
  const sum = document.querySelector('#s-sum .body');
  if (sum) L.push(`\nSUMMARY\n${sum.innerText.replace(/\n{2,}/g, '\n').trim()}`);
  const road = document.querySelector('#s-road .body');
  if (road) L.push(`\nROAD REPORTS\n${road.innerText.replace(/\n{2,}/g, '\n').trim().slice(0, 1500)}`);
  if (F.ecPeriods) L.push(`\nENVIRONMENT CANADA FORECAST for ${F.ecPeriods.town} (metric)\n${F.ecPeriods.list.join('\n')}`);
  if (F.allHours?.length) {
    L.push('\nDAY BY DAY (forecast at this elevation)');
    for (const d of theDays()) {
      const k = d.k;
      const per = (F.periods || []).filter((x) => dayKey(new Date(x.startTime).getTime(), tz) === k).map((x) => `${x.name}: ${x.detailedForecast}`).join(' ');
      L.push(`${k}: high ${Math.round(d.hi)}F low ${Math.round(d.lo)}F, snow ${inch(d.snow)} in, rain ${Math.round(d.rain * 100) / 100} in, snow level ${d.lvLo != null ? `${Math.round(d.lvLo)}-${Math.round(d.lvHi)} ft` : '?'}, max gust ${Math.round(d.gust)} mph, road ${dayRoad(d).s}/10: ${dayRoad(d).text} ${per ? `NWS: ${per}` : ''}`);
    }
  }
  const md = F.modelDays;
  if (md) L.push(`\nSNOW BY SOURCE (in/day, ${md.days.join(', ')})\n${md.cols.map((c) => `${c.n}: ${c.vals.map((v) => (v == null ? '-' : v)).join(', ')}`).join('\n')}`);
  { const cs = theDays().map((d) => [d, dayCond(d.k, F.cond)]).filter(([, c]) => c?.k); if (cs.length) L.push(`\nSNOW CONDITIONS FOR SKIING (this app's estimate, 9 AM to 4 PM, ungroomed, stars out of 5 with 5 best): ${cs.map(([d, c]) => `${d.k} ${COND[c.k][1].toLowerCase()} (${COND[c.k][2]})${c.am && c.pm && c.am !== c.pm ? `, morning ${COND[c.am][0].toLowerCase()}, afternoon ${COND[c.pm][0].toLowerCase()}` : ''}`).join('; ')}.`); }
  if (F.snotel?.depth != null) L.push(`\nMEASURED: ${F.snotel.depth} in snow on the ground at SNOTEL ${F.snotel.name} (${F.snotel.elev} ft), 24 h change ${F.snotel.d24 != null ? `${F.snotel.d24} in` : 'unknown (depth sensor misreading)'}.${F.snotel.depthAt ? ` The depth is from ${F.snotel.depthAt}, its last believable reading.` : ''}`);
  if (Array.isArray(F.wssi) && F.wssi.some((d) => d.lv)) L.push(`\nNWS WINTER STORM SEVERITY INDEX (expected impacts, scaled to local normal)\n${F.wssi.map((d) => `Day ${d.day}: ${d.lv ? d.lv.w : 'none'}`).join('\n')}`);
  if (F.bands) L.push(`\nBY ELEVATION (model air temperature at each height; snow from precipitation and temperature)\n${F.bands.rows.map((r) => `${r.n} ${r.z} ft: now ${r.now ? Math.round(r.now.t) : '?'}F, next 24 h ${r.d1 ? `${Math.round(r.d1.lo)}-${Math.round(r.d1.hi)}F, snow ${inch(r.d1.snow)} in` : '?'}, 72 h snow ${r.d3 ? inch(r.d3.snow) : '?'} in, rain ${r.d3 ? Math.round(r.d3.rain * 100) / 100 : '?'} in, wind to ${r.d1 ? Math.round(r.d1.wind) : '?'} mph`).join('\n')}`);
  const avy = document.querySelector('#s-avy .body');
  if (avy) L.push(`\nAVALANCHE FORECAST\n${avy.innerText.replace(/\n{2,}/g, '\n').trim().slice(0, 1800)}`);
  if (F.miss?.size) L.push(`\nCOULD NOT BE CHECKED (say so, and never treat it as good news): ${[...missList(), ...missList(true)].map((m) => m.what).join('; ')}`);
  if (F.alerts?.length) L.push(`\nNWS ALERTS: ${F.alerts.map((a) => `${a.event} until ${a.ends || '?'}`).join('; ')}`);
  return L.join('\n');
}
const VEH = () => (SET.vehicle === 'traction' ? 'an AWD or 4WD vehicle with traction tires (mountain-snowflake or M+S)' : 'a regular two-wheel-drive car; I carry chains');
function askPrompt(q) {
  return `I'm planning mountain travel and want a straight answer. Below is live road, weather and avalanche data for one place, from official sources (state DOTs, National Weather Service, forecast models, SNOTEL, avalanche centers). Answer my question using this data, say how confident you are, point out where the sources disagree or the data is old, and tell me what to check before I go. Don't make up conditions that aren't in the data.\n\nI drive ${VEH()}.\n\nMY QUESTION: ${q}\n\n----- DATA -----\n${contextText()}`.slice(0, 13000);
}
function askClaude(q, label) {
  q = (q || '').trim();
  if (!q) { $('#askq').focus(); return; }
  const prompt = askPrompt(q);
  saveAsk(q, label);
  const done = (copied) => {
    $('#askmsg').innerHTML = `Opened Claude with your question and this page's data.${copied ? ' If the message box there is empty, paste: it is copied.' : ''}`;
  };
  // links over ~8 KB can be refused, so the link carries a shorter version; the full one is on the clipboard
  const url = `https://claude.ai/new?q=${encodeURIComponent(prompt.length > 6500 ? `${prompt.slice(0, 6400)}\n[...more data in my clipboard]` : prompt)}`;
  // with 'noopener' window.open always returns null, so open plainly and cut the link back to this page
  const w = window.open(url, '_blank');
  if (w) w.opener = null; else location.href = url;
  navigator.clipboard?.writeText(prompt).then(() => done(true), () => done(false)) || done(false);
}
// recent questions, kept on this device for each place
function saveAsk(q, label) {
  if (!current) return;
  const h = store.get('rw.askHist', []).filter((x) => !(x.q.toLowerCase() === q.toLowerCase() && x.id === current.id));
  h.unshift({ q, label, id: current.id, at: Date.now() });
  store.set('rw.askHist', h.slice(0, 30)); drawAskHist();
}
function drawAskHist() {
  const box = $('#askhist');
  const h = current ? store.get('rw.askHist', []).filter((x) => x.id === current.id).slice(0, 6) : [];
  box.hidden = !h.length;
  box.querySelector('.asksug').innerHTML = h.map((x) => `<button type="button" data-q="${esc(x.q)}" title="Asked ${esc(ago(x.at))}">${esc(x.label || x.q)}</button>`).join('');
}
// suggestions that fit today's data, best first
function askSuggest() {
  const out = [], tz = F.tz, sc = F.score?.s, pass = /pass|summit|government camp/i.test(current?.name || '');
  const over = pass ? 'over' : 'up';
  const dname = (k) => new Date(`${k}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  const days = [...new Set((F.allHours || []).map((h) => h.day))].slice(0, 6).map(dayStats).filter(Boolean);
  const storm = days.slice(0, 5).filter((d) => d.snow >= 6).sort((a, b) => b.snow - a.snow)[0];
  if (sc != null && sc >= 5) out.push(SET.vehicle === 'traction' ? `Can I get ${over} now with AWD and traction tires?` : `Will I need to put chains on to get ${over} right now?`);
  if (storm) {
    const today = days[0]?.k === storm.k;
    out.push(today ? `Is it smart to drive ${over} today with ${Math.round(storm.snow)} inches of snow coming?` : `When should I drive to get ahead of ${dname(storm.k)}'s ${Math.round(storm.snow)}-inch storm?`);
  }
  if (F.alerts?.length) out.push(`What does the ${F.alerts[0].event} mean for driving here?`);
  if (F.avy?.level >= 3 && !F.avy.away) out.push(`Avalanche danger is ${F.avy.level} (${DANGER[F.avy.level]}): which slopes should I avoid?`);
  else if (F.avy?.level > 0 && !F.avy.away) out.push('Is the backcountry reasonable today, and where?');
  if (days.some((d) => d.snow >= 4)) out.push('Best powder day this week, and when should I get there?');
  if (sc != null && sc <= 2 && !storm) out.push(`Any reason not to drive ${over} today?`);
  out.push(`Best day this week to drive ${over}?`, 'How sure are these snow totals?', 'Do I need chains today?');
  return [...new Set(out)].slice(0, 6);
}
// what the question will include, with how old each part is
function askChips() {
  const srcAt = (re) => { const l = (F.src || []).filter((x) => re.test(x.name) && x.at).map((x) => new Date(x.at).getTime()).filter((x) => !isNaN(x)); return l.length ? Math.max(...l) : null; };
  const chip = (name, ok, detail, at, oldH) => {
    const old = at && Date.now() - at > oldH * 3600e3;
    return `<span class="achip${ok ? (old ? ' old' : '') : ' no'}" title="${ok ? (old ? 'Older than usual' : 'Included') : 'Not available for this spot'}"><i>${ok ? (old ? '!' : '✓') : '–'}</i><b>${esc(name)}</b>${ok ? `<span>${esc([detail, at ? agoShort(at) : ''].filter(Boolean).join(' · '))}</span>` : '<span>none here</span>'}</span>`;
  };
  const roadAt = srcAt(/crew report|pass report|DriveBC|TripCheck copy/);
  const nwsAt = srcAt(/NWS forecast text/);
  const avy = AVY && current && F.avy;
  return [
    chip('Road report', !!F.road, F.score ? `rated ${F.score.s}/10` : '', roadAt, 8),
    chip('Forecast', !!(F.periods || F.ecPeriods || F.allHours), F.periods ? 'NWS + 5 models' : F.ecPeriods ? 'Env. Canada + models' : 'models', nwsAt, 12),
    chip('Measured snow', F.snotel?.depth != null, F.snotel?.depth != null ? `${F.snotel.depth} in on the ground` : '', F.snotel?.at ? new Date(F.snotel.at).getTime() : null, 26),
    chip('Avalanche', !!avy, avy ? `${F.avy.level > 0 ? `${F.avy.level} ${DANGER[F.avy.level]}` : 'no rating'}` : '', avy && AVY.issued ? AVY.issued : null, 30),
    chip('Alerts', F.alerts != null, F.alerts?.length ? F.alerts.map((a) => a.event).join(', ') : 'none active', null, 0),
  ].join('');
}
const agoShort = (t) => { const m = Math.round((Date.now() - t) / 60e3); return m < 60 ? `${Math.max(1, m)} min old` : m < 2880 ? `${Math.round(m / 60)} h old` : `${Math.round(m / 1440)} d old`; };
function drawAsk() {
  if (!current) return;
  $('#asksug').innerHTML = askSuggest().map((q) => `<button type="button">${esc(q)}</button>`).join('');
  $('#askchips').innerHTML = askChips();
  const pv = $('#askprev'); if (pv.open) pv.querySelector('pre').textContent = contextText();
  const w = $('#askwhen'), keep = w.value;
  const days = [...new Set((F.allHours || []).map((h) => h.day))].slice(1, 6);
  const dl = (k) => new Date(`${k}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
  w.innerHTML = ['Right now', 'Later today', 'Tonight', 'Tomorrow early morning', 'Tomorrow mid-morning', 'Tomorrow afternoon'].map((x) => `<option>${x}</option>`).join('')
    + days.slice(1).map((k) => `<option>${esc(dl(k))}</option>`).join('');
  if ([...w.options].some((o) => o.value === keep)) w.value = keep;
  $('#askveh').textContent = `Vehicle: ${SET.vehicle === 'traction' ? 'AWD or 4WD with traction tires' : 'standard, carrying chains'} (change it in Settings).`;
  drawAskHist();
}
$('#askform').addEventListener('submit', (e) => { e.preventDefault(); askClaude($('#askq').value); });
for (const id of ['#asksug', '#askhist']) $(id).addEventListener('click', (e) => { const b = e.target.closest('.asksug button'); if (!b) return; const q = b.dataset.q || b.textContent; $('#askq').value = q; askClaude(q, b.dataset.q ? b.textContent : undefined); });
$('#askclear').addEventListener('click', () => { store.set('rw.askHist', store.get('rw.askHist', []).filter((x) => x.id !== current?.id)); drawAskHist(); });
$('#askprev').addEventListener('toggle', (e) => { if (e.target.open) e.target.querySelector('pre').textContent = contextText(); });
$('#askplan').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData(e.target), what = f.get('what'), when = f.get('when'), from = (f.get('from') || '').trim(), back = f.get('back');
  const nm = current?.name || 'this place';
  const goal = { drive: `drive over ${nm}`, resort: `ski or ride the resort at ${nm}`, bc: `go backcountry skiing or snowshoeing near ${nm}`, visit: `drive up to ${nm}` }[what];
  let q = `I want to ${goal}${from ? `, starting from ${from}` : ''}, ${when.toLowerCase().startsWith('right') || /^(later|tonight|tomorrow)/i.test(when) ? when.toLowerCase() : `on ${when}`}${back ? ', coming back the same day' : ''}. Is that a good plan?`;
  q += ' What will the road be like on the way there' + (back ? ' and on the way back' : '') + ', and what is the best time to leave within that window? Would a different day be clearly better?';
  if (what === 'resort') q += ' How good will the skiing be: new snow, wind, temperature and visibility?';
  if (what === 'bc') q += ' Given the avalanche forecast, which aspects and elevations should I avoid, and what would a conservative plan look like?';
  q += ' What should I bring and check before I leave?';
  const short = { drive: 'drive over', resort: 'resort day', bc: 'backcountry', visit: 'drive up' }[what];
  $('#askq').value = q; askClaude(q, `Trip: ${short}, ${when.toLowerCase()}${from ? `, from ${from}` : ''}${back ? ', back same day' : ''}`);
});
$('#askcopy').addEventListener('click', () => {
  const q = $('#askq').value.trim();
  const text = q ? askPrompt(q) : askPrompt('(Write your question here.)');
  const ok = () => { $('#askmsg').textContent = `Copied ${q ? 'your question and ' : ''}this page's data. Paste it into a new chat in the Claude app.`; };
  (navigator.clipboard?.writeText(text) || Promise.reject()).then(ok, () => { $('#askprev').open = true; $('#askprev pre').textContent = text; $('#askmsg').textContent = 'Copying is blocked here: select the text in the preview and copy it.'; });
});

// ---------- search ----------
let sTimer = null, sResults = [];
const res = $('#results');
async function findPlaces(q) { // null: the place search itself failed and nothing here matches
  const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (m) return [{ id: `@${(+m[1]).toFixed(4)},${(+m[2]).toFixed(4)}`, name: `${(+m[1]).toFixed(3)}, ${(+m[2]).toFixed(3)}`, sub: 'Coordinates', lat: +m[1], lon: +m[2] }];
  const mt = mountainMatches(q);
  try {
    // the place search wants "Mount Hood", not "Mt Hood"
    const term = q.trim().replace(/\bmt\.?(?=\s)/i, 'Mount').replace(/\bmtn\.?(?=\s|$)/i, 'Mountain');
    const d = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(term)}&count=8&language=en&format=json`);
    return [...mt, ...(d.results || []).filter((r) => !mt.some((m) => km(m.lat, m.lon, r.latitude, r.longitude) < 6)).map((r) => ({
      id: `g${r.id}`, name: r.name, sub: [r.admin1, r.country].filter(Boolean).join(', '),
      lat: r.latitude, lon: r.longitude, elevFt: r.elevation != null ? ft(r.elevation) : undefined, admin1: r.admin1, cc: r.country_code,
      peak: r.feature_code === 'MT' || r.feature_code === 'PK',
    }))].slice(0, 9);
  } catch { return mt.length ? mt : null; }
}
async function search(q) {
  if (q.trim().length < 2) { res.hidden = true; return; }
  const got = await findPlaces(q); sResults = got || [];
  if (!got) { res.innerHTML = '<li class="muted" style="padding:10px">Search is unavailable right now.</li>'; res.hidden = false; return; }
  res.innerHTML = sResults.length ? sResults.map((r, i) => `<li><button type="button" data-i="${i}">${esc(r.name)}<small>${esc(r.sub)}${r.elevFt ? ` · ${r.elevFt.toLocaleString()} ft${r.peak ? ' (summit)' : ''}` : ''}</small></button></li>`).join('')
    : '<li class="muted" style="padding:10px">No matches. Try a town, pass or ski area name.</li>';
  res.hidden = false;
}
$('#q').addEventListener('input', (e) => { clearTimeout(sTimer); sTimer = setTimeout(() => search(e.target.value), 300); });
$('#search').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(sTimer); if (sResults[0] && !res.hidden) pick(0); else search($('#q').value); });
res.addEventListener('click', (e) => { const b = e.target.closest('button[data-i]'); if (b) pick(+b.dataset.i); });
document.addEventListener('click', (e) => { if (!e.target.closest('#search')) res.hidden = true; });
function pick(i) { const p = sResults[i]; res.hidden = true; $('#q').value = ''; $('#q').blur(); go(p); }

$('#locate').addEventListener('click', () => {
  if (!navigator.geolocation) return;
  $('#locate').classList.add('spin');
  navigator.geolocation.getCurrentPosition((pos) => {
    $('#locate').classList.remove('spin');
    const { latitude: la, longitude: lo } = pos.coords;
    go({ id: `@${la.toFixed(4)},${lo.toFixed(4)}`, name: 'My location', sub: `${la.toFixed(3)}, ${lo.toFixed(3)}`, lat: la, lon: lo });
  }, () => { $('#locate').classList.remove('spin'); $('#pnow').textContent = 'Location is off for this site. Search for a place instead.'; }, { timeout: 10000, maximumAge: 300000 });
});

$('#star').addEventListener('click', () => {
  if (!current) return;
  if (saved.includes(current.id)) saved = saved.filter((x) => x !== current.id);
  else { saved.push(current.id); if (!PRESETS.find((p) => p.id === current.id)) extra[current.id] = current; }
  store.set('rw.places', saved); store.set('rw.extra', extra);
  drawChips();
});

// ---------- the settings panel ----------
// cards a person can turn off, by page (the main card of each page is not in the list)
const CARDS = [['Today', [['s-tiles', 'At a glance'], ['s-next', 'Next 24 hours'], ['s-days', 'Day by day'], ['s-cam1', 'Nearest road camera'], ['s-plan', 'When are you crossing?'], ['s-ask', 'Ask Claude (on Today and its own page)']]],
  ['Road', [['s-inc', 'Crashes and closures'], ['s-compare', 'Which pass?'], ['s-route', 'Your drive'], ['s-ice', 'Black ice'], ['s-rate', 'Road rating explained'], ['s-cams', 'Cameras'], ['s-log', 'Your road log']]],
  ['Weather', [['s-alerts', 'Weather alerts'], ['s-radar', 'Radar'], ['s-afd', 'Forecaster discussion'], ['s-spread', 'Every model, 10 days'], ['s-map', 'Map']]],
  ['Coast', [['s-cwind', 'Wind and where it comes from'], ['s-baro', 'Barometer'], ['s-crain', 'Rain coming'], ['s-humid', 'Humidity and dew point'], ['s-sun', 'Sun and beach lows'], ['s-cpast', 'The past week and the week ahead']]],
  ['Snow report', [['s-best', 'Best snow days this week'], ['s-cond', 'Snow conditions, hour by hour'], ['s-powder', 'Snow coming'], ['s-bands', 'By elevation'], ['s-snow', 'Every source side by side'], ['s-odds', 'Snow odds'], ['s-obs', 'Snow on the ground'], ['s-ski', 'Ski area snow reports'], ['s-mtcams', 'Mountain cameras'], ['s-level', 'Snow level vs. this spot'], ['s-verify', 'Scorecard']]]];
const SET_GROUPS = [['look', 'Look', 'Color, dark mode, text size, contrast'], ['layout', 'Layout', 'Page menu, saved places, where the app opens'],
  ['units', 'Units and clock', '°F or °C, 12- or 24-hour time'], ['drive', 'Driving', 'Your vehicle and speed'],
  ['snow', 'Snow and maps', 'Ski-area snow height, map style'], ['cards', 'Cards', 'Hide cards you never use'], ['devices', 'My devices', 'Same settings and road log on your phone and computer'], ['data', 'Alerts and data', 'Phone alerts, clearing saved data']];
function showSetTab(k) {
  const d = $('#settings'); if (!d) return;
  d.querySelectorAll('[data-stab]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.stab === k)));
  d.querySelectorAll('.spane > section').forEach((x) => { x.hidden = x.dataset.g !== k; });
  const g = SET_GROUPS.find(([x]) => x === k); const pane = d.querySelector('.spane'); if (pane) pane.scrollTop = 0;
  store.set('rw.settab', k); void g;
}
function settingsHTML() {
  const tog = (k, label, sub, on = 'yes', off = 'no') => `<label class="sopt stog"><input type="checkbox" data-tog="${k}" data-on="${on}" data-off="${off}"${SET[k] === on ? ' checked' : ''}><span>${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</span></label>`;
  const opt = (k, v, label, sub) => `<label class="sopt"><input type="radio" name="${k}" value="${v}"${String(SET[k]) === String(v) ? ' checked' : ''}><span>${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</span></label>`;
  const places = allPlaces();
  const checks = store.get('rw.checks', []).length;
  const tab = store.get('rw.settab', 'look');
  return `<div class="shead"><h2>Settings</h2><div class="sheadbtns"><button id="shareapp" class="icon" type="button" aria-label="Share this app" title="Share this app"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg></button><button type="button" class="icon" id="setclose" aria-label="Close settings">✕</button></div></div>
    <div class="sgrid"><nav class="snav" aria-label="Settings groups">${SET_GROUPS.map(([k, n, d]) => `<button type="button" data-stab="${k}" aria-current="${k === tab}"><b>${esc(n)}</b><small>${esc(d)}</small></button>`).join('')}</nav><div class="spane">
    <section data-g="look"><h3>Color</h3><div class="swatches">${THEMES.map(([k, n, c]) => `<label class="sw"><input type="radio" name="theme" value="${k}"${SET.theme === k ? ' checked' : ''}><i style="background:${c}"></i><span>${n}</span></label>`).join('')}</div></section>
    <section data-g="look"><h3>Appearance</h3><div class="sseg">${opt('mode', 'auto', 'Match my device')}${opt('mode', 'light', 'Light')}${opt('mode', 'dark', 'Dark')}</div>
      ${tog('black', 'Pure black in dark mode', 'Black background instead of dark green-gray. Easier on the eyes at night and on OLED screens.')}</section>
    <section data-g="look"><h3>Text size</h3><div class="sseg">${opt('text', '90', 'Smaller')}${opt('text', '100', 'Normal')}${opt('text', '112', 'Larger')}${opt('text', '125', 'Largest')}</div></section>
    <section data-g="look"><h3>Spacing</h3><div class="sseg">${opt('density', 'comfy', 'Comfortable')}${opt('density', 'compact', 'Compact: more on screen')}</div></section>
    <section data-g="look"><h3>Contrast</h3><div class="sseg">${opt('contrast', 'normal', 'Normal')}${opt('contrast', 'high', 'High: darker gray text, stronger lines')}</div></section>
    <section data-g="layout"><h3>Layout</h3><div class="srow2">
      <p class="small"><b>Page menu on a computer</b></p><div class="sseg">${opt('nav', 'side', 'Left side')}${opt('nav', 'top', 'Across the top')}</div>
      ${tog('chips', 'Show my saved places under the search bar', '', 'show', 'hide')}
      ${tog('motion', 'Less motion', 'No smooth scrolling, spinning or fades.', 'less', 'auto')}</div></section>
    <section data-g="layout"><h3>Page order</h3><p class="small">Press and hold any page in the menu (Today, Road, Coast...), then drag it up or down, or sideways on a phone, to where you want it.</p>
      <p><button type="button" class="btn" id="navreset"${store.get('rw.navOrder', null) || store.get('rw.navGroups', null) ? '' : ' disabled'}>Back to the original order, no groups</button></p></section>
    <section data-g="layout"><h3>Card order</h3><p class="small">Hold a card's heading for a moment, then drag it where you want it on that page.</p>
      <p><button type="button" class="btn" id="cardreset"${store.get('rw.cardOrder', null) ? '' : ' disabled'}>Back to the original card order</button></p></section>
    <section data-g="layout"><h3>Your "More detail" folds</h3><p class="small">Highlight part of a card, then right-click (two-finger click on the trackpad) and choose <b>More detail</b> to fold it away. On a phone, tap <b>Options</b> under the highlight. To remove one, two-finger click its "More detail" link (hold it on a phone) and choose Stop folding this. <span id="foldcount">${foldRules().length ? `You have ${foldRules().length} fold${foldRules().length === 1 ? '' : 's'}.` : 'No folds yet.'}</span></p>
      <p><button type="button" class="btn" id="foldreset"${foldRules().length ? '' : ' disabled'}>Remove all my folds</button></p></section>
    <section data-g="layout"><h3>Page names</h3><p class="small">Rename any page in the menu. Leave a box empty to keep the original name.</p>
      <div class="pnames">${[...document.querySelectorAll('nav.side [data-goto-nav]')].map((b) => { const id = b.dataset.gotoNav, d = NAV_LABELS[id] || {}; return `<label class="pname"><span>${esc(d.lg || id)}</span><input type="text" maxlength="20" data-pname="${esc(id)}" value="${esc((store.get('rw.navNames', {}) || {})[id] || '')}" placeholder="${esc(d.lg || id)}" autocomplete="off" spellcheck="false"></label>`; }).join('')}</div>
      <p><button type="button" class="btn" id="pnreset"${Object.keys(store.get('rw.navNames', {}) || {}).length ? '' : ' disabled'}>Back to the original names</button></p></section>
    <section data-g="layout"><h3>Page groups</h3><p class="small">Make your own groups of pages, such as "Mountains" or "Beach house". The menu shows each group under its name. You can also drag a page from one group to another in the menu.</p>
      <div id="navgroups"></div></section>
    <section data-g="units"><h3>Units</h3><div class="sseg">${opt('units', 'us', 'US', '°F, inches, mph, feet, miles')}${opt('units', 'metric', 'Metric', '°C, cm and mm, km/h, metres, km')}</div><p class="small muted">Quoted official text (NWS alerts, forecasts and the forecaster discussion) stays as published.</p></section>
    <section data-g="units"><h3>Clock</h3><div class="sseg">${opt('clock', '12', '12-hour (3:45 PM)')}${opt('clock', '24', '24-hour (15:45)')}</div></section>
    <section data-g="snow"><h3>Ski-area snow height</h3><div class="sseg">${opt('skiH', 'base', 'Base')}${opt('skiH', 'mid', 'Mid-mountain')}${opt('skiH', 'top', 'Top of the lifts')}</div><p class="small muted">Where Snow coming counts the snow at ski areas. By elevation always shows all three.</p></section>
    <section data-g="snow"><h3>Maps start on</h3><div class="sseg">${opt('map', 'topo', 'Topo map')}${opt('map', 'sat', 'Satellite')}</div><p class="small muted">You can still switch with the layer button on each map.</p></section>
    <section data-g="cards"><h3>Cards to show</h3><p class="small muted">Turn off cards you never use. Each page's main card always stays.</p>
      ${CARDS.map(([pg, list]) => `<p class="small"><b>${pg}</b></p><div class="schecks">${list.map(([id, n]) => `<label class="scheck"><input type="checkbox" data-card="${id}"${(SET.hide || []).includes(id) ? '' : ' checked'}> ${esc(n)}</label>`).join('')}</div>`).join('')}</section>
    <section data-g="drive"><h3>Your vehicle</h3><div class="slist">${opt('vehicle', 'std', 'Standard', 'You carry chains and put them on when a rule requires them.')}${opt('vehicle', 'traction', 'AWD or 4WD with traction tires', 'Mountain-snowflake or M+S tires. The Road page tells you when a chain rule accepts them in place of chains. The rating itself stays the same on every device.')}</div></section>
    <section data-g="drive"><h3>Driving speed for "when you get there"</h3><div class="sseg">${opt('mph', 45, 'Careful, 45 mph')}${opt('mph', 55, 'Normal, 55 mph')}${opt('mph', 65, 'Freeway, 65 mph')}</div></section>
    <section data-g="layout"><h3>Open the app on</h3><div class="srow"><label>Place <select id="setstart"><option value="last"${SET.start === 'last' ? ' selected' : ''}>The last place I looked at</option>${places.map((p) => `<option value="${esc(p.id)}"${SET.start === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <label>Page <select id="setpage">${[['last', 'The last page I used'], ['today', 'Today'], ['road', 'Road'], ['weather', 'Weather'], ['snow', 'Snow report'], ['map3d', '3D map'], ['avalanche', 'Avalanche'], ['trip', 'Backpacking'], ['coast', 'Coast']].map(([v, n]) => `<option value="${v}"${SET.page === v ? ' selected' : ''}>${n}</option>`).join('')}</select></label></div></section>
    <section data-g="devices"><h3>Make another device match this one</h3>
      <ol class="devsteps small"><li>On the device that is set up the way you like, tap <b>Copy from this device</b>.</li><li>On the other one, open this same page and tap <b>Paste onto this device</b>.</li></ol>
      <div class="sbtns"><button type="button" class="sbtn" data-dev="copy">Copy from this device</button><button type="button" class="sbtn" data-dev="paste">Paste onto this device</button>${navigator.share ? '<button type="button" class="sbtn" data-dev="share">Send it another way</button>' : ''}${store.get('rw.before', null) ? '<button type="button" class="sbtn" data-dev="undo">Undo the last paste</button>' : ''}</div>
      <textarea id="devtext" aria-label="Paste the copied text here" placeholder="Paste the copied text here" hidden></textarea>
      <p class="small" id="devmsg" role="status"></p>
      <p class="small">Your settings, page and card order, page names, groups and "More detail" folds replace the ones there. Saved places, your road log and rating checks from both are kept.</p>
      <p class="small muted">An iPhone and a Mac signed in to the same Apple Account, near each other with Wi-Fi and Bluetooth on, share what you copy. For any other device, send the text to yourself and paste it there. It is a one-time copy, so do it again after you change something. Nothing is sent to a server.</p></section>
    <section data-g="data"><h3>Phone alerts</h3><p class="small">Alerts come through the free <b>ntfy</b> app: a message when a chain rule, closure, road rating band or black-ice risk changes on Willamette, Santiam, Mt Bachelor road, Government Camp, US 97 south of Bend or Snoqualmie. Subscribe in ntfy to your alert topic, the same name saved as the NTFY_TOPIC secret on GitHub. The topic is not shown here because this page is public.</p></section>
    <section data-g="data"><h3>Your data on this device</h3><div class="sbtns"><button type="button" class="sbtn" data-set="clearchecks"${checks ? '' : ' disabled'}>Clear my rating checks (${checks})</button><button type="button" class="sbtn" data-set="clearcache">Clear saved offline data</button><button type="button" class="sbtn" data-set="reset">Reset all settings</button></div>
      <p class="small muted">Saved places, settings and your rating checks stay in this browser only. To copy them to another device, use <b>My devices</b>.</p></section></div></div>`;
}
function openSettings() {
  let d = $('#settings');
  if (!d) { d = document.createElement('dialog'); d.id = 'settings'; d.className = 'settings'; document.body.append(d); }
  d.innerHTML = settingsHTML();
  drawGroupsUI();
  showSetTab(store.get('rw.settab', 'look'));
  if (!d.open) d.showModal();
}
// ---------- my devices: everything saved here as text, to paste into the app on another device ----------
// Copy and paste rather than a link: on an iPhone or Mac, the app on the Home Screen or in the Dock keeps its own storage,
// which a link opened in Safari can't reach. What comes in is checked piece by piece, since it could be any text.
const DEV_HEAD = 'PASSREPORT1:', DEV_KEYS = ['rw.settings', 'rw.navOrder', 'rw.navGroups', 'rw.navNames', 'rw.navShut', 'rw.cardOrder', 'rw.cardMoved', 'rw.folds', 'rw.route', 'rw.tide', 'rw.m3'], DEV_ALL = [...DEV_KEYS, 'rw.places', 'rw.extra', LOG, CHECKS];
const b64 = (s) => { let o = ''; for (const c of new TextEncoder().encode(s)) o += String.fromCharCode(c); return btoa(o); };
const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
const devPack = () => DEV_HEAD + b64(JSON.stringify(Object.fromEntries(DEV_ALL.map((k) => [k, k === 'rw.places' ? saved : k === 'rw.extra' ? Object.fromEntries(saved.filter((x) => extra[x]).map((x) => [x, extra[x]])) : store.get(k, null)]))));
function devClean(raw) {
  const m = /PASSREPORT1:([A-Za-z0-9+/=\s]+)/.exec(String(raw || '')); if (!m) return null;
  let d; try { d = JSON.parse(unb64(m[1].replace(/\s+/g, ''))); } catch { return null; }
  if (!d || typeof d !== 'object') return null;
  const ID = /^[\w@.,:+-]{1,80}$/, id = (x) => typeof x === 'string' && ID.test(x), arr = (x) => (Array.isArray(x) ? x : []), obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const str = (x, n) => (typeof x === 'string' ? x.replace(/[<>]/g, '').slice(0, n) : ''), num = (x) => (typeof x === 'number' && isFinite(x) ? x : null), when = (x) => num(x) > 1.6e12 && x < Date.now() + 864e5;
  const ids = (x) => arr(x).filter(id), orNull = (x) => (Array.isArray(x) ? (x.length ? x : null) : Object.keys(x).length ? x : null), o = {};
  const st = obj(d['rw.settings']);
  o['rw.settings'] = Object.fromEntries(Object.entries(SET_DEF).map(([k, v]) => [k, k === 'hide' ? ids(st.hide) : typeof st[k] === typeof v && ID.test(String(st[k])) ? st[k] : v]));
  o['rw.navOrder'] = orNull(ids(d['rw.navOrder']).filter((x) => NAV_DEFAULT.includes(x)));
  o['rw.navGroups'] = orNull(arr(d['rw.navGroups']).slice(0, 20).map((g) => ({ name: str(g?.name, 24) || 'Group', ids: ids(g?.ids).filter((x) => NAV_DEFAULT.includes(x)) })));
  o['rw.navNames'] = orNull(Object.fromEntries(Object.entries(obj(d['rw.navNames'])).filter(([k, v]) => NAV_DEFAULT.includes(k) && str(v, 20)).map(([k, v]) => [k, str(v, 20)])));
  o['rw.navShut'] = arr(d['rw.navShut']).map((x) => str(x, 24)).filter(Boolean);
  o['rw.cardOrder'] = orNull(ids(d['rw.cardOrder'])); o['rw.cardMoved'] = orNull(ids(d['rw.cardMoved']));
  o['rw.folds'] = orNull(arr(d['rw.folds']).slice(0, 200).filter((r) => id(r?.id) && id(r.card) && Array.isArray(r.paths)).map((r) => ({ id: r.id, card: r.card, name: str(r.name, 40) || undefined,
    paths: r.paths.slice(0, 50).map((p) => arr(p).filter((x) => typeof x === 'string' && /^[^<>"'&]{1,200}$/.test(x)).slice(0, 30)).filter((p) => p.length) })).filter((r) => r.paths.length));
  const rt = obj(d['rw.route']); o['rw.route'] = id(rt.id) ? { id: rt.id, rev: !!rt.rev } : null;
  o['rw.tide'] = Object.fromEntries(Object.entries(obj(d['rw.tide'])).filter(([k, v]) => id(k) && ID.test(String(v))));
  o['rw.m3'] = Object.fromEntries(Object.entries(obj(d['rw.m3'])).filter(([k, v]) => id(k) && (num(v) != null || typeof v === 'boolean')));
  const ex = obj(d['rw.extra']); o['rw.places'] = []; o['rw.extra'] = {};
  for (const x of ids(d['rw.places']).slice(0, 200)) {
    const mt = MTNS.find((p) => p.id === x), e = obj(ex[x]), la = num(e.lat), lo = num(e.lon);
    if (mt) o['rw.extra'][x] = mt;
    else if (!PRESETS.some((p) => p.id === x)) { if (la == null || lo == null || Math.abs(la) > 90 || Math.abs(lo) > 180) continue;
      o['rw.extra'][x] = { id: x, name: str(e.name, 80) || 'Saved place', sub: str(e.sub, 120), lat: la, lon: lo, elevFt: num(e.elevFt) ?? undefined, admin1: str(e.admin1, 60) || undefined, cc: str(e.cc, 4) || undefined }; }
    o['rw.places'].push(x);
  }
  o[LOG] = arr(d[LOG]).slice(-300).filter((x) => when(x?.t) && id(x.id) && num(x.you) >= 0 && x.you <= 10).map((x) => ({ t: x.t, id: x.id, name: str(x.name, 80), you: Math.round(x.you), app: num(x.app), surf: str(x.surf, 20), note: typeof x.note === 'string' ? x.note.slice(0, 140) : '' }));
  o[CHECKS] = arr(d[CHECKS]).slice(-500).filter((x) => when(x?.t) && id(x.place) && [-1, 0, 1].includes(x.v) && num(x.s) != null).map((x) => ({ t: x.t, place: x.place, name: str(x.name, 80), s: Math.round(x.s), v: x.v, pave: str(x.pave, 200) }));
  return o;
}
function devApply(raw) {
  const o = devClean(raw), say = (t) => { $('#devmsg').textContent = t; };
  if (!o) { say('That isn\'t a copy from this app. On your other device, open Settings, My devices, and tap Copy from this device. Then try again here.'); return; }
  // both logs, oldest first, each entry once
  const both = (k, who, max) => { const m = new Map(); for (const x of [...store.get(k, []), ...o[k]]) m.set(`${x.t}|${x[who]}`, x); return [...m.values()].sort((a, b) => a.t - b.t).slice(-max); };
  const log = both(LOG, 'id', 300), chk = both(CHECKS, 'place', 500), places = [...new Set([...o['rw.places'], ...saved])], n = (x, w) => `${x} ${w}${x === 1 ? '' : 's'}`;
  if (!confirm(`Use the other device's settings and layout here? You will have ${n(places.length, 'saved place')}, ${n(log.length, 'road log entry').replace('entrys', 'entries')} and ${n(chk.length, 'rating check')}. You can undo this.`)) return;
  store.set('rw.before', Object.fromEntries(DEV_ALL.map((k) => [k, store.get(k, null)])));
  for (const k of DEV_KEYS) store.set(k, o[k]);
  store.set('rw.places', places); store.set('rw.extra', { ...extra, ...o['rw.extra'] }); store.set(LOG, log); store.set(CHECKS, chk); store.set('rw.addedBells', true);
  location.reload();
}
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-devs]')) { store.set('rw.settab', 'devices'); openSettings(); return; }
  const a = e.target.closest('[data-dev]')?.dataset.dev; if (!a) return;
  const say = (t) => { $('#devmsg').textContent = t; }, box = $('#devtext');
  const byHand = () => { box.hidden = false; box.focus(); };
  if (a === 'copy') { const t = devPack(); try { await navigator.clipboard.writeText(t); say('Copied. Now open Settings, My devices on your other device and tap Paste onto this device.'); } catch { byHand(); box.value = t; box.select(); say('Copying is blocked here. Select all of the text in the box and copy it.'); } }
  if (a === 'share') { try { await navigator.share({ text: devPack() }); } catch {} } // quiet: the person closed the share sheet
  if (a === 'paste') { if (!box.hidden && box.value.trim()) { devApply(box.value); return; } let t = ''; try { t = await navigator.clipboard.readText(); } catch {} // quiet: the paste box opens instead
    if (devClean(t)) devApply(t); else { byHand(); say('Paste the text into the box, then tap Paste onto this device again.'); } }
  if (a === 'undo' && confirm('Put back what this device had before the last paste?')) { const b = store.get('rw.before', null) || {}; for (const k of DEV_ALL) if (b[k] == null) localStorage.removeItem(k); else store.set(k, b[k]); localStorage.removeItem('rw.before'); location.reload(); }
});
function saveSettings(redraw) {
  store.set('rw.settings', SET); applySettings();
  if (redraw && current && F.allHours) { summarize(current); drawRoute(); }
  else if (redraw) drawRoute();
}
document.addEventListener('change', (e) => {
  if (!e.target.closest('#settings')) return;
  const t = e.target;
  if (t.name in SET) { SET[t.name] = t.name === 'mph' ? +t.value : t.value; saveSettings(t.name === 'vehicle' || t.name === 'mph' || t.name === 'mode'); }
  if (t.dataset.tog) { SET[t.dataset.tog] = t.checked ? t.dataset.on : t.dataset.off; saveSettings(t.dataset.tog === 'black'); }
  if (t.dataset.card) { const h = new Set(SET.hide || []); if (t.checked) h.delete(t.dataset.card); else h.add(t.dataset.card); SET.hide = [...h]; saveSettings(); if (typeof fitWx === 'function') fitWx(); }
  if (t.name === 'clock' && current) show(current);
  if (t.name === 'units') { if (SET.units === 'us') location.reload(); else watchUnits(); }
  if (t.name === 'skiH') { powderCache = null; if (current) loadPowder().catch(oops); }
  if (t.name === 'map' && current) { if (AVY) drawAvyMap(current, AVY).catch(oops); drawRoute(); }
  if (t.name === 'text' || t.name === 'density' || t.name === 'nav') setTimeout(() => { dispatchEvent(new Event('resize')); if (typeof fitWx === 'function') fitWx(); }, 50);
  if (t.id === 'setstart') { SET.start = t.value; saveSettings(); }
  if (t.id === 'setpage') { SET.page = t.value; saveSettings(); }
});
document.addEventListener('click', async (e) => {
  if (e.target.closest('#setopen')) { openSettings(); return; }
  if (!e.target.closest('#settings')) return;
  const dr = $('#settings').getBoundingClientRect(), out = e.target.id === 'settings' && (e.clientX < dr.left || e.clientX > dr.right || e.clientY < dr.top || e.clientY > dr.bottom);
  if (e.target.closest('#setclose') || out) { $('#settings').close(); return; }
  const tb = e.target.closest('[data-stab]'); if (tb) { showSetTab(tb.dataset.stab); return; }
  const a = e.target.closest('[data-set]')?.dataset.set;
  if (a === 'clearchecks' && confirm('Delete all your rating checks on this device?')) { store.set('rw.checks', []); openSettings(); if (current && F.allHours) summarize(current); }
  if (a === 'clearcache') { for (const k of await caches.keys()) if (k.startsWith('data')) await caches.delete(k); e.target.textContent = 'Cleared'; }
  if (a === 'reset' && confirm('Put every setting back to how it started?')) { Object.assign(SET, SET_DEF); saveSettings(true); openSettings(); }
});
$('#refresh').addEventListener('click', () => { for (const k in cache) delete cache[k]; if (current) show(current); });
addEventListener('hashchange', route);
// a new shared rating comes out every half hour or so: look for it every 2 minutes, and when the app comes back on screen,
// so devices left open change together
let rateBusy = false;
async function checkRates() {
  if (rateBusy || document.visibilityState !== 'visible' || !current || !navigator.onLine || $('#refresh').classList.contains('spin')) return;
  rateBusy = true;
  const was = RATES?.at; await loadRates(); rateBusy = false;
  if (RATES?.at && RATES.at !== was) { for (const k of ['or', 'orr', 'wa']) delete cache[k]; chipT = 0; show(current); }
}
setInterval(checkRates, 2 * 60e3);
setInterval(() => { if (document.visibilityState === 'visible' && current) { for (const k of ['or', 'orr', 'wa']) delete cache[k]; show(current); } }, 10 * 60e3);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && current && Date.now() - shownAt > 5 * 60e3) { for (const k in cache) delete cache[k]; show(current); }
  else checkRates();
});

// ======================================================================================
// Forecast by elevation, powder board, next 24 hours, model spread chart, map, backpacking
// ======================================================================================
// Temperatures and winds aloft come from the model's pressure levels (real heights each hour),
// so a valley inversion shows up as warmer air higher up instead of a made-up fixed lapse rate.
const PLV = [925, 850, 800, 750, 700, 650, 600, 550];
const PL_VARS = PLV.flatMap((l) => [`temperature_${l}hPa`, `geopotential_height_${l}hPa`, `wind_speed_${l}hPa`]).join(',');
const OM_UNITS = 'temperature_unit=fahrenheit&precipitation_unit=inch&wind_speed_unit=mph&timeformat=unixtime&timezone=auto';
// Open-Meteo gives heights (pressure-level heights, freezing level) in feet when precipitation_unit=inch,
// in meters otherwise: read the unit it says instead of assuming one
function hFt(d, key, v) { return v == null ? null : d?.hourly_units?.[key] === 'ft' ? Math.round(v) : ft(v); }
// temperature (°F) and wind (mph) at height zFt for hour i
function atHeight(d, i, zFt) {
  const h = d.hourly, g = ft(d.elevation || 0);
  const pts = [];
  if (h.temperature_2m?.[i] != null) pts.push([g, h.temperature_2m[i], h.wind_speed_10m?.[i] ?? null]);
  for (const l of PLV) {
    const z = h[`geopotential_height_${l}hPa`]?.[i], t = h[`temperature_${l}hPa`]?.[i];
    if (z == null || t == null) continue;
    const zf = hFt(d, `geopotential_height_${l}hPa`, z);
    if (zf > g + 150) pts.push([zf, t, h[`wind_speed_${l}hPa`]?.[i] ?? null]); // levels underground are made up by the model
  }
  if (!pts.length) return null;
  pts.sort((a, b) => a[0] - b[0]);
  if (zFt <= pts[0][0]) return { t: pts[0][1] + (pts[0][0] - zFt) * 0.0035, w: pts[0][2] }; // below the model's ground: 3.5°F per 1,000 ft
  for (let k = 1; k < pts.length; k++) if (zFt <= pts[k][0]) {
    const [z0, t0, w0] = pts[k - 1], [z1, t1, w1] = pts[k], f = (zFt - z0) / (z1 - z0);
    return { t: t0 + (t1 - t0) * f, w: w0 != null && w1 != null ? w0 + (w1 - w0) * f : (w1 ?? w0) };
  }
  const top = pts[pts.length - 1];
  return { t: top[1], w: top[2] };
}
// share of precipitation that falls as snow at a temperature: all of it at 33°F or colder, none at 38°F or warmer
// sunrise/sunset come to the second; round to the nearest minute (4:35:42 is 4:36, as NOAA shows it), not down
function roundSun(d) { for (const k of ['sunrise', 'sunset']) if (d?.daily?.[k]) d.daily[k] = d.daily[k].map((v) => (typeof v === 'number' ? Math.round(v / 60) * 60 : v)); return d; }
const snowShare = (tF) => (tF <= 33 ? 1 : tF >= 38 ? 0 : (38 - tF) / 5);
// verified against resort and Forest Service figures (Dec 2026); base is the bottom of the lowest lift.
// A 5th and 6th number put the forecast on the ski area itself when the place is a town or pass down the road
// (Government Camp's forecast cell is 2,000 ft lower and gets about half of Timberline's precipitation).
const SUMMITS = [
  [/meadows/i, 'Mt Hood Meadows', 4523, 7300], [/timberline|government camp|mt hood \//i, 'Timberline', 4000, 8540, 45.3311, -121.7110], [/bachelor/i, 'Mt Bachelor', 5700, 9065],
  [/hoodoo|santiam/i, 'Hoodoo', 4668, 5703], [/willamette/i, 'Willamette Pass Resort', 5120, 6683], [/ashland/i, 'Mt Ashland', 6383, 7533],
  [/anthony lakes/i, 'Anthony Lakes', 7100, 8000], [/alpental/i, 'Alpental', 3140, 5420], [/snoqualmie/i, 'Summit at Snoqualmie (all four areas)', 2610, 5420],
  [/stevens/i, 'Stevens Pass', 4061, 5845], [/crystal mountain/i, 'Crystal Mountain', 4400, 7012], [/mt baker ski|mount baker ski/i, 'Mt Baker', 3500, 5089],
  [/mission ridge/i, 'Mission Ridge', 4570, 6820], [/schweitzer/i, 'Schweitzer', 3960, 6400], [/bogus/i, 'Bogus Basin', 5800, 7582], [/sun valley/i, 'Sun Valley', 5750, 9150],
  [/palisades/i, 'Palisades Tahoe', 6200, 9050], [/heavenly/i, 'Heavenly', 6565, 10040], [/mammoth/i, 'Mammoth', 7953, 11053], [/^alta$/i, 'Alta', 8530, 10550],
  [/snowbird/i, 'Snowbird', 7760, 11000], [/park city/i, 'Park City', 6800, 10026], [/jackson hole/i, 'Jackson Hole', 6311, 10450],
  [/whitefish/i, 'Whitefish', 4464, 6817], [/^vail/i, 'Vail', 8120, 11570], [/breckenridge/i, 'Breckenridge', 9600, 12998], [/wolf creek/i, 'Wolf Creek', 10300, 11904],
  [/whistler/i, 'Whistler (Creekside to Whistler Peak)', 2142, 7160], [/cypress/i, 'Cypress', 2710, 4724], [/seymour/i, 'Mt Seymour', 3068, 4150],
  [/big white/i, 'Big White', 4948, 7608], [/sun peaks/i, 'Sun Peaks', 4117, 6824], [/revelstoke/i, 'Revelstoke', 1680, 7300], [/lake louise/i, 'Lake Louise', 5400, 8650],
  [/sunshine village/i, 'Sunshine Village', 5440, 8954]];
// Open-Meteo's default ("best match") is one model, GFS in the US, and GFS can be the wettest by 2x.
// Snow and rain amounts use the plain average of four models instead, hour by hour.
const MEAN_MODELS = 'gfs_seamless,ecmwf_ifs025,gem_seamless,icon_seamless';
function meanPrecip(d, m) {
  const keys = Object.keys(m?.hourly || {}).filter((k) => k.startsWith('precipitation_'));
  if (!keys.length || !d?.hourly?.time) return;
  const at = new Map(m.hourly.time.map((t, i) => [t, i]));
  d.hourly.precipitation = d.hourly.time.map((t, i) => {
    const j = at.get(t), v = j == null ? [] : keys.map((k) => m.hourly[k][j]).filter((x) => x != null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : d.hourly.precipitation?.[i] ?? 0;
  });
}
// where to take the mountain's forecast: the ski area's own spot if the table gives one
function skiSpot(p) { const r = SUMMITS.find(([re]) => re.test(p.name || '')); return r && r[4] != null ? { lat: r[4], lon: r[5] } : { lat: p.lat, lon: p.lon }; }
function bandsFor(p, elevFt) {
  const r = SUMMITS.find(([re]) => re.test(p.name || ''));
  const e = Math.round(elevFt || p.elevFt || 0);
  if (r) {
    const [, n, base, top] = r, mid = Math.round((base + top) / 200) * 100;
    const b = [{ n: 'Top of the lifts', z: top }, { n: 'Mid-mountain', z: mid }, { n: 'Base (lowest lift)', z: base }];
    if (Math.abs(e - base) > 300) b.push({ n: p.name.split(' / ').pop(), z: e });
    return { resort: n, bands: b.sort((x, y) => y.z - x.z) };
  }
  return { resort: null, bands: [{ n: '3,000 ft higher', z: e + 3000 }, { n: '1,500 ft higher', z: e + 1500 }, { n: 'This spot', z: e }] };
}
// sum one band over hours [a, b): high, low, snow, rain, top wind
function bandStats(d, z, a, b) {
  const o = { hi: -1e9, lo: 1e9, snow: 0, rain: 0, wind: 0 };
  d.hourly.time.forEach((s, i) => {
    const t = s * 1000;
    if (t < a || t >= b) return;
    const v = atHeight(d, i, z);
    if (!v) return;
    o.hi = Math.max(o.hi, v.t); o.lo = Math.min(o.lo, v.t); o.wind = Math.max(o.wind, v.w || 0);
    const q = d.hourly.precipitation?.[i] || 0, sh = snowShare(v.t);
    o.snow += q * sh * snowRatio(v.t); o.rain += q * (1 - sh);
  });
  return o.hi > -1e9 ? o : null;
}
async function loadBands(p, t) {
  try {
    const d = await P.prof;
    if (t !== token || !d?.hourly) throw new Error('no data');
    meanPrecip(d, await P.precip.catch(() => null)); // quiet: keeps the single best model's rain
    const now = Date.now(), H = 3600e3;
    const { resort, bands } = bandsFor(p, F.elev || p.elevFt || ft(d.elevation || 0));
    const nowI = d.hourly.time.findIndex((s) => s * 1000 > now - H);
    const rows = bands.map((b) => ({ ...b, now: atHeight(d, Math.max(0, nowI), b.z), d1: bandStats(d, b.z, hourNow(), hourNow() + 24 * H), d3: bandStats(d, b.z, hourNow(), hourNow() + 72 * H) }));
    F.bands = { resort, rows, p }; drawBands();
  } catch { if (t === token) set('s-bands', fail('the forecast by elevation', 'https://open-meteo.com/')); }
}
// drawn again when everything is in: the temperature measured here can arrive after the model's
function drawBands() {
  if (!F.bands) return;
  const { resort, rows, p } = F.bands;
    const T = (v) => (v == null ? '–' : `${Math.round(v)}°`), here = F.elev || p.elevFt, me = F.obsTemp && !F.obsTemp.model && here ? rows.find((r) => Math.abs(r.z - here) <= 150) : null, gap = me?.now?.t != null ? Math.round(me.now.t) - Math.round(F.obsTemp.v) : 0;
    const sn = (v) => (v < 0.1 ? '0' : `${inch(v)}″`);
    set('s-bands', `<p class="small">${resort ? `${esc(resort)}, from the base to the top of the lifts.` : 'This spot and the slopes above it. Search a ski area by name to get its base and top.'} Temperatures and wind come from the model's air temperatures at each height, hour by hour, so a cold valley under warmer air higher up shows correctly.</p>
      <div class="scroll"><table class="btab"><thead><tr><th>Elevation</th><th>Now</th><th>Next 24 h<br><span class="small muted">low – high</span></th><th>Snow 24 h</th><th>Snow 72 h</th><th>Rain 72 h</th><th>Wind, 24 h<br><span class="small muted">strongest</span></th></tr></thead><tbody>
      ${rows.map((r) => `<tr><th>${esc(r.n)}<br><span class="small muted">${r.z.toLocaleString()} ft</span></th><td><b>${r === me ? `${T(F.obsTemp.v)}</b><br><span class="small muted">measured</span>` : `${T(r.now?.t)}</b>`}</td><td>${r.d1 ? `${T(r.d1.lo)} – ${T(r.d1.hi)}` : '–'}</td>
        <td>${r.d1 ? sn(r.d1.snow) : '–'}</td><td><b>${r.d3 ? sn(r.d3.snow) : '–'}</b></td><td>${r.d3 ? (r.d3.rain >= 0.01 ? `${Math.round(r.d3.rain * 100) / 100}″` : '0') : '–'}</td><td>${r.d1 ? `${Math.round(r.d1.wind)} mph` : '–'}</td></tr>`).join('')}
      </tbody></table></div>
      ${Math.abs(gap) >= 4 ? `<p class="small note">The model has ${T(me.now.t)} at ${me.z.toLocaleString()} ft, but the sensor there reads ${T(F.obsTemp.v)}. ${gap > 0 ? 'Cold air is sitting lower than the model thinks, so the lower rows can be colder and get more snow or ice than shown.' : 'It is warmer than the model thinks, so the lower rows can get more rain and less snow than shown.'}</p>` : ''}
      <p class="small muted">Snow and rain amounts are the average of four models (GFS, ECMWF, GEM, ICON); temperatures and wind by height come from Open-Meteo's best model for the area. Snow uses the same snow-to-water table as the rest of the page: all snow at 33°F or colder, all rain at 38°F or warmer. Upslope snow on the mountain itself can be heavier than the model shows, and wind is the free air at that height (ridges and exposed lifts), not sheltered trees.</p>`);
}

// ---------- powder board: every saved place, ranked by snow coming ----------
let powderCache = null;
async function loadPowder() {
  const list = [...(current && !saved.includes(current.id) ? [current] : []), ...allPlaces()];
  if (!list.length) { set('s-powder', '<p class="muted">Save a few places (the ☆ Save button) and they show up here, ranked by the snow coming.</p>'); return; }
  if (!$('#s-powder .body').textContent.trim()) set('s-powder', '<p class="loading">Loading</p>');
  const at = list.map((p) => { const r = SUMMITS.find(([re]) => re.test(p.name)); return { p, z: r ? (SET.skiH === 'base' ? r[2] : SET.skiH === 'top' ? r[3] : Math.round((r[2] + r[3]) / 200) * 100) : p.elevFt, mid: !!r }; });
  const key = at.map((x) => `${x.p.id}:${x.z}`).join('|');
  try {
    if (!powderCache || powderCache.key !== key || Date.now() - powderCache.t > 30 * 60e3) {
      // built-in places read the shared copies; only the others are asked for, all in one request
      const got = await Promise.all(at.map(async (x) => { const us = omUrls(x.p), d = await omCopy(x.p, 'prof', us.prof, 8); if (d) meanPrecip(d, await omCopy(x.p, 'precip', us.precip, 8)); return d; }));
      const need = at.filter((_, i) => !got[i]), q = (f) => need.map(f).join(',');
      if (need.length) {
        const where = `https://api.open-meteo.com/v1/forecast?latitude=${q((x) => (+skiSpot(x.p).lat).toFixed(4))}&longitude=${q((x) => (+skiSpot(x.p).lon).toFixed(4))}&forecast_days=7&past_days=7&${OM_UNITS}`;
        const r = await getJSON(`${where}&hourly=temperature_2m,wind_speed_10m,precipitation,${PL_VARS}`).catch(async (e) => {
          const old = await Promise.all(need.map((x) => omCopy(x.p, 'prof', omUrls(x.p).prof, 36))); // an older copy beats none
          if (!old.some(Boolean)) { if (!got.some(Boolean)) throw e; }
          return old;
        });
        const m = await getJSON(`${where}&hourly=precipitation&models=${MEAN_MODELS}`).catch(() => null), rr = Array.isArray(r) ? r : [r], mm = Array.isArray(m) ? m : [m]; // quiet: keeps the single best model's rain
        need.forEach((x, k) => { if (rr[k]) meanPrecip(rr[k], mm[k]); got[at.indexOf(x)] = rr[k]; });
      }
      const dd = got;
      powderCache = { key, t: Date.now(), d: dd };
    }
    const now = hourNow(), H = 3600e3;
    const rows = at.map((x, k) => {
      const d = powderCache.d[k], h = d?.hourly;
      if (!h) return null;
      const s = { 24: 0, 48: 0, 168: 0 }, past = { 24: 0, 48: 0, 168: 0 }, days = {}, wat = { n48: 0, p168: 0, p72: 0, sn48: 0, sp168: 0 };
      h.time.forEach((tm, i) => {
        const t = tm * 1000, at = atHeight(d, i, x.z || ft(d.elevation || 0)), q = h.precipitation[i] || 0, sw = at ? q * snowShare(at.t) : 0, v = at ? sw * snowRatio(at.t) : 0; // same method as By elevation
        if (t < now && t >= now - 72 * H) wat.p72 += q;
        if (t < now && t >= now - 168 * H) { wat.p168 += sw; }
        if (t >= now && t < now + 48 * H) wat.n48 += sw;
        if (t < now) { for (const w of [24, 48, 168]) if (t >= now - w * H) past[w] += v; }
        if (t < now) return;
        for (const w of [24, 48, 168]) if (t < now + w * H) s[w] += v;
        const dk = dayKey(t, d.timezone); days[dk] = (days[dk] || 0) + v;
      });
      const next = Object.entries(days).sort().find(([, v]) => v >= 1);
      return { ...x, s, past, wat, next: next ? next[0] : null, elev: x.z || ft(d.elevation || 0) };
    }).filter(Boolean).sort((a, b) => b.s[48] - a.s[48] || b.s[168] - a.s[168]);
    powderRows = rows;
    // inches of snow per inch of its water: light and dry above about 13, heavy and wet below 9
    const kind = (sn, w) => (sn < 1 || w <= 0 ? '' : sn / w >= 13 ? 'light, dry' : sn / w < 9 ? 'heavy, wet' : ''); // only worth a word when it is unusual
    const row = (r) => `<tr><th><a href="#${esc(r.p.id)}">${esc(r.p.name)}</a><br><span class="small muted">${r.mid ? `${{ base: 'base', top: 'top of the lifts', mid: 'mid-mountain' }[SET.skiH] || 'mid-mountain'}, ` : ''}${r.elev.toLocaleString()} ft${kind(r.s[48], r.wat.n48) ? ` · ${kind(r.s[48], r.wat.n48)} snow coming` : ''}</span></th>
        <td class="was">${inch(r.past[168])}″</td><td class="was">${inch(r.past[48])}″</td><td class="was">${inch(r.past[24])}″</td><td class="now">${inch(r.s[24])}″</td><td><b>${inch(r.s[48])}″</b></td><td>${inch(r.s[168])}″</td><td>${r.next ? esc(fmtDay(r.next)) : '<span class="muted">none</span>'}</td></tr>`;
    const head = '<thead><tr class="grp"><th></th><th class="was" colspan="3">Snowfall, past</th><th class="now" colspan="3">Snow coming, next</th><th></th></tr><tr><th>Place</th><th class="was">7 days</th><th class="was">48 h</th><th class="was">24 h</th><th class="now">24 h</th><th>48 h</th><th>7 days</th><th>First day with 1″+</th></tr></thead>';
    const cur = rows.find((r) => r.p.id === current?.id), others = rows.filter((r) => r !== cur), top = others[0];
    set('s-powder', `${cur ? `<p class="pwin">${cur.s[48] >= 1 ? `About <b>${inch(cur.s[48])} in</b> coming in the next 48 hours at ${cur.elev.toLocaleString()} ft, by the models` : cur.s[168] >= 1 ? `Little in the next 48 hours, about <b>${inch(cur.s[168])} in</b> this week at ${cur.elev.toLocaleString()} ft, by the models` : 'No real snow coming this week'}${kind(cur.s[48], cur.wat.n48) ? ` (${kind(cur.s[48], cur.wat.n48)} snow)` : ''}${cur.next ? `; first 1″+ day ${esc(fmtDay(cur.next))}` : ''}.</p>
      <div class="scroll"><table class="ptab">${head}<tbody>${row(cur)}</tbody></table></div>
      ${F.snotel && !F.snotel.far && F.snotel.w72 != null ? `<p class="small"><b>Measured check, last 3 days:</b> the ${esc(F.snotel.name)} sensor (${F.snotel.elev.toLocaleString()} ft) gained ${F.snotel.w72 > 0 ? '+' : ''}${F.snotel.w72} in of water in its snowpack; the models put ${inch(cur.wat.p72)} in of rain and melted snow here. Water is what the sensor measures well. ${F.snotel.d72 != null ? `Its snow depth changed ${F.snotel.d72 > 0 ? '+' : ''}${F.snotel.d72} in (new snow settles, so the depth gains less than what falls).` : 'Its depth sensor is misreading, so that is left out.'}</p>` : ''}` : ''}
      ${others.length ? `<details class="more"><summary>Compare your other places (${others.length})${top && top.s[48] >= 3 ? `: most coming at ${esc(top.p.name)}, about ${inch(top.s[48])} in over 48 h` : ''}</summary>
      <div class="scroll"><table class="ptab">${head}<tbody>${others.map(row).join('')}</tbody></table></div></details>` : ''}
      <p class="small muted">Snowfall, past: what the same models put down over the last 7 days (their own first hours, not a measurement), before it settles. Snow type: inches of snow per inch of water, shown only when unusual: light and dry above about 13, heavy and wet below 9. Next columns: the forecast. The average of four models (GFS, ECMWF, GEM, ICON) at each place's elevation (mid-mountain for ski areas), worked out the same way as By elevation: the air temperature at that height decides snow or rain, then the same snow-to-water table as the rest of the page. For a closer look, open a place and check Snow report. Phone alerts for a big snow at the watched passes and ski areas come through ntfy.</p>`);
  } catch { set('s-powder', fail('the powder board', 'https://open-meteo.com/')); }
}

// ---------- the next 24 hours in four parts, with daylight and refreeze ----------
function drawNext() {
  const hrs = F.hours || [], tz = F.tz;
  if (!hrs.length) { set('s-next', fail('the hourly forecast', 'https://www.weather.gov/')); return; }
  const now = Date.now(), H = 3600e3, lh = localHour(now, tz);
  const names = ['Overnight', 'Morning', 'Afternoon', 'Evening'];
  const start = now - (lh % 6) * H - (now % H);
  const parts = [0, 1, 2, 3].map((k) => {
    const a = start + k * 6 * H, b = a + 6 * H, hs = hrs.filter((h) => h.t >= Math.max(a, now - H) && h.t < b);
    if (!hs.length) return null;
    const blk = Math.floor(((lh + k * 6) % 24) / 6);
    const temps = hs.map(hrTemp).filter((v) => v != null);
    const snow = snowIn(hs), rain = hs.filter((h) => h.type === 'rain' || h.type === 'mix').reduce((s, h) => s + (h.qpf || 0), 0);
    const type = snow >= 0.1 ? (rain >= 0.02 ? 'mix' : 'snow') : rain >= 0.02 ? 'rain' : 'dry';
    const codes = hs.map((h) => h.code).filter((v) => v != null), code = codes.sort((x, y) => codes.filter((c) => c === y).length - codes.filter((c) => c === x).length)[0];
    const night = blk === 0 || blk === 3;
    const ic = icon(type, code, night);
    return { n: k === 0 ? `Rest of ${names[blk].toLowerCase()}` : names[blk], lo: Math.min(...temps), hi: Math.max(...temps), snow, rain, gust: Math.max(0, ...hs.map((h) => h.gust || 0)), ic, word: iconWord[ic] || '' };
  }).filter(Boolean);
  // daylight and the refreeze after dark
  const days = (F.om?.daily?.time || []).map((d, i) => ({ rise: F.om.daily.sunrise[i] * 1000, set: F.om.daily.sunset[i] * 1000 }));
  const clock = (t) => fmtIn(t, tz, { hour: 'numeric', minute: '2-digit' });
  const up = days.find((d) => now >= d.rise && now < d.set), nextDay = days.find((d) => d.rise > now);
  let sun = '', freeze = '';
  const wetRoad = /wet|slush|snow|ice|icy/i.test(`${F.road?.text || ''} ${F.road?.sub || ''}`);
  const dur = (ms) => `${Math.floor(ms / H)} h ${Math.round((ms % H) / 60e3)} min`;
  let a = null, b = null;
  if (up) {
    sun = `Daylight until <b>${clock(up.set)}</b> (${dur(up.set - now)} left), ${dur(up.set - up.rise)} of daylight today.`;
    a = up.set; b = nextDay?.rise || up.set + 15 * H;
  } else if (nextDay) {
    sun = `Dark now. Sunrise <b>${clock(nextDay.rise)}</b>, sunset ${clock(nextDay.set)}: ${dur(nextDay.set - nextDay.rise)} of daylight tomorrow.`;
    a = now; b = nextDay.rise;
  }
  if (a) {
    const night = hrs.filter((h) => h.t >= a - H && h.t < b && h.temp != null).map((h) => ({ ...h, temp: hrTemp(h) }));
    const before = [...(F.past || []), ...hrs].filter((h) => h.t >= a - 6 * H && h.t < a).map((h) => ({ ...h, temp: hrTemp(h) }));
    const wet = wetRoad || before.some((h) => (h.qpf || 0) > 0.01) || night.some((h) => (h.qpf || 0) > 0.01);
    if (night.length) {
      const low = night.reduce((m, h) => (h.temp < m.temp ? h : m), night[0]), first = night.find((h) => h.temp <= 32);
      const already = !up && night[0].temp <= 32;
      if (already) freeze = `Below freezing now, ${low.t > Date.now() ? `${Math.round(low.temp)}°F by ${clock(low.t)}` : `about ${Math.round(low.temp)}°F`}${night.every((h) => h.temp <= 32) ? ', and it stays below freezing until morning' : ''}.${wet ? ' <b>Wet or snowy road is icy.</b>' : ' Any wet patches are frozen.'}`;
      else if (first && night.every((h) => h.temp <= 32) && before.some((h) => h.t >= Date.now() - H) && before.filter((h) => h.t >= Date.now() - H).every((h) => h.temp == null || h.temp <= 32)) freeze = `Below freezing all day and night, ${Math.round(low.temp)}°F by ${clock(low.t)}.${/snow|ice|icy/i.test(`${F.road?.pave || ''} ${F.road?.text || ''}`) ? ' <b>Snow and ice on the road stay frozen.</b>' : wet ? ' <b>Wet road turns icy.</b>' : ' Any wet patches freeze.'}`;
      else if (first) freeze = `${wet ? '<b>Refreeze after dark:</b>' : 'After dark:'} 32°F by ${clock(first.t)}, ${Math.round(low.temp)}°F by ${clock(low.t)}.${wet ? ' Wet road turns icy.' : ' Any wet patches freeze.'}`;
      else freeze = `Stays above freezing tonight (low ${Math.round(low.temp)}°F).`;
    }
  }
  set('s-next', `<div class="next4">${parts.map((x) => `<div><p class="small muted">${esc(x.n)}</p><p class="ni" aria-hidden="true">${x.ic}</p><p><b>${Math.round(x.hi)}°</b>${Math.round(x.lo) !== Math.round(x.hi) ? ` <span class="muted">/ ${Math.round(x.lo)}°</span>` : ''}</p>
    <p class="small">${x.snow >= 0.1 ? `${inch(x.snow)}″ snow` : x.rain >= 0.02 ? `${Math.round(x.rain * 100) / 100}″ rain` : esc(x.word)}</p><p class="small muted">${x.gust >= 15 ? `gusts ${Math.round(x.gust)} mph` : '&nbsp;'}</p></div>`).join('')}</div>
    ${sun ? `<p class="small">${up ? '☀️' : '🌅'} ${sun}</p>` : ''}${freeze ? `<p class="small">🌙 ${freeze}</p>` : ''}`);
}

// ---------- every model's temperature, precipitation and gusts for 10 days ----------
let spreadData = null;
async function loadSpread(p, t) {
  try {
    const d = await P.spread;
    if (t !== token) return;
    const ks = MODELS.map((m) => m.k).filter((k) => d.hourly[`temperature_2m_${k}`]?.some((v) => v != null));
    if (!ks.length) throw new Error('no models');
    const time = d.hourly.time.map((s) => s * 1000), now = Date.now() - 3600e3;
    const stat = (name) => time.map((tm, i) => {
      const v = ks.map((k) => d.hourly[`${name}_${k}`]?.[i]).filter((x) => x != null).sort((a, b) => a - b);
      return v.length ? { lo: v[0], hi: v[v.length - 1], med: v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2, n: v.length } : null;
    });
    const i0 = time.findIndex((tm) => tm >= now);
    const temp = stat('temperature_2m').slice(i0), gust = stat('wind_gusts_10m').slice(i0), tt = time.slice(i0);
    // precipitation per 6 hours, each model summed first
    const p6 = [];
    for (let i = 0; i < tt.length; i += 6) {
      const sums = ks.map((k) => { let s = 0, any = false; for (let j = i; j < Math.min(i + 6, tt.length); j++) { const v = d.hourly[`precipitation_${k}`]?.[i0 + j]; if (v != null) { s += v; any = true; } } return any ? s : null; }).filter((x) => x != null).sort((a, b) => a - b);
      p6.push(sums.length ? { t: tt[i], lo: sums[0], hi: sums[sums.length - 1], med: sums[Math.floor(sums.length / 2)] } : null);
    }
    spreadData = { tt, temp, gust, p6, tz: d.timezone, n: ks.length, names: ks.map((k) => MODELS.find((m) => m.k === k).n) };
    drawSpread();
  } catch { if (t === token) set('s-spread', fail('the model comparison', 'https://open-meteo.com/')); }
}
function drawSpread() {
  const S = spreadData, box = document.querySelector('#s-spread .body');
  if (!S || !box) return;
  const W = Math.max(300, Math.round(box.clientWidth || 600)), L = 38, R = 10, iw = W - L - R;
  const n = S.tt.length, x = (i) => L + (i / Math.max(1, n - 1)) * iw;
  const panel = (y0, h, rows, lo, hi, opt) => {
    const y = (v) => y0 + h - ((v - lo) / (hi - lo || 1)) * h;
    let s = '';
    for (const g of opt.grid) s += `<line x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}" class="sg${opt.ref === g ? ' ref' : ''}"/><text x="${L - 6}" y="${y(g) + 4}" text-anchor="end" class="st">${g}${opt.unit}</text>`;
    if (opt.band) {
      const seg = []; let cur = [];
      rows.forEach((r, i) => { if (r) cur.push([i, r]); else if (cur.length) { seg.push(cur); cur = []; } });
      if (cur.length) seg.push(cur);
      for (const c of seg) {
        s += `<path class="sband" d="M${c.map(([i, r]) => `${x(i).toFixed(1)},${y(r.hi).toFixed(1)}`).join('L')}L${c.reverse().map(([i, r]) => `${x(i).toFixed(1)},${y(r.lo).toFixed(1)}`).join('L')}Z"/>`;
        c.reverse();
        s += `<path class="sline" d="M${c.map(([i, r]) => `${x(i).toFixed(1)},${y(r.med).toFixed(1)}`).join('L')}"/>`;
      }
    }
    return { s, y };
  };
  const tv = S.temp.filter(Boolean), tlo = Math.floor(Math.min(...tv.map((r) => r.lo)) / 10) * 10, thi = Math.ceil(Math.max(...tv.map((r) => r.hi)) / 10) * 10;
  const tg = []; for (let g = tlo; g <= thi; g += thi - tlo > 40 ? 20 : 10) tg.push(g);
  const T = panel(26, 140, S.temp, tlo, thi, { band: true, grid: tg, unit: '°', ref: tg.includes(32) ? 32 : null });
  const pmax = Math.max(0.1, ...S.p6.filter(Boolean).map((r) => r.hi)), pTop = pmax <= 0.25 ? 0.25 : pmax <= 0.5 ? 0.5 : Math.ceil(pmax);
  const Py = (v) => 208 + 64 - (v / pTop) * 64, bw = Math.max(2, iw / S.p6.length - 2);
  let ps = `<line x1="${L}" x2="${W - R}" y1="${Py(0)}" y2="${Py(0)}" class="sg"/><text x="${L - 6}" y="${Py(pTop) + 4}" text-anchor="end" class="st">${pTop}″</text>`;
  S.p6.forEach((r, k) => { if (!r) return; const cx = x(k * 6) + 1; ps += `<rect class="pmax" x="${cx}" y="${Py(r.hi)}" width="${bw}" height="${Py(0) - Py(r.hi)}"/><rect class="pmed" x="${cx}" y="${Py(r.med)}" width="${bw}" height="${Py(0) - Py(r.med)}"/>`; });
  const gv = S.gust.filter(Boolean), ghi = Math.max(20, Math.ceil(Math.max(...gv.map((r) => r.hi)) / 10) * 10);
  const G = panel(312, 60, S.gust, 0, ghi, { band: true, grid: [0, ghi / 2, ghi].map(Math.round), unit: '' });
  let days = '';
  S.tt.forEach((tm, i) => { if (localHour(tm, S.tz) === 0) days += `<line x1="${x(i)}" x2="${x(i)}" y1="22" y2="374" class="sday"/><text x="${x(i) + 4}" y="392" class="st">${esc(fmtIn(tm, S.tz, { weekday: 'short' }))}</text>`; });
  // where the models start to disagree on temperature by more than 10°F
  const split = S.temp.findIndex((r) => r && r.hi - r.lo > 10);
  const sum = split < 0 ? `The ${S.n} models stay within 10°F of each other for all ${Math.round(n / 24)} days.` : split < 24 ? `The models already disagree by more than 10°F in the next day: treat the temperature forecast loosely.` : `The models agree within 10°F until ${esc(fmtIn(S.tt[split], S.tz, { weekday: 'long' }))}, then spread out. After that, use the range, not a single number.`;
  box.innerHTML = `<p class="small">${sum}</p>
    <div class="sread small" aria-live="polite">Point at the chart for the numbers at any hour.</div>
    <svg class="spread" viewBox="0 0 ${W} 400" width="${W}" height="400" role="img" aria-label="Temperature, precipitation and gusts from ${S.n} models over 10 days">
      <text x="${L}" y="13" class="sh">Temperature, °F</text>${T.s}
      <text x="${L}" y="198" class="sh">Rain or melted snow, inches per 6 h</text>${ps}
      <text x="${L}" y="302" class="sh">Wind gusts, mph</text>${G.s}${days}
      <line class="scur" x1="0" x2="0" y1="22" y2="374" visibility="hidden"/>
    </svg>
    <p class="small">Shaded band: lowest to highest model. Line: the middle model. Bars: the bright bar is the middle model, the faint taller bar behind it is the wettest model.</p>
    <p class="small muted">Models: ${esc(S.names.join(', '))}, from Open-Meteo at this spot's elevation. Shorter-range models drop out after about 7 days, so the band can narrow late in the chart only because fewer models are left.</p>`;
  const svg = box.querySelector('svg'), cur = svg.querySelector('.scur'), read = box.querySelector('.sread');
  const move = (ev) => {
    const r = svg.getBoundingClientRect(), px = ((ev.touches?.[0] || ev).clientX - r.left) * (W / r.width);
    const i = Math.max(0, Math.min(n - 1, Math.round(((px - L) / iw) * (n - 1))));
    cur.setAttribute('x1', x(i)); cur.setAttribute('x2', x(i)); cur.setAttribute('visibility', 'visible');
    const tp = S.temp[i], g = S.gust[i], pr = S.p6[Math.floor(i / 6)];
    read.textContent = `${fmtIn(S.tt[i], S.tz, { weekday: 'short', hour: 'numeric' })}: ${tp ? `${Math.round(tp.lo)}–${Math.round(tp.hi)}°F (middle ${Math.round(tp.med)}°F)` : ''}${pr ? ` · rain or melted snow in those 6 h: ${Math.round(pr.med * 100) / 100} in (wettest model ${Math.round(pr.hi * 100) / 100} in)` : ''}${g ? ` · gusts ${Math.round(g.lo)}–${Math.round(g.hi)} mph` : ''}`;
  };
  svg.addEventListener('mousemove', move); svg.addEventListener('touchmove', move, { passive: true }); svg.addEventListener('click', move);
}
let spreadW = 0;
onResize(() => { const w = document.querySelector('#s-spread .body')?.clientWidth || 0; if (spreadData && w && Math.abs(w - spreadW) > 4) { spreadW = w; drawSpread(); } }).observe(document.getElementById('s-spread'));

// the map, powder board and trip page load only when their page is open
let mapFor = null;
function lazyViews() {
  if (!current) return;
  if (view === 'weather' && mapFor !== token) { mapFor = token; drawWxMap(current, token); }
  if (view === 'snow') loadPowder();
  if (view === 'trip') showTrip();
  if (view === 'map3d') draw3d().catch(oops);
  if (view === 'coast') loadCoast().catch(oops);
}
// ---------- 3D map: real terrain with the snow level drawn on it, hour by hour ----------
// Terrain: the open Terrain Tiles set (USGS 3DEP in the US). Peaks were checked against that same terrain: [name, lat, lon, feet]
const PEAKS = [["Diamond Peak",43.5207,-122.1495,8744],["Maiden Peak",43.6272,-121.965,7818],["Fuji Mountain",43.6591,-122.1033,7144],["Odell Butte",43.4707,-121.864,7032],["Mt Thielsen",43.1528,-122.0664,9182],["Mt Bailey",43.1552,-122.2199,8368],["Three Fingered Jack",44.4791,-121.8431,7844],["Mt Washington",44.3321,-121.8385,7795],["Hoodoo Butte",44.4017,-121.8819,5702],["Mt Jefferson",44.6743,-121.7995,10502],["North Sister",44.1661,-121.7725,10090],["Middle Sister",44.1485,-121.784,10052],["South Sister",44.1036,-121.7695,10363],["Broken Top",44.083,-121.6994,9177],["Black Butte",44.3998,-121.6356,6436],["Belknap Crater",44.2856,-121.8414,6876],["Black Crater",44.2659,-121.7485,7257],["Mt Bachelor",43.9794,-121.6886,9068],["Mt Hood",45.3734,-121.6958,11249],["Tom Dick and Harry Mtn",45.2899,-121.7913,5066],["Mt Adams",46.2022,-121.4914,12281],["Mt St Helens",46.1913,-122.1955,8363],["Denny Mountain",47.435,-121.444,5520],["Snoqualmie Mountain",47.4587,-121.4163,6278],["Guye Peak",47.4418,-121.4088,5168],["Granite Mountain",47.4176,-121.4814,5629],["Kendall Peak",47.443,-121.3849,5784],["Kaleetan Peak",47.4624,-121.4781,6259],["Silver Peak",47.3616,-121.4613,5605],["Mt Thomson",47.4723,-121.3607,6554],["Mt Rainier",46.8529,-121.7605,14411],["Mt Baker",48.7757,-121.8203,10781],["Mt Shuksan",48.8312,-121.6028,9131],["Glacier Peak",48.112,-121.1129,10541],["Mt Stuart",47.4752,-120.9024,9415],["Mt McLoughlin",42.4446,-122.316,9495],["Mt Ashland",42.0811,-122.7174,7533],["Mt Scott",42.9229,-122.0163,8929],["Mt Shasta",41.4091,-122.1948,14179]];
// the page itself is in map3d.js, loaded the first time it's opened
let pass3d = null, pass3dJob = null;
async function draw3d() {
  pass3dJob ||= window.Pass3D ? Promise.resolve() : new Promise((ok, no) => { const j = document.createElement('script'); j.src = `map3d.js?v=${(document.querySelector('script[src*="app.js"]')?.src.match(/v=(\d+)/) || [])[1] || ''}`; j.onload = ok; j.onerror = () => { pass3dJob = null; j.remove(); no(new Error('map3d')); }; document.head.append(j); });
  try { await pass3dJob; } catch { document.getElementById('m3stage').innerHTML = '<p class="m3fail">Couldn\'t load the 3D map. It needs a connection the first time.</p>'; return; }
  pass3d ||= window.Pass3D({ place: () => current, F: () => F, on: () => view === 'map3d', omBase: () => omBase(current), SET, store, esc, km, fmtIn, inch, ago, cached, getJSON, hFt, omWet, PEAKS, MODELS, go, saved: allPlaces, find: async (q) => (await findPlaces(q)) || [], saveSet: () => store.set('rw.settings', SET) });
  await pass3d.open();
}
// ---------- map: NWS warnings, and a quick forecast for any point you tap ----------
let wmap = null;
const zoneGeo = {};
const NEAR_STATES = { OR: 'OR,WA,ID,CA,NV', WA: 'WA,OR,ID', ID: 'ID,WA,OR,MT,NV,UT,WY', CA: 'CA,OR,NV,AZ', NV: 'NV,CA,OR,ID,UT,AZ', MT: 'MT,ID,WY', UT: 'UT,ID,NV,AZ,CO,WY', CO: 'CO,UT,WY,NM', WY: 'WY,MT,ID,UT,CO', AZ: 'AZ,CA,NV,UT,NM', NM: 'NM,AZ,CO' };
const WARN_COL = (ev) => (/warning/i.test(ev) ? '#d62828' : /watch/i.test(ev) ? '#f08c00' : /advisory/i.test(ev) ? '#d4a700' : '#6c757d');
const usgsLayer = (n, extra = '') => L.tileLayer(`https://basemap.nationalmap.gov/arcgis/rest/services/${n}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 16, attribution: `Map: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS</a>${extra}` });
// a quick forecast at any point: elevation, now, and snow for 3 days
async function pointForecast(lat, lon) {
  const d = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,weather_code,wind_gusts_10m&hourly=snowfall_water_equivalent,temperature_2m,precipitation&forecast_days=3&${OM_UNITS}`);
  const days = {};
  d.hourly.time.forEach((s, i) => { const k = dayKey(s * 1000, d.timezone); const v = days[k] ||= { snow: 0, rain: 0 }; const tf = d.hourly.temperature_2m[i] ?? 32;
    v.snow += (d.hourly.snowfall_water_equivalent[i] || 0) * snowRatio(tf); v.rain += Math.max(0, (d.hourly.precipitation[i] || 0) - (d.hourly.snowfall_water_equivalent[i] || 0)); });
  return { elev: ft(d.elevation || 0), t: d.current.temperature_2m, code: d.current.weather_code, gust: d.current.wind_gusts_10m, days: Object.entries(days).sort().slice(0, 3) };
}
async function drawWxMap(p, t) {
  const body = document.querySelector('#s-map .body');
  body.innerHTML = `<div id="wxmap" class="wxmap"></div>
    <div class="rlegend small" id="warnkey"><b>Warnings</b><span><i style="background:#d62828"></i>Warning</span><span><i style="background:#f08c00"></i>Watch</span><span><i style="background:#d4a700"></i>Advisory</span><span><i style="background:#6c757d"></i>Other</span><span class="muted" id="warncount"></span></div>
    <div class="rlegend small"><b>Winter impact</b> (layers menu, top right)${Object.values(WSSI_LV).map((v) => `<span><i style="background:${v.c}"></i>${esc(v.w.replace(' impact', '').replace('Winter weather, limited', 'Limited'))}</span>`).join('')}</div>
    <p class="small muted">Tap or click anywhere on the map for that spot's elevation, weather now and snow for 3 days, with a link to its full report.</p>`;
  try {
    await loadLeaflet();
    if (t !== token) return;
    if (wmap) { wmap.remove(); wmap = null; }
    wmap = L.map('wxmap', { scrollWheelZoom: false, dragging: !L.Browser.mobile, maxZoom: 15 }).setView([p.lat, p.lon], 8);
    wmap.attributionControl.setPrefix('');
    const topo = usgsLayer('USGSTopo', ' · Warnings: NWS'), sat = usgsLayer('USGSImageryOnly', ' · Warnings: NWS');
    (SET.map === 'sat' ? sat : topo).addTo(wmap);
    const warn = L.layerGroup().addTo(wmap);
    const w1 = wssiLayer(wmap, 1), w2 = wssiLayer(wmap, 2);
    L.control.layers({ Topo: topo, Satellite: sat }, { 'NWS warnings': warn, 'Winter impact, day 1': w1, 'Winter impact, day 2': w2 }, { position: 'topright' }).addTo(wmap);
    L.circleMarker([p.lat, p.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#1d4ed8', fillOpacity: 1 }).bindTooltip(esc(p.name)).addTo(wmap);
    onResize(() => wmap && wmap.invalidateSize()).observe(document.getElementById('wxmap'));
    wmap.on('click', async (e) => {
      const { lat, lng } = e.latlng, pop = L.popup().setLatLng(e.latlng).setContent('<p class="small">Loading…</p>').openOn(wmap);
      try {
        const f = await pointForecast(lat, lng);
        pop.setContent(`<p class="small"><b>${f.elev.toLocaleString()} ft</b> · ${lat.toFixed(3)}, ${lng.toFixed(3)}<br>Now ${Math.round(f.t)}°F, ${esc(WMO[f.code] || '')}${f.gust ? `, gusts ${Math.round(f.gust)} mph` : ''}<br>Snow: ${f.days.map(([k, v]) => `${esc(fmtDay(k))} ${inch(v.snow)}″`).join(' · ')}${f.days.some(([, v]) => v.rain >= 0.05) ? `<br>Rain: ${f.days.map(([k, v]) => `${esc(fmtDay(k))} ${Math.round(v.rain * 100) / 100}″`).join(' · ')}` : ''}<br><a href="#@${lat.toFixed(4)},${lng.toFixed(4)}">Open the full report for this spot</a></p>`);
      } catch { pop.setContent('<p class="small">The forecast for this spot could not load.</p>'); }
    });
    // warnings: NWS alerts for this state and its neighbors; most winter alerts cover forecast zones, so fetch their outlines
    const pt = await P.point;
    const st = pt?.properties?.relativeLocation?.properties?.state;
    if (!st) { $('#warncount').textContent = P.pointDown ? 'Warnings could not load.' : 'US only'; return; }
    const area = NEAR_STATES[st] || st;
    const d = await getJSON(`https://api.weather.gov/alerts/active?area=${area}&status=actual`);
    if (t !== token) return;
    const feats = d.features.filter((f) => !/test/i.test(f.properties.event));
    const cnt = (re) => feats.filter((f) => re.test(f.properties.event)).length;
    $('#warncount').textContent = feats.length ? `${cnt(/warning/i)} warnings, ${cnt(/watch/i)} watches, ${cnt(/advisory/i)} advisories in ${area.replace(/,/g, ', ')}` : `None active in ${area.replace(/,/g, ', ')}`;
    let lostZ = 0;
    const zones = [...new Set(feats.filter((f) => !f.geometry).flatMap((f) => f.properties.affectedZones || []))].filter((z) => !(z in zoneGeo)).slice(0, 150);
    for (let i = 0; i < zones.length; i += 8) await Promise.all(zones.slice(i, i + 8).map((z) => getJSON(z).then((r) => { zoneGeo[z] = r.geometry; }).catch(() => { lostZ++; })));
    if (t !== token) return;
    const rank = (ev) => (/warning/i.test(ev) ? 3 : /watch/i.test(ev) ? 2 : /advisory/i.test(ev) ? 1 : 0);
    feats.sort((a, b) => rank(a.properties.event) - rank(b.properties.event));
    let n = 0;
    for (const f of feats) {
      const g = f.geometry ? [f.geometry] : (f.properties.affectedZones || []).map((z) => zoneGeo[z]).filter(Boolean);
      if (!g.length) continue;
      n++;
      const c = WARN_COL(f.properties.event), ends = f.properties.ends || f.properties.expires;
      for (const geom of g) L.geoJSON(geom, { style: { color: c, weight: 1, fillColor: c, fillOpacity: 0.22 } })
        .bindTooltip(`<b>${esc(f.properties.event)}</b><br>${esc((f.properties.areaDesc || '').slice(0, 120))}${ends ? `<br>Until ${esc(fmtTime(ends))}` : ''}`, { sticky: true }).addTo(warn);
    }
    if (!n && feats.length || lostZ) $('#warncount').textContent += ` (${lostZ || 'the'} outline${lostZ === 1 ? '' : 's'} could not load, so the map leaves some out)`;
  } catch { const b = document.getElementById('warncount'); if (b) b.textContent = 'Warnings could not load.'; }
}

// ---------- NWS Winter Storm Severity Index (WPC): expected impact on travel and daily life, days 1-3 ----------
const WSSI = 'https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/wpc_wssi/MapServer';
const WSSI_LV = {
  'WINTER WEATHER AREA': { n: 0, w: 'Winter weather, limited impact', c: '#d2dfe7', say: 'Winter weather expected, but impacts should be limited. Stay alert.' },
  MINOR: { n: 1, w: 'Minor impact', c: '#faf5a3', say: 'A few problems: use caution while driving.' },
  MODERATE: { n: 2, w: 'Moderate impact', c: '#f7962f', say: 'Hazardous driving; disruptions and some closures possible.' },
  MAJOR: { n: 3, w: 'Major impact', c: '#e61f26', say: 'Dangerous or impossible driving; avoid travel if you can.' },
  EXTREME: { n: 4, w: 'Extreme impact', c: '#7853a1', say: 'Extremely dangerous or impossible driving; travel is not advised.' },
};
const inLower48 = (p) => p.lat > 24.5 && p.lat < 49.4 && p.lon > -125 && p.lon < -66.9;
async function loadWssi(p, t) {
  F.wssi = null;
  if (!inLower48(p)) { drawWssi(); return; }
  try {
    const q = (L) => again(() => getJSON(`${WSSI}/${L}/query?geometry=${p.lon.toFixed(4)},${p.lat.toFixed(4)}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=impact,start_time,end_time,issue_time&returnGeometry=false&f=json`));
    const r = await Promise.all([1, 2, 3].map(q));
    if (t !== token) return;
    // times come as "00Z 2026/12/24"
    const zt = (x) => { const m = /(\d+)Z (\d{4})\/(\d\d)\/(\d\d)/.exec(x || ''); return m ? Date.UTC(+m[2], +m[3] - 1, +m[4], +m[1]) : null; };
    F.wssi = r.map((d, i) => {
      if (d.error) throw new Error(d.error.message);
      const fs = (d.features || []).map((f) => f.attributes).filter((a) => WSSI_LV[a.impact]);
      const top = fs.sort((a, b) => WSSI_LV[b.impact].n - WSSI_LV[a.impact].n)[0];
      return { day: i + 1, lv: top ? WSSI_LV[top.impact] : null, a: top ? zt(top.start_time) : null, b: top ? zt(top.end_time) : null, issued: top ? zt(top.issue_time) : null };
    });
    srcNote('NWS Winter Storm Severity Index (WPC)', Date.now());
  } catch { F.wssi = 'fail'; }
  drawWssi();
}
function drawWssi() {
  const el = document.getElementById('wssi');
  if (!el) return;
  const w = F.wssi;
  if (!current || !inLower48(current)) { el.innerHTML = ''; return; }
  if (w === 'fail') { el.innerHTML = '<h3 class="avysub">NWS winter impact outlook</h3><p class="small muted">Not available right now.</p>'; return; }
  if (!w) { el.innerHTML = ''; return; }
  const tz = F.tz || 'America/Los_Angeles';
  const any = w.some((d) => d.lv);
  const ref = w.find((d) => d.a);
  if (ref) w.forEach((d) => { if (!d.a) { d.a = ref.a + (d.day - ref.day) * 864e5; d.b = d.a + 864e5; } });
  const when = (d) => (d.a ? `${fmtIn(d.a, tz, { weekday: 'short', hour: 'numeric' })} – ${fmtIn(d.b, tz, { weekday: 'short', hour: 'numeric' })}` : `Day ${d.day}`);
  el.innerHTML = `<h3 class="avysub">NWS winter impact outlook</h3>
    ${any ? `<ul class="why">${w.map((d) => `<li><b>${esc(when(d))}:</b> ${d.lv ? `<span class="wssi" style="--wc:${d.lv.c}"></span>${esc(d.lv.w)}. ${esc(d.lv.say)}` : 'No winter impacts expected.'}</li>`).join('')}</ul>`
      : '<p class="small">No winter impacts expected here in the next 3 days.</p>'}
    <details class="notes"><summary>What this means</summary><p class="small muted">From the National Weather Service's Winter Storm Severity Index, which turns the official forecast into expected impacts. It is not a warning, and it is scaled to what is normal for each area: on a pass that gets snow all winter, a storm can rate "minor" and still mean chains. It does not change the 0–10 rating above.</p></details>`;
}
// map layer: the WSSI image for the map's current view
function wssiLayer(map, L1) {
  const lay = L.imageOverlay('data:image/gif;base64,R0lGODlhAQABAAAAACw=', map.getBounds(), { opacity: 0.55, attribution: 'Winter impact: NWS WPC' });
  const upd = () => { if (!map.hasLayer(lay)) return; const b = map.getBounds(), sz = map.getSize();
    lay.setUrl(`${WSSI}/export?bbox=${b.getWest().toFixed(4)},${b.getSouth().toFixed(4)},${b.getEast().toFixed(4)},${b.getNorth().toFixed(4)}&bboxSR=4326&imageSR=3857&size=${sz.x},${sz.y}&layers=show:${L1}&transparent=true&format=png32&f=image`); lay.setBounds(b); };
  map.on('moveend', upd); lay.on('add', () => setTimeout(upd, 0));
  return lay;
}

// ---------- backpacking: nights at camp, days on the trail ----------
const TRIP = { lat: null, lon: null, name: '', camp: null, high: null, start: 0, nights: 2, moved: false };
let tmap = null, tmark = null, tripData = null, tfire = null;
function tripFromPlace(p) { Object.assign(TRIP, { lat: p.lat, lon: p.lon, name: p.name, camp: null, high: null, moved: false }); }
async function showTrip() {
  if (!current) return;
  if (TRIP.lat == null) tripFromPlace(current);
  const out = $('#tripout');
  out.innerHTML = '<p class="loading">Loading</p>';
  try {
    await loadLeaflet();
    if (!tmap) {
      tmap = L.map('tripmap', { scrollWheelZoom: false, dragging: !L.Browser.mobile, maxZoom: 16 }).setView([TRIP.lat, TRIP.lon], 11);
      tmap.attributionControl.setPrefix('');
      const topo = usgsLayer('USGSTopo'), sat = usgsLayer('USGSImageryOnly');
      (SET.map === 'sat' ? sat : topo).addTo(tmap);
      L.control.layers({ Topo: topo, Satellite: sat }, {}, { position: 'topright' }).addTo(tmap);
      tmap.on('click', (e) => { Object.assign(TRIP, { lat: e.latlng.lat, lon: e.latlng.lng, name: `${e.latlng.lat.toFixed(3)}, ${e.latlng.lng.toFixed(3)}`, camp: null, moved: true }); $('#tripform [name=camp]').value = ''; showTrip(); });
      onResize(() => tmap && tmap.invalidateSize()).observe(document.getElementById('tripmap'));
    }
    if (tmark) tmark.remove();
    tmark = L.marker([TRIP.lat, TRIP.lon], { title: 'Camp' }).addTo(tmap);
    if (!tmap.getBounds().contains([TRIP.lat, TRIP.lon])) tmap.setView([TRIP.lat, TRIP.lon], tmap.getZoom());
    const key = `${TRIP.lat.toFixed(3)},${TRIP.lon.toFixed(3)}`;
    if (!tripData || tripData.key !== key || Date.now() - tripData.t > 30 * 60e3) {
      const home = !TRIP.moved && TRIP.lat === current.lat && TRIP.lon === current.lon, d = home ? await omGet(current, 'trip') : await getJSON(tripUrl(TRIP));
      const [aq, fire] = await Promise.all([
        getJSON(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${TRIP.lat.toFixed(3)}&longitude=${TRIP.lon.toFixed(3)}&hourly=us_aqi,pm2_5&forecast_days=5&timeformat=unixtime&timezone=auto`).catch(() => null), // quiet: the trip says the smoke forecast couldn't be checked
        getJSON(`https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query?geometry=${(TRIP.lon - 0.6).toFixed(3)},${(TRIP.lat - 0.45).toFixed(3)},${(TRIP.lon + 0.6).toFixed(3)},${(TRIP.lat + 0.45).toFixed(3)}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=poly_IncidentName,poly_GISAcres,attr_PercentContained,poly_DateCurrent&returnGeometry=true&outSR=4326&geometryPrecision=4&f=json`).catch(() => null), // quiet: the trip says wildfires couldn't be checked
      ]);
      tripData = { key, t: Date.now() - (aq && fire ? 0 : 27 * 60e3), d, aq, fire }; // a part that failed is asked for again in 3 minutes
    }
    if (tfire) tfire.remove();
    tfire = L.layerGroup().addTo(tmap);
    for (const f of tripData.fire?.features || []) L.polygon((f.geometry?.rings || []).map((r) => r.map(([x, y]) => [y, x])), { color: '#d62828', weight: 1.5, fillOpacity: 0.25 })
      .bindTooltip(`<b>${esc(f.attributes.poly_IncidentName || 'Fire')}</b> fire${f.attributes.poly_GISAcres ? `, ${Math.round(f.attributes.poly_GISAcres).toLocaleString()} acres` : ''}`, { sticky: true }).addTo(tfire);
    renderTrip();
  } catch { out.innerHTML = fail('the backpacking forecast', 'https://open-meteo.com/'); }
}
function renderTrip() {
  const d = tripData?.d;
  if (!d) return;
  const f = $('#tripform'), tz = d.timezone, H = 3600e3, dem = ft(d.elevation || 0);
  const camp = TRIP.camp ?? dem;
  if (!f.camp.value) f.camp.placeholder = `${dem.toLocaleString()} (the ground here)`;
  const dayT = d.daily.time.map((s) => s * 1000);
  const sel = f.start, keep = TRIP.start;
  sel.innerHTML = dayT.slice(0, 14).map((t, i) => `<option value="${i}">${i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : ''}${i < 2 ? ', ' : ''}${esc(fmtIn(t, tz, { weekday: 'short', month: 'short', day: 'numeric' }))}</option>`).join('');
  sel.value = String(Math.min(keep, 13));
  const nights = Math.min(TRIP.nights, 15 - TRIP.start - 1);
  $('#tripwhere').innerHTML = `Camp: <b>${esc(TRIP.name)}</b> · ground ${dem.toLocaleString()} ft${TRIP.moved ? ' · <button type="button" class="linkbtn" id="triphere">back to the place I\'m viewing</button>' : ''}`;
  const h = d.hourly, idx = h.time.map((s, i) => [s * 1000, i]);
  const campAt = (i) => { const shift = camp === dem ? 0 : (atHeight(d, i, camp)?.t ?? h.temperature_2m[i]) - (atHeight(d, i, dem)?.t ?? h.temperature_2m[i]); return h.temperature_2m[i] + shift; };
  const span = (a, b, fn) => idx.filter(([t]) => t >= a && t < b).map(([t, i]) => fn(i, t));
  const thunder = (ii) => (ii.some((i) => h.weather_code[i] >= 95) ? 'Thunderstorms forecast' : ii.some((i) => (h.cape[i] || 0) >= 1000 && (h.precipitation[i] || 0) > 0.01) ? 'Thunderstorms possible' : ii.some((i) => (h.cape[i] || 0) >= 500 && (h.precipitation[i] || 0) > 0) ? 'Slight thunder chance' : '');
  const rows = [];
  for (let k = 0; k <= nights; k++) {
    const di = TRIP.start + k, d0 = dayT[di];
    if (d0 == null) break;
    const day = span(d0 + 8 * H, d0 + 18 * H, (i) => i), night = k < nights ? span(d0 + 18 * H, d0 + 32 * H, (i) => i) : [];
    const sum = (ii) => ii.reduce((o, i) => { const tc = campAt(i), q = h.precipitation[i] || 0, sh = snowShare(tc); o.snow += q * sh * snowRatio(tc); o.rain += q * (1 - sh); o.gust = Math.max(o.gust, h.wind_gusts_10m[i] || 0); o.hi = Math.max(o.hi, tc); o.lo = Math.min(o.lo, tc); o.fl = Math.min(o.fl, h.freezing_level_height[i] != null ? ft(h.freezing_level_height[i]) : 1e9); o.cloud += (h.cloud_cover[i] || 0) / ii.length; o.wind += (h.wind_speed_10m[i] || 0) / ii.length; return o; }, { snow: 0, rain: 0, gust: 0, hi: -1e9, lo: 1e9, fl: 1e9, cloud: 0, wind: 0 });
    const D = day.length ? sum(day) : null, N = night.length ? sum(night) : null;
    let top = null;
    if (TRIP.high && day.length) { const v = day.map((i) => atHeight(d, i, TRIP.high)).filter(Boolean); top = { hi: Math.max(...v.map((x) => x.t)), lo: Math.min(...v.map((x) => x.t)), wind: Math.max(...v.map((x) => x.w || 0)) }; }
    rows.push({ k, di, d0, D, N, top, th: thunder(day), rise: Math.round(d.daily.sunrise[di] / 60) * 60e3, set: Math.round(d.daily.sunset[di] / 60) * 60e3 });
  }
  const wx = (o) => (o.snow >= 0.3 ? `${inch(o.snow)}″ snow${o.rain >= 0.05 ? `, ${Math.round(o.rain * 100) / 100}″ rain` : ''}` : o.rain >= 0.05 ? `${Math.round(o.rain * 100) / 100}″ rain` : o.rain + o.snow / 10 >= 0.01 ? 'a few showers' : 'dry');
  const clock = (t) => fmtIn(t, tz, { hour: 'numeric', minute: '2-digit' });
  // the verdict
  const ns = rows.filter((r) => r.N), flags = [];
  if (ns.length) {
    const cold = ns.reduce((m, r) => (r.N.lo < m.N.lo ? r : m), ns[0]), low = Math.round(cold.N.lo);
    flags.push(`<b>Coldest night: about ${low}°F</b> at camp (${camp.toLocaleString()} ft), ${esc(fmtIn(cold.d0, tz, { weekday: 'long' }))} night. Rule of thumb: a sleeping bag rated about 10°F lower, near ${Math.floor((low - 10) / 5) * 5}°F, plus a warm pad${low <= 32 ? ' (R-value 4 or more on frozen ground)' : ''}.`);
    const ngt = !TRIP.moved && Math.abs(camp - (F.elev || 1e9)) <= 300 ? (F.allHours || []).filter((x) => x.grid && x.temp != null && x.t >= cold.d0 + 18 * H && x.t < cold.d0 + 32 * H).map((x) => x.temp) : [], nl = ngt.length >= 12 ? Math.round(Math.min(...ngt)) : null;
    if (nl != null && Math.abs(nl - low) >= 4) flags.push(`National Weather Service forecasters say about <b>${nl}°F</b> for that same night, ${nl > low ? 'milder than the model used here. Packing for the colder number is the safe choice' : 'colder than the model used here. Pack for the colder number'}.`);
    if (ns.some((r) => r.N.cloud < 30 && r.N.wind < 6)) flags.push('Clear, calm nights in the forecast: camps in meadows, valley bottoms or beside lakes can be 5 to 10°F colder than this as cold air drains downhill. A bench or a spot in the trees stays warmer.');
    if (ns.some((r) => r.N.fl < camp)) flags.push('The freezing level drops below camp at night: water bottles and filters freeze (sleep with the filter), and morning trails are frozen.');
  }
  const wet = rows.reduce((s, r) => s + (r.D ? r.D.rain + r.D.snow / 10 : 0) + (r.N ? r.N.rain + r.N.snow / 10 : 0), 0);
  const snowT = rows.reduce((s, r) => s + (r.D?.snow || 0) + (r.N?.snow || 0), 0);
  if (snowT >= 1) flags.push(`<b>Snow at camp: about ${inch(snowT)} in</b> over the trip. Plan for snow travel and check the avalanche forecast for any steep slopes on the route.`);
  else if (wet >= 0.25) flags.push(`<b>Wet trip: about ${Math.round(wet * 100) / 100} in of rain</b> over the trip. Rain gear and a dry bag for the sleeping bag.`);
  else if (wet < 0.03) flags.push('Dry: no meaningful rain or snow in the forecast.');
  const th = rows.filter((r) => r.th);
  if (th.length) flags.push(`<b>${esc(th[0].th)}</b> ${th.map((r) => esc(fmtIn(r.d0, tz, { weekday: 'short' }))).join(', ')}. Be off ridges and summits by early afternoon, and camp away from lone tall trees.`);
  const gusty = rows.filter((r) => (r.D?.gust || 0) >= 35 || (r.N?.gust || 0) >= 35 || (r.top?.wind || 0) >= 40);
  if (gusty.length) flags.push(`Windy: gusts of 35 mph or more ${gusty.map((r) => esc(fmtIn(r.d0, tz, { weekday: 'short' }))).join(', ')}. Pick a sheltered camp and stake out the tent fully.`);
  const far = TRIP.start + nights;
  // smoke: Open-Meteo air quality (CAMS models), about 4-5 days ahead
  const aq = tripData.aq?.hourly, t0 = rows[0]?.d0, t1 = rows.length ? rows[rows.length - 1].d0 + 24 * H : 0;
  if (aq?.time && t0 != null) {
    const ii = aq.time.map((s, i) => [s * 1000, i]).filter(([t, i]) => t >= t0 && t < t1 && aq.us_aqi[i] != null);
    if (ii.length) {
      const [mt, mi] = ii.reduce((m, x) => (aq.us_aqi[x[1]] > aq.us_aqi[m[1]] ? x : m)), v = Math.round(aq.us_aqi[mi]);
      const covers = ii[ii.length - 1][0] < t1 - 24 * H ? ` (the air forecast only reaches ${esc(fmtIn(ii[ii.length - 1][0], tz, { weekday: 'long' }))})` : '';
      if (v >= 151) flags.push(`<b>Smoke: unhealthy air (AQI about ${v})</b> by ${esc(fmtIn(mt, tz, { weekday: 'short', hour: 'numeric' }))}${covers}. Hard exercise is a bad idea; consider another area or date. Smoke forecasts are rough.`);
      else if (v >= 101) flags.push(`<b>Smoke: unhealthy for sensitive groups (AQI about ${v})</b> by ${esc(fmtIn(mt, tz, { weekday: 'short', hour: 'numeric' }))}${covers}. Asthma or heart trouble: take it seriously. Smoke forecasts are rough.`);
      else if (v >= 51) flags.push(`Air: moderate at worst (AQI about ${v})${covers}. Usually fine; very sensitive people may notice haze.`);
    }
  }
  if (!tripData.aq) flags.push('Couldn\'t check the smoke forecast just now.');
  if (!tripData.fire) flags.push('Couldn\'t check for active wildfires just now: see <a href="https://inciweb.wildfire.gov/" target="_blank" rel="noopener">InciWeb</a> before you go.');
  // wildfires: current interagency perimeters within about 30 miles
  const fires = (tripData.fire?.features || []).map((f) => {
    let dmin = 1e9;
    for (const r of f.geometry?.rings || []) for (const [x, y] of r) dmin = Math.min(dmin, km(TRIP.lat, TRIP.lon, y, x));
    const inside = (f.geometry?.rings || []).some((r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > TRIP.lat) !== (yj > TRIP.lat) && TRIP.lon < (xj - xi) * (TRIP.lat - yi) / (yj - yi) + xi) c = !c; } return c; });
    return { a: f.attributes, mi: inside ? 0 : dmin * 0.621 };
  }).filter((f) => f.mi <= 30).sort((a, b) => a.mi - b.mi);
  if (fires.length) { const f = fires[0], a = f.a;
    flags.push(`<b>${f.mi === 0 ? 'Camp is inside an active fire area' : `Active fire about ${Math.max(1, Math.round(f.mi))} mi from camp`}: ${esc(a.poly_IncidentName || 'unnamed')}</b>${a.poly_GISAcres ? `, ${Math.round(a.poly_GISAcres).toLocaleString()} acres` : ''}${a.attr_PercentContained != null ? `, ${Math.round(a.attr_PercentContained)}% contained` : ''}${fires.length > 1 ? ` (${fires.length} fires within 30 mi)` : ''}. Check the land manager for closures before you go; fire areas and the roads to them are often closed.`); }
  if (far >= 7) flags.push(`This trip reaches day ${far + 1} of the forecast. Past about day 7, take the numbers as a rough trend and check again before you go.`);
  const us = TRIP.lat > 24 && TRIP.lat < 49.4 && TRIP.lon < -66 && TRIP.lon > -125;
  $('#tripout').innerHTML = `<ul class="flags tripflags">${flags.map((x) => `<li>${x}</li>`).join('')}</ul>
    <div class="scroll"><table class="ttab"><thead><tr><th>Date</th><th>Day at camp<br><span class="small muted">8 AM – 6 PM</span></th>${TRIP.high ? `<th>High point<br><span class="small muted">${TRIP.high.toLocaleString()} ft</span></th>` : ''}<th>Night at camp<br><span class="small muted">6 PM – 8 AM</span></th><th>Daylight</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><th>${esc(fmtIn(r.d0, tz, { weekday: 'short', month: 'short', day: 'numeric' }))}${r.k === 0 ? '<br><span class="small muted">hike in</span>' : r.k === nights ? '<br><span class="small muted">hike out</span>' : ''}</th>
      <td>${r.D ? `<b>${Math.round(r.D.hi)}°</b> · ${esc(wx(r.D))}${r.D.gust >= 20 ? ` · gusts ${Math.round(r.D.gust)} mph` : ''}${r.th ? `<br><span class="warnt">${esc(r.th)}</span>` : ''}` : '–'}</td>
      ${TRIP.high ? `<td>${r.top ? `${Math.round(r.top.lo)}–${Math.round(r.top.hi)}° · wind to ${Math.round(r.top.wind)} mph` : '–'}</td>` : ''}
      <td>${r.N ? `<b>${Math.round(r.N.lo)}°</b> · ${esc(wx(r.N))}${r.N.gust >= 20 ? ` · gusts ${Math.round(r.N.gust)} mph` : ''}` : r.k === nights ? '<span class="muted">home</span>' : '–'}</td>
      <td class="small">${clock(r.rise)} – ${clock(r.set)}<br><span class="muted">${Math.floor((r.set - r.rise) / H)} h ${Math.round(((r.set - r.rise) % H) / 60e3)} min</span></td></tr>`).join('')}
    </tbody></table></div>
    <p class="small muted">Open-Meteo's best model for the area, at the camp spot. Night temperatures are the model's ground temperature, shifted by the air temperature difference when your camp is higher or lower than the ground here; the high point uses the air temperature at that height. Thunderstorm risk comes from the models' storm codes and instability (CAPE). Smoke from Open-Meteo's air-quality forecast (about 4–5 days ahead); fires from the current interagency fire perimeters (red on the map), which can lag a fast-moving fire by a day.${us ? ` For the forecasters' wording, see the <a href="https://forecast.weather.gov/MapClick.php?lat=${TRIP.lat.toFixed(4)}&lon=${TRIP.lon.toFixed(4)}" target="_blank" rel="noopener">NWS forecast for this exact spot</a>.` : ''}</p>`;
}
document.addEventListener('change', (e) => {
  const f = e.target.closest('#tripform');
  if (!f) return;
  const v = (n) => (f[n].value === '' ? null : +f[n].value);
  TRIP.start = +f.start.value; TRIP.nights = +f.nights.value;
  TRIP.camp = v('camp') != null && v('camp') >= 0 && v('camp') < 20000 ? v('camp') : null;
  TRIP.high = v('high') != null && v('high') > 0 && v('high') < 20000 ? v('high') : null;
  renderTrip();
});
document.addEventListener('click', (e) => { if (e.target.id === 'triphere' && current) { tripFromPlace(current); const f = $('#tripform'); f.camp.value = ''; f.high.value = ''; showTrip(); } });

const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
if (ios && !navigator.standalone) $('#install').hidden = false;

// ---------- Coast: tides, wind and where it comes from, barometer, humidity, the past week ----------
const NOAA = 'https://api.tidesandcurrents.noaa.gov';
// NOAA gauges that measure the water level live, for how far the sea is running above or below the tide table
const GAUGES = [['9447130', 'Seattle', 47.6026, -122.3393], ['9444900', 'Port Townsend', 48.1112, -122.7597], ['9446484', 'Tacoma', 47.2671, -122.4131],
  ['9449880', 'Friday Harbor', 48.5453, -123.0125], ['9449424', 'Cherry Point', 48.8633, -122.7583], ['9444090', 'Port Angeles', 48.125, -123.44],
  ['9443090', 'Neah Bay', 48.3703, -124.6017], ['9440910', 'Toke Point', 46.7075, -123.9669], ['9439040', 'Astoria', 46.2073, -123.7683],
  ['9435380', 'South Beach (Newport)', 44.6254, -124.0449], ['9432780', 'Charleston', 43.345, -124.322], ['9431647', 'Port Orford', 42.7389, -124.4983],
  ['9419750', 'Crescent City', 41.7456, -124.1844], ['9418767', 'North Spit (Humboldt Bay)', 40.7669, -124.2172], ['9414290', 'San Francisco', 37.8063, -122.4659]];
const tideUrl = (q) => `${NOAA}/api/prod/datagetter?${q}&units=english&time_zone=gmt&format=json&application=pass-report`;
const gmtStr = (ms) => new Date(ms).toISOString().slice(0, 16).replace(/-/g, '').replace('T', '%20');
const gmtParse = (s) => Date.parse(`${s.replace(' ', 'T')}:00Z`);
const tideFt = (v, sign) => `<span class="nounits">${sign && v > 0 ? '+' : ''}${SET.units === 'metric' ? `${fmtN(v * 0.3048, Math.abs(v) < 1.6 ? 2 : 1)} m` : `${fmtN(v, 1)} ft`}</span>`;
const pres = (hpa) => `<span class="nounits">${SET.units === 'metric' ? `${Math.round(hpa)} hPa` : `${(hpa / 33.8639).toFixed(2)} inHg <span class="muted small">(${Math.round(hpa)} hPa)</span>`}</span>`;
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
// how the wind meets a beach that faces `face` degrees (the direction you look out to sea)
const windSide = (from, face) => {
  if (from == null || face == null) return null;
  const d = angDiff(from, face);
  return d <= 45 ? ['ws-on', 'Onshore', 'blowing straight onto the beach, so waves build toward you'] : d <= 80 ? ['ws-part', 'Partly onshore', 'angled onto the beach']
    : d <= 110 ? ['ws-along', 'Alongshore', 'blowing along the beach'] : ['ws-off', 'Offshore', 'blowing off the land, so the water near shore stays calmer'];
};
let tideStations = null, powderRows = null;
// charts you can drag along: the line follows your finger and the reading shows below
const SCRUB = new Map();
const scrubG = (x, y, top, bot) => `<g class="scrub"><line class="sline" x1="${x}" x2="${x}" y1="${top}" y2="${bot}"/><line class="shit" x1="${x}" x2="${x}" y1="${top}" y2="${bot}"/>
  <circle class="shandle" cx="${x}" cy="${top + 2}" r="7"/><circle class="sdot" cx="${x}" cy="${y ?? -99}" r="5"/></g>`;
function scrubTo(id, t, keep) {
  const c = SCRUB.get(id), svg = document.getElementById(id); if (!c || !svg) return;
  t = Math.max(c.t0, Math.min(c.t1, t));
  const v = c.val(t), x = c.pl + (t - c.t0) / (c.t1 - c.t0) * (c.W - c.pl - c.pr);
  svg.querySelectorAll('.scrub line').forEach((l) => { l.setAttribute('x1', x); l.setAttribute('x2', x); });
  svg.querySelector('.shandle')?.setAttribute('cx', x);
  const d = svg.querySelector('.sdot'); if (d) { d.setAttribute('cx', x); d.setAttribute('cy', v ? c.y(v.v) : -99); }
  const out = document.getElementById(`${id}-out`);
  const isNow = Math.abs(t - Date.now()) < 10 * 60e3;
  if (out) out.innerHTML = `${v ? v.html : '<span class="muted">No reading at that time.</span>'} ${isNow ? '<span class="small muted">· now. Drag the line to read any time.</span>' : '<button type="button" class="linkbtn" data-scrubnow="' + id + '">Back to now</button>'}`;
}
function initScrub(id) { scrubTo(id, Date.now()); }
(() => {
  let drag = null;
  const at = (e, svg) => { const c = SCRUB.get(svg.id), r = svg.getBoundingClientRect(), vx = (e.clientX - r.left) / r.width * c.W; return c.t0 + (vx - c.pl) / (c.W - c.pl - c.pr) * (c.t1 - c.t0); };
  document.addEventListener('pointerdown', (e) => { const svg = e.target.closest?.('.scrubsvg'); if (!svg || !SCRUB.has(svg.id)) return; drag = svg; svg.setPointerCapture?.(e.pointerId); scrubTo(svg.id, at(e, svg)); });
  document.addEventListener('pointermove', (e) => { if (drag) scrubTo(drag.id, at(e, drag)); });
  const end = () => { drag = null; };
  document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end);
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-scrubnow]'); if (b) scrubTo(b.dataset.scrubnow, Date.now()); });
  document.addEventListener('keydown', (e) => { const svg = e.target.closest?.('.scrubsvg'); if (!svg || !/Arrow(Left|Right)/.test(e.key)) return; const c = SCRUB.get(svg.id); c.cur = (c.cur ?? Date.now()) + (e.key === 'ArrowRight' ? 1 : -1) * 3600e3; scrubTo(svg.id, c.cur); e.preventDefault(); });
})();
const tideList = () => (tideStations ||= getJSON('data/tide-stations.json').then((d) => d.stations).catch(() => { tideStations = null; return []; }));
async function coastSpot(p) {
  const near = (await tideList()).map(([id, name, lat, lon]) => ({ id, name, lat, lon, d: km(p.lat, p.lon, lat, lon) })).filter((s) => s.d < 25).sort((a, b) => a.d - b.d).slice(0, 4);
  const pick = store.get('rw.tide', {})[p.id] || p.coast?.tide;
  return { st: near.find((s) => s.id === pick) || near[0] || null, near };
}
const tideData = (id) => cached(`tide${id}`, 60 * 60e3, async () => {
  const from = Date.now() - 30 * 3600e3;
  const [hl, dm] = await Promise.all([
    getJSON(tideUrl(`product=predictions&station=${id}&begin_date=${gmtStr(from).slice(0, 8)}&range=${24 * 9}&datum=MLLW&interval=hilo`)),
    getJSON(`${NOAA}/mdapi/prod/webapi/stations/${id}/datums.json?units=english`).catch(() => null)]); // quiet: no king tide tags without an average high, and the card leaves that line out
  if (!hl?.predictions?.length) throw new Error('no tides');
  const dv = (n) => dm?.datums?.find((x) => x.name === n)?.value;
  // harmonic stations also give the whole curve every 6 minutes; the others only highs and lows
  const cv = await getJSON(tideUrl(`product=predictions&station=${id}&begin_date=${gmtStr(from).slice(0, 8)}&range=96&datum=MLLW&interval=6`)).catch(() => null); // quiet: the curve is then drawn between the highs and lows
  return { curve: cv?.predictions?.length ? cv.predictions.map((x) => [gmtParse(x.t), +x.v]) : null, ex: hl.predictions.map((x) => ({ t: gmtParse(x.t), v: +x.v, hi: x.type === 'H' })),
    mhhw: dv('MHHW') != null && dv('MLLW') != null ? dv('MHHW') - dv('MLLW') : null, mllw0: 0 };
});
// how far the sea is running above (+) or below the tide table right now, at the nearest live gauge
const surgeAt = (id) => cached(`surge${id}`, 15 * 60e3, async () => {
  const now = Date.now(), q = `station=${id}&begin_date=${gmtStr(now - 3 * 3600e3)}&end_date=${gmtStr(now)}&datum=MLLW`;
  const [ob, pr] = await Promise.all([getJSON(tideUrl(`product=water_level&${q}`)), getJSON(tideUrl(`product=predictions&${q}&interval=6`))]);
  const p = new Map((pr.predictions || []).map((x) => [x.t, +x.v]));
  const pairs = (ob.data || []).filter((x) => x.v !== '' && p.has(x.t)).map((x) => ({ t: gmtParse(x.t), r: +x.v - p.get(x.t) }));
  const last = pairs.at(-1);
  if (!last || now - last.t > 2 * 3600e3) return null;
  const hr = pairs.filter((x) => x.t > last.t - 3600e3);
  return { r: hr.reduce((a, x) => a + x.r, 0) / hr.length, t: last.t };
});
// recent high tides at the live gauge: what the table said and what the water actually did
const gaugeHighs = (id) => cached(`gh${id}`, 15 * 60e3, async () => {
  const now = Date.now(), from = now - 60 * 3600e3;
  const [pr, ob] = await Promise.all([getJSON(tideUrl(`product=predictions&station=${id}&begin_date=${gmtStr(from)}&end_date=${gmtStr(now + 40 * 3600e3)}&datum=MLLW&interval=hilo`)),
    getJSON(tideUrl(`product=water_level&station=${id}&begin_date=${gmtStr(from)}&end_date=${gmtStr(now)}&datum=MLLW`))]);
  const obs = (ob.data || []).filter((x) => x.v !== '').map((x) => [gmtParse(x.t), +x.v]);
  const lastObs = obs.at(-1)?.[0] || 0;
  const hs = (pr.predictions || []).filter((x) => x.type === 'H').map((x) => ({ t: gmtParse(x.t), pred: +x.v }));
  const past = hs.filter((h) => h.t + 90 * 60e3 <= lastObs).map((h) => {
    const w = obs.filter(([t]) => Math.abs(t - h.t) <= 90 * 60e3);
    if (w.length < 20) return null; // too many gaps to trust the peak
    const m = w.reduce((a, b) => (b[1] > a[1] ? b : a));
    return { ...h, obs: m[1], obsT: m[0], diff: m[1] - h.pred };
  }).filter(Boolean);
  return { past, next: hs.filter((h) => h.t > now) };
});
function surgeHtml(gh, sg, surgeNow, gauge, ex, now, when) {
  if (!gauge) return '';
  const g = gauge[1], recent = (gh?.past || []).slice(-3);
  const avg = recent.length ? recent.reduce((a, h) => a + h.diff, 0) / recent.length : null;
  const off = avg ?? surgeNow; // a typical miss over the last few highs is steadier than the last hour alone
  // keep our own estimate for the gauge's next highs, to check the method once the water comes in
  if (gh && avg != null) {
    const log = store.get('rw.surgeLog', {});
    for (const h of gh.next) if (h.t - now > 2 * 3600e3 && h.t - now < 30 * 3600e3 && !log[`${gauge[0]}:${h.t}`]) log[`${gauge[0]}:${h.t}`] = { pred: h.pred, est: h.pred + avg, made: now };
    for (const k of Object.keys(log)) if (now - +k.split(':')[1] > 10 * 864e5) delete log[k];
    store.set('rw.surgeLog', log);
  }
  const log = store.get('rw.surgeLog', {});
  const checked = (gh?.past || []).map((h) => ({ h, e: log[`${gauge[0]}:${h.t}`] })).filter((x) => x.e).slice(-3);
  const soon = ex.filter((e) => e.hi && e.t > now && e.t < now + 36 * 3600e3).slice(0, 3);
  const big = off != null && Math.abs(off) >= 0.25;
  const fmtD = (d) => `${d > 0 ? '+' : d < 0 ? '−' : ''}${tideFt(Math.abs(d))}`;
  return `<div class="surge${off != null && off >= 0.5 ? ' warnline' : ''}">
    ${recent.length ? `<p><b>${big ? `The last ${recent.length} high tides at ${esc(g)} came in ${off > 0 ? 'above' : 'below'} the table` : `The last ${recent.length} high tides at ${esc(g)} matched the table`}</b>${big ? `, by ${fmtD(off)} on average` : ` within ${tideFt(0.25)}`}${big && off > 0 ? ': low pressure and wind are piling water up' : ''}.
      ${surgeNow != null ? `<span class="small muted">Right now it is running ${fmtD(surgeNow)}.</span>` : ''}</p>`
    : surgeNow != null ? `<p><b>The sea is running ${fmtD(surgeNow)} ${surgeNow > 0 ? 'above' : 'below'} the tide table</b> at ${esc(g)} right now.</p>` : ''}
    ${soon.length && off != null ? `<table class="ptab ctab stab"><thead><tr><th>High tide here</th><th>Table</th><th>Likely</th></tr></thead><tbody>${soon.map((e) => `<tr><th>${esc(when(e.t))}</th><td>${tideFt(e.v)}</td><td><b>${big ? tideFt(e.v + off) : tideFt(e.v)}</b></td></tr>`).join('')}</tbody></table>
      <p class="small muted">"Likely" adds ${esc(g)}'s recent difference to this station's table. No gauge measures the water here, so this is an estimate: surge is usually close across Puget Sound, a strong onshore wind can add a few inches at the beach, and waves run up higher than the still-water level.</p>` : ''}
    ${recent.length ? `<details class="more"><summary>Predicted vs measured at ${esc(g)}${checked.length ? ', and how the estimates did' : ''}</summary>
      <table class="ptab ctab stab"><thead><tr><th>High tide at ${esc(g)}</th><th>Table</th><th>Measured</th><th>Difference</th>${checked.length ? '<th>We estimated</th>' : ''}</tr></thead><tbody>
      ${(gh.past || []).slice(-6).reverse().map((h) => { const e = log[`${gauge[0]}:${h.t}`]; return `<tr><th>${esc(when(h.obsT))}</th><td>${tideFt(h.pred)}</td><td>${tideFt(h.obs)}</td><td><b>${fmtD(h.diff)}</b></td>${checked.length ? `<td>${e ? `${tideFt(e.est)} <span class="small muted">(off ${tideFt(Math.abs(e.est - h.obs))})</span>` : '–'}</td>` : ''}</tr>`; }).join('')}</tbody></table>
      <p class="small muted">NOAA's live ${esc(g)} gauge (6-minute readings); "measured" is the highest reading within 90 minutes of the predicted high. ${checked.length ? '"We estimated" is what this page predicted for that high, at least 2 hours ahead, using the same method.' : 'From the next high on, this also shows how close the estimate came, once the water is measured.'}</p></details>` : ''}
  </div>`;
}
// smooth curve between NOAA's highs and lows (half a cosine wave, the usual way to fill in between them)
const tideAt = (td, t) => {
  const c = td.curve;
  if (c && t >= c[0][0] && t <= c.at(-1)[0]) { const k = Math.min(c.length - 1, Math.max(1, Math.ceil((t - c[0][0]) / 360e3))); const [ta, va] = c[k - 1], [tb, vb] = c[k]; return tb === ta ? va : va + (vb - va) * (t - ta) / (tb - ta); }
  const ex = td.ex;
  const i = ex.findIndex((e) => e.t > t);
  if (i <= 0) return null;
  const a = ex[i - 1], b = ex[i], f = (t - a.t) / (b.t - a.t);
  return a.v + (b.v - a.v) * (1 - Math.cos(Math.PI * f)) / 2;
};
function tideSvg(td, mhhw, tz, t0, t1) {
  const ex = td.ex;
  const W = innerWidth < 700 ? 420 : 720, Hh = 170, pl = 34, pr = 8, pt = 12, pb = 24;
  const vals = ex.filter((e) => e.t > t0 - 9 * 3600e3 && e.t < t1 + 9 * 3600e3).map((e) => e.v);
  const lo = Math.floor(Math.min(...vals, 0)), hi = Math.ceil(Math.max(...vals, mhhw || 0) + 0.5);
  const x = (t) => pl + (t - t0) / (t1 - t0) * (W - pl - pr), y = (v) => pt + (hi - v) / (hi - lo) * (Hh - pt - pb);
  let d = '';
  for (let t = t0; t <= t1; t += 12 * 60e3) { const v = tideAt(td, t); if (v != null) d += `${d ? 'L' : 'M'}${x(t).toFixed(1)},${y(v).toFixed(1)}`; }
  const grid = [];
  const step = hi - lo > 12 ? 4 : 2;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) grid.push(`<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" class="tg"/><text x="${pl - 4}" y="${y(v) + 4}" text-anchor="end" class="tl">${SET.units === 'metric' ? fmtN(v * 0.3048, 1) : v}</text>`);
  const ticks = [];
  for (let t = Math.ceil(t0 / 3600e3) * 3600e3; t <= t1; t += 3600e3) {
    const h = localHour(t, tz);
    if (h % 6) continue;
    ticks.push(`<line x1="${x(t)}" x2="${x(t)}" y1="${pt}" y2="${Hh - pb}" class="${h ? 'tg' : 'tm'}"/><text x="${x(t)}" y="${Hh - 8}" text-anchor="middle" class="tl">${esc(h ? fmtIn(t, tz, { hour: 'numeric' }) : fmtIn(t, tz, { weekday: 'short' }))}</text>`);
  }
  const marks = ex.filter((e) => e.t >= t0 && e.t <= t1).map((e) => `<circle cx="${x(e.t)}" cy="${y(e.v)}" r="3.5" class="${e.hi ? 'th' : 'tlo'}"/>`).join('');
  const now = Date.now(), nv = tideAt(td, now), sid = 'tidechart';
  SCRUB.set(sid, { W, pl, pr, t0, t1, y, val: (t) => { const v = tideAt(td, t); if (v == null) return null; const up = tideAt(td, t + 360e3) > v;
    return { v, html: `<b>${esc(fmtIn(t, tz, { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</b>: ${tideFt(v)}, ${up ? 'rising' : 'falling'}` }; } });
  return `<svg id="${sid}" class="tidesvg scrubsvg nounits" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Tide curve for the next two days. Drag to read the height at any time.">${grid.join('')}${ticks.join('')}
    ${mhhw ? `<line x1="${pl}" x2="${W - pr}" y1="${y(mhhw)}" y2="${y(mhhw)}" class="tmh"/><text x="${pl + 4}" y="${y(mhhw) - 4}" class="tl">average high</text>` : ''}
    <path d="${d}L${x(t1)},${Hh - pb}L${pl},${Hh - pb}Z" class="tfill"/><path d="${d}" class="tline"/>${marks}
    ${scrubG(x(now), nv != null ? y(nv) : null, pt, Hh - pb)}</svg>
    <p class="scrubout" id="${sid}-out"></p>
    <p class="small muted">Height in ${SET.units === 'metric' ? 'metres' : 'feet'} above the average lowest tide (MLLW, NOAA's zero for tide tables). ${td.curve ? "The line is NOAA's own prediction every 6 minutes; dots mark the highs and lows." : "Dots are NOAA's high and low times; the line between them is drawn smoothly."}</p>`;
}
function windArrow(from, size = 22) { // points the way the wind is blowing toward
  return from == null ? '' : `<svg class="warr" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${from}deg)"><path d="M12 3v16M6 13l6 7 6-7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
// ----- the wind card: a map with arrows that drift the way the air is moving, and a time slider -----
let cwMap = null, cwShow = null;
document.addEventListener('click', (e) => { const c = e.target.closest('#s-cwind [data-cwh]'); if (c && cwShow) { cwShow(+c.dataset.cwh); $('#cwmap')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } });
const toward = (from) => (from == null ? null : (from + 180) % 360);
const markNear = (p, deg, from) => { const m = (p.coast?.marks || []).map(([b, to, fr]) => [angDiff(b, deg), from ? fr : to]).sort((x, y) => x[0] - y[0])[0]; return m && m[0] <= 30 ? m[1] : null; };
function drawWindCard(p, hrs, face, tz) {
  const r = (v) => Math.round(v);
  const list = hrs.slice(0, 48).filter((h) => h.dir != null);
  if (!list.length) { set('s-cwind', '<p class="muted">No wind forecast right now.</p>'); return; }
  const day = list.slice(0, 24), peak = day.reduce((a, h) => ((h.gust ?? h.wind ?? 0) > (a.gust ?? a.wind ?? 0) ? h : a), day[0]);
  const cols = list.filter((h, i) => i % 3 === 0).slice(0, 16);
  const m = F.marine;
  set('s-cwind', `<div id="cwread" class="cwread" aria-live="polite"></div>
    <div class="cwmapbox"><div id="cwmap" class="cwmap"></div><div id="cwflow" class="cwflow" aria-hidden="true"></div>
      <div class="cwkey"><span class="cwk-a">➜</span> arrows drift the way the air is moving</div></div>
    <label class="cwslide"><span>Time</span><input type="range" id="cwtime" min="0" max="${list.length - 1}" value="0" step="1"><b id="cwtl"></b></label>
    <p class="small">Strongest in the next 24 hours: <b>gusts ${r(peak.gust ?? peak.wind ?? 0)} mph</b>, blowing toward the ${esc(compass(toward(peak.dir)))} (from the ${esc(compass(peak.dir))}) around ${esc(fmtIn(peak.t, tz, { weekday: 'short', hour: 'numeric' }))}. <button type="button" class="linkbtn" data-cwh="${list.indexOf(peak)}">Show it on the map</button></p>
    <div class="scroll"><table class="wtab"><thead><tr><th></th>${cols.map((h) => `<th><button type="button" class="cwcol" data-cwh="${list.indexOf(h)}">${esc(fmtIn(h.t, tz, localHour(h.t, tz) === 0 || h === cols[0] ? { weekday: 'short', hour: 'numeric' } : { hour: 'numeric' }))}</button></th>`).join('')}</tr></thead><tbody>
      <tr><th>Blowing toward</th>${cols.map((h) => `<td class="${windSide(h.dir, face)?.[0] || ''}" data-cwh="${list.indexOf(h)}">${windArrow(h.dir)}<br>${esc(compass(toward(h.dir)))}</td>`).join('')}</tr>
      <tr><th>Coming from</th>${cols.map((h) => `<td class="muted">${esc(compass(h.dir))}</td>`).join('')}</tr>
      <tr><th>mph</th>${cols.map((h) => `<td>${h.wind != null ? r(h.wind) : '–'}</td>`).join('')}</tr>
      <tr><th>Gusts</th>${cols.map((h) => `<td><b>${h.gust != null ? r(h.gust) : '–'}</b></td>`).join('')}</tr></tbody></table></div>
    <p class="small muted">Tap a time to see it on the map.${face != null ? ' Green cells: onshore, blowing toward the beach.' : ''} Forecast from ${esc(F.hoursSrc || 'the NWS')}. Weather reports name the direction wind comes <i>from</i>: a "south wind" blows toward the north.</p>
    ${m?.periods?.length ? `<h3>On the water: ${esc(m.name)}</h3>${m.alerts.length ? `<p>${m.alerts.map((a) => `<span class="tag ${/warning/i.test(a.properties.event) ? 'closed' : ''}">${esc(a.properties.event)}</span>`).join(' ')}</p>` : ''}
      <div class="nounits">${m.periods.slice(0, 3).map((x) => `<p><b>${esc(x.name)}:</b> ${esc(x.detailedForecast)}</p>`).join('')}</div>
      <p class="small muted">NWS marine forecast${m.updated ? `, issued ${esc(fmtTime(m.updated))}` : ''}. Wind in knots (1 kt = 1.15 mph), named by where it comes from; waves are out in open water, not at the beach.</p>` : ''}`);
  const show = (i) => {
    const h = list[i]; if (!h) return;
    const to = toward(h.dir), side = windSide(h.dir, face), fromM = markNear(p, h.dir, true), toM = markNear(p, to);
    $('#cwtime').value = i;
    $('#cwtl').textContent = i === 0 ? 'Now' : fmtIn(h.t, tz, { weekday: 'short', hour: 'numeric' });
    $('#cwread').innerHTML = `<p class="cwbig"><span class="cwarr">${windArrow(h.dir, 34)}</span><span><b>Blowing toward the ${esc(compass(to))}</b>${toM ? ` <span class="muted">(${esc(toM)})</span>` : ''}<br>
      <span class="cwsub">${h.wind != null ? `${r(h.wind)} mph` : ''}${h.gust ? `, gusts ${r(h.gust)} mph` : ''} · coming from the ${esc(compass(h.dir))}${fromM ? ` (${esc(fromM)})` : ''}</span></span></p>
      ${side ? `<p><span class="wside ${side[0]}">${side[1]}</span> ${esc(side[2])}.</p>` : ''}`;
    document.querySelectorAll('#s-cwind [data-cwh]').forEach((el) => el.classList.toggle('sel', +el.dataset.cwh === i));
    flow(h);
  };
  const flow = (h) => { // a field of arrows over the map, all pointing downwind, faster and bolder when it blows harder
    const box = $('#cwflow'); if (!box) return;
    const spd = h.wind ?? 0, g = h.gust ?? spd, rot = toward(h.dir);
    const n = innerWidth < 700 ? 5 : 7, rows = 4, still = SET.motion === 'less' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dur = Math.max(1.2, 6 - spd / 6).toFixed(2), op = Math.min(0.95, 0.45 + spd / 40).toFixed(2), sz = Math.round(22 + Math.min(spd, 40) / 2);
    const col = g >= 40 ? '#b3261e' : g >= 25 ? '#c2410c' : '#0b5cad';
    let html = '';
    for (let y = 0; y < rows; y++) for (let x = 0; x < n; x++) {
      const left = ((x + 0.5 + (y % 2 ? 0.35 : -0.15)) / n) * 100, top = ((y + 0.5) / rows) * 100;
      html += `<span class="cwa${still ? ' still' : ''}" style="left:${left}%;top:${top}%;--r:${rot}deg;--d:${dur}s;--o:${op};--s:${sz}px;--c:${col};animation-delay:-${((x * 7 + y * 3) % 10) / 10 * dur}s"><svg viewBox="0 0 24 24"><path d="M12 21V4M5 10l7-7 7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
    }
    box.innerHTML = html;
  };
  $('#cwtime').addEventListener('input', (e) => show(+e.target.value));
  cwShow = show;
  show(0);
  loadLeaflet().then(() => {
    const box = $('#cwmap'); if (!box) return;
    if (cwMap) { cwMap.remove(); cwMap = null; }
    cwMap = L.map(box, { scrollWheelZoom: false, dragging: !L.Browser.mobile, zoomControl: false, attributionControl: true, maxZoom: 14 }).setView([p.lat, p.lon], 11);
    cwMap.attributionControl.setPrefix('');
    L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16,
      attribution: 'Map: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS</a>' }).addTo(cwMap);
    L.circleMarker([p.lat, p.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#d62828', fillOpacity: 1 }).addTo(cwMap)
      .bindTooltip(esc(p.name), { permanent: true, direction: 'right', offset: [8, 0], className: 'cwtip' });
  }).catch(() => { $('#cwmap')?.classList.add('nomap'); });
}
function windDial(from, face) {
  const c = 60, r = 46, pt = (deg, rr) => [c + rr * Math.sin(deg * Math.PI / 180), c - rr * Math.cos(deg * Math.PI / 180)];
  let sector = '';
  if (face != null) { // the beach's open-water side: wind from here is onshore
    const [a1, b1] = pt(face - 45, r), [a2, b2] = pt(face + 45, r);
    sector = `<path d="M${c},${c}L${a1},${b1}A${r},${r} 0 0 1 ${a2},${b2}Z" class="wsea"/>`;
  }
  const [sx, sy] = pt(from, r - 4), [ex2, ey2] = pt(from + 180, 16);
  return `<svg class="wdial" viewBox="0 0 120 120" role="img" aria-label="Wind from the ${esc(compass(from))}">${sector}<circle cx="${c}" cy="${c}" r="${r}" class="wring"/>
    ${[['N', 0], ['E', 90], ['S', 180], ['W', 270]].map(([n, d]) => { const [a, b] = pt(d, r + 9); return `<text x="${a}" y="${b + 4}" text-anchor="middle" class="tl">${n}</text>`; }).join('')}
    ${from != null ? `<line x1="${sx}" y1="${sy}" x2="${ex2}" y2="${ey2}" class="wshaft"/><path d="M${ex2},${ey2}l0,0" class="wshaft"/>
    <circle cx="${sx}" cy="${sy}" r="5" class="wsrc"/><polygon points="${(() => { const [hx, hy] = pt(from + 180, 24), [l1, l2] = pt(from + 180 - 25, 10), [r1, r2] = pt(from + 180 + 25, 10); return `${hx},${hy} ${l1},${l2} ${r1},${r2}`; })()}" class="whead"/>` : ''}</svg>`;
}
async function loadCoast() {
  const p = current, t = token;
  if (!p) return;
  if (F.coastFor === t) { drawCoastWx(); return; }
  F.coastFor = t;
  const { st, near } = await coastSpot(p);
  if (t !== token) return;
  const isCoast = !!st && (p.coast || near[0].d < 12);
  document.body.classList.toggle('nocoast', !isCoast);
  if (!isCoast) {
    const bb = PRESETS.find((x) => x.id === 'bellsbeach');
    // the Coast page is mostly for Bells Beach: open it there, and go back to this place on the other pages
    if (bb && p.id !== 'bellsbeach') { coastFrom = { id: p.id, name: p.name }; go(bb); return; }
    set('s-tide', `<p>${esc(p.name)} is not on the coast, so there is no tide table here. This page is for a shoreline place: tides, wind off the water, the barometer and the past week.</p>
      ${bb ? `<p><a class="btn" href="#bellsbeach">Open Bells Beach, Whidbey Island</a></p>` : ''}<p class="small muted">Any saved place within about 7 miles of a NOAA tide station gets this page.</p>`);
    return;
  }
  F.coast = { st, near };
  const tz = (await P.point)?.properties?.timeZone || F.tz || 'America/Los_Angeles';
  F.coastTz = tz;
  set('s-tide', '<p class="loading">Reading NOAA tide tables</p>');
  // NOAA's tide service can be slow: the wind, barometer, rain and past week don't wait for it
  drawCoastWx(); loadCoastPast(p, t);
  const gauge = p.coast?.gauge ? GAUGES.find((g) => g[0] === p.coast.gauge) : GAUGES.slice().sort((a, b) => km(p.lat, p.lon, a[2], a[3]) - km(p.lat, p.lon, b[2], b[3]))[0];
  const gaugeNear = gauge && km(p.lat, p.lon, gauge[2], gauge[3]) < 120;
  let shoreLost = false; // coastal or marine alerts that couldn't be read
  const [td, sg, gh, alerts, marine] = await Promise.all([tideData(st.id).catch(() => null), gaugeNear ? surgeAt(gauge[0]).catch(() => null) : null, gaugeNear ? gaugeHighs(gauge[0]).catch(() => null) : null, // quiet: each is named on the card when it is missing
    twice(() => getJSON(`https://api.weather.gov/alerts/active?point=${p.lat.toFixed(4)},${p.lon.toFixed(4)}`)).catch(() => null), marineZone(p).catch(() => 'down')]).then((r) => { shoreLost = r[3] == null || r[4] === 'down' || !!r[4]?.noAlerts; if (r[4] === 'down') r[4] = null; return r; }); // quiet: shoreLost says so at the top of the card
  if (t !== token) return;
  F.marine = marine;
  if (marine?.updated) { srcNote(`NWS marine forecast, ${marine.name}`, Date.parse(marine.updated)); drawSources(); }
  const shoreAlerts = [...(alerts?.features || []), ...(marine?.alerts || [])].map((f) => f.properties)
    .filter((a, i, all) => /coastal|flood|surf|beach|tsunami|wind|gale|storm|small craft|hazardous seas|freezing spray/i.test(a.event) && all.findIndex((b) => b.event === a.event) === i);
  F.shoreAlerts = shoreAlerts;
  if (!td) { set('s-tide', fail('NOAA tide predictions', `https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=${st.id}`)); drawCoastWx(); return; }
  F.coastTide = td;
  srcNote(`NOAA tide predictions, ${st.name}`, Date.now());
  const now = Date.now(), ex = td.ex, nv = tideAt(td, now), nx = ex.find((e) => e.t > now), mh = td.mhhw;
  const king = (v) => (mh == null ? '' : v >= mh + 1 ? '<span class="tag closed">King tide</span>' : v >= mh + 0.4 ? '<span class="tag">Above a normal high</span>' : '');
  const when = (ms) => fmtIn(ms, tz, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const inH = (ms) => { const m = Math.round((ms - now) / 60e3); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
  const nextHi = ex.find((e) => e.t > now && e.hi), nextLo = ex.find((e) => e.t > now && !e.hi);
  const surgeNow = sg && Math.abs(sg.r) >= 0.25 ? sg.r : null;
  const days = [];
  for (const e of ex.filter((e) => e.t > now - 12 * 3600e3)) { const k = dayKey(e.t, tz); let d = days.find((x) => x.k === k); if (!d) days.push(d = { k, t: e.t, ex: [] }); d.ex.push(e); }
  const big = ex.filter((e) => e.t > now && e.t < now + 7 * 864e5 && e.hi && mh != null && e.v >= mh + 1);
  set('s-tide', `${shoreLost ? failHtml('NWS coastal and marine alerts', 'https://www.weather.gov/alerts') : ''}${coastFrom && p.id === 'bellsbeach' ? `<p class="small muted coastfrom">Showing Bells Beach, since ${esc(coastFrom.name)} isn't on the water. The other pages go back to ${esc(coastFrom.name)}. To use another shoreline place here, search for it or pick it from your places.</p>` : ''}${shoreAlerts.length ? `<div class="shalerts">${shoreAlerts.map((a) => `<p><span class="tag ${/warning/i.test(a.event) ? 'closed' : ''}">${esc(a.event)}</span>${a.ends || a.expires ? ` until ${esc(fmtTime(a.ends || a.expires))}` : ''}${alertWhat(a.description, a.event) ? `<br><span class="small">${esc(alertWhat(a.description, a.event))}</span>` : ''}</p>`).join('')}</div>` : ''}
    <div class="tnowrow">
      <div><span class="k">Now</span><b>${nv != null ? tideFt(nv) : '–'}</b><span class="small muted">${nx ? (nx.hi ? 'rising' : 'falling') : ''}</span></div>
      ${nextHi ? `<div><span class="k">Next high</span><b>${esc(fmtIn(nextHi.t, tz, { hour: 'numeric', minute: '2-digit' }))}</b><span class="small">${tideFt(nextHi.v)} · in ${esc(inH(nextHi.t))}</span>${king(nextHi.v)}</div>` : ''}
      ${nextLo ? `<div><span class="k">Next low</span><b>${esc(fmtIn(nextLo.t, tz, { hour: 'numeric', minute: '2-digit' }))}</b><span class="small">${tideFt(nextLo.v)} · in ${esc(inH(nextLo.t))}</span></div>` : ''}
    </div>
    ${surgeHtml(gh, sg, surgeNow, gauge, ex, now, when)}
    ${tideSvg(td, mh, tz, now - 4 * 3600e3, now + 44 * 3600e3)}
    <div class="tdays">${days.slice(0, 4).map((d) => `<div><h3>${esc(fmtIn(d.t, tz, { weekday: 'long', month: 'short', day: 'numeric' }))}</h3><ul>${d.ex.map((e) =>
      `<li class="${e.t < now ? 'past' : ''}"><span class="hl ${e.hi ? 'h' : 'l'}">${e.hi ? 'High' : 'Low'}</span><b>${esc(fmtIn(e.t, tz, { hour: 'numeric', minute: '2-digit' }))}</b> ${tideFt(e.v)} ${e.hi ? king(e.v) : e.v < 0 ? '<span class="tag">Minus tide</span>' : ''}</li>`).join('')}</ul></div>`).join('')}</div>
    <details class="more"><summary>${big.length ? `King tides this week (${big.length})` : 'How high is high?'}</summary>
      ${mh != null ? `<p>An average day's higher high tide here is ${tideFt(mh)}. A <b>king tide</b> is a high a foot or more above that, which happens a few times each winter near the new and full moon.
        ${big.length ? `This week: ${big.map((e) => `${esc(when(e.t))} ${tideFt(e.v)}`).join(' · ')}.` : 'None in the next 7 days.'}</p>` : ''}
      <p>Water comes in higher than the table when pressure is low (about ${tideFt(0.03)} for every hPa below normal), and when wind pushes water toward the shore. A king tide on top of a storm is when beaches and low roads flood: NWS issues a Coastal Flood Advisory or Warning for that, and it shows at the top of this card.</p></details>
    <p class="small muted keep">NOAA tide predictions for ${esc(st.name)} (station ${esc(st.id)}), ${esc(Math.round(st.d * 0.621 * 10) / 10)} mi from ${esc(p.name)}.
      <span id="tidecmp"></span>
      ${near.length > 1 ? `<label class="tpick">Station <select id="tidepick">${near.map((s) => `<option value="${esc(s.id)}"${s.id === st.id ? ' selected' : ''}>${esc(s.name)} (${esc(Math.round(s.d * 0.621 * 10) / 10)} mi)</option>`).join('')}</select></label>` : ''}
      <a href="https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=${esc(st.id)}" target="_blank" rel="noopener">NOAA's page</a></p>`);
  initScrub('tidechart');
  drawCoastWx();
  { const el = document.getElementById('beachlows'); if (el) el.innerHTML = beachLows(); }
  if (gaugeNear && !sg) $('#s-tide .body')?.insertAdjacentHTML('beforeend', `<p class="small muted">Couldn't read the live water gauge (${esc(gauge[1])}), so these are table heights only.</p>`);
  if (gaugeNear && sg) srcNote(`NOAA live water level, ${gauge[1]}`, sg.t);
  drawSources();
  // how much the next-nearest station differs, so the heights are not taken as exact for this beach
  const other = near.find((s) => s.id === p.coast?.compare && s.id !== st.id) || near.find((s) => s.id !== st.id && s.d < 16);
  if (other) tideData(other.id).then((o) => {
    if (t !== token) return;
    const hs = ex.filter((e) => e.hi && e.t > now).slice(0, 4), diffs = hs.map((e) => { const m = o.ex.find((q) => q.hi && Math.abs(q.t - e.t) < 2 * 3600e3); return m ? e.v - m.v : null; }).filter((v) => v != null);
    const dt = hs.map((e) => { const m = o.ex.find((q) => q.hi && Math.abs(q.t - e.t) < 2 * 3600e3); return m ? Math.abs(e.t - m.t) / 60e3 : null; }).filter((v) => v != null);
    if (!diffs.length) return;
    const d = diffs.reduce((a, v) => a + v, 0) / diffs.length, mt = Math.round(Math.max(...dt));
    const el = $('#tidecmp'); if (el) el.innerHTML = Math.abs(d) < 0.2 ? `NOAA's ${esc(other.name)} station (${esc(Math.round(other.d * 0.621))} mi) agrees within ${tideFt(0.2)}. ` :
      `NOAA's ${esc(other.name)} station (${esc(Math.round(other.d * 0.621))} mi) has the same times${mt > 5 ? ` within ${mt} min` : ''} but highs about ${tideFt(Math.abs(d))} ${d > 0 ? 'lower' : 'higher'}, so treat heights as good to about that much at the beach. `;
  }).catch(oops);
}
const marineZone = (p) => cached(`mz${p.lat.toFixed(3)},${p.lon.toFixed(3)}`, 30 * 60e3, async () => {
  // marine zones cover water only, and a shoreline place sits on land: look a mile or so out, the way the beach faces first
  const dirs = [p.coast?.face, 0, 45, 90, 135, 180, 225, 270, 315].filter((d, i, a) => d != null && a.indexOf(d) === i);
  let f = null, bad = 0;
  for (const km0 of [0, 1.6, 3.5]) {
    for (const d of km0 ? dirs : [0]) {
      const la = p.lat + km0 / 111.2 * Math.cos(d * Math.PI / 180), lo = p.lon + km0 / (111.2 * Math.cos(p.lat * Math.PI / 180)) * Math.sin(d * Math.PI / 180);
      const z = await getJSON(`https://api.weather.gov/zones?type=marine&point=${la.toFixed(4)},${lo.toFixed(4)}`).catch(() => { bad++; return null; });
      f = z?.features?.[0]; if (f) break;
    }
    if (f) break;
    if (!p.coast && km0 === 1.6) break;
  }
  if (!f && bad) throw new Error('marine zones did not answer');
  if (!f) return null;
  const id = f.properties.id;
  const [fc, al] = await Promise.all([getJSON(`https://api.weather.gov/zones/forecast/${id}/forecast`).catch(() => null), getJSON(`https://api.weather.gov/alerts/active?zone=${id}`).catch(() => null)]); // quiet: the forecast falls back to the hourly one; lost alerts are flagged by noAlerts
  return { id, name: f.properties.name, periods: fc?.properties?.periods || [], updated: fc?.properties?.updated, alerts: al?.features || [], noAlerts: !al };
});
// the barometer: the nearest airport weather station (pressure changes slowly across miles, so it stands in well)
const baroObs = (p) => cached(`baro${p.lat.toFixed(2)},${p.lon.toFixed(2)}`, 10 * 60e3, async () => {
  const pt = await P.point;
  const sts = await getJSON(pt.properties.observationStations);
  const s = (sts.features || []).find((f) => /^K[A-Z0-9]{3}$/.test(f.properties.stationIdentifier)) || sts.features?.[0];
  if (!s) return null;
  const id = s.properties.stationIdentifier;
  const ob = await getJSON(`https://api.weather.gov/stations/${id}/observations?start=${new Date(Date.now() - 27 * 3600e3).toISOString().slice(0, 19)}Z`);
  const rows = (ob.features || []).map((f) => f.properties).map((o) => ({ t: Date.parse(o.timestamp), p: o.barometricPressure?.value != null ? o.barometricPressure.value / 100 : null,
    rh: o.relativeHumidity?.value, dew: o.dewpoint?.value != null ? o.dewpoint.value * 9 / 5 + 32 : null, temp: o.temperature?.value != null ? o.temperature.value * 9 / 5 + 32 : null }))
    .filter((o) => o.p != null && o.p > 900 && o.p < 1090).sort((a, b) => a.t - b.t);
  const [lon, lat] = s.geometry.coordinates;
  return { id, name: s.properties.name, d: km(p.lat, p.lon, lat, lon), rows };
});
function sparkSvg(pts, t0, t1, tz, fc) { // pressure line: measured solid, forecast dashed
  const sid = 'barochart';
  const W = innerWidth < 700 ? 420 : 720, Hh = 130, pl = 40, pr = 8, pt = 10, pb = 22;
  const all = [...pts, ...(fc || [])].map((x) => x.p);
  let lo = Math.min(...all), hi = Math.max(...all);
  if (hi - lo < 8) { const m = (hi + lo) / 2; lo = m - 4; hi = m + 4; }
  const x = (t) => pl + (t - t0) / (t1 - t0) * (W - pl - pr), y = (v) => pt + (hi - v) / (hi - lo) * (Hh - pt - pb);
  const path = (a) => a.map((q, i) => `${i ? 'L' : 'M'}${x(q.t).toFixed(1)},${y(q.p).toFixed(1)}`).join('');
  const ticks = [];
  for (let t = Math.ceil(t0 / 3600e3) * 3600e3; t <= t1; t += 3600e3) { const h = localHour(t, tz); if (h % 6) continue;
    ticks.push(`<line x1="${x(t)}" x2="${x(t)}" y1="${pt}" y2="${Hh - pb}" class="${h ? 'tg' : 'tm'}"/><text x="${x(t)}" y="${Hh - 6}" text-anchor="middle" class="tl">${esc(h ? fmtIn(t, tz, { hour: 'numeric' }) : fmtIn(t, tz, { weekday: 'short' }))}</text>`); }
  const lab = (v) => (SET.units === 'metric' ? Math.round(v) : (v / 33.8639).toFixed(2));
  const near1 = (a, t, max) => { let b = null; for (const q of a) if (Math.abs(q.t - t) <= max && (!b || Math.abs(q.t - t) < Math.abs(b.t - t))) b = q; return b; };
  const lastT = pts.at(-1)?.t ?? 0;
  SCRUB.set(sid, { W, pl, pr, t0, t1, y, val: (t) => { const meas = t <= lastT + 3600e3, q = meas ? near1(pts, t, 75 * 60e3) : fc ? near1(fc, t, 45 * 60e3) : null; if (!q) return null;
    const ago3 = meas ? near1(pts, t - 3 * 3600e3, 45 * 60e3) : fc && near1(fc, t - 3 * 3600e3, 45 * 60e3) || near1(pts, t - 3 * 3600e3, 45 * 60e3);
    const d = ago3 ? q.p - ago3.p : null;
    return { v: q.p, html: `<b>${esc(fmtIn(q.t, tz, { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</b>: ${pres(q.p)} ${meas ? `(measured ${esc(fmtIn(q.t, tz, { hour: 'numeric', minute: '2-digit' }))})` : '(forecast)'}${d != null ? ` · ${Math.abs(d) < 1 ? 'steady' : d > 0 ? 'rising' : 'falling'}${Math.abs(d) >= 3.6 ? ' fast' : ''} over the 3 hours before` : ''}` }; } });
  return `<svg id="${sid}" class="tidesvg scrubsvg nounits" tabindex="0" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Air pressure, past day${fc ? ' and forecast' : ''}. Drag to read any time.">${ticks.join('')}
    <text x="${pl - 4}" y="${y(hi) + 4}" text-anchor="end" class="tl">${lab(hi)}</text><text x="${pl - 4}" y="${y(lo) + 4}" text-anchor="end" class="tl">${lab(lo)}</text>
    <path d="${path(pts)}" class="tline"/>${fc?.length ? `<path d="${path(fc)}" class="tline fc"/>` : ''}${scrubG(x(Date.now()), pts.length ? y(pts.at(-1).p) : null, pt, Hh - pb)}</svg>
    <p class="scrubout" id="${sid}-out"></p>`;
}
async function drawCoastWx() {
  const p = current;
  if (!p || !F.coast || view !== 'coast') return;
  const tz = F.coastTz, face = p.coast?.face ?? null, hrs = F.hours || [];
  const h0 = hrs[0];
  const r = (v) => Math.round(v);
  // ----- wind -----
  if (h0 && F.cwindSig !== `${token}:${hrs.length}:${!!F.marine}`) { F.cwindSig = `${token}:${hrs.length}:${!!F.marine}`; drawWindCard(p, hrs, face, tz); }
  else if (!h0) set('s-cwind', F.loaded ? fail('the wind forecast', 'https://www.weather.gov/') : '<p class="loading">Reading the wind forecast</p>');
  // ----- barometer and humidity (measured at the nearest airport) -----
  const b = await baroObs(p).catch(() => null); // quiet: the card says it couldn't be reached
  if (p !== current) return;
  const rows = b?.rows || [];
  const last = rows.at(-1);
  if (last && Date.now() - last.t < 3 * 3600e3) {
    const ago3 = rows.filter((o) => o.t <= last.t - 2.75 * 3600e3).at(-1);
    const dP = ago3 ? last.p - ago3.p : null, a = dP == null ? 0 : Math.abs(dP);
    const trend = dP == null ? null : a < 1 ? 'Steady' : `${dP > 0 ? 'Rising' : 'Falling'}${a >= 6 ? ' very fast' : a >= 3.6 ? ' fast' : ''}`;
    const means = dP == null ? '' : a < 1 ? 'Little change in the weather is likely over the next 12 hours.'
      : dP < 0 ? (a >= 6 ? 'A drop this fast often comes before a windstorm: expect strong wind within about 12 hours.' : a >= 3.6 ? 'Wind and rain often arrive within 12 to 24 hours.' : 'Clouds and rain are more likely on the way.')
      : a >= 3.6 ? 'Clearing is likely, though strong, gusty wind can follow a fast rise.' : 'Drier, calmer weather is more likely.';
    const level = last.p < 1000 ? 'Low: stormy weather' : last.p < 1009 ? 'A bit low' : last.p <= 1022 ? 'Normal' : 'High: settled weather';
    const fc = F.coastOm?.hourly?.pressure_msl ? F.coastOm.hourly.time.map((s, i) => ({ t: s * 1000, p: F.coastOm.hourly.pressure_msl[i] })).filter((q) => q.p != null && q.t >= last.t && q.t <= Date.now() + 36 * 3600e3) : null;
    const fcNote = fc?.length > 6 ? (() => { const lo = fc.reduce((m, q) => (q.p < m.p ? q : m), fc[0]); return lo.p < last.p - 4 ? `The forecast has it bottoming out near ${pres(lo.p)} around ${esc(fmtIn(lo.t, tz, { weekday: 'short', hour: 'numeric' }))}.` : ''; })() : '';
    set('s-baro', `<div class="tnowrow"><div><span class="k">Pressure</span><b>${pres(last.p)}</b><span class="small muted">${esc(level)}</span></div>
      <div><span class="k">Last 3 hours</span><b>${esc(trend || '–')}</b>${dP != null ? `<span class="small nounits">${dP > 0 ? '+' : dP < 0 ? '−' : ''}${SET.units === 'metric' ? `${fmtN(a, 1)} hPa` : `${(a / 33.8639).toFixed(2)} inHg`}</span>` : ''}</div></div>
      <p>${esc(means)} ${fcNote}</p>
      ${sparkSvg(rows.filter((o) => o.t >= Date.now() - 24 * 3600e3), Date.now() - 24 * 3600e3, Date.now() + (fc?.length > 6 ? 36 : 2) * 3600e3, tz, fc?.length > 6 ? fc : null)}
      <p class="small muted">Measured at ${esc(b.name)} (${esc(Math.round(b.d * 0.621))} mi away), adjusted to sea level, ${esc(ago(last.t))}.${fc?.length > 6 ? ' Dashed: forecast (Open-Meteo).' : ''} Falling or rising by 3.6 hPa (0.11 inHg) or more in 3 hours counts as fast.</p>`);
    initScrub('barochart');
    if (!F.baroNoted) { F.baroNoted = true; srcNote(`NWS station observations, ${b.name} (barometer, humidity)`, last.t); drawSources(); }
    // humidity: the forecast for this spot, and what the station measured
    const ob = rows.filter((o) => o.rh != null).at(-1);
    const rh = h0?.rh ?? ob?.rh, dew = h0?.dew ?? ob?.dew, tmp = h0?.temp ?? ob?.temp;
    const spread = tmp != null && dew != null ? tmp - dew : null;
    const fog = hrs.slice(0, 24).filter((h) => h.temp != null && h.dew != null && h.temp - h.dew <= 2 && (h.wind ?? 0) < 10);
    const rhs = hrs.slice(0, 24).map((h) => h.rh).filter((v) => v != null);
    const note = rh == null ? '' : spread != null && spread <= 2 ? 'The air is saturated: fog, mist or low cloud is likely, and nothing dries outside.'
      : rh >= 90 ? 'Very damp air: surfaces stay wet and windows fog up easily.' : rh >= 75 ? 'Damp: slow drying outside.' : rh < 45 ? 'Dry air: good drying weather.' : 'Comfortable humidity.';
    set('s-humid', rh == null ? '<p class="muted">No humidity data right now.</p>' : `<div class="tnowrow"><div><span class="k">Humidity</span><b>${r(rh)}%</b></div>
      <div><span class="k">Dew point</span><b>${dew != null ? `${r(dew)}°F` : '–'}</b>${spread != null ? `<span class="small muted">${r(spread)}°F below the air temperature</span>` : ''}</div></div>
      <p>${esc(note)}${tmp != null && tmp >= 70 && dew != null ? ` ${dew >= 65 ? 'It feels muggy.' : dew >= 58 ? 'A little sticky.' : ''}` : ''}</p>
      ${rhs.length ? `<p class="small">Next 24 hours: ${r(Math.min(...rhs))}% to ${r(Math.max(...rhs))}%.${fog.length ? ` Fog is most likely around ${esc(fmtIn(fog[0].t, tz, { weekday: 'short', hour: 'numeric' }))}${fog.length > 1 ? ` (${fog.length} hours with the air near saturation)` : ''}.` : ''}</p>` : ''}
      <p class="small muted">The dew point is the temperature where the air would turn to dew or fog: the closer it is to the air temperature, the damper it feels. ${h0?.rh != null ? `Forecast for ${esc(p.name)}` : 'Measured'}${ob ? `; ${esc(b.name)} measured ${r(ob.rh)}% ${esc(ago(ob.t))}` : ''}.</p>`);
  } else {
    set('s-baro', b ? `<p class="muted">${esc(b.name)} has not reported pressure in the last 3 hours.</p>` : fail('NWS station observations', 'https://www.weather.gov/'));
    set('s-humid', h0?.rh != null ? `<div class="tnowrow"><div><span class="k">Humidity</span><b>${r(h0.rh)}%</b></div><div><span class="k">Dew point</span><b>${h0.dew != null ? `${r(h0.dew)}°F` : '–'}</b></div></div>` : '<p class="muted">No humidity data right now.</p>');
  }
}
const coastUrl = (p) => `https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(4)}&longitude=${p.lon.toFixed(4)}&timezone=auto&timeformat=unixtime&temperature_unit=fahrenheit&precipitation_unit=inch&wind_speed_unit=mph`
    + '&past_days=7&forecast_days=8&hourly=pressure_msl,precipitation,precipitation_probability,snowfall_water_equivalent,temperature_2m&daily=temperature_2m_max,temperature_2m_min,wind_gusts_10m_max,wind_direction_10m_dominant,sunrise,sunset,daylight_duration,precipitation_probability_max';
async function loadCoastPast(p, t) {
  const om = await omGet(p, 'coast').catch(() => null); // quiet: the cards say so themselves
  if (t !== token) return;
  F.coastOm = om;
  // rain and snow by day, added up from the hours (Open-Meteo's own daily rain leaves out showers)
  if (om?.daily?.time && om.hourly?.time) {
    const by = {}; om.hourly.time.forEach((s, i) => { const w = omWet(om.hourly, i), d = by[dayKey(s * 1000, om.timezone)] ||= { rain: 0, snow: 0 }; d.rain += w.rain; d.snow += w.snow; });
    const of = (k) => om.daily.time.map((s) => by[dayKey(s * 1000 + 12 * 3600e3, om.timezone)]?.[k] ?? 0);
    om.daily.rain_sum = of('rain'); om.daily.snowfall_sum = of('snow');
  }
  drawRain(p, om);
  if (om) { srcNote('Open-Meteo (rain and pressure forecast, past week, sunrise and sunset)', om.madeAt || Date.now()); drawSources(); }
  if (om) drawCoastWx();
  const tz = F.coastTz, dd = om?.daily;
  const today = dayKey(Date.now(), tz);
  let html = '';
  if (dd?.time) {
    const idx = dd.time.map((s, i) => i).filter((i) => dayKey(dd.time[i] * 1000 + 12 * 3600e3, om.timezone) < today).slice(-7);
    const sum = (k) => idx.reduce((a, i) => a + (dd[k][i] || 0), 0);
    const mx = idx.reduce((a, i) => ((dd.wind_gusts_10m_max[i] || 0) > (dd.wind_gusts_10m_max[a] || 0) ? i : a), idx[0]);
    html += `<p>Past 7 days at ${esc(p.name)}: <b>${inch(sum('rain_sum'))} in of rain</b>${sum('snowfall_sum') >= 0.1 ? `, <b>${inch(sum('snowfall_sum'))}″ of snow</b>` : ', no snow'}; strongest gusts ${Math.round(dd.wind_gusts_10m_max[mx] || 0)} mph from the ${esc(compass(dd.wind_direction_10m_dominant[mx]))} on ${esc(fmtIn(dd.time[mx] * 1000 + 12 * 3600e3, om.timezone, { weekday: 'long' }))}.</p>
      <div class="scroll"><table class="ptab ctab"><thead><tr><th>Day</th><th>High / low</th><th>Rain</th><th>Snow</th><th>Top gust</th></tr></thead><tbody>${idx.map((i) => `<tr>
        <th>${esc(fmtIn(dd.time[i] * 1000 + 12 * 3600e3, om.timezone, { weekday: 'short', month: 'short', day: 'numeric' }))}</th><td>${Math.round(dd.temperature_2m_max[i])}° / ${Math.round(dd.temperature_2m_min[i])}°F</td>
        <td>${(dd.rain_sum[i] || 0) >= 0.05 ? `${inch(dd.rain_sum[i])} in` : (dd.rain_sum[i] || 0) >= 0.01 ? 'trace' : '–'}</td><td>${(dd.snowfall_sum[i] || 0) >= 0.1 ? `${inch(dd.snowfall_sum[i])}″` : '–'}</td>
        <td>${Math.round(dd.wind_gusts_10m_max[i] || 0)} mph ${esc(compass(dd.wind_direction_10m_dominant[i]))}</td></tr>`).join('')}</tbody></table></div>
      <p class="small muted">The weather models' record of the past week for this spot (Open-Meteo). It isn't a rain gauge: a single shower can be off by a lot.</p>`;
    // the week ahead, same columns, so the two weeks read side by side
    const fx = dd.time.map((s, i) => i).filter((i) => dayKey(dd.time[i] * 1000 + 12 * 3600e3, om.timezone) >= today).slice(0, 7);
    if (fx.length) {
      const fs = (k) => fx.reduce((a, i) => a + (dd[k][i] || 0), 0);
      const fm = fx.reduce((a, i) => ((dd.wind_gusts_10m_max[i] || 0) > (dd.wind_gusts_10m_max[a] || 0) ? i : a), fx[0]);
      // the Weather Service's own top gust for each day, where it differs a lot from the model's
      const ng = (i) => { const k = dayKey(dd.time[i] * 1000 + 12 * 3600e3, om.timezone), g = (F.allHours || []).filter((h) => h.grid && h.day === k && h.gust != null && (k !== today || h.t > Date.now() - 3600e3)).map((h) => h.gust), v = g.length >= (k === today ? 1 : 18) ? Math.round(Math.max(...g)) : null; return v != null && Math.abs(v - (dd.wind_gusts_10m_max[i] || 0)) >= 8 ? v : null; }, two = fx.some((i) => ng(i) != null);
      const pcs = rainChance(om, om.timezone), sn = fx.reduce((a, i) => a + ((dd.snowfall_sum[i] || 0) >= 0.1 ? dd.snowfall_sum[i] : 0), 0);
      const dn = (i) => fmtIn(dd.time[i] * 1000 + 12 * 3600e3, om.timezone, { weekday: 'long' });
      html += `<h3 class="avysub">The week ahead</h3>
      <p>Next 7 days at ${esc(p.name)}: <b>${inch(fs('rain_sum'))} in of rain</b>${sn >= 0.1 ? `, <b>${inch(sn)}″ of snow</b>` : fs('snowfall_sum') >= 0.05 ? ', a trace of snow' : ', no snow'}; strongest gusts ${Math.round(dd.wind_gusts_10m_max[fm] || 0)} mph from the ${esc(compass(dd.wind_direction_10m_dominant[fm]))} on ${esc(dn(fm))}.
        <span class="small muted">Compared with the past week: ${fs('rain_sum') > sum('rain_sum') + 0.1 ? 'wetter' : fs('rain_sum') < sum('rain_sum') - 0.1 ? 'drier' : 'about as wet'}.</span></p>
      <div class="scroll"><table class="ptab ctab"><thead><tr><th>Day</th><th>High / low</th><th>Rain</th><th>Snow</th><th>Top gust</th><th>Chance of rain</th></tr></thead><tbody>${fx.map((i) => `<tr>
        <th>${esc(dayKey(dd.time[i] * 1000 + 12 * 3600e3, om.timezone) === today ? 'Today' : fmtIn(dd.time[i] * 1000 + 12 * 3600e3, om.timezone, { weekday: 'short', month: 'short', day: 'numeric' }))}</th><td>${Math.round(dd.temperature_2m_max[i])}° / ${Math.round(dd.temperature_2m_min[i])}°F</td>
        <td>${(dd.rain_sum[i] || 0) >= 0.05 ? `${inch(dd.rain_sum[i])} in` : (dd.rain_sum[i] || 0) >= 0.01 ? 'trace' : '–'}</td><td>${(dd.snowfall_sum[i] || 0) >= 0.1 ? `${inch(dd.snowfall_sum[i])}″` : '–'}</td>
        <td>${Math.round(dd.wind_gusts_10m_max[i] || 0)} mph ${esc(compass(dd.wind_direction_10m_dominant[i]))}${ng(i) != null ? `<br><span class="small muted">NWS ${ng(i)}</span>` : ''}</td><td>${((v) => (v != null ? `${Math.round(v)}%` : '–'))(pcs[dayKey(dd.time[i] * 1000 + 12 * 3600e3, om.timezone)])}</td></tr>`).join('')}</tbody></table></div>
      ${two ? '<p class="small">Two forecasts for the wind: the big number is the weather model, "NWS" is the Weather Service forecasters (the wind card above uses theirs). On an exposed beach, plan for the higher one.</p>' : ''}
      <p class="small muted">Open-Meteo's forecast for this spot. The first 3 days are fairly reliable; after that, timing and amounts often shift.</p>`;
    }
    // sun
    const ti = dd.time.findIndex((s) => dayKey(s * 1000 + 12 * 3600e3, om.timezone) === today);
    if (ti > 0) {
      const dl = (i) => `${Math.floor(dd.daylight_duration[i] / 3600)} h ${Math.round(dd.daylight_duration[i] % 3600 / 60)} min`, ch = Math.round((dd.daylight_duration[ti] - dd.daylight_duration[ti - 1]) / 60 * 10) / 10;
      F.coastSun = dd.time.map((s, i) => [dd.sunrise[i] * 1000, dd.sunset[i] * 1000]);
      set('s-sun', `<div class="tnowrow"><div><span class="k">Sunrise</span><b>${esc(fmtIn(dd.sunrise[ti] * 1000, tz, { hour: 'numeric', minute: '2-digit' }))}</b></div>
        <div><span class="k">Sunset</span><b>${esc(fmtIn(dd.sunset[ti] * 1000, tz, { hour: 'numeric', minute: '2-digit' }))}</b></div>
        <div><span class="k">Daylight</span><b>${esc(dl(ti))}</b><span class="small muted">${ch === 0 ? 'same as yesterday' : `${ch > 0 ? '+' : '−'}${Math.abs(ch)} min vs yesterday`}</span></div></div>
        ${dd.time[ti + 1] ? `<p class="small">Tomorrow: ${esc(fmtIn(dd.sunrise[ti + 1] * 1000, tz, { hour: 'numeric', minute: '2-digit' }))} to ${esc(fmtIn(dd.sunset[ti + 1] * 1000, tz, { hour: 'numeric', minute: '2-digit' }))}.</p>` : ''}
        <div id="beachlows">${beachLows()}</div>`);
    }
  } else { html += fail('Open-Meteo (past week)', 'https://open-meteo.com/'); 
    const days = Array.from({ length: 8 }, (_, i) => sunCalc(Date.now() + i * 864e5, p.lat, p.lon)), [d0, d1] = days, st = (t) => esc(fmtIn(t, F.coastTz, { hour: 'numeric', minute: '2-digit' }));
    if (d0 && F.coastTz) { F.coastSun = days.filter(Boolean); const m = Math.round((d0[1] - d0[0]) / 60e3);
      set('s-sun', `<div class="tnowrow"><div><span class="k">Sunrise</span><b>${st(d0[0])}</b></div><div><span class="k">Sunset</span><b>${st(d0[1])}</b></div><div><span class="k">Daylight</span><b>${Math.floor(m / 60)} h ${m % 60} min</b></div></div>${d1 ? `<p class="small">Tomorrow: ${st(d1[0])} to ${st(d1[1])}.</p>` : ''}<div id="beachlows">${beachLows()}</div>`);
    } else set('s-sun', fail('the sunrise and sunset times', 'https://open-meteo.com/')); }
  set('s-cpast', html);
}
// sunrise and sunset worked out from the date and place (NOAA's formula, good to about a minute), for when Open-Meteo is down
function sunCalc(day, lat, lon) { // day: any time that day
  const R = Math.PI / 180, n = Math.floor(day / 864e5 + lon / 360), jc = (n + 2440588 - lon / 360 - 2451545) / 36525;
  const L = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360, M = 357.52911 + jc * (35999.05029 - 0.0001537 * jc), e = 0.016708634 - jc * 0.000042037;
  const C = Math.sin(M * R) * (1.914602 - jc * 0.004817) + Math.sin(2 * M * R) * 0.019993 + Math.sin(3 * M * R) * 0.000289, om = 125.04 - 1934.136 * jc;
  const lam = L + C - 0.00569 - 0.00478 * Math.sin(om * R), ob = 23.439291 - 0.0130042 * jc + 0.00256 * Math.cos(om * R), dec = Math.asin(Math.sin(ob * R) * Math.sin(lam * R));
  const y = Math.tan(ob * R / 2) ** 2, eq = 4 / R * (y * Math.sin(2 * L * R) - 2 * e * Math.sin(M * R) + 4 * e * y * Math.sin(M * R) * Math.cos(2 * L * R) - 0.5 * y * y * Math.sin(4 * L * R) - 1.25 * e * e * Math.sin(2 * M * R));
  const c = Math.cos(90.833 * R) / (Math.cos(lat * R) * Math.cos(dec)) - Math.tan(lat * R) * Math.tan(dec); if (Math.abs(c) > 1) return null;
  const ha = Math.acos(c) / R, noon = n * 864e5 + (720 - 4 * lon - eq) * 60e3; return [noon - ha * 240e3, noon + ha * 240e3];
}
// the rain card goes full width when it would otherwise sit alone in its row
function rainFit() {
  const el = document.getElementById('s-crain'); if (!el) return;
  const hid = new Set(SET.hide || []), n = ['s-humid', 's-sun', 's-crain'].filter((id) => !hid.has(id)).length;
  el.classList.toggle('wide', n % 2 === 1);
}
// the highest hourly chance of rain for each day from now on, one answer for both coast tables
function rainChance(om, tz) {
  const h = om?.hourly, by = {};
  h?.time?.forEach((s, i) => { const t = s * 1000, v = h.precipitation_probability?.[i]; if (t >= hourNow() && v != null) { const k = dayKey(t, tz); by[k] = Math.max(by[k] || 0, v); } });
  return by;
}
// when it will rain here, and how much
function drawRain(p, om) {
  rainFit();
  const h = om?.hourly, tz = F.coastTz || om?.timezone;
  if (!h?.time || !h.precipitation) { set('s-crain', fail('Open-Meteo (rain forecast)', 'https://open-meteo.com/')); return; }
  const now = hourNow(), H = h.time.map((t, i) => ({ t: t * 1000, mm: h.precipitation[i] || 0, pc: h.precipitation_probability?.[i], sn: omWet(h, i).snow })).filter((x) => x.t >= now && x.t < now + 7 * 864e5);
  const wet = (x) => x.mm >= 0.01; // inches (precipitation_unit=inch)
  // rain spells: wet hours, joined across gaps of up to 2 dry hours
  const spells = [];
  for (const x of H) {
    if (!wet(x)) continue;
    const s0 = spells.at(-1);
    if (s0 && x.t - s0.end <= 3 * 3600e3) { s0.end = x.t; s0.tot += x.mm; s0.sn += x.sn; s0.pc = Math.max(s0.pc, x.pc ?? 0); s0.peak = Math.max(s0.peak, x.mm); }
    else spells.push({ start: x.t, end: x.t, tot: x.mm, sn: x.sn, pc: x.pc ?? 0, peak: x.mm });
  }
  const real = spells.filter((s0) => s0.tot >= 0.02 || s0.end > s0.start);
  const tm = (ms) => fmtIn(ms, tz, { hour: 'numeric' }), dayN = (ms) => fmtIn(ms, tz, { weekday: 'short' });
  const span = (s0) => { const a = s0.start, b = s0.end + 3600e3; const same = dayKey(a, tz) === dayKey(b - 1, tz);
    return `${a <= now ? 'now' : `${dayN(a)} ${tm(a)}`} to ${same && a > now ? tm(b) : `${dayN(b)} ${tm(b)}`}`; };
  const amt = (v) => (v < 0.05 ? 'a trace (under 0.05 in)' : `about ${inch(v)} in`);
  const heavy = (s0) => (s0.peak >= 0.15 ? ' · heavy at times' : s0.peak >= 0.06 ? ' · steady' : ' · light');
  const sum = (ms) => H.filter((x) => x.t >= now && x.t < now + ms).reduce((a, x) => a + x.mm, 0);
  const nx = real.find((s0) => s0.end >= now);
  const raining = nx && nx.start <= now;
  const head = !nx ? `<p><b>No rain in the forecast for the next 7 days.</b></p>`
    : `<p class="rainhead"><b>${raining ? 'Raining now' : `Next rain: ${esc(dayN(nx.start))} ${esc(tm(nx.start))}`}</b>, ${raining ? `until about ${esc(dayN(nx.end + 3600e3))} ${esc(tm(nx.end + 3600e3))}` : `lasting until about ${esc(dayN(nx.end + 3600e3))} ${esc(tm(nx.end + 3600e3))}`}: <b>${amt(nx.tot)}</b>${nx.sn >= 0.1 ? `, some of it as snow (${inch(nx.sn)}″)` : ''}.</p>`;
  // daily totals
  const days = [];
  for (const x of H.filter((y) => y.t >= now)) { const k = dayKey(x.t, tz); let d = days.find((y) => y.k === k); if (!d) days.push(d = { k, t: x.t, mm: 0, pc: 0, hrs: [] }); d.mm += x.mm; d.pc = Math.max(d.pc, x.pc ?? 0); if (wet(x)) d.hrs.push(x.t); }
  const mx = Math.max(0.25, ...days.map((d) => d.mm));
  const part = (hrs) => { if (!hrs.length) return 'Dry'; const hs = hrs.map((t) => +fmtIn(t, tz, { hour: 'numeric', hourCycle: 'h23' }));
    const parts = [['night', (x) => x < 6], ['morning', (x) => x >= 6 && x < 12], ['afternoon', (x) => x >= 12 && x < 18], ['evening', (x) => x >= 18]].filter(([, f]) => hs.some(f)).map(([n]) => n);
    return parts.length >= 4 ? 'On and off all day' : parts.length === 3 && hs.length >= 14 ? 'Most of the day' : parts.join(', ').replace(/^./, (c) => c.toUpperCase()); };
  set('s-crain', `${head}
    <div class="tnowrow"><div><span class="k">Next 24 hours</span><b>${inch(sum(864e5))} in</b></div><div><span class="k">Next 3 days</span><b>${inch(sum(3 * 864e5))} in</b></div><div><span class="k">Next 7 days</span><b>${inch(sum(7 * 864e5))} in</b></div></div>
    ${real.filter((s0) => s0 !== nx && s0.end >= now && s0.tot >= 0.05).slice(0, 3).length ? `<p class="small"><b>After that:</b> ${real.filter((s0) => s0 !== nx && s0.end >= now && s0.tot >= 0.05).slice(0, 3).map((s0) => `${esc(span(s0))}, ${amt(s0.tot)}`).join('; ')}.</p>` : ''}
    <div class="scroll"><table class="ptab ctab raintab"><thead><tr><th>Day</th><th>When</th><th>Rain</th><th>Chance</th></tr></thead><tbody>${days.slice(0, 7).map((d) => `<tr><th>${esc(dayKey(now, tz) === d.k ? 'Today' : `${fmtIn(d.t, tz, { weekday: 'short' })} ${fmtIn(d.t, tz, { day: 'numeric' })}`)}</th><td>${esc(part(d.hrs))}${!d.hrs.length && d.pc >= 40 ? ` <span class="small muted">(chance from ${esc(tm(H.find((x) => dayKey(x.t, tz) === d.k && x.pc >= 40).t))})</span>` : ''}</td>
      <td class="rnum">${d.mm >= 0.01 ? `<span class="rbar" style="width:${Math.max(3, Math.round(d.mm / mx * 34))}px"></span>` : ''}${d.mm >= 0.05 ? `${inch(d.mm)} in` : d.mm >= 0.01 ? 'trace' : '–'}</td><td class="rnum">${d.pc != null ? `${Math.round(d.pc)}%` : ''}</td></tr>`).join('')}</tbody></table></div>
    <p class="small" id="nwsrain"></p>
    <details class="more"><summary>How this works</summary><p class="small muted">Open-Meteo's hourly forecast for this spot (the best-matching weather models; NOAA's models in the US). "Rain" is all precipitation as water; a wet hour is 0.01 in or more, and spells join across dry gaps of up to 2 hours. "Chance" is the highest hourly chance of rain that day. Amounts past 3 days are rough. The NWS line is the Weather Service's own forecast for the same spot, as a check.</p></details>`);
  // the Weather Service's amounts for the same spot, so a disagreement shows
  P.grid?.then((g) => {
    const el = document.getElementById('nwsrain'), v = g?.properties?.quantitativePrecipitation?.values;
    if (!el || !v?.length) return;
    // each value covers a span ("PT6H"): count the share of it inside the window
    const tot = (ms) => v.reduce((a, x) => { const [st, du] = x.validTime.split('/'); const t0 = Date.parse(st), hrs = +(du.match(/(\d+)H/)?.[1] || 0) + 24 * +(du.match(/(\d+)D/)?.[1] || 0), t1 = t0 + hrs * 3600e3;
      const ov = Math.max(0, Math.min(t1, now + ms) - Math.max(t0, now)); return a + (hrs ? (x.value || 0) / 25.4 * ov / (t1 - t0) : 0); }, 0);
    const last = Math.max(...v.map((x) => { const [st, du] = x.validTime.split('/'); return Date.parse(st) + (+(du.match(/(\d+)H/)?.[1] || 0)) * 3600e3; }));
    const n24 = tot(864e5), n3 = last >= now + 3 * 864e5 - 3600e3 ? tot(3 * 864e5) : null, o24 = sum(864e5);
    const far = Math.abs(n24 - o24) >= Math.max(0.15, 0.5 * Math.max(n24, o24));
    el.innerHTML = `<b>NWS forecast for comparison:</b> ${inch(n24)} in in the next 24 hours${n3 != null ? `, ${inch(n3)} in over 3 days` : ''}.${far ? ' <b>The two disagree by a fair amount</b>, so the real total is uncertain.' : ' Close to the numbers above.'}`;
    srcNote('NWS rain forecast (gridded)', Date.now()); drawSources();
  }).catch(oops);
}
// low tides in daylight, for walking the beach
function beachLows() {
  const td = F.coastTide, sun = F.coastSun, tz = F.coastTz;
  if (!td || !sun) return '';
  const lows = td.ex.filter((e) => !e.hi && e.t > Date.now() && e.t < Date.now() + 7 * 864e5);
  const inDay = lows.filter((e) => sun.some(([a, b]) => e.t > a + 1800e3 && e.t < b - 1800e3));
  const day = inDay.filter((e) => e.v <= 3).sort((a, b) => a.v - b.v).slice(0, 3).sort((a, b) => a.t - b.t);
  const best = lows.slice().sort((a, b) => a.v - b.v)[0];
  return `<h3>Best low tides in daylight, next 7 days</h3>${day.length ? `<ul class="list">${day.map((e) => `<li><b>${esc(fmtIn(e.t, tz, { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</b> ${tideFt(e.v)}</li>`).join('')}</ul>` : `<p class="muted">None low enough this week: daytime lows stay ${inDay.length ? `at ${tideFt(Math.min(...inDay.map((e) => e.v)))} or higher` : 'high'}. A low of about ${tideFt(3)} or less uncovers much more beach.</p>`}
    ${best && !day.includes(best) ? `<p class="small muted">The lowest of the week, ${tideFt(best.v)}, is ${esc(fmtIn(best.t, tz, { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}, in the dark. In winter the big lows fall at night; in summer they move to the daytime.</p>` : ''}`;
}
document.addEventListener('change', (e) => {
  if (e.target.id !== 'tidepick' || !current) return;
  const m = store.get('rw.tide', {}); m[current.id] = e.target.value; store.set('rw.tide', m);
  F.coastFor = null; loadCoast();
});

watchUnits();
if (!RATE) route();
}
