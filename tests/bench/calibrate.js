// Calibration of the unified evaluation (weaponeval.js) on the real lists. Not part of CI (needs the downloaded lists).
//   python tests/bench/prepare.py   then   node tests/bench/calibrate.js
// Writes tests/bench/calibration.md (aggregate numbers only, public lists, no inventory data).
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..', '..'), DATA = path.join(__dirname, 'data');
const store = {};
const ctx = { console, addEventListener: () => {}, sessionStorage: { getItem: () => null, setItem: () => {} },
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } } };
ctx.window = ctx; vm.createContext(ctx);
for (const f of ['rating.js', 'rollengine.js', 'weaponeval.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx);
const idx = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
vm.runInContext(idx.slice(idx.indexOf('const WILDCARD'), idx.indexOf('/* ===================== APP')) + '\nthis.parseWishlist = parseWishlist;', ctx);
const E = ctx.RollEngine, W = ctx.WeaponEval;
const meta = JSON.parse(fs.readFileSync(path.join(DATA, 'names.json'), 'utf8'));
const nameOf = h => { const p = meta.perks[h]; return p ? (p[0] || 'Perk ' + h) : ''; };
const typeOf = h => { const p = meta.perks[h]; if (p) return p[1]; return meta.types[h] || ''; };
const N = E.norm;
const LISTS = [['voltron', 'Community', ''], ['aegis', 'Aegis', 'pve'], ['gigpve', 'Monument PvE', 'pve'], ['gigpvp', 'Monument PvP', 'pvp']];
let wl = null;
LISTS.forEach(([f, name, mode], i) => { wl = ctx.parseWishlist(fs.readFileSync(path.join(DATA, f + '.txt'), 'utf8'), wl, i, mode, name); });
wl.sources = LISTS.map(l => l[1]);
const C = { wl, nameOf, typeOf, siblings: () => [], freshAt: Date.now() };
const GLOBAL_TRAITS = [...new Set(Object.entries(meta.perks).filter(([, p]) => p[1] === 'Trait' && p[0]).map(([h]) => N(nameOf(h))))];
const LIMIT = +(process.env.LIMIT || 900);

// sample: every weapon with a known type, most covered first per type, up to LIMIT
const byType = {};
for (const h of wl.good.keys()){ const t = meta.types[h]; if (!t || !meta.weapons[h]) continue; (byType[t] = byType[t] || []).push(h); }
const sample = [];
for (const t of Object.keys(byType).sort()){
  const ranked = byType[t].map(h => { const p = E.prepare(h, wl, nameOf, typeOf); return [h, p ? new Set(p.recs.map(r => r.cur)).size : 0]; }).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
  sample.push(...ranked.slice(0, Math.ceil(LIMIT / Object.keys(byType).length)).map(x => x[0]));
}
const rows = [];
const cov = (prep, m) => new Set(prep.recs.filter(r => r.mode === m || r.mode === 'both' || (!r.mode && !prep.tagged)).map(r => r.cur)).size;
function copiesFor(h){
  const prep = E.prepare(h, wl, nameOf, typeOf); if (!prep || !prep.recs.length) return null;
  const pve = cov(prep, 'pve'), pvp = cov(prep, 'pvp');
  const mode = pve >= pvp ? 'pve' : 'pvp';
  const br = E.bestRolls(prep, prep.recs, Object.assign({ id: mode }, E.PROFILES[mode]), null, 3).rolls;
  if (!br.length || !br[0].b) return null;
  const top = br[0];
  const wt = new Set(); for (const r of prep.recs) for (const c of ['t1', 't2', 'tx']) for (const x of (r.cols[c] || [])) wt.add(x);
  // two traits no curator lists for this weapon, picked per weapon (seeded by its hash) so the off-list copies cover many perks
  const pool = GLOBAL_TRAITS.filter(x => !wt.has(x)), sd = h % 9973;
  const off = pool.length > 2 ? [pool[sd % pool.length], pool[(sd * 7 + 3) % pool.length]] : pool;
  if (off[0] === off[1]) off[1] = pool[(sd + 1) % pool.length];
  const base = ['b', 'm'].map(c => (top.cols[c] || [])[0]).filter(Boolean).map(o => o.k);
  return { prep, pve, pvp, mode, top, sets: {
    curated: { have: [...base, top.a, top.b], sel: [...base, top.a, top.b] },
    swap: { have: [...base, top.a, off[0]], sel: [...base, top.a, off[0]] },
    off: { have: [...base, off[0], off[1]], sel: [...base, off[0], off[1]] },
    alt: { have: [...base, top.a, top.b, off[0], off[1]], sel: [...base, off[0], off[1]] } } };
}
function run(label){
  const out = [];
  for (const h of sample){
    const c = copiesFor(h); if (!c) continue;
    for (const [kind, s] of Object.entries(c.sets)){
      if (s.have.some(x => !x)) continue;
      const r = W.evaluate({ id: h + kind, hash: h, name: meta.weapons[h], type: meta.types[h], tier: 5, gearTier: 4, have: new Set(s.have), sel: new Set(s.sel), copies: 2 }, C);
      const best = Math.max(r.pve ? r.pve.score : -1, r.pvp ? r.pvp.score : -1);
      out.push({ h, kind, type: meta.types[h], verdict: r.verdict, god: r.god, basis: r.godBasis || '', best, pve: r.pve && r.pve.score, pvp: r.pvp && r.pvp.score, conf: r.confidence, rec: r.recType,
        covPve: c.pve, covPvp: c.pvp, only: c.pve && !c.pvp ? 'pve' : c.pvp && !c.pve ? 'pvp' : 'both', support: (r.activities[r.bestId || ''] || {}).support || 0, single: r.reasons.some(x => /one curator|only curator/.test(x)) });
    }
  }
  return out;
}
const pct = (a, p) => { const s = a.filter(x => x != null && x >= 0).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : '-'; };
const rate = (a, f) => a.length ? Math.round(100 * a.filter(f).length / a.length) + '%' : '-';
function table(rs){
  const kinds = ['curated', 'swap', 'alt', 'off'];
  const L = ['| Copy | n | p10 | p25 | median | p75 | p90 | GOD | KEEP | CLOSE | REVIEW | TRASH | N/R |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const k of kinds){ const a = rs.filter(r => r.kind === k), s = a.map(r => r.best);
    L.push('| ' + k + ' | ' + a.length + ' | ' + [0.1, 0.25, 0.5, 0.75, 0.9].map(p => pct(s, p)).join(' | ') + ' | ' + ['god', 'keep', 'close', 'review', 'trash', 'notrated'].map(v => rate(a, r => r.verdict === v)).join(' | ') + ' |'); }
  return L;
}
const t0 = Date.now();
const base = run('current');
const ms = Date.now() - t0;
// variant: a complete single-curator roll is GOD when that curator is the only one covering the weapon in that mode
const md = ['# Unified evaluation calibration', '', 'Generated ' + new Date().toISOString().slice(0, 10) + ' from the live public lists (Community / voltron, Aegis Endgame PvE, Monument PvE and PvP), ' + W.VERSION + ', ' + W.WEIGHTS_VERSION + '. ' +
  new Set(base.map(r => r.h)).size + ' weapons across ' + new Set(base.map(r => r.type)).size + ' weapon types, ' + base.length + ' synthetic copies, ' + (ms / base.length).toFixed(1) + ' ms per evaluation.',
  'Perk names come from the lists\' own comments (' + Object.values(meta.perks).filter(p => p[0]).length + ' of ' + Object.keys(meta.perks).length + ' perks named), so unnamed perks get no mechanics tags here and no instance stats exist: synergy, activation and stats dimensions are partly unavailable, which lowers confidence. In the app every perk is named from the Bungie manifest.', '',
  'Copies per weapon: **curated** = the most backed complete roll selected; **swap** = one trait replaced by a trait no curator lists for the weapon; **alt** = the curated traits owned but off-list traits selected; **off** = both traits off-list. Scores are the best activity score (0..100).', '',
  '## All weapons', '', ...table(base), ''];
const cov1 = base.filter(r => r.kind === 'curated');
md.push('## Curator coverage', '', '- Curated rolls whose best activity has 1 curator backing the pair: ' + rate(cov1, r => r.support === 1) + '; 2: ' + rate(cov1, r => r.support === 2) + '; 3+: ' + rate(cov1, r => r.support >= 3) + '.',
  '- Weapons covered by exactly one curator in their main mode: ' + rate(cov1, r => (r.covPve >= r.covPvp ? r.covPve : r.covPvp) === 1) + '.', '');
for (const [lab, f] of [['PvE-only coverage', r => r.only === 'pve'], ['PvP-only coverage', r => r.only === 'pvp'], ['PvE and PvP coverage', r => r.only === 'both']]){
  const a = base.filter(f); if (!a.length) continue; md.push('## ' + lab + ' (' + new Set(a.map(r => r.h)).size + ' weapons)', '', ...table(a), '');
}
md.push('## By weapon type (curated / off-list)', '', '| Type | Weapons | Curated median | Curated GOD+KEEP | Off median | Off TRASH | Off REVIEW |', '|---|---|---|---|---|---|---|');
for (const t of [...new Set(base.map(r => r.type))].sort()){
  const a = base.filter(r => r.type === t), cu = a.filter(r => r.kind === 'curated'), of = a.filter(r => r.kind === 'off');
  md.push('| ' + t + ' | ' + new Set(a.map(r => r.h)).size + ' | ' + pct(cu.map(r => r.best), 0.5) + ' | ' + rate(cu, r => r.verdict === 'god' || r.verdict === 'keep') + ' | ' + pct(of.map(r => r.best), 0.5) + ' | ' + rate(of, r => r.verdict === 'trash') + ' | ' + rate(of, r => r.verdict === 'review') + ' |');
}
md.push('', '## Checks', '',
  '- Off-list rolls rated GOD: ' + rate(base.filter(r => r.kind === 'off'), r => r.verdict === 'god') + ' (must be 0).',
  '- Alt copies (curated roll owned, not selected) rated GOD achievable or KEEP: ' + rate(base.filter(r => r.kind === 'alt'), r => (r.verdict === 'god' && r.god === 'achievable') || r.verdict === 'keep') + '.',
  '- Curated rolls rated TRASH: ' + rate(cov1, r => r.verdict === 'trash') + ' (must be 0).',
  '- Curated rolls rated GOD through the only curator who rated the weapon (low confidence): ' + rate(cov1, r => r.basis === 'sole') + '. Under a strict two-curator rule these would be KEEP; when two or more curators rated the weapon and only one picks the roll it stays KEEP (' + rate(cov1, r => r.verdict === 'keep') + ').',
  '- PvP-only weapons with an off-list roll rated TRASH: ' + rate(base.filter(r => r.only === 'pvp' && r.kind === 'off'), r => r.verdict === 'trash') + '; PvE-only: ' + rate(base.filter(r => r.only === 'pve' && r.kind === 'off'), r => r.verdict === 'trash') + '.');
fs.writeFileSync(path.join(__dirname, 'calibration.md'), md.join('\n') + '\n');
console.log(md.join('\n'));
