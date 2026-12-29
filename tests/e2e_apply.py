"""Apply god perks for this weapon (PR 3): node unit suite (tests/apply_tests.js), then the My Weapons detail view with a
mocked, stateful Bungie: preview from the scan with no calls, Review reads the exact copy, Apply re-reads it, sends one
InsertSocketPlugFree at a time and reads back after each, duplicate clicks, already optimal, restore, stale state, other
account, partial failure and retry, read back mismatch, unavailable plug, rate limit, network error, vault copy, signed
out, public Lookup, mobile. Fixtures only: no live Bungie call is made."""
import json, asyncio, subprocess, time, copy
from playwright.async_api import async_playwright
import _paths
OPEN_DRAWERS = "new MutationObserver(() => document.querySelectorAll('details.drawer:not([open]), details.tagpop:not([open])').forEach(d => d.open = true)).observe(document, { subtree: true, childList: true });"

H=3001598094
BAR,MAG,FT,RS,REC,OFA,ARROW2,ALLOY,OUT,RAM=839105230,2420895100,1354429876,3966416502,11,12,555001,1561002382,15,16
names={BAR:"Arrowhead Brake",MAG:"Appended Mag",FT:"Fourth Time's the Charm",RS:"Rolling Storm",REC:"Reconstruction",OFA:"One for All",ARROW2:"Fluted Barrel",ALLOY:"Alloy Magazine",13:"Tier 5: Handling",14:"Tier 1: Stability",900:"Rapid-Fire Frame",OUT:"Outlaw",RAM:"Rampage"}
types={BAR:"Barrel",ARROW2:"Barrel",MAG:"Magazine",ALLOY:"Magazine",13:"Masterwork",14:"Masterwork",900:"Intrinsic"}
STAB,HAND,RPM=155624089,943549884,4284893193
lite={str(H):{"displayProperties":{"name":"21% Delirium","icon":"/x.png"},"itemTypeDisplayName":"Machine Gun","itemType":3,"inventory":{"tierType":5}}}
full={}
for h,n in names.items():
  lite[str(h)]={"displayProperties":{"name":n,"icon":"/p.png"},"itemTypeDisplayName":types.get(h,"Trait"),"itemType":19}
  full[h]={"hash":h,"displayProperties":{"name":n,"icon":"/p.png","description":n+" description."},"itemTypeDisplayName":types.get(h,"Trait"),"investmentStats":[]}
full[H]={"hash":H,"displayProperties":{"name":"21% Delirium","icon":"/x.png"},"itemTypeDisplayName":"Machine Gun","screenshot":"/shot.jpg",
 "investmentStats":[{"statTypeHash":STAB,"value":40,"isConditionallyActive":False},{"statTypeHash":HAND,"value":50,"isConditionallyActive":False}],
 "stats":{"statGroupHash":77,"stats":{str(RPM):{"value":900}}},
 "sockets":{"socketEntries":[{"singleInitialItemHash":900},{"randomizedPlugSetHash":501},{"randomizedPlugSetHash":502},{"randomizedPlugSetHash":503},{"randomizedPlugSetHash":504},{"singleInitialItemHash":13}],
  "socketCategories":[{"socketCategoryHash":3956125808,"socketIndexes":[0]},{"socketCategoryHash":4241085061,"socketIndexes":[1,2,3,4]}]}}
plugsets={501:[BAR,ARROW2],502:[MAG,ALLOY],503:[FT,REC,OUT],504:[RS,OFA,RAM]}
statgroup={"scaledStats":[{"statHash":STAB,"maximumValue":100,"displayInterpolation":[{"value":0,"weight":0},{"value":100,"weight":100}]},
 {"statHash":HAND,"maximumValue":100,"displayInterpolation":[{"value":0,"weight":0},{"value":100,"weight":100}]},{"statHash":RPM,"maximumValue":1000,"displayAsNumeric":True,"displayInterpolation":[]}]}
statdefs={STAB:"Stability",HAND:"Handling",RPM:"Rounds Per Minute"}
# a small Community list: Fourth Time's the Charm + Rolling Storm from two curators, Outlaw + Rampage as the backup
line=lambda b,m,t1,t2: 'dimwishlist:item=%d&perks=%d,%d,%d,%d\n' % (H,b,m,t1,t2)
WL=('title:A\n//notes:pandapaxxy (PvE): Fourth Time + Rolling Storm |tags:pve\n'+line(BAR,MAG,FT,RS)+'\n'
    'title:B\n//notes:yeezygt (PvE): same pick |tags:pve\n'+line(BAR,MAG,FT,RS)+'\n'
    'title:C\n//notes:aegis (PvE): Outlaw + Rampage backup |tags:pve\n'+line(ARROW2,MAG,OUT,RAM)+'\n')
RP={'1':[BAR,ARROW2],'2':[MAG,ALLOY],'3':[REC,FT,OUT],'4':[OFA,RS,RAM]}
START={'b':{'cur':[900,BAR,MAG,REC,OFA,14],'char':'c1','rp':RP},'a':{'cur':[900,BAR,MAG,FT,RS,13],'char':None,'rp':RP}}
SRV={}; MODE={'insert':'ok','n':0,'noins':[]}
calls=[]; reads=[]; inflight=[0,0]
ok=lambda r:{"ErrorCode":1,"Response":r}
def reset():
  SRV.clear(); SRV.update(copy.deepcopy(START)); MODE.update({'insert':'ok','n':0,'noins':[]})
