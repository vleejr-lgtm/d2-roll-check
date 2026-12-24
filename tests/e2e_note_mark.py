# The mark that says "this copy has a note": one drawn green icon on Characters, Vault, My Weapons and Armor Triage.
# Found in staging acceptance (Dec 24 2026): the marker was in the page, but as an 8 px emoji half under the lock, and the
# test only asked whether it existed. This one measures what a player sees: size, colour, place, and that no other mark
# (lock, tier diamonds, power, verdict, buttons, the name itself) lies over it or under it, with every mark present at once,
# on small tiles and large cards, at computer and phone widths, among identical copies. Fixtures only, nothing is sent.
import asyncio, io, json, struct, zlib
from playwright.async_api import async_playwright
import _paths, localserver
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:600]))
    if not c: errs.append(m)
def png(rgb, n=96):
    raw = b''.join(b'\0' + bytes(rgb) * n for _ in range(n)); ch = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', n, n, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b'')
# item art the mark has to be read on: white, the mark's own green, gold, near black
ART = {'/w.png': png((245, 245, 245)), '/g.png': png((63, 179, 127)), '/y.png': png((206, 174, 51)), '/k.png': png((18, 18, 22))}
KIN, HELM, VAULT, PM = 1498876634, 3448274439, 138197802, 215593132
LONG = 'The Exceptionally Long Winded Weapon Of Many Wandering Words'
lite = {}
def d(h, n, t, it, b, icon, tier=5, c=3): lite[str(h)] = {"displayProperties": {"name": n, "icon": icon}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
d(1, 'Chroma Rush', 'Auto Rifle', 3, KIN, '/w.png'); d(2, 'Bold Endings', 'Hand Cannon', 3, KIN, '/g.png'); d(3, LONG, 'Hand Cannon', 3, KIN, '/y.png', 6); d(4, 'Crest of Alpha Lupi', 'Helmet', 2, HELM, '/k.png', 5, 2)
# id: (hash, place, locked, note)
NOTE = 'Keep for <b>Trials</b> & "raids"'
ITEMS = {'9001': (2, 'eq', 1, NOTE), '9002': (1, 'bag', 1, 'one'), '9003': (1, 'bag', 0, 'two'), '9004': (1, 'bag', 1, ''), '9005': (1, 'bag', 0, ''), '9006': (1, 'vault', 1, 'three'), '9007': (3, 'vault', 1, 'four'),
         '9008': (1, 'vault', 0, ''), '9009': (4, 'vault', 1, 'five'), '9010': (4, 'vault', 0, ''), '9011': (4, 'eq', 0, 'six'), '9012': (1, 'pm', 0, 'seven'), '9013': (1, 'pm', 0, '')}
NOTED = {i for i, v in ITEMS.items() if v[3]}
rec = lambda i: {"itemHash": ITEMS[i][0], "itemInstanceId": i, "bucketHash": {'vault': VAULT, 'pm': PM}.get(ITEMS[i][1], HELM if ITEMS[i][0] == 4 else KIN), "state": ITEMS[i][2], "quantity": 1}
at = lambda *p: {"items": [rec(i) for i in ITEMS if ITEMS[i][1] in p]}
STATS = {"stats": {str(h): {"statHash": h, "value": v} for h, v in ((2996146975, 30), (392767087, 0), (1943323491, 25), (1735777505, 20), (144602215, 0), (4244567218, 0))}}
PROF = {"characters": {"data": {"c1": {"characterId": "c1", "classType": 2, "light": 550, "dateLastPlayed": "2026-12-01T00:00:00Z"}}}, "profileInventory": {"data": at('vault')},
        "characterInventories": {"data": {"c1": at('bag', 'pm')}}, "characterEquipment": {"data": {"c1": at('eq')}}, "characterLoadouts": {"data": {"c1": {"loadouts": []}}},
        "itemComponents": {"instances": {"data": {i: {"primaryStat": {"value": 550}, "gearTier": 5} for i in ITEMS}}, "stats": {"data": {i: STATS for i in ITEMS if ITEMS[i][0] == 4}}, "sockets": {"data": {i: {"sockets": []} for i in ITEMS}}}}
# every weapon carries a saved verdict, so the tiles show their label too
VERD = {i: ['keep', '', '1/1', 0, None, {"v": "keep", "g": "", "pe": [80, 80, 'h', 'PvE'], "pp": None, "bf": "PvE", "c": "h", "t": "community", "p": "none", "pw": [], "cl": "no", "lo": "no", "ch": [], "ms": [], "up": [], "mt": ["", 5], "why": "", "ev": "eval-1.1.0", "ac": [], "el": "arc", "dc": 1, "h": ITEMS[i][0]}] for i in ITEMS if ITEMS[i][0] != 4}
ok = lambda r: {"ErrorCode": 1, "Response": r}
INIT = "if (!localStorage.getItem('auth')){ Object.entries(%s).forEach(([k, v]) => localStorage.setItem(k, v)); localStorage.setItem('auth', JSON.stringify({ token: 't', exp: Date.now() + 3600e3, bnetId: 'B1' })); localStorage.setItem('verdicts:weapons', JSON.stringify({ at: Date.now(), owner: 'B1:42', m: %s })); }"
STORE = {'apiKey': 'k', 'clientId': 'c', 'acctOwner': 'B1:42', 'wlPresets': json.dumps({'aegis': False, 'gigpve': False, 'gigpvp': False}), 'notes': json.dumps({i: ITEMS[i][3] for i in NOTED})}
# Everything drawn around the mark, as rectangles. A name counts line by line, so an empty end of a line is not an overlap.
MEASURE = """(box) => {
  const R = r => [r.left, r.top, r.right, r.bottom], hit = (a, b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 0.5 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.5;
  return [...document.querySelectorAll(box.sel)].map(el => {
    const id = el.getAttribute(box.id), marks = [...el.querySelectorAll('.notemark')], m = marks[0]; if (!m) return { id, n: 0 };
    m.scrollIntoView({ block: 'center' });
    const svg = m.querySelector('svg'), r = R((svg || m).getBoundingClientRect()), host = R(el.getBoundingClientRect()), near = {};
    const add = (k, q) => el.querySelectorAll(q).forEach(e => { if (m.contains(e) || e.contains(m) || !e.checkVisibility()) return; if (hit(r, R(e.getBoundingClientRect()))) near[k] = 1; });
    add('lock', '.lockicon'); add('tier', '.tpips i'); add('power', '.pw'); add('verdict', '.vt'); add('badge', '.badge, .wv-badges > *, .ctier, .score, .pill, .eqbadge'); add('button', 'button, select, input'); add('picture', '.ticon img, .chead img');
    for (const q of ['.vname', '.name', '.meta', '.vmeta', '.mynote']) el.querySelectorAll(q).forEach(e => { const g = document.createRange(); g.selectNodeContents(e); for (const x of g.getClientRects()) if (hit(r, R(x))) near[q] = 1; });
    const lock = [...el.querySelectorAll('.lockicon')].find(e => e.checkVisibility()), L = lock && R(lock.getBoundingClientRect());
    const top = document.elementFromPoint((r[0] + r[2]) / 2, (r[1] + r[3]) / 2);
    return { id, n: marks.length, svg: !!svg, emoji: /\\p{Extended_Pictographic}/u.test(m.textContent), w: r[2] - r[0], h: r[3] - r[1], color: getComputedStyle(m).color, label: m.getAttribute('aria-label'), role: m.getAttribute('role'), title: m.title, near: Object.keys(near),
      inside: r[0] >= host[0] - .5 && r[1] >= host[1] - .5 && r[2] <= host[2] + .5 && r[3] <= host[3] + .5, inView: r[0] >= 0 && r[2] <= innerWidth + .5, seen: !!top && (m.contains(top) || top === el || el.contains(top)), level: L ? Math.abs((r[1] + r[3]) / 2 - (L[1] + L[3]) / 2) : 0, tip: el.title, r };
  });
}"""
def lum(c): v = [x / 255 for x in c]; v = [x / 12.92 if x <= .03928 else ((x + .055) / 1.055) ** 2.4 for x in v]; return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]
def contrast(a, b): x, y = sorted((lum(a), lum(b)), reverse=True); return (x + .05) / (y + .05)
GREEN = (63, 179, 127)

