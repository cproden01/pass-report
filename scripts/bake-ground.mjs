// Saves one shaded picture of the ground (USGS 3DEP, laser scans where they exist) for each US ski area,
// so the 3D map doesn't have to wait for the USGS server. Usage: node scripts/bake-ground.mjs homes.json
// homes.json: [{name, at:[lon,lat], light}] from the 3D page's own starting views.
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
const dir = new URL('../site/data/fine/', import.meta.url), F = 4200, list = JSON.parse(await readFile(process.argv[2])); await mkdir(dir, { recursive: true });
const merc = ([lon, lat]) => [lon * 111319.49, Math.log(Math.tan(((45 + lat / 2) * Math.PI) / 180)) * 6378137], out = [];
const one = async (h) => {
  const file = `${h.name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '')}.jpg`, [x, y] = merc(h.at), u = new URL(file, dir);
  if (await stat(u).then((s) => s.size > 9000, () => false)) { out.push({ at: h.at, light: h.light, file }); return; }
  const rule = JSON.stringify({ rasterFunction: 'Hillshade', rasterFunctionArguments: { Azimuth: h.light, Altitude: 45, ZFactor: 1 } });
  for (let i = 0; i < 4; i++) try {
    const r = await fetch(`https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?bbox=${[x - F, y - F, x + F, y + F].map(Math.round)}&bboxSR=3857&imageSR=3857&size=1600,1600&format=jpg&f=image&renderingRule=${encodeURIComponent(rule)}`, { signal: AbortSignal.timeout(90000) }), b = Buffer.from(await r.arrayBuffer());
    if (r.ok && b[0] === 255 && b.length > 9000) { await writeFile(u, b); out.push({ at: h.at, light: h.light, file }); console.log(h.name, b.length >> 10, 'KB'); return; }
    if (r.ok && b.length <= 9000) { console.log(h.name, 'blank (outside the US)'); return; }
    console.log(h.name, r.status, b.length);
  } catch (e) { console.log(h.name, e.name); }
  console.log(h.name, 'FAILED');
};
const q = list.slice(); await Promise.all(Array.from({ length: 3 }, async () => { while (q.length) await one(q.shift()); }));
await writeFile(new URL('index.json', dir), JSON.stringify(out.sort((a, b) => a.file.localeCompare(b.file)))); console.log(out.length, 'saved');
