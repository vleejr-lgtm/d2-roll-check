# 05L blocking owner finding (iPhone Loadouts initialization): the page showed "Reading your characters..." and the footer
# "Saved builds: checking sync status" and never moved on. Cause found in WebKit and Chromium alike: one request that never
# answers (the session check, the profile read) or a storage open that never settles left every later step waiting forever.
# The page must always end in content, or in a plain error with a Try again button, and the footer must leave "checking".
#
# The built site (security headers, bundled worker in workerd, a local D1, a fake Bungie) runs as in e2e_cloud_app.py. The sign
# in is done once in Chromium; its saved state (cookie and local storage) is then used in WebKit too (WebKit cannot map the
# Bungie host for the sign in redirect). Timeouts run at a tenth of their length through D2RC_TIMEOUT_SCALE, honored on
# localhost only. Needs npm ci in worker/app. No Bungie write is possible or attempted.
#
# 05M M27 (Phase 3a): WebKit's contexts here run with service_workers='block' (see fresh() below) -- this
# test is about the loading-state gate, not the service worker, and WebKit's Playwright route interception
# can lose the race to a controlling service worker regardless of what sw.js itself does with the URL.
# Real WebKit service-worker coverage lives in tests/e2e_sw_cache.py instead.
import json, asyncio, subprocess, os, sys, re, time
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:500]))
    if not c: errs.append(m)
PROFILE = {"characters": {"data": {"100501": {"characterId": "100501", "classType": 1, "light": 2000, "dateLastPlayed": "2026-11-30T00:00:00Z", "raceHash": 1, "emblemPath": "/e.png"}}},
  "profileInventory": {"data": {"items": [{"itemHash": 111, "itemInstanceId": "6917529000000000701", "bucketHash": 138197802, "location": 2}]}},
  "characterInventories": {"data": {"100501": {"items": [{"itemHash": 222, "itemInstanceId": "6917529000000000702", "bucketHash": 3448274439}]}}},
  "characterEquipment": {"data": {"100501": {"items": []}}}}
SCALE = "window.D2RC_TIMEOUT_SCALE = 0.1;"
# a storage open that never answers (the iOS Safari failure this test stands in for)
# window keeps a reference to the indexedDB object: WebKit garbage collects it when nothing refers to it, and the replaced open()
# went with it, so storage opened normally and Cloud Sync rightly offered Turn on (a test failure that looked like an app defect)
IDB_HANG = "(() => { window.__idbHang = indexedDB; const o = indexedDB.open.bind(indexedDB); indexedDB.open = function(n, v){ if (n === 'd2rollcheck') return {}; return o(n, v); }; })();"
HANGING = "Object.prototype.hasOwnProperty.call(indexedDB, 'open')"   # the replaced open() is still in place on this page
async def until(pg, expr, timeout=20):
    for _ in range(int(timeout * 10)):
        try:
            if await pg.evaluate(expr): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    return False
TXT = "(document.getElementById('loGate') && !document.getElementById('loGate').classList.contains('hidden') ? document.getElementById('loGateText').textContent : '')"
BTN = "(() => { const b = document.getElementById('loGateBtn'); return !!b && !b.classList.contains('hidden') && b.textContent.trim() === 'Try again'; })()"
TABS = "document.querySelectorAll('#loTabs .lotab').length > 0"
FOOT = "(document.getElementById('sitefoot') || {}).textContent || ''"
# Only when a page did not get where it should: what it showed and what it waited for (a GitHub run failed here and said neither).
# This reads and prints. It changes no check, limit or wait, and a passing check never calls it. CI logs are public: addresses go
# without their query, long numbers, long words and what follows a = are masked, and no header, body, cookie or storage value is read.
def masked(t, most=200):
    t = re.sub(r'[?#][^\s"\')]*', '', ' '.join(str(t).split()))
    t = re.sub(r'(?<![\w-])([\w-]+=)[^\s;,"\')]+', r'\1<value>', re.sub(r'//[^/\s@]+@', '//', t))
    return re.sub(r'\d{6,}', '<number>', re.sub(r'[A-Za-z0-9_+=~-]{32,}', '<long>', t))[:most]
