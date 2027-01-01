/* Shared helpers for every page (loaded in <head> after rating.js, before the page script).
   One copy instead of seven: Bungie requests (bungie, bungieAction with throttle retry), the IndexedDB cache,
   manifest lookups (ent, entMany), moving items (transfer, pullFromPostmaster, pullTo, setLock), notices
   (setStatus, toast), the Pull-to select (fillCharSel), the signed-in account (getAccount) and the sign-in
   renewal (autoRenew). They use each page's own globals at call time: $, ls, auth, state, sleep, selChar, CLASS,
   PAGE. A page must NOT declare a function or top-level const/let with these names again. */
const entMem = new Map();
/* App styled confirmation (Task 05H hotfix), instead of the browser's confirm(): uiConfirm({ title, body, ok, cancel,
   danger }) -> Promise<boolean>. Text only (no HTML from data), Escape or the backdrop = cancel, focus returns to where it
   was, one at a time. Used for previews and confirmations; it never sends anything itself. */
// the page behind a sheet or dialog stops scrolling; nested locks count; the scrollbar's width is kept as padding (05H hotfix)
let pageLocks = 0;
function pageLock(on){
  const h = document.documentElement;
  // the width goes straight into padding: a custom property on <html> is inherited and restyles every node (05K.1)
  if (on){ if (pageLocks++ === 0){ const w = innerWidth - h.clientWidth; if (w > 0) h.style.paddingRight = w + 'px'; h.classList.add('page-lock'); } }
  else if (pageLocks > 0 && --pageLocks === 0){ h.classList.remove('page-lock'); h.style.paddingRight = ''; }
}
// 05K.1: Detailed / Compact / Grid on the card pages. Style only: one class on the card grid, so switching never
// re-renders, rescans or changes filters, picks or order. A display preference of this device (localStorage invView).
function invViewSwitch(grid){
  if (!grid) return;
  const modes = [['detailed', 'Detailed'], ['compact', 'Compact'], ['grid', 'Grid']];
  const bar = document.createElement('div');
  bar.className = 'seg invseg'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Card layout');
  bar.innerHTML = modes.map(m => '<button type="button" data-invview="' + m[0] + '">' + m[1] + '</button>').join('');
  const apply = v => {
    const on = modes.some(m => m[0] === v) ? v : 'detailed';
    grid.classList.toggle('iv-compact', on === 'compact'); grid.classList.toggle('iv-grid', on === 'grid');
    bar.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.invview === on)));
  };
  bar.addEventListener('click', e => {
    const b = e.target.closest('[data-invview]'); if (!b) return;
    try { localStorage.setItem('invView', b.dataset.invview); } catch {}
    apply(b.dataset.invview);
  });
  let saved = null; try { saved = localStorage.getItem('invView'); } catch {}
  grid.parentNode.insertBefore(bar, grid); apply(saved);
}

// 05K.1 shared filter presentation. Layout only: pages keep their own state, counts and matching.
// The active filters as removable chips with one "Clear all". items: [{ label, remove() }]; clearAll() resets them all.
const fbEsc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function fbActive(el, items, clearAll){
  if (!el) return;
  el.innerHTML = items.map((x, i) => '<button type="button" class="chip fb-pill" data-fbx="' + i + '" aria-label="Remove filter: ' + fbEsc(x.label) + '">' + fbEsc(x.label) + '<span aria-hidden="true">✕</span></button>').join('') +
    (items.length ? '<button type="button" class="ghost fb-clear" data-fbclear>Clear all</button>' : '');
  el.onclick = e => { const x = e.target.closest('[data-fbx]'); if (x){ items[+x.dataset.fbx].remove(); return; } if (e.target.closest('[data-fbclear]')) clearAll(); };
}
// A list with no results says so and offers the ways out. actions: [{ label, run() }]
function fbEmpty(el, message, actions){
  el.innerHTML = '<div class="fb-empty" role="status"><p>' + fbEsc(message) + '</p><div class="fb-ways">' + actions.map((a, i) => '<button type="button" class="ghost" data-fbway="' + i + '">' + fbEsc(a.label) + '</button>').join('') + '</div></div>';
  el.querySelectorAll('[data-fbway]').forEach(b => b.onclick = () => actions[+b.dataset.fbway].run());
}
// "More filters" (details.wf-more / details.fmore) is an inline disclosure on a wide screen and a bottom sheet on a
// phone: the same element, never a copy. This adds what a sheet needs: a backdrop that takes the taps, page scroll lock,
// Escape, a Done button that stays in view, and focus back to the summary. Pages that redraw a bar fire d2rc:fbsync.
(() => {
  const SEL = 'details.wf-more, details.fmore';
  const phone = () => matchMedia('(max-width: 640px)').matches;
  let locked = false, wanted = false;   // on a phone the sheet opens only when the player taps for it
  const openOne = () => phone() ? [...document.querySelectorAll(SEL)].find(d => d.open && d.getClientRects().length) : null;
  const close = d => { wanted = false; d.open = false; sync(); const s = d.querySelector('summary'); if (s) s.focus({ preventScroll: true }); };
  function sync(){
    // a bar redrawn "open" because filters are on, or a wide layout shrunk, must not cover the page by itself
    if (!phone()) wanted = false;
    else if (!wanted) document.querySelectorAll(SEL).forEach(x => { if (x.open) x.open = false; });
    const d = openOne();
    document.querySelectorAll('.fb-back').forEach(b => { if (!d || b.nextElementSibling !== d) b.remove(); });
    if (d){
      // the backdrop is a sibling, so it shares the sheet's stacking order wherever the bar sits
      if (!d.previousElementSibling || !d.previousElementSibling.classList.contains('fb-back')){
        const back = document.createElement('div'); back.className = 'fb-back'; back.setAttribute('aria-hidden', 'true'); back.onclick = () => close(d); d.before(back);
      }
      if (!d.querySelector(':scope > .fb-done')){
        const done = document.createElement('button'); done.type = 'button'; done.className = 'primary fb-done'; done.textContent = 'Done'; done.onclick = () => close(d); d.appendChild(done);
      }
    }
    if (!!d !== locked){ locked = !!d; pageLock(locked); document.documentElement.classList.toggle('fb-sheet-open', locked); }
  }
  document.addEventListener('click', e => { const s = e.target.closest && e.target.closest('summary'); if (s && phone() && s.parentElement.matches(SEL)) wanted = !s.parentElement.open; }, true);
  document.addEventListener('toggle', e => { if (e.target.matches && e.target.matches(SEL)) sync(); }, true);
  document.addEventListener('keydown', e => { if (e.key !== 'Escape') return; const d = openOne(); if (d){ e.stopPropagation(); close(d); } }, true);
  addEventListener('resize', sync);
  document.addEventListener('d2rc:fbsync', sync);
})();
// 05K.1: shared behaviour for a full item panel that is shown and hidden by its "hidden" class (My Weapons, Lookup, Armor
// Triage): announced as a dialog, focus moves in, Tab stays inside, the page behind does not scroll, and focus goes back to
// what opened it. Closing stays with the page (Escape, the close button, the backdrop).
function dialogA11y(el){
  if (!el) return;
  let open = false, back = null, key = '', pending = false, opener = '';
  // what was clicked to open it: cards are not focusable, so the focused element alone cannot say
  document.addEventListener('click', e => { if (open || !e.target.closest) return; const c = e.target.closest('[data-open]'); opener = c ? c.getAttribute('data-open') : ''; }, true);
  // the content can be drawn after the panel is shown: move focus once the close button exists
  const enter = () => { if (!open || above()) return; const c = el.querySelector('.dclose'); if (c && (pending || document.activeElement === document.body)){ pending = false; c.focus({ preventScroll: true }); } };
  const focusables = () => [...el.querySelectorAll('button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])')].filter(e => !e.disabled && e.getClientRects().length);
  const above = () => document.querySelector('.uic, .pk-sheet, #acctPicker:not(.hidden)');
  const sync = () => {
    const now = !el.classList.contains('hidden');
    if (now){ const n = el.querySelector('.dname'); el.setAttribute('aria-label', n ? n.textContent.trim().slice(0, 120) : 'Item details'); }
    if (now === open){ enter(); return; }
    open = now; pageLock(now);
    if (now){
      back = document.activeElement; key = opener; opener = '';
      el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
      pending = true; setTimeout(enter, 0);
    } else {
      pending = false;
      let to = key ? [...document.querySelectorAll('[data-open]')].find(e => e.getAttribute('data-open') === key && e.getClientRects().length) || null : null;
      if (!to && back && back.isConnected && back !== document.body) to = back;
      if (to && to.focus){ if (!to.matches('button, [href], input, select, textarea, summary, [tabindex]')) to.setAttribute('tabindex', '-1'); to.focus({ preventScroll: true }); }
      back = null;
    }
  };
  new MutationObserver(sync).observe(el, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true });
  document.addEventListener('keydown', e => {
    if (!open || e.key !== 'Tab' || above()) return;
    const f = focusables(); if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (i < 0 && !el.contains(document.activeElement) && document.activeElement !== document.body) return;
    if (i < 0 || (e.shiftKey ? i === 0 : i === f.length - 1)){ e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
  });
  sync();
}
// one confirmation at a time: opening another cancels the open one through its own cleanup (it resolves false, its key
// listener goes, its page lock is released, focus is not restored to a stale element) before the new one appears
let uicOpen = null;
function uiConfirm(o){
  o = o || {};
  if (uicOpen) uicOpen(false, true);
  return new Promise(resolve => {
    const back = document.activeElement, w = document.createElement('div');
    w.className = 'uic'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true'); w.setAttribute('aria-labelledby', 'uicTitle'); w.setAttribute('aria-describedby', 'uicBody');
    w.innerHTML = '<div class="uic-box"><h3 id="uicTitle"></h3><div class="uic-body" id="uicBody"></div><div class="uic-foot"><button type="button" class="ghost" id="uicNo"></button><button type="button" class="primary" id="uicOk"></button></div></div>';
    w.querySelector('#uicTitle').textContent = o.title || 'Confirm';
    w.querySelector('#uicBody').textContent = o.body || '';
    w.querySelector('#uicNo').textContent = o.cancel || 'Cancel';
    const ok = w.querySelector('#uicOk'); ok.textContent = o.ok || 'OK'; if (o.danger) ok.classList.add('danger');
    let closed = false;
    const done = (v, replaced) => { if (closed) return; closed = true; if (uicOpen === done) uicOpen = null;
      w.remove(); document.removeEventListener('keydown', key, true); pageLock(false); if (!uicOpen) document.documentElement.classList.remove('uic-open');
      if (!replaced && back && back.isConnected && back.focus) back.focus({ preventScroll: true }); resolve(v); };
    uicOpen = done;
    const key = e => { if (e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); done(false); } else if (e.key === 'Tab'){ const f = [w.querySelector('#uicNo'), ok]; const i = f.indexOf(document.activeElement); e.preventDefault(); f[(i + (e.shiftKey ? 1 : 1)) % 2].focus(); } };
    // a click in the dialog is never an "outside click" for the card or menu that opened it
    w.addEventListener('click', e => { e.stopPropagation(); if (e.target === w) done(false); else if (e.target.id === 'uicOk') done(true); else if (e.target.id === 'uicNo') done(false); });
    const hold = e => { if (!e.target.closest('.uic-body')) e.preventDefault(); };   // the page behind never scrolls from here
    w.addEventListener('wheel', hold, { passive: false }); w.addEventListener('touchmove', hold, { passive: false });
    document.addEventListener('keydown', key, true);
    document.body.appendChild(w); document.documentElement.classList.add('uic-open'); pageLock(true);
    (o.danger || o.careful ? w.querySelector('#uicNo') : ok).focus();   // careful: the keyboard starts on the harmless answer
  });
}
// 05J: an error with technical lines ('Request:' / 'URL:' ...) shows its first line; the rest is kept in data-more and opens under Details
function setStatus(msg, err){ const s = $('status'), m = String(msg == null ? '' : msg), i = err ? m.indexOf('\nRequest: ') : -1;
  s.textContent = i < 0 ? m : m.slice(0, i); if (i >= 0) s.dataset.more = m.slice(i + 1); else if (err && lastNet && m.indexOf(lastNet.msg) === 0) s.dataset.more = lastNet.more; else delete s.dataset.more; s.className = err ? 'err' : ''; }
function toast(msg){
  if (/^(Sent|Moved|Pulled|Equipped|Locked|Unlocked)\b/.test(String(msg)) && invSafe(() => InvModel.enabled() && Date.now() - InvModel.latest() < 3000)) msg += ' \u00b7 waiting for Bungie to show it';
  let t = document.querySelector('.toast');
  if (!t){ t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2500);
}
async function copyText(text, msg){ try { await navigator.clipboard.writeText(text); toast(msg || 'Copied'); } catch { prompt('Copy this:', text); } }
let idbConn = null;
/* 05L: every wait that ends a page's loading is bounded. timeoutMs scales a limit down on localhost only (tests set
   window.D2RC_TIMEOUT_SCALE); withTimeout rejects with a plain sentence and e.timeout = true, the work itself keeps going
   and its late answer is dropped by the caller. Some mobile browsers leave a storage open or a request pending for good. */
function timeoutMs(ms){ const sc = typeof window !== 'undefined' ? window.D2RC_TIMEOUT_SCALE : 0; return typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && sc > 0 && sc <= 1 ? Math.max(40, Math.round(ms * sc)) : ms; }
function withTimeout(p, ms, msg){ let t; return Promise.race([Promise.resolve(p), new Promise((_, rej) => { t = setTimeout(() => { const e = new Error(msg || 'It took too long. Check your connection, then try again.'); e.timeout = true; rej(e); }, timeoutMs(ms)); })]).finally(() => clearTimeout(t)); }
function idb(){
  if (idbConn) return idbConn;
  idbConn = new Promise((res, rej) => {
    let over = false; const r = indexedDB.open('d2rollcheck', 1);
    // a browser that never answers the open (or is blocked by another tab) must not hold every cache and store call forever
    const tm = setTimeout(() => { over = true; idbConn = null; const e = new Error('The browser storage did not open in time.'); e.timeout = true; rej(e); }, timeoutMs(10000));
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { const db = r.result; if (over){ try { db.close(); } catch {} return; } clearTimeout(tm); db.onversionchange = () => { db.close(); idbConn = null; }; db.onclose = () => { idbConn = null; }; res(db); };
    r.onerror = () => { clearTimeout(tm); if (!over){ idbConn = null; rej(r.error); } };
  });
  return idbConn;
}
/* A storage call that must have an end. Some mobile browsers never answer one. A call that stays silent ends with an error
   (e.storage), never with an empty answer, and the connection that went silent is let go, so the next try opens a new one.
   The limit leaves room for the open's own limit (idb) and for a large record on a slow phone; the short turn after it is for
   an answer that is already waiting behind the timer. An open that ran out of time is still "no storage" to cacheGet and
   cacheSet, as before; storageReady() is what tells the two apart. */
function storageSilent(){ idbConn = null; const e = new Error('This browser\'s storage did not answer. Nothing saved was changed.'); e.timeout = true; e.storage = true; return e; }
function answered(work, ms){
  let tm; const late = new Promise((_, rej) => { tm = setTimeout(() => { tm = setTimeout(() => rej(storageSilent()), 100); }, timeoutMs(ms || 20000)); });
  return Promise.race([work, late]).finally(() => clearTimeout(tm));
}
/* Is this browser's storage answering? Asked before a load that waits on it, with one small read. Rejects only when it stays
   silent (e.answer: the read, in case it comes after all). A browser with no storage, or one that refuses it, is an answer:
   pages then work without it, as before. */
async function storageReady(){
  let db; try { db = await idb(); } catch (e){ if (e && e.timeout) throw storageSilent(); return; }
  const answer = new Promise(res => { try { const q = db.transaction('kv').objectStore('kv').get('storageReady'); q.onsuccess = q.onerror = () => res(); } catch { res(); } });
  try { await answered(answer, 10000); } catch (e){ e.answer = answer; throw e; }
}
async function cacheGet(k){ try { const db = await idb(); return await new Promise(res => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); }); } catch { return undefined; } }
async function cacheSet(k, v){ try { const db = await idb(); await new Promise(res => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; t.onabort = res; }); } catch {} }
/* 05J: what the page says about where builds live follows the real mode, never a fixed claim.
   GitHub Pages / local: this browser only. App worker build (D2RC_CLOUD, 05I): synced, saving, offline or error, local only when
   the account opted out, conflicts named. An unsent local edit is never called synced. */
function syncWords(){
  const cfg = window.D2RC_CONFIG || {}, M = window.D2RC_CLOUD;
  if (!cfg.cloud || !M) return { k: 'browser', where: 'in this browser', head: 'private, saved in this browser for this Destiny account only (no cloud sync)', foot: 'this browser only, per Destiny account. Not synchronized anywhere.' };
  const y = M.sync, off = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (!y && M.sessionErr) return { k: 'unavailable', where: 'in this browser (the app server could not be reached, so sync status is unavailable)', head: 'private, saved in this browser; cloud sync status unavailable right now', foot: 'cloud sync status unavailable: the app server did not answer. Saved builds stay in this browser and nothing is lost.' };
  if (!y && M.session && !M.session.signedIn) return { k: 'local', where: 'in this browser only (not signed in)', head: 'private, saved in this browser only: sign in to sync', foot: 'this browser only. Sign in to sync across your devices.' };
  if (y && y.status === 'unavailable') return { k: 'unavailable', where: 'in this browser (sync status could not be read here)', head: 'private, saved in this browser; sync status could not be read in this browser', foot: 'cloud sync status unavailable: this browser did not open its saved data in time. Reload to try again.' };
  if (!y) return { k: 'checking', where: 'in this browser (checking cloud sync)', head: 'private; checking cloud sync status', foot: 'checking sync status' };
  const when = y.lastSync ? ' Last sync ' + new Date(y.lastSync).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '.' : '';
  if (!y.enabled) return { k: 'local', where: 'in this browser only, because cloud sync is off for this account', head: 'private, saved in this browser only: cloud sync is off for this account ', foot: 'this browser only, because cloud sync is off for this account.' };
  // drawn from the numbers, not from the one name of the state: nothing that is missing in the account goes unsaid
  const n = (k, one, many) => k + ' ' + (k === 1 ? one : many), list = y.localOnly || [], doubt = list.filter(x => x.reason === 'unconfirmed_upload').length, pend = y.pending || 0, unread = y.unread || 0, conf = (y.conflicts || []).length;
  const older = list.filter(x => x.older && x.reason !== 'not_chosen' && x.reason !== 'unconfirmed_upload').length, refused = Math.max(0, (y.kept || 0) - doubt), room = y.wait && y.wait.why === 'storage_full';
  const waits = n(pend, 'change waits', 'changes wait'), missing = [refused ? n(refused, 'record could', 'records could') + ' not be synced' : '', doubt ? 'it is not known whether ' + n(doubt, 'record', 'records') + ' arrived' : ''].filter(Boolean).join('; ');
  const rest = [missing && missing + ' (see Settings)', unread ? 'tags and notes sync once this browser has read your gear' : ''].filter(Boolean).join('; '), and = rest ? '; ' + rest : '', cap = s => s ? ' ' + s[0].toUpperCase() + s.slice(1) + '.' : '';
  if (conf) return { k: 'conflict', where: 'in this browser and your account (some records changed on two devices and need a choice)', head: 'private; ' + n(conf, 'record', 'records') + ' changed on two devices; both versions are kept and need a choice' + (pend ? '; ' + waits + ' in this browser' : '') + and, foot: n(conf, 'change needs', 'changes need') + ' your choice: see Settings, Cloud Sync.' + (pend ? ' ' + waits + ' to be sent.' : '') + cap(rest) };
  if (y.status === 'reconnect') return { k: 'reconnect', where: 'in this browser (sign in again to sync)', head: 'private; saved here: sign in again so your changes can sync' + and, foot: 'sign in again to sync. Edits stay in this browser until then.' + cap(rest) + when };
  if (y.status === 'error') return { k: 'error', where: 'in this browser (the last cloud sync failed: see Settings)', head: 'private; the last cloud sync failed, your edits are kept in this browser: see Settings' + and, foot: 'sync problem: edits stay in this browser until it succeeds. Settings has Sync now.' + cap(rest) + when };
  if (off || y.status === 'offline') return { k: 'offline', where: 'in this browser' + (missing ? '; what can be synced goes when you are back online' : ', and they sync when you are back online'), head: 'private; offline: edits are saved here and sync when you are back online' + and, foot: 'offline. Edits sync when the connection returns.' + cap(rest) + when };
  if (y.wait && pend) return { k: 'deferred', where: 'in this browser, and only partly in your account until there is ' + (room ? 'room' : 'more sync time'), head: 'private; ' + waits + ' in this browser for ' + (room ? 'room in the cloud' : 'the sync limit') + '; open the app again later' + and, foot: waits + ' for ' + (room ? 'room in the cloud' : 'the sync limit') + ' and ' + (pend === 1 ? 'stays' : 'stay') + ' in this browser until then.' + cap(rest) + when };
  if (['pending', 'syncing', 'busy', 'deferred'].includes(y.status) || pend) return { k: 'pending', where: 'in this browser, saving to your account', head: 'private; saving to your account' + (pend ? ': ' + waits + ' to be sent' : '...') + and, foot: (pend ? waits + ' to be sent.' : 'sync in progress.') + cap(rest) + when };
  if (refused) return { k: 'partial', where: 'in this browser, and in your account except for ' + (older === refused ? 'the latest version of ' : '') + n(refused, 'record', 'records') + (doubt ? '; ' + n(doubt, 'record', 'records') + ' may not have arrived' : ''), head: 'private; ' + rest, foot: rest + '.' + when };
  if (doubt) return { k: 'unconfirmed', where: 'in this browser, and in your account except that ' + n(doubt, 'record', 'records') + ' may not have arrived', head: 'private; ' + rest, foot: rest + '.' + when };
  if (y.status === 'unread' || unread) return { k: 'unread', where: 'in this browser; tags and notes sync once this browser has read your gear', head: 'private; tags and notes sync once this browser has read your gear', foot: 'tags and notes sync once this browser has read your gear.' + when };
  if (y.status !== 'synced' && y.status !== 'ok') return { k: 'unknown', where: 'in this browser (whether everything is in your account is not confirmed)', head: 'private, saved in this browser; whether everything is synced is not confirmed', foot: 'saved in this browser. Whether everything is synced is not confirmed.' + when };
  return { k: 'synced', where: 'in this browser and your account, synced across your devices' + (y.keptHere ? ', except for ' + n(y.keptHere, 'record', 'records') + ' you keep only here' : ''), head: 'private, synced to your account across your devices' + (y.lastSync ? ' (last sync ' + new Date(y.lastSync).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + ')' : ''), foot: 'synced to your account, per Destiny account.' + when };
}
let lastNet = null;
async function net(url, what, opts){
  try { return await fetch(url, opts); }
  catch (e){
    console.error('Fetch failed for', what, url, e);
    // 05J: the message is a plain sentence with a next step and Details says in plain words what happened. Nothing technical is
    // shown to the player (no URL, endpoint or browser error text): that stays in the browser console above and in the request
    // counts (opsNote), and the owner's technical view is the Command Operations console.
    const err = new Error('Could not download ' + String(what).replace(/\s*\(\/[^)]*\)/, '') + '. Check your connection, then try Refresh again.');
    err.details = 'Your browser could not reach Bungie, so nothing was read and nothing was changed. Your saved data is untouched. Check your internet connection, then use Refresh. If it keeps failing, tell the app owner what you were doing and the time (' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + ').';
    lastNet = { msg: err.message, more: err.details };
    throw err;
  }
}
// opts.timeout (ms): give up waiting after that long ("Bungie request timed out"), so nothing spins forever. A timed out
// write may still land at Bungie: callers re-read the item before deciding anything (applyplan.js does).
/* 05J: Bungie answers ErrorCode 2107 OriginHeaderDoesNotMatchKey ("Origin header does not match the provided API key") when the key a page sends is registered
   for another web address. It is not a connection problem and retrying cannot fix it, so it becomes one plain sentence with a next
   step (the player sees that), while Bungie's own words stay in err.details / err.bungie for Details and the console. Nothing here
   reads, shows or changes a key or the Bungie application. */
