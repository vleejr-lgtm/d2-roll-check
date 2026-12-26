"""Write safety: no game change is ever sent again on its own (core.js bungieAction), for every caller: locks, moves,
equips, Postmaster pulls and stacks. Fixtures only, no live Bungie request; every request is routed and anything else is
refused. The fixture turns Allow In-Game Changes on inside the test browser, which the dispatch guard needs.
Covers: failed connection, unreadable and code-less answers, a hung request, unknown outcome codes and misleading
wording (one request each), the published throttle codes with their waits, an account change during a wait, the hold
that asks for a refresh before the same item is changed again, and the callers: Postmaster panel (Pull all, Vault),
Make room, stacked quantities, two step moves and bulk runs. Also: a second write while the first is in flight, delayed
Bungie data (a read that still shows the old state releases nothing), automatic refresh, reload and a second tab, stacks
that only the player can release, and the review dialog."""
import json, asyncio, os, sys, base64, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only

KIN, CONS, PM, VAULT = 1498876634, 1469714392, 215593132, 138197802
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
lite = {}
def d(h, n, it, tier, b): lite[str(h)] = {"displayProperties": {"name": n, "icon": "/g.png"}, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": 3}
d(500, "Mail Gun", 3, 5, KIN); d(501, "Locked Gun", 3, 6, KIN); d(502, "Good Gun", 3, 5, KIN); d(503, "Junk Gun", 3, 3, KIN)
d(600, "Enhancement Core", 0, 3, CONS); d(601, "Alloy", 0, 3, CONS)
W = {}
def reset():
    W.clear(); W.update({'actions': [], 'tok': [], 'at': [], 'fail': {}, 'mail': True, 'full': False, 'noprofile': False, 'k2': 'char', 'k2lock': 0, 'plug': 10})
reset()
def profile():
    inv = [{"itemHash": 501, "itemInstanceId": "K1", "bucketHash": KIN, "state": 1}, {"itemHash": 502, "itemInstanceId": "K2", "bucketHash": KIN}, {"itemHash": 503, "itemInstanceId": "K3", "bucketHash": KIN}]
    if not W['full']: inv = inv[:2]
    # what Bungie's data shows for K2 (Good Gun): still on the character, or in the vault; locked or not
    k2 = dict(inv[1], state=W['k2lock']); inv[1] = k2; vault = []
    if W['k2'] == 'vault': inv.pop(1); vault = [dict(k2, bucketHash=VAULT)]
    if W['mail']: inv += [{"itemHash": 600, "bucketHash": PM, "quantity": 5}, {"itemHash": 600, "bucketHash": PM, "quantity": 3}, {"itemHash": 500, "itemInstanceId": "PM1", "bucketHash": PM, "quantity": 1}]
    return {"profileInventory": {"data": {"items": vault}},
        "characters": {"data": {"c1": {"characterId": "c1", "classType": 1, "light": 2000, "dateLastPlayed": "2026-11-25T00:00:00Z"}, "c2": {"characterId": "c2", "classType": 2, "light": 1990, "dateLastPlayed": "2026-11-01T00:00:00Z"}}},
        "characterInventories": {"data": {"c1": {"items": inv}, "c2": {"items": []}}},
        "characterEquipment": {"data": {"c1": {"items": [{"itemHash": 502, "itemInstanceId": "EQ1", "bucketHash": KIN}]}, "c2": {"items": []}}},
        "itemComponents": {"instances": {"data": {}}, "sockets": {"data": {"K2": {"sockets": [{"plugHash": W['plug']}]}}}}, "profileCollectibles": {"data": {"collectibles": {}}}, "characterCollectibles": {"data": {}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
HDR = {"access-control-allow-origin": "*", "content-type": "application/json"}
errors = []
CHECKED = []
PROBES = []
MON = []     # D2RCMON ur|er lines from the monitor script: unhandledrejection and window error events, any page
HREC = []    # refusals a SEND call handled: {page, op, msg}, one record per refusal returned to its caller
ALLERR = []  # every page error of every page of this pass: PErr records
PAGES = []   # keeps page objects alive so their ids stay unique
MON_JS = ("addEventListener('unhandledrejection', e => console.log('D2RCMON ur ' + String(e.reason && e.reason.message || e.reason)));"
          "addEventListener('error', e => console.log('D2RCMON er ' + e.message));")
def pid(page):
    for i, q in enumerate(PAGES):
        if q is page: return i
    PAGES.append(page); return len(PAGES) - 1
class PErr:
    # one page error, with the page it came from, its message and its real stack frames (first frame kept)
    def __init__(self, page, e, after):
        self.page = pid(page)
        self.msg = str(getattr(e, 'message', None) or e)
        lines = [l.strip() for l in str(getattr(e, 'stack', '') or '').split('\n') if l.strip()]
        self.frames = [l for l in lines if l.startswith('at ') or '@' in l]   # a header line "Error: msg" is not a frame; every real frame is kept
        self.after = after
    def __str__(self):
        return '%s [page %d] [after: %s] [frames: %s]' % (self.msg, self.page, self.after[:90], ' | '.join(self.frames[:3])[:240])
async def mon(ctx):
    # every page of this context (also pages opened later) reports its page errors; the monitor script reports unhandled rejections
    # and window error events; SEND reports each refusal it handled, with the page and the operation
    def on_page(pg):
        pid(pg); pg.on('pageerror', lambda e: ALLERR.append(PErr(pg, e, CHECKED[-1] if CHECKED else '')))
    ctx.on('page', on_page)
    def on_console(m):
        tx = m.text
        if not tx.startswith('D2RCMON '): return
        if tx.startswith('D2RCMON handled '):
            op, _, msg = tx[len('D2RCMON handled '):].partition(' ||| ')
            HREC.append({'page': pid(m.page) if m.page else -1, 'op': op, 'msg': msg})
        else:
            MON.append(tx)
    ctx.on('console', on_console)
    await ctx.add_init_script(MON_JS)
def account(engine, errs, handled):
    # One to one accounting. WebKit and Chromium: any page error is unexplained. Playwright's Firefox also reports an error that the
    # caller HANDLED when it comes out of a Web Locks callback (see the PROBE lines), so a Firefox page error is accepted only when it
    # consumes one refusal that a SEND call returned to its caller on the SAME page with the SAME message (each refusal explains at
    # most one error), and either has no frames (a throw straight in the lock callback) or has a frame in the write guard.
    left = [dict(h, used=False) for h in handled]
    bad, pairs = [], []
    for er in errs:
        h = None
        if engine == 'firefox':
            h = next((x for x in left if not x['used'] and x['page'] == er.page and x['msg'] == er.msg), None)
        in_guard = (not er.frames) or any('guarded' in f or 'bungieAction' in f for f in er.frames)
        if h is not None and in_guard:
            h['used'] = True; pairs.append((er.page, h['op'], er.msg)); continue
        bad.append(er)
    return bad, pairs
def unexplained(engine, errs=None):
    return account(engine, ALLERR, HREC)[0]
def check(c, m):
    CHECKED.append(m)
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)
def perr_note(e):
    # a page error with the assertion it followed and the top of its stack, so a failure names its own origin
    st = ' | '.join(str(getattr(e, 'stack', '') or '').split('\n')[:3])
    return '%s [after: %s] [stack: %s]' % (e, (CHECKED[-1] if CHECKED else '')[:90], st[:240])
async def route(rt):
    u = rt.request.url
    if '127.0.0.1' in u: return await rt.continue_()
    if '/Actions/' in u:
        b = json.loads(rt.request.post_data or '{}'); name = u.rstrip('/').split('/')[-1]; W['actions'].append((name, b))
        W['at'].append(time.time()); W['tok'].append(rt.request.headers.get('authorization') or '')   # which account's token this attempt actually carried (05M M28 Batch C)
        f = W['fail'].get(len(W['actions']), W['fail'].get('all'))
        if f == 'abort': return await rt.abort()
        if f == 'html': return await rt.fulfill(status=502, body='<html>Bad gateway</html>', headers={"access-control-allow-origin": "*", "content-type": "text/html"})
        if f == 'empty': return await rt.fulfill(body='{}', headers=HDR)
        if f == 'null': return await rt.fulfill(body='null', headers=HDR)
        if f == 'hang': await asyncio.sleep(3); return await rt.abort()
        if f == 'slow': await asyncio.sleep(2); f = None
        body = {"ErrorCode": f[0], "ErrorStatus": "Fixture", "Message": f[1], "ThrottleSeconds": f[2] if len(f) > 2 else 0} if f else ok(0)
    elif '/Manifest/DestinyInventoryBucketDefinition/' in u:
        h = u.rstrip('/').split('/')[-1]; body = ok({str(KIN): {'itemCount': 4, 'category': 3}, str(CONS): {'itemCount': 50, 'category': 1}}.get(h, {}))
    elif '/Manifest/Destiny' in u: body = ok({})
    elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json", "DestinyCollectibleDefinition": "/c/coll.json"}}})
    elif '/c/lite.json' in u: body = lite
    elif '/c/coll.json' in u: body = {}
    elif 'GetMembershipsForCurrentUser' in u:
        # a second, genuinely distinct mocked identity (05M M28 Batch C): token T2 resolves to its own Bungie id
        # and Destiny membership (B2:77), never B1:42. Any other token (including the existing 'T') keeps the
        # original single-account answer unchanged, so every prior test in this file is unaffected.
        tok = (rt.request.headers.get('authorization') or '').replace('Bearer ', '')
        if tok == 'T2': body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "77"}], "primaryMembershipId": "77", "bungieNetUser": {"membershipId": "B2"}})
        else: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42", "bungieNetUser": {"membershipId": "B1"}})
    elif '/Item/' in u:
        iid = u.split('/Item/')[1].split('/')[0]
        body = ok({"characterId": "c1", "item": {"data": {"itemHash": 501, "itemInstanceId": iid, "bucketHash": KIN, "state": W['k2lock']}}, "instance": {"data": {"isEquipped": False}}, "sockets": {"data": {"sockets": [{"plugHash": W['plug']}]}}})
    elif '/Profile/' in u:
        body = {"ErrorCode": 5, "Message": "Bungie is down for maintenance"} if W['noprofile'] else ok(profile())
    elif u.endswith('.png') or u.endswith('.jpg'): return await rt.fulfill(body=PNG, headers={'content-type': 'image/png'})
    else: return await local_only(rt)
    await rt.fulfill(body=json.dumps(body), headers=HDR)

