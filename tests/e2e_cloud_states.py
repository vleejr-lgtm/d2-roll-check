"""Every sync state as a player sees it: the chip and the sentence in Settings, the account menu, the words on Loadouts, Settings and
Home. "Synced" stands only where nothing is missing. The real cloudui.js, cloud.css and core.js on the real page; the state is put in
by hand (no server, no network). Screenshots at 1440 and 390 px in tests/out/. SHOTS=1 also writes one picture for each state."""
import os, sys
from playwright.sync_api import sync_playwright
from _paths import REPO, OUT
ROOT = str(REPO).replace(chr(92), '/'); os.makedirs(str(OUT), exist_ok=True)
errors = []
def check(c, m, x=''):
    print('OK ' if c else 'BAD', m, '' if c else str(x)[:400])
    if not c: errors.append(m)
OWNER, NOW = '1:2', 1767225600000
def S(status, **k): return dict({'enabled': True, 'status': status, 'pending': 0, 'kept': 0, 'keptHere': 0, 'wait': None, 'conflicts': [], 'localOnly': [], 'removed': [], 'lastSync': NOW, 'error': None, 'unread': 0}, **k)
def L(*r, kind='note', older=False): return [{'key': (kind + '/lo_state_%06d' if kind == 'build' else kind + '/69175290000000%04d') % i, 'reason': x, 'older': older and x != 'not_chosen'} for i, x in enumerate(r)]
W = lambda why: {'why': why, 'until': NOW + 43200000}
# name, sync state, session, chip, words that must be in the panel, words Loadouts shows, k of syncWords
CASES = [
 ('synced', S('synced'), 'Synced', ['is in your cloud data', 'Last complete sync'], 'synced to your account', 'synced'),
 ('kept_by_choice', S('synced', keptHere=3, localOnly=L('not_chosen', 'not_chosen', 'not_chosen')), 'Synced', ['except 3 records you chose to keep only on this device', 'Only on this device (3)'], 'synced to your account', 'synced'),
 ('deferred_daily', S('deferred', pending=124, wait=W('daily_sync_limit'), lastSync=None), 'Waiting, not all sent', ["Today's sync limit is reached. 124 changes stay on this device and go when you open the app after", 'No complete sync on this device yet'], '124 changes wait in this browser for the sync limit', 'deferred'),
 ('deferred_busy', S('deferred', pending=1, wait=W('service_sync_limit')), 'Waiting, not all sent', ['Sync is busy today. 1 change stays on this device and goes when'], '1 change waits in this browser for the sync limit', 'deferred'),
 ('deferred_room', S('deferred', pending=2, wait=W('storage_full')), 'Waiting, not all sent', ['no room for more', 'Deleting saved builds still goes through. 2 changes stay on this device', 'next try'], '2 changes wait in this browser for room in the cloud', 'deferred'),
 ('partial', S('partial', kept=2, keptHere=1, localOnly=L('not_chosen', 'not_a_note', 'quota')), 'Not all synced', ['2 records are not in your cloud data', 'Nothing is lost', 'cannot store it as it is. Change it and it syncs by itself', 'limit for item notes is reached'], '2 records could not be synced', 'partial'),
 ('older_version', S('partial', kept=1, localOnly=L('not_a_note', older=True)), 'Not all synced', ['The latest version of 1 record is not in your cloud data', 'The cloud keeps the version before'], '1 record could not be synced', 'partial'),
 ('unconfirmed', S('partial', kept=1, localOnly=L('unconfirmed_upload', kind='build')), 'Not confirmed', ['It is not known whether 1 record arrived', 'It stays on this device', 'Upload as a copy'], 'not known whether 1 record arrived', 'unconfirmed'),
 ('partial_and_unconfirmed', S('partial', kept=2, localOnly=L('unconfirmed_upload', 'too_large', kind='build')), 'Not all synced', ['1 record is not in your cloud data', 'whether 1 record arrived', 'Too large for the cloud. Make it smaller'], '1 record could not be synced; it is not known whether 1 record arrived', 'partial'),
 ('gear_not_read', S('unread', unread=7), 'Gear not read yet', ['7 tags and notes are waiting', 'has not read your gear yet', 'Open My Weapons or the Vault once'], 'once this browser has read your gear', 'unread'),
 ('offline', S('offline', pending=3), 'Offline', ['cannot be reached', '3 changes stay on this device', 'tries again by itself'], 'offline', 'offline'),
 ('signed_out_by_server', S('reconnect', pending=3), 'Sign in again', ['sync again after you sign in. 3 changes wait'], 'sign in again', 'reconnect'),
 ('error', S('error', error='bad_ops', pending=1), 'Sync problem', ['did not finish. 1 change stays', 'Use Sync now to try again'], 'failed', 'error'),
 ('pending', S('pending', pending=1, error='rate_limited'), 'Waiting to send', ['1 change waits to be sent', 'tries again by itself'], 'saving', 'pending'),
 ('conflict_and_waiting', S('conflict', pending=4, wait=W('daily_sync_limit'), conflicts=[{'key': 'note/1', 'reason': 'changed', 'remote': {'rev': 2, 'deleted': False, 'body': {'note': 'there'}}}]), 'Conflict', ['1 record was changed on two devices. Choose a version below', '4 changes stay on this device', 'Changed on two devices (1)', 'Keep both'], '1 change needs your choice', 'conflict'),
 ('syncing', S('syncing', pending=124), 'Syncing', ['Sending 124 changes', 'You can close this page at any time'], '124 changes wait to be sent', 'pending'),
 ('syncing_nothing', S('syncing'), 'Syncing', ['Checking for changes', 'You can close this page'], 'saving', 'pending'),
 ('conflict_and_pending', S('conflict', pending=4, conflicts=[{'key': 'note/1', 'reason': 'changed', 'remote': {'rev': 2, 'deleted': False, 'body': {'note': 'there'}}}]), 'Conflict', ['1 record was changed on two devices', '4 changes wait to be sent'], '4 changes wait', 'conflict'),
 ('partial_and_unread', S('partial', kept=1, unread=7, localOnly=L('too_large', kind='build')), 'Not all synced', ['1 record is not in your cloud data', '7 tags and notes are waiting'], 'tags and notes sync once', 'partial'),
 ('offline_and_refused', S('offline', pending=2, kept=1, localOnly=L('too_large', kind='build')), 'Offline', ['2 changes stay on this device', '1 record is not in your cloud data'], '1 record could not be synced', 'offline'),
 ('says_synced_but_is_not', S('synced', pending=2, unread=1), 'Waiting to send', ['2 changes wait to be sent', '1 tag or note is waiting'], '2 changes wait', 'pending'),
 ('unconfirmed_notes', S('partial', kept=2, localOnly=L('unconfirmed_upload', 'unconfirmed_upload')), 'Not confirmed', ['whether 2 tags and notes arrived', 'They stay on this device and go again with the next sync'], 'not known whether 2 records arrived', 'unconfirmed'),
 ('unconfirmed_builds', S('partial', kept=2, localOnly=L('unconfirmed_upload', 'unconfirmed_upload', kind='build')), 'Not confirmed', ['whether 2 records arrived', 'upload them as copies below'], 'not known whether 2 records arrived', 'unconfirmed'),
 ('offline_and_told_to_wait', S('offline', pending=3, wait=W('daily_sync_limit')), 'Offline', ['cannot be reached', "Today's sync limit is reached. 3 changes stay on this device"], 'offline', 'offline'),
 ('conflict_while_sending', S('syncing', pending=4, conflicts=[{'key': 'note/1', 'reason': 'changed', 'remote': {'rev': 2, 'deleted': False, 'body': {'note': 'there'}}}]), 'Syncing', ['1 record was changed on two devices', 'Sending 4 changes', 'You can close this page at any time'], '4 changes wait', 'conflict'),
 ('off', S('local', enabled=False), 'Local only', ['Turn on sync'], 'sync is off', 'local'),
 ('unknown', S('something_new'), 'Not confirmed', ['is not confirmed. Use Sync now to check'], 'not confirmed', 'unknown'),
]
STUB = """([sync, owner, signed]) => { window.D2RC_CONFIG = { cloud: 1 };
  const M = window.D2RC_CLOUD = window.D2RC_CLOUD && D2RC_CLOUD.__test ? D2RC_CLOUD : { __test: 1, fns: [], onChange(f){ this.fns.push(f); }, searchesOn: () => false, engine: null, api: {}, ready: async () => {} };
  M.session = signed ? { signedIn: true, owner, provider: 'ok', session: { trusted: true, expiresAt: %d } } : { signedIn: false }; M.sync = signed ? sync : null; }""" % (NOW + 9 * 86400000)
