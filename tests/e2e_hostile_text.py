# Hostile text from god roll lists on every surface that shows it: curator names, perk labels, roll notes, change notes.
# The cleaner in tools/intel/sync.js is defence in depth; the real protection is that each page escapes what it draws,
# so these cases feed the raw hostile string straight to the page code, past the cleaner and the list parser.
# Surfaces: the Why panel (curator names, engine estimate, change notes), the unified evaluation panel, Weapon Lookup
# (landing tiles and the rolls with their notes), the Tower vendor pick, the owner console and the Discord summary.
# No sign in and no Bungie request: every request that is not a local file is blocked.
import asyncio, datetime, json, os, subprocess
from playwright.async_api import async_playwright
from admin_view import open_admin, view

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
ROOT = 'file:///home/claude/godroll-checker/'
# breaks out of text, of a double quoted and of a single quoted attribute if any of them is not escaped
EVIL = '"\'><img src=x onerror="window.__pwn=1"><script>window.__pwn=1</script><b data-pwn onmouseover=\'window.__pwn=1\'> @everyone & javascript:alert(1)'
errors = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)

# Draws markup into the live document (so an injected handler would run) and reports what it became
PROBE = """async ([html, evil]) => {
  const box = document.createElement('div'); box.id = 'probe'; box.innerHTML = html; document.body.appendChild(box);
  await new Promise(r => setTimeout(r, 250));
  const els = [...box.querySelectorAll('*')];
  const out = { injected: box.querySelectorAll('script, img[src="x"], [data-pwn], [onerror], [onmouseover]').length, ran: !!window.__pwn,
    text: box.textContent.split(evil).length - 1, title: els.filter(e => (e.getAttribute('title') || '').includes(evil)).length };
  box.remove(); return out; }"""

async def local_files_only(rt):
    return await (rt.continue_() if rt.request.url.startswith('file:') else rt.abort())

def safe(r, what, text=0, title=0):
    check(r['injected'] == 0 and not r['ran'], '%s: nothing injected, nothing ran %s' % (what, r))
    check(r['text'] >= text and r['title'] >= title, '%s: the text is shown as written %s' % (what, r))

