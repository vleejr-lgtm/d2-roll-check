# Task 03D safety: Armor Triage protection and cleanup eligibility, DIM export junk suppression, missing / stale loadouts.
# Fixtures only (Bungie mocked, page from file://). The verdict (Trash) stays; only cleanup candidates get a suggested
# junk tag; your own tags are never changed; no loadout data on a read means no junk until a read with loadouts.
import json, asyncio
from playwright.async_api import async_playwright
OPEN_DRAWERS = "new MutationObserver(() => document.querySelectorAll('details.drawer:not([open]), details.tagpop:not([open])').forEach(d => d.open = true)).observe(document, { subtree: true, childList: true });"
errors = []
def check(c, m):
  print('  ok  ' if c else '  FAIL', m)
  if not c: errors.append(m)
W, H, C, G, S, M = 101, 102, 103, 104, 105, 106
statn = {W: "Weapons", H: "Health", C: "Class", G: "Grenade", S: "Super", M: "Melee"}
HELM = 3448274439
lite = {}
lite["2"] = {"displayProperties": {"name": "Kepler Helm", "icon": "/a.png"}, "itemTypeDisplayName": "Helmet", "itemType": 2, "inventory": {"tierType": 5, "bucketTypeHash": HELM}, "classType": 0}
lite["900"] = {"displayProperties": {"name": "Gunner"}, "itemTypeDisplayName": "Archetype", "itemType": 19}
def stats(d): return {"stats": {str(k): {"statHash": k, "value": v} for k, v in d.items()}}
vault, inst, st, sk = [], {}, {}, {}
def add(iid, tier, locked=False, where=None):
  it = {"itemHash": 2, "itemInstanceId": iid, "state": 1 if locked else 0, "bucketHash": HELM}
  (where if where is not None else vault).append(it)
  inst[iid] = {"primaryStat": {"value": 550}, "gearTier": tier}; st[iid] = stats({W: 28 + tier, G: 22, S: 16}); sk[iid] = {"sockets": [{"plugHash": 900}]}
