// Server sync: ownership, revisions, idempotency, concurrency, deletion and purge, epochs, validation, retention.
import { world, suite } from './harness.mjs';
import { purgeDeletions, PAGE, MAX_OPS } from '../../worker/app/src/sync.js';
const { ok, done } = suite();
const W = await world();
const DAY = 864e5;
let n = 0; const opId = () => 'op-sync-' + String(++n).padStart(12, '0');
const note = (id, text, baseRev = 0, o) => Object.assign({ opId: opId(), kind: 'note', id: String(id), baseRev, deleted: false, body: { note: text } }, o);
const del = (id, baseRev, o) => Object.assign({ opId: opId(), kind: 'note', id: String(id), baseRev, deleted: true, body: null }, o);
const state = async b => (await b.get('/api/sync/state')).json;
const push = (b, s, ops, o) => b.post('/api/sync/push', Object.assign({ owner: b.owner, epoch: s.epoch, cursor: s.head, ops }, o));
const pull = (b, s, cursor = 0, base) => b.get('/api/sync/pull?owner=' + b.owner + '&epoch=' + s.epoch + '&cursor=' + cursor + '&base=' + (base == null ? 0 : base));
async function pullAll(b){ let s = await state(b), cursor = 0, out = [], base = s.floor;
  for (;;){ const r = (await pull(b, s, cursor, base)).json; out.push(...r.records); cursor = r.cursor; if (!r.more) return { records: out, head: r.head, floor: r.floor, epoch: r.epoch }; } }
async function fresh(){ await W.reset(); W.hooks = {}; return W.signIn('100', { trusted: true }); }

console.log('1. create, update, delete, pull');
{
  const a = await fresh(); const s = await state(a);
  ok(s.owner === '100:100001' && s.head === 0 && s.floor === 0 && /^[A-Za-z0-9_-]{20,}$/.test(s.epoch), 'a new account: empty, random epoch');
  const r = (await push(a, s, [note(1, 'one'), note(2, 'two')])).json;
  ok(r.head === 2 && r.results.every(x => x.status === 'ok' && x.rev === 1) && r.results.map(x => x.seq).join() === '1,2', 'creates get revision 1 and ordered change numbers', r);
  const u = (await push(a, { epoch: s.epoch, head: r.head }, [note(1, 'uno', 1)])).json;
  ok(u.results[0].rev === 2 && u.results[0].seq === 3, 'update with the current revision');
  const d = (await push(a, { epoch: s.epoch, head: 3 }, [del(2, 1)])).json;
  ok(d.results[0].status === 'ok', 'delete');
  const all = await pullAll(a);
  ok(all.records.map(x => x.id + ':' + x.rev + ':' + x.deleted).join() === '1:2:false,2:2:true' && all.records[1].body === null && all.head === 4, 'pull: latest versions in change order, deletions without content', all.records);
  ok((await pull(a, s, 3)).json.records.map(x => x.id).join() === '2' && (await pull(a, s, 4)).json.records.length === 0, 'delta pull from a cursor');
  const raw = await W.db.prepare("SELECT body, deleted_at FROM records WHERE id = '2'").first();
  ok(raw.body === null && raw.deleted_at > 0, 'a deleted record keeps no content, with a server timestamp');
}

console.log('2. conflicts, repeats, no silent overwrite');
{
  const a = await fresh(), b = await W.signIn('100'); let s = await state(a);
  await push(a, s, [note(1, 'base')]); s = await state(a);
  const first = note(1, 'from A', 1);
  ok((await push(a, s, [first])).json.results[0].status === 'ok', 'device A writes revision 2');
  const c = (await push(b, s, [note(1, 'from B', 1)])).json.results[0];
  ok(c.status === 'conflict' && c.reason === 'changed' && c.server.rev === 2 && c.server.body.note === 'from A', 'device B on the old revision: conflict with the server version, nothing written', c);
  ok((await pullAll(a)).records[0].body.note === 'from A', 'the server keeps the newer value');
  const again = (await push(a, s, [first])).json;
  ok(again.results[0].status === 'ok' && again.results[0].repeated && again.results[0].rev === 2 && again.head === 2, 'a retried operation answers the same and changes nothing', again);
  ok((await push(a, s, [Object.assign({}, first, { body: { note: 'changed under the same id' } })])).json.results[0].reason === 'op_id_reused', 'an operation id cannot be reused for different content');
  const dc = (await push(b, await state(b), [del(1, 1)])).json.results[0];
  ok(dc.status === 'conflict' && dc.reason === 'changed', 'deleting a record someone else just changed: conflict');
  await push(a, await state(a), [del(1, 2)]);
  const un = (await push(b, await state(b), [note(1, 'back', 3)])).json.results[0];
  ok(un.status === 'conflict' && un.reason === 'deleted' && un.server.deleted, 'writing over a deletion is a conflict, even with its revision');
  ok((await push(b, await state(b), [note(1, 'back', 0)])).json.results[0].reason === 'deleted', 'creating that id again is refused too');
  ok((await push(b, await state(b), [del(1, 1)])).json.results[0].status === 'ok', 'deleting it again is harmless');
  ok((await push(b, await state(b), [note(99, 'x', 4)])).json.results[0].status === 'gone', 'an update of an id the server does not have is never turned into a create');
}

console.log('3. ownership');
{
  const a = await fresh(), x = await W.signIn('101'); const s = await state(a), sx = await state(x);
  await push(a, s, [note(1, 'A private')]);
  ok((await x.post('/api/sync/push', { owner: a.owner, epoch: s.epoch, cursor: 0, ops: [note(2, 'intrude')] })).json.error === 'account_mismatch', 'push naming another account: refused');
  ok((await x.get('/api/sync/pull?owner=' + a.owner + '&epoch=' + s.epoch + '&cursor=0')).json.error === 'account_mismatch', 'pull naming another account: refused');
  ok((await pull(x, s)).json.error === 'epoch_changed', 'another account\'s epoch is useless');
  ok((await pullAll(x)).records.length === 0, 'nothing of one account is visible to another');
  await push(x, sx, [note(1, 'X own')]);
  ok((await pullAll(a)).records[0].body.note === 'A private' && (await pullAll(x)).records[0].body.note === 'X own', 'the same record id in two accounts stays separate');
  ok((await W.browser().get('/api/sync/state')).status === 401, 'signed out: nothing');
  ok((await push(a, s, [note(3, 'x')], { bnet_id: '101' })).json.error === 'unknown_field', 'no extra owner fields accepted');
}

console.log('4. concurrency');
{
  const a = await fresh(); const s = await state(a);
  const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => push(a, s, [note(100 + i, 'n' + i), note(200 + i, 'm' + i)])));
  const applied = rs.flatMap(r => (r.json.results || []).filter(x => x.status === 'ok'));
  const busy = rs.filter(r => r.status === 503).length;
  const all = await pullAll(a);
  ok(applied.length === all.records.length && applied.length + busy * 2 === 24 && new Set(all.records.map(r => r.seq)).size === all.records.length && all.head === all.records.length, '12 pushes at once: every applied change exactly once, unique numbers, no lost update', [applied.length, busy, all.head]);
  ok(applied.length >= 8, 'at least four of the twelve apply (one per attempt round); the others are told to retry', [applied.length, busy]);
  await push(a, await state(a), [note(1, 'v1')]); const t = await state(a);
  const same = await Promise.all(Array.from({ length: 8 }, (_, i) => push(a, t, [note(1, 'writer ' + i, 1)])));
  const res = same.map(r => r.status === 503 ? 'busy' : r.json.results[0].status);
  ok(res.filter(x => x === 'ok').length === 1 && res.every(x => ['ok', 'conflict', 'busy'].includes(x)), 'eight writers on one revision: exactly one wins', res);
  const op = note(500, 'once'), twice = await Promise.all([push(a, await state(a), [op]), push(a, await state(a), [op])]);
  ok(twice.every(r => r.json.results[0].status === 'ok') && (await W.count('records', "id = '500'")) === 1 && (await W.count('sync_ops', "op_id = '" + op.opId + "'")) === 1, 'the same operation sent twice at once: applied once');
}
{
  const a = await fresh(); let s = await state(a);
  W.hooks['push-write'] = [async () => { await push(a, s, [note(1, 'interloper')]); }];
  const r = (await push(a, s, [note(1, 'slow')])).json.results[0];
  ok(r.status === 'conflict' && r.server.body.note === 'interloper', 'a write that lands between read and commit makes the guard fail; the plan is redone', r);
  ok((await W.count('sync_guard')) === 0, 'the guard leaves nothing behind');
}

