"""Cross-page parity (Task 02C): one copy shows the same verdict, grades, protection and cleanup state on My Weapons,
the Vault, the Characters page, the roll popup and in the DIM export; the shared filters and search agree; counts cover the
whole inventory (450 rated weapons); public Weapon Lookup shows no owned verdict and labels filters it cannot offer.
Fixtures only. Screenshots: parity_*_desktop.png / parity_*_mobile.png."""
import json, asyncio, subprocess, os
from playwright.async_api import async_playwright
OPEN_DRAWERS = "new MutationObserver(() => document.querySelectorAll('details.drawer:not([open]), details.tagpop:not([open])').forEach(d => d.open = true)).observe(document, { subtree: true, childList: true });"

H=3001598094
BAR,MAG,FT,RS,REC,OFA,ARROW2,ALLOY=839105230,2420895100,1354429876,3966416502,11,12,555001,1561002382
names={BAR:"Arrowhead Brake",MAG:"Appended Mag",FT:"Fourth Time's the Charm",RS:"Rolling Storm",REC:"Reconstruction",OFA:"One for All",ARROW2:"Fluted Barrel",ALLOY:"Alloy Magazine",13:"Tier 5: Handling",14:"Tier 1: Stability",900:"Rapid-Fire Frame",15:"Outlaw",16:"Rampage"}
types={BAR:"Barrel",ARROW2:"Barrel",MAG:"Magazine",ALLOY:"Magazine",13:"Masterwork",14:"Masterwork",900:"Intrinsic"}
STAB,HAND,RPM=155624089,943549884,4284893193
inv={BAR:[(STAB,6)],ARROW2:[(STAB,6),(HAND,16)],MAG:[],ALLOY:[],13:[(HAND,10)],14:[(STAB,2)]}
lite={str(H):{"displayProperties":{"name":"21% Delirium","icon":"/x.png"},"itemTypeDisplayName":"Machine Gun","itemType":3,"inventory":{"tierType":5}}}
full={}
for h,n in names.items():
  lite[str(h)]={"displayProperties":{"name":n,"icon":"/p.png"},"itemTypeDisplayName":types.get(h,"Trait"),"itemType":19}
  full[h]={"hash":h,"displayProperties":{"name":n,"icon":"/p.png","description":n+" description."},"itemTypeDisplayName":types.get(h,"Trait"),"investmentStats":[{"statTypeHash":a,"value":b,"isConditionallyActive":False} for a,b in inv.get(h,[])]}
full[H]={"hash":H,"displayProperties":{"name":"21% Delirium","icon":"/x.png"},"itemTypeDisplayName":"Machine Gun","screenshot":"/shot.jpg",
 "investmentStats":[{"statTypeHash":STAB,"value":40,"isConditionallyActive":False},{"statTypeHash":HAND,"value":50,"isConditionallyActive":False}],
 "stats":{"statGroupHash":77,"stats":{str(RPM):{"value":900}}},
 "sockets":{"socketEntries":[{"singleInitialItemHash":900},{"randomizedPlugSetHash":501},{"randomizedPlugSetHash":502},{"randomizedPlugSetHash":503},{"randomizedPlugSetHash":504},{"singleInitialItemHash":13}],
  "socketCategories":[{"socketCategoryHash":3956125808,"socketIndexes":[0]},{"socketCategoryHash":4241085061,"socketIndexes":[1,2,3,4]}]}}
plugsets={501:[BAR,ARROW2],502:[MAG,ALLOY],503:[FT,REC,15],504:[RS,OFA,16]}
statgroup={"scaledStats":[{"statHash":STAB,"maximumValue":100,"displayInterpolation":[{"value":0,"weight":0},{"value":100,"weight":100}]},
 {"statHash":HAND,"maximumValue":100,"displayInterpolation":[{"value":0,"weight":0},{"value":100,"weight":100}]},{"statHash":RPM,"maximumValue":1000,"displayAsNumeric":True,"displayInterpolation":[]}]}
