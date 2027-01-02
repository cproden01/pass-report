// the site served from this folder, and a browser to open it in (used by the jobs that run the app itself)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium, webkit } from 'playwright-core';

const TYPES = { js: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json', svg: 'image/svg+xml', png: 'image/png' };
export async function serve(SITE = new URL('../site/', import.meta.url)) {
  const srv = createServer(async (q, r) => {
    const path = decodeURIComponent(new URL(q.url, 'http://x').pathname).slice(1) || 'index.html';
    try { if (path.includes('..')) throw 0; const b = await readFile(new URL(path, SITE)); r.writeHead(200, { 'content-type': TYPES[path.split('.').pop()] || 'application/octet-stream' }); r.end(b); } catch { r.writeHead(404); r.end(); }
  }).listen(0, '127.0.0.1');
  await new Promise((ok) => srv.once('listening', ok));
  return { home: `http://127.0.0.1:${srv.address().port}/`, close: () => srv.close() };
}
// BROWSER=webkit: the engine Safari is built on (iPhone, iPad and Mac)
export const chrome = () => process.env.BROWSER === 'webkit' ? webkit.launch() : chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });
