// An item change reads its session, the setting, the limit and the grant, and claims its operation id, in one database batch
// (worker/app/src/actions.js). These tests show that nothing is counted, claimed or sent for anybody unless every one of them
// holds for the session's own account, that refusals keep their order, and that one id is still sent once at most.
import { world, suite } from './harness.mjs';
const { ok, done } = suite();
const W = await world({ env: { WRITES_ENABLED: 'true' } }), B = W.B, real = W.db, run = q => real.prepare(q).run();
let a, op = 0, fail = null; const batch = real.batch.bind(real), prepare = real.prepare.bind(real);
// fail(sql list) may throw before a trip, or give a function to run after it
const Q = Symbol(), I = Symbol(), trip = async (l, go) => { const f = fail && await fail(l), r = await go(); if (typeof f === 'function') await f(); return r; };
const wrap = (s, q) => ({ [I]: s, [Q]: q, bind: (...x) => wrap(s.bind(...x), q), run: () => trip([q], () => s.run()), all: () => trip([q], () => s.all()), first: c => trip([q], () => s.first(c)) });
W.env.DB = { prepare: q => wrap(prepare(q), q), batch: l => trip(l.map(s => s[Q]), () => batch(l.map(s => s[I]))) };
const CLAIM = l => l.length > 1 && l.some(q => q.startsWith('INSERT INTO action_ops'));
async function fresh(){ fail = null; W.hooks = {}; await W.reset(); B.writes = []; B.next = {}; B.user('100'); B.user('200', { characters: { 200501: {} } }); a = await W.signIn('100'); await a.post('/api/settings/game-changes', { owner: a.owner, on: true }); await run('DELETE FROM limits'); await run('DELETE FROM events'); }
const body = x => Object.assign({ owner: a.owner, opId: 'claim-test-' + String(++op).padStart(10, '0'), characterId: '100501', itemId: '1009001' }, x);
const equip = (x, who) => (who || a).post('/api/actions/equipItem', body(x));
const state = async () => ({ ops: (await prepare('SELECT owner, outcome FROM action_ops ORDER BY at').all()).results.map(o => o.owner.split(':')[0] + ' ' + o.outcome).join(), counts: (await prepare("SELECT count FROM limits WHERE key LIKE 'act|%'").all()).results.map(x => x.count).join(), events: (await prepare("SELECT outcome FROM events WHERE type = 'action'").all()).results.map(x => x.outcome).join(), writes: B.writes.length });
const empty = s => !s.ops && !s.counts && !s.writes, seen = async r => [r.status, r.json, await state()];
const refused = (r, status, code) => r.status === status && r.json.error === code && r.json.sent === false;

console.log('1. the normal case');
{ await fresh(); const r = await equip(), s = await state(); ok(r.status === 200 && s.ops === '100 ok' && s.counts === '1' && s.events === 'ok' && s.writes === 1, 'claimed, counted, sent and recorded once', await seen(r)); }

console.log('2. whose account it is: only the session says');
{ await fresh(); const b = await W.signIn('200'); await b.post('/api/settings/game-changes', { owner: b.owner, on: true }); await run('DELETE FROM limits'); const theirs = b.owner;
  let r = await equip({ owner: theirs, characterId: '200501' }); ok(refused(r, 409, 'account_mismatch') && empty(await state()), 'another account named, its changes on and its sign-in good: refused, nothing counted or claimed for either', await seen(r));
  for (const owner of ['', '100', '100:', ':100001', '100:100001 ', '100:1000010', undefined, null, 5, {}, ['100:100001'], "100:100001' OR '1'='1"]){ r = await equip({ owner }); ok(refused(r, 409, 'account_mismatch') && empty(await state()), 'owner ' + JSON.stringify(owner) + ': refused', await seen(r)); }
  await run("UPDATE sessions SET membership_id = NULL, membership_type = NULL WHERE bnet_id = '100'"); r = await equip(); ok(refused(r, 409, 'account_not_selected') && empty(await state()), 'no Destiny account picked yet', await seen(r));
  await fresh(); await run("UPDATE sessions SET membership_id = '100002' WHERE bnet_id = '100'"); r = await equip(); ok(refused(r, 409, 'account_mismatch') && empty(await state()), 'another Destiny account was picked meanwhile', await seen(r)); }