def sockets(iid): return {"sockets":[{"plugHash":h,"isVisible":True,"isEnabled":True} for h in SRV[iid]['cur']]}
def reus(iid): return {"plugs":{k:[{"plugItemHash":h,"canInsert":h not in MODE['noins'],"enabled":True} for h in v] for k,v in SRV[iid]['rp'].items()}}
def profile():
  inv=[{"itemHash":H,"itemInstanceId":i,"state":0,"bucketHash":1498876634} for i in SRV if SRV[i]['char']]
  vault=[{"itemHash":H,"itemInstanceId":i,"state":0} for i in SRV if not SRV[i]['char']]
  return {"profileInventory":{"data":{"items":vault}},"characters":{"data":{"c1":{"characterId":"c1","classType":2,"light":550,"dateLastPlayed":"2026-11-25T00:00:00Z"}}},
   "characterInventories":{"data":{"c1":{"items":inv}}},"characterEquipment":{"data":{"c1":{"items":[]}}},"characterLoadouts":{"data":{"c1":{"loadouts":[]}}},
   "itemComponents":{"instances":{"data":{i:{"primaryStat":{"value":550}} for i in SRV}},"sockets":{"data":{i:sockets(i) for i in SRV}},"reusablePlugs":{"data":{i:reus(i) for i in SRV}}}}
def item(iid):
  st=SRV[iid]; r={"item":{"data":{"itemHash":H,"itemInstanceId":iid,"location":1 if st['char'] else 2,"bucketHash":1498876634}},"instance":{"data":{}},"sockets":{"data":sockets(iid)},"reusablePlugs":{"data":reus(iid)}}
  if st['char']: r['characterId']=st['char']
  return r
reset()

