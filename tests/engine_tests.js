// Roll engine v2 unit tests. Run: node tests/engine_tests.js  (tests/e2e_engine.py runs it in CI)
// Uses the real wishlist parser from index.html and the real rollengine.js, with a tiny fake manifest.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const ctx = { window: {}, localStorage: { getItem: () => null }, console, addEventListener: () => {}, sessionStorage: { getItem: () => null, setItem: () => {} } };
ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'rating.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'rollengine.js'), 'utf8'), ctx);
const idx = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const parserSrc = idx.slice(idx.indexOf('const WILDCARD'), idx.indexOf('/* ===================== APP'));
vm.runInContext(parserSrc + '\nthis.parseWishlist = parseWishlist; this.rateItem = rateItem; this.normName = normName;', ctx);
const E = ctx.RollEngine;

// fake manifest: hash -> [name, type]
const D = {
  1: ['Arrowhead Brake', 'Barrel'], 2: ['Corkscrew Rifling', 'Barrel'], 3: ['Accurized Rounds', 'Magazine'], 4: ['Tactical Mag', 'Magazine'],
  10: ['Outlaw', 'Trait'], 11: ['Rapid Hit', 'Trait'], 12: ['Feeding Frenzy', 'Trait'], 20: ['Kill Clip', 'Trait'], 21: ['Rampage', 'Trait'],
  22: ['Explosive Payload', 'Trait'], 23: ['Opening Shot', 'Trait'], 24: ['Eye of the Storm', 'Trait'], 25: ['Frenzy', 'Trait'], 26: ['Bait and Switch', 'Trait'],
  30: ['Enhanced Outlaw', 'Enhanced Trait'], 31: ['Enhanced Kill Clip', 'Enhanced Trait'], 40: ['Auto-Loading Holster', 'Trait'], 41: ['Reconstruction', 'Trait'],
  50: ['Veist Stinger', 'Origin Trait'],
  900: ['Test Hand Cannon', 'Hand Cannon'], 901: ['Test Hand Cannon', 'Hand Cannon'], 902: ['Other Gun', 'Pulse Rifle'], 903: ['Test Rocket', 'Rocket Launcher']
};
const nameOf = h => (D[h] || [])[0] || '', typeOf = h => (D[h] || [])[1] || '';
const N = s => E.norm(s);
const set = (...names) => new Set(names.map(N));
let pass = 0, fail = 0;
const ok = (cond, msg, extra) => { if (cond){ pass++; console.log('  ok  ', msg); } else { fail++; console.log('  FAIL', msg, extra !== undefined ? JSON.stringify(extra) : ''); } };
const parse = (txt, list) => { const acc = ctx.parseWishlist(txt, null, 0, '', list || 'Test list'); acc.sources = [list || 'Test list']; return acc; };

// curator A (pandapaxxy): PvE Outlaw + Kill Clip, written as the full cartesian product (2 barrels x 2 mags = 4 lines), and the same block repeated
const cart = (item, bs, ms, t1, t2, notes) => '//notes:' + notes + '\n' + bs.flatMap(b => ms.map(m => 'dimwishlist:item=' + item + '&perks=' + [b, m, t1, t2].join(','))).join('\n') + '\n\n';
const WL = parse(
  'title:Pandapaxxy\'s Test Breakdown\n' +
  cart(900, [1, 2], [3, 4], 10, 20, 'pandapaxxy (PvE / M+KB): Outlaw + Kill Clip is the pick. |tags:pve') +
  cart(900, [1, 2], [3, 4], 10, 20, 'pandapaxxy (PvE / M+KB): Outlaw + Kill Clip is the pick. |tags:pve') +
  'title:PvE Podcast 999\n' + cart(900, [1], [3], 10, 20, 'Inspired by @PodvsEnemies episode 999 (PvE PvE-Minor PvE-God): add clear. |tags:pve') +
  'title:YeezyGT\'s S99\n' + cart(900, [2], [4], 11, 21, 'YeezyGT: PvE backup |tags:pve') +
  cart(900, [1], [3], 23, 24, 'pandapaxxy (PvP / M+KB): Opening Shot + Eye of the Storm for duels. (PvP PvP-Duel) |tags:pvp') +
  cart(900, [1], [3], 23, 24, 'warlockmaggie (PvP / Controller): same duel pick |tags:pvp') +
  cart(903, [1], [3], 40, 26, 'Constructed by @Adamsdown_Boy (PvE PvE-Boss PvE-SustainedDamage): boss damage |tags:pve') +
  'dimwishlist:item=-902&perks=\n', 'Community');
