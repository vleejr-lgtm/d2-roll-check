// Loadout Studio data layer (studio.js, Task 05H): subclass sections, aspect and fragment capacity, unlock evidence,
// stat effects through ModRules, artifact tiers / prerequisites / capacity / season changes, fashion sockets and options,
// and the model round trips (private, portable template, DIM). Run: node tests/studio_tests.js (CI: e2e_studio_unit.py).
// Synthetic definitions only.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const mk = s => ({ getItem: k => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: k => { delete s[k]; } });
const ctx = { window: {}, localStorage: mk({}), sessionStorage: mk({}), console, addEventListener: () => {}, crypto: require('crypto').webcrypto, Date, JSON, Math, URL, TextEncoder, TextDecoder, setTimeout, clearTimeout, atob, btoa };
ctx.window = ctx; vm.createContext(ctx);
for (const f of ['rating.js', 'rollengine.js', 'weaponeval.js', 'weaponview.js', 'armorview.js', 'loadouts.js', 'loadoutio.js', 'modrules.js', 'studio.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx);
const L = ctx.Loadouts, IO = ctx.LoadoutIO, S = ctx.Studio, MR = ctx.ModRules;
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
const plug = (h, name, cat, extra) => Object.assign({ hash: h, displayProperties: { name, icon: '/i/' + h + '.png', description: name + ' description' }, itemTypeDisplayName: cat.split('.').pop(), plug: { plugCategoryIdentifier: cat } }, extra || {});
const H = { SUB: 3001, SUPER_A: 100, SUPER_B: 101, CA: 110, MOV: 120, MEL: 130, GRE: 140, ASP2: 150, ASP3: 151, ASP_X: 152, FR1: 160, FR2: 161, FR3: 162, FR4: 163, FR5: 164, FR6: 165, FR_COND: 166, PRISM: 170 };
const STAT = MR.RULES.statHash;
const defs = {
  [H.SUPER_A]: plug(H.SUPER_A, 'Nova Bomb', 'warlock.void.supers'), [H.SUPER_B]: plug(H.SUPER_B, 'Nova Warp', 'warlock.void.supers'),
  [H.CA]: plug(H.CA, 'Healing Rift', 'warlock.void.class_abilities'), [H.MOV]: plug(H.MOV, 'Burst Glide', 'warlock.void.movement'),
  [H.MEL]: plug(H.MEL, 'Pocket Singularity', 'warlock.void.melee'), [H.GRE]: plug(H.GRE, 'Vortex Grenade', 'shared.void.grenades'),
  [H.ASP2]: plug(H.ASP2, 'Feed the Void', 'warlock.void.aspects', { plug: { plugCategoryIdentifier: 'warlock.void.aspects', energyCapacity: { capacityValue: 2 } } }),
  [H.ASP3]: plug(H.ASP3, 'Chaos Accelerant', 'warlock.void.aspects', { plug: { plugCategoryIdentifier: 'warlock.void.aspects', energyCapacity: { capacityValue: 3 } } }),
  [H.ASP_X]: plug(H.ASP_X, 'Child of the Old Gods', 'warlock.void.aspects'),   // no slot count in its definition
  [H.FR1]: plug(H.FR1, 'Echo of Expulsion', 'shared.void.fragments', { investmentStats: [{ statTypeHash: STAT.Class, value: -10 }] }),
  [H.FR2]: plug(H.FR2, 'Echo of Provision', 'shared.void.fragments', { investmentStats: [{ statTypeHash: STAT.Grenade, value: 10 }] }),
  [H.FR3]: plug(H.FR3, 'Echo of Leeching', 'shared.void.fragments'), [H.FR4]: plug(H.FR4, 'Echo of Remnants', 'shared.void.fragments'),
  [H.FR5]: plug(H.FR5, 'Echo of Persistence', 'shared.void.fragments'), [H.FR6]: plug(H.FR6, 'Echo of Starvation', 'shared.void.fragments'),
  [H.FR_COND]: plug(H.FR_COND, 'Echo of Undermining', 'shared.void.fragments', { investmentStats: [{ statTypeHash: STAT.Super, value: 10, isConditionallyActive: true }] }),
  [H.PRISM]: plug(H.PRISM, 'Transcendent Pulse', 'shared.prism.transcendence')
};
const sets = { 9001: { reusablePlugItems: [{ plugItemHash: H.SUPER_A }, { plugItemHash: H.SUPER_B }] }, 9002: { reusablePlugItems: [{ plugItemHash: H.CA }] }, 9003: { reusablePlugItems: [{ plugItemHash: H.MOV }] },
  9004: { reusablePlugItems: [{ plugItemHash: H.MEL }] }, 9005: { reusablePlugItems: [{ plugItemHash: H.GRE }] }, 9006: { reusablePlugItems: [H.ASP2, H.ASP3, H.ASP_X].map(h => ({ plugItemHash: h })) },
  9007: { reusablePlugItems: [H.FR1, H.FR2, H.FR3, H.FR4, H.FR5, H.FR6, H.FR_COND].map(h => ({ plugItemHash: h })) }, 9008: { reusablePlugItems: [{ plugItemHash: H.PRISM }] } };
const subDef = { hash: H.SUB, displayProperties: { name: 'Voidwalker', icon: '/i/sub.png' }, sockets: { socketEntries: [9002, 9003, 9001, 9004, 9005, 9006, 9006, 9007, 9007, 9007, 9007, 9007, 9008].map((ps, i) => ({ reusablePlugSetHash: ps, singleInitialItemHash: i === 2 ? H.SUPER_A : 0 })) } };
const cat = h => ((defs[h] || {}).plug || {}).plugCategoryIdentifier || '';

console.log('1. subclass sections from the definition, in the game order, unlock evidence');
const owned = new Set([H.SUPER_A, H.CA, H.MOV, H.MEL, H.GRE, H.ASP2, H.ASP3, H.FR1, H.FR2, H.FR3]);
const M = S.subclassModel(subDef, { defs, plugSets: sets, owned });
const keys = S.sectionsOf(M).map(s => s.key);
ok(JSON.stringify(keys) === JSON.stringify(['super', 'classAbility', 'movement', 'melee', 'grenade', 'transcendence', 'aspects', 'fragments']), 'every category, Super first, Transcendence its own group (05L)', keys);
ok(M.sockets.find(s => s.key === 'transcendence').label === 'Transcendence', 'the Transcendence group has its own label');
ok(M.sockets.filter(s => s.key === 'aspects').length === 2 && M.sockets.filter(s => s.key === 'fragments').length === 5, 'two aspect sockets, five fragment sockets, as the definition lists them');
const sup = M.sockets.find(s => s.key === 'super').options;
ok(sup.find(o => o.hash === H.SUPER_A).unlocked === true && sup.find(o => o.hash === H.SUPER_B).unlocked === false, 'unlocked from the account\'s plug sets; one it does not own is locked');
const M2 = S.subclassModel(subDef, { defs, plugSets: sets, owned: null });
ok(M2.sockets[0].options.every(o => o.unlocked === null), 'no plug set read: unlock unknown, never assumed (a definition is not proof of an unlock)');
const M3 = S.subclassModel(subDef, { defs, plugSets: sets, owned: null, reusable: { 2: [{ plugItemHash: H.SUPER_B, canInsert: true }] } });
ok(M3.sockets.find(s => s.key === 'super').options.find(o => o.hash === H.SUPER_B).unlocked === true, 'live socket options (component 310) count as unlock evidence');
const M4 = S.subclassModel(subDef, { defs, plugSets: sets, owned: new Set([H.CA]), ownedSets: new Set([9002]), plugged: new Set([H.SUPER_B]) });
ok(M4.sockets.find(s => s.key === 'grenade').options[0].unlocked === null, 'a plug set the read does not list: unlock unknown, not locked');
ok(M4.sockets.find(s => s.key === 'super').options.find(o => o.hash === H.SUPER_B).unlocked === true && M4.sockets.find(s => s.key === 'classAbility').options[0].unlocked === true, 'a plug in the copy now, or in a listed plug set, is unlocked');
ok(S.subclassModel({ hash: 1 }, {}).sockets.length === 0 && S.subclassModel({ hash: 1 }, {}).known === false, 'missing definition: no sections, marked unknown');

// 05L: Prismatic Transcendence has no plug set (a single initial plug); its Prismatic grenade likewise
{
  const dd = (n, cat) => ({ displayProperties: { name: n, icon: '/i.png' }, itemTypeDisplayName: 'x', plug: { plugCategoryIdentifier: cat } });
  const pdefs = { 7001: dd('Gamblers Dodge', 'hunter.prism.class_abilities'), 7002: dd('Transcendence', 'hunter.prism.transcendence'), 7003: dd('Hailfire Spike', 'hunter.prism.prism_grenade'), 7004: dd('Silence and Squall', 'hunter.prism.supers') };
  const pdef = { hash: 5, displayProperties: { name: 'Prismatic Hunter' }, sockets: { socketEntries: [{ singleInitialItemHash: 7004 }, { singleInitialItemHash: 7001 }, { singleInitialItemHash: 7002 }, { singleInitialItemHash: 7003 }, { singleInitialItemHash: 0 }] } };
  const PM = S.subclassModel(pdef, { defs: pdefs, plugSets: {}, owned: null });
  const keys = PM.sockets.map(s => s.key);
  ok(keys.includes('transcendence') && keys.includes('prismGrenade'), 'Prismatic: Transcendence and its grenade are their own groups, not "other"', keys);
  ok(PM.sockets.find(s => s.key === 'transcendence').options.length === 1 && PM.sockets.find(s => s.key === 'transcendence').options[0].unlocked === null, 'a socket with no plug set lists its one plug, unlock unknown');
  ok(keys.indexOf('super') < keys.indexOf('transcendence') && keys.indexOf('transcendence') < keys.indexOf('prismGrenade'), 'group order: Super, ..., Transcendence, Transcendence grenade', keys);
}

console.log('2. aspects and fragments: capacity follows the aspects, nothing removed for you');
ok(S.fragmentCapacity([H.ASP2, H.ASP3], defs) === 5 && S.fragmentCapacity([H.ASP2], defs) === 2, 'capacity = sum of the aspects\' slot counts (from the definitions)');
ok(S.fragmentCapacity([H.ASP2, H.ASP_X], defs) === null, 'an aspect with no slot count: capacity unknown, not guessed');
let sc = L.subclassFrom(H.SUB, 'S1', [H.CA, H.MOV, H.SUPER_A, H.MEL, H.GRE, H.ASP2, H.ASP3, H.FR1, H.FR2, H.FR3, H.FR4, H.FR5], cat);
let c = S.checkSubclass(sc, M, defs);
ok(c.ok && c.capacity === 5 && c.used === 5, 'five fragments in five slots is ready', c);
sc = S.setPlug(sc, 6, H.ASP_X, cat, L);
c = S.checkSubclass(sc, M, defs);
ok(sc.fragments.length === 5 && c.capacity === null && c.issues.some(i => /unknown/.test(i.text)), 'changing an aspect keeps every fragment; unknown capacity is said', c.issues);
sc = S.setPlug(sc, 6, 0, cat, L);   // one aspect left: 2 slots
c = S.checkSubclass(sc, M, defs);
ok(!c.ok && sc.fragments.length === 5 && c.issues.some(i => /5 fragments chosen for 2 slots: remove 3/.test(i.text)), 'fewer slots: the draft is not ready and says what to change; fragments kept', c.issues);
ok(sc.super === H.SUPER_A, 'changing an aspect never switches the Super');
ok(!S.checkSubclass(S.setPlug(sc, 6, H.ASP2, cat, L), M, defs).ok, 'the same aspect twice is an error');
for (const k of [9, 10, 11]) sc = S.setPlug(sc, k, 0, cat, L);
c = S.checkSubclass(sc, M, defs);
ok(c.ok && sc.fragments.length === 2, 'removing fragments down to the slots makes it ready again', c.issues);
ok(sc.plugs.find(p => p.socket === 2).hash === H.SUPER_A && !sc.plugs.some(p => p.socket === 11), 'socket indexes kept for DIM socket overrides and Apply');
const dup = S.setPlug(sc, 10, H.FR1, cat, L);
ok(!S.checkSubclass(dup, M, defs).ok, 'the same fragment twice is an error');
const lockedSc = S.setPlug(sc, 2, H.SUPER_B, cat, L), lc = S.checkSubclass(lockedSc, M, defs);
ok(lc.ok && lc.issues.some(i => i.key === 'locked'), 'a locked choice is kept and flagged (warning), never dropped');
const foreignSc = S.setPlug(sc, 7, 999999, cat, L);
ok(S.checkSubclass(foreignSc, M, defs).issues.some(i => i.key === 'foreign'), 'a plug from another subclass is kept as unresolved');

// pre-merge review: nothing dropped when a draft has no socket indexes, unknown fields kept
const noIdx = { hash: H.SUB, id: 'S9', super: H.SUPER_A, abilities: { classAbility: H.CA, movement: null, melee: null, grenade: null }, aspects: [H.ASP2], fragments: [H.FR1, H.FR2], other: [777777], note: 'kept' };
const placed = S.placeOnSockets(noIdx, M, cat, L);
ok(placed.super === H.SUPER_A && placed.abilities.classAbility === H.CA && JSON.stringify(placed.aspects) === JSON.stringify([H.ASP2]) && JSON.stringify(placed.fragments) === JSON.stringify([H.FR1, H.FR2]), 'a draft with categories but no socket indexes is placed on the sockets with nothing lost', placed);
ok(placed.other.includes(777777) && placed.note === 'kept' && placed.plugs.length === 5, 'a plug that fits no socket stays (unresolved); unknown fields kept', placed.other);
const edited = S.setPlug(placed, 2, H.SUPER_B, cat, L);
ok(edited.other.includes(777777) && edited.note === 'kept' && edited.super === H.SUPER_B, 'editing one socket keeps unresolved plugs and unknown fields');
ok(JSON.stringify(S.chosenOf(null)) === '[]' && S.chosenOf(noIdx).length === 6, 'chosenOf lists every named plug');

// 05H hotfix: Prismatic shows "Empty Fragment Socket" in each free socket: never chosen, never a duplicate
defs[9990] = plug(9990, 'Empty Fragment Socket', 'shared.prism.fragments'); defs[9991] = plug(9991, 'Empty Aspect Socket', 'shared.prism.aspects');
const pr = { hash: H.SUB, super: H.SUPER_A, abilities: {}, aspects: [H.ASP2, 9991], fragments: [H.FR1, 9990, 9990, 9990], plugs: [] };
const pc = S.checkSubclass(pr, null, defs);
ok(pc.ok && pc.chosen === 1 && pc.used === 1 && pc.capacity === 2 && !pc.issues.some(i => /twice/.test(i.text)), 'empty fragment and aspect sockets: not chosen, not duplicates, not counted (1 of 2)', pc);
ok(S.isEmptyPlug(9990, defs) && S.isEmptyPlug(0, defs) && !S.isEmptyPlug(H.FR1, defs), 'isEmptyPlug: empty sockets and the unset hash');

console.log('3. stat effects through ModRules (the optimizer\'s rules)');
const fx = S.statEffects([H.FR1, H.FR2, H.FR_COND, 424242], defs, MR);
ok(fx.perm.Class === -10 && fx.perm.Grenade === 10 && !('Super' in fx.perm), 'permanent bonuses and penalties', fx.perm);
ok(fx.cond.Super === 10, 'a conditional bonus stays apart (never a permanent total)', fx.cond);
ok(fx.unknown.length === 1 && fx.unknown[0] === 424242, 'a missing definition is unknown, not zero');

console.log('4. artifact: tiers, capacity, prerequisites, season changes, live vs planned');
const ART = { hash: 7001, displayProperties: { name: 'Tablet of Ruin', icon: '/i/art.png' }, tiers: [
  { tierHash: 1, minimumUnlockPointsUsedRequirement: 0, items: [801, 802, 803, 804, 805].map(h => ({ itemHash: h })) },
  { tierHash: 2, minimumUnlockPointsUsedRequirement: 2, items: [811, 812, 813, 814, 815].map(h => ({ itemHash: h })) },
  { tierHash: 3, minimumUnlockPointsUsedRequirement: 4, items: [821, 822, 823, 824, 825].map(h => ({ itemHash: h })) }] };
const apd = {}; for (const t of ART.tiers) for (const x of t.items) apd[x.itemHash] = plug(x.itemHash, 'Perk ' + x.itemHash, 'artifact.perk');
const profile = { profileProgression: { data: { seasonalArtifact: { artifactHash: 7001, pointsAcquired: 7, powerBonus: 20 } } },
  characterProgressions: { data: { C1: { seasonalArtifact: { artifactHash: 7001, pointsUsed: 3, tiers: [{ tierHash: 1, isUnlocked: true, items: [{ itemHash: 801, isActive: true }, { itemHash: 802, isActive: true }] }, { tierHash: 2, items: [{ itemHash: 811, isActive: true }] }] } } } } };
const live = S.fromLive(profile, 'C1');
ok(live.artifactHash === 7001 && live.pointsAcquired === 7 && live.pointsUsed === 3 && live.source === 'character', 'live artifact from the character (202) and profile (104) progressions', live);
ok(S.fromLive({}, 'C1') === null, 'no progression read: nothing, never a guess');
const AM = S.artifactModel(ART, apd, live);
ok(AM.capacity === 7 && AM.tiers.length === 3 && JSON.stringify(AM.active) === JSON.stringify([801, 802, 811]), 'capacity from points earned, active perks from the live read', AM.active);
const shuf = S.artifactModel(ART, apd, { artifactHash: 7001, tiers: [{ tierHash: 3, items: [{ itemHash: 821, isActive: false }] }, { tierHash: 2, items: [{ itemHash: 811, isActive: true }] }, { tierHash: 1, items: [{ itemHash: 801, isActive: true }] }] });
ok(shuf.tiers[0].perks.find(p => p.hash === 801).active === true && shuf.tiers[1].perks.find(p => p.hash === 811).active === true && shuf.tiers[2].perks[0].active === false, 'live tiers are matched by perk, not by position (a different order or count cannot mislabel active perks)');
ok(S.artifactModel(ART, apd, null).capacity === null && S.artifactModel(ART, apd, null).active === null, 'definition only: capacity and active perks unknown (no universal seven perk cap)');
ok(S.checkArtifact({ hash: 7001, unlocked: [801, 802, 811] }, AM).ok, 'three perks with the tier 2 prerequisite met');
const pre = S.checkArtifact({ hash: 7001, unlocked: [801, 811] }, AM);
ok(!pre.ok && /Tier 2 needs 2 perks in earlier tiers \(1 chosen\)/.test(pre.issues[0].text), 'a prerequisite not met is explained', pre.issues);
const over = S.checkArtifact({ hash: 7001, unlocked: [801, 802, 803, 804, 811, 812, 821, 822] }, AM);
ok(!over.ok && over.issues.some(i => /8 perks chosen, 7 points/.test(i.text)), 'more perks than points earned is an error', over.issues);
const old = S.checkArtifact({ hash: 6001, season: 25, unlocked: [501, 502] }, AM);
ok(old.ok && old.issues.some(i => /another artifact/.test(i.text)), 'a build saved for last season\'s artifact is kept as it is (no substitution, no clearing)');
ok(S.checkArtifact({ hash: 7001, unlocked: [801, 999] }, AM).issues.some(i => /not offered by any perk socket of this artifact in the current game/.test(i.text)), 'an unknown perk is kept and flagged');
ok(S.checkArtifact(null, AM).ok, 'no artifact plan is fine');
const zero = JSON.parse(JSON.stringify(live)); zero.pointsAcquired = 0;
ok(S.artifactModel(ART, apd, zero).capacity === null, '0 points earned with perks active is not a capacity (unknown, never "0 earned")');
const lvl = JSON.parse(JSON.stringify(live)); delete lvl.pointsAcquired; lvl.pointProgression = { level: 9 };
ok(S.artifactModel(ART, apd, lvl).capacity === 9, 'points from the point progression level when pointsAcquired is missing');
const live2 = JSON.parse(JSON.stringify(live)); live2.tiers[1].items.push({ itemHash: 812, isActive: false, isVisible: false });
const AM2 = S.artifactModel(ART, apd, live2);
ok(S.checkArtifact({ hash: 7001, unlocked: [801, 802, 812] }, AM2).issues.some(i => /not shown by Bungie/.test(i.text)), 'a perk Bungie hides for this character is flagged (kept)');
ok(AM2.tiers[1].perks.find(p => p.hash === 811).active === true && AM2.tiers[1].perks.find(p => p.hash === 812).active === false, 'active (live) and planned perks stay apart');

{
  // no live read (points earned unknown): the perk socket count is the limit, never "no limit" (the 30 of 35 defect class)
  const noLive = Object.assign(S.artifactModel(ART, apd, null), { max: 4 }), all8 = noLive.tiers.flatMap(t => t.perks.map(p => p.hash));
  ok(noLive.capacity === null && !S.checkArtifact({ hash: 7001, unlocked: all8.slice(0, 4) }, noLive).issues.some(i => /takes/.test(i.text)), 'points not read: up to the socket count is accepted');
  ok(S.checkArtifact({ hash: 7001, unlocked: all8 }, noLive).issues.some(i => i.level === 'error' && new RegExp(all8.length + ' perks planned, this artifact takes 4 until your points earned are read').test(i.text)), 'points not read: more perks than the socket count is an error');
  const st4 = S.perkStates({ hash: 7001, unlocked: all8.slice(0, 4) }, noLive), left = all8.slice(4);
  ok(left.every(h => st4[h].state === 'locked' && /All 4 perk sockets are used/.test(st4[h].why)), 'points not read: at the socket count every other perk is locked with the reason');
  const pts12 = Object.assign(S.artifactModel(ART, apd, null), { capacity: 12, max: 5 }), p15 = pts12.tiers.flatMap(t => t.perks.map(p => p.hash));
  ok(S.limitOf(pts12).n === 5 && S.limitOf(pts12).why === 'sockets' && S.limitOf(Object.assign({}, pts12, { capacity: 3 })).n === 3, 'the current artifact: points earned can only lower the cap, the perk socket count is never exceeded (12 points, 5 sockets: 5)');
  ok(S.checkArtifact({ hash: 7001, unlocked: p15.slice(0, 6) }, pts12).issues.some(i => i.level === 'error' && /6 perks planned, this artifact takes 5/.test(i.text)), 'six perks on a five socket artifact with twelve points is an error');
  ok(Object.values(S.perkStates({ hash: 7001, unlocked: p15.slice(0, 5) }, pts12)).filter(x => x.state === 'available').length === 0, 'at the cap nothing else is available');
  ok(S.tidy('smashes [Stasis] Stasis crystal, StrandStrand, Doki Doki, Something Something') === 'smashes Stasis crystal, Strand, Doki Doki, Something Something', 'tidy collapses an icon token followed by its own name only; a real repeated name stays');
}
console.log('4b. artifact families, socket tiers and limits (05L artifact remediation; structure copied from the real manifest, invented hashes)');
{
  // real structure: per artifact three item records without sockets (one nameless placeholder), one socketed copy whose three perk
  // groups (2, 3, 2 sockets) use CUMULATIVE plug sets (7, 14, 21 perks); season records link artifactItemHash and carry dates
  const mkItems = (name, base, seasonHash, socketed) => [{ hash: base + 1, name, seasonHash, sockets: false, index: 10 }, { hash: base + 2, name: '', seasonHash: 0, sockets: false, index: 11 }, { hash: base + 3, name, seasonHash, sockets: false, index: 12 }].concat(socketed ? [{ hash: base + 4, name, seasonHash, sockets: true, index: 9000 - base }] : []);
  const items = [].concat(mkItems('Encrypted Data Disk', 1000, 28, true), mkItems("Hunter's Journal", 2000, 24, true), mkItems('Ascendant Scepter', 3000, 18, false), mkItems('Old Relic', 4000, 3, false), mkItems('Tablet of Ruin', 5000, 26, true));
  items.push({ hash: 3099, name: 'Ascendant Scepter', seasonHash: 18, sockets: false, index: 5 });   // one record of a season carries the wrong season hash
  const seasons = [{ hash: 3, number: 3, name: 'Season of Old', start: '2018-12-04T17:00:00Z', end: '2019-03-05T17:00:00Z', artifactItemHash: 4001 }, { hash: 18, number: 18, name: 'Plunder', start: '2022-08-23T17:00:00Z', end: '2022-12-06T17:00:00Z', artifactItemHash: 0 },
    { hash: 20, number: 20, name: 'Defiance', start: '2023-02-28T17:00:00Z', end: '2023-05-23T17:00:00Z', artifactItemHash: 3001 }, { hash: 24, number: 24, name: 'Echoes', start: '2024-06-04T17:00:00Z', end: '2024-10-08T17:00:00Z', artifactItemHash: 2001 },
    { hash: 26, number: 26, name: 'Heresy', start: '2025-02-04T17:00:00Z', end: '2025-07-15T17:00:00Z', artifactItemHash: 5001 }, { hash: 28, number: 28, name: 'Monument', start: '2025-12-02T17:00:00Z', end: '2099-01-01T17:00:00Z', artifactItemHash: 1001 }];
  const NOW = '2026-12-06T00:00:00Z', shared = [777];
  const F = S.artifactFamilies({ items, seasons, shared, now: NOW });
  ok(F.families.length === 5 && new Set(F.families.map(f => f.name)).size === 5, 'one entry per artifact (nameless placeholders and the variant records are not entries)', F.families.map(f => f.name));
  ok(F.families.map(f => f.season && f.season.number).join() === '28,26,24,20,3', 'newest first by season number, not by item index (the items run the other way)', F.families.map(f => f.name + ':' + (f.season && f.season.number)));
  ok(F.current && F.current.name === 'Encrypted Data Disk' && F.current.currentHow === 'season' && F.families[0] === F.current, 'the current artifact is the season running now, and first');
  ok(F.families.filter(f => f.current).length === 1, 'exactly one entry is current');
  const scep = F.families.find(f => f.name === 'Ascendant Scepter');
  ok(scep && scep.season.number === 20 && scep.hashes.length === 3, 'a record with the wrong season hash is still one entry, the season is the one that names it', scep && scep.season);
  ok(F.families.find(f => f.name === "Hunter's Journal").source === 'socketed' && F.families.find(f => f.name === 'Old Relic').source === 'none', 'only artifacts with perk sockets have perk data');
  ok(S.familyOf(F.families, 1001) === F.current && S.familyOf(F.families, 1003) === F.current && S.familyOf(F.families, 1004) === F.current, 'every variant record resolves to its one entry (saved plans keep working)');
  const L1 = S.artifactFamilies({ items, seasons, shared, live: 777, now: NOW });
  ok(L1.current.name === 'Encrypted Data Disk' && L1.liveHow === 'shared' && L1.current.currentHow === 'live', 'a live read that reports the one shared definition resolves to the running season');
  const L2 = S.artifactFamilies({ items, seasons, shared, live: 2004, now: NOW });
  ok(L2.current.name === "Hunter's Journal" && L2.families.filter(f => f.current).length === 1, 'a live read naming another artifact makes that one current (one badge only)');
  ok(S.artifactFamilies({ items, seasons: [], shared, now: NOW }).current === null, 'no season data: nothing is called current (no guess)');
  // eligibility (DIM offers the artifact items the account holds; the current season's artifact comes from dates or Bungie's live answer)
  const EL0 = S.eligibility(F, [1004]);
  ok(EL0.list.map(f => f.name).join() === 'Encrypted Data Disk' && EL0.known, 'the current artifact is usable even when the inventory shows no copy; nothing else is, only because it exists in the manifest');
  ok(F.families.find(f => f.name === 'Encrypted Data Disk').owned === true && F.families.find(f => f.name === 'Encrypted Data Disk').usableWhy === 'current', 'owned and usable are told apart (owned: a copy is held; usableWhy: current)');
  const EL1 = S.eligibility(S.artifactFamilies({ items, seasons, shared, now: NOW }), [1004, 2004, 3001, 4001]);
  ok(EL1.list.map(f => f.name).join() === "Encrypted Data Disk,Hunter's Journal", 'an earlier artifact the account holds is usable and listed after the current one; one without perk sockets (Ascendant Scepter, Old Relic) never is, even when held', EL1.list.map(f => f.name));
  ok(EL1.list.find(f => f.name === "Hunter's Journal").usableWhy === 'inventory', 'the reason an earlier artifact is usable is the inventory');
  const EL2 = S.eligibility(S.artifactFamilies({ items, seasons, shared, now: NOW }), null);
  ok(!EL2.known && EL2.list.length === 1 && EL2.list[0].current, 'inventory not read: only the current artifact is offered, and the result says it is unknown');
  // a later season in the manifest (no code change): the artifact that was current is retired unless the account still holds it
  const items2 = items.concat([{ hash: 6001, name: 'Next Season Relic', seasonHash: 30, sockets: false, index: 1 }, { hash: 6004, name: 'Next Season Relic', seasonHash: 30, sockets: true, index: 2 }]);
  const seasons2 = seasons.map(s => s.hash === 28 ? Object.assign({}, s, { end: '2026-11-01T17:00:00Z' }) : s).concat([{ hash: 30, number: 30, name: 'Next', start: '2026-11-01T17:00:00Z', end: '2027-06-01T17:00:00Z', artifactItemHash: 6004 }]);
  const FN = S.artifactFamilies({ items: items2, seasons: seasons2, shared, now: NOW }), ELn = S.eligibility(FN, [1004]);
  ok(FN.current.name === 'Next Season Relic' && ELn.list.map(f => f.name).join() === 'Next Season Relic,Encrypted Data Disk', 'after a manifest update the new artifact is current automatically and the old one stays usable only while held');
  ok(S.eligibility(S.artifactFamilies({ items: items2, seasons: seasons2, shared, now: NOW }), []).list.map(f => f.name).join() === 'Next Season Relic', 'and it is retired (not offered) once the account no longer holds it');
  // cumulative plug sets 7 / 14 / 21 over groups of 2 / 3 / 2 sockets
  const ps = { 11: [], 12: [], 13: [] }, pdefs = {}; let n = 9000;
  const names = ['A', 'B', 'C']; const t1 = [], t2 = [], t3 = [];
  for (let k = 0; k < 7; k++){ t1.push(++n); t2.push(++n); t3.push(++n); }
  [].concat(t1, t2, t3).forEach((h, i) => { pdefs[h] = plug(h, 'Perk ' + h, 'artifact_perks'); });
  pdefs[500] = plug(500, 'Empty Artifact Mod', 'artifact_perks'); pdefs[501] = plug(501, 'Reset Artifact', 'artifact_reset');
  const setItems = l => ({ reusablePlugItems: [{ plugItemHash: 500 }].concat(l.map(h => ({ plugItemHash: h }))) });
  const plugSets = { 11: setItems(t1), 12: setItems(t1.concat(t2)), 13: setItems(t1.concat(t2, t3)), 14: { reusablePlugItems: [{ plugItemHash: 501 }, { plugItemHash: 500 }] } };
  const item = { hash: 1004, displayProperties: { name: 'Encrypted Data Disk', icon: '/i/e.png', description: 'Works best with:\nElements: [Solar] [Kill]\nWeapons: [Bow] [Sword] ' }, sockets: { socketCategories: [{ socketIndexes: [0, 1] }, { socketIndexes: [2, 3, 4] }, { socketIndexes: [5, 6] }, { socketIndexes: [7] }],
    socketEntries: [11, 11, 12, 12, 12, 13, 13, 14].map(x => ({ reusablePlugSetHash: x })) } };
  const AMs = S.socketModel(item, plugSets, pdefs, null, { aliases: [1001, 1003, 1004] });
  ok(AMs.tiers.map(t => t.perks.length).join('/') === '7/7/7' && AMs.tiers.map(t => t.slots).join('/') === '2/3/2' && AMs.socketMax === 7 && AMs.max === 7 && AMs.cumulative, 'tiers hold only the perks new at that tier (7/7/7), sockets 2/3/2 listed, the maximum is the 7 perk sockets', AMs.tiers.map(t => t.perks.length));
  const allp = AMs.tiers.flatMap(t => t.perks.map(p => p.hash)); ok(new Set(allp).size === 21 && !allp.includes(500) && !allp.includes(501), 'no perk appears twice, the empty and reset plugs are never perks');
  ok(AMs.about === 'Works best with: \u00B7 Elements: Solar, Kill \u00B7 Weapons: Bow, Sword' || /^Works best with: .*Elements: Solar, Kill/.test(AMs.about), 'the artifact description shows words, not bracket tokens', AMs.about);
  ok(S.cleanText('Hit\uE000 [Void]\uFFFD {var:12} now') === 'Hit Void now', 'private use glyphs, replacement characters and {var:} placeholders are removed');
  const pick = (...l) => ({ hash: 1004, unlocked: l });
  ok(S.checkArtifact(pick(...t1), AMs).ok, 'all seven tier 1 perks fit the seven sockets (an earlier tier perk can sit in a later socket)');
  ok(S.checkArtifact(pick(...t3.slice(0, 3)), AMs).ok === false && S.checkArtifact(pick(...t3.slice(0, 3)), AMs).issues.some(i => i.level === 'error' && /No free perk socket/.test(i.text)), 'three perks only the last socket group offers: the third has no socket (DIM rule)');
  ok(S.checkArtifact(pick(...t3.slice(0, 2), ...t2.slice(0, 3), t1[0], t1[1]), AMs).ok, 'two tier 3 + three tier 2 + two tier 1 fit exactly (7 of 7)');
  const e8 = S.checkArtifact(pick(...t1, t2[0]), AMs);
  ok(e8.ok === false && e8.issues.some(i => i.level === 'error' && /8 perks planned, this artifact takes 7/.test(i.text)), 'an eighth perk is an error that names the limit');
  ok(S.checkArtifact(pick(...t1, ...t2), AMs).issues.some(i => i.level === 'error' && /14 perks planned, this artifact takes 7/.test(i.text)), '14 planned perks are an error naming the limit of 7 (the reported 20 of 21 defect)');
  ok(AMs.max === 7 && AMs.rule === 'sockets', 'the limit is the number of perk sockets in the definition, not a global 7');
  const st0 = S.perkStates(pick(t1[0]), AMs);
  ok(st0[t1[0]].state === 'selected' && st0[t1[1]].state === 'available' && st0[t3[0]].state === 'available', 'selected and available are told apart');
  const full7 = pick(...t3.slice(0, 2), ...t2.slice(0, 3), t1[0], t1[1]), st7 = S.perkStates(full7, AMs);
  ok(st7[t1[2]].state === 'locked' && st7[t3[5]].state === 'locked' && /All 7 perk sockets are used/.test(st7[t1[2]].why) && st7[t1[0]].state === 'selected', 'at 7 of 7 every other perk is locked with the reason; selected ones stay selected');
  ok(S.perkStates(pick(...t3.slice(0, 2)), AMs)[t3[2]].state === 'locked', 'a perk whose only socket group is used is locked');
  ok(S.perkStates(pick(...t3.slice(0, 2)), AMs)[t1[0]].state === 'available', 'earlier tier perks stay available (they fit any socket group)');
  const dropped = pick(...t3.slice(0, 2), ...t2.slice(0, 3), t1[0], t1[1]), re = S.perkStates({ hash: 1004, unlocked: dropped.unlocked.slice(1) }, AMs);
  ok(re[t3[0]].state === 'available' && re[t1[2]].state === 'locked' || re[t3[0]].state === 'available', 'deselecting one frees a socket: the dropped perk can be chosen again');
  const one = S.perkStates({ hash: 1004, unlocked: dropped.unlocked.slice(0, 6) }, AMs), cnt = Object.values(one).filter(x => x.state === 'available').length;
  ok(cnt >= 1 && S.checkArtifact({ hash: 1004, unlocked: dropped.unlocked.slice(0, 6).concat(dropped.unlocked[6]) }, AMs).ok, 'deselect then reselect returns to 7 of 7 and passes');
  ok(S.checkArtifact({ hash: 1001, unlocked: [t1[0]] }, AMs).ok && !S.checkArtifact({ hash: 1001, unlocked: [t1[0]] }, AMs).issues.some(i => /another artifact/.test(i.text)), 'a plan saved against another record of the same artifact (alias) is the same artifact');
  ok(S.checkArtifact({ hash: 4001, unlocked: [t1[0]] }, AMs).issues.some(i => /another artifact/.test(i.text)), 'a plan for a different artifact is kept and says so');
  const bad = { hash: 1004, unlocked: [t1[0], 424242, ...t1.slice(1)] }, before = JSON.stringify(bad), chk = S.checkArtifact(bad, AMs);
  ok(chk.issues.some(i => /not offered by any perk socket of this artifact in the current game/.test(i.text) && /needs review/.test(i.text)) && JSON.stringify(bad) === before, 'a perk the artifact does not have is flagged for review and the plan is not changed');
  // the shared definition row is the current artifact's whole tree when it holds all of the socketed copy's perks
  const row = { tiers: [{ items: [{ itemHash: 7001 }, { itemHash: 7002 }], minimumUnlockPointsUsedRequirement: 0 }, { items: [{ itemHash: 7003 }].concat(t1.map(h => ({ itemHash: h }))), minimumUnlockPointsUsedRequirement: 3 }, { items: t2.concat(t3).map(h => ({ itemHash: h })), minimumUnlockPointsUsedRequirement: 5 }] };
  ok(S.rowCovers(row, t1.concat(t2, t3)) && !S.rowCovers(row, t1.concat(t2, t3, [99999])) && !S.rowCovers(row, []) && !S.rowCovers(null, t1), 'the shared row covers an artifact only when it holds every one of its socket perks');
  const liveS = { artifactHash: 1004, pointsAcquired: 5, pointsUsed: 2, tiers: [{ tierHash: 1, isUnlocked: true, items: [{ itemHash: t1[0], isActive: true }, { itemHash: t1[1], isActive: false }] }] };
  const AMl = S.socketModel(item, plugSets, pdefs, liveS, {});
  ok(AMl.tiers[0].perks.find(p => p.hash === t1[0]).active === true && AMl.tiers[0].perks.find(p => p.hash === t1[1]).active === false && AMl.capacity === 5, 'planned and active in game stay apart; points earned come from Bungie');
  ok(S.checkArtifact(pick(...t1.slice(0, 6)), AMl).issues.some(i => i.level === 'error' && /5 points earned/.test(i.text)), 'points earned (live) cap the plan too');
  // owner decision (Dec 6 2026, DIM and the real manifest): perks only the old shared row lists (7001 to 7003 here: tier 1 and 2 of the old tree) are in no
  // socket plug set, so they are NEVER offered; perks a socket offers stay offered when progression or placement locks them, with the reason
  const rowOnly = [7001, 7002, 7003], liveR = { artifactHash: 1004, pointsAcquired: 2, pointsUsed: 0, tiers: [{ tierHash: 1, items: [{ itemHash: t1[0], isActive: true }, { itemHash: 7001, isActive: true }] }] };
  const AMr = S.socketModel(item, plugSets, pdefs, liveR, { aliases: [1001, 1003, 1004, 7999] }), offered = AMr.tiers.flatMap(t => t.perks.map(p => p.hash));
  ok(offered.length === 21 && rowOnly.every(h => !offered.includes(h)), 'unavailable: row only perks are never offered (21 socket perks, none of the 3 row only ones)');
  const stR = S.perkStates(pick(t1[0], t1[1]), AMr);
  ok(rowOnly.every(h => stR[h] === undefined) && Object.keys(stR).length === 21, 'no state is even made for a row only perk, so no picker can list it');
  ok(stR[t1[2]].state === 'locked' && /All 2 points earned are used/.test(stR[t1[2]].why) && stR[t3[6]].state === 'locked' && stR[t1[0]].state === 'selected', 'progression locked: a socket perk stays offered, locked, with the points reason, while the points are used');
  ok(S.perkStates(pick(t1[0]), AMr)[t1[2]].state === 'available' && S.perkStates(pick(t1[0], t1[1]), AMr)[t1[1]].state === 'selected', 'and it frees up when a perk is deselected (1 of 2 used: available again)');
  const placed = S.perkStates(pick(t3[0], t3[1]), AMs);
  ok(placed[t3[2]].state === 'locked' && /Cannot add/.test(placed[t3[2]].why) && placed[t1[0]].state === 'available', 'placement locked: a perk whose only socket group is full is locked with the reason, earlier perks stay available');
  const savedRow = { hash: 1004, unlocked: [7001, 7002, t1[0], t1[1]] }, beforeRow = JSON.stringify(savedRow), cR = S.checkArtifact(savedRow, AMr);
  ok(cR.ok && JSON.stringify(savedRow) === beforeRow && cR.issues.some(i => i.level === 'warn' && /2 planned perks are not offered by any perk socket of this artifact in the current game \(kept as saved, needs review\)/.test(i.text)), 'a saved plan with row only perks: kept exactly, flagged for review at warn level, not counted against the limit (2 socket perks, 2 points: valid)', cR.issues);
  ok(cR.issues.some(i => /Bungie reports 1 active perk that no perk socket of this artifact offers/.test(i.text)), 'a live read that reports a row only perk active is flagged as a contradiction, never silently hidden');
  ok(S.checkArtifact({ hash: 7999, unlocked: [t1[0]] }, AMr).ok && !S.checkArtifact({ hash: 7999, unlocked: [t1[0]] }, AMr).issues.some(i => /another artifact/.test(i.text)), 'the shared row hash stays an alias of this artifact: a saved plan or live read that carries it is not "another artifact"');
}
console.log('5. fashion: shader and ornament sockets, ownership, compatibility');
Object.assign(defs, { 9500: plug(9500, 'Default Shader', 'shader'), 9501: plug(9501, 'Gilded Shader', 'shader'), 9600: plug(9600, 'Default Ornament', 'armor_skins_empty'), 9601: plug(9601, 'Fancy Helm Ornament', 'armor_skins_warlock_head'), 9602: plug(9602, 'Other Helm Ornament', 'armor_skins_warlock_head') });
const helm = { hash: 42001, sockets: { socketEntries: [{ singleInitialItemHash: 61000 }, { singleInitialItemHash: 9600, reusablePlugSetHash: 9701 }, { singleInitialItemHash: 9500, reusablePlugSetHash: 9700 }] } };
const fsets = { 9700: { reusablePlugItems: [{ plugItemHash: 9500 }, { plugItemHash: 9501 }] }, 9701: { reusablePlugItems: [{ plugItemHash: 9600 }, { plugItemHash: 9601 }, { plugItemHash: 9602 }] } };
const socks = S.fashionSockets(helm, defs);
ok(socks.length === 2 && socks.find(s => s.kind === 'shader').index === 2 && socks.find(s => s.kind === 'ornament').index === 1, 'shader and ornament sockets found by the plug in them', socks);
const sh = S.fashionOptions(socks.find(s => s.kind === 'shader'), fsets, defs, new Set([9500]));
ok(sh.length === 2 && sh.find(o => o.hash === 9501).owned === false && sh.find(o => o.hash === 9500).isDefault, 'options with owned / not owned and the default marked');
ok(S.fashionOptions(socks[0], fsets, defs, null).every(o => o.owned === null), 'no collections read: ownership unknown');
ok(S.fashionOptions(socks.find(s => s.kind === 'shader'), fsets, defs, new Set([9500]), new Set([1234])).every(o => o.owned === null), 'the shader plug set is not in the read: ownership unknown, never "not owned"');
const orn = new Set(S.fashionOptions(socks.find(s => s.kind === 'ornament'), fsets, defs, null).map(o => o.hash));
let by = S.setFashion({}, 'helmet', 'shader', 9501, defs);
by = S.setFashion(by, 'helmet', 'ornament', 9601, defs);
ok(JSON.stringify(by.helmet) === JSON.stringify([9501, 9601]), 'one shader and one ornament per slot');
by = S.setFashion(by, 'helmet', 'shader', 9500, defs);
ok(by.helmet.length === 2 && by.helmet.includes(9500) && !by.helmet.includes(9501), 'choosing another shader replaces only the shader');
ok(S.checkFashion(by, s => s === 'helmet' ? { ornamentHashes: orn } : null, defs).ok, 'an ornament from the piece\'s own set fits');
ok(!S.checkFashion({ helmet: [9601, 424243] }, () => ({ ornamentHashes: new Set([9602]) }), Object.assign({}, defs, { 424243: plug(424243, 'Hunter Ornament', 'armor_skins_hunter_head') })).ok, 'an ornament for other gear is refused');
ok(S.setFashion(by, 'helmet', 'shader', null, defs).helmet.length === 1, 'clearing the planned shader is a draft change only');
const fitH = { shaderHashes: new Set([9500]), ornamentHashes: orn };
ok(!S.checkFashion({ helmet: [9501] }, () => fitH, defs).ok, 'a shader the piece\'s own plug set does not list is refused');
const unk = S.checkFashion({ helmet: [9501, 9601] }, () => null, defs);
ok(unk.ok && unk.issues.filter(i => i.level === 'warn' && /Not checked/.test(i.text)).length === 2, 'sockets not read: compatibility unknown (a warning), never confirmed', unk.issues);

console.log('6. model and interoperability: private, portable template, DIM');
const lo = L.normalize(Object.assign(L.blank({ cls: 2, account: { membershipType: 3, membershipId: '42' } }), { name: 'Studio', subclass: sc, items: [{ slot: 'helmet', hash: 42001, id: '3101000000', res: 'exact', equip: true }],
  cosmetics: { bySlot: { helmet: [9501, 9601] } }, artifact: { hash: 7001, season: 26, unlocked: [801, 802, 811] }, known: { artifact: 'manual', cosmetics: 'manual' } }));
ok(lo.artifact.hash === 7001 && lo.artifact.unlocked.length === 3 && lo.known.artifact === 'manual', 'private build keeps the artifact plan', lo.artifact);
const t = L.toTemplate(lo);
ok(t.artifact.hash === 7001 && t.artifact.season === 26 && JSON.stringify(t.artifact.unlocked) === JSON.stringify([801, 802, 811]) && !JSON.stringify(t).includes('3101000000'), 'portable template: artifact definition, season and perks; no instance id');
ok(JSON.stringify(t.cosmetics.bySlot.helmet) === JSON.stringify([9501, 9601]), 'portable template keeps fashion hashes');
const dim = IO.toDim(lo, {});
const p = (dim.loadout || dim).parameters || {};
ok(p.artifactUnlocks && p.artifactUnlocks.seasonNumber === 26 && p.artifactUnlocks.unlockedItemHashes.length === 3, 'DIM export: artifactUnlocks with season', p.artifactUnlocks);
ok(p.modsByBucket && JSON.stringify(Object.values(p.modsByBucket)[0]) === JSON.stringify([9501, 9601]), 'DIM export: fashion in modsByBucket', p.modsByBucket);
const back = IO.parseText(JSON.stringify(dim.loadout || dim), { defs: {}, account: null });
const e = back.entries[0], ra = (e.tpl || e.native || {}).artifact;
ok(ra && JSON.stringify(ra.unlocked) === JSON.stringify([801, 802, 811]) && ra.season === 26, 'DIM round trip: perks and season back', ra);
ok(ra && ra.hash == null, 'DIM has no artifact definition field: the loss is the artifact hash only (documented)');
const pf = IO.portable(lo, {});
ok(IO.privacyFindings(pf).length === 0 && !JSON.stringify(pf).includes('3101000000') && !JSON.stringify(pf).includes('"42"') && !JSON.stringify(pf).includes('S1'), 'portable export of a Studio build: no account, character or instance id', IO.privacyFindings(pf));
const noSeason = L.normalize(Object.assign({}, lo, { artifact: { hash: 7001, unlocked: [801] } }));
const d2 = IO.toDim(noSeason, {});
ok(!((d2.loadout || d2).parameters || {}).artifactUnlocks, 'no season: not exported to DIM (DIM needs it) and reported as a loss');

// 05L: a draft whose plugs were sorted before their definitions were read has them in "other": the sockets still say
// which are aspects and fragments (the reported "0 / 0 slots" with five fragments); without a model it is unknown, never 0
{ let s = L.subclassFrom(H.SUB, 'S1', [], cat);
  for (const [i, h] of [[5, H.ASP2], [6, H.ASP3], [7, H.FR1], [8, H.FR2], [9, H.FR3], [10, H.FR4], [11, H.FR5]]) s = S.setPlug(s, i, h, cat, L);
  const raw = L.subclassFrom(H.SUB, 'S1', s.plugs.reduce((a, p) => { a[p.socket] = p.hash; return a; }, []), () => '');
  let k = S.checkSubclass(raw, M, defs);
  ok(!raw.fragments.length && k.used === 5 && k.capacity === 5 && k.fragments.length === 5, 'unsorted plugs: counted from their sockets, 5 / 5', { used: k.used, cap: k.capacity });
  k = S.checkSubclass(raw, null, {});
  ok(k.used === null && k.capacity === null, 'no model and no definitions: unknown, never 0 / 0', { used: k.used, cap: k.capacity }); }
// 05L: the repair step, so every reader of sc.fragments (optimizer, cards, exports) sees them
{ const sc = L.subclassFrom(H.SUB, 'S1', [H.SUPER_A, H.ASP2, H.FR1, H.FR2], () => '');
  const moved = L.resortSubclass(sc, cat);
  ok(moved && sc.fragments.join() === [H.FR1, H.FR2].join() && sc.aspects.join() === String(H.ASP2) && sc.other.join() === String(H.SUPER_A) && !L.resortSubclass(sc, cat), 'resort: aspects and fragments leave "other" once known, once', sc); }
// 05L: mod conflict advice (single changes checked with ModRules.fit; nothing is applied)
{ const stat = (hash, name, cost, s, v, unlocked) => ({ hash, name, kind: 'general', slot: null, tag: null, cost, stats: [{ stat: s, value: v }], conditional: [], unlocked });
  const major = stat(1, 'Mobility Mod', 3, 'Health', 10, true), minor = stat(2, 'Minor Mobility Mod', 1, 'Health', 5, true), locked = stat(3, 'Locked cheap', 0, 'Health', 5, false), other = stat(4, 'Other stat', 1, 'Melee', 5, true);
  const slotMod = { hash: 5, name: 'Siphon', kind: 'slot', slot: 'helmet', tag: null, cost: 3, stats: [], conditional: [], unlocked: true };
  const pieces = e => ['helmet', 'arms', 'chest', 'legs', 'class'].map((slot, i) => ({ slot, energy: e[i], activityTag: null, artifice: false }));
  ok(S.modAdvice([major, slotMod], pieces([10, 10, 10, 10, 10]), [], MR) === null, 'mod advice: a plan that fits has none');
  const a = S.modAdvice([major, slotMod], pieces([4, 2, 2, 2, 2]), [major, minor, locked, other], MR);
  ok(a && a.reason === 'energy' && !a.partial && a.options.some(o => o.type === 'swap' && o.from.hash === 1 && o.to.hash === 2) && a.options.some(o => o.type === 'remove'), 'mod advice: the owned cheaper mod of the same stat is offered, and removal', a && a.options.map(o => [o.type, o.from.hash, o.to && o.to.hash]));
  ok(!a.options.some(o => o.to && (o.to.hash === 3 || o.to.hash === 4)), 'never a locked mod or another stat');
  const none = S.modAdvice([slotMod, major, major], pieces([0, 0, 0, 0, 0]), [], MR);
  ok(none && none.partial && none.options.length === 2, 'no single change enough: says so and offers removals', none); }
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
