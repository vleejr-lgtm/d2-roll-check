# 05M Phase 1: transaction cards on the CLOUD read path. cloud/cloudmode.js replaces core.js bungie(), so the tests
# that run file:// pages never exercised the reconciliation a staging or production page actually uses. Real built
# site, real worker + local D1, fake Bungie (tests/cloud/server.mjs --site --writes-enabled). Covers:
#  1. accepted write: the card says Accepted, no single item read is made; an ordinary refresh verifies it, with the
#     same number of /api/bungie/* requests as a refresh with no open card, and no resend
#  2. ambiguous write: the card keeps what was asked for, a later read showing it says Shown by Bungie, never Verified,
#     and does not lift the hold; the player's Review does (issue #175, docs/05m-verification-evidence.md)
#  3. never verified from: an older read, another membership, a partial profile, a replayed (not newer) or undated answer,
#     a replaced card, one whose starting point proves nothing, or the first leg of a two leg move; never downgraded
#  4. the owner's staging run: Autumn Wind and Better Devils equipped in turn while Bungie answers late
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
        "inventory": {"tierType": 5, "bucketTypeHash": 1498876634}, "classType": 3} for h, n in ((111, 'Carried'), (222, 'Stored'), (333, 'Autumn Wind'), (444, 'Better Devils'))}
