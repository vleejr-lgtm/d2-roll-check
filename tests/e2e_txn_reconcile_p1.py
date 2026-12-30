# 05M Phase 1 -- second staging correction round (owner-reported live finding, Dec 21 2026): a Choir of One
# move to Warlock stayed UNCONFIRMED for 14+ minutes even though a manual refresh, and DIM independently,
# both showed it correctly on Warlock the whole time. Focused coverage for the fix (core.js reconcileTxns(),
# stream.js txnPending()/renderTxnFloat()'s 5s auto-dismiss, the generalized overlayOpen() drawer/modal
# guard, the solid locked padlock, the shared note indicator, and the ornament hover-reveal):
#  1. An accepted card is settled by an ordinary LATER full-profile read (a manual refresh) -- never a new
#     request of reconcileTxns()'s own, and no single item read is made (docs/05m-verification-evidence.md).
#  2. A card marked superseded before Dec 23 2026, or replaced since, is never flipped by a later read.
#  3. A verified card disappears from the floating view after ~5s on its own, while the same record stays
#     in the Activity drawer (not deleted).
#  4. A card saved as unconfirmed before Dec 23 2026 stays readable and manually dismissible.
#  5. The floating card hides while an item-detail modal (.modal, not just the Activity/Postmaster drawers)
#     is open, and reappears once it closes.
#  6. The locked padlock renders as a solid filled body; unlocked stays an outline.
#  7. Vault shows a discreet note indicator for an item noted from My Weapons, without its own editor.
#  8. An ornamented item's image swaps to the base icon on hover and back to the ornament on mouse-out.
import asyncio, os, base64, json
from playwright.async_api import async_playwright
import _paths
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:300]))
    if not c: errs.append(m)

PX = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
lite = {}
def d(h, n, t, it, tier=5, b=0, c=3):
    lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
d(1, "Choir of One", "Shotgun", 3, 6, 1498876634)      # L1, lock target whose single-item read lags the real profile
d(2, "Ace of Spades", "Hand Cannon", 3, 6, 1498876634, 0)  # U2, has an applied ornament
d(999, "Borrowed Time (Ornament)", "Ornament", 19)

