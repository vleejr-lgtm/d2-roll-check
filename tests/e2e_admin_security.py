"""05J security regression (CodeQL js/xss and js/unvalidated-dynamic-method-call on adminpage.js): the address and the page's own data attributes
never choose what is rendered or which function runs. Hostile fragments render Home, nothing is injected, no script runs; forged data attributes
send no request; the source keeps fixed dispatch (switch) and no lookup of a handler by a name taken from the address or the DOM."""
import os, sys, asyncio, re, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.async_api import async_playwright
from admin_view import open_admin
HERE = os.path.dirname(os.path.abspath(__file__))
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
OPS = {"schema": 1, "ops": "1.0.0", "at": "2026-12-02T08:41:00.000Z", "overall": "operational", "label": "Operational", "versions": {"app": "abc12345"}, "components": [], "incidents": [], "maintenance": [], "resolved": [], "recovery": []}
HOSTILE = ['#/__proto__', '#/constructor', '#/prototype', '#/toString', '#/hasOwnProperty', '#/home"><img src=x onerror=window.__pwn=1>', '#/"><script>window.__pwn=1</script>', "#/x'onmouseover='window.__pwn=1", '#/%3Cimg%20src=x%20onerror=window.__pwn=1%3E', '#/health/../../x', '#//admin', '#/' + 'a' * 5000]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        for h in HOSTILE:
            reqs = []
            pg = await open_admin(b, {'ops-data/ops/status.json': OPS, 'intel-data/intel/state.json': {}}, [], requests=reqs, admin_url='/admin' + h)
            await pg.wait_for_selector('main .view')
            R = await pg.evaluate("() => ({ pwn: window.__pwn === 1, view: document.querySelector('main .view').id, injected: document.querySelectorAll('main img[src=x], main script, [onerror], [onmouseover]').length, title: document.title })")
            check(not R['pwn'] and R['injected'] == 0 and R['view'] == 'v-home', 'hostile fragment %s renders Home, injects nothing, runs nothing (%s)' % (h[:40], R['view']))
            await pg.context.close()
        # forged data attributes in the page: no request, no state change
        reqs = []
        pg = await open_admin(b, {'ops-data/ops/status.json': OPS, 'intel-data/intel/state.json': {}}, [], requests=reqs)
        await pg.wait_for_selector('main .view')
        before = len(reqs)
        await pg.evaluate("""() => { const host = document.createElement('div'); host.setAttribute('data-id', '__proto__'); host.innerHTML = '<button id="f1" data-ack="__proto__">x</button><button id="f2" data-ack="acknowledged">y</button><button id="f3" data-copy="constructor:0">z</button><button id="f4" data-copy="__proto__:0">w</button>'; document.querySelector('main').appendChild(host); }""")
        for i in ('f1', 'f2', 'f3', 'f4'):
            await pg.click('#' + i)
        await pg.wait_for_timeout(300)
        n = len([r for r in reqs[before:] if '/api/admin/review' in str(r)])
        check(n == 0, 'forged data-ack / data-id / data-copy values send no review request (%d)' % n)
        check(await pg.evaluate("() => ({}).acknowledged === undefined && Object.prototype.hasOwnProperty.call(Object.prototype, 'acknowledged') === false"), 'Object.prototype is untouched')
        await pg.context.close()
        await b.close()
    src = open(os.path.join(HERE, '..', 'worker', 'app', 'src', 'adminpage.js'), encoding='utf-8').read()
    check('R[id]' not in src and 'SRC[id]' not in src and not re.search(r'\bR\[[a-z]', src.replace('R[id]', '')), 'no handler is looked up by name (R[id], SRC[id] are gone)')
    check('function renderView(id, d){' in src and 'switch (id){' in src, 'views are rendered by fixed dispatch (switch with one case per view)')
    check(re.search(r"const viewId = \(\) => \{[^}]*FLAT\.find\(v => v\[0\] === m\[1\]\)[^}]*hit \? hit\[0\] : 'home'", src) is not None, 'viewId returns a constant from the fixed list, never address text')
    check("'<div id=\"v-' + esc(id)" in src, 'the view id is escaped where it is written into markup')
    check('Object.create(null)' in src and 'Object.fromEntries(rv.reviews' not in src, 'reviews is a null prototype map')
    check("dataset.ack === 'acknowledged'" in src and "what === 'prompt'" in src, 'data attributes are checked against allowlists before use')
    print('errors', errors)
asyncio.run(main())
