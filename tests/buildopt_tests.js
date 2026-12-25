// Build Creator and Armor Optimizer glue (buildopt.js, Task 05D). Run: node tests/buildopt_tests.js (tests/e2e_buildopt_unit.py
// runs it in CI). Synthetic inventories (tests/fixtures/optimizer_gen.js; mod costs there are test values).
// Covers: settings model and store (per account and class), presets, settings to request (no silent relaxing, the
// engine result equals a hand built request), settings to and from builds and portable exports (round trip), a result
// to a new build (exact ids, never an update), the stat breakdown of pinned pieces equals the same set from a search,
// comparisons, sorting, energy left, mod data from definitions (unknown costs stay unknown), suggestions applied only
// on request, and that the module never scores on its own (no stat arithmetic outside the engine).
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const mk = s => ({ getItem: k => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: k => { delete s[k]; } });
const store = {};
const ctx = { window: {}, localStorage: mk(store), sessionStorage: mk({}), console, addEventListener: () => {}, crypto: require('crypto').webcrypto, Date, JSON, Math,
  TextEncoder, TextDecoder, setTimeout, clearTimeout };
ctx.window = ctx; ctx.self = ctx; vm.createContext(ctx);
for (const f of ['rating.js', 'rollengine.js', 'weaponeval.js', 'weaponview.js', 'armorview.js', 'loadouts.js', 'loadoutio.js', 'modrules.js', 'armoroptimizer.js', 'buildopt.js'])
  vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
const B = ctx.BuildOpt, A = ctx.ArmorOptimizer, L = ctx.Loadouts, IO = ctx.LoadoutIO, MR = ctx.ModRules;
const G = require('./fixtures/optimizer_gen.js');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x).slice(0, 600) : ''); } };
const J = o => JSON.stringify(o);
const S6 = B.STATS;
const snap = { owner: 'B1:42', at: Date.now(), minted: 'm', manifest: 'v9' };
const items = G.inventory(240, 11);
const ids = r => (r.sets || []).map(s => s.items.map(i => i.id).join(','));

console.log('settings model');
{
  const d = B.defaults(1);
  ok(d.v === 1 && d.cls === 1 && J(d.order) === J(S6) && S6.every(s => d.stats[s].min === 0 && d.stats[s].max === 200), 'defaults: class, every stat 0 to 200, priority order');
  const n = B.normalizeSettings({ cls: 2, order: ['Grenade', 'Grenade', 'Bogus'], stats: { Grenade: { min: 250, max: -5 }, Super: { min: '35' } }, objective: 'x', exotic: { mode: 'hash' }, sets: { A: 3, B: 2 }, results: 999, pinned: ['1', '1', 'bad id!'], excluded: ['1', '2'] });
  ok(n.order[0] === 'Grenade' && n.order.length === 6 && new Set(n.order).size === 6, 'order: duplicates and unknown stats dropped, the rest appended');
  ok(n.stats.Grenade.min === 200 && n.stats.Grenade.max === 0 && n.stats.Super.min === 35, 'values clamped to 0..200 (the engine refuses min above max, nothing swapped silently)');
  ok(n.objective === 'priority' && n.exotic.mode === 'optional' && J(n.sets) === J({ B: 2 }) && n.results === 50, 'bad enums and a hash mode without a hash fall back to defaults; set counts only 2 or 4');
  ok(J(n.pinned) === J(['1']) && J(n.excluded) === J(['2']), 'pins deduped, invalid ids dropped, a pinned piece is not also excluded');
  const p = B.applyPreset(B.defaults(2), 'competitive');
  ok(p.preset === 'competitive' && p.order[0] === 'Weapons' && p.stats.Weapons.min === 150 && p.stats.Health.min === 120 && p.stats.Grenade.min === 0, 'preset sets its order and minimums, other minimums 0');
  ok(B.PRESETS.every(x => x.why && x.order.length === 6), 'every preset carries its reason (transparent, not a meta)');
  const m = B.moveStat(p, 'Health', -1);
  ok(m.order.indexOf('Health') === 0 && m.preset === null, 'moving a stat changes the order and clears the preset label');
  ok(J(B.moveStat(m, 'Health', -1).order) === J(m.order), 'moving the first stat up changes nothing');
  const f = B.clearFilters(Object.assign(B.defaults(2), { minTier: 5, search: 'x', locations: ['vault'], excluded: ['3'], pinned: ['4'], stats: { Weapons: { min: 100 } } }));
  ok(f.minTier === 0 && f.search === '' && f.locations.length === 3 && !f.excluded.length && J(f.pinned) === J(['4']) && f.stats.Weapons.min === 100, 'clear filters keeps goals and pins');
}