console.log('5. purge and resurrection');
{
  const a = await fresh(), stale = await W.signIn('100', { trusted: true }); let s = await state(a);
  await push(a, s, [note(1, 'doomed'), note(2, 'kept')]);
  const seen = await state(stale);                                    // the stale device has seen revision 1 of both
  await push(a, await state(a), [del(1, 1)]);
  await W.app.scheduled({}, W.env);
  W.advance(400 * DAY); await W.app.scheduled({}, W.env);
  ok((await W.count('records', 'deleted = 1')) === 1 && (await W.count('retired')) === 0, 'no retention configured: deletion records are kept, nothing is purged');
  await a.signIn('100', { trusted: true }); await stale.signIn('100', { trusted: true });
  W.env.TOMBSTONE_DAYS = '180'; await W.app.scheduled({}, W.env); delete W.env.TOMBSTONE_DAYS;
  const now = await state(a);
  ok((await W.count('records', 'deleted = 1')) === 0 && (await W.count('retired')) === 1 && now.floor === 3 && now.head === 3, 'with retention: record removed, id retired, floor raised', now);
  const rp = await push(stale, seen, [note(1, 'edited offline', 1)]);
  ok(rp.status === 409 && rp.json.error === 'resync_required' && rp.json.floor === 3, 'a device that never saw the deletion cannot push', rp.json);
  ok((await push(stale, seen, [note(1, 'create again', 0)])).json.error === 'resync_required', 'not even as a create');
  ok((await pull(stale, seen, seen.head)).json.error === 'resync_required', 'and cannot pull a delta that would hide the deletion');
  const full = await pullAll(stale);
  ok(full.records.map(r => r.id).join() === '2', 'its full read shows what exists now');
  const cheat = (await push(stale, await state(stale), [note(1, 'resurrect', 0)])).json.results[0];
  ok(cheat.status === 'gone' && (await W.count('records', "id = '1'")) === 0, 'even with a current cursor the retired id is never created again', cheat);
  ok((await push(stale, await state(stale), [note(1, 'resurrect', 7)])).json.results[0].status === 'gone', 'with any base revision');
  ok((await push(stale, await state(stale), [del(1, 1)])).json.results[0].status === 'ok', 'deleting it again is harmless');
  const stored = (await W.db.prepare('SELECT * FROM retired').first());
  ok(!JSON.stringify(stored).includes('"1"') && /^[A-Za-z0-9_-]{43}$/.test(stored.id_hash), 'the retired entry is only a hash');
}
{
  const a = await fresh(); let s = await state(a);
  const create = note(7, 'lost response');
  await push(a, s, [create]); await push(a, await state(a), [del(7, 1)]);
  W.advance(200 * DAY); await a.signIn('100', { trusted: true });
  await purgeDeletions(W.app.deps, W.env, 180);
  await W.db.prepare('DELETE FROM sync_ops').run();                    // operation records purged as well
  ok((await push(a, s, [create])).json.error === 'resync_required', 'a create whose answer was lost, replayed after delete and purge: refused');
  ok((await push(a, await state(a), [create])).json.results[0].status === 'gone' && (await W.count('records')) === 0, 'and refused again with a current cursor, even without the operation record');
}
{
  const a = await fresh(); let s = await state(a);
  await push(a, s, Array.from({ length: MAX_OPS }, (_, i) => note(1000 + i, 'p' + i)));
  await push(a, await state(a), Array.from({ length: MAX_OPS }, (_, i) => note(2000 + i, 'q' + i)));
  await push(a, await state(a), Array.from({ length: 20 }, (_, i) => note(3000 + i, 'r' + i)));
  await push(a, await state(a), [del(3019, 1)]);
  W.advance(200 * DAY); await a.signIn('100', { trusted: true }); await purgeDeletions(W.app.deps, W.env, 180);
  const all = await pullAll(a), st = await state(a);
  ok(st.floor === st.head && all.records.length === MAX_OPS * 2 + 19 && all.records.length > PAGE * 2, 'a full read pages through numbers below the floor', [st, all.records.length]);
  const p1 = (await pull(a, st, 0, st.floor)).json;
  ok(p1.more && p1.cursor < st.floor && (await pull(a, st, p1.cursor, 0)).json.error === 'resync_required', 'a delta from below the floor without having started a full read: refused');
  let cursor = p1.cursor, last; do { last = (await pull(a, st, cursor, st.floor)).json; cursor = last.cursor; } while (last.more);
  ok(cursor === st.head, 'the last page hands out the head, so the next push is accepted');
  ok((await push(a, { epoch: st.epoch, head: cursor }, [note(1, 'after')])).json.results[0].status === 'ok', 'push accepted');
  // a purge in the middle of a full read restarts it
  const q1 = (await pull(a, await state(a), 0, st.floor)).json;
  await push(a, await state(a), [del(1000, 1)]); W.advance(200 * DAY); await a.signIn('100', { trusted: true }); await purgeDeletions(W.app.deps, W.env, 180);
  ok((await pull(a, await state(a), q1.cursor, st.floor)).json.error === 'resync_required', 'a purge during a full read: start over');
}
{
  // purge and push at the same time
  const a = await fresh(); let s = await state(a);
  await push(a, s, [note(1, 'x'), note(2, 'y')]); await push(a, await state(a), [del(1, 1)]);
  W.advance(200 * DAY); await a.signIn('100', { trusted: true }); s = await state(a);
  W.hooks['push-write'] = [() => purgeDeletions(W.app.deps, W.env, 180)];
  const r = await push(a, s, [note(2, 'y2', 1), note(1, 'again', 0)]);
  ok((await W.count('records', "id = '1' AND deleted = 0")) === 0, 'a purge landing during a push cannot let the deleted id back', r.json);
}

