"""05K.1 Home hero (owner approved direction): the Guardian artwork fills a wide, compact hero behind live text, signed in and out.
The title painted inside the artwork stays out of frame (the page draws its own), text and actions stay inside the hero,
inventory stays near the top, nothing scrolls sideways and nothing new is requested. Sanitized synthetic fixture, no network."""
import os, json, time
from playwright.sync_api import sync_playwright
ROOT = os.environ.get('D2_ROOT', '/home/claude/godroll-checker')
NOW = int(time.time() * 1000)
INIT = """(() => { const n = %d; localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); localStorage.setItem('auth', JSON.stringify({token:'t', exp:n+36e5, bnetId:'1'})); localStorage.setItem('acctOwner','1:2');
 localStorage.setItem('homeChars', JSON.stringify({at:n, name:'Guardian#0001', vault:612, chars:[{cls:'Warlock',race:'Awoken',light:2010,pm:19,last:new Date(n).toISOString()}]}));
 localStorage.setItem('weaponSummary', JSON.stringify({at:n, total:1234, c:{god:12,close:20,review:11,keep:40,trash:300}})); })()""" % NOW
PROBE = """() => { const hero = document.getElementById('homeHero'), a = hero.querySelector('.hero-art'), r = e => e.getBoundingClientRect(); const hr = r(hero), ar = r(a), bg = r(a.parentElement), cs = getComputedStyle(a), st = document.querySelector('#homeStats .hstat');
  const scale = Math.max(ar.width / 1672, ar.height / 941), off = (ar.height - 941 * scale) * parseFloat(cs.objectPosition.split(' ')[1]) / 100 + (ar.top - bg.top);
  const inside = [...hero.querySelectorAll('.hero-mark, .hero-tag, #homeGreet, #homeConn, .quick > *')].filter(e => e.getClientRects().length && r(e).width > 2).every(e => { const x = r(e); return x.left >= hr.left - 1 && x.right <= hr.right + 1 && x.top >= hr.top - 1 && x.bottom <= hr.bottom + 1; });
  return { signed: hero.classList.contains('signed'), vis: cs.display, fit: cs.objectFit, alt: a.getAttribute('alt'), hidden: a.closest('[aria-hidden="true"]') !== null, lowest: (bg.height - off) / scale, filled: ar.width >= bg.width - 1, inside, hh: hr.height,
    stats: st && st.getClientRects().length ? r(st).top : null, greet: document.getElementById('homeGreet').textContent, mark: hero.querySelector('.hero-mark').textContent, scrollX: document.documentElement.scrollWidth - innerWidth, btn: !!document.querySelector('#homeScan:not(.hidden)'),
    twice: !!document.querySelector('.brand-hero') && getComputedStyle(document.querySelector('.brand-hero')).display !== 'none' } }"""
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
        R = p.evaluate(PROBE)
        t = '%dpx%s' % (w, ' wide text' if stress else '')
        check(R['signed'] and R['vis'] != 'none' and R['fit'] == 'cover' and R['filled'], 'signed in: the artwork fills the hero (%s)' % t)
        check(R['lowest'] < 660, 'the title painted in the artwork stays out of frame (%s: lowest visible row %d of 941)' % (t, R['lowest']))
        check(R['alt'] == '' and R['hidden'] and R['mark'] == 'D2 Command Center' and 'Welcome back, Guardian' in R['greet'] and R['btn'], 'decorative image, live wordmark, greeting and My Weapons action (%s)' % t)
        check(R['inside'], 'text and actions stay inside the hero (%s)' % t)
        check(R['scrollX'] <= 0, 'no horizontal scroll (%s)' % t)
        check(R['hh'] < (330 if w >= 760 else 340), 'the hero is compact (%d px tall at %s)' % (R['hh'], t))
        check(R['stats'] is not None and R['stats'] < (700 if w >= 760 else 850), 'inventory tiles stay near the top (%s: %s)' % (t, R['stats']))
        check(not [u for u in reqs if u.startswith('http')] or all('bungie' in u or 'github' in u or 'discord' in u for u in reqs if u.startswith('http')), 'the hero adds no network request (%s)' % t)
        c.close()
    for w, h in ((320, 700), (1280, 900)):
        c = b.new_context(viewport={'width': w, 'height': h}); p = c.new_page()
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.goto('file://' + ROOT + '/index.html'); p.wait_for_timeout(700)
        R = p.evaluate(PROBE)
        check(not R['signed'] and R['vis'] != 'none' and R['lowest'] < 660 and not R['twice'] and R['inside'] and R['scrollX'] <= 0, 'signed out %dpx: one hero artwork, not repeated in the landing, text inside' % w)
        c.close()
    b.close()
print('errors', errors)
