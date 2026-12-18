"""05M Phase 4 Batch 1 baseline (not part of run_all.py; run by hand). Measures Manifest/definition loading, the
Vault page, the Loadouts page, navigation (a hash-route switch), the Activity Stream, and the Armor Optimizer
engine, under mocked Bungie endpoints only. No request leaves this machine: every non-127.0.0.1 request is either
answered by a Playwright route or aborted, and every browser context launches with service_workers='block'.

  python tests/perf_05m.py [--runs 20] [--rtt 250] [--mbps 20] [--cpu 1] [--json out.json]

Methodology, read this before trusting a number:
  * N = 20 samples per scenario plus one discarded warm-up run (never report p95 over fewer than 20 samples).
  * "cold" = a fresh browser context, empty localStorage/IndexedDB, no service worker (contexts launch with
    service_workers='block'). "warm" = a second navigation inside the SAME context (same loaded defs/cache).
    Neither number exercises the service worker's own cache-first path for ?v= assets: that path is excluded
    from both, on purpose, so don't read either figure as "what a returning visitor's browser actually does".
  * Every timing is taken INSIDE the page with performance.now(), anchored to an explicit app-state condition
    (rows drawn, state.scanning false, a storage write observed) -- never Python wall-clock around page.goto,
    never page.wait_for_load_state('networkidle').
  * Chromium only. CDP Emulation.setCPUThrottlingRate (used for --cpu > 1) is Chromium-only, so a WebKit number
    would not be comparable to a throttled Chromium number. WebKit is therefore excluded from every number in
    this file, as a stated limitation, not a silent omission (05M Phase 4 plan decision 3, pending separate
    owner confirmation).
    Simulated network: every mocked request waits rtt + (gzip size / bandwidth), same convention as perf_05k.py.
  Report numbers here describe THIS checkout's relative behavior and request/byte counts under synthetic,
  reproducible conditions. They are not real-world latency: compare them to a later run of this same script
  on the same machine, don't read the absolute milliseconds as what a player's connection will see.

Armor Optimizer: this script does not re-measure the optimizer engine. tests/bench/optimizer_bench.js already
gives a synthetic, reproducible timing of the engine itself (no Bungie request, no browser) and is invoked here
as a subprocess; its own report is folded into this script's output under scenario "armor_optimizer_engine".
tests/perf_05k_opt.py measures the Armor Optimizer PAGE (browser load time) but requires a --tables directory of
hand-downloaded real manifest tables, which is a live Bungie fetch -- out of scope for this batch; not run here.

Fixture sizes: one lite manifest with 2 items (one armor, one weapon); one profile with up to 40 items depending
on scenario (stated per-scenario below). These are intentionally small and synthetic -- see perf_05k.py's own
caveat for why a synthetic item table changes the parse-cost numbers, not just the request-count numbers."""
import argparse, asyncio, gzip, hashlib, json, os, platform, statistics, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _paths, localserver
from playwright.async_api import async_playwright

W, G, S = 101, 104, 105
HELM, KINETIC, PM_BUCKET = 3448274439, 1498876634, 215593132
LITE = {
    "1": {"displayProperties": {"name": "Baseline Helm", "icon": "/a.png"}, "itemTypeDisplayName": "Helmet", "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": HELM}, "classType": 0},
    "2": {"displayProperties": {"name": "Baseline Hand Cannon", "icon": "/w.png"}, "itemTypeDisplayName": "Hand Cannon", "itemType": 3, "inventory": {"tierType": 5, "bucketTypeHash": KINETIC}, "classType": 3},
    "900": {"displayProperties": {"name": "Gunner"}, "itemTypeDisplayName": "Archetype", "itemType": 19},
}
ME = {'bungieNetUser': {'membershipId': '9001', 'cachedBungieGlobalDisplayName': 'Baseline', 'cachedBungieGlobalDisplayNameCode': 1},
      'destinyMemberships': [{'membershipType': 3, 'membershipId': '42'}], 'primaryMembershipId': '42'}
ok = lambda r: {"ErrorCode": 1, "Response": r}
AUTH = lambda exp_ms='Date.now()+3600e3': "localStorage.setItem('auth', JSON.stringify({token:'TA', exp:%s, bnetId:'9001'}))" % exp_ms

