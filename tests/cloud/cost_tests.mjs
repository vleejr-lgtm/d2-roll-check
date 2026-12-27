// What sync costs in database rows, as D1 itself reports them, with a large account: bounded, found through the account's own index,
// and the same however many records other accounts have. Synthetic records only; local numbers, not Cloudflare's bill.
import { world, suite } from './harness.mjs';
import { purgeDeletions } from '../../worker/app/src/sync.js';
const { ok, done } = suite();
const MINE = 5000, OTHERS = 20, EACH = 1000, OLD = 1000;
const NOTE = 1e9, TAG = 2e9;

// one world; `others`: 20 more accounts with 1,000 live and 100 long deleted records each
async function measure(others){
  const W = await world(), real = W.db, seen = [], I = Symbol(); let read = 0, written = 0, trips = 0;
  const add = m => { read += m.rows_read || 0; written += m.rows_written || 0; };
  const wrap = (s, sql, args) => ({ [I]: s, bind: (...a) => { seen.push([sql, a]); return wrap(s.bind(...a), sql, a); }, run: async () => { trips++; const r = await s.run(); add(r.meta); return r; }, all: async () => { trips++; const r = await s.all(); add(r.meta); return r; },
    first: async c => { trips++; const r = await s.all(); add(r.meta); const v = r.results[0] || null; return c ? v && v[c] : v; } });
  W.env.DB = { prepare: q => wrap(real.prepare(q), q, []), batch: async l => { trips++; const r = await real.batch(l.map(s => s[I])); r.forEach(x => add(x.meta)); return r; } };
  const fill = (owner, kind, base, n, from, gone) => real.prepare('WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ?4) INSERT INTO records (owner, kind, id, rev, seq, deleted, body, updated_at, deleted_at) ' +
    'SELECT ?1, ?2, CAST(CAST(?3 AS INTEGER) + i AS TEXT), 1, ?5 + i, ?6, ?7, 0, ?8 FROM c').bind(owner, kind, base, n, from, gone ? 1 : 0, gone ? null : kind === 'note' ? '{"note":"x"}' : '{"tags":["keep"]}', gone ? 1 : null).run();
  const a = await W.signIn('100'), st = (await a.get('/api/sync/state')).json;
  await fill(a.owner, 'note', NOTE, MINE - 50, 0); await fill(a.owner, 'tag', TAG, MINE - 50, MINE);
  await real.prepare('UPDATE sync_owners SET seq = ?1 WHERE owner = ?2').bind(2 * MINE, a.owner).run();
  if (others) for (let i = 0; i < OTHERS; i++){ const o = (i % 2 ? '9' : '0') + i + ':' + i; await fill(o, 'note', NOTE, EACH, 0); await fill(o, 'tag', TAG, 100, EACH, true); await real.prepare("INSERT INTO sync_owners VALUES (?1, 'x', 'e', ?2, 0, 0, 0)").bind(o, EACH + 100).run(); }
  let n = 0; const cost = {}, answers = {};
  const op = (kind, id, over) => Object.assign({ opId: 'cost-test-op-' + String(++n).padStart(8, '0'), kind, id: String(id), baseRev: 1, deleted: false, body: kind === 'note' ? { note: 'new' } : { tags: ['junk'] } }, over);
  const time = async (name, f) => { W.advance(2000); read = written = trips = 0; answers[name] = await f(); cost[name] = { read, written, trips }; };
  const head = async () => (await real.prepare('SELECT seq FROM sync_owners WHERE owner = ?1').bind(a.owner).first()).seq;
  const push = async ops => { const cursor = await head(); return { owner: a.owner, epoch: st.epoch, cursor, ops }; };
  const send = async (name, ops) => { const body = await push(ops); await time(name, () => a.post('/api/sync/push', body)); };
  const fifty = f => Array.from({ length: 50 }, (_, i) => f(i));
  await send('50 edits', fifty(i => op('note', NOTE + 1 + i)));
  await send('50 edits of two kinds', fifty(i => i % 2 ? op('note', NOTE + 100 + i, {}) : op('tag', TAG + 100 + i, {})));
  await send('1 new record', [op('note', NOTE + MINE + 1, { baseRev: 0 })]);
  await send('50 removals', fifty(i => op('tag', TAG + 500 + i, { deleted: true, body: null })));
  await time('a page of 50', () => a.get('/api/sync/pull?owner=' + encodeURIComponent(a.owner) + '&epoch=' + st.epoch + '&cursor=0&base=0'));
  await time('an export page', () => a.get('/api/account/export?cursor=0'));
  await time('the state', () => a.get('/api/sync/state'));
  const own = seen.slice();
  // the daily cleanup, one old deletion at the end of this account
  await real.prepare('UPDATE records SET deleted = 1, body = NULL, deleted_at = 1 WHERE owner = ?1 AND seq = (SELECT MAX(seq) FROM records WHERE owner = ?1 AND deleted = 0)').bind(a.owner).run();
  if (others) await real.prepare('UPDATE records SET deleted_at = ?1 WHERE owner <> ?2 AND deleted = 1').bind(Date.now(), a.owner).run();
  seen.length = 0; read = 0; const cleaned = await purgeDeletions(W.app.deps, W.env, 180, 1); const purge = seen.slice(), purgeRead = read;
  const plan = async ([q, args]) => (await real.prepare('EXPLAIN QUERY PLAN ' + q).bind(...args).all()).results.map(r => r.detail);
  const plans = new Map(); for (const [q, args] of [...own.map(x => [...x, 'own']), ...purge.map(x => [...x, 'purge'])]) if (/records|retired|sync_ops|sync_owners/.test(q) && !plans.has(q)) plans.set(q, await plan([q, args]));
  await W.mf.dispose();
  return { cost, answers, plans, purgeRead, cleaned };
}

