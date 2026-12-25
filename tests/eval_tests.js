// Unified weapon evaluation tests (weaponeval.js, Task 02B). Run: node tests/eval_tests.js (tests/e2e_eval.py runs it in CI)
// Real wishlist parser from index.html, real rollengine.js and weaponeval.js, a tiny fake manifest. Fixtures only.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const store = {};
const ctx = { window: {}, localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
  console, addEventListener: () => {}, sessionStorage: { getItem: () => null, setItem: () => {} } };
ctx.window = ctx; vm.createContext(ctx);
for (const f of ['rating.js', 'rollengine.js', 'weaponeval.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx);
const idx = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
vm.runInContext(idx.slice(idx.indexOf('const WILDCARD'), idx.indexOf('/* ===================== APP')) + '\nthis.parseWishlist = parseWishlist;', ctx);
const E = ctx.RollEngine, W = ctx.WeaponEval;

const D = {
  1: ['Arrowhead Brake', 'Barrel'], 2: ['Corkscrew Rifling', 'Barrel'], 3: ['Accurized Rounds', 'Magazine'], 4: ['Tactical Mag', 'Magazine'],
  10: ['Outlaw', 'Trait'], 11: ['Rapid Hit', 'Trait'], 12: ['Feeding Frenzy', 'Trait'], 20: ['Kill Clip', 'Trait'], 21: ['Rampage', 'Trait'],
  22: ['Explosive Payload', 'Trait'], 23: ['Opening Shot', 'Trait'], 24: ['Eye of the Storm', 'Trait'], 25: ['Frenzy', 'Trait'], 26: ['Bait and Switch', 'Trait'],
  27: ['Moving Target', 'Trait'], 28: ['Headstone', 'Trait'], 29: ['Zen Moment', 'Trait'], 40: ['Auto-Loading Holster', 'Trait'], 41: ['Reconstruction', 'Trait'],
  42: ['Tap the Trigger', 'Trait'], 43: ['Subsistence', 'Trait']
};
const nameOf = h => (D[h] || [])[0] || '', typeOf = h => (D[h] || [])[1] || '';
const N = s => E.norm(s), set = (...n) => new Set(n.map(N));
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
const cart = (item, bs, ms, t1, t2, notes) => '//notes:' + notes + '\n' + bs.flatMap(b => ms.map(m => 'dimwishlist:item=' + item + '&perks=' + [b, m, t1, t2].join(','))).join('\n') + '\n\n';
const parse = (txt, list) => { const acc = ctx.parseWishlist(txt, null, 0, '', list || 'Community'); acc.sources = [list || 'Community']; return acc; };
// 900 hand cannon: PvE Outlaw + Kill Clip (2 curators), PvE Rapid Hit + Rampage (1 curator), PvP Opening Shot + Eye of the Storm (2)
// 902 pulse rifle: 3 PvE curators (Rapid Hit + Kill Clip) and 3 PvP curators (Moving Target + Headstone)
// 904 scout: only PvE, one curator
const WL = parse(
  cart(900, [1], [3], 10, 20, 'pandapaxxy (PvE): Outlaw + Kill Clip |tags:pve') +
  cart(900, [1], [3], 10, 20, 'Inspired by @PodvsEnemies (PvE PvE-Minor): add clear |tags:pve') +
  cart(900, [2], [4], 11, 21, 'YeezyGT: PvE backup |tags:pve') +
  cart(900, [1], [3], 23, 24, 'pandapaxxy (PvP / M+KB): duels (PvP PvP-Duel) |tags:pvp') +
  cart(900, [1], [3], 23, 24, 'warlockmaggie (PvP / Controller): same duel pick |tags:pvp') +
  cart(902, [1], [3], 11, 20, 'pandapaxxy (PvE): Rapid Hit + Kill Clip |tags:pve') +
  cart(902, [1], [3], 11, 20, 'Inspired by @PodvsEnemies (PvE): same |tags:pve') +
  cart(902, [1], [3], 11, 20, 'YeezyGT: same |tags:pve') +
  cart(902, [1], [3], 27, 28, 'pandapaxxy (PvP): Moving Target + Headstone |tags:pvp') +
  cart(902, [1], [3], 27, 28, 'warlockmaggie (PvP): same |tags:pvp') +
  cart(902, [1], [3], 27, 28, 'AyyItsChevy (PvP): same |tags:pvp') +
  cart(904, [1], [3], 10, 20, 'pandapaxxy (PvE): one curator only |tags:pve'));
const C = x => Object.assign({ wl: WL, nameOf, typeOf, siblings: () => [], freshAt: Date.now() }, x || {});
const it = o => Object.assign({ id: 'I' + Math.random().toString(36).slice(2, 8), hash: 900, name: 'Test Hand Cannon', type: 'Hand Cannon', tier: 5, gearTier: 3, have: new Set(), sel: null, copies: 2 }, o);
const roll = (...p) => ({ have: set(...p), sel: set(...p) });

console.log('1. result schema');
const g = W.evaluate(it(roll('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Kill Clip')), C());
for (const k of ['v', 'engine', 'mech', 'rules', 'weights', 'stats', 'sandbox', 'data', 'id', 'hash', 'verdict', 'pve', 'pvp', 'activities', 'selected', 'achievable', 'theoretical', 'alternatives', 'missing', 'changes', 'meta', 'recType', 'confidence', 'confWhy', 'protection', 'cleanup', 'personal', 'reasons'])
  ok(k in g, 'result has ' + k);
ok(g.engine === E.VERSION && g.weights === W.WEIGHTS_VERSION && g.v === W.VERSION, 'versions recorded');

console.log('2. god roll: selected vs achievable');
ok(g.verdict === 'god' && g.god === 'selected', 'selected complete roll backed by 2 curators: GOD ROLL (selected)', [g.verdict, g.god]);
ok(g.recType === 'community', 'two independent curators: community verified', g.recType);
const ach = W.evaluate(it({ have: set('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Kill Clip', 'Rampage', 'Feeding Frenzy'), sel: set('Arrowhead Brake', 'Accurized Rounds', 'Feeding Frenzy', 'Rampage'),
  plugAt: { [N('Outlaw')]: { socketIndex: 3, plugItemHash: 10 }, [N('Kill Clip')]: { socketIndex: 4, plugItemHash: 20 } } }), C());
ok(ach.verdict === 'god' && ach.god === 'achievable', 'god roll only through other owned perks: GOD ROLL (achievable)', [ach.verdict, ach.god]);
ok(ach.changes.length === 2 && ach.changes.every(c => c.socketIndex != null && c.plugItemHash != null), 'changes carry socket index and plug hash for PR 3', ach.changes);
ok(ach.reasons.some(r => /the perks are on this copy/.test(r)) && ach.reasons.some(r => /^Select .* roll/.test(r) || /Switching is optional/.test(r)), 'explains the perks are on this copy, then either what to select or why switching is optional');
ok(ach.changesAdvised === true && ach.reasons.some(r => /^Select Outlaw and Kill Clip/.test(r)), 'advises selecting the perks when they score higher than the selected ones', ach.reasons);
ok(ach.pve.selected < ach.pve.score, 'selected roll scores below the best achievable', [ach.pve.selected, ach.pve.score]);
ok(ach.theoretical && ach.theoretical.own === true && ach.missing.length === 0, 'theoretical best is owned: nothing missing');

console.log('3. keep, close, review, not rated');
const one = W.evaluate(it(roll('Corkscrew Rifling', 'Tactical Mag', 'Rapid Hit', 'Rampage')), C({ profiles: ['pve'] }));
ok(one.verdict === 'keep' && one.reasons.some(r => /one curator/i.test(r)), 'complete roll from one curator: KEEP, not god', [one.verdict, one.reasons]);
const close = W.evaluate(it(roll('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Frenzy')), C({ profiles: ['pve'] }));
ok(close.verdict === 'close' || close.verdict === 'keep', 'one trait of a curated pair: CLOSE (or KEEP when the pair still scores high)', [close.verdict, close.pve]);
ok(close.missing.length >= 1 || close.reasons.some(r => /Missing|Select/.test(r)), 'says what is missing');
const none = W.evaluate(it({ hash: 999, name: 'Unknown Gun', ...roll('Outlaw', 'Kill Clip') }), C());
ok(none.verdict === 'notrated' && none.recType === 'insufficient', 'no curator data: NOT RATED, never trash', [none.verdict, none.recType]);
const thin = W.evaluate(it({ hash: 904, name: 'Thin Scout', type: 'Scout Rifle', ...roll('Corkscrew Rifling', 'Tactical Mag', 'Frenzy', 'Bait and Switch') }), C());
ok(thin.verdict !== 'trash', 'weak roll but one curator: not trash (missing evidence is not trash)', thin.verdict);

console.log('3b. calibrated rules (tests/bench/calibration.md)');
const sole = W.evaluate(it({ hash: 904, name: 'Thin Scout', type: 'Scout Rifle', ...roll('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Kill Clip') }), C());
ok(sole.verdict === 'god' && sole.godBasis === 'sole' && sole.confidence === 'low', 'the only curator who rated a weapon picks this complete roll: GOD ROLL, low confidence', [sole.verdict, sole.godBasis, sole.confidence]);
ok(sole.reasons.some(r => /only curator who rated this weapon/.test(r)), 'explains it rests on the only curator');
const contested = W.evaluate(it(roll('Corkscrew Rifling', 'Tactical Mag', 'Rapid Hit', 'Rampage')), C({ profiles: ['pve'] }));
ok(contested.verdict === 'keep' && contested.reasons.some(r => /3 curators rated this weapon/.test(r)), 'one of three curators picks it: KEEP with the reason', contested.reasons);
const otherBarrel = W.evaluate(it({ hash: 902, name: 'Test Pulse', type: 'Pulse Rifle', copies: 3, ...roll('Corkscrew Rifling', 'Tactical Mag', 'Rapid Hit', 'Eye of the Storm') }), C());
ok(otherBarrel.verdict === 'close', 'one trait of a curated pair with another barrel and magazine: CLOSE, never TRASH', [otherBarrel.verdict, otherBarrel.reasons]);
const WLb = parse(cart(906, [1], [3], 10, 20, 'pandapaxxy (PvE): Outlaw + Kill Clip |tags:pve') + cart(906, [1], [3], 11, 21, 'YeezyGT: other |tags:pve') + '//notes:Inspired by @PodvsEnemies (PvE): barrel and magazine only |tags:pve\ndimwishlist:item=906&perks=2,4\n\n');
const tl = W.evaluate(it({ hash: 906, name: 'Barrel Gun', ...roll('Corkscrew Rifling', 'Tactical Mag', 'Frenzy', 'Eye of the Storm') }), C({ wl: WLb }));
ok(tl.verdict !== 'close' && tl.verdict !== 'keep' && tl.verdict !== 'god', 'a barrel and magazine only pick says the weapon is good, not this roll: no better than Review', [tl.verdict, tl.reasons]);
ok(W.T.traitless === 0.3 && W.T.keepCons === 0.6, 'calibrated constants recorded');


const weak = { hash: 902, name: 'Test Pulse', type: 'Pulse Rifle', ...roll('Corkscrew Rifling', 'Tactical Mag', 'Feeding Frenzy', 'Eye of the Storm') };
const tr = W.evaluate(it(Object.assign({ copies: 3, loadout: false }, weak)), C());
ok(tr.verdict === 'trash', 'weak in PvE and PvP with 3 curators each: TRASH', [tr.verdict, tr.pve, tr.pvp, tr.reasons]);
ok(tr.cleanup === 'candidate' && /Manual review required/.test(tr.cleanupWhy), 'unprotected, high confidence: cleanup candidate, still manual', [tr.cleanup, tr.confidence]);
const trp = W.evaluate(it(Object.assign({ copies: 1, locked: true }, weak)), C());
ok(trp.verdict === 'trash' && trp.protection.status === 'protected', 'only copy and locked: roll stays TRASH, protection says PROTECTED', [trp.verdict, trp.protection]);
ok(trp.cleanup === 'review' && trp.protection.why.includes('Only owned copy'), 'protected trash: manual review, not a candidate', trp.cleanup);
console.log('4b. saved loadouts (component 206)');
const lUnknown = W.evaluate(it(Object.assign({ copies: 3 }, weak)), C());
ok(lUnknown.verdict === 'trash' && lUnknown.protection.loadout === 'unknown' && lUnknown.protection.why.includes('Saved loadout use unknown'), 'loadout data missing: status unknown, flagged', lUnknown.protection);
ok(lUnknown.cleanup === 'review', 'unknown loadout use is never treated as safe: no cleanup candidate', lUnknown.cleanup);
const lYes = W.evaluate(it(Object.assign({ copies: 3, loadout: true }, weak)), C());
ok(lYes.verdict === 'trash' && lYes.protection.status === 'protected' && lYes.protection.why.includes('Used in a saved loadout') && lYes.protection.loadout === 'yes', 'in a saved loadout: protected, verdict unchanged', lYes.protection);
const LP = { characterLoadouts: { data: { c1: { loadouts: [{ items: [{ itemInstanceId: '111' }, { itemInstanceId: '0' }] }, { items: [] }] }, c2: { loadouts: [{ items: [{ itemInstanceId: '222' }] }] } } } };
const li = W.loadoutIds(LP);
ok(li.known && li.ids.has('111') && li.ids.has('222') && !li.ids.has('0') && li.ids.size === 2, 'loadout reader: exact instance ids from every character, empty slots skipped', [...li.ids]);
ok(W.loadoutIds({}).known === false && W.loadoutIds({ characterLoadouts: {} }).known === false, 'component missing or private: not known');
ok(W.compact(lYes).lo === 'yes' && W.compact(lUnknown).lo === 'unknown', 'loadout status saved for other pages');
const pvpGood = W.evaluate(it({ hash: 902, name: 'Test Pulse', type: 'Pulse Rifle', copies: 3, ...roll('Arrowhead Brake', 'Accurized Rounds', 'Moving Target', 'Headstone') }), C());
ok(pvpGood.verdict === 'god' && pvpGood.bestFor && /PvP|Trials|Control|Compet|Duel/.test(pvpGood.bestFor), 'great PvP roll that is weak in PvE: never trash, rated for PvP', [pvpGood.verdict, pvpGood.bestFor]);
ok(pvpGood.pve && pvpGood.pvp && pvpGood.pve.grade !== pvpGood.pvp.grade, 'separate PvE and PvP grades', [pvpGood.pve && pvpGood.pve.grade, pvpGood.pvp && pvpGood.pvp.grade]);

console.log('5. meta strength apart from roll quality');
const WLa = parse(cart(902, [1], [3], 11, 20, 'pandapaxxy (PvE): x |tags:pve') + 'dimwishlist:item=902&perks=1,3,11,20#notes:Aegis S tier|tags:pve\n', 'Community');
const s1 = W.evaluate(it(Object.assign({ copies: 3 }, weak)), C());
ok(!('aegis' in (s1.pve || {})) && typeof s1.meta === 'object', 'meta reported in its own block');
const sA = W.evaluate(it({ hash: 902, name: 'Test Pulse', type: 'Pulse Rifle', id: 'SAME', ...roll('Arrowhead Brake', 'Accurized Rounds', 'Rapid Hit', 'Kill Clip') }), C());
const prep = E.prepare(902, WL, nameOf, typeOf); const keepAegis = prep.aegis; prep.aegis = 'S'; W.clearCache();
const sB = W.evaluate(it({ hash: 902, name: 'Test Pulse', type: 'Pulse Rifle', id: 'SAME', ...roll('Arrowhead Brake', 'Accurized Rounds', 'Rapid Hit', 'Kill Clip') }), C());
prep.aegis = keepAegis; W.clearCache();
ok(sA.pve.score === sB.pve.score, 'Aegis tier never changes the roll score', [sA.pve.score, sB.pve.score]);
ok(sB.meta.aegis === 'S', 'Aegis tier shown as weapon standing');
const metaWeak = (() => { prep.aegis = 'S'; W.clearCache(); const r = W.evaluate(it(Object.assign({ copies: 3 }, weak)), C()); prep.aegis = keepAegis; W.clearCache(); return r; })();
ok(metaWeak.reasons.some(r => /Strong weapon \(Aegis S\), weak roll/.test(r)), 'explains strong weapon, weak roll');
void WLa;

console.log('6. stats: per weapon type, unavailable never penalizes');
const stats = { [W.STAT.range]: 80, [W.STAT.stability]: 60, [W.STAT.handling]: 70, [W.STAT.aim]: 75, [W.STAT.reload]: 50, [W.STAT.blast]: 0 };
const hc = W.statScore(stats, 'Hand Cannon', 'pvp'), sg = W.statScore(stats, 'Shotgun', 'pvp'), rl = W.statScore(stats, 'Rocket Launcher', 'pve');
ok(hc && sg && hc.s !== sg.s, 'hand cannon and shotgun weigh the same stats differently', [hc && hc.s, sg && sg.s]);
ok(rl && rl.used.includes('blast'), 'rocket launcher PvE looks at blast radius', rl && rl.used);
ok(W.statScore({ [W.STAT.range]: 80 }, 'Hand Cannon', 'pvp') === null, 'one stat is not enough: unavailable');
const noStats = W.evaluate(it(roll('Arrowhead Brake', 'Accurized Rounds', 'Opening Shot', 'Eye of the Storm')), C());
const withStats = W.evaluate(it(Object.assign({ stats }, roll('Arrowhead Brake', 'Accurized Rounds', 'Opening Shot', 'Eye of the Storm'))), C());
ok(noStats.unavailable.includes('effective weapon stats') && !withStats.unavailable.includes('effective weapon stats'), 'missing stats listed as not evaluated', [noStats.unavailable, withStats.unavailable]);
ok(noStats.pvp.score != null && noStats.reasons.some(r => /not counted against it/.test(r)), 'missing stats: score from the other dimensions, explained');
ok(withStats.activities.pvp.dims.stats && withStats.activities.pvp.dims.stats.used.includes('range'), 'with stats: the PvP stats dimension is used');

console.log('7. weights versioned and normalized');
for (const m of ['pve', 'pvp']) ok(Math.abs(Object.values(W.WEIGHTS[m]).reduce((a, b) => a + b, 0) - 1) < 1e-9, m + ' weights sum to 1');
ok(W.WEIGHTS.pvp.consensus === 0.25 && W.WEIGHTS.pvp.activation === 0.15 && W.WEIGHTS.pve.synergy === 0.30, 'starting calibration targets from the brief');

console.log('8. cache keyed by everything the result depends on');
const base = it(Object.assign({ id: 'C1' }, roll('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Kill Clip')));
const a1 = W.evaluate(base, C()), a2 = W.evaluate(base, C());
ok(a1 === a2, 'same inputs: served from cache');
const a3 = W.evaluate(Object.assign({}, base, { sel: set('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Rampage') }), C());
ok(a3 !== a1, 'other selected perks: new evaluation');
const a4 = W.evaluate(Object.assign({}, base, { locked: true }), C());
ok(a4 !== a1 && a4.protection.why.includes('Locked'), 'lock state change: new evaluation');
const WL2 = parse(cart(900, [1], [3], 10, 20, 'pandapaxxy (PvE): Outlaw + Kill Clip |tags:pve'));
ok(W.evaluate(base, Object.assign(C(), { wl: WL2 })) !== a1, 'new god roll data: new evaluation');
ok(W._cacheKey(base, C()) !== W._cacheKey(Object.assign({}, base, { id: 'C2' }), C()), 'two copies of the same weapon never share a result');
ok(W._cacheKey(base, C()) !== W._cacheKey(base, C({ pool: { t1: set('Outlaw'), t2: set('Kill Clip') } })), 'a perk pool check (detail view) is its own evaluation');
W.setPref('fav', 'C1', 1);
const a5 = W.evaluate(base, C());
ok(a5 !== a1 && a5.personal.fav && a5.protection.why.includes('Favorite'), 'a preference change: new evaluation, favorite protects');
W.setPref('fav', 'C1', null);

console.log('9. personal preferences change what is shown first, not quality');
W.setPref('activities', null, ['pvp.3v3']);
const pref = W.evaluate(it(roll('Arrowhead Brake', 'Accurized Rounds', 'Opening Shot', 'Eye of the Storm')), C());
W.setPref('activities', null, []);
const nopref = W.evaluate(it(roll('Arrowhead Brake', 'Accurized Rounds', 'Opening Shot', 'Eye of the Storm')), C());
ok(pref.achievable && /Trials/.test(pref.achievable.activity), 'preferred activity shown first', pref.achievable && pref.achievable.activity);
ok(pref.pvp.score === nopref.pvp.score, 'preferences never change the score');
const core = fs.readFileSync(path.join(root, 'core.js'), 'utf8');
ok(/ACCOUNT_KEYS = \[[^\]]*'rollPrefs'/.test(core), 'rollPrefs is an account key (put away per Destiny account)');

console.log('10. duplicates: same hash only, roles per activity');
const d1 = W.evaluate(it({ id: 'D1', copies: 3, ...roll('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Kill Clip') }), C());
const d2 = W.evaluate(it({ id: 'D2', copies: 3, ...roll('Arrowhead Brake', 'Accurized Rounds', 'Opening Shot', 'Eye of the Storm') }), C());
const d3 = W.evaluate(it({ id: 'D3', copies: 3, ...roll('Corkscrew Rifling', 'Tactical Mag', 'Frenzy', 'Bait and Switch') }), C());
const d4 = W.evaluate(it({ id: 'D4', hash: 901, copies: 3, ...roll('Corkscrew Rifling', 'Tactical Mag', 'Frenzy', 'Bait and Switch') }), C());
const cmp = W.compareCopies([d1, d2, d3, d4]);
ok(cmp[900] && cmp[900].copies === 3 && !cmp[901], 'a different weapon hash (reissue, adept) is never grouped', Object.keys(cmp));
ok(cmp[900].roles.D1.best.some(l => /PvE/.test(l)) && cmp[900].roles.D2.best.some(l => /PvP|Duel|Trials|Control|Compet/.test(l)), 'best copy for PvE and for PvP are both kept', cmp[900].roles);
ok(cmp[900].roles.D3.best.includes('Boss DPS') && !cmp[900].roles.D3.redundant, 'a copy best for one activity (Boss DPS) is kept as a valuable niche copy', cmp[900].roles.D3);
const d5 = W.evaluate(it({ id: 'D5', copies: 4, ...roll('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Kill Clip') }), C());
const d6 = W.evaluate(it({ id: 'D6', copies: 4, locked: true, ...roll('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Kill Clip') }), C());
const cmp2 = W.compareCopies([d1, d2, d3, d5, d6]);
ok(cmp2[900].roles.D5.redundant && cmp2[900].roles.D5.twinOf === 'D1', 'an identical copy of a better roll, unprotected: potentially redundant', cmp2[900].roles.D5);
ok(!cmp2[900].roles.D6.redundant && cmp2[900].roles.D6.protected, 'the same identical copy when locked: protected, not redundant', cmp2[900].roles.D6);

console.log('11. exotic, compact copy, badge');
const ex = W.evaluate(it({ tier: 6, name: 'Exo', ...roll('Outlaw') }), C());
ok(ex.exotic && ex.verdict === 'notrated' && ex.protection.why.includes('Exotic'), 'exotic: not rated as a roll, protected', [ex.verdict, ex.protection]);
const cp = W.compact(ach);
ok(cp.v === 'god' && cp.g === 'achievable' && cp.ch.length === 2 && cp.ev === W.VERSION, 'compact copy keeps verdict, kind, changes and version', cp);
for (const v of Object.keys(W.VERDICTS)) ok(new RegExp('>' + W.VERDICTS[v].label + '<').test(W.badge(v)), 'badge for ' + v + ' has its text label');
ok(Object.keys(W.VERDICTS).join() === 'god,keep,close,review,trash,notrated', 'six verdicts');

console.log('11b. verdict, score and grades explained when they disagree');
const pool = [g, ach, one, close, thin, tr, trp, pvpGood, sole, contested, otherBarrel, noStats, withStats, d1, d2, d3];
let disagree = 0;
for (const x of pool){
  const s = Math.max(x.pve ? x.pve.score : -1, x.pvp ? x.pvp.score : -1);
  const need = ((x.verdict === 'god' || x.verdict === 'keep') && s >= 0 && s < W.T.keep) || (['review', 'trash', 'close'].includes(x.verdict) && s >= W.T.keep);
  if (need) disagree++;
  if (need !== !!x.ratingNote){ ok(false, 'rating note present exactly when verdict and score disagree', [x.verdict, s, x.ratingNote]); break; }
}
ok(true, 'rating note present exactly when verdict and score disagree (' + disagree + ' of ' + pool.length + ' fixtures disagree)');
ok(W.compact(pool.find(x => x.ratingNote) || g).rn !== undefined, 'the note travels to other pages (compact rn)');

console.log('12. the evaluator never changes the inventory');
const src = fs.readFileSync(path.join(root, 'weaponeval.js'), 'utf8');
ok(!/bungieAction|\/Actions\/|fetch\(|XMLHttpRequest|SetLockState|TransferItem|InsertSocketPlug/.test(src), 'weaponeval.js sends no request and calls no item action');
const t3 = W.evaluate(it(Object.assign({ copies: 3, loadout: false }, weak)), C());
ok(t3.verdict === 'trash' && t3.protection.status === 'none' && t3.cleanup === 'candidate' && /nothing is dismantled by the app/.test(t3.cleanupWhy), 'Trash, protection and cleanup are three fields; even a candidate says nothing is dismantled');
W.setPref('protect', t3.id, 1);
const t4 = W.evaluate(it(Object.assign({ copies: 3, loadout: false, id: t3.id }, weak)), C());
ok(t4.verdict === 'trash' && t4.pve.score === t3.pve.score && t4.protection.status === 'protected' && t4.cleanup === 'review', 'your protection changes protection and cleanup only, never the verdict or score', [t4.verdict, t4.cleanup]);
W.setPref('protect', t3.id, null);

console.log('14. Task 03D: one activity for the verdict and its rolls (the Riptide contradiction)');
// 906: PvE Outlaw + Kill Clip (2 curators), PvE Feeding Frenzy + Kill Clip (3 curators, add clear), PvP Opening Shot + Eye of the Storm (2)
const WL3 = parse(
  cart(906, [1], [3], 10, 20, 'pandapaxxy (PvE): Outlaw + Kill Clip |tags:pve') +
  cart(906, [1], [3], 10, 20, 'YeezyGT (PvE): same |tags:pve') +
  cart(906, [1], [3], 12, 20, 'pandapaxxy (PvE): Frenzy pick |tags:pve') +
  cart(906, [1], [3], 12, 20, 'Inspired by @PodvsEnemies (PvE): same |tags:pve') +
  cart(906, [1], [3], 12, 20, 'AyyItsChevy (PvE): same |tags:pve') +
  cart(906, [1], [3], 23, 24, 'pandapaxxy (PvP): duel |tags:pvp') +
  cart(906, [1], [3], 23, 24, 'warlockmaggie (PvP): duel |tags:pvp'));
const rip = o => it(Object.assign({ hash: 906, name: 'Riptide', type: 'Fusion Rifle', gearTier: 5 }, roll('Arrowhead Brake', 'Accurized Rounds', 'Outlaw', 'Kill Clip'), o));
for (const pa of [[], ['pvp.3v3']]){
  W.setPref('activities', null, pa);
  const r = W.evaluate(rip(), C({ wl: WL3 }));
  ok(r.verdict === 'god' && r.god === 'selected', 'God Roll (selected) ' + (pa.length ? 'with PvP preferred' : 'by default'), [r.verdict, r.god]);
  ok(r.missing.length === 0, 'a God Roll never says another copy is needed' + (pa.length ? ' (PvP preferred)' : ''), r.missing);
  ok(r.achievable && r.selected && r.theoretical && r.achievable.activity === r.selected.activity && r.selected.activity === r.theoretical.activity && r.theoretical.activity === r.bestFor,
    'selected, best selectable and best possible describe the verdict activity', [r.bestFor, r.selected && r.selected.activity, r.achievable && r.achievable.activity, r.theoretical && r.theoretical.activity]);
  ok(r.upgrade.includes('Feeding Frenzy') && !r.upgrade.includes('Opening Shot'), 'the better roll of the same activity is an optional upgrade, other activities never leak in', r.upgrade);
  const h = W.whyHtml(r);
  ok(/Optional upgrade/.test(h) && !/Needs another copy/.test(h), 'Why this roll: "Optional upgrade", no "Needs another copy"');
  const c = W.compact(r); ok(c.ms.length === 0 && c.up.length >= 1 && c.h === 906 && c.mt[1] === 5, 'saved copy: no missing, the upgrade, the item hash and the item tier', c);
}
W.setPref('activities', null, []);
const ripT = W.evaluate(rip({ gearTier: 5 }), C({ wl: WL3 }));
ok(ripT.protection.why.includes('Tier 5 (harder to get again)') && !ripT.protection.why.some(w => /Tier 4/.test(w)) && ripT.meta.itemTier === 5, 'the evaluation names the tier it was given (Tier 5), nothing else', ripT.protection.why);
const near = W.evaluate(rip(roll('Arrowhead Brake', 'Accurized Rounds', 'Frenzy', 'Kill Clip')), C({ wl: WL3, profiles: ['pve'] }));
ok(near.verdict !== 'god' && (near.missing.length >= 1 || near.changes.length >= 1) && near.upgrade.length === 0, 'without a complete roll the missing traits stay "needs another copy" (or select)', [near.verdict, near.missing, near.changes.map(x => x.perk)]);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
