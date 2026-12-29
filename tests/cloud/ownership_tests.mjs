// Whose character and whose item a change is about, and what is recorded of it (worker/app/src/actions.js preflight, record).
// The character list is not asked for when Bungie's fresh answer about the item already names the character: these tests
// show that nothing else counts as that proof, that everything else is refused as before, and that an outcome and its
// security event stay complete, one each, whatever the database does.
import { world, suite } from './harness.mjs';
const { ok, done } = suite();
const W = await world({ env: { WRITES_ENABLED: 'true' } }), real = W.db;
const I = Symbol(), Q = Symbol(); let before = null, after = null, sql = [];
const trip = async (list, go) => { sql.push(list); if (before) await before(list); const r = await go(); if (after) await after(list); return r; };
const wrap = (s, q) => ({ [I]: s, [Q]: q, bind: (...x) => wrap(s.bind(...x), q), run: () => trip([q], () => s.run()), all: () => trip([q], () => s.all()), first: c => trip([q], () => s.first(c)) });
W.env.DB = { prepare: q => wrap(real.prepare(q), q), batch: l => trip(l.map(s => s[Q]), () => real.batch(l.map(s => s[I]))) };
const B = W.B, C = '100501', MY2 = '100502', FOREIGN = '200501', ON = '1009001', VAULT = '1009002'; let a, op = 0;
const J = (o, s) => () => new Response(JSON.stringify(o), { status: s || 200, headers: { 'Content-Type': 'application/json' } });
async function fresh(){ before = after = null; await W.reset(); B.writes = []; B.next = {}; B.users = {}; B.user('100', { characters: { [C]: {}, [MY2]: {} } }); B.user('200'); a = await W.signIn('100'); await a.post('/api/settings/game-changes', { owner: a.owner, on: true }); await real.prepare('DELETE FROM events').run(); B.calls.length = 0; sql = []; }
const act = async (name, x) => { const n = B.calls.length, r = await a.post('/api/actions/' + name, Object.assign({ owner: a.owner, opId: 'own-test-' + String(++op).padStart(10, '0'), characterId: C, itemId: ON }, x)); r.sent = B.calls.slice(n).map(c => c.kind); r.calls = B.calls.slice(n); return r; };
const OPS = { equipItem: {}, setLockState: { state: true }, transferItem: { itemReferenceHash: 111, stackSize: 1, transferToVault: true }, pullFromPostmaster: { itemReferenceHash: 111, stackSize: 1 } };
const refused = (r, status, code) => r.status === status && r.json.error === code && r.json.sent === false && !r.sent.includes('write') && !B.writes.length;
const seen = r => [r.status, r.json, r.sent];

console.log('1. the item answer names the character of the request: that is the proof, and the list is not asked for');
for (const [name, x] of Object.entries(OPS)){
  await fresh(); const r = await act(name, x), item = r.calls.find(c => c.kind === 'item');
  ok(r.status === 200 && r.json.outcome === 'ok' && !r.sent.includes('profile') && r.sent.filter(k => k === 'item').length === 1 && r.sent.indexOf('item') < r.sent.indexOf('write') && B.writes.length === 1, name + ': item read fresh, before the one write, no list', seen(r));
  ok(item.path === '/Platform/Destiny2/3/Profile/100001/Item/' + ON + '/' && item.bnet === '100', name + ': asked under this session\'s own account, with its own sign-in', item.path);
}

