import { server } from './server.js'; import assert from 'node:assert/strict'; import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
await new Promise(r => server.listen(8765, r));
const url = 'http://localhost:8765/', b = await chromium.launch(), errs = [];
const page = async (lat) => { const c = await b.newContext({ viewport: { width: 390, height: 844 }, geolocation: { latitude: lat, longitude: 81.1 }, permissions: ['geolocation'] });
  await c.route('https://unpkg.com/**', r => r.fulfill({ path: 'node_modules/leaflet/dist/' + r.request().url().split('/dist/')[1] }));
  await c.route('https://tile.openstreetmap.org/**', r => r.abort());
  const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message)); await p.goto(url); await p.click('#en'); return p; };
const register = async (p, mobile) => { await p.click('[data-w]'); await p.fill('[name=mobile]', mobile); await p.fill('[name=pin]', '1234');
  await p.fill('[name=name]', 'W' + mobile.slice(-1)); await p.fill('[name=area]', 'Test area'); await p.fill('[name=price]', '500'); await p.click('#f button.go'); await p.waitForSelector('#act'); };
const w1 = await page(16.71), w2 = await page(16.72), cu = await page(16.70), ad = await page(16.7);
await register(w1, '9000000001'); await register(w2, '9000000002');
await w1.reload(); await w1.waitForSelector('#act'); console.log('returning worker opens directly: ok');
await ad.click('#gear'); await ad.click('[data-ad]'); await ad.fill('[name=p]', 'test-admin-1'); await ad.click('#f button');
for (let i = 0; i < 2; i++) { await ad.locator('[data-x="1"]').first().click(); await ad.waitForTimeout(500); }
await cu.click('[data-b]'); await cu.waitForSelector('#av:has-text("2 workers")');
await cu.fill('[name=name]', 'Cust'); await cu.fill('[name=mobile]', '9111111111'); await cu.fill('[name=area]', 'Area'); await cu.fill('[name=address]', 'House 1');
await cu.click('#gl'); await cu.waitForSelector('#gl:has-text("added")'); await cu.click('#f button.go'); await cu.waitForSelector('text=Waiting');
for (const w of [w1, w2]) { await w.waitForSelector('[data-a]', { timeout: 12000 }); assert(!(await w.textContent('#app')).includes('House 1')); }
await w1.click('[data-a]'); await w1.waitForSelector('text=My jobs'); assert((await w1.textContent('#app')).includes('House 1'));
await w2.waitForSelector('[data-a]', { state: 'detached', timeout: 12000 });
await cu.waitForSelector('text=Worker accepted', { timeout: 12000 }); await cu.waitForSelector('.map .leaflet-pane', { state: 'attached' });
await cu.screenshot({ path: process.env.S + '/cust.png' }); await w1.screenshot({ path: process.env.S + '/worker.png' });
await w1.click('[data-d]'); await w1.click('[data-d]'); await cu.waitForSelector('text=Work completed', { timeout: 12000 });
assert.deepEqual(errs, []); await cu.click('[data-n="5"]'); await w1.waitForSelector('text=⭐ 5', { timeout: 12000 }); console.log('full flow + rating ok');
await b.close(); server.close();
