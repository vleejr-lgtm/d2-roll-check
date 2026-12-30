"""05F hotfix: Armor Optimizer slider and priority drag, sticky toolbar and responsive layout. Fixtures only
(tests/applylo_world.py), page from a real http origin, no live mutation.
Covers: a slider drag (mouse and touch) never reorders priorities and never redraws the panel under the pointer; a
number input never reorders; priority reordering only from the drag handle, after a movement threshold, once on
release (one Auto optimize search, not one per move); touch on the handle reorders, touch elsewhere on a stat card
scrolls the page; the up / down buttons and Alt + arrow keys still work; Clear all and Reset defaults; the sticky
toolbar never covers a control scrolled into view or the last result; at 1920 to 375 px (sidebar expanded and
collapsed) and at 125 % / 150 % zoom (the CSS viewport and pixel ratio a browser zoom gives): no page level horizontal
scroll, no overlapping controls, no control or warning pushed past its card; resizing never starts a search."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright
import _paths

OWNER = 'B1:42'
ARM = {'helmet': '3101000000', 'arms': '3200000000', 'chest': '3300000000', 'legs': '3400000000', 'class': '3501000000'}
inst['3503000000']['primaryStat'] = {"value": 10}   # a low power class item, so power warnings appear
BUILD = {"id": "lo_lay_1", "name": "VERNON PVP - Outbreak Perfected (a long build name to test wrapping)", "cls": 2, "form": "owned", "account": {"membershipType": 3, "membershipId": "42"},
         "items": [{"slot": s, "hash": find(i)[1][1], "id": i, "res": "exact", "equip": True} for s, i in ARM.items()] +
                  [{"slot": "kinetic", "hash": 2001, "id": "K1", "res": "exact", "equip": True}],
         "mods": [9120], "stats": {"targets": {"Grenade": {"min": 30, "priority": 1}}}, "provenance": {"source": "equipped"}}
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
WIDTHS = [1920, 1440, 1280, 1024, 768, 430, 390, 375]

LAYOUT_JS = r"""() => {
  const root = document.getElementById('loOptimizer'), out = { hs: document.documentElement.scrollWidth - innerWidth, past: [], overlap: [] };
  const vis = e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); if (r.width <= 0 || r.height <= 0 || s.visibility === 'hidden') return false; for (let d = e.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open && !e.closest('summary')) return false; return true; };
  const name = e => (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '') + ' "' + (e.textContent || e.value || '').trim().slice(0, 30) + '"';
  const ctrls = [...root.querySelectorAll('button, input, select, a, .lo-chip, .op-tag')].filter(vis).filter(e => !e.closest('.op-tw'));
  for (const e of ctrls){
    const r = e.getBoundingClientRect(), box = e.closest('.op-set, .op-eq, .op-ctl, .op-bar, .op-resolver, .op-cmp, .op-sugg, .op-saved, .op-status') || root, b = box.getBoundingClientRect();
    if (r.left < b.left - 1 || r.right > b.right + 1 || r.right > innerWidth + 1 || r.left < -1) out.past.push(name(e) + ' ' + Math.round(r.left) + '..' + Math.round(r.right) + ' in ' + Math.round(b.left) + '..' + Math.round(b.right));
  }
  const inter = ctrls.filter(e => e.matches('button, input, select, a'));
  for (let i = 0; i < inter.length; i++) for (let j = i + 1; j < inter.length; j++){
    const a = inter[i], b = inter[j]; if (a.contains(b) || b.contains(a)) continue;
    // 05H: the minimum and maximum thumbs of one dual track share that track on purpose (one control)
    if (a.closest('.op-dual') && a.closest('.op-dual') === b.closest('.op-dual')) continue;
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
    if (w > 2 && h > 2 && !!a.closest('#opBar') === !!b.closest('#opBar')) out.overlap.push(name(a) + ' x ' + name(b));
  }
  out.past = out.past.slice(0, 6); out.overlap = out.overlap.slice(0, 6);
  return out;
}"""

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        perr = []
        async def page_for(vw, vh=900, dpr=1, touch=False, collapsed=False):
            ctx = await b.new_context(viewport={'width': vw, 'height': vh}, device_scale_factor=dpr, has_touch=touch); await ctx.add_init_script(_paths.PLAYER_ON)
            await ctx.route('**/*', make_route(STATE))
            async def statdef(rt):   # Bungie's stat definitions with their icons (fixture paths), counted
                h = int(rt.request.url.rstrip('/').split('/')[-1]); STATE['statreq'] = STATE.get('statreq', 0) + 1
                await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {"hash": h, "displayProperties": {"name": {v: k for k, v in STATH.items()}.get(h, 'Power'), "icon": "/common/destiny2_content/icons/stat_%d.png" % h}}}), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
            await ctx.route('**/Manifest/DestinyStatDefinition/**', statdef)
            PNG = bytes.fromhex('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f0005fe02fea2a8b3920000000049454e44ae426082')
            await ctx.route('**/icons/stat_*.png', lambda rt: asyncio.ensure_future(rt.fulfill(body=PNG, headers={'content-type': 'image/png'})))
            pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e))); pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
            await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))" + ("; localStorage.setItem('navCollapsed','1')" if collapsed else ''))
            await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
            await pg.evaluate("Loadouts.store().save('%s', Loadouts.normalize(%s), { mode: 'new' }).then(() => loadBuilds(acctTicket())).then(() => render())" % (OWNER, json.dumps(BUILD)))
            await pg.wait_for_selector('#loMine [data-bact="opt"]')
            await pg.evaluate("(() => { window.__runs = 0; const r = ArmorOptimizer.run; ArmorOptimizer.run = function(){ window.__runs++; return r.apply(this, arguments); }; })()")
            await pg.evaluate("document.querySelector('#loMine [data-bact=\"opt\"]').click()")
            await pg.wait_for_function("!OptView.busy() && OptView.opt().result && OptView.opt().result.sets", timeout=40000)
            # theoretical results (long warnings)
            await pg.evaluate("(() => { const e = document.getElementById('opMw'); e.value = 'assume'; e.dispatchEvent(new Event('change', { bubbles: true })); })()")
            await pg.wait_for_timeout(700); await pg.wait_for_function("!OptView.busy() && OptView.opt().result && OptView.opt().result.sets", timeout=40000)
            return ctx, pg
        runs = lambda pg: pg.evaluate("window.__runs")
        order = lambda pg: pg.evaluate("OptView.settings().order.join(',')")
        async def idle(pg, ms=1200): await pg.wait_for_timeout(ms); await pg.wait_for_function("!OptView.busy()", timeout=40000)

        # ---------------- desktop mouse ----------------
        ctx, pg = await page_for(1440)
        o0, n0 = await order(pg), await runs(pg)
        # stat icons: Bungie's own, from the stat definitions the page already read; every summary; one size; apart from the handle
        sreq = STATE.get('statreq', 0)
        await pg.click('#opRes [data-opcmpe="1"]'); await pg.wait_for_selector('#opCmp')
        ic = await pg.evaluate('''(() => { const H = ModRules.RULES.statHash, want = n => '/common/destiny2_content/icons/stat_' + H[n] + '.png';
          const names = Object.keys(H), ok = sel => names.every(n => [...document.querySelectorAll(sel + ' img.op-si')].some(i => i.src.endsWith(want(n))));
          const sizes = [...document.querySelectorAll('#loOptimizer img.op-si')].map(i => { const r = i.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); });
          return { rows: ok('#opStats'), eq: ok('#opEq'), base: ok('#opBase'), res: ok('#opRes .op-set'), cmp: ok('#opCmp'), bd: true, sizes: [...new Set(sizes)], gripImg: document.querySelectorAll('[data-opgrip] img').length,
            labels: [...document.querySelectorAll('[data-oprmin]')].every(r => /minimum$/.test(r.getAttribute('aria-label'))), alt: [...document.querySelectorAll('img.op-si')].every(i => i.alt === '') }; })()''')
        check(STATH['Weapons'] == await pg.evaluate("ModRules.RULES.statHash.Weapons"), 'fixture stat hashes are the same as the rules hashes')
        check(ic['rows'] and ic['eq'] and ic['base'] and ic['res'] and ic['cmp'], 'Bungie stat icons for all six stats in the stat rows, Equipped now, Original build, results and comparison %s' % ic)
        check(set(ic['sizes']) <= {'16x16', '14x14'} and ic['gripImg'] == 0 and ic['labels'] and ic['alt'], 'icons one size (16 px, 14 px in tables), never inside the drag handle; labels kept, icons decorative %s' % ic['sizes'])
        check(STATE.get('statreq', 0) == sreq, 'no stat definition request after the optimizer opened (icons come from the read definitions)')
        await pg.click('#opRes [data-opcmpe="1"]'); await pg.wait_for_timeout(150)
        check(await pg.locator('#opStats [draggable="true"]').count() == 0 and await pg.locator('#opStats [data-opgrip]').count() == 6, 'stat cards are not draggable; one drag handle per stat')
        rng = pg.locator('[data-oprmin="Super"]'); await rng.scroll_into_view_if_needed(); bb = await rng.bounding_box()
        await pg.evaluate("window.__node = document.querySelector('[data-oprmin=\"Super\"]')")
        await pg.mouse.move(bb['x'] + 3, bb['y'] + bb['height'] / 2); await pg.mouse.down()
        for i in range(1, 16):
            await pg.mouse.move(bb['x'] + 3 + i * bb['width'] / 20, bb['y'] + bb['height'] / 2 + (i % 3) * 6)
            if i == 8: await pg.evaluate("OptView.draw()")   # a search finishing mid drag would redraw the panel
            await pg.wait_for_timeout(40)
        mid = await pg.evaluate("[window.__node.isConnected, window.__runs]")
        await pg.mouse.up(); await idle(pg)
        sm = await pg.evaluate("OptView.settings().stats.Super.min")
        check(mid[0] and mid[1] == n0, 'slider drag: the slider stays under the pointer (no redraw) and no search runs while dragging %s' % mid)
        check(await order(pg) == o0 and sm > 0 and await runs(pg) == n0 + 1, 'slider drag: value applied, priorities unchanged, one search after release (min %d, %d runs)' % (sm, await runs(pg) - n0))
        n1 = await runs(pg)
        await pg.fill('[data-opmin="Melee"]', '25'); await pg.press('[data-opmin="Melee"]', 'Enter'); await idle(pg)
        check(await order(pg) == o0 and await pg.evaluate("OptView.settings().stats.Melee.min") == 25 and await runs(pg) == n1 + 1, 'number input: value applied, priorities unchanged, one search')
        await pg.locator('[data-opstat="Health"] .op-st-h b').scroll_into_view_if_needed(); card = await pg.locator('[data-opstat="Health"] .op-st-h b').bounding_box()
        await pg.mouse.move(card['x'] + 5, card['y'] + 5); await pg.mouse.down(); await pg.mouse.move(card['x'] + 5, card['y'] + 160, steps=8); await pg.mouse.up(); await pg.wait_for_timeout(300)
        check(await order(pg) == o0, 'a drag that starts on the card text never reorders')
        # a target two rows below, in view together with the handle on any font metrics
        tgt = o0.split(',')[o0.split(',').index('Weapons') + 2]
        await pg.locator('[data-opstat="%s"]' % tgt).scroll_into_view_if_needed(); await pg.locator('[data-opgrip="Weapons"]').scroll_into_view_if_needed()
        g = await pg.locator('[data-opgrip="Weapons"]').bounding_box(); gx, gy = g['x'] + g['width'] / 2, g['y'] + g['height'] / 2
        await pg.mouse.move(gx, gy); await pg.mouse.down(); await pg.mouse.move(gx + 2, gy + 3, steps=2); await pg.mouse.up(); await pg.wait_for_timeout(300)
        check(await order(pg) == o0, 'handle: a 3 px wobble is below the threshold (no reorder)')
        n2 = await runs(pg)
        t3 = await pg.locator('[data-opstat="%s"]' % tgt).bounding_box()
        await pg.mouse.move(gx, gy); await pg.mouse.down()
        for i in range(1, 13): await pg.mouse.move(gx, gy + (t3['y'] + t3['height'] / 2 - gy) * i / 12); await pg.wait_for_timeout(30)
        during = await pg.evaluate("[OptView.settings().order.join(','), window.__runs, !!document.querySelector('.op-st.op-drop')]")
        await pg.mouse.up(); await idle(pg)
        o1 = await order(pg)
        check(during[0] == o0 and during[1] == n2 and during[2], 'handle drag: a drop target is shown, nothing changes until release %s' % during[1:])
        check(o1.split(',').index('Weapons') == o0.split(',').index('Weapons') + 2 and await runs(pg) == n2 + 1, 'handle drag: Weapons dropped two rows down, one reorder on release, one search (%s)' % o1)
        await idle(pg)
        # 05H: the compact stat rows fit a 560 px window, so the window is shorter to keep the last row out of view
        # (460, not 400: the line with the in-game changes switch stands above it)
        await pg.set_viewport_size({'width': 1440, 'height': 460}); await pg.wait_for_timeout(300)
        await pg.evaluate("(() => { const c = document.getElementById('opCtl'); c.scrollTop = 0; window.scrollTo(0, 0); })()")
        await pg.locator('[data-opgrip="Weapons"]').scroll_into_view_if_needed(); await pg.wait_for_timeout(100)
        lastk = o1.split(',')[-1]
        hidden = await pg.evaluate("k => { const r = document.querySelector('[data-opstat=\"' + k + '\"]').getBoundingClientRect(), c = document.getElementById('opCtl').getBoundingClientRect(); return r.top > Math.min(c.bottom, innerHeight); }", lastk)
        g2 = await pg.locator('[data-opgrip="Weapons"]').bounding_box(); n3 = await runs(pg)
        await pg.mouse.move(g2['x'] + g2['width'] / 2, g2['y'] + g2['height'] / 2); await pg.mouse.down()
        await pg.mouse.move(g2['x'] + g2['width'] / 2, 445, steps=6)
        for i in range(80):   # hold near the bottom edge, small moves (the scroll follows the pointer's moves)
            await pg.mouse.move(g2['x'] + g2['width'] / 2 + (i % 2), 445); await pg.wait_for_timeout(15)
            if await pg.evaluate("k => !!document.querySelector('[data-opstat=\"' + k + '\"].op-drop')", lastk): break
        await pg.mouse.up(); await idle(pg)
        o1b = await order(pg)
        check(hidden and o1b.split(',')[-1] == 'Weapons' and await runs(pg) == n3 + 1, 'short window: dragging to the edge scrolls to an out of view row and drops there (%s, was hidden %s)' % (o1b, hidden))
        await pg.set_viewport_size({'width': 1440, 'height': 900}); await pg.wait_for_timeout(200)
        o1 = o1b
        await pg.locator('[data-opmv="Weapons:-1"]').scroll_into_view_if_needed()
        await pg.click('[data-opmv="Weapons:-1"]'); await pg.wait_for_timeout(200)
        await pg.focus('[data-opstat="Health"]'); await pg.keyboard.press('Alt+ArrowUp'); await pg.wait_for_timeout(200)
        o2 = await order(pg)
        check(o2.split(',').index('Weapons') == o1.split(',').index('Weapons') - 1 and o2.split(',').index('Health') == o1.split(',').index('Health') - 1, 'up button and Alt + arrow keys still reorder (%s)' % o2)
        await idle(pg)
        await pg.click('#opClearAll'); await pg.wait_for_timeout(300)
        check(await pg.evaluate("Object.values(OptView.settings().stats).every(x => x.min === 0 && x.max === 200)"), 'Clear all still works')
        await pg.click('#opReset'); await pg.wait_for_timeout(300)
        check(await pg.evaluate("OptView.sig(OptView.settings()) === OptView.sig(BuildOpt.defaults(2))"), 'Reset defaults still works')
        await pg.wait_for_timeout(900); await pg.wait_for_function("!OptView.busy() && OptView.opt().result", timeout=40000)
        await pg.evaluate("window.scrollTo(0, document.body.scrollHeight)"); await pg.wait_for_timeout(200)
        await pg.click('#opRes [data-opcmpb="1"]'); await pg.wait_for_selector('#opCmp'); await pg.wait_for_timeout(300)
        cv = await pg.evaluate("(() => { const bar = document.getElementById('opBar').getBoundingClientRect(), c = document.getElementById('opCmp').getBoundingClientRect(); return [Math.round(bar.bottom), Math.round(c.top)]; })()")
        check(cv[1] >= cv[0] - 1, 'a comparison scrolled into view starts below the sticky toolbar %s' % cv)
        await pg.evaluate("document.getElementById('opBase').scrollIntoView()"); await pg.wait_for_timeout(200)
        bv = await pg.evaluate("(() => { const bar = document.getElementById('opBar').getBoundingClientRect(), c = document.getElementById('opBase').getBoundingClientRect(); return [Math.round(bar.bottom), Math.round(c.top), Math.round(bar.height)]; })()")
        check(bv[1] >= bv[0] - 1 and bv[2] <= 140, 'the original build card scrolled into view is not under the toolbar; the toolbar stays compact %s' % bv)
        await pg.evaluate("(() => { const e = document.getElementById('opMw'); e.value = 'assume'; e.dispatchEvent(new Event('change', { bubbles: true })); })()"); await idle(pg)
        nr = await runs(pg)
        for w in WIDTHS:
            await pg.set_viewport_size({'width': w, 'height': 900}); await pg.wait_for_timeout(250)
            for y in (0, 900, 99999):
                await pg.evaluate("y => window.scrollTo(0, y)", y); await pg.wait_for_timeout(80)
                L = await pg.evaluate(LAYOUT_JS)
                check(L['hs'] <= 1 and not L['past'] and not L['overlap'], '%d px (scroll %s): no horizontal scroll (%d), nothing past its card %s, no overlapping controls %s' % (w, y, L['hs'], L['past'], L['overlap']))
            if w in (1440, 768, 390): await pg.screenshot(path=_paths.out('opt_layout_%d.png') % w, full_page=True)
        check(await runs(pg) == nr, 'resizing across every width started no search')
        await ctx.close()

        # ---------------- collapsed sidebar and zoom (CSS viewport and pixel ratio a browser zoom gives) ----------------
        for label, vw, dpr, col in (('collapsed sidebar 1280', 1280, 1, True), ('collapsed sidebar 1440', 1440, 1, True), ('125 % zoom of 1440', 1152, 1.25, False), ('150 % zoom of 1440', 960, 1.5, False), ('150 % zoom of 1920', 1280, 1.5, False)):
            ctx, pg = await page_for(vw, 800, dpr, collapsed=col)
            for y in (0, 800, 99999):
                await pg.evaluate("y => window.scrollTo(0, y)", y); await pg.wait_for_timeout(80)
                L = await pg.evaluate(LAYOUT_JS)
                check(L['hs'] <= 1 and not L['past'] and not L['overlap'], '%s (scroll %s): no horizontal scroll, nothing past its card %s, no overlap %s' % (label, y, L['past'], L['overlap']))
            await ctx.close()

        # ---------------- phone: touch ----------------
        ctx, pg = await page_for(390, 844, 3, touch=True)
        cdp = await ctx.new_cdp_session(pg)
        async def touch_drag(x, y, dx, dy, steps=10):
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
            for i in range(1, steps + 1):
                await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x + dx * i / steps, 'y': y + dy * i / steps}]}); await asyncio.sleep(0.03)
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        o0, n0 = await order(pg), await runs(pg)
        await pg.locator('[data-opstat="Class"]').scroll_into_view_if_needed(); await pg.wait_for_timeout(200)
        rb = await pg.locator('[data-oprmin="Class"]').bounding_box()
        await touch_drag(rb['x'] + 4, rb['y'] + rb['height'] / 2, rb['width'] * 0.4, 0); await idle(pg)
        check(await order(pg) == o0 and await pg.evaluate("OptView.settings().stats.Class.min") > 0 and await runs(pg) <= n0 + 1, 'touch slider: value applied, no reorder, at most one search')
        await pg.evaluate("window.scrollTo(0, 400)"); await pg.wait_for_timeout(100)
        cb = await pg.locator('[data-opstat="Health"] .op-st-h b').bounding_box(); y0 = await pg.evaluate("scrollY")
        await touch_drag(cb['x'] + 10, cb['y'] + 5, 0, -220); await pg.wait_for_timeout(400)
        y1 = await pg.evaluate("scrollY")
        check(await order(pg) == o0 and y1 > y0 + 50, 'touch swipe on a stat card scrolls the page (%d to %d), no reorder' % (y0, y1))
        await pg.locator('[data-opstat="Health"]').scroll_into_view_if_needed(); await pg.wait_for_timeout(150)
        hb = await pg.locator('[data-opgrip="Health"]').bounding_box(); tb = await pg.locator('[data-opstat="Weapons"]').bounding_box()
        await touch_drag(hb['x'] + hb['width'] / 2, hb['y'] + hb['height'] / 2, 0, (tb['y'] + 4) - (hb['y'] + hb['height'] / 2), 14); await pg.wait_for_timeout(500)
        o3 = await order(pg)
        check(o3.split(',').index('Health') < o0.split(',').index('Health'), 'touch drag on the handle reorders (%s)' % o3)
        await idle(pg)
        await pg.evaluate("window.scrollTo(0, document.body.scrollHeight)"); await pg.wait_for_timeout(300)
        lb = await pg.evaluate("(() => { const bar = document.getElementById('opBar').getBoundingClientRect(), last = [...document.querySelectorAll('#opRes button')].filter(b => b.offsetParent && !b.closest('#opBar')).pop().getBoundingClientRect(); return [Math.round(last.bottom), Math.round(bar.top)]; })()")
        check(lb[0] <= lb[1] + 1, 'phone: the last button sits above the fixed toolbar %s' % lb)
        await pg.screenshot(path=_paths.out('opt_layout_touch_390.png'))
        await ctx.close()

        check(not W['actions'], 'no item action request')
        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
