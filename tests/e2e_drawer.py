"""05J: mobile navigation drawer: background inert, focus trapped, Escape closes and restores focus, scroll lock balanced,
header touch targets about 44px on phones, no clipped header controls at 320."""
import sys, os
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
SIGNED = "localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); localStorage.setItem('auth', JSON.stringify({token:'t', exp:Date.now()+36e5, bnetId:'1'})); localStorage.setItem('acctOwner','1:2');"
with sync_playwright() as pw:
    b = getattr(pw, os.environ.get('BROWSER', 'chromium')).launch(args=['--disable-web-security'] if os.environ.get('BROWSER', 'chromium') == 'chromium' else [])
    for pg in ('index.html', 'vault.html', 'armor.html'):
        c = b.new_context(viewport={'width': 320, 'height': 700}); p = c.new_page(); errs = []
        p.on('pageerror', lambda e: errs.append(str(e)))
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.add_init_script(SIGNED); p.goto('file:///' + root + '/' + pg); p.wait_for_timeout(600)
        check(p.locator('#snBurger').is_visible(), pg + ': burger visible')
        small = p.evaluate("() => [...document.querySelectorAll('header button, header a.navbtn, header select')].filter(e => e.offsetParent && (e.getBoundingClientRect().height < 43 || e.getBoundingClientRect().width < 43)).map(e => e.id || e.className)")
        check(not small, pg + ': header targets at least 44px %s' % small)
        clipped = p.evaluate("() => [...document.querySelectorAll('header *')].filter(e => e.offsetParent && e.getBoundingClientRect().right > innerWidth + 1).map(e => e.id || e.tagName)")
        check(not clipped, pg + ': no clipped header controls %s' % clipped[:3])
        p.locator('#snBurger').click(); p.wait_for_timeout(250)
        check(p.evaluate("() => document.documentElement.classList.contains('sn-open')"), pg + ': drawer opens')
        check(p.evaluate("() => document.querySelector('main').hasAttribute('inert')"), pg + ': page behind is inert')
        check(p.evaluate("() => document.documentElement.classList.contains('page-lock')"), pg + ': scroll locked')
        inside = True
        for _ in range(40):
            p.keyboard.press('Tab')
            if not p.evaluate("() => !!document.activeElement.closest('#sidenav') || document.activeElement.id === 'snBurger'"): inside = False; break
        check(inside, pg + ': Tab never leaves the drawer')
        p.keyboard.press('Escape'); p.wait_for_timeout(200)
        check(not p.evaluate("() => document.documentElement.classList.contains('sn-open') || document.querySelector('main').hasAttribute('inert') || document.documentElement.classList.contains('page-lock')"), pg + ': Escape closes, page usable again, lock released')
        check(p.evaluate("() => document.activeElement.id") == 'snBurger', pg + ': focus back on the burger')
        check(not errs, pg + ': no page errors %s' % errs[:2])
        c.close()
    b.close()
print('errors', errors); sys.exit(1 if errors else 0)
