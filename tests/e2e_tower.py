# Tower 2.0 page: runs the notification engine tests (node), then the page with mocked Bungie answers (SYNTHETIC
# fixtures, not live data): states per vendor, the Iron Cipher regression, Xûr, activity panel filters, detail panel,
# character switching with a slow stale answer, compare all, diagnostics export sanitized, calibration report,
# glow animations not restarted by a refresh, refresh failure keeps the last good state, mobile layout, reduced motion.
import json, asyncio, datetime, subprocess, os
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []
r = subprocess.run(['node', os.path.join(HERE, 'tower_tests.js')], capture_output=True, text=True)
print(r.stdout[-1800:])
if r.returncode: errs.append('tower_tests.js failed: ' + (r.stderr[-600:] or r.stdout[-300:]))

ZAV, SHX, BAN, HID, NES, XUR, WK, ARM = 69482069, 3603221665, 672118013, 5560, 7770, 2190858386, 5550, 5570
EXTRA = {765357505: "Saint-14", 248695599: "The Drifter", 2255782930: "Master Rahool", 350061650: "Ada-1", 1976548992: "Ikora Rey", 3347378076: "Suraya Hawthorne", 3361454721: "Tess Everis", 460529231: "Amanda Holliday"}
VENG, CENG, GLIM, ZW, ZW2, CW, BW, P1, P2, P3, P4, ICIPH, XG, COIN = 101, 102, 3159615086, 201, 202, 203, 204, 501, 502, 503, 504, 105, 205, 800069450
def L(n, t, it, **k): return dict({"displayProperties": {"name": n, "icon": "/i.png"}, "itemTypeDisplayName": t, "itemType": it}, **k)
lite = {str(VENG): L("Vanguard Engram", "Engram", 8), str(CENG): L("Crucible Engram", "Engram", 8), str(GLIM): L("Glimmer", "Currency", 0), str(COIN): L("Strange Coin", "Currency", 0),
  str(ZW): L("Vanguard Pulse", "Pulse Rifle", 3, inventory={"tierType": 5}), str(ZW2): L("Pricey Scout", "Scout Rifle", 3, inventory={"tierType": 5}),
  str(CW): L("Crucible Hand Cannon", "Hand Cannon", 3, inventory={"tierType": 5}), str(BW): L("Banshee Auto", "Auto Rifle", 3, inventory={"tierType": 5}),
  str(ICIPH): L("Iron Cipher", "Cipher", 0), str(XG): L("Xur Exotic", "Hand Cannon", 3, inventory={"tierType": 6}),
  str(P1): L("Outlaw", "Trait", 19), str(P2): L("Rampage", "Trait", 19), str(P3): L("Arrowhead Brake", "Barrel", 19), str(P4): L("Appended Mag", "Magazine", 19)}
now = datetime.datetime.now(datetime.timezone.utc)
future = (now + datetime.timedelta(days=4)).strftime('%Y-%m-%dT17:00:00Z')
V = lambda h, **k: dict({"vendorHash": h, "vendorLocationIndex": 0, "nextRefreshDate": future, "enabled": True, "canPurchase": True}, **k)
ctl = {"slow_c1": 0, "fail": False, "claimed": False, "minted": ""}
def vendors_for(titan):
  return {
  "vendors": {"data": {str(ZAV): V(ZAV, progression={"level": 9, "progressToNextLevel": 300, "nextLevelAt": 1000}), str(SHX): V(SHX), str(BAN): V(BAN, progression={"level": 16, "rewardItemStates": ([6, 6] if ctl["claimed"] else [6, 10]) if not titan else [6, 2], "progressToNextLevel": 50, "nextLevelAt": 100}),
    str(HID): V(HID), str(NES): V(NES), str(XUR): V(XUR), str(WK): V(WK), str(ARM): V(ARM), **{str(h): V(h) for h in EXTRA}}},
  "categories": {"data": {str(ZAV): {"categories": [{"displayCategoryIndex": 0, "itemIndexes": [0]}, {"displayCategoryIndex": 1, "itemIndexes": [1]}, {"displayCategoryIndex": 2, "itemIndexes": [2]}]}}},
  "currencyLookups": {"data": {"itemQuantities": {str(VENG): 2, str(GLIM): 1000, str(COIN): 0 if titan else 9}}},
  "sales": {"data": {
    str(ZAV): {"saleItems": {"0": {"vendorItemIndex": 0, "itemHash": ZW, "costs": [{"itemHash": VENG, "quantity": 1}, {"itemHash": GLIM, "quantity": 100}], "saleStatus": 0, "augments": 8},
                             "1": {"vendorItemIndex": 1, "itemHash": ZW2, "costs": [{"itemHash": GLIM, "quantity": 999999}], "saleStatus": 2},
                             "2": {"vendorItemIndex": 2, "itemHash": BW, "costs": [], "saleStatus": 0, "failureIndexes": [0]}}},
    str(SHX): {"saleItems": {"0": {"vendorItemIndex": 0, "itemHash": CW, "costs": [{"itemHash": CENG, "quantity": 1}], "saleStatus": 1, "failureIndexes": [0]}}},
    str(BAN): {"saleItems": {"0": {"vendorItemIndex": 0, "itemHash": BW, "costs": [{"itemHash": GLIM, "quantity": 500}], "saleStatus": 0, "augments": 16 | 64}}},
    str(HID): {"saleItems": {"0": {"vendorItemIndex": 0, "itemHash": BW, "costs": [], "saleStatus": 0}}},
    str(XUR): {"saleItems": {"0": {"vendorItemIndex": 0, "itemHash": XG, "costs": [{"itemHash": COIN, "quantity": 3}, {"itemHash": GLIM, "quantity": 100}], "saleStatus": 0}}},
    str(WK): {"saleItems": {"0": {"vendorItemIndex": 0, "itemHash": ZW2, "costs": [], "saleStatus": 0, "augments": 131072}}},
    str(ARM): {"saleItems": {"0": {"vendorItemIndex": 0, "itemHash": CW, "costs": [{"itemHash": ICIPH, "quantity": 1}], "saleStatus": 0}}},
    str(NES): {"saleItems": {"0": {"vendorItemIndex": 0, "itemHash": BW, "costs": [], "saleStatus": 0}}}}}}
