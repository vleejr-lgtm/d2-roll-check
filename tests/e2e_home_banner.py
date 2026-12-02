"""05J refinement: signed in Home keeps the Guardian artwork as a compact welcome banner (whole picture, name and actions, inventory still near the top);
signed out Home shows no banner image (the artwork is in the landing). Sanitized synthetic fixture, no network."""
import os, json, time
from playwright.sync_api import sync_playwright
ROOT = os.environ.get('D2_ROOT', '/home/claude/godroll-checker')
NOW = int(time.time() * 1000)
INIT = """(() => { const n = %d; localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); localStorage.setItem('auth', JSON.stringify({token:'t', exp:n+36e5, bnetId:'1'})); localStorage.setItem('acctOwner','1:2');
 localStorage.setItem('homeChars', JSON.stringify({at:n, name:'Guardian#0001', vault:612, chars:[{cls:'Warlock',race:'Awoken',light:2010,pm:19,last:new Date(n).toISOString()}]}));
 localStorage.setItem('weaponSummary', JSON.stringify({at:n, total:1234, c:{god:12,close:20,review:11,keep:40,trash:300}})); })()""" % NOW
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--disable-web-security'])
    for stress, w, h in [(st, w_, h_) for st in (0, 1) for w_, h_ in ((320, 700), (375, 812), (390, 844), (768, 1024), (1280, 900), (1440, 900))]:
        c = b.new_context(viewport={'width': w, 'height': h}); p = c.new_page()
        reqs = []; p.on('request', lambda r: reqs.append(r.url))
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.add_init_script(INIT)
        p.goto('file://' + ROOT + '/index.html'); p.wait_for_timeout(900)
        if stress: p.add_style_tag(content='*{letter-spacing:.05em !important;word-spacing:.2em !important}'); p.wait_for_timeout(200)   # Linux CI has wider fonts than Inter / Segoe
        R = p.evaluate("""() => { const hero = document.getElementById('homeHero'), a = hero.querySelector('.hero-art'), r = e => e.getBoundingClientRect(); const ar = r(a), hr = r(hero), g = r(document.getElementById('homeGreet')), st = document.querySelector('#homeStats .hstat, #homeStats > *');
          return { signed: hero.classList.contains('signed'), vis: getComputedStyle(a).display, ratio: ar.width / ar.height, fit: getComputedStyle(a).objectFit, alt: a.getAttribute('alt'), hb: hr.bottom, stats: st ? r(st).top : null,
            overlap: !(ar.left >= g.right || ar.right <= g.left || ar.top >= g.bottom || ar.bottom <= g.top), greet: document.getElementById('homeGreet').textContent, scrollX: document.documentElement.scrollWidth - innerWidth, btn: !!document.querySelector('#homeScan:not(.hidden)') } }""")
        t = '%dpx%s' % (w, ' wide text' if stress else '')
        check(R['signed'] and R['vis'] == 'block' and R['fit'] == 'contain', 'signed in: the artwork is shown, never cropped (%s)' % t)
        check(abs(R['ratio'] - 1672 / 941) < 0.02 or R['fit'] == 'contain', 'artwork keeps its proportions (%s)' % t)
        check(R['alt'] == '' and 'Welcome back, Guardian' in R['greet'] and R['btn'], 'decorative image, the greeting and the My Weapons action remain (%s)' % t)
        check(not R['overlap'], 'the artwork does not sit under the greeting text (%s)' % t)
        check(R['scrollX'] <= 0, 'no horizontal scroll (%s)' % t)
        check(R['hb'] < (330 if w >= 760 else 310), 'the banner is compact (%d px tall at %s)' % (R['hb'], t))
        check(R['stats'] is not None and R['stats'] < (700 if w >= 760 else 850), 'inventory tiles stay near the top (%s: %s)' % (t, R['stats']))
        check(not [u for u in reqs if u.startswith('http')] or all('bungie' in u or 'github' in u or 'discord' in u for u in reqs if u.startswith('http')), 'the banner adds no network request (%s)' % t)
        c.close()
    c = b.new_context(viewport={'width': 1280, 'height': 900}); p = c.new_page()
    p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
    p.goto('file://' + ROOT + '/index.html'); p.wait_for_timeout(700)
    V = p.evaluate("() => ({ signed: document.getElementById('homeHero').classList.contains('signed'), art: getComputedStyle(document.querySelector('#homeHero .hero-art')).display, land: !!document.querySelector('.brand-hero') && getComputedStyle(document.querySelector('.brand-hero')).display !== 'none' })")
    check(not V['signed'] and V['art'] == 'none' and V['land'], 'signed out: no banner image, the landing keeps the full artwork')
    b.close()
print('errors', errors)
