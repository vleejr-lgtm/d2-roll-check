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

        # ---- cancel, newer run, account switch ----
        cn = await pg.evaluate("""(async () => {
          ArmorOptimizer._cache.clear();
          const big = REQ(1500, 72, { upgrades: { masterwork: 'assume', tuning: 'optimize' }, objective: 'total', stats: {} });
          const p = ArmorOptimizer.run(big, { workers: 2 });
          await new Promise(r => setTimeout(r, 80));
          ArmorOptimizer.cancel('test');
          const r = await p;
          const p1 = ArmorOptimizer.run(REQ(1500, 73, { objective: 'total', stats: {} }), { workers: 2 });
          await new Promise(r => setTimeout(r, 50));
          const p2 = ArmorOptimizer.run(REQ(200, 74), { workers: 2 });
          const [a, b2] = await Promise.all([p1, p2]);
          const p3 = ArmorOptimizer.run(REQ(1500, 75, { objective: 'total', stats: {} }), { workers: 2 });
          await new Promise(r => setTimeout(r, 50));
          dispatchEvent(new CustomEvent('d2rc:account', { detail: { why: 'switch' } }));
          const c = await p3;
          return { cancel: r.status, reason: r.reason, older: a.status, newer: b2.status, sw: c.status, cache: ArmorOptimizer._cache.size };
        })()""")
        check(cn['cancel'] == 'cancelled' and cn['reason'] == 'test', 'cancel ends the run (workers terminated), nothing returned')
        check(cn['older'] == 'cancelled' and cn['newer'] in ('optimal', 'infeasible'), 'a newer run replaces the older one (the older result is dropped)')
        check(cn['sw'] == 'cancelled' and cn['cache'] == 0, 'account switch: the running job is cancelled and the cache emptied')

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