def profile(one_at='char', lock2=False, mint=0, worn=None):
    a = {"itemHash": 111, "itemInstanceId": "1009001", "bucketHash": 1498876634}
    b = {"itemHash": 222, "itemInstanceId": "1009002", "bucketHash": 138197802, "state": 1 if lock2 else 0}   # Bungie always sends state
    ch = {"classType": 1, "light": 2000, "dateLastPlayed": "2026-11-30T00:00:00Z", "raceHash": 1, "emblemPath": "/e.png"}
    stored = [b] + ([dict(a, bucketHash=138197802)] if one_at == 'vault' else [])
    pair = {"333": {"itemHash": 333, "itemInstanceId": "1009003", "bucketHash": 1498876634, "state": 0}, "444": {"itemHash": 444, "itemInstanceId": "1009004", "bucketHash": 1498876634, "state": 0}} if worn else {}
    return {"responseMintedTimestamp": "2026-12-21T%02d:%02d:00Z" % (12 if worn else 10, mint), "characters": {"data": {C1: dict(ch, characterId=C1), C2: dict(ch, characterId=C2)}},
            "profileInventory": {"data": {"items": stored}},
            "characterInventories": {"data": {C1: {"items": ([a] if one_at == 'char' else []) + [x for h, x in pair.items() if h != worn]}, C2: {"items": []}}},
            "characterEquipment": {"data": {C1: {"items": [x for h, x in pair.items() if h == worn]}, C2: {"items": []}}},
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
    await until(pg, CARDS + ".some(e=>e.status==='accepted' && e.bungieOp==='SetLockState')")
    await pg.wait_for_timeout(500)
    check(not [u for u in reads if '/api/bungie/item' in u and '307' in u] and (await pg.evaluate(CARDS))[0]['status'] == 'accepted', 'no single item read is made for the card (component 307; the roll card has its own): it has no time and proves nothing', reads)
    check(len(posts) == 1, 'one write was sent', posts)
    ask('profile ' + json.dumps(profile(lock2=True, mint=1)))
    after = await refresh()
    await until(pg, CARDS + ".every(e=>e.status==='verified')")
    check(after == baseline, 'the refresh that verified the card made exactly the requests a refresh makes anyway', (baseline, after))
    check(len(posts) == 1, 'and nothing was resent', posts)

    # ---- 2. ambiguous write ----
    ask('next write network')
    await pg.wait_for_timeout(1500)
    await pg.click('[data-act="lock"][data-id="1009002"]')   # unlock
    await until(pg, CARDS + "[0].status==='unknown' && " + CARDS + "[0].op==='unlock'")
    card = (await pg.evaluate(CARDS))[0]
    check(card.get('bungieOp') == 'SetLockState' and card['body']['state'] is False and card.get('sentAt'), 'an ambiguous outcome keeps what was asked for', card)
    holds = await pg.evaluate(HOLDS)
    check(len(holds) == 1, 'and the item is held', holds)
    ask('profile ' + json.dumps(profile(lock2=True, mint=2)))
    await pg.click('#btnReload'); await pg.wait_for_timeout(2000)
    check((await pg.evaluate(CARDS))[0]['status'] == 'unknown', 'a read that still shows the lock changes nothing on the card')
    ask('profile ' + json.dumps(profile(mint=3)))
    await refresh()
    await until(pg, CARDS + "[0].status==='shown'")
    check(len(posts) == 2, 'the ambiguous write was never resent', posts)
    out = await pg.evaluate("setLock({id:'1009002', hash:222, charId:null, name:'Stored', loc:'Vault'}, true).then(() => 'sent', e => e.message)")
    check(await pg.evaluate(HOLDS) == holds and len(posts) == 2 and 'never confirmed' in out, 'a read showing the unlock does not lift the write hold, and nothing is sent for the item', (out, posts))
    await pg.click('#holdNotice [data-holdreview]'); await pg.wait_for_selector('.uic #uicOk'); await pg.click('#uicOk'); await pg.wait_for_timeout(400)
    check(await pg.evaluate(HOLDS) == [] and len(posts) == 2, 'the player\'s Review does, and sends nothing (issue #175)', posts)

    # ---- 3. never verified from the wrong evidence ----
    res = await pg.evaluate("""(() => {
      const T = m => ({responseMintedTimestamp:'2026-12-21T1' + m + ':00Z'}), M0 = Date.parse('2026-12-21T11:00:00Z');
      const on = {profileInventory:{data:{items:[{itemInstanceId:'7',bucketHash:138197802,state:1}]}}, characterInventories:{data:{}}, characterEquipment:{data:{}}};
      const path = '/Destiny2/3/Profile/100001/?components=102,201,205', out = {};
      const card = (id, extra) => txnCard(null, Object.assign({op:'lock', itemId:id, status:'accepted', ev:'new', mint:M0, bungieOp:'SetLockState', body:{itemId:id, characterId:'100501', state:true}, sentAt:Date.now()-1000}, extra));
      const st = id => JSON.parse(localStorage.getItem('stream')).find(e=>e.txnId===id).status;
      const a = card('7');
      const dated = m => Object.assign(T(m), on);
      reconcileTxns(path, Date.now()-5000, dated('1:01')); out.older = st(a);
      reconcileTxns('/Destiny2/3/Profile/999/?components=102,201,205', Date.now(), dated('1:02')); out.other = st(a);
      try { reconcileTxns(path, Date.now(), Object.assign(T('1:03'), {profileInventory: on.profileInventory})); out.partial = st(a); } catch (e) { out.partial = 'threw'; }
      reconcileTxns(path, Date.now(), on); out.undated = st(a);
      reconcileTxns('/Destiny2/3/Profile/100001/Item/7/?components=307', Date.now(), {item:{data:{state:1}}}); out.single = st(a);
      reconcileTxns(path, Date.now(), dated('1:00')); out.replayed = st(a);
      const b = card('7', {ev:'repeat'}), n = card('7', {ev:'none'}), o = card('7', {status:'replaced'}), u = card('7', {status:'unknown'}), old = card('7', {ev:undefined});
      reconcileTxns(path, Date.now(), dated('1:04')); out.good = st(a); out.repeat = st(b); out.none = st(n); out.replaced = st(o); out.unknown = st(u); out.old = st(old);
      txnCard(a, {status:'accepted'}); out.sticky = st(a);
      return out;
    })()""")
    check(res['older'] == 'accepted', 'a read started before the outcome was known verifies nothing', res)
    check(res['other'] == 'accepted', 'another membership\'s data verifies nothing', res)
    check(res['partial'] == 'accepted', 'a profile without character inventories verifies nothing and does not throw', res)
    check(res['undated'] == 'accepted' and res['single'] == 'accepted', 'an answer without a time, and a single item answer, verify nothing', res)
    check(res['replayed'] == 'accepted', 'an answer no newer than one seen before the write verifies nothing', res)
    check(res['good'] == 'verified' and res['sticky'] == 'verified', 'a newer complete answer verifies, and a late update never takes it back', res)
    check(res['repeat'] == 'accepted' and res['none'] == 'accepted' and res['replaced'] == 'replaced' and res['old'] == 'accepted', 'but not a card it cannot prove: a repeat, no starting point, replaced, or saved by an older version', res)
    check(res['unknown'] == 'shown', 'and an unknown outcome only as Shown by Bungie', res)

    # the first leg of a character to character move, ambiguous: the item then shows in the vault
    await pg.evaluate("localStorage.setItem('stream', '[]')")
    ask('next write network')
    out = await pg.evaluate("""pullTo({id:'1009001', hash:111, charId:'100501', loc:'Character', name:'Carried'}, '100502').then(() => 'ok', e => e.ambiguous ? 'ambiguous' : e.message)""")
    check(out == 'ambiguous', 'the first leg of the move was ambiguous', out)
    ask('profile ' + json.dumps(profile(one_at='vault', mint=5)))
    await refresh()
    card = (await pg.evaluate(CARDS))[0]
    check(card['status'] == 'unknown' and not card.get('bungieOp'), 'arriving in the vault never verifies "move to the other character"', card)
    check(len(posts) == 3, 'three writes in all, one each, none resent', posts)

    # ---- 4. the owner's staging run, Dec 23 2026: Autumn Wind and Better Devils in turn, Bungie answering late ----
    await pg.evaluate("writeHold.clear(); localStorage.setItem('stream', '[]')")
    ask('items ' + json.dumps({'1009003': {'itemHash': 333, 'characterId': C1, 'equipped': True}, '1009004': {'itemHash': 444, 'characterId': C1}}))
    ask('profile ' + json.dumps(profile(mint=10, worn='333')))   # Autumn Wind is worn
    await refresh(); n = len(posts)
    def eq(i, h, name): return pg.evaluate("equipItem({id:'%s', hash:%d, charId:'100501', loc:'Character', name:'%s'}, '100501').then(() => 'sent', e => e.message)" % (i, h, name))
    BD, AW = ('1009004', 444, 'Better Devils'), ('1009003', 333, 'Autumn Wind')
    def worn(i): ask('items ' + json.dumps({'1009003': {'itemHash': 333, 'characterId': C1, 'equipped': i == AW}, '1009004': {'itemHash': 444, 'characterId': C1, 'equipped': i == BD}}))
    said = []
    for k, i in enumerate((BD, AW, BD, AW, BD)):
        said.append(await eq(*i)); worn(i)
        ask('profile ' + json.dumps(profile(mint=11 + k, worn='333'))); await refresh()   # newer each time, still the state from before the first equip
    cards = await pg.evaluate(CARDS)
    check(said == ['sent'] * 5 and len(posts) == n + 5, 'five equips in turn, each sent once', (said, posts[n:]))
    check([c['status'] for c in cards] == ['accepted'] + ['replaced'] * 4, 'late answers with Autumn Wind equipped verify none of its equips: the last card is Accepted, the others Replaced', [(c['name'], c['status'], c.get('ev')) for c in cards])
    ask('profile ' + json.dumps(profile(mint=20, worn='444'))); await pg.wait_for_timeout(5000); await refresh()   # past the app server's short cache
    c = (await pg.evaluate(CARDS))[0]
    check(c['status'] == 'accepted' and c.get('shown') == 1 and c['ev'] == 'repeat', 'once Bungie shows Better Devils its card stays Accepted: it was worn in between, so an older answer looks the same', c)
    check(await pg.evaluate(HOLDS) == [], 'nothing is held: Bungie answered every equip')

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
