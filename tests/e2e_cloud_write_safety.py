# 05M Phase 1 write safety, on the built cloud site with the real worker, local D1 and a fake Bungie:
#  A. eligibility is established before anything moves: an unreadable definition or allowActions false sends nothing,
#     not even the Make room move, from any entry point, and the worker refuses all four writes itself
#  B. an account switch or changes turned off during an asynchronous check or Make room sends nothing, and leaves no
#     card under another account
#  C. "Not sent" only when nothing reached Bungie; anything after a completed step is "Partly done"
#  D. a cannotEquipReason read somewhere else does not block equipping after a move
#  E. write holds: replayed, older and other account reads, reload and a second tab
#  F. one dispatch for a double call
#  G. character to character: Make room on the target finishes, confirmed, before the requested item moves at all;
#     a failed or unknown Make room moves nothing else, and a bulk run stops at the first unknown outcome
import json, asyncio, subprocess, os
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:500]))
    if not c: errs.append(m)
C1, C2 = '100501', '100502'
PM, VAULT, KIN = 215593132, 138197802, 1498876634
NAMES = {111: 'Eligible', 222: 'Stored', 333: 'Carried', 444: 'OnTarget', 555: 'Unreadable', 666: 'NoActions', 777: 'PmNoMove', 888: 'Gated'}
LITE = {str(h): {"displayProperties": {"name": n, "icon": "/i.png"}, "itemType": 3, "itemTypeDisplayName": "Hand Cannon",
        "inventory": {"tierType": 2 if h in (333, 444) else 5, "bucketTypeHash": KIN}, "classType": 3} for h, n in NAMES.items()}
DEFS = {'/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/%d/' % h: dict(LITE[str(h)], hash=h, doesPostmasterPullHaveSideEffects=False,
        nonTransferrable=h == 777, allowActions=h != 666) for h in NAMES}
DEFS['/Platform/Destiny2/Manifest/DestinyInventoryBucketDefinition/%d/' % KIN] = {"hash": KIN, "itemCount": 1, "category": 3}
ITEMS = {'9111': {'itemHash': 111, 'characterId': C1}, '9222': {'itemHash': 222}, '9333': {'itemHash': 333, 'characterId': C1},
         '9555': {'itemHash': 555}, '9666': {'itemHash': 666}, '9777': {'itemHash': 777, 'characterId': C1}, '9888': {'itemHash': 888}}
def item(h, iid, bucket, **kw): return dict({"itemHash": h, "itemInstanceId": iid, "bucketHash": bucket, "state": 0, "lockable": True}, **kw)
def profile(lock=(), mint=None, instances=None, full_target=False, locked_target=False):
    ch = {"classType": 1, "light": 2000, "dateLastPlayed": "2026-11-30T00:00:00Z", "raceHash": 1, "emblemPath": "/e.png"}
    st = lambda i: 1 if i in lock else 0
    p = {"characters": {"data": {C1: dict(ch, characterId=C1), C2: dict(ch, characterId=C2, dateLastPlayed="2026-11-01T00:00:00Z")}},
         "profileInventory": {"data": {"items": [item(222, '9222', VAULT, state=st('9222')), item(555, '9555', VAULT), item(666, '9666', VAULT), item(888, '9888', VAULT)]}},
         "characterInventories": {"data": {C1: {"items": [item(111, '9111', PM), item(777, '9777', PM), item(333, '9333', KIN, state=st('9333'))]}, C2: {"items": []}}},
         "characterEquipment": {"data": {C1: {"items": []}, C2: {"items": []}}},
         "itemComponents": {"instances": {"data": instances or {}}}}
    if mint: p['responseMintedTimestamp'] = mint
    if full_target:   # the other character's only kinetic slot is taken, and there are two items to send there
        inv = p['characterInventories']['data']
        inv[C2]['items'] = [item(444, '9444', KIN, state=1 if locked_target else 0)]
        inv[C1]['items'] = [x for x in inv[C1]['items'] if x['itemInstanceId'] in ('9111', '9333')] + [item(222, '9222', KIN)]
        p['profileInventory']['data']['items'] = [item(888, '9888', VAULT)]
    return p
