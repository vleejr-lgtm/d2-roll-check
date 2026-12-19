"""05M M19/M20/M23/M29 completion batch (Dec 19 2026): deterministic regression coverage for a gap found while
assembling M23's own "acceptance evidence against the literal spec text"
(docs/05m-m23-adaptive-refresh-proposal.md's new section). tests/e2e_scan_backoff_sevenpages.py's own docstring
said the uncontrolled 15s `focus`/`visibilitychange` re-scan floor existed "index.html only", and the M23
implementation PR's own full recurring-timer inventory made the same claim -- both wrong. Confirmed directly
(grep, not assumed): armor.html, vendors.html, today.html, character.html, vault.html, shaders.html and
tower.html ALL had the identical `window.addEventListener('focus', () => { if (autoRefreshOk(15e3))
scan({silent:true}); })` pattern (armor.html had a second copy on its own `visibilitychange` listener too),
unfixed, while index.html's own copy had already been raised to autoRefreshOk(60e3) and measured
(tests/perf_05m.py's m23_focus_scans_index). This test is the same negative/positive control pair
e2e_scan_backoff_sevenpages.py already uses for index.html (a focus event 16s after the last scan must NOT
rescan under the new 60s floor; a focus event 65s after the last scan DOES rescan), run once per page here, to
prove the fix (autoRefreshOk(15e3) -> autoRefreshOk(60e3) on each page's own focus listener, and armor.html's own
extra visibilitychange listener) actually took on every one of the seven pages, not merely on index.html.

Deliberately narrow: this is the floor check only, not a full re-run of (b) the failCount/nextTry backoff
machinery (already covered end to end for index.html by e2e_scan_backoff_sevenpages.py, and known to be the
exact same four-piece pattern copied onto all seven -- see that file's own docstring). Fixtures only: a trivial
lite manifest, an empty profile, membership, vendors and (today.html only) Milestones all answered from mocked
in-memory bodies. No live Bungie traffic."""
import json, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import on_host, same_origin
from playwright.async_api import async_playwright
import asyncio

errors = []
def check(cond, what):
    print(('ok   ' if cond else 'FAIL ') + what)
    if not cond: errors.append(what)

LITE = {"1": {"displayProperties": {"name": "Filler Item", "icon": "/a.png"}, "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": 3448274439}, "classType": 0}}
ME = {"bungieNetUser": {"membershipId": "9001"}, "destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42"}
PROF = {"profileInventory": {"data": {"items": []}}, "characters": {"data": {"Ac": {"characterId": "Ac", "classType": 0, "light": 550, "dateLastPlayed": "2026-12-18T00:00:00Z", "emblemPath": "", "emblemBackgroundPath": "", "raceType": 0}}},
        "characterInventories": {"data": {"Ac": {"items": []}}}, "characterEquipment": {"data": {"Ac": {"items": []}}},
        "itemComponents": {"instances": {"data": {}}, "stats": {"data": {}}, "sockets": {"data": {}}, "reusablePlugs": {"data": {}}},
        "profileCurrencies": {"data": {"items": []}}, "characterProgressions": {"data": {}}, "responseMintedTimestamp": "2026-12-18T00:00:00Z"}
ok = lambda r: {"ErrorCode": 1, "Response": r}

PAGES = ['armor.html', 'vendors.html', 'today.html', 'character.html', 'vault.html', 'shaders.html', 'tower.html']

async def check_page(page_file):
    srv, BASE = localserver.start()
    URL = BASE + page_file
    profile_hits = {'n': 0}

    async def route(rt):
        u = rt.request.url
        if u.endswith('config.js'):
            return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
        if on_host(u, 'raw.githubusercontent.com'):
            return await rt.fulfill(body=b'', headers={"content-type": "text/plain"})
        if '/Destiny2/Milestones/' in u:
            return await rt.fulfill(body=json.dumps(ok({})), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        if '/Manifest/DestinyInventoryItemDefinition/' in u:
            return await rt.fulfill(body=json.dumps(ok({})), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        if 'Destiny2/Manifest' in u and 'Definition/' not in u:
            body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
        elif 'lite.json' in u:
            body = LITE
        elif 'GetMembershipsForCurrentUser' in u:
            body = ok(ME)
        elif 'GetVendors' in u or '/Vendors/' in u:
            body = ok({"vendors": {"data": {}}, "sales": {"data": {}}})
        elif '/Profile/' in u and '/Item/' not in u:
            profile_hits['n'] += 1
            body = ok(PROF)
        elif u.endswith('.png'):
            return await rt.fulfill(body=b'')
        elif same_origin(u, BASE):
            return await rt.continue_()
        else:
            return await rt.abort()
        return await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(service_workers='block')
        pg = await ctx.new_page()
        perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
        await ctx.route('**/*', route)
        await pg.goto(URL)
        await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'9001'}))")
        await pg.reload()
        await pg.wait_for_function("state.lastScan > 0", timeout=20000)
        check(not perr, '%s: no page errors during initial load %s' % (page_file, perr[:3]))

        # negative control: a focus event 16s after the last scan must NOT trigger a rescan under the 60s floor
        p0 = profile_hits['n']
        await pg.evaluate("() => { state.lastScan = Date.now() - 16000; window.dispatchEvent(new Event('focus')); }")
        await pg.wait_for_timeout(500)
        check(profile_hits['n'] == p0, '%s: a focus event 16s after the last scan does not trigger a rescan under the 60s floor (%d -> %d)' % (page_file, p0, profile_hits['n']))

        # armor.html only: its own extra visibilitychange listener had the identical 15e3 gap
        if page_file == 'armor.html':
            p0 = profile_hits['n']
            await pg.evaluate("() => { state.lastScan = Date.now() - 16000; document.dispatchEvent(new Event('visibilitychange')); }")
            await pg.wait_for_timeout(500)
            check(profile_hits['n'] == p0, '%s: a visibilitychange event 16s after the last scan does not trigger a rescan either (%d -> %d)' % (page_file, p0, profile_hits['n']))

        # positive control: a focus event 65s after the last scan DOES trigger exactly one rescan
        p0 = profile_hits['n']
        await pg.evaluate("() => { state.lastScan = Date.now() - 65000; window.dispatchEvent(new Event('focus')); }")
        await pg.wait_for_timeout(700)
        check(profile_hits['n'] == p0 + 1, '%s: a focus event 65s after the last scan under the 60s floor does trigger exactly one rescan (%d -> %d)' % (page_file, p0, profile_hits['n']))

        check(not perr, '%s: no page errors overall %s' % (page_file, perr[:3]))
        await b.close()
    srv.shutdown()

async def main():
    for page_file in PAGES:
        await check_page(page_file)

asyncio.run(main())
print('\n'.join(errors) if errors else 'errors []')
sys.exit(1 if errors else 0)
