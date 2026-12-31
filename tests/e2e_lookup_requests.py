"""Issue 230: how many definition reads a signed-out, cold, phone-sized visit to Weapon Lookup costs, and what happens when the
public limit of 120 a minute refuses some. On the built cloud site with the real worker and its real limit, a fake Bungie.
  A. a weapon whose perks fit under the limit opens at once: mod and masterwork options are not read until asked for, then
     each once, and a recommended roll that names a masterwork still previews it.
  B. a weapon that does not fit: the panel says it is waiting, sends nothing until the time the server asked for is over,
     and then finishes by itself; no error. Closing a waiting panel stops its reads.
  D. a weapon shaped like the real one reads only what is shown or counted; the rest on demand.
D2_COUNT_ONLY=1 only prints the counts, so the same script measures an older build. Needs: npm ci in worker/app."""
import asyncio, json, os, re, subprocess, time
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(HERE)
ONLY = os.environ.get('D2_COUNT_ONLY') == '1'
errs = []
def check(c, m, x=None):
    if ONLY: return
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:600]), flush=True)
    if not c: errs.append(m)
CAT_PERKS, CAT_INTR, CAT_MODS = 4241085061, 3956125808, 2685412949
S_RANGE, S_HAND = 11, 13
lite, ents = {}, {}
def item(h, name, typ, cat, stats=()):
    d = {"hash": h, "displayProperties": {"name": name, "icon": "/p.png"}, "itemTypeDisplayName": typ, "plug": {"plugCategoryIdentifier": cat},
         "investmentStats": [{"statTypeHash": s, "value": v} for s, v in stats]}
    ents['/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/%d/' % h] = d
    lite[str(h)] = {"displayProperties": d["displayProperties"], "itemTypeDisplayName": typ, "itemType": 19}
def define(t, h, v): ents['/Platform/Destiny2/Manifest/%s/%d/' % (t, h)] = dict(v, hash=h)
def weapon(W, base, per_column, mods, mws):
    """A weapon with four perk columns of per_column perks, a mod socket and a masterwork socket."""
    cats = [('barrels', 'Barrel'), ('magazines', 'Magazine'), ('frames', 'Trait'), ('frames', 'Trait')]
    cols = []
    for c, (cat, typ) in enumerate(cats):
        hs = [base + c * 100 + n for n in range(per_column)]; cols.append(hs)
        for h in hs: item(h, 'Perk %d' % h, typ, cat)
    modh = [base + 500 + n for n in range(mods)]; mwh = [base + 700 + n for n in range(mws)]
    for h in modh: item(h, 'Mod %d' % h, 'Weapon Mod', 'v400.weapon.mod_guns')
    for n, h in enumerate(mwh): item(h, 'Masterworked %d' % h, 'Masterwork', 'v400.plugs.weapons.masterworks.stat.range', [(S_RANGE, 1 + n % 10)])
    define('DestinyPlugSetDefinition', base + 1, {"reusablePlugItems": [{"plugItemHash": h, "currentlyCanRoll": True} for h in cols[0]]})
    for n, hs in enumerate(cols): define('DestinyPlugSetDefinition', base + 1 + n, {"reusablePlugItems": [{"plugItemHash": h, "currentlyCanRoll": True} for h in hs]})
    define('DestinyPlugSetDefinition', base + 5, {"reusablePlugItems": [{"plugItemHash": h} for h in mwh]})
    define('DestinyPlugSetDefinition', base + 6, {"reusablePlugItems": [{"plugItemHash": h} for h in modh]})
    entries = [{"socketTypeHash": 803, "singleInitialItemHash": hs[0], "randomizedPlugSetHash": base + 1 + n} for n, hs in enumerate(cols)]
    entries += [{"socketTypeHash": 801, "singleInitialItemHash": mwh[0], "reusablePlugSetHash": base + 5},
                {"socketTypeHash": 802, "singleInitialItemHash": modh[0], "reusablePlugSetHash": base + 6}]
    w = {"hash": W, "displayProperties": {"name": "Cannon %d" % W, "icon": "/w.png"}, "itemTypeDisplayName": "Hand Cannon",
         "investmentStats": [{"statTypeHash": S_RANGE, "value": 40}], "stats": {"statGroupHash": 600, "stats": {}},
         "sockets": {"socketEntries": entries, "socketCategories": [{"socketCategoryHash": CAT_PERKS, "socketIndexes": [0, 1, 2, 3]}, {"socketCategoryHash": CAT_MODS, "socketIndexes": [4, 5]}]}}
    ents['/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/%d/' % W] = w
    lite[str(W)] = {"displayProperties": w["displayProperties"], "itemTypeDisplayName": "Hand Cannon", "itemType": 3, "inventory": {"tierType": 5, "bucketTypeHash": 1498876634}}
    return {'cols': cols, 'mods': modh, 'mws': mwh}
