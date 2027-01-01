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
    loading: '', loadErr: '', modsReady: false, again: null, lost: false, nRead: 0, run: null, result: null, resultSig: '', resultAt: 0, resultGen: 0, page: PAGE, open: {}, cmp: [], cmpWith: null, from: null, pick: null, pickQ: '', withGear: false, drag: null, sugg: [],
    autoOnce: false, resolving: null, resQ: '', saved: null, saving: false, perf: {}, setInfo: null };
  const opt = () => O;
  const owner = () => (typeof ls === 'object' && ls.get('acctOwner')) || '';
  const store = () => { try { return localStorage; } catch { return null; } };
  // the search inputs only: Auto optimize and the sort (a reorder of the same results) never make results stale
  const sig = s => { const n = B().normalizeSettings(s); delete n.autoRun; delete n.sort; return JSON.stringify(n); };
  const DEBOUNCE = 400;   // Auto optimize: one search after settings stop changing for this long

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
    if (!(o && o.noAuto)) autoSchedule();
  }
  // a class switch cancels the search in flight (its result belongs to the other class and is never adopted)
  function setCls(cls){ stopRun('class changed'); B().saveSettings(store(), owner(), settings()); O.s = B().loadSettings(store(), owner(), cls); O.result = null; O.cmp = []; O.page = PAGE; draw(); autoSchedule(); }

  const isCosmeticHash = h => { const d = state.defs && state.defs[h]; return !!(d && COSMETIC.test(d.t || '')); };
  /* Task 05J timing (owner finding F): where the time to a usable optimizer goes, kept apart from the search itself. Numbers only (ms and counts),
     read with OptPerf.report() in the console; nothing is sent anywhere. net = Bungie requests the browser made in that phase (0 = every definition came from cache). */
  const PF = window.OptPerf = window.OptPerf || (() => {
    const t = {}, c = {}, now = () => (window.performance && performance.now ? performance.now() : Date.now());
    const net = () => { try { return performance.getEntriesByType('resource').filter(e => /bungie\.net/.test(e.name)).length; } catch { return 0; } };
    const add = (k, n) => { c[k] = (c[k] || 0) + (n == null ? 1 : n); };
    const acc = (k, ms) => { t[k] = Math.round(((t[k] || 0) + ms)); };
    return { t, c, now, net, add, acc, span(k, ms){ t[k] = Math.round(ms); }, mark(k){ if (!(('at_' + k) in t)) t['at_' + k] = Math.round(now()); },
      report(){ const o = Object.assign({}, t, c); o.cacheWarm = !!(c.defsWanted != null && !c.defsNet); return o; } };
  })();
  // armor definitions come from saved ones or the lean plug table (core.js plugDefs, issue 230); without it they are one
  // request each, 120 a minute, and a refused one is waited for and said so. The count shown only rises.
  const waits = alive => ({ alive,
    got: () => { O.nRead++; O.loading = 'Reading armor data (' + O.nRead + ' definitions read)...'; drawStatus(); },
    table: read => { if (alive && !alive()) return; O.loading = 'Getting Destiny game data (once per game update): ' + Math.round(read / 1048576) + ' MB read...'; drawStatus(); },
    onWait: s => { O.loading = 'Bungie data is busy (' + O.nRead + ' definitions read). The armor reading goes on by itself in ' + (s > 10 ? Math.ceil(s / 10) * 10 : s) + ' s.'; drawStatus(); } });
  let reading = 0;   // the latest inventory read's ingest: an older one stops waiting
  async function fullDefs(hashes, label, patient){
    const _t0 = PF.now(), _n0 = PF.net();
    try { return await fullDefs0(hashes, label, patient); } finally { PF.acc('defsMs', PF.now() - _t0); PF.add('defsNet', PF.net() - _n0); }
  }
  async function fullDefs0(hashes, label, patient){
    const want = [...new Set(hashes)].filter(h => h && !O.full[h]);
    PF.add('defsWanted', want.length);
    const real = [];
    for (const h of want){ if (isCosmeticHash(h)) O.full[h] = { hash: h, plug: { plugCategoryIdentifier: 'shader' }, displayProperties: { name: (state.defs[h] || {}).n || '' } }; else real.push(h); }
    if (!real.length) return;
    if (label){ O.loading = label + '...'; drawStatus(); }
    // only the inventory read says it is waiting (its message is cleared when it ends); other callers wait silently
    const t = patient ? null : acctTicket();
    const got = await plugDefs(real, patient || { alive: () => ticketLive(t) });
    for (const h in got.defs) if (got.defs[h]) O.full[h] = Object.assign({ hash: +h }, got.defs[h]);
    if (got.lost && patient) O.lost = true;
  }
  const catOf = h => (((O.full[h] || {}).plug || {}).plugCategoryIdentifier) || '';
  // p: the page's profile answer with 304 and 310; t: its account ticket
  async function ingest(p, snap, t){
    const _ti = PF.now();
    if (!p || !p.itemComponents || !p.itemComponents.stats){ O.items = null; return; }
    O.loading = 'Reading armor plug definitions...'; O.loadErr = ''; O.lost = false; if (!O.nRead || O.modsReady) O.nRead = 0; drawStatus();
    O.again = () => ingest(p, snap, t);   // the Try again button
    const mine = ++reading, patient = waits(() => mine === reading && ticketLive(t));
    try {
      const ic = p.itemComponents, so = (ic.sockets || {}).data || {}, rp = (ic.reusablePlugs || {}).data || {};
      const armor = Object.values(snap.items).filter(r => r.it === 2 && ASLOTS.includes(r.slot));
      const pass1 = []; for (const r of armor) for (const s of ((so[r.id] || {}).sockets || [])) if (s && s.plugHash) pass1.push(s.plugHash);
      for (const c of snap.chars){ const sid = (snap.equipped[c.id] || {}).subclass; for (const h of (sid && snap.sockets[sid]) || []) if (h) pass1.push(h); }
      await fullDefs(pass1, 'Reading armor plug definitions', patient);
      if (!ticketLive(t)) return;
      const pass2 = [];
      for (const r of armor) ((so[r.id] || {}).sockets || []).forEach((s, i) => { if (s && /tuning/i.test(catOf(s.plugHash))) for (const x of (((rp[r.id] || {}).plugs || {})[i] || [])) pass2.push(x.plugItemHash); });
      await fullDefs(pass2, 'Reading tuning options', patient);
      if (!ticketLive(t)) return;
      const inLo = id => WeaponEval.inLoadout(state.loadouts, id) === true;
      O.items = AO().fromProfile(p, { defs: state.defs, plugDefs: O.full, setOf: h => state.sets[h] ? { hash: state.sets[h], name: state.sets[h] } : null, inLoadout: inLo });
      PF.span('ingestMs', PF.now() - _ti); PF.mark('itemsReady');
      O.itemsAt = snap.at; O.read = { at: snap.at, minted: snap.minted, manifest: snap.manifest };
      // plugged armor mods per piece (they are part of what the piece shows now: used for equipped and build stats)
      O.plugged = {};
      for (const r of armor) O.plugged[r.id] = ((so[r.id] || {}).sockets || []).map(s => s && s.plugHash && MR().modFromDef(O.full[s.plugHash])).filter(m => m && (m.kind === 'general' || m.kind === 'slot' || m.kind === 'activity') && !B().isEmptyMod(m));
      // fragments per character (equipped subclass), counted only for that class
      O.frags = {};
      for (const c of snap.chars){ const sid = (snap.equipped[c.id] || {}).subclass, hs = (sid && snap.sockets[sid]) || [];
        O.frags[c.id] = MR().modifiersFromPlugs(hs.filter(h => /fragments?$/i.test(catOf(h))).map(h => O.full[h]).filter(Boolean), { cls: c.cls }); }
      O.loading = 'Reading your armor mods...'; drawStatus();
      await discoverMods(p, armor, patient);
      if (!ticketLive(t)) return;
      // a search without every stat mod would answer with less than you can build: none until all are read
      if (O.lost) throw new Error('Some armor or mod definitions could not be read');
      O.modsReady = true;
      O.loading = ''; equippedAll(); draw();
      if (O.from && O.from.modsPending) fromMods();
      maybeAuto();
      // a re-read that changed nothing the search uses (the timed refresh): the results stay current, no new search
      if (O.result && O.resultAt !== O.itemsAt && O.resultFp && O.resultFp === itemsFp()) O.resultAt = O.itemsAt;
      // results from an older read: Auto optimize searches again (debounced); manual mode keeps them marked
      // "Inventory read again" and resultCheck refuses to apply them
      if (O.result && O.resultAt !== O.itemsAt && settings().autoRun) autoSchedule();
    } catch (e){ if (e.gone || mine !== reading) return; O.loading = ''; O.loadErr = e.message; O.modsReady = false; draw(); }
  }
  /* The stat and slot mods you own: the armor's mod sockets name their plug set (item definition socket entries whose
     default plug is a general or slot mod socket), and component 305's plug sets list what this account has. */
  async function discoverMods(p, armor, patient){
    const byHash = {}; for (const r of armor) if (!byHash[r.slot]) byHash[r.slot] = r.hash;
    const defs = await entMany('DestinyInventoryItemDefinition', Object.values(byHash), patient);
    const miss = entFailed(defs); if (miss && miss.lost) O.lost = true;   // without them the mod list would be short or empty
    const sets = new Set(), init = [];
    for (const h in defs){ for (const e of (((defs[h] || {}).sockets || {}).socketEntries || [])) if (e && e.singleInitialItemHash) init.push(e.singleInitialItemHash); }
    await fullDefs(init, '', patient);
    for (const h in defs) for (const e of (((defs[h] || {}).sockets || {}).socketEntries || [])){
      const c = catOf(e.singleInitialItemHash);
      if (/^enhancements\.v2_(general|head|arms|chest|legs|class_item)/i.test(c)){ const ps = e.reusablePlugSetHash || e.randomizedPlugSetHash; if (ps) sets.add(ps); }
    }
    const lists = [], owned = new Set();
    const add = src => { for (const ps of sets) for (const x of ((src || {})[ps] || [])){ lists.push(x.plugItemHash); if (x.canInsert !== false && x.enabled !== false) owned.add(x.plugItemHash); } };
    add((((p.profilePlugSets || {}).data) || {}).plugs);
    for (const cid in (((p.characterPlugSets || {}).data) || {})) add((p.characterPlugSets.data[cid] || {}).plugs);
    if (!sets.size || !lists.length){ O.mods = []; O.modDefs = {}; O.modTable = null; O.modNote = !sets.size ? 'Armor mod sockets not found in the item definitions' : 'Bungie sent no unlocked mod list (plug sets) on this read'; return; }
    await fullDefs(lists.slice(0, 400), 'Reading armor mod definitions', patient);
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
  let gen = 0, autoT = 0;
  async function go(o){
    const s = settings();
    clearTimeout(autoT);
    if (!O.items){ if (!(o && o.auto)) setStatus('Armor stats are not read yet.', true); return; }
    if (!O.modsReady){ if (!(o && o.auto)) setStatus(O.loadErr ? 'Your stat mods could not all be read. Use Try again first.' : 'Still reading your stat mods.', true); return; }
    const req = request(s), mine = { started: Date.now(), frac: 0, nodes: 0, workers: 0, auto: !!(o && o.auto) }, own = owner(), cls = s.cls, sg = sig(s), at = O.itemsAt, fp = itemsFp(), ch = charKey(cls);
    O.run = mine; O.autoWait = false; O.result = null; O.cmp = []; O.open = {}; O.page = PAGE; O.sugg = []; O.saved = null; draw();
    clearInterval(timer); timer = setInterval(drawProgress, 100);
    let r;
    const _tr = PF.now();
    try { r = await AO().run(req, { onProgress: p => { if (O.run !== mine) return; mine.frac = p.fraction; mine.nodes = p.nodes; mine.workers = p.workers; } }); }
    catch (e){ r = { status: 'error', errors: [e.message], sets: [] }; }
    if (O.run !== mine) return;   // replaced by a newer run or cancelled: dropped (the newer run owns the timer)
    clearInterval(timer); O.run = null;
    if (own !== owner() || settings().cls !== cls){ draw(); return; }   // another account or class: dropped
    if (charKey(cls) !== ch){ draw(); autoSchedule(); return; }        // another character of the same class (05G): dropped
    O.result = r; O.resultSig = sg; O.resultAt = at; O.resultFp = fp; O.resultReq = { cls }; O.resultChar = ch; O.resultGen = ++gen;
    for (const x of r.sets || []) x.gen = O.resultGen;   // resultCheck refuses a set from an older search
    O.sugg = r.status === 'infeasible' || r.status === 'incomplete' ? B().suggestions(r, s, { hasModTable: !!O.modTable }) : [];
    O.resultMs = Date.now() - mine.started;
    const _td = PF.now(); draw(); PF.span('renderMs', PF.now() - _td); PF.span('searchTotalMs', _td - _tr);
    if (r.timing) for (const k in r.timing) PF.t['search_' + k] = r.timing[k];
    if (!(('at_usable') in PF.t)){ PF.mark('usable'); try { console.info('[optimizer timing]', JSON.stringify(PF.report())); } catch {} }
  }
  // everything of a read the search and the result checks use: pieces (stats, power, energy, tuning, where), plugged
  // mods, fragments and the mod list. Equal = a new read changed nothing for these results.
  function itemsFp(){
    if (!O.items) return '';
    return JSON.stringify([O.items.map(x => [x.id, x.hash, x.base, x.power, x.tier, x.mw, x.energyCap, x.statsKnown, x.tuning && [x.tuning.current, (x.tuning.options || []).map(t => t.hash)], x.loc, x.charId, x.equipped]),
      O.plugged, O.frags, Object.keys(O.modDefs).sort(), O.modTable]);
  }
  // Clear all / Reset defaults: the search in flight is cancelled and its results dropped, the new settings are saved
  // for this account and class, then Auto optimize (if on) runs once. The source build is kept and never written.
  function resetSettings(next){
    stopRun('settings reset'); O.result = null; O.cmp = []; O.cmpWith = null; O.sugg = []; O.page = PAGE; O.autoOnce = false;
    commit(next);
    clearTimeout(saveT); B().saveSettings(store(), owner(), O.s);   // saved now, not after the 200 ms debounce
  }
  function stopRun(why){ clearTimeout(autoT); O.autoWait = false; if (!O.run) return; try { AO().cancel(why); } catch {} O.run = null; clearInterval(timer); }
  function cancel(){ if (!O.run){ clearTimeout(autoT); return; } stopRun('cancelled'); O.result = { status: 'cancelled', sets: [] }; draw(); }
  const busy = () => !!O.run;
  // ready = the armor read, mod definitions and the source build's required mods are all in: a search can start
  const ready = () => !!(O.items && O.modsReady && !O.loading && typeof auth === 'object' && auth.valid() && view() === 'optimizer' && !(O.from && O.from.modsPending));
  const fresh = () => !!(O.result && O.result.status !== 'cancelled' && O.resultSig === sig(settings()) && O.resultAt === O.itemsAt && O.resultChar === charKey(settings().cls));
  // the character whose equipped gear and fragments a search used (05G: a same class switch makes results out of date)
  function charKey(cls){ const c = charOf(cls); return c ? c.id : ''; }
  // Auto optimize: a settings change starts one search after DEBOUNCE ms (a newer change restarts the wait; a newer
  // search cancels the older one in the engine). Nothing runs in manual mode, or when the results already match.
  function autoSchedule(){
    clearTimeout(autoT);
    if (!O.s || !settings().autoRun) return;
    autoT = setTimeout(() => { if (!settings().autoRun || fresh()) return; if (ready()) go({ auto: true }); else O.autoWait = true; }, DEBOUNCE);
  }
  // one search when a build is opened from Loadouts (Optimize on its card), as soon as everything is read
  function maybeAuto(){ if (!O.autoOnce || !ready()) return; O.autoOnce = false; go({ auto: true }); }

  /* ---------- drawing ---------- */
  /* Bungie's own stat icons (DestinyStatDefinition.displayProperties.icon for the six armor stat hashes in modrules.js),
     from the definitions the page already reads with the character stats (entMany, cached). Decorative: the stat name is
     always written next to it. No icon yet, or one that fails to load (hidden, not the generic placeholder) = the name alone. */
  function statIcon(x){
    const h = MR().RULES.statHash[x], d = h && state.statDefs && state.statDefs[h], p = d && d.displayProperties && d.displayProperties.icon;
    return p ? '<img class="op-si" src="' + img(p) + '" alt="" aria-hidden="true" decoding="async" onerror="this.hidden=true">' : '';
  }
  const SL = x => statIcon(x) + x;
  const fmt = n => n == null ? '–' : Number(n).toLocaleString();
  const diffHtml = d => d == null || d === 0 ? '' : '<span class="op-d ' + (d > 0 ? 'up' : 'dn') + '">' + (d > 0 ? '+' : '') + d + '</span>';
  function rec(id){ return state.snap && state.snap.items[id] || null; }
  function itemOf(id){ return (O.items || []).find(x => x.id === id) || null; }
  function sel(id, opts, val, label, attrs){ return '<select id="' + id + '"' + (attrs || '') + ' aria-label="' + esc(label) + '">' + opts.map(([v, t]) => '<option value="' + esc(v) + '"' + (String(v) === String(val) ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select>'; }
  // a search that was due while the optimizer was not shown (or not ready) starts when it is shown again
  function kick(){
    if (O.autoOnce){ maybeAuto(); return; }
    if (O.autoWait && ready() && !O.run){ O.autoWait = false; if (settings().autoRun && !fresh()) go({ auto: true }); }
  }
  /* worker profile (05J): a device preference shown as a small radio group; changing it never starts a search */
  const WP = { eco: ['Eco', 'One worker. Gentlest on battery and heat.'], balanced: ['Balanced', 'Up to two workers, always leaving a core for the page. The default.'], turbo: ['Turbo', 'Up to four workers. Faster on a plugged in desktop, warmer and hungrier on a phone. Never all cores.'] };
  function workersHtml(){
    const cur = AO().workerProfile(), n = AO().workerCount(cur, (navigator && navigator.hardwareConcurrency) || 2, navigator && navigator.deviceMemory);
    return '<div class="op-wk" role="radiogroup" aria-label="Search speed profile"><span class="dim-lbl">Speed</span><span class="seg">' +
      AO().PROFILES.map(k => '<button type="button" role="radio" aria-checked="' + (cur === k) + '" data-opworkers="' + k + '" title="' + esc(WP[k][1]) + '">' + WP[k][0] + '</button>').join('') +
      '</span><span class="dim-lbl" id="opWkNote">' + n + ' worker' + (n === 1 ? '' : 's') + ' on this device. The same results at any speed.</span></div>';
  }
  function draw(){
    const el = $('loOptimizer'); if (!el || view() !== 'optimizer') return;
    if (O.hold){ O.drawPending = true; return; }   // a pointer holds a control: redraw on release
    if ((O.autoOnce || O.autoWait) && !O.run) setTimeout(kick, 0);
    const focus = document.activeElement && document.activeElement.id, pos = focus && document.activeElement.selectionStart;
    el.innerHTML = pageHtml();
    watchBar();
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
    if (!O.items) return head + '<div class="lo-empty"><span id="opLoad">' + esc(O.loading || (O.loadErr ? 'Could not read armor stats: ' + O.loadErr : 'Reading armor stats (one larger read: stats, sockets and tuning options)...')) + '</span>' + (O.loadErr && O.again ? ' <button class="ghost" type="button" id="opRetry">Try again</button>' : '') + '</div>';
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
    /* 05H compact row: handle, icon and name, now / reachable, Ignore, ▲ ▼ on one line; minimum field, one track with two
       thumbs (minimum and maximum, each its own native range input, so keyboard and screen readers work as before), maximum
       field on the next. Only the handle reorders. The track fill follows the thumbs locally while dragging (no redraw);
       the value is committed on release (change), as before. */
    return '<ol class="op-stats" id="opStats">' + s.order.map((x, i) => {
      const c = s.stats[x], reach = att && att[x] ? att[x].withMods : null;
      const guide = !c.ignore && reach != null && c.min > reach ? '<span class="op-guide" role="note">' + esc(x) + ' ' + c.min + ' is above the ' + reach + ' this stat reaches on its own with your filters</span>' : '';
      return '<li class="op-st' + (c.ignore ? ' off' : '') + '" data-opstat="' + x + '" tabindex="0" aria-label="' + esc(x + ', priority ' + (i + 1) + (c.ignore ? ', ignored' : ', minimum ' + c.min + ', maximum ' + c.max)) + '">' +
        '<div class="op-st-h"><span class="op-grip" data-opgrip="' + x + '" title="Drag to change the priority (or use ▲ ▼, or Alt + arrow keys)" aria-hidden="true">⋮⋮</span><b class="op-stn"><span class="op-pri">' + (i + 1) + '</span>' + SL(x) + '</b>' +
        (eq ? '<span class="op-now" title="Equipped now (calculated with the same rules)">now ' + eq[x].total + '</span>' : '') + (reach != null ? '<span class="op-now" title="Best this stat can reach on its own under your filters (not together with the others)">max ' + reach + '</span>' : '') +
        '<span class="spacer"></span><label class="op-ign" title="Ignore this stat: it is not scored and has no minimum"><input type="checkbox" data-opign="' + x + '"' + (c.ignore ? ' checked' : '') + '> Ignore</label>' +
        '<button class="ghost op-mv" type="button" data-opmv="' + x + ':-1"' + (i ? '' : ' disabled') + ' aria-label="Move ' + x + ' up">▲</button><button class="ghost op-mv" type="button" data-opmv="' + x + ':1"' + (i < 5 ? '' : ' disabled') + ' aria-label="Move ' + x + ' down">▼</button></div>' +
        (c.ignore ? '' : '<div class="op-st-r"><input type="number" min="0" max="200" step="5" inputmode="numeric" data-opmin="' + x + '" id="opMin' + x + '" value="' + c.min + '" aria-label="' + x + ' minimum value" title="Minimum">' +
          '<span class="op-range op-dual" data-opdual="' + x + '" style="--lo:' + (c.min / 2) + ';--hi:' + (c.max / 2) + '"><input type="range" min="0" max="200" step="5" id="opRMin' + x + '" data-oprmin="' + x + '" value="' + c.min + '" aria-label="' + x + ' minimum"' + (c.min >= 195 ? ' class="top"' : '') + '><input type="range" min="0" max="200" step="5" id="opRMax' + x + '" data-oprmax="' + x + '" value="' + c.max + '" aria-label="' + x + ' maximum"><span class="op-mid" aria-hidden="true">100</span></span>' +
          '<input type="number" min="0" max="200" step="5" inputmode="numeric" data-opmax="' + x + '" id="opMax' + x + '" value="' + c.max + '" aria-label="' + x + ' maximum value" title="Maximum"></div>' + guide) + '</li>';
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
  /* ---------- 05H visual controls ----------
     A segmented control is a radio group of buttons; clicking one sets the mirror select (the old native control, kept as
     the hook) and fires its change, so every setting still flows through onChange and commit exactly as before. */
  function seg(id, label, opts, val){
    return '<div class="op-f op-segf"><span class="op-lbl" id="' + id + 'L">' + esc(label) + '</span><div class="seg" role="radiogroup" aria-labelledby="' + id + 'L">' +
      opts.map(([v, t, why]) => '<button type="button" role="radio" id="sg_' + id + '_' + String(v).replace(/[^a-z0-9]/gi, '') + '" aria-checked="' + (String(v) === String(val)) + '" tabindex="' + (String(v) === String(val) ? 0 : -1) + '" data-opseg="' + id + ':' + esc(v) + '"' + (why ? ' title="' + esc(why) + '"' : '') + '>' + esc(t) + '</button>').join('') + '</div></div>';
  }
  const chipsOf = l => l.length ? '<span class="op-sumchips">' + l.map(t => '<span class="lo-chip">' + esc(t) + '</span>').join('') + '</span>' : '';
  // the active constraints, shown on the section headers even when they are folded
  function basicChips(s){
    const out = [{ optional: 'Best Available', any: 'Require an Exotic', none: 'No Exotic' }[s.exotic.mode] || exoName(s.exotic.hash)];
    if (s.exotic.perks && s.exotic.perks.length) out.push(s.exotic.perks.map(plugName).join(' + '));
    if (s.upgrades.masterwork !== 'current') out.push(s.upgrades.masterwork === 'assume' ? 'All masterworked' : 'Legendaries masterworked');
    if (s.upgrades.tuning !== 'current') out.push(s.upgrades.tuning === 'optimize' ? 'Optimize tuning' : 'No tuning');
    return out;
  }
  function advChips(s){
    const up = [], f = [];
    for (const [k, n] of Object.entries(s.sets)) up.push((k === '-1' ? 'Any set' : k) + ' ' + n + 'pc');
    if (s.requiredMods.length) up.push(s.requiredMods.length + ' required mod' + (s.requiredMods.length === 1 ? '' : 's'));
    if (s.autoMods) up.push('Auto stat mods');
    if (s.subclass !== 'equipped') up.push(s.subclass === 'none' ? 'No fragments' : 'Build fragments');
    if (s.includeConditional) up.push('Conditional bonuses');
    if (s.strict) up.push('Strict maximums');
    if (s.search) f.push('Search: ' + s.search);
    if (s.minTier) f.push('Tier ' + s.minTier + '+');
    if (s.minPower) f.push('Power ' + s.minPower + '+');
    if (s.archetypes.length) f.push(s.archetypes.length + ' archetype' + (s.archetypes.length === 1 ? '' : 's'));
    if (s.locations.length < 3) f.push('Some locations');
    if (s.includeLegacy) f.push('Legacy armor');
    if (s.pinned.length) f.push(s.pinned.length + ' pinned');
    if (s.excluded.length) f.push(s.excluded.length + ' excluded');
    if (s.results !== 10) f.push(s.results + ' results');
    return { up, filters: f };
  }
  const plugName = h => { const d = O.full[h] || {}; return (d.displayProperties || {}).name || (state.plugDefs[h] || {}).n || ((state.defs || {})[h] || {}).n || 'Unknown perk'; };
  const plugDesc = h => ((O.full[h] || {}).displayProperties || {}).description || '';
  function exoName(h){ const it = (O.items || []).find(x => x.hash === h); return it ? it.name : ((state.defs || {})[h] || {}).n || 'Exotic ' + h; }
  function iconOf(it){ const r = rec(it.id), d = (state.defs || {})[it.hash] || {}; return r && r.icon ? img(r.icon) : d.i ? img(d.i) : ''; }
  // one entry per exotic definition (hash) for the class. Two definitions with the same name (an exotic reissued, like
  // the two Getaway Artist entries) are never merged by name: each keeps its own entry, labelled by what differs
  function exoticFamilies(cls){
    const by = new Map();
    for (const it of O.items || []) if (it.exotic && it.cls === cls){ const f = by.get(it.hash) || { hash: it.hash, name: it.name, slot: it.slot, copies: [] }; f.copies.push(it); by.set(it.hash, f); }
    const fams = [...by.values()], names = {};
    for (const f of fams) (names[f.name] = names[f.name] || []).push(f);
    for (const n in names){ const l = names[n]; if (l.length < 2) continue;
      for (const f of l){ const own = new Set(f.copies.flatMap(c => c.perks || [])), other = new Set(l.filter(g => g !== f).flatMap(g => g.copies.flatMap(c => c.perks || [])));
        const diff = [...own].filter(p => !other.has(p)).map(plugName); f.version = diff.length ? 'Version with ' + diff.slice(0, 2).join(', ') : 'Another version (item ' + f.hash + ')'; } }
    return fams.sort((a, b) => ASLOTS.indexOf(a.slot) - ASLOTS.indexOf(b.slot) || a.name.localeCompare(b.name));
  }
  function exoticBlock(s){
    const mode = s.exotic.mode, fam = mode === 'hash' ? exoticFamilies(s.cls).find(f => f.hash === s.exotic.hash) : null;
    const pin = fam && s.pinned.find(id => fam.copies.some(c => c.id === id)), pc = pin && itemOf(pin);
    const card = mode === 'hash' ? '<div class="op-exsel"><span class="op-exic">' + (fam ? '<img src="' + iconOf(fam.copies[0]) + '" alt="" decoding="async" onerror="this.hidden=true">' : '') + '</span><span class="op-exn"><b>' + esc(exoName(s.exotic.hash)) + '</b><span class="dim-lbl">' +
        esc(fam ? [SLOTW[fam.slot], fam.version || '', pc ? 'This copy: ' + pc.power + ' power, ' + (pc.loc === 'vault' ? 'vault' : pc.loc === 'pm' ? 'Postmaster' : 'on a character') : fam.copies.length + ' cop' + (fam.copies.length === 1 ? 'y' : 'ies') + ' searched'].filter(Boolean).join(' · ') : 'Not in this read: no copy of it can be found') +
        (s.exotic.perks && s.exotic.perks.length ? ' · ' + s.exotic.perks.map(plugName).join(' + ') : '') + '</span></span>' +
        '<button class="ghost" type="button" data-opexpick="1">Change</button><button class="ghost op-x2" type="button" data-opexm="optional" aria-label="Clear the specific exotic">✕</button></div>' : '';
    return seg('opExoMode', 'Exotic', [['none', 'No Exotic', 'Legendary armor only'], ['any', 'Require an Exotic', 'Any eligible exotic must be in the set'], ['optional', 'Best Available', 'An exotic is optional: the best sets with or without one'], ['hash', 'Specific Exotic...', 'Choose one exotic (and a copy) from your collection']], mode)
      .replace(/data-opseg="opExoMode:/g, 'data-opexm="').replace(/data-opexm="hash"/, 'data-opexpick="1"') + card;
  }
  function openExoticPicker(back){
    const s = settings(), fams = exoticFamilies(s.cls);
    const t0 = performance.now();
    const famOpts = () => fams.map(f => { const p = [...new Set(f.copies.flatMap(c => c.perks || []))];
      return { key: 'h:' + f.hash, icon: iconOf(f.copies[0]), name: f.name, group: SLOTW[f.slot], desc: p.length ? p.slice(0, 3).map(plugName).join(' · ') + (p.length === 1 && plugDesc(p[0]) ? ': ' + plugDesc(p[0]) : '') : 'Intrinsic perk not read',
        meta: [f.version, f.copies.length + ' cop' + (f.copies.length === 1 ? 'y' : 'ies') + ' owned', 'power ' + Math.min(...f.copies.map(c => c.power)) + (f.copies.length > 1 ? ' to ' + Math.max(...f.copies.map(c => c.power)) : '')].filter(Boolean).join(' · '),
        right: f.copies.length > 1 ? '×' + f.copies.length : '', hay: f.slot + ' ' + p.map(plugName).join(' ') }; });
    const copyOpts = f => {
      const cls = f.slot === 'class', pairs = {};
      if (cls) for (const c of f.copies){ const k = (c.perks || []).slice().sort((a, b) => a - b).join(','); if (k) (pairs[k] = pairs[k] || []).push(c); }
      return [{ key: 'any:' + f.hash, icon: iconOf(f.copies[0]), name: 'Any copy of ' + f.name, desc: 'Search every eligible copy you own (' + f.copies.length + ')', group: 'Exotic' }]
        .concat(Object.entries(pairs).filter(() => cls).map(([k, l]) => ({ key: 'perks:' + f.hash + ':' + k, icon: iconOf(l[0]), name: k.split(',').map(Number).map(plugName).join(' + '), desc: 'Any copy with this perk pair (' + l.length + ')', group: 'Perk pair (exotic class item)', hay: 'perk pair' })))
        .concat(f.copies.slice().sort((a, b) => b.power - a.power).map(c => ({ key: 'copy:' + c.id, icon: iconOf(c), name: c.name + (cls && (c.perks || []).length ? ': ' + c.perks.map(plugName).join(' + ') : ''), group: 'This exact copy (pinned)',
          desc: STATS.map(x => x.slice(0, 3) + ' ' + c.base[x]).join(' · '), meta: [c.power + ' power', c.tier ? 'Tier ' + c.tier : 'No tier', c.arch || '', c.loc === 'vault' ? 'Vault' : c.loc === 'pm' ? 'Postmaster' : c.equipped ? 'Equipped' : 'On a character', c.statsKnown ? '' : 'stats not fully read'].filter(Boolean).join(' · '), right: c.power })));
    };
    const cur = s.exotic.mode === 'hash' ? ['h:' + s.exotic.hash] : [];
    // 05H hotfix: intrinsic perk names (never raw hashes): definitions not read yet load once, then the sheet redraws
    const need = [...new Set(fams.flatMap(f => f.copies.flatMap(c => c.perks || [])))].filter(p => !O.full[p]);
    const h = Picker.open({ id: 'opExoSheet', qId: 'opExoQ', title: 'Choose an exotic', sub: CLS[s.cls] + ' · ' + fams.length + ' exotic' + (fams.length === 1 ? '' : 's') + ' in this read', items: famOpts, selected: cur, returnFocus: back,
      filters: [{ key: '', label: 'All' }].concat(ASLOTS.filter(sl => fams.some(f => f.slot === sl)).map(sl => ({ key: sl, label: SLOTW[sl], test: o => o.group === SLOTW[sl] }))),
      empty: 'No exotic armor for ' + CLS[s.cls] + ' in this read.', foot: () => 'Choosing edits the search settings only.',
      onPick(o){
        if (settings().cls !== s.cls){ h.close('class changed'); return; }   // the class changed while the sheet was open: nothing is set
        const k = String(o.key);
        if (k.startsWith('h:')){ const f = fams.find(x => 'h:' + x.hash === k); if (!f) return;
          if (f.copies.length === 1 && f.slot !== 'class'){ pickExotic(f.hash, null, null); return; }
          h.update({ title: f.name, sub: 'Any copy, a perk pair or one exact copy', items: copyOpts(f), filters: [], selected: [] }); return true; }
        if (k.startsWith('any:')){ pickExotic(+k.slice(4), null, null); return; }
        if (k.startsWith('perks:')){ const [, hh, pp] = k.split(':'); pickExotic(+hh, pp.split(',').map(Number), null); return; }
        if (k.startsWith('copy:')){ const c = itemOf(k.slice(5)); if (c) pickExotic(c.hash, null, c.id); }
      } });
    if (need.length) fullDefs(need, '').then(() => { if (h.isOpen && h.isOpen()) h.update({ items: famOpts }); }).catch(() => {});
    O.perf.exoOpen = performance.now() - t0;
  }
  // a specific exotic: by definition (every copy searched), by perk pair (exotic class items) or one exact copy (pinned)
  function pickExotic(hash, perks, copyId){
    const s = settings(), fam = (O.items || []).filter(it => it.hash === hash).map(it => it.id);
    const o = Object.assign({}, s, { exotic: Object.assign({ mode: 'hash', hash }, perks && perks.length ? { perks } : {}) });
    o.pinned = s.pinned.filter(id => !fam.includes(id));
    if (copyId){ const it = itemOf(copyId); o.pinned = o.pinned.filter(p => { const x = itemOf(p); return !(x && it && x.slot === it.slot); }).concat(copyId); o.excluded = s.excluded.filter(p => p !== copyId); }
    commit(o);
  }
  async function setInfo(){
    if (O.setInfo) return O.setInfo;
    try {
      const c = await cacheGet('armorSetInfo');
      if (c && c.version === state.manVer && c.info) return (O.setInfo = c.info);
      const path = (state.manPaths || {}).DestinyEquipableItemSetDefinition; if (!path) return null;
      const sraw = await (await net('https://www.bungie.net' + path, 'armor set definitions')).json(), byName = {}, hashes = [];
      for (const h in sraw){ const sd = sraw[h], n = (sd.displayProperties || {}).name; if (!n || byName[n]) continue; byName[n] = (sd.setPerks || []).map(p => ({ c: p.requiredSetCount, h: p.sandboxPerkHash })).sort((a, b) => a.c - b.c); byName[n].forEach(p => hashes.push(p.h)); }
      const perks = await entMany('DestinySandboxPerkDefinition', hashes), info = {};
      for (const n in byName) info[n] = byName[n].map(p => { const dp = ((perks[p.h] || {}).displayProperties) || {}; return { c: p.c, n: dp.name || '', d: dp.description || '' }; });
      O.setInfo = info;
      if (Object.values(info).some(a => a.some(p => p.d))) await cacheSet('armorSetInfo', { version: state.manVer, info });   // the same cache Armor triage keeps
      return info;
    } catch (e){ console.warn('Set bonus text unavailable', e.message); return null; }
  }
  function openSetPicker(back){
    const s = settings(), c = {};
    for (const it of O.items) if (it.cls === s.cls && it.set) c[it.set] = (c[it.set] || 0) + 1;
    const opts = info => [{ key: '-1:2', name: 'Any set, 2 pieces', desc: 'Any two pieces from one set', group: 'Any set' }, { key: '-1:4', name: 'Any set, 4 pieces', desc: 'Any four pieces from one set', group: 'Any set' }]
      .concat(Object.entries(c).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).flatMap(([n, k]) => [2, 4].filter(p => k >= p).map(p => { const b = info && info[n] ? info[n].find(x => x.c === p) : null;
        return { key: n + ':' + p, name: n + ', ' + p + ' pieces', desc: b ? (b.n ? b.n + ': ' : '') + b.d : info ? 'No bonus text in the definition' : 'Bonus text loading...', meta: 'You own ' + k + ' ' + CLS[s.cls] + ' piece' + (k === 1 ? '' : 's'), right: p + 'pc', group: n }; })));
    const h = Picker.open({ id: 'opSetSheet', qId: 'opSetQ', title: 'Set bonus goal', sub: 'Sets you own at least two pieces of. Goals add up to five pieces at most.', items: opts(O.setInfo), returnFocus: back,
      selected: Object.entries(s.sets).map(([k, n]) => k + ':' + n), empty: 'No set with two or more ' + CLS[s.cls] + ' pieces in this read.',
      onPick(o){ const m = $('opSet'); if (!m) return; m.value = o.key; m.dispatchEvent(new Event('change', { bubbles: true })); } });
    if (!O.setInfo) setInfo().then(info => { if (info && Picker.isOpen() && Picker.current().id === 'opSetSheet') h.update({ items: opts(info) }); });
  }
  function openModPicker(back){
    const s = settings();
    const opts = () => O.mods.filter(m => m.cost != null).map(m => { const d = O.full[m.hash] || {}, dp = d.displayProperties || {}, n = settings().requiredMods.filter(x => x === m.hash).length;
      return { key: m.hash, icon: dp.icon ? img(dp.icon) : '', name: m.name, desc: dp.description || (m.stats || []).map(x => (x.value > 0 ? '+' : '') + x.value + ' ' + x.stat).join(', '), group: m.kind === 'slot' ? SLOTW[m.slot] : 'General',
        meta: [m.cost + ' energy', m.unlocked ? 'Unlocked' : 'Not unlocked', n ? n + ' selected' : ''].filter(Boolean).join(' · '), right: m.cost, state: m.unlocked ? '' : 'locked', why: m.unlocked ? '' : 'Bungie does not list this mod as unlocked for you; a result using it is not ready' }; });
    const hm = Picker.open({ id: 'opModSheet', qId: 'opModQ', title: 'Required mod', sub: 'Repeats allowed: pick a mod again to require another copy. 15 at most.', items: opts, layout: 'grid', returnFocus: back, multi: true, selected: s.requiredMods.map(String),
      filters: [{ key: '', label: 'All' }, { key: 'g', label: 'General', test: o => o.group === 'General' }].concat(ASLOTS.map(sl => ({ key: sl, label: SLOTW[sl], test: o => o.group === SLOTW[sl] }))),
      foot: () => settings().requiredMods.length + ' required',
      onPick(o){ const m = $('opModAdd'); if (!m) return true; if (settings().requiredMods.length >= 15){ setStatus('15 required mods at most.', true); return true; } m.value = String(o.key); m.dispatchEvent(new Event('change', { bubbles: true })); hm.update({ selected: settings().requiredMods.map(String), items: opts }); return true; } });
  }
  function controlsHtml(s){
    const c = charOf(s.cls);
    const pre = B().presetOf(s.preset);
    const pins = s.pinned.map(id => { const it = itemOf(id); return '<span class="lo-chip prot">📌 ' + esc(it ? it.name : id) + '<button type="button" class="op-x" data-opunpin="' + esc(id) + '" aria-label="Unpin ' + esc(it ? it.name : id) + '">✕</button></span>'; }).join('');
    const exs = s.excluded.map(id => { const it = itemOf(id); return '<span class="lo-chip warn">⦸ ' + esc(it ? it.name : id) + '<button type="button" class="op-x" data-opunex="' + esc(id) + '" aria-label="Allow ' + esc(it ? it.name : id) + ' again">✕</button></span>'; }).join('');
    const sets = Object.entries(s.sets).map(([k, n]) => '<span class="lo-chip">' + esc((k === '-1' ? 'Any set' : k) + ' ' + n + 'pc') + '<button type="button" class="op-x" data-opsetdel="' + esc(k) + '" aria-label="Remove set goal">✕</button></span>').join('');
    const req = s.requiredMods.map(h => { const m = O.modDefs[h]; return '<span class="lo-chip">' + esc((m ? m.name : 'Unknown mod') + (m && m.cost != null ? ' · ' + m.cost : '')) + '<button type="button" class="op-x" data-opmoddel="' + h + '" aria-label="Remove mod">✕</button></span>'; }).join('');
    const arch = Object.keys(AO().ARCH);
    const modOpts = [['', O.mods.length ? 'Add a required mod...' : 'No mod list read']].concat(O.mods.filter(m => m.cost != null).map(m => [m.hash, (m.kind === 'slot' ? SLOTW[m.slot] + ': ' : 'General: ') + m.name + ' · ' + m.cost + ' energy' + (m.unlocked ? '' : ' (not unlocked)')]));
    const subOpts = [['equipped', 'Use Equipped Subclass'], ['none', 'Armor and Mods Only']].concat(O.from && O.from.frags ? [['build', 'Use the Build\'s Fragments']] : []);
    const adv = advChips(s);
    // the native selects these visual controls replaced stay as script and test hooks (one place, always rendered)
    const mirrors = '<div class="op-mirrors" aria-hidden="true">' + [sel('opExo', exoticOpts(s), s.exotic.mode === 'hash' ? 'h:' + s.exotic.hash : s.exotic.mode, 'Exotic'), sel('opSet', setOpts(s), '', 'Set bonus'), sel('opModAdd', modOpts, '', 'Required mod'),
      sel('opMw', [['current', 'Current Masterwork'], ['assume', 'Assume All Masterworked'], ['assume-legendary', 'Assume Legendaries Masterworked']], s.upgrades.masterwork, 'Masterwork'),
      sel('opTune', [['current', 'Keep Current Tuning'], ['optimize', 'Automatically Optimize Tuning'], ['off', 'Do Not Use Tuning']], s.upgrades.tuning, 'Tuning'), sel('opSub', subOpts, s.subclass, 'Subclass fragments')]
      .map(h => h.replace('<select ', '<select class="vh-mirror" tabindex="-1" ')).join('') + '</div>';
    return mirrors + '<div class="op-tools" id="opTools" role="toolbar" aria-label="Settings actions"><b class="op-tools-h">Search settings</b><span class="spacer"></span>' +
        workersHtml() + '<button class="ghost" type="button" id="opClearAll" title="All six stats back to 0 to 200; no exotic, set, mod, pin, exclusion, search, tier, archetype or power requirement. Order and upgrades stay">Clear all</button>' +
        '<button class="ghost" type="button" id="opReset" title="Every search setting back to the app defaults for this class (asks first)">Reset defaults</button></div>' +
      (O.from ? '<div class="dim-lbl op-resetnote" id="opResetNote">Clear all and Reset defaults change the search settings only. ' + esc(O.from.name) + ' stays attached and unchanged; Detach stops using it.</div>' : '') +
      classPick(s) +
      '<div class="op-row2">' + (c ? '<span class="dim-lbl">Compared with ' + esc(c.name) + '\'s equipped armor</span>' : '<span class="dim-lbl">No character of this class</span>') + '</div>' +
      (O.from ? '<div class="op-from">From ' + esc((KIND_W[O.from.kind] || 'build').toLowerCase()) + ' <b>' + esc(O.from.name) + '</b>' + (O.from.form === 'template' ? ' (optimized with your own gear; Update Template is not offered: a template holds item definitions, not your copies, so use Save as My Build)' : '') + ' ' + (O.from.kind === 'studio' ? '<button class="ghost" type="button" id="opBackStudio" title="Back to the open Studio draft, unchanged">Back to Studio</button> ' : '') + '<button class="ghost" type="button" id="opFromClear">Detach</button>' + ((O.from.notes || []).length ? '<ul class="li-list warn">' + O.from.notes.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') + '</div>' : '') +
      secOpen('stats', true) + '<summary>Stats and priority</summary>' +
        '<div class="op-f2"><label class="op-f">Activity preset ' + sel('opPreset', [['', 'Custom']].concat(B().PRESETS.map(p => [p.id, p.name])), s.preset || '', 'Activity preset') + '</label>' +
        '<label class="op-f">Rank by ' + sel('opObj', [['priority', 'Priority order'], ['total', 'Highest total (up to your maximums)'], ['balanced', 'Most balanced (lowest stat first)']], s.objective, 'Ranking') + '</label></div>' +
        (pre ? '<div class="dim-lbl op-why">' + esc(pre.why) + ' A starting point, not a meta: every value stays editable.</div>' : '') +
        '<div class="dim-lbl op-hint">Drag ⋮⋮ (or ▲ ▼, or Alt + arrow keys on a row) to set the priority. Each stat: minimum, range 0 to 200, maximum.</div>' +
        '<div class="dim-lbl op-hint op-midnote" id="opMidNote"><span class="op-midkey" aria-hidden="true">100</span>The mark at 100 is the Armor 3.0 breakpoint: up to 100 a stat gives its primary benefit, above 100 its enhanced benefit. A guide only; values do not snap to it.</div>' + statRows(s) + '</details>' +
      secOpen('exo', true) + '<summary>Exotic and upgrades' + chipsOf(basicChips(s)) + '</summary>' +
        exoticBlock(s) +
        seg('opMw', 'Masterwork', [['current', 'Current Masterwork', 'Use each piece\'s existing upgrade state'], ['assume', 'Assume All Masterworked', 'Hypothetical: every piece at full masterwork (legacy Artifice pieces keep their Artifice rules)'], ['assume-legendary', 'Assume Legendaries Masterworked', 'Hypothetical: legendary pieces at full masterwork, exotics as they are']], s.upgrades.masterwork) +
        seg('opTune', 'Tuning (Tier 5)', [['current', 'Keep Current Tuning', 'Use the tuning each piece has plugged now'], ['optimize', 'Automatically Optimize Tuning', 'Try every tuning option each piece can take'], ['off', 'Do Not Use Tuning', 'Leave tuning out of the stats']], s.upgrades.tuning) +
        '<div class="dim-lbl op-hint">Hypothetical upgrades are labelled on every result; real energy capacity is shown on each piece.</div></details>' +
      secOpen('up', !!(Object.keys(s.sets).length || s.requiredMods.length)) + '<summary>Advanced: sets, mods and subclass' + chipsOf(adv.up) + '</summary>' +
        '<div class="op-f"><span class="op-lbl">Set bonuses</span><button class="ghost op-pickbtn" type="button" id="opSetPick">Choose a set bonus...</button></div>' + (sets ? '<div class="lo-chips">' + sets + '</div>' : '') +
        '<div class="op-f"><span class="op-lbl">Required mods</span><button class="ghost op-pickbtn" type="button" id="opModPick"' + (O.mods.length ? '' : ' disabled title="No mod list read"') + '>Choose a mod...</button></div>' + (req ? '<div class="lo-chips">' + req + '</div>' : '') +
        '<label class="op-f op-chk"><input type="checkbox" id="opAuto"' + (s.autoMods ? ' checked' : '') + '> Automatically Add Stat Mods <span class="dim-lbl">(reach minimums with the least energy)</span></label><div class="dim-lbl">' + esc(O.modNote) + '</div>' +
        seg('opSub', 'Subclass fragments' + (c ? ' (' + c.name + ')' : ''), subOpts.map(([v, t]) => [v, t, v === 'equipped' ? 'Count the fragments equipped on ' + (c ? c.name : 'this class') : v === 'none' ? 'Armor and mods only' : 'The fragments saved with the build']), s.subclass) +
        '<label class="op-f op-chk"><input type="checkbox" id="opCond"' + (s.includeConditional ? ' checked' : '') + '> Include Conditional Stat Bonuses <span class="dim-lbl">(theoretical, not guaranteed: results are marked)</span></label>' +
        '<label class="op-f op-chk"><input type="checkbox" id="opStrict"' + (s.strict ? ' checked' : '') + '> Enforce Maximum Stat Limits <span class="dim-lbl">(leave out sets above a maximum; off = points above it count as wasted)</span></label></details>' +
      secOpen('filters', !!(s.search || s.minTier || s.minPower || s.archetypes.length || s.locations.length < 3 || s.includeLegacy || s.pinned.length || s.excluded.length)) + '<summary>Advanced: filters, Pinned and Excluded Armor' + chipsOf(adv.filters) + '</summary>' +
        '<label class="op-f">Search <input type="search" id="opSearch" placeholder="name, archetype, set, tier 5..." value="' + esc(s.search) + '" autocomplete="off"></label>' +
        '<div class="op-grid2"><label class="op-f">Tier ' + sel('opTier', [[0, 'Any tier'], [3, 'Tier 3+'], [4, 'Tier 4+'], [5, 'Tier 5']], s.minTier, 'Minimum tier') + '</label>' +
        '<label class="op-f">Min power <input type="number" id="opPower" min="0" max="9999" value="' + (s.minPower || '') + '" placeholder="any"></label></div>' + powHtml(s) +
        '<div class="op-locs">' + [['char', 'On characters'], ['vault', 'Vault'], ['pm', 'Postmaster']].map(([k, t]) => '<label class="dim-lbl"><input type="checkbox" data-oploc="' + k + '"' + (s.locations.includes(k) ? ' checked' : '') + '> ' + t + '</label>').join('') +
          '<label class="dim-lbl"><input type="checkbox" id="opLegacy"' + (s.includeLegacy ? ' checked' : '') + '> Legacy armor</label></div>' +
        '<div class="op-arch">' + arch.map(a => '<button type="button" class="chip' + (s.archetypes.includes(a) ? ' on' : '') + '" data-oparch="' + a + '" aria-pressed="' + s.archetypes.includes(a) + '">' + a + '</button>').join('') + '</div>' +
        (pins || exs ? '<div class="lo-chips">' + pins + exs + '</div>' : '') +
        '<div class="op-f"><span class="op-lbl">Pinned Armor / Excluded Armor <span class="dim-lbl">(always include / never include these exact copies)</span></span><button class="ghost" type="button" id="opPickBtn">' + (O.pick ? 'Close item picker' : 'Pin or exclude a piece...') + '</button></div>' + (O.pick ? pickerHtml(s) : '') +
        '<div class="op-foot"><label class="op-f">Results ' + sel('opN', [[10, '10'], [20, '20'], [50, '50']], s.results, 'Number of results') + '</label>' +
        '<button class="ghost" type="button" id="opClearF" title="Armor filters only: goals, pins and mods stay">Clear filters</button></div></details>' +
      '<div class="op-foot"><button class="ghost" type="button" id="opSaveSet" title="A new build holding these goals and choices (no gear)">Save settings as new build</button>' + (O.from && O.from.kind === 'private' ? '<button class="ghost" type="button" id="opUpdBuild" title="Write these goals and choices into revision ' + O.from.rev + ' of the build">Update "' + esc(O.from.name) + '"</button>' : '') + '</div>';
  }
  // a section you opened or closed stays that way across redraws (every setting change redraws the panel)
  // minimum piece power: a filter you set (never a stat goal, never changed for you); one click from the original
  // build's or the equipped armor's lowest piece
  function powHtml(s){
    const f = O.from, c = charOf(s.cls), e = c && O.equippedSets[c.id];
    const src = f ? minOf(Object.entries(f.base.ids).filter(([sl]) => ASLOTS.includes(sl)).map(([, id]) => id)) : null, eq = e && e.ids ? minOf(Object.values(e.ids)) : null;
    const b = (v, t) => '<button class="ghost" type="button" data-oppow="' + v + '"' + (s.minPower === v ? ' disabled' : '') + '>' + esc(t) + '</button>';
    return '<div class="op-pow dim-lbl" id="opPow">Leaves out armor below this power (a filter, not a stat goal). ' + (src ? b(src, 'Original build\'s lowest piece (' + src + ')') : '') + (eq ? b(eq, 'Equipped lowest piece (' + eq + ')') : '') + (s.minPower ? b(0, 'Any power') : '') + '</div>';
  }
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
    return '<div class="op-bar" id="opBar"><div class="op-bar-a"><button class="primary" type="button" id="opGo"' + (r || !O.modsReady ? ' disabled' : '') + (O.modsReady ? '' : ' title="Waiting for your stat mods"') + '>' + (r ? 'Optimizing...' : 'Optimize') + '</button>' +
      '<button class="ghost" type="button" id="opCancel"' + (r ? '' : ' disabled') + '>Cancel</button>' +
      '<label class="dim-lbl op-autorun" title="On: a search starts on its own shortly after you change a setting. Off: only the Optimize button searches."><input type="checkbox" id="opAutoRun"' + (s.autoRun ? ' checked' : '') + '> Auto optimize</label><span class="op-sum" id="opSum">' + esc(summary(s)) + '</span></div>' +
      (r ? '<div class="op-prog"><progress id="opProg" max="100" value="' + Math.round(r.frac * 100) + '" aria-label="Search progress"></progress><span id="opTime">0.0 s</span><span class="dim-lbl" id="opWork">starting</span></div>' : '') +
      // only the action row and progress stay sticky; the read details and notes scroll with the page (05F hotfix)
      '</div><div class="op-barx" id="opBarMeta">' + (O.loadErr ? '<div class="dim-lbl" role="status"><b class="op-warn">Not everything could be read: ' + esc(O.loadErr) + '. Optimize is off until it is.</b> <button class="ghost" type="button" id="opRetry">Try again</button></div>' : '') + '<div class="dim-lbl op-meta">' + n + ' ' + CLS[s.cls] + ' armor pieces in the read of ' + new Date(O.itemsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + (O.loading ? ' · <span id="opLoad">' + esc(O.loading) + '</span>' : '') + (stale && !r ? ' · <b class="op-warn">Settings changed since these results: ' + (s.autoRun ? 'searching again shortly' : 'press Optimize to update them') + '. They cannot be applied until then</b>' : '') +
        (O.result && O.resultGen && O.resultChar !== charKey(s.cls) && !r ? ' · <b class="op-warn" id="opStaleChar">Another character is selected since these results: ' + (s.autoRun ? 'searching again shortly' : 'press Optimize') + '. They cannot be applied until then</b>' : '') +
        (O.result && O.resultAt && O.itemsAt !== O.resultAt && !r ? ' · <b class="op-warn" id="opStaleInv">Inventory read again since these results: ' + (s.autoRun ? 'searching again shortly' : 'press Optimize') + '. They cannot be applied until then</b>' : '') + '</div>' +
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
    return '<div class="op-eq" id="opEq"><span class="op-eq-l">Equipped now · ' + esc(c.name) + '</span><span class="op-stl">' + STATS.map(x => '<span><i>' + SL(x) + '</i> <b>' + e.stats[x].total + '</b></span>').join('') + '<span><i>Total</i> <b>' + e.total + '</b></span></span>' +
      '<span class="dim-lbl">Calculated with the optimizer rules from this read (armor, plugged mods, fragments). Bungie\'s own character stats may differ by effects not modelled.</span></div>';
  }
  // what kind of source the optimizer was opened from (decides Update Current Build, Save as New / Save as My Build)
  const KIND_W = { private: 'Private build', template: 'Imported template', draft: 'Unsaved draft', studio: 'Studio draft' };
  const armorUnres = f => f ? f.base.unresolved.filter(u => ASLOTS.includes(u.slot)) : [];
  const avgOf = ids => { const p = ids.map(id => (rec(id) || {}).power || 0).filter(Boolean); return p.length ? Math.round(p.reduce((a, b) => a + b, 0) / p.length) : null; };
  const minOf = ids => { const p = ids.map(id => (rec(id) || {}).power || 0).filter(Boolean); return p.length ? Math.min(...p) : null; };
  function defTile(hash, slot, title){
    const d = (state.defs || {})[hash] || {};
    return '<span class="lt r' + (d.tier || 0) + ' op-unres" title="' + esc(title) + '" aria-label="' + esc((L.SLOT_LABEL[slot] || slot) + ': ' + title) + '"><span class="lt-i">' + (d.i ? '<img decoding="async" src="' + img(d.i) + '" alt="">' : '') + '<span class="q">?</span></span><span class="lt-s">' + esc(L.SLOT_LABEL[slot] || slot) + '</span></span>';
  }
  /* The build's mods counted and explained: the imported card counts every entry of the build's mod list; here each one
     is kept as a required mod, left to the automatic stat mods, or not used, with the reason. Duplicates are kept. */
  function modReport(f){
    const s = settings(), list = Array.isArray(f.build.mods) ? f.build.mods : [];
    const left = s.requiredMods.slice(), rows = [];
    for (const h of list){
      const m = O.modDefs[h] || (O.full[h] ? MR().modFromDef(O.full[h]) : null);
      const nm = (m && m.name) || ((O.full[h] || {}).displayProperties || {}).name || 'Unknown mod';
      let k, why;
      if (!m){ k = 'unread'; why = O.items ? 'its definition could not be read' : 'read with your armor'; }
      else if (!['general', 'slot', 'activity'].includes(m.kind)){ k = 'unsupported'; why = 'not an armor mod the optimizer places (' + (m.kind || 'unknown kind') + ')'; }
      else if (s.autoMods && (m.stats || []).length){ k = 'auto'; why = 'stat mod: the search picks the least energy stat mods instead'; }
      else if (m.cost == null && !O.modDefs[h]){ k = 'unread'; why = 'its energy cost is not in the definition'; }
      else { const i = left.indexOf(+h); if (i >= 0){ left.splice(i, 1); k = 'kept'; why = 'required in the search'; } else if (s.requiredMods.length >= 15){ k = 'over'; why = 'over the 15 required mods the search takes: kept in the build, not searched'; } else { k = 'dropped'; why = 'not required in this search (removed in the settings): kept in the build'; } }
      rows.push({ h: +h, nm, k, why });
    }
    const n = k => rows.filter(r => r.k === k).length;
    return { rows, total: rows.length, kept: n('kept'), auto: n('auto'), unread: n('unread'), unsupported: n('unsupported'), dropped: n('dropped'),
      dup: rows.length - new Set(rows.map(r => r.h)).size, over: n('over'), keep: rows.filter(r => r.k !== 'kept' && r.k !== 'auto').map(r => r.h) };   // every mod the search does not use stays in a saved build
  }
  function modLine(f){
    const m = modReport(f); if (!m.total) return '<span class="dim-lbl">No armor mods listed in the build.</span>';
    const parts = [m.kept + ' kept as required', m.auto ? m.auto + ' stat mod' + (m.auto === 1 ? '' : 's') + ' left to the automatic stat mods' : '', m.unread ? m.unread + ' not readable (kept in the build, not searched)' : '',
      m.unsupported ? m.unsupported + ' not armor mods (kept in the build)' : '', m.over ? m.over + ' over the limit of 15 (kept in the build)' : '', m.dropped ? m.dropped + ' not required now (kept in the build)' : ''].filter(Boolean);
    const grp = {}; for (const r of m.rows){ const k = r.nm + '|' + r.k; (grp[k] = grp[k] || Object.assign({ n: 0 }, r)).n++; }
    return '<details class="op-mods" id="opModRep"><summary class="dim-lbl">' + m.total + ' mod' + (m.total === 1 ? '' : 's') + ' in the build' + (m.dup ? ' (' + m.dup + ' duplicate' + (m.dup === 1 ? '' : 's') + ')' : '') + ': ' + esc(parts.join(', ')) + '</summary><ul class="li-list">' +
      Object.values(grp).map(r => '<li data-opmodk="' + r.k + '"><b>' + esc(r.nm) + '</b>' + (r.n > 1 ? ' ×' + r.n : '') + ' <span class="dim-lbl">' + esc(r.why) + '</span></li>').join('') + '</ul></details>';
  }
  // the Original build card: its gear with Bungie's icons, how each slot is resolved, its mods and its own stats
  function baseRow(){
    const f = O.from; if (!f) return '';
    const b = f.build, base = f.base, r = baseEval(), un = base.unresolved, aun = armorUnres(f);
    const order = L.WEAPON_SLOTS.concat(ASLOTS);
    const rows = base.rows.filter(x => x.equip && order.includes(x.slot)).sort((a, c) => order.indexOf(a.slot) - order.indexOf(c.slot));
    const tiles = rows.map(x => x.id && rec(x.id) ? tile(rec(x.id), x.slot) : defTile(x.hash, x.slot, (((state.defs || {})[x.hash] || {}).n || 'Item') + ': ' + x.reason)).join('') +
      (b.subclass && b.subclass.hash ? defTile(b.subclass.hash, 'subclass', (((state.defs || {})[b.subclass.hash] || {}).n || 'Subclass') + ' (subclass of the build)').replace(' op-unres', ' op-sub').replace('<span class="q">?</span>', '') : '');
    const exact = rows.filter(x => x.id).length, picked = rows.filter(x => x.how === 'picked').length, only = rows.filter(x => x.how === 'only').length;
    const resLine = '<div class="dim-lbl op-resl" id="opResLine">Exact copies known for ' + exact + ' of ' + rows.length + ' slots' + (picked ? ' (' + picked + ' picked by you)' : '') + (only ? ' (' + only + ' the only copy you own)' : '') + '.' +
      (un.length ? ' Not resolved: ' + un.map(u => '<button class="ghost op-resb" type="button" data-opresolve="' + u.i + '" title="' + esc(u.reason) + '">' + esc(u.label) + ' · ' + esc(u.reason) + '</button>').join(' ') : '') + '</div>';
    const pw = avgOf(Object.entries(base.ids).filter(([sl]) => ASLOTS.includes(sl)).map(([, id]) => id));
    const stats = !O.items ? '<span class="dim-lbl">Stats once your armor is read.</span>' : r && !r.fail ?
      '<span class="op-stl">' + STATS.map(x => '<span><i>' + SL(x) + '</i> <b>' + r.stats[x].total + '</b></span>').join('') + '<span><i>Total</i> <b>' + r.total + '</b></span>' + (pw ? '<span><i>Power</i> <b>' + pw + '</b></span>' : '') + '</span>' +
        '<span class="dim-lbl">Calculated from the build\'s own armor copies, its planned mods and ' + esc(r.fragsW) + ', with masterwork and tuning as they are now (no assumed upgrades)' + (r.why.length ? '. ' + esc(r.why.join('; ')) : '') + '.</span>' :
      '<span class="dim-lbl op-warn" id="opBaseNo">Stats not calculated: ' + esc(aun.length ? aun.map(u => u.label).join(', ') + ' not resolved to one of your copies' : (r && r.reason) || 'no armor in the build') + '. No totals are made up.' + (aun.length ? '' : '') + '</span>' +
        (aun.length ? ' <button class="ghost" type="button" data-opresolve="' + aun[0].i + '">Resolve gear</button>' : '');
    const tplOpt = aun.length ? '<div class="op-warn dim-lbl" id="opTplOpt">Template optimization: the search uses any eligible armor you own. Comparing with the original build' + (f.kind === 'private' ? ' and Update Current Build stay' : ' stays') + ' unavailable until ' + esc(aun.map(u => u.label).join(', ')) + (aun.length === 1 ? ' is' : ' are') + ' resolved.</div>' : '';
    const head = '<span class="op-eq-l">Original build · ' + esc(f.name) + ' <span class="dim-lbl">' + esc(KIND_W[f.kind] || '') + (f.kind === 'private' ? ' · revision ' + f.rev : '') + (f.source ? ' · from ' + esc(f.source) : '') + '</span></span>';
    return '<div class="op-eq op-base" id="opBase">' + head + '<div class="op-gear op-bgear">' + tiles + '</div>' + resLine + stats + tplOpt + modLine(f) +
      '<span class="dim-lbl">' + (r && !r.fail ? 'Results are compared with the original build.' : 'Results are compared with what is equipped until the original build\'s stats can be calculated.') + ' Saving or applying a result keeps the build\'s weapons and subclass' + (f.kind === 'template' ? '; the template itself never changes' : '') + '.</span></div>' + resolverHtml(f);
  }
  // copy picker for one slot of the source build: never chosen for you when several copies fit
  function resolverHtml(f){
    const row = O.resolving != null && f.base.rows.find(x => x.i === O.resolving); if (!row) return '';
    const q = O.resQ.trim().toLowerCase();
    const cands = row.cands.filter(c => { const r = rec(c.id) || {}, it = itemOf(c.id) || {}; return !q || [c.name, c.loc, r.tier ? 'tier ' + r.tier : '', it.arch || '', c.equipped ? 'equipped' : ''].join(' ').toLowerCase().includes(q); });
    const line = c => { const r = rec(c.id), it = itemOf(c.id), tot = it && it.base ? STATS.reduce((a, x) => a + (it.base[x] || 0), 0) : null;
      const facts = ['Power ' + (c.power || '–'), c.tier ? 'Tier ' + c.tier : '', c.loc, c.equipped ? 'Equipped' : '', c.of ? c.got + ' of ' + c.of + ' perks of the build' : '', it && it.arch ? it.arch : '', tot != null ? 'Base stats ' + tot + ' (' + STATS.map(x => x.slice(0, 3) + ' ' + it.base[x]).join(', ') + ')' : ''].filter(Boolean);
      return '<div class="op-rc' + (row.id === c.id && row.how === 'picked' ? ' on' : '') + '">' + (r ? tile(r, row.slot) : '') + '<span class="op-rcn"><b>' + esc(c.name) + '</b> <span class="dim-lbl">' + esc(facts.join(' · ')) + '</span></span>' +
        '<button class="ghost" type="button" data-oppick="' + row.i + ':' + esc(c.id) + '" aria-pressed="' + (row.id === c.id && row.how === 'picked') + '">Use this copy</button></div>'; };
    return '<div class="op-resolver" id="opResolver" role="region" aria-label="' + esc('Pick the copy for ' + row.label) + '"><b>Pick your copy: ' + esc(row.label) + ' · ' + esc(((state.defs || {})[row.hash] || {}).n || 'Item') + '</b> <span class="dim-lbl">' + esc(row.reason || '') + '. Only used for this build here: nothing is moved or saved.</span>' +
      (row.cands.length > 4 ? '<label class="op-f">Search copies <input type="search" id="opResQ" value="' + esc(O.resQ) + '" placeholder="tier 5, vault, archetype..." autocomplete="off"></label>' : '') +
      (cands.length ? cands.map(line).join('') : '<div class="lo-empty">' + (row.cands.length ? 'No copy matches the search.' : 'You own no copy of this item: it stays unresolved.') + '</div>') +
      '<div class="lo-ed-foot">' + (row.how === 'picked' ? '<button class="ghost" type="button" data-oppick="' + row.i + ':">Clear my pick</button>' : '') + '<button class="ghost" type="button" id="opResClose">Close</button></div></div>';
  }
  // result power against the original build (else what is equipped); a drop is named, never filtered silently
  function powerNote(set){
    const f = O.from, be = baseOk(), c = charOf(settings().cls), e = c && O.equippedSets[c.id];
    const ref = be && f ? { v: avgOf(Object.values(f.base.ids).filter(id => itemOf(id))), w: 'the original build' } : e && e.ids ? { v: avgOf(Object.values(e.ids)), w: 'equipped' } : null;
    if (!ref || !ref.v) return '';
    const avg = B().avgPower(set), low = set.items.filter(x => x.power && x.power < ref.v - 50);
    if (avg > ref.v - 10 && !low.length) return '';
    return 'Power ' + avg + ', ' + (ref.v - avg) + ' below ' + ref.w + ' (' + ref.v + ')' + (low.length ? '; lowest: ' + low.map(x => (x.name || SLOTW[x.slot]) + ' ' + x.power).join(', ') : '');
  }
  // trade-offs against the original build on the stats you did not ignore
  function tradeNote(set, be, s){
    const keys = STATS.filter(x => !s.stats[x].ignore), d = keys.map(x => [x, set.stats[x].total - be.stats[x].total]).filter(([, v]) => v);
    if (!d.length) return 'Same stats as the original';
    const up = d.filter(([, v]) => v > 0), dn = d.filter(([, v]) => v < 0);
    return (dn.length ? (up.length ? 'Trade-off' : 'Lower') : 'Improved') + ' vs original: ' + d.map(([x, v]) => (v > 0 ? '+' : '−') + Math.abs(v) + ' ' + x).join(', ');
  }
  const chkMemo = new WeakMap();
  // the memo key includes the selected character (05G: a same class switch must not reuse an older ok)
  function checkOf(set){ const k = O.itemsAt + '|' + O.resultGen + '|' + sig(settings()) + '|' + charKey(settings().cls); const m = chkMemo.get(set); if (m && m.k === k) return m.v; const v = resultCheck(set); chkMemo.set(set, { k, v }); return v; }
  // per result: Compare original / equipped, Update Current Build (private builds), Save as New (or Save as My Build
  // for a template), Apply (only when it can really be applied; otherwise Review plan), Export
  /* Result actions, grouped: saving the plan (Use This Armor for an open Studio draft, Update Current Build for a private
     build, Save as New, Save as My Build for a template) never needs the in-game changes setting and changes nothing in
     Destiny; Apply / Review plan is the separate, reviewed in-game step. */
  function actsHtml(set){
    const f = O.from, be = baseOk(), chk = checkOf(set), aun = armorUnres(f);
    const cmp = (f ? '<button class="ghost" type="button" data-opcmpb="' + set.rank + '"' + (be ? ' title="Compare with ' + esc(f.name) + '"' : ' disabled title="The original build\'s stats are not calculated: resolve its gear first"') + '>Compare original</button>' : '') +
      '<button class="ghost" type="button" data-opcmpe="' + set.rank + '" title="Compare with what is equipped now">Compare equipped</button>';
    const plan = (f && f.kind === 'studio' ? '<button class="ghost op-use" type="button" data-opuse="' + set.rank + '" title="Put this armor and exotic into your open Studio draft, after a preview. The draft stays unsaved; nothing changes in game.">Use This Armor</button>' : '') +
      (f && f.kind === 'private' ? '<button class="ghost" type="button" data-opupd="' + set.rank + '"' + (aun.length ? ' disabled title="Resolve ' + esc(aun.map(u => u.label).join(', ')) + ' first"' : ' title="Put this armor into ' + esc(f.name) + ' (revision ' + f.rev + ') as an unsaved draft in the Studio. Nothing is saved until you choose Update Current Build there, and nothing changes in game."') + '>Update Current Build</button>' : '') +
      '<button class="ghost" type="button" data-opsave="' + set.rank + '" title="' + (f && f.kind === 'template' ? 'A new private build: this armor with the template\'s weapons, subclass, mods, artifact, fashion and notes; the template stays as it is' : f ? 'A copy of ' + esc(f.name) + ' with this armor; the source stays as it is' : 'A new build with this armor') + '">' + (f && f.kind === 'template' ? 'Save as My Build' : 'Save as New') + '</button>' +
      '<button class="ghost" type="button" data-opexp="' + set.rank + '">Export</button>';
    const game = '<button class="ghost" type="button" data-opapply="' + set.rank + '" data-opok="' + (chk.ok ? 1 : 0) + '" title="' + esc(chk.ok ? 'Review the moves, equips and mods, then confirm (nothing is sent before that)' : chk.why + '. Review only: nothing can be sent for it') + '">' + (chk.ok ? 'Apply' : 'Review plan') + '</button>';
    return cmp + '<span class="op-grp" role="group" aria-label="Save the plan (nothing changes in game)"><span class="op-grpl">Save plan</span>' + plan + '</span><span class="op-grp" role="group" aria-label="Change your gear in Destiny (reviewed)"><span class="op-grpl">In game</span>' + game + '</span>';
  }

  function setRow(set, s, eqS, o){
    o = o || {};
    const k = o.key || 'r' + set.rank, open = !!O.open[k];
    const be = baseOk(), pw = o.noActs ? '' : powerNote(set);
    const d = be ? B().compare({ stats: be.stats }, set) : eqS ? B().compare({ stats: eqS }, set) : null;
    const en = B().energyLeft(set, B().toRequest(s, { modDefs: O.modDefs }).requiredMods);
    const total = STATS.reduce((a, x) => a + set.stats[x].total, 0);
    const [sw, stip] = STATUS_W[set.status] || [set.status, ''];
    const tiles = set.items.map(x => { const r = rec(x.id);
      const t = r ? tile(r, x.slot, { label: SLOTW[x.slot] }) : tile({ id: x.id, hash: x.hash, name: x.name, rar: x.exotic ? 6 : 5, tier: x.tier, power: x.power }, x.slot);
      return '<span class="op-piece">' + t + (x.tuningChange ? '<span class="op-tag" title="Change its tuning">tune</span>' : '') + ((x.assumes || []).length ? '<span class="op-tag warn" title="' + esc(x.assumes.join(', ')) + '">MW</span>' : '') +
        (o.noActs ? '' : '<span class="op-pa"><button class="ghost" type="button" data-oppin="' + esc(x.id) + '" title="Pin this piece" aria-label="Pin ' + esc(x.name) + '"' + (s.pinned.includes(x.id) ? ' disabled' : '') + '>📌</button><button class="ghost" type="button" data-opex="' + esc(x.id) + '" title="Exclude this piece" aria-label="Exclude ' + esc(x.name) + '">⦸</button></span>') + '</span>'; }).join('');
    const stl = STATS.map(x => { const st = set.stats[x], short = !st.ignored && st.min && st.total < st.min;
      return '<span class="' + (st.ignored ? 'ign' : short ? 'short' : '') + '" title="' + esc(x + ': ' + st.total + (st.wasted ? ', ' + st.wasted + ' wasted' : '') + (st.min ? ', your minimum ' + st.min : '')) + '"><i>' + SL(x) + '</i> <b>' + st.total + '</b>' + (d ? diffHtml(d[x].diff) : '') + (st.wasted ? '<span class="op-w">−' + st.wasted + '</span>' : '') + '</span>'; }).join('') +
      '<span><i>Total</i> <b>' + total + '</b>' + (d ? diffHtml(d.Total.diff) : '') + '</span>';
    const exo = set.items.find(x => x.exotic), setsHere = {};
    for (const x of set.items){ const it = itemOf(x.id); if (it && it.setName) setsHere[it.setName] = (setsHere[it.setName] || 0) + 1; }
    const facts = [exo ? 'Exotic: ' + (exo.name || exo.hash) : 'No exotic'].concat(Object.entries(setsHere).filter(([, n]) => n >= 2).map(([nm, n]) => nm + ' ' + n + 'pc' + (n >= 4 ? ' (2 and 4 piece bonuses)' : ' (2 piece bonus)')),
      [(set.autoMods.length ? set.autoMods.length + ' stat mod' + (set.autoMods.length === 1 ? '' : 's') + ' · ' + set.autoEnergy + ' energy' : 'No stat mods needed'), 'Power ' + B().avgPower(set), (set.alternatives || []).length ? (set.alternatives.length + ' equivalent set' + (set.alternatives.length === 1 ? '' : 's')) : '']).filter(Boolean);
    return '<article class="op-set' + (open ? ' open' : '') + (o.closest ? ' closest' : '') + '" data-opset="' + esc(k) + '"><div class="op-set-h"><span class="op-rank">' + (o.closest ? '≈' : '#' + set.rank) + '</span><span class="st st-' + (set.status === 'ready' ? 'exact' : set.status === 'actionable' ? 'differs' : 'missing') + '" title="' + esc(stip) + '">' + esc(o.closest ? 'Short of your minimums' : sw) + '</span>' +
      '<span class="op-stl">' + stl + '</span><span class="spacer"></span><div class="lo-acts">' +
      '<button class="ghost" type="button" data-opmore="' + esc(k) + '" aria-expanded="' + open + '">' + (open ? 'Hide breakdown' : 'Breakdown') + '</button>' +
      (o.noActs ? '' : '<label class="dim-lbl op-cmpl"><input type="checkbox" data-opcmp="' + set.rank + '"' + (O.cmp.includes(set.rank) && !O.cmpWith ? ' checked' : '') + '> Compare results</label>' + actsHtml(set)) + '</div></div>' +
      '<div class="op-gear">' + tiles + '</div><div class="lo-chips">' + facts.map(f => '<span class="lo-chip">' + esc(f) + '</span>').join('') + (set.why.length ? '<span class="lo-chip warn" title="' + esc(set.why.join('; ')) + '">' + esc(set.why[0]) + '</span>' : '') +
        (be && !o.noActs ? '<span class="lo-chip op-trade" title="Stats you did not ignore, against the original build. A higher total alone is not an improvement.">' + esc(tradeNote(set, be, s)) + '</span>' : '') +
        (o.noActs ? '' : needsChip(set)) + (pw ? '<span class="lo-chip warn op-pw" title="Average armor power of this result. Set Min power in Armor filters to leave out low power pieces.">' + esc(pw) + '</span>' : '') + '</div>' +
      (open ? breakdownHtml(set, en) : '') + '</article>';
  }
  // ready to apply as is, or only after changes in game (energy with the mods already plugged), apart from theoretical
  function needsChip(set){ const c = checkOf(set); return c.energy ? '<span class="lo-chip warn op-needs" title="' + esc(c.why) + '">Needs changes in game: ' + esc(c.over.map(x => SLOTW[x.slot] + ' ' + x.total + '/' + x.cap + ' energy').join(', ')) + '</span>' : ''; }
  function breakdownHtml(set, en){
    const row = (x, st) => '<tr><th scope="row">' + SL(x) + '</th><td>' + st.armor + '</td><td>' + (st.requiredMods || '') + '</td><td>' + (st.modifiers || '') + '</td><td>' + (st.conditional ? st.conditional + (st.ignored ? '' : '') : '') + '</td><td>' + (st.autoMods ? '+' + st.autoMods : '') + '</td><td><b>' + st.total + '</b></td><td>' + (st.wasted || '') + '</td><td>' + (st.ignored ? 'ignored' : (st.min || 0) + ' to ' + st.max) + '</td></tr>';
    const mods = set.placement.map(p => { const m = O.modDefs[p.hash] || (set.autoMods.find(a => a.hash === p.hash) || {}); const nm = (O.modDefs[p.hash] && O.modDefs[p.hash].name) || (m.stat ? '+' + m.value + ' ' + m.stat : 'Unknown mod'); return SLOTW[p.slot] + ': ' + nm; });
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
  // one side of a comparison: label, stats, armor copies and their average power
  function cmpSide(kind, set){
    if (kind === 'base'){ const be = baseOk(); if (!be) return null; const ids = Object.fromEntries(Object.entries(O.from.base.ids).filter(([sl]) => ASLOTS.includes(sl))); return { label: 'Original build', stats: be.stats, ids, power: avgOf(Object.values(ids)) }; }
    if (kind === 'eq'){ const c = charOf(settings().cls), e = c && O.equippedSets[c.id]; if (!e || !e.ok) return null; return { label: 'Equipped now', stats: e.stats, ids: e.ids, power: avgOf(Object.values(e.ids)) }; }
    return { label: 'Result #' + set.rank, stats: set.stats, ids: Object.fromEntries(set.items.map(x => [x.slot, x.id])), power: B().avgPower(set) };
  }
  function cmpHtml(s, sets, eqS){
    const pick = O.cmp.map(r => sets.find(x => x.rank === r)).filter(Boolean);
    if (!pick.length) return '';
    const be = baseOk();
    const a = pick.length === 2 ? cmpSide('set', pick[0]) : cmpSide(O.cmpWith === 'eq' || !be ? 'eq' : 'base'), b = cmpSide('set', pick.length === 2 ? pick[1] : pick[0]);
    if (!a) return '<div class="op-cmp dim-lbl" id="opCmp">Nothing to compare with: ' + (O.cmpWith === 'eq' ? 'equipped armor not read' : 'the original build\'s stats are not calculated') + '.</div>';
    const d = B().compare(a, b), cols = STATS.concat('Total');
    const pv = (a.power != null && b.power != null) ? b.power - a.power : null;
    const slotRow = sl => { const x = a.ids[sl], y = b.ids[sl], rx = x && rec(x), ry = y && rec(y);
      return '<tr><th scope="row">' + SLOTW[sl] + '</th><td>' + (rx ? tile(rx, sl) + ' <span class="dim-lbl">' + esc(rx.name) + ' · ' + (rx.power || '–') + '</span>' : '–') + '</td><td>' + (ry ? tile(ry, sl) + ' <span class="dim-lbl">' + esc(ry.name) + ' · ' + (ry.power || '–') + '</span>' : '–') + '</td><td>' + (x && x === y ? 'same' : 'differs') + '</td></tr>'; };
    return '<div class="op-cmp" id="opCmp"><b>Compare ' + esc(a.label) + ' and ' + esc(b.label) + '</b> <span class="dim-lbl">differences are the second minus the first</span><div class="op-tw"><table class="op-tbl"><thead><tr><th></th>' + cols.map(x => '<th>' + (STATS.includes(x) ? SL(x) : x) + '</th>').join('') + '<th>Power</th></tr></thead><tbody>' +
      '<tr><th scope="row">' + esc(a.label) + '</th>' + cols.map(x => '<td>' + fmt(d[x].a) + '</td>').join('') + '<td>' + fmt(a.power) + '</td></tr><tr><th scope="row">' + esc(b.label) + '</th>' + cols.map(x => '<td>' + fmt(d[x].b) + ' ' + diffHtml(d[x].diff) + '</td>').join('') + '<td>' + fmt(b.power) + ' ' + diffHtml(pv) + '</td></tr></tbody></table></div>' +
      '<div class="op-tw"><table class="op-tbl op-cmpg"><thead><tr><th>Slot</th><th>' + esc(a.label) + '</th><th>' + esc(b.label) + '</th><th></th></tr></thead><tbody>' + ASLOTS.map(slotRow).join('') + '</tbody></table></div></div>';
  }
  function resultsHtml(s){
    const r = O.result;
    const c = charOf(s.cls), e = c && O.equippedSets[c.id], eqS = e && e.ok ? e.stats : null;
    let h = eqRow(s) + baseRow() + (O.saved ? savedHtml() : '');
    if (!r) return h + (O.run ? '' : O.autoOnce ? '<div class="lo-empty">The search starts as soon as your armor and the build\'s mods are read.</div>' : '<div class="lo-empty">Set your goals on the left' + (s.autoRun ? '; the search runs a moment after you change a setting, or' : ' and') + ' press <b>Optimize</b>. Nothing runs while you type.</div>');
    h += '<h3 class="op-h" id="opResH">Optimized results</h3>' + statusLine(r);
    if (r.sets && r.sets.length){
      const be = baseOk();
      const all = B().sortSets(r.sets, s.sort, e && e.ids);
      const sorted = be && O.improvedOnly ? all.filter(x => improved(x, be, s)) : all;
      h += '<div class="op-tools"><label class="op-f">Sort ' + sel('opSort', [['objective', 'By your ranking'], ['power', 'Highest power'], ['changes', 'Fewest changes from equipped'], ['energy', 'Least mod energy']], s.sort, 'Sort results') + '</label>' +
        '<label class="dim-lbl"><input type="checkbox" id="opWithGear"' + (O.withGear ? ' checked' : '') + '> Save with ' + esc(c ? c.name : 'the character') + '\'s equipped weapons and subclass</label>' +
        (s.sort !== 'objective' ? '<span class="dim-lbl">Reorders the same ' + r.sets.length + ' results; # is the rank by your settings.</span>' : '') +
        (be ? '<label class="dim-lbl" title="Improved: no stat you did not ignore is lower than the build\'s, and at least one is higher"><input type="checkbox" id="opImproved"' + (O.improvedOnly ? ' checked' : '') + '> Show only improved builds (' + all.filter(x => improved(x, be, s)).length + ' of ' + all.length + ')</label>' : '') +
        '<span class="dim-lbl">Differences are against ' + (be ? 'the original build' : 'what is equipped') + '.</span></div>' +
        (r.sets.some(x => powerNote(x)) ? '<div class="dim-lbl op-warn" id="opPowWarn">Some results lower your armor power. Power is not a stat goal: <button class="ghost" type="button" id="opPowFind">Set a minimum power</button></div>' : '');
      if (be && O.improvedOnly && !sorted.length) h += '<div class="lo-empty">No result beats the build on every stat you did not ignore. Untick the filter to see them all.</div>';
      h += cmpHtml(s, r.sets, eqS);
      h += sorted.slice(0, O.page).map(x => setRow(x, s, eqS)).join('');
      if (sorted.length > O.page) h += '<button class="ghost op-more" type="button" id="opMore">Show ' + Math.min(PAGE, sorted.length - O.page) + ' more (' + (sorted.length - O.page) + ' left)</button>';
      return h;
    }
    if (r.status === 'infeasible' || r.status === 'incomplete'){
      h += (r.why && r.why.length ? '<ul class="li-list warn op-why">' + r.why.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul>' : '');
      const att = r.bestAttainable || {};
      h += '<div class="op-tw"><table class="op-tbl"><caption class="dim-lbl">' + esc(r.bestAttainableNote || '') + '</caption><thead><tr><th></th>' + STATS.map(x => '<th>' + SL(x) + '</th>').join('') + '</tr></thead><tbody><tr><th scope="row">Armor alone</th>' + STATS.map(x => '<td>' + (att[x] ? att[x].armor : '–') + '</td>').join('') + '</tr><tr><th scope="row">With stat mods</th>' + STATS.map(x => '<td>' + (att[x] ? att[x].withMods : '–') + '</td>').join('') + '</tr><tr><th scope="row">Your minimum</th>' + STATS.map(x => '<td>' + (s.stats[x].ignore ? 'ignored' : s.stats[x].min) + '</td>').join('') + '</tr></tbody></table></div>';
      if (O.sugg.length) h += '<div class="op-sugg" id="opSugg"><b>What you could change</b> <span class="dim-lbl">Nothing changes until you pick one. Then press Optimize, or use Apply and optimize.</span><ol>' + O.sugg.map(g => '<li>' + esc(g.text) + (g.patch ? ' <button class="ghost" type="button" data-opsug="' + esc(g.id) + '">Apply</button><button class="ghost" type="button" data-opsugrun="' + esc(g.id) + '">Apply and optimize</button>' : '') + '</li>').join('') + '</ol></div>';
      if (r.closest && r.closest.sets && r.closest.sets.length) h += '<div class="dim-lbl op-closest">' + esc(r.closest.note) + ' They are not valid for your minimums and cannot be saved from here.</div>' + r.closest.sets.map(x => setRow(x, s, eqS, { closest: true, noActs: true, key: 'c' + x.rank })).join('');
    }
    return h;
  }

  /* ---------- events ---------- */
  const sets = () => (O.result && O.result.sets) || [];
  const setByRank = r => sets().find(x => x.rank === +r);
  // Save as New (Save as My Build for a template): a new draft in the editor with an editable name; nothing is saved
  // until you press Save there. The source stays as it is. Mods of the build the optimizer could not use are kept.
  function saveResult(rank){
    const set = setByRank(rank); if (!set) return;
    const s = settings(), c = charOf(s.cls), f = O.from;
    const ctx = { manifest: state.manVer, account: state.acct ? { membershipType: state.acct.membershipType, membershipId: String(state.acct.membershipId) } : null, sockets: state.snap.sockets, readAt: O.itemsAt };
    if (f && !O.withGear){
      // 05H hotfix: a copy of the whole source (weapons and perks, subclass, artifact, fashion, notes, tags kept), armor replaced
      const k = keepFrom(f), src = JSON.parse(JSON.stringify(f.build));
      if (f.form === 'template'){   // your own build from a template: owned form, your account, copies resolved as you picked them
        src.form = L.FORM.OWNED; src.account = ctx.account;
        src.items = (src.items || []).filter(x => ASLOTS.includes(x.slot) && x.equip !== false).concat(k.extra.map(x => L.itemRef(Object.assign({ equip: true }, x), L.FORM.OWNED)));
        src.subclass = k.subclass;
      }
      const lo = L.clone(L.normalize(B().mergeResult(src, set, s, { sockets: state.snap.sockets, keepMods: modReport(f).keep })));
      lo.name = (f.name + (f.form === 'template' ? '' : ' - Optimized')).slice(0, 80);
      lo.provenance = Object.assign({}, lo.provenance, { source: 'optimizer', readAt: O.itemsAt || null });
      openEditor(lo, null);
      return;
    }
    if (O.withGear && c){
      const eq = state.snap.equipped[c.id] || {};
      ctx.extra = L.WEAPON_SLOTS.filter(sl => eq[sl]).map(sl => { const r = rec(eq[sl]); return { slot: sl, hash: r.hash, id: r.id, sockets: state.snap.sockets[r.id] || null }; });
      if (eq.subclass){ const r = rec(eq.subclass); if (r) ctx.subclass = L.subclassFrom(r.hash, r.id, state.snap.sockets[r.id], h => catOf(h) || (state.plugDefs[h] || {}).c || ''); }
      if (f) ctx.keepMods = modReport(f).keep;
    }
    const lo = B().resultToBuild(set, s, ctx);
    openEditor(lo, null);
  }
  // what a result keeps from its source build: weapons and subclass. An owned build: its exact copies (or the copy you
  // picked for one missing from the read). A template: definitions only, except a copy you picked yourself, so a
  // template never turns into exact private references without you choosing them.
  function keepFrom(f){
    const tpl = f.form === 'template', b = f.build, rows = f.base.rows;
    const extra = (b.items || []).map((x, i) => [x, i]).filter(([x]) => !ASLOTS.includes(x.slot) && x.slot !== 'unplaced').map(([x, i]) => {
      const row = rows.find(r => r.i === i), id = row && row.how === 'picked' ? row.id : tpl ? null : x.id;
      return { slot: x.slot, hash: id && rec(id) ? rec(id).hash : x.hash, equip: x.equip !== false, id: id || null, res: id ? (tpl || (row && row.how === 'picked') ? 'exact' : x.res) : 'definition', sockets: id ? (tpl || (row && row.how === 'picked') ? (state.snap.sockets || {})[id] || null : x.sockets) : null, plugs: x.plugs };
    });
    const sub = b.subclass && b.subclass.hash ? Object.assign({}, b.subclass, tpl ? { id: null } : {}) : null;
    return { extra, subclass: sub };
  }
  function savedHtml(){ const v = O.saved; return '<div class="op-saved" id="opSaved" role="status">' + esc((v.kind === 'update' ? 'Updated "' : 'Saved "') + v.name + '" (revision ' + v.rev + '). Nothing changed in game.') + ' <button class="ghost" type="button" data-opgoto="' + esc(v.id) + '">Open in Loadouts</button></div>'; }
  function noteSaved(b, kind){ if (!b) return; if (kind === 'update' && O.from && O.from.id === b.id){ O.from.rev = b.rev; try { O.from.build = JSON.parse(JSON.stringify(b)); } catch (e){ /* kept as it was */ } O.from.picks = {}; } O.saved = { id: b.id, name: b.name, rev: b.rev, kind: kind || 'new' }; if (view() === 'optimizer') draw(); }
  // the preview shown before Update Current Build: old and new armor, stats, power, mods, tuning and assumptions
  function updatePreview(b, set){
    const s = settings(), be = baseOk(), old = {}; for (const x of b.items) if (ASLOTS.includes(x.slot) && x.equip !== false) old[x.slot] = x;
    const nm = id => { const r = rec(id); return r ? r.name + ' (' + (r.power || '–') + ')' : 'not in this read'; };
    const lines = set.items.map(x => '  ' + (SLOTW[x.slot] || x.slot) + ': ' + (old[x.slot] && old[x.slot].id === x.id ? 'unchanged' : (old[x.slot] && old[x.slot].id ? nm(old[x.slot].id) : 'none') + ' → ' + (x.name || 'piece') + ' (' + (x.power || '–') + ')'));
    const st = be ? STATS.map(x => x + ' ' + be.stats[x].total + ' → ' + set.stats[x].total).join(', ') + ' · Total ' + be.total + ' → ' + STATS.reduce((a, x) => a + set.stats[x].total, 0) : 'original stats not calculated';
    const ids = Object.values(B().armorIds(b)), pw = avgOf(ids);
    const mr = O.from ? modReport(O.from) : { keep: [] };
    const tune = set.items.filter(x => x.tuningChange), asm = set.items.flatMap(x => x.assumes || []);
    const exoOld = (b.items.find(x => ASLOTS.includes(x.slot) && x.equip !== false && ((state.defs || {})[x.hash] || {}).tier === 6) || {}).hash, exoNew = (set.items.find(x => x.exotic) || {});
    const over = energyOver(set);
    return 'Update "' + b.name + '" (revision ' + b.rev + ') with result #' + set.rank + '?\n\nExotic: ' + (exoOld ? ((state.defs || {})[exoOld] || {}).n || 'exotic ' + exoOld : 'none') + ' → ' + (exoNew.name || (exoNew.hash ? 'exotic ' + exoNew.hash : 'none')) + '\n\nArmor:\n' + lines.join('\n') +
      '\n\nStats: ' + st + '\nAverage armor power: ' + (pw || '–') + ' → ' + B().avgPower(set) +
      '\nMods: ' + (set.autoMods || []).length + ' stat mods placed per piece, ' + s.requiredMods.length + ' required mods' + (mr.keep.length ? ', ' + mr.keep.length + ' other mods of the build the search does not use (unreadable, not armor mods, over the limit, not required now) kept as they are' : '') +
      '\nStat goals and optimizer choices: the current settings' +
      (tune.length ? '\nTuning to change in game yourself: ' + tune.map(x => x.name || SLOTW[x.slot]).join(', ') : '') +
      (set.status === 'theoretical' ? '\nTheoretical: ' + ((set.why || [])[0] || 'assumes upgrades') + (asm.length ? ' (' + [...new Set(asm)].join(', ') + ')' : '') + '. Saved as a plan only.' : '') +
      (asm.length ? '\nUpgrades this plan assumes (do them in game): ' + [...new Set(asm)].join(', ') : '') +
      (over.length ? '\nBefore it can be applied in game: ' + over.map(x => x.label + ': ' + x.why).join('; ') : '') +
      '\n\nWeapons and their perks, subclass and fragments, artifact, fashion, name, notes and tags stay as they are, and every other field. This saves the plan only: nothing changes in Destiny until you choose Apply in game and confirm its review.';
  }
  /* Use This Armor (05H hotfix): the result's armor, exotic, mods and goals into the open Studio draft, as one undoable
     edit, after a preview; then back to the Studio. The draft keeps every unsaved change; nothing is saved or sent. */
  async function useResult(rank){
    const set = setByRank(rank), f = O.from; if (!set || !f || f.kind !== 'studio') return;
    const D = state.draft;
    if (!D || D !== f.studioDraft || D.owner !== owner() || owner() !== state.owner){ setStatus('The Studio draft this search came from is closed (or the account changed). Use Save as New instead.', true); return; }
    const c = checkOf(set);
    if (c.stale){ setStatus(c.why + '. Nothing was changed.', true); return; }
    const txt = updatePreview(Object.assign({}, D.lo, { name: D.lo.name || 'Studio draft', rev: D.base ? D.base.rev : 0 }), set)
      .replace(/^Update "([^"]*)" \(revision [^)]*\) with result/, 'Put result').replace('?\n\n', ' into the Studio draft "$1"?\n\n'.replace('$1', D.lo.name || 'draft'))
      .replace('This saves the plan only', 'The draft stays unsaved until you choose Save; nothing is saved now');
    if (!(await uiConfirm({ title: 'Use result #' + set.rank + ' in the Studio draft', body: txt, ok: 'Use This Armor' }))) return;
    if (state.draft !== D || O.from !== f) return;
    const s = settings();
    edit(lo => { const m = B().mergeResult(lo, set, s, { sockets: state.snap.sockets || {}, keepMods: modReport(f).keep }); for (const k of Object.keys(m)) lo[k] = m[k]; });
    resumeStudio('Result #' + set.rank + ' is in the draft (armor, exotic, mods and goals). Not saved yet: Undo takes it back.');
  }
  // Update Current Build (05L): this result's armor, exotic, mods and goals go into an UNSAVED Studio draft of the private source
  // build (same id, same revision). The preview is shown in the Studio; nothing is written until Update Current Build (the
  // Studio's own save: account, build and revision checked again in storage at commit, never last write wins) or Save as New.
  // Templates are never updated here.
  async function updateFromResult(rank){
    const set = setByRank(rank), f = O.from; if (!set || !f || O.saving) return;
    if (f.kind !== 'private'){ setStatus(f.kind === 'template' ? 'An imported template holds item definitions, not your copies: updating it with this armor would lose which copies the result uses. Use Save as My Build; the template stays as it is.' : 'This source is not a saved build. Use Save as New.', true); return; }
    const aun = armorUnres(f); if (aun.length){ setStatus('Resolve ' + aun.map(u => u.label).join(', ') + ' of "' + f.name + '" first. Nothing was saved.', true); return; }
    const own0 = owner();
    if (own0 !== state.owner){ setStatus('The signed-in account changed. Nothing was saved.', true); return; }
    const b = (state.builds || []).find(x => x.id === f.id);
    if (!b){ setStatus('That build is gone. Use Save as New.', true); return; }
    if (b.rev !== f.rev){ setStatus('"' + b.name + '" changed since you opened it (now revision ' + b.rev + '). Nothing was saved. Open it in the optimizer again, or use Save as New.', true); return; }
    const c = checkOf(set); if (c.stale){ setStatus(c.why + '. Nothing was changed.', true); return; }
    const s = settings();
    let nb; try { nb = L.normalize(B().mergeResult(L.normalize(b), set, s, { sockets: state.snap.sockets || {}, keepMods: modReport(f).keep })); } catch (e){ setStatus('Could not prepare the update: ' + e.message, true); return; }
    const text = updatePreview(b, set).replace(/^Update "[^"]*" \(revision [^)]*\) with result #\d+\?\n\n/, '').replace(/\n\nWeapons and their perks[\s\S]*$/, '\n\nWeapons and their perks, subclass and fragments, artifact, fashion, name, notes and tags stay as they are.');
    window.openProposal(nb, b, { rank: set.rank, text, source: 'result' });   // the Studio is drawn over the page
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
    // a result of an older search, an older inventory read or other settings is never applied (05F)
    if (set.gen != null && set.gen !== O.resultGen) return { ok: false, stale: true, why: 'A newer search replaced this result: optimize again' };
    if (set.gen != null && O.resultAt !== O.itemsAt) return { ok: false, stale: true, why: 'Your inventory was read again since this result: optimize again' };
    if (set.gen != null && O.resultSig !== sig(settings())) return { ok: false, stale: true, why: 'Settings changed since this result: optimize again' };
    if (set.gen != null && O.resultChar !== charKey(settings().cls)) return { ok: false, stale: true, why: 'Another character is selected since this result (its equipped gear and fragments differ): optimize again' };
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
    // 05H hotfix: the same energy projection Apply uses (ApplyLoadout.modProjection): the engine counts a piece's whole
    // capacity, but mods already plugged in sockets this result does not fill stay plugged (the app never removes them)
    const over = energyOver(set);
    if (over.length) return { ok: false, needs: true, energy: true, over, why: 'Needs changes in game first: ' + over.map(x => x.label + ': ' + x.why).join('; ') };
    return { ok: true, stats: r.stats, total: r.total };
  }
  // per piece of a result: the Apply energy projection with what is plugged now (empty when every piece fits or the read
  // has no sockets; Apply checks again anyway)
  function energyOver(set){
    const R = state.alRead, AL = window.ApplyLoadout; if (!R || !R.socketsKnown || !AL || !AL.modProjection) return [];
    const out = [];
    for (const x of set.items){
      const r = R.items[x.id], want = (set.placement || []).filter(p => p.slot === x.slot).map(p => ({ hash: p.hash }));
      if (!r || !r.sockets || !want.length) continue;
      const P = AL.modProjection(r, want, O.full, { owned: R.owned });
      if (P.over) out.push({ slot: x.slot, label: SLOTW[x.slot] + ' (' + (x.name || 'piece') + ')', why: P.bad, total: P.total, cap: P.cap, kept: P.kept });
    }
    return out;
  }
  function exportResult(rank){ const set = setByRank(rank); if (!set) return; const s = settings(); openExport(B().resultToBuild(set, s, { manifest: state.manVer, account: null, sockets: state.snap.sockets })); }
  /* The source build resolved against your read (the Original build baseline). An owned build: its exact references
     (a copy missing from this read stays unresolved until you pick another one). A template: the copy you picked, else
     the only copy you own of that item; two or more copies, another version or none stay unresolved, never guessed
     (LoadoutIO.resolve). picks: {itemIndex: instanceId} from the copy picker. Only used for stats, comparison, Save and
     Apply of results; nothing is saved here. */
  function baseline(b, picks){
    picks = picks || {};
    const out = { lo: b, unresolved: [], ids: {}, rows: [] }, IO = window.LoadoutIO, tpl = b.form === 'template';
    const label = x => L.SLOT_LABEL[x.slot] || SLOTW[x.slot] || x.slot;
    if (!IO || !state.snap){ b.items.forEach((x, i) => { if (x.slot === 'unplaced') return; const row = { i, slot: x.slot, hash: x.hash, equip: x.equip !== false, id: null, how: '', reason: 'not read yet', cands: [], label: label(x) }; out.rows.push(row); if (row.equip) out.unresolved.push(row); }); return out; }
    const m = IO.resolve({ tpl: b, ids: b.items.map(x => !tpl && x.res === 'exact' && x.id ? String(x.id) : null) }, state.snap, state.defs || {});
    const items = b.items.map((x, i) => {
      if (x.slot === 'unplaced') return x;
      const r = m.rows[i], pk = picks[i] && r.cands.some(c => c.id === picks[i]) ? picks[i] : null;
      let id = null, how = '';
      if (pk){ id = pk; how = 'picked'; }
      else if (r.status === 'exact'){ id = r.chosen; how = 'exact'; }
      else if (tpl && r.cands.length === 1 && r.status !== 'reissue'){ id = r.cands[0].id; how = 'only'; }
      const n = r.cands.length;
      const reason = id ? '' : !tpl && x.id ? 'the saved copy is not in this read' + (n ? ': pick one of ' + n + ' other cop' + (n === 1 ? 'y' : 'ies') : '') :
        n > 1 ? n + ' copies: pick one' : r.status === 'reissue' ? 'another version owned: pick it to use it' : n === 1 ? 'one copy: confirm it' : 'not owned';
      const row = { i, slot: x.slot, hash: x.hash, equip: x.equip !== false, id, how, reason, cands: r.cands, status: r.status, label: label(x) };
      out.rows.push(row);
      if (id){ if (row.equip) out.ids[x.slot] = id; } else if (row.equip) out.unresolved.push(row);
      return Object.assign({}, x, { id: id || null, res: id ? 'exact' : 'definition' });
    });
    out.lo = Object.assign({}, b, { items });
    return out;
  }
  // the fragments of the source build's own subclass (never what a character has equipped now)
  function buildFrags(f){ const fr = (f.build.subclass && f.build.subclass.fragments) || []; return !fr.length ? [] : f.frags || null; }
  // memoized: one evaluation per read, resolution, fragments and mod definitions (it is drawn on every result row)
  let beMemo = null;
  function baseEval(){
    const f = O.from; if (!f || !O.items) return null;
    const b = f.base, k = [O.itemsAt, f.frags ? 1 : 0, Object.keys(O.modDefs).length, Object.keys(O.full).length, f.rev].join('|');
    if (beMemo && beMemo.b === b && beMemo.k === k && beMemo.items === O.items) return beMemo.v;
    const v = baseEvalNow(f);
    beMemo = { b, k, items: O.items, v };
    return v;
  }
  function baseEvalNow(f){
    const aun = armorUnres(f);
    if (aun.length) return { fail: true, ok: false, reason: aun.map(u => u.label).join(', ') + ' not resolved' };
    const fr = buildFrags(f), r = evalBuild(f.base.lo, { modifiers: fr || [] });
    if (!r) return null;
    if (!r.ok) return Object.assign({ fail: true }, r);
    r.fragsW = !(f.build.subclass && (f.build.subclass.fragments || []).length) ? 'no fragments (the build lists none)' : fr ? 'the fragments of the build\'s subclass' : 'no fragments (the build\'s fragment definitions are not read yet)';
    return r;
  }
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
    // duplicates are kept (two copies of a mod are two mods); only what the settings do not hold yet is added
    const s = settings(), have = s.requiredMods.slice();
    for (const h of req){ const i = have.indexOf(h); if (i >= 0) have.splice(i, 1); else s.requiredMods.push(h); }
    s.requiredMods = s.requiredMods.slice(0, 15); O.s = B().normalizeSettings(s);
    B().saveSettings(store(), owner(), O.s); draw();
    maybeAuto();
  }
  function fromBuildOpen(b, opts){
    opts = opts || {};
    stopRun('new source build');
    O.s = B().fromBuild(b, settings()); O.result = null; O.cmp = []; O.cmpWith = null; O.page = PAGE; O.saved = null; O.resolving = null; O.resQ = '';
    let frags = null;
    window.Loadouts.resortSubclass(b.subclass, h => (((O.full[h] || {}).plug) || {}).plugCategoryIdentifier || ((state.plugDefs || {})[h] || {}).c);
    const fr = (b.subclass && b.subclass.fragments) || [];
    if (fr.length){ const defs = fr.map(h => O.full[h]).filter(Boolean); frags = defs.length === fr.length ? MR().modifiersFromPlugs(defs, { cls: b.cls }) : null; if (!frags) O.s.subclass = 'equipped'; }
    const notes = B().fromBuildNotes(b);
    // the build's own exotic armor piece when it never stored one (older builds)
    if (O.s.exotic.mode !== 'hash'){ const ex = b.items.find(x => ASLOTS.includes(x.slot) && x.equip !== false && ((state.defs || {})[x.hash] || {}).tier === 6); if (ex) O.s.exotic = { mode: 'hash', hash: ex.hash }; }
    // a search from an open Studio draft returns to it (Use This Armor); a saved private build or a template otherwise
    const kind = opts.studio ? 'studio' : b.form === 'template' ? 'template' : (state.builds || []).some(x => x.id === b.id && x.rev === b.rev) ? 'private' : 'draft';
    const f = O.from = { id: b.id, rev: b.rev, name: b.name, form: b.form, kind, studioDraft: opts.studio ? opts.draft || null : null, cls: b.cls, source: (b.provenance || {}).source || '', build: JSON.parse(JSON.stringify(b)), frags, notes, picks: {},
      modsPending: !(b.optimizer && Array.isArray(b.optimizer.requiredMods)) && Array.isArray(b.mods) && b.mods.length > 0,
      _b: null, get base(){ const k = JSON.stringify(this.picks) + '|' + this.rev; if (!this._b || this._b.snap !== state.snap || this._b.k !== k) this._b = Object.assign(baseline(this.build, this.picks), { snap: state.snap, k }); return this._b; } };
    // the build's fragment definitions, for its own stats (read once; the search setting stays yours)
    if (fr.length && !frags) fullDefs(fr, '').then(() => { if (O.from !== f) return; const defs = fr.map(h => O.full[h]).filter(Boolean); if (defs.length === fr.length){ f.frags = MR().modifiersFromPlugs(defs, { cls: b.cls }); draw(); } }).catch(() => {});
    O.improvedOnly = false;
    O.autoOnce = true;   // one search as soon as everything is read: no second Optimize click
    B().saveSettings(store(), owner(), O.s);
    fromMods();
    if (location.hash !== '#optimizer') location.hash = '#optimizer'; else draw();
    maybeAuto();
  }
  async function updateBuild(){
    const f = O.from; if (!f) return;
    const b = (state.builds || []).find(x => x.id === f.id);
    if (!b){ setStatus('That build is gone.', true); return; }
    if (b.rev !== f.rev){ setStatus('The build changed since you opened it (revision ' + b.rev + '). Open it in the optimizer again.', true); return; }
    const nb = Object.assign(L.normalize(b), B().buildFields(settings(), { template: b.form === 'template' }));
    window.openProposal(nb, b, { rank: 0, text: 'Stat goals and optimizer choices: the current search settings are written into "' + b.name + '" (revision ' + b.rev + ').\n\nIts gear, name and notes stay as they are. Nothing changes in game.', source: 'goals' });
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
    // 05H visual controls: a segment sets its mirror select and fires its change (onChange commits, as before)
    if ((x = q('[data-opseg]'))){ const v = x.dataset.opseg, i = v.indexOf(':'), m = $(v.slice(0, i)); if (m && m.value !== v.slice(i + 1)){ m.value = v.slice(i + 1); m.dispatchEvent(new Event('change', { bubbles: true })); } focusSeg(v); return; }
    if ((x = q('[data-opexm]'))){ const s = settings(), mode = x.dataset.opexm; if (s.exotic.mode !== mode) commit(Object.assign({}, s, { exotic: { mode, hash: null } })); focusSeg('opExoMode:' + mode); return; }
    if ((x = q('[data-opexpick]'))){ openExoticPicker(x); return; }
    if ((x = q('#opSetPick'))){ openSetPicker(x); return; }
    if ((x = q('#opModPick'))){ openModPicker(x); return; }
    if ((x = q('[data-opmv]'))){ const [st, d] = x.dataset.opmv.split(':'); commit(B().moveStat(settings(), st, +d)); const b = document.querySelector('[data-opmv="' + st + ':' + d + '"]'); if (b && !b.disabled) b.focus(); return; }
    if (q('#opGo')){ go(); return; }
    if (q('#opRetry')){ if (O.again) O.again(); return; }
    if ((x = q('[data-opresolve]'))){ O.resolving = +x.dataset.opresolve; O.resQ = ''; draw(); const r = document.getElementById('opResolver'); if (r) r.scrollIntoView({ block: 'nearest' }); return; }
    if ((x = q('[data-oppick]'))){ const f = O.from; if (!f) return; const v = x.dataset.oppick, i = +v.slice(0, v.indexOf(':')), id = v.slice(v.indexOf(':') + 1); if (id) f.picks[i] = id; else delete f.picks[i]; O.resolving = id ? null : i; draw(); return; }
    if (q('#opResClose')){ O.resolving = null; draw(); return; }
    if ((x = q('[data-opcmpe]'))){ const r = +x.dataset.opcmpe; O.cmp = O.cmp.length === 1 && O.cmp[0] === r && O.cmpWith === 'eq' ? [] : [r]; O.cmpWith = 'eq'; draw(); const c = document.getElementById('opCmp'); if (c) c.scrollIntoView({ block: 'nearest' }); return; }
    if ((x = q('[data-oppow]'))){ commit(Object.assign({}, settings(), { minPower: +x.dataset.oppow || 0 })); return; }
    if (q('#opPowFind')){ O.sec.filters = true; draw(); const p = document.getElementById('opPower'); if (p){ p.scrollIntoView({ block: 'center' }); p.focus(); } return; }
    if ((x = q('[data-opgoto]'))){ const id = x.dataset.opgoto; location.hash = '#loadouts'; setTimeout(() => { const el = document.querySelector('[data-build="' + CSS.escape(id) + '"]'); if (el){ el.scrollIntoView({ block: 'center' }); el.classList.add('lo-flash'); } }, 300); return; }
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
    if ((x = q('[data-opworkers]'))){ AO().setWorkerProfile(x.dataset.opworkers); draw(); return; }   // preference only: no search starts
    if (q('#opClearAll')){ resetSettings(B().clearAll(settings())); return; }
    if (q('#opReset')){ if (!confirm('Reset every optimizer search setting for ' + CLS[settings().cls] + ' to the defaults?' + (O.from ? '\n\nOnly the search settings change. "' + O.from.name + '" stays attached and is never changed; use Detach to stop using it.' : '') + '\nNothing changes in game.')) return; resetSettings(B().resetDefaults(settings())); return; }
    if (q('#opFromClear')){ O.from = null; O.autoOnce = false; O.resolving = null; draw(); return; }
    if (q('#opUpdBuild')){ updateBuild(); return; }
    if (q('#opSaveSet')){ saveSettingsBuild(); return; }
    if (q('#opMore')){ O.page += PAGE; draw(); return; }
    if ((x = q('[data-opsave]'))){ saveResult(x.dataset.opsave); return; }
    if ((x = q('[data-opupd]'))){ updateFromResult(x.dataset.opupd); return; }
    if ((x = q('[data-opuse]'))){ useResult(x.dataset.opuse); return; }
    if (q('#opBackStudio')){ resumeStudio(''); return; }
    if ((x = q('[data-opapply]'))){ applyResult(x.dataset.opapply); return; }
    if ((x = q('[data-opcmpb]'))){ const r = +x.dataset.opcmpb; O.cmp = O.cmp.length === 1 && O.cmp[0] === r && O.cmpWith === 'base' ? [] : [r]; O.cmpWith = 'base'; draw(); const c = document.getElementById('opCmp'); if (c) c.scrollIntoView({ block: 'nearest' }); return; }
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
    if (d.opcmp){ const r = +d.opcmp, base = O.cmpWith ? [] : O.cmp; O.cmpWith = null; O.cmp = t.checked ? base.filter(y => y !== r).concat(r).slice(-2) : base.filter(y => y !== r); draw(); return; }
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
      case 'opSort': commit(Object.assign({}, s, { sort: t.value }), { noAuto: true }); return;
      case 'opAutoRun': commit(Object.assign({}, s, { autoRun: t.checked }), { noAuto: !t.checked }); return;
      case 'opWithGear': O.withGear = t.checked; return;
      case 'opImproved': O.improvedOnly = t.checked; draw(); return;
    }
  }
  // typing never runs a search by itself: the search box is saved 300 ms after you stop typing, then Auto optimize (if on)
  // waits its own 400 ms; the copy picker and piece picker filters never search
  function onInput(e){
    if (view() !== 'optimizer') return;
    const t = e.target;
    if (t.id === 'opSearch'){ O.s = B().normalizeSettings(Object.assign({}, settings(), { search: t.value })); clearTimeout(saveT); saveT = setTimeout(() => { B().saveSettings(store(), owner(), O.s); const b = $('opBar'), m = $('opBarMeta'); if (m) m.remove(); if (b){ b.outerHTML = barHtml(O.s); watchBar(); } autoSchedule(); }, 300); return; }
    if (t.id === 'opPickQ'){ O.pickQ = t.value; draw(); return; }
    if (t.id === 'opResQ'){ O.resQ = t.value; draw(); return; }
    if (t.dataset.oprmin || t.dataset.oprmax){
      const k = t.dataset.oprmin || t.dataset.oprmax, n = $(t.dataset.oprmin ? 'opMin' + k : 'opMax' + k), box = t.closest('.op-dual');
      // one track, two thumbs: the minimum never passes the maximum (the other thumb is pushed, as the committed change does)
      if (box){ const lo = box.querySelector('[data-oprmin]'), hi = box.querySelector('[data-oprmax]');
        if (+lo.value > +hi.value){ if (t === lo) hi.value = lo.value; else lo.value = hi.value; const o = $(t === lo ? 'opMax' + k : 'opMin' + k); if (o) o.value = t === lo ? hi.value : lo.value; }
        lo.classList.toggle('top', t === lo); box.style.setProperty('--lo', +lo.value / 2); box.style.setProperty('--hi', +hi.value / 2); }
      if (n) n.value = t.value;
    }
  }
  // after a redraw the clicked segment is a new node: focus goes to its replacement
  function focusSeg(v){ const i = v.indexOf(':'), id = v.slice(0, i), val = v.slice(i + 1); const b = id === 'opExoMode' ? document.querySelector('[data-opexm="' + CSS.escape(val) + '"]') : document.querySelector('[data-opseg="' + CSS.escape(v) + '"]'); if (b) b.focus(); }
  function onKey(e){
    if (view() !== 'optimizer') return;
    // segmented controls are radio groups: arrow keys move the choice
    const sg = e.target.closest && e.target.closest('.seg [role="radio"]');
    if (sg && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)){
      const l = [...sg.parentElement.querySelectorAll('[role="radio"]')], i = l.indexOf(sg), n = l[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? l.length - 1 : 1)) % l.length];
      e.preventDefault(); if (n && !n.dataset.opexpick) n.click(); else if (n) n.focus(); return;
    }
    const row = e.target.closest && e.target.closest('[data-opstat]');
    if (row && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.target === row){ e.preventDefault(); const k = row.dataset.opstat; commit(B().moveStat(settings(), k, e.key === 'ArrowUp' ? -1 : 1)); const r = document.querySelector('[data-opstat="' + k + '"]'); if (r) r.focus(); }
    if (e.key === 'Enter' && e.target.closest && e.target.closest('#opCtl') && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox'){ e.target.dispatchEvent(new Event('change', { bubbles: true })); }
  }
  /* Priority drag (05F hotfix): only from the handle ([data-opgrip]), only after the pointer moves DRAG_MIN px, one
     reorder on release (so one Auto optimize search). Pointer events cover mouse, pen and touch; the handle alone has
     touch-action: none, so a swipe anywhere else on a stat card scrolls the page. While a pointer holds a control in the
     settings (a slider, a number box, the handle), the panel is not redrawn under it: a search finishing then waits. */
  const DRAG_MIN = 6;
  let pd = null;
  function hold(on){ O.hold = on; if (!on && O.drawPending){ O.drawPending = false; draw(); } }
  function onPointerDown(e){
    if (view() !== 'optimizer' || !e.target.closest) return;
    const g = e.target.closest('[data-opgrip]');
    if (g && e.button === 0){
      e.preventDefault();
      pd = { k: g.dataset.opgrip, x: e.clientX, y: e.clientY, id: e.pointerId, on: false, to: null };
      try { g.setPointerCapture(e.pointerId); } catch {}
      hold(true); return;
    }
    // 05H dual track: the press grabs the nearer thumb (the minimum when left of both, the maximum when right of both);
    // the value follows the pointer through the native input (its input event), the change is committed on release
    const dual = e.target.closest('#opCtl .op-dual');
    if (dual && (e.button === 0 || e.pointerType === 'touch')){
      const lo = dual.querySelector('[data-oprmin]'), hi = dual.querySelector('[data-oprmax]'), r = dual.getBoundingClientRect();
      const val = x => Math.max(0, Math.min(200, Math.round((x - r.left - 8) / Math.max(1, r.width - 16) * 40) * 5));
      const v = val(e.clientX), dl = Math.abs(v - +lo.value), dh = Math.abs(v - +hi.value);
      const t = dl < dh ? lo : dh < dl ? hi : (v <= +lo.value ? lo : hi);
      e.preventDefault();
      dd = { el: t, id: e.pointerId, val, start: t.value };
      try { dual.setPointerCapture(e.pointerId); } catch {}
      hold(true); t.focus({ preventScroll: true }); setDual(t, v); return;
    }
    if (e.target.closest('#opCtl input, #opCtl select')) hold(true);
  }
  let dd = null;
  function setDual(t, v){ if (+t.value === v) return; t.value = v; t.dispatchEvent(new Event('input', { bubbles: true })); }
  function onPointerMove(e){
    if (dd && e.pointerId === dd.id){ e.preventDefault(); setDual(dd.el, dd.val(e.clientX)); return; }
    if (!pd || e.pointerId !== pd.id) return;
    if (!pd.on){ if (Math.hypot(e.clientX - pd.x, e.clientY - pd.y) < DRAG_MIN) return; pd.on = true; const r = document.querySelector('[data-opstat="' + pd.k + '"]'); if (r) r.classList.add('op-dragging'); }
    e.preventDefault();
    autoScroll(e.clientY);
    const el = document.elementFromPoint(e.clientX, e.clientY), row = el && el.closest && el.closest('[data-opstat]');
    for (const r of document.querySelectorAll('.op-st.op-drop')) if (r !== row) r.classList.remove('op-drop');
    pd.to = row && row.dataset.opstat !== pd.k ? row.dataset.opstat : null;
    if (pd.to) row.classList.add('op-drop');
  }
  // near the top or bottom edge while dragging, the settings panel (when it scrolls on its own) or the page scrolls, so
  // a row out of view can be reached; driven by the pointer's own moves (no timer)
  function autoScroll(y){
    const EDGE = 48, STEP = 14, ctl = $('opCtl'), own = ctl && ctl.scrollHeight > ctl.clientHeight + 1 && getComputedStyle(ctl).overflowY !== 'visible';
    const top = own ? Math.max(ctl.getBoundingClientRect().top, 0) : (parseInt(getComputedStyle(document.documentElement).getPropertyValue('--hdr')) || 52);
    const bottom = own ? Math.min(ctl.getBoundingClientRect().bottom, innerHeight) : innerHeight;
    const d = y < top + EDGE ? -STEP : y > bottom - EDGE ? STEP : 0;
    if (!d) return;
    if (own) ctl.scrollTop += d; else window.scrollBy(0, d);
  }
  function onPointerEnd(e){
    if (dd && (!e || e.pointerId === dd.id || e.type === 'blur')){
      const x = dd; dd = null; O.hold = false;
      // one change on release (cancelled or released, the value shown is the value kept)
      if (x.el.isConnected && x.el.value !== x.start) x.el.dispatchEvent(new Event('change', { bubbles: true }));
      if (O.hold) hold(false); else if (O.drawPending){ O.drawPending = false; draw(); }
      return;
    }
    const d = pd;
    if (d && (!e || e.pointerId === d.id || e.type === 'blur')){
      pd = null;
      for (const r of document.querySelectorAll('.op-dragging, .op-drop')) r.classList.remove('op-dragging', 'op-drop');
      if (d.on && d.to && e && e.type === 'pointerup'){
        const s = settings(), from = s.order.indexOf(d.k), to = s.order.indexOf(d.to);
        O.hold = false;
        if (from >= 0 && to >= 0 && from !== to){ const o = s.order.slice(); o.splice(to, 0, o.splice(from, 1)[0]); commit(Object.assign({}, s, { order: o, preset: null })); }
      }
    }
    if (O.hold) hold(false);
  }
  // the toolbar's height, for scroll margins and the phone bottom padding (it wraps to more rows on narrow screens)
  let barRO = null;
  function watchBar(){
    const bar = $('opBar'), root = $('loOptimizer'); if (!bar || !root || !window.ResizeObserver) return;
    if (!barRO) barRO = new ResizeObserver(() => { const b = $('opBar'); if (b) root.style.setProperty('--opbar', Math.ceil(b.getBoundingClientRect().height) + 'px'); });
    barRO.disconnect(); barRO.observe(bar);
  }
  // recorded on the summary click itself (the toggle event comes a moment later, after a quick change may have redrawn
  // the panel), and from toggle events of sections still on the page (keyboard, find in page)
  document.addEventListener('click', e => { const sm = e.target.closest && e.target.closest('[data-opsec] > summary'); if (sm) O.sec[sm.parentElement.dataset.opsec] = !sm.parentElement.open; }, true);
  document.addEventListener('toggle', e => { const d = e.target; if (d && d.isConnected && d.dataset && d.dataset.opsec) O.sec[d.dataset.opsec] = d.open; }, true);
  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointermove', onPointerMove);
  for (const k of ['pointerup', 'pointercancel']) document.addEventListener(k, onPointerEnd, true);
  window.addEventListener('blur', () => onPointerEnd({ type: 'blur' }));
  window.addEventListener('d2rc:account', () => clear());

  // after an applied loadout: results and stat breakdowns came from the old inventory; the next read rebuilds them
  // the selected character changed (Loadouts tabs, 05G): a search in flight was for the old character and is cancelled;
  // results stay drawn but are out of date (resultCheck refuses them) until a new search, started now when Auto optimize is on
  function charChanged(){ const was = !!O.run; if (was) stopRun('character changed'); if (was || (O.result && O.resultGen)) autoSchedule(); if (view() === 'optimizer') draw(); }
  function invalidate(){ clearTimeout(autoT); if (O.run){ try { AO().cancel('inventory changed'); } catch {} O.run = null; } O.result = null; O.cmp = []; O.items = null; O.itemsAt = 0; }
  function clear(){
    if (O.run){ try { AO().cancel('account changed'); } catch {} }
    clearInterval(timer); clearTimeout(autoT);
    Object.assign(O, { modsReady: false, again: null, lost: false, nRead: 0, s: null, owner: '', items: null, itemsAt: 0, read: null, plugged: {}, mods: [], modDefs: {}, modTable: null, modNote: '', frags: {}, equippedSets: {}, loading: '', loadErr: '', run: null, result: null, resultSig: '', resultChar: '', page: PAGE, open: {}, cmp: [], cmpWith: null, from: null, pick: null, pickQ: '', sugg: [], autoOnce: false, autoWait: false, resolving: null, resQ: '', saved: null, saving: false, resultGen: 0 });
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
  // 05L: the five chosen pieces and planned mods in ModRules shapes, for mod conflict advice (null = not all five read)
  function planPieces(lo){
    if (!O.items) return null;
    const ids = B().armorIds(lo), items = ASLOTS.map(sl => O.items.find(x => x.id === ids[sl]));
    if (items.some(x => !x)) return null;
    return { mods: plannedMods(lo).mods, owned: O.mods, pieces: items.map((it, k) => ({ slot: ASLOTS[k], energy: MR().capacity(it, false), activityTag: it.activityTag || null, artifice: !!it.artifice })) };
  }
  function evalBuild(lo, o){
    if (!O.items) return null;
    const ids = B().armorIds(lo);
    if (!Object.keys(ids).length) return { ok: false, missing: ASLOTS.slice(), reason: 'No armor in this build', none: true };
    const pm = plannedMods(lo);
    const cls = [0, 1, 2].includes(lo.cls) ? lo.cls : null, c = cls != null ? charOf(cls) : null;
    const own = o && Array.isArray(o.modifiers);
    const r = B().evaluatePieces(ids, O.items, { cls, mods: pm.mods, modifiers: own ? o.modifiers : c ? O.frags[c.id] || [] : [], snapshot: snapOf() });
    if (pm.unknown.length && r.ok) r.why.push(pm.unknown.length + ' mod' + (pm.unknown.length === 1 ? '' : 's') + ' of the build not read');
    r.char = own ? null : c;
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
    return '<div class="lo-stats">' + (window.StatView ? StatView.html(Object.fromEntries(STATS.map(x => [x, r.stats[x].total])), { defs: state.statDefs, src: img, totalValue: r.total, label: 'Planned stats' }) : STATS.map(x => '<span>' + SL(x) + ' <b>' + r.stats[x].total + '</b></span>').join('') + '<span>Total <b>' + r.total + '</b></span>') + '<span class="st st-' + (r.status === 'ready' ? 'exact' : r.status === 'actionable' ? 'differs' : 'missing') + '" title="' + esc((STATUS_W[r.status] || ['', ''])[1]) + '">' + esc(r.status === 'theoretical' ? 'Theoretical' : 'Achievable now') + '</span><span class="src">Planned stats, calculated with the optimizer rules from this read' + (r.char ? ' (fragments equipped on ' + esc(r.char.name) + ')' : '') + (r.why.length ? '. ' + esc(r.why[0]) : '') + '.</span></div>';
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
      STATS.map(x => { const st = r.stats[x]; return '<tr><th scope="row">' + SL(x) + '</th><td>' + st.armor + '</td><td>' + (st.requiredMods || '') + '</td><td>' + (st.modifiers || '') + '</td><td>' + (st.conditional || '') + '</td><td><b>' + st.total + '</b></td><td>' + (st.wasted || '') + '</td>' + (d ? '<td>' + (diffHtml(d[x].diff) || '=') + '</td>' : '') + '</tr>'; }).join('') +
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
      const nm = z => z ? ((z.id && rec(z.id)) || {}).name || nameOf(z.hash) || 'Unknown item' : '–';
      const yn = b ? nm(y) : (c && state.snap.equipped[c.id] && state.snap.equipped[c.id][sl] ? (rec(state.snap.equipped[c.id][sl]) || {}).name : '–');
      return '<tr><th scope="row">' + esc(L.SLOT_LABEL[sl]) + '</th><td>' + esc(nm(x)) + '</td><td>' + esc(yn || '–') + '</td><td>' + ((x && y && x.id === y.id && x.hash === y.hash) || (!b && x && c && state.snap.equipped[c.id] && state.snap.equipped[c.id][sl] === x.id) ? 'same' : 'differs') + '</td></tr>'; };
    return head + '<div class="lorow"><div class="op-tw"><table class="op-tbl"><thead><tr><th></th>' + STATS.concat('Total').map(x => '<th>' + (STATS.includes(x) ? SL(x) : x) + '</th>').join('') + '</tr></thead><tbody>' +
      '<tr><th scope="row">' + esc(a.name) + '</th>' + STATS.map(x => '<td>' + cell(ea, x) + '</td>').join('') + '<td>' + (ea && ea.ok ? ea.total : '–') + '</td></tr>' +
      '<tr><th scope="row">' + esc(lb) + '</th>' + STATS.map(x => '<td>' + cell(eb, x) + (d ? ' ' + diffHtml(d[x].diff) : '') + '</td>').join('') + '<td>' + (eb && eb.ok ? eb.total : '–') + (d ? ' ' + diffHtml(d.Total.diff) : '') + '</td></tr></tbody></table></div>' +
      [ea, eb].filter(r => r && !r.ok).map(r => '<div class="dim-lbl">Not calculated: ' + esc(r.reason) + '</div>').join('') +
      '<div class="op-tw"><table class="op-tbl"><thead><tr><th>Slot</th><th>' + esc(a.name) + '</th><th>' + esc(lb) + '</th><th></th></tr></thead><tbody>' + L.WEAPON_SLOTS.concat(L.ARMOR_SLOTS).map(items).join('') + '</tbody></table></div>' +
      '<div class="dim-lbl">Stats calculated with the optimizer rules from this read. Diffs are the second minus the first.</div></div>';
  }

  window.OptView = { workersHtml, opt, draw, ingest, busy, cancel, clear, fromBuildOpen, cardStats, editorHtml, compareHtml, evalBuild, settings, request, go, equippedAll, resultCheck, checkOf, charChanged, baseline, improved, planPieces, invalidate, modReport, noteSaved, baseEval, powerNote, ready, sig };
})();
