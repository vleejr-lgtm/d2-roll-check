"""Task 05D: Armor Optimizer page and Build Creator (loadouts.html#optimizer, optimizerview.js, buildopt.js). Fixtures only:
Bungie mocked with a realistic Armor 3.0 profile (three classes, 8 pieces per slot, archetypes, tiers, masterwork plugs,
Tier 5 tuning with its options in component 310, plugged stat mods, an equipped subclass fragment, armor sets, the
account's unlocked stat mods in component 305 plug sets; mod costs are test values). Page from a real http origin.
Covers: the larger read only for the optimizer (304, 310), class selector, stat rows (min / max / ignore / range, up and
down buttons, Alt + arrow keys, drag), presets, Optimize equals the shared engine on the same request, progress, elapsed
time and metrics, exact vs approximate, compare to equipped and between results, breakdown and mod placement, energy,
pin / exclude from a result, exotic and class restrictions, set bonus, required mod, strict maximums, no solution with
reasons, suggestions only applied on request, Save as build (new draft, exact ids, nothing overwritten), open a build in
the optimizer with its settings, explicit revision update, export / import round trip of optimizer settings, optimize an
imported template with the recipient's gear, Loadouts compare, editor stat breakdown and redo, reload keeps settings,
account switch, cancellation and responsiveness with 1,500 pieces, no item action request, desktop and phone without
horizontal overflow. Screenshots tests/out/opt_*.png (copied to docs/screenshots/05d_*)."""
import json, asyncio, os, sys, random, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import host_of, on_host, is_local, local_only
from playwright.async_api import async_playwright
import _paths

STATH = {'Weapons': 2996146975, 'Health': 392767087, 'Class': 1943323491, 'Grenade': 1735777505, 'Super': 144602215, 'Melee': 4244567218}
STATS = list(STATH)
SUB, K, E, P = 3284755031, 1498876634, 2465295065, 953998645
BUCK = {'helmet': 3448274439, 'arms': 3551918588, 'chest': 14239492, 'legs': 20886954, 'class': 1585787867}
SLOTS = list(BUCK)
ARCH = {'Gunner': ('Weapons', 'Grenade'), 'Grenadier': ('Grenade', 'Super'), 'Powerhouse': ('Weapons', 'Super'), 'Specialist': ('Class', 'Weapons'), 'Reaver': ('Class', 'Melee'), 'Bulwark': ('Health', 'Class')}
lite, DEFS = {}, {}
def d(h, n, t, it, tier, b, c=3): lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
def plug(h, n, cat, stats=None, cost=None, t='Armor Mod'):
    DEFS[h] = {"hash": h, "displayProperties": {"name": n, "icon": "/p.png"}, "itemTypeDisplayName": t, "plug": {"plugCategoryIdentifier": cat, **({"energyCost": {"energyCost": cost}} if cost is not None else {})},
               "investmentStats": [{"statTypeHash": STATH[s], "value": v, "isConditionallyActive": False} for s, v in (stats or {}).items()]}
    d(h, n, t, 19, 3, 0)
# plugs: archetypes, masterwork, tuning, stat mods (test costs), a utility mod, the empty socket, a shader, subclass
for i, a in enumerate(ARCH): plug(60000 + i, a, 'armor_archetypes', t='Archetype')
plug(61005, 'Masterworked Armor', 'v460.plugs.armor.masterworks.stat.5', {s: 5 for s in STATS}, t='Masterwork')
plug(61000, 'Armor Upgrade', 'v460.plugs.armor.masterworks.stat.0', {}, t='Masterwork')
TUNE = {}
for a, b in [(x, y) for x in STATS for y in STATS if x != y]:
    h = 62000 + STATS.index(a) * 10 + STATS.index(b); TUNE[(a, b)] = h; plug(h, 'Tuned %s / %s' % (a, b), 'v900.plugs.armor.tuning', {a: 5, b: -5}, t='Tuning')
plug(3122197216, 'Balanced Tuning', 'v900.plugs.armor.tuning', {s: 1 for s in STATS}, t='Tuning')
for k, s in enumerate(STATS):
    plug(9101 + k, s + ' Mod', 'enhancements.v2_general', {s: 10}, 3); plug(9111 + k, 'Minor ' + s + ' Mod', 'enhancements.v2_general', {s: 5}, 1)
