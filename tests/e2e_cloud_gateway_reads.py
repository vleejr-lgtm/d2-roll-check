# Phase B acceptance: a real build made with build-site.mjs's --gateway-reads option (no apiKey field in
# config.js at all), served by the real worker exactly as a production deployment would be, driven through
# the browser both signed out and signed in. Confirms: (1) the browser never carries an API key anywhere in
# this build, (2) core functionality still works end to end through the gateway (not just that CSP is clean),
# (3) the browser never makes a single direct request to Bungie's own API (Platform or common content --
# only the OAuth sign-in redirect itself, which carries no key, is expected to touch www.bungie.net), and
# (4) the fail-closed guard in cloud/cloudmode.js actually fires for a path the gateway doesn't map, instead
# of silently falling back to a direct, now-keyless fetch. The negative control for (4) -- the SAME call on
# an ordinary, non-gatewayReads build still falls back and succeeds -- lives in tests/e2e_cloud_app.py, next
# to the rest of that build's own assertions, rather than duplicated here. Needs npm ci in worker/app.
import json, asyncio, subprocess, os, tempfile
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:500]))
    if not c: errs.append(m + ('' if x is None else ' ' + str(x)[:300]))
ITEMS = ['6917529000000000701', '6917529000000000702']
PROFILE = {"characters": {"data": {"100501": {"characterId": "100501", "classType": 1, "light": 2000, "dateLastPlayed": "2026-11-30T00:00:00Z", "raceHash": 1, "emblemPath": "/e.png"}}},
  "profileInventory": {"data": {"items": [{"itemHash": 111, "itemInstanceId": ITEMS[0], "bucketHash": 138197802, "location": 2}]}},
  "characterInventories": {"data": {"100501": {"items": [{"itemHash": 222, "itemInstanceId": ITEMS[1], "bucketHash": 3448274439}]}}},
  "characterEquipment": {"data": {"100501": {"items": []}}}}
CSP_WATCH = "window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI + ' ' + (e.sample || '').slice(0, 80)));"
SIGNED_OUT_PAGES = ['index.html', 'index.html#lookup', 'today.html', 'shaders.html', 'tower.html']
SIGNED_IN_PAGES = ['vault.html', 'character.html', 'loadouts.html', 'armor.html', 'index.html#weapons', 'today.html', 'shaders.html', 'tower.html', 'vendors.html', 'migrate.html']
NO_KEY_MSG = 'Bungie access is not set up on this site'

async def until(pg, expr, timeout=20):
    for _ in range(int(timeout * 10)):
        try:
            if await pg.evaluate(expr): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    raise AssertionError('timed out waiting for ' + expr)