single = {"sales": {"data": vendors_for(False)["sales"]["data"][str(BAN)]["saleItems"]},
  "itemComponents": {"sockets": {"data": {"0": {"sockets": [{"plugHash": h, "isVisible": True} for h in [P3, P4, P1, P2]]}}},
                     "reusablePlugs": {"data": {"0": {"plugs": {"2": [{"plugItemHash": P1, "canInsert": True}, {"plugItemHash": P2, "canInsert": True}]}}}},
                     "stats": {"data": {"0": {"stats": {"4284893193": {"statHash": 4284893193, "value": 600}}}}}}}
def VD(n, **k): return dict({"displayProperties": {"name": n, "icon": "/common/v.png", "mapIcon": "/common/map.png"}, "visible": True, "locations": [{"destinationHash": 9001}], "displayCategories": [], "failureStrings": []}, **k)
ents = {
  "DestinyVendorDefinition/%d" % ZAV: VD("Commander Zavala", factionHash=611314723, displayCategories=[{"displayProperties": {"name": "Vanguard Engram ({var:123})"}}, {"displayProperties": {"name": "Weapons"}}, {"identifier": "category.rank_rewards_seasonal", "displayProperties": {"name": "Rank Rewards"}}]),
  # Task 03C: the manifest faction gives Zavala's rank track (live: Vanguard Tactical → Vanguard Rank)
  "DestinyFactionDefinition/611314723": {"displayProperties": {"name": "Vanguard Tactical"}, "progressionHash": 457612306, "vendors": [{"vendorHash": ZAV}]},
  "DestinyVendorDefinition/%d" % SHX: VD("Lord Shaxx", failureStrings=["Make room in your inventory first."]),
  "DestinyVendorDefinition/%d" % BAN: VD("Banshee-44", displayProperties={"name": "Banshee-44", "icon": "/common/v.png", "mapIcon": "/broken.png"}),
  "DestinyVendorDefinition/%d" % HID: VD("Hidden Preview", visible=False, displayProperties={"name": "Hidden Preview"}),
  "DestinyVendorDefinition/%d" % NES: VD("Failsafe", locations=[{"destinationHash": 9003}]),
  "DestinyVendorDefinition/%d" % XUR: VD("Xûr"),
  "DestinyVendorDefinition/%d" % WK: VD("Weekly: Vanguard Arms Rewards", visible=False, displayProperties={"name": "Weekly: Vanguard Arms Rewards"}),
  "DestinyVendorDefinition/%d" % ARM: VD("Armor", displayProperties={"name": "Armor", "icon": "/arm.png"}),
  **{"DestinyVendorDefinition/%d" % h: VD(n) for h, n in EXTRA.items()},
  "DestinyDestinationDefinition/9001": {"displayProperties": {"name": "The Last City"}, "placeHash": 8001},
  "DestinyDestinationDefinition/9003": {"displayProperties": {"name": "Nessus"}, "placeHash": 8003},
  "DestinyPlaceDefinition/8001": {"displayProperties": {"name": "Earth"}}, "DestinyPlaceDefinition/8003": {"displayProperties": {"name": "Nessus"}},
  "DestinyStatDefinition/4284893193": {"displayProperties": {"name": "Rounds Per Minute"}}}
