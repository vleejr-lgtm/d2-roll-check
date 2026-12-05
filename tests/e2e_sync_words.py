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
 ('reconnect', {'cloud': 1}, {'enabled': True, 'status': 'reconnect', 'conflicts': []}, 'sign in again'),
 ('offline', {'cloud': 1}, {'enabled': True, 'status': 'offline', 'conflicts': []}, 'offline'),
]
with sync_playwright() as pw:
    b = getattr(pw, os.environ.get('BROWSER', 'chromium')).launch(args=['--disable-web-security'] if os.environ.get('BROWSER', 'chromium') == 'chromium' else []); c = b.new_context(); p = c.new_page(); errs = []
    p.on('pageerror', lambda e: errs.append(str(e)))
    p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
    p.goto('file:///' + root + '/loadouts.html'); p.wait_for_timeout(500)
    for k, cfg, sync, word in CASES:
        r = p.evaluate("([cfg, sync]) => { window.D2RC_CONFIG = cfg || {}; window.D2RC_CLOUD = cfg ? { sync } : undefined; const w = syncWords(); return [w.k, w.head, w.foot]; }", [cfg, sync])
        check(r[0] == k and word in (r[1] + r[2]).lower(), '%s: %s' % (k, r[1][:80]))
        if k != 'browser': check('no cloud sync' not in (r[1] + r[2]).lower() and 'not synchronized anywhere' not in (r[1] + r[2]).lower(), k + ': no contradictory browser-only text')
        if k in ('pending', 'error', 'conflict', 'local', 'checking', 'reconnect', 'offline'): check('synced to your account across' not in r[1], k + ': not called synced')
    off = p.evaluate("() => { window.D2RC_CONFIG = {cloud:1}; window.D2RC_CLOUD = {sync:{enabled:true,status:'ok',conflicts:[]}}; Object.defineProperty(navigator,'onLine',{value:false,configurable:true}); return syncWords().k; }")
    check(off == 'offline', 'offline is its own state')
    # 05J: Settings and the Import page follow the same mode (this browser only, synced, cloud off, offline, error)
    MODES = [('browser', None, None, 'in this browser'), ('synced', {'cloud': 1}, {'enabled': True, 'status': 'ok', 'conflicts': []}, 'your account'), ('local', {'cloud': 1}, {'enabled': False, 'status': 'local'}, 'cloud sync is off'),
             ('error', {'cloud': 1}, {'enabled': True, 'status': 'error', 'conflicts': []}, 'failed')]
    for page, fn in (('index.html#settings', "() => { renderSettings(); return document.getElementById('setWhere').textContent; }"), ('migrate.html', "() => { mgLead(); return document.getElementById('mgLead').textContent; }")):
        p.goto('file:///' + root + '/' + page); p.wait_for_timeout(600)
        for k, cfg, sync, word in MODES:
            t = p.evaluate("([cfg, sync, fn]) => { window.D2RC_CONFIG = cfg || {}; window.D2RC_CLOUD = cfg ? { sync } : undefined; Object.defineProperty(navigator, 'onLine', { value: true, configurable: true }); return eval('(' + fn + ')')(); }", [cfg, sync, fn])
            w = 'between browsers' if (page == 'migrate.html' and k == 'browser') else word
            check(w in t, '%s (%s): %s' % (page.split('.')[0], k, t[:90]))
            if k != 'browser': check('move it between browsers' not in t and 'only in this browser' not in t.replace('in this browser only, because cloud sync is off', ''), '%s (%s): no browser-only claim when sync is on' % (page.split('.')[0], k))
    # 05K.1: Home has no sync row; Needs attention names sync only when you have to act, and only for this account
    p.goto('file:///' + root + '/index.html'); p.wait_for_timeout(600)
    p.evaluate("() => { localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'t', exp:Date.now()+36e5, bnetId:'1'})); localStorage.setItem('acctOwner','1:2'); }")
    def attn(sync, owner='1:2', signed=True):
        return p.evaluate("([sync, owner, signed]) => { window.D2RC_CONFIG = {cloud:1}; window.D2RC_CLOUD = { sync, session: { signedIn: signed, owner } }; homeSyncAttn(); homeSyncAttn(); return [...document.querySelectorAll('#homeAttn [data-syncattn]')].map(e => e.textContent); }", [sync, owner, signed])
    S = lambda status, enabled=True, conflicts=0: {'enabled': enabled, 'status': status, 'conflicts': [{}] * conflicts}
    for name, s in (('a conflict', S('conflict', conflicts=2)), ('a needed sign-in', S('reconnect')), ('a cloud reset', S('reset', False))):
        r = attn(s); check(len(r) == 1 and 'Cloud Sync' in r[0], 'Needs attention shows %s once (%s)' % (name, r))
    for name, s in (('synced', S('synced')), ('saving', S('pending')), ('offline', S('offline')), ('a retried failure', S('error')), ('sync turned off', S('local', False))):
        check(attn(s) == [], 'nothing under Needs attention when %s' % name)
    check(attn(S('conflict', conflicts=1), owner='9:9') == [] and attn(S('conflict', conflicts=1), signed=False) == [], 'never for another account or signed out')
    # cloud mode keeps a marker in auth, never a token: the row must still appear with it
    p.evaluate("() => localStorage.setItem('auth', JSON.stringify({token:'cloud-session', exp:Date.now()+36e5, bnetId:'1', cloud:1}))")
    check(len(attn(S('reconnect'))) == 1, 'Needs attention works with the cloud mode sign-in marker')
    check(p.evaluate("document.getElementById('homeSync') === null && !/Cloud Sync/.test(document.getElementById('homeChars').parentElement.textContent)"), 'Guardian status has no sync row')
    check(not errs, 'no page errors %s' % errs[:2])
    b.close()
print('errors', errors); sys.exit(1 if errors else 0)
