"""05L acceptance 11: no navigation label is cut off, and every outside link keeps its full accessible name.
Real geometry on the Home page (public, http origin): each sidebar label fits (scrollWidth <= clientWidth) with the
sidebar expanded and in the phone drawer; the two rotation links carry their whole name and say they open a new tab."""
import asyncio, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import localserver
from playwright.async_api import async_playwright
errors = []
def check(c, m):
    print('ok  ' if c else 'FAIL', m)
    if not c: errors.append(m)

PROBE = """() => [...document.querySelectorAll('#sidenav .sn-a')].map(a => { const t = a.querySelector('.sn-t'), r = a.getBoundingClientRect();
  return { k: a.dataset.snk, text: t ? t.textContent.trim() : '', aria: a.getAttribute('aria-label') || '', title: a.getAttribute('title') || '', cut: t ? t.scrollWidth > t.clientWidth + 1 : false,
    ext: a.getAttribute('target') === '_blank', vis: r.width > 0 && r.height > 0, right: r.right, side: document.querySelector('#sidenav').getBoundingClientRect().right }; })"""

async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        for name, w, h, drawer in (('desktop', 1440, 900, False), ('narrow', 1100, 800, False), ('phone', 390, 844, True)):
            ctx = await b.new_context(viewport={'width': w, 'height': h})
            await ctx.route('**/*bungie.net/**', lambda rt: rt.abort())
            pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
            await pg.goto(BASE + 'index.html'); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('navCollapsed','0')")
            await pg.goto(BASE + 'index.html'); await pg.wait_for_selector('#sidenav .sn-a', timeout=20000)
            if drawer:
                await pg.click('#snBurger'); await pg.wait_for_timeout(400)
            rows = [r for r in await pg.evaluate(PROBE) if r['vis']]
            cut = [r['text'] for r in rows if r['cut']]
            check(len(rows) >= 10 and not cut, '%s: no sidebar label is cut off (%d links) %s' % (name, len(rows), cut))
            ext = [r for r in rows if r['ext']]
            names = [r['aria'] for r in ext]
            check(any("Kyber's Corner" in n and 'opens in a new tab' in n for n in names) and any('TodayInDestiny' in n for n in names), '%s: outside links keep their whole name and say they open a new tab %s' % (name, names))
            check(all(r['right'] <= r['side'] + 1 for r in rows), '%s: every link stays inside the sidebar' % name)
            check(not perr, '%s: no page errors %s' % (name, perr[:2]))
            await ctx.close()
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
