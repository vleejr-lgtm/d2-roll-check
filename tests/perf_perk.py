"""Perk change speed (Task 03A), run by hand: python tests/perf_perk.py <repo folder> [label]
Mocked Bungie with fixed latency: reads 250 ms, socket actions 800 ms (live socket changes are the slow part).
Measures, per operation: total time from the click to the confirmed result, Bungie time (union of the request intervals
in that window), app time (total minus Bungie), and the request count by kind.
  1. one perk switch in the Vault roll popup (the older single perk buttons)
  2. Apply god perks on My Weapons: Review, then Apply with two changes
  3. re-rating after a change with 400 weapons (rerate() before, the targeted refresh after)
Prints one JSON line per operation. Fixture data only."""
import json, asyncio, sys, time, os
from playwright.async_api import async_playwright

REPO = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LABEL = sys.argv[2] if len(sys.argv) > 2 else os.path.basename(REPO)
READ_MS, ACT_MS = 0.25, 0.8
H=3001598094
BAR,MAG,FT,RS,REC,OFA,ARROW2,ALLOY,OUT,RAM=839105230,2420895100,1354429876,3966416502,11,12,555001,1561002382,15,16
names={BAR:"Arrowhead Brake",MAG:"Appended Mag",FT:"Fourth Time's the Charm",RS:"Rolling Storm",REC:"Reconstruction",OFA:"One for All",ARROW2:"Fluted Barrel",ALLOY:"Alloy Magazine",13:"Tier 5: Handling",14:"Tier 1: Stability",900:"Rapid-Fire Frame",OUT:"Outlaw",RAM:"Rampage"}
types={BAR:"Barrel",ARROW2:"Barrel",MAG:"Magazine",ALLOY:"Magazine",13:"Masterwork",14:"Masterwork",900:"Intrinsic"}
lite={str(H):{"displayProperties":{"name":"21% Delirium","icon":"/x.png"},"itemTypeDisplayName":"Machine Gun","itemType":3,"inventory":{"tierType":5,"bucketTypeHash":953998645}}}
full={}
for h,n in names.items():
  lite[str(h)]={"displayProperties":{"name":n,"icon":"/p.png"},"itemTypeDisplayName":types.get(h,"Trait"),"itemType":19}
  full[h]={"hash":h,"displayProperties":{"name":n,"icon":"/p.png","description":n},"itemTypeDisplayName":types.get(h,"Trait"),"investmentStats":[]}
full[H]={"hash":H,"displayProperties":{"name":"21% Delirium","icon":"/x.png"},"itemTypeDisplayName":"Machine Gun","itemTypeAndTierDisplayName":"Legendary Machine Gun",
 "investmentStats":[],"stats":{"statGroupHash":77,"stats":{}},"inventory":{"tierType":5},
 "sockets":{"socketEntries":[{"singleInitialItemHash":900},{"randomizedPlugSetHash":501},{"randomizedPlugSetHash":502},{"randomizedPlugSetHash":503},{"randomizedPlugSetHash":504},{"singleInitialItemHash":13}],
  "socketCategories":[{"socketCategoryHash":3956125808,"socketIndexes":[0]},{"socketCategoryHash":4241085061,"socketIndexes":[1,2,3,4]}]}}
plugsets={501:[BAR,ARROW2],502:[MAG,ALLOY],503:[FT,REC,OUT],504:[RS,OFA,RAM]}
line=lambda b,m,t1,t2: 'dimwishlist:item=%d&perks=%d,%d,%d,%d\n' % (H,b,m,t1,t2)
WL=('title:A\n//notes:pandapaxxy (PvE): FT RS |tags:pve\n'+line(BAR,MAG,FT,RS)+'\ntitle:B\n//notes:yeezygt (PvE): same |tags:pve\n'+line(BAR,MAG,FT,RS)+'\n'
    'title:C\n//notes:aegis (PvE): backup |tags:pve\n'+line(ARROW2,MAG,OUT,RAM)+'\n')
