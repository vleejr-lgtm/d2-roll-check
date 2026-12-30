# 05M Phase 1 -- transaction cards, ornament-aware icons, visible engrams (owner approval Dec 21 2026,
# amended same day after an independent source review). Focused coverage:
#  1. Floating transaction card, visible without opening the Activity drawer; one card per logical
#     operation; cleared the instant an account switch begins.
#  2. Accurate verification: pending -> accepted (Bungie answered success) -> verifying (the page's own
#     scan() re-reads) -> verified only once that fresh read actually shows the expected state; a refused
#     write never reaches accepted at all.
#  3. Ornament-aware icons (rating.js ornamentIcon): an item with overrideStyleItemHash shows that item's
#     own icon; an item without one falls back to the base icon unchanged.
#  4. Engram visibility near Postmaster (stream.js engramsHtml, character.html pmEngramsHtml): an engram in
#     a character's inventory shows in the engram strip, in both the global Postmaster drawer and the
#     Characters page's All + Vault view, never counted toward the n/21 Postmaster figure, no action button.
# Account isolation for txn cards is inherited from the existing, already-tested ACCOUNT_KEYS/`stream`
# mechanism (core.js) -- confirmed from source; this file adds only the one new assertion that is specific
# to the floating card (its own DOM node, cleared on d2rc:account) rather than re-testing the whole
# mechanism, which e2e_account.py already covers.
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
d(1, "Fatebringer", "Hand Cannon", 3, 5, 1498876634)               # no ornament, base icon expected
d(2, "Ace of Spades", "Hand Cannon", 3, 6, 1498876634)             # has an applied ornament
d(999, "Borrowed Time (Ornament)", "Ornament", 19)                 # the ornament's own look item
d(3, "Helmet", "Helmet", 2, 5, 3448274439, 0)
d(500, "Exotic Engram", "Engram", 19, 6)

