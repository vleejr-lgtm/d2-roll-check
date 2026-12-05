"""Task 05B: portable builds, DIM interoperability and sharing on the Loadouts page (loadouts.html + loadoutio.js).
Fixtures only: Bungie and DIM's public share endpoint are mocked; the page is served from a real http origin
(tests/localserver.py) so IndexedDB, sessionStorage and downloads behave like the hosted site.
Covers: public share viewer signed out (no account request, manifest names, escaped text, privacy warning, pending
save across sign-in), Import dialog (DIM link with your own ids verified against your read, mapping statuses, picking a
copy by hand, inert clear flags, dim.gg read with no credentials, 404 and network failure with the manual path,
malformed and future versions refused), duplicates (skip by default, replace only after confirmation), file import of
a backup (same account restore, nothing overwritten), Export (portable JSON without ids, DIM link, share link,
Discord text, download), private backup download, protection mirror for mapped builds only, account reset closing the
dialogs, no item action at all, desktop and phone screenshots."""
import json, asyncio, os, sys, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import host_of, on_host, is_local
from playwright.async_api import async_playwright

FX = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'interop')
SUB, K, E, P, HELM, ARMS, CHEST, LEGS, CLS = 3284755031, 1498876634, 2465295065, 953998645, 3448274439, 3551918588, 14239492, 20886954, 1585787867
lite = {}
def d(h, n, t, it, tier, b, c=3): lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
d(1001, "Dawnblade", "Solar Subclass", 16, 5, SUB, 2)
d(2001, "Fatebringer", "Hand Cannon", 3, 5, K); d(2002, "Riptide", "Fusion Rifle", 3, 5, E); d(2003, "Gjallarhorn", "Rocket Launcher", 3, 6, P); d(2004, "Spare Gun", "Scout Rifle", 3, 5, K)
d(3001, "Warlock Helm", "Helmet", 2, 5, HELM, 2); d(3006, "Sunbracers", "Gauntlets", 2, 6, ARMS, 2); d(3003, "Warlock Robes", "Chest Armor", 2, 5, CHEST, 2)
d(3004, "Warlock Boots", "Leg Armor", 2, 5, LEGS, 2); d(3005, "Warlock Bond", "Warlock Bond", 2, 5, CLS, 2); d(3007, "Ophidian Aspect", "Gauntlets", 2, 6, ARMS, 2)
d(5001, "Well of Radiance", "Super", 19, 5, 0); d(5002, "Heat Rises", "Aspect", 19, 5, 0); d(5003, "Ember of Torches", "Fragment", 19, 5, 0); d(6001, "Weapons Mod", "Armor Mod", 19, 5, 0); d(8001, "Outlaw", "Trait", 19, 5, 0)
PLUG = {5001: ("Well of Radiance", "warlock.solar.supers"), 5002: ("Heat Rises", "warlock.solar.aspects"), 5003: ("Ember of Torches", "shared.solar.fragments"),
        6001: ("Weapons Mod", "enhancements.v2_head"), 6002: ("Shader", "shader"), 8001: ("Outlaw", "frames"), 8002: ("Rampage", "frames")}
inst = {}; sockets = {}
def it(h, iid, b, pw=550, tier=4, st=0, plugs=None):
    inst[iid] = {"primaryStat": {"value": pw}, "gearTier": tier}
    if plugs: sockets[iid] = {"sockets": [{"plugHash": x, "isEnabled": True} for x in plugs]}
    return {"itemHash": h, "itemInstanceId": iid, "bucketHash": b, "state": st}
