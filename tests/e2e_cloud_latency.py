# Phase 0 instrumentation on the built cloud site (real worker, local D1, fake Bungie): each step of an item action is
# timed under its own name, every outcome is counted, nothing that identifies the player or an item is stored, and a
# broken timer changes nothing about an action.
import json, asyncio, subprocess, os
from datetime import datetime, timedelta, timezone
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:600]))
    if not c: errs.append(m)
C1, C2 = '100501', '100502'
VAULT, KIN = 138197802, 1498876634
NAMES = {111: 'Stored', 333: 'Carried', 666: 'NoActions'}
LITE = {str(h): {"displayProperties": {"name": n, "icon": "/i.png"}, "itemType": 3, "itemTypeDisplayName": "Hand Cannon",
        "inventory": {"tierType": 5, "bucketTypeHash": KIN}, "classType": 3} for h, n in NAMES.items()}
DEFS = {'/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/%d/' % h: dict(LITE[str(h)], hash=h, doesPostmasterPullHaveSideEffects=False, nonTransferrable=False, allowActions=h != 666) for h in NAMES}
DEFS['/Platform/Destiny2/Manifest/DestinyInventoryBucketDefinition/%d/' % KIN] = {"hash": KIN, "itemCount": 10, "category": 3}
ITEMS = {'9111': {'itemHash': 111}, '9333': {'itemHash': 333, 'characterId': C1}, '9666': {'itemHash': 666}}
# The fake answers are dated from the clock, never a calendar date: core.js latAdd keeps no age sample older than 31
# days, so a fixed date stops being measured once it is that old. MINT0 + mint seconds keeps the answers' order and
# gaps, and LAST_PLAYED keeps its distance from them; all of them are in the past.
MINT0 = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(days=8)
stamp = lambda t: t.strftime('%Y-%m-%dT%H:%M:%SZ')
LAST_PLAYED = stamp(MINT0 + timedelta(days=7, hours=14))
def profile(mint, locked=False):
    ch = {"classType": 1, "light": 2000, "dateLastPlayed": LAST_PLAYED, "raceHash": 1, "emblemPath": "/e.png"}
    it = lambda h, i, b, **k: dict({"itemHash": h, "itemInstanceId": i, "bucketHash": b, "state": 0, "lockable": True}, **k)
    return {"responseMintedTimestamp": stamp(MINT0 + timedelta(seconds=mint)),
            "characters": {"data": {C1: dict(ch, characterId=C1), C2: dict(ch, characterId=C2)}},
            "profileInventory": {"data": {"items": [it(111, '9111', VAULT, state=1 if locked else 0), it(666, '9666', VAULT)]}},
            "characterInventories": {"data": {C1: {"items": [it(333, '9333', KIN)]}, C2: {"items": []}}},
            "characterEquipment": {"data": {C1: {"items": []}, C2: {"items": []}}},
            "itemComponents": {"instances": {"data": {}}}}
CARDS = "JSON.parse(localStorage.getItem('stream')||'[]').filter(e=>e.kind==='txn')"
V = "document.querySelector('.vit') !== null"
LOCK = "setLock({id:'%s',hash:%d,charId:null,name:'x',loc:'Vault'}, true).then(()=>'ok', e=>e.message)"

async def until(pg, expr, timeout=20):
    for _ in range(int(timeout * 10)):
        try:
            if await pg.evaluate(expr): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    check(False, 'timed out waiting for ' + expr); return False

