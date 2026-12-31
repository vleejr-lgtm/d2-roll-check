"""A player's own setting can be turned off while changes are closed (the global write switch off, shell.js 'held' state,
cloud/cloudui.js, core.js askChanges): offered on the pages with gear, in the account menu and in Settings, only while the saved
setting is still on; it can never be turned on while closed; after it the setting does not come back when changes reopen. On the
built cloud site with the real worker, a local D1 and a fake Bungie. Chromium at 1280 and 390 px, WebKit at 390 px.
Needs: npm ci in worker/app."""
import asyncio, json, os, re, subprocess, time
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(HERE)
SHOTS = os.environ.get('CONSENT_SHOTS')
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:600]), flush=True)
    if not c: errs.append(m)
C1, KIN, VAULT, ME = '100501', 1498876634, 138197802, '100:100001'
ITEM, HASH = '1009010', 700
LITE = {str(HASH): {"displayProperties": {"name": 'Weapon 700', "icon": "/i.png"}, "itemType": 3, "itemTypeDisplayName": "Pulse Rifle", "inventory": {"tierType": 5, "bucketTypeHash": KIN}, "classType": 3}}
DEFS = {'/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/%d/' % HASH: dict(LITE[str(HASH)], hash=HASH),
        '/Platform/Destiny2/Manifest/DestinyInventoryBucketDefinition/%d/' % KIN: {"hash": KIN, "itemCount": 30, "category": 3}}
def profile():
    return {"responseMintedTimestamp": "2026-12-28T10:00:00Z", "characters": {"data": {C1: {"characterId": C1, "classType": 1, "light": 2000, "raceHash": 1, "emblemPath": "/e.png", "dateLastPlayed": "2026-12-28T00:00:00Z"}}},
            "profileInventory": {"data": {"items": [{"itemHash": HASH, "itemInstanceId": ITEM, "bucketHash": VAULT, "state": 0, "lockable": True}]}},
            "characterInventories": {"data": {C1: {"items": []}}}, "characterEquipment": {"data": {C1: {"items": []}}}, "itemComponents": {"instances": {"data": {}}}}
async def until(p, expr, timeout=30):   # the site's policy stops wait_for_function
    end = time.time() + timeout
    while time.time() < end:
        try:
            if await p.evaluate('!!(' + expr + ')'): return True
        except Exception: pass
        await asyncio.sleep(0.02)
    raise Exception('timed out waiting for ' + expr)
PAGES = [('vault.html', '.vit'), ('character.html', '.ctile'), ('armor.html', '#grid'), ('index.html#weapons', '#grid'), ('loadouts.html#loadouts', '#loGame')]

