"""The global write switch and an interrupted change, as a player's page meets them (worker/app/src/writemode.js,
cloud/cloudmode.js): the switch turned off while a page is open; an account paused after a change the server never finished;
and a Cloudflare error page in place of the answer, before and after Bungie got the change (what a CPU limit stop looks like
from the browser). On the built cloud site with the real worker, a local D1 and a fake Bungie. Chromium and WebKit.
Needs: npm ci in worker/app. No stop is provoked on any real server."""
import asyncio, json, os, re, subprocess, time
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:600]), flush=True)
    if not c: errs.append(m)
C1, C2, KIN, VAULT, ME = '100501', '100502', 1498876634, 138197802, '100:100001'
ID = {str(1009010 + n): 700 + n for n in range(10)}
LITE = {str(h): {"displayProperties": {"name": 'Weapon %d' % h, "icon": "/i.png"}, "itemType": 3, "itemTypeDisplayName": "Pulse Rifle", "inventory": {"tierType": 5, "bucketTypeHash": KIN}, "classType": 3} for h in ID.values()}
DEFS = {'/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/%s/' % h: dict(d, hash=int(h)) for h, d in LITE.items()}
OTHER = ('1009050', 750)   # carried by the second character: what Make room would move aside
LITE['750'] = dict(LITE['700'], displayProperties={"name": 'Carried', "icon": "/i.png"}); DEFS['/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/750/'] = dict(LITE['750'], hash=750)
LOST = ('1009051', 751)   # in the second character's Postmaster
LITE['751'] = dict(LITE['700'], displayProperties={"name": 'Lost', "icon": "/i.png"}); DEFS['/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/751/'] = dict(LITE['751'], hash=751)
DEFS['/Platform/Destiny2/Manifest/DestinyInventoryBucketDefinition/%d/' % KIN] = {"hash": KIN, "itemCount": 30, "category": 3}
def profile():   # it never catches up: every copy is in the Vault, whatever was moved
    ch = {"classType": 1, "light": 2000, "raceHash": 1, "emblemPath": "/e.png"}
    return {"responseMintedTimestamp": "2026-12-28T10:00:00Z", "characters": {"data": {C1: dict(ch, characterId=C1, dateLastPlayed="2026-12-28T00:00:00Z"), C2: dict(ch, characterId=C2, dateLastPlayed="2026-12-01T00:00:00Z")}},
            "profileInventory": {"data": {"items": [{"itemHash": h, "itemInstanceId": i, "bucketHash": VAULT, "state": 0, "lockable": True} for i, h in ID.items()]}},
            "characterInventories": {"data": {C1: {"items": []}, C2: {"items": [{"itemHash": OTHER[1], "itemInstanceId": OTHER[0], "bucketHash": KIN, "state": 0, "lockable": True}, {"itemHash": LOST[1], "itemInstanceId": LOST[0], "bucketHash": 215593132, "state": 0, "lockable": True}]}}}, "characterEquipment": {"data": {C1: {"items": []}, C2: {"items": []}}}, "itemComponents": {"instances": {"data": {}}}}
CARDS = "JSON.parse(localStorage.getItem('stream') || '[]').filter(e => e.kind === 'txn')"
HOLDS = "Object.keys(localStorage).filter(k => k.startsWith('writeHold:')).length"
async def until(p, expr, timeout=30):   # the site's policy stops wait_for_function
    end = time.time() + timeout
    while time.time() < end:
        try:
            if await p.evaluate('!!(' + expr + ')'): return True
        except Exception: pass
        await asyncio.sleep(0.02)
    raise Exception("timed out waiting for " + expr)

