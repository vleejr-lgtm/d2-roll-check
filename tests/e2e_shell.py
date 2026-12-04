# App shell (shell.js): sidebar at every width, collapsed mode with tooltips saved across reloads, mobile drawer that
# closes after picking a page, account menu, compact 52px header, no horizontal scroll, no page errors.
import asyncio
from playwright.async_api import async_playwright
PAGES = ['index.html#home','index.html#weapons','today.html','armor.html','vault.html','character.html','vendors.html','tower.html','shaders.html','loadouts.html']
async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch(); bad = 0
    for w in [3840, 2560, 1440, 1024, 768, 390]:
      for page in PAGES:
        pg = await b.new_page(viewport={'width': w, 'height': 900})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.route('**/*', lambda rt: rt.abort() if 'bungie' in rt.request.url or 'githubusercontent' in rt.request.url else rt.continue_())
        await pg.goto('file:///home/claude/godroll-checker/' + page); await pg.wait_for_timeout(250)
        r = await pg.evaluate("""() => ({ h: document.documentElement.scrollWidth > innerWidth + 1, side: document.getElementById('sidenav').getBoundingClientRect().width,
          vis: getComputedStyle(document.getElementById('sidenav')).transform, burger: !!document.getElementById('snBurger').offsetParent,
          hdr: document.querySelector('body > header').getBoundingClientRect().height, active: (document.querySelector('.sn-a.on') || {}).textContent || '' })""")
        # 52px, except on phones, where the header is two rows (05J) and must be exactly as tall as stuck toolbars assume
        ok = not r['h'] and not errs and (r['hdr'] <= 53 if w > 560 else abs(r['hdr'] - 100) <= 1)
        if not ok: bad += 1
        print(('OK ' if ok else 'BAD'), w, page.ljust(20), r, errs[:1])
        if w in (390,) and page == 'index.html#weapons':
          await pg.click('#snBurger'); await pg.wait_for_timeout(300); await pg.screenshot(path='/home/claude/tests/shell_drawer_390.png')
          print('drawer open:', await pg.evaluate("document.documentElement.classList.contains('sn-open')"))
          await pg.click('.sn-a[data-snk="vault"]'); await pg.wait_for_timeout(600); print('after select url:', pg.url.split('/')[-1])
        if w == 1440 and page == 'tower.html':
          await pg.click('#snToggle'); await pg.wait_for_timeout(250); await pg.hover('.sn-a[data-snk="vault"]'); await pg.wait_for_timeout(150)
          print('mini tip:', await pg.evaluate("[document.getElementById('snTip').hidden, document.getElementById('snTip').textContent, localStorage.getItem('navCollapsed')]"))
          await pg.screenshot(path='/home/claude/tests/shell_mini_1440.png')
          await pg.reload(); await pg.wait_for_timeout(300); print('still collapsed after reload:', await pg.evaluate("document.documentElement.classList.contains('sn-mini')"))
          await pg.click('#snToggle')
        if w == 1440 and page == 'index.html#home':
          await pg.click('#acctBtn'); await pg.wait_for_timeout(150); print('acct menu:', (await pg.inner_text('#acctMenu')).replace('\n',' | ')); await pg.screenshot(path='/home/claude/tests/shell_acct_1440.png')
          await pg.keyboard.press('Escape'); print('menu closed by Esc:', await pg.evaluate("document.getElementById('acctMenu').classList.contains('hidden')"))
        if w == 3840 and page == 'index.html#home': await pg.screenshot(path='/home/claude/tests/shell_home_3840.png')
        await pg.close()
    print('errors', [] if not bad else ['%d layouts bad' % bad]); await b.close()
asyncio.run(main())