async def work(pw, engine, app, ask, width, writes):
    E = '%s %d%s: ' % (engine, width, '' if writes else ', writes off for all')
    br = await getattr(pw, engine).launch(**({'args': ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']} if engine == 'chromium' else {})); print(E, br.version, flush=True)
    ctx = await br.new_context(ignore_https_errors=True, service_workers='block', viewport={'width': width, 'height': 844 if width < 500 else 900}, has_touch=width < 500)
    hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
    async def outside(rt):
        u = rt.request.url
        if u.startswith(app): return await rt.continue_()
        if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps(LITE), headers=hdr)
        if u.startswith('https://www.bungie.net/'): return await rt.fulfill(body='{}' if '/common/' in u else json.dumps({"ErrorCode": 1, "Response": {}}), headers=hdr)
        if u.endswith('.txt'): return await rt.fulfill(body='title:Test list\ndimwishlist:item=700&perks=1,2\n', headers=dict(hdr, **{'content-type': 'text/plain'}))
        await rt.fulfill(status=404, body='', headers=hdr)
    await ctx.route('**/*', outside)
    S = {'lost': False, 'sent': []}   # what the pages told the server about the player's own setting
    async def setting(rt):
        if rt.request.method == 'POST':
            S['sent'].append(json.loads(rt.request.post_data)['on'])
            if S['lost']: return await rt.abort()
        try: await rt.continue_()
        except Exception: pass
    await ctx.route('**/api/settings/game-changes', setting)
    r = await ctx.request.post(app + '/auth/login', headers={'Origin': app}, form={'trusted': '1'}, max_redirects=0)
    await ctx.request.get(app + '/auth/callback?code=web-100-%d&state=%s' % (time.time_ns(), re.search(r'[?&]state=([^&]+)', r.headers['location']).group(1)), max_redirects=0)
    perr = []
    async def tab(page='vault.html', ready='.vit'):
        p = await ctx.new_page(); p.on('pageerror', lambda e: perr.append(str(e))); await p.goto(app + '/' + page)
        await until(p, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && state.acct && !state.scanning && document.querySelector('%s')" % ready)
        await until(p, "!['', 'checking'].includes(changesState())")
        return p
    bar = lambda p: p.evaluate("(() => { const b = document.getElementById('gcBar'), s = document.getElementById('gcSwitch'); return { state: b.dataset.gc, text: b.innerText.replace(/\\s+/g, ' ').trim(), sw: s.checkVisibility(), on: s.getAttribute('aria-checked') }; })()")
    async def menu(p):
        await p.click('#acctBtn'); m = await p.evaluate("(() => { const m = document.getElementById('gcMenu'); return [m.innerText.replace(/\\s+/g, ' ').trim(), m.getAttribute('aria-checked'), m.getAttribute('aria-disabled')]; })()"); await p.keyboard.press('Escape'); return m
    server = lambda: (ask("sql SELECT allow FROM game_changes WHERE owner = '%s'" % ME) or [{'allow': None}])[0]['allow']
    switch = lambda v: ask("sql UPDATE game_changes SET allow = %d WHERE owner = '*'" % v)
    sent = lambda: len(ask('writes'))
    move = "transfer({ id: '%s', hash: %d, name: 'W', charId: null, loc: 'Vault' }, false, '%s').then(() => 'sent', e => e.message)" % (ITEM, HASH, C1)
    fits = "[document.documentElement.scrollWidth <= innerWidth, document.getElementById('gcBar').getBoundingClientRect().right <= innerWidth]"
    again = "D2RC_CLOUD.refreshChangesOn().then(() => 0)"
    async def consented():   # the player turned changes on while they were open; then they were closed
        switch(3); p = await tab(); ok = await p.evaluate("setGameChanges('%s', true, 'user')" % ME); await until(p, "changesState() === 'on'")
        check(ok is True and server() == 1, E + 'while open: turned on and stored', (ok, server())); switch(0); await p.evaluate(again); await until(p, "changesState() === 'unavailable'"); return p

    if not writes:
        ask("sql INSERT INTO game_changes (owner, bnet_id, allow, updated_at) VALUES ('%s', '100', 1, 0)" % ME)
        a = await tab(); s = await bar(a); check(s['state'] == 'held' and s['sw'], E + 'a setting saved earlier is offered to be turned off', s)
        await a.click('#gcSwitch'); await until(a, "!gcUntold('%s') && changesState() === 'unavailable'" % ME); s = await bar(a); check(server() == 0 and not s['sw'] and sent() == 0, E + 'stored off, nothing sent', (server(), s))
        check(not perr, E + 'no page errors', perr[:3]); await br.close(); return

    print('1. closed, the setting never turned on: nothing is offered', flush=True)
    switch(0); p = await tab(); s = await bar(p); m = await menu(p)
    check(s['state'] == 'unavailable' and not s['sw'] and m[2] == 'true', E + 'says not available, no switch, the menu entry is not usable', (s, m)); await p.close()

    print('2. closed with the setting still on', flush=True)
    a = await consented(); await a.close(); w = sent()
    for page, ready in PAGES:
        p = await tab(page, ready); s = await bar(p); m = await menu(p)
        check(s['state'] == 'held' and s['sw'] and s['on'] == 'true' and 'Not available' in s['text'] and 'still on' in s['text'], E + page + ': says nothing can be changed, that the setting is still on, and offers to turn it off', s)
        check(m == ['In-game changes Still on. Turn off', 'true', 'false'], E + page + ': the same in the account menu', m)
        check(await p.evaluate(fits) == [True, True], E + page + ': fits the window')
        r = await p.evaluate(move); check(r != 'sent' and not await p.evaluate('gameChangesOn()'), E + page + ': nothing is sent while closed, whatever the setting says', r)
        if SHOTS: await p.screenshot(path=os.path.join(SHOTS, 'held_%s_%s_%d.png' % (engine, page.split('.')[0], width)))
        await p.close()
    check(sent() == w and server() == 1, E + 'and looking at it changed nothing', (sent(), server()))

    print('3. turning it off with the switch on the page', flush=True)
    a = await tab(); b = await tab(); S['sent'].clear(); await a.bring_to_front(); await a.focus('#gcSwitch'); await a.keyboard.press('Space')
    await until(a, "changesState() === 'unavailable' && document.getElementById('gcBar').dataset.gc === 'unavailable'"); await until(a, "!gcUntold('%s')" % ME)
    s = await bar(a); check(server() == 0 and S['sent'] == [False] and not s['sw'] and not await a.evaluate("!!document.querySelector('.uic')"), E + 'by keyboard, without a question: stored off, and there is nothing left to press', (server(), S['sent'], s))
    check(await a.text_content('#gcLive') == 'Your own setting for in-game changes is now off.', E + 'announced as off', await a.text_content('#gcLive'))
    check(await a.evaluate("document.activeElement.id") == 'gcBar', E + 'the focus stays at the switch line', await a.evaluate("document.activeElement.id || document.activeElement.tagName"))
    await until(b, "document.getElementById('gcBar').dataset.gc === 'unavailable'"); check(True, E + 'the other tab follows')
    r = await a.evaluate("askChanges(true)"); r2 = await a.evaluate("setGameChanges('%s', true, 'user')" % ME); await asyncio.sleep(0.3)
    check(r is False and r2 is False and server() == 0 and await a.evaluate('changesState()') == 'unavailable', E + 'it cannot be turned on while closed, in the page or at the server', (r, r2, server()))
    switch(3); await a.evaluate(again); await until(a, "changesState() === 'off'"); check(server() == 0 and (await bar(a))['on'] == 'false', E + 'changes reopen: the setting stays off', server())
    await a.close(); await b.close()

    print('4. turning it off in the account menu', flush=True)
    a = await consented(); await a.bring_to_front(); await a.click('#acctBtn'); await a.click('#gcMenu'); await until(a, "document.getElementById('gcBar').dataset.gc === 'unavailable'"); await until(a, "!gcUntold('%s')" % ME)
    check(server() == 0, E + 'stored off', server()); await a.close()

    print('5. turning it off in Settings', flush=True)
    a = await consented(); await a.goto(app + '/index.html#settings-cloud'); await until(a, "document.getElementById('clGameChanges') && document.getElementById('clGameChanges').checkVisibility()")
    t = await a.inner_text('#clWrites'); check('Not available' in t and await a.is_checked('#clGameChanges'), E + 'Settings shows the box ticked while changes are not available', t)
    check(await a.evaluate("document.documentElement.scrollWidth <= innerWidth"), E + 'Settings fits the window')
    if SHOTS: await a.locator('#clGameChanges').scroll_into_view_if_needed(); await a.screenshot(path=os.path.join(SHOTS, 'held_%s_settings_%d.png' % (engine, width)))
    await a.click('#clGameChanges'); await until(a, "!document.getElementById('clGameChanges')"); await until(a, "!gcUntold('%s')" % ME); check(server() == 0 and not await a.evaluate("!!document.querySelector('.uic')"), E + 'cleared: stored off, and the box is gone', server()); await a.close()

    print('6. the server cannot be told', flush=True)
    a = await consented(); S['lost'] = True; await a.click('#gcSwitch'); await until(a, "document.getElementById('gcBar').dataset.gc === 'untoldClosed'")
    s = await bar(a); check('Off in this browser' in s['text'] and 'your setting can still be on there' in s['text'] and not s['sw'] and server() == 1, E + 'says it is off here only, and offers no switch', (s, server()))
    check((await menu(a))[2] == 'true', E + 'the menu entry is not usable')
    await a.goto(app + '/index.html#settings-cloud'); await until(a, "document.getElementById('clWrites') && D2RC_CLOUD.session && typeof D2RC_CLOUD.session.writesEnabled === 'boolean'"); await asyncio.sleep(0.3)
    check(not await a.evaluate("!!document.getElementById('clGameChanges')"), E + 'Settings does not say it is still on while this browser has it off')
    await a.goto(app + '/vault.html'); await until(a, "document.getElementById('gcBar') && document.getElementById('gcBar').dataset.gc === 'untoldClosed'"); check(server() == 1, E + 'after a reload it still says off here only')
    S['lost'] = False; await a.evaluate(again); await until(a, "!gcUntold('%s')" % ME, 40); await until(a, "document.getElementById('gcBar').dataset.gc === 'unavailable'"); check(server() == 0, E + 'reachable again: the server is told', server())
    await a.close()

    print('7. open to the owner only, and this account is not an owner', flush=True)
    a = await consented(); switch(2); await a.evaluate(again); await until(a, "document.getElementById('gcBar').dataset.gc === 'held'")
    await a.click('#gcSwitch'); await until(a, "!gcUntold('%s') && changesState() === 'unavailable'" % ME); check(server() == 0, E + 'offered and stored off', server())
    check(not perr, E + 'no page errors', perr[:3]); await br.close()

async def main():
    async with async_playwright() as pw:
        for engine, width, writes in (('chromium', 1280, True), ('chromium', 390, True), ('chromium', 390, False), ('webkit', 390, True)):
            srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site'] + (['--writes-enabled'] if writes else []), stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
            def ask(cmd): srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
            try:
                line = srv.stdout.readline()
                if not line.startswith('{'): check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
                info = json.loads(line)
                ask('items ' + json.dumps({ITEM: {'itemHash': HASH}})); ask('profile ' + json.dumps(profile())); ask('definitions ' + json.dumps(DEFS))
                ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}))
                await work(pw, engine, info['origin'], ask, width, writes)
            finally:
                try: srv.stdin.close(); srv.wait(timeout=20)
                except Exception: srv.kill()
asyncio.run(main())
print('errors', errs)
