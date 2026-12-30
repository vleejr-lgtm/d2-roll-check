"""The switch for in-game changes (core.js changesState / askChanges, shell.js, cloud/cloudmode.js): a new account starts read only;
one switch on the pages with gear and one in the account menu; on asks first and counts only when the server confirmed it; off
asks nothing and counts at once, also in the other tab, also when the server cannot be told. On the built cloud site with the
real worker, a local D1 and a fake Bungie, by real clicks and keys. Chromium at 1280 and 390 px, WebKit the main path.
Needs: npm ci in worker/app."""
import asyncio, json, os, re, subprocess, time
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:600]), flush=True)
    if not c: errs.append(m)
C1, C2, KIN, VAULT, ME = '100501', '100502', 1498876634, 138197802, '100:100001'
ID = {str(1009010 + n): 700 + n for n in range(10)}
LITE = {str(h): {"displayProperties": {"name": 'Weapon %d' % h, "icon": "/i.png"}, "itemType": 3, "itemTypeDisplayName": "Pulse Rifle", "inventory": {"tierType": 5, "bucketTypeHash": KIN}, "classType": 3} for h in ID.values()}
DEFS = {'/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/%s/' % h: dict(d, hash=int(h)) for h, d in LITE.items()}
OTHER = ('1009050', 750)   # carried by the second character: what Make room would move aside
LITE['750'] = dict(LITE['700'], displayProperties={"name": 'Carried', "icon": "/i.png"}); DEFS['/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/750/'] = dict(LITE['750'], hash=750)
LOST = ('1009051', 751)   # in the second character's Postmaster
LITE['751'] = dict(LITE['700'], displayProperties={"name": 'Lost', "icon": "/i.png"}); DEFS['/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/751/'] = dict(LITE['751'], hash=751)
DEFS['/Platform/Destiny2/Manifest/DestinyInventoryBucketDefinition/%d/' % KIN] = {"hash": KIN, "itemCount": 30, "category": 3}
def profile():   # it never catches up: every copy is in the Vault, whatever was moved
    ch = {"classType": 1, "light": 2000, "raceHash": 1, "emblemPath": "/e.png"}
    return {"responseMintedTimestamp": "2026-12-28T10:00:00Z", "characters": {"data": {C1: dict(ch, characterId=C1, dateLastPlayed="2026-12-28T00:00:00Z"), C2: dict(ch, characterId=C2, dateLastPlayed="2026-12-01T00:00:00Z")}},
            "profileInventory": {"data": {"items": [{"itemHash": h, "itemInstanceId": i, "bucketHash": VAULT, "state": 0, "lockable": True} for i, h in ID.items()]}},
            "characterInventories": {"data": {C1: {"items": []}, C2: {"items": [{"itemHash": OTHER[1], "itemInstanceId": OTHER[0], "bucketHash": KIN, "state": 0, "lockable": True}, {"itemHash": LOST[1], "itemInstanceId": LOST[0], "bucketHash": 215593132, "state": 0, "lockable": True}]}}}, "characterEquipment": {"data": {C1: {"items": []}, C2: {"items": []}}}, "itemComponents": {"instances": {"data": {}}}}
CARDS = "JSON.parse(localStorage.getItem('stream') || '[]').filter(e => e.kind === 'txn')"
HOLDS = "Object.keys(localStorage).filter(k => k.startsWith('writeHold:')).length"
async def until(p, expr, timeout=30):   # the site's policy stops wait_for_function
    end = time.time() + timeout
    while time.time() < end:
        try:
            if await p.evaluate('!!(' + expr + ')'): return True
        except Exception: pass
        await asyncio.sleep(0.02)
    raise Exception("timed out waiting for " + expr)

