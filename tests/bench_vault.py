"""05J large inventory benchmark (by hand): python tests/bench_vault.py <checkout root> <label> [N,N,...]
A synthetic, sanitized vault of N instanced items (2/3 weapons, 1/3 armor, all with icons) read through the Vault page with every
Bungie request mocked. Measures, in desktop Chromium with CDP CPU throttling as a labelled stand-in for a phone (not a device):
first rows on screen, rows drawn, DOM nodes, search/filter feedback, loading the next chunk on scroll, long tasks over 50 ms.
Run it against two checkouts (the pre-05J baseline and this branch) to compare. Prints JSON."""
import sys, os, json, time
from playwright.sync_api import sync_playwright
root = sys.argv[1].replace(chr(92), '/') if len(sys.argv) > 1 else ''; label = sys.argv[2] if len(sys.argv) > 2 else ''; sizes = [int(x) for x in (sys.argv[3] if len(sys.argv) > 3 else '300,1500,3000').split(',')]
BUCKET_W, BUCKET_A = 1498876634, 3448274439
def world(n):
    lite, items, inst = {}, [], {}
    for i in range(n):
        weapon = i % 3 != 2; h = 100000 + i
        lite[str(h)] = {"displayProperties": {"name": ("Weapon %d" if weapon else "Armor Piece %d") % i, "icon": "/i%d.png" % (i % 40)}, "itemTypeDisplayName": "Hand Cannon" if weapon else "Helmet",
                        "itemType": 3 if weapon else 2, "inventory": {"tierType": 5 if i % 7 else 6, "bucketTypeHash": BUCKET_W if weapon else BUCKET_A}, "classType": 3 if weapon else i % 3}
        items.append({"itemHash": h, "itemInstanceId": "V%d" % i, "bucketHash": 138197802}); inst["V%d" % i] = {"primaryStat": {"value": 500 + i % 60}, "gearTier": 1 + i % 5}
    prof = {"profileInventory": {"data": {"items": items}}, "profileCurrencies": {"data": {"items": []}},
            "characters": {"data": {"c1": {"characterId": "c1", "classType": 0, "light": 2010, "dateLastPlayed": "2026-12-01T00:00:00Z"}}},
            "characterInventories": {"data": {"c1": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": []}}},
            "itemComponents": {"instances": {"data": inst}, "sockets": {"data": {}}, "reusablePlugs": {"data": {}}, "stats": {"data": {}}}}
    return lite, prof
ok = lambda r: {"ErrorCode": 1, "Response": r}
def make_route(lite, prof):
    def route(rt):
        u = rt.request.url
        if u.startswith('file:'): return rt.continue_()
        if 'Destiny2/Manifest' in u and u.rstrip('/').endswith('Manifest'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
        elif '/c/lite.json' in u: body = lite
        elif '/Manifest/DestinyInventoryBucketDefinition/' in u: body = ok({str(BUCKET_W): {"itemCount": 10, "category": 3}, "138197802": {"itemCount": 1300, "displayProperties": {"name": "General"}}})
        elif '/Manifest/Destiny' in u and 'Definition/' in u: body = ok({})
        elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42"})
        elif '/Profile/' in u: body = ok(prof)
        elif u.endswith('.png'): return rt.fulfill(body=b'')
        else: return rt.abort()
        rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
    return route

INIT = "localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); localStorage.setItem('acctOwner','1:42'); localStorage.setItem('auth', JSON.stringify({token:'T', exp:Date.now()+36e5, bnetId:'1'}));"
res = {}
if __name__ != '__main__': sizes = []
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--disable-web-security'])
    for rate in (1, 4):
        for n in sizes:
            lite, prof = world(n)
            c = b.new_context(viewport={'width': 390, 'height': 844}); p = c.new_page()
            cdp = c.new_cdp_session(p); cdp.send('Emulation.setCPUThrottlingRate', {'rate': rate})
            p.route('**/*', make_route(lite, prof))
            p.add_init_script("localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); localStorage.setItem('acctOwner','1:42'); localStorage.setItem('auth', JSON.stringify({token:'T', exp:Date.now()+36e5, bnetId:'1'}));"
                              "window.__lt = []; try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push(e.duration); }).observe({type:'longtask', buffered:true}); } catch (e) {}")
            t0 = time.time(); p.goto('file:///' + root + '/vault.html')
            try: p.wait_for_selector('.vit', timeout=120000)
            except Exception: res['x%d n=%d' % (rate, n)] = {'error': 'no rows'}; c.close(); continue
            first = round((time.time() - t0) * 1000); p.wait_for_timeout(800)
            drawn = p.evaluate("() => document.querySelectorAll('.vit').length"); nodes = p.evaluate("() => document.getElementsByTagName('*').length")
            # search feedback: type a term that matches a handful, wait until the visible row set changes
            # 05K: ten searches in a row, so a delay the page picks from its last draw is counted too
            took = []
            for k in range(10):
                t1 = p.evaluate("() => performance.now()")
                p.fill('#vSearch', 'Weapon %d' % (n - 2 if (n - 2) % 3 != 2 else n - 3))
                p.wait_for_function("() => document.querySelectorAll('.vit').length < 10", polling='raf', timeout=60000)
                took.append(round(p.evaluate("() => performance.now()") - t1))
                p.fill('#vSearch', ''); p.wait_for_function("() => document.querySelectorAll('.vit').length > 50", timeout=60000)
            took.sort(); search_ms = took[len(took) // 2]; search_max = took[-1]
            # next chunk on scroll
            before = p.evaluate("() => document.querySelectorAll('.vit').length"); t2 = p.evaluate("() => performance.now()")
            p.evaluate("() => window.scrollTo(0, document.body.scrollHeight)");
            try: p.wait_for_function("b => document.querySelectorAll('.vit').length > b", arg=before, timeout=30000); more_ms = round(p.evaluate("() => performance.now()") - t2)
            except Exception: more_ms = None
            lt = p.evaluate("() => window.__lt");
            res['x%d n=%d' % (rate, n)] = {'first rows ms': first, 'rows drawn': drawn, 'DOM nodes': nodes, 'search feedback ms': search_ms, 'search feedback max ms': search_max, 'next chunk ms': more_ms, 'long tasks >50ms': len([x for x in lt if x > 50]), 'worst long task ms': round(max(lt)) if lt else 0}
            c.close()
    b.close()
print(json.dumps({label: res}, indent=1))
