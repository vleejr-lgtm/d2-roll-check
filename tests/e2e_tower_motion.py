# Tower map glow animation and pin placement, with FIXTURE data injected into the page (not live Bungie data).
# Proves the pulse really runs (computed animation name and play state, plus halo / ring transform and opacity changing
# across sampled frames), that neutral, unknown, away and stale pins never pulse, that amber is the app's own softer
# pulse without rays, the reduced motion fallback and the Glow animation setting, no layout shift while pulsing, the
# animation not restarting on a refresh, pins anchored to their map percent at every zoom and pan on desktop and mobile,
# Xûr in the Bazaar, and the landing zone drawn as a non vendor marker. Writes frames and a GIF to tests/out.
import asyncio, io, os
from playwright.async_api import async_playwright
import sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only
import _paths
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
OUT = _paths.out('out') + '/'
os.makedirs(OUT, exist_ok=True)   # its own folder: it used to be there only when another test had made it
ZAV, SHX, RAH, BAN, ADA, XUR = 69482069, 3603221665, 2255782930, 672118013, 350061650, 2190858386
SETUP = r"""
(() => {
  const RAH = 2255782930, ZAV = 69482069, SHX = 3603221665, BAN = 672118013, ADA = 350061650, XUR = 2190858386;
  const GLIM = 3159615086, XC = 106, VENG = 101, COIN = 800069450;
  state.defs = { [GLIM]: { n: 'Glimmer' }, [XC]: { n: 'Exotic Cipher' }, [VENG]: { n: 'Vanguard Engram' }, [COIN]: { n: 'Strange Coin' }, 900: { n: 'Pulse', t: 'Pulse Rifle', it: 3 }, 901: { n: 'Exotic Gun', t: 'Hand Cannon', it: 3 } };
  const sale = (h, costs, x) => Object.assign({ itemHash: h, costs: costs.map(([c, q]) => ({ itemHash: c, quantity: q })), saleStatus: 0, augments: 0 }, x || {});
  const V = (vh, name, sales, o) => Object.assign({ vh, name, def: { failureStrings: [] }, vc: { enabled: true }, sales: Object.fromEntries(sales.map((s, i) => [i, s])), catOf: {}, salesKnown: true, mapIcon: '', visible: true }, o || {});
  const raw = [V(RAH, 'Master Rahool', [sale(901, [[XC, 1], [GLIM, 100000]])]),
    V(ZAV, 'Commander Zavala', [sale(900, [[VENG, 1]])], { vc: { enabled: true, progression: { level: 9, progressionHash: 11, rewardItemStates: [10] } } }),   // a rank reward to claim: confirmed
    V(SHX, 'Lord Shaxx', [sale(900, [], { augments: 8 })]),
    V(BAN, 'Banshee-44', [sale(900, [[GLIM, 10]])]),
    V(ADA, 'Ada-1', [], { noSales: true }),
    V(XUR, 'Xûr', [sale(901, [[COIN, 3]])])];
  const have = { [GLIM]: 5000, [XC]: 1, [VENG]: 2, [COIN]: 0 };
  state.bal = { have, src: {}, lookup: true };
  // a fixed Wednesday: Xûr is away, so the absent state is drawn too
  state.tower = TI.buildTower(raw, { nameOf, have, now: Date.UTC(2026, 11, 2, 12) });
  state.cid = 'c1'; state.chars = [{ id: 'c1', name: 'Warlock' }];
  state.vend = state.tower.vendors.map(v => adapt(v, 'c1'));
  state.lastScan = Date.now(); state.stale = false;
  render();
  return state.vend.map(v => v.name + ':' + v.state);
})()
"""
# samples computed opacity and transform of one layer over ~1.3 s (one sample per ~110 ms, on animation frames)
SAMPLE = r"""async ([vh, layer]) => {
  const el = document.querySelector('.twpin[data-vh="' + vh + '"] .' + layer), pin = el.closest('.twpin'), im = pin.querySelector('img, .ini');
  const out = [], rects = new Set(), irects = new Set(), sh = new Set();
  const t0 = performance.now();
  while (performance.now() - t0 < 1300){
    await new Promise(r => setTimeout(() => requestAnimationFrame(r), 110));
    const cs = getComputedStyle(el);
    out.push([+(+cs.opacity).toFixed(3), cs.transform]);
    const r = pin.getBoundingClientRect(), i = im.getBoundingClientRect();
    rects.add([r.left, r.top, r.width, r.height].map(n => n.toFixed(2)).join(',')); irects.add([i.left, i.top, i.width, i.height].map(n => n.toFixed(2)).join(','));
    sh.add(document.documentElement.scrollHeight + 'x' + document.documentElement.scrollWidth);
  }
  const cs = getComputedStyle(el);
  return { name: cs.animationName, play: cs.animationPlayState, dur: cs.animationDuration, frames: out, pinRects: rects.size, iconRects: irects.size, page: sh.size };
}"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        async def page(w, h, motion='no-preference'):
            pg = await b.new_page(viewport={'width': w, 'height': h}, reduced_motion=motion)
            await pg.route('**/*', local_only)
            errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.add_init_script("try { localStorage.removeItem('towerMotion'); localStorage.removeItem('towerPos'); } catch (e) {}")
            await pg.goto(_paths.file_uri('tower.html')); await pg.wait_for_timeout(400)
            print('fixture:', await pg.evaluate(SETUP)); await pg.wait_for_timeout(500)
            return pg, errs
        pg, errs = await page(1600, 1000)
        check(await pg.evaluate("twMap.classList.contains('motion')"), 'motion allowed: the map carries .motion')
        # 0. the page stylesheet is well formed: no rule nested by an unclosed brace (that silently dropped the
        # keyframes before), every glow keyframe exists at the top level, page rules keep their explicit :root prefix
        sheet = await pg.evaluate("""() => { const s = [...document.styleSheets].find(x => !x.href); const rules = [...s.cssRules];
          const nested = rules.filter(r => r instanceof CSSStyleRule && r.cssRules && r.cssRules.length).length;
          const kf = rules.filter(r => r instanceof CSSKeyframesRule).map(r => r.name);
          const style = rules.filter(r => r instanceof CSSStyleRule);
          const unprefixed = style.filter(r => r.selectorText !== ':root' && r.selectorText.split(',').some(x => !x.trim().startsWith(':root '))).map(r => r.selectorText);
          return [nested, kf.sort(), unprefixed.slice(0, 5)]; }""")
        check(sheet[0] == 0, 'page stylesheet: no rule nested by an unclosed brace')
        check(sheet[1] == sorted(['twbreathe', 'twrays', 'twripple', 'twbreathe-soft', 'twripple-soft']), 'every glow keyframe exists at the top level %s' % sheet[1])
        check(not sheet[2], 'page rules keep the explicit :root prefix that outranks theme.css %s' % sheet[2])
        # 1. the pulse really runs: green (Zavala) and cyan (Shaxx), every layer
        for vh, label in ((ZAV, 'green'), (SHX, 'cyan')):
            for layer, kf in (('halo', 'twbreathe'), ('ray', 'twrays'), ('ring', 'twripple')):
                s = await pg.evaluate(SAMPLE, [vh, layer])
                ops = [f[0] for f in s['frames']]; tfs = set(f[1] for f in s['frames'])
                check(s['name'] == kf and s['play'] == 'running', '%s %s: animation %s running (%s, %s)' % (label, layer, kf, s['name'], s['play']))
                check(max(ops) - min(ops) > .2 and len(tfs) >= 4, '%s %s: opacity and transform change across frames (opacity %.2f..%.2f, %d transforms)' % (label, layer, min(ops), max(ops), len(tfs)))
                if layer == 'halo':
                    check(s['pinRects'] == 1 and s['iconRects'] == 1 and s['page'] == 1, '%s: icon and pin box never move while pulsing, page size steady (no layout shift)' % label)
        dur = await pg.eval_on_selector('.twpin[data-vh="%d"] .halo' % ZAV, 'e => parseFloat(getComputedStyle(e).animationDuration)')
        check(1.8 <= dur <= 2.5, 'Director cycle between 1.8 and 2.5 s (%ss)' % dur)
        # app advisory (Rahool: cipher held, decoding blocked): the page's own note, never a pulse or a glow (Task 03B)
        s = await pg.evaluate(SAMPLE, [RAH, 'halo']); ops = [f[0] for f in s['frames']]
        check(s['name'] == 'none' and max(ops) == 0, 'advisory (Rahool): no halo and no animation (%s, max opacity %.2f)' % (s['name'], max(ops)))
        lay = await pg.eval_on_selector_all('.twpin[data-vh="%d"] .ray, .twpin[data-vh="%d"] .ring' % (RAH, RAH), 'e => e.map(x => [getComputedStyle(x).animationName, +getComputedStyle(x).opacity])')
        check(lay == [['none', 0], ['none', 0]], 'advisory has no rays and no ring, so it never looks like a game notification %s' % lay)
        gly = await pg.evaluate("getComputedStyle(document.querySelector('.twpin[data-vh=\"%d\"] .gly')).display" % RAH)
        check(gly != 'none', 'advisory shows only the small static badge (%s)' % gly)
        leg = await pg.inner_text('.twlegend')
        check('not a game glow' in leg and 'App advisory' in leg and 'Notification (inferred)' in leg and 'Landing zone' in leg, 'legend: confirmed, inferred, app advisory (not a game glow), landing zone')
        # 2. no pulse on neutral, unknown, away
        for vh, label in ((BAN, 'neutral'), (ADA, 'unknown'), (XUR, 'away')):
            names = await pg.eval_on_selector_all('.twpin[data-vh="%d"] .halo, .twpin[data-vh="%d"] .ray, .twpin[data-vh="%d"] .ring' % (vh, vh, vh), 'e => e.map(x => getComputedStyle(x).animationName)')
            check(names == ['none'] * 3, '%s pin never pulses %s' % (label, names))
        check(await pg.evaluate('drawnIndicator(%d)' % ADA) == 'unknown', 'unknown is the static dashed marker')
        # 3. a refresh doesn't restart the animation (pins updated in place, animation clock keeps going)
        t1 = await pg.eval_on_selector('.twpin[data-vh="%d"] .halo' % ZAV, 'e => e.getAnimations()[0].currentTime')
        await pg.wait_for_timeout(300)
        await pg.evaluate("state.vend = state.tower.vendors.map(v => adapt(v, 'c1')); render()")
        t2 = await pg.eval_on_selector('.twpin[data-vh="%d"] .halo' % ZAV, 'e => e.getAnimations()[0].currentTime')
        check(t2 > t1 + 200, 'refresh with the same state: animation continues (%.0f → %.0f ms)' % (t1, t2))
        # 4. frames for a screen capture (static screenshots alone don't prove a pulse)
        try:
            from PIL import Image
            box = await pg.eval_on_selector('.twpin[data-vh="%d"]' % ZAV, 'e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }')
            cx, cy, r = box[0] + box[2] / 2, box[1] + box[3] / 2, max(box[2], box[3]) * 1.6
            frames = []
            for i in range(12):
                png = await pg.screenshot(clip={'x': cx - r, 'y': cy - r, 'width': 2 * r, 'height': 2 * r}, animations='allow')
                frames.append(Image.open(io.BytesIO(png)).convert('RGB').resize((240, 240))); await pg.wait_for_timeout(180)
            frames[0].save(OUT + 'tower_pulse.gif', save_all=True, append_images=frames[1:], duration=180, loop=0)
            diffs = len(set(f.tobytes() for f in frames))
            check(diffs >= 4, 'captured frames differ: the pulse is visible in pixels (%d distinct of 12), saved tower_pulse.gif' % diffs)
        except ImportError: print('Pillow missing: no GIF')
        # 5. stale: nothing moves
        await pg.evaluate('state.stale = true; render()'); await pg.wait_for_timeout(200)
        names = await pg.eval_on_selector_all('.twpin.stale .halo, .twpin.stale .ray, .twpin.stale .ring', 'e => [...new Set(e.map(x => getComputedStyle(x).animationName))]')
        check(names == ['none'], 'stale: no pin pulses %s' % names)
        await pg.evaluate('state.stale = false; render()')
        # 6. Glow animation setting
        await pg.select_option('#twMotion', 'off'); await pg.wait_for_timeout(100)
        check(await pg.eval_on_selector('.twpin[data-vh="%d"] .halo' % ZAV, 'e => getComputedStyle(e).animationName') == 'none' and await pg.evaluate('drawnIndicator(%d)' % ZAV) == 'green', 'Glow animation Off: static, still drawn green')
        await pg.select_option('#twMotion', 'auto')
        # 7. placement: pin centre = map box + its percent, at zoom 1, zoomed and panned
        async def anchors(pgx, label):
            res = await pgx.evaluate("""() => state.vend.map((v, i) => { const p = document.querySelector('.twpin[data-vh="' + v.vh + '"]'), m = twMap.getBoundingClientRect(), r = p.getBoundingClientRect(), [x, y] = posOf(v, i);
              return Math.max(Math.abs(r.left + r.width / 2 - (m.left + x / 100 * m.width)), Math.abs(r.top + r.height / 2 - (m.top + y / 100 * m.height))); })""")
            check(max(res) < 1.01, '%s: every pin centred on its map percent (max off %.2f px)' % (label, max(res)))
        await anchors(pg, 'desktop zoom 1')
        await pg.click('#twZoomIn'); await pg.click('#twZoomIn'); await pg.wait_for_timeout(150)
        await pg.evaluate('twView.scrollLeft += 137; twView.scrollTop += 61'); await pg.wait_for_timeout(100)
        await anchors(pg, 'desktop zoomed and panned')
        await pg.click('#twZoomReset'); await pg.wait_for_timeout(150)
        # the glow isn't clipped by the map view at zoom 1
        clip = await pg.evaluate("""() => { const v = twView.getBoundingClientRect(); return [...document.querySelectorAll('.twpin.st-action .halo, .twpin.st-new .halo, .twpin.st-block .halo')].every(h => { const r = h.getBoundingClientRect(); return r.left >= v.left && r.right <= v.right && r.top >= v.top && r.bottom <= v.bottom; }); }""")
        check(clip, 'lit halos sit fully inside the map view (not clipped)')
        # Xûr in the Bazaar; landing zone marker
        xz = await pg.evaluate("(() => { const v = state.vend.find(x => x.key === 'xur'); return TI.inZone(posOf(v, 0), 'bazaar'); })()")
        check(xz, 'Xûr pin drawn in the Bazaar')
        lz = await pg.evaluate("(() => { const m = document.querySelector('.twmark[data-mark=\"courtyard-lz\"]'), r = m.getBoundingClientRect(), b = twMap.getBoundingClientRect(); return [!m.closest('.twpin'), !twList.textContent.includes('landing'), Math.abs(r.left + r.width / 2 - (b.left + .5236 * b.width)) < 1.5, m.getAttribute('aria-label'), r.width < 30 && r.height < 30]; })()")
        check(lz[0] and lz[1] and lz[2] and 'landing' in lz[3] and lz[4], 'landing zone: non vendor marker at its map spot, not in the vendor list %s' % lz)
        await pg.screenshot(path=OUT + 'tower_motion_desktop.png')
        check(not errs, 'no page errors %s' % errs[:2])
        await pg.close()
        # 8. reduced motion: static but clearly lit, a note, and On overrides it
        pr, errs = await page(1600, 1000, 'reduce')
        names = await pr.eval_on_selector_all('.twpin .halo, .twpin .ray, .twpin .ring', 'e => [...new Set(e.map(x => getComputedStyle(x).animationName))]')
        op = await pr.eval_on_selector('.twpin[data-vh="%d"] .halo' % ZAV, 'e => +getComputedStyle(e).opacity')
        check(names == ['none'] and op >= .8 and await pr.evaluate('drawnIndicator(%d)' % ZAV) == 'green', 'reduced motion: nothing moves, green still clearly lit (halo %.2f)' % op)
        check(await pr.is_visible('#twMotionNote'), 'reduced motion: the page says why the glows are still')
        await pr.select_option('#twMotion', 'on'); await pr.wait_for_timeout(100)
        s = await pr.evaluate(SAMPLE, [ZAV, 'ring'])
        check(s['name'] == 'twripple' and s['play'] == 'running', 'Glow animation On overrides the system setting (%s)' % s['name'])
        check(await pr.evaluate("localStorage.getItem('towerMotion')") == 'on', 'choice saved in localStorage towerMotion')
        check(not errs, 'reduced motion: no page errors %s' % errs[:2])
        await pr.close()
        # 9. mobile: anchors at the default mobile zoom and after a pan, pulse running, no sideways overflow
        m, errs = await page(390, 844)
        await anchors(m, 'mobile default zoom')
        await m.evaluate('twView.scrollLeft += 90; twView.scrollTop += 40'); await m.wait_for_timeout(100)
        await anchors(m, 'mobile panned')
        s = await m.evaluate(SAMPLE, [ZAV, 'halo'])
        check(s['name'] == 'twbreathe' and s['pinRects'] == 1, 'mobile: pulse running, pin steady')
        check(await m.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'mobile: no sideways page overflow')
        await m.screenshot(path=OUT + 'tower_motion_mobile.png')
        check(not errs, 'mobile: no page errors %s' % errs[:2])
        await b.close()
    print('errors', errors)
asyncio.run(main())
