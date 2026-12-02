"""By-hand screenshots of the signed in Home banner at 320, 375, 390, 768, 1440 (normal and wide text at 320): python tests/shots_banner.py <label>"""
import sys, os, re, json, time
ROOT = '/home/claude/godroll-checker'
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'e2e_home_banner.py'), encoding='utf-8').read()
INIT_SRC = src[src.index('NOW ='):src.index('errors = []')]
exec(INIT_SRC)
from playwright.sync_api import sync_playwright
lab = sys.argv[1]; out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'docs/screenshots/05j')
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--disable-web-security'])
    for w, h, wide in ((320, 640, 0), (320, 640, 1), (375, 700, 0), (390, 700, 0), (768, 700, 0), (1440, 700, 0)):
        c = b.new_context(viewport={'width': w, 'height': h}); p = c.new_page()
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.add_init_script(INIT); p.goto('file://' + ROOT + '/index.html'); p.wait_for_timeout(900)
        if wide: p.add_style_tag(content='*{letter-spacing:.05em !important;word-spacing:.2em !important}'); p.wait_for_timeout(200)
        p.evaluate("() => { const s = document.getElementById('noticeStack'); if (s) s.remove(); }")
        p.screenshot(path=os.path.join(out, 'home_banner_%s_%d%s.png' % (lab, w, 'w' if wide else '')))
        c.close()
    b.close()
