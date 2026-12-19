// Pass Report: road conditions + weather for saved passes and any searched place.
// Every source is fetched straight from the browser except ODOT TripCheck,
// which a scheduled GitHub Action copies into data/oregon-passes.json.
{
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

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
];

const WMO = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog', 51: 'Light drizzle',
  53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
  66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Rain showers',
  81: 'Rain showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm, hail', 99: 'Thunderstorm, hail' };

// ---------- helpers ----------
async function getJSON(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(opts.timeout || 15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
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
const set = (id, html) => { const el = document.querySelector(`#${id} .body`); if (el) el.innerHTML = html; };
const fail = (what, link) => `<p class="err">Couldn't reach ${esc(what)} right now.${link ? ` <a href="${esc(link)}" target="_blank" rel="noopener">Open it directly</a>.` : ''}</p>`;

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

// ---------- places ----------
let saved = store.get('rw.places', null) || PRESETS.map((p) => p.id);
let extra = store.get('rw.extra', {}); // searched places the user saved
let current = null;
let token = 0;

const allPlaces = () => saved.map((id) => PRESETS.find((p) => p.id === id) || extra[id]).filter(Boolean);

function drawChips() {
  $('#chips').innerHTML = allPlaces().map((p) =>
    `<a href="#${esc(p.id)}" aria-current="${current && current.id === p.id}">${esc(p.name)}</a>`).join('');
  const isSaved = current && saved.includes(current.id);
  $('#star').setAttribute('aria-pressed', String(!!isSaved));
  $('#star').textContent = isSaved ? 'Saved ✓ (tap to remove)' : 'Save place';
}

function placeFromHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (!id) return null;
  const known = PRESETS.find((p) => p.id === id) || extra[id] || store.get('rw.last', {})[id];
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
const wsdotPasses = () => cached('wa', 5 * 60e3, () => getJSON('https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation/TravelInfoMtPassReports/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=json'));
const avyLayer = () => cached('avy', 30 * 60e3, () => getJSON('https://api.avalanche.org/v2/public/products/map-layer'));
const nwsPoint = (p) => cached(`pt${p.lat.toFixed(4)},${p.lon.toFixed(4)}`, 60 * 60e3, () =>
  getJSON(`https://api.weather.gov/points/${p.lat.toFixed(4)},${p.lon.toFixed(4)}`).catch(() => null));

const inWA = (p) => p.lat > 45.5 && p.lat < 49.1 && p.lon > -124.9 && p.lon < -116.8;
const inBC = (p) => p.lat > 48.2 && p.lat < 60.1 && p.lon > -139.1 && p.lon < -114;
const envelope = (p, d) => `geometry=${p.lon - d},${p.lat - d},${p.lon + d},${p.lat + d}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects`;

// ---------- hero ----------
let hero = {};
function drawHero() {
  const p = current;
  $('#pname').textContent = p.name;
  const elev = hero.elevFt || p.elevFt;
  $('#psub').textContent = [p.sub, elev ? `${elev.toLocaleString()} ft` : ''].filter(Boolean).join(' · ');
  $('#pnow').innerHTML = hero.temp != null
    ? `<b>${esc(Math.round(hero.temp))}°F</b> ${esc(hero.wx || '')} <span class="small">· ${esc(hero.tempSrc || '')}</span>${hero.model ? `<br><span class="small">Models now: ${esc(hero.model)}</span>` : ''}` : '&nbsp;';
  $('#ppills').innerHTML = (hero.alerts || []).slice(0, 3).map((a) =>
    `<a class="pill ${/warning/i.test(a) ? 'warn' : 'watch'}" href="#s-alerts">${esc(a)}</a>`).join('');
  const v = hero.road;
  const sign = $('#sign');
  sign.dataset.g = v ? v.g : 0;
  $('#signtext').textContent = v ? v.text : (hero.roadDone ? 'No pass report here' : 'Checking…');
  $('#signsub').textContent = v ? v.sub : (hero.roadDone ? 'See the official road links below' : '');
}

// ---------- road conditions ----------
async function loadRoads(p, t) {
  const out = [];
  let verdict = null;
  const cams = [];
  const links = [];

  // Oregon (TripCheck pass pages via the scheduled copy)
  try {
    const d = await oregonData();
    let best = d.passes.find((x) => p.tc && x.slug === p.tc);
    if (!best) {
      let min = 45;
      for (const x of d.passes) { const k = km(p.lat, p.lon, x.lat, x.lon); if (k < min) { min = k; best = x; } }
    }
    if (best) {
      const age = (Date.now() - new Date(d.fetched)) / 60e3;
      const reps = best.reports.map((r) => {
        const g = Math.max(grade(r.chains), grade(r.pavement) === 4 ? 4 : 0) || (r.chains ? grade(r.chains) : 0);
        return { ...r, g };
      });
      const top = reps[0];
      if (top) verdict = { g: top.g || 1, text: top.chains || top.pavement || 'See report', sub: `${top.pavement} · ODOT crew report, ${top.updated}` };
      out.push(`<h3 class="small muted">ODOT TripCheck · ${esc(best.name)} (${esc(best.route)}) · copied ${esc(Math.round(age))} min ago</h3>
        <div class="reports">${reps.map((r) => `<div class="rep" data-g="${r.g}">
          <h3>${esc(r.name)} <span class="muted small">${esc(r.segment)}</span></h3>
          <p class="rule">${esc(r.chains || 'No chain info')}</p>
          <div class="kv"><span><b>Road</b> ${esc(r.pavement)}</span><span><b>Weather</b> ${esc(r.weather)}</span><span><b>Temp</b> ${esc(r.temp)}</span>
          <span><b>New snow</b> ${esc(r.newSnow)}</span><span><b>Roadside snow</b> ${esc(r.snowDepth)}</span></div>
          <p class="small muted">Updated ${esc(r.updated)}${r.commercial && !/no restriction/i.test(r.commercial) ? ` · Trucks: ${esc(r.commercial)}` : ''}</p></div>`).join('')}</div>
        ${best.zones.length ? `<details><summary>Snow zones and minimum chain rules (${best.zones.length})</summary><ul class="list small">${best.zones.map((z) => `<li><b>${esc(z.segment)}</b>${esc(z.area)}<br>${esc(z.rule)}</li>`).join('')}</ul></details>` : ''}
        ${best.stations.length ? `<details><summary>Road weather stations (${best.stations.length})</summary><ul class="list small">${best.stations.map((s) => `<li><b>${esc(s.name)}</b>${['Temp', 'Road Surface Temp', 'Wind', 'Visibility'].filter((k) => s[k]).map((k) => `${esc(k)}: ${esc(s[k])}`).join(' · ')} <span class="muted">· ${esc(s.Updated || '')}</span></li>`).join('')}</ul></details>` : ''}
        ${best.other.map((o) => `<p class="small"><b>${esc(o.title)}:</b> ${esc(o.text)}</p>`).join('')}`);
      const st = best.stations.filter((s) => s.Temp && s.lat != null)
        .sort((a, b) => km(p.lat, p.lon, a.lat, a.lon) - km(p.lat, p.lon, b.lat, b.lon))[0];
      if (st && km(p.lat, p.lon, st.lat, st.lon) < 15 && t === token) {
        if (hero.wx) { hero.model = hero.wx; hero.wx = ''; }
        hero.temp = parseFloat(st.Temp); hero.tempSrc = `ODOT road sensor, ${st.name.replace(/ MP [\d.]+$/, '')}, ${st.Updated || ''}`;
      }
      best.cams.forEach((c) => cams.push({ title: c.title, url: c.url, src: 'ODOT' }));
      links.push([`TripCheck: ${best.name}`, best.url]);
    }
  } catch (e) {
    if (p.tc) out.push(fail('the Oregon TripCheck copy', `https://tripcheck.com/Pages/Mountain-Passes/${p.tc}`));
  }

  // Washington (WSDOT)
  if (inWA(p)) {
    try {
      const d = await wsdotPasses();
      let best = null, min = 45;
      for (const f of d.features) {
        const a = f.attributes, k = km(p.lat, p.lon, f.geometry.y, f.geometry.x);
        if ((p.wsdot && a.PassName.startsWith(p.wsdot)) || k < min) { min = p.wsdot && a.PassName.startsWith(p.wsdot) ? -1 : k; best = a; }
        if (min === -1) break;
      }
      if (best) {
        const msgs = [[best.TravelDirection1, best.PublicMessage1], [best.TravelDirection2, best.PublicMessage2]].filter((m) => m[1]);
        const g = Math.max(grade(best.RoadCondition) === 4 ? 4 : 0, ...msgs.map((m) => grade(m[1])), grade(best.RoadCondition) ? 1 : 0);
        const worst = msgs.slice().sort((a, b) => grade(b[1]) - grade(a[1]))[0];
        const v = { g: g || 1, text: worst ? worst[1] : best.RoadCondition, sub: `${best.RoadCondition} · WSDOT` };
        if (!verdict || v.g > verdict.g) verdict = v;
        out.push(`<h3 class="small muted">WSDOT · ${esc(best.PassName)} · ${esc(best.Elevation)} ft</h3>
          <div class="reports"><div class="rep" data-g="${g || 1}">
            <h3>${esc(best.PassName)}</h3>
            ${msgs.map((m) => `<p><b>${esc(m[0])}:</b> <span class="rule">${esc(m[1])}</span></p>`).join('')}
            <div class="kv"><span><b>Road</b> ${esc(best.RoadCondition)}</span>${best.Weather ? `<span><b>Weather</b> ${esc(best.Weather)}</span>` : ''}</div>
            ${best.DisplayDate ? `<p class="small muted">Updated ${esc(fmtTime(best.DisplayDate))}</p>` : ''}</div></div>`);
        links.push([`WSDOT: ${best.PassName}`, p.wsdotUrl || 'https://wsdot.com/travel/real-time/mountainpasses']);
      }
    } catch { out.push(fail('WSDOT pass reports', 'https://wsdot.com/travel/real-time/mountainpasses')); }

    try {
      const base = 'https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation';
      const q = `query?where=1%3D1&outFields=*&outSR=4326&f=json&${envelope(p, 0.3)}`;
      const [pt, cl, cm] = await Promise.all([
        getJSON(`${base}/TravelInfoRoadAlerts/FeatureServer/0/${q}`),
        getJSON(`${base}/TravelInfoRoadAlerts/FeatureServer/2/${q}`).catch(() => ({ features: [] })),
        getJSON(`${base}/TravelInfoCamerasWeather/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=json&${envelope(p, 0.12)}`).catch(() => ({ features: [] })),
      ]);
      const seen = new Set();
      const alerts = [...cl.features, ...pt.features].map((f) => f.attributes)
        .filter((a) => a.HeadlineMessage && !seen.has(a.HeadlineMessage) && seen.add(a.HeadlineMessage) && !/rest area/i.test(a.EventCategoryDescription || ''))
        .sort((a, b) => (b.RoadClosedFlag || 0) - (a.RoadClosedFlag || 0) || (a.EventPriorityID || 9) - (b.EventPriorityID || 9)).slice(0, 8);
      if (alerts.length) out.push(`<h3 class="small muted">WSDOT alerts within about 20 miles</h3><ul class="list">${alerts.map((a) =>
        `<li>${a.RoadClosedFlag ? '<span class="tag closed">Closed</span>' : ''}<span class="tag">${esc(a.Road || '')} ${esc(a.RoadDirection || '')}</span>${esc(a.HeadlineMessage)}
        ${a.LastModifiedDate ? `<span class="small muted"> · ${esc(fmtTime(a.LastModifiedDate))}</span>` : ''}</li>`).join('')}</ul>`);
      cm.features.slice(0, 8).forEach((f) => cams.push({ title: f.attributes.CameraTitle, url: f.attributes.ImageURL, src: 'WSDOT' }));
    } catch {}
  }

  // British Columbia (DriveBC Open511)
  if (inBC(p)) {
    try {
      const d = 0.6;
      const r = await getJSON(`https://api.open511.gov.bc.ca/events?status=ACTIVE&limit=30&bbox=${p.lon - d},${p.lat - d},${p.lon + d},${p.lat + d}`);
      const ev = r.events.sort((a, b) => ['MAJOR', 'MODERATE', 'MINOR', 'UNKNOWN'].indexOf(a.severity) - ['MAJOR', 'MODERATE', 'MINOR', 'UNKNOWN'].indexOf(b.severity)).slice(0, 10);
      const closed = ev.find((e) => (e.roads || []).some((x) => /CLOSED/.test(x.state || '')));
      if (closed && (!verdict || verdict.g < 4)) verdict = { g: 4, text: 'Road closure nearby', sub: `${closed.roads[0].name} · DriveBC` };
      else if (!verdict) verdict = { g: 0, text: ev.length ? `${ev.length} DriveBC event${ev.length > 1 ? 's' : ''} nearby` : 'No DriveBC events nearby', sub: 'No closures reported within about 40 miles · DriveBC' };
      out.push(`<h3 class="small muted">DriveBC events within about 40 miles</h3>${ev.length ? `<ul class="list">${ev.map((e) =>
        `<li><span class="tag ${/CLOSED/.test((e.roads || [])[0]?.state || '') ? 'closed' : ''}">${esc(e.event_type)}</span><b>${esc((e.roads || []).map((x) => x.name).join(', '))}</b>${esc(e.description)}</li>`).join('')}</ul>` : '<p class="muted">No active DriveBC events nearby.</p>'}`);
    } catch { out.push(fail('DriveBC', 'https://www.drivebc.ca/')); }
  }

  // Official road links for wherever this is
  const pt = await nwsPoint(p);
  const st = p.state || pt?.properties?.relativeLocation?.properties?.state || STATES[p.admin1] || PROVINCES[p.admin1] || (inBC(p) && !pt ? 'BC' : null);
  if (st && ROADS_511[st]) links.unshift([ROADS_511[st][0], ROADS_511[st][1]]);
  else if (pt) links.unshift(['US road info by state (FHWA)', 'https://ops.fhwa.dot.gov/trafficinfo/']);

  if (t !== token) return;
  hero.road = verdict; hero.roadDone = true;
  if (!out.length) out.push(`<p>No state DOT pass report is wired up for this spot. ${st && ROADS_511[st] ? `Check <a href="${esc(ROADS_511[st][1])}" target="_blank" rel="noopener">${esc(ROADS_511[st][0])}</a>.` : 'Use the official road links below.'}</p>`);
  set('s-road', out.join(''));
  set('s-cams', cams.length ? `<div class="cams">${cams.slice(0, 9).map((c) => {
    const u = `${c.url}${c.url.includes('?') ? '&' : '?'}t=${Math.floor(Date.now() / 120e3)}`;
    return `<figure><a href="${esc(u)}" target="_blank" rel="noopener"><img loading="lazy" src="${esc(u)}" alt="${esc(c.title)}"></a><figcaption>${esc(c.title)} <span class="muted">· ${esc(c.src)}</span></figcaption></figure>`;
  }).join('')}</div>` : '<p class="muted">No DOT cameras found near this spot.</p>');
  roadLinks = links;
  drawLinks();
  drawHero();
}

// ---------- NWS: alerts, forecast, discussion ----------
async function loadNWS(p, t) {
  const pt = await nwsPoint(p);
  if (t !== token) return;
  if (!pt) {
    const msg = '<p class="muted">The US National Weather Service only covers the United States. The model comparison above still works here.</p>';
    set('s-alerts', inBC(p) || p.lat > 41.6 ? `${msg}<p><a href="https://weather.gc.ca/" target="_blank" rel="noopener">Environment Canada alerts</a></p>` : msg);
    set('s-fcst', msg); set('s-afd', '<p class="muted">Not available outside the US.</p>');
    hero.alerts = []; drawHero();
    return;
  }
  const pr = pt.properties;
  nwsLink = `https://forecast.weather.gov/MapClick.php?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}`;
  drawLinks();

  getJSON(`https://api.weather.gov/alerts/active?point=${p.lat.toFixed(4)},${p.lon.toFixed(4)}`).then((d) => {
    if (t !== token) return;
    const a = d.features.map((f) => f.properties);
    hero.alerts = a.map((x) => x.event); drawHero();
    set('s-alerts', a.length ? a.map((x) => `<div class="alert ${/Severe|Extreme/.test(x.severity) ? 'sev' : ''}">
      <h3>${esc(x.event)}</h3><p class="small muted">Until ${esc(x.ends || x.expires ? fmtTime(x.ends || x.expires) : 'further notice')} · ${esc(x.senderName)}</p>
      <details><summary>${esc((x.headline || '').slice(0, 140))}</summary><pre>${esc(x.description)}${x.instruction ? `\n\n${esc(x.instruction)}` : ''}</pre></details></div>`).join('')
      : '<p>No active weather alerts for this spot.</p>');
  }).catch(() => set('s-alerts', fail('NWS alerts', 'https://alerts.weather.gov/')));

  getJSON(pr.forecast).then((d) => {
    if (t !== token) return;
    const ps = d.properties.periods.slice(0, 7);
    const el = d.properties.elevation?.value;
    set('s-fcst', `<p class="small muted">For the ${esc(el ? `${ft(el).toLocaleString()} ft` : '')} forecast grid near ${esc(pr.relativeLocation?.properties?.city || '')}, issued ${esc(fmtTime(d.properties.updateTime || d.properties.generatedAt))}</p>
      <ul class="periods">${ps.map((x) => `<li><span class="t">${esc(x.temperature)}°</span><b>${esc(x.name)}</b> · ${esc(x.shortForecast)}<br><span class="small">${esc(x.detailedForecast)}</span></li>`).join('')}</ul>`);
  }).catch(() => set('s-fcst', fail('the NWS forecast', nwsLink)));

  getJSON(`https://api.weather.gov/products/types/AFD/locations/${pr.gridId}`).then(async (d) => {
    const id = d['@graph']?.[0]?.id;
    if (!id) throw new Error('none');
    const prod = await getJSON(`https://api.weather.gov/products/${id}`);
    if (t !== token) return;
    const txt = prod.productText || '';
    set('s-afd', `<p class="small">Human forecasters at the NWS ${esc(pr.gridId)} office explain their reasoning here: what the models show, where they disagree and how sure they are. Issued ${esc(fmtTime(prod.issuanceTime))}.</p>
      <details><summary>Read the discussion</summary><pre class="afd">${esc(txt.replace(/^[\s\S]*?(\.(SYNOPSIS|KEY MESSAGES|UPDATE|DISCUSSION))/, '$1'))}</pre></details>`);
  }).catch(() => set('s-afd', fail('the forecaster discussion')));
}

// ---------- Open-Meteo: model comparison + freezing level + current ----------
async function loadModels(p, t) {
  const base = `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}${p.elevFt ? `&elevation=${Math.round(p.elevFt / 3.28084)}` : ''}&timezone=auto&temperature_unit=fahrenheit&precipitation_unit=inch&wind_speed_unit=mph`;
  const multi = getJSON(`${base}&forecast_days=7&daily=snowfall_sum,precipitation_sum,temperature_2m_max,temperature_2m_min&models=${MODELS.map((m) => m.k).join(',')}`);
  const best = getJSON(`${base}&forecast_days=7&current=temperature_2m,weather_code,wind_speed_10m,wind_gusts_10m&hourly=freezing_level_height`);

  best.then((d) => {
    if (t !== token) return;
    if (!p.elevFt && d.elevation != null) hero.elevFt = ft(d.elevation);
    const wx = [WMO[d.current.weather_code], d.current.wind_gusts_10m ? `gusts ${Math.round(d.current.wind_gusts_10m)} mph` : ''].filter(Boolean).join(', ');
    if (hero.temp == null) { hero.temp = d.current.temperature_2m; hero.tempSrc = 'model estimate'; hero.wx = wx; }
    else hero.model = wx;
    drawHero();
    // freezing level by day
    const elevFt = p.elevFt || ft(d.elevation || 0);
    const days = {};
    d.hourly.time.forEach((tm, i) => {
      const v = d.hourly.freezing_level_height[i];
      if (v == null) return;
      const k = tm.slice(0, 10);
      (days[k] ||= []).push(ft(v));
    });
    const rows = Object.entries(days).slice(0, 7);
    const maxScale = Math.max(elevFt + 3000, ...rows.map(([, v]) => Math.max(...v))) * 1.05;
    set('s-level', `<p class="small">The bar shows each day's lowest to highest freezing level; the black line is this spot (${elevFt.toLocaleString()} ft). Snow usually reaches about 1,000 ft below the freezing level, so when the bar dips near or under the line, expect snow on the road.</p>
      <div class="fl">${rows.map(([k, v]) => {
        const lo = Math.min(...v), hi = Math.max(...v);
        return `<div class="row"><b>${esc(fmtDay(k))}</b><div class="track" aria-label="${esc(`${lo} to ${hi} ft`)}"><i style="left:${(lo / maxScale) * 100}%;width:${Math.max(1, ((hi - lo) / maxScale) * 100)}%"></i><b style="left:${(elevFt / maxScale) * 100}%"></b></div><span class="r">${esc(lo.toLocaleString())}–${esc(hi.toLocaleString())} ft</span></div>`;
      }).join('')}</div>`);
  }).catch((e) => set('s-level', fail('Open-Meteo', 'https://open-meteo.com/')));

  try {
    const d = await multi;
    if (t !== token) return;
    const days = d.daily.time;
    const val = (m, i) => d.daily[`snowfall_sum_${m.k}`]?.[i];
    const have = MODELS.filter((m) => d.daily[`snowfall_sum_${m.k}`]?.some((v) => v != null));
    const maxDay = Math.max(1, ...days.flatMap((_, i) => have.map((m) => val(m, i) || 0)));
    const totals = have.map((m) => days.reduce((s, _, i) => s + (val(m, i) || 0), 0));
    const lo = Math.min(...totals), hi = Math.max(...totals);
    const three = have.map((m) => [0, 1, 2].reduce((s, i) => s + (val(m, i) || 0), 0));
    let verdict;
    if (hi < 1) verdict = 'Little or no snow in the next 7 days, all models agree.';
    else if (hi - lo <= Math.max(2, hi * 0.35)) verdict = `Models agree: about ${Math.round(lo)}–${Math.round(hi)} in over 7 days.`;
    else verdict = `Models disagree: ${Math.round(lo)} to ${Math.round(hi)} in over 7 days. Treat the forecast as uncertain.`;
    const cell = (v, m) => `<td><div class="cell"><div class="barbox"><i style="width:${((v || 0) / maxDay) * 100}%;background:var(--${m.c})"></i></div><span class="n">${num(v, v >= 10 ? 0 : 1)}</span></div></td>`;
    set('s-snow', `<p class="verdict">${esc(verdict)}</p>
      <p class="small muted">Next 3 days: ${have.map((m, i) => `${esc(m.n)} ${num(three[i], 1)} in`).join(' · ')}</p>
      <div class="scroll"><table class="mt"><thead><tr><th>Day</th>${have.map((m) => `<th class="th-${m.c}">${esc(m.n)}</th>`).join('')}<th class="hl" style="text-align:right">High / low</th></tr></thead><tbody>
      ${days.map((dy, i) => {
        const hiT = have.map((m) => d.daily[`temperature_2m_max_${m.k}`]?.[i]).filter((x) => x != null);
        const loT = have.map((m) => d.daily[`temperature_2m_min_${m.k}`]?.[i]).filter((x) => x != null);
        const avg = (a) => (a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : '–');
        return `<tr><td>${esc(fmtDay(dy))}</td>${have.map((m) => cell(val(m, i), m)).join('')}<td class="rng hl">${avg(hiT)}° / ${avg(loT)}°</td></tr>`;
      }).join('')}
      <tr class="tot"><td>7 days</td>${have.map((m, i) => `<td><span class="n">${num(totals[i], 0)} in</span></td>`).join('')}<td class="hl"></td></tr>
      </tbody></table></div>
      <p class="small muted">Snowfall in inches from four independent global forecast models (via Open-Meteo)${p.elevFt ? `, adjusted to ${p.elevFt.toLocaleString()} ft` : ''}. Temperatures are the models' average. Snow totals in the mountains often differ by 2× between models; where they agree, trust the forecast more.</p>`);
  } catch (e) {
    set('s-snow', fail('the forecast models (Open-Meteo)', 'https://open-meteo.com/'));
  }
}

// ---------- avalanche ----------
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
const DCOL = ['#9aa3a0', '#55b64f', '#fff300', '#f7941e', '#ed1c24', '#231f20'];
const DINK = ['#111', '#fff', '#111', '#111', '#fff', '#fff'];

async function loadAvy(p, t) {
  try {
    const d = await avyLayer();
    const polysOf = (g) => (!g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);
    let f = d.features.find((f) => polysOf(f.geometry).some((rings) => inPoly(p.lon, p.lat, rings)));
    let away = 0;
    if (!f) { // just outside every zone (e.g. Willamette Pass): use the nearest zone within 20 km, and say so
      let min = 20;
      for (const z of d.features) for (const rings of polysOf(z.geometry)) for (const r of rings) for (let i = 0; i < r.length; i += 3) {
        const k = km(p.lat, p.lon, r[i][1], r[i][0]);
        if (k < min) { min = k; f = z; }
      }
      away = f ? Math.round(min * 0.621) : 0;
    }
    if (f) {
      const a = f.properties;
      const lv = Math.max(0, Math.min(5, a.danger_level || 0));
      if (t !== token) return;
      avyLink = [a.center || 'Avalanche center', a.link || a.center_link];
      drawLinks();
      set('s-avy', `<div class="avy"><div class="lvl" style="background:${DCOL[lv]};color:${DINK[lv]}"><b>${lv || '–'}</b></div><div>
        <p style="margin:0;font-size:20px;font-weight:800">${esc(a.off_season ? 'Off season' : DANGER[lv])}</p>
        <p class="small muted" style="margin:0">${esc(a.name)} · ${esc(a.center)}</p>
        ${away ? `<p class="small"><b>This spot is just outside the zone</b>, about ${esc(away)} mi from its edge. Use it as a rough guide only.</p>` : ''}
        ${a.travel_advice ? `<p class="small">${esc(a.travel_advice)}</p>` : ''}
        <a href="${esc(a.link || a.center_link)}" target="_blank" rel="noopener">Full forecast</a></div></div>
        <p class="small muted">This is the highest danger for the zone. It matters if you leave the road (backcountry, snowshoeing, sno-parks), not for driving the pass itself.</p>`);
      return;
    }
  } catch {}
  if (p.lat > 48.3) {
    try {
      const d = await getJSON(`https://api.avalanche.ca/forecasts/en/products/point?lat=${p.lat}&long=${p.lon}`);
      if (t !== token) return;
      const r = d.report, today = r.dangerRatings?.[0];
      const band = (k) => today?.ratings?.[k];
      const lvl = (b) => ({ low: 1, moderate: 2, considerable: 3, high: 4, extreme: 5 }[b?.rating?.value] || 0);
      const top = Math.max(...['alp', 'tln', 'btl'].map((k) => lvl(band(k))));
      avyLink = ['Avalanche Canada', d.url]; drawLinks();
      set('s-avy', `<div class="avy"><div class="lvl" style="background:${DCOL[top]};color:${DINK[top]}"><b>${top || '–'}</b></div><div>
        <p style="margin:0;font-size:20px;font-weight:800">${esc(DANGER[top])} <span class="small muted">${esc(today?.date?.display || '')}</span></p>
        <p class="small muted" style="margin:0">${esc(r.title)} · Avalanche Canada</p>
        <div class="bands">${['alp', 'tln', 'btl'].map((k) => band(k) ? `<div><i style="background:${DCOL[lvl(band(k))]}"></i>${esc(band(k).display)}: ${esc(band(k).rating.display)}</div>` : '').join('')}</div>
        <a href="${esc(d.url)}" target="_blank" rel="noopener">Full forecast</a></div></div>`);
      return;
    } catch {}
  }
  if (t === token) set('s-avy', '<p class="muted">No avalanche forecast covers this spot.</p>');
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
function show(p) {
  current = p;
  const t = ++token;
  hero = {}; roadLinks = []; nwsLink = null; avyLink = null;
  document.title = `${p.name} · Pass Report`;
  drawChips(); drawHero(); drawLinks();
  for (const id of ['s-road', 's-alerts', 's-avy', 's-snow', 's-level', 's-fcst', 's-cams', 's-afd']) set(id, '<p class="loading">Loading</p>');
  $('#refresh').classList.add('spin');
  Promise.allSettled([loadRoads(p, t), loadNWS(p, t), loadModels(p, t), loadAvy(p, t)]).then(() => {
    if (t !== token) return;
    $('#refresh').classList.remove('spin');
    $('#updated').textContent = `Last refreshed ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Refreshes every 10 minutes while open.`;
  });
  store.set('rw.current', p.id);
}

function route() {
  const p = placeFromHash() || PRESETS.find((x) => x.id === store.get('rw.current', '')) || extra[store.get('rw.current', '')] || allPlaces()[0] || PRESETS[0];
  show(p);
}

// ---------- search ----------
let sTimer = null, sResults = [];
const res = $('#results');
async function search(q) {
  const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (m) {
    sResults = [{ id: `@${(+m[1]).toFixed(4)},${(+m[2]).toFixed(4)}`, name: `${(+m[1]).toFixed(3)}, ${(+m[2]).toFixed(3)}`, sub: 'Coordinates', lat: +m[1], lon: +m[2] }];
  } else {
    if (q.trim().length < 2) { res.hidden = true; return; }
    try {
      const d = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q.trim())}&count=8&language=en&format=json`);
      sResults = (d.results || []).map((r) => ({
        id: `g${r.id}`, name: r.name, sub: [r.admin1, r.country].filter(Boolean).join(', '),
        lat: r.latitude, lon: r.longitude, elevFt: r.elevation != null ? ft(r.elevation) : undefined, admin1: r.admin1, cc: r.country_code,
      }));
    } catch { sResults = []; res.innerHTML = '<li class="muted" style="padding:10px">Search is unavailable right now.</li>'; res.hidden = false; return; }
  }
  res.innerHTML = sResults.length ? sResults.map((r, i) => `<li><button type="button" data-i="${i}">${esc(r.name)}<small>${esc(r.sub)}${r.elevFt ? ` · ${r.elevFt.toLocaleString()} ft` : ''}</small></button></li>`).join('')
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

$('#refresh').addEventListener('click', () => { for (const k in cache) delete cache[k]; if (current) show(current); });
addEventListener('hashchange', route);
setInterval(() => { if (document.visibilityState === 'visible' && current) { for (const k of ['or', 'wa']) delete cache[k]; show(current); } }, 10 * 60e3);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && current && cache.or && Date.now() - cache.or.t > 10 * 60e3) { for (const k in cache) delete cache[k]; show(current); }
});

const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
if (ios && !navigator.standalone) $('#install').hidden = false;

route();
}