async def main():
  errs=[]
  def check(c, what):
    print(('ok   ' if c else 'FAIL ') + what)
    if not c: errs.append(what)
  r = subprocess.run(['node', _paths.repo('tests', 'apply_tests.js')], capture_output=True, text=True)
  print(r.stdout[-900:]); check(r.returncode == 0, 'node apply_tests.js passes')
  async with async_playwright() as p:
    b=await p.chromium.launch(args=['--disable-web-security']); pg=await b.new_page(viewport={'width':1400,'height':1000}); await pg.add_init_script(OPEN_DRAWERS)
    async def route(rt):
      u=rt.request.url
      if '/Manifest/DestinyInventoryItemDefinition/' in u: body=ok(full[int(u.rstrip('/').split('/')[-1])])
      elif '/Manifest/DestinyPlugSetDefinition/' in u: body=ok({"reusablePlugItems":[{"plugItemHash":h,"currentlyCanRoll":True} for h in plugsets[int(u.rstrip('/').split('/')[-1])]]})
      elif '/Manifest/DestinyStatGroupDefinition/' in u: body=ok(statgroup)
      elif '/Manifest/DestinyStatDefinition/' in u: body=ok({"displayProperties":{"name":statdefs.get(int(u.rstrip('/').split('/')[-1]),"")}})
      elif 'Destiny2/Manifest' in u: body=ok({"version":"v3","jsonWorldComponentContentPaths":{"en":{"DestinyInventoryItemLiteDefinition":"/common/lite.json"}}})
      elif 'lite.json' in u: body=lite
      elif 'GetMembershipsForCurrentUser' in u: body=ok({"destinyMemberships":[{"membershipType":3,"membershipId":"42"}],"primaryMembershipId":"42","bungieNetUser":{"membershipId":"99","uniqueName":"Tester#0001"}})
      elif 'SearchDestinyPlayerByBungieName' in u: body=ok([{"membershipType":3,"membershipId":"42","crossSaveOverride":0}])
      elif '/Item/' in u:
        iid=u.split('/Item/')[1].split('/')[0]; reads.append((iid, time.time())); body=ok(item(iid))
      elif '/Profile/' in u: body=ok(profile())
      elif '/Actions/' in u:
        req=json.loads(rt.request.post_data); name=u.split('/Actions/')[1].strip('/'); calls.append((name, req, time.time()))
        inflight[0]+=1; inflight[1]=max(inflight[1], inflight[0]); await asyncio.sleep(0.12); inflight[0]-=1
        MODE['n']+=1; m=MODE['insert']
        if m=='network': return await rt.abort()
        if m=='throttle': body={"ErrorCode":36,"ErrorStatus":"ThrottleLimitExceeded","Message":"Throttled: too many requests, try again"}
        elif m=='fail2' and MODE['n']>=2: body={"ErrorCode":1634,"ErrorStatus":"DestinyCharacterNotInTower","Message":"You must be in orbit or a social space"}
        else:
          if m!='ignore' and name.startswith('Items/InsertSocketPlugFree'): SRV[req['itemId']]['cur'][req['plug']['socketIndex']]=req['plug']['plugItemHash']
          body=ok({"item":{}})
      elif 'voltron' in u: return await rt.fulfill(body=WL, headers={"access-control-allow-origin":"*"})
      elif 'raw.githubusercontent' in u or '/intel/' in u: return await rt.fulfill(body="", headers={"access-control-allow-origin":"*"})
      elif u.endswith(('.png','.jpg')): return await rt.fulfill(body=b'')
      else: return await rt.continue_()
      await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin":"*","content-type":"application/json"})
    await pg.route('**/*', route)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
    url=_paths.file_uri('index.html')
    async def rescan_open(iid):
      if await pg.locator('#dClose').count() and await pg.locator('#dClose').is_visible(): await pg.click('#dClose')
      await pg.evaluate("scan()"); await pg.wait_for_function("!state.scanning && state.items.length > 0", timeout=30000); await pg.wait_for_timeout(300)
      await pg.click('.card[data-open="%s"] .name' % iid); await pg.wait_for_selector('#apReview', timeout=20000)
    await pg.goto(url)
    await pg.evaluate("localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('apiKey','k')")

    # ---- signed out: public Lookup is a theoretical preview, no Apply panel ----
    await pg.goto(url + '#lookup=%d' % H); await pg.reload()
    await pg.wait_for_selector('.perk-o', timeout=30000)
    check(await pg.locator('#apBox').count() == 0 and await pg.locator('#dApply').count() == 0, 'public Lookup: no Apply god perks panel, no Apply button')
    check(not [c for c in calls], 'public Lookup: no item action sent')

    # ---- signed in ----
    await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'99'})); localStorage.setItem('applyPerks','0')")   # 05H hotfix: read only chosen first
    await pg.goto(url + '#weapons'); await pg.reload(); await pg.wait_for_selector('.card[data-open="b"]', timeout=60000); await pg.wait_for_timeout(300)
    # ---- an account that chose read only (05H hotfix: Allow In-Game Changes is on by default otherwise): nothing offered, nothing sent ----
    await pg.evaluate("localStorage.setItem('applyPerks','0')")
    check(await pg.evaluate("localStorage.getItem('applyPerks')") == '0' and not await pg.evaluate("apOn()"), 'read only chosen: Apply god perks is off')
    check(await pg.locator('[data-act="apply"]').count() == 0, 'off: no Apply perks button on any card')
    n_off = len(reads)
    await pg.evaluate("state.picked = new Set(['b']); document.getElementById('bulkApply').click()"); await pg.wait_for_timeout(300)
    check(await pg.evaluate("document.getElementById('detail').classList.contains('hidden')"), 'off: Bulk apply opens nothing')
    await pg.evaluate("state.picked = new Set()")
    await pg.click('.card[data-open="b"] .name'); await pg.wait_for_selector('#apBox', timeout=20000)
    check('In-game changes are off' in await pg.inner_text('#apBox') and await pg.locator('#apReview').count() == 0, 'off: the panel only says how to turn it on')
    await pg.click('.perk-o[data-plug="%d"]' % FT); await pg.wait_for_timeout(200)
    check(await pg.is_disabled('#dApply'), 'off: Apply selected perks is disabled')
    off_single = await pg.evaluate("""(async()=>{ document.getElementById('dApply').disabled = false; document.getElementById('dApply').click();
      const s = PerkPanel.state('b'); s.phase='review'; s.confirmed={plan:{sig:'x', id:'b'},want:[],opts:{},conf:{mt:3,mid:'42',owner:'',ticket:{}}};
      await applyPerks(state.items.find(i=>i.id==='b'));
      const r = await PerkPanel.single({ id:'b', hash:%d, socketIndex:3, plugHash:%d, src:{ sockets:[], reuse:{}, charId:'c1' } });
      return r.code + ':' + r.why; })()""" % (H, FT)); await pg.wait_for_timeout(800)
    check(off_single.startswith('refused:') and 'off' in off_single, 'off: a direct single perk change is refused by the shared path (%s)' % off_single)
    check(len(reads) == n_off and not calls, 'off: forced clicks and direct calls send no read and no perk change request')
    # the explanation from the screenshot: "optional" only when the selected perks really score at least as well
    why = await pg.inner_text('.ev-why')
    ev = await pg.evaluate("(()=>{const ev=state.items.find(i=>i.id==='b').ev; const a=Object.values(ev.activities).find(x=>x.label===ev.achievable.activity); return {r: ev.reasons, sel: a.selected, pick: a.pick, v2: a.v2, v2sel: a.v2sel}})()")
    opt = [r for r in ev['r'] if 'Switching is optional' in r]
    print('explanation:', opt, ev['sel'], ev['pick'])
    check(len(opt) == 1 and ev['sel'] >= ev['pick'] and ('roll score %d against %d' % (ev['sel'], ev['pick'])) in opt[0], 'optional only with the selected roll score at least the curated pick (%s vs %s), both numbers named' % (ev['sel'], ev['pick']))
    check('Reconstruction + One for All' in opt[0] and ('%d with the curated perks, %d with yours' % (ev['v2'], ev['v2sel'])) in opt[0], 'names the selected perks and the curator match measure from the table')
    await pg.click('.why2wrap details[data-sec=curator] > summary')   # 05L: the curator detail is folded until asked
    await pg.click('.why2wrap details[data-sec=activity] > summary')
    check('instead of farming' not in why and 'Curator match: how closely' in await pg.inner_text('#dbody'), 'no contradicting advice; the table says which measure it shows')
    await pg.click('#dClose')
    # turn it on in Settings, General (05H hotfix: the one Allow In-Game Changes box)
    await pg.goto(url + '#settings-general'); await pg.wait_for_selector('#gameChangesOn', state='attached')
    await pg.wait_for_function("!document.getElementById('gameChangesOn').disabled", timeout=15000)
    await pg.evaluate("(()=>{const c=document.getElementById('gameChangesOn'); c.checked=true; c.dispatchEvent(new Event('change'));})()"); await pg.wait_for_timeout(200)
    check(await pg.evaluate("localStorage.getItem('applyPerks')") == '1', 'Settings: turned on with Allow In-Game Changes')
    await pg.goto(url + '#weapons'); await pg.wait_for_selector('.card[data-open="b"]', timeout=60000); await pg.wait_for_timeout(300)
    act = pg.locator('.card[data-open="b"] [data-act="apply"]')
    check(await act.count() == 1, 'card shows Apply perks for the copy with changes to make')
    n0 = len(reads)
    await act.click(); await pg.wait_for_selector('#apBox', timeout=20000)
    rows = lambda: pg.eval_on_selector_all('#apBox .aplist li', "e=>e.map(r=>[r.dataset.apsock, r.querySelector('.apst').innerText, (r.querySelector('.apfrom')||{}).innerText||'', (r.querySelector('.apto')||{}).innerText||'same'])")
    rs = await rows(); print('preview rows', rs)
    check(len([x for x in rs if x[1] == 'Will change']) == 2, 'preview from the scan: two perk changes (Perk 1 and Perk 2)')
    check(any(x[0] == '3' and x[2] == 'Reconstruction' and x[3].startswith("Fourth Time") for x in rs), 'before and after shown per perk')
    check(len(reads) == n0 and not calls, 'card Apply perks only opens the preview: no read, no write')
    txt = await pg.inner_text('#apBox')
    check('Confidence' in txt and 'curator' in txt and 'orbit, a social space, or offline' in txt, 'activity, confidence and requirements shown')
    opts = await pg.eval_on_selector_all('#apRoll option', 'e=>e.map(o=>o.innerText)')
    check(len(opts) >= 2 and 'Outlaw' in opts[1], 'alternative roll offered (%s)' % opts)
    await pg.select_option('#apRoll', '1'); rs2 = await rows()
    check(len([x for x in rs2 if x[1] == 'Will change']) == 3, 'alternative roll: three changes incl. the barrel (%s)' % [x[1] for x in rs2])
    await pg.select_option('#apRoll', '0')

    # ---- review: one read of the exact copy, no write ----
    await pg.click('#apReview'); await pg.wait_for_selector('#apGo', timeout=10000)
    check(len(reads) == n0 + 1 and reads[-1][0] == 'b' and not calls, 'Review: one read of copy b, no write')
    conf = await pg.inner_text('.apconfirm'); print('confirm:', conf)
    check('21% Delirium' in conf and 'b' in conf and 'Only the rows marked Will change are sent' in conf, 'confirmation names the exact weapon and copy')
    await pg.screenshot(path=_paths.out('apply_review_desktop.png'))
    await pg.locator('#apBox').screenshot(path=_paths.out('apply_panel_review.png'))

    # ---- apply with a double click: one serialized run ----
    await pg.evaluate("(()=>{const g=document.getElementById('apGo'); g.click(); g.click();})()")
    await pg.wait_for_selector('.aprep', timeout=20000)
    ins = [c for c in calls if c[0].startswith('Items/InsertSocketPlugFree')]
    check(len(ins) == 2 and len(calls) == 2, 'double click: exactly two InsertSocketPlugFree calls (%d)' % len(calls))
    check(inflight[1] == 1, 'one write at a time (max in flight %d)' % inflight[1])
    check(ins[0][1]['characterId'] == 'c1' and ins[0][1]['membershipType'] == 3 and ins[0][1]['itemId'] == 'b' and ins[0][1]['plug']['socketArrayType'] == 0, 'exact copy, character and membership sent')
    check(sorted((c[1]['plug']['socketIndex'], c[1]['plug']['plugItemHash']) for c in ins) == [(3, FT), (4, RS)], 'Perk 1 to Fourth Time, Perk 2 to Rolling Storm')
    rd = [t for i, t in reads if i == 'b']
    check(len(rd) >= 4 and all(any(t > c[2] for t in rd) for c in ins), 'fresh read before applying and a read back after each change')
    rep = await pg.inner_text('.aprep'); print('report:', rep.replace('\n', ' | '))
    check('Applied and confirmed by Bungie' in rep and '2 applied' in rep, 'report: applied, confirmed by Bungie for this copy')
    check(SRV['b']['cur'][3] == FT and SRV['b']['cur'][4] == RS, 'the mock copy has the new perks')
    # the targeted refresh compares every copy again: the duplicate role and the suggested tags come from fresh data
    fr = await pg.evaluate("""(()=>{ const i = state.items.find(x=>x.id==='b'); const cmp = WeaponEval.compareCopies(state.items.map(x=>x.ev).filter(Boolean));
      const fresh = (cmp[i.hash] || { roles: {} }).roles[i.id] || null;
      return { same: JSON.stringify(fresh) === JSON.stringify(i.dupRole || null), tags: tagFor(i), cl: i.ev.cleanup, saved: WeaponEval.saved('b').cl }; })()""")
    print('after apply, duplicate role / tags:', fr)
    check(fr['same'] and 'junk' not in fr['tags'] and fr['cl'] != 'candidate' and fr['saved'] != 'candidate', 'after a change on My Weapons: duplicate role recomputed from every copy, no junk tag, no cleanup candidate')
    check(await pg.locator('#apRestore').count() == 1, 'restore offered (needs its own confirmation)')
    check(await pg.locator('.perk-o.sel[data-plug="%d"]' % FT).count() == 1, 'perk grid shows the new selection')
    await pg.locator('#apBox').screenshot(path=_paths.out('apply_panel_done.png'))
    stale = await pg.evaluate("(()=>{try{return JSON.parse(localStorage.getItem('verdicts:weapons')).m.b}catch(e){return null}})()")
    print('saved verdict b after apply:', str(stale)[:200])

    # ---- already optimal: nothing to send ----
    await pg.click('#apDone'); n1, c1 = len(reads), len(calls)
    txt = await pg.inner_text('#apBox')
    check('Already selected on this copy' in txt and await pg.locator('#apReview').count() == 0, 'already optimal: no Review button')
    check(len(reads) == n1 and len(calls) == c1, 'already optimal: no calls')

    # ---- restore (explicit) ----
    reset(); MODE['insert']='ok'; await rescan_open('b')
    await pg.click('#apReview'); await pg.wait_for_selector('#apGo'); await pg.click('#apGo'); await pg.wait_for_selector('#apRestore', timeout=20000)
    c2 = len(calls); await pg.click('#apRestore'); await pg.wait_for_selector('#apGo', timeout=10000)
    check(len(calls) == c2 and 'Restore the perks' in await pg.inner_text('#apBox'), 'restore: shows a plan first, nothing sent')
    await pg.click('#apGo'); await pg.wait_for_selector('.aprep', timeout=20000)
    check(SRV['b']['cur'][3] == REC and SRV['b']['cur'][4] == OFA and len(calls) == c2 + 2, 'restored after confirmation and read back')
    check(await pg.locator('#apRestore').count() == 0, 'no restore of a restore')
    await pg.click('#apDone')

    # ---- stale: the copy changed in game between Review and Apply ----
    await pg.click('#apReview'); await pg.wait_for_selector('#apGo')
    SRV['b']['cur'][3] = FT; c3 = len(calls)
    await pg.click('#apGo'); await pg.wait_for_timeout(800)
    note = await pg.inner_text('#apBox')
    check(len(calls) == c3 and 'changed since you confirmed' in note, 'stale state: nothing sent, the player is told')
    rs = await rows(); check(len([x for x in rs if x[1] == 'Will change']) == 1, 'updated plan shown for a new confirmation')
    await pg.click('#apCancel'); SRV['b']['cur'][3] = REC

    # ---- turned off between Review and Apply: nothing sent ----
    await rescan_open('b'); await pg.click('#apReview'); await pg.wait_for_selector('#apGo')
    c_off = len(calls); await pg.evaluate("setGameChanges(localStorage.getItem('acctOwner'), false, 'user')")
    await pg.evaluate("document.getElementById('apGo').click()"); await pg.wait_for_timeout(800)
    check(len(calls) == c_off, 'turned off after Review: Apply sends nothing')
    await pg.evaluate("setGameChanges(localStorage.getItem('acctOwner'), true, 'user')")
    # ---- another account signed in between Review and Apply ----
    await rescan_open('b')
    await pg.click('#apReview'); await pg.wait_for_selector('#apGo')
    owner = await pg.evaluate("localStorage.getItem('acctOwner')"); c4 = len(calls)
    await pg.evaluate("localStorage.setItem('acctOwner', '77:5')")
    await pg.click('#apGo'); await pg.wait_for_function("document.getElementById('apBox') && /account changed/.test(document.getElementById('apBox').innerText)", timeout=10000)
    check(len(calls) == c4 and await pg.locator('#apGo').count() == 0, 'cross account: refused, nothing sent, no Apply button left')
    await pg.evaluate("localStorage.setItem('acctOwner', %s)" % json.dumps(owner))
    await rescan_open('b')

    # ---- partial failure (second change refused: not in orbit), then retry ----
    MODE.update({'insert': 'fail2', 'n': 0}); c5 = len(calls)
    await pg.click('#apReview'); await pg.wait_for_selector('#apGo'); await pg.click('#apGo'); await pg.wait_for_selector('.aprep', timeout=20000)
    rep = await pg.inner_text('#apBox'); print('partial:', rep.replace('\n', ' | ')[:500])
    check('1 applied' in rep and '1 failed' in rep and 'orbit' in rep, 'partial failure: one applied, one failed with the orbit note')
    check('In game: open 21% Delirium, select Rolling Storm' in rep, 'safe manual fallback for what is left')
    check(await pg.locator('#apRetry').count() == 1 and len(calls) == c5 + 2, 'retry offered, stopped after the failure')
    await pg.locator('#apBox').screenshot(path=_paths.out('apply_panel_partial.png'))
    MODE['insert'] = 'ok'; await pg.click('#apRetry'); await pg.wait_for_selector('#apGo', timeout=10000)
    rs = await rows(); check(len([x for x in rs if x[1] == 'Will change']) == 1, 'retry: re-checked, only the remaining change')
    await pg.click('#apGo'); await pg.wait_for_selector('.aprep', timeout=20000)
    check(SRV['b']['cur'][4] == RS and '1 applied' in await pg.inner_text('.aprep'), 'retry applied the rest')

    # ---- a browser without Web Locks: stopped before the change is tried, never "unconfirmed" ----
    reset(); await rescan_open('b'); c5b = len(calls)
    await pg.click('#apReview'); await pg.wait_for_selector('#apGo')
    await pg.evaluate("Object.defineProperty(navigator, 'locks', { get: () => undefined, configurable: true }); 0")
    await pg.click('#apGo'); await pg.wait_for_function("/cannot change items safely/.test(document.getElementById('apBox').innerText)", timeout=10000)
    rep = await pg.inner_text('#apBox')
    check(len(calls) == c5b and 'unconfirmed' not in rep.lower() and 'could not be confirmed' not in rep, 'no Web Locks: a confirmed perk change is not tried, and is not called unconfirmed')
    await pg.evaluate("delete navigator.locks; 0")

    # ---- read back mismatch: Bungie says OK, the copy does not change ----
    reset(); await rescan_open('b')
    MODE['insert'] = 'ignore'; c6 = len(calls)
    await pg.click('#apReview'); await pg.wait_for_selector('#apGo'); await pg.click('#apGo'); await pg.wait_for_selector('.aprep', timeout=30000)
    rep = await pg.inner_text('#apBox')
    check('unconfirmed' in rep and 'could not be confirmed' in rep and len(calls) == c6 + 1, 'HTTP success without the perk in the read back: Unconfirmed, stop')
    MODE['insert'] = 'ok'; await pg.click('#apDone')

    # ---- unavailable plug (canInsert false) is a manual step, never sent ----
    MODE['noins'] = [RS]
    await pg.click('#apReview'); await pg.wait_for_selector('#apGo')
    rs = await rows(); print('unavailable rows', rs)
    check(any(x[0] == '4' and x[1] == 'Manual' for x in rs) and len([x for x in rs if x[1] == 'Will change']) == 1, 'Bungie says Rolling Storm cannot be inserted: manual, only Perk 1 planned')
    c7 = len(calls); await pg.click('#apGo'); await pg.wait_for_selector('.aprep', timeout=20000)
    ins = [c for c in calls[c7:]]
    check(len(ins) == 1 and ins[0][1]['plug']['socketIndex'] == 3, 'only the supported change was sent')
    MODE['noins'] = []; await pg.click('#apDone')

    # ---- rate limit and network error ----
    reset(); await rescan_open('b')
    MODE['insert'] = 'throttle'; c8 = len(calls)
    await pg.click('#apReview'); await pg.wait_for_selector('#apGo'); await pg.click('#apGo'); await pg.wait_for_selector('.aprep', timeout=30000)
    rep = await pg.inner_text('#apBox')
    check('limiting requests' in rep and '1 not tried' in rep and len(calls) == c8 + 4, 'rate limit: retried by bungieAction, then stopped (%d calls)' % (len(calls) - c8))
    await pg.click('#apDone'); MODE['insert'] = 'network'
    await pg.click('#apReview'); await pg.wait_for_selector('#apGo'); await pg.click('#apGo'); await pg.wait_for_selector('.aprep', timeout=30000)
    rep = await pg.inner_text('#apBox')
    check('network' in rep.lower() and 'unconfirmed' in rep and 'Refresh before trying again' in rep, 'network error: re-read, Unconfirmed, stopped before anything else')
    MODE['insert'] = 'ok'; await pg.click('#apDone'); await pg.click('#dClose')

    # ---- vault copy: never pulled automatically ----
    await pg.click('.card[data-open="a"] .name'); await pg.wait_for_selector('#apBox')
    if await pg.locator('#apRoll').count(): await pg.select_option('#apRoll', '1')
    c9 = len(calls)
    await pg.click('#apReview'); await pg.wait_for_timeout(800)
    txt = await pg.inner_text('#apBox')
    check('in the vault' in txt and 'Pull to character first' in txt and len(calls) == c9, 'vault copy: refused with a Pull first note, nothing moved or sent')
    await pg.click('#dClose')

    # ---- bulk Apply: one weapon at a time ----
    c10 = len(calls)
    await pg.evaluate("state.picked = new Set(['a','b']); document.getElementById('bulkApply').click()"); await pg.wait_for_timeout(300)
    check(len(calls) == c10 and await pg.evaluate("document.getElementById('detail').classList.contains('hidden')"), 'bulk Apply with two weapons: refused, nothing sent')

    # ---- mobile ----
    await pg.set_viewport_size({'width': 390, 'height': 844})
    await pg.click('.card[data-open="b"] .name'); await pg.wait_for_selector('#apReview'); await pg.click('#apReview'); await pg.wait_for_selector('#apGo')
    ov = await pg.evaluate("(()=>{const b=document.getElementById('apBox'); return b.scrollWidth - b.clientWidth})()")
    check(ov <= 1, 'mobile: panel has no side scroll (%d)' % ov)
    await pg.evaluate("document.querySelectorAll('.toast').forEach(t=>t.classList.remove('show'))"); await pg.wait_for_timeout(300)
    await pg.locator('#apBox').scroll_into_view_if_needed(); await pg.screenshot(path=_paths.out('apply_review_mobile.png'))
    await pg.click('#apCancel'); await pg.set_viewport_size({'width': 1400, 'height': 1000})

    # ---- signed out after the scan: panel says sign in, nothing to click ----
    await pg.evaluate("localStorage.removeItem('auth')"); await pg.click('#dClose')
    await pg.evaluate("openDetail(state.items.find(i=>i.id==='b') || {id:'b'}, %d)" % H); await pg.wait_for_timeout(1500)
    if await pg.locator('#apBox').count():
      check(await pg.locator('#apReview').count() == 0 and await pg.locator('#apGo').count() == 0, 'signed out: no Review or Apply')
    else: check(True, 'signed out: items cleared, no panel')

    bad = [c for c in calls if not c[0].startswith('Items/InsertSocketPlugFree')]
    check(not bad, 'no other item action at any point (no transfer, equip, lock): %s' % [c[0] for c in bad])
    await b.close()

    # ==== WebKit: the same Apply god perks review/write mechanism, exercised directly (05M M28) ====
    # Chromium above covers every path in depth; this focused pass re-drives the write-safety-relevant
    # criteria under the other installed engine: one serialized write at a time with a read back after
    # each, a partial failure (not in orbit) with its manual fallback and a retry that re-checks state,
    # the copy going stale between Review and Apply, the account changing between Review and Apply, and
    # a vault copy never being pulled automatically.
    reset(); calls.clear(); reads.clear(); inflight[0] = 0; inflight[1] = 0
    async with async_playwright() as p:
      wk = await p.webkit.launch(); wpg = await wk.new_page(viewport={'width': 1400, 'height': 1000})
      await wpg.add_init_script(OPEN_DRAWERS)
      await wpg.route('**/*', route)
      wpg.on('pageerror', lambda e: errs.append('webkit: ' + str(e)))
      wpg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
      # The signed-in state is set before the first page load, so this pass loads one page and never leaves it. It used to
      # load a page only to fill localStorage and then reload it. That page was still opening its database before asking for
      # the published roll data (index.html loadIntel, waited for by nobody), and WebKit reports a request that starts while
      # its page is being torn down as a page error, "... due to access control checks." (CI run 51489828512). Later goto()
      # calls only change the #hash. Any page error still fails this test.
      await wpg.add_init_script("""if (location.protocol === 'file:' && !localStorage.getItem('auth')){
        localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('apiKey','k');
        localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'99'})); localStorage.setItem('applyPerks','0'); }""")
      loads = []   # page loads of the page itself, not of a hidden frame
      wpg.on('request', lambda r: loads.append(r.url) if r.is_navigation_request() and r.frame == wpg.main_frame else None)
      await wpg.goto(url + '#weapons'); await wpg.wait_for_selector('.card[data-open="b"]', timeout=60000); await wpg.wait_for_timeout(300)
      await wpg.goto(url + '#settings-general'); await wpg.wait_for_selector('#gameChangesOn', state='attached')
      await wpg.wait_for_function("!document.getElementById('gameChangesOn').disabled", timeout=15000)
      await wpg.evaluate("(()=>{const c=document.getElementById('gameChangesOn'); c.checked=true; c.dispatchEvent(new Event('change'));})()"); await wpg.wait_for_timeout(200)
      check(await wpg.evaluate("localStorage.getItem('applyPerks')") == '1', 'webkit: turned on with Allow In-Game Changes')
      await wpg.goto(url + '#weapons'); await wpg.wait_for_selector('.card[data-open="b"]', timeout=60000); await wpg.wait_for_timeout(300)

      async def wk_rescan_open(iid):
        if await wpg.locator('#dClose').count() and await wpg.locator('#dClose').is_visible(): await wpg.click('#dClose')
        await wpg.evaluate("scan()"); await wpg.wait_for_function("!state.scanning && state.items.length > 0", timeout=30000); await wpg.wait_for_timeout(300)
        await wpg.click('.card[data-open="%s"] .name' % iid); await wpg.wait_for_selector('#apReview', timeout=20000)

      # ---- apply with a double click: one serialized run, read back after each ----
      n0 = len(reads)
      await wpg.click('.card[data-open="b"] [data-act="apply"]'); await wpg.wait_for_selector('#apBox', timeout=20000)
      await wpg.click('#apReview'); await wpg.wait_for_selector('#apGo', timeout=10000)
      check(len(reads) == n0 + 1 and reads[-1][0] == 'b' and not calls, 'webkit: Review: one read of copy b, no write')
      await wpg.evaluate("(()=>{const g=document.getElementById('apGo'); g.click(); g.click();})()")
      await wpg.wait_for_selector('.aprep', timeout=20000)
      ins = [c for c in calls if c[0].startswith('Items/InsertSocketPlugFree')]
      check(len(ins) == 2 and len(calls) == 2, 'webkit: double click: exactly two InsertSocketPlugFree calls (%d)' % len(calls))
      check(inflight[1] == 1, 'webkit: one write at a time (max in flight %d)' % inflight[1])
      rd = [t for i, t in reads if i == 'b']
      check(len(rd) >= 4 and all(any(t > c[2] for t in rd) for c in ins), 'webkit: fresh read before applying and a read back after each change')
      rep = await wpg.inner_text('.aprep')
      check('Applied and confirmed by Bungie' in rep and '2 applied' in rep, 'webkit: report: applied, confirmed by Bungie for this copy')
      check(SRV['b']['cur'][3] == FT and SRV['b']['cur'][4] == RS, 'webkit: the mock copy has the new perks')
      await wpg.click('#apDone')

      # ---- stale: the copy changed in game between Review and Apply ----
      reset(); MODE['insert'] = 'ok'; await wk_rescan_open('b')
      await wpg.click('#apReview'); await wpg.wait_for_selector('#apGo')
      SRV['b']['cur'][3] = FT; c1 = len(calls)
      await wpg.click('#apGo'); await wpg.wait_for_timeout(800)
      note = await wpg.inner_text('#apBox')
      check(len(calls) == c1 and 'changed since you confirmed' in note, 'webkit: stale state: nothing sent, the player is told')
      await wpg.click('#apCancel'); SRV['b']['cur'][3] = REC

      # ---- another account signed in between Review and Apply ----
      await wk_rescan_open('b')
      await wpg.click('#apReview'); await wpg.wait_for_selector('#apGo')
      owner = await wpg.evaluate("localStorage.getItem('acctOwner')"); c2 = len(calls)
      await wpg.evaluate("localStorage.setItem('acctOwner', '77:5')")
      await wpg.click('#apGo'); await wpg.wait_for_function("document.getElementById('apBox') && /account changed/.test(document.getElementById('apBox').innerText)", timeout=10000)
      check(len(calls) == c2 and await wpg.locator('#apGo').count() == 0, 'webkit: cross account: refused, nothing sent, no Apply button left')
      await wpg.evaluate("localStorage.setItem('acctOwner', %s)" % json.dumps(owner))
      await wk_rescan_open('b')

      # ---- partial failure (second change refused: not in orbit), then a retry that re-checks state ----
      MODE.update({'insert': 'fail2', 'n': 0}); c3 = len(calls)
      await wpg.click('#apReview'); await wpg.wait_for_selector('#apGo'); await wpg.click('#apGo'); await wpg.wait_for_selector('.aprep', timeout=20000)
      rep = await wpg.inner_text('#apBox')
      check('1 applied' in rep and '1 failed' in rep and 'orbit' in rep, 'webkit: partial failure: one applied, one failed with the orbit note')
      check('In game: open 21% Delirium, select Rolling Storm' in rep, 'webkit: safe manual fallback for what is left')
      check(await wpg.locator('#apRetry').count() == 1 and len(calls) == c3 + 2, 'webkit: retry offered, stopped after the failure')
      MODE['insert'] = 'ok'; await wpg.click('#apRetry'); await wpg.wait_for_selector('#apGo', timeout=10000)
      await wpg.click('#apGo'); await wpg.wait_for_selector('.aprep', timeout=20000)
      check(SRV['b']['cur'][4] == RS and '1 applied' in await wpg.inner_text('.aprep'), 'webkit: retry applied the rest')
      await wpg.click('#apDone'); await wpg.click('#dClose')

      # ---- vault copy: never pulled automatically ----
      await wpg.click('.card[data-open="a"] .name'); await wpg.wait_for_selector('#apBox')
      if await wpg.locator('#apRoll').count(): await wpg.select_option('#apRoll', '1')
      c4 = len(calls)
      await wpg.click('#apReview'); await wpg.wait_for_timeout(800)
      txt = await wpg.inner_text('#apBox')
      check('in the vault' in txt and 'Pull to character first' in txt and len(calls) == c4, 'webkit: vault copy: refused with a Pull first note, nothing moved or sent')

      bad = [c for c in calls if not c[0].startswith('Items/InsertSocketPlugFree')]
      check(not bad, 'webkit: no other item action at any point: %s' % [c[0] for c in bad])
      check(len(loads) == 1, 'webkit: one page load, so no page was left with a request about to start (%d)' % len(loads))
      await wk.close()

    print('errors', errs)
asyncio.run(main())
