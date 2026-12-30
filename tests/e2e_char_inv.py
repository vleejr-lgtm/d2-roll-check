"""Characters page inventory (Task 02A): One character and All + vault read the same snapshot and draw the same
account inventory block (currencies, capacity, consumables, materials, mods once; engrams per character in view),
the vault count is the vault slot count everywhere, switching modes or characters makes no new request, a move
refreshes once, sign out clears the page, failed and partial reads are labelled, labels stay on their item."""
import json, asyncio
from playwright.async_api import async_playwright
import os
import sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only
import _paths
lite = {}
def d(h, n, t, it, tier, b, c=3): lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
K, E, P, G, H, SUB = 1498876634, 2465295065, 953998645, 4023194814, 3448274439, 3284755031
VAULT, CONS, MODS, ENG, PM, MAT = 138197802, 1469714392, 3313201758, 375726501, 215593132, 444348033
d(101, "Kin Gun", "Hand Cannon", 3, 5, K); d(102, "Spare Gun", "Hand Cannon", 3, 5, K); d(201, "Energy Eq", "Pulse Rifle", 3, 5, E)
d(301, "Rocket", "Rocket Launcher", 3, 6, P); d(501, "Warlock Helm", "Helmet", 2, 5, H, 2); d(502, "Hunter Helm", "Helmet", 2, 5, H, 1)
d(503, "Titan Helm", "Helmet", 2, 5, H, 0); d(701, "Vault Gun", "Scout Rifle", 3, 5, K); d(702, "Vault Shader Stack", "Shader", 19, 3, VAULT)
d(801, "Upgrade Module", "Material", 0, 3, CONS); d(802, "Enhancement Core", "Material", 0, 3, CONS); d(803, "Ascendant Alloy", "Material", 0, 5, MAT)
d(901, "Weapons Mod", "Weapon Mod", 19, 3, MODS); d(950, "Exotic Engram", "Engram", 8, 6, ENG); d(951, "Prime Engram", "Engram", 8, 5, ENG)
d(990, "Glimmer", "Currency", 0, 1, 0)
inst = {}
def it(h, iid, b, st=0, pw=400): inst[iid] = {"primaryStat": {"value": pw}}; return {"itemHash": h, "itemInstanceId": iid, "bucketHash": b, "state": st}
def stack(h, b, q): return {"itemHash": h, "bucketHash": b, "quantity": q}
CH = {"w1": (2, "2026-11-27T00:00:00Z", 550), "h1": (1, "2026-11-20T00:00:00Z", 531), "t1": (0, "2026-11-01T00:00:00Z", 127)}
def profile(incomplete=False):
    p = {"profile": {"data": {"userInfo": {"bungieGlobalDisplayName": "Fixture", "bungieGlobalDisplayNameCode": 7}}},
     "profileCurrencies": {"data": {"items": [{"itemHash": 990, "quantity": 125987}]}},
     # vault bucket: 3 instanced items + 1 stack = 4 slots. Consumables, materials and mods are account wide.
     "profileInventory": {"data": {"items": [it(701, "V1", VAULT), it(701, "V2", VAULT), it(502, "V3", VAULT), stack(702, VAULT, 4),
        stack(801, CONS, 49), stack(802, CONS, 29), stack(803, MAT, 8), stack(901, MODS, 28)]}},
     "characters": {"data": {cid: {"characterId": cid, "classType": c, "raceType": 0, "light": l, "dateLastPlayed": t, "stats": {}} for cid, (c, t, l) in CH.items()}},
     "characterEquipment": {"data": {cid: {"items": [it(101, "K" + cid, K, pw=CH[cid][2]), it(201, "E" + cid, E), it(501 + i, "H" + cid, H)]} for i, cid in enumerate(CH)}},
     "characterInventories": {"data": {
        "w1": {"items": [it(102, "S1", K), stack(950, ENG, 1), stack(951, ENG, 2), it(502, "PMW", PM)]},
        "h1": {"items": [stack(951, ENG, 1)]},
        "t1": {"items": [it(102, "PMT1", PM), it(102, "PMT2", PM)]}}},
     "itemComponents": {"instances": {"data": inst}}}
    if incomplete: del p["profileInventory"]
    return p
