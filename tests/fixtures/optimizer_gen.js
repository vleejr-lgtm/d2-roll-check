// Synthetic armor inventories for the Armor Optimizer tests and benchmark (Task 05C). Deterministic (seeded).
// Armor 3.0 pieces: an archetype (primary and secondary stat), one tertiary stat, the other three stats 0 (filled by
// masterwork), totals by tier (T1 about 58 ... T5 75), Tier 5 tuning plugs (+5 to the piece's tuned stat and -5 to
// one other, or Balanced +1 to the three zero stats). Mod costs below are SYNTHETIC test values, not game data: the
// engine reads real costs from the manifest at run time.
const STATS = ['Weapons', 'Health', 'Class', 'Grenade', 'Super', 'Melee'];
const SLOTS = ['helmet', 'arms', 'chest', 'legs', 'class'];
const ARCH = { Siegebreaker: ['Health', 'Grenade'], Bulwark: ['Health', 'Class'], Brawler: ['Melee', 'Health'], Skirmisher: ['Melee', 'Weapons'],
  Grenadier: ['Grenade', 'Super'], Demolitionist: ['Grenade', 'Class'], Colossus: ['Super', 'Health'], Paragon: ['Super', 'Melee'],
  Reaver: ['Class', 'Melee'], Specialist: ['Class', 'Weapons'], Gunner: ['Weapons', 'Grenade'], Powerhouse: ['Weapons', 'Super'] };
const TIER_TOTAL = { 1: 58, 2: 62, 3: 66, 4: 70, 5: 75 };
function rng(seed){ let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function pick(r, a){ return a[Math.floor(r() * a.length)]; }
let tuneHash = 7000;
function tuningFor(tuned, zero){
  const opts = STATS.filter(s => s !== tuned).map(o => ({ hash: 7000 + STATS.indexOf(tuned) * 10 + STATS.indexOf(o), name: 'Tuning +' + tuned + ' -' + o, deltas: { [tuned]: 5, [o]: -5 } }));
  opts.push({ hash: 7099, name: 'Balanced Tuning', deltas: Object.fromEntries(zero.map(s => [s, 1])), balanced: true });
  return opts;
}
function piece(r, o){
  const archName = o.arch || pick(r, Object.keys(ARCH)), [p1, p2] = ARCH[archName];
  const tert = o.tert || pick(r, STATS.filter(s => s !== p1 && s !== p2));
  const tier = o.tier || pick(r, [1, 2, 3, 3, 4, 4, 5, 5, 5]);
  const total = TIER_TOTAL[tier] + Math.floor(r() * 3) - 1;
  const a = Math.round(total * (0.38 + r() * 0.06)), b = Math.round(total * (0.31 + r() * 0.05)), c = Math.max(1, total - a - b);
  const base = Object.fromEntries(STATS.map(s => [s, 0]));
  base[p1] = a; base[p2] = b; base[tert] = c;
  const zero = STATS.filter(s => !base[s]);
  const it = { id: o.id, hash: o.hash || (100000 + Math.floor(r() * 50000)), name: o.name || archName + ' ' + o.slot, slot: o.slot, cls: o.cls, exotic: !!o.exotic, system: 3, tier,
    power: 540 + Math.floor(r() * 20), base, statsKnown: true, mw: o.mw != null ? o.mw : pick(r, [0, 0, 3, 5, 5]), energyCap: tier === 5 ? 11 : 10, arch: archName, perks: o.perks || [],
    set: o.set != null ? o.set : (r() < 0.35 ? pick(r, [901, 902, 903]) : null), loc: o.loc || pick(r, ['vault', 'vault', 'char']), charId: 'c' + o.cls, equipped: !!o.equipped,
    artifice: false, activityTag: o.activityTag || null, inLoadouts: !!o.inLoadouts, protected: !!o.protected, favorite: !!o.favorite };
  if (tier === 5){ const tuned = o.tuned || pick(r, STATS); it.tuning = { current: o.tuningCurrent || null, options: tuningFor(tuned, zero) }; }
  return it;
}
function legacy(r, o){
  const base = Object.fromEntries(STATS.map(s => [s, 2 + Math.floor(r() * 25)]));
  return { id: o.id, hash: 300000 + Math.floor(r() * 1000), name: 'Legacy ' + o.slot, slot: o.slot, cls: o.cls, exotic: !!o.exotic, system: 2, tier: 0, power: 530, base, statsKnown: true,
    mw: o.mw != null ? o.mw : r() < 0.5, energyCap: o.mw ? 10 : 7, artifice: !!o.artifice, perks: [], set: null, loc: 'vault', equipped: false };
}
// count pieces per class, spread over slots; about 1 in 9 exotic (never class items unless asked); some legacy
function inventory(n, seed, o){
  o = o || {};
  const r = rng(seed), out = [];
  for (let i = 0; i < n; i++){
    const cls = o.cls != null ? o.cls : i % 3, slot = SLOTS[Math.floor(i / 3) % 5];
    const id = '69175' + String(seed).padStart(6, '0') + String(i).padStart(8, '0');
    if (o.legacyShare && r() < o.legacyShare) { out.push(legacy(r, { id, slot, cls })); continue; }
    const exotic = slot !== 'class' && r() < (o.exoticShare != null ? o.exoticShare : 0.11);
    out.push(piece(r, { id, slot, cls, exotic, hash: exotic ? 200000 + cls * 100 + SLOTS.indexOf(slot) * 10 + Math.floor(r() * 3) : undefined }));
  }
  return out;
}
// SYNTHETIC mod table (shape the engine expects from the manifest): +5 costs 1-2, +10 costs 3-4
const MOD_TABLE = Object.fromEntries(STATS.map((s, k) => [s, { minor: { hash: 8100 + k, cost: k % 2 ? 2 : 1, unlocked: true }, major: { hash: 8200 + k, cost: k % 2 ? 4 : 3, unlocked: true }, artifice: { hash: 8300 + k, unlocked: true } }]));
const OptGen = { STATS, SLOTS, ARCH, rng, piece, legacy, inventory, MOD_TABLE, tuningFor };
if (typeof module === 'object' && module.exports) module.exports = OptGen; else self.OptGen = OptGen;
