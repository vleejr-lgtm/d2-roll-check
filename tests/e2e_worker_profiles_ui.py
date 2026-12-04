"""05J: the worker profile control (Eco / Balanced / Turbo): radio group, default Balanced, saved preference, no search started."""
import sys, os
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
with sync_playwright() as pw:
    b = getattr(pw, os.environ.get('BROWSER', 'chromium')).launch(args=['--disable-web-security'] if os.environ.get('BROWSER', 'chromium') == 'chromium' else []); c = b.new_context(viewport={'width': 375, 'height': 800}); p = c.new_page(); errs = []
    p.on('pageerror', lambda e: errs.append(str(e)))
    p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
    p.goto('file:///' + root + '/loadouts.html'); p.wait_for_timeout(500)
    h = p.evaluate("() => OptView.workersHtml()")
    check('role="radiogroup"' in h and h.count('role="radio"') == 3 and 'aria-checked="true" data-opworkers="balanced"' in h, 'radio group, Balanced is the default')
    check('The same results at any speed' in h and 'worker' in h, 'says the results do not change')
    p.evaluate("() => { ArmorOptimizer.setWorkerProfile('eco'); }")
    check('aria-checked="true" data-opworkers="eco"' in p.evaluate("() => OptView.workersHtml()") and p.evaluate("() => localStorage.getItem('optWorkers')") == 'eco', 'choice is saved and shown')
    check(p.evaluate("() => ArmorOptimizer.setWorkerProfile('warp')") is False and p.evaluate("() => ArmorOptimizer.workerProfile()") == 'eco', 'invalid profile refused')
    check(p.evaluate("() => ArmorOptimizer.workerCount(ArmorOptimizer.workerProfile(), 16)") == 1, 'eco uses one worker even on 16 cores')
    check(not errs, 'no page errors %s' % errs[:2])
    b.close()
print('errors', errors); sys.exit(1 if errors else 0)
