# 05J: Command Operations redesign (presentation only). Drawn on a made up origin with mocked answers (admin_view.py), so it
# checks what the page shows, not access control (tests/cloud/admin_tests.mjs and e2e_cloud_admin.py do that).
import json, asyncio, sys, os
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from admin_view import open_admin, ORIGIN
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
NOW = '2026-11-29T18:41:00.000Z'
OPS = {"schema": 1, "ops": "1.0.0", "at": NOW, "overall": "maintenance", "label": "Maintenance required", "versions": {"app": "abc12345", "main": "def67890"},
       "components": [{"name": "Sync schedule", "status": "degraded", "label": "Degraded", "origin": "internal", "summary": "Sync missed its schedule"}],
       "incidents": [{"id": "i1", "component": "Sync schedule", "status": "degraded", "label": "Degraded", "severity": "warning", "firstSeen": NOW, "count": 3, "summary": "missed", "cause": "x"}], "maintenance": [], "resolved": [], "recovery": []}
STATE = {"lastSuccess": "2026-11-27T01:00:00.000Z", "sources": {}, "everyHours": 6}
async def main():
    errs = []
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        pg = await open_admin(b, {'ops-data/ops/status.json': OPS, 'intel-data/intel/state.json': STATE}, errs)
        await pg.wait_for_timeout(400)
        t = await pg.inner_text('main')
        check(await pg.locator('main details').count() == 9, 'nine sections (credentials added)')
        check(await pg.locator('a.ov').count() == 7, 'overview strip: seven status tiles')
        check('Needs a person' in t and 'Operations' in t and 'Maintenance required' in t, 'overview names the real operations status')
        check(await pg.locator('#secnav a').count() == 9 and await pg.evaluate("() => !document.getElementById('secnav').hidden"), 'section navigation')
        # overview before the sections, needs-a-person and operations first
        order = await pg.evaluate("() => [...document.querySelectorAll('main > details')].map(d => d.id).slice(0, 3)")
        check(order == ['s-review', 's-ops', 's-sync'], 'sections in priority order %s' % order)
        # unknown is never healthy; no invented dates
        creds = await pg.inner_text('#s-creds')
        check('Not tracked yet' in creds and creds.count('Unknown: needs verification') == 7, 'credentials: every row is Unknown, none healthy')
        check(await pg.evaluate("() => !document.querySelector('#s-creds .tag.good')") and not any(y in creds for y in ('2026-', '2027-', 'days left')), 'credentials: no healthy tag, no fabricated date')
        links = await pg.evaluate("() => [...document.querySelectorAll('#s-creds a')].map(a => a.href)")
        check(all(l.startswith('https://') and '?' not in l and '#' not in l for l in links) and len(links) == 4, 'provider links are plain official https URLs %s' % links)
        check('webhooks/' not in creds and 'discord.com/api' not in creds, 'no webhook URL anywhere')
        src = await pg.inner_text('h2.srch + .scroll')
        check('Not connected' in src and 'CPU' in src, 'worker CPU / D1 / quota shown as not connected, not invented')
        check('Published snapshot' in src and 'read now' in src, 'sources and freshness table')
        await pg.evaluate("() => document.querySelectorAll('details').forEach(d => d.open = true)")
        # jump link opens a closed section and moves focus there
        await pg.evaluate("() => document.getElementById('s-browser').open = false")
        await pg.click('#secnav a[data-goto="s-browser"]')
        check(await pg.evaluate("() => document.getElementById('s-browser').open && document.activeElement.closest('details').id === 's-browser'"), 'jump link opens the section and focuses its summary')
        # notice: compact and dismissible
        await pg.evaluate("() => document.getElementById('reload').click()")
        for w in (320, 375, 768, 1280):
            await pg.set_viewport_size({'width': w, 'height': 800}); await pg.wait_for_timeout(150)
            o = await pg.evaluate("""() => { const vw = document.documentElement.clientWidth, out = [];
              for (const e of document.querySelectorAll('main *, header *, #secnav')) { const r = e.getBoundingClientRect(); if (!r.width || r.right <= vw + 1) continue;
                let q = e.parentElement, sc = false; while (q) { const x = getComputedStyle(q).overflowX; if (x === 'auto' || x === 'scroll') { sc = true; break; } q = q.parentElement; }
                if (!sc) out.push((e.id || e.tagName) + ' ' + Math.round(r.right)); }
              return { doc: document.documentElement.scrollWidth - vw, out: out.slice(0, 4) }; }""")
            check(o['doc'] <= 1 and not o['out'], '%d: no overflow %s' % (w, o))
        await pg.set_viewport_size({'width': 375, 'height': 800}); await pg.wait_for_timeout(150)
        cells = await pg.evaluate("() => [...document.querySelectorAll('#s-ops td')].filter(td => td.dataset.label).length")
        disp = await pg.evaluate("() => getComputedStyle(document.querySelector('#s-ops td')).display")
        check(cells > 0 and disp == 'flex', 'phone: table cells are labelled rows (display %s)' % disp)
        small = await pg.evaluate("() => [...document.querySelectorAll('#secnav a, summary, button')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 31).length")
        check(small == 0, 'targets at least 32px tall (44px on touch)')
        await pg.evaluate("() => { const n = document.getElementById('notice'); n.textContent = 'Test message'; document.getElementById('noticeWrap').hidden = false; }")
        await pg.click('#noticeX')
        check(await pg.evaluate("() => document.getElementById('noticeWrap').hidden"), 'notice dismisses')
        check(not errs, 'no page errors %s' % errs[:2])
        await b.close()
asyncio.run(main())
print('errors', errors); sys.exit(1 if errors else 0)