# one write through bungieAction; the answer as [state, code, ambiguous, message, details]
SEND = """([name, body, opts]) => bungieAction('/Destiny2/Actions/Items/' + name + '/', Object.assign({membershipType: 3}, body), opts || undefined)
  .then(() => ['ok'], e => { console.log('D2RCMON handled ' + name + ':' + (body && (body.itemId || body.itemReferenceHash) || '') + ' ||| ' + e.message); return ['error', e.code || 0, e.ambiguous === true, e.message, e.details || '', e.stale === true]; })"""
KINDS = [('SetLockState', {'state': True, 'itemId': 'K1', 'characterId': 'c1'}),
         ('TransferItem', {'itemReferenceHash': 502, 'stackSize': 1, 'transferToVault': True, 'itemId': 'K2', 'characterId': 'c1'}),
         ('EquipItem', {'itemId': 'K2', 'characterId': 'c1'}),
         ('PullFromPostmaster', {'itemReferenceHash': 600, 'stackSize': 5, 'itemId': '0', 'characterId': 'c1'})]
LOCK = KINDS[0]
READ = "bungie('/Destiny2/3/Profile/%s/?components=102,200,201,204,205,300').then(() => 1, () => 0)"

def accounting_selftest():
    # the rule itself, without a browser: an extra error with the message of an expected refusal must be rejected
    class F:   # a fake page error
        def __init__(s, msg, stack=''): s.message = msg; s.stack = stack
    class P: pass
    p1, p2 = P(), P()
    m = 'Not sent: a change to this item is still being sent. Wait for it to finish.'
    ref = [{'page': pid(p1), 'op': 'SetLockState:K2', 'msg': m}]
    one = [PErr(p1, F(m), '')]
    check(account('firefox', one, ref)[0] == [] and len(account('firefox', one, ref)[1]) == 1, 'accounting self test: one error is explained by one refusal')
    dup = one + [PErr(p1, F(m), '')]
    check(len(account('firefox', dup, ref)[0]) == 1, 'accounting self test: a second error with the same message as an expected refusal is rejected (one to one)')
    check(len(account('firefox', [PErr(p2, F(m), '')], ref)[0]) == 1, 'accounting self test: the same message on another page is rejected')
    check(len(account('firefox', [PErr(p1, F('something else'), '')], ref)[0]) == 1, 'accounting self test: a different message is rejected')
    check(len(account('webkit', one, ref)[0]) == 1 and len(account('chromium', one, ref)[0]) == 1, 'accounting self test: WebKit and Chromium accept no page error at all')
    outside = [PErr(p1, F(m, 'Error: ' + m + '\n    at somewhere (http://x/other.js:1:1)'), '')]
    check(len(account('firefox', outside, ref)[0]) == 1, 'accounting self test: a frame outside the write guard is rejected')
    inside = [PErr(p1, F(m, 'Error: ' + m + '\n    at guarded (http://x/core.js:1:1)\n    at other (http://x/o.js:1:1)'), '')]
    check(account('firefox', inside, ref)[0] == [], 'accounting self test: a frame in the write guard is accepted')
    first = PErr(p1, F(m, 'guarded@http://x/core.js:1:1\nbungieAction/<@http://x/core.js:2:2'), '')
    check(len(first.frames) == 2 and first.frames[0].startswith('guarded@'), 'accounting self test: the first stack frame is kept')

