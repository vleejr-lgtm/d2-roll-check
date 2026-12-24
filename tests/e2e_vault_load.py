# The Vault page never loads without end. Found in staging acceptance (Dec 24 2026, a phone): "Reading your vault and
# characters..." for good, no search, no items, Refresh switched off. A browser storage read that never answers gives
# exactly that. Here the storage (or a request) goes silent on purpose; the page must say so, offer a way on, take nothing
# as empty, and leave every saved record as it was. Fixtures only; limits are scaled down on localhost (D2RC_TIMEOUT_SCALE).
import asyncio, json
from playwright.async_api import async_playwright
import _paths, localserver
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:500]))
    if not c: errs.append(m)
KIN, VAULT = 1498876634, 138197802
lite = {"1": {"displayProperties": {"name": "Bold Endings", "icon": "/i.png"}, "itemTypeDisplayName": "Hand Cannon", "itemType": 3, "inventory": {"tierType": 5, "bucketTypeHash": KIN}, "classType": 3}}
PROF = {"characters": {"data": {"c1": {"characterId": "c1", "classType": 2, "light": 550, "dateLastPlayed": "2026-12-01T00:00:00Z"}}},
        "profileInventory": {"data": {"items": [{"itemHash": 1, "itemInstanceId": str(9000 + n), "bucketHash": VAULT, "state": 0, "quantity": 1} for n in range(4)]}},
        "characterInventories": {"data": {"c1": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": []}}}, "itemComponents": {"instances": {"data": {}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
# which storage calls get no answer (sessionStorage mute): 'open', 'read' (every read), a text in the key of the read, or
# 'busy' (the first small read is answered, but late)
MUTE = """(() => { const mute = () => sessionStorage.getItem('mute') || ''; window.__puts = [];
  const open = indexedDB.open.bind(indexedDB); indexedDB.open = (n, v) => mute() === 'open' && n === 'd2rollcheck' ? {} : open(n, v);
  const get = IDBObjectStore.prototype.get; IDBObjectStore.prototype.get = function(k){ const m = mute();
    if (m === 'busy' && k === 'storageReady'){ const q = get.call(this, k), r = {}; q.onsuccess = () => setTimeout(() => { r.result = q.result; if (r.onsuccess) r.onsuccess(); }, 1200); return r; }   // answers after the limit
    return m === 'read' || (m && m !== 'open' && String(k).includes(m)) ? {} : get.call(this, k); };
  const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function(v, k){ window.__puts.push(String(k)); return put.call(this, v, k); }; })();"""
# what a player keeps here: two accounts' set aside results, saved builds, cloud sync state
KEEP = {'acctStash:B9:99': {'at': 1, 'keep': {'stream': '[{"id":"x"}]'}}, 'loadouts:B1:42': {'v': 1, 'builds': [{'id': 'b1', 'name': 'My build'}]}, 'cloudSync:B1:42': {'enabled': True, 'cursor': 7}}
SEED = """async keep => { for (const [k, v] of Object.entries(keep)) await cacheSet(k, v); }"""
# read past the muted calls, with a connection of its own
SAVED = """async keys => { const m = sessionStorage.getItem('mute'); sessionStorage.removeItem('mute'); try { const db = await new Promise((res, rej) => { const r = indexedDB.open('d2rollcheck', 1); r.onsuccess = () => res(r.result); r.onerror = rej; });
  const out = {}; for (const k of keys) out[k] = await new Promise(res => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); }); db.close(); return out; } finally { if (m) sessionStorage.setItem('mute', m); } }"""
LOCAL = "JSON.stringify(Object.fromEntries(['notes', 'tags', 'stream', 'acctOwner'].map(k => [k, localStorage.getItem(k)])))"
LOOK = """() => { const v = id => { const e = document.getElementById(id); return !!e && e.checkVisibility(); }; return { panel: v('vLoad'), title: vLoadT.textContent, text: vLoadM.textContent, retry: v('vRetry'), reload: v('vReload'), items: document.querySelectorAll('.vit').length,
  search: v('vSearch'), scanning: state.scanning, wide: document.documentElement.scrollWidth - innerWidth, status: document.getElementById('status').textContent }; }"""

async def main():
    srv, base = localserver.start(); url = base + 'vault.html'
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        for name, size, phone in (('computer', (1440, 900), False), ('phone', (390, 844), True)):
            W = {'silent': '', 'names': 0, 'gate': None}
            async def route(rt):
                u = rt.request.url.split('?')[0]
                if W['silent'] and W['silent'] in u: await W['gate'].wait()
                if u.endswith('.png'): return await rt.fulfill(body=b'')
                if u.endswith('/Manifest/'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
                elif u.endswith('/c/lite.json'): W['names'] += 1; body = lite
                elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42", "bungieNetUser": {"membershipId": "B1"}})
                elif 'InventoryBucketDefinition' in u: body = ok({"displayProperties": {"name": "General"}, "itemCount": 1300, "category": 1})
                elif '/Profile/' in u: body = ok(PROF)
                else: body = ok({})
                try: await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
                except Exception: pass   # the page left or gave up on this request
            ctx = await b.new_context(viewport={'width': size[0], 'height': size[1]}, has_touch=phone, is_mobile=phone); await ctx.route('https://www.bungie.net/**', route)
            await ctx.add_init_script("window.D2RC_TIMEOUT_SCALE = 0.05;" + MUTE + "if (!localStorage.getItem('auth')){ localStorage.setItem('apiKey', 'k'); localStorage.setItem('clientId', 'c'); localStorage.setItem('acctOwner', 'B1:42'); localStorage.setItem('notes', '{\"9001\":\"mine\"}'); localStorage.setItem('tags', '{\"9001\":[\"keep\"]}'); localStorage.setItem('stream', '[]'); localStorage.setItem('auth', JSON.stringify({ token: 't', exp: Date.now() + 3600e3, bnetId: 'B1' })); }")
            pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e))); t = name + ': '
            async def ends(limit=12):   # the load ends, one way or the other
                try: await pg.wait_for_function("!state.scanning && (state.items.length || state.loadErr)", timeout=limit * 1000); return True
                except Exception: return False
            async def good():
                if pg.url.startswith(base): await pg.evaluate("sessionStorage.removeItem('mute')")
                await pg.goto(url); await pg.wait_for_selector('.vit', timeout=15000); await pg.wait_for_timeout(300)
            async def mute(what): await pg.evaluate("w => sessionStorage.setItem('mute', w)", what); await pg.goto(url)
            await good(); await pg.evaluate(SEED, KEEP); before, mine = await pg.evaluate(SAVED, list(KEEP) + ['manifestArmor']), await pg.evaluate(LOCAL); x = await pg.evaluate(LOOK)
            check(x['items'] == 4 and not x['panel'] and x['search'], t + 'a normal load shows the items and no message', x)

            for what, words in (('read', 'a storage read never answers'), ('open', 'the storage never opens')):
                W['names'] = 0; await mute(what); x = await pg.evaluate(LOOK)
                check(x['panel'] and x['title'] == 'Loading your items' and not x['retry'], t + words + ': while it waits the page says it is loading', x)
                check(await ends(), t + words + ': the load ends'); x = await pg.evaluate(LOOK)
                check(x['panel'] and x['title'] == 'Your items could not be loaded' and 'storage did not answer' in x['text'] and 'Nothing saved was changed' in x['text'], t + words + ': it says what happened in plain words', x)
                check(x['retry'] and x['reload'] and x['wide'] <= 0, t + words + ': Try again and Reload page are there, nothing wider than the screen', x)
                tall = await pg.evaluate("document.getElementById('vRetry').offsetHeight"); check(not x['status'] and tall >= (40 if phone else 32), t + words + ': said once, and the button is large enough to press', (x['status'], tall))
                check(W['names'] == 0, t + words + ': it is not taken for an empty storage: the item names are not downloaded again', W['names'])
                puts = await pg.evaluate("__puts"); check(not puts, t + words + ': nothing is written', puts)
                await pg.click('#vRetry'); check((await pg.evaluate(LOOK))['title'] == 'Loading your items' and await ends() and (await pg.evaluate(LOOK))['retry'], t + words + ': trying again while it is still silent ends the same way')
                check(await pg.evaluate(SAVED, list(before)) == before and await pg.evaluate(LOCAL) == mine, t + words + ': every saved record is as it was')
                if what == 'read': await pg.screenshot(path=_paths.out('vault_load_%s.png' % name))
                await pg.evaluate("sessionStorage.removeItem('mute')"); await pg.click('#vRetry')
                check(await ends() and (await pg.evaluate(LOOK))['items'] == 4 and not (await pg.evaluate(LOOK))['panel'], t + words + ': once it answers, Try again shows the items without a reload', await pg.evaluate(LOOK))

            # another account's results are waiting to be put away while the storage is silent: nothing of it may be lost
            await pg.evaluate("localStorage.setItem('acctOwner', 'B7:77'); localStorage.setItem('stream', '[{\"id\":\"theirs\"}]')"); await mute('read')
            check(await ends() and await pg.evaluate("[localStorage.getItem('acctOwner'), localStorage.getItem('stream')]") == ['B7:77', '[{"id":"theirs"}]'], t + 'an account switch does not begin while the storage is silent')
            # it goes silent in the middle of the switch (review finding: the next load then put empty results over the good ones)
            await mute('acctStash:B1:42'); check(await ends() and (await pg.evaluate(LOOK))['retry'], t + 'silent in the middle of an account switch: the load ends')
            check(await pg.evaluate("[localStorage.getItem('acctOwner'), localStorage.getItem('stream')]") == ['B7:77', '[{"id":"theirs"}]'], t + 'and nothing of either account was moved')
            await pg.evaluate("sessionStorage.removeItem('mute')"); await pg.click('#vRetry'); await ends()
            got = await pg.evaluate(SAVED, ['acctStash:B7:77']); check((await pg.evaluate(LOOK))['items'] == 4 and await pg.evaluate("localStorage.getItem('acctOwner')") == 'B1:42' and got['acctStash:B7:77']['keep'].get('stream') == '[{"id":"theirs"}]', t + 'Try again then completes the switch, and the other account\'s results are set aside whole', got)
            await pg.evaluate("localStorage.setItem('stream', '[]')")

            # two tabs begin the same switch, the reads of the slower one come back after the faster one is done; and a sign out
            # while a switch waits (second review): one account's results are never set aside as another's, nor put back after a sign out
            SLOW = "ms => { const g = cacheGet; cacheGet = k => String(k).startsWith('acctStash') ? new Promise(r => setTimeout(() => g(k).then(r), ms)) : g(k); }"
            THEIRS = "localStorage.setItem('acctOwner', 'B7:77'); localStorage.setItem('stream', '[{\"id\":\"theirs\"}]')"
            OWN = {'acctStash:B1:42': {'at': 1, 'keep': {'stream': '[{"id":"mine"}]'}}}; NOW = "[localStorage.getItem('acctOwner'), localStorage.getItem('stream')]"
            await good(); two = await ctx.new_page(); two.on('pageerror', lambda e: perr.append(str(e))); await two.goto(url); await two.wait_for_selector('.vit', timeout=15000)
            await pg.evaluate(SEED, OWN); await pg.evaluate(SLOW, 150); await two.evaluate(SLOW, 450); await pg.evaluate(THEIRS)
            RUN = "switchOwner('B1:42').then(r => 'done ' + r, e => e.stale ? 'stale' : e.message)"; r = await asyncio.gather(pg.evaluate(RUN), two.evaluate(RUN)); got = await pg.evaluate(SAVED, ['acctStash:B7:77'])
            check(got['acctStash:B7:77']['keep'].get('stream') == '[{"id":"theirs"}]' and await pg.evaluate(NOW) == ['B1:42', '[{"id":"mine"}]'] and r == ['done true'] * 2, t + 'two tabs switch at once: each account keeps its own results', (r, got, await pg.evaluate(NOW)))
            await two.close(); await pg.evaluate(SEED, dict(OWN, **{'acctStash:B7:77': None})); await pg.evaluate(THEIRS)
            r = await pg.evaluate("(async () => { const s = %s; await new Promise(f => setTimeout(f, 40)); const a = localStorage.getItem('auth'); signOut(); const x = await s; await new Promise(f => setTimeout(f, 900)); const now = %s; localStorage.setItem('auth', a); return [x, now]; })()" % (RUN, NOW)); got = await pg.evaluate(SAVED, ['acctStash:B7:77', 'acctStash:B1:42'])
            check(r == ['stale', [None, None]] and got['acctStash:B7:77']['keep'].get('stream') == '[{"id":"theirs"}]' and got['acctStash:B1:42'] == OWN['acctStash:B1:42'], t + 'signed out while a switch waits: nothing personal comes back, and both accounts keep their results', (r, got))
            await pg.evaluate("localStorage.setItem('acctOwner', 'B1:42'); localStorage.setItem('stream', '[]')")

            await good(); await mute('manifestArmor'); W['names'] = 0; check(await ends(20), t + 'only the item names stay silent: the load ends too'); x = await pg.evaluate(LOOK)
            check(x['retry'] and 'storage did not answer' in x['text'] and W['names'] == 0, t + 'and they are not downloaded again', x)
            # the silent read must not live on behind Try again (review finding: every retry joined the same dead read)
            await pg.evaluate("sessionStorage.removeItem('mute')"); await pg.click('#vRetry'); check(await ends(6) and (await pg.evaluate(LOOK))['items'] == 4 and W['names'] == 0, t + 'once it answers, Try again shows the items, without a reload or a download', await pg.evaluate(LOOK))
            await good(); await mute('busy'); await pg.wait_for_function("!!state.loadErr", timeout=8000)
            try: await pg.wait_for_selector('.vit', timeout=6000); went = True
            except Exception: went = False
            check(went, t + 'a storage that was only busy: the page goes on by itself when it answers')
            await good(); await pg.evaluate("sessionStorage.setItem('mute', 'InventoryBucket')"); await pg.goto(url); check(await ends(2), t + 'only the storage sizes stay silent: the items are there soon'); x = await pg.evaluate(LOOK)
            check(x['items'] == 4 and x['search'] and not x['panel'] and 'still loading' in x['status'], t + 'and the items are shown without them', x)

            await good(); W.update(silent='/Profile/', gate=asyncio.Event()); await pg.goto(url); check(await ends(), t + 'Bungie never answers: the load ends'); x = await pg.evaluate(LOOK)
            check(x['retry'] and x['items'] == 0 and 'storage' not in x['text'], t + 'and the message does not blame the storage', x); W['gate'].set(); W['silent'] = ''
            await pg.click('#vRetry'); check(await ends() and (await pg.evaluate(LOOK))['items'] == 4, t + 'Try again then loads the items')
            W.update(silent='/Profile/', gate=asyncio.Event()); await pg.wait_for_timeout(300); await pg.click('#btnScan'); await pg.wait_for_function("!state.scanning && !!state.loadErr", timeout=12000); x = await pg.evaluate(LOOK)
            check(x['items'] == 4 and not x['panel'] and x['status'], t + 'a refresh that ends this way keeps the items on the page', x); W['gate'].set(); W['silent'] = ''

            # a slow first visit: the message comes, the download goes on, and the page then loads by itself
            await pg.evaluate("cacheSet('manifestArmor', null)"); W.update(silent='/c/lite.json', gate=asyncio.Event(), names=0); await pg.goto(url); check(await ends(20) and (await pg.evaluate(LOOK))['retry'], t + 'a slow first download of the names: a message with a way on')
            W['gate'].set(); W['silent'] = ''
            try: await pg.wait_for_selector('.vit', timeout=10000); went = True
            except Exception: went = False
            check(went and W['names'] == 1, t + 'and when it is done the page goes on by itself, with the one download', (went, W['names']))

            # a browser without storage at all works as it did
            await ctx.add_init_script("if (sessionStorage.getItem('none')) indexedDB.open = () => { throw new Error('no storage'); };"); await pg.evaluate("sessionStorage.setItem('none', '1')"); await pg.goto(url)
            check(await ends() and (await pg.evaluate(LOOK))['items'] == 4, t + 'a browser with no storage still shows the items'); await pg.evaluate("sessionStorage.removeItem('none')")
            check(not perr, t + 'no page errors', perr); await ctx.close()
        await b.close()
    srv.shutdown(); print('errors', errs)
asyncio.run(main())
