# 05M Phase 1 API compatibility pass, on the built cloud site with the real worker, local D1 and a fake Bungie:
#  1. A Postmaster item Bungie cannot hand out through the API (doesPostmasterPullHaveSideEffects) says so, and no
#     path (row, Pull all, All to vault, shared handler) sends a write, holds it or moves anything else for it.
#  2. Issue #175: a later read lifts a write hold on a cloud build; a read that does not show the change does not,
#     and Review then works. Nothing is resent.
#  3. A refusal made before anything was sent is "Not sent", with no hold.
#  4. A confirmed Bungie throttle refusal is retried and succeeds, one upstream dispatch per attempt.
#  5. The Characters lock button leaves the card showing the state that was set.
#  6. Cloud reads carry the response-time instrumentation.
import json, asyncio, subprocess, os
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:500]))
    if not c: errs.append(m)
C1, C2 = '100501', '100502'
PM, VAULT, KIN, ENG = 215593132, 138197802, 1498876634, 375726501
def lite(n, t, it, b, tier=5): return {"displayProperties": {"name": n, "icon": "/i.png"}, "itemType": it, "itemTypeDisplayName": t, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": 3}
LITE = {"900": lite('Distorted Engram', 'Engram', 8, ENG, 6), "111": lite('Eligible', 'Hand Cannon', 3, KIN), "444": lite('Wrapped Relic', 'Hand Cannon', 3, KIN), "222": lite('Stored', 'Hand Cannon', 3, KIN), "333": lite('Carried', 'Hand Cannon', 3, KIN, 2)}
def full(h, side):
    return dict(LITE[h], hash=int(h), doesPostmasterPullHaveSideEffects=side, nonTransferrable=False)
DEFS = {'/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/%s/' % h: full(h, h in ('900', '444')) for h in LITE}
DEFS['/Platform/Destiny2/Manifest/DestinyInventoryBucketDefinition/%d/' % KIN] = {"hash": KIN, "itemCount": 1, "category": 3}
def item(h, iid, bucket, **kw): return dict({"itemHash": h, "itemInstanceId": iid, "bucketHash": bucket, "state": 0, "lockable": True}, **kw)
ITEMS = {'9444': {'itemHash': 444, 'characterId': C1}, '9900': {'itemHash': 900, 'characterId': C1}, '9111': {'itemHash': 111, 'characterId': C1}, '9222': {'itemHash': 222}, '9333': {'itemHash': 333, 'characterId': C1}}
def profile(pm=('9900', '9444', '9111'), lock=(), carried=True):
    ch = {"classType": 1, "light": 2000, "dateLastPlayed": "2026-11-30T00:00:00Z", "raceHash": 1, "emblemPath": "/e.png"}
    inv = [item({'9900': 900, '9444': 444, '9111': 111}[i], i, PM) for i in pm]
    if carried: inv.append(item(333, '9333', KIN, state=1 if '9333' in lock else 0))
    return {"characters": {"data": {C1: dict(ch, characterId=C1), C2: dict(ch, characterId=C2, dateLastPlayed="2026-11-01T00:00:00Z")}},
            "profileInventory": {"data": {"items": [item(222, '9222', VAULT, state=1 if '9222' in lock else 0)]}},
            "characterInventories": {"data": {C1: {"items": inv}, C2: {"items": []}}},
            "characterEquipment": {"data": {C1: {"items": []}, C2: {"items": []}}},
            "itemComponents": {"instances": {"data": {}}}}
CARDS = "JSON.parse(localStorage.getItem('stream')||'[]').filter(e=>e.kind==='txn')"
HOLDS = "Object.keys(localStorage).filter(k=>k.startsWith('writeHold:'))"
WHY = 'In-game retrieval required'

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
    async with pg.expect_navigation(url=lambda u: u.startswith(app + '/index.html'), timeout=20000):
        await pg.click('[data-cldlg="go"]')
    await until(pg, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && localStorage.getItem('acctOwner') === '100:100001'")
    async def open_page(name, ready):
        # a pending change survives navigation (it is meant to): the one a previous scenario left is removed first
        await pg.evaluate("localStorage.removeItem('invLedger')")
        await pg.goto(app + '/' + name)
        await until(pg, ready)
        await until(pg, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn")
        await pg.evaluate("setGameChanges('100:100001', true, 'user')")
        await until(pg, "gameChangesOn('100:100001') === true")
        await pg.wait_for_timeout(500)
    async def reload():
        await pg.wait_for_timeout(1200)
        await pg.click('#btnReload'); await pg.wait_for_timeout(2000)
    async def fresh():
        await pg.evaluate("localStorage.removeItem('invLedger'); localStorage.setItem('stream','[]'); Object.keys(localStorage).filter(k=>k.startsWith('writeHold:')).forEach(k=>localStorage.removeItem(k))")
        del posts[:]

    await open_page('vault.html', "document.querySelector('.vit') !== null")

    # ---- 1. restricted Postmaster item ----
    await fresh()
    # its slot is full (capacity 1): a refusal must not first move the carried weapon out of the way
    out = await pg.evaluate("pullFromPostmaster({id:'9444',hash:444,charId:'100501',name:'Wrapped Relic'}).then(()=>'sent', e=>e.message)")
    check(WHY in out and not posts and not ask('writes'), 'a restricted weapon with a full slot: refused, nothing moved aside, nothing sent', (out, posts))
    r = await pg.evaluate("fetch('/api/session').then(x=>x.json()).then(s => fetch('/api/actions/pullFromPostmaster', {method:'POST', headers:{'Content-Type':'application/json','X-D2RC-CSRF':s.csrf}, body: JSON.stringify({owner:s.owner, opId:'direct0000000000001', characterId:'100501', itemId:'9444', itemReferenceHash:444, stackSize:1})})).then(async x => [x.status, await x.json()])")
    check(r[0] == 403 and r[1].get('error') == 'pull_needs_game' and r[1].get('sent') is False and not ask('writes'), 'the app worker refuses it too, from Bungie\'s own definition, whatever the page does', r)
    del posts[:]
    await pg.click('#btnPM'); await until(pg, "document.querySelectorAll('#pmList .pmrow').length === 3")
    await until(pg, "document.querySelector('#pmList').textContent.includes('%s')" % WHY, 10)
    row = await pg.evaluate("(()=>{const r=[...document.querySelectorAll('#pmList .pmrow')].find(x=>x.textContent.includes('Distorted'));return {text:r.textContent, buttons:[...r.querySelectorAll('button:not([disabled])')].length}})()")
    check(WHY in row['text'] and row['buttons'] == 0, 'the restricted row says in-game retrieval is required and offers no action', row)
    out = await pg.evaluate("pullFromPostmaster({id:'9900',hash:900,charId:'100501',name:'Distorted Engram'}).then(()=>'sent', e=>e.message)")
    check(WHY in out and not posts, 'the shared handler refuses it and sends nothing', (out, posts))
    check(await pg.evaluate(HOLDS) == [], 'and holds nothing')
    for w, h, tag in ((1280, 900, 'desktop'), (390, 844, 'phone')):
        await pg.set_viewport_size({'width': w, 'height': h}); await pg.wait_for_timeout(300)
        fit = await pg.evaluate("(()=>{const p=document.getElementById('pmPanel').getBoundingClientRect(); return [...document.querySelectorAll('#pmList .pmwhy')].map(e=>{const r=e.getBoundingClientRect(); return r.width>0 && r.left>=p.left-1 && r.right<=p.right+1 && e.scrollWidth<=e.clientWidth+1})})()")
        check(len(fit) == 2 and all(fit), tag + ': the reason wraps inside the drawer, unclipped', fit)
        await pg.screenshot(path=os.path.join(HERE, 'out', 'cloud_postmaster_restricted_%s.png' % tag))
    await pg.set_viewport_size({'width': 1280, 'height': 900})
    await pg.click('[data-pmallv="100501"]'); await pg.wait_for_timeout(3000)
    sent = [w['id'] for w in ask('writes')]
    check('9900' not in sent and '9444' not in sent, 'All to vault never touches the restricted item', sent)
    check(sent == ['9333', '9111', '9111'], 'the eligible item was still pulled (after making room once) and vaulted', sent)
    said = await pg.evaluate("document.getElementById('status').textContent + ' ' + [...document.querySelectorAll('.toast')].map(t=>t.textContent).join(' ')")
    check('skipped' in said.lower(), 'the run reports the skipped item', said)

    await pg.click('#pmClose')

    # ---- 4. confirmed throttle refusal, then success ----
    await fresh(); n = len(ask('writes'))
    ask('next write code:36')
    out = await pg.evaluate("setLock({id:'9222',hash:222,charId:null,name:'Stored',loc:'Vault'}, true).then(()=>'ok', e=>e.message)")
    check(out == 'ok' and len(ask('writes')) - n == 1 and len(posts) == 2, 'a throttle refusal is retried once and succeeds (one refused, one sent)', (out, posts))

    # ---- 3. refused before sending ----
    await fresh(); n = len(ask('writes'))
    out = await pg.evaluate("setLock({id:'9999',hash:222,charId:null,name:'Gone',loc:'Vault'}, true).then(()=>'ok', e=>({m:e.message, amb:!!e.ambiguous}))")
    check(out != 'ok' and not out['amb'] and len(ask('writes')) == n, 'a preflight refusal is a definite "not sent"', out)
    check(await pg.evaluate(HOLDS) == [], 'with no hold')
    check((await pg.evaluate(CARDS))[0]['status'] == 'notsent', 'and the card says Not sent', await pg.evaluate(CARDS))

    # ---- 2. issue #175 ----
    await fresh()
    ask('next write network')
    await pg.evaluate("setLock({id:'9222',hash:222,charId:null,name:'Stored',loc:'Vault'}, true).catch(()=>{})")
    check(len(await pg.evaluate(HOLDS)) == 1, 'an ambiguous write holds the item')
    await reload()
    check(len(await pg.evaluate(HOLDS)) == 1, 'a read that does not show the change keeps it blocked')
    await pg.evaluate("window.uiConfirm = async () => false; reviewHold()")
    await pg.wait_for_timeout(500)
    status = await pg.evaluate("document.getElementById('status').textContent")
    check('Refresh first' not in status, 'and Review can now be opened', status)
    ask('profile ' + json.dumps(profile(lock=('9222',))))
    await reload()
    check(len(await pg.evaluate(HOLDS)) == 1, 'a later read showing the change does not lift the hold')
    await pg.evaluate("(async () => { const c = window.uiConfirm; window.uiConfirm = async () => true; await reviewHold(); window.uiConfirm = c; })()")
    check(await pg.evaluate(HOLDS) == [], 'Review does')
    check(len(posts) == 1, 'and nothing was resent', posts)

    # ---- 6. instrumentation ----
    t = await pg.evaluate("bungie('/Destiny2/3/Profile/100001/?components=102,201,205').then(r => [receivedAtOf(r), responseTimeOf(r)])")
    check(bool(t[0]) and t[1] is not None, 'a cloud read has its received time and response time', t)

    # ---- 5. Characters lock button ----
    ask('profile ' + json.dumps(profile(pm=())))
    await open_page('character.html', "document.querySelector('[data-item=\"9333\"]') !== null")
    await fresh()
    await pg.evaluate("document.querySelector('[data-item=\"9333\"]').click()")
    await pg.wait_for_selector('#cPop [data-a="lock"]', timeout=10000)
    await pg.click('#cPop [data-a="lock"]')
    await pg.wait_for_timeout(1500)
    locked = await pg.evaluate("state.full.flatMap(c=>c.items).find(i=>i.id==='9333').locked")
    check(locked is True, 'after Lock the Characters item reads locked', locked)

async def main():
    srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site', '--writes-enabled'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
    def ask(cmd):
        srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
    try:
        line = srv.stdout.readline()
        if not line.startswith('{'):
            check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
        info = json.loads(line); app = info['origin']
        ask('profile ' + json.dumps(profile())); ask('items ' + json.dumps(ITEMS)); ask('definitions ' + json.dumps(DEFS))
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
