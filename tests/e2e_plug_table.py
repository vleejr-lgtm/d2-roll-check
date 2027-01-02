"""Issue 230: the lean plug table. Loadouts and the Optimizer read plug names, kinds, energy and stats from a copy built
in this browser from Bungie's item table, instead of one request per plug. Fixtures as e2e_opt_localdefs.py; real http
origin, the real game data worker, no item action.
  A. computer: downloaded once without asking, no plug asked one by one, same optimizer records and results as without it,
     nothing downloaded on the next visit, lean rows never saved as definitions, rebuilt only for a new item table.
  B. phone: asked first, names shown meanwhile, nothing fetched until the answer; Not now and Never read one by one.
  C. a download cut off half way leaves no table, reads one by one, and keeps the table there was.
  D. two tabs download it once.
  E. stat mods that cannot be read keep Optimize off, with Try again.
  F. a table larger than one pause with text that the 64 KB pieces cut inside a character: every kept row exact."""
import json, asyncio, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright

PATH = '/common/destiny2_content/json/en/DestinyInventoryItemDefinition-%s.json'
H = {"access-control-allow-origin": "*", "content-type": "application/json"}
PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

def item_table():
    out = {}
    for h, d in DEFS.items():
        if not d or not d.get('plug'): continue
        d = dict(d, hash=h)
        if str(h) in lite: d.update(inventory=lite[str(h)]['inventory'], classType=lite[str(h)]['classType'])
        out[str(h)] = d
    return out
TABLE = item_table()
# about 7 MB of three and four byte characters, so that pieces end inside a character and the build has to pause
FILLER = {str(h): {'hash': h, 'plug': {'plugCategoryIdentifier': 'fixture.wide', 'energyCost': {'energyCost': 1}}, 'itemTypeDisplayName': '模组',
                   'displayProperties': {'name': 'Ünï €\U0001F680 %d' % h, 'icon': '/i.png', 'description': 'x' * (h % 7) + '模\U0001F680"\\{[' * 300}, 'dropped': '模' * 40}
          for h in range(3000000000, 3000001500)}
IN_TABLE = lambda hs: sorted(h for h in set(hs) if h in TABLE)

