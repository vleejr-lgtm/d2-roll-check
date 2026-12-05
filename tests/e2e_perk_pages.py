"""Task 03A: Apply god perks and perk switching on every owned weapon surface (Vault, Characters, Postmaster, roll cards),
with a mocked, stateful Bungie. Off by default (perk buttons too), the shared panel in the roll card (activity, rolls,
review, apply, restore), explanations for vault / Postmaster copies (never moved automatically), single perk clicks with
stages (Validating, Applying, Verifying with Bungie, Applied / Failed / Unconfirmed), duplicate clicks, slow Bungie,
timeout, account switch, the copy re-rated where it is (no inventory scan) and the same label on other pages, one
evaluation section on the Characters popover, public Lookup read-only, mobile. Fixtures only."""
import json, asyncio, time, copy
from playwright.async_api import async_playwright
OPEN_DRAWERS = "new MutationObserver(() => document.querySelectorAll('details.drawer:not([open]), details.tagpop:not([open])').forEach(d => d.open = true)).observe(document, { subtree: true, childList: true });"
H=3001598094
BAR,MAG,FT,RS,REC,OFA,ARROW2,ALLOY,OUT,RAM=839105230,2420895100,1354429876,3966416502,11,12,555001,1561002382,15,16
KIN=1498876634
names={BAR:"Arrowhead Brake",MAG:"Appended Mag",FT:"Fourth Time's the Charm",RS:"Rolling Storm",REC:"Reconstruction",OFA:"One for All",ARROW2:"Fluted Barrel",ALLOY:"Alloy Magazine",13:"Tier 5: Handling",14:"Tier 1: Stability",900:"Rapid-Fire Frame",OUT:"Outlaw",RAM:"Rampage"}
types={BAR:"Barrel",ARROW2:"Barrel",MAG:"Magazine",ALLOY:"Magazine",13:"Masterwork",14:"Masterwork",900:"Intrinsic"}
lite={str(H):{"displayProperties":{"name":"21% Delirium","icon":"/x.png"},"itemTypeDisplayName":"Machine Gun","itemType":3,"inventory":{"tierType":5,"bucketTypeHash":KIN}}}
full={}
for h,n in names.items():
  lite[str(h)]={"displayProperties":{"name":n,"icon":"/p.png"},"itemTypeDisplayName":types.get(h,"Trait"),"itemType":19}
  full[h]={"hash":h,"displayProperties":{"name":n,"icon":"/p.png","description":n+"."},"itemTypeDisplayName":types.get(h,"Trait"),"investmentStats":[]}
full[13]["plug"]={"plugCategoryIdentifier":"v400.plugs.weapons.masterworks.stat.handling"}; full[14]["plug"]={"plugCategoryIdentifier":"v400.plugs.weapons.masterworks.stat.stability"}
full[900]["plug"]={"plugCategoryIdentifier":"intrinsics"}
full[H]={"hash":H,"displayProperties":{"name":"21% Delirium","icon":"/x.png"},"itemTypeDisplayName":"Machine Gun","itemTypeAndTierDisplayName":"Legendary Machine Gun","inventory":{"tierType":5},
 "investmentStats":[],"stats":{"statGroupHash":77,"stats":{}},
 "sockets":{"socketEntries":[{"singleInitialItemHash":900},{"randomizedPlugSetHash":501},{"randomizedPlugSetHash":502},{"randomizedPlugSetHash":503},{"randomizedPlugSetHash":504},{"singleInitialItemHash":13}],
  "socketCategories":[{"socketCategoryHash":3956125808,"socketIndexes":[0]},{"socketCategoryHash":4241085061,"socketIndexes":[1,2,3,4,5]}]}}
plugsets={501:[BAR,ARROW2],502:[MAG,ALLOY],503:[FT,REC,OUT],504:[RS,OFA,RAM]}
line=lambda b,m,t1,t2: 'dimwishlist:item=%d&perks=%d,%d,%d,%d\n' % (H,b,m,t1,t2)
WL=('title:A\n//notes:pandapaxxy (PvE): Fourth Time + Rolling Storm |tags:pve\n'+line(BAR,MAG,FT,RS)+'\n'
    'title:B\n//notes:yeezygt (PvE): same pick |tags:pve\n'+line(BAR,MAG,FT,RS)+'\n'
    'title:C\n//notes:aegis (PvE): Outlaw + Rampage backup |tags:pve\n'+line(ARROW2,MAG,OUT,RAM)+'\n')
