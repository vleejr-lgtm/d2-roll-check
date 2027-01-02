"""Milestone 06 PR B: the shared read only equipment view (itemeditor.js) on the full weapon detail view and the roll card.
One fixture weapon with a perk the copy does not have: the same words for the same perk on both surfaces, installed /
preview / on this copy / possible / not known, PvE marks, the copy line, the card's Possible rolls (read only when opened,
no per perk reads, no table download), no item action, keyboard, 390 and 320 px. Chromium and WebKit. Fixtures only.
Screenshots: tests/out/item_editor_*.png. ITEMEDITOR_SHOTS=<dir> also writes them there."""
import json, asyncio, os
from urllib.parse import urlsplit
from playwright.async_api import async_playwright
import _paths, localserver

H=3001598094
BAR,MAG,FT,RS,REC,OFA,ARROW2,ALLOY,OUT,RAM,KILL=839105230,2420895100,1354429876,3966416502,11,12,555001,1561002382,15,16,17
KIN=1498876634
names={BAR:"Arrowhead Brake",MAG:"Appended Mag",FT:"Fourth Time's the Charm",RS:"Rolling Storm",REC:"Reconstruction",OFA:"One for All",ARROW2:"Fluted Barrel",ALLOY:"Alloy Magazine",900:"Rapid-Fire Frame",OUT:"Outlaw",RAM:"Rampage",KILL:"Kill Clip"}
types={BAR:"Barrel",ARROW2:"Barrel",MAG:"Magazine",ALLOY:"Magazine",900:"Intrinsic"}
lite={str(H):{"displayProperties":{"name":"21% Delirium","icon":"/x.png"},"itemTypeDisplayName":"Machine Gun","itemType":3,"inventory":{"tierType":5,"bucketTypeHash":KIN}}}
full={}
for h,n in names.items():
  lite[str(h)]={"displayProperties":{"name":n,"icon":"/p.png"},"itemTypeDisplayName":types.get(h,"Trait"),"itemType":19}
  full[h]={"hash":h,"displayProperties":{"name":n,"icon":"/p.png","description":n+"."},"itemTypeDisplayName":types.get(h,"Trait"),"investmentStats":[]}
full[900]["plug"]={"plugCategoryIdentifier":"intrinsics"}
full[H]={"hash":H,"displayProperties":{"name":"21% Delirium","icon":"/x.png"},"itemTypeDisplayName":"Machine Gun","itemTypeAndTierDisplayName":"Legendary Machine Gun","inventory":{"tierType":5},
 "investmentStats":[],"stats":{"statGroupHash":77,"stats":{}},
 "sockets":{"socketEntries":[{"singleInitialItemHash":900},{"randomizedPlugSetHash":501},{"randomizedPlugSetHash":502},{"randomizedPlugSetHash":503},{"randomizedPlugSetHash":504}],
  "socketCategories":[{"socketCategoryHash":3956125808,"socketIndexes":[0]},{"socketCategoryHash":4241085061,"socketIndexes":[1,2,3,4]}]}}
plugsets={501:[BAR,ARROW2],502:[MAG,ALLOY],503:[FT,REC,OUT,KILL],504:[RS,OFA,RAM]}
line=lambda b,m,t1,t2: 'dimwishlist:item=%d&perks=%d,%d,%d,%d\n' % (H,b,m,t1,t2)
WL=('title:A\n//notes:pandapaxxy (PvE): Fourth Time + Rolling Storm |tags:pve\n'+line(BAR,MAG,FT,RS)+'\n'
    'title:B\n//notes:yeezygt (PvE): same pick |tags:pve\n'+line(BAR,MAG,FT,RS)+'\n'
    'title:C\n//notes:aegis (PvP): Kill Clip + Rampage |tags:pvp\n'+line(ARROW2,MAG,KILL,RAM)+'\n')
