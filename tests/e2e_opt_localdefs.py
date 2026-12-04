"""05K: the Armor Optimizer gives identical results whether its plug definitions came one by one from Bungie or from the
copy trimmed in this browser from the item table (docs/05k-optimizer-performance-requirements.md, requirement 6).
Fixtures only (tests/applylo_world.py), real http origin, no item action."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright

TABLE = '/common/destiny2_content/json/en/DestinyInventoryItemDefinition-9.json'
PAD = list(range(880000, 880200))   # enough unknown plugs at once to make this browser build its copy

def item_table():
    out = {}
    for h, d in DEFS.items():
        if not d or not d.get('plug'): continue
        d = dict(d, hash=h)
        if str(h) in lite: d.update(inventory=lite[str(h)]['inventory'], classType=lite[str(h)]['classType'])
        out[str(h)] = d
    for h in PAD: out[str(h)] = {"hash": h, "displayProperties": {"name": "Pad"}, "plug": {"plugCategoryIdentifier": "shader"}}
    return out

async def run(b, BASE, local):
    log = {'reqs': [], 'comps': [], 'profiles': 0}
    base_route = make_route(log)
    seen = {'table': 0, 'single': []}
    async def route(rt):
        u = rt.request.url
        H = {"access-control-allow-origin": "*", "content-type": "application/json"}
        if '/Manifest/DestinyInventoryItemDefinition/' in u: seen['single'].append(u.rstrip('/').split('/')[-1])
        if local and u.endswith(TABLE):
            seen['table'] += 1
            return await rt.fulfill(body=json.dumps(item_table()), headers=H)
        if local and u.rstrip('/').endswith('/Platform/Destiny2/Manifest'):
            return await rt.fulfill(headers=H, body=json.dumps(ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {
                "DestinyInventoryItemLiteDefinition": "/c/lite.json", "DestinyEquipableItemSetDefinition": "/c/sets.json", "DestinyInventoryItemDefinition": TABLE}}})))
        await base_route(rt)
    ctx = await b.new_context(viewport={'width': 1440, 'height': 1000}, service_workers='block')
    await ctx.route('**/*', route)
    pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
    await pg.goto(BASE + 'loadouts.html')
    await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
    if local:
        await pg.evaluate("async () => { const m = await bungie('/Destiny2/Manifest/'); state.manVer = m.version; }")
        n = await pg.evaluate("hs => entMany('DestinyInventoryItemDefinition', hs).then(o => Object.keys(o).length)", PAD)
        check(n == len(PAD) and seen['table'] == 1, 'local copy built from the item table (%d answered, %d download)' % (n, seen['table']))
    before = len(seen['single'])
    await pg.goto(BASE + 'loadouts.html#optimizer'); await pg.reload()
    await pg.wait_for_selector('#opGo', timeout=30000)
    await pg.wait_for_function("OptView.opt().items && !state.scanning", timeout=30000)
    await pg.click('#opGo')
    await pg.wait_for_function("!OptView.busy() && OptView.opt().result && OptView.opt().result.sets", timeout=40000)
    sets = await pg.evaluate("JSON.stringify(OptView.opt().result.sets)")
    items = await pg.evaluate("JSON.stringify(OptView.opt().items)")
    singles = [h for h in seen['single'][before:] if h in item_table()]
    await ctx.close()
    check(not perr, 'no page errors (%s) %s' % ('local copy' if local else 'one by one', perr[:3]))
    return sets, items, singles, seen

async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        a = await run(b, BASE, False)
        c = await run(b, BASE, True)
        await b.close()
    srv.shutdown()
    check(len(a[2]) > 0, 'without the item table the plugs are asked one by one (%d)' % len(a[2]))
    check(not c[2], 'with the local copy no plug in the table is asked one by one %s' % c[2][:5])
    check(len(json.loads(a[0])) > 0, 'the search found sets (%d)' % len(json.loads(a[0])))
    check(json.loads(a[1]) == json.loads(c[1]), 'identical armor records either way')
    check(json.loads(a[0]) == json.loads(c[0]), 'identical optimizer results either way')
    print('errors', errors)

asyncio.run(main())
