# Operations (PR 4): node suite (tests/ops_tests.js), then the pages: the monitor's status on the owner dashboard (real
# status file shape, maintenance queue with the Claude Code prompt; not in Settings), this browser's diagnostics in
# Settings (hidden for players), the browser telemetry in
# core.js (throttled answers, endpoint classes, no ids or tokens stored) and the perk change monitoring in perkpanel.js
# (Yeartide Apex watch KI-03A-1: a recheck after a throttled change, card redrawn when Bungie shows something else).
import json, asyncio, subprocess, os, re
from playwright.async_api import async_playwright
from admin_view import open_admin, all_text, view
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
  "maintenance": [{"id": "dataset", "problem": "The latest snapshot does not match its checksum", "affected": "Weapon and perk dataset", "severity": "error", "detected": "2026-11-29T03:53:00Z", "recovery": 0, "issue": 12, "action": "Roll back: run Roll intelligence sync with rollback set", "report": "## Weapon and perk dataset: Maintenance required", "prompt": "Investigate and fix a D2 Command Center operations incident. PROMPT-MARKER"}],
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
    mode = {'throttle': False, 'wait': 2, 'retryAfter': '', 'calls': 0}
    async def route(rt):
      u = rt.request.url
      if 'ops-data' in u: mode['ops'] = mode.get('ops', 0) + 1
      if 'bungie.net/Platform' in u:
        mode['calls'] += 1
        if mode['throttle']:
          h = {"access-control-allow-origin": "*", "access-control-expose-headers": "Retry-After", "content-type": "application/json"}
          if mode['retryAfter']: h['retry-after'] = mode['retryAfter']
          return await rt.fulfill(body=json.dumps({"ErrorCode": 36, "ErrorStatus": "ThrottleLimitExceededMomentarily", "Message": "Too many requests", "ThrottleSeconds": mode['wait']}), headers=h)
        return await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {"version": "m-1"}}), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
      if u.startswith('http'): return await rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"})
      return await rt.continue_()
    await pg.route('**/*', route)
    pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
    # players: no diagnostics, no developer switch, no bypass address (05J: the browser's request diagnostics are in the console)
    await pg.goto('file:///home/claude/godroll-checker/index.html#settings-admin')
    await pg.wait_for_function("typeof renderSettings === 'function'", timeout=15000)
    await pg.evaluate("localStorage.setItem('adminMode', '1'); localStorage.setItem('apiKey', 'testkey')")   # a leftover value from an older version
    await pg.reload()
    await pg.wait_for_function("typeof renderSettings === 'function'", timeout=15000)
    await pg.evaluate("renderSettings()")
    gone = await pg.evaluate("['adminMode', 'adminCards', 'opsBox', 'opsDash', 'opsOpen', 'setAdmin', 'setAdminLink'].filter(id => document.getElementById(id))")
    if gone: errs.append('diagnostic elements still on the player Settings page: %s' % gone)
    if await pg.evaluate("localStorage.getItem('adminMode') !== null"): errs.append('the old developer mode value is still stored')
    if await pg.evaluate("typeof renderOpsDash !== 'undefined' || typeof opsLocalHtml !== 'undefined'"): errs.append('browser diagnostics code still on the player page')
    t = await pg.inner_text('#settings')
    if re.search(r'KI-03A-1|Developer diagnostics|Browser Diagnostics|Diagnostics', t): errs.append('diagnostic text visible to players: ' + t[:200])
    whole = await pg.inner_text('#settings')
    for gone in ['Maintenance queue', 'Maintenance required', 'Active incidents', 'Resolved incidents', 'Automated recovery', 'Claude Code prompt', 'GitHub', 'discord']:
      if gone.lower() in whole.lower(): errs.append('owner operations content still in Settings: ' + gone)
    if mode.get('ops'): errs.append('Settings still reads the operations status')
    if await pg.query_selector('#opsSend'): errs.append('Send button shown')
    # the owner dashboard shows the published status
    adm = await open_admin(b, {'ops-data/ops/status.json': STATUS}, errs)
    t, _links = await all_text(adm)
    await view(adm, 'incidents')
    print(t[:1200].replace('\n', ' | '))
    for want in ['Maintenance required', 'abcd1234', '2.0.0', 'mech-2026.11.1', '245114', 'Last good sync', 'Scheduled sync', 'Overdue', 'Sync schedule (GitHub Actions)', 'Degraded', 'Maintenance queue',
                 'Weapon and perk dataset', 'Roll back', 'Copy Claude Code prompt', 'Active incidents', 'Probable cause (uncertain)', 'Resolved incidents', 'Website (GitHub Pages)', 'Automated recovery',
                 'catch-up', 'Needs your review', 'Handled automatically', 'GitHub Actions', 'Regression', 'This app']:
      if want.lower() not in t.lower(): errs.append('dashboard missing: ' + want)
    if 'issue #12' not in t: errs.append('incident issue link missing')
    copied = await adm.evaluate("""(async () => { let got = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async s => { got = s; } } }); document.querySelector('[data-copy="prompt:0"]').click(); await new Promise(r => setTimeout(r, 50)); return got; })()""")
    if 'PROMPT-MARKER' not in copied: errs.append('Claude prompt not copied: ' + copied[:80])
    await adm.screenshot(path='/home/claude/tests/out/ops_dash.png', full_page=True)
    await adm.context.close()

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

    # throttling is respected: a throttled refusal waits at least what Bungie asked for; a long wait is not retried
    # 05H readonly enforcement: every action needs Allow In-Game Changes on for the signed-in account (one fixture owner)
    await pg.evaluate("localStorage.setItem('auth', JSON.stringify({ token: 'tok', exp: Date.now() + 3600e3, bnetId: 'OPS' })); localStorage.setItem('acctOwner', 'OPS:1'); setGameChanges('OPS:1', true, 'user')")
    mode.update(calls=0)
    gate = await pg.evaluate("(async () => { setGameChanges('OPS:1', false, 'user'); const m = await bungieAction('/Destiny2/Actions/Items/SetLockState/', { state: true }).then(() => 'sent', e => e.readonly ? 'readonly' : e.message); setGameChanges('OPS:1', true, 'user'); return m; })()")
    if gate != 'readonly' or mode['calls'] != 0: errs.append('an action was not refused while in-game changes are off: %s, %d calls' % (gate, mode['calls']))
    mode.update(throttle=True, wait=30, retryAfter='', calls=0)
    msg = await pg.evaluate("bungieAction('/Destiny2/Actions/Items/SetLockState/', { state: true }).then(() => 'ok', e => e.message)")
    if mode['calls'] != 1 or 'Too many' not in msg: errs.append('a 30 s throttle was retried or swallowed: %d calls, %s' % (mode['calls'], msg))
    mode.update(wait=0, retryAfter='2', calls=0)
    t = await pg.evaluate("(async () => { const t0 = Date.now(); await bungieAction('/Destiny2/Actions/Items/SetLockState/', {}).catch(() => {}); return Date.now() - t0; })()")
    print('throttled action with Retry-After 2: %d calls in %d ms' % (mode['calls'], t))
    if mode['calls'] != 4 or t < 6000: errs.append('Retry-After not respected: %d calls in %d ms' % (mode['calls'], t))
    w = await pg.evaluate("opsThrottleWait()")
    if w != 2: errs.append('last requested wait not recorded: %s' % w)
    mode.update(throttle=False, wait=2, retryAfter='')

    # perk change monitoring and the recheck after a throttled change (known issue KI-03A-1)
    res = await pg.evaluate("""(async () => {
      const mk = (h) => ({ sockets: [{}, {}, {}, { h }] });
      const run = async (readH, name, throttled) => {
        const host = { item: { id: 'c' + readH + name.length, hash: 3333, name, cur: {}, rp: {} }, defs: {}, columns: [] };
        const rep = { code: 'done', applied: [{ socketIndex: 3, to: { h: 20 }, verified: 'answer' }], failed: [], unverified: [], notTried: [], manual: [], unchanged: [], live: mk(20), t: { bungie: 700, app: 40, total: 740 } };
        const thr0 = opsThrottles(); if (throttled) opsNote('action:InsertSocketPlugFree', 900, 'throttled', 1);
        const c = await PerkPanel.track(host, rep, { thr0, via: 'single', wait: 10, read: async () => mk(readH) });
        return { c, cur: host.item.cur };
      };
      const a = await run(21, 'Yeartide Apex', true);
      const b2 = await run(20, 'Yeartide Apex', true);
      const c = await run(21, 'Other Gun', false);
      // the recheck is one read: count reads
      let reads = 0; const host = { item: { id: 'cnt', hash: 1, name: 'Yeartide Apex', cur: {}, rp: {} }, defs: {}, columns: [] };
      const rp = { code: 'done', applied: [{ socketIndex: 3, to: { h: 20 } }], failed: [], unverified: [], notTried: [], manual: [], unchanged: [], live: mk(20) };
      const t0 = opsThrottles(); opsNote('action:InsertSocketPlugFree', 900, 'throttled', 1);
      await PerkPanel.track(host, rp, { thr0: t0, via: 'single', wait: 10, read: async () => { reads++; throw new Error('Too many requests'); } });
      window.__reads = reads;
      opsFlush();
      const P = JSON.parse(localStorage.getItem('opsTelemetry')).perks;
      return { a, b: b2, c, P, consistent: PerkPanel.consistent({ live: mk(20), applied: [{ socketIndex: 3, to: { h: 21 } }] }) };
    })()""")
    print('perk monitoring:', json.dumps({k: res[k] for k in ['a', 'b', 'c']}), {k: res['P'].get(k) for k in ['runs', 'applied', 'throttled', 'confirmed', 'differs']})
    if res['a']['c'] != 'differs' or str(res['a']['cur'].get('3')) != '21': errs.append('recheck after a throttled change did not redraw from Bungie: %s' % res['a'])
    if res['b']['c'] != 'same': errs.append('recheck that agrees not recorded as same')
    if res['c']['c'] != '': errs.append('no throttle: there must be no extra read')
    P = res['P']
    if P.get('runs') != 4 or P.get('differs') != 1 or P.get('confirmed') != 1 or P.get('throttled') != 3: errs.append('perk counts wrong: %s' % {k: P.get(k) for k in ['runs', 'differs', 'confirmed', 'throttled']})
    other = [r for r in P['recent'] if r.get('n') == 'Other Gun']
    if not P['recent'] or P['recent'][-1].get('watch') != 'KI-03A-1' or not other or other[0].get('watch') != '': errs.append('Yeartide Apex watch not tagged')
    if P['recent'][0].get('confirm') != 'failed': errs.append('a recheck that Bungie refused must be recorded as failed, not retried')
    if res['consistent']: errs.append('inconsistent report not detected')
    if await pg.evaluate("window.__reads") != 1: errs.append('the recheck read more than once')
    rec = res['P']['recent'][-1]
    if rec.get('bms') != 700 or rec.get('ams') != 40: errs.append('Bungie vs app time not recorded: %s' % rec)
    # the console's Browser Diagnostics view shows this browser's numbers (same origin in production: it reads the same storage)
    tel = await pg.evaluate("(opsData('built', { ms: 41, count: 7 }), opsData('failed', { stage: 'Local plug data could not be built' }), opsFlush(), localStorage.getItem('opsTelemetry'))")
    adm2 = await open_admin(b, {}, errs, init_script="localStorage.setItem('opsTelemetry', %s)" % json.dumps(tel))
    await view(adm2, 'browser')
    t2 = await adm2.inner_text('main')
    for want in ['read:profile', 'Rechecked, differs', 'rate limited', 'Yeartide Apex', 'Game data (this browser)', '7 plugs in 41 ms', 'Local plug data could not be built']:
      if want not in t2: errs.append('console Browser Diagnostics missing: ' + want)
    await adm2.context.close()
    # account isolation: the perk history is put away with the account on sign out
    iso = await pg.evaluate("ACCOUNT_KEYS.includes('opsTelemetry') && (clearAccountData(), localStorage.getItem('opsTelemetry') === null)")
    if not iso: errs.append('opsTelemetry not cleared with the account data')
    # mobile: no sideways scroll
    await pg.set_viewport_size({'width': 390, 'height': 844})
    await pg.wait_for_timeout(300)
    ov = await pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    if ov > 2: errs.append('diagnostics overflow on mobile by %d px' % ov)
    await pg.screenshot(path='/home/claude/tests/out/ops_dash_mobile.png', full_page=False)
    await b.close()

asyncio.run(main())
print('errors', errs)
