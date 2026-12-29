// The Phase 1 server-side live-change path (05M, worker/app/src/actions.js act(), route /api/actions/<name>):
// gear transfer, equip, lock/unlock and postmaster pull. Real worker modules, local D1 (workerd), a fake Bungie
// -- the same harness webauthn_tests.mjs and admin_tests.mjs use. No network, no real credential.
import { world, suite } from './harness.mjs';
const { ok, done } = suite();

const W = await world({ env: { WRITES_ENABLED: 'true' } });
const BNET = '100';
let B, player, owner, otherOwner;

async function fresh(writesEnabled){
  await W.reset();
  W.env.WRITES_ENABLED = writesEnabled === undefined ? 'true' : writesEnabled;
  B = W.B; B.writes = []; B.user(BNET);
  player = await W.signIn(BNET);
  const sel = await player.post('/api/account/select', { membershipId: BNET + '001' });
  owner = sel.json.owner;
}
async function allowChanges(p, own, on = true){
  const r = await p.post('/api/settings/game-changes', { owner: own, on });
  return r;
}
const randOpId = () => 'test-op-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
const lockBody = (extra) => Object.assign({ characterId: BNET + '501', itemId: BNET + '9001', state: true }, extra);
const transferBody = (extra) => Object.assign({ characterId: BNET + '501', itemId: BNET + '9001', itemReferenceHash: 111, stackSize: 1, transferToVault: true }, extra);

console.log('1. a successful operation, end to end');
{
  await fresh();
  await allowChanges(player, owner);
  const opId = randOpId();
  const r = await player.post('/api/actions/setLockState', Object.assign({ owner, opId }, lockBody()));
  ok(r.status === 200 && r.json.outcome === 'ok' && r.json.bungie && r.json.bungie.ErrorCode === 1, 'a fully authorized lock request succeeds', r.json);
  ok(B.writes.length === 1 && B.writes[0].path.includes('SetLockState') && B.writes[0].bnet === BNET, 'exactly one write reached the fake Bungie, for the right operation and account', B.writes);
  ok((await W.count('action_ops', "op_id = '" + opId + "' AND outcome = 'ok'")) === 1, 'the operation is recorded with outcome ok');
  const ev = (await W.db.prepare("SELECT type, outcome FROM events WHERE type = 'action'").all()).results;
  ok(ev.some(x => x.outcome === 'ok'), 'audited with a fixed outcome', ev);
}

console.log('2. disabled writes (global switch)');
{
  await fresh('false');
  await allowChanges(player, owner);
  const r = await player.post('/api/actions/setLockState', Object.assign({ owner, opId: randOpId() }, lockBody()));
  ok(r.status === 403 && r.json.error === 'writes_disabled', 'refused with writes_disabled when WRITES_ENABLED is not "true"', r.json);
  ok(B.writes.length === 0, 'no write reached the fake Bungie');
}

console.log('3. server-confirmed player consent (per account, not a client toggle)');
{
  await fresh();
  // consent never granted for this account
  const r = await player.post('/api/actions/setLockState', Object.assign({ owner, opId: randOpId() }, lockBody()));
  ok(r.status === 403 && r.json.error === 'changes_off', 'refused with changes_off when the account has no game_changes record', r.json);
  ok(B.writes.length === 0, 'no write reached the fake Bungie');
  // turn it off again after turning it on, and confirm it is enforced going the other way too
  await allowChanges(player, owner, true);
  const r2 = await player.post('/api/actions/setLockState', Object.assign({ owner, opId: randOpId() }, lockBody()));
  ok(r2.status === 200 && r2.json.outcome === 'ok', 'consent on: the same request now succeeds', r2.json);
  await allowChanges(player, owner, false);
  const r3 = await player.post('/api/actions/setLockState', Object.assign({ owner, opId: randOpId() }, lockBody()));
  ok(r3.status === 403 && r3.json.error === 'changes_off', 'consent turned back off: refused again', r3.json);
}

console.log('4. account switching: a request cannot name an account other than the signed-in session\'s own');
{
  await fresh();
  await allowChanges(player, owner);
  B.user('200'); otherOwner = '200:200001';
  const r = await player.post('/api/actions/setLockState', Object.assign({ owner: otherOwner, opId: randOpId() }, lockBody()));
  ok(r.status === 409 && r.json.error === 'account_mismatch', 'naming a different owner than the session\'s own is refused', r.json);
  ok(B.writes.length === 0, 'no write reached the fake Bungie');
  // the reverse: another signed-in browser cannot act for THIS account either
  const other = await W.signIn('200');
  await other.post('/api/account/select', { membershipId: '200001' });
  const r2 = await other.post('/api/actions/setLockState', Object.assign({ owner, opId: randOpId() }, lockBody()));
  ok(r2.status === 409 && r2.json.error === 'account_mismatch', 'and a different signed-in session cannot act for this account', r2.json);
}