CUR=[900,BAR,MAG,REC,OFA]
RP={'1':[BAR,ARROW2],'2':[MAG,ALLOY],'3':[REC,FT,OUT],'4':[OFA,RS]}
MODE={'reuse':True}
ok=lambda r:{"ErrorCode":1,"Response":r}
def socks(): return {"sockets":[{"plugHash":h,"isVisible":True,"isEnabled":True} for h in CUR]}
def reus(): return {"plugs":{k:[{"plugItemHash":h,"canInsert":True,"enabled":True} for h in v] for k,v in RP.items()}} if MODE['reuse'] else {"plugs":{}}
def profile():
  return {"profileInventory":{"data":{"items":[]}},"characters":{"data":{"c1":{"characterId":"c1","classType":2,"light":550,"dateLastPlayed":"2026-11-25T00:00:00Z","emblemBackgroundPath":""}}},
   "characterInventories":{"data":{"c1":{"items":[{"itemHash":H,"itemInstanceId":"b","state":0,"bucketHash":KIN}]}}},"characterEquipment":{"data":{"c1":{"items":[]}}},"characterLoadouts":{"data":{"c1":{"loadouts":[]}}},
   "itemComponents":{"instances":{"data":{"b":{"primaryStat":{"value":550},"gearTier":3}}},"sockets":{"data":{"b":socks()}},"reusablePlugs":{"data":{"b":reus()} if MODE['reuse'] else {}},"stats":{"data":{"b":{"stats":{}}}}}}
HDR={"access-control-allow-origin":"*","access-control-allow-headers":"*","content-type":"application/json"}
SHOTS=[_paths.OUT]+([os.environ['ITEMEDITOR_SHOTS']] if os.environ.get('ITEMEDITOR_SHOTS') else [])

