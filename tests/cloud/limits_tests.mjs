// The counter statement every limit uses (worker/app/src/limits.js), against a real local D1: what is refused writes nothing, the
// maximum holds under parallel calls, a window never goes back, and the contract for routes that batch it. Synthetic keys only.
import { world, suite } from './harness.mjs';
import { limit, limitStatement, judgeLimit, correctStatement, counterKey } from '../../worker/app/src/limits.js';
const { ok, done } = suite();
const W = await world(), env = W.env, DAY = 864e5, noon = 20000 * DAY + DAY / 2;
let written = 0; const db = W.db;
const run = async L => { const r = await L.stmt.all(); written += r.meta.rows_written; return r; };
const code = async f => { try { return await f(); } catch (e){ return e.code || e.message; } };
const at = (key, max, sec, now, n) => limitStatement(env, key, max, sec, now, n);
const row = async (key, now) => db.prepare('SELECT * FROM limits WHERE key = ?1').bind(await counterKey(env, key, now)).first();

console.log('1. counting and refusing');
{
  const seen = []; for (let i = 0; i < 4; i++) seen.push(judgeLimit(await at('a|x', 4, 60, noon), await run(await at('a|x', 4, 60, noon))));
  ok(seen.join() === '1,2,3,4', 'counts up to the maximum', seen);
  written = 0; const L = await at('a|x', 4, 60, noon + 1); let no = 0; for (let i = 0; i < 300; i++) if (!(await run(await at('a|x', 4, 60, noon + 1))).results.length) no++;
  ok(no === 300 && written === 0, '300 refused calls: no row written', { no, written });
  const e = await L.stmt.all().then(r => { try { judgeLimit(L, r); } catch (x){ return x; } }); ok(e.status === 429 && e.code === 'rate_limited' && e.extra.retryAfter === 60, 'refused as 429 with the length of the window', e);
  ok((await row('a|x', noon)).count === 4, 'and the stored count stays at the maximum');
  ok(judgeLimit(L, await run(await at('a|y', 4, 60, noon))) === 1, 'another key has its own count');
}
console.log('2. amounts');
{
  ok(judgeLimit(await at('b|x', 100, 60, noon, 70), await run(await at('b|x', 100, 60, noon, 70))) === 70, 'an amount counts as a whole');
  ok(!(await run(await at('b|x', 100, 60, noon, 31))).results.length && (await row('b|x', noon)).count === 70, 'one that does not fit is refused as a whole');
  ok((await run(await at('b|x', 100, 60, noon, 30))).results[0].count === 100, 'one that just fits is taken');
  for (const bad of [0, -1, 1.5, 101, NaN, '5']) ok(/whole number/.test(await code(() => at('b|x', 100, 60, noon, bad))), 'refused as a programming error: ' + String(bad));
  ok(/divide a day/.test(await code(() => at('b|x', 3, 7 * 3600, noon))) && /needs a purpose/.test(await code(() => at('nopurpose', 3, 60, noon))), 'so are a window that does not divide a day and a key without a purpose');
}
console.log('3. windows');
{
  for (let i = 0; i < 3; i++) await run(await at('c|x', 3, 60, noon + 60e3));
  ok(!(await run(await at('c|x', 3, 60, noon))).results.length, 'a late request of the minute before is counted in the newer one: refused there');
  const r = await row('c|x', noon); ok(r.window === Math.floor((noon + 60e3) / 60e3) && r.count === 3 && r.expires_at === (r.window + 1) * 60e3, 'and it did not set the window back', r);
  let got = 0; for (let i = 0; i < 200; i++) if ((await run(await at('c|z', 20, 60, noon + (i % 2) * 60e3))).results.length) got++;
  ok(got <= 40, 'alternating between two minutes gives no more than two maxima', got);
  ok((await run(await at('c|x', 3, 60, noon + 120e3))).results[0].count === 1, 'a new window starts at one');
  const end = 20001 * DAY; await run(await at('c|d', 5, 86400, end - 1)); const n = await run(await at('c|d', 5, 86400, end));
  ok(n.results[0].count === 1 && await counterKey(env, 'c|d', end - 1) !== await counterKey(env, 'c|d', end), 'midnight: a new day has its own tag and count');
}
{
  // another window length for the same purpose: the old count ends by itself, nobody is locked out for the rest of the day
  for (let i = 0; i < 5; i++) await run(await at('w|x', 5, 60, noon)); const later = await run(await at('w|x', 60, 3600, noon + 60e3)); ok(later.results.length === 1 && later.results[0].count === 1, 'from a minute to an hour: starts again', later.results);
  let got = 1; for (let i = 0; i < 100; i++) if ((await run(await at('w|x', 60, 3600, noon + 120e3))).results.length) got++; ok(got === 60 && (await run(await at('w|x', 60, 3600, noon + 3600e3))).results[0].count === 1, 'and then holds hour by hour', got);
  await run(await at('w|y', 60, 3600, noon, 60)); ok(!(await run(await at('w|y', 5, 60, noon + 60e3))).results.length && (await run(await at('w|y', 5, 60, noon + 3600e3))).results[0].count === 1, 'back to a minute: at most until the end of the hour that was counted');
  await run(await at('w|z', 5, 60, noon + 60e3)); const z = await run(await at('w|z', 5, 60, noon)), r = await row('w|z', noon); ok(z.results[0].count === 2 && r.expires_at === noon + 120e3, 'an accepted late request leaves the end of the newer window alone', r);
}
console.log('4. together');
{
  const all = await Promise.all(Array.from({ length: 200 }, async () => (await (await at('d|x', 50, 3600, noon)).stmt.all()).results.length)); ok(all.filter(Boolean).length === 50 && (await row('d|x', noon)).count === 50, '200 at once with a maximum of 50: exactly 50');
  const some = await Promise.all(Array.from({ length: 60 }, () => code(() => limit({ now: () => noon }, env, 'd|y', 25, 60)))); ok(some.filter(x => x === 'rate_limited').length === 35, 'limit() is the same statement', some);
}
console.log('5. giving back');
{
  const L = await at('e|x', 100, 86400, noon, 60); await L.stmt.run(); await correctStatement(env, L, -45).run(); ok((await row('e|x', noon)).count === 15, 'a part goes back');
  await correctStatement(env, L, -99).run(); ok((await row('e|x', noon)).count === 0, 'never below zero');
  await correctStatement(env, L, 130).run(); ok((await row('e|x', noon)).count === 130 && !(await (await at('e|x', 100, 86400, noon)).stmt.all()).results.length, 'it may exceed the maximum, and then nothing more is granted');
  const M = await at('e|m', 100, 60, noon, 50); await M.stmt.run(); await (await at('e|m', 100, 60, noon + 60e3, 10)).stmt.run(); await correctStatement(env, M, -50).run(); ok((await row('e|m', noon)).count === 10, 'in a window that is over it changes nothing in the new one');
}
{
  const late = async () => { await run(await at('g|x', 100, 60, noon + 60e3, 10)); const L = await at('g|x', 100, 60, noon, 50); judgeLimit(L, await run(L)); return L; };
  const L = await late(); await correctStatement(env, L, -50).run(); ok((await row('g|x', noon)).count === 10, 'given back where it was counted, also for a late request');
}
console.log('6. in a batch');
{
  await (await at('f|x', 1, 60, noon)).stmt.run(); const L = await at('f|x', 1, 60, noon), before = await W.count('events');
  const [r] = await db.batch([L.stmt, db.prepare("INSERT INTO events (at, type, actor, outcome) VALUES (1, 't', '-', 'x')")]);
  ok(!r.results.length && await W.count('events') === before + 1, 'a refused limit does not stop the statement after it: the caller has to (the contract says so)');
  ok(await code(async () => judgeLimit(L, r)) === 'rate_limited', 'judged from the batch answer');
}
await W.mf.dispose();
process.exit(done() ? 1 : 0);
