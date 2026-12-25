// Armor Optimizer engine and mod rules (armoroptimizer.js, modrules.js, Task 05C). Run: node tests/optimizer_tests.js
// (tests/e2e_optimizer_unit.py runs it in CI). Synthetic inventories (tests/fixtures/optimizer_gen.js); mod costs in
// them are test values. The exhaustive oracle below shares no search code with the engine: it enumerates every
// combination of every candidate (no pruning, no bounds) and ranks them with the documented keys.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const path = require('path');
const root = path.join(__dirname, '..');
const MR = require(path.join(root, 'modrules.js')), A = require(path.join(root, 'armoroptimizer.js')), G = require('./fixtures/optimizer_gen.js');
const S6 = A.STATS;
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x).slice(0, 500) : ''); } };
const J = JSON.stringify;
const NOW = Date.now();
const snap = { owner: 'B1:42', at: NOW, minted: 'm1', manifest: 'v9' };
const base = (o) => Object.assign({ v: 1, cls: 2, modTable: G.MOD_TABLE, snapshot: snap, upgrades: { masterwork: 'current', tuning: 'current' } }, o);
const totals = r => r.sets.map(s => S6.map(n => s.stats[n].total));
const ids = r => r.sets.map(s => s.items.map(i => i.id).join(','));

// ---------- exhaustive oracle ----------
function oracle(input){
  const P = A.prepare(input, { prune: false });
  if (!P.ok) return { status: 'invalid' };
  const order = A.SLOTS, lists = order.map(s => P.slots[s]);
  const found = new Map();
  const pick = [];
  let combos = 0;
  (function rec(d){
    if (d === 5){
      combos++;
      const r = A.evaluate(pick.slice(), P, null);
      if (r.fail) return;
      const key = A.fullKey(r.T, pick.slice(), P, r.auto);
      const ik = pick.map(v => v.id).join(',');
      const prev = found.get(ik);
      if (!prev || A.cmpKey(key, prev.key) > 0) found.set(ik, { key, ik, T: r.T, final: r.final });
      return;
    }
    for (const v of lists[d]){ pick[d] = v; rec(d + 1); }
  })(0);
  const all = [...found.values()].sort((a, b) => A.cmpKey(b.key, a.key));
  return { combos, top: all.slice(0, P.q.limit.results), count: all.length };
}
function sameAsOracle(input, label){
  const r = A.solve(input, { noClosest: true }), o = oracle(input);
  const engineIds = r.sets.flatMap(s => [s.items.map(i => i.id).join(',')].concat(s.alternatives.map(a => a.join(','))));
  const want = o.top.map(e => e.ik);
  // the engine groups equivalent sets (same stats and exotic) under one entry; order of the expanded list must match
  const got = [];
  for (const s of r.sets){ got.push(s.items.map(i => i.id).join(',')); for (const a of s.alternatives) got.push(a.join(',')); }
  const n = Math.min(got.length, want.length);
  ok(r.status === (o.top.length ? 'optimal' : 'infeasible') && J(got) === J(want), label + ' (' + o.combos + ' combinations, ' + o.count + ' valid)', { got: got.slice(0, 4), want: want.slice(0, 4), status: r.status });
  return { r, o };
}

