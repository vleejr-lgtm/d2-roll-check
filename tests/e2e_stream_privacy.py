"""Activity stream privacy (Task 02A). Signed out, no personal history is shown or kept readable in localStorage: it is
put away per account (IndexedDB acctStash:<owner>) and comes back only when that same account signs in. Covers two
fixture accounts, sign out and sign back in, another account signing in, sign out in another tab, a token whose
Bungie id doesn't match the saved owner, late answers after a sign out, and signed-out reads never recording drops."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver   # a real http origin: tabs share storage events like the hosted site
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only
W, G, S = 101, 104, 105
HELM = 3448274439
lite = {"1": {"displayProperties": {"name": "Alpha Helm", "icon": "/a.png"}, "itemTypeDisplayName": "Helmet", "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": HELM}, "classType": 0},
        "2": {"displayProperties": {"name": "Bravo Helm", "icon": "/a.png"}, "itemTypeDisplayName": "Helmet", "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": HELM}, "classType": 0},
        "3": {"displayProperties": {"name": "Alpha Fresh Drop", "icon": "/a.png"}, "itemTypeDisplayName": "Helmet", "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": HELM}, "classType": 0},
        "900": {"displayProperties": {"name": "Gunner"}, "itemTypeDisplayName": "Archetype", "itemType": 19}}
def prof(prefix, hashes):
    items, inst, st, sk = [], {}, {}, {}
    for n, h in enumerate(hashes):
        iid = prefix + str(n + 1)
        items.append({"itemHash": h, "itemInstanceId": iid, "bucketHash": 138197802, "state": 0})
        inst[iid] = {"primaryStat": {"value": 550}, "gearTier": 4}
        st[iid] = {"stats": {str(W): {"statHash": W, "value": 30}, str(G): {"statHash": G, "value": 25}, str(S): {"statHash": S, "value": 20}}}
        sk[iid] = {"sockets": [{"plugHash": 900}]}
    return {"profileInventory": {"data": {"items": items}}, "characters": {"data": {prefix + "c": {"characterId": prefix + "c", "classType": 0, "light": 550, "dateLastPlayed": "2026-11-25T00:00:00Z"}}},
            "characterInventories": {"data": {prefix + "c": {"items": []}}}, "characterEquipment": {"data": {prefix + "c": {"items": []}}},
            "itemComponents": {"instances": {"data": inst}, "stats": {"data": st}, "sockets": {"data": sk}}}
ME = {'TA': {'bungieNetUser': {'membershipId': '9001', 'cachedBungieGlobalDisplayName': 'Alpha', 'cachedBungieGlobalDisplayNameCode': 1}, 'destinyMemberships': [{'membershipType': 3, 'membershipId': '42'}], 'primaryMembershipId': '42'},
      'TB': {'bungieNetUser': {'membershipId': '9002', 'cachedBungieGlobalDisplayName': 'Bravo', 'cachedBungieGlobalDisplayNameCode': 2}, 'destinyMemberships': [{'membershipType': 2, 'membershipId': '77'}], 'primaryMembershipId': '77'}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
AUTH = lambda tok, bnet: "localStorage.setItem('auth', JSON.stringify({token:'%s', exp:Date.now()+3600e3, bnetId:'%s'}))" % (tok, bnet)
async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        errs = []; ctl = {'a_items': [1], 'hold': None, 'evs': []}
        def check(cond, what):
            print(('ok   ' if cond else 'FAIL ') + what)
            if not cond: errs.append(what)
        async def route(rt):
            u = rt.request.url; tok = (rt.request.headers.get('authorization', '') or '').replace('Bearer ', '')
            if '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": {W: "Weapons", G: "Grenade", S: "Super"}.get(int(u.rstrip('/').split('/')[-1]), '')}})
            elif '/Manifest/' in u and 'Definition/' in u: body = ok({})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
            elif 'lite.json' in u: body = lite
            elif 'GetMembershipsForCurrentUser' in u:
                if ctl['hold'] == 'me':
                    ev = asyncio.Event(); ctl['evs'].append(ev); await ev.wait()
                body = ok(ME.get(tok, ME['TA']))
            elif 'SearchDestinyPlayerByBungieName' in u: body = ok([{"membershipType": 3, "membershipId": "42", "crossSaveOverride": 0}])
            elif '/Profile/' in u and '/Item/' not in u:
                mid = u.split('/Profile/')[1].split('/')[0]
                if ctl['hold'] == mid:
                    ev = asyncio.Event(); ctl['evs'].append(ev); await ev.wait()
                body = ok(prof('A', ctl['a_items']) if mid == '42' else prof('B', [2]))
            elif u.endswith('.png'): return await rt.fulfill(body=b'')
            else: return await local_only(rt)
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        def release(): ctl['hold'] = None; [e.set() for e in ctl['evs']]; ctl['evs'] = []
        ctx = await b.new_context(viewport={'width': 1400, 'height': 1000}); await ctx.route('**/*', route)
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
        A = BASE + 'armor.html'
        stream_txt = lambda q: q.evaluate("document.getElementById('streamList').textContent")
        async def open_stream(q):
            if await q.evaluate("document.getElementById('stream').classList.contains('hidden')"): await q.click('#btnStream')
            await q.wait_for_timeout(150)
        await pg.goto(A); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); " + AUTH('TA', '9001'))
        # ---- account A builds history: baseline read, then a new drop ----
        await pg.goto(A); await pg.wait_for_selector('.card', timeout=15000); await pg.wait_for_timeout(300)
        ctl['a_items'] = [1, 3]; await pg.evaluate("scan({force:true}); 1"); await pg.wait_for_timeout(1500)
        await open_stream(pg)
        check('Alpha Fresh Drop' in await stream_txt(pg), 'account A sees its new drop in the Activity stream')
        check(await pg.evaluate("localStorage.getItem('acctOwner')") == '9001:42', 'history is owned by 9001:42')
        # ---- second tab, then sign out in the first: both hide at once ----
        other = await ctx.new_page(); await other.goto(A); await other.wait_for_selector('.card', timeout=15000); await open_stream(other)
        check('Alpha Fresh Drop' in await stream_txt(other), 'second tab shows A\'s history while signed in')
        await pg.evaluate("document.getElementById('btnAuth').click()"); await pg.wait_for_timeout(200)
        t1 = await stream_txt(pg)
        check('Alpha' not in t1 and 'Sign in to see your activity' in t1, 'signed out: this tab hides the history at once')
        check(await pg.evaluate("document.getElementById('streamCount').classList.contains('hidden')"), 'signed out: no unseen count badge')
        await other.wait_for_timeout(600)
        t2 = await stream_txt(other)
        check('Alpha' not in t2 and 'Sign in to see your activity' in t2, 'other tab hides the history on the cross-tab sign out')
        check(await other.locator('.card').count() == 0, 'other tab drops its armor cards on the cross-tab sign out')
        await pg.wait_for_timeout(800)
        left = await pg.evaluate("['stream','known:all','verdicts:armor','armorSummary','acctOwner'].filter(k => localStorage.getItem(k) != null)")
        check(left == [], 'signed out: no personal history left in localStorage %s' % left)
        stash = await pg.evaluate("cacheGet('acctStash:9001:42').then(x => x && x.keep && x.keep.stream || '')")
        check('Alpha Fresh Drop' in stash, 'A\'s history is kept in its own account stash')
        # ---- signed-out reads never record drops ----
        await pg.evaluate("window.trackDrops(%s)" % json.dumps(prof('Z', [1, 2, 3])))
        check(await pg.evaluate("localStorage.getItem('stream') == null && localStorage.getItem('known:all') == null"), 'a signed-out read records nothing')
        await other.close()
        # ---- account B signs in: sees only its own (new) history ----
        await pg.evaluate(AUTH('TB', '9002')); await pg.reload(); await pg.wait_for_selector('.card', timeout=15000); await pg.wait_for_timeout(400)
        await open_stream(pg); tb = await stream_txt(pg)
        check('Alpha' not in tb and 'Started tracking' in tb, 'account B never sees A\'s history')
        check(await pg.evaluate("localStorage.getItem('acctOwner')") == '9002:77', 'B is the owner now')
        # ---- token for A while B's history is still in place: hidden until the account is confirmed ----
        ctl['hold'] = 'me'
        await pg.evaluate("sessionStorage.removeItem('acctMe'); " + AUTH('TA', '9001')); await pg.reload(); await pg.wait_for_timeout(600)
        await open_stream(pg); th = await stream_txt(pg)
        check('Bravo' not in th and 'Started tracking' not in th and 'Loading your account' in th, 'token and saved owner differ: history hidden until confirmed')
        release(); await pg.wait_for_selector('.card', timeout=15000); await pg.wait_for_timeout(600)
        ta = await stream_txt(pg)
        check('Alpha Fresh Drop' in ta, 'A signs in again: A\'s own history comes back')
        check(await pg.evaluate("cacheGet('acctStash:9002:77').then(x => !!(x && x.keep && x.keep.stream))"), 'B\'s history put away, not deleted')
        # ---- late answer: a read for A still running when A signs out records nothing ----
        ctl['hold'] = '42'; ctl['a_items'] = [1, 3, 2]
        await pg.evaluate("scan({force:true}); 1"); await pg.wait_for_timeout(400)
        await pg.evaluate("document.getElementById('btnAuth').click()"); await pg.wait_for_timeout(300)
        release(); await pg.wait_for_timeout(1500)
        check(await pg.locator('.card').count() == 0 and 'Bravo Helm' not in await stream_txt(pg), 'late answer after sign out: nothing drawn or shown')
        stash = await pg.evaluate("cacheGet('acctStash:9001:42').then(x => x && x.keep && x.keep.stream || '')")
        check('Bravo Helm' not in stash and 'Alpha Fresh Drop' in stash, 'late answer after sign out: not recorded in A\'s history')
        check(await pg.evaluate("localStorage.getItem('stream') == null"), 'late answer after sign out: nothing written to localStorage')
        print('errors', errs)
        await b.close(); srv.shutdown()
asyncio.run(main())
