# Navigation and account resolution (resume brief, PR 1):
# Home vs Settings are separate views, signed-out Home is a landing page, Weapon Lookup works without sign-in and its
# detail is a theoretical builder, My Weapons loads the signed-in account automatically (read only, no handle field),
# an account picker appears only when the Destiny account is ambiguous, cross save wins, a different Bungie account
# clears the last account's cached results, and old links plus back/forward still work. Bungie is mocked.
import re, json, asyncio
from playwright.async_api import async_playwright
import os
import sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import is_local
H = 437854391
defs = {str(H): {"displayProperties": {"name": "Action Item", "icon": "/x.png"}, "itemTypeDisplayName": "Trace Rifle", "itemType": 3, "inventory": {"tierType": 5}},
        "555": {"displayProperties": {"name": "Junk Gun", "icon": "/x.png"}, "itemTypeDisplayName": "Hand Cannon", "itemType": 3, "inventory": {"tierType": 5}}}
for h, n, t in [(1840239774, "Fluted Barrel", "Barrel"), (732557052, "Tactical Battery", "Battery"), (1955165503, "Rimestealer", "Trait"), (2922950962, "Enhanced Headstone", "Enhanced Trait"), (1, "Outlaw", "Trait")]:
    defs[str(h)] = {"displayProperties": {"name": n}, "itemTypeDisplayName": t, "itemType": 19}
wl = open('/home/claude/probe/voltron.txt').read()
prof = {"profileInventory": {"data": {"items": [{"itemHash": H, "itemInstanceId": "a", "bucketHash": 138197802}, {"itemHash": 555, "itemInstanceId": "b", "bucketHash": 138197802}]}},
        "characters": {"data": {"c1": {"characterId": "c1", "classType": 1, "raceType": 2, "light": 551, "dateLastPlayed": "2026-11-27T00:00:00Z", "emblemPath": "/e.png"}}},
        "characterInventories": {"data": {"c1": {"items": [{"itemHash": H, "itemInstanceId": "c", "bucketHash": 215593132}]}}},
        "characterEquipment": {"data": {"c1": {"items": []}}},
        "itemComponents": {"instances": {"data": {}}, "sockets": {"data": {"a": {"sockets": [{"plugHash": 1840239774, "isVisible": True}, {"plugHash": 1955165503, "isVisible": True}]}}}, "reusablePlugs": {"data": {}}}}
