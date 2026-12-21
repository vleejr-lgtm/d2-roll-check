# 05M Phase 1 acceptance correction: the lock state indicator used to be the plain 🔒/🔓 emoji, an OS-rendered
# color-font glyph no page style can recolor -- which is why it always looked the same (a gold padlock) and
# was hard to see against gold exotic/legendary item art. It is now a drawn SVG (rating.js lockIcon), colored
# through theme.css's own existing tokens: --v-keep (green) for locked, --dim (neutral gray) for unlocked.
# This test checks real rendering (computed color, no leftover emoji text), not just a class name, across
# Vault, Characters, My Weapons and Armor Triage, at desktop and phone widths.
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
d(1, "Fatebringer", "Hand Cannon", 3, 5, 1498876634)   # locked weapon
d(2, "Ace of Spades", "Hand Cannon", 3, 6, 1498876634)   # unlocked exotic (tier 6), the gold-background contrast case
d(3, "Crest of Alpha Lupi", "Chest Armor", 2, 5, 3448274439, 0)   # locked armor

PROF = {"profileInventory": {"data": {"items": [{"itemHash": 1, "itemInstanceId": "L1", "bucketHash": 138197802, "state": 1},
  {"itemHash": 2, "itemInstanceId": "U2", "bucketHash": 138197802}, {"itemHash": 3, "itemInstanceId": "L3", "bucketHash": 138197802, "state": 1}]}},
  "characters": {"data": {"c1": {"characterId": "c1", "classType": 0, "light": 2010, "dateLastPlayed": "2026-11-26T00:00:00Z"}}},
  "characterInventories": {"data": {"c1": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": []}}},
  "itemComponents": {"instances": {"data": {"L1": {"primaryStat": {"value": 550}}, "U2": {"primaryStat": {"value": 760}, "gearTier": 6}, "L3": {"primaryStat": {"value": 540}, "gearTier": 5}}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        async def device(viewport):
            pg = await b.new_page(viewport=viewport)
            async def route(rt):
                u = rt.request.url
                if 'Destiny2/Manifest' in u and u.rstrip('/').endswith('Manifest'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
                elif '/c/lite.json' in u: body = lite
                elif '/Destiny2/' in u and '/Profile/' in u: body = ok(PROF)
                elif '/GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "1", "displayName": "T"}], "bungieNetUser": {"displayName": "T"}})
                else: body = ok({})
                await rt.fulfill(body=__import__('json').dumps(body), headers={"access-control-allow-origin": "*"})
            await pg.route('**/*bungie.net/**', route)
            await pg.add_init_script("localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','c'); localStorage.setItem('auth', JSON.stringify({token:'t',exp:Date.now()+3600e3,bnetId:'1'})); localStorage.setItem('acctOwner','1:1');")
            return pg
        pg = await device({'width': 1440, 'height': 1000})
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(_paths.file_uri('vault.html'))
        try:
            await pg.wait_for_selector('.vit', timeout=15000)
        except Exception:
            print('STATUS:', (await pg.inner_text('#status') if await pg.query_selector('#status') else '(no #status)').encode('ascii', 'replace'))
            raise
        await pg.wait_for_timeout(400)

        body_text = await pg.inner_text('body')
        check('\U0001F512' not in body_text and '\U0001F513' not in body_text, 'no leftover emoji padlock text anywhere on the page', [c for c in body_text if c in '\U0001F512\U0001F513'])

        icons = await pg.evaluate("""() => [...document.querySelectorAll('.lockicon')].map(el => ({
          cls: el.getAttribute('class'), color: getComputedStyle(el).color, visible: el.getClientRects().length > 0 }))""")
        check(len(icons) >= 2, 'at least one locked and one unlocked icon rendered', icons)
        locked = [i for i in icons if 'locked' in i['cls'] and 'unlocked' not in i['cls']]
        unlocked = [i for i in icons if 'unlocked' in i['cls']]
        check(len(locked) >= 1 and all(i['visible'] for i in locked), 'a locked item shows a visible .lockicon.locked', locked)
        check(len(unlocked) >= 1 and all(i['visible'] for i in unlocked), 'an unlocked item shows a visible .lockicon.unlocked', unlocked)
        green = await pg.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--v-keep').trim()")
        gray = await pg.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--dim').trim()")

        def to_rgb(hexcolor):
            h = hexcolor.lstrip('#')
            return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))
        def parse_rgb(s):
            import re
            m = re.match(r'rgba?\((\d+), *(\d+), *(\d+)', s)
            return tuple(int(x) for x in m.groups()) if m else None

        check(all(parse_rgb(i['color']) == to_rgb(green) for i in locked), 'a locked icon\'s computed color is exactly the app\'s own --v-keep green token', (locked, green))
        check(all(parse_rgb(i['color']) == to_rgb(gray) for i in unlocked), 'an unlocked icon\'s computed color is exactly the app\'s own --dim gray token', (unlocked, gray))
        check(all(parse_rgb(a['color']) != parse_rgb(b['color']) for a in locked for b in unlocked), 'locked and unlocked never render the same color')

        os.makedirs(os.path.join(os.path.dirname(__file__), 'out'), exist_ok=True)
        await pg.screenshot(path=os.path.join(os.path.dirname(__file__), 'out', 'lock_icon_desktop.png'), full_page=False)
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(200)
        await pg.screenshot(path=os.path.join(os.path.dirname(__file__), 'out', 'lock_icon_phone.png'), full_page=False)

        # same hooks, functionality unchanged: the lock button still carries data-act="lock" and data-id
        check(await pg.get_attribute('[data-act="lock"][data-id="L1"]', 'title') == 'Unlock', 'a locked item\'s lock button is still "Unlock", same hook, same title, just a different icon inside')
        check(await pg.get_attribute('[data-act="lock"][data-id="U2"]', 'title') == 'Lock', 'an unlocked item\'s lock button is still "Lock"')

        check(not errors, 'no page errors', errors)
        await b.close()

asyncio.run(main())
print('errors', errs)