STATE = {'locked1': False, 'lockWrites': 0, 'itemReads': 0, 'minted': None}
import datetime
stamp = lambda s=0: (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=s)).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'
def prof():
    l1 = {"itemHash": 1, "itemInstanceId": "L1", "bucketHash": 138197802, "state": 1 if STATE['locked1'] else 0}   # Bungie always sends state
    return {'responseMintedTimestamp': STATE['minted'] or stamp(), "profileInventory": {"data": {"items": [l1,
      {"itemHash": 2, "itemInstanceId": "U2", "bucketHash": 138197802, "overrideStyleItemHash": 999}]}},
      "characters": {"data": {"c1": {"characterId": "c1", "classType": 2, "light": 2010, "dateLastPlayed": "2026-11-26T00:00:00Z"}}},
      "characterInventories": {"data": {"c1": {"items": []}}},
      "characterEquipment": {"data": {"c1": {"items": []}}},
      "itemComponents": {"instances": {"data": {"L1": {"primaryStat": {"value": 550}}, "U2": {"primaryStat": {"value": 760}, "gearTier": 6}}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}

async def route(rt):
    u = rt.request.url
    if 'Destiny2/Manifest' in u and u.rstrip('/').endswith('Manifest'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
    elif '/c/lite.json' in u: body = lite
    elif '/Actions/Items/SetLockState/' in u:
        want = json.loads(rt.request.post_data or '{}')
        STATE['locked1'] = bool(want.get('state')); STATE['lockWrites'] += 1; body = ok(0)
    elif '/Item/L1/' in u: STATE['itemReads'] += '307' in u; body = ok({"item": {"data": {"state": 1}}})   # 307 is the lock state; the roll card has its own read without it
    elif '/Destiny2/' in u and '/Profile/' in u: body = ok(prof())
    elif '/GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "1", "displayName": "T"}], "bungieNetUser": {"displayName": "T"}})
    elif u.endswith('.png'): return await rt.fulfill(body=PX, headers={"content-type": "image/png"})
    else: body = ok({})
    await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*"})

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        pg = await b.new_page(viewport={'width': 1440, 'height': 1000}); await pg.add_init_script(_paths.PLAYER_ON)
        await pg.route('**/*bungie.net/**', route)
        await pg.add_init_script("localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','c'); localStorage.setItem('auth', JSON.stringify({token:'t',exp:Date.now()+3600e3,bnetId:'1'})); localStorage.setItem('acctOwner','1:1');")
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(_paths.file_uri('vault.html'))
        await pg.wait_for_selector('.vit', timeout=15000)
        await pg.wait_for_timeout(300)

        # ---- 1+2. reconciliation: the card says Accepted until an ordinary later full-profile read (manual
        # Reload) settles it, never a new request of its own ----
        await pg.click('[data-act="lock"][data-id="L1"]')
        await pg.wait_for_function("document.querySelector('#txnFloat .sev.txn.txn-accepted')", timeout=10000)
        await pg.wait_for_timeout(500)
        check(STATE['itemReads'] == 0 and await pg.locator('#txnFloat .txn-accepted').count() == 1, 'Bungie\'s own success leaves the card Accepted, and no single item read is made', STATE)
        writes_after_confirmwrite = STATE['lockWrites']
        await pg.click('#btnReload')
        await pg.wait_for_function("document.querySelector('#txnFloat .sev.txn.txn-verified')", timeout=10000)
        check(True, 'the SAME card -- not a new one -- reaches verified once an ordinary manual refresh (a ' +
              'full profile read reconcileTxns() also observes) shows the real state')
        check(STATE['lockWrites'] == writes_after_confirmwrite, 'reconciliation never resent the write -- only a passive read already caused by the refresh settled it', STATE['lockWrites'])
        cards = await pg.evaluate("JSON.parse(localStorage.getItem('stream')||'[]').filter(e=>e.kind==='txn' && e.hash===1)")
        check(len(cards) == 1, 'still exactly one card for this item -- reconciliation updated it in place, never created a second', cards)

        # ---- 2. an older, superseded card for the same item is never flipped once a newer card for it is final ----
        await pg.evaluate("""() => {
          const all = JSON.parse(localStorage.getItem('stream')||'[]');
          all.unshift({t: Date.now() - 2000, kind: 'txn', txnId: 'txnOLD', status: 'accepted', superseded: true, op: 'lock', itemId: 'L1',
            sentAt: Date.now() - 3000, mint: 1, ev: 'new', bungieOp: 'SetLockState', body: {itemId: 'L1', characterId: null, state: true}, hash: 1, name: 'Choir of One (stale, older)'});
          all.unshift({t: Date.now() - 1000, kind: 'txn', txnId: 'txnNEW', status: 'verified', op: 'lock',
            sentAt: Date.now() - 3000, bungieOp: 'SetLockState', body: {itemId: 'L1', characterId: null, state: true}, hash: 1, name: 'Choir of One (newer, already final)'});
          localStorage.setItem('stream', JSON.stringify(all));
        }""")
        await pg.click('#btnReload')
        await pg.wait_for_timeout(800)
        old_status = await pg.evaluate("(JSON.parse(localStorage.getItem('stream')||'[]').find(e=>e.txnId==='txnOLD')||{}).status")
        check(old_status == 'accepted', 'the older, superseded card for the same item is left alone -- never retroactively verified by evidence a newer, already-final card already settled', old_status)
        await pg.evaluate("localStorage.setItem('stream', JSON.stringify(JSON.parse(localStorage.getItem('stream')||'[]').filter(e => !['txnOLD','txnNEW'].includes(e.txnId))))")

        # ---- 3. verified auto-dismisses from the floating view after ~5s; Activity keeps the record ----
        await pg.wait_for_timeout(5300)
        floating_after = await pg.eval_on_selector_all('#txnFloat .sev.txn', 'els => els.length')
        check(floating_after == 0, 'the verified card drops out of the floating view on its own after ~5s', floating_after)
        still_in_history = await pg.evaluate("JSON.parse(localStorage.getItem('stream')||'[]').filter(e=>e.kind==='txn' && e.hash===1).length")
        check(still_in_history == 1, 'but its Activity record is untouched -- auto-dismiss only clears the floating panel, never the history', still_in_history)

        # ---- 4. unconfirmed shows an explanatory note and stays dismissible ----
        await pg.evaluate("""() => {
          const all = JSON.parse(localStorage.getItem('stream')||'[]');
          all.unshift({t: Date.now(), kind: 'txn', txnId: 'txnFAKE1', status: 'unconfirmed', op: 'lock', itemId: 'ZZ', hash: 1, name: 'Choir of One'});
          localStorage.setItem('stream', JSON.stringify(all));
          renderTxnFloat();
        }""")
        note_txt = await pg.evaluate("(document.querySelector('[data-txndismiss=\"txnFAKE1\"]')?.closest('.sev')?.textContent) || ''")
        check('Not confirmed' in note_txt and 'Check in game' in note_txt, 'a card saved as unconfirmed before the change says what it means, not just the bare word', note_txt)
        await pg.click('[data-txndismiss="txnFAKE1"]')
        await pg.wait_for_timeout(200)
        gone = await pg.evaluate("JSON.parse(localStorage.getItem('stream')||'[]').filter(e=>e.txnId==='txnFAKE1').length")
        check(gone == 0, 'manual dismissal still removes an unconfirmed card entirely, from Activity too', gone)

        # ---- account binding: a stuck card legitimately reconciles once genuinely back on the SAME account
        # that owns it (a fully authenticated switch back, not a bare localStorage poke), via an ordinary
        # later read -- reconcileTxns() only ever uses that account's own real data under its own restored
        # session; it never touches a card while a DIFFERENT account is signed in (deterministic: the card
        # is fabricated already carrying bungieOp/body, as confirmWrite would leave it right after its own
        # 'accepted' step, sidestepping the real race of exactly when a live switch lands relative to that
        # step -- covered qualitatively, not exactly reproduced, in e2e_txn_ornament_engram.py) ----
        await pg.evaluate("""() => {
          const all = JSON.parse(localStorage.getItem('stream')||'[]');
          all.unshift({t: Date.now(), kind: 'txn', txnId: 'txnSWITCH1', status: 'accepted', op: 'lock', itemId: 'L1',
            sentAt: Date.now() - 3000, mint: 1, ev: 'new', bungieOp: 'SetLockState', body: {itemId: 'L1', characterId: null, state: true}, hash: 1, name: 'Choir of One'});
          localStorage.setItem('stream', JSON.stringify(all));
        }""")
        STATE['locked1'] = True
        await pg.evaluate("""(async () => {
          localStorage.setItem('auth', JSON.stringify({ token: 't2', exp: Date.now() + 3600e3, bnetId: '2' }));
          await switchOwner('2:2');
          window.dispatchEvent(new Event('d2rc:account'));
        })()""")
        await pg.evaluate("""(async () => {
          localStorage.setItem('auth', JSON.stringify({ token: 't1', exp: Date.now() + 3600e3, bnetId: '1' }));
          await switchOwner('1:1');
          window.dispatchEvent(new Event('d2rc:account'));
        })()""")
        await pg.evaluate("bungie('/Destiny2/3/Profile/1/?components=102,201,205', null, false, {})")
        await pg.wait_for_timeout(300)
        switch_cards = await pg.evaluate("JSON.parse(localStorage.getItem('stream')||'[]').filter(e=>e.txnId==='txnSWITCH1')")
        check(len(switch_cards) == 1 and switch_cards[0]['status'] == 'verified', 'a card left mid-flight through an account switch and back still reconciles to verified from account 1\'s own later read, never a duplicate', switch_cards)
        await pg.evaluate("localStorage.setItem('stream', JSON.stringify(JSON.parse(localStorage.getItem('stream')||'[]').filter(e => e.txnId !== 'txnSWITCH1')))")

        # ---- the read made right after a move is held to the same rules as any later read ----
        STATUS = "id => JSON.parse(localStorage.getItem('stream')).find(e => e.txnId === id).status"
        READ = "bungie('/Destiny2/3/Profile/1/?components=102,201,205', null, false, {})"
        await pg.evaluate("InvModel.clear(); localStorage.removeItem('invMint')")
        STATE['minted'] = stamp(60)
        await pg.evaluate(READ)   # this answer has been seen; L1 is in the vault
        async def confirm():
            tid = await pg.evaluate("""() => {
              const body = { itemId: 'L1', characterId: 'c1', transferToVault: true };
              const id = txnCard(null, { op: 'vault', itemId: 'L1', hash: 1, name: 'Own read' });
              confirmWrite(id, 'TransferItem', body, 1, actBind());
              txnCard(id, { ev: 'new' });   // as if it had been on the character before
              return id; }""")
            await pg.wait_for_timeout(600)
            return tid
        tid = await confirm()
        check(await pg.evaluate(STATUS, tid) == 'accepted', 'its own read never verifies from an answer no newer than one seen before the write', await pg.evaluate(STATUS, tid))
        STATE['minted'] = stamp(120)
        await pg.evaluate(READ)
        check(await pg.evaluate(STATUS, tid) == 'verified', 'and a newer answer settles that same card', await pg.evaluate(STATUS, tid))
        tid = await confirm()
        await pg.evaluate("txnReplaced('TransferItem', { itemId: 'L1', characterId: 'c1' }, 1)")   # an accepted later move
        STATE['minted'] = stamp(180); await pg.evaluate(READ)
        check(await pg.evaluate(STATUS, tid) == 'replaced', 'a card an accepted later change replaced is never verified', await pg.evaluate(STATUS, tid))
        STATE['minted'] = None
        await pg.evaluate("localStorage.setItem('stream', JSON.stringify(JSON.parse(localStorage.getItem('stream')||'[]').filter(e => e.kind !== 'txn'))); renderTxnFloat();")

        # ---- 5. overlay guard: an item detail modal takes priority over the floating card ----
        await pg.evaluate("""() => {
          const all = JSON.parse(localStorage.getItem('stream')||'[]');
          all.unshift({t: Date.now(), kind: 'txn', txnId: 'txnFAKE2', status: 'pending', op: 'lock', itemId: 'ZZ', hash: 1, name: 'Overlay test'});
          localStorage.setItem('stream', JSON.stringify(all));
          renderTxnFloat();
        }""")
        before_modal = await pg.eval_on_selector_all('#txnFloat .sev.txn', 'els => els.length')
        check(before_modal >= 1, 'the floating card is visible before any overlay opens', before_modal)
        await pg.evaluate("""() => {
          let m = document.querySelector('.modal'); if (!m){ m = document.createElement('div'); m.className = 'modal'; document.body.appendChild(m); }
          m.classList.remove('hidden'); if (typeof renderTxnFloat === 'function') renderTxnFloat();
        }""")
        during_modal = await pg.eval_on_selector_all('#txnFloat .sev.txn', 'els => els.length')
        check(during_modal == 0, 'the floating card hides while a .modal item-detail dialog is open, generalized beyond the Activity/Postmaster drawers', during_modal)
        await pg.evaluate("document.querySelector('.modal').classList.add('hidden'); if (typeof renderTxnFloat === 'function') renderTxnFloat();")
        after_modal = await pg.eval_on_selector_all('#txnFloat .sev.txn', 'els => els.length')
        check(after_modal >= 1, 'and reappears once the modal closes', after_modal)
        await pg.evaluate("localStorage.setItem('stream', JSON.stringify(JSON.parse(localStorage.getItem('stream')||'[]').filter(e => e.kind !== 'txn'))); if (typeof renderTxnFloat === 'function') renderTxnFloat();")

        # ---- 6. solid locked padlock vs. outline unlocked ----
        shapes = await pg.evaluate("""() => {
          const locked = lockIcon(true), unlocked = lockIcon(false);
          return { lockedHasFill: locked.includes('fill="currentColor"'), unlockedHasFill: unlocked.includes('fill="currentColor"') };
        }""")
        check(shapes['lockedHasFill'] and not shapes['unlockedHasFill'], 'locked draws a solid (filled) body; unlocked stays outline only', shapes)

        # ---- 7. shared, read-only note indicator ----
        await pg.evaluate("localStorage.setItem('notes', JSON.stringify({ 'L1': 'Keep for Trials' }))")
        await pg.reload()
        await pg.wait_for_selector('.vit', timeout=15000)
        mark = await pg.eval_on_selector('[data-roll="L1"] .notemark', 'el => el ? el.title : null')
        check(mark == 'Keep for Trials', 'Vault shows the note set elsewhere (My Weapons) as a discreet indicator, read only', mark)

        # ---- 8. ornament hover-reveal on an ornamented tile ----
        orn_attrs = await pg.eval_on_selector('[data-roll="U2"] img', 'el => ({ base: el.dataset.baseicon || "", orn: el.dataset.ornicon || "", src: el.getAttribute("src") })')
        check(orn_attrs['base'] and orn_attrs['orn'] and orn_attrs['base'] != orn_attrs['orn'], 'the ornamented tile carries both the base and ornament icon as data attributes', orn_attrs)
        check(orn_attrs['src'] == orn_attrs['orn'], 'and starts showing the applied ornament by default', orn_attrs)
        await pg.hover('[data-roll="U2"] img')
        await pg.wait_for_timeout(100)
        during_hover = await pg.eval_on_selector('[data-roll="U2"] img', 'el => el.getAttribute("src")')
        check(during_hover == orn_attrs['base'], 'hovering reveals the original underlying icon', during_hover)
        await pg.hover('body', position={'x': 5, 'y': 5})
        await pg.wait_for_timeout(100)
        after_leave = await pg.eval_on_selector('[data-roll="U2"] img', 'el => el.getAttribute("src")')
        check(after_leave == orn_attrs['orn'], 'moving the mouse away restores the applied ornament icon', after_leave)

        check(not errors, 'no page errors on vault.html', errors)
        await b.close()

asyncio.run(main())
print('errors', errs)
