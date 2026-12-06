/* Unified weapon evaluation (Task 02B). Loaded in <head> on every page, after rollengine.js.

   One authoritative result per OWNED WEAPON INSTANCE (or per weapon definition for the public lookup). Every page
   that shows the same instance reads the same result: the Weapons page computes it (it holds the god roll lists) and
   saves a compact copy in verdicts:weapons by instance id; other pages read that copy (WeaponEval.saved).

   It builds on Roll engine v2 (rollengine.js: curator consensus, activity profiles, mechanics tags, synergy rules,
   perk pool validation) and adds:
   - six verdicts with one meaning everywhere: god, keep, close, review, trash, notrated (VERDICTS)
   - separate PvE and PvP grades, plus every activity profile
   - selected roll vs best roll this copy can select vs best roll the weapon can have, with the exact sockets and plugs
     to select (for PR 3; nothing here changes perks)
   - weighted, versioned dimensions (WEIGHTS): curator consensus, perk synergy, effective stats or damage and ammo
     efficiency, activation reliability, personal preference. A dimension without data is left out and its weight
     spread over the others (never filled in, never a penalty), confidence goes down, and the result says which
     dimensions were missing
   - weapon stat intelligence (STAT_PRIORITY by weapon type and activity) on the stats Bungie reports for this copy
     (base + selected perks + masterwork + mods). Conditional perk buffs are never treated as always on; no TTK or DPS
     numbers are computed (no verified formulas in the authorized data)
   - weapon meta standing (Aegis tier, curator coverage, item tier) reported apart from roll quality and never added
     to the roll score
   - recommendation type and confidence with reasons
   - inventory protection kept apart from roll quality, and a stricter Cleanup candidate (always manual)
   - duplicate comparison by exact weapon hash (variants never mixed)
   - personal preferences per account (rollPrefs, put away per owner like every account key)
   - a cache keyed by everything the result depends on

   Nothing here changes the inventory. A Trash verdict never authorizes dismantling. */