RP={'1':[BAR,ARROW2],'2':[MAG,ALLOY],'3':[REC,FT,OUT],'4':[OFA,RS,RAM]}
N=400
SRV={}
for k in range(N): SRV['w%d' % k]={'cur':[900,BAR,MAG,REC,OFA,14],'char':'c1' if k < 40 else None}
ok=lambda r:{"ErrorCode":1,"Response":r}
def socks(i): return {"sockets":[{"plugHash":h,"isVisible":True,"isEnabled":True} for h in SRV[i]['cur']]}
def reus(i): return {"plugs":{k:[{"plugItemHash":h,"canInsert":True,"enabled":True} for h in v] for k,v in RP.items()}}
def item(i):
  st=SRV[i]; r={"item":{"data":{"itemHash":H,"itemInstanceId":i,"location":1 if st['char'] else 2,"bucketHash":953998645}},"instance":{"data":{"primaryStat":{"value":550}}},
    "sockets":{"data":socks(i)},"reusablePlugs":{"data":reus(i)},"stats":{"data":{"stats":{}}}}
  if st['char']: r['characterId']=st['char']
  return r
def profile():
  inv=[{"itemHash":H,"itemInstanceId":i,"state":0,"bucketHash":953998645} for i in SRV if SRV[i]['char']]
  vault=[{"itemHash":H,"itemInstanceId":i,"state":0,"bucketHash":138197802} for i in SRV if not SRV[i]['char']]
  return {"profileInventory":{"data":{"items":vault}},"characters":{"data":{"c1":{"characterId":"c1","classType":2,"light":550,"dateLastPlayed":"2026-11-25T00:00:00Z"}}},
   "characterInventories":{"data":{"c1":{"items":inv}}},"characterEquipment":{"data":{"c1":{"items":[]}}},"characterLoadouts":{"data":{"c1":{"loadouts":[]}}},
   "itemComponents":{"instances":{"data":{i:{"primaryStat":{"value":550}} for i in SRV}},"sockets":{"data":{i:socks(i) for i in SRV}},"reusablePlugs":{"data":{i:reus(i) for i in SRV}},"stats":{"data":{i:{"stats":{}} for i in SRV}}}}
LOG=[]   # (kind, start, end)

