"""Two tabs of one browser, on the built cloud site with the real worker, a local D1 and a fake Bungie, in Chromium and
WebKit. Every part carries a control, so a pass means the thing it watches could have failed:
  A. one item, both tabs, the outcome of the first change unknown at once: it is never sent a second time, also when the
     sending tab is closed, and also by a tab that has not been told of the other one's mark in localStorage (WebKit on a
     busy machine): the mark in the database stops it. Control: without that one too it does send again.
  B. the account changes while a change waits to be sent again (another player signs in, or another Destiny account is
     picked in the same session): nothing more is sent for the first account, nothing at all for the second, and the page
     says that nothing was sent. Control: without the switch the second attempt is sent.
  C. Verified: tab two equips one weapon and then the other, tab one equips the first again. An answer that could be from
     in between proves nothing, also when tab one has not been told of tab two's changes in localStorage: the list in the
     database has them. A change that an answer did prove does not stand in the way of a later Verified. Control: a tab
     that sees neither does say Verified.
Playwright's WebKit is not Safari on a phone. Needs: npm ci in worker/app."""
import asyncio, json, os, re, subprocess, time
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:600]), flush=True)
    if not c: errs.append(m)
C1, KIN, VAULT, ME = '100501', 1498876634, 138197802, '100:100001'
AW, BD = ('1009003', 333, 'Autumn Wind'), ('1009004', 444, 'Better Devils')
LITE = {str(h): {"displayProperties": {"name": n, "icon": "/i.png"}, "itemType": 3, "itemTypeDisplayName": "Pulse Rifle",
        "inventory": {"tierType": 5, "bucketTypeHash": KIN}, "classType": 3} for _, h, n in (AW, BD)}
