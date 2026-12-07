"""05L: collapsible sections in Characters All + vault (owner acceptance feedback, Dec 6 2026): Expand all / Collapse all, section and slot toggles
(a slot collapses in every character column and the vault together), counts in collapsed headers, saved choices across reload, search finds
matches inside collapsed sections without changing the saved choice, sticky column headers, a nearly full 1,300 slot vault draws only what is open,
phone layout. Synthetic data, no Bungie write."""
import json, asyncio, re
from playwright.async_api import async_playwright
import os
import sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only
lite = {}
def d(h, n, t, it, tier, b, c=3): lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
K, E, P, G, H, SUB = 1498876634, 2465295065, 953998645, 4023194814, 3448274439, 3284755031
VAULT, CONS, MODS, ENG, PM, MAT = 138197802, 1469714392, 3313201758, 375726501, 215593132, 444348033
d(101, "Kin Gun", "Hand Cannon", 3, 5, K); d(102, "Spare Gun", "Hand Cannon", 3, 5, K); d(201, "Energy Eq", "Pulse Rifle", 3, 5, E)
d(301, "Rocket", "Rocket Launcher", 3, 6, P); d(501, "Warlock Helm", "Helmet", 2, 5, H, 2); d(502, "Hunter Helm", "Helmet", 2, 5, H, 1)
d(503, "Titan Helm", "Helmet", 2, 5, H, 0); d(701, "Vault Gun", "Scout Rifle", 3, 5, K); d(702, "Vault Shader Stack", "Shader", 19, 3, VAULT)
d(801, "Upgrade Module", "Material", 0, 3, CONS); d(802, "Enhancement Core", "Material", 0, 3, CONS); d(803, "Ascendant Alloy", "Material", 0, 5, MAT)
d(901, "Weapons Mod", "Weapon Mod", 19, 3, MODS); d(950, "Exotic Engram", "Engram", 8, 6, ENG); d(951, "Prime Engram", "Engram", 8, 5, ENG)
d(990, "Glimmer", "Currency", 0, 1, 0); d(711, "Vault Energy", "Pulse Rifle", 3, 5, E); d(721, "Vault Heavy", "Rocket Launcher", 3, 5, P)
inst = {}
def it(h, iid, b, st=0, pw=400): inst[iid] = {"primaryStat": {"value": pw}}; return {"itemHash": h, "itemInstanceId": iid, "bucketHash": b, "state": st}
def stack(h, b, q): return {"itemHash": h, "bucketHash": b, "quantity": q}
CH = {"w1": (2, "2026-11-27T00:00:00Z", 550), "h1": (1, "2026-11-20T00:00:00Z", 531), "t1": (0, "2026-11-01T00:00:00Z", 127)}
BIGVAULT = [it(701, 'VK%d' % n, VAULT) for n in range(700)] + [it(711, 'VE%d' % n, VAULT) for n in range(350)] + [it(721, 'VP%d' % n, VAULT) for n in range(240)]   # 1,290 weapons + 4 more slots below: a nearly full vault
def profile(incomplete=False):
    p = {"profile": {"data": {"userInfo": {"bungieGlobalDisplayName": "Fixture", "bungieGlobalDisplayNameCode": 7}}},
     "profileCurrencies": {"data": {"items": [{"itemHash": 990, "quantity": 125987}]}},
     # vault bucket: 3 instanced items + 1 stack = 4 slots. Consumables, materials and mods are account wide.
     "profileInventory": {"data": {"items": BIGVAULT + [it(701, "V1", VAULT), it(701, "V2", VAULT), it(502, "V3", VAULT), stack(702, VAULT, 4),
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
        pg = await b.new_page(viewport={'width': 1440, 'height': 1000})
        errs = []; writes = []
        pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
        def check(cond, what):
            print(('ok   ' if cond else 'FAIL ') + what)
            if not cond: errs.append(what)
        async def route(rt):
            u = rt.request.url
            if '/Manifest/DestinyInventoryBucketDefinition/' in u:
                h = int(u.rstrip('/').split('/')[-1]); cap, cat, n = BUCKETS.get(h, (10, 3, ''))
                body = ok({"itemCount": cap, "category": cat, "displayProperties": {"name": n}})
            elif '/Manifest/DestinyStatDefinition/' in u: body = ok({})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
            elif '/c/lite.json' in u: body = lite
            elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42"})
            elif '/Profile/' in u and '/Item/' not in u: body = ok(profile(False))
            elif '/Actions/' in u: writes.append(u); body = ok(0)
            elif u.endswith('.png') or u.endswith('.jpg'): return await rt.fulfill(body=b'')
            else: return await local_only(rt)
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        await pg.route('**/*', route)
        url = 'file:///home/claude/godroll-checker/character.html'
        await pg.goto(url)
        await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('charMode','all'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}));")
        await pg.goto(url); await pg.wait_for_selector('.dgrid .dtog', timeout=30000); await pg.wait_for_timeout(800)
        tog = lambda k: '[data-tog="%s"]' % k
        KB, EB, PB, HB = 'b:%d' % K, 'b:%d' % E, 'b:%d' % P, 'b:%d' % H
        # ---- defaults ----
        check(await pg.evaluate("document.getElementById('cAcctInv').open") is False, 'account inventory is closed by default (new user), so the character gear is reachable at once')
        heads = await pg.eval_on_selector_all('#cView [data-tog]', 'e=>e.map(x=>[x.dataset.tog, x.getAttribute("aria-expanded")])')
        check(all(a == 'true' for _, a in heads) and {'sec:Postmaster', 'sec:Weapons', 'sec:Armor', 'sec:General', KB, EB, PB, HB} <= {k for k, _ in heads}, 'every section and slot (Kinetic, Energy, Power, Helmet...) has its own toggle, all open at first %s' % [k for k, _ in heads][:6])
        tiles0 = await pg.locator('.dgrid .ctile').count()
        check(tiles0 > 1200, 'a nearly full vault is drawn when open (%d tiles)' % tiles0)
        ms = await pg.evaluate("(() => { const t = performance.now(); renderAll(); return performance.now() - t; })()")
        print('info: draw time with 1,290 weapons open: %d ms' % ms)
        # ---- counts in headers ----
        kh = await pg.inner_text('#cView ' + tog(KB)); ph = await pg.inner_text('#cView ' + tog('sec:Weapons'))
        check('items' in kh and '703' in kh.replace(',', '') or '70' in kh, 'a slot header shows its count %r' % kh)
        check(re.search(r'\b13\d\d\b|\b12\d\d\b', ph.replace(',', '')) is not None, 'a section header shows its count %r' % ph)
        # ---- one slot, every column together ----
        pre = await pg.locator('.dgrid [data-db="%d"]' % K).count()
        await pg.click('#cView ' + tog(KB)); await pg.wait_for_timeout(200)
        post = await pg.locator('.dgrid [data-db="%d"]' % K).count(); tiles1 = await pg.locator('.dgrid .ctile').count()
        check(pre == 4 and post == 0 and await pg.locator('.dgrid [data-db="%d"]' % E).count() == 4, 'Kinetic collapses in all three character columns and the vault together (%d cells -> %d); Energy stays' % (pre, post))
        check(tiles1 < tiles0 - 600, 'a collapsed slot draws no tiles (%d -> %d)' % (tiles0, tiles1))
        check(await pg.get_attribute('#cView ' + tog(KB), 'aria-expanded') == 'false' and 'items' in await pg.inner_text('#cView ' + tog(KB)), 'the collapsed header says so and keeps its count')
        # column alignment: the cells of an open slot start on one row
        ys = await pg.evaluate("[...document.querySelectorAll('.dgrid [data-db=\"%d\"]')].map(e => Math.round(e.getBoundingClientRect().top))" % E)
        check(len(ys) == 4 and len(set(ys)) == 1, 'columns stay aligned: the cells of one slot share a row %s' % ys)
        # ---- one section, nested ----
        await pg.click('#cView ' + tog('sec:Weapons')); await pg.wait_for_timeout(200)
        check(await pg.locator('.dgrid [data-db="%d"]' % E).count() == 0 and await pg.locator('.dgrid [data-tog="%s"]' % EB).count() == 0, 'a collapsed section hides its slots and draws none of their tiles')
        await pg.click('#cView ' + tog('sec:Weapons')); await pg.wait_for_timeout(200)
        check(await pg.locator('.dgrid [data-db="%d"]' % E).count() == 4 and await pg.locator('.dgrid [data-db="%d"]' % K).count() == 0, 'opening the section again keeps the slot you collapsed inside it')
        # ---- saved across reload ----
        saved = await pg.evaluate("JSON.parse(localStorage.getItem('charAllOpen'))")
        check(saved == {'v': 1, 'o': {KB: 0}}, 'only the choice is saved: %s' % saved)
        await pg.reload(); await pg.wait_for_selector('.dgrid .dtog', timeout=30000); await pg.wait_for_timeout(600)
        check(await pg.get_attribute('#cView ' + tog(KB), 'aria-expanded') == 'false' and await pg.get_attribute('#cView ' + tog(EB), 'aria-expanded') == 'true', 'the choice survives a reload')
        # ---- Collapse all / Expand all ----
        await pg.click('#cAcctInv > summary'); await pg.wait_for_timeout(100)
        await pg.click('#dCollapse'); await pg.wait_for_timeout(300)
        left = await pg.evaluate("[document.querySelectorAll('.dgrid .dcell').length, document.querySelectorAll('.dgrid .dvault').length, document.querySelectorAll('.dgrid .ctile').length, document.getElementById('cAcctInv').open]")
        check(left == [0, 0, 0, False], 'Collapse all: every section, slot, the postmaster and the account inventory close, nothing is drawn %s' % left)
        hh = await pg.evaluate("(() => { const g = document.querySelector('.dgrid'); return g.getBoundingClientRect().height; })()")
        check(hh < 420, 'collapsed sections leave no blank vertical space (grid %d px)' % hh)
        await pg.click('#cView ' + tog('sec:Weapons')); await pg.wait_for_timeout(200)
        check(await pg.get_attribute('#cView ' + tog(EB), 'aria-expanded') == 'false', 'after Collapse all, opening a section shows its slots still folded (open them one by one)')
        await pg.click('#dExpand'); await pg.wait_for_timeout(500)
        check(await pg.locator('.dgrid .ctile').count() >= tiles0 - 5 and await pg.evaluate("document.getElementById('cAcctInv').open"), 'Expand all brings everything back, the account inventory included')
        async def openinv():
            if not await pg.evaluate("document.getElementById('cAcctInv').open"): await pg.click('#cAcctInv > summary'); await pg.wait_for_timeout(150)
        # ---- the sections inside the account inventory fold on their own too ----
        await openinv()
        ik = await pg.eval_on_selector_all('#cAcctInv .invhead[data-ik]', 'e=>e.map(x=>x.dataset.ik)')
        check('inv:consumables' in ik and 'inv:modifications' in ik and 'inv:material' in ik and len(ik) >= 4, 'Consumables, Modifications, Material and the engram sections each have a toggle %s' % ik)
        vis = lambda k: pg.evaluate("(() => { const h = document.querySelector('#cAcctInv .invhead[data-ik=\"%s\"]'); const g = h.parentElement.querySelector('.invgrid, .invitems, div:not(.invhead)'); return [h.getAttribute('aria-expanded'), h.parentElement.classList.contains('invclosed')]; })()" % k)
        await pg.click('#cAcctInv .invhead[data-ik="inv:consumables"]'); await pg.wait_for_timeout(100)
        check(await vis('inv:consumables') == ['false', True] and await vis('inv:modifications') == ['true', False], 'Consumables folds on its own, Modifications stays open')
        await pg.reload(); await pg.wait_for_selector('.dgrid .dtog', timeout=30000); await pg.wait_for_timeout(500)
        await openinv()
        check(await vis('inv:consumables') == ['false', True], 'and stays folded after a reload')
        await pg.click('#dCollapse'); await pg.wait_for_timeout(300); await openinv()
        check(await vis('inv:modifications') == ['false', True] and await vis('inv:material') == ['false', True], 'Collapse all folds every section inside the account inventory')
        await pg.click('#dExpand'); await pg.wait_for_timeout(400)
        check(await vis('inv:consumables') == ['true', False], 'Expand all opens them again')
        await pg.click('#dCollapse'); await pg.wait_for_timeout(300)
        # ---- search inside collapsed sections ----
        await pg.click('#dCollapse'); await pg.wait_for_timeout(300)
        await pg.click('#dSearch'); await pg.keyboard.type('vault energy', delay=20); await pg.wait_for_timeout(500)
        st = await pg.evaluate("[document.activeElement.id, document.getElementById('dSearch').value, localStorage.getItem('charAllOpen'), [...document.querySelectorAll('#cView [data-tog]')].map(e => [e.dataset.tog, e.getAttribute('aria-expanded'), e.textContent])]")
        opened = [k for k, a, _ in st[3] if a == 'true']
        check(st[0] == 'dSearch' and st[1] == 'vault energy', 'typing keeps the focus and the text in the search box %s' % st[:2])
        check(opened == ['sec:Weapons', EB], 'only the section and slot that hold matches open for the search %s' % opened)
        eh = [t for k, a, t in st[3] if k == EB][0]
        check('350 matches' in eh.replace(',', '') and 'opened by your search' in eh, 'the header counts the matches and says it opened for the search %r' % eh)
        check(json.loads(st[2])['o'].get('sec:Weapons') == 0, 'the saved choice is not changed by a search')
        dim = await pg.evaluate("[document.querySelectorAll('.dgrid [data-db=\"%d\"] .ctile.dimmed').length, document.querySelectorAll('.dgrid [data-db=\"%d\"] .ctile:not(.dimmed)').length]" % (E, E))
        check(dim[1] >= 350, 'matching tiles stay lit inside the opened slot (%s)' % dim)
        await pg.fill('#dSearch', ''); await pg.wait_for_timeout(500)
        check(await pg.locator('.dgrid .dcell').count() == 0, 'clearing the search closes them again')
        # ---- sticky column headers ----
        await pg.click('#dExpand'); await pg.wait_for_timeout(500)
        await pg.evaluate("window.scrollTo(0, 1400)"); await pg.wait_for_timeout(300)
        tops = await pg.evaluate("[...document.querySelectorAll('.dgrid .dhead')].map(e => Math.round(e.getBoundingClientRect().top))")
        check(len(tops) == 4 and all(0 <= t <= 70 for t in tops), 'column headers stay under the app header while the page scrolls %s' % tops)
        await pg.evaluate("window.scrollTo(0, 0)")
        # ---- drag and drop, equipped markers and details still work ----
        check(await pg.locator('.dgrid .dvault[data-dv] .ctile[draggable="true"]').count() > 100 and await pg.locator('.dgrid .deq').count() >= 3, 'vault tiles stay draggable and equipped items stay marked')
        await pg.locator('.dgrid .dcell .deq').first.click(); await pg.wait_for_selector('#cPop', state='visible', timeout=5000)
        check(await pg.locator('#cPop h4').count() == 1, 'the item popover still opens')
        await pg.keyboard.press('Escape'); await pg.evaluate("closePop && closePop()")
        check(not writes, 'no Bungie write while folding sections %s' % writes[:2])
        # ---- narrow screens ----
        await pg.set_viewport_size({'width': 700, 'height': 900}); await pg.wait_for_timeout(500)
        ds = await pg.evaluate("(() => { const w = document.querySelector('.dwrap'); return [w.classList.contains('dscroll'), document.documentElement.scrollWidth <= window.innerWidth + 1]; })()")
        check(ds == [True, True], 'when the columns need a sideways scroll the grid scrolls in its own box and the page does not overflow %s' % ds)
        await pg.evaluate("document.querySelector('.dwrap').scrollTop = 900"); await pg.wait_for_timeout(200)
        rel = await pg.evaluate("(() => { const w = document.querySelector('.dwrap').getBoundingClientRect(); return [...document.querySelectorAll('.dgrid .dhead')].map(e => Math.round(e.getBoundingClientRect().top - w.top)); })()")
        check(all(0 <= r <= 4 for r in rel), 'headers stick to the top of that box %s' % rel)
        await pg.set_viewport_size({'width': 390, 'height': 800}); await pg.wait_for_timeout(500)
        check(await pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), 'phone width: no page level horizontal overflow')
        await pg.evaluate("(() => { const g = document.querySelector('.dwrap'); g.scrollTop = 0; g.scrollIntoView(); })()"); await pg.wait_for_timeout(500)
        await pg.screenshot(path='/home/claude/tests/char_all_collapse_phone.png')
        await pg.set_viewport_size({'width': 1440, 'height': 1000}); await pg.wait_for_timeout(300)
        await pg.screenshot(path='/home/claude/tests/char_all_collapse_desktop.png')
        print('errors', errs)
        await b.close()
asyncio.run(main())