console.log('2. nothing else is a proof: the list decides');
for (const [what, name, x] of [['a copy in the vault, to a character', 'transferItem', { itemId: VAULT, itemReferenceHash: 222, stackSize: 1, transferToVault: false }], ['a lock of a copy in the vault', 'setLockState', { itemId: VAULT, state: true }], ['a stack (no copy to ask about)', 'transferItem', { itemId: '0', itemReferenceHash: 333, stackSize: 5, transferToVault: true }]]){
  await fresh(); let r = await act(name, x); ok(r.status === 200 && r.sent.includes('profile'), what + ': the list is asked for', seen(r));
  await fresh(); r = await act(name, Object.assign({}, x, { characterId: FOREIGN })); ok(refused(r, 403, 'not_your_character'), what + ', another account\'s character: refused', seen(r));
  for (const how of ['timeout', 'network', 'html', J({ ErrorCode: 5 }, 503), J({ ErrorCode: 1, Response: {} })]){ await fresh(); B.queue('profile', how); r = await act(name, x); if (!refused(r, 502, 'preflight_failed')) ok(false, what + ', list unreadable', seen(r)); }
  ok(true, what + ', list unreadable in five ways: nothing sent');
}
for (const [name, x] of Object.entries(OPS)){
  await fresh(); let r = await act(name, Object.assign({}, x, { characterId: FOREIGN })); ok(refused(r, 403, 'not_your_character') && r.sent.filter(k => k === 'item').length === 1, name + ', another account\'s character: refused, as before', seen(r));
  await fresh(); r = await act(name, Object.assign({}, x, { characterId: '999' })); ok(refused(r, 403, 'not_your_character'), name + ', a character nobody has: refused', seen(r));
  if (name !== 'setLockState'){ await fresh(); r = await act(name, Object.assign({}, x, { characterId: MY2 })); ok(refused(r, 409, 'item_moved'), name + ', the copy is on another character of mine: refused', seen(r)); }
}
// answers that are not a complete answer about exactly this copy
const full = { ErrorCode: 1, Response: { item: { data: { itemHash: 111, itemInstanceId: ON } }, characterId: FOREIGN } };
for (const [what, answer] of [
  ['an error that still carries a character', J({ ErrorCode: 1623, Response: full.Response }, 500)], ['a server error with a complete body', J(full, 500)], ['no item in it', J({ ErrorCode: 1, Response: { characterId: FOREIGN } })],
  ['a copy it does not name', J({ ErrorCode: 1, Response: { item: { data: { itemHash: 111 } }, characterId: FOREIGN } })], ['an item without its definition', J({ ErrorCode: 1, Response: { item: { data: { itemInstanceId: ON } }, characterId: FOREIGN } })], ['a definition that is not a number', J({ ErrorCode: 1, Response: { item: { data: { itemHash: '111', itemInstanceId: ON } }, characterId: FOREIGN } })],
  ['another copy', J({ ErrorCode: 1, Response: { item: { data: { itemHash: 111, itemInstanceId: '42' } }, characterId: FOREIGN } })], ['throttled', J({ ErrorCode: 36, ThrottleSeconds: 1 })]]){
  await fresh(); B.queue('item', answer); const r = await act('equipItem', { characterId: FOREIGN });
  ok(refused(r, 403, 'not_your_character') && r.sent.filter(k => k === 'item').length === 1 && r.sent.includes('profile'), 'an item answer that is ' + what + ' proves no character: the list says no, nothing sent, asked once', seen(r));
}
// no readable answer at all: the change stops there, for anyone's character, without a second read to wait for
for (const [what, answer] of [['no connection', 'network'], ['a time out', 'timeout'], ['not readable', 'html']]) for (const characterId of [FOREIGN, C]){
  await fresh(); B.queue('item', answer); const r = await act('equipItem', { characterId });
  ok(refused(r, 502, 'preflight_failed') && r.sent.join() === 'item', 'an item answer that is ' + what + ': stopped at once, ' + (characterId === C ? 'my' : 'a foreign') + ' character, only the item was asked for', seen(r));
}
for (const [what, answer, status, code] of [['another copy', J({ ErrorCode: 1, Response: { item: { data: { itemHash: 111, itemInstanceId: '42' } }, characterId: C } }), 409, 'item_mismatch'], ['throttled', J({ ErrorCode: 36 }), 409, 'item_not_found'], ['not readable', 'html', 502, 'preflight_failed']]){
  await fresh(); B.queue('item', answer); const r = await act('equipItem'); ok(refused(r, status, code) && r.sent.filter(k => k === 'item').length === 1, 'my own character, and an item answer that is ' + what + ': ' + code + ', the read is not repeated', seen(r));
}
{ await fresh(); B.queue('item', J({ ErrorCode: 1, Response: { item: { data: { itemHash: 111 } }, characterId: C } })); const r = await act('equipItem'); ok(r.status === 200 && r.sent.includes('profile') && B.writes.length === 1, 'my own character, and an answer that does not name the copy: the list is asked and says yes', seen(r)); }
{ await fresh(); B.queue('item', J({ ErrorCode: 1, Response: { item: { data: { itemHash: 111, itemInstanceId: ON } }, characterId: '0' } })); const r = await act('equipItem', { characterId: '0' }); ok(refused(r, 403, 'not_your_character'), 'character "0" is nobody, whatever an answer says', seen(r)); }
{ await fresh(); B.queue('item', J({ ErrorCode: 1, Response: { item: { data: { itemHash: 111, itemInstanceId: ON } }, characterId: +C } })); const r = await act('equipItem'); ok(r.status === 200 && !r.sent.includes('profile'), 'a complete answer that names the copy itself counts', seen(r)); }

