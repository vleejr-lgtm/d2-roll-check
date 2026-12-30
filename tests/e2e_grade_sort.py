"""My Weapons: sorting by the letter a card shows (PvE grade, PvP grade, Aegis tier), best first and reversed.
The scan, the lists (Aegis tier) and the cards are the real page; only the evaluator's scores per copy are set to known
numbers, so every letter from S to F is there. Letters and order are read from the drawn cards.
Fixtures only. Screenshots: grade_sort_1440.png, grade_sort_390.png."""
import json, asyncio
from playwright.async_api import async_playwright
import _paths

# instance id: (hash, name, Aegis tier, PvE score, PvP score); None = no grade in that mode
ITEMS = {
  '6900001':  (101, "Felwinter's Lie", 'A', 59, 80),
  '61000001': (101, "Felwinter's Lie", 'A', 59, 80),    # an identical copy: a longer number, so it comes after 6900001
  '6000002':  (102, 'Convened Recurve', 'B', 10, None),
  '6000003':  (103, 'Better Devils', 'C', 46, 95),      # C like Felwinter's Lie with a lower score: the name decides
  '6000004':  (104, 'Zenith Rifle', 'S', 92, 65),
  '6000005':  (105, 'Dawn Relic', 'D', 35, 31),
  '6000006':  (106, 'Unlisted Bow', '', None, None),
  '6000007':  (107, 'Amber Exotic', '', None, None),    # exotic: no evaluation, no grade chip
}
FEL, FEL2, REC, DEV, ZEN, DAWN, BOW, EXO = ITEMS
TIER = {107: 6}
PERK1, PERK2 = 11, 12
lite = {str(PERK1): {"displayProperties": {"name": "Outlaw", "icon": "/p.png"}, "itemTypeDisplayName": "Trait", "itemType": 19},
        str(PERK2): {"displayProperties": {"name": "Rampage", "icon": "/p.png"}, "itemTypeDisplayName": "Trait", "itemType": 19}}
for h, name, *_ in ITEMS.values():
  lite[str(h)] = {"displayProperties": {"name": name, "icon": "/x.png"}, "itemTypeDisplayName": "Hand Cannon", "itemType": 3, "inventory": {"tierType": TIER.get(h, 5)}}
wl = 'title:Test list\n\n' + '\n'.join('//notes:Aegis %s\ndimwishlist:item=%d&perks=%d,%d\n' % (t, h, PERK1, PERK2)
                                       for h, t in sorted({(v[0], v[2]) for v in ITEMS.values() if v[2]}))
