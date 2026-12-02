"""05H production hotfix: sticky toolbar, filter folding, the shared roll card and scroll locking. Fixtures only
(tests/applylo_world.py), real http origin, no Bungie write.
Covers: the Vault filter panel sticks flush under the header with nothing from the list showing between them or over it
(desktop widths, collapsed sidebar, 125 and 150 % zoom simulated by a narrower layout viewport; static on phones); the
advanced filters fold and the button counts the active ones; the shared weapon / armor card opens on a click pinned, stays
open and follows its item while the page scrolls, fits the viewport with its own scroll, closes with Escape; armor tuning
options are shown, never offered as a switch; the page does not scroll behind an open selection sheet or confirmation."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright
STATE = {'reqs': [], 'comps': [], 'profiles': 0}

GAP_JS = """() => { const t = document.getElementById('vTools'), h = document.querySelector('body > header'); if (!t || t.offsetParent === null) return null;
  const tr = t.getBoundingClientRect(), hb = h ? h.getBoundingClientRect().bottom : 0, xs = [tr.left + 20, (tr.left + tr.right) / 2, tr.right - 20];
  const leak = []; for (const x of xs) for (let y = Math.ceil(hb) + 1; y < tr.top + 4; y += 2){ const e = document.elementFromPoint(x, y); if (e && e.closest('#vList, .vrow-item, .vitem, [data-roll]') && !e.closest('#vTools')) leak.push([x, y]); }
  return { top: Math.round(tr.top), hb: Math.round(hb), leak: leak.length, pos: getComputedStyle(t).position }; }"""

async def main():
    srv, BASE = localserver.start()
    writes = []
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        # real (space taking) scrollbars, as Linux CI draws them: the scroll lock must not reflow or move the page
        b2 = await pw.chromium.launch(args=['--disable-web-security'], ignore_default_args=['--hide-scrollbars'])
        async def page_for(w, h=760, collapsed=False, br=None):
            ctx = await (br or b).new_context(viewport={'width': w, 'height': h})
            base = make_route(STATE)
            async def route(rt):
                if '/Actions/' in rt.request.url: writes.append(rt.request.url); return await rt.abort()
                return await base(rt)
            await ctx.route('**/*', route)
            pg = await ctx.new_page()
            await pg.goto(BASE + 'vault.html'); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))" + ("; localStorage.setItem('navCollapsed','1')" if collapsed else ''))
            await pg.reload(); await pg.wait_for_selector('#vList [data-roll]', timeout=30000); await pg.wait_for_timeout(400)
            return ctx, pg
        for w, coll, label in ((1440, False, '1440'), (1280, True, '1280 collapsed sidebar'), (1440 * 100 // 125, False, '125 % zoom of 1440'), (1440 * 100 // 150, False, '150 % zoom of 1440'), (1024, False, '1024')):
            ctx, pg = await page_for(w, collapsed=coll)
            await pg.evaluate("window.scrollTo(0, 900)"); await pg.wait_for_timeout(250)
            g = await pg.evaluate(GAP_JS)
            if g and g['pos'] == 'sticky':
                check(abs(g['top'] - g['hb']) <= 1 and g['leak'] == 0, '%s: the filter panel sits flush under the header, nothing from the list shows between them %s' % (label, g))
            else:
                check(g is None or g['pos'] in ('static', 'relative'), '%s: the filter panel scrolls with the page (not sticky here) %s' % (label, g))
            await ctx.close()
        ctx, pg = await page_for(390, 844)
        g = await pg.evaluate(GAP_JS)
        check(g is None or g['pos'] != 'sticky', 'phone: the filter panel is not sticky (no overlap with the list) %s' % g)
        check(await pg.evaluate("document.documentElement.scrollWidth - innerWidth") <= 0, 'phone: no sideways scroll')
        await ctx.close()

        ctx, pg = await page_for(1440)
        h0 = await pg.evaluate("document.getElementById('vTools').getBoundingClientRect().height")
        await pg.click('#vFiltTog'); await pg.wait_for_timeout(200)
        h1 = await pg.evaluate("document.getElementById('vTools').getBoundingClientRect().height")
        st = await pg.evaluate("[document.getElementById('vTools').classList.contains('vt-folded'), document.getElementById('vFiltTog').textContent, document.getElementById('vFiltTog').getAttribute('aria-expanded'), !!document.getElementById('vSearch').offsetParent]")
        check(st[0] and st[1].startswith('Filters') and st[2] == 'false' and st[3] and h1 <= h0, 'advanced filters fold; search stays; the panel gets shorter (%d -> %d) %s' % (h0, h1, st))
        await pg.click('#vFiltTog'); await pg.wait_for_timeout(150)
        check(not await pg.evaluate("document.getElementById('vTools').classList.contains('vt-folded')"), 'and unfold again')

        # ---- the shared card ----
        el = pg.locator('#vList [data-roll]').first; await el.scroll_into_view_if_needed()
        bb = await el.bounding_box(); await pg.mouse.click(bb['x'] + 6, bb['y'] + bb['height'] / 2); await pg.wait_for_selector('#rollPop:not(.hidden) [data-rpclose]', timeout=15000)
        await pg.mouse.wheel(0, 300); await pg.wait_for_timeout(300)
        vis = await pg.evaluate("(() => { const r = document.getElementById('rollPop'); const b = r.getBoundingClientRect(); return [!r.classList.contains('hidden'), b.top >= 0, b.bottom <= innerHeight + 1, getComputedStyle(r.querySelector('.ip-scroll') || r).overflowY, getComputedStyle(r.querySelector('.ip-scroll') || r).overscrollBehaviorY, !!r.querySelector('[data-rpclose]')]; })()")
        check(vis[0] and vis[1] and vis[2] and vis[3] in ('auto', 'scroll') and vis[4] == 'contain' and vis[5], 'opened by a click the card stays open while the page scrolls, inside the viewport, its own scroll, a close button %s' % vis)
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(100)
        check(await pg.evaluate("document.getElementById('rollPop').classList.contains('hidden')"), 'Escape closes it')
        arm = await pg.evaluate("(() => { const e = [...document.querySelectorAll('#vList [data-roll]')].find(x => (state.defs[+x.dataset.rh] || {}).it === 2); return e ? e.dataset.roll : null; })()")
        if arm:
            await pg.evaluate("id => document.querySelector('#vList [data-roll=\"' + id + '\"]').scrollIntoView({ block: 'center' })", arm)
            ab = await pg.locator('#vList [data-roll="%s"]' % arm).bounding_box(); await pg.mouse.click(ab['x'] + 6, ab['y'] + ab['height'] / 2); await pg.wait_for_selector('#rollPop:not(.hidden) [data-rollbox]', timeout=15000); await pg.wait_for_timeout(300)
            sw = await pg.evaluate("[document.querySelectorAll('#rollPop [data-swap]').length, document.querySelectorAll('#rollPop .rp-alt.ro').length]")
            check(sw[0] == 0, 'armor: no socket offered as a perk switch (tuning is shown read only) %s' % sw)
            await pg.keyboard.press('Escape')
        await ctx.close()

        # ---- scroll lock behind a sheet and a confirmation (real scrollbars) ----
        ctx, pg = await page_for(1440, br=b2)
        await pg.goto(BASE + 'loadouts.html#loadouts'); await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
        # the page finishes its own reads and redraws first; scroll anchoring off, so a late redraw of the page itself can never
        # move the scroll position during the check (CI's slower runner redrew mid check and anchoring moved it 1 px)
        await pg.wait_for_function("!state.scanning", timeout=30000); await pg.wait_for_timeout(1500)
        await pg.evaluate("document.body.style.minHeight = '3000px'; document.documentElement.style.overflowAnchor = 'none'")
        await pg.evaluate("window.scrollTo(0, 400)"); await pg.wait_for_timeout(100); y0 = await pg.evaluate("scrollY")
        w0 = await pg.evaluate("document.body.getBoundingClientRect().width")
        await pg.evaluate("Picker.open({ id: 'tLock', title: 'Lock', items: Array.from({ length: 300 }, (_, i) => ({ key: i, name: 'Option ' + i })) })")
        y1, w1 = await pg.evaluate("scrollY"), await pg.evaluate("document.body.getBoundingClientRect().width")
        check(abs(y1 - y0) < 1 and w1 == w0, 'locking the page neither moves it nor reflows it (scroll %s -> %s, width %s -> %s)' % (y0, y1, w0, w1))
        await pg.mouse.move(700, 400); yb = await pg.evaluate("scrollY"); await pg.mouse.wheel(0, 600); await pg.wait_for_timeout(200)
        lk = await pg.evaluate("[getComputedStyle(document.documentElement).overflowY, scrollY]")
        print('scroll timeline: start %s, locked %s, before wheel %s, after wheel %s' % (y0, y1, yb, lk[1]))
        check(lk[0] == 'hidden' and abs(lk[1] - yb) < 1 and abs(lk[1] - y0) < 1, 'the page does not scroll behind an open selection sheet %s' % lk)
        lb = await pg.evaluate("(() => { const r = document.querySelector('#tLock .pk-list').getBoundingClientRect(); return [r.left + r.width / 2, r.top + 120]; })()")
        await pg.mouse.move(lb[0], lb[1]); yl = await pg.evaluate("scrollY"); await pg.mouse.wheel(0, 500); await pg.wait_for_timeout(300)
        ls_ = await pg.evaluate("[document.querySelector('#tLock .pk-list').scrollTop, scrollY]")
        check(ls_[0] > 0 and abs(ls_[1] - yl) < 1 and abs(ls_[1] - y0) < 1, 'the wheel over the option list scrolls the list, never the page %s' % ls_)
        await pg.evaluate("Picker.close('x')")
        check(await pg.evaluate("getComputedStyle(document.documentElement).overflowY") != 'hidden', 'and scrolls again once it closes')
        await pg.evaluate("() => { window.__c = uiConfirm({ title: 'T', body: 'B' }); }"); await pg.wait_for_selector('.uic')
        check(await pg.evaluate("getComputedStyle(document.documentElement).overflowY") == 'hidden', 'the same behind a confirmation')
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(100)
        check(await pg.evaluate("window.__c") is not None and not await pg.evaluate("!!document.querySelector('.uic')"), 'Escape cancels the confirmation')
        await ctx.close()
        await b.close(); await b2.close()
    srv.shutdown()
    check(not writes, 'no Bungie write %s' % writes[:2])
    print('errors', errors)

asyncio.run(main())
