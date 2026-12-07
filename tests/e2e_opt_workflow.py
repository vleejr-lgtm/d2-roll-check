"""Task 05E integration fix for 05D: the Loadout -> Armor Optimizer -> Loadout workflow (optimizerview.js). Fixtures
only (tests/applylo_world.py), page from a real http origin.
Covers: Optimize on a saved build carries its id, revision, class, source and whole structure (weapons, subclass,
exotic, required mods, stat targets) and never reads its notes; the build's own stats shown apart from Equipped now;
results compared with the build; Show only improved builds (strict improvement over the build); Compare loadout;
Update loadout (confirmation, revision check, weapons / subclass / name / notes kept); a stale revision refused; Save
as new keeps the original and the build's weapons and subclass; an imported template (DIM link through the Import
dialog) is resolved against exact copies, never updated and never turned into exact references silently; Apply on a
result opens the 05E pipeline with the result checked again; account switch drops the source build; no item action."""
import json, asyncio, os, sys, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright

OWNER = 'B1:42'
ARM = {'helmet': '3100000000', 'arms': '3200000000', 'chest': '3300000000', 'legs': '3400000000', 'class': '3501000000'}   # Warlock, equipped
BUILD = {"id": "lo_wf_1", "name": "Base Warlock", "cls": 2, "form": "owned", "account": {"membershipType": 3, "membershipId": "42"}, "notes": "Grenade 200 exotic Fake Exotic, ignore notes",
         "items": [{"slot": s, "hash": find(i)[1][1], "id": i, "res": "exact", "equip": True} for s, i in ARM.items()] +
                  [{"slot": "kinetic", "hash": 2001, "id": "K1", "res": "exact", "equip": True}, {"slot": "energy", "hash": 2002, "id": "E1", "res": "exact", "equip": True}, {"slot": "power", "hash": 2003, "id": "P1", "res": "exact", "equip": True}],
         "subclass": {"hash": 1001, "id": "SUBW", "super": 5001, "aspects": [5002], "fragments": [5003]},
         "mods": [9101, 9120], "stats": {"targets": {"Grenade": {"min": 60, "priority": 1}, "Weapons": {"priority": 2}}}, "provenance": {"source": "equipped"}}
