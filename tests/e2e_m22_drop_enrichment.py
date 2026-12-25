"""05M M22: a new drop is shown at once (name, icon, a neutral "New" label), independent of optional wishlist
enrichment, and the enriched label appears later with no extra rescan of the page the drop was seen on.

stream.js already implements this (trackDrops pushes a 'New' event immediately; for a drop of a kind the current
page can't rate, bgLabel() opens a hidden iframe of that kind's own page, which runs its own scan() -- including a
wishlist download -- and saves verdicts:<kind>; the storage event this produces redraws the stream with the real
label, with no rescan of the parent page). This test proves it with a deterministic fixture: the wishlist download
for the hidden iframe is held open, so the immediate state and the enriched state are observed as two distinct,
verified moments rather than inferred from timing. No app file is changed by this test.

05M Phase 4 Batch 1 review fix (finding #6): the assertion order now proves the hold is real (the enrichment
request actually arrived and is being held RIGHT NOW, from the labeler iframe) before trusting the early-display
assertions that follow it -- a build that never even tries to enrich could otherwise pass by accident. Also fixes a
real bug in the previous version: each arriving held request overwrote ctl['wl_ev'], so only the LAST held request
was ever released; any earlier one would have hung forever (never exercised because only one request was held at a
time, but a latent bug in a fixture whose whole job is to prove exactly this is unacceptable). Runs under both
Chromium and WebKit (dual-engine coverage already standard in this test suite, e.g. tests/e2e_write_retry.py)."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver   # a real http origin: the hidden iframe's storage event must reach the parent, like the hosted site
from playwright.async_api import async_playwright, TimeoutError as PlaywrightTimeout
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only, on_host, same_origin, host_of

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

# ---- exact-origin self-test (finding #4): never a substring/`in url` match decides what gets held or passed ----
def _exact_origin_selftest(base):
    assert not same_origin('http://127.0.0.1.evil.test/', base), 'same_origin must reject a lookalike hostname suffix'
    assert not same_origin('http://evil.test/?127.0.0.1', base), 'same_origin must reject the real host only in a query string'
    from urllib.parse import urlsplit
    wrong_port = urlsplit(base).port + 1
    wrong = 'http://127.0.0.1:%d/' % wrong_port
    assert not same_origin(wrong, base), 'same_origin must reject the right host on the wrong port'
    assert same_origin(base, base), 'same_origin must accept the real origin'
    assert host_of('https://raw.githubusercontent.com/x/y.txt') == 'raw.githubusercontent.com'
    assert not on_host('https://raw.githubusercontent.com.evil.test/y.txt', 'raw.githubusercontent.com')
    print('ok   exact-origin self-test (same_origin, on_host) rejects lookalikes, query-string mentions and wrong ports')

async def run(engine_name, launch_args):
    srv, BASE = localserver.start()
    _exact_origin_selftest(BASE)
    errs = []
    ctl = {
        'items': [1],
        'hold_wl': False,
        'arrived': None,     # asyncio.Event(): set the instant a held request reaches the route handler
        'release': None,     # asyncio.Event(): set by the test to let every currently-held request go
        'held_count': 0,     # how many requests are parked on `release` right now (proves the hold is real, not assumed)
        'from_subframe': None,  # whether the held request's own frame had a parent frame (i.e. came from the hidden iframe)
    }

    def check(cond, what):
        print(('ok   ' if cond else 'FAIL ') + what)
        if not cond: errs.append(what)

    async with async_playwright() as p:
        b = await getattr(p, engine_name).launch(args=launch_args)

        async def route(rt):
            u = rt.request.url
            if on_host(u, 'raw.githubusercontent.com') and u.endswith('.txt'):
                if ctl['hold_wl']:
                    ctl['from_subframe'] = rt.request.frame.parent_frame is not None
                    ctl['held_count'] += 1
                    if ctl['arrived'] is not None: ctl['arrived'].set()
                    rel = ctl['release']
                    try:
                        if rel is not None: await rel.wait()
                    finally:
                        ctl['held_count'] -= 1
                return await rt.fulfill(body='title:fixture\n', headers={"access-control-allow-origin": "*", "content-type": "text/plain"})
            if '/Manifest/DestinyStatDefinition/' in u:
                body = ok({"displayProperties": {"name": {W: "Weapons", G: "Grenade", S: "Super"}.get(int(u.rstrip('/').split('/')[-1]), '')}})
            elif '/Manifest/' in u and 'Definition/' in u: body = ok({})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
            elif 'lite.json' in u: body = lite
            elif 'GetMembershipsForCurrentUser' in u: body = ok(ME)
            elif '/Profile/' in u and '/Item/' not in u: body = ok(prof(ctl['items']))
            elif u.endswith('.png'): return await rt.fulfill(body=b'')
            elif same_origin(u, BASE): return await rt.continue_()
            else: return await rt.abort()
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

        def arm_hold():
            ctl['hold_wl'] = True
            ctl['arrived'] = asyncio.Event()
            ctl['release'] = asyncio.Event()

        def release_wl():
            ctl['hold_wl'] = False
            rel = ctl['release']
            if rel is not None: rel.set()

        ctx = await b.new_context(viewport={'width': 1400, 'height': 1000}, service_workers='block')
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
        A = BASE + 'armor.html'
        stream_html = lambda q: q.evaluate("document.getElementById('streamList').innerHTML")

        async def open_stream(q):
            if await q.evaluate("document.getElementById('stream').classList.contains('hidden')"): await q.click('#btnStream')
            await q.wait_for_timeout(150)

        try:
            await pg.goto(A); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); " + AUTH)
            # ---- baseline: armor only, establishes known:all ----
            await pg.goto(A); await pg.wait_for_selector('.card', timeout=15000); await pg.wait_for_timeout(300)
            await pg.evaluate("scan({force:true}); 1"); await pg.wait_for_timeout(1200)
            check(await pg.evaluate("JSON.parse(localStorage.getItem('known:all')||'null')") is not None, 'baseline scan recorded known:all')
            check(await pg.evaluate("localStorage.getItem('verdicts:weapons') == null"), 'no weapon verdicts exist yet (nothing to rate)')

            # ---- a new weapon drop: armor.html can't rate it, so it must hold the labeler iframe's own wishlist scan open ----
            arm_hold()
            ctl['items'] = [1, 2]
            await pg.evaluate("scan({force:true}); 1")

            # Step 1 (finding #6): prove the enrichment request actually arrived and is being held right now --
            # not merely "scheduled". A timeout here means the app never even tried to enrich.
            await asyncio.wait_for(ctl['arrived'].wait(), timeout=20)
            check(True, 'the labeler iframe\'s own wishlist request arrived and is held right now (not merely scheduled)')
            check(ctl['held_count'] > 0, 'the hold is real: a request is parked on the release event at this instant (held_count=%d)' % ctl['held_count'])
            check(ctl['from_subframe'] is True, 'the held request came from a child frame (the hidden labeler iframe), not the top-level page')

            # Step 2: the labeler iframe itself is present in the DOM.
            check(await pg.evaluate("!!document.querySelector('iframe[data-lbl]')"), 'a hidden labeler iframe[data-lbl] is present in the DOM')

            # Step 3: enrichment has not completed yet.
            check(await pg.evaluate("localStorage.getItem('verdicts:weapons') == null"), 'verdicts:weapons is still absent: the hidden iframe has not finished')

            # Step 4: the drop is shown at once, scoped to its own row, with only a placeholder label.
            await open_stream(pg)
            html_before = await stream_html(pg)
            row_idx = html_before.find('Fresh Hand Cannon')
            check(row_idx >= 0, 'the new weapon is shown at once: name present')
            row_before = html_before[max(0, row_idx - 600):row_idx + 600]
            check('w.png' in row_before, 'the new weapon is shown at once: icon present in its own row')
            check(not any(l in row_before for l in REAL_LABELS), 'no real verdict label yet in this row: enrichment has not landed')
            check(('>New<' in row_before) or ('Rating' in row_before), 'the placeholder label (New / Rating...) is shown in this row while enrichment is pending')
            last_scan_before = await pg.evaluate("state.lastScan")

            # Step 5: release the held request so the hidden iframe's own scan can finish and save verdicts.
            release_wl()

            # Step 6: wait for the real label, by explicit polling with a timeout -- never a fixed sleep. The label must be in
            # the item's own row: "New" being gone is not enough, the row says "Rating..." until the page hears that the
            # verdicts were saved. When the time is up the check below runs, and fails on whatever the row shows.
            await pg.wait_for_function("localStorage.getItem('verdicts:weapons') != null", timeout=20000)
            try:
                await pg.wait_for_function(
                    "labels => { const h = document.getElementById('streamList').innerHTML, i = h.indexOf('Fresh Hand Cannon'); "
                    "const row = h.slice(Math.max(0, i - 600), i + 600); "
                    "return i >= 0 && !h.includes('>New<') && labels.some(l => row.includes(l)); }", arg=list(REAL_LABELS), timeout=20000)
            except PlaywrightTimeout: print('no real label in the row after 20 s')
            html_after = await stream_html(pg)
            row_idx2 = html_after.find('Fresh Hand Cannon')
            row_after = html_after[max(0, row_idx2 - 600):row_idx2 + 600]
            check(any(l in row_after for l in REAL_LABELS), 'a real verdict label now appears for the same item\'s own row')
            check('Fresh Hand Cannon' in html_after, 'the item is still the same one shown earlier')
            last_scan_after = await pg.evaluate("state.lastScan")
            check(last_scan_after == last_scan_before, 'enrichment landed with no extra scan() of the armor page itself (state.lastScan unchanged: %s -> %s)' % (last_scan_before, last_scan_after))
        finally:
            release_wl()   # never leave a held request (or the browser) hanging if an earlier assertion raised
            await b.close()
    srv.shutdown()
    print('[%s] errors' % engine_name, errs)
    return errs

async def main():
    # Chromium needs --disable-web-security for the mocked cross-origin fetch (raw.githubusercontent.com) to be
    # interceptable the same way the rest of this suite relies on; WebKit has no such flag and does not need one
    # for a routed fetch. One shared engine loop, same pattern as tests/e2e_write_retry.py's Firefox pass.
    all_errs = []
    for engine_name, launch_args in (('chromium', ['--disable-web-security']), ('webkit', [])):
        all_errs += await run(engine_name, launch_args)
    print('errors', all_errs)

asyncio.run(main())