WL.notes = WL.notes; // keep shape
const C = (extra) => Object.assign({ wl: WL, nameOf, typeOf, siblings: () => [] }, extra || {});
const item = (o) => Object.assign({ hash: 900, name: 'Test Hand Cannon', type: 'Hand Cannon', tier: 5, have: new Set(), sel: null, copies: 2 }, o);

console.log('1. duplicate curator entries do not inflate confidence');
const prep = E.prepare(900, WL, nameOf, typeOf);
const pve = prep.recs.filter(r => r.mode === 'pve');
ok(prep.lines === 4 + 4 + 1 + 1 + 1 + 1, 'all list lines read', prep.lines);
ok(pve.filter(r => r.cur === 'pandapaxxy').length === 1, 'pandapaxxy Outlaw + Kill Clip is one recommendation (8 lines, 2 blocks)', pve.map(r => r.cur));
ok(prep.dupes >= 1, 'duplicate block counted as merged', prep.dupes);
const exact = E.rate(item({ have: set('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Kill Clip'), sel: set('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Kill Clip') }), C());
ok(exact.profiles.pve.best.support === 2, 'Outlaw + Kill Clip backed by 2 distinct curators (pandapaxxy, DMB PvE Podcast), not 9 lines', exact.profiles.pve.best.support);
const legacy = ctx.modeSplit.call(null, 900, set('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Kill Clip'), nameOf, typeOf, WL);
ok(legacy && legacy.v2, 'modeSplit delegates to v2 by default');

console.log('2. exact god roll match');
ok(exact.verdict === 'keep' && exact.god, 'selected perks match: keep, god roll', [exact.verdict, exact.god]);
ok(exact.profiles.pve.selected === exact.profiles.pve.score, 'selected score equals best achievable when nothing to switch');

console.log('3. partial match and multiple selectable perks');
const partial = E.rate(item({ have: set('Corkscrew Rifling', 'Tactical Mag', 'Outlaw', 'Rampage'), sel: set('Corkscrew Rifling', 'Tactical Mag', 'Outlaw', 'Rampage') }), C({ profiles: ['pve'] }));
ok(partial.profiles.pve.best.colFrac < 1, 'Outlaw + Rampage is not a curated pair, so not a full match', partial.profiles.pve.best.colFrac);
const multi = E.rate(item({ have: set('Corkscrew Rifling', 'Tactical Mag', 'Outlaw', 'Rampage', 'Kill Clip'), sel: set('Corkscrew Rifling', 'Tactical Mag', 'Outlaw', 'Rampage') }), C({ profiles: ['pve'] }));
ok(multi.profiles.pve.score > multi.profiles.pve.selected, 'best achievable (switch to Kill Clip) beats selected', [multi.profiles.pve.score, multi.profiles.pve.selected]);
ok(multi.god && multi.verdict === 'keep', 'switchable to a full roll counts as a god roll');

console.log('4. conflicting recommendations per activity');
const both = E.rate(item({ have: set('Arrowhead Brake', 'Accurized Rounds', 'Opening Shot', 'Eye of the Storm'), sel: null }), C());
ok(both.profiles.pvp && both.profiles.pvp.best.support === 2, 'PvP duel pick backed by 2 curators', both.profiles.pvp && both.profiles.pvp.best.support);
ok(both.profiles.pve.best.colFrac < 1, 'the same perks are not a PvE recommendation', both.profiles.pve.best.colFrac);
ok(both.profiles['pvp.duel'] && !both.profiles['pvp.duel'].fallback, 'Dueling profile uses the PvP-Duel tagged picks');

