"""Before / after screenshots of Loadouts (build list, editor) and the Armor Optimizer (Task 05H). Run by hand:
    python tests/shots_studio.py <label>      ->  tests/out/shots/<label>/<view>-<width>.png
Fixtures only (tests/applylo_world.py), a real http origin (127.0.0.1), no sign-in, no Bungie request leaves the
browser, no mutation. Icons are a small solid fixture PNG so frames and layout show (not blank boxes). Not part of
run_all.py (it does not start with e2e_)."""
import json, asyncio, os, sys, struct, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright

def png(rgb=(120, 104, 64), n=24):
    raw = b''.join(b'\x00' + bytes(rgb) * n for _ in range(n))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', n, n, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
ICON = png()

OWNER = 'B1:42'
ARM = {'helmet': '3101000000', 'arms': '3200000000', 'chest': '3300000000', 'legs': '3400000000', 'class': '3501000000'}
BUILD = {"name": "Outbreak Perfected, long imported build name to check wrapping in compact cards", "cls": 2, "form": "owned", "account": {"membershipType": 3, "membershipId": "42"},
         "notes": "Long notes. " * 40, "tags": ["pve", "raid"],
         "items": [{"slot": s, "hash": find(i)[1][1], "id": i, "res": "exact", "equip": True} for s, i in ARM.items()] +
                  [{"slot": "kinetic", "hash": 2001, "id": "K1", "res": "exact", "equip": True}],
         "subclass": {"hash": 1001, "id": "SUBW", "super": 5001, "aspects": [5002], "fragments": [5003]},
         "mods": [9101, 9120], "stats": {"targets": {"Grenade": {"min": 40, "priority": 1}}}, "provenance": {"source": "equipped"}}
WIDTHS = [int(x) for x in os.environ.get('SHOTS_WIDTHS', '1920,1440,1280,1024,768,430,390,375').split(',')]
STATE = {'reqs': [], 'comps': [], 'profiles': 0}

async def main():
    label = sys.argv[1] if len(sys.argv) > 1 else 'now'
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out', 'shots', label); os.makedirs(out, exist_ok=True)
    srv, BASE = localserver.start(os.environ.get('SHOTS_ROOT', '/home/claude/godroll-checker'))
    base_route = make_route(STATE)
    async def route(rt):
        u = rt.request.url
        if u.endswith('.png') or u.endswith('.jpg'): return await rt.fulfill(body=ICON, headers={'content-type': 'image/png'})
        return await base_route(rt)
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        await ctx.route('**/*', route)
        perr = []
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))
        pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        URL = BASE + 'loadouts.html'
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=20000)
        for i in range(3):
            bd = dict(BUILD, name=BUILD['name'] if i == 0 else 'Fixture build %d' % (i + 1))
            await pg.evaluate("Loadouts.store().save('%s', Loadouts.normalize(%s), { mode: 'new' })" % (OWNER, json.dumps(bd)))
        await pg.evaluate("loadBuilds(acctTicket()).then(() => render())")
        await pg.wait_for_selector('#loMine [data-bact="edit"]')
        shots = []
        for w in WIDTHS:
            await pg.set_viewport_size({'width': w, 'height': 1000}); await pg.wait_for_timeout(150)
            await pg.screenshot(path=os.path.join(out, 'list-%d.png' % w), full_page=False); shots.append('list-%d' % w)
        await pg.set_viewport_size({'width': 1440, 'height': 1000})
        await pg.click('#loMine [data-bact="edit"]'); await pg.wait_for_timeout(300)
        for w in WIDTHS:
            await pg.set_viewport_size({'width': w, 'height': 1000}); await pg.wait_for_timeout(150)
            await pg.screenshot(path=os.path.join(out, 'editor-%d.png' % w), full_page=False); shots.append('editor-%d' % w)
        await pg.evaluate("closeEditor(true)")
        await pg.set_viewport_size({'width': 1440, 'height': 1000})
        await pg.goto(URL + '#optimizer'); await pg.wait_for_selector('#opGo', timeout=30000)
        await pg.wait_for_function("!OptView.busy()", timeout=40000)
        for w in WIDTHS:
            await pg.set_viewport_size({'width': w, 'height': 1000}); await pg.wait_for_timeout(200)
            await pg.screenshot(path=os.path.join(out, 'optimizer-%d.png' % w), full_page=False); shots.append('optimizer-%d' % w)
            ov = await pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            if ov > 0: print('overflow at %d: %dpx' % (w, ov))
        await pg.set_viewport_size({'width': 1440, 'height': 1000})
        await pg.screenshot(path=os.path.join(out, 'optimizer-1440-full.png'), full_page=True)
        await b.close()
    srv.shutdown()
    print('%d screenshots in %s' % (len(shots) + 1, out))
    print('page errors', perr)

asyncio.run(main())
