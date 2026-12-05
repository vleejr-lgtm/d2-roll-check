# Task 03D: Vault inventory intelligence and filter parity. Fixtures only (Bungie mocked, page from file://).
# Mixed weapons and armor (1,520 items), every item reachable past 200, weapon and armor filters by category, Armor Triage
# classifications with protection, saved loadouts and stale data, exact instance evaluation (two Riptides with the same
# name and different tiers and perks), character held vs equipped vs vault vs postmaster, account isolation, roll card for
# armor, desktop and mobile layouts.
import json, asyncio, time
from playwright.async_api import async_playwright

errors = []
def check(c, m):
    print('  ok  ' if c else '  FAIL', m)
    if not c: errors.append(m)

HELM, ARMS, CHEST, LEGS, CLS = 3448274439, 3551918588, 14239492, 20886954, 1585787867
KIN, ENE = 1498876634, 2465295065
GEN, PM = 138197802, 215593132
lite = {}
def d(h, n, t, it, tier=5, b=0, c=3): lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
d(100, "Riptide", "Fusion Rifle", 3, 5, ENE)
d(101, "Fatebringer", "Hand Cannon", 3, 5, KIN)
SLOTS = [(HELM, 'Helmet'), (ARMS, 'Gauntlets'), (CHEST, 'Chest Armor'), (LEGS, 'Leg Armor'), (CLS, 'Class Item')]
for k, (b, t) in enumerate(SLOTS):
    for c in range(3): d(200 + k * 3 + c, ['Titan', 'Hunter', 'Warlock'][c] + ' ' + t + ' X', t, 2, 5, b, c)
d(300, "Enhancement Core", "Material", 9, 3)

TIER = lambda n: 1 + n % 5
items_v, inst, weap_map, arm_map = [], {}, {}, {}
NW, NA = 900, 600
V6 = ['god', 'keep', 'close', 'review', 'trash', 'notrated']
for n in range(NW):
    iid = 'W%d' % n; v = V6[n % 6]
    items_v.append({"itemHash": 101, "itemInstanceId": iid, "bucketHash": GEN, "state": 0}); inst[iid] = {"primaryStat": {"value": 550}, "gearTier": TIER(n)}
    weap_map[iid] = [('unrated' if v == 'notrated' else v), '', '', 0, None, {"v": v, "g": "", "pe": [80, 80, 'h', 'PvE'], "pp": None, "bf": "PvE", "c": "h", "t": "community", "p": "none", "pw": [],
        "cl": "candidate" if v == 'trash' else "no", "lo": "no", "ch": [], "ms": [], "up": [], "mt": ["", TIER(n)], "why": "", "ev": "eval-1.1.0", "ac": [], "el": "solar", "dc": 1, "h": 101}]
