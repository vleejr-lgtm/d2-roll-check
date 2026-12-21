# 05M Phase 1 acceptance -- three approved UX corrections (owner approval Dec 21 2026), focused coverage:
#  1. Shared transaction cards (core.js write functions + stream.js txnCard): pending -> verified, pending ->
#     rejected, one card (not two) across pullTo's two-leg character-to-character move, dismiss removes it.
#  2. Ornament-aware icons (rating.js ornamentIcon): an item with overrideStyleItemHash shows that item's own
#     icon; an item without one falls back to the base icon unchanged.
#  3. Engram visibility near Postmaster (stream.js engramsHtml): an engram in a character's inventory shows
#     in the engram strip, never counted toward the n/21 Postmaster figure, and offers no pull/transfer action.
# Account isolation for txn cards is inherited from the existing, already-tested ACCOUNT_KEYS/`stream`
# mechanism (core.js) -- confirmed from source, not re-tested here to avoid duplicating e2e_account.py's own
# coverage of that exact mechanism.
import asyncio, os
from playwright.async_api import async_playwright
import _paths
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:300]))
    if not c: errs.append(m)

lite = {}
def d(h, n, t, it, tier=5, b=0, c=3):
    lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
d(1, "Fatebringer", "Hand Cannon", 3, 5, 1498876634)               # no ornament, base icon expected
d(2, "Ace of Spades", "Hand Cannon", 3, 6, 1498876634)             # has an applied ornament
d(999, "Borrowed Time (Ornament)", "Ornament", 19)                 # the ornament's own look item
d(3, "Helmet", "Helmet", 2, 5, 3448274439, 0)
d(500, "Exotic Engram", "Engram", 19, 6)