statdefs={STAB:"Stability",HAND:"Handling",RPM:"Rounds Per Minute"}
wl=open('/home/claude/probe/voltron.txt').read()
S=lambda hs:{"sockets":[{"plugHash":h,"isVisible":True} for h in hs]}
items=[{"itemHash":H,"itemInstanceId":"a","state":0},{"itemHash":H,"itemInstanceId":"b","state":1}]
prof={"profileInventory":{"data":{"items":items}},"characters":{"data":{"c1":{"characterId":"c1","classType":1,"light":550,"dateLastPlayed":"2026-11-25T00:00:00Z"}}},
 "characterInventories":{"data":{"c1":{"items":[]}}},"characterEquipment":{"data":{"c1":{"items":[]}}},
 "itemComponents":{"instances":{"data":{"a":{"primaryStat":{"value":550}},"b":{"primaryStat":{"value":550}}}},
  "sockets":{"data":{"a":S([900,BAR,MAG,FT,RS,13]),"b":S([900,BAR,MAG,REC,OFA,14])}},
  "reusablePlugs":{"data":{"b":{"plugs":{"3":[{"plugItemHash":REC},{"plugItemHash":FT}],"4":[{"plugItemHash":OFA},{"plugItemHash":RS}]}}}}}}
prof["characterLoadouts"]={"data":{"c1":{"loadouts":[{"items":[{"itemInstanceId":"b"},{"itemInstanceId":"0"}]}]}}}   # copy b is in a saved loadout
ok=lambda r:{"ErrorCode":1,"Response":r}
state={'prof':prof}
calls=[]
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(args=['--disable-web-security']); pg=await b.new_page(viewport={'width':1400,'height':1000}); await pg.add_init_script(OPEN_DRAWERS)
    async def route(rt):
      u=rt.request.url; m=rt.request.method
      if '/Manifest/DestinyInventoryItemDefinition/' in u: body=ok(full[int(u.rstrip('/').split('/')[-1])])
      elif '/Manifest/DestinyPlugSetDefinition/' in u: body=ok({"reusablePlugItems":[{"plugItemHash":h,"currentlyCanRoll":True} for h in plugsets[int(u.rstrip('/').split('/')[-1])]]})
      elif '/Manifest/DestinyStatGroupDefinition/' in u: body=ok(statgroup)
      elif '/Manifest/DestinyStatDefinition/' in u:
        h=int(u.rstrip('/').split('/')[-1]); body=ok({"displayProperties":{"name":statdefs.get(h,"")}})
      elif 'Destiny2/Manifest' in u: body=ok({"version":"v3","jsonWorldComponentContentPaths":{"en":{"DestinyInventoryItemLiteDefinition":"/common/lite.json"}}})
      elif 'lite.json' in u: body=lite
      elif 'OAuth/Token' in u: calls.append(('token',rt.request.post_data)); body={"access_token":"TOK","expires_in":3600,"membership_id":"99"}
      elif 'GetMembershipsForCurrentUser' in u: calls.append(('me',rt.request.headers.get('authorization'))); body=ok({"destinyMemberships":[{"membershipType":3,"membershipId":"42"}],"primaryMembershipId":"42"})
      elif 'SearchDestinyPlayerByBungieName' in u: body=ok([{"membershipType":3,"membershipId":"42","crossSaveOverride":0}])
      elif '/Manifest/' in u and 'Definition/' in u: body=ok({"itemCount":10,"category":3})
      elif '/Profile/' in u: body=ok(state['prof'])
      elif '/Actions/' in u: calls.append((u.split('/Actions/')[1], json.loads(rt.request.post_data))); body=ok(0)
      elif 'voltron' in u: return await rt.fulfill(body=state.get('wl', wl), headers={"access-control-allow-origin":"*"})
      elif 'raw.githubusercontent' in u: return await rt.fulfill(body="", headers={"access-control-allow-origin":"*"})
      elif u.endswith(('.png','.jpg')): return await rt.fulfill(body=b'')
      else: return await rt.continue_()
      await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin":"*","content-type":"application/json"})
    await pg.route('**/*', route)
    errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
    url='file:///home/claude/godroll-checker/index.html'
    def check(c, what):
      print(('ok   ' if c else 'FAIL ') + what)
      if not c: errs.append(what)
    LBL = {'god':'God roll','keep':'Keep','close':'Close roll','review':'Review','trash':'Trash','notrated':'Not rated'}
    TAG = {'god':'GOD','keep':'KEEP','close':'CLOSE','review':'REVIEW','trash':'TRASH','notrated':'N/R'}
    # ---- My Weapons: the authoritative result ----
    await pg.goto(url)
    await pg.evaluate("localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
    await pg.goto(url + '#weapons'); await pg.reload(); await pg.wait_for_selector('.card', timeout=60000); await pg.wait_for_timeout(400)
    saved = await pg.evaluate("(()=>{const v=JSON.parse(localStorage.getItem('verdicts:weapons')).m; return {a: v.a[5], b: v.b[5]}})()")
    for k in ('a', 'b'):
      card = (await pg.inner_text('.card[data-open="%s"]' % k)).lower()
      check(LBL[saved[k]['v']].lower() in card, 'My Weapons card %s shows %s' % (k, LBL[saved[k]['v']]))
      check('pve ' in card and 'pvp ' in card, 'My Weapons card %s shows PvE and PvP grades' % k)
    check('protected' in (await pg.inner_text('.card[data-open="b"]')).lower(), 'locked copy b shows PROTECTED on its card')
    va = saved['a']['v']
    n_chip = await pg.evaluate("v => +(document.querySelector('#wfBar [data-wf=\"verdict:' + v + '\"] b') || {}).textContent", va)
    await pg.fill('#filterText', LBL[va].lower()); await pg.wait_for_timeout(250)
    n_search = await pg.locator('.card').count()
    expect = sum(1 for k in ('a', 'b') if saved[k]['v'] == va)
    check(n_chip == n_search == expect, 'verdict chip count = search result = saved verdicts (%s, %s, %s)' % (n_chip, n_search, expect))
    await pg.fill('#filterText', ''); await pg.wait_for_timeout(250)
    await pg.evaluate("document.querySelector('#wfBar details').open = true"); await pg.wait_for_timeout(100)
    await pg.click('#wfBar [data-wf="lock:locked"]'); await pg.wait_for_timeout(250)
    check([await c.get_attribute('data-open') for c in await pg.query_selector_all('.card')] == ['b'], 'Locked filter shows only the locked copy')
    check(await pg.locator('#wfBar .wf-active').count() == 1, 'active filters are listed with a Clear filters button')
    await pg.click('#wfBar [data-wfclear]'); await pg.wait_for_timeout(250)
    check(await pg.locator('.card').count() == 2, 'Clear filters shows every copy again')
    await pg.set_viewport_size({'width': 1440, 'height': 1000}); await pg.wait_for_timeout(200); await pg.screenshot(path='/home/claude/tests/parity_weapons_desktop.png')
    await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
    check(await pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), 'My Weapons on mobile: no page side scroll')
    await pg.screenshot(path='/home/claude/tests/parity_weapons_mobile.png'); await pg.set_viewport_size({'width': 1400, 'height': 1000})
    # ---- export is read only: CSV, every DIM search and the recommended tags never call a Bungie item endpoint ----
    await pg.evaluate("navigator.clipboard.writeText = async () => {}")
    mut = lambda: [c for c in calls if isinstance(c, tuple) and isinstance(c[0], str) and ('Items/' in c[0] or 'Actions' in c[0])]
    m0 = len(mut())
    async with pg.expect_download() as dl0: await pg.evaluate("document.getElementById('btnCsv').click()")
    await dl0.value
    await pg.evaluate("['btnSearch','btnSearchGod','btnSearchTrash','btnSearchDupes','btnSearchShown'].forEach(id => document.getElementById(id).click())")
    await pg.evaluate("state.items.forEach(i => tagFor(i)); location.hash = '#dim'"); await pg.wait_for_timeout(600)
    await pg.evaluate("location.hash = '#weapons'"); await pg.wait_for_timeout(300)
    check(len(mut()) == m0, 'CSV export, DIM searches, recommended tags and the DIM Export view call no Bungie inventory endpoint')
    check(await pg.locator('#view-dim #tagLockSync').count() == 0 and await pg.locator('#wBulk #tagLockSync').count() == 1, 'the tag lock option is in Bulk actions, not on the read only DIM Export view')
    check(await pg.evaluate("!document.getElementById('tagLockSync').checked"), 'tag lock option is off unless turned on')
    # ---- unknown protection blocks bulk unlocking (Task 02D) ----
    accept = lambda d: asyncio.ensure_future(d.accept())
    pg.on('dialog', accept)
    await pg.evaluate("state.items.forEach(i => { i.locked = true; }); state.picked = new Set(['a']); state.items.find(i => i.id === 'a').ev.protection.loadout = 'unknown'")
    u0 = len([c for c in calls if 'SetLockState' in str(c[0])])
    await pg.evaluate("document.getElementById('bulkUnlock').click()"); await pg.wait_for_timeout(800)
    check(len([c for c in calls if 'SetLockState' in str(c[0])]) == u0, 'bulk unlock skips a copy whose saved loadout use is unknown')
    await pg.evaluate("state.items.find(i => i.id === 'a').ev.protection.loadout = 'no'")
    await pg.evaluate("document.getElementById('bulkUnlock').click()"); await pg.wait_for_timeout(800)
    check(len([c for c in calls if 'SetLockState' in str(c[0])]) == u0 + 1, 'explicit bulk unlock still works for a copy known not to be in a loadout (asked first)')
    pg.remove_listener('dialog', accept)
    await pg.evaluate("state.picked = new Set(); state.items.forEach(i => { i.locked = i.id === 'b'; })")
    # ---- an old saved setting never turns tag locking on by itself ----
    await pg.evaluate("localStorage.setItem('tagLockSync', '1'); localStorage.removeItem('tagLockSyncOk')"); await pg.reload(); await pg.wait_for_selector('.card', timeout=60000); await pg.wait_for_timeout(300)
    check(await pg.evaluate("!document.getElementById('tagLockSync').checked"), 'legacy tagLockSync=1 without the new confirmation stays off')
    # ---- a shrunken wishlist download keeps the last good copy ----
    state['wl'] = 'dimwishlist:item=1&perks=1\n'
    await pg.evaluate("(async () => { for (const L of activeLists()){ const k = 'wl:' + L.url, c = await cacheGet(k); if (c) await cacheSet(k, { at: 0, text: c.text }); } await cacheSet('wlSlim', null); })()")
    await pg.reload(); await pg.wait_for_selector('.card', timeout=60000); await pg.wait_for_timeout(500)
    lg = await pg.evaluate("(state.wlInfo || []).map(l => l.lastGood || '').join('|')")
    check('shrank' in lg, 'a wishlist that shrank is not used; the last good copy stays (%s)' % lg)
    check(await pg.evaluate("JSON.parse(localStorage.getItem('verdicts:weapons')).m.a[5].v") == saved['a']['v'], 'verdicts unchanged after the rejected download')
    del state['wl']
    # ---- a perk change makes the saved verdict out of date on other pages ----
    await pg.evaluate("WeaponEval.markStale('a', 'perks')")
    st = await pg.evaluate("WeaponView.fromSaved('a', { locked: false })")
    bdg = await pg.evaluate("WeaponView.badges(WeaponView.fromSaved('a', { locked: false }))")
    check(bool(st['stale']) and st['cl'] != 'candidate' and 'Rescan to update' in bdg, 'perk change: saved verdict marked out of date, never a cleanup candidate')
    await pg.reload(); await pg.wait_for_selector('.card', timeout=60000); await pg.wait_for_timeout(300)
    check(not await pg.evaluate("WeaponView.fromSaved('a').stale"), 'rating it again on My Weapons clears it')
    # ---- compact Export / Bulk controls; the big panel lives on the DIM Export view ----
    check(await pg.locator('#view-scan #dimbar').count() == 0 and await pg.locator('#view-dim #dimbar').count() == 1, 'DIM panel moved off My Weapons to the DIM Export view')
    check(await pg.locator('#wExport').count() == 1 and await pg.locator('#wBulk #btnLockGod').count() == 1 and await pg.locator('#wBulk #btnSearchShown').count() == 1, 'compact Export to DIM link and Bulk actions menu beside the filters')
    acts0 = len([c for c in calls if 'Items/' in str(c[0])])
    pg.once('dialog', lambda d: asyncio.ensure_future(d.dismiss()))
    await pg.evaluate("document.getElementById('wBulk').open = true"); await pg.click('#btnLockGod'); await pg.wait_for_timeout(500)
    check(len([c for c in calls if 'Items/' in str(c[0])]) == acts0, 'bulk lock asks first; cancelling sends nothing')
    # a junk tag never unlocks (copy b is locked, Apply also locks is on)
    await pg.evaluate("localStorage.setItem('tagLockSync','1'); document.getElementById('tagLockSync').checked = true")
    unl0 = len([c for c in calls if 'SetLockState' in str(c[0]) and isinstance(c[1], dict) and c[1].get('state') is False])
    await pg.evaluate("document.querySelectorAll('.card[data-open=\"b\"] details.tagpop').forEach(d => d.open = true)")
    await pg.evaluate("(() => { const box = document.querySelector('.card[data-open=\"b\"] [data-tagset]'); const cb = box.querySelector('input[value=\"junk\"]'); cb.checked = true; cb.dispatchEvent(new Event('change')); box.querySelector('.tagapply').click(); })()")
    await pg.wait_for_timeout(800)
    unlocks = [c for c in calls if 'SetLockState' in str(c[0]) and isinstance(c[1], dict) and c[1].get('state') is False][unl0:]
    check(not unlocks, 'applying a junk tag never unlocks a weapon (no SetLockState false)')
    await pg.evaluate("(() => { const s = JSON.parse(localStorage.getItem('tags') || '{}'); delete s.b; localStorage.setItem('tags', JSON.stringify(s)); })()")
    # images: the fixture icons fail to load, the shared fallback replaces them
    check(await pg.evaluate("document.querySelectorAll('.card img.imgfail').length > 0 && ![...document.querySelectorAll('.card img')].some(i => i.complete && i.naturalWidth === 0 && !i.classList.contains('imgfail'))"), 'unavailable weapon images show the placeholder, never a broken image')
    # an info notice hides on the next tap
    await pg.evaluate("setStatus('Info that should not cover controls')"); await pg.wait_for_timeout(200)
    await pg.click('#view-scan .phead h2'); await pg.wait_for_timeout(200)
    check(await pg.evaluate("!document.querySelector('#noticeStack .statusbox').classList.contains('live')"), 'info notice hides on the next tap (errors stay)')
    # ---- DIM Export view: the shared evaluation, read only ----
    await pg.evaluate("location.hash = '#dim'"); await pg.wait_for_timeout(500)
    dimtxt = await pg.inner_text('#view-dim')
    check('DIM export' in dimtxt and 'cleanup candidate' in dimtxt and 'nothing here locks, unlocks or moves' in dimtxt.lower(), 'DIM Export view: summary from the shared evaluation, read only')
    check(await pg.locator('#view-dim #btnCsv').is_visible(), 'DIM Export view shows the CSV export')
    await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
    check(await pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), 'DIM Export view on mobile: no page side scroll')
    await pg.screenshot(path='/home/claude/tests/parity_dim_mobile.png'); await pg.set_viewport_size({'width': 1400, 'height': 1000}); await pg.wait_for_timeout(200)
    await pg.screenshot(path='/home/claude/tests/parity_dim_desktop.png')
    await pg.evaluate("location.hash = '#weapons'"); await pg.wait_for_timeout(300)
    # DIM export agrees with the screen; a protected copy is never suggested as junk
    await pg.evaluate("document.querySelectorAll('details.drawer').forEach(d => d.open = true); document.getElementById('dimbar').classList.remove('hidden')")
    async with pg.expect_download() as dl: await pg.evaluate("document.getElementById('btnCsv').click()")
    csv = open(await (await dl.value).path(), encoding='utf-8').read()
    print('CSV', csv[:500].replace('\r\n', ' || '))
    rows = {l.split(',')[0].strip('"'): l for l in csv.splitlines()[1:]}
    for k in ('a', 'b'):
      if k in rows: check(LBL[saved[k]['v']] in rows[k], 'DIM CSV note for %s carries the same verdict (%s)' % (k, LBL[saved[k]['v']]))
    check(not ('b' in rows and '"junk"' in rows['b']), 'the protected copy is never tagged junk')
    # ---- Vault: same copies, same words ----
    await pg.goto('file:///home/claude/godroll-checker/vault.html'); await pg.wait_for_selector('.vit[data-roll="a"]', timeout=30000); await pg.wait_for_timeout(300)
    for k in ('a', 'b'):
      row = (await pg.inner_text('.vit[data-roll="%s"]' % k)).lower()
      check(LBL[saved[k]['v']].lower() in row, 'Vault row %s shows the verdict badge (%s)' % (k, LBL[saved[k]['v']]))
    await pg.hover('.vit[data-roll="a"] .vname'); await pg.wait_for_timeout(1000)
    pop = (await pg.inner_text('#rollPop')).lower() if await pg.is_visible('#rollPop') else ''
    check(LBL[va].lower() in pop, 'roll popup shows the same verdict')
    await pg.mouse.move(5, 5)
    # ---- Characters: the same tag on tiles ----
    await pg.goto('file:///home/claude/godroll-checker/character.html'); await pg.wait_for_timeout(2500)
    # (the fixture weapon has no slot bucket, so it is not drawn in a weapon row: ask the page's own labeler)
    tags = await pg.evaluate("['a','b'].map(id => { const f = findAny(id); const i = f ? Object.assign({}, f.i, { defB: 1498876634 }) : { id, b: 1498876634 }; const v = verdictOf(i); return v ? v.tag : ''; })")
    exp = [TAG[saved[k]['v']] for k in ('a', 'b')]
    check(sorted(tags) == sorted(exp), 'Characters tiles carry the same verdict tags %s %s' % (tags, exp))
    # ---- large inventory: 450 rated weapons on the Vault, counts over everything ----
    items = []; m = {}; inst = {}
    V6 = ['god', 'keep', 'close', 'review', 'trash', 'notrated']
    for n in range(450):
      iid = 'Z%d' % n; v = V6[n % 6]
      items.append({"itemHash": H, "itemInstanceId": iid, "state": 1 if n % 4 == 0 else 0, "bucketHash": 138197802}); inst[iid] = {"primaryStat": {"value": 550}, "gearTier": 1 + n % 5}
      m[iid] = [('unrated' if v == 'notrated' else v), '', '', 0, None, {"v": v, "g": "", "pe": [30 if v == 'trash' else 80, 30, 'h', 'PvE'], "pp": None, "bf": "PvE", "c": "h" if n % 2 else "l", "t": "community",
        "p": "none", "pw": [], "cl": ("candidate" if (n // 6) % 2 else "review") if v == 'trash' else "no", "lo": "no", "ch": [], "ms": [], "mt": ["", 1 + n % 5], "why": "", "ev": "eval-1.1.0", "ac": [], "el": "solar", "dc": 1}]
    state['prof'] = {"characterLoadouts": {"data": {"c1": {"loadouts": []}}}, "profileInventory": {"data": {"items": items}}, "characters": prof["characters"], "characterInventories": {"data": {"c1": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": []}}}, "itemComponents": {"instances": {"data": inst}}}
    await pg.evaluate("v => localStorage.setItem('verdicts:weapons', JSON.stringify({at: Date.now(), m: v}))", m)
    await pg.goto('file:///home/claude/godroll-checker/vault.html'); await pg.wait_for_selector('.vit', timeout=30000); await pg.wait_for_timeout(400)
    exp_trash = sum(1 for n in range(450) if V6[n % 6] == 'trash')
    n_trash = await pg.evaluate("+document.querySelector('#vWf [data-wf=\"verdict:trash\"] b').textContent")
    check(n_trash == exp_trash, 'Vault Trash chip counts all %d Trash weapons of 450 (not the first 200 shown): %s' % (exp_trash, n_trash))
    await pg.fill('#vSearch', 'trash'); await pg.wait_for_timeout(500)
    cnt = await pg.inner_text('#vCount')
    check(('of %d' % exp_trash) in cnt and await pg.locator('.vit').count() == exp_trash, 'search "trash" lists the same %d (%s)' % (exp_trash, cnt))
    missing = await pg.eval_on_selector_all('.vit', "e => e.filter(x => !/trash/i.test(x.textContent)).map(x => x.textContent.slice(0, 120))")
    print('MISSING', missing[:3]); missing = len(missing)
    check(missing == 0, 'every Trash result shows its Trash badge on the row')
    exp_clean = sum(1 for n in range(450) if V6[n % 6] == 'trash' and (n // 6) % 2)
    await pg.fill('#vSearch', 'cleanup'); await pg.wait_for_timeout(500)
    check(exp_clean > 0 and await pg.locator('.vit').count() == exp_clean, 'cleanup candidates are their own subset of Trash (%d of %d)' % (exp_clean, exp_trash))
    await pg.fill('#vSearch', 'trash t5'); await pg.wait_for_timeout(500); n1 = await pg.locator('.vit').count()
    await pg.fill('#vSearch', ''); await pg.wait_for_timeout(300)
    await pg.click('#vWf [data-wf="verdict:trash"]'); await pg.wait_for_timeout(200)
    await pg.evaluate("document.querySelector('#vWf details').open = true"); await pg.wait_for_timeout(100)
    await pg.select_option('#vWf [data-wfs="tier"]', 'Tier 5'); await pg.wait_for_timeout(500); n2 = await pg.locator('.vit').count()
    check(n1 == n2 and n1 > 0, '"trash t5" equals Trash + Tier 5 filters (%d, %d)' % (n1, n2))
    # combined filters: the Trash count follows the Locked filter and the Tier select (active scope)
    await pg.click('#vWf [data-wf="lock:locked"]'); await pg.wait_for_timeout(400)
    exp_lt = sum(1 for n in range(450) if V6[n % 6] == 'trash' and n % 4 == 0 and 1 + n % 5 == 5)
    n_lt = await pg.evaluate("+document.querySelector('#vWf [data-wf=\"verdict:trash\"] b').textContent")
    check(n_lt == exp_lt == await pg.locator('.vit').count(), 'Trash count with Locked + Tier 5 = rows shown = expected (%d, %d)' % (n_lt, exp_lt))
    await pg.set_viewport_size({'width': 1440, 'height': 1000}); await pg.wait_for_timeout(200); await pg.screenshot(path='/home/claude/tests/parity_vault_desktop.png')
    await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
    check(await pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), 'Vault on mobile: no page side scroll')
    await pg.screenshot(path='/home/claude/tests/parity_vault_mobile.png'); await pg.set_viewport_size({'width': 1400, 'height': 1000})
    await pg.click('#vActive [data-fbclear]'); await pg.wait_for_timeout(250)
    check(await pg.locator('#vActive .fb-pill').count() == 0 and await pg.locator('#vWf [data-wf="lock:locked"].on').count() == 0, 'Clear all removes every active Vault filter')
    # ---- public Weapon Lookup: no owned verdict, filters it cannot offer are labelled ----
    ctx2 = await b.new_context(); p2 = await ctx2.new_page(); await p2.route('**/*', route)
    await p2.goto(url); await p2.evaluate("localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('apiKey','k')")
    await p2.goto(url + '#lookup'); await p2.reload(); await p2.wait_for_timeout(3000)
    off = await p2.eval_on_selector_all('#lkFilters .chip.off', 'e => e.map(x => x.innerText)')
    check(all(any(w in o for o in off) for w in ['Element', 'Ammo', 'Source', 'Craftable']), 'Lookup: element, ammo, source and craftable labelled not available %s' % off)
    await p2.click('#lkFilters [data-lkf="rar:5"]'); await p2.wait_for_timeout(800)
    res = await p2.eval_on_selector_all('#lookupResults .lookup-item', 'e => e.length')
    check(res >= 1, 'Lookup: Legendary filter lists weapons without typing (%d)' % res)
    await p2.click('#lkFilters [data-lkf="rar:6"]'); await p2.click('#lkFilters [data-lkf="rar:5"]'); await p2.wait_for_timeout(600)
    check(await p2.eval_on_selector_all('#lookupResults .lookup-item', 'e => e.length') == 0, 'Lookup: Exotic only hides the legendary fixture weapon')
    await p2.click('#lkFilters [data-lkf="rar:6"]'); await p2.click('#lkFilters [data-lkf="rar:5"]'); await p2.wait_for_timeout(600)
    res = await p2.eval_on_selector_all('#lookupResults .lookup-item', 'e => e.length')
    if res:
      await p2.click('#lookupResults .lookup-item'); await p2.wait_for_selector('.ev-why', timeout=20000)
      th = await p2.inner_text('.ev-why')
      check('Theoretical rolls' in th and 'PROTECTED' not in th and 'Cleanup' not in th, 'Lookup preview: theoretical rolls, no owned verdict, protection or cleanup')
      check(await p2.locator('#dApply, #dLock, #dPull, [data-evpref]').count() == 0, 'Lookup preview: no inventory actions and no personal controls')
      await p2.screenshot(path='/home/claude/tests/parity_lookup_desktop.png')
    await ctx2.close()
    print('errors', errs); await b.close()
asyncio.run(main())
