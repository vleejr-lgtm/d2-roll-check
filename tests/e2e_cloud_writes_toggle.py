# 05M Phase 1 follow-up (owner approval, Dec 21 2026): the "Allow In-Game Changes" toggle this app's Settings,
# Cloud and devices panel draws for itself (cloud/cloudui.js #clGameChanges), once the server confirms
# WRITES_ENABLED is on for this deployment. The native box (#gameChangesOn) sits inside index.html's #setHooks,
# hidden on every build since 05J -- a class-based check of it would pass even while it sat invisible, so this
# test asserts real visibility (Playwright is_visible()) of the panel's own control instead.
#
# Covers, against the real worker + local D1 + a fake Bungie (tests/cloud/server.mjs --site --writes-enabled):
#  - writesEnabled=false: no #clGameChanges, the native box stays hidden, the old message is shown (negative
#    control -- this is tests/e2e_cloud_app.py's own, already-passing server configuration).
#  - writesEnabled=true, consent off: #clGameChanges is visible and unchecked; the native box stays hidden.
#  - turning it on: a real POST to /api/settings/game-changes with {owner, on: true}, the box ends up checked,
#    and window.gameChangesOn(owner) reads true afterwards.
#  - a refused POST: the box reverts to unchecked and a status message is shown.
import json, asyncio, subprocess, os, shutil, tempfile
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:500]))
    if not c: errs.append(m + ('' if x is None else ' ' + str(x)[:300]))
PROFILE = {"characters": {"data": {"100501": {"characterId": "100501", "classType": 1, "light": 2000, "dateLastPlayed": "2026-11-30T00:00:00Z", "raceHash": 1, "emblemPath": "/e.png"}}},
  "profileInventory": {"data": {"items": []}}, "characterInventories": {"data": {"100501": {"items": []}}}, "characterEquipment": {"data": {"100501": {"items": []}}}}

async def until(pg, expr, timeout=20):
    for _ in range(int(timeout * 10)):
        try:
            if await pg.evaluate(expr): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    raise AssertionError('timed out waiting for ' + expr)

async def run_server(extra_args, work):
    srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site'] + extra_args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
    def ask(cmd):
        srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
    tmp = tempfile.mkdtemp(prefix='d2rc-writes-toggle-')
    try:
        line = srv.stdout.readline()
        if not line.startswith('{'):
            check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
        info = json.loads(line); app = info['origin']
        ask('profile ' + json.dumps(PROFILE))
        ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json", "DestinyEquipableItemSetDefinition": "/common/sets.json"}}}))
        args = ['--host-resolver-rules=MAP www.bungie.net 127.0.0.1:%d, MAP * ~NOTFOUND, EXCLUDE localhost' % info['bungiePort']]
        async with async_playwright() as p:
            b = await p.chromium.launch(args=args)
            try:
                ctx = await b.new_context(ignore_https_errors=True, viewport={'width': 1280, 'height': 900})
                async def bungie(rt):
                    hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
                    u = rt.request.url
                    if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps({"1": {"displayProperties": {"name": "Fixture item"}, "itemType": 3}}), headers=hdr)
                    if '/common/' in u: return await rt.fulfill(body='{}', headers=hdr)
                    return await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {}}), headers=hdr)
                await ctx.route('https://www.bungie.net/Platform/**', bungie)
                await ctx.route('https://www.bungie.net/common/**', bungie)
                async def raw_github(rt):
                    await rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"})
                await ctx.route('https://raw.githubusercontent.com/**', raw_github)
                pg = await ctx.new_page()
                pageerrors = []
                pg.on('pageerror', lambda e: pageerrors.append(str(e)))
                await work(pg, app, ask)
                check(not pageerrors, 'no page errors', pageerrors[:5])
            finally:
                await b.close()
    finally:
        try: srv.stdin.close(); srv.wait(timeout=20)
        except Exception: srv.kill()
        shutil.rmtree(tmp, ignore_errors=True)

async def sign_in(pg, app):
    await pg.goto(app + '/index.html')
    await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session')
    await pg.evaluate("document.getElementById('btnAuth').click()")
    await pg.wait_for_selector('#clTrusted')
    async with pg.expect_navigation(url=lambda u: u.startswith(app + '/index.html'), timeout=20000):
        await pg.click('[data-cldlg="go"]')
    await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn')
    await until(pg, "localStorage.getItem('acctOwner') === '100:100001'")

async def goto_settings(pg, app):
    await pg.goto(app + '/index.html#settings-general')
    await until(pg, 'window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && D2RC_CLOUD.engine')
    await pg.wait_for_selector('#cloudPanel')
    # the server-confirmed writesEnabled/consentOn read is async (refreshChangesOn); give it a moment to settle
    await until(pg, "D2RC_CLOUD.session.writesEnabled !== undefined")

async def native_box_state(pg):
    return await pg.evaluate("({ hidden: !document.getElementById('gameChangesOn').offsetParent && !document.getElementById('gameChangesHelp').offsetParent })")

