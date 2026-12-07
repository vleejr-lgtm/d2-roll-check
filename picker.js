/* D2 Command Center: the one selection sheet (Task 05H, window.Picker).
   Every chooser in Loadouts and the Armor Optimizer (gear, exotics, subclass abilities, aspects, fragments, mods,
   shaders, ornaments, artifact perks, set bonuses) opens this sheet. No requests, no storage, no scoring: the caller
   hands it the options (already built from cached definitions) and gets a callback when one is picked. Picking edits
   the caller's draft only.

   Picker.open(cfg) -> { update(partial), close(reason) }   one sheet at a time (opening another replaces it)
   cfg: { id, qId, title, sub, items: [opt] | () => [opt], filters: [{ key, label, test(opt) }], filter, search,
          layout: 'list' | 'grid', selected: [key], multi, onPick(opt, ev), onClose(reason), foot(state) -> html,
          returnFocus: element, empty: text, attrs(opt) -> extra attribute html, note: html }
   opt:  { key, icon, name, desc, meta, right, group, state: '' | 'locked' | 'unknown' | 'unavail', why, hay, cls }
   The full list is searched (every word must match name, description, meta and hay); results render in chunks of
   CHUNK as you scroll (IntersectionObserver), so a long list never builds thousands of nodes at once.
   Keyboard: the search field is focused on open; ArrowDown / ArrowUp / Home / End move through options; Enter or Space
   picks; Escape or Close returns focus to the control that opened the sheet. Scrolling inside never closes it.
   Picker.refresh(items) swaps the options in place (background refresh): search text, filter, scroll and focus stay.
   Picker.perf() gives the last open / search / pick timings in ms (performance harness, tests/perf_studio.py). */
