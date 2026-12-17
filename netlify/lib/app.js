import crypto from 'node:crypto';

const SERVICES = 4, SLOTS = ['m', 'a', 'e'], YEAR = 365 * 864e5;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const rnd = () => crypto.randomBytes(18).toString('hex');
const pinHash = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString('hex');
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
class Err extends Error { constructor(code, status = 400) { super(code); this.status = status; } }
const need = (ok, code, status) => { if (!ok) throw new Err(code, status); };
const text = (v, max = 100) => { v = String(v ?? '').trim(); need(v && v.length <= max, 'invalid'); return v; };
const mobileOf = v => { need(/^[6-9]\d{9}$/.test(v), 'mobile'); return v; };
const pinOf = v => { need(/^\d{4,6}$/.test(v), 'pin'); return v; };
const num = (v, lo, hi) => { v = Number(v); need(Number.isFinite(v) && v >= lo && v <= hi, 'invalid'); return v; };
const locOf = v => v ? { lat: num(v.lat, -90, 90), lng: num(v.lng, -180, 180) } : null;
const list = (v, allowed) => { need(Array.isArray(v), 'invalid'); const r = allowed.filter(x => v.includes(x)); need(r.length, 'choose'); return r; };
const today = () => new Date(Date.now() + 19800e3).toISOString().slice(0, 10); // India time
const weekday = d => new Date(d + 'T00:00:00Z').getUTCDay();
const profile = b => ({ name: text(b.name, 50), area: text(b.area, 60), service: num(b.service, 0, SERVICES - 1) | 0,
  price: num(b.price, 100, 10000) | 0, days: list(b.days, [0, 1, 2, 3, 4, 5, 6]), slots: list(b.slots, SLOTS) });
const km = (a, b) => { if (!a || !b) return null; const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2) ** 2 +
  Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2; return Math.round(12742 * Math.asin(Math.sqrt(x)) * 10) / 10; };

const fits = (db, w, s, date, slot) => w.verified && w.active && w.service === s && w.days.includes(weekday(date)) && w.slots.includes(slot) &&
  !Object.values(db.bookings).some(b => b.worker === w.id && b.status === 'accepted' && b.date === date && b.slot === slot);
const matching = (db, s, date, slot) => Object.values(db.workers).filter(w => fits(db, w, s, date, slot));
const avg = (db, id) => { const r = Object.values(db.bookings).filter(x => x.worker === id && x.stars).map(x => x.stars); return r.length ? Math.round(r.reduce((a, c) => a + c) / r.length * 10) / 10 : null; };
const locked = (db, key) => { const f = db.fails[key]; return f && f.n >= 5 && Date.now() < f.until; };
const fail = (db, key) => { const f = db.fails[key]; db.fails[key] = { n: f && Date.now() < f.until ? f.n + 1 : 1, until: Date.now() + 9e5 }; };
const me = w => ({ id: w.id, name: w.name, mobile: w.mobile, area: w.area, service: w.service, price: w.price, days: w.days, slots: w.slots, active: w.active, verified: w.verified });