def watch(pg, app):
    pg.t0 = time.monotonic(); pg.net = {}; pg.said = []
    at = lambda: time.monotonic() - pg.t0
    def note(r, key, value):
        if r in pg.net: pg.net[r].setdefault(key, value)
    pg.on('request', lambda r: pg.net.update({r: {'what': r.resource_type + ' ' + masked(r.url.replace(app, ''), 90), 'from': at()}}))
    pg.on('response', lambda r: note(r.request, 'status', r.status))
    pg.on('requestfinished', lambda r: note(r, 'to', at()))
    pg.on('requestfailed', lambda r: (note(r, 'to', at()), note(r, 'failed', masked(r.failure or 'no reason given', 80))))
    pg.on('console', lambda m: pg.said.append('%.1fs %s: %s' % (at(), m.type, masked(m.text))) if m.type in ('error', 'warning') else None)
PAGE = """(() => { const g = id => document.getElementById(id), nav = performance.getEntriesByType('navigation')[0] || {}, c = window.D2RC_CLOUD; let st = null; try { st = state; } catch {}   // not there yet when a script stopped early
  return { ready: document.readyState, pageMs: Math.round(performance.now()), domReadyMs: Math.round(nav.domContentLoadedEventEnd || 0), loadedMs: Math.round(nav.loadEventEnd || 0),
    message: g('loGate') && !g('loGate').classList.contains('hidden') ? g('loGateText').textContent : '', status: (g('status') || {}).textContent || '', tabs: document.querySelectorAll('#loTabs .lotab').length,
    pageScript: !!st, reading: !!(st && st.scanning), failedReads: (st && st.scanFailCount) || 0, readError: (st && st.scanErr) || '', cloudScript: !!c, signedIn: !!(c && c.session && c.session.signedIn),
    timeoutScale: window.D2RC_TIMEOUT_SCALE || 1, visible: document.visibilityState }; })()"""
async def explain(pg):
    now = time.monotonic() - pg.t0
    try: page = {k: masked(v) if isinstance(v, str) else v for k, v in (await asyncio.wait_for(pg.evaluate(PAGE), 5)).items()}
    except Exception as e: page = 'could not be read: ' + type(e).__name__
    load = '%.1f on %d cores' % (os.getloadavg()[0], os.cpu_count()) if hasattr(os, 'getloadavg') else 'not known'
    row = lambda q: '%s: %.1fs to %s, %s' % (q['what'], q['from'], '%.1fs' % q['to'] if 'to' in q else 'still open', ', '.join(str(q[k]) for k in ('status', 'failed') if k in q) or 'no answer')
    reqs = list(pg.net.values()); slow = sorted(reqs, key=lambda q: q['from'] - q.get('to', now))[:12]
    bad = [q for q in reqs if 'failed' in q or q.get('status', 0) >= 400 or (q['what'].startswith('script') and 'to' not in q)]
    # three lines: run_all.py keeps that many after a failing check
    print('       page after %.1fs (machine load %s): %s' % (now, load, json.dumps(page)), flush=True)
    print('       slowest of %d requests: %s' % (len(reqs), ' | '.join(map(row, slow))), flush=True)
    print('       failed requests and scripts: %s; script errors: %s; console: %s' % (' | '.join(map(row, bad[:8])) or 'none', [masked(e) for e in pg.errs[:5]] or 'none', pg.said[:6] or 'none'), flush=True)
async def reached(c, m, pg, x=None):
    check(c, m, x)
    if not c:
        try: await explain(pg)
        except Exception as e: print('       no details: ' + type(e).__name__)