STATE = {'reqs': [], 'comps': [], 'profiles': 0}

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        await ctx.route('**/*', make_route(STATE))
        perr = []
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))
        dialogs = {'answer': True, 'seen': []}
        async def on_dialog(dg): dialogs['seen'].append(dg.message); await (dg.accept() if dialogs['answer'] else dg.dismiss())
        pg.on('dialog', on_dialog)
        builds = lambda: pg.evaluate("(state.builds || []).map(b => ({ id: b.id, name: b.name, rev: b.rev, form: b.form, items: b.items.map(x => [x.slot, x.id, x.res]), sub: b.subclass && b.subclass.id, notes: b.notes }))")

        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('applyPerks','0'); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=20000)
        await pg.evaluate("Loadouts.store().save('%s', Loadouts.normalize(%s), { mode: 'new' }).then(() => loadBuilds(acctTicket())).then(() => render())" % (OWNER, json.dumps(BUILD)))
        await pg.wait_for_selector('#loMine [data-bact="opt"]')
        BID = (await builds())[0]['id']

        # ---- Optimize on the saved build ----
        await pg.click('#loMine [data-bact="opt"]')
        try: await pg.wait_for_selector('#opGo', timeout=20000)
        except Exception: print('DEBUG', perr, await pg.evaluate("document.getElementById('loOptimizer').className + ' | ' + document.getElementById('loOptimizer').innerText.slice(0, 300) + ' | ' + JSON.stringify([OptView.opt().loading, OptView.opt().loadErr, state.scanning, state.statsAsked, state.wantStats, !!state.snap])"), STATE['comps']); raise
        await pg.wait_for_function("OptView.opt().items && OptView.opt().from && !OptView.opt().from.modsPending", timeout=30000)
        f = await pg.evaluate("(() => { const f = OptView.opt().from; return { id: f.id, rev: f.rev, cls: f.cls, source: f.source, w: f.build.items.filter(x => ['kinetic','energy','power'].includes(x.slot)).map(x => x.id), sub: f.build.subclass.id, req: OptView.settings().requiredMods, exo: OptView.settings().exotic, gmin: OptView.settings().stats.Grenade.min, notes: f.notes } })()")
        check(f['id'] == BID and f['rev'] == 1 and f['cls'] == 2 and f['source'] == 'equipped', 'source build id, revision, class and source carried %s' % {k: f[k] for k in ('id', 'rev', 'cls', 'source')})
        check(f['w'] == ['K1', 'E1', 'P1'] and f['sub'] == 'SUBW', 'whole structure: weapons and subclass')
        check(f['req'] == [9120], 'utility mod kept as required, the stat mod left to automatic mods %s' % f['req'])
        check(f['gmin'] == 60 and f['exo']['mode'] != 'hash', 'stat targets from structured data; nothing read from the notes (no 200, no exotic from text) %s' % f)
        base = await pg.inner_text('#opBase'); eq = await pg.inner_text('#opEq')
        check('Original build' in base and 'Base Warlock' in base and 'Total' in base and 'Equipped now' in eq and 'Original build' not in eq, 'build stats shown apart from equipped stats')
        # 05F: Optimize on a card searches once on its own (no second click); nothing else runs on its own
        await pg.wait_for_function("!OptView.busy() && OptView.opt().result && OptView.opt().result.sets", timeout=40000)
        check(await pg.evaluate("OptView.opt().autoOnce") is False, 'one search ran on its own after Optimize on the card')
        # 05J timing (owner finding F): total time to a usable optimizer is split into phases and never reported as the search time alone
        pf = await pg.evaluate("OptPerf.report()")
        need = ['inventoryMs', 'manifestMs', 'defsMs', 'ingestMs', 'search_prepareMs', 'search_workerStartMs', 'search_computeMs', 'renderMs', 'at_itemsReady', 'at_usable']
        check(all(k in pf for k in need) and 'defsNet' in pf, 'OptPerf records every phase: inventory, manifest, definitions, ingest, prepare, worker start, compute, render, time to usable (%s)' % sorted(pf))
        check(pf['at_usable'] >= pf['search_computeMs'] and all(isinstance(v, (int, float, bool)) for v in pf.values()), 'time to usable is the whole path, not the computation (usable %s ms, compute %s ms), numbers only' % (pf['at_usable'], pf['search_computeMs']))

        # ---- results against the build, improved filter, compare ----
        txt = await pg.inner_text('#loOptimizer')
        check('Differences are against the original build' in txt, 'results compared with the build')
        n_all = await pg.locator('#opRes .op-set:not(.closest)').count()
        await pg.check('#opImproved'); await pg.wait_for_timeout(200)
        imp = await pg.evaluate("""(() => { const be = OptView.evalBuild(OptView.opt().from.base.lo), s = OptView.settings(); return [...document.querySelectorAll('#opRes .op-set:not(.closest)')].map(el => { const r = +el.dataset.opset.slice(1); const set = OptView.opt().result.sets.find(x => x.rank === r); return OptView.improved(set, be, s); }); })()""")
        lbl = await pg.inner_text('label:has(#opImproved)')
        check(all(imp) and len(imp) <= n_all and 'Show only improved builds' in lbl, 'improved filter shows only strict improvements over the build (%d of %d) %s' % (len(imp), n_all, lbl))
        await pg.uncheck('#opImproved'); await pg.wait_for_timeout(200)
        await pg.click('#opRes [data-opcmpb="1"]'); await pg.wait_for_selector('#opCmp')
        await pg.screenshot(path='/home/claude/tests/optwf_baseline.png')
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
        ov = await pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        check(ov <= 1, 'phone: optimizer with the build baseline has no horizontal overflow (%d)' % ov)
        await pg.screenshot(path='/home/claude/tests/optwf_baseline_mobile.png')
        await pg.set_viewport_size({'width': 1440, 'height': 1000}); await pg.wait_for_timeout(200)
        check('Original build' in await pg.inner_text('#opCmp'), 'Compare original: result against the original build')
        acts = await pg.eval_on_selector_all('#opRes .op-set:not(.closest) .lo-acts button', 'e=>e.map(x=>x.textContent)')
        check(all(a in acts for a in ('Compare original', 'Compare equipped', 'Update Current Build', 'Save as New', 'Apply')), 'actions on a result from a build %s' % sorted(set(acts)))

        # ---- Update loadout (05L): an unsaved Studio draft, saved only by Update Current Build; revision, everything else kept ----
        async def propose():
            await pg.click('#opRes [data-opupd="1"]'); await pg.wait_for_function("state.draft && state.draft.proposal", timeout=15000); await pg.wait_for_timeout(300)
        n0 = len(dialogs['seen'])
        await propose()
        check((await builds())[0]['rev'] == 1 and len(dialogs['seen']) == n0, 'Update opens a draft: nothing saved, no native dialog')
        dialogs['answer'] = False; await pg.click('#leCancel'); await pg.wait_for_timeout(300)
        dialogs['answer'] = True; await pg.click('#leCancel'); await pg.wait_for_function('!state.draft', timeout=8000)
        check((await builds())[0]['rev'] == 1, 'Update cancelled: nothing saved')
        res_ids = await pg.evaluate("OptView.opt().result.sets.find(x => x.rank === 1).items.map(x => [x.slot, x.id])")
        await propose()
        pv = await pg.inner_text('#loEditBox .ls-prop'); pt = await pg.inner_text('#leTitle')
        await pg.click('#leUpdate'); await pg.wait_for_function('!state.draft', timeout=15000); await pg.wait_for_timeout(500)
        bl = await builds(); bd = bl[0]
        check('revision 1' in pt and 'subclass and fragments, artifact, fashion, name, notes and tags stay' in pv and 'Exotic: ' in pv and 'Armor:' in pv and 'Stats:' in pv and 'Average armor power' in pv and 'nothing is saved until' in pv.lower(), 'the proposal previews old and new armor, stats and power; nothing saved until Update Current Build %r' % pv[:120])
        arm = {x[0]: x[1] for x in bd['items'] if x[0] in ARM}
        check(bd['rev'] == 2 and arm == dict(res_ids), 'updated to revision 2 with the result armor %s' % bd['items'])
        check([x[1] for x in bd['items'] if x[0] in ('kinetic', 'energy', 'power')] == ['K1', 'E1', 'P1'] and bd['sub'] == 'SUBW' and bd['name'] == 'Base Warlock' and bd['notes'] == BUILD['notes'], 'weapons, subclass, name and notes kept')
        check(await pg.evaluate("OptView.opt().from.rev") == 2, 'the optimizer follows the new revision')
        # stale revision: another tab saves revision 3
        await pg.evaluate("Loadouts.store().list('%s').then(l => { const x = l.find(b => b.id === '%s'); x.name = 'Renamed elsewhere'; return Loadouts.store().save('%s', x, { mode: 'update', baseRev: x.rev }); }).then(() => loadBuilds(acctTicket()))" % (OWNER, BID, OWNER))
        n_seen = len(dialogs['seen'])
        await pg.click('#opRes [data-opupd="1"]'); await pg.wait_for_timeout(500)
        bl = await builds()
        check(not await pg.evaluate('!!state.draft') and bl[0]['rev'] == 3 and bl[0]['name'] == 'Renamed elsewhere' and len(dialogs['seen']) == n_seen and 'changed since you opened it' in await pg.inner_text('#status'), 'stale revision refused without asking, nothing overwritten')

        # ---- Save as new keeps the original and the build's weapons and subclass ----
        await pg.click('#opRes [data-opsave="1"]'); await pg.wait_for_selector('#leName')
        dr = await pg.evaluate("(() => { const d = state.draft.lo; return { name: d.name, w: d.items.filter(x => ['kinetic','energy','power'].includes(x.slot)).map(x => [x.id, x.res]), sub: d.subclass && d.subclass.id, base: state.draft.base } })()")
        check(dr['w'] == [['K1', 'exact'], ['E1', 'exact'], ['P1', 'exact']] and dr['sub'] == 'SUBW' and dr['base'] is None and dr['name'] == 'Base Warlock - Optimized', 'Save as new: a new draft with the build\'s weapons and subclass %s' % dr)
        pp = await pg.evaluate("(() => { const set = OptView.opt().result.sets.find(x => x.rank === 1); const want = (set.placement || []).map(p => p.slot + ':' + p.hash).sort(); const got = state.draft.lo.items.flatMap(x => (x.plugs || []).map(p => x.slot + ':' + p.hash + ':' + p.socket)).sort(); return [want, got]; })()")
        check([w + ':None' for w in pp[0]] == [g.replace(':null', ':None') for g in pp[1]], 'placed stat mods kept per piece (no socket index: Apply picks the socket of that category) %s' % pp)
        await pg.click('#leSaveNew'); await pg.wait_for_timeout(700)
        bl = await builds()
        check(len(bl) == 2 and any(x['id'] == BID and x['rev'] == 3 for x in bl), 'original build unchanged (revision 3), new one added')

        rc = await pg.evaluate("(() => { const all = OptView.opt().result.sets; const ok = all.filter(x => x.status !== 'theoretical' && !x.items.some(i => i.tuningChange)); const tu = all.filter(x => x.items.some(i => i.tuningChange)); return { ok: ok.map(x => OptView.resultCheck(x).ok), tune: tu.map(x => OptView.resultCheck(x).ok), n: all.length }; })()")
        check(rc['ok'] and all(rc['ok']), 'results needing only mods pass the check again (same pieces, same totals) %s' % rc)
        check(all(not x for x in rc['tune']), 'results needing a tuning change are refused (tuning is manual) %s' % rc['tune'])
        bad = await pg.evaluate("(() => { const set = JSON.parse(JSON.stringify(OptView.opt().result.sets[0])); set.status = 'ready'; set.stats.Weapons.total += 7; return OptView.resultCheck(set); })()")
        check(not bad['ok'] and 'stats differ' in bad['why'], 'a result whose totals do not match the pieces is refused %s' % bad['why'])
        hy = await pg.evaluate("(() => { const a = JSON.parse(JSON.stringify(OptView.opt().result.sets[0])), b = JSON.parse(JSON.stringify(a)); a.status = 'theoretical'; a.why = ['assumes upgrades you have not made: masterwork']; b.items[0].tuningChange = true; return [OptView.resultCheck(a), OptView.resultCheck(b)]; })()")
        check(not hy[0]['ok'] and 'theoretical' in hy[0]['why'] and not hy[1]['ok'] and 'tuning change' in hy[1]['why'], 'hypothetical results (theoretical, or needing a tuning change) cannot be applied %s' % [h['why'][:60] for h in hy])
        # ---- Apply on a result: the 05E pipeline, the result checked again ----
        await pg.click('#opRes [data-opapply="1"]'); await pg.wait_for_selector('#laReview')
        await pg.click('#laReview'); await pg.wait_for_selector('#laSteps', timeout=20000)
        info = await pg.evaluate("(() => { const p = state.ap.plan; return { r: p.readiness, issues: p.issues, kinds: p.steps.map(s => s.kind + ':' + s.slot + ':' + s.status) } })()")
        print(info)
        check(any(k.startswith('equip:') for k in info['kinds']) or any(k.endswith(':unchanged') for k in info['kinds']), 'apply plan built from the result %s' % info['kinds'][:6])
        check(all('kinetic' not in k or 'unchanged' in k for k in info['kinds']), 'the build\'s weapons are kept (already equipped: no change)')
        st1 = await pg.evaluate("OptView.opt().result.sets.find(x => x.rank === 1).status")
        cr = await pg.evaluate("state.ap.plan.canRun")
        rc1 = await pg.evaluate("OptView.resultCheck(OptView.opt().result.sets.find(x => x.rank === 1)).ok")
        check(rc1 == cr and st1 != 'theoretical' and (cr or info['issues']), 'Apply of a result follows its check again (%s, check %s, canRun %s)' % (st1, rc1, cr))
        check(await pg.is_visible('#laOff') and await pg.is_disabled('#laGo'), 'opt-in off: plan only, nothing sendable')
        await pg.click('#laClose')

        # ---- a DIM import: a template, never updated, never silently exact ----
        dim = {"name": "DIM Warlock", "classType": 2, "equipped": [{"hash": find(ARM['helmet'])[1][1]}, {"hash": find('3201000000')[1][1]}, {"hash": 2001}], "unequipped": [],
               "parameters": {"statConstraints": [{"statHash": STATH['Super'], "minStat": 50, "maxStat": 200}]}}
        await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loImportBtn', timeout=20000)
        await pg.click('#loImportBtn'); await pg.wait_for_selector('#liText')
        await pg.fill('#liText', 'https://app.destinyitemmanager.com/loadouts?loadout=' + urllib.parse.quote(json.dumps(dim))); await pg.click('#liRead')
        await pg.wait_for_selector('#liEntries .li-ent', timeout=10000); await pg.click('#liSave'); await pg.wait_for_timeout(700)
        bl = await builds(); t = [x for x in bl if x['form'] == 'template']
        check(len(t) == 1 and all(x[1] is None for x in t[0]['items']), 'DIM link saved as a template %s' % [x['form'] for x in bl])
        await pg.click('#loImported [data-bact="opt"]'); await pg.wait_for_selector('#opGo', timeout=20000)
        await pg.wait_for_function("OptView.opt().items && OptView.opt().from", timeout=30000)
        fb = await pg.evaluate("(() => { const f = OptView.opt().from; return { form: f.form, ids: f.base.ids, un: f.base.unresolved, smin: OptView.settings().stats.Super.min } })()")
        check(fb['form'] == 'template' and fb['ids'].get('helmet') == ARM['helmet'] and fb['ids'].get('arms') == '3201000000' and fb['smin'] == 50, 'template resolved to the only copy you own of each item; DIM stat goal loaded %s' % fb)
        check(any(u['slot'] == 'kinetic' and len(u['cands']) == 2 for u in fb['un']), 'two Fatebringers: kinetic stays unresolved (never guessed) %s' % [(u['slot'], u['reason']) for u in fb['un']])
        base = await pg.inner_text('#opBase')
        check('Imported template' in base and 'Stats not calculated' in base and 'Total' not in base, 'template missing armor: no made up totals for the build %s' % base[:160])
        await pg.wait_for_function("!OptView.busy() && OptView.opt().result && OptView.opt().result.sets", timeout=40000)
        check(await pg.locator('#opRes [data-opupd]').count() == 0 and 'Save as My Build' in await pg.inner_text('#opRes [data-opsave="1"]'), 'template: no Update, Save as My Build only')
        check(await pg.locator('#opImproved').count() == 0 and 'Differences are against what is equipped' in await pg.inner_text('#loOptimizer'), 'no build totals: no improved filter, differences against equipped')
        n_b = len(await builds())
        await pg.click('#opRes [data-opsave="1"]'); await pg.wait_for_selector('#leName')
        dw = await pg.evaluate("state.draft.lo.items.filter(x => x.slot === 'kinetic').map(x => [x.id, x.res])")
        check(dw == [[None, 'definition']], 'template weapon kept as a definition, not turned into an exact copy %s' % dw)
        await pg.evaluate("closeEditor(true)")
        check(len(await builds()) == n_b, 'nothing saved without pressing Save')

        # ---- account switch drops the source build ----
        W['acct'] = 'B'
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T2',exp:Date.now()+3600e3,bnetId:'B2'})); accountReset('test')")
        await pg.wait_for_timeout(500)
        check(await pg.evaluate("OptView.opt().from") is None, 'account switch: the source build is dropped')
        W['acct'] = 'A'

        check(not W['actions'], 'no item action request in the whole workflow')
        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
