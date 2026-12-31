# Which copy is blocked: after a change Bungie never confirmed, the notice, the Review dialog and one shared mark name the exact
# copy among identical ones, on Vault, My Weapons, Characters (both views, item card, vault picker) and Armor Triage. Real button
# clicks: the blocked copy is refused, the others work. The mark follows a hold set or lifted here or in another tab without the
# list being drawn again. Without a hold there is no mark and no notice. Fixtures only.
import asyncio, json, os, struct, zlib
from playwright.async_api import async_playwright
import _paths
import localserver
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:600]))
    if not c: errs.append(m)
SHOTS = os.environ.get('HELD_SHOTS')   # by hand: a folder for screenshots
def png(rgb, n=96):
    raw = b''.join(b'\0' + bytes(rgb) * n for _ in range(n)); ch = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', n, n, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b'')
ART = {'/w.png': png((150, 160, 175)), '/r.png': png((200, 70, 60))}
KIN, HELM, VAULT, PM = 1498876634, 3448274439, 138197802, 215593132
LONG = 'The Exceptionally Long Winded Weapon Of Many Wandering Words'
lite = {}
def d(h, n, t, it, b, icon='/w.png', c=3): lite[str(h)] = {"displayProperties": {"name": n, "icon": icon}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": 5, "bucketTypeHash": b}, "classType": c}
d(1, 'Chroma Rush', 'Auto Rifle', 3, KIN); d(2, 'Crest of Alpha Lupi', 'Helmet', 2, HELM, '/r.png', 1); d(3, LONG, 'Hand Cannon', 3, KIN, '/r.png'); d(4, 'Enhancement Core', 'Material', 0, 1469714392)
# six identical weapons and six identical helmets: four in the vault, two on the Hunter
W1, A1 = ['91%02d' % i for i in range(1, 7)], ['92%02d' % i for i in range(1, 7)]
HELD_W, HELD_A = W1[2], A1[2]   # one in the vault, each time
BAG = {W1[4], W1[5], A1[4], A1[5]}
W = {}
def reset(): W.update(writes=[], lost=False, gone=set(), mint=10)
def profile():
    rec = lambda h, i, b=None: {"itemHash": h, "itemInstanceId": i, "bucketHash": b or lite[str(h)]["inventory"]["bucketTypeHash"], "state": 0, "lockable": True, "quantity": 1}
    every = [(1, i) for i in W1] + [(2, i) for i in A1]
    vault = [rec(h, i, VAULT) for h, i in every if i not in BAG and i not in W['gone']]
    bag = [rec(h, i) for h, i in every if i in BAG] + [rec(3, '9399', PM), {"itemHash": 4, "bucketHash": PM, "quantity": 5, "state": 0}]
    STATS = {"stats": {str(h): {"statHash": h, "value": v} for h, v in ((2996146975, 30), (392767087, 0), (1943323491, 25), (1735777505, 20), (144602215, 0), (4244567218, 0))}}
    ids = [i for _, i in every] + ['9399']; W['mint'] += 1
    c = lambda i, k, day: {"characterId": i, "classType": k, "light": 550, "dateLastPlayed": "2026-12-%02dT00:00:00Z" % day}
    return {"responseMintedTimestamp": '2026-12-23T10:%02d:%02dZ' % divmod(W['mint'], 60), "characters": {"data": {"c1": c('c1', 1, 20), "c2": c('c2', 1, 1)}}, "profileInventory": {"data": {"items": vault}},
        "characterInventories": {"data": {"c1": {"items": bag}, "c2": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": []}, "c2": {"items": []}}}, "characterLoadouts": {"data": {"c1": {"loadouts": []}}},
        "itemComponents": {"instances": {"data": {i: {"primaryStat": {"value": 550}, "gearTier": 5} for i in ids}}, "stats": {"data": {i: STATS for i in A1}}, "sockets": {"data": {i: {"sockets": []} for i in ids}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
async def route(rt):
    u, H = rt.request.url.split('?')[0], {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
    if 'githubusercontent' in u: return await rt.fulfill(body='title:t\ndimwishlist:item=1&perks=5\n' if 'dim' in u.lower() else '', status=200 if 'dim' in u.lower() else 404, headers={"access-control-allow-origin": "*"})
    if u.endswith('.png'): return await rt.fulfill(body=ART.get('/' + u.split('/')[-1], ART['/w.png']), headers={"content-type": "image/png"})
    if '/Actions/' in u:
        b = json.loads(rt.request.post_data or '{}'); W['writes'].append((u.rstrip('/').split('/')[-1], b.get('itemId')))
        if W['lost']: W['lost'] = False; return await rt.abort()
        body = ok(0)   # its inventory does not show it yet: an accepted change stays "waiting" here
    elif u.endswith('/Manifest/'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
    elif u.endswith('/c/lite.json'): body = lite
    elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "1"}], "primaryMembershipId": "1", "bungieNetUser": {"membershipId": "1"}})
    elif '/Item/' in u: body = ok({"instance": {"data": {}}, "stats": {"data": {"stats": {}}}, "sockets": {"data": {"sockets": []}}, "reusablePlugs": {"data": {"plugs": {}}}})
    elif '/Profile/' in u: body = ok(profile())
    else: body = ok({})
    await rt.fulfill(body=json.dumps(body), headers=H)
INIT = "if (location.protocol === 'http:' && !localStorage.getItem('auth')){ localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','c'); localStorage.setItem('auth', JSON.stringify({token:'t',exp:Date.now()+3600e3,bnetId:'1'})); localStorage.setItem('acctOwner','1:1'); localStorage.setItem('autoRefresh','0'); localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('notes', JSON.stringify({'9102':'keep','9103':'the good one'})); }"
HOLD = "(id, op, b, h) => localStorage.setItem('writeHold:1:1|i:' + id, JSON.stringify({ st: 'unknown', at: Date.now() - 1000, op, b: Object.assign({ itemId: id }, b), h, mint: 0, read: 1 }))"
# every copy the page draws: its id, whether it carries the mark, how it is outlined, and whether the mark lies over another one
LOOK = """(q) => [...document.querySelectorAll(q)].filter(e => e.checkVisibility()).map(e => { const m = e.querySelectorAll('.heldmark'), s = getComputedStyle(e), r = m[0] && m[0].getBoundingClientRect(), h = e.getBoundingClientRect();
  const over = !r ? [] : [...e.querySelectorAll('.lockicon, .notemark, .tpips i, .pw, .vt, .badge, button, .vname, .name')].filter(x => x.checkVisibility() && !m[0].contains(x)).filter(x => { const o = x.getBoundingClientRect(); return Math.min(o.right, r.right) - Math.max(o.left, r.left) > .5 && Math.min(o.bottom, r.bottom) - Math.max(o.top, r.top) > .5; }).map(x => x.className);
  return { id: e.dataset.item || e.dataset.open || e.dataset.roll || e.dataset.pm, n: m.length, line: s.outlineStyle, label: m[0] ? m[0].getAttribute('aria-label') : '', tip: e.title, over, inside: !r || (r.left >= h.left - .5 && r.right <= h.right + .5 && r.top >= h.top - .5 && r.bottom <= h.bottom + .5 && r.width >= 12) }; })"""
PAGES = [('vault.html', '.vit[data-roll^="91"], .vit[data-roll^="92"]', W1 + A1), ('index.html#weapons', '.wcard[data-open^="91"]', W1), ('armor.html', '.wcard[data-open^="92"]', A1),
         ('character.html', '.ctile[data-item^="91"], .ctile[data-item^="92"]', None)]
SRV, BASE = localserver.start()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        for name, size, phone in (('computer', (1440, 1000), False), ('phone', (390, 844), True)):
            reset(); print(name)
            ctx = await b.new_context(viewport={'width': size[0], 'height': size[1]}, has_touch=phone, is_mobile=phone); await ctx.add_init_script(_paths.PLAYER_ON)
            for pat in ('**/*bungie.net/**', 'https://raw.githubusercontent.com/**'): await ctx.route(pat, route)
            await ctx.add_init_script(INIT); perr = []; ctx.on('weberror', lambda e: perr.append(str(e.error)))
            pg = await ctx.new_page()
            async def go(page, sel, mode=None, q=None):
                q = q or pg
                if mode: await q.evaluate("m => localStorage.setItem('charMode', m)", mode)
                await q.goto(BASE + 'sw.js'); await q.goto(BASE + page); await q.wait_for_selector(sel, timeout=30000); await q.wait_for_function('!state.scanning && gameChangesOn()'); await q.wait_for_timeout(500)
            async def shot(n, q=None):
                if SHOTS: await (q or pg).screenshot(path=os.path.join(SHOTS, '%s_%s.png' % (n, size[0])))
            said = lambda: pg.evaluate("document.getElementById('status').textContent")
            notice = lambda q=None: (q or pg).evaluate("(() => { const e = document.getElementById('holdNotice'); return e && !e.hidden ? e.firstChild.textContent : ''; })()")
            clean = lambda: pg.evaluate("(async () => { await writeHold.clear(); ['invLedger','invMint','stream'].forEach(k => localStorage.removeItem(k)); await evWipe(); setStatus(''); })()")

            for page, sel, ids in PAGES:
                await go(page, sel); x = await pg.evaluate(LOOK, sel)
                check(x and not any(i['n'] or 'Blocked' in i['tip'] or i['line'] != 'none' for i in x) and await pg.locator('#holdNotice, .held, .heldmark').count() == 0, page + ': no hold, no mark and no notice', x[:2])

            # a real click whose answer is lost
            await go(*PAGES[0][:2]); W['lost'] = True
            await pg.evaluate("window.__row = document.querySelector('.vit[data-roll=\"%s\"]'); 0" % W1[0])
            await pg.locator('.vit[data-roll="%s"] [data-act="lock"]' % HELD_W).click(); await pg.wait_for_selector('#holdNotice:not([hidden])', timeout=8000); await pg.wait_for_timeout(300)
            check(W['writes'] == [('SetLockState', HELD_W)], 'vault: the lost change was sent once', W['writes'])
            check('Chroma Rush' in await notice() and '(Vault)' in await notice(), 'the notice names the item and its place at once', await notice())
            x = {i['id']: i for i in await pg.evaluate(LOOK, PAGES[0][1])}
            check([i for i in x if x[i]['n']] == [HELD_W], 'and only that copy is marked, without a reload', [i for i in x if x[i]['n']])
            # the armor piece is blocked too, in another tab's storage; and another copy only waits for Bungie
            await pg.evaluate("a => (%s)(...a)" % HOLD, [HELD_A, 'SetLockState', {'characterId': 'c1', 'state': True}, 2])
            for page, sel, ids in PAGES:
                for mode in (('one', 'all') if 'character' in page else (None,)):
                    t = '%s%s: ' % (page.split('.')[0], ' (' + mode + ')' if mode else ''); held = [HELD_W, HELD_A] if 'vault' in page or mode == 'all' else [HELD_W] if 'index' in page else [HELD_A] if 'armor' in page else []
                    if mode == 'one':   # the vault is not in this view: hold a copy the Hunter carries
                        await pg.evaluate("a => (%s)(...a)" % HOLD, [W1[4], 'EquipItem', {'characterId': 'c1'}, 1]); held = [W1[4]]
                    await go(page, sel, mode)
                    x = {i['id']: i for i in await pg.evaluate(LOOK, sel)}
                    check({i for i in x if x[i]['n']} == set(held) and all(x[i]['n'] == 1 for i in held), t + 'exactly the blocked copy is marked among the identical ones', [(i, x[i]['n']) for i in x])
                    check(all(x[i]['label'].startswith('Blocked') and x[i]['line'] == 'solid' and x[i]['inside'] and not x[i]['over'] for i in held if i in x), t + 'text for a screen reader, a solid line, whole, over no other mark', [x[i] for i in held if i in x])
                    if 'character' in page: check(all('Blocked' in x[i]['tip'] for i in held), t + 'the small tile says it in its tooltip', [x[i]['tip'] for i in held])
                    # another identical copy waits for Bungie at the same time: dashed, no mark
                    other = (W1 if held[0] in W1 else A1)[5]; W['writes'].clear()
                    if 'character' not in page:
                        cont = '.vit[data-roll="%s"]' if 'vault' in page else '.wcard[data-open="%s"]'
                        await pg.locator((cont % other) + ' [data-act="lock"]').click(); await pg.wait_for_timeout(700)
                        n = list(W['writes']); await pg.locator((cont % held[0]) + ' [data-act="lock"]').click(); await pg.wait_for_timeout(500)
                    else:
                        await pg.locator('.ctile[data-item="%s"]' % other).click(); await pg.locator('#cPop [data-a="lock"]').click(); await pg.wait_for_timeout(700)
                        check(await pg.locator('#cPop .heldmark').count() == 0, t + 'the item card of another copy has no mark')
                        n = list(W['writes']); await pg.keyboard.press('Escape')
                        while await pg.locator('#txnFloat [data-txndismiss]').count(): await pg.locator('#txnFloat [data-txndismiss]').first.click()   # its report can lie over the next item card
                        await pg.locator('.ctile[data-item="%s"]' % held[0]).click(); await pg.wait_for_timeout(300)
                        card = pg.locator('#cPop .heldmark'); check(await card.count() == 1 and 'never confirmed' in await card.inner_text(), t + 'the item card of the blocked copy says it in words'); await shot('card_' + mode)
                        await pg.locator('#cPop [data-a="lock"], #cPop [data-lock]').click(); await pg.wait_for_timeout(500)
                    check(n == [('SetLockState', other)], t + 'an identical copy still works', n)
                    check(W['writes'] == n and 'Not sent' in await said(), t + 'the blocked copy is refused, nothing is sent', (W['writes'], await said()))
                    await pg.keyboard.press('Escape'); await pg.evaluate("setStatus('')"); await pg.wait_for_timeout(500)
                    x = {i['id']: i for i in await pg.evaluate(LOOK, sel)}
                    check(x[other]['line'] == 'dashed' and x[other]['n'] == 0 and x[held[0]]['line'] == 'solid' and x[held[0]]['n'] == 1, t + 'waiting is dashed without the mark, blocked is solid with it', (x[other], x[held[0]]))
                    await pg.evaluate("document.querySelector('.held:not(.cheld)').scrollIntoView({ block: 'center' })"); await pg.wait_for_timeout(200); await shot(page.split('.')[0] + ('_' + mode if mode else ''))
                    await pg.evaluate("['invLedger','invMint','stream'].forEach(k => localStorage.removeItem(k)); localStorage.removeItem('writeHold:1:1|i:%s'); evWipe()" % W1[4])
                    over = await pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"); check(over <= 0, t + 'no sideways scroll', over)

            # the picker that brings vault items to a slot
            await go('character.html', '.ctile', 'one'); await pg.locator('[data-fill="%d"]' % KIN).first.click(); await pg.wait_for_selector('.cpick [data-pick]')
            check(await pg.eval_on_selector_all('.cpick .heldmark', "e => e.map(x => x.closest('[data-pick]').dataset.pick)") == [HELD_W], 'characters: the vault picker marks the same copy'); await shot('picker'); await pg.keyboard.press('Escape')

            # Review: the right copy, only that one, nothing sent
            await pg.evaluate("localStorage.removeItem('writeHold:1:1|i:%s')" % HELD_A); await go('index.html#weapons', PAGES[1][1]); W['writes'].clear()
            await pg.locator('#holdNotice [data-holdreview]').focus(); await pg.keyboard.press('Enter'); await pg.wait_for_selector('#uicOk')
            body = await pg.inner_text('#uicBody'); await shot('review')
            check(all(s in body for s in ('Lock Chroma Rush', 'Vault', 'Power 550', 'Tier 5', 'not locked', 'the good one', 'You have 6 of these', 'sent ')), 'Review names the item, place, what was asked, when, and what tells the copy apart', body)
            both = body + await notice(); check(not any(i in both for i in W1 + ['c1']), 'and shows no id', body)
            r = await pg.locator('.uic-box').bounding_box(); check(r['x'] >= 0 and r['x'] + r['width'] <= size[0], 'the dialog fits the window', r)
            await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
            check(await pg.locator('.heldmark').count() == 1 and await pg.evaluate("document.activeElement.matches('[data-holdreview]')"), 'Escape keeps it blocked and marked, and the focus is back on Review')

            # two tabs: the mark goes and comes without the list being drawn again
            two = await ctx.new_page(); await go('vault.html', PAGES[0][1], q=two)
            await two.evaluate("window.__draws = 0; window.__first = document.querySelector('.vit'); new MutationObserver(m => { for (const x of m) if ([...x.removedNodes].some(n => n.nodeType === 1 && !n.matches('.heldmark'))) window.__draws++; }).observe(document.getElementById('vList'), { childList: true, subtree: true })")
            marked = lambda: two.eval_on_selector_all('.vit.held', 'e => e.map(x => x.dataset.roll)')
            check(await marked() == [HELD_W], 'the other tab marks it too', await marked())
            await pg.bring_to_front(); await pg.click('#holdNotice [data-holdreview]'); await pg.click('#uicOk'); await pg.wait_for_timeout(600)
            check(await pg.locator('.heldmark, .held').count() == 0 and not await notice() and not W['writes'], 'allowed: the mark and the notice are gone here, nothing was sent', W['writes'])
            check(await marked() == [] and not await notice(two), 'and in the other tab')
            await pg.evaluate("a => (%s)(...a)" % HOLD, [A1[1], 'TransferItem', {'characterId': 'c1', 'transferToVault': False}, 2]); await two.wait_for_timeout(400)
            check(await marked() == [A1[1]] and 'Crest of Alpha Lupi (Vault)' in await notice(two), 'a hold set in this tab appears in the other', (await marked(), await notice(two)))
            check(await two.evaluate("window.__draws === 0 && document.contains(window.__first)"), 'the list there was never drawn again for it')
            await pg.locator('.wcard[data-open="%s"] [data-act="lock"]' % HELD_W).click(); await pg.wait_for_timeout(600)
            check(W['writes'] == [('SetLockState', HELD_W)], 'the released copy works again, one request', W['writes']); await two.close()

            # two holds: the notice and Review mean the same one, only that one is released, and keeping it blocked offers the other next
            lines = "(k => localStorage.getItem('writeHold:1:1|i:' + k) !== null)"
            for allow in (True, False):
                await clean(); await go('vault.html', PAGES[0][1]); await pg.evaluate("a => (%s)(...a)" % HOLD.replace('Date.now() - 1000', 'Date.now() - 9000'), [W1[1], 'EquipItem', {'characterId': 'c1'}, 1]); await pg.evaluate("a => (%s)(...a)" % HOLD, [A1[1], 'SetLockState', {'state': True}, 2])
                await pg.evaluate("drawHolds()"); t = await notice(); await pg.click('#holdNotice [data-holdreview]'); body = await pg.inner_text('#uicBody'); await pg.click('#uicOk' if allow else '#uicNo'); await pg.wait_for_timeout(400)
                left = [await pg.evaluate(lines + "('%s')" % i) for i in (W1[1], A1[1])]; t2 = await notice(); await pg.click('#holdNotice [data-holdreview]'); body2 = await pg.inner_text('#uicBody'); await pg.click('#uicNo')
                check('Chroma Rush (Vault) and 1 more' in t and 'Equip Chroma Rush' in body and left == [not allow, True] and 'Crest of Alpha Lupi (Vault)' in t2 and 'Lock Crest of Alpha Lupi' in body2, 'two holds, the first %s: the notice names the one Review opens, then the other' % ('allowed' if allow else 'kept'), (t, body, left, t2, body2))
            # accepted but not shown yet, then a change without an answer: the dialog does not call the page's own state the last read
            await clean(); await pg.evaluate("InvModel.clear()"); await go('vault.html', PAGES[0][1]); await pg.evaluate("setLock(byId('%s'), true).then(() => 0, () => 0)" % W1[1]); await pg.evaluate("a => (%s)(...a)" % HOLD, [W1[1], 'SetLockState', {'state': False}, 1]); await pg.evaluate("drawHolds()")
            await pg.click('#holdNotice [data-holdreview]'); body = await pg.inner_text('#uicBody'); await pg.click('#uicNo'); check('as last read' not in body and 'Bungie accepted and does not show yet' in body, 'an accepted change is not called the last read', body)
            # a blocked copy is never suggested for cleanup, unlocked in bulk or moved aside
            await clean(); await pg.evaluate("InvModel.clear()"); await go('armor.html', PAGES[2][1]); clean_ = "state.items.filter(i => elOf(i).cl === 'candidate').map(i => i.id)"; had = await pg.evaluate(clean_)
            pick = had[0] if had else ''; await pg.evaluate("a => (%s)(...a)" % HOLD, [pick, 'SetLockState', {'state': True}, 2]); now = await pg.evaluate(clean_)
            check(len(had) > 1 and sorted(now) == sorted(set(had) - {pick}) and await pg.evaluate("i => [elOf(byId(i)).junk, keepLockedA(byId(i)), invOpen(i)]", pick) == [False, True, True], 'Armor Triage: a blocked piece is no cleanup candidate and gets no junk tag, the others stay as they were', (had, now))

            # the same on Vault, whose rows come from the saved results, and in its armor and weapon records
            await go('vault.html', PAGES[0][1]); row = await pg.locator('.vit[data-roll="%s"]' % pick).text_content(); other = await pg.locator('.vit[data-roll="%s"]' % [i for i in had if i != pick][0]).text_content()
            check('leanup' not in row and 'leanup' in other, 'Vault: the blocked piece is not called a cleanup candidate, another one still is', (row, other))
            rec = "(i, v) => { const x = byId(i), b = { hash: x.hash, name: x.name, type: x.type, rar: x.rar, tier: x.gearTier || 0, locked: x.locked, equipped: x.equipped, loadout: false }, r = v.fromSaved(i, b); return [r.cl, r.pw]; }"
            got = await pg.evaluate("i => (%s)(i, ArmorView)" % rec, pick); check(got[0] != 'candidate' and got[1] == ['Bungie never confirmed a change'], 'and its record says why', got)
            await pg.evaluate("a => (%s)(...a)" % HOLD, [W1[1], 'SetLockState', {'state': True}, 1]); got = [await pg.evaluate("i => (%s)(i, WeaponView)" % rec, i) for i in (W1[1], W1[0])]
            check('Bungie never confirmed a change' in got[0][1] and 'Bungie never confirmed a change' not in got[1][1], 'weapons the same, by exact copy', got)

            # several, a missing copy, a stack, an unreadable record
            await clean(); await pg.evaluate("a => (%s)(...a)" % HOLD, [W1[1], 'EquipItem', {'characterId': 'c1'}, 1])
            for i in A1[:2]: await pg.evaluate("a => (%s)(...a)" % HOLD, [i, 'SetLockState', {'state': True}, 2])
            await pg.evaluate("drawHolds()"); t = await notice(); check('and 2 more' in t and '(Vault)' in t, 'several: the first by name and how many more', t); await shot('several')
            await clean(); W['gone'] = {W1[1]}; await pg.evaluate("a => (%s)(...a)" % HOLD, [W1[1], 'EquipItem', {'characterId': 'c1'}, 1]); await go('vault.html', PAGES[0][1])
            t = await notice(); check('Chroma Rush' in t and 'not in your last read' in t and '(' not in t, 'a copy that is gone: said plainly, no place guessed', t)
            await pg.click('#holdNotice [data-holdreview]'); body = await pg.inner_text('#uicBody'); await pg.click('#uicNo')
            check('does not show this copy' in body and 'Equip Chroma Rush on your Hunter' in body and 'Power' not in body, 'and in the dialog', body); W['gone'] = set()
            await clean(); await pg.evaluate("(() => { localStorage.setItem('writeHold:1:1|h:4:c1', JSON.stringify({ st: 'unknown', at: Date.now() - 90000000, op: 'PullFromPostmaster', b: { itemId: '0', itemReferenceHash: 4, stackSize: 5, characterId: 'c1' }, h: 4, mint: 0, read: 1 })); })()")
            for mode in ('one', 'all'):
                await go('character.html', '.ctile', mode); check(await pg.eval_on_selector_all('.held', 'e => e.map(x => x.dataset.pm)') == ['h4'], 'a stack (%s): its Postmaster tile is marked' % mode); await pg.evaluate("document.querySelector('.held').scrollIntoView({ block: 'center' })"); await shot('stack_' + mode)
            await go('vault.html', PAGES[0][1]); check(await pg.locator('.vit.held').count() == 1 and 'Enhancement Core' in await pg.locator('.vit.held').text_content(), 'and its Vault row')
            await pg.click('#holdNotice [data-holdreview]'); body = await pg.inner_text('#uicBody'); await pg.click('#uicNo')
            check('Pull 5 × Enhancement Core from the Postmaster to your Hunter' in body, 'the dialog names the amount', body)
            await clean(); await pg.evaluate("localStorage.setItem('writeHold:1:1|i:%s', '{broken')" % W1[1]); await go('vault.html', PAGES[0][1])
            check(await pg.eval_on_selector_all('.vit.held', 'e => e.map(x => x.dataset.roll)') == [W1[1]] and 'Chroma Rush (Vault)' in await notice(), 'a record that cannot be read still marks and names its copy', await notice())
            await clean(); await pg.evaluate("a => (%s)(...a)" % HOLD.replace('1:1|', '2:2|'), [W1[1], 'EquipItem', {}, 1]); await go('vault.html', PAGES[0][1])
            check(await pg.locator('.held').count() == 0 and not await notice(), "another account's hold marks nothing here")
            check(not perr, 'no page errors', perr); await ctx.close()
        await b.close()
    SRV.shutdown(); print('errors', errs)
asyncio.run(main())
