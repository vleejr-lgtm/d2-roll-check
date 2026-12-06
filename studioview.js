/* D2 Command Center: the Loadout Studio workspace (Task 05H, window.StudioView). Draws the build editor (#loEditor /
   #loEditBox, every id and data-le* hook of the 05A editor kept) as a full-height workspace: sections for Subclass,
   Weapons, Armor, Mods (with placement), Fashion, Artifact, Stat goals and Notes, a summary column that stays in view
   (six stats, readiness, gear) and a sticky action bar (Undo, Redo, Open in optimizer, Cancel, Update, Save as new).
   Every chooser is the one selection sheet (picker.js). Every change is a draft change through the page's edit() (one
   undo step each): nothing here sends anything to Bungie. The only reads are definitions (entMany, cached) and, after a
   click on "Use current artifact", one profile read of the artifact progressions (components 104 and 202).
   Uses the page's state and helpers at call time (state, L, esc, img, tile, subTile, plugList, candidates, recOf, edit,
   drawEditor, entMany, bungie, getAccount, OptView, Studio, Picker), like optimizerview.js. */
(function (){
  'use strict';
  const S = () => window.Studio, P = () => window.Picker, OV = () => window.OptView;
  const ASLOTS = ['helmet', 'arms', 'chest', 'legs', 'class'], WSLOTS = ['kinetic', 'energy', 'power'];
  const STATS = ['Weapons', 'Health', 'Class', 'Grenade', 'Super', 'Melee'];
  const KNOWN_W = { read: 'read from Bungie', manual: 'set by you', partial: 'partly read', empty: 'empty', unavailable: 'not read', unsupported: 'not set', unknown: 'unknown' };
  // memory caches for the page's life (definitions themselves are cached by entMany in IndexedDB)
  const C = { full: {}, sets: {}, sub: {}, artDef: {}, artAll: null, art: {}, loading: {} };
  const lite = h => ((typeof state !== 'undefined' && state.defs) || {})[h] || null;   // the page's lite manifest (a top level const, not a window property)
  const nameOf = h => (C.full[h] && (C.full[h].displayProperties || {}).name) || (lite(h) || {}).n || (state.plugDefs[h] || {}).n || '';
  const iconOf = h => { const p = (C.full[h] && (C.full[h].displayProperties || {}).icon) || (lite(h) || {}).i || (state.plugDefs[h] || {}).i; return p ? img(p) : ''; };
  const descOf = h => S().tidy((C.full[h] && (C.full[h].displayProperties || {}).description) || '');
  // a lite definition in the shape studio.js reads (plug category from the item type text) when no full definition is loaded
  const pseudo = h => { if (C.full[h]) return C.full[h]; const d = lite(h); if (!d) return null; const t = d.t || '';
    return { hash: h, displayProperties: { name: d.n, icon: d.i }, itemTypeDisplayName: t, plug: { plugCategoryIdentifier: /shader/i.test(t) ? 'shader' : /ornament/i.test(t) ? 'armor_skins' : '' } }; };
  const defsProxy = () => new Proxy({}, { get: (o, h) => pseudo(+h) || undefined });
  const MAX_MODS = 40;
  // the app's confirmation; the change runs only if the same draft is still open when you answer
  const ask = (title, body, ok, fn) => { const D0 = state.draft; uiConfirm({ title, body, ok }).then(yes => { if (yes && state.draft === D0) fn(); }); };
  const dpOf = d => { const p = (d && d.displayProperties) || {}; return p.description ? Object.assign({}, p, { description: S().tidy(p.description) }) : p; };   // a definition without display properties never breaks a redraw
  const live = D => state.draft === D && (ls.get('acctOwner') || '') === D.owner;
  // plug category: the full definitions the Studio loaded first, then the page's own (plugs from the read)
  const catFn = h => (C.full[h] && C.full[h].plug && C.full[h].plug.plugCategoryIdentifier) || plugCat(h);

  async function full(hashes, type){
    type = type || 'DestinyInventoryItemDefinition';
    const bag = type === 'DestinyPlugSetDefinition' ? C.sets : type === 'DestinyArtifactDefinition' ? C.artDef : C.full;
    const want = [...new Set(hashes)].filter(h => h && !bag[h]);
    if (want.length){ const got = await entMany(type, want); for (const h in got) if (got[h]) bag[h] = Object.assign({ hash: +h }, got[h]); }
    return bag;
  }
  // the plugs this account owns (profile and character plug sets, component 305 of the page's read); null when not read
  function owned(){ return state.plugOwned || null; }

  /* ---------------- subclass ---------------- */
  async function loadSub(hash, id){
    const k = hash + ':' + (id || '');
    if (C.sub[k]) return C.sub[k];
    if (C.loading[k]) return C.loading[k];
    return (C.loading[k] = (async () => {
      await full([hash]); const def = C.full[hash];
      const es = (((def || {}).sockets || {}).socketEntries) || [];
      await full(es.map(e => e.reusablePlugSetHash || e.randomizedPlugSetHash).filter(Boolean), 'DestinyPlugSetDefinition');
      const hs = es.flatMap(e => (((C.sets[e.reusablePlugSetHash] || C.sets[e.randomizedPlugSetHash] || {}).reusablePlugItems) || []).map(p => p.plugItemHash).concat(e.singleInitialItemHash || []));
      const reusable = id && state.reusable && state.reusable[id] ? state.reusable[id].plugs || null : null;
      if (reusable) for (const i in reusable) for (const p of reusable[i]) hs.push(p.plugItemHash);
      await full(hs.filter(Boolean));
      const m = S().subclassModel(def, { defs: C.full, plugSets: C.sets, reusable, owned: owned(), ownedSets: state.plugSetsSeen || null, plugged: new Set(id && state.snap.sockets[id] ? state.snap.sockets[id].filter(Boolean) : []) });
      C.sub[k] = m; delete C.loading[k]; return m;
    })().catch(e => { delete C.loading[k]; throw e; }));
  }
  const subModelNow = sc => sc && sc.hash ? C.sub[sc.hash + ':' + (sc.id || '')] || null : null;
  // 05L: plugs filed before their definitions were read are sorted in the draft and in every copy it is compared with
  // or can return to, together, so reading a definition never counts as an edit
  function sortDraft(D){
    if (!L.resortSubclass(D.lo.subclass, catFn)) return;
    const sorted = json => { const o = JSON.parse(json); return L.resortSubclass(o.subclass, catFn) ? JSON.stringify(o) : json; };
    D.saved = sorted(D.saved); D.hist = (D.hist || []).map(sorted); D.fut = (D.fut || []).map(sorted);
    if (D.orig) L.resortSubclass(D.orig.subclass, catFn);
  }
  function plugBtn(sock, cur, label){
    const n = cur ? nameOf(cur) || 'Unknown plug' : 'Not chosen';
    return '<button type="button" class="ls-plug' + (cur ? '' : ' empty') + '" data-lsplug="' + sock.index + '" aria-label="' + esc(label + ': ' + n + '. Change') + '" title="' + esc(cur ? n + (descOf(cur) ? ': ' + descOf(cur) : '') : label + ': choose') + '">' +
      (cur && iconOf(cur) ? '<img src="' + iconOf(cur) + '" alt="" decoding="async" loading="lazy">' : '<span class="ls-pi" aria-hidden="true"></span>') + '<span><span class="ls-pl">' + esc(label) + '</span><b>' + esc(n) + '</b></span></button>';
  }
  function subHtml(D){
    const lo = D.lo, sc = lo.subclass, d = sc && sc.hash ? lite(sc.hash) : null;
    const head = '<div class="ls-row">' + subTile(sc, plugList(sc)) + '<div class="ls-i"><b>' + esc(d ? d.n || 'Subclass' : sc ? 'Subclass ' + sc.hash : 'No subclass') + '</b><span class="dim-lbl">' + esc(sc ? 'Abilities, aspects and fragments: ' + (KNOWN_W[lo.known.subclass] || lo.known.subclass) : 'Not specified (left as it is when applied)') + '</span></div>' +
      '<button class="ghost" type="button" data-lepick="subclass">' + (sc ? 'Change subclass' : 'Choose subclass') + '</button><button class="ghost" type="button" id="lsSubEq">Use equipped</button>' + (sc ? '<button class="ghost" type="button" data-leclear="subclass" aria-label="Clear Subclass">✕</button>' : '') + '</div>';
    if (!sc || !sc.hash) return head;
    const m = subModelNow(sc);
    if (!m){ loadSub(sc.hash, sc.id).then(() => { if (live(D)) drawEditor(); }).catch(e => { D.subErr = e.message; if (live(D)) drawEditor(); });
      return head + '<div class="dim-lbl ls-load">' + (D.subErr ? 'Could not read the subclass definition: ' + esc(D.subErr) : 'Reading the subclass options...') + '</div>'; }
    if (!m.sockets.length) return head + '<div class="dim-lbl">Bungie\'s definition lists no editable sockets for this subclass. Its plugs are kept as read.</div>';
    const by = {}; for (const p of sc.plugs || []) by[p.socket] = p.hash;
    sortDraft(D);
    const chk = S().checkSubclass(sc, m, C.full), fx = S().statEffects([...(chk.fragments || []), ...(chk.aspects || [])], C.full, window.ModRules);
    const fxs = STATS.filter(x => fx.perm[x]).map(x => (fx.perm[x] > 0 ? '+' : '') + fx.perm[x] + ' ' + x).concat(STATS.filter(x => fx.cond[x]).map(x => (fx.cond[x] > 0 ? '+' : '') + fx.cond[x] + ' ' + x + ' (conditional)'));
    const secs = S().sectionsOf(m).map(sec => {
      const cnt = sec.key === 'fragments' ? '<span class="ls-cnt' + (chk.capacity != null && chk.used > chk.capacity ? ' bad' : '') + '">' + (chk.used == null ? '?' : chk.used) + ' / ' + (chk.capacity == null ? '?' : chk.capacity) + ' slots</span>' : '';
      const filled = s => by[s.index] && !S().isEmptyPlug(by[s.index], C.full);
      const socks = sec.key === 'fragments' && chk.capacity != null ? sec.sockets.filter((s, i) => i < Math.max(chk.capacity, sec.sockets.filter(filled).length)) : sec.sockets;
      // 05H hotfix: an empty socket shows as empty (never a chosen plug); a filled aspect or fragment has its own remove button
      return '<div class="ls-sub-sec"><div class="ls-sub-h">' + esc(sec.label) + cnt + '</div><div class="ls-plugs">' + socks.map((s, i) => { const lbl = sec.label + (sec.sockets.length > 1 ? ' ' + (i + 1) : ''), cur = filled(s) ? by[s.index] : 0;
        return '<div class="ls-plugw">' + plugBtn(s, cur, lbl) + ((sec.key === 'fragments' || sec.key === 'aspects') && cur ? '<button type="button" class="ghost ls-unplug" data-lsunplug="' + s.index + '" aria-label="' + esc('Remove ' + (nameOf(cur) || 'this') + ' from ' + lbl) + '" title="Remove">✕</button>' : '') + '</div>'; }).join('') + '</div></div>';
    }).join('');
    return head + '<div class="ls-subgrid">' + secs + '</div>' +
      '<div class="dim-lbl ls-fx">Stat effects (optimizer rules): ' + esc(fxs.join(', ') || 'none') + (fx.unknown.length ? ' · ' + fx.unknown.length + ' unknown' : '') + '</div>' + issuesHtml(chk.issues) +
      '<div class="ls-acts"><button class="ghost" type="button" id="lsSubOrig"' + (D.orig && D.orig.subclass ? '' : ' disabled') + '>Copy from the original build</button><button class="ghost" type="button" id="lsSubReset">Reset section</button></div>';
  }
  function openPlug(D, idx, back){
    let sc = D.lo.subclass; const m = subModelNow(sc); if (!m) return;
    if (!(sc.plugs || []).length && S().chosenOf(sc).length){
      // imported or older drafts may list Super, aspects and fragments without socket indexes: place them on this
      // subclass's sockets first (anything that fits no socket stays in "other", unresolved), then edit
      edit(lo => { lo.subclass = S().placeOnSockets(lo.subclass, m, catFn, L); }); sc = D.lo.subclass;
    }
    const sock = m.sockets.find(s => s.index === idx); if (!sock) return;
    const by = {}; for (const p of sc.plugs || []) by[p.socket] = p.hash;
    const taken = new Set(m.sockets.filter(s => s.key === sock.key && s.index !== idx).map(s => by[s.index]).filter(Boolean));
    const fx = h => { const e = S().statEffects([h], C.full, window.ModRules); return STATS.filter(x => e.perm[x]).map(x => (e.perm[x] > 0 ? '+' : '') + e.perm[x] + ' ' + x).concat(STATS.filter(x => e.cond[x]).map(x => (e.cond[x] > 0 ? '+' : '') + e.cond[x] + ' ' + x + ' (conditional)')).join(', '); };
    const opts = [{ key: 0, name: 'Empty', desc: 'Leave this socket empty (an explicit choice)', group: '' }].concat(sock.options.map(o => ({ key: o.hash, icon: o.icon ? img(o.icon) : '', name: o.name, desc: o.desc, meta: [o.type, fx(o.hash), o.unlocked === false ? 'Not unlocked' : o.unlocked === null ? '' : 'Unlocked', taken.has(o.hash) ? 'Already in another ' + sock.label.toLowerCase() + ' socket' : ''].filter(Boolean).join(' · '),
      state: o.unlocked === false ? 'locked' : o.unlocked === null ? 'unknown' : taken.has(o.hash) ? 'unavail' : '', why: taken.has(o.hash) ? 'Already chosen in another socket' : o.unlocked === false ? 'Not unlocked on this account: kept as a plan, not ready' : '' })));
    P().open({ id: 'lsPlugSheet', qId: 'lsPlugQ', title: sock.label, sub: (nameOf(sc.hash) || 'Subclass') + ' · socket ' + (idx + 1), items: opts, selected: [String(by[idx] || 0)], returnFocus: back, layout: 'list',
      filters: [{ key: '', label: 'All' }, { key: 'u', label: 'Unlocked', test: o => o.state !== 'locked' }],
      onPick(o){ if (!live(D)) return; const h = +o.key || 0; if ((by[idx] || 0) === h) return;
        edit(lo => { lo.subclass = S().setPlug(lo.subclass, idx, h, catFn, L); lo.known.subclass = 'manual'; }); } });
  }

  /* ---------------- gear ---------------- */
  function gearHtml(D, slots){
    return '<div class="le-slots">' + slots.map(s => withSockets(D, s, slotLine2(D.lo, s))).join('') + '</div>';
  }
  // 05H hotfix: draft only perk (weapons) and mod (armor) choices for the exact copy in a slot
  function withSockets(D, slot, html){
    const x = D.lo.items.find(i => i.slot === slot && i.equip !== false), r = x && recOf(x.id); if (!r) return html;
    const n = (x.plugs || []).filter(p => p.socket != null).length, w = WSLOTS.includes(slot);
    const b = '<button class="ghost" type="button" data-lssock="' + slot + '" title="' + (w ? 'Plan perks this copy can select (draft only)' : 'Plan mods for this piece (draft only)') + '">' + (w ? 'Perks' : 'Mods') + (n ? ' (' + n + ' planned)' : '') + '</button>';
    const st = w ? [] : stalePerks(x, r);
    const note = st.length ? '<div class="dim-lbl ls-stale" role="status">Planned perks this copy does not have: ' + esc(st.map(p => nameOf(p.hash) || 'unknown perk').join(', ')) + '. <button class="ghost" type="button" data-lsdropstale="' + slot + '">Remove from this draft</button></div>' : '';
    const i = html.lastIndexOf('</div>'); return html.slice(0, i) + b + html.slice(i) + note;
  }
  // 05L: an exact armor copy whose planned plugs include an intrinsic or exotic perk it does not have (a build saved before a
  // replacement kept the old copy's perks, or an import planned them): shown, never removed by itself
  function stalePerks(x, r){
    const have = state.snap && state.snap.sockets && state.snap.sockets[x.id] || [];
    return (x.plugs || []).filter(p => p.hash && p.socket != null && have[p.socket] !== p.hash && catFn(p.hash) && !['general', 'slot', 'activity'].includes(window.ModRules.plugKind(catFn(p.hash))));
  }
  async function openSockets(D, slot, back){
    const x = D.lo.items.find(i => i.slot === slot && i.equip !== false), r = x && recOf(x.id); if (!r) return;
    const lv = state.alRead && state.alRead.items[x.id];
    if (!lv || !lv.sockets){ D.err = 'This copy\'s sockets are not in the read yet. Use Read armor stats (Mods section), then try again.'; drawEditor(); return; }
    const w = WSLOTS.includes(slot);
    try { await full([x.hash]); } catch {}
    const hs = lv.sockets.map(s => s.h).concat(...Object.values(lv.reusable || {}).map(l => l.map(p => p.h)));
    try { await full(hs.filter(Boolean)); } catch {}
    if (!lv.reusable || !Object.keys(lv.reusable).length){ D.err = 'Bungie did not send the selectable options for this copy (component 310). Use Read armor stats, then try again.'; drawEditor(); return; }
    const plan = {}; for (const p of x.plugs || []) if (p.socket != null) plan[p.socket] = p.hash;
    let cols;
    if (w){ cols = (window.ApplyPlan ? ApplyPlan.columns(C.full[x.hash], C.full, lv) : []).map(c => ({ i: c.socketIndex, label: c.label })); }
    else {
      const M = window.ModRules, catOf = h => (((C.full[h] || {}).plug || {}).plugCategoryIdentifier || '');
      cols = lv.sockets.map((s, i) => ({ i, k: M.plugKind(catOf(s.h)), cat: catOf(s.h) })).filter(c => ['general', 'slot', 'activity'].includes(c.k)).map((c, n) => ({ i: c.i, cat: c.cat, label: (c.k === 'general' ? 'General mod' : c.k === 'activity' ? 'Activity mod' : 'Slot mod') + ' ' + (n + 1) }));
    }
    const optsFor = c => {
      const cur = (lv.sockets[c.i] || {}).h, list = w ? (lv.reusable[c.i] || []).map(p => ({ h: p.h, can: p.canInsert && p.enabled }))
        : (OV().opt().mods || []).filter(m => (((C.full[m.hash] || OV().opt().full[m.hash] || {}).plug || {}).plugCategoryIdentifier || '') === c.cat).map(m => ({ h: m.hash, can: !!m.unlocked, cost: m.cost }));
      const seen = new Set(), out = [];
      for (const o of [{ h: cur, can: true }].concat(list)) if (o.h && !seen.has(o.h)){ seen.add(o.h); out.push(o); }
      return out.map(o => ({ key: c.i + ':' + o.h, icon: iconOf(o.h), name: nameOf(o.h) || 'Unknown plug', desc: descOf(o.h), group: c.label, right: o.cost != null ? o.cost : '',
        meta: [o.h === cur ? 'On the copy now' : '', plan[c.i] === o.h ? 'Planned' : '', o.can ? (w ? 'Selectable on this copy' : 'Owned') : (w ? 'Not selectable on this copy' : 'Not unlocked')].filter(Boolean).join(' · '),
        state: o.can || o.h === cur ? '' : 'unavail', why: o.can || o.h === cur ? '' : (w ? 'This copy cannot select it (never offered as a switch)' : 'Not unlocked on this account') }));
    };
    const sel = () => cols.map(c => c.i + ':' + (plan[c.i] || (lv.sockets[c.i] || {}).h)).filter(Boolean);
    const foot = () => { if (w) return Object.keys(plan).length + ' planned (draft only; Apply changes them in game after review)';
      const want = Object.entries(plan).map(([s, h]) => ({ socket: +s, hash: h })), P = want.length && window.ApplyLoadout ? ApplyLoadout.modProjection(lv, want, Object.assign({}, OV().opt().full, C.full), { owned: state.alRead.owned }) : null;
      return P ? 'Energy with this plan and the mods already plugged: ' + P.total + ' / ' + (P.cap == null ? '?' : P.cap) + (P.over ? ' · ' + P.bad : '') : 'No mod planned for this piece'; };
    const h = P().open({ id: 'lsSockSheet', qId: 'lsSockQ', title: (w ? 'Perks: ' : 'Mods: ') + r.name, sub: w ? 'Only perks this exact copy can select. Choosing one plans it; nothing changes until Apply.' : 'Mods you own for each socket of this piece. Choosing one plans it; existing mods are never removed for you.', items: () => cols.flatMap(optsFor), selected: sel(), returnFocus: back, foot,
      empty: w ? 'Bungie lists no selectable perk columns for this copy.' : 'This piece has no armor mod sockets in the read.',
      onPick(o){ if (!live(D)) return true; const [si, hh] = String(o.key).split(':').map(Number);
        edit(lo => { const it = lo.items.find(i => i.slot === slot && i.equip !== false); if (!it) return; const cur = (lv.sockets[si] || {}).h;
          it.plugs = (it.plugs || []).filter(p => p.socket !== si).concat(hh === cur ? [] : [{ socket: si, hash: hh }]); if (!it.plugs.length) delete it.plugs;
          if (w) lo.known.perks = 'manual'; else lo.known.mods = 'manual'; });
        if (hh === (lv.sockets[si] || {}).h) delete plan[si]; else plan[si] = hh;
        h.update({ selected: sel(), items: () => cols.flatMap(optsFor) }); return true; } });
  }
  // one slot: the exact copy, or the definition with a Needs review mark when no exact copy is chosen (never a "?" when the
  // definition is known), or empty
  function slotLine2(lo, slot){
    const x = lo.items.find(i => i.slot === slot && i.equip !== false), r = x && recOf(x.id);
    if (r || !x) return slotLine(lo, slot);
    const d = lite(x.hash) || {};
    const why = x.res === 'exact' ? 'This copy is not in the current read' : x.res === 'definition' ? 'Any copy of this item: pick the exact copy to use' : 'Needs review: pick one of your copies';
    return '<div class="le-slot"><span class="lt r' + (d.tier || 0) + ' ls-rev" title="' + esc((d.n || 'Unknown item') + ': ' + why) + '"><span class="lt-i">' + (d.i ? '<img decoding="async" src="' + img(d.i) + '" alt="">' : '') + '<span class="ls-revb">Needs review</span></span><span class="lt-s">' + esc(L.SLOT_LABEL[slot]) + '</span></span>' +
      '<div class="le-i"><b title="' + esc(d.n || '') + '">' + esc(d.n || 'Unknown item') + '</b><span>' + esc(why) + '</span></div>' +
      '<button class="ghost" type="button" data-lepick="' + slot + '">Resolve</button><button class="ghost" type="button" data-leclear="' + slot + '" aria-label="Clear ' + esc(L.SLOT_LABEL[slot]) + '">✕</button></div>';
  }
  function openGear(D, slot, back){
    const list = candidates(slot, D.lo.cls), x = D.lo.items.find(i => i.slot === slot && i.equip !== false), want = x ? x.hash : null;
    const loc = r => r.equipped ? 'Equipped' : r.charId ? 'On a character' : r.loc && /vault/i.test(r.loc) ? 'Vault' : r.loc || '';
    const opts = list.map(r => { const v = verdictTag(r), inLo = WeaponEval.inLoadout(state.loadouts, r.id);
      const perks = (state.snap.sockets[r.id] || []).map(h => (state.plugDefs[h] || {})).filter(p => p.n && /frames|barrels|magazines|traits|perks|intrinsics/.test(p.c || '')).map(p => p.n).slice(0, 5);
      return { key: r.id, icon: r.icon ? img(r.icon) : '', name: r.name, group: want && r.hash === want ? 'Matching copies of the planned item' : (subclassSlot(slot) ? 'Subclasses' : 'Other items'),
        desc: perks.length ? perks.join(' · ') : r.type, meta: [r.type, r.power ? r.power + ' power' : '', r.tier ? 'Tier ' + r.tier : '', dupTag(r), v ? v.label : '', r.locked ? 'Locked' : '', inLo === true ? 'In a saved loadout' : inLo === null ? 'Loadout use unknown' : '', r.loc].filter(Boolean).join(' · '),
        right: r.equipped ? 'Equipped' : '', hay: [r.type, loc(r), r.loc, v ? v.label : ''].join(' '), loc: loc(r), match: !!(want && r.hash === want) }; })
      .sort((a, b) => (b.match - a.match));
    P().open({ id: 'lePick', qId: 'lePickQ', title: 'Choose ' + L.SLOT_LABEL[slot], sub: list.length + ' in this read for ' + clsName(D.lo.cls) + '. Every copy you own, on characters and in the vault. Nothing is moved.', items: opts, returnFocus: back,
      selected: x && x.id ? [x.id] : [], attrs: o => 'data-lechoose="' + esc(o.key) + '"', empty: 'Nothing in this read fits ' + L.SLOT_LABEL[slot] + ' for ' + clsName(D.lo.cls) + '.',
      filters: [{ key: '', label: 'All' }].concat(want ? [{ key: 'm', label: 'Matching', test: o => o.match }] : []).concat([{ key: 'e', label: 'Equipped', test: o => o.loc === 'Equipped' }, { key: 'c', label: 'On characters', test: o => o.loc !== 'Vault' }, { key: 'v', label: 'Vault', test: o => o.loc === 'Vault' }]),
      // an unresolved reference (template or a copy not in this read) opens on its matching copies; a chosen copy opens on all
      filter: want && !recOf(x.id) && opts.some(o => o.match) ? 'm' : '',
      onPick(o){ if (live(D)) Promise.resolve(chooseCopy(slot, recOf(o.key))).catch(err => { if (live(D)){ D.err = err.message; drawEditor(); } }); } });
  }
  const subclassSlot = s => s === 'subclass';
  // fill empty slots from what the build's class has equipped: local draft change with undo, never overwrites a choice
  function fillEquipped(D){
    const c = state.snap.chars.find(x => x.id === state.sel && x.cls === D.lo.cls) || state.snap.chars.find(x => x.cls === D.lo.cls);
    if (!c){ D.err = 'No character of this class in the read to fill from.'; drawEditor(); return; }
    const eq = state.snap.equipped[c.id] || {}, filled = [];
    edit(lo => {
      for (const s of WSLOTS.concat(ASLOTS)){ if (lo.items.some(i => i.slot === s && i.equip !== false) || !eq[s]) continue; const r = recOf(eq[s]); if (!r) continue;
        lo.items.push(L.itemRef({ slot: s, hash: r.hash, id: r.id, equip: true, sockets: state.snap.sockets[r.id] || null, cls: r.cls }, L.FORM.OWNED)); filled.push(L.SLOT_LABEL[s]);
        if (ASLOTS.includes(s)) lo.known.armor = 'manual'; else lo.known.weapons = 'manual'; }
      if (!lo.subclass && eq.subclass){ const r = recOf(eq.subclass); if (r){ lo.subclass = L.subclassFrom(r.hash, r.id, state.snap.sockets[r.id], plugCat); lo.known.subclass = 'read'; filled.push('Subclass'); } }
    });
    toast(filled.length ? 'Filled from ' + c.name + ': ' + filled.join(', ') : 'Nothing to fill: every slot already has a choice');
  }
  function useEquippedSub(D){
    const c = state.snap.chars.find(x => x.id === state.sel && x.cls === D.lo.cls) || state.snap.chars.find(x => x.cls === D.lo.cls), id = c && (state.snap.equipped[c.id] || {}).subclass, r = id && recOf(id);
    if (!r){ D.err = 'No equipped subclass for this class in the read.'; drawEditor(); return; }
    const go = () => edit(lo => { lo.subclass = L.subclassFrom(r.hash, r.id, state.snap.sockets[r.id], plugCat); lo.known.subclass = state.snap.sockets[r.id] ? 'read' : 'partial'; });
    if (D.lo.subclass && D.lo.subclass.hash) ask('Use the equipped subclass?', 'Replace the subclass choices of this draft with what ' + c.name + ' has equipped? Undo brings them back.', 'Use equipped', go); else go();
  }

  /* The planned stats of a draft count the draft's own fragments (through ModRules, the optimizer's rules), never the
     equipped character's. A fragment whose definition is not read yet leaves every fragment out, and the summary says so. */
  function draftStats(D){
    const sc = D.lo.subclass, fr = sc ? S().checkSubclass(sc, subModelNow(sc), C.full).fragments.filter(h => !S().isEmptyPlug(h, C.full)) : [];
    if (!fr.length) return { r: OV().evalBuild(D.lo, { modifiers: [] }), why: sc ? 'no fragments in this draft' : 'no subclass in this draft' };
    const defs = fr.map(h => C.full[h] || (OV().opt().full || {})[h]);
    if (defs.some(d => !d)) return { r: OV().evalBuild(D.lo, { modifiers: [] }), why: 'fragments not counted (definitions not read yet)' };
    const cls = [0, 1, 2].includes(D.lo.cls) ? D.lo.cls : undefined;
    return { r: OV().evalBuild(D.lo, { modifiers: window.ModRules.modifiersFromPlugs(defs, { cls }) }), why: 'fragments of this draft' };
  }
  /* ---------------- mods and placement ---------------- */
  function modsHtml(D){
    const lo = D.lo, O = OV().opt(), list = Array.isArray(lo.mods) ? lo.mods : null;
    const chip = (h, i) => { const m = O.modDefs[h]; return '<span class="ls-mod"' + ' title="' + esc(nameOf(h) || (m && m.name) || 'Unknown mod') + '">' + (iconOf(h) || (O.full[h] && O.full[h].displayProperties && O.full[h].displayProperties.icon) ? '<img src="' + (iconOf(h) || img(O.full[h].displayProperties.icon)) + '" alt="" loading="lazy">' : '') +
      '<span>' + esc((m && m.name) || nameOf(h) || 'Unknown mod') + (m && m.cost != null ? ' <i>' + m.cost + '</i>' : '') + '</span><button type="button" class="op-x" data-lsmoddel="' + i + '" aria-label="Remove ' + esc((m && m.name) || nameOf(h) || 'mod') + '">✕</button></span>'; };
    const head = '<div class="ls-acts"><button class="ghost" type="button" id="lsModAdd"' + (O.items ? '' : ' disabled title="Needs your mod list: Read armor stats"') + '>Add a mod...</button>' + (list && list.length ? '<button class="ghost" type="button" id="lsModClr">Clear mods</button>' : '') +
      '<button class="ghost" type="button" id="lsPlaceTog" aria-expanded="' + !!D.place + '">' + (D.place ? 'Hide mod placement' : 'Show mod placement') + '</button>' + (O.items ? '' : '<button class="ghost" type="button" id="leReadStats">Read armor stats</button>') + '</div>';
    const body = list == null ? '<div class="dim-lbl">Mods: ' + esc(KNOWN_W[lo.known.mods] || 'not specified') + ' (nothing planned; the pieces keep what they have)</div>'
      : list.length ? '<div class="ls-mods">' + list.map(chip).join('') + '</div><div class="dim-lbl">' + list.length + ' planned mod' + (list.length === 1 ? '' : 's') + ' (repeats kept). Desired mods that do not fit stay listed; nothing is dropped.</div>'
      : '<div class="dim-lbl">Explicitly no mods (an empty plan, not "not specified")</div>';
    return head + body + adviceHtml(D) + (D.place ? placeHtml(D) : '');
  }
  const FIT_WORD = { energy: 'there is not enough energy', 'general-sockets': 'there are more general mods than sockets', activity: 'no chosen piece takes this activity mod', 'cost-unknown': 'a mod\'s energy cost is not known', 'energy-unknown': 'a piece\'s energy is not known', 'no-piece': 'a mod has no piece for its slot', 'slot-sockets': 'one piece has too many slot mods', artifice: 'there are not enough artifice pieces', kind: 'one entry is not an armor mod' };
  // 05L mod conflicts: shown whenever the plan does not fit; each suggestion is a preview until you press its button
  function adviceHtml(D){
    const lo = D.lo, out = [];
    const nm = m => m.name || nameOf(m.hash) || 'Unknown mod', cost = m => m.cost == null ? '?' : m.cost;
    const pp = Array.isArray(lo.mods) && lo.mods.length ? OV().planPieces(lo) : null, a = pp ? S().modAdvice(pp.mods, pp.pieces, pp.owned, window.ModRules) : null;
    if (a){
      const energy = left => left ? ' Energy left after: ' + left.map((v, i) => L.SLOT_LABEL[pp.pieces[i].slot] + ' ' + v).join(', ') + '.' : '';
      const bad = a.mod && pp.mods.find(m => m.hash === a.mod);
      out.push('<div class="warn">! These mods do not fit the chosen armor: ' + esc(FIT_WORD[a.reason] || a.reason) + (bad ? ' (' + esc(nm(bad)) + ')' : '') + '. Nothing was removed.' + (a.partial ? ' No single change is enough.' : '') + '</div>' +
        a.options.map(o => '<div class="ls-fix"><span>' + esc(o.type === 'swap' ? 'Use ' + nm(o.to) + ' (' + cost(o.to) + ') instead of ' + nm(o.from) + ' (' + cost(o.from) + ').' : 'Remove ' + nm(o.from) + ' (' + cost(o.from) + ').') + esc(energy(o.left)) + '</span>' +
          '<button class="ghost" type="button" data-lsfix="' + o.type + '|' + o.from.hash + '|' + (o.to ? o.to.hash : 0) + '">' + (o.type === 'swap' ? 'Use it' : 'Remove it') + '</button></div>').join(''));
    }
    // mods planned on one piece's own sockets (kept when you change the piece): each one that its socket cannot take
    const R = state.alRead, AL = window.ApplyLoadout, O = OV().opt();
    if (R && AL) for (const sl of ASLOTS){
      const x = lo.items.find(i => i.slot === sl && i.equip !== false), lv = x && x.id && R.items[x.id], want = ((x && x.plugs) || []).filter(p => p.socket != null);
      if (!lv || !lv.sockets || !want.length) continue;
      const defs = Object.assign({}, O.full, C.full), isMod = h => ['general', 'slot', 'activity'].includes(window.ModRules.plugKind((((defs[h] || {}).plug) || {}).plugCategoryIdentifier || ''));
      const mine = want.filter(p => isMod(p.hash)); if (!mine.length) continue;
      const P = AL.modProjection(lv, mine, defs, { owned: R.owned });
      const rows = P.decisions.filter(d => d.status === 'manual').map(d => ({ socket: d.socket, why: d.why }));
      if (P.over) for (const p of mine) if (!rows.some(r => r.socket === p.socket)) rows.push({ socket: p.socket, why: (nameOf(p.hash) || 'Mod') + ': ' + P.bad });
      for (const r of rows) out.push('<div class="ls-fix"><span class="warn">! ' + esc(L.SLOT_LABEL[sl] + ': ' + r.why) + '. It stays in the plan.</span><button class="ghost" type="button" data-lsfix="socket|' + sl + '|' + r.socket + '">Remove it</button></div>');
    }
    return out.length ? '<div class="le-issues ls-advice" id="lsAdvice">' + out.join('') + '</div>' : '';
  }
  // one accepted suggestion = one edit (Undo takes it back); only that mod changes
  function applyFix(spec){
    const [type, a, b] = spec.split('|');
    edit(lo => {
      if (type === 'socket'){ const it = lo.items.find(i => i.slot === a && i.equip !== false); if (!it || !it.plugs) return; it.plugs = it.plugs.filter(p => p.socket !== +b); if (!it.plugs.length) delete it.plugs; }
      else { const list = (lo.mods || []).slice(), i = list.indexOf(+a); if (i < 0) return; if (type === 'swap') list[i] = +b; else list.splice(i, 1); lo.mods = list; }
      lo.known.mods = 'manual';
    });
  }
  function placeHtml(D){
    const O = OV().opt();
    if (!O.items) return '<div class="ls-place dim-lbl">Mod placement needs your armor stats and mod list. Read armor stats first.</div>';
    const r = draftStats(D).r;
    if (!r || r.none) return '<div class="ls-place dim-lbl">Pick armor to see where the mods go.</div>';
    if (!r.ok) return '<div class="ls-place"><div class="le-issues"><div class="warn">! Not placed: ' + esc(r.reason) + '. The mods stay in the plan.</div></div></div>';
    const ids = window.BuildOpt.armorIds(D.lo), pl = r.set.placement || [];
    return '<div class="ls-place" role="table" aria-label="Mod placement">' + ASLOTS.map(sl => { const it = recOf(ids[sl]), e = (r.energy || []).find(x => x.slot === sl) || {}, here = pl.filter(p => p.slot === sl);
      // the same projection Apply uses: mods already plugged in sockets the plan does not fill stay, and count
      const R = state.alRead, rr = R && R.items[ids[sl]], AL = window.ApplyLoadout;
      const P = rr && rr.sockets && here.length && AL && AL.modProjection ? AL.modProjection(rr, here.map(p => ({ hash: p.hash })), O.full, { owned: R.owned }) : null;
      return '<div class="ls-pr" role="row"' + (P && P.over ? ' data-lsover="1"' : '') + '><span role="cell" class="ls-prs">' + esc(L.SLOT_LABEL[sl]) + '</span><span role="cell" class="ls-pri">' + (it ? tile(it, sl) : '<span class="dim-lbl">no piece</span>') + '</span>' +
        '<span role="cell" class="ls-prm">' + (here.length ? here.map(p => { const m = O.modDefs[p.hash] || {}; return '<span class="lo-chip">' + esc(m.name || nameOf(p.hash) || 'Unknown mod') + (m.cost != null ? ' · ' + m.cost : '') + '</span>'; }).join('') : '<span class="dim-lbl">no mods</span>') + '</span>' +
        '<span role="cell" class="ls-pre' + ((e.cap != null && e.used > e.cap) || (P && P.over) ? ' bad' : '') + '">' + (e.cap == null ? 'energy ?' : e.used + ' / ' + e.cap + ' energy') + (P && P.total !== e.used ? '<br><span title="With the mods already plugged that this plan keeps">' + P.total + ' / ' + P.cap + ' with plugged mods</span>' : '') + '</span>' +
        (P && P.over ? '<span role="cell" class="ls-prx">' + esc(P.bad) + '</span>' : '') + '</div>'; }).join('') +
      '<div class="dim-lbl">Placement and energy from the optimizer rules with the current upgrade state (real capacity, no assumed upgrades). ' + esc((r.why || []).join('; ')) + '</div></div>';
  }
  function openMods(D, back){
    const O = OV().opt();
    const opts = () => O.mods.map(m => { const n = (D.lo.mods || []).filter(x => x === m.hash).length, dp = (O.full[m.hash] || {}).displayProperties || {};
      return { key: m.hash, icon: dp.icon ? img(dp.icon) : '', name: m.name, desc: dp.description || (m.stats || []).map(x => (x.value > 0 ? '+' : '') + x.value + ' ' + x.stat).join(', '), group: m.kind === 'slot' ? L.SLOT_LABEL[m.slot] || 'Slot' : 'General',
        meta: [m.cost == null ? 'energy unknown' : m.cost + ' energy', m.unlocked ? 'Unlocked' : 'Not unlocked', n ? n + ' in the plan' : ''].filter(Boolean).join(' · '), right: m.cost == null ? '?' : m.cost, state: m.unlocked ? '' : 'locked', why: m.unlocked ? '' : 'Bungie does not list it as unlocked for you' }; });
    const hm = P().open({ id: 'lsModSheet', qId: 'lsModQ', title: 'Add a mod', sub: 'Armor mods you have. Pick again to plan another copy.', items: opts, layout: 'grid', multi: true, returnFocus: back,
      filters: [{ key: '', label: 'All' }, { key: 'g', label: 'General', test: o => o.group === 'General' }].concat(ASLOTS.map(s => ({ key: s, label: L.SLOT_LABEL[s], test: o => o.group === L.SLOT_LABEL[s] }))),
      foot: () => ((D.lo.mods || []).length) + ' planned',
      onPick(o){ if (!live(D)) return true;
        // a plan is never shortened for you (an imported build may hold more than this sheet adds)
        if ((D.lo.mods || []).length >= MAX_MODS){ D.err = 'This plan already holds ' + D.lo.mods.length + ' mods; remove one before adding another.'; drawEditor(); return true; }
        edit(l => { l.mods = (l.mods || []).concat(+o.key); l.known.mods = 'manual'; }); hm.update({ selected: [], items: opts }); return true; } });
  }

  /* ---------------- fashion ---------------- */
  async function loadFashion(D){
    const ids = window.BuildOpt.armorIds(D.lo), hs = ASLOTS.map(s => { const x = D.lo.items.find(i => i.slot === s && i.equip !== false); return x ? x.hash : null; }).filter(Boolean);
    await full(hs);
    // 05L: which socket is a shader or an ornament socket is read from the plug each socket starts with; Bungie names the
    // default plugs "Restore Defaults" (the lite table cannot say), so their full definitions are read first
    await full(hs.flatMap(h => ((((C.full[h] || {}).sockets || {}).socketEntries) || []).filter(e => e.singleInitialItemHash && (e.reusablePlugSetHash || e.randomizedPlugSetHash)).map(e => e.singleInitialItemHash)));
    const sets = hs.flatMap(h => S().fashionSockets(C.full[h], defsProxy())).map(s => s.plugSet).filter(Boolean);
    await full(sets, 'DestinyPlugSetDefinition');
    return ids;
  }
  // what one piece can take: the shader and ornament plug sets of its own sockets (null = not read: compatibility unknown)
  function fitOf(lo, slot){
    const socks = fashSocks(lo, slot); if (!socks) return null;
    // 05H hotfix: what fits = the socket's plug set, plus what this exact copy has in that socket now and the options
    // Bungie lists for it (component 310: universal ornaments come that way); unknown when none of these were read
    const x = lo.items.find(i => i.slot === slot && i.equip !== false), lv = x && state.alRead && state.alRead.items[x.id];
    const of = k => { const s = socks.find(y => y.kind === k); if (!s) return new Set(); const ps = C.sets[s.plugSet];
      const set = new Set(ps ? (ps.reusablePlugItems || []).map(p => p.plugItemHash) : []), opts = (lv && lv.reusable && lv.reusable[s.index]) || [];
      for (const p of opts) set.add(p.h);
      const cur = lv && lv.sockets && lv.sockets[s.index] ? lv.sockets[s.index].h : 0;
      if (cur) set.add(cur);
      // only the plug set or the copy's own option list say what fits; the plug in it now proves only itself (partial)
      return ps || opts.length ? set : cur ? Object.assign(set, { partial: true }) : null; };
    return { shaderHashes: of('shader'), ornamentHashes: of('ornament') };
  }
  function fashSocks(lo, slot){ const x = lo.items.find(i => i.slot === slot && i.equip !== false); return x && C.full[x.hash] ? S().fashionSockets(C.full[x.hash], defsProxy()) : null; }
  // 05L: one line per slot and kind of problem (a shader and an ornament with the same issue are one sentence, not two)
  function fashIssues(list){
    const g = new Map();
    for (const i of list){ const fit = /does not fit/.test(i.text), nc = /^Not checked/.test(i.text), kind = /ornament/.test(i.text) ? 'ornament' : /shader/.test(i.text) ? 'shader' : '', key = i.slot + '|' + i.level + '|' + (fit ? 'fit' : nc ? 'nc' : i.text);
      if (!g.has(key)) g.set(key, { level: i.level, slot: i.slot, fit, nc, text: i.text, names: [], kinds: new Set() });
      const e = g.get(key); e.names.push(nameOf(i.hash) || 'unknown plug'); if (kind) e.kinds.add(kind); }
    return [...g.values()].map(e => ({ level: e.level, text: (L.SLOT_LABEL[e.slot] || e.slot) + ', ' + e.names.join(' and ') + ': ' +
      (e.fit ? 'does not fit this piece (kept until you change it)' : e.nc ? 'Not checked: which ' + (e.kinds.size > 1 ? 'shaders and ornaments' : [...e.kinds][0] + 's') + ' this piece takes was not read' : e.text) }));
  }
  function fashionHtml(D){
    const lo = D.lo, by = (lo.cosmetics && lo.cosmetics.bySlot) || {}, any = ASLOTS.some(s => lo.items.some(i => i.slot === s && i.equip !== false));
    // the sockets are read for the armor the draft has now; another piece in a slot reads again (never the old piece's sockets)
    const sig = ASLOTS.map(s => { const x = lo.items.find(i => i.slot === s && i.equip !== false); return x ? x.hash : 0; }).join(',');
    if (any && D.fashSig !== sig && D.fashLoading !== sig && D.fashErrSig !== sig){ D.fashLoading = sig; D.fashErr = ''; loadFashion(D).then(() => { if (D.fashLoading === sig){ D.fashSig = sig; D.fashLoading = null; } if (live(D)) drawEditor(); }).catch(e => { if (D.fashLoading === sig) D.fashLoading = null; D.fashErr = e.message; D.fashErrSig = sig; if (live(D)) drawEditor(); }); }
    const kind = h => S().kindOf(h, defsProxy());
    const cell = (sl, k) => { const h = (by[sl] || []).find(x => kind(x) === k), socks = fashSocks(lo, sl), has = socks && !(D.fashLoading) ? socks.some(s => s.kind === k) : null;
      return '<button type="button" class="ls-fash' + (h ? '' : ' empty') + '" data-lsfash="' + sl + ':' + k + '"' + (has === false ? ' disabled title="This piece has no ' + k + ' socket"' : '') + ' aria-label="' + esc(L.SLOT_LABEL[sl] + ' ' + k + ': ' + (h ? nameOf(h) : 'not planned')) + '">' +
        (h && iconOf(h) ? '<img src="' + iconOf(h) + '" alt="" loading="lazy">' : '<span class="ls-pi" aria-hidden="true"></span>') + '<span><span class="ls-pl">' + (k === 'shader' ? 'Shader' : 'Ornament') + '</span><b>' + esc(h ? nameOf(h) || 'Unknown plug' : 'Not planned') + '</b></span></button>'; };
    const chk = S().checkFashion(by, sl => fitOf(lo, sl), defsProxy());
    return '<div class="ls-acts"><button class="ghost" type="button" id="lsFashEq">Use equipped fashion</button><button class="ghost" type="button" id="lsFashAll"' + (ASLOTS.some(s => (by[s] || []).some(h => kind(h) === 'shader')) ? '' : ' disabled') + '>Copy a shader to every piece</button><button class="ghost" type="button" id="lsFashClr"' + (Object.keys(by).length ? '' : ' disabled') + '>Clear planned fashion</button></div>' +
      '<div class="ls-fgrid" role="table" aria-label="Fashion per armor piece">' + ASLOTS.map(sl => '<div class="ls-frow" role="row"><span class="ls-prs" role="rowheader">' + esc(L.SLOT_LABEL[sl]) + '</span>' + cell(sl, 'shader') + cell(sl, 'ornament') + '</div>').join('') + '</div>' +
      appliedHtml(lo) + (D.fashLoading && D.fashSig !== D.fashLoading ? '<div class="dim-lbl">Reading which shaders and ornaments each piece takes...</div>' : D.fashErr ? '<div class="dim-lbl">Could not read the sockets: ' + esc(D.fashErr) + '</div>' : '') + issuesHtml(fashIssues(D.fashSig === sig && !D.fashLoading ? chk.issues : chk.issues.filter(i => !/does not fit/.test(i.text)))) +
      '<div class="dim-lbl">Planned fashion is saved with the build. Clearing it changes only the plan, never your gear. ' + (owned() ? '' : 'Which ones you own was not read, so availability shows as unknown.') + '</div>';
  }
  // what each piece wears now (the copy's own sockets in this read): weapons and armor, shader and ornament
  function appliedHtml(lo){
    const rows = WSLOTS.concat(ASLOTS).map(sl => { const x = lo.items.find(i => i.slot === sl && i.equip !== false), so = x && x.id && state.snap.sockets[x.id]; if (!so) return null;
      const f = k => { const h = so.find(p => p && S().kindOf(p, defsProxy()) === k); return h ? (S().isEmptyPlug(h, defsProxy()) ? 'default' : nameOf(h) || 'plug ' + h) : 'none read'; };
      return '<span class="lo-chip">' + esc(L.SLOT_LABEL[sl] + ': ' + f('shader') + ' · ' + f('ornament')) + '</span>'; }).filter(Boolean);
    return rows.length ? '<div class="ls-applied"><span class="dim-lbl">Applied now (shader · ornament):</span> ' + rows.join('') + '</div>' : '';
  }
  function openFash(D, slot, k, back){
    const socks = fashSocks(D.lo, slot), sock = socks && socks.find(s => s.kind === k);
    if (!sock){ D.err = 'The sockets of this piece are not read yet, or it has no ' + k + ' socket.'; drawEditor(); return; }
    if (!C.sets[sock.plugSet]){ D.err = 'The ' + k + ' options of this piece are not read yet. Try again in a moment.'; drawEditor(); return; }
    const own = owned(), raw = S().fashionOptions(sock, C.sets, defsProxy(), own, state.plugSetsSeen || null);
    const by = (D.lo.cosmetics && D.lo.cosmetics.bySlot) || {}, cur = (by[slot] || []).find(h => S().kindOf(h, defsProxy()) === k);
    const opts = [{ key: 0, name: 'No planned ' + k, desc: 'Keep whatever the piece has', group: '' }].concat(raw.map(o => ({ key: o.hash, icon: o.icon ? img(o.icon) : '', name: o.name, desc: o.isDefault ? 'Default' : '', meta: o.owned === true ? 'Unlocked' : o.owned === false ? 'Not unlocked' : '',
      state: o.owned === false ? 'locked' : o.owned == null ? 'unknown' : '', why: o.owned === false ? 'Not unlocked: shown for browsing, not usable' : '', own: o.owned })));
    P().open({ id: 'lsFashSheet', qId: 'lsFashQ', title: (k === 'shader' ? 'Shader' : 'Ornament') + ' for ' + L.SLOT_LABEL[slot], sub: raw.length + ' that fit this piece', items: opts, layout: 'grid', returnFocus: back, selected: [String(cur || 0)],
      filters: own ? [{ key: 'u', label: 'Usable', test: o => o.own !== false }, { key: '', label: 'All, including locked' }] : [], filter: own ? 'u' : '',
      onPick(o){ if (!live(D)) return; if (o.own === false){ D.err = nameOf(o.key) + ' is not unlocked; it is not planned.'; drawEditor(); return; }
        edit(lo => { const b = S().setFashion((lo.cosmetics && lo.cosmetics.bySlot) || {}, slot, k, +o.key || null, defsProxy()); lo.cosmetics = Object.keys(b).length ? { bySlot: b } : null; lo.known.cosmetics = 'manual'; }); } });
  }
  function fashionFromEquipped(D){
    const by = {}; let n = 0;
    for (const sl of ASLOTS){ const x = D.lo.items.find(i => i.slot === sl && i.equip !== false), id = x && x.id; if (!id || !state.snap.sockets[id]) continue;
      const l = state.snap.sockets[id].filter(h => h && S().kindOf(h, defsProxy()) && !S().isEmptyPlug(h, defsProxy())); if (l.length){ by[sl] = l; n++; } }   // defaults are not a plan
    if (!n){ D.err = 'None of the build\'s pieces are in this read with their sockets.'; drawEditor(); return; }
    edit(lo => { lo.cosmetics = { bySlot: by }; lo.known.cosmetics = 'read'; });
  }

  /* ---------------- artifact ---------------- */
  // 05L: current artifacts are equippable items in the artifact bucket whose sockets list the perks (plug sets); the
  // DestinyArtifactDefinition table only holds older ones. Either becomes one shape: tiers of perk items.
  const ART_B = 1506418338;
  // 05L artifact remediation: one entry per artifact (families), the perk source is the one socketed copy, every other record of the
  // artifact stays an alias so a saved plan that points at any of them still resolves. Chronology and "current" come from the seasons.
  async function loadArtItem(hash){
    await full([hash]); const it = C.full[hash]; if (!it || !it.sockets) return null;
    const order = [], seen = new Set();
    for (const e of it.sockets.socketEntries || []){ const ps = e.reusablePlugSetHash; if (ps && !seen.has(ps)){ seen.add(ps); order.push(ps); } }
    if (!order.length) return null;
    await full(order, 'DestinyPlugSetDefinition');
    await full(order.flatMap(ps => ((C.sets[ps] || {}).reusablePlugItems || []).map(x => x.plugItemHash)));
    const st = S().socketTiers(it, C.sets, C.full); if (!st.tiers.length) return null;
    // the description of a perk lives on its sandbox perk when the plug has none: one read of the definitions, shown cleaned
    try { const need = st.tiers.flatMap(t => t.perks).filter(h => !dpOf(C.full[h]).description && ((C.full[h] || {}).perks || []).length); const ph = [...new Set(need.flatMap(h => C.full[h].perks.map(x => x.perkHash)))];
      if (ph.length){ const got = await entMany('DestinySandboxPerkDefinition', ph); for (const h of need){ const d = C.full[h], pk = d.perks.map(x => dpOf((got || {})[x.perkHash]).description).filter(Boolean)[0]; if (pk) d.displayProperties = Object.assign({}, d.displayProperties, { description: pk }); } } } catch (e){ /* descriptions are a label only */ }
    return (C.artDef[hash] = { hash: +hash, displayProperties: it.displayProperties || {}, itemArtifact: true, item: it, tiers: st.tiers.map(t => ({ tierHash: t.hash })), seasonHash: it.seasonHash || 0, index: it.index || 0, rule: 'sockets' });
  }
  // every artifact the game definitions know, as families (see studio.js artifactFamilies)
  async function ensureFamilies(D){
    const lv = (D && D.artLive) || null, lh = (lv && lv.artifactHash) || 0;
    if (C.fam && C.fam.lh === lh) return C.fam.res;
    if (!lh && C.fam) return C.fam.res;   // a caller with no live read (a saved build card, a closed draft) never replaces a result computed from the account's live artifact
    if (C.famP && C.famP.lh === lh) return C.famP.p;
    const p = (async () => {
      const itemHs = Object.keys(state.defs || {}).filter(h => state.defs[h].b === ART_B && state.defs[h].n).map(Number);
      if (itemHs.length){ try { await full(itemHs); } catch (e){ /* names from the lite table still list them */ } }
      // one download shared by every caller: C.seasons is set only when it is complete (an empty array used to look like "loaded" to a second call that
      // started while the first still waited, which then built the families with no season data and cached them)
      if (!C.seasons){
        if (!C.seasonsP) C.seasonsP = (async () => { let ss = [];
          const path = (state.manPaths || {}).DestinySeasonDefinition;
          if (path){ try { const all = await (await net('https://www.bungie.net' + path, 'season definitions')).json(); ss = Object.keys(all).map(k => all[k]).map(x => ({ hash: x.hash, number: x.seasonNumber, start: x.startDate, end: x.endDate, name: dpOf(x).name || '', artifactItemHash: x.artifactItemHash })); } catch (e){ ss = []; } }
          if (!ss.length){ try { const sh = [...new Set(itemHs.map(h => (C.full[h] || {}).seasonHash).filter(Boolean))]; const got = sh.length ? await entMany('DestinySeasonDefinition', sh) : {}; ss = Object.keys(got).map(k => got[k]).filter(Boolean).map(x => ({ hash: x.hash, number: x.seasonNumber, start: x.startDate, end: x.endDate, name: dpOf(x).name || '', artifactItemHash: x.artifactItemHash })); } catch (e){ ss = []; } }
          C.seasons = ss; })();
        await C.seasonsP;
      }
      const items = itemHs.map(h => { const d = C.full[h] || {}, dd = state.defs[h] || {}; return { hash: h, name: dpOf(d).name || dd.n || '', seasonHash: d.seasonHash || 0, sockets: !!(d.sockets && (d.sockets.socketEntries || []).length), index: d.index || 0, desc: dpOf(d).description || '' }; });
      const shared = [...new Set(itemHs.map(h => ((C.full[h] || {}).preview || {}).artifactHash).filter(Boolean))];
      const res = S().artifactFamilies({ items, seasons: C.seasons, shared, live: lh || null, now: Date.now() });
      res.shared = shared; res.items = items;
      // the older definition table: a row that no artifact item points at is an artifact of its own (older format, point tiers)
      if (!C.artAll){ const path = (state.manPaths || {}).DestinyArtifactDefinition; C.artAll = {}; if (path){ try { C.artAll = await (await net('https://www.bungie.net' + path, 'artifact definitions')).json(); } catch (e){ C.artAll = {}; } } for (const h in C.artAll){ if (!shared.includes(+h)) C.artDef[h] = Object.assign({ hash: +h }, C.artAll[h]); } }   // a shared row is resolved through the artifact it covers (loadArt)
      res.legacy = Object.keys(C.artAll || {}).map(Number).filter(h => !shared.includes(h) && !res.families.some(f => f.hashes.includes(h)));   // a shared row is listed only through the artifact it covers
      C.fam = { lh, res }; return res;
    })();
    C.famP = { lh, p };
    try { return await p; } finally { if (C.famP && C.famP.p === p) C.famP = null; }
  }
  async function loadArt(hash){
    if (!hash) return null;
    const res = await ensureFamilies(state.draft).catch(() => null);
    let f = res && S().familyOf(res.families, hash);
    if (!f && res && res.shared.includes(Number(hash))) f = res.current;   // the one record every artifact points at: the running season's artifact
    if (f){
      if (f.source !== 'socketed'){ const d = { hash: +hash, displayProperties: dpOf(C.full[f.pick]) ? { name: f.name, icon: dpOf(C.full[f.pick]).icon, description: dpOf(C.full[f.pick]).description } : { name: f.name }, tiers: [], noPerks: true, family: f.key, aliases: f.hashes }; f.hashes.forEach(x => { C.artDef[x] = d; }); return d; }
      let d = C.artDef[f.perkHash]; if (!d || !d.family){
        const sock = await loadArtItem(f.perkHash); if (!sock) return null;
        // 05L (owner decision, DIM): every socketed artifact, the current one included, is a flat pool of the perks its sockets offer, the limit is
        // its perk socket count. The shared definition row (five point tiers 0/3/5/7/10) is the old tree: its tiers 3 to 5 are exactly this artifact's
        // 21 socket perks, tiers 1 and 2 are offered by no socket and its prerequisites cannot be met without them. The row is kept only as an alias
        // (a saved plan or live read carrying the shared hash is still this artifact); its perks are never offered.
        const perks = S().socketTiers(sock.item, C.sets, C.full).tiers.flatMap(t => t.perks), rowH = (res.shared || []).find(h => C.artAll && C.artAll[h] && S().rowCovers(C.artAll[h], perks));
        d = rowH ? Object.assign({}, sock, { aliases: f.hashes.concat(rowH) }) : sock;
      }
      d.family = f.key; d.famName = f.name; d.season = f.season; d.aliases = d.aliases && d.aliases.length ? d.aliases : f.hashes;
      f.hashes.concat(d.aliases).forEach(x => { C.artDef[x] = d; }); return d;
    }
    const lite = (state.defs || {})[hash], isItem = !!(lite && lite.b === ART_B);
    if (!isItem && !C.artDef[hash]) await full([hash], 'DestinyArtifactDefinition');
    let d = C.artDef[hash];
    if (!d) d = await loadArtItem(hash);
    if (!d) return null;
    if (!d.itemArtifact){ const hs = (d.tiers || []).flatMap(t => (t.items || []).map(x => x.itemHash)); await full(hs); }
    return d;
  }
  async function readLiveArt(D){
    const acct = await getAccount(), t = acctTicket();
    const p = await bungie('/Destiny2/' + acct.membershipType + '/Profile/' + acct.membershipId + '/?components=104,202');
    if (!ticketLive(t) || !live(D)) return null;
    const c = state.snap.chars.find(x => x.id === state.sel && x.cls === D.lo.cls) || state.snap.chars.find(x => x.cls === D.lo.cls) || state.snap.chars[0];
    const lv = S().fromLive(p, c && c.id);
    C.art[(ls.get('acctOwner') || '') + ':' + (c && c.id)] = lv;
    return lv;
  }
  // the model the page and the checks read: a socketed artifact (tiers are the sockets), a definition with point tiers, or none
  function liveFor(D, def){ const lv = D && D.artLive; if (!lv || !def) return null; const al = def.aliases || [def.hash], res = C.fam && C.fam.res;
    if (al.includes(lv.artifactHash)) return lv;
    if (res && res.shared.includes(lv.artifactHash) && res.current && al.some(x => res.current.hashes.includes(x))) return lv;   // Bungie reports its one shared record: the running season decides
    return null; }
  function modelOf(D, def){
    if (!def || def.noPerks) return null; const lv = liveFor(D, def);
    return def.itemArtifact ? S().socketModel(def.item, C.sets, C.full, lv, { aliases: def.aliases || [], season: def.season || null }) : Object.assign(S().artifactModel(def, C.full, lv), { aliases: def.aliases || [], max: def.item ? (S().socketTiers(def.item, C.sets, C.full).max || null) : null });
  }
  function artCheck(D){ const a = D.lo.artifact; if (!a || !a.hash){ const r0 = S().checkArtifact(a, null); if (a && a.unlocked && a.unlocked.length){ r0.issues.push({ level: 'warn', text: 'This plan has ' + a.unlocked.length + ' perk' + (a.unlocked.length === 1 ? '' : 's') + (a.season ? ' for season ' + a.season : '') + ' but no artifact (an import such as DIM names only the season). It is kept as saved and needs review: choose the artifact to check it.' }); r0.review = true; } return r0; } const def = C.artDef[a.hash]; const r = S().checkArtifact(a, modelOf(D, def));
    if (def && def.noPerks && a.unlocked && a.unlocked.length) r.issues.push({ level: 'warn', text: 'Bungie\'s definitions list no perks for this artifact: the ' + a.unlocked.length + ' planned perk' + (a.unlocked.length === 1 ? '' : 's') + ' are kept and need review' });
    const fr = C.fam && C.fam.res, ff = fr && a.hash ? S().familyOf(fr.families, a.hash) : null;
    if (ff){ const el = eligible(fr); if (!ff.usable){   // kept as saved, flagged: a retired artifact is never deleted, and its perk limits are not enforced as errors
        r.issues = r.issues.map(x => x.level === 'error' ? Object.assign({}, x, { level: 'warn' }) : x); r.ok = true;
        r.issues.push({ level: 'warn', text: ff.name + ' is not usable in the current game' + (el.known ? '' : ' (or your inventory was not read)') + '. The plan is kept as saved and needs review: choose a usable artifact to replace it.' }); r.review = true; } }
    if (a.hash && C.fam && C.fam.res && C.fam.res.shared.includes(Number(a.hash))) r.issues.push({ level: 'warn', text: 'This plan points at the one artifact record Bungie shares between seasons, not at a season. It is kept; choose the artifact again to tie it to one' });
    return r; }
  function artHtml(D){
    const a = D.lo.artifact, lv = D.artLive || null;
    if (!C.fam && !D.artFamLoading){ D.artFamLoading = true; ensureFamilies(D).then(() => { D.artFamLoading = false; if (live(D)) drawEditor(); }).catch(() => { D.artFamLoading = false; }); }
    const res = C.fam ? C.fam.res : null;
    const h = (a && a.hash) || null, f = res && h ? S().familyOf(res.families, h) : null;
    const def = h ? C.artDef[h] : null;
    if (h && !def && !D.artLoading){ D.artLoading = true; loadArt(h).then(() => { D.artLoading = false; if (live(D)) drawEditor(); }).catch(e => { D.artLoading = false; D.artErr = e.message; if (live(D)) drawEditor(); }); }
    const m = modelOf(D, def), chk = artCheck(D);
    const perks = a && a.unlocked ? a.unlocked : [];
    const cap = m && m.capacity != null ? m.capacity : null, max = m ? S().limitOf(m).n : null;
    const isCur = !!(f && res && res.current === f);
    const nm = def ? (def.famName || dpOf(def).name || 'Artifact ' + (def.hash || '')) : a ? (a.hash ? 'Artifact ' + a.hash : 'Artifact perks') : 'No artifact planned';
    return '<div class="ls-row"><span class="ls-art">' + (dpOf(def).icon ? '<img src="' + img(dpOf(def).icon) + '" alt="">' : '') + '</span><div class="ls-i"><b>' + esc(nm) + '</b>' + (isCur ? ' <span class="ls-cur">Current Artifact</span>' : '') +
        '<span class="dim-lbl">' + esc(a ? perks.length + (max != null ? ' / ' + max : '') + ' perk' + (perks.length === 1 && max == null ? '' : 's') + ' planned' + (cap != null ? ' · ' + cap + ' points earned' : '') + (f && f.season ? ' · season ' + f.season.number + (f.season.name ? ' ' + f.season.name : '') : a.season ? ' · season ' + a.season : '') + (a.hash && !isCur && res && res.current ? (f && eligible(res) && f.usable ? ' · also usable now (in your inventory)' : ' · not usable now, needs review') : '') : 'Not specified') + '</span></div>' +
        '<button class="ghost" type="button" id="lsArtCur">Use current artifact</button><button class="ghost" type="button" id="lsArtPick">' + (a ? 'Change artifact' : 'Choose artifact') + '</button>' + (h && !(def && def.noPerks) ? '<button class="ghost" type="button" id="lsArtEdit">Edit perks</button>' : '') + (a ? '<button class="ghost" type="button" id="lsArtReset">Reset</button>' : '') + '</div>' +
      (perks.length ? '<div class="ls-mods">' + perks.map(x => { const act = m && m.active ? m.active.includes(x) : null; return '<span class="ls-mod" title="' + esc(nameOf(x) + (descOf(x) ? ': ' + descOf(x) : '')) + '">' + (iconOf(x) ? '<img src="' + iconOf(x) + '" alt="" loading="lazy">' : '') + '<span>' + esc(nameOf(x) || 'Unknown perk') + '</span><i>' + (act === true ? 'active in game now' : act === false ? 'planned, not active' : 'planned') + '</i></span>'; }).join('') + '</div>' : '') +
      (def && def.noPerks ? '<div class="dim-lbl">Bungie\'s definitions list no perks for this artifact, so there is nothing to choose. An earlier plan is kept.</div>' : '') +
      (D.artLoading ? '<div class="dim-lbl">Reading the artifact definition...</div>' : D.artErr ? '<div class="dim-lbl">' + esc(D.artErr) + '</div>' : '') + issuesHtml(chk.issues) +
      '<div class="dim-lbl ls-artwhy">' + esc(m && m.rule === 'sockets' ? 'This artifact takes up to ' + m.max + ' perks, one per perk socket, the same limit DIM uses. Every artifact is limited this way, the current one too. Points earned can lower the limit. ' : '') + 'Bungie sends progress only for the current artifact. Choose artifact lists every artifact once; a plan for an earlier one is kept and checked against the perks of that artifact.</div>' +
      '<div class="ls-note"><b>Saved for planning.</b> Bungie\'s API has no way for an app to change artifact perks, so choose them in game (Director, Seasonal Artifact). Planned perks are your plan; only "active in game now" comes from Bungie. ' + (lv ? 'Live: ' + (lv.pointsAcquired != null ? lv.pointsAcquired + ' points earned' : 'points not read') + ', from the ' + (lv.source === 'character' ? 'selected character' : 'account') + ' read.' : 'Current perks not read yet.') + '</div>';
  }
  function openArtPerks(D, back){
    const a = D.lo.artifact, h = a && a.hash, def = h && C.artDef[h]; if (!def || def.noPerks) return;
    const mdl = () => modelOf(D, def), m0 = mdl();
    const sel = () => ((D.lo.artifact && D.lo.artifact.unlocked) || []).map(String);
    // the counter counts only perks a socket offers (the limit check does the same); a saved perk no socket offers stays in the plan, outside the count
    const cnt = () => { const o = new Set(mdl().tiers.flatMap(t => t.perks.map(p => String(p.hash)))); return sel().filter(k => o.has(k)).length; };
    const opts = () => { const m = mdl(), st = S().perkStates(D.lo.artifact, m);
      // only perks a socket offers and Bungie shows for this character; an unavailable one stays in a saved plan (chips, needs review) but is never offered
      return m.tiers.flatMap(t => t.perks.filter(p => (st[p.hash] || {}).state !== 'unavailable').map(p => { const s = st[p.hash] || { state: 'available', why: '' };
        return { key: p.hash, icon: p.icon ? img(p.icon) : '', name: p.name || 'Unknown perk', desc: p.desc, group: m.rule === 'sockets' ? 'Artifact Perk (' + cnt() + (m.max != null ? '/' + m.max : '') + ')' : 'Tier ' + (t.index + 1) + (t.req ? ' · needs ' + t.req + ' earlier' : ''),
          meta: p.active ? 'Active in game now' : p.active === false ? 'Planned, not active in game' : s.state === 'selected' ? 'Planned' : '', quiet: true, state: s.state === 'unavailable' ? 'unavail' : s.state === 'locked' ? 'locked' : (m.source === 'live' || m.rule === 'sockets') ? '' : 'unknown', why: s.why }; })); };
    const ha = P().open({ id: 'lsArtSheet', qId: 'lsArtQ', title: dpOf(def).name || 'Artifact perks', sub: (m0.rule === 'sockets' ? (m0.max != null ? 'Choose up to ' + m0.max + ' perks, the number of perk sockets this artifact has. ' : '') : '') + (m0.capacity != null ? m0.capacity + ' points earned on this account.' : (m0.rule === 'sockets' ? '' : 'Points not read.')) + ' Planned perks are not what is active in game. A padlock means the perk cannot be added now (all points are used, or its socket is taken): deselect one first. Hover or focus a locked perk for its reason.', items: opts, multi: true, layout: 'grid', returnFocus: back, selected: sel(),
      foot: () => { const m = mdl(), c = S().checkArtifact(D.lo.artifact, m); return '<b>' + cnt() + (S().limitOf(m).n != null ? ' / ' + S().limitOf(m).n : '') + ' perks selected</b>' + (D.artNote ? ' · ' + esc(D.artNote) : '') + (c.ok ? '' : ' · ' + esc(c.issues.filter(i => i.level === 'error').map(i => i.text).join('; '))); },
      onPick(o){ if (!live(D)) return true; const k = +o.key, has = sel().includes(String(k)); D.artNote = '';
        if (!has){ const st = S().perkStates(D.lo.artifact, mdl())[k]; if (st && st.state !== 'available'){ D.artNote = (st.why || 'Not available') + '. Nothing changed.'; ha.update({ selected: sel(), items: opts }); return true; } }
        edit(lo => { const cur = Object.assign({ hash: h, unlocked: [] }, lo.artifact || {}); if (!cur.hash) cur.hash = h; cur.unlocked = cur.unlocked.includes(k) ? cur.unlocked.filter(x => x !== k) : cur.unlocked.concat(k); lo.artifact = cur; lo.known.artifact = 'manual'; });
        ha.update({ selected: sel(), items: opts }); return true; } });
  }
  // the artifact items the account holds (DIM: the artifact bucket of the character), from the page's one read; null = not read
  function ownedArt(){ const r = state.alRead; if (!r || !r.items) return null; return [...new Set(Object.values(r.items).filter(x => x && x.bucket === ART_B).map(x => +x.hash).concat([...(r.artifactHashes || [])]))]; }
  function eligible(res){ return S().eligibility(res, ownedArt()); }
  async function openArtPick(D, back){
    const res = await ensureFamilies(D).catch(() => null); if (!live(D)) return;
    if (!res || !res.families.length){ D.err = 'The artifact list is not in this manifest.'; drawEditor(); return; }
    const el = eligible(res), cur = D.lo.artifact && D.lo.artifact.hash, curF = cur ? S().familyOf(res.families, cur) : null, mine = f => !!(cur && (f.hashes.includes(Number(cur))));
    const when = f => f.season ? 'Season ' + f.season.number + (f.season.name ? ' · ' + f.season.name : '') + (f.season.start ? ' · ' + new Date(f.season.start).getUTCFullYear() : '') : '';
    const rows = el.list.map(f => { const d = C.full[f.pick] || {};
      return { key: f.pick, icon: dpOf(d).icon ? img(dpOf(d).icon) : '', name: f.name, desc: S().cleanText(dpOf(d).description), right: f.current ? 'Current Artifact' : '', hay: f.hashes.join(' '),
        meta: [f.current ? 'Current artifact' : 'Usable now · in your inventory', when(f), f.current && el.known && !f.owned ? 'not in your inventory read' : '', mine(f) ? 'planned in this build' : ''].filter(Boolean).join(' · '),
        group: f.current ? 'Current artifact' : 'Also usable now' }; });
    const note = (curF && !curF.usable ? curF.name + ' is not usable now. Your plan for it is kept, and needs review. ' : '') + (el.known ? '' : 'Your inventory was not read, so only the current artifact is listed. ') + 'The current artifact is first.';
    if (!rows.length){ D.err = 'No usable artifact was found in the game data.'; drawEditor(); return; }
    P().open({ id: 'lsArtPickSheet', qId: 'lsArtPickQ', title: 'Choose an artifact', sub: note, items: rows, returnFocus: back, selected: cur && curF && curF.usable ? [String(curF.pick)] : [],
      onPick(o){ if (!live(D)) return; const h = +o.key, same = curF && S().familyOf(res.families, h) === curF;
        const go = () => { edit(lo => { lo.artifact = D.lo.artifact && (D.lo.artifact.hash === h || same) ? lo.artifact : { hash: h, unlocked: [] }; lo.known.artifact = 'manual'; }); loadArt(h).then(() => { if (live(D)) drawEditor(); }); };
        if (D.lo.artifact && D.lo.artifact.unlocked && D.lo.artifact.unlocked.length && D.lo.artifact.hash !== h && !same) ask('Plan a different artifact?', 'The perks planned for the other artifact are cleared from this draft. Undo brings them back.', 'Change artifact', go); else go(); } });
  }

  /* ---------------- summary, sections, issues ---------------- */
  function issuesHtml(list){ return list && list.length ? '<div class="le-issues">' + list.map(i => '<div class="' + i.level + '">' + (i.level === 'error' ? '✕ ' : '! ') + esc(i.text) + '</div>').join('') + '</div>' : ''; }
  function readiness(D, v){
    const lo = D.lo, errs = v.issues.filter(i => i.level === 'error').length;
    const sub = lo.subclass ? S().checkSubclass(lo.subclass, subModelNow(lo.subclass), C.full) : { ok: true, issues: [] };
    const art = artCheck(D);
    const bad = errs + sub.issues.filter(i => i.level === 'error').length + art.issues.filter(i => i.level === 'error').length;
    const needs = lo.items.some(x => !recOf(x.id));
    return bad ? { k: 'bad', w: 'Needs changes' } : needs ? { k: 'warn', w: 'Needs review' } : { k: 'ok', w: 'Ready to save' };
  }
  function summaryHtml(D, v){
    const lo = D.lo, O = OV().opt(), ds = O.items ? draftStats(D) : null, r = ds ? ds.r : null, rd = readiness(D, v);
    const c = state.snap && (state.snap.chars.find(x => x.id === state.sel && x.cls === lo.cls) || state.snap.chars.find(x => x.cls === lo.cls)), eq = c && O.equippedSets && O.equippedSets[c.id];
    const cell = x => { const g = lo.stats.targets[x] || {}, tot = r && r.ok ? r.stats[x].total : null, e = eq && eq.ok ? eq.stats[x].total : null, short = tot != null && g.min != null && tot < g.min;
      return '<div class="ls-sc' + (short ? ' short' : '') + '"><span class="ls-sn">' + statIconHtml(x) + esc(x) + '</span><b>' + (tot == null ? '–' : tot) + '</b><span class="ls-sg">' + (g.min != null ? 'goal ' + g.min + '+' : 'no goal') + (g.max != null ? ' · max ' + g.max : '') + '</span>' + (e != null ? '<span class="ls-se">now ' + e + '</span>' : '') + '</div>'; };
    const gear = ['subclass'].concat(WSLOTS, ASLOTS).map(s => { if (s === 'subclass') return lo.subclass ? subTile(lo.subclass, plugList(lo.subclass)) : tile(null, s);
      const x = lo.items.find(i => i.slot === s && i.equip !== false), rr = x && recOf(x.id); if (rr) return tile(rr, s); if (!x) return tile(null, s);
      const d = lite(x.hash) || {}; return '<span class="lt r' + (d.tier || 0) + ' ls-rev" title="' + esc((d.n || '') + ': needs review') + '"><span class="lt-i">' + (d.i ? '<img decoding="async" src="' + img(d.i) + '" alt="">' : '') + '<span class="ls-revb">Review</span></span><span class="lt-s">' + esc(L.SLOT_LABEL[s]) + '</span></span>'; }).join('');
    return '<div class="ls-sum" id="lsSum" aria-label="Build summary"><div class="ls-rd ' + rd.k + '" role="status">' + esc(rd.w) + '</div>' +
      '<div class="ls-stats">' + STATS.map(cell).join('') + '</div>' +
      '<details class="ls-how"><summary>How these are calculated</summary><div class="dim-lbl ls-sumsrc">' + (r && r.ok ? 'Planned stats (optimizer rules, this read, current upgrades, ' + esc(ds.why) + '; conditional bonuses not counted). Goals are your targets, "now" is what is equipped.' : r && !r.none ? 'Planned stats not calculated: ' + esc(r.reason) : O.items ? 'Pick armor to calculate planned stats.' : 'Planned stats need armor stats from Bungie.') + '</div></details>' +
      '<div class="ls-gear">' + gear + '</div><div class="le-issues">' + v.issues.map(i => '<div class="' + i.level + '">' + (i.level === 'error' ? '✕ ' : '! ') + esc(i.text) + '</div>').join('') + '<div class="dim-lbl">' + esc(v.note) + '</div></div></div>';
  }
  function statIconHtml(x){ const h = window.ModRules && ModRules.RULES.statHash[x], d = h && state.statDefs && state.statDefs[h], p = d && d.displayProperties && d.displayProperties.icon; return p ? '<img class="op-si" src="' + img(p) + '" alt="" aria-hidden="true" onerror="this.hidden=true">' : ''; }
  const SECTIONS = [['sub', 'Subclass'], ['weap', 'Weapons'], ['arm', 'Armor'], ['mods', 'Mods'], ['fash', 'Fashion'], ['art', 'Artifact'], ['stats', 'Stat goals'], ['notes', 'Notes']];
  function sec(key, title, body, extra){ return '<section class="ls-sec" id="ls-' + key + '" aria-labelledby="ls-' + key + '-h"><h4 id="ls-' + key + '-h">' + esc(title) + (extra || '') + '</h4>' + body + '</section>'; }
  function html(D){
    const lo = D.lo, v = L.validate(lo, state.snap), tagset = new Set(lo.tags);
    const statIn = n => { const t = lo.stats.targets[n] || {}; return '<div class="le-st"><b>' + statIconHtml(n) + esc(n) + '</b><label>Min<input type="number" min="0" max="200" step="5" data-lestat="' + esc(n) + '" value="' + (t.min != null ? t.min : '') + '" placeholder="any"></label>' +
      '<label>Max<input type="number" min="0" max="200" step="5" data-lestatmax="' + esc(n) + '" value="' + (t.max != null ? t.max : '') + '" placeholder="200"></label>' +
      '<label>Priority<select data-lestatpri="' + esc(n) + '"><option value="">–</option>' + [1, 2, 3, 4, 5, 6].map(i => '<option' + (t.priority === i ? ' selected' : '') + '>' + i + '</option>').join('') + '</select></label></div>'; };
    // a template is never updated (it cannot keep your copies): its draft is saved as your own build
    const tpl = lo.form === L.FORM.TEMPLATE;
    const src = (SRC_WORD[lo.provenance.source] || '') + (lo.provenance.from && lo.provenance.from.readAt ? ', read ' + new Date(lo.provenance.from.readAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
    const head = '<div class="ls-head"><div class="ls-ht"><h3 id="leTitle">' + (D.base && tpl ? 'From template: ' + esc(D.base.name) : D.base ? 'Edit build: ' + esc(D.base.name) + ' <span class="dim-lbl">revision ' + D.base.rev + '</span>' : 'New build') + '</h3>' +
      '<div class="dim-lbl">Loadout Studio · draft: nothing is saved or sent until you choose Save.' + (src ? ' ' + esc(src) + '.' : '') + (tpl ? ' Imported template: it stays as it is. Save as My Build keeps the copies you pick in your own build, which then protects them.' : '') + '</div></div>' +
      '<div class="le-grid ls-id"><label>Name<input id="leName" maxlength="80" value="' + esc(lo.name) + '"></label><label>Class<select id="leCls">' + [2, 1, 0, 3].map(c => '<option value="' + c + '"' + (lo.cls === c ? ' selected' : '') + '>' + esc(clsName(c)) + (c === 3 ? ' (general template)' : '') + '</option>').join('') + '</select></label></div></div>';
    const nav = '<nav class="ls-nav" aria-label="Studio sections">' + SECTIONS.map(([k, t]) => '<a href="#ls-' + k + '" data-lsgo="' + k + '" class="chip">' + esc(t) + '</a>').join('') + '</nav>';
    const main = sec('sub', 'Subclass', subHtml(D)) +
      sec('weap', 'Weapons', gearHtml(D, WSLOTS), '<button class="ghost ls-hb" type="button" id="leFillEq" title="Fill empty slots with what this class has equipped (undo brings them back)">Fill empty from equipped</button>') +
      sec('arm', 'Armor', gearHtml(D, ASLOTS), '<button class="ghost ls-hb" type="button" data-lsopt="1" title="Search your armor for this draft\'s goals, exotic, mods and pins">Optimize armor</button>') +
      sec('mods', 'Mods', modsHtml(D)) + sec('fash', 'Fashion', fashionHtml(D)) + sec('art', 'Artifact', artHtml(D)) +
      sec('stats', 'Stat goals', '<div class="dim-lbl">Minimum, maximum and priority (1 = first). The optimizer searches for them; they never change your gear.</div><div class="le-stats">' + L.STATS.map(statIn).join('') + '</div>' + OV().editorHtml(lo)) +
      sec('notes', 'Notes and tags', '<div class="le-tags">' + L.TAGS.concat(lo.tags.filter(t => !L.TAGS.includes(t))).map(t => '<button type="button" class="chip' + (tagset.has(t) ? ' on' : '') + '" data-letag="' + esc(t) + '" aria-pressed="' + tagset.has(t) + '">' + esc(t) + '</button>').join('') +
        '<input id="leTagAdd" placeholder="Add a tag" maxlength="24" style="width:120px"></div><label class="ls-notes">Notes <span class="dim-lbl">(your words only; never read as gear or stats)</span><textarea id="leNotes" maxlength="4000">' + esc(lo.notes) + '</textarea></label>');
    const foot = (D.err ? '<div class="le-err" id="leErr" role="alert">' + esc(D.err) + '</div>' : '') +
      '<div class="le-foot ls-bar"><button class="ghost" type="button" id="leUndo"' + (D.hist.length ? '' : ' disabled') + '>Undo</button><button class="ghost" type="button" id="leRedo"' + ((D.fut || []).length ? '' : ' disabled') + '>Redo</button><button class="ghost" type="button" id="leOpt" title="Search your armor for the goals of this draft">Open in optimizer</button><span class="spacer"></span>' +
      '<span class="ls-dirty dim-lbl" aria-live="polite">' + (JSON.stringify(lo) !== D.saved ? 'Unsaved changes' : 'No changes') + '</span><button class="ghost" type="button" id="leCancel">Cancel</button>' +
      (D.base && !tpl ? '<button class="primary" type="button" id="leUpdate" title="Replace revision ' + D.base.rev + ' of &quot;' + esc(D.base.name) + '&quot; with this draft. Nothing changes in game.">' + (D.proposal ? 'Update Current Build' : 'Save Changes') + '</button>' : '') +
      '<button class="' + (D.base && !tpl ? 'ghost' : 'primary') + '" type="button" id="leSaveNew">' + (tpl ? 'Save as My Build' : D.base ? 'Save as New' : 'Save as new build') + '</button></div>';
    const prop = D.proposal ? '<details class="ls-prop" open><summary>Proposed from the optimizer' + (D.proposal.rank ? ' (result #' + esc(D.proposal.rank) + ')' : '') + ': not saved yet</summary><pre>' + esc(D.proposal.text) + '</pre><div class="dim-lbl">The build on file is revision ' + esc(D.base ? D.base.rev : '') + '. Nothing is saved until you choose Update Current Build or Save as New. Cancel leaves it as it is.</div></details>' : '';
    return head + prop + '<div class="ls-grid"><div class="ls-main">' + nav + main + '</div><aside class="ls-side">' + summaryHtml(D, v) + '</aside></div>' + foot;
  }
  // notices stay above the action bar, whatever height it wraps to (set on the notice stack, never on <html>)
  let barRO = null;
  function liftNotices(bar){
    const ns = document.getElementById('noticeStack'); if (!bar || !ns || !window.ResizeObserver) return;
    if (barRO) barRO.disconnect();
    barRO = new ResizeObserver(() => { const h = bar.getBoundingClientRect().height; if (h) ns.style.setProperty('--lsbar', Math.ceil(h) + 'px'); });
    barRO.observe(bar);
  }
  // a redraw keeps the scroll position of the workspace and the focused field
  function draw(D){
    const box = document.getElementById('loEditBox'), ed = document.getElementById('loEditor');
    const sc = ed ? ed.scrollTop : 0, f = document.activeElement, fid = f && f.id, from = f && f.selectionStart, to = f && f.selectionEnd, dir = f && f.selectionDirection;
    const t0 = performance.now();
    box.innerHTML = html(D);
    if (ed) ed.scrollTop = sc;
    liftNotices(box.querySelector('.ls-bar'));
    // the whole selection, not only the cursor: a redraw can land between selecting a field's text and typing over it
    if (fid){ const n = document.getElementById(fid); if (n && n !== document.activeElement){ n.focus({ preventScroll: true }); try { if (from != null) n.setSelectionRange(from, to, dir || 'none'); } catch {} } }
    D.perf = D.perf || []; D.perf.push(performance.now() - t0); if (D.perf.length > 100) D.perf.shift();
  }
  // clicks inside the workspace that the page's own handler does not know; true = handled
  function onClick(e, D){
    const t = e.target, q = s => t.closest(s);
    let x;
    if ((x = q('[data-lepick]'))){ e.preventDefault(); openGear(D, x.dataset.lepick, x); return true; }
    if ((x = q('[data-lsplug]'))){ openPlug(D, +x.dataset.lsplug, x); return true; }
    if ((x = q('[data-lsunplug]'))){ const i = +x.dataset.lsunplug; edit(lo => { lo.subclass = S().setPlug(lo.subclass, i, 0, catFn, L); lo.known.subclass = 'manual'; }); return true; }
    if ((x = q('[data-lssock]'))){ openSockets(D, x.dataset.lssock, x); return true; }
    if ((x = q('[data-lsdropstale]'))){ const sl = x.dataset.lsdropstale; edit(lo => { const it = lo.items.find(i => i.slot === sl && i.equip !== false), r = it && recOf(it.id); if (!it || !r) return; const bad = new Set(stalePerks(it, r).map(p => p.socket + ':' + p.hash)); it.plugs = (it.plugs || []).filter(p => !bad.has(p.socket + ':' + p.hash)); if (!it.plugs.length) delete it.plugs; }); return true; }
    if ((x = q('[data-lsgo]'))){ e.preventDefault(); const s = document.getElementById('ls-' + x.dataset.lsgo); if (s){ s.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); const h = s.querySelector('h4'); if (h){ h.tabIndex = -1; h.focus({ preventScroll: true }); } } return true; }
    if (t.id === 'leFillEq'){ fillEquipped(D); return true; }
    if (t.id === 'lsSubEq'){ useEquippedSub(D); return true; }
    if (t.id === 'lsSubOrig'){ const o = D.orig && D.orig.subclass; if (o) edit(lo => { lo.subclass = JSON.parse(JSON.stringify(o)); }); return true; }
    if (t.id === 'lsSubReset'){ const o = D.orig ? D.orig.subclass : null; if (JSON.stringify(o) === JSON.stringify(D.lo.subclass)) return true; ask('Reset the subclass section?', 'Back to how the draft started. Your changes in it are discarded; Undo brings them back.', 'Reset section', () => edit(lo => { lo.subclass = o ? JSON.parse(JSON.stringify(o)) : null; })); return true; }
    if ((x = q('[data-lsopt]'))){ const b = document.getElementById('leOpt'); if (b) b.click(); return true; }
    if (t.id === 'lsModAdd'){ openMods(D, t); return true; }
    if ((x = q('[data-lsfix]'))){ applyFix(x.dataset.lsfix); return true; }
    if ((x = q('[data-lsmoddel]'))){ const i = +x.dataset.lsmoddel; edit(lo => { lo.mods = (lo.mods || []).filter((h, k) => k !== i); lo.known.mods = 'manual'; }); return true; }
    if (t.id === 'lsModClr'){ ask('Clear every planned mod?', 'An explicit "no mods" plan for this draft. Undo brings them back.', 'Clear mods', () => edit(lo => { lo.mods = []; lo.known.mods = 'manual'; })); return true; }
    if (t.id === 'lsPlaceTog'){ D.place = !D.place; drawEditor(); const b = document.getElementById('lsPlaceTog'); if (b) b.focus(); return true; }
    if ((x = q('[data-lsfash]'))){ const [sl, k] = x.dataset.lsfash.split(':'); openFash(D, sl, k, x); return true; }
    if (t.id === 'lsFashEq'){ fashionFromEquipped(D); return true; }
    if (t.id === 'lsFashAll'){ const by = (D.lo.cosmetics && D.lo.cosmetics.bySlot) || {}, sh = ASLOTS.map(s => (by[s] || []).find(h => S().kindOf(h, defsProxy()) === 'shader')).find(Boolean); if (!sh) return true;
      // only to pieces whose own shader plug set (read from Bungie) lists it; unknown or no socket = skipped and named
      const ok = [], skip = [];
      for (const s of ASLOTS){ if (!D.lo.items.some(i => i.slot === s && i.equip !== false)) continue; const f = fitOf(D.lo, s), fs = f && f.shaderHashes; if (fs && fs.has(sh)) ok.push(s); else skip.push(L.SLOT_LABEL[s] + (fs && !fs.partial ? ' (does not take it)' : ' (not read)')); }
      if (ok.length) edit(lo => { let b = (lo.cosmetics && lo.cosmetics.bySlot) || {}; for (const s of ok) b = S().setFashion(b, s, 'shader', sh, defsProxy()); lo.cosmetics = { bySlot: b }; lo.known.cosmetics = 'manual'; });
      if (skip.length){ D.err = nameOf(sh) + ' not copied to: ' + skip.join(', ') + '.'; drawEditor(); } else toast('Shader copied to ' + ok.length + ' piece' + (ok.length === 1 ? '' : 's'));
      return true; }
    if (t.id === 'lsFashClr'){ ask('Clear the planned fashion?', 'This changes the plan only, never your gear. Undo brings it back.', 'Clear fashion', () => edit(lo => { lo.cosmetics = null; lo.known.cosmetics = 'unsupported'; })); return true; }
    if (t.id === 'lsArtCur'){ t.disabled = true; t.textContent = 'Reading...';
      readLiveArt(D).then(async lv => { if (!live(D)) return; D.artLive = lv; if (!lv){ D.err = 'Bungie sent no artifact progress for this account.'; drawEditor(); return; }
        const res = await ensureFamilies(D).catch(() => null); if (!live(D)) return;
        const f = res ? (S().familyOf(res.families, lv.artifactHash) || (res.shared.includes(lv.artifactHash) ? res.current : null)) : null, hash = f ? f.pick : lv.artifactHash;
        const cur = (lv.tiers || []).flatMap(t2 => (t2.items || []).filter(i => i.isActive).map(i => i.itemHash));
        edit(lo => { lo.artifact = { hash, unlocked: cur, season: lo.artifact && lo.artifact.hash === hash ? lo.artifact.season : undefined }; if (lo.artifact.season === undefined) delete lo.artifact.season; lo.known.artifact = 'read'; });
        loadArt(hash).then(() => { if (live(D)) drawEditor(); }); })
        .catch(err => { D.err = 'Could not read the artifact: ' + err.message; if (live(D)) drawEditor(); }); return true; }
    if (t.id === 'lsArtPick'){ openArtPick(D, t); return true; }
    if (t.id === 'lsArtEdit'){ const h = (D.lo.artifact && D.lo.artifact.hash) || (D.artLive && D.artLive.artifactHash); if (!h) return true; loadArt(h).then(() => { if (live(D)) openArtPerks(D, t); }); return true; }
    if (t.id === 'lsArtReset'){ const o = D.orig ? D.orig.artifact : null; ask('Reset the artifact plan?', 'Back to how the draft started. Undo brings your changes back.', 'Reset', () => edit(lo => { lo.artifact = o ? JSON.parse(JSON.stringify(o)) : null; if (!o) lo.known.artifact = 'unsupported'; })); return true; }
    return false;
  }
  /* ---------------- the Artifact section of a saved build card (05L, DIM parity) ---------------- */
  // Everything a card needs to show an artifact plan without opening the Studio: the artifact (name, icon, limit) and each planned perk (name, icon,
  // full description). Read once per plan from the same definitions the Studio uses, kept in memory; a card draws a plain line until it is ready.
  const AC = {};
  const artKey = a => (a.hash || 0) + ':' + (a.season || 0) + ':' + (a.unlocked || []).join(',');
  async function artView(a){
    const ids = (a.unlocked || []).map(Number).filter(Boolean);
    let def = null, fam = null;
    if (a.hash){ def = await loadArt(a.hash).catch(() => null); const res = C.fam ? C.fam.res : await ensureFamilies({}).catch(() => null); fam = res ? S().familyOf(res.families, a.hash) : null; }
    await full(ids).catch(() => null);
    const m = def && !def.noPerks ? modelOf({}, def) : null, byHash = new Map(m ? m.tiers.flatMap(t => t.perks.map(p => [p.hash, p])) : []);
    const perks = ids.map(h => { const p = byHash.get(h); return { hash: h, name: (p && p.name) || nameOf(h) || 'Unknown perk', icon: (p && p.icon ? img(p.icon) : '') || iconOf(h), desc: (p && p.desc) || descOf(h), offered: m ? byHash.has(h) : null }; });
    return { name: (fam && fam.name) || (def && (def.famName || dpOf(def).name)) || '', icon: def && dpOf(def).icon ? img(dpOf(def).icon) : '', season: (fam && fam.season && fam.season.number) || a.season || null,
      max: m ? S().limitOf(m).n : null, current: !!(fam && fam.current), usable: fam ? fam.usable !== false : null, perks, model: m, def };
  }
  // the perks Bungie says are active, only when this page has already read the account's artifact (Use current artifact); otherwise null = not read
  function activeNow(v){ const lv = C.art[(ls.get('acctOwner') || '') + ':' + state.sel]; if (!lv || !v || !v.def) return null; const own = liveFor({ artLive: lv }, v.def); return own ? new Set((own.tiers || []).flatMap(t => (t.items || []).filter(x => x.isActive).map(x => x.itemHash))) : null; }
  const initials = n => esc(String(n || '?').trim().slice(0, 2).toUpperCase());
  // o.edit = the saved build's id when the card may offer the direct path to editing; o.ready = redraw callback
  function cardArt(lo, o){
    o = o || {}; const a = lo && lo.artifact; if (!a || (!(a.unlocked || []).length && !a.hash)) return '';
    const key = artKey(a), n = (a.unlocked || []).length; let e = AC[key];
    if (!e){ e = AC[key] = { st: 'loading' }; artView(a).then(v => { AC[key] = { st: 'ready', v }; if (o.ready) o.ready(); }).catch(() => { AC[key] = { st: 'err' }; if (o.ready) o.ready(); }); }
    const open = (o.edit ? '<button type="button" class="lo-artbtn" data-loartedit="' + esc(o.edit) + '" title="Edit the planned artifact perks" aria-label="Edit planned artifact perks">' : '<span class="lo-artbtn">');
    const close = o.edit ? '</button>' : '</span>';
    if (e.st !== 'ready'){
      return '<div class="lo-grp lo-art" data-loart><span class="lbl">Artifact</span><div class="lo-artrow">' + open + '<b>' + (e.st === 'err' ? 'Artifact' : 'Artifact (reading...)') + '</b><span class="lo-artn">' + n + ' perk' + (n === 1 ? '' : 's') + ' planned</span>' + close + '</div>' +
        '<div class="lo-artnote">Planned perks. ' + (e.st === 'err' ? 'Their names could not be read now; the plan itself is kept.' : 'Reading their names and descriptions.') + '</div></div>';
    }
    const v = e.v, act = activeNow(v), offeredN = v.perks.filter(p => p.offered !== false).length, off = v.perks.length - offeredN;
    const count = v.max != null ? offeredN + ' / ' + v.max : String(v.perks.length);
    const chips = v.perks.map(p => { const on = act ? act.has(p.hash) : null, st = p.offered === false ? 'Not offered by any perk socket of this artifact (kept as saved, needs review)' : on === true ? 'Active in game now' : on === false ? 'Planned, not active in game' : 'Planned';
      return '<button type="button" class="lo-ap' + (p.offered === false ? ' off' : on === true ? ' act' : '') + '" data-loap="' + p.hash + '" data-apn="' + esc(p.name) + '" data-aps="' + esc(st) + '" data-apd="' + esc(p.desc || '') + '" title="' + esc(p.name + ' (' + st + ')' + (p.desc ? ': ' + p.desc : '')) + '" aria-label="' + esc(p.name + '. ' + st + '.' + (p.desc ? ' ' + p.desc : '')) + '" aria-expanded="false">' +
        (p.icon ? '<img src="' + p.icon + '" alt="" loading="lazy" decoding="async">' : '<span class="lo-ap-i" aria-hidden="true">' + initials(p.name) + '</span>') + '</button>'; }).join('');
    const nm = v.name || (v.season ? 'Artifact, season ' + v.season : 'Artifact');
    return '<div class="lo-grp lo-art" data-loart><span class="lbl">Artifact</span><div class="lo-artrow">' + open +
      (v.icon ? '<img class="lo-arti" src="' + v.icon + '" alt="" decoding="async">' : '') + '<b>' + esc(nm) + '</b>' + (v.current ? '<span class="lo-artcur">Current</span>' : '') + '<span class="lo-artn" title="Perks planned / the most this artifact takes">' + count + ' perk' + (v.perks.length === 1 ? '' : 's') + '</span>' + close +
      '<span class="lo-artperks">' + chips + '</span></div>' +
      '<div class="lo-apd" data-loapd role="status" aria-live="polite" hidden></div>' +
      '<div class="lo-artnote">' + (act ? 'Gold border = active in game now (read from Bungie). Others are planned.' : 'Planned perks, not read from the game; choose them in game.') + (v.usable === false ? ' This artifact is not usable in the current game: needs review.' : '') + (off ? ' ' + off + ' planned perk' + (off === 1 ? ' is' : 's are') + ' not offered by any perk socket (kept, needs review).' : '') + '</div></div>';
  }
  // the direct path from a card: open the planned perks of the draft the page just opened for this build (or the artifact choice when the plan names no artifact)
  async function editArt(D){
    D = D || state.draft; if (!D) return; const a = D.lo.artifact, h = a && a.hash;
    if (h){ await loadArt(h).catch(() => null); if (live(D)){ const b = document.getElementById('lsArtEdit'); if (b){ b.scrollIntoView({ block: 'center' }); return openArtPerks(D, b); } } }
    const sec = document.getElementById('ls-art'); if (sec){ sec.scrollIntoView({ block: 'center' }); const b = document.getElementById('lsArtPick'); if (b) b.focus(); }
  }
  window.StudioView = { cardArt, editArt, html, draw, onClick, loadSub, openGear, cache: C, artLoaded: D => { const a = D.lo.artifact; return !a || !a.hash || !!C.artDef[a.hash]; }, ensureArt: async D => { const a = D.lo.artifact; if (a && a.hash) await loadArt(a.hash).catch(() => null); }, artIssues: D => artCheck(D).issues.filter(i => i.level === 'error'), perf: () => { const D = state.draft; return D && D.perf ? D.perf.slice() : []; } };
  addEventListener('d2rc:account', () => { try { if (P()) P().close('account'); } catch {} for (const k of ['sub', 'art']) C[k] = {}; });
})();