async def main():
    srv, base = localserver.start()
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        async def route(rt):
            u = rt.request.url.split('?')[0]
            if u.endswith('.png'): return await rt.fulfill(body=ART.get('/' + u.split('/')[-1], ART['/k.png']), headers={"content-type": "image/png"})
            if 'githubusercontent' in u: return await rt.fulfill(body='title:t\ndimwishlist:item=1&perks=5\ndimwishlist:item=2&perks=5\ndimwishlist:item=3&perks=5\n' if 'dim' in u.lower() else '', status=200 if 'dim' in u.lower() else 404, headers={"access-control-allow-origin": "*"})
            if u.endswith('/Manifest/'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
            elif u.endswith('/c/lite.json'): body = lite
            elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42", "bungieNetUser": {"membershipId": "B1"}})
            elif '/Item/' in u: body = ok({"instance": {"data": {}}, "stats": {"data": {"stats": {}}}, "sockets": {"data": {"sockets": []}}, "reusablePlugs": {"data": {"plugs": {}}}})
            elif '/Profile/' in u: body = ok(PROF)
            else: body = ok({})
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        for name, size, phone in (('computer', (1440, 1000), False), ('phone', (390, 844), True)):
            ctx = await b.new_context(viewport={'width': size[0], 'height': size[1]}, has_touch=phone, is_mobile=phone)
            for pat in ('https://www.bungie.net/**', 'https://raw.githubusercontent.com/**'): await ctx.route(pat, route)
            await ctx.add_init_script(INIT % (json.dumps(STORE), json.dumps(VERD)))
            pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
            async def look(page, box, want, ids, setup=None, tag=''):
                await pg.goto(base + page); await pg.wait_for_selector(box['sel'], timeout=30000); await pg.wait_for_timeout(500)
                if setup: await pg.evaluate(setup); await pg.wait_for_timeout(300)
                got = {x['id']: x for x in await pg.evaluate(MEASURE, box)}; t = '%s, %s%s: ' % (page.split('.')[0], name, tag); mk = [x for x in got.values() if x['n']]
                check(set(ids) <= set(got), t + 'every copy is on the page', sorted(set(ids) - set(got)))
                check({x['id'] for x in mk} == want and all(x['n'] == 1 for x in mk), t + 'one mark on each copy with a note, none on the others (identical copies included)', sorted(x['id'] for x in mk))
                check(all(x.get('svg') and not x['emoji'] and x['color'] == 'rgb(63, 179, 127)' for x in mk), t + 'a drawn icon in the solid green, no emoji', mk[:1])
                check(all(x['w'] >= 12 and x['h'] >= 12 and x['w'] <= 16 for x in mk), t + 'large enough to see, no larger than the lock', [(x['id'], x['w'], x['h']) for x in mk])
                check(all(x['inside'] and x['inView'] and x['seen'] for x in mk), t + 'whole, inside its tile or card, and nothing drawn over it', [(x['id'], x['inside'], x['inView'], x['seen']) for x in mk if not (x['inside'] and x['inView'] and x['seen'])])
                check(all(not x['near'] for x in mk), t + 'touches no lock, diamond, power, verdict, badge, button or word', [(x['id'], x['near']) for x in mk if x['near']])
                check(all(x['role'] == 'img' and x['label'] == 'Has a note' and x['title'] == ITEMS[x['id']][3] for x in mk), t + 'named for a screen reader, the note as its tooltip', mk[:1])
                raw = await pg.evaluate("/<svg|<path|viewBox=/.test(document.body.innerText)"); check(not raw, t + 'no icon markup shown as text anywhere on the page')
                return got
            tile = {'sel': '.ctile[data-item^="90"], .ctile[data-pm^="90"]', 'id': 'data-item'}
            gear = {i for i in ITEMS}; wp = {i for i in ITEMS if ITEMS[i][0] != 4}; ar = gear - wp
            for mode in ('one', 'all'):
                await pg.goto(base + 'character.html'); await pg.evaluate("m => localStorage.setItem('charMode', m)", mode)
                ids = {i for i in gear if ITEMS[i][1] in (('eq', 'bag') if mode == 'one' else ('eq', 'bag', 'vault'))}
                got = await look('character.html', {'sel': '.ctile[data-item^="90"]', 'id': 'data-item'}, ids & NOTED, ids, tag=' (%s)' % ('one character' if mode == 'one' else 'all + vault'))
                check(all(got[i]['level'] <= 1 for i in ids & NOTED if ITEMS[i][2]), 'character, %s (%s): the note and the lock stand on one line' % (name, mode), [(i, got[i]['level']) for i in ids & NOTED])
                check(all('Note: ' + ITEMS[i][3] in got[i]['tip'] for i in ids & NOTED), 'character, %s (%s): the tile\'s own tooltip carries the note' % (name, mode))
                pm = {x['id']: x['n'] for x in await pg.evaluate(MEASURE, {'sel': '.ctile[data-pm^="90"]', 'id': 'data-pm'})}
                check(pm == {'9012': 1, '9013': 0}, 'character, %s (%s): the postmaster too' % (name, mode), pm)
                if mode == 'one':   # read on real pixels: enough of them in the exact green (the emoji has none), next to a dark edge, on every art
                    from PIL import Image
                    for i in ('9001', '9002', '9003', '9011'):
                        await pg.locator('.ctile[data-item="%s"]' % i).scroll_into_view_if_needed(); bx = await pg.locator('.ctile[data-item="%s"] .notemark svg' % i).bounding_box()
                        px = list(Image.open(io.BytesIO(await pg.screenshot(clip={'x': bx['x'], 'y': bx['y'], 'width': bx['width'], 'height': bx['height']}))).convert('RGB').getdata())
                        g = sum(max(abs(c[k] - GREEN[k]) for k in range(3)) < 24 for c in px) / len(px); dark = min(px, key=lum)
                        check(g > .15 and contrast(GREEN, dark) >= 3, 'character, %s: solid green with a dark edge on %s art' % (name, {'9001': 'green', '9002': 'white', '9003': 'white', '9011': 'dark'}[i]), (round(g, 2), dark, round(contrast(GREEN, dark), 1)))
                    # a touch screen has no tooltip: the note is in the item card, as text
                    await pg.locator('.ctile[data-item="9001"]').click(); await pg.wait_for_selector('#cPop .rp-note', timeout=15000)
                    check((await pg.inner_text('#cPop .rp-note')).strip() == NOTE and await pg.locator('#cPop .rp-note b').count() == 0, 'character, %s: the item card shows the note as plain text' % name, await pg.inner_text('#cPop .rp-note'))
            await look('vault.html', {'sel': '.vit[data-roll^="90"]', 'id': 'data-roll'}, NOTED, gear)
            for v, css in (('details', ''), ('compact', "document.getElementById('grid').classList.add('iv-compact')"), ('grid', "document.getElementById('grid').classList.add('iv-grid')")):
                await look('index.html#weapons', {'sel': '.card[data-open^="90"]', 'id': 'data-open'}, wp & NOTED, wp, css, ' ' + v)
                await look('armor.html', {'sel': '.card[data-open^="90"]', 'id': 'data-open'}, ar & NOTED, ar, css, ' ' + v)
            check(await pg.text_content('.card[data-open="9009"] [data-note]') == 'Note' and await pg.text_content('.card[data-open="9010"] [data-note]') == 'Note', 'armor, %s: the control that writes a note is a word, so it is never taken for the mark' % name)
            check(json.loads(await pg.evaluate("localStorage.getItem('notes')")) == json.loads(STORE['notes']), '%s: the saved notes are unchanged' % name)
            check(not perr, '%s: no page errors' % name, perr); await ctx.close()
        await b.close()
    srv.shutdown(); print('errors', errs)
asyncio.run(main())