def ok(r): return {"ErrorCode": 1, "Response": r}
BNET = {"membershipId": "4611", "uniqueName": "Vee#0042", "cachedBungieGlobalDisplayName": "Vee", "cachedBungieGlobalDisplayNameCode": 42}
MEMBERS = {
    'two': {"destinyMemberships": [{"membershipType": 2, "membershipId": "1001", "crossSaveOverride": 0, "displayName": "Vee"}, {"membershipType": 3, "membershipId": "2002", "crossSaveOverride": 0, "displayName": "Vee"}], "bungieNetUser": BNET},
    'other': {"destinyMemberships": [{"membershipType": 3, "membershipId": "3003", "crossSaveOverride": 0}], "bungieNetUser": {"membershipId": "7777", "uniqueName": "Pal#0001"}},
    'cross': {"destinyMemberships": [{"membershipType": 2, "membershipId": "1001", "crossSaveOverride": 3}, {"membershipType": 3, "membershipId": "2002", "crossSaveOverride": 3}], "primaryMembershipId": "1001", "bungieNetUser": BNET},
}
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
URL = 'file:///home/claude/godroll-checker/index.html'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        ctl = {'members': 'two'}; calls = []
        async def route(rt):
            u = rt.request.url
            if 'GetMembershipsForCurrentUser' in u: body = ok(MEMBERS[ctl['members']])
            elif 'Manifest/DestinyInventoryBucketDefinition' in u: body = ok({"itemCount": 700})
            elif '/Manifest/DestinyInventoryItemDefinition/%d' % H in u: body = ok({"hash": H, "displayProperties": {"name": "Action Item", "icon": "/x.png"}, "itemTypeDisplayName": "Trace Rifle", "itemType": 3, "inventory": {"tierType": 5}, "sockets": {"socketEntries": [], "socketCategories": []}, "stats": {"stats": {}}})
            elif '/Manifest/Destiny' in u and 'Definition/' in u: body = ok({"displayProperties": {"name": ""}})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
            elif 'lite.json' in u: body = defs
            elif '/Profile/' in u and ctl.get('fail_profile'): return await rt.fulfill(status=503, body=json.dumps({"ErrorCode": 5, "Message": "System disabled"}), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
            elif '/Profile/' in u: calls.append(('profile', u.split('/Destiny2/')[1].split('/?')[0])); body = ok(prof)
            elif '/Actions/' in u: calls.append(('action', u)); body = ok(0)
            elif 'voltron' in u: return await rt.fulfill(body=wl, headers={"access-control-allow-origin": "*"})
            elif 'githubusercontent' in u and '/intel' not in u and 'intel-data' not in u: return await rt.fulfill(body='', headers={"access-control-allow-origin": "*"})   # other god roll lists: empty
            elif u.endswith('.png') or not is_local(u): return await rt.fulfill(status=404, body='')
            else: return await rt.continue_()
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        ctx = await b.new_context(viewport={'width': 1400, 'height': 1000})
        pg = await ctx.new_page(); await pg.route('**/*', route)
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        vis = lambda sel: pg.evaluate("s => { const e = document.querySelector(s); return !!(e && e.offsetParent !== null); }", sel)

        # signed out, no hash: landing page, not configuration
        await pg.goto(URL); await pg.evaluate("localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1')"); await pg.goto(URL); await pg.wait_for_timeout(300)
        check(await vis('#homeLanding') and not await vis('#settings') and not await vis('#apiKey'), 'signed-out Home is a landing page, Settings not shown')
        check(await vis('#homeSignin') and not await vis('#homeStats'), 'landing has a Sign in button and no account stats')
        check(not await vis('.subtabs'), 'top sub tabs are gone')
        await pg.screenshot(path='/home/claude/tests/nav_landing.png', full_page=True)

        # Settings is its own view with the three groups; back returns to Home
        await pg.click('#btnSettings') if await vis('#btnSettings') else await pg.evaluate("location.hash = '#settings'")
        await pg.wait_for_timeout(200)
        check(await vis('#settings') and not await vis('#view-home'), 'Settings opens as its own view, Home hidden')
        check(all([await vis('#setGeneral'), await vis('#setIntel')]) and not await vis('#setAdmin') and not await vis('#setAdminLink'), '05J: Settings shows General and Roll Intelligence; developer diagnostics are not offered to players')
        # 05J: no developer mode, no diagnostics group, no bypass address
        check(await pg.evaluate("['adminMode', 'adminCards', 'opsBox', 'setAdmin', 'setAdminLink'].every(id => !document.getElementById(id))"), 'Settings has no developer diagnostics, no switch for them and no link')
        await pg.screenshot(path='/home/claude/tests/nav_settings.png', full_page=True)
        await pg.evaluate("location.replace('#settings-admin')"); await pg.wait_for_timeout(250)
        check(not await vis('#setAdmin') and not re.search(r'Diagnostics|diagnostic', await pg.inner_text('#settings')), '#settings-admin opens nothing')
        await pg.evaluate("location.replace('#settings')"); await pg.wait_for_timeout(150)
        await pg.go_back(); await pg.wait_for_timeout(200)
        check(await vis('#view-home') and not await vis('#settings'), 'Back returns to Home')

        # Weapon Lookup without sign-in
        await pg.evaluate("location.hash = '#lookup'"); await pg.wait_for_selector('#lookupHome:not(.hidden)', timeout=60000)
        check(await vis('#view-lookup') and not await vis('#view-scan'), 'Weapon Lookup is its own view')
        await pg.fill('#lookupText', 'action'); await pg.wait_for_selector('.lookup-item', timeout=60000)
        await pg.click('.lookup-item'); await pg.wait_for_selector('#dbody .dname', timeout=20000)
        check(pg.url.endswith('#lookup=%d' % H), 'opening a weapon gives it a direct link')
        dt = await pg.inner_text('#dbody')
        check('Theoretical preview' in dt and await pg.query_selector('#dApply') is None, 'detail is a theoretical builder with no Apply button')
        check(json.loads(await pg.evaluate("localStorage.getItem('lookupRecent')"))[0] == H, 'recently viewed saved on this browser')
        check(not [c for c in calls if c[0] == 'action'], 'no item actions while browsing Lookup')
        # direct link in a fresh tab
        pg2 = await ctx.new_page(); await pg2.route('**/*', route)
        await pg2.goto(URL + '#lookup=%d' % H); await pg2.wait_for_selector('#dbody .dname', timeout=20000)
        check('Action Item' in await pg2.inner_text('#dbody .dname'), 'a #lookup=<hash> link opens that weapon')
        await pg2.close()
        await pg.keyboard.press('Escape'); await pg.evaluate("location.hash = '#lookup'"); await pg.fill('#lookupText', ''); await pg.dispatch_event('#lookupText', 'input'); await pg.wait_for_timeout(500)
        check('Recently viewed' in await pg.inner_text('#lookupHome'), 'landing lists recently viewed weapons')
        await pg.screenshot(path='/home/claude/tests/nav_lookup.png', full_page=True)

        # My Weapons signed out: sign-in card plus read-only name lookup
        await pg.evaluate("location.hash = '#weapons'"); await pg.wait_for_timeout(200)
        check(await vis('#wGate') and await vis('#bungieName') and 'read only' in (await pg.inner_text('#btnScan')).lower(), 'signed out: sign-in card, name lookup marked read only')

        # signed in, two Destiny accounts, no cross save, no primary: picker
        await pg.evaluate("localStorage.setItem('acctOwner','9999'); localStorage.setItem('verdicts:weapons', JSON.stringify({at:1,m:{x:['god']}})); localStorage.setItem('auth', JSON.stringify({token:'T', exp: Date.now()+3600e3}))")
        calls.clear()
        await pg.goto(URL + '#weapons'); await pg.reload()
        try: await pg.wait_for_selector('#acctPicker', timeout=20000)
        except Exception: print('STATUS', await pg.evaluate("document.getElementById('status').textContent"), errs, calls); raise
        check(len(await pg.query_selector_all('.acctpick-opt')) == 2, 'ambiguous accounts: picker lists both')
        await pg.click('.acctpick-opt[data-acct="1"]'); await pg.wait_for_selector('.card', timeout=30000)
        check(await pg.evaluate("localStorage.getItem('acctPick')") == '2002', 'the pick is remembered')
        check(('profile', '3/Profile/2002') in calls, 'loads the picked account (ids as strings)')
        check(not [c for c in calls if c[0] == 'action'], 'loading is read only: no item actions')
        check(not await vis('#bungieName') and await vis('#acctChip') and 'Vee' in await pg.inner_text('#acctChip'), 'no handle field when signed in, account chip shows the Bungie name')
        check(await pg.inner_text('#btnScan') == 'Rescan inventory', 'Scan button is a rescan')
        await pg.screenshot(path='/home/claude/tests/nav_weapons.png', full_page=True)
        check(await pg.evaluate("localStorage.getItem('acctOwner')") == '4611:2002', 'owner is the Bungie account plus the Destiny membership in use')
        stash = await pg.evaluate("cacheGet('acctStash:9999').then(x => x && x.keep && x.keep['verdicts:weapons'])")
        check(stash and '"x"' in stash, 'the previous account\'s verdicts were put away in IndexedDB, not deleted')
        vw = json.loads(await pg.evaluate("localStorage.getItem('verdicts:weapons') || 'null'") or 'null')
        check(not vw or 'x' not in vw.get('m', {}), 'a different Bungie account cleared the last account\'s verdicts')

        # Home signed in: Command Center with name and characters, from saved data
        await pg.evaluate("location.hash = '#home'"); await pg.wait_for_timeout(300)
        check(await vis('#homeSigned') and not await vis('#homeLanding'), 'signed-in Home is the command center')
        check('Vee' in await pg.inner_text('#homeGreet') and 'Hunter' in await pg.inner_text('#homeChars'), 'welcome uses the Bungie name, characters listed')
        check('1/21' in await pg.inner_text('#homeAttn'), 'postmaster count from the last read')
        await pg.screenshot(path='/home/claude/tests/nav_home.png', full_page=True)

        # back and forward through views
        await pg.evaluate("location.hash = '#weapons'"); await pg.wait_for_timeout(100); await pg.evaluate("location.hash = '#lookup'"); await pg.wait_for_timeout(100)
        await pg.go_back(); await pg.wait_for_timeout(200); check(await vis('#view-scan'), 'Back from Lookup returns to My Weapons')
        await pg.go_forward(); await pg.wait_for_timeout(200); check(await vis('#view-lookup'), 'Forward returns to Lookup')
        # old Settings toggle button opens the Settings view
        await pg.evaluate("document.getElementById('btnSettings').click()"); await pg.wait_for_timeout(200)
        check(await vis('#settings') and 'Vee' in await pg.inner_text('#setAcct'), 'Settings General shows the signed-in account')

        # cross save: no picker even with a stale pick
        ctl['members'] = 'cross'; calls.clear()
        await pg.evaluate("sessionStorage.removeItem('acctMe'); localStorage.setItem('acctPick','1001')")
        await pg.goto(URL + '#weapons'); await pg.reload(); await pg.wait_for_selector('.card', timeout=30000)
        check(await pg.query_selector('#acctPicker') is None and ('profile', '3/Profile/2002') in calls, 'cross save override wins, no picker')

        # a friend signs in on the same browser: they see none of Vee's results; when Vee comes back his are restored
        before = await pg.evaluate("localStorage.getItem('verdicts:weapons')")
        ctl['members'] = 'other'; await pg.evaluate("sessionStorage.removeItem('acctMe')")
        ctl['fail_profile'] = True
        await pg.goto(URL + '#home'); await pg.reload(); await pg.wait_for_timeout(2500)
        check(await pg.evaluate("localStorage.getItem('acctOwner')") == '7777:3003' and not await pg.evaluate("localStorage.getItem('verdicts:weapons')") and not await pg.evaluate("localStorage.getItem('homeChars')"),
              'another account: the previous account\'s verdicts and characters are not in this session')
        hs = await pg.inner_text('#homeStats'); ha = await pg.inner_text('#homeAttn'); hc = await pg.inner_text('#homeChars')
        await pg.screenshot(path='/home/claude/tests/nav_home_first.png', full_page=True)
        check('Unavailable' in hs and 'Hunter' not in hc and '\n0\n' not in '\n' + hs + '\n' and 'Not read yet' not in hs, 'first sign-in with Bungie failing: Weapons says Unavailable, no zeros, no old characters')
        check('not read yet' in ha and 'Recent god rolls' not in ha, 'Account status says "not read yet", never zero, for data this account never had')
        # 05L: Home names today's lost sector without visiting Today, and says when it is a projection
        cl = await pg.inner_text('#homeClocks')
        check('(projected)' in cl and 'open Today' not in cl and 'Account status' in await pg.inner_text('#homeAttnBox'), '05L: Home lost sector projected by name, status block renamed %r' % cl.replace(chr(10), ' '))
        ctl['fail_profile'] = False
        ctl['members'] = 'cross'; await pg.evaluate("sessionStorage.removeItem('acctMe')")
        await pg.goto(URL + '#weapons'); await pg.reload(); await pg.wait_for_selector('.card', timeout=30000)
        check(await pg.evaluate("localStorage.getItem('acctOwner')") == '4611:2002' and bool(await pg.evaluate("localStorage.getItem('homeChars')")), 'Vee signs back in: owner restored, his data back')
        st7 = await pg.evaluate("cacheGet('acctStash:7777:3003').then(x => !!x)")
        check(st7, 'the friend\'s session was put away too')
        # sign out resets the page
        await pg.evaluate("document.getElementById('btnAuth').click()"); await pg.wait_for_timeout(200)
        check(await pg.evaluate("!sessionStorage.getItem('acctMe') && !document.querySelector('#grid .card')"), 'sign out clears the cached memberships and the weapons on screen')
        check(await vis('#wGate'), 'signed out again: sign-in card back')
        check(not errs, 'no page errors ' + str(errs[:2]))
        await b.close()
    print('errors', errors)
asyncio.run(main())
