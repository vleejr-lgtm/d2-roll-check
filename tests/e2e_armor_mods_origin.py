"""05J owner acceptance (staging dca19d07): Armor Triage showed "Could not load mods: Origin header does not match the provided API key."
Root cause (traced in docs/05j-armor-mods-origin-investigation.md): staging pages read the profile through the app Worker (server side
key, no browser Origin) but read item definitions straight from Bungie from the browser, so Bungie checks the page origin against the
key's registered Origin. This test keeps the failure visible and plain, never lets missing definitions pass as an empty mod list, and
checks the healthy path still renders mods. Mocked Bungie, no key is ever shown. No live mutation."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
ARM = '3100000000'
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
MSG = 'Origin header does not match the provided API key.'
MODE = {'fail': False, 'n': 0}

async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1400, 'height': 1000})
        base_route = make_route(STATE)
        async def route(rt):
            u = rt.request.url
            if MODE['fail'] and '/Destiny2/Manifest/Destiny' in u and u.rstrip('/').split('/')[-1].isdigit():
                MODE['n'] += 1
                return await rt.fulfill(body=json.dumps({"ErrorCode": 2107, "ErrorStatus": "OriginHeaderDoesNotMatchKey", "Message": MSG, "Response": None}),
                                        headers={"access-control-allow-origin": "*", "content-type": "application/json"})
            return await base_route(rt)
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await pg.goto(BASE + 'loadouts.html')
        await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','SECRETKEY1234'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}));")
        await pg.goto(BASE + 'armor.html'); await pg.reload()
        await pg.wait_for_selector('.acard', timeout=30000); await pg.wait_for_function("typeof byId === 'function' && !!byId('%s')" % ARM, timeout=30000)
        # healthy path first: the mods render
        await pg.evaluate("id => openArmor(byId(id))", ARM); await pg.wait_for_selector('#dMods .modslot', timeout=15000)
        check(await pg.evaluate("document.querySelectorAll('#dMods .modslot').length") > 0, 'healthy: mod slots are drawn')
        # origin refusal on every definition read, from a clean page (fresh definition cache)
        await pg.evaluate("""async () => { const d = await indexedDB.databases(); await Promise.all(d.map(x => new Promise(r => { const q = indexedDB.deleteDatabase(x.name); q.onsuccess = q.onerror = q.onblocked = () => r(); }))); }""")
        MODE['fail'] = True
        await pg.reload(); await pg.wait_for_selector('.acard', timeout=30000)
        await pg.wait_for_function("typeof byId === 'function' && !!byId('%s')" % ARM, timeout=30000)
        n0 = MODE['n']
        await pg.evaluate("id => { for (const k of Object.keys(MODS)) delete MODS[k]; openArmor(byId(id)); }", ARM)
        await pg.wait_for_selector('#dMods [role=alert]', timeout=20000)
        txt = await pg.evaluate("document.getElementById('dMods').innerText")
        html = await pg.evaluate("document.getElementById('dMods').innerHTML")
        check('Could not load mods' in txt, 'the failure is shown, not an empty or missing mod list')
        check('Bungie did not accept the access key' in txt and 'tell the app owner' in txt, 'player sentence: what happened and the next step')
        check('Origin header' not in txt.split('Details')[0], 'the raw Bungie wording is not in the main sentence')
        check('Origin header does not match' in html and 'Details' in txt, 'the underlying failure is kept under Details (nothing concealed)')
        check('SECRETKEY1234' not in html and 'SECRETKEY1234' not in txt, 'no API key is shown')
        check(await pg.evaluate("!!document.getElementById('dModsRetry')"), 'a Try again button is offered')
        n1 = MODE['n']
        check(0 < n1 - n0 <= 12, 'a deterministic origin refusal is not retried in a long loop (%d definition requests)' % (n1 - n0))
        # recovery: once Bungie accepts the key, Try again loads the mods
        MODE['fail'] = False
        await pg.click('#dModsRetry'); await pg.wait_for_selector('#dMods .modslot', timeout=20000)
        check(True, 'Try again recovers when Bungie accepts the key')
        # Bungie's own codes: 2107 is the origin error; 2108 (AccessNotPermittedByApplicationScope) is a different problem and must not be worded as one
        r = await pg.evaluate("""() => { const a = bungieError({ ErrorCode: 2107, ErrorStatus: 'OriginHeaderDoesNotMatchKey', Message: 'Something else entirely' }), b = bungieError({ ErrorCode: 2108, ErrorStatus: 'AccessNotPermittedByApplicationScope', Message: 'Access not permitted by application scope.' }), c = bungieError({ ErrorCode: 1672, ErrorStatus: 'X', Message: 'Origin header does not match the provided API key.' });
            return [!!a.originBlocked, !!b.originBlocked, b.message, !!c.originBlocked, b.code]; }""")
        check(r[0] is True, 'ErrorCode 2107 is the origin error even with other wording')
        check(r[1] is False and r[2] == 'Access not permitted by application scope.' and r[4] == 2108, 'ErrorCode 2108 (application scope) keeps its own message and is not an origin error (%s)' % r[2])
        check(r[3] is True, 'the origin wording is still recognised under another code')
        # source guards: both armor kinds go through the one loader (no per kind branch that could skip the check)
        src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'armor.html'), encoding='utf-8').read()
        check('entFailed(defs)' in src and 'throw miss.first' in src, 'loadMods refuses missing definitions instead of drawing empty slots')
        await b.close()
    srv.shutdown()
    print('errors', errors)
asyncio.run(main())
