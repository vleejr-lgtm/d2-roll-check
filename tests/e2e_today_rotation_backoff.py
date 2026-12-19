"""05M M23 corrective commit: today.html's scan() reads two independent things that can each be stale on their own
schedule -- the public weekly rotations (/Destiny2/Milestones/, its own `state.pubDue` from `nextReset()`) and the
signed-in character profile (gated only by the shared ambient `state.failCount` / `state.nextTry`, the backoff this
same PR already added to today.html for the character-read path). An external/owner review (not this batch's own
prior measurement) found that the Milestones branch catches its own failure locally and never re-throws:

    try { state.pub = await bungie('/Destiny2/Milestones/'); ... }
    catch (e){ state.pubErr = e.message || 'unavailable'; }   // swallowed, never rethrown, pubDue never advanced

so when the character Profile read succeeds in the very same scan() call, execution still reaches
`state.lastScan = Date.now(); state.failCount = 0;` unconditionally -- resetting the ambient backoff counter even
though Milestones just failed. Because `state.pubDue` is only ever advanced inside the Milestones *success*
branch, it stays stuck in the past after a failure, and tickRefresh()'s own per-second check
(`if (state.pub && Date.now() >= state.pubDue && !state.scanning){ scan({ silent: true }); return; }`) was not
itself gated on anything -- so with failCount being reset to 0 by the (unrelated, succeeding) character read every
time, nothing ever stops a full scan() -- including a fresh Milestones attempt -- from firing roughly once a
second, indefinitely, for as long as Milestones keeps failing and the character read keeps succeeding.

Fix (this test exercises both halves independently): a separate `rotFailCount`/`rotNextTry` backoff for the
rotations fetch alone (same 1/2/4...15min doubling formula as the existing ambient failCount/nextTry), which (a)
gates the Milestones fetch attempt itself (so a successful character read next to it never resets or masks it),
and (b) gates tickRefresh's own pubDue-passed retrigger (so the per-second timer can't keep retrying while backed
off). Also checks: the character-read ambient failCount/nextTry path is completely unaffected by a concurrent,
independent Milestones failure; and a visible stale-rotations note appears once backed off past the due date.

Fixtures: a trivial lite manifest (today.html's loadDefs/loadActDefs need real manifest tables, not the stub used
by the sevenpages test, since today.html's own scan() calls loadActDefs() before the rotations fetch), an empty
signed-in character profile that always succeeds, and a Milestones route gated by the FAIL flag below. No live
Bungie traffic. State fields are set directly via page.evaluate (the same approach tests/e2e_scan_backoff_sevenpages.py
and tests/e2e_scan_refresh_backoff.py already use) rather than Playwright's clock mock, so the 1-second
setInterval(tickRefresh, 1000) genuinely fires in real (short, bounded) wall-clock waits."""
import json, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import on_host, same_origin
from playwright.async_api import async_playwright
import asyncio

errors = []
def check(cond, what):
    print(('ok   ' if cond else 'FAIL ') + what)
    if not cond: errors.append(what)