FITS, BIG, OTHER = 9000, 9001, 9002
a = weapon(FITS, 10000, 8, 20, 30)      # 32 perks, 50 mod and masterwork options: all of it under one minute's allowance
b = weapon(BIG, 20000, 36, 20, 30)     # 144 perks: more than a minute's allowance by itself
weapon(OTHER, 30000, 36, 2, 2)
# shaped like the real Fatebringer (issue 230 follow-up): every perk has an enhanced twin of the same name, a kill tracker
# socket sits among the perks, empty and cosmetic sockets have defaults, mods come in pairs, masterworks in tiers
def real(W, base):
    cols, every = [], {'enh': [], 'trackers': [], 'blank': []}
    for c, (cat, typ, pairs) in enumerate((('barrels', 'Barrel', 14), ('magazines', 'Magazine', 14), ('frames', 'Trait', 12), ('frames', 'Trait', 12))):
        hs = []
        for n in range(pairs):
            for enh in (0, 1):
                h = base + c * 100 + n * 2 + enh; hs.append(h)
                item(h, 'Twin %d %d' % (c, n), ('Enhanced ' if enh else '') + typ, cat, [(S_RANGE, 2 + 2 * enh)])
                if enh: every['enh'].append(h)
        cols.append(hs); define('DestinyPlugSetDefinition', base + 1 + c, {"reusablePlugItems": [{"plugItemHash": h, "currentlyCanRoll": True} for h in hs]})
    every['trackers'] = [base + 400 + n for n in range(15)]
    for h in every['trackers']: item(h, 'Tracker %d' % h, 'Kill Tracker', 'v400.plugs.weapons.masterworks.trackers')
    blanks = [base + 450, base + 451, base + 452]; every['blank'] = blanks
    for h, nm in zip(blanks, ('Default Shader', 'Empty Memento Socket', 'Empty Mod Socket')): item(h, nm, '', 'shader')
    mods = [base + 500 + n for n in range(20)]
    for n, h in enumerate(mods): item(h, 'Pair Mod %d' % (n // 2), 'Enhanced Weapon Mod' if n % 2 else 'Weapon Mod', 'v400.weapon.mod_guns')
    mws, keep = [], []
    for n in range(1, 10):
        h = base + 700 + n; mws.append(h); item(h, 'Tier %d: Range' % n, 'Masterwork', 'v400.plugs.weapons.masterworks.stat.range', [(S_RANGE, n)])
    for n in range(3):
        h = base + 750 + n; mws.append(h); keep.append(h); item(h, 'Masterworked: Range', '', 'v400.plugs.weapons.masterworks.stat.range', [(S_RANGE, 10)])
    for k, hs in ((5, mws), (6, [blanks[2]] + mods), (7, every['trackers'])): define('DestinyPlugSetDefinition', base + k, {"reusablePlugItems": [{"plugItemHash": h} for h in hs]})
    entries = [{"socketTypeHash": 803, "singleInitialItemHash": hs[0], "randomizedPlugSetHash": base + 1 + n} for n, hs in enumerate(cols)]
    entries += [{"socketTypeHash": 801, "singleInitialItemHash": mws[0], "reusablePlugSetHash": base + 5},
                {"socketTypeHash": 802, "singleInitialItemHash": blanks[2], "reusablePlugSetHash": base + 6},
                {"socketTypeHash": 804, "singleInitialItemHash": every['trackers'][0], "reusablePlugSetHash": base + 7},
                {"socketTypeHash": 805, "singleInitialItemHash": blanks[0]}, {"socketTypeHash": 803, "singleInitialItemHash": blanks[1]}]
    w = {"hash": W, "displayProperties": {"name": "Cannon %d" % W, "icon": "/w.png"}, "itemTypeDisplayName": "Hand Cannon",
         "investmentStats": [{"statTypeHash": S_RANGE, "value": 40}], "stats": {"statGroupHash": 600, "stats": {}},
         "sockets": {"socketEntries": entries, "socketCategories": [{"socketCategoryHash": CAT_PERKS, "socketIndexes": [0, 1, 2, 3, 6]}, {"socketCategoryHash": CAT_MODS, "socketIndexes": [4, 5, 8]}, {"socketCategoryHash": 2048875504, "socketIndexes": [7]}]}}
    ents['/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/%d/' % W] = w
    lite[str(W)] = {"displayProperties": w["displayProperties"], "itemTypeDisplayName": "Hand Cannon", "itemType": 3, "inventory": {"tierType": 5, "bucketTypeHash": 1498876634}}
    return dict(every, cols=cols, mods=mods, mws=mws, keep=keep)
REAL = 9003
r = real(REAL, 40000)
define('DestinySocketTypeDefinition', 804, {"plugWhitelist": [{"categoryIdentifier": "v400.plugs.weapons.masterworks.trackers"}, {"categoryIdentifier": "v400.weapon.mod_empty"}]})
define('DestinySocketTypeDefinition', 805, {"plugWhitelist": [{"categoryIdentifier": "shader"}]})
for t, h, v in (('DestinySocketTypeDefinition', 801, {"plugWhitelist": [{"categoryIdentifier": "v400.plugs.weapons.masterworks.stat.range"}]}),
                ('DestinySocketTypeDefinition', 802, {"plugWhitelist": [{"categoryIdentifier": "v400.weapon.mod_guns"}]}),
                ('DestinySocketTypeDefinition', 803, {"plugWhitelist": [{"categoryIdentifier": "frames"}]}),
                ('DestinyStatDefinition', S_RANGE, {"displayProperties": {"name": "Range"}}), ('DestinyStatDefinition', S_HAND, {"displayProperties": {"name": "Handling"}}),
                ('DestinyStatGroupDefinition', 600, {"scaledStats": [{"statHash": S_RANGE, "maximumValue": 100, "displayInterpolation": [{"value": 0, "weight": 0}, {"value": 100, "weight": 100}]}]})):
    define(t, h, v)
async def until(p, expr, timeout=30):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if await p.evaluate('!!(' + expr + ')'): return True
        except Exception: pass
        await asyncio.sleep(0.05)
    raise Exception('timed out waiting for ' + expr)
READY = "document.querySelector('#dbody .pcols .pcol') || document.querySelector('#dbody .dloading.err')"
async def main():
    async with async_playwright() as pw:
        srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
        def ask(cmd): srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
        try:
            info = json.loads(srv.stdout.readline()); app = info['origin']
            ask('definitions ' + json.dumps(ents))
            ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}))
            br = await pw.chromium.launch(args=['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'])
            hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
            async def outside(rt):
                u = rt.request.url
                if u.startswith(app): return await rt.continue_()
                if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps(lite), headers=hdr)
                if u.endswith('.txt'): return await rt.fulfill(body='title:Test list\ndimwishlist:item=%d&perks=%d,%d,%d\n' % (FITS, a['cols'][2][1], a['cols'][3][1], a['mws'][9]), headers=dict(hdr, **{'content-type': 'text/plain'}))
                await rt.fulfill(status=404, body='', headers=hdr)
            async def cold():
                ctx = await br.new_context(ignore_https_errors=True, service_workers='block', viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
                await ctx.route('**/*', outside); p = await ctx.new_page(); log = []; perr = []
                def seen(r):
                    if '/api/public/definition' in r.url: log.append((time.time(), r.status, re.search(r'type=(\w+)&hash=(\d+)', r.url).groups()))
                p.on('response', seen); p.on('pageerror', lambda e: perr.append(str(e)))
                await p.goto(app + '/index.html#lookup'); await until(p, "typeof openLookup === 'function' && state.defs && state.defs[%d] && state.wl" % FITS, 60)
                return ctx, p, log, perr
            counts = lambda log: (len(log), sum(1 for x in log if x[1] == 429))
            wait_minute = lambda: asyncio.sleep(61 - time.time() % 60)   # the server counts clock minutes

            print('A. a weapon whose perks fit', flush=True)
            await wait_minute(); ctx, p, log, perr = await cold(); t0 = time.time()
            await p.evaluate('openLookup(%d); 0' % FITS); await until(p, READY, 150)
            n, refused = counts(log); shown = await p.evaluate("[document.querySelectorAll('#dbody .perk-o').length, !!document.querySelector('#dbody .dloading.err')]")
            print('  MEASURE fits, open: requests %d, refused %d, seconds %.1f, perk buttons %d, error %s' % (n, refused, time.time() - t0, shown[0], shown[1]), flush=True)
            opts = {h for h in a['mods'] + a['mws']}
            read = [int(x[2][1]) for x in log if x[2][0] == 'DestinyInventoryItemDefinition']
            check(shown == [32, False] and refused == 0, 'all 32 perks, no refusal, no error', (shown, refused))
            check(len([h for h in read if h in opts]) <= 2, "only the copy's own mod and masterwork are read, not the 50 options", [h for h in read if h in opts][:5])
            check(len(read) == len(set(read)), 'no definition is asked for twice')
            if not ONLY:
                await p.click('#dbody [data-roll="pve"]'); await until(p, "document.querySelector('#dbody .rollstat')", 5)
                check(await p.evaluate("Object.keys(D.preview).length") == 2, 'the recommended perks show at once, before the options are read')
                await until(p, "D.extra[4] !== undefined", 90)
                read = [int(x[2][1]) for x in log if x[1] == 200 and x[2][0] == 'DestinyInventoryItemDefinition']
                check(await p.evaluate("D.extra[4]") == a['mws'][9], 'a recommended roll that names a masterwork previews it', await p.evaluate("JSON.stringify(D.extra)"))
                check(opts <= set(read) and len(read) == len(set(read)), 'the options were then read, each once', len(set(read) & opts))
                check(await p.evaluate("document.querySelectorAll('#dbody .mod-o').length") == 20 and await p.evaluate("document.querySelectorAll('#dbody .mw-o').length") == 2 and not await p.locator('#dbody [data-more]').count(), 'mods and masterwork are drawn as before')
                print('  MEASURE fits, with options opened: requests %d, refused %d' % counts(log), flush=True)
            if not ONLY:   # a second look: the player picks while the options are still being read
                await p.evaluate('closeDetail(); openDetail(null, %d); 0' % FITS); await until(p, READY, 60)
                await p.evaluate("entMem.forEach((v, k) => entMem.delete(k)); window.__gate = new Promise(r => { window.__go = r; }); window.__em = entMany; entMany = async (...x) => { await window.__gate; return window.__em(...x); }; 0")
                await p.click('#dbody [data-roll="pve"]'); await p.click('#dReset'); await p.evaluate('window.__go(); entMany = window.__em; 0'); await until(p, 'D.data.mods && D.data.mws', 90); await asyncio.sleep(0.3)
                check(await p.evaluate('JSON.stringify([D.preview, D.extra, D.roll])') == '[{},{},null]', 'a Reset made while the options were read stands', await p.evaluate('JSON.stringify([D.preview, D.extra, D.roll])'))
                check(await p.evaluate("document.querySelectorAll('#dExtraNote').length") <= 1, 'one note at most')
            check(not perr, 'no page errors', perr[:3]); await ctx.close()

            print('B. a weapon that does not fit', flush=True)
            await wait_minute(); ctx, p, log, perr = await cold(); t0 = time.time()
            await p.evaluate('openLookup(%d); 0' % BIG)
            if not ONLY:
                await until(p, "/goes on by itself/.test((document.getElementById('dLoadNote') || {}).textContent || '')", 60)
                note = await p.evaluate("document.getElementById('dLoadNote').textContent")
                check(bool(re.search(r'\d+ s\.', note)) and await p.locator('#dClose2').count() == 1, 'the panel says it is waiting and how long, and can be closed', note)
                first = next(x[0] for x in log if x[1] == 429); await asyncio.sleep(20)
                check(not [x for x in log if first + 3 < x[0]], 'nothing is sent while the server said to wait', len([x for x in log if first + 3 < x[0]]))
            await until(p, READY, 200)
            n, refused = counts(log); shown = await p.evaluate("[document.querySelectorAll('#dbody .perk-o').length, !!document.querySelector('#dbody .dloading.err')]")
            print('  MEASURE big, open: requests %d, refused %d, seconds %.1f, perk buttons %d, error %s' % (n, refused, time.time() - t0, shown[0], shown[1]), flush=True)
            check(shown == [144, False], 'it finishes by itself with every perk and no error', shown)
            read = [int(x[2][1]) for x in log if x[1] == 200]
            check(len(read) == len(set((x[2][0], x[2][1]) for x in log if x[1] == 200)) and refused <= 16, 'each definition is read once; only the requests already on their way are refused', (len(read), refused))
            check(not perr, 'no page errors', perr[:3]); await ctx.close()

            if not ONLY:
                print('C. closing a waiting panel', flush=True)
                await wait_minute(); ctx, p, log, perr = await cold()
                await p.evaluate('openLookup(%d); 0' % OTHER); await until(p, "/goes on by itself/.test((document.getElementById('dLoadNote') || {}).textContent || '')", 60)
                await p.click('#dClose2'); await asyncio.sleep(3); n = len(log); await asyncio.sleep(65)
                check(len(log) == n and await p.evaluate("document.getElementById('detail').classList.contains('hidden')"), 'no further reads, and the panel stays closed', (n, len(log)))
                check(not perr, 'no page errors', perr[:3]); await ctx.close()

            print('D. a weapon shaped like the real one: only what is shown or counted is read', flush=True)
            await wait_minute(); ctx, p, log, perr = await cold(); t0 = time.time()
            await p.evaluate("window.__early = null; openLookup(%d); 0" % REAL)
            if not ONLY:
                await until(p, "document.querySelector('#dEarlyPerks p') || document.querySelector('#dbody .pcols .pcol')", 60)
            await until(p, READY, 200)
            read = lambda: [int(x[2][1]) for x in log if x[1] == 200 and x[2][0] == 'DestinyInventoryItemDefinition']
            n, refused = counts(log); shown = await p.evaluate("[document.querySelectorAll('#dbody .perk-o').length, !!document.querySelector('#dbody .dloading.err'), [...document.querySelectorAll('#dbody .pcol')].length]")
            print('  MEASURE real, open: requests %d, refused %d, seconds %.1f, perk buttons %d, columns %d' % (n, refused, time.time() - t0, shown[0], shown[2]), flush=True)
            check(shown == [52, False, 4] and refused == 0 and n < 70, 'four columns and 52 perks, no refusal', (shown, n, refused))
            check(not (set(read()) & set(r['enh'] + r['trackers'] + r['blank'])), 'no hidden twin, tracker or empty socket plug is read', sorted(set(read()) & set(r['enh'] + r['trackers'] + r['blank']))[:6])
            if not ONLY:
                rng = "[...document.querySelectorAll('#dbody .stat, #dbody .dstat')].map(e => e.textContent).join('|') || JSON.stringify(calcStats(Object.assign({}, D.base, D.preview, D.extra)).map(s => s.value))"
                await p.click('#dbody [data-more]'); await until(p, 'D.data.mods && D.data.mws', 90)
                n, refused = counts(log)
                print('  MEASURE real, options opened: requests %d, refused %d' % (n, refused), flush=True)
                check(refused == 0 and await p.evaluate("document.querySelectorAll('#dbody .mod-o').length") == 10 and await p.evaluate('D.data.mws.length') == 1
                      and await p.evaluate('D.data.mws[0].val') == 10 and await p.evaluate('D.data.mws[0].h') == r['keep'][0], 'mods and the masterwork are the same choices, without a refusal', (refused, await p.evaluate('JSON.stringify([D.data.mods.length, D.data.mws])')))
                check(not (set(read()) & set(r['mws'][1:9])), "only the copy's own lower tier is read, not the other eight")
                pick = "calcStats({0: D.data.columns[0].%s[0]}).find(s => s.name === 'Range').value"
                normal = await p.evaluate(pick % 'opts'); await p.click('#dbody #dEnh'); await until(p, "D.enh && document.querySelector('#dEnh.on')", 90)
                check(await p.evaluate(pick % 'optsEnh') == normal + 2 and await p.evaluate("document.querySelectorAll('#dbody .perk-o').length") == 52, 'the Enhanced toggle reads the twins, then shows their own stats', (normal, await p.evaluate(pick % 'optsEnh')))
                check(set(r['enh']) <= set(read()) and len(read()) == len(set(read())), 'each twin read once')
            check(not perr, 'no page errors', perr[:3]); await ctx.close()
            await br.close()
        finally:
            try: srv.stdin.close(); srv.wait(timeout=20)
            except Exception: srv.kill()
asyncio.run(main())
print('errors', errs)
