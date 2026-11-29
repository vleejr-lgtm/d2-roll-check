# Operations (PR 4): node suite (tests/ops_tests.js), then the page: the Operations dashboard in Settings, Administration
# (hidden for players, real status file shape, maintenance queue with the Claude Code prompt), the browser telemetry in
# core.js (throttled answers, endpoint classes, no ids or tokens stored) and the perk change monitoring in perkpanel.js
# (Yeartide Apex watch KI-03A-1: a recheck after a throttled change, card redrawn when Bungie shows something else).
import json, asyncio, subprocess, os
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []
r = subprocess.run(['node', os.path.join(HERE, 'ops_tests.js')], capture_output=True, text=True)
print(r.stdout[-1800:])
if r.returncode: errs.append('ops_tests.js failed: ' + (r.stderr[-800:] or r.stdout[-600:]))

NOW = '2026-11-29T18:41:00.000Z'
STATUS = {"schema": 1, "ops": "1.0.0", "at": NOW, "mode": "health", "overall": "maintenance", "label": "Maintenance required",
  "versions": {"app": "abcd1234", "main": "abcd1234", "engine": "2.0.0", "mechanics": "mech-2026.11.1", "rules": "rules-2026.11.1", "manifest": "245114.26.10.13.2000-1-bnet.66137", "data": "20261129-0148-31ac7b"},
  "sync": {"lastSuccess": "2026-11-29T15:39:34Z", "schedule": "17 */6 * * *"}, "next": {"sync": "2026-11-30T00:17:00.000Z"},
  "components": [
    {"id": "bungie-api", "name": "Bungie API", "status": "operational", "label": "Operational", "origin": "external", "summary": "Answered in 312 ms", "checkedAt": NOW},
    {"id": "actions-sync", "name": "Sync schedule (GitHub Actions)", "status": "degraded", "label": "Degraded", "origin": "internal", "summary": "Sync missed its schedule: last success 10 h ago", "checkedAt": NOW},
    {"id": "dataset", "name": "Weapon and perk dataset", "status": "maintenance", "label": "Maintenance required", "origin": "internal", "summary": "The latest snapshot does not match its checksum", "checkedAt": "2026-11-29T03:53:00Z"}],
  "incidents": [{"id": "actions-sync", "component": "Sync schedule (GitHub Actions)", "status": "degraded", "label": "Degraded", "severity": "warning", "origin": "internal", "summary": "Sync missed its schedule", "cause": "GitHub delays scheduled runs", "certain": False, "action": "None", "firstSeen": "2026-11-29T12:41:00Z", "lastSeen": NOW, "count": 2, "issue": 0},
                {"id": "dataset", "component": "Weapon and perk dataset", "status": "maintenance", "label": "Maintenance required", "severity": "error", "origin": "internal", "summary": "checksum", "cause": "Interrupted write", "certain": False, "action": "Roll back", "firstSeen": "2026-11-29T03:53:00Z", "lastSeen": NOW, "count": 3, "issue": 12}],
  "resolved": [{"id": "site", "component": "Website (GitHub Pages)", "summary": "did not load", "firstSeen": "2026-11-28T00:41:00Z", "resolvedAt": "2026-11-28T06:41:00Z"}],
  "maintenance": [{"id": "dataset", "problem": "The latest snapshot does not match its checksum", "affected": "Weapon and perk dataset", "severity": "error", "detected": "2026-11-29T03:53:00Z", "recovery": 0, "issue": 12, "action": "Roll back: run Roll intelligence sync with rollback set", "report": "## Weapon and perk dataset: Maintenance required", "prompt": "Investigate and fix a D2 Roll Check operations incident. PROMPT-MARKER"}],
  "recovery": [{"at": NOW, "kind": "dispatch-sync", "what": "Started a catch-up Roll intelligence sync run", "ok": True}],
  "changes": {"supported": [{"what": "New weapon: A"}], "validation": [], "review": [{"what": "Perk text changed: Explosive Payload"}]},
  "regression": {"suites": {"engine": True, "intel": True}}, "actions": {"sync": {"state": "active", "last": [{"event": "schedule", "status": "completed", "conclusion": "success", "created": "2026-11-29T15:39:15Z"}]}, "pages": []},
  "notifications": {"recent": [{"at": NOW, "id": "actions-sync", "kind": "new"}]}}
