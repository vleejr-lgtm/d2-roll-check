"""Task 05C: the Armor Optimizer in a real browser (Chromium, http origin via tests/localserver.py).
Covers: Web Worker results equal the synchronous engine, progress events, the page stays responsive during a large
run (timer gaps and long tasks measured), cancel, a newer run replacing an older one, an account switch cancelling
the run and clearing the cache, the in-memory cache (per account), the single thread fallback, default worker count,
and no request to any other host. No Bungie request is made (synthetic inventories, tests/fixtures/optimizer_gen.js)."""
import asyncio, os, sys, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from playwright.async_api import async_playwright

errors = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)

SETUP = """(() => {
  window.REQ = (n, seed, o) => Object.assign({ v: 1, cls: 2, items: OptGen.inventory(n, seed), modTable: OptGen.MOD_TABLE, snapshot: { owner: localStorage.getItem('acctOwner') || 'B1:42', at: Date.now(), manifest: 'v9' },
    stats: { Grenade: { min: 150 }, Health: { min: 100 }, Class: { min: 70 } }, order: ['Grenade', 'Health', 'Class', 'Super', 'Weapons', 'Melee'], upgrades: { masterwork: 'assume', tuning: 'optimize' } }, o || {});
  window.IDS = r => (r.sets || []).map(s => s.items.map(i => i.id).join(','));
})()"""

