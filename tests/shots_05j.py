"""05J: by-hand screenshots (not a test): python tests/shots_05j.py <label>. Signed out Home hero and a Loadouts stat row."""
import sys, os
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/'); lab = sys.argv[1] if len(sys.argv) > 1 else 'x'
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--disable-web-security'])
    for w, h in ((1280, 900), (390, 844)):
        c = b.new_context(viewport={'width': w, 'height': h}); p = c.new_page()
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.goto('file:///' + root + '/index.html'); p.wait_for_timeout(700)
        p.screenshot(path=os.path.join(root, 'tests/out/hero_%s_%d.png' % (lab, w)))
        c.close()
    b.close()
