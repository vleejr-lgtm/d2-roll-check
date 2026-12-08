"""05L owner acceptance (section 7): the in-game loadout slot menu must be visible and clickable, not only readable.
Opens the menu of every slot (the first column included) with the sidebar expanded and collapsed, the Activity panel
pinned, a narrow desktop window and a phone, and asserts real geometry: the menu lies inside the content area (right of
the sidebar, left of the pinned panel, inside the window) and every item's centre is hit by that item
(document.elementFromPoint), so nothing covers a label. Fixture and fake Bungie are the ones of e2e_game_loadouts.py.
No live request, no write. Screenshots tests/out/menu_*.png."""
import asyncio, os, sys
import _paths
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
# reuses e2e_game_loadouts.py's fixture/mock setup verbatim, up to (not including) its own OUT= line --
# the literal text here must match that file's line exactly, see the comment there
_src = open(os.path.join(HERE, 'e2e_game_loadouts.py'), encoding='utf-8').read().split("OUT = _paths.OUT + '/'")[0]
exec(compile(_src, 'e2e_game_loadouts_prefix', 'exec'))
OUT = _paths.OUT + '/'

GEOM = r"""() => {
  const m = document.querySelector('#loGameMenu'); if (!m) return null;
  const r = m.getBoundingClientRect(), cs = getComputedStyle(document.body);
  const sb = document.querySelector('.sidenav');
  const side = sb ? sb.getBoundingClientRect().right : parseFloat(cs.paddingLeft) || 0;
  const pin = document.body.classList.contains('streampinned') ? document.querySelector('#stream').getBoundingClientRect().left : innerWidth;
  const items = [...m.querySelectorAll('.gm-i')].map(el => { if (m.scrollHeight > m.clientHeight + 1) el.scrollIntoView({ block: 'nearest' }); const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
    const hit = document.elementFromPoint(x, y); return { id: el.dataset.gact, ok: !!hit && (hit === el || el.contains(hit)), inView: b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight }; });
  const lab = [...m.querySelectorAll('.gm-i')].map(el => { const b = el.getBoundingClientRect(); return b.left; });
  return { sh: m.scrollHeight, ch: m.clientHeight, left: r.left, right: r.right, top: r.top, bottom: r.bottom, side, pin, vw: innerWidth, vh: innerHeight, items };
}"""

async def main():
    srv, BASE = localserver.start(os.environ.get('GAMELO_ROOT') or _paths.REPO)
    URL = BASE + 'loadouts.html'
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        states = [
            ('expanded', 1440, 900, {}, False), ('collapsed', 1440, 900, {'navCollapsed': '1'}, False),
            ('pinned', 1600, 900, {'streamPinned': '1'}, True), ('narrow', 1100, 800, {}, False),
            ('narrow-pinned', 1100, 800, {'streamPinned': '1'}, True), ('tablet', 900, 800, {}, False), ('phone', 390, 844, {}, False)]
        for name, w, h, extra, pinned in states:
            ctx = await b.new_context(viewport={'width': w, 'height': h})
            await ctx.route('**/*', route)
            pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
            await pg.goto(URL)
            await pg.evaluate("(x) => { localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('applyPerks','0'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'})); for (const k in x) localStorage.setItem(k, x[k]); }", extra)
            await pg.goto(URL); await pg.wait_for_selector('#loGame .gslot', timeout=20000); await pg.wait_for_timeout(600)
            if pinned: check(await pg.evaluate("document.body.classList.contains('streampinned')"), '%s: the Activity panel is pinned' % name)
            every = await pg.eval_on_selector_all('#loGame [data-gmenu]', 'e => e.map(x => x.dataset.gmenu)')
            bad = []
            for i in every:
                await pg.click('#loGame [data-gmenu="%s"]' % i); await pg.wait_for_selector('#loGameMenu'); await pg.wait_for_timeout(120)
                g = await pg.evaluate(GEOM)
                why = []
                if g['left'] < g['side'] - 0.5: why.append('under the sidebar (left %.0f, sidebar edge %.0f)' % (g['left'], g['side']))
                if g['right'] > g['pin'] + 0.5: why.append('under the pinned panel (right %.0f, panel %.0f)' % (g['right'], g['pin']))
                if g['right'] > g['vw'] + 0.5 or g['left'] < -0.5: why.append('outside the window')
                if g['top'] < 0 or g['bottom'] > g['vh'] + 0.5: why.append('cut off vertically (%.0f to %.0f of %d)' % (g['top'], g['bottom'], g['vh']))
                if g['sh'] > g['ch'] + 1 and g['ch'] < 300: why.append('scrolls inside a menu only %d px tall' % g['ch'])
                miss = [x['id'] for x in g['items'] if not x['ok']]
                if miss: why.append('covered items %s' % miss)
                if why: bad.append((i, why))
                if name in ('expanded', 'pinned', 'phone') and i == every[0]: await pg.screenshot(path=OUT + 'menu_%s_first.png' % name)
                await pg.keyboard.press('Escape'); await pg.wait_for_timeout(60)
            check(len(every) >= 3 and not bad, '%s (%dx%d): every slot menu is fully visible and clickable %s' % (name, w, h, bad[:2]))
            check(not perr, '%s: no page errors %s' % (name, perr[:2]))
            await ctx.close()
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
