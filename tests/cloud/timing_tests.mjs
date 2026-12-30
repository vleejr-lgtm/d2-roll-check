// Phase 0 instrumentation (worker/app/src/timing.js) in isolation and on the real routes: results, errors and calls
// pass through unchanged, the header holds durations and counts only, and nothing is measured for a request that is
// not signed in.
import { startTiming } from '../../worker/app/src/timing.js';
import { world, suite } from './harness.mjs';
const { ok, done } = suite();

console.log('1. the wrappers change nothing');
{
  let clock = 0; const calls = [];
  const stmt = (sql, args) => ({ sql, args, bind: (...a) => stmt(sql, a),
    first: async () => { clock += 5; return { sql, args }; }, run: async () => { clock += 3; return { meta: { duration: 1.5, changes: 1 } }; },
    all: async () => { throw new Error('boom-from-d1'); } });
  const env = { OTHER: 'kept', DB: { prepare: s => stmt(s, []), batch: async list => { calls.push(list); return list.map(() => ({ meta: { duration: 2 } })); } } };
  const res = { headers: new Headers({ 'CF-Cache-Status': 'hit', Age: '7', 'Cache-Control': 'public, max-age=30' }) };
  const deps = { now: () => clock, hook: 'same', fetch: async (u, i) => { clock += 100; calls.push([u, i]); if (u.endsWith('/bad')) throw new TypeError('network'); return res; } };
  const T = startTiming(deps, env);
  const row = await T.env.DB.prepare('SELECT 1').bind('a', 2).first();
  ok(row.sql === 'SELECT 1' && row.args[1] === 2 && T.env.OTHER === 'kept' && T.deps.hook === 'same', 'the same query, arguments, result and other bindings', row);
  const w = await T.env.DB.prepare('UPDATE x').run();
  ok(w.meta.changes === 1, 'a write answer passes through');
  const a = T.env.DB.prepare('A'), b = T.env.DB.prepare('B').bind(1);
  await T.env.DB.batch([a, b]);
  ok(calls[0].length === 2 && calls[0].every(s => typeof s.first === 'function' && !s.d1raw), 'a batch receives the real statements');
  let e1; try { await T.env.DB.prepare('Z').all(); } catch (e) { e1 = e; }
  ok(e1 && e1.message === 'boom-from-d1', 'a database error is the same error', e1 && e1.message);
  const got = await T.deps.fetch('https://x/Platform/read', { method: 'GET', headers: { Authorization: 'Bearer x' } });
  ok(got === res, 'the same response object');
  await T.deps.fetch('https://x/Platform/Destiny2/Actions/Items/SetLockState/', { method: 'POST', body: 'secret-body' });
  let e2; try { await T.deps.fetch('https://x/bad', { method: 'GET' }); } catch (e) { e2 = e; }
  ok(e2 instanceof TypeError && calls.filter(c => typeof c[0] === 'string').length === 3, 'a failed call throws the same error, and no call is repeated', e2);
  const h = T.header();
  ok(/d1;dur=\d+;desc="4"/.test(h) && /write;dur=100;desc="1"/.test(h) && /read;dur=200;desc="2"/.test(h) && /cache;desc="HIT"/.test(h) && /cacheage;dur=7/.test(h) && /cachemax;dur=30/.test(h), 'counts, times and cache words', h);
  ok(!/SELECT|UPDATE|https|secret|Platform/.test(h) && /^[a-z0-9]+(;(dur=[\d.]+|desc="[A-Za-z0-9]+"))*(, [a-z0-9]+(;(dur=[\d.]+|desc="[A-Za-z0-9]+"))*)*$/.test(h), 'no sql, address or body: only names, numbers and fixed words', h);
  const out = await T.run(async () => new Response('body', { status: 418, headers: { 'X-Kept': '1' } }));
  ok(out.status === 418 && out.headers.get('X-Kept') === '1' && out.headers.get('Server-Timing') && await out.text() === 'body', 'the answer is the same with one header added');
  const err = new Error('refused'); let e3; try { await T.run(async () => { throw err; }); } catch (e) { e3 = e; }
  ok(e3 === err && typeof err.serverTiming === 'string', 'a refusal is rethrown as it was, with the timing beside it');
}

console.log('1b. a failing clock, header or setup never touches the query, the call or the answer');
{
  let queries = 0, fetches = 0, broken = false;
  const stmt = () => ({ bind: () => stmt(), first: async () => { queries++; return { one: 1 }; }, run: async () => { queries++; return { meta: {} }; }, all: async () => ({}) });
  const res = { headers: new Headers() };
  const T = startTiming({ now: () => { if (broken) throw new Error('clock'); return 1; }, fetch: async () => { fetches++; return res; } }, { DB: { prepare: stmt, batch: async () => [] } });
  broken = true;
  const row = await T.env.DB.prepare('x').first().catch(e => e.message);
  const got = await T.deps.fetch('https://x/y', { method: 'GET' }).catch(e => e.message);
  ok(row.one === 1 && queries === 1, 'with the clock throwing, the query runs once and returns its row', row);
  ok(got === res && fetches === 1, 'and the call is made once and returns its response', got);
  let header, threw = false; try { header = T.header(); } catch { threw = true; }
  ok(!threw && !/NaN|Infinity/.test(header || ''), 'building the header does not throw or write a non number', header);
  const out = await T.run(async () => new Response('kept', { status: 201 })).catch(e => e.message);
  ok(out.status === 201 && await out.text() === 'kept', 'and the answer goes out unchanged', out);
}

