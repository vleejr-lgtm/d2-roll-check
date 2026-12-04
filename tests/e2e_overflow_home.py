"""05J: signed-in Home on phone widths (the Nov 29 iPhone report): feed rows with long armor names, countdown cards, footer.
State is injected into localStorage; no network. Fails when anything pokes out of the viewport outside a scroll container."""
import sys, os, json, time
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
NOW = int(time.time() * 1000)
ev = [{"kind": "new", "page": "armor", "id": "9%d" % i, "name": "Helm of the Unbroken Vanguard Resplendent Edition Mk %d" % i, "icon": "/x.png",
       "extra": "Legendary Helmet · Tier 5 · Powerhouse (Weapons / Super) · Techeun's Regalia set · Top PvE pick · 2pc ready", "v": "keep", "t": NOW - 3600e3 * i} for i in range(6)]
INIT = """(() => { const n = %d; localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1');
 localStorage.setItem('auth', JSON.stringify({token:'t', exp:n+36e5, bnetId:'1'})); localStorage.setItem('acctOwner','1:2');
 localStorage.setItem('stream', JSON.stringify(%s));
 localStorage.setItem('homeChars', JSON.stringify({at:n, name:'Vee#0042', vault:612, chars:[{cls:'Warlock',race:'Awoken',light:2010,pm:19,last:new Date(n).toISOString()},{cls:'Hunter',race:'Exo',light:2008,pm:3,last:new Date(n).toISOString()}]}));
 localStorage.setItem('armorSummary', JSON.stringify({at:n, c:{keep:12,trash:30,legacy:4}}));
 localStorage.setItem('weaponSummary', JSON.stringify({at:n, total:1234, c:{god:12,close:20,review:11,keep:40,trash:300}})); })()""" % (NOW, json.dumps(ev))
JS = """() => { const vw = document.documentElement.clientWidth, out = [];
 if (document.documentElement.scrollWidth > vw + 1) out.push('doc ' + document.documentElement.scrollWidth + '>' + vw);
 for (const e of document.querySelectorAll('#view-home *, footer *')) { const r = e.getBoundingClientRect(); if (r.width && r.right > vw + 1) {
   let p = e.parentElement, scr = false; while (p) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') { scr = true; break; } p = p.parentElement; }
   if (!scr) out.push((e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0]) + ' right=' + Math.round(r.right)); } }
 return out.slice(0, 8); }"""
bad = 0
with sync_playwright() as pw:
    b = getattr(pw, os.environ.get('BROWSER', 'chromium')).launch(args=['--disable-web-security'] if os.environ.get('BROWSER', 'chromium') == 'chromium' else [])
    for w in [320, 375, 390, 430, 768]:
        c = b.new_context(viewport={'width': w, 'height': 800}); p = c.new_page()
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.add_init_script(INIT); p.goto('file:///' + root + '/index.html'); p.wait_for_timeout(700)
        o = p.evaluate(JS); tall = p.evaluate("() => document.querySelector('.hstats.clocks') ? Math.round(document.querySelector('.hstats.clocks').getBoundingClientRect().height) : -1")
        print(w, 'clocks height', tall, o or 'ok')
        if o: bad += 1
        if w == 390: p.screenshot(path=os.path.join(root, 'tests/out/home_%s_390.png' % os.environ.get('SHOT', 'x')), full_page=True)
        c.close()
    b.close()
print('errors', ['%d bad' % bad] if bad else [])
sys.exit(1 if bad else 0)
