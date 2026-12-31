// Copies all of British Columbia's road reports and closures (DriveBC, Open511) in one go: site/data/bc-roads.json { at, events }.
// The rating job used to ask DriveBC once per place and got refused partway (HTTP 429), which rated snowy roads as "no report".
// Phones and computers still ask DriveBC directly and use this copy when it refuses them.
import { writeFile } from 'node:fs/promises';
const OUT = new URL('../site/data/bc-roads.json', import.meta.url), LIVE = 'https://cproden01.github.io/pass-report/data/bc-roads.json';
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
const get = async (u) => { const r = await fetch(u, { headers: { 'User-Agent': 'PassReport (github.com/cproden01/pass-report)' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
const again = async (u) => { for (let i = 0; ; i++) { try { return await get(u); } catch (e) { if (i >= 3) throw e; await wait([3, 10, 25][i]); } } };
const round = (c) => (Array.isArray(c) ? c.map(round) : Math.round(c * 1e4) / 1e4);
try {
  const all = [];
  for (let offset = 0; offset < 3000; offset += 500) { const d = await again(`https://api.open511.gov.bc.ca/events?format=json&status=ACTIVE&limit=500&offset=${offset}`); all.push(...(d.events || [])); if ((d.events || []).length < 500) break; }
  if (all.length < 6) throw new Error(`only ${all.length} events`);
  const events = all.map((e) => ({ id: e.id, event_type: e.event_type, severity: e.severity, updated: e.updated, description: e.description, schedule: e.schedule, geography: e.geography && { type: e.geography.type, coordinates: round(e.geography.coordinates) }, roads: (e.roads || []).map((r) => ({ name: r.name, state: r.state })) }));
  await writeFile(OUT, JSON.stringify({ at: Date.now(), events }));
  console.log(`drivebc: ${events.length} events, ${events.filter((e) => e.event_type === 'ROAD_CONDITION').length} crew road reports`);
} catch (e) { // keep the copy that is live now: the app checks its age
  console.log(`drivebc: could not read DriveBC (${e.message}), keeping the last copy`);
  try { await writeFile(OUT, JSON.stringify(await get(LIVE))); } catch (x) { console.log(`drivebc: no last copy either (${x.message})`); }
}
