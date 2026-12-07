"""Task 05L targeted performance checks (by hand, not part of run_all.py): Loadouts initialization, mobile section rendering
(60 saved builds, folds, 390 px) and perk sheets with long descriptions (fitCards). Fixtures only, real http origin.
    python tests/perf_05l.py [samples]    -> prints a JSON table, writes tests/out/perf_05l.json
Budgets (desktop dev machine): init to tabs <= 3000 ms with every request answered at once; render of 60 builds p95 <= 250 ms;
fold toggle p95 <= 100 ms; long-description sheet open p95 <= 150 ms. Reports misses; wall clock never fails the script."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright
N = int(sys.argv[1]) if len(sys.argv) > 1 else 15
OWNER = 'B1:42'
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
def pct(l, p):
    l = sorted(l); return round(l[max(0, min(len(l) - 1, int(round(p / 100 * (len(l) - 1)))))], 1) if l else None
async def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    srv, BASE = localserver.start(root); URL = BASE + 'loadouts.html'
    out = {}
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
        await ctx.route('**/*', make_route(STATE))
        pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        init = []
        for i in range(min(N, 8)):
            await pg.goto(URL + '#loadouts'); a = await pg.evaluate('performance.now()')
            await pg.reload(); await pg.wait_for_selector('#loTabs .lotab', timeout=30000)
            init.append(await pg.evaluate('performance.now()'))
        out['init_to_tabs_ms'] = {'p50': pct(init, 50), 'p95': pct(init, 95), 'note': 'performance.now() at tabs drawn, from navigation start'}
        await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
        builds = [{"name": "Perf build %d" % i, "cls": 2, "form": "owned", "account": {"membershipType": 3, "membershipId": "42"}, "notes": "Long notes. " * 40,
                   "items": [{"slot": "kinetic", "hash": 2001, "id": "K1", "res": "exact", "equip": True}], "provenance": {"source": "equipped"}} for i in range(60)]
        await pg.evaluate("bs => Promise.all(bs.map(b => Loadouts.store().save('%s', Loadouts.normalize(b), { mode: 'new' })))" % OWNER, builds)
        rl = await pg.evaluate('''async () => { await loadBuilds(acctTicket()); const t = []; for (let i = 0; i < 12; i++){ const a = performance.now(); render(); t.push(performance.now() - a); } return t; }''')
        out['render_60_builds'] = {'p50': pct(rl, 50), 'p95': pct(rl, 95), 'nodes': await pg.evaluate("document.querySelectorAll('#loMine *').length")}
        ft = await pg.evaluate('''(async () => { const t = []; const btn = document.querySelector('[data-losec]'); if (!btn) return null;
          for (let i = 0; i < 20; i++){ const a = performance.now(); btn.click(); await new Promise(r => requestAnimationFrame(() => r())); t.push(performance.now() - a); } return t; })()''')
        out['fold_toggle'] = {'p50': pct(ft, 50), 'p95': pct(ft, 95)} if ft else {'note': 'no section toggle on this fixture'}
        sheet = await pg.evaluate('''(async () => { const items = Array.from({ length: 120 }, (_, i) => ({ key: 800000 + i, name: 'Artifact perk ' + i, desc: 'A long perk description. '.repeat(14), icon: '', group: i % 2 ? 'Unlocked' : 'Locked' }));
          const o = []; for (let k = 0; k < 12; k++){ const a = performance.now(); Picker.open({ id: 'lsArtSheet', title: 'Artifact', items, layout: 'grid' }); await new Promise(r => requestAnimationFrame(() => r())); o.push(performance.now() - a); Picker.close('perf'); } return o; })()''')
        out['artifact_sheet_long_desc'] = {'p50': pct(sheet, 50), 'p95': pct(sheet, 95)}
        out['page_errors'] = perr[:3]
        await b.close()
    srv.shutdown()
    tg = [('init p95 <= 3000', out['init_to_tabs_ms']['p95'], 3000), ('render 60 builds p95 <= 250', out['render_60_builds']['p95'], 250),
          ('fold toggle p95 <= 100', (out['fold_toggle'] or {}).get('p95'), 100), ('long description sheet p95 <= 150', out['artifact_sheet_long_desc']['p95'], 150)]
    out['targets'] = [{'target': t, 'value': v, 'met': v is not None and v <= l} for t, v, l in tg]
    print(json.dumps(out, indent=1))
    os.makedirs(os.path.join(root, 'tests', 'out'), exist_ok=True)
    open(os.path.join(root, 'tests', 'out', 'perf_05l.json'), 'w').write(json.dumps(out, indent=1))
asyncio.run(main())
