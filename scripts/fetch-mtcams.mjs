// The ski areas' own live cameras, read from each resort's public camera page: site/data/mtcams.json.
// Streams get a new address when a resort restarts them, so the pages are read again at every update.
// { at, errors, resorts: [{ id, name, lat, lon, page, cams: [{ n, src, play?, pic?, img?, photoAt? }] }] }
//   play = a live video player, opened on tap; pic = a small picture from it, kept only while that picture is really changing
//   (some resorts put up a title card or a promo photo, which must not pass for the view right now); img = a still photo camera
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const OUT = new URL('../site/data/mtcams.json', import.meta.url), LIVE = 'https://cproden01.github.io/pass-report/data/mtcams.json';
const UA = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15 PassReport' };
const ask = (u, o = {}) => fetch(u, { headers: UA, signal: AbortSignal.timeout(20000), ...o });
const page = async (u) => { const r = await ask(u); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); };
const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#8217;|&rsquo;/g, '’').replace(/&#822[01];|&[lr]dquo;/g, '"').replace(/&#\d+;|&\w+;/g, ' ').replace(/\s+/g, ' ').trim();
const attr = (tag, a) => new RegExp(`\\s${a}="([^"]*)"`, 'i').exec(tag)?.[1]?.replace(/&#0?38;|&amp;/g, '&');
const once = (list, key) => [...new Map(list.filter((x) => key(x)).map((x) => [key(x), x])).values()];

// YouTube players on a page, directly or through CamStreamer (whose links lead to the stream's current address)
async function streams(html, strip, useTitle) {
  const tags = [...html.matchAll(/<iframe[^>]*>/gi)].map((m) => ({ u: [attr(m[0], 'data-lazy-src'), attr(m[0], 'src')].find((x) => /camstreamer\.com\/embed|youtube\.com\/embed/.test(x || '')), t: attr(m[0], 'title') }));
  const out = [];
  for (const x of once(tags, (y) => y.u?.replace(/\?.*/, ''))) {
    let u = x.u; if (/camstreamer/.test(u)) u = (await ask(u, { redirect: 'manual' })).headers.get('location') || '';
    const id = /youtube\.com\/embed\/([\w-]{11})/.exec(u)?.[1]; if (!id) continue;
    const o = await ask(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`); // not found = taken down
    if (o.status === 404 || o.status === 401 || o.status === 403) continue;
    const title = o.ok ? (await o.json()).title : '', n = ((useTitle ? x.t : '') || title || x.t || 'Camera').replace(strip, '').trim();
    out.push({ n, src: 'live video', play: `https://www.youtube.com/embed/${id}?autoplay=1&mute=1&playsinline=1&rel=0`, pic: `https://i.ytimg.com/vi/${id}/hqdefault_live.jpg` });
  }
  return out;
}
// Brownrice players, with the heading or title they stand under
const brownrice = (list) => once(list, (x) => x.id).map(({ id, n }) => ({ n, src: 'live video', play: `https://player.brownrice.com/embed/${id}`, pic: `https://player.brownrice.com/snapshot/${id}` }));
const order = (list, re) => [...list].sort((a, b) => re.findIndex((r) => r.test(a.n)) - re.findIndex((r) => r.test(b.n)));

const RESORTS = [
  { id: 'willamette', name: 'Willamette Pass Resort', lat: 43.5966, lon: -122.0336, page: 'https://www.willamettepass.ski/weather-conditions-webcams/webcams/', min: 1,
    read: (h) => streams(h, /^Willamette Pass( Resort)?\s*-?\s*/i) },
  { id: 'summit', name: 'The Summit at Snoqualmie', lat: 47.4245, lon: -121.4137, page: 'https://www.summitatsnoqualmie.com/webcams', min: 3,
    read: async (h) => [...order(await streams(h, /^Summit (?=Central|West|East)/i, true), [/^Central Base/, /^Central/, /^East|Hyak/, /^West/, /Silver Fir/, /Alpental Base/, /Alpental Mid/, /./]),
      // the resort has no camera of its own at Hyak (Summit East): WSDOT's are next to it
      { n: 'Hyak airstrip, looking east', src: 'WSDOT', img: 'https://images.wsdot.wa.gov/airports/hyakeast.jpg' }, { n: 'Hyak airstrip, looking west-northwest', src: 'WSDOT', img: 'https://images.wsdot.wa.gov/airports/hyakwnw.jpg' },
      { n: 'Hyak Hill, I-90', src: 'WSDOT', img: 'https://images.wsdot.wa.gov/sc/090vc05450.jpg' }] },
  { id: 'timberline', name: 'Timberline Lodge', lat: 45.3311, lon: -121.711, page: 'https://timberlinelodge.com/webcams/', min: 3,
    read: (h) => [...h.matchAll(/<img[^>]*src="(\/snowcameras\/[\w.-]+)[^"]*"[^>]*alt="Live Feed: ([^"]+)"/gi)].map((m) => ({ n: plain(m[2]).replace(/ Camera$/, ''), src: 'photo', img: `https://timberlinelodge.com${m[1]}` })) },
  { id: 'skibowl', name: 'Mt Hood Skibowl', lat: 45.302, lon: -121.773, page: 'https://skibowl.com/#live-camera', min: 0 }, // players without names, on its page only
  { id: 'hoodoo', name: 'Hoodoo', lat: 44.4087, lon: -121.8706, page: 'https://hoodoo.com/the-mountain/webcams/', min: 3,
    read: (h) => [...h.matchAll(/<img[^>]*src="(https:\/\/santiampsp\.org\/wx\/[\w.-]+)"[^>]*>((?:\s|<[^>]+>)*)([^<]{3,90})/gi)].map((m) => ({ n: plain(m[3]).replace(/^Hoodoo (?=Parking|Summit)/, ''), src: 'photo', img: m[1] })) },
  { id: 'bachelor', name: 'Mt Bachelor', lat: 44.0017, lon: -121.6786, page: 'https://www.mtbachelor.com/the-mountain/webcams/', min: 2,
    read: (h) => streams(h, /^Mt\.? Bachelor\s*-?\s*/i) },
  { id: 'ashland', name: 'Mt Ashland', lat: 42.0844, lon: -122.7075, page: 'https://www.mtashland.com/webcams/', min: 1,
    read: (h) => brownrice([...h.matchAll(/<iframe[^>]*player\.brownrice\.com\/embed\/(\w+)[^>]*>/gi)].map((m) => ({ id: m[1], n: plain([...h.slice(0, m.index).matchAll(/<h\d[^>]*>([\s\S]*?)<\/h\d>/gi)].filter((x) => /\bcam\b/i.test(x[1])).pop()?.[1] || 'Camera').replace(/ Cam$/, '') }))) },
  { id: 'whitepass', name: 'White Pass', lat: 46.637, lon: -121.391, page: 'https://skiwhitepass.com/mountain-cams', min: 2,
    read: (h) => brownrice([...h.matchAll(/<iframe[^>]*player\.brownrice\.com\/embed\/(\w+)[^>]*>/gi)].map((m) => ({ id: m[1], n: plain(attr(m[0].replace(/\s+/g, ' '), 'title') || 'Camera').replace(/( live)+ camera$/i, '') }))) },
];

const now = Date.now(), errors = [];
let prev = null; try { const r = await ask(LIVE); if (r.ok) prev = await r.json(); } catch {}
const was = Object.fromEntries((prev?.resorts || []).map((r) => [r.id, r])), seenPic = prev?.pics || {}, pics = {};
const resorts = await Promise.all(RESORTS.map(async ({ read, min, ...r }) => {
  if (!read) return { ...r, cams: [] };
  try {
    const cams = await read(await page(r.page)); if (cams.length < min) throw new Error(`only ${cams.length} cameras found`);
    const ok = await Promise.all(cams.map(async (c) => {
      const u = c.pic || c.img;
      try {
        const x = await ask(u); if (!x.ok) { if (c.img && (x.status === 404 || x.status === 410)) return null; throw new Error(`HTTP ${x.status}`); }
        const b = Buffer.from(await x.arrayBuffer()), h = createHash('sha1').update(b).digest('hex').slice(0, 12), p = seenPic[u], mod = Date.parse(x.headers.get('last-modified') || '') || null;
        if (c.img) return { ...c, photoAt: mod || undefined, big: b.length > 1.5e6 || undefined };
        pics[u] = { h, ch: p && p.h !== h ? now : p?.ch || 0 };
      } catch { if (c.pic && seenPic[u]) pics[u] = seenPic[u]; }
      if (c.pic && !(now - (pics[u]?.ch || 0) < 3 * 3600e3)) { const { pic, ...y } = c; return y; } // never seen changing: not a view of right now
      return c;
    }));
    return { ...r, cams: ok.filter(Boolean) };
  } catch (e) { const why = e.name === 'TimeoutError' ? 'no answer in 20 seconds' : e.message; errors.push(`${r.name}: ${why}`); return { ...r, cams: was[r.id]?.cams || [] }; }
}));
writeFileSync(OUT, JSON.stringify({ at: now, errors, pics, resorts }));
console.log(`mountain cameras: ${resorts.map((r) => `${r.id} ${r.cams.length}${r.cams.some((c) => c.pic) ? ` (${r.cams.filter((c) => c.pic).length} with a moving picture)` : ''}`).join(', ')}`, errors.length ? `| problems: ${errors.join('; ')}` : '');
