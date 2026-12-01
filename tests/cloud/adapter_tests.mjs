// Syncing tags, notes, preferences and opted in searches (cloud/adapters.js): only the account's own copies, never
// deleted ids, conflicts that merge without dropping protection, and nothing inferred from what is not listed.
import { createRequire } from 'node:module';
import { world, suite } from './harness.mjs';
import { devices, L, CS } from './devices.mjs';
const require = createRequire(import.meta.url);
const AD = require('../../cloud/adapters.js');
const { ok, done } = suite();
const W = await world();
const { device, fresh } = devices(W);
const MINE = ['6917529000000000501', '6917529000000000502', '6917529000000000503'], OTHER = '6917529000000009999';
const profile = ids => ({ profileInventory: { data: { items: ids.slice(0, 1).map(itemInstanceId => ({ itemInstanceId })) } },
  characterInventories: { data: { c: { items: ids.slice(1).map(itemInstanceId => ({ itemInstanceId })) } } }, characterEquipment: { data: { c: { items: [] } } } });
const rows = async kind => (await W.db.prepare('SELECT id, body, deleted FROM records WHERE kind = ?1 ORDER BY id').bind(kind).all()).results;
async function full(o = {}){
  const d = await device(o.bnet), owner = d.owner;
  const own = AD.ownership({ owner, kv: d.kv });
  if (o.read !== false) await own.note(profile(o.ids || MINE));
  const args = { owner, kv: d.kv, storage: d.storage, ownership: own };
  const adapters = () => Object.assign({ build: CS.buildAdapter({ loadouts: L, store: d.store, owner, storage: d.storage }), tag: AD.tags(args), note: AD.notes(args), setting: AD.settings(args) }, o.searches ? { search: AD.searches(args) } : {});
  d.sync = d.tab({ api: d.api, adapters: adapters() });
  d.own = own;
  d.get = k => JSON.parse(d.ls[k] || 'null');
  d.put = (k, v) => d.storage.setItem(k, JSON.stringify(v));
  return d;
}

console.log('1. only the account\'s own copies');
{
  await fresh(); const a = await full(), b = await full({ read: false });
  a.put('tags', { [MINE[0]]: ['keep'], [MINE[1]]: ['favorite', 'keep'], [OTHER]: ['junk'] });
  a.put('notes', { [MINE[0]]: 'good roll', [OTHER]: 'someone else' });
  const p = await a.sync.preview();
  ok(p.upload.map(x => x.key).filter(k => k.startsWith('tag/')).length === 2 && !p.upload.some(x => x.key.includes(OTHER)), 'a copy another account owns is not offered', p.upload.map(x => x.key));
  await a.enableAll();
  ok((await rows('tag')).length === 2 && (await rows('note')).length === 1 && !JSON.stringify(await rows('note')).includes('someone else'), 'only owned copies uploaded');
  await b.enableAll();
  ok(JSON.stringify(b.get('tags')[MINE[1]]) === '["favorite","keep"]' && b.get('notes')[MINE[0]] === 'good roll' && !b.get('tags')[OTHER], 'the second device receives them even before it has read its inventory');
  const n = a.pushes.length + b.pushes.length; await a.sync.sync(); await b.sync.sync();
  ok(a.pushes.length + b.pushes.length === n, 'nothing changed, nothing sent');
}

console.log('2. clearing, editing, unknown ownership');
{
  await fresh(); const a = await full(), b = await full();
  a.put('tags', { [MINE[0]]: ['keep'] }); a.put('notes', { [MINE[0]]: 'x' }); await a.enableAll(); await b.enableAll();
  a.put('tags', { [MINE[0]]: [] }); a.put('notes', {}); const r = await a.sync.sync(); await b.sync.sync();
  const t = await rows('tag');
  ok(r.status === 'synced' && t.length === 1 && !t[0].deleted && t[0].body === '{"tags":[]}' && !b.get('tags')[MINE[0]] && !b.get('notes')[MINE[0]], 'a cleared tag or note is sent as empty, never as a deletion, and clears on the other device', [t, b.get('tags')]);
  a.put('tags', { [MINE[0]]: ['junk'] }); await a.sync.sync(); await b.sync.sync();
  ok(b.get('tags')[MINE[0]].join() === 'junk' && (await rows('tag')).length === 1, 'tagging the same copy again works (the id was never deleted)');
  // the inventory read is replaced by one that no longer lists the copy (dismantled, or a partial read)
  await a.own.note(profile(MINE.slice(1))); a.put('tags', {});
  const k = a.pushes.length; await a.sync.sync();
  ok(a.pushes.length === k && (await rows('tag'))[0].body === '{"tags":["junk"]}', 'a copy this device no longer lists is left alone in the cloud');
  await a.own.note({ characterInventories: { data: {} } });
  ok((await a.own.ids()).size === 2, 'a partial read never shrinks the owned set');
}