console.log('5. one operation id per logical request: duplicate prevention');
{
  await fresh();
  await allowChanges(player, owner);
  const opId = randOpId();
  const body = Object.assign({ owner, opId }, lockBody());
  const first = await player.post('/api/actions/setLockState', body);
  ok(first.status === 200 && first.json.outcome === 'ok', 'the first send with this opId succeeds', first.json);
  const again = await player.post('/api/actions/setLockState', body);
  ok(again.status === 409 && again.json.error === 'duplicate_operation', 'resubmitting the exact same opId is refused, not sent twice', again.json);
  ok(B.writes.length === 1, 'still exactly one write reached the fake Bungie', B.writes);
  // two requests fired together (a double click), different opIds, the same item: setLockState's own preflight
  // rule (where: 'any') never depends on the item's location, so this isolates the concurrency question --
  // do two near-simultaneous, differently-opId'd requests for the same item ever both actually dispatch -- from
  // the unrelated fixture question of where an item happens to sit
  const [a, b] = await Promise.all([
    player.post('/api/actions/setLockState', Object.assign({ owner, opId: randOpId() }, lockBody({ itemId: BNET + '9002', state: false }))),
    player.post('/api/actions/setLockState', Object.assign({ owner, opId: randOpId() }, lockBody({ itemId: BNET + '9002', state: false })))
  ]);
  ok(a.status === 200 && b.status === 200, 'two concurrent, differently-opId\'d requests for the same item both succeed (no opId collision between them)', [a.json, b.json]);
  ok(B.writes.filter(w => w.body.itemId === BNET + '9002').length === 2, 'and both genuinely reached the fake Bungie as two separate, distinctly-opId\'d writes', B.writes);
}

console.log('6. ambiguous outcomes are never resent automatically, and stay blocked by their own opId');
{
  await fresh();
  await allowChanges(player, owner);
  B.queue('write', 'timeout');
  const opId = randOpId();
  const r = await player.post('/api/actions/setLockState', Object.assign({ owner, opId }, lockBody()));
  ok(r.status === 502 && r.json.outcome === 'ambiguous' && r.json.sent === true, 'a write that times out mid-flight is reported ambiguous, not retried here', r.json);
  ok((await W.count('action_ops', "op_id = '" + opId + "' AND outcome = 'ambiguous'")) === 1, 'the operation is recorded with outcome ambiguous');
  // the server itself never resends it -- confirm no second write was attempted for this one send
  ok(B.writes.length === 0, 'the timed-out write never actually reached the fake Bungie a second time (the single dispatch itself timed out)', B.writes);
  // a client resending the SAME opId after an ambiguous result (an automatic retry) is still refused, exactly
  // like any other duplicate -- this is what actually prevents "automatic resubmission of ambiguous writes"
  const again = await player.post('/api/actions/setLockState', Object.assign({ owner, opId }, lockBody()));
  ok(again.status === 409 && again.json.error === 'duplicate_operation', 'resending the same opId after an ambiguous outcome is refused, never silently retried', again.json);
}

console.log('7. unsupported operations: unknown names, and known-but-not-yet-enabled ones');
{
  await fresh();
  await allowChanges(player, owner);
  const r1 = await player.post('/api/actions/notARealOperation', { owner, opId: randOpId() });
  ok(r1.status === 404 && r1.json.error === 'unknown_operation', 'a name not in OPS at all is refused as unknown', r1.json);
  for (const name of ['insertSocketPlugFree', 'equipLoadout', 'clearLoadout', 'snapshotLoadout', 'updateLoadoutIdentifiers']){
    const r = await player.post('/api/actions/' + name, { owner, opId: randOpId(), characterId: BNET + '501', itemId: BNET + '9001', plug: { socketIndex: 0, plugItemHash: 1 }, loadoutIndex: 0, colorHash: 1, iconHash: 1, nameHash: 1 });
    ok(r.status === 403 && r.json.error === 'operation_not_enabled', name + ': a known operation outside Phase 1 is refused, independent of WRITES_ENABLED and consent', r.json);
  }
  ok(B.writes.length === 0, 'none of the unsupported attempts reached the fake Bungie');
}