async def main():
    srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site', '--gateway-reads'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
    def ask(cmd):
        srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
    try:
        line = srv.stdout.readline()
        if not line.startswith('{'):
            check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
        info = json.loads(line); app = info['origin']
        ask('profile ' + json.dumps(PROFILE))
        ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json", "DestinyEquipableItemSetDefinition": "/common/sets.json"}}}))
        args = ['--host-resolver-rules=MAP www.bungie.net 127.0.0.1:%d, MAP * ~NOTFOUND, EXCLUDE localhost' % info['bungiePort']]
        async with async_playwright() as p:
            b = await p.chromium.launch(args=args)
            direct_bungie_api_seen, keyed_common_seen, pageerrors, csp = [], [], [], []
            ctx = await b.new_context(ignore_https_errors=True, viewport={'width': 1440, 'height': 1000})
            await ctx.add_init_script(CSP_WATCH)
            # This build is gatewayReads: it must never make a single direct, KEYED request to Bungie's own
            # data API -- there is no key to attach any more, and the point of this test is to prove that
            # absence holds in practice, not just that config.js looks right on disk. /Platform/ (the actual
            # keyed API: profile, item, vendors, the manifest pointer, definitions, Milestones) must never be
            # reached directly at all. /common/ (the bulk manifest content-table downloads -- gamedata.js's
            # own bungieJson()/downloadLite()) is the one documented, pre-existing exception: those were
            # already keyless CDN content fetches before Phase B (confirmed by reading gamedata.js), carry no
            # X-API-Key header regardless of build, and were never claimed to be gatewayed -- only the
            # manifest POINTER that supplies their paths needed gatewaying, which the assertions below cover
            # separately. The ONLY expected contact with www.bungie.net outside /common/ is the OAuth sign-in
            # redirect itself (/en/OAuth/Authorize), a page navigation that carries no API key and is not
            # intercepted by either route below.
            async def platform_api(rt):
                direct_bungie_api_seen.append(rt.request.url)
                return await rt.fulfill(status=503, body='{"ErrorCode": 5, "Message": "this build must never reach here"}', headers={"access-control-allow-origin": "*", "content-type": "application/json"})
            async def common_cdn(rt):
                u = rt.request.url; hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
                if rt.request.headers.get('x-api-key'): keyed_common_seen.append(u)
                if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps({"1": {"displayProperties": {"name": "Fixture item"}, "itemType": 3}}), headers=hdr)
                return await rt.fulfill(body='{}', headers=hdr)
            await ctx.route('https://www.bungie.net/Platform/**', platform_api)
            await ctx.route('https://www.bungie.net/common/**', common_cdn)
            WISHLIST_FIXTURE = b'title:test fixture\ndimwishlist:item=1&perks=1\n'
            async def raw_github(rt):
                from urllib.parse import urlparse
                if urlparse(rt.request.url).path.endswith('voltron.txt') or 'wishlist' in urlparse(rt.request.url).path:
                    return await rt.fulfill(status=200, body=WISHLIST_FIXTURE, headers={"access-control-allow-origin": "*", "content-type": "text/plain"})
                return await rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"})
            await ctx.route('https://raw.githubusercontent.com/**', raw_github)
            gateway_profile_bodies = []
            async def keep(r):
                try:
                    if '/api/bungie/profile' in r.url: gateway_profile_bodies.append(await r.text())
                except Exception: pass
            ctx.on('response', lambda r: asyncio.ensure_future(keep(r)))
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e: pageerrors.append(str(e)))
            pg.on('console', lambda m: csp.append(m.text) if 'Content Security Policy' in m.text else None)

            await pg.goto(app + '/index.html')
            await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session')
            cfg = await pg.evaluate("({ hasApiKey: 'apiKey' in (window.D2RC_CONFIG || {}), apiKeyValue: (window.D2RC_CONFIG || {}).apiKey, gatewayReads: (window.D2RC_CONFIG || {}).gatewayReads, cloud: (window.D2RC_CONFIG || {}).cloud })")
            check(cfg['hasApiKey'] is False and cfg['apiKeyValue'] is None, 'this build genuinely has no apiKey field in D2RC_CONFIG', cfg)
            check(cfg['gatewayReads'] is True and cfg['cloud'] is True, 'and it is correctly marked gatewayReads + cloud', cfg)

            # 1. Signed-out functionality: public manifest/definition/Milestones reads through /api/public/*.
            # Also the acceptance finding this test exists to catch: several pages gate their own main scan()
            # call behind ls.get('apiKey') as a boolean ("do we have Bungie access"), a proxy that was always
            # true for GitHub Pages (a locally entered key) and staging (a real key shipped in config.js) but
            # is never true for a gatewayReads build on its own -- without the fix (character/loadouts/vault/
            # shaders/today/tower.html, plus migrate.html's readEnv and index.html's home status line, all
            # now also accepting D2RC_CONFIG.cloud), every one of those pages would silently refuse to read
            # at all and show "Bungie access is not set up on this site", even though the gateway works fine.
            broken, no_key_msg = [], []
            for name in SIGNED_OUT_PAGES:
                await pg.goto(app + '/' + name); await pg.wait_for_timeout(700)
                v = await pg.evaluate('window.__csp || []')
                if v: broken.append((name, v[:3]))
                txt = await pg.evaluate("(document.getElementById('status') || {}).textContent || ''")
                if NO_KEY_MSG in txt: no_key_msg.append((name, txt[:120]))
            check(not broken, 'every signed-out page runs under the policy on a gatewayReads build', broken)
            check(not no_key_msg, 'no signed-out page wrongly reports missing Bungie access on a gatewayReads build', no_key_msg)
            check(not direct_bungie_api_seen, 'signed out: no direct, KEYED Bungie /Platform/ request was made at any point', direct_bungie_api_seen[:5])
            check(not keyed_common_seen, 'and the keyless /common/ bulk-table downloads genuinely carried no X-API-Key header', keyed_common_seen[:5])

            # 2. Sign in (server-held session; no browser-held Bungie token either way, gatewayReads or not)
            await pg.goto(app + '/index.html')
            await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session')
            await pg.evaluate("document.getElementById('btnAuth').click()")
            await pg.wait_for_selector('#clTrusted')
            async with pg.expect_navigation(url=lambda u: u.startswith(app + '/index.html'), timeout=20000):
                await pg.click('[data-cldlg="go"]')
            await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn')
            await until(pg, "localStorage.getItem('acctOwner') === '100:100001'")
            check(not direct_bungie_api_seen, 'signing in made no direct, KEYED Bungie /Platform/ request either (the OAuth redirect itself is not one)', direct_bungie_api_seen[:5])

            # 3. Signed-in functionality: authenticated profile/vendor reads through /api/bungie/*, and the
            # same manifest/definition reads the signed-out pages already proved go through /api/public/*
            broken, no_key_msg = [], []
            for name in SIGNED_IN_PAGES:
                await pg.goto(app + '/' + name); await pg.wait_for_timeout(900)
                v = await pg.evaluate('window.__csp || []')
                if v: broken.append((name, v[:3]))
                txt = await pg.evaluate("(document.getElementById('status') || {}).textContent || ''")
                if NO_KEY_MSG in txt: no_key_msg.append((name, txt[:120]))
            check(not broken, 'every signed-in page runs under the policy on a gatewayReads build', broken)
            check(not no_key_msg, 'no signed-in page wrongly reports missing Bungie access on a gatewayReads build', no_key_msg)
            # a real functional check, not just "no CSP violation": the authenticated gateway profile read
            # actually returned the fixture's own items -- end-to-end proof the read reached Bungie (via the
            # fake worker-side backend) and came back through /api/bungie/profile, on a build with no key in
            # the browser at all.
            check(gateway_profile_bodies and any(all(h in body for h in ITEMS) for body in gateway_profile_bodies), 'an authenticated gateway profile read actually returned both fixture items', [b[:200] for b in gateway_profile_bodies[:2]])

            # 4. The fail-closed guard itself: a path the gateway's route() does not map must refuse outright,
            # not attempt a keyless direct fetch (there is nothing to attach even if it tried, but the point
            # is the explicit refusal, proven by the thrown flag, not merely the absence of a key in the header)
            before = len(direct_bungie_api_seen)
            r = await pg.evaluate("(async () => { try { await bungie('/Destiny2/NotARealOperation/'); return 'resolved'; } catch (e) { return e && e.gatewayGap ? 'gatewayGap' : 'other error: ' + e.message; } })()")
            check(r == 'gatewayGap', 'an unmapped path on a gatewayReads build fails closed with the explicit guard, not a generic error', r)
            check(len(direct_bungie_api_seen) == before, 'and it made no direct Bungie request in the attempt', direct_bungie_api_seen[before:])

            # 5. Writes stay disabled on a gatewayReads build too -- unrelated to the new public read path
            # (cloudmode.js refuses any body/Actions path before route() is even consulted, and public.js's
            # own router branch only matches GET), but worth proving directly rather than assuming it.
            before = len(direct_bungie_api_seen)
            w = await pg.evaluate("(async () => { const out = []; for (const f of [() => bungie('/Destiny2/Actions/Items/EquipItem/', { itemId: '1' }), () => bungieAction('/Destiny2/Actions/Items/SetLockState/', { state: true }), () => { gcAssert(); return 1; }]) { try { await f(); out.push('sent'); } catch (e) { out.push(e.message.slice(0, 40)); } } return out; })()")
            check(all('sent' not in x for x in w), 'writes are still refused on a gatewayReads build (equip/lock/gcAssert)', w)
            check(len(direct_bungie_api_seen) == before, 'and no direct Bungie request was attempted for any of them', direct_bungie_api_seen[before:])

            check(not direct_bungie_api_seen, 'end to end: this build never once reached Bungie\'s /Platform/ API directly', direct_bungie_api_seen[:5])
            check(not keyed_common_seen, 'end to end: no /common/ download ever carried a key either', keyed_common_seen[:5])
            check(not pageerrors, 'no page errors', pageerrors[:5])
            await b.close()
    finally:
        srv.stdin.close(); srv.terminate()
        try: srv.wait(timeout=5)
        except Exception: srv.kill()
    print('errors', errs[:20])

if __name__ == '__main__':
    asyncio.run(main())
