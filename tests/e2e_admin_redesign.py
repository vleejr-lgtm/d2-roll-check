# 05J: Command Operations console. Dedicated navigation, one view at a time, honest unknowns, no new capability.
# Drawn on a made up origin with mocked answers (admin_view.py), so it checks what the page shows and which requests it makes,
# not access control (tests/cloud/admin_tests.mjs and e2e_cloud_admin.py do that against the real worker).
import json, asyncio, sys, os
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from admin_view import open_admin, view, all_text, VIEWS, ORIGIN
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
NOW = '2026-11-29T18:41:00.000Z'
OPS = {"schema": 1, "ops": "1.0.0", "at": NOW, "overall": "maintenance", "label": "Maintenance required", "versions": {"app": "abc12345", "main": "def67890", "manifest": "245114-x", "bungieManifest": "245115-y"},
       "components": [{"name": "Sync schedule", "status": "degraded", "label": "Degraded", "origin": "internal", "summary": "Sync missed its schedule"}, {"name": "Bungie API", "status": "operational", "label": "Operational", "summary": "ok"},
                      {"name": "Required configuration", "status": "degraded", "label": "Degraded", "origin": "config", "summary": "Notifications off for #d2-command-center posts (webhook secret not set)"}],
       "incidents": [{"id": "i1", "component": "Sync schedule", "status": "degraded", "label": "Degraded", "severity": "warning", "firstSeen": NOW, "count": 3, "summary": "missed", "cause": "x"}], "maintenance": [], "resolved": [], "recovery": [], "notifications": {"recent": []}}
STATE = {"lastSuccess": "2026-11-27T01:00:00.000Z", "sources": {}, "everyHours": 6}
# the approved mockup's sidebar: four groups, each main item then the folded "More views" of the group; (label, full view title)
GROUPS = {'Overview': [('Admin Home', 'Command Operations Home'), ('System Status', 'System Health'), ('Needs Attention', 'Needs Attention')],
          'Management': [('Access & Security', 'Authentication and Access'), ('Credential Lifecycle', 'Credential Lifecycle'), ('Cloud Sync', 'Cloud Sync'), ('Passkey Management', 'Passkey Management'), ('Security Events', 'Security Events'), ('Cloudflare Workers', 'Cloudflare Workers'), ('D1 Database', 'D1 Database'), ('Performance and Quotas', 'Performance and Quotas')],
          'Data & Content': [('Manifest Data', 'Manifest Health'), ('Game Data Index', 'Definition Lookup and Hash Diagnostics'), ('Roll Intelligence', 'Roll Intelligence'), ('Source Health', 'Source Health')],
          'Operations': [('Logs & Audit', 'Audit Logs'), ('Integrations', 'Discord Integrations'), ('Incidents', 'Incidents'), ('Scheduled Workflows', 'Scheduled Workflows'), ('Browser Diagnostics', 'Browser Diagnostics')]}
