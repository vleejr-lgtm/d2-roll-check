/* D2 Command Center: Loadout Studio data layer (Task 05H, window.Studio; require()d by tests/studio_tests.js).
   Pure: no DOM, no requests, no storage, no scoring. The page hands in definitions it already read (cached through
   entMany / the lite manifest) and the profile read it already has; this file turns them into editable sections and
   checks a draft. Nothing here writes to Bungie: every edit is a draft edit.

   Subclass (section 3): subclassModel(def, ctx) -> { hash, sockets: [{ index, key, label, options: [{ hash, name, icon,
     desc, cat, unlocked: true | false | null }] }] } from the subclass item's socket entries and their plug sets. Keys
     come from each option's plug category (supers, class_abilities, movement, melee, grenades, aspects, fragments);
     anything else is 'other' and labelled by Bungie's own type name. fragmentCapacity(aspects, defs) sums the aspects'
     energyCapacity (unknown when any aspect has none: never guessed). checkSubclass(sc, model, defs) lists problems.
     setPlug(sc, socket, hash, plugCategoryOf) changes one socket (the draft keeps socket indexes for DIM and Apply).
     statEffects(hashes, defs, modRules) uses ModRules.modFromDef (the optimizer's own rules): permanent stats and
     conditional ones apart, unknown stays unknown.
   Artifact (section 7): artifactModel(def, perkDefs, live) -> { hash, name, icon, tiers: [{ index, req, perks }],
     capacity, used, season, source }. checkArtifact(sel, model) checks count, tier prerequisites (points used in the
     tiers before), perks not in the definition. fromLive(profile, charId) reads profile 104 / character 202.
     No Bungie endpoint applies artifact perks (Bungie.net API 2.x, DIM's artifactUnlocks are read only), so artifact
     choices are always "Saved for planning, apply manually".
   Fashion (section 6): fashionSockets(itemDef, defs) finds the shader and ornament sockets of one armor piece;
     fashionOptions(socket, plugSetDefs, defs, owned) lists choices with owned / locked / unknown; checkFashion. */
