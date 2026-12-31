# 05M live acceptance failures, on the built cloud site with a Bungie that answers late, like the real one did:
# accepted writes are not in the next profile or item reads, and older answers can arrive after newer ones.
# The fake Bungie never moves anything by itself, so every read is stale until this test says otherwise.
#
# Checks for docs/05m-inventory-reliability-proposal.md and docs/05m-phase1-plan.md. Since Phase 1 only the five
# Phase 3 checks fail here; tests/e2e_cloud_sync.py runs this file and expects exactly those. See tests/repro/README.md.
# Run: python tests/repro/inventory_sync.py (or tests/e2e_cloud_sync.py)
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
NAMES = {111: 'Autumn Wind', 333: 'Carried', 444: 'Worn', 555: 'Second carried'}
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
        # a pending change survives navigation (it is meant to): the one a previous scenario left is removed before loading
        if clean: await pg.evaluate("localStorage.removeItem('invLedger'); localStorage.removeItem('invMint'); typeof evWipe === 'function' && evWipe()")   # a new scenario rewinds the fake mint times
        await pg.goto(app + '/' + name); await until(pg, ready)
        await until(pg, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && !state.scanning")
        await pg.evaluate("setGameChanges('100:100001', true, 'user')"); await until(pg, "gameChangesOn('100:100001') === true")
        await pg.wait_for_timeout(300)
        if clean:
            await pg.evaluate("['stream','invLedger'].forEach(k=>localStorage.removeItem(k)); sessionStorage.removeItem('invReceipts'); writeHold.clear(); evWipe()")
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
    check(o == 'ok' and [p[0] for p in posts] == ['transferItem', 'transferItem'], 'P3-1 both legs of a character to character move are sent while the reads still show the start', (o, posts))
    await reload()
    check(await pg.evaluate(AT) == ['100502'], 'P3-2 and the item is shown on the other character', await pg.evaluate(AT))
    bungie(mint=20, where={'9333': 'vault'}); await reload()
    check(await pg.evaluate(AT) == ['100502'], 'P3-3 a half way answer does not send it back to the vault', await pg.evaluate(AT))

    # ---- vault straight into the equipped slot ----
    bungie(mint=10); await open_page('character.html', CH)
    o = await pg.evaluate("moveItem(state.vault.find(i=>i.id==='9111'), '100501', true).then(()=>'ok', e=>e.message)")
    check(o == 'ok' and posts == [('transferItem', '9111'), ('equipItem', '9111')], 'P3-4 Vault to equipped: the move and the equip are both sent', (o, posts))
    await reload()
    check(await pg.evaluate(EQ) == '9111', 'P3-5 and it is shown equipped', await pg.evaluate(EQ))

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
    await cases(pg, app, ask, posts, bungie, open_page, reload)

# ---- Cases from the owner's Phase 0 staging run (2026-12-22, build 11e2ca26) ----
VS = "state.vslots ? state.vslots.used : null"
SHOWN = "(id => { const e = document.querySelector('[data-item=\"'+id+'\"]'); if (!e) return null; if (e.closest('.deq')) return 'equipped ' + e.closest('.deq').dataset.eqc; const c = e.closest('.dcell'); return c ? (c.dataset.dc || 'vault') : null; })"
WORN_TILE = "(document.querySelector('.deq[data-eqc=\"100501\"]') || {dataset:{}}).dataset.item"
WHERE = "(id => state.full.flatMap(c => c.items.filter(i => i.id === id).map(() => c.id)).concat(state.vault.filter(i => i.id === id).map(() => 'vault')))"

async def cases(pg, app, ask, posts, bungie, open_page, reload):
    ITEMS['9555'] = {'itemHash': 555, 'characterId': C1}
    base = {k: dict(v) for k, v in ITEMS.items()}
    both = {'9555': C1}
    async def fresh(mode='one', mint=10, ready='9333', **k):
        ask('items ' + json.dumps(base))
        bungie(mint=mint, where=k.pop('where', both), **k)
        await pg.evaluate("localStorage.setItem('charMode', '%s')" % mode)
        await open_page('character.html', "document.querySelector('[data-item=\"%s\"]') !== null" % ready)
    async def later_read(t0):   # the page's own follow-up read (refreshSoon) has happened
        await until(pg, 'state.lastScan > %d && !state.scanning' % t0, 30)
        await pg.wait_for_timeout(300)
    now = lambda: pg.evaluate('Date.now()')
    async def button(iid, act='vault'):
        await pg.click('[data-item="%s"]' % iid)
        await pg.click('#cPop [data-a="%s"]' % act)
        await until(pg, "document.getElementById('cPop').classList.contains('hidden')")
    async def card(iid):
        return next((c for c in await pg.evaluate(CARDS) if str(c.get('itemId')) == iid), {})

    async def equip_verified_but_not_shown():
        await fresh('all')
        ask('items ' + json.dumps({'9333': {'itemHash': 333, 'characterId': C1, 'equipped': True}, '9444': {'itemHash': 444, 'characterId': C1, 'equipped': False}}))
        t0 = await now()
        await pg.drag_and_drop('[data-item="9333"][draggable="true"]', '.deq[data-eqc="100501"]')
        await until(pg, CARDS + ".some(c => c.status === 'accepted')", 30)
        check(await pg.evaluate(WORN_TILE) == '9333', 'A1 the card says Accepted, not Verified, while the profile is late: the equipped tile shows the new weapon', await pg.evaluate(WORN_TILE))
        await later_read(t0)
        check(await pg.evaluate(WORN_TILE) == '9333' and (await card('9333')).get('status') == 'accepted',
              'A2 and still does after the follow-up read answers late', (await pg.evaluate(WORN_TILE), (await card('9333')).get('status')))

    async def two_in_succession():
        await fresh()
        await button('9333'); await button('9555')
        t1 = await now()
        check([p[1] for p in posts] == ['9333', '9555'], 'C1 two quick button transfers send one write each', posts)
        await later_read(t1)
        a, b = await pg.evaluate(WHERE, '9333'), await pg.evaluate(WHERE, '9555')
        check(a == ['vault'] and b == ['vault'], 'C2 neither item goes back to the character when reads answer late', (a, b))
        # an answer that has caught up with only the first of the two
        bungie(mint=20, where={'9333': 'vault', '9555': C1}); await reload()
        a, b = await pg.evaluate(WHERE, '9333'), await pg.evaluate(WHERE, '9555')
        check(a == ['vault'] and b == ['vault'], 'C3 a read showing only one transfer keeps the other one', (a, b))
        check((await card('9333')).get('status') == 'verified' and (await card('9555')).get('status') != 'verified',
              'C4 and verifies only the one it shows', ((await card('9333')).get('status'), (await card('9555')).get('status')))

    async def repeated_and_older():
        await fresh(mint=20, ready='9444', where={'9333': 'vault', '9555': C1})   # the one-character view does not draw the vault
        n = len(await pg.evaluate("JSON.parse(localStorage.getItem('stream')||'[]')"))
        await reload(); await reload()
        m = len(await pg.evaluate("JSON.parse(localStorage.getItem('stream')||'[]')"))
        check(await pg.evaluate(WHERE, '9333') == ['vault'] and m == n, 'D1 the same snapshot twice changes nothing and logs nothing', (await pg.evaluate(WHERE, '9333'), n, m))
        bungie(mint=10, where=both); await reload()
        check(await pg.evaluate(WHERE, '9333') == ['vault'], 'D2 an older snapshot arriving afterwards is not applied', await pg.evaluate(WHERE, '9333'))
        log = await pg.evaluate("JSON.parse(localStorage.getItem('stream')||'[]').filter(e => e.kind !== 'txn').map(e => e.kind)")
        check(not log, 'D3 and creates no drop or dismantle entries', log)

    async def parity():
        seen = {}
        for how in ('button', 'drag'):
            await fresh()
            t0 = await now()
            if how == 'button': await button('9333')
            else:
                await pg.drag_and_drop('[data-item="9333"][draggable="true"]', '[data-vtab]')
                await until(pg, WHERE + "('9333')[0] === 'vault'")
            await later_read(t0)
            seen[how] = await pg.evaluate(WHERE, '9333')
            check(seen[how] == ['vault'], 'E1 %s: the transfer survives a late read' % how, seen[how])
        check(seen['button'] == seen['drag'], 'E2 button and drag end in the same place', seen)

    async def counts():
        await fresh(where={'9333': C1, '9555': C1, '9111': 'vault', '9112': 'vault'})
        before = await pg.evaluate(VS)
        t0 = await now()
        await button('9333')
        shown, used = await pg.evaluate('state.vault.length'), await pg.evaluate(VS)
        check(used == before + 1 and used == shown, 'F1 as soon as Bungie accepts, the vault count includes the item', (before, used, shown))
        await later_read(t0)
        shown, used = await pg.evaluate('state.vault.length'), await pg.evaluate(VS)
        check(used == before + 1 and used == shown, 'F2 and still does after a late read', (before, used, shown))

    async def outside_changes():
        await fresh()
        t0 = await now(); await button('9333'); await later_read(t0)
        bungie(mint=20, where={'9333': 'vault', '9555': C1}); await reload()
        bungie(mint=30, where={'9333': C2, '9555': C1}); await reload()
        check(await pg.evaluate(WHERE, '9333') == [C2], 'G1 a later move made in DIM or the game is shown', await pg.evaluate(WHERE, '9333'))
        await fresh()
        t0 = await now(); await button('9333'); await later_read(t0)
        bungie(mint=20, where={'9333': C2, '9555': C1}); await reload()
        check(await pg.evaluate(WHERE, '9333') == [C2], 'G2 a newer answer with a third place is accepted even before ours was seen', await pg.evaluate(WHERE, '9333'))

    async def ambiguous():
        await fresh()
        ask('next write network')
        await pg.click('[data-item="9333"]'); await pg.click('#cPop [data-a="vault"]')
        await until(pg, CARDS + ".some(c => String(c.itemId) === '9333' && c.status === 'unknown')")
        check(await pg.evaluate(WHERE, '9333') == [C1], 'H1 an unknown outcome is not drawn as moved', await pg.evaluate(WHERE, '9333'))
        o = await pg.evaluate("transfer(state.full.flatMap(c => c.items).find(i => i.id === '9333'), true, '100501').then(() => 'sent', e => e.message)")
        await reload()
        check(len(posts) == 1 and o != 'sent', 'H2 asking again sends nothing', (posts, o))

    async def stable_order():
        await fresh('all', where={'9111': 'vault', '9112': 'vault', '9333': C1, '9555': C1, '9444': C1}, ready='9111')
        order = "[...document.querySelectorAll('.dvault [data-item], .dinv [data-item]')].map(e => e.dataset.item).join(',')"
        before = await pg.evaluate(order)
        turned = profile(mint=20, where={'9111': 'vault', '9112': 'vault', '9333': C1, '9555': C1, '9444': C1})
        turned['profileInventory']['data']['items'].reverse()
        turned['characterInventories']['data'][C1]['items'].reverse()
        ask('profile ' + json.dumps(turned)); await reload()
        check(await pg.evaluate(order) == before, 'I1 the same items sent in another order are drawn in the same order', (before, await pg.evaluate(order)))

    async def reads_stop():
        follow = []
        seen = lambda r: follow.append(1) if '/api/bungie/profile?components=102,201,205' in r.url.replace('%2C', ',') else None
        await fresh(ready='9333')
        pg.on('request', seen)
        t0 = await now(); await button('9333')
        bungie(mint=20, where={'9333': 'vault', '9555': C1})
        await until(pg, CARDS + ".some(c => c.status === 'verified')", 30)
        await later_read(t0)
        n = len(follow)
        await pg.wait_for_timeout(17000)   # past the 15 second follow-up
        pg.remove_listener('request', seen)
        check(len(follow) == n and len(follow) <= 6, 'J1 once verified no further follow-up read is made', (n, len(follow)))

    def follow_counter():
        hits = []
        def seen(r):
            if '/api/bungie/profile?components=102,201,205' in r.url.replace('%2C', ','): hits.append(1)
        pg.on('request', seen)
        return hits, lambda: pg.remove_listener('request', seen)

    async def replaced_equip():
        await fresh()
        await button('9333', 'equip'); await button('9555', 'equip')
        bungie(mint=20, where=both, equipped='9555')
        await until(pg, CARDS + ".some(c => String(c.itemId) === '9555' && c.status === 'verified')", 30)
        await pg.wait_for_timeout(1500)
        old = await card('9333')
        check(not await pg.evaluate("!!document.querySelector('.tx-pending')") and await pg.evaluate('InvModel.unsettled()') == 0,
              'L1 after a second equip replaces the first, nothing is left waiting', await pg.evaluate('InvModel.unsettled()'))
        check(old.get('status') == 'replaced', 'L2 the replaced equip\'s card says so and is never called verified', old)
        hits, off = follow_counter()
        await pg.wait_for_timeout(17000)
        off()
        check(not hits, 'L3 and no further follow-up read is made', len(hits))

    async def older_answer_showing_the_target():
        lk = "!!(state.full.flatMap(c => c.items).find(i => i.id === '9333') || {}).locked"
        await fresh()
        t0 = await now(); await button('9333'); await later_read(t0)
        bungie(mint=5, where={'9333': 'vault', '9555': C1}); await reload()   # from before the item was on the character
        a, b = await pg.evaluate(WHERE, '9333'), await pg.evaluate("InvModel.waiting('9333')")
        check(a == ['vault'] and b, 'R1 an older answer showing the destination neither settles nor undoes a transfer', (a, b))
        bungie(mint=20, where={'9333': 'vault', '9555': C1}); await reload()
        check(await pg.evaluate(WHERE, '9333') == ['vault'] and not await pg.evaluate("InvModel.waiting('9333')"), 'R2 a newer one settles it')
        await fresh()
        t0 = await now(); await button('9333', 'lock'); await pg.wait_for_timeout(2500)
        bungie(mint=5, where=both, state={'9333': 1}); await reload()
        a, b = await pg.evaluate(lk), await pg.evaluate("InvModel.waiting('9333')")
        check(a and b, 'R3 an older locked answer neither settles nor undoes a lock', (a, b))

    async def read_budget():
        await fresh()
        await pg.evaluate("(()=>{ localStorage.setItem('invLedger', JSON.stringify({ v: 1, owner: '100:100001', seq: 0, reads: Array(6).fill(Date.now()), items: {} })); })()")
        await button('9333')
        await pg.wait_for_timeout(2500)   # the write's own confirmation read asks for the same components
        hits, off = follow_counter()
        await pg.wait_for_timeout(15000)   # past the 5 and 15 second follow-ups
        off()
        check(not hits, 'J2 with 6 follow-up reads already made in 3 minutes, no more are made', len(hits))

    async def never_a_cleanup_candidate():
        ask('items ' + json.dumps(base)); bungie(mint=10, where=both)
        await open_page('index.html#weapons', "typeof state === 'object' && !state.scanning && (state.items || []).some(i => i.id === '9333')")
        # a copy that would be a candidate with nothing pending
        setup = "(()=>{ const i = state.items.find(x => x.id === '9333'); i.ev = Object.assign({}, i.ev, { cleanup: 'candidate', protection: Object.assign({}, i.ev.protection, { status: 'none' }) }); if (i.v2) i.v2.protect = []; if (i.r) i.r.isMine = false; i.locked = false; i.equipped = false; return [cleanOk(i), isProtected(i)]; })()"
        before = await pg.evaluate(setup)
        await pg.evaluate("transfer(state.items.find(i => i.id === '9333'), true, '100501')")
        await pg.wait_for_timeout(400)
        after = await pg.evaluate("(()=>{ const i = state.items.find(x => x.id === '9333'); return [cleanOk(i), isProtected(i)]; })()")
        check(before == [True, False] and after == [False, True], 'M1 My Weapons: a copy with a pending change is protected, not a cleanup candidate', (before, after))
        armor = "ArmorView.eligibility({ v: 'trash', rated: true, stale: '', equipped: false, locked: false, loadout: false, tags: [], protect: false, pending: %s }).cl"
        a, b = await pg.evaluate(armor % 'false'), await pg.evaluate(armor % 'true')
        check(a == 'candidate' and b != 'candidate', 'M2 Armor: the shared cleanup decision excludes a pending piece', (a, b))
        why = await pg.evaluate("WeaponView.fromSaved('9333', { locked: false, equipped: false }).pw")
        check('Waiting for Bungie to show a change' in why, 'M3 Vault and Characters filters list a pending weapon as protected', why)

    async def outside_change_before_ours_was_seen():
        await fresh()
        t0 = await now(); await button('9333'); await later_read(t0)
        bungie(mint=20, where=both); await reload()     # moved back in DIM before Bungie ever showed our move
        held = await pg.evaluate(WHERE, '9333')
        await pg.evaluate("(()=>{ const L = JSON.parse(localStorage.getItem('invLedger')); for (const k in L.items) L.items[k].until = Date.now() - 1; localStorage.setItem('invLedger', JSON.stringify(L)); })()")
        await reload()
        check(held == ['vault'] and await pg.evaluate(WHERE, '9333') == [C1],
              'G3 a move back that Bungie showed before ours is held, then drawn once the 3 minutes are over', (held, await pg.evaluate(WHERE, '9333')))

    async def switch_account():
        await fresh()
        await button('9333')
        had = await pg.evaluate("!!localStorage.getItem('invLedger')")
        await pg.evaluate("switchOwner('100:999999')")
        check(had and await pg.evaluate("localStorage.getItem('invLedger')") is None, 'K2 switching account deletes the pending changes', had)
        await pg.evaluate("switchOwner('100:100001')")

    async def sign_out():
        await fresh()
        await button('9333')
        had = await pg.evaluate("!!localStorage.getItem('invLedger')")
        await pg.evaluate("signOut()")
        await pg.wait_for_timeout(500)
        check(had and await pg.evaluate("localStorage.getItem('invLedger')") is None, 'K1 signing out deletes the pending changes', had)
        hits, off = follow_counter()
        await pg.wait_for_timeout(17000)
        off()
        check(not hits, 'K3 and no follow-up read is made afterwards', len(hits))

    # ---- the owner's staging run on 126703e4 (2026-12-22): moved and verified, then refused on the way back ----
    TELEMETRY = "(() => { opsFlush(); const t = JSON.parse(localStorage.getItem('opsTelemetry') || '{}'), c = {}; for (const d of Object.values(t.lat || {})) for (const [k, v] of Object.entries(d.c || {})) c[k] = (c[k] || 0) + v; let err = 0; for (const d of Object.values(t.days || {})) err += (d['action:TransferItem'] || {}).err || 0; return { c, err, text: JSON.stringify(t) }; })()"
    async def return_refused_while_item_read_is_late():
        away = {'9111': 'vault', '9333': C1, '9555': C1, '9444': C1}
        await fresh('all', where=away, ready='9111')
        await pg.evaluate("opsClear(); 0")
        move = "moveItem(state.full.flatMap(c => c.items).concat(state.vault).find(i => i.id === '9111'), %s, false).then(() => 'ok', e => e.message)"
        o = await pg.evaluate(move % "'100501'")
        bungie(mint=20, where=dict(away, **{'9111': C1})); await reload()     # the profile catches up, the single item read has not
        check(o == 'ok' and await until(pg, CARDS + ".some(c => String(c.itemId) === '9111' && c.status === 'verified')", 30), 'Q1 moved to the Hunter and verified from the profile', o)
        sent = len(ask('writes'))
        # the page waits for the item read itself since Dec 28 2026 (e2e_transfer_settle.py). Switched off here: these check the server's own refusal
        await pg.evaluate("window.__moved = InvModel.moved; InvModel.moved = () => null; 0")
        o = await pg.evaluate(move % 'null')
        check('item check shows something else' in o and 'Nothing was sent' in o and len(ask('writes')) == sent and await pg.evaluate(WHERE, '9111') == [C1],
              'Q2 the return is refused while the item read is late: nothing is sent to Bungie', (o, await pg.evaluate(WHERE, '9111')))
        await reload(); o = await pg.evaluate(move % 'null')
        check('item check shows something else' in o and len(ask('writes')) == sent, 'Q3 a manual refresh does not change that: it never reads the item', o)
        t = await pg.evaluate(TELEMETRY)
        check(t['c'].get('refused.item_moved') == 2 and t['c'].get('refused.item_moved.read.answered') == 2 and t['c'].get('refused.item_moved.cache.NONE') == 2 and t['err'] == 0,
              'Q4 counted as the app\'s refusals with what the item read answered, not as Bungie errors', (t['c'], t['err']))
        def where(o, at=''):   # every stored text or name with one of these words in it, and every number that is one of them: a
            # measured time holds the digits of an id by chance (669111282 ms holds 9111, Dec 30 2026)
            if isinstance(o, dict): return [y for k, v in o.items() for y in ([at + '/' + k + ' (a name)'] if any(w in k for w in words) else []) + where(v, at + '/' + k)]
            if isinstance(o, list): return [y for i, v in enumerate(o) for y in where(v, at + '/' + str(i))]
            hit = any(w in o for w in words) if isinstance(o, str) else str(o) in words
            return [at + ' = ' + json.dumps(o)[:60]] if hit else []
        words = ('9111', '100501', '100001', 'Autumn')
        planted = where({'a': 9111, 'b': ['i:100501'], 'Autumn': 1, 'c': 669111282})
        check(len(planted) == 3 and not where(json.loads(t['text'])), 'Q5 no item, character, account or name is stored', (planted, where(json.loads(t['text']))[:4]))
        ask('items ' + json.dumps({'9111': {'itemHash': 111, 'characterId': C1}}))
        o = await pg.evaluate(move % 'null')
        check(o == 'ok' and len(ask('writes')) == sent + 1, 'Q6 once the item read catches up it is sent, once', o)
        await pg.evaluate("InvModel.moved = window.__moved; 0")
    async def refusal_without_sent_is_unknown():
        await fresh()
        async def nosent(rt): await rt.fulfill(status=409, content_type='application/json', body=json.dumps({'error': 'item_moved'}))
        await pg.route('**/api/actions/transferItem', nosent)
        send = "transfer(state.full.flatMap(c => c.items).find(i => i.id === '9333'), true, '100501').then(() => 'sent', e => e.message)"
        o = await pg.evaluate(send)
        await pg.wait_for_timeout(2500)
        held = await pg.evaluate("Object.keys(localStorage).filter(k => k.startsWith('writeHold:') && k.endsWith('9333')).length")
        check(o != 'sent' and 'nothing was sent' not in o.lower() and len(posts) == 1 and held == 1, 'S1 an answer that does not say "not sent" is unknown: held, never resent', (o, len(posts), held))
        o = await pg.evaluate(send); await reload()
        check(o != 'sent' and len(posts) == 1, 'S2 asking again sends nothing', (o, len(posts)))
        await pg.unroute('**/api/actions/transferItem', nosent)

    for f in (equip_verified_but_not_shown, two_in_succession, repeated_and_older, parity, counts, outside_changes, ambiguous, stable_order, reads_stop, older_answer_showing_the_target, read_budget, replaced_equip,
              never_a_cleanup_candidate, outside_change_before_ours_was_seen, return_refused_while_item_read_is_late, refusal_without_sent_is_unknown, switch_account, sign_out):
        print(f.__name__)
        try: await f()
        except Exception as e: check(False, f.__name__ + ' stopped', e)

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