plug(9120, 'Fixture Utility Mod', 'enhancements.v2_general', {}, 4)
plug(9000, 'Empty Mod Socket', 'enhancements.v2_general', {}, 0)
plug(9500, 'Fixture Shader', 'shader', t='Shader')
plug(5001, 'Well of Radiance', 'warlock.solar.supers', t='Super'); plug(5002, 'Heat Rises', 'warlock.solar.aspects', t='Aspect')
plug(5003, 'Ember of Fixture', 'shared.solar.fragments', {'Grenade': 10}, t='Fragment')
d(1001, 'Dawnblade', 'Solar Subclass', 16, 5, SUB, 2); d(1002, 'Arcstrider', 'Arc Subclass', 16, 5, SUB, 1); d(1003, 'Sunbreaker', 'Solar Subclass', 16, 5, SUB, 0)
d(2001, 'Fatebringer', 'Hand Cannon', 3, 5, K); d(2002, 'Riptide', 'Fusion Rifle', 3, 5, E); d(2003, 'Gjallarhorn', 'Rocket Launcher', 3, 6, P)
PLUGSET = 777
SETS = {}   # set name -> item hashes
rnd = random.Random(5)
inst, stats304, sockets, reus, items_by_owner = {}, {}, {}, {}, {}
ARMOR = []   # (iid, hash, cls, slot, where, equipped)
CLSN = ['Titan', 'Hunter', 'Warlock']
CHAR = {0: 't1', 1: 'h1', 2: 'w1'}
def piece(cls, slot, k):
    h = 40000 + cls * 1000 + SLOTS.index(slot) * 100 + k
    exo = k == 7 and slot in ('helmet', 'arms', 'chest')
    arch = list(ARCH)[(k + SLOTS.index(slot) + cls) % len(ARCH)]
    p1, p2 = ARCH[arch]; tert = [s for s in STATS if s not in (p1, p2)][(k * 3 + cls) % 4]
    tier = 5 if k % 3 != 2 else 4
    cur = None
    total = 75 if tier == 5 else 70
    a = 28 + rnd.randint(0, 4); b = 22 + rnd.randint(0, 3); c = total - a - b
    base = {s: 0 for s in STATS}; base[p1] = a; base[p2] = b; base[tert] = c
    name = ('Exotic %s %s' % (CLSN[cls], slot.title())) if exo else '%s %s %s %d' % (arch, CLSN[cls], slot, k)
    d(h, name, {'helmet': 'Helmet', 'arms': 'Gauntlets', 'chest': 'Chest Armor', 'legs': 'Leg Armor', 'class': 'Class Item'}[slot], 2, 6 if exo else 5, BUCK[slot], cls)
    if not exo and k in (1, 4): SETS.setdefault('Fixture Set %s' % 'AB'[k == 4], []).append(h)
    iid = '%d%d%02d' % (cls + 1, SLOTS.index(slot) + 1, k) + '000000'
    mwl = 5 if k % 2 == 0 else 0
    shown = dict(base)
    for s in STATS:
        if base[s] == 0: shown[s] += mwl
    socks = [60000 + list(ARCH).index(arch), 61005 if mwl else 61000]
    if tier == 5:
        cur = TUNE[(p1, [s for s in STATS if base[s] == 0][0])] if k % 4 == 0 else None
        if cur:
            shown[p1] += 5; shown[[s for s in STATS if base[s] == 0][0]] -= 5
        socks.append(cur or 62999)
    modh = 9101 + STATS.index(p2) if k == 0 else 9000
    if k == 0: shown[p2] += 10
    socks += [modh, 9500]
    inst[iid] = {"primaryStat": {"value": 540 + k}, "gearTier": tier, "energy": {"energyCapacity": 11 if tier == 5 else 10}}
    stats304[iid] = {"stats": {str(STATH[s]): {"statHash": STATH[s], "value": v} for s, v in shown.items()}}
    sockets[iid] = {"sockets": [{"plugHash": x, "isEnabled": True} for x in socks]}
    if tier == 5:
        opts = [TUNE[(p1, o)] for o in STATS if o != p1][:5] + [3122197216]
        reus[iid] = {"plugs": {"2": [{"plugItemHash": x, "canInsert": True, "enabled": True} for x in opts]}}
    DEFS[h] = {"hash": h, "displayProperties": {"name": name}, "sockets": {"socketEntries": [{"singleInitialItemHash": socks[0]}, {"singleInitialItemHash": 61000}, {"singleInitialItemHash": 62999}, {"singleInitialItemHash": 9000, "reusablePlugSetHash": PLUGSET}, {"singleInitialItemHash": 9500}]}}
    return iid, h, exo, base
plug(62999, 'Empty Tuning Socket', 'v900.plugs.armor.tuning', {}, t='Tuning')
for cls in (0, 1, 2):
    for slot in SLOTS:
        for k in range(8):
            iid, h, exo, base = piece(cls, slot, k)
            where = 'eq' if k == 0 and slot != 'class' or (k == 1 and slot == 'class') else ('vault' if k % 2 else 'inv')
            ARMOR.append((iid, h, cls, slot, where, exo, base))
STATE = {'acct': 'A', 'reqs': [], 'profiles': 0, 'comps': []}
def it(h, iid, b, st=0): return {"itemHash": h, "itemInstanceId": iid, "bucketHash": b, "state": st}
def profile():
    eq = {c: [] for c in CHAR.values()}; inv = {c: [] for c in CHAR.values()}; vault = []
    for iid, h, cls, slot, where, exo, base in ARMOR:
        x = it(h, iid, BUCK[slot])
        if where == 'eq': eq[CHAR[cls]].append(x)
        elif where == 'inv': inv[CHAR[cls]].append(x)
        else: vault.append(x)
    inst.update({'SUBW': {}, 'SUBH': {}, 'SUBT': {}, 'K1': {"primaryStat": {"value": 550}}, 'E1': {"primaryStat": {"value": 550}}, 'P1': {"primaryStat": {"value": 550}}})
    sockets['SUBW'] = {"sockets": [{"plugHash": x, "isEnabled": True} for x in (5001, 5002, 5003)]}
    eq['w1'] += [it(1001, 'SUBW', SUB), it(2001, 'K1', K), it(2002, 'E1', E), it(2003, 'P1', P)]
    eq['h1'].append(it(1002, 'SUBH', SUB)); eq['t1'].append(it(1003, 'SUBT', SUB))
    chars = {"w1": {"characterId": "w1", "classType": 2, "light": 551, "dateLastPlayed": "2026-11-28T00:00:00Z", "stats": {}},
             "h1": {"characterId": "h1", "classType": 1, "light": 530, "dateLastPlayed": "2026-11-20T00:00:00Z", "stats": {}},
             "t1": {"characterId": "t1", "classType": 0, "light": 500, "dateLastPlayed": "2026-11-01T00:00:00Z", "stats": {}}}
    ic = {"instances": {"data": inst}, "sockets": {"data": sockets}}
    if STATE['comps'] and '304' in STATE['comps'][-1]: ic["stats"] = {"data": stats304}
    if STATE['comps'] and '310' in STATE['comps'][-1]: ic["reusablePlugs"] = {"data": reus}
    owned = [{"plugItemHash": h, "canInsert": True, "enabled": True} for h in list(range(9101, 9107)) + list(range(9111, 9117)) + [9120]]
    return {"profile": {"data": {"userInfo": {"bungieGlobalDisplayName": "Fixture", "bungieGlobalDisplayNameCode": 7}}}, "responseMintedTimestamp": "2026-11-29T20:00:00Z",
            "profileInventory": {"data": {"items": vault}}, "characters": {"data": chars},
            "characterEquipment": {"data": {c: {"items": eq[c]} for c in eq}}, "characterInventories": {"data": {c: {"items": inv[c]} for c in inv}},
            "itemComponents": ic, "profilePlugSets": {"data": {"plugs": {str(PLUGSET): owned}}}, "characterLoadouts": {"data": {c: {"loadouts": []} for c in CHAR.values()}}}
