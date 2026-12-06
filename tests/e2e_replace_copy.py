"""05L acceptance failure (staging 999244b-1): replacing a copy in the Loadout Studio did not persist. Several copies share ONE
item definition hash (duplicate exotic class items such as Solipsism, and duplicate armor and weapons) with different power,
perks and stats. For every armor and weapon slot: pick copy B in place of copy A, Update, and the stored build, the saved
build card, the Studio after navigation and a browser reload, and the planned stats must all use copy B (never the first copy
with that hash). Real page, real store, fixtures only, every /Actions/ request fails the test."""
import json, asyncio, os, sys, copy
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright

OWNER = 'B1:42'
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
SLOTS_A = ['helmet', 'arms', 'chest', 'legs', 'class']
EXTRA = {}      # slot -> {'A': id, 'B': id, 'C': id, 'power': {...}}
# the equipped piece of each slot is copy A; two more copies with the SAME hash, other power, perks and stats
for n, slot in enumerate(SLOTS_A):
    a = [x for x in ARMOR if x[2] == 2 and x[3] == slot and x[4] == 'eq'][0]
    EXTRA[slot] = {'A': a[0]}
    for j, (tag, where, pw) in enumerate((('B', 'vault', 560), ('C', 'inv', 575))):
        iid = '69175293012345%d%d%d%d' % (n + 1, j + 1, 7, 1 + j)
        ARMOR.append((iid, a[1], 2, slot, where, a[5], a[6]))
        inst[iid] = dict(copy.deepcopy(inst[a[0]]), primaryStat={"value": pw})
        st = copy.deepcopy(stats304[a[0]])
        for k, key in enumerate(st['stats']): st['stats'][key]['value'] += (j + 1) * 7 * (1 if k % 2 == 0 else -1) + 3
        stats304[iid] = st
        sk = copy.deepcopy(sockets[a[0]]); sk['sockets'][-2]['plugHash'] = 9101 + j + 1
        sockets[iid] = sk
        EXTRA[slot][tag] = iid
        EXTRA[slot][tag + 'p'] = pw
    EXTRA[slot]['Ap'] = inst[a[0]]['primaryStat']['value']
    lite[str(a[1])]['displayProperties']['name'] = 'Solipsism' if slot == 'class' else lite[str(a[1])]['displayProperties']['name']