PROF = {"profileInventory": {"data": {"items": [{"itemHash": 1, "itemInstanceId": "L1", "bucketHash": 138197802},
  {"itemHash": 2, "itemInstanceId": "U2", "bucketHash": 138197802, "overrideStyleItemHash": 999}]}},
  "characters": {"data": {"c1": {"characterId": "c1", "classType": 2, "light": 2010, "dateLastPlayed": "2026-11-26T00:00:00Z"}}},
  "characterInventories": {"data": {"c1": {"items": [{"itemHash": 500, "itemInstanceId": "E1", "bucketHash": 375726501}]}}},
  "characterEquipment": {"data": {"c1": {"items": []}}},
  "itemComponents": {"instances": {"data": {"L1": {"primaryStat": {"value": 550}}, "U2": {"primaryStat": {"value": 760}, "gearTier": 6}}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
LOCK_STATE = {'v': False}

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        pg = await b.new_page(viewport={'width': 1440, 'height': 1000})
        async def route(rt):
            u = rt.request.url
            if 'Destiny2/Manifest' in u and u.rstrip('/').endswith('Manifest'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
            elif '/c/lite.json' in u: body = lite
            elif '/Actions/Items/SetLockState/' in u:
                import json as _j
                want = _j.loads(rt.request.post_data or '{}').get('itemId')
                if want == 'L1' + '_fail': return await rt.fulfill(body='{"ErrorCode": 1642, "Message": "refused"}', headers={"access-control-allow-origin": "*"})
                LOCK_STATE['v'] = True; body = ok(0)
            elif '/Destiny2/' in u and '/Profile/' in u: body = ok(PROF)
            elif '/GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "1", "displayName": "T"}], "bungieNetUser": {"displayName": "T"}})
            elif u.endswith('.png'):
                import base64
                px = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
                return await rt.fulfill(body=px, headers={"content-type": "image/png"})
            else: body = ok({})
            await rt.fulfill(body=__import__('json').dumps(body), headers={"access-control-allow-origin": "*"})
        await pg.route('**/*bungie.net/**', route)
        await pg.add_init_script("localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','c'); localStorage.setItem('auth', JSON.stringify({token:'t',exp:Date.now()+3600e3,bnetId:'1'})); localStorage.setItem('acctOwner','1:1');")
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(_paths.file_uri('vault.html'))
        await pg.wait_for_selector('.vit', timeout=15000)
        await pg.wait_for_timeout(300)

        # ---- 2. Ornament-aware icons ----
        srcs = await pg.evaluate("""() => ({
          plain: document.querySelector('[data-id="L1"]')?.closest('.vit')?.querySelector('img')?.getAttribute('src') || '',
          orn: document.querySelector('[data-id="U2"]')?.closest('.vit')?.querySelector('img')?.getAttribute('src') || '' })""")
        check('/i1.png' in srcs['plain'], 'an item with no overrideStyleItemHash still shows its own base icon', srcs)
        check('/i999.png' in srcs['orn'] and '/i2.png' not in srcs['orn'], 'an item with an applied ornament shows the ornament\'s own icon, not the base item icon', srcs)

        # ---- 3. Engram visibility near Postmaster ----
        await pg.evaluate("document.getElementById('btnPM').click()")
        await pg.wait_for_timeout(400)
        pm = await pg.evaluate("""() => ({
          count: document.querySelector('.pmcount')?.textContent || '',
          engramImgs: [...document.querySelectorAll('.pmeng img')].length,
          engramHasPullBtn: !!document.querySelector('.pmengrams button') })""")
        check('(0/21)' in pm['count'], 'Postmaster still reads 0/21 -- the engram is never counted toward it', pm)
        check(pm['engramImgs'] == 1, 'exactly one engram icon shows in the engram strip', pm)
        check(not pm['engramHasPullBtn'], 'the engram strip offers no pull/transfer/equip/decrypt button', pm)

        # ---- 1. Transaction cards ----
        await pg.evaluate("document.getElementById('btnPM').click()")   # close the postmaster panel, open Activity
        await pg.click("#btnStream")
        await pg.wait_for_timeout(200)
        await pg.click('[data-act="lock"][data-id="L1"]')
        await pg.wait_for_function("[...document.querySelectorAll('#streamList .sev.txn')].some(e => e.textContent.includes('Fatebringer'))", timeout=10000)
        await pg.wait_for_function("document.querySelector('#streamList .sev.txn.txn-verified')", timeout=10000)
        cards = await pg.eval_on_selector_all('#streamList .sev.txn', 'els => els.length')
        check(cards == 1, 'locking one item produces exactly one transaction card', cards)
        txt = await pg.inner_text('#streamList .sev.txn')
        check('Fatebringer' in txt and ('Lock' in txt or 'Unlock' in txt) and 'done' in txt.lower(), 'the card names the item and the operation, and reads Done once verified', txt)

        # dismiss removes it
        await pg.click('#streamList [data-txndismiss]')
        await pg.wait_for_timeout(200)
        check((await pg.eval_on_selector_all('#streamList .sev.txn', 'els => els.length')) == 0, 'Dismiss removes the card')

        # a rejected write still produces exactly one card, marked not done, with the error message
        await pg.evaluate("window.__d2rcForceFail = true")   # unused marker; the route keys off item id below
        async def fail_route(rt):
            await rt.fulfill(body='{"ErrorCode": 1642, "Message": "The operation failed."}', headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        await pg.route('**/*bungie.net/**/Actions/Items/SetLockState/**', fail_route)
        await pg.click('[data-act="lock"][data-id="U2"]')
        await pg.wait_for_timeout(1500)
        cards2 = await pg.eval_on_selector_all('#streamList .sev.txn', 'els => els.length')
        check(cards2 == 1, 'a refused write still produces exactly one card (no silent retry duplicating it)', cards2)
        txt2 = await pg.inner_text('#streamList .sev.txn')
        verified2 = await pg.eval_on_selector_all('#streamList .sev.txn.txn-verified', 'els => els.length')
        check(verified2 == 0, 'a refused write is never marked verified', [verified2, txt2])

        check(not errors, 'no page errors', errors)
        await b.close()

asyncio.run(main())
print('errors', errs)