(async () => {
  console.log('1. rules and mod fitting');
  ok(MR.RULES.maxStat === 200 && MR.RULES.statModValues.major === 10 && MR.RULES.energy.armor3Tier5 === 11 && MR.RULES.sources.length >= 3, 'versioned rules with sources (200 cap, +10 / +5, Tier 5 energy 11)');
  ok(MR.plugKind('enhancements.v2_general') === 'general' && MR.plugKind('enhancements.v2_head') === 'slot' && MR.plugKind('enhancements.artifice') === 'artifice' && MR.plugKind('core.gear_systems.armor_tiering.plugs.tuning.mods') === 'tuning'
    && MR.plugKind('v460.plugs.armor.masterworks') === 'masterwork' && MR.plugKind('enhancements.raid_v620') === 'activity' && MR.plugKind('shared.solar.fragments') === 'subclass' && MR.plugKind('v400.weapon.mod_guns') === 'weapon' && MR.plugKind('shader') === 'cosmetic', 'plug kinds from category identifiers (armor, weapon, subclass, cosmetic)');
  const frag = MR.modifiersFromPlugs([{ hash: 1, displayProperties: { name: 'Ember of X' }, plug: { plugCategoryIdentifier: 'shared.solar.fragments' }, investmentStats: [{ statTypeHash: MR.RULES.statHash.Grenade, value: 10 }, { statTypeHash: MR.RULES.statHash.Weapons, value: -10 }, { statTypeHash: 1, value: 5 }] },
    { hash: 2, displayProperties: { name: 'Font' }, plug: { plugCategoryIdentifier: 'enhancements.v2_head' }, investmentStats: [{ statTypeHash: MR.RULES.statHash.Super, value: 30, isConditionallyActive: true }] }]);
  ok(J(frag.map(m => [m.stat, m.value, m.conditional])) === J([['Grenade', 10, false], ['Weapons', -10, false], ['Super', 30, true]]), 'fragment bonuses and penalties from investmentStats; conditional kept apart; unknown stats ignored');
  ok(MR.modFromDef({ hash: 3, plug: { plugCategoryIdentifier: 'enhancements.v2_general' } }).cost === null, 'an energy cost that was not read is unknown, never 0');
  const pcs = cap => MR.RULES.stats.length && ['helmet', 'arms', 'chest', 'legs', 'class'].map((s, i) => ({ slot: s, energy: cap[i], activityTag: null, artifice: false }));
  ok(!MR.fit(pcs([10, 10, 10, 10, 10]), [{ hash: 9, kind: 'general', cost: null }]).ok, 'a mod with unknown cost never fits');
  ok(MR.fit(pcs([3, 3, 3, 3, 4]), [{ hash: 1, kind: 'general', cost: 4 }, { hash: 2, kind: 'general', cost: 3 }]).ok && !MR.fit(pcs([3, 3, 3, 3, 3]), [{ hash: 1, kind: 'general', cost: 4 }]).ok, 'general mods: one per piece, against each piece\'s energy');
  ok(!MR.fit(pcs([10, 10, 10, 10, 10]), Array.from({ length: 6 }, (_, i) => ({ hash: i, kind: 'general', cost: 1 }))).ok, 'six general mods do not fit five pieces');
  ok(!MR.fit(pcs([10, 10, 10, 10, 10]), [{ hash: 1, kind: 'slot', slot: 'helmet', cost: 6 }, { hash: 2, kind: 'slot', slot: 'helmet', cost: 5 }]).ok, 'slot mods share their piece\'s energy');
  ok(!MR.fit(pcs([10, 10, 10, 10, 10]), [{ hash: 1, kind: 'activity', tag: 'raid', cost: 1 }]).ok && MR.fit([{ slot: 'helmet', energy: 10, activityTag: 'raid' }].concat(pcs([10, 10, 10, 10, 10]).slice(1)), [{ hash: 1, kind: 'activity', tag: 'raid', cost: 1 }]).ok, 'activity mods need a piece with that socket');
  // exactness of automatic mods against brute force over every assignment of the 13 options per piece
  const r = G.rng(11);
  let agree = 0, cases = 0;
  for (let t = 0; t < 120; t++){
    const caps = Array.from({ length: 5 }, () => Math.floor(r() * 11));
    const def = {}; for (const s of S6) if (r() < 0.35) def[s] = 1 + Math.floor(r() * 24);
    const got = MR.autoStatMods(pcs(caps), [], def, G.MOD_TABLE);
    const opts = [null].concat(S6.flatMap(s => [['minor', s], ['major', s]]));
    let best = null;
    const cur = [];
    (function rec(i){
      if (i === 5){
        const add = Object.fromEntries(S6.map(s => [s, 0])); let e = 0, n = 0;
        for (let k = 0; k < 5; k++){ const o = cur[k]; if (!o) continue; const m = G.MOD_TABLE[o[1]][o[0]]; if (m.cost > caps[k]) return; e += m.cost; n++; add[o[1]] += o[0] === 'major' ? 10 : 5; }
        if (!S6.every(s => add[s] >= (def[s] || 0))) return;
        if (!best || e < best.e || (e === best.e && n < best.n)) best = { e, n };
        return;
      }
      for (const o of opts){ if (o && G.MOD_TABLE[o[1]][o[0]].cost > caps[i]) continue; cur[i] = o; rec(i + 1); }
    })(0);
    cases++;
    if ((!best && !got.ok) || (best && got.ok && got.energy === best.e && got.count === best.n)) agree++;
  }
  ok(agree === cases, 'automatic stat mods: least energy, then fewest mods, equal to brute force in ' + cases + ' random cases', { agree, cases });
  ok(!MR.autoStatMods(pcs([10, 10, 10, 10, 10]), [], { Weapons: 5 }, null).ok, 'no mod data: a shortfall can not be covered');
  const art = MR.autoStatMods(['helmet', 'arms', 'chest', 'legs', 'class'].map(s => ({ slot: s, energy: 0, artifice: true })), [], { Health: 6 }, G.MOD_TABLE);
  ok(art.ok && art.energy === 0 && art.mods.every(m => m.kind === 'artifice') && art.mods.length === 2, 'legacy artifice plugs (+3, no energy) cover a small shortfall');

  console.log('2. request contract');
  ok(!A.normalize({ cls: 2, v: 2 }).ok && /newer/.test(A.normalize({ cls: 2, v: 2 }).errors[0]), 'a newer request version is refused');
  ok(!A.normalize({ cls: 9 }).ok, 'class required');
  ok(/above maximum/.test(A.normalize({ cls: 2, stats: { Weapons: { min: 150, max: 100 } } }).errors.join()), 'minimum above maximum refused with a reason');
  ok(/nothing to optimize/.test(A.normalize({ cls: 2, stats: Object.fromEntries(S6.map(s => [s, { ignore: true }])) }).errors.join()), 'everything ignored refused');
  ok(/both pinned and excluded/.test(A.normalize({ cls: 2, pinned: ['1'], excluded: ['1'] }).errors.join()), 'pinned and excluded at once refused');
  const nz = A.normalize({ cls: 2, stats: { Weapons: { min: 250, max: 300 } } }).req.stats.Weapons;
  ok(nz.min === 200 && nz.max === 200, 'stat ranges clamp to 0..200');
  ok(/2 or 4/.test(A.normalize({ cls: 2, sets: { 901: 3 } }).errors.join()), 'set bonus counts are 2 or 4');

  console.log('3. exhaustive oracle on small inventories (exact mode)');
  const small = (seed, n, o) => G.inventory(n, seed, Object.assign({ cls: 2 }, o));
  let k = 0;
  for (const seed of [1, 2, 3, 4, 5]){
    const items = small(seed, 15);
    sameAsOracle(base({ items, order: ['Weapons', 'Health', 'Class', 'Super', 'Grenade', 'Melee'] }), 'priority order, seed ' + seed);
    sameAsOracle(base({ items, stats: { Grenade: { min: 60 }, Health: { min: 50 } }, objective: 'total', upgrades: { masterwork: 'assume', tuning: 'optimize' } }), 'minimums + total + tuning optimize + assume masterwork, seed ' + seed);
    k++;
  }
  sameAsOracle(base({ items: small(6, 15), objective: 'balanced', stats: { Weapons: { max: 100 }, Super: { ignore: true } } }), 'balanced objective with a soft max and an ignored stat');
  sameAsOracle(base({ items: small(7, 15), exotic: { mode: 'any' }, stats: { Class: { min: 40 } } }), 'any exotic required');
  sameAsOracle(base({ items: small(8, 15), exotic: { mode: 'none' } }), 'no exotic');
  sameAsOracle(base({ items: small(9, 15, { exoticShare: 0.5 }), stats: { Health: { min: 60, max: 80, strictMax: true } } }), 'strict maximum (no dominance on that stat)');
  sameAsOracle(base({ items: small(10, 15), sets: { 901: 2 } }), 'set bonus: two pieces of a set');
  sameAsOracle(base({ items: small(11, 20), sets: { '-1': 4 } }), 'set bonus: four pieces of any one set');
  sameAsOracle(base({ items: small(12, 15), limit: { results: 1 } }), 'one result: pruning needs one dominator');
  sameAsOracle(base({ items: small(13, 15), prefer: ['fewest-changes'], stats: { Melee: { min: 40 } } }), 'least changes preference');
  sameAsOracle(base({ items: small(14, 15), modifiers: [{ source: 'Fragment', stat: 'Weapons', value: -10 }, { source: 'Fragment', stat: 'Grenade', value: 10 }], stats: { Grenade: { min: 70 } } }), 'subclass fragment bonus and penalty');
  sameAsOracle(base({ items: small(15, 15, { legacyShare: 0.4 }), includeLegacy: true, upgrades: { masterwork: 'assume', tuning: 'current' } }), 'legacy and Armor 3.0 mixed (legacy included)');
  sameAsOracle(base({ items: small(16, 15), stats: { Grenade: { min: 130 }, Health: { min: 90 } } }), 'demanding minimums (often infeasible)');
  sameAsOracle(base({ items: small(17, 15), stats: { Health: { min: 70 } }, requiredMods: [{ hash: 61, kind: 'slot', slot: 'helmet', cost: 9, stats: [], unlocked: true }, { hash: 62, kind: 'general', cost: 3, stats: [{ stat: 'Class', value: 10 }], unlocked: true }] }), 'required slot and general mods with energy limits');
  sameAsOracle(base({ items: small(18, 15, { legacyShare: 1 }).map((x, i) => Object.assign(x, { artifice: i % 2 === 0 })), includeLegacy: true, stats: { Weapons: { min: 70 }, Super: { min: 60 } } }), 'legacy artifice armor with automatic +3 plugs');
  sameAsOracle(base({ items: small(19, 15), objective: 'total', stats: { Weapons: { max: 60 }, Melee: { ignore: true } }, exotic: { mode: 'any' } }), 'total objective with a cap, an ignored stat and a required exotic');

  // randomized: larger inventories, random stat ranges, objectives, exotic modes, sets, results asked for
  const rr = G.rng(99);
  let agreeR = 0;
  for (let t = 0; t < 20; t++){
    const tuning = t % 4 === 0, n = tuning ? 10 : 25 + Math.floor(rr() * 10);
    const stats = {};
    for (const s of S6){ const x = rr(); if (x < 0.25) stats[s] = { min: 20 + Math.floor(rr() * 60) }; else if (x < 0.35) stats[s] = { ignore: true }; else if (x < 0.45) stats[s] = { max: 40 + Math.floor(rr() * 60), strictMax: rr() < 0.3 }; }
    if (S6.every(s => stats[s] && stats[s].ignore)) delete stats.Weapons;
    const input = base({ items: G.inventory(n, 200 + t, { cls: 2, exoticShare: 0.3 }), stats, order: S6.slice().sort(() => rr() - 0.5), objective: ['priority', 'total', 'balanced'][t % 3],
      exotic: { mode: ['optional', 'any', 'none'][Math.floor(rr() * 3)] }, sets: rr() < 0.25 ? { 901: 2 } : {}, limit: { results: 1 + Math.floor(rr() * 8) }, upgrades: { masterwork: rr() < 0.5 ? 'assume' : 'current', tuning: tuning ? 'optimize' : 'current' } });
    const r = A.solve(input, { noClosest: true }), o = oracle(input);
    const got = []; for (const s of r.sets){ got.push(s.items.map(i => i.id).join(',')); for (const a of s.alternatives) got.push(a.join(',')); }
    const want = o.top.map(e => e.ik), m = Math.min(got.length, want.length);
    if (J(got) === J(want)) agreeR++; else console.log('    mismatch', t, J({ got: got.slice(0, 3), want: want.slice(0, 3) }));
  }
  ok(agreeR === 20, 'randomized: 20 generated requests (25 to 34 pieces, or 10 with every tuning) match the exhaustive oracle', agreeR);

  console.log('4. constraints always hold in results');
  const inv = G.inventory(300, 21);
  const reqs = [
    base({ items: inv, stats: { Grenade: { min: 120 }, Health: { min: 90 }, Class: { min: 70 } }, upgrades: { masterwork: 'assume', tuning: 'optimize' } }),
    base({ items: inv, cls: 0, order: ['Weapons', 'Health', 'Class', 'Super', 'Grenade', 'Melee'], exotic: { mode: 'any' } }),
    base({ items: inv, cls: 1, stats: { Melee: { min: 80, max: 100, strictMax: true } }, sets: { 902: 2 } }),
  ];
  for (const q of reqs){
    const res = A.solve(q, { noClosest: true });
    const nq = A.normalize(q).req;
    const good = res.sets.every(s => {
      const its = s.items, idset = new Set(its.map(i => i.id));
      const src = its.map(i => inv.find(x => x.id === i.id));
      return idset.size === 5 && src.every(x => x && x.cls === nq.cls) && its.filter(i => i.exotic).length <= 1 && (nq.exotic.mode !== 'any' || its.some(i => i.exotic))
        && S6.every(n => s.stats[n].total <= 200 && s.stats[n].total >= 0 && (nq.stats[n].ignore || s.stats[n].total >= nq.stats[n].min) && (!nq.stats[n].strictMax || s.stats[n].total <= nq.stats[n].max))
        && Object.keys(nq.sets).every(h => src.filter(x => String(x.set) === h).length >= nq.sets[h]) && ['helmet', 'arms', 'chest', 'legs', 'class'].every(sl => its.some(i => i.slot === sl));
    });
    ok(res.sets.length && good, 'every result: five slots, one class, distinct instances, at most one exotic, minimums, caps, strict max, sets (' + res.status + ', ' + res.sets.length + ' sets)');
  }
  const pr = A.solve(base({ items: inv, pinned: [inv.find(x => x.cls === 2 && x.slot === 'chest').id], excluded: inv.filter(x => x.cls === 2 && x.slot === 'helmet').slice(0, 30).map(x => x.id) }), { noClosest: true });
  ok(pr.sets.every(s => s.items.some(i => i.id === inv.find(x => x.cls === 2 && x.slot === 'chest').id) && !s.items.some(i => inv.filter(x => x.cls === 2 && x.slot === 'helmet').slice(0, 30).some(x => x.id === i.id))), 'pinned piece in every result, excluded pieces in none');
  const exHash = inv.find(x => x.cls === 2 && x.exotic).hash;
  const eh = A.solve(base({ items: inv, exotic: { mode: 'hash', hash: exHash } }), { noClosest: true });
  ok(eh.sets.length && eh.sets.every(s => s.items.filter(i => i.exotic).length === 1 && s.items.find(i => i.exotic).hash === exHash), 'chosen exotic in every result');
  const loc = A.solve(base({ items: inv, locations: ['vault'] }), { noClosest: true });
  ok(loc.sets.every(s => s.items.every(i => i.loc === 'vault')) && loc.dropped['location filter'] > 0, 'location filter respected and counted');
  const leg = A.solve(base({ items: G.inventory(60, 22, { cls: 2, legacyShare: 1 }) }), { noClosest: true });
  ok(leg.status === 'infeasible' && leg.dropped['legacy armor (not included)'] === 60 && leg.why.some(w => /No helmet/.test(w)), 'legacy armor only when asked for; otherwise the result says why there is nothing');
  const t5only = A.solve(base({ items: inv, minTier: 5 }), { noClosest: true });
  ok(t5only.sets.every(s => s.items.every(i => i.tier === 5)), 'tier filter');

  console.log('5. stat model: masterwork, tuning, legacy, conditional, unknowns');
  const p3 = G.piece(G.rng(3), { id: 'a', slot: 'helmet', cls: 2, tier: 5, mw: 2, arch: 'Grenadier', tert: 'Class', tuned: 'Grenade' });
  const q0 = A.normalize(base({ items: [] })).req;
  const v0 = A.variants(p3, q0)[0];
  ok(S6.every((s, i) => v0.stats[i] === (p3.base[s] ? p3.base[s] : 2)), 'Armor 3.0 current masterwork 2: +2 to the three zero stats only');
  const va = A.variants(p3, A.normalize(base({ items: [], upgrades: { masterwork: 'assume', tuning: 'off' } })).req)[0];
  ok(S6.every((s, i) => va.stats[i] === (p3.base[s] ? p3.base[s] : 5)) && va.assumptions === 1 && /masterwork 2 to 5/.test(va.assume[0]), 'assumed masterwork: +5 to the zero stats, labelled as an assumption');
  const vt = A.variants(p3, A.normalize(base({ items: [], upgrades: { tuning: 'optimize' } })).req);
  ok(vt.length === 7 && vt.filter(v => v.tuning).length === 6 && vt.some(v => v.stats[3] === v0.stats[3] + 5), 'tuning optimize: no tuning, five directional plugs, Balanced (sourced from the piece\'s own plugs)');
  const bal = vt.find(v => v.tuning === 7099);
  ok(S6.every((s, i) => bal.stats[i] === v0.stats[i] + (p3.base[s] ? 0 : 1)), 'Balanced tuning: +1 to the three zero stats');
  const lg = G.legacy(G.rng(4), { id: 'L', slot: 'arms', cls: 2, mw: false });
  const lv = A.variants(lg, A.normalize(base({ items: [], includeLegacy: true, upgrades: { masterwork: 'assume' } })).req)[0];
  ok(S6.every((s, i) => lv.stats[i] === lg.base[s] + 2) && lv.energy === 10 && lv.assumptions === 1, 'legacy masterwork: +2 to every stat and 10 energy, only as an assumption');
  const lv0 = A.variants(lg, A.normalize(base({ items: [], includeLegacy: true })).req)[0];
  ok(S6.every((s, i) => lv0.stats[i] === lg.base[s]) && lv0.energy === 7, 'legacy without masterwork: Armor 3.0 rules are not applied to it');
  const itemsC = G.inventory(120, 31, { cls: 2 });
  const noCond = A.solve(base({ items: itemsC, modifiers: [{ source: 'Font', stat: 'Super', value: 30, conditional: true }], stats: { Super: { min: 110 } } }), { noClosest: true });
  const withCond = A.solve(base({ items: itemsC, modifiers: [{ source: 'Font', stat: 'Super', value: 30, conditional: true }], stats: { Super: { min: 110 } }, includeConditional: true }), { noClosest: true });
  ok((!noCond.sets.length || noCond.sets[0].stats.Super.conditional === 30) && withCond.sets.length && withCond.sets[0].stats.Super.modifiers === 30 && withCond.sets[0].status === 'theoretical' && withCond.sets[0].why.some(w => /conditional/.test(w)), 'conditional stats count only when asked, and then the result is not ready');
  const unk = itemsC.map((x, i) => i % 2 ? x : Object.assign({}, x, { statsKnown: false }));
  const ru = A.solve(base({ items: unk }), { noClosest: true });
  ok(ru.sets.some(s => s.status === 'theoretical' && s.why.some(w => /could not be fully read/.test(w))), 'unknown stats: never ready, labelled');
  const rm = A.solve(base({ items: itemsC, modTable: null, stats: { Grenade: { min: 140 } } }), { noClosest: true });
  ok(rm.sets.every(s => s.autoMods.length === 0 && s.stats.Grenade.total >= 140) && rm.warnings.some(w => /no mod data/.test(w)), 'no mod data: minimums only from armor, said so');
  const unl = Object.fromEntries(S6.map(s => [s, Object.assign({}, G.MOD_TABLE[s], { major: Object.assign({}, G.MOD_TABLE[s].major, { unlocked: null }) })]));
  const ro = A.solve(base({ items: itemsC, modTable: unl, stats: { Grenade: { min: 150 } } }), { noClosest: true });
  ok(!ro.sets.length || ro.sets.filter(s => s.autoMods.some(m => m.unlocked !== true)).every(s => s.status === 'theoretical'), 'mods of unknown ownership: theoretical, not ready');
  const stale = A.solve(base({ items: itemsC, snapshot: Object.assign({}, snap, { at: NOW - 3600e3 }) }), { noClosest: true });
  ok(stale.sets.every(s => s.status === 'theoretical') && stale.warnings.some(w => /15 minutes/.test(w)), 'stale inventory read: nothing ready');
  const req = A.solve(base({ items: itemsC, requiredMods: [{ hash: 5, kind: 'slot', slot: 'helmet', cost: 12, stats: [] }] }), { noClosest: true });
  ok(req.status === 'infeasible' && req.why.some(w => /energy/.test(w) || /minimums/.test(w) || /fit/.test(w)), 'a required mod that fits no helmet: infeasible with a reason', req.why);
  const reqOk = A.solve(base({ items: itemsC, requiredMods: [{ hash: 5, kind: 'general', cost: 3, stats: [{ stat: 'Health', value: 10 }], unlocked: true }] }), { noClosest: true });
  ok(reqOk.sets[0].stats.Health.requiredMods === 10 && reqOk.sets[0].placement.some(p => p.hash === 5), 'required general mod placed, its stats counted');

  console.log('6. exotic class items, perks, duplicates, determinism, shards, limits');
  const cls = G.inventory(150, 41, { cls: 1, exoticShare: 0 });
  cls.push(Object.assign(G.piece(G.rng(9), { id: 'ECI1', slot: 'class', cls: 1, exotic: true, tier: 5, perks: [11, 22] }), { hash: 266021826 }));
  cls.push(Object.assign(G.piece(G.rng(10), { id: 'ECI2', slot: 'class', cls: 1, exotic: true, tier: 5, perks: [11, 33] }), { hash: 266021826 }));
  const eci = A.solve(base({ items: cls, cls: 1, requirePerks: [11, 33], exotic: { mode: 'hash', hash: 266021826 } }), { noClosest: true });
  ok(eci.sets.length && eci.sets.every(s => s.items.some(i => i.id === 'ECI2') && !s.items.some(i => i.id === 'ECI1')), 'exotic class item: only the copy with the asked perk pair');
  const dup = A.solve(base({ items: itemsC.concat(itemsC.slice(0, 10)) }), { noClosest: true });
  ok(dup.warnings.some(w => /duplicate item instance/.test(w)) && dup.sets.every(s => new Set(s.items.map(i => i.id)).size === 5), 'duplicate instances in the input: counted once, never twice in a set');
  const shuffled = itemsC.slice().sort((a, b) => (a.id.charCodeAt(a.id.length - 1) * 7 % 13) - (b.id.charCodeAt(b.id.length - 1) * 7 % 13));
  const d1 = A.solve(base({ items: itemsC, stats: { Grenade: { min: 100 } } }), { noClosest: true }), d2 = A.solve(base({ items: shuffled, stats: { Grenade: { min: 100 } } }), { noClosest: true });
  ok(J(ids(d1)) === J(ids(d2)) && J(totals(d1)) === J(totals(d2)), 'deterministic: input order does not change results');
  const sh = A.solve(base({ items: inv, stats: { Grenade: { min: 110 } } }), { noClosest: true, shards: 3 }), s1 = A.solve(base({ items: inv, stats: { Grenade: { min: 110 } } }), { noClosest: true });
  ok(J(ids(sh)) === J(ids(s1)) && sh.work.workers === 3, 'three shards (as the workers split it) give the same results as one');
  const tl = A.solve(base({ items: G.inventory(900, 51), stats: { Grenade: { min: 150 }, Health: { min: 100 }, Class: { min: 70 } }, limit: { nodes: 20000 } }), { noClosest: true });
  ok(tl.approximate === true && (tl.status === 'best-found' || tl.status === 'incomplete') && tl.work.limits && tl.work.limits.nodes === 20000, 'a work limit: labelled best found / incomplete, never optimal, limits shown');
  ok(tl.work.nodes <= 20000 + 1 && tl.work.represented > tl.work.nodes, 'work counts are real (nodes visited vs combinations represented)');

  console.log('7. monotonicity and ranking properties');
  const mono = G.inventory(240, 61, { cls: 2 });
  const lo = A.solve(base({ items: mono, stats: { Grenade: { min: 100 } } }), { noClosest: true }), hi = A.solve(base({ items: mono, stats: { Grenade: { min: 130 } } }), { noClosest: true });
  ok(!hi.sets.length || A.cmpKey(hi.sets[0].score.primary, lo.sets[0].score.primary) <= 0, 'a higher minimum never gives a better best set');
  const more = A.solve(base({ items: mono.concat(G.inventory(60, 62, { cls: 2 })), stats: { Grenade: { min: 100 } } }), { noClosest: true });
  ok(A.cmpKey(more.sets[0].score.primary, lo.sets[0].score.primary) >= 0, 'more armor never gives a worse best set');
  const ord = A.solve(base({ items: mono, order: ['Melee', 'Weapons', 'Health', 'Class', 'Grenade', 'Super'] }), { noClosest: true });
  ok(ord.sets.every((s, i) => i === 0 || s.stats.Melee.scored <= ord.sets[0].stats.Melee.scored) && ord.sets[0].stats.Melee.scored >= Math.max(...lo.sets.map(s => s.stats.Melee.scored)), 'first priority stat is maximized first');
  const keys = lo.sets.map(s => s.score.key);
  ok(keys.every((k, i) => i === 0 || A.cmpKey(keys[i - 1], k) >= 0), 'results in rank order');
  ok(lo.pareto.length >= 1 && lo.pareto.includes(1), 'Pareto alternatives listed (the best is always one)');
  const tot = A.solve(base({ items: mono, objective: 'total' }), { noClosest: true });
  ok(tot.sets[0].score.primary[0] >= Math.max(...lo.sets.map(s => S6.reduce((a, n) => a + s.stats[n].scored, 0))), 'total objective maximizes the capped total');
  ok(lo.sets.every(s => S6.every(n => s.stats[n].total === Math.min(200, s.stats[n].armor + s.stats[n].requiredMods + s.stats[n].modifiers + s.stats[n].autoMods))), 'every total is explained: armor + mods + modifiers + automatic mods (no invented points)');

  console.log('8. owner sample goals (sample goals, not meta)');
  const owner = G.inventory(1500, 71);
  const pve = A.solve(base({ items: owner, cls: 2, stats: { Grenade: { min: 150 }, Health: { min: 100 }, Class: { min: 70 } }, order: ['Grenade', 'Health', 'Class', 'Super', 'Weapons', 'Melee'], upgrades: { masterwork: 'assume', tuning: 'optimize' } }));
  ok(pve.status === 'optimal' ? pve.sets[0].stats.Grenade.total >= 150 && pve.sets[0].stats.Health.total >= 100 && pve.sets[0].stats.Class.total >= 70 : (pve.why.length > 0 && !!pve.closest), 'Warlock PvE: Grenade 150+, Health 100+, Class 70+ (' + pve.status + (pve.sets[0] ? ': ' + S6.map(n => n + ' ' + pve.sets[0].stats[n].total).join(', ') : '') + ')');
  const pvp = A.solve(base({ items: owner, cls: 2, order: ['Weapons', 'Health', 'Class', 'Super', 'Grenade', 'Melee'] }));
  ok(pvp.status === 'optimal' && pvp.sets[0].stats.Weapons.scored >= Math.max(...pvp.sets.map(s => s.stats.Weapons.scored)), 'PvP: Weapons first, then Health, Class, Super (' + S6.map(n => n + ' ' + pvp.sets[0].stats[n].total).join(', ') + ')');
  const imp = A.solve(base({ items: G.inventory(150, 72), cls: 2, stats: { Grenade: { min: 200 }, Health: { min: 200 }, Class: { min: 200 } } }));
  ok(imp.status === 'infeasible' && imp.why.some(w => /out of reach|at once/.test(w)) && imp.closest && imp.closest.sets.length && /do not meet/.test(imp.closest.note), 'impossible goals: reported, with the closest sets labelled as not meeting them');
  ok(imp.bestAttainable.Grenade && imp.bestAttainable.Grenade.armor > 0, 'best attainable per stat reported');

  console.log('9. cache keys, profile reader');
  const k1 = A.cacheKey(base({ items: itemsC })), k2 = A.cacheKey(base({ items: itemsC, snapshot: Object.assign({}, snap, { owner: 'B2:77' }) })), k3 = A.cacheKey(base({ items: itemsC, pinned: [itemsC[0].id] }));
  ok(k1 !== k2 && k1 !== k3 && k1.startsWith('B1:42|') && k1.includes(MR.RULES.version) && k1.includes(A.VERSION), 'cache key: account, read, manifest, rules and engine versions, and the whole request');
  const kb = base({ items: itemsC });
  const variantsK = [
    ['inventory (a stat changed)', Object.assign({}, kb, { items: itemsC.map((x, i) => i ? x : Object.assign({}, x, { base: Object.assign({}, x.base, { Grenade: x.base.Grenade + 1 }) })) })],
    ['inventory read time', Object.assign({}, kb, { snapshot: Object.assign({}, snap, { at: snap.at + 1 }) })],
    ['subclass modifiers', Object.assign({}, kb, { modifiers: [{ source: 'Fragment', stat: 'Grenade', value: 10 }] })],
    ['required mods', Object.assign({}, kb, { requiredMods: [{ hash: 1, kind: 'general', cost: 3, stats: [] }] })],
    ['mod data', Object.assign({}, kb, { modTable: null })],
    ['manifest version', Object.assign({}, kb, { snapshot: Object.assign({}, snap, { manifest: 'v10' }) })],
    ['upgrade assumptions', Object.assign({}, kb, { upgrades: { masterwork: 'assume', tuning: 'current' } })] ];
  const kk = A.cacheKey(kb);
  ok(variantsK.every(([, r2]) => A.cacheKey(r2) !== kk) && A.cacheKey(base({ items: itemsC })) === kk, 'cache key changes with inventory, read time, subclass, required mods, mod data, manifest and upgrade choices, and only then');
  const H = MR.RULES.statHash;
  const plugDefs = {
    9001: { hash: 9001, displayProperties: { name: 'Grenadier' }, plug: { plugCategoryIdentifier: 'armor_archetypes' }, investmentStats: [] },
    9002: { hash: 9002, plug: { plugCategoryIdentifier: 'v460.plugs.armor.masterworks.stacks' }, investmentStats: [{ statTypeHash: H.Weapons, value: 3 }, { statTypeHash: H.Health, value: 3 }, { statTypeHash: H.Melee, value: 3 }] },
    9003: { hash: 9003, plug: { plugCategoryIdentifier: 'enhancements.v2_general', energyCost: { energyCost: 3 } }, investmentStats: [{ statTypeHash: H.Grenade, value: 10 }] },
    9004: { hash: 9004, plug: { plugCategoryIdentifier: 'core.gear_systems.armor_tiering.plugs.tuning.mods' }, investmentStats: [{ statTypeHash: H.Grenade, value: 5 }, { statTypeHash: H.Super, value: -5 }] },
    9005: { hash: 9005, plug: { plugCategoryIdentifier: 'core.gear_systems.armor_tiering.plugs.tuning.mods' }, investmentStats: [{ statTypeHash: H.Weapons, value: 1 }, { statTypeHash: H.Health, value: 1 }, { statTypeHash: H.Melee, value: 1 }] },
    9006: { hash: 9006, plug: { plugCategoryIdentifier: 'mystery.plugs' }, investmentStats: [{ statTypeHash: H.Class, value: 4 }] } };
  const prof = { profileInventory: { data: { items: [{ itemHash: 501, itemInstanceId: '6917529000000000001', bucketHash: 138197802 }, { itemHash: 502, itemInstanceId: '6917529000000000002', bucketHash: 138197802 }] } },
    characterEquipment: { data: { w1: { items: [{ itemHash: 503, itemInstanceId: '6917529000000000003', bucketHash: 3551918588 }] } } }, characterInventories: { data: { w1: { items: [] } } },
    itemComponents: { instances: { data: { '6917529000000000001': { gearTier: 5, energy: { energyCapacity: 11 }, primaryStat: { value: 550 } }, '6917529000000000002': { gearTier: 3, energy: { energyCapacity: 10 } }, '6917529000000000003': { energy: { energyCapacity: 10 } } } },
      stats: { data: { '6917529000000000001': { stats: { [H.Grenade]: 45, [H.Super]: 25, [H.Class]: 20, [H.Weapons]: 3, [H.Health]: 3, [H.Melee]: 3 } }, '6917529000000000002': { stats: { [H.Grenade]: 30, [H.Class]: 26 } } } },
      sockets: { data: { '6917529000000000001': { sockets: [{ plugHash: 9001 }, { plugHash: 9002 }, { plugHash: 9003 }, { plugHash: 9004 }] }, '6917529000000000002': { sockets: [{ plugHash: 9006 }] } } },
      reusablePlugs: { data: { '6917529000000000001': { plugs: { 3: [{ plugItemHash: 9004 }, { plugItemHash: 9005 }] } } } } } };
  for (const id in prof.itemComponents.stats.data){ const s = prof.itemComponents.stats.data[id].stats; for (const h in s) s[h] = { value: s[h] }; }
  const defs = { 501: { n: 'Grenadier Hood', b: 3448274439, c: 2, tier: 5, it: 2 }, 502: { n: 'Mystery Gloves', b: 3551918588, c: 2, tier: 5, it: 2 }, 503: { n: 'Old Gloves', b: 3551918588, c: 2, tier: 5, it: 2 } };
  const read = A.fromProfile(prof, { defs, plugDefs, setOf: h => h === 501 ? { hash: 901, name: 'Set' } : null, inLoadout: id => id.endsWith('1') });
  const h1 = read.find(x => x.id === '6917529000000000001');
  ok(read.length === 3 && typeof h1.id === 'string' && h1.slot === 'helmet' && h1.system === 3 && h1.tier === 5 && h1.arch === 'Grenadier' && h1.set === 901 && h1.inLoadouts, 'profile reader: exact string ids, slot, Armor 3.0, tier, archetype, set, saved loadout use');
  ok(J(S6.map(s => h1.base[s])) === J([0, 0, 20, 30, 30, 0]) && h1.mw === 3, 'raw roll = Bungie stats minus mod, masterwork and tuning plugs (Grenade 45 - 10 mod - 5 tuning; Super 25 + 5)');
  ok(h1.tuning && h1.tuning.current === 9004 && h1.tuning.options.length === 2 && h1.tuning.options.some(o => o.balanced), 'tuning: current plug and the options this copy can take, from its own plugs');
  ok(read.find(x => x.id === '6917529000000000002').statsKnown === false, 'a plug with stats the rules can not place: stats marked not fully known');
  const old = read.find(x => x.id === '6917529000000000003');
  ok(old.system === 2 && old.equipped && old.loc === 'char' && old.statsKnown === false, 'legacy piece without a stats read: legacy, equipped, stats unknown');

  console.log('10. Bungie plug shapes: zero-base masterwork and Balanced Tuning, class fragments (DIM stats-conditional rules)');
  // Bungie lists the Armor 3.0 masterwork plug's value on all six stats and Balanced Tuning's +1 on all six; they
  // only count on the three stats with no base roll. The piece: Grenadier (Grenade 30, Super 25) + tertiary Class 20,
  // masterwork level 4 (+4 on Weapons, Health, Melee), Balanced Tuning plugged (+1 on the same three).
  const all6 = v => S6.map(s => ({ statTypeHash: H[s], value: v }));
  const pd2 = { 9101: { hash: 9101, plug: { plugCategoryIdentifier: 'v460.plugs.armor.masterworks.stacks' }, investmentStats: all6(4) },
    3122197216: { hash: 3122197216, displayProperties: { name: 'Balanced Tuning' }, plug: { plugCategoryIdentifier: 'core.gear_systems.armor_tiering.plugs.tuning.mods' }, investmentStats: all6(1) },
    9102: { hash: 9102, plug: { plugCategoryIdentifier: 'core.gear_systems.armor_tiering.plugs.tuning.mods' }, investmentStats: [{ statTypeHash: H.Grenade, value: 5 }, { statTypeHash: H.Class, value: -5 }] },
    9001: plugDefs[9001] };
  const st2 = { [H.Grenade]: 30, [H.Super]: 25, [H.Class]: 20, [H.Weapons]: 5, [H.Health]: 5, [H.Melee]: 5 };
  const prof2 = { profileInventory: { data: { items: [{ itemHash: 501, itemInstanceId: '6917529000000000011', bucketHash: 138197802 }] } },
    itemComponents: { instances: { data: { '6917529000000000011': { gearTier: 5, energy: { energyCapacity: 11 } } } }, stats: { data: { '6917529000000000011': { stats: Object.fromEntries(Object.entries(st2).map(([h, v]) => [h, { value: v }])) } } },
      sockets: { data: { '6917529000000000011': { sockets: [{ plugHash: 9001 }, { plugHash: 9101 }, { plugHash: 3122197216 }] } } },
      reusablePlugs: { data: { '6917529000000000011': { plugs: { 2: [{ plugItemHash: 3122197216 }, { plugItemHash: 9102 }] } } } } } };
  const z = A.fromProfile(prof2, { defs, plugDefs: pd2 })[0];
  ok(J(S6.map(s => z.base[s])) === J([0, 0, 20, 30, 25, 0]) && z.mw === 4 && z.statsKnown, 'raw roll exact: masterwork and Balanced only taken off the three zero stats (no double count, no under count)', S6.map(s => z.base[s]));
  const bt = z.tuning.options.find(o => o.balanced);
  ok(bt && J(Object.keys(bt.deltas).sort()) === J(['Health', 'Melee', 'Weapons']) && z.tuning.options.find(o => o.hash === 9102).deltas.Grenade === 5, 'Balanced Tuning option counts +1 only on the zero stats; directional tuning keeps its two stats');
  const zr = A.normalize(base({ items: [] })).req;
  const zv = A.variants(z, Object.assign({}, zr, { upgrades: { masterwork: 'current', tuning: 'current' } }))[0];
  ok(J(zv.stats) === J(S6.map(s => st2[H[s]])), 'rebuilt with current masterwork and tuning: exactly Bungie\'s own numbers');
  const zva = A.variants(z, Object.assign({}, zr, { upgrades: { masterwork: 'assume', tuning: 'current' } }))[0];
  ok(J(zva.stats) === J([6, 6, 20, 30, 25, 6]), 'assumed masterwork: +5 on the zero stats (DIM: value 0 becomes 5) plus Balanced +1, nothing on rolled stats');
  const fr = MR.modifiersFromPlugs([{ hash: 2272984671, displayProperties: { name: 'Echo of Persistence' }, plug: { plugCategoryIdentifier: 'shared.void.fragments' }, investmentStats: [{ statTypeHash: H.Weapons, value: -10 }, { statTypeHash: H.Health, value: -10 }, { statTypeHash: H.Class, value: -10 }] },
    { hash: 3511092054, displayProperties: { name: 'Elemental Capacitor' }, plug: { plugCategoryIdentifier: 'enhancements.v2_class_item' }, investmentStats: [{ statTypeHash: H.Weapons, value: 10 }] }], { cls: 2 });
  ok(J(fr.map(m => [m.stat, m.value])) === J([['Class', -10]]), 'class dependent fragment: -10 only to the Warlock\'s class stat; Elemental Capacitor stats never count');
  ok(MR.modifiersFromPlugs([{ hash: 1727069360, plug: { plugCategoryIdentifier: 'shared.arc.fragments' }, investmentStats: [{ statTypeHash: H.Weapons, value: -10 }, { statTypeHash: H.Health, value: -10 }] }], {}).length === 0, 'class dependent fragment with no class given: not counted (never guessed)');

  console.log('11. independent reference solver (no engine code: own candidates, stats, mods, ranking)');
  // Built only from the raw generated pieces and the documented rules: masterwork +level on zero stats (assume = 5),
  // tuning from each piece's own plugs, energy Tier 5 = 11 else 10, one stat mod per piece with brute force over every
  // assignment, ranked by the priority stats (capped at max), then fewer assumptions, less mod energy, total of all six
  // (capped at 200), average power. Compared: every engine result's score and totals, in order.
  function reference(items, o){
    const per = { helmet: [], arms: [], chest: [], legs: [], class: [] };
    for (const it of items){
      if (it.cls !== o.cls || it.system !== 3) continue;
      const lvl = o.assume ? 5 : it.mw || 0;
      const mw = S6.map(s => it.base[s] + (it.base[s] === 0 ? lvl : 0));
      const tunes = [null];
      if (o.tuning && it.tuning) tunes.push(...it.tuning.options);
      for (const t of tunes) per[it.slot].push({ it, stats: mw.map((v, k) => Math.max(0, v + (t ? (t.deltas[S6[k]] || 0) : 0))), energy: it.tier === 5 ? 11 : 10, assume: o.assume && (it.mw || 0) < 5 ? 1 : 0 });
    }
    const best = new Map(), slots = ['helmet', 'arms', 'chest', 'legs', 'class'], pick = [];
    (function rec(d){
      if (d === 5){
        if (pick.filter(v => v.it.exotic).length > 1) return;
        const T = S6.map((s, k) => pick.reduce((a, v) => a + v.stats[k], 0) + (o.mod[s] || 0));
        const def = S6.map((s, k) => Math.max(0, ((o.min || {})[s] || 0) - T[k]));
        let energy = null;
        if (def.some(Boolean)){
          const need = S6.filter((s, k) => def[k]);
          const choice = [null].concat(need.flatMap(s => [[s, 'minor'], [s, 'major']]));
          const cur = [];
          (function mods(i){
            if (i === 5){ let e = 0; const add = S6.map(() => 0); for (let k = 0; k < 5; k++){ const c = cur[k]; if (!c) continue; const m = G.MOD_TABLE[c[0]][c[1]]; if (m.cost > pick[k].energy) return; e += m.cost; add[S6.indexOf(c[0])] += c[1] === 'major' ? 10 : 5; }
              if (def.every((x, k) => add[k] >= x) && (energy === null || e < energy)) energy = e; return; }
            for (const c of choice){ cur[i] = c; mods(i + 1); }
          })(0);
          if (energy === null) return;
        } else energy = 0;
        const key = o.order.map(s => Math.min(T[S6.indexOf(s)], 200)).concat([-pick.reduce((a, v) => a + v.assume, 0), -energy, T.reduce((a, x) => a + Math.min(200, x), 0), Math.floor(pick.reduce((a, v) => a + (v.it.power || 0), 0) / 5)]);
        const ik = pick.map(v => v.it.id).join(',');
        const prev = best.get(ik);
        if (!prev || A.cmpKey(key, prev.key) > 0) best.set(ik, { key, ik, T: T.map(x => Math.min(200, x)) });
        return;
      }
      for (const v of per[slots[d]]){ pick[d] = v; rec(d + 1); }
    })(0);
    return [...best.values()].sort((a, b) => A.cmpKey(b.key, a.key));
  }
  let indep = 0, indepN = 0;
  for (let t = 0; t < 12; t++){
    const rr2 = G.rng(700 + t), tuning = t % 3 === 0;
    const items = G.inventory(tuning ? 15 : 20, 800 + t, { cls: 2, exoticShare: tuning ? 0 : 0.3 });
    const order = S6.slice().sort(() => rr2() - 0.5), min = {};
    for (const s of S6) if (rr2() < 0.3) min[s] = 25 + Math.floor(rr2() * 50);
    const mod = rr2() < 0.5 ? { Grenade: 10, Weapons: -10 } : {};
    const o = { cls: 2, order, min, mod, assume: rr2() < 0.5, tuning };
    const ref = reference(items, o);
    const req = base({ items, order, stats: Object.fromEntries(Object.entries(min).map(([s, v]) => [s, { min: v }])), modifiers: Object.entries(mod).map(([stat, value]) => ({ source: 'Fragment', stat, value })),
      upgrades: { masterwork: o.assume ? 'assume' : 'current', tuning: tuning ? 'optimize' : 'off' }, limit: { results: 8 } });
    const r = A.solve(req, { noClosest: true });
    const got = []; for (const s of r.sets){ got.push({ key: s.score.key.slice(0, -5), T: S6.map(n => Math.min(200, s.stats[n].armor + s.stats[n].modifiers)) }); for (const a of s.alternatives) got.push({ key: s.score.key.slice(0, -5), T: null }); }
    const want = ref.slice(0, 8);
    indepN++;
    if (got.length === want.length && got.every((g, i) => J(g.key) === J(want[i].key) && (!g.T || J(g.T) === J(want[i].T)))) indep++;
    else console.log('    reference mismatch', t, J({ got: got.slice(0, 2), want: want.slice(0, 2).map(w => ({ key: w.key, T: w.T })) }));
  }
  ok(indep === indepN, 'independent reference: same scores, same totals, same order and count in ' + indepN + ' generated requests', { indep, indepN });

  // ---------- rules 1.0.1: Armor 3.0 energy from Bungie's read (Monument of Triumph exotics have Tier 5 stats) ----------
  console.log('12. energy: read capacity decides (regression, rules 1.0.1)');
  {
    ok(MR.capacity({ system: 3, tier: 0, exotic: true, energyCap: 11 }) === 11, 'exotic with no gear tier and 11 energy read: 11 (1.0.0 gave 10)');
    ok(MR.capacity({ system: 3, tier: 0, exotic: true, energyCap: 10 }) === 10 && MR.capacity({ system: 3, tier: 0, exotic: true }) === 10, 'Collections roll (10 read) and unread exotic stay at 10');
    ok(MR.capacity({ system: 3, tier: 5, energyCap: 11 }) === 11 && MR.capacity({ system: 3, tier: 3, energyCap: 10 }) === 10 && MR.capacity({ system: 3, tier: 5 }) === 11, 'tiered pieces unchanged');
    ok(MR.capacity({ system: 3, tier: 4, energyCap: 14 }) === 11 && MR.capacity({ system: 3, tier: 5, energyCap: 7 }) === 7 && MR.capacity({ system: 3, tier: 5, energyCap: 7 }, true) === 11, 'never above 11; a lower read counts unless a masterwork is assumed');
    const it = G.inventory(60, 21).filter(x => x.cls === 2);
    const ex = it.find(x => x.slot === 'helmet');
    Object.assign(ex, { exotic: true, tier: 0, energyCap: 11, hash: 909090 });
    const r = A.solve(base({ items: it, exotic: { mode: 'hash', hash: 909090 }, requiredMods: [{ hash: 1, kind: 'slot', slot: 'helmet', cost: 11, stats: [] }], limit: { results: 3 } }), { noClosest: true });
    ok(r.sets.length > 0 && r.sets.every(s => s.items.some(i => i.hash === 909090)), 'a required 11 energy helmet mod fits that exotic (1.0.0: infeasible)', r.status);
  }

  console.log('13. Monument of Triumph rules (05D review): archetypes, exotics, actual vs assumed energy');
  {
    // Bungie, Dev Insights Abilities & Armor Preview (June 2026): six new archetypes, 12 in all
    const BUNGIE = { Gunner: ['Weapons', 'Grenade'], Grenadier: ['Grenade', 'Super'], Specialist: ['Class', 'Weapons'], Bulwark: ['Health', 'Class'], Brawler: ['Melee', 'Health'], Paragon: ['Super', 'Melee'],
      Siegebreaker: ['Health', 'Grenade'], Skirmisher: ['Melee', 'Weapons'], Demolitionist: ['Grenade', 'Class'], Colossus: ['Super', 'Health'], Reaver: ['Class', 'Melee'], Powerhouse: ['Weapons', 'Super'] };
    ok(Object.keys(A.ARCH).length === 12 && Object.keys(BUNGIE).every(k => J(A.ARCH[k]) === J(BUNGIE[k])), 'the 12 archetypes with the primary and secondary stats Bungie published');
    // the exotic you ask for by name is never dropped by the tier or archetype filter
    const it = G.inventory(90, 31).filter(x => x.cls === 2);
    const ex = it.find(x => x.slot === 'class');
    Object.assign(ex, { exotic: true, tier: 0, arch: '', hash: 808080, energyCap: 10 });
    const byName = A.solve(base({ items: it, exotic: { mode: 'hash', hash: 808080 }, minTier: 4, archetypes: Object.keys(BUNGIE), limit: { results: 3 } }), { noClosest: true });
    ok(byName.sets.length > 0 && byName.sets.every(s => s.items.some(i => i.hash === 808080)), 'asked exotic class item with no gear tier and no archetype: kept by the Tier 4+ and archetype filters', byName.status);
    const anyEx = A.solve(base({ items: it, exotic: { mode: 'any' }, minTier: 4, limit: { results: 3 } }), { noClosest: true });
    ok(!(anyEx.sets || []).some(s => s.items.some(i => i.hash === 808080)) && (anyEx.dropped['below tier 4'] || 0) > 0, 'any exotic with a Tier filter: the tierless exotic is left out and counted (not silent)');
    // Armor 3.0 energy: always the read capacity, never raised by an assumed masterwork; legacy energy only with the assumption listed
    const t5 = Object.assign({}, it.find(x => x.tier === 5 && !x.exotic), { energyCap: 7, mw: 0 });
    const v = A.variants(t5, A.normalize(base({ items: [], upgrades: { masterwork: 'assume', tuning: 'off' } })).req);
    ok(v[0].energy === 7 && v[0].assume.every(a => !/energy/.test(a)) && v[0].assumptions === 1, 'Armor 3.0: assumed masterwork changes stats only (listed), energy stays the read 7');
    const lg = G.legacy(G.rng(5), { id: 'L1', slot: 'helmet', cls: 2 });
    lg.energyCap = 7; lg.mw = false;
    const cur = A.variants(lg, A.normalize(base({ items: [], includeLegacy: true })).req)[0], as = A.variants(lg, A.normalize(base({ items: [], includeLegacy: true, upgrades: { masterwork: 'assume', tuning: 'off' } })).req)[0];
    ok(cur.energy === 7 && cur.assumptions === 0 && as.energy === 10 && as.assumptions === 1 && /masterwork/.test(as.assume[0]), 'legacy: 7 as read; assumed masterwork gives 10 and is listed as an assumption', [cur.energy, as.energy, as.assume]);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