console.log('5. perk synergy (versioned rules)');
const P = id => Object.assign({ id }, E.PROFILES[id]);
const adds = E.mechScore(N('Outlaw'), N('Kill Clip'), P('pve.adds'), 'Hand Cannon'), boss = E.mechScore(N('Outlaw'), N('Kill Clip'), P('pve.boss'), 'Hand Cannon');
ok(adds.why.some(w => w.id === 'S1'), 'Outlaw + Kill Clip gets the kill chain rule', adds.why.map(w => w.id));
ok(adds.s > boss.s, 'kill chain is worth more for add clear than boss DPS', [adds.s, boss.s]);
ok(boss.why.some(w => w.id === 'S3'), 'two kill gated perks are flagged for boss DPS', boss.why.map(w => w.id));
const sus = E.mechScore(N('Auto-Loading Holster'), N('Bait and Switch'), P('pve.boss'), 'Rocket Launcher');
ok(sus.why.some(w => w.id === 'S2'), 'auto reload + damage without kills = sustained damage rule');
const t3 = E.mechScore(N('Rampage'), N('Kill Clip'), P('pvp.3v3'), 'Hand Cannon'), t6 = E.mechScore(N('Rampage'), N('Kill Clip'), P('pvp.6v6'), 'Hand Cannon');
ok(t6.s > t3.s, 'kill gated perks are worth more in 6v6 than in Trials 3v3', [t6.s, t3.s]);
const rocket = E.mechScore(N('Outlaw'), N('Rampage'), P('pve'), 'Rocket Launcher');
ok(rocket.why.some(w => w.id === 'S0'), 'precision perk on a weapon with no precision hits is called out');
const timed = E.mechScore(N('Rampage'), N('Frenzy'), P('pve.boss'), 'Hand Cannon');
ok(timed.s < 0.9, 'timed buffs are not treated as always on', timed.s);

console.log('6. missing data and low confidence default to Review');
const none = E.rate({ hash: 902, name: 'Other Gun', type: 'Pulse Rifle', tier: 5, have: set('Outlaw'), sel: set('Outlaw'), copies: 3 }, C());
ok(none.verdict === 'dismantle', 'whole-weapon trash list entry, unprotected copy: dismantle candidate', none.verdict);
const unk = E.rate({ hash: 12345, name: 'Unknown', type: 'Scout Rifle', tier: 5, have: set('Outlaw'), sel: set('Outlaw'), copies: 3 }, C());
ok(unk.verdict === 'review', 'weapon nobody rated: Review, never trash', unk.verdict);
const weak = E.rate(item({ have: set('Corkscrew Rifling', 'Tactical Mag', 'Feeding Frenzy', 'Explosive Payload'), sel: set('Corkscrew Rifling', 'Tactical Mag', 'Feeding Frenzy', 'Explosive Payload'), copies: 3 }), C());
ok(weak.verdict !== 'keep', 'perks no curator picked are not a keep', weak.verdict);

console.log('7. enhanced perks count as the same perk');
const enh = E.rate(item({ have: set('Arrowhead Brake', 'Accurized Rounds', 'Enhanced Outlaw', 'Enhanced Kill Clip'), sel: set('Arrowhead Brake', 'Accurized Rounds', 'Enhanced Outlaw', 'Enhanced Kill Clip') }), C({ profiles: ['pve'] }));
ok(enh.profiles.pve.best.colFrac === 1 && enh.god, 'Enhanced Outlaw + Enhanced Kill Clip match the curated pair');

console.log('8. reissued and adept versions');
const re = E.rate({ hash: 901, name: 'Test Hand Cannon', type: 'Hand Cannon', tier: 5, have: set('Outlaw', 'Kill Clip', 'Arrowhead Brake', 'Accurized Rounds'), sel: null, copies: 2 }, C({ siblings: () => [900] }));
ok(re.borrowed === 900, 'recommendations borrowed from the earlier version', re.borrowed);
ok(re.profiles.pve.conf !== 'high' && re.profiles.pve.conf !== exact.profiles.pve.conf || exact.profiles.pve.conf === 'low', 'borrowed rolls lower the confidence', [re.profiles.pve.conf, exact.profiles.pve.conf]);
const adept = E.rate(item({ have: set('Rapid Hit', 'Feeding Frenzy'), sel: set('Rapid Hit', 'Feeding Frenzy'), adept: true, copies: 3 }), C());
ok(adept.verdict !== 'dismantle' && (adept.protect.includes('adept or timelost')), 'adept copies are protected', [adept.verdict, adept.protect]);

console.log('9. invalid perk combinations are dropped (pool check)');
const pool = { all: set('Arrowhead Brake', 'Corkscrew Rifling', 'Accurized Rounds', 'Tactical Mag', 'Outlaw', 'Kill Clip', 'Opening Shot', 'Eye of the Storm') };
const val = E.rate(item({ have: set('Outlaw', 'Kill Clip'), sel: null }), C({ pool }));
ok(val.checked && val.invalid >= 1, 'YeezyGT Rapid Hit + Rampage is impossible on this pool and dropped', [val.checked, val.invalid]);

