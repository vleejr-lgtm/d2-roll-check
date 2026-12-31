# Characters: every drop ends with a clear result. Real mouse drags on a page served over http; the requests sent are counted.
#  One character view: a drop on the shown character's equipped slot equips the item (as All + vault does), and a slot that
#  cannot take the item refuses the drop and says why. All + vault: an item dropped back where it was leaves no dead tile.
#  Both: an item picked up before a refresh is still the right item when it is dropped after it.
import asyncio, json
from playwright.async_api import async_playwright
import _paths
import localserver
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:500]))
    if not c: errs.append(m)
KIN, ENE, HELM, SUB, VAULT = 1498876634, 2465295065, 3448274439, 3284755031, 138197802
lite = {}
def d(h, n, t, it, b, c=3): lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i.png"}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": 5, "bucketTypeHash": b}, "classType": c}
d(1, 'Worn Kinetic', 'Hand Cannon', 3, KIN); d(2, 'Bag Kinetic', 'Hand Cannon', 3, KIN); d(3, 'Worn Energy', 'Pulse Rifle', 3, ENE)
d(4, 'Worn Helm', 'Helmet', 2, HELM, 1); d(5, 'Titan Helm', 'Helmet', 2, HELM, 0); d(6, 'Nightstalker', 'Subclass', 16, SUB, 1); d(7, 'Stored', 'Scout Rifle', 3, KIN)
ARC = 'Worn Arcstrider'; d(8, ARC, 'Subclass', 16, SUB, 1)
rec = lambda h, i, b=None: {"itemHash": h, "itemInstanceId": i, "bucketHash": b or lite[str(h)]["inventory"]["bucketTypeHash"], "state": 0, "lockable": True}
ch = lambda i, c, day: {"characterId": i, "classType": c, "raceType": 0, "light": 500, "dateLastPlayed": "2026-12-%02dT00:00:00Z" % day, "stats": {}}
def world(): return {"characters": {"data": {"h1": ch('h1', 1, 20), "t1": ch('t1', 0, 1)}}, "profileInventory": {"data": {"items": [rec(7, 'V1', VAULT), rec(7, 'V2', VAULT)]}},
    "characterEquipment": {"data": {"h1": {"items": [rec(1, 'K1'), rec(3, 'E1'), rec(4, 'H1'), rec(8, 'S1')]}, "t1": {"items": []}}},
    "characterInventories": {"data": {"h1": {"items": [rec(2, 'K2'), rec(2, 'K3'), rec(5, 'H2'), rec(6, 'S2')]}, "t1": {"items": []}}},
    "itemComponents": {"instances": {"data": {i: {"primaryStat": {"value": 500}, "gearTier": 5} for i in ('K1', 'K2', 'K3', 'E1', 'H1', 'H2', 'V1', 'V2')}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
W = {'writes': [], 'fail': None}
async def route(rt):
    u, H = rt.request.url, {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
    if '/Actions/' in u:
        b = json.loads(rt.request.post_data or '{}'); W['writes'].append((u.rstrip('/').split('/')[-1], b.get('itemId'), b.get('characterId')))
        f, W['fail'] = W['fail'], None
        body = {"ErrorCode": f, "Message": "Refused by Bungie"} if f else ok(0)
    elif u.rstrip('/').endswith('Destiny2/Manifest'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
    elif '/c/lite.json' in u: body = lite
    elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "1"}], "primaryMembershipId": "1", "bungieNetUser": {"membershipId": "1"}})
    elif '/Manifest/DestinyInventoryBucketDefinition/' in u: body = ok({"itemCount": 10, "category": 3})
    elif '/Profile/' in u: body = ok(world())
    elif u.endswith('.png'): return await rt.fulfill(body=b'')
    else: body = ok({})
    await rt.fulfill(body=json.dumps(body), headers=H)
INIT = "if (!localStorage.getItem('auth')){ localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','c'); localStorage.setItem('auth', JSON.stringify({token:'t',exp:Date.now()+3600e3,bnetId:'1'})); localStorage.setItem('acctOwner','1:1'); localStorage.setItem('autoRefresh','0'); }"
SRV, BASE = localserver.start()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1300}); await ctx.add_init_script(_paths.PLAYER_ON); await ctx.route('**/*bungie.net/**', route); await ctx.add_init_script(INIT)
        pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
        async def fresh(mode):
            await pg.goto(BASE + 'character.html'); await pg.evaluate("m => { ['invLedger','invMint','stream'].forEach(k => localStorage.removeItem(k)); localStorage.setItem('charMode', m); return evWipe(); }", mode)
            await pg.reload(); await pg.wait_for_selector('.ctile[data-item="K1"]', timeout=20000); await pg.wait_for_function('!state.scanning && gameChangesOn()'); await pg.wait_for_timeout(500)
            await pg.evaluate("setStatus('')"); W['writes'].clear(); W['fail'] = None
        T = lambda i: '.ctile[data-item="%s"]' % i
        async def grab(src, to, mid=None, sends=True):
            """A real drag; mid runs while the mouse button is held."""
            # both places in one step, and again when the page was just being drawn
            for _ in range(80):
                both = await pg.evaluate("q => { const e = q.map(x => document.querySelector(x)); if (!e.every(Boolean)) return null; e[0].scrollIntoView({ block: 'nearest' }); return e.map(x => { const r = x.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }); }", [src, to])
                if both: break
                await pg.wait_for_timeout(100)
            a, z = both
            await pg.mouse.move(a['x'] + a['width'] / 2, a['y'] + a['height'] / 2); await pg.mouse.down()
            await pg.mouse.move(a['x'] + a['width'] / 2 + 12, a['y'] + a['height'] / 2 + 12, steps=3)
            await pg.mouse.move(z['x'] + z['width'] / 2, z['y'] + z['height'] / 2, steps=6)
            if mid: await mid()
            await pg.mouse.move(z['x'] + z['width'] / 2 + 2, z['y'] + z['height'] / 2 + 2, steps=2)
            await pg.mouse.up()
            # A drop that sends something is done when nothing is busy any more, however slow the machine. One that sends nothing
            # has no answer to wait for: its tile must be free within a second, not by some later redraw.
            for _ in range(60 if sends else 4):
                await pg.wait_for_timeout(250)
                if not await stuck(): break
            if sends: await pg.wait_for_timeout(150)
        said = lambda: pg.evaluate("document.getElementById('status').textContent")
        stuck = lambda: pg.evaluate("document.querySelectorAll('.busy, .dragging, .dover, .dropping').length + (dragging ? 1 : 0)")
        worn = lambda b: pg.evaluate("b => (state.full.find(c => c.id === 'h1').items.find(i => i.b === b && i.equipped) || {}).id", b)

        print('One character view: the equipped slot')
        await fresh('one'); await grab(T('K2'), T('K1'))
        check(W['writes'] == [('EquipItem', 'K2', 'h1')], 'dropped on the equipped item of its slot: equipped, one request', W['writes'])
        check(await worn(KIN) == 'K2' and await pg.locator('.ctile.big' + '[data-item="K2"]').count() == 1, 'and the page shows it equipped', await worn(KIN))
        check(await stuck() == 0, 'nothing is left busy', await stuck())
        await pg.wait_for_timeout(3000); check(len(W['writes']) == 1, 'and no second request comes later', W['writes'])
        await fresh('one'); W['fail'] = 1623; await grab(T('K2'), T('K1'))
        check(len(W['writes']) == 1 and 'Refused by Bungie' in await said() and await stuck() == 0 and await worn(KIN) == 'K1', 'refused by Bungie: said once, not sent again, nothing left busy', (W['writes'], await said()))
        await fresh('one'); await grab(T('K2'), T('E1'))
        check(not W['writes'] and await stuck() == 0, 'another slot: nothing is sent, nothing left busy', W['writes'])
        check('Kinetic slot' in await said(), 'and the page says where it belongs', await said())
        await fresh('one'); await grab(T('H2'), T('H1'))
        check(not W['writes'] and 'Titan armor' in await said() and await stuck() == 0, 'armor of another class: nothing is sent, and it says why', (W['writes'], await said()))
        await fresh('one'); await grab(T('K2'), T('S1'))
        check(not W['writes'] and 'Kinetic slot' in await said(), 'the subclass slot takes nothing', (W['writes'], await said()))
        check(await pg.locator('#cView [data-item="S2"][draggable]').count() == 0 and await pg.locator('#cView [data-item="K1"][draggable]').count() == 0, 'a subclass and an equipped item are not draggable')
        await fresh('one'); await grab(T('K2'), '.chero')
        check(not W['writes'] and not await said(), 'let go beside every slot: nothing sent and nothing said', (W['writes'], await said()))
        await fresh('one'); await grab(T('K2'), T('E1')); await grab(T('K2'), '.chero'); await pg.evaluate("setStatus('')"); await grab(T('K3'), T('K1'))
        check(W['writes'] == [('EquipItem', 'K3', 'h1')] and not await said(), 'an earlier refusal is not repeated for a later drop that worked', (W['writes'], await said()))
        await fresh('one'); await pg.evaluate("setGameChanges('1:1', false); 0"); await pg.wait_for_timeout(200); await grab(T('K2'), T('K1'))
        check(not W['writes'] and len(await said()) > 10 and await stuck() == 0, 'in-game changes turned off: nothing is sent and the page says so', (W['writes'], await said()))
        await pg.evaluate("setGameChanges('1:1', true); 0")
        await fresh('one'); await grab(T('K2'), '#cTabs [data-vtab]')
        check(W['writes'] == [('TransferItem', 'K2', 'h1')] and await stuck() == 0, 'the Vault tab still works', W['writes'])

        print('All + vault: dropped where it was')
        await fresh('all'); await grab(T('V1'), T('V2'), sends=False)
        check(not W['writes'], 'a vault item dropped back on the vault: nothing is sent', W['writes'])
        check(await stuck() == 0, 'its tile is not left busy', await stuck())
        await pg.locator(T('V1')).click(timeout=3000) if not await stuck() else None
        check(await pg.locator('#cPop:not(.hidden)').count() == 1, 'and it still opens with a real click')
        await fresh('all'); await grab(T('K2'), T('K3'), sends=False)
        check(not W['writes'] and await stuck() == 0, 'a character item dropped back on its own cell: the same', (W['writes'], await stuck()))
        await fresh('all'); await grab(T('V1'), T('K1'))
        check(W['writes'] == [('TransferItem', 'V1', 'h1'), ('EquipItem', 'V1', 'h1')] and await worn(KIN) == 'V1', 'control: from the vault onto an equipped item moves it, then equips it', W['writes'])

        print('A refresh while the item is being dragged')
        read = lambda: pg.evaluate("scan({ force: true }).then(() => 1)")
        await fresh('all'); await grab(T('K2'), T('V1'), read)
        check(W['writes'] == [('TransferItem', 'K2', 'h1')] and await stuck() == 0, 'All + vault: it still goes to the vault', (W['writes'], await stuck(), await said()))
        await fresh('one'); await grab(T('K2'), T('K1'), read)
        check(W['writes'] == [('EquipItem', 'K2', 'h1')] and await stuck() == 0, 'One character view: it is still equipped, not moved', (W['writes'], await stuck(), await said()))
        await fresh('all'); await grab(T('K2'), T('V1'), lambda: pg.evaluate("state.full.forEach(c => { c.items = c.items.filter(i => i.id !== 'K2'); }); state.items = state.items.filter(i => i.id !== 'K2'); 0"))
        check(not W['writes'] and 'Bag Kinetic' in await said() and await stuck() == 0, 'an item that is gone after the refresh: nothing is sent, and the page says so', (W['writes'], await said()))
        check(not perr, 'no page errors', perr)
        await b.close()
    SRV.shutdown(); print('errors', errs)
asyncio.run(main())
