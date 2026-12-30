// How often a signed in read and an item change go to the database, and that putting checks together changed none of their answers:
// the same refusal in the same order, nothing sent after a failure, and never an old grant once somebody else changed it.
import { world, suite } from './harness.mjs';
import { accessToken } from '../../worker/app/src/grants.js';
const { ok, done } = suite();
const W = await world({ env: { WRITES_ENABLED: 'true' } }), real = W.db;
let B, a, trips, sql, before, after;   // before(n, list) and after(n, list) run around database trip n of the request
const I = Symbol(), Q = Symbol();
const trip = async (list, go) => { const n = ++trips; sql.push(list); if (before) await before(n, list); const r = await go(); if (after) await after(n, list); return r; };
const wrap = (s, q) => ({ [I]: s, [Q]: q, bind: (...x) => wrap(s.bind(...x), q), run: () => trip([q], () => s.run()), all: () => trip([q], () => s.all()), first: c => trip([q], () => s.first(c)) });
W.env.DB = { prepare: q => wrap(real.prepare(q), q), batch: l => trip(l.map(s => s[Q]), () => real.batch(l.map(s => s[I]))) };
let op = 0;
const count = async f => { trips = 0; sql = []; const calls = B.calls.length, r = await f(); before = after = null; r.trips = trips; r.sent = B.calls.slice(calls).map(c => c.kind); await Promise.all(W.waits.splice(0)); return r; };
const act = (name, x) => a.post('/api/actions/' + name, Object.assign({ owner: a.owner, opId: 'trip-test-' + String(++op).padStart(10, '0'), characterId: '100501', itemId: '1009001' }, x));
const equip = () => act('equipItem'), read = () => a.get('/api/bungie/profile?components=200');
const run = q => real.prepare(q).run();
const counters = async p => (await real.prepare("SELECT COALESCE(SUM(count), 0) AS n FROM limits WHERE key LIKE ?1").bind(p + '|%').first()).n;
async function fresh(){ await W.reset(); trips = 0; sql = []; before = after = null; W.hooks = {}; B = W.B; B.writes = []; B.next = {}; B.user('100'); a = await W.signIn('100'); await a.post('/api/settings/game-changes', { owner: a.owner, on: true }); await run('DELETE FROM limits'); }
const over = purpose => run("UPDATE limits SET count = " + (purpose === 'act' ? 120 : 300) + " WHERE key LIKE '" + purpose + "|%'");
const expiring = () => run('UPDATE grants SET access_exp = ' + (W.now() + 120e3));   // the next use renews it
const none = r => !r.sent.includes('write') && !r.sent.includes('refresh');

console.log('1. trips');
await fresh();
for (const [name, f] of [['equip', equip], ['lock', () => act('setLockState', { state: true })], ['transfer', () => act('transferItem', { itemReferenceHash: 111, stackSize: 1, transferToVault: true })],
  ['Postmaster pull', () => act('pullFromPostmaster', { itemReferenceHash: 111, stackSize: 1 })]]){   // all of a copy on that character
  const r = await count(f); ok(r.status === 200 && r.json.outcome === 'ok' && r.trips === 3 && !r.sent.includes('profile'), name + ': 3 trips (all it asks and the claim, the last check, the record), and no character list', [r.status, r.json, r.trips, sql]);
}
{ await expiring(); const r = await count(equip); ok(r.status === 200 && r.sent.filter(k => k === 'refresh').length === 1 && r.trips === 8, 'a token that must be renewed first: claimed after it, 8 trips', [r.status, r.trips, r.sent]); }
for (const [name, path] of [['profile', 'profile?components=200'], ['one item', 'item?item=1009001&components=300'], ['memberships', 'memberships']]){
  const r = await count(() => a.get('/api/bungie/' + path)); ok(r.status === 200 && r.trips === 2, name + ' read: 2 trips', [r.status, r.trips, sql]);
}
{ const r = await count(read); ok(/d1;dur=\d+;desc="2"/.test(r.headers.get('Server-Timing')), 'the timing header counts a batch as one trip', r.headers.get('Server-Timing')); }

console.log('2. an item change is refused for the same reason, in the same order');
const refused = (r, status, code) => r.status === status && r.json.error === code && r.json.sent === false && none(r) && !B.writes.length;
await fresh(); await equip(); B.writes = []; await over('act'); await expiring(); await run("UPDATE game_changes SET allow = 0 WHERE owner <> \'*\'"); await run("UPDATE grants SET status = 'reauth_required'");
{ const had = await counters('act'), r = await count(equip); ok(refused(r, 403, 'changes_off'), 'changes off comes before the limit and the sign in', [r.status, r.json, r.sent]);
  ok(await counters('act') === had && await W.count('events', "type = 'action' AND outcome = 'changes_off'") === 1, 'it is recorded as before, and not counted'); }
