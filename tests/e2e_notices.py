"""05J: notifications are compact and dismissible; technical lines (URLs) sit under Details; the whole message is kept and no
cause is guessed; a short info notice has no Details; real errors are never hidden."""
import sys, os
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
MSG = 'Could not download Bungie API (/User/GetMembershipsForCurrentUser).\nURL: https://www.bungie.net/Platform/User/GetMembershipsForCurrentUser/\nThe browser reported: TypeError: Failed to fetch. The browser console (F12) has more.'
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--disable-web-security'])
    for w in (375, 1280):
        c = b.new_context(viewport={'width': w, 'height': 800}); p = c.new_page(); errs = []
        p.on('pageerror', lambda e: errs.append(str(e)))
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.goto('file:///' + root + '/vault.html'); p.wait_for_timeout(500)
        p.evaluate("m => setStatus(m, true)", MSG); p.wait_for_timeout(400)
        box = p.locator('#noticeStack .statusbox')
        h = p.evaluate("() => Math.round(document.querySelector('#noticeStack .statusbox').getBoundingClientRect().height)")
        check(box.get_attribute('class').count('live') == 1 and h <= 72, '%d: error notice is compact (%dpx)' % (w, h))
        check(p.locator('.stdet').first.is_visible() and p.locator('.stcopy').is_visible(), '%d: Details and Copy offered' % w)
        txt = p.inner_text('#status'); full = p.evaluate("() => document.getElementById('status').textContent")
        check('GetMembershipsForCurrentUser' in txt, '%d: summary names the real failing call' % w)
        check('ad blocker' not in full and 'firewall' not in full, '%d: no guessed cause' % w)
        check(full.strip() == MSG, '%d: whole message kept in #status (nothing hidden from assistive tech)' % w)
        check(p.get_attribute('#status', 'role') == 'alert', '%d: errors are announced as alert' % w)
        p.locator('.stdet').first.click(); p.wait_for_timeout(150)
        check(p.get_attribute('.stdet', 'aria-expanded') == 'true' and 'https://www.bungie.net/Platform/User' in p.inner_text('#status'), '%d: Details shows the URL and technical line' % w)
        r = p.evaluate("() => { const r = document.querySelector('#noticeStack .statusbox').getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom, innerWidth, innerHeight]; }")
        check(r[0] >= 0 and r[1] <= r[4] + 0.5 and r[2] >= 0 and r[3] <= r[5], '%d: expanded notice stays inside the viewport' % w)
        p.locator('.stclose').click(); p.wait_for_timeout(300)
        check('live' not in (box.get_attribute('class') or ''), '%d: dismissible' % w)
        p.evaluate("() => setStatus('Ready.')"); p.wait_for_timeout(300)
        check(not p.locator('.stdet').first.is_visible(), '%d: short info notice has no Details' % w)
        check(not errs, '%d: no page errors %s' % (w, errs[:2]))
        c.close()
    b.close()
print('errors', errors); sys.exit(1 if errors else 0)
