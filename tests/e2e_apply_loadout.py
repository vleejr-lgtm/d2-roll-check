"""Task 05E: Safe Apply Loadouts on loadouts.html (applyloadout.js). Fixtures only: a mocked Bungie world that the
three allowed actions change (tests/applylo_world.py), page from a real http origin, two tabs for the cross-tab lock.
Covers: signed out and public viewer read only, Apply on a saved build, review with the opt-in off (plan shown, nothing
sendable), the per account opt-in in Settings (applyPerks does not enable it, another account stays off), exact request
bodies and order (moves, equips, then mods), read back report, sanitized log, no-op second run, stale plan refused,
double click, Bungie error mid run (partial report, Review the rest, reviewed restore), cross-tab concurrency, account
switch mid run, template with two copies (no guess, pick required), only the three action endpoints, desktop and phone
screenshots without horizontal overflow."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright
import _paths

OWNER = 'B1:42'
HELM, ARMS = '3101000000', '3203000000'   # Warlock helmet k1 and arms k3, both in the vault
BUILD = {"id": "lo_fixture_1", "name": "Fixture Apply", "cls": 2, "form": "owned", "account": {"membershipType": 3, "membershipId": "42"},
         "items": [{"slot": "kinetic", "hash": 2001, "id": "K9", "res": "exact", "equip": True},
                   {"slot": "helmet", "hash": find(HELM)[1][1], "id": HELM, "res": "exact", "equip": True, "plugs": [{"socket": 3, "hash": 9101}]},
                   {"slot": "arms", "hash": find(ARMS)[1][1], "id": ARMS, "res": "exact", "equip": True}],
         "provenance": {"source": "blank"}}
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
ACTIONS = lambda: [a[0].split('/')[-2] for a in W['actions']]

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        await ctx.route('**/*', make_route(STATE))
        perr = []
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))
        dialogs = {'answer': True}
        async def on_dialog(dg): await (dg.accept() if dialogs['answer'] else dg.dismiss())
        pg.on('dialog', on_dialog)

        # ---- signed out: no Apply anywhere, the entry point refuses ----
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k')"); await pg.goto(URL); await pg.wait_for_timeout(500)
        check(await pg.locator('[data-bact="apply"]').count() == 0, 'signed out: no Apply button')
        await pg.evaluate("window.applyOpen({ kind: 'build', b: { cls: 2, items: [], name: 'x' } })")
        check(await pg.is_hidden('#loApply'), 'signed out: the apply dialog never opens')
        share = await pg.evaluate("LoadoutIO.encodeShare(LoadoutIO.sharePayload(Loadouts.toTemplate(Loadouts.normalize(%s)), {})).then(r => r.code)" % json.dumps(BUILD))
        await pg.goto(URL + '#share=' + share); await pg.wait_for_timeout(700)
        check(await pg.locator('#loShareView').count() == 1 and await pg.locator('#loShareView [data-bact="apply"], #loShareView [data-opapply]').count() == 0, 'public shared build viewer: read only, no Apply')

        # ---- signed in, one saved build, opt-in off ----
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'})); localStorage.setItem('applyPerks','0')")   # 05H hotfix: an account that chose read only
        await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=20000)
        await pg.evaluate("Loadouts.store().save('%s', Loadouts.normalize(%s), { mode: 'new' }).then(() => loadBuilds(acctTicket())).then(() => render())" % (OWNER, json.dumps(BUILD)))
        await pg.wait_for_selector('#loMine [data-bact="apply"]')
        check(await pg.evaluate("ApplyLoadout.enabled(localStorage, 'B1:42')") is False, 'read only chosen: Apply is off for the account')
        await pg.click('#loMine [data-bact="apply"]'); await pg.wait_for_selector('#laReview')
        check(await pg.is_visible('#laOff'), 'off: the dialog says so and links to Settings')
        p0 = STATE['profiles']
        await pg.click('#laReview'); await pg.wait_for_selector('#laSteps', timeout=15000)
        check(STATE['profiles'] == p0 + 1 and '310' in STATE['comps'][-1], 'review: one fresh read with plug data %s' % STATE['comps'][-1])
        steps = await pg.eval_on_selector_all('#laSteps .la-step', 'e=>e.map(x=>x.innerText.replace(/\\n/g," "))')
        print(steps)
        kinds = await pg.evaluate("state.ap.plan.run.map(n => state.ap.plan.steps[n].kind + ':' + state.ap.plan.steps[n].slot)")
        check(kinds == ['pull:kinetic', 'pull:helmet', 'pull:arms', 'equip:kinetic', 'equip:helmet', 'equip:arms', 'mod:helmet'], 'plan: moves, then equips, then the mod %s' % kinds)
        check(await pg.inner_text('#laReady') == 'Ready', 'readiness Ready')
        check(await pg.is_disabled('#laOk') and await pg.is_disabled('#laGo'), 'off: confirmation and Apply disabled')
        await pg.screenshot(path=_paths.out('apply_review_off.png'))
        check(not W['actions'], 'nothing sent while off')
        await pg.click('#laClose')

        # ---- Settings: per account opt-in ----
        await pg.goto(BASE + 'index.html#settings-general'); await pg.wait_for_selector('#gameChangesOn', state='attached')
        await pg.wait_for_function("!document.getElementById('gameChangesOn').disabled", timeout=15000)
        await pg.evaluate("(() => { const c = document.getElementById('gameChangesOn'); c.checked = true; c.dispatchEvent(new Event('change')); })()"); await pg.wait_for_timeout(200)   # 05H hotfix: the one Allow In-Game Changes setting
        v = await pg.evaluate("JSON.parse(localStorage.getItem('applyLoadouts'))")
        check(v == {'v': 1, 'owners': {OWNER: 1}}, 'Settings: on for this account only %s' % v)

        # ---- apply ----
        await pg.goto(URL + '#loadouts'); await pg.wait_for_selector('#loMine [data-bact="apply"]', timeout=20000)
        await pg.click('#loMine [data-bact="apply"]'); await pg.click('#laReview'); await pg.wait_for_selector('#laOk:not([disabled])', timeout=15000)
        await pg.check('#laOk')
        await pg.screenshot(path=_paths.out('apply_review.png'))
        await pg.dblclick('#laGo')
        await pg.wait_for_selector('#laReport', timeout=30000)
        acts = ACTIONS()
        check(acts == ['TransferItem'] * 3 + ['EquipItem'] * 3 + ['InsertSocketPlugFree'], 'only the reviewed actions, once each, in order (double click sent nothing twice) %s' % acts)
        check(W['actions'][0][1] == {"itemReferenceHash": 2001, "stackSize": 1, "transferToVault": False, "itemId": "K9", "characterId": "w1", "membershipType": 3}, 'transfer body %s' % W['actions'][0][1])
        check(W['actions'][3][1] == {"itemId": "K9", "characterId": "w1", "membershipType": 3}, 'equip body')
        check(W['actions'][6][1] == {"plug": {"socketIndex": 3, "socketArrayType": 0, "plugItemHash": 9101}, "itemId": HELM, "characterId": "w1", "membershipType": 3}, 'socket body')
        check(where(HELM) == 'eq' and where(ARMS) == 'eq' and where('K9') == 'eq' and plugat(HELM, 3) == 9101, 'the world shows the build')
        rep = await pg.inner_text('#laReport')
        check('Done' in rep and '7 changes' in rep, 'report: done, confirmed by Bungie %s' % rep)
        log = await pg.evaluate("localStorage.getItem('loApplyLog')")
        check(log and 'Fixture Apply' in log and HELM not in log and 'K9' not in log and 'w1' not in log, 'sanitized log, no ids')
        await pg.click('#laClose'); await pg.wait_for_timeout(800)
        # second run: nothing to do
        await pg.click('#loMine [data-bact="apply"]'); await pg.click('#laReview'); await pg.wait_for_selector('#laSteps', timeout=15000)
        check(await pg.evaluate("state.ap.plan.counts.apply") == 0 and await pg.is_disabled('#laOk'), 'second review: nothing to send')
        await pg.click('#laClose')

        # ---- stale: the inventory changes between the review and the click ----
        for iid in (HELM, ARMS, 'K9'): find(iid)[1][4] = 'vault'
        for a in ARMOR:
            if a[0] in ('3100000000', '3200000000'): a[4] = 'eq'
        find('K1')[1][4] = 'eq'
        await pg.evaluate("scan({ force: true })"); await pg.wait_for_timeout(800)
        n0 = len(W['actions'])
        await pg.click('#loMine [data-bact="apply"]'); await pg.click('#laReview'); await pg.wait_for_selector('#laOk:not([disabled])', timeout=15000); await pg.check('#laOk')
        find(ARMS)[1][4] = 'inv'   # moved in game after the review
        await pg.click('#laGo'); await pg.wait_for_function("state.ap && state.ap.phase === 'review' && /changed since you confirmed/.test(document.getElementById('laBox').innerText)", timeout=20000)
        check(len(W['actions']) == n0, 'stale plan: nothing sent, the new plan is shown for a new confirmation')

        # ---- a Bungie error mid run, then the rest and a reviewed restore ----
        await pg.check('#laOk'); W['fail'] = {n0 + 4: (1634, 'You must be in orbit, a social space, or offline (DestinyItemActionForbidden)')}
        await pg.click('#laGo'); await pg.wait_for_selector('#laReport', timeout=30000)
        rep = await pg.inner_text('#laBox')
        check('Partly applied' in rep and 'Failed' in rep and 'Not tried' in rep, 'partial: what landed stays, failed and not tried listed %s' % rep[-400:].replace(chr(10), ' '))
        check(await pg.locator('#laRetry').count() == 1 and await pg.locator('#laRestore').count() == 1, 'Review the rest and Review a restore offered')
        W['fail'] = {}
        n1 = len(W['actions'])
        await pg.click('#laRestore'); await pg.wait_for_selector('#laOk:not([disabled])', timeout=15000)
        rs = await pg.evaluate("state.ap.plan.run.map(n => state.ap.plan.steps[n].kind)")
        check(rs and 'vault' in rs and 'equip' in rs and set(rs) <= {'vault', 'equip'} and len(W['actions']) == n1, 'restore is a new plan (the weapon equipped before equipped again, items back to the vault), nothing sent before confirming %s' % rs)
        await pg.check('#laOk'); await pg.click('#laGo'); await pg.wait_for_selector('#laReport', timeout=30000)
        check(where('K9') == 'vault' and where(HELM) == 'vault', 'restore ran: moved items back in the vault')
        await pg.click('#laClose'); await pg.wait_for_timeout(500)

        # ---- cross-tab: one apply per account at a time ----
        pg2 = await ctx.new_page(); pg2.on('pageerror', lambda e: perr.append(str(e))); pg2.on('dialog', on_dialog)
        await pg2.goto(URL + '#loadouts'); await pg2.wait_for_selector('#loMine [data-bact="apply"]', timeout=20000)
        for p in (pg, pg2):
            await p.click('#loMine [data-bact="apply"]'); await p.click('#laReview'); await p.wait_for_selector('#laOk:not([disabled])', timeout=15000); await p.check('#laOk')
        W['slow'] = 0.6; n2 = len(W['actions']); planned = await pg.evaluate("state.ap.plan.counts.apply")
        await pg.click('#laGo'); await pg.wait_for_function("state.ap.phase === 'run'"); await pg.wait_for_timeout(300)
        await pg2.click('#laGo'); await pg2.wait_for_selector('#laReport', timeout=20000)
        t2 = await pg2.inner_text('#laReport')
        await pg.wait_for_selector('#laReport', timeout=40000)
        check('Another tab is applying' in t2 and len(W['actions']) - n2 == planned, 'second tab refused while the first applies; only the first tab sent %s' % t2)
        await pg2.close(); await pg.click('#laClose')

        # ---- account switch mid run ----
        for iid in (HELM, ARMS, 'K9'): find(iid)[1][4] = 'vault'
        await pg.evaluate("scan({ force: true })"); await pg.wait_for_timeout(800)
        await pg.click('#loMine [data-bact="apply"]'); await pg.click('#laReview'); await pg.wait_for_selector('#laOk:not([disabled])', timeout=15000); await pg.check('#laOk')
        n3 = len(W['actions']); W['slow'] = 0.8
        await pg.click('#laGo'); await pg.wait_for_function("state.ap.phase === 'run'"); await pg.wait_for_timeout(900)
        W['acct'] = 'B'
        # 05H hotfix: the second account chose read only; turning the first one on never changes it
        await pg.evaluate("(() => { const v = JSON.parse(localStorage.getItem('gameChanges') || '{\"v\":1,\"owners\":{}}'); v.owners['B2:77'] = { on: false, src: 'user' }; localStorage.setItem('gameChanges', JSON.stringify(v)); })(); localStorage.setItem('auth', JSON.stringify({token:'T2',exp:Date.now()+3600e3,bnetId:'B2'})); accountReset('test')")
        await pg.wait_for_timeout(3000)
        sent = len(W['actions']) - n3
        check(0 < sent < 7, 'account switch: stopped before the remaining writes (%d sent)' % sent)
        check(await pg.is_hidden('#loApply'), 'account switch closes the dialog')
        check(await pg.evaluate("ApplyLoadout.enabled(localStorage, 'B2:77')") is False, 'the other account keeps its own read only choice')
        W['slow'] = 0; W['acct'] = 'A'
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.reload(); await pg.wait_for_selector('#loMine [data-bact="apply"]', timeout=20000)

        # ---- template with two copies of one item: no guess ----
        # 05M M28: confirmed by reading loadouts.html directly, then by a forced reproduction (not just
        # inferred): scan()'s own `force` option is never read by scan() itself -- every "force: true" call
        # site in the app (this one included, plus four more in loadouts.html) relies on a flag scan() has
        # no code for. The function's very first line is `if (state.scanning) return;`, so if anything else
        # already has a scan in flight at that exact moment, this call is silently a no-op: state.snap stays
        # whatever it already was, without the new duplicate helmet this fixture just added. Forced directly
        # (state.scanning held true for part of a second, then for a real held /Profile/ read, each run 3x
        # against this fix and 3x against the prior single-shot-plus-sleep version): the old version failed
        # every time under the forced guard, this one recovered every time. One unforced, anomalous run was
        # also seen locally showing the same missing-candidate shape, but its exact trigger was not pinned
        # down (candidates: this page's own post-reload scan() from afterLoad(), or a 'focus' handler whose
        # 30s-staleness gate can't yet apply before the first scan ever sets state.lastScan) -- reported as
        # unexplained, not claimed as proof on its own; the forced reproduction above is the real evidence.
        # The old fixed sleep never addressed any of this: waiting longer doesn't make a silently no-op'd
        # call retroactively run. Fix: call scan({force:true}) and actually verify state.snap reflects the
        # new instance; if a stale snapshot still raced ahead of it, wait for state.scanning to clear and
        # call it again -- bounded, and only while the real condition this test needs is still false, never
        # a blind extra wait. (Recorded for the owner, not changed here: scan()'s own ignored `force` option
        # looks like an app gap in loadouts.html -- it would just as silently skip a production caller's own
        # re-read, e.g. the post-apply refresh at lines 1373/1609, if another scan happened to be running at
        # that moment. Application changes are not authorized by this work.)
        ARMOR.append(['3101999999', find(HELM)[1][1], 2, 'helmet', 'vault', False, find(HELM)[1][6]]); inst['3101999999'] = dict(inst[HELM]); sockets['3101999999'] = json.loads(json.dumps(sockets[HELM]))
        got_it = await pg.evaluate("""async () => {
            for (let i = 0; i < 10; i++) {
                while (state.scanning) await new Promise(r => setTimeout(r, 100));
                await scan({ force: true });
                if (Object.keys((state.snap || {}).items || {}).includes('3101999999')) return true;
            }
            return false;
        }""")
        check(got_it, 'DIAGNOSTIC (05M M28): state.snap reflects the newly added duplicate instance after scan({force:true}), retried while it did not')
        await pg.evaluate("Loadouts.store().save('%s', Object.assign(Loadouts.toTemplate(Loadouts.normalize(%s)), { name: 'Fixture Template' }), { mode: 'new' }).then(() => loadBuilds(acctTicket())).then(() => render())" % (OWNER, json.dumps(BUILD)))
        await pg.wait_for_selector('#loImported [data-bact="apply"]')
        await pg.click('#loImported [data-bact="apply"]'); await pg.wait_for_selector('[data-lapick]')
        picks = await pg.eval_on_selector_all('[data-lapick]', 'e=>e.map(x=>[x.value, x.options.length])')
        pick_values = await pg.eval_on_selector_all('[data-lapick]', 'e=>e.map(x=>[...x.options].map(o=>o.value))')
        check(picks[0] == ['', 3] and picks[1] == ['', 3] and picks[2][0] == ARMS, 'template: one copy picked for you only when you own exactly one (arms); two Fatebringers and two helmets need your pick %s' % picks)
        # strengthened (05M M28): the earlier version only checked option COUNTS, which a coincidental match
        # could satisfy without the actual candidate being present -- check the real ids now
        check('3101999999' in pick_values[1] and HELM in pick_values[1], 'both helmet copies (not just a matching count) are actually offered as candidates %s' % pick_values[1])
        await pg.click('#laReview'); await pg.wait_for_selector('#laSteps', timeout=15000)
        check(await pg.inner_text('#laReady') == 'Theoretical' and 'No copy chosen' in await pg.inner_text('#laSteps'), 'unpicked copy: listed, nothing guessed')
        # secondary guard (05M M28): A.map/A.choices are built once when the dialog opens and are never
        # rebuilt by Review (apReview()/apPlan() only assign plan/read/defs onto the dialog state, confirmed
        # by reading loadouts.html), so this should never actually wait -- kept as a specific, readable
        # failure point instead of Playwright's generic 30s "did not find some options" if that ever changes
        await pg.wait_for_function("!!document.querySelector('[data-lapick=\"1\"] option[value=\"3101999999\"]')", timeout=10000)
        await pg.select_option('[data-lapick="1"]', '3101999999'); await pg.click('#laReview'); await pg.wait_for_selector('#laSteps', timeout=15000)
        ids = await pg.evaluate("state.ap.plan.steps.filter(s => s.slot === 'helmet').map(s => s.id)")
        check(ids and all(i == '3101999999' for i in ids), 'the picked copy is the one planned %s' % ids)
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
        ov = await pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        check(ov <= 1, 'phone: no horizontal overflow in the dialog (%d)' % ov)
        await pg.screenshot(path=_paths.out('apply_review_mobile.png'))
        await pg.set_viewport_size({'width': 1440, 'height': 1000})
        await pg.click('#laClose')

        bad = [a for a in W['actions'] if not any(k in a[0] for k in ('/Actions/Items/TransferItem/', '/Actions/Items/EquipItem/', '/Actions/Items/InsertSocketPlugFree/'))]
        check(not bad, 'only TransferItem, EquipItem and InsertSocketPlugFree were ever sent %s' % bad[:2])
        check(not [u for u in STATE['reqs'] if 'PullFromPostmaster' in u or 'Loadouts/' in u or 'SetLockState' in u or 'EquipItems' in u], 'never the Postmaster, locks, bulk equip or in-game loadout slots')
        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
