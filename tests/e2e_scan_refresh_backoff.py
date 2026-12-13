"""05M: autoRefreshOk()'s ambient auto-refresh (tickRefresh's setInterval(5s) tick, its own call from scan()'s
finally block on every completion, and the window focus listener) used to retrigger scan({silent:true}) as fast as
each failing request's own round trip, with no pacing at all: a failed scan never advances state.lastScan, so the
staleness check (`Date.now() - state.lastScan > minAge`) stayed true forever, and scan()'s finally always called
tickRefresh() again on every single completion, success or failure. Confirmed by isolated diagnostic testing
(docs/progress.md, "Outstanding: automatic-refresh request storm on repeated scan failure"): ~80 requests/sec with
an instant failing mock, ~5/sec at a realistic 200ms failure RTT -- bounded only by the failing request's own
latency, not by the 5-second timer (which only supplies the first spark) or any deliberate pacing.

Fixed by a bounded exponential backoff (state.scanFailCount / scanNextTry, doubling 1, 2, 4... capped at 15
minutes -- the same schedule tower.html already uses for its own vendor polling), gated at the single function
every ambient trigger already calls through (autoRefreshOk), never inside scan() itself: a manual
scan({force:true}) and PR 112's coalesced queuedForce follow-up call scan() directly and never go through
autoRefreshOk, so neither is ever backed off. Bound to the account generation that recorded the failures
(scanFailTicket, the same acctTicket()/ticketLive() pair PR 112 uses) so a changed account -- including
resolveAccount()'s own acctGen++ bypass of clearPersonal(), the exact gap PR 112's own round-2 review found --
never inherits another account's backoff.

Round 2 (owner review correction): the gate correctly ignored a stale scanFailTicket when deciding *whether* to
attempt an ambient refresh, but the failure handler's own increment (`state.scanFailCount = (state.scanFailCount
|| 0) + 1`) and re-query (`state.scanFailTicket = acctTicket()`) still ran unconditionally -- blindly adding to
whatever count was already there, and reading the account current *at catch time* rather than the one the request
actually started under. Two concrete gaps: (1) account B's first failure after a switch inherited account A's
accumulated count instead of starting at 1; (2) an account-A request still in flight when the switch happened,
failing afterward, got stamped with whichever account was current by the time it was caught (B), not the one it
actually started under (A). Fixed by capturing `myTicket = acctTicket()` once, at the very top of scan() before
any await, and using only that value (never a fresh re-query) in the catch block: the increment now compares
`myTicket` against the ticket already on `state.scanFailTicket` (same generation -> add to it, different ->
start fresh at 1), and `state.scanFailTicket` is set to `myTicket` itself, so a request is always attributed to
the account it began under.

Round 3 (owner review correction): myTicket was captured once, before awaiting getAccount() -- but getAccount()
-> resolveAccount() can itself call switchOwner() and acctGen++ *during that very await* (a real, first-detected
account/Destiny-membership change), before the Profile read even begins. A failure from the Profile read onward
was still stamped with the PRE-resolution ticket, which `ticketLive()` then correctly saw as stale relative to
the account that is actually, currently failing -- so a legitimate backoff could be bypassed outright. Reproduced
with the real resolveAccount()/switchOwner() call chain, not a simulated bump: confirmed `scanFailTicket` carried
the wrong (pre-resolution) generation and `ticketLive()` reported `false` for the correct, current account.
Fixed by making `myTicket` reassignable (`let`) and refreshing it to the post-resolution ticket the instant
getAccount() resolves (right where the pre-existing `const t = acctTicket();` already runs) -- so attribution
always reflects whichever account a failure actually happened under, whether that is determined before
getAccount() is even called, or only once it has resolved.

Fixtures only: the same mocked Bungie world as e2e_apply_loadout.py / e2e_scan_force_refresh.py
(tests/applylo_world.py), page from a real http origin. No live Bungie traffic, no load testing.

Failure injection is at the route level (FAIL['on']/FAIL['ms'], a real Bungie-shaped error body fulfilled for the
Profile request), not a window.bungie monkey-patch: that way every count below is a real hit on the mocked HTTP
endpoint, exercising the application's own bungie()/bungieError() path end to end, and STATE['profiles'] is always
a true count of attempts, failed or not. The one exception is DELAY_FIRST (reused verbatim from
e2e_scan_force_refresh.py), which still calls through to the real, succeeding bungie() after a delay -- there is
nothing to fail in that scenario, only a guaranteed window for a second call to land while the first is in flight."""
import os, sys, json, asyncio
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *  # noqa: F401,F403  (profile2, make_route, check, errors, ...)
from playwright.async_api import async_playwright

