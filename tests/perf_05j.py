"""05J lab measurements (by hand, not a pass/fail test): python tests/perf_05j.py
Desktop Chromium with CDP CPU throttling (4x) as a labelled stand-in for a mid range phone. This is emulation on one
machine, not a physical device: it says nothing about real iOS Safari or Android Chrome. Prints a table to paste into
docs/mobile-responsive-performance.md. Measures what 05J changed: capacity panel open, the shared stat row at scale,
signed in Home first render, layout shift on Home, notification render."""
import sys, os, json, time
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
NOW = int(time.time() * 1000)
ev = [{"kind": "new", "page": "armor", "id": "9%d" % i, "name": "Helm of the Unbroken Vanguard Mk %d" % i, "icon": "/x.png", "extra": "Legendary Helmet · Tier 5 · Powerhouse", "v": "keep", "t": NOW - 3600e3 * i} for i in range(6)]
HOME = """(() => { const n = %d; localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1'); localStorage.setItem('auth', JSON.stringify({token:'t', exp:n+36e5, bnetId:'1'})); localStorage.setItem('acctOwner','1:2');
 localStorage.setItem('stream', JSON.stringify(%s));
 localStorage.setItem('homeChars', JSON.stringify({at:n, name:'Vee#0042', vault:612, chars:[{cls:'Warlock',race:'Awoken',light:2010,pm:19,last:new Date(n).toISOString()}]}));
 localStorage.setItem('weaponSummary', JSON.stringify({at:n, total:1234, c:{god:12,close:20,review:11,keep:40,trash:300}}));
 window.__cls = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({type:'layout-shift', buffered:true}); })()""" % (NOW, json.dumps(ev))
res = {}
def med(a): a = sorted(a); return a[len(a) // 2]
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--disable-web-security'])
    for rate in (1, 4):
        c = b.new_context(viewport={'width': 390, 'height': 844}); p = c.new_page()
        cdp = c.new_cdp_session(p); cdp.send('Emulation.setCPUThrottlingRate', {'rate': rate})
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.add_init_script(HOME); t0 = time.time(); p.goto('file:///' + root + '/index.html'); p.wait_for_selector('#homeStats .hstat', timeout=15000)
        first = round((time.time() - t0) * 1000); p.wait_for_timeout(600)
        cls = p.evaluate("() => window.__cls")
        # stat row: 1,500 rows of six stats (Loadouts loads statview.js)
        p.goto('file:///' + root + '/loadouts.html'); p.wait_for_timeout(500)
        st = [p.evaluate("() => { const t = performance.now(); const v = {Health:51, Melee:37, Grenade:140, Super:72, Class:70, Weapons:136}; let h = ''; for (let i = 0; i < 1500; i++) h += StatView.html(v, {}); const d = document.createElement('div'); d.innerHTML = h; document.body.appendChild(d); const ms = performance.now() - t; d.remove(); return ms; }") if p.evaluate("() => !!window.StatView") else None for _ in range(3)]
        p.goto('file:///' + root + '/vault.html'); p.wait_for_timeout(500)
        p.evaluate("() => { localStorage.setItem('auth', JSON.stringify({token:'t', exp:Date.now()+36e5, bnetId:'1'})); }")
        p.reload(); p.wait_for_timeout(500)
        p.evaluate("""() => { state.defs = {11:{n:'Glimmer', i:''}}; state.vmoney = []; state.spaceAt = Date.now(); state.space = [{h:777, name:'Currency', used:3, cap:3, holds:'', stacks:[{h:11,q:1},{h:11,q:1},{h:11,q:1}]}]; document.getElementById('vSpace').innerHTML = spaceHtml(); entMany = async () => ({}); }""")
        cap = []
        for _ in range(5):
            cap.append(p.evaluate("""() => new Promise(res => { const m = document.querySelector('[data-capdetail]'); const t = performance.now(); m.click(); requestAnimationFrame(() => requestAnimationFrame(() => { const ms = performance.now() - t; CapacityPanel.close(); res(ms); })); })"""))
        note = []
        for _ in range(5):
            note.append(p.evaluate("""() => new Promise(res => { const t = performance.now(); setStatus('Could not download Bungie API (/x).\\nURL: https://www.bungie.net/x\\nThe browser reported: TypeError: Failed to fetch.', true); requestAnimationFrame(() => requestAnimationFrame(() => res(performance.now() - t))); })"""))
        res['cpu x%d' % rate] = {'home first render ms (goto to tiles)': first, 'home CLS': round(cls, 4), 'stat row x1500 ms (median)': round(med([x for x in st if x is not None]), 1) if any(x is not None for x in st) else 'StatView missing',
                                 'capacity panel open to paint ms (median)': round(med(cap), 1), 'notification to paint ms (median)': round(med(note), 1)}
        c.close()
    b.close()
print(json.dumps(res, indent=1))
