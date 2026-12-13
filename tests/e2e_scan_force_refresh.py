"""05M: production scan({force:true}) used to be a silent no-op when a scan was already in flight (scan()'s own
guard -- `if (state.scanning) return;` -- returned before opts.force was ever read). Fixed by coalescing at most one
pending forced refresh (loadouts.html: `queuedForce`), run right after the in-flight scan's own finally block,
ahead of tickRefresh's own auto-refresh check. The coalesced request is bound to the account that queued it
(`queuedForceTicket`, the same acctTicket()/ticketLive() pair core.js already uses everywhere else to drop a late
answer for an account that changed) and re-checked right before it runs -- not just cleared in clearPersonal,
because core.js's resolveAccount() can bump acctGen on its own (a Destiny-membership switch) without ever calling
clearPersonal. Fixtures only: the same mocked Bungie world as e2e_apply_loadout.py (tests/applylo_world.py), page
from a real http origin. Covers: a behavioral (black box) proof that a queued request actually runs, several
pending requests coalescing to one follow-up, idle force refresh (no regression), the merge rule for a disagreeing
silent flag, priority over tickRefresh's own ambient auto-refresh, the real signOut() path discarding a queued
request, a simulated resolveAccount() generation bump (no clearPersonal) discarding one too, a later request not
inheriting a stale one's silent flag, a failed blocking scan still releasing the queued follow-up, and a failed
forced refresh never retrying itself."""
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
        # (behavioral, no internal state read -- runs unmodified against the pre-fix code too)
        p0 = STATE['profiles']
        await pg.evaluate("scan({ force: true })")   # nothing in flight: safe to await, this one call completes on its own
        check(STATE['profiles'] == p0 + 1, 'idle force: scans right away, exactly one profile read (%d -> %d)' % (p0, STATE['profiles']))

        # ---- behavioral (black box) proof: a force request queued during an active scan actually produces a
        # follow-up fetch. No internal state is read here -- this is the primary evidence that the old code (no
        # queuedForce mechanism at all) drops the request: against it, this profile count never reaches p0 + 2.
        # Placed before any direct queuedForce/queuedForceTicket reads below, so this behavioral evidence is
        # captured even when run against code that lacks the mechanism entirely (a plain ReferenceError there
        # would otherwise abort the whole run before this evidence is ever produced).
        p0 = STATE['profiles']
        await pg.evaluate(DELAY_FIRST(350))
        await pg.evaluate("() => { scan(); scan({ force: true, silent: true }); }")
        await pg.wait_for_function("!state.scanning", timeout=15000)
        check(STATE['profiles'] == p0 + 2, 'behavioral: a force request made while scanning produces a real follow-up fetch, not silence (%d -> %d)' % (p0, STATE['profiles']))

        # ---- white box: the same request is actually remembered, not dropped (queuedForce itself) ----
        # scan() and the force request below are started in ONE evaluate call (one synchronous JS turn), so there is
        # no inter-call round trip during which the scan could finish before the force request lands: scan()'s own
        # synchronous prefix sets state.scanning = true before the next statement in the same turn runs, regardless
        # of how slow or fast a later pg.evaluate round trip happens to be on a given machine.
        p0 = STATE['profiles']
        await pg.evaluate(DELAY_FIRST(350))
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

        # ---- the merge rule: silent only when every coalesced request (same account throughout) asked to stay silent ----
        await pg.evaluate(DELAY_FIRST(350))
        qf = await pg.evaluate("() => { scan(); scan({ force: true, silent: true }); scan({ force: true }); return queuedForce; }")   # a later, visible request joins the queue
        check(qf == {'force': True, 'silent': False}, 'one non-silent request among the coalesced ones keeps the follow-up visible %s' % qf)
        await pg.wait_for_function("!state.scanning", timeout=15000)

        # ---- a later request does NOT inherit a stale (different-account) request's silent flag ----
        # simulates core.js resolveAccount()'s own `acctGen++` on a Destiny-membership switch (core.js ~line 1061),
        # which runs without ever calling clearPersonal -- the exact bypass path the owner's review named. Picked
        # so a naive merge (ignoring staleness) and the correct "start fresh" behavior give DIFFERENT answers:
        # stale request silent:false, fresh request silent:true -- naive AND gives false, correct fresh-start gives true.
        await pg.evaluate(DELAY_FIRST(350))
        qf = await pg.evaluate("""() => {
            scan();                                  // original scan starts under the current generation
            scan({ force: true, silent: false });    // queued under that same (soon to be old) generation
            acctGen++;                                // simulates resolveAccount()'s own switch -- no clearPersonal call
            scan({ force: true, silent: true });      // a fresh request arrives under the NEW generation
            return queuedForce;
        }""")
        check(qf == {'force': True, 'silent': True}, "a request queued after an acctGen bump starts fresh, does not AND with the stale request's silent:false %s" % qf)
        await pg.wait_for_function("!state.scanning", timeout=15000)
        await pg.wait_for_timeout(500)   # let core.js's own, unrelated e.stale auto-retry (unaffected by this fix) settle too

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

        # ---- the real signOut() path discards a queued forced refresh, never fires for the signed-out session ----
        p0 = STATE['profiles']   # captured before the scan even starts, so the assertion below can't race the original's own single fetch
        await pg.evaluate(DELAY_FIRST(350))
        qf = await pg.evaluate("() => { scan(); scan({ force: true, silent: true }); return queuedForce; }")
        check(qf is not None, 'setup: a force request is queued before sign-out')
        await pg.evaluate("signOut()")   # the real function: auth.set(null), sessionStorage cleanup, accountReset('signout') -> clearPersonal()
        check(await pg.evaluate("queuedForce") is None, 'signOut() clears a queued forced refresh at once (via accountReset -> clearPersonal)')
        await pg.wait_for_function("!state.scanning", timeout=15000)   # the in-flight scan itself still finishes
        await pg.wait_for_timeout(300)
        check(STATE['profiles'] == p0 + 1, "exactly the original scan's own fetch, no follow-up after signOut() cleared the queue (%d -> %d)" % (p0, STATE['profiles']))
        # back in: sign back in so the rest of the scenarios below have a working session
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=20000)
        await pg.wait_for_timeout(500)   # again, let background enrichment settle before the next test patches window.bungie

        # ---- a simulated resolveAccount() generation bump (no clearPersonal at all) still discards the queued
        # request -- this is the specific bypass path the owner's review named: clearing queuedForce only inside
        # clearPersonal would NOT catch it, since resolveAccount() never calls clearPersonal on its own switch.
        # Note on ordering: `acctGen++` here runs synchronously, in the same turn as the two scan() calls, so it
        # takes effect BEFORE the originating scan's own `await getAccount()` continuation (a microtask) resumes --
        # the same ordering real resolveAccount() produces for the scan that triggers it (the bump happens inside
        # that scan's own getAccount() step, before scan() takes its own ticket). So the ORIGINAL scan's own ticket
        # ends up captured AFTER the bump (fresh, succeeds normally); only the independently-queued force request
        # -- ticketed BEFORE the bump -- is stale. Expected fetch count: just the original's own successful
        # attempt (+1); the follow-up for the stale ticket must never add a second.
        p0 = STATE['profiles']
        await pg.evaluate(DELAY_FIRST(350))
        qf = await pg.evaluate("() => { scan(); scan({ force: true, silent: true }); acctGen++; return queuedForce; }")   # queued, then the bump, no clearPersonal
        check(qf is not None, 'setup: a force request is queued before the simulated Destiny-membership switch')
        await pg.wait_for_function("!state.scanning", timeout=15000)
        await pg.wait_for_timeout(500)
        check(STATE['profiles'] == p0 + 1, "no follow-up fires for the stale (pre-bump) ticket -- only the original scan's own successful attempt (%d -> %d)" % (p0, STATE['profiles']))

        # ---- a failed blocking scan still releases the queued forced follow-up ----
        # fresh page: by this point several acctGen bumps and bungie() patches have run in this one long-lived
        # page, and a reload avoids any accumulated cross-test interaction with the next two network-failure
        # scenarios (both patch window.bungie themselves)
        await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=20000)
        await pg.wait_for_timeout(500)
        await pg.evaluate(REJECT_FIRST(350))   # the patched bungie() rejects after 350ms, then restores itself for later (real) calls
        qf = await pg.evaluate("() => { scan(); scan({ force: true, silent: true }); return queuedForce; }")
        check(qf is not None, 'setup: a force request is queued before the doomed scan fails')
        p0 = STATE['profiles']
        await pg.wait_for_function("!state.scanning", timeout=15000)
        # the patched bungie() never reaches the real network at all -- it rejects locally -- so the only way the
        # final count can be p0 + 1 is if the original attempt failed there and the queued follow-up then made
        # the one real fetch that landed. (The failure itself is real but too brief a window to poll for
        # reliably: the whole fail-then-succeed cycle can settle within a handful of milliseconds, well under a
        # single polling tick, so state.scanErr can already be back to '' by the time any wait_for_function on it
        # gets scheduled -- this count is the robust way to prove the sequence happened.)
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