OWNER = 'B1:42'
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
FAIL = {'on': False, 'ms': 0}

def diagnostic_route(base_route):
    async def route(rt):
        u = rt.request.url
        if FAIL['on'] and '/Profile/' in u and '127.0.0.1' not in u:
            STATE['reqs'].append(u); STATE['profiles'] += 1
            if FAIL['ms']: await asyncio.sleep(FAIL['ms'] / 1000)
            body = {"ErrorCode": 5, "ErrorStatus": "SystemDisabled", "Message": "DIAGNOSTIC (05M backoff): simulated failure"}
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
            return
        await base_route(rt)
    return route

# delays the NEXT call to window.bungie by `ms`, then restores the real implementation and lets it succeed --
# verbatim from e2e_scan_force_refresh.py, reused here only for the "queued force during backoff" scenario, where
# nothing needs to actually fail, only to guarantee a window while the first scan is still in flight.
def DELAY_FIRST(ms):
    return "() => { const real = window.bungie; window.bungie = (...a) => { window.bungie = real; return new Promise(res => setTimeout(() => res(real(...a)), %d)); }; }" % ms

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        base_route = make_route(STATE)
        await ctx.route('**/*', diagnostic_route(base_route))
        perr = []
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))

        await pg.goto(URL)
        await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k')")
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL + '#loadouts'); await pg.reload()
        await pg.wait_for_selector('#loEquipped .lt', timeout=20000)
        await pg.wait_for_timeout(500)

        # ---- behavioral (black box) baseline proof: no request-storm, measured at the real HTTP layer ----
        # Run first, before any white-box scanFailCount/scanNextTry read, so it produces real evidence whichever
        # version of loadouts.html is checked out: against the unfixed file this is the whole point (it floods);
        # against the fixed file it is the headline "no flooding" proof, confirmed more precisely below.
        p0 = STATE['profiles']
        FAIL['on'] = True; FAIL['ms'] = 0
        await pg.evaluate("() => { state.lastScan = Date.now() - 95000; }")   # REFRESH_SECS*1000 (90000) elapsed
        await pg.wait_for_timeout(3000)   # 3s: well past one setInterval(tickRefresh, 5000) tick's worth of cascade time
        flood = STATE['profiles'] - p0
        check(flood <= 2, 'no request-storm: at most a small, bounded number of real Profile hits in 3s with every read failing (got %d)' % flood)
        FAIL['on'] = False
        await pg.evaluate("() => { state.scanFailCount = 0; state.scanNextTry = 0; state.scanFailTicket = null; state.scanErr = ''; }")

        # ---- fast repeated profile errors with a stale lastScan: precise count within one scanNextTry window ----
        p0 = STATE['profiles']
        FAIL['on'] = True; FAIL['ms'] = 0
        await pg.evaluate("() => { state.lastScan = Date.now() - 95000; }")
        await pg.wait_for_timeout(5500)   # one setInterval tick (5s) plus margin: should produce exactly one failure, then back off
        n1 = STATE['profiles'] - p0
        check(n1 == 1, 'fast repeated errors: the first ambient trigger (tickRefresh) fails exactly once and then backs off, not a flood (%d real Profile hits in 5.5s)' % n1)
        fc1 = await pg.evaluate("state.scanFailCount")
        check(fc1 == 1, 'exactly one failure recorded after the first ambient attempt (scanFailCount=%r)' % fc1)
        nt1 = await pg.evaluate("state.scanNextTry"); now1 = await pg.evaluate("Date.now()")
        check(nt1 - now1 > 50000, 'first backoff is roughly a minute out, not a few seconds (nextTry %dms from now)' % (nt1 - now1))

        # while backed off, let the 5s interval tick several more times: no further requests until nextTry
        p0 = STATE['profiles']
        await pg.wait_for_timeout(15000)   # three more setInterval ticks, all inside the ~60s backoff window
        check(STATE['profiles'] == p0, 'no further real Profile hits while backed off, across three more 5s ticks (%d -> %d)' % (p0, STATE['profiles']))
        check(await pg.evaluate("state.scanFailCount") == 1, 'scanFailCount unchanged while backed off (no attempt means no new failure)')

        # ---- window focus listener also respects the backoff (not just tickRefresh) ----
        p0 = STATE['profiles']
        await pg.evaluate("() => window.dispatchEvent(new Event('focus'))")
        await pg.wait_for_timeout(500)
        check(STATE['profiles'] == p0, 'the window focus listener does not bypass an active backoff (%d -> %d)' % (p0, STATE['profiles']))

        # ---- backoff increasing and reaching a cap: force the fail count up and check the doubling formula ----
        await pg.evaluate("() => { state.scanFailCount = 4; state.scanNextTry = 0; }")   # pretend four failures already happened
        await pg.evaluate("() => { state.lastScan = Date.now() - 95000; }")
        await pg.wait_for_timeout(5500)
        fc5 = await pg.evaluate("state.scanFailCount")
        check(fc5 == 5, 'fifth ambient attempt (after four prior failures) runs once and fails, bringing the count to 5 (%r)' % fc5)
        nt5 = await pg.evaluate("state.scanNextTry"); now5 = await pg.evaluate("Date.now()")
        delta5_min = (nt5 - now5) / 60000
        # formula: Math.min(15*60e3, 60e3*2**(scanFailCount-1)) -- 2**(5-1) = 16 min, which exceeds the 15 min cap
        check(14.5 < delta5_min <= 15.0, 'fifth backoff is capped at 15 minutes (2**4=16min would exceed the cap): got %.2f min' % delta5_min)
        # one more failure should stay at the 15-minute cap, not keep growing
        await pg.evaluate("() => { state.scanNextTry = 0; }")
        await pg.wait_for_timeout(5500)
        fc6 = await pg.evaluate("state.scanFailCount"); nt6 = await pg.evaluate("state.scanNextTry"); now6 = await pg.evaluate("Date.now()")
        delta6_min = (nt6 - now6) / 60000
        check(fc6 == 6, 'sixth ambient attempt recorded (%r)' % fc6)
        check(14.5 < delta6_min <= 15.0, 'backoff stays capped at 15 minutes past the cap, does not keep doubling forever: got %.2f min' % delta6_min)

        FAIL['on'] = False

        # ---- a successful profile read resets the failure state ----
        await pg.evaluate("() => { state.scanFailCount = 3; state.scanNextTry = Date.now() + 5 * 60e3; state.scanFailTicket = acctTicket(); state.lastScan = Date.now() - 95000; }")
        p0 = STATE['profiles']
        await pg.evaluate("scan({ force: true })")   # explicit refresh, succeeds now that the route is back to normal
        check(STATE['profiles'] == p0 + 1, 'the explicit refresh actually reached the network and succeeded')
        check(await pg.evaluate("state.scanFailCount") == 0, 'a successful scan resets scanFailCount to 0')
        check(await pg.evaluate("state.scanNextTry") == 0, 'a successful scan resets scanNextTry to 0')
        check(await pg.evaluate("state.scanErr") == '', 'a successful scan clears the earlier error message')

        # ---- slower failed responses: the backoff applies the same way, not bypassed by latency ----
        FAIL['on'] = True; FAIL['ms'] = 300   # a more realistic failing round trip
        await pg.evaluate("() => { state.lastScan = Date.now() - 95000; }")
        p0 = STATE['profiles']
        await pg.wait_for_timeout(6000)   # enough for the slower failure to land and tickRefresh to tick again
        n_slow = STATE['profiles'] - p0
        check(n_slow == 1, 'a slower (300ms) failing response still only triggers one ambient attempt before backing off (%d real Profile hits in 6s)' % n_slow)
        check(await pg.evaluate("state.scanFailCount") == 1, 'one failure recorded for the slower-response scenario')
        FAIL['on'] = False
        await pg.evaluate("() => { state.scanFailCount = 0; state.scanNextTry = 0; state.scanFailTicket = null; state.scanErr = ''; state.lastScan = Date.now(); }")

        # ---- explicit manual forced refresh bypasses the automatic backoff ----
        # real (succeeding) route throughout: the point here is only whether the force path skips autoRefreshOk's
        # own backoff gate, not whether a forced attempt can also fail (already covered above, every failure path
        # is the same single catch block regardless of which caller triggered it).
        await pg.evaluate("() => { state.scanFailCount = 5; state.scanNextTry = Date.now() + 10 * 60e3; state.scanFailTicket = acctTicket(); }")
        p0 = STATE['profiles']
        await pg.evaluate("scan({ force: true })")   # the user clicking Refresh -- never gated by autoRefreshOk
        check(STATE['profiles'] == p0 + 1, 'a manual scan({force:true}) still reaches the network even while deep in an ambient backoff (%d -> %d)' % (p0, STATE['profiles']))
        check(await pg.evaluate("state.scanFailCount") == 0, 'the manual forced attempt succeeded, resetting the shared failure state same as any other success')

        # ---- queued forced refresh (PR 112) keeps working even during an active backoff ----
        await pg.evaluate("() => { state.scanFailCount = 5; state.scanNextTry = Date.now() + 10 * 60e3; state.scanFailTicket = acctTicket(); }")
        p0 = STATE['profiles']
        await pg.evaluate(DELAY_FIRST(350))
        await pg.evaluate("() => { scan(); scan({ force: true, silent: true }); }")   # a blocking scan, then a coalesced force request queued behind it
        await pg.wait_for_function("!state.scanning", timeout=15000)
        check(STATE['profiles'] == p0 + 2, 'the coalesced queued force request (PR 112) still runs in full even during an active ambient backoff (%d -> %d)' % (p0, STATE['profiles']))
        await pg.evaluate("() => { state.scanFailCount = 0; state.scanNextTry = 0; state.scanFailTicket = null; state.scanErr = ''; }")

        # ---- sign-out resets the backoff immediately ----
        FAIL['on'] = True; FAIL['ms'] = 0
        await pg.evaluate("() => { state.lastScan = Date.now() - 95000; }")
        await pg.wait_for_timeout(5500)   # one ambient failure recorded
        check(await pg.evaluate("state.scanFailCount") == 1, 'setup: one ambient failure recorded before sign-out')
        await pg.evaluate("signOut()")
        check(await pg.evaluate("state.scanFailCount") == 0, 'signOut() resets scanFailCount to 0')
        check(await pg.evaluate("state.scanNextTry") == 0, 'signOut() resets scanNextTry to 0')
        check(await pg.evaluate("state.scanFailTicket") is None, 'signOut() clears scanFailTicket')

        # sign back in for the next scenario
        FAIL['on'] = False
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.evaluate("scan({ force: true })")
        await pg.wait_for_function("!state.scanning", timeout=15000)
        check(await pg.evaluate("state.scanErr") == '', 'signed back in and scanned cleanly before the account-switch scenario')

        # ---- account switch (simulated resolveAccount() acctGen++ bypass of clearPersonal, the exact gap PR 112's
        # own round-2 review found) discards the old account's backoff: the new account's first ambient attempt is
        # never suppressed by an earlier account's failures. ----
        FAIL['on'] = True; FAIL['ms'] = 0
        await pg.evaluate("() => { state.lastScan = Date.now() - 95000; }")
        await pg.wait_for_timeout(5500)
        fc_before_switch = await pg.evaluate("state.scanFailCount")
        check(fc_before_switch == 1, 'setup: one ambient failure recorded for the account about to be switched away from')
        FAIL['on'] = False   # the new account's own reads succeed
        await pg.evaluate("() => { acctGen++; }")   # resolveAccount()'s own effect, with no clearPersonal() call at all
        check(await pg.evaluate("state.scanFailCount") == 1, 'the bump alone does not clear the counter (clearPersonal was never called) -- the ticket check is what has to catch this')
        p0 = STATE['profiles']
        await pg.evaluate("() => { state.lastScan = Date.now() - 95000; }")
        await pg.wait_for_timeout(5500)
        check(STATE['profiles'] == p0 + 1, "the new account's first ambient attempt is not suppressed by the old account's backoff (stale scanFailTicket): %d -> %d" % (p0, STATE['profiles']))

        # ---- owner review correction: account A accumulates several failures; resolveAccount() switches to
        # account B via acctGen++ with no clearPersonal(); B's first failure must start the count at 1, not
        # inherit A's accumulated count. (The gate in autoRefreshOk already ignored a stale entry for *whether* to
        # attempt a refresh; this is about the *count* itself, which the increment used to apply blindly.) ----
        FAIL['on'] = False
        await pg.evaluate("() => { state.scanFailCount = 0; state.scanNextTry = 0; state.scanFailTicket = null; state.scanErr = ''; state.lastScan = Date.now(); }")
        await pg.evaluate("() => { state.scanFailCount = 3; state.scanNextTry = 0; state.scanFailTicket = acctTicket(); }")   # account A: three prior failures already recorded
        genA = await pg.evaluate("acctGen")
        await pg.evaluate("() => { acctGen++; }")   # resolveAccount()'s own effect, switching to account B -- no clearPersonal()
        genB = await pg.evaluate("acctGen")
        check(genB == genA + 1, 'setup: the simulated switch actually bumped the generation')
        FAIL['on'] = True; FAIL['ms'] = 0
        await pg.evaluate("() => { state.lastScan = Date.now() - 95000; }")   # B's first ambient attempt fires (A's stale ticket does not gate it) and fails
        await pg.wait_for_timeout(5500)
        fcB = await pg.evaluate("state.scanFailCount")
        check(fcB == 1, "account B's first failure starts the count at 1, not inheriting account A's accumulated count of 3 (got %r)" % fcB)
        ftB = await pg.evaluate("state.scanFailTicket")
        check(ftB and ftB['gen'] == genB, "the recorded failure ticket now belongs to account B's own generation (%r, expected gen=%r)" % (ftB, genB))
        FAIL['on'] = False
        await pg.evaluate("() => { state.scanFailCount = 0; state.scanNextTry = 0; state.scanFailTicket = null; state.scanErr = ''; }")

        # ---- owner review correction: an account-A request is still in flight when the account changes (acctGen++
        # mid-flight, no clearPersonal()); if that old request fails afterward, the failure must be attributed to
        # the generation it actually started under (A), never to whichever account is current (B) once the catch
        # block runs -- otherwise a late-arriving A failure could be mistaken for a fresh B failure. The bump must
        # land AFTER getAccount() has resolved (myTicket already refreshed to A's ticket) and the Profile fetch is
        # genuinely in flight -- not in the same synchronous turn as the scan() call itself, which (even for a
        # cached getAccount()) only reaches its first await a microtask later, landing a same-turn bump during
        # account resolution instead of during the Profile fetch (that is round 3's own scenario, below). ----
        await pg.evaluate("() => { state.lastScan = Date.now(); }")   # keep the free-running interval out of this block entirely
        FAIL['on'] = True; FAIL['ms'] = 600   # a real in-flight window: enough time to bump acctGen while the Profile fetch is still pending
        genA2 = await pg.evaluate("acctGen")
        await pg.evaluate("() => { scan({ force: true }); }")   # fire-and-forget: starts the call without awaiting its own completion
        await pg.wait_for_timeout(100)   # comfortably past getAccount()'s cached resolution (a microtask), comfortably before the 600ms Profile failure
        await pg.evaluate("() => { acctGen++; }")   # the switch happens genuinely while the Profile fetch (not account resolution) is in flight
        genB2 = await pg.evaluate("acctGen")
        check(genB2 == genA2 + 1, 'setup: the generation was bumped while the Profile request from account A was genuinely still in flight')
        await pg.wait_for_function("!state.scanning", timeout=15000)
        ftA = await pg.evaluate("state.scanFailTicket")
        check(ftA and ftA['gen'] == genA2, "the late-arriving account-A failure is attributed to A's own generation (%r), not B's (%r)" % (ftA, genB2))
        check(ftA and ftA['gen'] != genB2, "...and specifically not mistaken for the current (B) generation")
        liveNow = await pg.evaluate("ticketLive(state.scanFailTicket)")
        check(liveNow is False, "the mis-timed A failure is correctly seen as stale for the now-current B generation (ticketLive=%r)" % liveNow)
        check(await pg.evaluate("state.scanFailCount") == 1, "the late A failure itself is recorded (count 1), just not attributed to B")
        # now account B has its own first failure: it must start fresh at 1, not inherit A's leftover count
        FAIL['on'] = True; FAIL['ms'] = 0
        p0 = STATE['profiles']
        await pg.evaluate("scan({ force: true })")   # runs under the current (B) generation; force bypasses autoRefreshOk's gate entirely, which is not what's under test here -- only the attribution logic in the catch block is
        check(STATE['profiles'] == p0 + 1, "account B's own explicit attempt actually reached the network")
        fcB2 = await pg.evaluate("state.scanFailCount")
        ftB2 = await pg.evaluate("state.scanFailTicket")
        check(fcB2 == 1, "account B's own first failure starts at count 1, not 2 -- A's late, mis-timed failure left no residue in B's count (got %r)" % fcB2)
        check(ftB2 and ftB2['gen'] == genB2, "the ticket now recorded is B's own generation (%r, expected gen=%r)" % (ftB2, genB2))
        FAIL['on'] = False
        await pg.evaluate("() => { state.scanFailCount = 0; state.scanNextTry = 0; state.scanFailTicket = null; state.scanErr = ''; }")

        # ---- owner review correction round 3: myTicket is captured BEFORE awaiting getAccount(), but
        # getAccount() -> resolveAccount() can itself call switchOwner() and acctGen++ *during that very await* --
        # a real, first-detected account/Destiny-membership change -- before the Profile read even begins. If the
        # Profile read then fails, is the failure attributed to the account it actually ran under (the
        # POST-resolution generation), or mistakenly stamped with the PRE-resolution ticket? Reproduced with the
        # real resolveAccount()/switchOwner() call chain (not a simulated acctGen++): acctOwner is pre-set to a
        # different owner string than what the mocked membership lookup resolves to, so switchOwner() genuinely
        # detects a change and resolveAccount() genuinely increments acctGen, all before the Profile request is
        # ever sent. ----
        await pg.evaluate("() => { state.acct = null; localStorage.setItem('acctOwner', 'STALE_OWNER:999'); }")   # forces a real re-resolution, not a cache hit
        genBefore3 = await pg.evaluate("acctGen")
        FAIL['on'] = True; FAIL['ms'] = 0   # the Profile read itself fails, AFTER account resolution succeeds
        await pg.evaluate("scan({ force: true })")
        genAfter3 = await pg.evaluate("acctGen")
        check(genAfter3 == genBefore3 + 1, 'setup: getAccount()/resolveAccount() really did bump acctGen via a real switchOwner() detection during this very scan, before any Profile read')
        ft3 = await pg.evaluate("state.scanFailTicket")
        check(ft3 is not None and ft3['gen'] == genAfter3, "the Profile failure is attributed to the account it actually ran under (post-resolution gen=%r), not the pre-resolution ticket (gen=%r): got %r" % (genAfter3, genBefore3, ft3))
        live3 = await pg.evaluate("ticketLive(state.scanFailTicket)")
        check(live3 is True, 'ticketLive(scanFailTicket) is True for the account that is now actually current and failing -- a correct backoff is never mistaken for a stale one')
        # with the attribution now correct, a stale lastScan must not cause a repeated ambient request: the
        # legitimate backoff this failure just earned has to actually hold
        p0 = STATE['profiles']
        await pg.evaluate("() => { state.lastScan = Date.now() - 95000; }")
        await pg.wait_for_timeout(5500)
        check(STATE['profiles'] == p0, 'no further ambient Profile hits: the correctly-attributed backoff holds for the account that is actually failing (%d -> %d)' % (p0, STATE['profiles']))
        FAIL['on'] = False
        await pg.evaluate("() => { state.scanFailCount = 0; state.scanNextTry = 0; state.scanFailTicket = null; state.scanErr = ''; }")

        check(not perr, 'no page errors %s' % perr[:5])
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
print('\n'.join(errors) if errors else 'errors []')
sys.exit(1 if errors else 0)