console.log('5a. the approved retention (the values in wrangler.toml)');
{
  const toml = (await import('node:fs')).readFileSync(new URL('../../worker/app/wrangler.toml', import.meta.url), 'utf8');
  const v = k => (toml.match(new RegExp('^' + k + ' = "([0-9]+)"', 'm')) || [])[1];
  ok(v('TOMBSTONE_DAYS') === '180' && v('AUDIT_DAYS') === '90', 'configured: 180 and 90 days');
  const a = await fresh(); const s = await state(a);
  await push(a, s, [note(1, 'x'), note(2, 'y')]); await push(a, await state(a), [del(1, 1)]);
  const env = Object.assign({}, W.env, { TOMBSTONE_DAYS: v('TOMBSTONE_DAYS'), AUDIT_DAYS: v('AUDIT_DAYS') });
  W.advance(89 * DAY); await W.app.scheduled({}, env);
  ok((await W.count('events', "type <> 'cleanup'")) > 0, '89 days: events kept');
  W.advance(2 * DAY); await W.app.scheduled({}, env);
  ok((await W.count('events', 'at < ' + (W.now() - 90 * DAY))) === 0 && (await W.count('events', "type <> 'cleanup'")) === 0, '91 days: older events removed');
  W.advance(88 * DAY); await W.app.scheduled({}, env);
  ok((await W.count('records', 'deleted = 1')) === 1 && (await W.count('retired')) === 0, '179 days: the deletion record is kept');
  W.advance(2 * DAY); await W.app.scheduled({}, env);
  ok((await W.count('records', 'deleted = 1')) === 0 && (await W.count('retired')) === 1, '181 days: removed, its id retired');
  W.advance(3650 * DAY); await W.app.scheduled({}, env);
  await a.signIn('100');
  ok((await W.count('retired')) === 1 && (await push(a, await state(a), [note(1, 'back')])).json.results[0].status === 'gone', 'ten years later the id still cannot come back');
  await push(a, await state(a), [del(2, 1)]); W.advance(400 * DAY);
  for (const bad of ['0', '-1', '1.5', 'forever', '']) await W.app.scheduled({}, Object.assign({}, W.env, { TOMBSTONE_DAYS: bad }));
  ok((await W.count('records', 'deleted = 1')) === 1, 'a value that is not a whole number of days purges nothing');
  await a.signIn('100'); await a.post('/api/account/delete', { confirm: 'DELETE' });
  ok((await W.count('retired')) === 0 && (await W.count('records')) === 0, 'deleting the account\'s data removes the retired ids too');
}

