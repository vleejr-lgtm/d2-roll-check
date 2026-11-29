// Legacy vs v2 benchmark on real lists. Run tests/bench/prepare.py first, then: node tests/bench/bench.js
// Writes tests/bench/report.md and report.json.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..', '..'), DATA = path.join(__dirname, 'data');
let engineMode = 'v2';
const ctx = { console, addEventListener: () => {}, sessionStorage: { getItem: () => null, setItem: () => {} }, localStorage: { getItem: k => k === 'rollEngine' ? engineMode : null } };
ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'rating.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'rollengine.js'), 'utf8'), ctx);
const idx = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
vm.runInContext(idx.slice(idx.indexOf('const WILDCARD'), idx.indexOf('/* ===================== APP')) + '\nthis.parseWishlist = parseWishlist; this.rateItem = rateItem;', ctx);
const E = ctx.RollEngine;
const meta = JSON.parse(fs.readFileSync(path.join(DATA, 'names.json'), 'utf8'));
const nameOf = h => { const p = meta.perks[h]; return p ? (p[0] || 'Perk ' + h) : ''; };
const typeOf = h => { const p = meta.perks[h]; if (p) return p[1]; return meta.types[h] || ''; };
const N = E.norm;

// parse the four lists the app uses by default, timed
const LISTS = [['voltron', 'Community', ''], ['aegis', 'Aegis', 'pve'], ['gigpve', 'Monument PvE', 'pve'], ['gigpvp', 'Monument PvP', 'pvp']];
let t0 = Date.now(), wl = null;
LISTS.forEach(([f, name, mode], i) => { wl = ctx.parseWishlist(fs.readFileSync(path.join(DATA, f + '.txt'), 'utf8'), wl, i, mode, name); });
wl.sources = LISTS.map(l => l[1]);
const parseMs = Date.now() - t0;

// weapon pick: the named ones the brief asks for, then the most covered weapons per type
const byName = {}; for (const [h, n] of Object.entries(meta.weapons)) (byName[n] = byName[n] || []).push(+h);
const want = ['Rose', 'Matador 64', 'Mint Retrograde', 'The Messenger', 'Igneous Hammer', 'Fatebringer', 'Gjallarhorn', 'Austringer', 'Funnelweb', 'Fixed Odds', 'Apex Predator', 'Calus Mini-Tool', 'Ikelos SMG v1.0.3', 'Hung Jury SR4', 'Edge Transit', 'Cataclysmic', 'Ignition Code', 'Rufus\'s Fury', 'Chroma Rush', 'Sunshot'];
const pick = [], missing = [];
for (const n of want){ const hs = (byName[n] || []).filter(h => wl.good.has(h)); if (hs.length) pick.push(hs[0]); else missing.push(n); }
const cover = h => { E.prepare(h, wl, nameOf, typeOf); const p = E.prepare(h, wl, nameOf, typeOf); return p ? new Set(p.recs.map(r => r.cur)).size : 0; };
const perType = {};
for (const h of wl.good.keys()){ if (pick.includes(h) || !meta.weapons[h]) continue; const t = meta.types[h] || 'Unknown'; (perType[t] = perType[t] || []).push(h); }
for (const t of Object.keys(perType).sort()){ const top = perType[t].map(h => [h, cover(h)]).sort((a, b) => b[1] - a[1]).slice(0, 3); top.forEach(([h]) => pick.push(h)); if (pick.length >= 70) break; }

