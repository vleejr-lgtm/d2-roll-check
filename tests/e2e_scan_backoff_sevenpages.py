"""05M Phase 4 M23 implementation PR: two deterministic regression checks for index.html, the representative page
for both parts of this PR.

(a) index.html's focus/visibilitychange auto-rescan floor. Before this PR, index.html gated its own
`window.addEventListener('focus', () => { if (autoRefreshOk(15e3)) scan({silent:true}); })` at only 15 seconds --
far looser than every other page's own 60-90s steady-state auto-refresh timer (tests/perf_05m.py's
m23_focus_scans_index scenario measured 225 of 225 synthetic 16s-cadence focus events triggering a scan over a
simulated hour: 225 read:profile calls, 229 total). This PR raises both the focus and visibilitychange call sites
to `autoRefreshOk(60e3)`. This test is a negative control (a focus event fired while state.lastScan is only 16s
old must NOT scan -- confirming 15s genuinely stopped working, not just that nothing fires at all) paired with a
positive control (a focus event fired once state.lastScan is 65s old DOES scan -- confirming the 60s floor itself
genuinely works, not merely that it is "longer than before").

(b) The same bounded exponential backoff tower.html and loadouts.html already use (state.failCount / state.nextTry,
doubling 1, 2, 4... minutes, capped at 15 minutes, reset to 0 on any success) added to index.html by this PR (and,
identically, to armor.html, vendors.html, today.html, character.html, vault.html, shaders.html -- not re-tested
per page here, since all seven copy the exact same four pieces from the same tower.html source; index.html is the
one exercised end to end). Confirms: a silent ambient scan is held back while failCount>0 and Date.now() <
nextTry; a manual, non-silent scan (or a silent scan explicitly marked opts.manual, index.html's own
Refresh-button and post-write-rescan pattern) is never held back even deep in an active backoff window; and a
single success resets failCount to 0, so the next failure starts the doubling sequence over rather than continuing
a stale escalation.

Fixtures only: a trivial lite manifest (no items), an empty profile, Profile requests either succeed or fail
depending on the FAIL flag this test flips. No live Bungie traffic."""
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
PROF = {"profileInventory": {"data": {"items": []}}, "characters": {"data": {}}, "characterInventories": {"data": {}}, "characterEquipment": {"data": {}},
        "itemComponents": {"instances": {"data": {}}, "stats": {"data": {}}, "sockets": {"data": {}}, "reusablePlugs": {"data": {}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
FAIL = {"on": False}

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'index.html'
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(service_workers='block')
        pg = await ctx.new_page()
        perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
        profile_hits = {'n': 0}

        async def route(rt):
            u = rt.request.url
            if u.endswith('config.js'):
                return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
            if on_host(u, 'raw.githubusercontent.com'):
                return await rt.fulfill(body=b'', headers={"content-type": "text/plain"})
            if '/Manifest/DestinyInventoryItemDefinition/' in u:
                return await rt.fulfill(body=json.dumps(ok({})), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
            if 'Destiny2/Manifest' in u and 'Definition/' not in u:
                body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
            elif 'lite.json' in u:
                body = LITE
            elif 'GetMembershipsForCurrentUser' in u:
                body = ok(ME)
            elif '/Profile/' in u and '/Item/' not in u:
                profile_hits['n'] += 1
                if FAIL['on']:
                    return await rt.fulfill(status=503, body=json.dumps({"ErrorCode": 5, "ErrorStatus": "SystemDisabled", "Message": "TEST (05M M23 backoff): simulated failure"}),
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
        # index.html scans itself on load when already signed in (afterLoad -> auth.valid() -> scan()); wait for
        # that one to finish rather than racing it with a second manual call
        await pg.wait_for_function("state.lastScan > 0", timeout=20000)
        check(not perr, 'no page errors during initial load %s' % perr[:5])

        # ---- (a) 60s floor: negative control -- a focus event 16s after the last scan must NOT trigger a scan ----
        p0 = profile_hits['n']
        await pg.evaluate("() => { state.lastScan = Date.now() - 16000; window.dispatchEvent(new Event('focus')); }")
        await pg.wait_for_timeout(400)
        check(profile_hits['n'] == p0, 'a focus event 16s after the last scan does not trigger a rescan under the new 60s floor (%d -> %d)' % (p0, profile_hits['n']))

        # same negative control via visibilitychange (index.html wires both listeners to the same 60e3 floor)
        p0 = profile_hits['n']
        await pg.evaluate("() => { state.lastScan = Date.now() - 16000; document.dispatchEvent(new Event('visibilitychange')); }")
        await pg.wait_for_timeout(400)
        check(profile_hits['n'] == p0, 'a visibilitychange event 16s after the last scan does not trigger a rescan either (%d -> %d)' % (p0, profile_hits['n']))

        # ---- (a) 60s floor: positive control -- a focus event 65s after the last scan DOES trigger a scan ----
        p0 = profile_hits['n']
        await pg.evaluate("() => { state.lastScan = Date.now() - 65000; window.dispatchEvent(new Event('focus')); }")
        await pg.wait_for_timeout(600)
        check(profile_hits['n'] == p0 + 1, 'a focus event 65s after the last scan under the new 60s floor does trigger exactly one rescan (%d -> %d)' % (p0, profile_hits['n']))
        await pg.wait_for_function("!state.scanning", timeout=20000)

        # ---- (b) backoff: a failing silent (ambient) scan is held back while failCount>0 and nextTry hasn't passed ----
        FAIL['on'] = True
        await pg.evaluate("() => { state.lastScan = Date.now() - 65000; }")
        p0 = profile_hits['n']
        await pg.evaluate("() => scan({ silent: true })")
        await pg.wait_for_timeout(600)
        check(profile_hits['n'] == p0 + 1, 'the first ambient attempt actually reaches the network and fails (%d -> %d)' % (p0, profile_hits['n']))
        fc1 = await pg.evaluate("state.failCount")
        check(fc1 == 1, 'exactly one failure recorded (failCount=%r)' % fc1)
        nt1 = await pg.evaluate("state.nextTry"); now1 = await pg.evaluate("Date.now()")
        check(50000 < nt1 - now1 <= 60000, 'first backoff is roughly a minute out (2**0=1min): got %dms' % (nt1 - now1))

        # a further silent ambient attempt is held back entirely (no network hit) while inside the backoff window
        p0 = profile_hits['n']
        await pg.evaluate("() => { state.lastScan = Date.now() - 65000; scan({ silent: true }); }")
        await pg.wait_for_timeout(400)
        check(profile_hits['n'] == p0, 'a further silent ambient scan is held back entirely while backed off (%d -> %d)' % (p0, profile_hits['n']))
        check(await pg.evaluate("state.failCount") == 1, 'failCount unchanged while backed off (no attempt means no new failure)')

        # doubling: force failCount up to 4 and confirm the 5th attempt lands at the (uncapped) 16-minute formula
        # capped to 15 minutes -- Math.min(15*60e3, 60e3*2**(failCount-1))
        await pg.evaluate("() => { state.failCount = 4; state.nextTry = 0; state.lastScan = Date.now() - 65000; }")
        p0 = profile_hits['n']
        await pg.evaluate("() => scan({ silent: true })")
        await pg.wait_for_timeout(600)
        check(profile_hits['n'] == p0 + 1, 'the fifth ambient attempt (after four prior failures) actually runs and fails (%d -> %d)' % (p0, profile_hits['n']))
        fc5 = await pg.evaluate("state.failCount")
        check(fc5 == 5, 'fifth failure recorded (failCount=%r)' % fc5)
        nt5 = await pg.evaluate("state.nextTry"); now5 = await pg.evaluate("Date.now()")
        delta5_min = (nt5 - now5) / 60000
        check(14.5 < delta5_min <= 15.0, 'fifth backoff is capped at 15 minutes (2**4=16min would exceed the cap): got %.2f min' % delta5_min)

        # ---- manual bypass: a non-silent manual scan always reaches the network, even deep in an active backoff ----
        p0 = profile_hits['n']
        await pg.evaluate("() => scan({ force: true })")
        await pg.wait_for_timeout(600)
        check(profile_hits['n'] == p0 + 1, 'an explicit non-silent scan({force:true}) is never held back by the backoff gate (%d -> %d)' % (p0, profile_hits['n']))

        # index.html's own quirk: the Refresh button passes silent:true too, but also opts.manual -- confirm that
        # specific combination also bypasses the gate (this is the reason the gate checks opts.manual, not just
        # opts.silent, unlike tower.html which never needs to distinguish the two)
        await pg.evaluate("() => { state.failCount = 5; state.nextTry = Date.now() + 10 * 60e3; }")
        p0 = profile_hits['n']
        await pg.evaluate("() => scan({ silent: true, manual: true })")
        await pg.wait_for_timeout(600)
        check(profile_hits['n'] == p0 + 1, 'a silent scan explicitly marked opts.manual (the Refresh button pattern) still bypasses the backoff gate (%d -> %d)' % (p0, profile_hits['n']))

        # ---- success resets failCount to 0, so the next failure starts the sequence over ----
        FAIL['on'] = False
        await pg.evaluate("() => { state.failCount = 3; state.nextTry = Date.now() + 5 * 60e3; state.lastScan = Date.now() - 65000; }")
        p0 = profile_hits['n']
        await pg.evaluate("() => scan({ force: true })")
        await pg.wait_for_function("!state.scanning", timeout=20000)
        check(profile_hits['n'] == p0 + 1, 'the successful refresh actually reached the network (%d -> %d)' % (p0, profile_hits['n']))
        check(await pg.evaluate("state.failCount") == 0, 'a successful scan resets failCount to 0')
        # tower.html's own pattern only resets failCount on success, never nextTry directly -- that's fine, since
        # the backoff guard is `opts.silent && state.failCount && ...`: with failCount back to 0 the guard's own
        # short-circuit makes a stale nextTry irrelevant. Confirm that directly: an ambient silent scan right
        # after a success is NOT held back, whatever nextTry still holds.
        p_after_reset = profile_hits['n']
        await pg.evaluate("() => { state.lastScan = Date.now() - 65000; scan({ silent: true }); }")
        await pg.wait_for_timeout(600)
        check(profile_hits['n'] == p_after_reset + 1, 'a stale nextTry left over from before the reset does not block the next ambient attempt, since failCount is back to 0 (%d -> %d)' % (p_after_reset, profile_hits['n']))
        await pg.evaluate("() => { state.failCount = 0; state.nextTry = 0; }")

        # a fresh failure right after the reset starts the doubling sequence over at 1, not continuing from 3
        FAIL['on'] = True
        await pg.evaluate("() => { state.lastScan = Date.now() - 65000; }")
        await pg.evaluate("() => scan({ silent: true })")
        await pg.wait_for_timeout(600)
        check(await pg.evaluate("state.failCount") == 1, 'the next failure after a success starts the count fresh at 1, not continuing a stale escalation')
        nt_fresh = await pg.evaluate("state.nextTry"); now_fresh = await pg.evaluate("Date.now()")
        check(50000 < nt_fresh - now_fresh <= 60000, 'the restarted backoff is back to roughly a minute, not still at the old escalated value: got %dms' % (nt_fresh - now_fresh))
        FAIL['on'] = False

        check(not perr, 'no page errors overall %s' % perr[:5])
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
print('\n'.join(errors) if errors else 'errors []')
sys.exit(1 if errors else 0)