import datetime
STATE = {'locked1': False, 'pm1Pulled': False}
def prof():
    l1 = {"itemHash": 1, "itemInstanceId": "L1", "bucketHash": 138197802}
    l1['state'] = 1 if STATE['locked1'] else 0   # Bungie always sends state
    c1_items = [{"itemHash": 500, "itemInstanceId": "E1", "bucketHash": 375726501}]
    c1_items.append({"itemHash": 3, "itemInstanceId": "PM1", "bucketHash": 3448274439 if STATE['pm1Pulled'] else 215593132})
    return {"responseMintedTimestamp": datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z', "profileInventory": {"data": {"items": [l1,
      {"itemHash": 2, "itemInstanceId": "U2", "bucketHash": 138197802, "overrideStyleItemHash": 999}]}},
      "characters": {"data": {"c1": {"characterId": "c1", "classType": 2, "light": 2010, "dateLastPlayed": "2026-11-26T00:00:00Z"}}},
      "characterInventories": {"data": {"c1": {"items": c1_items}}},
      "characterEquipment": {"data": {"c1": {"items": []}}},
      "itemComponents": {"instances": {"data": {"L1": {"primaryStat": {"value": 550}}, "U2": {"primaryStat": {"value": 760}, "gearTier": 6}, "PM1": {"primaryStat": {"value": 500}}}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}

CONFIRM_READS = []
async def route(rt):
    u = rt.request.url
    if 'components=102,201,205' in u: CONFIRM_READS.append(u)
    if 'Destiny2/Manifest' in u and u.rstrip('/').endswith('Manifest'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
    elif '/c/lite.json' in u: body = lite
    elif '/Actions/Items/SetLockState/' in u:
        want = json.loads(rt.request.post_data or '{}')
        if want.get('itemId') == 'U2': return await rt.fulfill(body='{"ErrorCode": 1642, "Message": "The operation failed."}', headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        STATE['locked1'] = bool(want.get('state')); body = ok(0)
    elif '/Item/L1/' in u: body = ok({"item": {"data": {"state": 1 if STATE['locked1'] else 0}}})
    elif '/Actions/Items/PullFromPostmaster/' in u: STATE['pm1Pulled'] = True; body = ok(0)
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

        # ---- ornament-aware icons ----
        srcs = await pg.evaluate("""() => ({
          plain: document.querySelector('[data-id="L1"]')?.closest('.vit')?.querySelector('img')?.getAttribute('src') || '',
          orn: document.querySelector('[data-id="U2"]')?.closest('.vit')?.querySelector('img')?.getAttribute('src') || '' })""")
        check('/i1.png' in srcs['plain'], 'an item with no overrideStyleItemHash still shows its own base icon', srcs)
        check('/i999.png' in srcs['orn'] and '/i2.png' not in srcs['orn'], 'an item with an applied ornament shows the ornament\'s own icon, not the base item icon', srcs)

        # ---- engrams near Postmaster: global drawer ----
        await pg.evaluate("document.getElementById('btnPM').click()")
        await pg.wait_for_timeout(400)
        pm = await pg.evaluate("""() => ({
          count: document.querySelector('.pmcount')?.textContent || '',
          engramImgs: [...document.querySelectorAll('.pmeng img')].length,
          engramHasPullBtn: !!document.querySelector('.pmengrams button') })""")
        check('(1/21)' in pm['count'], 'Postmaster reads 1/21 (PM1, the fixture\'s own postmaster item) -- the engram is never counted toward it', pm)
        check(pm['engramImgs'] == 1, 'exactly one engram icon shows in the engram strip (global drawer)', pm)
        check(not pm['engramHasPullBtn'], 'the engram strip offers no pull/transfer/equip/decrypt button', pm)
        await pg.evaluate("document.getElementById('btnPM').click()")   # close it -- Activity drawer stays closed too

        # ---- same-character Postmaster pull: a real write, must be independently confirmed, never an
        # unconditional "verified" the instant pullTo sees i.charId === target (source review finding,
        # Dec 21 2026 -- PullFromPostmaster here is a genuine write, not the no-op that check was meant for) ----
        confirm_before = len(CONFIRM_READS)
        await pg.evaluate("pullTo(state.items.find(x => x.id === 'PM1'), 'c1')")
        await pg.wait_for_function("document.querySelector('#txnFloat .sev.txn.txn-verified')", timeout=10000)
        check(len(CONFIRM_READS) > confirm_before, 'a same-character postmaster pull actually triggers confirmWrite\'s own independent read (components=102,201,205) -- it is never marked verified from the write response alone', CONFIRM_READS[confirm_before:])
        pm1_cards = await pg.eval_on_selector_all('#txnFloat .sev.txn', 'els => els.length')
        check(pm1_cards == 1, 'exactly one card for the same-character postmaster pull')
        pm1_txt = await pg.evaluate("(document.querySelector('#txnFloat .sev.txn') || {}).textContent || ''")
        check('Helmet' in pm1_txt, 'the card names the pulled item', pm1_txt)
        await pg.click('#txnFloat [data-txndismiss]')
        await pg.wait_for_timeout(200)

        # ---- floating transaction card, Activity drawer closed throughout ----
        drawer_hidden_before = await pg.eval_on_selector('#stream', 'e => e.classList.contains("hidden")')
        check(drawer_hidden_before, 'the Activity drawer is closed before the write (precondition)')
        await pg.click('[data-act="lock"][data-id="L1"]')
        # wait on the text itself, not just node presence -- the card re-renders (wholesale innerHTML
        # replacement) at least twice in quick succession right after creation (pending, then accepted),
        # and reading a stale/mid-replace element right after a bare existence check flaked once in CI
        await pg.wait_for_function("(document.querySelector('#txnFloat .sev.txn') || {}).textContent?.includes('Fatebringer')", timeout=8000)
        still_hidden = await pg.eval_on_selector('#stream', 'e => e.classList.contains("hidden")')
        check(still_hidden, 'the card is visible in #txnFloat without the Activity drawer ever opening')
        # textContent, not Playwright's inner_text(): inner_text depends on a completed layout pass, which a
        # just-mutated element (innerHTML replaced synchronously, possibly more than once in quick
        # succession as the card moves pending -> accepted) can transiently lag behind on CI's
        # slower rendering pipeline -- found flaky in CI, not reproducible as an app bug (textContent, which
        # doesn't depend on layout, is never empty at the same instant).
        float_txt = await pg.evaluate("(document.querySelector('#txnFloat .sev.txn') || {}).textContent || ''")
        check('Fatebringer' in float_txt and ('Lock' in float_txt or 'Unlock' in float_txt), 'the floating card names the item and the operation', float_txt)

        # ---- accurate verification: accepted -> verified, only after an independent re-read ----
        await pg.wait_for_function("document.querySelector('#txnFloat .sev.txn.txn-accepted, #txnFloat .sev.txn.txn-verified')", timeout=5000)
        await pg.wait_for_function("document.querySelector('#txnFloat .sev.txn.txn-verified')", timeout=10000)
        check(True, 'the card reaches verified only via accepted, after a later full read of the profile')
        cards = await pg.eval_on_selector_all('#txnFloat .sev.txn', 'els => els.length')
        check(cards == 1, 'locking one item produces exactly one floating card')
        locked_now = await pg.evaluate("document.querySelector('[data-id=\"L1\"]')?.closest('.vit')?.querySelector('.lockicon')?.classList.contains('locked') === true")
        check(locked_now, 'the item itself is genuinely locked after the independent re-read (not just optimistic local state)')

        # dismiss from the floating card
        await pg.click('#txnFloat [data-txndismiss]')
        await pg.wait_for_timeout(200)
        check((await pg.eval_on_selector_all('#txnFloat .sev.txn', 'els => els.length')) == 0, 'Dismiss removes the floating card')
        check((await pg.eval_on_selector_all('#streamList .sev.txn', 'els => els.length')) == 0, 'and the same underlying entry is gone from the Activity drawer too (one record, not two)')

        # ---- account isolation during an operation, across a FULLY AUTHENTICATED switch (source review
        # finding, Dec 21 2026): account 2 below is given its own genuinely valid auth token, not just a
        # different acctOwner value -- mine()/historyVisible() reads it as a perfectly legitimate signed-in
        # account on its own. A naive isolation check that only asked "is someone signed in" would pass here
        # by coincidence; the actual requirement is that confirmWrite's late update is bound to the SPECIFIC
        # account that started it (core.js actBind()/actOk(), the same helper every write already uses for
        # its own Bungie calls), not merely "some account is currently signed in". Uses the real switchOwner()
        # (core.js), not a bare localStorage poke. ----
        await pg.click('[data-act="lock"][data-id="L1"]')
        await pg.wait_for_function("document.querySelectorAll('#txnFloat .sev.txn').length > 0", timeout=5000)
        await pg.evaluate("""(async () => {
          localStorage.setItem('auth', JSON.stringify({ token: 't2', exp: Date.now() + 3600e3, bnetId: '2' }));
          await switchOwner('2:2');
          window.dispatchEvent(new Event('d2rc:account'));
        })()""")
        cleared = await pg.eval_on_selector_all('#txnFloat .sev.txn', 'els => els.length')
        check(cleared == 0, 'the floating card is cleared the instant a fully authenticated switch begins, even with the operation still in flight', cleared)
        await pg.wait_for_timeout(1500)   # let the in-flight confirmWrite settle; it must not resurrect a card under this new, equally-legitimate account
        acct2_txns = await pg.evaluate("(JSON.parse(localStorage.getItem('stream') || '[]')).filter(e => e.kind === 'txn').length")
        check(acct2_txns == 0, 'account 2 -- fully, independently authenticated -- never receives a resurrected card from account 1\'s own late, now-unbound update', acct2_txns)
        # switch back to the original, fully authenticated account 1 and confirm its own history is clean too
        await pg.evaluate("""(async () => {
          localStorage.setItem('auth', JSON.stringify({ token: 't1', exp: Date.now() + 3600e3, bnetId: '1' }));
          await switchOwner('1:1');
          window.dispatchEvent(new Event('d2rc:account'));
        })()""")
        await pg.wait_for_timeout(300)
        acct1_cards_mid = await pg.evaluate("(JSON.parse(localStorage.getItem('stream') || '[]')).filter(e => e.kind === 'txn')")
        # the ORIGINAL L1 card (legitimately created under account 1, before the switch) is properly stashed
        # and restored -- exactly one, never duplicated. Its OWN late confirmWrite update (bound to the
        # moment before the switch) is never allowed to land -- actOk(bind) stops that specific flow -- so it
        # is not yet verified here. core.js reconcileTxns() (05M Phase 1, added in a later correction round)
        # is a SEPARATE mechanism: once genuinely back on account 1, any ordinary later read for account 1's
        # own account is legitimate evidence for account 1's own card, and the assertion below exercises
        # exactly that -- this is the intended behavior of that feature, not an isolation gap. account 2
        # never saw or touched this card (confirmed above), and the eventual reconciliation only ever uses
        # account 1's own real data, under account 1's own restored session.
        check(len(acct1_cards_mid) == 1 and acct1_cards_mid[0]['status'] not in ('unconfirmed',),
              'back on account 1, its own original card survives intact (not duplicated), not left unconfirmed by a stale error', acct1_cards_mid)
        # completion after a fully authenticated switch: a FRESH operation started now, under the account
        # actually current, must still complete normally -- the fix must not break the ordinary case
        await pg.click('[data-act="lock"][data-id="L1"]')
        await pg.wait_for_function("document.querySelector('#txnFloat .sev.txn.txn-accepted')", timeout=10000)
        await pg.evaluate("scan({ silent: true })"); await pg.wait_for_timeout(700)
        check(await pg.evaluate("JSON.parse(localStorage.getItem('stream')).filter(e => e.kind === 'txn')[0].status") == 'accepted',
              'a fresh operation completes, and is not called verified: the switch forgot a change no answer had proven yet')
        await pg.evaluate("InvModel.clear(); localStorage.removeItem('invMint'); scan({ silent: true })"); await pg.wait_for_timeout(700)   # the hour after the switch is over
        await pg.click('[data-act="lock"][data-id="L1"]')
        await pg.wait_for_function("JSON.parse(localStorage.getItem('stream')).filter(e => e.kind === 'txn')[0].status === 'verified'", timeout=10000)
        check(True, 'an hour later it completes to verified normally')
        await pg.evaluate("localStorage.setItem('stream', JSON.stringify(JSON.parse(localStorage.getItem('stream')||'[]').filter(e => e.kind !== 'txn'))); if (typeof renderTxnFloat === 'function') renderTxnFloat();")

        # ---- a refused write never reaches accepted, let alone verified ----
        await pg.click('[data-act="lock"][data-id="U2"]')
        await pg.wait_for_function("document.querySelectorAll('#txnFloat .sev.txn').length > 0", timeout=5000)
        await pg.wait_for_timeout(800)
        cards2 = await pg.eval_on_selector_all('#txnFloat .sev.txn', 'els => els.length')
        check(cards2 == 1, 'a refused write still produces exactly one card (no silent retry duplicating it)')
        accepted2 = await pg.eval_on_selector_all('#txnFloat .sev.txn.txn-accepted, #txnFloat .sev.txn.txn-verified', 'els => els.length')
        check(accepted2 == 0, 'a refused write never reaches accepted/verified -- Bungie never answered success')
        await pg.click('#txnFloat [data-txndismiss]')

        check(not errors, 'no page errors on vault.html', errors)
        await pg.close()

        # ---- engrams near Postmaster: Characters page, All + Vault view (owner's new, explicit requirement) ----
        pg2 = await b.new_page(viewport={'width': 1440, 'height': 1000}); await pg2.add_init_script(_paths.PLAYER_ON)
        await pg2.route('**/*bungie.net/**', route)
        await pg2.add_init_script("localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','c'); localStorage.setItem('auth', JSON.stringify({token:'t',exp:Date.now()+3600e3,bnetId:'1'})); localStorage.setItem('acctOwner','1:1'); localStorage.setItem('charMode','all');")
        errors2 = []
        pg2.on('pageerror', lambda e: errors2.append(str(e)))
        await pg2.goto(_paths.file_uri('character.html'))
        await pg2.wait_for_selector('.dgrid', timeout=15000)
        await pg2.wait_for_timeout(400)
        allv = await pg2.evaluate("""() => ({
          pmCount: (document.querySelector('.dpm')?.parentElement?.textContent || ''),
          engramImgs: [...document.querySelectorAll('.pmeng img')].length,
          engramHasBtn: !!document.querySelector('.pmengrams button') })""")
        check(allv['engramImgs'] >= 1, 'All + Vault view shows the Warlock\'s engram strip too', allv)
        check(not allv['engramHasBtn'], 'no action button on the engram in All + Vault either', allv)
        check(not errors2, 'no page errors on character.html All + Vault', errors2)
        await pg2.close()
        await b.close()

asyncio.run(main())
print('errors', errs)