console.log('3. conflicts merge; protection is never dropped by keeping both');
{
  await fresh(); const a = await full(), b = await full();
  a.put('rollPrefs', { fav: {}, protect: { [MINE[0]]: 1 }, override: {}, activities: [] }); await a.enableAll(); await b.enableAll();
  ok(b.get('rollPrefs').protect[MINE[0]] === 1, 'preferences arrive');
  a.put('rollPrefs', { fav: {}, protect: { [MINE[0]]: 1, [MINE[1]]: 1 }, override: {}, activities: [] });
  b.put('rollPrefs', { fav: { [MINE[2]]: 1 }, protect: { [MINE[0]]: 1, [MINE[2]]: 1 }, override: {}, activities: ['raid'] });
  b.put('notes', { [MINE[1]]: 'phone note' }); a.put('notes', { [MINE[1]]: 'desktop note' });
  await a.sync.sync(); const r = await b.sync.sync();
  ok(r.status === 'conflict' && r.conflicts.map(c => c.key).sort().join() === 'note/' + MINE[1] + ',setting/rollPrefs' && b.get('notes')[MINE[1]] === 'phone note' && b.get('rollPrefs').protect[MINE[2]] === 1, 'changed on both sides: conflicts, this device untouched', r.conflicts.map(c => c.key));
  for (const c of r.conflicts) await b.sync.resolve(c.key, 'keepBoth');
  await b.sync.sync(); await a.sync.sync();
  for (const d of [a, b]){
    const prefs = d.get('rollPrefs');
    ok(MINE.every(id => prefs.protect[id] === 1) && prefs.fav[MINE[2]] === 1 && d.get('notes')[MINE[1]].includes('phone note') && d.get('notes')[MINE[1]].includes('desktop note'), 'keep both merges: every protection and both notes survive on both devices', [prefs, d.get('notes')]);
  }
  ok((await a.sync.sync()).status === 'synced' && (await b.sync.sync()).status === 'synced', 'both settled');
}
{
  await fresh(); const a = await full();
  a.put('optSettings', { v: 1, owners: { [a.owner]: { 1: { objective: 'total' } }, '999:1': { 0: { objective: 'balanced' } } } });
  a.put('gameChanges', { v: 1, owners: { [a.owner]: { on: true } } }); a.put('applyPerks', 1);
  await a.enableAll();
  const s = await rows('setting');
  ok(s.length === 1 && s[0].id === 'optSettings' && s[0].body.includes('total') && !s[0].body.includes('999:1') && !s[0].body.includes('balanced'), 'optimizer settings: this account\'s only; in-game switches are never synced', s);
}

console.log('4. searches are opt in; another account sees nothing');
{
  await fresh(); const a = await full(), withS = await full({ searches: true });
  await a.kv.set(AD.ARCHIVE(a.owner), { owner: a.owner, searches: { s1: { q: 'is:weapon' } } });
  await withS.kv.set(AD.ARCHIVE(withS.owner), { owner: withS.owner, searches: { s2: { q: 'is:armor', saved: true } } });
  await a.enableAll(); await withS.enableAll();
  ok((await rows('search')).map(r => r.id).join() === 's2', 'a saved search is synced only when you opted in');
  const x = await full({ bnet: '101', ids: [OTHER], searches: true }); x.put('tags', { [MINE[0]]: ['mine-from-other-login'] });
  await x.enableAll();
  const mine = (await W.db.prepare("SELECT kind, id FROM records WHERE owner = '101:101001'").all()).results;
  ok(!mine.length, 'a second account on the same kind of browser uploads none of another account\'s tags', mine);
  x.storage.setItem('acctOwner', a.owner);
  const r = await x.sync.sync();
  ok(r.status === 'error' && /account changed/.test(r.error), 'adapters refuse to read once the browser\'s account changed', r);
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
