"""Task 05H performance harness (run by hand, not part of run_all.py): the Loadout Studio and the selection sheet on a
large synthetic account. Fixtures only (tests/applylo_world.py, then enlarged in the page), real http origin, no Bungie
request beyond the fixture read.
    python tests/perf_studio.py [samples]      -> prints a table, writes tests/out/perf_studio.json
Account: 1,500+ inventory records (copies of the fixture weapons and armor with new instance ids), 1,200 cosmetic options,
60 saved builds with long notes. Measures (performance.now inside the page, so network and the optimizer are excluded):
cold and warm sheet open, search to visible result, pick to updated summary, scrolling the sheet (DOM size stays bounded
by chunked rendering), build list render with 60 builds, Studio open, heap before and after, and requests made by local
selections. Targets from the 05H brief (documented desktop environment): warm open and pick p95 <= 100 ms, cached search
p95 <= 150 ms. The script reports misses; it does not fail on wall clock time."""
import json, asyncio, os, sys, statistics, platform
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright

N = int(sys.argv[1]) if len(sys.argv) > 1 else 30
OWNER = 'B1:42'
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
def pct(l, p):
    if not l: return None
    l = sorted(l); k = max(0, min(len(l) - 1, int(round(p / 100 * (len(l) - 1))))); return round(l[k], 1)