async def main():
    srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
    def ask(cmd):
        srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
    try:
        line = srv.stdout.readline()
        if not line.startswith('{'):
            check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
        info = json.loads(line); app = info['origin']
        ask('profile ' + json.dumps(PROFILE))
        args = ['--host-resolver-rules=MAP www.bungie.net 127.0.0.1:%d, MAP * ~NOTFOUND, EXCLUDE localhost' % info['bungiePort']]
        async with async_playwright() as p:
            cb = await p.chromium.launch(args=args)
            hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
            async def bungie(rt):
                u = rt.request.url
                if '/Actions/' in u: errs.append('a write reached Bungie: ' + u)
                if '/Manifest/' in u and u.rstrip('/').endswith('Manifest'):
                    return await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json", "DestinyInventoryBucketDefinition": "/common/bucket.json"}}}}), headers=hdr)
                if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps({"1": {"displayProperties": {"name": "Fixture item"}, "itemType": 3}}), headers=hdr)
                if '/common/' in u: return await rt.fulfill(body='{}', headers=hdr)
                if u.endswith(('.png', '.jpg')): return await rt.fulfill(body=b'')
                return await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {}}), headers=hdr)
            # sign in once (Chromium), keep the state
            ctx = await cb.new_context(ignore_https_errors=True)
            await ctx.route('https://www.bungie.net/**', bungie)
            pg = await ctx.new_page()
            await pg.goto(app + '/index.html')
            await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session')
            await pg.evaluate("document.getElementById('btnAuth').click()")
            await pg.wait_for_selector('#clTrusted')
            await pg.check('#clTrusted')
            async with pg.expect_navigation(url=lambda u: u.startswith(app + '/index.html'), timeout=20000):
                await pg.click('[data-cldlg="go"]')
            ok = await until(pg, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && localStorage.getItem('acctOwner') === '100:100001'")
            check(ok, 'signed in once to prepare the saved state')
            state = await ctx.storage_state()
            await ctx.close()
            wb = await p.webkit.launch()
            engines = [('chromium', cb, True), ('webkit', wb, False)]
            for name, br, mapped in engines:
                async def fresh(init=None, phone=True, scale=SCALE):
                    kw = dict(ignore_https_errors=True, storage_state=state)
                    # 05M M27: documented Playwright limitation, not a diagnosis of this app's own -- both
                    # Page.route() and BrowserContext.route()'s own docstrings say route() "will not
                    # intercept requests intercepted by Service Worker" once one is installed and
                    # controlling the page, regardless of what that worker's own fetch handler does with the
                    # URL (https://github.com/microsoft/playwright/issues/1090; Playwright's recommended fix
                    # is exactly this, service_workers='block'). Deterministically reproduced here (24/24
                    # across two probes, not just observed at some frequency): with a controlling service
                    # worker, c.route() below silently never saw the hung request, every time; blocked, it
                    # always did. This test is about the loading-state gate (TXT/BTN/TABS/FOOT above), not
                    # about the service worker, so WebKit never needs one registered here.
                    # Chromium is NOT exposed to this -- not because its route() handles a controlling
                    # service worker any differently, but because it never gets one in the first place:
                    # navigator.serviceWorker.register() on this test's self-signed https origin fails
                    # outright with an SSL certificate error (ignore_https_errors doesn't cover the service
                    # worker script fetch), confirmed directly. Latent risk if that ever changes (a trusted
                    # cert, or different Chromium handling): Chromium would then be exposed to the same
                    # Playwright limitation and would need the same fix -- not applied here, since it isn't
                    # needed today; scope kept to WebKit only. Real WebKit service-worker coverage
                    # (registration, activation, cache isolation, fetch behavior) lives in
                    # tests/e2e_sw_cache.py instead, built entirely on evaluate()-based Cache Storage and
                    # Service Worker API calls, never on route(), so none of it hits this limitation.
                    if name == 'webkit': kw['service_workers'] = 'block'
                    if phone: kw.update(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=3)
                    c = await br.new_context(**kw)
                    if scale: await c.add_init_script(scale)
                    if init: await c.add_init_script(init)
                    await c.route('https://www.bungie.net/**', bungie)
                    await c.route('https://raw.githubusercontent.com/**', lambda rt: rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"}))
                    # Phase B: the manifest pointer now comes from this app's own /api/public/manifest route
                    # (server-side), not a direct call to https://www.bungie.net/** -- so it needs its own
                    # fixture here too, the same content the bungie() mock above already serves for
                    # /Manifest/, fulfilled the same zero-network way (no real TLS round trip for this path,
                    # matching every other Bungie-shaped request this test already mocks outright rather than
                    # letting reach a real connection).
                    await c.route(app + '/api/public/manifest', lambda rt: rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json", "DestinyInventoryBucketDefinition": "/common/bucket.json"}}}}), headers=hdr))
                    return c
                async def open_page(c):
                    pg = await c.new_page(); pg.errs = []; pg.reqs = []; pg.on('request', lambda r: pg.reqs.append(r.method + ' ' + r.url.replace(app, '')[:90]))
                    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
                    watch(pg, app)
                    await pg.goto(app + '/loadouts.html', wait_until='commit')
                    return pg
                print('-- ' + name)
                # First with the app's own, full limits. On a fresh Linux machine the first real page WebKit draws stands still for 2 to 4
                # seconds, once per machine, while its drawing programs are compiled (they are then kept in ~/.cache/mesa_shader_cache).
                # The limits at a tenth below (1.5 s for the session check) would take that for a server that does not answer.
                c = await fresh(scale=None); pg = await open_page(c)
                await reached(await until(pg, TABS, 60), name + ': first page, full limits: the page reads the characters and draws them', pg)
                await c.close()
                # control: nothing hangs, the page reads and draws
                c = await fresh(); pg = await open_page(c)
                await reached(await until(pg, TABS, 25), name + ': control: the page reads the characters and draws them', pg)
                foot = await pg.evaluate(FOOT)
                check('checking sync status' not in foot, name + ': control: the footer leaves "checking" once the account is known', foot[:200])
                await c.close()
                # a session check that never answers
                c = await fresh(); hung = []
                async def hang(rt):
                    hung.append(rt.request.url)
                    await asyncio.sleep(120)
                await c.route(app + '/api/session', hang)
                pg = await open_page(c)
                done = await until(pg, BTN + ' && ' + TXT + ".length > 0 && !/^Reading your characters/.test(" + TXT + ")", 20)
                check(hung, name + ': the session request really was left unanswered')
                await reached(done, name + ': session never answers: the page ends in an error with Try again', pg, await pg.evaluate(TXT))
                foot = await pg.evaluate(FOOT)
                check('checking sync status' not in foot, name + ': session never answers: the footer leaves "checking sync status"', foot[:200])
                check(not pg.errs, name + ': session never answers: no script error', pg.errs)
                # the connection comes back: Try again reads and draws
                await c.unroute(app + '/api/session')
                if await pg.evaluate(BTN): await pg.evaluate("document.getElementById('loGateBtn').click()")
                await reached(await until(pg, TABS, 60), name + ': after the connection returns, Try again draws the characters', pg)
                await c.close()
                # a profile read that never answers
                c = await fresh(); hung = []
                async def hang2(rt):
                    hung.append(rt.request.url)
                    await asyncio.sleep(120)
                await c.route(re.compile(r'/api/bungie/profile'), hang2)
                pg = await open_page(c)
                done = await until(pg, BTN + ' && !/^Reading your characters/.test(' + TXT + ')', 25)
                check(hung, name + ': the profile request really was left unanswered')
                await reached(done, name + ': profile never answers: the page ends in an error with Try again', pg, await pg.evaluate(TXT))
                await c.unroute(re.compile(r'/api/bungie/profile'))
                if await pg.evaluate(BTN): await pg.evaluate("document.getElementById('loGateBtn').click()")
                await reached(await until(pg, TABS, 60), name + ': after the connection returns, Try again draws the characters', pg)
                await c.close()
                # the browser storage never opens
                c = await fresh(IDB_HANG); pg = await open_page(c)
                done = await until(pg, "/Saved builds:/.test(" + FOOT + ") && !/checking sync status/.test(" + FOOT + ")", 20)
                check(done, name + ': storage never opens: the footer leaves "checking sync status"', (await pg.evaluate(FOOT))[:200])
                g = await pg.evaluate(TXT)
                await reached(await until(pg, BTN, 25) or await until(pg, TABS, 1), name + ': storage never opens: content or an error with Try again, never a wait without end', pg, g)
                # the storage hang must not look like "sync is off": no control that turns sync on is offered
                st = await pg.evaluate("D2RC_CLOUD.sync && D2RC_CLOUD.sync.status")
                check(await pg.evaluate(HANGING), name + ': storage never opens: the simulated hang was still in place on Loadouts')
                check(st == 'unavailable', name + ': storage never opens: the sync state is "unavailable", not off', st)
                await pg.goto(app + '/index.html#settings-general'); await until(pg, "!!document.getElementById('cloudPanel')", 20)
                await until(pg, "!!document.getElementById('clUnavailable')", 25)
                pan = await pg.evaluate("({ un: !!document.getElementById('clUnavailable'), turnon: !!document.querySelector('[data-cl=\"preview\"]') })")
                check(await pg.evaluate(HANGING), name + ': storage never opens: the simulated hang was still in place on Settings')
                check(pan['un'] and not pan['turnon'], name + ': storage never opens: Cloud Sync says it could not be read and offers no Turn on', pan)
                await c.close()
                # a slow first download of the item names: Try again joins it, the file is fetched once, the page then draws
                c = await fresh(); pg = None; lite = []
                async def slow_lite(rt):
                    lite.append(1)
                    await asyncio.sleep(14)
                    await bungie(rt)
                await c.route(re.compile(r'/common/lite\.json'), slow_lite)
                pg = await open_page(c)
                await reached(await until(pg, BTN + ' && /in time/.test(' + TXT + ')', 60), name + ': slow item names: the page ends in an error with Try again', pg)
                await pg.evaluate("document.getElementById('loGateBtn').click()")
                ok2 = await until(pg, TABS, 60)
                await reached(ok2 and len(lite) == 1, name + ': slow item names: Try again joined the same download (fetched %d time) and the page drew' % len(lite), pg)
                await c.close()
            await wb.close(); await cb.close()
    finally:
        srv.terminate()
asyncio.run(main())
print('errors', errs)
