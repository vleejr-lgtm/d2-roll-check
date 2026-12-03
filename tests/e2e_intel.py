# Roll intelligence: pipeline tests (node), worker tests (node), the Settings source health panel + Why panel estimate
# (page), and the owner dashboard's lists, review queue and sync history, which are not shown in Settings.
import datetime, json, asyncio, subprocess, os
from playwright.async_api import async_playwright
from admin_view import open_admin, all_text
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []
for f in ['intel_tests.js', 'worker_tests.mjs']:
  r = subprocess.run(['node', os.path.join(HERE, f)], capture_output=True, text=True)
  print(r.stdout[-2500:])
  if r.returncode: errs.append(f + ' failed: ' + (r.stderr[-800:] or r.stdout[-400:]))

now = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')   # a sync that just happened
VER = '20261128-1817-abc123'
latest = {"schema": 1, "version": VER, "at": now, "file": "v/" + VER + "/intel.json", "sha": "x", "counts": {}}
doc = {"schema": 1, "version": VER, "at": now, "engine": {"v": "2.0.0", "mech": "m", "rules": "r"}, "manifest": "m-1",
  "trust": {"Community": 1}, "counts": {"weapons": 1500, "curated": 1400, "provisional": 2, "none": 98, "recs": 22102, "invalid": 300, "dupes": 120000},
  "w": {"777": {"n": "Brand New Gun", "t": "Scout Rifle", "st": "provisional",
                "prov": {"engine": "2.0.0", "mech": "m", "rules": "r", "p": {"pve": [{"a": "rapidhit", "b": "killclip", "an": "Rapid Hit", "bn": "Kill Clip", "s": 71, "why": [], "unknown": []}]}},
                "ch": [{"at": now, "why": "Perk pool changed in the Bungie manifest", "before": "Outlaw + Rampage (engine estimate)"}]},
        "778": {"n": "Other New", "t": "Pulse Rifle", "st": "provisional", "prov": {"p": {"pvp": [{"an": "Moving Target", "bn": "Headseeker", "s": 60}]}}}}}
state = {"schema": 1, "lastAttempt": now, "lastSuccess": now, "everyHours": 6, "stale": ["gigpvp"], "version": VER,
  "sources": {"voltron": {"name": "DIM Community (voltron)", "type": "dim-wishlist", "status": "unchanged", "validation": "passed", "lastSuccess": now, "lastAttempt": now, "version": "8e6e07343fb5", "lines": 289968, "trust": 1, "activities": ["pve", "pvp"], "enabled": True, "license": {"ok": True, "name": "MIT"}},
              "gigpvp": {"name": "Giggletwig Monument PvP", "type": "dim-wishlist", "status": "rejected", "note": "lines fell from 5 to 1", "validation": "rejected: lines fell", "usingLastGood": True, "lastSuccess": "2026-11-20T00:00:00Z", "lastAttempt": now, "enabled": True, "license": {"ok": True}},
              "clarity": {"name": "Clarity perk research", "type": "clarity", "status": "skipped", "note": "Disabled: Written permission", "enabled": False, "license": {"ok": False, "name": "No license file"}}}}
history = [{"at": now, "ok": True, "published": True, "recs": 22102, "newWeapons": 1, "changed": 3, "note": "Published " + VER}, {"at": "2026-11-28T12:17:00Z", "ok": False, "published": False, "note": "No usable manifest"}]
changes = {"changes": [{"h": "900", "n": "Fatebringer", "at": now, "why": "Picks changed in Aegis", "before": "Outlaw + Kill Clip (2 curators)", "after": "Explosive Payload + Firefly (5 curators)"}], "fresh": [{"h": "777", "n": "Brand New Gun", "t": "Scout Rifle", "at": now, "st": "provisional", "top": "Rapid Hit + Kill Clip (engine estimate)"}]}
review = {"open": [{"h": "1", "n": "Explosive Payload", "kind": "perk", "weapons": 41, "at": now, "why": "Bungie changed this perk's description."}], "notes": [{"title": "Destiny 2 Update 9.7.1", "link": "https://www.bungie.net/7/en/News/Article/x", "status": "to review"}], "done": []}
FILES = {"latest.json": latest, "state.json": state, "history.json": history, "changes.json": changes, "review.json": review, "v/" + VER + "/intel.json": doc}
seen = []