console.log('3. the outcome and its security event');
const RECORD = l => l.some(q => q.startsWith('UPDATE action_ops SET outcome'));
const state = async () => ({ ops: (await real.prepare('SELECT outcome FROM action_ops').all()).results.map(x => x.outcome).join(), events: (await real.prepare("SELECT outcome FROM events WHERE type = 'action'").all()).results.map(x => x.outcome).join() });
const cases = { ok: () => act('equipItem'), refused: () => { B.queue('write', J({ ErrorCode: 1642, ErrorStatus: 'X' }, 500)); return act('equipItem'); }, ambiguous: () => { B.queue('write', 'network'); return act('equipItem'); }, not_sent: () => act('equipItem', { itemId: VAULT }) };
for (const [want, go] of Object.entries(cases)){
  await fresh(); let r = await go(), s = await state(); const batch = sql.filter(RECORD);
  ok(s.ops === want && s.events === want && batch.length === 1 && batch[0].length === 2, want + ': both stored, in one batch', [s, batch]);
  // the batch was written, its answer never came
  await fresh(); let lost = 0; after = l => { if (RECORD(l) && !lost){ lost = 1; throw new Error('answer lost'); } }; const q = await go(); after = null; s = await state();
  ok(lost && s.ops === want && s.events === want && q.status === r.status, want + ', the answer of the batch is lost: still one outcome and one event', s);
  // it was never written
  await fresh(); lost = 0; before = l => { if (RECORD(l) && !lost){ lost = 1; throw new Error('not written'); } }; await go(); before = null; s = await state();
  ok(lost && s.ops === want && s.events === want, want + ', the batch fails once: both stored by the second try', s);
}
{ // one of the two cannot be stored at all: the other one is
  await fresh(); before = l => { if (l.some(q => q.startsWith('INSERT INTO events'))) throw new Error('events'); }; let r = await act('equipItem'); before = null; let s = await state();
  ok(r.status === 200 && r.json.outcome === 'ok' && s.ops === 'ok' && s.events === '', 'the event cannot be stored: the outcome is, and the answer is unchanged', [r.json, s]);
  await fresh(); before = l => { if (RECORD(l)) throw new Error('outcome'); }; r = await act('equipItem', { opId: 'own-lost-outcome1' }); before = null; s = await state();
  ok(r.status === 200 && s.ops === 'pending' && s.events === 'ok', 'the outcome cannot be stored: the event is, once, and the claim stays', [r.json, s]);
  B.calls.length = 0; r = await act('equipItem', { opId: 'own-lost-outcome1' }); ok(r.json.error === 'duplicate_operation' && !r.sent.includes('write') && B.writes.length === 1, 'and that operation can never be sent again', seen(r));
  await fresh(); let down = false; before = () => { if (down) throw new Error('database gone'); }; B.queue('write', () => { down = true; }); r = await act('equipItem', { opId: 'own-db-gone-0001' }); before = null; s = await state();
  ok(r.status === 200 && r.json.outcome === 'ok' && B.writes.length === 1 && s.ops === 'pending' && s.events === '', 'the database is gone right after sending: Bungie\'s answer still reaches the player, sent once', [r.json, s]);
  r = await act('equipItem', { opId: 'own-db-gone-0001' }); ok(r.json.error === 'duplicate_operation' && B.writes.length === 1, 'and it is not sent again when the database is back', seen(r));
  await fresh(); const db = W.env.DB, key = W.env.HASH_KEY; B.queue('write', () => { W.env.DB = { prepare(){ throw new Error('no database at all'); }, batch(){ throw new Error('no database at all'); } }; W.env.HASH_KEY = '%'; });
  r = await act('equipItem').finally(() => { W.env.DB = db; W.env.HASH_KEY = key; }); ok(B.writes.length === 1 && r.status !== 401 && r.json && r.json.outcome === 'ok', 'even a database or key that throws at once does not take the answer away', seen(r));
  await fresh(); before = l => { if (l.some(q => q.startsWith('INSERT INTO action_ops'))) throw new Error('claim'); }; r = await act('equipItem'); before = null;
  ok(!r.sent.includes('item') && !r.sent.includes('write') && !B.writes.length, 'the claim cannot be stored: nothing is asked and nothing is sent', seen(r));
}
{ // the first batch is written late, after the second try
  await fresh(); let held = null; const db = W.env.DB, batch = db.batch.bind(db); W.env.DB = { prepare: db.prepare.bind(db), batch: l => { if (RECORD(l.map(x => x[Q])) && !held){ held = () => batch(l); return Promise.reject(new Error('no answer yet')); } return batch(l); } };
  const r = await act('equipItem'); W.env.DB = db; await held(); const s = await state(); ok(r.status === 200 && s.ops === 'ok' && s.events === 'ok', 'a batch that is carried out only after the second try: still one event', s);
  // written, its answer lost, and the second try fails as well: the event is not stored a second time by itself
  await fresh(); let n = 0; before = l => { if (RECORD(l) && l.length === 2 && ++n === 2) throw new Error('second try'); }; after = l => { if (RECORD(l) && l.length === 2 && n === 1) throw new Error('answer lost'); }; await act('equipItem'); before = after = null;
  const q = await state(); ok(n === 2 && q.ops === 'ok' && q.events === 'ok', 'written, its answer lost, the second try failed too: still one event', [n, q]);
  // the claim's row is gone (the account was deleted meanwhile) and the first try fails: the event is still recorded
  await fresh(); n = 0; B.queue('write', async () => { await real.prepare('DELETE FROM action_ops').run(); }); before = l => { if (RECORD(l) && !n){ n = 1; throw new Error('once'); } }; await act('equipItem'); before = null;
  const d = await state(); ok(d.ops === '' && d.events === 'ok', 'the claim is gone when the outcome comes: the event is still recorded, once', d);
}
{ // a database that is very slow after the send does not hold the answer back
  await fresh(); let slow = false; before = l => slow && l.length ? new Promise(r => setTimeout(r, 4500)) : null; B.queue('write', () => { slow = true; }); const t = Date.now(), r = await act('equipItem'), took = Date.now() - t; slow = false;
  const early = (await state()).ops; await Promise.all(W.waits.splice(0)); before = null; const s = await state();
  ok(r.status === 200 && r.json.outcome === 'ok' && took > 2500 && took < 4300 && early === 'pending' && s.ops === 'ok' && s.events === 'ok', 'a slow database: the answer comes after 3 seconds, the record is finished after it', [took, early, s]);
}
{ // the same operation twice at the same moment
  await fresh(); const rs = await Promise.all([1, 2, 3, 4].map(() => act('equipItem', { opId: 'own-same-moment-1' }))), s = await state();
  ok(rs.filter(r => r.status === 200).length === 1 && rs.filter(r => r.json.error === 'duplicate_operation').length === 3 && B.writes.length === 1 && s.ops === 'ok' && s.events === 'ok', 'one operation asked for four times at once: sent once, one outcome, one event', [rs.map(r => r.status), s]);
}
console.log('4. what is stored about a change');
{ await fresh(); await act('equipItem'); const e = (await real.prepare("SELECT * FROM events WHERE type = 'action'").all()).results[0]; ok(Object.keys(e).sort().join() === 'actor,at,n,outcome,type' && /^[A-Za-z0-9_-]{16}$/.test(e.actor) && e.at > 0 && !JSON.stringify(e).includes('100'.repeat(2)), 'a fixed type, a fixed outcome, a time and the keyed hash, as before', e); }
process.exit(done() ? 1 : 0);
