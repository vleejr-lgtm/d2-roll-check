# The private admin dashboard (05I checkpoint 3) in a real browser against the local worker (bundled, in workerd):
# closed to signed out people and to a Bungie sign-in alone, then the mocked Cloudflare Access token, then a passkey
# (Chromium's virtual authenticator as a USB security key: enrolled with the one-time code, then the step-up), published data shown and
# escaped, unavailable data labelled, one action kept in D1, strict content security policy, desktop and mobile.
# Sanitized fixtures; every host but localhost and the Bungie stand in is unresolvable or mocked.
import json, re, asyncio, subprocess, os, datetime, time
from playwright.async_api import async_playwright
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from admin_view import all_text, view, VIEWS
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
OUT = os.path.join(HERE, 'out')
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:600]))
    if not c: errs.append(m)
now = datetime.datetime.now(datetime.timezone.utc)
def ago(h): return (now - datetime.timedelta(hours=h)).strftime('%Y-%m-%dT%H:%M:%SZ')
EVIL = '<img src=x onerror="window.__pwned=1">'
VER = '20261201-0600-abc123'
FILES = {
  'intel-data/intel/state.json': {"lastSuccess": ago(30), "everyHours": 6, "stale": ["old-list"], "sources": {
      "voltron": {"name": "Community list", "type": "wishlist", "curator": "Several", "enabled": True, "license": {"ok": True, "name": "MIT"}, "status": "updated", "validation": "passed", "lastSuccess": ago(2), "lastAttempt": ago(2), "version": "0123456789abcdef", "lines": 1200, "trust": 0.8, "activities": ["pve", "pvp"]},
      "old-list": {"name": "Old list " + EVIL, "enabled": True, "license": {"ok": True}, "status": "failed", "note": EVIL, "lastSuccess": ago(200), "errors": [{"at": ago(3), "status": "failed", "note": "HTTP 500 " + EVIL}]},
      "clarity": {"name": "Clarity", "enabled": False, "authorization": "permission-required", "license": {"ok": False}, "status": "skipped"}}},
  'intel-data/intel/history.json': [{"at": ago(2), "ok": True, "published": True, "recs": 900, "newWeapons": 2, "changed": 3, "note": ""}, {"at": ago(8), "ok": False, "note": "Not published " + EVIL}],
  'intel-data/intel/changes.json': {"fresh": [{"h": "1", "n": "Test Cannon " + EVIL, "t": "Hand Cannon", "at": ago(5), "st": "provisional", "top": "A + B"}], "changes": [{"h": "2", "n": "Sample Bow", "at": ago(6), "after": "C + D", "before": "E + F", "why": "Picks changed"}]},
  'intel-data/intel/review.json': {"open": [{"h": "55", "mech": "m1", "n": "Reworked Perk", "kind": "perk", "weapons": 4, "at": ago(20), "why": "Bungie changed this perk's description. " + EVIL}],
      "notes": [{"id": "blt1", "title": "Destiny 2 Update 9.8.0 " + EVIL, "link": "https://www.bungie.net/7/en/News/article/one", "at": ago(30), "status": "to review"},
                {"id": "blt2", "title": "Destiny 2 Hotfix with a foreign link", "link": "https://evil.example/x", "at": ago(31), "status": "to review"},
                {"id": "blt3", "title": "Marathon Update 1.2", "link": "https://www.bungie.net/7/en/News/article/two", "at": ago(32), "status": "excluded", "reason": "Marathon article"}]},
  'intel-data/intel/latest.json': {"version": VER, "file": "v/" + VER + "/intel.json"},
  'intel-data/intel/v/' + VER + '/intel.json': {"version": VER, "manifest": "230000.26.11.30.0000", "engine": {"v": "2.0", "mech": "m1", "rules": "r1"}, "counts": {"weapons": 812, "recs": 900, "provisional": 1},
      "w": {"1": {"n": "Test Cannon", "t": "Hand Cannon", "st": "provisional", "prov": {"p": {"pve": [{"an": "A", "bn": "B"}]}}}}},
  'ops-data/ops/status.json': {"at": ago(3), "overall": "maintenance", "label": "Maintenance required", "versions": {"app": "f4c39c84", "main": "f4c39c84", "engine": "2.0", "mechanics": "m1", "rules": "r1", "manifest": "230000.26.11.30.0000", "bungieManifest": "230001.26.12.01.0000"},
      "sync": {"lastSuccess": ago(30)}, "next": {"sync": ago(-3)}, "regression": {"suites": {"engine": True}},
      "components": [{"name": "Website", "label": "Operational", "status": "operational", "summary": "Answers"}, {"name": "Roll data", "label": "Stale", "status": "stale", "origin": "external", "summary": "Old " + EVIL}],
      "maintenance": [{"affected": "Roll data", "severity": "warning", "detected": ago(40), "recovery": 1, "problem": "The sync is overdue", "action": "Run the workflow", "issue": 12, "prompt": "PROMPT-TEXT", "report": "REPORT-TEXT", "id": "intel"}],
      "incidents": [{"id": "x", "component": "Discord", "label": "Degraded", "status": "degraded", "severity": "warning", "firstSeen": ago(10), "count": 2, "summary": "Webhook slow", "cause": "unknown", "certain": False}],
      "resolved": [{"component": "Manifest", "resolvedAt": ago(50), "summary": "Back to normal"}], "recovery": [{"what": "Started a sync", "ok": True, "at": ago(9)}],
      "changes": {"review": [{"what": "A perk changed"}], "validation": [], "supported": []}, "actions": {"sync": {"last": [{"created": ago(9), "event": "schedule", "conclusion": "success"}]}, "pages": []}, "notifications": {"recent": []}}}

