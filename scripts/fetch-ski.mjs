// Official snow reports from the ski areas at the app's passes, read from each resort's own site.
// Writes site/data/ski.json. Each resort is parsed on its own, so one site changing its layout breaks only that one.
// "seen" is when these exact numbers first appeared (kept from the last run), for reports that carry no date of their own.
import { writeFileSync } from 'node:fs';

const OUT = new URL('../site/data/ski.json', import.meta.url);
const UA = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15 PassReport' };
const get = async (u, json) => { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`${r.status} ${u}`); return json ? r.json() : r.text(); };
const text = (h) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&#8243;|&#8221;|&rdquo;|″|”/g, '"').replace(/&#8217;|&rsquo;|’/g, "'").replace(/&amp;/g, '&').replace(/&nbsp;|&#160;/g, ' ').replace(/&#\d+;/g, ' ').replace(/\s+/g, ' ');
const num = (s) => (s == null || s === '' ? null : Number.isFinite(+s) ? +s : null);
const MON = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };
// a Pacific-time wall clock to UTC ms (PST/PDT picked by trying both)
const pacific = (y, mo, d, h = 12, mi = 0) => { for (const off of [8, 7]) { const t = Date.UTC(y, mo, d, h + off, mi); const hh = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(t); if (hh === h) return t; } return Date.UTC(y, mo, d, h + 8, mi); };

const RESORTS = [
  { id: 'hoodoo', name: 'Hoodoo', place: 'hoodoo', url: 'https://skihoodoo.com/the-mountain/mountain-lift-status/', async read() {
    const t = text(await get(this.url));
    const dm = t.match(/Conditions report for [^,]*?,?\s*[A-Za-z]+,?\s+([A-Za-z]+) (\d{1,2}), (\d{4})/i);
    const ns = t.match(/New Snow:\s*(.{0,160}?)(?:Snow Forecast|Forecast|Temperature|$)/i)?.[1]?.trim() || '';
    const n24 = /no new snow|none/i.test(ns) ? 0 : num(ns.match(/(\d+(?:\.\d+)?)\s*(?:-|to)?\s*(?:\d+\s*)?(?:inch|"|in\b)/i)?.[1]);
    return { base: num(t.match(/Base:\s*(\d+)/i)?.[1]), new24: n24, newText: ns.slice(0, 140),
      at: dm ? pacific(+dm[3], MON[dm[1].toLowerCase()], +dm[2], 7) : null, atText: dm ? 'morning report' : null };
  } },
  { id: 'timberline', name: 'Timberline', place: 'mthood', url: 'https://timberlinelodge.com/conditions', async read() {
    const t = text(await get(this.url));
    const v = (re) => num(t.match(re)?.[1]);
    const dm = t.match(/Updated ([A-Za-z]+) (\d{1,2}), (\d{1,2}):(\d{2})\s*(am|pm)/i);
    let at = null;
    if (dm) { const now = new Date(), mo = MON[dm[1].toLowerCase()], y = mo > now.getUTCMonth() + 1 ? now.getUTCFullYear() - 1 : now.getUTCFullYear(); let h = +dm[3] % 12; if (/pm/i.test(dm[5])) h += 12; at = pacific(y, mo, +dm[2], h, +dm[4]); }
    return { since5am: v(/(\d+(?:\.\d+)?)\s*"\s*Since 5am/i), new24: v(/(\d+(?:\.\d+)?)\s*"\s*24 Hours/i), new72: v(/(\d+(?:\.\d+)?)\s*"\s*72 Hours/i),
      base: v(/(\d+(?:\.\d+)?)\s*"\s*Base Depth/i), baseAt: "6,000 ft", season: v(/(\d+(?:\.\d+)?)\s*"\s*Season Total/i), at };
  } },
  { id: 'willamette', name: 'Willamette Pass Resort', place: 'willamette', url: 'https://www.willamettepass.ski/weather-conditions-webcams', async read() {
    const t = text(await get(this.url));
    const v = (re) => num(t.match(re)?.[1]);
    const lifts = t.match(/(\d+)\s*\/\s*(\d+)\s*Lifts Open/i);
    const note = t.match(/Today'?s Report\s*(.{0,600}?)(?:Friendly reminder|Visit our|$)/i)?.[1]?.split(/(?<=[.!?])\s+(?=[A-Z])/).find((x) => /\b(picked up|fresh snow|new snow|overnight|inches)\b/i.test(x))?.trim() || '';
    return { new24: v(/(\d+(?:\.\d+)?)\s*"\s*24 Hr/i), new48: v(/(\d+(?:\.\d+)?)\s*"\s*48 Hr/i), new7d: v(/(\d+(?:\.\d+)?)\s*"\s*7 Day/i),
      base: v(/(\d+(?:\.\d+)?)\s*"\s*Base Depth/i), season: v(/(\d+(?:\.\d+)?)\s*"\s*Season Total/i), lifts: lifts ? `${lifts[1]} of ${lifts[2]}` : null, newText: note.slice(0, 160), at: null };
  } },
  { id: 'summit', name: 'Summit at Snoqualmie', place: 'snoqualmie', url: 'https://www.summitatsnoqualmie.com/conditions', async read() {
    const d = await get('https://www.summitatsnoqualmie.com/api/reportpal?resortName=ss&useReportPal=true', true);
    const locs = d.currentConditions?.resortLocations?.location || [];
    const L = locs.find((l) => l.name === 'Summit West') || locs[0];
    const n = (o) => num(o?.inches);
    const r = d.currentConditions?.resortwide || {};
    return { since5am: n(L?.snowSince5am), new24: n(L?.snow24Hours), new48: n(L?.snow48Hours), new7d: n(L?.snow7Days), base: n(L?.base), season: n(L?.snowSeasonTotal), baseAt: L?.name,
      lifts: r.numLiftsTotal ? `${r.numLiftsOpen} of ${r.numLiftsTotal}` : null, at: Date.parse(d.updated) || null,
      areas: locs.filter((l) => l.name !== 'Nordic').map((l) => ({ name: l.name, new24: n(l.snow24Hours), base: n(l.base) })) };
  } },
];

let prev = {};
try { prev = Object.fromEntries((await get('https://cproden01.github.io/pass-report/data/ski.json', true)).resorts.map((r) => [r.id, r])); } catch {}
const now = Date.now(), resorts = [], errors = [];
for (const r of RESORTS) {
  try {
    const x = await r.read();
    if (x.base == null && x.new24 == null) throw new Error('no numbers found (the page layout may have changed)');
    const sig = JSON.stringify([x.new24, x.new48, x.new72, x.new7d, x.base, x.season, x.newText]), p = prev[r.id];
    resorts.push({ id: r.id, name: r.name, place: r.place, url: r.url, ...x, sig, seen: p && p.sig === sig ? p.seen : now });
  } catch (e) {
    errors.push(`${r.name}: ${e.message}`);
    if (prev[r.id]) resorts.push({ ...prev[r.id], stale: true });
  }
}
writeFileSync(OUT, JSON.stringify({ fetched: now, resorts, errors }));
console.log(`ski: ${resorts.length} resorts`, errors.length ? errors : '', resorts.map((r) => `${r.id} 24h=${r.new24} base=${r.base}`).join(' | '));