BUCKETS = {VAULT: (1300, 2, "Vault"), CONS: (50, 1, "Consumables"), MAT: (15, 1, ""), MODS: (50, 1, "Modifications"), ENG: (10, 1, "Engrams"), PM: (21, 1, "Lost Items")}
ok = lambda r: {"ErrorCode": 1, "Response": r}
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        pg = await b.new_page(viewport={'width': 1440, 'height': 1100}); await pg.add_init_script(_paths.PLAYER_ON)
        errs = []; reqs = []; mode = {'prof': 'ok'}
        pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
        def check(cond, what):
            print(('ok   ' if cond else 'FAIL ') + what)
            if not cond: errs.append(what)
        async def route(rt):
            u = rt.request.url
            if mode.get('def') and '/Manifest/DestinyInventoryItemDefinition/' in u:
                await asyncio.sleep(1.5)
                if mode['def'] == 'fail': body = {"ErrorCode": 5, "Message": "Bungie is down for maintenance"}
                else: body = ok({"displayProperties": {"name": "Late item", "description": "LATE ANSWER TEXT"}})
                return await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
            if '/Manifest/DestinyInventoryBucketDefinition/' in u:
                h = int(u.rstrip('/').split('/')[-1]); cap, cat, n = BUCKETS.get(h, (10, 3, ''))
                body = ok({"itemCount": cap, "category": cat, "displayProperties": {"name": n}})
            elif '/Manifest/DestinyStatDefinition/' in u: body = ok({})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
            elif '/c/lite.json' in u: body = lite
            elif 'GetMembershipsForCurrentUser' in u: reqs.append('me'); body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42"})
            elif '/Profile/' in u and '/Item/' not in u:
                reqs.append('profile')
                if mode['prof'] == 'err': body = {"ErrorCode": 5, "Message": "Bungie is down for maintenance"}
                else: body = ok(profile(mode['prof'] == 'partial'))
            elif '/Actions/' in u: reqs.append('action:' + u.split('/Actions/Items/')[1].strip('/')); body = ok(0)
            elif u.endswith('.png') or u.endswith('.jpg'): return await rt.fulfill(body=b'')
            else: return await local_only(rt)
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        await pg.route('**/*', route)
        url = _paths.file_uri('character.html')
        await pg.goto(url)
        await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'})); localStorage.setItem('charLabels','1');"
                          "localStorage.setItem('verdicts:weapons', JSON.stringify({at:Date.now(), m:{Kw1:['god','Matches a recommended roll','1/1',0], S1:['trash','No recommended perks','1/1',0]}})); localStorage.setItem('verdicts:armor', JSON.stringify({at:Date.now(), m:{V3:['keep','',0,0]}}))")
        await pg.goto(url); await pg.wait_for_selector('.ctile', timeout=15000); await pg.wait_for_timeout(500)
        n_prof = reqs.count('profile')
        # 05L: near the top (before the gear), closed until opened with currencies in its line, and the choice is remembered
        top = await pg.evaluate("(() => { const d = document.getElementById('cAcctInv'); return [d.open, !!d.querySelector('summary .vcur'), !!(d.compareDocumentPosition(document.querySelector('#cView .cgrid')) & 4)] })()")
        check(top == [False, True, True], 'account inventory: above the gear, closed, currencies shown %s' % top)
        await pg.click('#cAcctInv > summary'); await pg.wait_for_timeout(150)
        check(await pg.evaluate("localStorage.getItem('charInvOpen')") == '1', 'opening is saved')
        await pg.screenshot(path=_paths.out('char_inv_one_desktop.png'), full_page=False)
        # ---- one character, each character ----
        for cid, cls in (('w1', 'Warlock'), ('h1', 'Hunter'), ('t1', 'Titan')):
            await pg.click('#cTabs [data-c="%s"]' % cid); await pg.wait_for_timeout(150)
            sub = await pg.text_content('.csub')
            secs = await pg.eval_on_selector_all('#cAcctInv .invsec .invhead span', 'e=>e.map(x=>x.textContent)')
            check(cls in sub, '%s: one character shows the %s' % (cls, cls))
            check(sum('Consumables' in s for s in secs) == 1 and sum('Modifications' in s for s in secs) == 1, '%s: account consumables and mods shown once %s' % (cls, secs))
            eng = [s for s in secs if 'Engrams' in s]
            check(len(eng) == (0 if cid == 't1' else 1), '%s: only this character\'s engrams %s' % (cls, eng))
            exp = {'w1': '(1/21)', 'h1': '(0/21)', 't1': '(2/21)'}[cid]
            check(exp in (await pg.inner_text('#cView')), '%s: postmaster %s' % (cls, exp))
        check(reqs.count('profile') == n_prof, 'switching characters made no new profile request')
        # ---- vault counts: one rule everywhere ----
        tab = await pg.inner_text('#cTabs [data-vtab]')
        cap = await pg.inner_text('.vcaps .vcap:first-child')
        check('4/1,300 slots' in tab, 'vault tab shows slots used: ' + tab.replace('\n', ' '))
        check('4' in cap and '1,300' in cap, 'capacity bar agrees: ' + cap.replace('\n', ' '))
        # ---- currencies and inventory filter ----
        check('125,987' in await pg.inner_text('#cAcctInv'), 'currency shown in the account inventory')
        await pg.fill('#cInvQ', 'upgrade'); await pg.wait_for_timeout(100)
        dim = await pg.eval_on_selector_all('#cAcctInv .inv-it:not(.empty)', 'e=>e.map(x=>[x.title || x.getAttribute("aria-label"), x.classList.contains("dimmed")])')
        check(any(t.startswith('Upgrade') and not dm for t, dm in dim) and any(t.startswith('Enhancement') and dm for t, dm in dim), 'inventory filter dims non matching items')
        await pg.fill('#cInvQ', ''); await pg.wait_for_timeout(100)
        # ---- 05L (L57, L58): stack details on hover, keyboard and tap; read only ----
        sent = len([r for r in reqs if str(r).startswith('action:')])
        stack = '#cAcctInv .inv-it[data-inv][aria-label^="Upgrade"]'
        pop = lambda: pg.evaluate("(() => { const p = document.querySelector('.invpop'); if (!p) return null; const r = p.getBoundingClientRect(); return { t: p.innerText, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, n: document.querySelectorAll('.invpop').length } })()")
        await pg.hover(stack); await pg.wait_for_selector('.invpop dl'); await pg.wait_for_timeout(300); g = await pop()
        check(g and 'Upgrade' in g['t'] and 'In this stack' in g['t'] and 'View only' in g['t'] and g['inside'] and g['n'] == 1, 'hover shows name, quantity and that it is view only, on screen %s' % g)
        await pg.mouse.move(2, 2); await pg.wait_for_selector('.invpop', state='detached', timeout=3000)
        await pg.focus(stack); await pg.wait_for_selector('.invpop')
        await pg.keyboard.press('Escape')
        check(await pop() is None and await pg.evaluate("document.activeElement.matches('.inv-it[data-inv]')"), 'keyboard: focus opens, Escape closes and focus stays on the item')
        await pg.keyboard.press('Enter'); await pg.wait_for_selector('.invpop'); await pg.mouse.move(2, 2); await pg.wait_for_timeout(500)
        check(await pop() is not None, 'opened by Enter it stays until closed')
        await pg.click('.invpop-x'); check(await pop() is None, 'the close button closes it')
        await pg.click(stack); await pg.wait_for_selector('.invpop'); await pg.mouse.click(3, 500)
        check(await pop() is None, 'a click outside closes it')
        await pg.set_viewport_size({'width': 360, 'height': 700}); await pg.locator(stack).scroll_into_view_if_needed(); await pg.click(stack); await pg.wait_for_selector('.invpop dl'); await pg.wait_for_timeout(200); g = await pop()
        check(g and g['inside'], 'narrow screen: the details stay on screen %s' % (g and g['inside']))
        await pg.keyboard.press('Escape'); await pg.set_viewport_size({'width': 1440, 'height': 1100})
        check(len([r for r in reqs if str(r).startswith('action:')]) == sent, 'looking at details sends nothing')
        # 05L L58: a definition that cannot be read says loading, then unavailable, and keeps what the read does know
        other = '#cAcctInv .inv-it[data-inv]:not([aria-label^="Upgrade"])'
        await pg.evaluate("(async () => { const k = [+document.querySelector('%s').dataset.inv]; for (const h of k) await idb().then(db => new Promise(r => { const t = db.transaction(db.objectStoreNames[0], 'readwrite'); t.objectStore(db.objectStoreNames[0]).delete('ent:DestinyInventoryItemDefinition/' + h); t.oncomplete = r; })); })()" % other.replace("'", "\'"))
        mode['def'] = 'fail'
        await pg.locator(other).first.click(); await pg.wait_for_selector('.invpop dl'); g = await pop()
        check(g and 'Loading the description' in g['t'] and 'In this stack' in g['t'], 'a slow definition says it is loading %s' % (g and g['t']))
        await pg.wait_for_timeout(2500); g = await pop()
        check(g and 'Description unavailable right now' in g['t'] and 'In this stack' in g['t'] and 'View only' in g['t'], 'an unreadable definition is said so, nothing is made up %s' % (g and g['t']))
        await pg.keyboard.press('Escape'); mode['def'] = None
        # ---- labels in one character ----
        await pg.click('#cTabs [data-c="w1"]'); await pg.wait_for_timeout(150)
        tags_one = await pg.eval_on_selector_all('[data-item="Kw1"] .vt, [data-item="S1"] .vt', 'e=>e.map(x=>x.innerText)')
        # ---- all + vault, each scope ----
        await pg.click('#cMode [data-m="all"]'); await pg.wait_for_timeout(300)
        await pg.screenshot(path=_paths.out('char_inv_all_desktop.png'), full_page=False)
        tags_all = await pg.eval_on_selector_all('[data-item="Kw1"] .vt, [data-item="S1"] .vt', 'e=>e.map(x=>x.innerText)')
        check(tags_one == tags_all and len(tags_all) == 2, 'labels stay on the same items across modes %s %s' % (tags_one, tags_all))
        for show, n_eng, heads in (('all', 2, 4), ('w1', 1, 2), ('h1', 1, 2), ('t1', 0, 2)):
            await pg.click('[data-show="%s"]' % show); await pg.wait_for_timeout(200)
            secs = await pg.eval_on_selector_all('#cAcctInv .invsec .invhead span', 'e=>e.map(x=>x.textContent)')
            check(await pg.locator('#cAcctInv').count() == 1, '%s + vault: one account inventory block' % show)
            check(sum('Consumables' in s for s in secs) == 1 and sum('Modifications' in s for s in secs) == 1, '%s + vault: consumables and mods once %s' % (show, secs))
            check(sum('Engrams' in s for s in secs) == n_eng, '%s + vault: engrams for the characters in view only %s' % (show, secs))
            hd = await pg.eval_on_selector_all('.dhead', 'e=>e.map(x=>x.innerText.replace(/\\n/g," "))')
            check(len(hd) == heads and '4/1,300 slots' in hd[-1], '%s + vault: columns and vault slots %s' % (show, hd))
        check(reqs.count('profile') == n_prof, 'switching modes and scopes made no new profile request')
        await pg.click('[data-show="all"]'); await pg.wait_for_timeout(200)
        # collapse is remembered
        await pg.click('#cAcctInv > summary'); await pg.wait_for_timeout(100)
        check(await pg.evaluate("localStorage.getItem('charInvOpen')") == '0', 'account inventory collapse is saved')
        await pg.click('#cAcctInv > summary'); await pg.wait_for_timeout(100)
        # ---- refresh after a move: the page's own refreshSoon() (05M Phase 1: plus one independent
        # verification read for the transaction card's own confirmWrite -- core.js, owner approval Dec 21
        # 2026 -- a single-item/profile read distinct from the page's own refresh, never touching state.items
        # itself, so it can never clobber an unrelated optimistic update the way reusing the page's own
        # scan() here once did) ----
        n0 = reqs.count('profile')
        await pg.evaluate("moveItem(findAny('S1').i, null)"); await pg.wait_for_timeout(3300)
        check('action:TransferItem' in reqs, 'move to vault sent TransferItem')
        check(reqs.count('profile') == n0 + 2, 'a move refreshes once, plus one independent confirmWrite verification read (%d reads)' % (reqs.count('profile') - n0))
        # ---- failed refresh keeps the last read and says so; partial read is labelled ----
        mode['prof'] = 'err'; await pg.evaluate("scan({silent:true})"); await pg.wait_for_timeout(600)
        check(await pg.locator('.cstale').count() == 1 and await pg.locator('.ctile').count() > 5, 'failed refresh: stale note, tiles kept')
        mode['prof'] = 'ok'; await pg.click('#cRetry'); await pg.wait_for_timeout(800)
        check(await pg.locator('.cstale').count() == 0, 'Retry clears the stale note')
        mode['prof'] = 'partial'; await pg.evaluate("scan({silent:true})"); await pg.wait_for_timeout(800)
        check('part of your inventory' in (await pg.inner_text('#cView')), 'partial answer is labelled')
        mode['prof'] = 'ok'; await pg.evaluate("scan({silent:true})"); await pg.wait_for_timeout(800)
        # ---- mobile ----
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
        check(await pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), 'mobile all + vault: no page level side scroll')
        await pg.screenshot(path=_paths.out('char_inv_all_mobile.png'), full_page=False)
        await pg.click('#cMode [data-m="one"]'); await pg.wait_for_timeout(300)
        check(await pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), 'mobile one character: no page level side scroll')
        await pg.screenshot(path=_paths.out('char_inv_one_mobile.png'), full_page=False)
        await pg.set_viewport_size({'width': 1440, 'height': 1100}); await pg.wait_for_timeout(200)
        # ---- sign out clears everything ----
        # 05L L58: details open and still loading when the account goes away: closed, and the late answer shows nothing
        mode['def'] = 'slow'
        last = pg.locator('#cAcctInv .inv-it[data-inv]').last
        await last.evaluate("el => idb().then(db => new Promise(r => { const t = db.transaction(db.objectStoreNames[0], 'readwrite'); t.objectStore(db.objectStoreNames[0]).delete('ent:DestinyInventoryItemDefinition/' + el.dataset.inv); t.oncomplete = r; }))")
        await last.evaluate("el => el.click()"); await pg.wait_for_selector('.invpop')
        check('Loading the description' in await pg.inner_text('.invpop'), 'details are still loading when the account goes away')
        await pg.evaluate("document.getElementById('btnAuth').click()"); await pg.wait_for_timeout(2500); mode['def'] = None
        check(await pg.locator('.invpop').count() == 0 and 'LATE ANSWER TEXT' not in await pg.inner_text('body'), 'sign out closes the details and a late answer does not bring them back')
        check(await pg.locator('.ctile').count() == 0 and await pg.locator('#cAcctInv').count() == 0, 'sign out removes characters, vault and inventory')
        check(await pg.evaluate("!state.full.length && !state.vault.length && !state.inv"), 'sign out empties the page state')
        # ---- empty answer: no characters ----
        print('errors', errs)
        await b.close()
asyncio.run(main())