async def context(b, seen, phone=False, off=False):
    log = {'reqs': [], 'comps': [], 'profiles': 0}
    base = make_route(log)
    async def route(rt):
        u = rt.request.url
        if '/Manifest/DestinyInventoryItemDefinition/' in u:
            h = u.rstrip('/').split('/')[-1]; seen['single'].append(h)
            if seen.get('refuse') and str((DEFS.get(int(h)) or {}).get('plug', {}).get('plugCategoryIdentifier', '')).startswith('enhancements.'):
                return await rt.fulfill(headers=H, body=json.dumps({"ErrorCode": 5, "ErrorStatus": "SystemDisabled", "Message": "System disabled"}))
        if '-' in u and '/DestinyInventoryItemDefinition-' in u:
            seen['table'] += 1
            if seen.get('slow'): await asyncio.sleep(seen['slow'])
            text = json.dumps(dict(TABLE, **FILLER), ensure_ascii=False) if seen.get('wide') else json.dumps(TABLE)
            return await rt.fulfill(body=text[:len(text) // 2] if seen.get('cut') else text, headers=H)
        if u.rstrip('/').endswith('/Platform/Destiny2/Manifest'):
            return await rt.fulfill(headers=H, body=json.dumps(ok({"version": "v9-" + seen['path'], "jsonWorldComponentContentPaths": {"en": {
                "DestinyInventoryItemLiteDefinition": "/c/lite.json", "DestinyEquipableItemSetDefinition": "/c/sets.json", "DestinyInventoryItemDefinition": PATH % seen['path']}}})))
        await base(rt)
    more = dict(is_mobile=True, has_touch=True, user_agent=PHONE, viewport={'width': 390, 'height': 844}) if phone else dict(viewport={'width': 1280, 'height': 900})
    ctx = await b.new_context(service_workers='block', **more)
    await ctx.route('**/*', route)
    await ctx.add_init_script("window.D2RC_PLUG_MIN = 1; if (!localStorage.getItem('auth')){ localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}));%s }"
                              % (" localStorage.setItem('localDefs','0');" if off else ''))
    return ctx

def fresh(path='9', **kw): return dict({'table': 0, 'single': [], 'path': path}, **kw)
async def open_page(ctx, BASE, view='loadouts', perr=None):
    pg = await ctx.new_page()
    if perr is not None: pg.on('pageerror', lambda e: perr.append(str(e)))
    await pg.goto(BASE + 'loadouts.html#' + view)
    await pg.wait_for_function("typeof state === 'object' && state.snap && !state.scanning", timeout=40000)
    return pg
DONE = "state.snap && !plugsShort()"
EQ = "document.getElementById('loEquipped').innerText"
KEYS = """() => new Promise(res => { const q = indexedDB.open('d2rollcheck'); q.onsuccess = () => { const db = q.result, st = db.transaction('kv').objectStore('kv'), out = {};
  const a = st.getAllKeys(); a.onsuccess = () => { out.keys = a.result.map(String); const b = st.get('plugLean'); b.onsuccess = () => { const r = b.result; out.lean = r && { path: r.path, count: r.count }; db.close(); res(out); }; }; }; })"""
SAME = """all => new Promise(res => { const q = indexedDB.open('d2rollcheck'); q.onsuccess = () => { const db = q.result, g = db.transaction('kv').objectStore('kv').get('plugLean');
  g.onsuccess = () => { const t = (g.result || {}).table || {}; db.close();
    res({ rows: Object.keys(t).length, wrong: Object.keys(all).filter(h => JSON.stringify(t[h]) !== JSON.stringify(SlimRules.lean(Object.assign({}, all[h], { hash: +h })))).slice(0, 5) }); }; }; })"""
async def optimize(pg, BASE):
    await pg.goto(BASE + 'loadouts.html#optimizer'); await pg.reload()
    await pg.wait_for_function("document.getElementById('opGo') && OptView.opt().items && OptView.opt().modsReady && !state.scanning && !OptView.opt().loading", timeout=40000)
    await pg.click('#opGo')
    await pg.wait_for_function("!OptView.busy() && OptView.opt().result && OptView.opt().result.sets", timeout=40000)
    return json.loads(await pg.evaluate("JSON.stringify([OptView.opt().items, OptView.opt().result.sets, Object.keys(OptView.opt().modDefs).sort(), OptView.opt().modTable])"))

async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        perr = []

        print('without the table (local data off): the base line', flush=True)
        seen = fresh(); ctx = await context(b, seen, off=True); pg = await open_page(ctx, BASE, perr=perr)
        await pg.wait_for_function(DONE, timeout=40000)
        base_eq = await pg.evaluate(EQ); base = await optimize(pg, BASE)
        check(seen['table'] == 0 and len(IN_TABLE(seen['single'])) > 0, 'plugs are asked one by one (%d)' % len(IN_TABLE(seen['single'])))
        await ctx.close()

        print('A. a computer', flush=True)
        seen = fresh(); ctx = await context(b, seen); pg = await open_page(ctx, BASE, perr=perr)
        await pg.wait_for_function(DONE, timeout=40000)
        check(await pg.locator('#plugAsk').count() == 0 and seen['table'] == 1, 'the table is downloaded once, without asking (%d)' % seen['table'])
        check(not IN_TABLE(seen['single']), 'no plug in the table is asked one by one %s' % IN_TABLE(seen['single'])[:5])
        strip = lambda t: [x for x in t.split('\n') if 'armor mod' in x or 'Subclass' in x or '/5' in x]
        check(strip(await pg.evaluate(EQ)) == strip(base_eq), 'the same mod count, sets and subclass lines %s' % strip(base_eq))
        got = await optimize(pg, BASE)
        check(got == base, 'identical armor records, mods and optimizer results')
        check(seen['table'] == 1 and not IN_TABLE(seen['single']), 'the second visit downloads nothing (%d)' % seen['table'])
        k = await pg.evaluate(KEYS)
        saved = [x for x in k['keys'] if x.startswith('ent:DestinyInventoryItemDefinition:') and x.split(':')[-1] in TABLE]
        check(k['lean'] and k['lean']['count'] == len(TABLE) and not saved, 'one lean record; no lean row saved as a definition %s' % saved[:3])
        seen['path'] = '10'; await pg.goto(BASE + 'loadouts.html'); await pg.reload()
        await pg.wait_for_function("state.snap && !state.scanning && !plugsShort()", timeout=40000)
        k = await pg.evaluate(KEYS)
        check(seen['table'] == 2 and k['lean']['path'] == PATH % '10', 'a new item table is downloaded again (%s)' % k['lean'])

        print('C. a download cut off half way', flush=True)
        seen['path'] = '11'; seen['cut'] = True; await pg.reload()
        await pg.wait_for_function("state.snap && !state.scanning && !plugsShort()", timeout=40000)
        k = await pg.evaluate(KEYS)
        check(k['lean']['path'] == PATH % '10' and 'plugLeanFail' in k['keys'], 'the table there was is kept, the failure noted (%s)' % k['lean'])
        check(len(IN_TABLE(seen['single'])) > 0 and strip(await pg.evaluate(EQ)) == strip(base_eq), 'and the plugs are read one by one, complete')
        await ctx.close()

        print('B. a phone', flush=True)
        seen = fresh(); ctx = await context(b, seen, phone=True); pg = await open_page(ctx, BASE, perr=perr)
        await pg.wait_for_selector('#plugAsk', timeout=20000)
        t = await pg.evaluate(EQ)
        check('11 MB' in await pg.inner_text('#plugAsk') and seen['table'] == 0 and not IN_TABLE(seen['single']), 'asked first; nothing fetched yet')
        check('Armor mods: loading' in t and '0 armor mods' not in t and await pg.is_disabled('#loSaveEq'), 'meanwhile nothing is shown or saved as complete')
        check(await pg.evaluate("Object.values(state.plugDefs).some(d => d.n && d.c == null)"), 'names come from the item list at once')
        check('Waiting for your answer' in await pg.inner_text('#loPlugNote'), 'and it says it is waiting for the answer')
        await pg.click('#plugGet'); await pg.wait_for_function(DONE, timeout=40000)
        check(seen['table'] == 1 and not IN_TABLE(seen['single']) and await pg.locator('#plugAsk').count() == 0, 'Download: once, nothing one by one')
        await ctx.close()
        for choice in ('plugLater', 'plugNever'):
            seen = fresh(); ctx = await context(b, seen, phone=True); pg = await open_page(ctx, BASE, perr=perr)
            await pg.wait_for_selector('#plugAsk', timeout=20000); await pg.click('#' + choice)
            await pg.wait_for_function(DONE, timeout=40000)
            check(seen['table'] == 0 and len(IN_TABLE(seen['single'])) > 0 and strip(await pg.evaluate(EQ)) == strip(base_eq), '%s: read one by one, complete, no download' % choice)
            await pg.reload(); await pg.wait_for_function("state.snap && !state.scanning && !plugsShort()", timeout=40000)
            check(await pg.locator('#plugAsk').count() == 0 and await pg.evaluate("localStorage.getItem('plugData')") == ('no' if choice == 'plugNever' else None), '%s: remembered as chosen' % choice)
            await ctx.close()

        seen = fresh(cut=True); ctx = await context(b, seen, phone=True); pg = await open_page(ctx, BASE, perr=perr)
        await pg.wait_for_selector('#plugAsk', timeout=20000); await pg.click('#plugGet')
        await pg.wait_for_function(DONE, timeout=40000)
        await pg.evaluate("plugDefs(Array.from({length: 60}, (_, i) => 990000 + i))"); await asyncio.sleep(0.5)
        check(await pg.locator('#plugAsk').count() == 0 and seen['table'] == 1 and strip(await pg.evaluate(EQ)) == strip(base_eq), 'a failed download is not asked or tried again; read one by one, complete (%d)' % seen['table'])
        await ctx.close()

        print('D. two tabs', flush=True)
        seen = fresh(slow=2); ctx = await context(b, seen)
        one = await ctx.new_page(); two = await ctx.new_page()
        await asyncio.gather(one.goto(BASE + 'loadouts.html'), two.goto(BASE + 'loadouts.html'))
        for pg in (one, two): await pg.wait_for_function("state.snap && !state.scanning && !plugsShort()", timeout=60000)
        check(seen['table'] == 1, 'one download for both (%d)' % seen['table'])
        await ctx.close()

        print('E. stat mods that cannot be read', flush=True)
        seen = fresh(refuse=True); ctx = await context(b, seen, off=True); pg = await open_page(ctx, BASE, 'optimizer', perr)
        await pg.wait_for_selector('#opRetry', timeout=40000)
        go = await pg.locator('#opGo').count()
        check(not await pg.evaluate("OptView.opt().modsReady") and (not go or await pg.is_disabled('#opGo')), 'Optimize stays off, with Try again')
        seen['refuse'] = False; await pg.click('#opRetry')
        await pg.wait_for_function("OptView.opt().modsReady && document.getElementById('opGo') && !document.getElementById('opGo').disabled", timeout=40000)
        check(await pg.locator('#opRetry').count() == 0, 'after Try again it is on')
        await ctx.close()

        print('F. pieces that cut characters', flush=True)
        seen = fresh(wide=True); ctx = await context(b, seen); pg = await open_page(ctx, BASE, perr=perr)
        await pg.wait_for_function(DONE, timeout=40000)
        await pg.add_script_tag(url=BASE + 'slimrules.js')
        diff = await pg.evaluate(SAME, dict(TABLE, **FILLER))
        check(seen['table'] == 1 and diff == {'rows': len(TABLE) + len(FILLER), 'wrong': []}, 'every kept row is exact %s' % diff)
        await ctx.close()

        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
