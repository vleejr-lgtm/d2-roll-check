"""Unified weapon evaluation (Task 02B) on the Weapons page: node unit suite (tests/eval_tests.js), then one authoritative
result per copy saved for every page, the six verdict words (no "Dismantle?"), the Why this roll? summary with PvE / PvP
grades and selected vs best rolls, protection kept apart from roll quality. Fixtures only (trimmed Community list)."""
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
      elif '/Profile/' in u: body=ok(prof)
      elif '/Actions/' in u: calls.append((u.split('/Actions/')[1], json.loads(rt.request.post_data))); body=ok(0)
      elif 'voltron' in u: return await rt.fulfill(body=wl, headers={"access-control-allow-origin":"*"})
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
    r = subprocess.run(['node', '/home/claude/godroll-checker/tests/eval_tests.js'], capture_output=True, text=True)
    print(r.stdout[-1500:]); check(r.returncode == 0, 'node eval_tests.js passes')
    await pg.goto(url)
    await pg.evaluate("localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3}))")
    await pg.goto(url + '#weapons'); await pg.reload(); await pg.wait_for_selector('.card', timeout=60000); await pg.wait_for_timeout(400)
    saved = await pg.evaluate("(()=>{const v=JSON.parse(localStorage.getItem('verdicts:weapons')); return {a: v.m.a, b: v.m.b}})()")
    six = ['god','keep','close','review','trash','notrated']
    for k in ('a','b'):
      ev = saved[k][5] if len(saved[k]) > 5 else None
      check(bool(ev) and ev.get('ev') == 'eval-1.1.0' and ev.get('v') in six, 'copy %s: unified result saved by instance id (%s)' % (k, ev and ev.get('v')))
      page_v = saved[k][0]
      check((ev['v'] == 'notrated' and page_v == 'unrated') or page_v == ev['v'], 'copy %s: page verdict is the unified verdict' % k)
      badge = await pg.inner_text('.card[data-open="%s"] .badge' % k)
      label = {'god':'God roll','keep':'Keep','close':'Close roll','review':'Review','trash':'Trash','unrated':'Not rated'}[page_v]
      check(badge.lower().startswith(label.lower()), 'copy %s: card badge says %s (%s)' % (k, label, badge))
    check(saved['b'][5]['p'] == 'protected' and 'Locked' in saved['b'][5]['pw'], 'locked copy: protection saved apart from its verdict')
    check(saved['b'][5]['lo'] == 'yes' and 'Used in a saved loadout' in saved['b'][5]['pw'], 'copy in a saved loadout (component 206): protected, exact instance')
    check(saved['a'][5]['lo'] == 'no', 'copy not in any loadout: loadout status no (read, not assumed)')
    txt = await pg.inner_text('body')
    check('Dismantle?' not in txt, 'the word Dismantle? is gone from the Weapons page')
    chips = await pg.eval_on_selector_all('#wfBar [data-wf^="verdict:"]', 'e=>e.map(x=>x.dataset.wf.split(":")[1])')
    check(all(v in chips for v in ['*','god','keep','close','review','trash','notrated']), 'All weapons plus a chip for each of the six verdicts %s' % chips)
    lab = await pg.evaluate("savedLabel('b')")
    check(bool(lab) and lab['label'].startswith(label), 'other pages read the same label for the same copy (%s)' % (lab and lab['label']))
    await pg.click('.card[data-open="b"] .name'); await pg.wait_for_selector('.ev-why', timeout=20000)
    # 05L (L38): compact by default; the full analysis is folded, stays open through a redraw, and nothing is lost
    secs = await pg.evaluate("[...document.querySelectorAll('.why2wrap details.ev-more')].map(d => [d.dataset.sec, d.open, d.querySelector('summary').textContent])")
    assert {s[0] for s in secs} >= {'why', 'curator', 'score', 'activity', 'alts', 'sources'} and not any(s[1] for s in secs), secs
    # 05L (acceptance 8): Why this roll and the curator detail are folded by default; the header line (verdict, protection) stays
    shown = await pg.inner_text('.why2wrap')
    assert 'Why this roll?' in shown and 'Curator detail by activity' in shown and 'Confidence' not in shown and 'Backed by' not in shown and 'Weapon standing' not in shown, shown
    assert await pg.evaluate("!!document.querySelector('.ev-why > summary .vbadge, .ev-why > summary .ev-badge, .ev-why > summary [class*=badge]')"), 'the verdict badge stays in the folded header'
    await pg.click('.ev-why > summary'); await pg.click('.why2wrap details[data-sec=curator] > summary')
    await pg.wait_for_function("(D.whyOpen || []).length === 2")
    shown = await pg.inner_text('.why2wrap')
    assert 'PVE' in shown and 'Confidence' in shown and 'Evaluation eval' not in shown and 'Backed by' not in shown, shown
    for s in ('score', 'activity'):
        await pg.click('.why2wrap details[data-sec=%s] > summary' % s)
    await pg.wait_for_function("(D.whyOpen || []).length === 4")   # the toggle event is queued by the browser
    await pg.evaluate("renderDetail()")
    opened = await pg.evaluate("[...document.querySelectorAll('.why2wrap details.ev-more[open]')].map(d => d.dataset.sec).sort()")
    assert opened == ['activity', 'curator', 'score', 'why'], opened
    for s in ('alts', 'sources'):
        await pg.click('.why2wrap details[data-sec=%s] > summary' % s)
    why = (await pg.inner_text('.ev-why')).replace(chr(10), ' | ')
    print('WHY:', why[:600])
    check('Why this roll?' in why and 'PVE' in why and 'PVP' in why, 'detail: Why this roll? with PvE and PvP grades')
    check('Weapon standing' in why and 'not this roll' in why, 'detail: weapon standing shown apart from the roll')
    check('Protection' in why and 'Locked' in why, 'detail: protection reasons')
    check('Evaluation eval-1.1.0' in why, 'detail: versions shown')
    await pg.screenshot(path='/home/claude/tests/eval_detail.png')
    # your own protection: per account, never changes the verdict, never calls a Bungie item action
    await pg.click('#dClose') if await pg.locator('#dClose').count() else None
    v_before = saved['a'][0]; n_actions = len([c for c in calls if isinstance(c, tuple) and 'Items' in str(c[0])])
    await pg.click('.card[data-open="a"] .name'); await pg.wait_for_selector('[data-evpref="protect"]', timeout=20000)
    await pg.check('[data-evpref="protect"]'); await pg.wait_for_timeout(600)
    after = await pg.evaluate("(()=>{const v=JSON.parse(localStorage.getItem('verdicts:weapons')); return v.m.a})()")
    check(after[0] == v_before and after[5]['p'] == 'protected' and 'You protected it' in after[5]['pw'], 'Protect this copy: protected, verdict unchanged (%s)' % after[0])
    check(await pg.evaluate("JSON.parse(localStorage.getItem('rollPrefs')).protect.a === 1"), 'stored in rollPrefs (an account key)')
    check(len([c for c in calls if isinstance(c, tuple) and 'Items' in str(c[0])]) == n_actions, 'no Bungie item action was sent (no lock, unlock or dismantle)')
    await pg.uncheck('[data-evpref="protect"]'); await pg.wait_for_timeout(600)
    check(await pg.evaluate("!JSON.parse(localStorage.getItem('rollPrefs')).protect.a"), 'protection can be removed')
    opts = await pg.eval_on_selector_all('#evActivity option', 'e=>e.map(x=>x.value)')
    check('' in opts and 'pvp.3v3' in opts and 'pve.boss' in opts, 'Settings: activity to show first lists every profile')
    print('errors', errs); await b.close()
asyncio.run(main())