export function makeApp({ store, adminPin, push }) {
  // All data lives in one record. A write succeeds only if nobody else wrote in between, so two workers cannot both accept a job.
  async function mutate(fn) {
    for (let i = 0; i < 20; i++) {
      const cur = await store.getWithMetadata('db', { type: 'json', consistency: 'strong' });
      const db = cur?.data ?? { workers: {}, sessions: {}, bookings: {}, fails: {}, vapid: null };
      const before = JSON.stringify(db);
      const out = await fn(db);
      if (JSON.stringify(db) === before) return out;
      const res = await store.setJSON('db', db, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
      if (res?.modified !== false) return out;
      await new Promise(r => setTimeout(r, 30 + Math.random() * 120));
    }
    throw new Err('busy', 503);
  }

  return async function handle(req) {
    const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
    try {
      need(req.method === 'POST', 'method', 405);
      need((req.headers.get('content-type') || '').includes('application/json'), 'invalid', 415);
      const b = await req.json();
      const sid = /(?:^|; )pm=([a-f0-9]+)/.exec(req.headers.get('cookie') || '')?.[1];
      const cookie = (v, age) => headers['set-cookie'] = `pm=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
      let notify = null;
      const out = await mutate(async db => {
        notify = null;
        for (const x of Object.values(db.bookings)) if (x.status === 'waiting' && x.date < today()) x.status = 'expired';
        const session = sid && db.sessions[sha(sid)];
        const w = session && session.exp > Date.now() ? db.workers[session.wid] : null;
        const auth = () => { need(w, 'login', 401); return w; };
        const login = id => { const s = rnd(); db.sessions[sha(s)] = { wid: id, exp: Date.now() + YEAR }; cookie(s, YEAR / 1000); };
        const own = () => { const x = db.bookings[b.id]; need(x && typeof b.token === 'string' && same(sha(b.token), x.token), 'notfound', 404); return x; };
        const admin = () => { need(adminPin, 'noadmin', 403); need(!locked(db, 'admin'), 'locked', 429);
          if (!same(String(b.adminPin ?? ''), adminPin)) { fail(db, 'admin'); return false; } return true; };

        switch (b.op) {
          case 'avail': {
            const m = matching(db, num(b.service, 0, 3), text(b.date, 10), b.slot), p = m.map(x => x.price);
            return { count: m.length, min: Math.min(...p) || 0, max: m.length ? Math.max(...p) : 0 };
          }
          case 'book': {
            const s = num(b.service, 0, 3), date = text(b.date, 10), slot = list([b.slot], SLOTS)[0], mobile = mobileOf(b.mobile);
            need(/^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today() && date <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), 'date');
            need(Object.values(db.bookings).filter(x => x.mobile === mobile && x.status === 'waiting').length < 3, 'toomany', 429);
            const m = matching(db, s, date, slot); need(m.length, 'none', 409);
            const id = rnd(), token = rnd();
            db.bookings[id] = { id, token: sha(token), service: s, date, slot, name: text(b.name, 50), mobile, area: text(b.area, 60),
              address: text(b.address, 200), note: String(b.note ?? '').trim().slice(0, 200), loc: locOf(b.loc), status: 'waiting', worker: null, price: null, skipped: [], created: Date.now() };
            notify = m.flatMap(x => x.push ? [x.push] : []);
            return { id, token };
          }
          case 'status': {
            const x = own(), a = x.worker && db.workers[x.worker];
            return { service: x.service, date: x.date, slot: x.slot, status: x.status, stars: x.stars || 0, address: x.address, loc: x.loc,
              worker: a && x.status === 'accepted' ? { name: a.name, mobile: a.mobile, price: x.price, rating: avg(db, a.id), loc: a.loc || null, locAt: a.locAt || 0 } : null };
          }
          case 'cancel': { const x = own(); need(['waiting', 'accepted'].includes(x.status), 'closed'); x.status = 'cancelled'; return {}; }
          case 'rate': { const x = own(); need(x.status === 'completed' && !x.stars, 'closed'); x.stars = Math.round(num(b.stars, 1, 5)); return {}; }
          case 'register': {
            const mobile = mobileOf(b.mobile);
            need(!Object.values(db.workers).some(x => x.mobile === mobile), 'exists', 409);
            need(Object.keys(db.workers).length < 2000, 'full');
            const id = rnd(), salt = rnd();
            db.workers[id] = { id, mobile, salt, hash: pinHash(pinOf(b.pin), salt), ...profile(b), active: true, verified: false, loc: null };
            login(id); return {};
          }
          case 'login': {
            const mobile = mobileOf(b.mobile), pin = pinOf(b.pin);
            need(!locked(db, mobile), 'locked', 429);
            const x = Object.values(db.workers).find(x => x.mobile === mobile);
            if (!x || !same(pinHash(pin, x.salt), x.hash)) { fail(db, mobile); return { error: 'wrong' }; }
            delete db.fails[mobile]; login(x.id); return {};
          }
          case 'logout': { if (sid) delete db.sessions[sha(sid)]; if (w) w.push = null; cookie('', 0); return {}; }
          case 'me': {
            if (!w) return { worker: null };
            if (session.exp < Date.now() + YEAR - 864e5) { session.exp = Date.now() + YEAR; cookie(sid, YEAR / 1000); }
            const all = Object.values(db.bookings);
            return {
              worker: me(w),
              alerts: all.filter(x => x.status === 'waiting' && !x.skipped.includes(w.id) && fits(db, w, x.service, x.date, x.slot))
                .map(x => ({ id: x.id, service: x.service, date: x.date, slot: x.slot, area: x.area, note: x.note || '', km: km(w.loc, x.loc) })),
              jobs: all.filter(x => x.worker === w.id && x.status === 'accepted')
                .map(x => ({ id: x.id, service: x.service, date: x.date, slot: x.slot, name: x.name, mobile: x.mobile, area: x.area, address: x.address, note: x.note || '', loc: x.loc, price: x.price })),
              stats: (d => ({ jobs: d.length, earned: d.reduce((s, x) => s + x.price, 0), rating: avg(db, w.id) }))(all.filter(x => x.worker === w.id && x.status === 'completed')),
            };
          }
          case 'accept': {
            const a = auth(), x = db.bookings[b.id];
            need(x && x.status === 'waiting' && fits(db, a, x.service, x.date, x.slot), 'taken', 409);
            x.status = 'accepted'; x.worker = a.id; x.price = a.price; return {};
          }
          case 'skip': { const a = auth(), x = db.bookings[b.id]; if (x && !x.skipped.includes(a.id)) x.skipped.push(a.id); return {}; }
          case 'done': { const a = auth(), x = db.bookings[b.id]; need(x && x.worker === a.id && x.status === 'accepted', 'closed'); x.status = 'completed'; return {}; }
          case 'location': { const a = auth(); a.loc = locOf(b.loc); a.locAt = Date.now(); return {}; }
          case 'update': { Object.assign(auth(), profile(b), { active: !!b.active }); return {}; }
          case 'pin': {
            const a = auth(); need(!locked(db, a.mobile), 'locked', 429);
            if (!same(pinHash(pinOf(b.old), a.salt), a.hash)) { fail(db, a.mobile); return { error: 'wrong' }; }
            a.hash = pinHash(pinOf(b.pin), a.salt);
            for (const k in db.sessions) if (db.sessions[k].wid === a.id && k !== sha(sid)) delete db.sessions[k];
            return {};
          }
          case 'vapid': { if (!db.vapid && push) db.vapid = push.generate(); return { key: db.vapid?.publicKey || null }; }
          case 'subscribe': {
            const a = auth(), s = b.sub;
            if (s) { const h = new URL(text(s.endpoint, 1000)); need(h.protocol === 'https:' && /(\.googleapis\.com|\.mozilla\.com|\.apple\.com|\.windows\.com)$/.test(h.hostname), 'invalid'); }
            a.push = s || null; return {};
          }
          case 'admin': { if (!admin()) return { error: 'wrong' };
            return { workers: Object.values(db.workers).map(x => ({ ...me(x), rating: avg(db, x.id) })) }; }
          case 'verify': { if (!admin()) return { error: 'wrong' }; const x = db.workers[b.id]; need(x, 'notfound', 404); x.verified = !!b.value; return {}; }
          default: throw new Err('invalid');
        }
      });
      if (notify?.length && push) {
        const vapid = await mutate(async db => (db.vapid ||= push.generate()));
        await Promise.allSettled(notify.map(s => push.send(s, vapid)));
      }
      return new Response(JSON.stringify(out), { status: out.error ? 401 : 200, headers });
    } catch (e) {
      const known = e instanceof Err;
      if (!known) console.error(e);
      return new Response(JSON.stringify({ error: known ? e.message : 'server' }), { status: known ? e.status : 500, headers });
    }
  };
}
