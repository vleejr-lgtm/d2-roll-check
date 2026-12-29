"""Task 05E: Safe Apply Loadouts on loadouts.html (applyloadout.js). Fixtures only: a mocked Bungie world that the
three allowed actions change (tests/applylo_world.py), page from a real http origin, two tabs for the cross-tab lock.
Covers: signed out and public viewer read only, Apply on a saved build, review with the opt-in off (plan shown, nothing
sendable), the per account opt-in in Settings (applyPerks does not enable it, another account stays off), exact request
bodies and order (moves, equips, then mods), read back report, sanitized log, no-op second run, stale plan refused,
double click, Bungie error mid run (partial report, Review the rest, reviewed restore), cross-tab concurrency, account
switch mid run, template with two copies (no guess, pick required), only the three action endpoints, desktop and phone
screenshots without horizontal overflow.

05M M09 (Phase 3): one focused WebKit pass at the end, in its own browser and its own fresh context (separate
IndexedDB/localStorage, so it never touches the Chromium-only saved builds above), using the shared mocked world's
own Warlock chest/legs k=1 instances ('3301000000', '3401000000') -- both start in the vault and neither is ever
referenced anywhere else in this file, so this pass cannot interfere with the Chromium flow's own item-location
expectations regardless of run order. Covers: a saved build, the explicit Allow In-Game Changes opt-in through
Settings (not a localStorage shortcut), Review before execution, the exact planned action sequence, confirmation,
mocked TransferItem/EquipItem/InsertSocketPlugFree requests in the correct order, the final read-back report, and no
duplicate or unplanned request. It does not duplicate the Chromium suite's double-click guard, Bungie-error-mid-run
recovery, cross-tab concurrency or account-switch-mid-run coverage above -- cross-tab/account-isolation edge cases
are M28's scope, not M09's. tests/e2e_apply.py (the separate My Weapons "Apply god perks" flow) is out of scope for
this file and for M09; it remains a known, named gap, not a silently dropped one.

CI-observed (not locally reproducible) flake, its confirmed root cause, and the generalized fix:

Two separate GitHub Actions runs saw `webkit: no page errors` fail with WebKit's own CORS wording ("<url> due to
access control checks.") for an ambient manifest lookup -- after every functional Apply assertion (review,
confirm, exact action bodies/order, the report) had already passed cleanly, every time. The first run named
three hashes (DestinyInventoryItemDefinition/5001, /5002, /5003, the always-equipped subclass's super/aspect/
fragment names). A narrower fix targeting exactly those three hashes was verified clean on three CI attempts for
those hashes specifically -- then a second CI run failed on a *fourth*, different hash (/62013/, confirmed by
computing `62000 + STATS.index('Health')*10 + STATS.index('Grenade')` against `tests/e2e_build_creator.py`'s own
`TUNE` formula: a Tier-5 armor-tuning plug on a piece of equipped gear unrelated to either the three original
hashes or this pass's own build), proving the flake is not limited to any fixed hash list.

**Confirmed root cause** (traced to an exact file and line, not a hypothesis): `loadouts.html`'s `loadPlugDefs()`
(loadouts.html:656-665) gathers every plug hash from every equipped item's sockets across every character, plus
every in-game loadout slot's items -- up to 600 distinct hashes -- and resolves them through `entMany()`/`ent()`
(core.js:696-727). `scan()` calls it **fire-and-forget** (loadouts.html:771: `loadPlugDefs(snap).then(() => {
... render() ... })`, with the code's own comment reading "plug names and kinds ... load after the first draw,
then redraw in place"), and `loadPlugDefs`'s own catch block (loadouts.html:664) swallows any individual
failure and never rethrows. `ent()` retries a transient failure at delays of 0, 1500 and 4000ms (core.js:705) --
up to 5.5s total. Since this background work is never awaited by anything in this pass's own explicit flow, and
since any one of potentially dozens of ambient hashes can be the one that transiently fails first on a loaded,
parallel CI runner (never observed locally), its retry chain is not guaranteed to finish before this pass closes
its WebKit context -- confirmed, not assumed: no service-worker involvement (this pass serves over plain http,
so the service worker never registers), and no route-handler exception (the mock-integrity checks below prove
route() handling itself works correctly for every hash it is asked about, every time).

DIAGNOSTIC BRANCH (owner-authorized, read-only investigation, not merged): this pass additionally records a
request-by-request lifecycle (request/response/requestfinished/requestfailed, mock-route entry/outcome, console,
worker creation, and the navigation phase active when each fired) to tests/out/apply_loadout_webkit_lifecycle.json
via _paths.out(), unconditionally (a try/finally), so a reproduction in CI leaves full evidence behind. It adds no
new check(), weakens no existing one, and changes no retry/assertion behavior.

Four designs were tried and rejected before the final one, each disproved by direct, uncommitted local
negative-control testing or by CI itself:
  - A quiet-timer wait cannot tell a hash that never started at all apart from one that quietly succeeded.
  - A per-hash request-lifecycle tracker (request/requestfinished/requestfailed) is not a usable "the mock, not
    the real network, answered this" signal: this machine (and GitHub's own runners) have real outbound internet
    access, so a hash forced past the mock still reaches the real www.bungie.net and gets some real HTTP
    response, and `requestfinished` fires for that regardless of status code or of whether the page's own
    fetch() can actually read the body past CORS.
  - A design hardcoded to exactly the three originally-named hashes (`ent()` direct check + route-hit counter +
    response-body fixture-name match) is exactly what CI's second run disproved: correct and fully verified for
    those three, but blind to the fourth, different hash that failed next.
  - A generalized design that computed its hash set purely from the *current* `state.snap` (mirroring
    `loadPlugDefs`'s own gathering logic, forcing a fresh `loadPlugDefs(state.snap)` resolution) was still
    disproved by a *third* CI run: it verified its own 25-hash set 100% clean, every time, yet the run still
    failed on three more hashes outside that set. Root cause: this pass's several navigations (initial load,
    after the Settings round trip, Review's own "fresh profile read") each trigger their own fire-and-forget
    `loadPlugDefs()` call against a *different, point-in-time* `state.snap` reference. An earlier call's
    underlying `entMany()`/`ent()` requests keep running in the background even after a later scan replaces
    `state.snap` out from under it (`loadPlugDefs`'s own re-render guard, `if (state.snap === snap && ...)`,
    only gates the *re-render*, never the in-flight network calls themselves) -- so a hash belonging only to an
    already-superseded snap can still be mid-retry, invisible to any check that only reads the *current* snap.

**Final, generalized design** -- no fixed hash list anywhere, and not limited to any single snap's own hash set:
  1. A page-level `request` listener (registered once, at page creation, before any navigation) accumulates
     `all_hashes_seen` -- every `DestinyInventoryItemDefinition` hash this pass's page *ever* attempted to fetch,
     for the pass's entire lifetime, independent of which scan()/snap triggered it or whether route() even saw
     it (it lives on the page, not inside the route handler).
  2. The verified hash set is the *union* of that accumulator and `loadPlugDefs`'s own gathering logic
     (loadouts.html:657-659) applied to the *current* `state.snap` -- belt-and-suspenders, since (1) alone
     already subsumes it in practice, but (2) costs nothing extra and documents the intent precisely.
  3. Every hash in that union is resolved directly through the app's own `ent()` (core.js:696 -- the exact
     function both `loadPlugDefs` and the equipped-now panel call), run in parallel and awaited inside this
     still-live context, riding out `ent()`'s own 0/1.5s/4s retry schedule (core.js:705) for whichever hash
     needs it. Bounded at 20s total (confirmed in isolation: an actually-unresolving `page.evaluate()` call
     makes `asyncio.wait_for` raise `TimeoutError` cleanly, converted into a named, bounded failure, never a
     hang).
  4. A counting wrapper around the shared `make_route()` factory (defined here only; `applylo_world.py`'s own
     `make_route` is never modified), keyed dynamically by the hash parsed from each request URL, asserts OUR
     OWN route handler was actually invoked for every hash in the union -- one that escapes interception
     entirely leaves its count at 0.
  5. Asserts every resolved name matches this fixture's own `DEFS` dict (`tests/e2e_build_creator.py`'s fixture
     part) for that exact hash -- these are synthetic, test-only plug names, so no real bungie.net response or
     stale value from elsewhere could plausibly match.

**Negative-control evidence** (each run in its own process, per the owner's instruction, after an earlier
combined-process attempt was found to reuse `applylo_world.py`'s shared, module-level fixture state across two
`run_once()` calls, contaminating the second with the first's already-applied build -- a bug in the diagnostic
itself, corrected before being relied on):
  - **Bypass** (one dynamically-discovered hash routed through `rt.continue_()` to the real network): checks 3
    and 5 fail by name for exactly that hash; the Apply flow, the report, and every other hash are unaffected.
  - **Mock failure** (the route answers that one hash with a genuine Bungie-shaped error instead of fulfilling
    it): same two checks fail by name, same clean isolation.
  - **Left unresolved** (the route never answers that one hash at all): within the full Apply flow, this is
    caught *earlier*, by the Review step's own pre-existing timeout, before reaching this pass's own check --
    traced to `entMem`'s single shared promise per hash (core.js:698): `loadPlugDefs`'s background call and
    Review's own rendering both await the same pending promise for a hash they both need, so a permanently-hung
    mock blocks whichever caller needs it first. This is a genuine, confirmed, additional safety net in the real
    application, not a gap in this check -- and the bound mechanism itself (`asyncio.wait_for` around a
    never-resolving `page.evaluate()`) was separately confirmed in isolation to raise cleanly within its timeout.
Changes no other assertion, no mocked request, no count and no ordering."""
import json, asyncio, os, sys, time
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
WK_CHEST, WK_LEGS = '3301000000', '3401000000'   # Warlock chest/legs k=1: both start in the vault, untouched elsewhere in this file
WK_BUILD = {"id": "lo_fixture_webkit", "name": "WebKit Apply", "cls": 2, "form": "owned", "account": {"membershipType": 3, "membershipId": "42"},
            "items": [{"slot": "chest", "hash": find(WK_CHEST)[1][1], "id": WK_CHEST, "res": "exact", "equip": True, "plugs": [{"socket": 3, "hash": 9101}]},
                      {"slot": "legs", "hash": find(WK_LEGS)[1][1], "id": WK_LEGS, "res": "exact", "equip": True}],
            "provenance": {"source": "blank"}}
