"""Task 05H: the compact Armor Optimizer controls (optimizerview.js, picker.js). Fixtures only (tests/applylo_world.py),
page from a real http origin, no live request leaves the browser, no mutation.
Covers: one dual-handle track per stat (independent minimum and maximum, the nearer thumb moves, the minimum never passes
the maximum, coincident thumbs both reachable, pointer cancel keeps the shown value, one search per completed change,
no redraw under the pointer), the fixed marker at 100 on all six tracks with one shared legend (no snapping, defaults
and calculations unchanged), keyboard values on a thumb, segmented Exotic / Masterwork / Tuning controls (radio groups,
arrow keys) producing the same settings and engine request as the native selects they mirror, the visual exotic picker
(grouped by slot, search, Escape and focus restore, any copy / exact copy pinned), Clear all / Reset defaults in the
settings toolbar, active constraint chips on folded sections, Bungie stat icons loaded from a real fixture image, no
network request from local selections, phone width and touch."""
import json, asyncio, os, sys, struct, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright

def png(rgb, n=16):
    raw = b''.join(b'\x00' + bytes(rgb) * n for _ in range(n))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', n, n, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
ICON = png((226, 183, 75))
STATE = {'reqs': [], 'comps': [], 'profiles': 0}

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        perr = []
        async def page_for(vw, vh=1000, touch=False):
            ctx = await b.new_context(viewport={'width': vw, 'height': vh}, has_touch=touch)
            await ctx.route('**/*', make_route(STATE))
            async def statdef(rt):
                h = int(rt.request.url.rstrip('/').split('/')[-1])
                await rt.fulfill(body=json.dumps({"ErrorCode": 1, "Response": {"hash": h, "displayProperties": {"name": {v: k for k, v in STATH.items()}.get(h, 'Power'), "icon": "/common/destiny2_content/icons/stat_%d.png" % h}}}), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
            await ctx.route('**/Manifest/DestinyStatDefinition/**', statdef)
            await ctx.route('**/icons/stat_*.png', lambda rt: asyncio.ensure_future(rt.fulfill(body=ICON, headers={'content-type': 'image/png'})))
            pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e))); pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
            await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
            await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
            await pg.evaluate("location.hash = '#optimizer'"); await pg.wait_for_selector('#opGo', timeout=30000)
            await pg.evaluate("(() => { window.__runs = 0; const r = ArmorOptimizer.run; ArmorOptimizer.run = function(){ window.__runs++; return r.apply(this, arguments); }; })()")
            await pg.wait_for_function("!OptView.busy()", timeout=40000); await pg.wait_for_timeout(900); await pg.wait_for_function("!OptView.busy()", timeout=40000)
            return ctx, pg
        runs = lambda pg: pg.evaluate("window.__runs")
        st = lambda pg, k: pg.evaluate("k => OptView.settings().stats[k]", k)
        async def idle(pg, ms=900): await pg.wait_for_timeout(ms); await pg.wait_for_function("!OptView.busy()", timeout=40000)
        async def track(pg, k):
            await pg.locator('[data-opdual="%s"]' % k).scroll_into_view_if_needed()
            return await pg.evaluate("k => { const r = document.querySelector('[data-opdual=\"' + k + '\"]').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }", k)
        xof = lambda t, v: t['x'] + 8 + (t['w'] - 16) * v / 200

        ctx, pg = await page_for(1440)
        # ---- 100 marker and one legend ----
        mk = await pg.evaluate('''(() => { const out = []; for (const d of document.querySelectorAll('#opStats .op-dual')){ const r = d.getBoundingClientRect(), m = d.querySelector('.op-mid'), mr = m.getBoundingClientRect(), cs = getComputedStyle(m);
            out.push({ off: Math.abs((mr.left + 1) - (r.left + 8 + (r.width - 16) / 2)), label: getComputedStyle(m, '::after').content, pe: cs.pointerEvents, hidden: m.getAttribute('aria-hidden') }); } return out; })()''')
        check(len(mk) == 6 and all(m['off'] <= 1.5 for m in mk), 'a fixed marker at 100 on all six stat tracks, at the middle of the 0 to 200 range %s' % [round(m['off'], 2) for m in mk])
        check(all(m['label'] == '"100"' and m['pe'] == 'none' and m['hidden'] == 'true' for m in mk), 'each marker carries a subtle 100 label, is not interactive and is decorative for screen readers')
        leg = await pg.evaluate("[document.querySelectorAll('#opMidNote').length, (document.getElementById('opMidNote') || {}).textContent || '', document.querySelectorAll('#opStats .op-st').length, [...document.querySelectorAll('#opStats .op-st')].filter(r => /breakpoint/i.test(r.textContent)).length]")
        check(leg[0] == 1 and 'Armor 3.0 breakpoint' in leg[1] and 'primary' in leg[1] and 'enhanced' in leg[1] and leg[3] == 0, 'one shared legend explains 100 (Armor 3.0 breakpoint, primary vs enhanced); no row repeats it %s' % leg[:2])
        d0 = await pg.evaluate("JSON.stringify(BuildOpt.defaults ? BuildOpt.defaults(2) : BuildOpt.normalizeSettings({ cls: 2 }))")
        check(all(v['min'] == 0 and v['max'] == 200 for v in json.loads(d0)['stats'].values()), 'default targets unchanged (0 to 200)')

        # ---- stat icons (Bungie's, a real image, decoded) ----
        ic = await pg.evaluate("[...document.querySelectorAll('#opStats img.op-si')].map(i => [i.naturalWidth, i.complete, i.alt])")
        check(len(ic) == 6 and all(i[0] == 16 and i[1] and i[2] == '' for i in ic), 'official stat icons on all six rows, loaded from a real fixture image (not a blank placeholder) %s' % ic)

        # ---- pointer: nearer thumb, one search on release, no redraw under the pointer ----
        n0 = await runs(pg); t = await track(pg, 'Super')
        await pg.evaluate("window.__node = document.querySelector('[data-oprmin=\"Super\"]')")
        await pg.mouse.move(xof(t, 2), t['y'] + 14); await pg.mouse.down()
        for i in range(1, 9):
            await pg.mouse.move(xof(t, 2 + i * 10), t['y'] + 14 + (i % 3) * 5); await pg.wait_for_timeout(30)
            if i == 4: await pg.evaluate("OptView.draw()")   # a finished search would redraw the panel now
        mid = await pg.evaluate("[window.__node.isConnected, window.__runs, document.querySelector('[data-oprmin=\"Super\"]').value, document.getElementById('opMinSuper').value]")
        await pg.mouse.up(); await idle(pg)
        s1 = await st(pg, 'Super')
        check(mid[0] and mid[1] == n0 and mid[2] == mid[3] and int(mid[2]) > 0, 'drag near the minimum moves the minimum; field follows; no redraw and no search while held %s' % mid)
        check(s1['min'] == 80 and s1['max'] == 200 and await runs(pg) == n0 + 1, 'value committed on release, maximum untouched, one search (%s, %d runs)' % (s1, await runs(pg) - n0))
        n1 = await runs(pg); t = await track(pg, 'Super')
        await pg.mouse.move(xof(t, 198), t['y'] + 14); await pg.mouse.down(); await pg.mouse.move(xof(t, 150), t['y'] + 14, steps=6); await pg.mouse.up(); await idle(pg)
        s2 = await st(pg, 'Super')
        check(s2['max'] == 150 and s2['min'] == 80 and await runs(pg) == n1 + 1, 'drag near the maximum moves the maximum only (%s)' % s2)
        t = await track(pg, 'Super')
        await pg.mouse.move(xof(t, 80), t['y'] + 14); await pg.mouse.down(); await pg.mouse.move(xof(t, 190), t['y'] + 14, steps=8)
        live = await pg.evaluate("[+document.querySelector('[data-oprmin=\"Super\"]').value, +document.querySelector('[data-oprmax=\"Super\"]').value]")
        await pg.mouse.up(); await idle(pg)
        s3 = await st(pg, 'Super')
        check(live[0] <= live[1] and s3['min'] <= s3['max'] and s3['min'] == 190, 'the minimum never passes the maximum: the maximum is pushed (%s, live %s)' % (s3, live))
        # coincident thumbs (both 120): a press left of them moves the minimum, right of them the maximum
        for k, v in (('opMinClass', '120'), ('opMaxClass', '120')):
            await pg.fill('#' + k, v); await pg.press('#' + k, 'Enter'); await pg.wait_for_timeout(150)
        await idle(pg); t = await track(pg, 'Class')
        await pg.mouse.move(xof(t, 120), t['y'] + 14); await pg.mouse.down(); await pg.mouse.move(xof(t, 60), t['y'] + 14, steps=6); await pg.mouse.up(); await idle(pg)
        c1 = await st(pg, 'Class'); t = await track(pg, 'Class')
        await pg.mouse.move(xof(t, 120), t['y'] + 14); await pg.mouse.down(); await pg.mouse.move(xof(t, 170), t['y'] + 14, steps=6); await pg.mouse.up(); await idle(pg)
        c2 = await st(pg, 'Class')
        check(c1['min'] == 60 and c1['max'] == 120 and c2['max'] == 170 and c2['min'] == 60, 'coincident thumbs: both stay reachable (%s then %s)' % (c1, c2))
        # pointer cancel mid drag: the shown value is the value kept, one search
        n2 = await runs(pg); t = await track(pg, 'Melee')
        await pg.mouse.move(xof(t, 2), t['y'] + 14); await pg.mouse.down(); await pg.mouse.move(xof(t, 45), t['y'] + 14, steps=5)
        await pg.evaluate("document.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }))"); await pg.mouse.up(); await idle(pg)
        m1 = await st(pg, 'Melee'); shown = await pg.evaluate("+document.querySelector('[data-oprmin=\"Melee\"]').value")
        check(m1['min'] == shown and m1['min'] > 0 and await runs(pg) == n2 + 1, 'pointer cancel keeps the shown value, no stuck control, one search (%s, shown %s)' % (m1, shown))
        check(await pg.evaluate("!OptView.opt().hold"), 'nothing left holding the panel after release or cancel')

        # ---- keyboard on a thumb: no snapping to 100 ----
        n3 = await runs(pg)
        await pg.focus('[data-oprmin="Health"]')
        for _ in range(19): await pg.keyboard.press('ArrowRight')
        await idle(pg, 1200)
        h1 = await st(pg, 'Health')
        check(h1['min'] == 95 and await runs(pg) <= n3 + 2, 'arrow keys move a thumb by 5 and stop at 95: no snapping to the 100 marker (%s, %d searches)' % (h1, await runs(pg) - n3))
        await pg.fill('#opMinHealth', '101'); await pg.press('#opMinHealth', 'Enter'); await idle(pg)
        check((await st(pg, 'Health'))['min'] == 101, 'a typed 101 stays 101 (no snapping)')
        check(await pg.evaluate("OptView.settings().order.join(',')") == 'Weapons,Health,Class,Grenade,Super,Melee', 'thumbs, fields and arrows never reorder the priorities')

        # ---- segmented controls = the native selects they mirror ----
        r0 = len(STATE['reqs'])
        await pg.click('[data-opseg="opMw:assume"]'); await idle(pg)
        a = await pg.evaluate("[document.getElementById('opMw').value, OptView.settings().upgrades.masterwork, document.querySelector('[data-opseg=\"opMw:assume\"]').getAttribute('aria-checked'), document.activeElement && document.activeElement.dataset.opseg]")
        check(a[:3] == ['assume', 'assume', 'true'] and a[3] == 'opMw:assume', 'Masterwork segment: setting, mirror select and checked state agree; focus stays on it %s' % a)
        await pg.keyboard.press('ArrowRight'); await idle(pg)
        check(await pg.evaluate("OptView.settings().upgrades.masterwork") == 'assume-legendary', 'arrow keys move the choice in a segmented control')
        via_seg = await pg.evaluate("JSON.stringify((() => { const r = BuildOpt.toRequest(OptView.settings(), { items: [] }); delete r.items; return r; })())")
        await pg.evaluate("(() => { const e = document.getElementById('opMw'); e.value = 'current'; e.dispatchEvent(new Event('change', { bubbles: true })); })()"); await idle(pg)
        await pg.evaluate("(() => { const e = document.getElementById('opMw'); e.value = 'assume-legendary'; e.dispatchEvent(new Event('change', { bubbles: true })); })()"); await idle(pg)
        via_sel = await pg.evaluate("JSON.stringify((() => { const r = BuildOpt.toRequest(OptView.settings(), { items: [] }); delete r.items; return r; })())")
        check(via_seg == via_sel, 'the same choice through the segment or the native select gives the same engine request')
        await pg.click('[data-opseg="opTune:optimize"]'); await idle(pg)
        check(await pg.evaluate("OptView.settings().upgrades.tuning") == 'optimize' and 'Optimize tuning' in await pg.inner_text('[data-opsec="exo"] > summary'), 'Tuning segment set; the folded header lists the active constraint')
        req = await pg.evaluate("(() => { const r = BuildOpt.toRequest(BuildOpt.normalizeSettings({ cls: 2 }), { items: [] }); return { keys: Object.keys(r.exotic), perks: 'requirePerks' in r }; })()")
        check(req['keys'] == ['mode', 'hash'] and not req['perks'], 'default settings reach the engine exactly as before 05H (no perk pair key) %s' % req)

        # ---- exotic: modes and the visual picker ----
        await pg.click('[data-opexm="none"]'); await idle(pg)
        check(await pg.evaluate("OptView.settings().exotic.mode") == 'none' and await pg.evaluate("document.getElementById('opExo').value") == 'none', 'No Exotic segment')
        await pg.click('[data-opexpick]'); await pg.wait_for_selector('#opExoSheet .pk-o')
        ex = await pg.evaluate("[...document.querySelectorAll('#opExoSheet .pk-o')].map(o => o.querySelector('b').textContent)")
        grp = await pg.evaluate("[...document.querySelectorAll('#opExoSheet .pk-g')].map(g => g.textContent)")
        foc = await pg.evaluate("document.activeElement && document.activeElement.id")
        check(len(ex) == 3 and all('Warlock' in x for x in ex) and grp == ['Helmet', 'Arms', 'Chest'], 'picker: the class\'s exotics with icons, grouped by slot %s %s' % (ex, grp))
        check(foc == 'opExoQ', 'the search field has focus when the sheet opens')
        await pg.fill('#opExoQ', 'chest'); await pg.wait_for_timeout(100)
        check(await pg.locator('#opExoSheet .pk-o').count() == 1, 'search filters by name, slot or perk')
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(100)
        back = await pg.evaluate("[!!document.getElementById('opExoSheet'), document.activeElement && document.activeElement.hasAttribute('data-opexpick'), OptView.settings().exotic.mode]")
        check(back == [False, True, 'none'], 'Escape closes without a change and returns focus to the button that opened it %s' % back)
        await pg.click('[data-opexpick]'); await pg.wait_for_selector('#opExoSheet .pk-o')
        await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('ArrowDown'); kf = await pg.evaluate("document.activeElement && document.activeElement.textContent")
        await pg.keyboard.press('Enter'); await pg.wait_for_timeout(200)
        stage = await pg.evaluate("[!!document.getElementById('opExoSheet'), [...document.querySelectorAll('#opExoSheet .pk-o b')].map(b => b.textContent)]")
        if stage[0]:   # several copies: any copy, or an exact copy (pinned)
            await pg.click('#opExoSheet [data-pk^="copy:"]'); await idle(pg)
            sx = await pg.evaluate("(() => { const s = OptView.settings(); return { m: s.exotic.mode, h: s.exotic.hash, pin: s.pinned.length } })()")
            check(sx['m'] == 'hash' and sx['pin'] == 1, 'an exact copy chosen: that exotic required and the copy pinned %s' % sx)
        else:
            await idle(pg)
            sx = await pg.evaluate("(() => { const s = OptView.settings(); return { m: s.exotic.mode, h: s.exotic.hash, pin: s.pinned.length } })()")
            check(sx['m'] == 'hash' and sx['h'], 'one copy: the exotic is chosen in one step %s' % sx)
        check(bool(kf), 'arrow keys move through the options and Enter picks')
        card = await pg.inner_text('.op-exsel')
        check(await pg.locator('[data-opexm="hash"], [data-opexpick][aria-checked="true"]').count() == 1 and 'Warlock' in card, 'the chosen exotic shows as a card with Change and clear')
        await pg.click('.op-exsel [data-opexm="optional"]'); await idle(pg)
        check(await pg.evaluate("OptView.settings().exotic.mode") == 'optional' and await pg.locator('.op-exsel').count() == 0, 'clearing the specific exotic goes back to Best Available')

        # ---- set and mod pickers drive the same settings ----
        await pg.click('[data-opsec="up"] > summary'); await pg.click('#opSetPick'); await pg.wait_for_selector('#opSetSheet .pk-o')
        await pg.click('#opSetSheet [data-pk="Fixture Set A:2"]'); await idle(pg)
        check(await pg.evaluate("OptView.settings().sets['Fixture Set A']") == 2, 'set bonus card picked: a 2 piece goal')
        await pg.click('#opModPick'); await pg.wait_for_selector('#opModSheet .pk-o')
        first = await pg.evaluate("document.querySelector('#opModSheet .pk-o:not(.st-locked)').dataset.pk")
        await pg.click('#opModSheet [data-pk="%s"]' % first); await pg.wait_for_timeout(200); await pg.click('#opModSheet [data-pk="%s"]' % first); await pg.wait_for_timeout(200)
        still = await pg.evaluate("!!document.getElementById('opModSheet')")
        await pg.keyboard.press('Escape'); await idle(pg)
        check(still and await pg.evaluate("OptView.settings().requiredMods.filter(h => h === %s).length" % first) == 2, 'mod picker stays open while picking; picking again requires another copy (repeats kept)')
        bad = [u for u in STATE['reqs'][r0:] if '/Profile/' in u or '/Actions/' in u or '/Item/' in u]
        check(not bad, 'no profile, item or action request from any of these local selections (icons and cached definitions only) %s' % bad[:3])
        check(await pg.evaluate("document.querySelector('[data-opsec=up]').open"), 'a picker closing never folds the section it was opened from')

        # ---- toolbar ----
        tb = await pg.evaluate("(() => { const t = document.getElementById('opTools'), c = document.getElementById('opCtl'); return { has: !!t && !!t.querySelector('#opClearAll') && !!t.querySelector('#opReset'), first: c.querySelector('#opTools') === c.querySelector('.op-tools'), top: t.getBoundingClientRect().top - c.getBoundingClientRect().top }; })()")
        check(tb['has'] and tb['top'] < 60, 'Clear all and Reset defaults sit in the settings toolbar at the top of the panel %s' % tb)
        n4 = await runs(pg)
        await pg.click('#opClearAll'); await idle(pg)
        ca = await pg.evaluate("(() => { const s = OptView.settings(); return { stats: Object.values(s.stats).every(x => x.min === 0 && x.max === 200), sets: Object.keys(s.sets).length, mods: s.requiredMods.length, ex: s.exotic.mode } })()")
        check(ca == {'stats': True, 'sets': 0, 'mods': 0, 'ex': 'optional'} and await runs(pg) == n4 + 1, 'Clear all: every stat 0 to 200, no set, mod or exotic requirement, one search %s' % ca)
        await ctx.close()

        # ---- phone width, touch ----
        ctx, pg = await page_for(390, 844, touch=True)
        ov = await pg.evaluate("document.documentElement.scrollWidth - innerWidth")
        check(ov <= 0, 'no horizontal page scroll at 390 px (%d)' % ov)
        t = await track(pg, 'Grenade')
        await pg.touchscreen.tap(xof(t, 60), t['y'] + 14); await idle(pg)
        g = await st(pg, 'Grenade')
        check(g['min'] == 60 and g['max'] == 200, 'a tap on the track moves the nearer thumb on touch (%s)' % g)
        sz = await pg.evaluate("[...document.querySelectorAll('.seg [role=radio]')].map(b => Math.round(b.getBoundingClientRect().height))")
        check(sz and min(sz) >= 40, 'segments are at least 40 px tall on touch %s' % sorted(set(sz)))
        await ctx.close()
        await b.close()
    srv.shutdown()
    check(not perr, 'no page errors %s' % perr[:3])
    print('errors', errors)

asyncio.run(main())
