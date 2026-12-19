"""05M Phase 4 Batch 2, M21: Activity Stream freshness. Covers the 4 explicit states the panel can show
(#streamFresh, data-fresh attribute) -- no read yet, fresh, stale (merged with "last read failed", see PR notes),
responseMintedTimestamp missing/malformed ("unavailable") -- plus signed-out (no freshness text at all, same as
the existing privacy rule) and the clock-skew tolerance. No real Bungie calls: every non-local request is mocked
or aborted. Every scenario installs page.clock BEFORE goto(), per the project's own documented lesson (M19-era,
restated in perf_05m.py): a setInterval created on the real clock before clock.install() is called stays on the
real clock, so renderStream()'s own 30s interval would never see a fast-forward applied afterward."""
import asyncio, json, os, sys, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _paths
from playwright.async_api import async_playwright

errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)

W, G, S = 101, 104, 105
HELM = 3448274439
LITE = {"1": {"displayProperties": {"name": "Baseline Helm", "icon": "/a.png"}, "itemTypeDisplayName": "Helmet",
              "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": HELM}, "classType": 0},
        "900": {"displayProperties": {"name": "Gunner"}, "itemTypeDisplayName": "Archetype", "itemType": 19}}
ME = {'bungieNetUser': {'membershipId': '9001', 'cachedBungieGlobalDisplayName': 'Baseline', 'cachedBungieGlobalDisplayNameCode': 1},
      'destinyMemberships': [{'membershipType': 3, 'membershipId': '42'}], 'primaryMembershipId': '42'}
ok = lambda r: {"ErrorCode": 1, "Response": r}

def profile(minted, n_items=1):
    items, inst, st, sk = [], {}, {}, {}
    for i in range(n_items):
        iid = 'A' + str(i + 1)
        items.append({"itemHash": 1, "itemInstanceId": iid, "bucketHash": 138197802, "state": 0})
        inst[iid] = {"primaryStat": {"value": 550}, "gearTier": 4}
        st[iid] = {"stats": {str(W): {"statHash": W, "value": 30}, str(G): {"statHash": G, "value": 25}, str(S): {"statHash": S, "value": 20}}}
        sk[iid] = {"sockets": [{"plugHash": 900}]}
    body = {"profileInventory": {"data": {"items": items}}, "characters": {"data": {"Ac": {"characterId": "Ac", "classType": 0, "light": 550, "dateLastPlayed": "2026-12-18T00:00:00Z", "emblemPath": "", "emblemBackgroundPath": "", "raceType": 0}}},
            "characterInventories": {"data": {"Ac": {"items": []}}}, "characterEquipment": {"data": {"Ac": {"items": []}}},
            "itemComponents": {"instances": {"data": inst}, "stats": {"data": st}, "sockets": {"data": sk}, "reusablePlugs": {"data": {}}},
            "profileCurrencies": {"data": {"items": []}}, "characterProgressions": {"data": {}}}
    if minted is not None:
        body["responseMintedTimestamp"] = minted
    return body

AUTH = "localStorage.setItem('auth', JSON.stringify({token:'TA', exp:Date.now()+3600e3, bnetId:'9001'})); localStorage.setItem('acctOwner','9001:42'); localStorage.setItem('apiKey','bench');"

