"""05K: how long until the Armor Optimizer is ready (by hand, not part of run_all.py), measured by the page's own
OptPerf marks. The fixture account (tests/applylo_world.py) gets extra sockets that point at real plug hashes, so the
definition read has the size of a large account. Bungie is mocked; every request waits 250 ms plus its size at 20 Mbps.

  python tests/perf_05k_opt.py --root <checkout> --tables <dir with the real item table> [--extra 400] [--runs 5] [--cpu 1]

To measure the local item table the checkout must be a SCRATCH copy that serves it itself (gamedata.js stream():
HOST + path -> path, and the table at common/destiny2_content/json/en/DestinyInventoryItemDefinition-bench.json):
199 MB is too large to hand through request interception. Cold = empty browser storage. Warm = reload."""
import argparse, asyncio, json, os, statistics, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
ap = argparse.ArgumentParser()
ap.add_argument('--root', required=True); ap.add_argument('--tables', required=True)
ap.add_argument('--extra', type=int, default=400); ap.add_argument('--runs', type=int, default=5); ap.add_argument('--cpu', type=float, default=1)
A = ap.parse_args()
import localserver
from applylo_world import *
from playwright.async_api import async_playwright

TABLE = '/common/destiny2_content/json/en/DestinyInventoryItemDefinition-bench.json'
RTT, BYTES_PER_S, TABLE_GZIP = 0.25, 20e6 / 8, 10.6e6
real = json.load(open(os.path.join(A.tables, 'DestinyInventoryItemDefinition.json'), encoding='utf-8'))
pool = sorted((h for h, v in real.items() if v.get('plug') and str(v['plug'].get('plugCategoryIdentifier', '')).startswith(('enhancements.', 'armor_', 'intrinsics'))), key=int)
extra = [int(h) for h in pool[::max(1, len(pool) // A.extra)][:A.extra]]
pieces = [a[0] for a in ARMOR if a[0] in sockets]
for n, h in enumerate(extra):
    sockets[pieces[n % len(pieces)]]['sockets'].append({"plugHash": h, "isEnabled": True, "isVisible": False})

async def main():
    srv, base = localserver.start(os.path.abspath(A.root))
    res = {'cold': [], 'warm': []}
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        for run in range(A.runs):
            log = {'reqs': [], 'comps': [], 'profiles': 0}
            world = make_route(log)
            count = {'single': 0, 'table': 0}
            async def route(rt):
                u = rt.request.url
                if '127.0.0.1' in u:
                    if u.endswith(TABLE): count['table'] += 1; await asyncio.sleep(RTT + TABLE_GZIP / BYTES_PER_S)
                    return await rt.continue_()
                if '/Manifest/DestinyInventoryItemDefinition/' in u:
                    count['single'] += 1
                    h = u.rstrip('/').split('/')[-1]
                    if h in real and int(h) not in DEFS:
                        body = json.dumps(ok(real[h]))
                        await asyncio.sleep(RTT + len(body) / 4 / BYTES_PER_S)
                        return await rt.fulfill(body=body, headers={"access-control-allow-origin": "*", "content-type": "application/json"})
                await asyncio.sleep(RTT)
                if u.rstrip('/').endswith('/Platform/Destiny2/Manifest'):
                    return await rt.fulfill(headers={"access-control-allow-origin": "*", "content-type": "application/json"}, body=json.dumps(ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {
                        "DestinyInventoryItemLiteDefinition": "/c/lite.json", "DestinyEquipableItemSetDefinition": "/c/sets.json", "DestinyInventoryItemDefinition": TABLE}}})))
                await world(rt)
            ctx = await b.new_context(viewport={'width': 1440, 'height': 1000}, service_workers='block')
            await ctx.route('**/*', route)
            pg = await ctx.new_page()
            if A.cpu > 1:
                s = await ctx.new_cdp_session(pg); await s.send('Emulation.setCPUThrottlingRate', {'rate': A.cpu})
            await pg.goto(base + 'loadouts.html')
            await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
            await pg.goto(base + 'loadouts.html#optimizer')
            for phase in ('cold', 'warm'):
                before = dict(count)
                await pg.reload()
                await pg.wait_for_function("window.OptPerf && OptPerf.report().at_itemsReady", timeout=180000)
                r = await pg.evaluate("OptPerf.report()")
                res[phase].append({'ready': r['at_itemsReady'], 'defs': r.get('defsMs'), 'ingest': r.get('ingestMs'), 'inventory': r.get('inventoryMs'),
                                   'single': count['single'] - before['single'], 'table': count['table'] - before['table']})
                await pg.wait_for_timeout(500)
            await ctx.close()
            print('run', run + 1, flush=True)
        await b.close()
    srv.shutdown()
    for phase, rows in res.items():
        print(phase, {k: round(statistics.median(r[k] or 0 for r in rows)) for k in rows[0]}, 'ready max', max(r['ready'] for r in rows), flush=True)

asyncio.run(main())
