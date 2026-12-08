"""Task 05F production fixes: the Armor Optimizer opened from a build (optimizerview.js). Fixtures only
(tests/applylo_world.py, a second copy of one Warlock helmet added), page from a real http origin, no live mutation.
Covers: one click Optimize searches on its own (no second click); Auto optimize debounces settings changes to one search
and manual mode runs nothing until Optimize; a class switch or account switch during a search never adopts its result;
stale results (settings changed, inventory read again) are named and cannot be applied; the Original build card (icons,
resolution, its own stats from its own copies, mods and fragments, never what is equipped); the imported mod count
reconciled (kept, duplicates, automatic stat mods, unreadable, unsupported); an imported DIM template with two copies
of an item is never resolved for you: the copy picker (search, power, tier, stats, location, keyboard), template
optimization labelled, comparison and improved filter only with a valid baseline; Update Current Build (preview,
confirmation, cancelled, save failure, cross-tab conflict at commit, account switch at commit, fields and mod placements
kept, unreadable mods kept, protection after the write); Save as New (new id, editable name, original byte for byte,
one record from a double click); Save as My Build for a template (template unchanged); Apply only for fresh, non
theoretical results (Review plan otherwise); power filter and warnings; desktop, tablet and phone widths."""
import json, asyncio, os, sys, urllib.parse, copy
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright
import _paths

# a second copy of the Warlock helmet 42001 (the first is in the vault), so a DIM template naming 42001 is ambiguous
DUP, ORIG = '3101000099', '3101000000'
for dct in (inst, stats304, sockets, reus):
    if ORIG in dct: dct[DUP] = copy.deepcopy(dct[ORIG])
