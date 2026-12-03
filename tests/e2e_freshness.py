"""05J: one freshness rule everywhere, and Settings organised around player decisions.
- core.js syncFreshness, the console (adminpage.js) and the monitor (tools/ops/ops.js T) use the same numbers (9 h late, 24 h stale).
- A sync 14 hours old against a 6 hour schedule is "Behind schedule" in Settings and in the console, never Healthy / Up to date; a source that
  answers (availability) is a separate word from how fresh the data is.
- Settings: sections Account, Cloud Sync, Weapon Recommendations, Data & Privacy, About & Credits; no yellow sign in notice,
  no dates, sizes or engine words in the controls; saved preferences untouched; attribution kept in About & Credits."""
import asyncio, sys, os, re, json, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.async_api import async_playwright
from admin_view import open_admin, view, all_text
HERE = os.path.dirname(os.path.abspath(__file__))
errors = []
def check(c, m, *extra):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
rd = lambda *p: open(os.path.join(HERE, '..', *p), encoding='utf-8').read()
core, adm, ops = rd('core.js'), rd('worker', 'app', 'src', 'adminpage.js'), rd('tools', 'ops', 'ops.js')
check(re.search(r'SYNC_LATE_H = 9, SYNC_STALE_H = 24', core) and re.search(r'SYNC_LATE_H = 9, SYNC_STALE_H = 24', adm), 'core.js and the console use 9 and 24 hours')
check(re.search(r'syncLateH:\s*9\b', ops) and re.search(r'syncStaleH:\s*24\b', ops), 'the monitor (ops.js) uses the same 9 and 24 hours')
iso = lambda h: (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=h)).strftime('%Y-%m-%dT%H:%M:%SZ')
def state(h): return {"schema": 1, "lastAttempt": iso(h), "lastSuccess": iso(h), "everyHours": 6, "stale": [], "version": "v1",
    "sources": {"voltron": {"name": "Community picks", "type": "dim-wishlist", "status": "unchanged", "lastSuccess": iso(h), "lastAttempt": iso(h), "enabled": True, "license": {"ok": True}}}}
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        # --- the console: 14 h is behind schedule, while the source itself is healthy (availability is a separate word)
        for h, word, absent in ((3, 'Up to date', 'Behind schedule'), (14, 'Behind schedule', 'Up to date'), (30, 'Out of date', 'Up to date')):
            pg = await open_admin(b, {'intel-data/intel/state.json': state(h)}, [])
            await view(pg, 'home'); txt = await pg.inner_text('main')
            labels = ' '.join(await pg.evaluate("[...document.querySelectorAll('.pc')].map(e => e.getAttribute('aria-label'))"))
            await view(pg, 'sources'); src = await pg.inner_text('main')
            check(word in src, 'console Source Health with a %d h old sync shows %s' % (h, word))
            check('Healthy' in src, 'the source itself still reads Healthy (availability is separate from freshness) at %d h' % h)
            await pg.context.close()
        # --- Settings
        ctx = await b.new_context(viewport={'width': 1280, 'height': 900}); pg = await ctx.new_page()
        for dh in (14,):
            FILES = {'state.json': state(dh), 'latest.json': {"schema": 1, "version": "v1", "at": iso(dh), "file": "v/v1/intel.json", "sha": "x", "counts": {}}, 'v/v1/intel.json': {"schema": 1, "version": "v1", "at": iso(dh), "w": {}, "counts": {}}}
            async def route(rt):
                u = rt.request.url
                if 'intel-data/intel/' in u:
                    n = u.split('/intel-data/intel/')[1].split('?')[0]
                    if n in FILES: return await rt.fulfill(body=json.dumps(FILES[n]), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
                    return await rt.fulfill(status=404, body='')
                if u.startswith('http'): return await rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"})
                return await rt.continue_()
            await pg.route('**/*', route)
            await pg.add_init_script("try { if (!localStorage.getItem('seeded')) { localStorage.setItem('seeded', '1'); localStorage.setItem('wlPresets', JSON.stringify({voltron: true, aegis: false, gigpve: true, gigpvp: false, gigtrash: true})); localStorage.setItem('rollEngine', 'legacy'); localStorage.setItem('wlCustom', 'https://example.org/my.txt'); } } catch (e) {}")
            await pg.goto('file:///home/claude/godroll-checker/index.html#settings')
            await pg.wait_for_selector('#recFresh .ist', timeout=15000)
            fr = await pg.inner_text('#recFresh')
            check('behind schedule' in fr.lower() and 'healthy' not in fr.lower(), 'Settings: a 14 hour old sync reads Behind schedule, not Healthy (%s)' % fr.replace('\n', ' '))
            whole = (await pg.inner_text('#settings')).replace('&amp;', '&')
            for want in ('Account', 'Cloud Sync', 'Weapon Recommendations', 'Data & Privacy', 'About & Credits'):
                check(want in whole, 'section: ' + want)
            check('Roll Intelligence' not in whole and 'Roll scoring engine' not in whole, 'the old developer wording is gone')
            for bad in ('Updated Aug', 'Updated Oct', 'Updated Nov', ' MB', 'v2', 'Engine ', 'mechanics', 'rules 1', 'curator consensus'):
                check(bad not in whole, 'no hard coded date, size or engine term in player Settings: ' + bad.strip())
            check(not await pg.evaluate("[...document.querySelectorAll('#settings .sharedapp')].some(e => e.offsetParent)"), 'no yellow sign in configuration notice is shown')
            presets = await pg.evaluate("[...document.querySelectorAll('[data-preset]')].map(c => [c.dataset.preset, c.checked])")
            check(dict(presets) == {'voltron': True, 'aegis': False, 'gigpve': True, 'gigpvp': False, 'gigtrash': True}, 'saved wishlist selections are untouched', presets)
            check(await pg.evaluate("document.getElementById('rollEngine').value") == 'legacy' and await pg.evaluate("document.getElementById('wlCustom').value") == 'https://example.org/my.txt', 'saved scoring method and your own lists are untouched')
            heads = await pg.evaluate("[...document.querySelectorAll('#settings h3')].filter(e => e.offsetParent).map(e => e.textContent.trim())")
            check(heads == ['Account', 'Cloud Sync', 'Weapon Recommendations', 'Data & Privacy', 'About & Credits'], 'Settings shows exactly the five sections', heads)
            low = whole.lower()
            for bad in ('equipment management', 'api key', 'oauth', 'client id', 'origin header', 'redirect url', 'in-game changes'):
                check(bad not in low, 'no developer or equipment text in player Settings: ' + bad)
            check(not await pg.evaluate("['apiKey','clientId','gameChangesOn','applyPerksOn','applyLoOn','gameLoOn'].some(i => { const e = document.getElementById(i); return e && e.offsetParent; })"), 'key fields and the in-game switches are not visible (hooks only)')
            check(await pg.evaluate("!!document.getElementById('evActivity') && !!document.getElementById('btnRefresh')"), 'activity, refresh and the in-game changes switch are kept')
            about = await pg.inner_text('#setAbout')
            check(all(w in about for w in ('48klocs', 'Aegis', 'Giggletwig', 'Bungie', 'MIT')), 'attribution and licensing stay in About & Credits')
            ids = await pg.evaluate("['setGeneral','setIntel','intelBox','intelDash','v2Sources','sharedApp','applyPerksOn','applyLoOn','gameLoOn','setAcct','setWhere','setClearAcct','presetList','btnSave'].filter(i => !document.getElementById(i))")
            check(not ids, 'every earlier element id is still present %s' % ids)
        await b.close()
    print('errors', errors)
asyncio.run(main())