(function (root){
  'use strict';
  const VERSION = 'studio-1.0.0';
  const num = v => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null; };
  const dp = d => (d && d.displayProperties) || {};
  const catOf = d => String(((d && d.plug) || {}).plugCategoryIdentifier || '');
  const KEYS = [
    ['super', 'Super', /\.supers?$/], ['classAbility', 'Class ability', /class_abilities$/], ['movement', 'Movement', /movement$/],
    ['melee', 'Melee', /melee$/], ['grenade', 'Grenade', /grenades$/], ['transcendence', 'Transcendence', /transcendence$/], ['prismGrenade', 'Transcendence grenade', /prism_grenade$/], ['aspects', 'Aspects', /aspects?$/], ['fragments', 'Fragments', /fragments?$/]
  ];
  const ORDER = KEYS.map(k => k[0]).concat('other');
  const EMPTY = 2166136261;   // the unset plug Bungie uses in loadout slots
  // an empty socket plug ("Empty Fragment Socket", "Empty Aspect Socket", Bungie's unset hash): never a choice
  function isEmptyPlug(h, defs){ if (!h || h === EMPTY) return true; const n = dp((defs || {})[h]).name || ''; return /^(empty|default)\b/i.test(n) || /\.empty|_empty|empty_/i.test(catOf((defs || {})[h])); }
  function keyOfCat(c){ for (const [k, , re] of KEYS) if (re.test(c)) return k; return /shader|ornament|totem|empty|skins/.test(c) ? null : 'other'; }

  /* ---------------- subclass ---------------- */
  // ctx: { defs: {hash: full item def} (plugs), plugSets: {hash: DestinyPlugSetDefinition}, reusable: {socket: [{plugItemHash, canInsert, enabled}]}
  //        (component 310 of this subclass copy), owned: Set of plug hashes the account owns (profile/character plug sets), or null }
  function subclassModel(def, ctx){
    ctx = ctx || {};
    const defs = ctx.defs || {}, sets = ctx.plugSets || {}, out = { hash: num(def && def.hash), name: dp(def).name || '', icon: dp(def).icon || '', sockets: [], known: !!(def && def.sockets) };
    const entries = (((def || {}).sockets || {}).socketEntries) || [];
    entries.forEach((e, i) => {
      const fromSet = (sets[e.reusablePlugSetHash] || sets[e.randomizedPlugSetHash] || {}).reusablePlugItems || [];
      const live = ctx.reusable && ctx.reusable[i] ? ctx.reusable[i] : null;
      const hashes = [...new Set([].concat(fromSet.map(p => p.plugItemHash), (e.reusablePlugItems || []).map(p => p.plugItemHash), live ? live.map(p => p.plugItemHash) : [], e.singleInitialItemHash ? [e.singleInitialItemHash] : []).map(num).filter(h => h && h !== EMPTY))];
      // owned plug sets are proof only for a plug set the read actually lists (ctx.ownedSets); a plug in the copy now is unlocked
      const ps = e.reusablePlugSetHash || e.randomizedPlugSetHash, own = ctx.owned && (!ctx.ownedSets || ctx.ownedSets.has(ps)) ? ctx.owned : null;
      const opts = hashes.map(h => { const d = defs[h];
        const unlocked = ctx.plugged && ctx.plugged.has(h) ? true : live ? live.some(p => p.plugItemHash === h && p.canInsert !== false && p.enabled !== false) || (own ? own.has(h) : false) : own ? own.has(h) : null;
        return { hash: h, name: dp(d).name || '', icon: dp(d).icon || '', desc: dp(d).description || '', type: (d && d.itemTypeDisplayName) || '', cat: catOf(d), known: !!d, unlocked }; });
      // a socket's key is the key most of its options share (an empty "None" plug must not decide it)
      const votes = {}; for (const o of opts){ const k = keyOfCat(o.cat); if (k) votes[k] = (votes[k] || 0) + 1; }
      const key = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0] || null;
      if (!key) return;
      const label = key === 'other' ? ((opts.find(o => o.type) || {}).type || 'Other') : KEYS.find(k => k[0] === key)[1];
      out.sockets.push({ index: i, key, label, options: opts.filter(o => o.name && keyOfCat(o.cat) === key) });
    });
    out.sockets.sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key) || a.index - b.index);
    return out;
  }
  function sectionsOf(model){ const s = {}; for (const k of model.sockets){ (s[k.key] = s[k.key] || { key: k.key, label: k.label, sockets: [] }).sockets.push(k); } return ORDER.map(k => s[k]).filter(Boolean); }
  // fragment slots the chosen aspects give; null when one of them has no energyCapacity in its definition
  function fragmentCapacity(aspects, defs){
    let n = 0;
    for (const h of (aspects || []).filter(h => !isEmptyPlug(h, defs))){ const c = ((((defs || {})[h] || {}).plug || {}).energyCapacity || {}).capacityValue; if (!Number.isInteger(c)) return null; n += c; }
    return n;
  }
  function fragmentCost(fragments, defs){
    let n = 0;
    for (const h of (fragments || []).filter(h => !isEmptyPlug(h, defs))){ const d = (defs || {})[h]; if (!d || !d.plug) return null; const c = (d.plug.energyCost || {}).energyCost; n += Number.isInteger(c) ? c : 1; }
    return n;
  }
  // the socket order the draft keeps: plugs [{socket, hash}] as Bungie lists them
  function setPlug(sc, socket, hash, plugCategoryOf, L){
    const by = {}; for (const p of sc.plugs || []) by[p.socket] = p.hash;
    if (hash) by[socket] = hash; else delete by[socket];
    const max = Math.max(-1, ...Object.keys(by).map(Number)), arr = [];
    for (let i = 0; i <= max; i++) arr.push(by[i] || 0);
    const next = L.subclassFrom(sc.hash, sc.id, arr, plugCategoryOf);
    next.plugs = Object.entries(by).map(([s, h]) => ({ socket: +s, hash: h })).sort((a, b) => a.socket - b.socket);
    // plugs kept without a socket (unresolved) and any field this version does not edit stay as they were
    const placed = Object.values(by), extra = (sc.other || []).filter(h => !placed.includes(h));
    if (extra.length) next.other = [...new Set((next.other || []).concat(extra))];
    for (const k of Object.keys(sc)) if (!(k in next)) next[k] = sc[k];
    return next;
  }
  // every plug a subclass draft names, by category or socket
  function chosenOf(sc){ return sc ? [sc.super, ...Object.values(sc.abilities || {}), ...(sc.aspects || []), ...(sc.fragments || []), ...(sc.other || [])].filter(Boolean) : []; }
  // a draft with categories but no socket indexes, placed on the model's sockets (first free socket whose options list
  // it); what fits nowhere is kept in "other" (unresolved, never dropped)
  function placeOnSockets(sc, model, plugCategoryOf, L){
    const by = {}, left = [];
    for (const h of chosenOf(sc)){
      const s = model.sockets.find(k => by[k.index] == null && k.options.some(o => o.hash === h));
      if (s) by[s.index] = h; else left.push(h);
    }
    let next = Object.assign({}, sc, { plugs: [], other: [] });
    for (const [i, h] of Object.entries(by)) next = setPlug(next, +i, h, plugCategoryOf, L);
    next.other = [...new Set((next.other || []).concat(left))];
    return next;
  }
  // problems with a subclass draft: errors keep it from being called ready; nothing is removed for you
  function checkSubclass(sc, model, defs){
    const issues = [];
    if (!sc || !sc.hash) return { ok: true, issues, capacity: null, used: 0 };
    // 05L: the socket a plug sits in says what it is, even when it was sorted before its definition was read; with no
    // model, an unsorted plug without a definition makes the count unknown (never 0)
    const onSock = key => (sc.plugs || []).filter(p => model && (model.sockets.find(k => k.index === p.socket) || {}).key === key).map(p => p.hash);
    const pickOf = (key, arr) => { const s = onSock(key); return s.length ? s : (arr || []); };
    const aspects = pickOf('aspects', sc.aspects), fragments = pickOf('fragments', sc.fragments);
    const blind = !(model && model.sockets.length) && (sc.other || []).some(h => !(defs || {})[h]);
    const cap = blind && !aspects.length ? null : fragmentCapacity(aspects, defs), used = blind && !fragments.length ? null : fragmentCost(fragments, defs);
    const chosenN = fragments.filter(h => !isEmptyPlug(h, defs)).length;
    if (!sc.super) issues.push({ level: 'warn', key: 'super', text: 'No Super chosen' });
    // 05H hotfix: empty sockets (Prismatic shows "Empty Fragment Socket" in each free one) are neither chosen nor duplicates
    const realA = aspects.filter(h => !isEmptyPlug(h, defs)), realF = fragments.filter(h => !isEmptyPlug(h, defs));
    const dupA = realA.filter((h, i, l) => l.indexOf(h) !== i), dupF = realF.filter((h, i, l) => l.indexOf(h) !== i);
    if (dupA.length) issues.push({ level: 'error', key: 'aspects', text: 'The same aspect is chosen twice' });
    if (dupF.length) issues.push({ level: 'error', key: 'fragments', text: 'The same fragment is chosen twice' });
    if (cap == null && realA.length) issues.push({ level: 'warn', key: 'fragments', text: 'Fragment slots unknown: an aspect\'s definition has no slot count' });
    else if (cap != null && used != null && used > cap) issues.push({ level: 'error', key: 'fragments', text: used + ' fragments chosen for ' + cap + ' slots: remove ' + (used - cap) + ' or choose aspects with more slots (kept until you choose)' });
    if (model && model.sockets.length){
      const all = new Map(model.sockets.flatMap(s => s.options.map(o => [o.hash, o])));
      const chosen = [sc.super, ...Object.values(sc.abilities || {}), ...(sc.aspects || []), ...(sc.fragments || []), ...(sc.other || [])].filter(Boolean);
      const locked = chosen.filter(h => all.get(h) && all.get(h).unlocked === false), foreign = chosen.filter(h => !all.has(h));
      if (locked.length) issues.push({ level: 'warn', key: 'locked', text: locked.length + ' choice' + (locked.length === 1 ? ' is' : 's are') + ' not unlocked on this account' });
      if (foreign.length) issues.push({ level: 'warn', key: 'foreign', text: foreign.length + ' choice' + (foreign.length === 1 ? ' does' : 's do') + ' not belong to this subclass (kept, unresolved)' });
    }
    return { ok: !issues.some(i => i.level === 'error'), issues, capacity: cap, used, chosen: chosenN, aspects, fragments };
  }
  // the stat changes these plugs make, through the optimizer's own rules (ModRules.modFromDef): permanent and conditional
  // apart; a plug whose definition is missing is listed as unknown, never as zero
  function statEffects(hashes, defs, MR){
    const perm = {}, cond = {}, unknown = [];
    for (const h of hashes || []){
      const d = (defs || {})[h]; if (!d){ unknown.push(h); continue; }
      const m = MR.modFromDef(d);
      for (const x of m.stats || []) perm[x.stat] = (perm[x.stat] || 0) + x.value;
      for (const x of m.conditional || []) cond[x.stat] = (cond[x.stat] || 0) + x.value;
    }
    return { perm, cond, unknown };
  }

  /* ---------------- artifact ---------------- */
  // live: { artifactHash, pointsAcquired?, pointsUsed?, tiers: [{ tierHash, isUnlocked, items: [{ itemHash, isActive, isVisible }] }] } (Bungie's
  // DestinyArtifactProfileScoped + CharacterScoped, merged by fromLive). def: DestinyArtifactDefinition (tiers[].items[].itemHash,
  // minimumUnlockPointsUsedRequirement)
  function artifactModel(def, perkDefs, live){
    const tiers = (((def || {}).tiers) || []).map((t, i) => ({ index: i, hash: t.tierHash, req: Number.isInteger(t.minimumUnlockPointsUsedRequirement) ? t.minimumUnlockPointsUsedRequirement : null,
      perks: (t.items || []).map(x => { const d = (perkDefs || {})[x.itemHash]; const lt = live && (live.tiers || [])[i], li = lt && (lt.items || []).find(y => y.itemHash === x.itemHash);
        return { hash: x.itemHash, name: dp(d).name || '', icon: dp(d).icon || '', desc: dp(d).description || '', known: !!d, active: li ? !!li.isActive : null, visible: li ? li.isVisible !== false : null }; }) }));
    // 05H hotfix: pointsAcquired, else the point progression's level; a value below the perks already active is not the
    // real capacity (Bungie answered 0 with 12 active perks): unknown instead of "0 earned"
    const activeN = live ? (live.tiers || []).reduce((a, t) => a + (t.items || []).filter(x => x.isActive).length, 0) : 0;
    let cap = live && Number.isInteger(live.pointsAcquired) && live.pointsAcquired > 0 ? live.pointsAcquired : live && live.pointProgression && Number.isInteger(live.pointProgression.level) && live.pointProgression.level > 0 ? live.pointProgression.level : null;
    if (cap != null && cap < activeN) cap = null;
    return { hash: num(def && def.hash), name: dp(def).name || '', icon: dp(def).icon || '', tiers, capacity: cap, used: live && Number.isInteger(live.pointsUsed) ? live.pointsUsed : null,
      active: live ? tiers.flatMap(t => t.perks.filter(p => p.active).map(p => p.hash)) : null, source: live ? 'live' : 'definition' };
  }
  function fromLive(profile, charId){
    const pp = (((profile || {}).profileProgression || {}).data || {}).seasonalArtifact || null;
    const cp = charId ? ((((profile || {}).characterProgressions || {}).data || {})[charId] || {}).seasonalArtifact || null : null;
    if (!pp && !cp) return null;
    return Object.assign({}, pp || {}, cp || {}, { artifactHash: (cp && cp.artifactHash) || (pp && pp.artifactHash) || null, source: cp ? 'character' : 'profile' });
  }
  // sel: { hash, unlocked: [perk hashes] }. A perk in tier t needs `req` points used in the tiers before it.
  function checkArtifact(sel, model){
    const issues = [];
    if (!sel || !Array.isArray(sel.unlocked)) return { ok: true, issues, count: 0 };
    const where = new Map(); for (const t of (model && model.tiers) || []) for (const p of t.perks) where.set(p.hash, t);
    const dup = sel.unlocked.filter((h, i, l) => l.indexOf(h) !== i);
    if (dup.length) issues.push({ level: 'error', text: 'A perk is listed twice' });
    if (model && sel.hash && model.hash && sel.hash !== model.hash) issues.push({ level: 'warn', text: 'Saved for another artifact (kept as it is, not checked against this one)' });
    else {
      const foreign = sel.unlocked.filter(h => model && model.tiers.length && !where.has(h));
      if (foreign.length) issues.push({ level: 'warn', text: foreign.length + ' perk' + (foreign.length === 1 ? ' is' : 's are') + ' not on this artifact (kept, unresolved)' });
      if (model && model.capacity != null && sel.unlocked.length > model.capacity) issues.push({ level: 'error', text: sel.unlocked.length + ' perks chosen, ' + model.capacity + ' points earned on this account' });
      const hidden = model ? sel.unlocked.filter(h => { const t = where.get(h), p = t && t.perks.find(x => x.hash === h); return p && p.visible === false; }) : [];
      if (hidden.length) issues.push({ level: 'warn', text: hidden.length + ' perk' + (hidden.length === 1 ? ' is' : 's are') + ' not shown by Bungie for this character (kept)' });
      for (const h of sel.unlocked){ const t = where.get(h); if (!t || t.req == null || !t.req) continue;
        const before = sel.unlocked.filter(x => { const u = where.get(x); return u && u.index < t.index; }).length;
        if (before < t.req){ issues.push({ level: 'error', text: 'Tier ' + (t.index + 1) + ' needs ' + t.req + ' perks in earlier tiers (' + before + ' chosen)' }); break; } }
    }
    return { ok: !issues.some(i => i.level === 'error'), issues, count: sel.unlocked.length };
  }

  /* ---------------- fashion ---------------- */
  // the shader and ornament sockets of one armor definition: by the plug category of the plug that sits in them
  function fashionSockets(itemDef, defs){
    const out = [];
    ((((itemDef || {}).sockets || {}).socketEntries) || []).forEach((e, i) => {
      const c = catOf((defs || {})[e.singleInitialItemHash]);
      const kind = /shader/.test(c) ? 'shader' : /skins|ornament|transmog/.test(c) ? 'ornament' : null;
      if (kind) out.push({ index: i, kind, plugSet: e.reusablePlugSetHash || e.randomizedPlugSetHash || null, initial: e.singleInitialItemHash || null });
    });
    return out;
  }
  // owned: Set of plug hashes from profile / character plug sets (null = not read: unknown). Unavailable ones are listed
  // only when `all` is set, and never marked usable
  function fashionOptions(sock, plugSets, defs, owned, ownedSets){
    const list = ((plugSets || {})[sock.plugSet] || {}).reusablePlugItems || [];
    if (owned && ownedSets && !ownedSets.has(sock.plugSet)) owned = null;   // that plug set is not in the read: unknown
    const hashes = [...new Set(list.map(p => num(p.plugItemHash)).filter(Boolean))];
    return hashes.map(h => { const d = (defs || {})[h];
      return { hash: h, name: dp(d).name || '', icon: dp(d).icon || '', desc: dp(d).description || '', known: !!d, owned: owned ? owned.has(h) : null, isDefault: h === sock.initial }; })
      .filter(o => o.name);
  }
  // bySlot: { helmet: [shader, ornament], ... } (the model keeps plain hash lists; kind by definition)
  function checkFashion(bySlot, sockOf, defs){
    const issues = [];
    for (const [slot, list] of Object.entries(bySlot || {})){
      const socks = sockOf ? sockOf(slot) : null;
      for (const h of list || []){ const c = catOf((defs || {})[h]), k = /shader/.test(c) ? 'shader' : /skins|ornament|transmog/.test(c) ? 'ornament' : null;
        if (!k && (defs || {})[h]) issues.push({ level: 'warn', slot, hash: h, text: 'Not a shader or ornament (kept)' });
        const fit = socks && (k === 'ornament' ? socks.ornamentHashes : k === 'shader' ? socks.shaderHashes : undefined);
        if (k && fit && !fit.partial && !fit.has(h)) issues.push({ level: 'error', slot, hash: h, text: 'This ' + k + ' does not fit the chosen piece (kept until you change it)' });
        else if (k && (!fit || (fit.partial && !fit.has(h)))) issues.push({ level: 'warn', slot, hash: h, text: 'Not checked: which ' + k + 's this piece takes was not read' }); }
    }
    return { ok: !issues.some(i => i.level === 'error'), issues };
  }
  const kindOf = (h, defs) => { const c = catOf((defs || {})[h]); return /shader/.test(c) ? 'shader' : /skins|ornament|transmog/.test(c) ? 'ornament' : null; };
  function setFashion(bySlot, slot, kind, hash, defs){
    const o = Object.assign({}, bySlot || {}), l = (o[slot] || []).filter(h => kindOf(h, defs) !== kind);
    if (hash) l.push(hash);
    if (l.length) o[slot] = l; else delete o[slot];
    return o;
  }

  /* 05L mod conflicts: when the planned mods do not fit the chosen pieces, every SINGLE change that makes them fit (a
     cheaper owned mod doing the same job, or removing one), checked with ModRules.fit. Where a mod goes between pieces
     is already fit()'s choice, so relocation needs no suggestion. Nothing is changed here. null = the plan fits. */
  function modAdvice(planned, pieces, owned, rules){
    const M = rules || root.ModRules;
    const first = M.fit(pieces, planned);
    if (first.ok) return null;
    const statKey = m => (m.stats || []).map(s => s.stat).sort().join();
    const sameJob = (a, b) => a.kind === b.kind && (a.slot || '') === (b.slot || '') && (a.tag || '') === (b.tag || '') && (a.kind === 'general' ? !!statKey(a) && statKey(a) === statKey(b) : !!a.name && a.name === b.name);
    const options = [], removals = [], seen = new Set();
    planned.forEach((m, i) => {
      if (seen.has(m.hash)) return; seen.add(m.hash);
      const swaps = (owned || []).filter(o => o.hash !== m.hash && o.unlocked === true && o.cost != null && m.cost != null && o.cost < m.cost && sameJob(m, o)).sort((a, b) => b.cost - a.cost);
      for (const o of swaps){ const r = M.fit(pieces, planned.map((x, k) => k === i ? o : x)); if (r.ok){ options.push({ type: 'swap', from: m, to: o, left: r.left }); break; } }
      const r = M.fit(pieces, planned.filter((x, k) => k !== i));
      removals.push({ type: 'remove', from: m, left: r.ok ? r.left : null, fits: r.ok });
    });
    const fixes = options.concat(removals.filter(r => r.fits));
    return { reason: first.reason, mod: first.mod || null, options: fixes.length ? fixes : removals, partial: !fixes.length };
  }

  root.Studio = { VERSION, modAdvice, KEYS: KEYS.map(k => ({ key: k[0], label: k[1] })), ORDER, keyOfCat, subclassModel, sectionsOf, fragmentCapacity, fragmentCost, setPlug, checkSubclass, statEffects,
    artifactModel, fromLive, checkArtifact, fashionSockets, fashionOptions, checkFashion, setFashion, kindOf, chosenOf, placeOnSockets, isEmptyPlug };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Studio;
})(typeof window !== 'undefined' ? window : globalThis);