console.log('8. item location and stack handling are validated server side, not merely assumed');
{
  await fresh();
  await allowChanges(player, owner);
  // item 9002 has no characterId in the fixture (it is in the vault): transferToVault on an item already in
  // the vault is refused as item_moved, not silently accepted
  const r = await player.post('/api/actions/transferItem', Object.assign({ owner, opId: randOpId() }, transferBody({ itemId: BNET + '9002', itemReferenceHash: 222, transferToVault: true })));
  ok(r.status === 409 && r.json.error === 'item_moved', 'transferToVault refused for an item that is already in the vault (preflight re-read, not trusted from the request alone)', r.json);
  // a reference hash that does not match the real item is refused, not silently substituted
  const r2 = await player.post('/api/actions/transferItem', Object.assign({ owner, opId: randOpId() }, transferBody({ itemReferenceHash: 999999 })));
  ok(r2.status === 409 && r2.json.error === 'item_mismatch', 'a mismatched itemReferenceHash is refused', r2.json);
  // an item id that does not exist on the account at all
  const r3 = await player.post('/api/actions/setLockState', Object.assign({ owner, opId: randOpId() }, lockBody({ itemId: '999999999' })));
  ok(r3.status === 409 && r3.json.error === 'item_not_found', 'an item id not on the account is refused', r3.json);
  // a character id that is not this account's own
  const r4 = await player.post('/api/actions/setLockState', Object.assign({ owner, opId: randOpId() }, lockBody({ characterId: '999999999' })));
  ok(r4.status === 403 && r4.json.error === 'not_your_character', 'a character id not on the account is refused', r4.json);
  ok(B.writes.length === 0, 'none of these refused attempts reached the fake Bungie');
}

