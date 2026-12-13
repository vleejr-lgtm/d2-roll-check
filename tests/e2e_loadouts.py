"""Task 05A: native Loadout Manager page (loadouts.html). Fixtures only: Bungie mocked, page served from a real http
origin (tests/localserver.py) so IndexedDB, storage events and a second tab behave like the hosted site.
Covers: signed out view, equipped now, in-game loadout slots (empty, partial, missing items), create from equipped, from
a blank draft with manual picks (identical copies, class filter, undo, cancel), from an in-game slot, reload, rename and
update of the selected revision (stale revision refused), duplicate, archive, delete with confirmation, search, sort,
all classes filter, protection mirror (exact instances only, removed only after a confirmed delete), account switch,
cross-tab sign out, a late answer for the previous account, no item action request at all, desktop and phone layout.

05M M09 (Phase 3): one focused WebKit pass at the end, reusing the same mocked Bungie fixtures and the same real http
origin. It is a draft -> save -> reload persistence round trip only (two exact item instances picked through the
picker UI, saved through the UI, never by calling Loadouts.store() directly), with the resulting IndexedDB record
read back independently through cacheGet() -- the same helper the Chromium assertions above already trust (lines
136, 286, 296) -- to prove owner, name, revision and the exact slots/instance ids, not just that something rendered.
It does not duplicate the Chromium suite's rename/duplicate/archive/delete/search/sort/account-switch coverage above;
those remain Chromium only."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only, is_local
import _paths

SUB, K, E, P, HELM, ARMS, CHEST, LEGS, CLS = 3284755031, 1498876634, 2465295065, 953998645, 3448274439, 3551918588, 14239492, 20886954, 1585787867
lite = {}
def d(h, n, t, it, tier, b, c=3): lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
d(1001, "Dawnblade", "Solar Subclass", 16, 5, SUB, 2); d(1002, "Arcstrider", "Arc Subclass", 16, 5, SUB, 1)
d(2001, "Fatebringer", "Hand Cannon", 3, 5, K); d(2002, "Riptide", "Fusion Rifle", 3, 5, E); d(2003, "Gjallarhorn", "Rocket Launcher", 3, 6, P); d(2004, "Spare Gun", "Scout Rifle", 3, 5, K)
d(3001, "Warlock Helm", "Helmet", 2, 5, HELM, 2); d(3006, "Sunbracers", "Gauntlets", 2, 6, ARMS, 2); d(3003, "Warlock Robes", "Chest Armor", 2, 5, CHEST, 2)
d(3004, "Warlock Boots", "Leg Armor", 2, 5, LEGS, 2); d(3005, "Warlock Bond", "Warlock Bond", 2, 5, CLS, 2); d(3101, "Hunter Helm", "Helmet", 2, 5, HELM, 1)
d(3007, "Ophidian Aspect", "Gauntlets", 2, 6, ARMS, 2)
PLUG = {5001: ("Well of Radiance", "warlock.solar.supers"), 5002: ("Heat Rises", "warlock.solar.aspects"), 5003: ("Ember of Torches", "shared.solar.fragments"),
        6001: ("Weapons Mod", "enhancements.v2_head"), 6002: ("Shader", "shader"), 8001: ("Outlaw", "frames"), 8002: ("Rampage", "frames")}
inst = {}; sockets = {}
def it(h, iid, b, pw=550, tier=4, st=0, plugs=None):
    inst[iid] = {"primaryStat": {"value": pw}, "gearTier": tier}
    if plugs: sockets[iid] = {"sockets": [{"plugHash": x, "isEnabled": True} for x in plugs]}
    return {"itemHash": h, "itemInstanceId": iid, "bucketHash": b, "state": st}
STATE = {'lo': True, 'acct': 'A', 'delay': 0, 'reqs': []}
def profile():
    w_eq = [it(1001, "SUB1", SUB, plugs=[5001, 5002, 5003]), it(2001, "K1", K, plugs=[8001, 8002]), it(2002, "E1", E), it(2003, "P1", P, tier=5),
            it(3001, "WH", HELM, plugs=[6001, 6002], st=1), it(3006, "WA", ARMS), it(3003, "WC", CHEST), it(3004, "WL", LEGS), it(3005, "WB", CLS)]
    p = {"profile": {"data": {"userInfo": {"bungieGlobalDisplayName": "Fixture", "bungieGlobalDisplayNameCode": 7}}},
         "profileInventory": {"data": {"items": [it(3001, "WH2", HELM, tier=3), it(3101, "HH", HELM), it(3007, "WA2", ARMS)]}},
         "characters": {"data": {
            "w1": {"characterId": "w1", "classType": 2, "light": 551, "dateLastPlayed": "2026-11-28T00:00:00Z", "emblemPath": "/em.png", "stats": {"1935470627": 551, "11": 120, "12": 45}},
            "h1": {"characterId": "h1", "classType": 1, "light": 530, "dateLastPlayed": "2026-11-20T00:00:00Z", "stats": {"11": 80}},
            "t1": {"characterId": "t1", "classType": 0, "light": 500, "dateLastPlayed": "2026-11-01T00:00:00Z", "stats": {}}}},
         "characterEquipment": {"data": {"w1": {"items": w_eq}, "h1": {"items": [it(1002, "SUBH", SUB)]}, "t1": {"items": []}}},
         "characterInventories": {"data": {"w1": {"items": [it(2004, "K2", K)]}, "h1": {"items": []}, "t1": {"items": []}}},
         "itemComponents": {"instances": {"data": inst}, "sockets": {"data": sockets}}}
    if STATE['lo']:
        z = {"itemInstanceId": "0", "plugItemHashes": []}
        p["characterLoadouts"] = {"data": {
            "w1": {"loadouts": [
                {"nameHash": 91, "colorHash": 92, "iconHash": 93, "items": [{"itemInstanceId": "SUB1", "plugItemHashes": [5001, 5002, 2166136261]}, {"itemInstanceId": "K1", "plugItemHashes": [8001]}, {"itemInstanceId": "E1", "plugItemHashes": []}, {"itemInstanceId": "WA", "plugItemHashes": []}]},
                {"nameHash": 0, "colorHash": 0, "iconHash": 0, "items": [z, z, z]},
                {"nameHash": 94, "colorHash": 92, "iconHash": 93, "items": [{"itemInstanceId": "K2", "plugItemHashes": []}, {"itemInstanceId": "GONE1", "plugItemHashes": []}]}]},
            "h1": {"loadouts": []}}}
    return p
ok = lambda r: {"ErrorCode": 1, "Response": r}
errors = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        perr = []
        async def route(rt):
            u = rt.request.url
            if is_local(u): return await rt.continue_()
            STATE['reqs'].append(u)
            if '/Manifest/DestinyInventoryItemDefinition/' in u:
                h = int(u.rstrip('/').split('/')[-1]); n, c = PLUG.get(h, ('Plug %d' % h, ''))
                body = ok({"displayProperties": {"name": n, "icon": "/p.png"}, "plug": {"plugCategoryIdentifier": c}})
            elif '/Manifest/DestinyLoadoutNameDefinition/' in u: body = ok({"name": {"91": "Raid DPS", "94": "Crucible"}.get(u.rstrip('/').split('/')[-1], "Loadout")})
            elif '/Manifest/DestinyLoadoutColorDefinition/' in u: body = ok({"colorImagePath": "/col.png"})
            elif '/Manifest/DestinyLoadoutIconDefinition/' in u: body = ok({"iconImagePath": "/ic.png"})
            elif '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": {"11": "Weapons", "12": "Health"}.get(u.rstrip('/').split('/')[-1], "Stat")}})
            elif '/Manifest/Destiny' in u: body = ok({})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
            elif '/c/lite.json' in u: body = lite
            elif 'GetMembershipsForCurrentUser' in u:
                a = STATE['acct']
                body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42" if a == 'A' else "77"}], "primaryMembershipId": "42" if a == 'A' else "77", "bungieNetUser": {"membershipId": "B1" if a == 'A' else "B2", "cachedBungieGlobalDisplayName": "Fixture" if a == 'A' else "Other", "cachedBungieGlobalDisplayNameCode": 7}})
            elif '/Profile/' in u and '/Item/' not in u:
                if STATE['delay']: await asyncio.sleep(STATE['delay'])
                body = ok(profile())
            elif '/Item/' in u: body = ok({})
            elif '/Actions/' in u: body = ok(0)
            elif u.endswith('.png') or u.endswith('.jpg'): return await rt.fulfill(body=b'')
            else: return await local_only(rt)
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))
        dialogs = {'answer': True, 'seen': []}
        async def on_dialog(dg):
            dialogs['seen'].append(dg.message); await (dg.accept() if dialogs['answer'] else dg.dismiss())
        pg.on('dialog', on_dialog)
        MIRROR = "JSON.parse(localStorage.getItem('loIds:B1:42') || 'null')"
        async def builds(): return await pg.evaluate("(state.builds || []).map(b => [b.name, b.rev, b.cls, !!b.archivedAt])")

        # ---- signed out: public view, nothing personal ----
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k')"); await pg.goto(URL); await pg.wait_for_timeout(600)
        check(await pg.is_visible('#loGate') and 'Sign in' in await pg.inner_text('#loGate'), 'signed out: sign in prompt')
        check(await pg.locator('#loEquipped .lt').count() == 0 and await pg.locator('#loMine .lorow').count() == 0, 'signed out: no gear and no builds shown')
        nav = await pg.eval_on_selector_all('.sn-a[data-snk="loadouts"], .sn-a[data-snk="optimizer"]', 'e=>e.map(x=>[x.dataset.snk, x.classList.contains("on"), x.closest(".sn-group").querySelector(".sn-h").textContent])')
        check(len(nav) == 2 and nav[0][1] and not nav[1][1] and nav[0][2] == 'Build Crafting', 'sidebar: Build Crafting group, Loadouts active %s' % nav)
        await pg.screenshot(path=_paths.out('loadouts_signed_out.png'))

        # ---- signed in ----
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'})); localStorage.setItem('verdicts:weapons', JSON.stringify({at:Date.now(), owner:'B1:42', m:{K2:['trash','No recommended perks','1/1',0,null,{v:'trash',h:2004,p:'none',pw:[],cl:'review',c:'h',ev:WeaponEval.VERSION}]}}))")
        await pg.goto(URL); await pg.wait_for_selector('#loEquipped .lt', timeout=20000); await pg.wait_for_timeout(800)
        check('Fixture#0007' in await pg.inner_text('#loAcct'), 'account chip from the automatic account (no name field)')
        check(await pg.locator('#bungieName').count() == 0, 'no manual Bungie name field')
        tabs = await pg.eval_on_selector_all('#loTabs [data-loc]', 'e=>e.map(x=>x.innerText.replace(/\\n/g," "))')
        check(len(tabs) == 3 and 'Warlock' in tabs[0] and 'Hunter' in tabs[1] and 'Titan' in tabs[2], 'class tabs Warlock, Hunter, Titan %s' % tabs)
        eq = await pg.eval_on_selector_all('#loEquipped [data-roll]', 'e=>e.map(x=>x.dataset.roll)')
        check(set(eq) >= {'K1', 'E1', 'P1', 'WH', 'WA', 'WC', 'WL', 'WB'}, 'equipped now: weapons and armor by exact instance %s' % eq)
        st = await pg.inner_text('#loEquipped')
        check('Weapons 120' in st.replace('\n', ' ') and 'From Bungie, equipped now' in st, 'equipped stats are Bungie\'s own, labelled')
        check('Artifact: none planned' in st and 'not supported' not in st, 'artifact labelled as a plan (none planned), never the outdated not supported (05H hotfix)')
        await pg.wait_for_timeout(500)
        check('1 armor mod' in await pg.inner_text('#loEquipped'), 'armor mods counted from sockets once plug kinds load (shader not counted)')
        gs = await pg.eval_on_selector_all('#loGame .gslot', 'e=>e.map(x=>x.innerText.replace(/\\n/g," "))')
        check(len(gs) == 3 and 'Raid DPS' in gs[0] and 'Empty slot' in gs[1] and '1 not found' in gs[2], 'in-game slots: named, empty, partial with a missing item %s' % gs)
        await pg.screenshot(path=_paths.out('loadouts_desktop.png'), full_page=True)

        # ---- create from equipped ----
        await pg.click('#loSaveEq'); await pg.wait_for_selector('#leName')
        await pg.fill('#leName', 'Solar Well'); await pg.click('[data-letag="Raid"]'); await pg.fill('#leNotes', 'Well + Sunbracers')
        await pg.fill('[data-lestat="Weapons"]', '100'); await pg.dispatch_event('[data-lestat="Weapons"]', 'change')
        await pg.screenshot(path=_paths.out('loadouts_editor.png'))
        await pg.click('#leSaveNew'); await pg.wait_for_timeout(600)
        bl = await builds()
        check(bl == [['Solar Well', 1, 2, False]], 'saved from equipped as a new build (rev 1, Warlock) %s' % bl)
        m = await pg.evaluate(MIRROR)
        check(m and set(m['ids']) == {'SUB1', 'K1', 'E1', 'P1', 'WH', 'WA', 'WC', 'WL', 'WB'}, 'protection mirror: exactly the referenced instances %s' % (m and sorted(m['ids'])))
        rec = await pg.evaluate("cacheGet('loadouts:B1:42')")
        bd = list(rec['builds'].values())[0]
        check(rec['owner'] == 'B1:42' and bd['form'] == 'owned' and bd['account']['membershipId'] == '42' and all(isinstance(x['id'], str) for x in bd['items']), 'IndexedDB: owned build, ids as strings, account scoped')
        check(bd['subclass']['super'] == 5001 and bd['subclass']['aspects'] == [5002] and bd['subclass']['fragments'] == [5003], 'subclass super, aspect and fragment sorted by plug kind')
        check(bd['stats']['targets']['Weapons']['min'] == 100 and bd['stats']['snapshot']['source'] == 'bungie-character', 'stat target saved; snapshot labelled with its source')
        check(bd['known']['artifact'] == 'unsupported' and bd['artifact'] is None, 'artifact unsupported, kept apart from empty')
        row = await pg.inner_text('#loMine .lorow')
        check('Protects 9 items' in row and 'Raid' in row and 'Equipped snapshot from Bungie' in row and 'Not the current stats' in row and 'Weapons ≥ 100' in row, 'build row: protection, tag, snapshot labelled as a snapshot, target')

        # ---- reload: saved builds survive ----
        await pg.reload(); await pg.wait_for_selector('#loMine .lorow', timeout=20000)
        check((await builds())[0][0] == 'Solar Well', 'build survives a reload')

        # ---- blank draft: manual picks from the current inventory ----
        await pg.click('#loNew'); await pg.wait_for_selector('#leName')
        await pg.fill('#leName', 'Scout build')
        await pg.click('[data-lepick="kinetic"]')
        kin = await pg.eval_on_selector_all('#lePick [data-lechoose]', 'e=>e.map(x=>[x.dataset.lechoose, x.innerText.replace(/\\n/g," ")])')
        check([k for k, _ in kin] == ['K1', 'K2'], 'kinetic picker lists every kinetic copy, equipped first %s' % [k for k, _ in kin])
        check('Trash' in kin[1][1] and 'Warlock' in kin[1][1] and '550 power' in kin[1][1], 'picker rows show verdict, location and power: %s' % kin[1][1])
        await pg.click('[data-lechoose="K2"]')
        await pg.click('[data-lepick="helmet"]')
        hel = await pg.eval_on_selector_all('#lePick [data-lechoose]', 'e=>e.map(x=>x.dataset.lechoose)')
        check(hel == ['WH', 'WH2'], 'helmet picker: both identical Warlock Helm copies, no Hunter helm %s' % hel)
        await pg.click('[data-lechoose="WH2"]')
        draft = await pg.evaluate("state.draft.lo.items.map(x => [x.slot, x.id])")
        check(draft == [['kinetic', 'K2'], ['helmet', 'WH2']], 'draft keeps the exact copies picked %s' % draft)
        await pg.click('[data-lepick="arms"]'); await pg.click('[data-lechoose="WA"]'); await pg.click('[data-lepick="arms"]'); await pg.click('[data-lechoose="WA2"]')
        await pg.click('[data-lepick="chest"]'); await pg.click('[data-lechoose="WC"]')
        check('More than one' not in await pg.inner_text('.le-issues'), 'one item per slot (a pick replaces the previous one)')
        await pg.evaluate("(() => { const lo = state.draft.lo; lo.items.push(Loadouts.itemRef({slot:'legs', hash:3006, id:'WA', equip:true}, 'owned')); drawEditor(); })()")
        iss = await pg.inner_text('.le-issues')
        check('does not go in the Legs slot' in iss and 'Basic checks only' in iss, 'validation: wrong slot, and says it is basic only')
        await pg.click('#leUndo'); await pg.wait_for_timeout(100)
        draft = await pg.evaluate("state.draft.lo.items.map(x => [x.slot, x.id])")
        check(draft == [['kinetic', 'K2'], ['helmet', 'WH2'], ['arms', 'WA2']], 'undo steps back one draft edit %s' % draft)
        await pg.click('#leUndo'); await pg.wait_for_timeout(100)
        draft = await pg.evaluate("state.draft.lo.items.map(x => [x.slot, x.id])")
        check(draft == [['kinetic', 'K2'], ['helmet', 'WH2'], ['arms', 'WA']], 'and another %s' % draft)
        dialogs['answer'] = False; await pg.click('#leCancel'); await pg.wait_for_timeout(100)
        check(await pg.is_visible('#loEditor'), 'cancel with changes asks first (dismissed: draft stays)')
        dialogs['answer'] = True; await pg.click('#leCancel'); await pg.wait_for_timeout(100)
        check(not await pg.is_visible('#loEditor') and len(await builds()) == 1, 'cancel discards the draft, nothing saved')

        # ---- blank draft saved for the Hunter: all classes filter ----
        await pg.click('#loNew'); await pg.fill('#leName', 'Hunter general'); await pg.select_option('#leCls', '1'); await pg.click('#leSaveNew'); await pg.wait_for_timeout(500)
        check([r[0] for r in await builds()] == ['Solar Well', 'Hunter general'] or len(await builds()) == 2, 'blank build saved')
        shown = await pg.eval_on_selector_all('#loMine .lo-name', 'e=>e.map(x=>x.textContent)')
        check(shown == ['Solar Well'], 'Warlock tab hides the Hunter build %s' % shown)
        await pg.check('#loAllCls'); await pg.wait_for_timeout(100)
        check('Planned stats: ' in await pg.inner_text('#loMine') and 'no totals are shown' in await pg.inner_text('#loMine'), 'a build without a snapshot shows no stat totals (not calculated)')
        await pg.uncheck('#loAllCls')
        await pg.check('#loAllCls'); await pg.wait_for_timeout(100)
        shown = await pg.eval_on_selector_all('#loMine .lo-name', 'e=>e.map(x=>x.textContent)')
        check(sorted(shown) == ['Hunter general', 'Solar Well'], 'All classes shows every build %s' % shown)
        await pg.uncheck('#loAllCls')
        await pg.click('#loTabs [data-loc="h1"]'); await pg.wait_for_timeout(150)
        check(await pg.eval_on_selector_all('#loMine .lo-name', 'e=>e.map(x=>x.textContent)') == ['Hunter general'], 'Hunter tab shows the Hunter build')
        check('No in-game loadout slots' in await pg.inner_text('#loGame'), 'Hunter without slots: explained, not an error')
        await pg.click('#loTabs [data-loc="w1"]'); await pg.wait_for_timeout(150)

        # ---- read only snapshot of an in-game slot ----
        await pg.click('#loGame [data-gslot="2"]'); await pg.wait_for_timeout(150)
        det = await pg.inner_text('#loGameDetail')
        check('not found in this read' in det and 'read only' in det, 'partial slot: missing item shown, read only')
        await pg.click('[data-gsave="2"]'); await pg.wait_for_selector('#leName')
        check(await pg.input_value('#leName') == 'Crucible', 'slot name carried into the draft')
        await pg.click('#leSaveNew'); await pg.wait_for_timeout(500)
        b3 = await pg.evaluate("state.builds.find(b => b.name === 'Crucible')")
        check([x['res'] for x in b3['items']] == ['exact', 'missing'] and b3['items'][1]['id'] == 'GONE1', 'game slot copy: exact K2, missing GONE1 kept as needs review')
        m = await pg.evaluate(MIRROR)
        check('K2' in m['ids'] and 'GONE1' not in m['ids'], 'a missing reference never protects; the resolved one does')
        row = await pg.inner_text('[data-build="%s"]' % b3['id'])
        check('1 need review' in row, 'needs review chip on the build')
        # the empty slot cannot be copied
        check(await pg.is_disabled('#loGame [data-gslot="1"]'), 'empty in-game slot is not clickable')

        # ---- edit: update the selected revision; a stale revision is refused ----
        sw = await pg.evaluate("state.builds.find(b => b.name === 'Solar Well').id")
        await pg.click('[data-build="%s"] [data-bact="edit"]' % sw); await pg.wait_for_selector('#leUpdate')
        await pg.fill('#leName', 'Solar Well v2'); await pg.click('#leUpdate'); await pg.wait_for_timeout(500)
        b1 = await pg.evaluate("state.builds.find(b => b.id === '%s')" % sw)
        check(b1['name'] == 'Solar Well v2' and b1['rev'] == 2 and len(await builds()) == 3, 'update keeps the id, rev 2, no new build')
        await pg.click('[data-build="%s"] [data-bact="edit"]' % sw); await pg.wait_for_selector('#leUpdate')
        await pg.evaluate("(async () => { const b = await Loadouts.store().get('B1:42', '%s'); b.notes = 'other tab'; await Loadouts.store().save('B1:42', b, {mode:'update', baseRev: b.rev}); })()" % sw)
        await pg.fill('#leName', 'Solar Well stale'); await pg.click('#leUpdate'); await pg.wait_for_timeout(500)
        check('changed since you opened it' in await pg.inner_text('#leErr') and await pg.is_visible('#loEditor'), 'stale revision: update refused, draft kept')
        await pg.click('#leSaveNew'); await pg.wait_for_timeout(500)
        names = sorted(r[0] for r in await builds())
        check(names == ['Crucible', 'Hunter general', 'Solar Well stale', 'Solar Well v2'], 'save as new from the stale draft keeps both %s' % names)

        # ---- duplicate, search, sort ----
        await pg.click('[data-build="%s"] [data-bact="dup"]' % sw); await pg.wait_for_timeout(500)
        check('Solar Well v2 (copy)' in [r[0] for r in await builds()], 'duplicate makes a new build')
        await pg.fill('#loQ', 'crucible'); await pg.wait_for_timeout(100)
        check(await pg.eval_on_selector_all('#loMine .lo-name', 'e=>e.map(x=>x.textContent)') == ['Crucible'], 'search by name')
        await pg.fill('#loQ', 'sunbracers'); await pg.wait_for_timeout(100)
        check(len(await pg.eval_on_selector_all('#loMine .lo-name', 'e=>e')) == 3, 'search by item and notes')
        await pg.fill('#loQ', ''); await pg.select_option('#loSort', 'name'); await pg.wait_for_timeout(100)
        nm = await pg.eval_on_selector_all('#loMine .lo-name', 'e=>e.map(x=>x.textContent)')
        check(nm == sorted(nm), 'sort by name %s' % nm)

        # ---- archive keeps protection; delete asks, then removes only what nothing else references ----
        cru = b3['id']
        await pg.click('[data-build="%s"] [data-bact="arch"]' % cru); await pg.wait_for_timeout(500)
        check(await pg.locator('[data-build="%s"]' % cru).count() == 0 and 'K2' in (await pg.evaluate(MIRROR))['ids'], 'archived: hidden, still protects')
        await pg.check('#loArch'); await pg.wait_for_timeout(100)
        dialogs['answer'] = False; await pg.click('[data-build="%s"] [data-bact="del"]' % cru); await pg.wait_for_timeout(300)
        check(len(await builds()) == 5 and 'cannot be undone' in dialogs['seen'][-1], 'delete asks first (dismissed: kept)')
        dialogs['answer'] = True; await pg.click('[data-build="%s"] [data-bact="del"]' % cru); await pg.wait_for_timeout(500)
        m = await pg.evaluate(MIRROR)
        check(len(await builds()) == 4 and 'K2' not in m['ids'] and 'K1' in m['ids'], 'deleted: its only copy loses build protection, shared ones keep it')
        # a failed write never removes protection
        rm = await pg.evaluate("""(async () => { const id = state.builds.find(b => b.name === 'Solar Well stale').id; const orig = window.idb; window.idb = () => orig().then(db => ({ transaction: (n, m) => { if (m === 'readwrite') throw new Error('write blocked'); return db.transaction(n, m); } }));
            let err = ''; try { await Loadouts.store().remove('B1:42', id); } catch (e){ err = e.message; } window.idb = orig; return [err, Object.keys(JSON.parse(localStorage.getItem('loIds:B1:42')).ids).length]; })()""")
        check('write blocked' in rm[0] and rm[1] == 9, 'storage failure on delete: error, protection unchanged %s' % rm)

        # ---- no item action was ever sent from this page ----
        await pg.hover('#loEquipped [data-roll="K1"]'); await pg.wait_for_timeout(600)
        check(not any('/Actions/' in u for u in STATE['reqs']), 'no inventory mutation request on this page')
        check(await pg.locator('.rp-move').count() == 0, 'roll card shows no Move buttons here')

        # ---- phone layout ----
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
        check(await pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), 'phone: no side scroll')
        await pg.screenshot(path=_paths.out('loadouts_phone.png'), full_page=True)
        await pg.click('#loNew'); await pg.wait_for_timeout(200)
        check(await pg.evaluate("document.querySelector('#loEditBox').getBoundingClientRect().right <= innerWidth + 1"), 'phone: editor fits')
        await pg.screenshot(path=_paths.out('loadouts_phone_editor.png'))
        await pg.click('#leCancel'); await pg.set_viewport_size({'width': 1440, 'height': 1000}); await pg.wait_for_timeout(200)

        # ---- optimizer page (05D replaced the placeholder) ----
        await pg.goto(URL + '#optimizer'); await pg.wait_for_timeout(800)
        opt = await pg.inner_text('#loOptimizer')
        check(await pg.inner_text('#loTitle') == 'Armor Optimizer' and 'Not built yet' not in opt and await pg.is_hidden('#loView'), 'Armor Optimizer page replaces the placeholder (Task 05D; covered in e2e_build_creator.py)')
        check(await pg.evaluate("document.querySelector('.sn-a[data-snk=\"optimizer\"]').classList.contains('on')"), 'optimizer nav item active')
        await pg.goto(URL); await pg.wait_for_selector('#loMine .lorow', timeout=20000)

        # ---- unreadable browser storage: an error, never "no builds", protection kept ----
        ids0 = sorted((await pg.evaluate(MIRROR))['ids'])
        await pg.evaluate("window._idb = window.idb; window.idb = () => Promise.reject(new Error('IndexedDB blocked')); 1")
        await pg.evaluate("loadBuilds(acctTicket()).then(() => render())"); await pg.wait_for_timeout(300)
        await pg.evaluate("Loadouts.boot()"); await pg.wait_for_timeout(300)
        mine = await pg.inner_text('#loMine')
        check('could not be read' in mine and 'No saved builds yet' not in mine, 'unreadable storage: says so, never "no builds"')
        check(sorted((await pg.evaluate(MIRROR))['ids']) == ids0 and await pg.evaluate("Loadouts.has('K1')"), 'unreadable storage: protection unchanged')
        await pg.evaluate("window.idb = window._idb; void loadBuilds(acctTicket()).then(() => render())"); await pg.wait_for_timeout(300)
        check(len(await builds()) == 4, 'storage readable again: builds back')

        # ---- account switch with the editor open: the draft goes, nothing is saved anywhere ----
        n0 = await pg.evaluate("cacheGet('loadouts:B1:42').then(r => Object.keys(r.builds).length)")
        await pg.click('#loNew'); await pg.fill('#leName', 'Half typed')
        await pg.evaluate("accountReset('switch')"); await pg.wait_for_timeout(200)
        check(await pg.is_hidden('#loEditor') and await pg.evaluate("state.draft === null"), 'account switch closes the open editor and drops the draft')
        await pg.goto(URL); await pg.wait_for_selector('#loMine .lorow', timeout=20000)
        # a draft opened for one account can never be saved under another, even if it stayed open
        await pg.click('#loNew'); await pg.fill('#leName', 'Wrong owner')
        await pg.evaluate("localStorage.setItem('acctOwner', 'B2:77')"); await pg.click('#leSaveNew'); await pg.wait_for_timeout(400)
        check('Sign in again before saving' in await pg.inner_text('#leErr'), 'draft for another account: save refused in the editor')
        await pg.evaluate("localStorage.setItem('acctOwner', 'B1:42')")
        n1 = await pg.evaluate("cacheGet('loadouts:B1:42').then(r => Object.keys(r.builds).length)")
        n2 = await pg.evaluate("cacheGet('loadouts:B2:77').then(r => r ? Object.keys(r.builds).length : 0)")
        check(n1 == n0 and n2 == 0, 'no build written to either account (%d, %d)' % (n1, n2))
        dialogs['answer'] = True; await pg.click('#leCancel'); await pg.wait_for_timeout(100)

        # ---- cross-tab sign out: the other tab clears ----
        pg2 = await ctx.new_page(); await pg2.goto(URL); await pg2.wait_for_selector('#loMine .lorow', timeout=20000)
        await pg2.evaluate("document.getElementById('btnAuth').click()"); await pg.wait_for_timeout(800)
        check(await pg.locator('#loMine .lorow').count() == 0 and await pg.locator('#loEquipped .lt').count() == 0, 'other tab signed out: builds and gear cleared here')
        check(await pg.evaluate("state.builds === null && state.snap === null"), 'nothing of the account kept in page memory')
        check(await pg.evaluate("cacheGet('loadouts:B1:42').then(r => Object.keys(r.builds).length)") == 4, 'sign out keeps the saved builds in this browser')
        await pg2.close()

        # ---- another account: its own (empty) list; a late answer for the first one is dropped ----
        STATE['acct'] = 'B'
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T2',exp:Date.now()+3600e3,bnetId:'B2'})); sessionStorage.clear()")
        await pg.goto(URL); await pg.wait_for_selector('#loEquipped .lt', timeout=20000); await pg.wait_for_timeout(500)
        check(await pg.evaluate("localStorage.getItem('acctOwner')") == 'B2:77' and await pg.locator('#loMine .lorow').count() == 0, 'other account sees none of the first account\'s builds')
        check(await pg.evaluate("Loadouts.has('K1')") is False, 'other account: the first account\'s builds protect nothing here')
        # late answer: start a read, switch the account while it is in flight
        STATE['delay'] = 1.2
        await pg.evaluate("scan({silent:true})"); await pg.wait_for_timeout(200)
        await pg.evaluate("accountReset('switch')"); STATE['delay'] = 0; await pg.wait_for_timeout(2500)
        check(await pg.evaluate("state.builds === null || state.builds.length === 0"), 'late answer after a switch drew nothing of another account')
        # back to the first account: same-account renewal keeps every build
        STATE['acct'] = 'A'
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T3',exp:Date.now()+3600e3,bnetId:'B1'})); sessionStorage.clear()")
        await pg.goto(URL); await pg.wait_for_selector('#loMine .lorow', timeout=20000)
        check(len(await builds()) == 4 and await pg.evaluate("Loadouts.has('K1')"), 'back on the first account: builds and protection are there')
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T4',exp:Date.now()+3600e3,bnetId:'B1'}))"); await pg.wait_for_timeout(500)
        check(len(await builds()) == 4, 'a renewal of the same account keeps the list on screen')

        check(not any('/Actions/' in u for u in STATE['reqs']), 'no item action request in the whole run')
        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()

        # ---- 05M M09 (Phase 3): WebKit persistence round trip (see module docstring) ----
        wk = await pw.webkit.launch()
        wctx = await wk.new_context(viewport={'width': 1440, 'height': 1000})
        wperr = []
        await wctx.route('**/*', route)
        wpg = await wctx.new_page(); wpg.on('pageerror', lambda e: wperr.append(str(e)))
        async def won_dialog(dg): await dg.accept()
        wpg.on('dialog', won_dialog)
        reqs0 = len(STATE['reqs'])

        await wpg.goto(URL); await wpg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k')")
        await wpg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'TW',exp:Date.now()+3600e3,bnetId:'B1'})); localStorage.setItem('verdicts:weapons', JSON.stringify({at:Date.now(), owner:'B1:42', m:{K2:['trash','No recommended perks','1/1',0,null,{v:'trash',h:2004,p:'none',pw:[],cl:'review',c:'h',ev:WeaponEval.VERSION}]}}))")
        await wpg.goto(URL); await wpg.wait_for_selector('#loEquipped .lt', timeout=20000)

        # blank draft, two exact item instances picked through the picker UI (never Loadouts.store() directly)
        await wpg.click('#loNew'); await wpg.wait_for_selector('#leName')
        await wpg.fill('#leName', 'WebKit round trip')
        await wpg.click('[data-lepick="kinetic"]'); await wpg.wait_for_selector('#lePick [data-lechoose]')
        await wpg.click('[data-lechoose="K2"]')
        await wpg.click('[data-lepick="helmet"]'); await wpg.wait_for_selector('#lePick [data-lechoose]')
        await wpg.click('[data-lechoose="WH2"]')
        wdraft = await wpg.evaluate("state.draft.lo.items.map(x => [x.slot, x.id])")
        check(sorted(wdraft) == sorted([['kinetic', 'K2'], ['helmet', 'WH2']]), 'webkit: draft keeps the two exact copies picked through the picker %s' % wdraft)

        # save through the UI, not by calling the storage API directly
        await wpg.click('#leSaveNew'); await wpg.wait_for_selector('#loMine .lorow', timeout=20000)
        row_live = await wpg.inner_text('#loMine .lorow')
        check('WebKit round trip' in row_live, 'webkit: the saved build renders immediately %s' % row_live[:120])

        # reload: the build must still render from scratch
        await wpg.reload(); await wpg.wait_for_selector('#loMine .lorow', timeout=20000)
        row_reloaded = await wpg.inner_text('#loMine .lorow')
        check('WebKit round trip' in row_reloaded, 'webkit: the build still renders after a full page reload %s' % row_reloaded[:120])

        # independent read of the persisted IndexedDB record (not how it was saved -- a separate check of it)
        wrec = await wpg.evaluate("cacheGet('loadouts:B1:42')")
        wbd = next((v for v in (wrec or {}).get('builds', {}).values() if v.get('name') == 'WebKit round trip'), None)
        check(bool(wrec) and wrec.get('owner') == 'B1:42', 'webkit: the IndexedDB record is scoped to the correct account owner %s' % (wrec and wrec.get('owner')))
        check(bool(wbd), 'webkit: the saved build exists in the independently-read IndexedDB record')
        check(bool(wbd) and wbd.get('rev') == 1, 'webkit: the first save is revision 1 %s' % (wbd and wbd.get('rev')))
        wgot = sorted((x.get('slot'), x.get('id')) for x in wbd['items']) if wbd else None
        check(wgot == sorted([('kinetic', 'K2'), ('helmet', 'WH2')]), 'webkit: IndexedDB holds exactly the two picked slots and exact instance ids %s' % wgot)

        check(not any('/Actions/' in u for u in STATE['reqs'][reqs0:]), 'webkit: no Bungie action/write request occurred during the draft -> save -> reload round trip')
        check(not wperr, 'webkit: no page errors %s' % wperr[:3])
        await wctx.close(); await wk.close()
    srv.shutdown()
    print('errors', errors)
asyncio.run(main())