await run('DELETE FROM limits'); await count(equip); ok(await counters('act') === 0, 'changes off: no counter row at all');
await run('DELETE FROM game_changes WHERE owner <> \'*\''); { const r = await count(equip); ok(refused(r, 403, 'changes_off') && await counters('act') === 0, 'no record of the setting means off', r.json); }
await fresh(); await equip(); B.writes = []; await over('act'); await run("UPDATE grants SET status = 'reauth_required'");
{ const r = await count(equip); ok(refused(r, 429, 'rate_limited') && r.json.retryAfter === 60, 'the limit comes before the sign in', [r.status, r.json]); }
await fresh(); await equip(); B.writes = []; await over('act'); await expiring();
{ const r = await count(equip); ok(refused(r, 429, 'rate_limited') && !(await W.grant('100')).lease_id, 'over the limit: the token is not renewed', [r.json, r.sent]); }
await fresh(); await run("UPDATE grants SET status = 'reauth_required'");
{ const r = await count(equip); ok(refused(r, 401, 'reauth_required') && await counters('act') === 1 && await W.count('action_ops') === 0, 'no usable grant: counted, no operation claimed', [r.status, r.json]); }
await fresh(); await run('DELETE FROM grants'); ok(refused(await count(equip), 401, 'reauth_required'), 'no grant at all');

console.log('3. a read');
await fresh(); await read(); await over('read'); await expiring();
{ const r = await count(read); ok(r.status === 429 && r.json.error === 'rate_limited' && !r.sent.length, 'over the limit: no token renewed, nothing asked', [r.status, r.json, r.sent]); }
await fresh(); await run("UPDATE grants SET status = 'reauth_required'");
{ const r = await count(read); ok(r.status === 401 && r.json.error === 'reauth_required' && !r.sent.length, 'no usable grant', [r.status, r.json]); }
{ let asked = 0; W.env.READ_LIMITER = { limit: async () => { asked++; return { success: false }; } }; const r = await count(read); delete W.env.READ_LIMITER;
  ok(r.status === 429 && asked === 1 && r.trips === 1, 'the platform limiter still comes first, before the database', [r.status, asked, r.trips]); }

console.log('4. the grant changes right after it was read');
await fresh(); await expiring();
{ // another request renewed it in between: this one must see that, not renew with the spent token
  let other; after = async (n, list) => { if (n === 2){ after = null; other = await a.get('/api/bungie/memberships'); } };
  const r = await count(read); ok(r.status === 200 && other.status === 200 && B.sentRefresh.length === new Set(B.sentRefresh).size && r.sent.filter(k => k === 'refresh').length === 1 && (await W.grant('100')).version === 2 && !(await W.grant('100')).lease_id, 'renewed by another request: used, renewed once only, no lease left behind', [r.status, r.sent, await W.grant('100')]); }
await fresh(); await expiring();
{ after = async n => { if (n === 2){ after = null; await run("UPDATE grants SET status = 'reauth_required', access_enc = NULL, refresh_enc = NULL"); } };
  const r = await count(read); ok(r.status === 401 && r.json.error === 'reauth_required' && !r.sent.length, 'ended in between: nothing is renewed', [r.status, r.json, r.sent]); }
await fresh(); { after = async n => { if (n === 1){ after = null; await run("UPDATE grants SET status = 'reauth_required'"); } };
  const r = await count(equip); ok(refused(r, 401, 'reauth_required') && await W.count('action_ops', "outcome = 'not_sent'") === 1, 'ended during an item change: the last check stops it', [r.status, r.json, r.sent]); }
{ // the row given to accessToken must be this account's own
  B.user('200'); await W.signIn('200'); const e = await accessToken(W.app.deps, W.env, '100', await W.grant('200')).then(() => null, x => x); ok(e && /another account/.test(e.message), 'the grant row of another account is not used', e && e.message); }

