# The host rules test routing relies on (tools/ops/netguard.py): lookalike and mentioned hosts are not the real one.
import asyncio, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import host_of, on_host, is_local, local_only, same_origin

errors = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)

for u in ['https://www.bungie.net/Platform/x', 'https://bungie.net/', 'http://WWW.Bungie.NET./a', 'https://www.bungie.net:443/a?b=1']:
    check(on_host(u, 'bungie.net'), 'is bungie.net: ' + u)
for u in ['https://evilbungie.net/', 'https://bungie.net.evil.example/', 'https://evil.example/?bungie.net', 'https://evil.example/bungie.net/x',
          'https://www.bungie.net@evil.example/', 'https://evil.example/#https://www.bungie.net', 'file:///home/bungie.net.png', 'data:text/plain,bungie.net', 'https://[bad', '']:
    check(not on_host(u, 'bungie.net'), 'is not bungie.net: ' + u)
check(on_host('https://raw.githubusercontent.com/a', 'bungie.net', 'githubusercontent.com'), 'any of several domains')
check(host_of('https://api.destinyitemmanager.com/loadout_share?shareId=a') == 'api.destinyitemmanager.com', 'exact host of the DIM share read')
for u in ['file:///home/claude/x.html', 'data:image/png;base64,AA', 'blob:http://127.0.0.1:5/x', 'about:blank', 'http://127.0.0.1:8123/a', 'http://localhost/a', 'http://[::1]:9/a']:
    check(is_local(u), 'stays on this machine: ' + u)
for u in ['https://www.bungie.net/', 'http://127.0.0.1.evil.example/', 'http://evil.example/?127.0.0.1', 'http://localhost.evil.example/', 'http://127.0.0.1@evil.example/', 'ftp://127.0.0.1/', 'wss://evil.example/']:
    check(not is_local(u), 'would leave this machine: ' + u)

# same_origin: an exact scheme+hostname+port match, never a substring (05M Phase 4 finding #4)
_BASE = 'http://127.0.0.1:54321/'
check(same_origin('http://127.0.0.1:54321/a/b?c=1', _BASE), 'same_origin: exact host and port matches')
check(not same_origin('http://127.0.0.1.evil.test/', _BASE), 'same_origin rejects: lookalike hostname suffix')
check(not same_origin('http://evil.test/?127.0.0.1', _BASE), 'same_origin rejects: the real host only in a query string')
check(not same_origin('http://127.0.0.1:54322/', _BASE), 'same_origin rejects: right host, wrong port')
check(not same_origin('https://127.0.0.1:54321/', _BASE), 'same_origin rejects: right host and port, wrong scheme')
check(not same_origin('not a url', _BASE), 'same_origin rejects: unparseable input')

# in a real browser: a route ending in local_only lets the local page load and nothing leave the machine
async def browser():
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import localserver
    srv, base = localserver.start()
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        pg = await b.new_page()
        finished = []
        pg.on('requestfinished', lambda r: finished.append(r.url))
        await pg.route('**/*', local_only)
        r = await pg.goto(base + 'manifest.webmanifest')
        check(r.ok, 'the local server still loads')
        for u in ['https://www.bungie.net/x', 'https://evilbungie.net/x', 'https://bungie.net.invalid/x', 'https://other.invalid/?127.0.0.1']:
            got = await pg.evaluate("u => fetch(u).then(() => 'loaded', () => 'blocked')", u)
            check(got == 'blocked', 'blocked: ' + u)
        check(all(is_local(u) for u in finished), 'nothing left the machine %s' % [u for u in finished if not is_local(u)])
        await b.close()
    srv.shutdown()

asyncio.run(browser())
print('errors', errors)
