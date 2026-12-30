// What the server stores about who is asking: request counters hold a keyed, daily tag and never an address or an account
// id; a request that was under way when the account was deleted leaves nothing behind; the daily cleanup keeps going when
// one step fails and says so. Synthetic addresses, accounts and keys only.
import { world, suite, gate, key } from './harness.mjs';
import { counterKey, limit, PUBLIC_READ_MAX } from '../../worker/app/src/limits.js';
import { MAX_OPS } from '../../worker/app/src/sync.js';
const { ok, done } = suite();
const W = await world();
const DAY = 864e5, V4 = '203.0.113.7', V6 = '2001:db8:1:2:3:4:5:6';
const rows = async t => (await W.db.prepare('SELECT * FROM ' + t).all()).results;
const TABLES = (await W.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'").all()).results.map(r => r.name);
const dump = async () => JSON.stringify(await Promise.all(TABLES.map(rows)));
const startOfWindow = ms => W.advance(ms - (W.now() % ms) + 50);
const codeOf = async f => { try { await f(); return 'ok'; } catch (e){ return e.code || e.message; } };
const logs = []; const realError = console.error; console.error = (...a) => { logs.push(a.map(String).join(' ')); };

console.log('1. nothing stored or handed on names an address or an account in a counter');
{
  await W.reset(); W.seen.length = 0;
  const passed = [];
  const env = Object.assign({}, W.env, { READ_LIMITER: { limit: async o => { passed.push(o.key); return { success: true }; } } });
  const a = await W.signIn('77777777777');
  for (const ip of [V4, V6]){ a.ip = ip; await a.get('/api/public/manifest', { env }); await a.login({}); }
  await a.get('/api/bungie/profile?components=200', { env });
  await a.post('/api/settings/game-changes', { owner: a.owner, on: true });
  await a.get('/api/account/export'); await a.post('/api/account/disconnect');
  const all = await dump(), keys = (await rows('limits')).map(r => r.key);
  ok(keys.every(k => !k.includes('77777777777')) && TABLES.length >= 15 && !all.includes(V4) && !all.includes(V6), 'no table holds an address, public reads included', TABLES);
  for (const p of ['public', 'login', 'callback', 'read', 'gc', 'export', 'danger']) ok(keys.some(k => k.startsWith(p + '|')), 'a counter was written for ' + p, keys);
  ok(keys.length > 0 && keys.every(k => /^[a-z]+\|[A-Za-z0-9_-]{24}$/.test(k)), 'every counter key is a purpose and a tag, nothing else', keys);
  ok(passed.length === 3 && passed.every(k => /^(public|read)\|[A-Za-z0-9_-]{24}$/.test(k)), 'the optional platform limiter gets the tag too', passed);
  const said = W.seen.join('\n') + logs.join('\n');
  ok(!said.includes(V4) && !said.includes(V6), 'no answer, header or log line carries an address');
}

console.log('2. tags: stable for a day, different for each purpose, day, address and key');
{
  const env = { HASH_KEY: key() }, noon = 20000 * DAY + DAY / 2, k = (s, t = noon, e = env) => counterKey(e, s, t);
  ok(await k('public|' + V4) === await k('public|' + V4, noon + DAY / 2 - 1), 'the same all day (UTC)');
  const tags = await Promise.all([k('public|' + V4), k('login|' + V4), k('callback|' + V4), k('public|' + V4, noon + DAY / 2), k('public|' + V4, noon - DAY), k('public|203.0.113.8'), k('public|' + V6), k('public|2001:db8:1:2:3:4:5:7'), k('public|' + V4, noon, { HASH_KEY: key() })]);
  ok(new Set(tags.map(t => t.split('|')[1])).size === tags.length, 'purpose, day, IPv4, IPv6 and environment key each change the tag', tags);
  const swap = { HASH_KEY: env.HASH_KEY }, before = await k('public|' + V4, noon, swap); swap.HASH_KEY = key();
  ok(await k('public|' + V4, noon, swap) !== before, 'a replaced key counts at once: nothing derived from the old one is kept');
  for (const bad of ['203.0.113.7', '|203.0.113.7', 'public|', '1|x', '']){ const e = await codeOf(() => k(bad)); ok(/needs a purpose/.test(e) && !e.includes('203'), 'refused without a purpose and a value, and the message names neither: ' + JSON.stringify(bad.slice(0, 3)), e); }
}

console.log('3. the limits themselves hold as before');
{
  await W.reset(); startOfWindow(60e3);
  const hit = async (b, n) => { let s = 0; for (let i = 0; i < n; i++) s = (await b.get('/api/public/manifest')).status; return s; };
  const six = W.browser(); six.ip = V6;
  ok(await hit(six, PUBLIC_READ_MAX) === 200 && await hit(six, 1) === 429, 'an IPv6 address: ' + PUBLIC_READ_MAX + ' reads, then refused');
  const other = W.browser(); other.ip = '2001:db8:1:2:3:4:5:7';
  ok(await hit(other, 1) === 200, 'another address has its own count');
  ok((await six.login({})).status === 303, 'reads and sign-ins do not share a count');
  // no address at all: one shared count, never an unlimited one
  const none = () => W.app.fetch(new Request('https://app.test/api/public/manifest'), W.env, W.ctx).then(r => r.status);
  let last = 0; for (let i = 0; i <= PUBLIC_READ_MAX; i++) last = await none();
  ok(last === 429, 'requests without an address share one bounded count');
  const both = await Promise.all(Array.from({ length: 40 }, () => codeOf(() => limit(W.app.deps, W.env, 'test|together', 25, 60))));
  ok(both.filter(x => x === 'ok').length === 25, 'still exact when requests arrive together', both.filter(x => x === 'ok').length);
}

console.log('4. midnight: the change of tag never shortens a window');
{
  await W.reset();
  for (const sec of [60, 3600]){
    W.advance(DAY - (W.now() % DAY) - 2000);   // two seconds before midnight UTC
    const deps = { now: W.now }, call = () => codeOf(() => limit(deps, W.env, 'edge|' + sec, 3, sec));
    const late = []; for (let i = 0; i < 4; i++) late.push(await call());
    ok(late.join() === 'ok,ok,ok,rate_limited', sec + ' s: full before midnight', late);
    W.advance(2100);
    const next = []; for (let i = 0; i < 4; i++) next.push(await call());
    ok(next.join() === 'ok,ok,ok,rate_limited', sec + ' s: one new window after midnight with the same limit', next);
    W.advance(sec * 500); ok(await call() === 'rate_limited', sec + ' s: and it lasts its full length');
  }
  ok(/divide a day/.test(await codeOf(() => limit({ now: W.now }, W.env, 'edge|x', 3, 7 * 3600))), 'a window that does not divide a day is refused');
  // the clock is read once: a request across midnight cannot get the old day with the new window
  let reads = 0; await limit({ now: () => { reads++; return W.now(); } }, W.env, 'edge|once', 3, 60);
  ok(reads === 1, 'one clock value for the day and the window');
}

console.log('5. it fails closed');
{
  await W.reset(); logs.length = 0;
  const a = W.browser(), n = W.B.calls.length;
  const broken = Object.assign({}, W.env, { DB: { prepare: () => { throw new Error('D1 down for ' + V4); } } });
  const r = await a.get('/api/public/manifest', { env: broken });
  ok(r.status === 500 && W.B.calls.length === n && !r.text.includes(V4) && logs.length > 0 && !logs.join().includes(V4), 'counter store down: refused, nothing sent on, the address in no answer and no log', [r.status, logs]);
  ok((await a.get('/api/public/manifest', { env: Object.assign({}, W.env, { HASH_KEY: undefined }) })).status === 503, 'no key: not configured, never a plain address');
}

console.log('6. a request under way when the account is deleted leaves nothing behind');
{
  const run = async (hook, start, table) => {
    await W.reset();
    const a = await W.signIn('100'), other = await W.signIn('101'); await other.get('/api/sync/state');
    const g = gate(); W.hooks[hook] = [g.wait];
    const pending = start(a); await g.reached;
    const b = await W.signIn('100');   // a second device deletes everything meanwhile
    ok((await b.post('/api/account/delete', { confirm: 'DELETE' })).status === 200, hook + ': deleted while the request waits');
    g.open(); const r = await pending;
    ok(r.status === 401 && r.json.error === 'signin_required', hook + ': the late request is refused', [r.status, r.json]);
    ok((await W.count(table, "bnet_id = '100'")) === 0 && (await W.count('sync_owners', "bnet_id = '101'")) === 1, hook + ': no row for the deleted account, the other account untouched');
    const again = await W.signIn('100');
    ok((await again.get('/api/settings/game-changes')).json.on === false, hook + ': a later sign-in starts with in-game changes off');
  };
  W.env.WRITES_ENABLED = 'true';   // a deployment that sends changes: without it no new "on" is stored at all
  await run('consent-write', a => a.post('/api/settings/game-changes', { owner: a.owner, on: true }), 'game_changes');
  await run('owner-row', a => a.get('/api/sync/state'), 'sync_owners');
  // a live change (staging only): refused before anything is sent, and no record of it stays
  {
    await W.reset(); W.B.writes.length = 0;
    const a = await W.signIn('100'); await a.post('/api/settings/game-changes', { owner: a.owner, on: true });
    const g = gate(); W.hooks.open = [g.wait];   // right before the one batch that reads the session and claims
    const body = { owner: a.owner, opId: 'synthetic-op-000001', characterId: '100501', itemId: '1009001' };
    const pending = a.post('/api/actions/equipItem', body); await g.reached;
    await (await W.signIn('100')).post('/api/account/delete', { confirm: 'DELETE' }); g.open();
    const r = await pending;
    ok(r.status === 401 && r.json.error === 'signin_required' && r.json.sent === false && W.B.writes.length === 0, 'claim: the late change is refused and nothing was sent', [r.status, r.json]);
    ok((await W.count('action_ops')) === 0, 'claim: no record of it stays');
    // the same while its token is renewed first: then the claim comes later, by itself
    { await W.reset(); W.B.writes.length = 0; const a2 = await W.signIn('100'); await a2.post('/api/settings/game-changes', { owner: a2.owner, on: true }); await W.db.prepare('UPDATE grants SET access_exp = ' + (W.now() + 120e3)).run();
      const g2 = gate(); W.hooks.claim = [g2.wait]; const late = a2.post('/api/actions/equipItem', Object.assign({}, body, { owner: a2.owner, opId: 'synthetic-op-000002' })); await g2.reached;
      await (await W.signIn('100')).post('/api/account/delete', { confirm: 'DELETE' }); g2.open(); const r2 = await late;
      ok(r2.status === 401 && r2.json.error === 'signin_required' && (await W.count('action_ops')) === 0 && W.B.writes.length === 0, 'claim after a renewal: the late change is refused, nothing was sent and no record of it stays', [r2.status, r2.json, await W.count('action_ops')]); }
    // a repeated id is a duplicate also when the session ended meanwhile: the first one may have been sent
    const c = await W.signIn('100'); await c.post('/api/settings/game-changes', { owner: c.owner, on: true });
    const first = await c.post('/api/actions/equipItem', body), h = gate(); W.hooks.claim = [h.wait];
    const again = c.post('/api/actions/equipItem', body); await h.reached; await W.db.prepare('DELETE FROM sessions').run(); h.open();
    const d2 = await again;
    ok(first.status === 200 && d2.status === 409 && d2.json.error === 'duplicate_operation' && d2.json.sent === undefined && W.B.writes.length === 1, 'claim: a repeated id is never called unsent', [first.status, d2.json, W.B.writes.length]);
    ok((await rows('limits')).some(x => /^act\|[A-Za-z0-9_-]{24}$/.test(x.key)), 'its counter holds a tag as well');
  }
  delete W.env.WRITES_ENABLED;
  // turning it off counts even when the session ends meanwhile
  await W.reset(); const d = await W.signIn('100'); await d.post('/api/settings/game-changes', { owner: d.owner, on: true });
  const g = gate(); W.hooks['consent-write'] = [g.wait]; const off = d.post('/api/settings/game-changes', { owner: d.owner, on: false }); await g.reached;
  await W.db.prepare('DELETE FROM sessions').run(); g.open();
  ok((await off).status === 200 && (await W.count('game_changes', 'allow = 1')) === 0, 'off is saved although the session has just ended');
  // two first requests at once still both work (the loser of the insert reads the winner's row)
  await W.reset(); const c = await W.signIn('100');
  const two = await Promise.all([c.get('/api/sync/state'), c.get('/api/sync/state')]);
  ok(two.every(r => r.status === 200) && two[0].json.epoch === two[1].json.epoch, 'two first requests at once get the same row');
}

console.log('7. what a deletion leaves: as the dialog says');
{
  await W.reset(); const a = await W.signIn('100');
  await a.post('/api/account/delete', { confirm: 'DELETE' });
  const ev = await rows('events'), all = await dump();
  ok(ev.some(e => e.type === 'delete_account') && ev.every(e => /^(-|[A-Za-z0-9_-]{16})$/.test(e.actor)), 'the security log stays, with a keyed hash');
  ok(!all.includes('"100"') && !all.includes('100:') && !all.includes('100001'), 'no table holds the account id any more', all.slice(0, 400));
  W.advance(2 * DAY); await W.app.scheduled({}, Object.assign({}, W.env, { AUDIT_DAYS: '90' }));
  ok((await W.count('limits')) === 0, 'the counters go with the next cleanup');
  W.advance(90 * DAY); await W.app.scheduled({}, Object.assign({}, W.env, { AUDIT_DAYS: '90' }));
  ok((await W.count('events', "type <> 'cleanup'")) === 0, 'the security log entries go after 90 days');
}

console.log('8. the daily cleanup: one failing step does not stop the others, and it shows');
{
  const env = Object.assign({}, W.env, { AUDIT_DAYS: '90', OPS_DAYS: '90', TOMBSTONE_DAYS: '180' });
  const seed = async () => {
    await W.reset(); const old = W.now() - 400 * DAY;
    await W.db.batch([
      W.db.prepare("INSERT INTO limits (key, window, count, expires_at) VALUES ('test|x', 1, 1, ?1)").bind(old),
      W.db.prepare("INSERT INTO events (at, type, actor, outcome) VALUES (?1, 'signin', '-', 'ok')").bind(old),
      W.db.prepare("INSERT INTO sync_ops (owner, op_id, op_hash, rev, seq, at) VALUES ('1:1', 'o', 'h', 1, 1, ?1)").bind(old),
      W.db.prepare("INSERT INTO sync_owners (owner, bnet_id, epoch, seq, floor, ver, created_at) VALUES ('1:1', '1', 'e', 1, 0, 0, ?1)").bind(old),
      W.db.prepare("INSERT INTO records (owner, kind, id, rev, seq, deleted, updated_at, deleted_at) VALUES ('1:1', 'build', 'lo_gone01', 1, 1, 1, ?1, ?1)").bind(old)]);
  };
  const left = async () => ({ limits: await W.count('limits'), events: await W.count('events', "type = 'signin'"), ops: await W.count('sync_ops'), records: await W.count('records') });
  const mark = async () => (await W.db.prepare("SELECT actor, outcome FROM events WHERE type = 'cleanup'").all()).results;
  await seed(); await W.app.scheduled({}, env);
  ok(Object.values(await left()).every(n => n === 0) && JSON.stringify(await mark()) === '[{"actor":"-","outcome":"ok"}]', 'a good run: everything expired is gone, one event without an account', [await left(), await mark()]);
  // a database that refuses one table
  const refuse = re => ({ prepare: q => { if (re.test(q)) throw new Error('refused'); return W.db.prepare(q); }, batch: s => W.db.batch(s) });
  for (const [name, re] of [['limits', /DELETE FROM limits/], ['events', /DELETE FROM events/], ['ops', /DELETE FROM sync_ops/], ['records', /SELECT DISTINCT owner FROM records/]]){
    await seed(); const e = await codeOf(() => W.app.scheduled({}, Object.assign({}, env, { DB: refuse(re) })));
    const l = await left();
    ok(e === 'cleanup incomplete' && l[name] === 1 && Object.entries(l).every(([k, n]) => k === name || n === 0) && (await mark())[0].outcome === 'partial', name + ' refused: the other steps ran, the run failed and says partial', [e, l, await mark()]);
  }
  await seed(); const quiet = await codeOf(() => W.app.scheduled({}, Object.assign({}, env, { DB: refuse(/INSERT INTO events/) })));
  ok(quiet !== 'ok', 'a run that cannot record itself fails', quiet);
  // a purge that breaks is a failure, not leftover work
  await seed(); const e2 = await codeOf(() => W.app.scheduled({}, Object.assign({}, env, { DB: { prepare: q => W.db.prepare(q), batch: s => s.length > 4 ? Promise.reject(new Error('D1_ERROR: synthetic')) : W.db.batch(s) } })));
  ok(e2 === 'cleanup incomplete' && (await W.count('records')) === 1 && (await mark())[0].outcome === 'partial', 'a purge that keeps breaking fails the run', [e2, await mark()]);
  // more than one run handles: partial, not a failure
  await seed(); const old = W.now() - 400 * DAY;
  await W.db.batch(Array.from({ length: MAX_OPS }, (_, i) => W.db.prepare("INSERT INTO records (owner, kind, id, rev, seq, deleted, updated_at, deleted_at) VALUES ('1:1', 'note', ?1, 1, ?2, 1, ?3, ?3)").bind(String(i), i + 2, old)));
  ok(await codeOf(() => W.app.scheduled({}, env)) === 'ok' && (await mark())[0].outcome === 'partial' && (await W.count('records')) > 0, 'deletion records left over for the next run: partial');
  await W.db.prepare("DELETE FROM events").run(); await W.app.scheduled({}, env);
  ok((await W.count('records')) === 0 && (await mark())[0].outcome === 'ok', 'the next run finishes them: ok');
}

console.error = realError;
await W.mf.dispose();
process.exit(done() ? 1 : 0);
