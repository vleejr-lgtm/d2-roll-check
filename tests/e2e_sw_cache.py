"""05M M11/M12: real-browser integration test for sw.js's cache ownership, complementing tests/sw_tests.js
(which drives the real activate handler in a sandboxed mock). This test needs a live browser for the parts a
mock can't prove: that an unrelated cache's own content is never served through our own lookups (not just
that we don't call the origin-wide caches.match()), that offline navigation still works after the fix, and
that private routes (/api, /auth, /admin) and config.js are never intercepted at all. Served over a real
http origin (tests/localserver.py); registered directly with navigator.serviceWorker.register() since
core.js only auto-registers over https, which a local test server isn't."""
import asyncio, os, shutil, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _paths, localserver
from playwright.async_api import async_playwright

errs = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errs.append(m)

async def main():
    srv, BASE = localserver.start()
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(args=['--disable-web-security'])
            ctx = await b.new_context()
            pg = await ctx.new_page()
            await pg.goto(BASE + 'index.html', wait_until='load')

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
            check(bool(reg.get('scope')), 'the service worker registers and activates over this local http origin')
            # activate's waitUntil must finish before 'activated'; give the browser a tick either way
            await pg.wait_for_timeout(300)

            keys = await pg.evaluate("() => caches.keys()")
            check('other-app-v1' in keys, 'the unrelated cache survives activation (M11)')
            check('d2rc-staging-v2' in keys, 'the ambiguous d2rc--prefixed cache survives activation (not guessed as ours)')
            check('d2rc-aaaaaaaa' not in keys, 'the real old-build cache (8 lowercase hex, not current) is removed')

            other_untouched = await pg.evaluate("""async () => {
                const other = await caches.open('other-app-v1');
                const r = await other.match('/index.html');
                return r ? await r.text() : null;
            }""")
            check(other_untouched == 'OTHER APP CONTENT, NOT OURS', "the unrelated cache's own content is completely untouched by our activation")

            # reload while online so our own fetch handler actually caches a real copy of index.html in OUR
            # own named cache -- this is the scenario a leak would show up in
            await pg.reload(wait_until='load')
            await pg.wait_for_timeout(300)
            own_cache_name = await pg.evaluate("() => caches.keys().then(ks => ks.find(k => /^d2rc-([0-9a-f]{6,10}(-\\d+)?|cloud|__BUILD__)$/.test(k)))")
            check(bool(own_cache_name), 'our own current-build cache now exists after a real page load')
            leaked = await pg.evaluate("""async (name) => {
                const c = await caches.open(name);
                const r = await c.match('/index.html');
                const text = r ? await r.text() : '';
                return text.includes('OTHER APP CONTENT');
            }""", own_cache_name)
            check(not leaked, "our own cache's copy of index.html is never the unrelated app's content (cross-cache isolation, M11)")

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
            check(not any('/api/' in p or '/admin/' in p for p in own_keys_after), 'private routes (/api, /admin) are never cached by this service worker')
            check(not any('/auth/' in p for p in own_keys_after), 'the cloud origin\'s /auth route is never cached by this service worker either')
            check(not any(p.endswith('config.js') for p in own_keys_after), 'config.js is never cached by this service worker')

            # offline navigation: the page must still load from our own cache, with OUR content, not the
            # unrelated cache's, and not break
            await ctx.set_offline(True)
            try:
                await pg.goto(BASE + 'index.html', wait_until='load', timeout=10000)
                offline_text = await pg.evaluate("() => document.documentElement.outerHTML")
                check('OTHER APP CONTENT' not in offline_text, 'offline navigation never serves the unrelated cache\'s content')
                check(len(offline_text) > 500, 'offline navigation serves a real cached page, not an error page')
            except Exception as e:
                check(False, 'offline navigation did not load from cache: %s' % str(e)[:200])
            await ctx.set_offline(False)

            await ctx.close()

            # Real proof that the exclusion itself is what's doing the work, not a 404: a dedicated fixture
            # server where /api, /auth, /admin and config.js all answer 200 with real content -- URLs
            # shaped so the fetch handler's OTHER branches would gladly cache them (an .html path for the
            # "page" branch, a ?v= query for the "mod/icon" branch) if the exclusion weren't checked first.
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
                    ctx2 = await b.new_context()
                    pg2 = await ctx2.new_page()
                    await pg2.goto(BASE2 + 'index.html', wait_until='load')
                    reg2 = await pg2.evaluate("""async () => {
                        const reg = await navigator.serviceWorker.register('sw.js');
                        await new Promise((resolve) => {
                            if (reg.active) return resolve();
                            const sw = reg.installing || reg.waiting;
                            sw.addEventListener('statechange', () => { if (sw.state === 'activated') resolve(); });
                        });
                        return true;
                    }""")
                    check(bool(reg2), 'the fixture server\'s service worker registers and activates')
                    await pg2.wait_for_timeout(300)

                    # positive control first: an ordinary .html page under this same service worker DOES get
                    # cached -- proves the mechanism is live, so the private-route non-caching below is a real
                    # exclusion, not an inert fetch handler
                    await pg2.evaluate("() => fetch('/probe.html')")
                    await pg2.wait_for_timeout(200)
                    own2 = await pg2.evaluate("() => caches.keys().then(ks => ks.find(k => /^d2rc-([0-9a-f]{6,10}(-\\d+)?|cloud|__BUILD__)$/.test(k)))")
                    probe_keys = await pg2.evaluate("(name) => caches.open(name).then(c => c.keys()).then(ks => ks.map(r => new URL(r.url).pathname))", own2)
                    check(any(p.endswith('/probe.html') for p in probe_keys), 'positive control: an ordinary .html page IS cached by this same service worker (the mechanism is live, not inert)')

                    # now the real proof: these same-shaped .html/?v= URLs, answering 200, are still excluded
                    await pg2.evaluate("() => fetch('/api/probe.html')")
                    await pg2.evaluate("() => fetch('/auth/probe.html')")
                    await pg2.evaluate("() => fetch('/admin/probe.html')")
                    await pg2.evaluate("() => fetch('/config.js?v=1')")
                    await pg2.wait_for_timeout(200)
                    keys_after2 = await pg2.evaluate("(name) => caches.open(name).then(c => c.keys()).then(ks => ks.map(r => new URL(r.url).pathname + new URL(r.url).search))", own2)
                    check(not any('/api/' in p for p in keys_after2), 'a 200-answering /api/*.html page (page-shaped, would otherwise be cached) is still never cached')
                    check(not any('/auth/' in p for p in keys_after2), 'a 200-answering /auth/*.html page is still never cached')
                    check(not any('/admin/' in p for p in keys_after2), 'a 200-answering /admin/*.html page is still never cached')
                    check(not any('config.js' in p for p in keys_after2), 'config.js, even requested with a ?v= that would otherwise route it through a cacheable branch (the page branch here, since this fixture\'s sw.js is unstamped/LOCAL; the icons/mods branch once stamped for a real deploy), is still never cached')

                    await ctx2.close()
                finally:
                    srv2.shutdown()
            finally:
                shutil.rmtree(fixture_dir, ignore_errors=True)

            await b.close()
    finally:
        srv.shutdown()

asyncio.run(main())
print('errors', errs)