console.log('9. same-origin and CSRF are enforced exactly like every other mutating route');
{
  await fresh();
  await allowChanges(player, owner);
  const noCsrf = await player.post('/api/actions/setLockState', Object.assign({ owner, opId: randOpId() }, lockBody()), { headers: { 'X-D2RC-CSRF': '' } });
  ok(noCsrf.status === 403 && noCsrf.json.error === 'csrf', 'a request with no CSRF header is refused', noCsrf.json);
  const wrongOrigin = await player.post('/api/actions/setLockState', Object.assign({ owner, opId: randOpId() }, lockBody()), { origin: 'https://evil.example' });
  ok(wrongOrigin.status === 403 && wrongOrigin.json.error === 'origin_not_allowed', 'a request from another origin is refused', wrongOrigin.json);
  ok(B.writes.length === 0, 'neither reached the fake Bungie');
}
console.log('10. what Bungie does not allow is refused from Bungie\'s own definition, before any dispatch');
{
  await fresh();
  await allowChanges(player, owner);
  const item = BNET + '9001';
  B.users[BNET].items[item] = { itemHash: 7001, characterId: BNET + '501' };
  B.users[BNET].items[BNET + '9002'] = { itemHash: 7002, characterId: BNET + '501' };
  B.definitions = { '/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/7001/': { hash: 7001, doesPostmasterPullHaveSideEffects: true, nonTransferrable: false },
    '/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/7002/': { hash: 7002, doesPostmasterPullHaveSideEffects: false, nonTransferrable: true } };
  const pull = await player.post('/api/actions/pullFromPostmaster', { owner, opId: randOpId(), characterId: BNET + '501', itemId: item, itemReferenceHash: 7001, stackSize: 1 });
  ok(pull.status === 403 && pull.json.error === 'pull_needs_game' && pull.json.sent === false, 'a pull with side effects is refused', pull.json);
  const stack = await player.post('/api/actions/pullFromPostmaster', { owner, opId: randOpId(), characterId: BNET + '501', itemId: '0', itemReferenceHash: 7001, stackSize: 1 });
  ok(stack.status === 403 && stack.json.error === 'pull_needs_game', 'and so is the same definition as a stack', stack.json);
  const move = await player.post('/api/actions/transferItem', Object.assign({ owner, opId: randOpId() }, transferBody({ itemId: BNET + '9002', itemReferenceHash: 7002 })));
  ok(move.status === 403 && move.json.error === 'not_transferrable' && move.json.sent === false, 'a non transferrable item is refused', move.json);
  B.queue('definition', 'network');
  const blind = await player.post('/api/actions/pullFromPostmaster', { owner, opId: randOpId(), characterId: BNET + '501', itemId: '0', itemReferenceHash: 7003, stackSize: 1 });
  ok(blind.status === 502 && blind.json.error === 'preflight_failed' && blind.json.sent === false, 'an unreadable definition sends nothing', blind.json);
  ok(B.writes.length === 0, 'none of them reached Bungie');
}
console.log('11. 05M Phase 2A: a refusal says what the item read answered; the decision, the reads and the sends are unchanged');
{
  await fresh();
  await allowChanges(player, owner);
  const bungie = (code, status, extra) => () => new Response(JSON.stringify(Object.assign({ ErrorCode: code, ErrorStatus: 'Fixture' + code, Message: 'secret text 100501' }, extra)), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  const cases = [
    ['a moved copy', null, { characterId: BNET + '501', itemId: BNET + '9002', itemReferenceHash: 222, transferToVault: true }, 409, 'item_moved', 'answered'],
    ['another hash', null, { itemReferenceHash: 999999 }, 409, 'item_mismatch', 'answered'],
    ['a copy Bungie does not have', null, { itemId: '999999999' }, 409, 'item_not_found', 'not_found'],
    ['an answer with no item', bungie(1, 200, { Response: {} }), {}, 409, 'item_not_found', 'answered'],
    ['a throttled read', bungie(36), {}, 409, 'item_not_found', 'throttled'],
    ['a refused token', bungie(99, 401), {}, 409, 'item_not_found', 'auth'],
    ['maintenance', bungie(5), {}, 409, 'item_not_found', 'unavailable'],
    ['another Bungie error', bungie(1601), {}, 409, 'item_not_found', 'other_error'],
    ['no connection', 'network', {}, 502, 'preflight_failed', 'unavailable'],
    ['an unreadable answer', 'html', {}, 502, 'preflight_failed', 'unavailable'],
    ['a time out', 'timeout', {}, 502, 'preflight_failed', 'unavailable']
  ];
  for (const [name, how, extra, status, code, word] of cases){
    if (how) B.queue('item', how);
    const from = B.calls.length, tokens = B.tokenCalls();
    const r = await player.post('/api/actions/transferItem', Object.assign({ owner, opId: randOpId() }, transferBody(extra)));
    const made = B.calls.slice(from);
    ok(r.status === status && r.json.error === code && r.json.sent === false && r.json.itemRead === word, name + ': ' + code + ' as before, read "' + word + '"', r.json);
    ok(made.filter(c => c.kind === 'write').length === 0 && made.filter(c => c.kind === 'item').length === 1 &&
      made.filter(c => c.kind === 'profile').map(c => c.search).join() === (name === 'another hash' || status === 502 ? '' : '?components=200') && B.tokenCalls() === tokens,   // that answer names the character: no list needed; no answer: stopped at once
      name + ': nothing sent, one item read, no added profile read, no token call', made.map(c => c.kind + c.search));
    ok(!JSON.stringify(r.json).includes('secret text') && Object.keys(r.json).sort().join() === 'error,itemRead,sent', name + ': only fixed words leave the server', r.json);
  }
  ok(B.writes.length === 0, 'none of them reached Bungie');
}

console.log('12. 05M Phase 2A: nothing that happens after dispatch is ever reported as not sent');
{
  await fresh();
  await allowChanges(player, owner);
  const lock = () => player.post('/api/actions/setLockState', Object.assign({ owner, opId: randOpId() }, lockBody()));
  for (const how of ['network', 'html', 'timeout', 'http500']){
    B.queue('write', how);
    const r = await lock();
    ok(r.json.sent !== false && !(r.json.outcome === 'ok'), 'write answer "' + how + '": never "not sent", never success', [r.status, r.json]);
  }
  // the outcome record and the audit failing after Bungie accepted
  const prepare = W.env.DB.prepare.bind(W.env.DB);
  const sends = B.writes.length;
  W.env.DB = Object.assign(Object.create(W.env.DB), { batch: W.env.DB.batch.bind(W.env.DB), prepare: sql => { if (/^UPDATE action_ops|^INSERT INTO events/.test(sql)) throw new Error('storage'); return prepare(sql); } });
  const r = await lock();
  W.env.DB = W.db;
  ok(r.status === 200 && r.json.outcome === 'ok' && r.json.sent === true && B.writes.length === sends + 1, 'a failed record and audit after the send do not turn it into "not sent"', [r.status, r.json]);
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