async def main():
    srv, BASE = localserver.start(); URL = BASE + 'loadouts.html'
    out = {'env': {'python': platform.python_version(), 'os': platform.platform(), 'cpu': platform.processor() or 'unknown', 'samples': N}}
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security', '--enable-precise-memory-info'])
        out['env']['browser'] = 'Chromium ' + b.version
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        await ctx.route('**/*', make_route(STATE))
        pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e))); pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
        # enlarge the read: 1,500+ records (each fixture copy cloned with new instance ids)
        n = await pg.evaluate('''(() => { const base = Object.values(state.snap.items); let k = 0;
          while (Object.keys(state.snap.items).length < 1520){ for (const r of base){ const id = 'X' + (k++); state.snap.items[id] = Object.assign({}, r, { id, equipped: false, charId: '', loc: 'Vault', name: r.name + ' ' + k }); state.snap.sockets[id] = state.snap.sockets[r.id] || []; } }
          state.items = Object.values(state.snap.items); return state.items.length; })()''')
        out['inventory'] = n
        # 60 builds with long notes
        builds = [{"name": "Perf build %d %s" % (i, 'with a long name ' * (i % 3)), "cls": 2, "form": "owned", "account": {"membershipType": 3, "membershipId": "42"}, "notes": "Long notes. " * 120,
                   "items": [{"slot": "kinetic", "hash": 2001, "id": "K1", "res": "exact", "equip": True}], "provenance": {"source": "equipped"}} for i in range(60)]
        await pg.evaluate("bs => Promise.all(bs.map(b => Loadouts.store().save('%s', Loadouts.normalize(b), { mode: 'new' })))" % OWNER, builds)
        rl = await pg.evaluate('''async () => { await loadBuilds(acctTicket()); const t = []; for (let i = 0; i < 10; i++){ const a = performance.now(); render(); t.push(performance.now() - a); } return t; }''')
        out['list_render_60'] = {'p50': pct(rl, 50), 'p95': pct(rl, 95), 'nodes': await pg.evaluate("document.querySelectorAll('#loMine *').length")}
        heap0 = await pg.evaluate("performance.memory ? performance.memory.usedJSHeapSize : null")
        r0 = len(STATE['reqs'])
        # Studio open
        so = []
        for i in range(min(N, 15)):
            a = await pg.evaluate("(() => { const a = performance.now(); openEditor(Loadouts.normalize(state.builds[0]), state.builds[0]); return performance.now() - a; })()"); so.append(a)
            await pg.evaluate("closeEditor(true)")
        out['studio_open'] = {'p50': pct(so, 50), 'p95': pct(so, 95)}
        await pg.evaluate("openEditor(Loadouts.normalize(state.builds[0]), state.builds[0])"); await pg.wait_for_selector("#ls-arm")
        # gear sheet: cold, then warm opens; search; pick to summary
        opens, searches, picks, cands = [], [], [], 0
        for i in range(N):
            t = await pg.evaluate('''(() => { const b = document.querySelector('#ls-arm [data-lepick="helmet"]'); const a = performance.now(); b.click(); return performance.now() - a; })()''')
            opens.append(t)
            cands = await pg.evaluate("Picker.current().count")
            s = await pg.evaluate('''(() => { const q = document.getElementById('lePickQ'); const a = performance.now(); q.value = 'helmet ' + (%d %% 9); q.dispatchEvent(new Event('input', { bubbles: true })); return performance.now() - a; })()''' % i)
            searches.append(s)
            await pg.evaluate("(() => { const q = document.getElementById('lePickQ'); q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true })); })()")
            p = await pg.evaluate('''(() => { const o = document.querySelectorAll('#lePick .pk-o')[%d %% 5]; const a = performance.now(); o.click(); return performance.now() - a; })()''' % i)
            picks.append(p)
        out['gear_sheet'] = {'candidates': cands, 'open_cold': round(opens[0], 1), 'open_warm_p50': pct(opens[1:], 50), 'open_warm_p95': pct(opens[1:], 95), 'search_p50': pct(searches, 50), 'search_p95': pct(searches, 95), 'pick_to_summary_p50': pct(picks, 50), 'pick_to_summary_p95': pct(picks, 95)}
        # 1,200 cosmetics in a grid: open, search, scroll to the end; DOM bounded by chunks
        cos = await pg.evaluate('''async () => {
          const items = Array.from({ length: 1200 }, (_, i) => ({ key: 900000 + i, name: 'Shader ' + i + (i % 7 ? '' : ' Gilded'), desc: 'A shader', icon: '', group: i % 2 ? 'Owned' : 'Not owned' }));
          const o = [], s = [], nodes = [];
          for (let k = 0; k < 15; k++){
            let a = performance.now(); Picker.open({ id: 'perfSheet', title: 'Shaders', items, layout: 'grid' }); o.push(performance.now() - a);
            nodes.push(document.querySelectorAll('#perfSheet .pk-o').length);
            const q = document.querySelector('#perfSheet .pk-q input'); a = performance.now(); q.value = 'gilded'; q.dispatchEvent(new Event('input', { bubbles: true }));
            await new Promise(r => setTimeout(r, 120)); s.push(performance.now() - a - 0);
            Picker.close('perf');
          }
          Picker.open({ id: 'perfSheet', title: 'Shaders', items, layout: 'grid' });
          const list = document.querySelector('#perfSheet .pk-list'); let steps = 0;
          while (list.scrollTop + list.clientHeight < list.scrollHeight - 2 && steps < 200){ list.scrollTop += 800; await new Promise(r => setTimeout(r, 16)); steps++; }
          const after = document.querySelectorAll('#perfSheet .pk-o').length; Picker.close('perf');
          return { open: o, search: s, first: nodes[0], after, steps, timings: Picker.perf() };
        }''')
        out['cosmetics_1200'] = {'open_p50': pct(cos['open'], 50), 'open_p95': pct(cos['open'], 95), 'first_render_nodes': cos['first'], 'nodes_after_full_scroll': cos['after'],
                                 'search_render_p50': pct(cos['timings']['search'][-15:], 50), 'search_render_p95': pct(cos['timings']['search'][-15:], 95)}
        heap1 = await pg.evaluate("performance.memory ? performance.memory.usedJSHeapSize : null")
        out['heap_mb'] = {'before': round(heap0 / 1e6, 1) if heap0 else None, 'after': round(heap1 / 1e6, 1) if heap1 else None}
        bad = [u for u in STATE['reqs'][r0:] if '/Profile/' in u or '/Actions/' in u or '/Item/' in u]
        out['requests_from_selection'] = {'profile_item_action': len(bad), 'all': len(STATE['reqs']) - r0}
        out['page_errors'] = perr[:3]
        await b.close()
    srv.shutdown()
    g, c = out['gear_sheet'], out['cosmetics_1200']
    tgt = [('warm open p95 <= 100 ms (gear)', g['open_warm_p95'], 100), ('pick to summary p95 <= 100 ms', g['pick_to_summary_p95'], 100), ('search p95 <= 150 ms (gear)', g['search_p95'], 150),
           ('warm open p95 <= 100 ms (1,200 cosmetics)', c['open_p95'], 100), ('search render p95 <= 150 ms (1,200 cosmetics)', c['search_render_p95'], 150)]
    out['targets'] = [{'target': t, 'value': v, 'met': v is not None and v <= lim} for t, v, lim in tgt]
    print(json.dumps(out, indent=1))
    os.makedirs(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out'), exist_ok=True)
    open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out', 'perf_studio.json'), 'w').write(json.dumps(out, indent=1))

asyncio.run(main())
