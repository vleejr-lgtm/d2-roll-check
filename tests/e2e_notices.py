"""05J: notifications are compact and dismissible; technical lines (URLs) sit under Details; the whole message is kept and no
cause is guessed; a short info notice has no Details; real errors are never hidden."""
import sys, os, re
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
MSG = 'Could not download Bungie API. Check your connection, then try Refresh again.\nYour browser could not reach Bungie, so nothing was read and nothing was changed. Your saved data is untouched. Check your internet connection, then use Refresh.'
with sync_playwright() as pw:
    b = getattr(pw, os.environ.get('BROWSER', 'chromium')).launch(args=['--disable-web-security'] if os.environ.get('BROWSER', 'chromium') == 'chromium' else [])
    for w in (375, 1280):
        c = b.new_context(viewport={'width': w, 'height': 800}); p = c.new_page(); errs = []
        p.on('pageerror', lambda e: errs.append(str(e)))
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.goto('file:///' + root + '/vault.html'); p.wait_for_timeout(500)
        # the message and its technical lines the way net() produces them (core.js: err.message, lastNet)
        p.evaluate("([a, b]) => { lastNet = { msg: a, more: b }; setStatus(a, true); }", MSG.split(chr(10), 1) if False else [MSG.split(chr(10))[0], chr(10).join(MSG.split(chr(10))[1:])]); p.wait_for_timeout(400)
        box = p.locator('#noticeStack .statusbox')
        h = p.evaluate("() => Math.round(document.querySelector('#noticeStack .statusbox').getBoundingClientRect().height)")
        check(box.get_attribute('class').count('live') == 1 and h <= 72, '%d: error notice is compact (%dpx)' % (w, h))
        check(p.locator('.stdet').first.is_visible() and p.locator('.stcopy').is_visible(), '%d: Details and Copy offered' % w)
        txt = p.inner_text('#status'); vis = p.evaluate("() => document.querySelector('#noticeStack .statusbox').innerText")
        check('Could not download Bungie API' in txt and 'Refresh' in txt, '%d: plain summary with a next step' % w)
        check('http' not in vis and 'Platform' not in vis and 'GetMembershipsForCurrentUser' not in vis and 'TypeError' not in vis, '%d: no URL, endpoint or technical line on screen by default' % w)
        check('ad blocker' not in vis and 'firewall' not in vis, '%d: no guessed cause' % w)
        check(p.evaluate("() => document.getElementById('status').dataset.more") == MSG.split(chr(10), 1)[1], '%d: the technical lines are kept, not dropped' % w)
        check(p.get_attribute('#status', 'role') == 'alert', '%d: errors are announced as alert' % w)
        p.locator('.stdet').first.click(); p.wait_for_timeout(150)
        mt = p.inner_text('.stmore')
        check(p.get_attribute('.stdet', 'aria-expanded') == 'true' and 'nothing was changed' in mt and 'Refresh' in mt, '%d: Details explains in plain words what happened and what to do' % w)
        check(not re.search(r'https?://|Platform|/Destiny2|/User/|TypeError|Failed to fetch|GetMembership', mt), '%d: even expanded, Details has no URL, endpoint or browser error text' % w)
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