CARDS = "JSON.parse(localStorage.getItem('stream')||'[]').filter(e=>e.kind==='txn')"
HOLDS = "Object.keys(localStorage).filter(k=>k.startsWith('writeHold:'))"
V = "document.querySelector('.vit') !== null"
OK = ".then(()=>'sent', e=>({m:e.message, amb:!!e.ambiguous}))"
def move(iid, h, target=C1): return "transfer({id:'%s',hash:%d,charId:null,name:'%s',loc:'Vault'}, false, '%s')" % (iid, h, NAMES[h], target) + OK

async def until(pg, expr, timeout=20):
    for _ in range(int(timeout * 10)):
        try:
            if await pg.evaluate(expr): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    check(False, 'timed out waiting for ' + expr); return False

async def work(pg, app, ask):
    await pg.goto(app + '/index.html')
    await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session')
    await pg.evaluate("document.getElementById('btnAuth').click()")
    await pg.wait_for_selector('#clTrusted')
    async with pg.expect_navigation(url=lambda u: u.startswith(app + '/index.html'), timeout=20000): await pg.click('[data-cldlg="go"]')
    await until(pg, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && localStorage.getItem('acctOwner') === '100:100001'")
    async def open_page(name='vault.html', ready=V):
        # a pending change survives navigation (it is meant to): the one a previous scenario left is removed first
        await pg.evaluate("localStorage.removeItem('invLedger')")
        await pg.goto(app + '/' + name); await until(pg, ready)
        await until(pg, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn")
        await pg.evaluate("setGameChanges('100:100001', true, 'user')"); await until(pg, "gameChangesOn('100:100001') === true"); await pg.wait_for_timeout(400)
        await pg.evaluate("localStorage.setItem('stream','[]'); Object.keys(localStorage).filter(k=>k.startsWith('writeHold:')).forEach(k=>localStorage.removeItem(k)); 0")
        new()
    seen = [0]
    def new():
        w = ask('writes'); r = w[seen[0]:]; seen[0] = len(w); return [(x['op'], x['id']) for x in r]
    async def last():
        c = await pg.evaluate(CARDS); return c[0] if c else {}
    DEF = '**/api/public/definition?*hash=%d'
    async def broken(rt): await rt.fulfill(status=503, body='{"error":"x"}', headers={'content-type': 'application/json'})
    async def forget(h): await pg.evaluate("(async()=>{ ruleMem.delete(%d); entMem.delete('DestinyInventoryItemDefinition:%d'); await cacheSet('ent:DestinyInventoryItemDefinition/%d', null); })()" % (h, h, h))
    # holds the page's own rule lookup for one item, so something can change while an operation is waiting on it
    async def gated(h, call, act):
        await pg.evaluate("""(h => { const real = itemRules; window.__hit = false; const gate = new Promise(r => window.__open = r);
          itemRules = async x => { if (+x === h){ window.__hit = true; await gate; } return real(x); }; })(%d)""" % h)
        await pg.evaluate("window.__p = (" + call + "); 0")
        check(await until(pg, 'window.__hit'), 'the check of item %d was reached' % h)
        await pg.evaluate(act); await pg.evaluate("window.__open()")
        return await pg.evaluate("window.__p")
    SWITCH = "(async()=>{ localStorage.setItem('auth', JSON.stringify({token:'cloud-session',exp:Date.now()+36e5,bnetId:'200',cloud:1})); await switchOwner('200:200001'); })()"
    BACK = "(async()=>{ localStorage.setItem('auth', JSON.stringify({token:'cloud-session',exp:Date.now()+36e5,bnetId:'100',cloud:1})); await switchOwner('100:100001'); })()"

    # ---- A. eligibility before anything moves ----
    await open_page()
    await pg.route(DEF % 555, broken)
    o = await pg.evaluate(move('9555', 555)); w = new()
    check(o != 'sent' and not w, 'A: unreadable definition: nothing is sent, not even the Make room move', (o, w))
    await pg.unroute(DEF % 555, broken)
    await pg.route(DEF % 333, broken); await forget(333)
    o = await pg.evaluate(move('9222', 222)); w = new()
    check(o != 'sent' and not w, 'A: a Make room candidate whose definition cannot be read is not moved', (o, w))
    await pg.unroute(DEF % 333, broken)
    await open_page()
    o = await pg.evaluate(move('9666', 666)); w = new()
    check(o != 'sent' and not w and 'does not allow' in o['m'], 'A: allowActions false: refused before Make room, nothing sent', (o, w))
    o = await pg.evaluate("setLock({id:'9666',hash:666,charId:null,name:'NoActions',loc:'Vault'}, true)" + OK); w = new()
    check(o != 'sent' and not w, 'A: allowActions false: no lock', (o, w))
    o = await pg.evaluate("equipItem({id:'9666',hash:666,name:'NoActions',loc:'Vault'}, '100501')" + OK); w = new()
    check(o != 'sent' and not w, 'A: allowActions false: no equip', (o, w))
    r = await pg.evaluate("""(async()=>{ const s = await (await fetch('/api/session')).json(), out = [];
      const ops = { transferItem: {itemReferenceHash:666, stackSize:1, transferToVault:false}, equipItem: {}, setLockState: {state:true}, pullFromPostmaster: {itemReferenceHash:666, stackSize:1} };
      let n = 0;
      for (const [op, extra] of Object.entries(ops)){
        const x = await fetch('/api/actions/' + op, { method:'POST', headers:{'Content-Type':'application/json','X-D2RC-CSRF':s.csrf},
          body: JSON.stringify(Object.assign({ owner:s.owner, opId:'direct000000000000' + (n++), characterId:'100501', itemId:'9666' }, extra)) });
        out.push([op, x.status, await x.json()]);
      }
      return out; })()""")
    check(all(x[1] == 403 and x[2].get('error') == 'actions_not_allowed' and x[2].get('sent') is False for x in r) and not new(),
          'A: the worker refuses all four writes for an allowActions false item from its own definition read', r)
    o = await pg.evaluate("pullTo({id:'9777',hash:777,charId:'100501',postmaster:true,name:'PmNoMove',loc:'Postmaster'}, null)" + OK); w = new()
    check(o != 'sent' and not w, 'A: Postmaster to vault of a non transferable item is refused before the pull', (o, w))
    await pg.evaluate("""(async()=>{ state.gear.set('9777',{id:'9777',hash:777,charId:'100501',postmaster:true,name:'PmNoMove',kind:'weapons',loc:'Postmaster'});
      const d=document.createElement('div'); d.className='rp-move'; d.innerHTML='<button data-rmove="9777|vault">v</button>'; document.body.appendChild(d); d.firstChild.click(); })()""")
    await pg.wait_for_timeout(4000); w = new()
    check(not w, 'A: the roll card Vault button does not pull it either', w)

    # ---- B. account and authorization after every wait ----
    await open_page()
    o = await gated(888, move('9888', 888), SWITCH); w = new()
    cards = await pg.evaluate(CARDS)
    check(o != 'sent' and not w, 'B: account switch during the eligibility check: nothing is sent', (o, w))
    check(not any(c.get('name') == 'Gated' for c in cards), 'B: and no card appears under the other account', cards)
    await pg.evaluate(BACK)
    await open_page()
    await pg.evaluate("itemRules(222)")
    o = await gated(333, move('9222', 222), SWITCH); w = new()
    cards = await pg.evaluate(CARDS)
    check(o != 'sent' and not w, 'B: account switch during Make room: nothing is sent', (o, w))
    check(not cards, 'B: and the first account\'s card is not in the other account\'s Activity', cards)
    await pg.evaluate(BACK)
    await open_page()
    await pg.evaluate("itemRules(222)")
    o = await gated(333, move('9222', 222), "D2RC_CLOUD.session.consentOn = false; 0"); w = new()
    c = await last()
    check(o != 'sent' and not w, 'B: changes turned off during Make room: nothing is sent', (o, w))
    check(c.get('status') == 'notsent', 'B: and the card says Not sent, not Rejected', c)

    # ---- C. Not sent only when nothing reached Bungie ----
    async def refuse_leg(to_vault):
        async def h(rt):
            if rt.request.post_data_json.get('transferToVault') is to_vault:
                return await rt.fulfill(status=502, body='{"error":"preflight_failed","sent":false}', headers={'content-type': 'application/json'})
            await rt.continue_()
        await pg.route('**/api/actions/transferItem', h); return h
    await open_page()
    h = await refuse_leg(False)
    o = await pg.evaluate(move('9222', 222)); w = new(); c = await last()
    check(w == [('TransferItem', '9333')] and c.get('status') == 'partial', 'C: Make room landed, the move was refused unsent: Partly done', (w, c))
    check('nothing was sent' not in (c.get('note') or '').lower() and 'vault' in (c.get('note') or ''), 'C: and the note says what did happen', c)
    await pg.unroute('**/api/actions/transferItem', h)
    await open_page()
    h = await refuse_leg(False)
    o = await pg.evaluate("pullTo({id:'9111',hash:111,charId:'100501',postmaster:true,name:'Eligible',loc:'Postmaster'}, '100502')" + OK); w = new(); c = await last()
    check(('PullFromPostmaster', '9111') in w and c.get('status') == 'partial', 'C: Postmaster pull landed, a later step refused unsent: Partly done', (w, c))
    check(o != 'sent' and 'nothing was sent' not in o['m'].lower() and 'Postmaster' in o['m'], 'C: the message shown says the same', o)
    await pg.unroute('**/api/actions/transferItem', h)
    await open_page()
    h = await refuse_leg(False)
    o = await pg.evaluate("pullTo({id:'9333',hash:333,charId:'100501',name:'Carried',loc:'Hunter'}, '100502')" + OK); w = new(); c = await last()
    check(w == [('TransferItem', '9333')] and c.get('status') == 'partial' and 'vault' in c.get('note', ''), 'C: vault leg landed, the last leg refused: Partly done, in the vault', (w, c))
    await pg.unroute('**/api/actions/transferItem', h)
    await open_page()
    h = await refuse_leg(True)
    o = await pg.evaluate("transfer({id:'9333',hash:333,charId:'100501',name:'Carried',loc:'Hunter'}, true, '100501')" + OK); w = new(); c = await last()
    check(not w and c.get('status') == 'notsent', 'C: control: refused with nothing done before it is Not sent', (w, c))
    await pg.unroute('**/api/actions/transferItem', h)
    await open_page()
    ask('next write code:36')
    async def off_after(rt):
        resp = await rt.fetch(); await pg.evaluate("D2RC_CLOUD.session.consentOn = false; 0"); await rt.fulfill(response=resp)
    await pg.route('**/api/actions/setLockState', off_after)
    o = await pg.evaluate("setLock({id:'9222',hash:222,charId:null,name:'Stored',loc:'Vault'}, true)" + OK); c = await last(); new()
    check(c.get('status') == 'rejected', 'C: Bungie refused once and the retry was stopped: it reached Bungie, so never "Not sent"', (o, c))
    await pg.unroute('**/api/actions/setLockState', off_after)

    # ---- F. one dispatch for a double call ----
    await open_page()
    o = await pg.evaluate("Promise.all([1,2].map(()=>transfer({id:'9333',hash:333,charId:'100501',name:'Carried',loc:'Hunter'}, true, '100501')" + OK + "))"); w = new()
    check(len(w) == 1, 'F: a double call sends one write', (o, w))

    # ---- D. equip eligibility is per location ----
    ask('profile ' + json.dumps(profile(instances={'9222': {'canEquip': False, 'cannotEquipReason': 4}, '9333': {'canEquip': False, 'cannotEquipReason': 8}})))
    await open_page('character.html', "document.querySelector('[data-item=\"9333\"]') !== null")
    async def moved(rt):   # the fake Bungie does not move items itself
        resp = await rt.fetch()
        if rt.request.post_data_json.get('itemId') == '9222': ask('items ' + json.dumps({'9222': {'itemHash': 222, 'characterId': C1}}))
        await rt.fulfill(response=resp)
    await pg.route('**/api/actions/transferItem', moved)
    o = await pg.evaluate("moveItem(state.vault.find(i=>i.id==='9222'), '100501', true).then(()=>'equipped', e=>e.message)"); w = new()
    check(('EquipItem', '9222') in w, 'D: a reason read in the vault does not block equipping after the move', (o, w))
    await pg.unroute('**/api/actions/transferItem', moved); ask('items ' + json.dumps({'9222': {'itemHash': 222}}))
    o = await pg.evaluate("equipItem(state.full.flatMap(c=>c.items).find(i=>i.id==='9333'), '100501')" + OK); w = new()
    check(o != 'sent' and not w, 'D: a reason read on that character still blocks, unsent', (o, w))

    # ---- E. write holds ----
    ask('profile ' + json.dumps(profile(mint='2026-12-21T10:00:00Z'))); await open_page()
    LOCK = "setLock({id:'9222',hash:222,charId:null,name:'Stored',loc:'Vault'}, true)"
    READ = "bungie('/Destiny2/3/Profile/100001/?components=102,201,205').then(()=>%s)" % HOLDS
    ask('next write network'); await pg.evaluate(LOCK + ".catch(()=>0)")
    await pg.evaluate("localStorage.setItem('writeHold:200:200001|i:9222', localStorage.getItem('writeHold:100:100001|i:9222')); 0")
    REVIEWABLE = HOLDS + ".filter(k=>JSON.parse(localStorage.getItem(k)).read)"   # what Review is unlocked for
    REVIEW = "(async () => { const c = window.uiConfirm; window.uiConfirm = async () => true; await reviewHold(); window.uiConfirm = c; })()"
    ask('profile ' + json.dumps(profile(lock=('9222',), mint='2026-12-21T10:00:00Z'))); h = await pg.evaluate(READ)
    check(len(h) == 2 and await pg.evaluate(REVIEWABLE) == [], 'E: a replayed answer (no newer mint) lifts nothing and unlocks no Review', h)
    ask('profile ' + json.dumps(profile(lock=('9222',), mint='2026-12-21T10:01:00Z'))); h = await pg.evaluate(READ)
    check(len(h) == 2 and await pg.evaluate(REVIEWABLE) == ['writeHold:100:100001|i:9222'], 'E: a fresh answer showing the change lifts nothing; it unlocks Review for this account\'s item only', h)
    await pg.evaluate(REVIEW); h = await pg.evaluate(HOLDS)
    check(h == ['writeHold:200:200001|i:9222'], 'E: Review lifts it, and only this account\'s', h)
    ask('profile ' + json.dumps(profile(mint='2026-12-21T10:02:00Z'))); await open_page()
    ask('next write network'); await pg.evaluate(LOCK + ".catch(()=>0)")
    tab = await pg.context.new_page(); await tab.goto(app + '/vault.html'); await until(tab, V); await tab.wait_for_timeout(800)
    k = await tab.evaluate(HOLDS)
    shown = await tab.evaluate("!!document.getElementById('holdNotice') && !document.getElementById('holdNotice').hidden")
    out = await tab.evaluate(LOCK + OK)
    check(len(k) == 1 and shown and out != 'sent' and 'never confirmed' in out['m'], 'E: after a reload, a second tab sees the hold and sends nothing', (k, shown, out))
    ask('profile ' + json.dumps(profile(lock=('9222',), mint='2026-12-21T10:03:00Z'))); await tab.evaluate(READ); await pg.wait_for_timeout(500)
    check(len(await pg.evaluate(HOLDS)) == 1 and not await pg.evaluate("document.getElementById('holdNotice').hidden"), 'E: a read in one tab lifts it in neither')
    await tab.evaluate(REVIEW); await pg.wait_for_timeout(500)
    check(await pg.evaluate(HOLDS) == [] and await pg.evaluate("document.getElementById('holdNotice').hidden"), 'E: Review in one tab clears the hold and its notice in the other')
    await tab.close()

    # ---- G. Make room on the target first ----
    ask('items ' + json.dumps({'9444': {'itemHash': 444, 'characterId': C2}, '9222': {'itemHash': 222, 'characterId': C1}}))
    ask('profile ' + json.dumps(profile(full_target=True)))
    sent = []
    pg.on('request', lambda r: sent.append((r.post_data_json.get('itemId'), r.url.rsplit('/', 1)[-1], r.post_data_json.get('transferToVault'))) if '/api/actions/' in r.url else None)
    async def target_page():
        await open_page(); del sent[:]
    MV = "pullTo({id:'9333',hash:333,charId:'100501',name:'Carried',loc:'Hunter'}, '100502')" + OK
    async def left(rt):   # the fake Bungie does not move items itself: after the first leg the item is in the vault
        resp = await rt.fetch(); d = rt.request.post_data_json
        if d.get('itemId') == '9333' and d.get('transferToVault'): ask('items ' + json.dumps({'9333': {'itemHash': 333}}))
        await rt.fulfill(response=resp)
    await target_page(); await pg.route('**/api/actions/transferItem', left)
    o = await pg.evaluate(MV); new()
    check(o == 'sent' and [x[0] for x in sent] == ['9444', '9333', '9333'] and [x[2] for x in sent] == [True, True, False],
          'G: Make room first, then the item to the vault, then to the other character', (o, sent))
    await pg.unroute('**/api/actions/transferItem', left); ask('items ' + json.dumps({'9333': {'itemHash': 333, 'characterId': C1}}))

    await target_page(); ask('next write network')
    o = await pg.evaluate(MV); new(); c = await last()
    check(o != 'sent' and o['amb'] and [x[0] for x in sent] == ['9444'], 'G: unknown Make room outcome: the requested item is never sent', (o, sent))
    check(c.get('status') == 'unknown' and not c.get('bungieOp'), 'G: the card is Outcome unknown, never Not sent or Partly done, and nothing later can verify it', c)
    check(len(await pg.evaluate(HOLDS)) == 1 and (await pg.evaluate(HOLDS))[0].endswith('|i:9444'), 'G: and the item Make room touched is the one held', await pg.evaluate(HOLDS))

    async def never(rt):
        if rt.request.post_data_json.get('itemId') == '9333': return await rt.fulfill(status=502, body='{"error":"preflight_failed","sent":false}', headers={'content-type': 'application/json'})
        await rt.continue_()
    await target_page(); await pg.route('**/api/actions/transferItem', never); ask('next write network')
    o = await pg.evaluate(MV); new(); c = await last()
    check(c.get('status') == 'unknown' and [x[0] for x in sent] == ['9444'], 'G: an unknown Make room is never hidden by what a later step would have said', (c, sent))
    await pg.unroute('**/api/actions/transferItem', never)

    await target_page(); ask('next write code:1663')
    o = await pg.evaluate(MV); new(); c = await last()
    check(o != 'sent' and [x[0] for x in sent] == ['9444'] and c.get('status') == 'rejected', 'G: Make room refused by Bungie: the requested item does not move', (o, c, sent))

    ask('profile ' + json.dumps(profile(full_target=True, locked_target=True))); await target_page()
    o = await pg.evaluate(MV); w = new(); c = await last()
    check(o != 'sent' and not sent and not w and c.get('status') == 'notsent', 'G: a full target of locked items: nothing is sent at all', (o, c, sent))
    ask('profile ' + json.dumps(profile(full_target=True)))

    await target_page(); ask('next write network')
    o = await pg.evaluate("pullTo({id:'9111',hash:111,charId:'100501',postmaster:true,name:'Eligible',loc:'Postmaster'}, '100502')" + OK); new()
    check(o != 'sent' and [x[0] for x in sent] == ['9444'], 'G: from the Postmaster too: an unknown Make room stops before the pull', (o, sent))

    await open_page('index.html#weapons', "typeof state === 'object' && !state.scanning && (state.chars || []).length === 2 && state.items.length >= 3")
    del sent[:]
    await pg.evaluate("document.getElementById('charSel').value = '100502'; state.picked = new Set(['9333','9222']); 0")
    ask('next write network')
    await pg.evaluate("document.getElementById('bulkPull').onclick()"); await pg.wait_for_timeout(1500); new()
    status = await pg.evaluate("document.getElementById('status').textContent")
    check([x[0] for x in sent] == ['9444'], 'G: a bulk Pull stops at the first unknown outcome: the second item is not touched', sent)
    check('did not confirm' in status, 'G: and the run says so', status)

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
                await ctx.route('https://raw.githubusercontent.com/**', lambda rt: rt.fulfill(status=200, body='dimwishlist:item=1&perks=2\n', headers={"access-control-allow-origin": "*"}))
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