console.log('4b. what another account set, spent or lost does not matter');
await fresh(); { B.user('200'); const b = await W.signIn('200'); const mine = "bnet_id = '100'", other = "bnet_id = '200'";
  await b.post('/api/settings/game-changes', { owner: b.owner, on: true }); await run('UPDATE game_changes SET allow = 0 WHERE ' + other); await run("UPDATE grants SET status = 'reauth_required' WHERE " + other);
  let r = await count(equip); ok(r.status === 200 && B.writes.length === 1 && B.writes[0].bnet === '100', 'their changes are off and their sign in ended: mine goes through', [r.status, r.json]);
  await run('UPDATE game_changes SET allow = 1 WHERE ' + other); await run("UPDATE grants SET status = 'active' WHERE " + other); await run('UPDATE game_changes SET allow = 0 WHERE ' + mine); B.writes = [];
  r = await count(equip); ok(refused(r, 403, 'changes_off'), 'theirs are on, mine are off: refused', [r.status, r.json]);
  await run('UPDATE game_changes SET allow = 1 WHERE owner <> \'*\''); B.queue('item', async () => { await run('UPDATE game_changes SET allow = 0 WHERE ' + mine); }); r = await count(equip); ok(refused(r, 403, 'changes_off'), 'and so at the last check', [r.status, r.json]); }

console.log('5. the last check before sending');
const END = "DELETE FROM sessions", OFF = 'UPDATE game_changes SET allow = 0 WHERE owner <> \'*\'', NOROW = 'DELETE FROM game_changes WHERE owner <> \'*\'', REAUTH = "UPDATE grants SET status = 'reauth_required'", NOGRANT = 'DELETE FROM grants';
for (const [name, list, status, code] of [['all three gone', [END, OFF, REAUTH], 401, 'signin_required'], ['setting and grant gone', [OFF, REAUTH], 403, 'changes_off'], ['the setting has no record', [NOROW], 403, 'changes_off'],
  ['grant ended', [REAUTH], 401, 'reauth_required'], ['no grant', [NOGRANT], 401, 'reauth_required'], ['session ran out', ['UPDATE sessions SET expires_at = 1'], 401, 'signin_required'],
  ['another character account picked', ["UPDATE sessions SET membership_id = '100002'"], 401, 'signin_required']]){
  await fresh(); B.queue('item', async () => { for (const q of list) await run(q); });
  const r = await count(equip); ok(refused(r, status, code) && await W.count('action_ops', "outcome = 'not_sent'") === 1, name + ': ' + code, [r.status, r.json, r.sent]);
}

console.log('6. a database failure sends nothing');
for (let n = 1; n <= 2; n++){
  await fresh(); before = async i => { if (i === n){ before = null; throw new Error('storage'); } };
  const r = await count(equip); ok(r.status >= 500 && r.json.outcome === undefined && none(r) && !B.writes.length, 'an item change, trip ' + n + ' of the two before sending fails', [r.status, r.json, r.sent]);
}
for (let n = 1; n <= 2; n++){
  await fresh(); before = async i => { if (i === n){ before = null; throw new Error('storage'); } };
  const r = await count(read); ok(r.status >= 500 && !r.sent.length, 'a read, trip ' + n + ' of 2 fails', [r.status, r.sent]);
}
await fresh(); { // the grant cannot be read: the counter in the same batch is not kept either
  const batch = W.env.DB.batch; W.env.DB.batch = l => batch(l.concat(W.env.DB.prepare("INSERT INTO grants (bnet_id) VALUES (NULL)"))); const r = await count(equip); W.env.DB.batch = batch;
  ok(refused(r, 503, 'storage_unavailable') && await counters('act') === 0 && await W.count('action_ops') === 0, 'one failing part undoes the whole batch, and the page is told that nothing was sent', [r.status, r.json]);
  await run('UPDATE game_changes SET allow = 0 WHERE owner <> \'*\''); before = async i => { if (i === 1){ before = null; throw new Error('storage'); } }; const off = await count(equip); ok(refused(off, 503, 'storage_unavailable'), 'also while changes are off', [off.status, off.json]); }

console.log('7. what it costs');
{ await fresh(); await count(equip); const seen = new Set(sql.flat()); await count(read); sql.flat().forEach(q => seen.add(q)); let n = 0;
  for (const q of seen) if (/sessions|game_changes|grants|limits|action_ops/.test(q)){ const max = Math.max(...[...q.matchAll(/\?(\d+)/g)].map(m => +m[1])), p = (await real.prepare('EXPLAIN QUERY PLAN ' + q).bind(...Array(max).fill('x')).all()).results.map(x => x.detail);
    n++; ok(p.every(d => !/^SCAN (?!CONSTANT)/.test(d)), 'found by key: ' + q.slice(0, 80), p); }
  ok(n >= 6, 'statements were looked at', n); }
await W.mf.dispose();
process.exit(done() ? 1 : 0);
