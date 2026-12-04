/* Armor Optimizer engine (window.ArmorOptimizer, Task 05C). Pure and read only: no DOM writes, no Bungie requests,
   no storage. Needs modrules.js (window.ModRules). The same file runs on the page, in armoroptimizer.worker.js and in
   node (tests/optimizer_tests.js, tests/bench/optimizer_bench.js). The full interface is Task 05D.
   See docs/armor-optimizer.md: stat model, request / result contract, algorithm, correctness argument, benchmarks.

   In short: every eligible piece of armor (all of it, not what a page shows) becomes one or more candidates per slot
   (tuning choices, masterwork assumptions), candidates that at least N others beat or tie in every ranked respect are
   dropped (N = results asked for: exact, see prepare), and a depth first branch and bound walks the five slots with
   admissible bounds (stat minimums, strict maximums, exotic, set and perk requirements, the score of the worst kept
   result). Each complete set is scored on what its armor, required mods and subclass give; automatic stat mods only
   close the gap to your minimums, using the least energy (exact, modrules.js). Nothing is relaxed silently: no results
   means none exist under your filters, and the result says why. */
(function(root){
  'use strict';
  const R = () => root.ModRules;
  const VERSION = 'opt-1.0.1', REQ_V = 1;
  const STATS = ['Weapons', 'Health', 'Class', 'Grenade', 'Super', 'Melee'];
  const SLOTS = ['helmet', 'arms', 'chest', 'legs', 'class'];
  const SLOT_BUCKET = { helmet: 3448274439, arms: 3551918588, chest: 14239492, legs: 20886954, class: 1585787867 };
  const BUCKET_SLOT = Object.fromEntries(Object.entries(SLOT_BUCKET).map(([k, v]) => [v, k]));
  const ARCH = { Siegebreaker: ['Health', 'Grenade'], Bulwark: ['Health', 'Class'], Brawler: ['Melee', 'Health'], Skirmisher: ['Melee', 'Weapons'],
    Grenadier: ['Grenade', 'Super'], Demolitionist: ['Grenade', 'Class'], Colossus: ['Super', 'Health'], Paragon: ['Super', 'Melee'],
    Reaver: ['Class', 'Melee'], Specialist: ['Class', 'Weapons'], Gunner: ['Weapons', 'Grenade'], Powerhouse: ['Weapons', 'Super'] };
  const OBJECTIVES = ['priority', 'total', 'balanced'];
  const EXOTIC_MODES = ['optional', 'none', 'any', 'hash'];
  const STALE_MS = 15 * 60e3;
  const MAX_ITEMS = 6000;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

  /* ===================== request contract (d2rc.opt request v1) =====================
     See docs/armor-optimizer.md for every field. normalize() never fills in a value it was not given except the
     documented defaults, and refuses a newer version or a contradiction (min above max) with a reason. */
  function normalize(req){
    const errors = [], warnings = [];
    if (!isObj(req)) return { ok: false, errors: ['Not an optimizer request'] };
    if (req.v != null && req.v > REQ_V) return { ok: false, errors: ['Made for a newer optimizer (request v' + req.v + ')'] };
    const cls = [0, 1, 2].includes(req.cls) ? req.cls : null;
    if (cls == null) errors.push('Pick a class (Titan, Hunter or Warlock)');
    const st = isObj(req.stats) ? req.stats : {};
    const order = (Array.isArray(req.order) ? req.order : []).filter(s => STATS.includes(s));
    for (const s of STATS) if (!order.includes(s)) order.push(s);
    const stats = {};
    for (const s of STATS){
      const c = isObj(st[s]) ? st[s] : {};
      const ignore = !!c.ignore;
      const min = ignore ? 0 : clamp(Math.round(+c.min || 0), 0, 200);
      const max = ignore ? 0 : clamp(c.max == null || c.max === '' ? 200 : Math.round(+c.max), 0, 200);
      if (!ignore && min > max) errors.push(s + ': minimum ' + min + ' is above maximum ' + max);
      stats[s] = { min, max, ignore, strictMax: !!(c.strictMax || req.strictMax) && !ignore && max < 200 };
    }
    const enabled = order.filter(s => !stats[s].ignore);
    if (!enabled.length) errors.push('Every stat is ignored: nothing to optimize');
    // 'closest' is internal: used only to list the sets nearest your minimums when none meets them (labelled as such)
    const objective = OBJECTIVES.includes(req.objective) || req.objective === 'closest' ? req.objective : 'priority';
    const ex = isObj(req.exotic) ? req.exotic : { mode: 'optional' };
    const exotic = { mode: EXOTIC_MODES.includes(ex.mode) ? ex.mode : 'optional', hash: Number.isInteger(ex.hash) ? ex.hash : null };
    if (exotic.mode === 'hash' && !exotic.hash) errors.push('Pick the exotic to require');
    const sets = {};
    if (isObj(req.sets)) for (const k of Object.keys(req.sets)){ const n = +req.sets[k]; if (n === 2 || n === 4) sets[k] = n; else errors.push('Set bonus ' + k + ': count must be 2 or 4'); }
    if (Object.values(sets).reduce((a, n) => a + n, 0) > 5) errors.push('More set pieces asked for than a set of five holds');
    const up = isObj(req.upgrades) ? req.upgrades : {};
    const upgrades = { masterwork: up.masterwork === 'assume' ? 'assume' : up.masterwork === 'assume-legendary' ? 'assume-legendary' : 'current',
      tuning: ['off', 'current', 'optimize'].includes(up.tuning) ? up.tuning : 'current' };
    const ids = a => Array.isArray(a) ? [...new Set(a.map(String))] : [];
    const lim = isObj(req.limit) ? req.limit : {};
    const out = { v: REQ_V, cls, stats, order, enabled, objective, exotic, sets,
      requirePerks: Array.isArray(req.requirePerks) ? req.requirePerks.filter(Number.isInteger) : [],
      pinned: ids(req.pinned), excluded: ids(req.excluded), onlyIds: Array.isArray(req.onlyIds) ? ids(req.onlyIds) : null,
      locations: Array.isArray(req.locations) ? req.locations.map(String) : null,
      minTier: clamp(+req.minTier || 0, 0, 5), minPower: Math.max(0, +req.minPower || 0),
      archetypes: Array.isArray(req.archetypes) ? req.archetypes.filter(a => ARCH[a]) : null,
      setFilter: Array.isArray(req.setFilter) ? req.setFilter.map(String) : null,
      includeLegacy: !!req.includeLegacy, onlyEquipped: !!req.onlyEquipped, excludeInLoadouts: !!req.excludeInLoadouts,
      onlyProtected: !!req.onlyProtected, onlyFavorite: !!req.onlyFavorite,
      upgrades, autoMods: req.autoMods !== false, modTable: isObj(req.modTable) ? req.modTable : null,
      requiredMods: Array.isArray(req.requiredMods) ? req.requiredMods.filter(isObj) : [],
      modifiers: Array.isArray(req.modifiers) ? req.modifiers.filter(m => isObj(m) && STATS.includes(m.stat) && Number.isFinite(m.value)) : [],
      includeConditional: !!req.includeConditional,
      prefer: Array.isArray(req.prefer) ? req.prefer.filter(p => p === 'fewest-changes' || p === 'fewest-upgrades') : [],
      limit: { results: clamp(Math.round(+lim.results || 10), 1, 50), ms: clamp(Math.round(+lim.ms || 60000), 100, 600000), nodes: Number.isFinite(+lim.nodes) && +lim.nodes > 0 ? Math.round(+lim.nodes) : null },
      closestMins: STATS.map(s => clamp(Math.round(+((req.closestMins || {})[s]) || 0), 0, 200)),
      snapshot: isObj(req.snapshot) ? { owner: String(req.snapshot.owner || ''), at: +req.snapshot.at || 0, minted: req.snapshot.minted || null, manifest: req.snapshot.manifest || null } : null };
    for (const m of out.requiredMods) if (m.cost == null) warnings.push('Required mod ' + (m.name || m.hash) + ': energy cost not read, results can not be verified');
    if (out.autoMods && !out.modTable) warnings.push('Automatic stat mods: no mod data read, so minimums must be met without them');
    if (out.pinned.some(id => out.excluded.includes(id))) errors.push('An item is both pinned and excluded');
    return errors.length ? { ok: false, errors, warnings } : { ok: true, req: out, warnings };
  }

  /* ===================== items: filters, upgrades, candidates ===================== */
  const sixOf = o => STATS.map(s => Math.round(+((o || {})[s]) || 0));
  // the reasons a piece is left out (counted, never silent)
  function filterReason(it, q){
    if (!SLOTS.includes(it.slot)) return 'not armor';
    if (it.cls !== q.cls) return 'other class';
    if (q.excluded.includes(it.id)) return 'excluded';
    if (q.onlyIds && !q.onlyIds.includes(it.id) && !q.pinned.includes(it.id)) return 'search filter';
    if (it.system !== 3 && !q.includeLegacy) return 'legacy armor (not included)';
    // the exotic you asked for by name is never dropped by the tier or archetype filter (opt-1.0.1): Armor 3.0 exotics
    // can come without a gear tier from Bungie, and exotic class items keep their old rolls (no archetype)
    const asked = q.exotic.mode === 'hash' && it.exotic && it.hash === q.exotic.hash;
    if (q.minTier && !asked && (it.tier || 0) < q.minTier) return 'below tier ' + q.minTier;
    if (q.minPower && (it.power || 0) < q.minPower) return 'below power ' + q.minPower;
    if (q.archetypes && q.archetypes.length && !asked && !q.archetypes.includes(it.arch)) return 'archetype filter';
    if (q.setFilter && q.setFilter.length && !q.setFilter.includes(String(it.set))) return 'set filter';
    if (q.locations && !q.locations.includes(it.loc === 'char' ? 'char:' + it.charId : it.loc)) return 'location filter';
    if (q.onlyEquipped && !it.equipped) return 'not equipped';
    if (q.excludeInLoadouts && it.inLoadouts) return 'in another saved loadout';
    if (q.onlyProtected && !it.protected) return 'not protected';
    if (q.onlyFavorite && !it.favorite) return 'not a favorite';
    if (q.exotic.mode === 'none' && it.exotic) return 'exotic (no exotic asked)';
    if (q.exotic.mode === 'hash' && it.exotic && it.hash !== q.exotic.hash) return 'another exotic';
    return '';
  }
  /* Candidates of one piece: its base roll plus masterwork (current or assumed) and tuning (off, current, or every
     tuning plug it can take when asked to optimize). Every candidate says what it assumes and what it changes. */
  function variants(it, q){
    const base = sixOf(it.base);
    const out = [];
    const legendary = !it.exotic;
    const assumeMw = q.upgrades.masterwork === 'assume' || (q.upgrades.masterwork === 'assume-legendary' && legendary);
    const mwRule = R().RULES.masterwork;
    let mw = base.slice(), assumptions = [];
    if (it.system === 3){
      const cur = Number.isInteger(it.mw) ? clamp(it.mw, 0, mwRule.armor3.maxLevel) : 0;
      const lvl = assumeMw ? mwRule.armor3.maxLevel : cur;
      if (assumeMw && cur < lvl) assumptions.push('masterwork ' + cur + ' to ' + lvl);
      if (lvl) for (let k = 0; k < 6; k++) if (base[k] === 0) mw[k] += lvl * mwRule.armor3.perLevel;
    } else {
      const full = it.mw === true || it.energyCap === mwRule.armor2.needsEnergy;
      if (full || assumeMw){ for (let k = 0; k < 6; k++) mw[k] += mwRule.armor2.bonus; if (!full) assumptions.push('masterwork (legacy, +2 each)'); }
    }
    const energy = R().capacity(it, assumeMw && it.system !== 3 && !(it.mw === true || it.energyCap === mwRule.armor2.needsEnergy));
    const mk = (stats, tuning, change) => ({ id: it.id, item: it, stats: stats.map(v => Math.max(0, v)), energy, assumptions: assumptions.length, assume: assumptions, tuning, changes: (change ? 1 : 0), power: it.power || 0 });
    const t = it.tuning;
    const opts = t && Array.isArray(t.options) ? t.options.filter(o => o && isObj(o.deltas)) : [];
    const apply = o => { const s = mw.slice(); for (let k = 0; k < 6; k++) s[k] += Math.round(+o.deltas[STATS[k]] || 0); return s; };
    const current = t && t.current != null ? opts.find(o => o.hash === t.current) : null;
    if (q.upgrades.tuning === 'off' || !t) out.push(mk(mw, null, false));
    else if (q.upgrades.tuning === 'current'){ if (current) out.push(mk(apply(current), current.hash, false)); else out.push(mk(mw, null, false)); }
    else {
      out.push(mk(mw, null, !!current));   // no tuning plug (a change only if one is plugged now)
      for (const o of opts) out.push(mk(apply(o), o.hash, !current || current.hash !== o.hash));
    }
    return out;
  }
  // A dominates B when a set with A instead of B is at least as good in every ranked respect and every constraint.
  function dominates(a, b, q, ctx){
    for (let k = 0; k < 6; k++){ if (a.stats[k] < b.stats[k]) return false; if (ctx.strict[k] && a.stats[k] !== b.stats[k]) return false; }
    if (a.energy == null || (b.energy != null && a.energy < b.energy)) return false;
    if (a.assumptions > b.assumptions || a.power < b.power) return false;
    if (q.prefer.includes('fewest-changes') && (a.changes > b.changes || (b.item.equipped && !a.item.equipped))) return false;
    if (!a.item.statsKnown && b.item.statsKnown) return false;
    if (a.item.exotic !== b.item.exotic) return false;
    if (ctx.setsMatter && String(a.item.set) !== String(b.item.set)) return false;
    if (ctx.perksMatter && !(b.item.perks || []).every(p => (a.item.perks || []).includes(p))) return false;
    if (ctx.activityMatter && (a.item.activityTag || '') !== (b.item.activityTag || '')) return false;
    if (b.item.artifice && !a.item.artifice) return false;
    if (q.exotic.mode === 'hash' && a.item.exotic && a.item.hash !== b.item.hash) return false;
    return true;
  }
  /* prepare(): filters, candidates, pruning, search order. Exactness of the pruning: candidate B is dropped only
     when (1) another candidate of the same piece dominates it (a set never needs the weaker tuning of the same item),
     or (2) at least N candidates of N different pieces dominate it. In case (2) every set that uses B has N different
     sets, each at least as good on every ranked key and every constraint, and earlier in the fixed order on a full
     tie (dominators sort first), so no set with B can be among the best N. */
  function prepare(input, popts){
    popts = popts || {};
    const n = normalize(input);
    if (!n.ok) return { ok: false, errors: n.errors, warnings: n.warnings || [] };
    const q = n.req, warnings = n.warnings.slice();
    const items = Array.isArray(input.items) ? input.items : [];
    if (items.length > MAX_ITEMS) return { ok: false, errors: ['More than ' + MAX_ITEMS + ' armor pieces in one request'], warnings };
    const seen = new Set(), dropped = {}, perSlot = Object.fromEntries(SLOTS.map(s => [s, []]));
    let dupes = 0;
    for (const raw of items){
      if (!isObj(raw) || raw.id == null) continue;
      const it = Object.assign({}, raw, { id: String(raw.id) });
      if (seen.has(it.id)){ dupes++; continue; }   // the same instance twice in the input: kept once
      seen.add(it.id);
      const why = filterReason(it, q);
      if (why){ dropped[why] = (dropped[why] || 0) + 1; continue; }
      perSlot[it.slot].push(it);
    }
    if (dupes) warnings.push(dupes + ' duplicate item instance' + (dupes === 1 ? '' : 's') + ' in the input were counted once');
    // pinned: that exact piece only in its slot
    const pinnedBySlot = {};
    for (const id of q.pinned){
      const it = items.find(x => isObj(x) && String(x.id) === id);
      if (!it) return { ok: false, errors: ['A pinned item is not in this inventory read'], warnings };
      const why = filterReason(Object.assign({}, it, { id }), Object.assign({}, q, { onlyIds: null }));
      if (why) return { ok: false, errors: ['A pinned item does not fit your other choices (' + why + ')'], warnings };
      if (pinnedBySlot[it.slot]) return { ok: false, errors: ['Two pinned items in the ' + it.slot + ' slot'], warnings };
      pinnedBySlot[it.slot] = id;
    }
    for (const s of SLOTS) if (pinnedBySlot[s]) perSlot[s] = perSlot[s].filter(it => it.id === pinnedBySlot[s]);
    const ctx = { strict: STATS.map(s => q.stats[s].strictMax), setsMatter: Object.keys(q.sets).length > 0, perksMatter: q.requirePerks.length > 0,
      activityMatter: q.requiredMods.some(m => m.kind === 'activity') };
    const N = q.limit.results;
    const slots = {}, counts = {};
    let represented = 1, instances = 1;   // represented: every candidate combination (tunings included); instances: piece combinations
    for (const s of SLOTS){
      let c = [];
      for (const it of perSlot[s]) c.push(...variants(it, q));
      // a candidate that can not hold the required mods for its slot can never be in a valid set (exact)
      const slotCost = q.requiredMods.filter(m => m.kind === 'slot' && m.slot === s).reduce((a, m) => a + (m.cost == null ? Infinity : m.cost), 0);
      if (slotCost){ const n0 = c.length; c = c.filter(v => v.energy != null && v.energy >= slotCost); if (n0 > c.length) dropped['not enough energy for the required ' + s + ' mods'] = (dropped['not enough energy for the required ' + s + ' mods'] || 0) + new Set(perSlot[s].map(x => x.id)).size - new Set(c.map(v => v.id)).size; }
      const before = c.length;
      instances *= perSlot[s].length;
      // canonical order: dominators come first (sum, then each stat, energy, fewer assumptions, power, id)
      const sum = v => v.stats.reduce((a, x) => a + x, 0);
      c.sort((a, b) => sum(b) - sum(a) || cmpArr(b.stats, a.stats) || (b.energy || 0) - (a.energy || 0) || a.assumptions - b.assumptions || b.power - a.power || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) || String(a.tuning).localeCompare(String(b.tuning)));
      // pruning (see above). O(n^2) per slot on candidates, bounded by MAX_ITEMS x variants.
      const keep = [];
      for (let i = 0; i < c.length; i++){
        const b = c[i];
        let own = false, others = new Set();
        for (let j = 0; j < i && !own && others.size < N; j++){
          const a = c[j];
          if (a.dropped && a.id !== b.id) continue;   // a dropped candidate still has its own dominators kept; count only kept ones
          if (!dominates(a, b, q, ctx)) continue;
          if (a.id === b.id) own = true; else others.add(a.id);
        }
        if (popts.prune !== false && (own || others.size >= N)){ b.dropped = true; continue; }
        keep.push(b);
      }
      keep.forEach((v, k) => { v.rank = k; });
      slots[s] = keep; counts[s] = { pieces: perSlot[s].length, candidates: before, kept: keep.length };
    }
    represented = SLOTS.reduce((a, s) => a * counts[s].candidates, 1);
    const fixed = sixOf({}), cond = sixOf({});
    for (const m of q.requiredMods) for (const x of (m.stats || [])) if (STATS.includes(x.stat)) fixed[STATS.indexOf(x.stat)] += x.value;
    const mods = [];
    for (const m of q.modifiers){ const k = STATS.indexOf(m.stat); if (m.conditional){ cond[k] += m.value; if (q.includeConditional) fixed[k] += m.value; } else fixed[k] += m.value; mods.push(m); }
    const stale = q.snapshot && q.snapshot.at ? Date.now() - q.snapshot.at > STALE_MS : false;
    if (stale) warnings.push('Your inventory read is more than 15 minutes old: results are not marked ready until it is read again');
    if (!q.snapshot) warnings.push('No inventory read time given: results can not be marked ready');
    const order = SLOTS.slice().sort((a, b) => slots[a].length - slots[b].length || SLOTS.indexOf(a) - SLOTS.indexOf(b));
    return { ok: true, q, warnings, slots, order, counts, dropped, fixed, cond, represented, instances, stale };
  }
  function cmpArr(a, b){ for (let i = 0; i < a.length; i++){ if (a[i] !== b[i]) return a[i] - b[i]; } return 0; }

  /* ===================== scoring =====================
     Ranked on T = armor + required mods + subclass and other known modifiers (+ conditional ones only when asked),
     each stat counted up to your maximum (an ignored stat counts 0). Automatic stat mods are not in T: they close the
     gap to your minimums, and a set that needs fewer of them ranks higher through the energy key. All keys are
     "higher is better"; every one of them is monotone in each piece's stats, energy, power and assumptions, which is
     what makes the pruning and bounds exact. */
  function primaryKey(T, P){
    const q = P.q, cap = k => q.stats[STATS[k]].max;
    const capped = STATS.map((s, k) => q.stats[s].ignore ? 0 : Math.min(T[k], cap(k), 200));
    const pri = q.enabled.map(s => capped[STATS.indexOf(s)]);
    const total = pri.reduce((a, x) => a + x, 0);
    if (q.objective === 'total') return [total].concat(pri);
    if (q.objective === 'balanced'){
      let low = Infinity;
      for (const s of q.enabled){ const k = STATS.indexOf(s), c = Math.max(1, cap(k)); low = Math.min(low, Math.floor(1000 * capped[k] / c)); }
      return [low, total].concat(pri);
    }
    if (q.objective === 'closest'){
      let short = 0; for (const s of q.enabled){ const k = STATS.indexOf(s); short += Math.max(0, q.closestMins[k] - T[k]); }
      return [-short].concat(pri);
    }
    return pri;
  }
  function fullKey(T, picks, P, auto){
    const q = P.q, key = primaryKey(T, P);
    const assum = picks.reduce((a, v) => a + v.assumptions, 0), changes = picks.reduce((a, v) => a + v.changes + (v.item.equipped ? 0 : 1), 0);
    for (const p of q.prefer) key.push(p === 'fewest-changes' ? -changes : -assum);
    key.push(-assum, -(auto ? auto.energy : 0), T.reduce((a, x) => a + Math.min(200, x), 0), Math.floor(picks.reduce((a, v) => a + v.power, 0) / 5));
    // fixed order last: canonical rank per slot (helmet ... class item), lower first
    for (const s of SLOTS) key.push(-picks[SLOTS.indexOf(s)].rank);
    return key;
  }
  function cmpKey(a, b){ for (let i = 0; i < a.length && i < b.length; i++){ if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1; } return a.length - b.length; }

  /* ===================== one complete set ===================== */
  function evaluate(picks, P, memo){
    const q = P.q;
    const T = P.fixed.slice();
    for (const v of picks) for (let k = 0; k < 6; k++) T[k] += v.stats[k];
    // exotic, sets, perks
    const exotics = picks.filter(v => v.item.exotic);
    if (exotics.length > 1) return { fail: 'two exotics' };
    if ((q.exotic.mode === 'any' || q.exotic.mode === 'hash') && !exotics.length) return { fail: 'no exotic' };
    for (const h of Object.keys(q.sets)){
      const need = q.sets[h];
      if (h === '-1'){ const c = {}; for (const v of picks) if (v.item.set != null) c[v.item.set] = (c[v.item.set] || 0) + 1; if (!Object.values(c).some(n => n >= need)) return { fail: 'set bonus' }; }
      else if (picks.filter(v => String(v.item.set) === h).length < need) return { fail: 'set bonus' };
    }
    if (q.requirePerks.length){ const have = new Set(picks.flatMap(v => v.item.perks || [])); if (!q.requirePerks.every(p => have.has(p))) return { fail: 'perks' }; }
    // minimums: automatic stat mods (exact, least energy), required mods must fit either way
    const def = {};
    let any = false;
    for (let k = 0; k < 6; k++){ const s = STATS[k], c = q.stats[s]; if (!c.ignore && c.min > T[k]){ def[s] = c.min - T[k]; any = true; } }
    let auto = { ok: true, mods: [], energy: 0, count: 0, place: [] };
    if (any || q.requiredMods.length){
      if (any && !q.autoMods) return { fail: 'below minimum' };
      const pieces = picks.map(v => ({ slot: v.item.slot, energy: v.energy, activityTag: v.item.activityTag || null, artifice: !!v.item.artifice }));
      const mk = pieces.map(p => p.energy + ':' + (p.activityTag || '') + ':' + (p.artifice ? 1 : 0) + ':' + p.slot).join('|') + '#' + STATS.map(s => def[s] || 0).join(',');
      auto = memo && memo.has(mk) ? memo.get(mk) : R().autoStatMods(pieces, q.requiredMods, def, q.autoMods ? q.modTable : null);
      if (memo && memo.size < 200000) memo.set(mk, auto);
      if (!auto.ok) return { fail: auto.reason === 'no-mod-data' ? 'below minimum (no mod data)' : 'mods do not fit' };
    }
    const final = T.slice();
    for (const m of auto.mods) final[STATS.indexOf(m.stat)] += m.value;
    for (let k = 0; k < 6; k++){ const c = q.stats[STATS[k]]; if (c.strictMax && Math.min(200, final[k]) > c.max) return { fail: 'above maximum' }; }
    return { T, final: final.map(v => clamp(v, 0, 200)), raw: final, auto };
  }

  /* ===================== search (resumable, deterministic) ===================== */
  function createSearch(P, shard){
    const q = P.q, order = P.order, D = order.length;
    const cands = order.map(s => P.slots[s]);
    const N = q.limit.results;
    const tracker = [], byKey = new Map();
    const memo = new Map();
    const stats = { nodes: 0, leaves: 0, evaluated: 0, pruned: { bound: 0, minimum: 0, maximum: 0, exotic: 0, set: 0 }, fails: {} };
    // suffix bounds (all candidates, and non-exotic only) per depth
    const sufMax = [], sufMaxNon = [], sufMin = [], sufExotic = [], sufSet = [];
    for (let d = 0; d <= D; d++){ sufMax.push(new Array(6).fill(0)); sufMaxNon.push(new Array(6).fill(0)); sufMin.push(new Array(6).fill(0)); sufExotic.push(false); sufSet.push({}); }
    for (let d = D - 1; d >= 0; d--){
      const c = cands[d];
      for (let k = 0; k < 6; k++){
        let mx = -1, mxn = -1, mn = Infinity;
        for (const v of c){ if (v.stats[k] > mx) mx = v.stats[k]; if (!v.item.exotic && v.stats[k] > mxn) mxn = v.stats[k]; if (v.stats[k] < mn) mn = v.stats[k]; }
        sufMax[d][k] = sufMax[d + 1][k] + Math.max(0, mx); sufMaxNon[d][k] = sufMaxNon[d + 1][k] + (mxn < 0 ? -1e6 : mxn); sufMin[d][k] = sufMin[d + 1][k] + (mn === Infinity ? 0 : mn);
      }
      sufExotic[d] = sufExotic[d + 1] || c.some(v => v.item.exotic);
      const sets = Object.assign({}, sufSet[d + 1]);
      for (const h of new Set(c.map(v => v.item.set).filter(x => x != null))) sets[h] = (sets[h] || 0) + 1;
      sufSet[d] = sets;
    }
    // combined bound: the stats with a minimum (M) can gain at most sufM[d] together from the remaining slots, so the
    // summed shortfall must fit in that plus what automatic mods can add (admissible: each mod adds to one stat)
    const M = STATS.map((s, k) => !q.stats[s].ignore && q.stats[s].min > 0 ? k : -1).filter(k => k >= 0);
    const sufM = new Array(D + 1).fill(0), sufMNon = new Array(D + 1).fill(0);
    for (let d = D - 1; d >= 0; d--){
      let mx = 0, mxn = -1e6;
      for (const v of cands[d]){ let t = 0; for (const k of M) t += v.stats[k]; if (t > mx) mx = t; if (!v.item.exotic && t > mxn) mxn = t; }
      sufM[d] = sufM[d + 1] + mx; sufMNon[d] = sufMNon[d + 1] + mxn;
    }
    const useSets = Object.keys(q.sets).length > 0;
    const EN = q.enabled.map(s => STATS.indexOf(s));
    const sufTot = new Array(D + 1).fill(0), sufTotNon = new Array(D + 1).fill(0);
    for (let d = D - 1; d >= 0; d--){
      let mx = 0, mxn = -1e6;
      for (const v of cands[d]){ let t = 0; for (const k of EN) t += v.stats[k]; if (t > mx) mx = t; if (!v.item.exotic && t > mxn) mxn = t; }
      sufTot[d] = sufTot[d + 1] + mx; sufTotNon[d] = sufTotNon[d + 1] + mxn;
    }
    // upper bound of the primary key from a partial set: each stat at most partial + best remaining, and (for the
    // total) the enabled stats together at most partial + the best remaining pieces' own totals
    function ubPrimary(p, mx, d, e){
      const ub = p.map((v, k) => v + mx[k]);
      const key = primaryKey(ub, P);
      if (q.objective === 'total' || q.objective === 'balanced'){
        let pt = 0; for (const k of EN) pt += Math.min(p[k], q.stats[STATS[k]].max, 200);
        const tot = Math.min(key[q.objective === 'total' ? 0 : 1], pt + (e >= 1 || q.exotic.mode === 'none' ? sufTotNon[d] : sufTot[d]));
        key[q.objective === 'total' ? 0 : 1] = tot;
      }
      return key;
    }
    const hasArt = SLOTS.some(s => P.slots[s].some(v => v.item.artifice));
    const freeGeneral = 5 - q.requiredMods.filter(m => m.kind === 'general').length;
    const modBudget = q.autoMods && q.modTable ? freeGeneral * R().RULES.statModValues.major + (hasArt ? 5 * R().RULES.artificeValue : 0) : 0;
    const idx = new Int32Array(D).fill(-1), partial = []; for (let d = 0; d <= D; d++) partial.push(P.fixed.slice());
    const exo = new Int32Array(D + 1), setCount = [{}];
    const pick = new Array(D);
    let depth = 0, done = D === 0 || cands.some(c => !c.length), start = Date.now(), timedOut = false;
    const total0 = D ? cands[0].length : 0;
    // shard: only first level candidates i with i % of === part
    const part = shard ? shard.part : 0, of = shard ? shard.of : 1;
    const worst = () => tracker.length >= N ? tracker[tracker.length - 1] : null;
    function boundOK(d){
      const p = partial[d], e = exo[d];
      const mx = e >= 1 || q.exotic.mode === 'none' ? sufMaxNon[d] : sufMax[d];
      let needSockets = 0, needAll = 0;
      for (let k = 0; k < 6; k++){
        const c = q.stats[STATS[k]];
        if (c.strictMax && p[k] + sufMin[d][k] > c.max){ stats.pruned.maximum++; return false; }
        if (!c.ignore && c.min){
          if (c.min > p[k]) needAll += c.min - p[k];
          const short = c.min - (p[k] + mx[k]);
          if (short > 0){
            if (!q.autoMods || !q.modTable){ stats.pruned.minimum++; return false; }
            needSockets += Math.ceil(Math.max(0, short - (hasArt ? 15 : 0)) / 10);
          }
        }
      }
      if (needSockets > freeGeneral){ stats.pruned.minimum++; return false; }
      if (M.length && needAll > (e >= 1 || q.exotic.mode === 'none' ? sufMNon[d] : sufM[d]) + modBudget){ stats.pruned.minimum++; return false; }
      if ((q.exotic.mode === 'any' || q.exotic.mode === 'hash') && e === 0 && !sufExotic[d]){ stats.pruned.exotic++; return false; }
      if (useSets) for (const h of Object.keys(q.sets)){
        const have = setCount[d], need = q.sets[h];
        if (h === '-1'){ let ok = false; const keys = new Set(Object.keys(have).concat(Object.keys(sufSet[d]))); for (const k of keys) if ((have[k] || 0) + Math.min(sufSet[d][k] || 0, D - d) >= need){ ok = true; break; } if (!ok){ stats.pruned.set++; return false; } }
        else if ((have[h] || 0) + (sufSet[d][h] || 0) < need){ stats.pruned.set++; return false; }
      }
      const w = worst();
      if (w){
        if (cmpKey(ubPrimary(p, mx, d, e), w.primary) < 0){ stats.pruned.bound++; return false; }
      }
      return true;
    }
    function insert(res, picks){
      const ordered = SLOTS.map(s => picks[order.indexOf(s)]);
      const key = fullKey(res.T, ordered, P, res.auto);
      const w = worst();
      if (w && cmpKey(key, w.key) <= 0) return;
      const ik = ordered.map(v => v.id).join('|');
      const prev = byKey.get(ik);
      if (prev){ if (cmpKey(key, prev.key) <= 0) return; tracker.splice(tracker.indexOf(prev), 1); }
      const e = { key, primary: primaryKey(res.T, P), picks: ordered, res, ik };
      let lo = 0, hi = tracker.length;
      while (lo < hi){ const m = (lo + hi) >> 1; if (cmpKey(tracker[m].key, key) > 0) lo = m + 1; else hi = m; }
      tracker.splice(lo, 0, e); byKey.set(ik, e);
      if (tracker.length > N){ const x = tracker.pop(); byKey.delete(x.ik); }
    }
    function step(budget){
      if (done) return true;
      let n = 0;
      while (n < budget){
        if (depth === D){
          stats.leaves++;
          const picks = pick.slice();
          const T = partial[D];
          const w = worst();
          if (w && cmpKey(primaryKey(T, P), w.primary) < 0){ stats.pruned.bound++; depth--; continue; }
          stats.evaluated++;
          const res = evaluate(picks, P, memo);
          if (res.fail) stats.fails[res.fail] = (stats.fails[res.fail] || 0) + 1; else insert(res, picks);
          depth--; n++; continue;
        }
        idx[depth]++;
        if (depth === 0) while (idx[0] < cands[0].length && idx[0] % of !== part) idx[0]++;
        if (idx[depth] >= cands[depth].length){ idx[depth] = -1; depth--; if (depth < 0){ done = true; return true; } continue; }
        const v = cands[depth][idx[depth]];
        stats.nodes++; n++;
        if (q.limit.nodes && stats.nodes > q.limit.nodes){ stats.nodes--; timedOut = true; done = true; return true; }
        if (v.item.exotic && exo[depth] >= 1) continue;
        pick[depth] = v;
        const p0 = partial[depth], p1 = partial[depth + 1];
        for (let k = 0; k < 6; k++) p1[k] = p0[k] + v.stats[k];
        exo[depth + 1] = exo[depth] + (v.item.exotic ? 1 : 0);
        if (useSets){ const sc = Object.assign({}, setCount[depth]); if (v.item.set != null) sc[v.item.set] = (sc[v.item.set] || 0) + 1; setCount[depth + 1] = sc; }
        if (!boundOK(depth + 1)) continue;
        depth++;
      }
      if (Date.now() - start > q.limit.ms){ timedOut = true; done = true; return true; }
      return done;
    }
    function progress(){
      if (done) return 1;
      if (!total0) return 1;
      const i0 = Math.max(0, idx[0]), n1 = D > 1 ? cands[1].length : 1, i1 = D > 1 ? Math.max(0, idx[1]) : 0;
      return clamp((i0 + i1 / Math.max(1, n1)) / total0, 0, 0.999);
    }
    return { step, progress, partial: () => ({ entries: tracker.map(e => ({ key: e.key, primary: e.primary, ids: e.picks.map(v => v.id), tunings: e.picks.map(v => v.tuning), res: e.res })), stats, timedOut, elapsed: Date.now() - start }), get done(){ return done; } };
  }

  /* ===================== results ===================== */
  function finalize(P, parts, opts){
    opts = opts || {};
    const q = P.q;
    const all = [];
    const stats = { nodes: 0, leaves: 0, evaluated: 0, pruned: { bound: 0, minimum: 0, maximum: 0, exotic: 0, set: 0 }, fails: {} };
    let timedOut = false, elapsed = 0;
    for (const p of parts){
      all.push(...p.entries);
      for (const k of ['nodes', 'leaves', 'evaluated']) stats[k] += p.stats[k];
      for (const k in p.stats.pruned) stats.pruned[k] += p.stats.pruned[k];
      for (const k in p.stats.fails) stats.fails[k] = (stats.fails[k] || 0) + p.stats.fails[k];
      timedOut = timedOut || p.timedOut; elapsed = Math.max(elapsed, p.elapsed);
    }
    all.sort((a, b) => cmpKey(b.key, a.key));
    const seen = new Set(), top = [];
    for (const e of all){ const k = e.ids.join('|'); if (seen.has(k)) continue; seen.add(k); top.push(e); if (top.length >= q.limit.results) break; }
    const byId = {};
    for (const s of SLOTS) for (const v of P.slots[s]) byId[v.id + '#' + v.tuning] = v;
    const sets = top.map((e, i) => describe(e, P, byId, i));
    // equivalent sets: same stats and same exotic, different pieces (e.g. identical class items) are listed together
    const groups = [];
    for (const s of sets){ const g = groups.find(x => x.sig === s.sig); if (g) g.alternatives.push(s.items.map(x => x.id)); else groups.push(Object.assign(s, { alternatives: [] })); }
    const pareto = paretoOf(groups, q);
    const status = groups.length ? (timedOut ? 'best-found' : 'optimal') : (timedOut ? 'incomplete' : 'infeasible');
    return { v: REQ_V, engine: VERSION, rules: R().RULES.version, status, approximate: timedOut,
      sets: groups, pareto, warnings: P.warnings.slice(), counts: P.counts, dropped: P.dropped,
      work: { represented: P.represented, instanceSets: P.instances, nodes: stats.nodes, evaluated: stats.evaluated, leaves: stats.leaves, pruned: stats.pruned, fails: stats.fails, ms: elapsed, workers: parts.length, limits: timedOut ? { ms: q.limit.ms, nodes: q.limit.nodes } : null },
      why: groups.length ? null : explain(P, stats), bestAttainable: attainable(P),
      bestAttainableNote: 'Each stat on its own under your filters: not reachable together, and "withMods" assumes every stat mod goes to that stat',
      sources: R().RULES.sources };
  }
  function describe(e, P, byId, rank){
    const q = P.q, picks = e.ids.map((id, i) => byId[id + '#' + e.tunings[i]]);
    const res = e.res, armor = new Array(6).fill(0);
    for (const v of picks) for (let k = 0; k < 6; k++) armor[k] += v.stats[k];
    const auto = res.auto || { mods: [], energy: 0, place: [] };
    const statsOut = {};
    STATS.forEach((s, k) => {
      const c = q.stats[s], modPts = auto.mods.filter(m => m.stat === s).reduce((a, m) => a + m.value, 0);
      statsOut[s] = { armor: armor[k], requiredMods: 0, modifiers: 0, conditional: P.cond[k], autoMods: modPts, total: res.final[k], scored: c.ignore ? 0 : Math.min(res.T[k], c.max, 200),
        min: c.min, max: c.max, ignored: c.ignore, met: c.ignore || res.final[k] >= c.min, wasted: Math.max(0, res.raw[k] - 200) + (c.ignore ? 0 : Math.max(0, Math.min(200, res.raw[k]) - c.max)) };
    });
    for (const m of q.requiredMods) for (const x of (m.stats || [])) if (statsOut[x.stat]) statsOut[x.stat].requiredMods += x.value;
    for (const m of q.modifiers) if (!m.conditional || q.includeConditional) statsOut[m.stat].modifiers += m.value;
    // readiness: ready only with known stats and energy, sourced and unlocked mods, no assumptions and a fresh read
    const why = [];
    if (picks.some(v => !v.item.statsKnown)) why.push('stats of a piece could not be fully read');
    if (picks.some(v => v.energy == null)) why.push('energy of a piece is unknown');
    if (picks.some(v => v.assumptions)) why.push('assumes upgrades you have not made: ' + picks.flatMap(v => v.assume).join(', '));
    if (auto.mods.some(m => m.unlocked !== true) || q.requiredMods.some(m => m.unlocked === false || m.unlocked == null)) why.push('mod ownership not confirmed');
    if (P.stale || !q.snapshot) why.push('inventory read is old or its time unknown');
    if (q.includeConditional && P.cond.some(Boolean)) why.push('counts conditional stats');
    const changes = picks.filter(v => v.changes).map(v => v.item.name || v.id);
    const status = why.length ? 'theoretical' : changes.length || auto.mods.length || q.requiredMods.length ? 'actionable' : 'ready';
    const exo = picks.find(v => v.item.exotic);
    return { rank: rank + 1, status, why, sig: STATS.map(s => statsOut[s].total).join(',') + '|' + (exo ? exo.item.hash : 0) + '|' + picks.map(v => v.tuning || 0).join(','),
      items: picks.map(v => ({ slot: v.item.slot, id: v.id, hash: v.item.hash, name: v.item.name || '', exotic: !!v.item.exotic, tier: v.item.tier || 0, power: v.power, loc: v.item.loc, equipped: !!v.item.equipped,
        tuning: v.tuning, tuningChange: !!v.changes, assumes: v.assume, energy: v.energy, stats: Object.fromEntries(STATS.map((s, k) => [s, v.stats[k]])) })),
      stats: statsOut, autoMods: auto.mods.map(m => ({ hash: m.hash, stat: m.stat, value: m.value, cost: m.cost, unlocked: m.unlocked })), placement: auto.place || [], autoEnergy: auto.energy,
      score: { objective: q.objective, key: e.key, primary: e.primary }, changes };
  }
  function paretoOf(sets, q){
    const vec = s => q.enabled.map(n => s.stats[n].scored);
    return sets.filter(a => !sets.some(b => b !== a && vec(b).every((x, i) => x >= vec(a)[i]) && vec(b).some((x, i) => x > vec(a)[i]))).map(s => s.rank);
  }
  // the best each stat can reach on its own under your filters (exotic rule kept); with automatic mods counted apart
  function attainable(P){
    const q = P.q, out = {};
    STATS.forEach((s, k) => {
      let best = -Infinity;
      const exoticSlots = q.exotic.mode === 'none' ? [null] : [null].concat(SLOTS);
      for (const ex of exoticSlots){
        let sum = P.fixed[k], ok = true;
        for (const sl of SLOTS){
          const pool = P.slots[sl].filter(v => sl === ex ? v.item.exotic : !v.item.exotic);
          if (!pool.length){ ok = false; break; }
          sum += Math.max(...pool.map(v => v.stats[k]));
        }
        if (!ok) continue;
        if ((q.exotic.mode === 'any' || q.exotic.mode === 'hash') && ex === null) continue;
        best = Math.max(best, sum);
      }
      out[s] = best === -Infinity ? null : { armor: clamp(best, 0, 200), withMods: q.autoMods && q.modTable ? clamp(best + 50, 0, 200) : clamp(best, 0, 200) };
    });
    return out;
  }
  function explain(P, st){
    const q = P.q, why = [];
    for (const s of SLOTS) if (!P.slots[s].length) why.push('No ' + s + ' piece is left after your filters' + (Object.keys(P.dropped).length ? ' (' + Object.entries(P.dropped).map(([k, n]) => n + ' ' + k).join(', ') + ')' : ''));
    const att = attainable(P);
    for (const s of STATS){ const c = q.stats[s]; if (!c.ignore && c.min && att[s] && att[s].withMods < c.min) why.push(s + ' ' + c.min + ' is out of reach: at most ' + att[s].armor + ' from armor' + (q.autoMods && q.modTable ? ', ' + att[s].withMods + ' with five +10 mods' : ' (no automatic mods)')); }
    if ((q.exotic.mode === 'any' || q.exotic.mode === 'hash') && !SLOTS.some(s => P.slots[s].some(v => v.item.exotic))) why.push('No exotic that fits is left after your filters');
    if (!why.length){
      const f = st.fails, p = st.pruned;
      if (p.minimum || f['below minimum'] || f['mods do not fit']) why.push('No single set meets all your minimums at once (each one alone can be reached)');
      if (p.maximum || f['above maximum']) why.push('Your strict maximums rule out every set');
      if (p.set || f['set bonus']) why.push('Not enough pieces of the asked set bonus fit together with the rest');
      if (f['mods do not fit']) why.push('The mods needed do not fit the energy of the pieces');
      if (f['perks']) why.push('No set has the exotic perks you asked for');
    }
    return why;
  }

  /* ===================== running ===================== */
  // synchronous solve (node, tests, the worker's inner loop); shards let a caller split the first level
  function solve(input, o){
    o = o || {};
    const P = prepare(input);
    if (!P.ok) return { v: REQ_V, engine: VERSION, status: 'invalid', errors: P.errors, warnings: P.warnings };
    const parts = [];
    const of = o.shards || 1;
    for (let part = 0; part < of; part++){ const S = createSearch(P, { part, of }); while (!S.step(1e6)){} parts.push(S.partial()); }
    const r = finalize(P, parts);
    if (r.status === 'infeasible' && !o.noClosest) r.closest = closest(input);
    return r;
  }
  // the sets nearest your minimums (labelled: they do not meet them). Same filters, minimums turned into a score.
  function closest(input){
    const n = normalize(input); if (!n.ok) return null;
    const mins = STATS.map(s => n.req.stats[s].min);
    if (!mins.some(Boolean)) return null;
    const stats = {}; for (const s of STATS) stats[s] = Object.assign({}, input.stats && input.stats[s], { min: 0 });
    const r = solve(Object.assign({}, input, { stats, objective: 'closest', closestMins: Object.fromEntries(STATS.map((s, k) => [s, mins[k]])), limit: Object.assign({}, input.limit, { results: 3 }) }), { noClosest: true });
    return r.sets ? { note: 'These do not meet your minimums. Closest first.', sets: r.sets } : null;
  }
  function fnv(s){ let h = 0x811c9dc5; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); }
  // cache key: account and its read, manifest, rules and engine versions, the whole request (items included)
  function cacheKey(input){
    const snap = input && input.snapshot || {};
    return [snap.owner || '-', snap.at || 0, snap.minted || '', snap.manifest || '', R().RULES.version, VERSION, fnv(JSON.stringify(input))].join('|');
  }

  /* ===================== reading armor from a Bungie profile =====================
     Uses the same profile the pages already read (components 102, 201, 205, 300, 304, 305, 310). The raw roll is
     Bungie's stat (304) minus what plugged mods, masterwork and tuning add (their investmentStats); anything with stats
     the rules can not place marks the piece's stats as not fully known. ctx: { defs (lite: n, b, c, tier, it), plugDefs
     (full definitions of the plugs this read shows), setOf(hash) -> {hash, name}, inLoadout(id), protected(id),
     favorite(id) }. Records keep exact instance ids as strings. */
  function fromProfile(p, ctx){
    ctx = ctx || {};
    const defs = ctx.defs || {}, plugDefs = ctx.plugDefs || {};
    const ic = (p && p.itemComponents) || {};
    const inst = (ic.instances || {}).data || {}, st = (ic.stats || {}).data || {}, so = (ic.sockets || {}).data || {}, rp = (ic.reusablePlugs || {}).data || {};
    const out = [], seen = new Set();
    const add = (it, loc, charId, equipped) => {
      if (!it || !it.itemInstanceId) return;
      const id = String(it.itemInstanceId), d = defs[it.itemHash];
      if (seen.has(id) || !d || d.it !== 2 || !BUCKET_SLOT[d.b]) return;
      seen.add(id);
      const ins = inst[id] || {}, sock = ((so[id] || {}).sockets) || [];
      const base = Object.fromEntries(STATS.map(s => [s, 0]));
      let known = !!st[id];
      for (const k in ((st[id] || {}).stats || {})){ const n = R().STAT_OF[+k]; if (n) base[n] += st[id].stats[k].value; }
      let system = ins.gearTier ? 3 : 2, mw = null, tuning = null, artifice = false, activityTag = null, arch = '';
      const perks = [], zeroPlugs = [];
      const ADJ = ['general', 'slot', 'artifice', 'tuning', 'masterwork', 'activity'];
      // first pass: plugs with plain stats; plugs that only count on the zero-base stats wait for the second pass
      sock.forEach((s, i) => {
        if (!s || !s.plugHash) return;
        const pd = plugDefs[s.plugHash];
        if (!pd){ known = false; return; }
        const m = R().modFromDef(pd), name = ((pd.displayProperties || {}).name) || '';
        if (ARCH[name]) arch = name;
        if (/^v460\.plugs\.armor\.masterworks/i.test(m.cat)) system = 3;
        if (m.kind === 'artifice') artifice = true;
        if (m.kind === 'activity') activityTag = m.tag;
        if (m.kind === 'intrinsic') perks.push(s.plugHash);
        if (m.rule === 'zero-base') zeroPlugs.push(m);
        else if (m.rule === 'never') {}
        else if (ADJ.includes(m.kind)) for (const x of m.stats) base[x.stat] -= x.value;
        else if (m.stats.length && m.kind === 'unknown') known = false;
        if (m.kind === 'masterwork') mw = system === 3 || m.rule === 'zero-base' ? Math.max(0, ...m.stats.concat(m.conditional).map(x => x.value)) : (ins.energy && ins.energy.energyCapacity === 10);
        if (m.kind === 'tuning') tuning = { current: m.stats.length || m.conditional.length ? s.plugHash : null, socket: i, options: [], read: !!rp[id] };
      });
      // second pass: a stat is zero-base when what is left of it is no more than these plugs add to it (Armor 3.0
      // rolls sit far above a masterwork level; DIM's archetypeArmorMasterwork rule). Only there do they count.
      const zeroAdd = Object.fromEntries(STATS.map(s => [s, 0]));
      for (const m of zeroPlugs) for (const x of m.stats.concat(m.conditional)) zeroAdd[x.stat] += x.value;
      const zero = new Set(STATS.filter(s => base[s] <= zeroAdd[s]));
      if (arch) for (const s of ARCH[arch]) zero.delete(s);
      for (const m of zeroPlugs) for (const x of R().activeStats(m, { zero: z => zero.has(z) })) base[x.stat] -= x.value;
      if (tuning){
        // the plugs this copy can take; Balanced Tuning also counts only on the zero-base stats
        tuning.options = (((rp[id] || {}).plugs || {})[tuning.socket] || []).map(x => plugDefs[x.plugItemHash]).filter(Boolean).map(R().modFromDef)
          .map(o => { const st3 = o.rule ? R().activeStats(o, { zero: z => zero.has(z) }) : o.stats; return { hash: o.hash, name: o.name, deltas: Object.fromEntries(st3.map(x => [x.stat, x.value])), balanced: o.rule === 'zero-base' || (st3.length > 0 && st3.every(x => x.value > 0)) }; })
          .filter(o => Object.keys(o.deltas).length);
        delete tuning.socket;
      }
      for (const s of STATS) if (base[s] < 0){ base[s] = 0; known = false; }
      if (system === 3 && mw == null) mw = 0;
      const set = ctx.setOf ? ctx.setOf(it.itemHash) : null;
      out.push({ id, hash: it.itemHash, name: d.n || '', slot: BUCKET_SLOT[d.b], cls: d.c, exotic: d.tier === 6, system, tier: ins.gearTier || 0, power: ins.primaryStat ? ins.primaryStat.value : 0,
        base, statsKnown: known, mw, energyCap: ins.energy ? ins.energy.energyCapacity : null, tuning, artifice, activityTag, arch, perks,
        set: set ? set.hash : null, setName: set ? set.name : '', loc, charId: charId || null, equipped: !!equipped,
        inLoadouts: ctx.inLoadout ? !!ctx.inLoadout(id) : false, protected: ctx.protected ? !!ctx.protected(id) : false, favorite: ctx.favorite ? !!ctx.favorite(id) : false });
    };
    for (const it of (((p || {}).profileInventory || {}).data || {}).items || []) add(it, it.bucketHash === 215593132 ? 'pm' : 'vault', null, false);
    for (const cid in (((p || {}).characterEquipment || {}).data || {})) for (const it of p.characterEquipment.data[cid].items || []) add(it, 'char', cid, true);
    for (const cid in (((p || {}).characterInventories || {}).data || {})) for (const it of p.characterInventories.data[cid].items || []) add(it, it.bucketHash === 215593132 ? 'pm' : 'char', cid, false);
    return out;
  }

  /* ===================== browser controller: workers, cancel, cache =====================
     run(request, { onProgress, workers }) -> Promise<result>. Splits the first slot across up to
     min(4, cores - 1) workers (at least one core left for the page), falls back to slices on the page when workers
     are not available. A newer run, cancel(), an account switch (d2rc:account) or a changed owner ends older ones;
     their results are dropped. Results are cached in memory only, per account, and cleared on an account switch. */
  // the worker lives next to this file; its build stamp is this file's ?v= (the deploy stamps the page's script tags)
  let BUILD = '', HERE = '';
  try { const cs = root.document && root.document.currentScript; if (cs && cs.src){ const m = /[?&]v=([^&#]+)/.exec(cs.src); BUILD = m ? m[1] : ''; HERE = new URL('.', cs.src).href; } } catch {}
  let jobSeq = 0, live = [];
  const cache = new Map();
  function cancel(why){ jobSeq++; for (const j of live) try { j.stop(why || 'cancelled'); } catch {} live = []; }
  if (root.addEventListener && root.document) root.addEventListener('d2rc:account', () => { cancel('account changed'); cache.clear(); });
  function ownerNow(){ try { return root.localStorage.getItem('acctOwner') || ''; } catch { return ''; } }
  /* Worker profiles (05J 7.1). A device preference, never part of a request: the search splits the first slot, merges
     deterministically and the result cache key ignores the worker count, so the ranking is the same for every profile
     (tests/optimizer_tests.js, tests/e2e_optimizer_worker.py). Changing the profile never starts a search.
       eco       one worker (battery, thermal, shared machines)
       balanced  up to two workers, always leaving a core for the page (default); one on a small device (2 GB or less)
       turbo     opt in: up to four workers, never all cores. Four is the ceiling the previous default shipped and was tested
                 with; wider parallelism is not offered until it is benchmarked (docs/mobile-responsive-performance.md). */
  const PROFILES = ['eco', 'balanced', 'turbo'];
  function workerProfile(){ try { const v = root.localStorage && root.localStorage.getItem('optWorkers'); return PROFILES.includes(v) ? v : 'balanced'; } catch { return 'balanced'; } }
  function setWorkerProfile(p){ if (!PROFILES.includes(p)) return false; try { root.localStorage.setItem('optWorkers', p); return true; } catch { return false; } }
  function workerCount(profile, cores, memoryGb){
    const spare = Math.max(1, (Math.floor(cores) || 1) - 1);
    if (profile === 'eco') return 1;
    if (profile === 'turbo') return Math.min(4, spare);
    return memoryGb && memoryGb <= 2 ? 1 : Math.min(2, spare);
  }
  function run(input, o){
    o = o || {};
    cancel('replaced');
    const my = ++jobSeq, owner = input && input.snapshot ? input.snapshot.owner : '';
    const key = cacheKey(input);
    if (cache.has(key)) return Promise.resolve(Object.assign({}, cache.get(key), { cached: true, timing: { cacheHit: 1, prepareMs: 0, workerStartMs: 0, computeMs: 0 } }));
    const _tp = Date.now();
    const P = prepare(input); const prepareMs = Date.now() - _tp;
    if (!P.ok) return Promise.resolve({ v: REQ_V, engine: VERSION, status: 'invalid', errors: P.errors, warnings: P.warnings });
    const cores = (root.navigator && root.navigator.hardwareConcurrency) || 2;
    const want = o.workers != null ? o.workers : workerCount(workerProfile(), cores, root.navigator && root.navigator.deviceMemory);
    const canWorker = typeof root.Worker === 'function' && root.location && /^https?:$/.test(root.location.protocol) && want > 0;
    return new Promise(resolve => {
      const parts = [], prog = [], started = Date.now();
      let finished = false, n = 0, firstAt = 0;
      const end = (status, extra) => { if (finished) return; finished = true; live = live.filter(j => j.my !== my); resolve(Object.assign({ v: REQ_V, engine: VERSION, status, sets: [] }, extra || {})); };
      const job = { my, stop: why => { for (const w of workers) try { w.terminate(); } catch {} end('cancelled', { reason: why }); } };
      const workers = [];
      live.push(job);
      const done = () => {
        if (finished) return;
        if (my !== jobSeq || (owner && ownerNow() && owner !== ownerNow())) return end('cancelled', { reason: 'account changed or a newer run' });
        const r = finalize(P, parts);
        r.work.ms = Date.now() - started;
        if (r.status === 'infeasible') r.closest = closest(input);
        const timing = { cacheHit: 0, prepareMs, workerStartMs: firstAt ? firstAt - started : 0, computeMs: r.work.ms - (firstAt ? firstAt - started : 0), workers: n };
        if (r.status === 'optimal'){ cache.set(key, r); if (cache.size > 10) cache.delete(cache.keys().next().value); }
        finished = true; live = live.filter(j => j.my !== my); resolve(Object.assign({}, r, { timing }));
      };
      const report = () => { if (o.onProgress) o.onProgress({ fraction: prog.reduce((a, x) => a + x.f, 0) / Math.max(1, prog.length), nodes: prog.reduce((a, x) => a + x.nodes, 0), ms: Date.now() - started, workers: prog.length }); };
      if (canWorker){
        n = want;
        for (let part = 0; part < n; part++){
          let w;
          try { w = new root.Worker((HERE || '') + 'armoroptimizer.worker.js' + (BUILD ? '?v=' + BUILD : '')); } catch { n = 0; break; }
          workers.push(w); prog.push({ f: 0, nodes: 0 });
          w.onmessage = e => {
            const m = e.data || {};
            if (m.job !== my) return;
            if (!firstAt) firstAt = Date.now();
            if (m.type === 'progress'){ prog[part] = { f: m.fraction, nodes: m.nodes }; report(); }
            else if (m.type === 'done'){ parts.push(m.partial); prog[part] = { f: 1, nodes: m.partial.stats.nodes }; report(); try { w.terminate(); } catch {} if (parts.length === n) done(); }
            else if (m.type === 'error'){ for (const x of workers) try { x.terminate(); } catch {} end('error', { errors: [m.message] }); }
          };
          w.onerror = ev => { for (const x of workers) try { x.terminate(); } catch {} end('error', { errors: ['Optimizer worker failed: ' + ((ev && ev.message) || 'unknown')] }); };
          w.postMessage({ type: 'run', job: my, input, shard: { part, of: n }, build: BUILD });
        }
        if (n) return;
      }
      // single thread fallback: short slices so the page keeps scrolling and typing
      prog.push({ f: 0, nodes: 0 });
      const S = createSearch(P, { part: 0, of: 1 });
      const tick = () => {
        if (finished || my !== jobSeq) return end('cancelled', { reason: 'cancelled' });
        const t0 = Date.now();
        while (Date.now() - t0 < 8){ if (S.step(2000)) break; }
        prog[0] = { f: S.progress(), nodes: S.partial().stats.nodes }; report();
        if (S.done){ parts.push(S.partial()); done(); } else setTimeout(tick, 0);
      };
      setTimeout(tick, 0);
    });
  }

  root.ArmorOptimizer = { PROFILES, workerProfile, setWorkerProfile, workerCount, VERSION, REQ_V, STATS, SLOTS, ARCH, normalize, prepare, createSearch, evaluate, finalize, solve, closest, cacheKey, fromProfile, run, cancel,
    primaryKey, fullKey, cmpKey, variants, dominates, _cache: cache };
  if (typeof module === 'object' && module.exports) module.exports = root.ArmorOptimizer;
})(typeof window !== 'undefined' ? window : typeof self !== 'undefined' ? self : globalThis);
