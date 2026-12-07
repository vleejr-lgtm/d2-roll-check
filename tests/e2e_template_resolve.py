"""05L: Resolve -> save -> leave -> reopen -> hard reload keeps the exact copies you picked (L07, L08, L30, L31, L32).
The reported defect: an imported template offered Update, which stripped every instance binding while saying "Updated",
and replaced the template's desired perks with the picked copy's sockets. A template is now never updated: its draft is
saved as your own build (Save as My Build) and stays as it was. Real page, real store, real http origin, fixtures only;
every /Actions/ request fails the test."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright

OWNER = 'B1:42'
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
H = lambda i: find(i)[1][1]
HELM, ARMS, CHEST = '3101000000', '3200000000', '3300000000'
# a template: definitions and desired perks only (what a DIM import stores)
TPL = {"form": "template", "name": "PvP template", "cls": 2, "notes": "template notes",
       "items": [{"slot": "kinetic", "hash": 2001, "equip": True, "plugs": [{"socket": 1, "hash": 7777}]},
                 {"slot": "helmet", "hash": H(HELM), "equip": True},
                 {"slot": "arms", "hash": H(ARMS), "equip": True},
                 {"slot": "chest", "hash": H(CHEST), "equip": True}],
       "mods": [9120], "provenance": {"source": "dim"}}
OWNED = {"form": "owned", "name": "My own build", "cls": 2, "account": {"membershipType": 3, "membershipId": "42"},
         "items": [{"slot": "kinetic", "hash": 2001, "res": "definition", "equip": True},
                   {"slot": "helmet", "hash": H(HELM), "id": HELM, "res": "exact", "equip": True}],
         "notes": "keep me"}

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    writes, perr = [], []
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        base = make_route(STATE)
        PLUGS = {880001: ('Frag One', 'warlock.void.fragments'), 880002: ('Frag Two', 'shared.prism.fragments'), 880003: ('Aspect One', 'warlock.void.aspects')}
        async def route(rt):
            m = [h for h in PLUGS if '/Manifest/DestinyInventoryItemDefinition/%d' % h in rt.request.url]
            if m: return await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {"displayProperties": {"name": PLUGS[m[0]][0]}, "plug": {"plugCategoryIdentifier": PLUGS[m[0]][1]}}}), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
            if '/Actions/' in rt.request.url: writes.append(rt.request.url); return await rt.abort()
            return await base(rt)
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))
        pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL + '#loadouts'); await pg.reload()
        await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
        for lo in (TPL, OWNED):
            await pg.evaluate("Loadouts.store().save('%s', Loadouts.normalize(%s), { mode: 'new' })" % (OWNER, json.dumps(lo)))
        async def stored():
            return await pg.evaluate("Loadouts.store().list('%s')" % OWNER)
        async def by_name(n, form):
            return [x for x in await stored() if x['name'] == n and x['form'] == form]
        async def reopen(bid):
            await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
            await pg.wait_for_selector('[data-build="%s"] [data-bact="edit"]' % bid)
            await pg.click('[data-build="%s"] [data-bact="edit"]' % bid); await pg.wait_for_selector('#ls-weap')
        async def resolve(slot, iid):
            sec = '#ls-weap' if slot in ('kinetic', 'energy', 'power') else '#ls-arm'
            await pg.click('%s [data-lepick="%s"]' % (sec, slot)); await pg.wait_for_selector('#lePick [data-lechoose="%s"]' % iid)
            await pg.click('#lePick [data-lechoose="%s"]' % iid); await pg.wait_for_selector('#lePick', state='detached')
        async def review_slots():
            return await pg.evaluate("[...document.querySelectorAll('#ls-weap .le-slot, #ls-arm .le-slot')].filter(s => s.querySelector('.ls-rev')).map(s => s.querySelector('[data-lepick]').dataset.lepick)")
        idx = lambda lo: {x['slot']: x for x in lo['items']}
        # ---- recovery: a template changed before 05L, whose original is in the import journal, gets the original back as
        # a NEW template; the changed one stays byte for byte, and one without a journal record is not offered anything
        await pg.evaluate("""async (a) => { const [owner, tpl] = a, S = Loadouts.store();
            const orig = Loadouts.normalize(Object.assign({}, tpl, { name: 'Journaled' }));
            const saved = await S.save(owner, orig, { mode: 'new' });
            const damaged = JSON.parse(JSON.stringify(saved)); damaged.items[0].plugs = [{ socket: 0, hash: 111 }, { socket: 1, hash: 222 }];
            await S.save(owner, damaged, { mode: 'update', baseRev: saved.rev });
            await cacheSet('d2rcImport:' + owner, { owner, txns: [{ id: 'imp1', state: 'committed', writes: [{ type: 'build', id: saved.id, after: saved }] }] }); }""", [OWNER, TPL])
        await pg.reload(); await pg.wait_for_selector('#loImported [data-loorig]', timeout=30000)
        before = json.dumps((await by_name('Journaled', 'template'))[0], sort_keys=True)
        check(await pg.locator('[data-loorig]').count() == 1, 'only the journaled template that differs is offered recovery')
        await pg.click('[data-loorig]'); await pg.wait_for_selector('[data-loorig]', state='detached', timeout=10000); await pg.wait_for_timeout(300)
        rec = await by_name('Journaled (as imported)', 'template')
        check(len(rec) == 1 and idx(rec[0])['kinetic']['plugs'] == [{'socket': 1, 'hash': 7777}], 'the original wanted perks are back as one new template %s' % (rec and idx(rec[0])['kinetic']))
        check(json.dumps((await by_name('Journaled', 'template'))[0], sort_keys=True) == before, 'the changed template is untouched')
        await pg.reload(); await pg.wait_for_selector('#loImported [data-bact="edit"]', timeout=30000)
        check(await pg.locator('[data-loorig]').count() == 0, 'it is not offered again after the original was added')
        for x in (await by_name('Journaled', 'template')) + (await by_name('Journaled (as imported)', 'template')):
            await pg.evaluate("(a) => Loadouts.store().remove(a[0], a[1], a[2])", [OWNER, x['id'], x['rev']])
        await pg.reload(); await pg.wait_for_selector('#loImported [data-bact="edit"]', timeout=30000)
        await pg.reload(); await pg.wait_for_selector('#loImported [data-bact="edit"]', timeout=30000)
        tpl = (await by_name('PvP template', 'template'))[0]

        # ---- template: resolve some slots (two copies of the kinetic exist), leave one unresolved ----
        await reopen(tpl['id'])
        await resolve('kinetic', 'K9'); await resolve('helmet', HELM); await resolve('arms', ARMS)
        check(await review_slots() == ['chest'], 'draft: only the slot not resolved needs review')
        bar = await pg.evaluate("[!!document.getElementById('leUpdate'), (document.getElementById('leSaveNew') || {}).textContent]")
        check(bar == [False, 'Save as My Build'], 'a template offers no Update (it cannot keep your copies); the save is Save as My Build %s' % bar)
        await pg.evaluate("(() => { const b = document.getElementById('leSaveNew'); b.click(); b.click(); })()")   # 05L (L09): a double submit
        await pg.wait_for_function('!state.draft', timeout=15000); await pg.wait_for_timeout(800)
        mine = await by_name('PvP template', 'owned')
        check(len(mine) == 1, 'exactly one private build created %d' % len(mine))
        if mine:
            m = mine[0]; it = idx(m)
            got = {s: (it[s].get('id'), it[s].get('res')) for s in ('kinetic', 'helmet', 'arms', 'chest') if s in it}
            check(got == {'kinetic': ('K9', 'exact'), 'helmet': (HELM, 'exact'), 'arms': (ARMS, 'exact'), 'chest': (None, 'definition')}, 'stored record keeps the exact copies; the unresolved slot stays unresolved %s' % got)
            check(m['id'] != tpl['id'] and m['rev'] == 1 and m['account'] == {'membershipType': 3, 'membershipId': '42'}, 'new id, revision 1, your account')
            check(it['kinetic'].get('plugs') == [{'socket': 1, 'hash': 7777}], "the template's desired perks are kept as desired, not replaced by the copy's sockets %s" % it['kinetic'].get('plugs'))
            check(m['notes'] == 'template notes' and m['mods'] == [9120] and m['provenance'].get('fromTemplate') == tpl['id'], 'notes, mods and where it came from kept')
        now = (await by_name('PvP template', 'template'))[0]
        check(now == tpl, 'the template record is byte for byte unchanged')
        if mine:
            mid = mine[0]['id']
            shared = await pg.evaluate("Loadouts.store().get('%s','%s').then(l => JSON.stringify(Loadouts.toTemplate(l)))" % (OWNER, mid))
            check('K9' not in shared and ARMS not in shared and '"42"' not in shared, 'a portable copy of the new build carries no instance or account ids')
            await reopen(mid)
            check(await review_slots() == ['chest'], 'after leave and hard reload only the unresolved slot needs review %s' % await review_slots())
            has = await pg.evaluate("[!!document.getElementById('leUpdate'), state.draft.base.id]")
            check(has == [True, mid], 'the private build is updated in place from now on')
            await resolve('chest', CHEST)
            await pg.click('#leUpdate'); await pg.wait_for_function('!state.draft', timeout=15000)
            await reopen(mid)
            m2 = (await by_name('PvP template', 'owned'))
            check(len(m2) == 1 and m2[0]['id'] == mid and m2[0]['rev'] == 2 and idx(m2[0])['chest'].get('id') == CHEST and idx(m2[0])['kinetic'].get('id') == 'K9', 'Update: same id, revision 2, every pick persisted, no second copy')
            check(await review_slots() == [], 'reopened: nothing needs review')

        # ---- the optimizer / sync layer can never push exact copies into a template either ----
        err = await pg.evaluate("""Loadouts.store().get('%s','%s').then(t => { t.items = t.items.map(x => x.slot === 'helmet' ? Object.assign({}, x, { id: '%s', res: 'exact' }) : x);
            return Loadouts.store().save('%s', t, { mode: 'update', baseRev: t.rev }); }).then(() => '', e => e.message)""" % (OWNER, tpl['id'], HELM, OWNER))
        check('template' in err.lower() and (await by_name('PvP template', 'template'))[0] == tpl, 'the store refuses a template carrying exact copies instead of silently dropping them: %r' % err)

        # ---- owned private build: Resolve -> Update -> leave -> reload ----
        own = (await by_name('My own build', 'owned'))[0]
        # L33: a save refused because the build changed elsewhere says so, writes nothing and keeps your pick in the draft
        await reopen(own['id'])
        await resolve('kinetic', 'K9')
        await pg.evaluate("Loadouts.store().get('%s','%s').then(b => Loadouts.store().save('%s', b, { mode: 'update', baseRev: b.rev }))" % (OWNER, own['id'], OWNER))
        await pg.click('#leUpdate'); await pg.wait_for_function('!!state.draft && !!state.draft.err', timeout=15000)
        now = (await by_name('My own build', 'owned'))[0]
        draft = await pg.evaluate("[state.draft.err, (state.draft.lo.items.find(x => x.slot === 'kinetic') || {}).id, state.draft.dirty === false]")
        toasts = await pg.evaluate("[...document.querySelectorAll('.toast')].map(x => x.textContent).join(' ')")
        check('changed since you opened it' in draft[0] and draft[1] == 'K9' and now['rev'] == own['rev'] + 1 and idx(now)['kinetic'].get('id') != 'K9' and 'Updated' not in toasts, 'conflicted save: refused, no success message, stored build unchanged, pick kept in the draft %s' % draft)
        own = now
        await reopen(own['id'])
        await resolve('kinetic', 'K9')
        await pg.click('#leUpdate'); await pg.wait_for_function('!state.draft', timeout=15000)
        c0 = len(STATE['comps'])
        await reopen(own['id'])
        o2 = (await by_name('My own build', 'owned'))[0]
        check(o2['id'] == own['id'] and o2['rev'] == own['rev'] + 1 and idx(o2)['kinetic'].get('id') == 'K9' and idx(o2)['helmet'].get('id') == HELM and o2['notes'] == 'keep me', 'owned build: same id, pick persisted, other fields kept')
        check(await review_slots() == [], 'owned build reopened: nothing needs review')
        await pg.wait_for_function("!!OptView.opt().items && !document.getElementById('lsSum').textContent.includes('need armor stats')", timeout=30000)
        summary = await pg.inner_text('#lsSum')
        check('need armor stats' not in summary and any('304' in c for c in STATE['comps'][c0:]), 'planned stats: armor stats are read without visiting the optimizer, with an honest line either way %r %s' % (summary[-200:], STATE['comps'][c0:]))
        # ---- one filter for both lists: search, class, All classes, archive and sort redraw Imported templates too ----
        for n, c, arch in (('Zeta Warlock tpl', 2, None), ('Alpha Titan tpl', 0, None), ('Any tpl', 3, None), ('Old tpl', 2, 1)):
            await pg.evaluate("Loadouts.store().save('%s', Loadouts.normalize(%s), { mode: 'new' })" % (OWNER, json.dumps(dict({"form": "template", "name": n, "cls": c, "items": []}, **({"archivedAt": arch} if arch else {})))))
        await pg.reload(); await pg.wait_for_selector('#loImported [data-build]', timeout=30000)
        # the page redraws the lists a few times after the read lands (the armor stats read finishes and calls render()); a fill that
        # lands in the middle of such a redraw types into the box being replaced. Wait for the page to go quiet, a real wait on state, not a fixed sleep.
        await pg.evaluate("window.__rmN = 0; const o = window.renderMine; window.renderMine = function(){ window.__rmN++; return o.apply(this, arguments); }")
        last, quiet = -1, 0
        for _ in range(100):
            cur = await pg.evaluate("window.__rmN")
            quiet = quiet + 1 if cur == last else 0
            last = cur
            if quiet >= 4: break
            await pg.wait_for_timeout(100)
        names = lambda sec: pg.evaluate("s => [...document.querySelectorAll(s + ' .lo-name')].map(x => x.textContent)", sec)
        n = await names('#loImported')
        check('Zeta Warlock tpl' in n and 'Any tpl' in n and 'Alpha Titan tpl' not in n and 'Old tpl' not in n, 'imported: class and archive filters on load, Any class kept %s' % n)
        await pg.fill('#loQ', 'zeta')
        n, m = await names('#loImported'), await names('#loMine')
        check(n == ['Zeta Warlock tpl'] and m == [], 'search narrows both lists %s %s' % (n, m))
        check(await pg.evaluate("document.activeElement.id") == 'loQ', 'the search box keeps focus')
        await pg.fill('#loQ', '')
        await pg.check('#loAllCls'); n = await names('#loImported')
        check('Alpha Titan tpl' in n, 'All classes redraws templates %s' % n)
        await pg.uncheck('#loAllCls'); n = await names('#loImported')
        check('Alpha Titan tpl' not in n, 'unticking it hides the other class again %s' % n)
        await pg.check('#loArch'); n = await names('#loImported')
        check('Old tpl' in n, 'Show archived redraws templates %s' % n)
        await pg.select_option('#loSort', 'name'); n = await names('#loImported')
        check(n == sorted(n, key=str.lower) and len(n) > 2, 'sort redraws templates %s' % n)
        await pg.uncheck('#loArch'); await pg.select_option('#loSort', 'recent')

        # ---- fragments saved before their definitions were read are counted again, and the next Update saves them ----
        sc = {"hash": 3284755031, "super": None, "abilities": {}, "aspects": [], "fragments": [], "other": [880001, 880002, 880003]}
        fid = await pg.evaluate("Loadouts.store().save('%s', Loadouts.normalize({ form: 'owned', name: 'Frag build', cls: 2, account: { membershipType: 3, membershipId: '42' }, items: [], subclass: %s }), { mode: 'new' }).then(() => Loadouts.store().list('%s')).then(l => l.find(x => x.name === 'Frag build').id)" % (OWNER, json.dumps(sc), OWNER))
        await pg.reload(); await pg.wait_for_selector('[data-build="%s"] [data-lotoggle]' % fid, timeout=30000)
        await pg.click('[data-build="%s"] [data-lotoggle]' % fid)
        text = await pg.inner_text('[data-build="%s"]' % fid)
        check('Fragments' in text and 'Frag One, Frag Two' in text, 'the card lists the fragments %r' % ('Fragments' in text))
        mem = await pg.evaluate("(() => { const b = state.builds.find(x => x.id === '%s'); return [b.subclass.fragments, b.subclass.aspects, b.subclass.other] })()" % fid)
        check(mem == [[880001, 880002], [880003], []], 'every consumer reads the same sorted subclass %s' % mem)
        check((await by_name('Frag build', 'owned'))[0]['rev'] == 1, 'reading never rewrites the stored build')
        await pg.click('[data-build="%s"] [data-bact="edit"]' % fid); await pg.wait_for_selector('#leUpdate')
        await pg.fill('#loEditBox textarea', 'touched'); await pg.click('#leUpdate'); await pg.wait_for_function('!state.draft', timeout=15000)
        f2 = (await by_name('Frag build', 'owned'))[0]
        check(f2['rev'] == 2 and f2['subclass']['fragments'] == [880001, 880002] and f2['subclass']['other'] == [], 'Update saves the repair %s' % f2['subclass'])
        check(not writes, 'no Bungie write in any step %s' % writes)
        check(not perr, 'no page errors %s' % perr)
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
