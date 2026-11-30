/* Armor stat rules, mod compatibility and energy validation (window.ModRules, Task 05C). Pure: no DOM, no requests,
   no storage. Shared by the Armor Optimizer engine (armoroptimizer.js, its worker) and meant for Prompt 06's mod
   management. Also require()d by tests/optimizer_tests.js. See docs/armor-optimizer.md (rules, sources, versions).

   Numbers that Bungie publishes per definition (mod energy costs, mod and fragment stat values, tuning plug values,
   set bonus piece counts) are never hard coded here: callers pass the definitions they read from the manifest, and
   a value that was not read is unknown, never guessed. The constants below are the game rules that are not in any
   single definition, each with the source it was checked against. */
(function(root){
  'use strict';
  const RULES = Object.freeze({
    version: 'armor-rules-1.0.0',
    checked: '2026-11-29',
    stats: ['Weapons', 'Health', 'Class', 'Grenade', 'Super', 'Melee'],
    // Armor 3.0 stat hashes (DIM generated-enums StatHashes; the old Mobility ... Strength hashes renamed in Edge of Fate)
    statHash: { Weapons: 2996146975, Health: 392767087, Class: 1943323491, Grenade: 1735777505, Super: 144602215, Melee: 4244567218 },
    minStat: 0,
    maxStat: 200,                         // DIM known-values MAX_STAT; D2ArmorPicker caps at 200
    generalSocketsPerPiece: 1,            // one general (stat) mod socket per piece: D2ArmorPicker MAXIMUM_STAT_MOD_AMOUNT = 5
    pieces: 5,
    statModValues: { minor: 5, major: 10 },   // DIM minorStatBoost / majorStatBoost (the mods' own investmentStats are used when read)
    artificeValue: 3,                     // DIM artificeStatBoost: legacy artifice armor, one +3 plug per piece, no energy
    tuning: { directional: 5, balanced: 1 },  // DIM tuningStatBoost / balancedTuningStatBoost (Tier 5 tuning socket)
    masterwork: {
      armor3: { perLevel: 1, maxLevel: 5, appliesTo: 'zero-base' },   // +1 per level to the three stats with no base roll (DIM isArmor3, D2AP applyMasterworkStats)
      armor2: { bonus: 2, needsEnergy: 10 },                            // legacy: +2 to every stat at full energy (DIM MASTERWORK_ARMOR_STAT_BONUS)
    },
    energy: { armor3Tier5: 11, armor3: 10, armor2Max: 10 },           // DIM maxEnergyCapacity: Tier 5 = 11; Edge of Fate drops are at max energy
    exoticsPerSet: 1,
    setBonusCounts: [2, 4],
    sources: [
      'DestinyItemManager/DIM@b14bb3ef6a06: src/app/loadout/known-values.ts, src/app/loadout-builder/types.ts, src/app/search/d2-known-values.ts, src/app/loadout-drawer/loadout-utils.ts (calculateAssumedMasterworkStats), src/app/loadout/armor-upgrade-utils.ts, src/app/loadout-builder/process/mappers.ts, src/app/loadout-builder/process-worker/auto-stat-mod-utils.ts, process.ts, set-tracker.ts',
      'Mijago/D2ArmorPicker@74d906c476d1: src/app/data/constants.ts, src/app/services/results-builder.worker.ts (applyMasterworkStats)',
      'Bungie manifest at run time: DestinyInventoryItemDefinition plug.energyCost, plug.plugCategoryIdentifier, investmentStats (isConditionallyActive); DestinyEquipableItemSetDefinition setPerks.requiredSetCount',
    ],
  });
  const STATS = RULES.stats, STAT_OF = Object.fromEntries(Object.entries(RULES.statHash).map(([k, v]) => [v, k]));
  const SLOTS = ['helmet', 'arms', 'chest', 'legs', 'class'];

  /* ---------- plug classification (from plug.plugCategoryIdentifier) ----------
     kind: general (stat and general mods), slot (helmet / arms / chest / legs / class specific), artifice, tuning,
     masterwork, activity (raid, dungeon and other fifth socket mods), stats (base stat roll plugs), intrinsic
     (archetype, exotic perks, set perks), cosmetic, weapon (weapon mods: Prompt 06), subclass, empty, unknown. */
  function plugKind(cat){
    const c = String(cat || '').toLowerCase();
    if (!c) return 'unknown';
    if (/shader|ornament|skins|transmog|memento/.test(c)) return 'cosmetic';
    if (/tuning/.test(c)) return 'tuning';
    if (/masterwork/.test(c)) return 'masterwork';
    if (/^enhancements\.artifice/.test(c)) return 'artifice';
    if (/^enhancements\.v2_general|^enhancements\.general/.test(c)) return 'general';
    if (/^enhancements\.v2_(head|arms|chest|legs|class_item)/.test(c)) return 'slot';
    if (/^v400\.weapon\.mod|weapon\.mod_|^v300\.weapon/.test(c)) return 'weapon';
    if (/aspects?$|fragments?$|supers?$|class_abilities$|movement$|melee$|grenades$|\.totems?$/.test(c)) return 'subclass';
    if (/\.stats$|plugs\.armor\.stats|armor_stats|\.stat_roll/.test(c)) return 'stats';
    if (/intrinsic|archetype|exotic|set_bonus|armor_tiering|perks?$/.test(c)) return 'intrinsic';
    if (/empty|\.default$/.test(c)) return 'empty';
    if (/^enhancements\./.test(c)) return 'activity';   // raid, dungeon, seasonal fifth socket mods
    return 'unknown';
  }
  const SLOT_CAT = { head: 'helmet', arms: 'arms', chest: 'chest', legs: 'legs', class_item: 'class' };
  const statName = h => STAT_OF[h] || null;
  /* A plug definition (DestinyInventoryItemDefinition, full or trimmed) to the shape every rule here uses. An energy
     cost that was not read stays null (never 0), so it can never fit by accident. */
  function modFromDef(def){
    if (!def || typeof def !== 'object') return null;
    const plug = def.plug || {};
    const cat = plug.plugCategoryIdentifier || def.c || '';
    const kind = plugKind(cat);
    const cost = plug.energyCost && Number.isInteger(plug.energyCost.energyCost) ? plug.energyCost.energyCost : (Number.isInteger(def.cost) ? def.cost : null);
    const stats = [], conditional = [];
    for (const iv of def.investmentStats || def.stats || []){
      const s = statName(iv.statTypeHash != null ? iv.statTypeHash : iv.stat) || (STATS.includes(iv.stat) ? iv.stat : null);
      if (!s || !Number.isFinite(iv.value)) continue;
      (iv.isConditionallyActive || iv.conditional ? conditional : stats).push({ stat: s, value: iv.value });
    }
    const m = /^enhancements\.v2_(head|arms|chest|legs|class_item)/.exec(String(cat).toLowerCase());
    return { hash: def.hash, name: ((def.displayProperties || {}).name) || def.n || '', cat, kind, slot: m ? SLOT_CAT[m[1]] : null,
      tag: kind === 'activity' ? String(cat).toLowerCase() : null, cost, stats, conditional };
  }
  // stat deltas of a list of mods ({stat: value}); conditional ones only when asked
  function statsOf(mods, withConditional){
    const out = Object.fromEntries(STATS.map(s => [s, 0]));
    for (const m of mods) for (const x of (withConditional ? (m.stats || []).concat(m.conditional || []) : (m.stats || []))) out[x.stat] += x.value;
    return out;
  }
  /* Modifiers from subclass plugs (fragments, aspects ...): every non zero stat in their investmentStats, with the
     plug's name as the source. Conditional stats are marked and only count when asked. */
  function modifiersFromPlugs(defs){
    const out = [];
    for (const d of defs || []){ const m = modFromDef(d); if (!m) continue;
      for (const x of m.stats) if (x.value) out.push({ source: m.name || String(m.hash), hash: m.hash, stat: x.stat, value: x.value, conditional: false });
      for (const x of m.conditional) if (x.value) out.push({ source: m.name || String(m.hash), hash: m.hash, stat: x.stat, value: x.value, conditional: true }); }
    return out;
  }

  /* ---------- energy ----------
     Armor 3.0: Tier 5 = 11, other tiers 10 (they drop at max). Legacy: its own capacity, or 10 when a masterwork is
     assumed. null = unknown (a piece with unknown energy never takes a mod). */
  function capacity(item, assumeMasterwork){
    if (item.system === 3){ const max = item.tier === 5 ? RULES.energy.armor3Tier5 : RULES.energy.armor3; return Number.isInteger(item.energyCap) && item.energyCap > 0 && !assumeMasterwork ? Math.min(max, item.energyCap) : max; }
    if (assumeMasterwork) return RULES.energy.armor2Max;
    return Number.isInteger(item.energyCap) ? item.energyCap : null;
  }

  /* ---------- fitting mods into one set of five pieces ----------
     pieces: [{slot, energy, activityTag, artifice}] in slot order. mods: [{hash, kind, slot, tag, cost}].
     One general socket per piece; slot specific mods go on their own piece (at most o.slotSockets each when given);
     activity mods on a piece with that tag; artifice plugs on artifice pieces, one each, no energy.
     Returns { ok, place: [{hash, slot, kind}], left } or { ok: false, reason }. An unknown cost never fits. */
  function fit(pieces, mods, o){
    o = o || {};
    const left = pieces.map(p => p.energy);
    if (left.some(e => e == null)) return { ok: false, reason: 'energy-unknown' };
    const place = [];
    for (const m of mods) if (m.cost == null) return { ok: false, reason: 'cost-unknown', mod: m.hash };
    const bad = mods.find(m => !['slot', 'activity', 'artifice', 'general'].includes(m.kind));
    if (bad) return { ok: false, reason: 'kind', mod: bad.hash };
    const per = {};
    for (const m of mods.filter(m => m.kind === 'slot')){
      const i = pieces.findIndex(p => p.slot === m.slot);
      if (i < 0) return { ok: false, reason: 'no-piece', mod: m.hash };
      per[i] = (per[i] || 0) + 1;
      if (o.slotSockets && per[i] > o.slotSockets) return { ok: false, reason: 'slot-sockets', mod: m.hash };
      left[i] -= m.cost; place.push({ hash: m.hash, slot: pieces[i].slot, kind: 'slot' });
      if (left[i] < 0) return { ok: false, reason: 'energy', mod: m.hash, slot: pieces[i].slot };
    }
    const act = mods.filter(m => m.kind === 'activity'), usedAct = new Set(), actPlace = [];
    const assignAct = k => {
      if (k === act.length) return true;
      for (let i = 0; i < pieces.length; i++){
        if (usedAct.has(i) || !pieces[i].activityTag || pieces[i].activityTag !== act[k].tag || left[i] < act[k].cost) continue;
        usedAct.add(i); left[i] -= act[k].cost; actPlace.push({ hash: act[k].hash, slot: pieces[i].slot, kind: 'activity' });
        if (assignAct(k + 1)) return true;
        usedAct.delete(i); left[i] += act[k].cost; actPlace.pop();
      }
      return false;
    };
    if (!assignAct(0)) return { ok: false, reason: 'activity' };
    place.push(...actPlace);
    const art = mods.filter(m => m.kind === 'artifice'), artPieces = pieces.map((p, i) => p.artifice ? i : -1).filter(i => i >= 0);
    if (art.length > artPieces.length) return { ok: false, reason: 'artifice' };
    art.forEach((m, k) => place.push({ hash: m.hash, slot: pieces[artPieces[k]].slot, kind: 'artifice' }));
    // general: one per piece; the costliest mod to the piece with the most energy left is exact for one-per-socket matching
    const gen = mods.filter(m => m.kind === 'general').slice().sort((a, b) => b.cost - a.cost || a.hash - b.hash);
    if (gen.length > pieces.length * RULES.generalSocketsPerPiece) return { ok: false, reason: 'general-sockets' };
    const order = pieces.map((p, i) => i).sort((a, b) => left[b] - left[a] || a - b);
    for (let k = 0; k < gen.length; k++){
      const i = order[k];
      if (left[i] < gen[k].cost) return { ok: false, reason: 'energy', mod: gen[k].hash };
      left[i] -= gen[k].cost; place.push({ hash: gen[k].hash, slot: pieces[i].slot, kind: 'general' });
    }
    return { ok: true, place, left };
  }

  /* ---------- automatic stat mods ----------
     The stat mods (and +3 artifice plugs on legacy artifice pieces) that cover every deficit with the least energy,
     then the fewest mods, then a fixed order. Exact: every minimal combination per stat is tried (the approach of DIM's
     auto-stat-mod-utils), and each candidate is checked with fit().
     deficits {stat: points short}; table {stat: {minor: {hash, cost, unlocked}, major: {...}, artifice: {hash, unlocked}}}. */
  function optionsFor(d, t, artMax){
    if (d <= 0) return [{ majors: 0, minors: 0, art: 0 }];
    const out = [], V = RULES.statModValues, A = RULES.artificeValue;
    const hasMaj = !!(t && t.major), hasMin = !!(t && t.minor), hasArt = !!(t && t.artifice) && artMax > 0;
    for (let art = 0; art <= (hasArt ? artMax : 0); art++){
      const rest = Math.max(0, d - art * A);
      for (let majors = 0; majors <= (hasMaj ? Math.ceil(rest / V.major) : 0); majors++){
        const r2 = Math.max(0, rest - majors * V.major);
        const minors = r2 > 0 ? (hasMin ? Math.ceil(r2 / V.minor) : -1) : 0;
        if (minors < 0) continue;
        const total = art * A + majors * V.major + minors * V.minor;
        if ((art && total - A >= d) || (majors && total - V.major >= d) || (minors && total - V.minor >= d)) continue;   // not minimal
        out.push({ majors, minors, art });
      }
    }
    return out;
  }
  function autoStatMods(pieces, required, deficits, table, o){
    o = o || {};
    const need = STATS.filter(s => deficits[s] > 0);
    if (!need.length){ const f = fit(pieces, required, o); return f.ok ? { ok: true, mods: [], energy: 0, count: 0, place: f.place } : { ok: false, reason: f.reason }; }
    if (!table) return { ok: false, reason: 'no-mod-data' };
    for (const s of need){ const t = table[s]; if (!t || (!t.major && !t.minor && !t.artifice)) return { ok: false, reason: 'no-mod-for-stat', stat: s }; }
    const artMax = pieces.filter(p => p.artifice).length - required.filter(m => m.kind === 'artifice').length;
    const freeGeneral = pieces.length * RULES.generalSocketsPerPiece - required.filter(m => m.kind === 'general').length;
    const opts = need.map(s => optionsFor(deficits[s], table[s], artMax));
    if (opts.some(a => !a.length)) return { ok: false, reason: 'no-mod-for-stat' };
    let best = null;
    const pick = new Array(need.length);
    const walk = (k, gen, art) => {
      if (gen > freeGeneral || art > artMax) return;
      if (k === need.length){
        const mods = [];
        need.forEach((s, i) => { const t = table[s], p = pick[i];
          for (let n = 0; n < p.majors; n++) mods.push({ hash: t.major.hash, kind: 'general', cost: t.major.cost, stat: s, value: RULES.statModValues.major, unlocked: t.major.unlocked });
          for (let n = 0; n < p.minors; n++) mods.push({ hash: t.minor.hash, kind: 'general', cost: t.minor.cost, stat: s, value: RULES.statModValues.minor, unlocked: t.minor.unlocked });
          for (let n = 0; n < p.art; n++) mods.push({ hash: t.artifice.hash, kind: 'artifice', cost: 0, stat: s, value: RULES.artificeValue, unlocked: t.artifice.unlocked }); });
        if (mods.some(m => m.cost == null)) return;
        const energy = mods.reduce((a, m) => a + m.cost, 0), count = mods.length;
        if (best && (energy > best.energy || (energy === best.energy && count >= best.count))) return;
        const f = fit(pieces, required.concat(mods), o);
        if (!f.ok) return;
        best = { ok: true, mods, energy, count, place: f.place };
        return;
      }
      for (const p of opts[k]){ pick[k] = p; walk(k + 1, gen + p.majors + p.minors, art + p.art); }
    };
    walk(0, 0, 0);
    return best || { ok: false, reason: 'mods-do-not-fit' };
  }

  root.ModRules = { RULES, STATS, STAT_OF, SLOTS, plugKind, modFromDef, statsOf, modifiersFromPlugs, capacity, fit, autoStatMods, optionsFor };
  if (typeof module === 'object' && module.exports) module.exports = root.ModRules;
})(typeof window !== 'undefined' ? window : globalThis);