async def main():
    accounting_selftest()
    srv, BASE = localserver.start()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        await ctx.route('**/*', route)
        perr = []
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(perr_note(e)))
        pg.on('dialog', lambda dg: asyncio.ensure_future(dg.accept()))
        async def open_page(name='shaders.html', page=None):
            page = page or pg
            await page.goto(BASE + name); await page.wait_for_function("typeof bungieAction === 'function'")
            await page.evaluate("localStorage.clear(); sessionStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
            await page.goto(BASE + name)
            await page.wait_for_function("typeof state === 'object' && state.acct && gameChangesOn() && !state.scanning", timeout=20000); await page.wait_for_timeout(700)
        async def clean(page=None):
            reset(); await (page or pg).evaluate("typeof writeHold === 'object' && writeHold.clear()")
        async def send(kind=LOCK, opts=None, fail=None, page=None):
            await clean(page)
            if fail is not None: W['fail'] = {'all': fail}
            return await (page or pg).evaluate(SEND, [kind[0], kind[1], opts])
        n = lambda: len(W['actions'])
        await open_page()
        await pg.evaluate("window.D2RC_TIMEOUT_SCALE = 0.02")   # localhost only: the 30 s write bound becomes 600 ms

        # ---- a lost or unreadable answer: one request, for every kind of write ----
        for kind in KINDS:
            r = await send(kind, fail='abort')
            check(n() == 1 and r[:3] == ['error', 0, True], '%s, connection lost: one request, outcome unknown (%d requests)' % (kind[0], n()))
            check('not sent again' in r[3] and 'refresh' in r[3].lower() and 'nothing was changed' not in r[4].lower(), '%s, connection lost: says so and never claims nothing changed: %s' % (kind[0], r[3]))
        for how in ('html', 'empty', 'null', 'hang'):
            r = await send(fail=how)
            check(n() == 1 and r[2] is True and 'not sent again' in r[3], '%s answer: one request, outcome unknown (%d requests) %s' % (how, n(), r[3][:80]))
        for code in (3, 20, 27, 38, 1618, 1651, 1652, 1688):
            r = await send(fail=(code, 'Something failed. Please try again.', 0))
            check(n() == 1 and r[:3] == ['error', code, True], 'unknown outcome code %d: one request, flagged (%d requests)' % (code, n()))
        # wording alone never repeats a write
        for words in ('Please try again later.', 'You are doing that too quickly.', 'Too many requests.', 'Request throttled.', 'Could not download the response.', 'It timed out.'):
            r = await send(fail=(1601, words, 0))
            check(n() == 1 and r[:3] == ['error', 1601, False], 'code 1601 "%s": one request, a plain refusal (%d requests)' % (words, n()))

        # ---- published throttle refusals are still retried, with the asked wait ----
        for code in (31, 36, 37, 51, 54, 56, 57, 1672):
            await clean(); W['fail'] = {1: (code, 'Throttled', 0)}
            r = await pg.evaluate(SEND, [LOCK[0], LOCK[1], None])
            check(r == ['ok'] and n() == 2, 'throttle code %d: tried again, then done (%d requests)' % (code, n()))
        r = await send(fail=(36, 'Throttled', 0))
        check(n() == 4 and r[:3] == ['error', 36, False], 'a lasting throttle stops after 3 retries (%d requests)' % n())
        await clean(); W['fail'] = {1: (36, 'Throttled', 2)}; t0 = time.time()
        r = await pg.evaluate(SEND, [LOCK[0], LOCK[1], None]); took = time.time() - t0
        check(r == ['ok'] and n() == 2 and took >= 2, 'ThrottleSeconds 2 is waited out (%.2f s)' % took)
        await clean(); W['fail'] = {1: (37, 'Throttled', 0)}; t0 = time.time()
        r = await pg.evaluate(SEND, [LOCK[0], LOCK[1], None]); took = time.time() - t0
        check(r == ['ok'] and took >= 1, 'code 37 (seconds) with no wait given waits at least 1 s (%.2f s)' % took)
        r = await send(fail=(36, 'Throttled', 30))
        check(n() == 1 and r[1] == 36, 'a throttle asking more than 10 s is not retried')
        r = await send(fail=(35, 'Throttled', 0))
        check(n() == 1 and r[:3] == ['error', 35, False], 'code 35 (minutes) with no wait given is not retried (%d requests)' % n())
        await clean(); W['fail'] = {1: (35, 'Throttled', 2)}
        r = await pg.evaluate(SEND, [LOCK[0], LOCK[1], None])
        check(r == ['ok'] and n() == 2, 'code 35 with a stated 2 s wait is retried after it')
        W['fail'] = {}
        r = await pg.evaluate(SEND, [LOCK[0], LOCK[1], None])
        check(r == ['ok'], 'a throttle leaves nothing held')
        # the account changes while a throttle is being waited out
        await clean(); W['fail'] = {1: (36, 'Throttled', 2)}
        job = asyncio.ensure_future(pg.evaluate(SEND, [LOCK[0], LOCK[1], None]))
        for _ in range(100):
            if n(): break
            await asyncio.sleep(0.05)
        await pg.evaluate("localStorage.setItem('acctOwner', 'B2:77')")
        r = await job
        check(n() == 1 and r[0] == 'error' and r[5] is True, 'account changed during the wait: the retry is not sent (%d requests)' % n())
        await pg.evaluate("localStorage.setItem('acctOwner', 'B1:42')")

        # ---- an unknown outcome blocks that item; a refresh alone never lifts it ----
        held = "() => writeHold.size"
        full = lambda: pg.evaluate(READ % '42')
        vault2 = ['TransferItem', {'itemReferenceHash': 502, 'stackSize': 1, 'transferToVault': True, 'itemId': 'K2', 'characterId': 'c1'}, None]
        lock2 = ['SetLockState', {'state': True, 'itemId': 'K2', 'characterId': 'c1'}, None]
        await send(KINDS[1], fail='abort'); W['fail'] = {}
        r = await pg.evaluate(SEND, lock2)
        check(n() == 1 and r[0] == 'error' and r[2] is False and 'never confirmed' in r[3], 'held: another change to that item is not sent (%d requests) %s' % (n(), r[3:4]))
        r = await pg.evaluate(SEND, ['SetLockState', {'state': True, 'itemId': 'K1', 'characterId': 'c1'}, None])
        check(r == ['ok'] and n() == 2, 'another item is not affected')
        # delayed data: Bungie still shows the old place, however often it is read
        for _ in range(3): await full()
        await pg.evaluate("bungie('/Destiny2/3/Profile/42/Item/K2/?components=300,305,307')")
        r = await pg.evaluate(SEND, vault2)
        check(n() == 2 and r[0] == 'error', 'delayed data: three full reads and an item read still showing the old place release nothing (%d requests)' % n())
        await pg.evaluate("scan({ silent: true })"); await pg.wait_for_timeout(1200)
        r = await pg.evaluate(SEND, vault2)
        check(n() == 2 and r[0] == 'error', 'automatic refresh releases nothing (%d requests)' % n())
        W['noprofile'] = True; await full(); W['noprofile'] = False
        W['k2'] = 'vault'; await pg.evaluate(READ % '77')
        check(await pg.evaluate(held) == 1, 'a failed read, and a read of another account, release nothing')
        await full()
        r = await pg.evaluate(SEND, vault2)
        check(await pg.evaluate(held) == 1 and n() == 2 and r[0] == 'error', 'Bungie showing the item in the vault does not lift the block either (%d requests)' % n())
        review = "async () => { const c = window.uiConfirm; window.uiConfirm = async () => true; await reviewHold(); window.uiConfirm = c; return writeHold.size; }"
        check(await pg.evaluate(review) == 0 and n() == 2, 'the player\'s Review does, and sends nothing (%d requests)' % n())
        for name, kind, knob, value in (('lock', lock2, 'k2lock', 1),
                ('mod or perk', ['InsertSocketPlugFree', {'plug': {'socketIndex': 0, 'socketArrayType': 0, 'plugItemHash': 11}, 'itemId': 'K2', 'characterId': 'c1'}, {'once': True}], 'plug', 11)):
            await clean(); W['fail'] = {'all': 'abort'}
            await pg.evaluate(SEND, kind); W['fail'] = {}
            await full(); await pg.evaluate("bungie('/Destiny2/3/Profile/42/Item/K2/?components=300,305,307')")
            check(await pg.evaluate(held) == 1, '%s: old data releases nothing, also for a reviewed run' % name)
            W[knob] = value; await full()
            await pg.evaluate("bungie('/Destiny2/3/Profile/42/Item/K2/?components=300,305,307')")
            check(await pg.evaluate(held) == 1, '%s: Bungie showing what was asked for releases nothing' % name)
            check(await pg.evaluate(review) == 0, '%s: only Review does' % name)

        # ---- a second write while the first is still in flight ----
        await pg.evaluate("window.D2RC_TIMEOUT_SCALE = 0")   # the normal 30 s bound: the slow answer arrives in 2 s
        for how, note in (('slow', 'still waiting for an answer'), ((36, 'Throttled', 2), 'waiting out a throttle')):
            await clean(); W['fail'] = {1: how}
            job = asyncio.ensure_future(pg.evaluate(SEND, lock2))
            for _ in range(100):
                if n(): break
                await asyncio.sleep(0.05)
            r = await pg.evaluate(SEND, vault2)
            check(r[0] == 'error' and 'still being sent' in r[3] and n() == 1, 'in flight (%s): a second write to the item is not sent (%d requests) %s' % (note, n(), r[3:4]))
            other = await ctx.new_page(); await other.goto(BASE + 'shaders.html')
            await other.wait_for_function("typeof state === 'object' && state.acct && gameChangesOn() && !state.scanning", timeout=20000)
            before = n(); r2 = await other.evaluate(SEND, vault2) if before == 1 else ['skipped', '', '', '']
            check(r2[0] in ('error', 'skipped') and n() == before, 'in flight (%s): nor from a second tab %s' % (note, r2[:1] + r2[3:4]))
            await other.close()
            done = await job
            check(done == ['ok'] and await pg.evaluate(held) == 0, 'in flight (%s): the first write finishes and leaves nothing blocked' % note)

        # ---- the block survives a reload and shows in a second tab ----
        await send(KINDS[1], fail='abort'); W['fail'] = {}
        await pg.goto(BASE + 'shaders.html')
        await pg.wait_for_function("typeof state === 'object' && state.acct && gameChangesOn() && !state.scanning", timeout=20000); await pg.wait_for_timeout(500)
        r = await pg.evaluate(SEND, lock2)
        check(r[0] == 'error' and 'never confirmed' in r[3] and n() == 1, 'after a reload the item is still blocked (%d requests)' % n())
        other = await ctx.new_page(); await other.goto(BASE + 'vault.html')
        await other.wait_for_function("typeof state === 'object' && state.acct && gameChangesOn() && !state.scanning", timeout=20000)
        r = await other.evaluate(SEND, lock2)
        check(r[0] == 'error' and n() == 1, 'and in a second tab')
        await other.close()
        # a page closed while the write is in flight leaves it blocked
        await clean(); W['fail'] = {1: 'slow'}
        other = await ctx.new_page(); await other.goto(BASE + 'shaders.html')
        await other.wait_for_function("typeof state === 'object' && state.acct && gameChangesOn() && !state.scanning", timeout=20000)
        await other.evaluate("a => { (" + SEND + ")(a); }", lock2)
        for _ in range(100):
            if n(): break
            await asyncio.sleep(0.05)
        await other.close(); await asyncio.sleep(2.5); W['fail'] = {}
        r = await pg.evaluate(SEND, vault2)
        check(r[0] == 'error' and n() == 1, 'a tab closed mid write leaves the item blocked (%d requests) %s' % (n(), r[3:4]))

        # ---- storage that cannot keep the record: nothing is sent ----
        await clean()
        await pg.evaluate("() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v){ if (String(k).startsWith('writeHold:')) throw new Error('full'); return window.__set.call(this, k, v); }; }")
        r = await pg.evaluate(SEND, lock2)
        check(r[0] == 'error' and n() == 0 and 'nothing was sent' in r[3].lower(), 'the safety record cannot be saved: nothing is sent %s' % r[3:4])
        await pg.evaluate("() => { Storage.prototype.setItem = window.__set; }")

        # ---- stacks: only the player releases them, after a refresh and a warning ----
        await open_page(); await clean(); W['fail'] = {'all': 'abort'}
        await pg.evaluate(SEND, KINDS[3]); W['fail'] = {}
        await pg.wait_for_selector('#holdNotice [data-holdreview]', timeout=5000)
        await pg.click('#holdNotice [data-holdreview]'); await pg.wait_for_timeout(300)
        check(await pg.locator('#uicOk').count() == 0 and 'refresh' in (await pg.inner_text('#status')).lower(), 'review before any refresh: asks for a refresh first, offers no release')
        again = ['PullFromPostmaster', {'itemReferenceHash': 600, 'stackSize': 3, 'itemId': '0', 'characterId': 'c1'}, None]
        for mail in (True, False):
            W['mail'] = mail; await full()
        W['mail'] = True
        r = await pg.evaluate(SEND, again)
        check(n() == 1 and r[0] == 'error', 'stack: full reads, with or without the stack in the data, release nothing (%d requests)' % n())
        r = await pg.evaluate(SEND, ['PullFromPostmaster', {'itemReferenceHash': 601, 'stackSize': 3, 'itemId': '0', 'characterId': 'c1'}, None])
        check(r == ['ok'] and n() == 2, 'a different stacked item is not affected')
        await pg.click('#holdNotice [data-holdreview]'); await pg.wait_for_selector('#uicOk')
        body = await pg.inner_text('#uicBody')
        check('Enhancement Core' in body and '5' in body and 'twice' in body and 'in game' in body, 'the dialog names the item, the amount and the risk: %s' % body)
        await pg.click('#uicNo'); await pg.wait_for_timeout(300)
        r = await pg.evaluate(SEND, again)
        check(n() == 2 and r[0] == 'error', 'keep blocked: nothing released, nothing sent')
        await pg.click('#holdNotice [data-holdreview]'); await pg.click('#uicOk'); await pg.wait_for_timeout(300)
        check(n() == 2 and await pg.locator('#holdNotice').is_hidden(), 'allowing sends nothing by itself and clears the notice')
        r = await pg.evaluate(SEND, again)
        check(r == ['ok'] and n() == 3, 'then one new attempt is sent once')
        # a stacked transfer to the vault follows the same rule
        await clean(); stack = ['TransferItem', {'itemReferenceHash': 600, 'stackSize': 5, 'transferToVault': True, 'itemId': '0', 'characterId': 'c1'}, None]
        W['fail'] = {1: 'abort'}; await pg.evaluate(SEND, stack); W['fail'] = {}
        for mail in (True, False, True):
            W['mail'] = mail; await full()
        r = await pg.evaluate(SEND, stack)
        check(n() == 1 and r[0] == 'error', 'stacked transfer: reads with or without the stack release nothing (%d requests)' % n())
        await pg.click('#holdNotice [data-holdreview]'); await pg.wait_for_selector('#uicOk')
        body = await pg.inner_text('#uicBody')
        check('Move 5' in body and 'Enhancement Core' in body and 'vault' in body, 'the dialog names the stacked move: %s' % body[:90])
        await pg.click('#uicNo'); await pg.wait_for_timeout(300)
        r = await pg.evaluate(SEND, stack)
        check(n() == 1 and r[0] == 'error', 'stacked transfer kept blocked: nothing sent')
        await pg.click('#holdNotice [data-holdreview]'); await pg.click('#uicOk'); await pg.wait_for_timeout(300)
        r = await pg.evaluate(SEND, stack); await pg.wait_for_timeout(500)
        check(r == ['ok'] and n() == 2, 'after allowing it, the stacked transfer goes out exactly once (%d requests)' % n())
        kept = await pg.evaluate("Object.keys(localStorage).filter(k => k.startsWith('writeHold:')).length")
        check(kept == 0, 'a successful write leaves no record behind')

        # in-game slot writes name no item, so nothing is held here (slots have their own hold)
        await clean(); W['fail'] = {1: 'abort'}
        slot = "() => bungieAction('/Destiny2/Actions/Loadouts/ClearLoadout/', {loadoutIndex: %d, characterId: 'c1', membershipType: 3}, {once: true}).then(() => 'ok', e => e.held ? 'held' : 'unknown')"
        a = await pg.evaluate(slot % 0); c = await pg.evaluate(slot % 1)
        check([a, c] == ['unknown', 'ok'] and n() == 2 and await pg.evaluate("writeHold.size") == 0, 'an unknown slot write holds nothing and does not block another slot (%s %s)' % (a, c))

        # ---- callers: Postmaster panel, Make room, two step moves ----
        await pg.evaluate("window.D2RC_TIMEOUT_SCALE = 0")
        async def pm(button, full=False):
            await clean(); W['full'] = full
            await open_page(); await clean(); W['full'] = full
            await pg.evaluate("setStatus('')")
            await pg.click('#btnPM'); await pg.wait_for_timeout(500)
            W['actions'].clear()
        stacks = lambda: [(a[0], a[1]['itemReferenceHash'], a[1].get('stackSize')) for a in W['actions']]
        await pm('all'); W['fail'] = {'all': 'abort'}
        await pg.click('[data-pmall="c1"]'); await pg.wait_for_timeout(3000)
        st = await pg.inner_text('#status')
        check(stacks() == [('PullFromPostmaster', 600, 5)], 'Pull all, connection lost on the first stack: one request, the run stops %s' % stacks())
        check('refresh' in st.lower() and 'Nothing more was sent' in st, 'Pull all says it stopped and to refresh: %s' % st[:200])
        check(await pg.locator('#pmList .pmrow').count() == 3, 'nothing is shown as pulled')
        await pm('vault'); W['fail'] = {2: 'abort'}
        await pg.click('[data-pmallv="c1"]'); await pg.wait_for_timeout(3000)
        check(stacks() == [('PullFromPostmaster', 600, 5), ('TransferItem', 600, 5)], 'All to vault, lost on the stacked transfer: not resent, the run stops %s' % stacks())
        # a real no room refusal still makes room and pulls; wording alone does not
        await pm('room'); W['fail'] = {1: (1642, 'There are no item slots available to transfer this item.', 0)}
        await pg.click('.pmrow[data-roll="PM1"] [data-pmi]'); await pg.wait_for_timeout(2500)
        check([a[0] for a in W['actions']] == ['PullFromPostmaster', 'TransferItem', 'PullFromPostmaster'], 'Bungie refuses for no room (1642): one item moved aside, pulled again %s' % stacks())
        for code, words in ((1601, 'There are no item slots available.'), (38, 'There are no item slots available.')):
            await pm('words'); W['fail'] = {1: (code, words, 0)}
            await pg.click('.pmrow[data-roll="PM1"] [data-pmi]'); await pg.wait_for_timeout(2500)
            check(len(W['actions']) == 1, 'code %d worded as no room: no Make room, no second pull %s' % (code, stacks()))
        await pm('makeroom', full=True); W['fail'] = {1: 'abort'}
        await pg.click('.pmrow[data-roll="PM1"] [data-pmi]'); await pg.wait_for_timeout(2500)
        check([a[0] for a in W['actions']] == ['TransferItem'], 'Make room lost its connection: the pull is not sent and nothing is repeated %s' % stacks())
        # a blocked or in flight item moves nothing aside: Make room never runs for a move that will be refused
        await pm('blockedroom', full=True)
        await pg.evaluate("writeHold.set(localStorage.getItem('acctOwner') + '|i:PM1', {st: 'unknown', at: Date.now(), op: 'PullFromPostmaster', b: {itemId: 'PM1'}})")
        await pg.click('.pmrow[data-roll="PM1"] [data-pmi]'); await pg.wait_for_timeout(2000)
        check(len(W['actions']) == 0, 'Postmaster panel, blocked item and a full slot: no request at all %s' % stacks())
        r = await pg.evaluate("pullFromPostmaster({id:'PM1', hash:500, name:'Mail Gun', charId:'c1', qty:1}).then(() => 'ok', e => e.message)")
        check(len(W['actions']) == 0 and 'Not sent' in r, 'pullFromPostmaster, blocked item: no request at all %s' % stacks())
        for name, call in (('pullTo', "pullTo({id:'V9', hash:500, name:'Vault Gun', charId:null}, 'c1')"), ('transfer', "transfer({id:'V9', hash:500, name:'Vault Gun'}, false, 'c1')")):
            await pm(name, full=True)   # a fresh page each time: the slot must really be full
            await pg.evaluate("writeHold.set(localStorage.getItem('acctOwner') + '|i:V9', {st: 'pending', at: Date.now(), op: 'TransferItem', b: {itemId: 'V9'}})")
            r = await pg.evaluate(call + ".then(() => 'ok', e => e.message)")
            check(len(W['actions']) == 0 and 'Not sent' in r, '%s, item in flight and a full slot: nothing moved aside %s' % (name, stacks()))
        await clean()

        # two step move between characters: a lost first step ends the move
        await open_page(); await clean(); W['fail'] = {'all': 'abort'}
        r = await pg.evaluate("pullTo({id:'K2', hash:502, name:'Good Gun', charId:'c1'}, 'c2').then(() => 'ok', e => e.message)")
        check(len(W['actions']) == 1 and W['actions'][0][1]['transferToVault'] is True and 'not sent again' in r, 'move to another character, first step lost: second step never sent %s' % stacks())

        # ---- bulk runs stop at the first unknown outcome ----
        for page, call in (('index.html', "bulkRun('Locking', async i => { await setLock(i, true); })"),
                           ('armor.html', "bulkRun('Locking', state.items, async i => { await setLock(i, true); })"),
                           ('index.html', "bulkLock(() => true, 'god rolls')")):
            await open_page(page); await clean(); W['fail'] = {'all': 'abort'}
            await pg.evaluate("window.render = () => {}; state.items = ['K1','K2','K3'].map((id, k) => ({id, hash: 501 + k, name: 'Gun ' + k, charId: 'c1', locked: false})); state.picked = new Set(['K1','K2','K3']); setStatus('')")
            await pg.evaluate(call)
            await pg.wait_for_timeout(600)
            st = await pg.inner_text('#status')
            check(len(W['actions']) == 1 and 'Nothing more was sent' in st, '%s %s: stops after one lost request (%d requests) %s' % (page, call[:8], len(W['actions']), st[:120]))
        check(not perr, 'no page errors %s' % perr)
        await b.close()

        ENGINES = ('webkit', 'firefox')
        engine_stats = {}
        for ENGINE in ENGINES:
            E = ENGINE
            n_checks0 = len(CHECKED); t_engine0 = time.time(); del MON[:]; del HREC[:]; del ALLERR[:]
            # ==== Second and third engines: the same write-safety mechanism, exercised directly (05M M28; WebKit since Batch A, Firefox added in Phase 3c) ====
            # One loop body for every non-Chromium engine, so Batches A, B and C below run with identical assertions
            # under WebKit and Firefox. Labels carry the engine name; nothing is weakened or skipped per engine.
            # Chromium above already covers every code path in depth; this focused pass re-drives the
            # criteria workstream 12 names explicitly, under each other installed engine: ambiguous
            # outcomes (incl. error 38 by name) are never replayed, a genuine throttle is distinguished
            # from a worded-only refusal, per-item in-flight protection holds across tabs, the persistent
            # unknown-outcome record survives a reload and is lifted only by Review (never a plain read),
            # stacked Postmaster stop/Make room distinguish a real no-room refusal from wording, account
            # isolation holds during a throttle wait, and the Web Locks-unsupported fallback is checked
            # directly by forcing navigator.locks away.
            wk = await getattr(pw, ENGINE).launch()
            wctx = await wk.new_context(viewport={'width': 1440, 'height': 1000})
            await wctx.route('**/*', route); await mon(wctx)
            wpg = await wctx.new_page()
            wpg.on('dialog', lambda dg: asyncio.ensure_future(dg.accept()))
            await open_page(page=wpg)
            await wpg.evaluate("window.D2RC_TIMEOUT_SCALE = 0.02")

            # ---- engine probe (evidence, not an assertion): does this engine report a page error for a rejection that the
            # caller handles, when it comes out of a Web Locks callback, on a bare page with none of the app's code? ----
            ua = await wpg.evaluate("navigator.userAgent")
            ident = ('Firefox/' in ua and 'AppleWebKit' not in ua) if ENGINE == 'firefox' else ('AppleWebKit' in ua and 'Chrome' not in ua and 'Firefox/' not in ua)
            check(wk.browser_type.name == ENGINE and ident, E + ': this pass really runs in %s (browser type %s, version %s)' % (ENGINE, wk.browser_type.name, wk.version))
            PROBES.append('BROWSER %s: Playwright build version %s' % (ENGINE, wk.version))
            pctx = await wk.new_context()   # no monitor script and no routes: the probe page is bare
            pp = await pctx.new_page(); ppe = []; pp.on('pageerror', lambda e: ppe.append(str(e)))
            await pp.goto(BASE + 'sw.js')
            await pp.evaluate("window.__ur = 0; addEventListener('unhandledrejection', () => { window.__ur++; })")
            await pp.evaluate("navigator.locks.request('probe-a', { ifAvailable: true }, async () => { throw new Error('probe-lock-handled'); }).catch(() => {})")
            await pp.evaluate("navigator.locks.request('probe-b', { ifAvailable: true }, () => { throw new Error('probe-lock-sync'); }).catch(() => {})")
            await pp.evaluate("() => { Promise.reject(new Error('probe-plain-handled')).catch(() => {}); }")
            await pp.wait_for_timeout(500)
            ur_handled = await pp.evaluate("window.__ur")
            await pp.evaluate("() => { Promise.reject(new Error('probe-plain-unhandled')); }"); await pp.wait_for_timeout(500)
            ur_unhandled = await pp.evaluate("window.__ur")
            PROBES.append('PROBE %s (bare page, no app code): page errors for a HANDLED rejection from a Web Locks callback: async=%s, sync throw=%s; plain handled rejection=%s; plain UNHANDLED rejection=%s; unhandledrejection events during the handled cases=%s' % (
                E, any('probe-lock-handled' in m for m in ppe), any('probe-lock-sync' in m for m in ppe), any('probe-plain-handled' in m for m in ppe), any('probe-plain-unhandled' in m for m in ppe), ur_handled))
            check(not any('probe-plain-handled' in m for m in ppe), E + ' probe control: a plain handled rejection is never reported as a page error')
            check(ur_unhandled >= 1, E + ' probe control: the in-page unhandledrejection counter does fire for a genuinely unhandled rejection (%s)' % ur_unhandled)
            await pp.close(); await pctx.close()
            lock2 = ['SetLockState', {'state': True, 'itemId': 'K2', 'characterId': 'c1'}, None]
            vault2 = ['TransferItem', {'itemReferenceHash': 502, 'stackSize': 1, 'transferToVault': True, 'itemId': 'K2', 'characterId': 'c1'}, None]

            # ambiguous outcomes (connection lost, and error 38 by name) are never replayed
            for kind in (KINDS[1], KINDS[3]):
                r = await send(kind, page=wpg, fail='abort')
                check(n() == 1 and r[:3] == ['error', 0, True], E + ': %s, connection lost: one request, outcome unknown (%d requests)' % (kind[0], n()))
            r = await send(page=wpg, fail=(38, 'Something failed. Please try again.', 0))
            check(n() == 1 and r[:3] == ['error', 38, True], E + ': error 38 is an unknown outcome: one request, flagged, never replayed (%d requests)' % n())

            # genuine throttle is retried with its stated wait; wording alone on a refusal is not a throttle
            await clean(wpg); W['fail'] = {1: (36, 'Throttled', 2)}; t0 = time.time()
            r = await wpg.evaluate(SEND, [LOCK[0], LOCK[1], None]); took = time.time() - t0
            check(r == ['ok'] and n() == 2 and took >= 2, E + ': genuine throttle code 36 is retried after its stated wait (%.2fs, %d requests)' % (took, n()))
            r = await send(page=wpg, fail=(1601, 'There are no item slots available.', 0))
            check(n() == 1 and r[:3] == ['error', 1601, False], E + ': code 1601 (wording only) is a plain refusal, never retried as a throttle (%d requests)' % n())

            # per-item in-flight protection holds across tabs
            await wpg.evaluate("window.D2RC_TIMEOUT_SCALE = 0")
            # the second tab is open before the slow write starts: loaded during its two seconds it can come after the end, and may then rightly send
            await clean(wpg)
            other = await wctx.new_page(); await other.goto(BASE + 'shaders.html')
            await other.wait_for_function("typeof state === 'object' && state.acct && gameChangesOn() && !state.scanning", timeout=20000)
            W['fail'] = {1: 'slow'}
            job = asyncio.ensure_future(wpg.evaluate(SEND, lock2))
            for _ in range(100):
                if n(): break
                await asyncio.sleep(0.05)
            r = await wpg.evaluate(SEND, vault2)
            check(r[0] == 'error' and 'still being sent' in r[3] and n() == 1, E + ': in flight: a second write to the item is not sent (%d requests) %s' % (n(), r[3:4]))
            check(not job.done(), E + ': in flight: the first write is still open when the second tab sends (a failure here is this test being late, not a second write)')
            r2 = await other.evaluate(SEND, vault2)
            check(r2[0] == 'error' and n() == 1, E + ': in flight: nor from a second tab %s' % (r2[3:4],))
            await other.close()
            done = await job
            check(done == ['ok'] and await wpg.evaluate(held) == 0, E + ': the first write finishes and leaves nothing blocked')
            await wpg.evaluate("window.D2RC_TIMEOUT_SCALE = 0.02")

            # the persistent record survives a reload and is lifted only by Review, never by a plain read
            await send(KINDS[1], page=wpg, fail='abort'); W['fail'] = {}
            await wpg.goto(BASE + 'shaders.html')
            await wpg.wait_for_function("typeof state === 'object' && state.acct && gameChangesOn() && !state.scanning", timeout=20000); await wpg.wait_for_timeout(500)
            r = await wpg.evaluate(SEND, lock2)
            check(r[0] == 'error' and 'never confirmed' in r[3] and n() == 1, E + ': after a reload the item is still blocked (%d requests)' % n())
            check(await wpg.locator('#holdNotice [data-holdreview]').count() == 1, E + ': the manual Review recovery control is offered for the blocked item')
            await wpg.evaluate("bungie('/Destiny2/3/Profile/42/Item/K2/?components=300,305,307')")
            r = await wpg.evaluate(SEND, vault2)
            check(n() == 1 and r[0] == 'error', E + ': a read still showing the old place releases nothing (%d requests)' % n())
            W['k2'] = 'vault'; await wpg.evaluate(READ % '42')
            check(await wpg.evaluate(held) == 1, E + ': Bungie showing the item moved does not lift the block')
            check(await wpg.evaluate(review) == 0, E + ': only Review does')
            W['k2'] = 'char'

            # stacked Postmaster: Pull all stops at the first unknown outcome; Make room distinguishes a real refusal from wording
            async def wk_pm(full=False):
                await clean(wpg); W['full'] = full
                await open_page(page=wpg); await clean(wpg); W['full'] = full
                await wpg.evaluate("setStatus('')")
                await wpg.click('#btnPM'); await wpg.wait_for_timeout(500)
                W['actions'].clear()
            await wk_pm(); W['fail'] = {'all': 'abort'}
            await wpg.click('[data-pmall="c1"]'); await wpg.wait_for_timeout(3000)
            st = await wpg.inner_text('#status')
            check([a[0] for a in W['actions']] == ['PullFromPostmaster'] and 'refresh' in st.lower(), E + ': Pull all stops after the first lost stack, never resends %s' % ([a[0] for a in W['actions']],))
            await wk_pm(); W['fail'] = {1: (1642, 'There are no item slots available to transfer this item.', 0)}
            await wpg.click('.pmrow[data-roll="PM1"] [data-pmi]'); await wpg.wait_for_timeout(2500)
            check([a[0] for a in W['actions']] == ['PullFromPostmaster', 'TransferItem', 'PullFromPostmaster'], E + ': a real no-room refusal (1642) makes room and pulls again %s' % ([a[0] for a in W['actions']],))
            await wk_pm(); W['fail'] = {1: (1601, 'There are no item slots available.', 0)}
            await wpg.click('.pmrow[data-roll="PM1"] [data-pmi]'); await wpg.wait_for_timeout(2500)
            check(len(W['actions']) == 1, E + ': wording alone (1601) never triggers Make room %s' % ([a[0] for a in W['actions']],))

            # account isolation: a retry is not sent for an account that changed mid wait
            await clean(wpg); W['fail'] = {1: (36, 'Throttled', 2)}
            job = asyncio.ensure_future(wpg.evaluate(SEND, [LOCK[0], LOCK[1], None]))
            for _ in range(100):
                if n(): break
                await asyncio.sleep(0.05)
            await wpg.evaluate("localStorage.setItem('acctOwner', 'B2:77')")
            r = await job
            check(n() == 1 and r[0] == 'error' and r[5] is True, E + ': account changed during the wait: the retry is not sent (%d requests)' % n())
            await wpg.evaluate("localStorage.setItem('acctOwner', 'B1:42')")

            # Web Locks-unsupported mode (M28, known limit): forced directly since this engine's own build
            # supports navigator.locks on http://127.0.0.1 (confirmed before writing this test) and so never
            # exercises the fallback on its own. Same-tab in-flight protection does not depend on Web Locks
            # (it is enforced by the write-hold record/guard in core.js, not by the lock alone), so it must
            # still hold here. Cross-tab mutual exclusion is NOT re-asserted in this mode: the documented known
            # limit is that two tabs can race the record when Web Locks is unavailable, and this is recorded
            # rather than silently treated as still safe.
            await wctx.add_init_script("Object.defineProperty(window.navigator, 'locks', { get: () => undefined, configurable: true });")
            nolocks_pg = await wctx.new_page()
            await open_page(page=nolocks_pg)
            has_locks = await nolocks_pg.evaluate("typeof navigator.locks")
            check(has_locks == 'undefined', E + ': Web Locks forced unsupported for this fallback check (%s)' % has_locks)
            await clean(nolocks_pg); W['fail'] = {1: 'slow'}
            job = asyncio.ensure_future(nolocks_pg.evaluate(SEND, lock2))
            for _ in range(100):
                if n(): break
                await asyncio.sleep(0.05)
            r = await nolocks_pg.evaluate(SEND, vault2)
            check(r[0] == 'error' and n() == 1, E + ', Web Locks unsupported: same-tab in-flight guard still refuses a second write to the item (%d requests) %s' % (n(), r[3:4]))
            done = await job
            check(done == ['ok'], E + ', Web Locks unsupported: the original write still completes normally')
            await nolocks_pg.close()
            print(E + ', Web Locks unsupported (recorded, known limit per M28): cross-tab mutual exclusion is not '
                  'guaranteed without navigator.locks; same-tab request-level guarding is unaffected and was just verified')

            check(not unexplained(E), E + ': no page errors beyond refusals a caller received %s' % [str(x) for x in unexplained(E)])

            # ==== cross-tab write concurrency and account-switch isolation (05M M28 Batch B) ====
            # A fresh context (not wctx): wctx's navigator.locks-undefined init script above is context level
            # and would otherwise leak into any new page created on wctx from here on. Run in two phases on
            # one context so the "locks on" phase (real navigator.locks) runs before the "locks off" phase adds
            # its own context-level override -- never the other way around, since an init script cannot be removed.
            # Only the FIRST page in this context bootstraps localStorage (open_page's localStorage.clear());
            # every later page in it must only navigate and wait, or it would wipe out the other tab's state
            # that this whole section exists to observe.
            wctx2 = await wk.new_context(viewport={'width': 1440, 'height': 1000})
            await wctx2.route('**/*', route); await mon(wctx2)
            async def attach(page, name='shaders.html'):
                await page.goto(BASE + name)
                await page.wait_for_function("typeof state === 'object' && state.acct && gameChangesOn() && !state.scanning", timeout=20000)
                await page.wait_for_timeout(300)
                return page
            async def stale_page(name='shaders.html'):
                # Deliberately simulated condition, not an observed one: this tab's own read of the writeHold
                # record is forced to always return null, standing in for a tab whose localStorage has not yet
                # observed another tab's just-written record (WebKit and Chromium each push localStorage writes
                # to other renderer processes over IPC, not synchronously, so this is plausible in principle --
                # this harness does not claim to have measured how often, or in which engines, it actually
                # happens; the forcing below is what makes the scenario happen here at all, on demand).
                p = await wctx2.new_page()
                await p.add_init_script("{ const o = Storage.prototype.getItem; Storage.prototype.getItem = function(k){ return String(k).startsWith('writeHold:') ? null : o.call(this, k); }; }")
                return await attach(p, name)

            # ---- account switching: a write-hold stays bound to the account that created it, is observable
            # cross-tab, and neither hides from nor releases for a switched identity. The switched-to identity
            # here (Y) has no matching token (mutIdentity mismatch), so this proves fail-closed behavior on a
            # credential mismatch -- it is NOT a demonstration of two tabs each genuinely authenticated as a
            # different real account both attempting writes; that case is not covered here (see the scope note
            # after the Web Locks phases below) ----
            tabX = await wctx2.new_page()
            await open_page(name='shaders.html', page=tabX)   # bootstraps this context's storage once
            await clean(tabX); W['fail'] = {'all': 'abort'}
            r = await tabX.evaluate(SEND, lock2)   # X (B1:42) ends with an unresolved hold on K2
            check(r[0] == 'error' and r[2] is True, E + ' batch B: account X ends with an unresolved hold on K2 %s' % (r[3:4],))
            W['fail'] = {}
            tabX2 = await wctx2.new_page(); await attach(tabX2)   # a second tab, same shared storage, no re-bootstrap
            check(await tabX2.evaluate(held) == 1 and await tabX2.evaluate("holdList().length") == 1, E + ' batch B: a second tab signed in as the same account sees the hold')
            await tabX2.evaluate("localStorage.setItem('acctOwner', 'B2:77')")   # simulate a second identity in this tab
            seen_as_y = await tabX2.evaluate("holdList()")
            check(seen_as_y == [], E + " batch B: switched to account Y in that tab, the notice lists none of X's holds (holdList is scoped by owner)")
            raw_still_there = await tabX2.evaluate("localStorage.getItem('writeHold:B1:42|i:K2') !== null")
            check(raw_still_there is True, E + " batch B: X's record is untouched by the switch, only hidden from Y, never released or inherited")
            rY = await tabX2.evaluate(SEND, lock2)   # Y attempts the very same item id; no token names Y, so nothing is sent at all
            check(rY[0] == 'error' and n() == 1 and rY[5] is True and 'signed-in account changed' in rY[3].lower(), E + " batch B: Y cannot send a write at all without a token naming Y -- actLive refuses before any request leaves (fail closed, not merely unheld) %s" % (rY[3:4],))
            # WebKit tells the first tab of the other one's changes a moment late. Wait until it has seen both switches: measured without that, it
            # still counted Y's record, already removed, next to X's (never one too few)
            await tabX.wait_for_function("localStorage.getItem('acctOwner') === 'B2:77'", timeout=10000, polling=50)
            check(await tabX.evaluate("localStorage.getItem('writeHold:B1:42|i:K2') !== null"), E + " batch B: the first tab still holds X's record while the account is switched")
            await tabX2.evaluate("localStorage.setItem('acctOwner', 'B1:42')")   # switch back to X in that tab
            await tabX.wait_for_function("localStorage.getItem('acctOwner') === 'B1:42'", timeout=10000, polling=50)
            bad = len(errors)
            check(await tabX2.evaluate("holdList().length") == 1 and await tabX.evaluate(held) == 1, E + " batch B: switching back shows X's hold again; the first tab never lost it")
            if len(errors) > bad: BACK = "[holdList().length, writeHold.keys(), writeHold.keys().map(k => writeHold.get(k).st), localStorage.getItem('acctOwner'), auth.valid()]"; print('       made up data, right after (switched tab, first tab): %s' % [await q.evaluate(BACK) for q in (tabX2, tabX)], flush=True)
            await clean(tabX); await tabX.close(); await tabX2.close()

            # ---- cross-tab write concurrency: does the Web Lock itself (not the writeHold localStorage record)
            # provide the guarantee, independent of whether a tab's own read of that record is stale? ----
            a2 = await wctx2.new_page(); await attach(a2)
            has_locks_a2 = await a2.evaluate("typeof navigator.locks")
            check(has_locks_a2 == 'object', E + ' batch B: tab A has real, usable Web Locks for the locks-on phase (%s)' % has_locks_a2)
            await clean(a2); b2 = await stale_page(); W['fail'] = {1: 'slow'}   # tab B is ready first, see above
            job = asyncio.ensure_future(a2.evaluate(SEND, lock2))
            for _ in range(100):
                if n(): break
                await asyncio.sleep(0.05)
            has_locks_b2 = await b2.evaluate("typeof navigator.locks")
            check(has_locks_b2 == 'object', E + ' batch B: tab B also has real Web Locks for the locks-on phase (%s)' % has_locks_b2)
            raw_a2 = await a2.evaluate("localStorage.getItem('writeHold:B1:42|i:K2') !== null")   # A's own page, unpatched
            stale_b2 = await b2.evaluate("writeHold.get('B1:42|i:K2')")
            check(raw_a2 is True and stale_b2 is None, E + " batch B: stale-read injection confirmed -- raw shared storage holds A's record (seen from A, %s), writeHold.get() on B does not see it (%s)" % (raw_a2, stale_b2))
            check(not job.done(), E + ' batch B: tab A\'s write is still open when tab B sends (a failure here is this test being late, not a second write)')
            r = await b2.evaluate(SEND, lock2)
            check(r[0] == 'error' and n() == 1, E + ' batch B, Web Locks ON: B is refused by the Web Lock itself even though its own writeHold read is forced stale by this test (%d requests) %s' % (n(), r[3:4]))
            done = await job
            check(done == ['ok'] and n() == 1, E + " batch B, Web Locks ON: A's gated write completes normally, exactly one request total")
            await a2.close(); await b2.close()

            # ---- same scenario with Web Locks unavailable: this is the one place where a conflicting write can
            # go out, and it is reported as a finding, not asserted as safe (M28 known limit) ----
            await wctx2.add_init_script("Object.defineProperty(window.navigator, 'locks', { get: () => undefined, configurable: true });")
            a3 = await wctx2.new_page(); await attach(a3)
            has_locks_a3 = await a3.evaluate("typeof navigator.locks")
            check(has_locks_a3 == 'undefined', E + ' batch B: tab A has Web Locks forced unsupported for the locks-off phase (%s)' % has_locks_a3)
            await clean(a3); b3 = await stale_page(); W['fail'] = {1: 'slow'}   # tab B is ready first, see above
            job = asyncio.ensure_future(a3.evaluate(SEND, lock2))
            for _ in range(100):
                if n(): break
                await asyncio.sleep(0.05)
            has_locks_b3 = await b3.evaluate("typeof navigator.locks")
            raw_a3 = await a3.evaluate("localStorage.getItem('writeHold:B1:42|i:K2') !== null")   # A's own page, unpatched
            stale_b3 = await b3.evaluate("writeHold.get('B1:42|i:K2')")
            check(has_locks_b3 == 'undefined' and raw_a3 is True and stale_b3 is None, E + ' batch B: tab B, locks-off phase, stale-read injection in place (locks=%s, raw-on-A=%s, stale-on-B=%s)' % (has_locks_b3, raw_a3, stale_b3))
            check(not job.done(), E + ' batch B: tab A\'s write is still open when tab B sends (a failure here is this test being late, not a second write)')
            r = await b3.evaluate(SEND, lock2)
            n_after_b = n()
            done = await job
            if n_after_b == 2 and r[0] == 'ok' and done == ['ok']:
                print("DETERMINISTIC SIMULATED-STALE-READ REPRODUCTION (M28, Web Locks unsupported, known fallback "
                      "limitation -- not a new defect, not naturally occurring, not generalized to any browser): "
                      "with navigator.locks forced unavailable AND this tab's own writeHold.get() forced to always "
                      "return null (both conditions set up by this test, not observed), a tab sends a second, "
                      "conflicting SetLockState for the same item while an identical write from another tab is "
                      "still in flight -- two requests went out for one item (K2, owner B1:42). This demonstrates, "
                      "under conditions this test manufactures on purpose, that the writeHold localStorage record "
                      "alone is read-then-write with no atomicity across tabs/processes, so it depends entirely on "
                      "navigator.locks for cross-tab safety when both a stale read AND an unsupported-locks engine "
                      "are present together. It does NOT show that a real browser's localStorage actually goes "
                      "stale this way, how often any engine's propagation lag reaches this window, or that every "
                      "browser lacking Web Locks would double-send in practice. Not a defect introduced by this "
                      "batch; this is the same known limitation Batch A already flagged without reproducing it -- "
                      "this batch adds a deterministic, on-demand simulation of the exact failure mode, nothing "
                      "more is claimed.")
                check(True, E + ' batch B, Web Locks OFF: the simulated-stale-read reproduction of the known fallback limitation ran as designed (2 requests for one item) -- see note above')
            else:
                check(False, E + ' batch B, Web Locks OFF: expected the simulated-stale-read reproduction to run as designed (forced stale read + forced no Web Lock); got %d requests, b3=%s, a-job=%s -- re-check the injection before trusting this path either way' % (n_after_b, r, done))
            await a3.close(); await b3.close()
            await wctx2.close()
            check(not unexplained(E), E + ' batch B: no page errors beyond refusals a caller received %s' % [str(x) for x in unexplained(E)])
            print("M28 scope note: the account-Y scenario above proves fail-closed behavior when the tab's token "
                  "does not name the switched-to identity (mutIdentity mismatch) -- it does NOT exercise two tabs "
                  "genuinely authenticated as two different real accounts both attempting writes at once. That "
                  "scenario is not demonstrated by this test and remains an open, undemonstrated case for M28, "
                  "separate from the Web-Locks-unsupported limitation above.")

            # ==== valid-account cross-tab transition (05M M28 Batch C) ====
            # Architectural finding (read from core.js before writing this section, not assumed): auth.get() and
            # acctOwnerNow() are each a single localStorage key per origin -- there is exactly one current Bungie
            # identity for the whole origin at any instant, shared in process and propagated to other tabs by the
            # ordinary storage event. Two tabs cannot each hold a second, independently valid identity at the same
            # moment without one overwriting the other's storage; two separate Playwright *contexts* have separate
            # storage and lock managers and would share nothing, which is not this architecture and tests nothing
            # about it. What the architecture DOES support, and what this section verifies, is the transition: Tab
            # A keeps an in-memory binding (actBind()) for account X while shared storage genuinely becomes a
            # second, fully valid account Y -- its own token, its own Bungie id, its own Destiny membership (route()
            # above now answers GetMembershipsForCurrentUser with B2:77 for token T2, never B1:42). This is not a
            # raw acctOwner string poke: Batch B's Y had no matching token and was refused before any request left
            # (a credential mismatch); this Y is genuinely valid under the app's own sign-in and account-resolution
            # path (myAccount / resolveAccount / switchOwner), the same path a real account switch uses.
            # Mocked valid-account testing is not the same thing as two real Bungie accounts signed in sequentially
            # in a real browser, and nothing below claims otherwise (see the scope note printed at the end).
            wctx3 = await wk.new_context(viewport={'width': 1440, 'height': 1000})
            await wctx3.route('**/*', route); await mon(wctx3)
            tabA = await wctx3.new_page()
            await open_page(name='shaders.html', page=tabA)   # X: token T, resolves to B1:42 (route()'s default)
            await tabA.evaluate("localStorage.setItem('homeChars', JSON.stringify(['X-owned-marker']))")   # a seeded ACCOUNT_KEYS value, to confirm Y never inherits it
            await clean(tabA)

            # ---- actLive cuts X's retry off once Y genuinely signs in, mid wait. Read from core.js first: actLive(bind)
            # and the Authorization header read inside bungie() (auth.get().token) run synchronously back to back with
            # no await between them on a single attempt, so there is no token-swap gap within one attempt; the only
            # gap in writeAttempts' loop is the throttle sleep between attempts, and actLive runs again, synchronously,
            # before the next attempt is ever placed. That is what this phase exercises and confirms empirically. ----
            # the second tab is open before the request: opened during the two second wait it could be ready too late, on a slow machine
            tabB = await wctx3.new_page()
            await tabB.goto(BASE + 'shaders.html')
            await tabB.wait_for_function("typeof bungieAction === 'function'")
            W['fail'] = {1: (36, 'Throttled', 2)}
            job = asyncio.ensure_future(tabA.evaluate(SEND, lock2))
            for _ in range(100):
                if n(): break
                await asyncio.sleep(0.05)
            tok_after_first = W['tok'][-1] if W['tok'] else ''
            check('T' in tok_after_first and 'T2' not in tok_after_first, E + " batch C: X's first attempt carried X's own token, not Y's, before Y exists yet (%r)" % tok_after_first)

            gen_before = await tabA.evaluate("acctGen")
            sent_before = n(); signed_in = time.time()
            check(sent_before == 1, E + ' batch C: the second account signs in while the retry is still waiting (%d sent before it): a failure here is this test being late' % sent_before)
            await tabB.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T2', exp: Date.now()+3600e3, bnetId:'B2'}))")   # Y genuinely signs in, while X's retry is still pending
            try:
                await tabA.wait_for_function("acctGen > %d" % gen_before, timeout=5000); gen_bumped = True
            except Exception:
                gen_bumped = False
            check(gen_bumped, E + " batch C: Tab A's own acctGen advances once the real cross-tab auth swap reaches it (the storage listener at core.js:1023 fires accountReset)")
            check(await tabA.evaluate("ticketLive({gen: %d, bnet: 'B1'})" % gen_before) is False, E + " batch C: Tab A's ticket for X is no longer live once Y's token is the current one (checked directly by Bungie id, not only by acctGen -- a second, independent guard)")
            r = await job
            check(n() == 1 and r[0] == 'error' and r[5] is True, E + " batch C: Y genuinely signing in during the throttle wait stops X's retry before it is ever sent (%d requests) %s" % (n(), r[3:4]))
            if n() != 1: print('       sent before Y signed in: %d, in all: %d; each one: seconds from the sign in, end of the made up token: %s' % (sent_before, n(), [('%+.2f' % (t - signed_in), x[-2:]) for t, x in zip(W['at'][-n():], W['tok'][-n():])]), flush=True)

            # ---- Y resolves for real: reload against the new token, run myAccount() against route()'s B2:77 answer.
            # X's seeded account data must not be visible to Y (switchOwner puts it away, it does not leak forward). ----
            await tabB.goto(BASE + 'shaders.html')
            await tabB.wait_for_function("typeof state === 'object' && state.acct && state.acct.membershipId === '77' && acctOwnerNow() === 'B2:77' && gameChangesOn()", timeout=20000)
            check(await tabB.evaluate("localStorage.getItem('homeChars')") is None, E + " batch C: Y's account resolution does not inherit X's seeded account data")

            # ---- Y's own write, under Y's own binding, is actually sent -- and carries Y's own token, never X's or
            # nothing at all. This is the one new risk worth checking for real rather than reasoning about only: a
            # write that silently went out bound to the wrong account's credential would be worse than one refused. ----
            W['fail'] = {}
            rY = await tabB.evaluate(SEND, ['SetLockState', {'state': True, 'itemId': 'K9', 'characterId': 'c1'}, None])
            tokY = W['tok'][-1] if W['tok'] else ''
            check(rY == ['ok'] and 'T2' in tokY and 'T ' not in (tokY + ' '), E + " batch C: Y's own write is sent and carries Y's own token, not X's (%r)" % tokY)

            # ---- Tried first, and reported here rather than discarded: whether X and Y could each send a fresh write
            # to the identical item id once Y is the current identity, to check isolation-by-namespace independent of
            # exclusion. Attempting it shows that question does not arise, for a reason worth recording directly: once
            # Y's sign-in has overwritten the single shared acctOwner/auth pair, a BRAND NEW bungieAction() call on Tab
            # A (the tab that showed X a moment ago) computes its binding fresh from that same shared storage -- there
            # is no separate, tab-local notion of "I am still X" to fall back to. The only X-bound action that can
            # still exist after the swap is one whose bind was captured in memory before it happened (the in-flight
            # retry above, already shown correctly refused); a brand new call, from either tab, binds to Y. This is
            # the concrete form of the architectural finding at the top of this section, and it is what the assertions
            # below actually demonstrate -- not a namespaced two-account race, because there is no second account left
            # in storage for a fresh action to bind to. ----
            await clean(tabA); await clean(tabB); W['fail'] = {}
            bind_tabA_now = await tabA.evaluate("JSON.stringify(actBind())")
            check('"owner":"B2:77"' in bind_tabA_now and '"bnet":"B2"' in bind_tabA_now, E + " batch C: a brand-new action started on Tab A (which showed X a moment ago) binds fresh to Y, the one current shared identity -- there is no surviving tab-local X to bind to (%s)" % bind_tabA_now)
            rA_after = await tabA.evaluate(SEND, lock2)
            tokA_after = W['tok'][-1] if W['tok'] else ''
            check(rA_after == ['ok'] and 'T2' in tokA_after, E + " batch C: that fresh action from Tab A is actually sent, and carries Y's token -- confirmed in practice, not only in the binding snapshot (%r)" % tokA_after)
            await tabA.close(); await tabB.close(); await wctx3.close()
            check(not unexplained(E), E + ' batch C: no page errors beyond refusals a caller received %s' % [str(x) for x in unexplained(E)])
            print("M28 Batch C scope note: every identity above, including Y, is a mocked token and a mocked "
                  "GetMembershipsForCurrentUser answer -- not two real, independently signed-in Bungie accounts. "
                  "This demonstrates the app's own storage, binding and account-resolution logic correctly cuts off "
                  "X's own in-flight retry once Y genuinely signs in, never lets Y inherit X's seeded account data, "
                  "sends Y's own write under Y's own token, and -- the central architectural finding -- leaves no "
                  "surviving tab-local X identity afterward: a brand-new action on either tab binds fresh to Y, "
                  "because acctOwner and auth are each a single shared key for the whole origin. Two independently "
                  "valid identities cannot coexist in one browser context; only sequential replacement is possible, "
                  "and this section demonstrates that transition is handled correctly on both sides of it. It does "
                  "NOT verify Bungie's own server-side behavior, OAuth token exchange, or anything that only two "
                  "real Bungie accounts signed in sequentially in one real browser profile could show. Proposed "
                  "owner-run acceptance for that gap: with Allow In-Game Changes on, sign in as account 1, lock one "
                  "harmless, already-owned, reversible item (e.g. toggle its lock state) and leave the signed-in "
                  "session open; sign in as account 2 in the same browser profile and lock a different harmless "
                  "item of its own; confirm account 1's write-hold notice (if any) and account 2's are never shown "
                  "to the wrong account, then switch back to account 1 and confirm its own state is unchanged. "
                  "Scope: sequential replacement of one mocked identity by another; two simultaneously valid "
                  "identities cannot exist in one origin, so that case is not and cannot be exercised here.")

            ur = [m for m in MON if m.startswith('D2RCMON ur ')]
            er = [m for m in MON if m.startswith('D2RCMON er ')]
            bad, pairs = account(ENGINE, ALLERR, HREC)
            check(not ur, E + ': no unhandledrejection event in any page of this pass %s' % ur[:5])
            check(not er, E + ': no window error event in any page of this pass %s' % er[:5])
            check(not bad, E + ': every page error of every page is one handled refusal, one to one %s' % [str(x) for x in bad])
            PROBES.append('MONITOR %s: %d refusals returned to callers, %d page errors, %d paired one to one, %d unexplained, %d unhandledrejection events, %d window error events' % (ENGINE, len(HREC), len(ALLERR), len(pairs), len(bad), len(ur), len(er)))
            for pr in pairs: PROBES.append('  PAIR %s: page %d, %s' % (ENGINE, pr[0], pr[1]))
            await wk.close()
            # ---- this engine really ran the intended assertions (not a silent skip or a Chromium fallback) ----
            ran = [m for m in CHECKED[n_checks0:]]
            engine_stats[ENGINE] = (len(ran), time.time() - t_engine0)
            check(len(ran) > 0 and all(m.startswith(E) for m in ran), E + ': every assertion of this pass carries its own engine label (%d assertions)' % len(ran))
        counts = {k: v[0] for k, v in engine_stats.items()}
        check(len(set(counts.values())) == 1 and set(counts) == set(ENGINES), 'both engines executed the same number of assertions: %s' % counts)
        for pl in PROBES: print(pl)
        print('engine timing (this file only): ' + ', '.join('%s %d assertions in %.1fs' % (k, v[0], v[1]) for k, v in engine_stats.items()))
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