SECRET_ID = '4611686018467000000'

async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch(args=['--disable-web-security'])
    ctx = await b.new_context(viewport={'width': 1400, 'height': 1000})
    pg = await ctx.new_page()
    mode = {'throttle': False}
    async def route(rt):
      u = rt.request.url
      if 'raw.githubusercontent.com/vleejr-lgtm/d2-roll-check/ops-data/ops/status.json' in u:
        return await rt.fulfill(body=json.dumps(STATUS), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
      if 'bungie.net/Platform' in u:
        if mode['throttle']:
          return await rt.fulfill(body=json.dumps({"ErrorCode": 36, "ErrorStatus": "ThrottleLimitExceededMomentarily", "Message": "Too many requests", "ThrottleSeconds": 2}), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        return await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {"version": "m-1"}}), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
      if u.startswith('http'): return await rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"})
      return await rt.continue_()
    await pg.route('**/*', route)
    pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
    # players: no dashboard
    await pg.goto('file:///home/claude/godroll-checker/index.html#settings-admin')
    await pg.wait_for_function("typeof renderOpsDash === 'function'", timeout=15000)
    if not await pg.evaluate("document.getElementById('opsBox').classList.contains('hidden')"): errs.append('Operations dashboard visible without developer tools')
    # admin
    await pg.evaluate("localStorage.setItem('adminMode', '1'); localStorage.setItem('apiKey', 'testkey')")
    await pg.reload()
    await pg.wait_for_function("typeof renderOpsDash === 'function'", timeout=15000)
    await pg.evaluate("renderSettings && renderSettings()")
    if await pg.evaluate("document.getElementById('opsBox').classList.contains('hidden')"): errs.append('Operations dashboard hidden in admin mode')
    await pg.click('#opsOpen')
    await pg.wait_for_selector('#opsDash .itiles', timeout=15000)
    t = await pg.inner_text('#opsDash')
    print(t[:1200].replace('\n', ' | '))
    for want in ['Maintenance required', 'abcd1234', '2.0.0', 'mech-2026.11.1', '245114', 'Last good sync', 'Next sync', 'Sync schedule (GitHub Actions)', 'Degraded', 'Maintenance queue',
                 'Weapon and perk dataset', 'Roll back', 'Copy Claude Code prompt', 'Active incidents', 'Probable cause (uncertain)', 'Resolved incidents', 'Website (GitHub Pages)', 'Automated recovery',
                 'catch-up', 'Needs your review', 'Handled automatically', 'GitHub Actions', 'This browser', 'KI-03A-1', 'Regression']:
      if want.lower() not in t.lower(): errs.append('dashboard missing: ' + want)
    if 'issue #12' not in t: errs.append('incident issue link missing')
    copied = await pg.evaluate("""(async () => { let got = ''; window.copyText = async (s) => { got = s; }; document.querySelector('[data-opsprompt]').click(); await new Promise(r => setTimeout(r, 50)); return got; })()""")
    if 'PROMPT-MARKER' not in copied: errs.append('Claude prompt not copied: ' + copied[:80])
    if await pg.query_selector('#opsSend'): errs.append('Send button shown without the worker and a sign-in')
    await pg.screenshot(path='/home/claude/tests/out/ops_dash.png', full_page=True)

    # telemetry: a throttled answer and a normal one, by endpoint class only
    await pg.evaluate("opsClear()")
    mode['throttle'] = True
    e1 = await pg.evaluate("bungie('/Destiny2/3/Profile/" + SECRET_ID + "/?components=100').then(() => 'ok', e => e.message)")
    mode['throttle'] = False
    await pg.evaluate("bungie('/Destiny2/Manifest/').catch(() => {})")
    await pg.evaluate("bungie('/Destiny2/3/Profile/" + SECRET_ID + "/Item/6917529000000000000/?components=300').catch(() => {})")
    await pg.evaluate("opsFlush()")
    raw = await pg.evaluate("localStorage.getItem('opsTelemetry') || ''")
    tel = json.loads(raw)
    day = list(tel['days'].values())[0]
    print('telemetry classes:', {k: (v['n'], v['thr'], v['ts']) for k, v in day.items()}, 'throttles seen:', await pg.evaluate("opsThrottles()"))
    if 'Too many' not in e1: errs.append('throttled answer not raised: ' + e1)
    if day.get('read:profile', {}).get('thr') != 1 or day.get('read:profile', {}).get('ts') != 2: errs.append('throttle not recorded on read:profile')
    if day.get('read:manifest', {}).get('n') != 1 or day.get('read:item', {}).get('n') != 1: errs.append('endpoint classes missing')
    if SECRET_ID in raw or '6917529000000000000' in raw or 'testkey' in raw or 'Bearer' in raw: errs.append('telemetry stored an id or key')
    rep = await pg.evaluate("JSON.stringify(opsReport())")
    if SECRET_ID in rep or '"p95"' not in rep: errs.append('report not sanitized or missing percentiles: ' + rep[:200])

    # perk change monitoring and the recheck after a throttled change (known issue KI-03A-1)
    res = await pg.evaluate("""(async () => {
      const mk = (h) => ({ sockets: [{}, {}, {}, { h }] });
      const run = async (readH, name, throttled) => {
        const host = { item: { id: 'c' + readH + name.length, hash: 3333, name, cur: {}, rp: {} }, defs: {}, columns: [] };
        const rep = { code: 'done', applied: [{ socketIndex: 3, to: { h: 20 }, verified: 'answer' }], failed: [], unverified: [], notTried: [], manual: [], unchanged: [], live: mk(20) };
        const thr0 = opsThrottles(); if (throttled) opsNote('action:InsertSocketPlugFree', 900, 'throttled', 1);
        const c = await PerkPanel.track(host, rep, { thr0, via: 'single', wait: 10, read: async () => mk(readH) });
        return { c, cur: host.item.cur };
      };
      const a = await run(21, 'Yeartide Apex', true);
      const b2 = await run(20, 'Yeartide Apex', true);
      const c = await run(21, 'Other Gun', false);
      opsFlush();
      const P = JSON.parse(localStorage.getItem('opsTelemetry')).perks;
      return { a, b: b2, c, P, consistent: PerkPanel.consistent({ live: mk(20), applied: [{ socketIndex: 3, to: { h: 21 } }] }) };
    })()""")
    print('perk monitoring:', json.dumps({k: res[k] for k in ['a', 'b', 'c']}), {k: res['P'].get(k) for k in ['runs', 'applied', 'throttled', 'confirmed', 'differs']})
    if res['a']['c'] != 'differs' or str(res['a']['cur'].get('3')) != '21': errs.append('recheck after a throttled change did not redraw from Bungie: %s' % res['a'])
    if res['b']['c'] != 'same': errs.append('recheck that agrees not recorded as same')
    if res['c']['c'] != '': errs.append('no throttle: there must be no extra read')
    P = res['P']
    if P.get('runs') != 3 or P.get('differs') != 1 or P.get('confirmed') != 1 or P.get('throttled') != 2: errs.append('perk counts wrong: %s' % {k: P.get(k) for k in ['runs', 'differs', 'confirmed', 'throttled']})
    if not P['recent'] or P['recent'][-1].get('watch') != 'KI-03A-1' or P['recent'][0].get('watch') != '': errs.append('Yeartide Apex watch not tagged')
    if res['consistent']: errs.append('inconsistent report not detected')
    # the dashboard shows this browser's numbers
    await pg.evaluate("renderOpsDash()")
    await pg.wait_for_selector('#opsDash .itab', timeout=10000)
    t2 = await pg.inner_text('#opsDash')
    for want in ['read:profile', 'Rechecked, differs', 'rate limited', 'Yeartide Apex']:
      if want not in t2: errs.append('browser section missing: ' + want)
    # mobile: no sideways scroll
    await pg.set_viewport_size({'width': 390, 'height': 844})
    await pg.wait_for_timeout(300)
    ov = await pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    if ov > 2: errs.append('dashboard overflows on mobile by %d px' % ov)
    await pg.screenshot(path='/home/claude/tests/out/ops_dash_mobile.png', full_page=False)
    await b.close()

asyncio.run(main())
print('errors', errs)
