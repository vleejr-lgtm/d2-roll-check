/* Cloud mode (window.D2RC_CLOUD, 05I): what changes when the app is served by the app worker. The worker's build adds
   this script after core.js on every page; GitHub Pages never loads it.

   - Sign-in is a server session in an HttpOnly cookie. localStorage `auth` holds only a marker
     {token: 'cloud-session', exp, bnetId, cloud: 1} so the pages' own checks work. It is not a credential.
   - Reads for the signed-in account go through the worker. Public data is read from Bungie with the API key only.
   - Phase 1 live changes (transfer, equip, lock/unlock, postmaster pull -- worker/app/src/actions.js, route
     /api/actions/<name>): dispatched here only when named in PATH_OP below; every other in-game change (perks,
     mods, loadouts) is still refused in the page. The worker's own WRITES_ENABLED and its server side
     allowlist (PHASE1_OPS) are the actual, unbypassable gates either way -- this script only decides whether to
     attempt the request at all, never whether it is allowed to succeed. Wrong or stale in either direction
     (on here, off there, or the reverse) changes nothing about what Bungie actually receives.
   - Sync (cloudsync.js) runs when you turn it on, on resume, when the network returns and after local changes. Nothing
     polls while you are idle. */
(function(root){
  'use strict';
  const C = root.D2RC_CONFIG || {};
  if (!C.cloud) return;
  const MARK = 'cloud-session';
  // not staging-specific wording: this script runs, unchanged, on every build this worker serves, production
  // included -- a message claiming "staging" would be false there. NO_WRITES covers every change this script
  // does not even attempt (perks, mods, loadouts: no server side plug-safety rule exists for these yet, see
  // worker/app/src/actions.js PHASE1_OPS); the other two cover the server's own, authoritative refusals for a
  // change it does attempt.
  // 05M Phase 1 acceptance correction: this predates Phase 1, written when nothing at all could be sent --
  // transfer, equip, lock/unlock and postmaster pull now work (actions.js PHASE1_OPS), so a generic "this
  // kind of change" reads as if those are unavailable too when shown next to them on item detail. This text
  // is reached only for perk, mod and loadout changes (the PATH_OP lookup below never routes those four
  // allowlisted operations here), so it now says exactly that -- no logic changed, only the wording.
  const NO_WRITES = 'Perk, mod and loadout changes are not available on this version of the app yet. No changes were sent to Bungie.';
  const WRITES_OFF = 'Live changes are turned off for this deployment right now. No changes were sent to Bungie.';
  const CHANGES_OFF = 'In-game changes are off for this account. Nothing was sent. You can turn them on in the account menu.';
  const CHANGES_CHECKING = 'Your in-game changes setting could not be checked just now. Nothing was sent. Repeat the change in a moment, or reload the page.';
  // Phase 1 (05M): the only operations this script will ever attempt server side, named exactly as core.js's
  // own literal Bungie paths so the existing call sites (transfer, equip, lock, postmaster pull) need no
  // change at all. Everything else -- perks, mods, loadouts -- still throws NO_WRITES below, unconditionally,
  // the same as before this feature existed.
  const PATH_OP = { '/Destiny2/Actions/Items/TransferItem/': 'transferItem', '/Destiny2/Actions/Items/EquipItem/': 'equipItem',
    '/Destiny2/Actions/Items/SetLockState/': 'setLockState', '/Destiny2/Actions/Items/PullFromPostmaster/': 'pullFromPostmaster' };
  // A new opId for every request. The worker claims an id before it sends anything and refuses it ever after, so a
  // resend under the same id can never reach Bungie. The only resend is core.js writeAttempts() after Bungie itself
  // refused with a throttle code (nothing was applied): that is a new request, with its own id. An unknown outcome is
  // never resent, and core.js blocks the item.
  const randomOpId = () => { try { return crypto.randomUUID().replace(/-/g, ''); } catch { return Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2); } };
  // refusals the worker's routing gives before an operation is even looked at
  const BEFORE_ACT = new Set(['csrf', 'cross_site', 'origin_not_allowed', 'account_mismatch', 'wrong_host']);
  const NOT_SENT = { preflight_failed: 'The app server could not check this item with Bungie, so nothing was sent. Try again.',
    rate_limited: 'Too many changes in a short time. Nothing was sent. Wait a minute and try again.',
    pull_needs_game: 'In-game retrieval required. Visit the Postmaster in Destiny 2 to collect this item.',
    not_transferrable: 'This item cannot be transferred. It stays where it is.',
    change_unresolved: 'An earlier change of yours was never finished by the app server, so it takes no new ones until the owner has checked. Nothing was sent. Check in Destiny 2 what you have now.',
    actions_not_allowed: 'Bungie does not allow apps to act on this item. Do it in Destiny 2.' };
  // 05M Phase 2A: what a refusal before sending says. Only these words; the server's text is never shown or kept.
  // (never "try again": applyplan.js classify() reads that in a message as Bungie limiting requests)
  const ITEM_CHECK = 'Bungie\u2019s item check shows something else for this item. Nothing was sent. Wait a moment, then repeat the change.';
  const NO_ITEM_CHECK = 'Bungie could not be asked about this item. Nothing was sent. Wait a moment, then repeat the change.';
  const RELOAD = 'The signed-in account does not match this page. Nothing was sent. Reload the page.';
  const SAY = Object.assign({ item_moved: ITEM_CHECK, item_not_found: ITEM_CHECK, item_mismatch: ITEM_CHECK,
    not_your_character: 'That character is not on this account. Nothing was sent. Reload the page.',
    account_mismatch: RELOAD, account_not_selected: RELOAD,
    refresh_busy: 'Your sign-in is being renewed. Nothing was sent. Try again.',
    signin_unavailable: 'Sign-in could not be checked. Nothing was sent. Try again.',
    storage_unavailable: 'The app server could not use its storage. Nothing was sent. Try again.' }, NOT_SENT);
  const saidFor = d => d.itemRead && d.itemRead !== 'answered' && d.itemRead !== 'not_found' ? NO_ITEM_CHECK : SAY[d.error];
  // refusals that are known to happen before anything is dispatched, whether or not the answer says sent: false
  const PRE_DISPATCH_403 = new Set(['writes_disabled', 'changes_off', 'operation_not_enabled']);
  const PRE_DISPATCH_401 = new Set(['signin_required', 'reauth_required']);
  // an answer that reports an outcome is never also "nothing was sent": it contradicts itself, so it stays unknown
  const nothingSent = (status, d) => d.outcome === undefined && d.error !== 'duplicate_operation' && (d.sent === false || BEFORE_ACT.has(d.error) ||
    (status === 403 && PRE_DISPATCH_403.has(d.error)) || (status === 401 && PRE_DISPATCH_401.has(d.error)));
  // What Bungie itself answered, or null. ok or refused counts only with a usable ErrorCode that says the same: a
  // success or a refusal without one is not Bungie's word, and reading it as a rejection would release the item's hold.
  const bungieAnswer = d => {
    if ((d.outcome !== 'ok' && d.outcome !== 'refused') || d.sent === false) return null;
    const b = d.bungie;
    if (!b || !Number.isInteger(b.ErrorCode) || b.ErrorCode < 1 || (d.outcome === 'ok') !== (b.ErrorCode === 1)) return null;
    return b;
  };
  const shownCode = code => Object.prototype.hasOwnProperty.call(SAY, code) || BEFORE_ACT.has(code) || PRE_DISPATCH_403.has(code) || PRE_DISPATCH_401.has(code) ? code : 'unknown';
  const api = root.CloudApi.createApi();
  const orig = { signOut: root.signOut, chooseAccount: root.chooseAccount, pickDestinyAccount: root.pickDestinyAccount, setGameChanges: root.setGameChanges };
  const M = root.D2RC_CLOUD = { api, session: null, engine: null, sync: null, applied: 0, sessionErr: null };
  const tms = ms => typeof root.timeoutMs === 'function' ? root.timeoutMs(ms) : ms;
  // 05L: where this page's start-up is, for the diagnostic trace: stage names and times only, never a token, id or address
  const stages = [], t0 = Date.now();
  const mark = n => { stages.push({ s: n, ms: Date.now() - t0 }); if (stages.length > 30) stages.shift(); };
  M.diag = () => ({ stages: stages.slice(), session: M.session ? (M.session.signedIn ? 'signed-in' : 'signed-out') : 'none', sessionErr: M.sessionErr ? M.sessionErr.why : null, sync: M.sync ? M.sync.status || 'ok' : null, engine: !!M.engine });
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
    if (s.signedIn) refreshChangesOn().then(emit).catch(() => emit()); else emit();
    startSync();
  }
  async function refresh(){
    mark('session-start');
    const s = await api.session();
    mark('session-ok'); M.sessionErr = null;
    apply(s);
    return s;
  }
  M.refresh = refresh;
  // a failed check is remembered for a few seconds, so a page that asks many times does not wait many times; every failure ends the wait
  // a player's own retry (Try again, Refresh) never waits behind the short memory of the last failure
  M.retryNow = () => { if (M.sessionErr) M.sessionErr.at = 0; };
  M.ready = () => {
    if (ready) return ready;
    if (M.sessionErr && Date.now() - M.sessionErr.at < 4000) return Promise.reject(M.sessionErr.err);
    return ready = refresh().then(s => { M.sessionErr = null; return s; }).catch(e => {
      ready = null; M.session = null; M.sessionErr = { at: Date.now(), why: e && e.timeout ? 'timeout' : 'unreachable', err: e }; mark('session-fail-' + M.sessionErr.why); emit(); throw e;
    });
  };

  /* ---------- Bungie ---------- */
  // the worker's named read for a path of the signed-in account, or null for public data
  function route(path){
    const s = M.session;
    if (/^\/User\/GetMembershipsForCurrentUser\/$/.test(path)) return '/api/bungie/memberships';
    // Phase B: public reads need no session at all -- checked first, regardless of sign-in state.
    if (path === '/Destiny2/Manifest/') return '/api/public/manifest';
    let p;
    if ((p = path.match(/^\/Destiny2\/Manifest\/([A-Za-z]+)\/(\d+)\/$/))) return '/api/public/definition?type=' + p[1] + '&hash=' + p[2];
    if (path === '/Destiny2/Milestones/') return '/api/public/milestones';
    if ((p = path.match(/^\/User\/GetMembershipsById\/(\d+)\/254\/$/))) return '/api/public/membershipsById?membershipId=' + p[1];
    const m = path.match(/^\/Destiny2\/(\d+)\/Profile\/(\d+)\/(.*)$/);
    if (!m) return null;
    // the signed-in player's own profile: the existing, session-bound, fuller-component gateway reads
    if (s && s.signedIn && m[2] === String(s.membershipId)){
      const rest = m[3];
      let x;
      if ((x = rest.match(/^\?components=([\d,]+)$/))) return '/api/bungie/profile?components=' + x[1];
      if ((x = rest.match(/^Item\/(\d+)\/\?components=([\d,]+)$/))) return '/api/bungie/item?item=' + x[1] + '&components=' + x[2];
      if ((x = rest.match(/^Character\/(\d+)\/Vendors\/\?components=([\d,]+)$/))) return '/api/bungie/vendors?character=' + x[1] + '&components=' + x[2];
      if ((x = rest.match(/^Character\/(\d+)\/Vendors\/(\d+)\/\?components=([\d,]+)$/))) return '/api/bungie/vendor?character=' + x[1] + '&vendor=' + x[2] + '&components=' + x[3];
      return null;
    }
    // Phase B: anyone else's profile (signed-out viewing, or a different account than the one signed in) --
    // the new public, rate-limited, narrower-component path. Never the signed-in player's own fuller reads.
    const c = m[3].match(/^\?components=([\d,]+)$/);
    if (!c) return null;
    return '/api/public/profile?membershipType=' + m[1] + '&membershipId=' + m[2] + '&components=' + c[1];
  }
  M.route = route;
  const unwrap = j => {
    if (j.ErrorCode !== 1){ const e = root.bungieError ? root.bungieError(j) : new Error(j.Message || j.ErrorStatus || 'Bungie API error'); e.code = j.ErrorCode; e.wait = +j.ThrottleSeconds || 0; throw e; }
    return j.Response;
  };
  // the one translation point between bungieAction()'s existing contract (core.js: hold, retry, bind, single
  // dispatch -- none of it touched here) and /api/actions/<name> (worker/app/src/actions.js act()): every
  // property writeAttempts()/throttleWait() already read off a thrown error (e.readonly, e.stale, e.ambiguous,
  // e.code, e.wait) is reproduced exactly, so that existing, already reviewed logic runs unchanged.
  async function dispatchAction(name, path, body){
    if (!M.session || !M.session.signedIn || !M.session.owner || !root.gameChangesOn(M.session.owner)){ const e = new Error(CHANGES_OFF); e.readonly = true; throw e; }
    const fields = {}; for (const k of Object.keys(body || {})) if (k !== 'membershipType') fields[k] = body[k];
    // the browser knows it is offline: nothing can leave, so nothing is left unknown
    if (root.navigator && root.navigator.onLine === false){ const e = new Error('You are offline. Nothing was sent.'); e.readonly = true; throw e; }
    let r; const t0 = Date.now(), cls = 'action:' + path.split('/').filter(Boolean).pop();
    // timing only: never allowed to change what happens to a request that has been, or is being, sent
    const quietly = fn => { try { fn(); } catch { /* measurement only */ } };
    const note = outcome => quietly(() => { if (typeof root.opsNote === 'function') root.opsNote(cls, Date.now() - t0, outcome); });
    const unclear = word => quietly(() => { if (typeof root.latUnknown === 'function') root.latUnknown(word, t0); });
    try { r = await api.post('/api/actions/' + name, Object.assign({ owner: M.session.owner, opId: randomOpId() }, fields)); }
    catch (e){ note('transport'); unclear('no_answer'); const er = new Error('The app server did not answer, so this change could not be confirmed.'); er.ambiguous = true; er.lost = true; throw er; }
    const d = r.data || {};
    const notSent = nothingSent(r.status, d), bungie = bungieAnswer(d);
    // 05M Phase 2A: only an answer from Bungie counts as a Bungie success or error. The app's own refusal and an
    // answer that leaves the outcome open are each counted apart.
    if (notSent) quietly(() => { if (typeof root.latRefused === 'function') root.latRefused(d.error, d.itemRead, r.timing, t0); });
    // a few Bungie codes do not say what happened (core.js holds those): an open outcome, not a Bungie error
    else if (bungie && typeof UNKNOWN_OUTCOME !== 'undefined' && UNKNOWN_OUTCOME.has(bungie.ErrorCode)){ note('unknown'); unclear('bungie_unclear'); }
    else if (bungie) note(bungie.ErrorCode === 1 ? '' : 'error');
    else if (d.outcome === 'ambiguous'){ note('unknown'); unclear('bungie_unclear'); }
    else if (d.outcome === 'ok' || d.outcome === 'refused'){ note('unknown'); unclear('bad_answer'); }
    else unclear(d.error);
    quietly(() => { if (typeof root.latServer === 'function') root.latServer(name, r.timing, t0); });   // Phase 0: where the app server spent the time
    if (notSent && r.status === 403 && d.error === 'writes_disabled'){ quietly(() => { M.refreshChangesOn().then(emit).catch(() => emit()); }); const e = new Error(WRITES_OFF); e.readonly = true; throw e; }
    if (notSent && r.status === 403 && (d.error === 'changes_off' || d.error === 'operation_not_enabled')){ const e = new Error(CHANGES_OFF); e.readonly = true; throw e; }
    if (notSent && r.status === 401 && (d.error === 'signin_required' || d.error === 'reauth_required')){ apply({ signedIn: false }); const e = new Error('Sign in again to make changes.'); e.stale = true; throw e; }
    // the same id was claimed before: what happened to that request is not known here
    if (d.error === 'duplicate_operation'){ const e = new Error('That change was already asked for once, so it is not known whether it happened. Refresh to see what you have now.'); e.ambiguous = true; throw e; }
    // "nothing was sent" needs the server to say so (or a refusal known to come before dispatch), never the status alone
    if (notSent && r.status === 409){ const e = new Error(saidFor(d) || 'The app server refused this change before sending it (unknown). Nothing was sent.'); e.stale = true; throw e; }
    if (d.outcome === 'ambiguous'){ const e = new Error('No clear answer came back from Bungie, so this change may or may not have happened. It was not sent again. Refresh to see what you have now.'); e.ambiguous = true; throw e; }
    // the worker says it sent nothing (sent: false), or refused before looking at the operation
    if (notSent){ const e = new Error(saidFor(d) || 'The app server refused this change before sending it (' + (BEFORE_ACT.has(d.error) ? d.error : 'unknown') + '). Nothing was sent.'); e.readonly = true; if (d.error === 'pull_needs_game' || d.error === 'not_transferrable' || d.error === 'actions_not_allowed') e.skip = true; throw e; }
    if (!bungie){ const e = new Error('The app server could not confirm this change (' + (d.error ? shownCode(d.error) : r.status) + ').'); e.ambiguous = true; throw e; }
    if (bungie.ErrorCode !== 1){
      const e = root.bungieError ? root.bungieError(bungie) : new Error(bungie.Message || bungie.ErrorStatus || 'Bungie API error'); e.code = bungie.ErrorCode; e.wait = +bungie.ThrottleSeconds || 0; throw e;
    }
    return bungie.Response;
  }
  root.bungie = async function(path, body, plainBody, opts){
    if (body || /\/Destiny2\/Actions\//.test(path)){
      const name = Object.prototype.hasOwnProperty.call(PATH_OP, path) ? PATH_OP[path] : null;
      if (!name){ const e = new Error(NO_WRITES); e.readonly = true; throw e; }
      return dispatchAction(name, path, body);
    }
    let down = null;
    try { await M.ready(); } catch (e) { down = e; /* a public read below still works */ }
    // a read of the player's own account needs the session: say so, plainly, instead of waiting or reading as someone signed out
    if (down && /^\/(User\/GetMembershipsForCurrentUser\/|Destiny2\/\d+\/Profile\/\d+\/)/.test(path)){
      const e = new Error('The app server did not answer, so your sign-in could not be checked. Check your connection, then try again.'); e.cloudDown = true; e.timeout = !!down.timeout; throw e;
    }
    const named = route(path);
    const ms = opts && opts.timeout != null ? opts.timeout : 45000;
    if (!named){
      // Phase B: a gatewayReads build never has a key to fall back with in the first place (config.js
      // carries no apiKey field at all), but this is a deliberate, explicit refusal, not a side effect of
      // that absence -- a future bug that leaves some path unmapped by route() must fail loudly and never
      // silently attempt a direct, unauthenticated call to Bungie from the browser.
      if (C.gatewayReads){ const e = new Error('This build has no direct Bungie access; the app server did not provide a route for this read.'); e.gatewayGap = true; throw e; }
      const ctl = typeof AbortController === 'function' ? new AbortController() : null, tm = ctl ? setTimeout(() => ctl.abort(), tms(ms)) : 0;
      let r; try { r = await root.net('https://www.bungie.net/Platform' + path, 'Bungie API', { headers: { 'X-API-Key': C.apiKey }, cache: 'no-store', signal: ctl ? ctl.signal : undefined }); }
      catch (e){ if (ctl && ctl.signal.aborted) throw new Error('Bungie request timed out after ' + Math.round(ms / 1000) + ' s'); throw e; }
      finally { clearTimeout(tm); }
      let j; try { j = await r.json(); } catch { throw new Error('Bungie API returned HTTP ' + r.status); }
      return unwrap(j);
    }
    const since = Date.now();
    let r; try { r = await api.get(named, ms); } catch (e){ if (e && e.timeout) throw new Error('The app server did not answer in time. Check your connection, then try again.'); throw e; }
    const d = r.data || {};
    const quietly = fn => { try { fn(); } catch { /* measurement only */ } };
    quietly(() => { if (typeof root.latServer === 'function') root.latServer('read', r.timing, since); });
    quietly(() => { if (typeof root.latRead === 'function') root.latRead(r.data, r.timing); });
    if (d.error === 'signin_required'){ apply({ signedIn: false }); const e = new Error('Sign in again to continue.'); e.stale = true; throw e; }
    if (d.error === 'reauth_required'){ if (M.session) M.session.provider = 'reauth_required'; emit(); throw new Error('Bungie needs you to sign in again. Your saved builds stay on this device.'); }
    if (d.error === 'account_mismatch' || d.error === 'csrf'){ await refresh(); throw root.staleAccount ? root.staleAccount() : new Error('The signed-in account changed.'); }
    if (d.ErrorCode === undefined){
      const busy = d.error === 'rate_limited' || r.status === 429, e = new Error(busy ? 'Too many requests. Wait a minute and try again.' : 'The app server could not read Bungie (' + (d.error || r.status) + ').');
      if (busy) e.rateWait = Math.min(300, Math.max(1, Number(d.retryAfter) || 60));   // seconds, core.js patiently()
      throw e;
    }
    let res;
    const ops = outcome => quietly(() => { if (typeof root.opsNote === 'function') root.opsNote(root.opsClass(path), Date.now() - since, outcome); });
    try { res = unwrap(d); } catch (e){ ops('error'); throw e; }
    ops('');
    quietly(() => { if (typeof root.noteResponse === 'function') root.noteResponse(res, since, Date.now()); });   // response time, as core.js bungie() records it
    // this replaces core.js bungie(), so what a read settles has to be called here too, in the same order: opening
    // Review for held items (issue #175; no read lifts a hold), then transaction cards. The player's own session-bound reads only, never a public one,
    // with core.js's own conditions unchanged, and neither can fail the read.
    if (/^\/api\/bungie\/(profile|item)\?/.test(named)){
      if (typeof root.unlockReview === 'function') try { root.unlockReview(path, since, res); } catch (e){ console.warn('holds', e); }
      if (typeof root.reconcileTxns === 'function') try { root.reconcileTxns(path, since, res); } catch (e){ console.warn('reconcile', e); }
    }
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
  let choosing = false;   // the player is picking another account: nothing is known to be on
  root.chooseAccount = async function(ms){
    // fail closed for the whole gap between picking a new account and refresh() re-confirming consent for
    // it: a write attempted mid-switch must never be judged by the OUTGOING account's cached answer.
    choosing = true;
    try {
      const m = await orig.chooseAccount(ms);
      const r = await api.post('/api/account/select', { membershipId: String(m.membershipId) });
      if (r.status !== 200) throw new Error('That Destiny account could not be selected.');
      if (M.session) M.session.consentOn = M.session.writesEnabled = undefined;   // the outgoing account's answer ends here, also if the next read fails
      choosing = false;
      await refresh();
      return m;
    } finally { choosing = false; }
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
  // Phase 1: server-confirmed consent, not the local-only toggle core.js's own gameChangesOn/gcAssert read --
  // cloudmode.js shadows both (classic scripts share one global scope; this file loads after core.js) so every
  // existing caller (write controls, gc-ro dimming, every action handler) gets the real answer with no change
  // of its own. The server's own game_changes table in actions.js act() is still checked again, unconditionally,
  // on every dispatch -- this cached flag only decides whether to attempt a request, never whether it succeeds.
  // Two independent, both-required signals, matched exactly to what act() itself checks server side: this
  // account's own server-confirmed consent (M.session.consentOn, game_changes), and the global switch
  // (M.session.writesEnabled, env.WRITES_ENABLED) -- gameWritesEnabled() is the honest, separate read of the
  // second one, since "the account said yes" and "writes are even possible right now" are different facts and
  // this script must never report one as if it answered for both.
  root.gameChangesOn = owner => {
    const cur = M.session && M.session.signedIn ? M.session.owner : '';
    if (!cur) return false;
    if (owner && owner !== cur) return false;
    if (choosing || root.gcUntold(cur) || root.gcHalt(cur)) return false;   // turned off here: that counts before the server knows it
    return M.session.consentOn === true && M.session.writesEnabled === true;
  };
  root.gameWritesEnabled = () => M.session && M.session.signedIn ? M.session.writesEnabled === true : false;
  // the account's own setting as the server holds it, whether or not changes are open: what is left to turn off while they are closed
  root.gameConsentSaved = () => !!(M.session && M.session.signedIn && M.session.consentOn === true && !root.gcUntold(M.session.owner) && !root.gcHalt(M.session.owner));
  root.gameWritesBlocked = NO_WRITES;   // informational only: no caller reads this today
  // Off and not known yet are different facts. A page that comes back to the front reads its session again and does not know
  // the setting until the next answer; so does one whose read failed. Nothing is sent then, but it is not "turned off" either:
  // core.js changesKnown() waits for the answer, within its limits.
  root.changesUnknown = () => !!(M.session && M.session.signedIn && (choosing || typeof M.session.consentOn !== 'boolean' || typeof M.session.writesEnabled !== 'boolean'));
  root.gcAssert = owner => {
    if (root.gameChangesOn(owner)) return;
    const s = M.session, mine = s && s.signedIn && (!owner || owner === s.owner);
    const e = new Error(mine && root.changesUnknown() ? CHANGES_CHECKING : mine && s.writesEnabled === false ? WRITES_OFF : CHANGES_OFF); e.readonly = true; throw e;
  };
  // One read, and up to three more when it fails. Only the newest question counts (checkGen), and only for the session it was
  // asked for: an older answer never puts back what a newer one, the player's own switch or an account change has decided.
  const CHECK_AGAIN = [1000, 3000, 8000]; let enabled, checkGen = 0, checking = false, checkT = 0, checkEnd = 0;
  async function refreshChangesOn(again){
    const s = M.session, gen = ++checkGen, n = again === undefined ? 0 : again;
    clearTimeout(checkT);
    if (!s || !s.signedIn){ checking = false; return; }
    checking = true; s.consentOn = s.writesEnabled = undefined;
    let ok = false, status = 0;
    // the same for a read: what it says may be from before an "on" that is answered while it is on its way
    const before = !!(s.owner && onOut(s.owner));
    try {
      const r = await api.get('/api/settings/game-changes', 8000);
      if (gen !== checkGen || M.session !== s) return;
      if (r.status === 401 && r.data && (r.data.error === 'signin_required' || r.data.error === 'reauth_required')){ checking = false; apply({ signedIn: false }); return; }   // signed out: as every other read says it
      // both read from the one response, both fail closed together on anything short of a clean 200: an
      // unreadable or malformed answer must never be read as "consent is fine, only writes are off" or the
      // reverse -- either real fact missing means neither is reported as on.
      status = r.status; ok = r.status === 200 && r.data && typeof r.data.on === 'boolean' && typeof r.data.writesEnabled === 'boolean' && (!r.data.owner || r.data.owner === s.owner);   // and it is this account's answer
      if (ok){
        s.consentOn = r.data.on; s.writesEnabled = enabled = r.data.writesEnabled;
        if (offWaits(s.owner)){   // turned off here, not settled at the server: it still says on = told again, once per answer; an on still out = told again later
          if (onOut(s.owner)){ if (!turning) tellLater(s.owner, 0); } else if (r.data.on) tell(s.owner, false).catch(() => {}); else if (before){ if (!turning) tellLater(s.owner, 0); } else settled(s.owner);
        }
      }
    }
    catch { if (gen !== checkGen || M.session !== s) return; }
    // refused (signed out, another account) will not change by asking again, and too many requests get worse by it; anything else may
    if (!ok && ![401, 403, 429].includes(status) && n < CHECK_AGAIN.length) checkT = setTimeout(() => { if (gen === checkGen && M.session === s) refreshChangesOn(n + 1).then(emit).catch(() => emit()); }, tms(CHECK_AGAIN[n]));
    else { checking = false; checkEnd = Date.now(); }
    if (typeof root.syncGcClass === 'function') try { root.syncGcClass(); } catch {}
  }
  M.refreshChangesOn = () => refreshChangesOn();
  // somebody waits for the answer, or the connection is back: ask again when no question is open, 15 seconds after the last one ended
  root.recheckChanges = () => { if (!choosing && root.changesUnknown() && !checking && Date.now() - checkEnd > tms(15000)) refreshChangesOn().then(emit).catch(() => emit()); };
  // 05M Phase 1 (owner approval, Dec 21 2026): returns the confirmed outcome (true/false) so a caller that owns
  // its own UI control, such as cloud/cloudui.js's settings toggle, can wait for it rather than guess from a
  // later, unrelated re-render; a caller that still fires-and-forgets (the original use) is unaffected.
  // On a refused or unreachable write, writesEnabled (a global, deployment-wide fact this one request's own
  // failure says nothing about) is never invented from it -- refreshChangesOn() re-reads the real, current
  // truth instead, so a transient write failure cannot make an otherwise-enabled deployment look disabled.
  // Off counts at once, here and in every other tab of this browser (the local record is what they see), before and even without
  // the server's answer; on counts only when the server has confirmed it. Requests go one after the other, and only the answer to
  // the last choice counts, whichever tab it was made in.
  const TELL_MS = 15000, TELL_AGAIN = [5000, 15000, 60000, 300000]; let telling = Promise.resolve(), choice = 0, turning = 0, tellT = 0, askN = 0;
  const asks = new Map(), tab = Math.random().toString(36).slice(2, 10);   // this tab's requests to turn it on that have no answer yet
  const onOut = owner => [...asks.values()].some(x => x.owner === owner && Date.now() - x.at < 300000) || root.gcAsking(owner);
  // Another tab can write the record back as it was a moment before (WebKit shares storage between tabs with a delay): a note of
  // this tab's own request that is answered already is taken out again, or an off would be told again for minutes
  const notes = owner => { try { return JSON.parse(root.localStorage.getItem('gameChanges') || 'null').owners[owner].ask || {}; } catch { return {}; } };
  function tidy(owner){ for (const id of Object.keys(notes(owner))) if (id.startsWith(tab) && !asks.has(id)) root.gcAsking(owner, id, false); }
  // the player is turning it on in another tab right now: telling an older off again would cancel that
  const onElsewhere = owner => Object.entries(notes(owner)).some(([id, at]) => !id.startsWith(tab) && Math.abs(Date.now() - at) < TELL_MS + 5000);
  const offWaits = owner => !!(root.gcUntold(owner) || root.gcHalt(owner));
  const settled = owner => { clearTimeout(tellT); root.gcUntold(owner, 0); root.gcHalt(owner, false); };
  // off, and the server has to hear it (again). One that could not be saved before is saved now if it can be
  function owe(owner){ if (record(owner).startsWith('false|')) root.gcUntold(owner, 2); else try { if (orig.setGameChanges) orig.setGameChanges(owner, false, 'user', 2); } catch { /* gcHalt keeps it off */ } }
  const shown = () => { if (typeof root.syncGcClass === 'function') try { root.syncGcClass(); } catch {} emit(); };
  const record = owner => { try { const r = JSON.parse(root.localStorage.getItem('gameChanges') || 'null').owners[owner]; return r ? r.on + '|' + r.at : ''; } catch { return ''; } };
  // Off now, and nothing still under way may change that. A read under way has cleared what is known about the deployment: the last
  // answer counts again (it is the same for everybody); without one it is asked for, or this page would say Checking for good.
  function offHere(){
    choice++; checkGen++; clearTimeout(checkT); checking = false; M.session.consentOn = false;
    if (typeof M.session.writesEnabled !== 'boolean') M.session.writesEnabled = enabled;
    shown();
  }
  const reread = () => refreshChangesOn().then(emit).catch(() => emit());
  // The server does not know of an off yet: told again after 5, 15 and 60 seconds, then every 5 minutes, and when the connection is back
  function tellLater(owner, n){ clearTimeout(tellT); tellT = setTimeout(() => { if (!M.session || M.session.owner !== owner || turning || !offWaits(owner)) return; if (onElsewhere(owner)) tellLater(owner, n); else tell(owner, false, n + 1).catch(() => {}); }, tms(TELL_AGAIN[Math.min(n, TELL_AGAIN.length - 1)])); }
  root.addEventListener('online', () => { const o = M.session && M.session.signedIn && M.session.owner; if (o && !turning && !onElsewhere(o) && (root.gcUntold(o) === 2 || root.gcHalt(o))) tell(o, false).catch(() => {}); });
  function tell(owner, on, n = 0){
    const mine = ++choice, was = record(owner), here = () => M.session && M.session.signedIn && M.session.owner === owner;
    // still the last choice: none was made here since, and none in another tab (its record; the event for it can come later)
    const last = () => here() && mine === choice && (!on || record(owner) === was);
    const run = async () => {
      if (!last()) return false;
      let r = null; const ask = on ? tab + (++askN) : '';
      // an "on" still out when this "off" is sent can reach the server after it, and be answered before it: looked at before sending
      const raced = !on && onOut(owner);
      if (on){ clearTimeout(tellT); turning++; asks.set(ask, { owner, at: Date.now() }); root.gcAsking(owner, ask, true); }
      const sent = api.post('/api/settings/game-changes', { owner, on }).then(x => { r = x; }, () => {}).finally(() => { if (on){ asks.delete(ask); root.gcAsking(owner, ask, false); } });
      await Promise.race([sent, new Promise(z => setTimeout(z, tms(TELL_MS)))]);
      if (on) turning--;
      // an off came meanwhile, here or in another tab: it has to reach the server after this, also when it was confirmed before
      if (!last()){ if (on && here() && record(owner) !== was && record(owner).startsWith('false|')){ owe(owner); if (mine === choice) offHere(); tellLater(owner, 0); } return false; }
      if (!(r && r.status === 200 && r.data && typeof r.data.on === 'boolean' && typeof r.data.writesEnabled === 'boolean')){
        if (!on){ owe(owner); tellLater(owner, n); }
        // on without an answer: what the server says now is what counts, and what the player is told
        if (on || typeof M.session.writesEnabled !== 'boolean') await refreshChangesOn();
        if (on && last()){
          if (M.session.consentOn === true){ shown(); return true; }
          // it can still arrive: what the player is told now, off, is made true at the server too. A clear refusal cannot
          if (!(r && r.status >= 400 && r.status < 500)){ owe(owner); offHere(); }
          if (offWaits(owner)) tellLater(owner, 0);
        }
        shown(); return false;
      }
      checkGen++; clearTimeout(checkT); checking = false;   // newer than any read still on its way
      M.session.consentOn = r.data.on; M.session.writesEnabled = enabled = r.data.writesEnabled;
      // off is known now, unless an earlier request to turn it on is still out: it could arrive after this one, so it is told once more
      if (!r.data.on && !on){ if (raced || onOut(owner)){ if (root.gcUntold(owner) === 2) root.gcUntold(owner, 1); tellLater(owner, n); } else settled(owner); }
      shown(); return r.data.on === on;
    };
    return telling = telling.then(run, run);
  }
  root.setGameChanges = function(owner, on, src){
    on = !!on;
    if (!M.session || !M.session.signedIn || M.session.owner !== owner){ if (!on && orig.setGameChanges) orig.setGameChanges(owner, false, src); return Promise.resolve(false); }
    if (on) return tell(owner, true).then(ok => { if (ok && orig.setGameChanges){ clearTimeout(tellT); orig.setGameChanges(owner, true, src); shown(); } return ok; });
    root.gcHalt(owner, true); offHere();   // first in this page's own memory: that cannot fail
    try { if (orig.setGameChanges) orig.setGameChanges(owner, false, src, 1); } catch { /* not saved: this page stays off, and the server is told */ }
    return tell(owner, false);
  };
  // the player's choice in another tab of this browser: off counts here at once, on is asked for at the server
  root.addEventListener('storage', e => {
    if (e.key !== 'gameChanges' || !M.session || !M.session.signedIn) return;
    const of = v => { try { return JSON.parse(v || 'null').owners[M.session.owner] || null; } catch { return null; } }, r = of(e.newValue), o = of(e.oldValue);
    if (!r) return;
    if (r.ask) tidy(M.session.owner);
    const owed = r.on === false && r.untold && !(o && o.untold);
    if (!owed && o && o.on === r.on && o.at === r.at){ shown(); return; }   // only a mark on the same choice was changed
    if (!owed && r.src !== 'user') return;
    if (r.on === false){ offHere(); if (typeof M.session.writesEnabled !== 'boolean') reread(); }
    else if (M.session.consentOn === false) reread();
  });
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
      onProgress: left => { if (M.sync && M.sync.status === 'syncing' && engineOwner === owner){ M.sync = Object.assign({}, M.sync, { pending: left }); for (const f of progress) f(); } },
      alive: () => get('acctOwner') === owner && !!(M.session && M.session.signedIn && M.session.owner === owner) });
    // 05L: reading the saved sync state waits on the browser's storage; if that never answers the footer says so and the page goes on
    const eng = M.engine, real = eng.status().catch(e => ({ status: 'unavailable', error: 'storage', enabled: false, conflicts: [], localOnly: [], removed: [] }));   // unreadable is not "off": nothing offers to turn sync on
    mark('status-start');
    const first = await Promise.race([real, new Promise(r => setTimeout(() => r(null), tms(8000)))]);
    if (first){ M.sync = first; mark('status-ok'); }
    else {
      M.sync = { status: 'unavailable', error: 'storage', enabled: false, conflicts: [], localOnly: [], removed: [] }; mark('status-timeout');
      real.then(late => { if (late.status !== 'unavailable' && M.engine === eng && M.sync && M.sync.status === 'unavailable'){ M.sync = late; mark('status-late'); emit(); if (late.enabled) schedule(1500); } });
    }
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
    if (!M.engine || (M.sync && M.sync.status === 'unavailable')) return M.sync;   // 05L: nothing runs on a sync state this page could not read
    if (running){ again = true; return M.sync; }
    running = true;
    try {
      if (await ownAccount()){
        M.sync = Object.assign(M.sync || {}, { status: 'syncing' }); emit();
        const eng = M.engine, r = await eng.sync();
        if (M.engine === eng){   // else the account was switched meanwhile: that result is not this one's
          M.sync = r;
          snapshot = watched();
          if (r.applied){
            M.applied += r.applied;
            root.dispatchEvent(new CustomEvent('d2rc:loadouts', { detail: { why: 'sync' } }));
            const st = pageState();
            if (typeof root.render === 'function' && st && st.items && st.items.length){ try { root.render(); } catch (e){ console.warn(e); } }
          }
        }
      }
    } finally { running = false; emit(); }
    later();
    if (again){ again = false; schedule(500); }
    return M.sync;
  };
  function schedule(delay){
    if (!M.engine || !M.sync || !M.sync.enabled) return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!root.document.hidden) M.run(); }, delay == null ? 1500 : delay);
  }
  M.schedule = schedule;
  // how many are left while a run goes on: only for the panel that shows it. The other listeners draw whole pages again
  const progress = []; M.onProgress = f => { progress.push(f); };
  // not finished, and nobody asked it to wait: once more after a minute, then ever later, at most every ten minutes
  let retry = 0, tries = 0;
  function later(){
    clearTimeout(retry); const y = M.sync;
    if (!y || !y.enabled || (y.wait && y.status !== 'offline') || !(['pending', 'offline', 'busy'].includes(y.status) || (y.status === 'conflict' && y.pending))){ tries = 0; return; }
    retry = setTimeout(() => schedule(0), tms(Math.min(600e3, 65e3 * 2 ** tries++)));
  }
  M.later = later;   // also for a run that was not started here (turning sync on)
  root.document.addEventListener('visibilitychange', () => {
    if (root.document.hidden) return;
    if (M.session && M.session.signedIn) refresh().then(() => schedule(200)).catch(() => {});
    else if (M.sessionErr) M.ready().then(() => schedule(200)).catch(() => {});
  });
  root.addEventListener('online', () => { schedule(500); root.recheckChanges(); if (M.sessionErr && !M.session) M.ready().then(() => schedule(200)).catch(() => {}); });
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
