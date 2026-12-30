"""05L: subclass actions on Characters (L53, L54, L55, L73). A subclass belongs to its character: it shows no gear power,
cannot be dragged, offers no Vault / other character / lock / equip action, and the shared transfer functions refuse it
even when the controls are bypassed. Supported equipment actions still work: Equip sends exactly one EquipItem for the
right item and character, nothing with in-game changes off, and wrong-class armor is refused before anything is sent.
Real page, mocked Bungie, real http origin."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from playwright.async_api import async_playwright
import _paths

K, H, SUB, VAULT = 1498876634, 3448274439, 3284755031, 138197802
CHARS = {'w1': 2, 't1': 0, 'h1': 1}
NAMES = {2: 'Warlock', 0: 'Titan', 1: 'Hunter'}
lite, inst = {}, {}
def d(h, n, t, it, b, c=3, tier=5): lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
def it(h, iid, b, pw):
    inst[iid] = {"primaryStat": {"value": pw}}
    return {"itemHash": h, "itemInstanceId": iid, "bucketHash": b, "state": 0}
eq, inv = {}, {}
for n, (cid, cls) in enumerate(CHARS.items()):
    d(600 + n, NAMES[cls] + ' Solar', NAMES[cls] + ' Subclass', 16, SUB, cls); d(610 + n, NAMES[cls] + ' Void', NAMES[cls] + ' Subclass', 16, SUB, cls)
    d(100 + n, 'Gun %d' % n, 'Hand Cannon', 3, K); d(110 + n, 'Spare Gun %d' % n, 'Hand Cannon', 3, K); d(500 + n, NAMES[cls] + ' Helm', 'Helmet', 2, H, cls)
    eq[cid] = {"items": [it(600 + n, 'SE' + cid, SUB, 10), it(100 + n, 'G' + cid, K, 420), it(500 + n, 'H' + cid, H, 400)]}
    inv[cid] = {"items": [it(610 + n, 'SU' + cid, SUB, -10), it(110 + n, 'N' + cid, K, 410)]}
prof = {"profile": {"data": {"userInfo": {"bungieGlobalDisplayName": "Fixture"}}},
        "profileInventory": {"data": {"items": [it(501, 'VTH', VAULT, 400)]}},
        "characters": {"data": {c: {"characterId": c, "classType": k, "light": 400, "dateLastPlayed": "2026-11-%02dT00:00:00Z" % (27 - n), "stats": {}} for n, (c, k) in enumerate(CHARS.items())}},
        "characterEquipment": {"data": eq}, "characterInventories": {"data": inv}, "itemComponents": {"instances": {"data": inst}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
errors = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'character.html'
    writes, perr = [], []
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1100}); await ctx.add_init_script(_paths.PLAYER_ON)
        async def route(rt):
            u = rt.request.url
            if '127.0.0.1' in u: return await rt.continue_()
            if '/Manifest/DestinyInventoryBucketDefinition/' in u: body = ok({"itemCount": 10, "category": 3})
            elif '/Manifest/Destiny' in u: body = ok({})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
            elif '/c/lite.json' in u: body = lite
            elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42", "bungieNetUser": {"membershipId": "B1"}})
            elif '/Actions/' in u: writes.append((u.split('/Actions/Items/')[1].strip('/'), json.loads(rt.request.post_data))); body = ok(0)
            elif '/Item/' in u: body = {"ErrorCode": 1623, "Message": "not found"}
            elif '/Profile/' in u: body = ok(prof)
            elif u.endswith('.png'): return await rt.fulfill(body=b'')
            else: return await rt.fulfill(status=404, body='')
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL); await pg.wait_for_selector('.ctile[data-item]', timeout=20000); await pg.wait_for_timeout(300)

        for cid, cls in CHARS.items():
            name = NAMES[cls]
            await pg.click('#cTabs [data-c="%s"]' % cid); await pg.wait_for_selector('[data-item="SE%s"]' % cid)
            for iid, equipped in (('SE' + cid, True), ('SU' + cid, False)):
                t = '[data-item="%s"]' % iid
                state = await pg.evaluate("(() => { const t = document.querySelector('%s'); return { pw: !!t.querySelector('.pw'), drag: t.draggable, title: t.title } })()" % t)
                label = '%s %s subclass' % (name, 'equipped' if equipped else 'unequipped')
                check(not state['pw'] and not state['drag'] and '10' not in state['title'], '%s: no power badge, not draggable %s' % (label, state))
                await pg.click(t); await pg.wait_for_selector('#cPop h4', timeout=5000)
                got = await pg.evaluate("(() => { const p = document.getElementById('cPop'); return { buttons: [...p.querySelectorAll('button:not(.rp-x)')].map(b => b.textContent), meta: p.querySelector('.cmeta').textContent, note: (p.querySelector('[data-subnote]') || {}).textContent || '', link: !!p.querySelector('a[href*=loadouts]') } })()")
                check(got['buttons'] == [], '%s: no Equip, Vault, move or lock buttons %s' % (label, got['buttons']))
                check('Power' not in got['meta'] and name in got['meta'] and ('Equipped' if equipped else 'Available') in got['meta'], '%s: honest status line %r' % (label, got['meta']))
                check(got['link'] and ('in game' in got['note']), '%s: says how to change it' % label)
                await pg.keyboard.press('Escape')

        # bypassing the controls fails closed
        res = await pg.evaluate("""(async () => { const r = []; const i = findAny('SUw1').i;
            for (const fn of [() => moveItem(i, null, false), () => moveItem(i, 't1', false), () => moveItem(i, 't1', true), () => transfer(i, true, 'w1'), () => pullTo(i, 't1')]){
              try { await fn(); r.push('sent'); } catch (e){ r.push(/subclass/i.test(e.message) ? 'refused' : e.message); } } return r })()""")
        check(res == ['refused'] * 5 and not writes, 'move, vault, equip-drop, transfer and pullTo of a subclass are refused, nothing sent %s %s' % (res, writes))
        res = await pg.evaluate("(async () => { try { await moveItem(state.vault.find(x => x.id === 'VTH'), 'w1', true); return 'sent' } catch (e){ return e.message } })()")
        check('cannot equip' in res and not writes, 'Titan armor onto the Warlock equip slot is refused before anything moves %r' % res)

        # a supported action still works: exactly one EquipItem for that copy on that character
        await pg.click('#cTabs [data-c="w1"]'); await pg.wait_for_selector('[data-item="Nw1"]')
        await pg.click('[data-item="Nw1"]'); await pg.click('#cPop [data-a="equip"]'); await pg.wait_for_timeout(600)
        check([(w[0], w[1].get('itemId'), w[1].get('characterId')) for w in writes] == [('EquipItem', 'Nw1', 'w1')], 'Equip sends one EquipItem for the clicked copy and character %s' % [(w[0], w[1].get('itemId')) for w in writes])
        # with in-game changes off nothing is sent
        writes.clear()
        await pg.evaluate("setGameChanges(ls.get('acctOwner'), false)"); await pg.wait_for_timeout(200)
        await pg.click('#cTabs [data-c="t1"]'); await pg.wait_for_selector('[data-item="Nt1"]')
        await pg.click('[data-item="Nt1"]'); await pg.evaluate("document.querySelector('#cPop [data-a=equip]').click()"); await pg.wait_for_timeout(500)
        check(not writes, 'in-game changes off: Equip sends nothing %s' % writes)
        check(not perr, 'no page errors %s' % perr)
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
