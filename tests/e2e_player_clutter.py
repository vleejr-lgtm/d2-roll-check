"""05J: no technical clutter on player facing pages. The visible text of every player page (signed out, and signed in with a synthetic
state, with every network request failing the way an offline sandbox does) is searched for raw hashes, manifest versions, internal
URLs and endpoints, build ids, cache and database wording and diagnostic panels. Technical detail lives in Command Operations."""
import sys, os, re, time
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
PAGES = ['index.html', 'index.html#weapons', 'index.html#lookup', 'index.html#settings', 'index.html#settings-intel', 'index.html#dim', 'armor.html', 'vault.html', 'character.html',
         'loadouts.html#loadouts', 'loadouts.html#optimizer', 'today.html', 'vendors.html', 'tower.html', 'shaders.html', 'migrate.html']
BAD = {'API component numbers': r'components? \d{3}', 'raw hash': r'\b\d{9,10}\b', 'Item/Stat/Plug hash': r'\b(Item|Stat|Plug|Mod|Perk) \d{4,}', 'manifest version': r'manifest[^.\n]{0,40}\d{5,}', 'API endpoint': r'(/Platform/|Platform/|api\.destinyitemmanager|raw\.githubusercontent|/Destiny2/|/User/Get)',
       'build id': r'\b[0-9a-f]{8}\b', 'internal wording': r'(IndexedDB|cache key|__BUILD__|Worker build|stack trace|Traceback|TypeError|undefined|\[object )', 'diagnostics': r'(Diagnostics|diagnostic|debug)',
       'URL': r'https?://\S+'}
ALLOW_URL = ('https://localhost:8443',)     # the local Bungie app setup help, hidden on the hosted site (shared config)
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
NOW = int(time.time() * 1000)
SIGNED = "localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); localStorage.setItem('auth', JSON.stringify({token:'t', exp:%d, bnetId:'1'})); localStorage.setItem('acctOwner','1:2');" % (NOW + 36e5)
JS = """() => { const o = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
  while ((n = w.nextNode())) { const e = n.parentElement; if (!e || e.closest('script,style,noscript')) continue; let h = false, q = e;
    while (q) { if (q.hidden || getComputedStyle(q).display === 'none' || getComputedStyle(q).visibility === 'hidden') { h = true; break; } q = q.parentElement; } if (!h) o.push(n.textContent.trim()); }
  return o.filter(Boolean).join(' | '); }"""
# 05J wording corrections (source level): the account sentence, the sign in date and the armor place
src = {f: open(root + '/' + f, encoding='utf-8').read() for f in ('index.html', 'armor.html', 'tower.html')}
check("one you picked' }" not in src['index.html'] and 'Using the one you picked.' in src['index.html'], 'the account sentence is never "the one you picked one"')
check(src['index.html'].count("Signed in until ' + untilWords(") == 2, 'both "Signed in until" places add the date when it is not today')
check('new Date(auth.get().exp).toLocaleTimeString' not in src['index.html'], 'no place on the Weapons page shows the sign in end as a time alone')
check(src['armor.html'].count('placeWords(i.loc') == 2, 'armor cards say where the piece is, not the class twice')
check('GetVendors components' not in src['tower.html'], 'the Tower footer names no API components')
with sync_playwright() as pw:
    b = getattr(pw, os.environ.get('BROWSER', 'chromium')).launch(args=['--disable-web-security'] if os.environ.get('BROWSER', 'chromium') == 'chromium' else [])
    for signed in (False, True):
        for pg in PAGES:
            c = b.new_context(viewport={'width': 1280, 'height': 900}); p = c.new_page(); errs = []
            p.on('pageerror', lambda e: errs.append(str(e)))
            p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
            if signed: p.add_init_script(SIGNED)
            p.goto('file:///' + root + '/' + pg); p.wait_for_timeout(800)
            txt = p.evaluate(JS)
            hits = {}
            for k, v in BAD.items():
                found = [m if isinstance(m, str) else m[0] for m in re.finditer(v, txt)]
                found = [m.group(0) for m in re.finditer(v, txt) if not (k == 'URL' and m.group(0).startswith(ALLOW_URL))]
                if k == 'build id': found = [f for f in found if re.search(r'[a-f]', f) and re.search(r'\d', f)]
                if found: hits[k] = sorted(set(found))[:3]
            check(not hits, '%s %s: no technical clutter %s' % ('signed in' if signed else 'signed out', pg, hits or ''))
            if not signed and pg == 'index.html#settings':
                check(p.evaluate("() => ['adminMode', 'adminCards', 'opsBox', 'opsDash', 'setAdmin', 'setAdminLink'].every(id => !document.getElementById(id))"), 'Settings: no developer diagnostics at all (no panel, no switch, no link)')
            c.close()
    # no bypass address and no leftover developer mode: #settings-admin, a stored adminMode and a hash on Tower all open nothing technical
    c = b.new_context(viewport={'width': 1280, 'height': 900}); p = c.new_page()
    p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
    p.add_init_script("localStorage.setItem('adminMode', '1')")
    p.goto('file:///' + root + '/index.html#settings-admin'); p.wait_for_timeout(600)
    check(not re.search(r'Diagnostics|diagnostic', p.evaluate(JS)), '#settings-admin with a stored adminMode shows nothing technical')
    p.goto('file:///' + root + '/tower.html#admin'); p.wait_for_timeout(600)
    check(not re.search(r'Diagnostics|Calibration|Vendor hash|Tower Configuration', p.evaluate(JS)), 'tower.html#admin shows nothing technical')
    p.goto('file:///' + root + '/vendors.html'); p.wait_for_timeout(600)
    check(not re.search(r'What Bungie sent', p.evaluate(JS)) and p.evaluate("() => !document.getElementById('vDiag')"), 'Vendors has no What Bungie sent panel')
    # an unresolved name is a neutral word, never a hash
    p.goto('file:///' + root + '/loadouts.html'); p.wait_for_timeout(500)
    html = p.evaluate("() => statsHtml({stats:{snapshot:{values:{'Stat 144602215': 72}, at: Date.now()}}})")
    check('144602215' not in html, 'stat rows never print a hash')
    c.close()
    b.close()
print('errors', errors); sys.exit(1 if errors else 0)