console.log('3. no live session');
for (const [name, q] of [['ended', 'DELETE FROM sessions'], ['past its end', 'UPDATE sessions SET expires_at = ' + (Date.now() - 1000)], ['idle too long', 'UPDATE sessions SET idle_ms = 1, last_seen = 1']]){
  await fresh(); await run(q); const r = await equip(); ok(refused(r, 401, 'signin_required') && empty(await state()) && await W.count('sessions') === 0, name + ': refused, nothing counted or claimed, no row of it left', await seen(r));
  await fresh(); await run(q); fail = l => { if (/^DELETE FROM sessions/.test(l[0])) throw new Error('storage'); }; const t = await equip(); fail = null; ok(refused(t, 401, 'signin_required') && empty(await state()), name + ', and it cannot be tidied away: refused all the same', await seen(t));
}
{ // a cookie somebody made up, with the code that belongs to it
  await fresh(); const token = 'Z'.repeat(43), csrf = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('d2rc.csrf|' + token))).toString('base64url');
  const r = await a.raw('POST', '/api/actions/equipItem', { headers: { Cookie: '__Host-d2rc_s=' + token, 'X-D2RC-CSRF': csrf, 'Content-Type': 'application/json' }, body: JSON.stringify(body()) }); ok(refused(r, 401, 'signin_required') && empty(await state()) && !r.headers.get('Server-Timing'), 'a made up cookie with its own code: refused, nothing counted or claimed, no timing told', await seen(r)); }

console.log('4. refusals keep their order: session, code, account, fields, setting, limit, sign-in');
{ const send = (h, b) => a.raw('POST', '/api/actions/equipItem', { headers: Object.assign({ 'X-D2RC-CSRF': a.csrf, 'Content-Type': 'application/json' }, h), body: typeof b === 'string' ? b : JSON.stringify(b) });
  for (const live of [true, false]) for (const [name, h, b, code] of [['wrong code', { 'X-D2RC-CSRF': 'x' }, body(), 'csrf'], ['not JSON', {}, '{', 'bad_json'], ['another kind of body', { 'Content-Type': 'text/plain' }, body(), 'json_required'], ['too long', {}, JSON.stringify(body({ x: 'y'.repeat(3000) })), 'too_large'],
    ['an unknown field', {}, body({ membershipId: '1' }), 'unknown_field'], ['a bad field', {}, body({ itemId: 'x' }), 'bad_itemId'], ['a bad operation id', {}, body({ opId: 'x' }), 'bad_opId'], ['a bad field and another account', {}, body({ itemId: 'x', owner: '200:200001' }), 'account_mismatch']]){
    await fresh(); if (!live) await run('DELETE FROM sessions'); const r = await send(h, b); ok(r.json.error === (live ? code : 'signin_required') && empty(await state()), name + (live ? '' : ', session ended') + ': ' + r.json.error, await seen(r)); }
  await fresh(); W.env.WRITES_ENABLED = 'false'; const r = await equip(); W.env.WRITES_ENABLED = 'true'; ok(refused(r, 403, 'writes_disabled') && empty(await state()), 'writes off for the deployment', await seen(r)); }

console.log('5. the limit counts exactly as before, and nothing is claimed above it');
for (const had of [0, 118, 119, 120, 121]){ await fresh(); await equip(); await run('UPDATE limits SET count = ' + had + " WHERE key LIKE 'act|%'"); await run('DELETE FROM action_ops'); B.writes = []; const r = await equip(), s = await state(), good = had < 120;
  ok(good ? r.status === 200 && s.ops === '100 ok' && s.counts === String(had + 1) && s.writes === 1 : refused(r, 429, 'rate_limited') && !s.ops && s.counts === String(had) && !s.writes, had + ' counted before: ' + (good ? 'goes' : 'refused, not claimed'), await seen(r)); }
{ await fresh(); await equip(); await run("UPDATE limits SET count = 120, expires_at = 1, window = 1 WHERE key LIKE 'act|%'"); B.writes = []; const r = await equip(), s = await state(); ok(r.status === 200 && s.counts === '1' && s.writes === 1, 'a full window that has ended does not count', await seen(r)); }
{ await fresh(); await equip(); await run("UPDATE limits SET count = 115 WHERE key LIKE 'act|%'"); await run('DELETE FROM action_ops'); B.writes = []; const l = await Promise.all(Array.from({ length: 10 }, () => equip())), s = await state();
  ok(l.filter(r => r.status === 200).length === 5 && l.filter(r => refused(r, 429, 'rate_limited')).length === 5 && s.writes === 5 && s.ops.split(',').length === 5 && s.counts === '120', 'ten at once with five left: five go, five are refused and leave no claim', [l.map(r => r.status), s]); }

