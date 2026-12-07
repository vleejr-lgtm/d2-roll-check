/* Capacity detail panel (05J, window.CapacityPanel): click, tap or Enter / Space on a capacity meter (`[data-capdetail]`,
   drawn by core.js spaceHtml) shows what occupies the category. One shared sheet: bottom sheet on phones, centered
   dialog on desktop. Reads only what the page already holds (state.space from the account's last read, state.defs,
   state.vmoney); the one extra request is the definitions of the items shown (max stack sizes), after the click, cached by
   entMany. It never sends a Bungie action: no spending, transfer, cleanup or dismantling.
   Slots and quantities are different things: "3 of 3 slots occupied" says nothing about whether a stack is at its limit. */
(function(){
  'use strict';
  let open = null;
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const IMG = p => p ? 'https://www.bungie.net' + E(p) : '';
  const N = n => (+n).toLocaleString();
  function close(){ if (open) open(); }
  // stacks of one bucket grouped by item hash: { h, n, i, q (summed), stacks }
  function rows(b, st, full){
    const money = {}; for (const c of st.vmoney || []) money[c.h] = c.q;
    const by = new Map();
    for (const s of b.stacks || []){ const x = by.get(s.h) || { h: s.h, q: 0, stacks: 0 }; x.q += s.q; x.stacks++; by.set(s.h, x); }
    return [...by.values()].map(x => { const d = (st.defs || {})[x.h] || {}, f = ((full || {})[x.h] || {}).displayProperties || {}; return { h: x.h, n: d.n || f.name || '', desc: f.description || '', i: d.i || (f.hasIcon === false ? '' : f.icon) || '', q: money[x.h] != null && x.stacks === 1 ? money[x.h] : x.q, stacks: x.stacks }; })
      .sort((a, b) => b.q - a.q);
  }
  // maxOf: null = limits not read yet, {} = read (an item missing from it has no limit above 1). full = the manifest definitions read after the click (names and icons the lite table lacks)
  function body(b, st, maxOf, at, full){
    const cap = b.cap || 0, used = b.used, free = cap ? cap - used : null, list = rows(b, st, full);
    const stale = at && Date.now() - at > 6 * 3600e3;
    const slots = cap ? '<b>' + N(used) + '</b> of <b>' + N(cap) + '</b> slots occupied' + (free <= 0 ? (b.currency ? ' (one per currency)' : ' (full)') : ', ' + N(free) + ' free') : '<b>' + N(used) + '</b> slots occupied (total slots unknown)';
    const lim = r => { if (maxOf === null) return ''; const m = maxOf[r.h]; if (m == null) return 'no stack limit above 1 read'; return r.stacks === 1 && r.q >= m ? 'at stack limit ' + N(m) : 'stack limit ' + N(m); };
    return '<p class="cp-sum">' + slots + '</p>' +
      '<p class="cp-note">A slot holds one stack. Slots occupied and item quantities are separate: a category can use every slot while no stack is at its own limit. These counts cover the whole account (the Inventory section lists the same items by place, a stack of thousands being one box).</p>' +
      (list.length ? '<ul class="cp-list">' + list.map(r =>
        '<li class="cp-it"><span class="cp-ic">' + (r.i ? '<img decoding="async" loading="lazy" src="' + IMG(r.i) + '" alt="">' : '') + '</span>' +
        '<span class="cp-nm">' + (r.n ? E(r.n) : 'Item not in the loaded definitions') + (r.stacks > 1 ? ' <small>' + r.stacks + ' stacks</small>' : '') +
        (r.desc ? '<small class="cp-d">' + E(r.desc) + '</small>' : '') + (typeof useWhereText === 'function' ? '<small class="cp-w"><b>Where to use:</b> ' + E(useWhereText(r.h)) + '</small>' : '') + '</span>' +
        '<span class="cp-q"><b>' + N(r.q) + '</b><small>' + lim(r) + '</small></span></li>').join('') + '</ul>'
        : '<p class="cp-note">This read lists no stacks for this category' + (used ? ', although it counts ' + N(used) + ' occupied slots.' : '.') + '</p>') +
      '<p class="cp-note">' + (free !== null && free <= 0 && !b.currency ? 'Using up or deleting one stack in game frees a slot. ' : '') + 'This app only reads this category. It does not spend, move or delete anything, and it does not check what happens to new items when a category is full.</p>' +
      '<p class="cp-src">From your last read, ' + new Date(at || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + (stale ? '. Older than 6 hours: it may be out of date, refresh to update.' : '.') + '</p>';
  }
  let openKey = '';
  /* Phones: a bottom sheet (modal: it covers the page and keeps focus). Wider screens: an inline region under the capacity
     strip, not a modal, because reading what fills a category needs no interruption (05J design review). */
  async function show(h, from){
    const same = open && openKey === String(h) && !document.querySelector('.cp');
    close(); if (same) return;
    const st = (typeof state !== 'undefined') ? state : null, sp = (st && st.space) || [], b = sp.find(x => String(x.h) === String(h));
    if (!st || !b || typeof auth === 'undefined' || !auth.valid()) return;
    const sheet = matchMedia('(max-width:640px)').matches, anchor = from && from.closest && from.closest('#vSpace, .vspace');
    const w = document.createElement('div'), at = st.spaceAt, owner = localStorage.getItem('acctOwner'), back = from || document.activeElement;
    if (sheet || !anchor){
      w.className = 'cp'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true'); w.setAttribute('aria-labelledby', 'cpT');
      w.innerHTML = '<div class="cp-box"><div class="cp-head"><h3 id="cpT">' + E(b.name) + ' capacity</h3><button type="button" class="ghost cp-x" aria-label="Close">Close</button></div><div class="cp-body"></div></div>';
    } else {
      w.className = 'cp-inline'; w.id = 'cpInline'; w.setAttribute('role', 'region'); w.setAttribute('aria-labelledby', 'cpT'); w.setAttribute('aria-live', 'polite');
      w.innerHTML = '<div class="cp-head"><h3 id="cpT">' + E(b.name) + ' capacity</h3><button type="button" class="ghost cp-x" aria-label="Close ' + E(b.name) + ' capacity">Close</button></div><div class="cp-body"></div>';
    }
    const bodyEl = w.querySelector('.cp-body'), x = w.querySelector('.cp-x'), modal = w.classList.contains('cp');
    bodyEl.innerHTML = body(b, st, null, at);
    const key = e => {
      if (e.key === 'Escape'){ if (!modal && !w.contains(document.activeElement) && document.activeElement !== back) return; e.preventDefault(); e.stopPropagation(); done(); }
      else if (modal && e.key === 'Tab'){ const f = [...w.querySelectorAll('button')]; if (!f.length) return; e.preventDefault(); const i = f.indexOf(document.activeElement); f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus(); }
    };
    const done = () => {
      if (open !== done) return; open = null; openKey = ''; w.remove(); document.removeEventListener('keydown', key, true); removeEventListener('d2rc:account', done);
      if (from && from.isConnected) from.setAttribute('aria-expanded', 'false');
      if (modal && typeof pageLock === 'function') pageLock(false);
      if (back && back.isConnected && back.focus) back.focus({ preventScroll: true });
    };
    open = done; openKey = String(h);
    w.addEventListener('click', e => { if (e.target === w || e.target.closest('.cp-x')) done(); });
    document.addEventListener('keydown', key, true); addEventListener('d2rc:account', done);   // another account never sees this one's contents
    if (modal){ document.body.appendChild(w); if (typeof pageLock === 'function') pageLock(true); x.focus(); }
    else { (anchor.id === 'vSpace' ? anchor : anchor.parentNode).after(w); from.setAttribute('aria-expanded', 'true'); from.setAttribute('aria-controls', 'cpInline'); }
    // stack limits: one batched definition read after the click (cached); a failure leaves them unread
    const hs = [...new Set((b.stacks || []).map(s => s.h))].slice(0, 60);
    if (hs.length && typeof entMany === 'function'){
      try {
        const d = await entMany('DestinyInventoryItemDefinition', hs), maxOf = {};
        for (const k of hs){ const m = ((d[k] || {}).inventory || {}).maxStackSize; if (m && m > 1) maxOf[k] = m; }
        if (open === done && localStorage.getItem('acctOwner') === owner) bodyEl.innerHTML = body(b, st, maxOf, at, d);
      } catch {}
    }
  }
  document.addEventListener('click', e => { const t = e.target.closest && e.target.closest('[data-capdetail]'); if (t){ e.preventDefault(); show(t.getAttribute('data-capdetail'), t); } });
  document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-capdetail]')){ e.preventDefault(); show(e.target.getAttribute('data-capdetail'), e.target); } });
  window.CapacityPanel = { show, close, body };
})();