const alone = await measure(false), many = await measure(true);
console.log('1. every request worked');
for (const [name, r] of Object.entries(many.answers)) ok(r.status === 200 && (!r.json || !r.json.results || r.json.results.every(x => x.status === 'ok')), name, [r.status, r.text && r.text.slice(0, 200)]);
console.log('2. what other accounts have changes nothing');
for (const name of Object.keys(alone.cost)) ok(alone.cost[name].read === many.cost[name].read && alone.cost[name].written === many.cost[name].written, name + ': ' + many.cost[name].read + ' rows read, ' + many.cost[name].written + ' written, alone and beside ' + OTHERS * EACH + ' other records', { alone: alone.cost[name], many: many.cost[name] });
console.log('3. bounded');
const C = many.cost;
ok(C['50 edits'].read <= 500 && C['50 edits of two kinds'].read <= 500 && C['50 removals'].read <= 700, 'edits and removals in an account of ' + 2 * MINE + ' records read hundreds, not thousands', C);
ok(C['1 new record'].read <= MINE + 200, 'something new counts only its own kind for the quota (' + C['1 new record'].read + ')', C);
ok(C['50 edits'].trips === 5 && C['1 new record'].trips === 5 && C['a page of 50'].trips <= 4, 'an upload goes to the database five times, as before', C);
ok(C['a page of 50'].read <= 80, 'a page reads its records and little more (' + C['a page of 50'].read + ')', C);
ok(many.cleaned.purged === 1 && many.purgeRead <= 2 * MINE + 200, 'the cleanup of an account reads its own records at most once (' + many.purgeRead + ')', many.cleaned);
console.log('4. the plans');
{
  // the two questions of the daily cleanup that are about all accounts at once
  const SERVICE = /^SELECT (DISTINCT owner|1 AS n) FROM records WHERE deleted = 1/, BY_OWNER = /^(SEARCH|SCAN) (records|retired|sync_ops|sync_owners)\b/;
  let n = 0; for (const [q, details] of many.plans) for (const d of details){ if (!BY_OWNER.test(d)) continue; n++; if (SERVICE.test(q)) continue;
    ok(/^SEARCH/.test(d) && /\((owner|bnet_id)=\?/.test(d) && !/records_deleted/.test(d), d.slice(0, 90) + ' | ' + q.slice(0, 70)); }
  ok(n >= 12, 'plans were looked at', n);
}
process.exit(done() ? 1 : 0);
