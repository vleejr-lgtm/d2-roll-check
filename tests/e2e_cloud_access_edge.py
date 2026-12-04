# Two Cloudflare Access applications on one host, simulated in a real browser (05J, live finding of Dec 3 2026).
# Real Access protects "/admin" and "/api/admin" with one application (its own session, one hour) and every other path with a second one
# (its own session). A request without the right session gets a 302 to the team's login on ANOTHER origin. This test puts that edge in front of
# the real bundled worker (workerd) with Playwright routes: separate sessions, path protection, cross origin redirects, expired and stale
# tokens, missing sessions, Access logout, and real clicks on the real buttons. The Worker's own checks (Bungie session, owner, fresh sign in,
# verified Access token, passkey) are the real ones; only Cloudflare's edge is simulated. Nothing leaves this machine.
import json, asyncio, subprocess, os, sys
from urllib.parse import urlparse, parse_qs, quote
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:500]))
    if not c: errs.append(m)
async def until(pg, expr, timeout=20):
    for _ in range(int(timeout * 10)):
        try:
            if await pg.evaluate(expr): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    raise AssertionError('timed out waiting for ' + expr)
EDGE = 'https://access.test'
def app_of(path): return 'admin' if (path == '/admin' or path.startswith('/admin/') or path == '/api/admin' or path.startswith('/api/admin/')) else 'site'

