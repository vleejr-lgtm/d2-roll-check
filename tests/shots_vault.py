"""05J by-hand screenshots: Vault (and Characters) with a synthetic 1,500 item inventory at phone, tablet and desktop widths.
python tests/shots_vault.py <checkout root> <label> ; writes docs/screenshots/05j/vault_<label>_<w>.png / characters_<label>_<w>.png."""
import sys, os, json
from playwright.sync_api import sync_playwright
here = os.path.dirname(os.path.abspath(__file__)); root = sys.argv[1].replace(chr(92), '/'); label = sys.argv[2]
g = {'__name__': 'bench', 'sys': sys, 'os': os, 'json': json, 'time': __import__('time'), 'sync_playwright': sync_playwright}
sys.argv = [sys.argv[0]]
exec(open(os.path.join(here, 'bench_vault.py'), encoding='utf-8').read().split("res = {}")[0], g)
lite, prof = g['world'](1500); out = os.path.join(os.path.dirname(here), 'docs', 'screenshots', '05j')
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--disable-web-security'])
    for page, name in (('vault.html', 'vault'), ('character.html', 'characters')):
        for w, h in ((1440, 900), (768, 1024), (390, 844)):
            c = b.new_context(viewport={'width': w, 'height': h}); p = c.new_page()
            p.route('**/*', g['make_route'](lite, prof)); p.add_init_script(g['INIT'])
            p.goto('file:///' + root + '/' + page); p.wait_for_timeout(2500)
            p.screenshot(path=os.path.join(out, '%s_%s_%d.png' % (name, label, w)))
            c.close()
    b.close()