async def writes_off_case(pg, app, ask):
    await sign_in(pg, app)
    await goto_settings(pg, app)
    check((await pg.evaluate("D2RC_CLOUD.session.writesEnabled")) is False, 'negative control: this server has WRITES_ENABLED=false')
    present = await pg.evaluate("!!document.getElementById('clGameChanges')")
    check(not present, 'writesEnabled=false: the panel draws no toggle at all')
    msg = await pg.inner_text('#clWrites')
    check('Not available on this version of the app' in msg, 'writesEnabled=false: the original message is shown', msg)
    native = await native_box_state(pg)
    check(native['hidden'], 'the native box stays hidden regardless (it sits in #setHooks, 05J)')

async def writes_on_case(pg, app, ask):
    await sign_in(pg, app)
    await goto_settings(pg, app)
    check((await pg.evaluate("D2RC_CLOUD.session.writesEnabled")) is True, 'this server was started with --writes-enabled')
    native = await native_box_state(pg)
    check(native['hidden'], 'the native box stays hidden even while writes are on -- this panel owns its own control')
    # the panel draws itself again a moment after the answer goto_settings() waits for (cloudui.js, 60 ms)
    await until(pg, "!!document.getElementById('clGameChanges')")
    vis = await pg.is_visible('#clGameChanges')
    checked = await pg.is_checked('#clGameChanges') if vis else None
    check(vis and checked is False, 'the panel\'s own toggle is really visible (not just present in the DOM) and starts unchecked (no consent yet)', (vis, checked))
    await pg.screenshot(path=os.path.join(HERE, 'out', 'cloud_writes_toggle_desktop.png'), full_page=False)
    await pg.set_viewport_size({'width': 390, 'height': 844})
    await pg.screenshot(path=os.path.join(HERE, 'out', 'cloud_writes_toggle_phone.png'), full_page=False)
    await pg.set_viewport_size({'width': 1280, 'height': 900})

    posts = []
    async def record(rt):
        try: posts.append(json.loads(rt.request.post_data or '{}'))
        except Exception: posts.append({'_raw': rt.request.post_data})
        await rt.continue_()
    await pg.route(app + '/api/settings/game-changes', record)

    await pg.click('#clGameChanges'); await pg.click('#uicOk')   # it asks first
    await until(pg, "document.getElementById('clGameChanges') && !document.getElementById('clGameChanges').disabled")
    check(await pg.is_checked('#clGameChanges'), 'after turning it on, the box reads checked')
    check(len(posts) == 1 and posts[-1] == {'owner': '100:100001', 'on': True}, 'exactly one POST was sent, with the signed-in owner and on: true', posts)
    on_now = await pg.evaluate("window.gameChangesOn('100:100001')")
    check(on_now is True, 'gameChangesOn() reads true for this owner once the server confirmed it', on_now)
    row = ask("sql SELECT allow FROM game_changes WHERE owner = '100:100001'")
    check(row and row[0]['allow'] == 1, 'the server actually persisted consent on', row)

    await pg.uncheck('#clGameChanges')
    await until(pg, "document.getElementById('clGameChanges') && !document.getElementById('clGameChanges').disabled")
    check(not await pg.is_checked('#clGameChanges'), 'turning it back off leaves the box unchecked')
    check(len(posts) == 2 and posts[-1] == {'owner': '100:100001', 'on': False}, 'the second POST carries on: false', posts)
    check((await pg.evaluate("window.gameChangesOn('100:100001')")) is False, 'gameChangesOn() reads false again')

    # a refused write (not a read -- reads of this same path stay healthy, as in a real transient failure)
    # must not leave the box reading as if it worked, and must not make the toggle disappear either: that
    # would mean a single failed write wrongly erased the separate, already-known fact that writes are on.
    async def refuse_write(rt):
        if rt.request.method == 'POST': await rt.fulfill(status=500, body='{"error":"boom"}', headers={"content-type": "application/json"})
        else: await rt.continue_()
    await pg.unroute(app + '/api/settings/game-changes', record)
    await pg.route(app + '/api/settings/game-changes', refuse_write)
    await pg.click('#clGameChanges'); await pg.click('#uicOk')   # it asks first
    await until(pg, "document.getElementById('clGameChanges') && !document.getElementById('clGameChanges').disabled")
    check(await pg.is_visible('#clGameChanges'), 'the toggle is still visible: a failed write did not erase writesEnabled')
    check(not await pg.is_checked('#clGameChanges'), 'a refused POST reverts the box to unchecked, not left reading as on')
    status = (await pg.evaluate("document.getElementById('status').textContent")) or ''
    check('try again' in status.lower() or 'could not' in status.lower(), 'a status message explains the refusal', status)
    check((await pg.evaluate("window.gameChangesOn('100:100001')")) is False, 'and gameChangesOn() still reads false')

async def main():
    await run_server([], writes_off_case)
    await run_server(['--writes-enabled'], writes_on_case)

asyncio.run(main())
print('errors', errs)