WSTATE = {'reqs': [], 'comps': [], 'profiles': 0}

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

        # ---- a browser without Web Locks: refused before the run ----
        n9 = len(W['actions'])
        await pg.click('#loMine [data-bact="apply"]'); await pg.click('#laReview'); await pg.wait_for_selector('#laOk:not([disabled])', timeout=15000); await pg.check('#laOk')
        await pg.evaluate("Object.defineProperty(navigator, 'locks', { get: () => undefined, configurable: true }); 0"); await pg.click('#laGo'); await pg.wait_for_selector('#laReport', timeout=20000)
        check(len(W['actions']) == n9 and 'cannot change items safely' in await pg.inner_text('#laReport'), 'no Web Locks: Apply sends nothing and says why')
        await pg.evaluate("delete navigator.locks; 0"); await pg.click('#laClose'); await pg.wait_for_timeout(300)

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
        # 05M M28: scan()'s own `force` option is never read by scan() itself, so a scan already in flight
        # (its first line is `if (state.scanning) return;`) can make "scan({force:true})" a silent no-op,
        # leaving state.snap without the duplicate helmet just added above. Confirmed by forced reproduction
        # (old code failed, this fix recovered, every time); full evidence, the two reproductions, the
        # unexplained single anomalous run, and the app-level gap this points to in loadouts.html (not fixed
        # here) are in this change's PR description, not repeated here. The fix below re-issues the real
        # scan rather than waiting longer, bounded by total elapsed time so it can never hang.
        ARMOR.append(['3101999999', find(HELM)[1][1], 2, 'helmet', 'vault', False, find(HELM)[1][6]]); inst['3101999999'] = dict(inst[HELM]); sockets['3101999999'] = json.loads(json.dumps(sockets[HELM]))
        got_it = await pg.evaluate("""async () => {
            const deadline = Date.now() + 15000;   // 05M M28: total bound for the whole rescan below, not per attempt
            // races a promise against the time actually left on the deadline -- including the awaited
            // scan() call itself, not just the loop's own bookkeeping around it, so a scan() that never
            // settles cannot hang this past the deadline either
            const withDeadline = (p, label) => {
                const left = deadline - Date.now();
                if (left <= 0) return Promise.resolve({ ok: false, why: label + ': the 15s deadline was already spent' });
                return Promise.race([
                    p.then(() => ({ ok: true }), e => ({ ok: false, why: label + ' rejected: ' + (e && e.message || e) })),
                    new Promise(r => setTimeout(() => r({ ok: false, why: label + ' did not settle within the remaining time (15s total)' }), left))
                ]);
            };
            for (let i = 0; i < 10; i++) {
                const cleared = await withDeadline((async () => { while (state.scanning && Date.now() < deadline) await new Promise(r => setTimeout(r, 100)); })(), 'a scan already in flight');
                if (!cleared.ok) return cleared.why;
                if (Date.now() > deadline) return 'ran out of time before scan({force:true}) could be called';
                const scanned = await withDeadline(scan({ force: true }), 'scan({force:true})');
                if (!scanned.ok) return scanned.why;
                if (Object.keys((state.snap || {}).items || {}).includes('3101999999')) return true;
                if (Date.now() > deadline) return 'the duplicate instance never appeared in state.snap within 15s';
            }
            return 'gave up after 10 attempts without the duplicate instance appearing in state.snap';
        }""")
        check(got_it is True, 'DIAGNOSTIC (05M M28): state.snap reflects the newly added duplicate instance after scan({force:true}), retried while it did not'
              + ('' if got_it is True else (' -- ' + str(got_it))))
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
        # 05M M28: belt-and-suspenders -- Review never rebuilds the candidate list, so this should resolve
        # at once; kept so a future regression names the missing option instead of Playwright's generic
        # 30s "did not find some options"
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

        # ---- 05M M09 (Phase 3): WebKit Apply pass (see module docstring) ----
        wk = await pw.webkit.launch()
        wctx = None; life = None; all_hashes_seen = set(); mock_hits = {}; lpd_evidence = []
        try:
            wctx = await wk.new_context(viewport={'width': 1440, 'height': 1000})
            # DIAGNOSTIC (owner-authorized, local-only, not yet committed): direct Promise capture of the
            # specific loadPlugDefs(snap) invocation the relevant scan() triggers (loadouts.html:656-665,771),
            # installed via add_init_script() so it is in place before any page script runs, on every
            # navigation in this context. Registering our own DOMContentLoaded listener here (before any page
            # script) guarantees it fires before afterLoad's own DOMContentLoaded listener (registered later,
            # during loadouts.html's own inline script execution) -- DOM listeners on the same target/event
            # fire in registration order, so this is deterministic, not racy, and needs no fixed delay.
            # window.loadPlugDefs is already the real function by the time any DOMContentLoaded listener
            # fires (confirmed: function-declaration hoisting completes before that event). Each invocation
            # gets its own epoch and its own record (never a single overwritten slot), so an unexpected
            # second/overlapping scan can never be mistaken for the one the test is actually waiting on.
            # Mirrors loadPlugDefs' own hash-gathering + !state.plugDefs[h] filter + 600-hash cap (the exact
            # lines cited above) to capture precisely which hashes THIS invocation asked for, then verifies
            # each one is genuinely populated afterward -- ground truth against state.plugDefs itself, not
            # inferred from entMany()'s own per-hash console.warn (which never reaches loadPlugDefs' outer
            # catch) or from network quiescence.
            LPD_CAPTURE_INIT = """(() => {
              window.__lpd = { nextEpoch: 0, curEpoch: 0, records: {} };
              // DIAGNOSTIC fix (owner review, PR #120 CI finding): scan() fires a SECOND, structurally
              // identical fire-and-forget background call -- OptView.ingest(p, snap, t) (loadouts.html:773),
              // whose own discoverMods() (optimizerview.js:118-120) calls entMany('DestinyInventoryItemDefinition',
              // ...) for one base armor-item hash per occupied slot. This was the actual cause of PR #120's
              // CI failure (hashes 40000-40400, the e2e_build_creator.py armor-item hash formula, not a plug
              // hash loadPlugDefs() would ever ask for). OptView.ingest is a plain object property
              // (window.OptView = { ..., ingest, ... }, optimizerview.js:1319), not a top-level function
              // declaration, so it has none of loadPlugDefs' hoisting-overwrite race to begin with -- it is
              // already the real function by the time optimizerview.js's own <head> script finishes, long
              // before DOMContentLoaded.
              window.__ing = { nextEpoch: 0, records: {} };
              // Every DestinyInventoryItemDefinition entMany() call on the page, any caller, for the whole
              // pass (owner review item 2 of the second round): discoverMods() keeps its own entMany()
              // result in a local `defs` variable it never persists to O.full (optimizerview.js:118-135) --
              // checking O.full for those hashes was a bug in an earlier version of this correction, not a
              // finding about the app. entFailed(out) (core.js:745) is the app's OWN authoritative per-call
              // miss signal, keyed off the exact object entMany() returned -- recorded here for every call,
              // not inferred from where (or whether) the results get written afterward.
              window.__entManyLog = [];
              // Every non-empty write to OptView.opt().loadErr, via a property setter trap (owner review item
              // 2 of the second round): it is one shared slot that a later ingest() or OptView.clear() can
              // silently overwrite or clear, so reading it once after the fact can hide an earlier genuine
              // structural failure. Trapped instead of read-before/after.
              window.__ingLoadErrLog = [];
              const origWarn = console.warn;
              console.warn = function(...args){
                const rec = window.__lpd.records[window.__lpd.curEpoch];
                if (rec){
                  if (args[0] === 'plug definitions') rec.warnOuter.push({ at: Date.now(), msg: args.slice(1).map(String).join(' ') });
                  else if (args[0] === 'DestinyInventoryItemDefinition') rec.warnPerHash.push({ at: Date.now(), hash: args[1], msg: String(args[2]) });
                }
                return origWarn.apply(console, args);
              };
              document.addEventListener('DOMContentLoaded', () => {
                if (typeof window.loadPlugDefs !== 'function') return;
                const real = window.loadPlugDefs;
                window.loadPlugDefs = function(snap){
                  window.__lpd.nextEpoch++;
                  const myEpoch = window.__lpd.nextEpoch;
                  window.__lpd.curEpoch = myEpoch;
                  const hs = new Set();
                  for (const cid in snap.equipped) for (const slot in snap.equipped[cid]) for (const h of snap.sockets[snap.equipped[cid][slot]] || []) if (h) hs.add(h);
                  for (const cid in snap.game) for (const g of snap.game[cid]) for (const x of g.items) for (const h of x.plugs) hs.add(h);
                  const want = [...hs].filter(h => !state.plugDefs[h]).slice(0, 600);
                  // snapOkAtCall: captured synchronously, at the exact moment this invocation starts -- not a
                  // post-hoc comparison (which races against the app's OWN other legitimate background scans,
                  // e.g. autoStats()'s setTimeout(() => scan({silent:true}), 0) once a saved build has armor,
                  // and would then wrongly flag an unrelated, intended rescan as an identity problem)
                  const rec = { status: 'running', want, snapRef: snap, snapOkAtCall: (snap === state.snap), warnOuter: [], warnPerHash: [], error: null, promise: null };
                  window.__lpd.records[myEpoch] = rec;
                  const p = real.call(this, snap);
                  rec.promise = p;
                  p.then(() => { rec.status = 'done'; }, (e) => { rec.status = 'error'; rec.error = (e && e.message) || String(e); });
                  return p;
                };
                if (typeof window.entMany === 'function'){
                  const realEntMany = window.entMany;
                  window.entMany = async function(type, hashes){
                    const out = await realEntMany.call(this, type, hashes);
                    if (type === 'DestinyInventoryItemDefinition'){
                      const miss = (typeof entFailed === 'function') ? entFailed(out) : null;
                      window.__entManyLog.push({ t: Date.now(), requested: [...new Set((hashes || []).filter(Boolean))],
                        succeeded: Object.keys(out).map(Number), missN: miss ? miss.n : 0,
                        missFirst: (miss && miss.first) ? String(miss.first.message || miss.first) : null });
                    }
                    return out;
                  };
                }
                if (window.OptView && typeof window.OptView.ingest === 'function'){
                  const realIngest = window.OptView.ingest;
                  const ASLOTS = ['helmet', 'arms', 'chest', 'legs', 'class'];
                  const O_ref = window.OptView.opt();
                  let _loadErr = O_ref.loadErr || '';
                  Object.defineProperty(O_ref, 'loadErr', {
                    configurable: true,
                    get(){ return _loadErr; },
                    set(v){ _loadErr = v; if (v) window.__ingLoadErrLog.push({ t: Date.now(), msg: v }); }
                  });
                  window.OptView.ingest = function(p, snap, t){
                    window.__ing.nextEpoch++;
                    const myEpoch = window.__ing.nextEpoch;
                    // want1 mirrors ingest()'s own pass1 (optimizerview.js:83-85), computable directly from
                    // p/snap with no dependency on intermediate results, and IS written to O.full by
                    // fullDefs0() (optimizerview.js:72) -- a valid ground-truth target, unlike discoverMods'
                    // own base-item hashes (see __entManyLog above for those instead).
                    let want1 = [];
                    try {
                      const ic = (p && p.itemComponents) || {}, so = (ic.sockets || {}).data || {};
                      const armor = Object.values(snap.items || {}).filter(r => r.it === 2 && ASLOTS.includes(r.slot));
                      for (const r of armor) for (const s of ((so[r.id] || {}).sockets || [])) if (s && s.plugHash) want1.push(s.plugHash);
                      for (const c of (snap.chars || [])){ const sid = (snap.equipped[c.id] || {}).subclass; for (const h of (sid && snap.sockets[sid]) || []) if (h) want1.push(h); }
                    } catch (e) {}
                    const rec = {
                      status: 'running', snapRef: snap, ticketRef: t,
                      ticketLiveAtCall: (typeof ticketLive === 'function') ? ticketLive(t) : null,
                      want1, startedAt: Date.now(), settledAt: null, error: null, promise: null
                    };
                    window.__ing.records[myEpoch] = rec;
                    const p2 = realIngest.call(this, p, snap, t);
                    rec.promise = p2;
                    p2.then(() => { rec.status = 'done'; rec.settledAt = Date.now(); },
                            (e) => { rec.status = 'error'; rec.error = (e && e.message) || String(e); rec.settledAt = Date.now(); });
                    return p2;
                  };
                }
              }, { once: true });
            })();"""
            await wctx.add_init_script(LPD_CAPTURE_INIT)
            LPD_START_TIMEOUT_S = 10.0
            LPD_SETTLE_TIMEOUT_S = 20.0
            LPD_DRAIN_TIMEOUT_S = 30.0
            async def _wait_for_epoch_start(wpg, ns, scan_label, target, kind):
                t0 = time.time()
                while True:
                    if await wpg.evaluate('!!(window.%s && window.%s.records && window.%s.records[%d])' % (ns, ns, ns, target)):
                        return True
                    if time.time() - t0 > LPD_START_TIMEOUT_S:
                        check(False, 'webkit: %s() for %s (epoch %d) was never invoked within %ss' % (kind, scan_label, target, LPD_START_TIMEOUT_S))
                        lpd_evidence.append({'scan_label': scan_label, 'kind': kind, 'epoch': target, 'outcome': 'never-started'})
                        return False
                    await wpg.wait_for_timeout(50)

            async def _drain_trackers(wpg, scan_label, overall_timeout):
                # Drain phase (owner review: overlapping-scan concerns 1/2, and the PR #120 CI finding that
                # OptView.ingest() -- loadouts.html:773, a second fire-and-forget call structurally identical
                # to loadPlugDefs() -- is exactly as exposed to the same navigation-abandonment race). Both
                # window.__lpd and window.__ing are drained together: repeatedly await every epoch seen so
                # far in EITHER namespace, then re-check both for further growth (a new invocation can start
                # after the one just awaited finishes -- e.g. autoStats()'s own rescan), until one full pass
                # finds nothing new in either. Only then is it safe to navigate. Bounded by overall_timeout; a
                # genuinely stalled epoch fails by name via the per-epoch settle check inside the loop.
                t0 = time.time()
                drained = {'__lpd': set(), '__ing': set()}
                while True:
                    grew = False
                    for ns in ('__lpd', '__ing'):
                        highest = await wpg.evaluate('window.%s ? window.%s.nextEpoch : 0' % (ns, ns))
                        pending = [e for e in range(1, highest + 1) if e not in drained[ns]]
                        if pending:
                            grew = True
                        for ep in pending:
                            try:
                                await asyncio.wait_for(wpg.evaluate(
                                    "(ep) => window.%s.records[ep].promise.then(() => {}, () => {})" % ns, ep),
                                    timeout=LPD_SETTLE_TIMEOUT_S)
                            except asyncio.TimeoutError:
                                check(False, 'webkit: %s epoch %d (overlapping with %s) did not settle within %ss' % (ns, ep, scan_label, LPD_SETTLE_TIMEOUT_S))
                                lpd_evidence.append({'scan_label': scan_label, 'ns': ns, 'epoch': ep, 'outcome': 'overlap-settle-timeout'})
                                return None
                            drained[ns].add(ep)
                    if not grew:
                        break
                    if time.time() - t0 > overall_timeout:
                        check(False, 'webkit: ambient background activity around %s did not finish draining within %ss' % (scan_label, overall_timeout))
                        lpd_evidence.append({'scan_label': scan_label, 'outcome': 'drain-timeout', 'drained': {k: sorted(v) for k, v in drained.items()}})
                        return None
                return drained

            async def _verify_loadPlugDefs_target(wpg, scan_label, target, drained_lpd):
                # `missing` is ground truth against state.plugDefs, not per-hash warning text (owner review,
                # correction 1) -- but since state.plugDefs is a single shared, accumulating map, a hash
                # target itself failed to resolve can still show populated here if a different, overlapping
                # invocation also wanted it and succeeded first (owner review, overlapping-scan concern 3).
                # This verifies "nothing target asked for is left unresolved after every invocation in flight
                # has finished" -- not a claim that target's own entMany() call personally resolved every one
                # of its own hashes without any help.
                snap_ok_at_call = await wpg.evaluate('window.__lpd.records[%d].snapOkAtCall' % target)
                check(snap_ok_at_call, "webkit: loadPlugDefs() for %s was called with this scan's own snap, confirmed at the moment it started (non-racy)" % scan_label)
                result = await wpg.evaluate("""(ep) => {
                    const rec = window.__lpd.records[ep];
                    const missing = rec.want.filter(h => state.plugDefs[h] === undefined || state.plugDefs[h] === null);
                    return { status: rec.status, error: rec.error, warnOuter: rec.warnOuter.slice(), warnPerHash: rec.warnPerHash.slice(), want: rec.want.slice(), missing };
                }""", target)
                lpd_evidence.append(dict(result, scan_label=scan_label, kind='loadPlugDefs', epoch=target, outcome='settled', overlapping_epochs=sorted(drained_lpd - {target})))
                check(result['status'] == 'done', 'webkit: loadPlugDefs() for %s completed without error %s' % (scan_label, result))
                check(not result['missing'], 'webkit: loadPlugDefs() for %s left every requested hash populated in state.plugDefs, after every overlapping invocation also settled %s' % (scan_label, result['missing']))
                # warnOuter/warnPerHash are diagnostic only (owner review, concern 4): console.warn carries no
                # correlation to which entMany() call triggered it, so attribution during a genuine overlap
                # can land on the wrong epoch's record -- the `missing` check above is the attribution-
                # independent, authoritative signal; these are reported for evidence, never solely relied on
                if result['warnOuter'] or result['warnPerHash']:
                    print('  NOTE (diagnostic, not asserted): loadPlugDefs()-related warnings seen for %s %s' % (scan_label, (result['warnOuter'], result['warnPerHash'])))

            async def _verify_ingest_target(wpg, scan_label, target):
                # Owner review (round 2, item 1): OptView.ingest() only runs when the profile read includes
                # stats components (loadouts.html:773), which the FIRST automatic scan does not request --
                # confirmed empirically (not assumed): ingest's epoch 1 pairs with loadPlugDefs' epoch 2 (the
                # autoStats() rescan), never epoch 1. There is no fixed epoch-number pairing to target, so
                # every ingest epoch seen in this window is verified on its own, correlated to whichever
                # loadPlugDefs snapshot it actually shares (checked below), not assumed to be "the initial
                # scan's own ingest".
                ticket_live_at_call = await wpg.evaluate('window.__ing.records[%d].ticketLiveAtCall' % target)
                check(ticket_live_at_call is not False, "webkit: OptView.ingest() for %s (epoch %d) was called with a live account ticket, confirmed at the moment it started" % (scan_label, target))
                snap_matches = await wpg.evaluate(
                    '(ep) => Object.values(window.__lpd.records).some(r => r.snapRef === window.__ing.records[ep].snapRef)', target)
                check(snap_matches, "webkit: OptView.ingest() for %s (epoch %d) ran against a snapshot shared with one of this window's own loadPlugDefs() invocations" % (scan_label, target))
                result = await wpg.evaluate("""(ep) => {
                    const rec = window.__ing.records[ep];
                    const ticketLiveNow = (typeof ticketLive === 'function') ? ticketLive(rec.ticketRef) : null;
                    const full = window.OptView.opt().full || {};
                    const missing1 = rec.want1.filter(h => !full[h]);
                    return { status: rec.status, error: rec.error, ticketLiveNow, want1: rec.want1.slice(), missing1,
                             startedAt: rec.startedAt, settledAt: rec.settledAt };
                }""", target)
                lpd_evidence.append(dict(result, scan_label=scan_label, kind='OptView.ingest', epoch=target, outcome='settled'))
                check(result['status'] == 'done', 'webkit: OptView.ingest() for %s (epoch %d) completed without error %s' % (scan_label, target, result))
                # Owner review (round 2, item 2): O.loadErr is one shared slot a later/overlapping ingest can
                # silently clear or overwrite -- trapped globally via a property setter instead of read once
                # before/after this record. Checked for any non-empty write inside this record's own
                # [startedAt, settledAt] window, not the single current value.
                load_err_hits = await wpg.evaluate(
                    '([a, b]) => window.__ingLoadErrLog.filter(e => e.t >= a && e.t <= b)', [result['startedAt'], result['settledAt']])
                check(not load_err_hits, 'webkit: OptView.ingest() for %s (epoch %d) wrote no loadErr while it was running %s' % (scan_label, target, load_err_hits))
                # Owner review (round 2, item 5): a legitimately stale ticket (ticketLive(t) going false during
                # ingest's own async work -- optimizerview.js:87,91,105) is correct, intended behavior, not a
                # failure; noted, not asserted against.
                if result['ticketLiveNow'] is False:
                    print('  NOTE: OptView.ingest() for %s (epoch %d) ended with a stale account ticket (legitimate cancellation)' % (scan_label, target))
                # want1 (armor/subclass plug hashes) IS written to O.full by fullDefs0() -- a valid ground-
                # truth target, unlike discoverMods' own base-item hashes (see the entMany shortfall check
                # below instead; owner review round 2 item 2: O.full is never written for those by the app's
                # own design, confirmed from source -- checking it there was a bug in an earlier version of
                # this correction, not a finding about the app).
                check(not result['missing1'], 'webkit: OptView.ingest() for %s (epoch %d) left every armor/subclass plug hash populated in O.full %s' % (scan_label, target, result['missing1']))
                # Owner review (round 2, item 2/3): the authoritative signal for discoverMods' own entMany()
                # call (and any other DestinyInventoryItemDefinition entMany() call made while this ingest
                # invocation was running) is entFailed(out) on that call itself (core.js:745), not where its
                # results get written afterward.
                shortfalls = await wpg.evaluate(
                    '([a, b]) => window.__entManyLog.filter(e => e.t >= a && e.t <= b && e.missN > 0)', [result['startedAt'], result['settledAt']])
                check(not shortfalls, 'webkit: OptView.ingest() for %s (epoch %d): no entMany(DestinyInventoryItemDefinition) call came back short while it was running %s' % (scan_label, target, shortfalls))

            async def _wait_background_scan_work_done(wpg, scan_label, lpd_baseline):
                lpd_target = lpd_baseline + 1
                if not await _wait_for_epoch_start(wpg, '__lpd', scan_label, lpd_target, 'loadPlugDefs'):
                    return
                drained = await _drain_trackers(wpg, scan_label, LPD_DRAIN_TIMEOUT_S)
                if drained is None:
                    return
                # Every epoch seen in this window is verified on its own (owner review round 2, item 1) --
                # not just the one lpd_target names -- since OptView.ingest()'s own epoch numbering does not
                # line up 1:1 with loadPlugDefs' (see _verify_ingest_target above).
                for ep in sorted(drained['__lpd']):
                    await _verify_loadPlugDefs_target(wpg, scan_label, ep, drained['__lpd'])
                for ep in sorted(drained['__ing']):
                    await _verify_ingest_target(wpg, scan_label, ep)
            # mock-integrity evidence for every ambient DestinyInventoryItemDefinition lookup this pass's
            # equipped-loadout panel exercises (see module docstring) -- generalized, not a fixed hash list: a
            # counting wrapper around the shared make_route() factory (defined here only; applylo_world.py's own
            # make_route is never modified), keyed dynamically by the hash parsed from each request URL, proves
            # OUR OWN route handler was actually invoked for each one
            def _url_hash(url):
                if '/DestinyInventoryItemDefinition/' not in url: return None
                try: return int(url.rstrip('/').split('/')[-1])
                except ValueError: return None
            # DIAGNOSTIC (owner-authorized, read-only): request-by-request lifecycle evidence, keyed by Python
            # object identity of the Request (Playwright hands back the same Request object across request/
            # response/requestfinished/requestfailed and into the route handler for one HTTP exchange, redirects
            # aside). Adds no check(), changes no assertion or retry. mock_hits/life are reassigned here (not
            # re-declared): both are already bound to safe placeholders above the try, for the finally clause.
            life = {'requests': {}, 'routes': {}, 'console': [], 'workers': [], 'pageerror': []}
            phase = {'v': 'context-created'}
            def _rid(req): return str(id(req))
            def _life_req(req):
                rid = _rid(req)
                rec = life['requests'].setdefault(rid, {'rid': rid, 'url': req.url, 'hash': _url_hash(req.url)})
                rec['resource_type'] = req.resource_type
                rec['t_request'] = time.time(); rec['phase_request'] = phase['v']
                try: rec['has_frame'] = req.frame is not None
                except Exception: rec['has_frame'] = False  # no frame: worker/service-worker-originated
            def _life_resp(resp):
                rid = _rid(resp.request)
                rec = life['requests'].setdefault(rid, {'rid': rid, 'url': resp.url, 'hash': _url_hash(resp.url)})
                rec['t_response'] = time.time(); rec['status'] = resp.status; rec['phase_response'] = phase['v']
                try: rec['acao'] = resp.headers.get('access-control-allow-origin')
                except Exception: rec['acao'] = None
            def _life_finished(req):
                rid = _rid(req)
                rec = life['requests'].setdefault(rid, {'rid': rid, 'url': req.url, 'hash': _url_hash(req.url)})
                rec['t_finished'] = time.time(); rec['phase_finished'] = phase['v']
            def _life_failed(req):
                rid = _rid(req)
                rec = life['requests'].setdefault(rid, {'rid': rid, 'url': req.url, 'hash': _url_hash(req.url)})
                rec['t_failed'] = time.time(); rec['phase_failed'] = phase['v']; rec['failure'] = req.failure
            real_route = make_route(WSTATE)
            async def counting_route(rt):
                h = _url_hash(rt.request.url)
                if h is not None: mock_hits[h] = mock_hits.get(h, 0) + 1
                rid = _rid(rt.request)
                # DIAGNOSTIC fix (owner review, issue 1): the same rid also keys life['requests'] for this exact
                # Request object (Playwright hands back the identical object to the route handler and to every
                # request/response/requestfinished/requestfailed event for one HTTP exchange) -- exporting it
                # explicitly on both sides lets a reader join routes[] and requests[] on 'rid' directly, instead
                # of inferring the correlation from timestamps and phase alone.
                rrec = life['routes'].setdefault(rid, {'rid': rid, 'url': rt.request.url, 'hash': h})
                rrec['t_entered'] = time.time(); rrec['phase_entered'] = phase['v']
                try:
                    result = await real_route(rt)
                    rrec['outcome'] = 'handled'
                    return result
                except Exception as e:
                    rrec['outcome'] = 'raised: %s' % str(e)[:200]
                    raise
            await wctx.route('**/*', counting_route)
            wperr = []
            wpg = await wctx.new_page()
            def _on_pageerror(e):
                wperr.append(str(e))
                life.setdefault('pageerror', []).append({'text': str(e), 't': time.time(), 'phase': phase['v']})
            wpg.on('pageerror', _on_pageerror)
            wpg.on('request', _life_req); wpg.on('response', _life_resp)
            wpg.on('requestfinished', _life_finished); wpg.on('requestfailed', _life_failed)
            wpg.on('console', lambda m: life['console'].append({'type': m.type, 'text': m.text[:400], 't': time.time(), 'phase': phase['v']}) if m.type == 'error' else None)
            wpg.on('worker', lambda w: life['workers'].append({'event': 'created', 'url': w.url, 't': time.time(), 'phase': phase['v']}))
            # every manifest-definition hash this pass EVER attempted to fetch, accumulated for the pass's whole
            # lifetime (see module docstring) -- not derived from any single scan()'s own state.snap, since this
            # pass's several navigations each trigger their own loadPlugDefs() call against a different,
            # point-in-time snap, and an earlier one's still-in-flight retry can outlive it being superseded
            all_hashes_seen = set()
            wpg.on('request', lambda req: all_hashes_seen.add(h) if (h := _url_hash(req.url)) is not None else None)
            async def won_dialog(dg): await dg.accept()
            wpg.on('dialog', won_dialog)

            # 05H hotfix (core.js syncGameChanges): a truly brand-new account with no record at all defaults the
            # opt-in ON (owner decision, Dec 1 2026) -- only an account with an explicit prior applyPerks='0'
            # keeps it off. Setting applyPerks='0' before the first load here (same as the Chromium flow's own
            # "read only chosen" setup above) exercises that explicit-off legacy path deterministically, instead
            # of depending on the new-account default.
            phase['v'] = 'initial-goto'
            await wpg.goto(URL); await wpg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k')")
            await wpg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'TWK',exp:Date.now()+3600e3,bnetId:'B1'})); localStorage.setItem('applyPerks','0')")
            phase['v'] = 'loadouts-reload'
            await wpg.goto(URL + '#loadouts'); await wpg.reload()
            lpd_baseline = await wpg.evaluate('window.__lpd ? window.__lpd.nextEpoch : 0')
            await wpg.wait_for_selector('#loEquipped .lt', timeout=20000)

            # a saved build (seeded through Loadouts.store(), the same fixture-seeding convention this file
            # already uses at line "Loadouts.store().save(...)" above -- the Apply flow under test starts once
            # the build exists, exactly as the Chromium flow above also assumes)
            await wpg.evaluate("Loadouts.store().save('%s', Loadouts.normalize(%s), { mode: 'new' }).then(() => loadBuilds(acctTicket())).then(() => render())" % (OWNER, json.dumps(WK_BUILD)))
            await wpg.wait_for_selector('#loMine [data-bact="apply"]')

            # explicit Allow In-Game Changes opt-in through Settings (not a localStorage shortcut)
            check(await wpg.evaluate("ApplyLoadout.enabled(localStorage, '%s')" % OWNER) is False, 'webkit: opt-in starts off for this account (explicit prior read only choice)')
            await _wait_background_scan_work_done(wpg, 'initial loadouts load', lpd_baseline)
            phase['v'] = 'settings-goto'  # DIAGNOSTIC: cross-page nav while a prior page's own loadPlugDefs() may still be in flight
            await wpg.goto(BASE + 'index.html#settings-general'); await wpg.wait_for_selector('#gameChangesOn', state='attached')
            await wpg.wait_for_function("!document.getElementById('gameChangesOn').disabled", timeout=15000)
            await wpg.evaluate("(() => { const c = document.getElementById('gameChangesOn'); c.checked = true; c.dispatchEvent(new Event('change')); })()"); await wpg.wait_for_timeout(200)
            check(await wpg.evaluate("ApplyLoadout.enabled(localStorage, '%s')" % OWNER) is True, 'webkit: the explicit Settings toggle turns the opt-in on for this account')

            # review before execution: the exact planned action sequence
            phase['v'] = 'loadouts-return-goto'  # DIAGNOSTIC: second cross-page nav back from Settings
            await wpg.goto(URL + '#loadouts'); await wpg.wait_for_selector('#loMine [data-bact="apply"]', timeout=20000)
            await wpg.click('#loMine [data-bact="apply"]'); await wpg.wait_for_selector('#laReview')
            p0 = WSTATE['profiles']
            phase['v'] = 'review'
            await wpg.click('#laReview'); await wpg.wait_for_selector('#laSteps', timeout=15000)
            check(WSTATE['profiles'] == p0 + 1, 'webkit: review does one fresh profile read')
            wkinds = await wpg.evaluate("state.ap.plan.run.map(n => state.ap.plan.steps[n].kind + ':' + state.ap.plan.steps[n].slot)")
            check(wkinds == ['pull:chest', 'pull:legs', 'equip:chest', 'equip:legs', 'mod:chest'], 'webkit: plan: moves, then equips, then the mod, in slot order %s' % wkinds)
            check(await wpg.inner_text('#laReady') == 'Ready', 'webkit: readiness Ready')

            # confirmation, then the mocked requests themselves, in order and with the right bodies
            n0 = len(W['actions'])
            phase['v'] = 'apply-execute'
            await wpg.check('#laOk'); await wpg.click('#laGo'); await wpg.wait_for_selector('#laReport', timeout=30000)
            phase['v'] = 'post-apply-verification'
            wacts = [a[0].split('/')[-2] for a in W['actions'][n0:]]
            check(wacts == ['TransferItem'] * 2 + ['EquipItem'] * 2 + ['InsertSocketPlugFree'], 'webkit: only the reviewed actions, once each, in order %s' % wacts)
            chest_h = find(WK_CHEST)[1][1]; legs_h = find(WK_LEGS)[1][1]
            check(W['actions'][n0][1] == {"itemReferenceHash": chest_h, "stackSize": 1, "transferToVault": False, "itemId": WK_CHEST, "characterId": "w1", "membershipType": 3}, 'webkit: transfer body %s' % W['actions'][n0][1])
            check(W['actions'][n0 + 2][1] == {"itemId": WK_CHEST, "characterId": "w1", "membershipType": 3}, 'webkit: equip body')
            check(W['actions'][n0 + 4][1] == {"plug": {"socketIndex": 3, "socketArrayType": 0, "plugItemHash": 9101}, "itemId": WK_CHEST, "characterId": "w1", "membershipType": 3}, 'webkit: socket body')
            check(where(WK_CHEST) == 'eq' and where(WK_LEGS) == 'eq' and plugat(WK_CHEST, 3) == 9101, 'webkit: the mocked world shows the build applied')

            # final read-back report
            wrep = await wpg.inner_text('#laReport')
            check('Done' in wrep and '5 changes' in wrep, 'webkit: report: done, confirmed by Bungie %s' % wrep)

            # no duplicate or unplanned request
            wbad = [a for a in W['actions'][n0:] if not any(k in a[0] for k in ('/Actions/Items/TransferItem/', '/Actions/Items/EquipItem/', '/Actions/Items/InsertSocketPlugFree/'))]
            check(not wbad, 'webkit: only TransferItem, EquipItem and InsertSocketPlugFree were ever sent %s' % wbad[:2])
            check(len(W['actions']) - n0 == 5, 'webkit: exactly the five planned requests were sent, no duplicates %s' % (len(W['actions']) - n0))

            # generalized verification (see module docstring): the hash set to verify is the UNION of (a)
            # loadouts.html's own loadPlugDefs() hash-gathering logic (loadouts.html:657-659) against the
            # CURRENT state.snap, and (b) all_hashes_seen -- every DestinyInventoryItemDefinition hash this
            # pass's page ever attempted to fetch, accumulated for the pass's whole lifetime via a page-level
            # request listener, independent of which scan()/snap triggered it. (a) alone proved insufficient:
            # this pass's several navigations each trigger their own loadPlugDefs() call against a different,
            # point-in-time snap, and CI observed a hash from an earlier, already-superseded snap still failing
            # after the current snap's own set verified clean. Every hash in the union is resolved directly via
            # the app's own ent() (core.js:696, the exact function loadPlugDefs and the equipped-now panel both
            # call), run in parallel and awaited inside this still-live context, riding out ent()'s own 0/1.5s/
            # 4s retry schedule (core.js:705). Bounded at 20s total (confirmed in isolation: an actually-
            # unresolving evaluate() call makes asyncio.wait_for raise TimeoutError cleanly, converted below
            # into a named, bounded failure, never a hang).
            try:
                manifest = await asyncio.wait_for(wpg.evaluate("""async (extra) => {
                    const snap = state.snap;
                    const hs = new Set(extra.map(Number));
                    for (const cid in snap.equipped) for (const slot in snap.equipped[cid]) for (const h of snap.sockets[snap.equipped[cid][slot]] || []) if (h) hs.add(h);
                    for (const cid in snap.game) for (const g of snap.game[cid]) for (const x of g.items) for (const h of x.plugs) hs.add(h);
                    const results = await Promise.all([...hs].map(async h => {
                        try { const d = await ent('DestinyInventoryItemDefinition', h); return [h, 'ok', (d.displayProperties || {}).name || null]; }
                        catch (e) { return [h, 'failed: ' + e.message, null]; }
                    }));
                    return { hashes: [...hs], results };
                }""", [str(h) for h in all_hashes_seen]), timeout=20)
            except asyncio.TimeoutError:
                manifest = {'hashes': [], 'results': [['TIMEOUT', 'the evaluate() call itself did not settle within 20s', None]]}
            check(bool(manifest['hashes']), 'webkit: at least one ambient manifest lookup was exercised to verify %s' % manifest['hashes'])
            failed = [(h, status) for h, status, _ in manifest['results'] if status != 'ok']
            check(not failed, 'webkit: every ambient manifest lookup (this scan\'s own, and every one this pass ever attempted) resolves through the app\'s own ent() %s' % failed[:5])
            hit_gap = [h for h in manifest['hashes'] if mock_hits.get(int(h), 0) < 1]
            check(not hit_gap, 'webkit: our own route handler was actually invoked for every ambient hash %s' % hit_gap)
            name_mismatch = []
            for h, status, got in manifest['results']:
                if status != 'ok': continue
                expected = (DEFS.get(int(h), {}).get('displayProperties') or {}).get('name')
                if expected is not None and expected != got:
                    name_mismatch.append((h, got, expected))
            check(not name_mismatch, 'webkit: every resolved name matches this fixture, not cache or a real network response %s' % name_mismatch[:3])
            check(not wperr, 'webkit: no page errors %s' % wperr[:3])
        finally:
            # DIAGNOSTIC fix (owner review, issue 2): moved here so this evidence is preserved even when a
            # navigation, evaluate(), or any other Playwright call above raises unexpectedly -- not just on
            # the normal end-of-test path. wctx/life/all_hashes_seen/mock_hits are pre-declared before the
            # try so this is safe even if the exception happened before they were ever assigned.
            try:
                if life is not None:
                    life['manifest_hashes'] = list(all_hashes_seen)
                    life['mock_hits'] = {str(k): v for k, v in mock_hits.items()}
                    with open(_paths.out('apply_loadout_webkit_lifecycle.json'), 'w', encoding='utf-8') as f:
                        json.dump({'requests': list(life['requests'].values()), 'routes': list(life['routes'].values()),
                                   'console': life['console'], 'pageerror': life.get('pageerror', []), 'workers': life['workers'],
                                   'manifest_hashes': life['manifest_hashes'], 'mock_hits': life['mock_hits'],
                                   'loadPlugDefs': lpd_evidence}, f, indent=1, default=str)
            except Exception as e:
                print('  DIAGNOSTIC dump failed (non-fatal):', e)
            if wctx is not None:
                try: await wctx.close()
                except Exception: pass
            try: await wk.close()
            except Exception: pass
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
