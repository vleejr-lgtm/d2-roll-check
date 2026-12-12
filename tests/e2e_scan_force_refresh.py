"""05M: production scan({force:true}) used to be a silent no-op when a scan was already in flight (scan()'s own
guard -- `if (state.scanning) return;` -- returned before opts.force was ever read). Fixed by coalescing at most one
pending forced refresh (loadouts.html: `queuedForce`), run right after the in-flight scan's own finally block,
ahead of tickRefresh's own auto-refresh check. Fixtures only: the same mocked Bungie world as e2e_apply_loadout.py
(tests/applylo_world.py), page from a real http origin. Covers: a force request queued (not dropped) during an
active scan, several pending force requests coalescing to exactly one follow-up, a normal idle force refresh
(no regression), the merge rule for a disagreeing silent flag, the queued request's priority over tickRefresh's
own ambient auto-refresh, clearing the queued request on sign-out, a failed blocking scan still releasing the
queued forced follow-up, and a failed forced refresh never retrying itself."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright

OWNER = 'B1:42'
STATE = {'reqs': [], 'comps': [], 'profiles': 0}

# delays only the NEXT call to window.bungie (whichever step inside scan() makes it first) by `ms`, then restores
# the real implementation for every call after that. Guarantees state.scanning stays true long enough for several
# more pg.evaluate round trips to land while that one scan is still in flight, regardless of how fast the fixture
# or the cache warm-up happens to answer on a given run.
def DELAY_FIRST(ms):
    return "() => { const real = window.bungie; window.bungie = (...a) => { window.bungie = real; return new Promise(res => setTimeout(() => res(real(...a)), %d)); }; }" % ms
# same guarantee, but the NEXT bungie() call fails (after the delay) instead of succeeding -- for the "blocking
# scan itself fails" scenario, so there is still a guaranteed window to queue a force request before it settles
def REJECT_FIRST(ms):
    return "() => { window.__realBungie = window.bungie; window.bungie = (...a) => { window.bungie = window.__realBungie; return new Promise((_, rej) => setTimeout(() => rej(new Error('DIAGNOSTIC (05M): forced failure')), %d)); }; }" % ms

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        await ctx.route('**/*', make_route(STATE))
        perr = []
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))

        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k')")
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=20000)
        await pg.wait_for_timeout(500)   # let the page's own background enrichment (loadPlugDefs, OptView.ingest) settle before any test touches window.bungie

        # ---- idle force refresh still scans immediately (no regression for the common, unraced case) ----
        p0 = STATE['profiles']
        await pg.evaluate("scan({ force: true })")   # nothing in flight: safe to await, this one call completes on its own
        check(STATE['profiles'] == p0 + 1, 'idle force: scans right away, exactly one profile read (%d -> %d)' % (p0, STATE['profiles']))
        check(await pg.evaluate("queuedForce") is None, 'idle force: nothing left queued once it completes')

        # ---- a force request during an active scan is remembered, not dropped ----
        # scan() and the force request below are started in ONE evaluate call (one synchronous JS turn), so there is
        # no inter-call round trip during which the scan could finish before the force request lands: scan()'s own
        # synchronous prefix sets state.scanning = true before the next statement in the same turn runs, regardless
        # of how slow or fast a later pg.evaluate round trip happens to be on a given machine.
        p0 = STATE['profiles']
        await pg.evaluate(DELAY_FIRST(350))   # extra safety margin for the *rest* of the scenario (the wait below), not for the queuing itself
        qf = await pg.evaluate("() => { scan(); scan({ force: true, silent: true }); return queuedForce; }")
        check(qf == {'force': True, 'silent': True}, 'a force request made while scanning is queued, not dropped %s' % qf)
        await pg.wait_for_function("!state.scanning", timeout=15000)         # the original scan, then the coalesced follow-up, both finish
        check(STATE['profiles'] == p0 + 2, 'the queued forced refresh actually ran after the in-flight scan finished (%d -> %d)' % (p0, STATE['profiles']))
        check(await pg.evaluate("queuedForce") is None, 'the queue is empty again once the follow-up has run')

        # ---- several pending force requests coalesce to exactly one follow-up, not a flood ----
        p0 = STATE['profiles']
        await pg.evaluate(DELAY_FIRST(350))
        await pg.evaluate("() => { scan(); scan({ force: true }); scan({ force: true, silent: true }); scan({ force: true, silent: true }); }")
        await pg.wait_for_function("!state.scanning", timeout=15000)
        check(STATE['profiles'] == p0 + 2, 'three coalesced force requests produce exactly one follow-up, not three (%d -> %d)' % (p0, STATE['profiles']))

        # ---- the merge rule: silent only when every coalesced request asked to stay silent ----
        await pg.evaluate(DELAY_FIRST(350))
        qf = await pg.evaluate("() => { scan(); scan({ force: true, silent: true }); scan({ force: true }); return queuedForce; }")   # a later, visible request joins the queue
        check(qf == {'force': True, 'silent': False}, 'one non-silent request among the coalesced ones keeps the follow-up visible %s' % qf)
        await pg.wait_for_function("!state.scanning", timeout=15000)

        # ---- the queued forced refresh has priority over tickRefresh's own ambient auto-refresh ----
        await pg.evaluate("() => { window.__tickSpy = 0; window.__realTick = tickRefresh; tickRefresh = () => { window.__tickSpy++; window.__realTick(); }; }")
        await pg.evaluate("state.lastScan = Date.now() - 1000e3")   # old enough that tickRefresh's own autoRefreshOk would want to scan too
        await pg.evaluate(DELAY_FIRST(350))
        await pg.evaluate("() => { scan(); scan({ force: true, silent: true }); }")
        await pg.wait_for_function("!state.scanning", timeout=15000)
        # tickRefresh must be skipped on the completion that drains the queued request (the original scan's own
        # finally), but the follow-up's own completion has nothing further queued, so it calls tickRefresh
        # normally -- exactly 1, never 2 (2 would mean the original scan called both tickRefresh and the
        # follow-up unconditionally, instead of one or the other)
        check(await pg.evaluate("window.__tickSpy") == 1, 'tickRefresh fires once, from the follow-up, not from the completion that handed off to it (%s)' % await pg.evaluate("window.__tickSpy"))
        await pg.evaluate("() => { tickRefresh = window.__realTick; }")   # restore; the control case below needs the real one to actually fire
        p0 = STATE['profiles']
        await pg.evaluate("state.lastScan = Date.now() - 1000e3")
        await pg.evaluate("scan({ silent: true })")
        check(STATE['profiles'] == p0 + 1, 'control: with no queued force, a stale lastScan does let a plain refresh happen')

        # ---- a queued forced refresh is cleared on sign-out / account switch, never fires for the wrong account ----
        p0 = STATE['profiles']   # captured before the scan even starts, so the assertion below can't race the original's own single fetch
        await pg.evaluate(DELAY_FIRST(350))
        qf = await pg.evaluate("() => { scan(); scan({ force: true, silent: true }); return queuedForce; }")
        check(qf is not None, 'setup: a force request is queued before sign-out')
        await pg.evaluate("clearPersonal()")
        check(await pg.evaluate("queuedForce") is None, 'sign-out clears a queued forced refresh at once')
        await pg.wait_for_function("!state.scanning", timeout=15000)   # the in-flight scan itself still finishes
        check(STATE['profiles'] == p0 + 1, "exactly the original scan's own fetch, no follow-up after sign-out cleared the queue (%d -> %d)" % (p0, STATE['profiles']))
        # back in: sign back in so the rest of the scenarios below have a working session
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=20000)
        await pg.wait_for_timeout(500)   # again, let background enrichment settle before the next test patches window.bungie

        # ---- a failed blocking scan still releases the queued forced follow-up ----
        await pg.evaluate(REJECT_FIRST(350))   # the patched bungie() rejects after 350ms, then restores itself for later (real) calls
        qf = await pg.evaluate("() => { scan(); scan({ force: true, silent: true }); return queuedForce; }")
        check(qf is not None, 'setup: a force request is queued before the doomed scan fails')
        p0 = STATE['profiles']
        # scanErr is set the moment the first scan fails, then cleared again once the queued follow-up succeeds --
        # catch it at that intermediate point, not after everything (including the follow-up) has already finished
        await pg.wait_for_function("state.scanErr !== ''", timeout=5000)
        check(True, 'the blocking scan recorded its failure (state.scanErr set) before the follow-up started')
        await pg.wait_for_function("!state.scanning", timeout=15000)
        check(STATE['profiles'] == p0 + 1, 'the queued forced refresh still ran after the blocking scan failed (%d -> %d)' % (p0, STATE['profiles']))
        check(await pg.evaluate("state.scanErr") == '', 'the successful follow-up cleared the earlier failure')

        # ---- a failed forced refresh does not retry itself (no hidden retry chain) ----
        await pg.evaluate("() => { window.bungie = () => Promise.reject(new Error('DIAGNOSTIC (05M): always fails')); }")
        await pg.evaluate("scan({ force: true })")
        check(await pg.evaluate("state.scanErr") != '', 'the forced refresh itself failed as expected')
        p0 = STATE['profiles']
        await pg.wait_for_timeout(1500)
        check(STATE['profiles'] == p0, 'no automatic retry after the forced refresh failed (%d -> %d)' % (p0, STATE['profiles']))
        await pg.evaluate("() => { window.bungie = window.__realBungie; }")

        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()
    srv.shutdown()
    print('errors', errors)

import asyncio
asyncio.run(main())