async def until(pg, expr, timeout=20):
    for _ in range(int(timeout * 10)):
        try:
            if await pg.evaluate(expr): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    raise AssertionError('timed out waiting for ' + expr)

async def main():
    os.makedirs(OUT, exist_ok=True)
    srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site', '--admin'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
    def ask(cmd):
        srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
    try:
        line = srv.stdout.readline()
        if not line.startswith('{'):
            check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
        info = json.loads(line); app = info['origin']
        args = ['--host-resolver-rules=MAP www.bungie.net 127.0.0.1:%d, MAP * ~NOTFOUND, EXCLUDE localhost' % info['bungiePort']]
        async with async_playwright() as p:
            b = await p.chromium.launch(args=args)
            csp, pageerrors, raw_headers = [], [], []
            published = {'on': True}
            ctx = await b.new_context(ignore_https_errors=True, viewport={'width': 1440, 'height': 900})
            await ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=app)
            await ctx.add_init_script("window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));")
            async def bungie(rt):
                u = rt.request.url; hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
                if u.endswith(('.png', '.jpg')): return await rt.fulfill(body=b'')
                return await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {}}), headers=hdr)
            async def raw(rt):
                u = rt.request.url; raw_headers.append(rt.request.headers)
                key = u.split('/vleejr-lgtm/d2-roll-check/')[-1].split('?')[0]
                if published['on'] and key in FILES: return await rt.fulfill(body=json.dumps(FILES[key]), headers={"access-control-allow-origin": "*", "content-type": "text/plain"})
                return await rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"})
            await ctx.route('https://www.bungie.net/Platform/**', bungie)
            await ctx.route('https://www.bungie.net/common/**', bungie)
            await ctx.route('https://raw.githubusercontent.com/**', raw)
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e: pageerrors.append(str(e)))
            pg.on('console', lambda m: csp.append(m.text) if 'Content Security Policy' in m.text else None)

            print('1. closed without a session and without the second factor')
            r = await pg.goto(app + '/admin')
            check(r.status == 401 and 'Command operations' not in await r.text(), 'signed out: 401, no page', r.status)
            # 05J: the same address in a browser shows a sign in page (never JSON); its button runs the app's own Bungie sign in and returns to /admin
            txt = await pg.inner_text('body')
            check('Sign in with Bungie' in txt and 'signin_required' not in txt and '{' not in txt, 'signed out: the browser shows a sign in page, not JSON')
            # 05J owner finding (Dec 3): the recovery page's button must really work in a browser. A real click, the browser's own Origin,
            # Bungie's authorize redirect, the callback and the return to /admin (the local Bungie stand in approves at once). Never replaced by a text check.
            posts, hops = [], []
            pg.on('request', lambda q: posts.append((q.method, q.url, q.headers.get('origin'))) if '/auth/login' in q.url else None)
            pg.on('request', lambda q: hops.append(q.url.split('?')[0]) if ('/en/OAuth/Authorize' in q.url or '/auth/callback' in q.url) else None)
            r0 = await pg.goto(app + '/admin')
            check('same-origin' in (r0.headers.get('referrer-policy') or ''), 'the recovery page sends Referrer-Policy: same-origin', r0.headers.get('referrer-policy'))
            check(await pg.locator('form').count() == 0 and await pg.locator('a.btn[href="/auth/console"]').count() == 1, '/admin points to /auth/console and posts nothing itself')
            await pg.click('a.btn[href="/auth/console"]')   # a top level GET, so Cloudflare Access can sign the person in to the whole site first
            await pg.wait_for_selector('form[action="/auth/login"] button[type=submit]')
            check(await pg.locator('form[action="/auth/login"] input[name="return"]').get_attribute('value') == '/admin', 'its sign in form returns to /admin')
            check('same-origin' in ((await pg.request.get(app + '/auth/console')).headers.get('referrer-policy') or ''), 'the form page sends Referrer-Policy: same-origin')
            await pg.click('form[action="/auth/login"] button[type=submit]')
            await until(pg, "location.pathname === '/admin' && !!document.body", 20)
            await pg.wait_for_load_state('load')
            check(len(posts) == 1 and posts[0][0] == 'POST' and posts[0][2] == app, 'the browser sent the exact Origin on the sign in POST (not null)', posts)
            check(any('/en/OAuth/Authorize' in h for h in hops) and any('/auth/callback' in h for h in hops), 'it went through the OAuth authorize redirect and the callback', hops)
            body0 = await pg.inner_text('body')
            check('origin_not_allowed' not in body0 and '"error"' not in body0, 'the browser did not land on a JSON error', body0[:120])
            check(pg.url == app + '/admin', 'and came back to /admin', pg.url)
            check('Refresh access' in body0 and 'Sign in with Bungie' not in body0, 'signed in with Bungie but no Access token: the Access refresh page, not the sign in page again', body0[:160])
            href = await pg.locator('a.btn').get_attribute('href')
            check(href == '/cdn-cgi/access/logout?returnTo=' + __import__('urllib.parse', fromlist=['quote']).quote(app + '/admin', safe=''), 'the refresh link goes to a fixed return address', href)
            await pg.goto(app + '/index.html')
            # the click above signed this browser in. The first page that sees it starts itself again once (cloudmode.js apply); writesEnabled is
            # only read by the page that stays, so waiting for it keeps that reload from running into the next step
            await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && D2RC_CLOUD.session.writesEnabled !== undefined')
            r = await pg.goto(app + '/admin')
            txt = await r.text(); check(r.status == 403 and 'Command operations' not in txt and 'access_required' not in txt and '"error"' not in txt and 'Refresh access' in txt and 'access_' not in txt, 'a Bungie sign-in alone: the Access refresh page (no JSON, no reason code)', r.status)

            print('2. Access, then a passkey')
            await ctx.set_extra_http_headers({'Cf-Access-Jwt-Assertion': ask('access')['token']})
            cdp = await ctx.new_cdp_session(pg)
            await cdp.send('WebAuthn.enable')
            await cdp.send('WebAuthn.addVirtualAuthenticator', {'options': {'protocol': 'ctap2', 'transport': 'usb', 'hasResidentKey': True, 'hasUserVerification': True, 'isUserVerified': True}})
            r = await pg.goto(app + '/admin')
            check(r.status == 200, 'the dashboard shell loads', r.status)
            # 05J canonical address: /admin/ and tracking or build parameters land on exactly /admin in the browser (real Worker)
            for src, want in (('/admin/', '/admin'), ('/admin/?utm_source=newsletter&v=1a2b3c4d', '/admin'), ('/admin?fbclid=1&utm_medium=x', '/admin')):
                rr = await pg.goto(app + src)
                check(rr.status == 200 and pg.url == app + want, '%s loads at exactly %s' % (src, want), pg.url)
            await pg.goto(app + '/admin')
            # 05J staging preparation: the console's hero artwork is served through the admin gate from the Worker's static assets (never a whole-site path), allowed by the admin CSP (img-src 'self')
            hero = await pg.request.get(app + '/admin/art/d2cc-guardians.webp')
            check(hero.status == 200 and 'image/webp' in hero.headers.get('content-type', '') and len(await hero.body()) > 50000, 'hero asset is served as image/webp', [hero.status, hero.headers.get('content-type')])
            css = await (await pg.request.get(app + '/admin/app.css')).text()
            check('/admin/art/d2cc-guardians.webp' in css, 'the console stylesheet references the same-origin hero asset')
            check("img-src 'self'" in (r.headers.get('content-security-policy') or ''), "the admin page CSP allows same-origin images only: img-src 'self'")
            check(await pg.evaluate("new Promise(res => { const i = new Image(); i.onload = () => res(i.naturalWidth); i.onerror = () => res(0); i.src = '/admin/art/d2cc-guardians.webp'; })") > 1000, 'the browser decodes the hero image under that CSP')
            await until(pg, "!!document.getElementById('waEnroll')")
            check(await pg.evaluate("/Set up your first passkey/.test(document.getElementById('main').innerText) && /phone passkey/.test(document.getElementById('main').innerText) && document.querySelectorAll('main details').length === 0"), 'no data before a passkey: the first passkey setup is shown, phones and security keys first')
            check(ask("sql SELECT COUNT(*) AS n FROM admin_wa_credentials") == [{'n': 0}], 'nothing enrolled yet')
            await pg.fill('#waCode', 'wa1.e.100.localhost.' + str(int(datetime.datetime.now().timestamp()) + 1800) + '.' + 'A' * 43)
            await pg.click('#waEnroll')
            await until(pg, "/not valid here/.test(document.getElementById('notice').textContent)")
            check(await pg.evaluate("document.getElementById('waCode').value === ''") and ask("sql SELECT COUNT(*) AS n FROM admin_wa_credentials") == [{'n': 0}], 'a wrong code: refused, nothing stored, the field emptied')
            await pg.fill('#waCode', info['enrollCode']); await pg.fill('#waNick', 'YubiKey')
            await pg.click('#waEnroll')
            await until(pg, "!!document.getElementById('waGo')")
            check(await pg.evaluate("document.getElementById('waCode') === null && !JSON.stringify(localStorage).includes('wa1.') && !JSON.stringify(sessionStorage).includes('wa1.') && !location.href.includes('wa1.')"), 'enrolled; the code is in no field, storage or URL')
            rows = ask("sql SELECT nickname, alg, backup_eligible, revoked_at FROM admin_wa_credentials")
            check(len(rows) == 1 and rows[0]['nickname'] == 'YubiKey' and rows[0]['alg'] == -7 and rows[0]['revoked_at'] is None, 'one ES256 security key stored, verified inside workerd', rows)
            ask("sql INSERT INTO events (at, type, actor, outcome) SELECT (SELECT MAX(at) FROM events) - 86400000, 'sync_requests', '-', o FROM (SELECT 'old 37' AS o UNION ALL SELECT 'old 2' UNION ALL SELECT 'current 20 or more') RETURNING n")
            await pg.click('#waGo')
            await until(pg, "!!document.querySelector('main .view') && !document.getElementById('notice').textContent")
            text, links = await all_text(pg)
            for want in ['Community list', 'Permission required', 'No good sync', 'Stale sources', 'Test Cannon', 'not community picks', 'Sample Bow', 'Maintenance required', 'Roll data', 'Outside service', 'The sync is overdue', 'Active incidents', 'Webhook slow', 'Resolved incidents', 'Started a sync', 'A perk changed', 'GitHub Actions', 'Recent syncs', 'Active sign-ins', 'Worker request and CPU metrics', 'Unavailable', 'Reworked Perk', 'Set aside by the watcher', 'Marathon article', 'Bungie has a newer one', 'Security events']:
                if want.lower() not in text.lower(): check(False, 'shows ' + want)
            check(True, 'sources, review list, intelligence, operations, server totals and security events are shown')
            await view(pg, 'sync'); s = await pg.evaluate("document.getElementById('v-sync').innerText"); check('37 + 2' in s and '20 or more' in s and 'Requests, not people, devices or tabs' in s, 'sync requests of old and current pages, a late count beside the first, and what they are not', s[-600:])
            if os.environ.get('SHOTS'): await pg.screenshot(path=os.path.join(str(OUT), 'admin_sync.png'))
            for n in ('events', 'audit'): await view(pg, n); check('sync_requests' not in await pg.evaluate("document.getElementById('v-%s').innerText" % n), 'they are not among the security events: ' + n)
            check(await pg.evaluate("!window.__pwned && document.querySelectorAll('main img').length === 0") and 'onerror' in text, 'published text with markup is shown as text')
            # 05J: links collected from every view's main area (#/view navigation links are not outbound links)
            # 05J: plus the fixed provider management pages in the Credentials section (static, no query or fragment); published data still cannot add a link
            OK_LINKS = ('https://www.bungie.net/', 'https://github.com/vleejr-lgtm/d2-roll-check', 'https://dash.cloudflare.com/', 'https://github.com/settings/tokens', 'https://discord.com/developers/applications')
            check(all(l.startswith(OK_LINKS) for l in links) and all('?' not in l and '#' not in l for l in links if not l.startswith('https://github.com/vleejr-lgtm/d2-roll-check')), 'links go only to bungie.net, the repository and the fixed provider pages', links)
            check(raw_headers and not any('cookie' in h or 'x-d2rc-csrf' in h for h in raw_headers), 'no cookie or CSRF token goes to the public data host')
            # the fake Bungie's tokens are AT- or RT- and 48 hex digits; the keyed account hash shown here is random and can hold "RT-" by itself
            shown = await pg.evaluate('document.body.innerText')
            leak = r'101001|[AR]T-[0-9a-f]{12}'
            check(re.search(leak, 'AT-' + 'a1' * 24) and not re.search(leak, shown), 'no account id or token on the page')
            await pg.screenshot(path=os.path.join(OUT, 'cloud_admin_desktop.png'), full_page=True)

            print('3. the one action')
            row = '.item[data-id="news:blt1"]'
            await view(pg, 'attention')
            before = await pg.evaluate("document.querySelector('#v-attention h3').textContent")
            await pg.click(row + ' button')
            await until(pg, "/Waiting \\(2\\)/.test(document.getElementById('v-attention').textContent) && /Handled \\(1\\)/.test(document.getElementById('v-attention').textContent)")
            check('Waiting (3)' in before, 'three items waited', before)
            rows = ask("sql SELECT item_id, state, actor FROM admin_reviews")
            check(len(rows) == 1 and rows[0]['item_id'] == 'news:blt1' and rows[0]['state'] == 'acknowledged' and rows[0]['actor'] != '100', 'kept in the database with a keyed actor', rows)
            await ctx.set_extra_http_headers({'Cf-Access-Jwt-Assertion': ask('access')['token']})
            await pg.reload()
            await until(pg, "/Handled \\(1\\)/.test((document.getElementById('v-attention') || {}).textContent || '')")
            await pg.click(row + ' button')
            await until(pg, "/Waiting \\(3\\)/.test(document.getElementById('v-attention').textContent)")
            check(ask("sql SELECT state FROM admin_reviews") == [{'state': 'open'}], 'reopened')
            await view(pg, 'incidents')
            await pg.click('[data-copy="prompt:0"]')
            await view(pg, 'attention')
            await until(pg, "document.getElementById('notice').textContent === 'Copied'")
            check(await pg.evaluate('navigator.clipboard.readText()') == 'PROMPT-TEXT', 'the maintenance prompt is copied')

            print('3b. write control: off, open for the owner, open for all, off again')
            await view(pg, 'workers')
            card = "document.getElementById('v-workers').innerText"
            mode = lambda: ask("sql SELECT allow FROM game_changes WHERE owner = '*'")
            saw = []; on_dialog = lambda d: (saw.append(d.message), asyncio.ensure_future(d.dismiss() if len(saw) == 1 else d.accept())); pg.on('dialog', on_dialog)
            await pg.click('[data-writes="owner"]'); await asyncio.sleep(0.5)
            check(mode() == [{'allow': 3}] and len(saw) == 1, 'opening asks first; saying no changes nothing', (mode(), saw))
            await pg.click('[data-writes="off"]')
            await until(pg, "/Changes in the game: Off/.test(%s)" % card)
            check(mode() == [{'allow': 0}] and len(saw) == 1, 'off is one press, without a question', mode())
            await pg.click('[data-writes="owner"]'); await until(pg, "/Owner only/.test(document.querySelector('#v-workers .tag').textContent)")
            check(mode() == [{'allow': 2}], 'owner only', mode())
            await pg.click('[data-writes="everyone"]'); await until(pg, "/Everyone/.test(document.querySelector('#v-workers .tag').textContent)")
            check(mode() == [{'allow': 3}] and len(saw) == 3, 'everyone, asked again', (mode(), saw))
            text = await pg.evaluate(card)
            check('Unfinished changes' in text and 'not cancelled' in text and 'Metrics' in text, 'it says what off does not stop and where CPU failures are counted', text[:600])
            ask("sql INSERT INTO action_ops (owner, op_id, op, outcome, at) VALUES ('100:100001', 'stopped-change-000001', 'equipItem', 'pending', %d)" % (int(time.time() * 1000) - 600000))
            await pg.reload(); await until(pg, "!!document.querySelector('[data-checked]')")
            await pg.click('[data-writes="off"]'); await until(pg, "/Changes in the game: Off/.test(%s)" % card)
            check(await pg.evaluate("!!document.querySelector('[data-checked]')"), 'turning changes off keeps the warning about the unfinished change')
            await view(pg, 'attention'); check('never finished' in await pg.evaluate("document.getElementById('v-attention').innerText"), 'it is listed under Needs Attention too')
            await view(pg, 'workers'); await pg.click('[data-checked]'); await until(pg, "!document.querySelector('[data-checked]')")
            check(ask("sql SELECT COUNT(*) AS n FROM events WHERE type = 'write_checked'") == [{'n': 1}] and len(saw) == 4 and mode() == [{'allow': 0}], '"I checked these" asks first, is recorded and leaves the switch', (saw, mode()))
            await pg.click('[data-writes="everyone"]'); await until(pg, "/Everyone/.test(document.querySelector('#v-workers .tag').textContent)")
            if os.environ.get('SHOTS'): await pg.screenshot(path=os.path.join(str(OUT), 'admin_writes.png'))
            await pg.set_viewport_size({'width': 390, 'height': 800}); await view(pg, 'workers'); await asyncio.sleep(1)
            check(await pg.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth && [...document.querySelectorAll('.writes button')].every(b => b.getBoundingClientRect().right <= innerWidth)"), 'the three buttons fit a phone')
            if os.environ.get('SHOTS'): await pg.screenshot(path=os.path.join(str(OUT), 'admin_writes_mobile.png'))
            await pg.set_viewport_size({'width': 1440, 'height': 900}); pg.remove_listener('dialog', on_dialog)
            await view(pg, 'attention')

            print('4. the second factor lapses, and nothing published')
            await ctx.set_extra_http_headers({'Cf-Access-Jwt-Assertion': 'x.y.z'})
            await pg.click(row + ' button')
            await until(pg, "document.getElementById('who').textContent === 'No access'")
            check('Cloudflare Access' in await pg.evaluate("document.getElementById('main').innerText"), 'the page closes and says why')
            check(ask("sql SELECT state FROM admin_reviews") == [{'state': 'open'}], 'the refused action changed nothing')
            published['on'] = False
            await ctx.set_extra_http_headers({'Cf-Access-Jwt-Assertion': ask('access')['token']})
            await pg.reload()
            await until(pg, "!!document.querySelector('main .view') && !document.getElementById('notice').textContent")
            text, _l = await all_text(pg)
            check('could not be read' in text and 'published no status' in text and 'Active sign-ins' in text, 'missing data is labelled unavailable; server totals still show')

            print('4b. the passkey list, and ending the step-up')
            await view(pg, 'passkeys')
            ptext = await pg.evaluate("document.getElementById('v-passkeys').innerText")
            check('YubiKey' in ptext and 'Device bound' in ptext and 'Add a second one' in ptext and await pg.evaluate("document.querySelector('[data-waremove]').disabled"), 'the passkey list: kind shown, removing the only one is not offered, a second one is suggested', ptext[:300])
            pg.once('dialog', lambda d: asyncio.ensure_future(d.accept()))
            await pg.click('#waEnd')
            await until(pg, "!!document.getElementById('waGo')")
            check(ask("sql SELECT COUNT(*) AS n FROM sessions WHERE wa_at IS NOT NULL") == [{'n': 0}], 'End passkey sessions: no session keeps a step-up')
            await pg.click('#waGo')
            await until(pg, "!!document.querySelector('main .view') && !document.getElementById('notice').textContent")

            print('5. mobile and keyboard')
            published['on'] = True
            await pg.set_viewport_size({'width': 390, 'height': 800})
            await pg.reload()
            await until(pg, "!!document.querySelector('main .view') && !document.getElementById('notice').textContent")
            over = 0
            for n in VIEWS:
                await view(pg, n)
                over = max(over, await pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"))
            check(over <= 0, 'no sideways page scroll on a phone in any view', over)
            await view(pg, 'home')
            await pg.screenshot(path=os.path.join(OUT, 'cloud_admin_mobile.png'), full_page=True)
            await pg.focus('#burger'); await pg.keyboard.press('Enter')
            check(await pg.evaluate("document.body.classList.contains('nav-open') && !!document.activeElement.closest('#navlist')"), 'the navigation drawer opens from the keyboard and takes focus')
            await pg.keyboard.press('Escape')
            check(await pg.evaluate("!document.body.classList.contains('nav-open') && document.activeElement.id === 'burger'"), 'Escape closes it and returns focus to the menu button')
            got = await pg.evaluate('window.__csp || []')
            check(not got and not csp, 'no content security policy violation', [got, csp])
            check(not pageerrors, 'no script error', pageerrors)
            await b.close()
    finally:
        try: srv.stdin.close(); srv.wait(timeout=20)
        except Exception: srv.kill()

asyncio.run(main())
print('errors', errs)