console.log('settings store (per account and class)');
{
  const st = mk({});
  ok(B.loadSettings(st, '', 2).cls === 2 && !B.saveSettings(st, '', B.defaults(2)), 'signed out: nothing read or written');
  const a = Object.assign(B.defaults(2), { stats: Object.assign(B.defaults(2).stats, { Grenade: { min: 120, max: 200 } }) });
  B.saveSettings(st, 'B1:42', a);
  B.saveSettings(st, 'B1:42', Object.assign(B.defaults(1), { objective: 'total' }));
  ok(B.loadSettings(st, 'B1:42', 2).stats.Grenade.min === 120 && B.loadSettings(st, 'B1:42', 1).objective === 'total', 'kept per class');
  ok(B.loadSettings(st, 'B2:77', 2).stats.Grenade.min === 0, 'another account sees its own defaults');
  st.setItem(B.KEY, '{bad json'); ok(B.loadSettings(st, 'B1:42', 2).stats.Grenade.min === 0, 'unreadable value: defaults, no throw');
}

console.log('settings to an engine request');
{
  const s = Object.assign(B.defaults(2), { order: ['Grenade', 'Health', 'Class', 'Super', 'Weapons', 'Melee'], stats: Object.assign(B.defaults(2).stats, { Grenade: { min: 100, max: 200 }, Melee: { min: 0, max: 200, ignore: true }, Super: { min: 0, max: 120 } }),
    strict: true, upgrades: { masterwork: 'assume', tuning: 'optimize' }, search: 'gunner', locations: ['vault', 'char'], requiredMods: [5], subclass: 'none' });
  const req = B.toRequest(s, { items, modTable: G.MOD_TABLE, modDefs: { 5: { hash: 5, name: 'Test', kind: 'general', cost: 2, stats: [], unlocked: true } }, modifiers: [{ stat: 'Grenade', value: 10 }], snapshot: snap });
  ok(req.stats.Grenade.min === 100 && req.stats.Melee.ignore && req.stats.Super.strictMax && !req.stats.Grenade.strictMax, 'minimums, ignore and strict maximum (only where a maximum is set) passed as given');
  ok(req.onlyIds && req.onlyIds.length && req.onlyIds.every(id => items.find(i => i.id === id).arch.toLowerCase().includes('gunner')), 'search becomes the engine\'s onlyIds');
  ok(req.locations && req.locations.includes('vault') && !req.locations.includes('pm') && req.locations.some(l => l.startsWith('char:')), 'locations: vault plus each character, no postmaster');
  ok(req.requiredMods.length === 1 && req.requiredMods[0].cost === 2 && req.modifiers.length === 0, 'required mods from definitions; subclass "none" sends no fragments');
  const r1 = A.solve(req, { noClosest: true });
  const hand = { v: 1, cls: 2, items, stats: req.stats, order: s.order, objective: 'priority', exotic: { mode: 'optional', hash: null }, sets: {}, pinned: [], excluded: [], onlyIds: req.onlyIds, locations: req.locations,
    minTier: 0, minPower: 0, archetypes: null, includeLegacy: false, upgrades: s.upgrades, autoMods: true, modTable: G.MOD_TABLE, requiredMods: req.requiredMods, modifiers: [], includeConditional: false, prefer: [], limit: { results: 10, ms: 60000 }, snapshot: snap };
  ok(J(ids(r1)) === J(ids(A.solve(hand, { noClosest: true }))), 'the engine result equals the same request built by hand (no second scorer)', [ids(r1).length]);
  const notes = B.requestNotes(s, { modTable: null });
  ok(notes.some(x => /no mod data/.test(x)) && notes.some(x => /Strict/.test(x)) && notes.some(x => /masterworks/.test(x)) && notes.some(x => /gunner/.test(x)), 'request notes say what is assumed or filtered (never silent)');
  const bad = B.toRequest(Object.assign(B.defaults(2), { stats: Object.assign(B.defaults(2).stats, { Weapons: { min: 150, max: 100 } }) }), { items });
  ok(A.solve(bad).status === 'invalid', 'a minimum above its maximum is refused by the engine, not swapped');
}