async def run(p, engine, base, errs, counts):
  def check(c, what):
    print(('ok   ' if c else 'FAIL ') + engine + ': ' + what)
    if not c: errs.append(engine + ': ' + what)
  MODE['reuse']=True; log=[]
  b=await getattr(p, engine).launch()
  ctx=await b.new_context(viewport={'width':1400,'height':1000}, service_workers='block')
  async def route(rt):
    u=rt.request.url
    bungie=urlsplit(u).hostname in ('www.bungie.net','bungie.net')
    if u.startswith(base): return await rt.continue_()
    if rt.request.method=='OPTIONS': return await rt.fulfill(status=204, headers=HDR)
    if u.endswith(('.png','.jpg','.webp')): return await rt.fulfill(body=b'')
    log.append(u)
    if '/Manifest/DestinyInventoryItemDefinition/' in u: body=ok(full.get(int(u.rstrip('/').split('/')[-1]),{"displayProperties":{}}))
    elif '/Manifest/DestinyPlugSetDefinition/' in u: body=ok({"reusablePlugItems":[{"plugItemHash":h,"currentlyCanRoll":True} for h in plugsets[int(u.rstrip('/').split('/')[-1])]]})
    elif '/Manifest/Destiny' in u and u.rstrip('/').split('/')[-1].isdigit(): body=ok({"displayProperties":{"name":""},"itemCount":50,"scaledStats":[]})
    elif 'Destiny2/Manifest' in u: body=ok({"version":"v3","jsonWorldComponentContentPaths":{"en":{"DestinyInventoryItemLiteDefinition":"/common/lite.json"}}})
    elif 'lite.json' in u: body=lite
    elif 'GetMembershipsForCurrentUser' in u: body=ok({"destinyMemberships":[{"membershipType":3,"membershipId":"42"}],"primaryMembershipId":"42","bungieNetUser":{"membershipId":"99","uniqueName":"Tester#0001"}})
    elif '/Item/' in u: body=ok({"characterId":"c1","item":{"data":{"itemHash":H,"itemInstanceId":"b","bucketHash":KIN}},"instance":{"data":{"primaryStat":{"value":550},"gearTier":3}},"sockets":{"data":socks()},"reusablePlugs":{"data":reus()},"stats":{"data":{"stats":{}}}})
    elif '/Profile/' in u: body=ok(profile())
    elif 'voltron' in u: return await rt.fulfill(body=WL, headers={"access-control-allow-origin":"*"})
    elif bungie: body=ok({})
    else: return await rt.fulfill(body='', headers={"access-control-allow-origin":"*"})
    await rt.fulfill(body=json.dumps(body), headers=HDR)
  await ctx.route('**/*', route)
  pg=await ctx.new_page(); pg.on('pageerror', lambda e: errs.append(engine + ': page error: ' + str(e)))
  async def shot(name, sel=None):
    for d in SHOTS:
      os.makedirs(d, exist_ok=True)
      path=os.path.join(d, 'item_editor_%s_%s.png' % (engine, name))
      await (pg.locator(sel).screenshot(path=path) if sel else pg.screenshot(path=path))
  # leaving a page with a request still open makes WebKit report it as a page error: let the page finish first
  async def settle():
    try: await pg.wait_for_load_state('networkidle', timeout=4000)
    except Exception: pass   # Chromium does not always report idle here; the pause below covers it
    await pg.wait_for_timeout(700)
  async def goto(url, reload=False):
    await settle(); await pg.goto(url)
    if reload: await settle(); await pg.reload()
  reads=lambda start: [u for u in log[start:] if '/Manifest/' in u or '/Item/' in u or 'lite.json' in u]
  await pg.goto(base+'index.html')
  await pg.evaluate("localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'99'}))")
  await goto(base+'index.html#weapons', True); await pg.wait_for_selector('.card[data-open="b"]', timeout=60000); await pg.wait_for_timeout(1200)

  # ---- the full detail view ----
  n0=len(log)
  await pg.click('.card[data-open="b"] .name'); await pg.wait_for_selector('#dbody .perk-o', timeout=30000)
  await pg.wait_for_selector('#dbody .perk-o .ie-t-pve', timeout=10000)
  counts[engine+' detail open']=len(reads(n0))
  label=lambda h: pg.get_attribute('#dbody .perk-o[data-plug="%d"]' % h, 'aria-label')
  detail={h: await label(h) for h in (REC,FT,KILL,OFA)}
  check('Installed on this copy' in detail[REC], 'detail: installed perk says so')
  check('Available on this copy' in detail[FT] and 'Recommended for PvE' in detail[FT], 'detail: a perk the copy has: available, PvE recommendation (%s)' % detail[FT])
  check('Not on this copy: planning only' in detail[KILL] and 'PvP' in detail[KILL], 'detail: a perk the copy lacks is a possible roll, with its PvP mark (%s)' % detail[KILL])
  sep=await pg.evaluate("(()=>{const c=[...document.querySelectorAll('#dbody .pcol')][2], k=[...c.children]; const s=k.findIndex(e=>e.classList.contains('ie-sep')); return {text: s<0?'':k[s].textContent, after: s<0?[]:k.slice(s+1).map(e=>+e.dataset.plug)}})()")
  check(sep['text']=='Possible' and sep['after']==[KILL], 'detail: possible rolls are kept apart under their own heading (%s)' % sep)
  copyline=await pg.inner_text('#dbody .ie-copy')
  check('This copy' in copyline and 'Tier 3' in copyline and 'Power 550' in copyline and 'Read ' in copyline and 'ID b' in copyline, 'detail: copy line (%s)' % copyline)
  leg=await pg.inner_text('#dbody .ie-legend')
  check(all(w in leg for w in ('Installed','Preview only','On this copy','Possible roll','Not known','PvE pick','PvP pick')), 'detail: legend names every mark')
  await shot('detail_desktop', '#detail .dpanel' if await pg.locator('#detail .dpanel').count() else None)
  await pg.click('#dbody .perk-o[data-plug="%d"]' % FT); await pg.wait_for_timeout(200)
  check('Selected for preview only' in await label(FT) and 'Installed on this copy' in await label(REC), 'detail: a preview pick is labelled preview, the installed one stays installed')
  await pg.click('#dbody .perk-o[data-plug="%d"]' % KILL); await pg.wait_for_timeout(200)
  check(await pg.is_disabled('#dApply'), 'detail: a possible roll can be previewed, never applied')
  await pg.click('#dReset'); await pg.click('#dClose')

  # ---- the roll card (Vault page) ----
  await goto(base+'vault.html'); await pg.wait_for_selector('[data-roll="b"]', timeout=60000); await pg.wait_for_timeout(1200)
  n0=len(log)
  await pg.click('[data-roll="b"]'); await pg.wait_for_selector('#rollPop [data-rollbox="b"] .ie-t-pve', timeout=20000); await pg.wait_for_timeout(700)
  counts[engine+' card open']=len(reads(n0))
  card=await pg.inner_text('#rollPop')
  check('This copy' in card and 'ID b' in card and 'PvE pick' in card, 'card: copy line and legend')
  check(await pg.locator('#rollPop .ie-possible[open]').count()==0 and await pg.locator('#rollPop .ie-col').count()==0, 'card: Possible rolls starts closed, nothing of it drawn')
  alt=lambda h: pg.get_attribute('#rollPop .rp-alt[aria-label^="%s."]' % names[h].replace("'", "\\'"), 'aria-label')
  check(await alt(FT)==detail[FT], 'same words for the same perk on both surfaces (%s | %s)' % (await alt(FT), detail[FT]))
  cur=await pg.inner_text('#rollPop .rp-col:nth-child(3) .rp-cur')
  check('Installed on this copy' in await pg.evaluate("document.querySelector('#rollPop .rp-col:nth-child(3) .rp-cur').textContent"), 'card: installed perk says so (%s)' % cur)
  await shot('card_desktop', '#rollPop')
  # a cold cache for the plug sets, so opening is measured at its worst (the detail view above had read them)
  await pg.evaluate("(async()=>{ for (const h of [501,502,503,504]){ await cacheSet('ent:DestinyPlugSetDefinition:'+h, null); entMem.delete('DestinyPlugSetDefinition:'+h); } })()")
  n0=len(log)
  await pg.focus('#rollPop .ie-possible > summary'); await pg.keyboard.press('Enter')
  await pg.wait_for_selector('#rollPop .ie-col li', timeout=20000); await pg.wait_for_timeout(600)
  opened=reads(n0); counts[engine+' possible rolls opened']=len(opened)
  check(len(opened)==4 and all('DestinyPlugSetDefinition' in u or u.rstrip('/').endswith('/%d' % H) for u in opened), 'card: opening reads only the four plug sets, nothing per perk (%d)' % len(opened))
  words=lambda n: pg.evaluate("(n)=>{const li=[...document.querySelectorAll('#rollPop .ie-col li')].find(e=>e.querySelector('.ie-n').textContent===n); return li ? n + li.querySelector('.ie-sr').textContent : ''}", n)
  check(await words("Kill Clip")==detail[KILL], 'card possible roll: the same words as the detail view (%s)' % await words("Kill Clip"))
  check(await words("Reconstruction")==detail[REC] and await words("One for All")==detail[OFA], 'card possible rolls: installed perks match the detail view')
  inside=await pg.evaluate("document.querySelectorAll('#rollPop .ie-possible :is(button, [data-swap], [data-modset], input, select)').length")
  check(inside==0, 'card: nothing in Possible rolls can be chosen or applied')
  await shot('card_possible_desktop', '#rollPop')
  await shot('possible_rolls', '#rollPop .ie-possible')
  n0=len(log); await pg.keyboard.press('Enter'); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(400)
  check(not reads(n0), 'card: closing and opening again reads nothing')
  check(not [u for u in log if '/Actions/' in u], 'no item action was sent')

  # ---- a vendor's roll: its own words, never "installed on this copy" ----
  vendor=await pg.evaluate("""async([H,cur,rp])=>{ window.vendorRoll=()=>({vendor:true, stats:{}, ins:{}, sockets:cur.map(h=>({plugHash:h,isVisible:true})), reuse:Object.fromEntries(Object.entries(rp).map(([k,l])=>[k,l.map(h=>({plugItemHash:h,canInsert:true,enabled:true}))]))});
    const d=document.createElement('div'); d.id='vt'; d.innerHTML=await rollHtmlFor('v:1:0:'+H, H); document.body.appendChild(d);
    const out={text:d.textContent, labels:[...d.querySelectorAll('.rp-alt')].map(e=>e.getAttribute('aria-label'))}; d.remove(); return out; }""", [H,CUR,RP])
  check('Active on this vendor roll' in vendor['text'] and 'Installed on this copy' not in vendor['text'], 'vendor roll: the active perk is not called installed on your copy')
  check(any('Also on this vendor roll' in l for l in vendor['labels']) and not [l for l in vendor['labels'] if 'Possible roll' in l or 'not selectable now' in l], 'vendor roll: its other perks are on the roll (%s)' % vendor['labels'][:2])

  # ---- phones ----
  for w in (390, 320):
    await pg.set_viewport_size({'width':w,'height':800}); await pg.wait_for_timeout(500)
    over=await pg.evaluate("(()=>{const r=document.getElementById('rollPop'); const inner=r.querySelector('[data-item-body]')||r; const R=r.getBoundingClientRect(); return {wide: inner.scrollWidth-inner.clientWidth, off: [...r.querySelectorAll('.ie-copy,.ie-legend li,.ie-col li,.rp-alt,.ie-tags')].filter(e=>{const b=e.getBoundingClientRect(); return b.width && (b.right>R.right+1||b.left<R.left-1)}).length, doc: document.documentElement.scrollWidth-document.documentElement.clientWidth}})()")
    check(over['wide']<=1 and over['off']==0 and over['doc']<=1, 'card %d px: nothing runs off sideways (%s)' % (w, over))
    await shot('card_%d' % w)
    await pg.evaluate("document.querySelector('#rollPop .ie-possible').scrollIntoView()"); await shot('possible_%d' % w)
  await pg.evaluate("document.querySelector('#rollPop [data-rpclose]').click()")
  await goto(base+'index.html#weapons'); await pg.wait_for_selector('.card[data-open="b"]', timeout=60000); await pg.wait_for_timeout(800)
  await pg.click('.card[data-open="b"] .name'); await pg.wait_for_selector('#dbody .perk-o .ie-t-pve', timeout=30000)
  for w in (390, 320):
    await pg.set_viewport_size({'width':w,'height':800}); await pg.wait_for_timeout(500)
    over=await pg.evaluate("(()=>{const r=document.getElementById('dbody'); const R=r.getBoundingClientRect(); return {off: [...r.querySelectorAll('.ie-copy,.ie-legend li,.perk-o,.ie-sep,.ie-tags')].filter(e=>{const b=e.getBoundingClientRect(); return b.width && (b.right>R.right+1||b.left<R.left-1)}).length, doc: document.documentElement.scrollWidth-document.documentElement.clientWidth}})()")
    check(over['off']==0 and over['doc']<=1, 'detail %d px: nothing runs off sideways (%s)' % (w, over))
    await pg.evaluate("document.querySelector('#dbody .pcols').scrollIntoView()"); await shot('detail_%d' % w)

  # ---- Bungie sends no reusable plugs for the copy: not known, never "not on this copy" ----
  await pg.set_viewport_size({'width':1400,'height':1000}); MODE['reuse']=False
  await goto(base+'index.html#weapons', True); await pg.wait_for_selector('.card[data-open="b"]', timeout=60000); await pg.wait_for_timeout(1000)
  await pg.click('.card[data-open="b"] .name'); await pg.wait_for_selector('#dbody .perk-o', timeout=30000); await pg.wait_for_timeout(300)
  all_labels=await pg.eval_on_selector_all('#dbody .perk-o', "e=>e.map(x=>x.getAttribute('aria-label'))")
  check(not [l for l in all_labels if 'Not on this copy' in l] and any('Not known whether this copy has it' in l for l in all_labels), 'no reusable plug data: not known, never "not on this copy"')
  check('Installed on this copy' in await label(REC), 'no reusable plug data: the installed perk is still known')
  await pg.click('#dClose')
  await goto(base+'vault.html'); await pg.wait_for_selector('[data-roll="b"]', timeout=60000); await pg.wait_for_timeout(1000)
  await pg.click('[data-roll="b"]'); await pg.wait_for_selector('#rollPop [data-rollbox="b"] .ie-legend', timeout=20000)
  nodata=await pg.inner_text('#rollPop')
  check('sent no other perks for this copy' in nodata and 'Not known' in nodata, 'card with no reusable plug data: says so and has the legend')
  await b.close()

async def main():
  errs=[]; counts={}
  srv, base = localserver.start()
  try:
    async with async_playwright() as p:
      for engine in ('chromium','webkit'):
        try: await run(p, engine, base, errs, counts)
        except Exception as e: errs.append(engine + ': ' + str(e)[:600])
  finally: srv.shutdown()
  print('requests', json.dumps(counts))
  print('errors', errs)
asyncio.run(main())