console.log('6. the sign-in at Bungie');
{ await fresh(); await run('UPDATE grants SET access_exp = ' + (W.now() + 120e3)); let order = []; W.hooks.sent = [async () => order.push('renewal, claims: ' + await W.count('action_ops'))]; const r = await equip(); ok(r.status === 200 && order.join() === 'renewal, claims: 0' && (await state()).ops === '100 ok', 'a token that must be renewed: renewed first, then claimed', [order, await seen(r)]);
  for (const [name, q] of [['ended', "UPDATE grants SET status = 'reauth_required'"], ['gone', 'DELETE FROM grants'], ['without a token', 'UPDATE grants SET access_enc = NULL, refresh_enc = NULL, access_exp = 0']]){ await fresh(); await run(q); const r = await equip(), s = await state(); ok(r.json.sent === false && r.status >= 400 && !s.ops && !s.writes && s.counts === '1', 'the grant is ' + name + ': counted, not claimed, not sent', await seen(r)); }
  await fresh(); await run("UPDATE grants SET access_enc = '1.' || access_enc"); const t = await equip(), s = await state(); ok(t.status >= 400 && !s.writes && s.ops === '100 not_sent' && s.events === 'not_sent', 'a stored token that cannot be opened: claimed, not sent, and recorded so', await seen(t)); }

console.log('7. one id, once');
{ await fresh(); const opId = 'claim-same-0000000001', l = await Promise.all(Array.from({ length: 6 }, () => equip({ opId }))), s = await state(); ok(s.writes === 1 && s.ops === '100 ok' && l.filter(r => r.status === 200).length === 1 && l.filter(r => r.status === 409 && r.json.error === 'duplicate_operation' && r.json.sent === undefined).length === 5, 'six at once: one is sent, five are duplicates and not called unsent', [l.map(r => [r.status, r.json]), s]);
  B.writes = []; await run('UPDATE grants SET access_exp = ' + (W.now() + 120e3)); const late = await equip({ opId }); ok(late.json.error === 'duplicate_operation' && !B.writes.length, 'and later, also when the token must be renewed', late.json);
  const b = await W.signIn('200'); await b.post('/api/settings/game-changes', { owner: b.owner, on: true }); const other = await b.post('/api/actions/equipItem', body({ owner: b.owner, opId, characterId: '200501' })); ok(other.json.error !== 'duplicate_operation', 'the same id of another account is another operation', other.json); }

console.log('8. the database fails');
{ await fresh(); fail = l => { if (CLAIM(l)) throw new Error('storage'); }; let r = await equip(); fail = null; ok(refused(r, 503, 'storage_unavailable') && empty(await state()), 'before it is stored: nothing sent, nothing left', await seen(r));
  await fresh(); const opId = 'claim-lost-0000000001'; fail = l => CLAIM(l) ? () => { throw new Error('answer lost'); } : null; r = await equip({ opId }); fail = null; let s = await state(); ok(refused(r, 503, 'storage_unavailable') && !s.writes && s.ops === '100 pending', 'stored, the answer lost: nothing sent, the id stays taken', await seen(r));
  r = await equip({ opId }); ok(r.json.error === 'duplicate_operation' && !B.writes.length, 'that id is never sent afterwards', r.json); r = await equip(); ok(r.status === 200 && B.writes.length === 1, 'a new one is', r.json);
  await fresh(); await run('UPDATE sessions SET last_seen = last_seen - 400000'); fail = l => { if (/^UPDATE sessions SET last_seen/.test(l[0])) throw new Error('storage'); }; r = await equip(); fail = null; ok(r.status === 200 && B.writes.length === 1, 'the time of use cannot be stored: the change goes on', await seen(r)); }

console.log('9. something changes right before the batch');
for (const [name, q, status, code] of [['signed out', 'DELETE FROM sessions', 401, 'signin_required'], ['changes switched off', 'UPDATE game_changes SET allow = 0 WHERE owner <> \'*\'', 403, 'changes_off'], ['another Destiny account picked', "UPDATE sessions SET membership_id = '100002'", 409, 'account_mismatch']]){ await fresh(); W.hooks.open = [() => run(q)]; const r = await equip(), s = await state(); ok(refused(r, status, code) && !s.ops && !s.writes && !s.counts, name + ': ' + code + ', nothing claimed or counted', await seen(r)); }
await W.mf.dispose();
process.exit(done() ? 1 : 0);