console.log('builds: settings in, settings out, portable round trip');
{
  const s = Object.assign(B.applyPreset(B.defaults(2), 'raid'), { objective: 'balanced', strict: true, exotic: { mode: 'hash', hash: 4242 }, sets: { 'Iron Battalion': 2 }, pinned: ['101'], excluded: ['102'],
    upgrades: { masterwork: 'assume-legendary', tuning: 'optimize' }, minTier: 4, autoMods: false, includeConditional: true, minPower: 500, archetypes: ['Grenadier'] });
  s.stats.Melee.ignore = true; s.stats.Super.max = 150;
  const f = B.buildFields(s);
  ok(f.stats.targets.Super.min === 100 && f.stats.targets.Super.max === 150 && f.stats.targets.Super.priority === 1 && !f.stats.targets.Melee, 'targets: min, max and priority; ignored stats left out (kept in optimizer.ignore)');
  const lo = L.normalize(Object.assign(L.blank({ cls: 2, account: { membershipType: 3, membershipId: '42' } }), f, { name: 'Raid goals' }));
  ok(lo.optimizer && lo.optimizer.objective === 'balanced' && J(lo.optimizer.ignore) === J(['Melee']) && lo.optimizer.tuning === 'optimize' && lo.optimizer.masterwork === 'assume-legendary', 'loadouts.js keeps the optimizer field (additive v1)');
  ok(!('optimizer' in lo.ext), 'it is a model field, not an unknown ext field');
  const back = B.fromBuild(lo);
  const sameKeys = ['order', 'objective', 'strict', 'exotic', 'sets', 'pinned', 'excluded', 'upgrades', 'minTier', 'autoMods', 'includeConditional', 'minPower', 'archetypes'];
  ok(sameKeys.every(k => J(back[k]) === J(s[k])) && S6.every(x => J(back.stats[x]) === J(s.stats[x])), 'saved build to settings: every choice back as it was', sameKeys.filter(k => J(back[k]) !== J(s[k])));
  const port = IO.exportBuild(lo, {});
  ok(port.build.optimizer && !J(port).includes('101') && !J(port).includes('102') && !port.build.pinned, 'portable export carries the optimizer choices, never pins or exclusions (instance ids)');
  ok(IO.privacyFindings(port).length === 0, 'portable export passes the privacy check');
  const res = IO.parseText(JSON.stringify(port), { account: null });
  const tpl = res.entries[0].tpl, t2 = B.fromBuild(tpl);
  ok(['order', 'objective', 'strict', 'exotic', 'upgrades', 'minTier', 'autoMods', 'includeConditional', 'minPower', 'archetypes', 'sets'].every(k => J(t2[k]) === J(s[k])) && S6.every(x => J(t2.stats[x]) === J(s.stats[x])) && !t2.pinned.length,
    'export, import as template, open in optimizer: same goals and choices (pins stay private)', [t2.order, t2.exotic, t2.sets]);
  const tagged = L.normalize(Object.assign({}, lo, { optimizer: { objective: 'evil', order: ['Grenade', '<script>'], sets: { ['x'.repeat(200)]: 2, ok: 9 }, minPower: 1e9, extra: { token: 'T' } } }));
  ok(J(tagged.optimizer.order) === J(['Grenade']) && !tagged.optimizer.objective && !Object.keys(tagged.optimizer.sets).length && tagged.optimizer.minPower == null && !('extra' in tagged.optimizer), 'unknown values and keys in the optimizer field are dropped');
}