SETDEFS = {str(800 + i): {"displayProperties": {"name": n}, "setItems": hs} for i, (n, hs) in enumerate(SETS.items())}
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
                h = int(u.rstrip('/').split('/')[-1]); body = ok(DEFS.get(h, {"hash": h, "displayProperties": {"name": "Plug %d" % h}, "plug": {"plugCategoryIdentifier": ""}}))
            elif '/Manifest/Destiny' in u: body = ok({})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json", "DestinyEquipableItemSetDefinition": "/c/sets.json"}}})
            elif '/c/lite.json' in u: body = lite
            elif '/c/sets.json' in u: body = SETDEFS
            elif 'GetMembershipsForCurrentUser' in u:
                a = STATE['acct']
                body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42" if a == 'A' else "77"}], "primaryMembershipId": "42" if a == 'A' else "77", "bungieNetUser": {"membershipId": "B1" if a == 'A' else "B2", "cachedBungieGlobalDisplayName": "Fixture", "cachedBungieGlobalDisplayNameCode": 7}})
            elif '/Profile/' in u and '/Item/' not in u:
                STATE['comps'].append(u.split('components=')[-1]); STATE['profiles'] += 1
                body = ok(profile())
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
        async def run_opt(timeout=30000):
            await pg.click('#opGo'); await pg.wait_for_function("!OptView.busy() && OptView.opt().result", timeout=timeout)
            return await pg.evaluate("OptView.opt().result.status")
        async def ui_ids(): return await pg.eval_on_selector_all('#opRes .op-set:not(.closest)', "e => e.map(x => [...x.querySelectorAll('.op-gear [data-roll]')].map(t => t.dataset.roll).join(','))")
        ENGINE_IDS = "(() => { const r = ArmorOptimizer.solve(OptView.request(OptView.settings()), { noClosest: true }); return BuildOpt.sortSets(r.sets, 'objective').map(s => s.items.map(i => i.id).join(',')); })()"

        # ---- signed in, Loadouts first: the light read (no 304 / 310) ----
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL); await pg.wait_for_selector('#loEquipped .lt', timeout=20000); await pg.wait_for_timeout(500)
        check(STATE['comps'] and '304' not in STATE['comps'][-1] and '310' not in STATE['comps'][-1], 'Loadouts alone keeps the light read %s' % STATE['comps'][-1:])

        # ---- the optimizer: larger read, armor records, mods and fragments ----
        t0 = time.time()
        await pg.goto(URL + '#optimizer'); await pg.wait_for_selector('#opGo', timeout=30000)
        # 05F: this part checks the manual mode (Auto optimize off for every class); Auto optimize is in e2e_opt_source.py
        await pg.evaluate("(() => { const o = ls.get('acctOwner'); [0, 1, 2].forEach(c => BuildOpt.saveSettings(localStorage, o, Object.assign(BuildOpt.loadSettings(localStorage, o, c), { autoRun: false }))); OptView.opt().s = null; OptView.draw(); })()")
        check('304' in STATE['comps'][-1] and '310' in STATE['comps'][-1], 'optimizer asks for stats (304) and socket options (310) %s' % STATE['comps'][-1])
        check(await pg.evaluate("document.querySelector('.sn-a[data-snk=\"optimizer\"]').classList.contains('on')"), 'optimizer nav item active')
        info = await pg.evaluate("(() => { const o = OptView.opt(); return { n: o.items.length, t: !!o.modTable, stats: Object.keys(o.modTable || {}).length, mods: o.mods.length, frag: (o.frags.w1 || []).map(m => m.stat + m.value), known: o.items.filter(i => !i.statsKnown).length, tuned: o.items.filter(i => i.tuning && i.tuning.options.length).length, arch: o.items.filter(i => i.arch).length, sets: o.items.filter(i => i.set).length } })()")
        check(info['n'] == 120 and info['known'] == 0 and info['arch'] == 120, 'all 120 armor pieces read with known stats and archetypes %s' % info)
        check(info['t'] and info['stats'] == 6 and info['mods'] == 13, 'stat mods found through the armor plug set and the account\'s unlocked plugs (empty socket not a mod) %s' % info)
        check(info['frag'] == ['Grenade10'] and info['tuned'] > 0 and info['sets'] > 0, 'fragment, tuning options and sets read %s' % info)
        raw = await pg.evaluate("(() => { const it = OptView.opt().items.find(i => i.id === '3101000000'); return it && it.base; })()")
        check(raw and sum(raw.values()) == 75 and list(raw.values()).count(0) == 3, 'raw roll rebuilt from Bungie stats minus masterwork and plugged mod (75, three zero stats) %s' % raw)
        cls = await pg.eval_on_selector_all('[data-opcls]', 'e=>e.map(x=>[x.textContent, x.getAttribute("aria-pressed")])')
        check([c[0] for c in cls] == ['Warlock', 'Hunter', 'Titan'] and cls[0][1] == 'true', 'class selector, Warlock (last played) first %s' % cls)
        check(await pg.locator('#opStats [data-opstat]').count() == 6, 'six stat rows')
        eq = await pg.inner_text('#opEq')
        check('Equipped now' in eq and 'Total' in eq, 'equipped now row (same rules) %s' % eq[:80])
        print('optimizer ready in %.1f s' % (time.time() - t0))
        check(await pg.locator('#opRes .op-set').count() == 0 and STATE['profiles'] >= 2, 'nothing runs on its own')

        # ---- goals, priority, keyboard, drag ----
        await pg.fill('[data-opmin="Grenade"]', '150'); await pg.dispatch_event('[data-opmin="Grenade"]', 'change')
        await pg.fill('[data-opmin="Super"]', '100'); await pg.dispatch_event('[data-opmin="Super"]', 'change')
        await pg.click('[data-opmv="Grenade:-1"]'); await pg.click('[data-opmv="Grenade:-1"]'); await pg.click('[data-opmv="Grenade:-1"]')
        order = await pg.evaluate("OptView.settings().order")
        check(order[0] == 'Grenade', 'up button moves Grenade to first %s' % order)
        await pg.focus('[data-opstat="Super"]'); await pg.keyboard.press('Alt+ArrowUp'); await pg.keyboard.press('Alt+ArrowUp'); await pg.keyboard.press('Alt+ArrowUp')
        order = await pg.evaluate("OptView.settings().order")
        check(order[1] == 'Super' and await pg.evaluate("document.activeElement.dataset.opstat") == 'Super', 'Alt + arrow keys move a row and keep focus %s' % order)
        # 05F hotfix: priority drags start only from the handle (pointer events, a movement threshold); the row itself is not draggable
        await pg.locator('[data-opstat="Weapons"]').scroll_into_view_if_needed(); await pg.locator('[data-opgrip="Melee"]').scroll_into_view_if_needed()
        gb = await pg.locator('[data-opgrip="Melee"]').bounding_box(); tb = await pg.locator('[data-opstat="Weapons"]').bounding_box()
        await pg.mouse.move(gb['x'] + gb['width'] / 2, gb['y'] + gb['height'] / 2); await pg.mouse.down()
        await pg.mouse.move(tb['x'] + 40, tb['y'] + tb['height'] / 2, steps=10); await pg.mouse.up()
        order2 = await pg.evaluate("OptView.settings().order")
        check(order2.index('Melee') < order.index('Melee'), 'drag a stat row to change its priority %s' % order2)
        await pg.check('[data-opign="Melee"]')
        check(await pg.evaluate("OptView.settings().stats.Melee.ignore") and await pg.locator('[data-opmin="Melee"]').count() == 0, 'ignore a stat')
        await pg.fill('[data-oprmax="Health"]', '120'); await pg.dispatch_event('[data-oprmax="Health"]', 'change')
        check(await pg.evaluate("OptView.settings().stats.Health.max") == 120 and await pg.input_value('#opMaxHealth') == '120', 'range control sets the maximum and its number')
        await pg.screenshot(path=_paths.out('opt_controls.png'))

        # ---- optimize: equals the engine, metrics, compare ----
        st = await run_opt()
        check(st == 'optimal', 'Optimize: exact result %s' % st)
        sline = await pg.inner_text('#opStatus')
        check('Exact' in sline and 'combinations covered' in sline and 'branches checked' in sline and ' s' in sline, 'status line: exact, combinations, branches, time %s' % sline[:160])
        uids, eids = await ui_ids(), await pg.evaluate(ENGINE_IDS)
        check(len(uids) == min(10, len(eids)) and uids == eids[:len(uids)], 'results on the page equal ArmorOptimizer.solve on the same request (%d)' % len(uids))
        row = await pg.inner_text('#opRes .op-set')
        check('Grenade' in row and ('Ready' in row or 'Needs changes' in row or 'Theoretical' in row), 'row: stats and readiness %s' % row[:120])
        tot = await pg.evaluate("(() => { const s = OptView.opt().result.sets[0]; return [s.stats.Grenade.total, s.stats.Super.total, s.stats.Grenade.modifiers]; })()")
        check(tot[0] >= 150 and tot[1] >= 100 and tot[2] == 10, 'first result meets the minimums and counts the fragment %s' % tot)
        check(await pg.locator('#opRes .op-set').first.locator('.op-d').count() > 0, 'differences from equipped shown')
        await pg.click('#opRes [data-opmore="r1"]')
        bd = await pg.inner_text('#opRes .op-bd')
        check('Stat breakdown' in bd and 'Energy used / cap' in bd and 'Final' in bd and 'Wasted' in bd, 'breakdown: per stat parts, energy per piece')
        mp = await pg.evaluate("OptView.opt().result.sets[0].placement.length")
        check(mp == 0 or 'Mod placement' in bd, 'mod placement listed when stat mods are used')
        await pg.check('[data-opcmp="1"]'); await pg.check('[data-opcmp="2"]')
        cmp = await pg.inner_text('#opCmp')
        check('Compare Result #1 and Result #2' in cmp and 'differs' in cmp and 'Power' in cmp, 'compare two results: stats, power and pieces slot by slot %s' % cmp[:80])
        await pg.uncheck('[data-opcmp="1"]')
        check('Equipped now' in await pg.inner_text('#opCmp'), 'one result: compared with equipped')
        await pg.screenshot(path=_paths.out('opt_desktop.png'), full_page=True)

        # ---- sort without a new search ----
        before = STATE['profiles']
        await pg.select_option('#opSort', 'power')
        check('Reorders the same' in await pg.inner_text('#opRes') and await pg.evaluate("OptView.opt().result.status") == 'optimal', 'sort by power reorders the same results (labelled)')
        await pg.select_option('#opSort', 'objective')

        # ---- pin and exclude from a result ----
        first = (await ui_ids())[0].split(',')
        await pg.click('#opRes .op-set >> nth=0 >> [data-oppin="%s"]' % first[2])
        check(await pg.evaluate("OptView.settings().pinned") == [first[2]] and 'Settings changed since these results' in await pg.inner_text('#opBarMeta'), 'pin from a result: kept, results marked out of date, no automatic search')
        await run_opt()
        check(all(r.split(',')[2] == first[2] for r in await ui_ids()), 'pinned chest in every result')
        await pg.click('[data-opunpin="%s"]' % first[2])
        await pg.click('#opRes .op-set >> nth=0 >> [data-opex="%s"]' % first[0])
        await run_opt()
        check(all(r.split(',')[0] != first[0] for r in await ui_ids()), 'excluded helmet in no result')
        await pg.click('[data-opunex="%s"]' % first[0])

        # ---- exotic and class restrictions ----
        exo = await pg.evaluate("[...document.querySelectorAll('#opExo option')].map(o => [o.value, o.textContent])")
        hx = [v for v, t in exo if v.startswith('h:') and 'Chest' in t]
        check(len(hx) == 1 and 'Warlock' in [t for v, t in exo if v == hx[0]][0], 'exotic chooser lists the class\'s own exotics %s' % exo[3:])
        await pg.select_option('#opExo', hx[0]); await run_opt()
        sets = await pg.evaluate("OptView.opt().result.sets.map(s => s.items.filter(i => i.exotic).map(i => i.hash))")
        check(sets and all(x == [int(hx[0][2:])] for x in sets), 'required exotic in every result')
        await pg.select_option('#opExo', 'none'); await run_opt()
        check(await pg.evaluate("OptView.opt().result.sets.every(s => !s.items.some(i => i.exotic))"), 'no exotic: none in any result')
        await pg.click('[data-opcls="1"]')
        check(await pg.evaluate("OptView.settings().cls") == 1 and await pg.evaluate("OptView.settings().stats.Grenade.min") == 0, 'Hunter has its own settings')
        await run_opt()
        check(await pg.evaluate("OptView.opt().result.sets.every(s => s.items.every(i => String(i.id)[0] === '2'))"), 'Hunter results use Hunter armor only')
        await pg.click('[data-opcls="2"]')
        check(await pg.evaluate("OptView.settings().stats.Grenade.min") == 150 and await pg.evaluate("OptView.settings().exotic.mode") == 'none', 'back to Warlock: its settings restored')
        await pg.select_option('#opExo', 'optional')

        # ---- set bonus, required mod, strict ----
        so = await pg.evaluate("[...document.querySelectorAll('#opSet option')].map(o => o.value).filter(v => v.startsWith('Fixture'))")
        check(len(so) >= 1, 'set picker lists owned sets %s' % so)
        await pg.select_option('#opSet', so[0]); await run_opt()
        nm = so[0].rsplit(':', 1)[0]
        cnt = await pg.evaluate("(n => OptView.opt().result.sets.map(s => s.items.filter(i => (OptView.opt().items.find(x => x.id === i.id) || {}).setName === n).length))('%s')" % nm)
        check(cnt and all(c >= 2 for c in cnt), 'set goal: every result has 2 pieces of it %s' % cnt[:5])
        await pg.click('[data-opsetdel]')
        await pg.select_option('#opModAdd', '9120'); await run_opt()
        pl = await pg.evaluate("OptView.opt().result.sets[0].placement.filter(p => p.hash === 9120).length")
        check(pl == 1, 'required mod placed on a piece')
        await pg.click('[data-opmore="r1"]')
        check('Fixture Utility Mod' in await pg.inner_text('#opRes .op-bd'), 'breakdown names the required mod in its placement')
        await pg.click('[data-opmoddel="9120"]')

        # ---- no solution: reasons, suggestions only on request ----
        await pg.fill('[data-opmin="Grenade"]', '200'); await pg.dispatch_event('[data-opmin="Grenade"]', 'change')
        await pg.fill('[data-opmin="Super"]', '200'); await pg.dispatch_event('[data-opmin="Super"]', 'change')
        st = await run_opt()
        res = await pg.inner_text('#opRes')
        check(st == 'infeasible' and 'No set of your armor meets these settings' in res and 'out of reach' in res, 'no solution: said plainly with the reason')
        check(await pg.locator('#opRes .op-set:not(.closest)').count() == 0 and await pg.locator('#opRes .op-set.closest [data-opsave]').count() == 0, 'no impossible set shown as valid; closest sets labelled, not saveable')
        check(await pg.locator('#opSugg [data-opsug]').count() >= 2 and 'Armor alone' in res, 'ranked suggestions and best attainable table')
        await pg.screenshot(path=_paths.out('opt_nomatch.png'), full_page=True)
        runs = await pg.evaluate("OptView.opt().result")
        await pg.click('#opSugg [data-opsug] >> nth=0')
        g = await pg.evaluate("[OptView.settings().stats.Grenade.min, OptView.settings().stats.Super.min]")
        check(min(g) < 200 and await pg.evaluate("OptView.opt().result.status") == 'infeasible', 'Apply changes the setting only; no new search until asked %s' % g)
        await pg.click('#opSugg [data-opsugrun] >> nth=0')
        await pg.wait_for_function("!OptView.busy() && OptView.opt().result && OptView.opt().result.status !== 'infeasible' || (!OptView.busy() && OptView.opt().resultSig === OptView.sig(OptView.settings()))", timeout=30000)
        check(await pg.evaluate("OptView.opt().resultSig === OptView.sig(OptView.settings())"), 'Apply and optimize runs with the accepted change')
        for s_, v in (('Grenade', '150'), ('Super', '100')):
            await pg.fill('[data-opmin="%s"]' % s_, v); await pg.dispatch_event('[data-opmin="%s"]' % s_, 'change')

        # ---- save a result as a new build ----
        await run_opt()
        await pg.check('#opWithGear')
        await pg.click('#opRes [data-opsave="1"]'); await pg.wait_for_selector('#leName')
        r1 = await pg.evaluate("OptView.opt().result.sets[0].items.map(i => i.id)")
        dr = await pg.evaluate("({ items: state.draft.lo.items.map(x => [x.slot, x.id, x.res]), base: state.draft.base, src: state.draft.lo.provenance.source, opt: state.draft.lo.optimizer, sub: state.draft.lo.subclass && state.draft.lo.subclass.id })")
        check(dr['base'] is None and dr['src'] == 'optimizer' and dr['opt'] and dr['opt']['order'][0] == 'Grenade', 'Save as build opens a new draft (not an update) with the settings %s' % dr['opt'])
        check(set(x[1] for x in dr['items'] if x[0] in SLOTS) == set(r1) and all(x[2] == 'exact' for x in dr['items']) and {'kinetic', 'energy', 'power'} <= set(x[0] for x in dr['items']) and dr['sub'] == 'SUBW', 'draft holds the five exact pieces plus equipped weapons and subclass')
        check('Stat breakdown' in await pg.inner_text('#leStats'), 'editor shows the stat breakdown of the draft')
        await pg.fill('#leName', 'Grenade build'); await pg.click('#leSaveNew'); await pg.wait_for_timeout(700)
        bl = await pg.evaluate("(state.builds || []).map(b => [b.name, b.rev, b.optimizer && b.optimizer.order[0], b.stats.targets.Grenade && b.stats.targets.Grenade.min])")
        check(bl == [['Grenade build', 1, 'Grenade', 150]], 'saved as a new build with goals and optimizer choices %s' % bl)
        mirror = await pg.evaluate("Object.keys(JSON.parse(localStorage.getItem('loIds:B1:42')).ids)")
        check(set(r1) <= set(mirror), 'its armor is now protected (exact ids)')

        # ---- build to optimizer with settings, update the revision only when asked ----
        await pg.goto(URL + '#loadouts'); await pg.wait_for_selector('#loMine [data-bact="opt"]', timeout=20000)
        # 05L: a fresh page, no optimizer, no Compare, no editor: the saved build's stats are read and calculated on their own
        pg3 = await pg.context.new_page(); await pg3.goto(URL + '#loadouts'); await pg3.wait_for_selector('#loMine [data-bact="opt"]', timeout=30000)
        await pg3.wait_for_function("document.querySelector('#loMine .lorow .lo-stats .st')", timeout=30000)
        badge = await pg3.inner_text('#loMine .lorow .lo-stats .st')
        check(badge in ('Achievable now', 'Theoretical') and await pg3.evaluate("location.hash") == '#loadouts', 'saved build stats appear on their own on a new page, labelled %r' % badge)
        await pg3.close()
        await pg.wait_for_function("OptView.opt().items", timeout=20000)
        card = await pg.inner_text('#loMine .lorow')
        check('Planned stats, calculated with the optimizer rules' in card, 'build card shows its calculated planned stats %s' % card[:60])
        await pg.click('#loMine [data-bact="cmp"]'); await pg.wait_for_selector('#loCompare table')
        cm = await pg.inner_text('#loCompare')
        check('Compare' in cm and 'Equipped now (Warlock)' in cm and 'differs' in cm, 'Loadouts: compare a build with equipped %s' % cm[:80])
        await pg.click('#loCmpClose')
        await pg.click('#loMine [data-bact="opt"]'); await pg.wait_for_selector('#opGo', timeout=20000)
        s = await pg.evaluate("OptView.settings()")
        check(s['stats']['Grenade']['min'] == 150 and s['order'][0] == 'Grenade' and s['stats']['Melee']['ignore'] and 'Grenade build' in await pg.inner_text('#opCtl'), 'Optimize on a build restores its goals and choices')
        await pg.fill('[data-opmin="Weapons"]', '50'); await pg.dispatch_event('[data-opmin="Weapons"]', 'change')
        await pg.click('#opUpdBuild'); await pg.wait_for_function('state.draft && state.draft.proposal', timeout=15000); pv = await pg.inner_text('#loEditBox .ls-prop') + await pg.inner_text('#leTitle')
        await pg.click('#leUpdate'); await pg.wait_for_function('!state.draft', timeout=15000); await pg.wait_for_timeout(600)
        bl = await pg.evaluate("(state.builds || []).map(b => [b.name, b.rev, b.stats.targets.Weapons && b.stats.targets.Weapons.min, b.items.length])")
        check(bl == [['Grenade build', 2, 50, 8]] and 'revision 1' in pv, 'explicit revision update from an unsaved draft, gear kept %s' % bl)
        orig = await pg.evaluate("JSON.stringify(state.builds[0])")
        # 05H: the Advanced section opens by itself while it holds set or mod goals; open it only when it is closed
        if not await pg.evaluate("document.querySelector('[data-opsec=up]').open"): await pg.click('[data-opsec="up"] > summary')
        await pg.select_option('#opMw', 'assume')
        check(await pg.evaluate("document.querySelector('[data-opsec=up]').open"), 'an opened settings section stays open after a change redraws the panel')
        await run_opt()
        sts = await pg.evaluate("OptView.opt().result.sets.map(s => [s.status, s.items.some(i => (i.assumes || []).length)])")
        labels = await pg.eval_on_selector_all('#opRes .op-set .op-set-h > .st', 'e => e.map(x => x.textContent)')
        check(sts and all(st == 'theoretical' for st, a in sts if a) and all(l != 'Ready' for l, (st, a) in zip(labels, sts) if a), 'assumed masterwork: those results are Theoretical, never labelled Ready %s' % labels[:4])
        await pg.click('#opRes [data-opsave="1"]'); await pg.wait_for_selector('#leName')
        dn = await pg.evaluate("state.draft.lo.notes")
        check('(theoretical)' in dn and 'Assumes' in dn, 'a saved theoretical result says so in its notes %s' % dn[:90])
        await pg.fill('#leName', 'Second build'); await pg.click('#leSaveNew'); await pg.wait_for_timeout(700)
        after = await pg.evaluate("[(state.builds || []).length, JSON.stringify(state.builds.find(b => b.name === 'Grenade build'))]")
        check(after[0] == 2 and after[1] == orig, 'Save as build adds a new build; the original is byte for byte unchanged')
        await pg.select_option('#opMw', 'current')

        # ---- export, import as a template, optimize with the recipient's gear ----
        rt = await pg.evaluate("""(() => { const b = state.builds[0]; const port = JSON.stringify(LoadoutIO.exportBuild(b, {}));
            const e = LoadoutIO.parseText(port, { account: null }).entries[0]; const s1 = BuildOpt.fromBuild(b), s2 = BuildOpt.fromBuild(e.tpl);
            const k = ['order', 'objective', 'strict', 'upgrades', 'minTier', 'autoMods', 'includeConditional'];
            return { same: k.every(x => JSON.stringify(s1[x]) === JSON.stringify(s2[x])) && BuildOpt.STATS.every(x => JSON.stringify(s1.stats[x]) === JSON.stringify(s2.stats[x])), ids: /3[0-9]{9}/.test(port.replace(/"hash":\\d+/g, '')), pins: s2.pinned.length }; })()""")
        check(rt['same'] and not rt['ids'] and rt['pins'] == 0, 'export and import round trip keeps the optimizer settings, carries no instance ids %s' % rt)
        exh = [h for iid, h, c, sl, w, ex, bs in ARMOR if ex and c == 2 and sl == 'arms'][0]
        await pg.evaluate("""(h => { const t = Loadouts.normalize(Object.assign(Loadouts.blank({ form: 'template', cls: 2, name: 'Shared arms build' }), { exotic: { armor: h, weapon: null }, stats: { targets: { Super: { min: 100, priority: 1 } } } }));
            OptView.fromBuildOpen(t); })(%d)""" % exh)
        s = await pg.evaluate("OptView.settings()")
        check(s['exotic'] == {'mode': 'hash', 'hash': exh} and s['order'][0] == 'Super' and 'template' in await pg.inner_text('#opCtl'), 'imported template opens with its exotic and goals')
        await run_opt()
        check(await pg.evaluate("OptView.opt().result.sets.length > 0 && OptView.opt().result.sets.every(s => s.items.some(i => i.hash === %d) && s.items.every(i => String(i.id)[0] === '3'))" % exh), 'template optimized with the recipient\'s own armor and exotic')
        check(await pg.locator('#opUpdBuild').count() == 0, 'a template is never updated from here')

        # ---- reload keeps settings; account switch ----
        await pg.reload(); await pg.wait_for_selector('#opGo', timeout=30000)
        check(await pg.evaluate("OptView.settings().order[0]") == 'Super' and await pg.evaluate("!!JSON.parse(localStorage.getItem('optSettings')).owners['B1:42']"), 'reload keeps the settings (per account)')
        STATE['acct'] = 'B'
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T2',exp:Date.now()+3600e3,bnetId:'B2'})); sessionStorage.clear()")
        await pg.reload(); await pg.wait_for_selector('#opGo', timeout=30000)
        s = await pg.evaluate("OptView.settings()")
        check(s['order'][0] == 'Weapons' and s['stats']['Super']['min'] == 0 and await pg.evaluate("localStorage.getItem('acctOwner')") == 'B2:77', 'another account: its own default settings')
        STATE['acct'] = 'A'
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'})); sessionStorage.clear()")
        await pg.reload(); await pg.wait_for_selector('#opGo', timeout=30000)
        check(await pg.evaluate("OptView.settings().order[0]") == 'Super', 'back to account A: its settings')

        # ---- large inventory: progress, cancel, responsiveness, timing ----
        await pg.add_script_tag(url=BASE + 'tests/fixtures/optimizer_gen.js')
        await pg.evaluate("""(() => { const o = OptView.opt(); o.items = OptGen.inventory(1500, 7); o.modTable = OptGen.MOD_TABLE;
            OptView.opt().s = BuildOpt.normalizeSettings(Object.assign(BuildOpt.defaults(2), { order: ['Grenade', 'Health', 'Class', 'Super', 'Weapons', 'Melee'], stats: Object.assign(BuildOpt.defaults(2).stats, { Grenade: { min: 150, max: 200 }, Health: { min: 100, max: 200 }, Class: { min: 70, max: 200 } }), upgrades: { masterwork: 'assume', tuning: 'optimize' } }));
            OptView.draw(); window.GAPS = []; let last = performance.now(); window.GT = setInterval(() => { const n = performance.now(); GAPS.push(n - last); last = n; }, 16); })()""")
        await pg.click('#opGo'); await pg.wait_for_timeout(400)
        prog = await pg.evaluate("[document.getElementById('opProg') && +document.getElementById('opProg').value, document.getElementById('opTime') && document.getElementById('opTime').textContent, document.getElementById('opWork') && document.getElementById('opWork').textContent]")
        check(prog[1] and prog[1].endswith(' s') and 'branches checked' in (prog[2] or ''), 'progress, elapsed time and work shown while it runs %s' % prog)
        await pg.click('#opCancel'); await pg.wait_for_timeout(200)
        check(await pg.evaluate("OptView.opt().result.status") == 'cancelled' and not await pg.is_disabled('#opGo') and 'Cancelled' in await pg.inner_text('#opStatus'), 'cancel stops it and says so')
        t1 = time.time()
        await pg.evaluate("GAPS.length = 0")
        st = await run_opt(timeout=120000)
        ms = await pg.evaluate("OptView.opt().result.work.ms")
        gaps = await pg.evaluate("(() => { clearInterval(GT); const g = GAPS.slice().sort((a, b) => b - a); return [Math.round(g[0] || 0), g.length]; })()")
        check(st in ('optimal', 'best-found'), '1,500 pieces (3 classes) with demanding goals and every tuning: %s in %d ms' % (st, ms))
        check(gaps[0] < 200, 'page stays responsive during the run (longest timer gap %d ms over %d ticks)' % tuple(gaps))
        print('PERF 1500 pieces: %d ms engine, %.1f s wall, max gap %d ms' % (ms, time.time() - t1, gaps[0]), flush=True)  # run_all.py reports it, also when the test hangs later
        # an older page run can not overwrite a newer one: start a long run, change a goal, start again
        await pg.evaluate("""(() => { const o = OptView.opt(); o.items = OptGen.inventory(1500, 7); o.modTable = OptGen.MOD_TABLE; o.result = null;
            o.s = BuildOpt.normalizeSettings(Object.assign(BuildOpt.defaults(2), { stats: Object.assign(BuildOpt.defaults(2).stats, { Grenade: { min: 150, max: 200 }, Health: { min: 100, max: 200 }, Class: { min: 70, max: 200 } }), upgrades: { masterwork: 'assume', tuning: 'optimize' } }));
            window.FIRST = OptView.go(); })()""")
        await pg.wait_for_function("OptView.opt().run && OptView.opt().run.nodes > 0", timeout=30000)
        await pg.evaluate("""(async () => { const o = OptView.opt(); o.s = BuildOpt.normalizeSettings(Object.assign({}, o.s, { stats: Object.assign({}, o.s.stats, { Health: { min: 0, max: 200 }, Class: { min: 0, max: 200 } }) })); await OptView.go(); await FIRST; })()""")
        lat = await pg.evaluate("[OptView.opt().result.status, OptView.opt().resultSig === OptView.sig(OptView.settings()), OptView.opt().result.sets.every(s => s.stats.Health.min === 0)]")
        check(lat[0] == 'optimal' and lat[1] and lat[2], 'a newer Optimize replaces a running one; the older result never replaces it %s' % lat)
        await pg.reload(); await pg.wait_for_selector('#opGo', timeout=30000)

        # ---- editor: breakdown and redo ----
        await pg.goto(URL + '#loadouts'); await pg.wait_for_selector('#loMine [data-bact="edit"]', timeout=20000); await pg.wait_for_function("OptView.opt().items", timeout=20000)
        await pg.click('#loMine [data-bact="edit"]'); await pg.wait_for_selector('#leStats table', timeout=10000)
        ed = await pg.inner_text('#leStats')
        check('vs equipped' in ed and 'Helmet: planned' in ed or 'Helmet: equipped' in ed, 'editor: breakdown with equipped comparison and planned / equipped per slot %s' % ed[:120])
        await pg.select_option('[data-lestatpri="Health"]', '2'); await pg.click('#leUndo'); await pg.click('#leRedo')
        check(await pg.evaluate("state.draft.lo.stats.targets.Health.priority") == 2, 'undo then redo')
        await pg.click('#leCancel')

        # ---- phone ----
        await pg.goto(URL + '#optimizer'); await pg.wait_for_selector('#opGo', timeout=30000)
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
        await run_opt()
        ov = await pg.evaluate("[document.documentElement.scrollWidth, innerWidth, getComputedStyle(document.getElementById('opBar')).position]")
        check(ov[0] <= ov[1] and ov[2] == 'fixed', 'phone: no horizontal overflow, Optimize bar fixed at the bottom %s' % ov)
        bb = await pg.evaluate("(() => { const r = document.getElementById('opGo').getBoundingClientRect(); return [Math.round(r.bottom), innerHeight]; })()")
        check(bb[0] <= bb[1], 'phone: Optimize button on screen %s' % bb)
        await pg.click('#opRes [data-opmore="r1"]')
        ov = await pg.evaluate("document.documentElement.scrollWidth <= innerWidth")
        check(ov, 'phone: breakdown tables scroll inside their box, not the page')
        await pg.screenshot(path=_paths.out('opt_mobile.png'), full_page=True)
        await pg.set_viewport_size({'width': 768, 'height': 1024}); await pg.wait_for_timeout(300)
        check(await pg.evaluate("document.documentElement.scrollWidth <= innerWidth"), 'tablet (768 px): no horizontal overflow')
        await pg.set_viewport_size({'width': 1440, 'height': 1000})
        # touch: a phone context (touch events, mobile viewport) using taps only
        tctx = await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
        await tctx.route('**/*', route)
        tp = await tctx.new_page(); tp.on('pageerror', lambda e: perr.append(str(e)))
        await tp.goto(URL); await tp.evaluate("localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await tp.goto(URL + '#optimizer'); await tp.reload(); await tp.wait_for_selector('#opGo', timeout=30000)
        o0 = await tp.evaluate("OptView.settings().order")
        await tp.tap('[data-opmv="%s:-1"]' % o0[1])
        await tp.tap('[data-opign="%s"]' % o0[5])
        o1 = await tp.evaluate("[OptView.settings().order, OptView.settings().stats['%s'].ignore]" % o0[5])
        check(o1[0][0] == o0[1] and o1[1], 'touch: tap moves a stat up and ticks Ignore %s' % o1)
        await tp.tap('#opGo'); await tp.wait_for_function("!OptView.busy() && OptView.opt().result", timeout=30000)
        check(await tp.evaluate("OptView.opt().result.status") in ('optimal', 'infeasible') and await tp.evaluate("document.documentElement.scrollWidth <= innerWidth"), 'touch: tap Optimize, results without horizontal overflow')
        await tctx.close()

        # ---- read only ----
        acts = [u for u in STATE['reqs'] if '/Actions/' in u]
        hosts = sorted(set(host_of(u) for u in STATE['reqs']))
        check(not acts, 'no item action request at all')
        check(all(on_host(u, 'bungie.net') for u in STATE['reqs']), 'only bungie.net reads %s' % hosts)
        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
