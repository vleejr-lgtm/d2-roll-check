"""05J owner acceptance: Command Operations Home against the approved mockup (reference render 1648 x 928, owner's design, not stored in
the repository). Geometry measured as rendered, with tolerances, at 1648 x 928, 1440 x 900 and 390 x 844. Mock data only (admin_view.py).
Not claimed: pixel identity. Every known difference is listed in docs/05j-admin-mockup-comparison.md."""
import asyncio, sys, os
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from admin_view import open_admin
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
NOW = '2026-12-02T08:41:00.000Z'
OPS = {"schema": 1, "ops": "1.0.0", "at": NOW, "overall": "operational", "label": "Operational", "versions": {"app": "abc", "main": "def", "manifest": "1-x", "bungieManifest": "1-x"},
       "components": [{"name": "Website", "status": "operational", "label": "Operational", "summary": "ok"}, {"name": "Bungie API", "status": "operational", "label": "Operational", "summary": "ok"}, {"name": "Worker", "status": "operational", "label": "Operational", "summary": "ok"}, {"name": "Sync", "status": "operational", "label": "Operational", "summary": "ok"}],
       "incidents": [], "maintenance": [], "resolved": [], "recovery": [], "notifications": {"recent": []}, "next": {}}
M = """() => { const q = s => document.querySelector(s), r = s => { const e = typeof s === 'string' ? q(s) : s; if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
  const cards = [...document.querySelectorAll('.pc')].map(e => r(e)); const act = q('#navlist a[aria-current]');
  return { vw: innerWidth, vh: innerHeight, side: r('#side'), hero: r('.hero'), h1: r('.hero h1'), emb: r('.hero .hemb'), eyebrow: r('.hero .eyebrow'), sub: r('.hero-sub'), find: r('.find-in'), refresh: r('#reload2'), kbd: !!q('.find .kbd'),
    cards, ov: r('.ov'), ovm: document.querySelectorAll('.ov-m').length, ovTops: [...document.querySelectorAll('.ov-m')].map(e => Math.round(e.getBoundingClientRect().top)), rail: [...document.querySelectorAll('.hg-rail .panel')].map(e => r(e)), back: r('#side .back'), acct: r('#acct summary'),
    active: act && getComputedStyle(act).borderColor, chev: document.querySelectorAll('.pc-go').length, icons: [...document.querySelectorAll('.pc-ic .ic')].map(e => getComputedStyle(e).color),
    scrollX: document.documentElement.scrollWidth - innerWidth, text: document.body.innerText, sidebarLabels: [...document.querySelectorAll('#navlist .ngh')].map(e => e.textContent),
    artwork: getComputedStyle(q('.hero')).backgroundImage.indexOf('d2cc-guardians') >= 0, wm: getComputedStyle(q('.hero .wm-cc')).backgroundImage.indexOf('gradient') >= 0 } }"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        for (w, h) in ((1648, 928), (1440, 900), (390, 844)):
            pg = await open_admin(b, {'ops-data/ops/status.json': OPS, 'intel-data/intel/state.json': {"lastSuccess": NOW, "sources": {}}}, [], viewport={'width': w, 'height': h})
            await pg.wait_for_timeout(500); R = await pg.evaluate(M); t = '%dpx' % w; desk = w >= 1100
            check(R['artwork'] and R['hero']['w'] >= R['vw'] - R['side']['w'] - 2 if desk else R['artwork'], 'the cinematic artwork spans the content column (%s)' % t)
            if desk:
                check(abs(R['side']['w'] - 286) <= 6, 'sidebar width ~286 (%d)' % R['side']['w'])
                col = R['vw'] - R['side']['w']
                check(abs(R['hero']['h'] / col - 0.243) < 0.02, 'hero height is 24%% of the column, as in the mockup (%.3f) (%s)' % (R['hero']['h'] / col, t))
                mid = (R['emb']['l'] + R['h1']['r']) / 2; check(abs(mid - (R['side']['w'] + col * 0.5)) < col * 0.1 and mid < R['side']['w'] + col * 0.5, 'the wordmark block is centred slightly left of the column centre, like the mockup (%.0f vs %.0f) (%s)' % (mid, R['side']['w'] + col * .5, t))
                check(R['h1']['t'] > R['hero']['t'] + R['hero']['h'] * .35 and R['h1']['b'] < R['hero']['b'], 'the wordmark sits in the lower half of the artwork, inside it (%s)' % t)
                check(R['emb']['r'] <= R['h1']['l'] + 2 and R['eyebrow']['t'] >= R['h1']['b'] - 4 and R['sub']['t'] >= R['eyebrow']['b'], 'emblem left of the wordmark, ADMIN OPERATIONS under it, tagline under that (%s)' % t)
                xs = sorted(set(round(c['l']) for c in R['cards'])); ys = sorted(set(round(c['t']) for c in R['cards']))
                check(len(xs) == 4 and len(ys) == 2, '4 x 2 card grid (%s)' % t)
                cw = R['cards'][0]['w']; gap = R['cards'][1]['l'] - R['cards'][0]['r']
                check(0.14 * col <= cw <= 0.19 * col and 0.007 * col <= gap <= 0.018 * col, 'card width %.0f and gap %.0f follow the mockup proportions (%s)' % (cw, gap, t))
                check(abs(R['cards'][0]['h'] - 0.1205 * col) < 0.04 * col, 'card height ~12%% of the column (%.0f) (%s)' % (R['cards'][0]['h'], t))
                check(R['find']['h'] >= 42 and R['find']['h'] <= 50 and R['find']['b'] <= R['cards'][0]['t'] - 14 and abs(R['find']['w'] - 0.462 * col) < 0.05 * col, 'search field ~46 high, 46%% of the column wide, above the cards (%s)' % t)
                check(R['kbd'] and R['refresh']['l'] > R['find']['r'] + 20 and R['refresh']['h'] >= 42, 'Ctrl + K indicator and the outlined Refresh button right of the search (%s)' % t)
                check(R['ov'] and R['ov']['t'] >= R['cards'][-1]['b'] and abs(R['ov']['l'] - R['cards'][0]['l']) < 2 and abs(R['ov']['r'] - R['cards'][3]['r']) < 2 and R['ovm'] == 5 and len(set(R['ovTops'])) == 1, 'Operations Overview: one horizontal panel of five metrics under the eight cards, as wide as the grid (%s)' % t)
                check(len(R['rail']) == 3 and R['rail'][0]['l'] > R['cards'][3]['r'] and all(R['rail'][i]['t'] < R['rail'][i + 1]['t'] for i in range(2)), 'System Health, Quick Links and Recent Admin Activity are stacked on the right (%s)' % t)
                check(R['back']['t'] > R['vh'] - 100 and R['back']['l'] < 40, 'Return to app is the bottom-left button (%s)' % t)
                check(R['acct']['r'] > R['vw'] - 30 and R['acct']['t'] < 30, 'the Admin menu is top right over the artwork (%s)' % t)
                check(all(R['rail'][i]['b'] <= R['vh'] for i in range(1)) and R['cards'][0]['t'] < 460, 'first screen shows the search row and the first card row without scrolling (%s)' % t)
            else:
                check(R['hero']['h'] >= 190 and R['hero']['w'] >= R['vw'] - 2, 'phone: the artwork hero is full width (%d x %d)' % (R['hero']['w'], R['hero']['h']))
                check(R['h1']['l'] >= 0 and R['h1']['r'] <= R['vw'] and R['emb']['l'] >= 0, 'phone: the whole wordmark and emblem fit')
                check(len(set(round(c['l']) for c in R['cards'])) == 2, 'phone: two card columns')
            check(R['sidebarLabels'] == ['Overview', 'Management', 'Data & Content', 'Operations'], 'sidebar section headings as in the mockup (%s)' % t)
            check(R['chev'] == 8 and len(set(R['icons'])) >= 5, 'eight chevrons and coloured icons (%d distinct colours) (%s)' % (len(set(R['icons'])), t))
            check(R['wm'], 'metallic gradient wordmark (%s)' % t)
            check(not any(x in R['text'] for x in ('System Actions', '99.9', 'Uptime', 'All Systems Operational', 'Users & Accounts', 'Content & Assets')), 'nothing invented: no System Actions, uptime or user figures (%s)' % t)
            if desk: check('236' in (R['active'] or '') or '226' in (R['active'] or ''), 'active navigation item has the gold outline (%s: %s)' % (t, R['active']))
            check(R['scrollX'] <= 0, 'no sideways scroll (%s)' % t)
            await pg.context.close()
        await b.close()
    print('errors', errors)
asyncio.run(main())