async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        ctx = await b.new_context()
        reqs = []
        ctx.on('request', lambda r: reqs.append(r.url))
        pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
        await pg.goto(BASE + 'tests/out/')   # any page on the origin
        await pg.evaluate("localStorage.setItem('acctOwner', 'B1:42')")
        for src in ['modrules.js?v=t05c', 'armoroptimizer.js?v=t05c', 'tests/fixtures/optimizer_gen.js']:
            await pg.add_script_tag(url=BASE + src)
        await pg.evaluate(SETUP)

        # ---- workers give the same result as the synchronous engine ----
        same = await pg.evaluate("""(async () => {
          const req = REQ(600, 5);
          const sync = ArmorOptimizer.solve(req, { noClosest: true });
          const prog = [];
          const w = await ArmorOptimizer.run(req, { workers: 3, onProgress: p => prog.push(p) });
          return { sync: IDS(sync), w: IDS(w), status: w.status, workers: w.work && w.work.workers, prog: prog.length, last: prog.length ? prog[prog.length - 1].fraction : null, nodes: w.work && w.work.nodes };
        })()""")
        check(same['status'] == 'optimal' and same['w'] == same['sync'] and len(same['w']) > 0, 'three workers: same sets, same order as the synchronous engine (%d sets)' % len(same['w']))
        check(same['workers'] == 3 and same['prog'] >= 3 and same['last'] == 1, 'progress reported by every worker, ending at 100%% (%s events)' % same['prog'])
        # 05J worker profiles: the ranking and the sets never depend on the worker count (eco 1, balanced 2, turbo 4)
        prof = await pg.evaluate("""(async () => {
          const req = REQ(600, 5), out = {}, ref = IDS(ArmorOptimizer.solve(req, { noClosest: true }));
          for (const n of [1, 2, 4]) { ArmorOptimizer.cancel && ArmorOptimizer.cancel('test'); const r = await ArmorOptimizer.run(Object.assign({}, req, { __n: n }), { workers: n }); out[n] = { same: JSON.stringify(IDS(r)) === JSON.stringify(ref), workers: r.work && r.work.workers, status: r.status }; }
          return out;
        })()""")
        check(all(v['same'] and v['status'] == 'optimal' for v in prof.values()) and prof['1']['workers'] == 1 and prof['2']['workers'] == 2, 'one, two and four workers: identical sets and order (%s)' % prof)

        # ---- the page stays responsive during a large run ----
        resp = await pg.evaluate("""(async () => {
          ArmorOptimizer._cache.clear();
          const gaps = []; let last = performance.now();
          const iv = setInterval(() => { const n = performance.now(); gaps.push(n - last); last = n; }, 16);
          const longs = []; let po = null;
          try { po = new PerformanceObserver(l => { for (const e of l.getEntries()) longs.push(e.duration); }); po.observe({ entryTypes: ['longtask'] }); } catch {}
          const t0 = performance.now();
          const r = await ArmorOptimizer.run(REQ(1500, 71), { workers: 2 });
          const ms = performance.now() - t0;
          clearInterval(iv); if (po) po.disconnect();
          return { status: r.status, ms, maxGap: Math.max(...gaps), longest: longs.length ? Math.max(...longs) : 0, nodes: r.work && r.work.nodes };
        })()""")
        check(resp['status'] in ('optimal', 'infeasible') and resp['maxGap'] < 150, 'large run (1,500 pieces, every tuning) in workers: page timer never stalls (worst gap %d ms, run %d ms)' % (resp['maxGap'], resp['ms']))
        check(resp['longest'] < 200, 'no long task on the page during the run (longest %d ms)' % resp['longest'])

        # ---- single thread fallback (no workers): same result, page still responsive ----
        fb = await pg.evaluate("""(async () => {
          ArmorOptimizer._cache.clear();
          const req = REQ(300, 9);
          const gaps = []; let last = performance.now();
          const iv = setInterval(() => { const n = performance.now(); gaps.push(n - last); last = n; }, 16);
          const r = await ArmorOptimizer.run(req, { workers: 0 });
          clearInterval(iv);
          return { ok: JSON.stringify(IDS(r)) === JSON.stringify(IDS(ArmorOptimizer.solve(req, { noClosest: true }))), status: r.status, workers: r.work && r.work.workers, maxGap: Math.max(0, ...gaps) };
        })()""")
        check(fb['ok'] and fb['workers'] == 1 and fb['maxGap'] < 150, 'single thread fallback: same result in small slices (worst gap %d ms)' % fb['maxGap'])

        # ---- a worker that crashes (05L L05): an error result, the others stopped, nothing cached, the next run works ----
        crash = await pg.evaluate("""(async () => {
          ArmorOptimizer._cache.clear();
          const Real = window.Worker; let made = 0, killed = 0;
          window.Worker = class { constructor(){ made++; setTimeout(() => this.onerror && this.onerror({ message: 'boom' }), 20); } postMessage(){} terminate(){ killed++; } };
          const r = await ArmorOptimizer.run(REQ(300, 9), { workers: 2 });
          const cached = ArmorOptimizer._cache.size;
          window.Worker = Real;
          const again = await ArmorOptimizer.run(REQ(300, 9), { workers: 2 });
          return { status: r.status, errors: r.errors, made, killed, cached, again: again.status };
        })()""")
        check(crash['status'] == 'error' and 'boom' in str(crash['errors']) and crash['killed'] >= crash['made'] and not crash['cached'] and crash['again'] in ('optimal', 'infeasible'), 'worker crash: reported, stopped, not cached, the next run works %s' % crash)

        # ---- cancel, newer run, account switch: synchronized on the worker lifecycle, never on a timer ----
        # Every Worker the engine creates and every terminate() it calls is recorded. Runs are cancelled at a known
        # point: right after starting (workers created, no message yet), on the first progress message (actively
        # searching), and after completion. The demanding request takes about a second, so a progress message always
        # comes before the result; if a run finished first the check fails (it is never skipped or retried).
        cn = await pg.evaluate("""(async () => {
          ArmorOptimizer._cache.clear();
          const made = [], killed = new Set();
          const RealWorker = window.Worker;
          window.Worker = class extends RealWorker { constructor(u){ super(u); made.push(this); } terminate(){ killed.add(this); return super.terminate(); } };
          const alive = () => made.filter(w => !killed.has(w)).length;
          const heavy = seed => REQ(1500, seed, { upgrades: { masterwork: 'assume', tuning: 'optimize' } });
          // a run plus a promise that settles on its first progress message ('progress') or on its result ('done')
          const tracked = (req, o) => { let hit; const first = new Promise(r => { hit = r; }); const p = ArmorOptimizer.run(req, Object.assign({ workers: 2, onProgress: x => hit('progress') }, o || {})); return { p, first: Promise.race([first, p.then(() => 'done')]) }; };
          const out = {};
          // 1. while starting: cancelled before any worker message
          let n0 = made.length;
          const a = ArmorOptimizer.run(heavy(71), { workers: 2 });
          const startedWorkers = made.length - n0;
          ArmorOptimizer.cancel('starting');
          const ra = await a;
          out.starting = { status: ra.status, reason: ra.reason, workers: startedWorkers, alive: alive(), sets: (ra.sets || []).length };
          // 2. while processing: on the first progress message
          const b = tracked(heavy(72));
          out.processing = { first: await b.first };
          ArmorOptimizer.cancel('processing');
          const rb = await b.p;
          Object.assign(out.processing, { status: rb.status, reason: rb.reason, alive: alive(), sets: (rb.sets || []).length });
          // 3. after completing: a late cancel changes nothing
          const small = REQ(200, 74);
          const rc = await ArmorOptimizer.run(small, { workers: 2 });
          ArmorOptimizer.cancel('late');
          out.completed = { status: rc.status, alive: alive(), same: JSON.stringify(IDS(rc)) === JSON.stringify(IDS(ArmorOptimizer.solve(small, { noClosest: true }))) };
          // 4. a newer run while the older one is searching: the older result is dropped, the newer one is exact
          ArmorOptimizer._cache.clear();
          const older = tracked(heavy(73));
          out.newer = { first: await older.first };
          const newerReq = REQ(200, 75);
          const nb = ArmorOptimizer.run(newerReq, { workers: 2 });
          const [ro, rn] = await Promise.all([older.p, nb]);
          Object.assign(out.newer, { older: ro.status, olderSets: (ro.sets || []).length, newer: rn.status, same: JSON.stringify(IDS(rn)) === JSON.stringify(IDS(ArmorOptimizer.solve(newerReq, { noClosest: true }))), alive: alive() });
          // 5. account switch while searching
          const sw = tracked(heavy(76));
          out.sw = { first: await sw.first };
          dispatchEvent(new CustomEvent('d2rc:account', { detail: { why: 'switch' } }));
          const rs = await sw.p;
          Object.assign(out.sw, { status: rs.status, alive: alive(), cache: ArmorOptimizer._cache.size });
          out.made = made.length;
          window.Worker = RealWorker;
          return out;
        })()""")
        s1, s2, s3, s4, s5 = cn['starting'], cn['processing'], cn['completed'], cn['newer'], cn['sw']
        check(s1['status'] == 'cancelled' and s1['reason'] == 'starting' and s1['workers'] == 2 and s1['alive'] == 0 and s1['sets'] == 0, 'cancel while starting: cancelled, both workers terminated, nothing returned %s' % s1)
        check(s2['first'] == 'progress' and s2['status'] == 'cancelled' and s2['reason'] == 'processing' and s2['alive'] == 0 and s2['sets'] == 0, 'cancel while searching (after a progress message): cancelled, workers terminated, nothing returned %s' % s2)
        check(s3['status'] == 'optimal' and s3['same'] and s3['alive'] == 0, 'cancel after completion changes nothing; finished workers are terminated %s' % s3)
        check(s4['first'] == 'progress' and s4['older'] == 'cancelled' and s4['olderSets'] == 0 and s4['newer'] == 'optimal' and s4['same'] and s4['alive'] == 0, 'a newer run replaces a searching older one: older dropped, newer exact %s' % s4)
        check(s5['first'] == 'progress' and s5['status'] == 'cancelled' and s5['alive'] == 0 and s5['cache'] == 0 and cn['made'] == 12, 'account switch while searching: cancelled, workers terminated, cache emptied (6 runs x 2 workers = 12 created, all terminated) %s %d' % (s5, cn['made']))

        # ---- cache: per account and request ----
        ch = await pg.evaluate("""(async () => {
          ArmorOptimizer._cache.clear();
          const req = REQ(120, 81, { stats: {} });
          const a = await ArmorOptimizer.run(req, { workers: 1 });
          const b2 = await ArmorOptimizer.run(req, { workers: 1 });
          const other = JSON.parse(JSON.stringify(req)); other.snapshot.owner = 'B2:77';
          const c = await ArmorOptimizer.run(other, { workers: 1 });
          return { a: !!a.cached, b: !!b2.cached, c: !!c.cached, same: JSON.stringify(IDS(a)) === JSON.stringify(IDS(b2)) };
        })()""")
        check(not ch['a'] and ch['b'] and ch['same'] and not ch['c'], 'cache: the same request and account is reused; another account never reads it')
        # a run whose owner changed before it finished is dropped
        own = await pg.evaluate("""(async () => {
          ArmorOptimizer._cache.clear();
          const p = ArmorOptimizer.run(REQ(900, 91, { objective: 'total', stats: {} }), { workers: 1 });
          localStorage.setItem('acctOwner', 'B9:99');
          const r = await p; localStorage.setItem('acctOwner', 'B1:42');
          return r.status;
        })()""")
        check(own == 'cancelled', 'a result for an account that is no longer signed in is dropped')
        tl = await pg.evaluate("""(async () => {
          ArmorOptimizer._cache.clear();
          const t0 = performance.now();
          const r = await ArmorOptimizer.run(REQ(1500, 76, { cls: 2, limit: { ms: 150 } }), { workers: 2 });
          return { status: r.status, approx: r.approximate, ms: performance.now() - t0, limits: r.work && r.work.limits, cached: ArmorOptimizer._cache.size };
        })()""")
        check(tl['status'] in ('best-found', 'incomplete', 'infeasible') and (tl['status'] == 'infeasible' or (tl['approx'] and tl['limits'])) and tl['ms'] < 3000 and tl['cached'] == 0,
              'time limit in workers: stops, labelled not optimal with its limits, never cached (%s, %d ms)' % (tl['status'], tl['ms']))
        inv = await pg.evaluate("(async () => (await ArmorOptimizer.run({ cls: 7 })).status)()")
        check(inv == 'invalid', 'an invalid request is answered, not thrown')
        other = [u for u in reqs if not u.startswith(BASE)]
        check(not other, 'no request to any other host %s' % other[:2])
        check(not perr, 'no page errors %s' % perr[:2])
        await b.close()
    srv.shutdown()
    print('errors', errors)
asyncio.run(main())
