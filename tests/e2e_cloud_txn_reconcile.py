# 05M Phase 1: transaction cards on the CLOUD read path. cloud/cloudmode.js replaces core.js bungie(), so the tests
# that run file:// pages never exercised the reconciliation a staging or production page actually uses. Real built
# site, real worker + local D1, fake Bungie (tests/cloud/server.mjs --site --writes-enabled). Covers:
#  1. accepted write, lagging one item read -> Unconfirmed; an ordinary refresh verifies it, with the same
#     number of /api/bungie/* requests as a refresh with no open card, and no resend
#  2. ambiguous write: the card keeps what was asked for, a later read verifies it, the write is never resent and
#     the write hold is NOT lifted (and, documented finding, Review cannot lift it in cloud mode)
#  3. never verified from: an older read, another membership, a partial profile, a replayed (not newer) answer, a
#     superseded card, or the first leg of a two leg move; verified is never downgraded
import json, asyncio, subprocess, os, shutil, tempfile
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:500]))
    if not c: errs.append(m)
C1, C2 = '100501', '100502'
LITE = {str(h): {"displayProperties": {"name": n, "icon": "/i.png"}, "itemType": 3, "itemTypeDisplayName": "Hand Cannon",
        "inventory": {"tierType": 5, "bucketTypeHash": 1498876634}, "classType": 3} for h, n in ((111, 'Carried'), (222, 'Stored'))}
def profile(one_at='char', lock2=False):
    a = {"itemHash": 111, "itemInstanceId": "1009001", "bucketHash": 1498876634}
    b = {"itemHash": 222, "itemInstanceId": "1009002", "bucketHash": 138197802, "state": 1 if lock2 else 0}   # Bungie always sends state
    ch = {"classType": 1, "light": 2000, "dateLastPlayed": "2026-11-30T00:00:00Z", "raceHash": 1, "emblemPath": "/e.png"}
    stored = [b] + ([dict(a, bucketHash=138197802)] if one_at == 'vault' else [])
    return {"characters": {"data": {C1: dict(ch, characterId=C1), C2: dict(ch, characterId=C2)}},
            "profileInventory": {"data": {"items": stored}},
            "characterInventories": {"data": {C1: {"items": [a] if one_at == 'char' else []}, C2: {"items": []}}},
            "characterEquipment": {"data": {C1: {"items": []}, C2: {"items": []}}},
            "itemComponents": {"instances": {"data": {}}}}

async def until(pg, expr, timeout=20):
    for _ in range(int(timeout * 10)):
        try:
            if await pg.evaluate(expr): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    check(False, 'timed out waiting for ' + expr); raise AssertionError(expr)

CARDS = "JSON.parse(localStorage.getItem('stream')||'[]').filter(e=>e.kind==='txn')"
HOLDS = "Object.keys(localStorage).filter(k=>k.startsWith('writeHold:'))"