async def main():
    srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site', '--admin', '--edge'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
    def ask(cmd):
        srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
    try:
        info = json.loads(srv.stdout.readline()); app = info['origin']
        async with async_playwright() as p:
            b = await p.chromium.launch(args=['--host-resolver-rules=MAP www.bungie.net 127.0.0.1:%d, MAP access.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost' % info['bungiePort']])
            port = app.rsplit(':', 1)[1]; EDGE_URL = 'https://access.test:' + port
            hdr = await b.new_context(ignore_https_errors=True); ctl = await hdr.new_page()     # control page for the stand in edge (its log and settings)
            async def edge_get(path):
                await ctl.goto(EDGE_URL + path); return json.loads(await ctl.inner_text('body'))
            async def new_world(kind='ok'):
                """a fresh browser profile (no Access sessions at all) in front of the real worker and the stand in edge (tests/cloud/edgeworker.js)"""
                await edge_get('/__edge/config?kind=' + kind); await edge_get('/__edge/log?clear=1')
                W = {'kind': kind}
                ctx = await b.new_context(ignore_https_errors=True, viewport={'width': 1280, 'height': 900})
                await ctx.add_init_script("window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));")
                pg = await ctx.new_page()
                async def log(): return await edge_get('/__edge/log')
                W['log'] = log
                return W, ctx, pg
            async def cookies(ctx): return {c['name']: c['value'] for c in await ctx.cookies() if c['name'].startswith(('CF_', 'EDGE_'))}

            READY = "!!document.getElementById('waEnroll') || !!document.getElementById('waGo') || document.body.innerText.includes('passkey')"
            print('1. an incognito owner: both Access sessions missing, real clicks all the way to the console')
            W, ctx, pg = await new_world()
            bootreqs = []
            pg.on('request', lambda q: bootreqs.append((q.method, urlparse(q.url).path)) if q.url.startswith(app) else None)
            await pg.goto(app + '/admin')                       # admin application: no session -> login on another origin -> back
            L = await W['log']()
            check(L[:2] == ['redirect:admin:/admin', 'login:admin'] and pg.url == app + '/admin', 'admin Access login happens first and returns to /admin', L)
            check('Continue to sign in' in await pg.inner_text('body') and await pg.locator('form').count() == 0, 'no Bungie session: /admin shows a link, not a form')
            ck = await cookies(ctx)
            check('EDGE_admin' in ck and 'EDGE_site' not in ck and ck.get('CF_Authorization') == 'admin', 'one shared cookie, set by the admin application; no whole-site sign in yet', ck)
            await pg.click('a.btn[href="/auth/console"]')
            await pg.wait_for_selector('form[action="/auth/login"] button[type=submit]')
            L = await W['log']()
            check('redirect:site:/auth/console' in L and 'login:site' in L and pg.url == app + '/auth/console', 'the GET navigation made Access sign this browser in to the whole site first, then returned to the form', [L, pg.url])
            posts = []
            pg.on('request', lambda q: posts.append((q.method, q.headers.get('origin'))) if q.url.endswith('/auth/login') else None)
            await pg.click('form[action="/auth/login"] button[type=submit]')
            await until(pg, "location.pathname === '/admin'", 25)
            check(posts and posts[0] == ('POST', app), 'the sign in POST carried the exact Origin (not null) and the whole-site session', posts)
            await until(pg, READY, 20)
            check(await pg.evaluate('window.__csp.length') == 0, 'no content security policy violation while the console started', await pg.evaluate('window.__csp'))
            apis = [p_ for m, p_ in bootreqs if p_.startswith('/api/')]
            check('/api/admin/session' in apis and all(x.startswith('/api/admin/') for x in apis), 'the console started with /api/admin/session and only /api/admin/* calls', apis)
            check(await pg.evaluate("new Promise(res => { const i = new Image(); i.onload = () => res(i.naturalWidth); i.onerror = () => res(0); i.src = '/admin/art/d2cc-guardians.webp'; })") > 1000, 'the console picture comes through the admin gate')
            check('Failed to fetch' not in await pg.inner_text('body'), 'no "Failed to fetch"')
            # the console does not depend on the whole-site session: end it and reload
            await ctx.clear_cookies(name='EDGE_site'); await edge_get('/__edge/log?clear=1')
            await pg.reload(); await until(pg, READY, 20)
            L = await W['log']()
            check(not [x for x in L if x.startswith('redirect:site')] and 'Failed to fetch' not in await pg.inner_text('body'), 'with the whole-site session gone the console still starts', L)
            # the old dependency is what failed live: /api/session from the page is redirected to another origin and blocked, as in staging
            r = await pg.evaluate("fetch('/api/session', { credentials: 'same-origin' }).then(() => 'ok', e => 'failed')")
            check(r == 'failed' and any('connect-src' in x for x in await pg.evaluate('window.__csp')), 'the simulation reproduces the live failure for /api/session (redirect blocked by the policy), which the console no longer calls', r)
            await ctx.close()

            print('2. an admin Access token older than one hour (access_stale): refresh, no loop')
            W, ctx, pg = await new_world('stale')
            await pg.goto(app + '/admin')
            await pg.click('a.btn[href="/auth/console"]'); await pg.wait_for_selector('form[action="/auth/login"] button[type=submit]')
            await pg.click('form[action="/auth/login"] button[type=submit]')
            await until(pg, "document.body.innerText.includes('Refresh access')", 25)
            check(await pg.locator('a.btn').get_attribute('href') == '/cdn-cgi/access/logout?returnTo=' + quote(app + '/admin', safe=''), 'a stale token: the refresh link, fixed to /admin')
            await edge_get('/__edge/config?kind=ok'); await edge_get('/__edge/log?clear=1')
            await pg.click('a.btn')
            await until(pg, "location.pathname === '/admin' && !document.body.innerText.includes('Refresh access')", 25)
            L = await W['log']()
            check(L[0] == 'logout' and 'login:admin' in L and len([x for x in L if x.startswith('login:')]) <= 2 and not [x for x in L if x.startswith('redirect:site')], 'logout, a new admin login, back to /admin: no loop, no whole-site login needed', L)
            await until(pg, READY, 20)
            check('Failed to fetch' not in await pg.inner_text('body') and await pg.evaluate('window.__csp.length') == 0, 'the console starts after the refresh')
            # an edge that keeps issuing stale tokens: the page shows again and nothing redirects on its own
            await edge_get('/__edge/config?kind=stale'); await ctx.clear_cookies(); 
            await pg.goto(app + '/admin'); await until(pg, "document.body.innerText.includes('Continue to sign in') || document.body.innerText.includes('Refresh access')", 15)
            await edge_get('/__edge/log?clear=1'); await pg.wait_for_timeout(1500)
            check(await W['log']() == [] and pg.url.startswith(app + '/admin'), 'nothing redirects by itself while the page is shown', pg.url)
            await ctx.close()

            print('3. expired and missing Access sessions at the edge')
            W, ctx, pg = await new_world()
            await pg.goto(app + '/admin')
            await ctx.add_cookies([{'name': 'EDGE_admin', 'value': 'expired', 'url': app, 'secure': True}])
            await edge_get('/__edge/log?clear=1')
            await pg.goto(app + '/admin')
            L = await W['log']()
            check(L.count('login:admin') == 1 and pg.url == app + '/admin', 'an expired admin session goes to the team login once and comes back', L)
            await edge_get('/__edge/log?clear=1')
            await pg.goto(app + '/auth/console')
            L = await W['log']()
            check('redirect:site:/auth/console' in L and 'login:site' in L and pg.url == app + '/auth/console', 'whole-site pages need their own session (a separate login), not the admin one', L)
            await ctx.close()
            print('4. the shared cookie, replaced by a player page while the console is open (observed live: the console kept working)')
            W, ctx, pg = await new_world()
            await pg.goto(app + '/admin'); await pg.click('a.btn[href="/auth/console"]'); await pg.wait_for_selector('form[action="/auth/login"] button[type=submit]')
            await pg.click('form[action="/auth/login"] button[type=submit]'); await until(pg, "location.pathname === '/admin'", 25); await until(pg, READY, 20)
            check(await pg.locator('a.signout[href="/index.html#settings"]').count() == 1, 'L2: the account menu links to the player site sign out')
            other = await ctx.new_page(); await other.goto(app + '/')     # a whole-site address the worker answers (static files never reach it here)
            check((await cookies(ctx)).get('CF_Authorization') == 'site', 'the player page replaced the one cookie', await cookies(ctx))
            reload_js = "document.getElementById('reload').click()"
            await pg.evaluate(reload_js); await pg.wait_for_timeout(1500)
            check('passkey' in (await pg.inner_text('#main')).lower() and await pg.locator('#main a.btnlink').count() == 0, 'the console still reaches its server', await pg.inner_text('#main'))
            await ctx.close()

            print('5. L1: the admin sign in is gone while the console is open')
            for how, act in (('Reload', reload_js), ('a passkey button', "(document.getElementById('waGo') || document.getElementById('waEnroll')).click()")):
                W, ctx, pg = await new_world()
                await pg.goto(app + '/admin'); await pg.click('a.btn[href="/auth/console"]'); await pg.wait_for_selector('form[action="/auth/login"] button[type=submit]')
                await pg.click('form[action="/auth/login"] button[type=submit]'); await until(pg, "location.pathname === '/admin'", 25); await until(pg, READY, 20)
                if how != 'Reload' and await pg.locator('#waCode').count(): await pg.fill('#waCode', info['enrollCode'])
                await ctx.clear_cookies(name='EDGE_admin')
                await pg.evaluate("window.__csp.length = 0")
                await pg.evaluate(act)
                await until(pg, "!!document.querySelector('#main a.btnlink')", 15)
                seen = []
                pg.on('request', lambda q: seen.append(q.url) if q.url.startswith(app) else None)
                await pg.wait_for_timeout(5000)
                txt = await pg.inner_text('#main')
                check(await pg.locator('#main a').count() == 1 and await pg.locator('#main a').get_attribute('href') == '/admin' and await pg.locator('#main button').count() == 0, how + ': one fixed link back to /admin, nothing else to press', txt)
                check('Failed to fetch' not in await pg.inner_text('body') and 'Cloudflare Access' in txt, how + ': a plain message, never "Failed to fetch"', txt)
                check(seen == [] and pg.url.startswith(app + '/admin'), how + ': no request and no navigation on its own', seen)
                check(await pg.evaluate('window.__csp.length') == 0, how + ': no content security policy violation', await pg.evaluate('window.__csp'))
                await pg.click('#main a.btnlink'); await until(pg, "document.body.innerText.includes('passkey')", 20)
                check(pg.url == app + '/admin', how + ': the link signs in again and returns to the console', pg.url)
                await ctx.close()
            await b.close()
    finally:
        try: srv.stdin.close()
        except Exception: pass
        srv.kill()
    print('errors', errs)
asyncio.run(main())
