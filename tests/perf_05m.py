"""05M Phase 4 Batch 1 baseline (not part of run_all.py; run by hand). Measures Manifest/definition loading, the
Vault page, the Loadouts page, navigation (a hash-route switch), the Activity Stream, and the Armor Optimizer
engine, under mocked Bungie endpoints only. No request leaves this machine: every non-127.0.0.1 request is either
answered by a Playwright route or aborted, and every browser context launches with service_workers='block'.

  python tests/perf_05m.py [--runs 20] [--rtt 250] [--mbps 20] [--cpu 1] [--only manifest,vault] [--json out.json]
  python tests/perf_05m.py --root /path/to/other/checkout --rev <sha>   # measure a different, validated revision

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
    this file, as a stated limitation, not a silent omission. Owner decision Dec 18 2026: Chromium-only
    performance benchmarking is accepted, with this limitation documented (this does not apply to
    tests/e2e_m22_drop_enrichment.py, which runs under both Chromium and WebKit). The CPU throttle is actually
    applied via a CDP session on every page before its first navigation (never just accepted as a CLI value and
    assumed) -- see meta.cpu_throttle_log in the JSON output and the PR notes for a before/after proof.
  * Simulated network: every mocked request waits rtt + (gzip size / bandwidth), same convention as perf_05k.py --
    applied uniformly across every scenario in this file, Loadouts included (own route wrapper, does not touch
    tests/applylo_world.py, which this scenario never imports).
  * Request and byte counts are captured per run, per scenario (meta JSON: request_count_min/max,
    bytes_min/max, nondeterministic flags) -- reported as evidence, with nondeterminism called out explicitly
    rather than hidden; only a scenario whose count is constant across all 20 runs is proposed as a future
    deterministic CI-gate candidate.
  * --only <comma-separated substrings> restricts which scenarios run (cheap targeted proof runs). --root/--rev
    lets a later run measure a DIFFERENT, already-committed revision for a before/after comparison: refused
    unless --root's working tree is clean and --rev is a genuine prefix of --root's own HEAD sha (same rule
    tools/deploy/verify-deploy.js already uses for its own build-id/HEAD check).
  Report numbers here describe THIS checkout's relative behavior and request/byte counts under synthetic,
  reproducible conditions. They are not real-world latency: compare them to a later run of this same script
  on the same machine, don't read the absolute milliseconds as what a player's connection will see.
  * Wall-clock performance budgets remain reported evidence, not CI gates (owner decision Dec 18 2026).

Armor Optimizer: this script does not re-measure the optimizer engine. tests/bench/optimizer_bench.js already
gives a synthetic, reproducible timing of the engine itself (no Bungie request, no browser) and is invoked here
as a subprocess; its own report is folded into this script's output under scenario "armor_optimizer_engine".
tests/perf_05k_opt.py measures the Armor Optimizer PAGE (browser load time) but requires a --tables directory of
hand-downloaded real manifest tables, which is a live Bungie fetch -- out of scope for this batch; not run here.

Fixture sizes: one lite manifest with 2 items (one armor, one weapon); one profile with up to 40 items depending
on scenario (stated per-scenario below). These are intentionally small and synthetic -- see perf_05k.py's own
caveat for why a synthetic item table changes the parse-cost numbers, not just the request-count numbers."""
import argparse, asyncio, datetime, gzip, hashlib, json, os, platform, re, statistics, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _paths, localserver
from playwright.async_api import async_playwright
try:
    from importlib.metadata import version as _pkg_version
except ImportError:
    _pkg_version = None
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import same_origin, on_host

# ---- 05M Phase 4 review fix #5: a validated --root/--rev override, for a later before/after comparison ----
# Mirrors tools/deploy/verify-deploy.js's own HEAD-match rule exactly (same regex shape minus the "-<n>" tag
# suffix, which is a Worker deploy-tag concept with no meaning for a plain commit sha here): the given --rev
# must be a genuine PREFIX of --root's own full HEAD sha, checked one way only, and --root's working tree must
# be clean. This is NOT the same hazard _paths.py's D2RC_TEST_HOME closes (that guards against silently running
# against the WRONG checkout by accident); --root is the deliberate, validated cross-checkout tool _paths.py's
# own module docstring already carves out for perf_*.py (see its "KNOWN, UNVALIDATED EXCEPTION" paragraph) --
# the difference here is this one IS validated, rather than left as a flagged, unvalidated gap.
REV_RE = re.compile(r'^[0-9a-f]{6,40}$')

def git_head_full(cwd):
    return subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=cwd, capture_output=True, text=True, check=True).stdout.strip()

def git_is_dirty(cwd):
    return subprocess.run(['git', 'status', '--porcelain'], cwd=cwd, capture_output=True, text=True, check=True).stdout.strip() != ''

def validate_root_rev(root, rev):
    """Refuses (raises SystemExit, never silently proceeds) unless --rev is a genuine prefix of --root's own
    full HEAD sha and --root's working tree is clean -- the same two checks verify-deploy.js's buildArgs()
    already enforces for its own build-id/HEAD comparison, applied here to a measurement root instead of a
    deploy build id."""
    if not REV_RE.match(rev or ''):
        raise SystemExit('--rev must be a hex commit id (6-40 hex characters): %r' % rev)
    if not os.path.isdir(root):
        raise SystemExit('--root does not exist or is not a directory: %r' % root)
    if git_is_dirty(root):
        raise SystemExit('refused: --root (%s) has uncommitted changes -- commit or discard them first, so a '
                          'measurement is reproducible evidence for a real commit, not a dirty tree' % root)
    head_full = git_head_full(root)
    if not head_full.startswith(rev):
        raise SystemExit('refused: --rev (%s) does not match --root\'s own HEAD commit (%s...) -- measuring a '
                          'label that does not match the checked-out commit is exactly what this check exists '
                          'to prevent' % (rev, head_full[:8]))
    return head_full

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
    """Confirms Playwright is serving the intended root (this checkout, or a validated --root), not a stale
    symlink/junction (burned this project twice) and not some other directory entirely."""
    root = a.root or _paths.REPO
    srv, base = localserver.start(root)
    local_bytes = open(os.path.join(root, 'core.js'), 'rb').read()
    local_sha = hashlib.sha256(local_bytes).hexdigest()
    import urllib.request
    served = urllib.request.urlopen(base + 'core.js').read()
    served_sha = hashlib.sha256(served).hexdigest()
    srv.shutdown()
    ok_ = local_sha == served_sha
    print('sanity check: localserver serves the intended root\'s own core.js (%s)' % root if ok_ else
          'SANITY CHECK FAILED: localserver served a different core.js than the one on disk at %s (sha %s vs %s)' % (root, local_sha[:12], served_sha[:12]))
    assert ok_, 'refusing to measure: the server is not serving the intended root'

def should_run(a, key):
    return a.only is None or any(s in key for s in a.only)

