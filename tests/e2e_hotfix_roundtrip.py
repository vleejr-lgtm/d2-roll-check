"""05H production hotfix: the Loadout Studio -> Armor Optimizer -> Loadout Studio round trip, Update Current Build, Save as
New and Save as My Build. Fixtures only (tests/applylo_world.py), real http origin, no Bungie write (any /Actions/ request
fails the test), no in-game changes setting needed for any of it.
Covers: Open in optimizer keeps the Studio draft with its unsaved changes (no discard prompt), the Loadouts view shows the
way back, the source stays attached as a Studio draft (Back to Studio), an exotic changed through the visual picker, Use
This Armor (app dialog preview: exotic before -> after, armor, stats, power, save vs apply) puts armor, exotic, mods and goals
into the draft as one undoable edit and returns to the Studio; weapons, perks, subclass, fragments, artifact, fashion,
notes, tags and the unsaved name stay; save, close, reopen and a browser reload keep the exotic and the armor; a private
build: Update Current Build (revision 2, everything else kept) and Save as New (a full copy, new id); a template: Save as
My Build (your own build with exact copies, the template unchanged and still free of instance ids); results grouped as
Save plan / In game."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright

OWNER = 'B1:42'
ARM = {'helmet': '3101000000', 'arms': '3200000000', 'chest': '3300000000', 'legs': '3400000000', 'class': '3501000000'}
KEEP = {"notes": "keep these notes", "tags": ["raid", "pve"], "artifact": {"hash": 7001, "season": 26, "unlocked": [801, 802]}, "cosmetics": {"bySlot": {"helmet": [9500]}},
        "subclass": {"hash": 1001, "id": "SUBW", "plugs": [{"socket": 0, "hash": 5001}, {"socket": 1, "hash": 5002}, {"socket": 2, "hash": 5003}], "super": 5001, "aspects": [5002], "fragments": [5003]},
        "known": {"artifact": "manual", "cosmetics": "manual"}}
WEAP = [{"slot": "kinetic", "hash": 2001, "id": "K1", "res": "exact", "equip": True, "plugs": [{"socket": 1, "hash": 7777}]}, {"slot": "energy", "hash": 2002, "id": "E1", "res": "exact", "equip": True}]
BUILD = dict({"name": "Round trip", "cls": 2, "form": "owned", "account": {"membershipType": 3, "membershipId": "42"}, "provenance": {"source": "equipped"},
              "items": [{"slot": s, "hash": find(i)[1][1], "id": i, "res": "exact", "equip": True} for s, i in ARM.items()] + WEAP}, **KEEP)
TEMPLATE = dict({"name": "Imported template", "cls": 2, "form": "template", "provenance": {"source": "import-dim"},
                 "items": [{"slot": s, "hash": find(i)[1][1], "res": "definition", "equip": True} for s, i in ARM.items()] + [{"slot": "kinetic", "hash": 2001, "res": "definition", "equip": True}]}, **{k: v for k, v in KEEP.items() if k != 'subclass'})
STATE = {'reqs': [], 'comps': [], 'profiles': 0}

async def main():
    srv, BASE = localserver.start(); URL = BASE + 'loadouts.html'
    writes = []
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        base = make_route(STATE)
        async def route(rt):
            if '/Actions/' in rt.request.url: writes.append(rt.request.url); return await rt.abort()
            return await base(rt)
        await ctx.route('**/*', route)
        perr = []; pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e) + ' @ ' + (e.stack or '')[:300]))
        dlg = {'seen': [], 'answer': True}
        async def on_dialog(d): dlg['seen'].append(d.message); await (d.accept() if dlg['answer'] else d.dismiss())
        pg.on('dialog', on_dialog)
        recs = lambda: pg.evaluate("Loadouts.store().list('%s').then(l => JSON.parse(JSON.stringify(l)))" % OWNER)
        dr = lambda js: pg.evaluate("(() => { const lo = state.draft.lo; return " + js + "; })()")
        settled = "!OptView.busy() && OptView.opt().result && OptView.opt().result.sets && OptView.opt().result.sets.length"
        async def boot():
            await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
        # read only account (Allow In-Game Changes off): building, optimizing, updating and saving must all work without it
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('applyPerks','0'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await boot()
        for bd in (BUILD, TEMPLATE):
            await pg.evaluate("b => Loadouts.store().save('%s', Loadouts.normalize(b), { mode: 'new' })" % OWNER, bd)
        await pg.evaluate("loadBuilds(acctTicket()).then(() => render())")
        await pg.wait_for_selector('#loMine [data-bact="edit"]')
        bid = [r for r in await recs() if r['name'] == 'Round trip'][0]['id']
        tid = [r for r in await recs() if r['form'] == 'template'][0]['id']
        tpl0 = json.dumps([r for r in await recs() if r['id'] == tid][0], sort_keys=True)

        # ---- Studio -> Optimizer: the draft is kept ----
        await pg.click('[data-build="%s"] [data-bact="edit"]' % bid); await pg.wait_for_selector('#ls-arm')
        await pg.fill('#leName', 'Round trip (renamed, unsaved)'); await pg.evaluate("document.getElementById('leName').dispatchEvent(new Event('input', { bubbles: true }))")
        dlg['seen'].clear()
        await pg.click('#leOpt'); await pg.wait_for_function(settled, timeout=40000)
        held = await pg.evaluate("[!!state.draft, state.draft && state.draft.held, document.getElementById('loEditor').classList.contains('hidden'), OptView.opt().from.kind, !!document.getElementById('opBackStudio')]")
        check(held == [True, True, True, 'studio', True] and not dlg['seen'], 'Open in optimizer keeps the draft (no discard prompt), searches it as a Studio draft, offers Back to Studio %s %s' % (held, dlg['seen']))
        grp = await pg.evaluate("[...document.querySelectorAll('#opRes .op-set:not(.closest)')][0].querySelectorAll('.op-grp .op-grpl').length")
        check(grp == 2 and await pg.locator('#opRes [data-opuse="1"]').count() == 1, 'results show Use This Armor under Save plan, apart from the In game group')
        # Back to Studio, unchanged
        await pg.click('#opBackStudio'); await pg.wait_for_timeout(200)
        back = await pg.evaluate("[location.hash, document.getElementById('loEditor').classList.contains('hidden'), state.draft.lo.name]")
        check(back == ['#loadouts', False, 'Round trip (renamed, unsaved)'], 'Back to Studio returns to the same draft with its unsaved name %s' % back)
        # again, then change the exotic and use a result
        await pg.click('#leOpt'); await pg.wait_for_function(settled, timeout=40000)
        await pg.evaluate("location.hash = '#loadouts'"); await pg.wait_for_timeout(200)
        check(await pg.locator('#loStudioHeld #loStudioBack').count() == 1 and 'unsaved changes' in await pg.inner_text('#loStudioHeld'), 'the Loadouts view shows the waiting draft and the way back')
        await pg.evaluate("location.hash = '#optimizer'"); await pg.wait_for_selector('[data-opexpick]')
        old_exo = await dr("(lo.items.find(x => x.slot === 'chest' || x.slot === 'arms' || x.slot === 'helmet') || {}).hash")
        await pg.click('[data-opexpick]'); await pg.wait_for_selector('#opExoSheet .pk-o')
        fam = await pg.evaluate("[...document.querySelectorAll('#opExoSheet .pk-o')].map(o => o.dataset.pk).find(k => k.startsWith('h:'))")
        await pg.click('#opExoSheet [data-pk="%s"]' % fam); await pg.wait_for_timeout(300)
        if await pg.locator('#opExoSheet').count(): await pg.click('#opExoSheet [data-pk^="any:"]')
        exo = int(fam[2:])
        await pg.wait_for_function("OptView.settings().exotic.hash === %d && !OptView.busy() && OptView.opt().result && OptView.opt().result.sets.length && OptView.opt().result.sets[0].items.some(i => i.hash === %d)" % (exo, exo), timeout=40000)
        res = await pg.evaluate("OptView.opt().result.sets[0].items.map(x => [x.slot, x.id])")
        await pg.click('#opRes [data-opuse="1"]'); await pg.wait_for_selector('.uic')
        pv = await pg.inner_text('.uic-body')
        check('Exotic: ' in pv and '→' in pv and 'Armor:' in pv and 'Stats:' in pv and 'Average armor power' in pv and 'nothing is saved now' in pv, 'Use This Armor previews exotic, armor, stats and power, and says nothing is saved or sent (%s)' % pv[:160].replace('\n', ' / '))
        await pg.click('#uicOk'); await pg.wait_for_timeout(300)
        st = await pg.evaluate("[location.hash, document.getElementById('loEditor').classList.contains('hidden'), state.draft.held]")
        armor = await dr("lo.items.filter(x => ['helmet','arms','chest','legs','class'].includes(x.slot)).map(x => [x.slot, x.id])")
        kept = await dr("({ name: lo.name, notes: lo.notes, tags: lo.tags, art: lo.artifact, cos: lo.cosmetics, sup: lo.subclass.super, fr: lo.subclass.fragments, k: lo.items.find(x => x.slot === 'kinetic'), exo: lo.exotic.armor })")
        check(st == ['#loadouts', False, False] and sorted(armor) == sorted(res), 'back in the Studio with the result armor %s' % st)
        check(kept['exo'] == exo and kept['name'] == 'Round trip (renamed, unsaved)' and kept['notes'] == 'keep these notes' and kept['tags'] == ['raid', 'pve'] and kept['art']['unlocked'] == [801, 802] and kept['cos'] == {'bySlot': {'helmet': [9500]}} and kept['sup'] == 5001 and kept['fr'] == [5003] and kept['k']['id'] == 'K1' and kept['k']['plugs'] == [{'socket': 1, 'hash': 7777}],
              'the chosen exotic is in; the unsaved name, notes, tags, artifact, fashion, subclass, fragments, weapon and its perk plan are kept %s' % json.dumps(kept)[:240])
        await pg.click('#leUndo'); await pg.wait_for_timeout(150)
        check(sorted(await dr("lo.items.filter(x => ['helmet','arms','chest','legs','class'].includes(x.slot)).map(x => [x.slot, x.id])")) == sorted([[s, i] for s, i in ARM.items()]), 'one Undo takes the whole result back')
        await pg.click('#leRedo'); await pg.wait_for_timeout(150)
        # save as new, close, reopen, reload
        await pg.click('#leSaveNew'); await pg.wait_for_function("!state.draft", timeout=15000)
        saved = [r for r in await recs() if r['name'] == 'Round trip (renamed, unsaved)'][0]
        check(saved['exotic']['armor'] == exo and sorted([x['slot'], x['id']] for x in saved['items'] if x['slot'] in ARM) == sorted(res) and saved['notes'] == 'keep these notes', 'saved: exotic and armor persist with the rest')
        await boot()
        again = [r for r in await recs() if r['id'] == saved['id']][0]
        await pg.click('[data-build="%s"] [data-bact="edit"]' % saved['id']); await pg.wait_for_selector('#ls-arm')
        ro = await dr("[lo.exotic.armor, lo.items.filter(x => ['helmet','arms','chest','legs','class'].includes(x.slot)).map(x => x.id).sort()]")
        check(again['exotic']['armor'] == exo and ro[0] == exo and ro[1] == sorted(i for _, i in res), 'after a browser reload and reopening, the exotic and the armor are the same')
        await pg.evaluate("closeEditor(true)")

        # ---- private build: Update Current Build, Save as New ----
        await pg.click('[data-build="%s"] [data-bact="opt"]' % bid); await pg.wait_for_function(settled, timeout=40000)
        check(await pg.evaluate("OptView.opt().from.kind") == 'private' and await pg.locator('#opRes [data-opupd="1"]').count() == 1, 'a private build offers Update Current Build')
        dlg['seen'].clear(); dlg['answer'] = True
        await pg.click('#opRes [data-opupd="1"]'); await pg.wait_for_function("state.draft && state.draft.proposal", timeout=15000); await pg.wait_for_timeout(300)
        prop = await pg.inner_text('#loEditBox .ls-prop')
        await pg.click('#leUpdate'); await pg.wait_for_function("!state.draft", timeout=15000); await pg.wait_for_timeout(300)
        up = [r for r in await recs() if r['id'] == bid][0]
        check(up['rev'] == 2 and up['notes'] == 'keep these notes' and up['artifact']['unlocked'] == [801, 802] and up['cosmetics'] == {'bySlot': {'helmet': [9500]}} and up['subclass']['super'] == 5001 and [x for x in up['items'] if x['slot'] == 'kinetic'][0]['plugs'] == [{'socket': 1, 'hash': 7777}],
              'Update Current Build: revision 2, everything but the armor kept')
        check('Exotic: ' in prop and 'nothing' in prop.lower(), 'its preview names the exotic and says it is a plan, not a change in game %r' % prop[:200])
        await pg.evaluate("location.hash = '#loadouts'"); await pg.wait_for_timeout(200)
        await pg.click('[data-build="%s"] [data-bact="opt"]' % bid); await pg.wait_for_function(settled, timeout=40000)
        await pg.click('#opRes [data-opsave="1"]'); await pg.wait_for_selector('#ls-arm')
        cp = await dr("({ id: lo.id, name: lo.name, notes: lo.notes, art: lo.artifact, k: lo.items.find(x => x.slot === 'kinetic').id })")
        check(cp['id'] != bid and cp['name'].endswith('- Optimized') and cp['notes'] == 'keep these notes' and cp['art']['unlocked'] == [801, 802] and cp['k'] == 'K1', 'Save as New: a full copy with a new id, opened in the Studio %s' % cp['name'])
        await pg.evaluate("closeEditor(true)")

        # ---- template: Save as My Build ----
        await pg.evaluate("location.hash = '#loadouts'"); await pg.wait_for_timeout(200)
        await pg.click('[data-build="%s"] [data-bact="opt"]' % tid); await pg.wait_for_function(settled, timeout=40000)
        check(await pg.locator('#opRes [data-opupd]').count() == 0 and 'Save as My Build' in await pg.inner_text('#opRes [data-opsave="1"]'), 'a template offers Save as My Build, never an update')
        await pg.click('#opRes [data-opsave="1"]'); await pg.wait_for_selector('#ls-arm')
        mine = await dr("({ form: lo.form, acct: lo.account && lo.account.membershipId, armor: lo.items.filter(x => ['helmet','arms','chest','legs','class'].includes(x.slot)).map(x => [x.res, !!x.id]), notes: lo.notes, art: lo.artifact.unlocked })")
        check(mine['form'] == 'owned' and mine['acct'] == '42' and all(x == ['exact', True] for x in mine['armor']) and mine['notes'] == 'keep these notes' and mine['art'] == [801, 802], 'Save as My Build: your own build, exact armor copies, the template\'s notes and artifact kept %s' % mine)
        await pg.click('#leSaveNew'); await pg.wait_for_function("!state.draft", timeout=15000)
        tpl1 = json.dumps([r for r in await recs() if r['id'] == tid][0], sort_keys=True)
        port = await pg.evaluate("(() => { const t = state.builds.find(b => b.id === '%s'); return JSON.stringify(LoadoutIO.portable(t, {})); })()" % tid)
        check(tpl1 == tpl0 and '3101000000' not in port and '"42"' not in port, 'the template is unchanged and its portable export has no instance or account id')

        # ---- no setting, no writes ----
        ro = await pg.evaluate("[gameChanges('%s'), localStorage.getItem('applyPerks'), ApplyLoadout.enabled(localStorage, '%s'), GameLoadouts.enabled(localStorage, '%s')]" % (OWNER, OWNER, OWNER))
        check(ro == [False, '0', False, False], 'the whole round trip, updates and saves ran with Allow In-Game Changes off (read only) %s' % ro)
        check(not writes, 'no Bungie write at any point %s' % writes[:2])
        await b.close()
    srv.shutdown()
    check(not perr, 'no page errors %s' % perr[:3])
    print('errors', errors)

asyncio.run(main())
