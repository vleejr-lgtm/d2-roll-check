# 05M live acceptance failures, on the built cloud site with a Bungie that answers late, like the real one did:
# accepted writes are not in the next profile or item reads, and older answers can arrive after newer ones.
# The fake Bungie never moves anything by itself, so every read is stale until this test says otherwise.
#
# Reproduction for docs/05m-inventory-reliability-proposal.md: it FAILS on main 02be3113, on purpose. It lives in
# tests/repro/ so tests/run_all.py does not run it; Phase 1 moves it back. Recorded results: tests/repro/README.md.
# Run: python tests/repro/inventory_sync.py
# Behavior checks (design neutral): grid, lock icons, equipped slot, location, requests sent, card status.
# Checks that assume the proposed design and will change with it: the `.tx-pending` mark, the `invLedger` key and
# its 3 minute limit, `invReceipts`. Needs `npm ci` in worker/app (Miniflare). Nothing leaves this machine.
import json, asyncio, subprocess, os
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # tests/ (server.mjs lives under it)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:500]))
    if not c: errs.append(m)
C1, C2 = '100501', '100502'
VAULT, KIN = 138197802, 1498876634
NAMES = {111: 'Autumn Wind', 333: 'Carried', 444: 'Worn'}
LITE = {str(h): {"displayProperties": {"name": n, "icon": "/i.png"}, "itemType": 3, "itemTypeDisplayName": "Hand Cannon",
        "inventory": {"tierType": 5, "bucketTypeHash": KIN}, "classType": 3} for h, n in NAMES.items()}
DEFS = {'/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/%d/' % h: dict(LITE[str(h)], hash=h, doesPostmasterPullHaveSideEffects=False, nonTransferrable=False) for h in NAMES}
DEFS['/Platform/Destiny2/Manifest/DestinyInventoryBucketDefinition/%d/' % KIN] = {"hash": KIN, "itemCount": 10, "category": 3}
# two copies of Autumn Wind (9111 and 9112), one carried weapon, one equipped weapon
ITEMS = {'9111': {'itemHash': 111}, '9112': {'itemHash': 111}, '9333': {'itemHash': 333, 'characterId': C1}, '9444': {'itemHash': 444, 'characterId': C1}}
T = lambda s: '2026-12-22T10:00:%02dZ' % s
def profile(mint=0, state=None, where=None, equipped='9444'):
    state, where = state or {}, dict({'9111': 'vault', '9112': 'vault', '9333': C1, '9444': C1}, **(where or {}))
    inv, eq, vault = {C1: [], C2: []}, {C1: [], C2: []}, []
    for iid, w in where.items():
        h = ITEMS[iid]['itemHash']
        x = {"itemHash": h, "itemInstanceId": iid, "bucketHash": VAULT if w == 'vault' else KIN, "state": state.get(iid, 0), "lockable": True}
        (vault if w == 'vault' else eq[w] if iid == equipped else inv[w]).append(x)
    ch = {"classType": 1, "light": 2000, "dateLastPlayed": "2026-11-30T00:00:00Z", "raceHash": 1, "emblemPath": "/e.png"}
    return {"responseMintedTimestamp": T(mint),
            "characters": {"data": {C1: dict(ch, characterId=C1), C2: dict(ch, characterId=C2, classType=2, dateLastPlayed="2026-11-01T00:00:00Z")}},
            "profileInventory": {"data": {"items": vault}},
            "characterInventories": {"data": {c: {"items": v} for c, v in inv.items()}},
            "characterEquipment": {"data": {c: {"items": v} for c, v in eq.items()}},
            "itemComponents": {"instances": {"data": {i: {"primaryStat": {"value": 550}} for i in where}}}}
CARDS = "JSON.parse(localStorage.getItem('stream')||'[]').filter(e=>e.kind==='txn')"
V = "document.querySelector('.vit') !== null"
CH = "document.querySelector('[data-item=\"9333\"]') !== null"
LOCKS = "Object.fromEntries(['9111','9112'].map(id => [id, !!(state.items.find(i=>i.id===id)||{}).locked]))"
ICON = "!!document.querySelector('.vit[data-roll=\"9111\"] .lockicon.locked')"
EQ = "((state.full.find(c=>c.id==='100501')||{items:[]}).items.find(i=>i.equipped)||{}).id"
AT = "state.full.flatMap(c=>c.items.filter(i=>i.id==='9333').map(()=>c.id)).concat(state.vault.filter(i=>i.id==='9333').map(()=>'vault'))"

async def until(pg, expr, timeout=20):
    for _ in range(int(timeout * 10)):
        try:
            if await pg.evaluate(expr): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    check(False, 'timed out waiting for ' + expr); return False