async def main():
    now = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    prov = {"mech": "m", "rules": "r", "p": {"pve": [{"a": "x", "b": "y", "an": EVIL, "bn": EVIL, "s": 71, "unknown": []}]}}
    pick = {"a": EVIL, "b": EVIL, "n": 2, "by": [EVIL]}
    ch = [{"at": now, "why": EVIL, "before": EVIL}]
    doc = {"schema": 1, "version": "v1", "at": now, "w": {
        "777": {"n": "Estimate Gun", "t": "Scout Rifle", "st": "provisional", "prov": prov, "ch": ch},
        "778": {"n": "Picked Gun", "t": "Hand Cannon", "st": "curated", "nrec": 2, "cur": {"pve": [pick], "pvp": [pick]}}}}
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1400, 'height': 1000}, service_workers='block')
        await ctx.route('**/*', local_files_only)
        pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
        await pg.goto(ROOT + 'index.html'); await pg.wait_for_function("window.RollEngine && window.WeaponEval && typeof parseWishlist === 'function'")

        # the list parser only lets a known name, a plain word or the list's own name become a curator
        names = await pg.evaluate("""evil => { const wl = parseWishlist('title: ' + evil + "\\n//notes: " + evil + ' @' + evil + "\\ndimwishlist:item=500&perks=1,2\\n", null, 0, '', 'My list');
            return [...wl.good.get(500)].map(e => wl.notes[e.c]); }""", EVIL)
        check(names == ['My list'] or all(n.replace('-', '').replace('_', '').isalnum() for n in names), 'parser: a hostile note cannot become a curator name %s' % names)

        # Why panel, curator names: handed to the renderer directly, past the parser
        html = await pg.evaluate("""evil => {
            const types = { 1: 'Trait', 2: 'Trait' }, perk = { 1: 'Outlaw ' + evil, 2: 'Rampage' };
            const entry = { p: [1, 2], n: 0, m: 'pve', ti: 0, g: true, s: 0, b: 1, c: 1 };
            const wl = { good: new Map([[500, [entry]]]), trash: new Map(), notes: ['', evil], sources: ['L'] };
            return RollEngine.whyHtml({ hash: 500, name: evil, type: evil, tier: 5, have: new Set(), sel: null, copies: 1 },
              { wl, nameOf: h => perk[h] || '', typeOf: h => types[h] || '' }); }""", EVIL)
        safe(await pg.evaluate(PROBE, [html, EVIL]), 'Why panel curator names', title=1)
        check('1 curator' in html, 'Why panel: the hostile curator is counted')

        # Why panel, published engine estimate and change notes
        await pg.evaluate("d => RollEngine.setIntel(d)", doc)
        html = await pg.evaluate("""RollEngine.whyHtml({ hash: 777, name: 'Estimate Gun', type: 'Scout Rifle', tier: 5, have: new Set(), sel: null, copies: 1 },
            { wl: { good: new Map(), trash: new Map(), notes: [''], sources: [] }, nameOf: () => '', typeOf: () => '' })""")
        safe(await pg.evaluate(PROBE, [html, EVIL]), 'Why panel estimate and change notes', text=3)

        # unified evaluation panel: perk names, reasons and activity labels
        html = await pg.evaluate("""evil => WeaponEval.whyHtml({ exotic: false, verdict: 'notrated', confidence: evil, recType: evil, why: [{ t: evil }],
            theoretical: { traits: [evil], activity: evil }, meta: { aegis: evil, pveCurators: 1, pvpCurators: 1 } }, k => k, { owned: false })""", EVIL)
        safe(await pg.evaluate(PROBE, [html, EVIL]), 'evaluation panel', text=4)

        # Weapon Lookup landing: community pick labels and change notes on the tiles
        await pg.evaluate("""([doc, evil, now]) => { location.hash = '#lookup';
            state.defs = { 777: { n: 'Estimate Gun', t: 'Scout Rifle', i: '/a.png', it: 3 }, 778: { n: 'Picked Gun', t: 'Hand Cannon', i: '/b.png', it: 3 } };
            lkLoading = Promise.resolve(); lkIntel = doc; lkChanges = { fresh: [], changes: [{ h: 778, why: evil, at: now }] }; }""", [doc, EVIL, now])
        await pg.evaluate("renderLookupHome()"); await pg.wait_for_timeout(300)
        r = await pg.evaluate("""evil => { const box = document.getElementById('lookupHome');
            return { injected: box.querySelectorAll('script, img[src="x"], [data-pwn], [onerror], [onmouseover]').length, ran: !!window.__pwn, text: box.textContent.split(evil).length - 1, title: 0 }; }""", EVIL)
        safe(r, 'Weapon Lookup tiles', text=2)

        # Weapon Lookup rolls: the note of each recommended roll
        await pg.evaluate("""evil => { state.wl = parseWishlist('dimwishlist:item=778&perks=1,2#notes:' + evil + "\\n", null, 0, 'pve', 'My list'); state.items = []; showRolls(778); }""", EVIL)
        await pg.wait_for_timeout(300)
        r = await pg.evaluate("""() => { const box = document.getElementById('lookupRolls');
            return { injected: box.querySelectorAll('script, img[src="x"], [data-pwn], [onerror], [onmouseover]').length, ran: !!window.__pwn, text: box.textContent.split('<img src=x').length - 1, title: 0 }; }""")
        safe(r, 'Weapon Lookup roll notes', text=1)
        check(not perr, 'index.html: no page errors %s' % perr[:3])

        # Tower vendor card: community picks for a weapon on sale, and the engine estimate
        tw = await ctx.new_page(); terr = []; tw.on('pageerror', lambda e: terr.append(str(e)))
        await tw.goto(ROOT + 'tower.html'); await tw.wait_for_function("window.RollEngine && typeof pickHtml === 'function'")
        await tw.evaluate("d => RollEngine.setIntel(d)", doc)
        for h, what, least in ((778, 'community pick', 4), (777, 'engine estimate', 2)):
            html = await tw.evaluate("h => pickHtml({ h, d: { it: 3 } }, null)", h)
            safe(await tw.evaluate(PROBE, [html, EVIL]), 'Tower ' + what, text=least)
        check(not terr, 'tower.html: no page errors %s' % terr[:3])

        # owner console: published change notes, picks and estimates
        published = {'intel-data/intel/changes.json': {"changes": [{"h": "778", "n": EVIL, "at": now, "why": EVIL, "before": EVIL, "after": EVIL}], "fresh": [{"h": "777", "n": EVIL, "t": EVIL, "at": now, "st": "curated", "top": EVIL}]},
                     'intel-data/intel/latest.json': {"schema": 1, "version": "v1", "at": now, "file": "v/v1/intel.json", "sha": "x", "counts": {}},
                     'intel-data/intel/v/v1/intel.json': {"schema": 1, "version": "v1", "at": now, "counts": {}, "w": {"777": {"n": EVIL, "t": EVIL, "st": "provisional", "prov": prov}}},
                     'intel-data/intel/review.json': {"open": [{"h": "1", "n": EVIL, "kind": "perk", "weapons": 1, "at": now, "why": EVIL}], "notes": []}}
        aerr = []
        adm = await open_admin(b, published, aerr)
        await view(adm, 'roll'); await adm.wait_for_timeout(600)
        r = await adm.evaluate("""evil => { const box = document.querySelector('main');
            return { injected: box.querySelectorAll('script, img[src="x"], [data-pwn], [onerror], [onmouseover]').length, ran: !!window.__pwn, text: box.textContent.split(evil).length - 1, title: 0 }; }""", EVIL)
        safe(r, 'owner console, Roll Intelligence', text=5)
        check(not aerr, 'owner console: no page errors %s' % aerr[:3])
        await b.close()

    # Discord: the clan summary pings nobody, whatever a label says
    js = """const O = require(process.argv[1]); const evil = process.argv[2], at = '2026-01-02T00:00:00Z';
        const r = O.clanUpdate({ fresh: [{ h: '1', n: evil, t: evil, at, top: evil }], changes: [] }, {}, at);
        process.stdout.write(JSON.stringify(r.post));"""
    out = subprocess.run(['node', '-e', js, os.path.join(REPO, 'tools', 'ops', 'ops.js'), '@everyone <@123> @here'], capture_output=True, text=True, encoding='utf-8')
    post = json.loads(out.stdout or 'null')
    check(bool(post) and post['allowed_mentions'] == {'parse': []} and post['content'] is None, 'Discord: no mention is allowed and the text stays inside the embed %s' % (out.stderr[-300:] if not post else post['allowed_mentions']))
    print('errors', errors)
asyncio.run(main())