async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch(args=['--disable-web-security']); pg = await b.new_page(viewport={'width': 1400, 'height': 1000})
    async def route(rt):
      u = rt.request.url
      if 'raw.githubusercontent.com/vleejr-lgtm/d2-roll-check/intel-data/intel/' in u:
        name = u.split('/intel-data/intel/')[1].split('?')[0]; seen.append(name)
        if name in FILES: return await rt.fulfill(body=json.dumps(FILES[name]), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        return await rt.fulfill(status=404, body='')
      if u.startswith('http'): return await rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"})
      return await rt.continue_()
    await pg.route('**/*', route)
    pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
    await pg.goto('file:///home/claude/godroll-checker/index.html#settings')
    await pg.wait_for_function("window.RollEngine && RollEngine.intel && RollEngine.intel()", timeout=15000)
    print('intel loaded at start:', await pg.evaluate("RollEngine.intel().version"))
    # 05J: the player's Settings keeps one concise freshness line. Source health, versions, licences, schedules and diagnostics are in Command Operations.
    await pg.wait_for_selector('#recFresh .ist', timeout=15000)
    t = await pg.inner_text('#recFresh')
    print(t.replace(chr(10), ' | '))
    if 'up to date' not in t.lower(): errs.append('freshness line should read Up to date for a sync just now: ' + t)
    whole = await pg.inner_text('#settings')
    for gone in ['Weapons indexed', '22,102', 'Engine estimates', 'Data version', 'Manifest', 'Validated picks', 'Trust', 'Lines', 'last good copy', 'Roll Intelligence', 'Sync status', 'Data sources', 'v2', 'DIM Community (voltron)', 'Gigglet' + 'wig Monument',
                 'Brand New Gun', 'Fatebringer', 'Explosive Payload', 'New weapons', 'Updated god roll picks', 'Needs a human', 'Destiny 2 Update 9.7.1', 'Recent syncs', 'Bungie.net id', 'Updated Aug', ' MB']:
      if gone.lower() in whole.lower(): errs.append('technical or owner content in the player Settings: ' + gone)
    for want in ['Weapon Recommendations', 'Account', 'Cloud Sync', 'Data & Privacy', 'About & Credits']:
      if want.lower() not in whole.lower().replace('&amp;', '&'): errs.append('Settings section missing: ' + want)
    links = await pg.evaluate("[...document.querySelectorAll('#settings a')].map(a => a.getAttribute('href')).filter(h => /github\.com|admin\//i.test(h || '') && !/#settings-admin/.test(h))")
    if links: errs.append('workflow or admin links in Settings: %s' % links)
    if await pg.query_selector('#intelSync'): errs.append('Run sync now shown in Settings')
    if set(seen) & {'history.json', 'review.json'}: errs.append('Settings still reads the owner files: %s' % sorted(set(seen)))
    # a sync 14 hours old against a 6 hour schedule is NOT up to date (same rule as the console and the monitor)
    old = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=14)).strftime('%Y-%m-%dT%H:%M:%SZ')
    FILES['state.json'] = dict(state, lastSuccess=old, lastAttempt=old)
    await pg.evaluate("renderRecFresh(true)"); await pg.wait_for_function("document.querySelector('#recFresh .ist').textContent !== 'Up to date'", timeout=15000)
    t2 = await pg.inner_text('#recFresh')
    if 'behind schedule' not in t2.lower(): errs.append('14 hours old against a 6 hour schedule must read Behind schedule: ' + t2)
    FILES['state.json'] = state
    adm = await open_admin(b, {'intel-data/intel/' + k: v for k, v in FILES.items()}, errs)
    a, _links = await all_text(adm)
    for want in ['DIM Community (voltron)', 'last good copy', 'needs permission', 'Brand New Gun', 'Fatebringer', 'Explosive Payload + Firefly', 'Before: Outlaw + Kill Clip', 'Picks changed in Aegis', 'not community picks',
                 'Destiny 2 Update 9.7.1', 'Bungie changed this perk', 'Recent syncs', 'failed', 'No usable manifest', 'Start a sync on GitHub', 'Stale sources', '22102']:
      if want.lower() not in a.lower(): errs.append('owner dashboard missing: ' + want)
    await adm.screenshot(path='/home/claude/tests/out/intel_admin.png', full_page=True)
    await adm.context.close()
    # Why panel for a weapon nobody rated: the published engine estimate, labelled, and the change note
    why = await pg.evaluate("""RollEngine.whyHtml({hash: 777, name: 'Brand New Gun', type: 'Scout Rifle', tier: 5, have: new Set(['rapidhit','killclip']), sel: null, copies: 1},
      {wl: {good: new Map(), trash: new Map(), notes: [''], sources: []}, nameOf: () => '', typeOf: () => ''})""")
    for want in ['Engine estimate', 'not a community pick', 'Rapid Hit + Kill Clip', 'What changed', 'Perk pool changed']:
      if want not in why: errs.append('why panel missing: ' + want)
    v = await pg.evaluate("RollEngine.rate({hash: 777, name: 'Brand New Gun', type: 'Scout Rifle', tier: 5, have: new Set(), sel: null, copies: 1}, {wl: {good: new Map(), trash: new Map(), notes: ['']}, nameOf: () => '', typeOf: () => ''}).verdict")
    if v != 'review': errs.append('engine estimate changed the verdict: ' + v)
    # estimates from the weapon's real perk pool when the detail view has it
    pv = await pg.evaluate("JSON.stringify(RollEngine.provisional({t1: new Set(['outlaw','rapidhit']), t2: new Set(['killclip','rampage'])}, 'Hand Cannon', ['pve'], 2))")
    print('pool estimate:', pv[:200])
    if 'killclip' not in pv: errs.append('pool estimate missing')
    # source status words (Task 02D)
    for want in ['Healthy', 'Stale', 'Permission required', 'Status']:
      if want not in a: errs.append('owner dashboard status word missing: ' + want)
    # a newer snapshot whose counts fell by half is not used: the last good one stays (client side)
    VER2 = '20261128-2317-def456'
    FILES['latest.json'] = dict(latest, version=VER2, file='v/' + VER2 + '/intel.json')
    FILES['v/' + VER2 + '/intel.json'] = dict(doc, version=VER2, counts=dict(doc['counts'], weapons=300, recs=900))
    r2 = await pg.evaluate("loadIntel(true).then(c => ({ v: RollEngine.intel().version, s: c && c.suspicious || '' }))")
    print('shrunken snapshot:', r2)
    if r2['v'] != VER or 'fell' not in r2['s']: errs.append('shrunken snapshot replaced the last good data: %s' % r2)
    FILES['v/' + VER2 + '/intel.json'] = dict(doc, version=VER2)
    r3 = await pg.evaluate("loadIntel(true).then(c => RollEngine.intel().version)")
    if r3 != VER2: errs.append('a normal newer snapshot was not taken: %s' % r3)
    await pg.screenshot(path='/home/claude/tests/out/intel_dash.png', full_page=True)
    print('fetched:', sorted(set(seen)))
    await b.close()
asyncio.run(main())
print('errors', errs)
