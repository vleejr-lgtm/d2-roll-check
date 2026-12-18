"""05M M22: a new drop is shown at once (name, icon, a neutral "New" label), independent of optional wishlist
enrichment, and the enriched label appears later with no extra rescan of the page the drop was seen on.

stream.js already implements this (trackDrops pushes a 'New' event immediately; for a drop of a kind the current
page can't rate, bgLabel() opens a hidden iframe of that kind's own page, which runs its own scan() -- including a
wishlist download -- and saves verdicts:<kind>; the storage event this produces redraws the stream with the real
label, with no rescan of the parent page). This test proves it with a deterministic fixture: the wishlist download
for the hidden iframe is held open, so the immediate state and the enriched state are observed as two distinct,
verified moments rather than inferred from timing. No app file is changed by this test."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver   # a real http origin: the hidden iframe's storage event must reach the parent, like the hosted site
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only

W, G, S = 101, 104, 105
HELM = 3448274439
KINETIC = 1498876634
lite = {
    "1": {"displayProperties": {"name": "Alpha Helm", "icon": "/a.png"}, "itemTypeDisplayName": "Helmet", "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": HELM}, "classType": 0},
    "2": {"displayProperties": {"name": "Fresh Hand Cannon", "icon": "/w.png"}, "itemTypeDisplayName": "Hand Cannon", "itemType": 3, "inventory": {"tierType": 5, "bucketTypeHash": KINETIC}, "classType": 3},
    "900": {"displayProperties": {"name": "Gunner"}, "itemTypeDisplayName": "Archetype", "itemType": 19},
}

def prof(hashes):
    items, inst, st, sk = [], {}, {}, {}
    for n, h in enumerate(hashes):
        iid = 'A' + str(n + 1)
        items.append({"itemHash": h, "itemInstanceId": iid, "bucketHash": 138197802, "state": 0})
        inst[iid] = {"primaryStat": {"value": 550}, "gearTier": 4}
        st[iid] = {"stats": {str(W): {"statHash": W, "value": 30}, str(G): {"statHash": G, "value": 25}, str(S): {"statHash": S, "value": 20}}}
        sk[iid] = {"sockets": [{"plugHash": 900}]}
    return {"profileInventory": {"data": {"items": items}}, "characters": {"data": {"Ac": {"characterId": "Ac", "classType": 0, "light": 550, "dateLastPlayed": "2026-12-18T00:00:00Z"}}},
            "characterInventories": {"data": {"Ac": {"items": []}}}, "characterEquipment": {"data": {"Ac": {"items": []}}},
            "itemComponents": {"instances": {"data": inst}, "stats": {"data": st}, "sockets": {"data": sk}, "reusablePlugs": {"data": {}}}}

ME = {'bungieNetUser': {'membershipId': '9001', 'cachedBungieGlobalDisplayName': 'Alpha', 'cachedBungieGlobalDisplayNameCode': 1}, 'destinyMemberships': [{'membershipType': 3, 'membershipId': '42'}], 'primaryMembershipId': '42'}
ok = lambda r: {"ErrorCode": 1, "Response": r}
AUTH = "localStorage.setItem('auth', JSON.stringify({token:'TA', exp:Date.now()+3600e3, bnetId:'9001'}))"
REAL_LABELS = ('God roll', 'Keep', 'Close roll', 'Review', 'Trash', 'Exotic', 'Old gear', 'Old exotic', 'Not rated')

async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        errs = []; ctl = {'items': [1], 'hold_wl': False, 'wl_ev': None, 'wl_released': asyncio.Event()}

        def check(cond, what):
            print(('ok   ' if cond else 'FAIL ') + what)
            if not cond: errs.append(what)

        async def route(rt):
            u = rt.request.url
            if 'dim-wish-list-sources' in u or ('raw.githubusercontent.com' in u and u.endswith('.txt')):
                if ctl['hold_wl']:
                    ctl['wl_ev'] = asyncio.Event()
                    await ctl['wl_ev'].wait()
                return await rt.fulfill(body='title:fixture\n', headers={"access-control-allow-origin": "*", "content-type": "text/plain"})
            if '/Manifest/DestinyStatDefinition/' in u:
                body = ok({"displayProperties": {"name": {W: "Weapons", G: "Grenade", S: "Super"}.get(int(u.rstrip('/').split('/')[-1]), '')}})
            elif '/Manifest/' in u and 'Definition/' in u: body = ok({})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
            elif 'lite.json' in u: body = lite
            elif 'GetMembershipsForCurrentUser' in u: body = ok(ME)
            elif '/Profile/' in u and '/Item/' not in u: body = ok(prof(ctl['items']))
            elif u.endswith('.png'): return await rt.fulfill(body=b'')
            else: return await local_only(rt)
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

        def release_wl():
            ctl['hold_wl'] = False
            if ctl['wl_ev']: ctl['wl_ev'].set(); ctl['wl_ev'] = None

        ctx = await b.new_context(viewport={'width': 1400, 'height': 1000}, service_workers='block')
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
        A = BASE + 'armor.html'
        stream_html = lambda q: q.evaluate("document.getElementById('streamList').innerHTML")

        async def open_stream(q):
            if await q.evaluate("document.getElementById('stream').classList.contains('hidden')"): await q.click('#btnStream')
            await q.wait_for_timeout(150)

        await pg.goto(A); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); " + AUTH)
        # ---- baseline: armor only, establishes known:all ----
        await pg.goto(A); await pg.wait_for_selector('.card', timeout=15000); await pg.wait_for_timeout(300)
        await pg.evaluate("scan({force:true}); 1"); await pg.wait_for_timeout(1200)
        check(await pg.evaluate("JSON.parse(localStorage.getItem('known:all')||'null')") is not None, 'baseline scan recorded known:all')
        check(await pg.evaluate("localStorage.getItem('verdicts:weapons') == null"), 'no weapon verdicts exist yet (nothing to rate)')
        # ---- a new weapon drop: armor.html can't rate it, so it must hold the wishlist iframe's own scan open ----
        ctl['hold_wl'] = True
        ctl['items'] = [1, 2]
        await pg.evaluate("scan({force:true}); 1")
        await pg.wait_for_timeout(2500)   # trackDrops' own 2s delay before bgLabel opens the hidden iframe
        await open_stream(pg)
        html_before = await stream_html(pg)
        check('Fresh Hand Cannon' in html_before, 'the new weapon is shown at once: name present')
        check('w.png' in html_before, 'the new weapon is shown at once: icon present')
        check(not any(l in html_before for l in REAL_LABELS), 'no real verdict label yet: enrichment has not landed')
        check(('>New<' in html_before) or ('Rating' in html_before), 'the placeholder label (New / Rating...) is shown while enrichment is pending')
        check(await pg.evaluate("localStorage.getItem('verdicts:weapons') == null"), 'verdicts:weapons is still absent: the hidden iframe has not finished')
        last_scan_before = await pg.evaluate("state.lastScan")
        # ---- release the held wishlist download: the hidden iframe's own scan can finish and save verdicts ----
        release_wl()
        await pg.wait_for_function("localStorage.getItem('verdicts:weapons') != null", timeout=20000)
        await pg.wait_for_function("document.getElementById('streamList').innerHTML.indexOf('Fresh Hand Cannon') >= 0 && !document.getElementById('streamList').innerHTML.includes('>New<')", timeout=20000)
        html_after = await stream_html(pg)
        check(any(l in html_after for l in REAL_LABELS), 'a real verdict label now appears for the same item')
        check('Fresh Hand Cannon' in html_after, 'the item is still the same one shown earlier')
        last_scan_after = await pg.evaluate("state.lastScan")
        check(last_scan_after == last_scan_before, 'enrichment landed with no extra scan() of the armor page itself (state.lastScan unchanged: %s -> %s)' % (last_scan_before, last_scan_after))
        print('errors', errs)
        await b.close(); srv.shutdown()

asyncio.run(main())
