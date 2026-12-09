"""05M M11/M12: real-browser integration test for sw.js's cache ownership, complementing tests/sw_tests.js
(which drives the real activate handler in a sandboxed mock). This test needs a live browser for the parts a
mock can't prove: that an unrelated cache's own content is never served through our own lookups (not just
that we don't call the origin-wide caches.match()), that offline navigation still works after the fix, and
that private routes (/api, /auth, /admin) and config.js are never intercepted at all. Served over a real
http origin (tests/localserver.py); registered directly with navigator.serviceWorker.register() since
core.js only auto-registers over https, which a local test server isn't.

05M M27 (Phase 3b): runs under both Chromium and WebKit. Every assertion here is built on the Cache Storage
and Service Worker APIs via page.evaluate() (register/activate, caches.keys/open/match, plain fetch()) --
never on Playwright's own request routing/interception -- so none of it hits the WebKit route-interception
limitation documented in tests/e2e_loadouts_init.py (which blocks service workers entirely in its WebKit
contexts instead, since that test is about loading-state behavior, not the service worker itself). This is
now the only place real WebKit service-worker behavior (registration, activation, cache isolation, private-
route and config.js exclusion) is exercised at all. WebKit launches with no extra args, same as every other
dual-engine test in this suite (e2e_loadouts_init.py, e2e_mobile_loadouts.py, e2e_mobile_picker.py);
--disable-web-security is Chromium-only and unneeded here regardless (every fetch in this test is same-
origin), so it stays exactly where it already was, for Chromium only, unchanged.

Observed WebKit limitation (one local Windows run with this file's own offline_capable flag forced to True
for WebKit, not a repeated or CI-confirmed count, and not tried on Linux, which is what tests.yml actually
runs on): with context.set_offline(True), a real page.goto() under WebKit raised "WebKit encountered an
internal error" instead of loading from cache the way Chromium's does, on this machine. Whether that comes
from Playwright's offline-network emulation specifically or from something in WebKit's own service-worker
navigation handling is not established here; whether it reproduces on Linux WebKit is untested, not known
either way; and this says nothing about real offline behavior on an actual Safari browser -- only that this
one Playwright/WebKit combination, on Windows, did not support the same set_offline()-then-navigate pattern
Chromium supports. Nothing in sw.js's own offline-navigation branch is implicated either way. The offline-
navigation assertions below still run for Chromium, unchanged. offline_capable is hard-coded False for
WebKit on every platform this file runs on (Linux CI included) until that is actually tried there; for
WebKit this file does NOT call set_offline() at all (there is nothing to prove about an API path that
raises before it reaches this app's own code); it instead checks the one thing fully within reach on both
engines -- that the cached response sw.js's own activate/fetch handlers wrote is present and readable in
Cache Storage -- with a printed note that the real-navigation-while-offline path itself is not exercised on
this engine, rather than silently reporting a pass that would not have caught a regression."""
import asyncio, os, shutil, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _paths, localserver
from playwright.async_api import async_playwright

errs = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errs.append(m)

OWN_CACHE_RE = "/^d2rc-([0-9a-f]{6,40}(-\\d+)?|cloud|__BUILD__)$/"

