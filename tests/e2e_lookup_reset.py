"""Task 05F: Weapon Lookup "Reset to default" is shown for every preview, exotic and legendary alike (production: the
exotic New Land Beyond had none, the legendary Action Item had one). Reproduces both cases with fixtures: a legendary
with a masterwork socket and recommended rolls, and an exotic with a fixed intrinsic, one selectable perk column and no
masterwork selector. Reset restores the default perk, mod and masterwork preview, the recommended roll selection and the
stats and PvE / PvP evaluation; fixed plugs stay; it is idempotent, never leaks between weapons, never touches a saved
god roll or tags, and sends nothing to Bungie. Signed out and signed in, desktop and phone width. Fixtures only."""
import json, asyncio, os
_here = os.path.dirname(os.path.abspath(__file__))
_src = open(os.path.join(_here, 'e2e_perk_pages.py'), encoding='utf-8').read().split('\nasync def main():')[0]
exec(compile(_src, 'e2e_perk_pages.py (fixture part)', 'exec'), globals())
from playwright.async_api import async_playwright
import _paths

EX = 3001598777   # an exotic: fixed intrinsic, one selectable column (503), no masterwork socket
lite[str(EX)] = {"displayProperties": {"name": "Fixture Exotic", "icon": "/x.png"}, "itemTypeDisplayName": "Sniper Rifle", "itemType": 3, "inventory": {"tierType": 6, "bucketTypeHash": KIN}}
full[EX] = {"hash": EX, "displayProperties": {"name": "Fixture Exotic", "icon": "/x.png"}, "itemTypeDisplayName": "Sniper Rifle", "itemTypeAndTierDisplayName": "Exotic Sniper Rifle", "inventory": {"tierType": 6},
            "investmentStats": [], "stats": {"statGroupHash": 77, "stats": {}},
            "sockets": {"socketEntries": [{"singleInitialItemHash": 900}, {"randomizedPlugSetHash": 503}], "socketCategories": [{"socketCategoryHash": 3956125808, "socketIndexes": [0]}, {"socketCategoryHash": 4241085061, "socketIndexes": [1]}]}}
