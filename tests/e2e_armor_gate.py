"""05J: Armor Triage signed-out presentation. Expired sign-in = one compact reconnect strip (no second banner),
no expired-session banner while a public Guardian lookup is open, lookup field stays usable, private actions stay hidden."""
import sys, os, time
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
EXP = "localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); localStorage.setItem('auth', JSON.stringify({token:'t', exp:Date.now()-60000, bnetId:'1'}));"
with sync_playwright() as pw:
    b = getattr(pw, os.environ.get('BROWSER', 'chromium')).launch(args=['--disable-web-security'] if os.environ.get('BROWSER', 'chromium') == 'chromium' else [])
    for w in (375, 1280):
        c = b.new_context(viewport={'width': w, 'height': 800}); p = c.new_page(); errs = []
        p.on('pageerror', lambda e: errs.append(str(e)))
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.add_init_script(EXP); p.goto('file:///' + root + '/armor.html'); p.wait_for_timeout(600)
        vis = lambda s: p.evaluate("s => { const e = document.querySelector(s); return !!(e && e.offsetParent !== null); }", s)
        check(p.evaluate("() => document.documentElement.dataset.armorView") == 'expired', '%d: expired view' % w)
        h = p.evaluate("() => Math.round(document.getElementById('aGate').getBoundingClientRect().height)")
        check(vis('#aGate') and vis('#aGateBtn') and 'expired' in p.inner_text('#aGateT').lower(), '%d: compact reconnect strip with a button (%dpx tall)' % (w, h))
        check(h < (130 if w < 500 else 110), '%d: strip is compact' % w)
        check(not vis('#authBanner'), '%d: no second expired banner' % w)
        check(not vis('#aGateP'), '%d: long explanation collapsed' % w)
        check(vis('#bungieName') and vis('#aGateOr'), '%d: public lookup stays available' % w)
        # a public lookup is open: no gate, no expired banner
        p.evaluate("() => { state.lookup = 'Pal#0001'; renderGate(); updateAuthUi(); }"); p.wait_for_timeout(100)
        check(not vis('#aGate') and not vis('#authBanner'), '%d: lookup open: no sign-in panel, no expired banner' % w)
        check(not p.evaluate("() => document.body.classList.contains('authed')"), '%d: still signed out, private actions stay hidden' % w)
        check(p.evaluate("() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), '%d: no overflow' % w)
        check(not errs, '%d: no page errors %s' % (w, errs[:2]))
        c.close()
    b.close()
print('errors', errors)
sys.exit(1 if errors else 0)
