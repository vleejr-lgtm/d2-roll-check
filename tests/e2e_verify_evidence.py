# What counts as proof of a change (docs/05m-verification-evidence.md). A page with a Bungie that answers late, on purpose:
# nothing it says changes until the test says so. V1 to V8 are the acceptance tests of the approved proposal; H1 to H6 are
# the owner's amendment: a hold after an unknown outcome is lifted only in the Review dialog, never by a read.
# The items are the ones of the owner's staging run (Autumn Wind and Better Devils, equipped in turn).
import asyncio, json, base64
from playwright.async_api import async_playwright
import _paths
import localserver
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:420]))
    if not c: errs.append(m)
PX = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
KIN, VAULT, PM = 1498876634, 138197802, 215593132
NAMES = {1: 'Autumn Wind', 2: 'Better Devils', 3: 'Stored', 4: 'Lost'}
LITE = {str(h): {"displayProperties": {"name": n, "icon": "/i.png"}, "itemTypeDisplayName": "Pulse Rifle", "itemType": 3,
        "inventory": {"tierType": 5, "bucketTypeHash": KIN}, "classType": 3} for h, n in NAMES.items()}
ID = {'AW': 1, 'BD': 2, 'ST': 3, 'LO': 4}
W = {}
def T(s): return '2026-12-23T10:%02d:%02dZ' % (s // 60, s % 60)
def bungie(mint, worn='BD', locked=(), where=None, drop=None):
    """What every full profile answer says from now on. mint None = an answer without Bungie's time."""
    at = dict({'AW': 'c1', 'BD': 'c1', 'ST': 'vault', 'LO': 'pm'}, **(where or {}))
    inv, eq, vault = {'c1': [], 'c2': []}, {'c1': [], 'c2': []}, []
    for i, w in at.items():
        if i in (drop or ()): continue
        x = {"itemHash": ID[i], "itemInstanceId": i, "bucketHash": VAULT if w == 'vault' else PM if w == 'pm' else KIN, "state": 1 if i in locked else 0, "lockable": True}
        (vault if w == 'vault' else inv['c1'] if w == 'pm' else eq[w] if i == worn else inv[w]).append(x)
    ch = {"classType": 1, "light": 2000, "raceHash": 1, "emblemPath": "/e.png"}
    p = {"characters": {"data": {"c1": dict(ch, characterId="c1", dateLastPlayed="2026-12-22T00:00:00Z"), "c2": dict(ch, characterId="c2", dateLastPlayed="2026-12-01T00:00:00Z")}},
         "profileInventory": {"data": {"items": vault}}, "characterInventories": {"data": {c: {"items": v} for c, v in inv.items()}},
         "characterEquipment": {"data": {c: {"items": v} for c, v in eq.items()}}, "itemComponents": {"instances": {"data": {}}}}
    if mint is not None: p["responseMintedTimestamp"] = T(mint)
    W['profile'] = p
def reset():
    W.update(writes=[], reads=[], fail=None, item={'AW': (True, True), 'BD': (True, True), 'ST': (False, True), 'LO': (False, True)})   # single item reads: always (equipped, locked)
ok = lambda r: {"ErrorCode": 1, "Response": r}
async def route(rt):
    u, H = rt.request.url, {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
    if '/Actions/' in u:
        W['writes'].append((u.rstrip('/').split('/')[-1], json.loads(rt.request.post_data or '{}').get('itemId')))
        f, W['fail'] = W['fail'], None
        if f == 'lost': return await rt.abort()
        if f: return await rt.fulfill(body=json.dumps({"ErrorCode": f, "Message": "Refused"}), headers=H)
        body = ok(0)
    elif u.rstrip('/').endswith('Destiny2/Manifest'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
    elif '/c/lite.json' in u: body = LITE
    elif '/Item/' in u:
        i = u.split('/Item/')[1].split('/')[0]; W['reads'].append('item'); e, l = W['item'][i]
        body = ok({"characterId": "c1", "item": {"data": {"itemInstanceId": i, "itemHash": ID[i], "bucketHash": KIN, "state": 1 if l else 0}}, "instance": {"data": {"isEquipped": e}}})
    elif '/Profile/' in u: W['reads'].append('full' if '205' in u else 'part'); body = ok(W['profile'])
    elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "1", "displayName": "T"}], "bungieNetUser": {"membershipId": "1", "displayName": "T"}})
    elif u.endswith('.png'): return await rt.fulfill(body=PX, headers={"content-type": "image/png"})
    else: body = ok({})
    await rt.fulfill(body=json.dumps(body), headers=H)