console.log('10. weapon standing is separate from roll quality');
ok(exact.standing.pveCurators === 3 && exact.standing.pvpCurators === 2, 'standing counts curators per mode', exact.standing);
const rk = E.rate({ hash: 903, name: 'Test Rocket', type: 'Rocket Launcher', tier: 5, have: set('Arrowhead Brake', 'Accurized Rounds', 'Auto-Loading Holster', 'Bait and Switch'), sel: set('Arrowhead Brake', 'Accurized Rounds', 'Auto-Loading Holster', 'Bait and Switch'), copies: 2 }, C());
ok(rk.profiles['pve.boss'] && !rk.profiles['pve.boss'].fallback, 'boss tagged roll found for the Boss DPS profile');
ok(rk.standing.pveCurators === 1 && rk.profiles['pve.boss'].conf === 'low', 'one curator: good roll, low confidence, shown as such', [rk.standing, rk.profiles['pve.boss'].conf]);

console.log('11. personal override and inventory safety');
const mine = E.rate(item({ have: set('Feeding Frenzy', 'Explosive Payload'), sel: set('Feeding Frenzy', 'Explosive Payload'), mine: true, copies: 3 }), C());
ok(mine.verdict === 'keep', 'your own god roll wins', mine.verdict);
const locked = E.rate({ hash: 902, name: 'Other Gun', type: 'Pulse Rifle', tier: 5, have: set('Outlaw'), sel: set('Outlaw'), locked: true, copies: 3 }, C());
ok(locked.verdict === 'review' && locked.protect.includes('locked'), 'locked trash-listed copy is never a dismantle candidate', [locked.verdict, locked.protect]);
const only = E.rate({ hash: 902, name: 'Other Gun', type: 'Pulse Rifle', tier: 5, have: set('Outlaw'), sel: set('Outlaw'), copies: 1 }, C());
ok(only.verdict === 'review', 'your only copy is protected', only.verdict);
const fav = E.rate({ hash: 902, name: 'Other Gun', type: 'Pulse Rifle', tier: 5, have: set('Outlaw'), sel: set('Outlaw'), tags: 'favorite', copies: 3 }, C());
ok(fav.verdict === 'review', 'DIM favorite tag is protected', fav.verdict);
const crafted = E.rate({ hash: 902, name: 'Other Gun', type: 'Pulse Rifle', tier: 5, have: set('Outlaw'), sel: set('Outlaw'), crafted: true, copies: 3 }, C());
ok(crafted.verdict === 'review', 'crafted copy is protected', crafted.verdict);
const exo = E.rate({ hash: 900, name: 'Exotic', tier: 6, have: set('Outlaw'), sel: null }, C());
ok(exo.verdict === 'exotic', 'exotics are kept out of roll scoring');

console.log('12. curator names');
ok(E.curatorOf('Inspired by DMB PvE Podcast 12. PvE first choice', '', 'Community') === 'DMB PvE Podcast', 'podcast hosts are one curator');
ok(E.curatorOf('', "u/Mercules904's Massive Breakdown of the Legacy", 'Community') === 'Mercules904', 'section owner from the title');
ok(E.curatorOf('', '', 'Aegis') === 'Aegis', 'list name when nothing else');

console.log('13. partial picks never count as a full god roll');
const WL2 = parse(
  '//notes:Aegis S 4/4 MW: Range\ndimwishlist:item=905&perks=1\n\n' +
  '//notes:pandapaxxy (PvE): Outlaw with anything |tags:pve\ndimwishlist:item=905&perks=10\n\n' +
  '//notes:YeezyGT: Kill Clip + Rampage |tags:pve\ndimwishlist:item=905&perks=20,21\n\n', 'Community');
const C2 = Object.assign({}, C(), { wl: WL2 });
const brakeOnly = E.rate(item({ hash: 905, have: set('Arrowhead Brake', 'Accurized Rounds', 'Feeding Frenzy', 'Explosive Payload'), sel: set('Arrowhead Brake', 'Accurized Rounds', 'Feeding Frenzy', 'Explosive Payload') }), C2);
ok(!brakeOnly.god, 'a barrel only pick with off-list traits is not a god roll', [brakeOnly.verdict, brakeOnly.god]);
const oneTrait = E.rate(item({ hash: 905, have: set('Arrowhead Brake', 'Outlaw', 'Explosive Payload'), sel: set('Arrowhead Brake', 'Outlaw', 'Explosive Payload') }), C2);
ok(!oneTrait.god, 'one curator saying "Outlaw with anything" is not a god roll for any second trait', [oneTrait.verdict, oneTrait.god]);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