CF_1102 = '<!DOCTYPE html><title>Worker exceeded resource limits</title><h1>Error 1102</h1>'
async def work(pw, engine, app, ask):
    E = engine + ': '
    br = await getattr(pw, engine).launch(**({'args': ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']} if engine == 'chromium' else {}))
    ctx = await br.new_context(ignore_https_errors=True, service_workers='block', viewport={'width': 1280, 'height': 900})
    hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
    async def outside(rt):
        u = rt.request.url
        if u.startswith(app): return await rt.continue_()
        if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps(LITE), headers=hdr)
        if u.startswith('https://www.bungie.net/'): return await rt.fulfill(body='{}' if '/common/' in u else json.dumps({"ErrorCode": 1, "Response": {}}), headers=hdr)
        await rt.fulfill(status=404, body='', headers=hdr)
    await ctx.route('**/*', outside)
    # the answer to a change: as it is, or a Cloudflare error page instead of it, with or without the server getting it
    A = {'how': 'ok', 'asked': 0}
    async def action(rt):
        A['asked'] += 1
        if A['how'] == 'ok': return await rt.continue_()
        if A['how'] == 'after': await rt.fetch()
        await rt.fulfill(status=503, body=CF_1102, headers={'content-type': 'text/html'})
    await ctx.route('**/api/actions/*', action)
    r = await ctx.request.post(app + '/auth/login', headers={'Origin': app}, form={'trusted': '1'}, max_redirects=0)
    await ctx.request.get(app + '/auth/callback?code=web-100-%d&state=%s' % (time.time_ns(), re.search(r'[?&]state=([^&]+)', r.headers['location']).group(1)), max_redirects=0)
    ask("sql DELETE FROM action_ops"); ask("sql INSERT OR REPLACE INTO game_changes (owner, bnet_id, allow, updated_at) VALUES ('*', '*', 3, 0)")
    ask("sql INSERT OR REPLACE INTO game_changes (owner, bnet_id, allow, updated_at) VALUES ('100:100001', '100', 1, 1)")
    p = await ctx.new_page(); perr = []; p.on('pageerror', lambda e: perr.append(str(e)))
    async def load():
        await p.goto(app + '/vault.html')
        await until(p, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && state.acct && !state.scanning && document.querySelector('.vit') && !['', 'checking'].includes(changesState())")
    await load(); await p.evaluate("setGameChanges('%s', true, 'user').then(() => 0)" % ME); await until(p, "gameChangesOn('%s') === true" % ME)
    ids = iter(ID)
    out = lambda i: p.evaluate("transfer({ id: '%s', hash: %d, name: 'W', charId: null, loc: 'Vault' }, false, '%s').then(() => 'sent', e => e.message)" % (i, ID[i], C1))
    n = lambda: len(ask('writes'))
    held = lambda i: p.evaluate("Object.keys(localStorage).filter(k => k.startsWith('writeHold:') && k.includes('%s')).length" % i)
    card = lambda i: p.evaluate("(JSON.parse(localStorage.getItem('stream') || '[]').find(e => e.kind === 'txn' && e.itemId === '%s') || {}).status || ''" % i)

    b = await out(next(ids)); check(b == 'sent' and n() == 1, E + 'the switch open: a move is sent', b)
    # turned off while the page is open and shows On
    ask("sql UPDATE game_changes SET allow = 0 WHERE owner = '*'"); w = n(); i = next(ids); b = await out(i)
    check('turned off for this deployment' in b and n() == w and await held(i) == 0, E + 'turned off meanwhile: refused, nothing sent, nothing held', b)
    await until(p, "changesState() === 'unavailable'"); check(True, E + 'and the page says changes are not available, without a reload')
    w = n(); b = await out(next(ids)); check(n() == w and A['asked'] == 2 and 'sent' != b, E + 'it does not even ask again', (b, A['asked']))
    ask("sql UPDATE game_changes SET allow = 3 WHERE owner = '*'"); await load()
    # a change the server never finished: the account is paused
    ask("sql INSERT INTO action_ops (owner, op_id, op, outcome, at) VALUES ('100:100001', 'stopped-change-000001', 'transferItem', 'pending', %d)" % (int(time.time() * 1000) - 600000))
    w = n(); i = next(ids); b = await out(i)
    check('never finished by the app server' in b and 'Nothing was sent' in b and n() == w and await held(i) == 0, E + 'an unfinished change: the account takes no new one, and it says why', b)
    ask("sql INSERT OR REPLACE INTO game_changes (owner, bnet_id, allow, updated_at) VALUES ('*checked', '*checked', 0, %d)" % (int(time.time() * 1000) - 300000)); b = await out(next(ids)); check(b == 'sent' and n() == w + 1, E + 'after the owner said it is checked it works', b)
    # the server is stopped: the answer is an error page. First it never got the change, then Bungie has it
    for how, sent in (('before', 0), ('after', 1)):
        A['how'] = how; i = next(ids); w = n(); asked = A['asked']; b = await out(i); A['how'] = 'ok'
        check(b != 'sent' and 'Nothing was sent' not in b and n() == w + sent and await held(i) == 1, E + 'error page, server %s the send: the outcome is unknown and the copy is held' % how, (b, n() - w))
        again = await out(i); check(A['asked'] == asked + 1 and n() == w + sent and again != 'sent', E + 'the same copy is not sent again, also when asked', (again, A['asked'] - asked))
        await p.evaluate("scan({ manual: true, force: true }).then(() => 0)"); await asyncio.sleep(1)
        check(await held(i) == 1 and await card(i) != 'verified' and n() == w + sent, E + 'a refresh neither releases it, calls it Verified nor sends anything', await card(i))
        await load(); check(await held(i) == 1 and n() == w + sent, E + 'still held after a reload')
    check(not perr, E + 'no page errors', perr[:3]); await br.close()

async def main():
    async with async_playwright() as pw:
        for engine in ('chromium', 'webkit'):
            srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site', '--writes-enabled'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
            def ask(cmd): srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
            try:
                line = srv.stdout.readline()
                if not line.startswith('{'): check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
                info = json.loads(line)
                ask('items ' + json.dumps({i: {'itemHash': h} for i, h in ID.items()})); ask('profile ' + json.dumps(profile())); ask('definitions ' + json.dumps(DEFS))
                ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}))
                await work(pw, engine, info['origin'], ask)
            finally:
                try: srv.stdin.close(); srv.wait(timeout=20)
                except Exception: srv.kill()
asyncio.run(main())
print('errors', errs)