prof = {"profileInventory": {"data": {"items": [{"itemHash": CENG, "quantity": 2, "bucketHash": 1469714392}]}},
        "profileCurrencies": {"data": {"items": [{"itemHash": GLIM, "quantity": 1000}, {"itemHash": ICIPH, "quantity": 7}]}},
        "characters": {"data": {"c1": {"characterId": "c1", "classType": 2, "light": 550, "dateLastPlayed": "2026-11-27T00:00:00Z"},
                                "c2": {"characterId": "c2", "classType": 0, "light": 540, "dateLastPlayed": "2026-11-20T00:00:00Z"}}},
        "characterProgressions": {"data": {"c1": {"progressions": {"457612306": {"progressionHash": 457612306, "level": 9, "levelCap": 16, "rewardItemStates": [], "currentResetCount": 0}}}}},
        "characterInventories": {"data": {"c1": {"items": []}, "c2": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": []}, "c2": {"items": []}}}, "itemComponents": {"instances": {"data": {}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
PIN = open(os.path.join(HERE, 'fixtures', 'visual', 'pin.png'), 'rb').read()
calls = []
def check(cond, msg):
  print(('  ok   ' if cond else '  FAIL ') + msg)
  if not cond: errs.append(msg)

from PIL import Image, ImageChops, ImageStat
import io
VIS = os.path.join(HERE, 'fixtures', 'visual')
async def visual(page, sel, name):
  # compares the map area with a committed baseline: mean difference per channel under 10 (fonts and GPU can shift a little)
  try: png = await page.locator(sel).screenshot(animations='disabled')
  except Exception:   # headless Chromium sometimes refuses one capture; a second attempt is reliable
    await page.wait_for_timeout(400); png = await page.locator(sel).screenshot(animations='disabled')
  im = Image.open(io.BytesIO(png)).convert('RGB'); base = os.path.join(VIS, name + '.png')
  im.save('/home/claude/tests/out/' + name + '_now.png')
  if not os.path.exists(base):
    im.save(base); print('  baseline created', name); return
  b = Image.open(base).convert('RGB')
  if b.size != im.size:
    check(False, 'visual %s: size %s vs baseline %s' % (name, im.size, b.size)); return
  d = ImageStat.Stat(ImageChops.difference(im, b)).mean
  check(max(d) < 10, 'visual %s matches the baseline (mean diff %.2f)' % (name, max(d)))

async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch(args=['--disable-web-security']); pg = await b.new_page(viewport={'width': 1500, 'height': 1000})
    pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
    pg.on('dialog', lambda d: asyncio.ensure_future(d.dismiss()))
    async def route(rt):
      u = rt.request.url
      if u.startswith('file://'): return await rt.continue_()
      if u.endswith('/broken.png'): return await rt.fulfill(status=404, body='')
      if u.endswith('.png') and 'bungie.net' in u: return await rt.fulfill(status=200, content_type='image/png', body=PIN)
      body = ok({})
      if 'Destiny2/Manifest' in u and u.rstrip('/').endswith('Manifest'): body = ok({"version": "tw2", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
      elif u.endswith('/c/lite.json'): body = lite
      elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42"})
      elif '/Vendors/%d/' % BAN in u: calls.append('single'); body = ok(single)
      elif '/Vendors/' in u:
        cid = u.split('/Character/')[1].split('/')[0]; calls.append('vendors:' + cid)
        if ctl["fail"]: return await rt.fulfill(status=503, content_type='application/json', body=json.dumps({"ErrorCode": 5, "Message": "Bungie is down for maintenance"}))
        if cid == 'c1' and ctl["slow_c1"]: await asyncio.sleep(ctl["slow_c1"])
        body = ok(vendors_for(cid == 'c2'))
      elif '/Manifest/' in u:
        parts = u.rstrip('/').split('/'); body = ok(ents.get(parts[-2] + '/' + parts[-1], {}))
      elif '/Profile/' in u: body = ok(dict(prof, responseMintedTimestamp=ctl["minted"]) if ctl["minted"] else prof)
      elif 'raw.githubusercontent' in u: return await rt.fulfill(status=404, body='')
      await rt.fulfill(status=200, content_type='application/json', body=json.dumps(body))
    await pg.route('**/*', route)
    await pg.add_init_script("localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T', exp: Date.now()+3600e3}));")
    await pg.goto('file:///home/claude/godroll-checker/tower.html'); await pg.wait_for_selector('.twpin', timeout=20000); await pg.wait_for_timeout(300)
    st = lambda vh: pg.eval_on_selector('.twpin[data-vh="%d"]' % vh, "e => [...e.classList].find(c => c.startsWith('st-'))")
    print('PINS:', await pg.eval_on_selector_all('.twpin', "e => e.map(p => p.querySelector('.tlbl').textContent + ':' + [...p.classList].find(c => c.startsWith('st-')))"))
    check(await st(ZAV) == 'st-action', 'Zavala: action (engram exchange that also costs Glimmer, plus the weekly free reward)')
    zt = await pg.get_attribute('.twpin[data-vh="%d"]' % ZAV, 'aria-label')
    check('Free item' in zt and 'Weekly' in zt and 'spend 2 Vanguard Engrams' in zt, 'Zavala reasons name the weekly sub screen and the engrams: ' + zt.replace('\n', ' | '))
    check(await st(XUR) in ('st-block', 'st-idle', 'st-away'), 'Xûr: never pulses just for being here or taking coins (advisory or neutral while here, away otherwise)')
    shx = await pg.get_attribute('.twpin[data-vh="%d"]' % SHX, 'aria-label')
    check('Iron Cipher' not in shx, 'Iron Ciphers are not attributed to Shaxx (the old bug)')
    check(await st(SHX) == 'st-block' and 'Crucible Engram' in shx, 'Shaxx: blocked engram turn-in (inventory full)')
    check(await st(BAN) == 'st-action', 'Banshee: rank reward Earned + ClaimAllowed is an action; Featured/OnSale ignored')
    check(await pg.query_selector('.twpin[data-vh="%d"]' % NES) is None, 'off-Tower vendors (Nessus) have no pin')
    check('Warlock' in await pg.inner_text('#twCtx') and 'last played' in await pg.inner_text('#twCtx'), 'context says which character and that Auto means last played')
    # activity panel and filters
    side = await pg.inner_text('#twSide'); print('SIDE:', side.replace('\n', ' | ')[:500])
    check('You hold 2 Vanguard Engram' in side, 'activity row shows the relevant currency balance')
    await pg.click('[data-twf="block"]'); await pg.wait_for_timeout(100)
    rows = await pg.eval_on_selector_all('#twList .twrowv', "e => e.map(x => x.dataset.vh)")
    check(str(SHX) in rows and set(rows) <= {str(SHX), str(XUR)}, 'App advisory filter: Shaxx (blocked purchase) and, while he is here, Xûr (coins he takes): %s' % rows)
    check(await pg.evaluate("localStorage.getItem('towerFilter')") == 'block', 'filter saved (towerFilter)')
    await pg.click('[data-twf="all"]')
    # detail panel
    await pg.click('#twList .twrowv[data-vh="%d"]' % ZAV); await pg.wait_for_timeout(300)
    panel = await pg.inner_text('#twPanel'); print('PANEL zavala:', panel.replace('\n', ' | ')[:420])
    check('Rank 9' in panel and '300 / 1,000' in panel, 'rank and progress bar')
    ptxt = await pg.eval_on_selector('#twPanel', 'e => e.textContent')
    check('sale augments: Free' in panel and 'Details from Bungie' not in panel and 'Vendor hash' not in ptxt, '05J: players see the reasons, not the raw vendor details panel')
    # the raw panel (confidence, hash, folded sub screens) is a developer view: shown only when developer diagnostics are on
    await pg.evaluate("localStorage.setItem('adminMode', '1')"); await pg.click('#twClose'); await pg.click('#twList .twrowv[data-vh="%d"]' % ZAV); await pg.wait_for_timeout(300)
    panel = await pg.inner_text('#twPanel'); ptxt = await pg.eval_on_selector('#twPanel', 'e => e.textContent')
    check('Includes: Weekly: Vanguard Arms Rewards' in ptxt and 'Details from Bungie' in panel, 'with developer diagnostics on: the folded sub screen is under Details from Bungie')
    await pg.evaluate("localStorage.removeItem('adminMode')")
    check(await pg.eval_on_selector('.twpin[data-vh="%d"]' % ZAV, "e => e.classList.contains('on')"), 'selecting a row highlights its pin')
    await pg.keyboard.press('Escape')
    await pg.hover('.twpin[data-vh="%d"]' % BAN); await pg.wait_for_timeout(800)
    check(calls.count('single') == 1, 'Banshee gear rolls read once from the single vendor endpoint')
    await pg.hover('#twPanel .nm.rl'); await pg.wait_for_timeout(900)
    check('Outlaw' in await pg.inner_text('#rollPop'), 'roll popup on vendor gear')
    await pg.keyboard.press('Escape'); await pg.keyboard.press('Escape')
    # glow animations are not restarted by a refresh (pins updated in place)
    await pg.evaluate("window.__pin = document.querySelector('.twpin[data-vh=\"%d\"]')" % ZAV)
    await pg.evaluate("scan({ silent: true })"); await pg.wait_for_timeout(800)
    check(await pg.evaluate("window.__pin === document.querySelector('.twpin[data-vh=\"%d\"]')" % ZAV), 'same pin element after a refresh: animation keeps running')
    # diagnostics export is sanitized and complete
    d = await pg.evaluate("JSON.stringify(diagExport())")
    check('"augmentsDecoded"' in d and '"rewardItemStates"' in d and 'Armor' in d, 'diagnostics carry raw + decoded flags and the unmapped Iron Cipher screen')
    check(not any(x in d for x in ['"42"', 'c1', 'c2', 'Bearer', '"T"']), 'diagnostics contain no membership id, character id or token')
    # Task 03C: v2 export, no balances, the rank track found through the manifest faction, category ids from the page
    dj = json.loads(d); zd = next(v for v in dj['vendors'] if v['hash'] == ZAV)
    check(dj['v'] == 2 and '"have"' not in d and all('enough' in c for v in dj['vendors'] for i in v['items'] for c in i['costs']), 'diagnostics v2 carry "enough" per cost, never a currency balance')
    check(zd['rank'] and zd['rank']['progressionHash'] == 457612306 and 'manifest: faction' in zd['rank']['trackFrom'] and 'character progressions (202)' in zd['rank']['source'], 'Zavala rank track from the manifest faction, rank from character progressions (202): %s' % zd['rank'])
    check(any(i['categoryId'] == 'category.rank_rewards_seasonal' for i in zd['items']) and any('rank reward): not claimable yet' in x for x in zd['ignored']), 'Rank Rewards screen read by its manifest identifier; a reward that needs the next rank is listed, not lit')
    await pg.evaluate("document.getElementById('twDiagBefore').click()")
    check(await pg.evaluate("!document.getElementById('twDiagAfter').disabled && !!state.diagBefore && state.diagBefore.label === 'before'"), 'Save as before keeps the read for a before and after report')
    dd = await pg.evaluate("JSON.stringify(TowerIntel.diagnosticsDiff(state.diagBefore, diagExport()))")
    check('"kind":"d2rc-tower-diagnostics-diff"' in dd and not any(x in dd for x in ['"42"', 'c1', 'Bearer']), 'before and after diff builds in the page and stays sanitized')
    # developer tools are not on the player page; the admin view (#admin) shows them
    check(await pg.evaluate("document.getElementById('twAdmin').offsetParent === null && document.getElementById('twOpts').offsetParent === null && document.getElementById('twDiag').offsetParent === null"), 'player view hides Tower Configuration and Vendor Diagnostics')
    check(await pg.evaluate("document.getElementById('twAdminLink').classList.contains('hidden')"), 'no admin link for players (developer tools off)')
    await pg.evaluate("location.hash = '#admin'"); await pg.wait_for_timeout(150)
    check(await pg.evaluate("document.getElementById('twAdmin').offsetParent !== null && document.getElementById('twOpts').open"), 'admin view shows the tools, map still on the same page')
    await pg.click('#twDiag > summary'); await pg.wait_for_timeout(100)
    dt = await pg.inner_text('#twDiagBody'); check('Sub screens not attached' in dt and 'only ambiguous words' in dt, 'diagnostics list the unmapped sub screen and why')
    # calibration
    await pg.click('#twCalib'); await pg.wait_for_timeout(100)
    # in game the Director shows a pulse or nothing (Task 03B): the owner reports both pulsing
    await pg.select_option('select[data-calv="%d"]' % SHX, 'pulse'); await pg.select_option('select[data-calv="%d"]' % ZAV, 'pulse'); await pg.wait_for_timeout(100)
    cal = await pg.inner_text('#twCalibBody'); print('CALIB:', cal.replace('\n', ' | ')[:400])
    rowtxt = lambda vh: pg.eval_on_selector('select[data-calv="%d"]' % vh, 'e => e.closest("tr").innerText')
    zr, sr = await rowtxt(ZAV), await rowtxt(SHX)
    print('ZAV row:', zr.replace('\n', ' | ')[:300]); print('SHX row:', sr.replace('\n', ' | ')[:300])
    check('match' in zr and 'Pulse' in zr and 'mismatch' not in zr, 'calibration: Zavala pulsing in game, page decided and drew a pulse: match')
    check('classification mismatch' in sr and 'advisory' in sr.lower(), 'calibration: Shaxx pulsing in game but only an app advisory on the page is a classification mismatch, and says the advisory is not a pulse')
    check('2 of' in cal and '1 differ' in cal, 'calibration counts checked and differing vendors')
    # character switch with a slow, stale answer for the old character
    ctl["slow_c1"] = 1.5
    await pg.select_option('#twChar', 'c1'); await pg.wait_for_timeout(150)
    await pg.select_option('#twChar', 'c2'); await pg.wait_for_timeout(2600)
    check('Titan' in await pg.inner_text('#twCtx'), 'switched to the Titan; the slower Warlock answer did not overwrite it')
    check(await st(BAN) == 'st-block', 'Titan: rank reward earned without ClaimAllowed shows as blocked, not ready')
    check(await st(XUR) != 'st-action', 'Titan has no Strange Coins: Xûr does not glow just for being there')
    check(await pg.evaluate("localStorage.getItem('towerChar')") == 'c2', 'character choice saved (towerChar)')
    check(await pg.evaluate("localStorage.getItem('pullChar2')") in (None, 'c1', 'auto', ''), 'header Pull-to character untouched by the Tower selector')
    ctl["slow_c1"] = 0
    await pg.select_option('#twChar', 'all'); await pg.wait_for_timeout(1500)
    cb = await pg.inner_text('#twList .twrowv[data-vh="%d"] .cb' % BAN)
    check('Warlock ✦' in cb and 'Titan' in cb, 'compare all: per character badges: ' + cb.replace('\n', ' '))
    # refresh failure keeps the last good state
    ctl["fail"] = True
    await pg.evaluate("scan({ force: true })"); await pg.wait_for_timeout(1200)
    check(await pg.query_selector('.twpin[data-vh="%d"]' % ZAV) is not None and 'Stale' in await pg.inner_text('#twFresh'), 'Bungie down: last good vendors stay, marked stale')
    ctl["fail"] = False
    # Task 03B lifecycle: the Warlock claims Banshee's rank reward in game; the next read clears the pulse, the list,
    # the filters and the attention count together, and says why. A slower, older answer can't bring it back.
    await pg.select_option('#twChar', 'c1'); await pg.wait_for_timeout(1500)
    ctl["minted"] = '2026-11-29T20:00:00Z'; await pg.evaluate("scan({ force: true })"); await pg.wait_for_timeout(1500)
    b0 = await st(BAN); n0 = await pg.inner_text('#twCount'); f0 = await pg.inner_text('#twFilter')
    ctl["claimed"] = True; ctl["minted"] = '2026-11-29T20:01:00Z'
    await pg.evaluate("scan({ force: true, silent: true })"); await pg.wait_for_timeout(1500)
    b1 = await st(BAN); n1 = await pg.inner_text('#twCount'); chg = await pg.inner_text('#twChanges')
    print('lifecycle:', b0, n0, '->', b1, n1, '|', chg.replace('\n', ' | '))
    check(b0 == 'st-action' and b1 != 'st-action' and 'pulse' not in b1, 'reward claimed in game: Banshee stops pulsing on the next read (%s -> %s)' % (b0, b1))
    check(int(n1.split(' ')[0]) == int(n0.split(' ')[0]) - 1, 'attention count drops by one (%s -> %s)' % (n0, n1))
    check('Banshee-44: notification cleared (rank reward claimed)' in chg, 'the activity panel says what cleared and why')
    check(await pg.locator('#twList .twrowv.st-action[data-vh="%d"]' % BAN).count() == 0, 'the vendor card left the confirmed group')
    ctl["claimed"] = False; ctl["minted"] = '2026-11-29T20:00:30Z'   # an older answer, minted before the one on screen
    await pg.evaluate("scan({ force: true, silent: true })"); await pg.wait_for_timeout(1500)
    check(await st(BAN) == b1, 'an answer minted before the one shown is dropped: the cleared notification stays cleared')
    ctl["minted"] = '2026-11-29T20:02:00Z'
    await pg.evaluate("scan({ force: true, silent: true })"); await pg.wait_for_timeout(1500)
    check(await st(BAN) == 'st-action' and 'notification started' in await pg.inner_text('#twChanges'), 'a new reward in a newer answer starts the notification again')
    ctl["minted"] = ''
    await pg.screenshot(path='/home/claude/tests/out/tower2.png', full_page=True)
    # move pins still saved
    await pg.click('#twArrange')
    box = await pg.eval_on_selector('.twpin[data-vh="%d"]' % ZAV, 'e => { e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }')
    await pg.mouse.move(box[0], box[1]); await pg.mouse.down(); await pg.mouse.move(box[0] - 120, box[1] - 80, steps=6); await pg.mouse.up(); await pg.click('#twArrange')
    check('Commander Zavala' in (await pg.evaluate("localStorage.getItem('towerPos')") or ''), 'Move pins saved')
    # zoom keeps pins on the map
    await pg.click('#twZoomIn'); await pg.wait_for_timeout(300)
    w = await pg.evaluate("[document.getElementById('twMap').getBoundingClientRect().width, document.getElementById('twView').clientWidth]")
    check(w[0] > w[1], 'zoom makes the map wider than its view (scrolls)')
    # ---- visual checks ----
    await pg.evaluate("scan({ force: true })"); await pg.wait_for_timeout(1200)
    await pg.evaluate("localStorage.removeItem('towerPos'); towerPos = {}; render()")
    await pg.click('#twZoomReset'); await pg.wait_for_timeout(200)
    bg = await pg.evaluate("[...document.querySelectorAll('#twMap .twbg, #twMap .twlines')].map(i => [i.complete, i.naturalWidth])")
    check(all(c and w > 0 for c, w in bg), 'map background and line layers load %s' % bg)
    broken = await pg.evaluate("[...document.querySelectorAll('#twPins img, #twList img')].filter(i => i.complete && !i.naturalWidth).length")
    ini = await pg.evaluate("document.querySelectorAll('.twpin[data-vh=\"%d\"] .ini').length" % BAN)
    check(broken == 0 and ini == 1, 'no broken vendor images; an icon that fails to load becomes initials (broken %d, fallback %d)' % (broken, ini))
    n = await pg.evaluate("document.querySelectorAll('.twpin').length")
    check(n == 14, 'every Tower vendor in the registry has a pin, unlisted ones dimmed (%d)' % n)
    check('Stale' not in await pg.inner_text('#twFresh'), 'no stale warning after a good refresh (the earlier one was the simulated outage)')
    async def aligned(label):
      r = await pg.evaluate("""(() => { const m = document.getElementById('twMap').getBoundingClientRect(); return state.vend.filter(v => !towerPos[v.name]).map(v => {
        const p = document.querySelector('.twpin[data-vh="' + v.vh + '"]'), b = p.getBoundingClientRect(), ray = p.querySelector('.ray').getBoundingClientRect(), [x, y] = posOf(v, 0);
        return [Math.abs(b.left + b.width / 2 - (m.left + x / 100 * m.width)), Math.abs(b.top + b.height / 2 - (m.top + y / 100 * m.height)), Math.abs(ray.left + ray.width / 2 - (b.left + b.width / 2))]; }); })()""")
      worst = max(max(a) for a in r)
      check(worst < 1.5, 'pins and glows aligned with the map (%s): worst %.2f px' % (label, worst))
    await aligned('zoom 1')
    await pg.click('#twZoomIn'); await pg.click('#twZoomIn'); await pg.wait_for_timeout(150); await aligned('zoomed in')
    v0 = await pg.evaluate("[twView.scrollLeft, twView.scrollTop]")
    vb = await pg.eval_on_selector('#twView', 'e => { const r = e.getBoundingClientRect(); return [r.x + 60, r.y + 60]; }')
    await pg.mouse.move(vb[0], vb[1]); await pg.mouse.down(); await pg.mouse.move(vb[0] + 150, vb[1] + 90, steps=5); await pg.mouse.up()
    v1 = await pg.evaluate("[twView.scrollLeft, twView.scrollTop]")
    check(v1[0] < v0[0] and v1[1] <= v0[1], 'drag pans the zoomed map %s -> %s' % (v0, v1)); await aligned('panned')
    await pg.set_viewport_size({'width': 1200, 'height': 900}); await pg.wait_for_timeout(200); await aligned('resized')
    await pg.set_viewport_size({'width': 1500, 'height': 1000}); await pg.click('#twZoomReset'); await pg.wait_for_timeout(150)
    check(await pg.evaluate("Math.abs(twMap.offsetWidth - baseW()) < 2"), 'reset view returns to the fitted map')
    await pg.click('#twFull'); await pg.wait_for_timeout(300)
    fs = await pg.evaluate("(() => { const l = twLayout.getBoundingClientRect(), m = twMap.getBoundingClientRect(), v = twView.getBoundingClientRect(); return [twLayout.classList.contains('twfull'), Math.round(l.width), Math.round(m.width), Math.round(v.width - 56), Math.round(m.height), Math.round(v.height - 56)]; })()")
    check(fs[0] and fs[1] >= 1490 and (abs(fs[2] - fs[3]) < 3 or abs(fs[4] - fs[5]) < 3), 'full screen: the map fills the window on one side and fits on the other %s' % fs)
    await aligned('full screen')
    await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
    check(not await pg.evaluate("twLayout.classList.contains('twfull')"), 'Esc leaves full screen')
    fit = await pg.evaluate("[twMap.offsetWidth, Math.round(baseW()), zoom]")
    check(abs(fit[0] - fit[1]) < 3 and fit[2] == 1, 'after full screen the map fits its view again %s' % fit)
    await pg.click('#twList .twrowv[data-vh="%d"]' % SHX); await pg.wait_for_timeout(200)
    check(await pg.evaluate("document.querySelector('.twpin[data-vh=\"%d\"]').classList.contains('on') && document.querySelector('.twrowv[data-vh=\"%d\"]').classList.contains('on')" % (SHX, SHX)), 'selection synced between list and map')
    await pg.keyboard.press('Escape')
    trunc = await pg.evaluate("[...document.querySelectorAll('#twList .twrowv')].filter(r => r.scrollWidth > r.clientWidth + 1).length")
    check(trunc == 0, 'no activity card overflows (%d)' % trunc)
    await pg.evaluate("scrollTo(0, 700)"); await pg.wait_for_timeout(150)
    hdr = await pg.evaluate("[document.querySelector('header').getBoundingClientRect().top, document.getElementById('sidenav').getBoundingClientRect().top]")
    check(abs(hdr[0]) < 1 and abs(hdr[1]) < 1, 'header and sidebar stay in place while scrolling %s' % hdr)
    await pg.evaluate("scrollTo(0, 0)")
    # visual regression: map area with motion off, compared with the baseline in tests/fixtures/visual
    await pg.emulate_media(reduced_motion='reduce'); await pg.wait_for_timeout(200)
    await visual(pg, '#twView', 'tower_desktop')
    for w, h in [(3440, 1440), (820, 1180)]:
      await pg.set_viewport_size({'width': w, 'height': h}); await pg.wait_for_timeout(250); await pg.click('#twZoomReset'); await pg.wait_for_timeout(150)
      inside = await pg.evaluate("(() => { const m = twMap.getBoundingClientRect(); return [...document.querySelectorAll('.twpin')].every(p => { const b = p.getBoundingClientRect(), c = b.left + b.width / 2, d = b.top + b.height / 2; return c >= m.left - 1 && c <= m.right + 1 && d >= m.top - 1 && d <= m.bottom + 1; }); })()")
      check(inside and await pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), '%dx%d: pins inside the map, no sideways scroll' % (w, h))
      await pg.screenshot(path='/home/claude/tests/out/tower2_%d.png' % w)
    await pg.set_viewport_size({'width': 1500, 'height': 1000}); await pg.emulate_media(reduced_motion='no-preference')
    # mobile layout: side panel below the map, no horizontal overflow
    m = await b.new_page(viewport={'width': 390, 'height': 844}); await m.route('**/*', route)
    await m.add_init_script("localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T', exp: Date.now()+3600e3})); localStorage.removeItem('towerChar');")
    await m.emulate_media(reduced_motion='reduce')
    await m.goto('file:///home/claude/godroll-checker/tower.html'); await m.wait_for_selector('.twpin', timeout=20000); await m.wait_for_timeout(400)
    lay = await m.evaluate("(() => { const v = document.getElementById('twView').getBoundingClientRect(), s = document.getElementById('twSide').getBoundingClientRect(); return [s.top >= v.bottom - 1, document.documentElement.scrollWidth <= innerWidth + 1]; })()")
    check(lay[0] and lay[1], 'mobile: activity panel below the map, no sideways scroll %s' % lay)
    anim = await m.eval_on_selector('.twpin.st-action .ray', "e => getComputedStyle(e).animationName")
    check(anim == 'none', 'reduced motion: no glow animation (%s)' % anim)
    over = await m.evaluate("""(() => { const ps = [...document.querySelectorAll('.twpin:not(.unlisted)')].map(p => p.getBoundingClientRect()); let n = 0;
      for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++){ const a = ps[i], b = ps[j]; const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); if (ox > 2 && oy > 2) n++; } return n; })()""")
    check(over == 0, 'mobile: vendor markers do not overlap at the default zoom (%d overlaps)' % over)
    await visual(m, '#twView', 'tower_mobile')
    await m.screenshot(path='/home/claude/tests/out/tower2_mobile.png', full_page=True)
    await b.close()
asyncio.run(main())
print('errors', errs)
