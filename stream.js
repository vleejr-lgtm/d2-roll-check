/* Activity stream, shared by the Weapons, Armor and Vendors pages.
   Every refresh reads the whole profile, so this tracks weapons AND armor no matter which page is open.
   The page that loads this file provides: PAGE, streamInfo, streamOpen, byId, runAction, pullTo, setLock,
   selChar, setStatus, isGoneError, ent, state, ls, esc, toast, $, auth, bungieAction, scan (and optionally render).
   It also adds the Postmaster button and panel to every page. */
(function(){
  const PM = 215593132;   // Lost Items (postmaster)
  const ARMOR_BUCKETS = new Set([3448274439, 3551918588, 14239492, 20886954, 1585787867]);
  const KINDS = ['weapons', 'armor'];
  const KNAME = { weapons: 'weapons', armor: 'armor' };
  const PAGEOF = { weapons: 'index.html', armor: 'armor.html' };
  const PTITLE = { weapons: 'Weapons', armor: 'Armor' };
  const CLS = ['Titan', 'Hunter', 'Warlock'];

  function load(){ try { return JSON.parse(ls.get('stream') || '[]'); } catch { return []; } }
  function save(a){ ls.set('stream', JSON.stringify(a.slice(0, 200))); }
  function push(evs){ if (!evs.length || !mine()) return; save(evs.concat(load())); renderStream(); }
  // the history in localStorage is personal: shown and added to only for the signed-in account it belongs to (core.js)
  const mine = () => typeof historyVisible !== 'function' || historyVisible();

  /* ---- Transaction cards (05M Phase 1 acceptance, owner approval Dec 21 2026) ----
     One shared card for the four allowlisted live operations (transfer, equip, lock/unlock, postmaster
     pull), reusing the existing Activity stream array (localStorage `stream`, already account-scoped by
     `mine()`/`historyVisible()` and cleared on sign-out/account switch exactly like a drop entry -- no new
     isolation mechanism). A card is identified by its own txnId (not the write's opId, which core.js's
     write functions already own for duplicate-write protection -- this never touches that): `txnCard(null,
     patch)` creates one and returns its id; `txnCard(id, patch)` updates the existing one in place, so a
     multi-step move (character to character, two TransferItem calls) can share one card across both legs
     instead of showing two. This file only renders and updates state a write already reached on its own;
     it never sends a request, a retry, or a second verification of its own. */
  let txnSeq = 0;
  // an id is given only to UPDATE an existing card -- never to recreate one (source review finding, Dec 21
  // 2026): a late update (core.js's confirmWrite runs in the background, after its caller already returned)
  // can arrive after the card it meant to update is gone -- dismissed, or wiped by an account switch's own
  // ACCOUNT_KEYS clear. Resurrecting it from a bare status patch would show a card with no real history
  // (and, worse, under whatever account happens to be signed in when the late update lands) instead of
  // just doing nothing, which is what a card that no longer exists should do. core.js's own actBind()/
  // actOk() binding (threaded into confirmWrite) is the first line of defense -- it stops a late update
  // before it ever reaches here once the account has changed; this is the second: even an on-time update
  // for an id this account's own stream no longer holds is never treated as a creation.
  const TXN_FINAL = new Set(['verified', 'rejected', 'failed', 'notsent', 'partial', 'replaced', 'shown']);   // accepted and unknown stay open: a later answer can still say more
  function txnCard(id, patch){
    if (!mine()) return id;
    const all = load();
    if (id){
      const i = all.findIndex(e => e.kind === 'txn' && e.txnId === id);
      if (i >= 0){
        // verified is final: a slower read that lagged behind never takes it back
        if (all[i].status === 'verified' && patch.status && patch.status !== 'verified') return id;
        if (patch.status === 'verified' && !patch.verifiedAt) patch = Object.assign({}, patch, { verifiedAt: Date.now() });
        all[i] = Object.assign({}, all[i], patch); save(all); renderStream(); renderTxnFloat();
        if (patch.status === 'verified') setTimeout(renderTxnFloat, 5200);   // floating card only; the Activity record is untouched
      }
      return id;
    }
    const txnId = 'txn' + Date.now() + '-' + (++txnSeq);
    all.unshift(Object.assign({ t: Date.now(), kind: 'txn', txnId, status: 'pending' }, patch));
    save(all); renderStream(); renderTxnFloat(); return txnId;
  }
  function txnDismiss(txnId){
    const all = load(); if (all.some(e => e.kind === 'txn' && e.txnId === txnId && e.status === 'pending')) keepStop(txnId);   // taken away by the player: not to be put back and sent
    save(all.filter(e => !(e.kind === 'txn' && e.txnId === txnId))); renderStream(); renderTxnFloat();
  }
  // core.js's reconcileTxns() -- riding on every ordinary GET read, never a request of its own -- needs every
  // still-open card's exact expected Bungie body to check it against a later read. Only non-final cards for
  // this account; `final` marks one already settled so a stale sweep can skip past it without re-deriving
  // the set (05M Phase 1 correction: the Choir of One staging finding, Dec 21 2026).
  function txnPending(){
    if (!mine()) return [];
    // superseded: only on cards saved before Dec 23 2026; an accepted later change now marks the card itself Replaced
    return load().filter(e => e.kind === 'txn').map(e => ({
      txnId: e.txnId, t: e.t, itemId: String(e.itemId || (e.body && e.body.itemId) || ''), bungieOp: e.bungieOp, body: e.body, hash: e.hash,
      sentAt: e.sentAt, mint: e.mint, ev: e.ev, n: e.n, status: e.status, shown: e.shown, final: !!e.superseded || TXN_FINAL.has(e.status)
    }));
  }
  window.txnPending = txnPending;
  // The player's Cancel on a change that is still waiting (core.js settleWait); nothing has been sent for it. Kept on the
  // card, so any tab can cancel, and under a key of its own: every tab saves the whole list, and one with an older copy can
  // save over a card (issue 226). A card that is only gone like that is put back, with its Cancel, and the change goes on.
  // A card the player dismissed counts as cancelled, and so does every change older than a Clear of the Activity list (also
  // one that tab's older copy of the list did not hold); so does one that cannot be put back (another account, full storage).
  // One that never could be saved does not.
  const txnStopped = new Set(), txnThere = new Map(), STOP = 'txnStop:';
  const txnOwner = () => { try { return localStorage.getItem('acctOwner') || ''; } catch { return ''; } };
  const stopKept = id => { try { return localStorage.getItem(STOP + id) !== null; } catch { return false; } };
  function keepStop(id){
    txnStopped.add(id);
    try {
      for (let n = localStorage.length - 1; n >= 0; n--){ const k = localStorage.key(n); if (k && k.startsWith(STOP) && !(Date.now() - localStorage.getItem(k) < 3600000)) localStorage.removeItem(k); }
      localStorage.setItem(STOP + id, String(Date.now()));
    } catch { /* full storage: this tab still knows, and the card says it */ }
  }
  const clearedSince = t => { try { return Number(localStorage.getItem(STOP + 'all')) >= t; } catch { return false; } };
  window.txnCancelled = id => {
    if (!id) return false; if (txnStopped.has(id) || stopKept(id)) return true;
    const all = load(), e = all.find(x => x.kind === 'txn' && x.txnId === id);
    if (e){ txnThere.set(id, { owner: txnOwner(), card: e }); return !!e.stop || clearedSince(e.t); }
    const was = txnThere.get(id); if (!was) return false; if (clearedSince(was.card.t)) return true;
    if (!mine() || was.owner !== txnOwner()) return true;
    try { save([was.card].concat(all)); } catch { return true; }
    if (!load().some(x => x.txnId === id)) return true;   // nobody could stop this change any more
    renderStream(); renderTxnFloat(); return false;
  };
  const txnStop = id => { keepStop(id); txnCard(id, { stop: 1 }); };
  const txnCleared = () => keepStop('all');
  const TXN_OP = { transfer: 'Move', lock: 'Lock', unlock: 'Unlock', pull: 'Postmaster pull', equip: 'Equip' };
  // accepted: Bungie's own write call answered success, nothing more. verified: a later complete answer proved the change
  // (core.js reconcileTxns). shown: an unknown outcome whose state Bungie shows now, which is not proof that this request
  // did it. A card never claims a stronger one (05M acceptance corrections, owner Dec 21 and Dec 23 2026).
  // txnState: [label, badge color, text]. unconfirmed and verifying are only on cards saved before Dec 23 2026.
  const TXN_LATE = 180000;
  const TXN_HELD = 'The item is held: refresh, then Review.';
  const ago = ms => { const s = Math.max(1, Math.round(ms / 1000)); return s < 120 ? s + ' s' : Math.round(s / 60) + ' min'; };
  function txnState(e){
    const held = () => { try { return typeof txnHeld === 'function' && txnHeld(e); } catch { return false; } };
    // waiting for Bungie to show the item's last move (core.js settleItem): nothing has been sent yet
    if (e.status === 'pending' && e.stop && !held() && Date.now() - e.t < TXN_LATE) return ['Cancelling…', 'quiet', ''];
    if (e.status === 'pending' && e.wait && !held()) return Date.now() - e.t >= TXN_LATE ? ['Not sent', 'warn', 'The page was closed while this was waiting. Nothing was sent.']
      : e.wait === 2 ? ['Checking your settings', 'quiet', 'The app is asking whether in-game changes are still on. The change goes on once that is known, or not at all.']
      : ['Waiting for Bungie', 'quiet', 'Bungie still shows where this item was before its last move. The change is sent as soon as it shows the new place, or not at all.'];
    // the page was closed while it was being sent: nobody will finish this card, and what happened is not known
    if (e.status === 'pending' && (held() || Date.now() - e.t >= TXN_LATE)) e = Object.assign({}, e, { status: 'unknown', bungieOp: 1 });
    if (e.status === 'accepted' && e.ev){
      if (e.note) return ['Accepted', 'quiet', e.note];   // seen somewhere else
      if (e.body && String(e.body.itemId || '0') === '0') return ['Accepted', 'quiet', 'Bungie accepted this. Stacked items look alike, so its inventory cannot prove it. Check in game.'];
      if (!e.shown && Date.now() - (e.sentAt || e.t) >= TXN_LATE) return ['Accepted, not shown yet', 'amber', 'Check in game, then refresh.'];
      return ['Accepted', 'quiet', e.ev === 'new' ? 'Bungie accepted this. Waiting for its inventory to show it.'
        : e.ev === 'repeat' ? 'Bungie accepted this. It was in this state recently, so an older answer would look the same.'
        : e.ev === 'slot' ? 'Bungie accepted this. An in-game loadout was equipped recently and may have moved it too, so a later answer cannot prove it.'
        : 'Bungie accepted this. There was no earlier answer to compare with, so a later one cannot prove it.'];
    }
    if (e.status === 'verified') return ['Verified', 'good', e.sentAt && e.verifiedAt ? 'Bungie’s inventory showed it after ' + ago(e.verifiedAt - e.sentAt) + '.' : ''];
    if (e.status === 'replaced') return ['Replaced', 'quiet', 'Bungie accepted this. A later change replaced it before it could be checked.'];
    // the note is kept when the open outcome is not this item's own whole change (part of a move, or making room for it)
    if (e.status === 'unknown') return ['Outcome unknown', 'amber', (e.bungieOp && !/^Partly done/.test(e.note || '') ? 'It may or may not have happened. It was not sent again.' : e.note || '') + ' ' + (held() ? TXN_HELD : 'Check in game.')];
    if (e.status === 'shown') return ['Shown by Bungie', 'quiet', 'Bungie shows this state now. That does not prove this request did it.' + (held() ? ' The item is still held: use Review.' : '')];
    if (['accepted', 'verifying', 'unconfirmed'].includes(e.status)) return ['Not confirmed', 'quiet', e.note || 'Saved before an update of this app, which no longer checks it. Check in game.'];
    const old = { pending: ['Sending…', 'quiet'], rejected: ['Rejected', 'bad'], failed: ['Could not send', 'bad'], notsent: ['Not sent', 'warn'], partial: ['Partly done', 'warn'] }[e.status] || ['…', 'warn'];
    return [old[0], old[1], e.status === 'pending' ? '' : e.note || ''];
  }
  function txnHtml(e){
    const [label, cls, text] = txnState(e);
    const img = e.icon ? '<img decoding="async" src="' + esc('https://www.bungie.net' + e.icon) + '" alt="">' : '<span class="sev-noicon"></span>';
    const err = ['rejected', 'failed', 'notsent', 'partial'].includes(e.status);
    return '<div class="sev txn txn-' + esc(e.status) + (cls === 'amber' ? ' txn-late' : '') + '">' + img +
      '<div class="sb-body"><div class="sb-top"><b>' + esc(e.name || 'Item') + '</b><span class="sb txn-badge txn-' + esc(cls) + '">' + esc(label) + '</span></div>' +
      '<div class="dim-lbl">' + esc(TXN_OP[e.op] || e.op || '') + (e.from ? ' from ' + esc(e.from) : '') + (e.to ? ' to ' + esc(e.to) : '') + '</div>' +
      (text ? '<div class="dim-lbl' + (err ? ' err' : '') + '">' + esc(text) + '</div>' : '') +
      '<div class="sloc">' + (cls !== 'quiet' || e.status !== 'pending' ? '<button class="ghost" data-txndismiss="' + esc(e.txnId) + '">Dismiss</button>' : e.wait && !e.stop ? '<button class="ghost" data-txncancel="' + esc(e.txnId) + '">Cancel</button>' : '') + '<span class="sw">' + timeAgo(e.t) + '</span></div></div></div>';
  }
  // Any overlay the player is actively using -- item details, Transfer/Import/Export/Apply dialogs, a
  // uiConfirm() confirmation, the Postmaster drawer, the Activity drawer itself, or the mobile nav drawer --
  // takes priority over a floating card that could sit on top of its controls (found live: it intercepted
  // clicks meant for #streamClose; the owner's own staging screenshots showed the same thing against the
  // Postmaster drawer). Generalized from the original Activity-drawer-only check (05M Phase 1 correction,
  // owner-reported gap, Dec 21 2026) to every `.modal` dialog this app already has (every one of them already
  // uses the same hidden-class toggle, including Transfer/Import/Export/Apply), rather than special-casing
  // each page's own dialog ids one at a time.
  function overlayOpen(){
    if (document.documentElement.classList.contains('uic-open') || document.documentElement.classList.contains('sn-open')) return true;
    if (document.querySelector('.modal:not(.hidden)')) return true;
    const pm = document.getElementById('pmPanel'); if (pm && !pm.classList.contains('hidden')) return true;
    const drawer = document.getElementById('stream'); if (drawer && !drawer.classList.contains('hidden')) return true;
    return false;
  }
  /* ---- Floating transaction cards (05M Phase 1 amendment, owner Dec 21 2026) ----
     Visible without opening the Activity drawer, on every page (appended to document.body once, independent
     of #stream's own hidden state). Mirrors the same stream-array txn entries and the same Dismiss action --
     no second store, no second source of truth. Cleared the instant an account switch begins (d2rc:account),
     same as every other personal record; a stale read from an account you've since left is never shown. A
     verified card shows for ~5 s, then drops out of THIS floating view only -- its Activity record (and the
     ability to dismiss it there) is never touched. */
  let lateT = 0;
  function renderTxnFloat(){
    let host = document.getElementById('txnFloat');
    if (!host){ host = document.createElement('div'); host.id = 'txnFloat'; host.setAttribute('aria-live', 'polite'); document.body.appendChild(host); }
    // over an item's details or the Postmaster only a change that is waiting is shown, at the bottom: its Cancel must be in reach
    const over = overlayOpen(), root = document.documentElement.classList, drawer = document.getElementById('stream');
    host.classList.toggle('over', over);
    if (!mine() || (over && (root.contains('uic-open') || root.contains('sn-open') || (drawer && !drawer.classList.contains('hidden'))))){ host.innerHTML = ''; return; }
    const now = Date.now();
    const cards = load().filter(e => e.kind === 'txn' && !(e.status === 'verified' && now - (e.verifiedAt || e.t) > 5000) && (!over || (e.status === 'pending' && e.wait))).slice(0, 5);
    host.innerHTML = cards.map(txnHtml).join('');
    host.querySelectorAll('[data-txndismiss], [data-txncancel]').forEach(b => b.onclick = () => b.dataset.txncancel ? txnStop(b.dataset.txncancel) : txnDismiss(b.dataset.txndismiss));
    // draw again when the next open card reaches 3 minutes
    clearTimeout(lateT);
    const next = Math.min(...cards.filter(e => e.status === 'accepted' && e.ev && !e.shown && !e.note).map(e => (e.sentAt || e.t) + TXN_LATE - now).filter(ms => ms > 0));
    if (Number.isFinite(next)) lateT = setTimeout(() => { renderTxnFloat(); renderStream(); }, next + 50);
  }
  window.addEventListener('d2rc:account', () => { const h = document.getElementById('txnFloat'); if (h) h.innerHTML = ''; });
  window.txnCard = txnCard;
  window.renderTxnFloat = renderTxnFloat;
  window.redrawTxns = () => { renderStream(); renderTxnFloat(); };   // a hold changed: the cards say whether their item is held
  function timeAgo(t){ const s = (Date.now() - t) / 1000; return s < 45 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : new Date(t).toLocaleDateString(); }

  /* ---- 05M M21: Activity Stream freshness (Phase 4 correction) ----
     FOUR separate points in time, never merged into one lag figure:
       T_start     -- when bungie() dispatched the HTTP request (core.js's own t0, local clock).
       T_minted    -- Bungie's own responseMintedTimestamp: when BUNGIE'S SERVER produced that response (Bungie's
                       clock, not this browser's).
       T_received  -- when THIS BROWSER actually received and parsed that exact HTTP response. Captured in
                       core.js's bungie() right after the network round trip completes (receivedAtOf(p)), never
                       here: a page can await a manifest or wishlist download between bungie() returning and
                       trackDrops() running, and counting that wait as "API response time" would be wrong.
       T_presented -- when the Activity Stream panel first actually drew this exact read for the player. Captured
                       once, in renderStream() (not in freshnessHtml(), which can run on every redraw of the same
                       read), and held constant across later redraws of the same data.
     From these, three figures are computed, deliberately never conflated with each other:
       response time (T_received - T_start)       -- the genuine request/response latency: BOTH ends are this
                                                       browser's own local clock, so it can never be distorted by
                                                       clock skew between this browser and Bungie's servers. This
                                                       is the "API response time" the spec calls for. Exposed as
                                                       streamFreshness().responseTime.
       source age / "source lag" (T_received - T_minted) -- how old Bungie's own backend data was when this
                                                       browser received it. This crosses clocks (local vs. Bungie's
                                                       server), so it is a source-age/clock-skew-sensitive figure,
                                                       NOT a response-time measurement: the two clocks are never
                                                       guaranteed to be in sync, and any skew between them shows up
                                                       here, not in response time. Exposed as sourceAge (always
                                                       computed when both timestamps exist) and, only while stale,
                                                       as the pre-existing internal sourceLag/reason below (left
                                                       unchanged so the fresh/stale decision never changes).
       presentation delay (T_presented - T_received) -- both local clock, how long after the data actually landed
                                                       it took the panel to first draw it. Exposed as
                                                       presentationDelay.
     In memory only (module closure), never localStorage/IndexedDB, and cleared on every account reset
     (d2rc:account) so one account's times never show after a switch. The *displayed* state depends only on
     T_minted's own age (now - T_minted): that is Bungie's own clock, and it is old in BOTH failure modes --
     Bungie answering promptly with backend data that was already old (large T_received - T_minted, "source lag"),
     and this browser simply not having re-read recently (large now - T_received, stale from no recent read) --
     because in the second case T_minted itself keeps falling further behind as time passes without a new read.
     A single check on T_minted's age therefore never shows "fresh" for a response that just arrived carrying an
     old T_minted. The two causes are still tracked as distinct internal reasons (`reason`, measurement only,
     never drawn) even though the player-facing wording is one plain sentence either way. "Stale" follows Tower's
     own "last good read" convention (tower.html, 10 minutes) -- this is a 60s-polled live view, not a Home summary
     tile (whose 6 hour threshold is a different, looser convention). Wording below only ever claims "Bungie's data
     as of ...", never "just happened" -- T_minted is Bungie's observation time, never a claim about game state.
     Player-facing wording is unchanged by this correction: it was already honest, simple and free of raw numbers;
     only what is measured and labeled internally (and in docs/tests) changed. */
  const STREAM_STALE_MS = 10 * 60e3;
  const SKEW_TOLERANCE_MS = 60e3;          // a local clock a little ahead of Bungie's reads as "just now", not negative
  const IMPLAUSIBLE_LAG_MS = 24 * 3600e3;  // a bigger negative, or a lag past this, is not trusted as real lag
  // NOTE: named lastRead, not "fresh" -- trackDrops() below already declares a local `const fresh` (the list of
  // newly seen items) in the same function scope; reusing that name here would shadow it and throw (TDZ) the
  // moment this module tried to assign to the outer variable from inside trackDrops.
  let lastRead = null;   // { mintedAt, mintedRaw, receivedAt, responseTime, presentedAt } for the signed-in account's last good read this session
  function freshnessState(){
    if (!lastRead) return { state: 'none' };
    if (lastRead.mintedAt == null) return { state: 'unknown', receivedAt: lastRead.receivedAt };
    const lag = Date.now() - lastRead.mintedAt;   // Bungie's own clock: how old the data itself is right now
    if (lag < -SKEW_TOLERANCE_MS || lag > IMPLAUSIBLE_LAG_MS) return { state: 'unknown', receivedAt: lastRead.receivedAt };
    if (lag <= STREAM_STALE_MS) return { state: 'fresh', lag: Math.max(0, lag), receivedAt: lastRead.receivedAt, mintedAt: lastRead.mintedAt };
    // Stale. Distinguish why, for measurement only (the UI wording below is the same plain sentence either way):
    // "source-lag" = Bungie answered promptly (T_received close to now at the time) but with data that was
    // already old per T_minted; "no-recent-successful-read" = the data was reasonably fresh when we last read it,
    // but we haven't had a successful read since, so T_minted itself has since fallen behind. T_received is
    // missing when this read came through a path that bungie() never timestamped (a synthetic/test call, or a
    // future caller outside the normal profile read): the distinction then can't be made, and "failed to read"
    // vs. "never attempted" can't be told apart either way, so it reads as the same no-recent-read reason.
    const sourceLag = lastRead.receivedAt != null ? lastRead.receivedAt - lastRead.mintedAt : null;
    const reason = sourceLag != null && sourceLag > STREAM_STALE_MS ? 'source-lag' : 'no-recent-successful-read';
    return { state: 'stale', reason, lag: Math.max(0, lag), sourceLag, receivedAt: lastRead.receivedAt, mintedAt: lastRead.mintedAt };
  }
  function freshnessHtml(){
    const f = freshnessState();
    if (f.state === 'none') return '<div class="dim-lbl sfresh" id="streamFresh" data-fresh="none">No Bungie read yet this session.</div>';
    if (f.state === 'unknown') return '<div class="dim-lbl sfresh" id="streamFresh" data-fresh="unknown">Freshness unavailable.</div>';
    // stale wording is based on T_minted too (never T_received): a response that just landed but carries an old
    // T_minted must never read as if Bungie "just answered" moments ago
    if (f.state === 'stale') return '<div class="dim-lbl sfresh" id="streamFresh" data-fresh="stale">Data may be out of date. Bungie’s data as of ' + timeAgo(f.mintedAt) + '.</div>';
    return '<div class="dim-lbl sfresh" id="streamFresh" data-fresh="fresh">Bungie’s data as of ' + timeAgo(f.mintedAt) + '.</div>';
  }
  // T_presented: captured once per read, the first time it is actually drawn for the player, never recomputed on
  // a later redraw of the same read (renderStream() calls this after drawing; freshnessHtml() above never does).
  function markPresented(){ if (lastRead && lastRead.presentedAt == null) lastRead.presentedAt = Date.now(); }
  // test/measurement only (tests/perf_05m.py, tests/e2e_m21_freshness.py): millisecond figures and the internal
  // stale reason, never drawn on the page. Four distinct figures, never merged:
  //   responseTime      = T_received - T_start (core.js's responseTimeOf(p), both ends on THIS browser's clock):
  //                        the genuine request/response (network + Bungie server processing) latency the spec
  //                        asks for. Immune to clock skew between this browser and Bungie's servers.
  //   sourceAge         = T_received - T_minted (cross-clock: this browser's receivedAt against Bungie's OWN
  //                        server clock, responseMintedTimestamp). This is a source-age/clock-skew-sensitive
  //                        figure, NOT a response-time measurement -- it can be noisy or wrong if the two clocks
  //                        are not in sync, which is never guaranteed. Computed here independent of state/reason
  //                        (freshnessState()'s own `sourceLag`, used only to pick the internal stale `reason`,
  //                        stays exactly as it was -- this is a second, always-present computation of the same
  //                        formula, not a behavior change to the fresh/stale decision).
  //   presentationDelay = T_presented - T_received (both local clock): how long after the data was actually
  //                        received it took the Activity Stream to first draw it for the player.
  //   lag / sourceLag / reason = freshnessState()'s own fields, unchanged, kept for the existing stale-vs-fresh
  //                        decision and the existing e2e_m21_freshness.py assertions on them.
  window.streamFreshness = function(){
    if (!lastRead) return null;
    const f = freshnessState();
    const sourceAge = (lastRead.receivedAt != null && lastRead.mintedAt != null) ? (lastRead.receivedAt - lastRead.mintedAt) : null;
    const presentationDelay = (lastRead.presentedAt != null && lastRead.receivedAt != null) ? (lastRead.presentedAt - lastRead.receivedAt) : null;
    return { mintedAt: lastRead.mintedAt, mintedRaw: lastRead.mintedRaw, receivedAt: lastRead.receivedAt, presentedAt: lastRead.presentedAt,
             responseTime: lastRead.responseTime != null ? lastRead.responseTime : null, sourceAge, presentationDelay,
             state: f.state, reason: f.reason || null, sourceLag: f.sourceLag != null ? f.sourceLag : null };
  };

  // every weapon and armor piece on the account, from the profile any page already loaded
  function gearFromProfile(p){
    const chars = (p.characters && p.characters.data) || {};
    const insts = ((p.itemComponents || {}).instances || {}).data || {};
    // saved loadouts when this page's profile read has component 206 (true / false), else unknown (null)
    const LO = window.WeaponEval ? WeaponEval.loadoutIds(p) : { known: false, ids: new Set() };
    const out = [];
    const add = (items, cid, eq) => {
      for (const it of items || []){
        if (!it.itemInstanceId) continue;
        const d = state.defs && state.defs[it.itemHash]; if (!d) continue;
        const kind = d.it === 3 ? 'weapons' : (d.it === 2 && ARMOR_BUCKETS.has(d.b)) ? 'armor' : null;
        if (!kind) continue;
        const inst = insts[it.itemInstanceId] || {};
        const where = cid ? (CLS[(chars[cid] || {}).classType] || 'Character') + (eq ? ' (equipped)' : '') : 'Vault';
        const pm = it.bucketHash === PM;
        out.push({ kind, id: it.itemInstanceId, hash: it.itemHash, name: d.n, icon: d.i, type: d.t, tier: d.tier,
          charId: cid || null, equipped: !!eq, locked: !!(it.state & 1), postmaster: pm, loc: pm ? 'Postmaster (' + where + ')' : where,
          power: it.bucketHash === 3284755031 || !inst.primaryStat ? 0 : inst.primaryStat.value, gearTier: inst.gearTier || 0, loadout: window.WeaponEval && WeaponEval.inLoadout ? WeaponEval.inLoadout(LO, it.itemInstanceId) : (LO.known ? LO.ids.has(String(it.itemInstanceId)) : null) });
      }
    };
    if (p.profileInventory && p.profileInventory.data) add(p.profileInventory.data.items, null, false);
    for (const cid in ((p.characterInventories && p.characterInventories.data) || {})) add(p.characterInventories.data[cid].items, cid, false);
    for (const cid in ((p.characterEquipment && p.characterEquipment.data) || {})) add(p.characterEquipment.data[cid].items, cid, true);
    return out;
  }

  // what you owned at the last refresh, on any page. Older versions kept one list per page, so merge those.
  function loadKnown(){
    try { const k = JSON.parse(ls.get('known:all') || 'null'); if (k && k.ids) return k; } catch {}
    const k = { kinds: {}, ids: {} };
    for (const kind of KINDS){
      try { const o = JSON.parse(ls.get('known:' + kind) || 'null'); if (o){ k.kinds[kind] = true; for (const id in o) k.ids[id] = [o[id], kind]; } } catch {}
    }
    return k;
  }

  const ownInfo = i => (typeof streamInfo === 'function' && i) ? streamInfo(i) : null;
  const basicInfo = g => ({ v: 'new', label: 'New', extra: [g.type, g.gearTier ? 'Tier ' + g.gearTier : '', g.power ? 'Power ' + g.power : ''].filter(Boolean).join(' · ') });
  let openedFromHash = false;
  const SBMAP = { god: 'god', close: 'close', trash: 'trash', exo: 'exotic', keep: 'keep', old: 'legacy', oldx: 'legacy', review: 'review', unr: 'unrated' };
  // New drops of a kind this page can't rate: load that page in a hidden frame (it scans on load and saves
  // verdicts:weapons / verdicts:armor), then the storage event redraws the stream with real labels.
  // At most one frame per kind, at most every 3 minutes, never inside a frame, never near token expiry.
  const labelingKind = {};
  function bgLabel(kind){
    if (window !== window.top || kind === PAGE || labelingKind[kind] || !PAGEOF[kind]) return;
    if (typeof auth === 'undefined' || !auth.valid()) return;
    try { const a = JSON.parse(localStorage.getItem('auth') || 'null'); if (a && a.exp && a.exp - Date.now() < 5 * 60e3) return; } catch {}
    const k = kind === 'weapons' ? 'w' : 'a', key = 'relabelAt:' + k;
    if (document.querySelector('iframe[data-lbl="' + k + '"]')) return;
    if (Date.now() - +(sessionStorage.getItem(key) || 0) < 180e3) return;
    sessionStorage.setItem(key, String(Date.now()));
    const f = document.createElement('iframe');
    f.src = PAGEOF[kind] + '?b=__BUILD__' + (kind === 'weapons' ? '#weapons' : ''); f.dataset.lbl = k; f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
    f.style.cssText = 'position:absolute;width:1px;height:1px;left:-9999px;top:0;border:0;opacity:0';
    labelingKind[kind] = f; document.body.appendChild(f);
    const done = () => { if (labelingKind[kind] !== f) return; delete labelingKind[kind]; f.remove(); renderStream(); };
    setTimeout(done, 150e3);
    window.addEventListener('storage', function h(e){ if (e.key === 'verdicts:' + kind){ window.removeEventListener('storage', h); setTimeout(done, 500); } });
    renderStream();
  }

  let lastProfile = null;
  window.trackDrops = function(p){
    // what is drawn: accepted changes over a late answer (inventory.js). A signed-out lookup is left as it is.
    if (mine() && p){ lastProfile = p; p = invView(p); }
    if (mine()) try { pmCapture(p); } catch (e){ console.warn('postmaster', e); }
    try { if (window.rollCapture) window.rollCapture(p); } catch {}
    // a signed-out lookup of someone else's name, or an answer for an account that is no longer signed in, is never
    // recorded as your drops, dismantles or postmaster
    if (!mine()){ pm = null; try { pmButton(); } catch {} return; }
    // M21: capture two of the three freshness points for this good read -- minted (Bungie's own observation time,
    // already on every profile response) and received. Received comes from core.js's receivedAtOf(p): the exact
    // moment bungie() itself got this exact response object back, captured there (not here) because a page can
    // await a manifest or wishlist download between bungie() returning and this call running, and counting that
    // wait as "API response time" would conflate stream.js's own processing lag with the real network/server lag.
    // null, never a Date.now() fallback, when receivedAtOf has nothing for this object (a synthetic/test call that
    // bypassed bungie() entirely) -- a fabricated "now" would be exactly the conflation this is fixing, and would
    // also silently misreport a real read whose object identity was lost on the way here (a copy or a merge).
    // presentedAt (the third point) is set later, once, the first time this read actually draws (markPresented(),
    // called from renderStream()). Captured even when the vault component itself is privacy-hidden below, since
    // the minted timestamp is still a real answer about this read. Never for a signed-out read (mine() already
    // checked).
    if (p){
      const mintedRaw = p.responseMintedTimestamp || null;
      const mintedAt = mintedRaw ? Date.parse(mintedRaw) : NaN;
      const receivedAt = typeof receivedAtOf === 'function' ? receivedAtOf(p) : null;
      // M21 Phase 4 correction: the genuine local-clock request->response time (T_received - T_start), from the
      // same WeakMap entry core.js's bungie() populates. Null for the same reasons receivedAt can be null above
      // (a synthetic/test call that never went through bungie()). This is NOT the same figure as receivedAt -
      // mintedAt below (freshnessState()'s sourceLag): that one mixes Bungie's server clock with this browser's,
      // this one never leaves the local clock.
      const responseTime = typeof responseTimeOf === 'function' ? responseTimeOf(p) : null;
      lastRead = { mintedAt: Number.isFinite(mintedAt) ? mintedAt : null, mintedRaw, receivedAt, responseTime, presentedAt: null };
    }
    if (!p || !p.profileInventory || !p.profileInventory.data){ try { renderStream(); } catch {} return; }   // vault hidden: everything there would look dismantled, but the freshness panel (not the item list) can still draw
    const gear = gearFromProfile(p);
    state.gear = new Map(gear.map(g => [g.id, g]));
    const known = loadKnown(), now = Date.now(), evs = [];
    for (const kind of KINDS) if (!known.kinds[kind])
      evs.push({ t: now, kind: 'info', page: kind, text: 'Started tracking your ' + KNAME[kind] + '. New drops and dismantles will show here on every page.' });
    const fresh = gear.filter(g => known.kinds[g.kind] && !(g.id in known.ids));
    fresh.slice(0, 40).forEach(g => {
      const own = g.kind === PAGE ? byId(g.id) : null;
      const inf = ownInfo(own) || basicInfo(g);
      evs.push({ t: now, kind: 'drop', page: g.kind, id: g.id, hash: g.hash, name: g.name, icon: g.icon, v: inf.v, label: inf.label, extra: inf.extra, loc: g.loc, pm: g.postmaster });
    });
    for (const kind of KINDS) if (kind !== PAGE && fresh.some(g => g.kind === kind && !(typeof savedLabel === 'function' && savedLabel(g.id)))) setTimeout(() => bgLabel(kind), 2000);
    if (fresh.length > 40) evs.push({ t: now, kind: 'info', page: PAGE, text: '+' + (fresh.length - 40) + ' more new items not listed' });
    // An item only counts as dismantled when it's missing on two refreshes at least 45 s apart: right after a move
    // (postmaster to vault, character to character) Bungie's profile can briefly leave it out.
    let miss = {}; try { miss = JSON.parse(ls.get('known:miss') || '{}'); } catch {}
    const nextMiss = {}, keep = {};
    for (const kind of KINDS){
      if (!known.kinds[kind]) continue;
      const gone = [];
      for (const id of Object.keys(known.ids)){
        if (known.ids[id][1] !== kind || state.gear.has(id)) continue;
        if (miss[id] && now - miss[id] > 45e3) gone.push(known.ids[id][0]);
        else { nextMiss[id] = miss[id] || now; keep[id] = known.ids[id]; }
      }
      if (gone.length) evs.push({ t: now, kind: 'gone', page: kind, names: gone.slice(0, 30), count: gone.length });
    }
    ls.set('known:miss', JSON.stringify(nextMiss));
    if (fresh.length && !$('streamMute').checked){
      const f = fresh[0], inf = ownInfo(f.kind === PAGE ? byId(f.id) : null);
      toast(fresh.length === 1 ? 'New drop: ' + f.name + (inf ? ' (' + inf.label + ')' : '') + (f.postmaster ? ' in your postmaster' : '') : fresh.length + ' new drops. Open 📡 Activity to see them.');
    }
    ls.set('known:all', JSON.stringify({ kinds: { weapons: true, armor: true }, ids: Object.assign(keep, Object.fromEntries(gear.map(g => [g.id, [g.name, g.kind]]))) }));
    // drops logged on another page get their verdict once this page has rated them
    const all = evs.reverse().concat(load());
    for (const e of all){
      if (e.kind !== 'drop' || e.v !== 'new' || e.page !== PAGE) continue;
      const inf = ownInfo(byId(e.id)); if (inf){ e.v = inf.v; e.label = inf.label; e.extra = inf.extra; }
    }
    save(all); renderStream();
    // "Details" from another page links here with #open=<id>
    const m = /^#open=(\w+)$/.exec(location.hash);
    if (m && !openedFromHash){
      openedFromHash = true;
      try { history.replaceState(null, '', location.pathname); } catch {}
      const it = byId(m[1]); if (it && typeof streamOpen === 'function') streamOpen(it);
    }
  };

  // Pull or lock something this page doesn't list (armor on the Weapons page, anything on the Vendors page)
  async function actOther(act, g, btn){
    if (!state.acct){ setStatus('Scan first.', true); return; }
    btn.disabled = true;
    const label = btn.textContent; btn.textContent = act === 'lock' ? '…' : (g.postmaster ? 'Pulling from postmaster…' : 'Pulling…');
    try {
      if (act === 'lock'){ await setLock(g, !g.locked); toast((g.locked ? 'Locked ' : 'Unlocked ') + g.name); }
      else {
        let target = selChar();
        if (g.kind === 'armor'){   // class armor can only go to a character of that class
          // class from the manifest this page already holds; the full definition only when it isn't there
          const lc = state.defs && state.defs[g.hash] && state.defs[g.hash].c;
          const ct = lc !== undefined && lc !== null ? lc : ((await ent('DestinyInventoryItemDefinition', g.hash)) || {}).classType;
          const want = ct < 3 ? CLS[ct] : '';
          const cur = state.chars.find(c => c.id === target);
          if (want && (!cur || cur.name !== want)){ const m = state.chars.find(c => c.name === want); if (!m) throw new Error('You have no ' + want + ' to pull it to.'); target = m.id; }
        }
        await pullTo(g, target); toast('Pulled ' + g.name + ' to ' + g.loc);
        // keep this page's own list in step (Vault, Character...): update the record it holds, then re-read soon
        const mine = typeof byId === 'function' ? byId(g.id) : null;
        if (mine && mine !== g){ mine.charId = target; mine.postmaster = false; mine.loc = g.loc; if ('where' in mine) mine.where = target; }
        if (typeof render === 'function') try { render(); } catch {}
        if (typeof scan === 'function' && PAGE !== 'weapons' && PAGE !== 'armor') setTimeout(() => scan({ silent: true }), 2500);
      }
    } catch (e){
      if (isGoneError(e)){ state.gear.delete(g.id); toast(g.name + ' is already gone.'); }
      else setStatus(g.name + ': ' + e.message, true);
    } finally { btn.disabled = false; btn.textContent = label; renderStream(); }
  }

  function renderStream(){
    if (!mine()){
      $('streamCount').textContent = ''; $('streamCount').classList.add('hidden');
      if (!$('stream').classList.contains('hidden')) $('streamList').innerHTML = '<div class="dim-lbl" id="streamPrivate" style="padding:14px">' +
        ((auth.get() || {}).token ? 'Loading your account...' : 'Sign in to see your activity. Your history is kept for your account and comes back when you sign in with it.') + '</div>';
      return;
    }
    const ev = load(), seen = +(ls.get('streamSeen') || 0);
    const unseen = ev.filter(e => e.t > seen && e.kind !== 'info').length;
    $('streamCount').textContent = unseen; $('streamCount').classList.toggle('hidden', !unseen);
    if ($('stream').classList.contains('hidden')) return;
    const gear = state.gear;
    $('streamList').innerHTML = ev.map(e => {
      const when = '<span class="sw">' + timeAgo(e.t) + '</span>';
      if (e.kind === 'info') return '<div class="sev info">' + esc(e.text) + when + '</div>';
      if (e.kind === 'gone') return '<div class="sev gone">🗑 Dismantled ' + e.count + ' ' + esc(KNAME[e.page] || e.page) + ': ' + esc(e.names.join(', ')) + (e.count > e.names.length ? '…' : '') + when + '</div>';
      if (e.kind === 'txn') return txnHtml(e);
      const own = e.page === PAGE ? byId(e.id) : null;
      const rec = own || (gear && gear.get(e.id)) || null;
      const kindTag = '<span class="skind">' + (e.page === 'armor' ? 'Armor' : 'Weapon') + '</span>';
      // drops logged as New get the label from the last Weapons / Armor scan as soon as one exists
      let ev_v = e.v, ev_l = e.label;
      const L = (!ev_v || ev_v === 'new') && e.id && typeof savedLabel === 'function' ? savedLabel(e.id) : null;
      if (L){ ev_v = SBMAP[L.cls] || 'new'; ev_l = L.label; }
      else if ((!ev_v || ev_v === 'new') && labelingKind[e.page]) ev_l = 'Rating…';
      const locTxt = rec ? (rec.postmaster ? '📬 ' : '') + esc(rec.loc) : gear ? 'No longer in your inventory' : esc(e.loc || '');
      const details = own ? '<button data-sact="open" data-sid="' + esc(e.id) + '">Details</button>'
        : PAGEOF[e.page] ? '<a href="' + PAGEOF[e.page] + '#open=' + esc(e.id) + '">' + (ev_v === 'new' ? 'Rate it on the ' : 'Details on the ') + PTITLE[e.page] + ' page</a>' : '';
      const sImg = '<img decoding="async" src="' + (e.icon ? 'https://www.bungie.net' + esc(e.icon) : '') + '" alt="">';
      return '<div class="sev drop' + (e.t > seen ? ' unseen' : '') + '"' + (rec && e.id ? ' data-roll="' + esc(e.id) + '" data-rh="' + esc(e.hash || '') + '" title="Hover or click for the full roll"' : '') + '>' + (rec && (rec.gearTier || rec.tier) && typeof tierIcon === 'function' ? tierIcon(sImg, rec.gearTier || rec.tier) : sImg) +
        '<div class="sb-body"><div class="sb-top"><b>' + esc(e.name) + '</b><span>' + kindTag + '<span class="sb sb-' + esc(ev_v) + '">' + esc(ev_l) + '</span></span></div>' +
        '<div class="dim-lbl">' + esc(e.extra || '') + '</div>' +
        (e.page === 'weapons' && typeof savedSplit === 'function' && savedSplit(e.id) ? modeGraph(savedSplit(e.id), { compact: true }) : '') +
        '<div class="sloc' + (rec && rec.postmaster ? ' pm' : '') + '">' + locTxt + when + '</div>' +
        '<div class="sbtn">' + (rec ? '<button class="needauth" data-sact="pull" data-sid="' + esc(e.id) + '">' + (rec.postmaster ? '📬 Pull from postmaster' : 'Pull') + '</button>' +
          '<button class="needauth" data-sact="lock" data-sid="' + esc(e.id) + '">' + (rec.locked ? lockIcon(true) + ' Unlock' : lockIcon(false) + ' Lock') + '</button>' : '') + (rec || !gear ? details : '') + '</div>' +
        '</div></div>';
    }).join('') || '<div class="dim-lbl" style="padding:14px">Nothing yet. Scan, then new drops appear here as auto-refresh finds them.</div>';
    $('streamList').innerHTML = freshnessHtml() + $('streamList').innerHTML;
    markPresented();   // M21: T_presented -- the panel is confirmed visible and just drew this read; captured once, held across later redraws of the same read
    $('streamList').querySelectorAll('[data-sact]').forEach(b => b.onclick = () => {
      // only the Weapons page (weapons) and Armor page (armor) handle their own items; every other page pulls and locks
      // straight from the profile record, so Pull works on Today, Vault, Character, Vendors and Shaders too
      const id = b.dataset.sid, ev = load().find(x => x.id === id), own = ev && ev.page === PAGE ? byId(id) : null;
      if (own && typeof runAction === 'function' && typeof streamOpen === 'function'){ if (b.dataset.sact === 'open') streamOpen(own); else Promise.resolve(runAction(b.dataset.sact, id, b)).then(renderStream); return; }
      const g = state.gear && state.gear.get(id); if (g) actOther(b.dataset.sact, g, b);
    });
    $('streamList').querySelectorAll('[data-txndismiss], [data-txncancel]').forEach(b => b.onclick = () => b.dataset.txncancel ? txnStop(b.dataset.txncancel) : txnDismiss(b.dataset.txndismiss));
  }
  window.renderStream = renderStream;

  $('btnStream').onclick = () => { const s = $('stream'); s.classList.toggle('hidden'); if (!s.classList.contains('hidden') && !document.body.classList.contains('streampinned')){ const pp = $('pmPanel'); if (pp) pp.classList.add('hidden'); } if (!s.classList.contains('hidden')) renderStream(); ls.set('streamSeen', String(Date.now())); setTimeout(renderStream, 50); renderTxnFloat(); };
  // 05L (iPhone finding): below 1100 px there is no room beside the page (the pinned width is 0 there), so the panel is an overlay that
  // closes with its X, a tap outside or Escape, and never narrows the page. The saved pin choice is kept for wide screens.
  const noPin = () => window.innerWidth < 1100;
  function setPinned(on, keepSaved){
    if (on && noPin()){ document.body.classList.remove('streampinned'); $('streamPin').textContent = '📌 Pin'; $('streamPin').classList.remove('on'); if (!keepSaved){ $('stream').classList.remove('hidden'); ls.set('streamSeen', String(Date.now())); renderStream(); } return; }
    document.body.classList.toggle('streampinned', on);
    if (!keepSaved) ls.set('streamPinned', on ? '1' : '0');
    $('streamPin').textContent = on ? '📌 Unpin' : '📌 Pin';
    $('streamPin').classList.toggle('on', on);
    if (on){ $('stream').classList.remove('hidden'); ls.set('streamSeen', String(Date.now())); renderStream(); }
  }
  window.setPinned = setPinned;
  $('streamPin').onclick = () => setPinned(!document.body.classList.contains('streampinned'));
  $('streamClose').onclick = () => { $('stream').classList.add('hidden'); setPinned(false); renderTxnFloat(); };
  if (ls.get('streamPinned') === '1') setPinned(true, true);
  addEventListener('resize', () => { const pinned = document.body.classList.contains('streampinned'); if (noPin() && pinned) setPinned(true, true); else if (!noPin() && !pinned && ls.get('streamPinned') === '1') setPinned(true, true); });
  document.addEventListener('pointerdown', e => { const st = $('stream'); if (!noPin() || st.classList.contains('hidden') || document.body.classList.contains('streampinned')) return; const t = e.target; if (st.contains(t) || (t.closest && (t.closest('#btnStream') || t.closest('#snBurger') || t.closest('.rollpop, .uic, .pk-root, .modal, .pmpanel, #noticeStack, .toast, .cpop')))) return; st.classList.add('hidden'); }, true);
  document.addEventListener('keydown', e => { const st = $('stream'); if (e.key === 'Escape' && noPin() && !st.classList.contains('hidden') && !document.querySelector('.pk-root, .uic, #rollPop:not(.hidden), #pmPanel:not(.hidden), #loEditor:not(.hidden)')){ st.classList.add('hidden'); const b = $('btnStream'); if (b) b.focus(); } });
  $('streamClear').onclick = () => { txnCleared(); save([]); renderStream(); };
  $('streamMute').checked = ls.get('streamMute') === '1';
  $('streamMute').onchange = () => ls.set('streamMute', $('streamMute').checked ? '1' : '0');
  setInterval(() => { renderStream(); renderTxnFloat(); }, 30e3);
  window.addEventListener('storage', e => { if (e.key === 'stream' || e.key === 'verdicts:weapons' || e.key === 'verdicts:armor' || e.key === 'acctOwner' || e.key === 'auth'){ renderStream(); renderTxnFloat(); } });
  renderStream(); renderTxnFloat();


  /* ---- Postmaster: every character's Lost Items, on every page ----
     Read from the same profile refresh (characterInventories, bucket 215593132). Pull one stack or everything for a
     character with PullFromPostmaster. The postmaster holds 21 items per character; past that, new drops are lost. */
  const PM_CAP = 21;
  let pm = null;                       // { at, chars: [{ id, name, items: [{ id, hash, qty }] }] }
  const pmNames = {};
  function pmCapture(p){
    const held = pm && pm.chars;
    const chars = (p.characters && p.characters.data) || {}, inv = (p.characterInventories && p.characterInventories.data) || {};
    const insts = ((p.itemComponents || {}).instances || {}).data || {};
    if (!Object.keys(chars).length) return;
    pm = { at: Date.now(), chars: Object.values(chars).sort((a, b) => new Date(b.dateLastPlayed) - new Date(a.dateLastPlayed)).map(c => {
      const all = (inv[c.characterId] || {}).items || [];
      const eq = (((p.characterEquipment && p.characterEquipment.data) || {})[c.characterId] || {}).items || [];
      return { id: c.characterId, name: CLS[c.classType] || 'Character', eq: new Set(eq.map(x => x.bucketHash)),
        items: all.filter(it => it.bucketHash === PM).map(it => ({ id: it.itemInstanceId || '0', hash: it.itemHash, qty: it.quantity || 1 })),
        // what's in this character's inventory (not equipped), so a full bucket can be emptied into the vault
        inv: all.filter(it => it.bucketHash !== PM).map(it => ({ id: it.itemInstanceId || '0', hash: it.itemHash, qty: it.quantity || 1, bucket: it.bucketHash,
          locked: !!(it.state & 1), power: it.bucketHash === 3284755031 ? 0 : ((insts[it.itemInstanceId] || {}).primaryStat || {}).value || 0 })) };
    }) };
    // a Postmaster run or Make room may be holding a character's record: it is updated, never swapped for another
    if (held) pm.chars = pm.chars.map(c => { const b = held.find(x => x.id === c.id); return b ? Object.assign(b, c) : c; });
    pmButton(); pmWarn(); if (!$('pmPanel').classList.contains('hidden')) pmRender();
  }
  const pmTotal = () => pm ? pm.chars.reduce((n, c) => n + c.items.length, 0) : 0;
  const pmFull = () => pm ? Math.max(0, ...pm.chars.map(c => c.items.length)) : 0;
  // like DIM: "ALMOST FULL!" from 15 of 21, "FULL!" at 21 (anything past 21 is lost)
  const PM_ALMOST = 15;
  const pmLevel = n => n >= PM_CAP ? 'full' : n >= PM_ALMOST ? 'almost' : '';
  const pmLabel = n => { const l = pmLevel(n); return (l === 'full' ? 'FULL! ' : l === 'almost' ? 'ALMOST FULL! ' : '') + '(' + n + '/' + PM_CAP + ')'; };
  window.pmLevel = pmLevel; window.pmLabel = pmLabel;
  // warn once per session each time a character crosses into almost full or full
  function pmWarn(){
    if (!pm) return;
    const hits = [];
    for (const c of pm.chars){
      const lvl = pmLevel(c.items.length), rank = { '': 0, almost: 1, full: 2 }, key = 'pmWarn_' + c.id;
      let prev = ''; try { prev = sessionStorage.getItem(key) || ''; } catch {}
      if (rank[lvl] > rank[prev]) hits.push(c.name + ' ' + pmLabel(c.items.length));
      try { sessionStorage.setItem(key, lvl); } catch {}
    }
    // after the page has written its own scan message, so the warning isn't overwritten
    if (hits.length) setTimeout(() => setStatus('📬 Postmaster ' + (hits.some(h => /FULL! \(21/.test(h) && !/ALMOST/.test(h)) ? 'full' : 'almost full') + ': ' + hits.join(', ') + '.\nAnything past ' + PM_CAP + ' items is lost. Open 📬 (top right) to collect.', true), 1200);
  }
  function pmDef(h){
    const d = state.defs && state.defs[h];
    if (d && d.n) return { n: d.n, i: d.i };
    if (pmNames[h]) return pmNames[h];
    pmNames[h] = { n: 'Loading…', i: '' };
    ent('DestinyInventoryItemDefinition', h).then(x => { const dp = (x && x.displayProperties) || {}; pmNames[h] = { n: dp.name || 'Unknown item', i: dp.icon || '' }; if (!$('pmPanel').classList.contains('hidden')) pmRender(); })
      .catch(() => { pmNames[h] = { n: 'Unknown item', i: '' }; });
    return pmNames[h];
  }
  // header button, next to Activity
  const pmBtn = document.createElement('button');
  pmBtn.className = 'ghost needauth hidden'; pmBtn.id = 'btnPM'; pmBtn.type = 'button'; pmBtn.title = 'Postmaster: pull lost items to your characters';
  $('btnStream').insertAdjacentElement('beforebegin', pmBtn);
  // ---- manual refresh, every page: header ↻, Activity panel ↻ and the R key read your data from Bungie again
  // (the page's own scan) without reloading the page. The Postmaster panel has its own ↻ that does the same.
  let reloading = null, lastReload = 0;
  async function manualRefresh(btn){
    if (typeof scan !== 'function') return;
    if (reloading) return reloading;
    if (typeof auth !== 'undefined' && !auth.valid() && PAGE !== 'today' && PAGE !== 'shaders'){ setStatus('Sign in first, then refresh.', true); return; }
    const btns = [$('btnReload'), $('streamReload')].filter(Boolean);
    btns.forEach(b => { b.classList.add('spinning'); b.disabled = true; });
    reloading = (async () => {
      try {
        if (window.state && state.scanning){ for (let i = 0; i < 100 && state.scanning; i++) await new Promise(r => setTimeout(r, 150)); }
        await scan();
        lastReload = Date.now();
        btns.forEach(b => { b.title = 'Refresh: read your data from Bungie again (R). Last read ' + new Date(lastReload).toLocaleTimeString(); });
        if (typeof pmRender === 'function') try { pmRender(); } catch {}
        renderStream();
        toast('Updated from Bungie');
      } catch (e){ setStatus('Refresh failed: ' + e.message, true); }
      finally { btns.forEach(b => { b.classList.remove('spinning'); b.disabled = false; }); reloading = null; }
    })();
    return reloading;
  }
  {
    const hb = document.createElement('button');
    hb.className = 'ghost needauth'; hb.id = 'btnReload'; hb.type = 'button'; hb.textContent = '↻';
    hb.title = 'Refresh: read your data from Bungie again (R)'; hb.setAttribute('aria-label', 'Refresh');
    if (PAGE === 'today' || PAGE === 'shaders') hb.classList.remove('needauth');
    hb.onclick = () => manualRefresh(hb);
    $('btnStream').insertAdjacentElement('beforebegin', hb);
    const clr = $('streamClear');
    if (clr){
      const sb = document.createElement('button');
      sb.className = 'ghost'; sb.id = 'streamReload'; sb.type = 'button'; sb.textContent = '↻'; sb.title = 'Check for new drops now';
      sb.onclick = () => manualRefresh(sb);
      clr.insertAdjacentElement('beforebegin', sb);
    }
    document.addEventListener('keydown', e => {
      if ((e.key !== 'r' && e.key !== 'R') || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault(); manualRefresh($('btnReload'));
    });
  }
  function pmButton(){
    const n = pmTotal(), full = pmFull();
    pmBtn.classList.toggle('hidden', !pm && !auth.valid());
    const lvl = pmLevel(full);
    pmBtn.classList.toggle('pmwarn', lvl === 'almost'); pmBtn.classList.toggle('pmfull', lvl === 'full');
    pmBtn.innerHTML = '📬' + (n ? '<b class="scount' + (lvl ? ' pmhot' : '') + '">' + n + '</b>' : '');
    pmBtn.title = n ? (pm.chars.map(c => c.name + ' ' + pmLabel(c.items.length)).join(' · ')) + (lvl ? '. Past ' + PM_CAP + ', new drops are lost.' : '') : 'Postmaster is empty';
  }
  // panel
  const panel = document.createElement('div');
  panel.id = 'pmPanel'; panel.className = 'stream pmpanel hidden';
  panel.innerHTML = '<div class="stream-head"><b>📬 Postmaster</b><span style="flex:1"></span><button class="ghost" id="pmRefresh" title="Re-read from Bungie">↻</button><button class="ghost" id="pmClose">✕</button></div>' +
    '<div class="dim-lbl" style="padding:0 14px 8px">Lost items on each character. Each postmaster holds ' + PM_CAP + '; anything past that is gone.</div>' +
    '<label class="pmroom" title="When a slot is full, move the lowest rarity, lowest power unlocked item in that slot to the vault, then pull. Locked items are never moved."><input type="checkbox" id="pmMakeRoom"> Make room: when a slot is full, move an unlocked item to the vault first (postmaster pulls and moves to a character)</label><div id="pmList"></div>';
  document.body.appendChild(panel);
  // A pinned Activity panel stays put (the Postmaster opens beside it). An unpinned one steps aside while the
  // Postmaster is open and comes back when it closes, so you never have to click Activity again.
  let streamWasOpen = false;
  const pmClose = () => { panel.classList.add('hidden'); if (streamWasOpen){ streamWasOpen = false; $('stream').classList.remove('hidden'); renderStream(); } };
  pmBtn.onclick = () => {
    if (!panel.classList.contains('hidden')) return pmClose();
    panel.classList.remove('hidden');
    const s = $('stream');
    if (!document.body.classList.contains('streampinned') && !s.classList.contains('hidden')){ streamWasOpen = true; s.classList.add('hidden'); }
    pmRender();
  };
  $('pmClose').onclick = pmClose;
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.classList.contains('hidden') && !document.querySelector('#rollPop:not(.hidden)')) pmClose(); });
  $('pmMakeRoom').checked = ls.get('pmMakeRoom') !== '0';
  $('pmMakeRoom').onchange = () => ls.set('pmMakeRoom', $('pmMakeRoom').checked ? '1' : '0');
  $('pmRefresh').onclick = () => { if (typeof scan === 'function') scan({ silent: true }); };
  const img = p => p ? 'https://www.bungie.net' + esc(p) : '';
  const ENGRAM_BUCKET = 375726501;
  // 05M Phase 1 acceptance (owner approval, Dec 21 2026): read only, from data this page already captured
  // in pmCapture's own c.inv (no second fetch, no second inventory record) -- engrams are a separate bucket
  // from the postmaster (NO_VAULT already lists 375726501 for exactly this reason), so this is shown next to
  // Postmaster, never counted toward its n/21, and never offered a pull/transfer/equip/decrypt action: only
  // the Cryptarch can open one. Carried here (not in the postmaster), same per-character engrams the
  // Inventory section (core.js readInventory) already shows elsewhere.
  function engramsHtml(c){
    const items = c.inv.filter(x => x.bucket === ENGRAM_BUCKET);
    if (!items.length) return '';
    return '<div class="pmengrams"><div class="dim-lbl">Engrams (not Postmaster -- open at the Cryptarch)</div><div class="pmerow">' +
      items.map(it => { const d = pmDef(it.hash); return '<span class="pmeng" title="' + esc(d.n + (it.qty > 1 ? ' ×' + it.qty : '')) + '">' +
        (d.i ? '<img decoding="async" src="' + img(d.i) + '" alt="">' : '<span class="pmnoimg"></span>') + (it.qty > 1 ? '<b>' + it.qty + '</b>' : '') + '</span>'; }).join('') + '</div></div>';
  }
  window.engramsHtml = engramsHtml;
  // the item's restrictions for the drawer: read once, then the drawer draws again
  const ruleAsked = new Set();
  function pmRule(h){
    const r = ruleKnown(h);
    if (!r && !ruleAsked.has(h)){ ruleAsked.add(h); itemRules(h).then(x => { if (!x) ruleAsked.delete(h); else if ((x.inGame || x.noMove || x.noActions) && !$('pmPanel').classList.contains('hidden')) pmRender(); }); }
    return r;
  }
  function pmRender(){
    const pmLbl = it => { const L = it.id !== '0' && typeof savedLabel === 'function' ? savedLabel(it.id) : null;
      return L ? '<span class="vlabel ' + L.cls + '" title="' + esc(L.label + (L.low ? ' (low confidence)' : '') + (L.prot ? ', protected' : '')) + '">' + esc(L.tag) + '</span>' + (L.low ? '<span class="vlabel low" title="Low confidence: not safe to act on alone">?</span>' : '') + (L.short ? '<span class="mgshort">' + esc(L.short + ' · ' + modeDecide(L.split).text) + '</span>' : '') : ''; };
    const list = $('pmList');
    if (!pm){ list.innerHTML = '<div class="sev info">Sign in and load the page to read your postmaster.</div>'; return; }
    list.innerHTML = pm.chars.map(c => {
      const n = c.items.length, lvl = pmLevel(n);
      return '<div class="pmchar ' + lvl + '"><div class="pmhead"><b>' + esc(c.name) + '</b><span class="pmcount' + (lvl ? ' hot' : '') + '">' + pmLabel(n) + '</span><span style="flex:1"></span>' +
        (n ? '<button class="ghost pmall" data-pmall="' + esc(c.id) + '" title="Pull everything to your ' + esc(c.name) + '">Pull all</button><button class="ghost pmall" data-pmallv="' + esc(c.id) + '" title="Send everything that can go to the vault there (pulled through your ' + esc(c.name) + ')">All to vault</button>' : '') + '</div>' +
        (n ? c.items.map((it, ix) => { const d = pmDef(it.hash), rule = pmRule(it.hash), stuck = !!pullWhy(rule);
          return '<div class="pmrow"' + (it.id !== '0' ? ' data-roll="' + esc(it.id) + '" data-rh="' + it.hash + '"' : '') + '>' + (d.i ? '<img decoding="async" src="' + img(d.i) + '" alt="">' : '<span class="pmnoimg"></span>') + '<span class="pmname">' + esc(d.n) + (it.qty > 1 ? ' <span class="dim-lbl">×' + it.qty + '</span>' : '') + pmLbl(it) + (stuck ? '<span class="pmwhy">' + esc(pullWhy(rule)) + '</span>' : '') + '</span>' +
            (stuck ? '' : '<button class="ghost pmone" data-pmc="' + esc(c.id) + '" data-pmi="' + ix + '" title="Pull to your ' + esc(c.name) + '">Pull</button>' +
              (rule && rule.noMove ? '' : '<button class="ghost pmone" data-pmc="' + esc(c.id) + '" data-pmv="' + ix + '" title="Send to the vault">Vault</button>')) + '</div>'; }).join('')
          : '<div class="dim-lbl pmempty">Empty</div>') + engramsHtml(c) + '</div>';
    }).join('') + '<div class="dim-lbl" style="padding:6px 4px">Read ' + new Date(pm.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '</div>';
    list.querySelectorAll('[data-pmi]').forEach(b => b.onclick = () => pmPull(b.dataset.pmc, [c => c.items[+b.dataset.pmi]], b));
    list.querySelectorAll('[data-pmall]').forEach(b => b.onclick = () => pmPull(b.dataset.pmall, null, b));
    list.querySelectorAll('[data-pmv]').forEach(b => b.onclick = () => pmPull(b.dataset.pmc, [c => c.items[+b.dataset.pmv]], b, true));
    list.querySelectorAll('[data-pmallv]').forEach(b => b.onclick = () => pmPull(b.dataset.pmallv, null, b, true));
  }
  let pmBusy = false;
  const NO_ROOM = /no item slots|NoRoomInDestination|no room/i;
  // buckets whose items can't go to the vault: Engrams, Pursuits (quests and bounties), Subclass, Clan banners
  const NO_VAULT = new Set([375726501, 1345459588, 3284755031, 4292445962]);
  const makeRoomOn = () => ls.get('pmMakeRoom') !== '0';
  // which inventory bucket a postmaster item goes to
  async function destBucket(h){
    const d = state.defs && state.defs[h];
    if (d && d.b) return d.b;
    try { const x = await ent('DestinyInventoryItemDefinition', h); return ((x && x.inventory) || {}).bucketTypeHash || 0; } catch { return 0; }
  }
  // free one slot in that bucket: move the least valuable unlocked item there to the vault
  // still: is the click this is for still wanted and not an old one (core.js settleItem)? Asked right before anything moves
  async function makeRoom(ch, bucket, bind, still){
    if (!bucket || NO_VAULT.has(bucket)) return { err: bucket === 375726501 ? 'your engrams are full (open some in game)' : 'that slot can\'t be emptied into the vault', readonly: true };
    const rank = x => { const d = state.defs && state.defs[x.hash]; return [(d && d.tier) || 0, x.power]; };
    const cands = ch.inv.filter(x => x.bucket === bucket && !x.locked && !invOpen(x.id))
      .sort((a, b) => { const ra = rank(a), rb = rank(b); return ra[0] - rb[0] || ra[1] - rb[1]; });
    // only a candidate whose definition was read and allows it: never a guess about somebody's gear
    let x = null;
    for (const c of cands){ const r = await itemRules(c.hash); if (r && !r.noMove && !r.noActions){ x = c; break; } }
    if (!x) return { err: 'nothing in that slot on your ' + ch.name + (cands.length ? ' can be moved to the vault, or checked' : ' is unlocked'), readonly: true };
    try {
      await mayChangeNow(bind, still);
      await bungieAction('/Destiny2/Actions/Items/TransferItem/', { itemReferenceHash: x.hash, stackSize: x.qty, transferToVault: true, itemId: x.id, characterId: ch.id, membershipType: state.acct.membershipType }, { bind, still });
    } catch (e){ return { err: NO_ROOM.test(e.message || '') ? 'your vault is full too' : 'couldn\'t move ' + pmDef(x.hash).n + ' to the vault (' + e.message + ')', ambiguous: !!e.ambiguous, readonly: !!e.readonly, stale: !!e.stale, held: !!e.held }; }
    const at = ch.inv.findIndex(y => y === x), same = at >= 0 ? at : ch.inv.findIndex(y => y.id === x.id && y.hash === x.hash);
    if (same >= 0) ch.inv.splice(same, 1);
    const g = x.id !== '0' && state.gear && state.gear.get(x.id); if (g){ g.charId = null; g.loc = 'Vault'; }
    const own = x.id !== '0' && typeof byId === 'function' ? byId(x.id) : null; if (own){ own.charId = null; own.loc = 'Vault'; if ('where' in own) own.where = 'vault'; }
    return { moved: pmDef(x.hash).n + (x.qty > 1 ? ' ×' + x.qty : '') };
  }
  // Is that bucket on the character already full? Bucket sizes come from DestinyInventoryBucketDefinition
  // (itemCount includes the equipped item for equippable buckets). Only used for instanced items: a stack can merge
  // into one the character already has, so stacks rely on Bungie's no-room answer instead.
  async function bucketFull(ch, bucket){
    if (!bucket) return false;
    let d = null; try { d = await ent('DestinyInventoryBucketDefinition', bucket); } catch {}
    const cap = d && d.itemCount; if (!cap) return false;
    const used = ch.inv.filter(x => x.bucket === bucket).length + (d.category === 3 && ch.eq && ch.eq.has(bucket) ? 1 : 0);
    return used >= cap;
  }
  // make room for one postmaster item on a character, before the pull (force = Bungie already said there's no room)
  async function ensureRoom(cid, hash, instanced, force, bind, still){
    bind = bind || actBind();
    if (!pm || ls.get('pmMakeRoom') === '0') return {};
    const ch = pm.chars.find(c => c.id === cid); if (!ch) return {};
    const bucket = await destBucket(hash);
    if (!force && !(instanced && await bucketFull(ch, bucket))) return {};
    return makeRoom(ch, bucket, bind, still);
  }
  // after a pull the item takes a slot: keep the count right for the next item in Pull all
  function landed(cid, it, bucket){ const ch = pm && pm.chars.find(c => c.id === cid); if (!ch) return;
    ch.items = ch.items.filter(x => !(x.id === it.id && x.hash === it.hash && (it.id !== '0' || x.qty === it.qty)));
    if (bucket && !(it.id !== '0' && ch.inv.some(x => x.id === it.id))) ch.inv.push({ id: it.id, hash: it.hash, qty: it.qty, bucket, locked: false, power: 0 });
    pmButton(); if (!$('pmPanel').classList.contains('hidden')) pmRender(); }
  // the item cards on Weapons, Armor and Vault pull from the postmaster through this too
  window.pmEnsureRoom = (cid, hash, instanced, force, bind, still) => ensureRoom(cid, hash, instanced, force, bind, still);
  // an accepted change: the Postmaster list and the shared gear record follow the view
  // Not while a Postmaster run or a move is going on: those keep the records themselves, and a redraw from the last
  // answer would make them count an item twice.
  let redrawT = 0;
  function redrawPm(){
    clearTimeout(redrawT);
    if (!lastProfile || !mine() || !lastProfile.profileInventory || !lastProfile.profileInventory.data) return;
    if (pmBusy || (window.InvModel && InvModel.isBusy())){ redrawT = setTimeout(redrawPm, 300); return; }
    const v = invView(lastProfile);
    // stacks (id '0') never enter the ledger: what was pulled or moved since that answer stays as this page knows it
    const stacks = new Map(((pm && pm.chars) || []).map(c => [c.id, { items: c.items.filter(x => x.id === '0'), inv: c.inv.filter(x => x.id === '0') }]));
    try {
      pmCapture(v); state.gear = new Map(gearFromProfile(v).map(g => [g.id, g]));
      if (pm && stacks.size){
        for (const c of pm.chars){ const b = stacks.get(c.id); if (!b) continue;
          for (const part of ['items', 'inv']) c[part] = c[part].filter(x => x.id !== '0').concat(b[part]); }
        pmButton(); if (!$('pmPanel').classList.contains('hidden')) pmRender();
      }
    } catch (err){ console.warn('inventory', err); }
  }
  window.addEventListener('d2rc:inventory', e => { if (!e.detail.rescan) redrawPm(); });
  window.addEventListener('d2rc:account', () => { lastProfile = null; });
  // only Bungie's own refusal (1642 DestinyNoRoomInDestination) makes room and sends again; wording never does
  window.pmIsNoRoom = e => !!e && !e.ambiguous && e.code === 1642;
  // Character page postmaster card: send one item to the vault through the same path
  window.pmToVault = (cid, id, hash, btn) => { const ch = pm && pm.chars.find(c => c.id === cid); if (!ch) return Promise.resolve();
    const ix = ch.items.findIndex(x => x.hash === hash && (!id || x.id === id)); if (ix < 0) return Promise.resolve();
    return pmPull(cid, [c => c.items[ix]], btn || document.createElement('button'), true); };
  window.pmLanded = async (cid, it) => landed(cid, it, await destBucket(it.hash));
  // an item left a character (sent to the vault): free its slot in the model
  window.pmLeft = (cid, id) => { const ch = pm && pm.chars.find(c => c.id === cid); if (ch && id) ch.inv = ch.inv.filter(x => x.id !== id); };
  // Bungie has no direct postmaster-to-vault move: "Vault" pulls the item to that character first, then sends it on
  // to the vault (the same two steps the game does). Engrams and quest items can't go to the vault, so they stay put.
  async function pmPull(cid, pick, btn, toVault){
    if (pmBusy) return;
    if (!state.acct || !auth.valid()){ setStatus('Sign in with Bungie (top right) to pull from the postmaster.', true); return; }
    const bind = actBind();   // the account that started the run
    const no = await writeWhyNow(); if (no){ setStatus(no, true); return; }   // 05H readonly enforcement, and a browser that cannot send safely: said once
    if (pmBusy || !actOk(bind)) return;   // another run or another account while the setting was read
    const ch = pm.chars.find(c => c.id === cid); if (!ch) return;
    const items = pick ? pick.map(f => f(ch)).filter(Boolean) : ch.items.slice();
    pmBusy = true; btn.disabled = true; btn.textContent = '…';
    let ok = 0, vaulted = 0; const fails = [], moved = [], skips = [];
    let still = null;   // for the item at hand: not an old one, a computer asleep in between (core.js freshClick)
    const pull = async it => { await mayChangeNow(bind, still); return bungieAction('/Destiny2/Actions/Items/PullFromPostmaster/', { itemReferenceHash: it.hash, stackSize: it.qty, itemId: it.id, characterId: cid, membershipType: state.acct.membershipType }, { bind, still }); };
    const began = runBegins(); let stopped = false, unsure = false;   // unsure: a change was not confirmed, so the run ends there
    const noRoom = r => roomError('NoRoom: ' + r.err, r);
    for (const it of items){
      if (unsure) break;
      // the setting (or the account) can change during a long run: checked again before every item; nothing more is sent
      stopped = await runMayGoOn(bind, began); if (stopped) break;
      still = freshClick(Date.now());
      try {
        // what Bungie does not allow is skipped before anything else is read, moved or sent
        const rule = await itemRules(it.hash);
        if (!rule){ fails.push(pmDef(it.hash).n + ': its restrictions could not be checked, so nothing was sent'); continue; }
        if (pullWhy(rule)){ skips.push(pmDef(it.hash).n + ': ' + pullWhy(rule)); continue; }
        if (toVault && rule.noMove){ skips.push(pmDef(it.hash).n + ': ' + NO_MOVE_WHY); continue; }
        const bucket = await destBucket(it.hash);
        if (toVault && NO_VAULT.has(bucket)) throw new Error('NoRoom: ' + (bucket === 375726501 ? 'engrams' : 'this') + ' can\'t go to the vault (use Pull instead)');
        assertFree(it, cid);   // a blocked item moves nothing aside
        // empty a slot first when we can already see the bucket is full
        const pre = await ensureRoom(cid, it.hash, it.id !== '0', false, bind, still);
        if (pre.err) throw noRoom(pre);
        if (pre.moved){ moved.push(pre.moved); await new Promise(res => setTimeout(res, 300)); }
        try { await pull(it); }
        catch (e){
          if (!window.pmIsNoRoom(e) || !makeRoomOn()) throw e;
          const r = await ensureRoom(cid, it.hash, it.id !== '0', true, bind, still);
          if (r.err) throw noRoom(r);
          if (r.moved) moved.push(r.moved);
          await new Promise(res => setTimeout(res, 300));
          await pull(it);
        }
        landed(cid, it, bucket); ok++;
        if (toVault){
          await new Promise(res => setTimeout(res, 300));
          try {
            await mayChangeNow(bind, still);
            await bungieAction('/Destiny2/Actions/Items/TransferItem/', { itemReferenceHash: it.hash, stackSize: it.qty, transferToVault: true, itemId: it.id, characterId: cid, membershipType: state.acct.membershipType }, { bind, still });
            ch.inv = ch.inv.filter(x => !(x.id === it.id && x.hash === it.hash)); vaulted++;
            const gv = it.id !== '0' && state.gear && state.gear.get(it.id); if (gv){ gv.charId = null; gv.loc = 'Vault'; }
            const ov = it.id !== '0' && typeof byId === 'function' ? byId(it.id) : null; if (ov){ ov.charId = null; ov.postmaster = false; ov.loc = 'Vault'; if ('where' in ov) ov.where = 'vault'; }
          } catch (e){ unsure = !!e.ambiguous; fails.push(pmDef(it.hash).n + ': pulled to your ' + ch.name + ' but couldn\'t go on to the vault (' + (NO_ROOM.test(e.message || '') ? 'vault full' : e.message) + ')'); }
          continue;
        }
        const g = it.id !== '0' && state.gear && state.gear.get(it.id); if (g){ g.postmaster = false; g.loc = ch.name; }
        const own = it.id !== '0' && typeof byId === 'function' ? byId(it.id) : null; if (own){ own.postmaster = false; own.loc = ch.name; if ('where' in own) own.where = cid; }
      } catch (e){
        const m = e.message || '';
        const why = /^NoRoom: /.test(m) ? m.slice(8) : NO_ROOM.test(m) ? 'no room on your ' + ch.name + (makeRoomOn() ? '' : ' (turn on "Make room" to move something to the vault)') : /cannot|not allowed|NotTransferrable/i.test(m) ? 'can\'t be pulled (pick it up in game)' : m;
        fails.push(pmDef(it.hash).n + ': ' + why);
        unsure = !!e.ambiguous;
      }
      await new Promise(r => setTimeout(r, 250));
    }
    pmBusy = false; pmButton(); pmRender();
    // another account is loaded now: nothing about the first one's items is said under it
    if (!actOk(bind)){ setStatus('Stopped: the signed-in account changed. Nothing more was sent.', true); return; }
    if (stopped) setStatus(RUN_ENDS[stopped].trim().replace(/\.$/, '') + (ok ? ' (' + ok + ' done before that)' : '') + '.', true);
    if (toVault && vaulted) toast('Sent ' + vaulted + ' item' + (vaulted > 1 ? 's' : '') + ' from the postmaster to the vault');
    else if (ok && !toVault) toast('Pulled ' + ok + ' item' + (ok > 1 ? 's' : '') + ' to your ' + ch.name + (moved.length ? ', moved ' + moved.length + ' to the vault to make room' : ''));
    if (fails.length) setStatus((unsure ? 'Stopped: Bungie did not confirm a change. Nothing more was sent. Check it before doing it again.\n' : '') + (moved.length ? 'Moved to the vault to make room: ' + moved.join(', ') + '\n' : '') + 'Some items stayed in the postmaster:\n' + fails.slice(0, 6).join('\n') + (fails.length > 6 ? '\n+' + (fails.length - 6) + ' more' : ''), true);
    else if (moved.length) setStatus('Moved to the vault to make room: ' + moved.join(', '));
    if (skips.length){ const said = skips.length + ' skipped:\n' + skips.slice(0, 6).join('\n') + (skips.length > 6 ? '\n+' + (skips.length - 6) + ' more' : '');
      if (fails.length) toast(said); else setStatus((ok ? (toVault ? 'Sent ' + vaulted : 'Pulled ' + ok) + ', ' : '') + said, true); }
    if ((ok || moved.length) && typeof render === 'function') try { render(); } catch {}
  }

  /* ---- roll inspector: hover (mouse) or tap any element with data-roll="<itemInstanceId>" data-rh="<itemHash>" ----
     Used by the Postmaster panel and the Vault page. Reads the one item with components 300 (instance), 304 (stats)
     and 305 (sockets), then names the plugs and stats from the manifest. Cached per item for the life of the page. */
  const rollCache = new Map();
  const { SKIP_PLUG, liteCat: LITE_CAT } = ItemModel;   // what a socket and a plug are (itemmodel.js, shared with the detail view)
  const NOBAR = new Set([4284893193, 3871231066, 447667954, 2961396640, 1931675084, 2715839340, 925767036]);
  const POWER_STAT_H = 1935470627;
  const rpop = document.createElement('div'); rpop.className = 'rollpop hidden'; rpop.id = 'rollPop'; document.body.appendChild(rpop); if (typeof watchItemPanel === 'function') watchItemPanel(rpop);
  // ---- speed: DIM-style. Pages that load profile components 304/305/310 hand every roll to trackDrops, so most
  // popups need no request at all. Plug names, icons and types come from the lite manifest each page already has
  // (state.defs), so the card draws at once; full definitions (descriptions, editable mod sockets) fill in after
  // from the IndexedDB cache or Bungie, and the card redraws in place.
  let profIC = null;
  const profChar = {}, statNames = {}, statDefsS = {};
  window.rollCapture = function(p){
    const ic = (p && p.itemComponents) || {};
    if (!ic.sockets || !ic.sockets.data) return;
    profIC = { at: Date.now(), sockets: ic.sockets.data, reuse: (ic.reusablePlugs || {}).data || {}, stats: (ic.stats || {}).data || {}, inst: (ic.instances || {}).data || {} };
    for (const k of ['characterInventories', 'characterEquipment']){ const d = (p[k] || {}).data || {}; for (const cid in d) for (const it of d[cid].items || []) if (it.itemInstanceId) profChar[it.itemInstanceId] = cid; }
    rollCache.clear();
    // stat names for every stat on every item, in the background, so the first card doesn't wait for them
    const keys = new Set(); for (const id in profIC.stats) for (const k in (profIC.stats[id].stats || {})) keys.add(+k);
    const go = () => ensureStatNames([...keys]);
    (window.requestIdleCallback || setTimeout)(go, 300);
  };
  // a perk change made elsewhere on the page (Apply god perks): the next popup reads this item fresh
  /* After a perk or mod change: the card is redrawn from what Bungie just showed for the copy (no extra request), then its
     stats are read once in the background (perks change stats). An open Apply god perks panel stays open. */
  window.rollForget = async (id, live) => {
    rollCache.delete(id);
    const prev = srcs.get(id) || (profIC && profIC.sockets[id] ? { sockets: profIC.sockets[id].sockets || [] } : null);
    if (live && prev){
      const sockets = (prev.sockets || []).map((x, k) => Object.assign({}, x, { plugHash: live.sockets[k] ? live.sockets[k].h : x.plugHash, isEnabled: live.sockets[k] ? live.sockets[k].enabled : x.isEnabled }));
      const reuse = {}; for (const k in live.reusable) reuse[k] = live.reusable[k].map(p => ({ plugItemHash: p.h, canInsert: p.canInsert, enabled: p.enabled }));
      if (profIC){ profIC.sockets[id] = { sockets }; profIC.reuse[id] = { plugs: reuse }; }
      const s0 = srcs.get(id); if (s0){ s0.sockets = sockets; s0.reuse = reuse; if (live.charId) s0.charId = live.charId; s0.at = Date.now(); }
      if (profIC) (profIC.atBy || (profIC.atBy = {}))[id] = Date.now();
    } else if (profIC) delete profIC.sockets[id];
    const boxes = [...document.querySelectorAll('[data-rollbox="' + CSS.escape(id) + '"]')];
    const hash = (state.gear && state.gear.get(id) || {}).hash || (boxes[0] && boxes[0].dataset.rh);
    if (boxes.length && hash){ try { const nx = await readRoll(id, +hash); boxes.forEach(b => { if (b.isConnected) replaceBox(b, rollHtml(nx)); }); if (rollFor && !rpop.classList.contains('hidden')) placeRoll(rollFor); } catch (e){ /* next open reads it */ } }
    // stats after the change, in the background
    if (live && state.acct && boxes.length) bungie('/Destiny2/' + state.acct.membershipType + '/Profile/' + state.acct.membershipId + '/Item/' + id + '/?components=304', null, false, { timeout: 15000 }).then(r => {
      const stats = ((r.stats || {}).data || {}).stats; if (!stats) return;
      if (profIC && profIC.stats) profIC.stats[id] = { stats }; const s1 = srcs.get(id); if (s1) s1.stats = stats;
      rollCache.delete(id);
      const bx = [...document.querySelectorAll('[data-rollbox="' + CSS.escape(id) + '"]')];
      if (bx.length && hash) readRoll(id, +hash).then(nx => bx.forEach(b => { if (b.isConnected && !b.querySelector('.rp-modlist:not(.hidden)')) replaceBox(b, rollHtml(nx)); })).catch(() => {});
    }).catch(() => {});
  };
  // the roll data of one copy (read once, then kept): for the shared panel and perk clicks
  window.rollSrc = async (id, hash) => { if (!srcs.has(id)) await readRoll(id, hash); return srcs.get(id) || null; };
  // sign out or another account: nothing read for the previous account may show in a popup or the postmaster panel
  window.addEventListener('d2rc:account', () => {
    profIC = null; rollCache.clear(); PEND.clear(); for (const k in profChar) delete profChar[k];
    pm = null; try { pmButton(); if (!$('pmPanel').classList.contains('hidden')) pmRender(); } catch {}
    rpop.classList.add('hidden');
    lastRead = null;   // M21: a switched or signed-out account never shows the previous account's read age
    try { renderStream(); } catch {}
  });
  const RAR_NAME = { 6: 'Exotic', 5: 'Legendary', 4: 'Rare', 3: 'Uncommon', 2: 'Common' };
  async function ensureStatNames(keys){
    const miss = keys.filter(h => !(h in statNames));
    if (miss.length){ try { const d = await entMany('DestinyStatDefinition', miss); for (const h of miss){ statNames[h] = ((d[h] || {}).displayProperties || {}).name || ''; statDefsS[h] = d[h]; } } catch { for (const h of miss) statNames[h] = statNames[h] || ''; } }
  }
  function buildRoll(id, hash, src, P, entries, head){
    const { stats, ins } = src, rows = ItemModel.rows(src, P, entries);
    const st = Object.values(stats).filter(x => x.statHash !== POWER_STAT_H).map(x => ({ h: x.statHash, n: statNames[x.statHash] || '', v: x.value })).filter(x => x.n);
    return { id, hash, charId: src.charId, vendor: !!src.vendor, split: src.split || null, name: head.name, icon: head.icon, type: head.type, power: /subclass/i.test(head.type || '') || !ins.primaryStat ? 0 : ins.primaryStat.value, tier: ins.gearTier || 0, rows, stats: st, copy: copyOf(src), names: namesOf(src, P), at: src.at || 0 };
  }
  // the copy as Bungie reports it, for the shared states (itemmodel.js copyState): no reusable plugs at all = not known
  function copyOf(src){
    const cur = {}, reuse = {};
    (src.sockets || []).forEach((x, ix) => { if (x.plugHash) cur[ix] = x.plugHash; });
    for (const k in (src.reuse || {})) reuse[k] = src.reuse[k].map(o => ({ h: o.plugItemHash, can: !src.vendor && o.canInsert !== false && o.enabled !== false }));
    return { cur, reuse: Object.keys(reuse).length ? reuse : null };
  }
  function namesOf(src, P){
    const out = {};
    (src.sockets || []).forEach((x, ix) => { for (const h of [x.plugHash].concat(((src.reuse || {})[ix] || []).map(o => o.plugItemHash))) if (h && !(h in out)) out[h] = (P(h) || {}).n || ''; });
    return out;
  }
  async function fullRoll(id, hash, src, hashes){
    const [plugs, item] = await Promise.all([
      hashes.size ? entMany('DestinyInventoryItemDefinition', [...hashes]) : {},
      ent('DestinyInventoryItemDefinition', hash).catch(() => null)]);
    const L = state.defs || {};
    const P = h => { const d = plugs[h]; if (!d || !(d.displayProperties || {}).name){ const l = L[h]; return l && l.n ? { h, n: l.n, i: l.i || '', t: l.t || '', desc: '', enh: /enhanced/i.test(l.t || ''), cat: LITE_CAT(l.t || '') } : null; } const cat = ((d.plug || {}).plugCategoryIdentifier) || '';
      return { h, n: d.displayProperties.name, i: d.displayProperties.icon || '', t: d.itemTypeDisplayName || '', desc: d.displayProperties.description || '', enh: /enhanced/i.test(d.itemTypeDisplayName || ''), cat }; };
    const dp = (item && item.displayProperties) || {};
    return buildRoll(id, hash, src, P, ((item && item.sockets) || {}).socketEntries || [], { name: dp.name || pmDef(hash).n, icon: dp.icon || '', type: (item && item.itemTypeAndTierDisplayName) || '' });
  }
  const srcs = new Map();   // id -> the roll data last read (for the shared Apply god perks panel and perk clicks)
  async function readRoll(id, hash){
    if (rollCache.has(id)) return rollCache.get(id);
    const job = (async () => {
      let src;
      // vendor stock (vendors.html): the roll comes from the vendor response, no request needed
      if (/^v:/.test(id)){ src = typeof window.vendorRoll === 'function' && window.vendorRoll(id); if (!src) throw new Error('Load vendors again to see this roll.'); }
      else if (!state.acct || !auth.valid()) throw new Error('Sign in to see the roll.');
      const c = !src && profIC && profIC.sockets[id];
      if (src){}
      else if (c && profIC.stats[id]) src = { sockets: c.sockets || [], reuse: (profIC.reuse[id] || {}).plugs || {}, stats: (profIC.stats[id] || {}).stats || {}, ins: profIC.inst[id] || {}, charId: profChar[id] || null, at: (profIC.atBy || {})[id] || profIC.at };
      else {
        // 300 instance, 304 stats, 305 sockets, 310 reusable plugs (the other perks you can switch to, like DIM's columns)
        const r = await bungie('/Destiny2/' + state.acct.membershipType + '/Profile/' + state.acct.membershipId + '/Item/' + id + '/?components=300,304,305,310');
        src = { sockets: ((r.sockets || {}).data || {}).sockets || [], reuse: ((r.reusablePlugs || {}).data || {}).plugs || {}, stats: ((r.stats || {}).data || {}).stats || {}, ins: (r.instance || {}).data || {}, charId: r.characterId || null, at: Date.now() };
      }
      if (!/^v:/.test(id)) srcs.set(id, src);
      const hashes = new Set();
      src.sockets.forEach((x, ix) => { if (x.plugHash) hashes.add(x.plugHash); (src.reuse[ix] || []).forEach(o => hashes.add(o.plugItemHash)); });
      await ensureStatNames(Object.keys(src.stats).map(Number));
      const L = state.defs || {}, lite = h => L[h] && L[h].n;
      if (lite(hash) && [...hashes].every(lite)){
        const P = h => { const d = L[h]; return d && d.n ? { h, n: d.n, i: d.i || '', t: d.t || '', desc: '', enh: /enhanced/i.test(d.t || ''), cat: LITE_CAT(d.t || '') } : null; };
        const d = L[hash];
        const fast = buildRoll(id, hash, src, P, [], { name: d.n, icon: d.i || '', type: [RAR_NAME[d.tier], d.t].filter(Boolean).join(' ') });
        // descriptions and editable mod sockets: fill in, then redraw the open card in place (unless a mod list is open)
        fullRoll(id, hash, src, hashes).then(full => {
          if (rollCache.get(id) !== job) return;
          rollCache.set(id, Promise.resolve(full));
          document.querySelectorAll('[data-rollbox="' + CSS.escape(id) + '"]').forEach(box => { if (!box.querySelector('.rp-modlist:not(.hidden)')) replaceBox(box, rollHtml(full)); });
        }).catch(() => {});
        return fast;
      }
      return fullRoll(id, hash, src, hashes);
    })();
    rollCache.set(id, job);
    job.catch(() => rollCache.delete(id));
    return job;
  }
  // swap a roll card for a new one; an Apply god perks panel open in it moves to the new card with its state
  function replaceBox(box, html){
    const m = box.querySelector('.rp-apmount'), host = m && m.__host;
    const sts = [...box.querySelectorAll('.rp-cols .rp-col')].map(c => { const st = c.querySelector('.rp-st'); return st ? st.cloneNode(true) : null; });   // perk click results stay visible
    const tmp = document.createElement('div'); tmp.innerHTML = html; const nb = tmp.firstElementChild; if (!nb) return box;
    box.replaceWith(nb);
    nb.querySelectorAll('.rp-cols .rp-col').forEach((c, k) => { if (sts[k]) c.appendChild(sts[k]); });
    if (host && window.PerkPanel){ const b = nb.querySelector('[data-apopen]'); if (b) b.remove(); const nm = nb.querySelector('.rp-apmount'); if (nm) PerkPanel.mount(nm, host); }
    return nb;
  }
  const pic = (o, cls) => o.i ? '<img decoding="async" class="' + (cls || '') + '" src="' + img(o.i) + '" alt="">' : '<span class="rp-noimg ' + (cls || '') + '"></span>';
  /* The saved evaluation for this exact copy with what this page knows now (Task 03D): the tier in this card's header,
     lock, equipped and saved loadouts. Weapons: weaponeval.js result (weaponview.js); armor: Armor Triage (armorview.js). */
  function liveOf(x){
    const g = state.gear && state.gear.get ? state.gear.get(x.id) : null;
    const pg = typeof byId === 'function' ? byId(x.id) : null;
    const src = pg && pg.id === x.id ? pg : g;
    const b = { hash: +x.hash || 0, name: x.name, type: x.type, tier: x.tier || 0, power: x.power || 0 };
    if (src){ Object.assign(b, { locked: !!src.locked, equipped: !!src.equipped, loc: src.loc || '', where: src.postmaster ? 'pm' : src.charId ? 'char' : 'vault' });
      if (src.loadout === true || src.loadout === false) b.loadout = src.loadout;
      if (src.rar || src.tier) b.rar = src.rar || src.tier;
      if (src.cls != null) b.cls = src.cls; if (src.bucket || src.b) b.bucket = src.bucket || src.b; if (src.set) b.set = src.set; }
    return b;
  }
  function evalSummary(x){
    if (x.vendor) return '';
    const d = state.defs && state.defs[x.hash];
    const armor = d ? d.it === 2 : !!(window.ArmorView && ArmorView.saved(x.id));
    if (armor && window.ArmorView){ const b = liveOf(x); if (d){ if (b.cls == null) b.cls = d.c; if (!b.bucket) b.bucket = d.b; if (!b.rar) b.rar = d.tier; } return ArmorView.summaryHtml(ArmorView.fromSaved(x.id, b)); }
    if (window.WeaponView && window.WeaponEval && WeaponEval.saved(x.id)) return WeaponView.summaryHtml(WeaponView.fromSaved(x.id, liveOf(x)));
    return '';
  }
  /* 05L: a click on a perk or a mod only selects it. Nothing is sent until you press Apply and confirm the exact change.
     Selections are per copy, for the account that made them, kept across redraws, never applied on close. */
  const PEND = new Map();   // id -> { owner, hash, perks: { socketIndex: {h, n, from} }, mods: { socketIndex: {h, n, from, cost, was, material} } }
  function pendOf(id, make, hash){
    let p = PEND.get(id);
    if (p && p.owner !== acctOwnerNow()){ PEND.delete(id); p = null; }
    if (!p && make){ p = { owner: acctOwnerNow(), hash: +hash, perks: {}, mods: {} }; PEND.set(id, p); }
    return p;
  }
  // drop what Bungie no longer offers or what the copy already has (a no-op is never sent)
  function prunePend(x){
    const p = pendOf(x.id); if (!p) return null;
    for (const ix in p.perks){ const r = x.rows.find(r => r.ix === +ix); if (!r || r.act.h === p.perks[ix].h || !r.opts.some(o => o.h === p.perks[ix].h && o.can)) delete p.perks[ix]; }
    for (const ix in p.mods){ const r = x.rows.find(r => r.ix === +ix); if (!r || r.act.h === p.mods[ix].h) delete p.mods[ix]; }
    if (!Object.keys(p.perks).length && !Object.keys(p.mods).length){ PEND.delete(x.id); return null; }
    return p;
  }
  function energyLine(x, mods){
    const en = (srcs.get(x.id) || {}).ins, e = en && en.energy;
    const list = Object.values(mods);
    if (!e || !(e.energyCapacity >= 0) || !(e.energyUsed >= 0) || list.some(m => m.cost == null || m.was == null)) return { text: 'Energy after the change: not known from this read. Bungie refuses a mod that does not fit.', over: false };
    const after = e.energyUsed + list.reduce((a, m) => a + m.cost - m.was, 0);
    return { text: 'Energy ' + e.energyUsed + ' of ' + e.energyCapacity + ' now, ' + after + ' of ' + e.energyCapacity + ' after' + (after > e.energyCapacity ? ': does not fit' : ''), over: after > e.energyCapacity };
  }
  function pendHtml(x){
    const p = prunePend(x); if (!p || cardsReadOnly()) return '';
    const part = (kind, title, apply, reset, extra, off) => { const l = Object.values(p[kind]); if (!l.length) return '';
      return '<div class="rp-pg" data-pendkind="' + kind + '"><b>' + title + ' (not applied)</b>' + l.map(c => '<div class="rp-pl"><span>' + esc(c.from) + '</span> <span aria-label="to">→</span> <b>' + esc(c.n) + '</b>' + (c.cost != null ? ' <small>' + c.cost + ' energy</small>' : '') + '</div>').join('') +
        (extra ? '<small>' + esc(extra) + '</small>' : '') + '<div class="rp-pa"><button type="button" class="primary" data-pendapply="' + kind + '" data-pid="' + esc(x.id) + '"' + (off ? ' disabled' : '') + '>' + apply + '</button><button type="button" class="ghost" data-pendreset="' + kind + '" data-pid="' + esc(x.id) + '">' + reset + '</button></div></div>'; };
    return (perksOn() ? part('perks', 'Selected perks', 'Apply selected perks in game', 'Reset to current perks') : '') +
      (modChangesOn() ? part('mods', 'Selected mod' + (Object.keys(p.mods).length > 1 ? 's' : ''), 'Apply selected mod' + (Object.keys(p.mods).length > 1 ? 's' : ''), 'Reset to current mods', energyLine(x, p.mods).text, energyLine(x, p.mods).over) : '');
  }
  // where this copy is, as the page that holds it says
  function locOf(x){
    const g = (state.gear && state.gear.get && state.gear.get(x.id)) || (typeof byId === 'function' ? byId(x.id) : null);
    return g && g.loc ? g.loc : '';
  }
  function rollHtml(x){
    const frame = x.rows.filter(r => r.kind === 'frame'), perks = x.rows.filter(r => r.kind === 'perk'), mods = x.rows.filter(r => r.kind === 'mod');
    const swap = (r, o) => esc(x.id + '|' + r.ix + '|' + o.h + '|' + x.hash);
    // 05H hotfix: armor sockets with several options (tuning and the like) are shown, never offered as a perk switch: the
    // app changes weapon perks only (armor mods have their own editor below)
    const isArmor = !!(state.defs && state.defs[x.hash] && state.defs[x.hash].it === 2);
    // 05H readonly enforcement: a read only page (Loadouts, Studio, Armor Optimizer) never offers a live editor; elsewhere
    // perks follow Apply god perks and mods follow Allow In-Game Changes (each checked again at the click and the write)
    const ro = cardsReadOnly(), perkEdit = !ro && perksOn(), modEdit = !ro && modChangesOn();
    const perkWhy = ro ? '\nRead only here: change perks in game or from My Weapons, Vault or Characters' : '\nIn-game changes are off for this account';
    const modWhy = ro ? 'Read only here: change mods in game or from Vault, Characters or Armor Triage' : window.gameWritesBlocked ? window.gameWritesBlocked : !auth.valid() ? 'Sign in to change mods' : 'In-game changes are off for this account: Settings, General, Allow In-Game Changes';
    const sel = prunePend(x);
    const picked = (r, o) => !!(sel && sel.perks[r.ix] && sel.perks[r.ix].h === o.h);
    // Milestone 06: the shared states and recommendation marks (itemeditor.js), for weapons only
    const weapon = !isArmor && !!window.ItemEditor && (!!x.vendor || !!(state.defs && state.defs[x.hash] && state.defs[x.hash].it === 3));
    const nameOf = h => (x.names || {})[h] || ((state.defs || {})[h] || {}).n || '';
    const marks = weapon ? ItemEditor.marksNow(x.hash, v => ItemEditor.paintMarks(x.hash, v)) : null;
    const opt = (r, o) => {
      if (!weapon) return null;
      const st = x.vendor ? ItemEditor.vendorState(r.ix, o.h, x.copy, nameOf) : ItemEditor.cardState(r.ix, o.h, x.copy, nameOf, o.h !== r.act.h && picked(r, o));
      const key = ItemModel.normName(o.n), mark = marks && marks.map.get(key);
      return { st, key, mark, cls: ItemEditor.stateClass(st) + ' ie-o', words: ItemEditor.describe(st, mark), tags: ItemEditor.tags(st, mark), badge: ItemEditor.badge(st), chips: ItemEditor.chips(mark) };
    };
    const alt = (r, o, v = opt(r, o)) => isArmor
      ? '<span class="rp-alt ro" title="' + esc(o.n + (o.desc ? ': ' + o.desc : '') + '\nChange it in game: the app does not change armor ' + ((r.act.t || 'tuning').toLowerCase())) + '">' + pic(o) + '</span>'
      : '<button type="button" class="rp-alt' + (o.enh ? ' enh' : '') + (picked(r, o) ? ' pend' : '') + (v ? v.cls : '') + '"' + (v ? ' data-iek="' + esc(v.key) + '"' : '') + (o.can && perkEdit ? ' data-swap="' + swap(r, o) + '" aria-pressed="' + picked(r, o) + '"' : ' disabled') + ' aria-label="' + esc(o.n + (v ? '. ' + v.words : '')) + '" title="' + esc(o.n + (o.desc ? ': ' + o.desc : '') + (v ? '\n' + v.words : '') + (o.can ? (perkEdit ? '\nClick to select it (nothing changes until Apply)' : perkWhy) : '\nNot selectable on this copy')) + '">' + pic(o) + (v ? v.tags : '') + '</button>';
    const anyPerk = !isArmor && perks.some(r => r.opts.length > 1), anyMod = mods.some(r => r.set);
    const hint = ro ? CARDS_RO_NOTE + ' '
      : (anyPerk ? (perkEdit ? 'Click a perk on the right to select it, then Apply. ' : 'Perk changes are off for this account. ') : '') +
        (anyMod ? (modEdit ? 'Click a mod to choose another, then Apply. ' : 'Mod changes are off for this account. ') : '') + ((anyPerk && perkEdit) || (anyMod && modEdit) ? 'Works in orbit, a social space, or offline.' : '');
    return '<div class="rp" data-rollbox="' + esc(x.id) + '" data-rh="' + esc(x.hash) + '"><div class="rp-head">' + (x.icon ? (typeof tierIcon === 'function' ? tierIcon('<img decoding="async" src="' + img(x.icon) + '" alt="">', x.tier) : '<img decoding="async" src="' + img(x.icon) + '" alt="">') : '') + '<div><b>' + esc(x.name) + '</b><span>' + esc([x.type, x.tier ? 'Tier ' + x.tier : '', x.power ? 'Power ' + x.power : ''].filter(Boolean).join(' · ')) + '</span></div></div>' +
      (weapon ? ItemEditor.copyLine(x.vendor ? { vendor: true } : { id: x.id, tier: x.tier, power: x.power, loc: locOf(x), at: x.at }) : '') +
      // the saved note in words, for a touch screen and the keyboard, where the mark's tooltip can't be read
      (!x.vendor && noteForShared(x.id) ? '<div class="rp-note">' + noteMark(x.id) + '<span>' + esc(noteForShared(x.id)) + '</span></div>' : '') +
      moveBar(x.id) +
      evalSummary(x) +
      (!x.vendor && window.PerkPanel ? PerkPanel.cardLine(x.id, x.hash) : '') +
      (x.split && (x.split.pve || x.split.pvp) && typeof modeGraph === 'function' ? modeGraph(x.split) : typeof savedSplit === 'function' && savedSplit(x.id) ? modeGraph(savedSplit(x.id)) : '') +
      (isArmor && x.stats.length && window.StatView && StatView.split(Object.fromEntries(x.stats.map(s => [s.h, s.v]))).other.length < x.stats.length && Object.keys(StatView.split(Object.fromEntries(x.stats.map(s => [s.h, s.v]))).six).length === 6
        ? '<div class="rp-stats-sv">' + StatView.html(Object.fromEntries(x.stats.map(s => [s.h, s.v])), { defs: statDefsS, src: img, label: 'Armor stats' }) + '</div>'
        : x.stats.length ? '<div class="rp-stats">' + x.stats.map(s => '<div class="rp-stat"><span>' + esc(s.n) + '</span>' + (NOBAR.has(s.h) || s.v > 100 ? '<i class="nobar"></i>' : '<i><em style="width:' + Math.max(0, Math.min(100, s.v)) + '%"></em></i>') + '<b>' + s.v + '</b></div>').join('') + '</div>' : '') +
      frame.map(r => '<div class="rp-frame" title="' + esc(r.act.desc) + '">' + pic(r.act) + '<span><b>' + esc(r.act.n) + '</b><small>' + esc(r.act.t) + '</small></span></div>').join('') +
      (perks.length ? '<div class="rp-cols"' + (weapon ? ' data-iehash="' + esc(x.hash) + '"' : '') + '>' + perks.map(r => { const v = opt(r, r.act); return '<div class="rp-col"><div class="rp-cur' + (r.act.enh ? ' enh' : '') + (v ? v.cls : '') + '"' + (v ? ' data-iek="' + esc(v.key) + '"' : '') + ' title="' + esc(r.act.desc + (v ? '\n' + v.words : '')) + '">' + (v ? '<span class="ie-ic">' + pic(r.act) + v.badge + '</span>' : pic(r.act)) + '<span><b>' + esc(r.act.n) + '</b><small>' + esc(r.act.t) + (v ? '<span class="ie-tagslot">' + v.chips + '</span>' : '') + '</small>' + (v ? '<span class="ie-sr">. ' + esc(v.words) + '</span>' : '') + '</span></div>' +
          '<div class="rp-alts">' + r.opts.filter(o => o.h !== r.act.h).map(o => alt(r, o)).join('') + (isArmor ? '<small class="rp-ro">Change in game</small>' : '') + '</div></div>'; }).join('') + '</div>' : '') +
      (weapon && !(x.copy || {}).reuse ? '<p class="ie-note">Bungie sent no other perks for this ' + (x.vendor ? 'roll' : 'copy') + ': what else it has is not known.</p>' : '') +
      (weapon ? '<div data-iehash="' + esc(x.hash) + '">' + ItemEditor.legend({ copy: !x.vendor, vendor: x.vendor, why: marks ? marks.why : '' }) + '</div>' : '') +
      (weapon ? ItemEditor.sectionHtml(x.id, x.hash, x.copy, x.vendor) : '') +
      (mods.length ? '<div class="rp-mods">' + mods.map(r => r.set && modEdit
          ? '<button class="rp-mod edit' + (r.empty ? ' empty' : '') + '" data-modpick="' + esc(x.id + '|' + r.ix + '|' + r.set + '|' + x.hash) + '" title="' + esc((r.empty ? 'Empty mod slot' : r.act.n + (r.act.desc ? ': ' + r.act.desc : '')) + '\nClick to choose') + '">' + (r.empty ? '<span class="rp-plus">+</span>' : pic(r.act)) + '</button>'
          : '<span class="rp-mod' + (r.set ? ' ro' : '') + '" title="' + esc((r.set && r.empty ? 'Empty mod slot' : r.act.n + (r.act.t ? ' (' + r.act.t + ')' : '') + (r.act.desc ? ': ' + r.act.desc : '')) + (r.set ? '\n' + modWhy : '')) + '">' + (r.set && r.empty ? '<span class="rp-plus">+</span>' : pic(r.act)) + '</span>').join('') + '</div>' + (anyMod && modEdit ? '<div class="rp-modlist hidden"></div>' : '') : '') +
      (!x.vendor && !ro ? '<div class="rp-pend" aria-live="polite">' + pendHtml(x) + '</div>' : '') +
      (!x.vendor && (anyPerk || anyMod || (ro && perks.length)) ? '<div class="rp-hint' + (ro ? ' rp-ro-note' : '') + '">' + esc(hint.trim()) + '</div>' : x.vendor && perks.some(r => r.opts.length > 1) ? '<div class="rp-hint">Vendor roll: the other perks in each column are what this copy can switch to after you get it.</div>' : '') + '</div>';
  }
  /* Perks: a click selects (or clears) one perk per column. Apply goes through the shared checked path
     (perkpanel.js PerkPanel.picks, applyplan.js): perk changes turned on, your own copy on a character, only free,
     selectable, reversible weapon perks, a confirmation naming exactly what changes, a fresh read, one change at a time,
     each confirmed by Bungie. One run per copy; other copies and other controls stay usable. */
  const perksOn = () => !!(window.PerkPanel && PerkPanel.on());
  const STAGE_TXT = { validating: 'Validating…', applying: 'Applying…', verifying: 'Verifying with Bungie…' };
  function colStatus(b, cls, text){
    const col = b && b.closest('.rp-col'); if (!col) return;
    let el = col.querySelector('.rp-st'); if (!el){ el = document.createElement('div'); el.className = 'rp-st'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); col.appendChild(el); }
    el.className = 'rp-st ' + (cls || ''); el.textContent = text;
  }
  const cardsOf = id => [...document.querySelectorAll('[data-rollbox="' + CSS.escape(id) + '"]')];
  // the selection drawn on every open card of this copy, without replacing the card
  async function paintPend(id, hash){
    const x = await readRoll(id, +hash).catch(() => null); if (!x) return;
    const html = pendHtml(x), p = pendOf(id);
    for (const box of cardsOf(id)){
      box.querySelectorAll('[data-swap]').forEach(o => { const [, ix, plug] = o.dataset.swap.split('|'), on = !!(p && p.perks[ix] && p.perks[ix].h === +plug); o.classList.toggle('pend', on); o.setAttribute('aria-pressed', String(on));
        if (o.dataset.iek != null){ const w = '. ' + ItemEditor.WORDS.selected, l = (o.getAttribute('aria-label') || '').split(w).join(''); o.classList.toggle('ie-selected', on); o.setAttribute('aria-label', on ? l + w : l); } });
      box.querySelectorAll('[data-modset]').forEach(o => { const [, ix, plug] = o.dataset.modset.split('|'), on = !!(p && p.mods[ix] && p.mods[ix].h === +plug); o.classList.toggle('pend', on); o.setAttribute('aria-pressed', String(on)); });
      const bar = box.querySelector('.rp-pend'); if (bar) bar.innerHTML = html;
    }
    if (rollFor && !rpop.classList.contains('hidden')) placeRoll(rollFor);
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-swap]'); if (!b) return;
    e.stopPropagation(); e.preventDefault();
    const [id, ix, plug, hash] = b.dataset.swap.split('|'), box = b.closest('[data-rollbox]');
    if (box && box.classList.contains('rp-busy')) return;   // a change for this copy is already running
    if (cardsReadOnly()){ colStatus(b, 'bad', CARDS_RO_NOTE + ' Nothing was sent.'); return; }   // 05H readonly enforcement
    if (!perksOn()){ colStatus(b, 'bad', 'In-game changes are off for this account. Nothing was sent.'); return; }
    const x = await readRoll(id, +hash).catch(() => null); const r = x && x.rows.find(r => r.ix === +ix); if (!r) return;
    const o = r.opts.find(o => o.h === +plug), p = pendOf(id, true, hash);
    if (!o || r.act.h === +plug || (p.perks[ix] && p.perks[ix].h === +plug)) delete p.perks[ix];
    else p.perks[ix] = { h: +plug, n: o.n, from: r.act.n };
    cardsOf(id).forEach(bx => bx.querySelectorAll('.rp-col .rp-st').forEach(s => { if (s.closest('.rp-col') === b.closest('.rp-col')) s.remove(); }));
    paintPend(id, hash);
  }, true);
  const colOf = (box, ix) => { const o = box && box.querySelector('[data-swap*="|' + ix + '|"]'); return o ? [...box.querySelectorAll('.rp-cols .rp-col')].indexOf(o.closest('.rp-col')) : -1; };
  async function applyPerksSel(id, btn){
    const p = pendOf(id), box = btn.closest('[data-rollbox]');
    if (!p || !Object.keys(p.perks).length || (box && box.classList.contains('rp-busy'))) return;
    const picks = Object.entries(p.perks).map(([ix, c]) => ({ socketIndex: +ix, plugHash: c.h })), hash = p.hash;
    const cols = picks.map(k => colOf(box, k.socketIndex));
    const say = (cx, cls, text) => { for (const bx of cardsOf(id)){ const col = cx >= 0 ? bx.querySelectorAll('.rp-cols .rp-col')[cx] : null, a = col && col.querySelector('.rp-alts'); if (a) colStatus(a, cls, text); } };
    if (cardsReadOnly() || !window.PerkPanel){ setStatus(cardsReadOnly() ? CARDS_RO_NOTE + ' Nothing was sent.' : 'Perk changes are not available on this page.', true); return; }
    if (box) box.classList.add('rp-busy'); btn.disabled = true;
    cols.forEach(c => say(c, 'go', 'Validating…'));
    let rep;
    try {
      const src = await rollSrc(id, +hash);
      rep = await PerkPanel.picks({ id, hash: +hash, picks, src,
        confirm: (plan, item) => uiConfirm({ title: 'Apply these perks in game?', ok: 'Apply', body: item.name + (item.charName ? ' on your ' + item.charName : '') + ': ' + plan.steps.filter(s => s.status === 'apply').map(s => s.from.name + ' → ' + s.to.name).join('; ') +
          plan.steps.filter(s => s.status === 'blocked' || s.status === 'missing').map(s => '. Not sent: ' + s.want + ' (' + s.why + ')').join('') + '. Works in orbit, a social space, or offline.' }),
        onStage: (n, x) => cols.forEach((c, k) => { if (!x || !x.step || x.step.socketIndex === picks[k].socketIndex) say(c, 'go', STAGE_TXT[n] || 'Working…'); }) });
    } catch (err){ rep = { code: 'error', why: err.message + '. Check the weapon in game before trying again', applied: [], unverified: [], failed: [], calls: null }; }   // it may have been sent: never called "not sent"
    cardsOf(id).forEach(bx => bx.classList.remove('rp-busy')); btn.disabled = false;
    if (rep.code === 'cancel'){ cardsOf(id).forEach(bx => bx.querySelectorAll('.rp-col .rp-st').forEach(s => s.remove())); return; }
    const has = (l, ix) => (l || []).find(s => s.socketIndex === ix);
    // refused by the checks before anything was sent (setting, account, vault, eligibility...): not a failure
    const refused = rep.calls === 0;
    picks.forEach((k, n) => {
      const ap = has(rep.applied, k.socketIndex), un = has(rep.unverified, k.socketIndex), fl = has(rep.failed, k.socketIndex);
      if (ap){ delete p.perks[k.socketIndex]; say(cols[n], 'ok', 'Applied: ' + ap.to.name); }
      else if (un) say(cols[n], 'warn', 'Unconfirmed: ' + (un.why || rep.why || 'Bungie did not confirm it'));
      else if (fl){ const why = fl.why || rep.why || 'not changed'; say(cols[n], 'bad', /^Not sent/.test(why) ? why : 'Failed: ' + why); }
      else if (rep.calls === null) say(cols[n], 'warn', 'Unconfirmed: ' + rep.why);
      else say(cols[n], '', rep.code === 'optimal' ? rep.why : 'Not sent: ' + (rep.why || 'not changed'));
    });
    paintPend(id, hash);
    const names = (rep.applied || []).map(s => s.to.name).join(', ');
    if (rep.code === 'done' && names) toast('Switched to ' + names + ' (confirmed by Bungie)');
    else if (!(rep.unverified || []).length && !refused) setStatus((rep.calls === null ? 'Perk change unconfirmed: ' : 'Perk change failed: ') + rep.why, true);
    else if (refused && rep.code !== 'optimal') setStatus('Not sent: ' + rep.why, true);
    // after a throttled change the copy is read once more (perkpanel.js, known issue KI-03A-1): when Bungie then shows
    // something else, the card was already redrawn from that read; the column says so instead of "Applied"
    if (rep.code === 'done' && rep.confirmed && rep.confirmed.then) rep.confirmed.then(c => {
      if (c !== 'differs') return;
      cols.forEach(cx => say(cx, 'warn', 'Rechecked after a Bungie rate limit: the copy shows a different perk now. Check in game.'));
      setStatus('Rechecked ' + (names || 'the perks') + ' after a Bungie rate limit: the weapon now shows different perks than first reported. The card shows what Bungie shows now.', true);
    }).catch(() => {});
  }


  // ---- mods: options are the account's unlocked plugs for that socket's plug set (profilePlugSets / characterPlugSets,
  // returned with component 305 on the profile). Read once per page, refreshed after 10 minutes.
  let plugSetsJob = null, plugSetsAt = 0;
  function plugSets(){
    if (plugSetsJob && Date.now() - plugSetsAt < 600e3) return plugSetsJob;
    plugSetsAt = Date.now();
    plugSetsJob = bungie('/Destiny2/' + state.acct.membershipType + '/Profile/' + state.acct.membershipId + '/?components=305')
      .then(r => ({ prof: ((r.profilePlugSets || {}).data || {}).plugs || {}, chars: ((r.characterPlugSets || {}).data) || {} }));
    plugSetsJob.catch(() => { plugSetsJob = null; });
    return plugSetsJob;
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-modpick]'); if (!b) return;
    e.stopPropagation();
    const box = b.closest('[data-rollbox]'), list = box && box.querySelector('.rp-modlist'); if (!list) return;
    if (list.dataset.for === b.dataset.modpick && !list.classList.contains('hidden')){ list.classList.add('hidden'); return; }
    // a card drawn before the setting changed: nothing opens (the card is redrawn without editors on the next change)
    if (cardsReadOnly() || !modChangesOn()){ list.classList.remove('hidden'); list.innerHTML = '<div class="rp-st bad" role="status">' + esc(cardsReadOnly() ? CARDS_RO_NOTE : 'In-game changes are off for this account.') + '</div>'; return; }
    const [id, ix, set, hash] = b.dataset.modpick.split('|');
    list.dataset.for = b.dataset.modpick; list.classList.remove('hidden'); list.innerHTML = '<div class="dim-lbl">Loading your mods…</div>';
    box.querySelectorAll('.rp-mod.edit').forEach(x => x.classList.toggle('on', x === b));
    try {
      const x = await readRoll(id, +hash), ps = await plugSets();
      const cid = x.charId || (typeof selChar === 'function' && selChar()) || ((state.chars || [])[0] || {}).id;
      const raw = (ps.prof[set] || []).concat(((ps.chars[cid] || {}).plugs || {})[set] || []).filter(o => o.canInsert !== false && o.enabled !== false);
      const hashes = [...new Set(raw.map(o => o.plugItemHash))];
      const defs = hashes.length ? await entMany('DestinyInventoryItemDefinition', hashes) : {};
      const cur = (x.rows.find(r => r.ix === +ix) || {}).act || {};
      const opts = hashes.map(h => { const d = defs[h] || {}, dp = d.displayProperties || {}; return { h, n: dp.name || '', i: dp.icon || '', desc: dp.description || '', cost: (((d.plug || {}).energyCost) || {}).energyCost, t: d.itemTypeDisplayName || '' }; })
        .filter(o => o.n && !/^Deprecated/i.test(o.n)).sort((a, b) => (/^Empty /i.test(a.n) ? -1 : /^Empty /i.test(b.n) ? 1 : a.n.localeCompare(b.n)));
      if (!opts.length){ list.innerHTML = '<div class="dim-lbl">No unlocked mods fit this slot.</div>'; return; }
      // the installed mod's energy cost (0 for an empty slot, unknown when it is not among the options)
      const curOpt = opts.find(o => o.h === cur.h), was = curOpt ? curOpt.cost || 0 : null;
      const draw = q => { const w = q.trim().toLowerCase();
        list.querySelector('.rp-modopts').innerHTML = opts.filter(o => !w || (o.n + ' ' + o.desc + ' ' + o.t).toLowerCase().includes(w)).map(o =>
          '<button type="button" class="rp-modopt' + (o.h === cur.h ? ' cur' : '') + (((pendOf(id) || { mods: {} }).mods[ix] || {}).h === o.h ? ' pend' : '') + '" data-modset="' + esc(id + '|' + ix + '|' + o.h + '|' + hash) + '" data-modname="' + esc(o.n) + '" data-cost="' + (o.cost != null ? o.cost : '') + '" data-was="' + (was != null ? was : '') + '" aria-pressed="' + (((pendOf(id) || { mods: {} }).mods[ix] || {}).h === o.h) + '" title="' + esc(o.desc) + '">' + (o.i ? '<img decoding="async" src="' + img(o.i) + '" alt="">' : '<span class="rp-noimg"></span>') +
          '<span><b>' + esc(o.n) + '</b><small>' + esc([o.t, o.cost != null ? o.cost + ' energy' : ''].filter(Boolean).join(' · ')) + '</small></span></button>').join('') || '<div class="dim-lbl">No match.</div>'; };
      list.innerHTML = '<input type="search" class="rp-modq" placeholder="Filter mods" autocomplete="off"><div class="rp-modopts"></div>';
      draw(''); list.querySelector('.rp-modq').oninput = ev => draw(ev.target.value);
      if (rollFor && !rpop.classList.contains('hidden')) placeRoll(rollFor);
    } catch (err){ list.innerHTML = '<div class="dim-lbl">' + esc(err.message) + '</div>'; }
  }, true);
  // picking from the list only selects it (Empty Mod Socket included); picking the current mod clears the selection
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-modset]'); if (!b) return;
    e.stopPropagation(); e.preventDefault();
    const [id, ix, plug, hash] = b.dataset.modset.split('|');
    if (modBusy.has(id)) return;
    if (cardsReadOnly() || !modChangesOn()){ modSay(b.closest('[data-rollbox]'), 'bad', cardsReadOnly() ? CARDS_RO_NOTE + ' Nothing was sent.' : auth.valid() ? 'In-game changes are off for this account. Nothing was sent.' : 'Sign in first. Nothing was sent.'); return; }
    const x = await readRoll(id, +hash).catch(() => null), r = x && x.rows.find(r => r.ix === +ix); if (!r) return;
    const p = pendOf(id, true, hash);
    if (r.act.h === +plug || (p.mods[ix] && p.mods[ix].h === +plug)) delete p.mods[ix];
    else p.mods[ix] = { set: String(((b.closest('.rp-modlist') || { dataset: {} }).dataset.for || '').split('|')[2] || ''), h: +plug, n: b.dataset.modname || 'the selected mod', from: r.empty ? 'Empty slot' : r.act.n, cost: b.dataset.cost === '' ? null : +b.dataset.cost, was: b.dataset.was === '' ? null : +b.dataset.was };
    paintPend(id, hash);
  }, true);
  const modSay = (box, cls, t) => { const l = box && (box.querySelector('.rp-pend') || box.querySelector('.rp-modlist')); if (!l) return; let el = box.querySelector('.rp-modst'); if (!el){ el = document.createElement('div'); el.setAttribute('role', 'status'); l.after(el); } el.className = 'rp-st rp-modst ' + cls; el.textContent = t; };
  /* Mod changes (weapon and armor mods): separate from recommended perk application and from the Apply god perks setting.
     Own safeguards: your own copy, the same account as when the list opened, a confirmation when the mod's definition says
     it costs materials, a bounded wait, and success only when Bungie shows the mod on the copy. One change per copy. */
  const modBusy = new Set();
  // one selected mod, after the confirmation; true when Bungie shows it on the copy
  async function writeMod(id, ix, plug, hash, box, run){
    const b = box;
    const say = (cls, t) => modSay(box && box.isConnected ? box : cardsOf(id)[0], cls, t);
    // 05H readonly enforcement: a read only page and Allow In-Game Changes come first (checked again right before the write)
    const OFF = 'In-game changes are off for this account. Nothing was sent.';
    if (cardsReadOnly()){ say('bad', CARDS_RO_NOTE + ' Nothing was sent.'); return; }
    if (!modChangesOn()){ say('bad', auth.valid() ? OFF : 'Sign in first. Nothing was sent.'); return; }
    if (!(auth.valid() && state.acct && state.gear && state.gear.get(id) && (typeof historyVisible !== 'function' || historyVisible()))){ say('bad', 'Sign in and read your own inventory first. Nothing was sent.'); return; }
    // several mods confirmed together share the binding taken at the confirmation, checked before each one
    const bind = run || { t: typeof acctTicket === 'function' ? acctTicket() : null, owner: acctOwnerNow(), bnet: mutIdentity() };
    const ticket = bind.t, mt = state.acct.membershipType, mid = String(state.acct.membershipId), owner = bind.owner;
    modBusy.add(id); say('go', 'Validating…');
    let sent = false, refusal = false;
    try {
      const d = await ent('DestinyInventoryItemDefinition', +plug).catch(() => null), pl = (d && d.plug) || {};
      const x = await readRoll(id, +hash);
      const cid = x.charId || (typeof selChar === 'function' && selChar()) || ((state.chars || [])[0] || {}).id;
      if ((ticket && !ticketLive(ticket)) || !state.acct || String(state.acct.membershipId) !== mid || acctOwnerNow() !== owner) throw new Error('The signed-in account changed. Nothing was sent.');
      // the setting may have changed while the confirmation or the read was open: checked last, right before the write
      if (!modChangesOn(owner)){ say('bad', OFF); return false; }
      say('go', 'Applying…');
      let ans = null, err = null;
      sent = true;
      try { ans = await bungieAction('/Destiny2/Actions/Items/InsertSocketPlugFree/', { plug: { socketIndex: +ix, socketArrayType: 0, plugItemHash: +plug }, itemId: id, characterId: cid, membershipType: mt }, { timeout: 20000, once: true, bind }); }
      catch (e2){
        // refused here before it left (setting off, another account): nothing to read back
        if (e2.readonly || e2.stale){ say('bad', 'Not sent: ' + e2.message); setStatus(e2.message, true); return false; }
        err = e2;   // single dispatch; an unclear answer is read back below
      }
      say('go', 'Verifying with Bungie…');
      const A = window.ApplyPlan;
      // Bungie's answer counts only when it names this exact copy itself (instance id and hash) with its sockets; else read it
      const ad = ans && ans.item && ans.item.item && ans.item.item.data;
      let live = !err && A && ad && String(ad.itemInstanceId || '') === String(id) && +ad.itemHash === +hash && ans.item.sockets && ans.item.sockets.data ? A.liveFrom(ans.item, '') : null;
      if (!live || ((live.sockets[+ix] || {}).h !== +plug)){
        const r = await bungie('/Destiny2/' + mt + '/Profile/' + mid + '/Item/' + id + '/?components=300,304,305,307,310', null, false, { timeout: 15000 });
        live = A ? A.liveFrom(r, id) : null;
      }
      const now = live && (live.sockets[+ix] || {}).h;
      if (now !== +plug){
        if (err && !err.ambiguous && !/timed out|Could not download/i.test(err.message)){ refusal = true; throw err; }   // an unreadable answer is not a refusal
        say('warn', 'Unconfirmed: Bungie does not show the new mod on this copy yet. Refresh before trying again.'); return false;
      }
      if (window.WeaponEval) WeaponEval.markStale(id, 'perks');
      const p = pendOf(id); if (p) delete p.mods[ix];
      await rollForget(id, live);
      say('ok', 'Applied: ' + (((d && d.displayProperties) || {}).name || 'the mod'));
      toast('Mod changed: ' + (((d && d.displayProperties) || {}).name || 'done') + ' (confirmed by Bungie)');
      return true;
    } catch (err){
      // 05L: after the write left, only Bungie's own refusal reads as Failed (a failed read back is not a failed write)
      if (sent && !refusal){ say('warn', 'Unconfirmed: ' + err.message + '. Check the item before trying again.'); setStatus('Mod change unconfirmed: ' + err.message + '. Nothing is resent.', true); }
      else if (err.held){ say('bad', err.message); setStatus(err.message, true); }   // blocked: nothing was sent, nothing failed
      else { say('bad', 'Failed: ' + err.message); setStatus('Mod change failed: ' + err.message + (/energy/i.test(err.message) ? '' : '\nMods change only in orbit, a social space, or offline, and the armor needs enough energy.'), true); } }
    finally { modBusy.delete(id); }
    return false;
  }
  async function applyModsSel(id, btn){
    const p = pendOf(id), box = btn.closest('[data-rollbox]');
    if (!p || !Object.keys(p.mods).length || modBusy.has(id)) return;
    if (cardsReadOnly() || !modChangesOn()){ modSay(box, 'bad', cardsReadOnly() ? CARDS_RO_NOTE + ' Nothing was sent.' : 'In-game changes are off for this account. Nothing was sent.'); return; }
    const list = Object.entries(p.mods), hash = p.hash, owner = p.owner;
    const name = ((state.defs || {})[hash] || {}).n || 'this item', bind = actBind();
    // 05L: a change that does not fit is never offered for confirmation, whatever state the button is in
    const now = await readRoll(id, +hash).catch(() => null);
    const en = now && energyLine(now, p.mods);
    if (en && en.over){ modSay(box, 'bad', en.text + '. Nothing was sent.'); return; }
    // still unlocked: read fresh at Apply, never the list drawn earlier
    plugSetsJob = null;
    const ps = await plugSets().catch(() => null);
    if (!ps){ modSay(box, 'bad', 'Your unlocked mods could not be read. Nothing was sent.'); return; }
    const cid = (now && now.charId) || (typeof selChar === 'function' && selChar()) || ((state.chars || [])[0] || {}).id;
    const gone = list.find(([, c]) => c.set && !(ps.prof[c.set] || []).concat(((ps.chars[cid] || {}).plugs || {})[c.set] || []).some(o => o.plugItemHash === c.h && o.canInsert !== false && o.enabled !== false));
    if (gone){ modSay(box, 'bad', gone[1].n + ' is not unlocked for this socket now. Nothing was sent.'); return; }
    // material costs are read before the one confirmation
    let costs = false;
    for (const [, c] of list){ const d = await ent('DestinyInventoryItemDefinition', c.h).catch(() => null), pl = (d && d.plug) || {}; if (pl.insertionMaterialRequirementHash || pl.enabledMaterialRequirementHash) costs = true; }
    if (!await uiConfirm({ title: list.length > 1 ? 'Apply these mods in game?' : 'Apply this mod in game?', ok: 'Apply', body: name + ': ' + list.map(([, c]) => c.from + ' → ' + c.n).join('; ') + (costs ? '. This may cost materials in game.' : '.') + ' Works in orbit, a social space, or offline.' })) return;
    // the answer to the confirmation belongs to the account that opened it
    try { actLive(bind); if (acctOwnerNow() !== owner) throw new Error(); }
    catch { modSay(cardsOf(id)[0], 'bad', 'The signed-in account changed. Nothing was sent.'); setStatus('The signed-in account changed. Nothing was sent.', true); return; }
    let first = true;
    for (const [ix, c] of list){
      if (!first) await sleep(600);   // Bungie allows about 2 socket changes a second
      first = false;
      if (!actOk(bind)){ modSay(cardsOf(id)[0] || box, 'bad', 'The signed-in account changed. Nothing more was sent.'); break; }
      if (!await writeMod(id, +ix, c.h, hash, cardsOf(id)[0] || box, bind)) break;   // stop on anything not confirmed
    }
    paintPend(id, hash);
  }
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-pendapply]'), r = e.target.closest('[data-pendreset]');
    if (!a && !r) return;
    e.stopPropagation(); e.preventDefault();
    const el = a || r, id = el.dataset.pid;
    if (a){ a.dataset.pendapply === 'perks' ? applyPerksSel(id, a) : applyModsSel(id, a); return; }
    const p = pendOf(id); if (!p) return;
    const box = r.closest('[data-rollbox]'); if (box && box.classList.contains('rp-busy')) return;
    p[r.dataset.pendreset] = {};
    box && box.querySelectorAll('.rp-modst').forEach(x => x.remove());
    paintPend(id, p.hash);
  }, true);
  /* Allow In-Game Changes (or the perk switch it drives) changed here, in Settings or in another tab:
     every open roll card is drawn again, so an open mod list closes and editors follow the new setting. A change
     already past its last check is not sent if the setting went off (checked right before the write). */
  function redrawCards(){
    document.querySelectorAll('[data-rollbox]').forEach(bx => { const id = bx.dataset.rollbox, h = +bx.dataset.rh; if (!id || !h || modBusy.has(id)) return;   // a change in flight keeps its status line
      readRoll(id, h).then(nx => { if (bx.isConnected && !(modChangesOn() && !cardsReadOnly() && bx.querySelector('.rp-modlist:not(.hidden)'))) replaceBox(bx, rollHtml(nx)); }).catch(() => {}); });   // a list you opened stays while mods are still allowed
  }
  addEventListener('d2rc:gamechanges', redrawCards);
  addEventListener('storage', e => { if (e.key === 'gameChanges' || e.key === 'applyPerks') redrawCards(); });


  /* 05H hotfix: the shared weapon and armor card (every page). Pinned once you use it (a click, a key, the wheel or focus
     inside it, or opened by a click): then it stays open until you close it (✕, Escape or a click outside); the page
     scrolling moves it with its item instead of closing it. Its height is the viewport's and it scrolls on its own; the
     page behind does not scroll while you scroll inside it. */
  let rollFor = null, hoverT = null, pinned = false;
  const pin = () => { if (rollFor) pinned = true; };
  rpop.addEventListener('pointerdown', pin); rpop.addEventListener('focusin', pin); rpop.addEventListener('wheel', pin, { passive: true }); rpop.addEventListener('keydown', pin);
  rpop.addEventListener('click', e => { if (e.target.closest('[data-rpclose]')){ e.preventDefault(); hideRoll(); } });
  const closeBtn = '<button type="button" class="rp-x" data-rpclose aria-label="Close">✕</button>';
  function placeRoll(anchor){
    if (typeof itemPanelFrame === 'function') itemPanelFrame(rpop);   // measure the framed panel, not the markup before it is framed
    const r = anchor.getBoundingClientRect(), w = rpop.offsetWidth || 320, h = rpop.offsetHeight || 200;
    const right = window.innerWidth - (parseInt(getComputedStyle(document.body).getPropertyValue('--pinw')) || 0);   // keep clear of the pinned Activity panel
    let x = r.right + 10; if (x + w > right - 8) x = Math.max(8, r.left - w - 10);
    let y = Math.min(window.innerHeight - h - 8, Math.max(8, r.top));
    if (window.innerWidth < 640){ x = 8; y = Math.max(8, window.innerHeight - h - 8); }
    rpop.style.left = x + 'px'; rpop.style.top = y + 'px';
  }
  // the card grows when its full definitions arrive: keep it inside the window whenever its size changes
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (rollFor && !rpop.classList.contains('hidden')) placeRoll(rollFor); }).observe(rpop);
  async function showRoll(el){
    const id = el.dataset.roll, hash = +el.dataset.rh; if (!id) return;
    rollFor = el;
    rpop.innerHTML = closeBtn + '<div class="dim-lbl">Reading roll…</div>'; rpop.classList.remove('hidden'); placeRoll(el);
    try { const x = await readRoll(id, hash); if (rollFor !== el) return; rpop.innerHTML = closeBtn + rollHtml(x); placeRoll(el); }
    catch (e){ if (rollFor === el){ rpop.innerHTML = closeBtn + '<div class="dim-lbl">' + esc(e.message || 'Could not read this roll.') + '</div>'; placeRoll(el); } }
  }
  function hideRoll(){ rollFor = null; pinned = false; rpop.classList.add('hidden'); }
  // ---- tap to move (phones and anyone): "Move to" buttons in the roll popup on every page ----
  function moveBar(id){
    const held = state.gear && state.gear.get(id), rule = held && ruleKnown(held.hash);
    if (held && held.postmaster && pullWhy(rule)) return '<div class="rp-move"><span class="pmwhy">' + esc(pullWhy(rule)) + '</span></div>';
    if (typeof auth === 'undefined' || !auth.valid() || !state.acct || !state.gear) return '';
    if (!gameChangesOn() && !changesUnknown()) return '';   // 05H readonly enforcement: no Move buttons while in-game changes are off
    const g = state.gear.get(id); if (!g) return '';
    const cls = state.defs && state.defs[g.hash] ? state.defs[g.hash].c : undefined;
    const chars = (state.chars || []).filter(c => g.postmaster || c.id !== g.charId).filter(c => g.kind !== 'armor' || cls === undefined || cls === null || cls > 2 || c.name === CLS[cls]);
    const btns = chars.map(c => '<button class="ghost" data-rmove="' + esc(id + '|' + c.id) + '"' + (g.equipped ? ' disabled title="Equipped: equip something else first"' : '') + '>' + (g.postmaster && c.id === g.charId ? '📬 Pull to ' : '→ ') + esc(c.name) + '</button>').join('') +
      (g.charId || g.postmaster ? '<button class="ghost" data-rmove="' + esc(id + '|vault') + '"' + (g.equipped ? ' disabled' : '') + '>→ Vault</button>' : '');
    return btns ? '<div class="rp-move"><span>Move to</span>' + btns + '</div>' : '';
  }
  document.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-rmove]'); if (!b) return;
    ev.preventDefault(); ev.stopPropagation();
    const [id, to] = b.dataset.rmove.split('|'), g = state.gear && state.gear.get(id); if (!g) return;
    const bar = b.closest('.rp-move'); bar.querySelectorAll('button').forEach(x => x.disabled = true);
    const was = b.textContent; b.textContent = 'Moving…';
    try {
      await pullTo(g, to === 'vault' ? null : to);
      toast('Moved ' + g.name + ' to ' + (to === 'vault' ? 'the vault' : g.loc));
      const mine = typeof byId === 'function' ? byId(id) : null;
      if (mine && mine !== g){ mine.charId = g.charId; mine.postmaster = false; mine.loc = g.loc; if ('where' in mine) mine.where = g.charId || 'vault'; }
      hideRoll();
      if (typeof render === 'function') try { render(); } catch {}
      if (typeof scan === 'function') setTimeout(() => scan({ silent: true }), 2000);
      renderStream();
    } catch (e){
      b.textContent = was; bar.querySelectorAll('button').forEach(x => x.disabled = false);
      setStatus(isGoneError(e) ? g.name + ' moved in game. Refreshing.' : g.name + ': ' + e.message, true);
    }
  }, true);
  window.rollHtmlFor = async (id, hash) => rollHtml(await readRoll(id, hash));
  window.rollMoveBar = id => moveBar(id);
  window.rollPlace = () => { if (rollFor && !rpop.classList.contains('hidden')) placeRoll(rollFor); };
  const fineHover = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (fineHover){
    document.addEventListener('mouseover', e => { const el = e.target.closest('[data-roll]'); if (!el || el === rollFor || e.target.closest('button, a')) return; clearTimeout(hoverT); if (el.dataset.roll) readRoll(el.dataset.roll, +el.dataset.rh).catch(() => {}); hoverT = setTimeout(() => showRoll(el), 140); });
    // a short grace period so the pointer can travel from the item into the card (to click a perk)
    let hideT = null;
    document.addEventListener('mouseout', e => { const el = e.target.closest('[data-roll]'); if (!el || (e.relatedTarget && el.contains(e.relatedTarget))) return; clearTimeout(hoverT);
      if (rollFor === el){ clearTimeout(hideT); hideT = setTimeout(() => { if (rollFor === el && !pinned && !rpop.matches(':hover')) hideRoll(); }, 300); } });
    rpop.addEventListener('mouseenter', () => clearTimeout(hideT));
    rpop.addEventListener('mouseleave', () => { clearTimeout(hideT); hideT = setTimeout(() => { if (!pinned && !rpop.matches(':hover') && !(rollFor && rollFor.matches(':hover'))) hideRoll(); }, 300); });
  }
  // tap or click (phones, or to pin it): toggles; clicks on buttons inside the row keep doing their own thing
  document.addEventListener('click', e => {
    if (e.target.closest('#rollPop')) return;
    const el = e.target.closest('[data-roll]');
    // a click on the item whose card is showing closes it (a deliberate dismissal); otherwise it opens pinned
    if (el && !e.target.closest('button, a')){ const shown = rollFor === el && !rpop.classList.contains('hidden'); if (shown && (!fineHover || pinned)) hideRoll(); else { showRoll(el); pinned = true; } return; }
    if (rollFor) hideRoll();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && rollFor) hideRoll(); });
  // the page scrolled: the card would float away from its item, so it closes. Scrolling inside the card (a long card with
  // the Apply god perks panel) keeps it open.
  window.addEventListener('scroll', e => {
    if (!rollFor || (e.target && e.target.nodeType === 1 && rpop.contains(e.target))) return;
    if (pinned || rpop.matches(':hover')){ if (rollFor.isConnected) placeRoll(rollFor); else hideRoll(); return; }   // pinned: it follows its item
    hideRoll();
  }, { passive: true, capture: true });

  pmButton();
  // the "Signed in until" text is hidden to save header room: show it on the Sign out button instead
  (function authTip(){ const a = $('authStatus'), b = $('btnAuth'); if (!a || !b) return;
    const sync = () => { b.title = a.textContent ? a.textContent + '. Click to sign out.' : 'Sign in with your Bungie account'; };
    new MutationObserver(sync).observe(a, { childList: true, characterData: true, subtree: true }); sync(); })();

  // status line and toasts float in the bottom-right corner instead of pushing the page down
  (function notices(){
    const st = $('status'); if (!st) return;
    const stack = document.createElement('div'); stack.id = 'noticeStack'; document.body.appendChild(stack);
    let t = document.querySelector('.toast');
    if (!t){ t = document.createElement('div'); t.className = 'toast'; }
    stack.appendChild(t);            // toast() finds this one and reuses it
    const box = document.createElement('div'); box.className = 'statusbox';
    const x = document.createElement('button'); x.className = 'stclose'; x.type = 'button'; x.title = 'Dismiss'; x.setAttribute('aria-label', 'Dismiss notification'); x.textContent = '×';
    // 05J: a notice is one compact line. Technical lines (the request, URL, what the browser reported) are kept apart in
    // #status's data-more (core.js setStatus) and only drawn, as text, after Details is pressed: nothing is dropped,
    // nothing technical sits on the player's screen by default.
    const more = document.createElement('div'); more.className = 'stmore'; more.hidden = true; more.setAttribute('aria-label', 'Technical details');
    const det = document.createElement('button'); det.className = 'stdet'; det.type = 'button'; det.textContent = 'Details'; det.hidden = true;
    det.setAttribute('aria-expanded', 'false'); det.setAttribute('aria-controls', 'status');
    const cp = document.createElement('button'); cp.className = 'stdet stcopy'; cp.type = 'button'; cp.textContent = 'Copy'; cp.hidden = true; cp.title = 'Copy the full message';
    const bar = document.createElement('div'); bar.className = 'stbar'; bar.appendChild(det); bar.appendChild(cp); bar.appendChild(x);
    box.appendChild(st);             // same #status element and setStatus(); the × sits beside it so the text stays clean
    box.appendChild(bar); box.appendChild(more);
    stack.appendChild(box);
    let timer = 0;
    const show = () => {
      clearTimeout(timer);
      const has = st.textContent.trim().length > 0;
      box.classList.toggle('live', has);
      box.classList.toggle('err', st.classList.contains('err'));
      st.setAttribute('role', st.classList.contains('err') ? 'alert' : 'status');
      const extra = st.dataset.more || '', long = has && (!!extra || st.textContent.trim().length > 110);
      det.hidden = !long; cp.hidden = !(has && extra && st.classList.contains('err'));
      if (!long || det.dataset.msg !== st.textContent + extra){ box.classList.remove('open'); more.hidden = true; det.setAttribute('aria-expanded', 'false'); det.textContent = 'Details'; }
      det.dataset.msg = st.textContent + extra; more.textContent = '';
      if (has && !st.classList.contains('err')) timer = setTimeout(() => box.classList.remove('live'), 6000);   // errors stay until dismissed
    };
    x.onclick = () => { clearTimeout(timer); box.classList.remove('live', 'open'); more.hidden = true; more.textContent = ''; };
    det.onclick = () => { clearTimeout(timer); const o = box.classList.toggle('open'); det.setAttribute('aria-expanded', String(o)); det.textContent = o ? 'Hide details' : 'Details';
      more.hidden = !o || !(st.dataset.more); more.textContent = o ? (st.dataset.more || '') : ''; };
    cp.onclick = () => { if (typeof copyText === 'function') copyText((st.textContent.trim() + '\n' + (st.dataset.more || '')).trim(), 'Message copied'); };
    // an info notice never stays on top of what you reach for: it hides on the next tap or click elsewhere (errors stay)
    document.addEventListener('pointerdown', e => {
      if (stack.contains(e.target)) return;
      if (box.classList.contains('live') && !box.classList.contains('err')){ clearTimeout(timer); box.classList.remove('live'); }
      const t = stack.querySelector('.toast.show'); if (t) t.classList.remove('show');
    }, true);
    new MutationObserver(show).observe(st, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    show();
  })();

  // card tag menus (Weapons, Armor): one open at a time, and a click elsewhere closes it
  document.addEventListener('click', e => { document.querySelectorAll('details.tagpop[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; }); });
  document.addEventListener('toggle', e => { if (e.target.matches && e.target.matches('details.tagpop') && e.target.open) document.querySelectorAll('details.tagpop[open]').forEach(d => { if (d !== e.target) d.open = false; }); }, true);
})();
