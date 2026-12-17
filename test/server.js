// Local test server with an in-memory store that mimics Netlify Blobs conditional writes.
import http from 'node:http'; import fs from 'node:fs'; import { makeApp } from '../netlify/lib/app.js';
let rec = null, n = 0;
const store = {
  async getWithMetadata() { return rec && { data: JSON.parse(rec.json), etag: rec.etag }; },
  async setJSON(k, v, o = {}) { await 0; if ((o.onlyIfNew && rec) || (o.onlyIfMatch && o.onlyIfMatch !== rec?.etag)) return { modified: false }; rec = { json: JSON.stringify(v), etag: String(++n) }; return { modified: true }; },
};
export const app = makeApp({ store, adminPin: 'test-admin-1', push: null });
export const server = http.createServer(async (q, s) => {
  if (q.url === '/api') { const c = []; for await (const x of q) c.push(x);
    const r = await app(new Request('http://localhost/api', { method: q.method, headers: q.headers, body: Buffer.concat(c) }));
    const h = Object.fromEntries(r.headers); s.writeHead(r.status, h); return s.end(await r.text()); }
  const f = 'public' + (q.url === '/' ? '/index.html' : q.url);
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); s.end(fs.readFileSync(f));
});
