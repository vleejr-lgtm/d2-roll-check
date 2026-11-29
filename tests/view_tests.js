// Shared weapon search, filters, counts and badges (weaponview.js, Task 02C). Run: node tests/view_tests.js
// (tests/e2e_view.py runs it in CI). Synthetic records only.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const store = {}, sstore = {};
const mk = s => ({ getItem: k => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: k => { delete s[k]; } });
const ctx = { window: {}, localStorage: mk(store), sessionStorage: mk(sstore), console, addEventListener: () => {} };
ctx.window = ctx; vm.createContext(ctx);
for (const f of ['rating.js', 'rollengine.js', 'weaponeval.js', 'weaponview.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx);
const V = ctx.WeaponView, W = ctx.WeaponEval;
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
const ids = list => list.map(r => r.id).sort().join(',');
// synthetic records in the shared shape (fromItem / fromSaved produce the same fields)
const R = (id, o) => Object.assign({ id, hash: 1, name: 'Gun ' + id, type: 'Hand Cannon', el: 'solar', rar: 5, tier: 5, loc: 'Vault', where: 'vault', charName: '', locked: false, equipped: false,
  crafted: false, enh: false, adept: false, fav: false, dup: 1, dupBest: [], redundant: false, exotic: false, perks: [], ov: '', v: 'keep', god: '', pe: [72, 72, 'm', 'PvE'], pp: null, bf: 'PvE', ac: ['pve'],
  conf: 'medium', rt: 'community', prot: 'none', pw: [], lo: 'no', cl: 'no', ch: [], ms: [], rated: true }, o || {});
const list = [
  R('a', { v: 'trash', tier: 5, pe: [30, 30, 'h', 'PvE'], ac: [], cl: 'candidate', conf: 'high' }),
  R('b', { v: 'trash', tier: 3, locked: true, prot: 'protected', pw: ['Locked'], cl: 'review', ac: [] }),
  R('c', { v: 'trash', tier: 5, dup: 2, conf: 'low', cl: 'review', ac: [] }),
  R('d', { v: 'god', god: 'selected', type: 'Pulse Rifle', pp: [90, 90, 'h', 'Trials 3v3'], pe: null, bf: 'Trials 3v3', ac: ['pvp', 'pvp.3v3'], el: 'arc' }),
  R('e', { v: 'god', god: 'achievable', ac: ['pve.raid', 'pve'], bf: 'Raids', ch: ['Outlaw', 'Kill Clip'] }),
  R('f', { v: 'keep', type: 'Hand Cannon', ac: ['pve.raid'], bf: 'Raids', locked: true, prot: 'protected', pw: ['Locked'] }),
  R('g', { v: 'review', type: 'Fusion Rifle', conf: 'low', rt: 'insufficient', ac: [] }),
  R('h', { v: 'close', dup: 2, perks: ['Rapid Hit', 'Kill Clip'] }),
  R('i', { v: 'notrated', rated: false, rar: 6, exotic: true, pe: null, ac: [] }),
  R('j', { name: 'Fatebringer', v: 'keep', ov: 'god', fav: true, prot: 'protected', pw: ['Favorite'] })
];

console.log('1. search keywords and aliases');
const P = q => V.parse(q).keys.sort().join(' ');
ok(P('trash t5') === 'tier:5 verdict:trash', 'trash t5', P('trash t5'));
ok(P('dismantle') === 'verdict:trash', 'dismantle is an alias of the Trash verdict');
ok(P('god roll pvp') === 'activity:pvp verdict:god' && P('god roll trials') === 'activity:trials verdict:god', 'god roll pvp / trials');
ok(P('keep hand cannon') === 'verdict:keep' && V.parse('keep hand cannon').words.join(' ') === 'hand cannon', 'keep hand cannon: verdict plus free words');
ok(P('god roll solar') === 'el:solar verdict:god' && P('keep raid') === 'activity:raids verdict:keep', 'god roll solar, keep raid');
ok(P('duplicate unlocked') === 'flags:duplicates lock:unlocked' && P('trash locked') === 'lock:locked verdict:trash', 'duplicate unlocked, trash locked (unlocked is not read as locked)');
ok(P('close roll') === 'verdict:close' && P('not rated') === 'verdict:notrated' && P('tier 5') === 'tier:5', 'close roll, not rated, tier 5');
ok(P('cleanup') === 'flags:cleanup' && P('protected') === 'flags:protected', 'cleanup and protected are their own filters');

console.log('2. search equals filters, OR inside a category, AND across');
const same = (q, st) => ids(V.apply(list, {}, q)) === ids(V.apply(list, st, ''));
ok(same('trash t5', { verdict: new Set(['trash']), tier: new Set(['5']) }) && ids(V.apply(list, {}, 'trash t5')) === 'a,c', '"trash t5" = Trash + Tier 5', ids(V.apply(list, {}, 'trash t5')));
ok(same('trash duplicate', { verdict: new Set(['trash']), flags: new Set(['duplicates']) }) && ids(V.apply(list, {}, 'trash duplicate')) === 'c', 'trash duplicate');
ok(same('trash unlocked', { verdict: new Set(['trash']), lock: new Set(['unlocked']) }) && ids(V.apply(list, {}, 'trash unlocked')) === 'a,c', 'trash unlocked');
ok(ids(V.apply(list, {}, 'god roll trials')) === 'd' && ids(V.apply(list, {}, 'keep raid')) === 'f', 'god roll trials, keep raid');
ok(ids(V.apply(list, {}, 'review fusion rifle')) === 'g', 'review fusion rifle');
ok(ids(V.apply(list, { verdict: new Set(['trash', 'review']) }, '')) === 'a,b,c,g', 'Trash OR Review inside the verdict category');
ok(ids(V.apply(list, { verdict: new Set(['trash']), lock: new Set(['locked']) }, '')) === 'b', 'Trash AND Locked across categories');
ok(ids(V.apply(list, { flags: new Set(['protected', 'favorites']) }, '')) === 'j', 'inventory flags narrow each other (AND)');
ok(ids(V.apply(list, { verdict: new Set(['god']) }, 'trash')) === '', 'a chip and a search keyword in the same category: both must hold');
ok(ids(V.apply(list, {}, 'fate')) === 'j' && ids(V.apply(list, {}, 'kill clip')) === 'e,h', 'partial names and perk names (and perks to select)');

console.log('3. cleanup candidates are not the Trash verdict');
ok(ids(V.apply(list, {}, 'trash')) === 'a,b,c' && ids(V.apply(list, {}, 'cleanup')) === 'a', 'Trash finds 3, cleanup candidates only the unprotected high confidence one');
ok(!V.apply(list, {}, 'cleanup').some(r => r.prot === 'protected' || r.conf === 'low'), 'no protected or low confidence weapon among cleanup candidates');

console.log('4. counts over the whole scope');
const big = []; for (let n = 0; n < 640; n++) big.push(R('x' + n, { v: ['god', 'keep', 'close', 'review', 'trash', 'notrated'][n % 6], tier: 1 + n % 5, locked: n % 3 === 0 }));
const cnt = V.counts(big, {}, '');
ok(cnt.verdict.trash === big.filter(r => r.v === 'trash').length && cnt.verdict.trash > 100, 'Trash count over 640 weapons, not the first 200', cnt.verdict.trash);
const cnt2 = V.counts(big, { lock: new Set(['locked']) }, '');
ok(cnt2.verdict.trash === big.filter(r => r.v === 'trash' && r.locked).length, 'counts follow the other active filters');
ok(cnt2.lock.unlocked === big.filter(r => !r.locked).length, 'a category\'s own chips count as if it were not set (so you can switch)');
ok(V.counts(list, {}, 'hand cannon').verdict.trash === V.apply(list, { verdict: new Set(['trash']) }, 'hand cannon').length, 'counts follow the search');
ok(cnt.activity.dungeons === 0, 'Dungeons has no profile in the data: shown disabled with 0');

console.log('5. badges and labels');
const bt = V.badges(list[2]);
ok(/TRASH/.test(bt) && /Low confidence · not safe to dismantle/.test(bt) && /Manual review/.test(bt), 'low confidence Trash: says not safe to dismantle and manual review', bt);
ok(/Cleanup candidate/.test(V.badges(list[0])) && !/Cleanup candidate/.test(V.badges(list[1])), 'cleanup candidate only on the candidate');
ok(/PROTECTED/.test(V.badges(list[1])), 'protected badge');
ok(/>Selected</.test(V.badges(list[3])) && /Select perks/.test(V.badges(list[4])), 'selected god roll vs god roll through perk changes');
ok(/Your call: God roll/.test(V.badges(list[9])) && /KEEP/.test(V.badges(list[9])), 'your call shown next to the computed verdict');
ok(/Loadout use unknown/.test(V.badges(R('u', { v: 'trash', lo: 'unknown' }))) && /Loadout/.test(V.badges(R('l', { lo: 'yes' }))), 'saved loadout: used, or unknown on Trash');
ok(/PvE D · PvP –/.test(V.badges(list[0])), 'PvE and PvP grades on every row (30/100 = D, PvP not rated)', V.badges(list[0]));
ok(V.tag(list[1]).tag === 'TRASH' && V.tag(list[8]).tag === 'N/R' && V.tag(list[2]).low, 'tile tags with the same words, low confidence flagged');

console.log('6. saved results on other pages');
store['verdicts:weapons'] = JSON.stringify({ at: Date.now(), m: { Z1: ['trash', '', '', 0, null, { v: 'trash', g: '', pe: [30, 30, 'h', 'PvE'], pp: null, bf: 'PvE', c: 'h', t: 'community', p: 'protected', pw: ['Locked', 'Only owned copy'], cl: 'review', lo: 'no', ch: [], ms: [], mt: ['A', 5], why: 'Weak', ev: W.VERSION, ac: [], el: 'void', dc: 1 }] } });
const s1 = V.fromSaved('Z1');
ok(s1.v === 'trash' && s1.prot === 'protected' && s1.pw.includes('Locked'), 'no live state given: the saved protection stays');
const s2 = V.fromSaved('Z1', { locked: false, equipped: false });
ok(s2.prot === 'protected' && !s2.pw.includes('Locked') && s2.pw.includes('Only owned copy'), 'live state given: unlocked since the scan, still protected as the only copy');
ok(V.tag(V.fromSaved('NONE', { locked: false })) === null, 'not rated yet on this page: no label instead of a guess');
ok(ctx.savedLabel('Z1').tag === 'TRASH' && ctx.savedLabel('Z1').prot, 'savedLabel (every page) reads the same result');

console.log('6b. out of date saved verdicts (Task 02D)');
const vw = JSON.parse(store['verdicts:weapons']); vw.m.Z2 = JSON.parse(JSON.stringify(vw.m.Z1)); vw.m.Z2[5].p = 'none'; vw.m.Z2[5].pw = []; vw.m.Z2[5].cl = 'candidate';
vw.m.Z3 = JSON.parse(JSON.stringify(vw.m.Z2)); vw.m.Z3[5].ev = 'eval-0.9.0'; store['verdicts:weapons'] = JSON.stringify(vw); W.forgetSaved();
ok(V.fromSaved('Z2', { locked: false }).cl === 'candidate' && !V.fromSaved('Z2', { locked: false }).stale, 'a fresh saved candidate stays a candidate', V.fromSaved('Z2', { locked: false }));
W.markStale('Z2', 'perks');
const z2 = V.fromSaved('Z2', { locked: false });
ok(z2.stale === 'Perks changed since it was rated' && z2.cl === 'review' && /Rescan to update/.test(V.badges(z2)), 'perks changed: out of date, never a cleanup candidate, says so');
ok(/older evaluator/.test(V.fromSaved('Z3', { locked: false }).stale) && V.fromSaved('Z3', { locked: false }).cl === 'review', 'rated by an older evaluator version: out of date');

console.log('7. one score in the PvE / PvP bars, no conflicting words');
const sp = V.alignSplit({ pve: [80, 50, 60, 1, 0], pvp: [40, 10, 20, 0, 0] }, { pve: { score: 66 }, pvp: null });
ok(sp.pve[0] === 66 && sp.pve[1] === 50 && sp.pvp === null, 'bars use the unified score per mode');
const dec = ctx.modeDecide({ pve: [20, 0, 0, 0, 0], pvp: [10, 0, 0, 0, 0] });
ok(!/trash|keep/i.test(dec.text) && dec.text === 'Weak in both', 'per mode words never reuse verdict words', dec.text);
const g = ctx.modeGraph({ pve: [20, 0, 0, 0, 0], pvp: [10, 0, 0, 0, 0] });
ok(!/dismantle/i.test(g), 'never "safe to dismantle"');

console.log('8. filters kept for the session');
V.saveState({ verdict: new Set(['trash']), flags: new Set(['cleanup']) });
const ld = V.loadState();
ok(ld.verdict.has('trash') && ld.flags.has('cleanup'), 'saved in sessionStorage and read back (My Weapons and Vault share them)');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
