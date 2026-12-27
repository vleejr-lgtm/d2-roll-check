/* Cloud screens (05I): the sign-in dialog, the sync state in the account menu, and Settings, General, "Cloud and
   devices": this sign-in and your devices, sync with its preview and conflicts, your cloud data, and in-game changes.
   Loaded only in cloud mode, after cloudmode.js. Plain DOM; every action is a click. Styles in cloud.css. */
(function(root){
  'use strict';
  const M = root.D2RC_CLOUD;
  if (!M) return;
  const doc = root.document;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const when = t => t ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never';
  const say = (m, err) => { if (typeof root.setStatus === 'function') root.setStatus(m, !!err); };
  const ask = o => root.uiConfirm(o);

  /* ---------- a dialog with its own content (the app's confirmation dialog styles) ---------- */
  function dialog(title, html, buttons){
    return new Promise(resolve => {
      const back = doc.activeElement, w = doc.createElement('div');
      w.className = 'uic cl-dlg'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true'); w.setAttribute('aria-labelledby', 'clDlgTitle');
      w.innerHTML = '<div class="uic-box"><h3 id="clDlgTitle">' + esc(title) + '</h3><div class="uic-body cl-body">' + html + '</div><div class="uic-foot">' +
        buttons.map(b => '<button type="button" class="' + (b.primary ? 'primary' : 'ghost') + (b.danger ? ' danger' : '') + '" data-cldlg="' + b.id + '">' + esc(b.label) + '</button>').join('') + '</div></div>';
      const done = v => { doc.removeEventListener('keydown', key, true); w.remove(); if (back && back.isConnected) back.focus({ preventScroll: true }); resolve(v); };
      const key = e => {
        if (e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); done(null); return; }
        if (e.key !== 'Tab') return;
        const f = [...w.querySelectorAll('button, input, [href]')].filter(x => !x.disabled); const i = f.indexOf(doc.activeElement);
        e.preventDefault(); f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
      };
      w.addEventListener('click', e => { if (e.target === w) return done(null); const b = e.target.closest('[data-cldlg]'); if (b) done({ id: b.dataset.cldlg, root: w }); });
      doc.addEventListener('keydown', key, true);
      doc.body.appendChild(w);
      (w.querySelector('input, button') || w).focus();
    });
  }

  M.askSignIn = async function(){
    const r = await dialog('Sign in with Bungie', '<p>You sign in on bungie.net. This app never sees your password, and your Bungie tokens stay on the app server.</p>' +
      '<label class="setcheck"><input type="checkbox" id="clTrusted"> Keep me signed in on this device</label>' +
      '<p class="dim-lbl">Up to 90 days while you keep using it. Leave it off on a shared computer: you are then signed out when the browser closes, after 12 hours of no use, or after a day.</p>',
      [{ id: 'no', label: 'Cancel' }, { id: 'go', label: 'Continue to Bungie', primary: true }]);
    if (r && r.id === 'go') M.signIn(r.root.querySelector('#clTrusted').checked);
  };

  /* ---------- state in words ---------- */
  const STATE = { local: ['Local only', 'off'], syncing: ['Syncing', 'warn'], synced: ['Synced', 'good'], offline: ['Offline', 'warn'], conflict: ['Conflict', 'warn'],
    reconnect: ['Sign in again', 'bad'], pending: ['Waiting to send', 'warn'], busy: ['Another tab is syncing', 'warn'], reset: ['Cloud data was reset', 'bad'], error: ['Sync problem', 'bad'],
    deferred: ['Waiting, not all sent', 'warn'], partial: ['Not all synced', 'warn'], doubt: ['Not confirmed', 'warn'], unread: ['Gear not read yet', 'warn'] };
  const inDoubt = y => (y.localOnly || []).filter(x => x.reason === 'unconfirmed_upload').length;
  function state(){
    const s = M.session, y = M.sync;
    if (!s) return ['Cloud not reached', 'warn'];
    if (!s.signedIn) return ['Signed out', 'off'];
    if (!y) return ['Checking sync', 'warn'];
    if (y && y.status === 'unavailable') return ['Sync status unavailable', 'warn'];   // 05L: not read yet, never shown as off
    if (!y || !y.enabled) return y && y.status === 'reset' ? STATE.reset : STATE.local;
    if (y.status === 'partial' && inDoubt(y) === y.kept) return STATE.doubt;
    return STATE[y.status] || STATE.doubt;   // a state this page does not know is never called synced
  }
  const chip = () => { const [t, c] = state(); return '<span class="cl-state cl-' + c + '">' + esc(t) + '</span>'; };

  function header(){
    const menu = doc.getElementById('acctMenu'); if (!menu) return;
    let a = doc.getElementById('clMenu');
    if (!a){ a = doc.createElement('a'); a.id = 'clMenu'; a.href = 'index.html#settings-general'; a.setAttribute('role', 'menuitem'); a.className = 'cl-menu'; menu.appendChild(a); }
    a.innerHTML = 'Cloud sync ' + chip();
    const btn = doc.getElementById('acctBtn'), [, c] = state();
    if (btn) btn.classList.toggle('cl-attn', c === 'bad' || (M.sync && ['conflict', 'partial'].includes(M.sync.status)) || !!(M.session && M.session.provider === 'reauth_required'));
  }

  /* ---------- names for sync keys ---------- */
  const KIND = { build: 'Build', tag: 'Item tag', note: 'Item note', setting: 'Preferences', search: 'Saved search' };
  const SETTING = { rollPrefs: 'Favourites, protection and your calls', optSettings: 'Optimizer settings' };
  function describe(key, body){
    const i = key.indexOf('/'), kind = key.slice(0, i), id = key.slice(i + 1);
    let what = '';
    if (kind === 'build') what = body ? (body.name || 'Untitled build') + ' (' + ((body.items || []).length) + ' items)' : 'Deleted build';
    else if (kind === 'tag') what = body && body.tags && body.tags.length ? body.tags.join(', ') : 'no tag';
    else if (kind === 'note') what = body && body.note ? body.note.slice(0, 120) : 'no note';
    else if (kind === 'setting') what = SETTING[id] || id;
    else what = body && body.q ? body.q : 'removed';
    return { kind, id, label: KIND[kind] || kind, what: what + (kind === 'tag' || kind === 'note' ? ' · item …' + id.slice(-6) : '') };
  }

  /* ---------- what the state means for you ---------- */
  const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  function notes(y){
    const out = [], changes = n => count(n, 'change stays', 'changes stay') + ' on this device', at = y.wait && esc(when(y.wait.until)), doubt = inDoubt(y), older = (y.localOnly || []).filter(x => x.older && x.reason !== 'not_chosen').length, refused = Math.max(0, (y.kept || 0) - doubt - older);
    const warn = (html, button) => out.push('<div class="iwarn"><p>' + html + '</p>' + (button || '') + '</div>'), plain = html => out.push('<p class="dim-lbl cl-note">' + html + '</p>');
    if (y.status === 'reconnect') warn('Sign in again so your changes can sync. Until then they stay on this device.', '<button type="button" class="ghost" data-cl="signin">Sign in again</button>');
    else if (y.status === 'offline') plain('The app server cannot be reached. Changes stay on this device. This page tries again by itself.');
    else if (y.status === 'error') warn('The last sync did not finish. Your changes stay on this device. Use Sync now to try again.');
    else if (y.wait && y.pending) warn(y.wait.why === 'storage_full' ? 'There is no room for more in the cloud right now. Deleting saved builds still goes through. ' + changes(y.pending) + '. The next try is after ' + at + '.'
      : (y.wait.why === 'service_sync_limit' ? 'Sync is busy today. ' : 'Today\'s sync limit is reached. ') + changes(y.pending) + ' and ' + (y.pending === 1 ? 'goes' : 'go') + ' when you open the app after ' + at + '.');
    else if (y.pending && y.status === 'pending') plain(count(y.pending, 'change waits', 'changes wait') + ' to be sent. This page tries again by itself.');
    if (refused) warn(count(refused, 'record is', 'records are') + ' not in your cloud data, because the server did not take ' + (refused === 1 ? 'it' : 'them') + '. The reason is in the list below. Nothing is lost on this device.');
    if (older) warn('The latest version of ' + count(older, 'record', 'records') + ' is not in your cloud data, because the server did not take it. The cloud keeps the version before, this device keeps the new one.');
    if (doubt) warn('It is not known whether ' + count(doubt, 'record', 'records') + ' arrived. ' + (doubt === 1 ? 'It stays' : 'They stay') + ' on this device. If your other devices do not show ' + (doubt === 1 ? 'it, upload it as a copy' : 'them, upload them as copies') + ' below.');
    if (y.status === 'unread') warn(count(y.unread, 'tag or note is', 'tags and notes are') + ' waiting: this browser has not read your gear yet, so it cannot tell which belong to this account. Open My Weapons or the Vault once.');
    if (y.status === 'synced') plain(y.keptHere ? 'Everything is in your cloud data, except ' + count(y.keptHere, 'record', 'records') + ' you chose to keep only on this device.' : 'Everything on this device that can be synced is in your cloud data.');
    return out.join('');
  }
  // why a record is only here, and what the button does about it
  const REASON = { not_chosen: 'you chose to keep it here', account_reset: 'kept back after the cloud data was deleted', unconfirmed_upload: 'may have arrived, or may have been deleted on another device', quota: 'the limit for this kind of record is reached', too_large: 'too large',
    credentials_refused: 'looks like it contains a password or key', wrong_account: 'belongs to another account' };
  const RETRY = { not_chosen: 'Upload', account_reset: 'Upload', unconfirmed_upload: 'Upload as a copy' };

  /* ---------- the panel ---------- */
  let devices = null, busy = false, writesBusy = false, closedLocal = false;
  function panel(){
    let p = doc.getElementById('cloudPanel'); if (p) return p;
    const host = doc.getElementById('setCloud') || doc.getElementById('setGeneral'); if (!host) return null;
    p = doc.createElement('section'); p.id = 'cloudPanel'; p.className = 'cl-panel';
    host.insertBefore(p, host.querySelector('h3') ? host.querySelector('h3').nextSibling : host.firstChild);
    p.addEventListener('click', click);
    p.addEventListener('change', change);
    p.addEventListener('toggle', e => { if (e.target.id === 'clLocalOnly') closedLocal = !e.target.open; }, true);
    return p;
  }
  function accountHtml(){
    const s = M.session;
    if (!s || !s.signedIn) return '<h4>Sign-in</h4><p class="dim-lbl">Sign in to keep your builds, tags and notes on all your devices. Signing in only reads your data.</p><div class="bar"><button type="button" class="primary" data-cl="signin">Sign in with Bungie</button></div>';
    let me = null; try { me = typeof state === 'object' && state ? state.me : null; } catch { /* no page state */ }
    return '<h4>Sign-in</h4><p><b>' + esc(me && me.name || 'Your Bungie account') + '</b> <span class="dim-lbl">' + (s.session.trusted ? 'Trusted device, until ' + esc(when(s.session.expiresAt)) : 'This browser session, until ' + esc(when(s.session.expiresAt)) + ' at the latest') + '</span></p>' +
      (s.provider === 'reauth_required' ? '<div class="iwarn"><p>Bungie needs you to sign in again before your gear can be read. Sync keeps working.</p><button type="button" class="ghost" data-cl="signin">Sign in again</button></div>' : '') +
      '<div class="bar"><button type="button" class="ghost" data-cl="devices">' + (devices ? 'Refresh devices' : 'Show devices') + '</button><button type="button" class="ghost" data-cl="out">Sign out here</button><button type="button" class="ghost" data-cl="outall">Sign out everywhere</button></div>' +
      (devices ? '<div class="iscroll"><table class="itab" id="clDevices"><tr><th>Signed in</th><th>Last used</th><th>Ends</th><th>Kind</th><th></th></tr>' + devices.map(d => '<tr><td>' + esc(when(d.createdAt)) + '</td><td>' + esc(when(d.lastSeen)) + '</td><td>' + esc(when(d.expiresAt)) + '</td><td>' + (d.trusted ? 'Trusted' : 'Session') + (d.current ? ' · <b>this device</b>' : '') + '</td><td><button type="button" class="ghost" data-clrevoke="' + esc(d.sid) + '">' + (d.current ? 'Sign out' : 'Revoke') + '</button></td></tr>').join('') + '</table></div>' : '');
  }
  function syncHtml(){
    const s = M.session; if (!s || !s.signedIn) return '';
    // 05L: until the saved sync state is read, sync is neither on nor off: no control that turns it on is drawn
    if (!M.sync) return '<h4>Sync ' + chip() + '</h4><p class="dim-lbl" id="clChecking">Checking the saved sync state...</p>';
    const y = M.sync;
    let h = '<h4>Sync ' + chip() + '</h4>';
    if (!s.owner) return h + '<p class="dim-lbl">Pick a Destiny account first (open My Weapons).</p>';
    // 05L: the browser did not open its saved sync state in time: sync is neither on nor off as far as this page knows, so no control that turns it on or off is offered
    if (y.status === 'unavailable') return h + '<p class="dim-lbl" id="clUnavailable">The saved sync state could not be read in this browser right now, so nothing is changed. Your builds stay where they are. Reload the page to try again.</p>';
    if (y.status === 'reset') h += '<div class="iwarn"><p>The cloud data of this account was deleted. Nothing was removed here and nothing is sent until you turn sync on again and choose what to upload.</p></div>';
    if (y.enabled) h += notes(y);
    h += '<label class="setcheck"><input type="checkbox" id="clSearches"' + (M.searchesOn(s.owner) ? ' checked' : '') + '> Also sync saved searches kept from an import</label>';
    if (!y.enabled) return h + '<p class="dim-lbl">Off. Your builds, tags and notes stay in this browser only. Turning it on shows what would happen first.</p><div class="bar"><button type="button" class="primary" data-cl="preview">Turn on sync</button></div>';
    h += '<p class="dim-lbl">' + (y.lastSync ? 'Last complete sync ' + esc(when(y.lastSync)) : 'No complete sync on this device yet') + '</p><div class="bar"><button type="button" class="ghost" data-cl="now">Sync now</button><button type="button" class="ghost" data-cl="off">Turn off sync</button></div>';
    if (y.conflicts.length) h += '<h4 id="clConflicts">Changed on two devices (' + y.conflicts.length + ')</h4><p class="dim-lbl">Both versions are kept until you choose.</p><ul class="ilist">' + y.conflicts.slice(0, 50).map(c => {
      const mine = c.reason === 'deleted_here' ? null : undefined, r = describe(c.key, c.remote && c.remote.body);
      const why = c.reason === 'deleted' ? 'Deleted on another device, changed here' : c.reason === 'deleted_here' ? 'Deleted here, changed on another device' : 'Changed here and on another device';
      return '<li data-clconf="' + esc(c.key) + '"><b>' + esc(r.label) + '</b> <span class="dim-lbl">' + why + '</span><div>Cloud: ' + esc(c.remote && c.remote.deleted ? 'deleted' : r.what) + '</div><div class="dim-lbl" data-cllocal="' + esc(c.key) + '">' + (mine === null ? 'Here: deleted' : '') + '</div><div class="bar">' +
        '<button type="button" class="ghost" data-clres="keepLocal">Keep this device</button><button type="button" class="ghost" data-clres="keepRemote">Keep the cloud</button>' + (c.reason === 'changed' ? '<button type="button" class="ghost" data-clres="keepBoth">Keep both</button>' : '') + '</div></li>';
    }).join('') + '</ul>';
    // what needs you comes first, and the list is open then (until you close it)
    if (y.localOnly.length) h += '<details class="drawer" id="clLocalOnly"' + (y.kept && !closedLocal ? ' open' : '') + '><summary>Only on this device (' + y.localOnly.length + ')</summary><div class="drawer-body"><ul class="ilist">' + [...y.localOnly].sort((a, b) => (a.reason === 'not_chosen') - (b.reason === 'not_chosen')).slice(0, 100).map(x => {
      const why = REASON[x.reason] || 'the server cannot store it in this form';
      return '<li><b>' + esc(describe(x.key).label) + '</b> <span class="dim-lbl" data-cllocal="' + esc(x.key) + '"></span> <span class="dim-lbl">' + esc(why) + '</span> <button type="button" class="ghost" data-clupload="' + esc(x.key) + '">' + (/^build\//.test(x.key) || x.reason !== 'unconfirmed_upload' ? RETRY[x.reason] || 'Try again' : 'Try again') + '</button></li>';
    }).join('') + '</ul></div></details>';
    const gone = (y.removed || []).filter(x => x.kind === 'build');
    if (gone.length) h += '<details class="drawer" id="clRemoved"><summary>Removed by sync (' + gone.length + ')</summary><div class="drawer-body"><ul class="ilist">' + gone.map((x, i) => '<li><b>' + esc(x.body && x.body.name || 'Build') + '</b> <span class="dim-lbl">' + esc(when(x.at)) + '</span> <button type="button" class="ghost" data-clrestore="' + i + '">Restore as a copy</button></li>').join('') + '</ul></div></details>';
    return h;
  }
  const dataHtml = () => !M.session || !M.session.signedIn ? '' : '<h4>Your cloud data</h4><p class="dim-lbl">The server keeps what you sync, your sign-ins, your Bungie sign-in in encrypted form, technical records of syncs and in-game changes, short lived request counters, and a security log set to expire after 90 days. Your inventory passes through it and is not saved, except for what you sync in builds, tags and notes.</p>' +
    '<div class="bar"><button type="button" class="ghost" data-cl="export">Download cloud data</button><button type="button" class="ghost" data-cl="disconnect">Disconnect Bungie</button><button type="button" class="ghost danger" data-cl="delete">Delete cloud data</button></div>';
  // 05M Phase 1 (owner approval, Dec 21 2026): the native "Allow In-Game Changes" box (#gameChangesOn) is not
  // usable here -- it sits inside index.html's #setHooks, which 05J hides unconditionally on every build (it
  // also wraps the API key fields, never shown to a player), and even unhidden it reads the *local* gameChanges
  // record rather than server-confirmed consent, with help text that promises perk, mod and loadout changes
  // this build cannot send. So this panel draws and owns its own toggle (#clGameChanges), shown only once
  // M.session.writesEnabled is server-confirmed true (cloudmode.js's refreshChangesOn, read fresh from
  // /api/settings/game-changes after every signed-in session apply); its checked state is M.session.consentOn,
  // never the local record. Before the first signed-in read, on any failure, or while writes are off for this
  // deployment, writesEnabled is undefined/false and this falls back to the original, unconditional message --
  // #clWrites keeps its id and exact text so existing checks of it still hold.
  const writesHtml = () => {
    if (!(M.session && M.session.writesEnabled))
      return '<h4>In-game changes</h4><p class="dim-lbl" id="clWrites">Not available on this version of the app. Nothing here can move, equip, lock or change your gear. Planning, tags and builds work as usual.</p>';
    const on = M.session.consentOn === true;
    return '<h4>In-game changes</h4><p class="dim-lbl" id="clWrites">Moving, equipping, locking and pulling from the postmaster can be sent from here. Weapon perk, mod and loadout changes are not available on this version of the app yet.</p>' +
      '<label class="setcheck"><input type="checkbox" id="clGameChanges"' + (on ? ' checked' : '') + (writesBusy ? ' disabled' : '') + '> Let this browser make changes to my gear in Destiny (this Destiny account only)</label>' +
      '<p class="dim-lbl">Every change is reviewed and confirmed by you, read again right before it is sent, sent once and checked with Bungie afterwards. While off, everything is read only.</p>';
  };
  // the native switch is never shown here: #setHooks already hides it on every build (05J), and this panel
  // draws its own (#clGameChanges, above) instead of relying on it.
  function hideSwitch(){
    const box = doc.getElementById('gameChangesOn'); if (!box) return;
    const row = box.closest('label');
    for (const el of [row, row && row.previousElementSibling, doc.getElementById('gameChangesHelp')]) if (el) el.classList.add('hidden');
  }
  function render(){
    header(); hideSwitch();
    const p = panel(); if (!p) return;
    const open = [...p.querySelectorAll('details[open]')].map(d => d.id);
    p.innerHTML = '<h3>Cloud and devices</h3>' + accountHtml() + syncHtml() + dataHtml() + writesHtml();
    for (const id of open){ const d = p.querySelector('#' + id); if (d) d.open = true; }
    announce(p);
    fillLocal(p);
  }
  // one region that stays while the panel is drawn again, changed only when the state changes: otherwise it is read out each time
  function announce(p){
    let l = doc.getElementById('clLive');
    if (!l){ l = doc.createElement('div'); l.id = 'clLive'; l.className = 'vh-mirror'; l.setAttribute('role', 'status'); p.parentNode.insertBefore(l, p.nextSibling); }
    const y = M.sync, text = y && y.enabled ? 'Sync: ' + state()[0] + '. ' + [...p.querySelectorAll('.iwarn p, .cl-note')].map(e => e.textContent).join(' ') : '';
    if (l.textContent !== text && !(y && y.status === 'syncing')) l.textContent = text;
  }
  // what this device holds for the keys shown (read after drawing)
  async function fillLocal(p){
    if (!M.engine || !root.Loadouts) return;
    let builds = null;
    for (const el of p.querySelectorAll('[data-cllocal]')){
      const d = describe(el.dataset.cllocal);
      if (d.kind === 'build'){
        builds = builds || await root.Loadouts.store().list(M.session.owner).catch(() => []);
        const b = builds.find(x => x.id === d.id);
        el.textContent = (el.closest('#clLocalOnly') ? '' : 'Here: ') + (b ? b.name + ' (' + b.items.length + ' items)' : 'deleted');
      } else {
        const store = d.kind === 'tag' ? 'tags' : d.kind === 'note' ? 'notes' : null;
        let v = ''; if (store){ try { v = (JSON.parse(localStorage.getItem(store) || '{}'))[d.id]; } catch {} }
        el.textContent = (el.closest('#clLocalOnly') ? '' : 'Here: ') + (store ? (Array.isArray(v) ? v.join(', ') : v || 'none') + ' · item …' + d.id.slice(-6) : SETTING[d.id] || d.id);
      }
    }
  }

  /* ---------- actions ---------- */
  async function call(path, body){
    const r = await M.api.post(path, body);
    if (r.status === 200) return r.data;
    const e = (r.data || {}).error;
    if (e === 'fresh_signin_required'){
      if (await ask({ title: 'Sign in again first', body: 'For this, Bungie needs a sign-in from the last 15 minutes. Sign in, then try again.', ok: 'Sign in' })) M.askSignIn();
      return null;
    }
    throw new Error(e || 'HTTP ' + r.status);
  }
  async function preview(){
    if (M.sync && M.sync.status === 'unavailable') return;
    const y = await M.engine.preview();
    const reset = M.sync && M.sync.status === 'reset';
    const by = list => { const m = {}; for (const x of list){ const k = x.key.slice(0, x.key.indexOf('/')); (m[k] = m[k] || []).push(x); } return m; };
    const up = by(y.upload), down = by(y.download);
    const count = (m) => Object.keys(m).length ? Object.entries(m).map(([k, v]) => v.length + ' ' + (KIND[k] || k).toLowerCase() + (v.length === 1 ? '' : 's')).join(', ') : 'nothing';
    const builds = up.build || [];
    const html = '<p><b>Comes to this device:</b> ' + esc(count(down)) + '</p><p><b>Already the same:</b> ' + y.same.length + '</p>' +
      '<p><b>Different on both sides:</b> ' + y.conflicts.length + (y.conflicts.length ? ' (both are kept; you choose after turning sync on)' : '') + '</p>' +
      '<p><b>Only on this device:</b> ' + esc(count(up)) + '</p>' +
      (reset ? '<div class="iwarn"><p>The cloud data was reset. These may be things you meant to delete: nothing is ticked for you.</p></div>' : '') +
      (builds.length ? '<fieldset class="cl-pick"><legend>Builds to upload</legend>' + builds.map(x => '<label class="setcheck"><input type="checkbox" data-clpick="' + esc(x.key) + '"' + (reset ? '' : ' checked') + '> ' + esc(x.body.name) + '</label>').join('') + '</fieldset>' : '') +
      Object.keys(up).filter(k => k !== 'build').map(k => '<label class="setcheck"><input type="checkbox" data-clkind="' + k + '"' + (reset ? '' : ' checked') + '> Upload ' + up[k].length + ' ' + esc((KIND[k] || k).toLowerCase()) + (up[k].length === 1 ? '' : 's') + '</label>').join('') +
      '<p class="dim-lbl">Anything not ticked stays on this device. Turning sync on never deletes anything.</p>';
    const r = await dialog('Turn on sync', html, [{ id: 'no', label: 'Cancel' }, { id: 'go', label: 'Turn on sync', primary: true }]);
    if (!r || r.id !== 'go') return;
    const chosen = [...r.root.querySelectorAll('[data-clpick]:checked')].map(x => x.dataset.clpick);
    for (const k of r.root.querySelectorAll('[data-clkind]:checked')) chosen.push(...up[k.dataset.clkind].map(x => x.key));
    M.sync = await M.engine.enable({ upload: chosen, offered: y.upload.map(x => x.key) });
    if (M.later) M.later();
    if (M.sync.applied) root.dispatchEvent(new CustomEvent('d2rc:loadouts', { detail: { why: 'sync' } }));
    say(M.sync.status === 'synced' ? 'Sync is on.' : 'Sync is on. ' + state()[0] + '.');
  }
  async function exportData(){
    let cursor = 0, head = null; const records = [];
    for (let n = 0; n < 500; n++){
      const r = await M.api.get('/api/account/export?cursor=' + cursor);
      if (r.status !== 200) throw new Error((r.data || {}).error || 'HTTP ' + r.status);
      head = head || r.data; records.push(...r.data.records); cursor = r.data.cursor;
      if (!r.data.more) break;
    }
    const out = Object.assign({}, head, { records, more: false, exportedAt: new Date().toISOString() });
    delete out.cursor;
    const a = doc.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
    a.download = 'd2rc-cloud-data-' + new Date().toISOString().slice(0, 10) + '.json'; doc.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    say('Downloaded ' + records.length + ' synced record(s). The file is private: keep it to yourself.');
  }
  async function click(e){
    const b = e.target.closest('button'); if (!b || busy) return;
    busy = true; b.disabled = true;
    try {
      const act = b.dataset.cl;
      if (act === 'signin') await M.askSignIn();
      else if (act === 'devices'){ const r = await M.api.get('/api/sessions'); if (r.status !== 200) throw new Error((r.data || {}).error); devices = r.data.sessions; }
      else if (act === 'out'){ if (await root.signOut()) root.location.reload(); else throw new Error('Could not confirm sign-out with the server. Try again.'); }
      else if (act === 'outall'){ if (await ask({ title: 'Sign out everywhere', body: 'Every device and browser signed in with your account is signed out, this one too. Your builds stay on each device. The server can keep your encrypted Bungie sign-in until you disconnect Bungie or delete your cloud data.', ok: 'Sign out everywhere', danger: true })){ if (await call('/api/auth/logout-all')){ M.localSignOut(); root.location.reload(); } } }
      else if (act === 'preview') await preview();
      else if (act === 'now') await M.run();
      else if (act === 'off'){ if (await ask({ title: 'Turn off sync', body: 'This device stops sending and receiving. Nothing is deleted here or in the cloud.', ok: 'Turn off' })) M.sync = await M.engine.disable(); }
      else if (act === 'export') await exportData();
      else if (act === 'disconnect'){ if (await ask({ title: 'Disconnect Bungie', body: 'The server forgets your Bungie sign-in and signs out every device. Synced data is kept. To also remove the app at Bungie, use bungie.net, Settings, Accounts and Linking.', ok: 'Disconnect', danger: true })){ if (await call('/api/account/disconnect')){ M.localSignOut(); root.location.reload(); } } }
      else if (act === 'delete'){
        const r = await dialog('Delete cloud data', '<p>Your synced data, your Bungie sign-in, your sessions, your in-game change setting and the records of syncs and in-game changes are deleted from the server, and every device is signed out. What is saved in this browser stays here.</p><p class="dim-lbl">Not deleted right away: security log entries with a scrambled form of your account id, set to expire after 90 days; request counters, within about a day; and backups the host keeps, within 7 days.</p><label>Type DELETE to confirm <input type="text" id="clDeleteWord" autocomplete="off"></label>',
          [{ id: 'no', label: 'Cancel' }, { id: 'go', label: 'Delete', primary: true, danger: true }]);
        if (r && r.id === 'go'){
          if (r.root.querySelector('#clDeleteWord').value !== 'DELETE') say('Nothing was deleted: type DELETE exactly.', true);
          else if (await call('/api/account/delete', { confirm: 'DELETE' })){ say('Cloud data deleted.'); M.localSignOut(); root.location.reload(); }
        }
      }
      else if (b.dataset.clrevoke){
        const own = devices.find(d => d.sid === b.dataset.clrevoke);
        if (await ask({ title: own && own.current ? 'Sign out this device' : 'Revoke this device', body: 'That sign-in stops working at once.', ok: 'Revoke', danger: true }) && await call('/api/sessions/revoke', { sid: b.dataset.clrevoke })){
          if (own && own.current){ M.localSignOut(); root.location.reload(); } else devices = devices.filter(d => d.sid !== b.dataset.clrevoke);
        }
      }
      else if (b.dataset.clres){ M.sync = await M.engine.resolve(b.closest('[data-clconf]').dataset.clconf, b.dataset.clres); root.dispatchEvent(new CustomEvent('d2rc:loadouts', { detail: { why: 'sync' } })); await M.run(); }
      else if (b.dataset.clupload){ await M.engine.upload(b.dataset.clupload); await M.run(); }
      else if (b.dataset.clrestore != null){
        const item = (M.sync.removed || []).filter(x => x.kind === 'build')[+b.dataset.clrestore];
        if (item){ const L = root.Loadouts, copy = L.clone(item.body, { name: item.body.name + ' (restored)' }); await L.store().save(M.session.owner, copy); say('Restored as a new copy.'); await M.run(); }
      }
    } catch (x){ say(x.offline ? 'The app server could not be reached.' : 'That did not work: ' + x.message, true); }
    finally { busy = false; b.disabled = false; render(); }
  }
  function change(e){
    if (e.target.id === 'clSearches' && M.session && M.session.owner){ M.setSearches(M.session.owner, e.target.checked); return; }
    if (e.target.id === 'clGameChanges') gameChangesToggle(e.target);
  }
  // 05M Phase 1: the only place this toggle is set is here, through root.setGameChanges (keeps the legacy local
  // record other, non-write features still read, and round-trips the server), never a direct API call -- one
  // in-flight request at a time, re-render from the confirmed outcome either way so a refused or unreachable
  // request visibly reverts rather than appearing to take effect.
  async function gameChangesToggle(box){
    if (writesBusy || !M.session || !M.session.owner) return;
    const want = box.checked;
    writesBusy = true; box.disabled = true;
    try {
      const ok = await root.setGameChanges(M.session.owner, want, 'user');
      if (!ok) say('Could not confirm that with the server. Try again.', true);
    } catch { say('The app server could not be reached. Try again.', true); }
    finally { writesBusy = false; render(); }
  }

  let drawing = 0;
  M.onChange(() => { clearTimeout(drawing); drawing = setTimeout(() => { if (!busy) render(); }, 60); });
  const start = () => render();
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', () => setTimeout(start, 0)); else start();
  root.addEventListener('hashchange', () => setTimeout(render, 0));
})(typeof window !== 'undefined' ? window : globalThis);