DEFS = {'/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/%d/' % h: dict(LITE[str(h)], hash=h) for _, h, _n in (AW, BD)}
def profile(mint, worn=BD):
    at = lambda i: {"itemHash": i[1], "itemInstanceId": i[0], "bucketHash": KIN, "state": 0, "lockable": True}
    other = AW if worn is BD else BD
    return {"responseMintedTimestamp": '2026-12-21T%02d:%02d:%02dZ' % (mint // 3600, mint // 60 % 60, mint % 60),
            "characters": {"data": {C1: {"characterId": C1, "classType": 1, "light": 2000, "dateLastPlayed": "2026-11-30T00:00:00Z", "raceHash": 1, "emblemPath": "/e.png"}}},
            "profileInventory": {"data": {"items": []}}, "characterInventories": {"data": {C1: {"items": [at(other)]}}},
            "characterEquipment": {"data": {C1: {"items": [at(worn)]}}}, "itemComponents": {"instances": {"data": {}}}}
SETUP = """() => { window.sent = []; const f = window.fetch;
  // part A: a change leaves the page and its outcome is unknown at once (delay: after that many ms). Nothing reaches the server
  window.fetch = (u, i) => { const p = String(u && u.url || u); if (!p.includes('/api/actions/')) return f(u, i); if (window.lost === undefined) { sent.push(['server', performance.timeOrigin + performance.now()]); return f(u, i).then(r => { window.back = (window.back || 0) + 1; return r; }); }
    sent.push([JSON.parse(i.body).itemId, performance.timeOrigin + performance.now()]); return new Promise((_, no) => setTimeout(() => no(new TypeError('lost')), window.lost)); };
  const get = writeHold.get; writeHold.get = k => window.blind ? null : get.call(writeHold, k);
  const take = markTake; markTake = async (k, r, ...more) => { const had = await take(k, r, ...more); return window.blind === 2 ? null : had; };
  clearTimeout(followT); followPlan = () => {};
  window.one = id => bungieAction('/Destiny2/Actions/Items/SetLockState/', { membershipType: 3, state: true, itemId: id, characterId: '100501' })
    .then(() => 'ok', e => e.held ? 'held' : e.ambiguous ? 'unknown' : 'other ' + e.message); }"""
BOTH = """async ([ids, start, step, jitter, tries]) => { const T = () => performance.timeOrigin + performance.now(), odd = [];
  for (let k = 0; k < ids.length; k++){ const at = start + k * step + Math.random() * jitter; while (T() < at) await new Promise(r => setTimeout(r, 0));
    const end = T() + tries; while (T() < end){ const x = await one(ids[k]); if (x !== 'held' && x !== 'unknown') odd.push(x); await new Promise(r => setTimeout(r, 0)); } } return odd; }"""
# tab one's card. Both tabs save one list, and now and then the other tab saves an older copy over it: then there is no card
CARD = "JSON.parse(localStorage.getItem('stream') || '[]').filter(e => e.kind === 'txn' && e.itemId === '1009003').sort((x, y) => y.t - x.t)[0] || {}"

# the site's own policy (no unsafe-eval) also stops wait_for_function: ask again and again instead
async def until(p, expr, timeout=30):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if await p.evaluate('!!(' + expr + ')'): return
        except Exception: pass   # the page is loading again
        await asyncio.sleep(0.005)
    raise Exception('timed out waiting for ' + expr)

async def work(pw, engine, app, ask):
    E = engine + ': '
    args = {'args': ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']} if engine == 'chromium' else {}
    br = await getattr(pw, engine).launch(**args); print(engine, br.version, flush=True)
    ctx = await br.new_context(ignore_https_errors=True, service_workers='block', viewport={'width': 1280, 'height': 900})
    hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
    async def outside(rt):
        u = rt.request.url
        if u.startswith(app): return await rt.continue_()
        if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps(LITE), headers=hdr)
        if u.startswith('https://www.bungie.net/'): return await rt.fulfill(body='{}' if '/common/' in u else json.dumps({"ErrorCode": 1, "Response": {}}), headers=hdr)
        await rt.fulfill(status=404, body='', headers=hdr)
    await ctx.route('**/*', outside)
    async def sign_in(bnet):
        """The app's own sign-in, in this browser's cookies: what any other tab of it would do."""
        r = await ctx.request.post(app + '/auth/login', headers={'Origin': app}, form={'trusted': '1'}, max_redirects=0)
        state = re.search(r'[?&]state=([^&]+)', r.headers['location']).group(1)
        r = await ctx.request.get(app + '/auth/callback?code=web-%s-%d&state=%s' % (bnet, time.time_ns(), state), max_redirects=0)
        return r.headers.get('location', '')
    async def tab():
        p = await ctx.new_page(); await p.goto(app + '/vault.html')
        for _ in range(5):   # a page that learns of the sign-in late loads itself again, once (cloudmode.js apply): prepare the one that stays
            await until(p, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && localStorage.getItem('acctOwner') === '%s' && state.acct && !state.scanning && document.querySelector('.vit')" % ME)
            try:
                await p.evaluate("setGameChanges('%s', true, 'user')" % ME); await until(p, "gameChangesOn('%s') === true" % ME); await p.evaluate(SETUP); await asyncio.sleep(0.4)
                if await p.evaluate("typeof sent === 'object' && typeof one === 'function'"): return p
            except Exception as e:
                if 'context was destroyed' not in str(e) and 'navigat' not in str(e): raise
        raise Exception('the page keeps loading again')
    clean = "() => { ['stream', 'invLedger', 'invMint'].forEach(k => localStorage.removeItem(k)); writeHold.clear(); sent.length = 0; window.back = 0; window.lost = undefined; window.blind = 0; return evWipe(); }"
    ask('profile ' + json.dumps(profile(10)))
    for o in ('200:200001', '100:100002'): ask("sql INSERT INTO game_changes (owner, bnet_id, allow, updated_at) VALUES ('%s', '%s', 1, 1)" % (o, o.split(':')[0]))   # part B: the other accounts have changes switched on too
    landed = await sign_in('100'); check('reason' not in landed, E + 'signed in through the worker', landed)
    a, b = await tab(), await tab()
    check(await a.evaluate("typeof navigator.locks.request") == 'function', E + 'this browser has Web Locks')

    print('A. one item, two tabs, outcome unknown', flush=True)
    async def race(tag, items, blind, tries=45):
        for p in (a, b): await p.evaluate(clean)
        await a.evaluate('window.lost = 0'); await b.evaluate('x => { window.lost = 0; window.blind = x; }', blind)
        ids = ['%s%03d' % (tag, i) for i in range(items)]; start = time.time() * 1000 + 200
        odd = await asyncio.gather(*(p.evaluate(BOTH, [ids, start, tries + 25, 12, tries]) for p in (a, b)))
        got = [x[0] for p in (a, b) for x in await p.evaluate('sent')]
        return [got.count(i) for i in ids], odd[0] + odd[1]
    n, odd = await race('71', 100, 0)
    check(n == [1] * 100 and not odd, E + 'A 100 items, tried over and over in both tabs: each sent exactly once', ([(i, x) for i, x in enumerate(n) if x != 1], odd[:3]))
    n, odd = await race('74', 40, 1)
    check(n == [1] * 40, E + "A 40 items, tab two is not told of tab one's mark in localStorage: the one in the database stops it, each sent once", [(i, x) for i, x in enumerate(n) if x != 1])
    n, odd = await race('72', 20, 2, 300)
    check(max(n) > 1, E + 'A control: a tab that sees neither mark sends again (%d of 20 items)' % sum(x > 1 for x in n), n)
    again = 0; await b.evaluate(clean); await b.evaluate('window.lost = 0')
    for r in range(8):   # closed while its request is open, or right after it failed
        c = await tab(); i = '73%03d' % r
        await c.evaluate('d => { window.lost = d; }', 400 if r % 2 else 5); await c.evaluate('id => { one(id); }', i); await until(c, 'sent.length === 1'); await c.close()
        again += await b.evaluate("async id => { const e = Date.now() + 250; while (Date.now() < e){ await one(id); await new Promise(r => setTimeout(r, 0)); } return sent.splice(0).length; }", i)
    check(again == 0, E + 'A the sending tab is closed (8 items): the other tab never sends that change again', again)

    # tab one's database answers too late: it sends nothing, and does not take away the mark tab two has set meanwhile
    for p in (a, b): await p.evaluate(clean); await p.evaluate('window.lost = 0')
    k = "'%s|i:7401'" % ME
    await a.evaluate("window.__tx = markTx; window.__gate = new Promise(r => { window.__open = r; }); markTx = async (m, f) => { await window.__gate; return window.__tx(m, f); }; window.D2RC_TIMEOUT_SCALE = .02; 0")
    late = await a.evaluate("bungieAction('/Destiny2/Actions/Items/SetLockState/', { membershipType: 3, state: true, itemId: '7401', characterId: '100501' }).then(() => 'sent', e => [!!e.readonly, !!e.ambiguous, sent.length])")
    second = await b.evaluate("one('7401')"); await a.evaluate("window.__open(); window.D2RC_TIMEOUT_SCALE = 0; 0"); await asyncio.sleep(0.6); await a.evaluate("markTx = window.__tx; 0")
    check(late == [True, False, 0] and second == 'unknown' and await b.evaluate("markGet(%s).then(m => !!m)" % k), E + "A a database that answers too late: nothing sent, Not sent, and the other tab's mark stays", (late, second))
    # Review is open in both tabs. Tab one allows it and sends again, outcome unknown: tab two's old dialog must not lift that new block
    await b.evaluate("(k => { const r = writeHold.get(k); r.read = 1; writeHold.set(k, r); })(%s)" % k); await asyncio.sleep(0.3)
    for p in (a, b): await p.evaluate("window.__rv = reviewHold(); 0"); await until(p, "document.querySelector('.uic #uicOk')")
    await b.evaluate("window.__old = writeHold.get(%s); 0" % k); await a.evaluate("document.getElementById('uicOk').click(); window.__rv.then(() => 0)")
    lifted = await a.evaluate("markGet(%s)" % k); again_ = await a.evaluate("one('7401')")
    await b.evaluate("(() => { const g = writeHold.get; let n = 0; writeHold.get = k => n++ ? g.call(writeHold, k) : window.__old; })()")   # it has not been told of the new record yet
    await b.evaluate("document.getElementById('uicOk').click(); window.__rv.then(() => 0)")
    third = await b.evaluate("one('7401')")
    check(lifted is None and again_ == 'unknown' and third == 'held' and len(await a.evaluate('sent')) == 1, E + "A Review allowed in one tab and sent again: an old Review in the other tab does not lift the new block", (lifted, again_, third))
    await b.close(); b = await tab()

    print('B. the account changes while a change waits', flush=True)
    lock = "window.__r = bungieAction('/Destiny2/Actions/Items/SetLockState/', { membershipType: 3, state: true, itemId: '%s', characterId: '%s' }).then(() => ['sent', false], e => [e.message, !!e.ambiguous]); 0" % (AW[0], C1)
    async def waiting(switch, after, room=0):
        """A change Bungie turns away as too busy: the page sends it again after 350 ms, or after `room` seconds when Bungie asks for them. switch() runs `after` ms into that wait."""
        await b.goto('about:blank'); await a.evaluate(clean); base = len(ask('writers'))
        ask('next write code:36/%d' % room); await a.evaluate(lock)
        await until(a, 'window.back === 1')   # the first answer is here: the wait begins. (The fake lists only attempts it carried out)
        await asyncio.sleep(after / 1000); at = 0
        if switch: await switch(); at = time.time() * 1000
        r = await a.evaluate('__r'); await asyncio.sleep(0.2)
        w = ask('writers')[base:]; left = [x[1] for x in await a.evaluate('sent')]
        return r, w, at, left
    r, w, _, left = await waiting(None, 0)
    check(r == ['sent', False] and [x['bnet'] for x in w] == ['100'] and len(left) == 2, E + 'B control: with no switch the second attempt is sent', (r, w))
    async def player(): await sign_in('200')
    async def destiny():   # the same sign-in, its other Destiny account
        s = await (await ctx.request.get(app + '/api/session')).json()
        q = await ctx.request.post(app + '/api/account/select', headers={'Origin': app, 'X-D2RC-CSRF': s['csrf'], 'X-D2RC-Owner': s['owner'] or ''}, data={'membershipId': '100002'})
        check(q.status == 200, E + 'B the other Destiny account is picked', await q.text())
    for name, switch in (('another player signs in', player), ('another Destiny account of the same player', destiny)):
        for after in (0, 100, 340):
            r, w, at, left = await waiting(switch, after, 0 if after == 340 else 4)   # 340 of 350 ms: a race on purpose, both outcomes are judged
            before = sum(x <= at for x in left[1:])   # second attempts that had left the page when the switch was done
            check({x['bnet'] for x in w} <= {'100'} and len(w) <= before, E + 'B %s %d ms into the wait: nothing asked for after it reaches Bungie, and nothing for the other account' % (name, after), (r, w, at, left))
            check(r == ['sent', False] if w else r[1] is False and 'was not sent again' in r[0], E + 'B %s, %d ms: and the page says it was not sent again' % (name, after), r)
            if after < 340: check(not w and not before, E + 'B %s, %d ms: the switch came in time, no second attempt was carried out (%d left the page after it and were refused)' % (name, after, len(left) - 1 - before), (w, at, left))
            await a.close(); await sign_in('100'); a = await tab()

    print('C. Verified with two tabs', flush=True)
    await b.close(); b = await tab()
    eq = lambda i: "equipItem({ id: '%s', hash: %d, name: '%s', charId: '%s', loc: 'Hunter' }, '%s').then(() => 'sent', e => e.message)" % (i[0], i[1], i[2], C1, C1)
    full = "bungie('/Destiny2/3/Profile/100001/?components=102,201,205', null, false, {}).then(() => 1)"
    mint = 1000
    async def turn(wait, blind=False):
        nonlocal mint
        mint += 100; ask('profile ' + json.dumps(profile(mint)))   # Better Devils is worn
        await a.evaluate(clean); await b.evaluate(clean)
        for p in (a, b): await p.evaluate("InvModel.clear(); 0")
        await asyncio.sleep(0.15); await a.evaluate(full)
        # blind: tab one sees its own list only, as it was before the other tab did anything. 'storage': so does its localStorage,
        # as when the other tab's writes arrive late; the list in the database is still read. True (the control): neither
        if blind: await a.evaluate("() => { const o = Storage.prototype.getItem, had = o.call(localStorage, 'invMint'); window.__o = o; Storage.prototype.getItem = function (k){ return k === 'invMint' ? had : o.call(this, k); }; }")
        if blind is True: await a.evaluate("() => { const s = InvModel.starting; window.__s = s; InvModel.starting = (op, body, shared, uid) => s(op, body, null, uid); }")
        said = [await b.evaluate(eq(AW)), await b.evaluate(eq(BD))]
        await asyncio.sleep(wait / 1000); since = await a.evaluate('Date.now()'); said.append(await a.evaluate(eq(AW)))
        # newer than anything seen, but it can be from between the other tab's two changes
        ask('profile ' + json.dumps(profile(mint + 50, worn=AW))); await a.evaluate(full); await asyncio.sleep(1 if blind else 0.05)   # blind: the card is given time to settle
        card = await a.evaluate(CARD)
        if blind: await a.evaluate("Storage.prototype.getItem = window.__o; 0")
        if blind is True: await a.evaluate("InvModel.starting = window.__s; 0")
        return said, card, card.get('t', 0) >= since
    for wait in (1000, 100, 20, 0):
        wrong = rounds = gone = 0; bad = []
        while rounds < 5 and gone < 5:
            said, card, mine = await turn(wait)
            if said != ['sent'] * 3: bad.append(said)
            if not mine: gone += 1; continue
            rounds += 1; wrong += card.get('status') == 'verified'
        check(not bad and rounds == 5, E + 'C all equips of five rounds were sent, tab one %d ms after tab two (card saved over by the other tab: %d)' % (wait, gone), (rounds, bad[:2]))
        if wait >= 100: check(wrong == 0, E + 'C %d ms after the other tab: never Verified from an answer that may be from in between (5 rounds)' % wait, wrong)
        else: print('       %sC %d ms after the other tab (measured, not judged): Verified too early in %d of 5' % (E, wait, wrong), flush=True)
    wrong = rounds = gone = 0; bad = []
    while rounds < 5 and gone < 5:
        said, card, mine = await turn(0, blind='storage')
        if said != ['sent'] * 3: bad.append(said)
        if not mine: gone += 1; continue
        rounds += 1; wrong += card.get('status') == 'verified'
    check(not bad and rounds == 5 and wrong == 0, E + "C tab one is not told of tab two's changes in localStorage: the list in the database stops Verified (5 rounds)", (rounds, wrong, bad[:2]))
    # what an answer proved leaves the shared list: tab two equips, tab one reads it, and tab one's own equips are Verified
    for _ in range(4):
        mint += 100; ask('profile ' + json.dumps(profile(mint)))
        await a.evaluate(clean); await b.evaluate(clean)
        for p in (a, b): await p.evaluate("InvModel.clear(); 0")
        await asyncio.sleep(0.15); await a.evaluate(full); await b.evaluate(full)
        said = [await b.evaluate(eq(AW))]; await asyncio.sleep(1)
        ask('profile ' + json.dumps(profile(mint + 10, worn=AW))); await a.evaluate(full); await asyncio.sleep(0.05)
        said.append(await a.evaluate(eq(BD))); ask('profile ' + json.dumps(profile(mint + 20))); await a.evaluate(full); await asyncio.sleep(0.05)
        said.append(await a.evaluate(eq(AW))); ask('profile ' + json.dumps(profile(mint + 30, worn=AW))); await a.evaluate(full); await asyncio.sleep(0.05)
        card = await a.evaluate(CARD)
        if card: break   # the other tab saved the card list over it: again
    check(said == ['sent'] * 3 and card.get('status') == 'verified', E + 'C control: after an answer proved the other tab\'s equip, the same equip here is Verified', (said, card))
    for _ in range(4):
        said, card, mine = await turn(100, blind=True)
        if mine: break
    check(card.get('status') == 'verified', E + "C control: a tab that cannot see the other one's changes does say Verified", (said, card))
    await br.close()

async def main():
    async with async_playwright() as pw:
        for engine in (os.environ.get('D2_TWO_TABS') or 'chromium',):   # WebKit: e2e_two_tabs_webkit.py
            srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site', '--writes-enabled'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
            def ask(cmd): srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
            try:
                line = srv.stdout.readline()
                if not line.startswith('{'): check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
                info = json.loads(line)
                two = [{'membershipId': '100001', 'membershipType': 3}, {'membershipId': '100002', 'membershipType': 3}]
                items = {i: {'itemHash': h, 'characterId': C1} for i, h, _ in (AW, BD)}
                ask('user 100 ' + json.dumps({'memberships': two, 'primary': '100001', 'items': items})); ask('user 200 ' + json.dumps({'characters': {C1: {}}, 'items': items}))
                ask('definitions ' + json.dumps(DEFS)); ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}))
                await work(pw, engine, info['origin'], ask)
            finally:
                try: srv.stdin.close(); srv.wait(timeout=20)
                except Exception: srv.kill()
asyncio.run(main())
print('errors', errs)