async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(args=['--disable-web-security'])
    ctx=await b.new_context(viewport={'width':1400,'height':1000})
    async def route(rt):
      u=rt.request.url; t0=time.time(); kind=None
      if '/Manifest/DestinyInventoryItemDefinition/' in u: body=ok(full.get(int(u.rstrip('/').split('/')[-1]),{"displayProperties":{}})); kind='manifest'
      elif '/Manifest/DestinyPlugSetDefinition/' in u: body=ok({"reusablePlugItems":[{"plugItemHash":h,"currentlyCanRoll":True} for h in plugsets[int(u.rstrip('/').split('/')[-1])]]}); kind='manifest'
      elif '/Manifest/Destiny' in u and u.rstrip('/').split('/')[-1].isdigit(): body=ok({"displayProperties":{"name":""},"itemCount":50,"scaledStats":[]}); kind='manifest'
      elif 'Destiny2/Manifest' in u: body=ok({"version":"v3","jsonWorldComponentContentPaths":{"en":{"DestinyInventoryItemLiteDefinition":"/common/lite.json"}}}); kind='manifest'
      elif 'lite.json' in u: return await rt.fulfill(body=json.dumps(lite), headers={"access-control-allow-origin":"*","content-type":"application/json"})
      elif 'GetMembershipsForCurrentUser' in u: body=ok({"destinyMemberships":[{"membershipType":3,"membershipId":"42"}],"primaryMembershipId":"42","bungieNetUser":{"membershipId":"99"}}); kind='account'
      elif '/Item/' in u: body=ok(item(u.split('/Item/')[1].split('/')[0])); kind='item read'
      elif '/Profile/' in u: body=ok(profile()); kind='profile read'
      elif '/Actions/' in u:
        req=json.loads(rt.request.post_data); kind='socket action'
        if 'InsertSocketPlugFree' in u: SRV[req['itemId']]['cur'][req['plug']['socketIndex']]=req['plug']['plugItemHash']
        body=ok({"item":item(req['itemId'])})
      elif 'voltron' in u: return await rt.fulfill(body=WL, headers={"access-control-allow-origin":"*"})
      elif 'raw.githubusercontent' in u or '/intel/' in u: return await rt.fulfill(body="", headers={"access-control-allow-origin":"*"})
      elif u.endswith(('.png','.jpg','.webp')): return await rt.fulfill(body=b'')
      else: return await rt.continue_()
      await asyncio.sleep(ACT_MS if kind=='socket action' else READ_MS)
      LOG.append((kind, t0, time.time()))
      await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin":"*","content-type":"application/json"})
    await ctx.route('**/*', route)
    pg=await ctx.new_page(); errs=[]; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
    base='file:///' + REPO.replace('\\','/') + '/'
    await pg.goto(base+'index.html')
    await pg.evaluate("localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('apiKey','k'); localStorage.setItem('applyPerks','1'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'99'}))")
    await pg.goto(base+'index.html#weapons'); await pg.reload(); await pg.wait_for_selector('.card', timeout=120000); await pg.wait_for_timeout(1500)

    def window(t0, t1):
      iv=sorted((max(s,t0),min(e,t1)) for k,s,e in LOG if e > t0 and s < t1); tot=0; cur=None
      for s,e in iv:
        if cur and s <= cur[1]: cur[1]=max(cur[1],e)
        else:
          if cur: tot+=cur[1]-cur[0]
          cur=[s,e]
      if cur: tot+=cur[1]-cur[0]
      kinds={}
      for k,s,e in LOG:
        if s >= t0 - 0.01 and s <= t1: kinds[k]=kinds.get(k,0)+1
      return tot, kinds
    def report(name, t0, t1, extra=None):
      bt, kinds = window(t0, t1); tot=t1-t0
      r={'label':LABEL,'op':name,'total_ms':round(tot*1000),'bungie_ms':round(bt*1000),'app_ms':round((tot-bt)*1000),'requests':kinds}
      if extra: r.update(extra)
      print(json.dumps(r))

    # ---- 3. re-rating cost with N weapons (what runs after a change) ----
    ms = await pg.evaluate("(()=>{const t=performance.now(); rerate(); return performance.now()-t})()")
    print(json.dumps({'label':LABEL,'op':'rerate all %d weapons' % N,'app_ms':round(ms)}))
    if await pg.evaluate("typeof rerateOne === 'function'"):
      ms1 = await pg.evaluate("(()=>{const it=state.items.find(i=>i.id==='w0'); const t=performance.now(); rerateOne(it); return performance.now()-t})()")
      print(json.dumps({'label':LABEL,'op':'targeted refresh of 1 weapon','app_ms':round(ms1)}))

    # ---- 2. Apply god perks on My Weapons (two changes) ----
    await pg.click('.card[data-open="w0"] .name'); await pg.wait_for_selector('#apReview', timeout=30000)
    LOG.clear(); t0=time.time(); await pg.click('#apReview'); await pg.wait_for_selector('#apGo', timeout=30000); t1=time.time()
    report('Apply god perks: Review', t0, t1)
    LOG.clear(); t0=time.time(); await pg.click('#apGo'); await pg.wait_for_selector('.aprep', timeout=60000); t1=time.time()
    report('Apply god perks: Apply 2 changes', t0, t1, {'result': (await pg.inner_text('.aprep')).split('\n')[0][:80]})
    await pg.click('#dClose')

    # ---- 1. single perk switch in a roll card (Characters page item card, a copy on the character) ----
    sid='w1'
    await pg.goto(base+'character.html'); await pg.wait_for_selector('[data-item="w1"]', timeout=60000); await pg.wait_for_timeout(1000)
    await pg.locator('[data-item="w1"]').first.click()
    await pg.wait_for_selector('#cPop [data-swap*="|3|%d|"]' % FT, timeout=30000)
    LOG.clear(); t0=time.time()
    await pg.click('#cPop [data-swap*="|3|%d|"]' % FT)
    await pg.click('#cPop [data-pendapply="perks"]'); await pg.wait_for_selector('.uic #uicOk'); t0=time.time(); await pg.click('#uicOk')
    done = "(()=>{const b=document.querySelector('[data-rollbox=\"%s\"]'); return b && [...b.querySelectorAll('.rp-cur b')].some(x=>/Fourth Time/.test(x.textContent))})()" % sid
    await pg.wait_for_function(done, timeout=60000)
    t1=time.time(); report('single perk switch (roll card)', t0, t1)
    print('errors', errs)
    await b.close()
asyncio.run(main())