async def work(pg, app, ask):
    posts = []
    pg.on('request', lambda r: posts.append(r.url.rsplit('/', 1)[-1]) if '/api/actions/' in r.url else None)
    await pg.goto(app + '/index.html')
    await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session')
    await pg.evaluate("document.getElementById('btnAuth').click()")
    await pg.wait_for_selector('#clTrusted')
    async with pg.expect_navigation(url=lambda u: u.startswith(app + '/index.html'), timeout=20000): await pg.click('[data-cldlg="go"]')
    await until(pg, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && localStorage.getItem('acctOwner') === '100:100001'")
    await pg.goto(app + '/vault.html'); await until(pg, V); await until(pg, "D2RC_CLOUD.session.signedIn && !state.scanning")
    await pg.evaluate("setGameChanges('100:100001', true, 'user')"); await until(pg, "gameChangesOn('100:100001') === true")
    await pg.evaluate("opsClear(); localStorage.setItem('stream','[]'); 0")
    reload = "(async()=>{ while (state.scanning) await new Promise(r=>setTimeout(r,100)); await scan({force:true, manual:true}); })()"
    rep = lambda: pg.evaluate("(opsFlush(), opsReport().latency)")

    # a lock that Bungie then shows
    await pg.evaluate(reload)
    o = await pg.evaluate(LOCK % ('9111', 111)); ask('profile ' + json.dumps(profile(20, True)))
    await pg.wait_for_timeout(600); await pg.evaluate(reload); await until(pg, CARDS + "[0].status === 'verified'")
    await pg.wait_for_timeout(400)
    r = await rep(); s, c = r['samples'], r['counts']
    want = ['prep.lock', 'queue.lock', 'ack.lock.ok', 'total.lock.ok', 'render.lock', 'verify.lock', 'verifyreads.lock',
            'server.setLockState.worker', 'server.setLockState.d1', 'server.setLockState.d1n', 'server.setLockState.read', 'server.setLockState.write', 'server.read.worker', 'mintage.complete']
    check(o == 'ok' and all(k in s and s[k]['n'] >= 1 for k in want), 'each step of a lock is recorded on its own', (o, [k for k in want if k not in s]))
    check(c.get('op.lock.ok') == 1 and c.get('write.lock.ok') == 1 and c.get('accepted.lock') == 1 and c.get('verified.lock') == 1, 'and counted: asked, accepted, verified', c)
    check(10 <= s['server.setLockState.d1n']['p50'] <= 11, 'the server reports its database round trips', s['server.setLockState.d1n'])
    check(c.get('mint.complete.newer', 0) >= 1, 'a newer mint time of a complete inventory answer is counted', c)
    ask('profile ' + json.dumps(profile(10))); await pg.evaluate(reload)
    c = (await rep())['counts']
    check(c.get('mint.complete.older', 0) >= 1, 'an older answer is counted as older (and nothing else changes: Phase 0 only looks)', c)
    ask('profile ' + json.dumps(profile(5))); await pg.evaluate("bungie('/Destiny2/3/Profile/100001/?components=200')")
    ask('profile ' + json.dumps(profile(40))); await pg.evaluate("bungie('/Destiny2/3/Profile/100001/?components=200')")
    c2 = (await rep())['counts']
    check(c2.get('mint.partial.newer', 0) == 1 and c2.get('mint.complete.older') == c.get('mint.complete.older') and c2.get('mint.complete.newer') == c.get('mint.complete.newer'),
          'partial answers have their own sequence and never move the complete one', c2)

    # every other ending is counted, not left out
    ask('next write code:1663'); await pg.evaluate(LOCK % ('9111', 111))
    ask('next write network'); await pg.evaluate(LOCK % ('9111', 111))
    await pg.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('writeHold:')).forEach(k=>localStorage.removeItem(k))")
    await pg.evaluate(LOCK % ('9666', 666))
    async def never(rt):
        if rt.request.post_data_json.get('transferToVault') is False: return await rt.fulfill(status=502, body='{"error":"preflight_failed","sent":false}', headers={'content-type': 'application/json'})
        await rt.continue_()
    await pg.route('**/api/actions/transferItem', never)
    await pg.evaluate("pullTo({id:'9333',hash:333,charId:'100501',name:'x',loc:'Hunter'}, '100502').catch(()=>0)")
    await pg.unroute('**/api/actions/transferItem', never)
    r = await rep(); s, c = r['samples'], r['counts']
    check(c.get('op.lock.rejected') == 1 and c.get('op.lock.ambiguous') == 1 and c.get('op.lock.notsent') == 1 and c.get('op.move.partial') == 1, 'rejected, unknown, not sent and partial are each counted', c)
    check(c.get('write.lock.refused') == 1 and c.get('write.lock.ambiguous') == 1 and c.get('write.transfer.ok') == 1, 'and so is each write attempt', c)
    check('total.lock.rejected' in s and 'total.lock.ambiguous' in s and 'ack.lock.refused' in s, 'failures have their own timings', list(s))
    check(not any(k.startswith('op.transfer.') for k in c), 'a leg of a larger move is not counted as a second operation', c)

    # 05M Phase 2A: the app's own refusals are counted apart from Bungie's answers
    # a lock of a copy Bungie does not have: refused by the app server's own item check
    await pg.evaluate(LOCK % ('9999', 111))
    r = await rep(); c = r['counts']
    api = (await pg.evaluate("(opsFlush(), opsReport())"))['api']
    check(c.get('refused.item_not_found') == 1 and c.get('refused.item_not_found.read.not_found') == 1 and c.get('refused.item_not_found.cache.NONE') == 1 and c.get('refused.preflight_failed') == 1,
          'refusals are counted by code, with what the item read answered', {k: v for k, v in c.items() if k.startswith('refused')})
    check(api['action:SetLockState']['n'] == 3 and api['action:SetLockState']['err'] == 1 and api['action:SetLockState']['unk'] == 1 and api['action:TransferItem']['n'] == 1 and api['action:TransferItem']['err'] == 0,
          'and are not among Bungie\'s answers or errors', (api.get('action:SetLockState'), api.get('action:TransferItem')))
    check(c.get('mint.complete.newer.cache.NONE', 0) >= 1 and 'mintage.complete.cache.NONE' in s, 'snapshot order and age are also kept per cache word', [k for k in list(c) + list(s) if 'cache' in k])

    # nothing that identifies anyone or anything
    stored = await pg.evaluate("localStorage.getItem('opsTelemetry') + JSON.stringify(opsReport())")
    bad = [x for x in ('100501', '100502', '100001', '100:100001', '9111', '9333', '9666', 'Stored', 'Carried', 'NoActions', '"111"', 'Bearer', 'opId') if x in stored]
    check(not bad, 'no account, character, item, hash, name or token in what is stored or reported', bad)

    # ---- clearing and account changes start a fresh benchmark ----
    async def held(call, during):
        gate, hit = asyncio.Event(), asyncio.Event()
        async def hold(rt): hit.set(); await gate.wait(); await rt.continue_()
        await pg.route('**/api/actions/setLockState', hold)
        await pg.evaluate("window.__p = (" + call + "); 0"); await asyncio.wait_for(hit.wait(), 15)
        await pg.wait_for_timeout(30); await during(); await pg.wait_for_timeout(30); gate.set()
        o = await pg.evaluate("window.__p"); await pg.unroute('**/api/actions/setLockState', hold); await pg.wait_for_timeout(300)
        return o
    ask('profile ' + json.dumps(profile(30))); await pg.evaluate(reload)
    async def clear(): await pg.evaluate("opsClear(); 0")
    n = len(posts)
    o = await held(LOCK % ('9111', 111), clear)
    r = await rep(); left = [k for k in list(r['samples']) + list(r['counts']) if k.split('.')[0] in ('prep', 'queue', 'ack', 'total', 'render', 'server', 'op', 'write', 'accepted', 'verify', 'verified', 'verifyreads') and not k.startswith('server.read.')]   # a read made after the clear is a new one
    check(o == 'ok' and len(posts) == n + 1 and not left, 'clearing while an action is in flight: it succeeds once and none of its samples enter the new benchmark', left)
    left2 = await pg.evaluate("[latOps.size, latReads.size, latWrote.size, [...latOps.keys()].length, [...latReads.values()]]")
    check(left2[:3] == [0, 0, 0], 'and nothing is left tracked', left2)
    async def switch(): await pg.evaluate("switchOwner('100:999999').then(()=>switchOwner('100:100001'))")
    await pg.evaluate("opsClear(); 0")
    await held(LOCK % ('9111', 111), switch)
    r = await rep()
    check(not any(k.startswith('op.') or k.startswith('total.') for k in list(r['samples']) + list(r['counts'])), 'an account change in mid flight: the old account\'s samples are dropped', r['counts'])
    await pg.evaluate("latAdd('x', 1, Date.now()); latSafe(()=>{ for (let i = 0; i < 900; i++){ latTrack(String(i), {w: Date.now()}); latSeen('c' + i, Date.now()); latWatch('/Destiny2/Actions/Items/SetLockState/', {itemId: String(i)}, Promise.resolve()); } })")
    sizes = await pg.evaluate("[latOps.size, latReads.size, latWrote.size]")
    check(sizes == [100, 200, 100], 'the tracking maps are bounded', sizes)

    # only fixed words are ever stored, and a refusal that began before an account change or a clear is not
    await pg.evaluate("opsClear(); latRefused('boom 9111', 'secret-100501', 'cache;desc=\\'100001\\'', Date.now()); latRefused('item_moved', 'answered', 'cache;desc=HIT, cacheage;dur=2, cachemax;dur=5', Date.now()); latRefused('preflight_failed', 'unavailable', 'cache;desc=MISS', Date.now()); latUnknown('text 100501', Date.now()); 0")
    r = await rep()
    check(r['counts'] == {'refused.unknown': 1, 'refused.item_moved': 1, 'refused.item_moved.read.answered': 1, 'refused.item_moved.cache.HIT': 1, 'refused.preflight_failed': 1, 'refused.preflight_failed.read.unavailable': 1, 'unknown.unknown': 1}
          and r['samples']['refused.cacheage']['n'] == 1, 'keys are built from the allowlist only; an item check that could not be read carries no cache word', (r['counts'], list(r['samples'])))
    stored = await pg.evaluate("localStorage.getItem('opsTelemetry')")
    check(not [x for x in ('boom', 'secret', '9111', '100501', '100001', 'text ') if x in stored], 'and none of the text given to it is stored')
    await pg.evaluate("const before = Date.now() - 1000; opsClear(); switchOwner('100:999999').then(() => switchOwner('100:100001')).then(() => { latRefused('item_moved', 'answered', '', before); latUnknown('csrf', before); })")
    await pg.wait_for_timeout(500)
    check((await rep())['counts'] == {}, 'a refusal from before an account change is not recorded', (await rep())['counts'])

    # a broken refusal counter changes nothing about a refusal
    n, w = len(posts), len(ask('writes'))
    await pg.evaluate("window.__lr = latRefused; latRefused = () => { throw new Error('broken'); }; 0")
    o = await pg.evaluate(LOCK % ('9999', 111))
    check('item check shows something else' in o and len(posts) == n + 1 and len(ask('writes')) == w, 'with the counter throwing, the refusal reads the same and nothing is sent', o)
    await pg.evaluate("latRefused = window.__lr; 0")

    # a broken timer must not change an action
    ask('profile ' + json.dumps(profile(30))); await pg.evaluate(reload); await pg.evaluate("localStorage.setItem('stream','[]')")
    await pg.evaluate("""opsPending = () => { throw new Error('broken'); }; window.requestAnimationFrame = () => { throw new Error('broken'); };
      0""")
    n, w = len(posts), len(ask('writes'))
    o = await pg.evaluate(LOCK % ('9111', 111)); await pg.wait_for_timeout(800)
    check(o == 'ok' and len(posts) == n + 1 and len(ask('writes')) == w + 1, 'with every timer throwing, the lock is sent once and succeeds', (o, len(posts) - n))
    check((await pg.evaluate(CARDS))[0]['status'] in ('unconfirmed', 'verified', 'verifying'), 'and its card goes on as usual', await pg.evaluate(CARDS))

    # each timing call on the operation's own path throwing, one page load each, then the clock failing only later
    async def fresh():
        await pg.goto(app + '/vault.html'); await until(pg, V); await until(pg, "D2RC_CLOUD.session.signedIn && !state.scanning && gameChangesOn('100:100001')")
        await pg.evaluate("opsClear(); localStorage.setItem('stream','[]'); 0")
    for name, fault in (('latWatch', "latWatch = () => { throw new Error('x') }"), ('latMint', "latMint = () => { throw new Error('x') }"),
                        ('latServer', "latServer = () => { throw new Error('x') }"), ('noteResponse and opsNote', "noteResponse = () => { throw new Error('x') }; opsNote = () => { throw new Error('x') }"),
                        ('latKind, latSince and the clock', "latKind = () => { throw new Error('x') }; latSince = () => { throw new Error('x') }; performance.now = () => { throw new Error('x') }"),
                        ('the redraw callback', "window.requestAnimationFrame = cb => { performance.now = () => { throw new Error('x') }; return setTimeout(cb, 0) }")):
        await fresh(); await pg.evaluate(fault + "; 0")
        n, w = len(posts), len(ask('writes'))
        o = await pg.evaluate(LOCK % ('9111', 111)); await pg.wait_for_timeout(500)
        card = (await pg.evaluate(CARDS) or [{}])[0]
        check(o == 'ok' and len(posts) == n + 1 and len(ask('writes')) == w + 1 and card.get('status') in ('accepted', 'verifying', 'unconfirmed', 'verified'),
              'with ' + name + ' throwing: one write, the same result and card', (o, len(posts) - n, card.get('status'), card.get('note')))

    # an answer that leaves the outcome open holds the item, is never sent again, and is not a Bungie error
    HELD = "Object.keys(localStorage).filter(k=>k.startsWith('writeHold:')).map(k=>[k.split('|')[1], JSON.parse(localStorage.getItem(k)).st])"
    CLEARH = "Object.keys(localStorage).filter(k=>k.startsWith('writeHold:')).forEach(k=>localStorage.removeItem(k)); 0"
    TRY = "setLock({id:'9111',hash:111,charId:null,name:'x',loc:'Vault'}, true).then(()=>({ok:1}), e=>({m:e.message, a:!!e.ambiguous, h:!!e.held}))"
    for name, answer, column in (('a refusal with no Bungie code', '{"outcome":"refused","sent":true}', 'unk'), ('a success with no Bungie code', '{"outcome":"ok","sent":true}', 'unk'),
                                 ('a refusal carrying the success code', '{"outcome":"refused","sent":true,"bungie":{"ErrorCode":1}}', 'unk'),
                                 ('no clear answer from Bungie', '{"outcome":"ambiguous","sent":true}', 'unk'), ('no answer from the app server', None, 'net')):
        await pg.evaluate(CLEARH); await fresh()
        async def reply(rt, request=None, a=answer):
            if a is None: return await rt.abort()
            await rt.fulfill(status=200, body=a, headers={'content-type': 'application/json'})
        await pg.route('**/api/actions/setLockState', reply)
        n = len(posts)
        first = await pg.evaluate(TRY); held = await pg.evaluate(HELD); second = await pg.evaluate(TRY); await pg.wait_for_timeout(1200)
        check(first.get('a') and held == [['i:9111', 'unknown']] and second.get('h') and len(posts) == n + 1,
              name + ': unknown, the item is held, and nothing is sent again', (first, held, second, len(posts) - n))
        r = await pg.evaluate("(opsFlush(), opsReport())"); b = r['api']['action:SetLockState']; c = r['latency']['counts']
        check(b['n'] == 1 and b['err'] == 0 and b[column] == 1 and b['unk'] + b['net'] == 1 and c.get('op.lock.ambiguous') == 1 and not any(k.startswith('op.lock.rejected') for k in c),
              name + ': counted apart from Bungie errors, with its timing', (b, c))
        await pg.unroute('**/api/actions/setLockState', reply)
    await pg.evaluate(CLEARH)
    # a count saved before these fields existed still adds up
    old = await pg.evaluate("""(()=>{ opsClear(); const day = new Date().toISOString().slice(0,10); localStorage.setItem('opsTelemetry', JSON.stringify({v:1, perks:{}, days:{[day]:{'action:SetLockState':{n:2,err:1,thr:0,to:0,rt:0,ts:0,ms:[5]}}}}));
      opsNote('action:SetLockState', 7, 'unknown'); opsNote('action:SetLockState', 8, 'transport'); opsFlush(); return opsReport().api['action:SetLockState']; })()""")
    check([old['n'], old['err'], old['unk'], old['net']] == [4, 1, 1, 1], 'a saved bucket without the new fields still adds up', old)

    # 05M Phase 2A: a sign-in refusal signs the page out at once; its count is saved first
    await fresh(); await pg.evaluate("window.__saved = null; addEventListener('d2rc:account', () => { window.__saved = window.__saved || localStorage.getItem('opsTelemetry'); }); 0")
    async def expired(rt): await rt.fulfill(status=401, body='{"error":"reauth_required","sent":false}', headers={'content-type': 'application/json'})
    await pg.route('**/api/actions/setLockState', expired)
    await pg.evaluate(LOCK % ('9111', 111))
    await until(pg, "window.__saved !== null", 15)
    check('refused.reauth_required' in (await pg.evaluate("window.__saved") or ''), 'a refusal that signs the page out is still counted')
    await pg.unroute('**/api/actions/setLockState', expired)