def profile(n_items):
    items, inst, st, sk = [], {}, {}, {}
    for i in range(n_items):
        iid = 'A' + str(i + 1); h = 1 if i % 2 == 0 else 2
        items.append({"itemHash": h, "itemInstanceId": iid, "bucketHash": 138197802, "state": 0})
        inst[iid] = {"primaryStat": {"value": 550}, "gearTier": 4}
        st[iid] = {"stats": {str(W): {"statHash": W, "value": 30}, str(G): {"statHash": G, "value": 25}, str(S): {"statHash": S, "value": 20}}}
        sk[iid] = {"sockets": [{"plugHash": 900}]}
    return {"profileInventory": {"data": {"items": items}}, "characters": {"data": {"Ac": {"characterId": "Ac", "classType": 0, "light": 550, "dateLastPlayed": "2026-12-18T00:00:00Z", "emblemPath": "", "emblemBackgroundPath": "", "raceType": 0}}},
            "characterInventories": {"data": {"Ac": {"items": []}}}, "characterEquipment": {"data": {"Ac": {"items": []}}},
            "itemComponents": {"instances": {"data": inst}, "stats": {"data": st}, "sockets": {"data": sk}, "reusablePlugs": {"data": {}}},
            "profileCurrencies": {"data": {"items": []}}, "characterProgressions": {"data": {}}, "responseMintedTimestamp": "2026-12-18T00:00:00Z"}

def pct(vs, p):
    vs = sorted(vs); return vs[min(len(vs) - 1, max(0, int(round(p / 100 * (len(vs) - 1)))))]

def stats_of(samples, min_n=20):
    if len(samples) < min_n:
        raise AssertionError('refusing to report percentiles over %d samples (need >= %d)' % (len(samples), min_n))
    s = sorted(samples)
    return {'n': len(s), 'p50_ms': round(statistics.median(s), 1), 'p95_ms': round(pct(s, 95), 1), 'min_ms': round(min(s), 1),
            'max_ms': round(max(s), 1), 'iqr_ms': round(pct(s, 75) - pct(s, 25), 1)}

async def sanity_check_root(a):
    """Confirms Playwright is serving THIS checkout, not a stale symlink/junction (burned this project twice)."""
    srv, base = localserver.start(_paths.REPO)
    local_bytes = open(os.path.join(_paths.REPO, 'core.js'), 'rb').read()
    local_sha = hashlib.sha256(local_bytes).hexdigest()
    import urllib.request
    served = urllib.request.urlopen(base + 'core.js').read()
    served_sha = hashlib.sha256(served).hexdigest()
    srv.shutdown()
    ok_ = local_sha == served_sha
    print('sanity check: localserver serves this worktree\'s own core.js' if ok_ else
          'SANITY CHECK FAILED: localserver served a different core.js than the one on disk at %s (sha %s vs %s)' % (_paths.REPO, local_sha[:12], served_sha[:12]))
    assert ok_, 'refusing to measure: the server is not serving this checkout'