(function(){
  const VERSION = 'eval-1.1.0', WEIGHTS_VERSION = 'weights-2026.11.1', STATS_VERSION = 'stats-2026.11.1';
  const RE = () => window.RollEngine;

  /* ===================== verdicts ===================== */
  const VERDICTS = {
    god:      { label: 'GOD ROLL',   short: 'GOD',    cls: 'v-god',    rank: 0, text: 'God roll' },
    keep:     { label: 'KEEP',       short: 'KEEP',   cls: 'v-keep',   rank: 1, text: 'Keep' },
    close:    { label: 'CLOSE ROLL', short: 'CLOSE',  cls: 'v-close',  rank: 2, text: 'Close roll' },
    review:   { label: 'REVIEW',     short: 'REVIEW', cls: 'v-review', rank: 3, text: 'Review' },
    trash:    { label: 'TRASH',      short: 'TRASH',  cls: 'v-trash',  rank: 4, text: 'Trash' },
    notrated: { label: 'NOT RATED',  short: 'N/R',    cls: 'v-none',   rank: 5, text: 'Not rated' }
  };
  // thresholds (WEIGHTS_VERSION): scores are 0..100
  // calibrated on the real lists (tests/bench/calibrate.js, tests/bench/calibration.md)
  const T = { keep: 70, keepCons: 0.6, close: 55, closeCons: 0.3, trash: 45, trashCurators: 2, cleanupCurators: 3, altViable: 55, niche: 70, traitless: 0.3, oneTrait: 0.5 };
  const grade = s => s == null ? '' : s >= 88 ? 'S' : s >= 75 ? 'A' : s >= 60 ? 'B' : s >= 45 ? 'C' : s >= 30 ? 'D' : 'F';

  /* ===================== weights (versioned) =====================
     Starting calibration targets from the brief. The v2 engine score (45% column match, 30% curator agreement,
     25% mechanics) is kept as RollEngine's own number; this is the unified score built from separate dimensions. */
  const WEIGHTS = {
    pvp: { consensus: 0.25, synergy: 0.25, stats: 0.25, activation: 0.15, prefs: 0.10 },
    pve: { consensus: 0.25, synergy: 0.30, efficiency: 0.25, activation: 0.10, prefs: 0.10 }
  };
  const DIM_LABEL = { consensus: 'curator consensus', synergy: 'perk synergy', stats: 'effective weapon stats', efficiency: 'damage and ammo efficiency',
    activation: 'activation reliability', prefs: 'personal preference' };

  /* ===================== weapon stats =====================
     Bungie stat hashes (DestinyStatDefinition). Values come from the instance (component 304): base + selected perks
     + masterwork + mods, i.e. the copy as it is configured now. */
  const STAT = { impact: 4043523819, range: 1240592695, stability: 155624089, handling: 943549884, reload: 4188031367, aim: 1345609583,
    zoom: 3555269338, recoil: 2715839340, magazine: 3871231066, rpm: 4284893193, charge: 2961396640, draw: 447667954,
    blast: 3614673599, velocity: 2523465841, airborne: 2714457168 };
  const STAT_NAME = Object.fromEntries(Object.entries(STAT).map(([k, v]) => [v, k]));
  // what matters per weapon type and mode (weights sum to 1). Only 0..100 bar stats are scored; RPM, magazine,
  // charge and draw time define the archetype, they are not "higher is better".
  const STAT_PRIORITY = {
    pvp: [
      [/hand cannon/i, { range: .35, stability: .2, handling: .2, aim: .15, reload: .1 }],
      [/pulse rifle/i, { range: .3, stability: .25, handling: .15, aim: .15, reload: .1, recoil: .05 }],
      [/auto rifle/i, { stability: .3, range: .25, handling: .15, aim: .15, reload: .15 }],
      [/scout rifle/i, { range: .3, stability: .2, handling: .2, aim: .15, zoom: .15 }],
      [/sniper rifle/i, { handling: .35, aim: .25, zoom: .15, reload: .15, stability: .1 }],
      [/shotgun/i, { range: .35, handling: .35, reload: .15, stability: .15 }],
      [/fusion rifle/i, { range: .35, stability: .25, handling: .2, reload: .2 }],
      [/submachine gun/i, { range: .3, stability: .25, handling: .2, aim: .15, reload: .1 }],
      [/sidearm/i, { range: .3, handling: .25, stability: .2, aim: .15, reload: .1 }],
      [/combat bow/i, { stability: .25, handling: .3, aim: .2, reload: .25 }],
      [/glaive|sword/i, { handling: .5, reload: .25, stability: .25 }],
      [/./, { range: .25, stability: .25, handling: .25, aim: .15, reload: .1 }]
    ],
    pve: [
      [/rocket launcher/i, { blast: .4, reload: .3, velocity: .2, handling: .1 }],
      [/grenade launcher/i, { blast: .4, reload: .3, velocity: .2, handling: .1 }],
      [/linear fusion/i, { reload: .35, handling: .25, stability: .2, aim: .2 }],
      [/machine gun/i, { reload: .35, stability: .3, range: .2, handling: .15 }],
      [/sniper rifle/i, { reload: .4, handling: .3, stability: .15, aim: .15 }],
      [/glaive|sword/i, { reload: .4, handling: .4, stability: .2 }],
      [/./, { reload: .4, range: .2, stability: .2, handling: .2 }]
    ]
  };
  function statScore(stats, wtype, mode){
    if (!stats) return null;
    const pri = (STAT_PRIORITY[mode].find(([re]) => re.test(wtype || '')) || [])[1];
    let w = 0, s = 0; const used = [];
    for (const [k, wt] of Object.entries(pri || {})){
      const v = stats[STAT[k]]; if (typeof v !== 'number') continue;
      w += wt; s += wt * Math.max(0, Math.min(100, v)); used.push(k);
    }
    return used.length >= 2 && w >= 0.5 ? { s: s / w / 100, used } : null;   // too few of the stats that matter: unavailable
  }

  /* ===================== dimensions for one trait pair ===================== */
  const EFF = { dmg: 1, ammo: 0.8, auto: 0.9, rld: 0.7 };
  function pairDims(a, b, prof, wtype){
    const E = RE(), A = E.MECH[a], B = E.MECH[b || a];
    const out = {};
    if (A || B){
      const ms = E.mechScore(a, b || a, prof, wtype);
      out.synergy = { s: ms.s, why: ms.why, unknown: ms.unknown, partial: !!ms.unknown.length };
      const rel = [A, B].filter(Boolean).map(m => E.reliability(m.a, prof, wtype) * (m.t ? 0.9 : 1));
      out.activation = { s: rel.reduce((x, y) => x + y, 0) / rel.length, partial: rel.length < 2 };
      if (prof.mode === 'pve'){
        const eff = [A, B].filter(Boolean).map(m => { let v = 0; for (const e of m.e) v = Math.max(v, EFF[e] || 0); return v * E.reliability(m.a, prof, wtype); });
        out.efficiency = { s: eff.reduce((x, y) => x + y, 0) / eff.length, partial: eff.length < 2, src: 'perk effects' };
      }
    }
    return out;
  }

  // traits on this roll the mechanics model knows; for a set with several options per column, the best known pair
  function ownPair(set, prof, wtype){
    const E = RE(), ks = [...(set || [])].filter(k => E.MECH[k]);
    if (!ks.length) return null;
    if (ks.length === 1) return [ks[0], ''];
    let best = null, bs = -1;
    for (let i = 0; i < ks.length && i < 8; i++) for (let j = i + 1; j < ks.length && j < 8; j++){ const m = E.mechScore(ks[i], ks[j], prof, wtype).s; if (m > bs){ bs = m; best = [ks[i], ks[j]]; } }
    return best;
  }

  /* ===================== preferences (per account) =====================
     localStorage rollPrefs = { fav: {instanceId:1}, protect: {instanceId:1}, override: {instanceId: verdict},
     activities: [profile ids] }. It is an account key (core.js ACCOUNT_KEYS), so it is put away per Destiny account.
     Preferences change what is shown first and what is protected, never global roll quality. */
  function prefs(){ try { return Object.assign({ fav: {}, protect: {}, override: {}, activities: [] }, JSON.parse(localStorage.getItem('rollPrefs') || '{}')); } catch { return { fav: {}, protect: {}, override: {}, activities: [] }; } }
  function setPref(kind, id, v){
    const p = prefs();
    if (kind === 'activities') p.activities = Array.isArray(v) ? v : [];
    else if (v == null || v === false) delete p[kind][id]; else p[kind][id] = v;
    try { localStorage.setItem('rollPrefs', JSON.stringify(p)); } catch {}
    cache.clear();
    return p;
  }

  /* ===================== cache =====================
     Key = instance (or hash), every perk it can select, the selected perks, its stats, its protection facts, the
     preferences for it, engine / mechanics / rules / weights versions and the god roll data set. Any change gives a
     new key, so a stale result can't be served; the map is bounded. */
  const cache = new Map(), CACHE_MAX = 3000;
  const dataIds = new WeakMap(); let dataN = 0;
  const dataSig = wl => { if (!wl) return 'none'; if (!dataIds.has(wl)) dataIds.set(wl, ++dataN); return 'wl' + dataIds.get(wl) + ':' + ((RE().intel() || {}).version || ''); };
  const setSig = s => s ? [...s].sort().join(',') : '-';
  function cacheKey(item, ctx){
    const p = prefs(), id = item.id || '';
    return [VERSION, WEIGHTS_VERSION, STATS_VERSION, RE().VERSION, RE().MECH_VERSION, RE().RULES_VERSION, dataSig(ctx.wl), (ctx.profiles || []).join('+'),
      id || 'h' + item.hash, item.hash, setSig(item.have), setSig(item.sel), item.stats ? JSON.stringify(item.stats) : '-',
      [item.locked, item.equipped, item.crafted, item.adept, item.mine, item.copies, item.tags, item.tier, item.gearTier, item.loadout, item.build, item.element, item.enh].join('|'),
      id ? [p.fav[id] ? 1 : 0, p.protect[id] ? 1 : 0, p.override[id] || ''].join('') : '', (p.activities || []).join('+'), ctx.fresh || '',
      ctx.pool ? Object.keys(ctx.pool).sort().map(k => k + ':' + setSig(ctx.pool[k])).join(';') : 'nopool'].join('~');
  }

  /* ===================== evaluate =====================
     item: { id?, hash, name, type, tier, gearTier, have: Set, sel: Set|null, stats?: {statHash: value}, plugAt?: {norm:
     {socketIndex, plugItemHash}}, locked, equipped, crafted, adept, mine, tags, copies, loadout? }
     ctx:  RollEngine context { wl, nameOf, typeOf, pool?, siblings?, label?, fresh?, freshAt? } */
  function evaluate(item, ctx){
    const key = cacheKey(item, ctx);
    if (cache.has(key)){ const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
    const res = compute(item, ctx);
    cache.set(key, res); if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return res;
  }
  function compute(item, ctx){
    const E = RE();
    const typeOf = ctx.typeOf, wtype = item.type || '';
    const r = E.rate(Object.assign({}, item, { sel: item.sel || null }), ctx);
    const prep = E.prepare(r.borrowed || item.hash, ctx.wl, ctx.nameOf, typeOf);
    const lab = k => (prep && prep.label[k]) || (ctx.label ? ctx.label(k) : k);
    const P = prefs(), id = item.id || '';
    // perks no curator listed have no label: name them from this copy's own plugs
    const labOwn = k => { const l = lab(k); if (l !== k) return l; const at = (item.plugAt || {})[k]; const n = at && ctx.nameOf ? ctx.nameOf(at.plugItemHash) : ''; return n ? n.replace(/^Enhanced\s+/i, '') : k; };
    const out = {
      v: VERSION, engine: r.engine, mech: r.mech, rules: r.rules, weights: WEIGHTS_VERSION, stats: STATS_VERSION,
      sandbox: (E.intel() || {}).version || '', data: { lists: (ctx.wl && ctx.wl.sources) || [], fresh: ctx.fresh || '', at: ctx.freshAt || 0 },
      id, hash: item.hash, name: item.name || '', type: wtype, borrowed: r.borrowed || '',
      element: item.element || '', enhanced: !!item.enh, crafted: !!item.crafted, adept: !!item.adept, copies: item.copies || 1,
      exotic: item.tier === 6, verdict: 'notrated', god: null, pve: null, pvp: null, activities: {}, bestFor: '',
      selected: null, achievable: null, theoretical: null, alternatives: [], missing: [], upgrade: [], changes: [],
      meta: { aegis: (r.standing || {}).aegis || '', pveCurators: (r.standing || {}).pveCurators || 0, pvpCurators: (r.standing || {}).pvpCurators || 0, itemTier: item.gearTier || 0 },
      recType: 'insufficient', confidence: 'none', confWhy: [], unavailable: [], reasons: [], protection: { status: 'none', why: [] }, cleanup: 'no',
      personal: { fav: !!P.fav[id], protect: !!P.protect[id], override: P.override[id] || '', mine: !!item.mine }, provisional: r.provisional || null, changed: r.changed || null
    };
    if (out.exotic){
      out.reasons.push('Exotic: perks are fixed, so there is no individual roll to grade.');
      protection(out, item, r); return out;
    }
    // ---- per activity: unified score from dimensions, for the selected roll and the best selectable roll ----
    const ids = Object.keys(r.profiles);
    const sd = { pve: statScore(item.stats, wtype, 'pve'), pvp: statScore(item.stats, wtype, 'pvp') };
    const missingDims = new Set();
    for (const pid of ids){
      const p = r.profiles[pid], prof = Object.assign({ id: pid }, E.PROFILES[pid]);
      const W = WEIGHTS[prof.mode];
      const score = run => {
        if (!run) return null;
        const d = {};
        // a recommendation with no traits (barrel / magazine only, or the whole weapon) says the weapon is good, not this
        // roll: it counts at 30% (calibration on the real lists, see tests/bench/calibration.md)
        const traitRec = !!(run.rec && (run.rec.cols.t1 || run.rec.cols.t2 || run.rec.cols.tx));
        if (p.curators) d.consensus = { s: 0.6 * run.colFrac * (traitRec ? 1 : T.traitless) + 0.4 * Math.min(1, run.support / Math.min(3, p.curators)), traitRec };
        // the pair to judge mechanically: the curated pair this roll makes, else the roll's own traits (mechanically
        // evaluated: not a curator pick)
        const pr = run.pair ? [run.pair.a, run.pair.b] : ownPair(run === p.sel ? item.sel : item.have, prof, wtype);
        if (pr && pr[0]) Object.assign(d, pairDims(pr[0], pr[1], prof, wtype));
        if (!run.pair && pr && pr[0]) d.own = pr;
        if (prof.mode === 'pvp' && sd.pvp) d.stats = { s: sd.pvp.s, used: sd.pvp.used };
        if (prof.mode === 'pve' && sd.pve){ const st = { s: sd.pve.s, used: sd.pve.used }; d.efficiency = d.efficiency ? { s: 0.6 * d.efficiency.s + 0.4 * st.s, src: 'perk effects and stats', used: st.used } : Object.assign(st, { src: 'stats' }); }
        if (item.mine) d.prefs = { s: 1, src: 'your saved god roll' };
        let w = 0, s = 0; const miss = [];
        for (const k in W){ if (d[k]){ w += W[k]; s += W[k] * d[k].s; } else miss.push(k); }
        return { score: w ? Math.round(100 * s / w) : null, dims: d, miss, wAvail: Math.round(w * 100) / 100 };
      };
      const sel = p.sel ? score(p.sel) : null;
      // the best this copy can select is never below what it has selected now
      // pick = the curated best roll's own score, kept apart so explanations never compare the selected roll with itself
      const pick = score(p.best);
      let ach = pick; if (sel && sel.score != null && (!ach || ach.score == null || sel.score > ach.score)) ach = sel;
      if (ach) ach.miss.forEach(k => { if (k !== 'prefs') missingDims.add(k); });
      out.activities[pid] = { label: p.label, mode: p.mode, score: ach && ach.score, selected: sel ? sel.score : null, pick: pick ? pick.score : null, selOwn: sel && sel.dims.own ? sel.dims.own.map(labOwn) : null, v2sel: p.selected, conf: p.conf, curators: p.curators, support: p.best.support,
        fallback: p.fallback, v2: p.score, dims: ach ? ach.dims : {}, miss: ach ? ach.miss : [], full: fullMatch(p.best), fullSel: fullMatch(p.sel),
        colFrac: p.best.colFrac, colMiss: p.best.miss || [], recCols: p.best.rec ? Object.keys(p.best.rec.cols) : [],
        pair: p.best.pair ? [p.best.pair.a, p.best.pair.b].filter(Boolean) : [], selPair: p.sel && p.sel.pair ? [p.sel.pair.a, p.sel.pair.b].filter(Boolean) : [] };
    }
    out.unavailable = [...missingDims].map(k => DIM_LABEL[k]);
    // ---- per mode: best activity of that mode ----
    for (const m of ['pve', 'pvp']){
      const acts = Object.entries(out.activities).filter(([, a]) => a.mode === m && a.score != null).sort((x, y) => y[1].score - x[1].score);
      if (!acts.length) continue;
      const [pid, a] = acts[0];
      out[m] = { score: a.score, selected: a.selected, grade: grade(a.score), selGrade: grade(a.selected), best: pid, label: a.label, conf: a.conf, curators: Math.max(...acts.map(x => x[1].curators)), full: acts.some(x => x[1].full), fullSel: acts.some(x => x[1].fullSel) };
    }
    // the verdict first, then the rolls for the activity behind it: selected, best selectable and best possible all
    // describe the same activity as the verdict (Task 03D: a God Roll for PvE no longer listed PvP or Add clear traits
    // as "needs another copy")
    classify(out, item, r, prep);
    rolls(out, item, ctx, prep, lab, r);
    recommendation(out, r, ctx);
    protection(out, item, r);
    explain(out, lab);
    return out;
  }
  // a complete roll: both traits pinned by the recommendation, or one trait that two curators back
  const fullMatch = run => !!(run && run.colFrac >= 0.99 && run.support >= 1 && run.rec && ((run.rec.cols.t1 && run.rec.cols.t2) || (run.rec.cols.tx && run.support >= 2)));

  /* ===================== selected vs achievable vs theoretical ===================== */
  function rolls(out, item, ctx, prep, lab, r){
    const E = RE(); if (!prep) return;
    const v = E.validate(prep, ctx.pool);
    // the activity behind the verdict; without one (review, trash, not rated) your preferred activity when this weapon
    // is rated for it, else its best mode
    const order = ['pve', 'pvp'].filter(m => out[m]).sort((a, b) => out[b].score - out[a].score).map(m => out[m].best);
    const pref = (prefs().activities || []).find(a => out.activities[a] && out.activities[a].score != null);
    // a preferred activity still comes first when it agrees with the verdict: same mode, and for a God Roll a complete
    // roll there too
    const vb = out.bestId && out.activities[out.bestId] && out.activities[out.bestId].score != null ? out.activities[out.bestId] : null;
    const pa = pref && out.activities[pref];
    const prefOk = pa && (!vb || (pa.mode === vb.mode && (out.verdict !== 'god' || pa.full || pa.fullSel)));
    const pid = (prefOk ? pref : '') || (vb ? out.bestId : '') || pref || order[0]; if (!pid) return;
    const prof = Object.assign({ id: pid }, E.PROFILES[pid]);
    const br = E.bestRolls(prep, v.recs, prof, item.have, 5);
    if (!br.rolls.length) return;
    const pack = x => ({ traits: [x.a, x.b].filter(Boolean).map(lab), keys: [x.a, x.b].filter(Boolean), curators: x.n, own: x.own,
      other: Object.fromEntries(Object.entries(x.cols).map(([c, l]) => [c, l.map(o => ({ name: lab(o.k), own: o.own, curators: o.n }))])) });
    const th = br.rolls[0];
    out.theoretical = Object.assign(pack(th), { activity: prof.label, validated: v.checked });
    const ownRolls = br.rolls.filter(x => x.own);
    if (ownRolls.length){
      const a = ownRolls[0];
      out.achievable = Object.assign(pack(a), { activity: prof.label });
      // other complete rolls this copy can select (a single trait that is part of the best roll is not an alternative)
      out.alternatives = ownRolls.slice(1).filter(x => x.b || ![a.a, a.b].includes(x.a)).map(x => Object.assign(pack(x), { activity: prof.label }));
      // what to select on this copy: traits of the best selectable roll that aren't selected now, with the socket and plug
      const sel = item.sel || new Set();
      out.changes = [];
      for (const k of [a.a, a.b].filter(Boolean)) if (!sel.has(k)){ const at = (item.plugAt || {})[k]; out.changes.push({ perk: lab(k), key: k, socketIndex: at ? at.socketIndex : null, plugItemHash: at ? at.plugItemHash : null }); }
    }
    const s = out.activities[pid];
    // best possible roll traits this copy can't select. "Needs another copy" only when this copy has no complete
    // recommended roll for the activity; when it has one (God Roll, selected or selectable) the rest is an optional
    // upgrade, never a requirement
    const gap = th.own ? [] : th.missing.map(lab);
    const complete = out.verdict === 'god' || !!(s && (s.full || s.fullSel));
    out.missing = complete ? [] : gap;
    out.upgrade = complete ? gap : [];
    out.selected = { traits: (s.selPair || []).map(lab), score: s.selected, activity: prof.label, full: s.fullSel };
    out.sameRoll = !!(out.achievable && !out.changes.length);
  }

  /* ===================== classification ===================== */
  function classify(out, item, r, prep){
    const modes = ['pve', 'pvp'].filter(m => out[m]);
    const acts = Object.entries(out.activities).filter(([, a]) => a.score != null);
    const wlHasPvp = !!(prep && prep.tagged);
    if (!acts.length){
      out.verdict = item.mine ? 'keep' : (prep && prep.lines ? 'review' : 'notrated');
      out.reasons.push(item.mine ? 'Matches your own saved god roll (no curator data for this weapon).' : prep && prep.lines ? 'Recommendations exist for this weapon but none fit this copy\'s perks.' : 'No curator has rated this weapon yet.');
      if (out.provisional) out.reasons.push('An engine estimate exists (mechanics only): it is not a verdict.');
      return;
    }
    const confRank = c => ({ none: 0, low: 1, medium: 2, high: 3 }[c] || 0);
    // god: a complete roll with enough independent support for at least one activity
    // limited coverage is not penalized: when the only curator who rated this weapon for an activity picks this complete
    // roll, it is a god roll with low confidence. When others rated the weapon and only one picks it, it is Keep.
    const sole = a => (a.full || a.fullSel) && a.support === 1 && a.curators === 1 && !a.fallback;
    const godAct = acts.filter(([, a]) => ((a.full || a.fullSel) && a.support >= 2 && confRank(a.conf) >= 2) || sole(a)).sort((x, y) => (y[1].support >= 2) - (x[1].support >= 2) || (y[1].fullSel - x[1].fullSel) || y[1].score - x[1].score)[0];
    const best = acts.slice().sort((x, y) => y[1].score - x[1].score)[0];
    out.bestFor = best[1].label;
    const trashHit = prep && prep.trash.find(t => !t.names.length || t.names.every(n => item.have.has(n)));
    if (godAct){
      out.verdict = 'god'; out.bestFor = godAct[1].label; out.bestId = godAct[0];
      out.god = godAct[1].fullSel ? 'selected' : 'achievable';
      const by = godAct[1].support >= 2 ? 'backed by ' + godAct[1].support + ' curators' : 'picked by the only curator who rated this weapon for it (low confidence until another curator rates it)';
      out.godBasis = godAct[1].support >= 2 ? 'agreement' : 'sole';
      out.reasons.push(out.god === 'selected' ? 'The selected perks are a complete ' + godAct[1].label + ' roll ' + by + '.'
        : 'This copy can select a complete ' + godAct[1].label + ' roll ' + by + ': the perks are on this copy, shown below.');
      return;
    }
    // keep and close by score need some curated support (consensus); mechanics alone never make a verdict better than Review
    const cons = a => (a.dims.consensus || {}).s || 0;
    const keepAct = acts.filter(([, a]) => a.score >= T.keep && confRank(a.conf) >= 1 && cons(a) >= T.keepCons).sort((x, y) => y[1].score - x[1].score)[0];
    const singleFull = acts.find(([, a]) => (a.full || a.fullSel) && a.support === 1);
    if (keepAct || singleFull || item.mine){
      out.verdict = 'keep';
      if (keepAct){ out.bestFor = keepAct[1].label; out.bestId = keepAct[0]; out.reasons.push('Useful for ' + keepAct[1].label + ' (' + keepAct[1].score + '/100).'); }
      if (singleFull) out.reasons.push('Complete roll from one curator (' + singleFull[1].label + ') while ' + singleFull[1].curators + ' curators rated this weapon: one of them is not enough evidence to call it a god roll.');
      if (item.mine) out.reasons.push('Matches your own saved god roll.');
      return;
    }
    // close: near a qualifying roll. Either the score is close, or every column of a curated roll matches except one trait
    // trait based, so a different barrel or magazine doesn't hide it (calibration: origin and barrel columns pushed real
    // one-trait matches under a column-share cutoff): every trait the closest recommendation names is on the roll, or
    // one of its two traits is
    const recT = a => a.recCols.filter(c => c[0] === 't'), missT = a => a.colMiss.filter(c => c[0] === 't');
    const oneTrait = a => (recT(a).length >= 1 && missT(a).length === 0) || (recT(a).length === 2 && missT(a).length === 1);
    let closeAct = acts.filter(([, a]) => (a.score >= T.close && cons(a) >= T.closeCons) || oneTrait(a)).sort((x, y) => oneTrait(y[1]) - oneTrait(x[1]) || y[1].score - x[1].score)[0];
    // the closest recommendation by columns can be a barrel / magazine only pick; any recommendation that names traits
    // and has one (or all) of them on this copy still makes it close
    if (!closeAct && prep){
      const have = item.have || new Set();
      const hit = prep.recs.find(rc => { const ts = ['t1', 't2', 'tx'].filter(c => rc.cols[c]); if (!ts.length) return false; const n = ts.filter(c => [...rc.cols[c]].some(x => have.has(x))).length; return n >= 1 && (n === ts.length || ts.length === 2); });
      if (hit){ const m = hit.mode === 'pvp' ? 'pvp' : 'pve'; const e = acts.find(([id, a]) => id === m) || acts.find(([, a]) => a.mode === m) || acts[0]; closeAct = e; out.closeVia = hit.cur; }
    }
    if (closeAct){ out.verdict = 'close'; out.bestFor = closeAct[1].label; out.bestId = closeAct[0];
      out.reasons.push(out.closeVia ? 'Close roll: has a trait ' + out.closeVia + ' recommends for this weapon, but not the rest of that roll.' : oneTrait(closeAct[1]) ? (missT(closeAct[1]).length ? 'Close roll: one trait of a recommended ' + closeAct[1].label + ' roll matches, the other is missing.' : 'Close roll: has the trait' + (recT(closeAct[1]).length > 1 ? 's' : '') + ' a curator recommends for ' + closeAct[1].label + ', but not the rest of that roll.') : 'Near a recommended ' + closeAct[1].label + ' roll (' + closeAct[1].score + '/100) but not a complete match.'); return; }
    // trash needs evidence in every mode it could be useful in; missing data never makes trash
    const weakAll = acts.every(([, a]) => a.score < T.trash);
    const rated = modes.filter(m => out[m].curators >= T.trashCurators && confRank(out[m].conf) >= 2);
    const otherOk = m => out[m] || (m === 'pvp' && wlHasPvp && (out.meta.pvpCurators === 0)) || (m === 'pve' && out.meta.pveCurators === 0 && wlHasPvp);
    // strong evidence in at least one mode, every rated mode weak, and a mode nobody rated only when the lists cover that
    // mode and no curator recommends this weapon in it (calibrated on the real lists: a mode rated by a single curator
    // is thin evidence, not missing data; it lowers confidence, which keeps the cleanup candidate out of reach)
    const evidence = rated.length >= 1 && ['pve', 'pvp'].every(otherOk);
    const niche = acts.find(([, a]) => a.score >= T.niche);
    if ((weakAll && evidence && !niche) || (trashHit && rated.length)){
      out.verdict = 'trash';
      out.reasons.push(trashHit ? 'On ' + (trashHit.cur || 'a curator\'s') + ' trash list.' : 'Weak in every evaluated activity (best ' + best[1].score + '/100, ' + best[1].label + ').');
      if (modes.length < 2) out.reasons.push('No curator recommends any roll of this weapon for ' + (out.pve ? 'PvP' : 'PvE') + '.');
      return;
    }
    out.verdict = 'review';
    const mechOnly = acts.filter(([, a]) => a.score >= T.close && cons(a) < 0.3).sort((x, y) => y[1].score - x[1].score)[0];
    if (mechOnly){ out.bestId = mechOnly[0]; out.reasons.push('Mechanically decent for ' + mechOnly[1].label + ' (' + mechOnly[1].score + '/100, engine estimate) but no curator recommends these perks.'); return; }
    out.reasons.push(weakAll ? 'Weak where rated, but the evidence is thin (few curators, low confidence or one mode not covered), so not Trash.' : 'Mixed results: partly matches what curators recommend.');
  }

  /* ===================== recommendation type and confidence ===================== */
  function recommendation(out, r, ctx){
    const acts = Object.values(out.activities).filter(a => a.score != null);
    // the activity behind the verdict, else the best scoring one
    const top = (out.bestId && out.activities[out.bestId]) || acts.slice().sort((a, b) => b.score - a.score)[0];
    const lv = ['none', 'low', 'medium', 'high'];
    let c = top ? lv.indexOf(top.conf) : 0; const why = [];
    if (top){
      if (top.support >= 2) out.recType = 'community';
      else if (top.support === 1) out.recType = 'expert';
      else if (top.dims.synergy && !top.dims.synergy.partial && top.dims.activation) out.recType = 'mechanical';   // perks judged by mechanics only
      else out.recType = 'insufficient';
      why.push(top.support + ' of ' + top.curators + ' curators back the best roll for ' + top.label + (top.fallback ? ' (general picks, none tagged for this activity)' : ''));
    } else out.recType = out.provisional ? 'provisional' : 'insufficient';
    if (out.unavailable.length){ why.push('Not evaluated: ' + out.unavailable.join(', ')); if (top && top.dims && Object.keys(top.dims).length < 3) c = Math.max(0, c - 1); }
    if (r.borrowed) why.push('Picks borrowed from another version of this weapon');
    if (!r.checked) why.push('Perk pool not checked here (detail view checks it)'); else if (r.invalid) why.push(r.invalid + ' impossible recommendation(s) dropped');
    const age = out.data.at ? Date.now() - out.data.at : 0;
    if (age > 14 * 864e5){ c = Math.max(0, c - 1); why.push('God roll lists are more than 14 days old'); }
    if (out.changed && out.changed.some(x => /perk text|sandbox|patch/i.test(x.why || ''))){ c = Math.max(0, c - 1); why.push('Perk text changed since these picks were made'); }
    if (out.verdict === 'trash' && acts.some(a => a.score >= T.close)){ c = Math.max(0, c - 1); why.push('Activities disagree'); }
    const thin = ['pve', 'pvp'].filter(m => out[m] && out[m].curators < T.trashCurators);
    if (out.verdict === 'trash' && thin.length){ c = Math.max(0, c - 1); why.push((thin.map(m => m.toUpperCase()).join(' and ')) + ' rated by a single curator'); }
    out.confidence = lv[c]; out.confWhy = why;
  }

  /* ===================== inventory protection (separate from roll quality) ===================== */
  function protection(out, item, r){
    const p = out.protection, add = (s, why) => { p.why.push(why); if (s === 'protected') p.status = 'protected'; else if (p.status === 'none') p.status = 'flagged'; };
    if (item.locked) add('protected', 'Locked');
    if (item.equipped) add('protected', 'Equipped');
    if (out.personal.fav || (item.tags && /favorite/i.test(item.tags))) add('protected', 'Favorite');
    if (out.personal.protect) add('protected', 'You protected it');
    // your call (override) of Keep or God protects; the computed verdict stays as it is
    if (out.personal.override === 'god' || out.personal.override === 'keep') add('protected', 'Your call: ' + VERDICTS[out.personal.override].text);
    if (item.tags && /\bkeep\b/i.test(item.tags)) add('protected', 'Tagged keep');
    if (out.exotic) add('protected', 'Exotic');
    if (item.crafted) add('protected', 'Crafted');
    if (item.mine) add('protected', 'Matches your own god roll');
    if (item.copies === 1) add('protected', 'Only owned copy');
    if (item.adept) add('protected', 'Adept or timelost (hard to get again)');
    // saved loadouts (profile component 206): true = this exact instance is in one, false = read and not in any,
    // null / undefined = not known (component missing or private). Unknown is never treated as safe.
    p.loadout = item.loadout === true ? 'yes' : item.loadout === false ? 'no' : 'unknown';
    // a saved D2 Command Center build (item.build) is named as one; an in-game loadout keeps its own words
    if (item.loadout === true && item.build !== true) add('protected', 'Used in a saved loadout');
    else if (item.loadout === true && item.game === true) add('protected', 'Used in a saved loadout');
    if (item.build === true) add('protected', 'In a saved build (D2 Command Center)');
    else if (p.loadout === 'unknown' && item.id && !out.exotic) add('flagged', 'Saved loadout use unknown');
    if ((item.gearTier || 0) >= 4) add('flagged', 'Tier ' + item.gearTier + ' (harder to get again)');
    const acts = Object.values(out.activities);
    const niche = acts.filter(a => a.score >= T.niche && !['PvE', 'PvP'].includes(a.label));
    if (niche.length && out.verdict !== 'god' && out.verdict !== 'keep') add('flagged', 'Strong for ' + niche.map(a => a.label).join(', '));
    if (out.alternatives.length >= 1) add('flagged', 'Has ' + (out.alternatives.length + 1) + ' viable selectable rolls');
    if (!out.exotic && (out.confidence === 'none' || out.confidence === 'low')) add('flagged', 'Not enough research');
    // a perk or frame on this weapon changed in game and waits for a person: never a cleanup candidate until then
    if (r && r.maintReview && !out.exotic) add('flagged', 'Sandbox change waiting for review');
    // cleanup candidate: stronger than Trash, and never automatic
    if (out.verdict === 'trash'){
      const strong = out.confidence === 'high' && ['pve', 'pvp'].filter(m => out[m]).every(m => out[m].curators >= T.cleanupCurators) && !acts.some(a => a.score >= T.altViable);
      out.cleanup = p.status === 'none' && strong ? 'candidate' : 'review';
      out.cleanupWhy = out.cleanup === 'candidate' ? 'Cleanup candidate: weak in every evaluated activity with high confidence and nothing protects it. Manual review required; nothing is dismantled by the app.'
        : 'Manual review required' + (p.why.length ? ' (' + p.why.join(', ') + ')' : ' (evidence not strong enough for a cleanup candidate)') + '.';
    }
  }

  /* ===================== explanations (from the rules that fired) ===================== */
  function explain(out, lab){
    // one line per recommended roll, naming every activity it is recommended for
    const byPair = new Map();
    for (const [pid, a] of Object.entries(out.activities)){
      if (a.score == null || a.score < T.keep || !a.pair.length) continue;
      const k = a.pair.slice().sort().join('+'); const g = byPair.get(k) || { ids: [], labels: [], a }; g.ids.push(pid); g.labels.push(a.label); byPair.set(k, g);
    }
    const X = [];
    for (const g of byPair.values()){
      const a = g.a, syn = (a.dims.synergy && a.dims.synergy.why) || [];
      let s = 'Recommended for ' + g.labels.join(', ') + ': ' + a.pair.map(lab).join(' + ');
      if (syn.length) s += '. ' + syn[0].t;
      else if (a.mode === 'pvp' && a.dims.activation && a.dims.activation.s >= 0.85) s += '. The perks work without needing kills, which helps the first shot of a fight.';
      if (a.dims.stats) s += ' Stats that matter for this weapon in PvP: ' + a.dims.stats.used.join(', ') + '.';
      X.push({ id: g.ids[0], ids: g.ids, t: s });
    }
    if (out.verdict === 'close' && out.theoretical){
      const miss = out.theoretical.keys.filter(k => !(out.achievable && out.achievable.keys.includes(k)));
      if (miss.length) out.reasons.push('Missing for the best roll: ' + miss.map(lab).join(', ') + '.');
    }
    if (out.achievable && out.changes.length){
      const a = Object.values(out.activities).find(x => x.label === out.achievable.activity);
      // optional only when the selected perks really score at least as well as the curated pick (its own score, not the
      // best-of-both). Two measures are named, since the curator table beside it scores how closely perks follow curators.
      if (a && a.selected != null && a.pick != null && a.selected >= a.pick){
        out.changesAdvised = false;
        const mine = (out.selected && out.selected.traits && out.selected.traits.length ? out.selected.traits : (a.selOwn || []).map(lab)).join(' + ');
        out.reasons.push('Your selected perks' + (mine ? ' (' + mine + ')' : '') + ' are not the curated pick, but on perk mechanics and stats they score as well: roll score ' + a.selected +
          ' against ' + a.pick + ' for the curated ' + out.achievable.activity + ' pick (' + out.achievable.traits.join(' + ') + '). Switching is optional.' +
          (a.v2 != null && a.v2sel != null && a.v2sel < a.v2 ? ' The curator match in the activity table is a different measure: ' + a.v2 + ' with the curated perks, ' + a.v2sel + ' with yours.' : ''));
      } else { out.changesAdvised = true; out.reasons.push('Select ' + out.changes.map(c => c.perk).join(' and ') + ' on this copy for the ' + out.achievable.activity + ' roll' + (a && a.selected != null && a.pick != null ? ' (roll score ' + a.pick + ' against ' + a.selected + ' now)' : '') + '.'); }
    }
    if (out.meta.aegis && (out.pve || out.pvp)){
      const strongMeta = /^[SA]$/.test(out.meta.aegis), s = Math.max(out.pve ? out.pve.score : 0, out.pvp ? out.pvp.score : 0);
      if (strongMeta && s < T.close) out.reasons.push('Strong weapon (Aegis ' + out.meta.aegis + '), weak roll: the tier is about the weapon, not this copy.');
      if (!strongMeta && s >= T.keep) out.reasons.push('Good roll on a weapon Aegis rates ' + out.meta.aegis + ': the roll is judged on its own.');
    }
    // the three ratings answer different questions; say so when they point different ways
    const bestS = Math.max(out.pve ? out.pve.score : -1, out.pvp ? out.pvp.score : -1);
    const gr = (out.pve ? 'PvE ' + out.pve.grade : 'PvE not rated') + ', ' + (out.pvp ? 'PvP ' + out.pvp.grade : 'PvP not rated');
    if ((out.verdict === 'god' || out.verdict === 'keep') && bestS >= 0 && bestS < T.keep){
      out.ratingNote = 'The verdict is about curator recommendations: ' + (out.verdict === 'god' ? 'curators recommend this exact perk combination' : 'it has value curators recognise') + '. The roll score (' + bestS + '/100) also weighs perk synergy, stats and how reliably the perks activate, so it can be lower; ' + gr + ' show that score per mode.';
      out.reasons.push(out.ratingNote);
    } else if ((out.verdict === 'review' || out.verdict === 'trash' || out.verdict === 'close') && bestS >= T.keep){
      out.ratingNote = 'The roll score (' + bestS + '/100) is high mostly on perk mechanics, but curators do not recommend this combination, so the verdict stays ' + VERDICTS[out.verdict].text + '. ' + gr + ' show the score per mode.';
      out.reasons.push(out.ratingNote);
    }
    if (out.unavailable.length) out.reasons.push('Not evaluated (no data, not counted against it): ' + out.unavailable.join(', ') + '.');
    if (out.protection.status === 'protected' && (out.verdict === 'trash' || out.verdict === 'review')) out.reasons.push('Protected: ' + out.protection.why.join(', ') + '.');
    if (out.verdict === 'review' && out.recType === 'insufficient') out.reasons.push('Awaiting research: curator and mechanics data are not enough yet.');
    out.why = X;
  }

  /* ===================== duplicates (same weapon hash only) ===================== */
  function compareCopies(results){
    const groups = new Map();
    for (const r of results){ if (!r || r.exotic) continue; const g = groups.get(r.hash) || []; g.push(r); groups.set(r.hash, g); }
    const out = {};
    for (const [h, g] of groups){
      if (g.length < 2) continue;
      const roles = Object.fromEntries(g.map(r => [r.id, { best: [], alt: false, redundant: false, protected: r.protection.status === 'protected' }]));
      const acts = new Set(g.flatMap(r => Object.keys(r.activities)));
      for (const a of acts){
        const ranked = g.filter(r => r.activities[a] && r.activities[a].score != null).sort((x, y) => y.activities[a].score - x.activities[a].score);
        if (!ranked.length) continue;
        const top = ranked[0].activities[a];
        roles[ranked[0].id].best.push(top.label);
        for (const r of ranked.slice(1)) if (top.score - r.activities[a].score <= 5) roles[r.id].alt = true;
      }
      // the same roll as another copy that is already best somewhere: an extra copy of it adds nothing
      const sig = r => (r.selected && r.selected.traits || []).slice().sort().join('+') + '|' + (r.achievable ? r.achievable.keys.slice().sort().join('+') : '');
      for (const r of g){ const twin = g.find(o => o !== r && sig(o) === sig(r) && (roles[o.id].best.length || g.indexOf(o) < g.indexOf(r))); if (twin && sig(r) !== '|'){ roles[r.id].best = roles[r.id].best.filter(l => !roles[twin.id].best.includes(l)); roles[r.id].alt = false; roles[r.id].twinOf = twin.id; } }
      for (const r of g){ const ro = roles[r.id]; ro.redundant = !ro.best.length && !ro.alt && !ro.protected; }
      out[h] = { copies: g.length, roles };
    }
    return out;
  }

  /* Saved loadouts: the one resolver every page uses. Two sources, both by exact instance id:
     - in-game loadouts from a profile read with component 206 (characterLoadouts): game, gameKnown is false when Bungie
       did not send the component (privacy, or a request without 206);
     - your saved D2 Command Center builds (loadouts.js, Task 05A): builds, buildsKnown is false when that list can't be read.
     Returns { known, ids, game, builds, gameKnown, buildsKnown }: ids = both, known = both sources read. Use inLoadout(lo, id)
     for one copy: true when either source holds it, false only when both were read and neither does, else null (unknown). */
  function loadoutIds(p){
    const d = p && p.characterLoadouts && p.characterLoadouts.data;
    const gameKnown = !!(d && typeof d === 'object'), game = new Set();
    if (gameKnown) for (const cid in d) for (const lo of (d[cid] || {}).loadouts || []) for (const x of lo.items || []) if (x && x.itemInstanceId && x.itemInstanceId !== '0') game.add(String(x.itemInstanceId));
    const L = typeof window !== 'undefined' && window.Loadouts;
    const nat = L ? L.protectedSet() : { known: true, ids: new Set() };
    if (L) L.noteGame(game, gameKnown);
    return { known: gameKnown && nat.known, ids: new Set([...game, ...nat.ids]), game, builds: nat.ids, gameKnown, buildsKnown: nat.known };
  }
  // one copy, with the builds checked again now (a build saved in another tab since this read protects at once)
  function inLoadout(lo, id){
    if (!id) return null;
    id = String(id);
    const L = typeof window !== 'undefined' && window.Loadouts;
    // builds are read live (added in another tab: protected now; deleted and confirmed: no longer), the game part is this read's
    const live = L ? L.protectedSet() : null;
    if (lo && lo.game ? lo.game.has(id) : lo && lo.ids && lo.ids.has(id)) return true;
    if (live && live.ids.has(id)) return true;
    const known = lo && lo.game ? lo.gameKnown && (!live || live.known) : !!(lo && lo.known);
    return known ? false : null;
  }

  /* ===================== compact copy for other pages =====================
     Saved by the Weapons page as the 6th element of each verdicts:weapons entry (older readers ignore it). */
  function compact(r){
    if (!r) return null;
    const m = x => x ? [x.score, x.selected, x.conf[0], x.label] : null;
    return { v: r.verdict, g: r.god || '', pe: m(r.pve), pp: m(r.pvp), bf: r.bestFor, c: r.confidence[0], t: r.recType, p: r.protection.status, pw: r.protection.why.slice(0, 4),
      cl: r.cleanup, lo: r.protection.loadout || '', rn: (r.ratingNote || '').slice(0, 240), ch: r.changes.map(c => c.perk), ms: r.missing.slice(0, 3), up: (r.upgrade || []).slice(0, 3), h: r.hash || 0, mt: [r.meta.aegis, r.meta.itemTier], why: (r.reasons[0] || '').slice(0, 140), ev: VERSION, ex: r.exotic ? 1 : 0,
      // for filters and search on other pages
      ac: Object.entries(r.activities).filter(([, a]) => a.score != null && a.score >= T.keep).map(([k]) => k).concat(r.bestId && r.verdict !== 'notrated' && r.verdict !== 'trash' ? [r.bestId] : []).filter((x, i, a) => a.indexOf(x) === i),
      gb: r.godBasis || '', adv: r.changesAdvised === false ? 0 : 1, el: r.element || '', en: r.enhanced ? 1 : 0, cr: r.crafted ? 1 : 0, ad: r.adept ? 1 : 0, dc: r.copies || 1, pk: (r.selected && r.selected.traits) || [] };
  }
  /* One saved entry per copy in localStorage verdicts:weapons (read by every page): [verdict, reason, 'rank/count', old,
     PvE / PvP split, compact result + duplicate role]. The only place that builds it: the My Weapons scan and a perk
     change on any page (perkpanel.js) write the same shape. o: { verdict?, reason?, rank?, old?, split?, role? } */
  function entry(ev, o){
    o = o || {};
    const verdict = o.verdict || (ev ? (ev.verdict === 'notrated' ? 'unrated' : ev.verdict) : 'unrated');
    const c = ev ? Object.assign(compact(ev), o.role ? { d: (o.role.best || []).slice(0, 3), dr: o.role.redundant ? 1 : 0 } : {}) : null;
    return [verdict, String(o.reason || (ev && ev.reasons[0]) || '').slice(0, 110), o.rank || '', o.old ? 1 : 0, o.split || null, c];
  }
  let scache = null, scacheAt = 0;
  function saved(id){
    const own = window.verdictOwner ? window.verdictOwner() : '';
    if (!scache || Date.now() - scacheAt > 3000 || scache._own !== own){ try { scache = window.verdictMap ? window.verdictMap(localStorage.getItem('verdicts:weapons')) : (JSON.parse(localStorage.getItem('verdicts:weapons') || 'null') || { m: {} }); } catch { scache = { m: {} }; } scache._own = own; scacheAt = Date.now(); }
    const x = scache.m && scache.m[id]; return x && x[5] ? x[5] : null;
  }
  window.addEventListener('storage', e => { if (e.key === 'verdicts:weapons' || e.key === 'acctOwner') scache = null; if (e.key === 'rollPrefs') cache.clear(); });
  window.addEventListener('d2rc:account', () => { scache = null; });   // another account in this tab
  const savedAt = () => { saved(''); return (scache && scache.at) || 0; };
  const forgetSaved = () => { scache = null; };   // after writing verdicts:weapons in this page
  // a change made in the app (perks or mods switched) makes the saved verdict for that copy out of date until the
  // Weapons page rates it again: other pages say so and never offer it as a cleanup candidate
  function markStale(id, why){
    try { const v = JSON.parse(localStorage.getItem('verdicts:weapons') || 'null'); if (!v || !v.m || !v.m[id] || !v.m[id][5]) return false;
      v.m[id][5].st = why || 'changed'; localStorage.setItem('verdicts:weapons', JSON.stringify(v)); scache = null; return true; } catch { return false; }
  }

  /* ===================== badge (reusable, never color only) ===================== */
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
  function badge(verdict, opts){
    const V = VERDICTS[verdict] || VERDICTS.notrated; opts = opts || {};
    return '<span class="vbadge ' + V.cls + (opts.small ? ' sm' : '') + '" title="' + esc(opts.title || V.text) + '">' + (opts.short ? V.short : V.label) + (opts.mode ? ' <i>' + esc(opts.mode) + '</i>' : '') + '</span>';
  }
  function protectBadge(r){ return r && r.protection.status === 'protected' ? '<span class="vbadge v-prot sm" title="' + esc(r.protection.why.join(', ')) + '">PROTECTED</span>' : ''; }

  /* ===================== Why this roll? (summary, reusable) =====================
     Everything shown comes from the result: the verdict and the activity behind it, PvE and PvP grades, selected vs
     best selectable vs best possible roll, what to select, weapon standing apart from the roll, protection, cleanup,
     confidence and its reasons, dimensions not evaluated, versions. */
  const REC = { community: 'Community verified', expert: 'Expert curated (one curator)', mechanical: 'Mechanically evaluated (estimate)', provisional: 'Engine estimate, not a community pick', insufficient: 'Insufficient data' };
  function whyHtml(r, lab, opts){
    if (!r) return '';
    opts = opts || {}; lab = lab || (k => k);
    const g = m => r[m] ? '<span class="ev-g"><b>' + m.toUpperCase() + '</b> ' + r[m].grade + ' <small>' + r[m].score + (r[m].selected != null && r[m].selected !== r[m].score ? (opts.owned === false ? ' · ' : ' best on this copy · ') + r[m].selected + (opts.preview ? ' as previewed' : ' as selected') : '') + ' · ' + esc(r[m].label) + '</small></span>' : '<span class="ev-g"><b>' + m.toUpperCase() + '</b> <small>not rated</small></span>';
    const rollLine = (t, x, cls) => x ? '<div class="ev-roll ' + cls + '"><span class="ev-k">' + t + '</span>' + (x.traits || []).map(n => '<span class="pk">' + esc(n) + '</span>').join('') + (x.activity ? ' <small>' + esc(x.activity) + (x.curators ? ' · ' + x.curators + ' curator' + (x.curators === 1 ? '' : 's') : '') + '</small>' : '') + '</div>' : '';
    // public lookup preview: no owned copy, so no verdict, protection or cleanup; only what the weapon can roll
    if (opts.owned === false){
      let t = '<div class="ev-why ev-theory"><div class="ev-h"><b>Theoretical rolls</b><span class="ev-sub">not your copy: no verdict, protection or cleanup</span></div>';
      if (!r.exotic) t += '<div class="ev-grades">' + g('pve') + g('pvp') + '<span class="ev-g"><b>Confidence</b> ' + esc(r.confidence) + '</span><span class="ev-g"><b>Type</b> ' + esc(REC[r.recType] || r.recType) + '</span></div>';
      t += '<ul class="ev-r">' + (r.why || []).slice(0, 4).map(x => '<li>' + esc(x.t) + '</li>').join('') + '</ul>' + '<div class="ev-rolls">' + rollLine('Best possible', r.theoretical, 'th') + '</div>';
      return t + '<div class="ev-f"><span><b>Weapon standing</b>: ' + (r.meta.aegis ? 'Aegis ' + esc(r.meta.aegis) + ' · ' : '') + r.meta.pveCurators + ' PvE and ' + r.meta.pvpCurators + ' PvP curators cover it</span><span class="dim-lbl">Evaluation ' + esc(r.v) + ' · ' + esc(r.weights) + ' · engine ' + esc(r.engine) + '</span></div></div>';
    }
    // 05L: the whole panel is folded until asked; its header line (verdict, god roll note, protection badge) stays in sight
    let h = '<details class="ev-why ev-more" data-sec="why"><summary class="ev-h"><b>Why this roll?</b>' + (opts.preview ? '<span class="ev-sub">for your preview</span>' : '') + badge(r.verdict, { mode: r.bestFor && r.verdict !== 'notrated' ? r.bestFor : '' }) + (r.god ? '<span class="ev-sub">' + (r.god === 'selected' ? 'selected now' : 'select the perks below') + '</span>' : '') + protectBadge(r) + '</summary>';
    if (r.personal && r.personal.override) h += '<div class="ev-you">Your call: <b>' + esc((VERDICTS[r.personal.override] || {}).text || r.personal.override) + '</b> <small>shown next to the computed verdict, which is unchanged</small></div>';
    if (!r.exotic && r.verdict !== 'notrated' && (r.confidence === 'low' || r.confidence === 'none')) h += '<div class="ev-low">Low confidence' + (r.verdict === 'trash' ? ': this Trash verdict is not enough to dismantle on. Check the reasons and protection first.' : ': few curators or missing data behind this verdict.') + '</div>';
    if (!r.exotic) h += '<div class="ev-grades">' + g('pve') + g('pvp') + '<span class="ev-g"><b>Confidence</b> ' + esc(r.confidence) + '</span><span class="ev-g"><b>Type</b> ' + esc(REC[r.recType] || r.recType) + '</span></div>';
    h += '<ul class="ev-r">' + r.reasons.map(x => '<li>' + esc(x) + '</li>').join('') + (r.why || []).slice(0, 3).map(x => '<li>' + esc(x.t) + '</li>').join('') + '</ul>';
    if (r.selected || r.achievable || r.theoretical){
      h += '<div class="ev-rolls">' + rollLine('Selected', r.selected && r.selected.traits && r.selected.traits.length ? r.selected : null, 'sel') +
        (opts.owned !== false ? rollLine('Best on this copy', r.achievable, 'ach') : '') + rollLine('Best possible', r.theoretical, 'th') +
        (r.alternatives.length ? '<div class="ev-roll alt"><span class="ev-k">Also viable here</span>' + r.alternatives.slice(0, 2).map(x => x.traits.map(n => '<span class="pk">' + esc(n) + '</span>').join(' + ')).join(' · ') + '</div>' : '') +
        (r.changes.length && r.changesAdvised !== false ? '<div class="ev-roll chg"><span class="ev-k">Select</span>' + r.changes.map(c => '<span class="pk own">' + esc(c.perk) + '</span>').join('') + '<small>already on this copy</small></div>' : '') +
        (r.missing.length && opts.owned !== false ? '<div class="ev-roll miss"><span class="ev-k">Needs another copy</span>' + r.missing.map(n => '<span class="pk miss">' + esc(n) + '</span>').join('') + '</div>' : '') +
        ((r.upgrade || []).length && opts.owned !== false ? '<div class="ev-roll up"><span class="ev-k">Optional upgrade</span>' + r.upgrade.map(n => '<span class="pk miss">' + esc(n) + '</span>').join('') + '<small>best possible roll, another copy; this one already has a complete recommended roll</small></div>' : '') + '</div>';
    }
    const m = r.meta;
    // 05L: protection, saved loadouts and cleanup stay in sight; standing, confidence detail and versions are folded
    h += '<div class="ev-f">' +
      (r.id ? '<span><b>Saved loadouts</b>: ' + ({ yes: 'used in a saved loadout (protected)', no: 'not in any saved loadout', unknown: 'unknown (Bungie did not share loadouts for this read), never treated as safe' })[r.protection.loadout || 'unknown'] + '</span>' : '') +
      (r.protection.why.length ? '<span><b>Protection</b>: ' + esc(r.protection.status === 'protected' ? 'Protected' : 'Flagged') + ' (' + esc(r.protection.why.join(', ')) + ')</span>' : '') +
      (r.cleanupWhy ? '<span><b>Cleanup</b>: ' + esc(r.cleanupWhy) + '</span>' : '') +
      '</div><details class="ev-more" data-sec="score"><summary>How this was scored</summary><div class="ev-f">' +
      '<span><b>Weapon standing</b> (not this roll): ' + (m.aegis ? 'Aegis ' + esc(m.aegis) + ' · ' : '') + m.pveCurators + ' PvE and ' + m.pvpCurators + ' PvP curators cover it' + (m.itemTier ? ' · item Tier ' + m.itemTier : '') + '</span>' +
      (r.confWhy.length ? '<span><b>Confidence</b>: ' + esc(r.confWhy.join('; ')) + '</span>' : '') +
      '<span class="dim-lbl">Evaluation ' + esc(r.v) + ' · ' + esc(r.weights) + ' · ' + esc(r.stats) + ' · engine ' + esc(r.engine) + ' · ' + esc(r.mech) + ' · ' + esc(r.rules) + (r.sandbox ? ' · data ' + esc(r.sandbox) : '') + '</span></div></details></details>';
    return h;
  }

  window.WeaponEval = { VERSION, whyHtml, REC, loadoutIds, inLoadout, savedAt, markStale, forgetSaved, WEIGHTS_VERSION, STATS_VERSION, VERDICTS, WEIGHTS, T, STAT, STAT_NAME, STAT_PRIORITY, DIM_LABEL, grade, statScore, evaluate, compareCopies, compact, entry, saved, badge, protectBadge,
    prefs, setPref, cacheSize: () => cache.size, clearCache: () => cache.clear(), _cacheKey: cacheKey };
})();
