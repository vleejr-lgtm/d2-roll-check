"""05K shared game data in real pages (http origin, Bungie fully mocked): the item names are downloaded once for all
pages and tabs, the older weapons only copy is used while current and replaced after, a failed update stops with an
error and leaves the saved copy, many lookups of one small type read the whole table, no definition request carries the API key."""
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from playwright.async_api import async_playwright

errors = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)
W = {'v': '1', 'broken': False, 'log': [], 'keys': []}
P = lambda t: '/common/destiny2_content/json/en/%s-%s.json' % (t, W['v'])
LITE = {str(100 + i): {"hash": 100 + i, "displayProperties": {"name": "Item %d" % i, "icon": ""}, "itemType": 3, "itemTypeDisplayName": "Hand Cannon", "classType": 3, "inventory": {"tierType": 5, "bucketTypeHash": 1}} for i in range(6)}
STATS = {str(500 + i): {"hash": 500 + i, "displayProperties": {"name": "Stat %d" % i}} for i in range(12)}

async def route(rt):
    u = rt.request.url
    if '127.0.0.1' in u: return await rt.continue_()
    h = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
    ok = lambda r: json.dumps({"ErrorCode": 1, "Response": r})
    if '/common/destiny2_content/' in u:
        name = u.split('/en/')[1]; W['log'].append(name)
        if 'x-api-key' in rt.request.headers or 'authorization' in rt.request.headers: W['keys'].append(name)
        if W['broken']: return await rt.fulfill(status=503, body='down', headers=h)
        await asyncio.sleep(0.2)
        t = name.split('-')[0]
        body = LITE if t == 'DestinyInventoryItemLiteDefinition' else STATS if t == 'DestinyStatDefinition' else {}
        return await rt.fulfill(body=json.dumps(body), headers=h)
    if '/Platform/Destiny2/Manifest/' in u:
        tail = u.split('/Platform/Destiny2/Manifest/')[1].strip('/')
        if not tail:
            return await rt.fulfill(body=ok({"version": "v" + W['v'], "jsonWorldComponentContentPaths": {"en": {t: P(t) for t in ('DestinyInventoryItemLiteDefinition', 'DestinyStatDefinition')}}}), headers=h)
        W['log'].append('hash ' + tail)
        return await rt.fulfill(body=ok({"hash": int(tail.split('/')[1]), "displayProperties": {"name": "single"}}), headers=h)
    return await rt.abort()

lite = lambda: [x for x in W['log'] if x.startswith('DestinyInventoryItemLite')]
LOAD = "(async () => { await loadDefs(); return { n: Object.keys(state.defs).length, c: (state.defs['100'] || {}).c }; })()"
KV = "k => cacheGet(k).then(v => v === undefined ? 'none' : v === null ? 'null' : v.version || v.path || 'set')"

async def main():
    srv, base = localserver.start()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(service_workers='block')
        await ctx.route('**/*', route)
        await ctx.add_init_script("localStorage.setItem('apiKey', 'k')")
        perr = []
        async def page(name):
            pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(name + ': ' + str(e)))
            await pg.goto(base + name); await pg.wait_for_function("typeof loadDefs === 'function' || typeof loadManifest === 'function'")
            return pg

        a, c = await page('index.html'), await page('armor.html')
        r = await asyncio.gather(a.evaluate(LOAD), c.evaluate(LOAD))
        check(len(lite()) == 1 and all(x['n'] == 6 for x in r) and r[0]['c'] == 3, 'two pages opened together: one item names download, the same data (%s)' % lite())
        for name in ('vault.html', 'character.html', 'today.html', 'vendors.html', 'tower.html', 'loadouts.html', 'migrate.html'):
            pg = await page(name); got = await pg.evaluate(LOAD)
            check(got['n'] == 6, name + ' reads the shared names')
            await pg.close()
        pg = await page('shaders.html')
        await pg.evaluate("loadManifest()")
        check(await pg.evaluate("Object.keys(state.defs).length") == 6, 'shaders.html reads the shared names')
        await pg.close()
        # the shader list needs the table itself once; nothing else downloaded it again
        check(len(lite()) <= 2, 'no page downloaded the names again (the shader list may read the table once): %d' % len(lite()))

        # the older weapons only copy: used while current, replaced and removed after an update
        await a.evaluate("cacheSet('manifest2', { version: 'v1', data: { 7: { n: 'Old copy' } } })")
        await a.reload(); n = len(lite())
        check((await a.evaluate(LOAD))['n'] == 1 and len(lite()) == n, 'a current manifest2 is still used, without a download')
        W['v'] = '2'
        await a.reload()
        got = await a.evaluate(LOAD); await a.wait_for_timeout(300)
        check(got['n'] == 6 and len(lite()) == n + 1 and await a.evaluate(KV, 'manifest2') == 'null' and await a.evaluate(KV, 'manifestArmor') == 'v2', 'update: one download, saved once as the shared copy, the old duplicate removed')

        # many lookups of one small type: the table, not a request each
        before = len(W['log'])
        got = await a.evaluate("entMany('DestinyStatDefinition', [500,501,502,503,504,505,506,507,508,509]).then(o => Object.values(o).map(d => d.displayProperties.name))")
        new = W['log'][before:]
        check(len(got) == 10 and got[0] == 'Stat 0' and new == ['DestinyStatDefinition-2.json'], 'ten stats: one table request %s' % new)
        saved = await a.evaluate("Promise.all([500,501,502,503,504,505,506,507,508,509].map(h => cacheGet('ent:DestinyStatDefinition:' + h))).then(r => r.filter(c => c && c.v === state.manVer && c.d.hash).length)")
        check(saved == 10, 'every table answer is saved on its own before the call returns (%d of 10)' % saved)
        c2 = await page('armor.html'); await c2.evaluate(LOAD); before = len(W['log'])
        one = await c2.evaluate("ent('DestinyStatDefinition', 511).then(d => d.displayProperties.name)")
        miss = await c2.evaluate("ent('DestinyStatDefinition', 999).then(d => d.displayProperties.name)")
        check(one == 'Stat 11' and miss == 'single' and W['log'][before:] == ['hash DestinyStatDefinition/999'], 'another page reads the saved table; only a hash it lacks is asked for %s' % W['log'][before:])
        check(not W['keys'], 'definition files are requested without the API key or a token %s' % W['keys'])

        # a failed update: the page stops with an error, the saved copy is not overwritten and not used as current
        W['v'] = '3'; W['broken'] = True
        await c2.reload()
        got = await c2.evaluate("loadDefs().then(() => 'loaded', () => 'error:' + (state.defs ? 'defs' : 'none'))")
        check(got == 'error:none' and await c2.evaluate(KV, 'manifestArmor') == 'v2', 'update fails: an error, no old names in use, saved copy kept (%s)' % got)
        W['broken'] = False
        await c2.reload(); await c2.evaluate(LOAD)
        check(await c2.evaluate(KV, 'manifestArmor') == 'v3', 'the next load gets the new version')
        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