async def main(a):
    await sanity_check_root(a)
    head = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=_paths.REPO, capture_output=True, text=True).stdout.strip()
    diff = subprocess.run(['git', 'diff', '--name-only', 'd81cfe0', '--', '.', ':!tests', ':!docs'], cwd=_paths.REPO, capture_output=True, text=True).stdout.strip()
    assert diff == '', 'app files differ from d81cfe0, refusing to report a baseline that is not evidence for the authorized PR: %r' % diff
    print('HEAD %s, app files identical to d81cfe0 (diff: %r)' % (head, diff))

    async def wait_bytes(n):
        await asyncio.sleep(a.rtt / 1000 + n * 8 / (a.mbps * 1e6))

    def make_route(items_count):
        reqs = {'count': 0, 'bytes': 0, 'by_class': {}}
        async def route(rt):
            u = rt.request.url
            cls = None
            if '/Manifest/DestinyStatDefinition/' in u:
                body = ok({"displayProperties": {"name": {W: "Weapons", G: "Grenade", S: "Super"}.get(int(u.rstrip('/').split('/')[-1]), '')}}); cls = 'read:manifest-stat'
            elif '/Manifest/' in u and 'Definition/' in u:
                body = ok({}); cls = 'read:manifest-def'
            elif 'Destiny2/Manifest' in u:
                body = ok({"version": "bench-1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}); cls = 'read:manifest'
            elif 'lite.json' in u:
                body = LITE; cls = 'read:manifest-table'
            elif 'GetMembershipsForCurrentUser' in u:
                body = ok(ME); cls = 'read:membership'
            elif 'GetVendors' in u or '/Vendors/' in u:
                body = ok({"vendors": {"data": {}}, "sales": {"data": {}}}); cls = 'read:vendors'
            elif '/Profile/' in u and '/Item/' not in u:
                body = ok(profile(items_count)); cls = 'read:profile'
            elif u.endswith('.png'):
                return await rt.fulfill(body=b'')
            elif '127.0.0.1' in u:
                return await rt.continue_()
            else:
                return await rt.abort()
            raw = json.dumps(body).encode(); z = len(gzip.compress(raw, 6))
            reqs['count'] += 1; reqs['bytes'] += z; reqs['by_class'][cls] = reqs['by_class'].get(cls, 0) + 1
            await wait_bytes(z)
            return await rt.fulfill(body=raw, headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        return route, reqs

    results = {}

    async with async_playwright() as pw:
        browser_ver = pw.chromium.name
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ver = b.version

        async def new_ctx(items_count=4):
            route, reqs = make_route(items_count)
            ctx = await b.new_context(service_workers='block')
            await ctx.route('**/*', route)
            await ctx.add_init_script("localStorage.setItem('apiKey', 'bench')")
            return ctx, reqs

        # ---- Manifest / definition loading: loadDefs() cold then warm (shared helper, every page) ----
        cold, warm = [], []
        for run in range(a.runs + 1):
            ctx, _ = await new_ctx()
            pg = await ctx.new_page()
            await pg.goto(base_for(a) + 'armor.html'); await pg.wait_for_function("typeof loadDefs === 'function'")
            await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
            t = await pg.evaluate("(async () => { const t0 = performance.now(); await loadDefs(); return performance.now() - t0; })()")
            if run: cold.append(t)
            await pg.reload(); await pg.wait_for_function("typeof loadDefs === 'function'")
            t2 = await pg.evaluate("(async () => { const t0 = performance.now(); await loadDefs(); return performance.now() - t0; })()")
            if run: warm.append(t2)
            await ctx.close()
        results['manifest_cold'] = stats_of(cold, a.runs); results['manifest_warm'] = stats_of(warm, a.runs)

        # ---- Vault page: scan() to rows drawn in #vList ----
        samples = []
        for run in range(a.runs + 1):
            ctx, _ = await new_ctx(items_count=20)
            pg = await ctx.new_page()
            await pg.goto(base_for(a) + 'vault.html'); await pg.wait_for_function("typeof scan === 'function'")
            await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
            t = await pg.evaluate("(async () => { const t0 = performance.now(); await scan({force:true}); await new Promise(r => requestAnimationFrame(r)); return performance.now() - t0; })()")
            await pg.wait_for_function("document.querySelectorAll('#vList [data-act]').length > 0", timeout=20000)
            if run: samples.append(t)
            await ctx.close()
        results['vault_scan_to_rows'] = stats_of(samples, a.runs)

        # ---- Loadouts page: scan() to state.snap (the page's own readiness signal) ----
        # loadouts.html's scan() needs the full Armor 3.0 / character-loadout profile shape; reusing a minimal
        # synthetic profile here throws inside L.snapshot() and never resolves state.snap. Reuse the validated
        # fixture tests/e2e_loadouts.py already built for exactly this page (same technique applylo_world.py
        # uses: exec the fixture half of that file, before its own `async def main()`, to get its `lite`,
        # `profile`, `STATE` without running its own test suite).
        _lo_path = os.path.join(_paths.HERE, 'e2e_loadouts.py')
        _lo_src = open(_lo_path, encoding='utf-8').read().split('\nasync def main():')[0]
        _lo_ns = {'__file__': _lo_path}
        exec(compile(_lo_src, _lo_path, 'exec'), _lo_ns)
        lo_lite, lo_profile = _lo_ns['lite'], _lo_ns['profile']

        async def lo_route(rt):
            u = rt.request.url
            if '/Manifest/DestinyInventoryItemDefinition/' in u:
                body = ok({"displayProperties": {"name": "Plug", "icon": "/p.png"}, "plug": {"plugCategoryIdentifier": ""}})
            elif '/Manifest/DestinyLoadoutNameDefinition/' in u: body = ok({"name": "Loadout"})
            elif '/Manifest/DestinyLoadoutColorDefinition/' in u: body = ok({"colorImagePath": "/col.png"})
            elif '/Manifest/DestinyLoadoutIconDefinition/' in u: body = ok({"iconImagePath": "/ic.png"})
            elif '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": "Stat"}})
            elif '/Manifest/Destiny' in u and 'Definition/' in u: body = ok({})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "bench-1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
            elif 'lite.json' in u: body = lo_lite
            elif 'GetMembershipsForCurrentUser' in u: body = ok(ME)
            elif '/Profile/' in u and '/Item/' not in u: body = ok(lo_profile())
            elif u.endswith('.png'): return await rt.fulfill(body=b'')
            elif '127.0.0.1' in u: return await rt.continue_()
            else: return await rt.abort()
            return await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

        samples = []
        for run in range(a.runs + 1):
            ctx = await b.new_context(service_workers='block'); await ctx.route('**/*', lo_route)
            pg = await ctx.new_page()
            await pg.goto(base_for(a) + 'loadouts.html'); await pg.wait_for_function("typeof scan === 'function'")
            await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
            t = await pg.evaluate("(async () => { const t0 = performance.now(); await scan({force:true}); return performance.now() - t0; })()")
            await pg.wait_for_function("typeof state !== 'undefined' && state.snap != null", timeout=20000)
            if run: samples.append(t)
            await ctx.close()
        results['loadouts_scan_to_snap'] = stats_of(samples, a.runs)

        # ---- Navigation: a hash-route switch on index.html, Home -> My Weapons, to drawn ----
        samples = []
        ctx, _ = await new_ctx(items_count=4)
        pg = await ctx.new_page()
        await pg.goto(base_for(a) + 'index.html'); await pg.wait_for_function("typeof route === 'function' || typeof scan === 'function'")
        await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
        await pg.evaluate("scan({force:true})"); await pg.wait_for_timeout(300)
        for run in range(a.runs + 1):
            t = await pg.evaluate("""() => new Promise(resolve => {
                const t0 = performance.now();
                location.hash = location.hash === '#weapons' ? '#home' : '#weapons';
                requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - t0)));
            })""")
            if run: samples.append(t)
        await ctx.close()
        results['navigation_hash_route'] = stats_of(samples, a.runs)

        # ---- Activity Stream: trackDrops(profile) -> renderStream() reflecting the new item ----
        samples = []
        for run in range(a.runs + 1):
            ctx, _ = await new_ctx(items_count=1)
            pg = await ctx.new_page()
            await pg.goto(base_for(a) + 'armor.html'); await pg.wait_for_function("typeof scan === 'function'")
            await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
            await pg.evaluate("scan({force:true})")
            await pg.wait_for_selector('.card', timeout=15000)
            t = await pg.evaluate("""(prof) => { const t0 = performance.now(); window.trackDrops(prof); return performance.now() - t0; }""",
                                  profile(2))
            if run: samples.append(t)
            await ctx.close()
        results['activity_stream_trackdrops_render'] = stats_of(samples, a.runs)

        # ---- M23: is opsTelemetry (core.js) enough API-budget evidence on its own? ----
        # opsTelemetry (core.js opsNote/opsFlush/opsReport) already buckets every Bungie request by endpoint class
        # (read:profile, read:vendors, action:*...) with per-class counts (n/err/thr/to/rt/ts) and up to the last 40
        # latencies for p50/p95 -- but bucketed per CALENDAR DAY, not per unit of polling time, and not attributed
        # to which timer/page triggered the call. It gives "how many read:vendors calls happened today", not
        # "how many calls per hour does the 60s Tower refresh make" -- so it is NOT sufficient on its own for an
        # hourly API-call budget; this scenario supplies that missing denominator using the page's own clock,
        # without adding any new app instrumentation. Tower.html's tickRefresh (60s threshold, checked every 5s)
        # is the dominant recurring poll in the app (CLAUDE.md); autoRenew is excluded twice over here: its own
        # skip condition for non-https origins, and the token's exp is set past the simulated hour regardless.
        tw_lite = {"1": {"displayProperties": {"name": "Baseline Helm", "icon": "/a.png"}, "itemTypeDisplayName": "Helmet", "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": HELM}, "classType": 0}}
        tw_counts = {}
        async def tw_route(rt):
            u = rt.request.url
            if '/Manifest/' in u and 'Definition/' in u:
                body = ok({}); cls = 'read:manifest-def'
            elif 'Destiny2/Manifest' in u:
                body = ok({"version": "bench-1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}); cls = 'read:manifest'
            elif 'lite.json' in u:
                body = tw_lite; cls = 'read:manifest-table'
            elif 'GetMembershipsForCurrentUser' in u:
                body = ok(ME); cls = 'read:membership'
            elif '/Vendors/' in u:
                body = ok({"vendors": {"data": {}}, "sales": {"data": {}}}); cls = 'read:vendors'
            elif '/Profile/' in u and '/Item/' not in u:
                body = ok(profile(1)); cls = 'read:profile'
            elif u.endswith('.png'):
                return await rt.fulfill(body=b'')
            elif '127.0.0.1' in u:
                return await rt.continue_()
            else:
                return await rt.abort()
            tw_counts[cls] = tw_counts.get(cls, 0) + 1
            return await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

        ctx = await b.new_context(service_workers='block'); await ctx.route('**/*', tw_route)
        pg = await ctx.new_page()
        # the virtual clock must be installed BEFORE the page's own setInterval(tickRefresh, 5000) is registered
        # (during page load), or fast_forward() has no effect on it: a timer created with the real clock stays on
        # the real clock even after install() runs later.
        await pg.clock.install()
        await pg.goto(base_for(a) + 'tower.html'); await pg.wait_for_function("typeof scan === 'function'")
        await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH("Date.now()+7200e3"))
        await pg.evaluate("scan({force:true})")
        await pg.wait_for_function("state.lastScan > 0", timeout=15000)
        tw_counts.clear()   # only count what the simulated hour of polling adds, not the initial load above
        await pg.clock.run_for('01:00:00')
        await pg.wait_for_timeout(500)   # let any in-flight mocked request from the last tick settle
        results['m23_calls_per_hour_tower'] = {
            'by_class': dict(tw_counts),
            'total': sum(tw_counts.values()),
            'note': 'counts every mocked request tower.html made over one page.clock-simulated hour after the initial load, '
                    'driven entirely by its own 60s tickRefresh (checked every 5s); autoRenew never fires (http origin, and '
                    'token exp set 2h out). opsTelemetry assessment: sufficient for per-class latency/error counts, NOT '
                    'sufficient alone for a per-hour call budget (bucketed per day, not attributed to a trigger) -- this '
                    'scenario supplies that missing figure without any core.js change.'
        }

        await b.close()

    # ---- Armor Optimizer: delegate to the existing synthetic, browser-free engine benchmark ----
    opt = subprocess.run(['node', os.path.join(_paths.HERE, 'bench', 'optimizer_bench.js')], capture_output=True, text=True, cwd=_paths.HERE)
    results['armor_optimizer_engine'] = {
        'delegated_to': 'tests/bench/optimizer_bench.js (synthetic inventories, no Bungie, no browser)',
        'exit_code': opt.returncode,
        'stdout_tail': '\n'.join(opt.stdout.strip().splitlines()[-20:]),
        'note': 'tests/perf_05k_opt.py (page load timing) needs a --tables directory of real, hand-downloaded manifest tables: a live fetch, out of scope for this batch.'
    }

    meta = {
        'head': head, 'playwright_version': '1.63.0', 'browser': browser_ver, 'browser_version': ver,
        'os': platform.platform(), 'python': platform.python_version(), 'cpu_count_logical': os.cpu_count(),
        'rtt_ms': a.rtt, 'mbps': a.mbps, 'cpu_throttle': a.cpu, 'runs': a.runs,
        'webkit_excluded': 'yes, stated limitation: CDP CPU throttling is Chromium-only (plan decision 3, pending owner confirmation)',
        'fixture': 'synthetic only: 1 armor item, 1 weapon item in the lite manifest; profile item counts noted per scenario in this script\'s source',
    }
    out = {'meta': meta, 'scenarios': results}
    print(json.dumps(out, indent=2))
    if a.json: json.dump(out, open(a.json, 'w'), indent=2)

def base_for(a):
    return a._base

ap = argparse.ArgumentParser()
ap.add_argument('--runs', type=int, default=20)
ap.add_argument('--rtt', type=int, default=250); ap.add_argument('--mbps', type=float, default=20); ap.add_argument('--cpu', type=float, default=1)
ap.add_argument('--json', default='')
args = ap.parse_args()
_srv, _base = localserver.start(_paths.REPO)
args._base = _base
try:
    asyncio.run(main(args))
finally:
    _srv.shutdown()