console.log('a result to a new build');
{
  const s = Object.assign(B.defaults(2), { stats: Object.assign(B.defaults(2).stats, { Grenade: { min: 120, max: 200 } }), order: ['Grenade', 'Super', 'Weapons', 'Health', 'Class', 'Melee'] });
  const r = A.solve(B.toRequest(s, { items, modTable: G.MOD_TABLE, snapshot: snap }));
  ok(r.status === 'optimal' && r.sets.length > 0, 'search found sets', r.status);
  const set = r.sets[0];
  const lo = B.resultToBuild(set, s, { account: { membershipType: 3, membershipId: '42' }, manifest: 'v9' });
  ok(lo.form === 'owned' && lo.rev === 1 && /^lo_/.test(lo.id) && lo.items.length === 5 && lo.items.every(x => x.res === 'exact' && set.items.some(y => y.id === x.id)), 'five armor pieces by exact instance id, a new build (rev 1)');
  ok(!lo.items.some(x => L.WEAPON_SLOTS.includes(x.slot)) && !lo.subclass && lo.known.weapons === 'unavailable', 'weapons and subclass unspecified unless asked (not empty commands)');
  ok(lo.provenance.source === 'optimizer' && lo.stats.targets.Grenade.min === 120 && lo.optimizer && J(lo.mods) === J(set.autoMods.map(m => m.hash)), 'source, goals, choices and planned stat mods kept');
  const lo2 = B.resultToBuild(set, s, { extra: [{ slot: 'kinetic', hash: 1, id: 'K1' }], subclass: L.subclassFrom(3, 'SUB', [], () => '') });
  ok(lo2.items.some(x => x.slot === 'kinetic' && x.id === 'K1') && lo2.subclass && lo2.subclass.id === 'SUB', 'with gear: equipped weapons and subclass added by exact id');
  // 05F: mods of a source build the optimizer could not use are kept on the saved result, never dropped
  const lo3 = B.resultToBuild(set, Object.assign({}, s, { requiredMods: [9120, 9120] }), { keepMods: [5003, 99999999, 'x'] });
  ok(J(lo3.mods) === J(set.autoMods.map(m => m.hash).concat([9120, 9120, 5003, 99999999])), '05F: required duplicates and unusable source mods kept on the saved result', lo3.mods);
  const n5 = B.normalizeSettings({ cls: 2, requiredMods: Array.from({ length: 20 }, (_, i) => 9000 + (i % 3)), autoRun: false });
  ok(n5.requiredMods.length === 15 && n5.requiredMods.filter(h => h === 9000).length === 5 && n5.autoRun === false && B.defaults(2).autoRun === true && B.normalizeSettings({}).autoRun === true, '05F: 15 required mods with duplicates kept; Auto optimize on by default, off kept');
  const L5 = require('../loadouts.js');
  const b5 = L5.normalize({ name: 'x', cls: 2, form: 'owned', items: [], optimizer: { requiredMods: Array.from({ length: 20 }, () => 9120) } });
  ok(b5.optimizer && b5.optimizer.requiredMods.length === 15, '05F: the build model keeps 15 required mods (duplicates)', b5.optimizer);
  const busy = B.normalizeSettings({ cls: 1, order: ['Melee', 'Class', 'Weapons', 'Health', 'Grenade', 'Super'], objective: 'total', stats: { Grenade: { min: 50, max: 150, ignore: true } }, exotic: { mode: 'none' }, sets: { 'Fixture Set A': 2 },
    requiredMods: [9120], pinned: ['p1'], excluded: ['x1'], search: 'gun', minTier: 5, archetypes: ['Gunner'], minPower: 500, upgrades: { masterwork: 'assume', tuning: 'optimize' }, autoRun: false });
  const ca = B.clearAll(busy);
  ok(ca.cls === 1 && Object.values(ca.stats).every(x => x.min === 0 && x.max === 200 && !x.ignore) && ca.exotic.mode === 'optional' && !Object.keys(ca.sets).length && !ca.requiredMods.length && !ca.pinned.length && !ca.excluded.length && ca.search === '' && ca.minTier === 0 && !ca.archetypes.length && ca.minPower === 0,
    '05F Clear all: stats 0 to 200, no exotic, set, mod, pin, exclusion, search, tier, archetype or power requirement', ca);
  ok(J(ca.order) === J(busy.order) && ca.objective === 'total' && ca.upgrades.masterwork === 'assume' && ca.autoRun === false, '05F Clear all keeps the order, ranking, upgrades and Auto optimize choice');
  const rd = B.resetDefaults(busy), d1 = B.defaults(1);
  ok(rd.cls === 1 && rd.autoRun === false && J(Object.assign({}, rd, { autoRun: true })) === J(d1), '05F Reset defaults: the documented defaults for the same class, Auto optimize choice kept', rd);
  ok(L.exactIds(lo).length === 5, 'saved, it protects exactly the five pieces');
}