// synthetic copies per weapon: the curated top roll, a one trait swap, an off-list roll, and the most-lines pair
const rows = [], timing = [];
const GLOBAL_TRAITS = [...new Set(Object.entries(meta.perks).filter(([h, p]) => p[1] === 'Trait').map(([h]) => N(nameOf(h))))];
for (const h of pick){
  const prep = E.prepare(h, wl, nameOf, typeOf); if (!prep || !prep.recs.length) continue;
  const all = { b: new Set(), m: new Set(), t1: new Set(), t2: new Set() };
  for (const r of prep.recs) for (const c in all) for (const x of (r.cols[c] || r.cols.tx || [])) if (c[0] !== 't' || r.cols[c]) all[c].add(x);
  // most-curators PvE (or PvP) pair from v2, and the pair with the most raw lines (what line counting favours)
  const prof = prep.recs.some(r => r.mode === 'pve' || r.mode === 'both') ? 'pve' : 'pvp';
  const br = E.bestRolls(prep, prep.recs, Object.assign({ id: prof }, E.PROFILES[prof]), null, 3).rolls;
  if (!br.length) continue;
  const top = br[0];
  const lineCount = new Map();
  for (const e of wl.good.get(h)){ const ts = e.p.map(x => N(nameOf(x))).filter(k => all.t1.has(k) || all.t2.has(k)); if (ts.length >= 2){ const k = ts.slice(0, 2).sort().join('+'); lineCount.set(k, (lineCount.get(k) || 0) + 1); } }
  const mostLines = [...lineCount].sort((a, b) => b[1] - a[1])[0];
  const colPick = c => (top.cols[c] || [])[0] ? top.cols[c][0].k : [...all[c]][0];
  // a trait no curator lists for this weapon (taken from the global trait list, so it may not even roll on it: it tests the scorer)
  const weaponTraits = new Set(); for (const r of prep.recs) for (const c of ['t1', 't2', 'tx']) for (const x of (r.cols[c] || [])) weaponTraits.add(x);
  const offT = (s, not) => GLOBAL_TRAITS.find(x => !weaponTraits.has(x) && !not.includes(x));
  const base = [colPick('b'), colPick('m')].filter(Boolean);
  const copies = {
    curated: [...base, top.a, top.b].filter(Boolean),
    swap: [...base, top.a, offT(null, [top.a, top.b])].filter(Boolean),
    off: [...base, offT(null, [top.a, top.b]), GLOBAL_TRAITS.filter(x => !weaponTraits.has(x))[1]].filter(Boolean)
  };
  if (mostLines && mostLines[0] !== [top.a, top.b].sort().join('+')) copies.lines = [...base, ...mostLines[0].split('+')];
  const wname = meta.weapons[h], wt = meta.types[h] || '';
  for (const [kind, ks] of Object.entries(copies)){
    if (ks.length < 3) continue;
    const have = new Set(ks), names = new Map(); for (const k of ks) names.set(k, k);
    const t1 = Date.now();
    engineMode = 'legacy';
    const lr = ctx.rateItem(h, have, x => nameOf(x), wl, 'all'), ls = ctx.modeSplit(h, have, nameOf, typeOf, wl);
    if (lr.verdict === 'god' && !lr.full.some(e => e.p.length === 0 || e.p.length >= 4 || e.p.filter(x => /trait/i.test(typeOf(x))).length >= 2)) lr.verdict = 'close';
    engineMode = 'v2';
    const t2 = Date.now();
    const v = E.rate({ hash: h, name: wname, type: wt, tier: 5, have, sel: have, copies: 2 }, { wl, nameOf, typeOf, siblings: () => [] });
    const t3 = Date.now(); timing.push(t3 - t2);
    const topP = Object.values(v.profiles).sort((a, b) => b.score - a.score)[0];
    if (process.env.DBG && wname.startsWith(process.env.DBG) && kind === "swap") console.error(JSON.stringify({p: topP.id, best: {f: topP.best.colFrac, s: topP.best.support, cols: Object.fromEntries(Object.entries(topP.best.rec.cols).map(([k, x]) => [k, [...x].slice(0, 6)])), cur: topP.best.rec.cur, pair: topP.best.pair && [topP.best.pair.a, topP.best.pair.b]}}));
    const legacyFull = ls ? Math.max(ls.pve ? ls.pve[3] : 0, ls.pvp ? ls.pvp[3] : 0) : 0;
    rows.push({ weapon: wname, hash: h, type: wt, kind, legacy: lr.verdict, legacyScore: ls ? Math.max(ls.pve ? ls.pve[0] : 0, ls.pvp ? ls.pvp[0] : 0) : null, legacyFull,
      v2: v.verdict + (v.god ? '+god' : ''), v2Score: topP ? topP.score : null, conf: topP ? topP.conf : 'none', best: topP ? topP.label : '', support: topP ? topP.best.support : 0,
      curators: topP ? topP.curators : 0, dupes: v.dupes, lines: v.lines, recs: v.recCount, perks: ks.map(k => meta.perks[Object.keys(meta.perks).find(x => N(nameOf(x)) === k)] ? k : k) });
  }
}
// summary
const by = k => rows.filter(r => r.kind === k);
const keepRate = (list, f) => list.length ? Math.round(100 * list.filter(f).length / list.length) : 0;
const legacyKeep = r => r.legacy === 'god', v2Keep = r => r.v2.startsWith('keep');
const S = {
  weapons: new Set(rows.map(r => r.hash)).size, copies: rows.length, parseMs, avgRateMs: +(timing.reduce((a, b) => a + b, 0) / Math.max(1, timing.length)).toFixed(2),
  missing,
  curated: { n: by('curated').length, legacyKeep: keepRate(by('curated'), legacyKeep), v2Keep: keepRate(by('curated'), v2Keep) },
  swap: { n: by('swap').length, legacyKeep: keepRate(by('swap'), legacyKeep), v2Keep: keepRate(by('swap'), v2Keep) },
  off: { n: by('off').length, legacyKeep: keepRate(by('off'), legacyKeep), v2Keep: keepRate(by('off'), v2Keep), legacyTrash: keepRate(by('off'), r => r.legacy === 'trash'), v2Dismantle: keepRate(by('off'), r => r.v2.startsWith('dismantle')), v2Review: keepRate(by('off'), r => r.v2.startsWith('review')) },
  lines: { n: by('lines').length, legacyKeep: keepRate(by('lines'), legacyKeep), v2Keep: keepRate(by('lines'), v2Keep) },
  inflation: { avgLines: +(rows.reduce((a, r) => a + r.lines, 0) / rows.length).toFixed(1), avgRecs: +(rows.reduce((a, r) => a + r.recs, 0) / rows.length).toFixed(1), avgLegacyFull: +(by('curated').reduce((a, r) => a + r.legacyFull, 0) / Math.max(1, by('curated').length)).toFixed(1), avgV2Support: +(by('curated').reduce((a, r) => a + r.support, 0) / Math.max(1, by('curated').length)).toFixed(1) },
  conf: ['high', 'medium', 'low', 'none'].map(c => [c, by('curated').filter(r => r.conf === c).length])
};
// discrepancies: legacy and v2 disagree on keep vs not
const disc = rows.filter(r => legacyKeep(r) !== v2Keep(r) || (r.legacy === 'trash' && !r.v2.startsWith('dismantle')));
const why = r => {
  if (r.legacy === 'trash' && r.v2.startsWith('review')) return 'v2 holds back: ' + (r.conf === 'low' || r.conf === 'none' ? 'too few curators (' + r.curators + ') to call it junk' : 'roll is partly recommended');
  if (r.legacy === 'god' && !r.v2.startsWith('keep')) return r.kind === 'lines' ? 'pair listed on many lines by few curators (' + r.support + ' backing)' : 'legacy matched a single line that is not a full recommendation';
  if (r.legacy !== 'god' && r.v2.startsWith('keep')) return r.kind === 'curated' ? 'legacy needs one exact line; v2 matches the curated columns (any listed barrel and magazine)' : 'v2 scores achievable perks with ' + r.support + ' curators backing';
  return 'scoring difference';
};
const md = ['# Roll engine v2 benchmark', '', 'Generated ' + new Date().toISOString().slice(0, 10) + ' from the live lists (Voltron, Aegis Endgame PvE, Giggletwig Monument PvE/PvP). Perk and weapon names come from the lists\' own comment lines, so ' + Object.values(meta.perks).filter(p => p[0]).length + ' of ' + Object.keys(meta.perks).length + ' perks are named; unnamed perks still count for consensus but get no mechanics tags here (in the app every perk is named from the Bungie manifest).', '',
  '| | Copies | Legacy keep (god) | v2 keep |', '|---|---|---|---|',
  '| Curated top roll (most curators) | ' + S.curated.n + ' | ' + S.curated.legacyKeep + '% | ' + S.curated.v2Keep + '% |',
  '| One trait swapped off the list | ' + S.swap.n + ' | ' + S.swap.legacyKeep + '% | ' + S.swap.v2Keep + '% |',
  '| Both traits off the list | ' + S.off.n + ' | ' + S.off.legacyKeep + '% | ' + S.off.v2Keep + '% |',
  '| Pair with the most lines (when it differs) | ' + S.lines.n + ' | ' + S.lines.legacyKeep + '% | ' + S.lines.v2Keep + '% |', '',
  'Off-list rolls: legacy Trash ' + S.off.legacyTrash + '%, v2 Dismantle ' + S.off.v2Dismantle + '%, v2 Review ' + S.off.v2Review + '%.', '',
  'Duplicate inflation: on average a weapon has ' + S.inflation.avgLines + ' list lines but ' + S.inflation.avgRecs + ' distinct recommendations. For the curated roll, legacy counts ' + S.inflation.avgLegacyFull + ' "full matches"; v2 counts ' + S.inflation.avgV2Support + ' distinct curators.', '',
  'Confidence on curated rolls: ' + S.conf.map(([c, n]) => c + ' ' + n).join(', ') + '.', '',
  'Speed: parsing all four lists ' + S.parseMs + ' ms; v2 rating ' + S.avgRateMs + ' ms per copy (all 11 activity profiles).', '',
  S.missing.length ? 'Not found in the current lists by name: ' + S.missing.join(', ') + '.' : '', '',
  '## Discrepancies (' + disc.length + ')', '', '| Weapon | Copy | Legacy | v2 | Confidence | Curators | Why |', '|---|---|---|---|---|---|---|',
  ...disc.slice(0, 120).map(r => '| ' + r.weapon + ' | ' + r.kind + ' | ' + r.legacy + ' ' + (r.legacyScore ?? '') + ' | ' + r.v2 + ' ' + (r.v2Score ?? '') + ' (' + r.best + ') | ' + r.conf + ' | ' + r.support + '/' + r.curators + ' | ' + why(r) + ' |'),
  '', '## All weapons', '', '| Weapon | Type | Copy | Legacy | v2 | Best activity | Conf | Lines → recs |', '|---|---|---|---|---|---|---|---|',
  ...rows.map(r => '| ' + r.weapon + ' | ' + r.type + ' | ' + r.kind + ' | ' + r.legacy + ' | ' + r.v2 + ' ' + (r.v2Score ?? '') + ' | ' + r.best + ' | ' + r.conf + ' | ' + r.lines + ' → ' + r.recs + ' |')];
fs.writeFileSync(path.join(__dirname, 'report.md'), md.join('\n'));
fs.writeFileSync(path.join(__dirname, 'report.json'), JSON.stringify({ summary: S, rows }, null, 1));
console.log(JSON.stringify(S, null, 1)); console.log('discrepancies', disc.length);
