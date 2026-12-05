# Task 05A: saved D2 Command Center builds protect their exact copies on every surface, next to in-game loadouts (206).
# Fixtures only (Bungie mocked, pages from file://, same origin so they share IndexedDB and localStorage).
# Armor Triage cards, junk suggestion, DIM CSV export, trash search and bulk unlock; Vault records; Characters labels;
# My Weapons cleanup / unlock rules. A build protects only after it is saved, stops only after a confirmed delete,
# and an unreadable build list blocks cleanup (unknown, never safe).
import json, asyncio
from playwright.async_api import async_playwright
import os
import sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only
OPEN_DRAWERS = "new MutationObserver(() => document.querySelectorAll('details.drawer:not([open]), details.tagpop:not([open])').forEach(d => d.open = true)).observe(document, { subtree: true, childList: true });"
errors = []
def check(c, m):
  print('  ok  ' if c else '  FAIL', m)
  if not c: errors.append(m)
W, H, C, G, S, M = 101, 102, 103, 104, 105, 106
statn = {W: "Weapons", H: "Health", C: "Class", G: "Grenade", S: "Super", M: "Melee"}
HELM = 3448274439
lite = {"2": {"displayProperties": {"name": "Kepler Helm", "icon": "/a.png"}, "itemTypeDisplayName": "Helmet", "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": HELM}, "classType": 0},
        "900": {"displayProperties": {"name": "Gunner"}, "itemTypeDisplayName": "Archetype", "itemType": 19}}
def stats(d): return {"stats": {str(k): {"statHash": k, "value": v} for k, v in d.items()}}
vault, inst, st, sk = [], {}, {}, {}
def add(iid, tier, locked=False):
  vault.append({"itemHash": 2, "itemInstanceId": iid, "state": 1 if locked else 0, "bucketHash": HELM})
  inst[iid] = {"primaryStat": {"value": 550}, "gearTier": tier}; st[iid] = stats({W: 28 + tier, G: 22, S: 16}); sk[iid] = {"sockets": [{"plugHash": 900}]}