console.log('1c. cache indicators always describe one and the same account read');
{
  const answers = [{ 'CF-Cache-Status': 'HIT', Age: '40', 'Cache-Control': 'max-age=60' }, { 'CF-Cache-Status': 'MISS' }, { 'CF-Cache-Status': 'HIT', Age: '999', 'Cache-Control': 'max-age=86400' }];
  let i = 0;
  const T = startTiming({ now: () => 1, fetch: async () => ({ headers: new Headers(answers[i++]) }) }, {});
  const signed = { method: 'GET', headers: { Authorization: 'Bearer x' } };
  await T.deps.fetch('https://x/a', signed);
  await T.deps.fetch('https://x/b', signed);
  let h = T.header();
  ok(/cache;desc="MISS"/.test(h) && !/cacheage|cachemax/.test(h), 'a second answer with no Age or max-age carries none over from the first', h);
  await T.deps.fetch('https://x/definition', { method: 'GET', headers: {} });
  h = T.header();
  ok(/cache;desc="MISS"/.test(h) && !/cacheage|cachemax/.test(h), 'a public definition read does not replace the account read\'s indicators', h);
}

console.log('2. on the real routes');
{
  const W = await world({ env: { WRITES_ENABLED: 'true' } });
  await W.reset(); W.B.writes = []; W.B.user('100');
  const player = await W.signIn('100');
  const owner = (await player.post('/api/account/select', { membershipId: '100001' })).json.owner;
  await player.post('/api/settings/game-changes', { owner, on: true });
  const body = () => ({ owner, opId: 'timing-' + Math.random().toString(36).slice(2) + 'abcdefgh', characterId: '100501', itemId: '1009001', state: true });
  const r = await player.post('/api/actions/setLockState', body());
  const h = r.headers.get('Server-Timing') || '', n = name => +((new RegExp(name + ';dur=[\\d.]+;desc="(\\d+)"').exec(h) || [])[1] || 0);
  ok(r.status === 200 && r.json.outcome === 'ok' && W.B.writes.length === 1, 'the action behaves as before: one write', r.json);
  ok(n('d1') >= 3 && n('d1') <= 4 && n('write') === 1 && n('read') >= 2, 'it reports its database round trips (3, or 4 with a last seen update), the preflight reads and one write', h);
  ok(!h.includes('100001') && !h.includes('1009001'), 'no account or item id in the header', h);
  const refused = await player.post('/api/actions/setLockState', Object.assign(body(), { itemId: '999999999' }));
  ok(refused.status === 409 && refused.json.error === 'item_not_found' && refused.headers.get('Server-Timing') && W.B.writes.length === 1, 'a refusal is unchanged and is measured too', refused.json);
  // 05M Phase 2A adds no database statement to a refusal, whatever the item read answered
  const d1 = res => +((/d1;dur=[\d.]+;desc="(\d+)"/.exec(res.headers.get('Server-Timing') || '') || [])[1] || 0);
  W.B.queue('item', () => new Response(JSON.stringify({ ErrorCode: 36 }), { headers: { 'Content-Type': 'application/json' } }));
  const throttled = await player.post('/api/actions/setLockState', body());
  ok(throttled.json.itemRead === 'throttled' && d1(throttled) === d1(refused) && d1(refused) >= 2 && d1(refused) <= 3 && d1(r) >= 3, 'a refusal takes the same database round trips whatever the item read answered (2, or 3 with a last seen update)', [d1(refused), d1(throttled), d1(r)]);
  // the cache word sent with a refusal is the item read's, not the character list's, which is asked after it
  const word = w => () => new Response(JSON.stringify({ ErrorCode: 1, Response: w === 'HIT' ? { characters: { data: W.B.users['100'].characters } } : {} }), { headers: { 'Content-Type': 'application/json', 'CF-Cache-Status': w } });
  W.B.queue('profile', word('HIT')); W.B.queue('item', word('MISS'));
  const linked = await player.post('/api/actions/setLockState', body());
  ok(linked.json.error === 'item_not_found' && /cache;desc="MISS"/.test(linked.headers.get('Server-Timing') || ''), 'the cache word of a refusal is the item read\'s', linked.headers.get('Server-Timing'));
  const read = await player.get('/api/bungie/profile?components=200');
  ok(read.status === 200 && /d1;dur=\d+;desc="2"|d1;dur=\d+;desc="3"/.test(read.headers.get('Server-Timing') || ''), 'a private read reports its database round trips', read.headers.get('Server-Timing'));
  const anon = await W.browser().get('/api/bungie/profile?components=200');
  ok(anon.status === 401 && !anon.headers.get('Server-Timing'), 'no timing for a request that is not signed in', anon.headers.get('Server-Timing'));
  const noCsrf = await player.post('/api/actions/setLockState', body(), { headers: { 'X-D2RC-CSRF': '' } });
  ok(noCsrf.status === 403 && noCsrf.json.error === 'csrf' && !noCsrf.headers.get('Server-Timing') && W.B.writes.length === 1, 'CSRF is refused exactly as before', noCsrf.json);
  const sync = await player.get('/api/sync/state');
  ok(!sync.headers.get('Server-Timing'), 'other routes are not measured');
  // the setup itself failing: the request runs exactly as without instrumentation
  Object.defineProperty(W.app.deps, 'broken', { enumerable: true, configurable: true, get(){ throw new Error('setup'); } });
  const before = W.B.writes.length;
  const still = await player.post('/api/actions/setLockState', body());
  ok(still.status === 200 && still.json.outcome === 'ok' && W.B.writes.length === before + 1 && !still.headers.get('Server-Timing'), 'if timing cannot start, the action still runs once, unmeasured', [still.status, still.json]);
  const stillRead = await player.get('/api/bungie/profile?components=200');
  ok(stillRead.status === 200, 'and so does a read', stillRead.status);
  delete W.app.deps.broken;
  await W.mf.dispose();
}
process.exit(done() ? 1 : 0);
