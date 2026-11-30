/* Armor Optimizer page and Build Creator stat breakdown (window.OptView, Task 05D). Loaded only by loadouts.html, in
   <head> after buildopt.js; it uses that page's own state and helpers (state, $, esc, tile, openEditor, openExport...)
   at call time. Read only: it reads what the page's profile read holds plus manifest definitions (entMany, cached),
   runs the shared engine (ArmorOptimizer.run: Web Workers) and never sends an item action. Saving a result opens the
   page's editor with a new draft: nothing is saved until you press Save, and Save as new is the default.
   See docs/build-creator.md. */
(function(){
  'use strict';
  const B = () => window.BuildOpt, AO = () => window.ArmorOptimizer, MR = () => window.ModRules;
  const STATS = ['Weapons', 'Health', 'Class', 'Grenade', 'Super', 'Melee'];
  const ASLOTS = ['helmet', 'arms', 'chest', 'legs', 'class'];
  const SLOTW = { helmet: 'Helmet', arms: 'Arms', chest: 'Chest', legs: 'Legs', class: 'Class item' };
  const CLS = ['Titan', 'Hunter', 'Warlock'];
  const COSMETIC = /shader|ornament|transmog|memento|emblem|tracker|ghost projection|universal ornament/i;
  const PAGE = 10;
  const O = { sec: {}, s: null, owner: '', items: null, itemsAt: 0, read: null, full: {}, mods: [], modDefs: {}, modTable: null, modNote: '', frags: {}, equippedSets: {},
    loading: '', loadErr: '', run: null, result: null, resultSig: '', resultAt: 0, page: PAGE, open: {}, cmp: [], from: null, pick: null, pickQ: '', withGear: false, drag: null, sugg: [] };
  const opt = () => O;
  const owner = () => (typeof ls === 'object' && ls.get('acctOwner')) || '';
  const store = () => { try { return localStorage; } catch { return null; } };
  const sig = s => JSON.stringify(B().normalizeSettings(s));

  /* ---------- settings ---------- */
  function classes(){ return state.snap ? [...new Set(state.snap.chars.map(c => c.cls))].filter(c => c >= 0 && c <= 2) : []; }
  function settings(){
    const own = owner();
    if (!O.s || O.owner !== own){
      O.owner = own;
      const sel = state.snap && state.snap.chars.find(c => c.id === state.sel);
      const cls = sel ? sel.cls : (classes()[0] != null ? classes()[0] : 2);
      O.s = B().loadSettings(store(), own, cls);
    }
    return O.s;
  }
  let saveT = 0;
  function commit(s, o){
    O.s = B().normalizeSettings(s);
    clearTimeout(saveT); saveT = setTimeout(() => B().saveSettings(store(), owner(), O.s), 200);
    if (!(o && o.quiet)) draw();
  }
  function setCls(cls){ B().saveSettings(store(), owner(), settings()); O.s = B().loadSettings(store(), owner(), cls); O.result = null; O.cmp = []; O.page = PAGE; draw(); }

  /* ---------- reading: plug definitions, armor records, mods, fragments (after the page's profile read) ---------- */
  const isCosmeticHash = h => { const d = state.defs && state.defs[h]; return !!(d && COSMETIC.test(d.t || '')); };
  async function fullDefs(hashes, label){
    const want = [...new Set(hashes)].filter(h => h && !O.full[h]);
    const real = [];
    for (const h of want){ if (isCosmeticHash(h)) O.full[h] = { hash: h, plug: { plugCategoryIdentifier: 'shader' }, displayProperties: { name: (state.defs[h] || {}).n || '' } }; else real.push(h); }
    for (let i = 0; i < real.length; i += 48){
      if (label){ O.loading = label + ' (' + Math.min(real.length, i + 48) + ' of ' + real.length + ')'; drawStatus(); }
      const got = await entMany('DestinyInventoryItemDefinition', real.slice(i, i + 48));
      for (const h in got) if (got[h]) O.full[h] = Object.assign({ hash: +h }, got[h]);
    }
  }
  const catOf = h => (((O.full[h] || {}).plug || {}).plugCategoryIdentifier) || '';
  // p: the page's profile answer with 304 and 310; t: its account ticket
  async function ingest(p, snap, t){
    if (!p || !p.itemComponents || !p.itemComponents.stats){ O.items = null; return; }
    O.loading = 'Reading armor plug definitions...'; O.loadErr = ''; drawStatus();
    try {
      const ic = p.itemComponents, so = (ic.sockets || {}).data || {}, rp = (ic.reusablePlugs || {}).data || {};
      const armor = Object.values(snap.items).filter(r => r.it === 2 && ASLOTS.includes(r.slot));
      const pass1 = []; for (const r of armor) for (const s of ((so[r.id] || {}).sockets || [])) if (s && s.plugHash) pass1.push(s.plugHash);
      for (const c of snap.chars){ const sid = (snap.equipped[c.id] || {}).subclass; for (const h of (sid && snap.sockets[sid]) || []) if (h) pass1.push(h); }
      await fullDefs(pass1, 'Reading armor plug definitions');
      if (!ticketLive(t)) return;
      const pass2 = [];
      for (const r of armor) ((so[r.id] || {}).sockets || []).forEach((s, i) => { if (s && /tuning/i.test(catOf(s.plugHash))) for (const x of (((rp[r.id] || {}).plugs || {})[i] || [])) pass2.push(x.plugItemHash); });
      await fullDefs(pass2, 'Reading tuning options');
      if (!ticketLive(t)) return;
      const inLo = id => WeaponEval.inLoadout(state.loadouts, id) === true;
      O.items = AO().fromProfile(p, { defs: state.defs, plugDefs: O.full, setOf: h => state.sets[h] ? { hash: state.sets[h], name: state.sets[h] } : null, inLoadout: inLo });
      O.itemsAt = snap.at; O.read = { at: snap.at, minted: snap.minted, manifest: snap.manifest };
      // plugged armor mods per piece (they are part of what the piece shows now: used for equipped and build stats)
      O.plugged = {};
      for (const r of armor) O.plugged[r.id] = ((so[r.id] || {}).sockets || []).map(s => s && s.plugHash && MR().modFromDef(O.full[s.plugHash])).filter(m => m && (m.kind === 'general' || m.kind === 'slot' || m.kind === 'activity') && !B().isEmptyMod(m));
      // fragments per character (equipped subclass), counted only for that class
      O.frags = {};
      for (const c of snap.chars){ const sid = (snap.equipped[c.id] || {}).subclass, hs = (sid && snap.sockets[sid]) || [];
        O.frags[c.id] = MR().modifiersFromPlugs(hs.filter(h => /fragments?$/i.test(catOf(h))).map(h => O.full[h]).filter(Boolean), { cls: c.cls }); }
      O.loading = 'Reading your armor mods...'; drawStatus();
      await discoverMods(p, armor);
      if (!ticketLive(t)) return;
      O.loading = ''; equippedAll(); draw();
      if (O.from && O.from.modsPending) fromMods();
    } catch (e){ O.loading = ''; O.loadErr = e.message; draw(); }
  }
  /* The stat and slot mods you own: the armor's mod sockets name their plug set (item definition socket entries whose
     default plug is a general or slot mod socket), and component 305's plug sets list what this account has. */
  async function discoverMods(p, armor){
    const byHash = {}; for (const r of armor) if (!byHash[r.slot]) byHash[r.slot] = r.hash;
    const defs = await entMany('DestinyInventoryItemDefinition', Object.values(byHash));
    const sets = new Set(), init = [];
    for (const h in defs){ for (const e of (((defs[h] || {}).sockets || {}).socketEntries || [])) if (e && e.singleInitialItemHash) init.push(e.singleInitialItemHash); }
    await fullDefs(init);
    for (const h in defs) for (const e of (((defs[h] || {}).sockets || {}).socketEntries || [])){
      const c = catOf(e.singleInitialItemHash);
      if (/^enhancements\.v2_(general|head|arms|chest|legs|class_item)/i.test(c)){ const ps = e.reusablePlugSetHash || e.randomizedPlugSetHash; if (ps) sets.add(ps); }
    }
    const lists = [], owned = new Set();
    const add = src => { for (const ps of sets) for (const x of ((src || {})[ps] || [])){ lists.push(x.plugItemHash); if (x.canInsert !== false && x.enabled !== false) owned.add(x.plugItemHash); } };
    add((((p.profilePlugSets || {}).data) || {}).plugs);
    for (const cid in (((p.characterPlugSets || {}).data) || {})) add((p.characterPlugSets.data[cid] || {}).plugs);
    if (!sets.size || !lists.length){ O.mods = []; O.modDefs = {}; O.modTable = null; O.modNote = !sets.size ? 'Armor mod sockets not found in the item definitions' : 'Bungie sent no unlocked mod list (plug sets) on this read'; return; }
    await fullDefs(lists.slice(0, 400), 'Reading armor mod definitions');
    const md = {}; for (const h of new Set(lists)) if (O.full[h]) md[h] = O.full[h];
    O.mods = B().modsFromDefs(md, owned); O.modDefs = Object.fromEntries(O.mods.map(m => [m.hash, m]));
    O.modTable = B().modTableFrom(O.mods);
    O.modNote = O.modTable ? 'Stat mods: ' + Object.keys(O.modTable).length + ' of 6 stats, costs read from the manifest' : 'No +5 / +10 stat mods found in your unlocked mods';
  }
  function equippedFor(cid){
    if (!O.items || !state.snap) return null;
    const eq = state.snap.equipped[cid] || {}, ids = {}; for (const s of ASLOTS) if (eq[s]) ids[s] = eq[s];
    const c = state.snap.chars.find(x => x.id === cid);
    const mods = Object.values(ids).flatMap(id => (O.plugged && O.plugged[id]) || []);
    return Object.assign(B().evaluatePieces(ids, O.items, { cls: c ? c.cls : null, mods, modifiers: O.frags[cid] || [], snapshot: snapOf() }), { ids });
  }
  function equippedAll(){ O.equippedSets = {}; if (state.snap) for (const c of state.snap.chars) O.equippedSets[c.id] = equippedFor(c.id); }
  const snapOf = () => O.read ? { owner: owner(), at: O.read.at, minted: O.read.minted, manifest: O.read.manifest } : null;
  function charOf(cls){ const s = state.snap; if (!s) return null; const sel = s.chars.find(c => c.id === state.sel && c.cls === cls); return sel || s.chars.find(c => c.cls === cls) || null; }
  function modifiers(s){
    if (s.subclass === 'none') return [];
    if (s.subclass === 'build' && O.from && O.from.frags) return O.from.frags;
    const c = charOf(s.cls); return c ? O.frags[c.id] || [] : [];
  }

  /* ---------- running ---------- */
  function request(s){ return B().toRequest(s, { items: O.items || [], modTable: O.modTable, modDefs: O.modDefs, modifiers: modifiers(s), snapshot: snapOf() }); }
  let timer = 0;
  async function go(){
    const s = settings();
    if (!O.items){ setStatus('Armor stats are not read yet.', true); return; }
    const req = request(s), mine = { started: Date.now(), frac: 0, nodes: 0, workers: 0 }, own = owner();
    O.run = mine; O.result = null; O.cmp = []; O.open = {}; O.page = PAGE; O.sugg = []; draw();
    clearInterval(timer); timer = setInterval(drawProgress, 100);
    let r;
    try { r = await AO().run(req, { onProgress: p => { if (O.run !== mine) return; mine.frac = p.fraction; mine.nodes = p.nodes; mine.workers = p.workers; } }); }
    catch (e){ r = { status: 'error', errors: [e.message], sets: [] }; }
    clearInterval(timer);
    if (O.run !== mine || own !== owner()) return;   // replaced, cancelled or another account: dropped
    O.run = null; O.result = r; O.resultSig = sig(s); O.resultAt = O.itemsAt; O.resultReq = { cls: s.cls };
    O.sugg = r.status === 'infeasible' || r.status === 'incomplete' ? B().suggestions(r, s, { hasModTable: !!O.modTable }) : [];
    O.resultMs = Date.now() - mine.started;
    draw();
  }
  function cancel(){ if (!O.run) return; AO().cancel('cancelled'); O.run = null; clearInterval(timer); O.result = { status: 'cancelled', sets: [] }; draw(); }
  const busy = () => !!O.run;

  /* ---------- drawing ---------- */
  const fmt = n => n == null ? '–' : Number(n).toLocaleString();
  const diffHtml = d => d == null || d === 0 ? '' : '<span class="op-d ' + (d > 0 ? 'up' : 'dn') + '">' + (d > 0 ? '+' : '') + d + '</span>';
  function rec(id){ return state.snap && state.snap.items[id] || null; }
  function itemOf(id){ return (O.items || []).find(x => x.id === id) || null; }
  function sel(id, opts, val, label, attrs){ return '<select id="' + id + '"' + (attrs || '') + ' aria-label="' + esc(label) + '">' + opts.map(([v, t]) => '<option value="' + esc(v) + '"' + (String(v) === String(val) ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select>'; }
  function draw(){
    const el = $('loOptimizer'); if (!el || view() !== 'optimizer') return;
    const focus = document.activeElement && document.activeElement.id, pos = focus && document.activeElement.selectionStart;
    el.innerHTML = pageHtml();
    if (focus){ const f = $(focus); if (f){ f.focus(); try { if (pos != null) f.setSelectionRange(pos, pos); } catch {} } }
  }
  function drawStatus(){ const x = $('opLoad'); if (x) x.textContent = O.loading || ''; else draw(); }
  function drawProgress(){
    const r = O.run; if (!r) return;
    const p = $('opProg'), t = $('opTime'), m = $('opWork');
    if (p) p.value = Math.round(r.frac * 1000) / 10;
    if (t) t.textContent = ((Date.now() - r.started) / 1000).toFixed(1) + ' s';
    if (m) m.textContent = Math.round(r.frac * 100) + '% · ' + fmt(r.nodes) + ' branches checked' + (r.workers ? ' · ' + r.workers + ' worker' + (r.workers === 1 ? '' : 's') : '');
  }
  function pageHtml(){
    const ok = auth.valid();
    const head = '<div class="lohead"><span class="dim-lbl">Finds the best armor you own for your stat goals. Read only: nothing is moved, equipped or changed in game.</span></div>';
    if (!ok) return head + '<div class="shsignin"><b>Sign in to optimize the armor you own.</b><button class="primary" type="button" onclick="document.getElementById(\'btnAuth\').click()">Sign in with Bungie</button></div>';
    if (!state.snap) return head + '<div class="lo-empty" id="opLoad">' + (state.scanErr ? 'Could not read your characters: ' + esc(state.scanErr) : 'Reading your characters and armor...') + '</div>';
    if (!O.items) return head + '<div class="lo-empty"><span id="opLoad">' + esc(O.loading || (O.loadErr ? 'Could not read armor stats: ' + O.loadErr : 'Reading armor stats (one larger read: stats, sockets and tuning options)...')) + '</span></div>';
    const s = settings();
    return head + '<div class="op-layout"><aside class="op-ctl" id="opCtl" aria-label="Optimizer settings">' + controlsHtml(s) + '</aside><section class="op-res" id="opRes" aria-label="Results">' + barHtml(s) + resultsHtml(s) + '</section></div>';
  }
  function classPick(s){
    const have = classes();
    return '<div class="op-cls" role="group" aria-label="Class">' + [2, 1, 0].filter(c => have.includes(c)).map(c => '<button type="button" class="lotab cls' + (s.cls === c ? ' on' : '') + '" data-opcls="' + c + '" aria-pressed="' + (s.cls === c) + '">' + CLS[c] + '</button>').join('') + '</div>';
  }
  function statRows(s){
    const att = O.result && O.result.bestAttainable && O.resultReq && O.resultReq.cls === s.cls ? O.result.bestAttainable : null;
    const eq = (() => { const c = charOf(s.cls), e = c && O.equippedSets[c.id]; return e && e.ok ? e.stats : null; })();
    return '<ol class="op-stats" id="opStats">' + s.order.map((x, i) => {
      const c = s.stats[x];
      return '<li class="op-st' + (c.ignore ? ' off' : '') + '" data-opstat="' + x + '" draggable="true" tabindex="0" aria-label="' + esc(x + ', priority ' + (i + 1) + (c.ignore ? ', ignored' : ', minimum ' + c.min + ', maximum ' + c.max)) + '">' +
        '<div class="op-st-h"><span class="op-grip" aria-hidden="true">⋮⋮</span><b>' + (i + 1) + '. ' + x + '</b>' + (eq ? '<span class="dim-lbl" title="Equipped now (calculated with the same rules)">now ' + eq[x].total + '</span>' : '') + (att && att[x] ? '<span class="dim-lbl" title="Best this stat can reach on its own under your filters (not together with the others)">max ' + att[x].withMods + '</span>' : '') +
        '<span class="spacer"></span><button class="ghost op-mv" type="button" data-opmv="' + x + ':-1"' + (i ? '' : ' disabled') + ' aria-label="Move ' + x + ' up">▲</button><button class="ghost op-mv" type="button" data-opmv="' + x + ':1"' + (i < 5 ? '' : ' disabled') + ' aria-label="Move ' + x + ' down">▼</button>' +
        '<label class="op-ign" title="Ignore this stat: it is not scored and has no minimum"><input type="checkbox" data-opign="' + x + '"' + (c.ignore ? ' checked' : '') + '> Ignore</label></div>' +
        (c.ignore ? '' : '<div class="op-st-r"><label>Min <input type="number" min="0" max="200" step="5" inputmode="numeric" data-opmin="' + x + '" id="opMin' + x + '" value="' + c.min + '"></label>' +
          '<span class="op-range"><input type="range" min="0" max="200" step="5" data-oprmin="' + x + '" value="' + c.min + '" aria-label="' + x + ' minimum"><input type="range" min="0" max="200" step="5" data-oprmax="' + x + '" value="' + c.max + '" aria-label="' + x + ' maximum"></span>' +
          '<label>Max <input type="number" min="0" max="200" step="5" inputmode="numeric" data-opmax="' + x + '" id="opMax' + x + '" value="' + c.max + '"></label></div>') + '</li>';
    }).join('') + '</ol>';
  }
  function exoticOpts(s){
    const ex = new Map();
    for (const it of O.items) if (it.exotic && it.cls === s.cls){ const v = ex.get(it.hash) || { n: it.name, slot: it.slot, c: 0 }; v.c++; ex.set(it.hash, v); }
    const list = [...ex.entries()].sort((a, b) => ASLOTS.indexOf(a[1].slot) - ASLOTS.indexOf(b[1].slot) || a[1].n.localeCompare(b[1].n));
    return [['optional', 'Exotic: any or none (best found)'], ['any', 'Exotic: must have one'], ['none', 'No exotic']].concat(list.map(([h, v]) => ['h:' + h, SLOTW[v.slot] + ': ' + (v.n || 'Exotic ' + h) + (v.c > 1 ? ' (' + v.c + ' copies)' : '')]));
  }
  function setOpts(s){
    const c = {}; for (const it of O.items) if (it.cls === s.cls && it.set) c[it.set] = (c[it.set] || 0) + 1;
    return [['', 'Add a set bonus goal...'], ['-1:2', 'Any set, 2 pieces'], ['-1:4', 'Any set, 4 pieces']].concat(Object.entries(c).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).flatMap(([n, k]) => [[n + ':2', n + ' 2 pieces (you own ' + k + ')']].concat(k >= 4 ? [[n + ':4', n + ' 4 pieces']] : [])));
  }
  function controlsHtml(s){
    const c = charOf(s.cls);
    const pre = B().presetOf(s.preset);
    const pins = s.pinned.map(id => { const it = itemOf(id); return '<span class="lo-chip prot">📌 ' + esc(it ? it.name : id) + '<button type="button" class="op-x" data-opunpin="' + esc(id) + '" aria-label="Unpin ' + esc(it ? it.name : id) + '">✕</button></span>'; }).join('');
    const exs = s.excluded.map(id => { const it = itemOf(id); return '<span class="lo-chip warn">⦸ ' + esc(it ? it.name : id) + '<button type="button" class="op-x" data-opunex="' + esc(id) + '" aria-label="Allow ' + esc(it ? it.name : id) + ' again">✕</button></span>'; }).join('');
    const sets = Object.entries(s.sets).map(([k, n]) => '<span class="lo-chip">' + esc((k === '-1' ? 'Any set' : k) + ' ' + n + 'pc') + '<button type="button" class="op-x" data-opsetdel="' + esc(k) + '" aria-label="Remove set goal">✕</button></span>').join('');
    const req = s.requiredMods.map(h => { const m = O.modDefs[h]; return '<span class="lo-chip">' + esc((m ? m.name : 'Mod ' + h) + (m && m.cost != null ? ' · ' + m.cost : '')) + '<button type="button" class="op-x" data-opmoddel="' + h + '" aria-label="Remove mod">✕</button></span>'; }).join('');
    const arch = Object.keys(AO().ARCH);
    const modOpts = [['', O.mods.length ? 'Add a required mod...' : 'No mod list read']].concat(O.mods.filter(m => m.cost != null).map(m => [m.hash, (m.kind === 'slot' ? SLOTW[m.slot] + ': ' : 'General: ') + m.name + ' · ' + m.cost + ' energy' + (m.unlocked ? '' : ' (not unlocked)')]));
    return classPick(s) +
      '<div class="op-row2">' + (c ? '<span class="dim-lbl">Compared with ' + esc(c.name) + '\'s equipped armor</span>' : '<span class="dim-lbl">No character of this class</span>') + '</div>' +
      (O.from ? '<div class="op-from">From build <b>' + esc(O.from.name) + '</b>' + (O.from.form === 'template' ? ' (template: optimized with your gear)' : '') + ' <button class="ghost" type="button" id="opFromClear">Detach</button>' + ((O.from.notes || []).length ? '<ul class="li-list warn">' + O.from.notes.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') + '</div>' : '') +
      secOpen('stats', true) + '<summary>Stats and priority</summary>' +
        '<label class="op-f">Preset ' + sel('opPreset', [['', 'Custom']].concat(B().PRESETS.map(p => [p.id, p.name])), s.preset || '', 'Activity preset') + '</label>' +
        (pre ? '<div class="dim-lbl op-why">' + esc(pre.why) + ' A starting point, not a meta: every value stays editable.</div>' : '') +
        '<div class="dim-lbl">Drag a stat, or use ▲ ▼ (Alt + arrow keys on a row), to set its priority.</div>' + statRows(s) +
        '<label class="op-f">Rank by ' + sel('opObj', [['priority', 'Priority order'], ['total', 'Highest total (up to your maximums)'], ['balanced', 'Most balanced (lowest stat first)']], s.objective, 'Ranking') + '</label>' +
        '<label class="op-f op-chk"><input type="checkbox" id="opStrict"' + (s.strict ? ' checked' : '') + '> Strict maximums (leave out sets above a maximum; off = points above it only count as wasted)</label></details>' +
      secOpen('exo', true) + '<summary>Exotic, sets and mods</summary>' +
        '<label class="op-f">' + sel('opExo', exoticOpts(s), s.exotic.mode === 'hash' ? 'h:' + s.exotic.hash : s.exotic.mode, 'Exotic') + '</label>' +
        '<label class="op-f">' + sel('opSet', setOpts(s), '', 'Set bonus') + '</label>' + (sets ? '<div class="lo-chips">' + sets + '</div>' : '') +
        '<label class="op-f op-chk"><input type="checkbox" id="opAuto"' + (s.autoMods ? ' checked' : '') + '> Add stat mods to reach minimums (least energy)</label><div class="dim-lbl">' + esc(O.modNote) + '</div>' +
        '<label class="op-f">' + sel('opModAdd', modOpts, '', 'Required mod') + '</label>' + (req ? '<div class="lo-chips">' + req + '</div>' : '') + '</details>' +
      secOpen('up', false) + '<summary>Upgrades and subclass</summary>' +
        '<label class="op-f">Masterwork ' + sel('opMw', [['current', 'As they are now'], ['assume', 'Assume every piece masterworked'], ['assume-legendary', 'Assume legendaries masterworked']], s.upgrades.masterwork, 'Masterwork') + '</label>' +
        '<label class="op-f">Tuning (Tier 5) ' + sel('opTune', [['current', 'As plugged now'], ['optimize', 'Try every tuning the piece can take'], ['off', 'Ignore tuning']], s.upgrades.tuning, 'Tuning') + '</label>' +
        '<label class="op-f">Subclass ' + sel('opSub', [['equipped', 'Count fragments equipped on ' + (c ? c.name : 'this class')], ['none', 'Armor and mods only']].concat(O.from && O.from.frags ? [['build', 'Fragments of the build']] : []), s.subclass, 'Subclass fragments') + '</label>' +
        '<label class="op-f op-chk"><input type="checkbox" id="opCond"' + (s.includeConditional ? ' checked' : '') + '> Count runtime (conditional) fragment bonuses (marked theoretical)</label></details>' +
      secOpen('filters', !!(s.search || s.minTier || s.minPower || s.archetypes.length || s.locations.length < 3 || s.includeLegacy || s.pinned.length || s.excluded.length)) + '<summary>Armor filters, pins and exclusions</summary>' +
        '<label class="op-f">Search <input type="search" id="opSearch" placeholder="name, archetype, set, tier 5..." value="' + esc(s.search) + '" autocomplete="off"></label>' +
        '<div class="op-grid2"><label class="op-f">Tier ' + sel('opTier', [[0, 'Any tier'], [3, 'Tier 3+'], [4, 'Tier 4+'], [5, 'Tier 5']], s.minTier, 'Minimum tier') + '</label>' +
        '<label class="op-f">Min power <input type="number" id="opPower" min="0" max="9999" value="' + (s.minPower || '') + '" placeholder="any"></label></div>' +
        '<div class="op-locs">' + [['char', 'On characters'], ['vault', 'Vault'], ['pm', 'Postmaster']].map(([k, t]) => '<label class="dim-lbl"><input type="checkbox" data-oploc="' + k + '"' + (s.locations.includes(k) ? ' checked' : '') + '> ' + t + '</label>').join('') +
          '<label class="dim-lbl"><input type="checkbox" id="opLegacy"' + (s.includeLegacy ? ' checked' : '') + '> Legacy armor</label></div>' +
        '<div class="op-arch">' + arch.map(a => '<button type="button" class="chip' + (s.archetypes.includes(a) ? ' on' : '') + '" data-oparch="' + a + '" aria-pressed="' + s.archetypes.includes(a) + '">' + a + '</button>').join('') + '</div>' +
        (pins || exs ? '<div class="lo-chips">' + pins + exs + '</div>' : '') +
        '<button class="ghost" type="button" id="opPickBtn">' + (O.pick ? 'Close item picker' : 'Pin or exclude a piece...') + '</button>' + (O.pick ? pickerHtml(s) : '') + '</details>' +
      '<div class="op-foot"><label class="op-f">Results ' + sel('opN', [[10, '10'], [20, '20'], [50, '50']], s.results, 'Number of results') + '</label>' +
        '<button class="ghost" type="button" id="opClearF">Clear filters</button><button class="ghost" type="button" id="opReset">Reset all</button></div>' +
      '<div class="op-foot"><button class="ghost" type="button" id="opSaveSet" title="A new build holding these goals and choices (no gear)">Save settings as new build</button>' + (O.from && O.from.form !== 'template' ? '<button class="ghost" type="button" id="opUpdBuild" title="Write these goals and choices into revision ' + O.from.rev + ' of the build">Update "' + esc(O.from.name) + '"</button>' : '') + '</div>';
  }
  // a section you opened or closed stays that way across redraws (every setting change redraws the panel)
  function secOpen(k, dflt){ const on = k in O.sec ? O.sec[k] : dflt; return '<details class="op-sec" data-opsec="' + k + '"' + (on ? ' open' : '') + '>'; }
  function pickerHtml(s){
    const q = O.pickQ.toLowerCase().trim();
    const list = O.items.filter(it => it.cls === s.cls && (!q || (it.name + ' ' + it.arch + ' ' + it.slot + ' ' + (it.setName || '')).toLowerCase().includes(q)))
      .sort((a, b) => ASLOTS.indexOf(a.slot) - ASLOTS.indexOf(b.slot) || (b.tier - a.tier) || a.name.localeCompare(b.name)).slice(0, 80);
    return '<div class="le-pick"><input type="search" id="opPickQ" placeholder="Filter your ' + CLS[s.cls] + ' armor" value="' + esc(O.pickQ) + '" autocomplete="off"><div class="le-plist">' +
      list.map(it => { const r = rec(it.id), st = STATS.map(x => it.base[x]).join('/');
        return '<div class="op-prow">' + (r && r.icon ? '<img src="' + img(r.icon) + '" alt="">' : '<span></span>') + '<span><b>' + esc(it.name) + '</b><br><span class="m">' + esc(SLOTW[it.slot] + ' · ' + (it.arch || 'no archetype') + ' · T' + it.tier + ' · ' + st + (r ? ' · ' + r.loc : '')) + '</span></span>' +
          '<span class="op-pacts"><button class="ghost" type="button" data-oppin="' + esc(it.id) + '"' + (s.pinned.includes(it.id) ? ' disabled' : '') + '>Pin</button><button class="ghost" type="button" data-opex="' + esc(it.id) + '"' + (s.excluded.includes(it.id) ? ' disabled' : '') + '>Exclude</button></span></div>'; }).join('') +
      (list.length ? '' : '<div class="dim-lbl" style="padding:8px">No armor matches.</div>') + '</div></div>';
  }
  function summary(s){
    const goals = s.order.filter(x => !s.stats[x].ignore && s.stats[x].min).map(x => x + ' ' + s.stats[x].min + '+');
    return CLS[s.cls] + ' · ' + (goals.length ? goals.join(', ') : 'no minimums') + ' · ' + { priority: 'priority order', total: 'highest total', balanced: 'balanced' }[s.objective];
  }
  function barHtml(s){
    const r = O.run, stale = O.result && O.resultSig && O.resultSig !== sig(s);
    const notes = B().requestNotes(s, { modTable: O.modTable, items: O.items });
    const n = O.items.filter(it => it.cls === s.cls).length;
    return '<div class="op-bar" id="opBar"><div class="op-bar-a"><button class="primary" type="button" id="opGo"' + (r ? ' disabled' : '') + '>' + (r ? 'Optimizing...' : 'Optimize') + '</button>' +
      '<button class="ghost" type="button" id="opCancel"' + (r ? '' : ' disabled') + '>Cancel</button><span class="op-sum" id="opSum">' + esc(summary(s)) + '</span></div>' +
      (r ? '<div class="op-prog"><progress id="opProg" max="100" value="' + Math.round(r.frac * 100) + '" aria-label="Search progress"></progress><span id="opTime">0.0 s</span><span class="dim-lbl" id="opWork">starting</span></div>' : '') +
      '<div class="dim-lbl op-meta">' + n + ' ' + CLS[s.cls] + ' armor pieces in the read of ' + new Date(O.itemsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + (O.loading ? ' · <span id="opLoad">' + esc(O.loading) + '</span>' : '') + (stale ? ' · <b class="op-warn">Settings changed since these results: press Optimize to update them</b>' : '') +
        (O.result && O.resultAt && O.itemsAt > O.resultAt ? ' · <b class="op-warn">Inventory read again since these results</b>' : '') + '</div>' +
      (notes.length ? '<ul class="li-list op-notes">' + notes.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') + '</div>';
  }
  const STATUS_W = { ready: ['Ready', 'Everything is known and current: equip it as is'], actionable: ['Needs changes', 'You own everything: it needs mods or a tuning change you can make'], theoretical: ['Theoretical', 'Needs upgrades you have not made, or something could not be read'] };
  function statusLine(r){
    if (!r) return '';
    const w = r.work || {};
    const word = { optimal: 'Exact: these are the best sets for your settings', 'best-found': 'Approximate: a time or size limit was hit, so better sets may exist', infeasible: 'No set of your armor meets these settings', incomplete: 'Stopped by a limit before any set was found', invalid: 'These settings cannot be searched', cancelled: 'Cancelled: nothing shown', error: 'The search failed' }[r.status] || r.status;
    const metr = w.nodes != null ? [fmt(w.represented) + ' combinations covered', fmt(w.nodes) + ' branches checked', fmt(w.evaluated) + ' sets evaluated', ((w.ms != null ? w.ms : O.resultMs || 0) / 1000).toFixed(2) + ' s', (w.workers || 1) + ' worker' + ((w.workers || 1) === 1 ? '' : 's')].join(' · ') : '';
    const dropped = r.dropped ? Object.entries(r.dropped).map(([k, n]) => n + ' ' + k).join(', ') : '';
    return '<div class="op-status st-' + esc(r.status) + '" id="opStatus" role="status"><b>' + esc(word) + '</b>' + (r.cached ? ' <span class="dim-lbl">(same settings and read: from memory)</span>' : '') +
      (r.sets && r.sets.length ? '<div class="dim-lbl">' + r.sets.length + ' result' + (r.sets.length === 1 ? '' : 's') + ' shown (the best ' + r.sets.length + '; sets with the same stats and exotic are grouped). ' + esc(metr) + '</div>' : metr ? '<div class="dim-lbl">' + esc(metr) + '</div>' : '') +
      (dropped ? '<div class="dim-lbl">Left out by your filters: ' + esc(dropped) + '</div>' : '') +
      (r.errors && r.errors.length ? '<ul class="li-list warn">' + r.errors.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul>' : '') +
      ((r.warnings || []).length ? '<ul class="li-list warn">' + r.warnings.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul>' : '') + '</div>';
  }
  function eqRow(s){
    const c = charOf(s.cls), e = c && O.equippedSets[c.id];
    if (!c) return '';
    if (!e || !e.ok) return '<div class="op-eq dim-lbl">Equipped now (' + esc(c.name) + '): ' + esc(e ? e.reason : 'not read') + '</div>';
    return '<div class="op-eq" id="opEq"><span class="op-eq-l">Equipped now · ' + esc(c.name) + '</span><span class="op-stl">' + STATS.map(x => '<span><i>' + x + '</i> <b>' + e.stats[x].total + '</b></span>').join('') + '<span><i>Total</i> <b>' + e.total + '</b></span></span>' +
      '<span class="dim-lbl">Calculated with the optimizer rules from this read (armor, plugged mods, fragments). Bungie\'s own character stats may differ by effects not modelled.</span></div>';
  }
  // the source build's own stats, apart from what the character has equipped now
  function baseRow(){
    const f = O.from; if (!f) return '';
    const r = baseEval();
    const keep = (f.build.items || []).filter(x => L.WEAPON_SLOTS.includes(x.slot)).length + (f.build.subclass && f.build.subclass.hash ? 1 : 0);
    const head = '<span class="op-eq-l">This build · ' + esc(f.name) + (f.form === 'template' ? ' (template, resolved to your copies)' : ' · revision ' + f.rev) + '</span>';
    const body = !O.items ? '<span class="dim-lbl">Stats once your armor is read.</span>' : !r || r.fail ? '<span class="dim-lbl">Stats not calculated: ' + esc((r && r.reason) || 'no armor') + '.</span>' :
      '<span class="op-stl">' + STATS.map(x => '<span><i>' + x + '</i> <b>' + r.stats[x].total + '</b></span>').join('') + '<span><i>Total</i> <b>' + r.total + '</b></span></span>';
    return '<div class="op-eq op-base" id="opBase">' + head + body + '<span class="dim-lbl">' + (r && !r.fail ? 'Results are compared with this build.' : 'Results are compared with what is equipped until the stats of this build can be calculated.') + ' Saving or applying a result keeps its ' + (keep ? 'weapons and subclass' : 'other slots') + ' as they are' + (f.form === 'template' ? '; the template itself never changes' : '') + '.</span></div>';
  }
  function setRow(set, s, eqS, o){
    o = o || {};
    const k = o.key || 'r' + set.rank, open = !!O.open[k];
    const be = baseOk();
    const d = be ? B().compare({ stats: be.stats }, set) : eqS ? B().compare({ stats: eqS }, set) : null;
    const en = B().energyLeft(set, B().toRequest(s, { modDefs: O.modDefs }).requiredMods);
    const total = STATS.reduce((a, x) => a + set.stats[x].total, 0);
    const [sw, stip] = STATUS_W[set.status] || [set.status, ''];
    const tiles = set.items.map(x => { const r = rec(x.id);
      const t = r ? tile(r, x.slot, { label: SLOTW[x.slot] }) : tile({ id: x.id, hash: x.hash, name: x.name, rar: x.exotic ? 6 : 5, tier: x.tier, power: x.power }, x.slot);
      return '<span class="op-piece">' + t + (x.tuningChange ? '<span class="op-tag" title="Change its tuning">tune</span>' : '') + ((x.assumes || []).length ? '<span class="op-tag warn" title="' + esc(x.assumes.join(', ')) + '">MW</span>' : '') +
        (o.noActs ? '' : '<span class="op-pa"><button class="ghost" type="button" data-oppin="' + esc(x.id) + '" title="Pin this piece" aria-label="Pin ' + esc(x.name) + '"' + (s.pinned.includes(x.id) ? ' disabled' : '') + '>📌</button><button class="ghost" type="button" data-opex="' + esc(x.id) + '" title="Exclude this piece" aria-label="Exclude ' + esc(x.name) + '">⦸</button></span>') + '</span>'; }).join('');
    const stl = STATS.map(x => { const st = set.stats[x], short = !st.ignored && st.min && st.total < st.min;
      return '<span class="' + (st.ignored ? 'ign' : short ? 'short' : '') + '" title="' + esc(x + ': ' + st.total + (st.wasted ? ', ' + st.wasted + ' wasted' : '') + (st.min ? ', your minimum ' + st.min : '')) + '"><i>' + x + '</i> <b>' + st.total + '</b>' + (d ? diffHtml(d[x].diff) : '') + (st.wasted ? '<span class="op-w">−' + st.wasted + '</span>' : '') + '</span>'; }).join('') +
      '<span><i>Total</i> <b>' + total + '</b>' + (d ? diffHtml(d.Total.diff) : '') + '</span>';
    const exo = set.items.find(x => x.exotic), setsHere = {};
    for (const x of set.items){ const it = itemOf(x.id); if (it && it.setName) setsHere[it.setName] = (setsHere[it.setName] || 0) + 1; }
    const facts = [exo ? 'Exotic: ' + (exo.name || exo.hash) : 'No exotic'].concat(Object.entries(setsHere).filter(([, n]) => n >= 2).map(([nm, n]) => nm + ' ' + n + 'pc' + (n >= 4 ? ' (2 and 4 piece bonuses)' : ' (2 piece bonus)')),
      [(set.autoMods.length ? set.autoMods.length + ' stat mod' + (set.autoMods.length === 1 ? '' : 's') + ' · ' + set.autoEnergy + ' energy' : 'No stat mods needed'), 'Power ' + B().avgPower(set), (set.alternatives || []).length ? (set.alternatives.length + ' equivalent set' + (set.alternatives.length === 1 ? '' : 's')) : '']).filter(Boolean);
    return '<article class="op-set' + (open ? ' open' : '') + (o.closest ? ' closest' : '') + '" data-opset="' + esc(k) + '"><div class="op-set-h"><span class="op-rank">' + (o.closest ? '≈' : '#' + set.rank) + '</span><span class="st st-' + (set.status === 'ready' ? 'exact' : set.status === 'actionable' ? 'differs' : 'missing') + '" title="' + esc(stip) + '">' + esc(o.closest ? 'Short of your minimums' : sw) + '</span>' +
      '<span class="op-stl">' + stl + '</span><span class="spacer"></span><div class="lo-acts">' +
      '<button class="ghost" type="button" data-opmore="' + esc(k) + '" aria-expanded="' + open + '">' + (open ? 'Hide breakdown' : 'Breakdown') + '</button>' +
      (o.noActs ? '' : '<label class="dim-lbl op-cmpl"><input type="checkbox" data-opcmp="' + set.rank + '"' + (O.cmp.includes(set.rank) ? ' checked' : '') + '> Compare</label>' +
        (O.from ? '<button class="ghost" type="button" data-opcmpb="' + set.rank + '" title="Compare with ' + esc(O.from.name) + '">Compare loadout</button>' : '') +
        (O.from && O.from.form !== 'template' ? '<button class="ghost" type="button" data-opupd="' + set.rank + '" title="Put this armor into revision ' + O.from.rev + ' of ' + esc(O.from.name) + ' (asks first)">Update loadout</button>' : '') +
        '<button class="ghost" type="button" data-opsave="' + set.rank + '">' + (O.from ? 'Save as new' : 'Save as build') + '</button><button class="ghost" type="button" data-opapply="' + set.rank + '" title="Review the moves, equips and mods, then confirm (nothing is sent before that)">Apply</button><button class="ghost" type="button" data-opexp="' + set.rank + '">Export</button>') + '</div></div>' +
      '<div class="op-gear">' + tiles + '</div><div class="lo-chips">' + facts.map(f => '<span class="lo-chip">' + esc(f) + '</span>').join('') + (set.why.length ? '<span class="lo-chip warn" title="' + esc(set.why.join('; ')) + '">' + esc(set.why[0]) + '</span>' : '') + '</div>' +
      (open ? breakdownHtml(set, en) : '') + '</article>';
  }
  function breakdownHtml(set, en){
    const row = (x, st) => '<tr><th scope="row">' + x + '</th><td>' + st.armor + '</td><td>' + (st.requiredMods || '') + '</td><td>' + (st.modifiers || '') + '</td><td>' + (st.conditional ? st.conditional + (st.ignored ? '' : '') : '') + '</td><td>' + (st.autoMods ? '+' + st.autoMods : '') + '</td><td><b>' + st.total + '</b></td><td>' + (st.wasted || '') + '</td><td>' + (st.ignored ? 'ignored' : (st.min || 0) + ' to ' + st.max) + '</td></tr>';
    const mods = set.placement.map(p => { const m = O.modDefs[p.hash] || (set.autoMods.find(a => a.hash === p.hash) || {}); const nm = (O.modDefs[p.hash] && O.modDefs[p.hash].name) || (m.stat ? '+' + m.value + ' ' + m.stat : 'Mod ' + p.hash); return SLOTW[p.slot] + ': ' + nm; });
    return '<div class="op-bd"><div class="op-tw"><table class="op-tbl"><caption class="dim-lbl">Stat breakdown (Armor 3.0 rules ' + esc(MR().RULES.version) + ', engine ' + esc(AO().VERSION) + ')</caption><thead><tr><th>Stat</th><th>Armor</th><th>Mods asked</th><th>Subclass</th><th>Conditional</th><th>Stat mods</th><th>Final</th><th>Wasted</th><th>Your range</th></tr></thead><tbody>' +
      STATS.map(x => row(x, set.stats[x])).join('') + '</tbody></table></div>' +
      '<div class="op-tw"><table class="op-tbl"><thead><tr><th>Piece</th><th>Tier</th><th>Power</th><th>Energy used / cap</th><th>Tuning</th><th>Assumes</th></tr></thead><tbody>' +
      set.items.map(x => { const e = en.find(y => y.id === x.id) || {}; return '<tr><th scope="row">' + esc(SLOTW[x.slot] + ': ' + (x.name || x.hash)) + '</th><td>' + (x.tier || '–') + '</td><td>' + (x.power || '–') + '</td><td>' + (e.cap == null ? 'unknown' : e.used + ' / ' + e.cap + ' (' + e.left + ' left)') + '</td><td>' + (x.tuning ? (x.tuningChange ? 'change to ' : '') + esc(tuneName(x.tuning)) : x.tuningChange ? 'remove' : '–') + '</td><td>' + esc((x.assumes || []).join(', ') || '–') + '</td></tr>'; }).join('') + '</tbody></table></div>' +
      (mods.length ? '<div class="dim-lbl">Mod placement: ' + esc(mods.join(' · ')) + '</div>' : '') +
      (set.why.length ? '<div class="dim-lbl">Why ' + esc((STATUS_W[set.status] || [set.status])[0].toLowerCase()) + ': ' + esc(set.why.join('; ')) + '</div>' : '<div class="dim-lbl">Why it ranks here: ' + esc(rankWhy(set)) + '</div>') + '</div>';
  }
  const tuneName = h => ((O.full[h] || {}).displayProperties || {}).name || 'Tuning ' + h;
  function rankWhy(set){
    const s = settings(), top = s.order.filter(x => !s.stats[x].ignore).slice(0, 2);
    return { priority: 'priority order, first ' + top.map(x => x + ' ' + set.stats[x].scored).join(' then '), total: 'highest total up to your maximums', balanced: 'its lowest stat is the highest' }[set.score.objective] + '; ties go to fewer assumed upgrades, less mod energy, more stat points, then higher power';
  }
  function cmpHtml(s, sets, eqS){
    const pick = O.cmp.map(r => sets.find(x => x.rank === r)).filter(Boolean);
    if (!pick.length) return '';
    const be = baseOk();
    const a = pick.length === 2 ? pick[0] : be ? { stats: be.stats, label: 'This build', items: Object.entries(O.from.base.ids).filter(([sl]) => ASLOTS.includes(sl)).map(([slot, id]) => ({ slot, id })) } : eqS ? { stats: eqS, label: 'Equipped now' } : null, b = pick.length === 2 ? pick[1] : pick[0];
    if (!a) return '';
    const d = B().compare(a, b), la = a.label || '#' + a.rank, lb = '#' + b.rank;
    const changed = a.items ? b.items.filter(x => !a.items.some(y => y.id === x.id)).map(x => SLOTW[x.slot]) : null;
    return '<div class="op-cmp" id="opCmp"><b>Compare ' + esc(la) + ' and ' + esc(lb) + '</b><div class="op-tw"><table class="op-tbl"><thead><tr><th></th>' + STATS.concat('Total').map(x => '<th>' + x + '</th>').join('') + '</tr></thead><tbody>' +
      '<tr><th scope="row">' + esc(la) + '</th>' + STATS.concat('Total').map(x => '<td>' + fmt(d[x].a) + '</td>').join('') + '</tr><tr><th scope="row">' + esc(lb) + '</th>' + STATS.concat('Total').map(x => '<td>' + fmt(d[x].b) + ' ' + diffHtml(d[x].diff) + '</td>').join('') + '</tr></tbody></table></div>' +
      (changed ? '<div class="dim-lbl">Different pieces: ' + esc(changed.join(', ') || 'none') + '</div>' : '<div class="dim-lbl">Pick a second result to compare two results; with one, it is compared with your equipped armor.</div>') + '</div>';
  }
  function resultsHtml(s){
    const r = O.result;
    const c = charOf(s.cls), e = c && O.equippedSets[c.id], eqS = e && e.ok ? e.stats : null;
    let h = eqRow(s) + baseRow();
    if (!r) return h + (O.run ? '' : '<div class="lo-empty">Set your goals on the left and press <b>Optimize</b>. Nothing runs while you type.</div>');
    h += statusLine(r);
    if (r.sets && r.sets.length){
      const be = baseOk();
      const all = B().sortSets(r.sets, s.sort, e && e.ids);
      const sorted = be && O.improvedOnly ? all.filter(x => improved(x, be, s)) : all;
      h += '<div class="op-tools"><label class="op-f">Sort ' + sel('opSort', [['objective', 'By your ranking'], ['power', 'Highest power'], ['changes', 'Fewest changes from equipped'], ['energy', 'Least mod energy']], s.sort, 'Sort results') + '</label>' +
        '<label class="dim-lbl"><input type="checkbox" id="opWithGear"' + (O.withGear ? ' checked' : '') + '> Save with ' + esc(c ? c.name : 'the character') + '\'s equipped weapons and subclass</label>' +
        (s.sort !== 'objective' ? '<span class="dim-lbl">Reorders the same ' + r.sets.length + ' results; # is the rank by your settings.</span>' : '') +
        (be ? '<label class="dim-lbl" title="Improved: no stat you did not ignore is lower than the build\'s, and at least one is higher"><input type="checkbox" id="opImproved"' + (O.improvedOnly ? ' checked' : '') + '> Show only improved builds (' + all.filter(x => improved(x, be, s)).length + ' of ' + all.length + ')</label>' : '') +
        '<span class="dim-lbl">Differences are against ' + (be ? 'this build' : 'what is equipped') + '.</span></div>';
      if (be && O.improvedOnly && !sorted.length) h += '<div class="lo-empty">No result beats the build on every stat you did not ignore. Untick the filter to see them all.</div>';
      h += cmpHtml(s, r.sets, eqS);
      h += sorted.slice(0, O.page).map(x => setRow(x, s, eqS)).join('');
      if (sorted.length > O.page) h += '<button class="ghost op-more" type="button" id="opMore">Show ' + Math.min(PAGE, sorted.length - O.page) + ' more (' + (sorted.length - O.page) + ' left)</button>';
      return h;
    }
    if (r.status === 'infeasible' || r.status === 'incomplete'){
      h += (r.why && r.why.length ? '<ul class="li-list warn op-why">' + r.why.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul>' : '');
      const att = r.bestAttainable || {};
      h += '<div class="op-tw"><table class="op-tbl"><caption class="dim-lbl">' + esc(r.bestAttainableNote || '') + '</caption><thead><tr><th></th>' + STATS.map(x => '<th>' + x + '</th>').join('') + '</tr></thead><tbody><tr><th scope="row">Armor alone</th>' + STATS.map(x => '<td>' + (att[x] ? att[x].armor : '–') + '</td>').join('') + '</tr><tr><th scope="row">With stat mods</th>' + STATS.map(x => '<td>' + (att[x] ? att[x].withMods : '–') + '</td>').join('') + '</tr><tr><th scope="row">Your minimum</th>' + STATS.map(x => '<td>' + (s.stats[x].ignore ? 'ignored' : s.stats[x].min) + '</td>').join('') + '</tr></tbody></table></div>';
      if (O.sugg.length) h += '<div class="op-sugg" id="opSugg"><b>What you could change</b> <span class="dim-lbl">Nothing changes until you pick one. Then press Optimize, or use Apply and optimize.</span><ol>' + O.sugg.map(g => '<li>' + esc(g.text) + (g.patch ? ' <button class="ghost" type="button" data-opsug="' + esc(g.id) + '">Apply</button><button class="ghost" type="button" data-opsugrun="' + esc(g.id) + '">Apply and optimize</button>' : '') + '</li>').join('') + '</ol></div>';
      if (r.closest && r.closest.sets && r.closest.sets.length) h += '<div class="dim-lbl op-closest">' + esc(r.closest.note) + ' They are not valid for your minimums and cannot be saved from here.</div>' + r.closest.sets.map(x => setRow(x, s, eqS, { closest: true, noActs: true, key: 'c' + x.rank })).join('');
    }
    return h;
  }

  /* ---------- events ---------- */
  const sets = () => (O.result && O.result.sets) || [];
  const setByRank = r => sets().find(x => x.rank === +r);
  function saveResult(rank){
    const set = setByRank(rank); if (!set) return;
    const s = settings(), c = charOf(s.cls);
    const ctx = { manifest: state.manVer, account: state.acct ? { membershipType: state.acct.membershipType, membershipId: String(state.acct.membershipId) } : null, sockets: state.snap.sockets, readAt: O.itemsAt };
    if (O.from && !O.withGear) Object.assign(ctx, keepFrom(O.from), { name: (O.from.name + ' (optimized)').slice(0, 80) });
    else if (O.withGear && c){
      const eq = state.snap.equipped[c.id] || {};
      ctx.extra = L.WEAPON_SLOTS.filter(sl => eq[sl]).map(sl => { const r = rec(eq[sl]); return { slot: sl, hash: r.hash, id: r.id, sockets: state.snap.sockets[r.id] || null }; });
      if (eq.subclass){ const r = rec(eq.subclass); if (r) ctx.subclass = L.subclassFrom(r.hash, r.id, state.snap.sockets[r.id], h => catOf(h) || (state.plugDefs[h] || {}).c || ''); }
    }
    const lo = B().resultToBuild(set, s, ctx);
    openEditor(lo, null);
  }
  // what a result keeps from its source build: weapons and subclass (owned build: its exact copies; template: definitions
  // only, so a template never turns into exact private references without you picking them)
  function keepFrom(f){
    const tpl = f.form === 'template', b = f.build;
    const extra = (b.items || []).filter(x => !ASLOTS.includes(x.slot) && x.slot !== 'unplaced').map(x => ({ slot: x.slot, hash: x.hash, equip: x.equip !== false, id: tpl ? null : x.id, res: tpl || !x.id ? 'definition' : x.res, sockets: tpl ? null : x.sockets, plugs: x.plugs }));
    const sub = b.subclass && b.subclass.hash ? Object.assign({}, b.subclass, tpl ? { id: null } : {}) : null;
    return { extra, subclass: sub };
  }
  // Update loadout: this result's armor goes into the source build (same id, next revision), after its revision is
  // checked and you confirm. Weapons, subclass, name, notes and every other field stay. Templates are never updated.
  async function updateFromResult(rank){
    const set = setByRank(rank), f = O.from; if (!set || !f) return;
    if (f.form === 'template'){ setStatus('An imported template is never changed from here. Use Save as new.', true); return; }
    if (owner() !== state.owner){ setStatus('The signed-in account changed. Nothing was saved.', true); return; }
    const b = (state.builds || []).find(x => x.id === f.id);
    if (!b){ setStatus('That build is gone. Use Save as new.', true); return; }
    if (b.rev !== f.rev){ setStatus('"' + b.name + '" changed since you opened it (now revision ' + b.rev + '). Nothing was saved. Open it in the optimizer again.', true); return; }
    const old = {}; for (const x of b.items) if (ASLOTS.includes(x.slot) && x.equip !== false) old[x.slot] = x;
    const lines = set.items.map(x => (SLOTW[x.slot] || x.slot) + ': ' + (old[x.slot] && old[x.slot].id === x.id ? 'unchanged' : ((rec(old[x.slot] && old[x.slot].id) || {}).name || 'none') + ' to ' + (x.name || 'piece')));
    if (!confirm('Update "' + b.name + '" (revision ' + b.rev + ') with result #' + set.rank + '?\n\n' + lines.join('\n') + '\n\nWeapons, subclass, name and notes stay. Nothing changes in game.')) return;
    try {
      const s = settings(), nb = L.normalize(b);
      const sock = state.snap.sockets || {};
      nb.items = nb.items.filter(x => !(ASLOTS.includes(x.slot) && x.equip !== false)).concat(set.items.map(x => L.itemRef({ slot: x.slot, hash: x.hash, id: x.id, equip: true, sockets: sock[x.id] || null, cls: s.cls, plugs: B().placedPlugs(set, x.slot) }, L.FORM.OWNED)));
      nb.mods = (set.autoMods || []).map(m => m.hash).concat(s.requiredMods.slice());
      Object.assign(nb, B().buildFields(s));
      const saved = await L.store().save(state.owner, nb, { mode: 'update', baseRev: b.rev });
      O.from.rev = saved.rev; O.from.build = JSON.parse(JSON.stringify(saved)); O.from.base = baseline(saved);
      toast('Updated "' + saved.name + '" to revision ' + saved.rev); await loadBuilds(acctTicket()); draw();
    } catch (e){ setStatus(e.message, true); }
  }
  // Apply a result: the page's 05E pipeline (preflight, confirmation, read back). The result's stats are checked again first.
  function applyResult(rank){
    const set = setByRank(rank); if (!set) return;
    const s = settings(), c = charOf(s.cls);
    const keep = O.from ? keepFrom(O.from) : { extra: [], subclass: null };
    window.applyOpen({ kind: 'result', set, cls: s.cls, target: c ? c.id : '', name: O.from ? O.from.name + ' (result #' + set.rank + ')' : 'Optimizer result #' + set.rank,
      extra: keep.extra.filter(x => x.id && x.res === 'exact'), subclass: keep.subclass && keep.subclass.id ? keep.subclass : null, keptOut: keep.extra.filter(x => !(x.id && x.res === 'exact')).length });
  }
  // the result checked again against this read: same pieces, same totals, every planned mod fits (05E feasibility gate)
  function resultCheck(set){
    if (!O.items) return { ok: false, why: 'Armor stats are not read: open the optimizer again' };
    // theoretical = assumes upgrades, unread stats or energy, unconfirmed mod ownership, an old read: never applied.
    // actionable is fine when its only changes are mods (Apply inserts them); a tuning change is manual in 05E.
    if (set.status === 'theoretical') return { ok: false, why: 'This result is theoretical (' + ((set.why || [])[0] || 'assumptions') + '): it cannot be applied' };
    const tune = set.items.filter(x => x.tuningChange);
    if (tune.length) return { ok: false, why: 'This result needs a tuning change on ' + tune.map(x => x.name || SLOTW[x.slot]).join(', ') + ', which the app does not make. Change it in game, or set Tuning to Keep current, then optimize again' };
    if (set.status !== 'ready' && set.status !== 'actionable') return { ok: false, why: 'This result cannot be applied (' + set.status + ')' };
    const s = settings(), ids = {}; for (const x of set.items) ids[x.slot] = x.id;
    const mods = (set.autoMods || []).concat(B().toRequest(s, { modDefs: O.modDefs }).requiredMods || []);
    const r = B().evaluatePieces(ids, O.items, { cls: s.cls, mods, modifiers: modifiers(s), snapshot: snapOf() });
    if (!r.ok) return { ok: false, why: 'Checked again, these pieces do not form this result: ' + r.reason };
    const off = STATS.filter(x => r.stats[x].total !== set.stats[x].total);
    if (off.length) return { ok: false, why: 'Checked again, the stats differ (' + off.map(x => x + ' ' + r.stats[x].total + ' instead of ' + set.stats[x].total).join(', ') + '): optimize again' };
    return { ok: true, stats: r.stats, total: r.total };
  }
  function exportResult(rank){ const set = setByRank(rank); if (!set) return; const s = settings(); openExport(B().resultToBuild(set, s, { manifest: state.manVer, account: null, sockets: state.snap.sockets })); }
  /* The build as the comparison baseline. An owned build: its exact references. A template: each item resolved against
     your own read (LoadoutIO.resolve): the copy named in it, else the only copy you own of that item; two or more copies,
     another version or none stay unresolved (never guessed). Only used to calculate stats: nothing is saved. */
  function baseline(b){
    const out = { lo: b, unresolved: [], ids: {} };
    if (b.form !== 'template'){ for (const x of b.items) if (x.res === 'exact' && x.id) out.ids[x.slot] = x.id; else if (x.slot !== 'unplaced') out.unresolved.push(L.SLOT_LABEL[x.slot] || x.slot); return out; }
    const IO = window.LoadoutIO;
    if (!IO || !state.snap){ out.unresolved = b.items.map(x => L.SLOT_LABEL[x.slot] || x.slot); return out; }
    const m = IO.resolve({ tpl: b, ids: [] }, state.snap, state.defs || {});
    const items = b.items.map((x, i) => {
      const r = m.rows[i], id = r.status === 'exact' ? r.chosen : r.cands.length === 1 && r.status !== 'reissue' ? r.cands[0].id : null;
      if (!id) out.unresolved.push((L.SLOT_LABEL[x.slot] || x.slot) + (r.cands.length > 1 ? ' (' + r.cands.length + ' copies: pick one when you apply)' : r.status === 'reissue' ? ' (other version owned)' : ' (not owned)'));
      else out.ids[x.slot] = id;
      return { slot: x.slot, hash: x.hash, equip: x.equip !== false, id, res: id ? 'exact' : 'definition', plugs: x.plugs };
    });
    out.lo = Object.assign({}, b, { items });
    return out;
  }
  function baseEval(){ const f = O.from; if (!f || !O.items) return null; const r = evalBuild(f.base.lo); return r && r.ok ? r : r ? Object.assign({ fail: true }, r) : null; }
  const baseOk = () => { const r = baseEval(); return r && !r.fail ? r : null; };
  // improved = no stat you did not ignore is lower than the build's, and at least one is higher (a strict improvement)
  function improved(set, base, s){
    const keys = STATS.filter(x => !s.stats[x].ignore);
    return keys.every(x => set.stats[x].total >= base.stats[x].total) && keys.some(x => set.stats[x].total > base.stats[x].total);
  }
  /* Required mods of builds saved before 05E (no optimizer.requiredMods): the build's non stat mods become required,
     its stat mods are left to the automatic stat mods (every mod stays required when automatic mods are off). Mod
     definitions are read first (they may not be loaded when Optimize is pressed on Loadouts); runs again after ingest. */
  async function fromMods(){
    const f = O.from; if (!f || !f.modsPending) return;
    const hs = f.build.mods.slice();
    try { await fullDefs(hs, ''); } catch {}
    if (O.from !== f || !f.modsPending) return;
    const req = [], unk = [];
    for (const h of hs){ const m = O.modDefs[h] || (O.full[h] ? MR().modFromDef(O.full[h]) : null); if (!m || m.cost == null && !O.modDefs[h]){ unk.push(h); continue; } if (['general', 'slot', 'activity'].includes(m.kind) && (!O.s.autoMods || !(m.stats || []).length)) req.push(h); }
    if (unk.length && !O.items) return;   // wait for the armor read, then decide
    f.modsPending = false;
    const s = settings(); s.requiredMods = [...new Set(s.requiredMods.concat(req))].slice(0, 10); O.s = B().normalizeSettings(s);
    if (req.length) f.notes.push(req.length + ' mod' + (req.length === 1 ? '' : 's') + ' of the build kept as required');
    if (unk.length) f.notes.push(unk.length + ' mod' + (unk.length === 1 ? '' : 's') + ' of the build could not be read and ' + (unk.length === 1 ? 'is' : 'are') + ' not required');
    B().saveSettings(store(), owner(), O.s); draw();
  }
  function fromBuildOpen(b){
    O.s = B().fromBuild(b, settings()); O.result = null; O.cmp = []; O.page = PAGE;
    let frags = null;
    if (b.subclass && (b.subclass.fragments || []).length){ const defs = b.subclass.fragments.map(h => O.full[h]).filter(Boolean); frags = defs.length ? MR().modifiersFromPlugs(defs, { cls: b.cls }) : null; if (!frags) O.s.subclass = 'equipped'; }
    const notes = B().fromBuildNotes(b);
    // the build's own exotic armor piece when it never stored one (older builds)
    if (O.s.exotic.mode !== 'hash'){ const ex = b.items.find(x => ASLOTS.includes(x.slot) && x.equip !== false && ((state.defs || {})[x.hash] || {}).tier === 6); if (ex) O.s.exotic = { mode: 'hash', hash: ex.hash }; }
    const base = baseline(b);
    if (base.unresolved.length) notes.push('Not resolved to one of your copies: ' + base.unresolved.join(', ') + ' (left out of the build\'s stats)');
    O.from = { id: b.id, rev: b.rev, name: b.name, form: b.form, cls: b.cls, source: (b.provenance || {}).source || '', build: JSON.parse(JSON.stringify(b)), frags, notes, base,
      modsPending: !(b.optimizer && Array.isArray(b.optimizer.requiredMods)) && Array.isArray(b.mods) && b.mods.length > 0 };
    O.improvedOnly = false;
    B().saveSettings(store(), owner(), O.s);
    fromMods();
    if (location.hash !== '#optimizer') location.hash = '#optimizer'; else draw();
  }
  async function updateBuild(){
    const f = O.from; if (!f) return;
    const b = (state.builds || []).find(x => x.id === f.id);
    if (!b){ setStatus('That build is gone.', true); return; }
    if (b.rev !== f.rev){ setStatus('The build changed since you opened it (revision ' + b.rev + '). Open it in the optimizer again.', true); return; }
    if (!confirm('Write these stat goals and optimizer choices into "' + b.name + '" (revision ' + b.rev + ')? Its gear, name and notes stay as they are. Nothing changes in game.')) return;
    try { const saved = await L.store().save(state.owner, Object.assign(L.normalize(b), B().buildFields(settings(), { template: b.form === 'template' })), { mode: 'update', baseRev: b.rev });
      O.from.rev = saved.rev; toast('Updated "' + saved.name + '"'); await loadBuilds(acctTicket()); draw(); }
    catch (e){ setStatus(e.message, true); }
  }
  function saveSettingsBuild(){
    const s = settings(), lo = L.blank({ cls: s.cls, manifest: state.manVer, account: state.acct ? { membershipType: state.acct.membershipType, membershipId: String(state.acct.membershipId) } : null, name: 'Goals: ' + B().nameFor({ stats: Object.fromEntries(STATS.map(x => [x, { total: s.stats[x].min }])) }, s).replace(/^Optimized: /, '') });
    Object.assign(lo, B().buildFields(s)); lo.known.stats = 'manual';
    openEditor(lo, null);
  }
  function onClick(e){
    if (view() !== 'optimizer' && !e.target.closest('#loEditBox')) return;
    const t = e.target, q = sel => t.closest(sel);
    let x;
    if ((x = q('[data-opcls]'))){ setCls(+x.dataset.opcls); return; }
    if ((x = q('[data-opmv]'))){ const [st, d] = x.dataset.opmv.split(':'); commit(B().moveStat(settings(), st, +d)); const b = document.querySelector('[data-opmv="' + st + ':' + d + '"]'); if (b && !b.disabled) b.focus(); return; }
    if (q('#opGo')){ go(); return; }
    if (q('#opCancel')){ cancel(); return; }
    if ((x = q('[data-opmore]'))){ O.open[x.dataset.opmore] = !O.open[x.dataset.opmore]; draw(); return; }
    if ((x = q('[data-oppin]'))){ const s = settings(), id = x.dataset.oppin, it = itemOf(id); commit(Object.assign({}, s, { pinned: s.pinned.filter(p => { const o = itemOf(p); return !(o && it && o.slot === it.slot); }).concat(id), excluded: s.excluded.filter(p => p !== id) })); toast('Pinned ' + (it ? it.name : 'piece') + '. Press Optimize to search again.'); return; }
    if ((x = q('[data-opex]'))){ const s = settings(), id = x.dataset.opex; commit(Object.assign({}, s, { excluded: s.excluded.concat(id), pinned: s.pinned.filter(p => p !== id) })); return; }
    if ((x = q('[data-opunpin]'))){ const s = settings(); commit(Object.assign({}, s, { pinned: s.pinned.filter(p => p !== x.dataset.opunpin) })); return; }
    if ((x = q('[data-opunex]'))){ const s = settings(); commit(Object.assign({}, s, { excluded: s.excluded.filter(p => p !== x.dataset.opunex) })); return; }
    if ((x = q('[data-opsetdel]'))){ const s = settings(), o = Object.assign({}, s.sets); delete o[x.dataset.opsetdel]; commit(Object.assign({}, s, { sets: o })); return; }
    if ((x = q('[data-opmoddel]'))){ const s = settings(); commit(Object.assign({}, s, { requiredMods: s.requiredMods.filter(h => h !== +x.dataset.opmoddel) })); return; }
    if ((x = q('[data-oparch]'))){ const s = settings(), a = x.dataset.oparch; commit(Object.assign({}, s, { archetypes: s.archetypes.includes(a) ? s.archetypes.filter(y => y !== a) : s.archetypes.concat(a) })); return; }
    if (q('#opPickBtn')){ O.pick = !O.pick; draw(); return; }
    if (q('#opClearF')){ commit(B().clearFilters(settings())); return; }
    if (q('#opReset')){ if (!confirm('Reset every optimizer setting for ' + CLS[settings().cls] + '?')) return; O.from = null; commit(B().defaults(settings().cls)); return; }
    if (q('#opFromClear')){ O.from = null; draw(); return; }
    if (q('#opUpdBuild')){ updateBuild(); return; }
    if (q('#opSaveSet')){ saveSettingsBuild(); return; }
    if (q('#opMore')){ O.page += PAGE; draw(); return; }
    if ((x = q('[data-opsave]'))){ saveResult(x.dataset.opsave); return; }
    if ((x = q('[data-opupd]'))){ updateFromResult(x.dataset.opupd); return; }
    if ((x = q('[data-opapply]'))){ applyResult(x.dataset.opapply); return; }
    if ((x = q('[data-opcmpb]'))){ const r = +x.dataset.opcmpb; O.cmp = O.cmp.length === 1 && O.cmp[0] === r ? [] : [r]; draw(); const c = document.getElementById('opCmp'); if (c) c.scrollIntoView({ block: 'nearest' }); return; }
    if ((x = q('[data-opexp]'))){ exportResult(x.dataset.opexp); return; }
    if ((x = q('[data-opsug]')) || (x = q('[data-opsugrun]'))){ const id = x.dataset.opsug || x.dataset.opsugrun, g = O.sugg.find(y => y.id === id); if (!g) return; commit(B().applySuggestion(settings(), g)); if (x.dataset.opsugrun) go(); return; }
  }
  function onChange(e){
    if (view() !== 'optimizer') return;
    const t = e.target, s = settings(), d = t.dataset;
    const st = (k, patch) => { const o = JSON.parse(JSON.stringify(s)); Object.assign(o.stats[k], patch); o.preset = null; return o; };
    if (d.opmin || d.opmax){ const k = d.opmin || d.opmax, v = t.value === '' ? (d.opmin ? 0 : 200) : +t.value; let o = st(k, d.opmin ? { min: v } : { max: v }); if (o.stats[k].min > o.stats[k].max){ if (d.opmin) o.stats[k].max = o.stats[k].min; else o.stats[k].min = o.stats[k].max; } commit(o); return; }
    if (d.oprmin || d.oprmax){ const k = d.oprmin || d.oprmax, v = +t.value; let o = st(k, d.oprmin ? { min: v } : { max: v }); if (o.stats[k].min > o.stats[k].max){ if (d.oprmin) o.stats[k].max = v; else o.stats[k].min = v; } commit(o); return; }
    if (d.opign){ commit(st(d.opign, { ignore: t.checked })); return; }
    if (d.oploc){ const l = d.oploc; commit(Object.assign({}, s, { locations: t.checked ? s.locations.concat(l) : s.locations.filter(y => y !== l) })); return; }
    if (d.opcmp){ const r = +d.opcmp; O.cmp = t.checked ? O.cmp.filter(y => y !== r).concat(r).slice(-2) : O.cmp.filter(y => y !== r); draw(); return; }
    switch (t.id){
      case 'opPreset': commit(t.value ? B().applyPreset(s, t.value) : Object.assign({}, s, { preset: null })); return;
      case 'opObj': commit(Object.assign({}, s, { objective: t.value })); return;
      case 'opStrict': commit(Object.assign({}, s, { strict: t.checked })); return;
      case 'opExo': commit(Object.assign({}, s, { exotic: t.value.startsWith('h:') ? { mode: 'hash', hash: +t.value.slice(2) } : { mode: t.value, hash: null } })); return;
      case 'opSet': if (t.value){ const i = t.value.lastIndexOf(':'), k = t.value.slice(0, i), n = +t.value.slice(i + 1), o = Object.assign({}, s.sets, { [k]: n }); if (Object.values(o).reduce((a, b) => a + b, 0) > 5){ setStatus('Set goals add up to more than five pieces.', true); draw(); return; } commit(Object.assign({}, s, { sets: o })); } return;
      case 'opAuto': commit(Object.assign({}, s, { autoMods: t.checked })); return;
      case 'opModAdd': if (t.value) commit(Object.assign({}, s, { requiredMods: s.requiredMods.concat(+t.value) })); return;
      case 'opMw': commit(Object.assign({}, s, { upgrades: Object.assign({}, s.upgrades, { masterwork: t.value }) })); return;
      case 'opTune': commit(Object.assign({}, s, { upgrades: Object.assign({}, s.upgrades, { tuning: t.value }) })); return;
      case 'opSub': commit(Object.assign({}, s, { subclass: t.value })); return;
      case 'opCond': commit(Object.assign({}, s, { includeConditional: t.checked })); return;
      case 'opTier': commit(Object.assign({}, s, { minTier: +t.value })); return;
      case 'opPower': commit(Object.assign({}, s, { minPower: +t.value || 0 })); return;
      case 'opLegacy': commit(Object.assign({}, s, { includeLegacy: t.checked })); return;
      case 'opN': commit(Object.assign({}, s, { results: +t.value })); return;
      case 'opSort': commit(Object.assign({}, s, { sort: t.value })); return;
      case 'opWithGear': O.withGear = t.checked; return;
      case 'opImproved': O.improvedOnly = t.checked; draw(); return;
    }
  }
  // typing never runs a search: the search box and picker filter are kept as you type (saved with the settings)
  function onInput(e){
    if (view() !== 'optimizer') return;
    const t = e.target;
    if (t.id === 'opSearch'){ O.s = B().normalizeSettings(Object.assign({}, settings(), { search: t.value })); clearTimeout(saveT); saveT = setTimeout(() => { B().saveSettings(store(), owner(), O.s); const b = $('opBar'); if (b) b.outerHTML = barHtml(O.s); }, 300); return; }
    if (t.id === 'opPickQ'){ O.pickQ = t.value; draw(); return; }
    if (t.dataset.oprmin || t.dataset.oprmax){ const k = t.dataset.oprmin || t.dataset.oprmax, n = $(t.dataset.oprmin ? 'opMin' + k : 'opMax' + k); if (n) n.value = t.value; }
  }
  function onKey(e){
    if (view() !== 'optimizer') return;
    const row = e.target.closest && e.target.closest('[data-opstat]');
    if (row && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.target === row){ e.preventDefault(); const k = row.dataset.opstat; commit(B().moveStat(settings(), k, e.key === 'ArrowUp' ? -1 : 1)); const r = document.querySelector('[data-opstat="' + k + '"]'); if (r) r.focus(); }
    if (e.key === 'Enter' && e.target.closest && e.target.closest('#opCtl') && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox'){ e.target.dispatchEvent(new Event('change', { bubbles: true })); }
  }
  function onDrag(e){
    if (view() !== 'optimizer') return;
    const row = e.target.closest && e.target.closest('[data-opstat]');
    if (e.type === 'dragstart' && row){ O.drag = row.dataset.opstat; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', O.drag); } catch {} }
    else if (e.type === 'dragover' && row && O.drag){ e.preventDefault(); }
    else if (e.type === 'drop' && row && O.drag){ e.preventDefault(); const s = settings(), from = s.order.indexOf(O.drag), to = s.order.indexOf(row.dataset.opstat); if (from >= 0 && to >= 0 && from !== to){ const o = s.order.slice(); o.splice(to, 0, o.splice(from, 1)[0]); commit(Object.assign({}, s, { order: o, preset: null })); } O.drag = null; }
    else if (e.type === 'dragend') O.drag = null;
  }
  // recorded on the summary click itself (the toggle event comes a moment later, after a quick change may have redrawn
  // the panel), and from toggle events of sections still on the page (keyboard, find in page)
  document.addEventListener('click', e => { const sm = e.target.closest && e.target.closest('[data-opsec] > summary'); if (sm) O.sec[sm.parentElement.dataset.opsec] = !sm.parentElement.open; }, true);
  document.addEventListener('toggle', e => { const d = e.target; if (d && d.isConnected && d.dataset && d.dataset.opsec) O.sec[d.dataset.opsec] = d.open; }, true);
  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
  document.addEventListener('keydown', onKey);
  for (const k of ['dragstart', 'dragover', 'drop', 'dragend']) document.addEventListener(k, onDrag);
  window.addEventListener('d2rc:account', () => clear());

  // after an applied loadout: results and stat breakdowns came from the old inventory; the next read rebuilds them
  function invalidate(){ if (O.run){ try { AO().cancel('inventory changed'); } catch {} O.run = null; } O.result = null; O.cmp = []; O.items = null; O.itemsAt = 0; }
  function clear(){
    if (O.run){ try { AO().cancel('account changed'); } catch {} }
    clearInterval(timer);
    Object.assign(O, { s: null, owner: '', items: null, itemsAt: 0, read: null, plugged: {}, mods: [], modDefs: {}, modTable: null, modNote: '', frags: {}, equippedSets: {}, loading: '', loadErr: '', run: null, result: null, resultSig: '', page: PAGE, open: {}, cmp: [], from: null, pick: null, pickQ: '', sugg: [] });
  }

  /* ---------- Build Creator: a build's stats through the same engine ----------
     Planned stats of a build (its five armor pieces with the build's mods, or what is plugged when it lists none) and
     the comparison with what the build's class has equipped. No totals when a piece is missing from this read. */
  function plannedMods(lo){
    const ids = Object.values(B().armorIds(lo));
    if (Array.isArray(lo.mods)){
      const out = []; const unknown = [];
      for (const h of lo.mods){ const m = O.modDefs[h] || (O.full[h] ? MR().modFromDef(O.full[h]) : null); if (m && (m.kind === 'general' || m.kind === 'slot' || m.kind === 'activity')) out.push(m); else if (!m) unknown.push(h); }
      return { mods: out, unknown };
    }
    return { mods: ids.flatMap(id => (O.plugged && O.plugged[id]) || []), unknown: [] };
  }
  function evalBuild(lo){
    if (!O.items) return null;
    const ids = B().armorIds(lo);
    if (!Object.keys(ids).length) return { ok: false, missing: ASLOTS.slice(), reason: 'No armor in this build', none: true };
    const pm = plannedMods(lo);
    const cls = [0, 1, 2].includes(lo.cls) ? lo.cls : null, c = cls != null ? charOf(cls) : null;
    const r = B().evaluatePieces(ids, O.items, { cls, mods: pm.mods, modifiers: c ? O.frags[c.id] || [] : [], snapshot: snapOf() });
    if (pm.unknown.length && r.ok) r.why.push(pm.unknown.length + ' mod' + (pm.unknown.length === 1 ? '' : 's') + ' of the build not read');
    r.char = c;
    return r;
  }
  function slotState(lo, slot){
    const x = lo.items.find(i => i.slot === slot && i.equip !== false);
    if (!x) return { k: 'none', w: 'Not specified (left as is)' };
    const r = x.id && rec(x.id);
    if (!r) return x.id ? { k: 'missing', w: 'Missing from this read' } : { k: 'plan', w: 'Any copy (definition)' };
    return r.equipped ? { k: 'eq', w: 'Equipped now on ' + (state.snap.chars.find(c => c.id === r.charId) || {}).name } : { k: 'plan', w: 'Planned · ' + r.loc };
  }
  // the compact stat line on a build card, and the full breakdown in the editor
  function cardStats(lo){
    if (!O.items) return '';
    const r = evalBuild(lo); if (!r || r.none) return '';
    if (!r.ok) return '<div class="lo-stats"><span class="src">Planned stats: not calculated (' + esc(r.reason) + ').</span></div>';
    return '<div class="lo-stats">' + STATS.map(x => '<span>' + x + ' <b>' + r.stats[x].total + '</b></span>').join('') + '<span>Total <b>' + r.total + '</b></span><span class="src">Planned stats, calculated with the optimizer rules from this read' + (r.char ? ' (fragments equipped on ' + esc(r.char.name) + ')' : '') + (r.why.length ? '. ' + esc(r.why[0]) : '') + '.</span></div>';
  }
  function editorHtml(lo){
    if (!O.items) return '<div class="op-bd" id="leStats"><b>Stat breakdown</b> <span class="dim-lbl">Needs armor stats from Bungie (one larger read).</span> <button class="ghost" type="button" id="leReadStats">Read armor stats</button>' + (O.loading ? ' <span class="dim-lbl">' + esc(O.loading) + '</span>' : '') + '</div>';
    const r = evalBuild(lo);
    const slots = '<div class="lo-chips">' + ASLOTS.concat(L.WEAPON_SLOTS).map(sl => { const st = slotState(lo, sl); return '<span class="lo-chip' + (st.k === 'missing' ? ' warn' : st.k === 'none' ? ' src' : st.k === 'eq' ? ' prot' : '') + '" title="' + esc(st.w) + '">' + esc((SLOTW[sl] || L.SLOT_LABEL[sl]) + ': ' + (st.k === 'eq' ? 'equipped' : st.k === 'plan' ? 'planned' : st.k === 'missing' ? 'missing' : 'not specified')) + '</span>'; }).join('') + '</div>';
    if (!r || r.none) return '<div class="op-bd" id="leStats"><b>Stat breakdown</b> <span class="dim-lbl">Pick armor to see the stats it gives.</span>' + slots + '</div>';
    if (!r.ok) return '<div class="op-bd" id="leStats"><b>Stat breakdown</b> <span class="dim-lbl">Not calculated: ' + esc(r.reason) + '. No totals are shown for a piece that is not in this read.</span>' + slots + '</div>';
    const e = r.char && O.equippedSets[r.char.id], d = e && e.ok ? B().compare(e, r) : null;
    return '<div class="op-bd" id="leStats"><b>Stat breakdown</b> <span class="st st-' + (r.status === 'ready' ? 'exact' : r.status === 'actionable' ? 'differs' : 'missing') + '">' + esc((STATUS_W[r.status] || [r.status])[0]) + '</span>' + slots +
      '<div class="op-tw"><table class="op-tbl"><thead><tr><th>Stat</th><th>Armor</th><th>Mods</th><th>Subclass</th><th>Conditional</th><th>Final</th><th>Wasted</th>' + (d ? '<th>vs equipped</th>' : '') + '</tr></thead><tbody>' +
      STATS.map(x => { const st = r.stats[x]; return '<tr><th scope="row">' + x + '</th><td>' + st.armor + '</td><td>' + (st.requiredMods || '') + '</td><td>' + (st.modifiers || '') + '</td><td>' + (st.conditional || '') + '</td><td><b>' + st.total + '</b></td><td>' + (st.wasted || '') + '</td>' + (d ? '<td>' + (diffHtml(d[x].diff) || '=') + '</td>' : '') + '</tr>'; }).join('') +
      '<tr><th scope="row">Total</th><td colspan="4"></td><td><b>' + r.total + '</b></td><td></td>' + (d ? '<td>' + (diffHtml(d.Total.diff) || '=') + '</td>' : '') + '</tr></tbody></table></div>' +
      '<div class="dim-lbl">Energy: ' + esc(r.energy.map(x => SLOTW[x.slot] + ' ' + (x.cap == null ? '?' : x.used + '/' + x.cap)).join(' · ')) + (r.why.length ? '. ' + esc(r.why.join('; ')) : '') + '. Masterwork and tuning as they are now; fragments ' + (r.char ? 'equipped on ' + esc(r.char.name) : 'not counted') + '.</div></div>';
  }

  /* ---------- compare two saved builds (or one with equipped) on the Loadouts page ---------- */
  function compareHtml(list){
    if (!list.length) return '';
    const a = list[0], b = list[1] || null;
    const ea = evalBuild(a), cls = [0, 1, 2].includes(a.cls) ? a.cls : null, c = cls != null ? charOf(cls) : null;
    const eb = b ? evalBuild(b) : c ? O.equippedSets[c.id] : null;
    const lb = b ? b.name : c ? 'Equipped now (' + c.name + ')' : 'Equipped now';
    const head = '<h3>Compare <span class="dim-lbl">' + esc(a.name) + ' and ' + esc(lb) + '</span> <button class="ghost" type="button" id="loCmpClose">Close</button></h3>';
    if (!O.items) return head + '<div class="lo-empty">Stats need armor stats from Bungie. <button class="ghost" type="button" id="leReadStats">Read armor stats</button>' + (O.loading ? ' ' + esc(O.loading) : '') + '</div>';
    const cell = (r, x) => r && r.ok ? r.stats[x].total : '–';
    const d = ea && ea.ok && eb && eb.ok ? B().compare(ea, eb) : null;
    const items = sl => { const x = a.items.find(i => i.slot === sl && i.equip !== false), y = b ? b.items.find(i => i.slot === sl && i.equip !== false) : null;
      const nm = z => z ? ((z.id && rec(z.id)) || {}).name || nameOf(z.hash) || 'Item ' + z.hash : '–';
      const yn = b ? nm(y) : (c && state.snap.equipped[c.id] && state.snap.equipped[c.id][sl] ? (rec(state.snap.equipped[c.id][sl]) || {}).name : '–');
      return '<tr><th scope="row">' + esc(L.SLOT_LABEL[sl]) + '</th><td>' + esc(nm(x)) + '</td><td>' + esc(yn || '–') + '</td><td>' + ((x && y && x.id === y.id && x.hash === y.hash) || (!b && x && c && state.snap.equipped[c.id] && state.snap.equipped[c.id][sl] === x.id) ? 'same' : 'differs') + '</td></tr>'; };
    return head + '<div class="lorow"><div class="op-tw"><table class="op-tbl"><thead><tr><th></th>' + STATS.concat('Total').map(x => '<th>' + x + '</th>').join('') + '</tr></thead><tbody>' +
      '<tr><th scope="row">' + esc(a.name) + '</th>' + STATS.map(x => '<td>' + cell(ea, x) + '</td>').join('') + '<td>' + (ea && ea.ok ? ea.total : '–') + '</td></tr>' +
      '<tr><th scope="row">' + esc(lb) + '</th>' + STATS.map(x => '<td>' + cell(eb, x) + (d ? ' ' + diffHtml(d[x].diff) : '') + '</td>').join('') + '<td>' + (eb && eb.ok ? eb.total : '–') + (d ? ' ' + diffHtml(d.Total.diff) : '') + '</td></tr></tbody></table></div>' +
      [ea, eb].filter(r => r && !r.ok).map(r => '<div class="dim-lbl">Not calculated: ' + esc(r.reason) + '</div>').join('') +
      '<div class="op-tw"><table class="op-tbl"><thead><tr><th>Slot</th><th>' + esc(a.name) + '</th><th>' + esc(lb) + '</th><th></th></tr></thead><tbody>' + L.WEAPON_SLOTS.concat(L.ARMOR_SLOTS).map(items).join('') + '</tbody></table></div>' +
      '<div class="dim-lbl">Stats calculated with the optimizer rules from this read. Diffs are the second minus the first.</div></div>';
  }

  window.OptView = { opt, draw, ingest, busy, cancel, clear, fromBuildOpen, cardStats, editorHtml, compareHtml, evalBuild, settings, request, go, equippedAll, resultCheck, baseline, improved, invalidate };
})();
