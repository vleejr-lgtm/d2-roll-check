// How many sync requests come from browser code with old sync rules (worker/app/src/protocol.js): a number for each day and nothing
// else, bounded, exact under parallel requests, and never in the way of sync. Real browser code, real worker, local D1.
import { createRequire } from 'node:module';
import { world, suite } from './harness.mjs';
import { protocolCounter, kindOf, CAP } from '../../worker/app/src/protocol.js';
import { createApp } from '../../worker/app/src/app.js';
const require = createRequire(import.meta.url), API = require('../../cloud/cloudapi.js');
const { ok, done } = suite();
const W = await world(), DAY = 864e5;
const settle = async () => { await Promise.all(W.waits.splice(0)); };
const counts = async () => Object.fromEntries((await W.db.prepare("SELECT key, count FROM limits WHERE key LIKE 'proto%'").all()).results.map(r => [r.key.split('|')[0], r.count]));
const events = async () => (await W.db.prepare("SELECT at, actor, outcome FROM events WHERE type = 'sync_requests' ORDER BY n").all()).results;
const isolate = () => { W.app = createApp(W.app.deps); };   // a new isolate knows nothing about today
const morning = () => W.advance(DAY - (W.now() % DAY) + 3600e3);
const state = (x, v) => x.get('/api/sync/state', v === undefined ? {} : { headers: { 'X-D2RC-Sync': v } });
morning();

