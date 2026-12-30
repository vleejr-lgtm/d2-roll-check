"""The page does not know for a moment whether in-game changes are on: after it comes back to the front, and for longer when
that read is slow or fails (docs/05m-transfer-reliability.md section 6). Not known is never "on", so nothing is sent, and not
"off", so a waiting change pauses and goes on. On the built cloud site with the real worker, a local D1 and a fake Bungie that
answers late. Chromium runs everything, WebKit the parts a phone meets. Needs: npm ci in worker/app."""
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

async def work(pw, engine, app, ask):
    E = engine + ': '
    br = await getattr(pw, engine).launch(**({'args': ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']} if engine == 'chromium' else {})); print(engine, br.version, flush=True)
    ctx = await br.new_context(ignore_https_errors=True, service_workers='block', viewport={'width': 1280, 'height': 900})
    hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
    async def outside(rt):
        u = rt.request.url
        if u.startswith(app): return await rt.continue_()
        if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps(LITE), headers=hdr)
        if u.startswith('https://www.bungie.net/'): return await rt.fulfill(body='{}' if '/common/' in u else json.dumps({"ErrorCode": 1, "Response": {}}), headers=hdr)
        if u.endswith('.txt'): return await rt.fulfill(body='title:Test list\ndimwishlist:item=700&perks=1,2\n', headers=dict(hdr, **{'content-type': 'text/plain'}))   # a god roll list for My Weapons
        await rt.fulfill(status=404, body='', headers=hdr)
    await ctx.route('**/*', outside)
    r = await ctx.request.post(app + '/auth/login', headers={'Origin': app}, form={'trusted': '1'}, max_redirects=0)
    await ctx.request.get(app + '/auth/callback?code=web-100-%d&state=%s' % (time.time_ns(), re.search(r'[?&]state=([^&]+)', r.headers['location']).group(1)), max_redirects=0)
    answers = []   # what the app server said to each change
    async def note(rs):
        if '/api/actions/' in rs.url:
            try: answers.append((rs.status, (await rs.json()).get('error')))
            except Exception: answers.append((rs.status, '?'))
    ctx.on('response', lambda rs: asyncio.ensure_future(note(rs)))
    async def tab():
        p = await ctx.new_page(); await p.goto(app + '/vault.html')
        await until(p, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && localStorage.getItem('acctOwner') === '%s' && state.acct && !state.scanning && document.querySelector('.vit')" % ME)
        await p.evaluate("setGameChanges('%s', true, 'user')" % ME); await until(p, "gameChangesOn('%s') === true" % ME)
        return p
    pg = await tab()
    ids = iter(list(ID) * 4)
    # Bungie catches up when the test says so (lag 0), never by the clock: a slow machine changes nothing
    LATE, LONG, SHORT = 6000000, "[0, .5, .5, 1, 2, 4, 6, 8]", "[0, .5, .5, .5, .5, .5, .5, .5]"   # seconds between the eight reads
    async def fresh(lag=LATE, waits=LONG):
        await asyncio.sleep(0.1)   # the last answer is noted
        ask('late %d' % lag); await pg.evaluate("InvModel.clear(); localStorage.setItem('stream', '[]'); settleAt.length = 0; settleGaveUp = 0; writeHold.clear(); 0")
        for p in ctx.pages: await p.evaluate("SETTLE_S.splice(0, SETTLE_S.length, ...%s); 0" % waits)
        answers.clear(); i = next(ids); fresh.w, fresh.r = len(ask('writes')), ask('itemreads'); return i
    sent = lambda: [w['op'] for w in ask('writes')[fresh.w:]]
    async def answered(n):   # what the app server answered, once it is all here
        end_ = time.time() + 10
        while len(answers) < n and time.time() < end_: await asyncio.sleep(0.02)
        return list(answers)
    item = lambda i, at: "{ id: '%s', hash: %d, name: 'W', charId: %s, loc: '%s' }" % (i, ID[i], json.dumps(at), 'Hunter' if at else 'Vault')
    OK = ".then(() => 'sent', e => (e.ambiguous ? 'UNKNOWN ' : e.readonly || e.held || e.stale ? 'not sent: ' : 'other: ') + e.message)"
    out = lambda i, to=C1: "transfer(%s, false, '%s')" % (item(i, None), to) + OK    # Vault to character
    back = lambda i, at=C1: "pullTo(%s, null)" % item(i, at) + OK                      # back to the Vault, as the buttons do
    begin = lambda p, js: p.evaluate("window.__p = " + js + "; 0")
    end = lambda p: p.evaluate("window.__p")
    WAITS = CARDS + "[0].wait === 1"
    async def held_up(js, p=None):
        """Starts a change that has to wait, sees it wait, lets Bungie catch up and answers what became of it."""
        p = p or pg; await begin(p, js); await until(p, WAITS); before = len(sent()); ask('lag 0'); r = await end(p); return r, before

    # the page's own read of the setting: as it is, slow (held until the test lets it go), failing, or refused
    CK = {'how': 'ok', 'n': 0, 'gate': None}
    async def setting(rt):
        if rt.request.method != 'GET': return await rt.continue_()
        CK['n'] += 1; how = CK['how']
        if how == 'slow': await CK['gate'].wait()
        if how == 'fail' or (isinstance(how, int) and how > 0):
            if isinstance(how, int): CK['how'] = how - 1 or 'ok'
            return await rt.fulfill(status=503, body='{"error":"x"}', headers={'content-type': 'application/json'})
        if how == 'none': return await rt.fulfill(status=401, body='{"error":"signin_required"}', headers={'content-type': 'application/json'})
        await rt.continue_()
    await ctx.route('**/api/settings/game-changes', setting)
    def slow(): CK.update(how='slow', gate=asyncio.Event(), n=0)
    def go_on(): CK['how'] = 'ok'; CK['gate'].set()
    BACK = "document.dispatchEvent(new Event('visibilitychange')); 0"   # the page is in front again: cloudmode.js reads the session and the setting
    UNKNOWN, KNOWN = "changesUnknown()", "gameChangesOn('%s') === true" % ME
    LEAP = "((ms) => { window.__now = window.__now || Date.now; const by = (window.__by = (window.__by || 0) + ms); Date.now = () => window.__now.call(Date) + by; })(%d); 0"
    HOME = "window.__by = 0; if (window.__now) Date.now = window.__now; 0"
    async def waiting(p=None):
        p = p or pg; i = await fresh(); await p.evaluate(out(i)); await begin(p, back(i)); await until(p, WAITS); return i
    async def quiet(p=None): CK.update(how='ok', n=0); await (p or pg).evaluate("SETTLE_END.ms = 90000; " + HOME)

    print('1. back to the page while a move waits', flush=True)
    i = await waiting(); slow(); await pg.evaluate(BACK); await until(pg, UNKNOWN); await until(pg, CARDS + "[0].wait === 2")
    await pg.evaluate("renderTxnFloat()"); said = await pg.evaluate("document.querySelector('#txnFloat .sev').textContent"); ask('lag 0'); await asyncio.sleep(1.5)
    check('Checking your settings' in said and 'Cancel' in said and 'turned off' not in said and len(sent()) == 1, E + '1 while the setting is read again the move pauses, says so, and nothing is sent although Bungie is ready', (said, sent()))
    go_on(); b = await end(pg); got = await answered(2)
    check(b == 'sent' and got == [(200, None)] * 2 and len(sent()) == 2 and ask('where')[i] == 'vault', E + '1 once it is known the move goes on: sent once', (b, got))
    await quiet(); i = await waiting(); await pg.evaluate(LEAP % 15000); slow(); await pg.evaluate(BACK); await until(pg, CARDS + "[0].wait === 2"); await asyncio.sleep(0.5); ask('lag 0'); go_on(); b = await end(pg)
    check(b == 'sent' and len(sent()) == 2, E + '1 asleep for 15 seconds, then back: the move goes on, sent once', (b, sent()))
    await quiet(); i = await waiting(); await pg.evaluate(LEAP % 120000); slow(); await pg.evaluate(BACK); ask('lag 0'); b = await end(pg); go_on(); await until(pg, KNOWN); await asyncio.sleep(1)
    check('waited too long' in b and len(sent()) == 1, E + '1 asleep for two minutes: over, and nothing is sent when the setting is known again', (b, sent()))

    await quiet(); i = await waiting(); slow(); await pg.evaluate(BACK); await until(pg, CARDS + "[0].wait === 2"); await pg.evaluate(LEAP % 120000); go_on(); ask('lag 0'); b = await end(pg); await asyncio.sleep(1)
    check('waited too long' in b and len(sent()) == 1 and not await pg.evaluate("InvModel.isBusy()"), E + '1 two minutes asleep in the middle of the pause: over, nothing sent', (b, sent()))
    if engine == 'chromium':   # all of the page's code really stopped for a while, timers and answers too, as on a phone; the clock is the real one
        cdp = await ctx.new_cdp_session(pg); await cdp.send('Debugger.enable')
        async def freeze(s): await cdp.send('Debugger.pause'); await asyncio.sleep(s); await cdp.send('Debugger.resume'); await pg.evaluate(BACK)
        await quiet(); i = await waiting(); n0 = ask('itemreads'); CK.update(how='ok', n=0); task = asyncio.ensure_future(freeze(15)); await asyncio.sleep(2); n1 = ask('itemreads'); await asyncio.sleep(11); n2 = ask('itemreads'); ask('lag 0'); await task; b = await end(pg)
        check(b == 'sent' and n1 == n2 and len(sent()) == 2, E + '1 frozen for 15 real seconds: it does nothing meanwhile, then goes on, sent once', (b, n0, n1, n2, sent()))
        await quiet(); i = await fresh(); await pg.evaluate(out(i)); await pg.evaluate("SETTLE_END.ms = 5000; 0"); await begin(pg, back(i)); await until(pg, WAITS); await freeze(7); ask('lag 0'); b = await end(pg); await asyncio.sleep(1); await cdp.send('Debugger.disable'); await cdp.detach()
        check('waited too long' in b and len(sent()) == 1, E + '1 frozen past its end: not sent', (b, sent()))
    # the page is not left busy: its redraws and follow-up reads go on
    busy = await pg.evaluate("InvModel.isBusy()"); await quiet(); i = await waiting(); slow(); await pg.evaluate(BACK); await until(pg, CARDS + "[0].wait === 2"); await asyncio.sleep(0.3); mid = await pg.evaluate("InvModel.isBusy()"); go_on(); ask('lag 0'); b = await end(pg)
    check(b == 'sent' and [busy, mid, await pg.evaluate("InvModel.isBusy()")] == [False] * 3, E + '1 after a pause the page is not left busy', (b, busy, mid))
    # not known only from the first question on (clicked right after coming back): the card stops waiting before the change is sent
    await quiet(); i = await fresh(0); await pg.evaluate(out(i)); await pg.evaluate("window.__b = window.__b || window.bungie; window.bungie = async (p, ...a) => { const r = await window.__b(p, ...a); if (p.includes('/Item/')) { document.dispatchEvent(new Event('visibilitychange')); while (!changesUnknown()) await new Promise(r => setTimeout(r, 5)); } return r; }; 0")
    slow(); await pg.evaluate("window.__f = window.fetch; window.__w = []; window.fetch = (u, o) => { if (String(u && u.url || u).includes('/api/actions/')) window.__w.push(%s[0].wait || 0); return window.__f(u, o); }; 0" % CARDS)
    await begin(pg, back(i)); await until(pg, CARDS + "[0].wait === 2"); go_on(); b = await end(pg); w = await pg.evaluate("window.fetch = window.__f; window.bungie = window.__b; window.__w")
    check(b == 'sent' and w == [0] and len(sent()) == 2, E + '1 when it is sent the card no longer says it waits', (b, w, sent()))

    print('2. the end stays where it was', flush=True)
    await quiet(); i = await fresh(); await pg.evaluate(out(i)); await pg.evaluate("SETTLE_END.ms = 4000; 0"); t = time.time(); await begin(pg, back(i)); await until(pg, WAITS)
    # back to the page again and again, a pause every time, until the change ends by itself
    await pg.evaluate("window.__over = 0; window.__p.then(() => { window.__over = 1; }); 0"); n = 0
    while time.time() - t < 25 and not await pg.evaluate("window.__over"):
        slow(); await pg.evaluate(BACK); await until(pg, UNKNOWN); await asyncio.sleep(0.5); go_on(); await until(pg, KNOWN); n += 1
    took = time.time() - t; over = await pg.evaluate("window.__over"); b = await end(pg) if over else 'still waiting'; ask('lag 0'); await asyncio.sleep(1)
    check('waited too long' in b and took < 20 and n >= 2 and len(sent()) == 1, E + '2 %d returns do not restart it: over at its own time, and nothing afterwards' % n, (b, round(took, 1), sent()))
    await quiet(); i = await fresh(); await pg.evaluate("SETTLE_END.ms = 1500; 0"); slow(); await pg.evaluate(BACK); await until(pg, UNKNOWN); await begin(pg, out(i)); await asyncio.sleep(2.2); go_on(); b = await end(pg)
    check('waited too long' in b and not sent(), E + '2 it counts from the click, also when the setting was not known at the click', (b, sent()))

    print('3. taken back while it waits', flush=True)
    await quiet(); i = await waiting(); two = await tab(); r = await two.evaluate("setGameChanges('%s', false, 'user')" % ME); await pg.evaluate(BACK); ask('lag 0'); b = await end(pg); await asyncio.sleep(0.5)
    check(b.startswith('not sent') and len(sent()) == 1 and ('are off' in b or 'turned off' in b), E + '3 switched off in another tab, then back to this one: nothing sent, and it says off', (b, sent()))
    await two.evaluate("setGameChanges('%s', true, 'user')" % ME); await pg.evaluate(BACK); await until(pg, KNOWN)
    i = await waiting(); await two.evaluate("setGameChanges('%s', false, 'user'); 0" % ME); await until(pg, "gameChangesOn() === false", 3); ask('lag 0'); b = await end(pg)
    check(b.startswith('not sent') and len(sent()) == 1 and 'are off' in b, E + '3 switched off in another tab: this one knows it at once, without reading, and asks for nothing', (b, answers))
    await two.evaluate("setGameChanges('%s', true, 'user')" % ME); await pg.evaluate(BACK); await until(pg, KNOWN); await until(pg, "gameChangesOn('%s') === true" % ME)
    i = await waiting(); ask("sql UPDATE game_changes SET allow = 0 WHERE owner = '%s'" % ME); ask('lag 0'); b = await end(pg); got = await answered(2)   # on another device
    check(b.startswith('not sent') and len(sent()) == 1 and got[-1] == (403, 'changes_off'), E + '3 switched off on another device and this page has not read it: the app server refuses, nothing reaches Bungie', (b, got))
    await two.evaluate("setGameChanges('%s', true, 'user')" % ME); await pg.evaluate(BACK); await until(pg, KNOWN)
    i = await waiting(); await pg.evaluate("setGameChanges('%s', false, 'user')" % ME); b = await end(pg); ask('lag 0'); await asyncio.sleep(1)
    check('are off' in b and len(sent()) == 1, E + '3 switched off in this tab: it stops', (b, sent()))
    await pg.evaluate("setGameChanges('%s', true, 'user')" % ME); await until(pg, KNOWN)

    print('4. two tabs, clicks and Cancel while it is not known', flush=True)
    await two.evaluate(BACK); await until(two, KNOWN); i = await waiting(); slow(); await pg.evaluate(BACK); await until(pg, CARDS + "[0].wait === 2"); again = await pg.evaluate(back(i)); other = await two.evaluate(back(i)); ask('lag 0'); go_on(); b = await end(pg)
    check(b == 'sent' and again.startswith('not sent') and other.startswith('not sent') and len(sent()) == 2, E + '4 a second click and another tab while it pauses: refused, one request in all', (b, again, other, sent()))
    await quiet(); i = await fresh(0); slow(); await pg.evaluate(BACK); await until(pg, UNKNOWN); await begin(pg, out(i)); await asyncio.sleep(0.3); again = [await pg.evaluate(out(i)) for _ in range(3)]; go_on(); b = await end(pg); got = await answered(1); await asyncio.sleep(0.3)
    check(b == 'sent' and all('still waiting' in x for x in again) and len(sent()) == 1, E + '4 the same move clicked four times before the setting is known: sent once', (b, again, sent()))
    await quiet(); i = await waiting(); slow(); await pg.evaluate(BACK); await until(two, CARDS + "[0].wait === 2"); await two.evaluate("renderTxnFloat(); document.querySelector('#txnFloat [data-txncancel]').click()"); b = await end(pg); ask('lag 0'); go_on(); await until(pg, KNOWN); await asyncio.sleep(0.8)
    check('Cancelled' in b and len(sent()) == 1, E + '4 Cancel in the other tab while it pauses: stopped for good', (b, sent()))
    # the same move in both tabs before either knows the setting
    for n in range(4):
        await quiet(); i = await fresh(0); slow(); await asyncio.gather(pg.evaluate(BACK), two.evaluate(BACK)); await until(pg, UNKNOWN); await until(two, UNKNOWN); await begin(pg, out(i)); await begin(two, out(i)); await asyncio.sleep(0.3); go_on(); r = [await end(pg), await end(two)]; await asyncio.sleep(0.2)
        got = sorted(x[0] for x in answers); ok_ = ask('where')[i] == C1 and got.count(200) == 1 and not any(x.startswith('UNKNOWN') for x in r)
        if not ok_: break
    check(ok_, E + '4 the same move clicked in both tabs before the setting is known, 4 times: carried out once, nothing unclear', (r, answers, sent()))
    # lock and unlock of one copy at the same moment from two tabs, over and over: never one change twice, never an unknown outcome
    await quiet(); i = await fresh(0); lock = lambda on: "setLock(%s, %s)" % (item(i, None), on) + OK; seen = []
    for n in range(20):
        seen += await asyncio.gather(pg.evaluate(lock('true')), two.evaluate(lock('false')))
    got = await answered(seen.count('sent')); await asyncio.sleep(0.3)
    check(set(x[:9] for x in seen) <= {'sent', 'not sent:'} and seen.count('sent') >= 20 and len(sent()) == seen.count('sent') and not await pg.evaluate(HOLDS), E + '4 lock and unlock at the same moment, 20 rounds (%d sent, %d refused as still being sent): every accepted click sent once, nothing unclear' % (seen.count('sent'), len(seen) - seen.count('sent')), ([x for x in seen if x != 'sent'][:3], len(sent())))
    i = await fresh(0); slow(); await pg.evaluate(BACK); await until(pg, UNKNOWN); await begin(pg, lock('true')); await begin(two, lock('false')); u = await end(two); go_on(); b = await end(pg)
    check((b, u) == ('sent', 'sent') and len(sent()) == 2, E + '4 a lock that waits for the setting and an unlock from the other tab meanwhile: one each', (b, u, sent()))

    print('5. the read fails', flush=True)
    await quiet(); i = await waiting(); CK.update(how=2, n=0); await pg.evaluate(BACK); ask('lag 0'); b = await end(pg)
    check(b == 'sent' and len(sent()) == 2 and CK['n'] == 3, E + '5 two failed reads, then an answer: the move goes on, sent once', (b, CK['n'], sent()))
    if engine == 'chromium':
        await quiet(); i = await fresh(0); CK.update(how='fail', n=0); await pg.evaluate(BACK); await until(pg, UNKNOWN); t = time.time(); b = await pg.evaluate(out(i)); took = time.time() - t; n = CK['n']
        check('could not be checked just now' in b and 'off' not in b and not sent() and 19 < took < 90 and n <= 5, E + '5 every read fails: after 20 seconds Not sent with the true reason, %d reads' % n, (b, round(took, 1), n))
        CK.update(how='ok', n=0); await asyncio.sleep(16); b = await pg.evaluate(out(i))
        check(b == 'sent' and len(sent()) == 1 and CK['n'] == 1, E + '5 the next click asks again: known, and sent once', (b, CK['n']))
        CK.update(how='none', n=0); await pg.evaluate(BACK); await until(pg, "!D2RC_CLOUD.session.signedIn"); await asyncio.sleep(2.5); n = CK['n']; b = await pg.evaluate(out(next(ids))); await quiet()
        check(n == 1 and b != 'sent' and 'checked' not in b, E + '5 the server says signed out: asked once, the page is signed out', (n, b))
        await two.close(); await pg.close(); pg = await tab(); two = await tab()
        CK.update(how='fail', n=0); await pg.evaluate(BACK); await until(pg, UNKNOWN)
        for _ in range(400):
            if CK['n'] >= 4: break
            await asyncio.sleep(0.1)
        await asyncio.sleep(0.5); await pg.evaluate("window.__now = window.__now || Date.now; Date.now = () => window.__now.call(Date) + 16000; 0"); CK['how'] = 'ok'; await pg.evaluate("dispatchEvent(new Event('online')); 0"); await until(pg, KNOWN, 5)
        check(True, E + '5 the connection comes back: read again without a click'); await pg.evaluate("Date.now = window.__now; 0")

        print('6. in the middle of something', flush=True)
        await quiet(); i = await fresh(0); ask('next write code:36/2'); await begin(pg, out(i)); await answered(1); slow(); await pg.evaluate(BACK); await until(pg, UNKNOWN); await asyncio.sleep(2.6); n = len(answers); go_on(); b = await end(pg)
        check(b == 'sent' and n == 1 and len(sent()) == 1, E + '6 Bungie was too busy and the setting is not known when it would be sent again: waits, then once', (b, n, sent()))
        i = await fresh(0); ask('next write code:1642'); await pg.evaluate("window.__rules = itemRules; itemRules = async h => { const r = await window.__rules(h); if (+h === %d && !window.__hit){ window.__hit = 1; document.dispatchEvent(new Event('visibilitychange')); while (!changesUnknown()) await new Promise(r => setTimeout(r, 10)); } return r; }; window.__hit = 0; 0" % OTHER[1])
        slow(); await begin(pg, out(i, C2)); await until(pg, "window.__hit && changesUnknown()"); await asyncio.sleep(0.8); n = [w['id'] for w in ask('writes')[fresh.w:]]; go_on(); b = await end(pg); went = [w['id'] for w in ask('writes')[fresh.w:]]
        await pg.evaluate("itemRules = window.__rules; scan({ force: true, manual: true }).then(() => 0)")
        check(b == 'sent' and n == [] and went == [OTHER[0], i], E + '6 not known while room is made: nothing is moved aside until it is, then both, once', (b, n, went))
        w = await ctx.new_page(); await w.goto(app + '/index.html#weapons'); await until(w, "typeof state === 'object' && !state.scanning && (state.chars || []).length === 2 && state.items.length >= 3 && " + KNOWN)
        # every message of this page is noted: a refresh in the background (changed gear in the other tab) can replace the last one at any moment
        await w.evaluate("(() => { const s = document.getElementById('status'); window.__said = []; new MutationObserver(() => window.__said.push(s.textContent)).observe(s, { childList: true, characterData: true, subtree: true }); })()")
        await w.evaluate("window.__said = []; 0"); i = await fresh(0); j = next(ids); await pg.evaluate(out(i)); await pg.evaluate(out(j)); ask('lag 0'); await w.evaluate("([a, b, c]) => { state.picked = new Set([a, b]); [a, b].forEach(x => { const k = byId(x); k.charId = c; k.equipped = false; }); }", [i, j, C1])
        slow(); await w.evaluate(BACK); await until(w, UNKNOWN); await w.evaluate("[1, 2, 3].forEach(() => document.getElementById('bulkVault').onclick()); 0"); await asyncio.sleep(1); n = len(sent()); st = await w.evaluate("window.__said.join(' | ')"); go_on(); await until(w, "/2 done/.test(document.getElementById('status').textContent)")
        check(n == 2 and 'off' not in st and len(sent()) == 4, E + '6 a run over several items, clicked three times before the setting is known: waits, then runs once, no word of off', (n, st, sent()))
        # the phone sleeps for an hour in exactly that wait: neither the start of a run nor a run on its way goes on
        await w.evaluate("window.__said = []; 0"); await fresh(0); slow(); await w.evaluate(BACK); await until(w, UNKNOWN); await w.evaluate("([a, b, c]) => { state.picked = new Set([a, b]); [a, b].forEach(x => { byId(x).charId = c; }); document.getElementById('bulkVault').onclick(); }", [i, j, C1]); await asyncio.sleep(0.4)
        await w.evaluate(LEAP % 3600000); go_on(); await until(w, KNOWN); await asyncio.sleep(1); st = await w.evaluate("window.__said.join(' | ')")
        check(not sent() and ('waited too long' in st or 'checked just now' in st) and 'Nothing was sent' in st, E + '6 asleep for an hour before a run could start: nothing starts', (st, sent()))
        await w.evaluate(HOME + "; window.__said = []; 0"); i, j = await fresh(0), next(ids); await w.evaluate(out(i)); await w.evaluate(out(j)); ask('lag 0')
        await w.evaluate("([a, b, c]) => { state.picked = new Set([a, b]); [a, b].forEach(x => { byId(x).charId = c; }); window.__p = bulkRun('To vault', async k => { await pullTo(k, null); document.dispatchEvent(new Event('visibilitychange')); while (!changesUnknown()) await new Promise(r => setTimeout(r, 5)); }); }", [i, j, C1])
        slow(); await until(w, UNKNOWN); await asyncio.sleep(0.4); await w.evaluate(LEAP % 3600000); go_on(); await w.evaluate("window.__p.then(() => 0)"); st = await w.evaluate("window.__said.join(' | ')")
        check(len(sent()) == 3 and ('in time' in st or 'too much time' in st), E + '6 asleep for an hour inside a run: it ends there', (st, sent()))
        await w.evaluate(HOME + "; noteAwake(); window.__said = []; 0"); i, j = await fresh(0), next(ids); await w.evaluate(out(i)); await w.evaluate(out(j)); ask('lag 0'); await asyncio.sleep(0.05)
        await w.evaluate("([a, b, c]) => { state.picked = new Set([a, b]); [a, b].forEach(x => { byId(x).charId = c; }); window.__p = bulkRun('To vault', async k => { await pullTo(k, null); if (!window.__once){ window.__once = 1; %s; } }); }" % (LEAP % 3600000), [i, j, C1]); await w.evaluate("window.__p.then(() => 0)"); st = await w.evaluate("window.__said.join(' | ')")
        check(len(sent()) == 3 and 'too much time' in st, E + '6 the same between two items, with the setting known all the time', (st, sent()))
        await w.evaluate(HOME + "; noteAwake(); window.__said = []; 0"); i = await fresh(0); await w.evaluate(out(i)); ask('lag 0'); await asyncio.sleep(0.05)
        await w.evaluate("([a, c]) => { state.picked = new Set([a]); byId(a).charId = c; %s; window.__p = bulkRun('To vault', async k => { await pullTo(k, null); }); }" % (LEAP % 200000), [i, C1]); await w.evaluate("window.__p.then(() => 0)"); st = await w.evaluate("window.__said.join(' | ')")
        check(len(sent()) == 2 and '1 done' in st, E + '6 a confirmation left open for minutes before the run does not end it', (st, sent()))
        await w.evaluate(HOME + "; noteAwake(); window.__said = []; 0"); await fresh(0); slow(); await w.evaluate(BACK); await until(w, UNKNOWN); await w.evaluate("pmToVault('%s', '%s', %d); 0" % (C2, LOST[0], LOST[1])); await asyncio.sleep(0.4); await w.evaluate(LEAP % 3600000); go_on(); await until(w, KNOWN); await asyncio.sleep(1)
        check(not sent() and len(answers) == 0, E + '6 the same for a pull from the Postmaster', (sent(), answers)); await w.close()
        s = await ctx.new_page(); slow(); await s.goto(app + '/index.html#settings-cloud'); await until(s, "document.getElementById('clWrites') && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn"); t1 = await s.inner_text('#clWrites'); go_on(); await until(s, "document.getElementById('clGameChanges')"); await s.close()
        check('Checking whether' in t1 and 'Not available' not in t1, E + '6 Settings says it is being checked, not that it is not available', t1)
    await br.close()

async def main():
    async with async_playwright() as pw:
        for engine in (os.environ.get('D2_WRITE_STATE') or 'chromium',):   # WebKit: e2e_write_state_webkit.py
            srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site', '--writes-enabled'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
            def ask(cmd): srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
            try:
                line = srv.stdout.readline()
                if not line.startswith('{'): check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
                info = json.loads(line)
                ask('items ' + json.dumps(dict({i: {'itemHash': h} for i, h in ID.items()}, **{OTHER[0]: {'itemHash': OTHER[1], 'characterId': C2}, LOST[0]: {'itemHash': LOST[1], 'characterId': C2}}))); ask('profile ' + json.dumps(profile())); ask('definitions ' + json.dumps(DEFS))
                ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}))
                await work(pw, engine, info['origin'], ask)
            finally:
                try: srv.stdin.close(); srv.wait(timeout=20)
                except Exception: srv.kill()
asyncio.run(main())
print('errors', errs)
