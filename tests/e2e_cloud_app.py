# The app served by the app worker (05I checkpoint 3), in a real browser: the built site with its security headers,
# the bundled worker in workerd, a local D1 and a fake Bungie. Every page loads under the content security policy;
# sign-in, the Cloud and devices panel, sync between a desktop and a phone, no live change possible, devices, revoke
# and delete. Every host but localhost and the Bungie stand in is unresolvable or mocked. Needs npm ci in worker/app.
import json, asyncio, subprocess, os, shutil, tempfile, re
from playwright.async_api import async_playwright, expect
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:500]))
    if not c: errs.append(m + ('' if x is None else ' ' + str(x)[:300]))   # the detail travels in the errors line too, so a CI log that keeps only that line still names the page error
ITEMS = ['6917529000000000701', '6917529000000000702']
PROFILE = {"characters": {"data": {"100501": {"characterId": "100501", "classType": 1, "light": 2000, "dateLastPlayed": "2026-11-30T00:00:00Z", "raceHash": 1, "emblemPath": "/e.png"}}},
  "profileInventory": {"data": {"items": [{"itemHash": 111, "itemInstanceId": ITEMS[0], "bucketHash": 138197802, "location": 2}]}},
  "characterInventories": {"data": {"100501": {"items": [{"itemHash": 222, "itemInstanceId": ITEMS[1], "bucketHash": 3448274439}]}}},
  "characterEquipment": {"data": {"100501": {"items": []}}}}
CSP_WATCH = "window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI + ' ' + (e.sample || '').slice(0, 80)));"
PAGES = ['index.html', 'index.html#weapons', 'index.html#lookup', 'index.html#settings', 'armor.html', 'vault.html', 'character.html', 'vendors.html', 'today.html', 'tower.html', 'shaders.html', 'loadouts.html', 'migrate.html']

# wait_for_function evaluates strings with eval, which the policy refuses; this polls with evaluate instead
async def until(pg, expr, timeout=20):
    for _ in range(int(timeout * 10)):
        try:
            if await pg.evaluate(expr): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    raise AssertionError('timed out waiting for ' + expr)
