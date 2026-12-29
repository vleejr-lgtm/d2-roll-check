"""Task 05G: in-game loadout slots on the Loadouts page (loadouts.html + gameloadouts.js). Fixtures only: Bungie is
mocked by a mutable world (UpdateLoadoutIdentifiers, SnapshotLoadout, EquipLoadout, ClearLoadout, TransferItem change
it like Bungie would); no live request. Served from a real http origin (tests/localserver.py) for storage and Web Locks.
Covers: signed out, the slot strip (names, icons, colors, numbers, empty, partial, locked from the manifest count,
equipped and transfer status, same class characters), the per slot menu with disabled reasons while editing is off,
identifier editor (Bungie's choices only, live preview, cancel, metadata only change, exact body with string ids, read
back), stale review, account switch and short sign-in mid review, snapshot to an empty slot, overwrite needing its own
confirmation and a private backup, clear with backup, equip (vault item, read back), activity refusal, rate limit,
network failure (sent once, unconfirmed, protection held until a later read), Bungie error 38 (never resent, not a
throttle, Unconfirmed unless the read back shows the change), double click, cross-tab lock, Prepare equip
through Apply (transfers only), Save as build, Share / DIM export privacy, desktop and phone layout. Screenshots
tests/out/gamelo_*.png (docs/screenshots/05g/)."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only
import _paths

SUB, K, E, P, HELM, ARMS, CHEST, LEGS, CLS, VAULT = 3284755031, 1498876634, 2465295065, 953998645, 3448274439, 3551918588, 14239492, 20886954, 1585787867, 138197802
BUCKETS = [SUB, K, E, P, HELM, ARMS, CHEST, LEGS, CLS]
W1, W2, H1 = '2305843009300000001', '2305843009300000002', '2305843009300000003'
lite = {}
def d(h, n, t, it, tier, b, c=3): lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
d(1001, "Dawnblade", "Solar Subclass", 16, 5, SUB, 2); d(1002, "Arcstrider", "Arc Subclass", 16, 5, SUB, 1)
d(2001, "Fatebringer", "Hand Cannon", 3, 5, K); d(2002, "Riptide", "Fusion Rifle", 3, 5, E); d(2003, "Gjallarhorn", "Rocket Launcher", 3, 6, P); d(2004, "Spare Gun", "Scout Rifle", 3, 5, K); d(2005, "Vault Fusion", "Fusion Rifle", 3, 5, E)
d(3001, "Warlock Helm", "Helmet", 2, 5, HELM, 2); d(3002, "Warlock Gloves", "Gauntlets", 2, 5, ARMS, 2); d(3003, "Warlock Robes", "Chest Armor", 2, 5, CHEST, 2)
d(3004, "Warlock Boots", "Leg Armor", 2, 5, LEGS, 2); d(3005, "Warlock Bond", "Warlock Bond", 2, 5, CLS, 2); d(3101, "Hunter Helm", "Helmet", 2, 5, HELM, 1)
NAMES = {91: "Raid DPS", 94: "Crucible", 95: "Gambit", 96: "Dungeon"}
CONST = {"1": {"hash": 1, "loadoutCountPerCharacter": 6, "loadoutNameHashes": [91, 94, 95, 96], "loadoutIconHashes": [81, 82, 83], "loadoutColorHashes": [71, 72, 73]}}

def iid(n): return '69175290000000%05d' % n
W = {}
def reset():
    W.clear()
    W.update({'actions': [], 'fail': {}, 'reqs': [], 'acct': 'A', 'items': {}, 'slots': {}})
    def put(n, h, b, where, eq, plugs=None): W['items'][iid(n)] = {'id': iid(n), 'hash': h, 'b': b, 'where': where, 'eq': eq, 'plugs': plugs or [h * 10, h * 10 + 1]}
    for cid, base, sub in [(W1, 100, 1001), (W2, 200, 1001)]:
        hs = [sub, 2001, 2002, 2003, 3001, 3002, 3003, 3004, 3005]
        for i, b in enumerate(BUCKETS): put(base + i, hs[i], b, cid, True)
    put(300, 1002, SUB, H1, True); put(301, 3101, HELM, H1, True)
    put(150, 2004, K, W1, False); put(151, 2005, E, 'vault', False)
    eqs = lambda cid: [W['items'][x] for x in sorted(W['items']) if W['items'][x]['where'] == cid and W['items'][x]['eq']]
    def slot(items, ident): return {'nameHash': ident[0], 'iconHash': ident[1], 'colorHash': ident[2], 'items': [{'itemInstanceId': x['id'], 'plugItemHashes': list(x['plugs'])} if x else {'itemInstanceId': '0', 'plugItemHashes': []} for x in items]}
    empty = lambda: {'nameHash': 0, 'iconHash': 0, 'colorHash': 0, 'items': [{'itemInstanceId': '0', 'plugItemHashes': []} for _ in BUCKETS]}
    W['slot'], W['empty'], W['eqs'] = slot, empty, eqs
    s0 = slot(eqs(W1), (91, 81, 71))
    lst = eqs(W1); lst[1] = W['items'][iid(150)]; lst[2] = W['items'][iid(151)]
    s1 = slot(lst, (94, 82, 72)); s1['items'].append({'itemInstanceId': iid(999), 'plugItemHashes': []})
    W['slots'] = {W1: [s0, s1, empty(), empty()], W2: [slot(eqs(W2), (95, 83, 73)), empty()], H1: [slot(eqs(H1), (96, 81, 73))]}
reset()

def profile():
    inst, socks = {}, {}
    p = {"profile": {"data": {"userInfo": {"bungieGlobalDisplayName": "Fixture", "bungieGlobalDisplayNameCode": 7}}}, "responseMintedTimestamp": "2026-11-30T12:00:00Z",
         "characters": {"data": {
            W1: {"characterId": W1, "classType": 2, "light": 551, "dateLastPlayed": "2026-11-29T00:00:00Z", "emblemPath": "/em.png", "stats": {"11": 120}},
            W2: {"characterId": W2, "classType": 2, "light": 540, "dateLastPlayed": "2026-11-20T00:00:00Z", "stats": {"11": 90}},
            H1: {"characterId": H1, "classType": 1, "light": 530, "dateLastPlayed": "2026-11-10T00:00:00Z", "stats": {}}}},
         "profileInventory": {"data": {"items": []}}, "characterInventories": {"data": {c: {"items": []} for c in (W1, W2, H1)}},
         "characterEquipment": {"data": {c: {"items": []} for c in (W1, W2, H1)}}, "itemComponents": {"instances": {"data": inst}, "sockets": {"data": socks}},
         "characterLoadouts": {"data": {c: {"loadouts": json.loads(json.dumps(l))} for c, l in W['slots'].items()}}}
    for x in W['items'].values():
        r = {"itemHash": x['hash'], "itemInstanceId": x['id'], "bucketHash": VAULT if x['where'] == 'vault' else x['b'], "state": 0}
        inst[x['id']] = {"primaryStat": {"value": 550}, "gearTier": 4}
        socks[x['id']] = {"sockets": [{"plugHash": h, "isEnabled": True} for h in x['plugs']]}
        if x['where'] == 'vault': p['profileInventory']['data']['items'].append(r)
        else: p['characterEquipment' if x['eq'] else 'characterInventories']['data'][x['where']]['items'].append(r)
    if W.get('no206'): del p['characterLoadouts']
    return p
def item_resp(i):
    x = W['items'].get(i)
    if not x: return None
    r = {"item": {"data": {"itemHash": x['hash'], "itemInstanceId": i, "location": 2 if x['where'] == 'vault' else 1, "bucketHash": VAULT if x['where'] == 'vault' else x['b'], "transferStatus": 1 if x['eq'] else 0}},
         "sockets": {"data": {"sockets": [{"plugHash": h, "isEnabled": True} for h in x['plugs']]}}, "reusablePlugs": {"data": {"plugs": {}}}, "instance": {"data": {}}}
    if x['where'] != 'vault': r["characterId"] = x['where']
    return r
def act(path, b):
    name = path.rstrip('/').split('/')[-1]
    cid = str(b.get('characterId', ''))
    if name == 'TransferItem':
        x = W['items'][str(b['itemId'])]; x['where'] = 'vault' if b['transferToVault'] else cid; x['eq'] = False; return
    l = W['slots'][cid]; k = b['loadoutIndex']
    if name == 'UpdateLoadoutIdentifiers': l[k].update({'nameHash': b['nameHash'], 'iconHash': b['iconHash'], 'colorHash': b['colorHash']})
    elif name == 'SnapshotLoadout': l[k] = W['slot'](W['eqs'](cid), (b['nameHash'], b['iconHash'], b['colorHash']))
    elif name == 'ClearLoadout': l[k] = W['empty']()
    elif name == 'EquipLoadout':
        for e in l[k]['items']:
            x = W['items'].get(str(e['itemInstanceId']))
            if not x: continue
            for y in W['items'].values():
                if y['where'] == cid and y['eq'] and y['b'] == x['b']: y['eq'] = False
            x['where'] = cid; x['eq'] = True
# 05L: contrast of every menu label against the surface actually behind it (WCAG AA 4.5:1 for this size)
CONTRAST = r"""() => { const rgb = s => { const m = (s.match(/[\d.]+/g) || []).map(Number); return { c: m.slice(0, 3), a: m.length > 3 ? m[3] : 1 }; };
  const lum = c => { const f = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
  const bg = el => { for (; el; el = el.parentElement){ const b = rgb(getComputedStyle(el).backgroundColor); if (b.a > .9) return b.c; } return [10, 11, 13]; };
  return [...document.querySelectorAll('#loGameMenu .gm-i, #loGameMenu .gm-w')].map(el => { const a = lum(rgb(getComputedStyle(el).color).c), b = lum(bg(el)); return [el.textContent.slice(0, 24), Math.round((Math.max(a, b) + .05) / (Math.min(a, b) + .05) * 100) / 100]; }); }"""
ok = lambda r: {"ErrorCode": 1, "Response": r}
# fixture wording on purpose: it holds "try again", which the wording based retry for callers without once would match
UNKNOWN38 = 'An external service returned an unknown error. Please try again later.'
errors = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)

async def route(rt):
    u = rt.request.url
    if '127.0.0.1' in u: return await rt.continue_()
    W['reqs'].append(u)
    if '/Manifest/DestinyInventoryItemDefinition/' in u:
        h = u.rstrip('/').split('/')[-1]; x = lite.get(h)
        body = ok(dict(x, hash=int(h)) if x else {"hash": int(h), "displayProperties": {"name": "Plug " + h}, "plug": {"plugCategoryIdentifier": ""}})
    elif '/Manifest/DestinyInventoryBucketDefinition/' in u:
        h = int(u.rstrip('/').split('/')[-1]); body = ok({"hash": h, "itemCount": 600 if h == VAULT else 10})
    elif '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": "Weapons"}})
    elif '/Manifest/Destiny' in u: body = ok({})
    elif 'Destiny2/Manifest' in u:
        body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json", "DestinyLoadoutConstantsDefinition": "/c/loconst.json",
               "DestinyLoadoutNameDefinition": "/c/loname.json", "DestinyLoadoutIconDefinition": "/c/loicon.json", "DestinyLoadoutColorDefinition": "/c/locolor.json"}}})
    elif '/c/lite.json' in u: body = lite
    elif '/c/loconst.json' in u: body = CONST
    elif '/c/loname.json' in u: body = {str(h): {"hash": h, "name": n} for h, n in NAMES.items()}
    elif '/c/loicon.json' in u: body = {str(h): {"hash": h, "iconImagePath": "/lic%d.png" % h} for h in (81, 82, 83)}
    elif '/c/locolor.json' in u: body = {str(h): {"hash": h, "colorImagePath": "/lcol%d.png" % h} for h in (71, 72, 73)}
    elif 'GetMembershipsForCurrentUser' in u:
        a = W['acct']
        body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42" if a == 'A' else "77"}], "primaryMembershipId": "42" if a == 'A' else "77", "bungieNetUser": {"membershipId": "B1" if a == 'A' else "B2", "cachedBungieGlobalDisplayName": "Fixture", "cachedBungieGlobalDisplayNameCode": 7}})
    elif '/Item/' in u:
        r = item_resp(u.split('/Item/')[1].split('/')[0]); body = ok(r) if r else {"ErrorCode": 1623, "Message": "The item requested was not found"}
    elif '/Profile/' in u: body = ok(profile())
    elif '/Actions/' in u:
        b = json.loads(rt.request.post_data or '{}'); W['actions'].append([u.split('/Platform')[1], b]); n = len(W['actions'])
        f = W['fail'].get(n)
        if f == 'abort': return await rt.abort()
        if f == 'lag': W['pending'] = (u.split('/Platform')[1], b); return await rt.fulfill(body=json.dumps(ok(0)), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        if f == 'applied38': act(u.split('/Platform')[1], b); body = {"ErrorCode": 38, "ErrorStatus": "ExternalServiceUnknown", "Message": UNKNOWN38}
        elif f: body = {"ErrorCode": f[0], "ErrorStatus": "Fixture", "Message": f[1], "ThrottleSeconds": f[2] if len(f) > 2 else 0}
        else: act(u.split('/Platform')[1], b); body = ok(0)
    elif u.endswith('.png') or u.endswith('.jpg'): return await rt.fulfill(body=PNG, headers={'content-type': 'image/png'})
    else: return await local_only(rt)
    await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

import base64
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
# e2e_menu_geometry.py extracts everything above this exact line by splitting on its literal text -- keep
# the two in sync if this line ever changes (see that file's own comment on the matching line)
OUT = _paths.OUT + '/'
async def main():
    srv, BASE = localserver.start(os.environ.get('GAMELO_ROOT') or _paths.REPO)
    URL = BASE + 'loadouts.html'
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        await ctx.route('**/*', route)
        perr = []
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))
        dialogs = {'answer': True}
        async def on_dialog(dg): await (dg.accept() if dialogs['answer'] else dg.dismiss())
        pg.on('dialog', on_dialog)
        acts = lambda: [a[0].rstrip('/').split('/')[-1] for a in W['actions']]
        async def menu(i, a):
            await pg.click('#loGame [data-gmenu="%d"]' % i); await pg.wait_for_selector('#loGameMenu')
            await pg.eval_on_selector('#loGameMenu [data-gact="%s"]' % a, 'e => e.click()')
        async def review():
            await pg.click('#lgReview'); await pg.wait_for_selector('#lgOk', timeout=10000)
        async def go():
            await pg.check('#lgOk'); await pg.click('#lgGo'); await pg.wait_for_selector('#lgReport', timeout=20000); await pg.wait_for_timeout(300)
        async def fresh():
            await pg.evaluate("scan({force: true, silent: true})"); await pg.wait_for_function("!state.scanning", timeout=10000); await pg.wait_for_timeout(200)
        ON = "localStorage.setItem('gameChanges', JSON.stringify({v: 1, legacy: {perks: '0'}, owners: {'B1:42': {on: true, src: 'legacy', perks: false}}})); localStorage.setItem('gameLoadouts', JSON.stringify({v: 1, owners: {'B1:42': 1}}))"   # 05H hotfix: an account migrated with slot editing on and Apply loadouts off (its earlier switches are kept exactly; no other tab can widen them)

        # ---- signed out: nothing personal, no strip, no menu ----
        # 05H hotfix: Allow In-Game Changes is on by default; this test starts from an account that chose read only
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('applyPerks','0')"); await pg.goto(URL); await pg.wait_for_timeout(500)
        check(await pg.is_visible('#loGate') and await pg.locator('#loGame .gslot, #loGame [data-gmenu]').count() == 0, 'signed out: sign in prompt, no slots and no slot menu')

        # ---- signed in, editing off (default) ----
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL); await pg.wait_for_selector('#loGame .gslot', timeout=20000); await pg.wait_for_timeout(700)
        check(await pg.evaluate("GameLoadouts.enabled(localStorage, 'B1:42')") is False, 'read only chosen: editing is off for the account')
        tiles = await pg.eval_on_selector_all('#loGame .gslot', 'e=>e.map(x=>x.innerText.replace(/\\n/g," "))')
        check(len(tiles) == 4 and 'Raid DPS' in tiles[0] and 'Equipped' in tiles[0] and 'Crucible' in tiles[1] and '1 not found' in tiles[1] and 'Needs transfer' in tiles[1] and 'Empty slot' in tiles[2], 'strip: names, equipped, partial with a transfer, empty %s' % tiles)
        check(await pg.locator('#loGame .glock').count() == 2 and '4 slots unlocked of 6' in await pg.inner_text('#loGame'), 'locked slots from the manifest count (4 of 6), never assumed')
        nums = await pg.eval_on_selector_all('#loGame .gs-n', 'e=>e.map(x=>x.textContent)')
        check(nums == ['1', '2', '3', '4', '5', '6'], 'slot numbers as in game %s' % nums)
        icons = await pg.eval_on_selector_all('#loGame .gslot .gs-ic', 'e=>e.map(x=>[x.style.backgroundImage, (x.querySelector("img")||{}).src||""])')
        check('lcol71' in icons[0][0] and 'lic81' in icons[0][1] and 'lcol72' in icons[1][0], 'Bungie\'s icon and color per slot %s' % icons[:2])
        await menu(0, 'equip'); await pg.wait_for_timeout(150)
        mi = await pg.eval_on_selector_all('#loGameMenu .gm-i', 'e=>e.map(x=>[x.dataset.gact, x.getAttribute("aria-disabled")==="true", x.innerText.replace(/\\n/g," ")])')
        dis = {m[0]: m for m in mi}
        check([m[0] for m in mi] == ['details', 'equip', 'prepare', 'ident', 'build', 'share', 'snapshot', 'clear'], 'menu: details, equip, prepare, edit, save as build, share, save current gear, clear')
        check(dis['equip'][1] and 'off' in dis['equip'][2].lower() and dis['clear'][1] and dis['ident'][1] and dis['snapshot'][1], 'editing off: equip, edit, save and clear disabled, with the reason')
        check(not dis['build'][1] and not dis['share'][1] and not dis['details'][1], 'local actions stay available (details, save as build, share)')
        check(dis['prepare'][1] and 'Nothing to move' in dis['prepare'][2] and 'Overwrite' in dis['snapshot'][2], 'prepare: nothing to move on slot 1; occupied slot says Overwrite')
        check(await pg.locator('#loGameAct:not(.hidden)').count() == 0, 'a disabled action opens nothing')
        low = [x for x in await pg.evaluate(CONTRAST) if x[1] < 4.5]
        check(not low, 'every slot menu label and disabled reason is readable (4.5:1) %s' % low)
        await pg.hover('#loGameMenu .gm-i >> nth=0'); await pg.wait_for_timeout(100)
        check(not [x for x in await pg.evaluate(CONTRAST) if x[1] < 4.5], 'readable while hovered and focused too')
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(100)
        check(await pg.locator('#loGameMenu').count() == 0, 'Esc closes the menu')
        await pg.screenshot(path=OUT + 'gamelo_desktop_off.png', full_page=True)
        # same class characters: the second Warlock has its own slots
        await pg.click('#loTabs [data-loc="%s"]' % W2); await pg.wait_for_timeout(200)
        t2 = await pg.eval_on_selector_all('#loGame .gslot', 'e=>e.map(x=>x.innerText.replace(/\\n/g," "))')
        check(len(t2) == 2 and 'Gambit' in t2[0] and 'Equipped' in t2[0], 'second Warlock: its own 2 slots, its own equipped status %s' % t2)
        await pg.click('#loTabs [data-loc="%s"]' % H1); await pg.wait_for_timeout(200)
        check(await pg.locator('#loGame .gslot').count() == 1 and await pg.locator('#loGame .glock').count() == 5, 'Hunter: 1 unlocked, 5 locked')
        await pg.click('#loTabs [data-loc="%s"]' % W1); await pg.wait_for_timeout(200)
        # save as build and share from a slot: local only
        await menu(1, 'build'); await pg.wait_for_selector('#leName')
        check(await pg.input_value('#leName') == 'Crucible', 'Save as D2 Command Center build: the slot name carried into a new draft')
        await pg.click('#leSaveNew'); await pg.wait_for_timeout(500)
        bl = await pg.evaluate("state.builds.map(b => [b.name, b.items.filter(x => x.res === 'exact').length, b.items.filter(x => x.res === 'missing').length])")
        check(['Crucible', 8, 1] in bl, 'saved: exact copies kept, the dismantled one labelled missing %s' % bl)
        await menu(1, 'share'); await pg.wait_for_selector('#loExport:not(.hidden)'); await pg.wait_for_timeout(300)
        xt = await pg.evaluate("Array.from(document.querySelectorAll('#lxBox textarea, #lxBox pre, #lxBox code')).map(x => x.value || x.textContent).join(' ') + ' ' + document.querySelector('#lxBox').innerText")
        check('69175290000' not in xt and '2305843009' not in xt and 'B1:42' not in xt, 'Share / DIM export: no instance, character or account ids in the portable output')
        # the DIM link and the share link themselves (review: not only the visible text)
        dimh = await pg.evaluate("decodeURIComponent(document.querySelector('#lxDimOpen').getAttribute('href') || '')")
        await pg.click('#lxShareMake'); await pg.wait_for_selector('#lxShareUrl', timeout=10000)
        shr = await pg.evaluate("(async () => { const u = document.querySelector('#lxShareUrl').value; const d = await LoadoutIO.decodeShare(u.split('#share=')[1]); return JSON.stringify(d); })()")
        priv = await pg.evaluate("JSON.stringify(LoadoutIO.privacyFindings(LoadoutIO.exportBuild(state.exp.b, state.exp)))")
        check('loadout=' in dimh and not any(x in dimh for x in ('69175290000', '2305843009', 'B1:42')), 'DIM link from a slot: no instance, character or account ids')
        check(len(shr) > 50 and not any(x in shr for x in ('69175290000', '2305843009', 'B1:42', '"42"')), 'share link from a slot decodes without private ids')
        check(priv in ('[]', '{}', 'null') or ('69175290000' not in priv and 'instance' not in priv.lower()), 'privacyFindings on the portable export: nothing private %s' % priv[:120])
        await pg.evaluate("closeExport()")
        check(not [a for a in W['reqs'] if '/Actions/' in a], 'editing off: no action request at all')

        # ---- edit name, icon and color (metadata only) ----
        await pg.evaluate(ON); await pg.evaluate("render()")
        check('Every change is reviewed' in await pg.inner_text('#loGame h3'), 'editing on: the section says how changes work')
        await menu(0, 'ident'); await pg.wait_for_selector('#loGameAct:not(.hidden) #lgPreview')
        names = await pg.eval_on_selector_all('#lgBox [data-lgname]', 'e=>e.map(x=>[x.dataset.lgname, x.getAttribute("aria-pressed"), x.innerText])')
        check([n[0] for n in names] == ['91', '94', '95', '96'] and names[0][1] == 'true' and '(current)' in names[0][2], 'names: Bungie\'s choices only, current one selected %s' % names)
        check(await pg.locator('#lgBox [data-lgicon]').count() == 3 and await pg.locator('#lgBox [data-lgcolor]').count() == 3 and await pg.locator('#lgBox input[type=text]').count() == 0, 'icon grid and color swatches, no free text name')
        await pg.click('[data-lgname="95"]'); await pg.click('[data-lgcolor="73"]')
        check('Gambit' in await pg.inner_text('#lgPreview') and 'lcol73' in await pg.get_attribute('#lgPreview .gs-ic', 'style'), 'live preview follows the picks')
        await pg.click('#lgCancel'); await pg.wait_for_timeout(100)
        check(await pg.locator('#loGameAct.hidden').count() == 1 and not W['actions'], 'Cancel: closed, nothing sent')
        await menu(0, 'ident'); await pg.wait_for_selector('#lgPreview'); await pg.click('[data-lgname="95"]')
        await pg.screenshot(path=OUT + 'gamelo_ident_desktop.png')
        await review()
        check(await pg.is_disabled('#lgGo') and 'Update loadout' in await pg.inner_text('#lgGo'), 'review: Update loadout waits for the confirmation')
        rv = await pg.inner_text('#lgBox')
        check('Only the name, icon and color change' in rv and 'UpdateLoadoutIdentifiers' in rv, 'review explains the scope and the endpoint')
        await go()
        check(acts() == ['UpdateLoadoutIdentifiers'], 'one request %s' % acts())
        body = W['actions'][0][1]
        check(body == {"loadoutIndex": 0, "characterId": W1, "membershipType": 3, "colorHash": 71, "iconHash": 81, "nameHash": 95}, 'exact body: slot index, string character id, name changed, icon and color kept %s' % body)
        rep = await pg.inner_text('#lgReport')
        check('Verified' in rep and 'confirmed by the read back' in rep, 'report: verified by the read back')
        check(W['slots'][W1][0]['items'][0]['itemInstanceId'] == iid(100) and W['slots'][W1][1]['nameHash'] == 94, 'gear and other slots unchanged')
        await pg.click('#lgDone'); await pg.wait_for_function("!state.scanning"); await pg.wait_for_timeout(300)
        check('Gambit' in (await pg.eval_on_selector_all('#loGame .gslot', 'e=>e.map(x=>x.innerText)'))[0], 'strip shows the new name after the re-read')
        log = await pg.evaluate("localStorage.getItem('loApplyLog')")
        check('In-game slot 1' in log and '69175290000' not in log and '2305843009' not in log, 'sanitized log entry (no ids)')

        # ---- 05H hotfix: Save on a name / icon / color change: one click, no confirmation step, still read back ----
        W['actions'].clear()
        await menu(0, 'ident'); await pg.wait_for_selector('#lgPreview'); await pg.click('[data-lgname="94"]')
        check(await pg.locator('#lgSave').count() == 1 and 'Review first' in await pg.inner_text('#lgReview'), 'identity edit: Save is the main action, Review first stays available')
        await pg.click('#lgSave'); await pg.wait_for_selector('#lgReport', timeout=20000)
        check(acts() == ['UpdateLoadoutIdentifiers'] and W['actions'][0][1]['nameHash'] == 94 and 'Verified' in await pg.inner_text('#lgReport'), 'Save: one request, no confirmation tick, verified by the read back %s' % acts())
        await pg.click('#lgDone'); await pg.wait_for_function("!state.scanning"); await pg.wait_for_timeout(300)
        W['actions'].clear()

        # ---- stale review, account switch, short sign-in ----
        W['actions'].clear()
        await menu(0, 'ident'); await pg.wait_for_selector('#lgPreview'); await pg.click('[data-lgname="96"]'); await review()
        W['slots'][W1][0]['iconHash'] = 83   # changed in game after the review
        await pg.check('#lgOk'); await pg.click('#lgGo'); await pg.wait_for_function("state.gl && state.gl.phase === 'review' && /Something changed/.test(document.querySelector('#lgBox').innerText)", timeout=10000)
        check(not W['actions'] and not await pg.is_checked('#lgOk') and await pg.is_disabled('#lgGo'), 'stale review: nothing sent, the new state needs a new confirmation')
        await pg.evaluate("closeGl(true)")
        await menu(0, 'ident'); await pg.wait_for_selector('#lgPreview'); await pg.click('[data-lgname="96"]'); await review()
        await pg.check('#lgOk')
        await pg.evaluate("localStorage.setItem('acctOwner', 'B2:77')")
        await pg.evaluate("glGo()"); await pg.wait_for_timeout(400)   # past the button: the run itself refuses
        check(not W['actions'] and 'account changed' in await pg.inner_text('#lgBox'), 'account switched mid review: nothing sent')
        await pg.evaluate("localStorage.setItem('acctOwner', 'B1:42'); closeGl(true)")
        await menu(0, 'ident'); await pg.wait_for_selector('#lgPreview'); await pg.click('[data-lgname="96"]'); await review()
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+120e3,bnetId:'B1'}))")
        await pg.check('#lgOk'); await pg.click('#lgGo'); await pg.wait_for_timeout(400)
        check(not W['actions'] and 'under 5 minutes' in await pg.inner_text('#lgBox'), 'sign-in ending mid review: nothing sent')
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'})); closeGl(true)")
        # opt-in turned off in Settings while the review is open
        await menu(0, 'ident'); await pg.wait_for_selector('#lgPreview'); await pg.click('[data-lgname="96"]'); await review()
        await pg.evaluate("GameLoadouts.setEnabled(localStorage, 'B1:42', false)")
        await pg.click('#lgBack'); await pg.wait_for_timeout(100)
        check(await pg.locator('#lgOff').count() == 1, 'turned off elsewhere: the dialog says so')
        await review()
        check(await pg.is_disabled('#lgOk'), 'turned off: the confirmation cannot be ticked')
        await pg.evaluate(ON + "; closeGl(true)")

        # ---- double click and the cross-tab lock: one request ----
        await menu(0, 'ident'); await pg.wait_for_selector('#lgPreview'); await pg.click('[data-lgname="96"]'); await review()
        await pg.check('#lgOk')
        await pg.evaluate("Promise.all([glGo(), glGo()])"); await pg.wait_for_selector('#lgReport', timeout=20000)
        check(acts() == ['UpdateLoadoutIdentifiers'], 'double click: one request %s' % acts())
        await pg.click('#lgDone'); await pg.wait_for_function("!state.scanning"); W['actions'].clear()
        pg2 = await ctx.new_page(); await pg2.goto(URL); await pg2.wait_for_selector('#loGame .gslot', timeout=20000)
        await pg2.evaluate("new Promise(ok => { window.__hold = new Promise(r => window.__free = r); navigator.locks.request('d2rc-apply:B1:42', () => { ok(); return window.__hold; }); })")
        await menu(0, 'ident'); await pg.wait_for_selector('#lgPreview'); await pg.click('[data-lgname="91"]'); await review(); await go()
        check(not W['actions'] and 'Another tab' in await pg.inner_text('#lgReport'), 'another tab holds the account lock: nothing sent')
        await pg2.evaluate("window.__free()"); await pg2.close(); await pg.click('#lgDone')

        # ---- a browser without Web Locks: a slot change is refused before it is sent ----
        W['actions'].clear(); await menu(0, 'ident'); await pg.wait_for_selector('#lgPreview'); await pg.click('[data-lgname="91"]'); await review()
        await pg.evaluate("Object.defineProperty(navigator, 'locks', { get: () => undefined, configurable: true }); 0"); await go()
        check(not W['actions'] and 'cannot change items safely' in await pg.inner_text('#lgReport'), 'no Web Locks: nothing sent, and the report says why')
        await pg.evaluate("delete navigator.locks; 0"); await pg.click('#lgDone')

        # ---- 05L: Bungie accepts the edit but the profile still reads as before: Check again only reads ----
        W['actions'].clear(); W['fail'] = {1: 'lag'}
        await menu(0, 'ident'); await pg.wait_for_selector('#lgPreview'); await pg.click('[data-lgname="94"]'); await review(); await go()
        rep = ' '.join((await pg.inner_text('#lgBox')).split())
        check(acts() == ['UpdateLoadoutIdentifiers'] and 'Unconfirmed' in rep and 'reads as before' in rep.replace('shows the slot as before', 'reads as before'), 'accepted but not visible yet: Unconfirmed, sent once ' + rep[:200])
        check(await pg.locator('#lgCheck').count() == 1, 'a read only Check again is offered')
        if await pg.locator('#lgCheck').count():
            r0 = len([u for u in W['reqs'] if '/Profile/' in u])
            await pg.click('#lgCheck'); await pg.wait_for_function("!state.gl.checking", timeout=15000)
            check(acts() == ['UpdateLoadoutIdentifiers'] and len([u for u in W['reqs'] if '/Profile/' in u]) == r0 + 1 and 'Unconfirmed' in await pg.inner_text('#lgBox'), 'Check again: one read, nothing sent, still Unconfirmed')
            act(*W['pending'])   # Bungie's profile catches up
            await pg.click('#lgCheck'); await pg.wait_for_function("state.gl.rep.code === 'verified'", timeout=15000)
            check(acts() == ['UpdateLoadoutIdentifiers'] and 'Verified' in await pg.inner_text('#lgReport') and await pg.locator('#lgCheck').count() == 0, 'a later Check again confirms it from the read; nothing was ever resent')
        await pg.click('#lgDone'); await pg.wait_for_function("!state.scanning"); W['fail'] = {}

        # ---- save current gear to an empty slot ----
        W['actions'].clear()
        await menu(2, 'snapshot'); await pg.wait_for_selector('#lgPreview')
        check(await pg.locator('#lgOver').count() == 0 and await pg.locator('#lgBackup').count() == 0, 'empty slot: no overwrite or backup step')
        await pg.click('[data-lgname="96"]'); await pg.click('[data-lgicon="83"]'); await review(); await go()
        body = W['actions'][0][1]
        check(acts() == ['SnapshotLoadout'] and body['loadoutIndex'] == 2 and body['nameHash'] == 96 and body['iconHash'] == 83 and body['characterId'] == W1, 'SnapshotLoadout to slot 3 with the chosen identifiers %s' % body)
        check('Verified' in await pg.inner_text('#lgReport') and W['slots'][W1][2]['items'][1]['itemInstanceId'] == iid(101), 'verified: the slot holds the equipped gear')
        await pg.click('#lgDone'); await pg.wait_for_function("!state.scanning")

        # ---- overwrite an occupied slot: its own confirmation and a backup first ----
        W['actions'].clear()
        await menu(1, 'snapshot'); await pg.wait_for_selector('#lgOver')
        cmp = await pg.inner_text('#lgCmp')
        check('Saved in slot 2 now' in cmp and 'Equipped now' in cmp, 'overwrite: saved contents next to the current equipment')
        await review()
        check(await pg.is_disabled('#lgOk') and 'needs its own confirmation' in await pg.inner_text('#lgIssues'), 'without the overwrite tick: cannot be sent')
        await pg.click('#lgBack'); await pg.click('#lgBackup'); await pg.wait_for_function("document.querySelector('#lgBackupNote') && /Saved as/.test(document.querySelector('#lgBackupNote').textContent)", timeout=10000)
        bk = await pg.evaluate("state.builds.filter(b => /^Backup: Crucible/.test(b.name)).map(b => [b.tags, b.items.filter(x => x.res === 'exact').length])")
        check(len(bk) == 1 and bk[0][0] == ['In-game backup'], 'backup: a new private build of the slot %s' % bk)
        check(await pg.evaluate("Loadouts.has('%s')" % iid(150)), 'the backup protects the slot\'s exact copies')
        await pg.check('#lgOver'); await review()
        check('Overwrites what slot 2 holds' in await pg.inner_text('#lgNotes'), 'review names the overwrite')
        await go()
        check(acts() == ['SnapshotLoadout'] and 'Verified' in await pg.inner_text('#lgReport'), 'overwrite verified')
        await pg.click('#lgDone'); await pg.wait_for_function("!state.scanning")

        # ---- clear a slot ----
        W['actions'].clear()
        await menu(2, 'clear'); await pg.wait_for_selector('#lgBackup')
        await review()
        nt = await pg.inner_text('#lgNotes')
        check('cannot be undone in game' in nt and 'Nothing is dismantled' in nt, 'clear review: irreversible, nothing dismantled')
        check('cannot be undone' in await pg.inner_text('label.la-ok'), 'the confirmation names the slot and the limitation')
        n_items = len(W['items'])
        await go()
        check(acts() == ['ClearLoadout'] and W['actions'][0][1] == {"loadoutIndex": 2, "characterId": W1, "membershipType": 3} and 'Verified' in await pg.inner_text('#lgReport'), 'ClearLoadout sent once, verified %s' % W['actions'])
        check(len(W['items']) == n_items and not [a for a in acts() if a != 'ClearLoadout'], 'every item still owned, no other action')
        await pg.click('#lgDone'); await pg.wait_for_function("!state.scanning")

        # ---- a network failure on clear: sent once, unconfirmed, protection held ----
        W['actions'].clear(); W['fail'] = {1: 'abort'}
        await menu(1, 'clear'); await pg.wait_for_selector('#lgBackup'); await review(); await go()
        check(len(W['actions']) == 1, 'network failure: the write is not resent (one request) %s' % acts())
        rep = await pg.inner_text('#lgBox')
        check('Unconfirmed' in rep and 'nothing is resent' in rep.lower() and 'stays protected' in rep, 'unconfirmed, nothing resent, gear held protected: ' + ' '.join(rep.split())[:300])
        await pg.wait_for_function("!state.scanning"); await pg.wait_for_timeout(300)
        held = await pg.evaluate("[Loadouts.protectedSet().by['%s'] || null, (JSON.parse(localStorage.getItem('gameLoHold')||'{}').owners||{})['B1:42']]" % iid(101))
        check(held[1] and len(held[1]['holds']) == 1 and held[0] and any('not confirmed' in x for x in held[0]), 'held after the immediate re-read %s' % held)
        await fresh()
        check(not (json.loads(await pg.evaluate("localStorage.getItem('gameLoHold')") or '{}').get('owners') or {}).get('B1:42'), 'a later complete read of the slot settles the hold')
        check(await pg.evaluate("WeaponEval.inLoadout(state.loadouts, '%s')" % iid(101)) is True, 'the slot still holds the gear in game: protected by component 206')
        await pg.click('#lgDone'); W['fail'] = {}

        # ---- equip: a vault item; activity refusal; rate limit ----
        reset(); await fresh(); await pg.evaluate(ON)
        W['items'][iid(150)]['where'] = W1
        await menu(1, 'equip'); await pg.wait_for_selector('#lgReview'); await review()
        rows = await pg.inner_text('#lgItems')
        check('In the vault' in rows and 'Not in your inventory any more' in rows and 'On this character' in rows, 'equip review: per item location (vault, missing, on the character)')
        check('Prepare equip' in await pg.inner_text('#lgNotes') and 'orbit' in await pg.inner_text('#lgNotes'), 'equip review: transfers and activity limits explained')
        await pg.screenshot(path=OUT + 'gamelo_equip_review.png')
        W['fail'] = {1: (1671, 'DestinyCannotPerformActionAtThisLocation')}
        await go()
        rep = await pg.inner_text('#lgReport')
        check('Failed' in rep and 'orbit' in rep and acts() == ['EquipLoadout'], 'refused in an activity: failed, explained, once')
        await pg.click('#lgAgain'); await pg.wait_for_selector('#lgOk', timeout=10000)
        check(acts() == ['EquipLoadout'], 'Review again reads only, never resends')
        W['fail'] = {2: (36, 'Too many requests', 30)}
        await go()
        rep = await pg.inner_text('#lgReport')
        check('rate limiting' in rep and '30 s' in rep and acts() == ['EquipLoadout', 'EquipLoadout'], 'rate limited asking 30 s: not retried, reported %s' % acts())
        W['fail'] = {}
        await pg.click('#lgAgain'); await pg.wait_for_selector('#lgOk', timeout=10000); await go()
        check('Verified' in await pg.inner_text('#lgReport') and W['items'][iid(151)]['where'] == W1 and W['items'][iid(151)]['eq'], 'equip verified: the vault item equipped on this character')
        await pg.click('#lgDone'); await pg.wait_for_function("!state.scanning"); await pg.wait_for_timeout(200)
        check('Equipped' in (await pg.eval_on_selector_all('#loGame .gslot', 'e=>e.map(x=>x.innerText)'))[1], 'strip: slot 2 now equipped')

        # ---- Prepare equip: transfers only, through Apply loadouts ----
        reset(); await fresh(); await pg.evaluate(ON); W['actions'].clear()
        await pg.click('#loGame [data-gmenu="1"]'); await pg.wait_for_selector('#loGameMenu')
        check('Apply loadouts' in await pg.inner_text('#loGameMenu [data-gact="prepare"]'), 'prepare needs Apply loadouts (05E), says so')
        await pg.keyboard.press('Escape')
        await pg.evaluate("localStorage.setItem('applyLoadouts', JSON.stringify({v: 1, owners: {'B1:42': 1}})); render()")
        await menu(1, 'prepare'); await pg.wait_for_selector('#loApply:not(.hidden) #laPrep')
        check(await pg.eval_on_selector_all('#laChar option', 'e=>e.map(x=>x.value)') == [W1], 'prepare: only the slot\'s own character')
        await pg.click('#laReview'); await pg.wait_for_selector('#laOk', timeout=10000)
        steps = await pg.eval_on_selector_all('#laSteps .la-step', 'e=>e.map(x=>x.innerText.replace(/\\n/g," "))')
        sent = [s for s in steps if 'Will change' in s]
        check(len(sent) == 1 and 'Move' in sent[0] and 'Vault Fusion' in sent[0], 'plan: only the vault copy moves %s' % steps)
        check('no longer in your inventory' in await pg.inner_text('#laBox'), 'the dismantled copy is named, nothing used in its place')
        await pg.check('#laOk'); await pg.click('#laGo'); await pg.wait_for_selector('#laReport', timeout=20000)
        check(acts() == ['TransferItem'] and W['items'][iid(151)]['where'] == W1 and not W['items'][iid(151)]['eq'], 'one TransferItem, nothing equipped %s' % acts())
        check(await pg.locator('#laEquipGl').count() == 1, 'after preparing: Review Equip loadout offered')
        await pg.click('#laEquipGl'); await pg.wait_for_selector('#loGameAct:not(.hidden) #lgReview')
        check('Equip loadout' in await pg.inner_text('#lgTitle'), 'opens the reviewed Equip for that slot')
        await pg.evaluate("closeGl(true)")

        # ---- review fix: Prepare equip (05E path) never resends a transfer after a lost connection ----
        reset(); await fresh(); W['actions'].clear(); W['fail'] = {1: 'abort'}
        await menu(1, 'prepare'); await pg.wait_for_selector('#loApply:not(.hidden) #laPrep')
        await pg.click('#laReview'); await pg.wait_for_selector('#laOk', timeout=10000)
        await pg.check('#laOk'); await pg.click('#laGo'); await pg.wait_for_selector('#laReport', timeout=30000); await pg.wait_for_timeout(200)
        lr = await pg.inner_text('#laBox')
        check(acts() == ['TransferItem'] and 'Unconfirmed' in lr and 'nothing is resent' in lr.lower(), 'prepare: lost connection, sent once, unconfirmed %s' % acts())
        check(await pg.locator('#laEquipGl').count() == 0, 'unverified prepare: no Equip offered')
        await pg.click('#laRetry'); await pg.wait_for_selector('#laOk', timeout=10000)
        check(acts() == ['TransferItem'] and not await pg.is_checked('#laOk'), 'Review the rest: a fresh plan that needs a new confirmation, nothing resent')
        W['fail'] = {}; await pg.evaluate("closeApply(true)")
        # core.js bungieAction once: only explicit throttle codes are tried again; a lost answer is never resent
        BA = "(typeof writeHold === 'object' && writeHold.clear(), bungieAction('/Destiny2/Actions/Items/TransferItem/', {itemReferenceHash: 2005, stackSize: 1, transferToVault: false, itemId: '%s', characterId: '%s', membershipType: 3}, {timeout: 20000%s}).then(() => 'ok', e => [e.ambiguous === true, e.code || 0]))"
        reset(); W['fail'] = {1: 'abort'}
        r1 = await pg.evaluate(BA % (iid(151), W1, ', once: true'))
        check(len(W['actions']) == 1 and r1 == [True, 0], 'once: a lost connection is not resent, flagged ambiguous %s %s' % (r1, acts()))
        reset(); W['fail'] = {1: (36, 'Throttled', 0)}
        r2 = await pg.evaluate(BA % (iid(151), W1, ', once: true'))
        check(r2 == 'ok' and len(W['actions']) == 2 and W['items'][iid(151)]['where'] == W1, 'once: an explicit throttle code (36) is tried again')
        reset(); W['fail'] = {1: (1600, 'Something went wrong, please try again', 0)}
        r3 = await pg.evaluate(BA % (iid(151), W1, ', once: true'))
        check(len(W['actions']) == 1 and r3 == [False, 1600], 'once: "try again" in a message without a throttle code is not retried %s' % r3)
        reset(); W['fail'] = {1: 'abort'}
        r4 = await pg.evaluate(BA % (iid(151), W1, ''))
        check(len(W['actions']) == 1 and r4[0] is True, 'other callers: a lost connection is not resent either (%d requests)' % len(W['actions']))

        # ---- Bungie error 38 (ExternalServiceUnknown) is not a throttle: the write may have happened, never resent ----
        MSG = "(typeof writeHold === 'object' && writeHold.clear(), bungieAction('/Destiny2/Actions/Items/TransferItem/', {itemReferenceHash: 2005, stackSize: 1, transferToVault: false, itemId: '%s', characterId: '%s', membershipType: 3}, {timeout: 20000%s}).then(() => 'ok', e => [e.ambiguous === true, e.code || 0, e.message]))"
        send = lambda once=True: pg.evaluate(MSG % (iid(151), W1, ', once: true' if once else ''))
        always = lambda f: {i: f for i in range(1, 9)}
        reset(); W['fail'] = always((38, UNKNOWN38, 0))
        r = await send()
        check(len(W['actions']) == 1 and r[:2] == [True, 38], '38 once: sent once, flagged ambiguous (%d requests, %s)' % (len(W['actions']), r[:2]))
        reset(); W['fail'] = always((38, 'ExternalServiceUnknown', 0))
        r = await send(False)
        check(len(W['actions']) == 1 and r[:2] == [True, 38], '38 other callers: sent once, flagged ambiguous (%d requests, %s)' % (len(W['actions']), r[:2]))
        reset(); W['fail'] = always((38, UNKNOWN38, 0))
        r = await send(False)
        check(len(W['actions']) == 1 and r[:2] == [True, 38], '38 other callers, message saying try again: still sent once (%d requests)' % len(W['actions']))
        said = r[2].lower()
        check('not sent again' in said and not any(x in said for x in ('try again', 'thrott', 'too many', 'too quickly', 'timed out', 'no room')), '38: the player is told it is unknown and was not sent again: %s' % r[2])
        reset(); W['fail'] = always((38, UNKNOWN38, 2))
        r = await send()
        check(len(W['actions']) == 1, '38 with ThrottleSeconds: still not resent (%d requests)' % len(W['actions']))
        # the code decides, not the wording: text another handler matches must not reach that handler
        for words in ('Could not download the response. Please try again later.', 'The request timed out. Please try again later.'):
            for once in (False, True):
                reset(); W['fail'] = always((38, words, 0))
                r = await send(once)
                who = '38 "%s"%s' % (words.split('.')[0], ', once' if once else ', other callers')
                check(len(W['actions']) == 1, '%s: exactly one write request (%d)' % (who, len(W['actions'])))
                check(r[:2] == [True, 38] and 'not sent again' in r[2], '%s: unknown outcome, worded as error 38 %s' % (who, r))
        # genuine throttle codes (Bungie did not run the action) are still tried again
        for code in (31, 36, 37, 51, 54, 56, 57, 1672):   # 35 (minutes) needs a stated wait: tests/e2e_write_retry.py
            reset(); W['fail'] = {1: (code, 'Throttled', 0)}
            r = await send()
            check(r == 'ok' and len(W['actions']) == 2, 'throttle code %d: tried again, then done (%d requests)' % (code, len(W['actions'])))
        reset(); W['fail'] = always((36, 'Throttled', 0))
        r = await send()
        check(len(W['actions']) == 4 and r[:2] == [False, 36], 'a lasting throttle stops after 3 retries (%d requests)' % len(W['actions']))
        reset(); W['fail'] = {1: (36, 'Throttled', 30)}
        r = await send()
        check(len(W['actions']) == 1 and r[:2] == [False, 36], 'a throttle asking more than 10 s is not retried')
        reset(); W['fail'] = {1: (36, 'Too many requests, try again', 0)}
        r = await send(False)
        check(r == 'ok' and len(W['actions']) == 2, 'other callers: a throttle is still tried again')
        # operations telemetry: 38 is an error, 36 is a throttle
        TEL = "(() => { opsFlush(); const d = Object.values(JSON.parse(localStorage.getItem('opsTelemetry')).days)[0]['action:TransferItem']; return [d.n, d.err, d.thr, d.rt]; })()"
        reset(); W['fail'] = always((38, UNKNOWN38, 0)); await pg.evaluate("opsClear()")
        await send(); t = await pg.evaluate(TEL)
        check(t == [1, 1, 0, 0], 'telemetry: 38 counted as one error, no throttle, no retry [n, err, thr, rt] %s' % t)
        reset(); W['fail'] = always((38, 'Too many requests', 5)); await pg.evaluate("opsClear()")
        await send(); t = await pg.evaluate(TEL)
        check(t[1:3] == [1, 0], 'telemetry: 38 is not a throttle whatever its text or ThrottleSeconds say %s' % t)
        reset(); W['fail'] = {1: (36, 'Throttled', 0)}; await pg.evaluate("opsClear()")
        await send(); t = await pg.evaluate(TEL)
        check(t == [2, 0, 1, 1], 'telemetry: 36 stays a throttle with its retry %s' % t)
        # reviewed slot change answered 38: only the read back decides
        reset(); await fresh(); await pg.evaluate(ON); W['actions'].clear(); W['fail'] = always((38, UNKNOWN38, 0))
        await menu(0, 'ident'); await pg.wait_for_selector('#lgPreview'); await pg.click('[data-lgname="96"]'); await review(); await go()
        rep = await pg.inner_text('#lgBox')
        check(acts() == ['UpdateLoadoutIdentifiers'] and 'Unconfirmed' in rep, '38 and the read back shows no change: Unconfirmed, sent once %s' % acts())
        await pg.click('#lgDone'); await pg.wait_for_function("!state.scanning")
        reset(); await fresh(); await pg.evaluate(ON); W['actions'].clear(); W['fail'] = {1: 'applied38'}
        await menu(0, 'ident'); await pg.wait_for_selector('#lgPreview'); await pg.click('[data-lgname="96"]'); await review(); await go()
        rep = await pg.inner_text('#lgBox')
        check(acts() == ['UpdateLoadoutIdentifiers'] and 'Verified' in rep, '38 and the read back shows the change: Verified from the read, sent once %s' % acts())
        await pg.click('#lgDone'); await pg.wait_for_function("!state.scanning")
        # the same for a transfer inside a reviewed Apply run (Prepare equip)
        reset(); await fresh(); await pg.evaluate(ON); W['actions'].clear(); W['fail'] = always((38, UNKNOWN38, 0))
        await pg.evaluate("localStorage.setItem('applyLoadouts', JSON.stringify({v: 1, owners: {'B1:42': 1}})); render()")
        await menu(1, 'prepare'); await pg.wait_for_selector('#loApply:not(.hidden) #laPrep')
        await pg.click('#laReview'); await pg.wait_for_selector('#laOk', timeout=10000)
        await pg.check('#laOk'); await pg.click('#laGo'); await pg.wait_for_selector('#laReport', timeout=30000); await pg.wait_for_timeout(200)
        lr = await pg.inner_text('#laBox')
        check(acts() == ['TransferItem'] and 'Unconfirmed' in lr and await pg.locator('#laEquipGl').count() == 0, 'prepare answered 38: transfer sent once, Unconfirmed, no Equip offered %s' % acts())
        W['fail'] = {}; await pg.evaluate("closeApply(true); opsClear()")
        reset(); await fresh(); W['actions'].clear()

        # ---- the 05F follow-up: a same class character switch makes optimizer results out of date ----
        chk = await pg.evaluate("""(() => { const O = OptView.opt(); O.result = { status: 'optimal', sets: [] }; O.resultGen = 99; O.resultChar = '%s'; O.items = O.items || []; O.itemsAt = O.itemsAt || 1; O.resultAt = O.itemsAt; O.resultSig = OptView.sig(OptView.settings());
          const set = { gen: 99, status: 'ready', items: [], stats: {} };
          const a = OptView.resultCheck(set).why || 'ok'; const m0 = OptView.checkOf(set).why || 'ok'; state.sel = '%s'; OptView.charChanged(); const b = OptView.resultCheck(set), m1 = OptView.checkOf(set); state.sel = '%s'; O.result = null; O.resultGen = 0; return [a, b.stale, b.why, m0, !!m1.stale]; })()""" % (W1, W2, W1))
        check(chk[0] != '' and 'Another character' not in chk[0] and chk[1] is True and 'Another character' in chk[2] and 'Another character' not in chk[3] and chk[4] is True, 'optimizer: a result for one Warlock is out of date on the other, also through the cached check the result rows use %s' % chk)

        # ---- phone ----
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
        sw = await pg.evaluate("document.scrollingElement.scrollWidth - innerWidth")
        check(sw <= 0, 'phone: no sideways scroll (%s)' % sw)
        await pg.click('#loGame [data-gmenu="0"]'); await pg.wait_for_selector('#loGameMenu')
        bx = await pg.evaluate("(r => [r.left, r.right, r.bottom, innerWidth, innerHeight])(document.querySelector('#loGameMenu').getBoundingClientRect())")
        check(bx[0] >= 0 and bx[1] <= bx[3] and bx[2] <= bx[4], 'phone: the menu is a sheet inside the screen %s' % bx)
        await pg.screenshot(path=OUT + 'gamelo_mobile_menu.png')
        # 05L (L61): dismissal and focus, and every returned slot (empty ones too) gets a menu that fits the screen
        await pg.keyboard.press('Escape')
        check(await pg.locator('#loGameMenu').count() == 0 and await pg.evaluate("document.activeElement.dataset.gmenu") == '0', 'Escape closes the menu and returns focus to its slot')
        await pg.focus('#loGame [data-gmenu="0"]'); await pg.keyboard.press('Enter'); await pg.wait_for_selector('#loGameMenu')
        check(await pg.evaluate("!!document.activeElement.closest('#loGameMenu')"), 'keyboard opens the menu with focus inside it')
        await pg.evaluate("document.querySelector('#loGame').parentElement.click()")
        check(await pg.locator('#loGameMenu').count() == 0, 'a click outside closes it')
        every = await pg.eval_on_selector_all('#loGame [data-gmenu]', 'e => e.map(x => x.dataset.gmenu)')
        fit = []
        for i in every:
            await pg.click('#loGame [data-gmenu="%s"]' % i); await pg.wait_for_selector('#loGameMenu')
            fit.append(await pg.evaluate("i => { const r = document.querySelector('#loGameMenu').getBoundingClientRect(); return document.querySelector('#loGameMenu').getAttribute('aria-label') === 'Slot ' + (+i + 1) && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; }", i))
            await pg.keyboard.press('Escape')
        check(len(every) >= 3 and all(fit), 'phone: each of the %d slots opens its own menu inside the screen %s' % (len(every), fit))
        await pg.click('#loGame [data-gmenu="0"]'); await pg.wait_for_selector('#loGameMenu')
        # 05L (L60): with editing on, each state on its own, the destructive item included
        low = lambda: pg.evaluate(CONTRAST)
        await pg.set_viewport_size({'width': 1440, 'height': 1000}); await pg.keyboard.press('Escape')
        await pg.click('#loGame [data-gmenu="0"]'); await pg.wait_for_selector('#loGameMenu')
        d = await pg.eval_on_selector_all('#loGameMenu .gm-i', 'e=>e.map(x=>[x.dataset.gact, x.classList.contains("danger"), x.getAttribute("aria-disabled")==="true"])')
        dz = [x[0] for x in d if x[1]]
        check(dz == ['clear'] and not [x for x in d if x[0] == 'clear'][0][2], 'editing on: Clear is the one destructive item and is enabled %s' % d)
        check(not [x for x in await low() if x[1] < 4.5], 'default state readable, destructive included %s' % await low())
        colors = await pg.evaluate("[...document.querySelectorAll('#loGameMenu .gm-i:not([aria-disabled=\"true\"])')].map(x => [x.dataset.gact, getComputedStyle(x).color])")
        check(len({c for a, c in colors if a == 'clear'} & {c for a, c in colors if a != 'clear'}) == 0, 'the destructive item looks different %s' % colors)
        for a in ('equip', 'clear'):
            await pg.hover('#loGameMenu [data-gact="%s"]' % a); await pg.wait_for_timeout(100)
            check(not [x for x in await low() if x[1] < 4.5], 'hovered %s readable %s' % (a, await low()))
            await pg.mouse.move(2, 2); await pg.focus('#loGameMenu [data-gact="%s"]' % a)
            await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('ArrowUp'); await pg.wait_for_timeout(100)
            check(await pg.evaluate("document.activeElement.dataset.gact") == a and not [x for x in await low() if x[1] < 4.5], 'keyboard focused %s readable %s' % (a, await low()))
        off = [x[0] for x in d if x[2]]
        if off:
            await pg.hover('#loGameMenu [data-gact="%s"]' % off[0]); await pg.wait_for_timeout(100)
            check(not [x for x in await low() if x[1] < 4.5], 'hovered disabled %s readable %s' % (off[0], await low()))
        await pg.keyboard.press('Escape'); await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
        await pg.click('#loGame [data-gmenu="0"]'); await pg.wait_for_selector('#loGameMenu')
        await pg.click('#loGameMenu [data-gact="ident"]'); await pg.wait_for_selector('#lgPreview')
        sw = await pg.evaluate("Math.max(document.scrollingElement.scrollWidth, document.querySelector('#loGameAct').scrollWidth) - innerWidth")
        check(sw <= 0, 'phone: the editor fits (%s)' % sw)
        await pg.screenshot(path=OUT + 'gamelo_mobile_ident.png'); await pg.evaluate("closeGl(true)")
        await pg.screenshot(path=OUT + 'gamelo_mobile.png', full_page=True)
        await pg.set_viewport_size({'width': 1440, 'height': 1000}); await pg.wait_for_timeout(200)
        await pg.screenshot(path=OUT + 'gamelo_desktop_on.png', full_page=True)

        # ---- no 206 on a read: unknown, nothing editable ----
        W['no206'] = True; await fresh()
        check('did not share your in-game loadouts' in await pg.inner_text('#loGame') and await pg.locator('#loGame [data-gmenu]').count() == 0, 'no 206: unknown, no slot menu')
        W['no206'] = False

        # ---- sign out: dialog and menu gone, nothing kept on screen ----
        await pg.evaluate("signOut(); updateAuthUi(); render()"); await pg.wait_for_timeout(200)
        check(await pg.locator('#loGame .gslot').count() == 0 and await pg.locator('#loGameAct.hidden').count() == 1, 'signed out: no slots, no dialog')
        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