equipped = []
add("K0", 5)                       # keeper (best of the group)
add("B", 3)                        # Trash, nothing protects it: the only cleanup candidate
add("B2", 3, where=equipped)       # Trash, equipped
add("B3", 3)                       # Trash, in a saved loadout
add("B4", 3, locked=True)          # Trash, locked (locked rule off)
add("B5", 3)                       # Trash, your favorite tag
add("B6", 3)                       # Trash, in a saved loadout, you tagged it junk yourself: your tag stays
add("B7", 3)                       # Trash, Protect this copy (rollPrefs)
STATE = {'lo': True}
def prof():
  p = {"profileInventory": {"data": {"items": vault}}, "characters": {"data": {"c1": {"characterId": "c1", "classType": 0, "light": 550, "dateLastPlayed": "2026-11-25T00:00:00Z"}}},
       "characterInventories": {"data": {"c1": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": equipped}}},
       "itemComponents": {"instances": {"data": inst}, "stats": {"data": st}, "sockets": {"data": sk}}}
  if STATE['lo']: p["characterLoadouts"] = {"data": {"c1": {"loadouts": [{"items": [{"itemInstanceId": "B3"}, {"itemInstanceId": "B6"}]}]}}}
  return p
ok = lambda r: {"ErrorCode": 1, "Response": r}

async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch(args=['--disable-web-security']); pg = await b.new_page(viewport={'width': 1400, 'height': 1100}); await pg.add_init_script(OPEN_DRAWERS)
    perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
    async def route(rt):
      u = rt.request.url
      if '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": statn.get(int(u.rstrip('/').split('/')[-1]), '')}})
      elif '/Manifest/Destiny' in u: body = ok({})
      elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
      elif 'lite.json' in u: body = lite
      elif 'GetMembershipsForCurrentUser' in u: body = ok({'destinyMemberships': [{'membershipType': 3, 'membershipId': '42'}], 'primaryMembershipId': '42', 'bungieNetUser': {'membershipId': 'B1'}})
      elif '/Profile/' in u: body = ok(prof())
      elif '/Actions/' in u: body = ok(0)
      elif u.endswith('.png'): return await rt.fulfill(body=b'')
      else: return await rt.continue_()
      await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
    await pg.route('**/*', route)
    url = 'file:///home/claude/godroll-checker/armor.html'
    await pg.goto(url)
    await pg.evaluate("""localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3}));
      localStorage.setItem('armorRule:rLocked','0'); localStorage.setItem('armorRule:rDupes','1');
      localStorage.setItem('tags', JSON.stringify({B5: ['favorite'], B6: ['junk']})); localStorage.setItem('rollPrefs', JSON.stringify({protect: {B7: true}}))""")
    await pg.goto(url); await pg.wait_for_selector('.card', timeout=30000); await pg.wait_for_timeout(500)
    snap = """(() => Object.fromEntries(state.items.map(i => [i.id, { v: i.v, tag: tagFor(i), cl: elOf(i).cl, lo: elOf(i).lo, pw: elOf(i).pw, why: elOf(i).clWhy }])))()"""
    R = await pg.evaluate(snap)
    print({k: (v['v'], v['tag'], v['cl']) for k, v in R.items()})
    check(all(R[k]['v'] == 'trash' for k in ['B', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7']) and R['K0']['v'] == 'keep', 'the Armor Triage verdict stays Trash for every copy (quality unchanged)')
    check(R['B']['tag'] == ['junk'] and R['B']['cl'] == 'candidate', 'unprotected Trash with loadouts read and none: cleanup candidate, junk suggested')
    check(R['B2']['tag'] == [] and R['B2']['cl'] == 'review' and 'Equipped' in R['B2']['pw'], 'equipped Trash armor: no junk, manual review, protected (Equipped)')
    check(R['B3']['tag'] == [] and R['B3']['cl'] == 'review' and 'Used in a saved loadout' in R['B3']['pw'], 'Trash armor in a saved loadout: no junk, protected')
    check(R['B4']['tag'] == [] and 'Locked' in R['B4']['pw'], 'locked Trash armor: no junk, protected')
    check(R['B5']['tag'] == ['favorite'] and R['B5']['cl'] == 'review', 'favorite tag: your tag stays, never a cleanup candidate')
    check(R['B6']['tag'] == ['junk'] and R['B6']['cl'] == 'review', 'your own junk tag on a loadout piece is kept as you set it (never changed), but it is not a cleanup candidate')
    check(R['B7']['tag'] == [] and 'You protected it' in R['B7']['pw'], 'Protect this copy: no junk, protected')
    card = await pg.text_content('.card[data-open="B2"]'); print('card B2:', card[:300])
    check('Trash' in card and 'PROTECTED' in card and 'Manual review' in card and 'Dismantle this one' not in card and 'not suggested for cleanup' in card, 'equipped Trash card: verdict Trash, PROTECTED, Manual review, no dismantle advice')
    cb = await pg.text_content('.card[data-open="B"]'); check('Cleanup candidate' in cb and 'Dismantle this one' in cb, 'the candidate card says Cleanup candidate (the dismantle advice stays there)')
    # the detail panel and the badge tooltip say the same as the card (05K.1)
    await pg.evaluate("openArmor(byId('B2'))")
    await pg.wait_for_selector('#dbody .verdictbox'); vb = await pg.text_content('#dbody .verdictbox')
    check('Dismantle this one' not in vb and 'not suggested for cleanup' in vb and 'PROTECTED' in vb and 'Manual review' in vb, 'equipped Trash detail panel: no dismantle advice, protection shown (%s)' % vb[:120])
    await pg.click('#dClose')
    tips = await pg.evaluate("ArmorView.badges({rated: true, v: 'trash', why: 'Dismantle this one. x', cl: 'review', prot: 'protected', pw: ['Locked'], lo: 'no', clWhy: ''})")
    check('Dismantle this one' not in tips, 'the badge tooltip carries no dismantle advice for a protected piece')
    leg = await pg.evaluate("ArmorView.whyFor('Old exotic. Get a new Tier 5 copy, then dismantle this one.', 'no', 'protected')")
    check('dismantle' not in leg.lower(), 'a protected old exotic is not told to be dismantled (%s)' % leg)
    # DIM export: the same decision
    await pg.evaluate("(() => { window._csv = null; const o = URL.createObjectURL; URL.createObjectURL = b => { window._csv = b; return o.call(URL, b); }; return 1; })()")
    await pg.click('#btnCsv'); await pg.wait_for_timeout(300)
    csv = await pg.evaluate("window._csv && window._csv.text()")
    rows = {r.split(',')[0].strip('"'): r for r in (csv or '').split('\r\n')[1:]}
    junk = sorted(k for k, r in rows.items() if r.split(',')[3] == '"junk"')
    check(junk == ['B', 'B6'], 'DIM export: junk only for the cleanup candidate, plus your own junk tag (%s)' % junk)
    check('B2' not in rows and 'B3' not in rows and 'B4' not in rows, 'protected Trash without your own tag is not exported with a tag')
    check('Manual review required' in rows.get('B6', '') and 'Used in a saved loadout' in rows.get('B6', ''), 'export note explains the protection')
    saved = await pg.evaluate("JSON.parse(localStorage.getItem('verdicts:armor')).m")
    check(saved['B3'][4]['lo'] == 1 and saved['B'][4]['lo'] == 0, 'saved per instance: loadout seen on this read')
    srch = await pg.evaluate("state.items.filter(i => i.v === 'trash' && elOf(i).junk).map(i => i.id)")
    check(srch == ['B'], 'Copy DIM search for trash uses the same decision (%s)' % srch)

    # ---- missing loadout data: no junk until a read with loadouts ----
    STATE['lo'] = False
    await pg.click('#btnScan'); await pg.wait_for_timeout(1500)
    R = await pg.evaluate(snap)
    check(R['B']['tag'] == [] and R['B']['cl'] == 'review' and R['B']['lo'] == 'unknown', 'no loadouts on this read: no junk suggestion, manual review')
    check('did not send saved loadouts' in R['B']['why'], 'the reason is explained (%s)' % R['B']['why'][:90])
    check(R['B6']['tag'] == ['junk'], 'your own tag is still untouched')
    check('Loadout use unknown' in await pg.text_content('.card[data-open="B"]'), 'card says Loadout use unknown')
    await pg.click('#btnCsv'); await pg.wait_for_timeout(300)
    csv = await pg.evaluate("window._csv && window._csv.text()")
    junk = sorted(r.split(',')[0].strip('"') for r in csv.split('\r\n')[1:] if r.split(',')[3] == '"junk"')
    check(junk == ['B6'], 'DIM export without loadout data: no suggested junk at all, your own tag only (%s)' % junk)
    saved = await pg.evaluate("JSON.parse(localStorage.getItem('verdicts:armor')).m")
    check(saved['B'][4]['lo'] is None, 'saved as unknown, not as "not in a loadout"')
    # ---- a read with loadouts restores normal eligibility ----
    STATE['lo'] = True
    await pg.click('#btnScan'); await pg.wait_for_timeout(1500)
    R = await pg.evaluate(snap)
    check(R['B']['tag'] == ['junk'] and R['B']['cl'] == 'candidate', 'a successful refresh with loadouts restores the candidate')
    # ---- 05K.1 card layouts: a style switch only; protection stays, nothing is redrawn, the choice is remembered ----
    first = await pg.evaluate("(window.__c = document.querySelector('#grid .card'), document.querySelectorAll('#grid .card').length)")
    for mode in ['compact', 'grid']:
      await pg.click('[data-invview="%s"]' % mode)
      v = await pg.evaluate("""(mode) => { const g = document.getElementById('grid'), c = g.querySelector('.card[data-open="B2"]'), shown = s => { const e = c.querySelector(s); return !!e && getComputedStyle(e).display !== 'none'; };
        return { cls: g.classList.contains('iv-' + mode), n: g.querySelectorAll('.card').length, same: window.__c === g.querySelector('.card'), prot: shown('.aelig'), badge: shown('.badge'), eq: shown('.eqbadge'), lock: shown('[data-act="lock"]'), pills: shown('.pills'), reason: shown('.reason'), saved: localStorage.getItem('invView') }; }""", mode)
      check(v['cls'] and v['n'] == first and v['same'] and v['saved'] == mode, '%s layout: same cards, not redrawn, remembered %s' % (mode, v))
      check(v['prot'] and v['badge'] and v['eq'] and v['lock'] and not v['pills'], '%s layout keeps verdict, protection, equipped and actions %s' % (mode, v))
      check(v['reason'] == (mode == 'compact'), '%s layout reason line %s' % (mode, v))
    await pg.click('[data-invview="detailed"]')
    check(await pg.evaluate("!document.getElementById('grid').matches('.iv-compact,.iv-grid')"), 'back to Detailed')

    # ---- account switch: the previous account's loadouts are gone with its items ----
    await pg.evaluate("accountReset('switch')")
    gone = await pg.evaluate("[state.loadouts, state.items.length]")
    check(gone[0] is None and gone[1] == 0, 'after an account reset no loadout data or items of the previous account remain %s' % gone)
    check(not perr, 'no page errors %s' % perr[:2])
    await b.close()
  print('errors', errors)
asyncio.run(main())