errs = []
def check(c, what):
    print(('ok   ' if c else 'FAIL ') + what)
    if not c: errs.append(what)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1400, 'height': 1000})
        acts = []
        async def route(rt):
            u = rt.request.url
            if '/Actions/' in u: acts.append(u); body = ok(0)
            elif '/Manifest/DestinyInventoryItemDefinition/' in u: body = ok(full.get(int(u.rstrip('/').split('/')[-1]), {"displayProperties": {}}))
            elif '/Manifest/DestinyPlugSetDefinition/' in u: body = ok({"reusablePlugItems": [{"plugItemHash": h, "currentlyCanRoll": True} for h in plugsets[int(u.rstrip('/').split('/')[-1])]]})
            elif '/Manifest/Destiny' in u and u.rstrip('/').split('/')[-1].isdigit(): body = ok({"displayProperties": {"name": ""}, "itemCount": 50, "scaledStats": []})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v3", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
            elif 'lite.json' in u: return await rt.fulfill(body=json.dumps(lite), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
            elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42", "bungieNetUser": {"membershipId": "99", "uniqueName": "Tester#0001"}})
            elif '/Item/' in u: body = ok(item(u.split('/Item/')[1].split('/')[0]))
            elif '/Profile/' in u: body = ok(profile())
            elif 'voltron' in u: return await rt.fulfill(body=WL, headers={"access-control-allow-origin": "*"})
            elif 'raw.githubusercontent' in u or '/intel/' in u: return await rt.fulfill(body="", headers={"access-control-allow-origin": "*"})
            elif u.endswith(('.png', '.jpg', '.webp')): return await rt.fulfill(body=b'')
            else: return await rt.continue_()
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e))); pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        base = _paths.file_uri('index.html')
        MY = {str(H): {"pve": [BAR, MAG, OUT, RAM]}}
        await pg.goto(base)
        await pg.evaluate("localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('apiKey','k'); localStorage.setItem('myRolls', %s); localStorage.setItem('tags', JSON.stringify({x: 'keep'}))" % json.dumps(json.dumps(MY)))
        state = lambda: pg.evaluate("({ p: JSON.stringify(D.preview), e: JSON.stringify(D.extra), r: D.roll ? D.roll.mode : null, stats: (document.querySelector('#dbody .dstats') || {}).innerText || '', split: (document.querySelector('#dbody .dsplit') || {}).innerText || '', sel: [...document.querySelectorAll('#dbody .perk-o.sel')].length, my: localStorage.getItem('myRolls'), tags: localStorage.getItem('tags') })")

        async def open_lookup(h):
            await pg.goto(base + '#lookup=%d' % h); await pg.reload(); await pg.wait_for_selector('#dbody .dname', timeout=60000); await pg.wait_for_selector('#dReset', timeout=20000); await pg.wait_for_timeout(400)

        for signed in (False, True):
            tag = 'signed in' if signed else 'signed out'
            if signed: await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'99'}))")
            # ---- the exotic (no masterwork selector): Reset shown, disabled until a change ----
            await open_lookup(EX)
            s0 = await state()
            check(await pg.is_visible('#dReset') and await pg.is_disabled('#dReset'), '%s exotic without masterwork: Reset to default shown, disabled at the defaults' % tag)
            check(await pg.locator('#dSave').count() == 1 and await pg.evaluate("(() => { const s = document.getElementById('dSave'), r = document.getElementById('dReset'); return s.parentElement === r.parentElement; })()"), '%s exotic: Reset sits next to Save as My god roll' % tag)
            col = pg.locator('#dbody .perk-o:not(.sel)')
            if await col.count():
                await col.first.click(); await pg.wait_for_timeout(200)
                check(not await pg.is_disabled('#dReset'), '%s exotic: a perk preview enables Reset' % tag)
                await pg.click('#dReset'); await pg.wait_for_timeout(200)
                s1 = await state()
                check(s1['p'] == '{}' and s1['stats'] == s0['stats'] and s1['sel'] == s0['sel'] and await pg.is_disabled('#dReset'), '%s exotic: Reset restores the default perks and stats' % tag)
                check('Rapid-Fire Frame' in await pg.inner_text('#dbody') or await pg.evaluate("D.base && Object.values(D.base).includes(900)"), '%s exotic: the fixed intrinsic is unchanged' % tag)
            else: check(False, '%s exotic: a selectable perk to preview' % tag)

            # ---- the legendary: recommended roll, masterwork, perks, then reset ----
            await open_lookup(H)
            s0 = await state()
            check(await pg.is_visible('#dReset') and await pg.is_disabled('#dReset'), '%s legendary: Reset shown at the defaults (disabled)' % tag)
            pve = pg.locator('#dbody .rollbtn[data-roll="pve"]:not([disabled])')
            if await pve.count(): await pve.click(); await pg.wait_for_timeout(200)
            if await pg.locator('#dbody [data-more]').count(): await pg.locator('#dbody [data-more]').first.click(); await pg.wait_for_timeout(300)
            check(await pg.locator('#dbody [data-more]').count() == 0, '%s legendary: no options are left unread after opening them' % tag)
            mw = pg.locator('#dbody [data-mw]')
            if await mw.count(): await mw.last.click(); await pg.wait_for_timeout(200)
            sc = await state()
            check(sc['r'] == 'pve' or sc['p'] != '{}', '%s legendary: a recommended PvE roll previewed %s' % (tag, sc['p']))
            check(not await pg.is_disabled('#dReset'), '%s legendary: Reset enabled after the preview' % tag)
            await pg.click('#dReset'); await pg.wait_for_timeout(250)
            s1 = await state()
            check(s1['p'] == '{}' and s1['e'] == '{}' and s1['r'] is None, '%s legendary: perk, mod and masterwork picks and the roll selection cleared' % tag)
            check(s1['stats'] == s0['stats'] and s1['split'] == s0['split'] and s1['sel'] == s0['sel'], '%s legendary: stats, highlights and PvE / PvP evaluation back to the defaults' % tag)
            check(s1['my'] == json.dumps(MY) and s1['tags'] == json.dumps({"x": "keep"}, separators=(',', ':')), '%s: saved god roll and tags untouched' % tag)
            await pg.evaluate("document.getElementById('dReset').click()"); await pg.wait_for_timeout(150)
            check(await state() == s1, '%s: a second reset changes nothing (idempotent)' % tag)
            # no leak between weapons: preview on the legendary, open the exotic
            if await pve.count(): await pve.click(); await pg.wait_for_timeout(150)
            await open_lookup(EX)
            check((await state())['p'] == '{}' and await pg.is_disabled('#dReset'), '%s: reopening another weapon starts from its defaults (no leaked picks)' % tag)

        # ---- phone width ----
        await pg.set_viewport_size({'width': 390, 'height': 844}); await open_lookup(H)
        ov = await pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        await pg.locator('#dReset').scroll_into_view_if_needed()
        check(await pg.is_visible('#dReset') and ov <= 1, 'phone: Reset visible, no horizontal overflow (%d)' % ov)
        await pg.screenshot(path=_paths.out('lookup_reset_mobile.png'))
        check(not acts, 'no Bungie mutation request at any point %s' % acts[:2])
        check(not perr, 'no page errors %s' % perr[:2])
        await b.close()
    print('errors', errs)

asyncio.run(main())