console.log('6. deleting the account\'s data');
{
  const a = await fresh(); let s = await state(a);
  await push(a, s, [note(1, 'mine')]);
  const old = await state(a);
  await a.signIn('100'); await a.post('/api/account/delete', { confirm: 'DELETE' });
  await a.signIn('100');
  ok((await push(a, old, [note(1, 'old device', 0)])).json.error === 'epoch_changed' && (await pull(a, old, old.head)).json.error === 'epoch_changed', 'a device holding the old epoch can neither push nor pull');
  ok((await W.count('records')) === 0, 'nothing comes back');
  const s2 = await state(a);
  W.hooks['push-write'] = [async () => { await a.post('/api/account/delete', { confirm: 'DELETE' }); }];
  const r = await push(a, s2, [note(5, 'racing delete')]);
  ok(r.status >= 400 && (await W.count('records')) === 0 && (await W.count('sync_owners')) === 0, 'a push racing the deletion writes nothing', r.json);
}

console.log('7. validation, limits, failures');
{
  const a = await fresh(); const s = await state(a);
  const one = async o => (await push(a, s, [Object.assign({ opId: opId(), baseRev: 0, deleted: false }, o)])).json;
  const build = over => ({ kind: 'build', id: 'lo_abc123_def456', body: Object.assign({ schema: 'd2rc.loadout', v: 1, form: 'owned', id: 'lo_abc123_def456', name: 'B', account: { membershipType: 3, membershipId: '100001' }, items: [{ slot: 'helmet', hash: 5, id: '6917529000000000001' }] }, over) });
  ok((await one(build())).results[0].status === 'ok' && (await pullAll(a)).records.find(r => r.kind === 'build').body.items[0].id === '6917529000000000001', 'a saved build is stored as sent, 64 bit ids as strings');
  const bad = async (o, reason) => { const r = await one(o); const got = r.results ? r.results[0].reason : r.error; if (got !== reason) ok(false, 'expected ' + reason + ' got ' + got, o); };
  const B2 = (id, over) => { const b = build(Object.assign({ id }, over)); b.id = id; return b; };
  await bad(B2('lo_zzzzzz_000001', { account: { membershipId: '999' } }), 'wrong_account');
  await bad(B2('lo_zzzzzz_000002', { schema: 'dim.loadout' }), 'not_a_build');
  await bad(Object.assign(B2('lo_zzzzzz_000003'), { body: { schema: 'd2rc.loadout', v: 1, form: 'owned', id: 'lo_other_000000' } }), 'not_a_build');
  await bad(B2('lo_zzzzzz_000004', { v: 9 }), 'not_a_build');
  await bad(B2('lo_zzzzzz_000005', { ext: { access_token: 'x' } }), 'credentials_refused');
  await bad(B2('lo_zzzzzz_000006', { ext: { deep: [{ refresh_token: 'x' }] } }), 'credentials_refused');
  await bad(B2('lo_zzzzzz_000007', { notes: 'n'.repeat(70000) }), 'too_large');
  await bad({ kind: 'note', id: '8', body: { note: 'x', extra: 1 } }, 'not_a_note');
  await bad({ kind: 'tag', id: '8', body: { tags: ['k'.repeat(50)] } }, 'not_a_tag');
  await bad({ kind: 'setting', id: 'rollPrefs', body: { value: 1, other: 2 } }, 'not_a_setting');
  await bad({ kind: 'note', id: '9', body: 'text' }, 'bad_body');
  for (const [o, e] of [[{ kind: 'setting', id: 'applyPerks', body: { value: '1' } }, 'bad_id'], [{ kind: 'setting', id: 'gameChanges', body: { value: 1 } }, 'bad_id'], [{ kind: 'setting', id: 'auth', body: { value: 1 } }, 'bad_id'],
    [{ kind: 'inventory', id: '1', body: {} }, 'bad_kind'], [{ kind: 'note', id: '../1', body: { note: 'x' } }, 'bad_id'], [{ kind: 'note', id: '1', body: { note: 'x' }, baseRev: -1 }, 'bad_baseRev'], [{ kind: 'note', id: '1', body: { note: 'x' }, rev: 9 }, 'unknown_field']]) await bad(o, e);
  ok((await W.count('records')) === 1, 'refused records (security switches, tokens, inventory, wrong account, oversized) are never stored');
  ok((await push(a, s, Array.from({ length: MAX_OPS + 1 }, (_, i) => note(i, 'x')))).json.error === 'bad_ops', 'batch size bounded');
  ok((await push(a, s, [note(1, 'a'), note(1, 'b')])).json.error === 'duplicate_record', 'one change per record per push');
  ok((await a.post('/api/sync/push', 'x'.repeat(600 * 1024))).status === 413, 'request size bounded');
  ok((await push(a, { epoch: s.epoch, head: 999 }, [note(1, 'x')])).json.error === 'resync_required', 'a cursor from the future is not trusted');
  for (let i = 0; i < 20; i++) await W.db.prepare("INSERT INTO records VALUES ('100:100001', 'setting', ?1, 1, ?2, 0, '{}', 0, NULL)").bind('pad' + i, 1000 + i).run();
  ok((await one({ kind: 'setting', id: 'rollPrefs', body: { value: {} } })).results[0].reason === 'quota', 'per kind quota');
}
{
  const a = await fresh(); const s = await state(a);
  const real = W.db;
  W.env.DB = { prepare: sql => real.prepare(sql), batch: list => list.length > 5 ? real.batch([...list.slice(0, -1), real.prepare('INSERT INTO sync_guard (ok) VALUES (NULL)').bind()]).catch(() => { throw new Error('D1_ERROR: simulated outage'); }) : real.batch(list) };
  const r = await push(a, s, [note(1, 'a'), note(2, 'b'), note(3, 'c')]);
  W.env.DB = real;
  ok(r.status === 503 && r.json.error === 'storage_unavailable' && (await W.count('records')) === 0 && (await W.count('sync_ops')) === 0, 'a failed write leaves nothing half done', r.json);
  ok((await push(a, s, [note(1, 'a')])).json.results[0].status === 'ok', 'and the client can retry');
}