plug(9801, 'Spirit of the Stag', 'armor.exotic.perks', {}, None, 'Intrinsic'); plug(9802, 'Spirit of the Star-Eater', 'armor.exotic.perks', {}, None, 'Intrinsic'); plug(9803, 'Spirit of the Bulwark', 'armor.exotic.perks', {}, None, 'Intrinsic')
sockets[EXTRA['class']['A']]['sockets'][0]['plugHash'] = 9801; sockets[EXTRA['class']['A']]['sockets'][1]['plugHash'] = 9802
for _j in ('B', 'C'): sockets[EXTRA['class'][_j]]['sockets'][0]['plugHash'] = 9803
inst['K10'] = {"primaryStat": {"value": 561}}
WEAP.append(['K10', 2001, 2, 'kinetic', 'inv'])
EXTRA['kinetic'] = {'A': 'K1', 'B': 'K9', 'C': 'K10', 'Ap': 550, 'Bp': 551, 'Cp': 561}
ALL = ['kinetic'] + SLOTS_A

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    writes, perr = [], []
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        base = make_route(STATE)
        async def route(rt):
            if '/Actions/' in rt.request.url: writes.append(rt.request.url); return await rt.abort()
            return await base(rt)
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))
        pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL + '#loadouts'); await pg.reload()
        await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
        async def scenario(NAME, EXTRA_FIELDS, CLASS_PLUGS=None):
            items = [{"slot": s, "hash": find(EXTRA[s]['A'])[1][1], "id": EXTRA[s]['A'], "res": "exact", "equip": True} for s in ALL]
            if CLASS_PLUGS: [x.update(plugs=CLASS_PLUGS) for x in items if x['slot'] == 'class']; [x.update(plugs=[{"socket": 1, "hash": 7777}]) for x in items if x['slot'] == 'kinetic']
            BUILD = {"form": "owned", "name": NAME, "cls": 2, "account": {"membershipType": 3, "membershipId": "42"}, "items": items, "notes": "keep", **EXTRA_FIELDS}
            await pg.evaluate("Loadouts.store().save('%s', Loadouts.normalize(%s), { mode: 'new' })" % (OWNER, json.dumps(BUILD)))
            async def rec():
                return [x for x in await pg.evaluate("Loadouts.store().list('%s')" % OWNER) if x['name'] == BUILD['name']][0]
            ids = lambda r: {x['slot']: (x.get('id'), x.get('res')) for x in r['items']}
            await pg.evaluate("loadBuilds(acctTicket()).then(() => render())")
            bid = (await rec())['id']; base_n = len(await pg.evaluate("Loadouts.store().list('%s')" % OWNER)) - 1
            async def reopen(reload):
                if reload: await pg.reload()
                else: await pg.evaluate("location.hash = '#optimizer'"); await pg.wait_for_timeout(200); await pg.evaluate("location.hash = '#loadouts'")
                await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
                try: await pg.wait_for_selector('[data-build="%s"] [data-bact="edit"]' % bid, timeout=8000)
                except Exception:
                    print('DEBUG', perr, await pg.evaluate("[state.builds && state.builds.map(b => b.name), document.querySelector('#loMine') && document.querySelector('#loMine').innerText.slice(0, 300)]")); raise
            async def edit_open():
                await pg.click('[data-build="%s"] [data-bact="edit"]' % bid); await pg.wait_for_selector('#ls-weap')
            async def replace(slot, iid):
                sec = '#ls-weap' if slot == 'kinetic' else '#ls-arm'
                await pg.click('%s [data-lepick="%s"]' % (sec, slot)); await pg.wait_for_selector('#lePick [data-lechoose="%s"]' % iid)
                await pg.click('#lePick [data-lechoose="%s"]' % iid); await pg.wait_for_selector('#lePick', state='detached')
                await pg.wait_for_function("state.draft.lo.items.some(x => x.slot === '%s' && x.id === '%s')" % (slot, iid), timeout=10000)
            async def draft_ids():
                return await pg.evaluate("Object.fromEntries(state.draft.lo.items.map(x => [x.slot, x.id]))")
            async def shown_ids():
                return await pg.evaluate("Object.fromEntries([...document.querySelectorAll('#ls-weap .le-slot, #ls-arm .le-slot')].map(s => [s.querySelector('[data-lepick]').dataset.lepick, (s.textContent.match(/(\\d{3}) power/) || [])[1] || null]))")
            async def stats_row():
                return await pg.evaluate("[...document.querySelectorAll('#lsSum .ls-sc b')].map(b => b.textContent)")
            await reopen(False); await edit_open()
            stats0 = await stats_row()
            # ---- every slot: A -> B in one draft ----
            for s in ALL: await replace(s, EXTRA[s]['B'])
            d = await draft_ids()
            check(all(d[s] == EXTRA[s]['B'] for s in ALL), 'draft: every slot holds copy B (not the first copy with that hash) %s' % {s: d[s] for s in ALL if d[s] != EXTRA[s]['B']})
            sh = await shown_ids()
            check(all(sh[s] == str(EXTRA[s]['Bp']) for s in ALL), 'draft: each slot shows copy B\'s power %s' % sh)
            await pg.wait_for_timeout(800)
            stats1 = await stats_row()
            check(stats1 != stats0 and len(stats1) == 6, 'draft: planned stats recalculated for the replacement armor %s -> %s' % (stats0, stats1))
            await pg.click('#leUpdate'); await pg.wait_for_function('!state.draft', timeout=15000); await pg.wait_for_timeout(500)
            # temporary diagnostic trace: every step names the same copy, and carries nothing private
            tr = await pg.evaluate("JSON.parse(D2Trace.dump())")
            evs = {e['ev']: e for e in tr['events']}
            tail = lambda i: str(i)[-6:]
            check({'pick', 'draft-after-pick', 'save-click', 'save-returned', 'store-readback', 'after-render'} <= set(evs), 'trace has every step %s' % sorted(evs))
            lastp = [e for e in tr['events'] if e['ev'] == 'pick'][-1]
            sc = [e for e in tr['events'] if e['ev'] == 'save-click'][-1]
            rb = [e for e in tr['events'] if e['ev'] == 'store-readback'][-1]
            cl_of = lambda e, k: [x for x in e['d'][k] if x['slot'] == lastp['d']['slot']][0]['id']
            check(cl_of(sc, 'items') == cl_of(rb, 'items') and rb['d']['matchesDraft'], 'trace: the draft sent to storage and the stored read back name the same copy')
            blob = await pg.evaluate("D2Trace.dump()")
            check('"T"' not in blob and 'token' not in blob.lower() and OWNER.split(':')[0] not in blob.replace('"snapItems"', ''), 'trace holds no token or owner id')
            r = await rec()
            check(r['rev'] == 2 and all(ids(r)[s] == (EXTRA[s]['B'], 'exact') for s in ALL), 'stored: revision 2 with copy B in every slot %s' % {s: ids(r)[s] for s in ALL if ids(r)[s][0] != EXTRA[s]['B']})
            if CLASS_PLUGS:
                cl = [x for x in r['items'] if x['slot'] == 'class'][0]
                check([p['hash'] for p in cl.get('plugs', [])] == [9101], 'the replaced copy does not inherit the old copy exotic perk plugs; the planned mod stays %s' % cl.get('plugs'))
                kn = [x for x in r['items'] if x['slot'] == 'kinetic'][0]
                check(kn.get('plugs') == [{'socket': 1, 'hash': 7777}], 'weapons: the perk plan is intent and stays with the other copy of the same weapon %s' % kn.get('plugs'))
                await reopen(False)
                card = await pg.evaluate("document.querySelector('[data-build=\"%s\"]').textContent" % bid)
                check('Spirit of the Stag' not in card and 'Spirit of the Star-Eater' not in card, 'the saved build card no longer lists the old copy perks as wanted')
            tag = lambda sl: 'copy ...' + EXTRA[sl]['B'][-4:]
            card2 = await pg.evaluate("document.querySelector('[data-build=\"%s\"]').textContent" % bid)
            check(all(tag(sl) in card2 for sl in SLOTS_A), 'the saved build card names which copy each armor slot holds (copy ...last four digits)')
            # card after navigation and after a browser reload
            for how in (False, True):
                await reopen(how)
                card = await pg.evaluate("document.querySelector('[data-build=\"%s\"]').innerHTML" % bid)
                await edit_open(); d = await draft_ids(); sh = await shown_ids(); await pg.wait_for_timeout(800); st = await stats_row()
                check(all(d[s] == EXTRA[s]['B'] for s in ALL) and all(sh[s] == str(EXTRA[s]['Bp']) for s in ALL), '%s: the Studio resolves copy B in every slot %s' % ('reload' if how else 'navigation', sh))
                check(st == stats1, '%s: planned stats use the replacement copies %s vs %s' % ('reload' if how else 'navigation', st, stats1))
                check(all((' ' + str(EXTRA[s]['Bp']) + '<') in card or ('>' + str(EXTRA[s]['Bp']) + '<') in card for s in ALL), '%s: the saved build card shows copy B power for every slot' % ('reload' if how else 'navigation'))
                await pg.click('#leCancel'); await pg.wait_for_function('!state.draft', timeout=8000)
            # ---- second replacement B -> C, one slot at a time, each saved on its own ----
            for n, s in enumerate(ALL):
                await reopen(n % 2 == 1); await edit_open(); await replace(s, EXTRA[s]['C'])
                await pg.click('#leUpdate'); await pg.wait_for_function('!state.draft', timeout=15000); await pg.wait_for_timeout(300)
                r = await rec(); got = ids(r)
                check(r['rev'] == 3 + n and got[s] == (EXTRA[s]['C'], 'exact') and all(got[t] == (EXTRA[t]['C'] if ALL.index(t) <= n else EXTRA[t]['B'], 'exact') for t in ALL), '%s: B -> C saved at revision %d, the other slots untouched %s' % (s, 3 + n, got))
            # ---- back to A through Save as New leaves the first build as it is ----
            await reopen(True); await edit_open(); before = await rec()
            for s in ALL: await replace(s, EXTRA[s]['A'])
            await pg.click('#leSaveNew'); await pg.wait_for_function('!state.draft', timeout=15000); await pg.wait_for_timeout(400)
            allr = [x for x in await pg.evaluate("Loadouts.store().list('%s')" % OWNER)]
            check(len(allr) == base_n + 2 and (await rec()) == before, 'Save as New keeps the edited build and adds one more')
            newr = [x for x in allr if x['id'] != bid and x['name'].startswith(NAME)][0]
            check(all(ids(newr)[s] == (EXTRA[s]['A'], 'exact') for s in ALL), 'the new build holds copy A in every slot')
        await scenario("VERNON PVP - Outbreak Perfected", {})
        # the build as the optimizer leaves it: pinned copies, the exotic, the optimizer choices and where it came from
        await scenario("VERNON PVP - Solipsism perks", {}, [{"socket": 3, "hash": 9101}, {"socket": 0, "hash": 9801}, {"socket": 1, "hash": 9802}])
        await scenario("VERNON PVP - optimized", {"pinned": [EXTRA[s]["A"] for s in SLOTS_A], "exotic": {"armor": find(EXTRA["class"]["A"])[1][1], "weapon": None},
            "optimizer": {"v": 1, "exoticPerks": [9101, 9102], "requiredMods": [9120], "order": ["Grenade", "Weapons"], "objective": "priority"},
            "provenance": {"source": "optimizer"}, "stats": {"targets": {"Grenade": {"min": 40, "priority": 1}}}})
        # ---- a build stored before this fix: copy B with the old copy's perk plugs. Nothing is rewritten on its own; the Studio
        # says so on the slot and removing them is a draft change that Save Changes then stores ----
        old = {"form": "owned", "name": "VERNON PVP - stored before the fix", "cls": 2, "account": {"membershipType": 3, "membershipId": "42"},
               "items": [{"slot": "class", "hash": find(EXTRA['class']['B'])[1][1], "id": EXTRA['class']['B'], "res": "exact", "equip": True,
                          "plugs": [{"socket": 3, "hash": 9101}, {"socket": 0, "hash": 9801}, {"socket": 1, "hash": 9802}]}]}
        await pg.evaluate("Loadouts.store().save('%s', Loadouts.normalize(%s), { mode: 'new' })" % (OWNER, json.dumps(old)))
        await pg.evaluate("loadBuilds(acctTicket()).then(() => render())")
        oid = [x for x in await pg.evaluate("Loadouts.store().list('%s')" % OWNER) if x['name'] == old['name']][0]['id']
        before = [x for x in await pg.evaluate("Loadouts.store().list('%s')" % OWNER) if x['id'] == oid][0]
        await pg.wait_for_selector('[data-build="%s"] [data-bact="edit"]' % oid); await pg.click('[data-build="%s"] [data-bact="edit"]' % oid); await pg.wait_for_selector('#ls-arm')
        await pg.wait_for_selector('[data-lsdropstale="class"]', timeout=15000)
        note = await pg.inner_text('#ls-arm .ls-stale')
        check('Spirit of the Stag' in note and 'does not have' in note, 'the Studio shows the planned perks this copy does not have %r' % note)
        check([x for x in await pg.evaluate("Loadouts.store().list('%s')" % OWNER) if x['id'] == oid][0] == before, 'nothing is changed in the stored build by showing it')
        await pg.click('[data-lsdropstale="class"]'); await pg.wait_for_timeout(300)
        dr = await pg.evaluate("state.draft.lo.items[0].plugs")
        check(dr == [{'socket': 3, 'hash': 9101}] and await pg.locator('[data-lsdropstale]').count() == 0, 'Remove from this draft keeps the planned mod and only changes the draft %s' % dr)
        check([x for x in await pg.evaluate("Loadouts.store().list('%s')" % OWNER) if x['id'] == oid][0] == before, 'the stored build is still unchanged before Save')
        await pg.click('#leUpdate'); await pg.wait_for_function('!state.draft', timeout=15000); await pg.wait_for_timeout(300)
        aft = [x for x in await pg.evaluate("Loadouts.store().list('%s')" % OWNER) if x['id'] == oid][0]
        check(aft['rev'] == 2 and aft['items'][0]['id'] == EXTRA['class']['B'] and aft['items'][0]['plugs'] == [{'socket': 3, 'hash': 9101}], 'Save Changes stores it: revision 2, same copy, mod only')
        check(not writes, 'no Bungie write %s' % writes[:2])
        await b.close()
    srv.shutdown()
    check(not perr, 'no page errors %s' % perr[:3])
    print('errors', errors)

asyncio.run(main())