# armor: verdict cycle keep / review / legacy / trash / not rated; class c = n % 3; slot k = (n // 3) % 5
AV = ['keep', 'review', 'legacy', 'trash', None]
exp = {'keep': 0, 'review': 0, 'legacy': 0, 'trash': 0, 'notrated': 0, 'cand': 0, 'hunter': 0, 'hunter_trash': 0, 'prot_trash': 0}
loadout_ids = []
for n in range(NA):
    iid = 'A%d' % n; c = n % 3; k = (n // 3) % 5; h = 200 + k * 3 + c; v = AV[n % 5]
    locked = n % 10 == 3   # some trash pieces are locked
    in_lo = n % 20 == 8    # some trash pieces are in a saved loadout
    if in_lo: loadout_ids.append(iid)
    items_v.append({"itemHash": h, "itemInstanceId": iid, "bucketHash": GEN, "state": 1 if locked else 0}); inst[iid] = {"primaryStat": {"value": 540}, "gearTier": TIER(n)}
    if v:
        arm_map[iid] = [v, 'Reason ' + v, 1 if v == 'legacy' else 0, 0, {"h": h, "t": TIER(n), "a": "Powerhouse" if n % 2 else "Gunner", "x": "Class", "s": "", "sl": SLOTS[k][1], "c": c, "tot": 70,
            "st": [30, 0, 10, 0, 30, 0], "mw": n % 4 == 0 and 1 or 0, "lo": 1 if in_lo else 0, "rk": "", "eq": 0, "lk": 1 if locked else 0}]
    key = v or 'notrated'; exp[key] += 1
    if c == 1: exp['hunter'] += 1
    if v == 'trash':
        if c == 1: exp['hunter_trash'] += 1
        if locked or in_lo: exp['prot_trash'] += 1
        else: exp['cand'] += 1
# location cases: equipped and held on characters, postmaster, same name different tier and perks
inv_c1 = [{"itemHash": 100, "itemInstanceId": "RIP4", "bucketHash": ENE}, {"itemHash": 203, "itemInstanceId": "HELD", "bucketHash": ARMS},
          {"itemHash": 101, "itemInstanceId": "PMW", "bucketHash": PM}, {"itemHash": 300, "bucketHash": 1469714392, "quantity": 9}]
eq_c1 = [{"itemHash": 100, "itemInstanceId": "RIP5", "bucketHash": ENE}, {"itemHash": 201, "itemInstanceId": "EQA", "bucketHash": HELM}]
inv_c2 = [{"itemHash": 202, "itemInstanceId": "WLK", "bucketHash": HELM}]
inst.update({"RIP4": {"primaryStat": {"value": 551}, "gearTier": 4}, "RIP5": {"primaryStat": {"value": 552}, "gearTier": 5}, "HELD": {"primaryStat": {"value": 540}, "gearTier": 3},
             "PMW": {"primaryStat": {"value": 500}, "gearTier": 2}, "EQA": {"primaryStat": {"value": 545}, "gearTier": 5}, "WLK": {"primaryStat": {"value": 545}, "gearTier": 5}})
# RIP5: rated as Tier 4 by an older scan (the plug name bug): the live Tier 5 wins and the verdict says out of date
weap_map['RIP5'] = ['god', '', '1/2', 0, None, {"v": "god", "g": "selected", "pe": [88, 88, 'h', 'PvE'], "pp": None, "bf": "PvE", "c": "h", "t": "community", "p": "flagged", "pw": ["Tier 4 (harder to get again)"],
    "cl": "no", "lo": "no", "ch": [], "ms": [], "up": ["Overflow"], "mt": ["", 4], "why": "The selected perks are a complete PvE roll backed by 2 curators.", "ev": "eval-1.1.0", "ac": ["pve"], "el": "arc", "dc": 2, "h": 100, "pk": ["Envious Arsenal", "Bait and Switch"]}]
weap_map['RIP4'] = ['trash', '', '2/2', 0, None, {"v": "trash", "g": "", "pe": [20, 20, 'h', 'PvE'], "pp": None, "bf": "PvE", "c": "h", "t": "community", "p": "flagged", "pw": ["Tier 4 (harder to get again)"],
    "cl": "review", "lo": "no", "ch": [], "ms": ["Overflow"], "up": [], "mt": ["", 4], "why": "Weak in every rated activity.", "ev": "eval-1.1.0", "ac": [], "el": "arc", "dc": 2, "h": 100, "pk": ["Pulse Monitor", "Chill Clip"]}]
# an entry saved for another item hash under an id that now holds this item: never shown
weap_map['PMW'] = ['god', '', '', 0, None, {"v": "god", "g": "selected", "pe": [90, 90, 'h', 'PvE'], "pp": None, "bf": "PvE", "c": "h", "t": "community", "p": "none", "pw": [], "cl": "no", "lo": "no", "ch": [], "ms": [], "mt": ["", 2], "why": "", "ev": "eval-1.1.0", "ac": [], "dc": 1, "h": 999}]
arm_map['EQA'] = ['trash', 'Dismantle this one.', 0, 0, {"h": 201, "t": 5, "a": "Gunner", "x": "Super", "s": "", "sl": "Helmet", "c": 1, "tot": 66, "st": [30, 0, 0, 0, 6, 30], "mw": 0, "lo": 0, "rk": "2/2", "eq": 1, "lk": 0}]
arm_map['HELD'] = ['trash', 'Dismantle this one.', 0, 0]     # saved by an older Armor Triage (no facts): out of date
arm_map['WLK'] = ['keep', 'Keep this one.', 0, 0, {"h": 202, "t": 4, "a": "Specialist", "x": "Weapons", "s": "", "sl": "Helmet", "c": 2, "tot": 68, "st": [20, 0, 30, 0, 0, 0], "mw": 1, "lo": 0, "rk": "", "eq": 0, "lk": 0}]   # tier changed 4 -> 5
OWNER = 'B1:42'
prof = {"profileInventory": {"data": {"items": items_v}},
  "characters": {"data": {"c1": {"characterId": "c1", "classType": 1, "light": 2010, "dateLastPlayed": "2026-11-26T00:00:00Z"}, "c2": {"characterId": "c2", "classType": 2, "light": 1990, "dateLastPlayed": "2026-11-20T00:00:00Z"}}},
  "characterInventories": {"data": {"c1": {"items": inv_c1}, "c2": {"items": inv_c2}}},
  "characterEquipment": {"data": {"c1": {"items": eq_c1}, "c2": {"items": []}}},
  "characterLoadouts": {"data": {"c1": {"loadouts": [{"items": [{"itemInstanceId": x} for x in loadout_ids] + [{"itemInstanceId": "0"}]}]}}},
  "itemComponents": {"instances": {"data": inst}}}
TOTAL = NW + NA + 7
ok = lambda r: {"ErrorCode": 1, "Response": r}

async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch(args=['--disable-web-security']); pg = await b.new_page(viewport={'width': 1440, 'height': 1000})
    perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
    async def route(rt):
      u = rt.request.url
      if 'Destiny2/Manifest' in u and u.rstrip('/').endswith('Manifest'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
      elif '/c/lite.json' in u: body = lite
      elif '/Item/' in u and '/Profile/' in u:
        iid = u.split('/Item/')[1].split('/')[0]
        body = ok({"instance": {"data": inst.get(iid, {})}, "stats": {"data": {"stats": {}}}, "sockets": {"data": {"sockets": []}}, "reusablePlugs": {"data": {"plugs": {}}}})
      elif '/Manifest/' in u: body = ok({})
      elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42", "bungieNetUser": {"membershipId": "B1"}})
      elif '/Profile/' in u: body = ok(prof)
      elif u.endswith('.png'): return await rt.fulfill(body=b'')
      else: return await rt.continue_()
      await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
    await pg.route('**/*', route)
    url = 'file:///home/claude/godroll-checker/vault.html'
    await pg.goto(url)
    await pg.evaluate("([w, a, o]) => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('acctOwner', o); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3}));"
                      " localStorage.setItem('verdicts:weapons', JSON.stringify({at: Date.now(), owner: o, m: w})); localStorage.setItem('verdicts:armor', JSON.stringify({at: Date.now(), owner: o, v: 2, stats: ['Weapons','Health','Class','Grenade','Super','Melee'], m: a})); }", [weap_map, arm_map, OWNER])
    t0 = time.time()
    await pg.goto(url); await pg.wait_for_selector('.vit', timeout=30000); await pg.wait_for_timeout(500)
    print('load to rows: %.1f s' % (time.time() - t0))
    shot = '/home/claude/tests/vault_parity_'

    # ---- 1. location chips: Everywhere, Vault, each character, Postmaster ----
    where = await pg.eval_on_selector_all('#vWhere option', "e => e.map(x => [x.dataset.w, +x.dataset.n])")
    W = dict(where)
    check(W.get('all') == TOTAL - 1 + 1, 'Everywhere counts every item (%s of %d)' % (W.get('all'), TOTAL))
    check(W.get('vault') == NW + NA, 'Vault counts the vault items only (%s)' % W.get('vault'))
    check(W.get('c1') == 5 and W.get('c2') == 1, 'Hunter holds 5 (equipped and inventory, postmaster excluded), Warlock 1 (%s, %s)' % (W.get('c1'), W.get('c2')))
    check(W.get('pm') == 1, 'Postmaster counts its item apart (%s)' % W.get('pm'))

    # ---- 2. reachability past 200 over the whole inventory ----
    await pg.select_option('#vKind select', 'weapons'); await pg.wait_for_timeout(400)
    cnt = await pg.inner_text('#vCount'); n0 = await pg.locator('.vit').count()
    check(n0 == 200 and ('of %d' % (NW + 3)) in cnt, 'Weapons: 200 drawn first, count says all %d (%s)' % (NW + 3, cnt))
    for _ in range(8):
      await pg.evaluate("window.scrollTo(0, document.body.scrollHeight)"); await pg.wait_for_timeout(250)
    n1 = await pg.locator('.vit').count()
    check(n1 > 400, 'scrolling near the end loads more rows by itself (%d)' % n1)
    await pg.evaluate("window.scrollTo(0, 0)")
    if await pg.is_visible('#vAll'): await pg.click('#vAll'); await pg.wait_for_timeout(500)
    n2 = await pg.locator('.vit').count()
    check(n2 == NW + 3, 'every weapon is reachable (%d of %d)' % (n2, NW + 3))
    exp_tr = sum(1 for n in range(NW) if V6[n % 6] == 'trash') + 1
    n_tr = await pg.evaluate("+document.querySelector('#vWf [data-wf=\"verdict:trash\"] b').textContent")
    check(n_tr == exp_tr, 'weapon Trash chip counts all %d, not only drawn rows (%s)' % (exp_tr, n_tr))
    check(await pg.is_hidden('#vAf'), 'Weapons selected: armor filters hidden')
    sorts = await pg.eval_on_selector_all('#vSort option', 'e => e.map(x => x.value)')
    check('pve' in sorts and 'pvp' in sorts and 'verdict' in sorts and 'total' not in sorts, 'weapon sorts follow the category %s' % sorts)
    ph = await pg.get_attribute('#vSearch', 'placeholder')
    check('god roll' in ph and 'weapons' in ph.lower(), 'weapon search examples (%s)' % ph)

    # ---- 3. identical names, different tiers and perks: exact instance ----
    await pg.fill('#vSearch', 'riptide'); await pg.wait_for_timeout(500)
    rows = await pg.eval_on_selector_all('.vit', "e => e.map(x => [x.dataset.roll, x.textContent])")
    R = {k: v for k, v in rows}
    check(set(R) == {'RIP4', 'RIP5'}, 'both Riptides listed by their own instance ids %s' % list(R))
    check('Tier 5' in R.get('RIP5', '') and 'GOD ROLL' in R.get('RIP5', '') and 'Tier 4' in R.get('RIP4', '') and 'TRASH' in R.get('RIP4', ''), 'each Riptide shows its own tier and its own verdict')
    check('Rescan to update' in R.get('RIP5', ''), 'the Tier 5 copy rated as Tier 4 says out of date (Rescan to update)')
    check('Hunter (equipped)' in R.get('RIP5', '') and 'Hunter' in R.get('RIP4', '') and 'equipped' not in R.get('RIP4', ''), 'equipped vs held on the same character are told apart')
    await pg.click('.vit[data-roll="RIP5"] .vname'); await pg.wait_for_selector('.rp[data-rollbox="RIP5"] .wv-sum', timeout=8000); await pg.wait_for_timeout(300)
    card = await pg.inner_text('.rp[data-rollbox="RIP5"]')
    check('Tier 5' in card and 'item Tier 5' in card and 'Tier 4' not in card, 'roll card: header and evaluation agree on Tier 5 (no Tier 4 left in the reasons)')
    check('Optional upgrade' in card and 'Needs another copy' not in card, 'roll card: a God Roll lists a better roll as an optional upgrade, never "needs another copy"')
    await pg.keyboard.press('Escape'); await pg.mouse.click(5, 5); await pg.wait_for_timeout(200)
    await pg.fill('#vSearch', 'fatebringer postmaster'); await pg.wait_for_timeout(500)
    pmrow = await pg.eval_on_selector_all('.vit', "e => e.map(x => [x.dataset.roll, x.textContent])")
    check(len(pmrow) == 1 and pmrow[0][0] == 'PMW' and 'GOD ROLL' not in pmrow[0][1] and 'Postmaster (Hunter)' in pmrow[0][1], 'an entry saved for another item hash is never shown (postmaster copy: no verdict)')
    await pg.fill('#vSearch', ''); await pg.wait_for_timeout(400)

    # ---- 4. armor: classifications, counts, filters, protection, loadouts, stale ----
    await pg.select_option('#vKind select', 'armor'); await pg.wait_for_timeout(600)
    check(await pg.is_visible('#vAf') and await pg.is_hidden('#vWf'), 'Armor selected: armor filters shown, weapon filters hidden')
    C = await pg.evaluate("Object.fromEntries([...document.querySelectorAll('#vAf [data-af^=\"verdict:\"]')].map(x => [x.dataset.af.split(':')[1], +(x.querySelector('b') || {}).textContent]))")
    print('armor chips', C)
    # extra pieces: EQA trash, HELD trash (old save), WLK keep
    check(C.get('keep') == exp['keep'] + 1 and C.get('review') == exp['review'] and C.get('legacy') == exp['legacy'] and C.get('trash') == exp['trash'] + 2 and C.get('notrated') == exp['notrated'],
          'classification chips count every armor piece: keep %s review %s get newer %s trash %s not rated %s' % (C.get('keep'), C.get('review'), C.get('legacy'), C.get('trash'), C.get('notrated')))
    check(C.get('*', NA + 3) is not None and await pg.evaluate("+document.querySelector('#vAf [data-af=\"verdict:*\"] b').textContent") == NA + 3, 'All armor counts %d' % (NA + 3))
    sorts = await pg.eval_on_selector_all('#vSort option', 'e => e.map(x => x.value)')
    check('total' in sorts and 'cls' in sorts and 'pve' not in sorts, 'armor sorts follow the category %s' % sorts)
    ph = await pg.get_attribute('#vSearch', 'placeholder')
    check('armor' in ph.lower() and 'loadout' in ph, 'armor search examples (%s)' % ph)
    await pg.evaluate("document.querySelector('#vAf details').open = true"); await pg.wait_for_timeout(100)
    cand = await pg.evaluate("+document.querySelector('#vAf [data-af=\"flags:cleanup\"] b').textContent")
    check(cand == exp['cand'], 'cleanup candidates = Trash with nothing protecting it and no loadout (%s, expected %d)' % (cand, exp['cand']))
    await pg.fill('#vSearch', 'cleanup'); await pg.wait_for_timeout(500)
    ids = await pg.eval_on_selector_all('.vit', 'e => e.map(x => x.dataset.roll)')
    if len(ids) < cand and await pg.is_visible('#vAll'): await pg.click('#vAll'); await pg.wait_for_timeout(300); ids = await pg.eval_on_selector_all('.vit', 'e => e.map(x => x.dataset.roll)')
    check(len(ids) == exp['cand'] and not any(x in ('EQA', 'HELD') for x in ids) and not any(x in loadout_ids for x in ids), 'search "cleanup" = the candidates; equipped, out of date and loadout pieces never in it (%d)' % len(ids))
    await pg.fill('#vSearch', 'trash hunter'); await pg.wait_for_timeout(500)
    if await pg.is_visible('#vAll'): await pg.click('#vAll'); await pg.wait_for_timeout(300)
    n_th = await pg.locator('.vit').count()
    check(n_th == exp['hunter_trash'] + 1, '"trash hunter" = Trash + Hunter class, the equipped Hunter helmet included (%d, expected %d)' % (n_th, exp['hunter_trash'] + 1))
    await pg.fill('#vSearch', ''); await pg.wait_for_timeout(300)
    await pg.click('#vAf [data-af="verdict:trash"]'); await pg.wait_for_timeout(300)
    await pg.click('#vAf [data-af="cls:1"]'); await pg.wait_for_timeout(400)
    if await pg.is_visible('#vAll'): await pg.click('#vAll'); await pg.wait_for_timeout(300)
    n_chip = await pg.locator('.vit').count()
    check(n_chip == n_th, 'chips Trash + Hunter give the same list as the search (%d)' % n_chip)
    # the active filters are listed once, above the list: remove the two armor ones there, What stays on Armor
    for label in ('Trash', 'Hunter'):
        await pg.click('#vActive .fb-pill:has-text("%s")' % label); await pg.wait_for_timeout(300)
    # rows: protected, loadout, stale, equipped
    await pg.fill('#vSearch', 'protected trash'); await pg.wait_for_timeout(500)
    if await pg.is_visible('#vAll'): await pg.click('#vAll'); await pg.wait_for_timeout(300)
    prot = await pg.eval_on_selector_all('.vit', "e => e.map(x => [x.dataset.roll, x.textContent])")
    P = dict(prot)
    bad = [(k, t) for k, t in P.items() if 'PROTECTED' not in t or 'Cleanup candidate' in t]; print('odd rows', bad[:2])
    check(len(P) == exp['prot_trash'] + 1 and all('PROTECTED' in t and 'Cleanup candidate' not in t for t in P.values()), 'protected Trash pieces carry PROTECTED and are never cleanup candidates (%d)' % len(P))
    check(loadout_ids[0] in P and 'Loadout' in P[loadout_ids[0]] and 'in a saved loadout' in P[loadout_ids[0]], 'saved loadout membership from component 206 by instance id')
    check('EQA' in P and 'Hunter (equipped)' in P['EQA'], 'equipped armor is protected and says where it is')
    await pg.fill('#vSearch', 'out of date'); await pg.wait_for_timeout(500)
    st = dict(await pg.eval_on_selector_all('.vit', "e => e.map(x => [x.dataset.roll, x.textContent])"))
    check(set(st) == {'HELD', 'WLK'} and all('Rescan to update' in t for t in st.values()), 'old saves and a changed tier are out of date %s' % list(st))
    check('TRASH' in st.get('HELD', '') and 'Cleanup candidate' not in st.get('HELD', ''), 'an out of date Trash never becomes a cleanup candidate')
    await pg.fill('#vSearch', ''); await pg.wait_for_timeout(300)
    # pulling armor: only to a character of its class
    await pg.fill('#vSearch', 'warlock helmet'); await pg.wait_for_timeout(500)
    dis = await pg.eval_on_selector_all('.vit [data-act="pull"]', 'e => e.map(x => x.disabled)')
    check(dis and all(dis), 'Warlock armor: Pull to the Hunter is disabled (class restriction) %s' % dis[:3])
    await pg.fill('#vSearch', ''); await pg.wait_for_timeout(300)
    # roll card for armor
    await pg.click('.vit[data-roll="A3"] .vname'); await pg.wait_for_selector('.rp[data-rollbox="A3"] .wv-sum', timeout=8000); await pg.wait_for_timeout(200)
    ac = await pg.inner_text('.rp[data-rollbox="A3"]')
    check('TRASH' in ac and 'PROTECTED' in ac and 'Locked' in ac and 'Powerhouse' in ac and 'Protection' in ac and ac.count('saved loadout') <= 2, 'armor roll card: Armor Triage classification, protection, archetype and loadout use')
    await pg.mouse.click(5, 5); await pg.wait_for_timeout(200)
    vi = await pg.evaluate("(() => { const v = vaultInventory(); const a = v.find(x => x.id === 'EQA'); return [v.length, a.where, a.equipped, a.slot, a.cls, a.eval.prot, a.inLoadout]; })()")
    check(vi[0] == TOTAL and vi[1] == 'char' and vi[2] is True and vi[3] == 'Helmet' and vi[4] == 1 and vi[5] == 'protected' and vi[6] is False, 'inventory facts for later tools: one record per item, location, slot, class, protection, loadout %s' % vi)

    # ---- 5. responsiveness at 1,500+ items ----
    ms = await pg.evaluate("(() => { const t = performance.now(); for (let k = 0; k < 3; k++){ fKind = 'all'; render(); } return (performance.now() - t) / 3; })()")
    print('full render over %d items: %.0f ms' % (TOTAL, ms))
    check(ms < 1500, 'filter, sort and draw over %d items stay responsive (%.0f ms per render)' % (TOTAL, ms))
    await pg.select_option('#vKind select', 'armor'); await pg.wait_for_timeout(300)
    await pg.fill('#vSearch', 'keep t5'); await pg.wait_for_timeout(500)
    await pg.screenshot(path=shot + 'armor_desktop.png')
    await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(400)
    check(await pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), 'Vault armor view on mobile: no page side scroll')
    await pg.screenshot(path=shot + 'armor_mobile.png')
    await pg.select_option('#vKind select', 'weapons'); await pg.wait_for_timeout(400)
    check(await pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), 'Vault weapon view on mobile: no page side scroll')
    await pg.set_viewport_size({'width': 1440, 'height': 1000}); await pg.wait_for_timeout(300)
    await pg.fill('#vSearch', 'riptide'); await pg.wait_for_timeout(400); await pg.screenshot(path=shot + 'weapons_desktop.png')

    # ---- 5b. missing loadout data: nothing is a cleanup candidate until a read with loadouts (weapons and armor) ----
    await pg.fill('#vSearch', ''); await pg.wait_for_timeout(200)
    keep_lo = prof.pop('characterLoadouts')
    await pg.click('#btnScan'); await pg.wait_for_timeout(1500)
    await pg.select_option('#vKind select', 'armor'); await pg.wait_for_timeout(400); await pg.evaluate("document.querySelector('#vAf details').open = true")
    ca = await pg.evaluate("+document.querySelector('#vAf [data-af=\"flags:cleanup\"] b').textContent")
    lo = await pg.evaluate("+document.querySelector('#vAf [data-af=\"flags:loadout\"] b').textContent")
    check(ca == 0, 'no loadouts on this read: no armor cleanup candidates (%s)' % ca)
    why = await pg.evaluate("(() => { const r = ArmorView.fromSaved('A3', { hash: 209, tier: 4, cls: 0, locked: false, equipped: false, loadout: null }); return [r.cl, r.clWhy]; })()")
    sv = await pg.evaluate("(() => { const i = state.items.find(x => x.id === %s); return [i.loadout, recOf(i).cl, recOf(i).pw]; })()" % json.dumps(loadout_ids[0]))
    check(sv[0] is None and sv[1] == 'review' and any('at the last read' in w for w in sv[2]), 'a loadout piece Armor Triage saw stays protected and says so (%s)' % sv[2])
    check(lo == 0, 'Saved loadout filter counts only this read (0 when unknown)')
    await pg.select_option('#vKind select', 'weapons'); await pg.wait_for_timeout(400); await pg.evaluate("document.querySelector('#vWf details').open = true")
    cw = await pg.evaluate("+document.querySelector('#vWf [data-wf=\"flags:cleanup\"] b').textContent")
    check(cw == 0, 'no loadouts on this read: no weapon cleanup candidates either (%s)' % cw)
    tip = await pg.evaluate("(() => { const i = state.items.find(x => x.id === 'W4'); return recOf(i).pw.join(' | '); })()")
    check('did not send saved loadouts' in tip, 'the weapon reason says why (%s)' % tip[:80])
    prof['characterLoadouts'] = keep_lo
    await pg.click('#btnScan'); await pg.wait_for_timeout(1500)
    cw2 = await pg.evaluate("+document.querySelector('#vWf [data-wf=\"flags:cleanup\"] b').textContent")
    await pg.select_option('#vKind select', 'armor'); await pg.wait_for_timeout(400)
    ca2 = await pg.evaluate("+document.querySelector('#vAf [data-af=\"flags:cleanup\"] b').textContent")
    check(ca2 == exp['cand'] and cw2 == exp_tr - 1, 'a read with loadouts restores normal eligibility (armor %s, weapons %s)' % (ca2, cw2))

    # ---- 6. account isolation: maps saved by another account are never shown ----
    await pg.evaluate("(() => { for (const k of ['verdicts:weapons', 'verdicts:armor']){ const m = JSON.parse(localStorage.getItem(k)); m.owner = 'B9:77'; localStorage.setItem(k, JSON.stringify(m)); } })()")
    await pg.evaluate("ls.set('acctOwner', 'B1:42')")
    await pg.goto(url); await pg.wait_for_selector('.vit', timeout=30000); await pg.wait_for_timeout(500)
    await pg.select_option('#vKind select', 'armor'); await pg.wait_for_timeout(400)
    nr = await pg.evaluate("+document.querySelector('#vAf [data-af=\"verdict:notrated\"] b').textContent")
    tx = await pg.inner_text('#vList')
    check(nr == NA + 3 and 'TRASH' not in tx, 'another account\'s saved armor results are not shown (all %d Not rated)' % nr)
    await pg.select_option('#vKind select', 'weapons'); await pg.wait_for_timeout(400)
    check('GOD ROLL' not in await pg.inner_text('#vList'), 'another account\'s saved weapon results are not shown')
    # ---- 7. 05K.1: switching location and category over and over moves nothing; zero results always offer a way back ----
    where_js = "(() => ['#vSearch', '#vWhere select', '#vKind select', '#vSort'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y + scrollY), Math.round(r.width), Math.round(r.height)].join(','); }).join(' | '))()"
    for vw, vh in ((1440, 1000), (390, 844)):
      await pg.set_viewport_size({'width': vw, 'height': vh}); await pg.wait_for_timeout(300)
      await pg.select_option('#vWhere select', 'all'); await pg.select_option('#vKind select', 'all'); await pg.wait_for_timeout(200)
      first = await pg.evaluate(where_js); n_opts = await pg.evaluate("document.querySelectorAll('#vWhere option, #vKind option').length")
      moved, wrong, over = [], [], 0
      for _ in range(2):
        for w in await pg.eval_on_selector_all('#vWhere option', 'e => e.map(x => x.value)'):
          await pg.select_option('#vWhere select', w)
          for k in await pg.eval_on_selector_all('#vKind option', 'e => e.filter(x => !x.disabled).map(x => x.value)'):
            await pg.select_option('#vKind select', k)
            now = await pg.evaluate(where_js)
            if now != first: moved.append((w, k, now))
            got = await pg.evaluate("[document.querySelector('#vWhere select').value, document.querySelector('#vKind select').value, localStorage.getItem('vaultWhere'), localStorage.getItem('vaultKind')]")
            if got != [w, k, w, k]: wrong.append((w, k, got))
            over = max(over, await pg.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'))
      check(not moved and not wrong and over <= 0, 'at %dpx the search and selectors never move, keep the choice and nothing overflows (%s %s %s)' % (vw, moved[:1], wrong[:1], over))
      check(n_opts == await pg.evaluate("document.querySelectorAll('#vWhere option, #vKind option').length"), 'every location and category stays listed')
      await pg.select_option('#vKind select', 'all'); await pg.select_option('#vWhere select', 'vault'); await pg.fill('#vSearch', 'zzzznothing'); await pg.wait_for_timeout(500)
      ways = await pg.eval_on_selector_all('#vList [data-fbway]', 'e => e.map(x => x.textContent)')
      check('Clear search' in ways and 'Clear all' in ways, 'zero results offers the ways back (%s)' % ways)
      await pg.click('#vList [data-fbway] >> text=Clear all'); await pg.wait_for_timeout(300)
      back = await pg.evaluate("[document.querySelector('#vSearch').value, document.querySelector('#vWhere select').value, document.querySelector('#vKind select').value, document.querySelectorAll('#vList .vit').length > 0]")
      check(back == ['', 'all', 'all', True], 'Clear all brings every item back (%s)' % back)
    check(not perr, 'no page errors %s' % perr[:2])
    await b.close()
  print('errors', errors)
asyncio.run(main())