def draw(p, sync, signed=True):
    # the panel is drawn a moment after a change: wait until it really was drawn again
    p.evaluate("() => { const e = document.getElementById('cloudPanel'); window.__drawn = false; const o = new MutationObserver(() => { window.__drawn = true; o.disconnect(); }); o.observe(e, { childList: true }); }")
    p.evaluate(STUB, [sync, OWNER, signed]); p.evaluate("() => { D2RC_CLOUD.fns.forEach(f => f()); }"); p.wait_for_function('window.__drawn')
with sync_playwright() as pw:
    BROWSER = os.environ.get('BROWSER', 'chromium'); b = getattr(pw, BROWSER).launch(args=['--disable-web-security'] if BROWSER == 'chromium' else [])
    for width, height in ((1440, 1000), (390, 844)):
        c = b.new_context(viewport={'width': width, 'height': height}, timezone_id='America/Los_Angeles', locale='en-US', reduced_motion='reduce'); p = c.new_page(); errs = []
        p.on('pageerror', lambda e: errs.append(str(e))); p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.goto('file:///' + ROOT + '/index.html#settings'); p.wait_for_selector('#setCloud', state='attached')
        p.evaluate(STUB, [CASES[0][1], OWNER, True]); p.add_style_tag(path=ROOT + '/cloud/cloud.css'); p.add_script_tag(path=ROOT + '/cloud/cloudui.js')
        p.wait_for_selector('#cloudPanel .cl-state')
        first = True
        for key, sync, chip, words, loadouts, k in CASES:
            draw(p, sync); r = p.evaluate("() => { const e = document.getElementById('cloudPanel'), c = e.querySelector('.cl-state'); return { chip: c.textContent, menu: (document.querySelector('#clMenu .cl-state') || {}).textContent, text: e.innerText, color: getComputedStyle(c).color, w: syncWords(), wide: document.documentElement.scrollWidth > innerWidth + 1 || [...e.querySelectorAll('.cl-state, .iwarn, button')].some(x => x.getBoundingClientRect().right > innerWidth + 1), live: (document.getElementById('clLive') || {}).textContent, liveEl: document.querySelectorAll('[role=status]#clLive').length, prim: [...e.querySelectorAll('button.primary')].length }; }")
            at = '%s at %d px: ' % (key, width)
            check(r['chip'] == chip and r['menu'] == chip, at + 'chip and account menu say "%s"' % chip, [r['chip'], r['menu']])
            check(all(w in r['text'] for w in words), at + 'the sentence says what it means and what to do', r['text'][:900])
            check((r['chip'] == 'Synced') == (key in ('synced', 'kept_by_choice')) and (r['w']['k'] == 'synced') == (key in ('synced', 'kept_by_choice')), at + 'synced is said only when it is true', [r['chip'], r['w']['k']])
            check(k == 'synced' or 'synced to your account' not in (r['w']['head'] + r['w']['foot'] + r['w']['where']), at + 'nothing on the page claims more', r['w'])
            check(r['liveEl'] == 1 and (r['live'] == '' if first else sync['status'] == 'syncing' or r['live'].count(chip) == 1), at + ('says nothing when the page opens' if first else 'read out once, in a region that stays'), r['live']); first = False
            for part in ('head', 'foot'):
                if sync['enabled'] and sync['pending'] and sync['status'] not in ('reconnect', 'error', 'offline'): check('%d change' % sync['pending'] in r['w'][part], at + 'the %s on Loadouts names what waits' % part, r['w'])
                if sync['kept']: check('Settings' in r['w'][part], at + 'the %s on Loadouts points to what is missing' % part, r['w'])
            check(r['w']['k'] == k and loadouts in (r['w']['head'] + r['w']['foot']).lower(), at + 'Loadouts says the same', r['w'])
            if sync['status'] in ('offline', 'reconnect', 'error'): check('still arrive' not in r['text'], at + 'does not say that changes arrive', r['text'][:600])
            if key.startswith('unconfirmed_n'): check('as a copy' not in r['text'] and 'as copies' not in r['text'], at + 'no word of copies where there are none', r['text'][:600])
            check('_' not in r['text'].replace('cl_', '') and 'undefined' not in r['text'] and 'null' not in r['text'], at + 'no internal word', r['text'][:600])
            check(not r['wide'] and r['prim'] <= 1, at + 'nothing is cut off, at most one gold button', [r['wide'], r['prim']])
            if sync['kept']: check(p.evaluate("document.getElementById('clLocalOnly').open && !/You chose/.test(document.querySelector('#clLocalOnly li').textContent)"), at + 'the list is open and starts with what needs you')
            side = p.evaluate("() => { const d = document.getElementById('clLocalOnly'); if (!d || !d.open) return ''; const l = d.querySelector('.cl-rows').getBoundingClientRect(); return [...d.querySelectorAll('[data-cluploadall], .drawer-body > p')].filter(b => b.getBoundingClientRect().bottom > l.top).map(b => b.textContent).join() || (l.width < d.clientWidth * .8 ? 'narrow list' : ''); }"); check(not side, at + 'the list has the full width, nothing stands beside it', side)
            if os.environ.get('SHOTS'): p.locator('#cloudPanel').screenshot(path=os.path.join(str(OUT), 'sync_%s_%d.png' % (key, width)))
        same = p.evaluate("() => { const l = document.getElementById('clLive'); window.__n = 0; new MutationObserver(m => window.__n += m.length).observe(l, { childList: true, characterData: true, subtree: true }); return true; }"); draw(p, CASES[-1][1]); draw(p, CASES[-1][1]); check(p.evaluate('window.__n') == 0, '%d px: drawing the same state again is not read out again' % width)
        # the buttons do not move while a run goes on
        top = "() => ['now', 'off'].map(k => Math.round(document.querySelector('[data-cl=\"' + k + '\"]').getBoundingClientRect().top + scrollY)).join()"
        for name, a, z in (('synced', S('synced'), S('syncing')), ('partial', CASES[5][1], dict(CASES[5][1], status='syncing')), ('waiting', CASES[2][1], dict(CASES[2][1], status='syncing')), ('first upload', S('syncing', pending=2000), S('syncing', pending=25))):
            draw(p, a); before = p.evaluate(top); draw(p, z); mid = p.evaluate(top); draw(p, a); check(before == mid == p.evaluate(top), '%d px: %s, a run and back: the buttons stay where they are' % (width, name), [before, mid])
        # the keyboard stays where it is when the panel is drawn again, and never falls out of it
        draw(p, CASES[5][1]); where = "() => { const e = document.activeElement; return e.dataset.cl || e.dataset.clupload || e.id || e.tagName; }"
        p.locator('[data-cl="now"]').focus(); draw(p, S('syncing')); draw(p, S('synced')); check(p.evaluate(where) == 'now', '%d px: focus stays on Sync now through a run' % width, p.evaluate(where))
        draw(p, CASES[5][1]); u = p.locator('[data-clupload]').first; u.focus(); draw(p, S('synced')); check(p.evaluate(where) == 'clSync', '%d px: a button that is gone hands the focus to the sync heading' % width, p.evaluate(where))
        p.locator('#clSearches').focus(); p.keyboard.press('Shift+Tab'); p.keyboard.press('Tab'); ring = p.evaluate("() => { const s = getComputedStyle(document.activeElement); return [document.activeElement.id, s.outlineStyle, parseFloat(s.outlineWidth)]; }"); check(BROWSER == 'webkit' or ring[0] == 'clSearches' and ring[1] == 'solid' and ring[2] >= 2, '%d px: the checkbox shows the keyboard focus' % width, ring)
        # many records: closed, bounded, said, and one button for all of a kind
        many = S('partial', kept=124, localOnly=L(*['unconfirmed_upload'] * 124, kind='build')); draw(p, many); check(p.evaluate("!document.getElementById('clLocalOnly').open && document.getElementById('cloudPanel').offsetHeight < 1500"), '%d px: 124 records do not open by themselves' % width, p.evaluate("document.getElementById('cloudPanel').offsetHeight"))
        p.evaluate("() => { document.getElementById('clLocalOnly').open = true; }"); x = p.evaluate("() => { const e = document.getElementById('clLocalOnly'), b = e.querySelector('[data-cluploadall]'); return [e.textContent.includes('Showing 100 of 124'), b && b.textContent, [...e.querySelectorAll('[data-clupload]')].every(q => document.getElementById(q.getAttribute('aria-describedby')))]; }"); check(x == [True, 'Upload as copies (124)', True], '%d px: says that 100 of 124 are shown, offers all at once, every button says which record' % width, x)
        # pressing: progress is visible, the result is said, also when it is the same again
        p.evaluate("() => { window.__said = []; window.setStatus = m => __said.push(m); D2RC_CLOUD.engine = { upload: async () => {} }; D2RC_CLOUD.run = () => new Promise(r => { const s = D2RC_CLOUD.sync; D2RC_CLOUD.sync = Object.assign({}, s, { status: 'syncing' }); D2RC_CLOUD.fns.forEach(f => f()); setTimeout(() => { window.__chip = document.querySelector('#cloudPanel .cl-state').textContent; D2RC_CLOUD.sync = s; D2RC_CLOUD.fns.forEach(f => f()); r(s); }, 200); }); }")
        draw(p, S('partial', kept=1, localOnly=L('quota', kind='build'))); p.locator('[data-clupload]').click(); p.wait_for_function('__said.length === 1'); check(p.evaluate('__chip') == 'Syncing' and p.evaluate('__said[0]') == 'Still not accepted. The limit for builds is reached. Delete some, then try again.', '%d px: trying again shows the run and says that it was refused again' % width, p.evaluate('[__chip, __said]'))
        draw(p, S('synced')); p.locator('[data-cl="now"]').focus(); p.keyboard.press('Enter'); p.wait_for_function('__said.length === 2'); check(p.evaluate('__said[1]') == 'Sync: Synced.' and p.evaluate(where) == 'now', '%d px: Sync now by keyboard says its result and keeps the focus' % width, p.evaluate('[__said, document.activeElement.outerHTML.slice(0, 80)]')); p.evaluate('() => { D2RC_CLOUD.engine = null; }')
        draw(p, CASES[5][1]); check(p.evaluate("document.querySelectorAll('#clLocalOnly [data-clupload]').length") == 1, '%d px: no button where pressing it can change nothing' % width)
        # closed stays closed while the panel is drawn again
        draw(p, CASES[5][1]); p.locator('#clLocalOnly summary').click(); p.wait_for_function("!document.getElementById('clLocalOnly').open"); draw(p, CASES[5][1]); check(p.evaluate("!document.getElementById('clLocalOnly').open"), '%d px: a list you closed stays closed' % width)
        draw(p, S('partial', kept=3, localOnly=CASES[5][1]['localOnly'] + L('too_large', kind='build'))); check(p.evaluate("document.getElementById('clLocalOnly').open"), '%d px: until something new needs you' % width)
        draw(p, S('synced')); draw(p, S('partial', kept=4, localOnly=L(*['quota'] * 4, kind='build'))); p.evaluate("() => { document.getElementById('clLocalOnly').open = true; }"); p.locator('[data-clupload]').first.focus(); draw(p, S('partial', kept=124, localOnly=L(*['quota'] * 124, kind='build'))); check(p.evaluate(where) == 'clSync', '%d px: a button hidden in a list that closed hands the focus to the sync heading' % width, p.evaluate(where))
        # a list that opened by itself closes when it grows; one the player opened stays
        few, lots = S('partial', kept=4, localOnly=L(*['too_large'] * 4, kind='build')), S('partial', kept=124, localOnly=L(*['too_large'] * 124, kind='build')); isopen = "document.getElementById('clLocalOnly').open"
        draw(p, S('synced')); draw(p, few); one = p.evaluate(isopen); draw(p, lots); two = p.evaluate(isopen); p.locator('#clLocalOnly summary').click(); draw(p, lots); check([one, two, p.evaluate(isopen)] == [True, False, True], '%d px: a list that grew is closed again, one you opened stays open' % width, [one, two, p.evaluate(isopen)])
        # all of a kind: one call with the whole list, shown as a run at once, and a run follows even when marking fails
        p.evaluate("() => { window.__up = []; window.__runs = 0; D2RC_CLOUD.engine = { upload: async k => { __up.push(k); window.__chip = document.querySelector('#cloudPanel .cl-state').textContent; window.__box = document.getElementById('clSearches').disabled; throw new Error('storage'); } }; D2RC_CLOUD.run = async () => { __runs++; }; window.setStatus = () => {}; }")
        draw(p, S('partial', kept=124, localOnly=L(*['quota'] * 124, kind='build'))); p.evaluate("() => { document.querySelector('[data-cluploadall]').click(); }"); p.wait_for_function('__runs === 1')
        p.wait_for_function("!document.getElementById('clSearches').disabled"); check(p.evaluate('__box'), '%d px: what is synced cannot be changed in the middle of a run' % width)
        check(p.evaluate("__up.length === 1 && __up[0].length === 124 && __chip === 'Syncing'"), '%d px: all of a kind go in one step, shown as a run, and a failure does not leave them waiting' % width, p.evaluate('[__up.length, __up[0].length, __chip]'))
        # keyboard and touch size
        small = p.evaluate("() => [...document.querySelectorAll('#cloudPanel button')].filter(x => x.offsetParent && x.getBoundingClientRect().height < 32).map(x => x.textContent)"); check(not small, '%d px: controls are at least 32 px tall' % width, small)
        draw(p, None, signed=False); t = p.inner_text('#cloudPanel'); check('Sign in with Bungie' in t and 'Synced' not in t and p.evaluate("syncWords().k") == 'local', '%d px: signed out: asks to sign in, says nothing about sync' % width, t[:300])
        # contrast of every state colour on the panel
        low = p.evaluate("""() => { const lum = c => { const [r, g, b] = c.match(/[\\d.]+/g).slice(0, 3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
          const bg = (e => { while (e){ const c = getComputedStyle(e).backgroundColor; if (!/rgba\\(.*, 0(\\.\\d+)?\\)|transparent/.test(c)) return c; e = e.parentElement; } return 'rgb(10,11,13)'; })(document.getElementById('cloudPanel'));
          return ['good', 'warn', 'bad', 'off'].map(k => { const s = document.createElement('span'); s.className = 'cl-state cl-' + k; document.getElementById('cloudPanel').appendChild(s); const a = lum(getComputedStyle(s).color), z = lum(bg); s.remove(); return [k, (Math.max(a, z) + .05) / (Math.min(a, z) + .05)]; }).filter(x => x[1] < 4.5); }"""); check(not low, '%d px: state colours are readable (4.5 to 1)' % width, low)
        check(not errs, '%d px: no page errors' % width, errs[:2]); c.close()
    # Home: only what needs you
    p = b.new_context().new_page(); p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_()); p.goto('file:///' + ROOT + '/index.html'); p.wait_for_selector('#homeAttn', state='attached')
    p.evaluate("() => { localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'cloud-session', exp:Date.now()+36e5, bnetId:'1', cloud:1})); localStorage.setItem('acctOwner','1:2'); }")
    for key, sync, *_ in CASES:
        p.evaluate(STUB, [sync, OWNER, True]); a = p.evaluate("() => { homeSyncAttn(); return [...document.querySelectorAll('#homeAttn [data-syncattn]')].map(e => e.textContent); }")
        need = key in ('partial', 'unconfirmed', 'partial_and_unconfirmed', 'older_version', 'signed_out_by_server', 'conflict_and_waiting', 'conflict_and_pending', 'partial_and_unread', 'unconfirmed_notes', 'unconfirmed_builds', 'conflict_while_sending'); check(len(a) == (1 if need else 0), 'Home: %s %s' % (key, 'is named once' if need else 'needs nothing from you'), a)
    b.close()
print('errors', errors); sys.exit(1 if errors else 0)