const ORIGIN_MISMATCH = /origin header does not match|origin.*does not match.*api key/i;
// Plain words for the refusals of the four Phase 1 item actions (writeAttempts). Reads, perks and loadouts keep
// Bungie's own message: code elsewhere matches on it.
const ITEM_ACTION = /\/Destiny2\/Actions\/Items\/(TransferItem|EquipItem|SetLockState|PullFromPostmaster)\//;
const BUNGIE_WORDS = {
  5: 'Bungie has this service switched off right now, usually for maintenance. Try again later.',
  1642: 'No room: that slot or the vault is full. Free a space, then try again.',
  1660: 'Bungie does not allow apps to move this item. Do it in Destiny 2.',
  1673: 'Bungie does not allow apps to move this item. Do it in Destiny 2.',
  1671: 'Destiny 2 does not allow this where your character is. Go to orbit or a social space, or log out, then try again.',
  99: 'Bungie needs you to sign in again.', 2111: 'Bungie needs you to sign in again.', 2123: 'Bungie needs you to sign in again.', 2124: 'Bungie needs you to sign in again.'
};
function bungieError(j){
  const msg = (j && (j.Message || j.ErrorStatus)) || 'Bungie API error';
  const e = new Error(msg); e.code = j && j.ErrorCode;
  if (e.code === 2107 || ORIGIN_MISMATCH.test(msg)){   // 2108 is AccessNotPermittedByApplicationScope: a different problem, never worded as an origin error
    e.originBlocked = true; e.bungie = msg;
    e.message = 'Bungie did not accept the access key this site uses for ' + (typeof location !== 'undefined' ? location.host : 'this address') + ', so item details could not be loaded. Nothing was changed. Try Refresh once; if it keeps happening, tell the app owner.';
    e.details = 'Bungie answered: "' + msg + '". The key this site uses is registered for a different web address, which only the app owner can change in the Bungie application settings. Your items, tags and notes are untouched.';
    originBlocked = Date.now();
  }
  return e;
}
let originBlocked = 0;
// M21 (and its Phase 4 correction): four separate points in time matter for freshness measurement, and this
// WeakMap is where two of them (the ones only bungie() itself can see) are captured on the local clock:
//   T_start    -- `start` below: Date.now() taken in bungie() right before the request is dispatched (the `t0`
//                 already used a few lines down for opsNote's own latency telemetry; now also kept here).
//   T_received -- `receivedAt` below: Date.now() taken right after that exact HTTP response's body was parsed
//                 (await r.json() resolved). This is the closest point in the whole read path to "the network
//                 round trip + Bungie's own processing actually finished".
// Both are wall-clock (Date.now(), not performance.now()/monotonic), which is fine for a same-clock subtraction
// of two timestamps taken in the same process a few hundred ms apart, but would not be safe across a clock
// adjustment mid-request.
//   response time = T_received - T_start, exposed by responseTimeOf(p) -- the genuine, skew-free request/response
//     latency the spec asks for (API response time): both ends are this browser's own clock, so a difference
//     between the local clock and Bungie's server clock can never leak into it. It is still bounded by what
//     net() actually does: net() is a thin fetch() wrapper with no internal queuing, concurrency limiting or
//     retry of its own (core.js net()/bungie()), so T_start->T_received is genuine network + Bungie server time,
//     not local queueing -- bungieAction()'s OWN retry loop calls bungie() again from scratch on a throttle
//     refusal, which is a separate attempt with its own T_start, never folded into this figure.
//   T_minted (Bungie's own responseMintedTimestamp, read by stream.js from the parsed JSON, not stored here) is
//     BUNGIE'S SERVER clock, not this browser's. receivedAt - mintedAt (computed in stream.js) is therefore a
//     cross-clock figure: a source-age/skew-sensitive measurement of how old Bungie's own data was when this
//     browser received it, NOT a response-time measurement -- it is only as trustworthy as the two servers'
//     clocks being in sync, which is never guaranteed. See stream.js freshnessState() for where that figure is
//     computed and clearly labeled as such.
// Keyed by the exact Response object bungie() returns (a WeakMap, not account or path), so two profile reads in
// flight at once -- e.g. during an account switch -- never cross-contaminate and nothing here needs clearing on
// reset. Read only through receivedAtOf() / responseTimeOf(); the map itself holds only plain numbers (inside a
// small object per entry), never written to localStorage or IndexedDB, and can't be JSON.stringify'd by anything
// that tried (a WeakMap isn't enumerable). GET reads only (never a write's Response).
const respReceived = new WeakMap();
function receivedAtOf(p){ const e = (p && typeof p === 'object') ? respReceived.get(p) : undefined; return e ? e.receivedAt : null; }
// M21 Phase 4 correction: the genuine local-clock request->response time (T_received - T_start), null when this
// exact Response object was never seen by bungie() (a synthetic/test object, or one from before this change).
function responseTimeOf(p){ const e = (p && typeof p === 'object') ? respReceived.get(p) : undefined; return (e && e.start != null && e.receivedAt != null) ? (e.receivedAt - e.start) : null; }
function noteResponse(res, start, receivedAt){ if (res && typeof res === 'object' && !Array.isArray(res)) respReceived.set(res, { start, receivedAt }); }
async function bungie(path, body, plainBody, opts){
  // the one dispatch point: no live change (any /Destiny2/Actions/ call) leaves the browser while Allow In-Game Changes
  // is off for the signed-in account, whichever page, button, retry or old control asked for it (05H readonly enforcement)
  if (/\/Destiny2\/Actions\//.test(path)) gcAssert();
  const key = ls.get('apiKey');
  if (!key) throw new Error('Bungie access is not set up on this site.');
  const headers = { 'X-API-Key': key };
  if (body && !plainBody) headers['Content-Type'] = 'application/json';
  if (auth.valid()) headers.Authorization = 'Bearer ' + auth.get().token;
  // every game write is bounded too (30 s when the caller gives none): a hung request must end in a message
  const write = /\/Destiny2\/Actions\//.test(path), since = Date.now();
  const ms = opts && opts.timeout != null ? opts.timeout : write ? timeoutMs(30000) : !body ? timeoutMs(45000) : 0, ctl = ms && typeof AbortController === 'function' ? new AbortController() : null;
  const tm = ctl ? setTimeout(() => ctl.abort(), ms) : 0;
  let r; const t0 = Date.now(), cls = opsClass(path);
  try { r = await net('https://www.bungie.net/Platform' + path, 'Bungie API (' + path.split('/').slice(0, 3).join('/') + ')', { method: body ? 'POST' : 'GET', headers, cache: 'no-store', body: body ? JSON.stringify(body) : undefined, signal: ctl ? ctl.signal : undefined }); }
  catch (e){ const to = !!(ctl && ctl.signal.aborted); latSafe(() => opsNote(cls, Date.now() - t0, to ? 'timeout' : 'network')); const err = to ? new Error('Bungie request timed out after ' + Math.round(ms / 1000) + ' s') : e; err.lost = to ? 'timeout' : 'network'; throw err; }
  finally { clearTimeout(tm); }
  // no readable answer (a gateway error page, a cut connection): for a write the outcome is unknown (e.ambiguous)
  let j; try { j = await r.json(); } catch { j = null; }
  const receivedAt = Date.now();   // M21: closest point in the whole read path to the actual network+parse completing
  if (!j || typeof j.ErrorCode !== 'number'){ latSafe(() => opsNote(cls, Date.now() - t0, 'http')); const e = new Error('Bungie API returned HTTP ' + r.status + '. Check that your API key Origin Header matches ' + location.origin); e.ambiguous = true; e.http = r.status; throw e; }
  // how long Bungie asked us to wait: ThrottleSeconds in the answer, or a Retry-After header (seconds) when sent
  const ra = +((r.headers && r.headers.get && r.headers.get('Retry-After')) || 0), wait = Math.max(+j.ThrottleSeconds || 0, ra > 0 && ra < 3600 ? ra : 0);
  const unk = UNKNOWN_OUTCOME.has(j.ErrorCode);   // not a throttle, whatever its text or ThrottleSeconds say
  latSafe(() => opsNote(cls, Date.now() - t0, j.ErrorCode === 1 ? '' : !unk && (OPS_THROTTLE.has(j.ErrorCode) || /thrott|too many|too quickly/i.test(j.Message || '')) ? 'throttled' : 'error', unk ? 0 : wait));
  if (j.ErrorCode !== 1){ const e = bungieError(j); e.wait = wait; throw e; }
  if (gameData && path === '/Destiny2/Manifest/') gameData.noteManifest(j.Response);   // the content file paths, for gamedata.js
  if (!body && writeHold.size) unlockReview(path, since, j.Response);
  if (!body) reconcileTxns(path, since, j.Response);
  // M21: GET reads only, a real object only -- never attached to a write's answer or a primitive/array Response.
  // `start` is the same t0 already computed above for opsNote's latency telemetry, kept here too so
  // responseTimeOf(p) can report the genuine local-clock request->response time (T_received - T_start).
  if (!body) latSafe(() => noteResponse(j.Response, t0, receivedAt));
  return j.Response;
}
/* ---- operations telemetry (PR 4, docs/operations.md): what Bungie answered in this browser, aggregated ----
   localStorage opsTelemetry = { v: 1, days: { 'YYYY-MM-DD': { <class>: { n, err, thr, to, rt, ts, ms: [last 40] } } },
   perks: { runs, applied, failed, partial, unverified, mismatch, throttled, confirmed, differs, recent: [...] } }.
   Endpoint classes only (read:profile, action:InsertSocketPlugFree...): never a path, an id, a token or a payload.
   Kept 7 days, written at most every 2 s, merged across tabs. Shown in the owner console, Browser Diagnostics.
   data: { builds, tables, chunks, failures, buildMs, plugs, builtAt, lastFailure, failedAt } for the shared game data (05K). */
const OPS_KEY = 'opsTelemetry', OPS_DAYS = 7;
// Bungie throttle error codes: ThrottleLimitExceeded*, PerEndpointRequestThrottleExceeded, DestinyThrottledByGameServer
const OPS_THROTTLE = new Set([36, 37, 51, 1672]);
// Answers that do not say whether a write ran (names in Bungie's published PlatformErrorCodes): 3 UnhandledException,
// 20 UnhandledHttpException, 27 ExternalServiceTimeout, 38 ExternalServiceUnknown, 1618 DestinyUnexpectedError, 1651 and
// 1652 DestinyShardRelay timeouts, 1688 DestinyDirectBabelClientTimeout. Not throttle refusals: never resent.
const UNKNOWN_OUTCOME = new Set([3, 20, 27, 38, 1618, 1651, 1652, 1688]);
function opsClass(path){
  const p = String(path || '');
  let m = p.match(/\/Actions\/Items\/([A-Za-z]+)\//); if (m) return 'action:' + m[1];
  if ((m = p.match(/\/Actions\/Loadouts\/([A-Za-z]+)\//))) return 'action:' + m[1];   // EquipLoadout, SnapshotLoadout... (05G)
  if ((m = p.match(/\/Actions\/([A-Za-z]+)\//))) return 'action:' + m[1];
  if (/\/Item\/\d+/.test(p)) return 'read:item';
  if (/\/Vendors\/\d+/.test(p)) return 'read:vendor';
  if (/\/Vendors\//.test(p)) return 'read:vendors';
  if (/\/Profile\/\d+/.test(p)) return 'read:profile';
  if (/\/Manifest\//.test(p)) return 'read:manifest';
  if (/^\/User\//.test(p)) return 'read:user';
  if (/Milestones/.test(p)) return 'read:milestones';
  return 'read:other';
}
let opsPend = null, opsTm = 0, opsThr = 0, opsWait = { at: 0, s: 0 };
// unk (app server builds): a change with no answer from Bungie that says what happened. net: no readable answer from the app server.
const opsBucket = () => ({ n: 0, err: 0, thr: 0, to: 0, rt: 0, ts: 0, unk: 0, net: 0, ms: [] });
function opsRead(){ try { const v = JSON.parse(localStorage.getItem(OPS_KEY) || 'null'); if (v && v.v === 1) return v; } catch {} return { v: 1, days: {}, perks: {} }; }
function opsFlush(){
  if (opsTm){ clearTimeout(opsTm); opsTm = 0; }
  const d = opsPend; opsPend = null; if (!d) return;
  try {
    const t = opsRead(), day = new Date().toISOString().slice(0, 10);
    t.days = t.days || {};
    const b = t.days[day] = t.days[day] || {};
    for (const [k, x] of Object.entries(d.api)){
      const y = b[k] = b[k] || opsBucket();
      for (const f of ['n', 'err', 'thr', 'to', 'rt', 'ts', 'unk', 'net']) y[f] = (y[f] || 0) + (x[f] || 0);   // a saved bucket may predate a field
      y.ms = [...(y.ms || []), ...x.ms].slice(-40);
    }
    const P = t.perks = t.perks || {};
    for (const [k, v] of Object.entries(d.perks)) if (k !== 'recent') P[k] = (P[k] || 0) + v;
    if (d.perks.recent) P.recent = [...d.perks.recent, ...(P.recent || [])].slice(0, 20);
    latSafe(() => {
      if (!d.lat || d.lat.since !== latSince()) return;   // recorded before the last clear or account change
      const L = t.lat = t.lat || {}, today = L[day] = L[day] || { s: {}, c: {} };
      for (const [k, v] of Object.entries(d.lat.s || {})) today.s[k] = [...(today.s[k] || []), ...v].slice(-LAT_KEEP);
      for (const [k, v] of Object.entries(d.lat.c || {})) today.c[k] = (today.c[k] || 0) + v;
    });
    const D = t.data = t.data || {};
    for (const [k, v] of Object.entries(d.data || {})) D[k] = ['builds', 'tables', 'chunks', 'failures'].includes(k) ? (D[k] || 0) + v : v;
    const keep = new Set([...Array(OPS_DAYS)].map((_, i) => new Date(Date.now() - i * 864e5).toISOString().slice(0, 10)));
    for (const k of Object.keys(t.days)) if (!keep.has(k)) delete t.days[k];
    for (const k of Object.keys(t.lat || {})) if (!keep.has(k)) delete t.lat[k];
    t.at = new Date().toISOString();
    localStorage.setItem(OPS_KEY, JSON.stringify(t));
  } catch { /* telemetry never breaks a page */ }
}
function opsPending(){ if (!opsPend) opsPend = { api: {}, perks: {}, data: {}, lat: { s: {}, c: {} } }; if (!opsTm) opsTm = setTimeout(opsFlush, 2000); return opsPend; }
function opsNote(cls, ms, outcome, throttleSec){
  try {
    const d = opsPending(), x = d.api[cls] = d.api[cls] || opsBucket();
    x.n++; x.ms.push(Math.max(0, Math.round(ms)));
    if (throttleSec > 0 || outcome === 'throttled') opsWait = { at: Date.now(), s: +throttleSec || 0 };
    if (outcome === 'throttled'){ x.thr++; opsThr++; }
    else if (outcome === 'timeout'){ x.to++; x.err++; }
    else if (outcome === 'unknown') x.unk++;
    else if (outcome === 'transport') x.net++;
    else if (outcome) x.err++;
    if (throttleSec > 0){ x.ts += throttleSec; if (outcome !== 'throttled'){ x.thr++; opsThr++; } }
  } catch { /* never breaks a request */ }
}
// one in-game loadout slot change (05G, gameloadouts.js): outcome counts per operation kind, numbers only
function opsGameLo(rep){
  try {
    if (!rep || !rep.calls) return;
    const P = opsPending().perks;
    const k = ({ verified: 'loVerified', failed: 'loFailed', partial: 'loPartial', unconfirmed: 'loUnconfirmed' })[rep.code] || 'loOther';
    P.loRuns = (P.loRuns || 0) + 1; P[k] = (P[k] || 0) + 1;
    opsFlush();
  } catch { /* telemetry only */ }
}
// what the shared game data did in this browser (05K): counts, times and a fixed stage text, never a hash or an address
function opsData(kind, info){
  try {
    const D = opsPending().data, i = info || {}, now = new Date().toISOString();
    if (kind === 'built'){ D.builds = (D.builds || 0) + 1; D.buildMs = Math.round(+i.ms || 0); D.plugs = +i.count || 0; D.builtAt = now; }
    else if (kind === 'table') D.tables = (D.tables || 0) + 1;
    else if (kind === 'chunk') D.chunks = (D.chunks || 0) + 1;
    else if (kind === 'failed'){ D.failures = (D.failures || 0) + 1; D.lastFailure = String(i.stage || '').slice(0, 80); D.failedAt = now; }
  } catch { /* never breaks a read */ }
}
function opsRetry(cls){ try { const d = opsPending(); (d.api[cls] = d.api[cls] || opsBucket()).rt++; } catch {} }
// throttled answers this page has seen so far (perkpanel.js compares the count before and after a perk change)
function opsThrottles(){ return opsThr; }
// seconds Bungie last asked this page to wait, if that was within the last minute (perkpanel.js waits at least that long)
function opsThrottleWait(){ return Date.now() - opsWait.at < 60e3 ? opsWait.s : 0; }
// one perk change run (perkpanel.js): outcome counts and a short history (weapon hash and name are game data, no ids)
function opsPerk(rep, o){
  try {
    o = o || {};
    if (!rep || rep.code === 'busy' || rep.code === 'refused' || rep.code === 'stale') return;
    const P = opsPending().perks, add = (k, n) => { P[k] = (P[k] || 0) + (n == null ? 1 : n); };
    add('runs'); add('applied', (rep.applied || []).length); add('failed', (rep.failed || []).length); add('unverified', (rep.unverified || []).length);
    if (rep.code === 'partial') add('partial');
    if (rep.code === 'mismatch' || o.mismatch) add('mismatch');
    if (o.throttled) add('throttled');
    if (o.confirm === 'same') add('confirmed'); else if (o.confirm === 'differs') add('differs');
    const r = { at: new Date().toISOString(), h: +o.hash || 0, n: String(o.name || '').slice(0, 60), via: String(o.via || '').slice(0, 12), code: String(rep.code || '').slice(0, 20),
      ok: (rep.applied || []).length, bad: (rep.failed || []).length + (rep.unverified || []).length, thr: o.throttled || 0,
      ver: (rep.applied || []).map(s => s.verified || '').join(',').slice(0, 40), confirm: o.confirm || '', watch: o.watch || '',
      // Bungie time vs the app's own processing (applyplan.js rep.t), so slow Bungie and slow app are told apart
      bms: Math.round(((rep.t || {}).bungie) || 0), ams: Math.round(((rep.t || {}).app) || 0) };
    P.recent = [r, ...(P.recent || [])].slice(0, 20);
    opsFlush();
  } catch { /* telemetry only */ }
}
// the browser report an admin sends to #d2-system-health (Settings, Operations): numbers per endpoint class only
function opsReport(){
  opsFlush();
  const t = opsRead(), api = {};
  for (const b of Object.values(t.days || {})) for (const [k, x] of Object.entries(b)){
    const y = api[k] = api[k] || opsBucket();
    for (const f of ['n', 'err', 'thr', 'to', 'rt', 'ts', 'unk', 'net']) y[f] += x[f] || 0;
    y.ms.push(...(x.ms || []));
  }
  const q = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  for (const y of Object.values(api)){ y.p50 = q(y.ms, 0.5); y.p95 = q(y.ms, 0.95); delete y.ms; }
  const P = t.perks || {}, watch = {};
  for (const r of P.recent || []) if (r.watch){
    const w = watch[r.watch] = watch[r.watch] || { id: r.watch, runs: 0, throttled: 0, differs: 0, failed: 0, last: '' };
    w.runs++; if (r.thr) w.throttled++; if (r.confirm === 'differs') w.differs++; if (r.bad) w.failed++; if (r.at > w.last) w.last = r.at;
  }
  const perks = {}; for (const k of ['runs', 'applied', 'failed', 'partial', 'unverified', 'mismatch', 'throttled', 'confirmed', 'differs']) perks[k] = P[k] || 0;
  // in-game loadout slot changes (05G): in the copied report; the operations monitor reads the fixed perk fields and drops this one
  const gamelo = {}; for (const k of ['loRuns', 'loVerified', 'loFailed', 'loPartial', 'loUnconfirmed', 'loOther']) gamelo[k] = P[k] || 0;
  return { v: 1, at: new Date().toISOString(), days: Object.keys(t.days || {}).length, api, perks, gamelo, latency: latSafe(() => latReport(t)) || { samples: {}, counts: {} }, watch: Object.values(watch) };
}
function opsClear(){ opsPend = null; if (opsTm){ clearTimeout(opsTm); opsTm = 0; } try { localStorage.removeItem(OPS_KEY); } catch {} latSafe(() => latRestart()); }

/* ---- 05M Phase 0: how long each step of an inventory operation takes (docs/05m-phase0-instrumentation.md) ----
   Measurement only. Nothing here sends, awaits, retries or changes anything: it listens beside the promise a caller
   already has, and every entry point swallows its own errors. Stored: numbers under fixed names (opsTelemetry `lat`).
   Never an item, account or character id, a name, a path or a payload; ids used to match a write to the operation
   that asked for it stay in memory. */
const LAT_KEEP = 200, LAT_OPS = 100, LAT_CARDS = 200;
const LAT_WRITE = { TransferItem: 'transfer', EquipItem: 'equip', SetLockState: 'lock', PullFromPostmaster: 'pull' };
// a clock that fails gives no number (the sample is dropped), never an error
const latNow = () => { try { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); } catch { return NaN; } };
function latSafe(fn){ try { return fn(); } catch { return undefined; } }
// a moment to measure from: p for durations, w to tell whether it is older than the last fresh start
const latStamp = () => latSafe(() => ({ p: latNow(), w: Date.now() })) || { p: NaN, w: NaN };
// when diagnostics were last cleared or the loaded account changed (a time, not an identifier), shared by all tabs:
// nothing that began before it is recorded
function latSince(){ return latSafe(() => +localStorage.getItem('latSince') || 0) || 0; }
const latOps = new Map();    // item instance id -> the operation under way (memory only, bounded)
const latWrote = new Map();  // item instance id -> when the operation behind its last write began (memory only, bounded)
const latReads = new Map();  // transaction card id -> { w, n }: reads looked at while verifying it (memory only, bounded)
function latRestart(){
  // latOps is left alone on purpose: an operation still running keeps its old start time, which is what marks its
  // later steps as belonging to before; each entry goes when its operation ends
  latSafe(() => latWrote.clear()); latSafe(() => latReads.clear());
  latSafe(() => { if (opsPend) opsPend.lat = { s: {}, c: {} }; });
  latSafe(() => localStorage.setItem('latSince', String(Date.now())));
  latSafe(() => sessionStorage.removeItem('latMint'));
}
const latFresh = began => Number.isFinite(began) && began >= latSince();
function latBuffer(){ const d = opsPending(), since = latSince(); if (d.lat.since !== since) d.lat = { s: {}, c: {}, since }; return d.lat; }
function latAdd(key, v, began){ latSafe(() => { if (!Number.isFinite(v) || v < 0 || v > 31 * 864e5 || !latFresh(began)) return; const l = latBuffer(); (l.s[key] = l.s[key] || []).push(Math.round(v)); }); }
function latCount(key, began){ latSafe(() => { if (!latFresh(began)) return; const l = latBuffer(); l.c[key] = (l.c[key] || 0) + 1; }); }
function latTrack(id, o){ latSafe(() => { latOps.delete(id); latOps.set(id, o); while (latOps.size > LAT_OPS) latOps.delete(latOps.keys().next().value); }); }
function latSeen(card, w){ latSafe(() => { if (!latFresh(w)) return; const r = latReads.get(card) || { w, n: 0 }; latReads.set(card, r); r.n++; while (latReads.size > LAT_CARDS) latReads.delete(latReads.keys().next().value); }); }
const latOp = body => latOps.get(String(body && body.itemId));
function latKind(path){ return LAT_WRITE[String(path).split('/').filter(Boolean).pop()] || ''; }
// the next frame after whatever the caller does with the answer (its redraw); not measured in a hidden tab
function latFrame(key, from, began){
  latSafe(() => {
    if (typeof requestAnimationFrame !== 'function' || (typeof document !== 'undefined' && document.hidden)) return;
    requestAnimationFrame(() => latSafe(() => requestAnimationFrame(() => latSafe(() => latAdd(key, latNow() - from, began)))));
  });
}
// one outcome word for an error, the same reading the transaction cards use
function latOutcome(e){
  if (!e) return 'ok';
  const o = txnOutcome(e);
  return o === 'unknown' ? 'ambiguous' : o === 'failed' ? 'rejected' : o;
}
// the only waiting before a write today: its lock (no queue exists), and the pauses after a throttle refusal
function latWait(name, path, body, ms, asked){
  latSafe(() => { const kind = latKind(path); if (kind) latAdd(name + '.' + kind, ms, (latOp(body) || { w: asked }).w); });
}
// Bungie accepted the write: counted, and its verification timed, only if its operation began in this period
function latAccepted(txnId, op, body){
  latSafe(() => {
    if (!LAT_WRITE[op]) return;
    const id = String(body && body.itemId), w = latWrote.get(id); latWrote.delete(id);
    if (w === undefined || !latFresh(w)) return;
    latCount('accepted.' + LAT_WRITE[op], w);
    latReads.set(txnId, { w, n: 0 }); while (latReads.size > LAT_CARDS) latReads.delete(latReads.keys().next().value);
  });
}
// one write attempt: preparation before the first one, and request to answer for each
function latWatch(path, body, promise){
  latSafe(() => {
    const kind = latKind(path); if (!kind) return;
    const at = latStamp(), o = latOp(body), began = o ? o.w : at.w;
    if (o && !o.sent){ o.sent = true; latAdd('prep.' + o.op, at.p - o.p, o.w); }
    latSafe(() => { const id = String(body && body.itemId); latWrote.delete(id); latWrote.set(id, began); while (latWrote.size > LAT_OPS) latWrote.delete(latWrote.keys().next().value); });
    const done = out => { const p = latNow(); if (o) o.answered = p; latAdd('ack.' + kind + '.' + out, p - at.p, began); latCount('write.' + kind + '.' + out, began); };
    promise.then(() => latSafe(() => done('ok')),
      e => latSafe(() => done((e && (e.ambiguous || e.lost || UNKNOWN_OUTCOME.has(e.code))) ? 'ambiguous' : (e && (e.readonly || e.stale)) ? 'notsent' : 'refused')));
  });
}
// a whole operation, whatever it ends in, refusals before any write included. The caller gets the same promise.
function latWrap(name, fn, legArg){
  return function(){
    const args = arguments;
    if (legArg && args[legArg]) return fn.apply(this, args);   // one leg of a larger move: the move is what is measured
    let o = null, id = '';
    latSafe(() => {
      id = String((args[0] || {}).id || '');
      const at = latStamp();
      o = { op: typeof name === 'function' ? name(args) : name, p: at.p, w: at.w, sent: false, answered: NaN };
      if (id && id !== '0') latTrack(id, o);
    });
    const p = fn.apply(this, args);
    latSafe(() => {
      const end = e => latSafe(() => {
        const out = latOutcome(e);
        latCount('op.' + o.op + '.' + out, o.w); latAdd('total.' + o.op + '.' + out, latNow() - o.p, o.w);
        if (out === 'ok') latFrame('render.' + o.op, o.answered, o.w);
        if (latOps.get(id) === o) latOps.delete(id);
      });
      p.then(() => end(), end);
    });
    return p;   // the caller gets the very same promise
  };
}
// a complete inventory answer holds the vault, every character's inventory and every equipped item
function latComplete(components, res){
  const parts = String(components).split(',');
  return ['102', '201', '205'].every(c => parts.includes(c)) && !!(res.profileInventory && res.profileInventory.data &&
    res.characterInventories && res.characterInventories.data && res.characterEquipment && res.characterEquipment.data);
}
// Bungie's own stamp on a profile answer against the newest one seen before it, complete and partial answers each
// against their own: how often an older or repeated answer arrives, and how old answers are (two clocks: an age)
function latMint(minted, secondary, kind, began, word){
  latSafe(() => {
    if (!latFresh(began)) return;
    const k = 'mint.' + kind;
    if (!minted){ latCount(k + '.missing', began); return; }
    let base = latSafe(() => JSON.parse(sessionStorage.getItem('latMint')));
    if (!base || base.since !== latSince()) base = { since: latSince() };
    const last = base[kind] || 0;
    const order = minted > last ? '.newer' : minted === last ? '.same' : '.older';
    if (last) latCount(k + order, began);
    // the same against Cloudflare's cache word of this answer: does a cached answer arrive older?
    if (word){ if (last) latCount(k + order + '.cache.' + word, began); if (minted <= Date.now()) latAdd('mintage.' + kind + '.cache.' + word, Date.now() - minted, began); }
    if (minted > last){ base[kind] = minted; latSafe(() => sessionStorage.setItem('latMint', JSON.stringify(base))); }
    if (minted > Date.now()) latCount(k + '.ahead', began); else latAdd('mintage.' + kind, Date.now() - minted, began);
    const s = Date.parse(secondary) || 0; if (s) latAdd('mintlag.secondary.' + kind, Math.abs(minted - s), began);
  });
}
// the app server's Server-Timing header (cloud/cloudmode.js): durations, counts and Cloudflare's cache word
function latServer(kind, header, began){
  latSafe(() => {
    for (const part of String(header || '').split(',')){
      const [name, ...rest] = part.trim().split(';'), a = {};
      for (const x of rest){ const [k, v] = x.split('='); a[k] = String(v || '').replace(/"/g, ''); }
      const ms = a.dur === undefined ? NaN : +a.dur;
      if (['worker', 'd1', 'd1sql', 'read', 'write', 'token'].includes(name)){ latAdd('server.' + kind + '.' + name, ms, began); if (a.desc && /^\d{1,3}$/.test(a.desc)) latAdd('server.' + kind + '.' + name + 'n', +a.desc, began); }
      else if (name === 'cache' && /^[A-Z]{2,12}$/.test(a.desc || '')) latCount('cache.' + a.desc, began);
      else if (name === 'cacheage' || name === 'cachemax') latAdd('server.' + kind + '.' + name, ms, began);
    }
  });
}
/* 05M Phase 2A: a change the app refused before anything was sent, counted apart from Bungie's answers, and answers
   that did not say. Keys are built only from these fixed words: never a server's text, an id, a name or a place. */
const REFUSALS = new Set(['item_moved', 'item_not_found', 'item_mismatch', 'not_your_character', 'not_transferrable', 'actions_not_allowed', 'pull_needs_game',
  'signin_required', 'reauth_required', 'account_not_selected', 'account_mismatch', 'csrf', 'cross_site', 'origin_not_allowed', 'wrong_host',
  'writes_disabled', 'changes_off', 'operation_not_enabled', 'preflight_failed', 'refresh_busy', 'rate_limited', 'storage_unavailable', 'signin_unavailable', 'duplicate_operation']);
// why an outcome is open: the server got no clear answer from Bungie, the answer here was unusable, or none came
const UNCLEAR = new Set(['bungie_unclear', 'bad_answer', 'no_answer']);
const ITEM_READS = new Set(['answered', 'not_found', 'throttled', 'auth', 'unavailable', 'other_error']);
const CACHE_WORDS = new Set(['HIT', 'MISS', 'EXPIRED', 'STALE', 'BYPASS', 'REVALIDATED', 'UPDATING', 'DYNAMIC', 'NONE']);
// Cloudflare's cache word, Age and max-age of the last private read, from the app server's Server-Timing header
function latCacheOf(header){
  const out = {};
  for (const part of String(header || '').split(',')){
    const [name, ...rest] = part.trim().split(';'), a = {};
    for (const x of rest){ const [k, v] = x.split('='); a[k] = String(v || '').replace(/"/g, ''); }
    if (name === 'cache' && CACHE_WORDS.has(a.desc)) out.word = a.desc;
    else if ((name === 'cacheage' || name === 'cachemax') && a.dur !== undefined) out[name] = +a.dur;
  }
  return out;
}
function latRefused(code, itemRead, header, began){
  latSafe(() => {
    const key = 'refused.' + (REFUSALS.has(code) ? code : 'unknown');
    latCount(key, began);
    // the page signs out right after this one, which drops whatever is not saved yet
    if (code === 'signin_required' || code === 'reauth_required') opsFlush();
    if (!ITEM_READS.has(itemRead)) return;
    latCount(key + '.read.' + itemRead, began);
    // when the item read could not be read at all, the header may be an earlier read's
    if (code === 'preflight_failed') return;
    const c = latCacheOf(header);
    if (c.word) latCount(key + '.cache.' + c.word, began);
    if (c.cacheage !== undefined) latAdd('refused.cacheage', c.cacheage, began);
    if (c.cachemax !== undefined) latAdd('refused.cachemax', c.cachemax, began);
  });
}
function latUnknown(code, began){ latSafe(() => latCount('unknown.' + (UNCLEAR.has(code) || REFUSALS.has(code) ? code : 'unknown'), began)); }
const latWords = new WeakMap();   // an answer -> the cache word it came with (memory only)
function latRead(answer, header){ latSafe(() => { const w = latCacheOf(header).word; if (w && answer && answer.Response) latWords.set(answer.Response, w); }); }
// p50 and p95 with the sample count; counts of every outcome, failures included
function latReport(t){
  const s = {}, c = {};
  for (const day of Object.values(t.lat || {})){
    for (const [k, v] of Object.entries(day.s || {})) (s[k] = s[k] || []).push(...v);
    for (const [k, v] of Object.entries(day.c || {})) c[k] = (c[k] || 0) + v;
  }
  const samples = {};
  for (const [k, v] of Object.entries(s)){ const a = [...v].sort((x, y) => x - y), q = p => a[Math.min(a.length - 1, Math.floor(p * a.length))]; samples[k] = { n: a.length, p50: q(0.5), p95: q(0.95) }; }
  return { samples, counts: c };
}
// Bungie error codes that are an explicit throttle refusal (the action was not run): ThrottleLimitExceeded and its
// Minutes / Momentarily / Seconds forms, PerEndpoint, PerApplication, PerApplicationAuthenticated, PerUser, ThrottledByGameServer
const ACTION_RETRY = new Set([31, 35, 36, 37, 51, 54, 56, 57, 1672]);
/* ---- game writes: sent once ----
   A write is sent again only when Bungie refuses it with one of the ACTION_RETRY throttle codes. Anything that leaves the
   outcome open (no connection, no readable answer, the time limit, an UNKNOWN_OUTCOME code) is never resent: the error
   carries e.ambiguous and that item is held until a later read has shown it. Message text decides nothing here. */
/* The block on one item: localStorage writeHold:<owner>|i:<itemId>, or writeHold:<owner>|h:<itemHash>:<characterId> for a
   stack. { st: 'pending' | 'unknown', at, op, b (the request's item fields), h (item hash), read }.
   pending = saved before the request leaves, so nothing else can write to that item while it is in flight, in this tab or
   another. unknown = Bungie never said what happened. A record is removed only by a success, a clear refusal, or the
   player in the review dialog. No read ever removes one, whatever it shows (owner decision, Dec 23 2026): the item can be
   in the wanted state for another reason, and an answer can be old. It is kept across reloads, tabs, sign out and account switches. */
const HOLD = 'writeHold:';
const sending = new Set();
const writeHold = {
  keys(){ const out = []; for (let i = 0; i < localStorage.length; i++){ const k = localStorage.key(i); if (k && k.startsWith(HOLD)) out.push(k.slice(HOLD.length)); } return out; },
  get size(){ return this.keys().length; },
  get(k){
    const v = localStorage.getItem(HOLD + k); if (v == null) return null;
    try { const r = JSON.parse(v); if (r && r.b) return r; } catch {}
    return { st: 'unknown', at: 0, op: '', b: {} };   // unreadable: still a block
  },
  set(k, r){ localStorage.setItem(HOLD + k, JSON.stringify(r)); },
  delete(k, id){ localStorage.removeItem(HOLD + k); drawHolds(); return markDrop(k, id); },
  clear(){ this.keys().forEach(k => localStorage.removeItem(HOLD + k)); drawHolds(); return markDrop(); }
};
/* The same mark once more in IndexedDB ('writeMark:<owner>|...'), taken under the item's Web Lock right before a change is sent.
   What one tab writes to localStorage reaches another tab late: on a busy machine WebKit handed the lock over first, and a
   change with an unknown outcome was sent a second time (Dec 28 2026). Database transactions of all tabs run one
   after the other, so whoever takes the mark second sees the first. No mark, nothing is sent. It goes only where the
   localStorage record goes: after Bungie's clear answer, or by Review. */
const MARK = 'writeMark:';
// one transaction on the marks. A connection the browser has dropped (seen on phones) is opened again, once.
async function markTx(mode, fn){
  let db = await idb(), t;
  try { t = db.transaction('kv', mode); } catch { idbConn = null; db = await idb(); t = db.transaction('kv', mode); }
  return new Promise((res, rej) => { const out = {}; fn(t.objectStore('kv'), out); t.oncomplete = () => res(out.v || null); t.onerror = t.onabort = () => rej(t.error || new Error('storage')); });
}
const markGet = k => answered(markTx('readonly', (o, out) => { const q = o.get(MARK + k); q.onsuccess = () => { out.v = q.result; }; }));
/* The evidence list for Verified (inventory.js), once more in IndexedDB ('evChg:<owner>'), for the same reason as the mark:
   one transaction after the other, in all tabs. judge gets the stored record and answers with the one to keep. */
// names one change in the mark and in the list, apart from every other tab's
function changeId(){ return Date.now().toString(36) + '-' + Array.from(crypto.getRandomValues(new Uint32Array(2)), n => n.toString(36)).join(''); }
const EVID = 'evChg:';
function evStep(o, owner, judge){ const q = o.get(EVID + owner); q.onsuccess = () => { const next = judge(q.result || null); if (next) o.put(next, EVID + owner); }; }
function evTake(owner, judge){ return answered(markTx('readwrite', o => evStep(o, owner, judge))); }
// entries proven or refused. A failure leaves them, which only means fewer Verified.
function evForget(owner, ids, mint){   // mint: the answer that proved them, kept with the record
  const gone = new Set(ids);
  return markTx('readwrite', o => evStep(o, owner, r => {
    if (!r || !Array.isArray(r.list)) return null;
    if (mint > (r.mint || 0)){ r.mint = mint; r.at = Date.now(); }
    r.list = r.list.filter(c => !gone.has(c.u || c.n)); return r;
  })).catch(() => {});
}
// sign out, another account: no item ids are left behind
function evWipe(){ return markTx('readwrite', o => { o.delete(IDBKeyRange.bound(EVID, EVID + '\uffff')); }).catch(() => {}); }
// null: taken. An object: the change that has it already. Rejects when the database cannot say. judge: see evStep, run in
// the same transaction, only for the change that takes the mark.
async function markTake(k, rec, judge){
  let over = false, put = false;
  const work = markTx('readwrite', (o, out) => { const q = o.get(MARK + k); q.onsuccess = () => { out.v = q.result; if (!out.v && !over){ o.put(rec, MARK + k); put = true; if (judge) evStep(o, k.split('|')[0], r => over ? null : judge(r)); } }; });
  work.then(() => { if (over && put) markDrop(k, rec.id); }, () => {});   // it came after all, too late: nothing was sent for it
  try { return await answered(work); } catch (e){ over = true; throw e; }
}
// One mark, only while it is still the one of this change (id), or all of them (tests). A mark that cannot be removed blocks
// the item until Review, never the other way round.
async function markDrop(k, id){
  try {
    await answered(markTx('readwrite', o => {
      if (k === undefined){ o.delete(IDBKeyRange.bound(MARK, MARK + '\uffff')); return; }
      const q = o.get(MARK + k); q.onsuccess = () => { if (q.result && (id === undefined || q.result.id === id)) o.delete(MARK + k); };
    }));
  } catch { /* it stays: safe */ }
}
function holdKey(owner, b){
  if (!b) return '';
  if (b.itemId != null && String(b.itemId) !== '0') return owner + '|i:' + b.itemId;
  return b.itemReferenceHash != null ? owner + '|h:' + b.itemReferenceHash + ':' + b.characterId : '';
}
function holdRecord(path, body){
  const b = {}; ['itemId', 'characterId', 'itemReferenceHash', 'stackSize', 'transferToVault', 'state', 'plug'].forEach(k => { if (body[k] !== undefined) b[k] = body[k]; });
  let h = body.itemReferenceHash;
  if (h == null) try { const id = String(body.itemId), x = (state.gear && state.gear.get(id)) || (typeof byId === 'function' ? byId(id) : null); h = x && x.hash; } catch {}
  const mint = mintSeen[String((typeof acctOwnerNow === 'function' && acctOwnerNow()) || '').split(':')[1]] || 0;
  return { st: 'pending', at: Date.now(), op: path.split('/').filter(Boolean).pop(), b, h, mint };
}
// A full read of this account started after the outcome became unknown lets the player review the item, whatever it shows
// and also with no earlier answer to compare with. It never lifts the block: only reviewHold() does.
const readHere = new Map(), keptAt = new Map();   // hold -> its time, when this page saw it unlocked; hold -> when the player last kept it blocked
function unlockReview(path, since, res){
  const m = path.match(/\/Profile\/(\d+)\/\?components=([\d,]+)/); if (!m || !res) return;
  const parts = m[2].split(',');
  if (!['102', '201', '205'].every(c => parts.includes(c)) || !['profileInventory', 'characterInventories', 'characterEquipment'].every(c => res[c] && res[c].data)) return;
  const minted = Date.parse(res.responseMintedTimestamp) || 0;
  for (const k of writeHold.keys()){
    if (!k.split('|')[0].endsWith(':' + m[1])) continue;
    const r = writeHold.get(k); if (!r || r.st !== 'unknown' || r.read || since < r.at) continue;
    if (minted && r.mint && minted <= r.mint) continue;   // no newer than what was already seen before the write
    r.read = 1; readHere.set(k, r.at); try { writeHold.set(k, r); } catch { /* storage is full: this page still knows */ }
  }
  drawHolds();
}
// a pending record whose page is gone (closed or reloaded mid request) is an unknown outcome
function orphaned(k, r){ r.st = 'unknown'; r.at = Date.now(); try { writeHold.set(k, r); } catch {} }
async function sweepHolds(){
  if (!writeHold.size) return drawHolds();
  let live = null;
  try { if (navigator.locks && navigator.locks.query) live = new Set(((await navigator.locks.query()).held || []).map(l => l.name)); } catch {}
  for (const k of writeHold.keys()){
    const r = writeHold.get(k); if (!r || r.st !== 'pending' || sending.has(k)) continue;
    if (live ? !live.has('d2rc-write:' + k) : Date.now() - r.at > 200000) orphaned(k, r);   // 200 s: longer than any retried write
  }
  drawHolds();
}
function holdList(){
  const o = typeof auth === 'object' && auth.valid() ? acctOwnerNow() : ''; if (!o) return [];
  return writeHold.keys().filter(k => k.startsWith(o + '|')).map(k => [k, writeHold.get(k)]).filter(x => x[1] && x[1].st === 'unknown').sort((a, b) => a[1].at - b[1].at);
}
// The copy a hold is about, only from what this page knows. i: its record here (null: not shown), place: where the last read
// showed it ('' when not known), tier: its gear tier, gone: this page has read the inventory and the copy is not in it.
function holdItem(k, r){
  const id = (k.split('|i:')[1]) || '', S = typeof state === 'object' && state ? state : {}, out = { id, i: null, name: '', place: '', tier: 0, gone: false };
  try {
    const g = S.gear && S.gear.get ? S.gear.get(id) : null, d = (S.defs && S.defs[r.h]) || null;
    if (id) out.i = (typeof byId === 'function' ? byId(id) : null) || g || null;
    out.name = (out.i && out.i.name) || (d && d.n) || ''; out.tier = (g && g.gearTier) || (out.i && out.i.gearTier) || 0;
    if (out.i) out.place = String(out.i.loc || '').replace(' (equipped)', '');
    else if (!id) out.place = ((S.chars || []).find(c => c.id === r.b.characterId) || {}).name || '';   // a stack is held on one character
    else out.gone = !!(S.lastScan && S.gear && d && (d.it === 2 || d.it === 3));   // every page's list of owned copies has weapons and armor only
  } catch { /* what is known so far */ }
  return out;
}
function holdWhat(r, name){
  const b = r.b, x = (String(b.itemId) === '0' && b.stackSize ? b.stackSize + ' × ' : '') + (name || 'an item');
  let to = ''; try { to = ((state.chars || []).find(c => c.id === b.characterId) || {}).name || ''; } catch {}
  return r.op === 'SetLockState' ? (b.state ? 'Lock ' : 'Unlock ') + x : r.op === 'EquipItem' ? 'Equip ' + x + (to ? ' on your ' + to : '')
    : r.op === 'TransferItem' ? 'Move ' + x + (b.transferToVault ? (to ? ' from your ' + to : '') + ' to the vault' : ' to ' + (to ? 'your ' + to : 'a character'))
    : r.op === 'PullFromPostmaster' ? 'Pull ' + x + ' from the Postmaster' + (to ? ' to your ' + to : '') : r.op === 'InsertSocketPlugFree' ? 'Change a perk or mod on ' + x : 'A change to ' + x;
}
// what tells this copy from an identical one, for the review dialog
function holdFacts(h){
  const i = h.i; if (!i) return h.gone ? 'Your last read does not show this copy any more, so this page cannot say where it is.' : h.id ? 'This page does not show where this copy is now.' : '';
  const perks = Array.isArray(i.active) ? i.active.join(', ') : '', note = window.noteForShared ? noteForShared(i.id) : '';
  let n = 0; try { for (const g of state.gear.values()) if (g.hash === i.hash) n++; } catch {}
  // the page draws accepted changes before Bungie shows them (inventory.js): then this is not what was last read
  return (invWait(h.id) ? 'This copy, as this page shows it, with an earlier change Bungie accepted and does not show yet: ' : 'This copy, as last read: ') + [h.place, i.equipped ? 'equipped' : '', i.power ? 'Power ' + i.power : '', h.tier ? 'Tier ' + h.tier : '', i.arch || '', i.total ? 'total ' + i.total : '', i.locked === undefined ? '' : i.locked ? 'locked' : 'not locked'].filter(Boolean).join(' · ') + '.' +
    (perks ? '\nPerks: ' + perks + '.' : '') + (note ? '\nYour note: ' + (note.length > 120 ? note.slice(0, 120) + '…' : note) : '') +
    (n > 1 ? '\nYou have ' + n + ' of these. Only this one is blocked: it carries the red Blocked mark in your lists.' : '');
}
// Items that can be reviewed come first, and one the player just kept blocked goes last, so none can keep another out of reach
const canReview = (k, r) => !!r.read || readHere.get(k) === r.at;
const holdOrder = () => holdList().sort((a, b) => canReview(...b) - canReview(...a) || (keptAt.get(a[0]) || 0) - (keptAt.get(b[0]) || 0));
/* The mark on a held copy, the same on Vault, My Weapons, Characters and Armor Triage: a red no entry sign and the word
   Blocked (small tiles show the sign, the word is in their tooltip). It goes on and comes off in place, by exact copy, so no
   list is drawn again for it. Pages call drawHolds() after they draw; without a hold nothing is looked for or added.
   A stack has no id of its own: its tile names item and character (holdHook). */
const HELD_TIP = 'Blocked: Bungie never confirmed a change to this copy';
const HELD_MARK = '<span class="heldmark" role="img" aria-label="' + HELD_TIP + '" title="' + HELD_TIP + '"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="7.5" fill="rgba(0,0,0,.8)"/><circle cx="8" cy="8" r="6.3" fill="currentColor"/><path d="M4.2 6.8h7.6v2.4H4.2z" fill="#fff"/></svg><b aria-hidden="true">Blocked</b></span>';
const holdHook = i => ' data-hold="' + (i.id ? 'i:' + esc(i.id) : 'h:' + esc(i.hash) + ':' + esc(i.charId || '')) + '"';
const heldOn = new Map();   // element -> its mark
function markHolds(list){
  if (!list.length && !heldOn.size) return;
  const want = new Set();
  for (const [k] of list){
    const key = k.slice(k.indexOf('|') + 1), id = key.startsWith('i:') ? CSS.escape(key.slice(2)) : '';
    document.querySelectorAll('[data-hold="' + CSS.escape(key) + '"]' + (id ? ['.ctile[data-item="', '.ctile[data-pm="', '.vit[data-roll="', '.wcard[data-open="', '.cpick [data-pick="'].map(q => ', ' + q + id + '"]').join('') : '')).forEach(el => want.add(el));
  }
  for (const [el, m] of heldOn) if (!want.has(el) || !m.isConnected){ m.remove(); heldOn.delete(el); el.classList.remove('held'); if (el.title.endsWith('\n' + HELD_TIP)) el.title = el.title.slice(0, -HELD_TIP.length - 1); }
  for (const el of want) if (!heldOn.has(el)){
    const t = document.createElement('template'); t.innerHTML = HELD_MARK; const m = t.content.firstChild;
    const row = el.querySelector('.vtop, .ctitle .top'), small = el.matches('[data-pick]') && el.querySelector('small');
    if (row) row.after(m); else if (small) small.before(m); else el.append(m);
    if (el.matches('.ctile')) el.title += '\n' + HELD_TIP;   // its mark is too small to point at
    if (el.matches('.cheld')){ const s = HELD_TIP + '. Use Review in the notice.'; m.lastChild.textContent = s; m.setAttribute('aria-label', s); m.removeAttribute('title'); }   // the item card has room for the sentence
    el.classList.add('held'); heldOn.set(el, m);
  }
}
// the one notice for blocked items, and the one way the player lifts a block
function drawHolds(){
  if (typeof document === 'undefined' || !document.body) return;
  const list = holdOrder(), n = list.length; let el = document.getElementById('holdNotice');
  markHolds(list);
  if (!n){ if (el) el.hidden = true; return; }
  if (!el){
    el = document.createElement('div'); el.id = 'holdNotice'; el.setAttribute('role', 'status');
    el.innerHTML = '<span></span><button type="button" class="ghost" data-holdreview>Review</button>';
    el.onclick = e => { if (e.target.closest('[data-holdreview]')) reviewHold(); };
  }
  const box = document.getElementById('noticeStack') || document.body; if (el.parentNode !== box) box.appendChild(el);
  const h = holdItem(...list[0]);   // the one Review opens next
  const text = 'Bungie never confirmed a change to ' + (h.name || 'an item') + (h.place ? ' (' + h.place + ')' : '') + (n > 1 ? ' and ' + (n - 1) + ' more. Those items are blocked.' : '. ' + (h.id ? 'That copy is blocked.' : 'That item is blocked.')) +
    (h.gone ? (n > 1 ? ' The first one is not in your last read.' : ' It is not in your last read.') : '');
  if (el.firstChild.textContent !== text) el.firstChild.textContent = text;   // read out again only when it says something new
  el.hidden = false;
}
async function reviewHold(){
  const x = holdOrder()[0]; if (!x) return drawHolds();
  const [k, r] = x, h = holdItem(k, r), facts = holdFacts(h);
  if (!canReview(k, r)){ setStatus('Refresh first, then review: your inventory has not been read since that change.', true); return; }
  const day = r.at && new Date(r.at).toDateString() !== new Date().toDateString() ? { month: 'short', day: 'numeric' } : {};
  const when = r.at ? ', sent ' + new Date(r.at).toLocaleString([], Object.assign(day, { hour: 'numeric', minute: '2-digit' })) : '';
  const ok = await uiConfirm({ title: 'Allow another change?', ok: 'I checked, allow it', cancel: 'Keep it blocked', danger: true,
    body: holdWhat(r, h.name) + when + '.\n' + (facts ? facts + '\n' : '') + '\nBungie never said whether it happened, and what the app reads can be behind. Check it in game first. If it did happen and you send it again, a stacked item can move twice. Allowing sends nothing by itself.' });
  if (!ok) keptAt.set(k, Math.max(Date.now(), ...keptAt.values()) + 1);
  // Under the item's lock, and only the change this dialog was about: another tab can have allowed it and sent the next one
  const lift = async () => {
    const now = writeHold.get(k), mark = await markGet(k);
    if (mark && mark.id !== r.id){ if (!now || now.id !== mark.id) orphaned(k, Object.assign({}, mark)); return false; }
    if (!now || now.at !== r.at) return false;
    await writeHold.delete(k, r.id); return true;
  };
  let lifted = false;
  if (ok) try { lifted = await (writeLocks() ? writeLocks().request('d2rc-write:' + k, { ifAvailable: true }, lock => lock ? lift() : false) : lift()); } catch { lifted = false; }
  if (ok && !lifted) setStatus('Not changed: this browser could not lift the block just now, or another tab has changed this item since. Refresh, then review again.', true);
  if (lifted){
    // a card its closed page left at Sending: nobody will finish it, and nothing is being sent for this item
    const id = String(r.b.itemId || '');
    if (id && id !== '0' && typeof txnPending === 'function' && typeof txnCard === 'function') for (const e of txnPending()) if (e.status === 'pending' && e.itemId === id) txnCard(e.txnId, { status: 'unknown', note: 'It may or may not have happened. It was not sent again.' });
    if (typeof redrawTxns === 'function') redrawTxns();   // its card no longer says held
  }
  drawHolds();
}
if (typeof window === 'object' && window.addEventListener && typeof document === 'object'){
  window.addEventListener('load', () => setTimeout(sweepHolds, 0));
  window.addEventListener('storage', e => { if (e.key && e.key.startsWith(HOLD)){ drawHolds(); if (typeof redrawTxns === 'function') redrawTxns(); } });
  window.addEventListener('d2rc:account', () => drawHolds());
  setInterval(() => { if (writeHold.size) sweepHolds(); }, 20e3);
}
// is the item of this transaction card held? (its text says so, and points to Review)
function txnHeld(e){
  const b = e.body || {}, owner = acctOwnerNow(), id = String(e.itemId || '');
  const r = writeHold.get(holdKey(owner, id && id !== '0' ? { itemId: id } : { itemReferenceHash: e.hash, characterId: b.characterId }));
  return !!r && r.st === 'unknown';
}
function heldError(r){
  const e = new Error(r && r.st === 'waiting' ? 'Not sent: an earlier change to this item is still waiting for Bungie. Cancel it or let it finish.' : r && r.st === 'pending' ? 'Not sent: a change to this item is still being sent. Wait for it to finish.'
    : 'Not sent: Bungie never confirmed an earlier change to this item. Check it, then use Review on the notice to allow it again.');
  e.held = true; return e;
}
// the same test bungieAction makes, for a move that would first move something else aside (Make room)
function assertFree(i, charId){
  const key = holdKey(acctOwnerNow(), { itemId: i.id, itemReferenceHash: i.hash, characterId: charId });
  const r = settling.has(key) ? { st: 'waiting' } : sending.has(key) ? { st: 'pending' } : writeHold.get(key);
  if (r) throw heldError(r);
}
// the one wording for an open outcome. Reviewed (once) runs keep their message: they read back and report.
function unconfirmed(e, once){
  e.ambiguous = true;
  if (UNKNOWN_OUTCOME.has(e.code)){ e.bungie = e.message; e.message = 'Bungie could not say whether this change happened (error ' + e.code + '). It was not sent again. Refresh to see what you have now.'; }
  else if (!once) e.message = 'No clear answer came back from Bungie, so this change may or may not have happened. It was not sent again. Refresh to see what you have now.';
  e.details = 'The request may have reached Bungie. Changes to that item stay blocked until you allow them again with Review.';
  lastNet = { msg: e.message, more: e.details };   // a download's details say nothing was changed: not true of a write
  return e;
}
// milliseconds to wait before sending a throttled write again, or -1 for never. 35 is Bungie's "minutes" throttle.
function throttleWait(e, n){
  if (n >= 3 || !ACTION_RETRY.has(e.code)) return -1;
  const asked = e.wait || (e.code === 35 ? 60 : 0);
  if (asked > 10) return -1;   // the player decides, no long silent wait
  return Math.max(350 * (n + 1), asked * 1000, e.code === 37 ? 1000 : 0);
}
/* Two tabs are kept from sending the same change by a Web Lock (Safari before 15.4 and similar browsers have none; the
   saved mark alone reaches another tab some milliseconds late). Without it nothing is sent. Reading and planning go on. */
const OLD_BROWSER = 'This browser cannot change items safely. Nothing was sent. Update the browser or use another device.';
const writeLocks = () => typeof navigator === 'object' && navigator.locks && typeof navigator.locks.request === 'function' ? navigator.locks : null;
function assertLocks(){ if (!writeLocks()) throw Object.assign(new Error(OLD_BROWSER), { readonly: true }); }
// why this page can send no change now, for a button or a run to say once before it starts; '' when it can
const writeWhy = () => changesUnknown() ? CHANGES_CHECKING : !gameChangesOn() ? changesState() === 'unavailable' ? GC_NONE : GC_OFF : !writeLocks() ? OLD_BROWSER : '';
async function bungieAction(path, body, opts){
  if (!auth.valid()) throw new Error('Sign in with Bungie first (top right).');
  assertLocks();   // before anything is remembered or sent, in-game slot writes included
  const asked = latStamp();
  const bind = (opts && opts.bind) || actBind();   // the initiating account (a caller may pass the one its run started with)
  const key = holdKey(bind.owner, body);
  const op = path.split('/').filter(Boolean).pop();
  if (!key){   // in-game slot writes name no item; they have their own hold
    let t = null, done = false;   // equipping a slot moves items no card names
    const mine = () => invSafe(() => InvModel.env.owner()) === bind.owner;
    const note = shared => { if (done || !mine()) return null; t = invSafe(() => InvModel.starting(op, body, shared, changeId())); return t && t.share; };
    const began = Date.now();
    // the database cannot say: judged from what this tab knows, and nothing is proven for an hour
    if (op === 'EquipLoadout') try { await evTake(bind.owner, note); } catch { if (!t) note(null); if (mine()) invSafe(() => InvModel.blind()); }
    done = true;
    try {
      if (op === 'EquipLoadout'){   // the wait for the database is bounded like the mark's: an old click is not sent
        const took = Date.now() - began; if (took > 45000 || took < -1000) throw Object.assign(new Error(SETTLE_OVER), { readonly: true });
        if (opts && opts.still) opts.still();
      }
      return await writeAttempts(path, body, opts, bind);
    }
    catch (e){ if (!e.ambiguous && !e.code) invSafe(() => InvModel.dropped(t)); throw e; }   // refused by Bungie: part of it may still have happened
  }
  if (sending.has(key)) throw heldError({ st: 'pending' });
  if (settling.has(key)) throw heldError({ st: 'waiting' });
  sending.add(key);
  const began = Date.now(); let itemHash = 0;
  const guarded = async () => {
    const old = writeHold.get(key);
    if (old){ if (old.st === 'pending'){ orphaned(key, old); drawHolds(); } throw heldError(old); }   // we hold the lock, so nobody is sending it
    const rec = holdRecord(path, body); rec.id = changeId();   // whose mark it is
    itemHash = rec.h || 0;
    const NO_RECORD = 'Nothing was sent: this browser could not save the safety record for this change. Free some browser storage and try again.';
    // judged in the same transaction, before it is sent, with what every tab has recorded so far
    let proof = null;
    const judge = shared => { if (invSafe(() => InvModel.env.owner()) !== bind.owner) return null; proof = invSafe(() => InvModel.starting(op, body, shared, rec.id)); return proof && proof.share; };
    let had; try { had = await markTake(key, rec, judge); } catch { invSafe(() => InvModel.dropped(proof)); throw Object.assign(new Error(NO_RECORD), { readonly: true }); }
    // another tab's change that this one has not been told of yet: blocked here too, and offered for Review
    if (had){ if (!writeHold.get(key)) orphaned(key, Object.assign({}, had)); drawHolds(); throw heldError({ st: 'unknown' }); }
    try { writeHold.set(key, rec); }
    catch { await markDrop(key, rec.id); invSafe(() => InvModel.dropped(proof)); throw Object.assign(new Error(NO_RECORD), { readonly: true }); }
    latSafe(() => latWait('queue', path, body, latNow() - asked.p, asked.w));
    // for the order of the cards: when the attempt that counts was sent, and the cards already answered before the first one
    if (proof) invSafe(() => { proof.sent = proof.n; proof.had = new Set((typeof txnPending === 'function' ? txnPending() : []).filter(e => e.status === 'accepted' || e.status === 'verified').map(e => e.txnId)); });
    try {
      // Taking the mark can wait for the database, and a computer can go to sleep right there (its own limit is 20 s): an old
      // click is not sent. opts.still: the check of a change that waited for Bungie (settleItem), made once more.
      const took = Date.now() - began; if (took > 45000 || took < -1000) throw Object.assign(new Error(SETTLE_OVER), { readonly: true });
      if (opts && opts.still) opts.still();
      const res = await writeAttempts(path, body, opts, bind, () => { if (proof) proof.sent = Date.now(); }); await writeHold.delete(key, rec.id);   // before the lock is given back
      if (proof) proofOf.set(op + '|' + body.itemId, proof); else proofOf.delete(op + '|' + body.itemId);
      return res;
    }
    catch (e){
      // what this exact write asked for, kept on the error so its transaction card can be settled by a later read
      if (e.ambiguous){ e.expect = txnExpect(rec.op, rec.b, rec.h, proof); orphaned(key, rec); drawHolds(); }   // if it cannot be saved, the pending record stays and still blocks
      else { await writeHold.delete(key, rec.id); invSafe(() => InvModel.dropped(proof)); }
      throw e;
    }
  };
  let res;
  try {
    let entered = false;
    res = await writeLocks().request('d2rc-write:' + key, { ifAvailable: true }, lock => { entered = true; if (!lock) throw heldError({ st: 'pending' }); return guarded(); })
      .catch(e => { if (entered) throw e; throw Object.assign(new Error(OLD_BROWSER), { readonly: true }); });   // the browser gave no lock at all: nothing was started
  } catch (e){ if (e.ambiguous) invKick(); throw e; }
  finally { sending.delete(key); }
  txnReplaced(op, body, itemHash, proofOf.get(op + '|' + body.itemId));
  invAccepted(path, body, bind, itemHash);   // after the wait above, so the caller's own update runs before any redraw
  return res;
}
async function writeAttempts(path, body, opts, bind, again){
  const began = latSafe(() => latStamp().w);
  for (let n = 0; ; n++){
    try {
      // a page that came back just now does not know the setting yet: wait for it, then look at the clock again
      if (changesUnknown()){ await changesKnown(bind, opts && opts.still); if (opts && opts.still) opts.still(); }
      actLive(bind);   // before every attempt: a retry is never sent for another account (or after a sign out)
      const sent = bungie(path, body, false, opts);
      latSafe(() => latWatch(path, body, sent));
      return await sent;
    }
    catch (e){
      // stopped before this attempt: if an earlier one reached Bungie and was refused, this is not "Not sent"
      if (e.readonly || e.stale){
        if (n){ e.reached = true; e.message = 'Bungie refused it once because there were too many requests, and it was not sent again. ' + unsaid(e.message); }
        throw e;
      }
      if (e.lost || e.ambiguous || UNKNOWN_OUTCOME.has(e.code)) throw unconfirmed(e, !!(opts && opts.once));
      const ms = throttleWait(e, n);
      if (ms < 0){ if (ITEM_ACTION.test(path) && BUNGIE_WORDS[e.code]){ e.bungie = e.message; e.message = BUNGIE_WORDS[e.code]; } throw e; }
      latSafe(() => opsRetry(opsClass(path))); latSafe(() => latWait('throttle', path, body, ms, began));
      const at = Date.now(); await sleep(ms);
      // a computer that went to sleep in this short wait: the old click is not sent again
      const slept = Date.now() - at - ms; if (slept > 30000 || slept < -1000){ e = Object.assign(new Error('Bungie refused it once because there were too many requests, and it was not sent again: too much time has passed. Repeat it if you still want it.'), { readonly: true, reached: true }); throw e; }
      if (again) again();   // Bungie refused the attempt before: this is a new one
    }
  }
}
/* 05J: the one frame for every item panel (#rollPop, #cPop). Idempotent: moves the close control and the title (the Characters card's
   h4 and meta line, or the roll card's own title row) into .ip-top and everything else into .ip-scroll, and keeps doing so when a
   panel is redrawn or a section is added later. Styles: theme.css "item panel frame v2". */
function itemPanelFrame(pop){
  if (!pop) return;
  let top = pop.querySelector(':scope > .ip-top'), scroll = pop.querySelector(':scope > .ip-scroll');
  if (!top){ top = document.createElement('div'); top.className = 'ip-top'; pop.insertBefore(top, pop.firstChild); }
  if (!scroll){ scroll = document.createElement('div'); scroll.className = 'ip-scroll'; pop.appendChild(scroll); }
  for (const k of [...pop.children]){
    if (k === top || k === scroll) continue;
    if (k.matches('.rp-x, h4, .cmeta')) top.appendChild(k); else scroll.appendChild(k);
  }
  if (!pop.classList.contains('cpop')){
    const h = scroll.querySelector('.rp > .rp-head');
    if (h){ top.querySelectorAll('.rp-head').forEach(o => o.remove()); top.appendChild(h); }
  }
}
function watchItemPanel(pop){
  if (!pop || pop._ipw || typeof MutationObserver !== 'function') return;
  pop._ipw = new MutationObserver(() => itemPanelFrame(pop)); pop._ipw.observe(pop, { childList: true, subtree: true });
  itemPanelFrame(pop);
}
// several records read in one transaction, in the order asked; a failed read is a missing record
async function cacheGetMany(keys){ try { const db = await idb(); return await new Promise(res => { const out = new Array(keys.length), t = db.transaction('kv'), o = t.objectStore('kv'); keys.forEach((k, i) => { const q = o.get(k); q.onsuccess = () => { out[i] = q.result; }; }); t.oncomplete = () => res(out); t.onerror = () => res(out); t.onabort = () => res(out); }); } catch { return new Array(keys.length); } }
// several records in one transaction: all saved or none, and done when the promise resolves
async function cacheSetMany(entries){ try { const db = await idb(); await new Promise(res => { const t = db.transaction('kv', 'readwrite'), o = t.objectStore('kv'); for (const [k, v] of entries) o.put(v, k); t.oncomplete = res; t.onerror = res; t.onabort = res; }); } catch {} }
/* 05K: the worker that downloads, parses and searches the large definition files (gamedata.worker.js). Stopped after a
   quiet spell so its tables don't stay in memory. If it can't start (a file: page, a blocked script) this page does the
   small tables itself, as before, and never the item table. It is sent hashes and public paths only. */
const gameWorker = (() => {
  let w = null, dead = false, seq = 0, idle = 0, stats = null;
  const waiting = new Map();
  const stop = () => { clearTimeout(idle); if (w) w.terminate(); w = null; };
  const failAll = err => { for (const p of waiting.values()){ clearTimeout(p.timer); p.rej(err); } waiting.clear(); };
  const rest = () => { if (!waiting.size){ clearTimeout(idle); idle = setTimeout(stop, 15000); } };
  function start(){
    w = new Worker('gamedata.worker.js?v=__BUILD__');
    w.onmessage = ev => {
      const m = ev.data || {};
      if (m.note){ opsData(m.note, m.info); return; }
      const p = waiting.get(m.id);
      if (!p) return;
      const bad = () => { waiting.delete(m.id); clearTimeout(p.timer); p.rej(new Error('The game data worker answered in an unknown shape')); rest(); };
      if (m.part !== undefined){ if (!GameDataLib.readPairs(p.parts, m.part)) bad(); return; }
      // a long build says how far it is: each word restarts the time limit
      if (m.progress !== undefined){ clearTimeout(p.timer); p.timer = p.limit(); if (p.progress) p.progress(+m.progress || 0); return; }
      if (m.ok && (p.op === 'answer' || p.op === 'lean') && !GameDataLib.readPairs(p.parts, m.pairs)){ bad(); return; }
      waiting.delete(m.id); clearTimeout(p.timer);
      if (m.stats) stats = m.stats;
      if (!m.ok) p.rej(new Error(m.error));
      else if (p.op === 'answer') p.res(Object.fromEntries(p.parts));
      else if (p.op === 'lean') p.res(Object.assign(Object.fromEntries(p.parts), m.have ? { __have: true } : {}));
      else if (p.op === 'leanBuild') p.res(m.result && typeof m.result === 'object' ? m.result : {});
      else p.res(m.one && typeof m.one === 'object' && !Array.isArray(m.one) ? m.one : null);
      rest();
    };
    w.onerror = () => { dead = true; stop(); failAll(new Error('The game data worker could not run')); };
  }
  return {
    dead: () => dead || typeof Worker !== 'function', running: () => !!w, stats: () => stats,
    reset(){ stop(); failAll(new Error('Game data was reset')); },
    call(msg, progress){
      return new Promise((res, rej) => {
        try {
          if (!w) start();
          const id = ++seq;
          clearTimeout(idle);
          const limit = () => setTimeout(() => { waiting.delete(id); stop(); failAll(new Error('The game data worker did not answer')); rej(new Error('The game data worker did not answer')); }, 200000);
          waiting.set(id, { res, rej, op: msg.op, parts: new Map(), progress, limit, timer: limit() });
          w.postMessage(Object.assign({ id }, msg));
        } catch (e){ dead = true; stop(); rej(e); }
      });
    }
  };
})();
// building the trimmed plug data costs one download of about 11 MB per game update: not on a connection or device that
// says it is limited, and not when this origin is short of room
async function mayBuildDefs(){
  const c = navigator.connection || {};
  if (c.saveData || c.type === 'cellular' || /(^|-)(2g|3g)$/.test(c.effectiveType || '')) return false;
  // building costs a few hundred MB for a few seconds: only where the browser says it has the memory (unknown = no,
  // which covers Safari and Firefox) and never on a phone
  if (!(navigator.deviceMemory >= 4) || (navigator.userAgentData && navigator.userAgentData.mobile)) return false;
  if (Math.min(screen.width, screen.height) < 600) return false;   // a phone asking for the desktop site
  try { const e = await navigator.storage.estimate(); if (e.quota && e.quota - e.usage < 400 * 1024 * 1024) return false; } catch { return false; }   // room unknown = no
  return true;
}
// Settings, Data & Privacy: '0' turns the local plug copy off in this browser. Unreadable storage counts as off.
function localDefsOff(){ try { return localStorage.getItem('localDefs') === '0'; } catch { return true; } }
// 05K: public definitions shared by every page and tab (gamedata.js). Only public game data goes through it.
const gameData = typeof GameDataLib === 'object' ? GameDataLib.create({
  // public game data only. A silent read ends with an error, so the same download or read can be asked for again; a save is
  // never waited for without end (it may still finish)
  get: k => answered(cacheGet(k)), put: (k, v) => answered(cacheSet(k, v)).catch(() => {}),
  fetch: (url, what, init) => net(url, what, init),
  locks: (typeof navigator === 'object' && navigator.locks) || null,
  digest: async buf => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join(''),
  config: () => localDefsOff() ? Object.assign({}, window.D2RC_CONFIG, { localDefs: false }) : window.D2RC_CONFIG || {},
  saveData: () => !!(navigator.connection && navigator.connection.saveData),
  remote: gameWorker, mayBuild: () => buildOk, note: (k, i) => opsData(k, i),
  status: m => setStatus(m), warn: (m, e) => console.warn(m, (e && e.message) || '')
}) : null;
let buildOk = false;
if (gameData) mayBuildDefs().then(v => { buildOk = v; });
// The item names every page uses. man = the /Destiny2/Manifest/ answer; opts.wantRaw also returns the downloaded table.
const loadItemData = (man, opts) => gameData.liteDefs(man, opts);

/* Issue 230: what Loadouts and the Optimizer need of each plug (name, icon, kind, energy, stats). Asking Bungie for them
   one by one is hundreds of requests against a limit of 120 a minute, so the item table is downloaded once per game
   update and a lean copy kept (gamedata.js). On a phone or a metered connection only after the player says yes. */
const PLUG_KEY = 'plugData';   // localStorage 'no': never download here, keep asking Bungie for each plug
const PLUG_MIN = (location.hostname === '127.0.0.1' && +window.D2RC_PLUG_MIN) || 40;   // fewer unknown plugs: ask for each (tests set it)
let plugLater = false, plugAsking = null, plugFailed = '';   // "Not now" and a failed download hold for this visit
function plugDataNever(){ try { return localStorage.getItem(PLUG_KEY) === 'no'; } catch { return true; } }
function plugDataAgain(){ plugLater = false; plugFailed = ''; try { localStorage.removeItem(PLUG_KEY); } catch {} }
// ask first? Yes on mobile data or data saver; where the browser does not say (Safari, desktop), yes on a phone or tablet
function plugDataMetered(){
  const c = navigator.connection || {};
  if (c.saveData || c.type === 'cellular' || /(^|-)(2g|3g)$/.test(c.effectiveType || '')) return true;
  if (c.type === 'wifi' || c.type === 'ethernet') return false;
  return !!((navigator.userAgentData && navigator.userAgentData.mobile) || /Android|iPhone|iPad|Mobile/.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)));
}
// one question for everything on the page that is waiting for it -> 'get' | 'later' | 'never'
function askPlugData(){
  return plugAsking || (plugAsking = new Promise(res => {
    const box = document.createElement('div');
    box.id = 'plugAsk'; box.className = 'plug-ask'; box.setAttribute('role', 'region'); box.setAttribute('aria-label', 'Game data download');
    box.innerHTML = '<span><b>Download Destiny game data?</b> About 11 MB, once per game update. Without it, names and mods load slowly, over several minutes.</span>' +
      '<button class="primary" type="button" id="plugGet">Download</button><button class="ghost" type="button" id="plugLater">Not now</button><button class="ghost" type="button" id="plugNever">Never</button>';
    const done = choice => {
      box.remove(); plugAsking = null;
      if (choice === 'later') plugLater = true;
      if (choice === 'never'){ try { localStorage.setItem(PLUG_KEY, 'no'); } catch {} }
      res(choice);
    };
    box.addEventListener('click', e => { const id = e.target && e.target.id; if (id === 'plugGet') done('get'); else if (id === 'plugLater') done('later'); else if (id === 'plugNever') done('never'); });
    (document.querySelector('main') || document.body).prepend(box);
  }));
}
/* -> { defs: { hash: definition or lean record }, lost, table }. Saved whole definitions first, then the lean table, then
   Bungie for each that is left, as before. Lean records are never saved as definitions. lost: at least one could not be
   read (a retired one is not "lost"). table: 'used', 'ready', 'no' (the player's say), 'storage', 'failed', 'off', ''.
   patient: as for entMany; patient.table(read) is told how far a download is. force: try again after a failed one. */
async function plugDefs(hashes, patient, force, noDownload){
  const T = 'DestinyInventoryItemDefinition', defs = {};
  const list = [...new Set(hashes.filter(Boolean))].map(String);
  const gone = () => { if (patient && patient.alive && !patient.alive()) throw Object.assign(new Error('Stopped.'), { gone: true }); };
  let want = list.filter(h => !entMem.has(T + ':' + h) && !entMem.has(T + ':' + +h));
  if (want.length){
    const recs = await answered(cacheGetMany(want.map(h => 'ent:' + T + ':' + h))).catch(() => []);
    want = want.filter((h, i) => { const c = recs && recs[i]; if (c && c.v === state.manVer){ defs[h] = c.d; return false; } return true; });
  }
  let table = '';
  if (want.length && gameData){
    let got = await gameData.lean(want);
    gone();
    if (force) plugFailed = '';
    if (!got.have && plugFailed) table = plugFailed;   // not asked or downloaded again and again; Try again does
    else if (!got.have && !noDownload && want.length >= PLUG_MIN && !localDefsOff() && (window.D2RC_CONFIG || {}).localDefs !== false){
      let choice = 'get';
      if (plugDataNever() || plugLater) choice = 'no';
      else if (plugDataMetered()){ const asked = askPlugData(); if (patient && patient.asking) patient.asking(); choice = await asked; }
      gone();
      if (choice === 'get'){
        table = await gameData.buildLean(read => { if (patient && patient.table) patient.table(read); }, force);
        if (table === 'ready') got = await gameData.lean(want);
        else plugFailed = table;
        gone();
      } else table = 'no';
    } else if (got.have) table = 'used';
    for (const h of Object.keys(got.answer)) defs[h] = got.answer[h];
  }
  const rest = list.filter(h => !defs[h]);
  let lost = false;
  if (rest.length){
    const more = await entMany(T, rest, patient);
    const miss = entFailed(more); lost = !!(miss && miss.lost);
    Object.assign(defs, more);
  }
  return { defs, lost, table };
}
/* A read the app server refused as too many (e.rateWait: the seconds it asked for, cloudmode.js) is asked again only after
   that long, never sooner. patient: { alive, onWait(secondsLeft) }. One pause for everyone who waits, so that the others
   do not send into it. At most four pauses, then the refusal is passed on. alive() false: nobody wants it any more. */
let ratePause = 0;
async function patiently(read, patient){
  const gone = () => { if (patient.alive && !patient.alive()) throw Object.assign(new Error('Stopped.'), { gone: true }); };
  for (let n = 0; ; n++){
    for (;;){ gone(); const left = ratePause - Date.now(); if (left <= 0) break; if (patient.onWait) patient.onWait(Math.ceil(left / 1000)); await sleep(Math.min(1000, left)); }
    try { return await read(); }
    catch (e){ if (!e.rateWait || n >= 4) throw e; ratePause = Math.max(ratePause, Date.now() + e.rateWait * 1000); }
  }
}
const readManifest = () => patiently(() => bungie('/Destiny2/Manifest/'), { onWait: s => setStatus('Busy: the game data is asked for again in ' + s + ' s.') });
async function ent(type, hash, patient){
  const k = type + ':' + hash;
  if (entMem.has(k)) return entMem.get(k);
  const p = (async () => {
    const c = await answered(cacheGet('ent:' + k));
    if (c && c.v === state.manVer) return c.d;
    if (gameData && gameData.covers(type)){ const t = await gameData.peek(type, hash); if (t !== undefined) return t; }
    let d, lastErr;
    let tries = 0;
    for (const wait of [0, 1500, 4000]){
      if (wait) await sleep(wait);
      tries++;
      try { d = await bungie('/Destiny2/Manifest/' + type + '/' + hash + '/'); lastErr = null; break; }
      catch (e){ lastErr = e; if ((e.rateWait && patient) || (e.originBlocked && tries >= 2) || !(e.originBlocked || /origin|throttl|busy|unavailable|try again|Could not download/i.test(e.message))) break; }
    }
    if (lastErr) throw lastErr;
    await answered(cacheSet('ent:' + k, { v: state.manVer, d })).catch(() => {});
    return d;
  })();
  entMem.set(k, p);
  try { return await p; } catch (e){ entMem.delete(k); throw e; }
}
// 05J: failures are no longer only a console line. entMany still returns what it could read, and entFailed(out) says whether
// anything asked for is missing (with the first error), so a caller can say so instead of drawing an empty section as success.
const entMiss = new WeakMap();
async function entMany(type, hashes, patient){
  const out = {}, list = [...new Set(hashes.filter(Boolean))], miss = { n: 0, first: null, lost: false };
  await primeDefs(type, list);
  for (let i = 0; i < list.length; i += 8) await Promise.all(list.slice(i, i + 8).map(async h => { try { out[h] = patient ? await patiently(() => ent(type, h, patient), patient) : await ent(type, h); if (patient && patient.got) patient.got(); } catch (e){ if (e.gone || (patient && e.rateWait)) throw e; miss.n++; miss.first = miss.first || e; if (!isGoneError(e)) miss.lost = true; console.warn(type, h, e.message); } }));
  entMiss.set(out, miss);
  return out;
}
/* 05K: what saved or whole data can answer is put in memory first; ent() asks for the rest one by one as before. A caller
   that reads a long list in slices calls this once with all of it. Does nothing for other types. */
async function primeDefs(type, list){
  const ask = gameData && gameData.covers(type) ? list.filter(h => !entMem.has(type + ':' + h)) : [];
  if (ask.length){
    const got = await gameData.prime(type, ask, async hs => {
      const recs = await answered(cacheGetMany(hs.map(h => 'ent:' + type + ':' + h))), saved = [];
      hs.forEach((h, i) => { const c = recs[i]; if (c && c.v === state.manVer){ entMem.set(type + ':' + h, c.d); saved.push(h); } });
      return saved;
    });
    // kept one by one like a per hash answer, so the next page reads only these and not the whole table
    for (const h of Object.keys(got)) entMem.set(type + ':' + h, got[h]);
    // waited for, like a per hash answer's save: a page left right after must not lose them
    const save = Object.keys(got).map(h => ['ent:' + type + ':' + h, { v: state.manVer, d: got[h] }]);
    for (let i = 0; i < save.length; i += 60) await answered(cacheSetMany(save.slice(i, i + 60))).catch(() => {});
  }
}
const entFailed = out => { const m = entMiss.get(out); return m && m.n ? m : null; };
function isGoneError(e){ return /item requested was not found|DestinyItemNotFound|item not found/i.test((e && e.message) || ''); }
function fillCharSel(p){
  const acts = (p.characterActivities && p.characterActivities.data) || {};
  const live = state.chars.find(c => acts[c.id] && acts[c.id].currentActivityHash);
  state.activeChar = (live || state.chars[0] || {}).id;
  const a = state.chars.find(c => c.id === state.activeChar);
  const saved = ls.get('pullChar2') || 'auto';
  $('charSel').innerHTML = '<option value="auto">Pull to: ' + esc(a ? a.name : '?') + ' (auto)</option>' +
    state.chars.map(c => '<option value="' + esc(c.id) + '">Pull to: ' + esc(c.name) + (c.light ? ' ' + c.light : '') + '</option>').join('');
  $('charSel').value = (saved !== 'auto' && state.chars.some(c => c.id === saved)) ? saved : 'auto';
  $('charSel').title = 'Where Pull sends items. Auto follows the character you are on: ' + (a ? a.name : '?') + (live ? ', playing now.' : ', last played.');
}
// Cross-tab inventory refresh signal (05M Phase 1 acceptance correction): a tab that just confirmed a write
// tells every OTHER open tab on the same account that something changed, so each can refresh on its own
// terms (silent, rate limited by its own autoRefreshOk, never a loop -- the storage event this writes never
// fires back in the tab that wrote it). One shared marker, not a queue: a listener only needs "something
// changed, refresh when you can", never what changed or how many times.
function markInventoryChanged(){ try { localStorage.setItem('invChanged', JSON.stringify({ owner: ls.get('acctOwner') || '', at: Date.now() })); } catch {} }
// 05M Phase 1 acceptance (owner approval, Dec 21 2026): shared transaction cards (stream.js txnCard), wired
// entirely inside these four write functions -- no page's own click handler changes. txnOutcome maps a
// thrown error to the card's final status; this never decides whether to retry or resend (that is still
// only ever ACTION_RETRY/throttleWait, untouched), it only labels an outcome that already happened.
function txnOutcome(e){ return e.ambiguous ? 'unknown' : e.partial ? 'partial' : e.reached ? 'rejected' : (e.readonly || e.stale || e.held) ? 'notsent' : (e.timeout || e.lost) ? 'failed' : 'rejected'; }
// "Nothing was sent" is only true while it is: the phrase is taken out of a message once something did reach Bungie
function unsaid(msg){ return String(msg || '').replace(/,?\s*(so )?(nothing( more)? was sent|no changes were sent)( to bungie)?/gi, '').replace(/^Not sent:\s*/i, '').replace(/\s+\./g, '.').replace(/\.\s*\./g, '.').trim(); }
// A larger move that had already got part of the way: the message says what did happen, and it is never "Not sent".
function partly(e, done){
  if (!done.length) return e;
  e.message = 'Partly done: ' + done.join(', ') + '. ' + (e.ambiguous ? '' : 'The rest was not done: ') + unsaid(e.message);
  e.partial = true; e.skip = false;
  return e;
}
// a Make room refusal, keeping what is known about whether anything was sent
function roomError(msg, r){ return Object.assign(new Error(msg), { ambiguous: !!r.ambiguous, readonly: !!r.readonly, stale: !!r.stale, held: !!r.held }); }
// after any wait: still the account that asked for this, and in-game changes still on. Before every write, and before the
// first step of a move, so a browser that cannot send safely stops before Make room too.
function mayChange(bind){ actLive(bind); gcAssert(); assertLocks(); }
/* On the cloud site the in-game changes setting is the server's, and the page does not know it for a moment after it comes
   back to the front, or for longer when the read fails (cloudmode.js). Not known is never "on": nothing is sent. It is not
   "off" either, so a change waits for the answer here instead of failing. changesUnknown and recheckChanges are replaced by
   cloudmode.js; everywhere else the setting is always known. */
function changesUnknown(){ return false; }
function recheckChanges(){}
const CHANGES_CHECKING = 'Your in-game changes setting could not be checked just now. Nothing was sent. Repeat the change in a moment, or reload the page.';
// still: the check of the change that waits (Cancel, its own end by the clock). ms: at most, also by the clock; 0 = only still ends it
async function changesKnown(bind, still, ms = 20000){
  const t0 = Date.now();
  while (changesUnknown()){
    recheckChanges(); await sleep(100);
    if (bind) actLive(bind); if (still) still();
    const t = Date.now() - t0; if (ms && (t > ms || t < -1000)) throw Object.assign(new Error(CHANGES_CHECKING), { readonly: true });
  }
}
// at the start of a change to one item: a second click on it is refused while the first one waits for the answer
async function askFirst(i, charId, bind){
  if (!changesUnknown()) return;
  assertFree(i, charId);
  const key = holdKey(bind.owner, { itemId: i.id, itemReferenceHash: i.hash, characterId: charId });
  settling.add(key);
  try { await changesKnown(bind); } finally { settling.delete(key); }
}
// mayChange for a change that may have to wait for that answer first
async function mayChangeNow(bind, still){ if (changesUnknown()) await changesKnown(bind, still); if (still) still(); mayChange(bind); }
// the reason a button or run cannot start, once it is known
let startAsking = false;
async function writeWhyNow(){
  if (!changesUnknown()) return writeWhy();
  if (startAsking) return 'The app is still checking your in-game changes setting for the last click. Nothing more was started.';
  const says = 'Checking your in-game changes setting...', box = document.getElementById('status');
  startAsking = true;
  try { setStatus(says); await changesKnown(); if (box && box.textContent.includes(says)) setStatus(''); return writeWhy(); }
  catch { return changesUnknown() ? CHANGES_CHECKING : SETTLE_OVER; }   // its time was up, also when the computer slept through it: an old click starts nothing
  finally { startAsking = false; }
}
// A device that slept leaves a hole in this beat (longer than the once a minute a browser grants a hidden tab)
let awakeAt = Date.now(), sleptAt = 0;
function noteAwake(){ const n = Date.now(), gap = n - awakeAt; if (gap > 100000 || gap < -1000) sleptAt = n; awakeAt = n; }
setInterval(noteAwake, 2000);
// a run starts now: a hole before it (a confirmation left open stops the beat too) is none of its own
function runBegins(){ noteAwake(); return Date.now(); }
// inside a run over several items, before each one: '' to go on, else why the run ends there. began: when the run started
async function runMayGoOn(bind, began){
  noteAwake(); if (sleptAt > began) return 'slept';
  if (changesUnknown()) try { await changesKnown(bind); } catch (e){ return e.stale ? 'off' : 'check'; }
  noteAwake(); if (sleptAt > began) return 'slept';
  return gameChangesOn() && actOk(bind) ? '' : 'off';
}
const RUN_ENDS = { off: 'Stopped: in-game changes are off or the signed-in account changed. Nothing more was sent. ', check: 'Stopped: your in-game changes setting could not be checked in time. Nothing more was sent. ',
  slept: 'Stopped: too much time had passed, as when a device sleeps. Nothing more was sent. Start it again if you still want it. ' };
const tagLockWhy = no => no === GC_OFF ? ' (not locked: in-game changes are off)' : no === OLD_BROWSER ? ' (not locked: this browser cannot change items safely)' : ' (not locked: your in-game changes setting is not known yet)';
// The newest Bungie mint time this page has read for each Destiny membership (Bungie's own clock, never this
// browser's): a later answer that is not newer than what was already seen is a replayed copy, not evidence.
const mintSeen = {};
// What a card needs to be settled by a later read: the exact write, when its outcome became known (accepted or
// ambiguous), the newest mint time seen by then, and whether a later answer can prove it at all (ev, inventory.js
// evidence). Never set for a write that was not sent.
const proofOf = new Map();   // 'op|item' -> what inventory.js knew before that write was sent; one write per item at a time
function txnExpect(op, body, hash, proof){
  const own = mintSeen[String((typeof acctOwnerNow === 'function' && acctOwnerNow()) || '').split(':')[1]] || 0;
  const v = invSafe(() => InvModel.evidence(proof)) || { ev: 'none', mint: 0 };
  const x = { bungieOp: op, body, sentAt: Date.now(), mint: Math.max(own, v.mint), ev: v.ev };
  if (hash !== undefined) x.hash = hash;
  if (proof) x.n = proof.sent;   // the order the changes were sent in
  return x;
}
function txnFail(e){ return Object.assign({ status: txnOutcome(e), note: e.message }, e.expect || {}); }
async function setLock(i, v){
  const t0 = Date.now(), bind = actBind();   // the account that started this: confirmWrite must never update or resurrect a card under a different one
  if (changesUnknown()) await askFirst(i, i.charId, bind); gcAssert();
  if (i.lockable === false) throw refused('This item cannot be locked.');
  await assertActions(i);
  await mayChangeNow(bind);
  const txnId = typeof txnCard === 'function' ? txnCard(null, { op: v ? 'lock' : 'unlock', itemId: i.id, hash: i.hash, name: i.name, icon: (typeof ornamentIcon === 'function' ? ornamentIcon(i) : i.icon), from: i.loc, to: i.loc }) : null;
  try {
    await bungieAction('/Destiny2/Actions/Items/SetLockState/', { state: v, itemId: i.id, characterId: i.charId || selChar(), membershipType: state.acct.membershipType }, { bind, still: freshClick(t0) });
    i.locked = v; markInventoryChanged();
    confirmWrite(txnId, 'SetLockState', { itemId: i.id, characterId: i.charId || selChar(), state: v }, i.hash, bind);
  } catch (e){ if (txnId) txnCard(txnId, txnFail(e)); throw e; }
}
/* ---- What Bungie allows for an item (05M Phase 1 API compatibility) ----
   From the full definition: doesPostmasterPullHaveSideEffects ("check for this flag before transferring an item from
   the Postmaster") and nonTransferrable. Checked in the shared handlers before a card, a hold, a write or Make room,
   and again by the app worker on a cloud build. Lock and equip follow the item components lockable and canEquip. */
const PM_WHY = 'In-game retrieval required. Visit the Postmaster in Destiny 2 to collect this item.';
const NO_MOVE_WHY = 'This item cannot be transferred. It stays where it is.';
const NO_ACTIONS_WHY = 'Bungie does not allow apps to act on this item. Do it in Destiny 2.';
const UNREAD_WHY = 'Not sent: this item\'s restrictions could not be checked, because its details did not load. Try again.';
const ruleMem = new Map();
const ruleKnown = hash => ruleMem.get(+hash);   // { inGame, noMove, noActions } or undefined (not read yet)
async function itemRules(hash){
  if (ruleMem.has(+hash)) return ruleMem.get(+hash);
  try {
    const d = await ent('DestinyInventoryItemDefinition', hash); if (!d) return null;
    // allowActions: "BNet may forbid the execution of actions on this item via the API": only an explicit false
    const r = { inGame: d.doesPostmasterPullHaveSideEffects === true, noMove: d.nonTransferrable === true, noActions: d.allowActions === false };
    ruleMem.set(+hash, r); return r;
  } catch { return null; }
}
// why an item's card or row offers no pull, or ''
const pullWhy = r => !r ? '' : r.noActions ? NO_ACTIONS_WHY : r.inGame ? PM_WHY : '';
// a change that is refused here: nothing was sent, held or moved; a bulk run counts it as skipped
function refused(msg){ const e = new Error(msg); e.readonly = true; e.skip = true; return e; }
// every change reads the definition first, and an unreadable one refuses (the app worker does the same): nothing
// may be moved, and nothing moved out of its way, on a guess
async function assertActions(i){
  const r = await itemRules(i.hash);
  if (!r) throw refused(UNREAD_WHY);
  if (r.noActions) throw refused(NO_ACTIONS_WHY);
  return r;
}
async function assertCanPull(i){ if ((await assertActions(i)).inGame) throw refused(PM_WHY); }
async function assertCanMove(i){ if ((await assertActions(i)).noMove) throw refused(NO_MOVE_WHY); }
// DestinyItemInstanceComponent.cannotEquipReason. 2 (another item of its unique set is equipped) is left to Bungie,
// which answers with the slot conflict: it depends on what is equipped at that moment.
function equipWhy(i){
  if (!i || i.canEquip !== false) return '';
  const r = i.cannotEquipReason || 0;
  return r & 1 ? 'This item cannot be equipped.' : r & 8 ? 'Your character has not reached the level this item needs.'
    : r & 4 ? 'This item cannot be equipped yet: your character has not unlocked it.' : r & 16 ? 'Unwrap this item in Destiny 2 before equipping it.'
    : r & (32 | 64 | 128) ? 'Destiny 2 does not allow equipping this item right now.' : '';
}
// a subclass belongs to its character: no page may transfer it, whatever control (or script) asked
function assertTransferable(i){
  const d = ((typeof state === 'object' && state.defs) || {})[i && i.hash] || {};
  if (i && [i.b, i.defB, d.b].includes(3284755031)) throw new Error('A subclass cannot be moved. Change it in game, or apply a saved build with it from Loadouts.');
}
function charName(id){ return (state.chars.find(c => c.id === id) || {}).name || 'Character'; }
// 05M Phase 1 amendment (owner correction, Dec 21 2026, second pass): a successful bungieAction() means
// Bungie ACCEPTED the request, not that the resulting state is independently confirmed -- a card never
// claims the stronger one without this.
// Found and fixed while testing (first version of this amendment called the page's own scan()/refreshSoon()):
// that replaces state.items/state.chars wholesale from a fresh read, which can CLOBBER an unrelated
// optimistic UI update still waiting on the real backend to catch up (e2e_uneq.py's swap-in-another-weapon
// flow). So the confirmation reads once, directly, never touches state/render, and only its own card's status
// can change. No change to write holds, rate limits, opId protections or the preflight/consent checks.
// Fire-and-forget: the caller already returned once Bungie accepted.
// `bind` (owner correction, third pass, Dec 21 2026): the same actBind()/actOk() binding every write
// function already computes for its own Bungie calls, reused here so a late update (this runs in the
// background, after the caller already returned) never touches a card under any account but the one that
// started it -- if the signed-in account has changed by the time a step here would run, that step (and
// every one after it) is skipped outright, never attempted under the new account's identity.
// `bungieOp`/`body`/`hash`/`ev` are saved onto the card itself, so any later read can settle this exact operation
// (05M Phase 1 correction, Dec 21 2026). See reconcileTxns(), called by both read paths.
// 05M Dec 23 2026 (docs/05m-verification-evidence.md): a single item read has no time from Bungie and proves nothing, so
// none is made. After an equip or a lock the bounded follow-up reads take over; one full read is made right here only
// when none would start. A move or a pull keeps its one full read.
function confirmWrite(txnId, op, body, hash, bind){
  if (!txnId || typeof txnCard !== 'function' || (bind && !actOk(bind))) return;   // no card here: a step of a move, whose own card comes later
  const key = op + '|' + body.itemId, proof = proofOf.get(key); proofOf.delete(key);
  txnCard(txnId, Object.assign({ status: 'accepted' }, txnExpect(op, body, hash, proof)));
  latSafe(() => latAccepted(txnId, op, body));
  // a change sent after this one was answered first
  if (proof) invSafe(() => { if (txnPending().some(e => sentLater(e, proof) && (e.status === 'accepted' || e.status === 'verified') && txnSame(e, op, body, hash))) txnCard(txnId, { status: 'replaced', note: '' }); });
  if ((op === 'SetLockState' || op === 'EquipItem') && invWait(body.itemId)) return;
  bungie('/Destiny2/' + state.acct.membershipType + '/Profile/' + state.acct.membershipId + '/?components=102,201,205', null, false, { timeout: 15000 })
    .catch(() => { /* no answer: the card stays Accepted for a later read */ });
}
// An accepted change ends what earlier cards of the same item, or of the same equipment slot, were waiting for. Only
// Accepted cards: an unknown outcome stays unknown, and its hold is never touched.
const txnKind = op => op === 'SetLockState' ? 'lock' : 'place';
function txnSame(e, op, body, hash){
  const slot = h => (((typeof state === 'object' && state.defs) || {})[h] || {}).b || 0, id = String(body.itemId || '');
  if (!e.body) return false;
  if (id && id !== '0' && e.itemId === id && txnKind(e.bungieOp) === txnKind(op)) return true;
  return op === 'EquipItem' && e.bungieOp === 'EquipItem' && String(e.body.characterId) === String(body.characterId) && !!slot(hash) && slot(e.hash) === slot(hash);
}
// Answers can come back in another order than the changes were sent in: a card sent later is not replaced. One answered
// before this change was sent is never later, whatever the device clock says.
const sentLater = (e, proof) => !!proof && !(proof.had && proof.had.has(e.txnId)) && e.n > proof.sent;
function txnReplaced(op, body, hash, proof){
  invSafe(() => {
    if (typeof txnPending !== 'function' || typeof txnCard !== 'function') return;
    for (const e of txnPending()) if (!e.final && e.status === 'accepted' && !sentLater(e, proof) && txnSame(e, op, body, hash)) txnCard(e.txnId, { status: 'replaced', note: '' });
  });
}
// The one place a card is ever marked Verified. Both read paths (bungie() here, cloud/cloudmode.js) hand every GET answer
// to it; it never makes a request. An answer proves a change only when it is this account's own complete profile answer
// with Bungie's time, newer than the newest one seen when the write was accepted, asked for after that, and the card's
// starting point can tell the two states apart (ev 'new'). Anything else leaves the card as it is. An unknown outcome is
// never Verified, only Shown by Bungie, and nothing here touches a write hold.
function reconcileTxns(path, since, res){
  const m = path.match(/\/Profile\/(\d+)\/(?:Item\/([^\/?]+)\/)?\?components=([\d,]+)/); if (!m || !res) return;
  // only the loaded account's own data: an answer that arrives after a switch never speaks for the new account
  if (typeof acctOwnerNow !== 'function' || String(acctOwnerNow()).split(':')[1] !== m[1]) return;
  if (m[2]) return;   // a single item answer carries no time
  const minted = Date.parse(res.responseMintedTimestamp) || 0;
  if (minted > (mintSeen[m[1]] || 0)) mintSeen[m[1]] = minted;
  latSafe(() => latMint(minted, res.secondaryComponentsMintedTimestamp, latComplete(m[3], res) ? 'complete' : 'partial', since, latWords.get(res)));
  invSafe(() => InvModel.noted(res, m[1]));
  invSafe(() => InvModel.observe(res, m[1]));
  if (typeof txnPending !== 'function' || typeof txnCard !== 'function') return;
  for (const e of txnPending()){
    if (e.final || !e.bungieOp || !e.body || !e.sentAt || (e.status !== 'accepted' && e.status !== 'unknown')) continue;
    if (since < e.sentAt) continue;   // this read started before the outcome was known
    if (!minted || (e.mint ? minted <= e.mint : e.status !== 'accepted')) continue;   // no time, or no newer than one already seen
    const shown = invSafe(() => InvModel.look(res, e.bungieOp, e.body));
    if (shown === null || shown === undefined) continue;
    latSafe(() => latSeen(e.txnId, e.t));
    if (!shown) continue;
    if (e.ev !== 'new'){ if (e.status === 'accepted' && !e.shown) txnCard(e.txnId, { shown: 1 }); continue; }   // it can be an older state
    if (e.status === 'unknown'){ txnCard(e.txnId, { status: 'shown' }); continue; }
    txnCard(e.txnId, { status: 'verified', note: '' });
    invSafe(() => InvModel.verified(e.itemId, e.bungieOp));
    latSafe(() => {
      const op = LAT_WRITE[e.bungieOp]; if (!op) return;
      const r = latReads.get(e.txnId) || { w: e.t, n: 1 };
      latCount('verified.' + op, r.w); latAdd('verify.' + op, Date.now() - e.sentAt, r.w); latAdd('verifyreads.' + op, r.n, r.w); latReads.delete(e.txnId);
    });
  }
}
/* ---- One inventory state (05M Phase 1, inventory.js): what core adds to it ----
   inventory.js draws accepted changes over late answers; nothing here writes, and a fault in it is swallowed so it can
   never change a write or a read. Pages listen for 'd2rc:inventory' { type: accept | verified | other (another tab),
   or external | expired with rescan: true } and redraw; they read the view, verification keeps reading raw answers. */
function invSafe(fn){ try { if (typeof InvModel !== 'undefined') return fn(); } catch (e){ console.warn('inventory', e); } }
// what a page draws from this answer (the answer itself when nothing applies); never used for checks or verification
const invView = p => invSafe(() => InvModel.view(p, typeof state === 'object' && state.acct ? state.acct.membershipId : '')) || p;
// why a copy has a change that is not settled, '' when it has none: never a cleanup candidate, unlocked in bulk or moved aside
const openWhy = id => invSafe(() => id && String(id) !== '0' && writeHold.get(holdKey(acctOwnerNow(), { itemId: String(id) }))) ? 'Bungie never confirmed a change'
  : invSafe(() => InvModel.open(id)) ? 'Waiting for Bungie to show a change' : '';
const invOpen = id => !!openWhy(id);
const invWait = id => !!invSafe(() => InvModel.waiting(id));    // accepted, not yet shown or verified: marked on its tile
const INV_WAIT_TIP = 'waiting for Bungie';
// for pages that keep their own item records (My Weapons, Armor Triage): where each pending copy is now
function invPatch(list){
  invSafe(() => { for (const i of list || []){
    const w = InvModel.pending(i.id);
    if (w.where !== undefined){
      const cid = w.where === 'v' ? null : w.where, name = cid ? (((state.chars || []).find(c => c.id === cid)) || {}).name || 'Character' : 'Vault';
      i.charId = cid; i.equipped = !!w.equipped; i.loc = name + (w.equipped ? ' (equipped)' : ''); if ('postmaster' in i) i.postmaster = false;
    }
    if (w.locked !== undefined) i.locked = w.locked;
  } });
}
function invAccepted(path, body, bind, hash){
  invSafe(() => {
    if (!actOk(bind)) return;   // the account changed while it was being sent
    const h = hash || body.itemReferenceHash || 0;
    // mint: the newest answer read for this membership, the same starting point the write's own card verifies against
    InvModel.accept({ op: path.split('/').filter(Boolean).pop(), body }, { owner: bind.owner, hash: h, bucket: (((typeof state === 'object' && state.defs) || {})[h] || {}).b,
      mint: mintSeen[String(bind.owner).split(':')[1]] || 0 });
  });
}
const invTell = detail => setTimeout(() => { try { dispatchEvent(new CustomEvent('d2rc:inventory', { detail })); } catch {} }, 0);
/* Follow-up reads: Bungie's profile can stay behind for a minute or more. While a change or a card is open, read the
   places again at these times after the latest acknowledgment. Read only, at most 6 in any 3 minutes per account (all
   tabs together), one at a time, never while the page is hidden, reading or sending. The next page load resumes. */
const FOLLOW_S = [5, 15, 30, 60, 120, 170], FOLLOW_MAX = 6;
let followT = 0, followStep = 0, followBase = 0, expireT = 0;
const openCards = () => typeof txnPending === 'function' ? txnPending().filter(e => !e.final && e.bungieOp && e.ev && !e.shown && e.itemId && e.itemId !== '0' && Date.now() - e.sentAt < 180000) : [];
// verified (or shown) means done: no more reads for it
const followNeeded = () => !!invSafe(() => InvModel.enabled() && (InvModel.unsettled() > 0 || openCards().length > 0));
function followPlan(){
  clearTimeout(followT);
  if (followStep < FOLLOW_S.length) followT = setTimeout(followRead, Math.max(0, followBase + FOLLOW_S[followStep] * 1000 - Date.now()));
}
function invKick(at){
  invSafe(() => {
    followBase = at || Date.now(); followStep = 0;
    while (followStep < FOLLOW_S.length && followBase + FOLLOW_S[followStep] * 1000 < Date.now()) followStep++;   // no burst of missed reads
    followPlan(); expirePlan();
  });
}
async function followRead(){
  followStep++;
  try {
    if (!followNeeded()) return;
    const free = typeof auth === 'object' && auth.valid() && typeof state === 'object' && state.acct && !document.hidden && !state.scanning && !sending.size && !InvModel.isBusy();
    if (free){
      const owner = acctOwnerNow(), read = async () => {
        if (!InvModel.claimRead(FOLLOW_MAX)) return;
        await bungie('/Destiny2/' + state.acct.membershipType + '/Profile/' + state.acct.membershipId + '/?components=102,201,205', null, false, { timeout: 15000 });
      };
      if (navigator.locks) await navigator.locks.request('d2rc-follow:' + owner, { ifAvailable: true }, lock => lock ? read() : undefined);
      else await read();
    }
  } catch (e){ if (e && e.wait) followBase += e.wait * 1000; }   // Bungie asked for room: every later read moves back
  finally { if (followNeeded()) followPlan(); else clearTimeout(followT); }
}
function expirePlan(){
  clearTimeout(expireT);
  invSafe(() => { const t = InvModel.nextExpiry(); if (t) expireT = setTimeout(() => { invSafe(() => InvModel.expire()); expirePlan(); }, Math.max(0, t - Date.now()) + 50); });
}
// a change made elsewhere: the card says so; it is never turned into verified. (Not shown after 3 minutes: the card says
// that itself, from its own time.)
function invNote(item, note, kind){
  if (typeof txnPending !== 'function' || typeof txnCard !== 'function') return;
  const card = txnPending().filter(e => e.itemId === String(item) && e.status === 'accepted' && !e.final && (!kind || txnKind(e.bungieOp) === kind)).sort((a, b) => b.t - a.t)[0];
  if (card) txnCard(card.txnId, { note });
}
// an equip a later one replaced in the display (its slot is known there even when this page has no definition for it)
function invReplaced(item, proof){   // proof: the other equip. One sent before this one replaced nothing
  if (typeof txnPending !== 'function' || typeof txnCard !== 'function') return;
  const card = txnPending().filter(e => e.itemId === String(item) && e.bungieOp === 'EquipItem' && e.status === 'accepted' && !e.final && !sentLater(e, proof)).sort((a, b) => b.t - a.t)[0];
  if (card) txnCard(card.txnId, { status: 'replaced', note: '' });
}
const INV_ELSEWHERE = 'Bungie now shows this somewhere else: it was changed in game or in another app.';
invSafe(() => {
  InvModel.env.copied = (from, to) => { const t = respReceived.get(from); if (t) respReceived.set(to, t); };
  InvModel.on((type, info) => {
    if (type === 'accept'){ invTell({ type }); invKick(); }
    else if (type === 'verified' || type === 'shown') invTell({ type });
    // an equip a later one replaced can no longer be confirmed: its card stops waiting for a read
    else if (type === 'replaced') invSafe(() => { const proof = proofOf.get('EquipItem|' + info.by); setTimeout(() => invReplaced(info.item, proof), 0); });
    else if (type === 'external'){ invSafe(() => { if (!info.verified && !info.replaced) invNote(info.item, INV_ELSEWHERE, info.kind); }); invTell({ type, rescan: true }); }
    else if (type === 'expired') invTell({ type, rescan: true });
  });
  addEventListener('storage', e => { if (e.key === InvModel.KEY){ invTell({ type: 'other' }); expirePlan(); } });
  addEventListener('d2rc:account', () => { clearTimeout(followT); clearTimeout(expireT); invSafe(() => InvModel.clear()); });
  addEventListener('DOMContentLoaded', () => invSafe(() => { InvModel.expire(); if (followNeeded()) invKick(InvModel.latest() || Date.now()); }));
});

/* ---- A change to a copy this app has just moved (docs/05m-transfer-reliability.md) ----
   The app server reads that one item from Bungie before every move and equip and refuses when the answer disagrees. That
   read can stay behind for a minute or more after Bungie accepted a move, so moving something straight back was refused
   although the page was right. Here the page asks the same read first and sends once it shows the new place. Only for a
   copy this app moved in the last 3 minutes, only on the first step of what the player asked for, for a minute and a half at most.
   An accepted move is never a reason to send: without Bungie's word nothing is sent. The server's check is unchanged and
   still runs. A place the item was not in before is somebody else's change: it stops at once. */
const SETTLE_S = [0, 6, 6, 8, 10, 15, 15, 15];   // seconds before each read; Bungie's answers may be kept for 5 s
const SETTLE_READS = 24, SETTLE_MS = 180000;      // at most, in any 3 minutes on this page; after that a change goes straight to the server's check
// The end, by the clock: a sleeping computer or a slowed down tab never sends an old click. Checked after every wait and
// every read, and once more right before the change is sent.
const SETTLE_END = { ms: 90000 };
const settling = new Set(), settleAt = []; let settleGaveUp = 0;
const SETTLE_LATE = 'Bungie still shows this item where it was before your last move. Nothing was sent. Repeat the change in a minute.';
const SETTLE_OVER = 'This change waited too long. Nothing was sent. Repeat it if you still want it.';
const SETTLE_GONE = 'Bungie does not show this item right now. Nothing was sent. Refresh to see whether you still have it.';
const SETTLE_ELSEWHERE = 'Bungie shows this item somewhere else: it was moved in game or in another app. Nothing was sent. Refresh to see where it is.';
// the check for a change that did not have to wait: only that the click is not an old one
const freshClick = t0 => () => { const t = Date.now() - t0; if (t > SETTLE_END.ms || t < -1000) throw Object.assign(new Error(SETTLE_OVER), { readonly: true }); };
/* from: where the change needs the copy to be now ('v' or a character id). Answers a check to make again right before
   anything is sent for this change, also before another item is moved aside for it (Make room). */
async function settleItem(i, from, bind, txnId, busy, t0){   // t0: when the player asked for it; the end counts from there
  const id = String(i.id || ''), was = window.D2RC_CLOUD ? invSafe(() => InvModel.moved(id)) : null;
  const locks = writeLocks();   // without them nothing is sent anyway (assertLocks)
  if (!was || was.to !== from || !locks) return freshClick(t0);
  // a run over many items that has just waited in vain does not wait again for each of the others
  if (typeof state === 'object' && state.busy && Date.now() - settleGaveUp < SETTLE_MS) return freshClick(t0);
  assertFree(i, from);   // blocked, or already waiting or being sent
  const key = holdKey(bind.owner, { itemId: id });
  settling.add(key);
  // the lock of the write itself, so another tab cannot send a change to this copy while this one waits
  try { return await locks.request('d2rc-write:' + key, { ifAvailable: true }, lock => { if (!lock) throw heldError({ st: 'pending' }); return settleWait(i, id, from, was, bind, txnId, busy, t0); }); }
  finally { settling.delete(key); }
}
async function settleWait(i, id, from, was, bind, txnId, busy, t0){
  const stop = (msg, more) => Object.assign(new Error(msg), { readonly: true }, more);
  // still wanted, still in time, still this account, and changes not known to be off (not known at all: known())
  const still = () => {
    if (typeof txnCancelled === 'function' && txnCancelled(txnId)) throw stop('Cancelled. Nothing was sent.', { cancelled: true });
    const t = Date.now() - t0; if (t > SETTLE_END.ms || t < -1000){ settleGaveUp = Date.now(); throw stop(SETTLE_OVER); }
    if (changesUnknown()){ actLive(bind); assertLocks(); } else mayChange(bind);
  };
  // on it goes: the card no longer says that it waits, and no longer offers Cancel
  let waited = false; const on_ = () => { if (waited) txnCard(txnId, { wait: 0 }); return still; };
  // the setting is being read again: this change pauses, its end stays where it was
  const known = async inPause => {   // inPause: the page already counts this change as waiting (busy)
    if (!changesUnknown()) return;
    if (txnId){ txnCard(txnId, { wait: 2 }); waited = true; }
    if (busy && !inPause) invSafe(() => InvModel.busy(-1));
    try { await changesKnown(bind, still, 0); } finally { if (busy && !inPause) invSafe(() => InvModel.busy(1)); }
    if (txnId) txnCard(txnId, { wait: 1 });
    still();
  };
  const path = '/Destiny2/' + state.acct.membershipType + '/Profile/' + state.acct.membershipId + '/Item/' + id + '/?components=307';
  let gone = false;
  for (const s of SETTLE_S){
    if (s){
      if (txnId){ txnCard(txnId, { wait: 1 }); waited = true; }
      // while waiting the page may read and draw as usual: nothing of this change is under way
      if (busy) invSafe(() => InvModel.busy(-1));
      try { const end = Date.now() + s * 1000; do { await sleep(250); still(); await known(true); } while (Date.now() < end); } finally { if (busy) invSafe(() => InvModel.busy(1)); }
    }
    await known(); still();
    const now = Date.now(); while (settleAt.length && now - settleAt[0] >= SETTLE_MS) settleAt.shift();
    if (settleAt.length >= SETTLE_READS){ if (!s) return on_(); throw stop(SETTLE_LATE); }
    settleAt.push(now);
    let on = null; gone = false;
    try {
      const r = await bungie(path, null, false, { timeout: 15000 }), x = r && r.item && r.item.data;
      if (x && (i.hash == null || +x.itemHash === +i.hash)) on = r.characterId ? String(r.characterId) : 'v';
    } catch (e){
      still();
      if (e.code === 1623) gone = true;   // it can be missing for a moment after a move
      else if (!s) return on_();          // nothing known: straight to the server's own check, as for any other change
      else throw stop('Bungie could not be asked about this item. Nothing was sent. Wait a moment, then repeat the change.');
    }
    still();
    if (on === from){
      await known();
      if (!s){ latCount('settle.current', t0); return on_(); }
      latCount('settle.waited', t0); latAdd('settle.waited', Date.now() - t0, t0);   // how long Bungie's item read really stays behind
      return on_();
    }
    if (on !== null && !was.was.includes(on)){ latCount('settle.elsewhere', t0); throw stop(SETTLE_ELSEWHERE); }
  }
  latCount('settle.late', t0); settleGaveUp = Date.now();
  throw stop(gone ? SETTLE_GONE : SETTLE_LATE);
}

// Shared equip, matching setLock/transfer/pullFromPostmaster's own txn-card wrapping (05M Phase 1 acceptance):
// character.html, index.html and armor.html each called EquipItem directly before this; they now call this
// instead of duplicating the same card lifecycle four times. Caller keeps its own local state update
// (i.equipped = true, toast, etc.) exactly as before -- this only wraps the one Bungie call and the card.
async function equipItem(i, charId, asked){
  const t0 = Date.now(), bind = asked || actBind();
  if (changesUnknown()) await askFirst(i, charId, bind); gcAssert();
  // canEquip and its reason are about where the copy was read (i.equipAt): after a move they say nothing
  const cannot = i.equipAt === charId ? equipWhy(i) : ''; if (cannot) throw refused(cannot);
  await assertActions(i);
  await mayChangeNow(bind);
  const txnId = typeof txnCard === 'function' ? txnCard(null, { op: 'equip', itemId: i.id, hash: i.hash, name: i.name, icon: (typeof ornamentIcon === 'function' ? ornamentIcon(i) : i.icon), from: i.loc, to: charName(charId) }) : null;
  try {
    const still = asked ? freshClick(t0) : await settleItem(i, String(charId), bind, txnId, false, t0);   // asked: a step of a larger run
    await bungieAction('/Destiny2/Actions/Items/EquipItem/', { itemId: i.id, characterId: charId, membershipType: state.acct.membershipType }, { bind, still });
    markInventoryChanged();
    confirmWrite(txnId, 'EquipItem', { itemId: i.id, characterId: charId }, i.hash, bind);
  } catch (e){ if (txnId) txnCard(txnId, txnFail(e)); throw e; }
}
// move: set when this is one leg of a larger move ({ bind, done }): that move owns the card, the account binding and
// the list of steps already done.
async function transfer(i, toVault, charId, move){
  assertTransferable(i);
  const t0 = Date.now(), bind = (move && move.bind) || actBind();
  if (changesUnknown()) await askFirst(i, charId, bind); gcAssert();   // before Make room too: nothing moves while in-game changes are off
  assertFree(i, charId);   // nor when this item is blocked or already being sent
  const done = (move && move.done) || [];
  await assertCanMove(i);   // before Make room: nothing else moves for an item that cannot
  await mayChangeNow(bind);
  const txnId = !move && typeof txnCard === 'function' ? txnCard(null, { op: 'transfer', itemId: i.id, hash: i.hash, name: i.name, icon: (typeof ornamentIcon === 'function' ? ornamentIcon(i) : i.icon), from: i.loc, to: toVault ? 'Vault' : charName(charId) }) : null;
  let still = (move && move.still) || freshClick(t0); if (move) move.still = null;   // the wait was the first step's
  const go = async () => { await mayChangeNow(bind, still); return bungieAction('/Destiny2/Actions/Items/TransferItem/', { itemReferenceHash: i.hash, stackSize: 1, transferToVault: toVault, itemId: i.id, characterId: charId, membershipType: state.acct.membershipType }, { bind, still }); };
  try {
    if (!move) still = await settleItem(i, toVault ? String(charId) : 'v', bind, txnId, false, t0);   // before Make room: nothing else moves for a change that cannot be sent
    if (toVault){ await go(); if (typeof pmLeft === 'function') pmLeft(charId, i.id); markInventoryChanged(); confirmWrite(txnId, 'TransferItem', { itemId: i.id, characterId: charId, transferToVault: true }, i.hash, bind); return; }
    // to a character: when that slot is full, stream.js first moves the lowest rarity, lowest power unlocked item there to the vault
    const room = async force => { if (typeof pmEnsureRoom !== 'function') return {}; const r = await pmEnsureRoom(charId, i.hash, true, force, bind, still);
      if (r.err) throw roomError('No room for ' + i.name + ': ' + r.err + '.', r); if (r.moved){ done.push('moved ' + r.moved + ' to the vault to make room'); toast('Moved ' + r.moved + ' to the vault to make room'); await sleep(300); } return r; };
    await room(false);
    try { await go(); }
    catch (e){ if (typeof pmIsNoRoom !== 'function' || !pmIsNoRoom(e) || ls.get('pmMakeRoom') === '0') throw e; await room(true); await go(); }
    if (typeof pmLanded === 'function') pmLanded(charId, { id: i.id, hash: i.hash, qty: 1 });
    markInventoryChanged();
    confirmWrite(txnId, 'TransferItem', { itemId: i.id, characterId: charId, transferToVault: false }, i.hash, bind);
  } catch (e){ if (!move) partly(e, done); if (txnId) txnCard(txnId, txnFail(e)); throw e; }
}
async function pullFromPostmaster(i, move){
  const t0 = Date.now(), bind = (move && move.bind) || actBind(), done = (move && move.done) || [];
  if (changesUnknown()) await askFirst(i, i.charId, bind); gcAssert();
  assertFree(i, i.charId);
  await assertCanPull(i);
  await mayChangeNow(bind);
  const txnId = !move && typeof txnCard === 'function' ? txnCard(null, { op: 'pull', itemId: i.id, hash: i.hash, name: i.name, icon: (typeof ornamentIcon === 'function' ? ornamentIcon(i) : i.icon), from: 'Postmaster', to: charName(i.charId) }) : null;
  // stream.js (Postmaster panel) frees a slot first by moving an unlocked item to the vault when the slot is full
  const still = freshClick(t0);
  const go = async () => { await mayChangeNow(bind, still); return bungieAction('/Destiny2/Actions/Items/PullFromPostmaster/', { itemReferenceHash: i.hash, stackSize: i.qty || 1, itemId: i.id, characterId: i.charId, membershipType: state.acct.membershipType }, { bind, still }); };
  const room = async force => { if (typeof pmEnsureRoom !== 'function') return {}; const r = await pmEnsureRoom(i.charId, i.hash, !!i.id && i.id !== '0', force, bind, still);
    if (r.err) throw roomError(i.name + ' stayed in the postmaster: ' + r.err + '.', r); if (r.moved){ done.push('moved ' + r.moved + ' to the vault to make room'); toast('Moved ' + r.moved + ' to the vault to make room'); await sleep(300); } return r; };
  try {
    await room(false);
    try { await go(); }
    catch (e){ if (typeof pmIsNoRoom !== 'function' || !pmIsNoRoom(e) || ls.get('pmMakeRoom') === '0') throw e; await room(true); await go(); }
    if (typeof pmLanded === 'function') pmLanded(i.charId, { id: i.id, hash: i.hash, qty: i.qty || 1 });
    i.postmaster = false; i.loc = charName(i.charId);
    done.push('pulled ' + i.name + ' from the Postmaster');
    markInventoryChanged();
    confirmWrite(txnId, 'PullFromPostmaster', { itemId: i.id, characterId: i.charId }, i.hash, bind);
  } catch (e){ if (!move) partly(e, done); if (txnId) txnCard(txnId, txnFail(e)); throw e; }
}
// The one way an item moves anywhere: from the Postmaster and/or a character, to a character (target) or the vault
// (no target). The whole operation is checked before its first write.
async function pullTo(i, target, asked){
  invSafe(() => InvModel.busy(1));
  try { return await pullSteps(i, target, asked); }
  finally { invSafe(() => InvModel.busy(-1)); }
}
async function pullSteps(i, target, asked){
  assertTransferable(i);
  const t0 = Date.now(), bind = asked || actBind();   // up to three moves: each one only for the account that started them
  if (changesUnknown()) await askFirst(i, i.charId || target, bind); gcAssert();
  assertFree(i, i.charId || target);
  const toVault = !target, moves = toVault ? !!i.charId : i.charId !== target;
  if (i.postmaster) await assertCanPull(i);
  if (moves) await assertCanMove(i);
  if (moves && i.equipped) throw Object.assign(new Error(i.name + ' is equipped. Unequip it in game first.'), { readonly: true });
  await mayChangeNow(bind);
  const dest = toVault ? 'Vault' : charName(target);
  // one shared card across every leg of this one logical move, even when it takes two TransferItem calls
  const txnId = typeof txnCard === 'function' ? txnCard(null, { op: 'transfer', itemId: i.id, hash: i.hash, name: i.name, icon: (typeof ornamentIcon === 'function' ? ornamentIcon(i) : i.icon), from: i.loc, to: dest }) : null;
  const move = { bind, done: [] };
  try {
    if (!i.postmaster && moves) move.still = await settleItem(i, i.charId ? String(i.charId) : 'v', bind, txnId, true, t0);   // the first step only
    // Between two characters the target's slot is freed first and Bungie's answer is waited for. A refusal or an
    // unknown outcome stops here: the requested item has not moved, and nothing else is sent. (Never alongside the
    // first leg: an unknown outcome there was lost, and a bulk run went on.)
    if (!toVault && i.charId && i.charId !== target && typeof pmEnsureRoom === 'function'){
      move.still = move.still || freshClick(t0);
      await mayChangeNow(bind, move.still);
      const r = await pmEnsureRoom(target, i.hash, true, false, bind, move.still);
      if (r.err) throw roomError('No room for ' + i.name + ': ' + r.err + '.', r);
      if (r.moved){ move.done.push('moved ' + r.moved + ' to the vault to make room'); toast('Moved ' + r.moved + ' to the vault to make room'); await sleep(300); }
    }
    // 05M Phase 1 correction (source review, Dec 21 2026): a postmaster pull to this SAME character is a
    // real write (PullFromPostmaster, just above) -- it needs the same independent confirmation every other
    // write gets, never an unconditional "verified". Captured before the call, since pullFromPostmaster's
    // own success already sets i.postmaster = false; without this flag the two cases below (a genuine no-op
    // that sent nothing, and a real write whose target already equals its own destination) are
    // indistinguishable by the time this checks i.charId === target.
    const wasPostmaster = i.postmaster;
    if (wasPostmaster) await pullFromPostmaster(i, move);
    if (toVault ? !i.charId : i.charId === target){
      if (wasPostmaster) confirmWrite(txnId, 'PullFromPostmaster', { itemId: i.id, characterId: target }, i.hash, bind);
      else if (txnId) txnCard(txnId, { status: 'notsent', note: 'It was already there, so nothing was sent.' });
      return;
    }
    if (toVault){
      const from = i.charId;
      await transfer(i, true, from, move); i.charId = null; i.loc = 'Vault';
      confirmWrite(txnId, 'TransferItem', { itemId: i.id, characterId: from, transferToVault: true }, i.hash, bind);
      return;
    }
    if (i.charId){ await transfer(i, true, i.charId, move); i.charId = null; i.loc = 'Vault'; move.done.push('moved ' + i.name + ' to the vault'); }
    await transfer(i, false, target, move); i.charId = target; i.loc = dest;
    confirmWrite(txnId, 'TransferItem', { itemId: i.id, characterId: target, transferToVault: false }, i.hash, bind);
  } catch (e){
    // only the last leg's write may describe this card: an open first leg (to the vault) seen later must never
    // read as the whole move having reached the character
    const x = e.expect, last = x && (toVault ? x.bungieOp === 'TransferItem' && x.body.transferToVault === true
      : String(x.body.characterId) === String(target) && (x.bungieOp === 'PullFromPostmaster' || (x.bungieOp === 'TransferItem' && x.body.transferToVault === false)));
    partly(e, move.done);
    if (txnId) txnCard(txnId, last ? txnFail(e) : { status: txnOutcome(e), note: e.message });
    throw e;
  }
}
/* ===== Signed-in account resolution (shared by every page) =====
   GetMembershipsForCurrentUser returns the Bungie.net account (bungieNetUser) and its Destiny memberships.
   Pick order: the cross-save account (membershipType === crossSaveOverride), the primary membership, the only one,
   the one the user chose before (localStorage acctPick), otherwise ask with a picker. Ids stay strings. */
const PLATFORM = { 1: 'Xbox', 2: 'PlayStation', 3: 'Steam', 4: 'Blizzard', 5: 'Stadia', 6: 'Epic Games', 10: 'Demon', 254: 'Bungie.net' };
function pickDestinyAccount(me){
  const ms = (me && me.destinyMemberships) || [];
  if (!ms.length) return { none: true };
  const cs = ms.find(x => x.crossSaveOverride && x.membershipType === x.crossSaveOverride);
  if (cs) return { acct: cs, why: 'cross-save' };
  const pid = me.primaryMembershipId != null ? String(me.primaryMembershipId) : '';
  const pr = pid && ms.find(x => String(x.membershipId) === pid);
  if (pr) return { acct: pr, why: 'primary' };
  if (ms.length === 1) return { acct: ms[0], why: 'only' };
  const saved = ls.get('acctPick') || '';
  const sv = saved && ms.find(x => String(x.membershipId) === saved);
  if (sv) return { acct: sv, why: 'chosen' };
  return { ask: ms };
}
function accountLabel(m){
  const n = m.bungieGlobalDisplayName ? m.bungieGlobalDisplayName + (m.bungieGlobalDisplayNameCode != null ? '#' + String(m.bungieGlobalDisplayNameCode).padStart(4, '0') : '') : (m.displayName || 'Destiny account');
  return n + ' · ' + (PLATFORM[m.membershipType] || ('Platform ' + m.membershipType));
}
// a small modal list; resolves with the chosen membership, or rejects when closed
function chooseAccount(ms){
  return new Promise((res, rej) => {
    const old = document.getElementById('acctPicker'); if (old) old.remove();
    const d = document.createElement('div'); d.id = 'acctPicker'; d.className = 'acctpick';
    d.innerHTML = '<div class="acctpick-box" role="dialog" aria-modal="true" aria-labelledby="acctPickT"><h3 id="acctPickT">Which Destiny account?</h3>' +
      '<p class="dim-lbl">Your Bungie account has more than one Destiny account and none is set for cross save. Pick the one to load. You can change it later in Settings.</p>' +
      ms.map((m, i) => '<button type="button" class="ghost acctpick-opt" data-acct="' + i + '">' + accountLabel(m).replace(/[&<>"]/g, c => "&#" + c.charCodeAt(0) + ";") + '</button>').join('') +
      '<button type="button" class="ghost acctpick-x" data-acct="x">Cancel</button></div>';
    d.addEventListener('click', e => {
      const b = e.target.closest('[data-acct]'); if (!b && e.target !== d) return;
      d.remove();
      if (!b || b.dataset.acct === 'x') return rej(new Error('Pick a Destiny account to continue.'));
      const m = ms[+b.dataset.acct]; ls.set('acctPick', String(m.membershipId)); res(m);
    });
    document.body.appendChild(d);
    const f = d.querySelector('.acctpick-opt'); if (f) f.focus();
  });
}
/* Data that belongs to one account: the Bungie account plus the Destiny membership in use (owner = "<bnetId>:<membershipId>").
   When a different owner signs in, the current owner's copies are saved to IndexedDB (acctStash:<owner>) and removed
   from localStorage, then the new owner's saved copies (if any) come back. Nobody sees the previous account's verdicts,
   drops, summaries or character picks, and nothing is thrown away. Tags and notes are keyed by item instance id, so
   another account never owns those items and never sees them; they stay where they are. */
const ACCOUNT_KEYS = ['verdicts:weapons', 'verdicts:armor', 'rollPrefs', 'weaponSummary', 'armorSummary', 'weaponIndex', 'armorIndex', 'known:all', 'known:miss', 'stream', 'streamSeen',
  'towerSummary', 'homeChars', 'pullChar2', 'vendChar', 'todayChar', 'towerChar', 'charView', 'charAllShow', 'loChar',
  'opsTelemetry'];   // perk run history names weapons: kept per account, put away on sign out (PR 4)
function clearAccountData(all){
  invSafe(() => InvModel.clear());
  for (const k of ACCOUNT_KEYS){ try { localStorage.removeItem(k); } catch {} }
  try { for (const k of Object.keys(sessionStorage)) if ((all && k === 'acctMe') || /^(pmWarn_|relabelAt:)/.test(k)) sessionStorage.removeItem(k); } catch {}
}
/* Allow In-Game Changes (05H hotfix, owner decision Dec 1 2026): one per account setting instead of the three separate
   opt ins. localStorage gameChanges = {v: 1, owners: {"<bnetId>:<membershipId>": {on, src, at}}}. It drives the three
   switches every write path already checks (applyPerks, applyLoadouts per owner, gameLoadouts per owner), so each
   path keeps its own check, review, confirmation, preflight, single dispatch and read back.
   First sign in of an account with no record: an explicit read only choice (applyPerks = '0') stays off; any feature
   already on, or no choice at all, = on (the new default). Signed out nothing is changed and no write can be sent
   (every write needs a valid sign in). Saving, editing and optimizing builds never depend on it. */
const GC_KEY = 'gameChanges';
// the signed-in owner straight from storage: these run before a page's own ls helper exists (a storage event from another tab)
const acctOwnerNow = () => { try { return localStorage.getItem('acctOwner') || ''; } catch { return ''; } };
function gcRead(){ try { const v = JSON.parse(localStorage.getItem(GC_KEY) || 'null'); if (v && v.v === 1 && v.owners && typeof v.owners === 'object') return v; } catch {}
  return localStorage.getItem(GC_KEY) == null ? { v: 1, owners: {} } : { v: 1, owners: {}, legacy: { perks: null } }; }   // unreadable: never a reason to be on
function ownerFlag(key, owner){ try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return !!(v && v.v === 1 && v.owners && v.owners[owner] === 1); } catch { return false; } }
function setOwnerFlag(key, owner, on){ let v; try { v = JSON.parse(localStorage.getItem(key) || 'null'); } catch { v = null; } if (!v || v.v !== 1 || !v.owners || typeof v.owners !== 'object') v = { v: 1, owners: {} }; if (on) v.owners[owner] = 1; else delete v.owners[owner]; localStorage.setItem(key, JSON.stringify(v)); }
function applyGameChanges(owner, on){ try { localStorage.setItem('applyPerks', on ? '1' : '0'); setOwnerFlag('applyLoadouts', owner, on); setOwnerFlag('gameLoadouts', owner, on); } catch {} }
// the setting for an account: true / false, or null when it has no record yet (signed out: null)
function gameChanges(owner){ owner = owner || acctOwnerNow(); if (!owner) return null; const r = gcRead().owners[owner]; return r ? !!r.on : null; }
/* 05H readonly enforcement: Allow In-Game Changes controls every live Bungie change (perks, mods, transfers, Postmaster
   pulls, Make room, equips, locks, Apply, in-game slots). gameChangesOn: signed in and the signed-in account's record
   says on; no record yet, signed out or read only = off. Checked where a control is drawn (html.gc-ro), in each action
   handler (gcAssert at the start and before every step of a multi-step run) and at the one dispatch point (bungie(),
   every /Destiny2/Actions/ path), so an old control or a new path cannot send a change. Mods have no switch of their own
   (modChangesOn is the same check). */
const GC_NONE = 'This version of the app cannot change your gear in Destiny. Nothing was sent.';
const GC_OFF = 'In-game changes are off for this account. Nothing was sent. You can turn them on in the account menu.';
/* Mutation identity (fail closed): the token must carry a nonempty Bungie id and it must be acctOwner's Bungie id.
   auth.valid() checks only the token and its expiry, and historyVisible() / ticketLive() tolerate a missing id for reads;
   a write never does. Right after another account signs in (another tab) and before this tab resolves it, acctOwner
   still names the previous account: the ids differ and nothing is authorized. Reads are not affected. */
function mutIdentity(){ try { const b = String(((auth.get() || {}).bnetId) || ''), o = acctOwnerNow(); return b && o && o.split(':')[0] === b ? b : ''; } catch { return ''; } }
function gameChangesOn(owner){ const cur = acctOwnerNow(); if (owner && owner !== cur) return false;
  return !!(typeof auth === 'object' && auth.valid()) && !!mutIdentity() && !gcHalt(cur) && gameChanges(cur) === true; }
// turned off here and not saved: this page stays off all the same
const gcHalted = new Set();
function gcHalt(owner, yes){ if (yes === undefined) return gcHalted.has(owner); if (yes) gcHalted.add(owner); else gcHalted.delete(owner); }
/* Every write is bound to the account that started it (acctTicket: account generation + Bungie id, plus acctOwner).
   bungieAction checks it before every attempt (the first, each throttle retry, the plain body resend); a multi-step run
   takes one binding at its start (actBind) and checks it before each step (actLive). A sign out or another account in
   between = nothing more is sent (e.stale: the page reads the current account again). */
function actBind(){ return { t: acctTicket(), owner: acctOwnerNow(), bnet: mutIdentity() }; }
function actOk(b){ try { actLive(b); return true; } catch { return false; } }
function actLive(b){ if (!b || !b.bnet || !ticketLive(b.t) || acctOwnerNow() !== b.owner || mutIdentity() !== b.bnet){ const e = new Error('The signed-in account changed. Nothing more was sent.'); e.stale = true; throw e; } }
function modChangesOn(owner){ return gameChangesOn(owner); }
function gcAssert(owner){ if (!gameChangesOn(owner)){ const e = new Error(typeof auth === 'object' && auth.valid() && !mutIdentity() ? 'Sign in again to make changes: this sign-in does not name a Bungie account matching the loaded one. Nothing was sent.' : GC_OFF); e.readonly = true; throw e; } }
// html.gc-ro while signed in with the setting off: write controls are dimmed (theme.css); a click still reaches its
// handler, which refuses with GC_OFF
function syncGcClass(){ try { document.documentElement.classList.toggle('gc-ro', !!(typeof auth === 'object' && auth.valid()) && !gameChangesOn()); dispatchEvent(new Event('d2rc:gcstate')); } catch {} }
/* A page whose inventory cards are for reading only says so in its markup: <html data-cards="readonly"> (Loadouts,
   Studio, Armor Optimizer). The shared roll card then shows perks, mods, tuning and stats with no live editor, whatever
   the page's state holds. */
function cardsReadOnly(){ try { return document.documentElement.getAttribute('data-cards') === 'readonly'; } catch { return false; } }
const CARDS_RO_NOTE = 'Read only here. Change perks and mods in game, or from My Weapons, Vault, Characters or Armor Triage. Your build plan and the reviewed Apply stay on this page.';
function setGameChanges(owner, on, src, untold){
  if (!owner) throw new Error('Sign in first');
  if (!on) gcHalt(owner, true);   // first in this page's own memory: saving can fail
  const v = gcRead(), was = v.owners[owner], r = v.owners[owner] = { on: !!on, src: src || 'user', at: Date.now() };
  if (!on && untold) r.untold = untold;   // in the one write: never an off without its mark
  if (was && was.ask) r.ask = was.ask;
  try { localStorage.setItem(GC_KEY, JSON.stringify(v)); gcHalt(owner, false); } finally { applyGameChanges(owner, !!on); syncGcClass(); }
  try { dispatchEvent(new CustomEvent('d2rc:gamechanges', { detail: { owner, on: !!on } })); } catch {}
}
/* Migration (pre-merge review): applyPerks was one browser wide switch before this setting existed, and afterwards it is
   written for whichever account is signed in, so another account's value is never read as this account's choice. The
   value it had before the first migration is kept once (v.legacy.perks) and that is the only browser wide evidence used.
   An account with any earlier state keeps exactly the switches it had (src legacy: applyPerks from the snapshot, its own
   applyLoadouts / gameLoadouts untouched): nothing it had off is turned on. Only an account with no earlier state at all
   gets the default, read only (all off, src new; milestone 06, before it was on, src default: those records keep their
   value). An explicit choice of the player (src user) sets all three. */
function gcApply(owner, r){
  if (r.src === 'legacy' || r.src === 'kept-read-only') { try { localStorage.setItem('applyPerks', r.perks ? '1' : '0'); } catch {} }
  else applyGameChanges(owner, !!r.on);
}
// after an account is resolved (myAccount): record the account's setting once (migration), and make the switches follow it
// then and whenever the signed-in account changes (switched); a read only account is enforced on every read
function syncGameChanges(switched){
  const owner = acctOwnerNow(); if (!owner || !(typeof auth === 'object' && auth.valid())) return null;
  const v = gcRead(); let r = v.owners[owner];
  if (!v.legacy){ v.legacy = { perks: Object.keys(v.owners).length ? null : localStorage.getItem('applyPerks') }; }   // once, before any account migrates
  if (!r){
    const lp = v.legacy.perks, al = ownerFlag('applyLoadouts', owner), gl = ownerFlag('gameLoadouts', owner);
    if (lp == null && !al && !gl) r = { on: false, src: 'new' };
    else { const on = lp === '1' || al || gl; r = { on, src: on ? 'legacy' : 'kept-read-only', perks: lp === '1' }; }
    r.at = Date.now(); v.owners[owner] = r; localStorage.setItem(GC_KEY, JSON.stringify(v));
    gcApply(owner, r);
  } else {
    if (!v.legacy.set){ v.legacy.set = 1; localStorage.setItem(GC_KEY, JSON.stringify(v)); }
    if (switched || !r.on) gcApply(owner, r);
    if (!r.on) applyGameChanges(owner, false);   // read only: all three off on every read, whatever drifted
  }
  syncGcClass();
  return r;
}
addEventListener('storage', e => { if (e.key === GC_KEY){ const o = acctOwnerNow(), r = o ? gcRead().owners[o] : null; if (r && typeof auth === 'object' && auth.valid()) gcApply(o, r); } if (e.key === GC_KEY || e.key === 'auth' || e.key === 'acctOwner') syncGcClass(); });
addEventListener('d2rc:account', syncGcClass);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', syncGcClass); else syncGcClass();
/* The player's switch (milestone 06): account menu and equipment pages (shell.js), Settings on cloud builds (cloudui.js).
   All of them ask here, so every way to turn changes on has the same question and every way to turn them off has none.
   '' = signed out or no account yet, checking = not known (never on, never off), unavailable = this deployment sends no
   changes for anybody, on, off. */
function changesState(){
  try {
    if (!(typeof auth === 'object' && auth.valid()) || !acctOwnerNow()) return '';
    const cloud = window.D2RC_CLOUD; if (cloud && !cloud.session || changesUnknown()) return 'checking';
    if (cloud && !gameWritesEnabled()) return 'unavailable';
    return gameChangesOn() ? 'on' : 'off';
  } catch { return ''; }
}
let askingChanges = 0;   // 1: the question is open, 2: the server is asked
const turningOn = () => askingChanges === 2;
async function askChanges(on){
  const owner = acctOwnerNow(), was = changesState(); if (askingChanges && on || !owner || !(on ? ['on', 'off'] : ['on', 'off', 'checking', 'unavailable']).includes(was)) return false;   // off is never refused, also while changes are closed
  if (on){
    askingChanges = 1;
    try {
      const all = window.D2RC_CLOUD ? 'move items, equip them, lock and unlock them, and pull them from the Postmaster' : 'move items, equip them, lock and unlock them, pull them from the Postmaster, change free perks and mods, and apply loadouts';
      if (!await uiConfirm({ title: 'Turn on in-game changes?', ok: 'Turn on', cancel: 'Keep off', careful: true,
        body: 'The app can then change your real gear in Destiny: ' + all + '. It does so only when you ask it to, with a button or by dropping an item.\n\nThis is for this Destiny account only and stays on until you turn it off. Turning it off works at once, in every open tab; only a change already on its way can still finish.' })) return false;
    } finally { askingChanges = 0; }
    if (acctOwnerNow() !== owner || changesState() !== 'off'){ setStatus('Not turned on: the account or the setting changed meanwhile.', true); return false; }
  }
  const clear = () => { if (/^Not (turned on|confirmed)/.test(($('status') || {}).textContent || '')) setStatus(''); }; if (on) clear();   // an earlier try that failed
  let told, saved = true;   // told: cloud builds, what the server confirmed
  if (!on){ try { told = await setGameChanges(owner, false, 'user'); } catch { saved = false; } saved = saved && !gcHalt(owner); }
  else { askingChanges = 2; syncGcClass(); try { told = await setGameChanges(owner, true, 'user'); } catch { told = false; } finally { askingChanges = 0; syncGcClass(); } }
  if (acctOwnerNow() !== owner) return false;
  const now = changesState();
  if (on && now !== 'on'){ setStatus(now === 'off' ? 'Not turned on: the server did not confirm it. In-game changes stay off. Try again in a moment.' : 'Not confirmed by the server yet. Until your setting is known, nothing is sent.', true); return false; }
  if (!on && !saved && told !== true){ setStatus('Off in this tab only: this browser could not save it. Close the other tabs of this app, or turn changes off there too.', true); return true; }
  if (!on && told === false){ setStatus('Off in this browser: nothing new is sent from here. The server could not be told yet, so another device can still be on. The app keeps telling it while it is open.', true); return true; }
  clear(); toast(on ? 'In-game changes are on for this account' : 'In-game changes are off. Only a change already on its way can still finish.'); return true;
}
// Turned off here, and the server has not confirmed it (1: on its way, 2: it could not be told): off all the same, whatever an
// answer of the server says (cloudmode.js)
function gcUntold(owner, yes){
  const v = gcRead(), r = v.owners[owner]; if (yes === undefined) return (r && r.on === false && r.untold) || 0;
  if (r && (r.untold || 0) !== +yes){ if (yes) r.untold = +yes; else delete r.untold; try { localStorage.setItem(GC_KEY, JSON.stringify(v)); } catch {} }
}
// A request to turn it on is out, in whichever tab (id: this one, yes: out or answered). It can reach the server after an off that
// was confirmed, so an off is not settled before it is. Forgotten after 5 minutes: a tab can close without an answer
const GC_ASK = 300000;
function gcAsking(owner, id, yes){
  const v = gcRead(), r = v.owners[owner], now = Date.now(), live = {};
  if (r && r.ask && typeof r.ask === 'object') for (const k of Object.keys(r.ask)) if (now - r.ask[k] < GC_ASK && r.ask[k] <= now) live[k] = r.ask[k];
  if (id === undefined || !r) return Object.keys(live).length > 0;
  if (yes) live[id] = now; else delete live[id];
  if (Object.keys(live).length) r.ask = live; else delete r.ask;
  try { localStorage.setItem(GC_KEY, JSON.stringify(v)); } catch {}
}
async function switchOwner(owner){
  owner = String(owner || ''); if (!owner) return false;
  const was = ls.get('acctOwner') || '';
  if (was === owner) return false;
  // Everything that waits on storage comes first. If it stays silent the switch has not begun: both accounts' results are where
  // they were. After that nothing waits, so a switch is never left half done (a second try would then set aside empty results
  // over the good ones).
  // While this one waits, another tab can finish the same switch, or the player can sign out: what is on the page then is no
  // longer the results of `was`. Looked at after every wait, so one account's results are never set aside as another's.
  const who = () => (auth.get() || {}).bnetId || '', by = who();
  const gone = () => (ls.get('acctOwner') || '') !== was || who() !== by;
  const taken = () => { if (who() === by && ls.get('acctOwner') === owner) return true; throw staleAccount(); };   // done elsewhere: nothing left to do
  await storageReady();
  const back = await answered(cacheGet('acctStash:' + owner));
  if (gone()) return taken();
  if (was){
    const keep = {}; for (const k of ACCOUNT_KEYS){ const v = ls.get(k); if (v != null) keep[k] = v; }
    await storageReady();   // the save itself can't say that it ran out of time
    if (gone()) return taken();
    await answered(cacheSet('acctStash:' + was, { at: Date.now(), keep }));
    if (gone()) return taken();
    clearAccountData(false);
  }
  latSafe(() => latRestart());   // timing samples never cross an account change
  invSafe(() => InvModel.clear());   // pending changes belong to one account: deleted, never set aside
  if (back && back.keep) for (const [k, v] of Object.entries(back.keep)) if (ACCOUNT_KEYS.includes(k)) ls.set(k, v);
  ls.set('acctOwner', owner);
  return !!was;
}
/* Account generation: goes up on sign out and whenever the signed-in account (or Destiny membership) changes.
   A page takes a ticket when it starts reading (acctTicket) and checks it before it renders (ticketLive), so an
   answer that arrives after a sign out or a switch is dropped instead of drawn on the new account's screen. */
let acctGen = 0;
const STALE_ACCOUNT = 'The signed-in account changed while loading. Loading the current account...';
function acctTicket(){ const a = auth.get() || {}; return { gen: acctGen, bnet: a.bnetId || '' }; }
function ticketLive(t){
  if (!t || t.gen !== acctGen || !auth.valid()) return false;
  const b = (auth.get() || {}).bnetId || '';
  return !(t.bnet && b && t.bnet !== b);
}
function staleAccount(){ const e = new Error(STALE_ACCOUNT); e.stale = true; return e; }
/* Remove everything personal the page has drawn (sign out, or another account signed in). A page can provide
   clearPersonal(why) for its own data; otherwise its items and characters are emptied and render() runs again.
   stream.js drops its cached item rolls and postmaster contents on the 'd2rc:account' event. Nothing is deleted
   from storage here: switchOwner() puts the previous account's saved results away. */
function accountReset(why){
  acctGen++; acctFlight = null;
  if (typeof state === 'object' && state){
    state.acct = null; state.me = null;
    if (typeof clearPersonal === 'function'){ try { clearPersonal(why); } catch (e){ console.warn('clearPersonal', e); } }
    else {
      if (Array.isArray(state.items)) state.items = [];
      if (Array.isArray(state.chars)) state.chars = [];
      state.lastScan = 0;
      if (typeof render === 'function'){ try { render(); } catch (e){ console.warn('render after account reset', e); } }
    }
  }
  try { window.dispatchEvent(new CustomEvent('d2rc:account', { detail: { why } })); } catch {}
}
// sign out: forget the token and everything tied to this sign-in session (cached memberships, the picked account in memory)
function signOut(){
  const owner = ls.get('acctOwner') || '';
  auth.set(null); ls.set('authAuto', '');
  try { sessionStorage.removeItem('acctMe'); } catch {}
  accountReset('signout');
  invSafe(() => InvModel.clear());
  if (owner) putAwayAccount(owner);
}
/* Signed out, nothing personal stays readable in this browser's localStorage: the account's saved results (Activity
   stream history, verdicts, summaries, character picks) go to IndexedDB acctStash:<owner>, the same store a switch
   uses, and come back only when myAccount() resolves that same owner again (switchOwner). The keys are removed only
   after the copy is saved, so a failed save loses nothing (pages hide the history while signed out either way). */
async function putAwayAccount(owner){
  const keep = {}; for (const k of ACCOUNT_KEYS){ const v = ls.get(k); if (v != null) keep[k] = v; }
  try { await cacheSet('acctStash:' + owner, { at: Date.now(), keep }); if (!(await cacheGet('acctStash:' + owner))) return false; } catch { return false; }
  if ((auth.get() || {}).token) return false;   // signed in again meanwhile: switchOwner takes it from here
  clearAccountData(false);
  try { localStorage.removeItem('acctOwner'); } catch {}
  return true;
}
// Is the saved personal history in localStorage the signed-in account's own? Needs a token, a known owner, and the
// token's Bungie id (when Bungie sent one) to be that owner's. Until myAccount() has run, the answer is no.
function historyVisible(){
  const a = auth.get() || {}, owner = ls.get('acctOwner') || '';
  if (!a.token || !owner) return false;
  return !(a.bnetId && owner.split(':')[0] !== String(a.bnetId));
}
// another tab signed out or signed in as someone else: do the same here (a renewal of the same account changes nothing)
window.addEventListener('storage', e => {
  if (e.key !== 'auth' || typeof auth !== 'object') return;
  let was = null, now = null; try { was = JSON.parse(e.oldValue || 'null'); } catch {} try { now = JSON.parse(e.newValue || 'null'); } catch {}
  const wasTok = was && was.token, nowTok = now && now.token;
  if (wasTok && !nowTok){ accountReset('signout'); if (typeof updateAuthUi === 'function') updateAuthUi(); return; }
  // a new token is the same account only when both carry the same Bungie id (a renewal); anything else may be someone else
  if (nowTok && nowTok !== wasTok && !(was && now && was.bnetId && now.bnetId && String(was.bnetId) === String(now.bnetId))){
    accountReset('switch'); if (typeof updateAuthUi === 'function') updateAuthUi();
    if (typeof scan === 'function' && auth.valid()) setTimeout(() => scan(), 0);
  }
});
/* Read only identity chip (Bungie name and platform of the signed-in account), the same on every page that shows it. */
function accountChipHtml(fallbackName){
  const m = (typeof state === 'object' && state && state.me) || null;
  const esc2 = s => String(s).replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
  return '<span class="dot ok"></span>' + (m && m.name ? esc2(m.name) + (m.platform ? ' <span class="dim-lbl">' + esc2(m.platform) + '</span>' : '') : fallbackName ? esc2(fallbackName) : 'Your signed-in account');
}
// one account lookup at a time: pages that ask while one is running share its answer
let acctFlight = null;
function myAccount(){
  if (acctFlight) return acctFlight;
  const t = acctTicket();
  const p = acctFlight = resolveAccount(t).finally(() => { if (acctFlight === p) acctFlight = null; });
  return p;
}
async function resolveAccount(t){
  const me = await (window.myMemberships ? myMemberships(bungie) : bungie('/User/GetMembershipsForCurrentUser/'));
  if (!ticketLive(t)) throw staleAccount();
  const u = me.bungieNetUser || {};
  const a0 = auth.get() || {};
  const p = pickDestinyAccount(me);
  if (p.none) throw new Error('No Destiny account found on your signed-in Bungie account.');
  const m = p.acct || await chooseAccount(p.ask);
  if (!ticketLive(t)) throw staleAccount();
  const bnet = String(u.membershipId || a0.bnetId || '');
  const switched = await switchOwner(bnet + ':' + m.membershipId);
  if (switched){
    // a different account than the one this page last showed: nothing drawn for the previous one may stay
    acctGen++; t.gen = acctGen;
    if (typeof toast === 'function') toast('Different account than last time: its own saved results are loaded, the previous account\'s are put away.');
  }
  try { syncGameChanges(switched); } catch {}   // this account's Allow In-Game Changes (05H hotfix)
  const name = u.cachedBungieGlobalDisplayName ? u.cachedBungieGlobalDisplayName + (u.cachedBungieGlobalDisplayNameCode != null ? '#' + String(u.cachedBungieGlobalDisplayNameCode).padStart(4, '0') : '') : (u.uniqueName || m.bungieGlobalDisplayName || m.displayName || '');
  if (!ticketLive(t)) throw staleAccount();
  if (typeof state === 'object' && state) state.me = { name, bnetId: bnet, platform: PLATFORM[m.membershipType] || '', why: p.why || 'chosen', count: (me.destinyMemberships || []).length };
  return { membershipType: m.membershipType, membershipId: String(m.membershipId) };
}
async function getAccount(){
  if (state.acct) return state.acct;
  // myAccount() drops an answer for an account that signed out or changed while it was being looked up;
  // pages take their own ticket after this returns and check it once the profile arrives
  state.acct = await myAccount();
  return state.acct;
}
/* Start a page's first read once the page has finished parsing: stream.js (trackDrops, the Activity stream) loads
   after each page's own script, and a read answered from warm caches could otherwise finish before it exists. */
function afterLoad(fn){ if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => fn(), { once: true }); else fn(); }
/* The Public client sign-in (about one hour, no refresh token). This browser never holds a refresh token or a client
   secret (05I): persistent sign-in is a server side session on the cloud origin (worker/app), not browser storage. */
function saveTokens(j){
  const old = auth.get() || {};
  auth.set({ token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000, bnetId: j.membership_id || old.bnetId });
}
/* Legacy cleanup (05I): the removed optional sign-in worker kept Bungie's refresh token in localStorage auth. Any
   leftover is deleted on every page load; the access token and the account id are kept, so a current sign-in goes on. */
(function dropLegacyRefresh(){
  try {
    const a = JSON.parse(localStorage.getItem('auth') || 'null');
    if (a && typeof a === 'object' && ('refresh' in a || 'rexp' in a)){ delete a.refresh; delete a.rexp; localStorage.setItem('auth', JSON.stringify(a)); }
  } catch { /* unreadable storage: nothing to clean */ }
})();
async function exchangeCode(code){
  const r = await net('https://www.bungie.net/Platform/App/OAuth/Token/', 'Bungie sign-in token', { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-API-Key': ls.get('apiKey') || '' },
    body: 'grant_type=authorization_code&code=' + encodeURIComponent(code) + '&client_id=' + encodeURIComponent(ls.get('clientId') || '') });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) throw new Error('Bungie sign-in failed: ' + (j.error_description || j.error || ('HTTP ' + r.status)));
  saveTokens(j);
  return j;
}
function autoRenew(){
  if (ls.get('authAuto') !== '1' || location.protocol !== 'https:' || document.hidden) return false;
  if (/[?&]code=/.test(location.search)) return false;           // finishing a sign-in right now
  const a = auth.get(); if (!a || !a.token) return false;
  const expired = !auth.valid(), idle = Date.now() - lastInput > 60e3;
  if (!expired && !(a.exp - Date.now() < 4 * 60e3 && idle)) return false;   // renew early only when nobody is clicking
  if (state.scanning || window.d2rcApplying) return false;   // never leave the page while a reviewed apply is sending (Task 05E)
  let last = 0; try { last = +sessionStorage.getItem('renewAt') || 0; } catch {}
  if (Date.now() - last < 3 * 60e3) return false;
  const cid = ls.get('clientId'); if (!cid) return false;
  const st = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const page = (location.pathname.split('/').pop() || 'index.html') + (/^#[a-z]+$/.test(location.hash) ? location.hash : '');
  try { sessionStorage.setItem('renewAt', String(Date.now())); sessionStorage.setItem('oauthState', st); sessionStorage.setItem('returnTo', page); } catch {}
  setStatus('Renewing your Bungie sign-in...');
  location.href = 'https://www.bungie.net/en/OAuth/Authorize?client_id=' + encodeURIComponent(cid) + '&response_type=code&state=' + st;
  return true;
}

/* ---- In-game style Inventory section (Character and Vault pages) ----
   Every non-equippable storage area the profile holds, like the game's inventory screen: Engrams (per character),
   Consumables, Modifications and the rest. Bucket names and sizes come from DestinyInventoryBucketDefinition
   (cached); Bungie leaves some unnamed, those are named after what they hold. Pursuits, quests, the vault itself and
   the postmaster are left out (they have their own views). */
const INV_SKIP = new Set([138197802, 215593132, 1345459588, 1801258597,   // vault, postmaster, pursuits, quests
  1498876634, 2465295065, 953998645, 3448274439, 3551918588, 14239492, 20886954, 1585787867,   // weapon and armor slots
  4023194814, 3284755031, 4274335291, 2025709351, 284967655, 1506418338, 4292445962]);   // ghost, subclass, emblem, sparrow, ship, artifact, clan banner
const INV_NAME = { 375726501: 'Engrams', 1469714392: 'Consumables', 3313201758: 'Modifications' };
async function readInventory(p, charIds){
  const groups = new Map();
  const add = (it, owner) => {
    if (INV_SKIP.has(it.bucketHash)) return;
    const k = it.bucketHash + '|' + (owner || '');
    let g = groups.get(k); if (!g){ g = { h: it.bucketHash, owner, items: [] }; groups.set(k, g); }
    g.items.push(it);
  };
  for (const it of ((p.profileInventory || {}).data || {}).items || []) add(it, '');
  const inv = (p.characterInventories || {}).data || {};
  for (const cid of charIds || Object.keys(inv)) for (const it of (inv[cid] || {}).items || []) add(it, cid);
  let defs = {};
  try { defs = await entMany('DestinyInventoryBucketDefinition', [...new Set([...groups.values()].map(g => g.h))]); } catch {}
  const typeName = g => { const t = {}; for (const it of g.items){ const n = ((state.defs || {})[it.itemHash] || {}).t; if (n) t[n] = (t[n] || 0) + 1; } const top = Object.entries(t).sort((a, b) => b[1] - a[1])[0]; return top ? top[0] : ''; };
  const out = [];
  for (const g of groups.values()){
    const d = defs[g.h] || {};
    if (d.category === 3 || d.category === 0) continue;   // equippable slots and invisible buckets
    const name = INV_NAME[g.h] || (d.displayProperties || {}).name || typeName(g) || 'Other storage';
    out.push({ h: g.h, owner: g.owner, name, cap: d.itemCount || 0, items: g.items.map(it => { const x = (state.defs || {})[it.itemHash] || {}; return { h: it.itemHash, id: it.itemInstanceId || '', n: x.n || 'Item', i: x.i || '', q: it.quantity || 1, rar: x.tier || 0 }; }) });
  }
  const order = h => h === 375726501 ? 0 : h === 1469714392 ? 1 : h === 3313201758 ? 2 : 3;
  out.sort((a, b) => order(a.h) - order(b.h) || a.name.localeCompare(b.name));
  return out;
}
function inventoryHtml(sections, charName, extra){
  if (!sections || !sections.length) return '';
  const img = p => p ? 'https://www.bungie.net' + esc(p) : '';
  // 05L: every box can be reached by keyboard and tap. Instanced ones open the roll card, stacks the details popover
  const box = it => '<span class="inv-it r' + it.rar + '" tabindex="0" role="button" aria-label="' + esc(it.n + (it.q > 1 ? ', ' + it.q.toLocaleString() : '')) + '"' + (it.id ? ' data-roll="' + esc(it.id) + '" data-rh="' + it.h + '"' : ' data-inv="' + it.h + '" data-q="' + it.q + '"') + '>' +
    (it.i ? '<img decoding="async" loading="lazy" src="' + img(it.i) + '" alt="">' : '') + (it.q > 1 ? '<b>' + it.q.toLocaleString() + '</b>' : '') + '</span>';
  return '<div class="panel invpanel"><div class="cslot-lbl inv-title">Inventory' + (extra || '') + '</div><div class="invgrid">' + sections.map(s => {
    const used = s.items.length, full = s.cap && used >= s.cap, warn = s.cap && used / s.cap >= .85;
    const empties = s.cap && s.cap <= 21 ? Math.max(0, s.cap - used) : 0;
    return '<div class="invsec' + (full ? ' full' : warn ? ' warn' : '') + '"><div class="invhead"><span>' + esc(s.name) + (s.owner && charName ? ' <small>' + esc(charName(s.owner)) + '</small>' : '') + '</span><b>' + used + (s.cap ? '/' + s.cap : '') + '</b></div>' +
      '<div class="invrow">' + s.items.slice().sort((a, b) => b.rar - a.rar || b.q - a.q).map(box).join('') + '<span class="inv-it empty"></span>'.repeat(empties) + '</div></div>';
  }).join('') + '</div></div>';
}

/* ---- details of an inventory stack (05L): hover, keyboard focus or tap. Read only: name, type, Bungie's description,
   how many you hold and the stack size when the definition gives one. ✕, Escape or a click outside closes it. ---- */
const invPop = (() => {
  let box = null, at = null, pinned = false, t = null, seq = 0;
  const close = back => { clearTimeout(t); seq++; const a = at; if (box) box.remove(); box = null; at = null; pinned = false; if (back && a && a.isConnected){ quiet = true; a.focus(); quiet = false; } };
  let quiet = false;
  const place = () => { if (!box || !at) return; const r = at.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, W = document.documentElement.clientWidth;
    box.style.left = Math.max(8, Math.min(W - w - 8, r.left)) + 'px'; box.style.top = Math.max(8, r.bottom + 6 + h > innerHeight ? r.top - h - 6 : r.bottom + 6) + 'px'; };
  async function open(el, pin){
    if (el === at){ pinned = pinned || pin; return; }
    close(); at = el; pinned = pin; const my = ++seq, h = +el.dataset.inv, q = +el.dataset.q || 1, d = (state.defs || {})[h] || {};
    box = document.createElement('div'); box.className = 'invpop'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Details of ' + (d.n || 'this item'));
    const draw = (def, err) => { const dp = (def || {}).displayProperties || {}, max = ((def || {}).inventory || {}).maxStackSize, name = d.n || dp.name || 'Unknown item';
      const ic = String(d.i || dp.icon || '');
      box.innerHTML = '<div class="invpop-h">' + (ic.charAt(0) === '/' ? '<img src="https://www.bungie.net' + esc(ic) + '" alt="">' : '') + '<div><b>' + esc(name) + '</b><span>' + esc(d.t || (def || {}).itemTypeDisplayName || 'Type unknown') + '</span></div><button type="button" class="ghost invpop-x" aria-label="Close details">✕</button></div>' +
        '<p>' + (def === undefined ? 'Loading the description…' : err || !def ? 'Description unavailable right now.' : esc(dp.description || (def || {}).flavorText || 'Bungie gives no description for this item.')) + '</p>' +
        '<dl><dt>In this stack</dt><dd>' + q.toLocaleString() + '</dd>' + (max > 1 ? '<dt>Stack holds</dt><dd>' + max.toLocaleString() + '</dd>' : '') + '<dt>Where to use</dt><dd class="invpop-use">' + esc(useWhereText(h)) + '</dd></dl><div class="invpop-ro">View only. Nothing changes in game from here.</div>';
      place(); };
    document.body.appendChild(box); draw(undefined);
    let def = null; try { def = await ent('DestinyInventoryItemDefinition', h); } catch {}
    if (my === seq && box) draw(def, !def);
  }
  const itemOf = e => e.target && e.target.closest ? e.target.closest('[data-inv]') : null;
  const inside = n => box && n && box.contains(n);
  const leave = () => { clearTimeout(t); if (!pinned) t = setTimeout(() => close(), 300); };
  document.addEventListener('mouseover', e => { const el = itemOf(e); if (el){ clearTimeout(t); if (!pinned) t = setTimeout(() => open(el, false), 140); } else if (inside(e.target)) clearTimeout(t); });
  document.addEventListener('mouseout', e => { if ((itemOf(e) || inside(e.target)) && !inside(e.relatedTarget) && !(at && at.contains(e.relatedTarget))) leave(); });
  document.addEventListener('focusin', e => { const el = itemOf(e); if (el && !quiet) open(el, false); else if (box && !inside(e.target) && e.target !== at) close(); });
  document.addEventListener('click', e => { const el = itemOf(e);
    if (el){ if (el.closest('summary')) e.preventDefault(); open(el, true); return; }
    if (e.target.closest && e.target.closest('.invpop-x')){ close(true); return; }
    if (box && !inside(e.target)) close(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && box){ close(true); return; }
    const el = e.target && e.target.matches && e.target.matches('.inv-it[tabindex], .vcur[tabindex]') ? e.target : null;
    if (el && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); el.click(); } });
  addEventListener('scroll', () => { if (at && !at.isConnected) close(); else place(); }, true);
  addEventListener('d2rc:account', () => close());
  return { close };
})();

/* ---- Vault space, currencies and slot counts (Vault and Characters pages) ----
   One counting rule everywhere: a slot is one stack in a bucket (what Bungie's capacity counts), so the Vault holds
   "used/cap slots"; items shown in a grid are instanced items, and a stack's quantity is never a slot count.
   state.space = [{h, name, used, cap, holds}], state.vmoney = currencies above 0, state.vslots = the vault bucket. */
const VAULT_LABEL = { 138197802: 'Vault', 1469714392: 'Consumables', 3313201758: 'Modifications' };
// still(): false when a later read or another account has taken over meanwhile; then this one leaves the page's numbers alone
async function readSpace(p, still){
  const used = {}, held = {}, stacks = {};
  for (const it of ((p.profileInventory || {}).data || {}).items || []){ used[it.bucketHash] = (used[it.bucketHash] || 0) + 1; (held[it.bucketHash] = held[it.bucketHash] || []).push(it.itemHash); (stacks[it.bucketHash] = stacks[it.bucketHash] || []).push({ h: it.itemHash, q: it.quantity || 1 }); }
  // Bungie leaves some profile buckets unnamed: name them after what they hold (most common item type) and list the items on hover
  const nameFromItems = h => { const types = {}; for (const ih of held[h] || []){ const t = ((state.defs || {})[ih] || {}).t; if (t) types[t] = (types[t] || 0) + 1; }
    const top = Object.entries(types).sort((a, b) => b[1] - a[1])[0]; return top ? top[0] + (Object.keys(types).length > 1 ? ' and more' : '') : ''; };
  const itemsIn = h => [...new Set((held[h] || []).map(ih => ((state.defs || {})[ih] || {}).n).filter(Boolean))].slice(0, 12).join(', ');
  const hashes = Object.keys(used).map(Number);
  let defs = {};
  try { defs = await entMany('DestinyInventoryBucketDefinition', hashes); } catch {}
  if (still && !still()) return;
  state.space = hashes.map(h => { const d = defs[h] || {}; return { h, name: VAULT_LABEL[h] || (d.displayProperties || {}).name || nameFromItems(h) || 'Other storage', used: used[h], cap: d.itemCount || 0, holds: itemsIn(h), stacks: stacks[h] || [],
    // 05L: a category holding only currencies uses every slot by design; that is not "Full"
    currency: !!(held[h] || []).length && held[h].every(ih => ((state.defs || {})[ih] || {}).it === 1) }; })
    .filter(b => b.cap > 1 || VAULT_LABEL[b.h])
    .sort((a, b) => (a.h === 138197802 ? -1 : b.h === 138197802 ? 1 : b.used - a.used));
  state.spaceAt = Date.now();
  const vb = state.space.find(b => b.h === 138197802);
  state.vslots = { used: used[138197802] || 0, cap: vb ? vb.cap : 0 };
  state.vmoney = (((p.profileCurrencies || {}).data || {}).items || []).map(c => { const d = state.defs[c.itemHash] || {}; return { h: c.itemHash, n: d.n || 'Currency', i: d.i || '', q: c.quantity || 0 }; })
    .filter(c => c.q > 0);
}
/* 05L: one wording for a capacity meter. A category of currencies uses every slot by design (one per currency), so it is
   "slots occupied", never a red "Full". For everything else a full category matters (new items go to the postmaster). */
function capWord(b){
  const free = b.cap ? b.cap - b.used : null;
  if (b.currency) return { txt: 'slots occupied', lvl: '', full: false, near: false, free };
  if (!b.cap) return { txt: '', lvl: '', full: false, near: false, free };
  const full = b.used >= b.cap, near = !full && b.used / b.cap >= .85;
  return { txt: full ? 'Full' : near ? 'Almost full' : free.toLocaleString() + ' free', lvl: full ? 'full' : near ? 'warn' : '', full, near, free };
}
/* Where a currency or material is used: only what Bungie's own vendor data says. vendors.html saves, per vendor, the
   currencies its sales cost (vendSales field c). Nothing is guessed: no read = unknown, a read with no match says so. */
function useWhere(h){
  let v = null; try { v = JSON.parse(ls.get('vendSales') || 'null'); } catch {}
  const list = v && Array.isArray(v.vendors) ? v.vendors : null;
  if (!list || !list.some(x => Array.isArray(x.c))) return { known: false };
  const now = Date.now();
  return { known: true, at: v.at || 0, vendors: [...new Set(list.filter(x => (!x.due || Date.parse(x.due) > now) && (x.c || []).includes(Number(h))).map(x => x.n))] };
}
function useWhereText(h){
  const u = useWhere(h);
  if (!u.known) return 'Not checked yet. Open Vendors & Xûr once to read which vendors take it.';
  const when = u.at ? ' (vendor read from ' + new Date(u.at).toLocaleDateString([], { month: 'short', day: 'numeric' }) + ')' : '';
  return u.vendors.length ? 'Spent at ' + u.vendors.slice(0, 8).join(', ') + (u.vendors.length > 8 ? ' and ' + (u.vendors.length - 8) + ' more' : '') + when : 'No vendor in your last vendor read takes it' + when;
}
// a currency in the money strip: opens the same details as an inventory stack (name, Bungie's description, where to use)
const currencyChip = (c, withName) => '<span class="vcur" tabindex="0" role="button" data-inv="' + c.h + '" data-q="' + c.q + '" aria-label="' + esc(c.n + ', ' + c.q.toLocaleString() + '. Details') + '" title="' + esc(c.n + ': select for details') + '">' +
  (c.i ? '<img decoding="async" src="' + img(c.i) + '" alt="" onerror="this.remove()">' : '') + '<b>' + c.q.toLocaleString() + '</b>' + (withName ? '<span class="dim-lbl">' + esc(c.n) + '</span>' : '') + '</span>';
function spaceHtml(){
  const sp = state.space || [], money = state.vmoney || [];
  if (!sp.length && !money.length) return '';
  const meter = b => { const pct = b.cap ? Math.min(100, Math.round(b.used / b.cap * 100)) : 0, w = capWord(b);
    return '<div class="vcap ' + w.lvl + '" role="button" tabindex="0" aria-haspopup="dialog" data-capdetail="' + b.h + '" aria-label="' + esc(b.name + ': ' + b.used + (b.cap ? ' of ' + b.cap : '') + ' slots occupied. Details') + '" title="' + esc(b.name + ': ' + b.used + (b.cap ? ' of ' + b.cap + ' slots occupied' + (b.currency ? '' : ', ' + w.free + ' free') : ' slots occupied') + (b.holds ? '\nHolds: ' + b.holds : '') + (b.cap && w.full ? '\nFull: new items of this kind go to your postmaster until you use or delete one.' : '')) + '"><div class="vcap-top"><span>' + esc(b.name) + '</span><b>' + b.used.toLocaleString() + (b.cap ? '<span class="dim-lbl">/' + b.cap.toLocaleString() + '</span>' : '') + '</b></div>' +
      (b.currency ? '<div class="vfree">' + (b.cap ? b.used.toLocaleString() + '/' + b.cap.toLocaleString() + ' ' : '') + w.txt + '</div>' : b.cap ? '<div class="vbar"><i style="width:' + pct + '%"></i></div><div class="vfree">' + w.txt + '</div>' : '') + '<div class="vcap-d">Details</div></div>'; };
  return '<div class="panel vspace">' + (money.length ? '<div class="vmoney">' + money.map(c => currencyChip(c, true)).join('') + '<span class="dim-lbl vmoney-h">Select a currency or a meter for details</span></div>' : '') +
    (sp.length ? '<div class="vcaps">' + sp.map(meter).join('') + '</div>' : '') + '</div>';
}

// "1,049/1,300 slots" (or "1,049 slots" before the bucket size is known): the same number as the Vault capacity bar
function vaultSlots(){ const v = state.vslots; return v ? v.used.toLocaleString() + (v.cap ? '/' + v.cap.toLocaleString() : '') + ' slots' : ''; }

/* Images that fail to load (an icon Bungie moved, offline, a blocked request): one neutral placeholder on every page
   instead of a broken image icon. Images with their own onerror (pages that hide them on purpose) are left alone. */
const IMG_FALLBACK = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="6" fill="#1E2228"/><circle cx="24" cy="24" r="11" fill="none" stroke="#687384" stroke-width="2"/><path d="M24 9v8M24 31v8M9 24h8M31 24h8" stroke="#687384" stroke-width="2"/></svg>');
document.addEventListener('error', e => {
  const im = e.target;
  if (!im || im.tagName !== 'IMG' || im.hasAttribute('onerror') || im.classList.contains('imgfail')) return;
  im.classList.add('imgfail'); im.dataset.failed = im.getAttribute('src') || ''; im.src = IMG_FALLBACK;
  if (!im.alt) im.alt = 'Image unavailable';
}, true);

/* Installable app: register the service worker (https only, never inside the hidden labeler frames). */
if ('serviceWorker' in navigator && location.protocol === 'https:' && window === window.top){
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js?v=__BUILD__').catch(e => console.warn('service worker', e)); });
}

/* ---- roll intelligence (published by .github/workflows/roll-intelligence-sync.yml, see docs/roll-intelligence-pipeline.md) ----
   Shared by the Weapons page (Settings dashboard, Why panel) and the Tower (community picks on vendor weapons). */
const INTEL_REPO = 'vleejr-lgtm/d2-roll-check';
async function intelGet(name, ownFirst){
  const raw = 'https://raw.githubusercontent.com/' + INTEL_REPO + '/intel-data/intel/';
  const own = /^https?:$/.test(location.protocol) ? new URL('intel/', location.href).href : '';
  const cfg = (window.D2RC_CONFIG || {}).intelBase || '';
  for (const b of [cfg, ...(ownFirst ? [own, raw] : [raw, own])].filter(Boolean)){
    try { const r = await fetch(b + name, { cache: 'no-cache' }); if (r.ok) return await r.json(); } catch {}
  }
  return null;
}
/* 05J: the one rule for how fresh the published roll data is. The data is rebuilt every 6 hours (a source being reachable is a different
   question: per source health). Same numbers as tools/ops/ops.js (syncLateH 9, syncStaleH 24) and the Command Operations console;
   tests/e2e_freshness.py keeps the three equal. */
const SYNC_LATE_H = 9, SYNC_STALE_H = 24;
function syncFreshness(lastSuccess, now){
  const t = lastSuccess ? Date.parse(lastSuccess) : NaN;
  if (isNaN(t)) return { known: false, level: 'warn', label: 'Not checked yet', hours: null };
  const h = ((now || Date.now()) - t) / 36e5;
  return h <= SYNC_LATE_H ? { known: true, level: 'good', label: 'Up to date', hours: h }
    : h <= SYNC_STALE_H ? { known: true, level: 'warn', label: 'Behind schedule', hours: h }
    : { known: true, level: 'bad', label: 'Out of date', hours: h };
}
function applyIntel(doc){ if (!doc || !window.RollEngine || !RollEngine.setIntel) return; RollEngine.setIntel(doc); if (doc.trust) RollEngine.setTrust(doc.trust); }
async function loadIntel(force){
  let c = null; try { c = await cacheGet('intel'); } catch {}
  if (!force && c && Date.now() - c.at < 30 * 60e3){ applyIntel(c.doc); return c; }
  const latest = await intelGet('latest.json');
  const good = latest && /^v\/\d{8}-\d{4}-[0-9a-f]{6}\/intel\.json$/.test(latest.file || '');
  if (!good){ if (c) applyIntel(c.doc); return c; }
  const doc = c && c.doc && c.doc.version === latest.version ? c.doc : await intelGet(latest.file, true);
  if (!doc || doc.schema !== 1 || !doc.w || doc.version !== latest.version){ if (c) applyIntel(c.doc); return c; }
  // a published snapshot whose weapon or pick counts fell by half or more is not used: the last good one stays
  const pc = c && c.doc && c.doc.counts, nc = doc.counts || {};
  if (pc && ((pc.weapons > 50 && (nc.weapons || 0) < pc.weapons * 0.5) || (pc.recs > 100 && (nc.recs || 0) < pc.recs * 0.5))){ c.suspicious = 'counts fell from ' + pc.weapons + ' weapons / ' + pc.recs + ' picks to ' + (nc.weapons || 0) + ' / ' + (nc.recs || 0); applyIntel(c.doc); return c; }
  c = { at: Date.now(), latest, doc };
  try { await cacheSet('intel', c); } catch {}
  applyIntel(doc);
  return c;
}

/* ---- Lost sector daily rotation (Today and Home share one answer) ----
 One Expert/Master lost sector a day at the 17:00 UTC reset. Bungie lists it only for a character that cleared it, so the
 day is otherwise projected from this fixed published cycle, re-anchored (lsAnchor) whenever Bungie shows the real one. */
const LS_CYCLE = [
  { n: 'Gilded Precept',      dest: 'Neomuna',        champs: ['Barrier', 'Unstoppable'], shields: ['Void', 'Solar'] },
  { n: 'Thrilladrome',        dest: 'Neomuna',        champs: ['Barrier', 'Overload'],    shields: [] },
  { n: 'The Broken Deep',     dest: 'The Pale Heart', champs: [],                         shields: [] },
  { n: 'The Blooming Deep',   dest: 'The Pale Heart', champs: ['Overload', 'Unstoppable'], shields: [] },
  { n: 'Bunker E15',          dest: 'Europa',         champs: ['Overload', 'Barrier'],    shields: ['Void'] },
  { n: 'Perdition',           dest: 'Europa',         champs: [],                         shields: [] },
  { n: 'Veles Labyrinth',     dest: 'Cosmodrome',     champs: ['Barrier', 'Unstoppable'], shields: ['Arc', 'Solar'] },
  { n: 'Exodus Garden 2A',    dest: 'Cosmodrome',     champs: ['Overload', 'Barrier'],    shields: ['Void'] },
  { n: "Aphelion's Rest",     dest: 'Dreaming City',  champs: ['Overload', 'Unstoppable'], shields: ['Void'] },
  { n: 'Chamber of Starlight', dest: 'Dreaming City', champs: ['Overload', 'Unstoppable'], shields: ['Void', 'Solar'] },
  { n: 'Hydroponics Delta',   dest: 'Neomuna',        champs: ['Barrier', 'Unstoppable'], shields: [] },
];
const LS_DEFAULT_ANCHOR = { day: Date.UTC(2025, 6, 6, 17), name: 'Veles Labyrinth', src: 'schedule' };
const lsKey = n => String(n || '').toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9]/g, '');
const lsIdx = n => LS_CYCLE.findIndex(x => lsKey(x.n) === lsKey(n));
function lsAnchor(){ try { const a = JSON.parse(ls.get('lsAnchor') || 'null'); if (a && lsIdx(a.name) >= 0) return a; } catch {} return LS_DEFAULT_ANCHOR; }
// rotation entry for the reset that starts at `resetMs`
function lsProject(resetMs){ const a = lsAnchor(), d = Math.round((resetMs - a.day) / 864e5); return LS_CYCLE[(((lsIdx(a.name) + d) % LS_CYCLE.length) + LS_CYCLE.length) % LS_CYCLE.length]; }
// today's lost sector as known without any request: seen on this account today, else the projection
function lsNow(){
  const d = new Date(), r = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 17), reset = r <= d.getTime() ? r : r - 864e5;
  try { const c = JSON.parse(ls.get('lsToday') || 'null'); if (c && c.day === reset && c.list && c.list.length) return { names: c.list.map(g => g.name), projected: false }; } catch {}
  return { names: [lsProject(reset).n], projected: true };
}

// Phase 0: time the five ways an item changes. Same arguments, same promise; a leg of a larger move is not counted twice.
latSafe(() => { setLock = latWrap(a => a[1] ? 'lock' : 'unlock', setLock); });
latSafe(() => { equipItem = latWrap('equip', equipItem); });
latSafe(() => { transfer = latWrap('transfer', transfer, 3); });
latSafe(() => { pullFromPostmaster = latWrap('pull', pullFromPostmaster, 1); });
latSafe(() => { pullTo = latWrap('move', pullTo); });
latSafe(() => window.addEventListener('d2rc:account', () => latRestart()));
