"""05J: the shared stat row on the real pages: Loadouts saved build (raw 'Stat <hash>' keys from the owner's report) and Armor Triage cards."""
import sys, os
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
OWNER = {'Health': (392767087, 51), 'Melee': (4244567218, 37), 'Grenade': (1735777505, 140), 'Super': (144602215, 72), 'Class': (1943323491, 70), 'Weapons': (2996146975, 136)}
with sync_playwright() as pw:
    b = getattr(pw, os.environ.get('BROWSER', 'chromium')).launch(args=['--disable-web-security'] if os.environ.get('BROWSER', 'chromium') == 'chromium' else [])
    for w in (375, 1280):
        c = b.new_context(viewport={'width': w, 'height': 800}); p = c.new_page(); errs = []
        p.on('pageerror', lambda e: errs.append(str(e)))
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.goto('file:///' + root + '/loadouts.html'); p.wait_for_timeout(500)
        vals = {'Stat %d' % h: n for h, n in OWNER.values()}
        html = p.evaluate("v => statsHtml({stats:{snapshot:{values:v, at:Date.now()}}})", vals)
        check('144602215' not in html and 'Stat ' not in html, '%d: Loadouts shows no raw hash' % w)
        for name, (h, n) in OWNER.items(): check(('aria-label="%s %d' % (name, n)) in html, '%d: Loadouts %s = %d' % (w, name, n))
        check('Total 506' in html, '%d: Loadouts total 506' % w)
        p.set_content('<div id=x style="width:%dpx">%s</div>' % (w - 32, html)); 
        c.close()
        c = b.new_context(viewport={'width': w, 'height': 800}); p = c.new_page()
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.goto('file:///' + root + '/armor.html'); p.wait_for_timeout(500)
        marks = p.evaluate("() => cardMarks({arch:'Powerhouse', tert:'Class'})")
        check(marks.get('Weapons') == 'a' and marks.get('Super') == 'a' and marks.get('Class') == 't', '%d: Armor archetype and tertiary marks %s' % (w, marks))
        row = p.evaluate("v => StatView.html(v, {total:false, mark:cardMarks({arch:'Powerhouse', tert:'Class'})})", {n: v for n, (h, v) in OWNER.items()})
        check('Total' not in row and row.count('sv-s') >= 6, '%d: Armor card row, no duplicate total' % w)
        check(not errs, '%d: no page errors' % w)
        c.close()
    b.close()
print('errors', errors); sys.exit(1 if errors else 0)
