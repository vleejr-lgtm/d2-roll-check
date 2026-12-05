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
W = {'v': '1', 'broken': False, 'log': [], 'keys': [], 'noworker': False}
DMG = {str(900 + i): {"hash": 900 + i, "displayProperties": {"name": "Type %d" % i}} for i in range(4)}
PLUGS = {str(7000 + i): {"hash": 7000 + i, "displayProperties": {"name": "Plug %d" % i}, "plug": {"plugCategoryIdentifier": "enhancements.v2_general", "energyCost": {"energyCost": 2}}, "investmentStats": [{"statTypeHash": 5, "value": i}], "preview": {"x": 1}} for i in range(400)}
P = lambda t: '/common/destiny2_content/json/en/%s-%s.json' % (t, W['v'])
LITE = {str(100 + i): {"hash": 100 + i, "displayProperties": {"name": "Item %d" % i, "icon": ""}, "itemType": 3, "itemTypeDisplayName": "Hand Cannon", "classType": 3, "inventory": {"tierType": 5, "bucketTypeHash": 1}} for i in range(6)}
STATS = {str(500 + i): {"hash": 500 + i, "displayProperties": {"name": "Stat %d" % i}} for i in range(12)}

async def route(rt):
    u = rt.request.url
    if '127.0.0.1' in u:
        if W['noworker'] and 'gamedata.worker.js' in u: return await rt.abort()
        return await rt.continue_()
    h = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
    ok = lambda r: json.dumps({"ErrorCode": 1, "Response": r})
    if '/common/destiny2_content/' in u:
        name = u.split('/en/')[1]; W['log'].append(name)
        if 'x-api-key' in rt.request.headers or 'authorization' in rt.request.headers: W['keys'].append(name)
        if W['broken']: return await rt.fulfill(status=503, body='down', headers=h)
        await asyncio.sleep(0.2)
        t = name.split('-')[0]
        body = LITE if t == 'DestinyInventoryItemLiteDefinition' else STATS if t == 'DestinyStatDefinition' else PLUGS if t == 'DestinyInventoryItemDefinition' else DMG if t == 'DestinyDamageTypeDefinition' else {}
        return await rt.fulfill(body=json.dumps(body), headers=h)
    if '/Platform/Destiny2/Manifest/' in u:
        tail = u.split('/Platform/Destiny2/Manifest/')[1].strip('/')
        if not tail:
            return await rt.fulfill(body=ok({"version": "v" + W['v'], "jsonWorldComponentContentPaths": {"en": {t: P(t) for t in ('DestinyInventoryItemLiteDefinition', 'DestinyStatDefinition', 'DestinyInventoryItemDefinition', 'DestinyDamageTypeDefinition')}}}), headers=h)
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

        mix = await page('armor.html'); await mix.evaluate(LOAD); before = len(W['log'])
        await mix.evaluate("Promise.all([entMany('DestinyDamageTypeDefinition', [900,901,902]), entMany('DestinyInventoryItemDefinition', [7001]), entMany('DestinyStatDefinition', [500,501])])")
        new = sorted(W['log'][before:])
        check([x for x in new if x.startswith('hash')] == ['hash DestinyInventoryItemDefinition/7001'] and 'DestinyDamageTypeDefinition-3.json' in new, 'several types asked at once are each answered by their own table %s' % new)
        await mix.evaluate("cacheSet('ent:DestinyInventoryItemDefinition:7001', null)"); await mix.close()
        # plug definitions: a long list makes the worker download the item table once and trim it here
        hits = lambda: [x for x in W['log'] if x.startswith('DestinyInventoryItemDefinition-')]
        s0 = len([x for x in W['log'] if x.startswith('hash DestinyInventoryItemDefinition/')])
        singles = lambda: [x for x in W['log'] if x.startswith('hash DestinyInventoryItemDefinition/')][s0:]
        ASK = "([a, n]) => entMany('DestinyInventoryItemDefinition', Array.from({length: n}, (_, i) => a + i)).then(o => Object.values(o))"
        d1 = await page('armor.html'); await d1.evaluate(LOAD)
        few = await d1.evaluate(ASK, [7000, 5])
        check(len(few) == 5 and not hits() and len(singles()) == 5, 'a handful of plugs: asked one by one, no item table')
        got = await d1.evaluate(ASK, [7010, 200])
        check(len(got) == 200 and len(hits()) == 1 and len(singles()) == 5, 'a long list: one item table download, no per hash requests (%s, %d)' % (hits(), len(singles())))
        want = dict(PLUGS['7010']); want.pop('preview')
        check(got[0] == want, 'the answer is the definition minus unused fields')
        check(await d1.evaluate("gameWorker.running() && !gameWorker.dead() && gameWorker.stats().localBuilds === 1"), 'built in the worker')
        rec = await d1.evaluate("cacheGet('defLocal').then(r => r && [r.path, r.count, r.groups])")
        check(rec and rec[1] == 400 and rec[2] == ['plugs-armor'], 'stored under its content path %s' % rec)
        d2 = await page('vault.html'); await d2.evaluate(LOAD)
        got = await d2.evaluate(ASK, [7300, 8])
        check(len(got) == 8 and len(hits()) == 1, 'a later page: no download')
        await d1.evaluate("document.querySelector('#btnRefresh') ? 0 : gameData.clear()")
        check(await d1.evaluate("Promise.all([cacheGet('defLocal'), cacheGet('defLocalChunk:plugs-armor')]).then(r => r.every(x => x === null))"), 'Re-download clears the local plug data')
        # a worker that cannot start: this page asks Bungie one by one and never downloads the item table itself
        W['noworker'] = True; before = (len(hits()), len(singles()))
        ctx2 = await b.new_context(service_workers='block'); await ctx2.route('**/*', route); await ctx2.add_init_script("localStorage.setItem('apiKey', 'k')")
        d3 = await ctx2.new_page(); d3.on('pageerror', lambda e: perr.append('noworker: ' + str(e)))
        await d3.goto(base + 'armor.html'); await d3.wait_for_function("typeof loadDefs === 'function'"); await d3.evaluate(LOAD)
        got = await d3.evaluate(ASK, [7000, 200])
        stats = await d3.evaluate("entMany('DestinyStatDefinition', [500,501,502]).then(o => Object.values(o).length)")
        check(len(got) == 200 and len(hits()) == before[0] and len(singles()) == before[1] + 200 and stats == 3, 'no worker: per hash for items, small tables still work')
        W['noworker'] = False
        # the build costs a few hundred MB: not on little or unreported memory, and not on a phone
        gates = {'2 GB': "Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => 2 })",
                 'memory not reported': "Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => undefined })",
                 'a phone': "Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => ({ mobile: true }) })",
                 'a phone asking for the desktop site': "Object.defineProperty(Screen.prototype, 'width', { get: () => 412 })"}
        for label, script in gates.items():
            before = (len(hits()), len(singles()))
            g = await b.new_context(service_workers='block'); await g.route('**/*', route); await g.add_init_script("localStorage.setItem('apiKey', 'k'); " + script)
            d4 = await g.new_page(); d4.on('pageerror', lambda e: perr.append('gate: ' + str(e)))
            await d4.goto(base + 'armor.html'); await d4.wait_for_function("typeof loadDefs === 'function'"); await d4.evaluate(LOAD)
            got = await d4.evaluate(ASK, [7000, 200])
            check(len(got) == 200 and len(hits()) == before[0] and len(singles()) == before[1] + 200 and await d4.evaluate("!buildOk"), label + ': no item table, Bungie is asked per hash')
            await g.close()
        # malformed messages straight to a worker: each refused, and it still answers a good one afterwards
        d5 = await page('armor.html'); await d5.evaluate(LOAD)
        got = await d5.evaluate("""async () => {
          const w = new Worker('gamedata.worker.js'), seen = new Map();
          w.onmessage = e => { if (e.data.id !== undefined) seen.set(e.data.id, e.data); };
          const paths = { DestinyStatDefinition: '/common/destiny2_content/json/en/DestinyStatDefinition-3.json' };
          const good = { op: 'answer', type: 'DestinyStatDefinition', hashes: [500, 501], man: { version: 'v3', paths } };
          const bad = [{ type: '__proto__' }, { hashes: ['__proto__'] }, { hashes: ['constructor', 500] }, { hashes: 'x' }, { op: 'clear' }, { man: null }, { man: { version: 'v3', paths: { DestinyStatDefinition: '//evil.example/x.json' } } }];
          bad.forEach((b, i) => w.postMessage(Object.assign({ id: i + 1 }, good, b)));
          for (const junk of [null, 5, 'x', {}, { id: 'x' }]) w.postMessage(junk);
          w.postMessage(Object.assign({ id: 99 }, good));
          for (let n = 0; n < 200 && seen.size < bad.length + 1; n++) await new Promise(r => setTimeout(r, 50));
          w.terminate();
          const last = seen.get(99) || {};
          return { refused: bad.filter((b, i) => (seen.get(i + 1) || {}).ok === false).length, of: bad.length, replies: seen.size, pairs: (last.pairs || []).map(p => p[0]) };
        }""")
        check(got['refused'] == got['of'] and got['replies'] == got['of'] + 1 and got['pairs'] == ['500', '501'], 'a worker refuses malformed messages and keeps working %s' % got)
        await d5.close()
        # a worker that answers with hostile names (and one that answers in a wrong shape): nothing leaks into the page
        for label, reply in (('hostile names', "self.postMessage({ id: q.id, part: JSON.parse('[[\"__proto__\",{\"polluted\":1}],[\"constructor\",{\"polluted\":2}]]') }); self.postMessage({ id: q.id, ok: true, pairs: [['prototype', {}]] });"),
                             ('wrong shape', "self.postMessage({ id: q.id, part: JSON.parse('{\"__proto__\":{\"polluted\":1}}') });")):
            g = await b.new_context(service_workers='block'); await g.add_init_script("localStorage.setItem('apiKey', 'k')")
            def answering(reply):
              async def stub(rt):
                if 'gamedata.worker.js' in rt.request.url: return await rt.fulfill(content_type='text/javascript', body='self.onmessage = e => { const q = e.data; ' + reply + ' };')
                await route(rt)
              return stub
            await g.route('**/*', answering(reply))
            d6 = await g.new_page(); d6.on('pageerror', lambda e: perr.append('stub: ' + str(e)))
            await d6.goto(base + 'armor.html'); await d6.wait_for_function("typeof loadDefs === 'function'"); await d6.evaluate(LOAD)
            res = await d6.evaluate("""entMany('DestinyStatDefinition', [500,501,502]).then(async o => ({ n: Object.keys(o).length, polluted: ({}).polluted === undefined && Object.getPrototypeOf(o) === Object.prototype,
              mem: [...entMem.keys()].filter(k => /proto|constructor/.test(k)).length, saved: await cacheGet('ent:DestinyStatDefinition:constructor').then(v => v === undefined) }))""")
            check(res == {'n': 3, 'polluted': True, 'mem': 0, 'saved': True}, 'worker with %s: nothing taken, the hashes still answered %s' % (label, res))
            await g.close()
        # Settings, Data & Privacy: the switch and the removal touch the plug copy only; the worker stops after a rest
        sctx = await b.new_context(service_workers='block', viewport={'width': 1280, 'height': 900}); await sctx.route('**/*', route); await sctx.add_init_script("localStorage.setItem('apiKey', 'k')")
        s1 = await sctx.new_page(); s1.on('pageerror', lambda e: perr.append('settings: ' + str(e)))
        await s1.goto(base + 'index.html#settings'); await s1.wait_for_function("typeof loadDefs === 'function'"); await s1.evaluate(LOAD)
        await s1.evaluate("cacheSet('loadouts:B1:42', { mine: 1 }); localStorage.setItem('tags', '{\"1\":1}')")
        await s1.evaluate(ASK, [7010, 200])
        check(await s1.evaluate(KV, 'defLocal') != 'none' and await s1.evaluate("gameWorker.running()"), 'a copy is built by the worker')
        await s1.wait_for_function("!gameWorker.running()", timeout=30000)
        check(True, 'the worker is stopped after 15 quiet seconds')
        await s1.reload(); await s1.wait_for_selector('#localDefsOn')
        await s1.wait_for_function("document.querySelector('#localDefsState').textContent === 'A copy is saved.'")
        # a click on the explanation does nothing; turning it off asks first, and Cancel keeps the copy (05K.1)
        await s1.click('#localDefsHelp')
        check(await s1.evaluate("document.getElementById('localDefsOn').checked && localStorage.getItem('localDefs') === null"), 'clicking the explanation does not toggle the setting')
        await s1.click('#localDefsOn'); await s1.click('#uicNo')
        check(await s1.evaluate("cacheGet('defLocal').then(c => !!c && document.getElementById('localDefsOn').checked && localStorage.getItem('localDefs') === null)"), 'Cancel keeps the setting and the saved copy')
        await s1.click('#localDefsOn'); await s1.click('#uicOk')
        await s1.wait_for_function("document.querySelector('#localDefsState').textContent === 'Off. No copy is saved.'")
        kept = await s1.evaluate("Promise.all([cacheGet('defLocal'), cacheGet('defLocalChunk:plugs-armor'), cacheGet('loadouts:B1:42')]).then(r => [r[0], r[1], r[2] && r[2].mine, localStorage.getItem('tags'), localStorage.getItem('localDefs')])")
        check(kept == [None, None, 1, '{"1":1}', '0'], 'off: the copy is removed, builds and tags stay %s' % kept)
        before = (len(hits()), len(singles()))
        await s1.reload(); await s1.wait_for_function("typeof loadDefs === 'function'"); await s1.evaluate(LOAD)
        got = await s1.evaluate(ASK, [7220, 160])
        check(len(got) == 160 and len(hits()) == before[0] and len(singles()) == before[1] + 160, 'off: no item table, Bungie is asked per hash')
        os.makedirs('/home/claude/tests', exist_ok=True)
        await s1.reload(); await s1.wait_for_selector('#localDefsOn'); await s1.locator('#setData').screenshot(path='/home/claude/tests/localdefs_settings.png')
        await s1.set_viewport_size({'width': 390, 'height': 844}); await s1.reload(); await s1.wait_for_selector('#localDefsOn'); await s1.wait_for_timeout(500); await s1.evaluate('window.scrollTo(0, 0)'); check(await s1.evaluate('''(() => { const r = document.querySelector("#setData").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5; })()'''), 'on a phone the section fits the screen'); await s1.locator('#setData').screenshot(path='/home/claude/tests/localdefs_settings_phone.png')
        await sctx.close()
        # the deployment switch (config.js localDefs: false): a saved copy is not read, your own choice is left alone
        octx = await b.new_context(service_workers='block'); await octx.route('**/*', route); await octx.add_init_script("localStorage.setItem('apiKey', 'k')")
        o1 = await octx.new_page(); o1.on('pageerror', lambda e: perr.append('site off: ' + str(e)))
        await o1.goto(base + 'index.html#settings'); await o1.wait_for_function("typeof loadDefs === 'function'"); await o1.evaluate(LOAD)
        await o1.evaluate(ASK, [7010, 200])
        check(await o1.evaluate(KV, 'defLocal') != 'none', 'a copy is saved before the site switch')
        async def offcfg(rt): await rt.fulfill(content_type='text/javascript', body='window.D2RC_CONFIG = { localDefs: false };')
        await octx.route('**/config.js*', offcfg)
        before = (len(hits()), len(singles()))
        await o1.reload(); await o1.wait_for_selector('#localDefsOn')
        await o1.wait_for_function("document.querySelector('#localDefsState').textContent === 'Turned off for this site. The saved copy is not used.'")
        ui = await o1.evaluate("[document.getElementById('localDefsOn').disabled, document.getElementById('localDefsOn').checked, document.getElementById('localDefsClear').disabled, localStorage.getItem('localDefs')]")
        check(ui == [True, False, False, None], 'site off: the box is locked, removal is offered, your choice is untouched %s' % ui)
        await o1.evaluate(LOAD); got = await o1.evaluate(ASK, [7220, 160])
        check(len(got) == 160 and len(hits()) == before[0] and len(singles()) == before[1] + 160 and await o1.evaluate(KV, 'defLocal') != 'none', 'site off: the copy is not read, Bungie is asked per hash, nothing is deleted on its own')
        await o1.click('#localDefsClear')
        await o1.wait_for_function("document.querySelector('#localDefsState').textContent === 'Turned off for this site.'")
        check(await o1.evaluate(KV, 'defLocal') == 'null', 'site off: Remove the copy still removes it')
        await octx.close()
        check(not W['keys'], 'still no key or token on any definition file %s' % W['keys'])
        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