async def main():
    srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site', '--writes-enabled'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=os.path.dirname(HERE))
    def ask(cmd):
        srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
    try:
        line = srv.stdout.readline()
        if not line.startswith('{'):
            check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
        info = json.loads(line); app = info['origin']
        ask('profile ' + json.dumps(profile(10))); ask('items ' + json.dumps(ITEMS)); ask('definitions ' + json.dumps(DEFS))
        ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}))
        args = ['--host-resolver-rules=MAP www.bungie.net 127.0.0.1:%d, MAP * ~NOTFOUND, EXCLUDE localhost' % info['bungiePort']]
        async with async_playwright() as p:
            b = await p.chromium.launch(args=args)
            try:
                ctx = await b.new_context(ignore_https_errors=True, viewport={'width': 1280, 'height': 900})
                async def bnet(rt):
                    hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
                    u = rt.request.url
                    if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps(LITE), headers=hdr)
                    if '/common/' in u: return await rt.fulfill(body='{}', headers=hdr)
                    return await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {}}), headers=hdr)
                await ctx.route('https://www.bungie.net/Platform/**', bnet)
                await ctx.route('https://www.bungie.net/common/**', bnet)
                await ctx.route('https://raw.githubusercontent.com/**', lambda rt: rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"}))
                pg = await ctx.new_page()
                pageerrors = []
                pg.on('pageerror', lambda e: pageerrors.append(str(e)))
                try: await work(pg, app, ask)
                except Exception as e: check(False, 'run stopped', e)
                check(not pageerrors, 'no page errors', pageerrors[:5])
            finally:
                await b.close()
    finally:
        try: srv.stdin.close(); srv.wait(timeout=20)
        except Exception: srv.kill()

asyncio.run(main())
print('errors', errs)