console.log('stat breakdown of a build through the engine');
{
  const s = Object.assign(B.defaults(2), { stats: Object.assign(B.defaults(2).stats, { Super: { min: 80, max: 200 } }), order: ['Super', 'Grenade', 'Weapons', 'Health', 'Class', 'Melee'] });
  const r = A.solve(B.toRequest(s, { items, modTable: G.MOD_TABLE, modifiers: [{ stat: 'Grenade', value: 10 }], snapshot: snap }));
  const set = r.sets[0], pins = Object.fromEntries(set.items.map(x => [x.slot, x.id]));
  const autoAsReq = set.autoMods.map(m => ({ hash: m.hash, kind: 'general', cost: m.cost, stats: [{ stat: m.stat, value: m.value }], unlocked: true }));
  const e = B.evaluatePieces(pins, items, { cls: 2, mods: autoAsReq, modifiers: [{ stat: 'Grenade', value: 10 }], snapshot: snap });
  ok(e.ok && S6.every(x => e.stats[x].total === set.stats[x].total), 'pinned pieces with the same mods give the same totals as the search result', S6.map(x => [e.stats[x] && e.stats[x].total, set.stats[x].total]));
  ok(e.stats.Grenade.modifiers === 10 && e.total === S6.reduce((a, x) => a + set.stats[x].total, 0), 'fragments counted apart, total is the sum');
  const miss = B.evaluatePieces(Object.assign({}, pins, { legs: 'nope' }), items, { cls: 2 });
  ok(!miss.ok && J(miss.missing) === J(['legs']) && !miss.stats, 'a piece missing from the read: no totals, the slot named');
  const exo = items.filter(i => i.exotic && i.cls === 2);
  const two = exo.find(a => exo.some(b => b.slot !== a.slot && b !== a));
  if (two){ const other = exo.find(b => b.slot !== two.slot); const p2 = Object.assign({}, pins, { [two.slot]: two.id, [other.slot]: other.id }); const x = B.evaluatePieces(p2, items, { cls: 2 }); ok(!x.ok, 'two exotics: not a valid set, no totals'); }
  else ok(true, 'two exotics: fixture has none (skipped)');
  const unk = B.evaluatePieces(pins, items, { cls: 2, mods: [{ hash: 9, kind: 'general', cost: null, stats: [{ stat: 'Super', value: 10 }] }] });
  ok(unk.ok && unk.why.some(w => /unread energy cost/.test(w)) && unk.stats.Super.requiredMods === 0, 'a mod with an unread cost is left out and named, never guessed');
  const en = B.energyLeft(set, []);
  ok(en.length === 5 && en.every(x => x.cap == null || x.left === x.cap - x.used) && en.reduce((a, x) => a + x.used, 0) === set.autoEnergy, 'energy used and left per piece from the placement');
  ok(J(B.armorIds({ items: [{ slot: 'helmet', id: 'H', equip: true }, { slot: 'arms', id: 'X', equip: false }, { slot: 'kinetic', id: 'K' }] })) === J({ helmet: 'H' }), 'armorIds: equipped armor references only');
}

console.log('comparisons and sorting');
{
  const a = { stats: Object.fromEntries(S6.map((x, k) => [x, { total: 50 + k }])) }, b = { stats: Object.fromEntries(S6.map((x, k) => [x, { total: 60 }])) };
  const c = B.compare(a, b);
  ok(c.Weapons.diff === 10 && c.Melee.diff === 5 && c.Total.diff === 360 - (300 + 15), 'diffs are second minus first, with a total');
  ok(B.compare(a, null).Weapons.diff === null, 'missing side: no diff invented');
  const sets = [{ rank: 1, items: [{ id: 'a', power: 500 }], autoEnergy: 6 }, { rank: 2, items: [{ id: 'b', power: 550 }], autoEnergy: 2 }, { rank: 3, items: [{ id: 'e', power: 400 }], autoEnergy: 9 }];
  ok(B.sortSets(sets, 'power').map(x => x.rank).join() === '2,1,3' && B.sortSets(sets, 'energy').map(x => x.rank).join() === '2,1,3' && B.sortSets(sets, 'changes', { helmet: 'e' }).map(x => x.rank).join() === '3,1,2' && B.sortSets(sets.slice().reverse(), 'objective').map(x => x.rank).join() === '1,2,3', 'sorts: power, energy, fewest changes from equipped, objective = engine rank');
}

