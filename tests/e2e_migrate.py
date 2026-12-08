"""05I: the Import & migration center (migrate.html) in a real browser, on an http origin so the parsing worker,
IndexedDB and storage events behave like the hosted site. Synthetic DIM files (migration_fixtures.js), Bungie mocked.
Covers: signed out preview (counts only), preview and conflicts, text never run, confirm and cancel, the fresh read
before writing, imported builds on the Loadouts page, a second import changing nothing, undo, an interrupted import,
private backup and restore in a clean browser, account switch, cancel with a late answer, phone width, keyboard, and
that no request leaves the browser with anything from the files and no item action is ever sent."""
import json, asyncio, os, sys, subprocess, tempfile
from urllib.parse import urlparse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from playwright.async_api import async_playwright
import _paths
HERE = os.path.dirname(os.path.abspath(__file__))
errors = []
def check(c, m, x=None):
    print(('ok   ' if c else 'FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:600]))
    if not c: errors.append(m)

TMP = tempfile.mkdtemp(prefix='d2rc-mig-')
GEN = """
const fs = require('fs'), path = require('path'), F = require(process.argv[1]), dir = process.argv[2];
const w = (n, t) => fs.writeFileSync(path.join(dir, n), t);
w('dim-data.json', JSON.stringify(F.dimBackup())); w('destiny-weapon.csv', F.weaponCsv()); w('destiny-armor.csv', F.armorCsv()); w('destiny-ghost.csv', F.ghostCsv());
const big = F.large(); w('large.json', JSON.stringify(big.dim));
process.stdout.write(JSON.stringify({ ME: F.ME, id: [0,1,2,3,4,5,6,7,8].map(F.id), defs: F.defs, snap: F.snapshot(), plugs: F.plugNames }));
"""
r = subprocess.run(['node', '-e', GEN, os.path.join(HERE, 'migration_fixtures.js'), TMP], capture_output=True, text=True, encoding='utf-8')
if r.returncode: raise SystemExit('fixtures: ' + r.stderr[-1500:])
FX = json.loads(r.stdout)
ME, ID = FX['ME'], FX['id']
FILES = [os.path.join(TMP, f) for f in ['dim-data.json', 'destiny-weapon.csv', 'destiny-armor.csv', 'destiny-ghost.csv']]
OWNER = 'B1:' + ME
lite = {h: {"displayProperties": {"name": d['n'], "icon": "/i%s.png" % h}, "itemTypeDisplayName": "Thing", "itemType": d['it'], "inventory": {"tierType": d['tier'], "bucketTypeHash": d['b']}, "classType": d['c']} for h, d in FX['defs'].items()}
STATE = {'acct': 'A', 'delay': 0}
def profile():
    inst, sockets, vault, eq = {}, {}, [], []
    for i in FX['snap']['items'].values():
        inst[i['id']] = {"primaryStat": {"value": i['power']}, "gearTier": i['tier']}
        if i['id'] in FX['snap']['sockets']: sockets[i['id']] = {"sockets": [{"plugHash": x, "isEnabled": True} for x in FX['snap']['sockets'][i['id']]]}
        (eq if i['equipped'] else vault).append({"itemHash": i['hash'], "itemInstanceId": i['id'], "bucketHash": i['bucket'], "state": 0})
    if STATE['acct'] != 'A': vault, eq = [], []
    return {"profile": {"data": {}}, "profileInventory": {"data": {"items": vault}},
        "characters": {"data": {"c1": {"characterId": "c1", "classType": 2, "light": 2000, "dateLastPlayed": "2026-11-28T00:00:00Z", "stats": {}}}},
        "characterEquipment": {"data": {"c1": {"items": eq}}}, "characterInventories": {"data": {"c1": {"items": []}}},
        "itemComponents": {"instances": {"data": inst}, "sockets": {"data": sockets}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
STORE = """(async () => { const get = k => new Promise(r => idb().then(db => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => r(q.result || null); }));
  return { tags: JSON.parse(localStorage.getItem('tags') || '{}'), notes: JSON.parse(localStorage.getItem('notes') || '{}'), opt: JSON.parse(localStorage.getItem('optSettings') || 'null'),
    builds: Object.values(((await get('loadouts:%s')) || {}).builds || {}), journal: ((await get('d2rcImport:%s')) || {}).txns || [], archive: await get('d2rcArchive:%s'), mirror: JSON.parse(localStorage.getItem('loIds:%s') || 'null') }; })()""" % ((OWNER,) * 4)

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'migrate.html'
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        reqs, perr = [], []
        async def route(rt):
            u = rt.request.url
            if '127.0.0.1' in u:
                reqs.append(u); return await rt.continue_()
            reqs.append(u + ' ' + (rt.request.post_data or ''))
            if '/Manifest/DestinyInventoryItemDefinition/' in u:
                h = u.rstrip('/').split('/')[-1]; body = ok({"displayProperties": {"name": FX['plugs'].get(h, 'Plug ' + h)}, "plug": {"plugCategoryIdentifier": ""}})
            elif '/Manifest/Destiny' in u: body = ok({})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
            elif '/c/lite.json' in u: body = lite
            elif 'GetMembershipsForCurrentUser' in u:
                m = ME if STATE['acct'] == 'A' else '4611686018400000099'
                body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": m}], "primaryMembershipId": m, "bungieNetUser": {"membershipId": "B1" if STATE['acct'] == 'A' else "B2", "cachedBungieGlobalDisplayName": "Fixture", "cachedBungieGlobalDisplayNameCode": 7}})
            elif '/Profile/' in u and '/Item/' not in u:
                if STATE['delay']: await asyncio.sleep(STATE['delay'])
                body = ok(profile())
            elif u.endswith(('.png', '.jpg')): return await rt.fulfill(body=b'')
            elif urlparse(u).hostname == 'www.bungie.net': body = ok({})
            else: return await rt.abort()
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        async def browser(viewport={'width': 1440, 'height': 1000}):
            ctx = await b.new_context(viewport=viewport, accept_downloads=True)
            await ctx.route('**/*', route)
            pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))
            await pg.goto(URL); await pg.evaluate("localStorage.clear(); sessionStorage.clear(); localStorage.setItem('apiKey','k')")
            return ctx, pg
        async def signed(pg, bnet='B1'):
            await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T-%s',exp:Date.now()+3600e3,bnetId:'%s'}))" % (bnet, bnet))
            await pg.goto(URL); await pg.wait_for_function("!state.scanning && localStorage.getItem('acctOwner')", timeout=20000)
        async def choose(pg, files=FILES):
            await pg.set_input_files('#mgFiles', files)
            await pg.wait_for_function("I.plan && !I.busy", timeout=30000)
        async def store(pg): return await pg.evaluate(STORE)
        async def open_all(pg): await pg.evaluate("for (const d of document.querySelectorAll('details[data-mgsec]')) d.open = true"); await pg.wait_for_timeout(250)

        print('1. signed out: a redacted preview, nothing to write')
        ctx, pg = await browser()
        await pg.goto(URL); await pg.wait_for_timeout(400)
        check(await pg.is_visible('#mgSignin') and await pg.is_disabled('#mgBackupBtn'), 'signed out banner; no backup')
        await choose(pg); await open_all(pg)
        t = await pg.inner_text('#mgMain')
        check(await pg.is_disabled('#mgImport') and 'Sign in to import' in t, 'import disabled')
        check(not any(s in t for s in ['keep forever', 'Their build', 'someone else', 'old friend', ME, ID[1]]), 'no names, notes or ids shown', t[:900])
        check(not any('/Profile/' in u for u in reqs) and any('migration.worker.js' in u for u in reqs), 'no account read; parsed in a worker')
        await ctx.close()

        print('2. preview')
        reqs.clear()
        ctx, pg = await browser(); await signed(pg)
        nav = await pg.eval_on_selector_all('.sn-a[data-snk="migrate"]', 'e => e.map(x => [x.classList.contains("on"), x.textContent.trim()])')
        check(len(nav) == 1 and nav[0][0] and nav[0][1] == 'Import & migration', 'in the sidebar', nav)
        await pg.evaluate("localStorage.setItem('tags', JSON.stringify({'%s': ['favorite']})); localStorage.setItem('notes', JSON.stringify({'%s': 'my own note'}))" % (ID[2], ID[2]))
        await choose(pg); await open_all(pg)
        t = await pg.inner_text('#mgPreview')
        for want in ['Builds', 'Tags and notes', 'Saved searches', 'Search history', 'Private archive', 'Dawn', 'exact copies', 'Their build', 'another account', 'Here: favorite', 'keep forever', 'Not matched']:
            if want not in t: check(False, 'preview shows ' + want, t[:1500])
        check(True, 'categories, builds, tags and notes listed')
        check(await pg.evaluate("document.querySelectorAll('#mgPreview img').length === 0") and '<img src=x onerror=alert(1)>' in t and '=HYPERLINK(' in t, 'hostile notes are shown as text')
        rec = await pg.inner_text('#mgRecon')
        check('Weapons' in rec and 'Armor' in rec and 'Ghosts' in rec, 'spreadsheet comparison', rec)
        await pg.evaluate("document.querySelector('#mgRecon details').open = true")
        check('selected in the file but not now: Rampage' in await pg.inner_text('#mgRecon'), 'perk differences compared with Bungie perk names')
        s0 = await store(pg)
        check(s0['tags'] == {ID[2]: ['favorite']} and not s0['builds'] and not s0['journal'], 'a preview writes nothing', s0)
        box = await pg.evaluate("(() => { const r = document.getElementById('mgImport').getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return [Math.round(r.y), Math.round(r.bottom), innerHeight, top && top.id]; })()")
        check(box[0] >= 0 and box[1] <= box[2] and box[3] == 'mgImport', 'the Import button stays visible and uncovered', box)
        await pg.screenshot(path=_paths.out('migrate_preview.png'), full_page=False)

        print('3. choices, confirmation, fresh read')
        sel = '[data-mgchoice="a:%s"]' % ID[2]
        await pg.focus(sel); await pg.select_option(sel, 'both'); await pg.wait_for_function("!I.busy")
        check(await pg.evaluate("document.activeElement && document.activeElement.dataset.mgchoice") == 'a:' + ID[2], 'the choice keeps keyboard focus')
        theirs = await pg.evaluate("I.plan.sections.builds.find(x => x.title === 'Their build').key")
        await pg.check('[data-mgsel="%s"]' % theirs)
        summary = await pg.inner_text('#mgSummary')
        check('3 builds' in summary, 'the summary counts what is selected', summary)
        await pg.click('#mgImport'); await pg.wait_for_selector('#uicOk')
        await pg.click('#uicNo'); await pg.wait_for_function("!I.busy")
        check(not (await store(pg))['journal'], 'cancel writes nothing')
        # something changes between the preview and the confirmation
        await pg.evaluate("localStorage.setItem('tags', JSON.stringify({'%s': ['favorite'], '%s': ['junk']}))" % (ID[2], ID[1]))
        await pg.click('#mgImport'); await pg.click('#uicOk'); await pg.wait_for_function("!I.busy", timeout=20000)
        s1 = await store(pg)
        check('changed since the preview' in await pg.inner_text('#status') and not s1['journal'] and not s1['builds'], 'a stale preview is not written', await pg.inner_text('#status'))
        n = len([u for u in reqs if '/Profile/' in u])
        await pg.click('#mgImport'); await pg.click('#uicOk'); await pg.wait_for_function("!I.busy && I.result", timeout=20000)
        s2 = await store(pg)
        check(len([u for u in reqs if '/Profile/' in u]) == n + 1, 'the account is read again right before writing')
        check(len(s2['builds']) == 3 and s2['journal'][0]['state'] == 'committed', 'imported', [x['name'] for x in s2['builds']])
        check(s2['tags'][ID[1]] == ['junk'] and set(s2['tags'][ID[2]]) == {'favorite', 'junk', 'keep'} and s2['notes'][ID[2]].startswith('my own note'), 'tags and notes merged as chosen; the favorite stays', [s2['tags'], s2['notes']])
        check(s2['mirror'] and ID[1] in s2['mirror']['ids'], 'imported builds protect their exact copies')
        their = [x for x in s2['builds'] if x['name'] == 'Their build'][0]
        check(their['form'] == 'template' and ID[2] not in json.dumps(their), 'the other account\'s build is a template without their ids')
        check(not (s2['archive'] or {}).get('dim', {}).get('triumphs'), 'nothing archived unless ticked')
        check('Past imports' in await pg.inner_text('#mgHistory') and await pg.locator('[data-mgundo]').count() == 1, 'history with undo')
        await pg.goto(BASE + 'loadouts.html'); await pg.wait_for_function("(state.builds || []).length === 3", timeout=20000)
        check(sorted(await pg.evaluate("state.builds.map(b => b.name)")) == ['Dawn', 'Gone gear', 'Their build'], 'the builds are on the Loadouts page')

        print('4. the same files again; undo')
        await pg.goto(URL); await pg.wait_for_function("!state.scanning", timeout=20000)
        await choose(pg)
        # the tag changed by hand above is a conflict you may still choose; nothing is selected to change by default
        check('Nothing selected to change' in await pg.inner_text('#mgSummary') and await pg.is_disabled('#mgImport'), 'importing again changes nothing', await pg.inner_text('#mgSummary'))
        await pg.evaluate("const t = JSON.parse(localStorage.getItem('notes')); t['%s'] = 'edited later'; localStorage.setItem('notes', JSON.stringify(t))" % ID[1])
        await pg.click('[data-mgundo]'); await pg.wait_for_selector('#uicOk'); await pg.click('#uicOk')
        await pg.wait_for_function("!I.busy && /Undone/.test(document.getElementById('mgHistList').textContent)", timeout=20000)
        s3 = await store(pg)
        check(not s3['builds'] and s3['tags'] == {ID[2]: ['favorite'], ID[1]: ['junk']} and s3['notes'] == {ID[2]: 'my own note', ID[1]: 'edited later'}, 'undone; the later edit stays', [s3['tags'], s3['notes']])

        print('5. an interrupted import can be finished or undone')
        await choose(pg); await pg.click('#mgImport'); await pg.click('#uicOk'); await pg.wait_for_function("!I.busy && I.result", timeout=20000)
        await pg.evaluate("""(async () => { const k = 'd2rcImport:%s', j = await cacheGet(k); j.txns[0].state = 'committing'; await cacheSet(k, j);
          const t = JSON.parse(localStorage.getItem('tags')); delete t['%s']; localStorage.setItem('tags', JSON.stringify(t)); })()""" % (OWNER, ID[4]))
        await pg.goto(URL); await pg.wait_for_selector('[data-mgfinish]', timeout=20000)
        check('Interrupted' in await pg.inner_text('#mgHistList'), 'shown as interrupted')
        await pg.click('[data-mgfinish]'); await pg.wait_for_function("!I.busy && !document.querySelector('[data-mgfinish]')", timeout=20000)
        check((await store(pg))['tags'].get(ID[4]) == ['infuse'], 'finished: the missing change was made')

        print('6. private backup, restored in a clean browser')
        async with pg.expect_download() as dl:
            await pg.click('#mgBackupBtn')
        d = await dl.value; path = os.path.join(TMP, 'backup.json'); await d.save_as(path)
        text = open(path, encoding='utf-8').read(); bk = json.loads(text)
        check(bk['format'] == 'd2rc.account' and len(bk['builds']) >= 2 and 'T-B1' not in text and d.suggested_filename.startswith('d2rc-private-backup-'), 'backup holds builds and tags, never a token')
        async with pg.expect_download() as dl:
            await choose(pg, FILES); await pg.click('#mgReport')
        rp = await dl.value; rpath = os.path.join(TMP, 'report.json'); await rp.save_as(rpath)
        rtext = open(rpath, encoding='utf-8').read()
        check(ME not in rtext and ID[1] not in rtext and 'keep forever' not in rtext and 'Dawn' not in rtext, 'the report holds counts only')
        before = await store(pg)
        ctx2, pg2 = await browser(); await signed(pg2); await choose(pg2, [path])
        await pg2.click('#mgImport'); await pg2.click('#uicOk'); await pg2.wait_for_function("!I.busy && I.result", timeout=20000)
        after = await store(pg2)
        check(after['tags'] == before['tags'] and after['notes'] == before['notes'] and sorted(x['id'] for x in after['builds']) == sorted(x['id'] for x in before['builds']), 'restored', [after['tags'], before['tags']])
        await ctx2.close()

        print('7. cancel, late answers, account switch')
        await pg.goto(URL); await pg.wait_for_function("!state.scanning", timeout=20000)
        s4 = await store(pg)
        STATE['delay'] = 1.5
        await pg.set_input_files('#mgFiles', [os.path.join(TMP, 'large.json')])
        await pg.wait_for_selector('#mgCancel:visible'); await pg.wait_for_timeout(500); await pg.click('#mgCancel')
        await pg.wait_for_timeout(1800)
        STATE['delay'] = 0
        check(await pg.evaluate("!I.plan && !I.busy") and await pg.is_hidden('#mgBar') and (await store(pg))['journal'] == s4['journal'], 'cancelled; the late answer is ignored')
        await pg.evaluate("window.__long = []; new PerformanceObserver(l => l.getEntries().forEach(e => __long.push(Math.round(e.duration)))).observe({ entryTypes: ['longtask'] })")
        t0 = await pg.evaluate("performance.now()")
        await choose(pg, [os.path.join(TMP, 'large.json')]); await pg.wait_for_timeout(100)
        t1 = await pg.evaluate("performance.now()")
        rows = await pg.locator('.im-items li').count()
        check(rows <= 200 and await pg.locator('[data-mgmore]').count() >= 1, 'a large file draws a bounded page of rows (%d, %.0f ms)' % (rows, t1 - t0))
        print('       long tasks while reading and previewing 60 builds, 5,000 tags and 3,000 searches (ms):', await pg.evaluate('__long'))
        timing = await pg.evaluate("""(() => { const t = () => performance.now(), out = {}; let a = t(); analyze(); out.preview = Math.round(t() - a); a = t(); render(); document.body.offsetHeight; out.draw = Math.round(t() - a); return out; })()""")
        print('       one change of a choice then costs (ms):', timing)
        check(timing['preview'] + timing['draw'] < 1500, 'a choice on a large preview answers within bounds', timing)
        before_n = await pg.locator('.im-items li').count()
        await pg.locator('[data-mgmore]').first.click(); await pg.wait_for_timeout(150)
        check(await pg.locator('.im-items li').count() > before_n, 'show more')
        STATE['acct'] = 'B'
        other = await ctx.new_page(); await other.goto(BASE + 'migrate.html')
        await other.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T-B2',exp:Date.now()+3600e3,bnetId:'B2'}))")
        await pg.wait_for_function("!I.plan", timeout=20000)
        check(await pg.is_hidden('#mgPreview') and 'Large 0' not in await pg.inner_text('#mgMain'), 'another account signed in elsewhere: the preview is dropped')
        await other.close(); STATE['acct'] = 'A'
        await ctx.close()

        print('8. phone width and keyboard')
        ctx, pg = await browser({'width': 390, 'height': 844}); await signed(pg); await choose(pg); await open_all(pg)
        over = await pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check(over <= 1, 'no sideways scroll on a phone', over)
        await pg.screenshot(path=_paths.out('migrate_mobile.png'), full_page=False)
        await pg.focus('#mgFiles')
        check(await pg.evaluate("document.activeElement.id") == 'mgFiles', 'the file picker is reachable from the keyboard')
        await pg.click('#mgDiscard'); check(await pg.is_hidden('#mgPreview'), 'discard')
        await ctx.close()

        check(not any('/Actions/' in u for u in reqs), 'no item action was ever requested')
        check(not any(s in u for u in reqs for s in ['keep forever', 'my own note', 'old friend', ID[1], ID[2]]), 'nothing from the files or your tags left the browser')
        check(not perr, 'no script errors', perr)
        await b.close()
    srv.shutdown()

asyncio.run(main())
print('errors', errors)
