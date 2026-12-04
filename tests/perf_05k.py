"""05K data delivery benchmark (not part of run_all.py). Compares a baseline checkout with a candidate under the same
simulated conditions. No Bungie request leaves the machine: every definition request is answered by a Playwright route.

  python tests/perf_05k.py --root <repo to measure> [--tables <dir>] [--runs 10] [--rtt 250] [--mbps 20] [--cpu 1] [--out x.json]

--tables  a folder of public definition tables downloaded by hand (<Type>.json), NEVER committed. Without it small
          synthetic tables are generated, so the numbers then describe request counts only, not realistic parse cost.
Simulated network: each request waits rtt + (gzip size / bandwidth). Route interception adds its own overhead to large
bodies, the same for both checkouts: compare the two runs, do not read the absolute times as real world times.
Scenarios: names (index, armor, vault load their item names one after the other, cold then warm), tabs (two pages cold at
the same moment), lookups (a batch of definition lookups of the small tables, cold then a reload), items (600 armor plug
definitions, the optimizer preparation shape: needs --tables with the full item table; --data <release folder made by
tools/manifest/release.js> also configures dataBase so a candidate can use the slim chunks)."""
import argparse, asyncio, gzip, json, os, statistics, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from playwright.async_api import async_playwright

LOOKUPS = {'DestinyStatDefinition': 30, 'DestinySocketTypeDefinition': 40, 'DestinyPlugSetDefinition': 120,
           'DestinySandboxPerkDefinition': 90, 'DestinyInventoryBucketDefinition': 20}
TYPES = ['DestinyInventoryItemLiteDefinition', 'DestinyEquipableItemSetDefinition'] + list(LOOKUPS)

def synthetic(t):
    n = 4000 if t == 'DestinyInventoryItemLiteDefinition' else 200
    return {str(1000 + i): {"hash": 1000 + i, "displayProperties": {"name": "%s %d" % (t, i), "icon": ""}, "itemType": 3,
                            "itemTypeDisplayName": "Synthetic", "classType": 3, "inventory": {"tierType": 5, "bucketTypeHash": 1},
                            "setItems": []} for i in range(n)}

class Tables:
    def __init__(self, d):
        self.raw, self.gz, self.keys, self.obj = {}, {}, {}, {}
        for t in TYPES:
            p = os.path.join(d, t + '.json') if d else ''
            if p and os.path.exists(p):
                b = open(p, 'rb').read()
            else:
                b = json.dumps(synthetic(t)).encode()
            o = json.loads(b)
            self.raw[t] = b; self.gz[t] = len(gzip.compress(b, 6)); self.keys[t] = list(o)
            if t in LOOKUPS: self.obj[t] = o

