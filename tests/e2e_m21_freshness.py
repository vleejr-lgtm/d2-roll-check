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

        await b.close()
    print('errors', errors)

asyncio.run(main())