async def work(pg, app, ask):
    reads, posts = [], []
    def seen(r):
        u = r.url.replace(app, '')
        if u.startswith('/api/bungie/'): reads.append(u)
        if u.startswith('/api/actions/'): posts.append(u)
    pg.on('request', seen)
    await pg.goto(app + '/index.html')
    await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session')
    await pg.evaluate("document.getElementById('btnAuth').click()")
    await pg.wait_for_selector('#clTrusted')
    async with pg.expect_navigation(url=lambda u: u.startswith(app + '/index.html'), timeout=20000):
        await pg.click('[data-cldlg="go"]')
    await until(pg, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && localStorage.getItem('acctOwner') === '100:100001'")
    await pg.goto(app + '/vault.html')
    await until(pg, "document.querySelector('[data-act=\"lock\"][data-id=\"1009002\"]') !== null || document.querySelector('.vit') !== null")
    await pg.evaluate("setGameChanges('100:100001', true, 'user')")
    await until(pg, "gameChangesOn('100:100001') === true")
    await pg.evaluate('render()')

    async def refresh():
        await pg.wait_for_timeout(1500)
        del reads[:]
        await pg.click('#btnReload')
        await pg.wait_for_timeout(2000)
        return sorted(reads)
    baseline = await refresh()
    check(len(baseline) >= 1, 'a refresh reads through the app server', baseline)

    # ---- 1. accepted, lagging confirm read, then an ordinary refresh ----
    del reads[:]
    await pg.click('[data-act="lock"][data-id="1009002"]')
    await until(pg, CARDS + ".some(e=>e.status==='unconfirmed' && e.bungieOp==='SetLockState')")
    item = [u for u in reads if '/api/bungie/item' in u]
    check(any('307' in u for u in item), 'the lock confirmation asks for component 307, where the lock state is', item)
    check(len(posts) == 1, 'one write was sent', posts)
    ask('profile ' + json.dumps(profile(lock2=True)))
    after = await refresh()
    await until(pg, CARDS + ".every(e=>e.status==='verified')")
    check(after == baseline, 'the refresh that verified the card made exactly the requests a refresh makes anyway', (baseline, after))
    check(len(posts) == 1, 'and nothing was resent', posts)

    # ---- 2. ambiguous write ----
    ask('next write network')
    await pg.wait_for_timeout(1500)
    await pg.click('[data-act="lock"][data-id="1009002"]')   # unlock
    await until(pg, CARDS + "[0].status==='unconfirmed' && " + CARDS + "[0].op==='unlock'")
    card = (await pg.evaluate(CARDS))[0]
    check(card.get('bungieOp') == 'SetLockState' and card['body']['state'] is False and card.get('sentAt'), 'an ambiguous outcome keeps what was asked for', card)
    holds = await pg.evaluate(HOLDS)
    check(len(holds) == 1, 'and the item is held', holds)
    await pg.click('#btnReload'); await pg.wait_for_timeout(2000)
    check((await pg.evaluate(CARDS))[0]['status'] == 'unconfirmed', 'a read that still shows the lock does not verify the unlock')
    ask('profile ' + json.dumps(profile()))
    await refresh()
    await until(pg, CARDS + "[0].status==='verified'")
    check(len(posts) == 2, 'the ambiguous write was never resent', posts)
    check(await pg.evaluate(HOLDS) == holds, 'reconciling the card did not lift the write hold (unchanged in this PR)')
    # documented finding: cloud mode never runs releaseHolds(), the only thing that marks a hold reviewable
    await pg.evaluate("reviewHold()")
    status = await pg.evaluate("document.getElementById('status').textContent")
    check('Refresh first' in status and len(await pg.evaluate(HOLDS)) == 1, 'KNOWN LIMITATION: after refreshes, Review still refuses in cloud mode', status)

    # ---- 3. never verified from the wrong evidence ----
    res = await pg.evaluate("""(() => {
      const on = {profileInventory:{data:{items:[{itemInstanceId:'7',bucketHash:138197802,state:1}]}}, characterInventories:{data:{}}, characterEquipment:{data:{}}};
      const path = '/Destiny2/3/Profile/100001/?components=102,201,205', out = {};
      const card = (id, extra) => txnCard(null, Object.assign({op:'lock', itemId:id, status:'unconfirmed', bungieOp:'SetLockState', body:{itemId:id, characterId:'100501', state:true}, sentAt:Date.now()-1000}, extra));
      const st = id => JSON.parse(localStorage.getItem('stream')).find(e=>e.txnId===id).status;
      const a = card('7');
      reconcileTxns(path, Date.now()-5000, on); out.older = st(a);
      reconcileTxns('/Destiny2/3/Profile/999/?components=102,201,205', Date.now(), on); out.other = st(a);
      try { reconcileTxns(path, Date.now(), {profileInventory: on.profileInventory}); out.partial = st(a); } catch (e) { out.partial = 'threw'; }
      reconcileTxns(path, Date.now(), on); out.good = st(a);
      txnCard(a, {status:'unconfirmed'}); out.sticky = st(a);
      const b = card('7', {mint: Date.parse('2026-12-21T10:00:00Z')});
      reconcileTxns(path, Date.now(), Object.assign({responseMintedTimestamp:'2026-12-21T10:00:00Z'}, on)); out.replayed = st(b);
      txnCard(null, {op:'unlock', itemId:'7'});   // a newer operation on the same copy, nothing sent yet
      reconcileTxns(path, Date.now(), Object.assign({responseMintedTimestamp:'2026-12-21T10:01:00Z'}, on)); out.superseded = st(b);
      const c = card('7', {mint: Date.parse('2026-12-21T10:00:00Z')});
      reconcileTxns(path, Date.now(), Object.assign({responseMintedTimestamp:'2026-12-21T10:02:00Z'}, on)); out.newer = st(c);
      return out;
    })()""")
    check(res['older'] == 'unconfirmed', 'a read started before the outcome was known verifies nothing', res)
    check(res['other'] == 'unconfirmed', 'another membership\'s data verifies nothing', res)
    check(res['partial'] == 'unconfirmed', 'a profile without character inventories verifies nothing and does not throw', res)
    check(res['good'] == 'verified' and res['sticky'] == 'verified', 'a good read verifies, and a late lagging update never takes it back', res)
    check(res['replayed'] == 'unconfirmed', 'an answer no newer than one seen before the write verifies nothing', res)
    check(res['superseded'] == 'unconfirmed', 'a card superseded by a newer operation on the copy is never verified', res)
    check(res['newer'] == 'verified', 'a newer answer verifies the current card', res)

    # the first leg of a character to character move, ambiguous: the item then shows in the vault
    await pg.evaluate("localStorage.setItem('stream', '[]')")
    ask('next write network')
    out = await pg.evaluate("""pullTo({id:'1009001', hash:111, charId:'100501', loc:'Character', name:'Carried'}, '100502').then(() => 'ok', e => e.ambiguous ? 'ambiguous' : e.message)""")
    check(out == 'ambiguous', 'the first leg of the move was ambiguous', out)
    ask('profile ' + json.dumps(profile(one_at='vault')))
    await refresh()
    card = (await pg.evaluate(CARDS))[0]
    check(card['status'] == 'unconfirmed' and not card.get('bungieOp'), 'arriving in the vault never verifies "move to the other character"', card)
    check(len(posts) == 3, 'three writes in all, one each, none resent', posts)

async def main():
    srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site', '--writes-enabled'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
    def ask(cmd):
        srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
    try:
        line = srv.stdout.readline()
        if not line.startswith('{'):
            check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
        info = json.loads(line); app = info['origin']
        ask('profile ' + json.dumps(profile()))
        ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}))
        args = ['--host-resolver-rules=MAP www.bungie.net 127.0.0.1:%d, MAP * ~NOTFOUND, EXCLUDE localhost' % info['bungiePort']]
        async with async_playwright() as p:
            b = await p.chromium.launch(args=args)
            try:
                ctx = await b.new_context(ignore_https_errors=True, viewport={'width': 1280, 'height': 900})
                async def bungie(rt):
                    hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
                    u = rt.request.url
                    if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps(LITE), headers=hdr)
                    if '/common/' in u: return await rt.fulfill(body='{}', headers=hdr)
                    return await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {}}), headers=hdr)
                await ctx.route('https://www.bungie.net/Platform/**', bungie)
                await ctx.route('https://www.bungie.net/common/**', bungie)
                await ctx.route('https://raw.githubusercontent.com/**', lambda rt: rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"}))
                pg = await ctx.new_page()
                pageerrors = []
                pg.on('pageerror', lambda e: pageerrors.append(str(e)))
                await work(pg, app, ask)
                check(not pageerrors, 'no page errors', pageerrors[:5])
            finally:
                await b.close()
    finally:
        try: srv.stdin.close(); srv.wait(timeout=20)
        except Exception: srv.kill()

asyncio.run(main())
print('errors', errs)