class Items:
    def __init__(self, d):
        p = os.path.join(d, 'DestinyInventoryItemDefinition.json') if d else ''
        self.all = json.load(open(p, encoding='utf-8')) if p and os.path.exists(p) else {}
        # armor stat, tuning, masterwork, mod and perk plugs, spread over the whole set: the shape of an armor read
        want = ('enhancements.', 'armor', 'intrinsics', 'core.gear_systems')
        c = sorted((h for h, v in self.all.items() if v.get('plug') and any(w in str(v['plug'].get('plugCategoryIdentifier', '')) for w in want)), key=int)
        self.want = [int(h) for h in c[::max(1, len(c) // 600)][:600]]

async def main(a):
    tables = Tables(a.tables)
    items = Items(a.tables)
    if items.all:
        # the full item table, for a checkout that trims plug definitions in the browser; one that doesn't never asks
        blob = open(os.path.join(a.tables, 'DestinyInventoryItemDefinition.json'), 'rb').read()
        tables.raw['DestinyInventoryItemDefinition'] = blob; tables.gz['DestinyInventoryItemDefinition'] = len(gzip.compress(blob, 6))
    paths = {t: '/common/destiny2_content/json/en/%s-bench.json' % t for t in TYPES + ['DestinyInventoryItemDefinition']}
    srv, base = localserver.start(os.path.abspath(a.root))
    log = []

    async def wait(bytes_):
        await asyncio.sleep(a.rtt / 1000 + bytes_ * 8 / (a.mbps * 1e6))

    async def route(rt):
        u = rt.request.url
        if a.data and '127.0.0.1' in u and '/data/v1/' in u:
            f = os.path.join(a.data, *u.split('/data/v1/')[1].split('?')[0].split('/'))
            b = open(f, 'rb').read(); z = len(gzip.compress(b, 6))
            log.append(('data', os.path.basename(f), z)); await wait(z)
            return await rt.fulfill(body=b, headers={"content-type": "application/json"})
        if '127.0.0.1' in u and '/common/destiny2_content/' in u:
            # a scratch copy of the checkout that serves the item table itself: 199 MB is too much for route.fulfill
            t = u.split('/en/')[1].split('-')[0]
            log.append(('table', t, tables.gz[t])); await wait(tables.gz[t])
            return await rt.continue_()
        if '127.0.0.1' in u: return await rt.continue_()
        h = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
        ok = lambda r: json.dumps({"ErrorCode": 1, "Response": r})
        if '/common/destiny2_content/' in u:
            t = u.split('/en/')[1].split('-')[0]
            log.append(('table', t, tables.gz[t])); await wait(tables.gz[t])
            return await rt.fulfill(body=tables.raw[t], headers=h)
        if '/Platform/Destiny2/Manifest/' in u:
            tail = u.split('/Platform/Destiny2/Manifest/')[1].strip('/')
            if not tail:
                log.append(('manifest', '', 2000)); await wait(2000)
                return await rt.fulfill(body=ok({"version": "bench-1", "jsonWorldComponentContentPaths": {"en": paths}}), headers=h)
            t, hh = tail.split('/')
            d = (tables.obj.get(t) or {}).get(hh) or (items.all.get(hh) if t == 'DestinyInventoryItemDefinition' else None) or {"hash": int(hh), "displayProperties": {"name": "x"}}
            body = ok(d); z = len(gzip.compress(body.encode(), 6)); log.append(('hash', t, z)); await wait(z)
            return await rt.fulfill(body=body, headers=h)
        return await rt.abort()

    results = {k: [] for k in ('names_cold', 'names_warm', 'tabs_cold', 'lookups_cold', 'lookups_reload', 'items_cold', 'items_reload')}
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])

        async def new_ctx():
            ctx = await b.new_context(service_workers='block')
            await ctx.route('**/*', route)
            await ctx.add_init_script("localStorage.setItem('apiKey', 'bench')" + (";window.D2RC_CONFIG={dataBase:'data/v1/'}" if a.data else ""))
            return ctx

        async def open_page(ctx, name):
            pg = await ctx.new_page()
            if a.cpu > 1:
                s = await ctx.new_cdp_session(pg); await s.send('Emulation.setCPUThrottlingRate', {'rate': a.cpu})
            await pg.goto(base + name); await pg.wait_for_function("typeof loadDefs === 'function' && typeof entMany === 'function'")
            return pg

        NAMES = "(async () => { const t = performance.now(); await loadDefs(); return { ms: performance.now() - t, n: Object.keys(state.defs || {}).length }; })()"

        def summary(start, ms):
            part = log[start:]
            return {'ms': ms, 'requests': len(part), 'bytes': sum(x[2] for x in part), 'tables': sum(1 for x in part if x[0] == 'table'),
                    'hashes': sum(1 for x in part if x[0] == 'hash')}

        for run in range(a.runs):
            ctx = await new_ctx()
            for key in ('names_cold', 'names_warm'):
                start, total, counts = len(log), 0, []
                for name in ('index.html', 'armor.html', 'vault.html'):
                    pg = await open_page(ctx, name); r = await pg.evaluate(NAMES); total += r['ms']; counts.append(r['n']); await pg.close()
                assert all(c == len(tables.keys['DestinyInventoryItemLiteDefinition']) for c in counts), counts
                results[key].append(summary(start, total))
            await ctx.close()

            ctx = await new_ctx()
            p1, p2 = await open_page(ctx, 'index.html'), await open_page(ctx, 'armor.html')
            start = len(log); t0 = time.perf_counter()
            await asyncio.gather(p1.evaluate(NAMES), p2.evaluate(NAMES))
            results['tabs_cold'].append(summary(start, (time.perf_counter() - t0) * 1000))
            await ctx.close()

            ctx = await new_ctx()
            pg = await open_page(ctx, 'armor.html')
            await pg.evaluate(NAMES)
            want = {t: [int(x) for x in tables.keys[t][:n]] for t, n in LOOKUPS.items()}
            LOOK = """async want => { const t = performance.now(); let got = 0, asked = 0;
              await Promise.all(Object.entries(want).map(async ([type, hs]) => { const o = await entMany(type, hs); asked += hs.length; got += Object.keys(o).length; }));
              return { ms: performance.now() - t, got, asked }; }"""
            for key in ('lookups_cold', 'lookups_reload'):
                if key == 'lookups_reload':
                    await pg.reload(); await pg.wait_for_function("typeof loadDefs === 'function'"); await pg.evaluate(NAMES)
                start = len(log); r = await pg.evaluate(LOOK, want)
                assert r['got'] == r['asked'], r
                results[key].append(summary(start, r['ms']))
            await ctx.close()

            if items.want:
                ctx = await new_ctx()
                pg = await open_page(ctx, 'armor.html')
                await pg.evaluate(NAMES)
                ITEMS = """async hs => { let long = 0; const from = performance.now(); const po = new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.startTime >= from) long = Math.max(long, e.duration); }); po.observe({ type: 'longtask' });
                  const t = performance.now(); const o = await entMany('DestinyInventoryItemDefinition', hs); const ms = performance.now() - t;
                  await new Promise(r => setTimeout(r, 100)); po.disconnect();
                  return { ms, got: Object.keys(o).length, asked: hs.length, long, built: typeof gameWorker === 'object' && gameWorker.stats() ? gameWorker.stats().localMs : 0 }; }"""
                for key in ('items_cold', 'items_reload'):
                    if key == 'items_reload':
                        await pg.reload(); await pg.wait_for_function("typeof loadDefs === 'function'"); await pg.evaluate(NAMES)
                    start = len(log); r = await pg.evaluate(ITEMS, items.want)
                    assert r['got'] == r['asked'], r
                    results[key].append(summary(start, r['ms'])); results[key][-1].update(long=r['long'], built=r['built'])
                await ctx.close()
            print('run', run + 1, 'of', a.runs, flush=True)
        await b.close()
    srv.shutdown()

    def pct(v, p):
        v = sorted(v); return v[min(len(v) - 1, max(0, int(round(p / 100 * (len(v) - 1)))))]
    out = {'root': os.path.abspath(a.root), 'runs': a.runs, 'rtt_ms': a.rtt, 'mbps': a.mbps, 'cpu_throttle': a.cpu, 'real_tables': bool(a.tables), 'scenarios': {}}
    for k, rs in results.items():
        if not rs: continue
        out['scenarios'][k] = {'p50_ms': round(statistics.median(r['ms'] for r in rs)), 'p95_ms': round(pct([r['ms'] for r in rs], 95)),
                               'requests': statistics.median(r['requests'] for r in rs), 'table_downloads': statistics.median(r['tables'] for r in rs),
                               'hash_requests': statistics.median(r['hashes'] for r in rs), 'gzip_bytes': int(statistics.median(r['bytes'] for r in rs))}
        if 'long' in rs[0]: out['scenarios'][k].update(longest_task_ms=round(max(r['long'] for r in rs)), build_ms=round(statistics.median(r['built'] for r in rs)))
    print(json.dumps(out, indent=2))
    if a.out: json.dump(out, open(a.out, 'w'), indent=2)

ap = argparse.ArgumentParser()
ap.add_argument('--root', required=True); ap.add_argument('--tables', default=''); ap.add_argument('--runs', type=int, default=10)
ap.add_argument('--rtt', type=int, default=250); ap.add_argument('--mbps', type=float, default=20); ap.add_argument('--cpu', type=float, default=1)
ap.add_argument('--out', default=''); ap.add_argument('--data', default='')
asyncio.run(main(ap.parse_args()))
