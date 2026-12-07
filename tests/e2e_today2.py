import json, asyncio, datetime
from playwright.async_api import async_playwright
RAID, NF, NF2, LS, PVP, GM, LSX, LSM = 101, 102, 103, 104, 105, 106, 107, 108
M_CHAMP = 203
EXO = 602
M_SHIELD, M_HIDDEN = 201, 202
MODE_RAID, MODE_STRIKE = 301, 302
MS_NF, MS_RAID, MS_EVT = 401, 402, 403
OBJ1, OBJ2 = 501, 502
ENGRAM = 601
end = (datetime.datetime.utcnow() + datetime.timedelta(days=4)).strftime('%Y-%m-%dT17:00:00Z')
tables = {
  'act': {
    str(RAID): {"displayProperties": {"name": "Salvation's Edge", "description": "Raid desc"}, "originalDisplayProperties": {"name": "Raid: Salvation's Edge (Standard)"}, "pgcrImage": "/r.jpg", "destinationHash": 701, "directActivityModeHash": MODE_RAID, "activityLightLevel": 1990},
    str(NF): {"displayProperties": {"name": "Nightfall: The Glassway", "description": "Strike desc"}, "pgcrImage": "/n.jpg", "destinationHash": 702, "directActivityModeHash": MODE_STRIKE, "activityLightLevel": 2000},
    str(NF2): {"displayProperties": {"name": "Nightfall: The Glassway", "description": "Strike desc"}, "pgcrImage": "/n.jpg", "destinationHash": 702, "directActivityModeHash": MODE_STRIKE, "activityLightLevel": 2020},
    str(LS): {"displayProperties": {"name": "Lost Sector: Bunker E15", "description": "LS desc"}, "pgcrImage": "/l.jpg", "destinationHash": 702},
    str(PVP): {"displayProperties": {"name": "Control"}, "isPvP": True},
    str(GM): {"displayProperties": {"name": ""}},
    str(LSX): {"displayProperties": {"name": "The Conflux: Expert", "description": "Daily lost sector"}, "originalDisplayProperties": {"name": "Lost Sector: The Conflux (Expert)"}, "pgcrImage": "/c.jpg", "destinationHash": 701, "activityLightLevel": 1980},
    str(LSM): {"displayProperties": {"name": "The Conflux: Master"}, "originalDisplayProperties": {"name": "Lost Sector: The Conflux (Master)"}, "pgcrImage": "/c.jpg", "destinationHash": 701, "activityLightLevel": 2010},
  },
  'mod': {str(M_SHIELD): {"displayProperties": {"name": "Arc Threat", "description": "Arc shields"}, "displayInActivitySelection": True},
          str(M_HIDDEN): {"displayProperties": {"name": "Hidden"}, "displayInActivitySelection": False},
          str(M_CHAMP): {"displayProperties": {"name": "Champion Foes", "description": "Barrier and Overload champions"}, "displayInActivitySelection": True}},
  'mode': {str(MODE_RAID): {"displayProperties": {"name": "Raid"}}, str(MODE_STRIKE): {"displayProperties": {"name": "Strike"}}},
  'ms': {str(MS_NF): {"displayProperties": {"name": "Nightfall", "description": "Weekly Nightfall"}},
         str(MS_RAID): {"displayProperties": {"name": "Featured Raid"}},
         str(MS_EVT): {"displayProperties": {"name": "Iron Banner", "description": "Event is live"}, "image": "/ib.jpg"}},
  'dest': {"701": {"displayProperties": {"name": "Pale Heart"}, "placeHash": 801}, "702": {"displayProperties": {"name": "Europa"}, "placeHash": 802}},
  'place': {"801": {"displayProperties": {"name": "The Traveler"}}, "802": {"displayProperties": {"name": "Europa"}}},
}
paths = {"DestinyInventoryItemLiteDefinition": "/c/lite.json", "DestinyActivityDefinition": "/c/act.json", "DestinyActivityModifierDefinition": "/c/mod.json",
         "DestinyActivityModeDefinition": "/c/mode.json", "DestinyMilestoneDefinition": "/c/ms.json", "DestinyDestinationDefinition": "/c/dest.json", "DestinyPlaceDefinition": "/c/place.json"}
