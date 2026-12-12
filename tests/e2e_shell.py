# App shell (shell.js): sidebar at every width, collapsed mode with tooltips saved across reloads, mobile drawer that
# closes after picking a page, account menu, compact 52px header, no horizontal scroll, no page errors.
#
# 05M M09 (Phase 3): a focused WebKit pass at the end, at desktop/tablet/phone widths on a representative page
# subset (not the full 10-page x 6-width Chromium matrix above, which stays exactly as it was). Every WebKit
# interaction below has a real failure-producing assertion through check() -- the original Chromium special
# cases above only print their result (drawer open, mini tip, still collapsed after reload, acct menu text,
# menu closed by Esc) without asserting it; that stays unchanged here (preserving every existing Chromium
# assertion and timeout, as instructed), but the new WebKit pass does not repeat that gap.
import asyncio
from playwright.async_api import async_playwright
import _paths
PAGES = ['index.html#home','index.html#weapons','today.html','armor.html','vault.html','character.html','vendors.html','tower.html','shaders.html','loadouts.html']
errors = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)
async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch(); bad = 0
    for w in [3840, 2560, 1440, 1024, 768, 390]:
      for page in PAGES:
        pg = await b.new_page(viewport={'width': w, 'height': 900})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.route('**/*', lambda rt: rt.abort() if 'bungie' in rt.request.url or 'githubusercontent' in rt.request.url else rt.continue_())
        await pg.goto(_paths.file_uri(page)); await pg.wait_for_timeout(250)
        r = await pg.evaluate("""() => ({ h: document.documentElement.scrollWidth > innerWidth + 1, side: document.getElementById('sidenav').getBoundingClientRect().width,
          vis: getComputedStyle(document.getElementById('sidenav')).transform, burger: !!document.getElementById('snBurger').offsetParent,
          hdr: document.querySelector('body > header').getBoundingClientRect().height, active: (document.querySelector('.sn-a.on') || {}).textContent || '' })""")
        # 52px, except on phones, where the header is two rows (05J) and must be exactly as tall as stuck toolbars assume
        ok = not r['h'] and not errs and (r['hdr'] <= 53 if w > 560 else abs(r['hdr'] - 100) <= 1)
        if not ok: bad += 1
        print(('OK ' if ok else 'BAD'), w, page.ljust(20), r, errs[:1])
        if w in (390,) and page == 'index.html#weapons':
          await pg.click('#snBurger'); await pg.wait_for_timeout(300); await pg.screenshot(path=_paths.out('shell_drawer_390.png'))
          print('drawer open:', await pg.evaluate("document.documentElement.classList.contains('sn-open')"))
          await pg.click('.sn-a[data-snk="vault"]'); await pg.wait_for_timeout(600); print('after select url:', pg.url.split('/')[-1])
        if w == 1440 and page == 'tower.html':
          await pg.click('#snToggle'); await pg.wait_for_timeout(250); await pg.hover('.sn-a[data-snk="vault"]'); await pg.wait_for_timeout(150)
          print('mini tip:', await pg.evaluate("[document.getElementById('snTip').hidden, document.getElementById('snTip').textContent, localStorage.getItem('navCollapsed')]"))
          await pg.screenshot(path=_paths.out('shell_mini_1440.png'))
          await pg.reload(); await pg.wait_for_timeout(300); print('still collapsed after reload:', await pg.evaluate("document.documentElement.classList.contains('sn-mini')"))
          await pg.click('#snToggle')
        if w == 1440 and page == 'index.html#home':
          await pg.click('#acctBtn'); await pg.wait_for_timeout(150); print('acct menu:', (await pg.inner_text('#acctMenu')).replace('\n',' | ')); await pg.screenshot(path=_paths.out('shell_acct_1440.png'))
          await pg.keyboard.press('Escape'); print('menu closed by Esc:', await pg.evaluate("document.getElementById('acctMenu').classList.contains('hidden')"))
        if w == 3840 and page == 'index.html#home': await pg.screenshot(path=_paths.out('shell_home_3840.png'))
        await pg.close()
    check(bad == 0, '%d of %d Chromium layout checks failed' % (bad, len(PAGES) * 6))
    await b.close()

    # ---- 05M M09 (Phase 3): focused WebKit pass (see module docstring) ----
    wk = await p.webkit.launch()
    WK_PAGES = ['index.html#home', 'loadouts.html']
    for w in (1440, 768, 390):
      for page in WK_PAGES:
        pg = await wk.new_page(viewport={'width': w, 'height': 900})
        werrs = []; pg.on('pageerror', lambda e: werrs.append(str(e)))
        await pg.route('**/*', lambda rt: rt.abort() if 'bungie' in rt.request.url or 'githubusercontent' in rt.request.url else rt.continue_())
        await pg.goto(_paths.file_uri(page)); await pg.wait_for_timeout(250)
        r = await pg.evaluate("() => ({ h: document.documentElement.scrollWidth > innerWidth + 1, hdr: document.querySelector('body > header').getBoundingClientRect().height })")
        check(not r['h'], 'webkit %dpx %s: no horizontal overflow %s' % (w, page, r))
        check(r['hdr'] <= 53 if w > 560 else abs(r['hdr'] - 100) <= 1, 'webkit %dpx %s: header is the expected height %s' % (w, page, r))
        check(not werrs, 'webkit %dpx %s: no script error %s' % (w, page, werrs[:1]))
        await pg.close()

    # mobile drawer: open, pick a page, it navigates and closes
    pg = await wk.new_page(viewport={'width': 390, 'height': 900})
    await pg.route('**/*', lambda rt: rt.abort() if 'bungie' in rt.request.url or 'githubusercontent' in rt.request.url else rt.continue_())
    await pg.goto(_paths.file_uri('index.html#weapons')); await pg.wait_for_timeout(250)
    await pg.click('#snBurger'); await pg.wait_for_timeout(300)
    check(await pg.evaluate("document.documentElement.classList.contains('sn-open')"), 'webkit: mobile drawer opens on burger click')
    await pg.click('.sn-a[data-snk="vault"]'); await pg.wait_for_timeout(600)
    check(pg.url.split('/')[-1].split('?')[0].split('#')[0] == 'vault.html', 'webkit: picking a page in the drawer navigates there (%s)' % pg.url.split('/')[-1])
    check(not await pg.evaluate("document.documentElement.classList.contains('sn-open')"), 'webkit: the drawer closes after a page is picked')
    await pg.close()

    # sidebar collapse: toggled state persists across a reload
    pg = await wk.new_page(viewport={'width': 1440, 'height': 900})
    await pg.route('**/*', lambda rt: rt.abort() if 'bungie' in rt.request.url or 'githubusercontent' in rt.request.url else rt.continue_())
    await pg.goto(_paths.file_uri('tower.html')); await pg.wait_for_timeout(250)
    await pg.click('#snToggle'); await pg.wait_for_timeout(250)
    check(await pg.evaluate("document.documentElement.classList.contains('sn-mini')"), 'webkit: sidebar collapses to icons-only on toggle')
    check(await pg.evaluate("localStorage.getItem('navCollapsed')") == '1', 'webkit: the collapsed choice is saved')
    await pg.reload(); await pg.wait_for_timeout(300)
    check(await pg.evaluate("document.documentElement.classList.contains('sn-mini')"), 'webkit: the collapsed sidebar stays collapsed after a reload')
    await pg.click('#snToggle'); await pg.wait_for_timeout(200)
    check(not await pg.evaluate("document.documentElement.classList.contains('sn-mini')"), 'webkit: toggling again expands the sidebar back')
    await pg.close()

    # account menu: opens, has content, Escape closes it
    pg = await wk.new_page(viewport={'width': 1440, 'height': 900})
    await pg.route('**/*', lambda rt: rt.abort() if 'bungie' in rt.request.url or 'githubusercontent' in rt.request.url else rt.continue_())
    await pg.goto(_paths.file_uri('index.html#home')); await pg.wait_for_timeout(250)
    await pg.click('#acctBtn'); await pg.wait_for_timeout(150)
    check(not await pg.evaluate("document.getElementById('acctMenu').classList.contains('hidden')"), 'webkit: the account menu opens on click')
    menu_text = await pg.inner_text('#acctMenu')
    check(bool(menu_text.strip()), 'webkit: the account menu has content %r' % menu_text[:80])
    await pg.keyboard.press('Escape'); await pg.wait_for_timeout(100)
    check(await pg.evaluate("document.getElementById('acctMenu').classList.contains('hidden')"), 'webkit: Escape closes the account menu')
    await pg.close()
    await wk.close()

    print('errors', errors)
asyncio.run(main())
