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
    P = {'how': 'ok', 'sent': [], 'gate': None, 'stored': 0, 'arrived': 0}; G = {'how': 'ok', 'gate': None}
    async def setting(rt):
        if rt.request.method == 'POST':
            P['sent'].append(json.loads(rt.request.post_data)['on'])
            how = P['how']   # decided when the request arrives: the test changes it while others are held
            if how == 'lost': return await rt.abort()
            if how == 'held': await P['gate'].wait()
            if how == 'kept': await P['keep'].wait()   # not passed on until let go: the app's own retries, while the test looks
            if how == 'hung':   # waits, then reaches the server for certain (the test's own fetch), whatever the page did with it meanwhile
                await P['gate'].wait(); got = await rt.fetch(); P['arrived'] += 1
                try: return await rt.fulfill(response=got)
                except Exception: return
            if how in ('late', 'swallowed'):   # the server has it; its answer comes later, or never
                got = await rt.fetch(); P['stored'] += 1
                if how == 'swallowed': return await rt.abort()
                await P['gate'].wait()
                try: return await rt.fulfill(response=got)
                except Exception: return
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
        await p.click('#acctBtn'); m = await p.evaluate("(() => { const m = document.getElementById('gcMenu'); return [m.checkVisibility(), m.innerText.replace(/\\s+/g, ' ').trim(), m.getAttribute('aria-checked'), m.getAttribute('aria-disabled') === 'true' && !m.disabled, m.getAttribute('role'), document.activeElement.id]; })()"); await p.keyboard.press('Escape'); m.append(await p.evaluate('document.activeElement.id')); return m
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
            check(b['shown'] and not b['sw'] and 'Not available' in b['text'] and m[0] and 'Not available' in m[1] and m[3] and m[5] == 'gcMenu' and m[6] == 'acctBtn', E + page + ': says that this version cannot change gear, and offers no switch', (b, m))
            r = await p.evaluate(out('1009010')); why = await p.evaluate('writeWhy()'); check('sent' != r and n() == 0 and 'turn them on' not in r + why and 'cannot change your gear' in why, E + page + ': nothing is sent, and nobody is told to turn it on', (r, why)); await p.close()
        await br.close(); return

    print('1. a new account', flush=True)
    for page, ready in PAGES:
        p = await tab(page, ready); b = await bar(p); m = await menu(p); w = n()
        check(b['shown'] and b['sw'] and b['on'] == 'false' and b['role'] == 'switch' and b['name'] == 'In-game changes' and 'In-game changes: Off.' in b['text'], E + page + ': off, with the switch', b)
        check(m[0] and m[1] == 'In-game changes Off' and m[2] == 'false' and m[4] == 'menuitemcheckbox' and m[5] == 'gcMenu' and m[6] == 'acctBtn', E + page + ': and first in the account menu; Escape gives the focus back to its button', m)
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
    P['how'], P['gate'] = 'held', asyncio.Event(); await until(a, "changesState() === 'off'"); await a.click('#gcSwitch'); await a.click('#uicOk'); await until(a, "document.getElementById('gcBar').dataset.gc === 'turning'"); s = await bar(a)
    check('Turning on.' in s['text'] and s['on'] == 'false' and not await a.evaluate('gameChangesOn()') and await a.get_attribute('#gcSwitch', 'aria-busy') == 'true' and not (await status(a)).startswith('Not turned on'), E + 'while the server is asked: Turning on, still off, and the message of the failed try is gone', (s, await status(a)))
    await a.click('#gcSwitch'); P['gate'].set(); P['how'] = 'ok'; await until(a, "!gcUntold('%s')" % ME, 40); await asyncio.sleep(0.3); check(await a.evaluate('changesState()') == 'off' and server() == 0 and not await a.evaluate("!!document.querySelector('.uic')"), E + 'a press meanwhile keeps it off, here and at the server', server())
    await a.click('#gcSwitch'); await a.click('#uicOk'); await until(a, "changesState() === 'on'"); check(not (await status(a)).startswith('Not turned on') and await a.text_content('#gcLive') == 'In-game changes: On.', E + 'on: announced', (await status(a), await a.text_content('#gcLive')))
    check(server() == 1 and (await bar(a))['on'] == 'true' and 'In-game changes: On.' in (await bar(a))['text'] and (await menu(a))[2] == 'true', E + 'confirmed by the server: on, here and in the menu', await bar(a))
    if SHOTS: await a.screenshot(path=os.path.join(SHOTS, 'on_%s_%d.png' % (engine, width)))
    await until(b, "changesState() === 'on'"); check((await bar(b))['on'] == 'true', E + 'the other tab knows it')
    w = n(); r = await a.evaluate(out('1009011')); check(r == 'sent' and n() == w + 1, E + 'control: now a move is sent, once', r)

    print('3. turning it off', flush=True)
    P['how'], P['gate'] = 'held', asyncio.Event(); await a.click('#acctBtn'); await a.click('#gcMenu')
    now = await a.evaluate("[changesState(), gameChangesOn(), !!document.querySelector('.uic')]"); check(now == ['off', False, False] and server() == 1, E + 'off at once and without a question, before the server has answered', now)
    await until(b, "changesState() === 'off'", 3); check(await b.text_content('#gcLive') == 'In-game changes: Off.', E + 'the other tab announces it'); w = n(); r = [await a.evaluate(out('1009012')), await b.evaluate(out('1009013'))]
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
    await c.click('#gcSwitch'); await asyncio.sleep(0.6); check(await c.evaluate('changesState()') == 'off' and server() == 0, E + 'a press keeps them off even then', (await c.evaluate('changesState()'), server())); G['gate'].set(); G['how'] = 'ok'; await asyncio.sleep(0.5)
    check(await c.evaluate('changesState()') == 'off', E + 'and a late answer does not turn it on again'); await c.close()

    print('5b. answers that come late, are lost or never come', flush=True)
    ON, SAMPLE = "changesState() === 'on'", "window.__saw = []; clearInterval(window.__sw); window.__sw = setInterval(() => { if (gameChangesOn()) window.__saw.push(Date.now()); }, 5); 0"
    saw = lambda p: p.evaluate("(clearInterval(window.__sw), window.__saw.length)")
    async def settle(on):   # both tabs and the server agree
        P['how'] = 'ok'; await a.evaluate("setGameChanges('%s', %s, 'user')" % (ME, 'true' if on else 'false'))
        for p in (a, b): await until(p, "changesState() === '%s'" % ('on' if on else 'off'))
        await asyncio.sleep(0.3)
    await settle(False)
    # tab one turns on, the server has it, the answer is slow. Tab two sees "on" and turns off, which the server never hears
    P['how'], P['gate'], P['stored'] = 'late', asyncio.Event(), 0; await a.evaluate("window.__on = setGameChanges('%s', true, 'user'); 0" % ME)
    while not P['stored']: await asyncio.sleep(0.02)
    gate = P['gate']; await b.evaluate('D2RC_CLOUD.refreshChangesOn().then(() => 0)'); await until(b, ON); P['how'] = 'lost'; await b.evaluate("setGameChanges('%s', false, 'user'); 0" % ME); await a.evaluate(SAMPLE); await b.evaluate(SAMPLE)
    gate.set(); told = await a.evaluate('window.__on'); await asyncio.sleep(0.6); w = n(); r = [await a.evaluate(out('1009016')), await b.evaluate(out('1009017'))]
    check(told is False and [await saw(a), await saw(b)] == [0, 0] and n() == w and all('off' in x for x in r) and server() == 1, E + 'a late answer to an older "on" never undoes an "off" made in the other tab: nothing is sent', (told, r, server()))
    P['how'] = 'ok'; await until(a, "!gcUntold('%s')" % ME, 40); check(server() == 0 and await a.evaluate('changesState()') == 'off', E + 'and the server is told by itself, without a reload', server())
    # the other order: the "on" is slow on its way, the other tab's "off" is confirmed first, and then the "on" reaches the server
    await settle(False); P['how'], P['gate'] = 'held', asyncio.Event(); gate = P['gate']; await a.evaluate("window.__on = setGameChanges('%s', true, 'user'); 0" % ME); await asyncio.sleep(0.3); P['how'] = 'ok'
    await b.evaluate("setGameChanges('%s', false, 'user').then(() => 0)" % ME); early = [server(), await b.evaluate("gcUntold('%s')" % ME)]; old = await b.evaluate("localStorage.getItem('gameChanges')"); await a.evaluate(SAMPLE); await b.evaluate(SAMPLE); gate.set(); told = await a.evaluate('window.__on'); mid = server()
    await b.evaluate('D2RC_CLOUD.refreshChangesOn().then(() => 0)'); await asyncio.sleep(0.3); w = n(); r = [await a.evaluate(out('1009016')), await b.evaluate(out('1009017'))]
    check(early[0] == 0 and early[1] and told is False and mid == 1 and n() == w and all('off' in x for x in r), E + 'an "on" that reaches the server after a confirmed "off" of the other tab turns nothing on', (early, told, mid, r))
    await until(a, "!gcUntold('%s')" % ME, 60); await b.evaluate('D2RC_CLOUD.refreshChangesOn().then(() => 0)'); await asyncio.sleep(0.3)
    check(server() == 0 and [await saw(a), await saw(b)] == [0, 0] and [await p.evaluate('changesState()') for p in (a, b)] == ['off', 'off'], E + 'and it is taken back at the server; neither tab was ever on', server())
    # a tab writes the record back as it was while that "on" was out (WebKit's storage is late between tabs): the tab that asked takes its old note out
    await b.evaluate("v => localStorage.setItem('gameChanges', v)", old); await until(a, "!gcAsking('%s')" % ME, 5); await a.evaluate('D2RC_CLOUD.refreshChangesOn().then(() => 0)'); check('"ask"' in old and not await a.evaluate("gcUntold('%s')" % ME) and await a.evaluate('changesState()') == 'off', E + 'an old note of an answered request is taken out, and the off is settled')
    # an "on" without an answer in time: "stay off" is said, and it stays true when the "on" arrives after all
    P['how'], P['gate'] = 'held', asyncio.Event(); gate = P['gate']; await a.bring_to_front(); await a.evaluate('window.D2RC_TIMEOUT_SCALE = .1; 0'); await a.click('#gcSwitch'); await a.click('#uicOk'); await until(a, "/stay off/.test(document.getElementById('status').textContent)", 15); P['how'] = 'ok'; await a.evaluate(SAMPLE); gate.set(); await asyncio.sleep(0.3)
    await a.evaluate('D2RC_CLOUD.refreshChangesOn().then(() => 0)'); await until(a, "!gcUntold('%s')" % ME, 40); check(server() == 0 and await saw(a) == 0 and await a.evaluate('changesState()') == 'off', E + 'after "stay off" an "on" that arrives late is taken back', server())
    # neither saved nor told: still off, also after the next read, and told as soon as it can be
    await settle(True); P['how'] = 'lost'; await a.evaluate("window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v){ if (k === 'gameChanges') throw new Error('full'); return window.__set.call(this, k, v); }; 0"); await a.evaluate("setGameChanges('%s', false, 'user').then(() => 0)" % ME); await a.evaluate(SAMPLE); await a.evaluate('D2RC_CLOUD.refreshChangesOn().then(() => 0)'); await asyncio.sleep(0.3); was = server()
    P['how'] = 'ok'; [await asyncio.sleep(0.2) for _ in range(150) if server()]; check(was == 1 and server() == 0 and await saw(a) == 0, E + 'an "off" that is neither saved nor told stays off here and is told again', (was, server())); await a.evaluate('Storage.prototype.setItem = window.__set; window.D2RC_TIMEOUT_SCALE = 0; 0')
    # the server has the "on", its answer is lost: what is said and what is true are the same
    await settle(False); P['how'] = 'swallowed'; await a.bring_to_front(); await a.click('#gcSwitch'); await a.click('#uicOk'); await until(a, "document.getElementById('gcBar').dataset.gc !== 'turning' && !['off', 'checking'].includes(changesState())"); await asyncio.sleep(0.3)
    check(server() == 1 and await a.evaluate('changesState()') == 'on' and 'stay off' not in await status(a), E + '"on" stored but its answer lost: read again, and it says on because it is on', await status(a))
    # the record cannot be saved: this tab is off all the same, and the server is told
    P['how'] = 'ok'; await a.evaluate("window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v){ if (k === 'gameChanges') throw new Error('full'); return window.__set.call(this, k, v); }; 0")
    await a.click('#gcSwitch'); now = await a.evaluate('gameChangesOn()'); await asyncio.sleep(0.6); w = n(); r = await a.evaluate(out('1009018')); check(now is False and server() == 0 and n() == w and 'off' in r, E + 'the choice cannot be saved: off at once all the same, and at the server', (now, server(), r))
    await a.evaluate("Storage.prototype.setItem = window.__set; 0"); await settle(True)
    # the server never answers: it is said after a while, and a later "on" does not wait behind it for ever
    P['how'], P['gate'] = 'held', asyncio.Event(); await a.evaluate('window.D2RC_TIMEOUT_SCALE = .1; 0'); await a.click('#gcSwitch'); await until(a, "document.getElementById('gcBar').dataset.gc === 'untold'", 10); check(not await a.evaluate('gameChangesOn()'), E + 'no answer at all to "off": off, and the line says that the server could not be told'); gate = P['gate']
    P['how'] = 'ok'; await a.click('#gcSwitch'); await a.click('#uicOk'); await until(a, ON, 10); check(server() == 1, E + '"on" afterwards works'); gate.set(); await asyncio.sleep(0.5)
    # an "on" that hangs and arrives after the "off": the last choice wins in the end
    await settle(False); P['how'], P['gate'] = 'held', asyncio.Event(); gate = P['gate']; await a.evaluate("window.D2RC_TIMEOUT_SCALE = .1; setGameChanges('%s', true, 'user'); 0" % ME); await asyncio.sleep(2); P['how'] = 'ok'; await a.evaluate(SAMPLE); await a.evaluate("setGameChanges('%s', false, 'user').then(() => 0)" % ME); gate.set(); await asyncio.sleep(0.4); mid = server()
    await until(a, "!gcUntold('%s')" % ME, 40); check(server() == 0 and await saw(a) == 0, E + 'an "on" that reaches the server after the "off" is taken back', (mid, server())); await a.evaluate('window.D2RC_TIMEOUT_SCALE = 0; 0')

    # the other way round in time: an "off" is on its way when an "on" that hung reaches the server after it, and the answer to the
    # "on" is back first. The "off" must not count as settled by its own, older answer
    await settle(False); P['how'], P['gate'], P['arrived'] = 'hung', asyncio.Event(), 0; hung = P['gate']; await a.evaluate("window.D2RC_TIMEOUT_SCALE = .3; setGameChanges('%s', true, 'user'); 0" % ME)
    while not P['sent'][-1]: await asyncio.sleep(0.02)
    # the "on" keeps the short time limit it was sent with; the "off" that follows gets the full one (15 s), so that its answer
    # is still awaited when it is let go. The check below says so when a machine was too slow for that
    await a.evaluate('window.D2RC_TIMEOUT_SCALE = 1; 0')
    await asyncio.sleep(0.2); P['how'], P['gate'], P['stored'] = 'late', asyncio.Event(), 0; told_off = P['gate']
    for _ in range(1500):   # the "on" gives up waiting, and the app tells the server "off" by itself
        if P['stored']: break
        await asyncio.sleep(0.02)
    since = time.monotonic()   # the older "off" is on its way from about here
    offs = len(P['sent']); P['how'], P['keep'] = 'kept', asyncio.Event()
    was = server(); await a.evaluate(SAMPLE); hung.set()
    for _ in range(500):   # the hung "on" reaches the server
        if P['arrived']: break
        await asyncio.sleep(0.02)
    await until(a, "!gcAsking('%s')" % ME, 20); late = server(); waiting = P['stored'] == 1 and len(P['sent']) == offs and time.monotonic() - since < 14
    P['how'] = 'ok'; await a.evaluate('window.D2RC_TIMEOUT_SCALE = .1; 0'); told_off.set(); P['keep'].set()   # the retries back off up to 5 minutes: shortened from here on
    check(waiting, E + 'the race was run: the older "off" was still waiting for its answer when the late "on" got in', (P['stored'], offs, len(P['sent']), round(time.monotonic() - since, 1)))
    await until(a, "!gcUntold('%s')" % ME, 90); await asyncio.sleep(0.3); await a.evaluate('D2RC_CLOUD.refreshChangesOn().then(() => 0)'); await asyncio.sleep(0.3)
    check([was, late] == [0, 1] and server() == 0 and await saw(a) == 0 and await a.evaluate('changesState()') == 'off', E + 'an "off" answered after a late "on" got in: told again, never settled on the older answer', (was, late, server(), await a.evaluate('changesState()')))
    await a.evaluate('window.D2RC_TIMEOUT_SCALE = 0; 0')
    # five change cards at once: the switch, the account button and the question stay in reach
    await a.bring_to_front(); await asyncio.sleep(0.5); await until(a, "changesState() === 'off'")
    await a.evaluate("window.scrollTo(0, 0); for (let k = 0; k < 6; k++) txnCard(null, { status: 'accepted', op: 'transfer', itemId: '100901' + k, hash: 700 + k, name: 'Weapon ' + k, from: 'Vault', to: 'Hunter', body: {} })"); await until(a, "document.querySelectorAll('#txnFloat .sev').length >= 3")
    free = "q => { const e = document.querySelector(q), r = e.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!at && (e === at || e.contains(at)); }"
    r = [await a.evaluate(free, q) for q in ('#gcSwitch', '#acctBtn')]; await a.click('#acctBtn'); r.append(await a.evaluate(free, '#gcMenu')); await a.keyboard.press('Escape'); await a.click('#gcSwitch'); await a.wait_for_selector('.uic'); r += [await a.evaluate(free, q) for q in ('#uicNo', '#uicOk', '#uicTitle')]
    if SHOTS: await a.screenshot(path=os.path.join(SHOTS, 'cards_%s_%d.png' % (engine, width)))
    await a.click('#uicNo'); check(all(r), E + 'with many change cards the switch, the menu and the question are not covered', r)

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