STATE = {'reqs': [], 'dim': 'ok', 'dimHeaders': []}
def profile():
    w_eq = [it(1001, "SUB1", SUB, plugs=[5001, 5002, 5003]), it(2001, "K1", K, plugs=[8001, 8002]), it(2002, "E1", E), it(2003, "P1", P, tier=5),
            it(3001, "WH", HELM, plugs=[6001, 6002], st=1), it(3006, "WA", ARMS), it(3003, "WC", CHEST), it(3004, "WL", LEGS), it(3005, "WB", CLS)]
    return {"profile": {"data": {"userInfo": {"bungieGlobalDisplayName": "Fixture", "bungieGlobalDisplayNameCode": 7}}},
            "profileInventory": {"data": {"items": [it(3001, "WH2", HELM, tier=3), it(3007, "WA2", ARMS)]}},
            "characters": {"data": {"w1": {"characterId": "w1", "classType": 2, "light": 551, "dateLastPlayed": "2026-11-28T00:00:00Z", "emblemPath": "/em.png", "stats": {"11": 120}}}},
            "characterEquipment": {"data": {"w1": {"items": w_eq}}}, "characterInventories": {"data": {"w1": {"items": [it(2004, "K2", K)]}}},
            "characterLoadouts": {"data": {"w1": {"loadouts": []}}},
            "itemComponents": {"instances": {"data": inst}, "sockets": {"data": sockets}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
errors = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)
# a DIM loadout link: your own copy K1 by id (verified against the read), a helmet and Ophidian by hash, an item you
# don't own, a clear flag, two copies of a mod, a stat goal. A second item names another player's instance id.
DIMLO = {"id": "dimabc", "name": "DIM Raid <img src=x onerror=window.__xss=1>", "classType": 2, "notes": "From DIM", "clearSpace": False,
         "equipped": [{"id": "K1", "hash": 2001, "socketOverrides": {"0": 8001}}, {"hash": 3001}, {"hash": 3007}, {"hash": 2002, "id": "6917529000000099999"}, {"hash": 99999}],
         "unequipped": [], "parameters": {"mods": [6001, 6001], "statConstraints": [{"statHash": 2996146975, "minStat": 100, "maxStat": 200}], "clearArmor": True, "query": "is:raid"}}
DIMURL = 'https://app.destinyitemmanager.com/loadouts?loadout=' + urllib.parse.quote(json.dumps(DIMLO))

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    share_fx = open(os.path.join(FX, 'dim_share_response.json'), encoding='utf-8').read()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        async def route(rt):
            u = rt.request.url
            if '127.0.0.1' in u: return await rt.continue_()
            STATE['reqs'].append(u)
            if 'api.destinyitemmanager.com' in u:
                STATE['dimHeaders'].append({k.lower(): v for k, v in rt.request.headers.items()})
                if STATE['dim'] == 'down': return await rt.abort()
                if STATE['dim'] == '404': return await rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"})
                return await rt.fulfill(body=share_fx, headers={"access-control-allow-origin": "*", "content-type": "application/json; charset=utf-8"})
            if '/Manifest/DestinyInventoryItemDefinition/' in u:
                h = int(u.rstrip('/').split('/')[-1]); n, c = PLUG.get(h, ('Plug %d' % h, ''))
                body = ok({"displayProperties": {"name": n, "icon": "/p.png"}, "plug": {"plugCategoryIdentifier": c}})
            elif '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": "Weapons"}})
            elif '/Manifest/Destiny' in u: body = ok({})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
            elif '/c/lite.json' in u: body = lite
            elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42", "bungieNetUser": {"membershipId": "B1", "cachedBungieGlobalDisplayName": "Fixture", "cachedBungieGlobalDisplayNameCode": 7}})
            elif '/Profile/' in u and '/Item/' not in u: body = ok(profile())
            elif '/Actions/' in u: body = ok(0)
            elif u.endswith('.png') or u.endswith('.jpg'): return await rt.fulfill(body=b'')
            elif 'bungie.net' in u or 'githubusercontent' in u: return await rt.abort()
            else: return await rt.abort()
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

        # ---------------- public share viewer, signed out ----------------
        pub = await b.new_context(viewport={'width': 1440, 'height': 1000}, accept_downloads=True)
        await pub.route('**/*', route)
        pp = await pub.new_page(); perr = []; pp.on('pageerror', lambda e: perr.append(str(e)))
        await pp.goto(URL); await pp.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k')")
        code = await pp.evaluate("""(async () => { const lo = Loadouts.normalize({ name: 'Shared <script>x</script> Well', cls: 2, notes: 'secret note', tags: ['Raid'], account: {membershipType: 3, membershipId: '4611686018400000042'},
            items: [{slot:'kinetic', hash:2001, id:'6917529000000000001', sockets:[8001]}, {slot:'arms', hash:3006, id:'6917529000000000002'}], subclass: {hash:1001, id:'6917529000000000003', plugs:[{socket:2, hash:5001},{socket:5, hash:5002}]},
            mods: [6001, 6001], stats: {targets: {Weapons: {min: 100, priority: 1}}} });
            return (await LoadoutIO.encodeShare(LoadoutIO.sharePayload(lo, { alias: 'Clanmate' }))).code; })()""")
        check(code.startswith('1.') and '6917529' not in code, 'share code made in the page (compressed)')
        STATE['reqs'].clear()
        await pp.goto(URL + '#share=' + code); await pp.wait_for_selector('#lsName', timeout=20000); await pp.wait_for_timeout(800)
        txt = await pp.inner_text('#loShareView')
        check('Shared <script>x</script> Well' in await pp.inner_text('#lsName') and await pp.locator('#loShareView script').count() == 0, 'viewer: name drawn as text, no markup')
        check('Shared by Clanmate' in txt and 'anyone with the link can read it' in txt, 'viewer: alias and the public link warning')
        check('Weapons ≥ 100' in txt and '2× Weapons Mod' in txt.replace('\n', ' ') and 'Well of Radiance' in txt, 'viewer: stat goal, mods and subclass plugs with manifest names')
        check('secret note' not in txt and 'Raid' not in txt.split('Shared by')[0], 'viewer: notes and tags were not in the link (not opted in)')
        tiles = await pp.eval_on_selector_all('#loShareView .lt[title]', 'e=>e.map(x=>x.title)')
        check(any('Fatebringer' in t for t in tiles) and any('Sunbracers' in t for t in tiles), 'viewer: manifest backed tiles %s' % tiles[:3])
        check(not any('/Profile/' in u or 'GetMemberships' in u or 'api.destinyitemmanager' in u for u in STATE['reqs']), 'viewer: no account or DIM request signed out %s' % [u for u in STATE['reqs'] if 'Manifest' not in u][:3])
        check(await pp.inner_text('#lsSave') == 'Sign in to save a copy', 'viewer: save needs sign in')
        await pp.screenshot(path='/home/claude/tests/interop_share_view.png', full_page=True)
        async with pp.expect_download() as dl: await pp.click('#lsJson')
        f = await (await dl.value).path(); js = json.load(open(f, encoding='utf-8'))
        check(js['format'] == 'd2rc.build' and '6917529' not in json.dumps(js) and 'membership' not in json.dumps(js), 'viewer: JSON fallback download, no ids')
        await pp.click('#lsSave'); await pp.wait_for_timeout(200)
        check(await pp.evaluate("sessionStorage.getItem('loPendingShare')") == code, 'save while signed out keeps the build for after sign in')
        await pp.goto(URL + '#share=1.@@@'); await pp.wait_for_timeout(500)
        check('damaged' in await pp.inner_text('#loShareView'), 'damaged link: plain message, no crash')
        await pp.set_viewport_size({'width': 390, 'height': 844}); await pp.goto(URL + '#share=' + code); await pp.wait_for_selector('#lsName', timeout=20000); await pp.wait_for_timeout(400)
        await pp.screenshot(path='/home/claude/tests/interop_share_mobile.png', full_page=True)
        sw = await pp.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        check(sw, 'viewer: no sideways scroll on a phone')
        check(not perr, 'viewer: no page errors %s' % perr[:2])
        await pub.close()

        # ---------------- signed in ----------------
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000}, accept_downloads=True)
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
        dialogs = {'answer': True, 'seen': []}
        async def on_dialog(dg):
            dialogs['seen'].append(dg.message); await (dg.accept() if dialogs['answer'] else dg.dismiss())
        pg.on('dialog', on_dialog)
        MIRROR = "JSON.parse(localStorage.getItem('loIds:B1:42') || 'null')"
        async def builds(): return await pg.evaluate("(state.builds || []).map(b => [b.name, b.form, b.rev])")
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        # the share opened signed out comes back after sign in
        await pg.evaluate("sessionStorage.setItem('loPendingShare', %s)" % json.dumps(code))
        await pg.goto(URL); await pg.wait_for_selector('#loEquipped .lt', timeout=20000); await pg.wait_for_selector('#liEntries .li-ent', timeout=10000)
        ent = await pg.inner_text('#liEntries')
        check('Shared <script>x</script> Well' in await pg.input_value('[data-liname]') and 'D2 Command Center share link' in ent, 'after sign in: the pending share opens in the import preview')
        check(await pg.evaluate("sessionStorage.getItem('loPendingShare')") is None, 'pending share used once')
        await pg.click('#liSave'); await pg.wait_for_timeout(600)
        bl = await builds()
        check(bl == [['Shared <script>x</script> Well', 'template', 1]], 'share saved as a template %s' % bl)
        check(await pg.evaluate(MIRROR) is None or not (await pg.evaluate(MIRROR))['ids'], 'a template protects nothing (mirror empty)')
        imp = await pg.inner_text('#loImported')
        check('Template · protects nothing' in imp and 'You own 2 of 2' in imp, 'Imported templates: listed apart, ownership compared %s' % imp[:200].replace('\n', ' '))
        check('Shared <script>' not in await pg.inner_text('#loMine'), 'My builds lists owned builds only')

        # ---- DIM link with your own id: verified, mapped, picked by hand ----
        await pg.click('#loImportBtn'); await pg.wait_for_selector('#liText')
        await pg.fill('#liText', DIMURL); await pg.click('#liRead'); await pg.wait_for_selector('#liEntries .li-ent', timeout=10000); await pg.wait_for_timeout(300)
        ent = await pg.inner_text('#liEntries')
        check('DIM loadout link' in ent and await pg.input_value('[data-liname]') == 'DIM Raid <img src=x onerror=window.__xss=1>', 'DIM link read, name as plain text')
        check(await pg.evaluate("window.__xss") is None and await pg.locator('#liEntries img[src="x"]').count() == 0, 'no markup from the import ran')
        check('kept inert' in ent and 'clearArmor' in ent, 'clear flag shown as inert')
        check('query' in ent and 'Kept, not used here' in ent, 'unmapped DIM settings listed as kept')
        rows = await pg.eval_on_selector_all('#liEntries .li-r:not(.hd)', 'e=>e.map(x=>x.innerText.replace(/\\n/g," "))')
        check(any('Fatebringer' in r and 'Exact copy (yours)' in r for r in rows), 'own id in the read with the same hash: exact %s' % rows)
        check(any('Warlock Helm' in r and 'You own it, perks match' in r for r in rows) and any('Ophidian' in r and 'You own it' in r for r in rows), 'helmet and Ophidian: owned, not chosen for you')
        check(any('Riptide' in r and 'You own it, perks match' in r and 'not in your current read' in r for r in rows), 'an id that is not in your read never maps: matched by definition, noted')
        # 05J: a definition that cannot be named shows a neutral word, never the hash (the row still says it is missing and a farm target)
        check(any('Unknown item' in r and 'Missing: farm target' in r and '99999' not in r for r in rows), 'an item you do not have: farm target, unnamed, no hash shown')
        await pg.select_option('[data-limode]', 'mapped'); await pg.wait_for_timeout(150)
        sel = await pg.eval_on_selector_all('[data-lichoose]', 'e=>e.map(x=>[x.dataset.lichoose, [...x.options].map(o=>o.value)])')
        helm = [s for s in sel if s[1][1:] and set(s[1][1:]) == {'WH', 'WH2'}]
        check(len(helm) == 1 and helm[0][1][0] == '', 'mapped: helmet offers both copies, default keeps it a requirement %s' % sel)
        await pg.select_option('[data-lichoose="%s"]' % helm[0][0], 'WH2')
        await pg.screenshot(path='/home/claude/tests/interop_import.png', full_page=True)
        await pg.click('#liSave'); await pg.wait_for_timeout(700)
        bd = await pg.evaluate("(state.builds || []).find(b => b.provenance.source === 'import-dim')")
        check(bd and bd['form'] == 'owned' and sorted(x['id'] for x in bd['items'] if x.get('res') == 'exact') == ['K1', 'WH2'], 'saved: your exact copy and the one you picked, nothing else %s' % (bd and [(x['slot'], x.get('id'), x.get('res')) for x in bd['items']]))
        check(bd['ext']['dim']['inert']['clearArmor'] is True and bd['mods'] == [6001, 6001] and bd['stats']['targets']['Weapons']['min'] == 100, 'clear flag inert data, repeated mods, stat goal kept')
        m = await pg.evaluate(MIRROR)
        check(m and set(m['ids']) == {'K1', 'WH2'}, 'protection mirror: exactly the mapped copies %s' % (m and sorted(m['ids'])))
        check(await pg.evaluate("WeaponEval.inLoadout(WeaponEval.loadoutIds({}), 'WH2')") is True and await pg.evaluate("Loadouts.has('WA2')") is False, 'shared resolver protects the picked copy, not the owned alternative')

        # ---- the same link again: duplicate skipped by default; replace only after a confirmation ----
        await pg.click('#loImportBtn'); await pg.fill('#liText', DIMURL); await pg.click('#liRead'); await pg.wait_for_selector('#liEntries .li-ent', timeout=10000)
        ent = await pg.inner_text('#liEntries')
        check('Already in your builds' in ent and await pg.input_value('[data-liact]') == 'skip', 'duplicate found, Skip by default')
        check(await pg.is_disabled('#liSave'), 'nothing to save while skipped')
        target = bd['id']
        await pg.select_option('[data-liact]', 'replace:' + target)
        dialogs['answer'] = False; dialogs['seen'].clear(); await pg.click('#liSave'); await pg.wait_for_timeout(300)
        check(dialogs['seen'] and 'Replace 1 saved build' in dialogs['seen'][0] and await pg.is_visible('#loImport'), 'replace asks first; dismissed = nothing changed')
        check([x for x in await builds() if x[0].startswith('DIM Raid')][0][2] == 1, 'still revision 1')
        dialogs['answer'] = True; await pg.fill('[data-liname]', 'DIM Raid v2'); await pg.click('#liSave'); await pg.wait_for_timeout(700)
        bl = await builds()
        check(['DIM Raid v2', 'template', 2] in bl and len(bl) == 2, 'replaced after confirming: same build, revision 2, no extra copy %s' % bl)
        check(not (await pg.evaluate(MIRROR))['ids'], 'replaced by a template: its copies are no longer protected by it')

        # ---- dim.gg: public read, no credentials; failures explain the manual path ----
        await pg.click('#loImportBtn'); await pg.fill('#liText', 'https://dim.gg/4j5nz4q/Heart-of-Inmost-Light-Arc'); await pg.click('#liRead'); await pg.wait_for_selector('#liEntries .li-ent', timeout=10000)
        hd = STATE['dimHeaders'][-1]
        check(not any(k in hd for k in ('authorization', 'x-api-key', 'cookie')) and 'loadout_share?shareId=4j5nz4q' in [u for u in STATE['reqs'] if 'destinyitemmanager' in u][-1], 'dim.gg read: public endpoint, no key, no sign-in, no cookies %s' % sorted(hd))
        ent = await pg.inner_text('#liEntries')
        check('dim.gg share (public)' in ent and '13 item instance ids from another player' in ent, 'dim.gg share: template, the other player\'s ids dropped')
        check(await pg.input_value('[data-limode]') == 'template', 'public share defaults to a template')
        await pg.click('#liCancel'); await pg.wait_for_timeout(200)
        check(await pg.is_visible('#loImport') is False or dialogs['seen'][-1].startswith('Close the import'), 'cancel with unsaved entries asks first')
        STATE['dim'] = '404'
        await pg.click('#loImportBtn'); await pg.fill('#liText', 'dim.gg/zzzzzzz'); await pg.click('#liRead'); await pg.wait_for_selector('#liErr', timeout=10000)
        check('does not exist' in await pg.inner_text('#liErr'), 'dim.gg 404: plain message')
        STATE['dim'] = 'down'
        await pg.fill('#liText', 'dim.gg/zzzzzzz'); await pg.click('#liRead'); await pg.wait_for_timeout(500)
        er = await pg.inner_text('#liErr')
        check('Could not reach DIM' in er and 'Download Data Backup' in er, 'DIM unreachable (CORS or offline): manual path explained')
        STATE['dim'] = 'ok'
        for bad, want in [('{"format":"d2rc.build","v":7,"build":{}}', 'newer version'), ('{oops', 'Not valid JSON'), ('https://evil.example/loadouts?loadout={}', 'not supported'), ('{"__proto__":{"x":1},"hello":1}', 'Not a format')]:
            await pg.fill('#liText', bad); await pg.click('#liRead'); await pg.wait_for_timeout(250)
            check(want in await pg.inner_text('#liErr'), 'refused with a reason: %s' % want)
        check(await pg.evaluate("({}).x") is None, 'no prototype pollution from a pasted file')
        # final review: markup in notes, alias and unknown field names never runs
        xss = '<img src=x onerror=window.__xss=2>'
        evil = {"format": "d2rc.share", "v": 1, "by": xss, "build": {"schema": "d2rc.loadout", "v": 1, "form": "template", "name": xss, "notes": xss, "tags": [xss], "cls": 2, "items": [{"slot": "kinetic", "hash": 2001, "note": xss}], xss: {xss: 1}}}
        await pg.fill('#liText', json.dumps(evil)); await pg.click('#liRead'); await pg.wait_for_selector('#liEntries .li-ent', timeout=10000); await pg.wait_for_timeout(200)
        check(await pg.evaluate("window.__xss") is None and await pg.locator('#loImport img[src="x"]').count() == 0 and 'onerror' in await pg.inner_text('#liEntries'), 'markup in alias, notes, tags and unknown field names shows as text and never runs')
        await pg.evaluate("state.imp.entries = []; drawImport()")
        # final review: a backup that claims this account never protects what is not verified in this read
        crafted = {"format": "d2rc.backup", "v": 1, "private": True, "account": {"membershipType": 3, "membershipId": "42"}, "builds": [{"schema": "d2rc.loadout", "v": 1, "form": "owned", "id": "lo_evil_000001", "name": "Crafted backup", "cls": 2,
                   "account": {"membershipType": 3, "membershipId": "42"}, "items": [{"slot": "kinetic", "hash": 9999, "id": "K2"}, {"slot": "energy", "hash": 2002, "id": "NOPE"}, {"slot": "helmet", "hash": 3001, "id": "WH"}]}]}
        await pg.fill('#liText', json.dumps(crafted)); await pg.click('#liRead'); await pg.wait_for_selector('#liEntries .li-ent', timeout=10000)
        check('1 of 3 exact copies are in your inventory now' in await pg.inner_text('#liEntries'), 'restore preview says which copies are verified')
        m0 = set((await pg.evaluate(MIRROR) or {'ids': {}})['ids'])
        await pg.click('#liSave'); await pg.wait_for_timeout(700)
        cb = await pg.evaluate("(state.builds || []).find(b => b.name === 'Crafted backup')")
        m1 = set((await pg.evaluate(MIRROR) or {'ids': {}})['ids'])
        check(cb and [x['res'] for x in cb['items']] == ['unresolved', 'missing', 'exact'] and m1 - m0 <= {'WH'} and 'K2' not in m1 and 'NOPE' not in m1, 'crafted backup: only the verified copy protects; a claimed id of another item and a missing copy do not %s' % (cb and [x['res'] for x in cb['items']]))
        # final review: an account change right before Save stops it
        await pg.click('#loImportBtn'); await pg.fill('#liText', DIMURL); await pg.click('#liRead'); await pg.wait_for_selector('#liEntries .li-ent', timeout=10000)
        await pg.select_option('[data-liact]', 'new'); nb = len(await builds())
        await pg.evaluate("localStorage.setItem('acctOwner', 'B9:99')"); await pg.click('#liSave'); await pg.wait_for_timeout(400)
        check('Sign in again' in await pg.inner_text('#liErr') and len(await builds()) == nb and await pg.evaluate("localStorage.getItem('loadouts:B9:99')") is None, 'account changed before Save: nothing saved for either account')
        await pg.evaluate("localStorage.setItem('acctOwner', 'B1:42')")
        dialogs['answer'] = True; await pg.click('#liCancel')

        # ---- export: portable JSON, DIM link, share link, Discord ----
        await pg.evaluate("state.allCls = true"); await pg.click('#loSaveEq'); await pg.wait_for_selector('#leName'); await pg.fill('#leName', 'Solar Well'); await pg.fill('#leNotes', 'private plan'); await pg.click('#leSaveNew'); await pg.wait_for_timeout(600)
        row = pg.locator('#loMine .lorow', has_text='Solar Well')
        await row.locator('[data-bact="export"]').click(); await pg.wait_for_selector('#lxJson')
        pj = await pg.inner_text('#lxJson')
        check('"format": "d2rc.build"' in pj and '"K1"' not in pj and 'membershipId' not in pj and 'private plan' not in pj and '"42"' not in pj, 'portable JSON: no instance or account ids, no notes by default')
        await pg.check('#lxNotes'); await pg.wait_for_timeout(100)
        check('private plan' in await pg.inner_text('#lxJson'), 'notes only when ticked')
        href = await pg.get_attribute('#lxDimOpen', 'href')
        dl_obj = json.loads(urllib.parse.parse_qs(urllib.parse.urlparse(href).query)['loadout'][0])
        check(href.startswith('https://app.destinyitemmanager.com/loadouts?loadout=') and dl_obj['classType'] == 2 and all('id' not in x for x in dl_obj['equipped']), 'Open in DIM: DIM loadout link, no ids by default')
        check(await pg.get_attribute('#lxDimOpen', 'rel') == 'noopener noreferrer' and await pg.get_attribute('#lxDimOpen', 'target') == '_blank', 'DIM link opens in a new tab with no referrer')
        check('Not tested here in DIM' in await pg.inner_text('#lxBox'), 'DIM path labelled with what was and was not verified')
        await pg.fill('#lxAlias', 'Me'); await pg.dispatch_event('#lxAlias', 'change'); await pg.click('#lxShareMake'); await pg.wait_for_selector('#lxShareUrl')
        surl = await pg.input_value('#lxShareUrl')
        check(surl.startswith(BASE + 'loadouts.html#share=1.'), 'share link on this site, build in the fragment')
        dtx = await pg.input_value('#lxDiscord')
        check('**Solar Well**' in dtx and surl in dtx and 'Warlock' in dtx and 'by Me' in dtx, 'Discord text: title, class, link, attribution')
        await pg.screenshot(path='/home/claude/tests/interop_export.png', full_page=True)
        async with pg.expect_download() as dl: await pg.click('#lxDl')
        pf = json.load(open(await (await dl.value).path(), encoding='utf-8'))
        check(pf['format'] == 'd2rc.build' and pf['build']['notes'] == 'private plan', 'download: the same portable file')
        await pg.click('#lxClose')

        # ---- private backup, then restore from the file (same account): nothing overwritten ----
        async with pg.expect_download() as dl: await pg.click('#loBackupBtn')
        bpath = await (await dl.value).path(); bk = json.load(open(bpath, encoding='utf-8'))
        check(bk['format'] == 'd2rc.backup' and bk['private'] is True and bk['account']['membershipId'] == '42' and len(bk['builds']) == len(await builds()) and '"T"' not in json.dumps(bk), 'backup: private, every build, never the sign-in')
        check(any('private' in s.lower() and 'membership' in s for s in dialogs['seen']), 'backup asks first and says it is private')
        n0 = len(await builds())
        await pg.click('#loImportBtn'); await pg.set_input_files('#liFile', bpath); await pg.wait_for_selector('#liEntries .li-ent', timeout=10000)
        modes = await pg.eval_on_selector_all('[data-limode]', 'e=>e.map(x=>x.value)'); acts = await pg.eval_on_selector_all('[data-liact]', 'e=>e.map(x=>x.value)')
        check('restore' in modes and all(a == 'skip' for a in acts), 'backup file: restore offered, every build already here is skipped %s %s' % (modes, acts))
        await pg.select_option('[data-liact] >> nth=0', 'new'); await pg.click('#liSave'); await pg.wait_for_timeout(700)
        check(len(await builds()) == n0 + 1, 'restore as new: one more build, none overwritten')

        # ---- account reset closes the dialogs; no item action in the whole run ----
        await pg.click('#loImportBtn'); await pg.evaluate("accountReset('switch')"); await pg.wait_for_timeout(300)
        check(not await pg.is_visible('#loImport') and await pg.evaluate("state.imp") is None, 'account reset closes the import dialog')
        await pg.set_viewport_size({'width': 390, 'height': 844})
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T2',exp:Date.now()+3600e3,bnetId:'B1'}))"); await pg.goto(URL); await pg.wait_for_selector('#loMine .lorow', timeout=20000)
        await pg.click('#loImportBtn'); await pg.fill('#liText', DIMURL); await pg.click('#liRead'); await pg.wait_for_selector('#liEntries .li-ent', timeout=10000)
        await pg.screenshot(path='/home/claude/tests/interop_import_mobile.png', full_page=True)
        wide = await pg.evaluate("""(() => { const box = document.querySelector('#loImport .lo-box'), r0 = box.getBoundingClientRect();
            const out = [...box.querySelectorAll('*')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1; }).slice(0, 3).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right));
            return r0.right <= innerWidth + 1 ? out : ['box ' + Math.round(r0.right)].concat(out); })()""")
        check(not wide, 'import dialog fits a phone %s' % wide)
        check(not any('/Actions/' in u for u in STATE['reqs']), 'no item action request in the whole run')
        other = [u for u in STATE['reqs'] if not (is_local(u) or on_host(u, 'bungie.net') or (host_of(u) == 'api.destinyitemmanager.com' and '/loadout_share?shareId=' in u))]
        check(not other, 'no request to any other host %s' % other[:3])
        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()
    srv.shutdown()
    print('errors', errors)
asyncio.run(main())
