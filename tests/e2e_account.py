"""Signed-in account resolution (Task 02A). Shared resolver (core.js pickDestinyAccount / myAccount), Armor Triage
loading the signed-in account on its own, every personal route without a name field, account isolation between two
fixture accounts (armor results, tags, notes, favorites), sign out during a read, late answers from a previous
account, expired sign-in, API errors, and the public Weapon Lookup without sign-in. Fixtures only."""
import json, asyncio
from playwright.async_api import async_playwright
OPEN_DRAWERS = "new MutationObserver(() => document.querySelectorAll('details.drawer:not([open]), details.tagpop:not([open])').forEach(d => d.open = true)).observe(document, { subtree: true, childList: true });"
W, Hs, C, G, S, M = 101, 102, 103, 104, 105, 106
statn = {W: "Weapons", Hs: "Health", C: "Class", G: "Grenade", S: "Super", M: "Melee"}
HELM, ARMS = 3448274439, 3551918588
lite = {}
def item(h, name, bucket, cls=0, tier=5): lite[str(h)] = {"displayProperties": {"name": name, "icon": "/a.png"}, "itemTypeDisplayName": "Helmet", "itemType": 2, "inventory": {"tierType": tier, "bucketTypeHash": bucket}, "classType": cls}
item(1, "Alpha Helm", HELM); item(2, "Beta Helm", HELM); item(3, "Gamma Gauntlets", ARMS)
lite["900"] = {"displayProperties": {"name": "Gunner"}, "itemTypeDisplayName": "Archetype", "itemType": 19}
def prof(prefix, hashes):
    items, inst, st, sk = [], {}, {}, {}
    for n, h in enumerate(hashes):
        iid = prefix + str(n + 1)
        items.append({"itemHash": h, "itemInstanceId": iid, "bucketHash": 138197802, "state": 0})
        inst[iid] = {"primaryStat": {"value": 550}, "gearTier": 4}
        st[iid] = {"stats": {str(W): {"statHash": W, "value": 30 + n}, str(G): {"statHash": G, "value": 25}, str(S): {"statHash": S, "value": 20}}}
        sk[iid] = {"sockets": [{"plugHash": 900}]}
    return {"profileInventory": {"data": {"items": items}}, "characters": {"data": {prefix + "c": {"characterId": prefix + "c", "classType": 0, "light": 550, "dateLastPlayed": "2026-11-25T00:00:00Z"}}},
            "characterInventories": {"data": {prefix + "c": {"items": []}}}, "characterEquipment": {"data": {prefix + "c": {"items": []}}},
            "itemComponents": {"instances": {"data": inst}, "stats": {"data": st}, "sockets": {"data": sk}}}
# two Bungie accounts: A is cross save (Steam wins over PlayStation), B has one membership
ME = {'TA': {'bungieNetUser': {'membershipId': '9001', 'cachedBungieGlobalDisplayName': 'Alpha', 'cachedBungieGlobalDisplayNameCode': 1},
             'destinyMemberships': [{'membershipType': 2, 'membershipId': '41', 'crossSaveOverride': 3}, {'membershipType': 3, 'membershipId': '42', 'crossSaveOverride': 3}], 'primaryMembershipId': '41'},
      'TB': {'bungieNetUser': {'membershipId': '9002', 'cachedBungieGlobalDisplayName': 'Bravo', 'cachedBungieGlobalDisplayNameCode': 2},
             'destinyMemberships': [{'membershipType': 2, 'membershipId': '77', 'crossSaveOverride': 0}], 'primaryMembershipId': '77'},
      'TC': {'bungieNetUser': {'membershipId': '9003'}, 'destinyMemberships': [{'membershipType': 1, 'membershipId': '51', 'crossSaveOverride': 0}, {'membershipType': 3, 'membershipId': '52', 'crossSaveOverride': 0}]}}