console.log('7b. the quota counts live records, for each kind by itself');
{
  const a = await fresh(); const s = await state(a), fill = (kind, n, gone) => W.db.prepare("WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ?3) INSERT INTO records (owner, kind, id, rev, seq, deleted, body, updated_at) SELECT ?1, ?2, 'q' || CAST(i AS INTEGER), 1, i, ?4, '{}', 0 FROM c").bind(a.owner, kind, n, gone).run();
  await fill('search', 200, 0); await W.db.prepare('UPDATE sync_owners SET seq = 200 WHERE owner = ?1').bind(a.owner).run();
  const search = (id, over) => Object.assign({ opId: opId(), kind: 'search', id, baseRev: 0, deleted: false, body: { q: 'x' } }, over), at = async () => (await W.db.prepare('SELECT seq FROM sync_owners WHERE owner = ?1').bind(a.owner).first()).seq;
  const send = async ops => (await a.post('/api/sync/push', { owner: a.owner, epoch: s.epoch, cursor: await at(), ops })).json.results.map(r => r.status + (r.reason ? ':' + r.reason : ''));
  let r = await send([note(1, 'first'), search('full')]); ok(r.join() === 'ok,invalid:quota', 'one upload adds to two kinds, only the full one is refused', r);
  r = await send([search('q1', { baseRev: 1, deleted: true, body: null })]); const again = await send([search('fits', {})]), over = await send([search('one-more', {})]);
  ok(r.join() === 'ok' && again.join() === 'ok' && over.join() === 'invalid:quota', 'a removed record makes room for exactly one', [r, again, over]);
}

console.log('8. push is rate limited before its body is read (checkpoint 5, L3)');
{
  const a = await fresh(); const s = await state(a);
  W.advance(60e3 - (W.now() % 60e3) + 50);   // start of a rate limit window, so the loop stays inside one (a boundary mid-loop restarts the count: section 27 of docs/05i-checkpoint-5-review.md)
  for (let i = 0; i < 60; i++) await push(a, s, []);   // each fails validation (empty ops) after the limit already counted it
  // the 61st request's body is garbage, far over the size limit: if the limit still ran only after reading it (as
  // before this fix), this would answer 413 instead, and an oversized flood would never reach the rate limit
  const r = await a.post('/api/sync/push', 'x'.repeat(600 * 1024));
  ok(r.status === 429 && r.json.error === 'rate_limited', 'the 61st push in the window is refused before its oversized body is ever read', r.json);
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