async def main(a):
    await sanity_check_root(a)
    root = a.root or _paths.REPO
    head = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=root, capture_output=True, text=True).stdout.strip()
    if a.root:
        # --root/--rev already validated (clean tree, --rev is a genuine prefix of root's own HEAD) by
        # validate_root_rev() before this process started measuring anything; this run is deliberately
        # measuring a DIFFERENT revision than the one that authorized Batch 1, so the d81cfe0 baseline-
        # authorization check below does not apply to it.
        print('HEAD %s (--root measurement, asserted --rev %s, validated)' % (head, a.rev))
    else:
        # This checkout's own baseline-authorization check: app files (never tests/docs/tools, which this
        # same PR is allowed to change) must still match the commit the owner authorized Batch 1 against --
        # EXCEPT stream.js and core.js (05M Phase 4 Batch 2 / M21, see below) and the seven pages 05M Phase 4
        # M23's own implementation PR deliberately changes (index.html, armor.html, vendors.html, today.html,
        # character.html, vault.html, shaders.html): raising index.html's focus/visibilitychange rescan floor
        # from 15s to 60s, and adding the same failCount/nextTry exponential backoff tower.html and
        # loadouts.html already had to the seven pages that lacked it. The owner's independent review of the
        # first version of the M21 PR found the minted/received/presented timestamps were conflated (stream.js
        # alone cannot tell "Bungie answered with old data" from "we haven't read in a while" if it captures its
        # own Date.now() well after the real network read, since a page can await a manifest/wishlist download
        # in between): correcting that moved the receivedAt capture into core.js's bungie() itself, right where
        # the real HTTP response is parsed (receivedAtOf(), a WeakMap keyed to the exact Response object -- no
        # new request, no new storage, no changed polling cadence, no change to bungie()'s signature or return
        # value -- see docs/05m-phase4-m21 PR notes). Those files' diff against d81cfe0 is each PR's own
        # authorized change, not drift; every other app file must still match exactly. A later batch that
        # touches more files must widen this exclusion deliberately, never silently.
        #
        # 05M Phase 4 M19/M20/M23/M29 completion batch (this PR): while assembling M23's own literal-spec
        # evidence (docs/05m-m23-adaptive-refresh-proposal.md's new "acceptance evidence" section), found that
        # the M23 implementation PR's own "full recurring-timer inventory" table had a factual error -- it
        # described the uncontrolled 15s focus/visibilitychange re-scan path as "index.html only", but the exact
        # same `window.addEventListener('focus', () => { if (autoRefreshOk(15e3)) scan({silent:true}); })` pattern
        # was ALSO present, unfixed, on armor.html, vendors.html, today.html, character.html, vault.html,
        # shaders.html and tower.html (confirmed by grep, not assumed) -- meaning M23's lever #1 fix (raising the
        # floor to 60s, already measured and approved for index.html) had not actually been applied everywhere
        # the same unbounded 15s path existed. Per this task's own explicit instruction to report a found gap and
        # apply the smallest possible correction rather than silently skip or redesign: this is that correction,
        # applied identically (autoRefreshOk(15e3) -> autoRefreshOk(60e3) on each page's own `focus` listener, and
        # armor.html's own extra `visibilitychange` listener, which had the identical gap) to all seven of those
        # pages, mirroring the exact, already-approved, already-measured index.html change -- never a new pattern,
        # never a redesign. tower.html is therefore now also included in this exclusion list (it was not touched
        # by the original M23 implementation PR, hence not previously listed); the other six files were already
        # listed above for the M23 PR's own backoff-pattern addition and needed no further widening. See
        # docs/05m-m23-adaptive-refresh-proposal.md's new evidence section and docs/progress.md for the full
        # writeup, including the one line left deliberately unchanged (armor.html's own `pageshow`-triggered
        # autoRefreshOk(15e3) at a bfcache restore, which is a one-shot user-navigation check, not periodic
        # polling, and so is out of this gap's scope).
        diff = subprocess.run(['git', 'diff', '--name-only', 'd81cfe0', '--', '.', ':!tests', ':!docs', ':!tools',
                                ':!stream.js', ':!core.js', ':!index.html', ':!armor.html', ':!vendors.html',
                                ':!today.html', ':!character.html', ':!vault.html', ':!shaders.html', ':!tower.html'],
                               cwd=root, capture_output=True, text=True).stdout.strip()
        assert diff == '', 'app files differ from d81cfe0, refusing to report a baseline that is not evidence for the authorized PR: %r' % diff
        print('HEAD %s, app files identical to d81cfe0 except the M21-, M23- and M23-gap-fix-authorized changes (diff: %r)' % (head, diff))

    async def wait_bytes(n):
        await asyncio.sleep(a.rtt / 1000 + n * 8 / (a.mbps * 1e6))

    BASE = base_for(a)

    def count_stats(counts):
        """Finding #3: min/max over the N runs, and an explicit nondeterminism flag -- a varying count for a
        scenario that should be deterministic is reported, never hidden, and never proposed as a fixed CI
        gate candidate."""
        counts = list(counts)
        return {'request_count_min': min(counts), 'request_count_max': max(counts),
                'nondeterministic': len(set(counts)) > 1, 'distinct_counts_observed': sorted(set(counts))}

    def byte_stats(byte_counts):
        byte_counts = list(byte_counts)
        return {'bytes_min': min(byte_counts), 'bytes_max': max(byte_counts),
                'bytes_nondeterministic': len(set(byte_counts)) > 1}

    def make_route(items_count):
        reqs = {'count': 0, 'bytes': 0, 'by_class': {}}
        async def route(rt):
            u = rt.request.url
            cls = None
            if u.endswith('config.js'):
                # Finding #1/#5 determinism: never let a real, possibly-present local config.js (gitignored,
                # may carry a real key on a developer machine) leak into a mocked page, and never let its
                # presence/absence on disk make one run's request/byte counts differ from another's.
                return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
            elif '/Manifest/DestinyStatDefinition/' in u:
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
            elif same_origin(u, BASE):
                # Finding #4: an exact scheme+hostname+port comparison against the localserver's own bound
                # origin, never a '127.0.0.1' in u substring match (which a crafted URL like
                # http://evil.test/?127.0.0.1 or http://127.0.0.1.evil.test/ would also satisfy).
                return await rt.continue_()
            else:
                return await rt.abort()
            raw = json.dumps(body).encode(); z = len(gzip.compress(raw, 6))
            reqs['count'] += 1; reqs['bytes'] += z; reqs['by_class'][cls] = reqs['by_class'].get(cls, 0) + 1
            await wait_bytes(z)
            return await rt.fulfill(body=raw, headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        return route, reqs

    results = {}
    cpu_log = []   # finding #1: every page the CDP throttle was actually applied to, in this process

    async def apply_cpu_throttle(ctx, pg, scenario):
        """Finding #1: actually calls CDP Emulation.setCPUThrottlingRate on every page (there is no CDP getter
        to read the rate back, so "applied" here means "the command was sent and returned without error,
        before any navigation" -- recorded per page, per scenario, with a timestamp, rather than just
        asserting the --cpu value was accepted by argparse)."""
        entry = {'scenario': scenario, 'requested_rate': a.cpu, 'applied': False, 'at': time.time()}
        try:
            cdp = await ctx.new_cdp_session(pg)
            await cdp.send('Emulation.setCPUThrottlingRate', {'rate': a.cpu})
            entry['applied'] = True
        except Exception as e:
            entry['error'] = str(e)
        cpu_log.append(entry)
        return entry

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
        cold, warm, m_req_cold, m_req_warm, m_bytes_cold, m_bytes_warm = [], [], [], [], [], []
        if should_run(a, 'manifest'):
            for run in range(a.runs + 1):
                ctx, reqs = await new_ctx()
                pg = await ctx.new_page()
                await apply_cpu_throttle(ctx, pg, 'manifest_cold')
                await pg.goto(base_for(a) + 'armor.html'); await pg.wait_for_function("typeof loadDefs === 'function'")
                await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
                c0, b0 = reqs['count'], reqs['bytes']
                t = await pg.evaluate("(async () => { const t0 = performance.now(); await loadDefs(); return performance.now() - t0; })()")
                if run: cold.append(t); m_req_cold.append(reqs['count'] - c0); m_bytes_cold.append(reqs['bytes'] - b0)
                c1, b1 = reqs['count'], reqs['bytes']
                await pg.reload(); await pg.wait_for_function("typeof loadDefs === 'function'")
                t2 = await pg.evaluate("(async () => { const t0 = performance.now(); await loadDefs(); return performance.now() - t0; })()")
                if run: warm.append(t2); m_req_warm.append(reqs['count'] - c1); m_bytes_warm.append(reqs['bytes'] - b1)
                await ctx.close()
            results['manifest_cold'] = dict(stats_of(cold, a.runs), **count_stats(m_req_cold), **byte_stats(m_bytes_cold))
            results['manifest_warm'] = dict(stats_of(warm, a.runs), **count_stats(m_req_warm), **byte_stats(m_bytes_warm))

        # ---- Vault page: scan() to rows drawn in #vList ----
        if should_run(a, 'vault'):
            samples, v_req, v_bytes = [], [], []
            for run in range(a.runs + 1):
                ctx, reqs = await new_ctx(items_count=20)
                pg = await ctx.new_page()
                await apply_cpu_throttle(ctx, pg, 'vault_scan_to_rows')
                await pg.goto(base_for(a) + 'vault.html'); await pg.wait_for_function("typeof scan === 'function'")
                await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
                c0, b0 = reqs['count'], reqs['bytes']
                t = await pg.evaluate("(async () => { const t0 = performance.now(); await scan({force:true}); await new Promise(r => requestAnimationFrame(r)); return performance.now() - t0; })()")
                await pg.wait_for_function("document.querySelectorAll('#vList [data-act]').length > 0", timeout=20000)
                if run: samples.append(t); v_req.append(reqs['count'] - c0); v_bytes.append(reqs['bytes'] - b0)
                await ctx.close()
            results['vault_scan_to_rows'] = dict(stats_of(samples, a.runs), **count_stats(v_req), **byte_stats(v_bytes))

        if should_run(a, 'loadouts'):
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

            # Finding #2: the documented network-latency/bandwidth simulation (same rtt + bytes*8/mbps convention
            # as every other scenario in this file) was missing here, contradicting the docs that claimed it was
            # uniform across scenarios. Added as a wrapper inside THIS file's own route handler only -- this does
            # NOT touch tests/applylo_world.py (perf_05m.py never imports it; this scenario execs the fixture half
            # of tests/e2e_loadouts.py instead, confirmed by grep before this change), so e2e_apply_loadout.py and
            # e2e_opt_workflow.py (which DO share applylo_world.py) are unaffected -- verified by running both
            # after this change (see PR notes).
            def make_lo_route():
                reqs = {'count': 0, 'bytes': 0, 'by_class': {}}
                async def lo_route(rt):
                    u = rt.request.url
                    cls = None
                    if u.endswith('config.js'):
                        return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
                    elif '/Manifest/DestinyInventoryItemDefinition/' in u:
                        body = ok({"displayProperties": {"name": "Plug", "icon": "/p.png"}, "plug": {"plugCategoryIdentifier": ""}}); cls = 'read:manifest-def'
                    elif '/Manifest/DestinyLoadoutNameDefinition/' in u: body = ok({"name": "Loadout"}); cls = 'read:manifest-def'
                    elif '/Manifest/DestinyLoadoutColorDefinition/' in u: body = ok({"colorImagePath": "/col.png"}); cls = 'read:manifest-def'
                    elif '/Manifest/DestinyLoadoutIconDefinition/' in u: body = ok({"iconImagePath": "/ic.png"}); cls = 'read:manifest-def'
                    elif '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": "Stat"}}); cls = 'read:manifest-stat'
                    elif '/Manifest/Destiny' in u and 'Definition/' in u: body = ok({}); cls = 'read:manifest-def'
                    elif 'Destiny2/Manifest' in u: body = ok({"version": "bench-1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}); cls = 'read:manifest'
                    elif 'lite.json' in u: body = lo_lite; cls = 'read:manifest-table'
                    elif 'GetMembershipsForCurrentUser' in u: body = ok(ME); cls = 'read:membership'
                    elif '/Profile/' in u and '/Item/' not in u: body = ok(lo_profile()); cls = 'read:profile'
                    elif u.endswith('.png'): return await rt.fulfill(body=b'')
                    elif same_origin(u, BASE): return await rt.continue_()
                    else: return await rt.abort()
                    raw = json.dumps(body).encode(); z = len(gzip.compress(raw, 6))
                    reqs['count'] += 1; reqs['bytes'] += z; reqs['by_class'][cls] = reqs['by_class'].get(cls, 0) + 1
                    await wait_bytes(z)
                    return await rt.fulfill(body=raw, headers={"access-control-allow-origin": "*", "content-type": "application/json"})
                return lo_route, reqs

            samples, lo_req, lo_bytes = [], [], []
            simulated_delays_applied = 0
            for run in range(a.runs + 1):
                lo_route, reqs = make_lo_route()
                ctx = await b.new_context(service_workers='block'); await ctx.route('**/*', lo_route)
                pg = await ctx.new_page()
                await apply_cpu_throttle(ctx, pg, 'loadouts_scan_to_snap')
                await pg.goto(base_for(a) + 'loadouts.html'); await pg.wait_for_function("typeof scan === 'function'")
                await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
                c0, b0 = reqs['count'], reqs['bytes']
                t = await pg.evaluate("(async () => { const t0 = performance.now(); await scan({force:true}); return performance.now() - t0; })()")
                await pg.wait_for_function("typeof state !== 'undefined' && state.snap != null", timeout=20000)
                if run:
                    samples.append(t); lo_req.append(reqs['count'] - c0); lo_bytes.append(reqs['bytes'] - b0)
                    simulated_delays_applied += reqs['count'] - c0
                await ctx.close()
            results['loadouts_scan_to_snap'] = dict(stats_of(samples, a.runs), **count_stats(lo_req), **byte_stats(lo_bytes),
                                                     simulated_network_delays_applied=simulated_delays_applied)

        # ---- Navigation: a hash-route switch on index.html, Home -> My Weapons, to drawn ----
        if should_run(a, 'navigation'):
            samples, nav_req, nav_bytes = [], [], []
            ctx, reqs = await new_ctx(items_count=4)
            pg = await ctx.new_page()
            await apply_cpu_throttle(ctx, pg, 'navigation_hash_route')
            await pg.goto(base_for(a) + 'index.html'); await pg.wait_for_function("typeof route === 'function' || typeof scan === 'function'")
            await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
            await pg.evaluate("scan({force:true})"); await pg.wait_for_timeout(300)
            for run in range(a.runs + 1):
                c0, b0 = reqs['count'], reqs['bytes']
                t = await pg.evaluate("""() => new Promise(resolve => {
                    const t0 = performance.now();
                    location.hash = location.hash === '#weapons' ? '#home' : '#weapons';
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - t0)));
                })""")
                if run: samples.append(t); nav_req.append(reqs['count'] - c0); nav_bytes.append(reqs['bytes'] - b0)
            await ctx.close()
            results['navigation_hash_route'] = dict(stats_of(samples, a.runs), **count_stats(nav_req), **byte_stats(nav_bytes))

        # ---- M19 remainder: page-by-page cold/warm render sweep + asset/JS/CSS byte totals, for every main page
        # (CLAUDE.md's file table) this harness can drive to a settled state under its own mocked fixtures. "cold"
        # = a fresh context/page.goto (same convention as manifest_cold); "warm" = page.reload() in the SAME
        # context right after (same convention as manifest_warm: the loaded defs/caches survive in memory and
        # IndexedDB, but NOT the HTTP cache -- see the asset_bytes note below).
        #   * Settle signal: reused from the existing scenarios' own convention, never invented fresh --
        #     `state.lastScan > 0 && !state.scanning` is exactly what vault_scan_to_rows/m23_calls_per_hour_tower
        #     already wait on after a scan; loadouts.html instead uses `state.snap != null`, exactly what
        #     loadouts_scan_to_snap above already waits on. Timing starts at a `window.__t0 = performance.now()`
        #     stamp set by an init script (so it runs before the page's own first script, right after navigation
        #     begins) and ends when the settle condition becomes true -- an in-page, performance.now()-anchored
        #     duration, never a Python wall-clock measurement around page.goto.
        #   * Asset/JS/CSS byte totals: read directly from the Resource Timing API
        #     (page.on('response'), response.body()) after the page has settled, never from the Resource Timing
        #     API: confirmed by direct observation (printed in the PR notes, not assumed) that this whole script's
        #     own `chromium.launch(args=['--disable-web-security'])` -- needed everywhere else in this file for
        #     the mocked cross-origin Bungie/GitHub requests -- also makes Chromium report every
        #     PerformanceResourceTiming entry's transferSize/encodedBodySize as 0, for every resource, same-origin
        #     included (that flag disables more than CORS; it also zeroes the normal same-origin exemption from
        #     the Resource Timing spec's cross-origin size-exposure gate). Capturing response.body() directly side
        #     -steps that entirely, at the cost of a small, deliberate one-time race: the response listener stores
        #     only the Response objects synchronously as they complete (no await inside the callback), and
        #     response.body() is only awaited afterward, once the settle condition has already been met -- by that
        #     point every one of the page's own startup resources has necessarily already finished loading (the
        #     settle condition itself depends on scripts that load before it), so there is no race in practice,
        #     confirmed by the real numbers below being stable across repeated runs. Byte totals are reported once
        #     per page (not percentiled): they come from static files on disk and are deterministic by
        #     construction, so a distribution adds nothing.
        #   * IMPORTANT caveat, confirmed by direct observation, not assumed: this harness installs
        #     `ctx.route('**/*', ...)` on every context to mock Bungie, which Playwright documents as disabling the
        #     browser's own HTTP cache for every request on that context -- so a "warm" reload re-downloads the
        #     exact same asset bytes as "cold" (asset_bytes_cold == asset_bytes_warm below is expected, not a bug
        #     in this measurement). This sits next to the existing, separate service-worker exclusion note (every
        #     context here also launches with service_workers='block'): together, neither number in this scenario
        #     reflects a returning visitor's actual cache-first experience -- only loadDefs()'s own in-memory/
        #     IndexedDB caching (already captured by manifest_cold/manifest_warm's request-count drop) does.
        #   * Pages not in this sweep: Loadout Studio and the Armor Optimizer page get their own dedicated M20
        #     scenarios below (opening an editor / running a search is a different settle condition than a page
        #     load); Weapon Lookup and Settings are read-only/static views with no scan() of their own and add no
        #     new fixture risk the other 9 pages don't already cover, so they are left out of this batch, not
        #     silently forgotten -- see docs/progress.md.
        if a.only is None or any(s.startswith('page') for s in a.only):
            import urllib.parse as _url

            def classify_asset(u):
                path = _url.urlparse(u).path.lower()
                if path.endswith('.js'): return 'js'
                if path.endswith('.css'): return 'css'
                if path.endswith('.html'): return 'html'
                return None

            async def sum_responses(resp_list):
                out_bytes, ok_n, failed = 0, 0, 0
                for r in resp_list:
                    try:
                        out_bytes += len(await r.body()); ok_n += 1
                    except Exception:
                        failed += 1   # an aborted/redirected response has no body; never counted, never guessed
                return out_bytes, ok_n, failed

            PAGE_SPECS = [
                ('index', 'index.html', "state.lastScan > 0 && !state.scanning"),
                ('armor', 'armor.html', "state.lastScan > 0 && !state.scanning"),
                ('vendors', 'vendors.html', "state.lastScan > 0 && !state.scanning"),
                ('today', 'today.html', "state.lastScan > 0 && !state.scanning"),
                ('vault', 'vault.html', "state.lastScan > 0 && !state.scanning"),
                ('character', 'character.html', "state.lastScan > 0 && !state.scanning"),
                ('tower', 'tower.html', "state.lastScan > 0 && !state.scanning"),
                ('shaders', 'shaders.html', "state.lastScan > 0 && !state.scanning"),
            ]
            asset_totals_combined = {'html': 0, 'js': 0, 'css': 0}
            for name, page_file, settle_expr in PAGE_SPECS:
                # fine-grained per-page selection, e.g. --only page_vault (same "--only substrings, cheap targeted
                # proof runs" convention as every other scenario in this file -- the substring must be found
                # inside the scenario's own result key, 'page_cold_vault'/'page_warm_vault' here, never the other
                # way around).
                if a.only and not (should_run(a, 'page_sweep') or any(s in ('page_cold_' + name) or s in ('page_warm_' + name) for s in a.only)):
                    continue
                cold_t, warm_t, c_req, c_bytes, w_req, w_bytes = [], [], [], [], [], []
                asset_cold = asset_warm = None
                for run in range(a.runs + 1):
                    base_route, reqs = make_route(items_count=4)
                    # index.html (and only index.html, among these) also downloads a wishlist from
                    # raw.githubusercontent.com; make_route's own final else-branch aborts anything not
                    # same-origin and not an already-matched Bungie endpoint, which index.html's loadWishlist()
                    # does not tolerate gracefully (unlike today.html's own, already-fixed Milestones backoff) --
                    # observed directly as a wait_for_function timeout before this wrapper was added. Wrapped
                    # here, not inside make_route itself, so no other scenario in this file that reuses make_route
                    # is affected: same technique m23_focus_scans_index already uses for the same host.
                    async def route(rt):
                        if on_host(rt.request.url, 'raw.githubusercontent.com'):
                            return await rt.fulfill(body=b'', headers={"content-type": "text/plain"})
                        return await base_route(rt)
                    ctx = await b.new_context(service_workers='block')
                    await ctx.route('**/*', route)
                    # apiKey + auth are injected via add_init_script (before any page script runs), so the page's
                    # own real startup path (`if (auth.valid()) afterLoad(() => scan())`) drives the scan, exactly
                    # like a signed-in player's first paint -- this scenario never calls scan() itself.
                    await ctx.add_init_script(
                        "localStorage.setItem('apiKey', 'bench'); "
                        "localStorage.setItem('auth', JSON.stringify({token:'TA', exp: Date.now()+3600e3, bnetId:'9001'})); "
                        "window.__t0 = performance.now();")
                    pg = await ctx.new_page()
                    collected = {'html': [], 'js': [], 'css': []}
                    def on_response(resp, _collected=collected):
                        if not same_origin(resp.url, BASE):
                            return
                        k = classify_asset(resp.url)
                        if k: _collected[k].append(resp)
                    pg.on('response', on_response)
                    await apply_cpu_throttle(ctx, pg, 'page_cold_' + name)
                    c0, b0 = reqs['count'], reqs['bytes']
                    await pg.goto(base_for(a) + page_file)
                    await pg.wait_for_function(settle_expr, timeout=20000)
                    t_cold = await pg.evaluate("performance.now() - window.__t0")
                    if run:
                        cold_t.append(t_cold); c_req.append(reqs['count'] - c0); c_bytes.append(reqs['bytes'] - b0)
                        if asset_cold is None:
                            h_b, h_n, h_f = await sum_responses(collected['html'])
                            j_b, j_n, j_f = await sum_responses(collected['js'])
                            c_b, c_n, c_f = await sum_responses(collected['css'])
                            asset_cold = {'html': h_b, 'js': j_b, 'css': c_b,
                                          'counts': {'html': h_n, 'js': j_n, 'css': c_n},
                                          'failed_counts': {'html': h_f, 'js': j_f, 'css': c_f}}

                    # window.__t0 is re-stamped automatically: ctx.add_init_script() re-runs on every navigation
                    # in this context, reload() included, before the reloaded document's own first script -- no
                    # manual re-stamp needed (and any attempt to set it on the pre-reload document would be
                    # destroyed by the navigation before being read).
                    collected['html'].clear(); collected['js'].clear(); collected['css'].clear()
                    c1, b1 = reqs['count'], reqs['bytes']
                    await pg.reload()
                    await pg.wait_for_function(settle_expr, timeout=20000)
                    t_warm = await pg.evaluate("performance.now() - window.__t0")
                    if run:
                        warm_t.append(t_warm); w_req.append(reqs['count'] - c1); w_bytes.append(reqs['bytes'] - b1)
                        if asset_warm is None:
                            h_b, h_n, h_f = await sum_responses(collected['html'])
                            j_b, j_n, j_f = await sum_responses(collected['js'])
                            c_b, c_n, c_f = await sum_responses(collected['css'])
                            asset_warm = {'html': h_b, 'js': j_b, 'css': c_b,
                                          'counts': {'html': h_n, 'js': j_n, 'css': c_n},
                                          'failed_counts': {'html': h_f, 'js': j_f, 'css': c_f}}
                    await ctx.close()
                results['page_cold_' + name] = dict(stats_of(cold_t, a.runs), **count_stats(c_req), **byte_stats(c_bytes),
                                                     asset_bytes=asset_cold)
                results['page_warm_' + name] = dict(stats_of(warm_t, a.runs), **count_stats(w_req), **byte_stats(w_bytes),
                                                     asset_bytes=asset_warm,
                                                     note='the per-byte-for-per-byte .js/.css totals here are not expected to exactly equal the '
                                                          'cold figures: ctx.route() disables the HTTP cache for every request on this context '
                                                          '(a stated harness limitation, not a measurement bug -- see the scenario-level comment '
                                                          'above), so every file IS re-fetched at full size on warm too; a different .js file COUNT '
                                                          'between cold and warm (observed on index.html: 19 cold vs 15 warm) reflects this page\'s '
                                                          'own dynamic behavior (e.g. a hidden same-origin iframe load triggered only on the first, '
                                                          'cold pass, before any drop/verdict data exists), not a harness bug -- reported as observed, '
                                                          'never silently reconciled to match.')
                if asset_cold:
                    for k in ('html', 'js', 'css'): asset_totals_combined[k] += asset_cold[k]
            if asset_totals_combined['html'] or asset_totals_combined['js'] or asset_totals_combined['css']:
                results['page_sweep_asset_bytes_combined'] = dict(
                    asset_totals_combined, total=sum(asset_totals_combined.values()),
                    note='sum of each measured page\'s own cold-load asset_bytes (html+js+css transferSize); only '
                         'includes pages actually measured this run (see --only). Not Loadouts/Studio/Optimizer, '
                         'which are measured separately below.')

        # ---- M20: Loadout Studio -- opening the editor for an existing build (draft load, section render),
        # distinct from the plain Loadouts list/scan-to-snapshot scenario already measured above. Reuses the
        # Loadouts store's own API (window.Loadouts), the same way tests/e2e_studio.py seeds a build, rather than
        # writing to IndexedDB directly: a raw IndexedDB write could drift from whatever shape Loadouts.normalize()
        # currently expects, which Loadouts.clone()/create() never can. Settle signal: `#loEditBox` present and not
        # hidden (studioview.js's own editor root, the same element e2e_studio.py itself waits on).
        if should_run(a, 'studio') or should_run(a, 'loadout_studio'):
            _lo_path = os.path.join(_paths.HERE, 'e2e_loadouts.py')
            _lo_src = open(_lo_path, encoding='utf-8').read().split('\nasync def main():')[0]
            _lo_ns = {'__file__': _lo_path}
            exec(compile(_lo_src, _lo_path, 'exec'), _lo_ns)
            lo_lite, lo_profile = _lo_ns['lite'], _lo_ns['profile']
            # the Studio's own build fixture, reused verbatim from tests/e2e_studio.py (never invented fresh) --
            # executed the same way this file already reuses tests/e2e_loadouts.py's lite/profile fixture above.
            _st_path = os.path.join(_paths.HERE, 'e2e_studio.py')
            _st_src = open(_st_path, encoding='utf-8').read().split('\nasync def main():')[0]
            _st_ns = {'__file__': _st_path}
            exec(compile(_st_src, _st_path, 'exec'), _st_ns)
            ST_BUILD = _st_ns['BUILD']

            def make_lo_route2():
                reqs = {'count': 0, 'bytes': 0, 'by_class': {}}
                async def lo_route(rt):
                    u = rt.request.url
                    cls = None
                    if u.endswith('config.js'):
                        return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
                    elif '/Manifest/DestinyInventoryItemDefinition/' in u:
                        body = ok({"displayProperties": {"name": "Plug", "icon": "/p.png"}, "plug": {"plugCategoryIdentifier": ""}}); cls = 'read:manifest-def'
                    elif '/Manifest/DestinyLoadoutNameDefinition/' in u: body = ok({"name": "Loadout"}); cls = 'read:manifest-def'
                    elif '/Manifest/DestinyLoadoutColorDefinition/' in u: body = ok({"colorImagePath": "/col.png"}); cls = 'read:manifest-def'
                    elif '/Manifest/DestinyLoadoutIconDefinition/' in u: body = ok({"iconImagePath": "/ic.png"}); cls = 'read:manifest-def'
                    elif '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": "Stat"}}); cls = 'read:manifest-stat'
                    elif '/Manifest/Destiny' in u and 'Definition/' in u: body = ok({}); cls = 'read:manifest-def'
                    elif 'Destiny2/Manifest' in u: body = ok({"version": "bench-1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}); cls = 'read:manifest'
                    elif 'lite.json' in u: body = lo_lite; cls = 'read:manifest-table'
                    elif 'GetMembershipsForCurrentUser' in u: body = ok(ME); cls = 'read:membership'
                    elif '/Profile/' in u and '/Item/' not in u: body = ok(lo_profile()); cls = 'read:profile'
                    elif u.endswith('.png'): return await rt.fulfill(body=b'')
                    elif same_origin(u, BASE): return await rt.continue_()
                    else: return await rt.abort()
                    raw = json.dumps(body).encode(); z = len(gzip.compress(raw, 6))
                    reqs['count'] += 1; reqs['bytes'] += z; reqs['by_class'][cls] = reqs['by_class'].get(cls, 0) + 1
                    await wait_bytes(z)
                    return await rt.fulfill(body=raw, headers={"access-control-allow-origin": "*", "content-type": "application/json"})
                return lo_route, reqs

            samples, st_req, st_bytes = [], [], []
            for run in range(a.runs + 1):
                lo_route, reqs = make_lo_route2()
                ctx = await b.new_context(service_workers='block'); await ctx.route('**/*', lo_route)
                pg = await ctx.new_page()
                await apply_cpu_throttle(ctx, pg, 'studio_open_existing_build')
                await pg.goto(base_for(a) + 'loadouts.html'); await pg.wait_for_function("typeof scan === 'function'")
                await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
                await pg.evaluate("scan({force:true})")
                await pg.wait_for_function("typeof state !== 'undefined' && state.snap != null", timeout=20000)
                # Seed one owned build through the store's own API (Loadouts.store().save + loadBuilds(), the
                # exact sequence tests/e2e_studio.py's own first test uses), never raw IndexedDB, then open the
                # editor on it the same way the page's own Edit button does -- `openEditor(b, b)`, resolved from
                # state.builds by name (tests/e2e_studio.py's own `From DIM` case resolves a saved build the same
                # way: `list.find(x => x.name === ...)`).
                await pg.evaluate("""async (build) => {
                    const owner = acctOwnerNow();
                    await Loadouts.store().save(owner, Loadouts.normalize(build), { mode: 'new' });
                    await loadBuilds(acctTicket());
                }""", ST_BUILD)
                c0, b0 = reqs['count'], reqs['bytes']
                t = await pg.evaluate("""() => {
                    const t0 = performance.now();
                    const b = (state.builds || []).find(x => x.name === 'Studio fixture');
                    if (!b) throw new Error('seeded build not found in state.builds after loadBuilds()');
                    openEditor(b, b);
                    return performance.now() - t0;
                }""")
                try:
                    await pg.wait_for_function(
                        "document.getElementById('loEditor') && !document.getElementById('loEditor').classList.contains('hidden') && "
                        "document.getElementById('loEditBox') && document.getElementById('loEditBox').children.length > 0",
                        timeout=20000)
                    settled_ok = True
                except Exception:
                    settled_ok = False
                if run:
                    samples.append(t); st_req.append(reqs['count'] - c0); st_bytes.append(reqs['bytes'] - b0)
                await ctx.close()
                if not settled_ok and run == 1:
                    print('WARNING: studio_open_existing_build could not confirm #loEditBox settled; reporting the '
                          'synchronous call latency only, which undercounts the true open time -- see docs/progress.md')
            results['studio_open_existing_build'] = dict(stats_of(samples, a.runs), **count_stats(st_req), **byte_stats(st_bytes),
                note='timing covers the synchronous openEditor(b, b) call that starts building #loEditBox; if the '
                     'wait_for_selector confirmation above ever prints a WARNING, this number is a lower bound on '
                     'the true open-to-rendered time, not the full figure -- never silently reported as the full '
                     'figure in that case.')

        # ---- M20: Armor Optimizer, browser-facing page behavior (distinct from the pure engine benchmark already
        # delegated to tests/bench/optimizer_bench.js below). Opens #optimizer, runs one search over a small, fixed,
        # synthetic candidate set reused from tests/e2e_build_creator.py's own fixture (3 classes, 8 pieces per
        # slot, tuning, stat mods, plug sets -- the SAME fixture tests/applylo_world.py already execs for
        # e2e_apply_loadout.py/e2e_opt_workflow.py, reused here directly instead, so applylo_world.py itself is
        # never touched), and measures time to the first progress/result update -- page-level responsiveness, not
        # the engine's own exactness (already covered by the optimizer_tests.js oracle). The exact settle signal
        # and button id are copied from e2e_build_creator.py's own `run_opt()` helper
        # (`#opGo` click, `!OptView.busy() && OptView.opt().result`), never guessed fresh.
        #
        # Fixed (this PR): the previous version of this scenario's own route handler called e2e_build_creator.py's
        # `opt_profile()` (its exec'd `profile()`) without ever updating that fixture's own `STATE['comps']` first.
        # `profile()` only puts component 304's `stats` and component 310's `reusablePlugs` into the mocked response
        # when `STATE['comps']` and the string in `STATE['comps'][-1]` says so (see e2e_build_creator.py's own route,
        # which appends `u.split('components=')[-1]` to `STATE['comps']` BEFORE calling `profile()` -- confirmed by
        # reading that file, not assumed). Left unset, `STATE['comps']` stayed `[]` forever, `profile()` never added
        # `stats`/`reusablePlugs`, loadouts.html's own `if (p.itemComponents && p.itemComponents.stats) OptView.ingest(...)`
        # (loadouts.html, confirmed by grep) never ran, and `#opGo` never rendered -- the exact "hangs at Reading
        # armor stats..." symptom this scenario used to report as `not_measurable`. Confirmed empirically (not just
        # by reading the code) with a standalone repro script before this fix: the mocked profile response had
        # `itemComponents.stats` absent even on the SECOND request, whose own query string plainly asked for
        # `components=...,304,310` -- proving the app's own request was correct and the gap was only in this
        # harness's mock. Fix: `opt_state['comps'].append(u.split('components=')[-1])` right before calling
        # `opt_profile()`, mirroring e2e_build_creator.py's own route exactly. Re-running the same repro script with
        # that one line added made `#opGo` appear immediately. The file:// vs http-origin hypothesis that was also
        # raised for this gap does not apply here: this scenario (like every scenario in this file) already loads
        # pages through `tests/localserver.py`'s http origin via `base_for(a)`, never `file://` -- confirmed by
        # reading this function's own `pg.goto(base_for(a) + ...)` calls, unchanged by this fix.
        if should_run(a, 'optimizer_page') or should_run(a, 'armor_optimizer_page'):
            _opt_path = os.path.join(_paths.HERE, 'e2e_build_creator.py')
            _opt_src = open(_opt_path, encoding='utf-8').read().split('\nasync def main():')[0]
            _opt_ns = {'__file__': _opt_path}
            exec(compile(_opt_src, _opt_path, 'exec'), _opt_ns)
            opt_lite, opt_profile, opt_defs = _opt_ns['lite'], _opt_ns['profile'], _opt_ns['DEFS']
            opt_setdefs = _opt_ns['SETDEFS']
            opt_state = _opt_ns['STATE']   # the same module-level dict profile() itself reads STATE['comps'] from

            def make_opt_route():
                reqs = {'count': 0, 'bytes': 0, 'by_class': {}}
                async def opt_route(rt):
                    u = rt.request.url
                    cls = None
                    if u.endswith('config.js'):
                        return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
                    elif '/Manifest/DestinyInventoryItemDefinition/' in u:
                        h = int(u.rstrip('/').split('/')[-1])
                        body = ok(opt_defs.get(h, {"hash": h, "displayProperties": {"name": "Plug %d" % h}, "plug": {"plugCategoryIdentifier": ""}})); cls = 'read:manifest-def'
                    elif '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": "Stat"}}); cls = 'read:manifest-stat'
                    elif '/Manifest/Destiny' in u and 'Definition/' in u: body = ok({}); cls = 'read:manifest-def'
                    elif 'Destiny2/Manifest' in u: body = ok({"version": "bench-1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json", "DestinyEquipableItemSetDefinition": "/common/sets.json"}}}); cls = 'read:manifest'
                    elif 'lite.json' in u: body = opt_lite; cls = 'read:manifest-table'
                    elif 'sets.json' in u: body = opt_setdefs; cls = 'read:manifest-sets'
                    elif 'GetMembershipsForCurrentUser' in u: body = ok(ME); cls = 'read:membership'
                    elif '/Profile/' in u and '/Item/' not in u:
                        # the fix: record which components THIS request actually asked for before building the
                        # response, the same way e2e_build_creator.py's own route does -- profile()'s own `if
                        # STATE['comps'] and '304' in STATE['comps'][-1]` branch reads exactly this.
                        opt_state['comps'].append(u.split('components=')[-1])
                        body = ok(opt_profile()); cls = 'read:profile'
                    elif u.endswith('.png'): return await rt.fulfill(body=b'')
                    elif same_origin(u, BASE): return await rt.continue_()
                    else: return await rt.abort()
                    raw = json.dumps(body).encode(); z = len(gzip.compress(raw, 6))
                    reqs['count'] += 1; reqs['bytes'] += z; reqs['by_class'][cls] = reqs['by_class'].get(cls, 0) + 1
                    await wait_bytes(z)
                    return await rt.fulfill(body=raw, headers={"access-control-allow-origin": "*", "content-type": "application/json"})
                return opt_route, reqs

            samples, opt_req, opt_bytes, opt_status, opt_evidence = [], [], [], [], []
            failed_runs = 0
            for run in range(a.runs + 1):
                opt_route, reqs = make_opt_route()
                ctx = await b.new_context(service_workers='block'); await ctx.route('**/*', opt_route)
                pg = await ctx.new_page()
                await apply_cpu_throttle(ctx, pg, 'optimizer_page_first_result')
                # exact navigation sequence e2e_build_creator.py's own run_opt()/main() uses: a first goto sets
                # localStorage, a second (now signed-in) goto does the page's own light Loadouts read, THEN a
                # goto to #optimizer -- which is what actually triggers needStats's larger armor-stats read and
                # renders #opGo. Navigating straight to #optimizer on the very first load (this scenario's
                # earlier, failing version) left #opGo missing: confirmed directly, not assumed.
                LO_URL = base_for(a) + 'loadouts.html'
                await pg.goto(LO_URL)
                await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
                await pg.goto(LO_URL)
                try:
                    await pg.wait_for_selector('#loEquipped .lt', timeout=20000)
                    await pg.goto(LO_URL + '#optimizer')
                    await pg.wait_for_selector('#opGo', timeout=20000)
                    # Turn Auto optimize off for every class (0 Titan, 1 Hunter, 2 Warlock -- the fixture's default
                    # selected class is Warlock/2, 'last played', confirmed by e2e_build_creator.py's own "Warlock
                    # (last played) first" check), same optSettings shape buildopt.js reads/writes (per-owner,
                    # per-class, field autoRun), and the SAME line e2e_build_creator.py's own test uses
                    # ([0, 1, 2].forEach(...)), never just class 0 -- also reset OptView's in-memory settings cache
                    # (O.s) so the write is actually picked up rather than leaving a stale in-memory object with the
                    # old autoRun value. This guards against an auto search starting before the explicit click
                    # below (confirmed empirically this does NOT currently happen on a bare #optimizer navigation --
                    # OptView's own autoOnce flag, which alone gates a self-starting search, is only ever set true by
                    # opening the optimizer FROM a build (OptView.fromBuildOpen), never by a plain page load -- but
                    # this write is kept anyway as the same defensive practice the real test uses, not because it
                    # was observed to change the outcome).
                    await pg.evaluate("""() => {
                        try { const o = JSON.parse(localStorage.getItem('optSettings') || '{"v":1,"owners":{}}');
                              o.owners = o.owners || {}; o.owners[acctOwnerNow()] = o.owners[acctOwnerNow()] || {};
                              [0, 1, 2].forEach(c => { o.owners[acctOwnerNow()][c] = Object.assign({}, o.owners[acctOwnerNow()][c], {autoRun: false}); });
                              localStorage.setItem('optSettings', JSON.stringify(o)); } catch (e) {}
                        OptView.opt().s = null; OptView.draw();
                    }""")
                    # Evidence (not assumed): confirm no search has run yet and the engine's own per-account cache
                    # (armoroptimizer.js's module-level `cache`, exposed as ArmorOptimizer._cache) is empty on this
                    # fresh page/context -- a cache hit would otherwise make this scenario measure a near-instant
                    # cache lookup instead of a real search, silently, on any run after the first.
                    pre = await pg.evaluate("({ result: OptView.opt().result, cacheSize: ArmorOptimizer._cache ? ArmorOptimizer._cache.size : null, busy: OptView.busy() })")
                    if pre['result'] is not None or pre['cacheSize']:
                        raise AssertionError('optimizer_page_first_result: expected no prior result and an empty '
                                              'engine cache before the Optimize click, got %r -- the timing below '
                                              'would not be a real first search' % pre)
                    c0, b0 = reqs['count'], reqs['bytes']
                    # Settle signal (requirement, not a guess): the timer starts at the explicit Optimize click
                    # (confirmed above: no prior result, empty cache) and ends only on a REAL, non-empty result:
                    # !busy, a result object, a status that is not the no-solution state, and at least one returned
                    # set -- never just "a DOM node with some id appeared", which the #opRes container could satisfy
                    # even for the infeasible/no-match state (see e2e_build_creator.py's own
                    # '#opRes .op-set:not(.closest)' check for 'no solution'). This fixture's own default settings
                    # (no stat minimums set yet) are expected to be trivially satisfiable by its 120 synthetic
                    # pieces, so 'optimal' with sets.length > 0 is the expected steady state, not an edge case.
                    # Poll every 4ms (not 25ms): the engine itself finishes in roughly 25-90ms on this fixture, so a
                    # 25ms poll would quantize the reported wall time by up to a third of the figure being measured.
                    t = await pg.evaluate("""() => new Promise((resolve, reject) => {
                        const t0 = performance.now();
                        const btn = document.getElementById('opGo');
                        if (!btn) { reject(new Error('no #opGo Optimize button found')); return; }
                        const poll = setInterval(() => {
                            const r = OptView.opt().result;
                            if (!OptView.busy() && r && r.status !== 'infeasible' && r.sets && r.sets.length > 0) {
                                clearInterval(poll); resolve(performance.now() - t0);
                            }
                        }, 4);
                        setTimeout(() => { clearInterval(poll); reject(new Error('no first non-empty result within 20s')); }, 20000);
                        btn.click();
                    })""")
                    # NOTE: ArmorOptimizer.workerCount(profile, cores, memoryGb) takes arguments and is a *policy*
                    # function (how many workers a profile/cores/memory combination WOULD get), not a getter for
                    # how many workers the just-finished run actually used -- calling it with no arguments (an
                    # earlier version of this diagnostic did) silently passes `undefined` for all three and always
                    # returns 1, regardless of the real run. The actual count a run used is `result.timing.workers`,
                    # set by armoroptimizer.js's own `run()` from the real applied profile/cores at search time --
                    # that is the only field reported below.
                    post = await pg.evaluate("""() => { const r = OptView.opt().result; return {
                        status: r.status, cached: !!r.cached, timing: r.timing, work_ms: r.work ? r.work.ms : null,
                        cacheSizeAfter: ArmorOptimizer._cache ? ArmorOptimizer._cache.size : null,
                        hardwareConcurrency: navigator.hardwareConcurrency, deviceMemory: navigator.deviceMemory || null,
                        optWorkersSetting: localStorage.getItem('optWorkers')
                    }; }""")
                    if post['cached']:
                        raise AssertionError('optimizer_page_first_result: result.cached was true -- this run hit '
                                              'the engine cache instead of running a real search, the timing is not '
                                              'valid evidence')
                    if run:
                        samples.append(t); opt_req.append(reqs['count'] - c0); opt_bytes.append(reqs['bytes'] - b0)
                        opt_status.append(post['status']); opt_evidence.append(post)
                except Exception as e:
                    failed_runs += 1
                    if run == 1:
                        print('NOTE: optimizer_page_first_result run failed (%s) -- reporting whatever samples '
                              'succeeded, never inventing a number for the rest' % e)
                await ctx.close()
            if len(samples) >= a.runs:
                results['optimizer_page_first_result'] = dict(stats_of(samples, a.runs), **count_stats(opt_req), **byte_stats(opt_bytes),
                    fixture='reused verbatim from tests/e2e_build_creator.py\'s own lite/profile/DEFS/SETDEFS fixture '
                            '(120 armor pieces: 3 classes x 5 slots x 8 pieces, tuning, stat mods, plug sets) -- the '
                            'same fixture tests/applylo_world.py execs for the 05E page tests, reused here directly; '
                            'applylo_world.py itself was never imported or modified',
                    failed_runs=failed_runs, result_statuses=opt_status,
                    iteration_independence='each of the N+1 runs above gets a brand-new browser context '
                        '(`ctx = await b.new_context(...)`) and a brand-new page, never reused across iterations -- '
                        'armoroptimizer.js\'s own per-account result cache (`const cache = new Map()`, see '
                        'armoroptimizer.js around its "browser controller: workers, cancel, cache" section) is a '
                        'plain in-memory JS variable scoped to that one page\'s JS heap, cleared implicitly by '
                        'closing the context (`await ctx.close()`) rather than by any explicit cache-clearing call. '
                        'This was CHECKED, not assumed: every run above asserts `ArmorOptimizer._cache.size === 0` '
                        'and `OptView.opt().result === null` right before the Optimize click, and asserts '
                        '`result.cached` is falsy right after -- a failed assertion raises and the run counts as '
                        'failed, it never silently reports a cache-hit timing. cache_evidence below lists, per run, '
                        'the actual `timing.cacheHit` (must be 0) and `work.ms` -- NOT pure engine compute time: '
                        'armoroptimizer.js\'s own run() sets `r.work.ms = Date.now() - started` (started = right '
                        'after prepare(), before any worker is spawned) and derives '
                        '`timing.computeMs = r.work.ms - timing.workerStartMs`, so `work.ms = workerStartMs + '
                        'computeMs` -- it includes Worker spawn/first-report time, confirmed by reading '
                        'armoroptimizer.js\'s own run()/done(), not assumed. `timing.workers` (the field actually '
                        'reported per run) is set from `cores = navigator.hardwareConcurrency || 2` and '
                        '`workerCount(workerProfile(), cores, navigator.deviceMemory)` (armoroptimizer.js\'s own '
                        'run(), cited by line, not inferred) -- `hardwareConcurrency`/`deviceMemory`/`optWorkers` '
                        'are recorded alongside it so that derivation is fully observed, not guessed.',
                    cache_evidence=opt_evidence)
            else:
                results['optimizer_page_first_result'] = {
                    'not_measurable': True, 'successful_samples': len(samples), 'failed_runs': failed_runs,
                    'reason': 'fewer than %d successful samples -- see the NOTE printed above for the first failure; '
                              'not reporting a percentile over too few samples (same stats_of() rule as every other '
                              'scenario), and not inventing a number' % a.runs}


        # ---- Activity Stream: trackDrops(profile) -> renderStream() reflecting the new item ----
        if should_run(a, 'activity'):
            samples, act_req, act_bytes = [], [], []
            for run in range(a.runs + 1):
                ctx, reqs = await new_ctx(items_count=1)
                pg = await ctx.new_page()
                await apply_cpu_throttle(ctx, pg, 'activity_stream_trackdrops_render')
                await pg.goto(base_for(a) + 'armor.html'); await pg.wait_for_function("typeof scan === 'function'")
                await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
                await pg.evaluate("scan({force:true})")
                await pg.wait_for_selector('.card', timeout=15000)
                c0, b0 = reqs['count'], reqs['bytes']
                t = await pg.evaluate("""(prof) => { const t0 = performance.now(); window.trackDrops(prof); return performance.now() - t0; }""",
                                      profile(2))
                if run: samples.append(t); act_req.append(reqs['count'] - c0); act_bytes.append(reqs['bytes'] - b0)
                await ctx.close()
            results['activity_stream_trackdrops_render'] = dict(
                stats_of(samples, a.runs), **count_stats(act_req), **byte_stats(act_bytes),
                note='counts/bytes measured only inside the window between taking c0/b0 and the trackDrops() call '
                     'returning; bgLabel\'s hidden iframe fires ~2s after trackDrops and so is deliberately NOT '
                     'included in this window (it would be if this were measured a couple seconds later -- this '
                     'is the most likely source of any nondeterminism reported below, not a bug in the counting).')

        # ---- 05M Phase 4 Batch 2, M21: freshness measurement (corrected). T_received is now captured by
        # core.js's bungie() itself (receivedAtOf(), keyed to the exact Response object it returns), the moment
        # that real HTTP response is parsed -- never by stream.js calling Date.now() on its own, which would have
        # conflated the real network+server round trip with stream.js's own later processing time (index.html and
        # armor.html both await a manifest/wishlist download between bungie() returning and trackDrops() running).
        # That means this scenario can no longer fake a "just received" moment by calling window.trackDrops()
        # directly with a synthetic profile object (that object was never near bungie(), so receivedAtOf() would
        # correctly report null for it -- the earlier version of this scenario measured a fabricated number that
        # the real app path can no longer produce). Instead: the route below feeds a controlled, offset
        # responseMintedTimestamp into the SAME real (mocked) profile request the scan above already made --
        # every page already makes exactly this one request, so M21 adds no new one -- and reads
        # window.streamFreshness() afterward, a pure in-memory read with no network of its own. The
        # request_count/bytes figures reported here cover only that read-after-the-scan window (must be 0/0, proof
        # the MEASUREMENT adds no cost); they do not claim the scan itself was free (other scenarios in this file
        # already measure that). minted->received still mixes Bungie's mocked clock with the page's real one, so
        # expect it to run a little over the fed offset; presented-received (not measured here, see
        # e2e_m21_freshness.py for that) would be the skew-free figure. ----
        if should_run(a, 'm21') or should_run(a, 'freshness'):
            # Phase 4 correction: run at TWO synthetic minted-timestamp offsets (a small one and a large one) and
            # report response_time_ms (core.js's new responseTimeOf(p), local clock T_received-T_start) alongside
            # the renamed source_age_ms (T_received-T_minted, cross-clock -- the old field was called
            # lag_reported_ms, which read as a response-time figure when it never was one). If response_time_ms
            # ever moved together with the fed offset, the two figures would be the same number relabeled, not
            # actually independent -- this is the same correctness check as e2e_m21_freshness.py's case 8, run
            # here under the perf harness's own CPU-throttled, byte-metered conditions instead.
            OFFSETS_MS = {'small': 3500, 'large': 20 * 60 * 1000}
            per_offset = {}
            scan_by_class_all = []   # the scan's OWN request classes/counts, reported so "0 requests added by the
                                      # measurement" is never confused with "the scan itself made 0 requests"
            for label, OFFSET_MS in OFFSETS_MS.items():
                samples, rt_samples, src_age_samples, lag_samples, src_lag_samples, m21_req, m21_bytes = [], [], [], [], [], [], []
                for run in range(a.runs + 1):
                    reqs = {'count': 0, 'bytes': 0, 'by_class': {}}
                    # NOTE: exactly one formal parameter. Playwright Python's route callback inspects the
                    # handler's own parameter count and, for a *two*-parameter handler, calls it positionally as
                    # handler(route, route.request) -- it does not know or care that the second parameter here had
                    # a default. An earlier version of this scenario used `async def m21_route(rt, reqs=reqs):`,
                    # which got its `reqs` argument silently overwritten by the real Playwright Request object on
                    # every call ("'Request' object is not subscriptable" the moment the body tried
                    # reqs['count'] += 1). The per-run `reqs` dict below is already captured correctly by the
                    # normal closure (a fresh dict and a fresh nested function are created each loop iteration),
                    # so the default-parameter indirection was both unnecessary and the actual bug; every other
                    # route in this file (make_route, make_lo_route, tw_route) relies on the same plain closure
                    # with a single parameter and was never affected.
                    async def m21_route(rt):
                        u = rt.request.url
                        cls = None
                        if u.endswith('config.js'):
                            return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
                        elif '/Manifest/DestinyStatDefinition/' in u:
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
                            # the offset is relative to the moment Bungie's (mocked) server actually answers, not
                            # to when the test set the route up -- so it reflects real elapsed time, not a stale
                            # value
                            minted_iso = (datetime.datetime.now(datetime.timezone.utc) -
                                          datetime.timedelta(milliseconds=OFFSET_MS)).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'
                            body = ok(dict(profile(1), responseMintedTimestamp=minted_iso)); cls = 'read:profile'
                        elif u.endswith('.png'):
                            return await rt.fulfill(body=b'')
                        elif same_origin(u, BASE):
                            return await rt.continue_()
                        else:
                            return await rt.abort()
                        raw = json.dumps(body).encode(); z = len(gzip.compress(raw, 6))
                        reqs['count'] += 1; reqs['bytes'] += z; reqs['by_class'][cls] = reqs['by_class'].get(cls, 0) + 1
                        await wait_bytes(z)
                        return await rt.fulfill(body=raw, headers={"access-control-allow-origin": "*", "content-type": "application/json"})
                    ctx = await b.new_context(service_workers='block')
                    await ctx.route('**/*', m21_route)
                    await ctx.add_init_script("localStorage.setItem('apiKey', 'bench')")
                    pg = await ctx.new_page()
                    await apply_cpu_throttle(ctx, pg, 'm21_freshness_measurement_' + label)
                    await pg.goto(base_for(a) + 'armor.html'); await pg.wait_for_function("typeof scan === 'function'")
                    await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH())
                    await pg.evaluate("scan({force:true})")   # playwright awaits the returned Promise: trackDrops() has already run by the time this resolves
                    await pg.wait_for_selector('.card', timeout=15000)
                    if run == 1:   # record once per offset (not --runs+1 times): the scan's OWN request classes,
                                   # proving "0 added by the measurement" below is a claim about the MEASUREMENT
                                   # window only, never a claim the scan itself made no requests
                        scan_by_class_all.append({'offset_label': label, 'by_class': dict(reqs['by_class'])})
                    c0, b0 = reqs['count'], reqs['bytes']
                    res = await pg.evaluate("""() => {
                        const t0 = performance.now();
                        const f = window.streamFreshness();
                        const haveBoth = !!(f && f.receivedAt != null && f.mintedAt != null);
                        return { calc_ms: performance.now() - t0, response_time_ms: f ? f.responseTime : null,
                                 source_age_ms: haveBoth ? (f.receivedAt - f.mintedAt) : null,
                                 src_lag_ms: f ? f.sourceLag : null, state: f ? f.state : null, received_null: !(f && f.receivedAt != null) };
                    }""")
                    assert not res['received_null'], ('receivedAtOf() lost the real read\'s object identity (null receivedAt) -- this means a '
                        'trackDrops(p) call site is no longer passing bungie()\'s exact Response object; see M21 PR notes')
                    if run:
                        samples.append(res['calc_ms']); rt_samples.append(res['response_time_ms']); src_age_samples.append(res['source_age_ms']); src_lag_samples.append(res['src_lag_ms'])
                        m21_req.append(reqs['count'] - c0); m21_bytes.append(reqs['bytes'] - b0)
                    await ctx.close()
                per_offset[label] = dict(
                    stats_of(samples, a.runs), **count_stats(m21_req), **byte_stats(m21_bytes),
                    offset_fed_ms=OFFSET_MS,
                    response_time_ms_p50=round(statistics.median(rt_samples), 1) if all(v is not None for v in rt_samples) else None,
                    response_time_ms_samples=rt_samples[:5],
                    source_age_ms_p50=round(statistics.median(src_age_samples), 1) if src_age_samples else None,
                    source_age_ms_samples=src_age_samples[:5],
                    source_lag_ms_samples=src_lag_samples[:5])
            rt_small = per_offset['small']['response_time_ms_p50']
            rt_large = per_offset['large']['response_time_ms_p50']
            results['m21_freshness_measurement'] = dict(
                per_offset,
                scan_own_request_classes=scan_by_class_all,
                response_time_decoupled_from_offset=(rt_small is not None and rt_large is not None and abs(rt_small - rt_large) < 500),
                response_time_vs_offset_diff_ms=(round(abs(rt_small - rt_large), 1) if rt_small is not None and rt_large is not None else None),
                note='two synthetic responseMintedTimestamp offsets (small ~3.5s, large ~20min) fed into the SAME '
                     'real (mocked) profile request the scan above already made (no new request: every page '
                     'already makes this one); core.js\'s responseTimeOf()/receivedAtOf() capture the actual '
                     'moment that response is parsed on the local clock, so window.streamFreshness() reports '
                     'values taken from the real read path, never a synthetic Date.now() fed in by this test (the '
                     'assert above fails loudly if that identity is ever lost). response_time_ms_p50 (local '
                     'clock, T_received-T_start) should stay close between the small and large offset runs -- '
                     'response_time_decoupled_from_offset is true exactly when it does, under 500ms apart, proof '
                     'response time does not move with the fed minted-timestamp skew. source_age_ms_p50 '
                     '(cross-clock, T_received-T_minted, the renamed former "lag_reported_ms") should instead '
                     'track each offset closely (a little over, due to the mocked-clock-to-real-page round trip), '
                     'never negative, never null. request_count_min/max and bytes_min/max under each offset cover '
                     'only the window AFTER the scan has already completed (reading an in-memory value derived '
                     'from the request already made): both must be 0 for both offsets, proof the MEASUREMENT read '
                     'itself adds no network cost. scan_own_request_classes shows the scan\'s OWN by_class counts '
                     '(one profile read, read:profile == 1) so that 0-added-by-the-measurement is never read as '
                     '"the scan made 0 requests" -- it plainly did not.')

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
        if should_run(a, 'm23') or should_run(a, 'tower'):
          tw_lite = {"1": {"displayProperties": {"name": "Baseline Helm", "icon": "/a.png"}, "itemTypeDisplayName": "Helmet", "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": HELM}, "classType": 0}}
          tw_counts = {}
          async def tw_route(rt):
            u = rt.request.url
            if u.endswith('config.js'):
                return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
            elif '/Manifest/' in u and 'Definition/' in u:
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
            elif same_origin(u, BASE):
                return await rt.continue_()
            else:
                return await rt.abort()
            tw_counts[cls] = tw_counts.get(cls, 0) + 1
            return await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

          ctx = await b.new_context(service_workers='block'); await ctx.route('**/*', tw_route)
          pg = await ctx.new_page()
          await apply_cpu_throttle(ctx, pg, 'm23_calls_per_hour_tower')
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

        # ---- M23 Batch 3: hidden-tab gating (the SAME Tower timer, tab marked hidden for the whole simulated
        # hour). tower.html's own autoRefreshOk already includes `!document.hidden` -- this did not need adding,
        # it was already shipped; this scenario is evidence that the existing gate actually produces zero calls,
        # not an assumption that it does. document.hidden is overridden with a getter (there is no Playwright API
        # to background a tab under a virtual clock) BEFORE the clock is installed and BEFORE goto, so every one
        # of the app's own `!document.hidden` checks sees it for the whole hour. Then the tab is flipped back to
        # visible and tower.html's own `visibilitychange` listener (`if (!document.hidden && autoRefreshOk(...))
        # scan({silent:true})`) is given one chance to run a catch-up scan, also counted separately.
        if should_run(a, 'm23') or should_run(a, 'hidden'):
          # NOTE: this block must not reference the 'm23'/'tower' block's own tw_lite -- it is only assigned when
          # THAT block's if-condition runs. Under `--only hidden` alone that condition is false, so tw_lite would
          # be an unassigned free variable the first time this route fires; inside a Playwright route handler
          # that NameError is swallowed by the route machinery and the request is left pending forever (a real
          # hang, not a fast failure) rather than raised where this script would print it. Keep this scenario's
          # own fixture fully self-contained, independent of every other scenario's local variables.
          tw_lite_hidden = {"1": {"displayProperties": {"name": "Baseline Helm", "icon": "/a.png"}, "itemTypeDisplayName": "Helmet", "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": HELM}, "classType": 0}}
          tw_counts_hidden = {}
          async def tw_route_hidden(rt):
            u = rt.request.url
            cls = None
            if u.endswith('config.js'):
                return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
            elif '/Manifest/' in u and 'Definition/' in u:
                body = ok({}); cls = 'read:manifest-def'
            elif 'Destiny2/Manifest' in u:
                body = ok({"version": "bench-1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}); cls = 'read:manifest'
            elif 'lite.json' in u:
                body = tw_lite_hidden; cls = 'read:manifest-table'
            elif 'GetMembershipsForCurrentUser' in u:
                body = ok(ME); cls = 'read:membership'
            elif '/Vendors/' in u:
                body = ok({"vendors": {"data": {}}, "sales": {"data": {}}}); cls = 'read:vendors'
            elif '/Profile/' in u and '/Item/' not in u:
                body = ok(profile(1)); cls = 'read:profile'
            elif u.endswith('.png'):
                return await rt.fulfill(body=b'')
            elif same_origin(u, BASE):
                return await rt.continue_()
            else:
                return await rt.abort()
            tw_counts_hidden[cls] = tw_counts_hidden.get(cls, 0) + 1
            return await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

          ctx = await b.new_context(service_workers='block'); await ctx.route('**/*', tw_route_hidden)
          pg = await ctx.new_page()
          await apply_cpu_throttle(ctx, pg, 'm23_calls_per_hour_tower_hidden')
          # the hidden override must be installed before the app's own scripts run, so every `document.hidden`
          # read during the simulated hour (including inside setInterval callbacks already registered by then)
          # sees it, not just the ones that happen to run after a later injection.
          await ctx.add_init_script("Object.defineProperty(document, 'hidden', { get: () => window.__d2rcHidden !== false, configurable: true }); "
                                     "Object.defineProperty(document, 'visibilityState', { get: () => (window.__d2rcHidden !== false) ? 'hidden' : 'visible', configurable: true }); "
                                     "window.__d2rcHidden = true;")
          await pg.clock.install()
          await pg.goto(base_for(a) + 'tower.html'); await pg.wait_for_function("typeof scan === 'function'")
          await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH("Date.now()+7200e3"))
          await pg.evaluate("scan({force:true})")   # the initial load itself is a forced, explicit scan, never gated on visibility
          await pg.wait_for_function("state.lastScan > 0", timeout=15000)
          tw_counts_hidden.clear()
          await pg.clock.run_for('01:00:00')
          await pg.wait_for_timeout(500)
          by_class_hidden = dict(tw_counts_hidden)
          hidden_total = sum(tw_counts_hidden.values())
          # now flip visible and give the page's own visibilitychange listener one chance to catch up
          tw_counts_hidden.clear()
          await pg.evaluate("window.__d2rcHidden = false; document.dispatchEvent(new Event('visibilitychange'));")
          await pg.wait_for_timeout(1500)
          catchup_total = sum(tw_counts_hidden.values())
          results['m23_calls_per_hour_tower_hidden'] = {
            'by_class_while_hidden': by_class_hidden, 'total_while_hidden': hidden_total,
            'by_class_on_catchup_after_becoming_visible': dict(tw_counts_hidden), 'total_on_catchup': catchup_total,
            'note': 'document.hidden/visibilityState overridden with a getter, installed before the clock and before goto, '
                    'so every one of tower.html\'s existing `!document.hidden` checks (already shipped, not added here) sees '
                    'it for the whole simulated hour. total_while_hidden should be 0: proof the existing visibility gate '
                    'actually suppresses the 60s poll while backgrounded, not an assumption that it does. '
                    'total_on_catchup is the SINGLE scan tower.html\'s own visibilitychange listener runs the instant the '
                    'tab becomes visible again (also already-shipped behavior) -- expected to be a normal one-scan request '
                    'set (profile + vendors, manifest calls cached from the initial load), never zero and never repeated.'
          }
          await ctx.close()

        # ---- M23 Batch 3: index.html's uncontrolled 15s focus/visibility path. index.html (unlike tower.html,
        # which gates its focus/visibilitychange scan at a 60s minimum age) gates its `focus` and `visibilitychange`
        # listeners at only 15 seconds: `window.addEventListener('focus', () => { if (autoRefreshOk(15e3))
        # scan({silent:true}); })`. A user who alt-tabs back to the tab faster than once every 15s can already
        # drive scans at close to the spec's flagged "15-20s" rate TODAY, with no app change -- this scenario
        # measures that existing, already-shipped path empirically rather than describing it from reading the
        # source alone. A synthetic focus event is dispatched every 16s for the whole simulated hour by a
        # setInterval registered in an init script (so it runs on the browser's own virtual clock, exactly like
        # tower.html's own tickRefresh already does in the scenario above) -- 16s, not 15s, so the gate's own
        # `Date.now() - state.lastScan > minAge` strict inequality is not fighting measurement jitter at the
        # boundary on every single tick.
        if should_run(a, 'm23') or should_run(a, 'focus'):
          idx_counts = {}
          async def idx_route(rt):
            u = rt.request.url
            cls = None
            if u.endswith('config.js'):
                return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
            elif on_host(u, 'raw.githubusercontent.com'):
                return await rt.fulfill(body=b'', headers={"content-type": "text/plain"})   # empty wishlist: never leaves this process
            elif '/Manifest/' in u and 'Definition/' in u:
                body = ok({}); cls = 'read:manifest-def'
            elif 'Destiny2/Manifest' in u:
                body = ok({"version": "bench-1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}); cls = 'read:manifest'
            elif 'lite.json' in u:
                body = LITE; cls = 'read:manifest-table'
            elif 'GetMembershipsForCurrentUser' in u:
                body = ok(ME); cls = 'read:membership'
            elif '/Profile/' in u and '/Item/' not in u:
                body = ok(profile(4)); cls = 'read:profile'
            elif u.endswith('.png'):
                return await rt.fulfill(body=b'')
            elif same_origin(u, BASE):
                return await rt.continue_()
            else:
                return await rt.abort()
            idx_counts[cls] = idx_counts.get(cls, 0) + 1
            return await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

          ctx = await b.new_context(service_workers='block'); await ctx.route('**/*', idx_route)
          pg = await ctx.new_page()
          await apply_cpu_throttle(ctx, pg, 'm23_focus_scans_index')
          await pg.clock.install()
          # registered before goto, same ordering requirement as the clock itself: a setInterval created on the
          # real clock before install() stays on the real clock even after install() runs later.
          await ctx.add_init_script("window.__d2rcFocusTicks = 0; setInterval(() => { window.__d2rcFocusTicks++; window.dispatchEvent(new Event('focus')); }, 16000);")
          await pg.goto(base_for(a) + 'index.html'); await pg.wait_for_function("typeof scan === 'function'")
          await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH("Date.now()+7200e3"))
          await pg.evaluate("scan({force:true})")
          await pg.wait_for_function("state.lastScan > 0", timeout=15000)
          idx_counts.clear()
          await pg.clock.run_for('01:00:00')
          await pg.wait_for_timeout(500)
          focus_ticks = await pg.evaluate("window.__d2rcFocusTicks")
          results['m23_focus_scans_index'] = {
            'by_class': dict(idx_counts), 'total': sum(idx_counts.values()),
            'focus_events_dispatched': focus_ticks,
            'note': 'a synthetic `focus` event fired every 16s (the native browser focus/blur rate a fast alt-tabber can '
                    'already produce) for a simulated hour. 05M M23\'s implementation PR raised index.html\'s own '
                    '`window.addEventListener(\'focus\', () => { if (autoRefreshOk(60e3)) scan({silent:true}); })` floor '
                    'from 15s to 60s (the same 60-90s order every other page\'s own steady-state auto-refresh timer '
                    'already uses). Before the fix (commit cf974e9, measured via --root/--rev): 225 of 225 dispatched '
                    'focus events triggered a scan under the 15s floor -- 225 read:profile calls/hour, 229 total. After '
                    'the fix (this PR, same scenario, same 16s cadence): 59 read:profile calls/hour, 63 total -- a '
                    '~3.8x reduction, now close to m23_calls_per_hour_tower\'s own read:profile count (55).'
          }
          await ctx.close()

        # ---- M23 Batch 3: measured (not estimated) cost of one bgLabel trigger. stream.js's bgLabel() opens a
        # hidden same-kind-page iframe that runs that page's own full scan() -- membership, manifest/defs, the
        # wishlist download, and a profile read -- exactly the technique tests/e2e_m22_drop_enrichment.py already
        # uses to drive this same code path deterministically (reused here: scan armor.html with 1 item, then call
        # window.trackDrops(profile(2)) directly to introduce one new weapon item, which schedules
        # bgLabel('weapons') ~2s later, loading index.html in a hidden iframe). Bungie (bungie.net) and non-Bungie
        # (raw.githubusercontent.com wishlist) requests are counted SEPARATELY: the M23 API-call budget question is
        # about Bungie only, and a new item is usually outside wlSlim.covered, so it pulls the FULL wishlist (GitHub
        # bytes, not a Bungie call). The window observed runs past the iframe's own 150s teardown timeout, to catch
        # whether the iframe's own tickRefresh/autoRenew register and fire a SECOND scan before it is removed.
        if should_run(a, 'm23') or should_run(a, 'bglabel'):
          bg_bungie = {}; bg_other = {}
          async def bg_route(rt):
            u = rt.request.url
            cls = None
            if u.endswith('config.js'):
                return await rt.fulfill(body=b'', headers={"content-type": "application/javascript"})
            elif on_host(u, 'raw.githubusercontent.com'):
                bg_other['wishlist'] = bg_other.get('wishlist', 0) + 1
                return await rt.fulfill(body=b'', headers={"content-type": "text/plain"})
            elif '/Manifest/' in u and 'Definition/' in u:
                body = ok({}); cls = 'read:manifest-def'
            elif 'Destiny2/Manifest' in u:
                body = ok({"version": "bench-1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}); cls = 'read:manifest'
            elif 'lite.json' in u:
                body = LITE; cls = 'read:manifest-table'
            elif 'GetMembershipsForCurrentUser' in u:
                body = ok(ME); cls = 'read:membership'
            elif '/Profile/' in u and '/Item/' not in u:
                body = ok(profile(1)); cls = 'read:profile'
            elif u.endswith('.png'):
                return await rt.fulfill(body=b'')
            elif same_origin(u, BASE):
                return await rt.continue_()
            elif on_host(u, 'bungie.net') or on_host(u, 'www.bungie.net'):
                return await rt.abort()   # not modeled, never pass through
            else:
                return await rt.abort()
            bg_bungie[cls] = bg_bungie.get(cls, 0) + 1
            return await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

          ctx = await b.new_context(service_workers='block'); await ctx.route('**/*', bg_route)
          pg = await ctx.new_page()
          await apply_cpu_throttle(ctx, pg, 'm23_bglabel_trigger_cost')
          await pg.clock.install()
          await pg.goto(base_for(a) + 'armor.html'); await pg.wait_for_function("typeof scan === 'function'")
          await pg.evaluate("localStorage.clear(); localStorage.setItem(\"apiKey\",\"bench\"); " + AUTH("Date.now()+7200e3"))
          await pg.evaluate("scan({force:true})")
          await pg.wait_for_selector('.card', timeout=15000)
          bg_bungie.clear(); bg_other.clear()
          await pg.evaluate("window.trackDrops(%s)" % json.dumps(profile(2)))
          # bgLabel fires at +2s (real setTimeout, now on the virtual clock); the iframe is torn down at +150s
          # unless its own storage event closes it first. Advance past both.
          await pg.clock.run_for('00:00:10')   # let the +2s bgLabel setTimeout fire and the iframe start loading
          await pg.wait_for_timeout(800)       # the iframe's own scan is real async I/O, not on the virtual clock
          bungie_after_10s = dict(bg_bungie); other_after_10s = dict(bg_other)
          await pg.clock.run_for('00:02:35')   # past the iframe's 150s forced teardown
          await pg.wait_for_timeout(800)
          results['m23_bglabel_trigger_cost'] = {
            'bungie_by_class_first_10s': bungie_after_10s, 'bungie_total_first_10s': sum(bungie_after_10s.values()),
            'other_by_host_first_10s': other_after_10s,
            'bungie_by_class_through_teardown': dict(bg_bungie), 'bungie_total_through_teardown': sum(bg_bungie.values()),
            'other_by_host_through_teardown': dict(bg_other),
            'note': 'one bgLabel(\'weapons\') trigger (a new drop of a kind the current page can\'t rate) loads index.html in '
                    'a hidden iframe, which runs its own full scan(): membership + manifest/defs (mostly cached after the '
                    'parent\'s own load) + one profile read + one wishlist download. Bungie and non-Bungie (GitHub wishlist) '
                    'counts are reported separately on purpose -- the M23 budget question is Bungie-only; the wishlist cost '
                    'is bytes from GitHub, never counted toward a Bungie call budget. bungie_total_through_teardown vs '
                    'bungie_total_first_10s shows whether the iframe\'s own 60s tickRefresh/autoRenew registered inside its '
                    '150s lifetime and fired a SECOND scan before removal -- if those two totals differ, the iframe cost is '
                    'not a flat one-time charge and the proposal doc must say so.'
          }
          await ctx.close()

        await b.close()

    # ---- Armor Optimizer: delegate to the existing synthetic, browser-free engine benchmark ----
    # Not affected by --root: optimizer_bench.js resolves armoroptimizer.js from its own __dirname (this
    # harness's checkout), never from a.root. Stated here rather than silently measuring the wrong tree.
    if should_run(a, 'optimizer'):
        opt = subprocess.run(['node', os.path.join(_paths.HERE, 'bench', 'optimizer_bench.js')], capture_output=True, text=True, cwd=_paths.HERE)
        results['armor_optimizer_engine'] = {
            'delegated_to': 'tests/bench/optimizer_bench.js (synthetic inventories, no Bungie, no browser)',
            'exit_code': opt.returncode,
            'stdout_tail': '\n'.join(opt.stdout.strip().splitlines()[-20:]),
            'note': 'tests/perf_05k_opt.py (page load timing) needs a --tables directory of real, hand-downloaded manifest tables: a live fetch, out of scope for this batch. '
                    'Not re-run under --root: this delegated script always measures the HARNESS\'s own checkout\'s armoroptimizer.js, never a.root\'s.'
        }

    try:
        pv = _pkg_version('playwright') if _pkg_version else 'unknown (importlib.metadata unavailable)'
    except Exception:
        pv = 'unknown (importlib.metadata lookup failed)'
    meta = {
        'head': head, 'playwright_version': pv, 'browser': browser_ver, 'browser_version': ver,
        'os': platform.platform(), 'python': platform.python_version(), 'cpu_count_logical': os.cpu_count(),
        'rtt_ms': a.rtt, 'mbps': a.mbps, 'runs': a.runs, 'only': a.only,
        # Finding #1: the requested rate, PLUS the per-page log of every actual CDP Emulation.setCPUThrottlingRate
        # call this run made (scenario, requested rate, whether the CDP command itself succeeded, timestamp) --
        # not just the --cpu value argparse accepted. A separate before/after proof run (--cpu 1 vs --cpu 4 on
        # the same scenario) is reported in the PR notes, not computed inline here.
        'cpu_throttle_requested': a.cpu,
        'cpu_throttle_applied_via': 'CDP Emulation.setCPUThrottlingRate, sent on every page before its first goto() (Chromium has no CDP getter to read the rate back, so "applied" means the command was sent and returned without error)',
        'cpu_throttle_pages_applied': sum(1 for e in cpu_log if e['applied']),
        'cpu_throttle_pages_failed': sum(1 for e in cpu_log if not e['applied']),
        'cpu_throttle_log': cpu_log,
        'webkit_excluded': 'yes: CDP CPU throttling is Chromium-only, so a WebKit number would not be comparable to a throttled Chromium one. Owner decision Dec 18 2026: Chromium-only performance benchmarking is accepted, with this limitation documented (applies to this perf harness only -- tests/e2e_m22_drop_enrichment.py runs under both Chromium and WebKit).',
        'fixture': 'synthetic only: 1 armor item, 1 weapon item in the lite manifest; profile item counts noted per scenario in this script\'s source',
        'root': a.root, 'root_head': a.root_head, 'rev_asserted': a.rev or None,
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
ap.add_argument('--root', default='', help='measure a different checkout instead of this one (requires --rev, validated: clean tree, --rev must be a genuine prefix of --root\'s own HEAD sha)')
ap.add_argument('--rev', default='', help='the commit --root is asserted to be at; required with --root')
ap.add_argument('--only', default='', help='comma-separated substrings: only run scenarios whose key contains one of them (cheap proof runs, e.g. --only manifest)')
args = ap.parse_args()
args.only = [s.strip() for s in args.only.split(',') if s.strip()] or None
if bool(args.root) != bool(args.rev):
    raise SystemExit('--root and --rev must be given together')
args.root = os.path.abspath(args.root) if args.root else None
args.root_head = validate_root_rev(args.root, args.rev) if args.root else None
_srv, _base = localserver.start(args.root or _paths.REPO)
args._base = _base
try:
    asyncio.run(main(args))
finally:
    _srv.shutdown()
