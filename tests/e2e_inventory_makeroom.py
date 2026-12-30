# 05M Phase 1: pending inventory changes must never make Make room send a move it would not otherwise send.
# Mocked Bungie that keeps answering with the profile from before every write (a late answer).
#   N1 "All to vault" with two postmaster copies of one item: the slot is free again after the first is vaulted, so
#      nothing else is moved out of the way (a redraw in the middle of the run once counted the first copy twice).
#   N2 an item with an accepted change Bungie has not shown yet (here: unlocked) is never picked by Make room.
import json, asyncio
from playwright.async_api import async_playwright
import _paths
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:400]))
    if not c: errs.append(m)

KIN, VAULT, PM = 1498876634, 138197802, 215593132
def gun(name): return {"displayProperties": {"name": name, "icon": "/g.png"}, "itemType": 3, "itemTypeDisplayName": "Hand Cannon", "inventory": {"tierType": 5, "bucketTypeHash": KIN}, "classType": 3}
LITE = {"500": gun('Mail Gun'), "501": gun('Carried Gun'), "502": gun('Worn Gun')}
ok = lambda r: {"ErrorCode": 1, "Response": r}

def profile(carried_state, pm_ids):
    inv = [{"itemHash": 501, "itemInstanceId": "K1", "bucketHash": KIN, "state": carried_state, "lockable": True}]
    inv += [{"itemHash": 500, "itemInstanceId": i, "bucketHash": PM, "lockable": True} for i in pm_ids]
    return {"responseMintedTimestamp": "2026-12-22T10:00:00Z",
            "characters": {"data": {"c1": {"characterId": "c1", "classType": 1, "light": 2000, "dateLastPlayed": "2026-11-26T00:00:00Z"}}},
            "profileInventory": {"data": {"items": []}},
            "characterInventories": {"data": {"c1": {"items": inv}}},
            "characterEquipment": {"data": {"c1": {"items": [{"itemHash": 502, "itemInstanceId": "E1", "bucketHash": KIN}]}}},
            "itemComponents": {"instances": {"data": {i: {"primaryStat": {"value": 550}} for i in ['K1', 'E1'] + pm_ids}}}}

async def run(b, capacity, carried_state, pm_ids, steps):
    ctx = await b.new_context(viewport={'width': 1280, 'height': 900}); await ctx.add_init_script(_paths.PLAYER_ON)
    writes, hooks = [], {}
    async def route(rt):
        u = rt.request.url
        if u.startswith('file:'): return await rt.continue_()
        if '/Manifest/DestinyInventoryBucketDefinition/' in u: body = ok({"itemCount": capacity, "category": 3, "hash": KIN})
        elif '/Manifest/DestinyInventoryItemDefinition/' in u:
            h = u.rstrip('/').split('/')[-1]; body = ok(dict(LITE.get(h, gun('Item')), hash=int(h), nonTransferrable=False, doesPostmasterPullHaveSideEffects=False))
        elif '/Manifest/' in u and 'Definition' in u: body = ok({})
        elif 'Destiny2/Manifest' in u: body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
        elif 'lite.json' in u: body = LITE
        elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42", "bungieNetUser": {"membershipId": "7", "displayName": "T"}})
        elif '/Actions/Items/' in u:
            d = json.loads(rt.request.post_data); writes.append((u.rstrip('/').split('/')[-1], d.get('itemId'))); body = ok(0)
            if 'hold' in hooks: await hooks['hold'](writes[-1])
        elif '/Profile/' in u and '/Item/' not in u: body = ok(profile(carried_state, pm_ids))
        else: body = ok({})
        await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"})
    await ctx.route('**/*', route)
    await ctx.add_init_script("if (!localStorage.getItem('apiKey')){ localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'t', exp: Date.now()+3600e3, bnetId:'7'})); }")
    pg = await ctx.new_page()
    pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
    await pg.goto(_paths.file_uri('vault.html'))
    await pg.wait_for_selector('.vit', timeout=20000)
    await pg.wait_for_function("!state.scanning && gameChangesOn() && document.querySelector('#btnPM')", timeout=20000)
    await pg.wait_for_timeout(500)
    await steps(pg, writes, hooks)
    await ctx.close()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])

        async def all_to_vault(pg, writes, hooks):
            await pg.click('#btnPM'); await pg.wait_for_selector('[data-pmallv="c1"]')
            await pg.click('[data-pmallv="c1"]')
            await pg.wait_for_timeout(5000)
            check(writes == [('PullFromPostmaster', 'P1'), ('TransferItem', 'P1'), ('PullFromPostmaster', 'P2'), ('TransferItem', 'P2')],
                  'N1 All to vault sends one pull and one move per item and no Make room move', writes)
        # equipped + one carried + one pulled = 3 of 3: full only if the already vaulted copy were still counted
        await run(b, 3, 0, ['P1', 'P2'], all_to_vault)

        async def scan_during_run(pg, writes, hooks):
            # a background scan lands after the first pull was accepted and before its move to the vault is
            async def hold(w):
                if w == ('TransferItem', 'P1'):
                    asyncio.ensure_future(pg.evaluate("scan({ silent: true, manual: true })"))
                    await asyncio.sleep(1.5)
            hooks['hold'] = hold
            await pg.click('#btnPM'); await pg.wait_for_selector('[data-pmallv="c1"]')
            await pg.click('[data-pmallv="c1"]')
            await pg.wait_for_timeout(7000)
            check(writes == [('PullFromPostmaster', 'P1'), ('TransferItem', 'P1'), ('PullFromPostmaster', 'P2'), ('TransferItem', 'P2')],
                  'N3 a scan in the middle of All to vault adds no Make room move', writes)
        await run(b, 3, 0, ['P1', 'P2'], scan_during_run)

        async def pending_not_moved(pg, writes, hooks):
            await pg.evaluate("setLock(state.items.find(i => i.id === 'K1'), false)")
            await pg.wait_for_timeout(600)
            check(await pg.evaluate("InvModel.open('K1') && !state.items.find(i => i.id === 'K1').locked"), 'N2 setup: the unlock is accepted and still pending')
            del writes[:]
            await pg.click('#btnPM'); await pg.wait_for_selector('[data-pmall="c1"]')
            await pg.click('[data-pmall="c1"]')
            await pg.wait_for_timeout(3000)
            check(not writes, 'N2 a full slot whose only unlocked item has a pending change: nothing is moved or pulled', writes)
        # equipped + one carried = 2 of 2: a pull needs room, and K1 is the only candidate
        await run(b, 2, 1, ['P1'], pending_not_moved)
        await b.close()

asyncio.run(main())
print('errors', errs)
