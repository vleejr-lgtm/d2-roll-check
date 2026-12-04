/* Cloud mode (window.D2RC_CLOUD, 05I): what changes when the app is served by the app worker. The worker's build adds
   this script after core.js on every page; GitHub Pages never loads it.

   - Sign-in is a server session in an HttpOnly cookie. localStorage `auth` holds only a marker
     {token: 'cloud-session', exp, bnetId, cloud: 1} so the pages' own checks work. It is not a credential.
   - Reads for the signed-in account go through the worker. Public data is read from Bungie with the API key only.
   - No live change is possible here: every in-game change is refused in the page, and the worker keeps writes off.
   - Sync (cloudsync.js) runs when you turn it on, on resume, when the network returns and after local changes. Nothing
     polls while you are idle. */
(function(root){
  'use strict';
  const C = root.D2RC_CONFIG || {};
  if (!C.cloud) return;
  const MARK = 'cloud-session', NO_WRITES = 'In-game changes are disabled in staging. No changes were sent to Bungie.';
  const api = root.CloudApi.createApi();
  const orig = { signOut: root.signOut, chooseAccount: root.chooseAccount, pickDestinyAccount: root.pickDestinyAccount };
  const M = root.D2RC_CLOUD = { api, session: null, engine: null, sync: null, applied: 0 };
  const listeners = new Set();
  M.onChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
  const emit = () => { for (const fn of listeners){ try { fn(M); } catch (e){ console.warn('cloud listener', e); } } };
  const readAuth = () => { try { return JSON.parse(localStorage.getItem('auth') || 'null'); } catch { return null; } };
  const get = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  // pages declare `auth` and `state` with const: global names, but not properties of window
  const signedIn = () => { try { return typeof auth !== 'undefined' && auth.valid(); } catch { return false; } };
  const pageState = () => { try { return typeof state === 'object' && state ? state : null; } catch { return null; } };

  /* ---------- session ---------- */
  let ready = null;
  function apply(s){
    M.session = s;
    const was = readAuth();
    if (s.signedIn){
      if (was && was.bnetId && String(was.bnetId) !== String(s.bnetId) && root.accountReset) root.accountReset('switch');
      localStorage.setItem('auth', JSON.stringify({ token: MARK, exp: s.session.expiresAt, bnetId: s.bnetId, cloud: 1 }));
      const fresh = !was || was.token !== MARK || String(was.bnetId) !== String(s.bnetId);
      let seen = ''; try { seen = sessionStorage.getItem('cloudSession') || ''; sessionStorage.setItem('cloudSession', s.session.sid); } catch {}
      // a page that loaded signed out starts again, once, so every part of it sees the account
      if (fresh && seen !== s.session.sid){ root.location.reload(); return; }
    } else if (was){
      if (orig.signOut) orig.signOut(); else localStorage.removeItem('auth');
      if (typeof root.updateAuthUi === 'function') root.updateAuthUi();
    }
    startSync();
    emit();
  }
  async function refresh(){
    const s = await api.session();
    apply(s);
    return s;
  }
  M.refresh = refresh;
  M.ready = () => ready || (ready = refresh().catch(e => { ready = null; M.session = null; emit(); throw e; }));

  /* ---------- Bungie ---------- */
  // the worker's named read for a path of the signed-in account, or null for public data
  function route(path){
    const s = M.session;
    if (/^\/User\/GetMembershipsForCurrentUser\/$/.test(path)) return '/api/bungie/memberships';
    const m = path.match(/^\/Destiny2\/(\d+)\/Profile\/(\d+)\/(.*)$/);
    if (!m || !s || !s.signedIn || m[2] !== String(s.membershipId)) return null;
    const rest = m[3];
    let x;
    if ((x = rest.match(/^\?components=([\d,]+)$/))) return '/api/bungie/profile?components=' + x[1];
    if ((x = rest.match(/^Item\/(\d+)\/\?components=([\d,]+)$/))) return '/api/bungie/item?item=' + x[1] + '&components=' + x[2];
    if ((x = rest.match(/^Character\/(\d+)\/Vendors\/\?components=([\d,]+)$/))) return '/api/bungie/vendors?character=' + x[1] + '&components=' + x[2];
    if ((x = rest.match(/^Character\/(\d+)\/Vendors\/(\d+)\/\?components=([\d,]+)$/))) return '/api/bungie/vendor?character=' + x[1] + '&vendor=' + x[2] + '&components=' + x[3];
    return null;
  }
  M.route = route;
  const unwrap = j => {
    if (j.ErrorCode !== 1){ const e = root.bungieError ? root.bungieError(j) : new Error(j.Message || j.ErrorStatus || 'Bungie API error'); e.code = j.ErrorCode; e.wait = +j.ThrottleSeconds || 0; throw e; }
    return j.Response;
  };
  root.bungie = async function(path, body, plainBody, opts){
    if (body || /\/Destiny2\/Actions\//.test(path)){ const e = new Error(NO_WRITES); e.readonly = true; throw e; }
    try { await M.ready(); } catch { /* the public read below still works */ }
    const named = route(path);
    if (!named){
      const r = await root.net('https://www.bungie.net/Platform' + path, 'Bungie API', { headers: { 'X-API-Key': C.apiKey }, cache: 'no-store' });
      let j; try { j = await r.json(); } catch { throw new Error('Bungie API returned HTTP ' + r.status); }
      return unwrap(j);
    }
    const r = await api.get(named);
    const d = r.data || {};
    if (d.error === 'signin_required'){ apply({ signedIn: false }); const e = new Error('Sign in again to continue.'); e.stale = true; throw e; }
    if (d.error === 'reauth_required'){ if (M.session) M.session.provider = 'reauth_required'; emit(); throw new Error('Bungie needs you to sign in again. Your saved builds stay on this device.'); }
    if (d.error === 'account_mismatch' || d.error === 'csrf'){ await refresh(); throw root.staleAccount ? root.staleAccount() : new Error('The signed-in account changed.'); }
    if (d.ErrorCode === undefined) throw new Error(d.error === 'rate_limited' || r.status === 429 ? 'Too many requests. Wait a minute and try again.' : 'The app server could not read Bungie (' + (d.error || r.status) + ').');
    const res = unwrap(d);
    if (/^\/api\/bungie\/profile\?/.test(named) && M.owned) M.owned.note(res).then(did => { if (did) schedule(); }).catch(() => {});
    return res;
  };
  // memberships are read through the session every time (no token to key a cache on)
  root.myMemberships = fn => fn('/User/GetMembershipsForCurrentUser/');
  // the server session says which Destiny account is loaded
  root.pickDestinyAccount = function(me){
    const s = M.session, ms = (me && me.destinyMemberships) || [];
    if (!ms.length) return { none: true };
    const chosen = s && s.signedIn && s.membershipId && ms.find(x => String(x.membershipId) === String(s.membershipId));
    return chosen ? { acct: chosen, why: 'chosen' } : { ask: ms };
  };
  root.chooseAccount = async function(ms){
    const m = await orig.chooseAccount(ms);
    const r = await api.post('/api/account/select', { membershipId: String(m.membershipId) });
    if (r.status !== 200) throw new Error('That Destiny account could not be selected.');
    await refresh();
    return m;
  };

  /* ---------- sign-in, sign-out, no renewal, no live changes ---------- */
  // local only cleanup: for a sign-out already confirmed by its own server call (logout-all, disconnect, delete,
  // revoking the current device). root.signOut below is for the plain "sign out this device" action, which has
  // made no server call yet: it must await the server's answer and never clear local state on a failed one (L1),
  // so a player is never told they are signed out while the server still holds a live session.
  function localSignOut(){
    if (M.engine) M.engine = null;
    M.session = { signedIn: false }; ready = null;
    if (orig.signOut) orig.signOut();
    emit();
  }
  M.localSignOut = localSignOut;
  root.signOut = async function(){
    let ok = false;
    try { const r = await api.logout(); ok = !!(r && r.status === 200); } catch { ok = false; }
    if (ok) localSignOut();
    return ok;
  };
  root.autoRenew = () => false;
  root.gameChangesOn = () => false;
  root.gameWritesBlocked = NO_WRITES;   // server side restriction: write controls say so instead of offering a change that cannot be sent
  root.gcAssert = () => { const e = new Error(NO_WRITES); e.readonly = true; throw e; };
  // the one sign-in button on every page (other sign-in buttons click it)
  root.addEventListener('click', e => {
    const b = e.target && e.target.closest && e.target.closest('#btnAuth');
    if (!b) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (signedIn()){
      root.signOut().then(ok => {
        if (ok) root.location.reload();
        else if (root.setStatus) root.setStatus('Could not confirm sign-out with the server. Your sign-in may still be active; try again.', true);
      });
      return;
    }
    emit(); if (M.askSignIn) M.askSignIn(); else M.signIn(false);
  }, true);
  M.signIn = trusted => {
    const f = root.document.createElement('form');
    f.method = 'post'; f.action = '/auth/login';
    const page = (root.location.pathname.split('/').pop() || 'index.html');
    const add = (n, v) => { const i = root.document.createElement('input'); i.type = 'hidden'; i.name = n; i.value = v; f.appendChild(i); };
    if (trusted) add('trusted', '1');
    add('return', '/' + page + (/^#[a-z0-9=-]{1,40}$/.test(root.location.hash) ? root.location.hash : ''));
    root.document.body.appendChild(f); f.submit();
  };

  /* ---------- sync ---------- */
  let timer = 0, running = false, again = false, engineOwner = '', snapshot = '';
  const WATCHED = ['tags', 'notes', 'rollPrefs', 'optSettings'];
  const watched = () => WATCHED.map(get).join('\u0001');
  M.searchesOn = owner => { try { return !!JSON.parse(get('cloudSearches') || '{}')[owner]; } catch { return false; } };
  M.setSearches = (owner, on) => { let v; try { v = JSON.parse(get('cloudSearches') || '{}'); } catch { v = {}; } if (on) v[owner] = 1; else delete v[owner]; localStorage.setItem('cloudSearches', JSON.stringify(v)); engineOwner = ''; startSync(); };
  async function startSync(){
    const s = M.session;
    if (!s || !s.signedIn || !s.owner || typeof root.idb !== 'function'){ if (!s || !s.signedIn){ M.engine = null; M.owned = null; engineOwner = ''; M.sync = null; } return; }
    if (engineOwner === s.owner && M.engine) return;
    const owner = s.owner, kv = root.CloudSync.idbKv(root.idb);
    M.owned = root.CloudAdapters.ownership({ owner, kv });
    const args = { owner, kv, storage: localStorage, ownership: M.owned };
    const adapters = { build: root.CloudSync.buildAdapter({ loadouts: root.Loadouts, store: root.Loadouts.store(), owner, storage: localStorage }),
      tag: root.CloudAdapters.tags(args), note: root.CloudAdapters.notes(args), setting: root.CloudAdapters.settings(args) };
    if (M.searchesOn(owner)) adapters.search = root.CloudAdapters.searches(args);
    engineOwner = owner; M.kv = kv;
    M.engine = root.CloudSync.createSync({ owner, api, kv, adapters,
      alive: () => get('acctOwner') === owner && !!(M.session && M.session.signedIn && M.session.owner === owner) });
    M.sync = await M.engine.status().catch(e => ({ status: 'error', error: e.message, enabled: false, conflicts: [], localOnly: [], removed: [] }));
    emit();
    if (M.sync.enabled) schedule(1500);
  }
  // the browser's saved results belong to the account before anything is synced
  async function ownAccount(){
    if (get('acctOwner') === engineOwner) return true;
    if (typeof root.myAccount !== 'function') return false;
    await root.myAccount().catch(() => {});
    return get('acctOwner') === engineOwner;
  }
  M.run = async function(){
    if (!M.engine) return M.sync;
    if (running){ again = true; return M.sync; }
    running = true;
    try {
      if (await ownAccount()){
        M.sync = Object.assign(M.sync || {}, { status: 'syncing' }); emit();
        M.sync = await M.engine.sync();
        snapshot = watched();
        if (M.sync.applied){
          M.applied += M.sync.applied;
          root.dispatchEvent(new CustomEvent('d2rc:loadouts', { detail: { why: 'sync' } }));
          const st = pageState();
          if (typeof root.render === 'function' && st && st.items && st.items.length){ try { root.render(); } catch (e){ console.warn(e); } }
        }
      }
    } finally { running = false; emit(); }
    if (again){ again = false; schedule(500); }
    return M.sync;
  };
  function schedule(delay){
    if (!M.engine || !M.sync || !M.sync.enabled) return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!root.document.hidden) M.run(); }, delay == null ? 1500 : delay);
  }
  M.schedule = schedule;
  root.document.addEventListener('visibilitychange', () => {
    if (root.document.hidden) return;
    if (M.session && M.session.signedIn) refresh().then(() => schedule(200)).catch(() => {});
  });
  root.addEventListener('online', () => schedule(500));
  root.addEventListener('d2rc:loadouts', e => { if (!e.detail || e.detail.why !== 'sync') schedule(); });
  // tags, notes and preferences are written by the pages: look after the player does something
  const looked = () => { const now = watched(); if (now !== snapshot){ snapshot = now; schedule(); } };
  let lookTimer = 0;
  for (const type of ['click', 'change', 'keyup']) root.document.addEventListener(type, () => { clearTimeout(lookTimer); lookTimer = setTimeout(looked, 1200); }, true);
  // saved builds: sync after a confirmed local change
  // a sign-in the server refused comes back with a reason: say it once, and clean the address
  const FAILED = { denied: 'Bungie did not approve the sign-in.', state: 'That sign-in did not match this browser or took too long. Try again.', exchange: 'Bungie did not complete the sign-in. Try again.',
    identity: 'The two answers Bungie gave about your account did not agree. Nothing was signed in.', no_destiny: 'No Destiny account was found on that Bungie account.', code: 'The answer from Bungie could not be read. Try again.',
    not_allowed: 'This Bungie account is not invited to this version of the app.' };
  root.addEventListener('load', () => {
    const q = new URLSearchParams(root.location.search);
    if (q.get('signin') === 'failed'){ if (root.setStatus) root.setStatus(FAILED[q.get('reason')] || 'Sign-in failed. Try again.', true); root.history.replaceState(null, '', root.location.pathname + root.location.hash); }
    // the pages show when the token ends; here the sign-in is a server session: show its latest end with the date, the same value
    // and wording as Settings and the Cloud Sync panel (05J). It is a display only: the server decides when the session ends.
    const shown = root.updateAuthUi;
    if (typeof shown === 'function'){
      const plain = () => { shown(); const s = root.document.getElementById('authStatus'), a = readAuth(); if (s && signedIn()) s.textContent = a && a.exp ? 'Signed in until ' + new Date(a.exp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + ' at the latest' : 'Signed in'; };
      root.updateAuthUi = plain; plain();
    }
    try {
      const store = root.Loadouts.store();
      for (const name of ['save', 'archive', 'remove']){ const real = store[name]; store[name] = async (...a) => { const r = await real(...a); schedule(); return r; }; }
    } catch { /* no store on this page */ }
    snapshot = watched();
    M.ready().catch(() => {});
  });
})(typeof window !== 'undefined' ? window : globalThis);