FULL = "bungie('/Destiny2/3/Profile/1/?components=102,201,205', null, false, {}).then(() => 1)"
ITEM = "bungie('/Destiny2/3/Profile/1/Item/%s/?components=300,304,305,307,310', null, false, {}).then(() => 1)"
CARDS = "JSON.parse(localStorage.getItem('stream') || '[]').filter(e => e.kind === 'txn')"
HOLDS = "Object.keys(localStorage).filter(k => k.startsWith('writeHold:'))"

# from a web address, as a player opens it. From file:// Chromium on Linux now and then gives two tabs storage of their own (measured on
# GitHub machines 2026-12-26: 171 of 2790 runs of the two tab part; from a web address 0 of 2068), and then no tab can know of the other
SRV, BASE = localserver.start()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1280, 'height': 900}); await ctx.add_init_script(_paths.PLAYER_ON)
        await ctx.route('**/*bungie.net/**', route)
        await ctx.add_init_script("if (location.protocol === 'http:' && !localStorage.getItem('auth')){ localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','c'); localStorage.setItem('auth', JSON.stringify({token:'t',exp:Date.now()+3600e3,bnetId:'1'})); localStorage.setItem('acctOwner','1:1'); }")
        pageerrors = []
        ctx.on('weberror', lambda e: pageerrors.append(str(e.error)))
        pg = await ctx.new_page()

        async def fresh(mint=10, page=None, **k):
            """A new page load with nothing pending; its first full answer is the starting point."""
            q = page or pg
            reset(); bungie(mint, **k)
            await q.goto(BASE + 'vault.html'); await q.wait_for_selector('.vit', timeout=15000)
            await q.evaluate("['stream','invLedger','invMint','invModel'].forEach(k => localStorage.removeItem(k)); writeHold.clear(); evWipe()")
            await q.reload(); await q.wait_for_selector('.vit', timeout=15000)
            await q.wait_for_function("!state.scanning && gameChangesOn()"); await q.wait_for_timeout(250)
            # this test makes its own reads: the page's own timers must not add any
            await q.evaluate("clearTimeout(followT); followPlan = () => {}; 0"); W['reads'].clear()
        I = lambda i, loc='Hunter', cid="'c1'": "{id:'%s',hash:%d,name:'%s',charId:%s,loc:'%s'}" % (i, ID[i], NAMES[ID[i]], cid, loc)
        async def act(js, page=None):
            r = await (page or pg).evaluate("(" + js + ").then(() => 'sent', e => e.message)"); await (page or pg).wait_for_timeout(500); return r
        equip = lambda i, page=None: act("equipItem(%s, 'c1')" % I(i), page)
        lock = lambda i, on=True: act("setLock(%s, %s)" % (I(i), 'true' if on else 'false'))
        store = lambda i, page=None: act("transfer(%s, true, 'c1')" % I(i), page)
        fetch = lambda i: act("transfer(%s, false, 'c1')" % I(i, 'Vault', 'null'))
        async def full(): await pg.evaluate(FULL); await pg.wait_for_timeout(60)
        async def item(i): await pg.evaluate(ITEM % i); await pg.wait_for_timeout(60)
        async def cards(i=None):   # newest first
            c = await pg.evaluate(CARDS); return [x for x in c if i is None or x['itemId'] == i]
        async def st(i): c = await cards(i); return c[0]['status'] if c else None
        async def text(i): return await pg.evaluate("i => { renderTxnFloat(); const c = %s.find(e => e.itemId === i), b = c && document.querySelector('#txnFloat [data-txndismiss=\"' + c.txnId + '\"]'); return b ? b.closest('.sev').textContent.replace(/\\s+/g, ' ') : ''; }" % CARDS, i)
        holds = lambda: pg.evaluate(HOLDS)
        async def review():
            """The player's own Review: open the dialog and allow it. False when the app does not offer it yet."""
            await pg.evaluate("drawHolds(); setStatus(''); reviewHold(); 0"); await pg.wait_for_timeout(200)
            if not await pg.locator('.uic-box').count(): return False
            await pg.click('.uic-box button:has-text("I checked, allow it")'); await pg.wait_for_timeout(200); return True

        print('V1 Autumn Wind, Better Devils, Autumn Wind')
        await fresh(10, worn='BD')
        await equip('AW'); await equip('BD'); await equip('AW')
        check([w[1] for w in W['writes']] == ['AW', 'BD', 'AW'], 'V1 three equips, each sent once', W['writes'])
        check(await st('AW') == 'accepted', 'V1 a single item read that says "equipped" does not verify the last Autumn Wind equip', await cards())
        bungie(20, worn='AW'); await full()   # newer than the last answer seen, but it may be from after the first equip
        check(await st('AW') == 'accepted', 'V1 nor does a full answer that may be from between the two Autumn Wind equips', await cards())
        check(all(c['status'] != 'verified' for c in await cards()), 'V1 no card of the run says Verified', await cards())
        check('Accepted' in await text('AW') and 'an older answer would look the same' in await text('AW'), 'V1 the card says why', await text('AW'))
        check((await cards('BD'))[0]['status'] == 'replaced' and 'Replaced' in await text('BD'), 'V1 the Better Devils equip reads Replaced, not Unconfirmed', await text('BD'))
        await equip('BD'); bungie(21, worn='BD'); await full()
        check(await st('BD') == 'accepted', 'V1 the next Better Devils equip is a repeat too: not Verified', await cards('BD'))
        # equips that Bungie shows one after the other can each be proven
        await fresh(10, worn='BD')
        await equip('AW'); bungie(20, worn='AW'); await full(); a = await st('AW')
        await equip('BD'); bungie(30, worn='BD'); await full(); c = await st('BD')
        await equip('AW'); bungie(40, worn='AW'); await full(); d = await st('AW')
        check([a, c, d] == ['verified'] * 3, 'V1 control: each equip Bungie shows before the next one is Verified', [a, c, d])

        print('V2 lock, unlock, lock')
        await fresh(10)
        await lock('AW'); await lock('AW', False); await lock('AW')
        a = await st('AW'); bungie(20, locked=['AW']); await full()
        check(a == 'accepted' and await st('AW') == 'accepted', 'V2 the second lock is never Verified from an old answer, item or profile', await cards())
        check(all(c['status'] in ('accepted', 'replaced') for c in await cards()) and len([c for c in await cards() if c['status'] == 'accepted']) == 1, 'V2 the two earlier ones read Replaced: none is left waiting', await cards())

        print('V3 single item reads')
        for name, do in (('equip', lambda: equip('AW')), ('lock', lambda: lock('AW'))):
            await fresh(10); await do(); await item('AW')
            check(await st('AW') == 'accepted', 'V3 %s: an item read never verifies' % name, await cards())
            check('item' not in W['reads'][:-1], 'V3 %s: the app itself no longer reads the single item afterwards' % name, W['reads'])

        print('V4 an answer from between the last one seen and the write')
        await fresh(10, worn='AW')   # already worn as far as the app knows: the equip repeats it
        await equip('AW'); bungie(20, worn='AW'); await full()
        check(await st('AW') == 'accepted', 'V4 the wanted state was there before: a newer answer proves nothing', await cards())

        print('V5 a missing, partial or unknown earlier answer')
        await fresh(None); await equip('AW'); bungie(20, worn='AW'); await full()
        check(await st('AW') == 'accepted', 'V5 earlier answer without a time', await cards())
        await fresh(10, drop=['AW']); await equip('AW'); bungie(20, worn='AW'); await full()
        check(await st('AW') == 'accepted', 'V5 earlier answer that did not show the item', await cards())
        await fresh(10); bungie(15); del W['profile']['characterEquipment']; await full(); bungie(20, worn='AW'); await equip('AW'); await full()
        check(await st('AW') == 'accepted', 'V5 the newest answer seen was not complete', await cards())
        await fresh(10); bungie(20, worn='AW'); await full(); bungie(30, worn=None); W['profile'].pop('responseMintedTimestamp')
        await full(); await equip('AW'); bungie(40, worn='AW'); await full()
        check(await st('AW') == 'accepted', 'V5 an answer without a time is never the starting point', await cards())
        await fresh(10)
        await pg.evaluate("""(() => { const all = JSON.parse(localStorage.getItem('stream') || '[]');
          all.unshift({ t: Date.now(), kind: 'txn', txnId: 'old1', status: 'unconfirmed', op: 'equip', itemId: 'AW', hash: 1, name: 'Autumn Wind', bungieOp: 'EquipItem', body: { itemId: 'AW', characterId: 'c1' }, sentAt: Date.now() - 1000, mint: Date.parse('2026-12-23T10:00:10Z') });
          localStorage.setItem('stream', JSON.stringify(all)); })()""")
        bungie(20, worn='AW'); await full()
        check(await st('AW') != 'verified' and len(await text('AW')) > 20, 'V5 a card saved before this change is never verified and still has a readable label', await text('AW'))
        # another tab made the last read, or the change. These two failed twice on GitHub, not explained. When they do, they say what each tab
        # had stored for it right before this tab's change (noted inside the same call, no extra step in between), now, 1 and 5 seconds later,
        # and what a new tab sees: late, never, or never written. Made up data only; nothing is printed when a check passes
        VIEW = "(() => { const h = JSON.parse(localStorage.getItem('invMint') || '{}'); return 'mint ' + (h.mint ? new Date(h.mint).toISOString().slice(14, 19) : 'none') + ', changes [' + (h.chg || []).map(c => c.i + ' ' + c.ev) + '], cards [' + %s.map(e => e.itemId + ' ' + e.status + ' ' + e.ev) + '], at ' + Date.now() %% 1e7; })()" % CARDS
        noted = lambda i: act("(window.__before = %s, equipItem(%s, 'c1'))" % (VIEW, I(i)))
        async def look(q, js=VIEW):
            try: return await asyncio.wait_for(q.evaluate(js), 5)
            except Exception as e: return type(e).__name__
        async def tabs(two, answers):
            print('       right before: this tab saw %s; the other tab, after its last step, %s' % (await look(pg, 'window.__before'), await look(two, 'window.__after')), flush=True)
            now = [await look(pg), await look(two)]; await asyncio.sleep(1); one = await look(pg); await asyncio.sleep(4)
            print('       this tab now %s; after 1 s %s; after 5 s %s' % (now[0], one, await look(pg)), flush=True)
            new = await ctx.new_page(); await new.goto(BASE + 'sw.js'); fresh_view = await look(new); await new.close()
            print('       the other tab now %s; a new tab after 5 s %s; the other tab answered %s; signed in %s; writes seen by Bungie %s' % (now[1], fresh_view, answers, [await look(q, "!!localStorage.getItem('auth') && localStorage.getItem('acctOwner')") for q in (pg, two)], W['writes']), flush=True)
        await fresh(10); two = await ctx.new_page()
        await two.goto(BASE + 'vault.html'); await two.wait_for_selector('.vit'); await two.wait_for_timeout(300)
        bungie(20, worn='AW'); a = [await two.evaluate(FULL.replace('=> 1', '=> { window.__after = %s; return 1; }' % VIEW))]   # only the other tab has seen this one
        await noted('AW'); bungie(30, worn='AW'); await full()
        check(await st('AW') == 'accepted', 'V5 another tab has seen a newer answer than this one: nothing to compare with', await cards())
        if await st('AW') != 'accepted': await tabs(two, a)
        await fresh(10); await two.reload(); await two.wait_for_selector('.vit'); await two.wait_for_timeout(300)
        await two.evaluate("clearTimeout(followT); followPlan = () => {}; 0")
        a = [await equip('AW', two), await act("equipItem(%s, 'c1').then(() => { window.__after = %s; })" % (I('BD'), VIEW), two)]; await noted('AW'); bungie(20, worn='AW'); await full()
        check(await st('AW') == 'accepted', 'V5 equipped a moment ago in another tab: a repeat here too', await cards())
        if await st('AW') != 'accepted': await tabs(two, a)
        await two.close()
        # a change that makes no card (Postmaster panel, Make room, Apply Loadouts all call bungieAction themselves)
        await fresh(10)
        raw = "bungieAction('/Destiny2/Actions/Items/%s/', {itemId:'%s', characterId:'c1', membershipType:3%s})"
        await act(raw % ('TransferItem', 'AW', ", itemReferenceHash:1, stackSize:1, transferToVault:true")); await act(raw % ('TransferItem', 'AW', ", itemReferenceHash:1, stackSize:1, transferToVault:false"))
        await store('AW'); bungie(20, where={'AW': 'vault'}); await full()
        check(await st('AW') == 'accepted', 'V5 moved to the vault a moment ago without a card: a repeat', await cards())

        # an in-game loadout equip writes no item mark; it goes into the shared list on its own
        loadout = "bungieAction('/Destiny2/Actions/Loadouts/EquipLoadout/', {loadoutIndex:0, characterId:'c1', membershipType:3})"
        for wipe, want in (('', 'accepted'), ('evWipe()', 'verified')):
            await fresh(10); old = await pg.evaluate("localStorage.getItem('invMint')"); r = await act(loadout)
            await pg.evaluate("v => localStorage.setItem('invMint', v)", old)   # as a tab that has not been told of it
            if wipe: await pg.evaluate(wipe)
            await equip('AW'); bungie(20, worn='AW'); await full()
            check(r == 'sent' and await st('AW') == want, 'V5 loadout equip missing from localStorage: the shared list keeps Verified away' if not wipe else 'V5 control: without the shared list it would say Verified', (r, await cards()))

        # the wait for the database before a loadout equip: an old click is not sent, and nothing goes under another account
        SEND = loadout + ".then(() => 'sent', e => e.message)"
        await fresh(10); W['writes'].clear()
        r = await pg.evaluate("(async () => { const take = evTake, now = Date.now; evTake = async (o, j) => { await take(o, j); Date.now = () => now() + 46000; }; try { return await %s; } finally { Date.now = now; evTake = take; } })()" % SEND)
        check(r != 'sent' and W['writes'] == [] and '"*"' not in await pg.evaluate("localStorage.getItem('invMint') || ''"), 'V5 a loadout equip that waited too long for the database is not sent, and leaves no entry', (r, W['writes']))
        await fresh(10); W['writes'].clear()
        r = await pg.evaluate("(async () => { const take = evTake, me = localStorage.getItem('acctOwner'), had = localStorage.getItem('invMint'); evTake = async (o, j) => { localStorage.setItem('acctOwner', '9:9'); await take(o, j); }; try { const x = await %s; return [x, localStorage.getItem('invMint') === had]; } finally { evTake = take; localStorage.setItem('acctOwner', me); } })()" % SEND)
        check(r[0] != 'sent' and r[1] and W['writes'] == [], 'V5 the account changes while a loadout equip waits: nothing sent, nothing recorded under the other account', (r, W['writes']))

        print('V6 replaced and unknown')
        await fresh(10); await lock('AW'); await lock('AW', False)
        check([c['status'] for c in await cards('AW')] == ['accepted', 'replaced'], 'V6 a lock then an unlock: the lock reads Replaced', await cards())
        await fresh(10); await lock('AW'); await store('AW')
        check([c['status'] for c in await cards('AW')] == ['accepted', 'accepted'], 'V6 a move does not replace a lock', await cards())
        bungie(20, where={'AW': 'vault'}, locked=['AW']); await full()
        check([c['status'] for c in await cards('AW')] == ['verified', 'verified'], 'V6 and one answer that shows both verifies both', await cards())
        await fresh(10); await lock('AW'); W['fail'] = 1601; await lock('AW', False); bungie(20, locked=['AW']); await full()
        check([c['status'] for c in await cards('AW')] == ['rejected', 'verified'], 'V6 a refused later change replaces nothing', await cards())
        await fresh(10); W['fail'] = 'lost'; await equip('AW')
        check(await st('AW') == 'unknown' and 'Outcome unknown' in await text('AW') and 'Review' in await text('AW'), 'V6 no clear answer: Outcome unknown, and the card points to Review', await text('AW'))
        await equip('BD')
        check(await st('AW') == 'unknown' and len(await holds()) == 1, 'V6 a later equip neither relabels it Replaced nor touches its hold', (await cards(), await holds()))
        n = len(W['writes']); o = await equip('AW')
        check(len(W['writes']) == n and o != 'sent', 'V6 it is never sent again while held', (o, W['writes']))

        # the page is closed while the change is being sent: the next page says so, and holds the item
        await fresh(10); await pg.evaluate("(() => { txnCard(null, { op: 'lock', itemId: 'BD', hash: 2, name: 'Better Devils' }); localStorage.setItem('writeHold:1:1|i:BD', JSON.stringify({ st: 'unknown', at: Date.now(), op: 'SetLockState', b: { itemId: 'BD', characterId: 'c1', state: true }, h: 2, mint: 0 })); })()")
        t = await text('BD'); check('Outcome unknown' in t and 'Review' in t, 'V6 a card left behind by a closed page: Outcome unknown, not Sending', t)

        bungie(20); await full(); await review(); t = await text('BD')
        check('Outcome unknown' in t and 'Sending' not in t and 'Review' not in t, 'V6 and after Review it does not go back to Sending', t)

        # answers coming back in another order than the changes were sent
        await fresh(10, worn='ST'); await pg.evaluate("""(() => { const send = writeAttempts; window.__n = 0;
          writeAttempts = async (...a) => { const first = !window.__n++, r = await send(...a); if (first) await new Promise(f => setTimeout(f, 700)); return r; }; })()""")
        await pg.evaluate("Promise.all([equipItem(%s, 'c1'), new Promise(r => setTimeout(r, 150)).then(() => equipItem(%s, 'c1'))]).then(() => 1)" % (I('AW'), I('BD'))); await pg.wait_for_timeout(300)
        check([await st('AW'), await st('BD')] == ['replaced', 'accepted'], 'V6 two equips answered in the other order: the one sent first is Replaced', await cards())
        bungie(20, worn='BD'); await full(); check(await st('BD') == 'verified', 'V6 and the one sent last can be Verified', await cards())
        # the first equip is refused for too many requests, the second goes through, then the first is sent again: it is the last one
        await fresh(10, worn='ST'); W['fail'] = 36
        await pg.evaluate("Promise.all([equipItem(%s, 'c1'), new Promise(r => setTimeout(r, 100)).then(() => equipItem(%s, 'c1'))]).then(() => 1)" % (I('AW'), I('BD'))); await pg.wait_for_timeout(300)
        check(len(W['writes']) == 3 and [await st('AW'), await st('BD')] == ['accepted', 'replaced'], 'V6 an equip sent again after a throttle counts from then: the other one is Replaced', (W['writes'], await cards()))
        bungie(20, worn='AW'); await full(); check(await st('AW') == 'verified', 'V6 and it can be Verified', await cards())
        # the device clock is set back after a verified equip
        await fresh(10); await equip('AW'); bungie(20, worn='AW'); await full(); await equip('BD'); bungie(30, worn='BD'); await full()
        await pg.evaluate("(() => { const now = Date.now; Date.now = () => now() - 600000; })()"); await equip('AW')
        check(await st('AW') == 'accepted', 'V6 a clock set back does not make a new equip Replaced', await cards())
        # somewhere else: the note goes on the card of the move, not of a lock made after it
        await fresh(10); await store('AW'); await lock('AW'); await pg.evaluate("invNote('AW', INV_ELSEWHERE, 'place')")
        c = {x['op']: x.get('note') for x in await cards('AW')}
        check(not c['lock'] and 'somewhere else' in (c['transfer'] or ''), 'V6 changed somewhere else: said on the card of the move', c)
        # an in-game loadout equip: the text gives the real reason
        await fresh(10); await act("bungieAction('/Destiny2/Actions/Loadouts/EquipLoadout/', {loadoutIndex:0, characterId:'c1', membershipType:3})")
        bungie(20); await full(); await store('AW'); t = await text('AW')
        check('in-game loadout' in t and 'recently, so' not in t, 'V6 after an in-game loadout equip the card says that is why', t)
        # a stack is never late, never proven, and takes no follow-up read
        await fresh(10); await pg.evaluate("txnCard(null, { op: 'pull', itemId: '0', hash: 1, name: 'Stack', status: 'accepted', ev: 'none', bungieOp: 'PullFromPostmaster', body: { itemId: '0', itemReferenceHash: 1, characterId: 'c1' }, sentAt: Date.now() - 170000 }); 0")
        n = await pg.evaluate("openCards().length")
        await pg.evaluate("(() => { const a = JSON.parse(localStorage.getItem('stream')); a.forEach(e => { if (e.kind === 'txn') e.sentAt -= 20000; }); localStorage.setItem('stream', JSON.stringify(a)); })()")
        t = await text('0'); check(n == 0 and 'Stacked items' in t and 'not shown yet' not in t, 'V6 a stack: says why it cannot be proven, and no read waits for it', (n, t))
        await fresh(10); await equip('AW'); await equip('BD'); await equip('AW'); bungie(20, worn='AW'); await full()
        check((await cards('AW'))[0].get('shown') == 1 and await pg.evaluate("openCards().length") == 0, 'V6 a repeat Bungie shows needs no more reads', await cards('AW'))

        print('V7 what still is Verified')
        for name, do, after, i in (('equip', lambda: equip('AW'), dict(worn='AW'), 'AW'), ('lock', lambda: lock('AW'), dict(locked=['AW']), 'AW'),
                ('move to the vault', lambda: store('AW'), dict(where={'AW': 'vault'}), 'AW'), ('move to a character', lambda: fetch('ST'), dict(where={'ST': 'c1'}), 'ST'),
                ('Postmaster pull', lambda: act("pullFromPostmaster(Object.assign(%s, {postmaster:true}))" % I('LO', 'Postmaster')), dict(where={'LO': 'c1'}), 'LO')):
            await fresh(10); await do(); a = await st(i); await full(); a2 = await st(i)
            bungie(20, **after); await full()
            check([a, a2, await st(i)] == ['accepted', 'accepted', 'verified'], 'V7 a first %s: Accepted, then Verified from a newer full answer' % name, [a, a2, await cards()])
        check("Bungie's inventory showed it after" in (await text('LO')).replace('\u2019', "'"), 'V7 and the card says after how long', await text('LO'))
        # after 3 minutes without it
        await fresh(10); await lock('AW')
        await pg.evaluate("(() => { const a = JSON.parse(localStorage.getItem('stream')); a.forEach(e => { if (e.kind === 'txn'){ e.t -= 200000; e.sentAt -= 200000; } }); localStorage.setItem('stream', JSON.stringify(a)); })()")
        t = await text('AW'); check('Accepted, not shown yet' in t and 'Check in game' in t, 'V7 not shown after 3 minutes: the card says so', t)
        bungie(20, locked=['AW']); await full(); check(await st('AW') == 'verified', 'V7 and a later proof still counts', await cards())

        print('V8 reads')
        for name, setup, do, want in (('equip', '0', lambda: equip('AW'), 0), ('lock', '0', lambda: lock('AW'), 0),
                ('equip with the display model off', "localStorage.setItem('invModel', '0')", lambda: equip('AW'), 1),
                ('equip of an item whose slot is unknown', "state.defs[1].b = 0; InvModel.forget()", lambda: equip('AW'), 1)):
            await fresh(10); await pg.evaluate(setup + '; 0'); W['reads'].clear(); await do(); await pg.wait_for_timeout(500)
            check(W['reads'] == ['full'] * want, 'V8 %s: %d read right after the write' % (name, want), W['reads'])
        check(await pg.evaluate("JSON.stringify([FOLLOW_S, FOLLOW_MAX])") == '[[5,15,30,60,120,170],6]', 'V8 the schedule and the limit of 6 reads in 3 minutes are unchanged')

        print('H a hold is lifted only by Review')
        kinds = (('equip', lambda: equip('AW'), dict(worn='AW'), 'AW'), ('lock', lambda: lock('AW'), dict(locked=['AW']), 'AW'), ('move', lambda: store('AW'), dict(where={'AW': 'vault'}), 'AW'),
                 ('Postmaster pull', lambda: act("pullFromPostmaster(Object.assign(%s, {postmaster:true}))" % I('LO', 'Postmaster')), dict(where={'LO': 'c1'}), 'LO'),
                 ('perk or mod', lambda: act("bungieAction('/Destiny2/Actions/Items/InsertSocketPlugFree/', {plug:{socketIndex:0,socketArrayType:0,plugItemHash:11}, itemId:'AW', characterId:'c1', membershipType:3}, {once:true})"), {}, 'AW'))
        for name, do, after, i in kinds:
            await fresh(10); W['fail'] = 'lost'; await do(); n = len(W['writes'])
            await item(i); a = len(await holds())
            early = await review()
            bungie(20, **after)
            sk = {"sockets": [{"plugHash": 11}]}
            W['profile']['itemComponents']['sockets'] = {"data": {i: sk}}
            await full(); await full(); await pg.evaluate("scan({ silent: true })"); await pg.wait_for_timeout(300); await pg.reload(); await pg.wait_for_selector('.vit'); await pg.wait_for_timeout(300)
            check(a == 1 and len(await holds()) == 1, 'H1 %s: still held after an item read, two full answers that show it, a refresh and a reload' % name, await holds())
            check(not early, 'H2 %s: Review is refused until a full answer was read after the change' % name)
            done = await review()
            check(done and await holds() == [] and len(W['writes']) == n, 'H3 %s: Review releases it, and sends nothing' % name, (done, await holds(), W['writes']))
        await fresh(10); W['fail'] = 'lost'; await equip('AW'); bungie(20, worn='AW'); await full()
        t = await text('AW')
        check(await st('AW') == 'shown' and 'Shown by Bungie' in t and 'does not prove' in t and 'Review' in t, 'H4 the state shown later: Shown by Bungie, not proof, still pointing to Review', t)
        await review(); check('Review' not in await text('AW') and await st('AW') == 'shown', 'H4 after Review the card no longer says the item is held', await text('AW'))
        await fresh(None); W['fail'] = 'lost'; await equip('AW'); bungie(20, worn='AW'); await full()
        check(await st('AW') == 'unknown' and len(await holds()) == 1 and await review() and await holds() == [], 'H5 no earlier answer to compare with: held, and Review still works', await cards())
        await fresh(10); W['fail'] = 'lost'; await equip('AW')
        await pg.evaluate("(() => { const k = %s[0], r = JSON.parse(localStorage.getItem(k)); delete r.mint; localStorage.setItem(k, JSON.stringify(r)); })()" % HOLDS)
        bungie(20, worn='AW'); await full()
        check(len(await holds()) == 1 and await review() and await holds() == [], 'H5 a hold saved before this change: the same')
        await fresh(10); W['fail'] = 'lost'; await equip('AW')
        await pg.evaluate("bungie('/Destiny2/3/Profile/999/?components=102,201,205').then(() => 1)")
        check(not await review() and len(await holds()) == 1, 'H6 another account\'s answer neither releases it nor opens Review')

        # two held items: keeping one blocked must not keep the other out of reach
        await fresh(10); W['fail'] = 'lost'; await equip('AW'); W['fail'] = 'lost'; await lock('ST'); bungie(20); await full(); n = len(W['writes'])
        asked = []
        for _ in range(3):
            await pg.evaluate("reviewHold(); 0"); await pg.wait_for_selector('.uic-box'); asked.append(await pg.evaluate("document.querySelector('.uic-box').textContent.includes('Lock ')"))
            await pg.click('.uic-box button:has-text("Keep it blocked")'); await pg.wait_for_timeout(200)
        check(asked == [False, True, False] and len(await holds()) == 2, 'H7 two held items: keeping one blocked offers the other next, and both stay held', asked)
        await review(); check([k.split(':')[-1] for k in await holds()] == ['AW'] or await holds() == ['writeHold:1:1|i:AW'], 'H7 allowing the second lifts only that one', await holds())
        await pg.evaluate("reviewHold(); 0"); await pg.wait_for_selector('.uic-box'); await pg.click('.uic-box button:has-text("Keep it blocked")'); W['fail'] = 'lost'; await lock('ST')
        await review(); check(await holds() == ['writeHold:1:1|i:ST'] and len(W['writes']) == n + 1, 'H7 an item that can be reviewed comes before one that cannot yet', await holds())
        # an answer without every part, and full storage
        await fresh(10); W['fail'] = 'lost'; await equip('AW'); bungie(20, worn='AW'); eqp = W['profile'].pop('characterEquipment'); await full()
        check(not await review(), 'H8 an answer without what is equipped does not unlock Review')
        W['profile']['characterEquipment'] = eqp; W['profile']['responseMintedTimestamp'] = W['profile']['responseMintedTimestamp'].replace(':00Z', ':01Z')
        await pg.evaluate("Storage.prototype.setItem = () => { throw new Error('full'); }; 0"); await full()
        check(len(await holds()) == 1 and await review() and await holds() == [], 'H8 with the storage full Review still works')

        check(not pageerrors, 'no page errors', pageerrors[:4])
        await b.close()
asyncio.run(main())
print('errors', errs)
