import os
# The owner dashboard's page and script (worker/app/src/adminpage.js) drawn on a made up origin with mocked answers, so
# page tests can check what it shows for published files without the app worker or npm packages. Access control is not
# tested here: tests/cloud/admin_tests.mjs and e2e_cloud_admin.py do that against the real worker.
import json, subprocess, os
HERE = os.path.dirname(os.path.abspath(__file__))
ORIGIN = 'https://admin.test'
EMPTY = {"sessions": {"n": 0, "accounts": 0}, "grants": [], "records": [], "retiredIds": 0, "changes": [], "events": {"week": [], "kept": 0}, "config": {"writes": "off"}, "unavailable": []}

def sources():
    js = "const u=require('url');import(u.pathToFileURL(process.argv[1]).href).then(m=>process.stdout.write(JSON.stringify({page:m.page,script:m.script,style:m.style})))"
    r = subprocess.run(['node', '-e', js, os.path.realpath(os.path.join(HERE, '..', 'worker', 'app', 'src', 'adminpage.js'))], capture_output=True, text=True, encoding='utf-8')
    if r.returncode: raise RuntimeError(r.stderr[-800:])
    return json.loads(r.stdout)

# published: {'intel-data/intel/state.json': {...}, 'ops-data/ops/status.json': {...}}. Returns the drawn page.
async def open_admin(browser, published, errs, script_patch=None, requests=None, viewport=None, init_script=None, overview=None, admin_url=None, wa_status=None):
    src = sources()
    if script_patch: src['script'] = src['script'].replace(script_patch[0], script_patch[1])
    ctx = await browser.new_context(viewport=viewport or {'width': 1400, 'height': 1000})
    async def route(rt):
        u = rt.request.url.split('?')[0]
        if u.startswith(ORIGIN):
            path = u[len(ORIGIN):]
            if path == '/admin': return await rt.fulfill(body=src['page'], content_type='text/html')
            if path == '/admin/app.js': return await rt.fulfill(body=src['script'], content_type='text/javascript')
            if path == '/admin/app.css': return await rt.fulfill(body=src['style'], content_type='text/css')
            if path == '/admin/art/d2cc-guardians.webp': return await rt.fulfill(path=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'brand', 'd2cc-guardians.webp'), content_type='image/webp')
            # a session that already passed the passkey step-up (the step-up itself: webauthn_tests.mjs, e2e_cloud_admin.py)
            answers = {'/api/admin/session': {"csrf": "x"}, '/api/admin/overview': overview or EMPTY, '/api/admin/events': {"events": []}, '/api/admin/review': {"reviews": []},
                       '/api/admin/wa/status': wa_status or {"stepUp": True, "until": None, "credentials": 2, "enroll": False, "recover": False}, '/api/admin/wa/credentials': {"credentials": []}}
            if path in answers: return await rt.fulfill(body=json.dumps(answers[path]), content_type='application/json')
        key = u.split('raw.githubusercontent.com/vleejr-lgtm/d2-roll-check/')[-1]
        if key in published: return await rt.fulfill(body=json.dumps(published[key]), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        return await rt.fulfill(status=404, body='', headers={"access-control-allow-origin": "*"})
    await ctx.route('**/*', route)
    if init_script: await ctx.add_init_script(init_script)
    pg = await ctx.new_page()
    pg.on('pageerror', lambda e: errs.append('dashboard pageerror ' + str(e)))
    if requests is not None: pg.on('request', lambda r: requests.append((r.method, r.url)))
    # Linux CI has no Inter / Segoe: its fallback font is wider. Stress every console test the same way (letter and word spacing).
    await pg.add_init_script("document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '*{letter-spacing:.045em !important; word-spacing:.08em !important}'; document.head.appendChild(s); })")
    await pg.goto(ORIGIN + (admin_url or '/admin'))
    if wa_status is not None and not wa_status.get('stepUp', True):
        # issue #164: a gate screen (enrollment, verification or recovery -- no step-up yet) never reaches
        # draw()'s own `main .view`; wait for the gate itself instead.
        await pg.wait_for_function("document.body.classList.contains('gate') && !!document.querySelector('main .gate, main section.gate')", timeout=15000)
    else:
        await pg.wait_for_function("!!document.querySelector('main .view') && !document.getElementById('notice').textContent", timeout=15000)
    return pg

# 05J: the console is one view at a time (hash routes #/<id>); these helpers walk them
VIEWS = ['home', 'health', 'attention', 'access', 'passkeys', 'events', 'credentials', 'workers', 'd1', 'sync', 'quotas', 'manifest', 'hashes', 'roll', 'sources', 'discord', 'workflows', 'incidents', 'audit', 'browser']
async def view(pg, name):
    await pg.evaluate("n => { location.hash = '#/' + n; }", name)
    await pg.wait_for_function("n => !!document.getElementById('v-' + n)", arg=name, timeout=15000)
async def all_text(pg):
    # the text and the outbound links of every view, one at a time
    texts, links = [], []
    for n in VIEWS:
        await view(pg, n)
        texts.append(await pg.inner_text('main'))
        links += await pg.evaluate("[...document.querySelectorAll('main a')].filter(a => !a.getAttribute('href').startsWith('#/')).map(a => a.href)")
    return '\n'.join(texts), links