RP={'1':[BAR,ARROW2],'2':[MAG,ALLOY],'3':[REC,FT,OUT],'4':[OFA,RS,RAM]}
PM=215593132
START={'b':{'cur':[900,BAR,MAG,REC,OFA,14],'char':'c1','b':KIN},'v':{'cur':[900,BAR,MAG,REC,OFA,14],'char':None,'b':138197802},'p':{'cur':[900,BAR,MAG,REC,OFA,14],'char':'c1','b':PM}}
SRV={}; MODE={'delay':0.05,'act_delay':0.15,'answer':True,'ignore':False}
calls=[]; reads=[]
ok=lambda r:{"ErrorCode":1,"Response":r}
def reset(): SRV.clear(); SRV.update(copy.deepcopy(START))
def socks(i): return {"sockets":[{"plugHash":h,"isVisible":True,"isEnabled":True} for h in SRV[i]['cur']]}
def reus(i): return {"plugs":{k:[{"plugItemHash":h,"canInsert":True,"enabled":True} for h in v] for k,v in RP.items()}}
def item(i):
  st=SRV[i]; r={"item":{"data":{"itemHash":H,"itemInstanceId":i,"location":4 if st['b']==PM else 1 if st['char'] else 2,"bucketHash":st['b']}},"instance":{"data":{"primaryStat":{"value":550}}},
    "sockets":{"data":socks(i)},"reusablePlugs":{"data":reus(i)},"stats":{"data":{"stats":{}}}}
  if st['char']: r['characterId']=st['char']
  return r
def profile():
  inv=[{"itemHash":H,"itemInstanceId":i,"state":0,"bucketHash":SRV[i]['b']} for i in SRV if SRV[i]['char']]
  vault=[{"itemHash":H,"itemInstanceId":i,"state":0,"bucketHash":138197802} for i in SRV if not SRV[i]['char']]
  return {"profileInventory":{"data":{"items":vault}},"characters":{"data":{"c1":{"characterId":"c1","classType":2,"light":550,"dateLastPlayed":"2026-11-25T00:00:00Z","emblemBackgroundPath":""}}},
   "characterInventories":{"data":{"c1":{"items":inv}}},"characterEquipment":{"data":{"c1":{"items":[]}}},"characterLoadouts":{"data":{"c1":{"loadouts":[]}}},
   "itemComponents":{"instances":{"data":{i:{"primaryStat":{"value":550}} for i in SRV}},"sockets":{"data":{i:socks(i) for i in SRV}},"reusablePlugs":{"data":{i:reus(i) for i in SRV}},"stats":{"data":{i:{"stats":{}} for i in SRV}}}}
reset()

