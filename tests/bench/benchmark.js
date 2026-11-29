// Task 02D benchmark: legacy engine vs the unified evaluation (weaponeval.js) on the real public lists, 50+ weapons,
// plus speed on large inventories. Not part of CI (needs the downloaded lists):
//   python tests/bench/prepare.py   then   node tests/bench/benchmark.js
// Writes tests/bench/benchmark.md (aggregate results, public lists only, no inventory data).
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..', '..'), DATA = path.join(__dirname, 'data');
let engineMode = 'v2';
const store = {}, sstore = {};
const mk = s => ({ getItem: k => k === 'rollEngine' ? engineMode : (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: k => { delete s[k]; } });
const ctx = { console, addEventListener: () => {}, sessionStorage: mk(sstore), localStorage: mk(store) };
ctx.window = ctx; vm.createContext(ctx);
for (const f of ['rating.js', 'rollengine.js', 'weaponeval.js', 'weaponview.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx);
const idx = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
vm.runInContext(idx.slice(idx.indexOf('const WILDCARD'), idx.indexOf('/* ===================== APP')) + '\nthis.parseWishlist = parseWishlist; this.rateItem = rateItem;', ctx);
const E = ctx.RollEngine, W = ctx.WeaponEval, V = ctx.WeaponView;
const meta = JSON.parse(fs.readFileSync(path.join(DATA, 'names.json'), 'utf8'));
const nameOf = h => { const p = meta.perks[h]; return p ? (p[0] || 'Perk ' + h) : ''; };
const typeOf = h => { const p = meta.perks[h]; if (p) return p[1]; return meta.types[h] || ''; };
const N = E.norm;
const LISTS = [['voltron', 'Community', ''], ['aegis', 'Aegis', 'pve'], ['gigpve', 'Monument PvE', 'pve'], ['gigpvp', 'Monument PvP', 'pvp']];
let wl = null; const tp = Date.now();
LISTS.forEach(([f, name, mode], i) => { wl = ctx.parseWishlist(fs.readFileSync(path.join(DATA, f + '.txt'), 'utf8'), wl, i, mode, name); });
wl.sources = LISTS.map(l => l[1]); const parseMs = Date.now() - tp;
const C = { wl, nameOf, typeOf, siblings: () => [], freshAt: Date.now() };

// weapons: the brief's named ones (when the lists carry them), then the best covered weapons of every type
const NAMED = ['Rose', 'Matador 64', 'The Messenger', 'Igneous Hammer', 'Mint Retrograde', 'Outbreak Perfected', 'Come to Pass', 'Steelfeather Repeater', 'Main Ingredient', 'Nox Perennial V', 'Liturgy', 'Gnawing Hunger',
  'Fatebringer', 'Gjallarhorn', 'Austringer', 'Funnelweb', 'Fixed Odds', 'Apex Predator', 'Calus Mini-Tool', 'Ikelos SMG v1.0.3', 'Hung Jury SR4', 'Edge Transit', 'Cataclysmic', 'Ignition Code', "Rufus's Fury", 'Chroma Rush', 'Sunshot'];
const byName = {}; for (const [h, n] of Object.entries(meta.weapons)) (byName[n.replace(/\s*\(.*\)$/, '')] = byName[n.replace(/\s*\(.*\)$/, '')] || []).push(+h);
const cover = h => { const p = E.prepare(h, wl, nameOf, typeOf); return p ? new Set(p.recs.map(r => r.cur)).size : 0; };
const pick = [], missing = [];
for (const n of NAMED){ const hs = (byName[n] || []).filter(h => wl.good.has(h)).sort((a, b) => cover(b) - cover(a)); if (hs.length) pick.push(hs[0]); else missing.push(n); }
const perType = {};
for (const h of wl.good.keys()){ if (pick.includes(h) || !meta.weapons[h] || !meta.types[h]) continue; (perType[meta.types[h]] = perType[meta.types[h]] || []).push(h); }
for (const t of Object.keys(perType).sort()){ perType[t].map(h => [h, cover(h)]).sort((a, b) => b[1] - a[1]).slice(0, 3).forEach(([h]) => pick.push(h)); }
const GLOBAL_TRAITS = [...new Set(Object.entries(meta.perks).filter(([, p]) => p[1] === 'Trait' && p[0]).map(([h]) => N(nameOf(h))))];
const covMode = (prep, m) => new Set(prep.recs.filter(r => r.mode === m || r.mode === 'both' || (!r.mode && !prep.tagged)).map(r => r.cur)).size;
const LEG = { god: 'god', close: 'close', trash: 'trash', unrated: 'notrated' };

const rows = [], results = [];
for (const h of pick){
  const prep = E.prepare(h, wl, nameOf, typeOf); if (!prep || !prep.recs.length) continue;
  const pve = covMode(prep, 'pve'), pvp = covMode(prep, 'pvp'), mode = pve >= pvp ? 'pve' : 'pvp';
  const br = E.bestRolls(prep, prep.recs, Object.assign({ id: mode }, E.PROFILES[mode]), null, 3).rolls;
  if (!br.length || !br[0].b) continue;
  const top = br[0];
  const wt = new Set(); for (const r of prep.recs) for (const c of ['t1', 't2', 'tx']) for (const x of (r.cols[c] || [])) wt.add(x);
  const pool = GLOBAL_TRAITS.filter(x => !wt.has(x)), sd = h % 9973, off = [pool[sd % pool.length], pool[(sd * 7 + 3) % pool.length]];
  const base = ['b', 'm'].map(c => (top.cols[c] || [])[0]).filter(Boolean).map(o => o.k);
  const copies = { curated: [[...base, top.a, top.b], [...base, top.a, top.b]], swap: [[...base, top.a, off[0]], [...base, top.a, off[0]]],
    alt: [[...base, top.a, top.b, off[0], off[1]], [...base, off[0], off[1]]], off: [[...base, off[0], off[1]], [...base, off[0], off[1]]] };
  for (const [kind, [have, sel]] of Object.entries(copies)){
    if (have.some(x => !x)) continue;
    engineMode = 'legacy';
    const lr = ctx.rateItem(h, new Set(have), x => nameOf(x), wl, 'all');
    if (lr.verdict === 'god' && !lr.full.some(e => e.p.length === 0 || e.p.length >= 4 || e.p.filter(x => /trait/i.test(typeOf(x))).length >= 2)) lr.verdict = 'close';
    engineMode = 'v2';
    const item = { id: h + kind, hash: h, name: meta.weapons[h], type: meta.types[h], tier: 5, gearTier: 5, have: new Set(have), sel: new Set(sel), copies: 2, loadout: false };
    const r = W.evaluate(item, C);
    const only = W.evaluate(Object.assign({}, item, { id: item.id + 'only', copies: 1 }), C);   // the same roll as your only copy
    results.push(r);
    rows.push({ h, name: meta.weapons[h], type: meta.types[h], kind, legacy: LEG[lr.verdict] || lr.verdict, v: r.verdict, god: r.god || '', conf: r.confidence, best: Math.max(r.pve ? r.pve.score : -1, r.pvp ? r.pvp.score : -1),
      pve: r.pve && r.pve.grade, pvp: r.pvp && r.pvp.grade, covPve: pve, covPvp: pvp, acts: Object.values(r.activities).filter(a => a.score != null && a.score >= W.T.keep).length, cl: r.cleanup, clOnly: only.cleanup, bestFor: r.bestFor,
      support: (r.activities[r.bestId || ''] || {}).support || 0, named: NAMED.includes(meta.weapons[h].replace(/\s*\(.*\)$/, '')) });
  }
}
const by = k => rows.filter(r => r.kind === k), pct = (a, f) => a.length ? Math.round(100 * a.filter(f).length / a.length) + '%' : '-';
const weapons = new Set(rows.map(r => r.h)).size;
const fpGod = rows.filter(r => (r.kind === 'off' || r.kind === 'swap') && r.v === 'god');
const fnGod = by('curated').filter(r => r.v !== 'god' && r.v !== 'keep');
const badTrash = rows.filter(r => r.kind !== 'off' && r.v === 'trash');
const badClean = rows.filter(r => r.kind !== 'off' && r.cl === 'candidate').concat(rows.filter(r => r.clOnly === 'candidate'));
const noActs = by('curated').filter(r => !r.acts);
const legacyDiff = rows.filter(r => r.legacy !== r.v);
const disagree = by('curated').filter(r => r.v !== 'god');

// speed: large inventories
const big = []; const hs = [...new Set(rows.map(r => r.h))];
for (let n = 0; n < 1500; n++){ const r0 = rows[n % rows.length]; big.push({ id: 'P' + n, hash: r0.h, name: r0.name, type: r0.type, tier: 5, gearTier: 1 + n % 5, have: new Set(), sel: new Set(), copies: 2, loadout: n % 3 ? false : null }); }
for (const it of big){ const c = rows.find(r => r.h === it.hash); }
W.clearCache();
const pick2 = h => { const prep = E.prepare(h, wl, nameOf, typeOf); const br = E.bestRolls(prep, prep.recs, Object.assign({ id: 'pve' }, E.PROFILES.pve), null, 1).rolls[0]; return br ? [br.a, br.b].filter(Boolean) : []; };
const tops = Object.fromEntries(hs.map(h => [h, pick2(h)]));
for (const it of big){ it.have = new Set(tops[it.hash]); it.sel = new Set(tops[it.hash]); }
let t0 = Date.now(); const evs = big.map(it => W.evaluate(it, C)); const evalMs = Date.now() - t0;
t0 = Date.now(); big.forEach(it => W.evaluate(it, C)); const cachedMs = Date.now() - t0;
const recs = evs.map((e, i) => Object.assign(V.fromItem(Object.assign({}, big[i], { ev: e, active: [] })), {}));
t0 = Date.now(); const cnt = V.counts(recs, {}, ''); const countMs = Date.now() - t0;
t0 = Date.now(); const s1 = V.apply(recs, {}, 'trash t5'); const s2 = V.apply(recs, { verdict: new Set(['god', 'keep']), lock: new Set(['unlocked']) }, 'pve'); const searchMs = Date.now() - t0;

const md = ['# Task 02D benchmark: legacy engine vs unified evaluation', '',
  'Generated ' + new Date().toISOString().slice(0, 10) + ' from the live public lists (Community / voltron, Aegis Endgame PvE, Monument PvE and PvP). ' + W.VERSION + ', ' + W.WEIGHTS_VERSION + ', engine ' + E.VERSION + '. Parsing the four lists: ' + parseMs + ' ms.',
  '**' + weapons + ' weapons** across ' + new Set(rows.map(r => r.type)).size + ' weapon types, ' + rows.length + ' synthetic copies (curated top roll, one trait swapped off the list, curated roll owned but not selected, both traits off the list). Named weapons found: ' + rows.filter(r => r.named).map(r => r.name).filter((x, i, a) => a.indexOf(x) === i).join(', ') + '.',
  missing.length ? 'Not in the current lists by name (or exotic with fixed perks, not scored as a roll): ' + missing.join(', ') + '.' : '',
  'Perk names come from the lists\' comments (no API key), so mechanics and stats are partly unavailable here; in the app every perk is named from the manifest. Copies are synthetic, not a real inventory.', '',
  '## Results', '', '| Copy | n | Legacy god | Unified GOD | Unified KEEP | CLOSE | REVIEW | TRASH | Cleanup candidates |', '|---|---|---|---|---|---|---|---|---|',
  ...['curated', 'swap', 'alt', 'off'].map(k => { const a = by(k); return '| ' + k + ' | ' + a.length + ' | ' + pct(a, r => r.legacy === 'god') + ' | ' + pct(a, r => r.v === 'god') + ' | ' + pct(a, r => r.v === 'keep') + ' | ' + pct(a, r => r.v === 'close') + ' | ' + pct(a, r => r.v === 'review') + ' | ' + pct(a, r => r.v === 'trash') + ' | ' + pct(a, r => r.cl === 'candidate') + ' |'; }), '',
  '## Findings', '',
  '- False positive god rolls (an off-list or one-trait copy rated GOD): **' + fpGod.length + '**' + (fpGod.length ? ' (' + fpGod.slice(0, 5).map(r => r.name + ' ' + r.kind).join(', ') + ')' : '') + '.',
  '- False negative god rolls (the most backed curated roll rated below KEEP): **' + fnGod.length + '**' + (fnGod.length ? ' (' + fnGod.slice(0, 5).map(r => r.name + ' ' + r.v).join(', ') + ')' : '') + '.',
  '- Curated roll not rated GOD (disagrees with the curators): **' + disagree.length + '** of ' + by('curated').length + (disagree.length ? ': ' + disagree.slice(0, 8).map(r => r.name + ' ' + r.v + ' (' + r.support + ' backing)').join(', ') : '') + '. KEEP here means one of several curators picks it.',
  '- Incorrect Trash (a curated, one-trait or owned-curated copy rated TRASH): **' + badTrash.length + '**' + (badTrash.length ? ' (' + badTrash.slice(0, 5).map(r => r.name + ' ' + r.kind).join(', ') + ')' : '') + '.',
  '- Incorrect cleanup candidates (a non off-list copy, or any only copy): **' + badClean.length + '**.',
  '- Curated rolls with no activity at 70+ (missing activity recommendation): **' + noActs.length + '**' + (noActs.length ? ' (' + noActs.slice(0, 5).map(r => r.name).join(', ') + ')' : '') + '.',
  '- Invalid perk combinations: not measurable here (no perk pools without the manifest). In the app the detail view validates against the real pool and drops impossible picks (`validate`).',
  '- Legacy vs unified disagree on ' + legacyDiff.length + ' of ' + rows.length + ' copies:', '', '| Legacy → unified | Copies | Copy kinds |', '|---|---|---|',
  ...Object.entries(legacyDiff.reduce((m, r) => { const k = r.legacy + ' → ' + r.v; (m[k] = m[k] || []).push(r.kind); return m; }, {})).sort((a, b) => b[1].length - a[1].length)
    .map(([k, ks]) => '| ' + k + ' | ' + ks.length + ' | ' + Object.entries(ks.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {})).map(([x, n]) => x + ' ' + n).join(', ') + ' |'), '',
  'Off-list copies: no cleanup candidates in this data because confidence is lowered when mechanics and stats are unavailable (bench limitation); the app has both, so expect some there. That is the conservative direction: Trash stays a manual review.', '',
  '## Speed (1500 owned copies)', '',
  '- Evaluate 1500 copies: ' + evalMs + ' ms (' + (evalMs / 1500).toFixed(2) + ' ms each); again from the cache: ' + cachedMs + ' ms.',
  '- Facet counts over 1500 records (every chip): ' + countMs + ' ms. Search "trash t5" plus a combined filter: ' + searchMs + ' ms (' + s1.length + ' and ' + s2.length + ' results).',
  '- Total counted: ' + Object.values(cnt.verdict).reduce((a, b) => a + b, 0) + ' of 1500.', '',
  '## All copies', '', '| Weapon | Type | Copy | Legacy | Unified | Best for | Best score | PvE | PvP | Conf | Backing |', '|---|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map(r => '| ' + r.name + ' | ' + r.type + ' | ' + r.kind + ' | ' + r.legacy + ' | ' + r.v + (r.god ? ' (' + r.god + ')' : '') + ' | ' + (r.bestFor || '') + ' | ' + r.best + ' | ' + (r.pve || '–') + ' | ' + (r.pvp || '–') + ' | ' + r.conf + ' | ' + r.support + ' |')];
fs.writeFileSync(path.join(__dirname, 'benchmark.md'), md.join('\n') + '\n');
console.log(md.slice(0, 26).join('\n'));
