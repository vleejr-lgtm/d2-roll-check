"""05J: Loadouts wording follows the real sync mode (browser only, cloud off, synced, pending, offline, error, conflict);
an unsent edit is never called synced; no contradictory 'no cloud sync' text when sync is on."""
import sys, os
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
CASES = [
 ('browser', None, None, 'no cloud sync'),
 ('checking', {'cloud': 1}, None, 'checking'),
 ('local', {'cloud': 1}, {'enabled': False, 'status': 'local'}, 'sync is off'),
 ('synced', {'cloud': 1}, {'enabled': True, 'status': 'ok', 'lastSync': 1764000000000, 'conflicts': []}, 'synced to your account'),
 ('pending', {'cloud': 1}, {'enabled': True, 'status': 'pending', 'conflicts': []}, 'saving'),
 ('error', {'cloud': 1}, {'enabled': True, 'status': 'error', 'conflicts': []}, 'failed'),
 ('conflict', {'cloud': 1}, {'enabled': True, 'status': 'ok', 'conflicts': [{}]}, 'need a choice'),
]
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--disable-web-security']); c = b.new_context(); p = c.new_page(); errs = []
    p.on('pageerror', lambda e: errs.append(str(e)))
    p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
    p.goto('file:///' + root + '/loadouts.html'); p.wait_for_timeout(500)
    for k, cfg, sync, word in CASES:
        r = p.evaluate("([cfg, sync]) => { window.D2RC_CONFIG = cfg || {}; window.D2RC_CLOUD = cfg ? { sync } : undefined; const w = syncWords(); return [w.k, w.head, w.foot]; }", [cfg, sync])
        check(r[0] == k and word in (r[1] + r[2]).lower(), '%s: %s' % (k, r[1][:80]))
        if k != 'browser': check('no cloud sync' not in (r[1] + r[2]).lower() and 'not synchronized anywhere' not in (r[1] + r[2]).lower(), k + ': no contradictory browser-only text')
        if k in ('pending', 'error', 'conflict', 'local', 'checking'): check('synced to your account across' not in r[1], k + ': not called synced')
    off = p.evaluate("() => { window.D2RC_CONFIG = {cloud:1}; window.D2RC_CLOUD = {sync:{enabled:true,status:'ok',conflicts:[]}}; Object.defineProperty(navigator,'onLine',{value:false,configurable:true}); return syncWords().k; }")
    check(off == 'offline', 'offline is its own state')
    check(not errs, 'no page errors %s' % errs[:2])
    b.close()
print('errors', errors); sys.exit(1 if errors else 0)
