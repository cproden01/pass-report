// NOAA's daily estimate of snow on the ground (SNODAS, 1/120 degree cells, about half a mile), cut into small
// 2-degree picture tiles the 3D map can read at once. Each pixel is inches of snow: 254 = that much or more, 255 = no data.
// Runs with every site update but downloads only when a newer day is out. Source: NOHRSC via NSIDC, dataset G02158.
import { gunzipSync, deflateSync, crc32 } from 'node:zlib';
import { readFile, writeFile, mkdir, rm, appendFile } from 'node:fs/promises';
const dir = new URL('../site/data/depth/', import.meta.url), N = 240, MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const have = await readFile(new URL('index.json', dir), 'utf8').then((t) => JSON.parse(t).date, () => ''); console.log('have', have || 'nothing');

function png(px) { // 8-bit gray
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const h = Buffer.alloc(13); h.writeUInt32BE(N, 0); h.writeUInt32BE(N, 4); h[8] = 8; const raw = Buffer.alloc(N * (N + 1)); for (let y = 0; y < N; y++) px.copy(raw, y * (N + 1) + 1, y * N, (y + 1) * N);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
for (let back = 0; back < 4; back++) {
  const d = new Date(Date.now() - back * 864e5), day = d.toISOString().slice(0, 10), y = day.slice(0, 4), m = day.slice(5, 7); if (day <= have) break;
  const url = `https://noaadata.apps.nsidc.org/NOAA/G02158/unmasked/${y}/${m}_${MON[m - 1]}/SNODAS_unmasked_${day.replaceAll('-', '')}.tar`;
  const r = await fetch(url, { signal: AbortSignal.timeout(120e3) }).catch((e) => ({ ok: false, status: e.message })); console.log(url, r.status); if (!r.ok) continue;
  const tar = Buffer.from(await r.arrayBuffer()), file = {};
  for (let o = 0; o + 512 <= tar.length;) { const name = tar.toString('latin1', o, o + 100).replace(/\0.*$/s, ''); if (!name) break; const size = parseInt(tar.toString('latin1', o + 124, o + 136), 8); if (/ssmv11036/.test(name)) file[/\.txt/.test(name) ? 'txt' : 'dat'] = tar.subarray(o + 512, o + 512 + size); o += 512 + Math.ceil(size / 512) * 512; }
  if (!file.txt || !file.dat) { console.log('no snow depth file inside'); continue; }
  const txt = gunzipSync(file.txt).toString('latin1'), num = (k) => { const v = parseFloat(txt.match(new RegExp(`${k}:\\s*([-\\d.]+)`, 'i'))?.[1]); if (!Number.isFinite(v)) throw new Error(`header: ${k}`); return v; };
  const W = num('Number of columns'), H = num('Number of rows'), x0 = num('Minimum x-axis coordinate'), x1 = num('Maximum x-axis coordinate'), y0 = num('Minimum y-axis coordinate'), y1 = num('Maximum y-axis coordinate'), none = num('No data value'), unit = num('Data slope') || 1, dat = gunzipSync(file.dat);
  console.log({ W, H, x0, x1, y0, y1, none, unit, units: txt.match(/Data units:\s*(.*)/i)?.[1], bytes: dat.length }); if (dat.length !== W * H * 2 || !/Meters \/ 1000/i.test(txt)) throw new Error('unexpected layout');
  await rm(dir, { recursive: true, force: true }); await mkdir(dir, { recursive: true }); const tiles = {}; let bytes = 0;
  for (let ty = Math.floor((90 - y1) / 2); ty <= Math.floor((90 - y0) / 2); ty++) for (let tx = Math.floor((x0 + 180) / 2); tx <= Math.floor((x1 + 180) / 2); tx++) {
    const px = Buffer.alloc(N * N, 255); let snow = false, any = false;
    for (let j = 0; j < N; j++) { const row = Math.floor((y1 - (90 - ty * 2 - (j + 0.5) / 120)) / ((y1 - y0) / H)); if (row < 0 || row >= H) continue; for (let i = 0; i < N; i++) { const col = Math.floor((tx * 2 - 180 + (i + 0.5) / 120 - x0) / ((x1 - x0) / W)); if (col < 0 || col >= W) continue; const v = dat.readInt16BE((row * W + col) * 2); if (v === none || v < 0) continue; any = true; const inch = v / 25.4; px[j * N + i] = inch < 0.2 ? 0 : Math.min(254, Math.max(1, Math.round(inch))); if (inch >= 0.2) snow = true; } }
    if (!any) continue; tiles[`${tx}_${ty}`] = snow ? 1 : 0; if (snow) { const b = png(px); bytes += b.length; await writeFile(new URL(`${tx}_${ty}.png`, dir), b); }
  }
  await writeFile(new URL('index.json', dir), JSON.stringify({ date: day, tiles })); console.log('saved', day, Object.values(tiles).filter(Boolean).length, 'tiles', Math.round(bytes / 1024), 'KB');
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `date=${day}\n`); break;
}
