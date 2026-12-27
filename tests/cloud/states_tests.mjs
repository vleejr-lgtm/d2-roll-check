// What sync says about itself, and that it is true: "synced" only when every record of this device is in the cloud, except those the
// player chose to keep here. Refusals, lost and late answers, edits while sending, two devices, tabs and accounts: every record
// arrives once, and nothing on the device is lost. The real cloudsync.js and cloudapi.js against the real worker and a local D1;
// answers that ask to wait are put in between here, because this server does not give them yet. Synthetic records only.
import { createRequire } from 'node:module';
import { world, suite } from './harness.mjs';
import { purgeDeletions } from '../../worker/app/src/sync.js';
const require = createRequire(import.meta.url), CS = require('../../cloud/cloudsync.js'), CA = require('../../cloud/adapters.js'), API = require('../../cloud/cloudapi.js');
const { ok, done } = suite();
const W = await world(), HOUR = 3600e3, DAY = 24 * HOUR;
const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
let base = 0, user = 100;
const records = n => { base += 1e6; return { tag: new Map(Array.from({ length: Math.ceil(n / 2) }, (_, i) => [String(base + i), { tags: ['keep'] }])), note: new Map(Array.from({ length: Math.floor(n / 2) }, (_, i) => [String(base + 5e5 + i), { note: 'n' + i }])) }; };
const none = () => ({ tag: new Map(), note: new Map() }), size = d => d.tag.size + d.note.size, first = m => [...m.keys()][0];
const fresh = () => { const b = String(++user); W.B.user(b); return b; };

// a browser: its records, its storage (`share`: another account or tab in the same browser) and its network
async function device(bnet, data, o = {}){
  const br = o.br || await W.signIn(bnet, { trusted: true }), m = o.share ? o.share.m : new Map(), D = { br, data, m, net: null, pushes: 0, live: true };
  const kv = { get: async k => copy(m.get(k)), set: async (k, v) => void m.set(k, copy(v)),
    update: async (k, f) => { const cur = m.has(k) ? copy(m.get(k)) : null, next = f(cur); if (next === null) m.delete(k); else if (next !== cur) m.set(k, copy(next)); return next === null ? null : copy(next); } };
  const send = async (path, init) => {
    const isPush = path.startsWith('/api/sync/push'); if (isPush) D.pushes++;
    W.advance(1100);   // under the ordinary limit of uploads a minute
    const said = D.net && await D.net(isPush ? 'push' : path.split('?')[0], init);
    if (said && said.instead) return { status: said.instead[0], json: async () => said.instead[1] };
    const r = await br.raw(init.method, path, { headers: init.headers, body: init.body });
    if (said && said.lost) throw new TypeError('the answer was lost');
    return { status: r.status, json: async () => JSON.parse(r.text) };
  };
  const adapter = kind => ({ newId: () => String(9e14 + Math.floor(Math.random() * 1e12)), gone: async id => !data[kind].has(id), list: async () => [...data[kind]].map(([id, body]) => ({ id, body, rev: 1 })),
    get: async id => data[kind].has(id) ? { id, body: data[kind].get(id), rev: 1 } : null, put: async (id, b) => void data[kind].set(id, b), remove: async id => void data[kind].delete(id), content: b => b,
    copy: async (id, n) => { data[kind].set(n, data[kind].get(id)); if (D.failCopy && !--D.failCopy) throw new Error('storage'); return n; } });
  D.engine = () => CS.createSync({ owner: br.owner, api: API.createApi({ fetch: send }), kv, now: () => W.now() + (D.skew || 0), lock: null, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 5))), alive: () => D.live, onProgress: n => { (D.left = D.left || []).push(n); if (D.badScreen) throw new Error('screen'); }, adapters: { tag: adapter('tag'), note: adapter('note') } });
  D.sync = D.engine(); D.run = () => D.sync.sync();
  D.start = async () => { const p = await D.sync.preview(); return D.sync.enable({ upload: p.upload.map(x => x.key) }); };
  D.cloud = async () => (await W.db.prepare('SELECT kind, id, body FROM records WHERE owner = ?1 AND deleted = 0').bind(br.owner).all()).results;
  // missing: here and not there, or different; extra: there and not here
  D.compare = async () => { const there = new Map((await D.cloud()).map(r => [r.kind + '/' + r.id, r.body])); let missing = 0; for (const k of ['tag', 'note']) for (const [id, b] of data[k]) if (there.get(k + '/' + id) !== JSON.stringify(b)) missing++; return { missing, extra: there.size - (size(data) - missing) }; };
  return D;
}
const same = c => c.missing === 0 && c.extra === 0;
const lose = () => { throw new TypeError('no connection'); };
const wait = (why, sec = 12 * 3600) => ({ instead: [why === 'storage_full' ? 503 : 429, { error: why, retryAfter: sec }] });
const on = (what, f) => w => w === what ? f() : null;
const brief = r => ({ s: r.status, p: r.pending, k: r.kept, h: r.keptHere, w: r.wait && r.wait.why, l: r.localOnly.slice(0, 2), e: r.error });