inst[DUP]['primaryStat'] = {"value": 548}
_o = [a for a in ARMOR if a[0] == ORIG][0]; ARMOR.append([DUP, _o[1], _o[2], _o[3], 'inv', _o[5], _o[6]])
OWNER = 'B1:42'
ARM = {'helmet': ORIG, 'arms': '3200000000', 'chest': '3300000000', 'legs': '3400000000', 'class': '3501000000'}   # helmet not equipped
MODS = [9101, 9120, 9120, 5003, 99999999]   # a stat mod, a utility mod twice, a fragment (not an armor mod), an unknown plug
BUILD = {"id": "lo_src_1", "name": "VERNON PVP - Fixture", "cls": 2, "form": "owned", "account": {"membershipType": 3, "membershipId": "42"}, "notes": "keep these notes",
         "items": [{"slot": s, "hash": find(i)[1][1], "id": i, "res": "exact", "equip": True} for s, i in ARM.items()] +
                  [{"slot": "kinetic", "hash": 2001, "id": "K1", "res": "exact", "equip": True}, {"slot": "energy", "hash": 2002, "id": "E1", "res": "exact", "equip": True}, {"slot": "power", "hash": 2003, "id": "P1", "res": "exact", "equip": True}],
         "subclass": {"hash": 1001, "id": "SUBW", "super": 5001, "aspects": [5002], "fragments": [5003]},
         "mods": MODS, "stats": {"targets": {"Grenade": {"min": 40, "priority": 1}}}, "provenance": {"source": "equipped"}}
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
        pg2 = await ctx.new_page()
        D = {'answer': True, 'seen': [], 'before': None}
        async def on_dialog(dg):
            D['seen'].append(dg.message)
            if D['before']: f = D['before']; D['before'] = None; await f()
            await (dg.accept() if D['answer'] else dg.dismiss())
        pg.on('dialog', on_dialog)
        recs = lambda: pg.evaluate("Loadouts.store().list('%s').then(l => l.map(b => JSON.parse(JSON.stringify(b))))" % OWNER)
        rec = lambda bid: pg.evaluate("Loadouts.store().list('%s').then(l => JSON.stringify(l.find(b => b.id === '%s') || null))" % (OWNER, bid))
        runs = lambda: pg.evaluate("window.__runs || 0")
        settled = "!OptView.busy() && OptView.opt().result && OptView.opt().result.sets"
        async def settle(ms=40000): await pg.wait_for_function(settled, timeout=ms)
        async def mins(v): await pg.evaluate("v => { const i = document.querySelector('[data-opmin=\"Grenade\"]'); i.value = v; i.dispatchEvent(new Event('change', { bubbles: true })); }", v)
        async def setsel(i, v): await pg.evaluate("([i, v]) => { const e = document.getElementById(i); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }", [i, v])
        labels = lambda: pg.eval_on_selector_all('#opRes .op-set:not(.closest) [data-opapply]', 'e => e.map(x => x.textContent)')

        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=20000)
        await pg.evaluate("Loadouts.store().save('%s', Loadouts.normalize(%s), { mode: 'new' }).then(() => loadBuilds(acctTicket())).then(() => render())" % (OWNER, json.dumps(BUILD)))
        await pg.wait_for_selector('#loMine [data-bact="opt"]')
        BID = (await recs())[0]['id']
        await pg.evaluate("(() => { window.__runs = 0; if (window.__wrapped) return; window.__wrapped = 1; const r = ArmorOptimizer.run; ArmorOptimizer.run = function(){ window.__runs++; return r.apply(this, arguments); }; })()")

        # ---- one click: Optimize on the card searches on its own ----
        await pg.click('#loMine [data-bact="opt"]')
        await settle()
        check(await runs() == 1 and await pg.locator('#opRes .op-set').count() > 0, 'one click: hydrated and searched once with no Optimize click (%d runs)' % await runs())
        f = await pg.evaluate("(() => { const f = OptView.opt().from; return { id: f.id, rev: f.rev, kind: f.kind, cls: f.cls, ids: f.base.ids, un: f.base.unresolved.length } })()")
        check(f['id'] == BID and f['kind'] == 'private' and f['cls'] == 2 and f['ids'].get('helmet') == ORIG and f['un'] == 0, 'source id, type, revision, class kept; exact copies resolved %s' % f)
        base = await pg.inner_text('#opBase')
        icons = await pg.locator('#opBase .op-bgear .lt img').count()
        check('Original build' in base and 'Private build' in base and icons >= 8 and await pg.locator('#opBase .op-sub').count() == 1, 'Original build card: weapons, armor and subclass with Bungie icons (%d)' % icons)
        bs = await pg.evaluate("(() => { const r = OptView.baseEval(), e = OptView.opt().equippedSets.w1; return { b: r && r.stats && Object.fromEntries(Object.entries(r.stats).map(([k, v]) => [k, v.total])), e: e && Object.fromEntries(Object.entries(e.stats).map(([k, v]) => [k, v.total])), fr: r && r.fragsW } })()")
        check(bs['b'] and bs['b'] != bs['e'] and 'build' in (bs['fr'] or ''), 'original stats from the build\'s own copies and fragments, not what is equipped %s' % bs)
        check('Equipped now' in await pg.inner_text('#opEq') and 'Optimized results' in await pg.inner_text('#opRes'), 'Original build, Equipped now and Optimized results shown apart')
        mr = await pg.evaluate("(() => { const m = OptView.modReport(OptView.opt().from); return { t: m.total, k: m.kept, a: m.auto, u: m.unread, s: m.unsupported, d: m.dropped, dup: m.dup, keep: m.keep, req: OptView.settings().requiredMods } })()")
        check(mr['t'] == len(MODS) and mr['k'] + mr['a'] + mr['u'] + mr['s'] + mr['d'] == mr['t'], 'imported mod count reconciled: every listed mod accounted for %s' % mr)
        check(mr['k'] == 2 and mr['req'].count(9120) == 2 and mr['dup'] == 1 and mr['a'] == 1, 'duplicates kept as required (two copies), the stat mod left to automatic mods %s' % mr)
        check(5003 in mr['keep'] and 99999999 in mr['keep'], 'unsupported and unreadable mods kept for saving, never searched %s' % mr['keep'])
        ov = await pg.evaluate("(() => { const s = OptView.settings(), keep = s.requiredMods.slice(); s.requiredMods = Array(15).fill(9120); OptView.opt().s = BuildOpt.normalizeSettings(s); const m = OptView.modReport({ build: { mods: Array(17).fill(9120).concat([9101]) } }); s.requiredMods = keep; OptView.opt().s = BuildOpt.normalizeSettings(s); return { t: m.total, k: m.kept, o: m.over, a: m.auto, keep: m.keep.length } })()")
        check(ov == {'t': 18, 'k': 15, 'o': 2, 'a': 1, 'keep': 2}, 'over the 15 limit: counted as over and kept for saving, never discarded %s' % ov)
        check(await pg.locator('#opImproved').count() == 1 and await pg.locator('#opRes .op-trade').count() > 0, 'valid baseline: Show only improved builds and trade-offs against the original')

        # ---- Auto optimize: debounced, one search for a burst of changes ----
        n0 = await runs()
        for v in ('10', '20', '30'): await mins(v); await pg.wait_for_timeout(60)
        await pg.wait_for_timeout(1200); await settle()
        n1 = await runs()
        fresh = await pg.evaluate("OptView.opt().resultSig === OptView.sig(OptView.settings()) && OptView.settings().stats.Grenade.min === 30")
        check(n1 - n0 == 1 and fresh, 'three quick changes: one search, with the latest settings (%d)' % (n1 - n0))
        await pg.click('#opRes .op-set >> nth=0', position={'x': 6, 'y': 6}); await pg.wait_for_timeout(700)
        check(await runs() == n1, 'no search for unrelated UI clicks')
        # ---- a search due while another view is shown runs on return ----
        nw0 = await runs()
        await mins('15'); await pg.evaluate("location.hash = '#loadouts'"); await pg.wait_for_timeout(900)
        nw1 = await runs()
        await pg.evaluate("location.hash = '#optimizer'"); await pg.wait_for_timeout(600); await settle()
        check(nw1 == nw0 and await runs() == nw0 + 1 and await pg.evaluate("OptView.opt().resultSig === OptView.sig(OptView.settings())"), 'a debounced search due while Loadouts was shown runs once on return (%d, %d)' % (nw1 - nw0, await runs() - nw0))
        n1 = await runs()
        # ---- manual mode ----
        await pg.uncheck('#opAutoRun'); await mins('35'); await pg.wait_for_timeout(900)
        bar = await pg.inner_text('#opBar') + await pg.inner_text('#opBarMeta')   # 05F hotfix: the read details moved below the sticky row
        lb = await labels()
        st = await pg.evaluate("OptView.resultCheck(OptView.opt().result.sets[0])")
        check(await runs() == n1 and 'Settings changed since these results' in bar, 'manual mode: nothing runs, results marked out of date')
        check(lb and all(x == 'Review plan' for x in lb) and st.get('stale'), 'manual mode: out of date results cannot be applied (Review plan) %s' % st.get('why'))
        await pg.click('#opGo'); await settle()
        check(await runs() == n1 + 1, 'manual mode: Optimize runs it')
        # ---- inventory read again: identical (the timed refresh) keeps the results; a change marks them out of date ----
        at0 = await pg.evaluate("OptView.opt().itemsAt"); n2 = await runs()
        await pg.evaluate("scan({ force: true, silent: true })"); await pg.wait_for_function("OptView.opt().itemsAt && OptView.opt().itemsAt !== %d && !OptView.opt().loading" % at0, timeout=30000); await pg.wait_for_timeout(300)
        check(await pg.locator('#opStaleInv').count() == 0 and await pg.evaluate("OptView.opt().resultAt === OptView.opt().itemsAt") and await runs() == n2, 'a re-read that changed nothing keeps the results current, no new search')
        inst['3102000000']['primaryStat'] = {"value": 547}   # one Warlock piece changes power in game
        at0 = await pg.evaluate("OptView.opt().itemsAt")
        await pg.evaluate("scan({ force: true, silent: true })"); await pg.wait_for_function("OptView.opt().itemsAt && OptView.opt().itemsAt !== %d && !OptView.opt().loading" % at0, timeout=30000); await pg.wait_for_timeout(300)
        check(await pg.locator('#opStaleInv').count() == 1 and all(x == 'Review plan' for x in await labels()), 'a newer inventory read: results named out of date, Apply becomes Review plan')
        await pg.click('#opRes [data-opapply="1"]'); await pg.wait_for_selector('#laReview'); await pg.click('#laReview'); await pg.wait_for_selector('#laSteps', timeout=20000)
        ap = await pg.evaluate("({ can: state.ap.plan.canRun, issues: state.ap.plan.issues })")
        check(not ap['can'] and any('read again' in i for i in ap['issues']), 'the stale result cannot authorize a write %s' % ap['issues'][:1])
        await pg.click('#laClose')
        await pg.check('#opAutoRun'); await pg.wait_for_timeout(900); await settle()
        check(await pg.evaluate("OptView.opt().resultAt === OptView.opt().itemsAt") and await pg.locator('#opStaleInv').count() == 0, 'Auto optimize back on: searched again on the new read')
        # ---- class switch during a search: never adopted ----
        await pg.evaluate("OptView.go()"); await pg.click('[data-opcls="1"]'); await pg.wait_for_timeout(1500)
        cr = await pg.evaluate("(() => { const o = OptView.opt(); return { cls: OptView.settings().cls, rc: o.result && o.resultReq ? o.resultReq.cls : null, items: o.result && o.result.sets && o.result.sets[0] ? o.result.sets[0].items.map(x => x.id[0]) : [] } })()")
        check(cr['cls'] == 1 and cr['rc'] in (None, 1) and all(i == '2' for i in cr['items']), 'class switch mid search: the Warlock result is dropped %s' % cr)
        await pg.click('[data-opcls="2"]'); await pg.wait_for_timeout(900); await settle()

        # ---- theoretical results: Review plan, never sendable ----
        await setsel('opMw', 'assume'); await pg.wait_for_timeout(900); await settle()
        th = await pg.evaluate("OptView.opt().result.sets.map(s => [s.rank, s.status])")
        lb = await labels()
        rows = list(zip(th, lb))
        check(rows and all(lab == 'Review plan' for (r, s), lab in rows if s == 'theoretical'), 'theoretical results offer Review plan, never Apply %s' % rows[:4])
        t1 = [r for (r, s), lab in rows if s == 'theoretical']
        if t1:
            await pg.click('#opRes [data-opapply="%d"]' % t1[0]); await pg.wait_for_selector('#laReview'); await pg.click('#laReview'); await pg.wait_for_selector('#laSteps', timeout=20000)
            check(not await pg.evaluate("state.ap.plan.canRun"), 'a theoretical result plan cannot run')
            await pg.click('#laClose')
        await setsel('opMw', 'current'); await pg.wait_for_timeout(900); await settle()
        ok_lab = [lab for (r, s), lab in zip(await pg.evaluate("OptView.opt().result.sets.map(s => [s.rank, s.status])"), await labels()) if s != 'theoretical']
        check('Apply' in ok_lab, 'a fresh ready / mods only result offers Apply %s' % ok_lab[:3])

        # ---- power ----
        pn = await pg.evaluate("(() => { const s = JSON.parse(JSON.stringify(OptView.opt().result.sets[0])); s.items[4].power = 10; s.items[4].name = 'Solipsism'; return OptView.powerNote(s); })()")
        check('below' in pn and 'Solipsism 10' in pn, 'a power drop is named with the low piece: %s' % pn)
        eqmin = await pg.evaluate("Math.min(...Object.values(OptView.opt().equippedSets.w1.ids).map(id => state.snap.items[id].power))")
        check(await pg.locator('#opPowWarn, #opPow').count() >= 1, 'minimum power is offered with an explanation')
        await pg.evaluate("v => document.querySelector('#opPow [data-oppow=\"' + v + '\"]').click()", eqmin); await pg.wait_for_timeout(900); await settle()
        pw = await pg.evaluate("[OptView.settings().minPower, Math.min(...OptView.opt().result.sets.flatMap(s => s.items.map(x => x.power)))]")
        check(pw[0] == eqmin and pw[1] >= eqmin, 'one click minimum power from the equipped lowest piece; results respect it %s' % pw)
        await pg.evaluate("document.querySelector('#opPow [data-oppow=\"0\"]').click()"); await pg.wait_for_timeout(900); await settle()

        # ---- Update Current Build (05L: an unsaved Studio draft, no native confirm; saved only by Update Current Build) ----
        before = await rec(BID)
        async def propose():
            await pg.click('#opRes [data-opupd="1"]'); await pg.wait_for_function("state.draft && state.draft.proposal", timeout=15000); await pg.wait_for_timeout(300)
        n_dlg = len(D['seen'])
        await propose()
        prev = await pg.inner_text('#loEditBox .ls-prop')
        info = await pg.evaluate("({ base: state.draft.base, dirty: document.querySelector('.ls-dirty').textContent, upd: document.getElementById('leUpdate').textContent, cls: document.getElementById('leUpdate').className, sn: document.getElementById('leSaveNew').textContent, snc: document.getElementById('leSaveNew').className })")
        check(len(D['seen']) == n_dlg and await rec(BID) == before, 'Update Current Build opens the Studio: no native dialog, nothing written')
        check(info['base']['id'] == BID and info['base']['rev'] == 1 and info['dirty'] == 'Unsaved changes', 'the draft keeps the build id and revision and shows the proposed changes as unsaved %s' % info)
        check(info['upd'] == 'Update Current Build' and 'primary' in info['cls'] and info['sn'] == 'Save as New' and 'ghost' in info['snc'], 'Update Current Build is the primary action, Save as New secondary %s' % info)
        check('VERNON PVP - Fixture' in await pg.inner_text('#leTitle') and 'Armor:' in prev and 'Stats:' in prev and 'Average armor power' in prev and 'Mods:' in prev, 'the proposal names the build, old and new armor, stats, power and mods')
        # cancel leaves the stored build as it is (the discard question is answered both ways)
        D['answer'] = False; await pg.click('#leCancel'); await pg.wait_for_timeout(300)
        check(await pg.evaluate("!!state.draft") and await rec(BID) == before, 'Cancel, then keep editing: the draft is still open and the build unchanged')
        D['answer'] = True; await pg.click('#leCancel'); await pg.wait_for_function('!state.draft', timeout=8000)
        check(await rec(BID) == before, 'Cancel and discard: build byte for byte unchanged')
        # save failure
        ids0 = await pg.evaluate("[...Loadouts.protectedSet().ids].sort()")
        await propose()
        await pg.evaluate("(() => { const st = Loadouts.store(), s = st.save; st.save = function(){ st.save = s; return Promise.reject(new Error('Fixture: browser storage error')); }; })()")
        await pg.click('#leUpdate'); await pg.wait_for_function("state.draft && state.draft.err", timeout=8000)
        check(await rec(BID) == before and 'Fixture: browser storage error' in await pg.inner_text('#leErr') and await pg.evaluate("[...Loadouts.protectedSet().ids].sort()") == ids0 and await pg.evaluate("!!state.draft"), 'save failure: draft stays open with the error, build and protection unchanged')
        await pg2.goto(URL + '#loadouts'); await pg2.wait_for_function("window.Loadouts && Loadouts.store", timeout=20000)
        # account switch before the save (another tab signs in to another account)
        await pg2.evaluate("localStorage.setItem('acctOwner', 'B2:77')")
        await pg.click('#leUpdate'); await pg.wait_for_function("state.draft && /Sign in again/.test(state.draft.err || '')", timeout=8000)
        check(await rec(BID) == before, 'account switch before saving: nothing saved, the draft stays')
        await pg.evaluate("localStorage.setItem('acctOwner', '%s')" % OWNER)
        D['answer'] = True; await pg.click('#leCancel'); await pg.wait_for_function('!state.draft', timeout=8000)
        # cross-tab conflict at commit
        await propose()
        await pg2.evaluate("Loadouts.store().list('%s').then(l => { const x = l.find(b => b.id === '%s'); x.name = 'Renamed elsewhere'; return Loadouts.store().save('%s', x, { mode: 'update', baseRev: x.rev }); })" % (OWNER, BID, OWNER))
        await pg.wait_for_timeout(300)
        await pg.click('#leUpdate'); await pg.wait_for_function("state.draft && state.draft.err", timeout=8000)
        r2 = json.loads(await rec(BID))
        check(r2['rev'] == 2 and r2['name'] == 'Renamed elsewhere' and await pg.evaluate("!!state.draft"), 'another tab saved first: stopped at commit, no last write wins (rev %d), the draft stays: %s' % (r2['rev'], await pg.inner_text('#leErr')))
        D['answer'] = True; await pg.click('#leCancel'); await pg.wait_for_function('!state.draft', timeout=8000)
        # success after reopening
        await pg.goto(URL + '#loadouts'); await pg.wait_for_selector('#loMine [data-bact="opt"]', timeout=20000)
        await pg.click('#loMine [data-bact="opt"]'); await settle()
        res = await pg.evaluate("(() => { const s = OptView.opt().result.sets.find(x => x.rank === 1); return { ids: s.items.map(x => [x.slot, x.id]), pl: (s.placement || []).map(p => p.slot + ':' + p.hash).sort() } })()")
        await propose()
        await pg.click('#leUpdate'); await pg.wait_for_function('!state.draft', timeout=15000); await pg.wait_for_timeout(500)
        r3 = json.loads(await rec(BID))
        arm = {x['slot']: x['id'] for x in r3['items'] if x['slot'] in ARM}
        pl = sorted(x['slot'] + ':' + str(p['hash']) for x in r3['items'] if x['slot'] in ARM for p in (x.get('plugs') or []))
        check(r3['rev'] == 3 and arm == dict(res['ids']) and r3['id'] == BID, 'updated in place: same id, next revision, the result armor')
        check(r3['name'] == 'Renamed elsewhere' and r3['notes'] == 'keep these notes' and r3['subclass']['id'] == 'SUBW' and [x['id'] for x in r3['items'] if x['slot'] in ('kinetic', 'energy', 'power')] == ['K1', 'E1', 'P1'], 'name, notes, subclass and weapons kept')
        check(pl == res['pl'] and 5003 in r3['mods'] and 99999999 in r3['mods'] and r3['mods'].count(9120) == 2, 'mod placement per piece kept; unreadable / unsupported mods and duplicates kept %s' % r3['mods'])
        prot = await pg.evaluate("[%s].map(id => Loadouts.has(id))" % ','.join("'%s'" % i for _, i in res['ids']))
        check(all(prot), 'protection recomputed after the write: the new copies are protected')
        check(await pg.locator('#opSaved [data-opgoto]').count() == 1 and len(await recs()) == 1, 'confirmation with a link to the build; no duplicate created')

        # ---- Save as New ----
        before = await rec(BID)
        await pg.click('#opRes [data-opsave="1"]'); await pg.wait_for_selector('#leName')
        nm = await pg.input_value('#leName')
        await pg.evaluate("(() => { const b = document.getElementById('leSaveNew'); b.click(); b.click(); })()"); await pg.wait_for_timeout(900)
        al = await recs()
        check(nm == 'Renamed elsewhere - Optimized' and len(al) == 2 and len({x['id'] for x in al}) == 2, 'Save as New: editable name, one new build from a double click (%d builds)' % len(al))
        check(await rec(BID) == before, 'Save as New: the source build byte for byte unchanged')
        nw = [x for x in al if x['id'] != BID][0]
        check(5003 in nw['mods'] and 99999999 in nw['mods'], 'Save as New keeps the build\'s unreadable mods')

        # ---- imported template with two copies of an item ----
        dim = {"name": "DIM Template", "classType": 2, "equipped": [{"hash": _o[1]}] + [{"hash": find(ARM[sl])[1][1]} for sl in ('arms', 'chest', 'legs')] + [{"hash": find('3503000000')[1][1]}] + [{"hash": 2001}], "unequipped": [], "parameters": {"mods": [9120]}}
        await pg.goto(URL + '#loadouts'); await pg.wait_for_selector('#loImportBtn', timeout=20000)
        await pg.evaluate("setStatus('')")   # the conflict error above stays until dismissed (by design)
        await pg.click('#loImportBtn'); await pg.wait_for_selector('#liText')
        await pg.fill('#liText', 'https://app.destinyitemmanager.com/loadouts?loadout=' + urllib.parse.quote(json.dumps(dim))); await pg.click('#liRead')
        await pg.wait_for_selector('#liEntries .li-ent', timeout=10000)
        await pg.click('#liSave'); await pg.wait_for_timeout(700)
        tpl = [x for x in await recs() if x['form'] == 'template'][0]; tpl_before = await rec(tpl['id'])
        await pg.evaluate("(() => { window.__runs = 0; if (window.__wrapped) return; window.__wrapped = 1; const r = ArmorOptimizer.run; ArmorOptimizer.run = function(){ window.__runs++; return r.apply(this, arguments); }; })()")
        await pg.click('#loImported [data-bact="opt"]'); await settle()
        check(await runs() == 1, 'template: one click searched on its own')
        un = await pg.evaluate("OptView.opt().from.base.unresolved.map(u => [u.slot, u.cands.length])")
        check(['helmet', 2] in un and ['kinetic', 2] in un, 'two copies are never picked for you %s' % un)
        check(await pg.locator('#opTplOpt').count() == 1 and 'Stats not calculated' in await pg.inner_text('#opBase') and await pg.locator('#opImproved').count() == 0, 'template optimization labelled; no original totals and no improved filter until resolved')
        check(await pg.is_disabled('#opRes [data-opcmpb="1"]') and await pg.locator('#opRes [data-opupd]').count() == 0 and await pg.inner_text('#opRes [data-opsave="1"]') == 'Save as My Build', 'template: Compare original disabled, no Update, Save as My Build')
        await pg.click('#opBase [data-opresolve]:has-text("Helmet")'); await pg.wait_for_selector('#opResolver')
        rv = await pg.inner_text('#opResolver')
        check(await pg.locator('#opResolver .op-rc').count() == 2 and 'Power 548' in rv and 'Tier' in rv and 'Base stats' in rv, 'copy picker: both copies with power, tier, stats and location')
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
        ov390 = await pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        await pg.screenshot(path=_paths.out('opt_source_resolver_mobile.png'))
        await pg.set_viewport_size({'width': 768, 'height': 1024}); await pg.wait_for_timeout(300)
        ov768 = await pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        check(ov390 <= 1 and ov768 <= 1, 'phone and tablet: no horizontal overflow with the picker open (%d, %d)' % (ov390, ov768))
        await pg.set_viewport_size({'width': 1440, 'height': 1000}); await pg.wait_for_timeout(200)
        await pg.click('#opResolver [data-oppick$=":%s"]' % DUP); await pg.wait_for_timeout(300)
        check(await pg.evaluate("OptView.opt().from.base.ids.helmet") == DUP and await pg.locator('#opImproved').count() == 1 and not await pg.is_disabled('#opRes [data-opcmpb="1"]'), 'picked copy resolves the slot: original stats, comparison and improved filter available')
        # keyboard: the kinetic slot
        await pg.click('#opBase [data-opresolve]:has-text("Kinetic")'); await pg.wait_for_selector('#opResolver')
        await pg.focus('#opResolver [data-oppick$=":K9"]'); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(300)
        check(await pg.evaluate("OptView.opt().from.base.ids.kinetic") == 'K9', 'keyboard: Enter on Use this copy picks it')
        await pg.click('#opRes [data-opcmpb="1"]'); await pg.wait_for_selector('#opCmp')
        cmp = await pg.inner_text('#opCmp')
        check('Original build' in cmp and 'Power' in cmp and await pg.locator('#opCmp .op-cmpg .lt img').count() >= 5, 'Compare original: icons, stat and power deltas')
        await pg.click('#opRes [data-opcmpe="1"]'); await pg.wait_for_timeout(200)
        check('Equipped now' in await pg.inner_text('#opCmp'), 'Compare equipped: separate')
        await pg.click('#opRes [data-opsave="1"]'); await pg.wait_for_selector('#leName')
        dr = await pg.evaluate("({ form: state.draft.lo.form, k: state.draft.lo.items.filter(x => x.slot === 'kinetic').map(x => [x.id, x.res]) })")
        check(dr['form'] == 'owned' and dr['k'] == [['K9', 'exact']], 'Save as My Build: a private build, the picked weapon copy exact %s' % dr)
        await pg.evaluate("closeEditor(true)")
        check(await rec(tpl['id']) == tpl_before, 'the template itself never changes')

        # ---- Clear all and Reset defaults (linked template; desktop) ----
        await pg.evaluate("(() => { const s = BuildOpt.normalizeSettings(Object.assign({}, OptView.settings(), { objective: 'total', stats: Object.assign({}, OptView.settings().stats, { Grenade: { min: 50, max: 150, ignore: false } }), exotic: { mode: 'none' }, requiredMods: [9120], pinned: ['%s'], search: 'warlock', minTier: 3, archetypes: ['Gunner'], minPower: 500 })); OptView.opt().s = s; OptView.draw(); })()" % ARM['arms'])
        await pg.evaluate("OptView.go()"); await pg.wait_for_function("!OptView.busy() && OptView.opt().result", timeout=40000)
        order0 = await pg.evaluate("OptView.settings().order")
        check(await pg.locator('#opResetNote').count() == 1 and 'stays attached and unchanged' in await pg.inner_text('#opResetNote'), 'linked build: resetting search settings is told apart from discarding the source')
        n3 = await runs()
        await pg.evaluate("OptView.go()"); await pg.click('#opClearAll'); await pg.wait_for_timeout(1300); await settle()
        cs = await pg.evaluate("(() => { const s = OptView.settings(); return { st: Object.values(s.stats).every(x => x.min === 0 && x.max === 200 && !x.ignore), ex: s.exotic.mode, mods: s.requiredMods.length, pins: s.pinned.length, q: s.search, t: s.minTier, a: s.archetypes.length, p: s.minPower, cls: s.cls, obj: s.objective, order: s.order } })()")
        check(cs['st'] and cs['ex'] == 'optional' and cs['mods'] == 0 and cs['pins'] == 0 and cs['q'] == '' and cs['t'] == 0 and cs['a'] == 0 and cs['p'] == 0, 'Clear all: stats 0 to 200, no exotic, mod, pin, search, tier, archetype or power requirement %s' % cs)
        check(cs['cls'] == 2 and cs['order'] == order0 and cs['obj'] == 'total', 'Clear all keeps the class, order and ranking')
        check(await runs() == n3 + 2 and await pg.evaluate("OptView.opt().resultSig === OptView.sig(OptView.settings())"), 'Clear all cancels the search in flight and Auto optimize runs once with the cleared settings (%d)' % (await runs() - n3))
        stored = await pg.evaluate("JSON.parse(localStorage.getItem('optSettings')).owners['%s']['2']" % OWNER)
        check(stored['minPower'] == 0 and stored['search'] == '' and not stored['requiredMods'], 'Clear all saved for this account and class')
        check(await pg.evaluate("!!OptView.opt().from && OptView.opt().from.id === '%s'" % tpl['id']) and await rec(tpl['id']) == tpl_before, 'the linked template stays attached and is never changed')
        n4 = await runs(); D['answer'] = True
        await pg.click('#opReset'); await pg.wait_for_timeout(1300); await settle()
        rs = await pg.evaluate("(() => { const s = OptView.settings(), d = BuildOpt.defaults(2); return { same: OptView.sig(s) === OptView.sig(d), auto: s.autoRun, cls: s.cls } })()")
        check(rs['same'] and rs['auto'] and rs['cls'] == 2 and 'stays attached' in D['seen'][-1], 'Reset defaults: the documented defaults for this class, after a confirmation naming the kept source %s' % rs)
        check(await runs() == n4 + 1 and await rec(tpl['id']) == tpl_before and await pg.evaluate("!!OptView.opt().from"), 'Reset defaults: one search, the template untouched and still attached')
        # phone: both controls reachable, no sideways scroll
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
        await pg.locator('#opClearAll').scroll_into_view_if_needed()
        ovr = await pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        vis = await pg.evaluate("['opClearAll', 'opReset'].every(i => { const r = document.getElementById(i).getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth + 1 && r.left >= -1; })")
        await pg.evaluate("(() => { const s = OptView.settings(); s.minPower = 400; OptView.opt().s = BuildOpt.normalizeSettings(s); OptView.draw(); })()")
        await pg.locator('#opClearAll').scroll_into_view_if_needed(); await pg.click('#opClearAll'); await pg.wait_for_timeout(1200); await settle()
        await pg.screenshot(path=_paths.out('opt_clear_mobile.png'))
        check(vis and ovr <= 1 and await pg.evaluate("OptView.settings().minPower") == 0, 'phone: Clear all and Reset defaults fit the screen and work (%d)' % ovr)
        await pg.set_viewport_size({'width': 1440, 'height': 1000}); await pg.wait_for_timeout(200)

        # ---- account switch during a search ----
        await pg.evaluate("OptView.go()"); W['acct'] = 'B'
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T2',exp:Date.now()+3600e3,bnetId:'B2'})); accountReset('test')"); await pg.wait_for_timeout(800)
        sw = await pg.evaluate("({ f: OptView.opt().from, r: OptView.opt().result, run: OptView.busy() })")
        check(sw['f'] is None and sw['r'] is None and not sw['run'], 'account switch during a search: source, results and search dropped')
        W['acct'] = 'A'

        check(not W['actions'], 'no item action request: optimizing, saving, updating and comparing never mutate')
        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