console.log('mod data from definitions');
{
  const H = MR.RULES.statHash;
  const def = (hash, name, cat, stat, value, cost) => ({ hash, displayProperties: { name }, plug: { plugCategoryIdentifier: cat, energyCost: cost == null ? undefined : { energyCost: cost } }, investmentStats: stat ? [{ statTypeHash: H[stat], value }] : [] });
  const defs = { 1: def(1, 'Grenade Mod', 'enhancements.v2_general', 'Grenade', 10, 3), 2: def(2, 'Minor Grenade Mod', 'enhancements.v2_general', 'Grenade', 5, 1), 3: def(3, 'Weapons Mod', 'enhancements.v2_general', 'Weapons', 10, null),
    4: def(4, 'Empty Mod Socket', 'enhancements.v2_general', null, 0, 0), 5: def(5, 'Firepower', 'enhancements.v2_arms', null, 0, 2), 6: def(6, 'Shader', 'shader', null, 0, null), 7: def(7, 'Cheap Grenade Mod', 'enhancements.v2_general', 'Grenade', 10, 2) };
  const mods = B.modsFromDefs(defs, new Set([1, 2, 3, 5]));
  ok(mods.length === 5 && !mods.some(m => m.hash === 4 || m.hash === 6), 'general and slot mods kept; empty socket and cosmetics dropped');
  ok(mods.find(m => m.hash === 5).slot === 'arms' && mods.find(m => m.hash === 3).cost === null, 'slot of a slot mod read; an unread cost stays null');
  const t = B.modTableFrom(mods);
  ok(t.Grenade.major.hash === 1 && t.Grenade.major.unlocked && t.Grenade.minor.hash === 2 && !t.Weapons, 'stat mod table: an unlocked mod first, a mod with no cost never used');
  ok(B.modTableFrom([]) === null, 'no stat mods: no table (the engine then says minimums need armor alone)');
}

console.log('nothing matches: suggestions only on request');
{
  // one stat out of reach on its own (Grenade 180 > what armor plus five +10 mods give), with filters on
  const s = Object.assign(B.defaults(2), { stats: Object.assign(B.defaults(2).stats, { Grenade: { min: 180, max: 200 }, Super: { min: 180, max: 200 } }), exotic: { mode: 'any', hash: null }, strict: true, minTier: 4 });
  const r = A.solve(B.toRequest(s, { items, modTable: G.MOD_TABLE, snapshot: snap }));
  ok(r.status === 'infeasible' && r.sets.length === 0 && r.why.length > 0, 'infeasible with reasons, no set shown as valid');
  const g = B.suggestions(r, s, { hasModTable: true });
  ok(g.length >= 4 && g[0].id.startsWith('min:') && g.some(x => x.id === 'exotic') && g.some(x => x.id === 'filters') && g.some(x => x.id === 'strict'), 'ranked: minimums first, then the other relaxations', g.map(x => x.id));
  const lower = g.find(x => x.id === 'min:Grenade');
  ok(lower && lower.patch.min <= r.bestAttainable.Grenade.withMods && lower.patch.min % 5 === 0, 'a lowered minimum is what the stat can reach on its own (to a multiple of 5)', lower && lower.patch);
  const s2 = B.applySuggestion(s, lower);
  ok(s2.stats.Grenade.min === lower.patch.min && s2.stats.Super.min === 180 && s.stats.Grenade.min === 180, 'applying changes only that value, and only when called (the old settings are untouched)');
  ok(B.applySuggestion(s, g.find(x => x.id === 'filters')).minTier === 0, 'clear filters suggestion');
  // each stat reachable alone, not together: the closest set names what is reachable at once
  const t = Object.assign(B.defaults(2), { stats: Object.assign(B.defaults(2).stats, { Grenade: { min: 160, max: 200 }, Super: { min: 160, max: 200 } }) });
  const rt = A.solve(B.toRequest(t, { items, modTable: G.MOD_TABLE, snapshot: snap }));
  const gt = B.suggestions(rt, t, { hasModTable: true });
  const near = rt.closest && rt.closest.sets[0];
  ok(rt.status === 'infeasible' && gt[0] && gt[0].id === 'closest' && near && Object.keys(gt[0].patch.mins).every(x => gt[0].patch.mins[x] <= near.stats[x].total && gt[0].patch.mins[x] % 5 === 0), 'joint shortfall: lower to what the closest set reaches together', gt.map(x => x.id));
  const t2 = B.applySuggestion(t, gt[0]);
  ok(Object.keys(gt[0].patch.mins).every(x => t2.stats[x].min === gt[0].patch.mins[x]) && A.solve(B.toRequest(t2, { items, modTable: G.MOD_TABLE, snapshot: snap })).sets.length > 0, 'after accepting it, the same search finds sets');
  ok(B.suggestions({ sets: [{}] }, s).length === 0, 'results found: no suggestions');
}

