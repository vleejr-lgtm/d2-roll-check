"""05J: by-hand audit. Visible text of every player facing page (signed out, and signed in with a synthetic state) searched for technical
clutter. python tests/audit_player_text.py. Prints offenders; e2e_player_clutter.py is the pass/fail version."""
import sys, os, re, json, time
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
PAGES = ['index.html', 'index.html#weapons', 'index.html#lookup', 'index.html#settings', 'index.html#settings-intel', 'index.html#dim', 'armor.html', 'vault.html', 'character.html', 'loadouts.html#loadouts', 'loadouts.html#optimizer', 'today.html', 'vendors.html', 'tower.html', 'shaders.html', 'migrate.html']
PAT = {'hash number': r'\b\d{9,10}\b', 'Item/Stat hash': r'\b(Item|Stat) \d{4,}', 'manifest version': r'manifest[^.\n]{0,40}\d{5,}', 'API URL': r'(Platform/|bungie\.net/Platform|api\.destinyitemmanager|raw\.githubusercontent)', 'build id': r'\b[0-9a-f]{8}\b', 'worker/cache': r'(Worker build|IndexedDB|cache key|__BUILD__)', 'diagnostics': r'(Diagnostics|diagnostic|debug|stack trace|Traceback)', 'url text': r'https?://\S+'}
NOW = int(time.time() * 1000)
SIGNED = "localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); localStorage.setItem('auth', JSON.stringify({token:'t', exp:%d, bnetId:'1'})); localStorage.setItem('acctOwner','1:2');" % (NOW + 36e5)
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--disable-web-security'])
    for signed in (False, True):
        for pg in PAGES:
            c = b.new_context(viewport={'width': 1280, 'height': 900}); p = c.new_page()
            p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
            if signed: p.add_init_script(SIGNED)
            p.goto('file:///' + root + '/' + pg); p.wait_for_timeout(700)
            txt = p.evaluate("() => { const o = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const e = n.parentElement; if (!e || e.closest('script,style,noscript')) continue; const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') continue; let h = false, q = e; while (q) { if (q.hidden || getComputedStyle(q).display === 'none') { h = true; break; } q = q.parentElement; } if (!h) o.push(n.textContent.trim()); } return o.filter(Boolean).join(' | '); }")
            hits = {k: sorted(set(m if isinstance(m, str) else m[0] for m in re.findall(v, txt)))[:4] for k, v in PAT.items()}
            hits = {k: v for k, v in hits.items() if v}
            if hits: print(('IN ' if signed else 'OUT'), pg, json.dumps(hits)[:420])
            c.close()
    b.close()