lite = {str(ENGRAM): {"displayProperties": {"name": "Pinnacle Engram", "icon": "/e.png"}, "itemType": 8}, str(EXO): {"displayProperties": {"name": "Exotic Leg Armor", "icon": "/x.png"}, "itemType": 2}}
pub = {str(MS_NF): {"milestoneHash": MS_NF, "endDate": end, "order": 1, "activities": [{"activityHash": NF, "modifierHashes": [M_SHIELD, M_HIDDEN], "challengeObjectiveHashes": [OBJ1]}, {"activityHash": NF2, "modifierHashes": [M_SHIELD]}]},
       str(MS_RAID): {"milestoneHash": MS_RAID, "endDate": end, "order": 2, "activities": [{"activityHash": RAID, "modifierHashes": [], "challengeObjectiveHashes": [OBJ2]}]},
       str(MS_EVT): {"milestoneHash": MS_EVT, "endDate": end, "order": 3}}
ch = lambda h, p, c, done: {"objective": {"objectiveHash": h, "progress": p, "completionValue": c, "complete": done}}
avail = [
  {"activityHash": NF, "isVisible": True, "isFocusedActivity": True, "recommendedLight": 2000, "modifierHashes": [M_SHIELD], "visibleRewards": [{"rewardItems": [{"itemQuantity": {"itemHash": ENGRAM, "quantity": 1}}]}]},
  {"activityHash": NF2, "isVisible": True, "recommendedLight": 2020},
  {"activityHash": RAID, "isVisible": True, "challenges": [ch(OBJ2, 0, 1, False)]},
  {"activityHash": LS, "isVisible": True, "challenges": [ch(OBJ1, 3, 3, True)], "isCompleted": True},
  {"activityHash": PVP, "isVisible": True},
  {"activityHash": GM, "isVisible": True},
  {"activityHash": LSX, "isVisible": True, "recommendedLight": 1980, "modifierHashes": [M_CHAMP, M_SHIELD], "visibleRewards": [{"rewardItems": [{"itemQuantity": {"itemHash": EXO, "quantity": 1}}]}]},
  {"activityHash": LSM, "isVisible": True, "recommendedLight": 2010, "modifierHashes": [M_CHAMP]},
]
prof = {"profileInventory": {"data": {"items": []}},
        "characters": {"data": {"c1": {"characterId": "c1", "classType": 2, "light": 2010, "dateLastPlayed": "2026-11-25T00:00:00Z"},
                                "c2": {"characterId": "c2", "classType": 0, "light": 1990, "dateLastPlayed": "2026-11-20T00:00:00Z"}}},
        "characterActivities": {"data": {"c1": {"availableActivities": avail},
                                         "c2": {"availableActivities": [{"activityHash": LS, "isVisible": True}, {"activityHash": PVP, "isVisible": True}, {"activityHash": RAID, "isVisible": True}]}}},
        "characterInventories": {"data": {"c1": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": []}}}, "itemComponents": {"instances": {"data": {}}}}
ents = {"DestinyObjectiveDefinition/%d" % OBJ1: {"progressDescription": "Defeat champions"}, "DestinyObjectiveDefinition/%d" % OBJ2: {"progressDescription": "Complete the raid challenge"}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch(args=['--disable-web-security']); pg = await b.new_page(viewport={'width': 1400, 'height': 1000})
    async def route(rt):
      u = rt.request.url
      if '/Destiny2/Manifest/' in u and u.rstrip('/').split('/')[-1].isdigit():
        k = '/'.join(u.rstrip('/').split('/')[-2:]); body = ok(ents.get(k, {}))
      elif 'Destiny2/Manifest' in u: body = ok({"version": "v7", "jsonWorldComponentContentPaths": {"en": paths}})
      elif '/c/lite.json' in u: body = lite
      elif '/c/' in u: body = tables[u.split('/c/')[1].split('.')[0]]
      elif '/Destiny2/Milestones/' in u: body = ok(pub)
      elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42"})
      elif '/Profile/' in u: body = ok(prof)
      elif u.endswith(('.png', '.jpg')): return await rt.fulfill(body=b'')
      else: return await rt.continue_()
      await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
    await pg.route('**/*', route)
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    url = 'file:///home/claude/godroll-checker/today.html'
    await pg.goto(url)
    await pg.evaluate("() => { localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); }")
    # signed out: public weekly rotations only
    await pg.goto(url); await pg.wait_for_selector('#weekly .act', timeout=15000); await pg.wait_for_timeout(300)
    print('SIGNED OUT status:', await pg.inner_text('#status'))
    print('TOP:', (await pg.inner_text('#topinfo')).replace('\n', ' | '))
    print('WEEKLY:', (await pg.inner_text('#weekly')).replace('\n', ' | ')[:700])
    print('LOST (out):', (await pg.inner_text('#lost')).replace('\n', ' | ')[:200])
    print('FEATURED (out):', (await pg.inner_text('#featured'))[:160])
    # signed in
    await pg.evaluate("() => localStorage.setItem('auth', JSON.stringify({token:'T', exp: Date.now() + 3600e3}))")
    await pg.goto(url); await pg.wait_for_selector('#allActs details', timeout=15000); await pg.wait_for_timeout(300)
    print('SIGNED IN status:', await pg.inner_text('#status'))
    print('LOST:', (await pg.inner_text('#lost')).replace('\n', ' | '))
    print('TOP2:', (await pg.inner_text('#topinfo')).replace('\n', ' | '))
    print('FEATURED:', (await pg.inner_text('#featured')).replace('\n', ' | ')[:500])
    print('CHALLENGES:', (await pg.inner_text('#challenges')).replace('\n', ' | ')[:500])
    print('GROUPS:', await pg.eval_on_selector_all('#allActs summary', 'els => els.map(e => e.textContent)'))
    await pg.fill('#tSearch', 'arc threat'); await pg.wait_for_timeout(400)
    print('SEARCH arc threat -> weekly cards:', await pg.locator('#weekly .act').count(), '| featured:', await pg.locator('#featured .act').count(), '| groups:', await pg.eval_on_selector_all('#allActs summary', 'els => els.map(e => e.textContent)'))
    await pg.fill('#tSearch', ''); await pg.wait_for_timeout(300)
    # 05L acceptance 11: the day's global rotations do not change with the character (character parts may)
    async def glob():
      return await pg.evaluate("() => ({ weekly: [...document.querySelectorAll('#weekly .act')].map(a => a.innerText.split('\\n')[0].trim()), lost: (document.getElementById('lost').innerText.split('\\n').find(l => /Conflux|Bunker|Lost Sector/i.test(l)) || '').trim(), altar: /Altar of Reflection/i.test(document.getElementById('lost').innerText) })")
    chips = await pg.eval_on_selector_all('#tChar .chip', 'els => els.map(e => e.textContent.replace(/[0-9]+/g, "").trim())')
    seen = []
    for i in range(len(chips)):
      await pg.locator('#tChar .chip').nth(i).click(); await pg.wait_for_timeout(350); seen.append(await glob())
    if len(seen) < 2 or any(x['weekly'] != seen[0]['weekly'] or x['lost'] != seen[0]['lost'] for x in seen) or any(x['altar'] for x in seen) or not seen[0]['weekly']:
      errs.append('05L the weekly rotations or the lost sector changed with the character, or Altar of Reflection shows as a lost sector %s' % seen)
    else: print('ok   weekly rotations and the lost sector are the same on every character; Altar of Reflection is not a lost sector', chips)
    # signed out later the same day: the cached lost sector still shows
    await pg.evaluate("() => localStorage.removeItem('auth')"); await pg.goto(url)
    try: await pg.wait_for_selector('#weekly .act', timeout=8000)
    except Exception: print('DBG status:', await pg.inner_text('#status'), errs); await b.close(); return
    await pg.wait_for_timeout(300)
    print('LOST (cached, signed out):', (await pg.inner_text('#lost')).replace('\n', ' | ')[:220])
    await pg.evaluate("() => localStorage.setItem('auth', JSON.stringify({token:'T', exp: Date.now() + 3600e3}))"); await pg.goto(url); await pg.wait_for_selector('#allActs details', timeout=15000); await pg.wait_for_timeout(300)
    await pg.screenshot(path='/home/claude/tests/today.png', full_page=True)

    pills = lambda: pg.eval_on_selector_all('#tCat .chip', "els => els.map(e => e.innerText.replace(/\\s+/g,' '))")
    print('PILLS:', await pills())
    for cat in ['Raids', 'Crucible', 'Lost Sector', 'Weekly / Portal']:
        await pg.click('#tCat .chip:has-text("' + cat + '")'); await pg.wait_for_timeout(500)
        vis = await pg.evaluate("() => ['lost','weekly','featured','challenges','allActs'].filter(id => document.getElementById(id).innerHTML.trim()).map(id => id + ':' + document.querySelectorAll('#' + id + ' .act, #' + id + ' .lsbox').length)")
        print('CAT', cat, '->', vis, '| scrollY', await pg.evaluate('Math.round(scrollY)'))
    await pg.click('#tCat .chip:has-text("All")'); await pg.wait_for_timeout(300)
    card = await pg.inner_text('#lost .lsbox')
    await pg.click('#tChar .chip:has-text("Titan")'); await pg.wait_for_timeout(300)
    strip = lambda t: [x for x in t.split(chr(10)) if x.strip() and not x.startswith('Switch to your')]   # only the switch button is per character
    assert strip(await pg.inner_text('#lost .lsbox')) == strip(card), '05L (L46): switching character keeps the one global lost sector card'
    print('TITAN LOST:', (await pg.inner_text('#lost')).replace('\n', ' | ')[:330])
    await pg.click('#lost [data-switch]'); await pg.wait_for_timeout(300)
    print('after switch, char chip on:', await pg.inner_text('#tChar .chip.on'))
    await pg.evaluate("() => { localStorage.removeItem('lsToday'); state.char.c1.availableActivities = state.char.c1.availableActivities.filter(a => ![LSX_, LSM_].includes(a.activityHash)); render(); }".replace('LSX_', str(LSX)).replace('LSM_', str(LSM)))
    await pg.wait_for_timeout(300)
    print('FALLBACK:', (await pg.inner_text('#lost')).replace('\n', ' | ')[:420])
    # 05L: one projected card and one 7 day forecast; no "lost sectors you can run" block or calendar links on the page
    one = await pg.evaluate("[document.querySelectorAll('#lost .lsbox').length, document.querySelectorAll('#lost [data-lsweek]').length, !!document.querySelector('#lost .lsall'), !!document.querySelector('#lost .lslinks')]")
    if one != [1, 1, False, False]: errs.append('05L fallback layout %s' % one)
    cals = await pg.eval_on_selector_all('.sn-nav a', "els => els.map(e => e.href).filter(h => /kyberscorner|todayindestiny/.test(h))")
    if len(cals) != 2: errs.append('05L rotation calendar links in the sidebar %s' % cals)
    # an activity that only mentions lost sectors in its description is not a lost sector
    bad = await pg.evaluate("() => { T.act[999001] = { n: 'Altar of Reflection: Pact', d: 'Clear the lost sector like trial.' }; T.act[999002] = { n: 'The Conflux: Expert', o: 'Lost Sector: The Conflux (Expert)' }; return [isLostSector(999001), isLostSector(999002)] }")
    if bad != [False, True]: errs.append('05L lost sector match %s' % bad)
    await pg.evaluate('window.scrollTo(0,0)'); await pg.screenshot(path='/home/claude/tests/today_fallback.png')
    # 05L (L46, L69): a character switch while a read is pending keeps your choice when the late answer lands, and an
    # answer asked for before the 17:00 UTC reset is never shown or saved as today's lost sector
    cx = await b.new_context(viewport={'width': 1400, 'height': 1000}); p2 = await cx.new_page(); p2.on('pageerror', lambda e: errs.append(str(e)))
    gate = asyncio.Event(); gate.set(); asked = []
    async def route2(rt):
      if '/Profile/' in rt.request.url: asked.append(1); await gate.wait()
      await route(rt)
    await p2.route('**/*', route2)
    utc = datetime.timezone.utc
    day = datetime.datetime.now(utc).replace(hour=12, minute=0, second=0, microsecond=0)
    await p2.clock.set_fixed_time(day)
    await p2.goto(url)
    await p2.evaluate("() => { localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); localStorage.setItem('auth', JSON.stringify({token:'T', exp: Date.now() + 40 * 3600e3})) }")
    gate.set(); await p2.goto(url); await p2.wait_for_selector('#lost .lsconf-tag', timeout=15000)
    gate.clear(); n = len(asked)
    await p2.evaluate("() => { scan({ force: true }) }")
    for _ in range(100):
      if len(asked) > n: break
      await asyncio.sleep(.1)
    await p2.click('#tChar .chip:has-text("Titan")'); gate.set(); await p2.wait_for_timeout(1500)
    on = await p2.inner_text('#tChar .chip.on')
    if len(asked) <= n or 'Titan' not in on: errs.append('05L late answer changed the chosen character %s %s' % (on, len(asked) - n))
    before = await p2.evaluate("[localStorage.getItem('lsToday'), localStorage.getItem('lsAnchor')]")
    # asked at 16:59 UTC, answered after the reset
    await p2.clock.set_fixed_time(day.replace(hour=16, minute=59))
    gate.clear(); n = len(asked)
    await p2.evaluate("() => { localStorage.removeItem('lsToday'); localStorage.removeItem('lsAnchor') }")
    await p2.evaluate("() => { scan({ force: true }) }")
    for _ in range(100):
      if len(asked) > n: break
      await asyncio.sleep(.1)
    await p2.evaluate("() => { localStorage.removeItem('lsToday'); localStorage.removeItem('lsAnchor') }")
    await p2.clock.set_fixed_time(day.replace(hour=17, minute=0, second=30))
    gate.set(); await p2.wait_for_timeout(2000)
    got = await p2.evaluate("[document.querySelectorAll('#lost .lsconf-tag').length, document.querySelectorAll('#lost [data-lsproj]').length, localStorage.getItem('lsToday'), localStorage.getItem('lsAnchor')]")
    if got != [0, 1, None, None]: errs.append('05L answer from before the reset was used as today %s' % got)
    await p2.click('#tChar .chip:has-text("Warlock")'); await p2.wait_for_timeout(300)
    again = await p2.evaluate("[document.querySelectorAll('#lost .lsconf-tag').length, localStorage.getItem('lsToday'), localStorage.getItem('lsAnchor')]")
    if again != [0, None, None]: errs.append('05L switching character reused the read from before the reset %s' % again)
    # Home gives the same answer
    name = await p2.get_attribute('#lost [data-lsproj]', 'data-lsproj') if got[1] else ''
    await p2.goto(url.replace('today.html', 'index.html') + '#home'); await p2.wait_for_selector('#homeClocks', state='attached', timeout=15000); await p2.wait_for_timeout(800)
    home = await p2.evaluate("document.getElementById('homeClocks').textContent")
    if name and (name not in home or 'projected' not in home): errs.append('05L Home and Today differ after the reset: %r %r' % (name, home))
    # the next read after the reset confirms it again
    await p2.goto(url); await p2.wait_for_selector('#lost .lsconf-tag', timeout=15000)
    await cx.close()
    print('nav:', await pg.eval_on_selector_all('header .tabs a', 'els => els.map(e => e.textContent)'))
    print('errors', errs); await b.close()
asyncio.run(main())