async def work(pg, app, ask):
    posts = []
    pg.on('request', lambda r: posts.append((r.url.rsplit('/', 1)[-1], (r.post_data_json or {}).get('itemId'))) if '/api/actions/' in r.url else None)
    await pg.goto(app + '/index.html')
    await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session')
    await pg.evaluate("document.getElementById('btnAuth').click()")
    await pg.wait_for_selector('#clTrusted')
    async with pg.expect_navigation(url=lambda u: u.startswith(app + '/index.html'), timeout=20000): await pg.click('[data-cldlg="go"]')
    await until(pg, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && localStorage.getItem('acctOwner') === '100:100001'")
    bungie = lambda **k: ask('profile ' + json.dumps(profile(**k)))
    async def open_page(name='vault.html', ready=V, clean=True):
        await pg.goto(app + '/' + name); await until(pg, ready)
        await until(pg, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && !state.scanning")
        await pg.evaluate("setGameChanges('100:100001', true, 'user')"); await until(pg, "gameChangesOn('100:100001') === true")
        await pg.wait_for_timeout(300)
        if clean:
            await pg.evaluate("['stream','invLedger'].forEach(k=>localStorage.removeItem(k)); sessionStorage.removeItem('invReceipts'); Object.keys(localStorage).filter(k=>k.startsWith('writeHold:')).forEach(k=>localStorage.removeItem(k)); 0")
            await reload(); del posts[:]
    async def reload():
        await pg.evaluate("(async()=>{ while (state.scanning) await new Promise(r=>setTimeout(r,100)); await scan({force:true, manual:true}); })()")
        await pg.wait_for_timeout(200)

    # ---- locking: a late answer must not take the lock away, duplicates stay apart ----
    bungie(mint=10); await open_page()
    await pg.click('[data-act="lock"][data-id="9111"]')
    await until(pg, "state.items.find(i=>i.id==='9111').locked")
    await pg.wait_for_timeout(600); await reload()
    check(await pg.evaluate(LOCKS) == {'9111': True, '9112': False} and await pg.evaluate(ICON), 'a stale answer after Lock: the locked copy still shows locked, its duplicate does not', (await pg.evaluate(LOCKS), await pg.evaluate(ICON)))
    check((await pg.evaluate(CARDS))[0]['status'] != 'verified', 'and nothing is called Verified from the app\'s own memory of the click', await pg.evaluate(CARDS))
    check(await pg.evaluate("!!document.querySelector('.vit[data-roll=\"9111\"].tx-pending')"), 'the item is marked as waiting for Bungie')
    # Bungie catches up: the card confirms by itself (bounded follow-up reads), with no click or reload
    bungie(mint=20, state={'9111': 1})
    check(await until(pg, CARDS + "[0].status === 'verified'", 45), 'once Bungie shows it, the card verifies by itself')
    await reload()
    check(not await pg.evaluate("!!document.querySelector('.vit[data-roll=\"9111\"].tx-pending')"), 'the waiting mark goes')
    bungie(mint=10); await reload()
    check((await pg.evaluate(LOCKS))['9111'] is True, 'an older answer arriving later does not undo it')
    await open_page('character.html', CH, clean=False)
    check(await pg.evaluate("!!state.vault.find(i=>i.id==='9111').locked"), 'the same on another page after navigating there')
    bungie(mint=30); await reload()
    check(await pg.evaluate("!state.vault.find(i=>i.id==='9111').locked"), 'a genuinely newer change from the game or DIM still comes through')

    # ---- equip: the slot must not flip back and forth ----
    bungie(mint=10); await open_page('character.html', CH)
    await pg.evaluate("equipItem(state.full.flatMap(c=>c.items).find(i=>i.id==='9333'), '100501')")
    await pg.wait_for_timeout(400); await reload()
    check(await pg.evaluate(EQ) == '9333', 'a stale answer after Equip: the new weapon stays in the slot', await pg.evaluate(EQ))
    bungie(mint=20, equipped='9333'); await reload()
    bungie(mint=10); await reload()
    check(await pg.evaluate(EQ) == '9333', 'and an older answer later does not bring the old weapon back', await pg.evaluate(EQ))
    bungie(mint=30, equipped='9444'); await reload()
    check(await pg.evaluate(EQ) == '9444', 'a newer external equip is shown')

    # ---- character to character while Bungie's reads lag ----
    bungie(mint=10); await open_page('character.html', CH)
    o = await pg.evaluate("pullTo(state.full.flatMap(c=>c.items).find(i=>i.id==='9333'), '100502').then(()=>'ok', e=>e.message)")
    check(o == 'ok' and [p[0] for p in posts] == ['transferItem', 'transferItem'], 'both legs of a character to character move are sent while the reads still show the start', (o, posts))
    await reload()
    check(await pg.evaluate(AT) == ['100502'], 'and the item is shown on the other character', await pg.evaluate(AT))
    bungie(mint=20, where={'9333': 'vault'}); await reload()
    check(await pg.evaluate(AT) == ['100502'], 'a half way answer does not send it back to the vault', await pg.evaluate(AT))

    # ---- vault straight into the equipped slot ----
    bungie(mint=10); await open_page('character.html', CH)
    o = await pg.evaluate("moveItem(state.vault.find(i=>i.id==='9111'), '100501', true).then(()=>'ok', e=>e.message)")
    check(o == 'ok' and posts == [('transferItem', '9111'), ('equipItem', '9111')], 'Vault to equipped: the move and the equip are both sent', (o, posts))
    await reload()
    check(await pg.evaluate(EQ) == '9111', 'and it is shown equipped', await pg.evaluate(EQ))

    # ---- a real outside change between the steps is still refused ----
    bungie(mint=10); await open_page('character.html', CH)
    async def elsewhere(rt):   # after the first leg, another app moves it to a third place
        resp = await rt.fetch()
        if rt.request.post_data_json.get('transferToVault'): ask('items ' + json.dumps({'9333': {'itemHash': 333, 'characterId': '100503'}}))
        await rt.fulfill(response=resp)
    await pg.route('**/api/actions/transferItem', elsewhere)
    o = await pg.evaluate("pullTo(state.full.flatMap(c=>c.items).find(i=>i.id==='9333'), '100502').then(()=>'ok', e=>e.message)")
    c = (await pg.evaluate(CARDS))[0]
    check(o != 'ok' and c.get('status') == 'partial', 'a change from outside is still seen and stops the move', (o, c.get('status')))
    await pg.unroute('**/api/actions/transferItem', elsewhere); ask('items ' + json.dumps({'9333': {'itemHash': 333, 'characterId': C1}}))

    # ---- an unknown outcome is never drawn as done ----
    bungie(mint=10); await open_page()
    ask('next write network')
    await pg.evaluate("setLock(state.items.find(i=>i.id==='9111'), true).catch(()=>0)")
    await reload()
    check((await pg.evaluate(LOCKS))['9111'] is False and len(posts) == 1, 'unknown outcome: not shown as locked, not resent', (await pg.evaluate(LOCKS), posts))

    # ---- the accepted change is forgotten after a bounded time ----
    bungie(mint=10); await open_page()
    await pg.click('[data-act="lock"][data-id="9111"]'); await until(pg, "state.items.find(i=>i.id==='9111').locked")
    await pg.wait_for_timeout(500)
    # (design specific: expire the proposed ledger entry; without a ledger there is nothing to expire)
    await pg.evaluate("(()=>{ const L = JSON.parse(localStorage.getItem('invLedger') || 'null'); if (!L) return; for (const k in L.items) L.items[k].until = Date.now() - 1; localStorage.setItem('invLedger', JSON.stringify(L)); })()")
    await reload()
    check((await pg.evaluate(LOCKS))['9111'] is False, 'no indefinite override: if Bungie never shows it, Bungie\'s answer wins after the limit')

async def main():
    srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site', '--writes-enabled'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=os.path.dirname(HERE))
    def ask(cmd):
        srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
    try:
        line = srv.stdout.readline()
        if not line.startswith('{'):
            check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
        info = json.loads(line); app = info['origin']
        ask('profile ' + json.dumps(profile())); ask('items ' + json.dumps(ITEMS)); ask('definitions ' + json.dumps(DEFS))
        ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}))
        args = ['--host-resolver-rules=MAP www.bungie.net 127.0.0.1:%d, MAP * ~NOTFOUND, EXCLUDE localhost' % info['bungiePort']]
        async with async_playwright() as p:
            b = await p.chromium.launch(args=args)
            try:
                ctx = await b.new_context(ignore_https_errors=True, viewport={'width': 1280, 'height': 900})
                async def bnet(rt):
                    hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
                    u = rt.request.url
                    if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps(LITE), headers=hdr)
                    if '/common/' in u: return await rt.fulfill(body='{}', headers=hdr)
                    return await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {}}), headers=hdr)
                await ctx.route('https://www.bungie.net/Platform/**', bnet)
                await ctx.route('https://www.bungie.net/common/**', bnet)
                await ctx.route('https://raw.githubusercontent.com/**', lambda rt: rt.fulfill(status=200, body='dimwishlist:item=1&perks=2\n', headers={"access-control-allow-origin": "*"}))
                pg = await ctx.new_page()
                pageerrors = []
                pg.on('pageerror', lambda e: pageerrors.append(str(e)))
                try: await work(pg, app, ask)
                except Exception as e: check(False, 'run stopped', e)
                check(not pageerrors, 'no page errors', pageerrors[:5])
            finally:
                await b.close()
    finally:
        try: srv.stdin.close(); srv.wait(timeout=20)
        except Exception: srv.kill()

asyncio.run(main())
print('errors', errs)