console.log('no scoring outside the engine');
{
  const src = fs.readFileSync(path.join(root, 'buildopt.js'), 'utf8') + fs.readFileSync(path.join(root, 'optimizerview.js'), 'utf8');
  ok(!/primaryKey|fullKey|autoStatMods\(|\.base\[[^\]]+\]\s*[+-]=/.test(src), 'buildopt.js and optimizerview.js call the engine; they never rank or sum armor stats themselves');
  ok(!/InsertSocketPlug|EquipItem|TransferItem|SetLockState|bungieAction/.test(src), 'no item action anywhere in the optimizer UI');
}

console.log('05D review: breakdown identity, DIM parameters, filter notes');
{
  const s = Object.assign(B.defaults(2), { stats: Object.assign(B.defaults(2).stats, { Grenade: { min: 140, max: 200 }, Class: { min: 60, max: 120 } }), includeConditional: true, requiredMods: [5], upgrades: { masterwork: 'assume', tuning: 'optimize' } });
  const mods = [{ stat: 'Grenade', value: 10 }, { stat: 'Class', value: -10 }, { stat: 'Super', value: 20, conditional: true }];
  const r = A.solve(B.toRequest(s, { items, modTable: G.MOD_TABLE, modDefs: { 5: { hash: 5, name: 'Req', kind: 'general', cost: 1, stats: [{ stat: 'Melee', value: 5 }], unlocked: true } }, modifiers: mods, snapshot: snap }));
  const bad = [];
  for (const set of r.sets) for (const x of S6){ const st = set.stats[x], raw = st.armor + st.requiredMods + st.modifiers + st.autoMods; if (Math.max(0, Math.min(200, raw)) !== st.total) bad.push([set.rank, x, raw, st.total]); }
  ok(r.sets.length > 0 && !bad.length, 'every result: armor + required mods + subclass (conditional included when asked) + stat mods = final', bad.slice(0, 3));
  ok(r.sets.every(x => x.status === 'theoretical' && x.why.some(w => /assumes|conditional/.test(w))), 'assumed upgrades or conditional stats: every set is theoretical with its reason (never ready)');
  const placed = r.sets.every(x => x.placement.filter(p => p.hash === 5).length === 1 && B.energyLeft(x, [{ hash: 5, cost: 1 }]).every(e => e.left == null || e.left >= 0));
  ok(placed, 'the required mod is placed once in every set, no piece over its energy');
  const dimJson = { name: 'DIM build', classType: 2, parameters: { exoticArmorHash: -2, assumeArmorMasterwork: 2, statConstraints: [{ statHash: MR.RULES.statHash.Super, minStat: 100 }, { statHash: MR.RULES.statHash.Grenade, minTier: 5 }] }, equipped: [], unequipped: [] };
  const t = IO.parseText(JSON.stringify(dimJson), { account: null }).entries[0].tpl, fs2 = B.fromBuild(t);
  ok(fs2.exotic.mode === 'any' && fs2.upgrades.masterwork === 'assume-legendary' && fs2.stats.Super.min === 100 && fs2.order[0] === 'Super', 'DIM loadout: any exotic, legendary masterwork assumption and stat minimums carried into the optimizer', [fs2.exotic, fs2.upgrades, fs2.order]);
  ok(B.fromBuildNotes(t).some(x => /Old tier targets \(Grenade\)/.test(x)), 'old DIM tier targets named as not applied (kept with the build)');
  const none = IO.parseText(JSON.stringify({ name: 'x', classType: 2, parameters: { exoticArmorHash: -1 }, equipped: [] }), { account: null }).entries[0].tpl;
  ok(B.fromBuild(none).exotic.mode === 'none', 'DIM no exotic kept');
  const ex = Object.assign({}, items.find(i => i.cls === 2 && i.exotic), { tier: 0, id: 'EX0' });
  ok(B.requestNotes(Object.assign(B.defaults(2), { minTier: 5 }), { items: items.concat(ex) }).some(x => /no gear tier from Bungie left out by the Tier filter/.test(x)), 'Tier filter with tierless exotics: said above the results');
  ok(!B.requestNotes(Object.assign(B.defaults(2), { minTier: 5, exotic: { mode: 'hash', hash: ex.hash } }), { items: [ex] }).some(x => /no gear tier/.test(x)), 'not said for the exotic you asked for (it is kept)');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