(function (root){
  'use strict';
  const CHUNK = 60, MAXDOM = 600;   // options in the DOM at most (End and scrolling included); search or filter reaches the rest
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const now = () => (root.performance && performance.now) ? performance.now() : Date.now();
  let P = null;   // the open sheet
  const timings = { open: [], search: [], pick: [] };
  const keep = (k, v) => { const l = timings[k]; l.push(Math.round(v * 10) / 10); if (l.length > 200) l.shift(); };

  function words(q){ return String(q || '').toLowerCase().split(/\s+/).filter(Boolean); }
  function hayOf(o){ return o._hay || (o._hay = [o.name, o.desc, o.meta, o.group, o.hay, o.right].filter(Boolean).join(' ').toLowerCase()); }
  function matches(){
    const w = words(P.q), f = (P.cfg.filters || []).find(x => x.key === P.filter);
    return P.items.filter(o => (!f || !f.test || f.test(o)) && w.every(x => hayOf(o).includes(x)));
  }
  function iconHtml(o){
    return o.icon ? '<img class="pk-ic" src="' + esc(o.icon) + '" alt="" loading="lazy" decoding="async" onerror="this.classList.add(\'pk-noimg\')">' : '<span class="pk-ic pk-noimg" aria-hidden="true"></span>';
  }
  // a small drawn padlock for an option that is visible but cannot be chosen right now (the reason is written next to it)
  const LOCK = '<span class="pk-lk" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg></span>';
  // 05L (iPhone finding): a card is never shorter than its text. Measured once drawn, again after the fonts load: a card whose text
  // overflows it (a browser that sized the card before the text wrapped) grows to what the text needs. Nothing changes when it fits.
  function fitCards(box){
    const run = () => { for (const o of box.querySelectorAll('.pk-o')){ const need = o.scrollHeight; if (need > o.clientHeight + 1) o.style.minHeight = need + 'px'; } };
    run(); if (root.requestAnimationFrame) root.requestAnimationFrame(run);
    if (root.document && root.document.fonts && root.document.fonts.ready) root.document.fonts.ready.then(run).catch(() => {});
  }
  function optHtml(o, i){
    const sel = P.sel.has(String(o.key)), st = o.state || '';
    const lbl = o.name + (o.meta ? ', ' + o.meta : '') + (sel ? ', selected' : '') + (st === 'locked' ? ', locked' : st === 'unknown' ? ', unlock unknown' : st === 'unavail' ? ', not available' : '') + (o.why ? '. ' + o.why : '') + (o.desc ? '. ' + o.desc : '');
    return '<button type="button" class="pk-o' + (sel ? ' on' : '') + (st ? ' st-' + st : '') + (o.cls ? ' ' + esc(o.cls) : '') + '" data-pk="' + esc(o.key) + '" data-pki="' + i + '" tabindex="-1" role="option" aria-selected="' + sel + '"' + (st === 'locked' && !sel ? ' aria-disabled="true"' : '') + ' aria-label="' + esc(lbl) + '"' +
      (P.cfg.attrs ? ' ' + P.cfg.attrs(o) : '') + (o.why || o.desc ? ' title="' + esc((o.why ? o.why + (o.desc ? ' · ' : '') : '') + (o.desc || '')) + '"' : '') + '>' + iconHtml(o) +
      '<span class="pk-t"><b>' + esc(o.name) + '</b>' + (o.desc ? '<span class="pk-d">' + esc(o.desc) + '</span>' : '') + (o.meta ? '<span class="pk-m">' + esc(o.meta) + '</span>' : '') + (st === 'locked' && o.why && !o.quiet ? '<span class="pk-why">' + esc(o.why) + '</span>' : '') + '</span>' +
      (st === 'locked' ? LOCK : '') + (o.right != null && o.right !== '' ? '<span class="pk-r">' + esc(o.right) + '</span>' : '') +
      (sel ? '<span class="pk-chk" aria-hidden="true">✓</span>' : '') + '</button>';
  }
  function groupHead(g){ return '<div class="pk-g" role="presentation">' + esc(g) + '</div>'; }
  // the next chunk of the current matches (with group headings where the group changes)
  function appendChunk(){
    const list = P.list, box = P.el.querySelector('.pk-list'); if (!box) return;
    const from = P.shown, to = Math.min(list.length, from + CHUNK, MAXDOM);
    if (to <= from) return;
    let h = '', last = from ? list[from - 1].group : null;
    for (let i = from; i < to; i++){ const o = list[i]; if (o.group && o.group !== last){ h += groupHead(o.group); last = o.group; } h += optHtml(o, i); }
    const s = box.querySelector('.pk-more'); if (s) s.remove();
    const capped = to >= MAXDOM && to < list.length;
    box.insertAdjacentHTML('beforeend', h + (capped ? '<div class="pk-cap" role="status">Showing the first ' + MAXDOM + ' of ' + list.length + '. Search or use a filter to reach the others.</div>'
      : to < list.length ? '<div class="pk-more" aria-hidden="true">' + (list.length - to) + ' more</div>' : ''));
    P.shown = to; fitCards(box);
    const m = box.querySelector('.pk-more'); if (m && P.io) P.io.observe(m);
  }
  function drawList(keepScroll){
    const t0 = now(), box = P.el.querySelector('.pk-list'), sc = keepScroll ? box.scrollTop : 0;
    if (P.io) P.io.disconnect();   // the old sentinel goes with the old rows
    P.list = matches(); P.shown = 0; box.innerHTML = '';
    if (!P.list.length) box.innerHTML = '<div class="pk-empty">' + esc(P.items.length ? 'Nothing matches "' + P.q + '".' : (P.cfg.empty || 'Nothing to choose from.')) + '</div>';
    else { appendChunk(); if (keepScroll){ let n = P.shown; while (P.shown < Math.min(P.list.length, MAXDOM) && box.scrollHeight - box.clientHeight < sc){ appendChunk(); if (P.shown === n) break; n = P.shown; } box.scrollTop = sc; } }
    const c = P.el.querySelector('.pk-count'); if (c) c.textContent = P.list.length + (P.list.length === P.items.length ? '' : ' of ' + P.items.length);
    return now() - t0;
  }
  function drawFilters(){
    const f = P.cfg.filters || [], el = P.el.querySelector('.pk-fil'); if (!el) return;
    el.innerHTML = f.map(x => '<button type="button" class="chip' + (P.filter === x.key ? ' on' : '') + '" data-pkf="' + esc(x.key) + '" aria-pressed="' + (P.filter === x.key) + '">' + esc(x.label) + '</button>').join('');
    el.hidden = !f.length;
  }
  function drawFoot(){ const el = P.el.querySelector('.pk-foot-x'); if (el) el.innerHTML = P.cfg.foot ? P.cfg.foot({ selected: [...P.sel] }) : ''; }
  function shell(){
    const c = P.cfg;
    return '<div class="pk-scrim" data-pkclose="scrim"></div><div class="pk-sheet" role="dialog" aria-modal="true" aria-labelledby="pkTitle">' +
      '<div class="pk-head"><div class="pk-ti"><b id="pkTitle">' + esc(c.title || 'Choose') + '</b>' + (c.sub ? '<span class="pk-sub">' + esc(c.sub) + '</span>' : '') + '</div>' +
      '<button type="button" class="ghost pk-x" data-pkclose="button" aria-label="Close">✕</button></div>' +
      '<div class="pk-q"><input type="search" id="' + esc(c.qId || 'pkQ') + '" placeholder="Search by name or description" autocomplete="off" aria-label="Search ' + esc(c.title || 'options') + '" value="' + esc(P.q) + '"><span class="pk-count dim-lbl"></span></div>' +
      '<div class="pk-fil" role="group" aria-label="Filters"></div>' + (c.note ? '<div class="pk-note dim-lbl">' + c.note + '</div>' : '') +
      '<div class="pk-list ' + (c.layout === 'grid' ? 'pk-grid' : 'pk-rows') + '" role="listbox" aria-label="' + esc(c.title || 'Options') + '"' + (c.multi ? ' aria-multiselectable="true"' : '') + '></div>' +
      '<div class="pk-foot"><span class="pk-foot-x"></span><button type="button" class="primary" data-pkclose="done">Done</button></div></div>';
  }
  function resolve(items){ try { return typeof items === 'function' ? items() || [] : items || []; } catch (e){ return []; } }
  function open(cfg){
    const t0 = now();
    if (P) close('replaced', true);
    const el = document.createElement('div');
    el.className = 'pk-root'; el.id = cfg.id || 'pkSheet';
    const back = cfg.returnFocus || document.activeElement;
    P = { cfg, el, q: cfg.search || '', filter: cfg.filter || ((cfg.filters || [])[0] || {}).key || '', sel: new Set((cfg.selected || []).map(String)), items: resolve(cfg.items), list: [], shown: 0,
      back, backSel: cfg.backSel || selectorOf(back) };
    el.innerHTML = shell();
    document.body.appendChild(el);
    document.documentElement.classList.add('pk-open');
    if (typeof root.pageLock === 'function') root.pageLock(true);   // the page behind stops scrolling (core.js)
    const box = el.querySelector('.pk-list');
    if ('IntersectionObserver' in root) P.io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && P) appendChunk(); }, { root: box, rootMargin: '200px' });
    el.addEventListener('click', onClick); el.addEventListener('input', onInput); el.addEventListener('keydown', onKey);
    // a wheel or swipe over the backdrop or the sheet's frame never scrolls the page behind (some platforms scroll a locked
    // root from a fixed overlay); inside the option list it scrolls the list, which contains its own overscroll
    const hold = e => { if (!e.target.closest('.pk-list')) e.preventDefault(); };
    el.addEventListener('wheel', hold, { passive: false }); el.addEventListener('touchmove', hold, { passive: false });
    drawFilters(); drawList(false); drawFoot();
    const q = el.querySelector('.pk-q input'); if (q) q.focus({ preventScroll: true });
    keep('open', now() - t0);
    // a handle acts only on its own sheet: once another sheet opened (or this one closed) it does nothing
    const mine = P, h = { el, update: partial => { if (P === mine) update(partial); }, close: r => { if (P === mine) close(r); }, isOpen: () => P === mine };
    P.handle = h; return h;
  }
  // a selector that finds the opener again after the page redrew it (the editor redraws on every change)
  function selectorOf(e){
    if (!e || !e.getAttribute) return null;
    if (e.id) return '#' + CSS.escape(e.id);
    for (const a of e.attributes || []) if (/^data-/.test(a.name) && a.value) return '[' + a.name + '="' + CSS.escape(a.value) + '"]';
    return null;
  }
  function update(partial){
    if (!P) return;
    Object.assign(P.cfg, partial || {});
    if (partial && 'selected' in partial) P.sel = new Set((partial.selected || []).map(String));
    if (partial && 'items' in partial) P.items = resolve(partial.items);
    if (partial && ('title' in partial || 'sub' in partial)){ const t = P.el.querySelector('#pkTitle'); if (t) t.textContent = P.cfg.title || 'Choose'; const s = P.el.querySelector('.pk-sub'); if (s) s.textContent = P.cfg.sub || ''; }
    const focusKey = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.pk : null;
    drawFilters(); drawList(true); drawFoot();
    if (focusKey != null){ const f = P.el.querySelector('[data-pk="' + CSS.escape(focusKey) + '"]'); if (f) f.focus({ preventScroll: true }); }
  }
  function refresh(items){ if (P) update({ items }); }
  function close(reason, silent){
    if (!P) return;
    const p = P; P = null;
    clearTimeout(qT); qT = null;   // a pending search belongs to the closed sheet
    try { if (p.io) p.io.disconnect(); } catch {}
    p.el.remove();
    if (!document.querySelector('.pk-root')) document.documentElement.classList.remove('pk-open');
    if (typeof root.pageLock === 'function') root.pageLock(false);
    if (!silent && p.cfg.onClose) try { p.cfg.onClose(reason || 'close'); } catch {}
    if (!silent && p.back && p.back.isConnected && p.back.focus) p.back.focus({ preventScroll: true });
    else if (!silent && p.backSel){ const b = document.querySelector(p.backSel); if (b && b.focus) b.focus({ preventScroll: true }); }
  }
  function onClick(e){
    const c = e.target.closest('[data-pkclose]'); if (c){ close(c.dataset.pkclose); return; }
    const f = e.target.closest('[data-pkf]'); if (f){ P.filter = f.dataset.pkf; drawFilters(); drawList(false); return; }
    const o = e.target.closest('[data-pk]'); if (!o) return;
    const t0 = now(), opt = P.list[+o.dataset.pki] || P.items.find(x => String(x.key) === o.dataset.pk);
    if (!opt || opt.state === 'unavail') return;
    const k = String(opt.key);
    if (P.cfg.multi){ if (P.sel.has(k)) P.sel.delete(k); else P.sel.add(k); } else P.sel = new Set([k]);
    const keepOpen = P.cfg.onPick ? P.cfg.onPick(opt, e) : false;
    keep('pick', now() - t0);
    if (!P) return;
    if (!P.cfg.multi && keepOpen !== true){ close('pick'); return; }
    // multi pick (fragments, mods, artifact perks): the option list stays where it is
    const was = o.dataset.pk; update({});
    const again = P && P.el.querySelector('[data-pk="' + CSS.escape(was) + '"]'); if (again) again.focus({ preventScroll: true });
  }
  let qT = null;
  function onInput(e){
    if (!e.target.matches('.pk-q input')) return;
    P.q = e.target.value;
    clearTimeout(qT);
    const t0 = now(), mine = P;
    if (P.items.length <= 400){ drawList(false); keep('search', now() - t0); return; }
    qT = setTimeout(() => { if (P !== mine) return; drawList(false); keep('search', now() - t0); }, 80);
  }
  function onKey(e){
    if (e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); close('escape'); return; }
    const opts = () => [...P.el.querySelectorAll('.pk-list [data-pk]')];
    const a = document.activeElement, inQ = a && a.matches && a.matches('.pk-q input');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End'){
      if (inQ && (e.key === 'Home' || e.key === 'End')) return;
      const l = opts(); if (!l.length) return;
      e.preventDefault();
      let i = l.indexOf(a);
      if (e.key === 'Home') i = 0; else if (e.key === 'End'){ let n = -1; while (P.shown < P.list.length && P.shown !== n){ n = P.shown; appendChunk(); } const l2 = opts(); l2[l2.length - 1].focus(); return; }
      else if (e.key === 'ArrowDown') i = i < 0 ? 0 : Math.min(l.length - 1, i + 1); else i = i <= 0 ? -1 : i - 1;
      if (i < 0){ const q = P.el.querySelector('.pk-q input'); if (q) q.focus(); return; }
      if (i >= l.length - 2 && P.shown < P.list.length) appendChunk();
      l[i].focus(); l[i].scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key === 'Enter' && inQ){ const l = opts(); if (l.length === 1 || (l.length && P.cfg.enterFirst)){ e.preventDefault(); l[0].click(); } return; }
    if (e.key === 'Tab'){
      // focus stays inside the sheet while it is open
      const f = [...P.el.querySelectorAll('button:not([disabled]), input')].filter(x => x.offsetParent !== null && (x.tabIndex >= 0 || x === a));
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && a === first){ e.preventDefault(); last.focus(); } else if (!e.shiftKey && a === last){ e.preventDefault(); first.focus(); }
    }
  }
  root.Picker = {
    open, update, refresh, close: r => close(r), isOpen: () => !!P, current: () => P ? { id: P.el.id, q: P.q, filter: P.filter, selected: [...P.sel], count: P.list.length, shown: P.shown } : null,
    perf: () => JSON.parse(JSON.stringify(timings)), CHUNK, MAXDOM, esc
  };
})(typeof window !== 'undefined' ? window : globalThis);
