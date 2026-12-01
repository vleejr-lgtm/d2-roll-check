# The production sign-in (Public Bungie client) after 05I removed the optional token proxy: the redirect back with a
# code is exchanged directly with Bungie, no refresh token is stored, a refresh token left by the removed path is
# deleted on load without ending the sign-in, and an old config.js that still names tokenProxy is ignored.
import json, asyncio, time
from playwright.async_api import async_playwright
import sys, os
from urllib.parse import urlparse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:400]))
    if not c: errs.append(m)
ok = lambda r: {"ErrorCode": 1, "Response": r}

async def main():
    srv, base = localserver.start()
    async with async_playwright() as p:
        b = await p.chromium.launch(); ctx = await b.new_context()
        calls = []
        async def route(rt):
            u = rt.request.url
            if u.startswith(base):
                if u.endswith('config.js'): return await rt.fulfill(body='window.D2RC_CONFIG = { apiKey: "abcdefABCDEF123456", clientId: "12345", tokenProxy: "https://proxy.invalid" };', content_type='text/javascript')
                return await rt.continue_()
            calls.append((rt.request.method, u, rt.request.post_data or '', dict(rt.request.headers)))
            cors = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
            if rt.request.method == 'OPTIONS': return await rt.fulfill(status=204, headers=cors)
            if '/App/OAuth/Token/' in u: return await rt.fulfill(body=json.dumps({"access_token": "PUBLIC-TOKEN", "expires_in": 3600, "membership_id": "42", "refresh_token": "SHOULD-NOT-BE-KEPT"}), headers=cors)
            if 'GetMembershipsForCurrentUser' in u: body = ok({'bungieNetUser': {'membershipId': '42'}, 'destinyMemberships': [{'membershipType': 3, 'membershipId': '420'}], 'primaryMembershipId': '420'})
            elif urlparse(u).hostname == 'www.bungie.net': body = {"ErrorCode": 5, "Message": "maintenance"}
            else: return await rt.abort()
            await rt.fulfill(body=json.dumps(body), headers=cors)
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); pe = []; pg.on('pageerror', lambda e: pe.append(str(e)))

        # a leftover from the removed path: the refresh token goes, the current sign-in stays
        await pg.goto(base + 'today.html')
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({ token: 'OLD-ACCESS', exp: Date.now() + 3000e3, bnetId: '42', refresh: 'OLD-REFRESH', rexp: Date.now() + 9e9 }))")
        await pg.goto(base + 'shaders.html'); await pg.wait_for_timeout(300)
        a = json.loads(await pg.evaluate("localStorage.getItem('auth')"))
        check('refresh' not in a and 'rexp' not in a and a['token'] == 'OLD-ACCESS' and a['bnetId'] == '42', 'a stored refresh token is deleted on load; the access token and account stay', a)

        await pg.evaluate("localStorage.clear(); sessionStorage.setItem('oauthState', 'st-1'); sessionStorage.setItem('returnTo', 'index.html#settings')")
        calls.clear()
        await pg.goto(base + 'index.html?code=the-code&state=st-1'); await pg.wait_for_timeout(1500)
        t = [c for c in calls if '/App/OAuth/Token/' in c[1] and c[0] == 'POST']
        check(len(t) == 1 and t[0][1] == 'https://www.bungie.net/Platform/App/OAuth/Token/' and 'grant_type=authorization_code' in t[0][2] and 'code=the-code' in t[0][2] and 'client_id=12345' in t[0][2] and 'secret' not in t[0][2],
              'the code is exchanged once, directly with Bungie, as a public client', [c[1:3] for c in t])
        a = json.loads(await pg.evaluate("localStorage.getItem('auth')") or '{}')
        check(a.get('token') == 'PUBLIC-TOKEN' and a.get('bnetId') == '42' and abs(a.get('exp', 0) - time.time() * 1000 - 3600e3) < 30e3 and set(a) == {'token', 'exp', 'bnetId'}, 'signed in for about an hour; nothing else stored', a)
        check('SHOULD-NOT-BE-KEPT' not in await pg.evaluate("JSON.stringify([{...localStorage}, {...sessionStorage}])"), 'a refresh token in the answer is not kept')
        check(not any('proxy.invalid' in c[1] for c in calls) and await pg.evaluate("typeof tokenProxy") == 'undefined', 'a stale tokenProxy setting is ignored: no proxy code, no request to it')
        check('code=' not in pg.url, 'the code is removed from the address', pg.url)
        calls.clear()
        await pg.evaluate("sessionStorage.setItem('oauthState', 'st-2')")
        await pg.goto(base + 'index.html?code=forged&state=other'); await pg.wait_for_timeout(600)
        check(not any('/App/OAuth/Token/' in c[1] for c in calls), 'a response that does not match this browser session is refused')
        check(not pe, 'no page errors', pe)
        await b.close()
    srv.shutdown()

asyncio.run(main())
print('errors', errs)