LITE = {"1": {"displayProperties": {"name": "Filler Item", "icon": "/a.png"}, "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": 3448274439}, "classType": 0}}
ME = {"bungieNetUser": {"membershipId": "9001"}, "destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42"}
PROF = {"profileInventory": {"data": {"items": []}},
        "characters": {"data": {"c1": {"characterId": "c1", "classType": 2, "light": 2000, "dateLastPlayed": "2026-11-25T00:00:00Z"}}},
        "characterActivities": {"data": {"c1": {"availableActivities": []}}},
        "characterInventories": {"data": {"c1": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": []}}}, "itemComponents": {"instances": {"data": {}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
MS_FAIL = {'on': False}
PROF_FAIL = {'on': False}


async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'today.html'
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(service_workers='block')
        pg = await ctx.new_page()
        perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
        hits = {'ms': 0, 'profile': 0}

        async def route(rt):
            u = rt.request.url
            if u.endswith('config.js'):
                return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
            if on_host(u, 'raw.githubusercontent.com'):
                return await rt.fulfill(body=b'', headers={"content-type": "text/plain"})
            if '/Manifest/Destiny' in u and 'Definition/' in u:
                # DestinyInventoryItemLiteDefinition, DestinyActivityDefinition and friends: empty tables are fine,
                # today.html's loadActDefs() just needs every lookup to resolve to {} rather than hang or throw
                return await rt.fulfill(body=json.dumps(ok({})), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
            if 'Destiny2/Manifest' in u and 'Definition/' not in u:
                body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {
                    "DestinyInventoryItemLiteDefinition": "/common/lite.json",
                    "DestinyActivityDefinition": "/common/act.json", "DestinyActivityModifierDefinition": "/common/mod.json",
                    "DestinyActivityModeDefinition": "/common/mode.json", "DestinyMilestoneDefinition": "/common/ms.json",
                    "DestinyDestinationDefinition": "/common/dest.json", "DestinyPlaceDefinition": "/common/place.json",
                    "DestinyActivityTypeDefinition": "/common/atype.json"}}})
            elif 'lite.json' in u:
                body = LITE
            elif u.endswith(('act.json', 'mod.json', 'mode.json', 'ms.json', 'dest.json', 'place.json', 'atype.json')):
                body = {}
            elif 'GetMembershipsForCurrentUser' in u:
                body = ok(ME)
            elif '/Destiny2/Milestones/' in u:
                hits['ms'] += 1
                if MS_FAIL['on']:
                    return await rt.fulfill(status=503, body=json.dumps({"ErrorCode": 5, "ErrorStatus": "SystemDisabled", "Message": "TEST (05M M23 rotation backoff): simulated Milestones failure"}),
                                             headers={"access-control-allow-origin": "*", "content-type": "application/json"})
                body = ok({})
            elif '/Profile/' in u and '/Item/' not in u:
                hits['profile'] += 1
                if PROF_FAIL['on']:
                    return await rt.fulfill(status=503, body=json.dumps({"ErrorCode": 5, "ErrorStatus": "SystemDisabled", "Message": "TEST (05M M23 rotation backoff): simulated Profile failure"}),
                                             headers={"access-control-allow-origin": "*", "content-type": "application/json"})
                body = ok(PROF)
            elif u.endswith('.png'):
                return await rt.fulfill(body=b'')
            elif same_origin(u, BASE):
                return await rt.continue_()
            else:
                return await rt.abort()
            return await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

        await ctx.route('**/*', route)
        await pg.goto(URL)
        await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'9001'}))")
        await pg.reload()
        await pg.wait_for_function("state.lastScan > 0", timeout=20000)
        check(not perr, 'no page errors during initial load %s' % perr[:5])
        check(hits['ms'] >= 1 and hits['profile'] >= 1, 'setup: initial load hit both Milestones and Profile at least once')

        # ======================================================================================================
        # (1) THE BUG, reproduced directly: Milestones failing on every call while the Profile read keeps
        #     succeeding must not retrigger a Milestones attempt on every single tickRefresh tick (1s). Force
        #     state.pubDue into the past (as a cached, overdue rotation would be) and fail every Milestones call.
        # ======================================================================================================
        MS_FAIL['on'] = True
        await pg.evaluate("() => { state.pubDue = Date.now() - 1000; state.pub = state.pub || {}; }")
        p0 = hits['ms']
        await pg.wait_for_timeout(6500)   # ~6 one-second tickRefresh ticks
        flood = hits['ms'] - p0
        print('MEASURED: %d Milestones requests in ~6.5s with pubDue stuck in the past and Milestones failing every call' % flood)
        check(flood <= 2, 'rotFailCount/rotNextTry backoff bounds the retry rate: at most ~1 attempt then backed off, not one every tick (got %d in 6.5s)' % flood)

        rfc = await pg.evaluate("state.rotFailCount")
        check(rfc >= 1, 'a Milestones failure is actually recorded in its own counter (rotFailCount=%r)' % rfc)
        rnt = await pg.evaluate("state.rotNextTry"); now = await pg.evaluate("Date.now()")
        check(rnt - now > 30000, 'the rotation backoff is holding roughly a minute out, not a few seconds (rotNextTry %dms from now)' % (rnt - now))

        # the character read keeps succeeding throughout -- confirm it actually did, and that doing so did NOT
        # reset or mask the rotation backoff (the heart of the original bug: an unrelated success resetting the
        # shared counter). state.failCount (the ambient, character-read counter) must stay 0 the whole time.
        check(await pg.evaluate("state.failCount") == 0, 'the ambient failCount (character-read backoff) stays 0: the Profile read keeps succeeding and was never touched by the Milestones failure')
        check(await pg.evaluate("state.lastScan > 0"), 'state.lastScan keeps advancing from the successful character reads')

        # ---- while backed off, further ticks make no further Milestones requests at all ----
        p0 = hits['ms']
        await pg.wait_for_timeout(5000)
        check(hits['ms'] == p0, 'no further Milestones hits while the rotation backoff window is still open (%d -> %d)' % (p0, hits['ms']))

        # ---- a successful character read in this same window must never clear rotFailCount/rotNextTry ----
        await pg.evaluate("() => scan({ silent: true })")   # the Profile read succeeds; Milestones is still backed off (rotNextTry in the future) so it is skipped this call
        await pg.wait_for_function("!state.scanning", timeout=20000)
        check(await pg.evaluate("state.rotFailCount") == rfc, 'a successful character-read scan() call does not reset rotFailCount while the rotation backoff window is still open (point 5)')
        check(await pg.evaluate("state.rotNextTry") >= rnt - 500, 'rotNextTry is not pushed backwards by the unrelated successful character read')

        # ---- stale-data UI note appears once backed off past the due date ----
        html = await pg.inner_html('body')
        check('stale' in html.lower() or 'overdue' in html.lower() or 'retrying' in html.lower(), 'a visible stale-rotations note appears while backed off past the due date')

        # ---- an explicit manual refresh (the "Load today" button's scan({force:true})) must never be held back
        #      by the rotation backoff -- requirement 8 is "preserve manual refresh"; only an ambient/silent tick
        #      should ever respect rotNextTry. Milestones still fails here, but the attempt itself must happen. ----
        p0 = hits['ms']
        await pg.evaluate("() => scan({ force: true })")
        await pg.wait_for_function("!state.scanning", timeout=20000)
        check(hits['ms'] == p0 + 1, 'an explicit manual refresh (force:true) still attempts Milestones even while the ambient rotation backoff window is open (%d -> %d)' % (p0, hits['ms']))

        # ======================================================================================================
        # (2) doubling formula for the rotation backoff: force rotFailCount up and confirm 1/2/4...15min capped
        # ======================================================================================================
        await pg.evaluate("() => { state.rotFailCount = 4; state.rotNextTry = 0; state.pubDue = Date.now() - 1000; }")
        p0 = hits['ms']
        await pg.evaluate("() => scan({ silent: true })")
        await pg.wait_for_function("!state.scanning", timeout=20000)
        check(hits['ms'] == p0 + 1, 'the fifth rotation attempt (after four prior failures) actually reaches the network and fails (%d -> %d)' % (p0, hits['ms']))
        fc5 = await pg.evaluate("state.rotFailCount")
        check(fc5 == 5, 'fifth rotation failure recorded (rotFailCount=%r)' % fc5)
        nt5 = await pg.evaluate("state.rotNextTry"); now5 = await pg.evaluate("Date.now()")
        delta5_min = (nt5 - now5) / 60000
        check(14.5 < delta5_min <= 15.0, 'fifth rotation backoff is capped at 15 minutes (2**4=16min would exceed the cap): got %.2f min' % delta5_min)

        # ======================================================================================================
        # (3) success resets rotFailCount to 0, and a fresh failure afterward restarts the doubling at ~1 minute
        #     (mirrors tests/e2e_scan_backoff_sevenpages.py's equivalent check for index.html's ambient counter)
        # ======================================================================================================
        MS_FAIL['on'] = False
        await pg.evaluate("() => { state.pubDue = Date.now() - 1000; state.rotNextTry = 0; }")
        p0 = hits['ms']
        await pg.evaluate("() => scan({ force: true })")
        await pg.wait_for_function("!state.scanning", timeout=20000)
        check(hits['ms'] == p0 + 1, 'the successful rotation refresh actually reached the network (%d -> %d)' % (p0, hits['ms']))
        check(await pg.evaluate("state.rotFailCount") == 0, 'a successful rotation read resets rotFailCount to 0')
        check(await pg.evaluate("state.pubErr") == '', 'a successful rotation read clears pubErr')

        MS_FAIL['on'] = True
        await pg.evaluate("() => { state.pubDue = Date.now() - 1000; }")
        await pg.evaluate("() => scan({ silent: true })")
        await pg.wait_for_function("!state.scanning", timeout=20000)
        check(await pg.evaluate("state.rotFailCount") == 1, 'the next rotation failure after a success starts the count fresh at 1, not continuing a stale escalation')
        nt_fresh = await pg.evaluate("state.rotNextTry"); now_fresh = await pg.evaluate("Date.now()")
        check(50000 < nt_fresh - now_fresh <= 60000, 'the restarted rotation backoff is back to roughly a minute, not still at the old escalated value: got %dms' % (nt_fresh - now_fresh))
        MS_FAIL['on'] = False
        await pg.evaluate("() => { state.rotFailCount = 0; state.rotNextTry = 0; state.pubErr = ''; }")

        # ======================================================================================================
        # (4) the reverse case: the character (Profile) read fails repeatedly while Milestones keeps succeeding.
        #     the existing ambient failCount/nextTry backoff (already added to today.html earlier in this PR, for
        #     the character-read path) must be completely unaffected by this change -- it is a separate field.
        # ======================================================================================================
        await pg.evaluate("() => { state.failCount = 0; state.nextTry = 0; state.lastScan = Date.now() - 65000; }")
        PROF_FAIL['on'] = True
        p0 = hits['profile']
        await pg.evaluate("() => scan({ silent: true })")
        await pg.wait_for_function("!state.scanning", timeout=20000)
        check(hits['profile'] == p0 + 1, 'the ambient character-read backoff still gets exactly one attempt on first failure (%d -> %d)' % (p0, hits['profile']))
        check(await pg.evaluate("state.failCount") == 1, 'the ambient failCount (character-read) still increments normally -- unaffected by the new rotFailCount field')
        nt_amb = await pg.evaluate("state.nextTry"); now_amb = await pg.evaluate("Date.now()")
        check(50000 < nt_amb - now_amb <= 60000, 'the ambient character-read backoff is still roughly a minute, exactly as before this change: got %dms' % (nt_amb - now_amb))
        # a further silent attempt is held back by the (unaffected) ambient gate
        p0 = hits['profile']
        await pg.evaluate("() => { state.lastScan = Date.now() - 65000; scan({ silent: true }); }")
        await pg.wait_for_timeout(500)
        check(hits['profile'] == p0, 'further ambient character-read attempts are still held back while backed off, exactly as before this change (%d -> %d)' % (p0, hits['profile']))
        PROF_FAIL['on'] = False
        await pg.evaluate("() => { state.failCount = 0; state.nextTry = 0; }")

        check(not perr, 'no page errors overall %s' % perr[:5])
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
print('\n'.join(errors) if errors else 'errors []')
sys.exit(1 if errors else 0)
