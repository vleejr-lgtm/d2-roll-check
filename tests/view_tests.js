// Shared weapon search, filters, counts and badges (weaponview.js, Task 02C). Run: node tests/view_tests.js
// (tests/e2e_view.py runs it in CI). Synthetic records only.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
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
ok(V.fromSaved('Z2', { locked: false, loadout: false }).cl === 'candidate' && !V.fromSaved('Z2', { locked: false, loadout: false }).stale, 'a fresh saved candidate stays a candidate when this read shows no loadout', V.fromSaved('Z2', { locked: false, loadout: false }));
ok(V.fromSaved('Z2', { locked: false }).cl === 'review' && V.fromSaved('Z2', { locked: false }).lo === 'unknown', 'without loadouts on this read: manual review (a cached absence never makes it safe)');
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

console.log('Task 03D: exact instance, live tier, owner stamp (weaponview.js) and the shared armor record (armorview.js)');
vm.runInContext(fs.readFileSync(path.join(root, 'armorview.js'), 'utf8'), ctx);
const A = ctx.ArmorView;
const wsave = (m, owner) => { store['verdicts:weapons'] = JSON.stringify({ at: Date.now(), owner: owner || '', m }); W.forgetSaved(); };
const went = (o) => ['god', '', '1/2', 0, null, Object.assign({ v: 'god', g: 'selected', pe: [88, 88, 'h', 'PvE'], pp: null, bf: 'PvE', c: 'h', t: 'community', p: 'flagged', pw: ['Tier 4 (harder to get again)'], cl: 'no', lo: 'no', ch: [], ms: [], up: ['Overflow'], mt: ['', 4], why: '', ev: W.VERSION, ac: ['pve'], dc: 2, h: 100 }, o || {})];
store.acctOwner = 'B1:42';
wsave({ R5: went(), R4: went({ v: 'trash', g: '', cl: 'candidate', p: 'none', pw: [], mt: ['', 4] }), X: went({ h: 999 }) }, 'B1:42');
const r5 = V.fromSaved('R5', { hash: 100, tier: 5, locked: false, equipped: true });
ok(r5.tier === 5 && r5.pw.includes('Tier 5 (harder to get again)') && !r5.pw.some(w => /Tier 4/.test(w)), 'live Tier 5 wins over the saved Tier 4, in the facts and in the reason', r5.pw);
ok(/Tier 4 then, Tier 5 now/.test(r5.stale), 'a tier change since the rating makes it out of date', r5.stale);
ok(/Optional upgrade/.test(V.summaryHtml(r5)) && !/Needs another copy/.test(V.summaryHtml(r5)), 'summary: optional upgrade, not "needs another copy"');
const r4 = V.fromSaved('R4', { hash: 100, tier: 4, locked: false, equipped: false, loadout: true });
ok(r4.lo === 'yes' && r4.prot === 'protected' && r4.cl === 'review', 'a saved loadout read now protects and takes the copy out of cleanup', [r4.lo, r4.prot, r4.cl]);
const r4b = V.fromSaved('R4', { hash: 100, tier: 4, locked: false, equipped: false, loadout: false });
ok(r4b.lo === 'no' && r4b.cl === 'candidate', 'loadout known and none: the scan\'s cleanup state stands', [r4b.lo, r4b.cl]);
ok(!V.fromSaved('X', { hash: 100, tier: 2 }).rated, 'an entry saved for another item hash is never used (Not rated)');
wsave(Object.assign(JSON.parse(store['verdicts:weapons']).m, { L1: went({ v: 'trash', g: '', cl: 'review', p: 'protected', pw: ['Used in a saved loadout'], lo: 'yes' }) }), 'B1:42');
const l1 = V.fromSaved('L1', { hash: 100, tier: 4, locked: false, equipped: false, loadout: null });
ok(l1.prot === 'protected' && l1.pw.some(w => /at the last scan/.test(w)) && l1.pw.some(w => /did not send saved loadouts/.test(w)) && l1.cl === 'review', 'weapon: no loadouts on this read, the membership the scan saw still protects and says why', l1.pw);
const r4u = V.fromSaved('R4', { hash: 100, tier: 4, locked: false, equipped: false, loadout: null });
ok(r4u.lo === 'unknown' && r4u.cl === 'review' && r4u.prot !== 'protected', 'weapon: a saved candidate with no loadouts on this read is manual review (flagged, not protected)', [r4u.lo, r4u.cl, r4u.prot]);
store.acctOwner = 'B9:77'; W.forgetSaved();
ok(!V.fromSaved('R5', { hash: 100, tier: 5 }).rated && ctx.savedSplit('R5') === null, 'a map saved by another account is not read');
store.acctOwner = 'B1:42'; W.forgetSaved();