async def run_registration_and_cache(name, browser, base, offline_capable):
    ctx = await browser.new_context()
    pg = await ctx.new_page()
    await pg.goto(base + 'index.html', wait_until='load')

    # seed Cache Storage BEFORE the service worker ever runs: one real old build of ours, one
    # unrelated app's cache (with content for the SAME url our own cache will also use, so a leak
    # would be detectable), one ambiguous d2rc--prefixed name that doesn't match the exact shape
    await pg.evaluate("""async () => {
        const other = await caches.open('other-app-v1');
        await other.put('/index.html', new Response('OTHER APP CONTENT, NOT OURS', { headers: { 'content-type': 'text/html' } }));
        const old = await caches.open('d2rc-aaaaaaaa');
        await old.put('/stale.txt', new Response('stale'));
        const ambiguous = await caches.open('d2rc-staging-v2');
        await ambiguous.put('/whatever', new Response('ambiguous, not ours by the exact shape'));
    }""")

    reg = await pg.evaluate("""async () => {
        const reg = await navigator.serviceWorker.register('sw.js');
        await new Promise((resolve) => {
            if (reg.active) return resolve();
            const sw = reg.installing || reg.waiting;
            sw.addEventListener('statechange', () => { if (sw.state === 'activated') resolve(); });
        });
        return { scope: reg.scope };
    }""")
    check(bool(reg.get('scope')), name + ': the service worker registers and activates over this local http origin')
    # activate's waitUntil must finish before 'activated'; give the browser a tick either way
    await pg.wait_for_timeout(300)

    keys = await pg.evaluate("() => caches.keys()")
    check('other-app-v1' in keys, name + ': the unrelated cache survives activation (M11)')
    check('d2rc-staging-v2' in keys, name + ': the ambiguous d2rc--prefixed cache survives activation (not guessed as ours)')
    check('d2rc-aaaaaaaa' not in keys, name + ': the real old-build cache (8 lowercase hex, not current) is removed')

    other_untouched = await pg.evaluate("""async () => {
        const other = await caches.open('other-app-v1');
        const r = await other.match('/index.html');
        return r ? await r.text() : null;
    }""")
    check(other_untouched == 'OTHER APP CONTENT, NOT OURS', name + ": the unrelated cache's own content is completely untouched by our activation")

    # reload while online so our own fetch handler actually caches a real copy of index.html in OUR
    # own named cache -- this is the scenario a leak would show up in
    await pg.reload(wait_until='load')
    await pg.wait_for_timeout(300)
    controlled = await pg.evaluate("() => !!navigator.serviceWorker.controller")
    check(controlled, name + ': the page is controlled by its registered service worker after a reload')
    own_cache_name = await pg.evaluate("() => caches.keys().then(ks => ks.find(k => " + OWN_CACHE_RE + ".test(k)))")
    check(bool(own_cache_name), name + ': our own current-build cache now exists after a real page load')
    leaked = await pg.evaluate("""async (name) => {
        const c = await caches.open(name);
        const r = await c.match('/index.html');
        const text = r ? await r.text() : '';
        return text.includes('OTHER APP CONTENT');
    }""", own_cache_name)
    check(not leaked, name + ": our own cache's copy of index.html is never the unrelated app's content (cross-cache isolation, M11)")

    # real fetch behavior (owner item 3), on both engines: everything above proves Cache Storage content
    # directly via evaluate(); this proves sw.js's own fetch EVENT HANDLER actually serves from it. Seeds a
    # sentinel under an icons/ path (the cache-first branch, taken even on this unstamped/LOCAL build,
    # since /\\/icons\\//.test(pathname) doesn't depend on a build stamp) that the real repo root would 404
    # (no such file exists) -- so a cache miss here is unmistakable, not accidentally satisfied by the
    # network. A plain page fetch() then has to go through the service worker to reach it at all.
    await pg.evaluate("""async (name) => {
        const c = await caches.open(name);
        await c.put('/icons/sentinel.png', new Response('SENTINEL_FROM_CACHE', { headers: { 'content-type': 'text/plain' } }));
    }""", own_cache_name)
    served = await pg.evaluate("() => fetch('/icons/sentinel.png').then(r => r.text()).catch(e => 'FETCH_FAILED: ' + e)")
    check(served == 'SENTINEL_FROM_CACHE', name + ": the service worker's own fetch handler serves this cached icons/ response -- real fetch behavior, not just Cache Storage read directly (got %r)" % served)
    # negative control: an icons/ path that was never seeded gets a real 404 from the server (confirms the
    # server itself would never answer the sentinel path above, so SENTINEL_FROM_CACHE could only have come
    # from the service worker's own cache-first branch, not an accidental network hit)
    unseeded_status = await pg.evaluate("() => fetch('/icons/not-seeded-sentinel.png').then(r => r.status)")
    check(unseeded_status == 404, name + ': an unseeded icons/ path still 404s from the real server (negative control for the check above)')

    # private routes: never intercepted, never cached by us, regardless of what they answer. These
    # paths 404 against the real repo root (it has no /api, /auth or /admin directory), and a 404
    # response is never cached by the fetch handler's own "if (r.ok) c.put(...)" check regardless of
    # the exclusion -- so a 404 here would pass this assertion even with the exclusion removed,
    # proving nothing. A second check block below, against a dedicated fixture server where these
    # paths answer 200 (so they WOULD be cached if the exclusion were missing), is the real proof.
    await pg.evaluate("() => fetch('/api/whatever').catch(() => null)")
    await pg.evaluate("() => fetch('/admin/whatever').catch(() => null)")
    await pg.evaluate("() => fetch('/auth/whatever').catch(() => null)")
    await pg.evaluate("() => fetch('/config.js').catch(() => null)")
    await pg.wait_for_timeout(200)
    own_keys_after = await pg.evaluate("(name) => caches.open(name).then(c => c.keys()).then(ks => ks.map(r => new URL(r.url).pathname))", own_cache_name)
    check(not any('/api/' in p or '/admin/' in p for p in own_keys_after), name + ': private routes (/api, /admin) are never cached by this service worker')
    check(not any('/auth/' in p for p in own_keys_after), name + ": the cloud origin's /auth route is never cached by this service worker either")
    check(not any(p.endswith('config.js') for p in own_keys_after), name + ': config.js is never cached by this service worker')

    if offline_capable:
        # offline navigation: the page must still load from our own cache, with OUR content, not the
        # unrelated cache's, and not break
        await ctx.set_offline(True)
        try:
            await pg.goto(base + 'index.html', wait_until='load', timeout=10000)
            offline_text = await pg.evaluate("() => document.documentElement.outerHTML")
            check('OTHER APP CONTENT' not in offline_text, name + ": offline navigation never serves the unrelated cache's content")
            check(len(offline_text) > 500, name + ': offline navigation serves a real cached page, not an error page')
        except Exception as e:
            check(False, name + ': offline navigation did not load from cache: %s' % str(e)[:200])
        await ctx.set_offline(False)
    else:
        # See the module docstring: one observed local run had a real page.goto() under
        # context.set_offline(True) raise "WebKit encountered an internal error" on this engine, rather than
        # loading from cache the way Chromium's does. set_offline() is therefore not called at all on this
        # branch -- there is nothing this app's own code can be shown to do with an API path that raises
        # before reaching it. What IS checked instead: that the cached response sw.js's own handlers wrote
        # is present and readable, independent of real network behavior.
        print(name + ': set_offline()-then-navigate is not exercised on this engine (see module docstring); checking the cached response directly instead')
        cached_readable = await pg.evaluate("""async (name) => {
            const c = await caches.open(name);
            const r = await c.match('/index.html');
            const text = r ? await r.text() : '';
            return text.length > 500 && !text.includes('OTHER APP CONTENT');
        }""", own_cache_name)
        check(cached_readable, name + ": our own cache holds a real, readable copy of index.html that offline navigation would serve (real-navigation-while-offline not exercised on this engine)")

    await ctx.close()