async def main():
    srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
    def ask(cmd):
        srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
    tmp = tempfile.mkdtemp(prefix='d2rc-app-')
    try:
        line = srv.stdout.readline()
        if not line.startswith('{'):
            check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
        info = json.loads(line); app = info['origin']
        ask('profile ' + json.dumps(PROFILE))
        # Phase B: the manifest pointer now comes from this app's own /api/public/manifest route (server-side),
        # never a direct browser call -- set the same content-path shape here that the browser-side mock below
        # used to provide directly, so the item-definitions download (and anything else keyed off it) still works.
        ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json", "DestinyEquipableItemSetDefinition": "/common/sets.json"}}}))
        args = ['--host-resolver-rules=MAP www.bungie.net 127.0.0.1:%d, MAP * ~NOTFOUND, EXCLUDE localhost' % info['bungiePort']]
        async with async_playwright() as p:
            b = await p.chromium.launch(args=args)
            seen, csp, pageerrors, writes_seen, direct_public_seen, bungie_seen = [], [], [], [], [], []
            async def device(viewport):
                ctx = await b.new_context(ignore_https_errors=True, viewport=viewport)
                await ctx.add_init_script(CSP_WATCH)
                async def bungie(rt):
                    u = rt.request.url; hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
                    bungie_seen.append(u)
                    if rt.request.headers.get('authorization'): writes_seen.append('authorization header to Bungie from the browser: ' + u)
                    if '/Actions/' in u: writes_seen.append(u)
                    # Phase B: these specific reads must never reach Bungie directly from the browser -- they
                    # should go through this app's own /api/public/* worker route instead, which carries the
                    # key server-side. A call seen here means the browser still attached a key for one of them.
                    if ('/Manifest/' in u and u.rstrip('/').endswith('Manifest')) or '/Milestones/' in u: direct_public_seen.append(u)
                    if '/Manifest/' in u and u.rstrip('/').endswith('Manifest'):
                        return await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json", "DestinyEquipableItemSetDefinition": "/common/sets.json"}}}}), headers=hdr)
                    if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps({"1": {"displayProperties": {"name": "Fixture item"}, "itemType": 3}}), headers=hdr)   # an empty names file is refused (05K)
                    if '/common/' in u: return await rt.fulfill(body='{}', headers=hdr)
                    if u.endswith(('.png', '.jpg')): return await rt.fulfill(body=b'')
                    return await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {}}), headers=hdr)
                await ctx.route('https://www.bungie.net/Platform/**', bungie)
                await ctx.route('https://www.bungie.net/common/**', bungie)
                # A minimal, valid DIM wishlist (one dimwishlist: line, so wlSuspicious() in index.html never
                # treats it as empty/broken) for the community wishlist URLs ONLY (index.html's PRESETS).
                # Found live: a blanket 404 on this whole host made every scan() auto-fire loadWishlist() ->
                # throw -> setStatus(err, true) on the SAME #status element the later sign-out assertion
                # (lines below) also writes to and polls for. Both are real app behavior, not a bug in
                # either path on its own, but nothing serializes them: whichever write lands last wins
                # #status's content. This test isn't exercising wishlist-download-failure behavior at all
                # (no assertion here reads "wishlist"), so the download failing was never the point -- it
                # was an unrelated, uncontrolled race hiding behind an external host that happened to be
                # mocked as always-broken. Serving valid content for just these paths removes that race at
                # its root, without touching the OTHER thing this same host serves: core.js's loadIntel()
                # also reads raw.githubusercontent.com (the intel-data branch's JSON status files), and a
                # blanket 200-with-wishlist-text response would hand that code real, unrelated JSON parse
                # failures it has never had to handle in this test before -- a second, different risk this
                # fix must not introduce. Every other raw.githubusercontent.com path, intel-data included,
                # keeps answering 404 exactly as before.
                WISHLIST_FIXTURE = b'title:test fixture\ndimwishlist:item=1&perks=1\n'
                WISHLIST_PATHS = {
                    '/48klocs/dim-wish-list-sources/master/voltron.txt',
                    '/flossyboy/aegis-dim-wishlist/main/aegis_endgame_pve_dim_wishlist.txt',
                    '/NewbieTeebee/DIM-Wishlists/main/monument-of-triumph/monument-pve.txt',
                    '/NewbieTeebee/DIM-Wishlists/main/monument-of-triumph/monument-pvp.txt',
                    '/NewbieTeebee/DIM-Wishlists/main/complete-dim-wishlist/complete-dim-wishlist-part-10-of-10.txt',
                }
                async def raw_github(rt):
                    from urllib.parse import urlparse
                    if urlparse(rt.request.url).path in WISHLIST_PATHS:
                        return await rt.fulfill(status=200, body=WISHLIST_FIXTURE, headers={"access-control-allow-origin": "*", "content-type": "text/plain"})
                    return await rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"})
                await ctx.route('https://raw.githubusercontent.com/**', raw_github)
                pg = await ctx.new_page()
                pg.on('pageerror', lambda e: pageerrors.append(str(e)))
                pg.on('console', lambda m: csp.append(m.text) if 'Content Security Policy' in m.text else None)
                async def keep(r):
                    try:
                        if r.url.startswith(app): seen.append(await r.text())
                    except Exception: pass
                ctx.on('response', lambda r: asyncio.ensure_future(keep(r)))
                return ctx, pg
            async def violations(pg):
                return await pg.evaluate('window.__csp || []')
            async def sign_in(pg, trusted):
                await pg.goto(app + '/index.html')
                await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session')
                await pg.evaluate("document.getElementById('btnAuth').click()")
                await pg.wait_for_selector('#clTrusted')
                if trusted: await pg.check('#clTrusted')
                async with pg.expect_navigation(url=lambda u: u.startswith(app + '/index.html'), timeout=20000):
                    await pg.click('[data-cldlg="go"]')
                await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn')
                await until(pg, "localStorage.getItem('acctOwner') === '100:100001'")
            async def settings(pg):
                await pg.goto(app + '/index.html#settings-general')
                await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && D2RC_CLOUD.engine')
                await pg.wait_for_selector('#cloudPanel')

            desk, pg = await device({'width': 1440, 'height': 1000})
            r = await pg.goto(app + '/')
            h = await r.all_headers()
            check(pg.url.startswith(app + '/index.html'), 'the bare address opens the home page', pg.url)
            policy = h.get('content-security-policy', '')
            check("script-src 'self' 'sha256-" in policy and "'unsafe-inline'" not in policy.split('script-src')[1].split(';')[0] and 'unsafe-eval' not in policy and "frame-ancestors 'self'" in policy and h.get('x-content-type-options') == 'nosniff' and 'max-age' in h.get('strict-transport-security', ''),
                  'pages carry the security headers; scripts need no unsafe-inline or eval', policy[:300])
            broken = []
            for name in PAGES:
                await pg.goto(app + '/' + name); await pg.wait_for_timeout(500)
                v = await violations(pg)
                if v: broken.append((name, v[:3]))
            check(not broken, 'every page runs under the policy with no violation (signed out)', broken)
            check(await pg.evaluate("(() => { document.body.insertAdjacentHTML('beforeend', '<img id=\"probe\" src=\"/nope.png\" onerror=\"this.remove()\">'); return new Promise(r => setTimeout(() => r(!document.getElementById('probe')), 600)); })()"),
                  "the pages' own fixed handlers still run")
            check(await pg.evaluate("(() => { window.__x = 0; document.body.insertAdjacentHTML('beforeend', '<img src=\"/nope2.png\" onerror=\"window.__x = 1\">'); return new Promise(r => setTimeout(() => r(window.__x === 0), 600)); })()"),
                  'an injected handler or script does not run')
            await pg.evaluate("window.__csp.length = 0"); csp.clear()

            await sign_in(pg, True)
            st = await pg.evaluate("({ auth: JSON.parse(localStorage.getItem('auth')), cookie: document.cookie })")
            check(st['auth']['token'] == 'cloud-session' and st['auth']['cloud'] == 1 and st['auth']['bnetId'] == '100' and set(st['auth']) == {'token', 'exp', 'bnetId', 'cloud'} and st['cookie'] == '', 'signed in: the page holds a marker, no credential', st)
            cookies = {c['name']: c for c in await desk.cookies()}
            check('__Host-d2rc_s' in cookies and cookies['__Host-d2rc_s']['httpOnly'], 'the session is an HttpOnly cookie')
            broken = []
            for name in PAGES:
                await pg.goto(app + '/' + name); await pg.wait_for_timeout(900)
                v = await violations(pg)
                if v: broken.append((name, v[:3]))
            check(not broken, 'every page runs under the policy signed in', broken)
            check(await pg.evaluate("document.querySelector('#clMenu') && document.querySelector('#clMenu').textContent.includes('Local only')"), 'the account menu shows the sync state')
            await settings(pg)
            priv = await pg.evaluate("(document.getElementById('setPrivacy') || {}).textContent || ''")
            check('app server' in priv and 'talks to Bungie directly' not in priv, 'privacy wording on the app server build says where the sign in is held', priv)

            # Phase B acceptance, negative control for the gatewayReads fail-closed guard (tests/e2e_cloud_gateway_reads.py
            # is the positive side): this is an ORDINARY build (a real key, gatewayReads: false), so an unmapped path
            # must still fall back to a direct, keyed Bungie fetch exactly as before -- the new guard in cloud/cloudmode.js
            # must be specific to a gatewayReads build, never a general change that also blocks an ordinary one.
            before = len(bungie_seen)
            unmapped = await pg.evaluate("(async () => { try { await bungie('/Destiny2/NotARealOperation/'); return 'resolved'; } catch (e) { return e && e.gatewayGap ? 'gatewayGap' : 'other error: ' + e.message; } })()")
            check(unmapped != 'gatewayGap', 'an ordinary (non-gatewayReads) build never raises the gatewayGap guard for an unmapped path', unmapped)
            check(any('NotARealOperation' in u for u in bungie_seen[before:]), 'and it still attempted a direct Bungie fetch (the fallback this build still carries a key for)', bungie_seen[before:])

            # live changes are impossible here
            await pg.goto(app + '/vault.html'); await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session')
            w = await pg.evaluate("(async () => { const out = []; for (const f of [() => bungie('/Destiny2/Actions/Items/EquipItem/', { itemId: '1' }), () => bungieAction('/Destiny2/Actions/Items/SetLockState/', { state: true }), () => { gcAssert(); return 1; }]) { try { await f(); out.push('sent'); } catch (e) { out.push(e.message.slice(0, 40)); } } return { out, on: gameChangesOn(), ro: document.documentElement.classList.contains('gc-ro') }; })()")
            check('sent' not in w['out'] and w['on'] is False and w['ro'], 'no in-game change can be sent; write controls are dimmed', w)

            # the message says who stopped it: the app, never "Bungie refused"; controls are off, recommendations
            # stay. Phase 1 (05M follow-up): gcAssert() now checks BOTH server-confirmed consent and the global
            # WRITES_ENABLED switch, naming whichever is actually the reason -- this test server has
            # WRITES_ENABLED=false (tests/cloud/server.mjs), so that is the one gcAssert() names here, not this
            # account's own (unset) consent; tests/cloud/cloudmode_tests.mjs exercises both reasons directly.
            # Either way it is still distinct from window.gameWritesBlocked (the perk/mod/loadout-specific
            # constant, 05M Phase 1 acceptance correction -- it now names those three operations specifically,
            # rather than a generic "this kind of change", since it shows up on item detail next to the four
            # Phase 1 operations that DO work, and a generic message there read as if those were blocked too).
            wm = await pg.evaluate("(async () => { let err; try { gcAssert(); } catch (e) { err = e; } const c = ApplyPlan.classify(err); return { why: c.why, code: c.code, panelOn: PerkPanel.on(), card: PerkPanel.cardLine ? PerkPanel.cardLine('1', '2') : '' }; })()")
            check(wm['why'] == 'Live changes are turned off for this deployment right now. No changes were sent to Bungie.' and wm['code'] == 'blocked' and 'Bungie refused' not in wm['why'], 'a blocked change reads: live changes off for this deployment, nothing sent to Bungie (not "Bungie refused")', wm)
            not_available = await pg.evaluate("window.gameWritesBlocked")
            check(not_available == 'Perk, mod and loadout changes are not available on this version of the app yet. No changes were sent to Bungie.' and 'staging' not in not_available and 'transfer' not in not_available.lower() and 'equip' not in not_available.lower() and 'lock' not in not_available.lower(),
                  'the perk/mod/loadout-specific message names no environment and does not imply transfer, equip or lock are unavailable too', not_available)
            check(wm['panelOn'] is False, 'perk change controls are off while the server side restriction is active')

            # sync from the desktop
            await pg.goto(app + '/loadouts.html'); await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.engine')
            await pg.evaluate("(async () => { const o = localStorage.getItem('acctOwner'); await Loadouts.store().save(o, Object.assign(Loadouts.blank({ cls: 1, name: 'Desktop raid', account: { membershipType: 3, membershipId: '100001' } }), { items: [{ slot: 'helmet', hash: 222, id: '%s', res: 'exact' }] })); })()" % ITEMS[1])
            await settings(pg)
            await pg.wait_for_selector('[data-cl="preview"]')
            sw = await pg.evaluate("({ hidden: !document.getElementById('gameChangesOn').offsetParent && !document.getElementById('gameChangesHelp').offsetParent, who: document.getElementById('authStatus').textContent })")
            check(sw['hidden'] and sw['who'].startswith('Signed in until ') and sw['who'].endswith(' at the latest') and any(w.rstrip(',').isdigit() and len(w.rstrip(',')) == 4 for w in sw['who'].split()), "the website's in-game change switch is not shown here, and the session's latest end is shown with its date", sw)
            row = await pg.evaluate("document.querySelector('#setAcct .dim-lbl').textContent.trim()")
            check('until ' + sw['who'][len('Signed in until '):] == row, 'the Settings account row and the account menu show the same end', [row, sw['who']])
            check('Local only' in await pg.inner_text('#cloudPanel'), 'sync is off until you turn it on')
            check(ask('sql SELECT COUNT(*) AS n FROM records')[0]['n'] == 0, 'nothing sent before that')
            await pg.click('[data-cl="preview"]'); await pg.wait_for_selector('[data-cldlg="go"]')
            body = await pg.inner_text('.cl-body')
            check('Only on this device' in body and 'Desktop raid' in body and 'never deletes' in body and await pg.is_checked('.cl-pick input'), 'the preview shows what goes each way', body)
            await pg.click('[data-cldlg="go"]')
            await until(pg, "D2RC_CLOUD.sync && D2RC_CLOUD.sync.status === 'synced'")
            check(ask("sql SELECT COUNT(*) AS n FROM records WHERE kind = 'build' AND deleted = 0")[0]['n'] == 1, 'the build is in the cloud')
            await until(pg, "document.querySelector('#cloudPanel .cl-state').textContent === 'Synced'")
            await pg.screenshot(path=os.path.join(HERE, 'out', 'cloud_settings_desktop.png'), full_page=False)

            # told to wait by the server: said with the number and the time, nothing is lost, and it goes on afterwards
            async def told(route): await route.fulfill(status=429, content_type='application/json', body='{"error":"daily_sync_limit","retryAfter":3600}')
            await pg.route('**/api/sync/push', told)
            await pg.evaluate("(async () => { const o = localStorage.getItem('acctOwner'), b = (await Loadouts.store().list(o))[0]; b.notes = 'written while waiting'; await Loadouts.store().save(o, b, { mode: 'update', baseRev: b.rev }); await D2RC_CLOUD.run(); })()")
            await until(pg, "D2RC_CLOUD.sync.status === 'deferred' && document.querySelector('#cloudPanel .cl-state').textContent === 'Waiting, not all sent'")
            told_text = await pg.inner_text('#cloudPanel')
            check('1 change stays on this device and goes when you open the app after' in told_text and await pg.evaluate("syncWords().k") == 'deferred', 'a refused upload: waiting, never synced', told_text[:500])
            await pg.unroute('**/api/sync/push', told)
            n = await pg.evaluate("(async () => { let n = 0; const f = window.fetch; window.fetch = (u, i) => { if (String(u).includes('/api/sync/push')) n++; return f(u, i); }; await D2RC_CLOUD.run(); window.fetch = f; return n; })()")
            check(n == 0 and await pg.evaluate("D2RC_CLOUD.sync.status") == 'deferred', 'nothing is uploaded before the time', n)
            await pg.evaluate("(async () => { const o = localStorage.getItem('acctOwner'); await D2RC_CLOUD.kv.update('cloudSync:' + o, s => Object.assign({}, s, { wait: Object.assign({}, s.wait, { until: Date.now() - 1 }) })); await D2RC_CLOUD.run(); })()")
            await until(pg, "D2RC_CLOUD.sync.status === 'synced' && document.querySelector('#cloudPanel .cl-state').textContent === 'Synced'")
            check('written while waiting' in ask("sql SELECT body FROM records WHERE kind = 'build' AND deleted = 0")[0]['body'], 'after the time the change is in the cloud')

            # too many requests in a minute, and an app server that does not answer: the page tries again by itself, ever later, and stops
            # when it is done. The waiting times go through window.timeoutMs, so the test can shorten and read them
            seen = {'n': 0}
            async def busy(route):
                seen['n'] += 1
                if seen['n'] == 1: await route.fulfill(status=429, content_type='application/json', body='{"error":"rate_limited","retryAfter":60}')
                elif seen['n'] == 2: await route.abort()
                else: await route.continue_()
            await pg.route('**/api/sync/push', busy)
            await pg.evaluate("(async () => { window.__waits = []; window.__real = window.timeoutMs; window.timeoutMs = v => { if (v >= 65000) { __waits.push(v); return 60; } return v; }; const o = localStorage.getItem('acctOwner'), b = (await Loadouts.store().list(o))[0]; b.notes = 'tried again'; await Loadouts.store().save(o, b, { mode: 'update', baseRev: b.rev }); await D2RC_CLOUD.run(); })()")
            await until(pg, "D2RC_CLOUD.sync.status === 'synced'")
            check(seen['n'] >= 3 and await pg.evaluate("__waits.slice(0, 2).join() === '65000,130000'") and 'tried again' in ask("sql SELECT body FROM records WHERE kind = 'build' AND deleted = 0")[0]['body'], 'refused, then unreachable, then there: tried again after 65 s and 130 s by itself', [seen, await pg.evaluate('__waits')])
            waits = await pg.evaluate("__waits.length"); await pg.evaluate("D2RC_CLOUD.run()"); check(await pg.evaluate("__waits.length") == waits, 'and not again once everything is there')
            # the same when sync is turned on: the first upload is refused, and nobody has to come back for it
            # turned off with its own button, as a player does: the panel is drawn again by that, not by chance
            seen['n'] = 0; await pg.click('[data-cl="off"]'); await pg.wait_for_selector('#uicOk'); await pg.click('#uicOk')
            await until(pg, "D2RC_CLOUD.sync.enabled === false && document.querySelector('#cloudPanel .cl-state').textContent === 'Local only'")
            await pg.evaluate("__waits.length = 0")
            await pg.evaluate("(async () => { const o = localStorage.getItem('acctOwner'); await Loadouts.store().save(o, Object.assign(Loadouts.blank({ cls: 1, name: 'Second try', account: { membershipType: 3, membershipId: o.split(':')[1] } }), {})); })()")
            await pg.wait_for_selector('[data-cl="preview"]'); await pg.click('[data-cl="preview"]'); await pg.wait_for_selector('[data-cldlg="go"]'); await pg.click('[data-cldlg="go"]')
            await until(pg, "D2RC_CLOUD.sync.status === 'synced'"); check(seen['n'] >= 3 and await pg.evaluate("__waits[0]") == 65000, 'turning sync on: a refused first upload goes on by itself too', [seen, await pg.evaluate('__waits')])
            await pg.evaluate("(async () => { const o = localStorage.getItem('acctOwner'), b = (await Loadouts.store().list(o)).find(x => x.name === 'Second try'); await Loadouts.store().remove(o, b.id, b.rev); await D2RC_CLOUD.run(); })()"); await until(pg, "D2RC_CLOUD.sync.status === 'synced'")
            await pg.unroute('**/api/sync/push', busy); await pg.evaluate("window.timeoutMs = window.__real")

            # 05L (L33): a slot resolved to an exact copy and saved with Update syncs as the same build, with the binding
            await pg.evaluate("(async () => { const o = localStorage.getItem('acctOwner'), b = (await Loadouts.store().list(o))[0]; b.items = b.items.concat({ slot: 'arms', hash: 111, id: '%s', res: 'exact', equip: true }); await Loadouts.store().save(o, b, { mode: 'update', baseRev: b.rev }); })()" % ITEMS[0])
            for _ in range(80):
                rows = ask("sql SELECT body FROM records WHERE kind = 'build' AND deleted = 0")
                if rows and ITEMS[0] in rows[0]['body']: break
                await asyncio.sleep(0.25)
            check(len(rows) == 1 and ITEMS[0] in rows[0]['body'] and ITEMS[1] in rows[0]['body'], 'the updated build is the same cloud record with both exact copies', len(rows))

            # 05L (artifact round trip, owner requirement): an artifact plan saved with Update syncs as is: same hashes, same selection,
            # nothing added or dropped, and a plan over the artifact's limit stays exactly as saved (flagged for review elsewhere, never altered)
            ART = "{ hash: 7100, season: 28, unlocked: [801, 802, 811, 812, 831, 832, 841, 842, 851, 852] }"
            await pg.evaluate("(async () => { const o = localStorage.getItem('acctOwner'), b = (await Loadouts.store().list(o))[0]; b.artifact = %s; b.known = Object.assign({}, b.known, { artifact: 'manual' }); await Loadouts.store().save(o, b, { mode: 'update', baseRev: b.rev }); })()" % ART)
            for _ in range(80):
                rows = ask("sql SELECT body FROM records WHERE kind = 'build' AND deleted = 0")
                # wait for the artifact field itself: the text of one perk ('851') can also be part of a time stamp in the record
                cloud_art = json.loads(rows[0]['body']).get('artifact') if rows else None
                if cloud_art: break
                await asyncio.sleep(0.25)
            check(bool(cloud_art) and cloud_art.get('hash') == 7100 and cloud_art.get('season') == 28 and [int(x) for x in cloud_art.get('unlocked', [])] == [801, 802, 811, 812, 831, 832, 841, 842, 851, 852], 'the artifact plan reaches the cloud record unchanged (ten perks, over any limit, kept as saved)', cloud_art)

            # 05L (replacement acceptance failure): another copy of the SAME item in a slot, saved with Update, is what the cloud
            # keeps and what a reload (which pulls) shows; the older copy never comes back
            NEWC = '6917529000000000703'
            await pg.evaluate("(async () => { const o = localStorage.getItem('acctOwner'), b = (await Loadouts.store().list(o))[0]; b.items = b.items.filter(x => x.slot !== 'helmet').concat({ slot: 'helmet', hash: 222, id: '%s', res: 'exact', equip: true }); await Loadouts.store().save(o, b, { mode: 'update', baseRev: b.rev }); })()" % NEWC)
            for _ in range(80):
                rows = ask("sql SELECT body FROM records WHERE kind = 'build' AND deleted = 0")
                if rows and NEWC in rows[0]['body']: break
                await asyncio.sleep(0.25)
            hel = lambda body: [x['id'] for x in json.loads(body)['items'] if x['slot'] == 'helmet']
            check(len(rows) == 1 and hel(rows[0]['body']) == [NEWC], 'the replacement copy is what the cloud keeps (same hash, other instance)', rows and hel(rows[0]['body']))
            for how in ('reload', 'again'):
                await pg.goto(app + '/loadouts.html'); await until(pg, "window.D2RC_CLOUD && D2RC_CLOUD.engine"); await asyncio.sleep(2.5)
                loc = await pg.evaluate("(async () => { const o = localStorage.getItem('acctOwner'), b = (await Loadouts.store().list(o))[0]; return { rev: b.rev, helmet: b.items.filter(x => x.slot === 'helmet').map(x => x.id), conflicts: Object.keys((D2RC_CLOUD.sync && D2RC_CLOUD.sync.conflicts) || {}).length }; })()")
                check(loc['helmet'] == [NEWC] and not loc['conflicts'], 'after a %s and a pull the build still holds the replacement copy' % how, loc)

            await pg.evaluate("(async () => { const o = localStorage.getItem('acctOwner'), b = (await Loadouts.store().list(o))[0]; b.items = b.items.filter(x => x.slot !== 'helmet').concat({ slot: 'helmet', hash: 222, id: '%s', res: 'exact', equip: true }); await Loadouts.store().save(o, b, { mode: 'update', baseRev: b.rev }); })()" % ITEMS[1])
            for _ in range(80):
                rows = ask("sql SELECT body FROM records WHERE kind = 'build' AND deleted = 0")
                if rows and hel(rows[0]['body']) == [ITEMS[1]]: break
                await asyncio.sleep(0.25)
            check(hel(rows[0]['body']) == [ITEMS[1]], 'and back to the first copy (the fixture for the checks that follow)')

            # a tag on an owned copy follows after the player's own change
            await pg.goto(app + '/vault.html'); await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.engine')
            await pg.evaluate("bungie('/Destiny2/3/Profile/100001/?components=102,201,205')")
            await pg.evaluate("(() => { localStorage.setItem('tags', JSON.stringify({ '%s': ['keep'], '6917529000000009999': ['junk'] })); document.body.click(); })()" % ITEMS[0])
            for _ in range(60):
                rows = ask("sql SELECT id FROM records WHERE kind = 'tag'")
                if rows: break
                await asyncio.sleep(0.25)
            check([r['id'] for r in rows] == [ITEMS[0]], 'the tag of an owned copy is synced, a copy that is not yours is not', rows)

            # the import center works through the app server too, under the same policy
            dimf = os.path.join(tmp, 'dim-data.json')
            with open(dimf, 'w', encoding='utf-8') as f:
                f.write(json.dumps({"loadouts": [], "tags": [{"platformMembershipId": "100001", "destinyVersion": 2, "annotation": {"id": ITEMS[1], "tag": "infuse"}}]}))
            await pg.goto(app + '/migrate.html'); await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.engine && !state.scanning')
            await pg.set_input_files('#mgFiles', dimf); await until(pg, '!!I.plan && !I.busy', 30)
            got = await pg.evaluate("({ signed: I.plan.signed, n: I.plan.writes.length, status: document.getElementById('status').textContent })")
            check(got['signed'] and got['n'] == 1, 'the preview matches the copy in your inventory, read through the app server', got)
            await pg.click('#mgImport'); await pg.wait_for_selector('#uicOk'); await pg.click('#uicOk'); await until(pg, '!!I.result && !I.busy', 30)
            check(await pg.evaluate("JSON.parse(localStorage.getItem('tags'))['%s'].join()" % ITEMS[1]) == 'infuse', 'imported')
            for _ in range(60):
                rows = ask("sql SELECT id FROM records WHERE kind = 'tag' ORDER BY id")
                if len(rows) == 2: break
                await asyncio.sleep(0.25)
            check([r['id'] for r in rows] == ITEMS, 'the imported tag syncs like any other change; the file is never uploaded', rows)
            v = await violations(pg)
            check(not v, 'no policy violation while importing', v)

            # a phone
            phone, pp = await device({'width': 390, 'height': 844})
            await sign_in(pp, False)
            await settings(pp)
            await pp.click('[data-cl="preview"]'); await pp.wait_for_selector('[data-cldlg="go"]')
            check(await pp.evaluate("document.scrollingElement.scrollWidth <= window.innerWidth + 1"), 'phone: the preview fits')
            await pp.click('[data-cldlg="go"]')
            await until(pp, "D2RC_CLOUD.sync && D2RC_CLOUD.sync.status === 'synced'")
            names = await pp.evaluate("(async () => (await Loadouts.store().list('100:100001')).map(b => b.name))()")
            prot = await pp.evaluate("Loadouts.protectedSet().ids.has('%s')" % ITEMS[1])
            check(names == ['Desktop raid'] and prot, 'the phone receives the build and protects its copy', [names, prot])
            bind = "(async () => (await Loadouts.store().list('100:100001'))[0].items.map(x => [x.slot, x.id, x.res]).sort())()"
            want = [['arms', ITEMS[0], 'exact'], ['helmet', ITEMS[1], 'exact']]
            got = await pp.evaluate(bind)
            await pp.reload(); await until(pp, 'window.D2RC_CLOUD && window.Loadouts')
            check(got == want and await pp.evaluate(bind) == want, 'the second device keeps the exact copies, also after a reload', got)
            artq = "(async () => { const a = (await Loadouts.store().list('100:100001'))[0].artifact; return a && JSON.stringify([a.hash, a.season, (a.unlocked || []).map(Number)]); })()"
            wantart = '[7100,28,[801,802,811,812,831,832,841,842,851,852]]'
            check(await pp.evaluate(artq) == wantart and await pp.evaluate("(async () => (await Loadouts.store().list('100:100001'))[0].known.artifact)()") == 'manual', 'the second device receives the artifact plan unchanged, and the plan still says it was chosen by hand', await pp.evaluate(artq))
            check(await pp.evaluate("JSON.parse(localStorage.getItem('tags'))['%s'].join()" % ITEMS[0]) == 'keep', 'and the tag')
            check(await pp.evaluate(artq) == wantart, 'the artifact plan is still there after a reload (it was read back from this device, not only held in memory)')
            await pp.wait_for_timeout(300)
            check(await pp.evaluate("document.scrollingElement.scrollWidth <= window.innerWidth + 1"), 'phone: no sideways scrolling on Settings')
            await pp.evaluate("document.querySelector('#cloudPanel').scrollIntoView()")
            await pp.screenshot(path=os.path.join(HERE, 'out', 'cloud_settings_phone.png'))

            # devices: revoke the phone from the desktop
            await settings(pg)
            await pg.click('[data-cl="devices"]'); await pg.wait_for_selector('#clDevices')
            rows = await pg.eval_on_selector_all('#clDevices tr', 'r => r.slice(1).map(x => x.textContent)')
            check(len(rows) >= 2 and sum('this device' in r for r in rows) == 1, 'the device list marks this device', rows)
            others = await pg.evaluate("(async () => (await D2RC_CLOUD.api.get('/api/sessions')).data.sessions.filter(s => !s.current).map(s => s.sid))()")
            for sid in others:
                await pg.click('[data-clrevoke="%s"]' % sid); await pg.click('#uicOk'); await pg.wait_for_timeout(500)
            await pp.reload(); await until(pp, 'window.D2RC_CLOUD && D2RC_CLOUD.session'); await pp.wait_for_timeout(500)
            check(await pp.evaluate("D2RC_CLOUD.session.signedIn === false && !localStorage.getItem('auth')"), 'a revoked device is signed out')
            kept = await pp.evaluate("(async () => ({ shown: Loadouts.protectedSet().ids.size, saved: (await Loadouts.store().list('100:100001')).length }))()")
            check(kept['saved'] == 1, 'and keeps its saved builds', kept)

            # delete cloud data: typed confirmation
            await settings(pg)
            await pg.click('[data-cl="delete"]'); await pg.wait_for_selector('#clDeleteWord')
            said = await pg.evaluate("document.querySelector('#clDeleteWord').closest('[role=dialog], .modal, dialog, body').innerText")
            check('security log' in said and '90 days' in said and 'request counters' in said and 'Everything the server holds' not in said, 'the dialog names what is not deleted right away', said[:600])
            await pg.fill('#clDeleteWord', 'delete'); await pg.click('[data-cldlg="go"]'); await pg.wait_for_timeout(600)
            check(ask('sql SELECT COUNT(*) AS n FROM records')[0]['n'] > 0, 'a wrong confirmation deletes nothing')
            await settings(pg)
            await pg.click('[data-cl="delete"]'); await pg.wait_for_selector('#clDeleteWord'); await pg.fill('#clDeleteWord', 'DELETE')
            async with pg.expect_navigation(timeout=20000):
                await pg.click('[data-cldlg="go"]')
            check(ask('sql SELECT COUNT(*) AS n FROM records')[0]['n'] == 0 and ask('sql SELECT COUNT(*) AS n FROM sessions')[0]['n'] == 0, 'delete removes the cloud data and every sign-in')
            await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session')
            check(await pg.evaluate("D2RC_CLOUD.session.signedIn === false"), 'signed out afterwards')
            check(await pg.evaluate("(async () => (await Loadouts.store().list('100:100001')).length)()") == 1, 'this browser keeps its builds')

            # sign-out: confirm server revocation before clearing local state; a failed server call reports the
            # failure and keeps the session, never a silent reload as signed out (checkpoint 5, L1)
            await sign_in(pg, False)
            # Found live (intermittent CI failure, 05M Phase 2 review): sign_in()'s own index.html load fires the
            # page's unconditional background scan() (index.html's auth.valid() check near the bottom of its inline
            # script), same as a real visit. This fixture's PROFILE has no itemComponents, so that scan always
            # fails ("Cannot read properties of undefined (reading 'sockets')" in buildItems) and writes the error
            # to #status in its catch block -- real app behavior for a profile answer missing requested components,
            # not a bug in this test's path on its own. Nothing serializes that write against the one the sign-out
            # failure below makes to the SAME #status element (the same unserialized-#status shape already called
            # out for the wishlist race above): on a fast run the scan settles well before sign-out fires; under
            # CI's parallel load it can still be in flight, and its catch can land its error after the sign-out
            # message is shown, right before the read below. Forced locally (a deliberate delay on the profile
            # response): without this wait, that exact ordering reproduces the failure every time; with it, the
            # settle removes the ordering choice entirely, every time. Waiting here, not loosening the assertion.
            await until(pg, '!state.scanning')
            async def fail_logout(rt):
                await rt.fulfill(status=500, body='{"error":"boom"}', headers={"content-type": "application/json"})
            await pg.route(app + '/api/auth/logout', fail_logout)
            await pg.evaluate("window.__noReloadMark = 1")
            await pg.evaluate("document.getElementById('btnAuth').click()")
            # a locator assertion polls without eval (the policy refuses a string wait_for_function); a timeout fails the test
            await expect(pg.locator('#status')).to_contain_text(re.compile('sign-out', re.I), timeout=10000)
            await pg.wait_for_timeout(300)
            no_reload = await pg.evaluate("window.__noReloadMark") == 1
            still_in = await pg.evaluate("D2RC_CLOUD.session.signedIn") is True
            status_txt = (await pg.evaluate("document.getElementById('status').textContent")) or ''
            status_err = await pg.evaluate("document.getElementById('status').className")
            check(no_reload and still_in and 'sign-out' in status_txt.lower() and status_err == 'err',
                  'a failed server sign-out reports the failure and keeps the session, never reloading as signed out', (no_reload, still_in, status_txt, status_err))
            await pg.unroute(app + '/api/auth/logout', fail_logout)

            # the account menu's own button signs out when signed in (it never opens the sign-in dialog then)
            async with pg.expect_navigation(timeout=20000):
                await pg.evaluate("document.getElementById('btnAuth').click()")
            await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn === false')
            await pg.wait_for_timeout(300)
            check(ask('sql SELECT COUNT(*) AS n FROM sessions')[0]['n'] == 0 and not await pg.query_selector('#clTrusted'), 'the sign out button ends the server session')

            t = ask('tokens')
            dump = await pg.evaluate("JSON.stringify([{...localStorage}, {...sessionStorage}, document.cookie, location.href])")
            await asyncio.sleep(0.5)
            check(len(t['issued']) >= 4 and not any(x in dump for x in t['issued']) and not any(x in s for x in t['issued'] for s in seen) and not any('not-a-real-key' in s for s in seen), 'no Bungie token or client secret reached the browser (%d responses)' % len(seen))
            check(t['writes'] == 0 and not writes_seen, 'no live change and no browser token ever went to Bungie', writes_seen[:3])
            check(not direct_public_seen, 'Phase B: the manifest and Milestones were never fetched directly from the browser with a key -- the app\'s own /api/public/* route served them instead', direct_public_seen[:3])
            allv = await violations(pg) + await violations(pp)
            check(not allv and not csp, 'no content security policy violation in the signed-in flows', allv[:3] + csp[:3])
            check(not pageerrors, 'no page errors', pageerrors[:5])
            await b.close()
    finally:
        try: srv.stdin.close(); srv.wait(timeout=20)
        except Exception: srv.kill()
        shutil.rmtree(tmp, ignore_errors=True)

asyncio.run(main())
print('errors', errs)