// armor
const STATS = ['Weapons', 'Health', 'Class', 'Grenade', 'Super', 'Melee'];
const aext = o => Object.assign({ h: 201, t: 5, a: 'Powerhouse', x: 'Class', s: 'Techsec', sl: 'Helmet', c: 1, tot: 70, st: [30, 0, 10, 0, 30, 0], mw: 0, lo: 0, rk: '', eq: 0, lk: 0 }, o || {});
const asave = (m, owner, at) => { store['verdicts:armor'] = JSON.stringify({ at: at || Date.now(), owner: owner == null ? 'B1:42' : owner, v: 2, stats: STATS, m }); A.forget(); };
asave({ T1: ['trash', 'Dismantle this one.', 0, 0, aext()], T2: ['trash', 'Dismantle this one.', 0, 0, aext({ lo: 1 })], T3: ['trash', 'Dismantle this one.', 0, 0],
  K1: ['keep', 'Keep this one.', 0, 0, aext({ t: 4 })], L1: ['legacy', 'Old armor', 1, 0, aext({ t: 0, a: '' })], T4: ['trash', 'x', 0, 0, aext({ lo: null })], F1: ['keep', '', 0, 0, aext({ h: 555 })] });
const live = (id, o) => A.fromSaved(id, Object.assign({ hash: 201, rar: 5, tier: 5, cls: 1, bucket: 3448274439, locked: false, equipped: false, loadout: false }, o || {}));   // loadout: false = this read sent 206, not in one
const t1 = live('T1');
ok(t1.v === 'trash' && t1.cl === 'candidate' && t1.prot === 'none' && t1.arch === 'Powerhouse' && t1.stats.Super === 30 && t1.slot === 'Helmet' && t1.clsName === 'Hunter', 'fresh unprotected Trash with no loadout: cleanup candidate, with archetype, stats, slot, class', [t1.cl, t1.arch]);
ok(live('T1', { locked: true }).cl === 'review' && live('T1', { locked: true }).pw.includes('Locked'), 'locked now: protected, manual review');
ok(live('T1', { equipped: true }).prot === 'protected' && live('T1', { equipped: true }).cl === 'review', 'equipped: protected, never a cleanup candidate');
ok(live('T1', { loadout: true }).lo === 'yes' && live('T1', { loadout: true }).cl === 'review', 'in a saved loadout on this read: protected');
const t2u = live('T2', { loadout: null });
ok(t2u.lo === 'unknown' && t2u.prot === 'protected' && t2u.pw.some(w => /at the last read/.test(w)) && t2u.cl === 'review', 'no loadouts on this read: membership seen before still protects, and says so', t2u.pw);
ok(live('T2').lo === 'no' && live('T2').cl === 'candidate', 'this read shows it in no loadout: normal eligibility');
const t1u = live('T1', { loadout: null });
ok(t1u.lo === 'unknown' && t1u.cl === 'review' && !t1u.junk && t1u.flags.some(w => /Bungie did not send saved loadouts/.test(w)) && /no junk suggestion/.test(t1u.clWhy), 'cached absence from loadouts never makes it safe: unknown now, manual review, explained', t1u.clWhy);
ok(live('T1', { loadout: undefined }).cl === 'review', 'a page that does not read loadouts: never a cleanup candidate');
ok(live('T1', { loadout: false }).cl === 'candidate' && live('T1', { loadout: false }).junk, 'a fresh read with loadouts restores normal eligibility');
ok(live('T1', { protect: true }) && A.eligibility({ v: 'trash', rated: true, loadout: false, protect: true }).cl === 'review' && A.eligibility({ v: 'trash', rated: true, loadout: false, protect: true }).pw.includes('You protected it'), 'protected by you: manual review');
ok(A.eligibility({ v: 'keep', rated: true, loadout: false }).cl === 'no' && !A.eligibility({ v: 'keep', rated: true, loadout: false }).junk, 'Keep is never a junk suggestion');
ok(live('T3').rated && live('T3').stale && live('T3').cl === 'review', 'saved by an older Armor Triage: shown, out of date, never a cleanup candidate', live('T3').stale);
ok(live('T4', { loadout: null }).lo === 'unknown' && live('T4', { loadout: null }).cl === 'review', 'loadout use unknown: never a cleanup candidate');
ok(/Tier 4 then, Tier 5 now/.test(live('K1').stale), 'tier changed since the rating: out of date', live('K1').stale);
ok(!live('F1').rated && live('F1').foreign, 'an entry for another item hash: Not rated');
ok(!live('NONE').rated && A.tag(live('NONE')) === null && /NOT RATED/.test(A.badges(live('NONE'))), 'no entry: Not rated, never a junk suggestion');
ok(A.tag(live('L1')).label === 'Get newer' && A.tag(live('T1', { locked: true })).label === 'Trash · protected', 'Armor Triage words: Get newer, Trash · protected');
store.tags = JSON.stringify({ T1: ['favorite'] });
ok(live('T1').prot === 'protected' && live('T1').pw.includes('Favorite tag') && live('T1').cl === 'review', 'a favorite tag protects');
delete store.tags;
asave(JSON.parse(store['verdicts:armor']).m, 'B1:42', Date.now() - 8 * 864e5);
ok(/more than 7 days/.test(live('T1').stale) && live('T1').cl === 'review', 'an old scan is out of date: no cleanup candidate');
asave(JSON.parse(store['verdicts:armor']).m, 'B9:77');
ok(!live('T1').rated, 'armor map saved by another account is not read');
asave(JSON.parse(store['verdicts:armor']).m, 'B1:42');
// filters and search
const arecs = ['T1', 'T2', 'T3', 'K1', 'L1', 'T4', 'F1', 'NONE'].map(id => live(id, id === 'T2' ? { loadout: true } : {}));
const ac = A.counts(arecs, {}, '');
ok(ac.verdict.trash === 4 && ac.verdict.keep === 1 && ac.verdict.legacy === 1 && ac.verdict.notrated === 2 && ac.flags.cleanup === 2, 'classification and cleanup counts over the whole list', ac.verdict);
const q = (s, st) => A.apply(arecs, st || {}, s).map(r => r.id).sort().join(',');
ok(q('trash hunter') === q('', { verdict: new Set(['trash']), cls: new Set(['1']) }) && q('trash hunter') === 'T1,T2,T3,T4', 'search "trash hunter" = Trash + Hunter chips', q('trash hunter'));
ok(q('cleanup') === 'T1,T4' && q('out of date') === 'K1,T3' && q('loadout') === 'T2' && q('powerhouse t5') === 'K1,T1,T2,T4', 'keywords: cleanup, out of date, loadout, archetype + tier', [q('cleanup'), q('out of date'), q('loadout'), q('powerhouse t5')]);
ok(ctx.savedLabel('T1').label === 'Trash' && ctx.savedLabel('T2').label === 'Trash · protected', 'savedLabel (Activity, Postmaster) uses the same armor words');
// a switch in the same tab, inside the 3 s cache window and with no cache reset: the next read checks the owner again
ok(live('T1').rated && V.fromSaved('R5', { hash: 100, tier: 5 }).rated && ctx.savedLabel('T1'), 'before the switch: both maps read (caches warm)');
store.acctOwner = 'B9:77';
ok(!live('T1').rated && !V.fromSaved('R5', { hash: 100, tier: 5 }).rated && ctx.savedLabel('T1') === null && ctx.savedSplit('R5') === null, 'right after a same tab switch: no cached result of the previous account is served');
store.acctOwner = 'B1:42';
ok(live('T1').rated, 'switching back reads the own map again');

// 05K: counts() reads the search once per record. Each number must still equal applying that chip with the others.
{ const bad = [];
  const states = [{}, { lock: new Set(['locked']) }, { verdict: new Set(['trash', 'keep']), tier: new Set(['5']) }];
  for (const [api, items] of [[V, list.concat(big)], [A, arecs]]) for (const st of states) for (const q of ['', 'trash', 'gun', 'keep t5', 'locked nothing']){
    const c = api.counts(items, st, q);
    for (const cat in c) if (!(api === V && (cat === 'tier' || cat === 'where'))) for (const k in c[cat]){
      const n = api.apply(items, Object.assign({}, st, { [cat]: new Set([k]) }), q).length;
      if (c[cat][k] !== n) bad.push([q, cat, k, c[cat][k], n]);
    }
  }
  ok(!bad.length, 'weapon and armor facet counts equal applying each chip', bad.slice(0, 5)); }

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