async def run_exclusion_fixture(name, browser, base2):
    ctx2 = await browser.new_context()
    pg2 = await ctx2.new_page()
    await pg2.goto(base2 + 'index.html', wait_until='load')
    reg2 = await pg2.evaluate("""async () => {
        const reg = await navigator.serviceWorker.register('sw.js');
        await new Promise((resolve) => {
            if (reg.active) return resolve();
            const sw = reg.installing || reg.waiting;
            sw.addEventListener('statechange', () => { if (sw.state === 'activated') resolve(); });
        });
        return true;
    }""")
    check(bool(reg2), name + ": the fixture server's service worker registers and activates")
    await pg2.wait_for_timeout(300)

    # positive control first: an ordinary .html page under this same service worker DOES get
    # cached -- proves the mechanism is live, so the private-route non-caching below is a real
    # exclusion, not an inert fetch handler
    await pg2.evaluate("() => fetch('/probe.html')")
    await pg2.wait_for_timeout(200)
    own2 = await pg2.evaluate("() => caches.keys().then(ks => ks.find(k => " + OWN_CACHE_RE + ".test(k)))")
    probe_keys = await pg2.evaluate("(name) => caches.open(name).then(c => c.keys()).then(ks => ks.map(r => new URL(r.url).pathname))", own2)
    check(any(p.endswith('/probe.html') for p in probe_keys), name + ': positive control: an ordinary .html page IS cached by this same service worker (the mechanism is live, not inert)')

    # now the real proof: these same-shaped .html/?v= URLs, answering 200, are still excluded
    await pg2.evaluate("() => fetch('/api/probe.html')")
    await pg2.evaluate("() => fetch('/auth/probe.html')")
    await pg2.evaluate("() => fetch('/admin/probe.html')")
    await pg2.evaluate("() => fetch('/config.js?v=1')")
    await pg2.wait_for_timeout(200)
    keys_after2 = await pg2.evaluate("(name) => caches.open(name).then(c => c.keys()).then(ks => ks.map(r => new URL(r.url).pathname + new URL(r.url).search))", own2)
    check(not any('/api/' in p for p in keys_after2), name + ': a 200-answering /api/*.html page (page-shaped, would otherwise be cached) is still never cached')
    check(not any('/auth/' in p for p in keys_after2), name + ': a 200-answering /auth/*.html page is still never cached')
    check(not any('/admin/' in p for p in keys_after2), name + ': a 200-answering /admin/*.html page is still never cached')
    check(not any('config.js' in p for p in keys_after2), name + ": config.js, even requested with a ?v= that would otherwise route it through a cacheable branch (the page branch here, since this fixture's sw.js is unstamped/LOCAL; the icons/mods branch once stamped for a real deploy), is still never cached")

    await ctx2.close()


