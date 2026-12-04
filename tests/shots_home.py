"""05J by-hand before/after screenshots: python tests/shots_home.py <checkout root> <label>. Signed in Home with long armor names, signed out Home, at phone, tablet and desktop widths. Sanitized synthetic fixture."""
import sys, os, json, time
from playwright.sync_api import sync_playwright
root = sys.argv[1].replace(chr(92), '/'); lab = sys.argv[2]; out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'docs/screenshots/05j')
NOW = int(time.time() * 1000)
ev = [{"kind": "new", "page": "armor", "id": "9%d" % i, "name": "Helm of the Unbroken Vanguard Resplendent Edition Mk %d" % i, "icon": "/x.png", "extra": "Legendary Helmet · Tier 5 · Powerhouse (Weapons / Super) · Techeun's Regalia set · Top PvE pick · 2pc ready", "v": "keep", "t": NOW - 3600e3 * i} for i in range(6)]
INIT = """(() => { const n = %d; localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); localStorage.setItem('auth', JSON.stringify({token:'t', exp:n+36e5, bnetId:'1'})); localStorage.setItem('acctOwner','1:2');
 localStorage.setItem('stream', JSON.stringify(%s));
 localStorage.setItem('homeChars', JSON.stringify({at:n, name:'Guardian#0001', vault:612, chars:[{cls:'Warlock',race:'Awoken',light:2010,pm:19,last:new Date(n).toISOString()},{cls:'Hunter',race:'Exo',light:2008,pm:3,last:new Date(n).toISOString()}]}));
 localStorage.setItem('armorSummary', JSON.stringify({at:n, c:{keep:12,trash:30,legacy:4}}));
 localStorage.setItem('weaponSummary', JSON.stringify({at:n, total:1234, c:{god:12,close:20,review:11,keep:40,trash:300}})); })()""" % (NOW, json.dumps(ev))
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--disable-web-security'])
    for signed in (True, False):
        for w, h in ((390, 844), (768, 1024), (1280, 900)):
            c = b.new_context(viewport={'width': w, 'height': h}); p = c.new_page()
            p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
            if signed: p.add_init_script(INIT)
            p.goto('file:///' + root + '/index.html'); p.wait_for_timeout(900)
            p.evaluate("() => { const s = document.getElementById('noticeStack'); if (s) s.remove(); }")   # the offline sandbox's network error notice is not part of the layout under review
            p.screenshot(path=os.path.join(out, 'home_%s_%s_%d.png' % ('signed' if signed else 'out', lab, w)), full_page=(w == 390))
            c.close()
    b.close()