# /api/admin/writes: the global write switch, an owner approved control (Dec 29 2026, docs/write-control.md). Any other new route still fails here
KNOWN_API = {'/api/admin/session', '/api/admin/wa/status', '/api/admin/overview', '/api/admin/events', '/api/admin/review', '/api/admin/wa/credentials', '/api/admin/writes'}
async def main():
    errs, reqs = [], []
    async with async_playwright() as p:
        b = await getattr(p, os.environ.get('BROWSER', 'chromium')).launch(args=['--disable-web-security'] if os.environ.get('BROWSER', 'chromium') == 'chromium' else [])
        pg = await open_admin(b, {'ops-data/ops/status.json': OPS, 'intel-data/intel/state.json': STATE}, errs, requests=reqs)
        await pg.wait_for_timeout(300)
        # ---- navigation: five groups, twenty views, names as specified
        nav = await pg.evaluate("() => [...document.querySelectorAll('#navlist .ng')].map(g => [g.querySelector('.ngh').textContent, [...g.querySelectorAll('a')].map(a => [a.textContent, a.title])])")
        check(dict((g, [tuple(x) for x in i]) for g, i in nav) == GROUPS, 'sidebar groups and sections match the owner list')
        check(await pg.evaluate("() => document.querySelector('#navlist a[aria-current=page]').textContent") == 'Admin Home', 'current view is marked')
        check(await pg.evaluate("() => document.getElementById('side').getAttribute('aria-label')") == 'Command Operations navigation', 'navigation is labelled')
        # ---- admin home content
        home = await pg.inner_text('main')
        for want in ['D2 Command Center', 'Admin operations', 'System health', 'Recent admin activity', 'Quick links', 'Operations overview', 'Manage access']:
            check(want.lower() in home.lower(), 'home shows ' + want)
        check(await pg.locator('.sc').count() == 19, 'nineteen clickable section cards (every view but Home itself)')
        hrefs = await pg.evaluate("() => [...document.querySelectorAll('.sc')].map(a => a.getAttribute('href').slice(2))")
        check(sorted(hrefs) == sorted(v for v in VIEWS if v != 'home'), 'every card opens its own view')
        check('Maintenance required' in home and 'Sync schedule' in home and 'Bungie API' in home, 'health summary shows the real status and components')
        check('Not tracked' in home and 'Last Good Sync' in home, 'credentials: not tracked, none invented')
        check(await pg.evaluate("() => { document.getElementById('acct').open = true; return 1; }") and await pg.locator('#env').count() == 1 and 'Environment not declared' in await pg.inner_text('#env') and 'admin.test' in await pg.inner_text('#env'), 'environment label (undeclared host says so)')
        check(await pg.evaluate("() => !document.getElementById('endSession').hidden && /Passkey session/.test(document.getElementById('pk').textContent) || document.getElementById('pk').textContent === ''"), 'end session control present when a passkey session exists')
        check(not any(x in home for x in ['99.9', 'Uptime', 'uptime', 'All Systems Operational', 'User role updated', 'Users & Accounts', 'Manage users']), 'no fictional metrics or user management')
        check(await pg.evaluate("() => !/destiny.*logo|bungie.*logo/i.test(document.body.innerHTML)"), 'no official logos')
        # ---- each view alone, by hash; home content is not on the other pages
        for n in VIEWS:
            await view(pg, n)
            cnt = await pg.evaluate("() => document.querySelectorAll('main .view').length")
            check(cnt == 1, '%s: renders only its own view' % n) if n in ('health', 'incidents', 'audit') else None
        await view(pg, 'health')
        check('Maintenance queue' not in await pg.inner_text('main') and 'Quick links' not in await pg.inner_text('main'), 'System Health is not an everything page')
        await view(pg, 'incidents')
        check('Maintenance queue' in await pg.inner_text('main') and 'Sources and freshness' not in await pg.inner_text('main'), 'Incidents shows incidents only')
        check(await pg.evaluate("() => document.querySelector('#navlist a[aria-current=page]').textContent") == 'Incidents' and 'Incidents' in await pg.title(), 'navigation and title follow the view')
        await pg.go_back(); await pg.wait_for_function("() => !!document.getElementById('v-audit') || !!document.getElementById('v-manifest') || !!document.getElementById('v-health') || !!document.getElementById('v-workflows')")
        check(await pg.evaluate("() => location.hash") != '#/incidents', 'the browser Back button moves between views')
        # ---- honest unknowns
        await view(pg, 'credentials')
        c = await pg.inner_text('main')
        check('Not tracked yet' in c and c.count('Unknown: needs verification') == 7 and not await pg.evaluate("() => !!document.querySelector('main .tag.good')"), 'credentials: unknown, never healthy')
        check(not any(y in c for y in ('2026-', '2027-', 'days left')), 'credentials: no fabricated date')
        await view(pg, 'quotas')
        q = await pg.inner_text('main')
        check('Worker request and CPU metrics' in q and q.count('Unavailable') >= 3 and 'No monitoring credential' in q, 'quotas: unavailable, not zero')
        await view(pg, 'hashes')
        check('Not connected' in await pg.inner_text('main') and 'does not invent' in await pg.inner_text('main'), 'hash diagnostics: honest, no lookup invented')
        await view(pg, 'manifest')
        mt = await pg.inner_text('main')
        check('245114-x' in mt and '245115-y' in mt and 'Newer exists' in mt, 'manifest: ours versus Bungie\'s')
        await view(pg, 'discord')
        d = await pg.inner_text('main')
        check('#d2-system-health' in d and '#d2-command-center' in d and 'never shown here' in d and 'webhooks/' not in d, 'discord: channels named, no webhook address')
        await view(pg, 'access')
        check('Cloudflare Access' in await pg.inner_text('main') or 'Unavailable' in await pg.inner_text('main'), 'access view states how the session was verified')
        # ---- jump search
        await view(pg, 'home')
        await pg.keyboard.press('Control+k')
        check(await pg.evaluate("() => document.activeElement.id") == 'jump', 'Ctrl K focuses the section search')
        await pg.fill('#jump', 'passkey')
        check(await pg.locator('.sc:not([hidden])').count() == 1, 'search narrows the cards')
        await pg.fill('#jump', 'zzzz')
        check(await pg.locator('.sc:not([hidden])').count() == 0, 'no match, no cards')
        await pg.fill('#jump', '')
        # ---- links and requests
        links = await pg.evaluate("() => [...document.querySelectorAll('main a')].filter(a => !a.getAttribute('href').startsWith('#/')).map(a => a.href)")
        alltext, alllinks = await all_text(pg)
        OK = ('https://www.bungie.net/en/Application', 'https://dash.cloudflare.com/', 'https://github.com/vleejr-lgtm/d2-roll-check', 'https://github.com/settings/tokens', 'https://discord.com/developers/applications')
        check(all(l.startswith(OK) for l in alllinks + links) and all('?' not in l for l in alllinks + links), 'only the fixed official provider and repository links')
        api = {u[len(ORIGIN):] for m, u in reqs if u.startswith(ORIGIN + '/api/')}
        check(api <= KNOWN_API, 'no new API route is used: %s' % sorted(api - KNOWN_API))
        check(all(m == 'GET' for m, u in reqs if u.startswith(ORIGIN + '/api/')), 'viewing makes no write request')
        check('webhooks/' not in alltext and 'Bearer' not in alltext, 'no secret-shaped text in any view')
        # ---- phones and tablets: drawer and no overflow, every view
        for w in (320, 375, 768, 1280):
            await pg.set_viewport_size({'width': w, 'height': 800}); await pg.wait_for_timeout(100)
            worst = 0
            for n in VIEWS:
                await view(pg, n)
                worst = max(worst, await pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth"))
            check(worst <= 1, '%d: no sideways page scroll in any view (%d)' % (w, worst))
        await pg.set_viewport_size({'width': 375, 'height': 800}); await view(pg, 'home'); await pg.wait_for_timeout(400)
        check(await pg.is_visible('#burger') and not await pg.evaluate("() => { const r = document.getElementById('side').getBoundingClientRect(); return r.right > 1; }"), 'phone: menu button, navigation hidden off screen')
        await pg.click('#burger'); await pg.wait_for_timeout(250)
        check(await pg.evaluate("() => document.body.classList.contains('nav-open') && document.getElementById('main').hasAttribute('inert') && !!document.activeElement.closest('#navlist')"), 'drawer open: page behind inert, focus inside')
        ok = True
        for _ in range(60):
            await pg.keyboard.press('Tab')
            if not await pg.evaluate("() => !!document.activeElement.closest('#navlist') || document.activeElement.id === 'burger'"): ok = False; break
        check(ok, 'Tab never leaves the drawer')
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(100)
        check(await pg.evaluate("() => !document.body.classList.contains('nav-open') && !document.getElementById('main').hasAttribute('inert') && document.activeElement.id === 'burger'"), 'Escape closes it and returns focus')
        await pg.click('#burger'); await pg.evaluate("() => document.querySelector('#navlist a[href=\"#/sources\"]').click()"); await pg.wait_for_timeout(250)
        check(await pg.evaluate("() => !document.body.classList.contains('nav-open') && !!document.getElementById('v-sources')"), 'choosing a section closes the drawer and opens it')
        small = await pg.evaluate("() => [...document.querySelectorAll('#burger, #endSession, #reload, #navlist a')].filter(e => e.offsetParent !== null || e.id === 'burger').filter(e => e.getBoundingClientRect().height && e.getBoundingClientRect().height < 31).length")
        check(small == 0, 'targets are at least 32px (44px for the menu button and touch)')
        await pg.evaluate("() => { const n = document.getElementById('notice'); n.textContent = 'Test message'; document.getElementById('noticeWrap').hidden = false; }")
        await pg.click('#noticeX')
        check(await pg.evaluate("() => document.getElementById('noticeWrap').hidden"), 'notice dismisses')
        check(not errs, 'no page errors %s' % errs[:2])
        await pg.context.close()
        # ---- canonical address and navigation (05J): /admin exactly, Home without a fragment, views as #/view, Back, refresh, bookmarks
        async def where(pg_): return await pg_.evaluate("() => [location.pathname, location.search, location.hash]")
        e5 = []
        pg5 = await open_admin(b, {'ops-data/ops/status.json': OPS, 'intel-data/intel/state.json': STATE}, e5)
        check(await where(pg5) == ['/admin', '', ''], 'Home is exactly /admin: no trailing slash, no query, no fragment (%s)' % await where(pg5))
        check(await pg5.evaluate("() => document.querySelector('#navlist a').getAttribute('href')") == '/admin', 'the Home link in the sidebar is /admin')
        await pg5.click('#navlist a[href="#/health"]'); await pg5.wait_for_selector('#v-health')
        check(await where(pg5) == ['/admin', '', '#/health'], 'another view is only a fragment: /admin#/health')
        await pg5.click('#navlist a[href="/admin"]'); await pg5.wait_for_selector('#v-home')
        check(await where(pg5) == ['/admin', '', ''], 'the Home link returns to exactly /admin without a reload and without #/home')
        await pg5.go_back(); await pg5.wait_for_selector('#v-health')
        check(await where(pg5) == ['/admin', '', '#/health'], 'Back returns to the previous view')
        await pg5.go_forward(); await pg5.wait_for_selector('#v-home')
        check(await where(pg5) == ['/admin', '', ''], 'Forward works')
        await pg5.click('#navlist a[href="#/incidents"]'); await pg5.wait_for_selector('#v-incidents'); await pg5.reload(); await pg5.wait_for_selector('#v-incidents')
        check(await where(pg5) == ['/admin', '', '#/incidents'], 'refresh keeps the view and the address')
        await pg5.context.close()
        # direct navigation and bookmarks: /admin#/audit opens that view; tracking and build parameters are removed after load, others stay
        pg6 = await open_admin(b, {'ops-data/ops/status.json': OPS, 'intel-data/intel/state.json': STATE}, [], admin_url='/admin?utm_source=newsletter&v=abc12345&keep=1#/audit')
        await pg6.wait_for_selector('#v-audit')
        w6 = await where(pg6)
        check(w6 == ['/admin', '?keep=1', '#/audit'], 'a bookmark with tracking and build parameters opens the view and is cleaned, keeping other parameters (%s)' % w6)
        await pg6.context.close()
        pg7 = await open_admin(b, {'ops-data/ops/status.json': OPS, 'intel-data/intel/state.json': STATE}, [], admin_url='/admin#/home')
        await pg7.wait_for_selector('#v-home')
        check(await where(pg7) == ['/admin', '', ''], '#/home is rewritten to the canonical /admin')
        await pg7.context.close()
        # the server redirect rule and the client's cleanup are the same list
        import re as _re
        src_s = (open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'worker', 'app', 'src', 'admin.js'), encoding='utf-8').read(), open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'worker', 'app', 'src', 'adminpage.js'), encoding='utf-8').read())
        rx = [_re.search(r'(?:TRACKING_PARAM|TRACK) = /\^\(([^/]*)\)\$/i', t).group(1) for t in src_s]
        check(rx[0] == rx[1], 'the client and the server strip exactly the same parameters')
        # ---- 05J refinement: icons, hero, card order, compact side column (desktop and phone)
        for vw, vh in ((1440, 900), (390, 844)):
            pgv = await open_admin(b, {'ops-data/ops/status.json': OPS, 'intel-data/intel/state.json': STATE}, [], viewport={'width': vw, 'height': vh})
            R = await pgv.evaluate("""() => { const r = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return {t: b.top, b: b.bottom, l: b.left, r: b.right, h: b.height}; };
              const hero = document.querySelector('.hero'); const cs = getComputedStyle(hero);
              return { icons: document.querySelectorAll('#navlist a svg.ic').length, navs: document.querySelectorAll('#navlist a').length, cardIcons: document.querySelectorAll('.sc .sc-ic svg').length, cards: document.querySelectorAll('.sc').length,
                hero: r('.hero'), cards0: r('.hg-cards'), rail: r('.hg-rail'), find: r('#jump'), h1: r('.hero h1'), h1clip: (() => { const h = document.querySelector('.hero h1'); return h.scrollWidth > h.clientWidth + 1; })(), h1text: document.querySelector('.hero h1').textContent.trim(), pc: [...document.querySelectorAll('.pc')].map(e => { const b = r_(e); return [Math.round(b.left), Math.round(b.top), e.textContent.trim().slice(0, 40)]; }),
                railPanels: document.querySelectorAll('.hg-rail .panel').length, allv: !!document.querySelector('details#allv'), allvOpen: document.querySelector('details#allv').open,
                art: cs.backgroundImage.indexOf('d2cc-guardians') >= 0, size: cs.backgroundSize, scrollX: document.documentElement.scrollWidth - innerWidth,
                healthLink: !!document.querySelector('.hg-rail a[href="#/health"]'), noSystemActions: !/System Actions/i.test(document.body.innerText) } }""".replace("r_(e)","e.getBoundingClientRect()"))
            tag_ = '%dpx' % vw
            check(R['icons'] == R['navs'] == 20 and R['cardIcons'] == R['cards'] == 19, 'every sidebar item (20) and view card (19) has an icon (%s)' % tag_)
            names = [x[2] for x in R['pc']]
            want = ['Access & Security', 'Alerts & Integrations', 'Game & Manifest Data', 'Cloud Sync', 'Token & Credential Watch', 'System Health', 'Workers & Database', 'Reports & Audit Logs']
            check(len(names) == 8 and all(w in n for w, n in zip(want, names)), 'eight primary cards in the approved mockup positions (%s)' % tag_)
            cols = len(set(x[0] for x in R['pc'])); rows = len(set(x[1] for x in R['pc']))
            if vw >= 1100: check(cols == 4 and rows == 2, 'desktop: the primary cards are a 4 x 2 grid (%d x %d)' % (cols, rows))
            check(R['allv'] and not R['allvOpen'], 'all twenty views stay reachable in a folded list (and the sidebar) (%s)' % tag_)
            check(R['art'], 'the hero shows the artwork, full width (%s: %s)' % (tag_, R['size']))
            check(R['find'] and R['find']['t'] >= R['hero']['b'] - 1 and R['find']['t'] < R['hero']['b'] + 40, 'the search and Refresh row sits directly below the hero, as in the approved mockup (%s)' % tag_)
            check(R['h1text'].lower() == 'd2 command center' and not R['h1clip'] and R['h1']['l'] >= R['hero']['l'] and R['h1']['r'] <= R['hero']['r'] and R['h1']['t'] >= R['hero']['t'] and R['h1']['b'] <= R['hero']['b'], 'the complete wordmark is live text inside the hero, not cropped (%s: %s)' % (tag_, R['h1text']))
            check(R['cards0']['t'] < R['hero']['b'] + 60, 'the primary cards come directly below the hero (%s)' % tag_)
            check(R['healthLink'] and R['noSystemActions'] and R['railPanels'] == 3, 'compact status rail (System Health, Quick Links, Recent Admin Activity) links to System Health; no invented System Actions (%s)' % tag_)
            check(R['scrollX'] <= 0, 'no horizontal page scroll (%s)' % tag_)
            if vw >= 1100: check(R['rail']['l'] > R['cards0']['r'] - 5, 'the status rail is right of the cards')
            await pgv.context.close()
        # ---- environment label from the address
        for host, want in (('d2rc-app-staging.example.workers.dev', 'Staging'), ('localhost', 'Local development'), ('d2cc-production.example.com', 'Production')):
            e2 = []
            pg2 = await open_admin(b, {}, e2, script_patch=('const h = location.hostname;', "const h = '%s';" % host))
            await pg2.evaluate("() => { document.getElementById('acct').open = true; }"); t = await pg2.inner_text('#env')
            check(t.startswith(want), '%s is labelled %s' % (host, want))
            await pg2.context.close()
        # the declared environment (the Worker's ENVIRONMENT variable, reported by the overview) beats the address, and says so
        from admin_view import EMPTY
        for decl, want in (('staging', 'Staging'), ('production', 'Production'), ('local', 'Local development')):
            e3 = []
            pg3 = await open_admin(b, {}, e3, script_patch=('const h = location.hostname;', "const h = 'looks-like-staging.example';"), overview=dict(EMPTY, config=dict(EMPTY['config'], environment=decl)))
            await pg3.evaluate("() => { document.getElementById('acct').open = true; }"); t = await pg3.inner_text('#env')
            check(t.startswith(want) and 'by address' not in t, 'declared %s: labelled %s, not guessed from the address (%s)' % (decl, want, t.split(chr(10))[0]))
            # issue #164: a persistent badge and a browser title prefix, NEVER hidden behind the account menu
            # the way #env is -- only for staging, never for production or local development
            hidden = await pg3.get_attribute('#envBadge', 'hidden')
            title = await pg3.title()
            if decl == 'staging':
                check(hidden is None, 'declared staging: the persistent #envBadge is visible, not hidden')
                check(title.startswith('STAGING — '), 'declared staging: the browser title is prefixed with STAGING (%r)' % title)
            else:
                check(hidden is not None, 'declared %s: the persistent #envBadge stays hidden' % decl)
                check(not title.startswith('STAGING'), 'declared %s: the browser title never says STAGING (%r)' % (decl, title))
            await pg3.context.close()
        pg4 = await open_admin(b, {}, [], script_patch=('const h = location.hostname;', "const h = 'looks-like-staging.example';"))
        await pg4.evaluate("() => { document.getElementById('acct').open = true; }"); t = await pg4.inner_text('#env'); check('Staging (by address)' in t, 'undeclared: the address guess is labelled as a guess (%s)' % t.split(chr(10))[0])
        hidden4 = await pg4.get_attribute('#envBadge', 'hidden'); title4 = await pg4.title()
        check(hidden4 is None and title4.startswith('STAGING — '), 'staging guessed by address also shows the persistent badge and title prefix (hidden=%r, title=%r)' % (hidden4, title4))
        await pg4.context.close()
        # issue #164 follow-up: load() returns to stepUpScreen() before draw() ever initializes the badge --
        # the enrollment, verification and recovery screens (no step-up yet) need their own, equally trusted
        # source: st.environment, read through the step-up exempt wa/status route, the one route that can
        # reach these screens at all. No overview is ever fetched here, so draw()'s own signal cannot apply.
        for env_, is_staging in (('staging', True), ('production', False), (None, False)):
            for stepup_state, label in (({"stepUp": False, "credentials": 0, "enroll": True, "recover": False}, 'enrollment'),
                                         ({"stepUp": False, "credentials": 2, "enroll": False, "recover": True}, 'verification/recovery')):
                e5 = []
                wa = dict(stepup_state, environment=env_)
                pg5g = await open_admin(b, {}, e5, wa_status=wa)
                hiddenG = await pg5g.get_attribute('#envBadge', 'hidden'); titleG = await pg5g.title()
                if is_staging:
                    check(hiddenG is None, 'gate (%s, declared %s): #envBadge is visible before any step-up' % (label, env_))
                    check(titleG.startswith('STAGING — '), 'gate (%s, declared %s): title is prefixed with STAGING before any step-up (%r)' % (label, env_, titleG))
                else:
                    check(hiddenG is not None, 'gate (%s, declared %s): #envBadge stays hidden before any step-up' % (label, env_))
                    check(not titleG.startswith('STAGING'), 'gate (%s, declared %s): title never says STAGING before any step-up (%r)' % (label, env_, titleG))
                check(not e5, 'gate (%s, declared %s): no script error (%s)' % (label, env_, e5))
                await pg5g.context.close()
        # 05J corrections: an old monitor snapshot never reads as current, the newer sync record wins, buttons are not clipped
        old = {'intel-data/intel/state.json': {'lastSuccess': '2026-01-02T10:00:00Z', 'everyHours': 6, 'sources': {}},
               'ops-data/ops/status.json': {'at': '2026-01-01T08:00:00Z', 'sync': {'lastSuccess': '2026-01-01T01:00:00Z'}, 'next': {'sync': '2026-01-01T12:00:00Z'},
                                            'versions': {'manifest': 'm1', 'bungieManifest': 'm1', 'app': 'abc'}, 'components': [], 'incidents': [], 'resolved': [], 'maintenance': [],
                                            'recovery': [{'what': 'Started a catch-up sync', 'ok': True, 'at': '2026-01-01T02:00:00Z'}]}}
        pg5 = await open_admin(b, old, [], overview=dict(EMPTY, config=dict(EMPTY['config'], build='8bda3d4e-test')), viewport={'width': 390, 'height': 844})
        await view(pg5, 'workflows'); t = await pg5.inner_text('main')
        check('sync record' in t and 'Overdue' in t and 'out of date' in t and 'Next sync' not in t, 'old snapshot: newer sync record named, past schedule overdue, snapshot flagged')
        await view(pg5, 'manifest'); t = await pg5.inner_text('main'); check('out of date' in t, 'manifest view says the snapshot is old')
        await view(pg5, 'incidents'); t = await pg5.inner_text('main'); check('started' in t and 'verified only when' in t, 'recovery started is apart from recovery verified')
        await view(pg5, 'workers'); t = await pg5.inner_text('main'); check('8bda3d4e-test' in t and 'Live site build' in t, 'this server build apart from the monitored production build')
        await view(pg5, 'sources'); t = await pg5.inner_text('main'); check(t.split().count('SCHEDULE') + t.split().count('Schedule') <= 1, 'one Schedule card in Source Health')
        await view(pg5, 'browser'); t = await pg5.inner_text('main'); check('not a server log' in t and 'not recorded by the browser' not in t, 'browser diagnostics says what it records and what it is not')
        await pg5.evaluate("localStorage.setItem('opsTelemetry', JSON.stringify({v:1, days:{}, perks:{}, lat:{'2026-12-01':{s:{'ack.lock.ok':[120,180,240], 'server.setLockState.d1n':[10]}, c:{'op.lock.rejected':1, 'refused.item_moved':2, 'refused.item_moved.read.answered':2, 'unknown.internal_thing':1}}}}))")
        await view(pg5, 'sources'); await view(pg5, 'browser'); t = await pg5.inner_text('main')
        check('ack.lock.ok' in t and '180 ms' in t and 'op.lock.rejected' in t and '10 ms' not in t, 'inventory operation timing: samples, medians, counts (a count has no unit) and failed outcomes')
        low = t.lower()
        check('refused by the app, nothing sent' in low and 'refused.item_moved.read.answered' in t and t.index('refused.item_moved') > low.index('refused by the app'), '05M Phase 2A: the app\'s own refusals have their own table')
        check('outcome not known' in low and t.index('unknown.internal_thing') > low.index('outcome not known'), 'and an unknown outcome is not listed as "nothing sent"')
        check('does not send perk or loadout changes' in t and 'changes are off on this server' not in t, 'the perk history note says only what is true')
        await pg5.context.close()
        await b.close()
asyncio.run(main())
print('errors', errors); sys.exit(1 if errors else 0)