add("K0", 5)              # keeper
add("B", 3)               # Trash, the cleanup candidate until a build holds it
add("B3", 3)              # Trash, in an in-game loadout
add("B4", 3, locked=True) # Trash, locked, in a saved build later (bulk unlock must skip it)
def prof():
  return {"profileInventory": {"data": {"items": vault}}, "characters": {"data": {"c1": {"characterId": "c1", "classType": 0, "light": 550, "dateLastPlayed": "2026-11-25T00:00:00Z", "stats": {}}}},
       "characterInventories": {"data": {"c1": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": []}}},
       "itemComponents": {"instances": {"data": inst}, "stats": {"data": st}, "sockets": {"data": sk}},
       "characterLoadouts": {"data": {"c1": {"loadouts": [{"items": [{"itemInstanceId": "B3"}]}]}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
REQS = []
async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch(args=['--disable-web-security']); pg = await b.new_page(viewport={'width': 1400, 'height': 1100}); await pg.add_init_script(OPEN_DRAWERS)
    perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
    pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
    async def route(rt):
      u = rt.request.url
      if '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": statn.get(int(u.rstrip('/').split('/')[-1]), '')}})
      elif '/Manifest/Destiny' in u: body = ok({})
      elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
      elif 'lite.json' in u: body = lite
      elif 'GetMembershipsForCurrentUser' in u: body = ok({'destinyMemberships': [{'membershipType': 3, 'membershipId': '42'}], 'primaryMembershipId': '42', 'bungieNetUser': {'membershipId': 'B1'}})
      elif '/Profile/' in u: body = ok(prof())
      elif '/Actions/' in u: REQS.append(u); body = ok(0)
      elif u.endswith('.png'): return await rt.fulfill(body=b'')
      else: return await local_only(rt)
      await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
    await pg.route('**/*', route)
    A = 'file:///home/claude/godroll-checker/armor.html'
    await pg.goto(A)
    await pg.evaluate("""localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}));
      localStorage.setItem('armorRule:rLocked','0'); localStorage.setItem('armorRule:rDupes','1')""")
    await pg.evaluate("indexedDB.deleteDatabase('d2rollcheck')")
    await pg.goto(A); await pg.wait_for_selector('.card', timeout=30000); await pg.wait_for_timeout(500)
    snap = """(() => Object.fromEntries(state.items.map(i => [i.id, { v: i.v, tag: tagFor(i), cl: elOf(i).cl, pw: elOf(i).pw }])))()"""
    R = await pg.evaluate(snap)
    check(R['B']['cl'] == 'candidate' and R['B']['tag'] == ['junk'], 'before any build: B is the cleanup candidate')
    check(R['B3']['cl'] == 'review' and 'Used in a saved loadout' in R['B3']['pw'], 'in-game loadout still protects (component 206)')
    # ---- save a build holding B and B4 (exact instances) ----
    await pg.evaluate("""Loadouts.store().save(localStorage.getItem('acctOwner'), Loadouts.normalize({ name: 'Titan test', cls: 0, account: {membershipType: 3, membershipId: '42'},
      items: [{ slot: 'helmet', hash: 2, id: 'B' }, { slot: 'helmet', hash: 2, id: 'B4', equip: false }] }), { mode: 'new' })""")
    R = await pg.evaluate(snap)   # no rescan: the build protects at once
    check(R['B']['cl'] == 'review' and R['B']['tag'] == [] and 'In a saved build (D2 Command Center)' in R['B']['pw'], 'saved build protects B at once, named as a build (%s)' % R['B']['pw'])
    check('Used in a saved loadout' not in R['B']['pw'], 'not mistaken for an in-game loadout')
    await pg.click('#btnScan'); await pg.wait_for_timeout(1500)
    R = await pg.evaluate(snap)
    check(R['B']['cl'] == 'review' and R['B']['tag'] == [], 'after a rescan B is still protected, no junk')
    card = await pg.text_content('.card[data-open="B"]')
    check('PROTECTED' in card, 'Armor Triage card shows PROTECTED')
    await pg.evaluate("(() => { window._csv = null; const o = URL.createObjectURL; URL.createObjectURL = b => { window._csv = b; return o.call(URL, b); }; return 1; })()")
    await pg.click('#btnCsv'); await pg.wait_for_timeout(300)
    csv = await pg.evaluate("window._csv && window._csv.text()")
    junk = sorted(r.split(',')[0].strip('"') for r in (csv or '').split('\r\n')[1:] if r and r.split(',')[3] == '"junk"')   # no file when nothing gets a tag
    check(junk == [], 'DIM export: no junk for build pieces (%s)' % junk)
    srch = await pg.evaluate("state.items.filter(i => i.v === 'trash' && elOf(i).junk).map(i => i.id)")
    check(srch == [], 'trash search leaves the build pieces out (%s)' % srch)
    # ---- bulk unlock skips the locked build piece ----
    await pg.evaluate("state.picked = new Set(['B4']); document.getElementById('bulkUnlock').click()"); await pg.wait_for_timeout(1200)
    check(not any('SetLockState' in u for u in REQS), 'bulk unlock skips the locked piece in a saved build (%s)' % REQS)
    # ---- Vault and Characters read the same protection ----
    await pg.goto('file:///home/claude/godroll-checker/vault.html'); await pg.wait_for_function("window.vaultInventory && vaultInventory().length > 0", timeout=30000); await pg.wait_for_timeout(500)
    vb = await pg.evaluate("vaultInventory().find(x => x.id === 'B')")
    check(vb['inLoadout'] is True and vb['eval'] and 'In a saved build (D2 Command Center)' in vb['eval']['why'] and vb['eval']['cleanup'] != 'candidate', 'Vault: build protection on B, not a cleanup candidate')
    await pg.goto('file:///home/claude/godroll-checker/character.html'); await pg.wait_for_function("state.vault && state.vault.length > 0", timeout=30000)
    cb = await pg.evaluate("(() => { const i = state.vault.find(x => x.id === 'B'); return [i.loadout, ArmorView.fromSaved('B', { hash: 2, locked: false, equipped: false, loadout: i.loadout, cls: 0, bucket: %d }).pw]; })()" % HELM)
    check(cb[0] is True and 'In a saved build (D2 Command Center)' in cb[1], 'Characters: build protection on B %s' % cb)
    # ---- My Weapons rules: cleanup, duplicate junk and bulk unlock check the builds again now ----
    await pg.goto('file:///home/claude/godroll-checker/index.html#weapons'); await pg.wait_for_timeout(1500)
    mw = await pg.evaluate("[cleanOk({id: 'B', ev: {cleanup: 'candidate'}}), cleanOk({id: 'ZZ', ev: {cleanup: 'candidate'}}), isProtected({id: 'B'}), isProtected({id: 'ZZ'})]")
    check(mw == [False, True, True, False], 'My Weapons: a copy in a saved build is never a cleanup candidate and counts as protected %s' % mw)
    # ---- unreadable build list: unknown, never safe ----
    await pg.evaluate("localStorage.setItem('loIds:' + localStorage.getItem('acctOwner'), '{broken')")
    un = await pg.evaluate("(() => { const lo = WeaponEval.loadoutIds({ characterLoadouts: { data: {} } }); return [lo.known, WeaponEval.inLoadout(lo, 'ZZ')]; })()")
    check(un == [False, None], 'an unreadable build list makes loadout use unknown %s' % un)
    await pg.evaluate("Loadouts.store().reconcile(localStorage.getItem('acctOwner'))"); await pg.wait_for_timeout(200)
    check(await pg.evaluate("Loadouts.has('B')"), 'reconcile rebuilds the list from IndexedDB')
    # ---- delete the build: protection goes only after the delete is confirmed ----
    await pg.goto(A); await pg.wait_for_selector('.card', timeout=30000); await pg.wait_for_timeout(500)
    await pg.evaluate("(async () => { const o = localStorage.getItem('acctOwner'); const l = await Loadouts.store().list(o); await Loadouts.store().remove(o, l[0].id, l[0].rev); })()"); await pg.wait_for_timeout(200)
    R = await pg.evaluate(snap)
    check(R['B']['cl'] == 'candidate' and R['B']['tag'] == ['junk'], 'build deleted: B is a cleanup candidate again')
    check(R['B3']['cl'] == 'review', 'the in-game loadout piece stays protected')
    # ---- account reset: nothing of the previous account protects or shows ----
    await pg.evaluate("accountReset('switch')")
    check(await pg.evaluate("state.loadouts === null"), 'account reset clears loadout data')
    check(not perr, 'no page errors %s' % perr[:2])
    await b.close()
  print('errors', errors)
asyncio.run(main())
