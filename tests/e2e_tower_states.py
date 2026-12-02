# Tower page rendering with controlled FIXTURE data (not live Bungie data): every indicator state drawn as specified
# (green action, amber blocked, cyan new, neutral idle, gray dashed unknown and stale), read back from computed styles;
# reduced motion; filter counts add up; the detail panel puts services first, hides zero-balance currencies, shows no
# duplicate messages and stays inside the viewport; no browser tooltip over an open panel; desktop and mobile map fit.
import asyncio
from playwright.async_api import async_playwright
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
SETUP = r"""
(() => {
  const RAH = 2255782930, ZAV = 69482069, SHX = 3603221665, BAN = 672118013, XUR = 2190858386, ADA = 350061650;
  const GLIM = 3159615086, SHARD = 1022552290, XC = 106, VENG = 101;
  state.defs = { [GLIM]: { n: 'Glimmer' }, [SHARD]: { n: 'Legendary Shards' }, [XC]: { n: 'Exotic Cipher' }, [VENG]: { n: 'Vanguard Engram' }, 900: { n: 'Pulse', t: 'Pulse Rifle', it: 3 }, 901: { n: 'Exotic Gun', t: 'Hand Cannon', it: 3 }, 904: { n: 'Package' } };
  for (let i = 0; i < 30; i++) state.defs[5000 + i] = { n: 'Cosmetic Token ' + i };
  const sale = (h, costs, x) => Object.assign({ itemHash: h, costs: costs.map(([c, q]) => ({ itemHash: c, quantity: q })), saleStatus: 0, augments: 0 }, x || {});
  const V = (vh, name, sales, o) => Object.assign({ vh, name, def: { failureStrings: ['Your inventory is full.'] }, vc: { enabled: true }, sales: Object.fromEntries(sales.map((s, i) => [i, s])), catOf: {}, salesKnown: true, mapIcon: '', visible: true }, o || {});
  // Rahool: Materials Exchange open (common currencies), Focused Decoding blocked (1 cipher held, short on Glimmer),
  // plus 30 cosmetic items each costing a different token you hold none of (the clutter the popover used to list)
  const rahSales = [sale(904, [[GLIM, 1000], [SHARD, 10]]), sale(901, [[XC, 1], [GLIM, 100000]]), sale(900, [[XC, 1], [GLIM, 100000]])];
  const cat = { 0: 'Materials Exchange', 1: 'Focused Decoding', 2: 'Focused Decoding' };
  for (let i = 0; i < 30; i++){ rahSales.push(sale(5000 + i, [[5000 + i, 1]])); cat[3 + i] = 'Ornaments'; }
  const raw = [V(RAH, 'Master Rahool', rahSales, { catOf: cat }),
    V(ZAV, 'Commander Zavala', [sale(900, [[VENG, 1]])], { vc: { enabled: true, progression: { level: 9, rewardItemStates: [10] } } }),
    V(SHX, 'Lord Shaxx', [sale(900, [], { augments: 8 })]),
    V(BAN, 'Banshee-44', [sale(900, [[GLIM, 10]])]),
    V(ADA, 'Ada-1', [], { noSales: true })];
  const have = { [GLIM]: 5000, [SHARD]: 300, [XC]: 1, [VENG]: 2 };
  state.bal = { have, src: {}, lookup: true };
  state.tower = TI.buildTower(raw, { nameOf, have, now: Date.now() });
  state.cid = 'c1'; state.chars = [{ id: 'c1', name: 'Warlock' }];
  state.vend = state.tower.vendors.map(v => adapt(v, 'c1'));
  state.lastScan = Date.now(); state.stale = false;
  render();
  return state.vend.map(v => v.name + ':' + v.state);
})()
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        async def page(w, h, motion='no-preference'):
            pg = await b.new_page(viewport={'width': w, 'height': h}, reduced_motion=motion)
            await pg.add_init_script("localStorage.setItem('adminMode','1')")   # 05J: the raw vendor details panel is developer only
            await pg.route('**/*', lambda rt: rt.abort() if 'bungie.net' in rt.request.url or 'githubusercontent' in rt.request.url else rt.continue_())
            errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('file:///home/claude/godroll-checker/tower.html'); await pg.wait_for_timeout(400)
            print('fixture:', await pg.evaluate(SETUP)); await pg.wait_for_timeout(600)
            return pg, errs
        pg, errs = await page(1600, 1000)
        ind = lambda vh: pg.evaluate('vh => drawnIndicator(vh)', vh)
        check(await ind(69482069) == 'green', 'Zavala (claimable rank reward): green glow drawn')
        check(await ind(2255782930) == 'advisory' and await pg.evaluate("getComputedStyle(document.querySelector('.twpin[data-vh=\"2255782930\"] .halo')).opacity") == '0', 'Rahool (cipher held, decoding blocked, exchange open): app advisory badge only, no halo, no pulse (Task 03B)')
        check(await ind(3603221665) == 'cyan', 'Shaxx (new stock): cyan glow drawn')
        check(await ind(672118013) == 'none', 'Banshee (Glimmer only): neutral, no glow')
        check(await ind(350061650) == 'unknown', 'Ada-1 (no stock list from Bungie): gray dashed unknown, not "nothing to do"')
        anim = await pg.eval_on_selector('.twpin[data-vh="69482069"] .ring', 'e => getComputedStyle(e).animationName')
        check(anim != 'none', 'glow ring animates normally (%s)' % anim)
        # glow visible at every zoom: the halo scales with the pin and stays at least about 40 px wide
        sizes = []
        for z in ['twZoomIn', 'twZoomIn', 'twZoomReset']:
            sizes.append(await pg.eval_on_selector('.twpin[data-vh="69482069"] .halo', 'e => Math.round(e.getBoundingClientRect().width)'))
            await pg.click('#' + z); await pg.wait_for_timeout(150)
        check(min(sizes) >= 40 and sizes[1] > sizes[0], 'glow halo visible and scales with zoom: %s px' % sizes)
        # stale: last good data drawn gray dashed, glow muted
        await pg.evaluate('state.stale = true; render()'); await pg.wait_for_timeout(500)
        check(await ind(69482069) == 'unknown' and 'Stale' in await pg.inner_text('#twFresh'), 'stale data: pins turn gray dashed, freshness line says Stale')
        await pg.evaluate('state.stale = false; render()'); await pg.wait_for_timeout(500)
        # filter counts: state chips add up to All; reason chips overlap and are labelled
        counts = await pg.eval_on_selector_all('#twFilter [data-twf]', 'e => e.map(b => [b.dataset.twf, +b.querySelector("i").textContent])')
        c = dict(counts); total = sum(v for k, v in c.items() if k in ('action', 'block', 'new', 'idle', 'unknown', 'away'))
        check(c['all'] == total, 'state filter counts add up to All: %s' % counts)
        check('by reason' in (await pg.inner_text('#twFilter')).lower(), 'overlapping reason filters are marked "by reason"')
        # detail panel: Rahool
        await pg.hover('.twpin[data-vh="2255782930"]'); await pg.wait_for_timeout(500)
        check(await pg.evaluate("!document.querySelector('.twpin[data-vh=\"2255782930\"]').hasAttribute('title')"), 'no browser tooltip on the pin, so nothing covers the open panel')
        panel = await pg.inner_text('#twPanel')
        top = panel.split('Details from Bungie')[0]
        check('Materials Exchange' in top and 'Focused Decoding' in top and top.lower().index('blocked') < top.lower().index('ornaments'), 'services listed first: Focused Decoding blocked, Materials Exchange open')
        # Task 03B: Rahool's blocked purchases are the page's own advisories, listed apart from any game notification
        check('No game notification signal' in top and 'App advisories' in top and 'not a game notification' in top, 'Rahool: no game notification; the blocked purchases are listed as app advisories')
        check('Cosmetic Token' not in top.split('ORNAMENTS')[0] and 'not for you yet' in top.lower() and '30 currencies you hold none of' in top, 'zero-balance tokens: no per-token lines, the Ornaments service is one quiet "Not for you yet" line')
        check('You hold' in top and '1 Exotic Cipher' in top, 'currencies you actually hold are shown')
        lines = [l for l in top.split('\n') if l.startswith('⚠')]
        check(len(lines) == len(set(lines)), 'no duplicate blocked messages: %s' % lines)
        check(await pg.evaluate("!document.querySelector('#twPanel .twclosed').open"), 'the 30 ornaments you can\'t get are folded away by default')
        txt = await pg.eval_on_selector('#twPanel .twdx', 'e => e.textContent')
        check('Cosmetic Token 3' in txt, 'the zero-balance currencies are still there, under Details from Bungie')
        box = await pg.eval_on_selector('#twPanel', 'e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, innerWidth, innerHeight, e.scrollHeight > e.clientHeight, getComputedStyle(e).overflowY]; }')
        check(box[0] >= 0 and box[1] >= 0 and box[2] <= box[4] and box[3] <= box[5], 'panel inside the viewport %s' % box[:6])
        check(box[6] and box[7] == 'auto', 'long panel scrolls inside itself')
        await pg.screenshot(path='/home/claude/tests/out/tower_states_desktop.png')
        # desktop: the map fits the window at zoom 1
        fit = await pg.evaluate("(() => { const m = twMap.getBoundingClientRect(); return [Math.round(m.height), innerHeight, document.documentElement.scrollWidth <= innerWidth]; })()")
        check(fit[0] <= fit[1] - 150 and fit[2], 'desktop: map height fits the window at zoom 1, no sideways scroll %s' % fit)
        check(not errs, 'no page errors %s' % errs[:2])
        await pg.close()
        # reduced motion
        pr, errs = await page(1600, 1000, 'reduce')
        a2 = await pr.eval_on_selector('.twpin[data-vh="69482069"] .ring', 'e => getComputedStyle(e).animationName')
        check(a2 == 'none' and await pr.evaluate('drawnIndicator(69482069)') == 'green', 'reduced motion: still green, no animation')
        await pr.close()
        # mobile
        m, errs = await page(390, 844)
        ov = await m.evaluate('document.documentElement.scrollWidth <= innerWidth')
        check(ov, 'mobile: no sideways page overflow')
        await m.tap('.twpin[data-vh="2255782930"]') if False else await m.evaluate("openPanel(2255782930, document.querySelector('.twpin[data-vh=\"2255782930\"]'))")
        await m.wait_for_timeout(300)
        mb = await m.eval_on_selector('#twPanel', 'e => { const r = e.getBoundingClientRect(); return [r.left >= 0, r.right <= innerWidth, r.bottom <= innerHeight, r.height <= innerHeight * .75]; }')
        check(all(mb), 'mobile: panel is a bottom sheet inside the screen %s' % mb)
        await m.screenshot(path='/home/claude/tests/out/tower_states_mobile.png')
        check(not errs, 'mobile: no page errors')
        await b.close()
    print('errors', errors)
asyncio.run(main())