console.log('1. the page says which rules it follows, and nothing about itself');
{
  const a = await W.signIn('100', { trusted: true }), seen = []; const api = API.createApi({ fetch: async (p, i) => { seen.push([p, i.headers]); const r = await a.raw(i.method, p, { headers: i.headers, body: i.body }); return { status: r.status, json: async () => JSON.parse(r.text) }; } });
  await api.session(); const s = (await api.state()).data; await api.pull({ owner: a.owner, epoch: s.epoch, cursor: 0, base: 0 }); await api.push({ owner: a.owner, epoch: s.epoch, cursor: 0, ops: [] }); await api.get('/api/sessions');
  ok(seen.filter(([p]) => p.startsWith('/api/sync/')).length === 3 && seen.every(([p, h]) => p.startsWith('/api/sync/') ? h['X-D2RC-Sync'] === '2' : !('X-D2RC-Sync' in h)), 'one fixed digit with the three sync requests, none with others', seen.map(([p, h]) => [p, h['X-D2RC-Sync']]));
  await settle(); const c = await counts(); ok(c.protonew === 1 && !c.protoold && seen.length === 5, 'counted once for a run, as current; not one request more', c);
}
console.log('2. what counts as old');
{
  const of = v => kindOf(new Request('https://x.test/', { headers: v === undefined ? {} : { 'X-D2RC-Sync': v } }));
  ok([undefined, '', '1', '0', 'x', '2x', '-2', '2.5', '999', '02x', 'Mozilla'].every(v => of(v) === 'old') && ['2', '3', '12'].every(v => of(v) === 'current'), 'no digit, a smaller one or anything strange: old');
  await W.reset(); isolate(); const a = await W.signIn('100', { trusted: true }); const r = [await state(a), await state(a, 'person@example.test 203.0.113.9')]; await settle();
  ok(r.every(x => x.status === 200 && x.json.owner === a.owner) && (await counts()).protoold === 2, 'an old page gets the same answer as before', r.map(x => x.status));
  const all = JSON.stringify([(await W.db.prepare('SELECT * FROM limits').all()).results, (await W.db.prepare('SELECT * FROM events').all()).results]); ok(!/example|203\.0|Mozilla/.test(all) && !all.includes(a.owner), 'what a page sends there is never stored', all.slice(0, 300));
  const anon = W.browser(); const n = await anon.raw('GET', '/api/sync/state'); await settle(); ok(n.status === 401 && (await counts()).protoold === 2, 'without a sign-in nothing is counted');
}
console.log('3. exact, and bounded');
{
  await W.reset(); isolate(); const a = await W.signIn('100', { trusted: true }); await Promise.all(Array.from({ length: 120 }, (_, i) => { if (i % 30 === 0) isolate(); return state(a); })); await settle(); ok((await counts()).protoold === 120, '120 at once, from several isolates: 120', await counts());
  await Promise.all(Array.from({ length: 200 }, () => state(a))); await settle(); isolate(); await state(a); await settle(); ok((await counts()).protoold === CAP.old, 'it stops at ' + CAP.old, await counts());
  for (let i = 0; i < 40; i++) await state(a, '2'); await settle(); ok((await counts()).protonew === CAP.current, 'and at ' + CAP.current + ' for current pages');
  const real = W.env.DB; let asked = 0; W.env.DB = { prepare: q => { if (/INTO limits/.test(q)) asked++; return real.prepare(q); }, batch: l => real.batch(l) }; for (let i = 0; i < 25; i++){ await state(a); await state(a, '2'); } await settle(); W.env.DB = real; ok(asked <= 1, 'once an isolate knows that the day is full it asks no more', asked);
  morning(); await state(a, '2'); await settle(); ok(Object.values(await counts()).includes(1), 'a new day counts anew', await counts());
}
console.log('4. never in the way');
{
  await W.reset(); isolate(); const a = await W.signIn('100', { trusted: true }), real = W.env.DB, err = console.error; console.error = () => {};
  for (const [name, how] of [['refuses', () => { throw new Error('D1_ERROR'); }], ['never answers', () => ({ bind: () => ({ all: () => new Promise(() => {}) }) })]]){
    W.env.DB = { prepare: q => /INTO limits/.test(q) ? how() : real.prepare(q), batch: l => real.batch(l) }; const t = Date.now(), r = await state(a); W.env.DB = real; ok(r.status === 200 && r.json.epoch && Date.now() - t < 2000, 'the counter ' + name + ': sync gets its answer'); W.waits.length = 0; isolate(); }
  const r = await W.app.fetch(new Request('https://app.test/api/sync/state', { headers: { Cookie: Object.entries(a.jar).map(([k, v]) => k + '=' + v).join('; '), 'X-D2RC-CSRF': a.csrf } }), W.env, undefined); ok(r.status === 200, 'also where there is nothing to wait with');
  let threw = false; try { protocolCounter()({ now: () => { throw new Error('clock'); } }, W.env, null, new Request('https://x.test/')); } catch { threw = true; } ok(!threw, 'an error of its own stays inside'); console.error = err;
}
{
  // the limit of what this can say: a number that could not be written is missing, and nothing pretends otherwise
  await W.reset(); isolate(); const a = await W.signIn('100', { trusted: true }), real = W.env.DB; W.env.DB = { prepare: q => { if (/INTO limits/.test(q)) throw new Error('D1_ERROR'); return real.prepare(q); }, batch: l => real.batch(l) };
  for (let i = 0; i < 9; i++) await state(a); await settle(); W.env.DB = real; await state(a, '2'); await settle(); const c = await counts(); ok(!('protoold' in c) && c.protonew === 1, 'old requests whose count could not be written leave no trace: none recorded is not none seen', c);
}
console.log('5. the daily cleanup: into the log, once');
{
  await W.reset(); isolate(); const a = await W.signIn('100', { trusted: true }); morning(); const day = Math.floor(W.now() / DAY); for (let i = 0; i < 3; i++) await state(a); for (let i = 0; i < 25; i++) await state(a, '2'); await settle();
  await W.app.scheduled({}, W.env); ok((await events()).length === 0 && (await counts()).protoold === 3, 'a day that is not over stays');
  morning(); await W.app.scheduled({}, W.env); let e = await events(); ok(e.length === 2 && e.map(x => x.outcome).sort().join() === 'current 20 or more,old 3' && e.every(x => x.actor === '-' && Math.floor(x.at / DAY) === day), 'one line for each number, dated to its day, about nobody', e);
  ok(!Object.keys(await counts()).length, 'the counters are gone'); await W.app.scheduled({}, W.env); ok((await events()).length === 2, 'a second cleanup adds nothing');
  // a cleanup that cannot write the log keeps the numbers, and still does the rest
  for (let i = 0; i < 4; i++) await state(a); await settle(); morning(); const real = W.env.DB, err = console.error; console.error = () => {}; W.env.DB = { prepare: q => real.prepare(/'sync_requests'/.test(q) ? q.replace('INTO events', 'INTO nothing_here') : q), batch: l => real.batch(l) };
  const f = await W.app.scheduled({}, W.env).then(() => '', x => x.message); W.env.DB = real; console.error = err; ok(f === 'cleanup incomplete' && (await counts()).protoold === 4 && (await events()).length === 2, 'the log cannot be written: the run says so, and the number is not lost', [f, await counts()]);
  await W.app.scheduled({}, W.env); ok((await events()).some(x => x.outcome === 'old 4'), 'the next cleanup brings it');
  for (let i = 0; i < 230; i++){ if (i % 60 === 0) isolate(); await state(a); } await settle(); morning(); await W.app.scheduled({}, W.env); ok((await events()).some(x => x.outcome === 'old 200 or more'), 'a full day says "or more"');
  const kept = (await events()).length; W.env.AUDIT_DAYS = '90'; W.advance(91 * DAY); await W.app.scheduled({}, W.env); ok(kept === 4 && (await events()).length === 0, 'gone after 90 days with the rest of the log');
}
await W.mf.dispose();
process.exit(done() ? 1 : 0);