prof = {"profileInventory": {"data": {"items": [{"itemHash": v[0], "itemInstanceId": k, "state": 1 if k == FEL else 0} for k, v in reversed(ITEMS.items())]}},
  "characters": {"data": {"c1": {"characterId": "c1", "classType": 1, "light": 550, "dateLastPlayed": "2026-11-25T00:00:00Z"}}},
  "characterInventories": {"data": {"c1": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": []}}},
  "itemComponents": {"instances": {"data": {k: {"primaryStat": {"value": 550}} for k in ITEMS}},
    "sockets": {"data": {k: {"sockets": [{"plugHash": PERK1, "isVisible": True}, {"plugHash": PERK2, "isVisible": True}]} for k in ITEMS}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
SET = """scores => { for (const it of state.items){ const s = scores[it.id]; if (!it.ev) continue;
  ['pve', 'pvp'].forEach((m, i) => { it.ev[m] = s[i] == null ? null : Object.assign({}, it.ev[m] || {}, { score: s[i], selected: s[i], grade: WeaponEval.grade(s[i]) }); }); }
  finishRate(); }"""
# the letters on each drawn card, by instance id
SHOWN = """() => Object.fromEntries([...document.querySelectorAll('#grid .card')].map(c => { const chip = (c.querySelector('.wv-chip.gr') || {}).textContent || '';
  const bars = [...c.querySelectorAll('.mg-g')].map(x => x.textContent), of = m => { const x = new RegExp(m + ' (\\\\S)').exec(chip); return x ? x[1] : ''; };
  return [c.dataset.open, { aegis: (c.querySelector('.cstats .aegis') || {}).textContent || '', pve: of('PvE') || bars[0] || '', pvp: of('PvP') || bars[1] || '' }]; }))"""
ORDER = "() => [...document.querySelectorAll('#grid .card')].map(c => c.dataset.open)"

async def main():
  errs = []; asked = []
  def check(c, what):
    print(('ok   ' if c else 'FAIL ') + what)
    if not c: errs.append(what)
  async with async_playwright() as p:
    b = await p.chromium.launch(args=['--disable-web-security']); pg = await b.new_page(viewport={'width': 1440, 'height': 1000})
    pg.set_default_timeout(15000)
    async def route(rt):
      u = rt.request.url; h = {"access-control-allow-origin": "*"}
      if u.startswith('file:'): return await rt.continue_()
      asked.append(u)
      if 'Destiny2/Manifest/Destiny' in u: body = ok({"displayProperties": {"name": ""}, "itemCount": 10, "category": 3})
      elif 'Destiny2/Manifest' in u: body = ok({"version": "v3", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
      elif 'lite.json' in u: body = lite
      elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42"})
      elif '/Profile/' in u: body = ok(prof)
      elif 'voltron' in u: return await rt.fulfill(body=wl, headers=h)
      else: return await rt.fulfill(body='', headers=h)
      await rt.fulfill(body=json.dumps(body), headers={**h, "content-type": "application/json"})
    await pg.route('**/*', route)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    url = _paths.file_uri('index.html')
    await pg.goto(url)
    await pg.evaluate("localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('apiKey','k'); localStorage.setItem('autoRefresh','0'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
    await pg.goto(url + '#weapons'); await pg.reload(); await pg.wait_for_selector('#grid .card', timeout=60000); await pg.wait_for_timeout(600)
    await pg.evaluate(SET, {k: [v[3], v[4]] for k, v in ITEMS.items()})
    order = lambda: pg.evaluate(ORDER)
    async def sort(v):
      # set by hand, so the old page (no such option) fails the order checks instead of hanging
      await pg.evaluate("v => { const s = document.getElementById('sort'); s.value = v; s.dispatchEvent(new Event('change')); }", v)
      return await order()

    # ---- the letters are the ones on the cards ----
    shown = await pg.evaluate(SHOWN)
    letter = lambda s: '–' if s is None else 'S' if s >= 88 else 'A' if s >= 75 else 'B' if s >= 60 else 'C' if s >= 45 else 'D' if s >= 30 else 'F'
    check(len(shown) == len(ITEMS), 'every copy has a card (%d)' % len(shown))
    for k, v in ITEMS.items():
      s = shown.get(k, {})
      check(s.get('aegis') == v[2], '%s %s shows Aegis tier %s' % (v[1], k, v[2] or 'none'))
      if k not in (BOW, EXO): check((s['pve'], s['pvp']) == (letter(v[3]), letter(v[4])), '%s %s shows PvE %s, PvP %s' % (v[1], k, s['pve'], s['pvp']))
      else: check(s['pve'] in ('', '–') and s['pvp'] in ('', '–'), '%s shows no grade' % v[1])

    # ---- the orders ----
    WANT = {
      'grade-aegis':     [ZEN, FEL, FEL2, REC, DEV, DAWN, EXO, BOW],
      'grade-aegis-rev': [DAWN, DEV, REC, FEL, FEL2, ZEN, EXO, BOW],
      'grade-pve':       [ZEN, DEV, FEL, FEL2, DAWN, REC, EXO, BOW],
      'grade-pve-rev':   [REC, DAWN, DEV, FEL, FEL2, ZEN, EXO, BOW],
      'grade-pvp':       [DEV, FEL, FEL2, ZEN, DAWN, EXO, REC, BOW],
      'grade-pvp-rev':   [DAWN, ZEN, FEL, FEL2, DEV, EXO, REC, BOW],
    }
    n0 = len(asked); keys0 = await pg.evaluate("Object.keys(localStorage).sort().join()")
    for v, want in WANT.items():
      got = await sort(v); check(got == want, '%s: %s' % (v, ' / '.join('%s %s' % (ITEMS[k][1], shown[k][v.split('-')[1]] or 'none') for k in got)))
    check([await pg.evaluate("v => [...document.querySelectorAll('#sort optgroup option')].some(o => o.value === v)", v) for v in WANT] == [True] * 6, 'all six are in the Sort menu, in one group')

    # ---- same order in Detailed, Compact and Grid ----
    for lay in ('compact', 'grid', 'detailed'):
      await pg.click('[data-invview="%s"]' % lay); got = await sort('grade-pve')
      ys = await pg.evaluate("() => [...document.querySelectorAll('#grid .card')].map(c => { const r = c.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.left)]; })")
      check(got == WANT['grade-pve'] and ys == sorted(ys), 'same order on screen in the %s layout' % lay)
    await pg.click('[data-invview="detailed"]')

    # ---- search, filters and only duplicates stay active ----
    await sort('grade-pve'); await pg.fill('#filterText', 'felwinter'); await pg.wait_for_timeout(150)
    check(await order() == [FEL, FEL2], 'search and grade sort together')
    await pg.fill('#filterText', ''); await pg.check('#onlyDupes'); await pg.wait_for_timeout(100)
    check(await sort('grade-pvp-rev') == [FEL, FEL2], 'only duplicates and grade sort together'); await pg.uncheck('#onlyDupes')
    await pg.evaluate("document.querySelector('#wfBar details').open = true"); await pg.click('#wfBar [data-wf="lock:unlocked"]'); await pg.wait_for_timeout(150)
    check(await sort('grade-aegis') == [k for k in WANT['grade-aegis'] if k != FEL], 'the Unlocked filter and grade sort together')
    await pg.click('#wfBar [data-wfclear]'); await pg.wait_for_timeout(150)

    # ---- the letter decides, not the score or verdict; a copy without a chip uses its bar ----
    await pg.evaluate("() => { const it = state.items.find(i => i.name === 'Amber Exotic'); it.split = { pve: [99, 0, 0, 0, 1], pvp: [90, 0, 0, 0, 0] }; render(); }")
    got = await sort('grade-pve'); s = (await pg.evaluate(SHOWN))[EXO]
    check(s['pve'] == 'F' and got == [ZEN, DEV, FEL, FEL2, DAWN, EXO, REC, BOW], 'a copy whose card has only bars sorts by the letter on its bar (trash list F)')

    # ---- the older sorts and an unknown value ----
    check((await sort('name'))[:2] == [EXO, DEV], 'sort by name still works')
    check((await sort('pvp'))[0] == DEV and (await sort('pve'))[0] == ZEN, 'best for PvE and best for PvP still work')
    d = await sort('verdict'); check(await sort('nonsense') == d and len(d) == 8, 'an unknown value sorts by verdict')
    await pg.wait_for_timeout(300)
    new = [u for u in asked[n0:] if not u.endswith('.png')]
    check(not new, 'sorting sent no request %s' % new[:3])
    keys1 = await pg.evaluate("Object.keys(localStorage).sort().join()")
    # invView: the layout buttons above; opsTelemetry: the scan's own request counts, saved a moment later
    fresh = set(keys1.split(',')) - set(keys0.split(','))
    check(fresh <= {'invView', 'opsTelemetry'}, 'no new storage key %s' % sorted(fresh))

    # ---- the menu on a desktop and on a phone ----
    for w, h in ((1440, 900), (390, 844)):
      await pg.set_viewport_size({'width': w, 'height': h}); await sort('grade-pve'); await pg.wait_for_timeout(300)
      check(await pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), 'no page side scroll at %d px' % w)
      fit = await pg.evaluate("""() => { const s = document.getElementById('sort'), cs = getComputedStyle(s), c = document.createElement('canvas').getContext('2d'); c.font = cs.font;
        const room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); return [...s.querySelectorAll('optgroup option')].map(o => [o.textContent, Math.round(c.measureText(o.textContent).width), Math.round(room)]).filter(x => x[1] > x[2]); }""")
      check(not fit, 'the chosen grade sort is readable in the closed menu at %d px %s' % (w, fit))
      await pg.locator('#sort').scroll_into_view_if_needed(); await pg.wait_for_timeout(150); await pg.screenshot(path=_paths.out('grade_sort_%d.png' % w))
    await b.close()
  print('errors', errs)
asyncio.run(main())
