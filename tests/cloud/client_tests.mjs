// The browser sync engine end to end: real cloudsync.js, cloudapi.js and loadouts.js store, against the real worker
// and a local D1. Each "device" has its own storage and session cookie. Protection of saved builds is checked
// throughout. No network, no live Bungie call.
import { createRequire } from 'node:module';
import { world, suite, ORIGIN } from './harness.mjs';
import { purgeDeletions } from '../../worker/app/src/sync.js';
const require = createRequire(import.meta.url);
const L = require('../../loadouts.js'), CS = require('../../cloud/cloudsync.js'), API = require('../../cloud/cloudapi.js');
const { ok, done } = suite();
const W = await world();
const DAY = 864e5, OWNER = '100:100001';
const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
// Loadouts.protectedSet reads the page's localStorage: each check points it at that device's own storage
let current = null; Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => current });

async function device(bnet = '100', opts = {}){
  const br = await W.signIn(bnet, { trusted: true }), owner = br.owner;
  const kvMap = new Map(), ls = {};
  const storage = { getItem: k => k in ls ? ls[k] : null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
  storage.setItem('acctOwner', owner);
  const kv = { get: async k => copy(kvMap.get(k)), set: async (k, v) => { if (D.failStore && k.startsWith('loadouts:')) throw new Error('quota'); kvMap.set(k, copy(v)); },
    update: async (k, fn) => { const cur = kvMap.has(k) ? copy(kvMap.get(k)) : null, next = fn(cur); if (next === null) kvMap.delete(k); else if (next !== cur) kvMap.set(k, copy(next)); return next === null ? null : copy(next); } };
  const store = L.makeStore(kv, storage);
  const D = { br, owner, kv, kvMap, storage, store, offline: false, drop: 0, pushes: [], failStore: false };
  // the browser's fetch: cookies and Origin added as a browser would, with switches for going offline and losing answers
  const fetchLike = async (path, init) => {
    if (D.offline) throw new TypeError('Failed to fetch');
    if (path.startsWith('/api/sync/push') && D.beforePush){ const f = D.beforePush; D.beforePush = null; await f(); }
    const r = await br.raw(init.method, path, { headers: init.headers, body: init.body });
    if (path.startsWith('/api/sync/push')){ D.pushes.push(JSON.parse(init.body)); if (D.drop > 0){ D.drop--; throw new TypeError('connection lost after the request was handled'); } }
    return { status: r.status, json: async () => JSON.parse(r.text) };
  };
  D.api = API.createApi({ fetch: fetchLike });
  D.engine = (o = owner) => CS.createSync({ owner: o, api: D.api, kv, now: W.now, adapters: { build: CS.buildAdapter({ loadouts: L, store, owner: o, storage }) } });
  D.sync = D.engine();
  // protection as every page reads it
  D.protects = id => { current = storage; return L.protectedSet(owner).ids.has(String(id)); };
  D.add = async (name, itemId, over) => store.save(owner, Object.assign(L.blank({ cls: 1, name, account: { membershipType: 3, membershipId: owner.split(':')[1] } }), { items: itemId ? [{ slot: 'helmet', hash: 30, id: itemId, res: 'exact' }] : [] }, over));
  D.edit = async (id, change) => { const b = await store.get(owner, id); change(b); return store.save(owner, b, { mode: 'update', baseRev: b.rev }); };
  D.names = async () => (await store.list(owner)).map(b => b.name).sort();
  D.state = async () => kv.get(CS.KV(owner));
  D.enableAll = async () => { const p = await D.sync.preview(); return D.sync.enable({ upload: p.upload.map(x => x.key) }); };
  return D;
}
const serverBuilds = async () => (await W.db.prepare("SELECT id, deleted, body FROM records WHERE kind = 'build' ORDER BY seq").all()).results;
const live = async () => (await serverBuilds()).filter(r => !r.deleted).map(r => JSON.parse(r.body).name).sort();
async function fresh(){ await W.reset(); W.hooks = {}; }

console.log('1. opt in, preview, first sync');
{
  await fresh(); const a = await device(), b = await device();
  const x = await a.add('Raid', '6917529000000000001'), y = await a.add('Trials', '6917529000000000002'); await b.add('Phone build', '6917529000000000003');
  ok((await a.sync.sync()).status === 'local' && (await serverBuilds()).length === 0 && !a.pushes.length, 'off until enabled: sync sends nothing');
  const p = await a.sync.preview();
  ok(p.upload.length === 2 && !p.download.length && !a.pushes.length && (await serverBuilds()).length === 0, 'preview reads only');
  const r = await a.sync.enable({ upload: ['build/' + x.id] });
  ok(r.status === 'synced' && (await live()).join() === 'Raid' && r.localOnly.length === 1 && r.localOnly[0].reason === 'not_chosen', 'only the chosen build is uploaded', r);
  await a.sync.upload('build/' + y.id); await a.sync.sync();
  ok((await live()).join() === 'Raid,Trials', 'the other one goes when you choose it');
  const pb = await b.sync.preview();
  ok(pb.download.length === 2 && pb.upload.length === 1, 'second device previews what it would get and send');
  const rb = await b.enableAll();
  ok(rb.status === 'synced' && (await b.names()).join() === 'Phone build,Raid,Trials' && (await live()).length === 3, 'merge keeps both sides');
  await a.sync.sync();
  ok((await a.names()).join() === 'Phone build,Raid,Trials', 'two devices converge');
  ok(a.protects('6917529000000000003') && b.protects('6917529000000000001'), 'a synced build protects its exact copies on every device');
  const n = a.pushes.length + b.pushes.length; await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  ok(a.pushes.length + b.pushes.length === n, 'nothing changed: nothing sent (no ping-pong between devices)');
}

console.log('2. edits, archive, delete');
{
  await fresh(); const a = await device(), b = await device();
  const x = await a.add('Build', '6917529000000000011'); await a.enableAll(); await b.enableAll();
  await a.edit(x.id, t => { t.name = 'Renamed'; t.notes = 'note from desktop'; t.items.push({ slot: 'arms', hash: 31, id: '6917529000000000012', res: 'exact' }); });
  await a.sync.sync(); await b.sync.sync();
  const got = await b.store.get(OWNER, x.id);
  ok(got.name === 'Renamed' && got.notes === 'note from desktop' && b.protects('6917529000000000012'), 'an edit arrives, with its protection');
  const stale = got.rev;
  await b.store.archive(OWNER, x.id, true); await b.sync.sync(); await a.sync.sync();
  const onA = await a.store.get(OWNER, x.id);
  ok(onA.archivedAt && a.protects('6917529000000000011') && onA.rev > 0, 'archiving syncs and an archived build still protects');
  let err = ''; try { await a.store.save(OWNER, Object.assign({}, onA, { name: 'old editor' }), { mode: 'update', baseRev: onA.rev - 1 }); } catch (e){ err = e.message; }
  ok(/changed since you opened it/.test(err), 'an editor opened before the sync cannot overwrite it');
  await a.store.remove(OWNER, x.id); await a.sync.sync(); const r = await b.sync.sync();
  ok((await b.names()).length === 0 && !b.protects('6917529000000000011') && r.removed.length === 1 && r.removed[0].body.name === 'Renamed', 'a deletion arrives on an unchanged device; the removed version is kept for recovery', r.removed);
}

console.log('3. conflicts keep both sides');
for (const choice of ['keepLocal', 'keepRemote', 'keepBoth']){
  await fresh(); const a = await device(), b = await device();
  const x = await a.add('Base', '6917529000000000021'); await a.enableAll(); await b.enableAll();
  await a.edit(x.id, t => { t.name = 'Desktop'; t.items = [{ slot: 'helmet', hash: 30, id: '6917529000000000022', res: 'exact' }]; });
  await b.edit(x.id, t => { t.name = 'Phone'; t.notes = 'phone notes'; });
  await a.sync.sync(); const r = await b.sync.sync();
  const c = r.conflicts[0];
  ok(r.status === 'conflict' && c.reason === 'changed' && c.remote.body.name === 'Desktop' && (await b.names()).join() === 'Phone' && (await live()).join() === 'Desktop', choice + ': both versions exist, neither overwritten', r);
  ok(b.protects('6917529000000000021') && b.protects('6917529000000000022'), 'while it waits, the items of both versions are protected');
  await b.sync.sync(); ok((await b.sync.status()).conflicts.length === 1 && (await live()).join() === 'Desktop', 'a waiting conflict is not sent again');
  await b.sync.resolve('build/' + x.id, choice); const after = await b.sync.sync(); await a.sync.sync();
  const names = (await b.names()).join(), cloud = (await live()).join();
  if (choice === 'keepLocal') ok(after.status === 'synced' && names === 'Phone' && cloud === 'Phone' && (await a.names()).join() === 'Phone' && b.protects('6917529000000000021') && !b.protects('6917529000000000022'), 'keep this device: sent from the cloud revision', [names, cloud, after]);
  if (choice === 'keepRemote') ok(after.status === 'synced' && names === 'Desktop' && cloud === 'Desktop' && after.removed.some(z => z.body.notes === 'phone notes') && b.protects('6917529000000000022') && !b.protects('6917529000000000021'), 'keep the cloud: your version stays in removed', [names, cloud]);
  if (choice === 'keepBoth') ok(after.status === 'synced' && names === 'Desktop,Phone (this device)' && cloud === names && b.protects('6917529000000000021') && b.protects('6917529000000000022') && (await a.names()).join() === names, 'keep both: your version becomes a copy', [names, cloud]);
}
{
  await fresh(); const a = await device(), b = await device();
  const x = await a.add('Shared', '6917529000000000031'); await a.enableAll(); await b.enableAll();
  await a.store.remove(OWNER, x.id); await b.edit(x.id, t => { t.name = 'Edited on phone'; });
  await a.sync.sync(); const r = await b.sync.sync();
  ok(r.conflicts[0].reason === 'deleted' && (await b.names()).join() === 'Edited on phone' && b.protects('6917529000000000031'), 'deleted there, edited here: kept here until you choose');
  await b.sync.resolve('build/' + x.id, 'keepLocal'); await b.sync.sync(); await a.sync.sync();
  const ids = (await serverBuilds()).filter(z => !z.deleted).map(z => z.id);
  ok(ids.length === 1 && ids[0] !== x.id && (await a.names()).join() === 'Edited on phone (this device)', 'keeping it creates a new copy; the deleted id stays deleted', ids);
}
{
  await fresh(); const a = await device(), b = await device();
  const x = await a.add('Shared', null); await a.enableAll(); await b.enableAll();
  await a.edit(x.id, t => { t.name = 'Edited'; }); await b.store.remove(OWNER, x.id);
  await a.sync.sync(); const r = await b.sync.sync();
  ok(r.conflicts[0].reason === 'deleted_here' && (await live()).join() === 'Edited', 'edited there, deleted here: the edit is not deleted');
  await b.sync.resolve('build/' + x.id, 'keepBoth'); await b.sync.sync();
  ok((await b.names()).join() === 'Edited' && (await live()).join() === 'Edited', 'keep both brings the edited one back');
}

console.log('4. interruption, offline, lost answers');
{
  await fresh(); const a = await device(), b = await device(); await a.enableAll(); await b.enableAll();
  a.offline = true;
  const x = await a.add('Offline build', '6917529000000000041');
  let r = await a.sync.sync();
  ok(r.status === 'offline' && (await a.names()).join() === 'Offline build' && a.protects('6917529000000000041'), 'offline: kept, editable, protected');
  a.offline = false; a.drop = 1; r = await a.sync.sync();
  ok(r.status === 'offline' && r.pending === 1 && (await live()).join() === 'Offline build', 'the server applied it but the answer was lost: still pending here');
  await a.edit(x.id, t => { t.name = 'Edited after the lost answer'; });
  r = await a.sync.sync();
  ok(r.status === 'synced' && !r.conflicts.length && (await live()).join() === 'Edited after the lost answer' && (await serverBuilds()).length === 1, 'the retry is recognised: one record, the later edit follows, no false conflict', r);
  a.drop = 1; await a.store.remove(OWNER, x.id); await a.sync.sync(); r = await a.sync.sync();
  ok(r.status === 'synced' && (await live()).length === 0 && !r.conflicts.length, 'a lost answer to a delete settles the same way');
  await b.sync.sync(); ok((await b.names()).length === 0, 'the other device follows');
}
{
  await fresh(); const a = await device(); await a.enableAll();
  await a.add('One', null);
  await a.br.post('/api/auth/logout'); const r = await a.sync.sync();
  ok(r.status === 'reconnect' && (await a.names()).join() === 'One' && (await serverBuilds()).length === 0, 'signed out: changes wait, nothing sent');
  await a.br.signIn('101'); await a.api.session(); const r2 = await a.sync.sync();
  ok(r2.status === 'reconnect' && (await serverBuilds()).length === 0 && !a.pushes.length, 'another account signed in: this account\'s builds are never sent to it');
  ok((await a.engine('101:101001').status()).enabled === false, 'the other account has its own state, off');
  await a.br.signIn('100'); const r3 = await a.sync.sync();
  ok(r3.status === 'synced' && (await live()).join() === 'One', 'the same account again: it reattaches and sends');
}
{
  await fresh(); const a = await device(), b = await device(); await a.enableAll(); await b.enableAll();
  await a.add('Big', '6917529000000000051'); await a.sync.sync();
  b.failStore = true; let r = await b.sync.sync(); b.failStore = false;
  ok(r.status === 'error' && (await b.names()).length === 0, 'storage refuses the write: reported, nothing half applied', r.error);
  r = await b.sync.sync();
  ok(r.status === 'synced' && (await b.names()).join() === 'Big' && b.protects('6917529000000000051'), 'the next sync applies it');
}
{
  await fresh(); const a = await device(), b = await device();
  for (let i = 0; i < 130; i++) await a.add('Build ' + i, String(6917529000000100000 + i * 1000));
  const r = await a.enableAll(), r2 = await b.enableAll();
  ok(r.status === 'synced' && r2.status === 'synced' && (await b.names()).length === 130 && a.pushes.every(p => p.ops.length <= 25 && (p.ops.length === 1 || JSON.stringify(p).length < 40 * 1024)), '130 builds: small batches up, pages down', [r.status, r2.status, a.pushes.length]);
}

console.log('5. stale devices cannot resurrect deleted builds');
{
  await fresh(); const a = await device(), stale = await device();
  const x = await a.add('Doomed', '6917529000000000061'), y = await a.add('Edited offline', '6917529000000000062'), z = await a.add('Stays', null);
  await a.enableAll(); await stale.enableAll();
  await stale.edit(y.id, t => { t.notes = 'offline work'; });                 // not synced yet
  await a.store.remove(OWNER, x.id); await a.store.remove(OWNER, y.id); await a.sync.sync();
  W.advance(200 * DAY); await a.br.signIn('100', { trusted: true }); await stale.br.signIn('100', { trusted: true });
  ok((await purgeDeletions(W.app.deps, W.env, 180)).purged === 2, 'deletion records purged');
  const r = await stale.sync.sync();
  ok((await live()).join() === 'Stays' && (await serverBuilds()).length === 1, 'the stale device uploads none of the deleted builds');
  ok((await stale.names()).join() === 'Edited offline,Stays' && r.conflicts.length === 1 && r.conflicts[0].reason === 'deleted' && r.removed.some(q => q.body.name === 'Doomed'), 'unchanged copy removed (kept for recovery); the one with offline work waits for you', [await stale.names(), r.conflicts]);
  await stale.sync.sync(); ok((await live()).join() === 'Stays', 'and stays that way');
}
for (const anchored of [false, true]){
  await fresh(); const a = await device(), b = await device();
  if (anchored) await a.add('Anchor', null);                                  // a device that already holds a cursor above zero
  await a.enableAll(); await b.enableAll();
  const x = await a.add('Never confirmed', '6917529000000000071');
  a.drop = 1; await a.sync.sync();                                           // arrived, answer lost
  await b.sync.sync(); await b.store.remove(OWNER, x.id); await b.sync.sync(); // deleted elsewhere
  W.advance(200 * DAY); await a.br.signIn('100', { trusted: true }); await purgeDeletions(W.app.deps, W.env, 180);
  const before = a.pushes.length, r = await a.sync.sync();
  const label = anchored ? ' (resync)' : ' (full read)';
  ok((await serverBuilds()).every(z => z.id !== x.id) && a.pushes.length === before, 'a create that may have arrived is not sent again after a purge' + label, r);
  ok((await a.names()).includes('Never confirmed') && r.localOnly.length === 1 && r.localOnly[0].reason === 'unconfirmed_upload' && a.protects('6917529000000000071'), 'it stays on this device, protected, waiting for you' + label, r);
  await a.sync.upload('build/' + x.id); await a.sync.sync();
  const sent = (await serverBuilds()).filter(z => !z.deleted).map(z => JSON.parse(z.body)).find(z => /Never confirmed/.test(z.name));
  ok(sent && sent.id !== x.id && a.protects('6917529000000000071'), 'if you choose to upload it, it goes as a new copy' + label);
}

{
  await fresh(); const a = await device(), b = await device();
  await a.add('Anchor', null); const gone = await a.add('Gone', null); await a.enableAll(); await b.enableAll();
  await b.store.remove(OWNER, gone.id); await b.sync.sync();
  await a.add('New on A', '6917529000000000075');
  // the purge lands between this device's read and its send
  a.beforePush = () => purgeDeletions({ now: () => W.now() + 200 * DAY }, W.env, 180);
  const r = await a.sync.sync();
  ok(r.status === 'synced' && !r.localOnly.length && !r.conflicts.length && (await live()).join() === 'Anchor,New on A', 'a purge between read and send: read again, then the new build goes (it was refused, never applied)', r);
  ok((await a.names()).join() === 'Anchor,New on A', 'and the deletion is applied');
}

console.log('6. the cloud data was deleted');
{
  await fresh(); const a = await device(), stale = await device();
  await a.add('Mine', '6917529000000000081'); await a.enableAll(); await stale.enableAll();
  await a.br.signIn('100'); await a.br.post('/api/account/delete', { confirm: 'DELETE' });
  await stale.br.signIn('100'); const n = stale.pushes.length, r = await stale.sync.sync();
  ok(r.status === 'reset' && r.enabled === false && (await serverBuilds()).length === 0 && stale.pushes.length === n, 'a stale device notices, turns sync off and sends nothing', r);
  ok((await stale.names()).join() === 'Mine' && stale.protects('6917529000000000081') && r.localOnly[0].reason === 'account_reset', 'its builds stay and stay protected');
  await stale.sync.sync(); ok((await serverBuilds()).length === 0, 'it does not start again on its own');
  const p = await stale.sync.preview(); ok(p.upload.length === 1 && (await serverBuilds()).length === 0, 'turning it on again previews first');
  await stale.sync.enable({ upload: [] }); ok((await serverBuilds()).length === 0, 'enabling without choosing uploads nothing');
}

console.log('7. isolation and imports');
{
  await fresh(); const a = await device(); const tpl = L.toTemplate(await a.add('Own', '6917529000000000091'));
  await a.store.save(OWNER, tpl); await a.enableAll();
  const b = await device(); await b.enableAll();
  const t = (await b.store.list(OWNER)).find(q => q.form === 'template');
  ok(t && !t.account && L.exactIds(t).length === 0, 'a template syncs as a template and protects nothing');
  const other = await device('101'); await other.enableAll();
  ok((await other.names()).length === 0, 'another account sees nothing of it');
  let err = ''; try { await a.engine('101:101001').preview(); } catch (e){ err = e.status; }
  ok(err === 'reconnect', 'an engine for another account refuses this session');
  await a.sync.disable(); const n = a.pushes.length; await a.add('Local again', null); await a.sync.sync();
  ok(a.pushes.length === n && (await live()).includes('Own') && (await a.names()).includes('Own'), 'turning sync off keeps both sides and sends nothing');
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
