# 05M Phase 1 acceptance correction: a write confirmed in one open tab previously never told another open tab
# (same account, same page or a different one) to refresh -- each tab only picked it up on its own next
# manual refresh, focus event, or the 60s auto-refresh floor. core.js's markInventoryChanged() now writes a
# small localStorage marker after a confirmed transfer/lock/postmaster-pull; every page's own existing
# autoRefreshOk()-gated storage listener (the same floor and conditions as its focus/visibilitychange path --
# no new timer, no new rate limit) reacts to it with a silent scan.
#
# Must use a real http origin (two Playwright pages in the SAME browser context): file:// pages don't reliably
# deliver storage events between tabs in headless Chromium (see tests/localserver.py's own docstring); two
# separate browser CONTEXTS don't share localStorage at all, so this specifically needs ctx.new_page() twice.
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver   # a real http origin: tabs share storage events like the hosted site
from playwright.async_api import async_playwright
import _paths
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:300]))
    if not c: errs.append(m)

S = {'locked': False}
def prof():
    return {"profileInventory": {"data": {"items": [dict({"itemHash": 1, "itemInstanceId": "V1", "bucketHash": 138197802}, **({"state": 1} if S['locked'] else {}))]}},
      "characters": {"data": {"c1": {"characterId": "c1", "classType": 0, "light": 2000, "dateLastPlayed": "2026-11-26T00:00:00Z"}}},
      "characterInventories": {"data": {"c1": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": []}}},
      "itemComponents": {"instances": {"data": {"V1": {"primaryStat": {"value": 550}}}}}}
LITE = {"1": {"displayProperties": {"name": "Fatebringer", "icon": "/i1.png"}, "itemTypeDisplayName": "Hand Cannon", "itemType": 3, "inventory": {"tierType": 5, "bucketTypeHash": 1498876634}, "classType": 3}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
profile_reads = []

async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        async def route(rt):
            u = rt.request.url
            if 'Destiny2/Manifest' in u and u.rstrip('/').endswith('Manifest'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
            elif 'lite.json' in u: body = LITE
            # a lock reads the item's definition first (allowActions); Bungie serves one for every item
            elif '/Manifest/DestinyInventoryItemDefinition/' in u: body = ok(dict(LITE['1'], hash=1))
            elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "1", "crossSaveOverride": 0}], "bungieNetUser": {"displayName": "T"}})
            elif '/Actions/Items/SetLockState/' in u:
                S['locked'] = json.loads(rt.request.post_data or '{}').get('state', True); body = ok(0)
            elif '/Profile/' in u and '/Item/' not in u: profile_reads.append(1); body = ok(prof())
            else: return await local_only(rt)
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        ctx = await b.new_context(viewport={'width': 1280, 'height': 900}); await ctx.add_init_script(_paths.PLAYER_ON)
        await ctx.route('**/*', route)
        await ctx.add_init_script("localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'t', exp: Date.now()+3600e3, bnetId:'1'}));")
        A = BASE + 'vault.html'

        pageA = await ctx.new_page(); await pageA.goto(A)
        try:
            await pageA.wait_for_selector('.vit:has([data-id="V1"])', timeout=15000)
        except Exception:
            print('STATUS:', (await pageA.inner_text('#status') if await pageA.query_selector('#status') else '(none)').encode('ascii', 'replace'))
            raise
        pageB = await ctx.new_page(); await pageB.goto(A); await pageB.wait_for_selector('.vit:has([data-id="V1"])', timeout=15000)
        for pg in (pageA, pageB): pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))

        locked_of = lambda pg: pg.evaluate("document.querySelector('[data-id=\"V1\"]').closest('.vit').querySelector('.lockicon')?.classList.contains('locked') === true")
        check(not await locked_of(pageA) and not await locked_of(pageB), 'both tabs start seeing V1 as unlocked')
        reads_before = len(profile_reads)

        await pageA.click('[data-act="lock"][data-id="V1"]')
        await pageA.wait_for_function("document.querySelector('[data-id=\"V1\"]').closest('.vit').querySelector('.lockicon')?.classList.contains('locked') === true", timeout=10000)
        check(await locked_of(pageA), 'the tab that clicked Lock shows it locked immediately (its own local update)')

        try:
            await pageB.wait_for_function("document.querySelector('[data-id=\"V1\"]').closest('.vit').querySelector('.lockicon')?.classList.contains('locked') === true", timeout=10000)
        except Exception: pass
        check(await locked_of(pageB), 'the OTHER open tab picks it up too, without any manual reload or action in it')

        marker = await pageB.evaluate("JSON.parse(localStorage.getItem('invChanged') || 'null')")
        check(marker and marker['owner'] == '1:1', 'the cross-tab marker carries the signed-in owner, not just a bare timestamp', marker)

        # the other tab now draws the lock at once from the pending change, before its own refresh (400 ms after the
        # marker): wait for that read, then count
        for _ in range(50):
            if len(profile_reads) > reads_before: break
            await pageB.wait_for_timeout(100)
        await pageB.wait_for_timeout(600)
        reads_after = len(profile_reads)
        check(1 <= reads_after - reads_before <= 3, 'the other tab did one bounded refresh, not a flood of repeated scans (%d profile reads for one write)' % (reads_after - reads_before), reads_after - reads_before)

        # negative control: a marker for a DIFFERENT account must never trigger a refresh here
        reads_before2 = len(profile_reads)
        await pageB.evaluate("localStorage.setItem('invChanged', JSON.stringify({owner: 'someone-else', at: Date.now()}))")
        await pageB.wait_for_timeout(1200)
        check(len(profile_reads) == reads_before2, 'a marker for a different account triggers no refresh here (scoped to the signed-in owner)', len(profile_reads) - reads_before2)

        await ctx.close(); await b.close()
    srv.shutdown()

asyncio.run(main())
print('errors', errs)
