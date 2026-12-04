"""05J: document-level horizontal overflow per page and width (signed out, no network). Prints offenders."""
import sys, os, glob, json
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
pages = ['index.html', 'index.html#settings', 'index.html#weapons', 'index.html#lookup', 'armor.html', 'vault.html', 'character.html', 'loadouts.html#loadouts', 'loadouts.html#optimizer', 'today.html', 'vendors.html', 'tower.html', 'shaders.html', 'migrate.html']
widths = [320, 375, 390, 430, 768]
JS = """() => { const vw = document.documentElement.clientWidth, out = [];
  const de = document.documentElement; if (de.scrollWidth > vw + 1) out.push('doc ' + de.scrollWidth + '>' + vw);
  for (const e of document.querySelectorAll('body *')) { const r = e.getBoundingClientRect(); if (r.width && r.right > vw + 1 && getComputedStyle(e).position !== 'fixed') {
    let p = e.parentElement, scr = false; while (p) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') { scr = true; break; } p = p.parentElement; }
    if (!scr) out.push((e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0]) + ' right=' + Math.round(r.right)); } }
  return out.slice(0, 6); }"""
SIGNED = "localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); localStorage.setItem('auth', JSON.stringify({token:'t', exp:Date.now()+36e5, bnetId:'1'})); localStorage.setItem('acctOwner','1:2');"
bad = 0
with sync_playwright() as pw:
    b = getattr(pw, os.environ.get('BROWSER', 'chromium')).launch(args=['--disable-web-security'] if os.environ.get('BROWSER', 'chromium') == 'chromium' else [])
    for pg in pages:
        for w, stress in [(w, st) for w in widths for st in (False, True)]:
            c = b.new_context(viewport={'width': w, 'height': 800}); p = c.new_page()
            p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_()); p.add_init_script(SIGNED if os.environ.get('SIGNED') else '')
            p.goto('file:///' + root.replace(chr(92), '/') + '/' + pg); p.wait_for_timeout(500)
            if stress or os.environ.get('STRESS'): p.add_style_tag(content='*{letter-spacing:.045em !important; word-spacing:.08em !important}'); p.wait_for_timeout(100)   # wider fallback fonts (Linux CI has no Inter / Segoe)
            o = p.evaluate(JS)
            if o: bad += 1; print(pg, w, 'stress' if stress else '', o)
            c.close()
    b.close()
print('overflow offenders:', bad)
print('errors', ['%d bad' % bad] if bad else [])
sys.exit(1 if bad else 0)