PROF = {'42': prof('A', [1, 2, 3]), '77': prof('B', [2, 3]), '51': prof('X', [1]), '52': prof('Y', [3]), 'E': prof('E', [])}
ok = lambda r: {"ErrorCode": 1, "Response": r}
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        errs = []; log = []; ctl = {'me': 'ok', 'prof': 'ok', 'hold': None, 'empty': False}
        def check(cond, what):
            print(('ok   ' if cond else 'FAIL ') + what)
            if not cond: errs.append(what)
        async def route(rt):
            u = rt.request.url; hdr = rt.request.headers.get('authorization', '') or ''
            tok = hdr.replace('Bearer ', '')
            if '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": statn.get(int(u.rstrip('/').split('/')[-1]), '')}})
            elif '/Manifest/DestinyInventoryItemDefinition/' in u: body = ok({})
            elif '/Manifest/DestinyInventoryBucketDefinition/' in u: body = ok({"itemCount": 10, "category": 3})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json", "DestinyEquipableItemSetDefinition": "/common/sets.json"}}})
            elif 'lite.json' in u: body = lite
            elif 'sets.json' in u: body = {}
            elif 'GetMembershipsForCurrentUser' in u:
                log.append(('me', tok))
                if ctl['me'] == 'err': body = {"ErrorCode": 5, "Message": "SystemDisabled: Bungie is down"}
                elif ctl['me'] == 'auth': body = {"ErrorCode": 99, "Message": "WebAuthRequired"}
                else: body = ok(ME.get(tok, ME['TA']))
            elif 'SearchDestinyPlayerByBungieName' in u: log.append(('search', '')); body = ok([{"membershipType": 3, "membershipId": "42", "crossSaveOverride": 0}])
            elif '/Profile/' in u and '/Item/' not in u:
                mid = u.split('/Profile/')[1].split('/')[0]; log.append(('profile', mid))
                if ctl['hold'] == mid:
                    ev = asyncio.Event(); ctl.setdefault('evs', []).append(ev); await ev.wait()
                if ctl['prof'] == 'err': body = {"ErrorCode": 5, "Message": "Bungie is down for maintenance"}
                else: body = ok(PROF['E'] if ctl['empty'] else PROF.get(mid, PROF['42']))
            elif '/Actions/' in u: log.append(('action', u)); body = ok(0)
            elif u.endswith('.png') or u.endswith('.jpg'): return await rt.fulfill(body=b'')
            elif 'bungie.net' in u or 'githubusercontent' in u: return await rt.abort()
            else: return await rt.continue_()
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        def cnt(kind, val=None): return sum(1 for k, v in log if k == kind and (val is None or v == val))
        async def ctx_page(token='TA', exp='Date.now()+3600e3', extra='', w=1400, h=1000):
            ctx = await b.new_context(viewport={'width': w, 'height': h})
            await ctx.route('**/*', route)
            await ctx.add_init_script(OPEN_DRAWERS)
            await ctx.add_init_script("if (!localStorage.getItem('_seeded')){ localStorage.setItem('_seeded','1'); localStorage.setItem('apiKey','k');" +
                                      ("localStorage.setItem('auth', JSON.stringify({token:'%s', exp:%s}));" % (token, exp) if token else '') + extra + "}")
            pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
            return ctx, pg
        A = 'file:///home/claude/godroll-checker/armor.html'
        view = lambda pg: pg.evaluate("document.documentElement.dataset.armorView")
        ids = lambda pg: pg.eval_on_selector_all('.card[data-open]', 'e=>e.map(x=>x.dataset.open)')

        # Another tab changes the sign-in. Browsers deliver that as a storage event; headless Chromium on CI sometimes
        # doesn't between file:// pages. Wait for it, and if it never comes deliver the same event here (it still runs
        # the app's own handler in core.js) and say so.
        async def cross_tab(tab, page, newauth, want):
            old = await page.evaluate("localStorage.getItem('auth')")
            await tab.evaluate("v => localStorage.setItem('auth', v)", newauth)
            js = "(() => { const ids = [...document.querySelectorAll('.card[data-open]')].map(x => x.dataset.open); return ids.length && ids.every(x => x[0] === '%s') && !document.documentElement.classList.contains('is-loading'); })()" % want
            try: await page.wait_for_function(js, timeout=5000); return
            except Exception: pass
            print('note: storage event not delivered by the browser; dispatched by the test')
            await page.evaluate("([o, n]) => window.dispatchEvent(new StorageEvent('storage', { key: 'auth', oldValue: o, newValue: n }))", [old, newauth])
            try: await page.wait_for_function(js, timeout=15000)
            except Exception: pass
        # ---- 1. shared resolver ----
        ctx, pg = await ctx_page(token=None)
        await pg.goto(A); await pg.wait_for_timeout(300)
        r = await pg.evaluate("""() => { const t = (me) => { const x = pickDestinyAccount(me); return x.acct ? x.why + ':' + x.acct.membershipId : x.ask ? 'ask' : 'none'; };
          const two = [{membershipType:1, membershipId:'51', crossSaveOverride:0}, {membershipType:3, membershipId:'52', crossSaveOverride:0}];
          const out = { cross: t({destinyMemberships:[{membershipType:2, membershipId:'41', crossSaveOverride:3}, {membershipType:3, membershipId:'42', crossSaveOverride:3}], primaryMembershipId:'41'}),
            primary: t({destinyMemberships: two, primaryMembershipId: '52'}), only: t({destinyMemberships:[two[0]]}), ask: t({destinyMemberships: two}), none: t({destinyMemberships: []}) };
          localStorage.setItem('acctPick', '51'); out.saved = t({destinyMemberships: two}); localStorage.setItem('acctPick', '999'); out.foreign = t({destinyMemberships: two}); localStorage.removeItem('acctPick'); return out; }""")
        check(r == {'cross': 'cross-save:42', 'primary': 'primary:52', 'only': 'only:51', 'ask': 'ask', 'none': 'none', 'saved': 'chosen:51', 'foreign': 'ask'}, 'resolver picks cross save, primary, only, saved; asks otherwise %s' % r)
        # signed out: sign in prompt and a separate read only lookup, no account request
        check(await view(pg) == 'signin' and await pg.is_visible('#aGateBtn') and not await pg.is_visible('#acctChip'), 'armor signed out: sign in prompt, no chip')
        check(cnt('me') == 0 and cnt('profile') == 0, 'armor signed out: no account or profile request')
        await pg.fill('#bungieName', 'Someone#1234'); await pg.click('#btnScan'); await pg.wait_for_selector('.card', timeout=15000)
        check(cnt('search') == 1 and await pg.evaluate("document.documentElement.dataset.armorView") == 'lookup', 'signed out lookup runs only from a typed name and a click')
        await ctx.close(); log.clear()

        # ---- 2. direct navigation, cold cache, cross save, chip, no name field, no Scan click ----
        ctx, pg = await ctx_page('TA', extra="localStorage.setItem('bungieName','Someone#1234');")
        await pg.goto(A); await pg.wait_for_selector('.card', timeout=15000); await pg.wait_for_timeout(300)
        chip = await pg.inner_text('#acctChip')
        check(await view(pg) == 'ready', 'armor loads on entry without a Scan click')
        check('Alpha#0001' in chip and 'Steam' in chip, 'account chip shows name and platform: ' + chip)
        check(not await pg.is_visible('#bungieName') and await pg.inner_text('#btnScan') == 'Rescan armor', 'no name field when signed in, Rescan armor')
        check(cnt('profile', '42') == 1 and cnt('search') == 0, 'cross save membership 42 read, the saved name is never searched')
        check(sorted(await ids(pg)) == ['A1', 'A2', 'A3'], 'armor shows account A pieces')
        await pg.screenshot(path='/home/claude/tests/acct_armor_desktop.png')
        # single flight: two lookups at once share one request
        await pg.evaluate("sessionStorage.removeItem('acctMe')"); n = cnt('me')
        await pg.evaluate("Promise.all([myAccount(), myAccount()])")
        check(cnt('me') == n + 1, 'two account lookups at once make one request')
        # refresh (reload): cached memberships, loads again
        n = cnt('me'); await pg.reload(); await pg.wait_for_selector('.card', timeout=15000)
        check(cnt('me') == n and await view(pg) == 'ready', 'reload loads again from the cached account lookup')
        # Rescan
        n = cnt('profile'); await pg.click('#btnScan'); await pg.wait_for_timeout(800)
        check(cnt('profile') == n + 1 and await view(pg) == 'ready', 'Rescan armor reads once more')
        # tags, notes, favorites for account A
        await pg.evaluate("localStorage.setItem('tags', JSON.stringify({A1:['favorite'], A2:['junk']})); localStorage.setItem('notes', JSON.stringify({A1:'alpha note'}))")
        await pg.reload(); await pg.wait_for_selector('.card', timeout=15000); await pg.wait_for_timeout(300)
        a_txt = await pg.text_content('#grid')
        check('alpha note' in a_txt, 'account A sees its own note')
        # stale: a refresh fails, old results stay with a Retry
        ctl['prof'] = 'err'; await pg.click('#btnRefresh2'); await pg.wait_for_timeout(800)
        check(await view(pg) == 'stale' and len(await ids(pg)) == 3, 'failed refresh: stale state, results kept')
        ctl['prof'] = 'ok'; await pg.click('#aGateBtn'); await pg.wait_for_timeout(800)
        check(await view(pg) == 'ready', 'Retry recovers')

        # ---- 3. switching account in another tab: A disappears, B appears, A's data is put away ----
        other = await ctx.new_page(); await other.goto(A); await other.wait_for_timeout(300)
        await cross_tab(other, pg, '{"token":"TB","exp":' + str(10**13) + ',"bnetId":"9002"}', 'B')
        # wait for the switch itself, not a fixed time (CI machines are slower)
        try: await pg.wait_for_function("(() => { const ids = [...document.querySelectorAll('.card[data-open]')].map(x => x.dataset.open); return ids.length && ids.every(x => x[0] === 'B') && !document.documentElement.classList.contains('is-loading'); })()", timeout=15000)
        except Exception: pass
        await pg.wait_for_timeout(500)
        got = sorted(await ids(pg)); txt = await pg.text_content('#grid')
        check(got == ['B1', 'B2'], 'other tab signs in as B: this page shows only B %s' % got)
        check('alpha note' not in txt and 'Alpha' not in await pg.inner_text('#acctChip'), 'no account A note or name on B\'s screen')
        vb = await pg.evaluate("Object.keys((JSON.parse(localStorage.getItem('verdicts:armor')||'{}').m)||{})")
        check(vb and all(x.startswith('B') for x in vb), 'saved armor verdicts belong to B only %s' % vb)
        st = await pg.evaluate("cacheGet('acctStash:9001:42').then(x => x && x.keep && Object.keys(JSON.parse(x.keep['verdicts:armor']).m))")
        check(st and all(x.startswith('A') for x in st), 'account A results put away, not deleted %s' % st)
        await other.close()

        # ---- 4. late answer from the previous account is dropped ----
        ctl['hold'] = '77'
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'TB', exp:Date.now()+3600e3, bnetId:'9002'})); state.items.length || 0")
        await pg.evaluate("clearPersonal(); scan(); 1"); await pg.wait_for_timeout(500)          # B's read is held
        o2 = await ctx.new_page(); await o2.goto(A); await o2.wait_for_timeout(200)
        g0 = await pg.evaluate("acctGen")
        await o2.evaluate("v => localStorage.setItem('auth', v)", '{"token":"TA","exp":' + str(10**13) + ',"bnetId":"9001"}')
        try: await pg.wait_for_function("acctGen > %d" % g0, timeout=5000)
        except Exception:
            print('note: storage event not delivered by the browser; dispatched by the test')
            await pg.evaluate("([o, n]) => window.dispatchEvent(new StorageEvent('storage', { key: 'auth', oldValue: o, newValue: n }))", ['{"token":"TB","exp":' + str(10**13) + ',"bnetId":"9002"}', '{"token":"TA","exp":' + str(10**13) + ',"bnetId":"9001"}'])
        await o2.close()
        await pg.wait_for_timeout(1500)
        ctl['hold'] = None; [e.set() for e in ctl.pop('evs', [])]
        try: await pg.wait_for_function("(() => { const ids = [...document.querySelectorAll('.card[data-open]')].map(x => x.dataset.open); return ids.length && ids.every(x => x[0] === 'A') && !document.documentElement.classList.contains('is-loading'); })()", timeout=15000)
        except Exception: pass
        await pg.wait_for_timeout(500)
        got = sorted(await ids(pg))
        check(got == ['A1', 'A2', 'A3'], 'B\'s late answer is dropped, A is shown %s' % got)
        check('alpha note' in await pg.text_content('#grid'), 'switching back to A restores A\'s notes')

        # ---- 5. sign out while a read is running ----
        ctl['hold'] = '42'
        await pg.evaluate("scan({force:true}); 1"); await pg.wait_for_timeout(400)
        await pg.evaluate("document.getElementById('btnAuth').click()"); await pg.wait_for_timeout(200)
        ctl['hold'] = None; [e.set() for e in ctl.pop('evs', [])]; await pg.wait_for_timeout(1200)
        check(len(await ids(pg)) == 0 and await view(pg) == 'signin', 'sign out during a read: nothing drawn, sign in prompt')
        check(not await pg.evaluate("state.acct || state.me"), 'sign out forgets the account in memory')
        await ctx.close(); log.clear()

        # ---- 6. expired token: no read, no name fallback ----
        ctx, pg = await ctx_page('TA', exp='Date.now()-60e3', extra="localStorage.setItem('bungieName','Someone#1234');")
        await pg.goto(A); await pg.wait_for_timeout(1200)
        check(await view(pg) == 'expired' and await pg.inner_text('#aGateBtn') == 'Sign in again', 'expired sign-in: expired state with Sign in again')
        check(await pg.input_value('#bungieName') == '', 'the saved name is not filled in')
        await pg.evaluate("state.acct = {membershipType:3, membershipId:'42'}; scan({silent:true}); 1"); await pg.wait_for_timeout(600)
        check(cnt('profile') == 0 and cnt('search') == 0, 'auto refresh with an expired sign-in reads nothing (no name fallback)')
        await ctx.close(); log.clear()

        # ---- 7. API errors and account selection ----
        ctl['me'] = 'err'
        ctx, pg = await ctx_page('TA'); await pg.goto(A); await pg.wait_for_timeout(1500)
        check(await view(pg) == 'error' and await pg.inner_text('#aGateBtn') == 'Retry', 'account lookup error: error state with Retry')
        ctl['me'] = 'ok'; await pg.click('#aGateBtn'); await pg.wait_for_selector('.card', timeout=15000)
        check(await view(pg) == 'ready', 'Retry after an error loads the armor')
        await ctx.close()
        ctl['me'] = 'auth'
        ctx, pg = await ctx_page('TA'); await pg.goto(A); await pg.wait_for_timeout(1500)
        check(await view(pg) == 'auth', 'Bungie rejects the sign-in: auth state')
        await ctx.close(); ctl['me'] = 'ok'
        ctl['empty'] = True
        ctx, pg = await ctx_page('TA'); await pg.goto(A); await pg.wait_for_timeout(1500)
        check(await view(pg) == 'empty', 'a full answer with no armor: empty state (not zero by default)')
        await ctx.close(); ctl['empty'] = False
        ctx, pg = await ctx_page('TC'); await pg.goto(A); await pg.wait_for_selector('#acctPicker', timeout=10000)
        check(await view(pg) == 'loading', 'ambiguous memberships: picker, page waits')
        await pg.click('#acctPicker [data-acct="1"]'); await pg.wait_for_selector('.card', timeout=15000)
        check(cnt('profile', '52') == 1 and await pg.evaluate("localStorage.getItem('acctPick')") == '52', 'picked membership is read and remembered')
        await pg.evaluate("sessionStorage.removeItem('acctMe')"); await pg.reload(); await pg.wait_for_selector('.card', timeout=15000)
        check(await pg.locator('#acctPicker').count() == 0, 'saved pick is reused, no picker')
        await ctx.close()
        ctx, pg = await ctx_page('TC'); await pg.goto(A); await pg.wait_for_selector('#acctPicker', timeout=10000)
        await pg.click('#acctPicker [data-acct="x"]'); await pg.wait_for_timeout(500)
        check(await view(pg) == 'select' and await pg.inner_text('#aGateBtn') == 'Choose account', 'picker closed: account selection state')
        await ctx.close(); log.clear()

        # ---- 8. every personal route: no name to type, loads on its own ----
        ctx, pg = await ctx_page('TA')
        for path, sel in (('index.html#weapons', '#acctChip'), ('armor.html', '#acctChip'), ('vault.html', None), ('character.html', None),
                          ('vendors.html', None), ('today.html', None), ('tower.html', None), ('shaders.html', None)):
            n = cnt('profile')
            await pg.goto('file:///home/claude/godroll-checker/' + path); await pg.wait_for_timeout(2500)
            name_inputs = await pg.evaluate("[...document.querySelectorAll('input')].filter(i => i.offsetParent && /bungie ?name|#1234/i.test((i.placeholder||'') + i.id)).length")
            check(name_inputs == 0, path + ': no visible Bungie name field when signed in')
            check(cnt('profile') > n, path + ': loads the signed-in account on its own')
            if sel: check(await pg.is_visible(sel), path + ': account chip visible')
        await pg.goto('file:///home/claude/godroll-checker/index.html#weapons'); await pg.wait_for_timeout(2500)
        await pg.screenshot(path='/home/claude/tests/acct_weapons_desktop.png')
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(500)
        await pg.screenshot(path='/home/claude/tests/acct_weapons_mobile.png')
        await pg.goto(A); await pg.wait_for_selector('.card', timeout=15000); await pg.wait_for_timeout(300)
        check(await pg.is_visible('#acctChip') and not await pg.is_visible('#bungieName'), 'armor on mobile: chip, no name field')
        await pg.screenshot(path='/home/claude/tests/acct_armor_mobile.png')
        await ctx.close(); log.clear()

        # ---- 9. public Weapon Lookup without sign-in ----
        ctx, pg = await ctx_page(token=None)
        await pg.goto('file:///home/claude/godroll-checker/index.html#lookup'); await pg.wait_for_timeout(1500)
        check(await pg.is_visible('#lookupHome') and cnt('me') == 0 and cnt('profile') == 0, 'Weapon Lookup works signed out, no account request')
        await ctx.close()
        print('errors', errs)
        await b.close()
asyncio.run(main())