async def main():
  errs=[]
  def check(c, what):
    print(('ok   ' if c else 'FAIL ') + what)
    if not c: errs.append(what)
  async with async_playwright() as p:
    b=await p.chromium.launch(args=['--disable-web-security'])
    ctx=await b.new_context(viewport={'width':1400,'height':1000}); await ctx.add_init_script(OPEN_DRAWERS)
    async def route(rt):
      u=rt.request.url; kind=None
      if '/Manifest/DestinyInventoryItemDefinition/' in u: body=ok(full.get(int(u.rstrip('/').split('/')[-1]),{"displayProperties":{}}))
      elif '/Manifest/DestinyPlugSetDefinition/' in u: body=ok({"reusablePlugItems":[{"plugItemHash":h,"currentlyCanRoll":True} for h in plugsets[int(u.rstrip('/').split('/')[-1])]]})
      elif '/Manifest/Destiny' in u and u.rstrip('/').split('/')[-1].isdigit(): body=ok({"displayProperties":{"name":""},"itemCount":50,"scaledStats":[]})
      elif 'Destiny2/Manifest' in u: body=ok({"version":"v3","jsonWorldComponentContentPaths":{"en":{"DestinyInventoryItemLiteDefinition":"/common/lite.json"}}})
      elif 'lite.json' in u: return await rt.fulfill(body=json.dumps(lite), headers={"access-control-allow-origin":"*","content-type":"application/json"})
      elif 'GetMembershipsForCurrentUser' in u: body=ok({"destinyMemberships":[{"membershipType":3,"membershipId":"42"}],"primaryMembershipId":"42","bungieNetUser":{"membershipId":"99","uniqueName":"Tester#0001"}})
      elif '/Item/' in u:
        i=u.split('/Item/')[1].split('/')[0]; reads.append((i, u.split('components=')[-1], time.time())); body=ok(item(i)); await asyncio.sleep(MODE['delay'])
      elif '/Profile/' in u: body=ok(profile())
      elif '/Actions/' in u:
        req=json.loads(rt.request.post_data); calls.append((u.split('/Actions/')[1].strip('/'), req, time.time()))
        await asyncio.sleep(MODE['act_delay'])
        if 'InsertSocketPlugFree' in u and not MODE['ignore']: SRV[req['itemId']]['cur'][req['plug']['socketIndex']]=req['plug']['plugItemHash']
        body=ok({"item":item(req['itemId'])} if MODE['answer'] else 0)
      elif 'voltron' in u: return await rt.fulfill(body=WL, headers={"access-control-allow-origin":"*"})
      elif 'raw.githubusercontent' in u or '/intel/' in u: return await rt.fulfill(body="", headers={"access-control-allow-origin":"*"})
      elif u.endswith(('.png','.jpg','.webp')): return await rt.fulfill(body=b'')
      else: return await rt.continue_()
      try: await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin":"*","content-type":"application/json"})
      except Exception: pass   # the page gave up waiting (timeout test)
    await ctx.route('**/*', route)
    pg=await ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
    base='file:///home/claude/godroll-checker/'
    await pg.goto(base+'index.html')
    await pg.evaluate("localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'99'})); localStorage.setItem('applyPerks','0')")   # 05H hotfix: read only chosen first
    # My Weapons scan: rates every copy and saves the recommendations other pages use (wlSlim)
    await pg.goto(base+'index.html#weapons'); await pg.reload(); await pg.wait_for_selector('.card', timeout=60000); await pg.wait_for_timeout(1500)
    check(await pg.evaluate("(async()=>!!(await cacheGet('wlSlim')))()"), 'My Weapons saved the recommendations for other pages')
    v_before = await pg.evaluate("WeaponEval.saved('b').v")

    # ---- Vault page, perk changes off (the default) ----
    await pg.goto(base+'vault.html'); await pg.wait_for_selector('[data-roll="b"]', timeout=60000); await pg.wait_for_timeout(800)
    async def wait_result():
      # the final state of a single perk click, on whichever status line carries it (the card may have been redrawn)
      for _ in range(80):
        t = await pg.evaluate("[...document.querySelectorAll('#rollPop .rp-st')].map(e=>e.textContent).find(x=>/^(Applied|Failed|Unconfirmed)/.test(x))||''")
        if t: return t
        await pg.wait_for_timeout(250)
      print('DIAG rp-st:', await pg.evaluate("[...document.querySelectorAll('.rp-st')].map(e=>e.textContent)"), '| status:', await pg.inner_text('#status'), '| pop hidden:', await pg.evaluate("document.getElementById('rollPop').classList.contains('hidden')"))
      return ''
    async def apply_pick(sel, ok=True):
      # 05L: a click selects; Apply in game, then the confirmation
      await pg.click(sel); await pg.wait_for_selector('#rollPop [data-pendapply="perks"]', timeout=10000)
      await pg.click('#rollPop [data-pendapply="perks"]')
      for _ in range(40):
        if await pg.locator('.uic #uicOk').count():
          if ok: await pg.click('#uicOk')
          return True
        if await pg.evaluate("[...document.querySelectorAll('#rollPop .rp-st')].some(e => /Not sent|Failed|Unconfirmed|Sign|account/.test(e.textContent))"): return False
        await pg.wait_for_timeout(150)
      return False
    async def open_roll(i):
      await pg.evaluate("document.getElementById('rollPop') && document.getElementById('rollPop').classList.add('hidden')")
      await pg.click('[data-roll="%s"]' % i); await pg.wait_for_selector('#rollPop [data-rollbox="%s"]' % i, timeout=20000); await pg.wait_for_timeout(200)
    await open_roll('b')
    card = await pg.inner_text('#rollPop')
    check('In-game changes are off' in card and 'Settings' not in card, 'off: the roll card says how to turn it on (05H hotfix: Allow In-Game Changes)')
    check(await pg.locator('#rollPop [data-swap]').count() == 0 and await pg.locator('#rollPop .rp-alt[disabled]').count() > 0, 'off: perk buttons are not clickable')
    n0 = len(calls)
    await pg.evaluate("document.querySelector('#rollPop .rp-alt').click()"); await pg.wait_for_timeout(300)
    check(len(calls) == n0, 'off: clicking a perk sends nothing')

    # ---- turn it on (Settings, General), back to the Vault ----
    await pg.evaluate("setGameChanges(localStorage.getItem('acctOwner'), true, 'user')")   # 05H hotfix: the one Allow In-Game Changes setting
    await pg.goto(base+'vault.html'); await pg.wait_for_selector('[data-roll="b"]', timeout=60000); await pg.wait_for_timeout(800)
    await open_roll('b')
    btn = pg.locator('#rollPop [data-apopen]')
    check(await btn.count() == 1 and 'Review recommended perks (2)' in await btn.inner_text(), 'on: prominent Review recommended perks (2) on the roll card')
    nr = len(reads); await btn.click(); await pg.wait_for_selector('#rollPop .apbox [data-ap="review"]', timeout=20000)
    txt = await pg.inner_text('#rollPop .apbox')
    check('Activity' in txt and 'Confidence' in txt and 'alternative' in txt.lower(), 'shared panel in the Vault roll card: activity, confidence, alternatives')
    check(len([1 for r in reads[nr:] if r[0] == 'b']) == 0 and len(calls) == n0, 'opening the panel: no item read, no write (preview from the page data)')
    rows = await pg.eval_on_selector_all('#rollPop .aplist li', "e=>e.map(r=>r.querySelector('.apst').innerText)")
    check(rows.count('Will change') == 2, 'preview: two perk changes (%s)' % rows)
    await pg.click('#rollPop [data-ap="review"]'); await pg.wait_for_selector('#rollPop [data-ap="go"]', timeout=10000)
    check(len([1 for r in reads[nr:] if r[0] == 'b']) == 1 and len(calls) == n0, 'Review: one read of the exact copy, no write')
    # a duplicate role from the last scan that the change makes stale (potentially redundant)
    await pg.evaluate("(()=>{const v=JSON.parse(localStorage.getItem('verdicts:weapons')); v.m.b[5].dr=1; v.m.b[5].d=[]; localStorage.setItem('verdicts:weapons', JSON.stringify(v)); WeaponEval.forgetSaved();})()")
    nr = len(reads); t0 = time.time()
    await pg.evaluate("(()=>{const g=document.querySelector('#rollPop [data-ap=\"go\"]'); g.click(); g.click();})()")
    await pg.wait_for_selector('#rollPop .aprep', timeout=20000); t1 = time.time()
    ins = [c for c in calls[n0:] if c[0].startswith('Items/InsertSocketPlugFree')]
    check(len(ins) == 2 and len(calls) - n0 == 2, 'Apply from the Vault roll card: two changes, double click ignored')
    rb = [r for r in reads[nr:] if r[0] == 'b' and '305' in r[1]]
    check(len(rb) == 1, 'one read before writing; each change confirmed by Bungie\'s answer, no read back needed (%d reads)' % len(rb))
    rep = await pg.inner_text('#rollPop .aprep'); print('report:', rep.replace('\n', ' | ')[:200], '| %.2fs' % (t1 - t0))
    check('Applied and confirmed by Bungie' in rep and 'Bungie' in rep and 'app' in rep, 'report: applied, with Bungie and app time')
    await pg.wait_for_timeout(600)
    cur = await pg.eval_on_selector_all('#rollPop [data-rollbox="b"] .rp-cur b', 'e=>e.map(x=>x.textContent)')
    check("Fourth Time's the Charm" in cur and 'Rolling Storm' in cur, 'roll card redrawn with the new perks (%s)' % cur)
    sv = await pg.evaluate("(()=>{const v=JSON.parse(localStorage.getItem('verdicts:weapons')).m.b; return {v: v[0], st: v[5].st || '', ch: v[5].ch, pk: v[5].pk}})()")
    print('saved after:', sv)
    check(not sv['st'] and sv['ch'] == [] and "Fourth Time's the Charm" in ' '.join(sv['pk']), 'copy re-rated where it is: saved verdict updated, nothing left to select, not marked stale')
    dup = await pg.evaluate("(()=>{const c=JSON.parse(localStorage.getItem('verdicts:weapons')).m.b[5]; const r=WeaponView.fromSaved('b', {locked:false}); return {dr: 'dr' in c, d: 'd' in c, red: r.redundant, best: r.dupBest, cl: r.cl, junk: /junk/i.test(JSON.stringify(c))}})()")
    print('duplicate role after:', dup)
    check(not dup['dr'] and not dup['d'] and not dup['red'] and dup['best'] == [], 'the stale duplicate role is dropped after the change (no "potentially redundant" carried over)')
    check(dup['cl'] != 'candidate' and not dup['junk'], 'no cleanup candidate and no junk suggestion from a stale duplicate role (cl=%s)' % dup['cl'])
    check(await pg.locator('#rollPop [data-ap="restore"]').count() == 1, 'restore offered in the roll card')
    await pg.locator('#rollPop .rp').screenshot(path='/home/claude/tests/perk_vault_card_applied.png')
    # restore, confirmed again
    nc = len(calls); await pg.click('#rollPop [data-ap="restore"]'); await pg.wait_for_selector('#rollPop [data-ap="go"]', timeout=10000)
    check(len(calls) == nc, 'restore: plan first, nothing sent')
    await pg.click('#rollPop [data-ap="go"]'); await pg.wait_for_selector('#rollPop .aprep', timeout=20000)
    check(SRV['b']['cur'][3] == REC and SRV['b']['cur'][4] == OFA, 'restored after confirmation')

    # ---- single perk: select, Apply, confirm; stages, one call, confirmed by Bungie's answer ----
    MODE['act_delay'] = 1.2
    await open_roll('b')
    nr, nc = len(reads), len(calls)
    sel = '#rollPop [data-swap*="|3|%d|"]' % FT
    await pg.click(sel); await pg.wait_for_timeout(400)
    check(len(calls) == nc, 'a perk click only selects: nothing sent')
    await pg.click('#rollPop [data-pendapply="perks"]'); await pg.wait_for_selector('.uic #uicOk', timeout=10000)
    check(len(calls) == nc, 'nothing sent while the confirmation is open')
    await pg.click('#uicOk')
    await pg.wait_for_timeout(250)
    stage = await pg.evaluate("(document.querySelector('#rollPop .rp-st')||{}).textContent||''")
    check(stage in ('Validating…', 'Applying…', 'Verifying with Bungie…'), 'Apply acknowledged at once with a stage (%s)' % stage)
    await pg.evaluate("document.querySelectorAll('#rollPop .rp-alt').forEach(x=>x.click())"); await pg.wait_for_timeout(100)
    res = await wait_result()
    check(res.startswith('Applied') and len(calls) - nc == 1, 'single click: Applied, one call even with clicks on other perks of the same copy (%s, %d)' % (res, len(calls) - nc))
    check(len([r for r in reads[nr:] if r[0] == 'b' and '305' in r[1]]) >= 1, 'Apply reads the copy first (the review and the run work from Bungie data)')
    check(SRV['b']['cur'][3] == FT, 'the copy has the clicked perk')
    MODE['act_delay'] = 0.15
    # timeout: Bungie never answers in time -> Unconfirmed, read again, nothing more sent
    await pg.evaluate("PerkPanel.TIMEOUT.write = 400"); MODE['act_delay'] = 1.0; MODE['ignore'] = True
    await open_roll('b'); nr, nc = len(reads), len(calls)
    await apply_pick('#rollPop [data-swap*="|4|%d|"]' % RS)
    res = await wait_result()
    check(res.startswith('Unconfirmed') and len(calls) - nc == 1 and len([r for r in reads[nr:] if r[0] == 'b']) >= 1, 'timeout: Unconfirmed, the copy read again, no second write (%s)' % res)
    await pg.evaluate("PerkPanel.TIMEOUT.write = 20000"); MODE['act_delay'] = 0.15; MODE['ignore'] = False
    # account switched after the page read: refused
    await open_roll('b'); nc = len(calls)
    await pg.evaluate("localStorage.setItem('acctOwner', '77:5')")
    await apply_pick('#rollPop [data-swap*="|4|%d|"]' % RS)
    await pg.wait_for_function("(()=>{const e=document.querySelector('#rollPop .rp-st'); return e && /Applied|Failed|Unconfirmed|Sign|account/.test(e.textContent)})()", timeout=20000)
    check(len(calls) == nc, 'account changed: the perk click sends nothing')
    await pg.evaluate("localStorage.setItem('acctOwner', '99:42')")

    # ---- vault copy and Postmaster copy: explained, never moved ----
    await pg.goto(base+'vault.html'); await pg.wait_for_selector('[data-roll="v"]', timeout=60000); await pg.wait_for_timeout(800)
    await open_roll('v'); nc = len(calls)
    if await pg.locator('#rollPop [data-apopen]').count(): await pg.click('#rollPop [data-apopen]')
    await pg.wait_for_selector('#rollPop .apbox', timeout=20000)
    txt = await pg.inner_text('#rollPop .apbox')
    check('in the vault' in txt and 'Nothing moves on its own' in txt, 'vault copy: explained, Move buttons offered, nothing moves')
    check(await pg.locator('#rollPop [data-rmove]').count() >= 1, 'explicit Move to a character button available')
    check(len(calls) == nc and not [c for c in calls if 'Transfer' in c[0] or 'Pull' in c[0]], 'no transfer or pull was sent')
    if await pg.locator('#rollPop [data-swap*="|3|%d|"]' % FT).count(): await apply_pick('#rollPop [data-swap*="|3|%d|"]' % FT)
    await pg.wait_for_timeout(600)
    st = await pg.evaluate("(document.querySelector('#rollPop .rp-st')||{}).textContent||''")
    check(len(calls) == nc and ('vault' in st.lower() or st == ''), 'vault copy: a perk click is refused with the reason (%s)' % st)
    if await pg.locator('[data-roll="p"]').count():
      await open_roll('p')
      if await pg.locator('#rollPop [data-apopen]').count(): await pg.click('#rollPop [data-apopen]')
      await pg.wait_for_selector('#rollPop .apbox', timeout=20000)
      check('Postmaster' in await pg.inner_text('#rollPop .apbox'), 'Postmaster copy: explained')
    await pg.set_viewport_size({'width': 390, 'height': 844}); await open_roll('b')
    if await pg.locator('#rollPop [data-apopen]').count(): await pg.click('#rollPop [data-apopen]'); await pg.wait_for_selector('#rollPop .apbox', timeout=20000)
    ov = await pg.evaluate("(()=>{const b=document.querySelector('#rollPop'); return b.scrollWidth - b.clientWidth})()")
    check(ov <= 1, 'mobile: roll card with the panel has no side scroll (%d)' % ov)
    await pg.screenshot(path='/home/claude/tests/perk_vault_mobile.png')
    await pg.set_viewport_size({'width': 1400, 'height': 1000})

    # ---- Characters: one evaluation section, the same label as the Vault, the panel there too ----
    await pg.goto(base+'character.html'); await pg.wait_for_selector('[data-item]', timeout=60000); await pg.wait_for_timeout(1200)
    tile = pg.locator('[data-item="b"]').first
    if await tile.count():
      await tile.click(); await pg.wait_for_selector('#cPop [data-rollbox="b"]', timeout=20000); await pg.wait_for_timeout(300)
      n_sum = await pg.locator('#cPop .wv-sum').count(); n_line = await pg.locator('#cPop .cverd').count()
      check(n_sum == 1 and n_line == 0, 'Characters popover: one evaluation section (%d summary, %d extra line)' % (n_sum, n_line))
      check(await pg.locator('#cPop [data-apopen], #cPop .rp-apply').count() >= 1, 'Characters popover: the Apply god perks action')
      await pg.locator('#cPop').screenshot(path='/home/claude/tests/perk_char_popover.png')
      lab_c = await pg.evaluate("WeaponEval.saved('b').v")
      check(lab_c == await pg.evaluate("JSON.parse(localStorage.getItem('verdicts:weapons')).m.b[5].v"), 'Characters reads the same verdict as the Vault after the change (%s)' % lab_c)
    else: check(False, 'Characters: tile for copy b found')

    # ---- public Lookup: read only ----
    await pg.evaluate("localStorage.removeItem('auth')")
    await pg.goto(base+'index.html#lookup=%d' % H); await pg.reload(); await pg.wait_for_selector('.perk-o', timeout=30000)
    check(await pg.locator('#apMount, #apBox, [data-swap], #dApply').count() == 0, 'public Lookup: no panel, no perk buttons, no Apply')
    bad = [c for c in calls if not c[0].startswith('Items/InsertSocketPlugFree')]
    check(not bad, 'no transfer, equip or lock at any point: %s' % [c[0] for c in bad])
    print('errors', errs); await b.close()
asyncio.run(main())