PAGES = [('vault.html', '.vit'), ('character.html', '.ctile'), ('armor.html', '#grid'), ('index.html#weapons', '#grid'), ('loadouts.html#loadouts', '#loGame')]
SHOTS = os.environ.get('SWITCH_SHOTS')
async def work(pw, engine, app, ask, writes, width):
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
    # the player's choice on its way to the server: as it is, held until let go, or lost
    P = {'how': 'ok', 'sent': [], 'gate': None}; G = {'how': 'ok', 'gate': None}
    async def setting(rt):
        if rt.request.method == 'POST':
            P['sent'].append(json.loads(rt.request.post_data)['on'])
            if P['how'] == 'lost': return await rt.abort()
            if P['how'] == 'held': await P['gate'].wait()
        elif G['how'] == 'held': await G['gate'].wait()
        try: await rt.continue_()
        except Exception: pass
    await ctx.route('**/api/settings/game-changes', setting)
    async def sign_in(bnet):
        r = await ctx.request.post(app + '/auth/login', headers={'Origin': app}, form={'trusted': '1'}, max_redirects=0)
        await ctx.request.get(app + '/auth/callback?code=web-%s-%d&state=%s' % (bnet, time.time_ns(), re.search(r'[?&]state=([^&]+)', r.headers['location']).group(1)), max_redirects=0)
    perr = []
    async def tab(page='vault.html', ready='.vit', known=True):
        p = await ctx.new_page(); p.on('pageerror', lambda e: perr.append(str(e))); await p.goto(app + '/' + page)
        await until(p, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && state.acct && !state.scanning && document.querySelector('%s')" % ready)
        if known: await until(p, "!['', 'checking'].includes(changesState())")
        return p
    bar = lambda p: p.evaluate("(() => { const b = document.getElementById('gcBar'), s = document.getElementById('gcSwitch'); return { shown: !!b && b.checkVisibility(), text: b ? b.innerText.replace(/\\s+/g, ' ').trim() : '', sw: !!s && s.checkVisibility(), on: s && s.getAttribute('aria-checked'), role: s && s.getAttribute('role'), name: s && s.getAttribute('aria-label') }; })()")
    async def menu(p):
        await p.click('#acctBtn'); m = await p.evaluate("(() => { const m = document.getElementById('gcMenu'); return [m.checkVisibility(), m.innerText.replace(/\\s+/g, ' ').trim(), m.getAttribute('aria-checked'), m.disabled, m.getAttribute('role')]; })()"); await p.keyboard.press('Escape'); await p.mouse.click(5, 300); return m
    server = lambda who='100:100001': (ask("sql SELECT allow FROM game_changes WHERE owner = '%s'" % who) or [{'allow': None}])[0]['allow']
    n = lambda: len(ask('writes'))
    item = lambda i, at: "{ id: '%s', hash: %d, name: 'W', charId: %s, loc: '%s' }" % (i, ID[i], json.dumps(at), 'Hunter' if at else 'Vault')
    out = lambda i: "transfer(%s, false, '%s').then(() => 'sent', e => e.message)" % (item(i, None), C1)
    status = lambda p: p.evaluate("document.getElementById('status').textContent")
    box = lambda p: p.evaluate("(document.querySelector('.uic') || { innerText: '' }).innerText")
    await sign_in('100')

    if not writes:
        for page, ready in PAGES:
            p = await tab(page, ready); b = await bar(p); m = await menu(p)
            check(b['shown'] and not b['sw'] and 'Not available' in b['text'] and m[0] and 'Not available' in m[1] and m[3], E + page + ': says that this version cannot change gear, and offers no switch', (b, m))
            r = await p.evaluate(out('1009010')); check('sent' != r and n() == 0, E + page + ': nothing is sent', r); await p.close()
        await br.close(); return

    print('1. a new account', flush=True)
    for page, ready in PAGES:
        p = await tab(page, ready); b = await bar(p); m = await menu(p); w = n()
        check(b['shown'] and b['sw'] and b['on'] == 'false' and b['role'] == 'switch' and b['name'] == 'In-game changes' and 'In-game changes: Off.' in b['text'], E + page + ': off, with the switch', b)
        check(m[0] and m[1] == 'In-game changes Off' and m[2] == 'false' and m[4] == 'menuitemcheckbox', E + page + ': and in the account menu', m)
        r = await p.evaluate(out('1009010')); check('are off for this account' in r and n() == w, E + page + ': a move is refused, nothing sent', r)
        wide = await p.evaluate("[document.documentElement.scrollWidth <= innerWidth, document.getElementById('gcBar').getBoundingClientRect().right <= innerWidth]"); check(wide == [True, True], E + page + ': fits the window', wide)
        if SHOTS: await p.screenshot(path=os.path.join(SHOTS, 'off_%s_%s_%d.png' % (engine, page.split('.')[0], width)))
        await p.close()
    a = await tab(); check(server() is None and not P['sent'] and 'allowed' not in (await a.evaluate("[...document.querySelectorAll('.toast')].map(t => t.textContent).join()")), E + 'nothing was told to the server, and nothing claims that changes are allowed')
    check(await a.evaluate("JSON.parse(localStorage.getItem('gameChanges')).owners['%s'].on" % ME) is False, E + "this browser's own record is off as well")

    print('2. turning it on asks first', flush=True)
    b = await tab()   # the other tab
    await a.bring_to_front(); await a.focus('#gcSwitch'); await a.keyboard.press('Space'); await a.wait_for_selector('.uic'); t = await box(a)
    check('Turn on in-game changes?' in t and all(x in t for x in ('move items', 'equip', 'lock and unlock', 'Postmaster', 'this Destiny account only', 'Turning it off works at once')), E + 'the question names what becomes possible', t)
    check(await a.evaluate("document.activeElement.id") == 'uicNo', E + 'the keyboard is inside the question, on Keep off')
    if SHOTS: await a.screenshot(path=os.path.join(SHOTS, 'ask_%s_%d.png' % (engine, width)))
    await a.keyboard.press('Escape'); await asyncio.sleep(0.2); check(not P['sent'] and (await bar(a))['on'] == 'false' and await a.evaluate("document.activeElement.id") == 'gcSwitch', E + 'Escape: still off, nothing told, the focus is back on the switch')
    P['how'] = 'lost'; await a.keyboard.press('Space'); await a.click('#uicOk'); await until(a, "document.getElementById('status').textContent.includes('Not turned on')")
    check((await bar(a))['on'] == 'false' and not await a.evaluate('gameChangesOn()') and server() is None, E + 'the server does not hear it: it stays off and says so', await status(a))
    P['how'] = 'ok'; await until(a, "changesState() === 'off'"); await a.click('#gcSwitch'); await a.click('#uicOk'); await until(a, "changesState() === 'on'")
    check(server() == 1 and (await bar(a))['on'] == 'true' and 'In-game changes: On.' in (await bar(a))['text'] and (await menu(a))[2] == 'true', E + 'confirmed by the server: on, here and in the menu', await bar(a))
    if SHOTS: await a.screenshot(path=os.path.join(SHOTS, 'on_%s_%d.png' % (engine, width)))
    await until(b, "changesState() === 'on'"); check((await bar(b))['on'] == 'true', E + 'the other tab knows it')
    w = n(); r = await a.evaluate(out('1009011')); check(r == 'sent' and n() == w + 1, E + 'control: now a move is sent, once', r)

    print('3. turning it off', flush=True)
    P['how'], P['gate'] = 'held', asyncio.Event(); await a.click('#acctBtn'); await a.click('#gcMenu')
    now = await a.evaluate("[changesState(), gameChangesOn(), !!document.querySelector('.uic')]"); check(now == ['off', False, False] and server() == 1, E + 'off at once and without a question, before the server has answered', now)
    await until(b, "changesState() === 'off'", 3); w = n(); r = [await a.evaluate(out('1009012')), await b.evaluate(out('1009013'))]
    check(n() == w and all('are off' in x for x in r) and server() == 1, E + 'also in the other tab: nothing is sent from either while the server still says on', r)
    P['gate'].set(); P['how'] = 'ok'; await asyncio.sleep(0.5); check(server() == 0 and not await a.evaluate("gcUntold('%s')" % ME), E + 'then the server knows it too', server())
    # a change that waits for Bungie, switched off in the other tab with the server not reachable
    on = lambda p: p.evaluate("setGameChanges('%s', true, 'user')" % ME)
    await on(a); await until(a, "changesState() === 'on'"); await until(b, "changesState() === 'on'"); ask('late 6000000'); r = await a.evaluate(out('1009014')); w = n()
    await a.evaluate("window.__p = pullTo(%s, null).then(() => 'sent', e => e.message); 0" % item('1009014', C1)); await until(a, CARDS + "[0].wait === 1")
    P['how'] = 'lost'; await b.bring_to_front(); await b.click('#gcSwitch'); r2 = await a.evaluate('window.__p'); check(r == 'sent' and 'off' in r2 and n() == w, E + 'a change that was waiting is not sent any more', (r, r2))

    print('4. the server cannot be told', flush=True)
    await until(b, "document.getElementById('gcState').textContent.includes('Off in this browser')"); s = await bar(b); check('another device can still be on' in s['text'] and s['on'] == 'false' and server() == 1, E + 'the switch line says it, and keeps saying it', s)
    if SHOTS: await b.screenshot(path=os.path.join(SHOTS, 'untold_%s_%d.png' % (engine, width)))
    P['sent'].clear(); await a.reload(); await until(a, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && !state.scanning && document.querySelector('.vit')"); await until(a, "changesState() === 'off'"); r = await a.evaluate(out('1009015'))
    check(server() == 1 and 'off' in r and n() == w and not await a.evaluate('gameChangesOn()'), E + 'after a reload it is still off here, although the server says on', r)
    check(P['sent'] and not any(P['sent']), E + 'and the server is told again', P['sent'])
    P['how'] = 'ok'; await a.evaluate('D2RC_CLOUD.refreshChangesOn().then(() => 0)'); await asyncio.sleep(0.6); check(server() == 0 and not await a.evaluate("gcUntold('%s')" % ME) and await a.evaluate('changesState()') == 'off' and 'In-game changes: Off.' in (await bar(a))['text'], E + 'reached: it is off there as well, and the line says so', server())

    print('5. quick changes of mind', flush=True)
    P['sent'].clear(); P['how'], P['gate'] = 'held', asyncio.Event(); await a.bring_to_front(); await a.click('#gcSwitch'); await a.click('#uicOk'); await asyncio.sleep(0.3)
    check(await a.evaluate('changesState()') == 'off', E + 'on is not on before the server says so'); await a.evaluate("setGameChanges('%s', false, 'user'); 0" % ME); P['gate'].set(); P['how'] = 'ok'; await asyncio.sleep(1)
    check(server() == 0 and await a.evaluate('changesState()') == 'off', E + 'on, then off before the answer: off here and at the server', (P['sent'], server()))
    G['how'], G['gate'] = 'held', asyncio.Event(); await on(b); await until(b, "changesState() === 'on'"); c = await tab(known=False); s = await bar(c)
    check('Checking' in s['text'] and s['on'] == 'false' and not await c.evaluate('gameChangesOn()'), E + 'not known yet: neither on nor off, nothing is sent', s)
    await c.evaluate("askChanges(false).then(() => 0)"); check(await c.evaluate('changesState()') == 'off' and server() == 0, E + 'it can be turned off even then', (await c.evaluate('changesState()'), server())); G['gate'].set(); G['how'] = 'ok'; await asyncio.sleep(0.5)
    check(await c.evaluate('changesState()') == 'off', E + 'and a late answer does not turn it on again'); await c.close()

    print('6. accounts and signing out', flush=True)
    await on(a); await until(a, "changesState() === 'on'"); await b.close(); await a.close(); ask('user 200 ' + json.dumps({'characters': {C1: {}}})); await sign_in('200'); ask("sql DELETE FROM game_changes WHERE owner = '200:200001'")
    p = await tab('vault.html', '#gcMenu'); await until(p, "localStorage.getItem('acctOwner') === '200:200001'"); s = await bar(p); check(s['on'] == 'false' and server('200:200001') is None and server() == 1, E + 'another account starts off, whatever the first one chose', s)
    await p.close(); await sign_in('100'); p = await tab(); s = await bar(p); check(s['on'] == 'true', E + 'the first account still has its own choice after signing in again', s)
    await p.evaluate("Promise.resolve(signOut()).then(() => 0)"); await asyncio.sleep(0.5); s = await bar(p); check(not s['shown'], E + 'signed out: no switch', s)
    check(not perr, E + 'no page errors', perr[:3]); await br.close()

async def main():
    async with async_playwright() as pw:
        for engine, writes, width in (('chromium', True, 1280), ('chromium', True, 390), ('chromium', False, 390), ('webkit', True, 390)):
            srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site'] + (['--writes-enabled'] if writes else []), stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
            def ask(cmd): srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
            try:
                line = srv.stdout.readline()
                if not line.startswith('{'): check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
                info = json.loads(line)
                ask('items ' + json.dumps(dict({i: {'itemHash': h} for i, h in ID.items()}, **{OTHER[0]: {'itemHash': OTHER[1], 'characterId': C2}, LOST[0]: {'itemHash': LOST[1], 'characterId': C2}}))); ask('profile ' + json.dumps(profile())); ask('definitions ' + json.dumps(DEFS))
                ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}))
                await work(pw, engine, info['origin'], ask, writes, width)
            finally:
                try: srv.stdin.close(); srv.wait(timeout=20)
                except Exception: srv.kill()
asyncio.run(main())
print('errors', errs)