async def main():
    srv, BASE = localserver.start()
    fixture_dir = tempfile.mkdtemp(prefix='sw-exclude-')
    try:
        shutil.copyfile(os.path.join(_paths.REPO, 'sw.js'), os.path.join(fixture_dir, 'sw.js'))
        open(os.path.join(fixture_dir, 'index.html'), 'w').write('<!doctype html><title>x</title>')
        open(os.path.join(fixture_dir, 'probe.html'), 'w').write('<!doctype html><title>probe</title>')  # positive control
        for sub in ('api', 'auth', 'admin'):
            os.mkdir(os.path.join(fixture_dir, sub))
            open(os.path.join(fixture_dir, sub, 'probe.html'), 'w').write('<!doctype html><title>private</title>')
        open(os.path.join(fixture_dir, 'config.js'), 'w').write('window.D2RC_CONFIG = {};')
        srv2, BASE2 = localserver.start(root=fixture_dir)
        try:
            async with async_playwright() as p:
                # Chromium: --disable-web-security kept exactly as before (unneeded by this test's own
                # same-origin fetches, but unchanged so Chromium's own behavior here is provably untouched).
                # WebKit: no extra args, same convention as every other dual-engine test in this suite.
                # offline_capable=False for WebKit: see the module docstring and run_registration_and_cache.
                engines = [('chromium', lambda: p.chromium.launch(args=['--disable-web-security']), True),
                           ('webkit', lambda: p.webkit.launch(), False)]
                for name, launch, offline_capable in engines:
                    print('-- ' + name)
                    b = await launch()
                    await run_registration_and_cache(name, b, BASE, offline_capable)
                    await run_exclusion_fixture(name, b, BASE2)
                    await b.close()
        finally:
            srv2.shutdown()
    finally:
        shutil.rmtree(fixture_dir, ignore_errors=True)
        srv.shutdown()

asyncio.run(main())
print('errors', errs)
