// Runs EduFlex as an ordinary Node server (for a local test, or hosts like Render, Railway or Fly).
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { handle } from './lib/api.js';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), 'public');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };

export const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/api/')) return handle(req, res);
  let p = decodeURIComponent(new URL(req.url, 'http://local').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(root, path.normalize(p));
  if (!file.startsWith(root)) { res.statusCode = 403; return res.end(); }
  try {
    const body = await fs.readFile(file);
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(body);
  } catch {
    try { await fs.access(file + '.html'); res.setHeader('Content-Type', types['.html']); return res.end(await fs.readFile(file + '.html')); }
    catch { res.statusCode = 404; res.end('Not found'); }
  }
});
if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  const port = Number(process.env.PORT || 3000);
  server.listen(port, () => console.log(`EduFlex running on http://localhost:${port}`));
}