def make_route(ctl):
    """ctl: {'minted': iso string or None, 'hold': bool, 'events': []}. Holding lets a test observe the page
    before any successful profile read lands (the 'no read yet' state)."""
    async def route(rt):
        u = rt.request.url
        if u.endswith('config.js'):
            return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
        if '/Manifest/DestinyStatDefinition/' in u:
            body = ok({"displayProperties": {"name": {W: "Weapons", G: "Grenade", S: "Super"}.get(int(u.rstrip('/').split('/')[-1]), '')}})
        elif '/Manifest/' in u and 'Definition/' in u:
            body = ok({})
        elif 'Destiny2/Manifest' in u:
            body = ok({"version": "m21-1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
        elif 'lite.json' in u:
            body = LITE
        elif 'GetMembershipsForCurrentUser' in u:
            body = ok(ME)
        elif 'GetVendors' in u or '/Vendors/' in u:
            body = ok({"vendors": {"data": {}}, "sales": {"data": {}}})
        elif '/Profile/' in u and '/Item/' not in u:
            if ctl.get('hold'):
                ev = asyncio.Event(); ctl['events'].append(ev); await ev.wait()
            if ctl.get('fail'):
                return await rt.fulfill(status=500, body='')
            # negative control (case 8 below): a real wall-clock delay on THIS mocked response, so T_start->
            # T_received (responseTime) has something genuine to measure, independent of whatever synthetic
            # responseMintedTimestamp offset is fed in. Without this, response time would be a few ms of
            # scheduling noise and could pass the "stays stable across skew values" assertion for the wrong
            # reason (0 == 0), not because it is actually decoupled from the minted-timestamp skew.
            if ctl.get('delay_ms'): await asyncio.sleep(ctl['delay_ms'] / 1000)
            body = ok(profile(ctl.get('minted'), ctl.get('n_items', 1)))
        elif u.endswith('.png'):
            return await rt.fulfill(body=b'')
        elif u.startswith('http'):
            return await rt.abort()
        else:
            return await rt.continue_()
        return await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
    return route

def release(ctl):
    ctl['hold'] = False
    for e in ctl['events']: e.set()
    ctl['events'] = []

async def open_stream(pg):
    if await pg.evaluate("document.getElementById('stream').classList.contains('hidden')"):
        await pg.click('#btnStream')
    await pg.wait_for_timeout(100)

async def fresh_state(pg):
    return await pg.evaluate("() => { const e = document.getElementById('streamFresh'); return e ? {state: e.dataset.fresh, text: e.textContent} : null; }")

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])

        # ---- 1. No read yet: the profile request is held open, so the page never completes a successful read ----
        ctl = {'hold': True, 'events': [], 'minted': '2026-12-18T12:00:00Z'}
        ctx = await b.new_context(service_workers='block')
        await ctx.route('**/*', make_route(ctl))
        pg = await ctx.new_page()
        await pg.clock.install()
        await pg.goto(_paths.file_uri('armor.html'))
        await pg.evaluate(AUTH)
        await pg.wait_for_function("typeof scan === 'function'")
        await pg.evaluate("scan({force:true}); 1")
        await pg.wait_for_timeout(300)
        await open_stream(pg)
        st = await fresh_state(pg)
        check(st is not None and st['state'] == 'none', '1) before any successful read, the panel shows the no-read-yet state (%r)' % st)
        check(st is not None and 'No Bungie read yet' in st['text'], '1) the no-read-yet wording is plain and honest (%r)' % st)
        check(await pg.evaluate("window.streamFreshness()") is None, '1) streamFreshness() reports nothing before any good read')
        release(ctl)
        await pg.wait_for_selector('.card', timeout=15000)
        await ctx.close()

        # ---- 2. Fresh, then stale after 11 simulated minutes with no further successful read (also stands in for
        #         "last read failed": nothing newer is confirmed either way, see PR notes for why this is one state) ----
        NOW = datetime.datetime(2026, 12, 18, 12, 0, 0, tzinfo=datetime.timezone.utc)
        minted_iso = NOW.strftime('%Y-%m-%dT%H:%M:%SZ')
        ctl = {'hold': False, 'events': [], 'minted': minted_iso}
        ctx = await b.new_context(service_workers='block')
        await ctx.route('**/*', make_route(ctl))
        pg = await ctx.new_page()
        await pg.clock.install(time=NOW)
        await pg.goto(_paths.file_uri('armor.html'))
        await pg.evaluate(AUTH)
        await pg.wait_for_function("typeof scan === 'function'")
        await pg.evaluate("scan({force:true})")
        await pg.wait_for_selector('.card', timeout=15000)
        await open_stream(pg)
        st = await fresh_state(pg)
        check(st is not None and st['state'] == 'fresh', '2) right after a good read, the panel shows fresh (%r)' % st)
        check(st is not None and 'as of' in st['text'] and 'just happened' not in st['text'].lower(), '2) fresh wording only claims "as of", never that something just happened (%r)' % st)
        ms = await pg.evaluate("window.streamFreshness()")
        check(ms is not None and ms['mintedAt'] is not None and ms['receivedAt'] is not None, '2) streamFreshness() exposes minted and received timestamps for measurement (%r)' % ms)
        check(abs(ms['receivedAt'] - ms['mintedAt']) < 5000, '2) minted and received are close together right after the read (%r)' % ms)
        # fail every subsequent read, then move the clock past the 10 minute staleness threshold
        ctl['fail'] = True
        await pg.clock.run_for(11 * 60 * 1000)
        await pg.wait_for_timeout(200)
        st2 = await fresh_state(pg)
        check(st2 is not None and st2['state'] == 'stale', '2) 11 minutes with no further good read: the panel shows stale (%r)' % st2)
        check(st2 is not None and 'out of date' in st2['text'].lower(), '2) stale wording says data may be out of date, in plain words (%r)' % st2)
        check('No Bungie read yet' not in st2['text'], '2) stale is not confused with no-read-yet')
        await ctx.close()

        # ---- 3. responseMintedTimestamp missing from the response: an explicit "unavailable" state, never a guess ----
        ctl = {'hold': False, 'events': [], 'minted': None}
        ctx = await b.new_context(service_workers='block')
        await ctx.route('**/*', make_route(ctl))
        pg = await ctx.new_page()
        await pg.clock.install()
        await pg.goto(_paths.file_uri('armor.html'))
        await pg.evaluate(AUTH)
        await pg.wait_for_function("typeof scan === 'function'")
        await pg.evaluate("scan({force:true})")
        await pg.wait_for_selector('.card', timeout=15000)
        await open_stream(pg)
        st = await fresh_state(pg)
        check(st is not None and st['state'] == 'unknown', '3) a missing responseMintedTimestamp shows unavailable, not a guess (%r)' % st)
        check(st is not None and 'unavailable' in st['text'].lower(), '3) the unavailable wording is plain (%r)' % st)
        ms = await pg.evaluate("window.streamFreshness()")
        check(ms is not None and ms['mintedAt'] is None and ms['mintedRaw'] is None, '3) streamFreshness() reports a null minted time, never a fabricated one (%r)' % ms)
        # a malformed (unparseable) timestamp must read the same way, never throw and never show a negative/garbage lag
        await pg.evaluate("window.trackDrops(%s)" % json.dumps(dict(profile(None, 1), responseMintedTimestamp='not-a-date')))
        st3 = await fresh_state(pg)
        check(st3 is not None and st3['state'] == 'unknown', '3) a malformed responseMintedTimestamp also reads as unavailable (%r)' % st3)
        await ctx.close()

        # ---- 3b. clock skew tolerance: a small negative lag (minted slightly after "now") still reads as fresh ----
        NOW2 = datetime.datetime(2026, 12, 18, 12, 0, 0, tzinfo=datetime.timezone.utc)
        ahead_iso = (NOW2 + datetime.timedelta(seconds=30)).strftime('%Y-%m-%dT%H:%M:%SZ')
        ctl = {'hold': False, 'events': [], 'minted': ahead_iso}
        ctx = await b.new_context(service_workers='block')
        await ctx.route('**/*', make_route(ctl))
        pg = await ctx.new_page()
        await pg.clock.install(time=NOW2)
        await pg.goto(_paths.file_uri('armor.html'))
        await pg.evaluate(AUTH)
        await pg.wait_for_function("typeof scan === 'function'")
        await pg.evaluate("scan({force:true})")
        await pg.wait_for_selector('.card', timeout=15000)
        await open_stream(pg)
        st = await fresh_state(pg)
        check(st is not None and st['state'] == 'fresh', '3b) a small clock-skew-sized negative lag still reads fresh, not unavailable (%r)' % st)
        # now push the minted time far ahead (implausible skew) -- must read unavailable, never a negative number shown
        far_iso = (NOW2 + datetime.timedelta(hours=5)).strftime('%Y-%m-%dT%H:%M:%SZ')
        await pg.evaluate("window.trackDrops(%s)" % json.dumps(profile(far_iso, 1)))
        st2 = await fresh_state(pg)
        check(st2 is not None and st2['state'] == 'unknown', '3b) an implausible (far future) minted time reads unavailable, not a negative lag (%r)' % st2)
        check('-' not in (st2['text'] if st2 else ''), '3b) no negative number ever shown to the player (%r)' % st2)
        await ctx.close()

        # ---- 4. Signed out: no freshness text at all, same rule as the rest of the Activity Stream (historyVisible) ----
        ctl = {'hold': False, 'events': [], 'minted': minted_iso}
        ctx = await b.new_context(service_workers='block')
        await ctx.route('**/*', make_route(ctl))
        pg = await ctx.new_page()
        await pg.clock.install()
        await pg.goto(_paths.file_uri('armor.html'))
        await pg.wait_for_function("typeof scan === 'function'")
        await open_stream(pg)
        st = await fresh_state(pg)
        check(st is None, '4) signed out: no #streamFresh element at all (%r)' % st)
        txt = await pg.evaluate("document.getElementById('streamList').textContent")
        check('Sign in to see your activity' in txt, '4) signed out: the existing privacy message is shown instead')
        check(await pg.evaluate("window.streamFreshness()") is None, '4) signed out: streamFreshness() reports nothing')
        await ctx.close()

        # ---- 5. Correction (owner review): a response that just arrived via a REAL scan, but carries an old
        #         responseMintedTimestamp, must read as stale -- never fresh -- because staleness follows Bungie's
        #         own clock (mintedAt), not merely "we just got an answer". The merged version of this PR checked
        #         time-since-our-last-successful-receive instead, so a response minted 15 minutes ago that had
        #         just landed read as fresh; fixed by deciding the UI state from now-minus-mintedAt alone. Uses a
        #         real scan({force:true}), not a direct trackDrops() call, so receivedAt comes from core.js's own
        #         receivedAtOf(), not a value this test fabricates. ----
        NOW5 = datetime.datetime(2026, 12, 18, 12, 0, 0, tzinfo=datetime.timezone.utc)
        old_minted_iso = (NOW5 - datetime.timedelta(minutes=15)).strftime('%Y-%m-%dT%H:%M:%SZ')
        ctl = {'hold': False, 'events': [], 'minted': old_minted_iso}
        ctx = await b.new_context(service_workers='block')
        await ctx.route('**/*', make_route(ctl))
        pg = await ctx.new_page()
        await pg.clock.install(time=NOW5)
        await pg.goto(_paths.file_uri('armor.html'))
        await pg.evaluate(AUTH)
        await pg.wait_for_function("typeof scan === 'function'")
        await pg.evaluate("scan({force:true})")
        await pg.wait_for_selector('.card', timeout=15000)
        await open_stream(pg)
        st = await fresh_state(pg)
        check(st is not None and st['state'] == 'stale', '5) a just-received response with a 15 minute old responseMintedTimestamp reads stale, not fresh (%r)' % st)
        ms = await pg.evaluate("window.streamFreshness()")
        check(ms is not None and ms.get('reason') == 'source-lag', '5) the internal reason is source-lag: Bungie answered promptly but with already-old data (%r)' % ms)
        now_ms = await pg.evaluate("Date.now()")
        check(ms is not None and ms['receivedAt'] is not None and abs(ms['receivedAt'] - now_ms) < 5000, '5) receivedAt itself is from the just-now read, not stale (%r)' % ms)
        check(ms is not None and ms['receivedAt'] is not None and ms['mintedAt'] is not None and (ms['receivedAt'] - ms['mintedAt']) >= 14 * 60 * 1000, '5) sourceLag reflects the ~15 minute gap between minted and received (%r)' % ms)
        await ctx.close()

        # ---- 6. Correction (owner review): T_presented is captured once per response, the first time it is
        #         actually drawn, and held constant across later redraws of the SAME response -- the merged
        #         version of this PR recomputed it on every redraw (freshnessHtml() set it unconditionally), which
        #         would make "when did the player first see this" drift forward every 30s tick for no reason. ----
        NOW6 = datetime.datetime(2026, 12, 18, 12, 0, 0, tzinfo=datetime.timezone.utc)
        minted6 = NOW6.strftime('%Y-%m-%dT%H:%M:%SZ')
        ctl = {'hold': False, 'events': [], 'minted': minted6}
        ctx = await b.new_context(service_workers='block')
        await ctx.route('**/*', make_route(ctl))
        pg = await ctx.new_page()
        await pg.clock.install(time=NOW6)
        await pg.goto(_paths.file_uri('armor.html'))
        await pg.evaluate(AUTH)
        await pg.wait_for_function("typeof scan === 'function'")
        # armor.html auto-refreshes every 60s by default (REFRESH_SECS, tickRefresh()): turned off here so the
        # clock advances below (90s, then another 2 min) can't trigger a real new scan of their own and
        # contaminate the "no new read landed" precondition this test depends on
        await pg.evaluate("localStorage.setItem('autoRefresh','0')")
        await pg.evaluate("scan({force:true})")
        await pg.wait_for_selector('.card', timeout=15000)
        await pg.evaluate("document.getElementById('autoRefresh').checked = false")
        await open_stream(pg)
        ms1 = await pg.evaluate("window.streamFreshness()")
        check(ms1 is not None and ms1['presentedAt'] is not None, '6) the first presentation captures presentedAt (%r)' % ms1)
        txt1 = await fresh_state(pg)
        # advance the clock with no new read landing, then force two more redraws of the SAME response
        await pg.clock.run_for(90 * 1000)
        await pg.evaluate("window.renderStream()")
        txt2 = await fresh_state(pg)
        check(txt1 is not None and txt2 is not None and txt1['text'] != txt2['text'], '6) a real redraw happened -- the displayed age actually moved (%r -> %r), proving this is not a no-op check' % (txt1['text'], txt2['text']))
        ms2 = await pg.evaluate("window.streamFreshness()")
        check(ms2 is not None and ms2['receivedAt'] == ms1['receivedAt'], '6) precondition: no new read landed between redraws, receivedAt is unchanged (%r vs %r)' % (ms2, ms1))
        check(ms2 is not None and ms2['presentedAt'] == ms1['presentedAt'], '6) presentedAt is NOT overwritten by a redraw of the same response (%r vs %r)' % (ms2, ms1))
        await pg.clock.run_for(2 * 60 * 1000)
        await pg.evaluate("window.renderStream()")
        ms3 = await pg.evaluate("window.streamFreshness()")
        check(ms3 is not None and ms3['presentedAt'] == ms1['presentedAt'], '6) still unchanged after a second redraw cycle (%r vs %r)' % (ms3, ms1))
        # a genuinely NEW response (a fresh scan) gets its own fresh presentedAt, never the previous read's
        ctl['minted'] = (NOW6 + datetime.timedelta(minutes=5)).strftime('%Y-%m-%dT%H:%M:%SZ')
        await pg.evaluate("scan({force:true})")
        await pg.wait_for_timeout(100)
        ms4 = await pg.evaluate("window.streamFreshness()")
        check(ms4 is not None and ms4['presentedAt'] is not None and ms4['presentedAt'] != ms1['presentedAt'], '6) a new response gets its own presentedAt, not the stale one from the previous read (%r vs %r)' % (ms4, ms1))
        await ctx.close()

        # ---- 7. Correction (owner review): switching accounts must reset/clear freshness state cleanly, so one
        #         account's minted/received/presented data never shows after a switch to another account. The
        #         merged PR claimed this worked (lastRead = null on the 'd2rc:account' listener) but had no test
        #         proving it; this proves both the listener AND the real mechanism every page's scan() relies on
        #         (ticketLive(t)) to refuse a read that was already in flight when the switch happened. ----
        NOW7 = datetime.datetime(2026, 12, 18, 12, 0, 0, tzinfo=datetime.timezone.utc)
        minted7 = NOW7.strftime('%Y-%m-%dT%H:%M:%SZ')
        ctl = {'hold': False, 'events': [], 'minted': minted7}
        ctx = await b.new_context(service_workers='block')
        await ctx.route('**/*', make_route(ctl))
        pg = await ctx.new_page()
        await pg.clock.install(time=NOW7)
        await pg.goto(_paths.file_uri('armor.html'))
        await pg.evaluate(AUTH)
        await pg.wait_for_function("typeof scan === 'function'")
        await pg.evaluate("scan({force:true})")
        await pg.wait_for_selector('.card', timeout=15000)
        await open_stream(pg)
        ms_before = await pg.evaluate("window.streamFreshness()")
        check(ms_before is not None and ms_before['mintedAt'] is not None, '7) before a switch, the signed-in account has freshness data (%r)' % ms_before)
        await pg.evaluate("window.accountReset('test-switch')")   # the real function core.js's signOut()/switchOwner() call, not just the event in isolation
        ms_after = await pg.evaluate("window.streamFreshness()")
        check(ms_after is None, "7) accountReset() clears all freshness state -- the previous account's age never shows after a switch (%r)" % ms_after)
        st_after = await fresh_state(pg)
        check(st_after is not None and st_after['state'] == 'none', "7) after the reset the panel shows no-read-yet again, never the previous account's age (%r)" % st_after)
        # the race: a read already in flight when the switch happens must never be allowed to land afterward.
        # Every page's own scan() takes a ticket (acctTicket()) before reading and checks ticketLive(t) before
        # calling trackDrops(); accountReset() bumps the generation that check relies on, so a ticket taken before
        # the switch is provably dead after it -- this is the actual mechanism, checked directly rather than
        # racing real timers against a mocked network, which would be nondeterministic to assert on.
        race = await pg.evaluate("""() => {
            const t = acctTicket();
            const before = ticketLive(t);
            accountReset('test-ticket-race');
            const after = ticketLive(t);
            return { before, after };
        }""")
        check(race['before'] is True, '7b) a ticket taken right before a reset is live at that moment (%r)' % race)
        check(race['after'] is False, '7b) the SAME ticket is dead immediately after accountReset() -- this is what stops a response already in flight from ever reaching trackDrops() for the new account (%r)' % race)
        await ctx.close()

        # ---- 8. Phase 4 correction, negative control: responseTime (T_received - T_start, core.js's local-clock
        #         request/response latency) must be genuinely decoupled from sourceAge (T_received - T_minted,
        #         cross-clock). Prove it by holding the REAL mocked network delay constant (a real asyncio.sleep on
        #         the route, not a synthetic number -- otherwise this would just restate whatever the production
        #         code already computes) while varying only the synthetic responseMintedTimestamp between a
        #         near-zero skew and a 20 minute skew: responseTime must stay effectively the same (within mock-
        #         timing noise) across both, while sourceAge must move by roughly 20 minutes. If responseTime ever
        #         tracked the minted-timestamp offset, the two figures would be the same underlying number
        #         relabeled, not actually independent measurements -- which is exactly the bug this correction
        #         exists to rule out. No page.clock.install() here deliberately: a fake/paused clock would freeze
        #         Date.now() in the browser while the real asyncio.sleep() below elapses on the mock route, so the
        #         real delay would never show up in responseTime at all (a vacuous pass, 0 == 0) -- this case needs
        #         the browser's own real wall clock running during the real network delay. ----
        DELAY_MS = 400   # well above mock-timing/scheduling noise, well below the 10 minute staleness threshold
        samples = {}
        for label, minted_offset_s in (('near_zero_skew', 2), ('twenty_minute_skew', 20 * 60)):
            NOW8 = datetime.datetime.now(datetime.timezone.utc)
            minted8 = (NOW8 - datetime.timedelta(seconds=minted_offset_s)).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'
            ctl = {'hold': False, 'events': [], 'minted': minted8, 'delay_ms': DELAY_MS}
            ctx = await b.new_context(service_workers='block')
            await ctx.route('**/*', make_route(ctl))
            pg = await ctx.new_page()
            # real clock on purpose (see note above)
            await pg.goto(_paths.file_uri('armor.html'))
            await pg.evaluate(AUTH)
            await pg.wait_for_function("typeof scan === 'function'")
            await pg.evaluate("scan({force:true})")
            await pg.wait_for_selector('.card', timeout=15000)
            await open_stream(pg)
            ms = await pg.evaluate("window.streamFreshness()")
            samples[label] = ms
            await ctx.close()

        near, far = samples['near_zero_skew'], samples['twenty_minute_skew']
        check(near is not None and far is not None, '8) both skew scenarios produced a freshness reading (%r)' % samples)
        for label, ms in samples.items():
            check(ms is not None and ms.get('responseTime') is not None, '8) %s: responseTime is present, not null (%r)' % (label, ms))
            check(ms is not None and ms.get('sourceAge') is not None, '8) %s: sourceAge is present, not null (%r)' % (label, ms))
            # the real delay must actually show up in responseTime (rules out a vacuous pass where responseTime
            # is near-zero for an unrelated reason, e.g. object identity lost again)
            check(ms is not None and ms['responseTime'] >= DELAY_MS * 0.6, '8) %s: responseTime reflects the real mocked delay, not near-zero (%r, delay fed %dms)' % (label, ms, DELAY_MS))
        if near is not None and far is not None and near.get('responseTime') is not None and far.get('responseTime') is not None:
            rt_diff = abs(near['responseTime'] - far['responseTime'])
            check(rt_diff < DELAY_MS, '8) responseTime stays effectively the same across a near-zero and a 20 minute minted-timestamp skew (near=%r far=%r diff=%r) -- proves responseTime does NOT vary with responseMintedTimestamp' % (near['responseTime'], far['responseTime'], rt_diff))
        if near is not None and far is not None and near.get('sourceAge') is not None and far.get('sourceAge') is not None:
            src_diff = far['sourceAge'] - near['sourceAge']
            check(src_diff > 15 * 60 * 1000, '8) sourceAge moves by roughly the 20 minute skew fed in, unlike responseTime (near=%r far=%r diff=%r)' % (near['sourceAge'], far['sourceAge'], src_diff))
        if near is not None and far is not None and near.get('responseTime') is not None and far.get('sourceAge') is not None:
            check(abs(far['responseTime'] - far['sourceAge']) > 15 * 60 * 1000, '8) in the 20 minute skew case, responseTime and sourceAge are far apart -- not the same number relabeled (%r)' % far)

        await b.close()
    print('errors', errors)

asyncio.run(main())