console.log('1. told to wait at the first upload');
{
  const D = await device(fresh(), records(120)); D.net = on('push', () => wait('daily_sync_limit'));
  let r = await D.start(); const asked = D.pushes;
  ok(r.status === 'deferred' && r.pending === 120 && !r.localOnly.length && r.wait.why === 'daily_sync_limit' && r.wait.until > W.now(), 'deferred: all 120 are waiting, none is called sent or kept back', brief(r));
  ok(r.lastSync === null && size(D.data) === 120 && (await D.cloud()).length === 0, 'no "last synced" time, and everything is still on the device');
  for (let i = 0; i < 4; i++){ W.advance(HOUR); r = await D.run(); }
  ok(D.pushes === asked && r.status === 'deferred', 'four more runs before the time: receives, but does not ask to upload', [D.pushes, asked]);
  D.data.tag.set(first(D.data.tag), { tags: ['junk'] }); D.data.note.delete(first(D.data.note)); D.net = null; W.advance(DAY);
  r = await D.run(); ok(r.status === 'synced' && !r.localOnly.length && !r.wait && same(await D.compare()), 'afterwards everything is there once, with the edit and the removal made meanwhile', [brief(r), await D.compare()]);
  ok(r.lastSync !== null && (await D.sync.status()).status === 'synced', 'and only now it says so');
}
{
  const D = await device(fresh(), records(60)); D.badScreen = true; const r = await D.start(); ok(D.left.join() === '35,10,0' && r.status === 'synced', 'says after every part how many are left, and an error on the screen does not stop the upload', D.left);
}
{
  const D = await device(fresh(), records(3)); await D.start(); const many = [...records(3000).note.keys()]; let writes = 0; const set = D.m.set.bind(D.m);
  const key = [...D.m.keys()].find(k => D.m.get(k) && D.m.get(k).localOnly); const st = copy(D.m.get(key)); for (const id of many) st.localOnly['note/' + id] = 'quota'; D.m.set(key, st);
  D.m.set = (k, v) => { writes++; return set(k, v); }; const r = await D.sync.upload(many.map(id => 'note/' + id)); D.m.set = set;
  ok(writes <= 3 && r.kept === 0 && r.status !== 'synced', 'all of 3,000 kept records marked with a write or two, not one each', [writes, r.kept, r.status]);
}
{
  // several builds that may have arrived, uploaded as copies in one step, and the storage fails on the second
  const D = await device(fresh(), records(6)); await D.sync.preview(); await D.sync.enable({ upload: [] }); const ids = [...D.data.note.keys()], key = [...D.m.keys()].find(k => D.m.get(k) && D.m.get(k).localOnly), st = copy(D.m.get(key));
  for (const id of ids) st.localOnly['note/' + id] = 'unconfirmed_upload'; D.m.set(key, st); const bodies = ids.map(id => JSON.stringify(D.data.note.get(id))).sort();
  D.failCopy = 2; let threw = false; try { await D.sync.upload(ids.map(id => 'note/' + id)); } catch { threw = true; } D.failCopy = 0;
  let r = await D.run(); for (const x of r.localOnly) await D.sync.upload(x.key); r = await D.run();
  ok(threw && r.status === 'synced' && [...D.data.note.values()].map(b => JSON.stringify(b)).sort().join() === bodies.join() && same(await D.compare()), 'a failure in the middle of several copies: each record is there once, here and in the cloud', [threw, brief(r), D.data.note.size]);
}
console.log('2. told to wait in the middle');
{
  const b = fresh(), D = await device(b, records(100)); let n = 0; D.net = on('push', () => ++n > 2 ? wait('service_sync_limit') : null);
  let r = await D.start(); const there = (await D.cloud()).length;
  ok(r.status === 'deferred' && there === 50 && r.pending === 50, 'half is there, and the number that waits is right', [brief(r), there]);
  const E = await device(b, none()), e = await E.start(); ok(e.status === 'synced' && size(E.data) === 50, 'another device gets what is there while the first one waits', brief(e));
  E.data.note.set('777', { note: 'from the other device' }); await E.run(); r = await D.run(); ok(D.data.note.has('777') && r.status === 'deferred', 'the waiting device still receives');
  const p = D.pushes, sentId = (await D.cloud()).find(x => D.data[x.kind].has(x.id) && x.id !== '777'); const kept = D.data[sentId.kind].get(sentId.id); D.data[sentId.kind].delete(sentId.id); r = await D.run(); ok(D.pushes === p && r.pending === 51, 'a removal waits for a daily limit too: nothing is asked before the time', [D.pushes, p, brief(r)]); D.data[sentId.kind].set(sentId.id, kept);
  D.net = null; W.advance(DAY); r = await D.run(); await E.run(); ok(r.status === 'synced' && same(await D.compare()) && same(await E.compare()) && size(E.data) === 101, 'then both have all 101, none twice', [await D.compare(), size(E.data)]);
}
console.log('3. lost answers, lost requests, late arrivals');
{
  const D = await device(fresh(), records(100)); let n = 0; D.net = on('push', () => ++n % 3 === 0 ? { lost: true } : n === 4 ? wait('daily_sync_limit') : null);
  let r = await D.start(); for (let i = 0; i < 12 && r.status !== 'synced'; i++){ if (r.wait) W.advance(DAY); r = await D.run(); }
  ok(r.status === 'synced' && !r.kept && same(await D.compare()), 'lost answers and a refusal together: complete, none twice', [brief(r), await D.compare()]);
  const E = await device(fresh(), records(60)); n = 0; E.net = on('push', () => ++n === 1 ? lose() : null); r = await E.start(); ok(r.status === 'offline', 'the very first upload never left', brief(r));
  r = await E.run(); ok(r.status === 'synced' && !r.localOnly.length && same(await E.compare()), 'the next run sends it again: all 60 are there', [brief(r), await E.compare()]);
  const F = await device(fresh(), records(20)); let late = null; F.net = (w, init) => { if (w === 'push' && !late){ late = init; lose(); } }; await F.start(); const id = first(F.data.note); F.data.note.set(id, { note: 'edited since' }); await F.run();
  const q = await F.br.raw('POST', '/api/sync/push', { headers: late.headers, body: late.body }); r = await F.run(); ok(q.status === 200 && r.status === 'synced' && same(await F.compare()), 'that first request arrives after all: nothing twice, and the edit stays', [brief(r), await F.compare()]);
}
console.log('4. records the server does not take, and records in doubt');
{
  const D = await device(fresh(), records(10)); const id = first(D.data.note); D.data.note.set(id, { note: 'x'.repeat(2001) });
  let r = await D.start(); ok(r.status === 'partial' && r.kept === 1 && r.localOnly[0].reason === 'not_a_note' && (await D.cloud()).length === 9, 'one is refused for good: partial, with the reason', brief(r));
  ok(r.lastSync === null && D.data.note.get(id).note.length === 2001, 'not counted as a complete run, and it stays on the device');
  D.data.note.set(id, { note: 'short' }); await D.sync.upload('note/' + id); ok((await D.sync.status()).status === 'pending', 'asked to try again: on its way, not there yet'); r = await D.run(); ok(r.status === 'synced' && same(await D.compare()), 'after shortening it: synced', brief(r));
  const K = await device(fresh(), records(8)); await K.sync.preview(); r = await K.sync.enable({ upload: [...K.data.tag.keys()].map(k => 'tag/' + k) }); ok(r.status === 'synced' && !r.kept && r.keptHere === 4, 'records you chose to keep here: synced, and their number is said', brief(r));
  // in doubt: sent without an answer, and before the next run the server purged old deletions. A record that is missing may have
  // arrived and been deleted elsewhere, so it is not sent again on its own
  const P = await device(fresh(), records(6)); await P.start(); const Q = await device(P.br.bnet, records(4)); Q.net = on('push', lose); await Q.start(); Q.net = null;
  P.data.tag.delete(first(P.data.tag)); await P.run(); W.advance(200 * DAY); await purgeDeletions(W.app.deps, W.env, 180); Q.br = null; const Q2 = await device(P.br.bnet, Q.data, { share: Q });
  r = await Q2.run(); ok(r.status === 'partial' && r.kept === 4 && r.localOnly.every(x => x.reason === 'unconfirmed_upload') && size(Q.data) >= 9, 'it cannot be known whether they arrived: partial, never synced, all still here', brief(r));
  for (const x of r.localOnly) await Q2.sync.upload(x.key); r = await Q2.run(); ok(r.status === 'synced' && r.kept === 0, 'uploaded as copies on request: synced', brief(r));
}
console.log('5. changes while it is sending');
{
  const D = await device(fresh(), records(6)); await D.start(); const id = first(D.data.tag); D.data.tag.set(id, { tags: ['one'] }); let n = 0;
  D.net = on('push', () => { if (!n++) D.data.tag.set(id, { tags: ['two'] }); }); let r = await D.run(); ok(r.status === 'synced' && same(await D.compare()) && n === 2, 'an edit during the send goes in the same run', [brief(r), n]);
  n = 0; D.data.tag.set(id, { tags: ['start'] }); D.net = on('push', () => { D.data.tag.set(id, { tags: ['v' + ++n] }); }); r = await D.run(); ok(r.status === 'pending' && r.pending === 1 && n <= 4, 'edited again at every send: it stops, and says that one waits', [brief(r), n]);
  D.net = null; r = await D.run(); ok(r.status === 'synced' && same(await D.compare()), 'and the last version goes with the next run');
}
console.log('6. no room for more');
{
  const D = await device(fresh(), records(20)); await D.start(); const gone = [...D.data.note.keys()].slice(0, 3); gone.forEach(k => D.data.note.delete(k)); D.data.note.set('5551', { note: 'new' });
  const full = (w, init) => w === 'push' && JSON.parse(init.body).ops.some(x => !x.deleted) ? wait('storage_full', 86400) : null; D.net = full;
  let r = await D.run(); ok(r.status === 'deferred' && r.wait.why === 'storage_full' && r.pending === 1 && (await D.cloud()).length === 17, 'removals go through by themselves, the new record waits', [brief(r), (await D.cloud()).length]);
  const [x, y] = [...D.data.note.keys()]; D.data.note.delete(x); D.net = (w, init) => { if (w === 'push') D.data.note.set(y, { note: 'edited meanwhile' }); return full(w, init); };
  r = await D.run(); ok(r.status === 'deferred' && r.pending === 2 && (await D.cloud()).length === 16, 'still while waiting; an edit made during that is waiting too, never "synced"', brief(r));
  D.data.note.delete('5551'); D.net = full; const p = D.pushes; r = await D.run(); ok(D.pushes === p && r.pending === 1, 'a new record removed again before it was sent: nothing is sent for it', brief(r));
  D.net = null; W.advance(2 * DAY); r = await D.run(); ok(r.status === 'synced' && same(await D.compare()), 'later the rest goes', brief(r));
}
console.log('7. offline, signed out, errors keep their own name');
{
  const D = await device(fresh(), records(4)); D.net = on('push', () => wait('daily_sync_limit')); await D.start(); for (const m of [D.data.tag, D.data.note]) m.clear(); let r = await D.run(); ok(r.pending === 0 && !r.wait, 'nothing left to send: no wait is kept', brief(r));
  D.data.note.set('88', { note: 'new' }); D.net = lose; r = await D.run(); ok(r.status === 'offline', 'offline', brief(r));
  D.net = w => w === '/api/session' ? { instead: [401, {}] } : null; r = await D.run(); ok(r.status === 'reconnect', 'signed out', brief(r));
  D.net = on('push', () => ({ instead: [400, { error: 'bad_ops' }] })); r = await D.run(); ok(r.status === 'error', 'an answer that makes no sense', brief(r));
  D.net = on('push', () => ({ instead: [429, { error: 'rate_limited', retryAfter: 60 }] })); r = await D.run(); ok(r.status === 'pending' && !r.wait && r.pending === 1, 'too many requests in a minute: waiting to send, tried again as before', brief(r));
  D.net = null; r = await D.run(); ok(r.status === 'synced' && same(await D.compare()), 'and it arrives', brief(r));
}
console.log('8. two accounts, two tabs, a wrong clock, deleted cloud data');
{
  const A = await device(fresh(), records(10)), B = await device(fresh(), records(12), { share: A }); A.net = B.net = on('push', () => wait('daily_sync_limit')); await A.start(); await B.start();
  A.net = B.net = null; W.advance(DAY); let r = await A.run(); ok(r.status === 'synced' && same(await A.compare()) && (await B.cloud()).length === 0 && (await B.sync.status()).pending === 12, 'two accounts in one browser: each sends only its own, the other keeps waiting', [await A.compare(), (await B.cloud()).length]);
  r = await B.run(); ok(r.status === 'synced' && same(await B.compare()), 'and then the other one');
  B.data.note.set('99', { note: 'x' }); let went = 0; B.net = on('push', () => { went++; }); const real = B.data.note.get('99'); B.net = w => { if (w === '/api/sync/state') B.live = false; return null; }; const before = (await B.cloud()).length; r = await B.run(); ok(r.status !== 'synced' && (await B.cloud()).length === before && B.data.note.get('99') === real, 'the account is switched during a run: it stops, sends nothing more and says so', brief(r)); B.live = true; B.net = null; r = await B.run(); ok(r.status === 'synced' && same(await B.compare()), 'back again: it goes on', brief(r));
  const T = await device(fresh(), records(10)); T.net = on('push', () => wait('daily_sync_limit')); await T.start(); const p = T.pushes, t2 = T.engine(), t3 = T.engine(), all = await Promise.all([T.run(), t2.sync(), t3.sync()]); ok(all.every(x => x.status === 'deferred') && T.pushes === p, 'three tabs wait together', all.map(brief));
  T.net = null; W.advance(DAY); const go = await Promise.all([T.run(), t2.sync(), t3.sync()]); ok(go.every(x => x.status === 'synced') && same(await T.compare()), 'and send once together', go.map(brief));
  const C = await device(fresh(), records(4)); C.net = on('push', () => wait('daily_sync_limit', 9e9)); r = await C.start(); ok(r.wait.until - W.now() <= 25 * HOUR, 'an answer that asks for years is not believed'); C.net = null; C.skew = -5 * DAY; r = await C.run(); ok(r.status === 'synced' && same(await C.compare()), 'the clock of the device is set back five days: it does not wait for them', brief(r));
  const X = await device(fresh(), records(4)); X.net = on('push', () => wait('daily_sync_limit')); await X.start(); X.net = null; await W.db.prepare('DELETE FROM sync_owners WHERE owner = ?1').bind(X.br.owner).run(); r = await X.run(); ok(r.status === 'reset' && !r.enabled && !r.wait && size(X.data) === 4 && (await X.cloud()).length === 0, 'the cloud data was deleted meanwhile: it stops, sends nothing, keeps everything here', brief(r));
  const V = await device(fresh(), records(4)); V.net = on('push', () => wait('daily_sync_limit')); await V.start(); W.advance(DAY); r = await V.engine().status(); ok(r.status === 'pending' && r.pending === 4 && !r.wait, 'the wait ended while the app was closed: it says that 4 are waiting to be sent', brief(r));
  const kept = V.m.get(CS.KV(V.br.owner)); V.m.set(CS.KV(V.br.owner), Object.assign(kept, { status: 'synced', outbox: {}, localOnly: { 'note/1': 'unconfirmed_upload' } })); r = await V.engine().status(); ok(r.status === 'partial' && r.kept === 1, 'a state from before that says synced with a record left behind is not repeated', brief(r));
  const O = await device(fresh(), records(4)); await O.start(); const key = CS.KV(O.br.owner), old = O.m.get(key); delete old.wait; O.m.set(key, old); O.data.note.set('55', { note: 'x' }); r = await O.engine().sync(); ok(r.status === 'synced' && same(await O.compare()), 'a state saved by the version before works', brief(r));
}
// the adapters the app really uses: tags and notes in one text each, emptied but never deleted, and only of gear this browser has read
async function real(bnet, o = {}){
  const D = await device(bnet, none()), ls = { acctOwner: D.br.owner }, storage = { getItem: k => k in ls ? ls[k] : null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
  const kv = { get: async k => copy(D.m.get(k)), update: async (k, f) => { const cur = D.m.has(k) ? copy(D.m.get(k)) : null, next = f(cur); if (next !== null) D.m.set(k, copy(next)); return copy(next); } };
  const own = CA.ownership({ owner: D.br.owner, kv }), args = { owner: D.br.owner, kv, storage, ownership: own };
  D.sent = []; const api = API.createApi({ fetch: async (path, init) => { W.advance(1100); const isPush = path.startsWith('/api/sync/push'); if (isPush) D.sent.push(JSON.parse(init.body).ops); const said = D.net && await D.net(isPush ? 'push' : path.split('?')[0], init);
    if (said && said.instead && !said.stored) return { status: said.instead[0], json: async () => said.instead[1] }; const r = await D.br.raw(init.method, path, { headers: init.headers, body: init.body }); if (said && said.lost) throw new TypeError('lost'); return said && said.stored ? { status: said.instead[0], json: async () => said.instead[1] } : { status: r.status, json: async () => JSON.parse(r.text) }; } });
  D.engine = () => CS.createSync({ owner: D.br.owner, api, kv: { get: kv.get, set: async (k, v) => void D.m.set(k, copy(v)), update: async (k, f) => { const cur = D.m.has(k) ? copy(D.m.get(k)) : null, next = f(cur); if (next === null) D.m.delete(k); else if (next !== cur) D.m.set(k, copy(next)); return next === null ? null : copy(next); } }, now: W.now, lock: null, adapters: { tag: CA.tags(args), note: CA.notes(args) } });
  D.sync = D.engine(); D.run = () => D.sync.sync(); D.start = async extra => { const p = await D.sync.preview(); if (extra) await extra(); return D.sync.enable({ upload: p.upload.map(x => x.key), offered: p.upload.map(x => x.key) }); };
  D.put = (k, v) => storage.setItem(k, JSON.stringify(v)); D.get = k => JSON.parse(ls[k] || '{}'); D.state = () => D.m.get(CS.KV(D.br.owner)); D.patch = f => D.m.set(CS.KV(D.br.owner), Object.assign(D.state(), f));
  D.gear = ids => own.note({ profileInventory: { data: { items: ids.map(itemInstanceId => ({ itemInstanceId })) } }, characterInventories: { data: {} }, characterEquipment: { data: {} } });
  D.wear = ids => own.note({ characterEquipment: { data: { 1: { items: ids.map(itemInstanceId => ({ itemInstanceId })) } } } });
  if (o.gear) await D.gear(o.gear); return D;
}
const I = n => '69175290000000' + String(n).padStart(5, '0'), many = (from, n, v) => Object.fromEntries(Array.from({ length: n }, (_, i) => [I(from + i), v]));
console.log('9. with the real tags and notes');
{
  const all = Array.from({ length: 40 }, (_, i) => I(i)), D = await real(fresh(), { gear: all }); D.put('notes', many(0, 4, 'first')); D.net = on('push', lose); await D.start(); const op = D.sent[0].map(o => o.opId).join(); D.net = null;
  await W.db.prepare('UPDATE sync_owners SET seq = 9, floor = 5 WHERE owner = ?1').bind(D.br.owner).run();
  let r = await D.run(); ok(r.status === 'synced' && !r.localOnly.length && (await D.cloud()).length === 4 && D.sent[D.sent.length - 1].map(o => o.opId).join() === op, 'a lost first upload, in an account with purged deletions: goes again under the same operation ids', [brief(r), D.sent.length]);
  D.patch({ localOnly: { ['note/' + I(20)]: 'unconfirmed_upload' }, status: 'synced' }); D.put('notes', Object.assign(D.get('notes'), { [I(20)]: 'left behind' })); r = await D.run(); ok(r.status === 'synced' && (await D.cloud()).length === 5, 'one that an earlier version left behind goes by itself', brief(r));
  // refused: an edit of a record the cloud already has
  const refuse = (w, init) => w === 'push' && /too long/.test(init.body) ? { instead: [200, { owner: D.br.owner, epoch: D.state().epoch, results: JSON.parse(init.body).ops.map(o => ({ opId: o.opId, kind: o.kind, id: o.id, status: 'invalid', reason: 'not_a_note' })) }] } : null;
  D.net = refuse; D.put('notes', Object.assign(D.get('notes'), { [I(1)]: 'too long' })); await D.run(); { const m = D.get('notes'); delete m[I(1)]; D.put('notes', m); } r = await D.run(); ok(r.status === 'synced' && !(await D.cloud()).some(x => x.kind === 'note' && x.id === I(1) && /first/.test(x.body)), 'an edit was refused, then the note is removed: the version before is emptied in the same run', [brief(r), (await D.cloud()).map(x => x.body)]);
  D.net = (w, init) => w === 'push' && /too long/.test(init.body) ? { instead: [200, { owner: D.br.owner, epoch: D.state().epoch, results: JSON.parse(init.body).ops.map(o => ({ opId: o.opId, kind: o.kind, id: o.id, status: 'invalid', reason: 'not_a_note' })) }] } : null;
  D.put('notes', Object.assign(D.get('notes'), { [I(0)]: 'too long' })); r = await D.run(); ok(r.status === 'partial' && r.kept === 1 && r.localOnly[0].older === true && D.get('notes')[I(0)] === 'too long', 'an edit is refused: partial, the cloud still has the version before', brief(r));
  const n = D.sent.length; await D.run(); ok(D.sent.length === n, 'not sent again while it is the same'); D.put('notes', Object.assign(D.get('notes'), { [I(0)]: 'short now' })); r = await D.run(); ok(r.status === 'synced' && (await D.cloud()).some(x => /short now/.test(x.body)), 'corrected: goes by itself', brief(r));
}
{
  const D = await real(fresh(), { gear: [I(1), I(2), I(3)] }); D.put('notes', { [I(1)]: 'a' }); let r = await D.start(() => D.put('notes', { [I(1)]: 'a', [I(2)]: 'written while the question was open' })); ok(r.status === 'synced' && r.keptHere === 0 && (await D.cloud()).length === 2, 'a note written between the question and the answer was never declined: it goes too', brief(r));
  const N = await real(fresh()); N.put('notes', { [I(1)]: 'x' }); N.put('tags', { [I(1)]: ['keep'], [I(2)]: ['junk'] }); r = await N.start(); ok(r.status === 'unread' && r.unread === 3 && !N.sent.length, 'the gear was never read here: not synced, and it says how many wait', brief(r)); const part = await real(fresh()); part.put('notes', { [I(1)]: 'worn', [I(2)]: 'in the vault' }); await part.wear([I(1)]); r = await part.start(); ok(r.status === 'unread' && r.unread === 1 && (await part.cloud()).length === 1, 'only a part of the gear was read: the rest still waits', brief(r)); await N.gear([I(1), I(2)]); r = await N.run(); ok(r.status === 'synced' && r.unread === 0 && (await N.cloud()).length === 3, 'after reading it: synced', brief(r));
  // stored although the answer said the server had a problem
  D.put('tags', { [I(3)]: ['keep'] }); D.net = on('push', () => ({ stored: true, instead: [503, { error: 'storage_unavailable' }] })); r = await D.run(); const op = D.sent[D.sent.length - 1][0].opId, st = D.state(); ok(r.status === 'pending' && Object.values(st.outbox)[0].sent === true, 'a server problem may have stored it: the doubt stays', brief(r));
  D.net = on('push', () => wait('daily_sync_limit')); st.cursor = 0; D.patch({ cursor: 0 }); D.put('notes', Object.assign(D.get('notes'), { [I(3)]: 'more' })); r = await D.run(); D.net = null; W.advance(DAY); r = await D.run(); ok(r.status === 'synced' && (await D.cloud()).length === 4, 'and it settles without a second copy', [brief(r), op]);
}
console.log('10. what must not be forgotten');
{
  const doubt = async D => Object.values(D.m.get(CS.KV(D.br.owner)).outbox);
  const D = await device(fresh(), records(5)); D.net = on('push', lose); await D.start(); const ids = (await doubt(D)).map(o => o.opId).join(); D.net = on('push', () => wait('daily_sync_limit')); let r = await D.run(), now = await doubt(D);
  ok(r.status === 'deferred' && now.length === 5 && now.every(o => o.sent === true) && now.map(o => o.opId).join() === ids, 'a refusal takes away only its own doubt: the earlier send stays uncertain, with the same operation ids', now.map(o => [o.opId, o.sent]));
  const p = D.pushes; await D.sync.disable(); D.net = null; r = await D.sync.enable({ upload: [...D.data.tag.keys()].map(k => 'tag/' + k).concat([...D.data.note.keys()].map(k => 'note/' + k)) }); ok(D.pushes > p && r.status === 'synced' && same(await D.compare()), 'turned off and on again while waiting: it asks anew', [D.pushes, p, brief(r)]);
  // an earlier answer was lost and another device went on: seen in the same run
  const b = fresh(), A = await device(b, records(6)), B = await device(b, none()); await A.start(); await B.start(); const id = first(A.data.note), other = [...A.data.note.keys()][1];
  A.data.note.set(id, { note: 'mine' }); let late = null, once = false; A.net = (w, init) => { if (w === 'push'){ late = init; lose(); } }; await A.run(); B.data.note.set(other, { note: 'from B' });
  A.net = on('push', async () => { if (once) return; once = true; await A.br.raw('POST', '/api/sync/push', { headers: late.headers, body: late.body }); await B.run(); });
  r = await A.run(); ok(once && r.status === 'synced' && A.data.note.get(other).note === 'from B' && same(await A.compare()), 'the first request arrives just before the second, and another device was quicker: it receives once more in the same run', [brief(r), A.data.note.get(other)]);
  // both at once
  A.net = null; await A.run(); await B.run(); A.data.note.set(id, { note: 'A' }); B.data.note.set(id, { note: 'B' }); await B.run(); A.data.tag.set(first(A.data.tag), { tags: ['x'] }); A.net = on('push', () => wait('daily_sync_limit')); r = await A.run(); ok(r.status === 'conflict' && r.conflicts.length === 1 && r.pending === 1 && r.wait && r.lastSync < W.now() - 1000, 'a conflict and a wait: the conflict is named, the wait is not lost', brief(r));
}
await W.mf.dispose();
process.exit(done() ? 1 : 0);
