/* Roll engine v2: explainable weapon roll scoring. Loaded in <head> on every page, after rating.js.

   What it does differently from the legacy engine (rating.js modeSplit / index.html rateItem):
   1. Curator consensus, not line counts. Community lists expand one recommendation into every combination of its
      perks (one Adamsdown_Boy pick can be 18+ lines). v2 rebuilds each recommendation (a block of lines under one
      notes line), names its curator, and counts each curator once per trait pair. Duplicates can't inflate scores.
   2. Whole recommendations, per column. A recommendation is a set of allowed perks per column (barrel, magazine,
      trait 1, trait 2, origin). A roll is compared column by column; two highly rated perks from different
      recommendations never add up to a "god roll".
   3. Activity profiles. PvE general, Grandmaster, raids, boss DPS, add clear, champions; PvP 6v6, 3v3 (Trials),
      competitive, duels, general. Each profile picks the recommendations curators tagged for it and weights perk
      mechanics for that activity (kill-gated perks are worth less in 3v3 and boss DPS than in 6v6 and add clear).
   4. Mechanics, labelled as estimates. MECH tags what a perk does (what triggers it, what it improves, whether it's
      a timed buff). Versioned synergy rules score the pair. This is the only non-curated part and is always shown
      as "estimated".
   5. Weapon standing kept apart from roll quality (Aegis tier, how many curators cover the weapon).
   6. Confidence from independent curators, Review instead of Trash when data is thin, and protections so a
      locked, personal, crafted, adept, exotic or only copy is never marked for dismantling. Nothing is ever
      dismantled by the app.

   Feature flag: localStorage rollEngine = 'legacy' switches every page back to the old engine (default 'v2'). */
(function(){
  const VERSION = '2.0.0', MECH_VERSION = 'mech-2026.11.1', RULES_VERSION = 'rules-2026.11.1';
  const norm = s => (s || '').toLowerCase().replace(/\benhanced\b/g, '').replace(/[^a-z0-9]/g, '');
  const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const enabled = () => lsGet('rollEngine') !== 'legacy';
  // trust weight per list name (from the published source registry); every list counts 1 unless the registry says otherwise
  let TRUST = {};
  const setTrust = m => { TRUST = m || {}; };
  const trustOf = list => { const t = TRUST[list]; return typeof t === 'number' && t >= 0 && t <= 3 ? t : 1; };
  // published roll intelligence (tools/intel/sync.js): provisional estimates and change notes per weapon hash
  let INTEL = null;
  const setIntel = d => { INTEL = d && d.w ? d : null; };
  const intelFor = h => (INTEL && INTEL.w[String(h)]) || null;

  /* ===================== data sources (adapters) =====================
     Each source says what it is, its license or terms, and whether it's on. Wishlists keep their own provenance
     (list, url, download time) in state.wlInfo; every recommendation keeps its curator, section and list. */
  const SOURCES = [
    { id: 'wishlists', name: 'Community wishlists (DIM format)', kind: 'curated', on: true,
      note: 'Voltron (48klocs/dim-wish-list-sources, many named curators), Aegis Endgame PvE, Giggletwig Monument PvE/PvP, plus your custom lists. Chosen in Settings.' },
    { id: 'manifest', name: 'Bungie Destiny 2 manifest', kind: 'game data', on: true, note: 'Perk names and types, weapon types, perk pools (detail view). Bungie API terms.' },
    { id: 'd2ai', name: 'DIM d2-additional-info (MIT)', kind: 'mapping', on: true,
      url: 'https://raw.githubusercontent.com/DestinyItemManager/d2-additional-info/master/output/trait-to-enhanced-trait.json',
      note: 'Enhanced trait to base trait hashes, so enhanced and normal perks count as the same recommendation.' },
    { id: 'mechanics', name: 'D2 Command Center mechanics tags ' + MECH_VERSION, kind: 'model (estimate)', on: true,
      note: 'What each perk triggers on and improves, tagged by hand from in-game perk text. Scores built from it are labelled estimates.' },
    { id: 'clarity', name: 'Clarity perk research', kind: 'perk data', on: false,
      note: 'Not used. The Live-Clarity-Database repo has no license file and use is governed by d2clarity.com/partnerships; turn on only with their permission.' },
    { id: 'godroll', name: 'godroll.tv', kind: 'community', on: false, note: 'Not used. No public API, export or data terms are published.' },
    { id: 'pgcr', name: 'Post Game Carnage Reports', kind: 'usage', on: false, note: 'Not built. Weapon usage needs a server collecting many matches; never shown as popularity.' }
  ];

  /* ===================== curators =====================
     The same curator often appears under several notes styles. Podcast hosts are one curator (one show). */
  const CURATORS = [
    [/pandapaxxy/i, 'pandapaxxy'], [/mercules/i, 'Mercules904'], [/adamsdown/i, 'Adamsdown_Boy'],
    [/massive breakdowns|\bDMB\b|podvsenemies|podcast vs\.? enemies|player versus enemies|pve podcast|court ?projects|impetus ?always|saint_?kabr/i, 'DMB PvE Podcast'],
    [/yeezy/i, 'YeezyGT'], [/warlockmaggie/i, 'WarlockMaggie'], [/spacemonkey/i, 'SpaceMonkey'], [/sharditkeepit/i, 'Sharditkeepit'],
    [/ayyitschevy|\bchevy\b/i, 'AyyItsChevy'], [/seudonym/i, '-seudonym-'], [/zman2100/i, 'zman2100'], [/goddamtofu/i, 'goddamtofu'],
    [/chrisfried/i, 'chrisfried'], [/\baegis\b/i, 'Aegis'], [/giggletwig|newbieteebee/i, 'Giggletwig']];
  function curatorOf(notes, section, list){
    for (const [re, n] of CURATORS) if (re.test(notes || '')) return n;
    for (const [re, n] of CURATORS) if (re.test(section || '')) return n;
    let m = /^(?:u\/|@)?([A-Za-z0-9_\-]{3,})'s\b/.exec(section || ''); if (m) return m[1];
    m = /@([A-Za-z0-9_]{3,})/.exec(notes || ''); if (m) return m[1];
    m = /^([A-Za-z0-9_\-]{3,})\s*\((?:PvE|PvP)/.exec(notes || ''); if (m) return m[1];
    return list || 'Unknown list';
  }
  // role tags curators put in notes: "PvE-Boss", "PvE-Minor", "PvP-Duel"...
  const roleText = (notes, title) => ((notes || '').match(/\b(PvE|PvP)-[A-Za-z]+/g) || []).join(' ') + ' ' + (title || '');

  /* ===================== columns =====================
     Which column a perk sits in, from its type text in the manifest. Traits are told apart by their order in the
     line (DIM lines follow socket order), so trait 1 and trait 2 stay separate columns. */
  function colOf(type){
    const t = type || '';
    if (/origin/i.test(t)) return 'o';
    if (/trait/i.test(t)) return 't';
    if (/masterwork/i.test(t)) return 'w';
    if (/\bmod\b/i.test(t)) return 'x';
    if (/barrel|bowstring|blade|haft|scope|sight|launcher|tube|string/i.test(t)) return 'b';
    if (/magazine|arrow|battery|guard|rounds|grip|stock|bolt|frame/i.test(t)) return 'm';
    return '';
  }
  const COLW = { b: 0.1, m: 0.1, t1: 0.35, t2: 0.35, o: 0.05 };

  /* ===================== recommendations ===================== */
  const PREP = new WeakMap();
  // Rebuild whole recommendations for one weapon from the merged lists. Returns recs grouped and deduped.
  function prepare(hash, wl, nameOf, typeOf){
    if (!wl || !wl.good) return null;
    let byW = PREP.get(wl); if (!byW){ byW = new Map(); PREP.set(wl, byW); }
    if (byW.has(hash)) return byW.get(hash);
    const entries = wl.good.get(hash) || [], notes = wl.notes || [], label = {};
    const groups = new Map();
    for (const e of entries){
      const key = e.b !== undefined ? e.s + ':' + e.b : e.s + ':' + e.n + ':' + e.ti;
      let g = groups.get(key); if (!g){ g = { es: [] }; groups.set(key, g); }
      g.es.push(e);
    }
    const tagged = entries.some(e => e.m);
    const raw = [];
    for (const g of groups.values()){
      const e0 = g.es[0], nt = notes[e0.n] || '', ti = notes[e0.ti] || '';
      const cur = e0.c !== undefined ? (notes[e0.c] || 'Unknown') : curatorOf(nt, ti, (wl.sources || [])[e0.s]);
      const rec = { cur, src: e0.s, list: (wl.sources || [])[e0.s] || '', mode: e0.m || '', roles: roleText(nt, ti), note: nt, title: ti,
        god: g.es.some(e => e.g), at: e0.at || '', lines: g.es.length, whole: false, cols: {} };
      for (const e of g.es){
        if (!e.p.length){ rec.whole = true; continue; }
        let ti2 = 0, pos = 0;
        for (const h of e.p){
          const n = nameOf(h); if (!n) continue;
          const k = norm(n); label[k] = label[k] || n.replace(/^Enhanced\s+/i, '');
          let c = colOf(typeOf(h));
          if (c === 't') c = ++ti2 === 1 ? 't1' : 't2';
          if (!c) c = pos === 0 ? 'b' : pos === 1 ? 'm' : '';
          pos++;
          if (!c || c === 'w' || c === 'x') continue;
          (rec.cols[c] = rec.cols[c] || new Set()).add(k);
        }
      }
      // a single trait in every line: we can't tell which column, so it may match either
      if (rec.cols.t1 && !rec.cols.t2 && g.es.every(e => e.p.filter(h => colOf(typeOf(h)) === 't').length < 2)){ rec.cols.tx = rec.cols.t1; delete rec.cols.t1; }
      raw.push(rec);
    }
    // dedupe: one curator, one mode, same trait sets = one recommendation (columns merged)
    const recs = [], seen = new Map();
    let dupes = 0;
    for (const r of raw){
      const sk = s => s ? [...s].sort().join('+') : '';
      const key = r.cur + '|' + (r.mode || '') + '|' + sk(r.cols.t1) + '/' + sk(r.cols.t2) + '/' + sk(r.cols.tx) + (r.cols.t1 || r.cols.t2 || r.cols.tx ? '' : '|' + sk(r.cols.b) + '/' + sk(r.cols.m));
      const prev = seen.get(key);
      if (prev){ dupes++; prev.lines += r.lines; prev.god = prev.god || r.god; for (const c in r.cols){ prev.cols[c] = prev.cols[c] || new Set(); r.cols[c].forEach(x => prev.cols[c].add(x)); } if (r.roles) prev.roles += ' ' + r.roles; continue; }
      seen.set(key, r); recs.push(r);
    }
    const trash = (wl.trash && wl.trash.get(hash)) || [];
    const out = { hash, recs, dupes, lines: entries.length, tagged, label, trash: trash.map(e => ({ cur: e.c !== undefined ? notes[e.c] : curatorOf(notes[e.n], notes[e.ti], (wl.sources || [])[e.s]), mode: e.m || '', names: e.p.map(h => norm(nameOf(h))).filter(Boolean) })),
      aegis: (entries.find(e => e.at) || {}).at || '' };
    byW.set(hash, out);
    return out;
  }
  // drop recommendations that can't exist on this weapon (pool from the manifest, detail view)
  function validate(prep, pool){
    if (!prep || !pool) return { recs: prep ? prep.recs : [], invalid: 0, checked: false };
    let invalid = 0;
    const all = new Set(); for (const c in pool) pool[c].forEach(x => all.add(x));
    const recs = [];
    for (const r of prep.recs){
      const cols = {}; let bad = false;
      for (const c in r.cols){ const keep = new Set([...r.cols[c]].filter(x => all.has(x))); if (!keep.size && (c[0] === 't')) bad = true; if (keep.size) cols[c] = keep; }
      if (bad){ invalid++; continue; }
      recs.push(Object.assign({}, r, { cols }));
    }
    return { recs, invalid, checked: true };
  }

  /* ===================== activity profiles ===================== */
  // kill = how often kill-triggered perks fire; prec = how often precision hits are reliable; sus = sustained
  // damage windows; cc = value of crowd control; up = uptime of timed buffs without kills; w = effect weights.
  const P = (o) => Object.assign({ kill: 0.7, prec: 0.7, sus: 0.5, cc: 0.5, up: 0.5 }, o);
  const PROFILES = {
    'pve':       P({ label: 'PvE', mode: 'pve', roles: null, w: { dmg: 1, rld: 0.8, cc: 0.7, ammo: 0.6, auto: 0.7, hdl: 0.3, surv: 0.4, abil: 0.4 } }),
    'pve.gm':    P({ label: 'Grandmaster', mode: 'pve', roles: /EndGame|Champion|Major/i, kill: 0.55, prec: 0.65, cc: 0.9, up: 0.4, w: { dmg: 0.9, rld: 0.8, cc: 1, ammo: 0.8, auto: 0.7, rng: 0.5, surv: 0.8, abil: 0.5 } }),
    'pve.raid':  P({ label: 'Raids', mode: 'pve', roles: /Boss|EndGame|Major|Sustained|Burst/i, kill: 0.5, sus: 0.8, w: { dmg: 1, rld: 0.8, ammo: 0.8, auto: 0.9, cc: 0.5, surv: 0.4 } }),
    'pve.boss':  P({ label: 'Boss DPS', mode: 'pve', roles: /Boss|Sustained|Burst/i, kill: 0.15, prec: 0.9, sus: 1, cc: 0.1, up: 0.25, w: { dmg: 1, ammo: 1, auto: 1, rld: 0.7 } }),
    'pve.adds':  P({ label: 'Add clear', mode: 'pve', roles: /Minor|GroupAdd|SingleAdd/i, kill: 1, prec: 0.6, cc: 1, sus: 0.3, up: 0.7, w: { cc: 1, rld: 0.9, dmg: 0.7, ammo: 0.5, auto: 0.6, abil: 0.6 } }),
    'pve.champ': P({ label: 'Champions', mode: 'pve', roles: /Champion|Major/i, kill: 0.5, cc: 0.9, w: { dmg: 1, cc: 0.9, rld: 0.7, ammo: 0.6 } }),
    'pvp':       P({ label: 'PvP', mode: 'pvp', roles: null, kill: 0.55, prec: 0.85, sus: 0, cc: 0, up: 0.3, w: { aim: 1, rng: 0.9, hdl: 0.9, stb: 0.7, dmg: 0.6, rld: 0.5, mob: 0.4, surv: 0.5 } }),
    'pvp.6v6':   P({ label: 'Control 6v6', mode: 'pvp', roles: null, kill: 0.75, prec: 0.85, sus: 0, cc: 0, up: 0.35, w: { aim: 0.9, rng: 0.8, hdl: 0.9, stb: 0.6, dmg: 0.8, rld: 0.7, mob: 0.4, surv: 0.5 } }),
    'pvp.3v3':   P({ label: 'Trials 3v3', mode: 'pvp', roles: /Duel|Trials|KillChain|God/i, kill: 0.35, prec: 0.9, sus: 0, cc: 0, up: 0.25, w: { aim: 1, rng: 1, hdl: 0.9, stb: 0.8, dmg: 0.4, rld: 0.4, mob: 0.4, surv: 0.6 } }),
    'pvp.comp':  P({ label: 'Competitive', mode: 'pvp', roles: /Duel|KillChain|God/i, kill: 0.4, prec: 0.9, sus: 0, cc: 0, up: 0.25, w: { aim: 1, rng: 1, hdl: 0.9, stb: 0.8, dmg: 0.45, rld: 0.45, mob: 0.4, surv: 0.6 } }),
    'pvp.duel':  P({ label: 'Dueling', mode: 'pvp', roles: /Duel/i, kill: 0.2, prec: 0.9, sus: 0, cc: 0, up: 0.2, w: { aim: 1, rng: 1, hdl: 0.8, stb: 0.9, dmg: 0.3, rld: 0.3, surv: 0.5 } })
  };
  const MAIN = ['pve', 'pvp'];

  /* ===================== mechanics (estimates) =====================
     a = what triggers it: kill, pkill (precision kill), prec (precision hit), hit, pass (always on), combat,
         swap, stow, abil (ability use or kill), crouch, ads, still, slide, lowhp, near, pick (ammo/orb pickup), rld
     e = what it improves: dmg, rld, hdl, rng, aim, stb, ammo, auto (reloads itself), cc, surv, mob, abil
     t = timed buff (never treated as always on) */
  const M = (a, e, t) => ({ a, e: e.split(' '), t: !!t });
  const MECH = {
    rampage: M('kill', 'dmg', 1), killclip: M('kill', 'dmg', 1), outlaw: M('pkill', 'rld', 1), rapidhit: M('prec', 'rld stb', 1),
    feedingfrenzy: M('kill', 'rld', 1), subsistence: M('kill', 'ammo rld'), autoloadingholster: M('stow', 'auto'), overflow: M('pick', 'ammo'),
    reconstruction: M('pass', 'auto ammo'), enviousassassin: M('swap', 'ammo'), fourthtimesthecharm: M('prec', 'ammo'), tripletap: M('prec', 'ammo'),
    fieldprep: M('crouch', 'rld hdl'), threatdetector: M('near', 'rld hdl stb'), frenzy: M('combat', 'dmg rld hdl', 1), baitandswitch: M('swap', 'dmg', 1),
    explosivepayload: M('pass', 'dmg'), explosivelight: M('pick', 'dmg', 1), firefly: M('pkill', 'cc rld', 1), demolitionist: M('kill', 'abil rld'),
    adrenalinejunkie: M('abil', 'dmg hdl', 1), voltshot: M('kill', 'cc', 1), incandescent: M('kill', 'cc'), destabilizingrounds: M('kill', 'cc'),
    repulsorbrace: M('kill', 'surv', 1), chillclip: M('hit', 'cc'), joltingfeedback: M('hit', 'cc'), hatchling: M('pkill', 'cc'), headstone: M('pkill', 'cc'),
    eyeofthestorm: M('lowhp', 'aim hdl'), openingshot: M('pass', 'aim rng'), movingtarget: M('ads', 'aim mob'), snapshotsights: M('ads', 'hdl'),
    quickdraw: M('pass', 'hdl'), targetlock: M('hit', 'dmg'), vorpalweapon: M('pass', 'dmg'), elementalcapacitor: M('pass', 'rld stb hdl'),
    killingwind: M('kill', 'rng mob', 1), encore: M('kill', 'stb rng', 1), healclip: M('kill', 'surv', 1), dragonfly: M('pkill', 'cc'),
    cascadepoint: M('swap', 'dmg', 1), precisioninstrument: M('prec', 'dmg', 1), bipod: M('pass', 'ammo'), surrounded: M('near', 'dmg'),
    oneforall: M('hit', 'dmg', 1), swashbuckler: M('kill', 'dmg', 1), onslaught: M('kill', 'dmg', 1), desperatemeasures: M('kill', 'dmg', 1),
    attritionorbs: M('hit', 'abil'), collectiveaction: M('pick', 'dmg', 1), lonewolf: M('near', 'aim'), keepaway: M('near', 'rng rld'),
    zenmoment: M('hit', 'stb'), tapthetrigger: M('pass', 'stb'), underpressure: M('pass', 'stb'), perpetualmotion: M('slide', 'stb rld hdl'),
    slideshot: M('slide', 'rng rld'), slideways: M('slide', 'rld stb'), hipfiregrip: M('pass', 'aim stb'), pugilist: M('abil', 'hdl'),
    leadfromgold: M('pick', 'ammo'), shoottoloot: M('hit', 'ammo'), goldentricorn: M('kill', 'dmg', 1), kinetictremors: M('hit', 'cc dmg'),
    clusterbomb: M('pass', 'dmg'), chainreaction: M('kill', 'dmg cc'), harmony: M('swap', 'dmg', 1), enlightenedaction: M('hit', 'rld hdl'),
    strategist: M('abil', 'abil'), boxbreathing: M('still', 'dmg'), lastingimpression: M('pass', 'dmg'), clowncartridge: M('pass', 'ammo'),
    shieldbreaker: M('hit', 'dmg'), trenchbarrel: M('abil', 'dmg', 1), wellspring: M('kill', 'abil'), recombination: M('kill', 'dmg'),
    swordlogic: M('kill', 'dmg', 1), unrelenting: M('kill', 'surv'), graverobber: M('abil', 'rld'), thresh: M('kill', 'abil'), discord: M('kill', 'aim', 1),
    mulligan: M('hit', 'ammo'), rewindrounds: M('hit', 'ammo'), pulsemonitor: M('lowhp', 'hdl rld'), ambitiousassassin: M('kill', 'ammo'),
    focusedfury: M('prec', 'dmg', 1), adaptivemunitions: M('hit', 'dmg'), sympatheticarsenal: M('kill', 'auto'), underover: M('hit', 'dmg'),
    gutshotstraight: M('pass', 'dmg'), reservoirburst: M('pass', 'dmg'), compulsivereloader: M('rld', 'hdl'), fragilefocus: M('pass', 'rng'),
    nodistractions: M('ads', 'surv'), successfulwarmup: M('kill', 'hdl', 1), tunnelvision: M('kill', 'aim', 1), dangerzone: M('pass', 'dmg'),
    fullcourt: M('pass', 'dmg'), rimestealer: M('kill', 'surv'), disruptionbreak: M('hit', 'dmg', 1), closetomelee: M('abil', 'abil'),
    bewilderingburst: M('hit', 'cc'), pugilistic: M('abil', 'hdl'), timeslastinglight: M('pass', 'dmg'), dualloader: M('rld', 'ammo'),
    loosechange: M('kill', 'abil'), heatingup: M('kill', 'stb aim', 1), killingtally: M('kill', 'dmg'), pointblank: M('near', 'dmg'),
    rollingstorm: M('kill', 'cc', 1), elementalhoning: M('swap', 'dmg', 1)
  };
  const NO_PREC = /rocket launcher|grenade launcher|sword|glaive/i;
  function reliability(a, prof, wtype){
    const pvp = prof.mode === 'pvp';
    switch (a){
      case 'kill': return prof.kill;
      case 'pkill': return NO_PREC.test(wtype) ? 0 : prof.kill * prof.prec;
      case 'prec': return NO_PREC.test(wtype) ? 0 : prof.prec;
      case 'hit': case 'pass': return 1;
      case 'combat': return pvp ? 0.7 : 0.95;
      case 'swap': return pvp ? 0.4 : (prof.sus > 0.7 ? 0.9 : 0.7);
      case 'stow': return pvp ? 0.5 : 0.85;
      case 'abil': return 0.6;
      case 'rld': return 0.8;
      case 'crouch': case 'still': return pvp ? 0.45 : 0.75;
      case 'ads': return pvp ? 0.95 : 0.9;
      case 'slide': return pvp ? 0.7 : 0.4;
      case 'lowhp': return pvp ? 0.5 : 0.25;
      case 'near': return pvp ? 0.45 : 0.6;
      case 'pick': return pvp ? 0.4 : 0.7;
      default: return 0.6;
    }
  }
  function perkValue(k, prof, wtype){
    const m = MECH[k]; if (!m) return null;
    let v = 0; for (const e of m.e) v += prof.w[e] || 0;
    v = Math.min(1, v / 1.2);
    const rel = reliability(m.a, prof, wtype);
    const up = m.t ? (m.a === 'kill' || m.a === 'pkill' ? Math.min(1, rel + 0.1) : Math.max(prof.up, 0.5)) : 1;   // timed buffs are never always on
    return v * rel * up;
  }
  // Versioned synergy rules: each returns [delta, explanation] or null.
  const RULES = [
    { id: 'S1', name: 'Kill chain', test: (A, B, p) => (A.a === 'kill' || A.a === 'pkill' || A.a === 'prec') && (A.e.includes('rld') || A.e.includes('ammo')) && (B.a === 'kill') && B.e.includes('dmg')
        ? [0.15 * p.kill, 'Reload or ammo on kills feeds the damage buff on kills, so the loop keeps going while enemies keep dying.'] : null },
    { id: 'S2', name: 'Sustained damage', test: (A, B, p) => (A.e.includes('auto') || A.e.includes('ammo')) && B.e.includes('dmg') && !['kill', 'pkill'].includes(B.a)
        ? [0.15 * p.sus, 'One perk keeps the magazine full and the other raises damage without needing kills: good for long damage windows.'] : null },
    { id: 'S3', name: 'Two kill gates', test: (A, B, p) => ['kill', 'pkill'].includes(A.a) && ['kill', 'pkill'].includes(B.a)
        ? [-0.12 * (1 - p.kill), 'Both perks need kills to start. Weaker where kills are rare (boss damage, 3v3).'] : null },
    { id: 'S4', name: 'Verb and reload', test: (A, B, p) => A.e.includes('cc') && (B.e.includes('rld') || B.e.includes('ammo'))
        ? [0.1 * p.cc, 'Crowd control from one perk plus reload or ammo from the other: steady add clear.'] : null },
    { id: 'S5', name: 'Neutral game', test: (A, B, p) => p.mode === 'pvp' && ['pass', 'ads', 'hit'].includes(A.a) && ['pass', 'ads', 'hit'].includes(B.a) && A.e.some(e => ['aim', 'rng', 'hdl', 'stb'].includes(e)) && B.e.some(e => ['aim', 'rng', 'hdl', 'stb'].includes(e))
        ? [0.1, 'Both perks help the first shot of a fight with no kill needed.'] : null }
  ];
  function mechScore(a, b, prof, wtype){
    const va = perkValue(a, prof, wtype), vb = perkValue(b, prof, wtype);
    const why = [], unknown = [];
    if (va === null) unknown.push(a); if (vb === null) unknown.push(b);
    let s = ((va ?? 0.45) + (vb ?? 0.45)) / 2;
    const A = MECH[a], B = MECH[b];
    if (A && B) for (const r of RULES){ for (const [x, y] of [[A, B], [B, A]]){ const hit = r.test(x, y, prof); if (hit){ s += hit[0]; why.push({ id: r.id, name: r.name, d: hit[0], t: hit[1] }); break; } } }
    for (const [k, m] of [[a, A], [b, B]]) if (m && m.a === 'pkill' || m && m.a === 'prec') if (NO_PREC.test(wtype)) why.push({ id: 'S0', name: 'No precision', d: 0, t: 'This weapon type has no precision hits, so a precision perk does little.' });
    return { s: Math.max(0, Math.min(1, s)), why, unknown };
  }

  /* ===================== scoring one roll ===================== */
  function recsFor(prep, recs, prof){
    const tagged = prep.tagged;
    const fits = r => (!r.mode && !tagged) || r.mode === 'both' || r.mode === prof.mode || (!r.mode && tagged && false);
    let list = recs.filter(fits), fallback = false;
    if (prof.roles){ const sub = list.filter(r => prof.roles.test(r.roles)); if (sub.length) list = sub; else fallback = true; }
    return { list, fallback };
  }
  // How a rec matches a perk set: weighted share of its columns the set covers
  function colMatch(rec, have){
    let w = 0, hit = 0; const miss = [];
    for (const c of ['b', 'm', 't1', 't2', 'tx', 'o']){
      const s = rec.cols[c]; if (!s) continue;
      const wt = c === 'tx' ? 0.35 : COLW[c]; w += wt;
      if ([...s].some(x => have.has(x))) hit += wt; else miss.push(c);
    }
    return w ? { f: hit / w, miss } : { f: rec.whole ? 1 : 0, miss };
  }
  const traitSets = r => [r.cols.t1, r.cols.t2, r.cols.tx].filter(Boolean);
  // trait pairs this perk set can make and how many curators back each one
  function pairSupport(list, have){
    const pairs = new Map();
    for (const r of list){
      const sets = traitSets(r).map(s => [...s].filter(x => have.has(x)));
      let combos = [];
      if (r.cols.t1 && r.cols.t2){ for (const a of sets[0]) for (const b of sets[1]) if (a !== b) combos.push([a, b]); }
      else if (r.cols.tx){ for (const a of sets[0]) combos.push([a, '']); }
      for (const [a, b] of combos){
        const k = [a, b].filter(Boolean).sort().join('+');
        let p = pairs.get(k); if (!p){ p = { a, b, cur: new Set(), recs: [] }; pairs.set(k, p); }
        p.cur.add(r.cur); p.recs.push(r);
      }
    }
    return [...pairs.values()].sort((x, y) => y.cur.size - x.cur.size);
  }
  // Score one profile for one roll. sel = perks currently selected (null when unknown), have = selected + selectable
  function scoreProfile(prep, recs, prof, item, wtype){
    const { list, fallback } = recsFor(prep, recs, prof);
    if (!list.length) return null;
    const curators = new Set(list.map(r => r.cur));
    const run = set => {
      let best = null;
      for (const r of list){ const m = colMatch(r, set); if (!best || m.f > best.f || (m.f === best.f && r.god && !best.r.god)) best = { f: m.f, miss: m.miss, r }; }
      const pairs = pairSupport(list, set);
      let top = pairs[0] || null, mech = null;
      // among the best-backed pairs, the one whose mechanics fit this activity best
      if (pairs.length){
        const n = pairs[0].cur.size;
        let bestS = -1;
        for (const p of pairs.filter(p => p.cur.size === n).slice(0, 12)){ const ms = mechScore(p.a, p.b || p.a, prof, wtype); if (ms.s > bestS){ bestS = ms.s; top = p; mech = ms; } }
      }
      const support = top ? top.cur.size : 0;
      // weighted by source trust: each curator counts once, at the highest trust of the lists they appear in
      let supW = 0;
      if (top) for (const c of top.cur) supW += Math.max(...top.recs.filter(r => r.cur === c).map(r => trustOf(r.list)));
      const supN = Math.min(1, supW / Math.min(3, curators.size));
      const mechS = mech ? mech.s : 0.45;
      const score = Math.round(100 * (0.45 * best.f + 0.30 * supN + 0.25 * mechS));
      return { score, colFrac: best.f, miss: best.miss, rec: best.r, pair: top, support, mech };
    };
    const ach = run(item.have), selR = item.sel ? run(item.sel) : null;
    // confidence: for a roll curators back, how many back it; for a roll nobody backs, how many curators rated the weapon
    // (three curators covering a weapon and none picking this roll is a confident "no")
    const lvl = n => n >= 3 ? 3 : n === 2 ? 2 : n === 1 ? 1 : 0;
    const conf0 = ach.support ? lvl(ach.support) : lvl(curators.size);
    const conf = Math.max(0, conf0 - (fallback ? 1 : 0));
    return { id: prof.id, label: prof.label, mode: prof.mode, score: ach.score, selected: selR ? selR.score : null, best: ach, sel: selR, curators: curators.size, fallback,
      conf: ['none', 'low', 'medium', 'high'][conf] };
  }
  // the best complete roll for an activity: most backed trait pair, then the most backed perk in each other column
  function bestRolls(prep, recs, prof, have, max){
    const { list, fallback } = recsFor(prep, recs, prof);
    const all = new Set(); list.forEach(r => traitSets(r).forEach(s => s.forEach(x => all.add(x))));
    const pairs = pairSupport(list, all).slice(0, max || 3);
    return { fallback, rolls: pairs.map(p => {
      const cols = {};
      for (const c of ['b', 'm', 'o']){
        const cnt = new Map();
        for (const r of p.recs) if (r.cols[c]) for (const x of r.cols[c]){ const s = cnt.get(x) || new Set(); s.add(r.cur); cnt.set(x, s); }
        const ranked = [...cnt].sort((x, y) => y[1].size - x[1].size);
        if (ranked.length) cols[c] = ranked.slice(0, 2).map(([k, s]) => ({ k, n: s.size, own: have ? have.has(k) : null }));
      }
      return { a: p.a, b: p.b, curators: [...p.cur], n: p.cur.size, cols, own: have ? [p.a, p.b].filter(Boolean).every(x => have.has(x)) : null,
        missing: have ? [p.a, p.b].filter(x => x && !have.has(x)) : [] };
    }) };
  }

  /* ===================== provisional estimates =====================
     For weapons no curator has rated yet: every trait pair the perk pool allows, ranked by the mechanics model only.
     Always labelled as an engine estimate, never as a community pick, and never turns a verdict into Keep or Dismantle. */
  const EST_PROFILES = ['pve', 'pve.boss', 'pve.adds', 'pvp', 'pvp.3v3'];
  function provisional(pool, wtype, ids, max, label){
    if (!pool) return null;
    const t1 = [...(pool.t1 || [])], t2 = [...(pool.t2 || pool.t1 || [])];
    if (!t1.length || !t2.length) return null;
    const out = {};
    for (const id of ids || EST_PROFILES){
      const prof = Object.assign({ id }, PROFILES[id]); if (!prof.mode) continue;
      const seen = new Set(), list = [];
      for (const a of t1) for (const b of t2){
        if (a === b) continue; const k = [a, b].sort().join('+'); if (seen.has(k)) continue; seen.add(k);
        const m = mechScore(a, b, prof, wtype || '');
        if (m.unknown.length >= 2) continue;          // nothing known about either perk: no estimate
        list.push({ a, b, an: label ? label(a) : a, bn: label ? label(b) : b, s: Math.round(100 * m.s), why: m.why.map(w => w.id), unknown: m.unknown });
      }
      list.sort((x, y) => y.s - x.s || x.unknown.length - y.unknown.length);
      if (list.length) out[id] = list.slice(0, max || 3);
    }
    return Object.keys(out).length ? { engine: VERSION, mech: MECH_VERSION, rules: RULES_VERSION, p: out } : null;
  }

  /* ===================== the public entry =====================
     item: { hash, have: Set<normName>, sel: Set<normName>|null, name, type, tier, locked, crafted, adept, mine, tags, copies }
     ctx:  { wl, nameOf, typeOf, pool?: {col: Set<normName>}, profiles?: [ids] } */
  function rate(item, ctx){
    const prep0 = prepare(item.hash, ctx.wl, ctx.nameOf, ctx.typeOf);
    let prep = prep0, borrowed = '';
    // reissues and adept copies: rolls listed only for another version of the same weapon
    if ((!prep || !prep.recs.length) && ctx.siblings){ for (const h of ctx.siblings(item)){ const p2 = prepare(h, ctx.wl, ctx.nameOf, ctx.typeOf); if (p2 && p2.recs.length){ prep = p2; borrowed = h; break; } } }
    const v = validate(prep, ctx.pool);
    const recs = borrowed ? v.recs.map(r => Object.assign({}, r, { cols: prune(r.cols, item.have) })) : v.recs;
    const res = { engine: VERSION, mech: MECH_VERSION, rules: RULES_VERSION, hash: item.hash, borrowed, checked: v.checked, invalid: v.invalid,
      dupes: prep ? prep.dupes : 0, lines: prep ? prep.lines : 0, recCount: recs.length, profiles: {}, standing: null, verdict: 'review', reasons: [], protect: [] };
    if (item.tier === 6){ res.verdict = 'exotic'; res.reasons.push('Exotic: perks are fixed, kept out of roll scoring.'); return res; }
    const ids = ctx.profiles || Object.keys(PROFILES);
    for (const id of ids){ const prof = Object.assign({ id }, PROFILES[id]); const s = prep && recs.length ? scoreProfile(prep, recs, prof, item, item.type || '') : null; if (s){ if (borrowed) s.conf = s.conf === 'high' ? 'medium' : s.conf === 'medium' ? 'low' : s.conf; res.profiles[id] = s; } }
    // weapon standing: separate from this roll
    const cov = m => prep ? new Set(prep.recs.filter(r => r.mode === m || r.mode === 'both' || (!r.mode && !prep.tagged)).map(r => r.cur)).size : 0;
    res.standing = { aegis: prep ? prep.aegis : '', pveCurators: cov('pve'), pvpCurators: cov('pvp') };
    // trash lists: a curator said this exact roll (or the whole weapon) is junk
    // no curator picks for any activity: say so, and offer the engine's estimate (never a verdict)
    if (!Object.keys(res.profiles).length){
      const iw = intelFor(item.hash);
      res.provisional = (ctx.pool && provisional(ctx.pool, item.type, null, 3, ctx.label)) || (iw && iw.prov) || null;
    }
    const iw2 = intelFor(item.hash); if (iw2 && iw2.ch) res.changed = iw2.ch;
    // a Bungie sandbox change that touches this weapon waits for a person (ops: requires administrator review)
    if (iw2 && iw2.mr) res.maintReview = true;
    const trashHit = prep && prep.trash.find(t => !t.names.length || t.names.every(n => item.have.has(n)));
    // protections: never suggest dismantling these
    if (item.locked) res.protect.push('locked');
    if (item.mine) res.protect.push('matches your own god roll');
    if (item.tags && /favorite|keep/i.test(item.tags)) res.protect.push('tagged ' + item.tags);
    if (item.crafted) res.protect.push('crafted');
    if (item.adept) res.protect.push('adept or timelost');
    if (item.copies === 1) res.protect.push('your only copy');
    const main = MAIN.map(id => res.profiles[id]).filter(Boolean);
    const bestP = Object.values(res.profiles).sort((a, b) => b.score - a.score)[0];
    const bestMain = main.sort((a, b) => b.score - a.score)[0];
    const top = bestP;
    if (item.mine){ res.verdict = 'keep'; res.reasons.push('Matches your own saved god roll.'); }
    else if (!top){ res.verdict = 'review'; res.reasons.push(prep && prep.lines ? 'Recommendations exist but none fit this weapon\'s perks.' : 'No curator has rated this weapon yet.');
      const pv = res.provisional && (res.provisional.p.pve || res.provisional.p.pvp);
      if (pv) res.reasons.push('Engine estimate (perk mechanics only, not a community pick): ' + pv[0].an + ' + ' + pv[0].bn + '. It changes to curator picks as soon as a trusted list rates this weapon.'); }
    else {
      const sel = top.selected ?? top.score;
      // a full match has to pin both traits; a pick that names one trait ("X with anything") needs two curators,
      // and a pick with no traits at all (barrel or masterwork only) never counts as a full roll
      const full = r => r && r.colFrac >= 0.99 && r.support >= 1 && r.rec &&
        ((r.rec.cols.t1 && r.rec.cols.t2) || (r.rec.cols.tx && r.support >= 2));
      const exact = full(top.sel);
      const exactAch = full(top.best);
      const confTxt = top.conf === 'high' ? '' : ' (' + top.conf + ' confidence)';
      if (exact && top.conf !== 'none') { res.verdict = 'keep'; res.god = true; res.reasons.push('Selected perks match a ' + top.label + ' roll backed by ' + top.sel.support + ' curator' + (top.sel.support > 1 ? 's' : '') + confTxt + '.'); }
      else if (exactAch && top.conf !== 'none') { res.verdict = 'keep'; res.god = true; res.reasons.push('Can be set to a full ' + top.label + ' roll backed by ' + top.best.support + ' curator' + (top.best.support > 1 ? 's' : '') + confTxt + ': switch the perks shown.'); }
      else if (top.score >= 80 && top.best.support >= 2) { res.verdict = 'keep'; res.reasons.push('Close to a strong ' + top.label + ' roll (' + top.score + '/100) that ' + top.best.support + ' curators back.'); }
      else if (top.score >= 55 || top.curators < 2) { res.verdict = 'review'; res.reasons.push(top.score >= 55 ? 'Partly matches what curators recommend for ' + top.label + '.' : 'Only ' + top.curators + ' curator rated this weapon: not enough to call it junk.'); }
      else { res.verdict = 'dismantle'; res.reasons.push('Far from every recommended roll in every activity (best ' + top.score + '/100 for ' + top.label + ').'); }
      void sel; void bestMain;
    }
    if (trashHit && res.verdict !== 'keep'){ res.verdict = 'dismantle'; res.reasons.unshift('On ' + (trashHit.cur || 'a') + ' trash list.'); }
    if (res.verdict === 'dismantle' && res.protect.length){ res.verdict = 'review'; res.reasons.push('Protected (' + res.protect.join(', ') + '), so not marked for dismantling.'); }
    return res;
  }
  function prune(cols, have){ const out = {}; for (const c in cols){ const s = new Set([...cols[c]].filter(x => have.has(x))); out[c] = s.size ? s : cols[c]; } return out; }

  // Same compact shape as rating.js modeSplit, so every page's graphs and labels keep working:
  // { pve: [overall, pairSupport%, columnMatch%, curatorsBacking, trashListed] | null, pvp: [...] | null, aegis, v2: {...} }
  function split(hash, have, nameOf, typeOf, wl, extra){
    const item = Object.assign({ hash, have, sel: null, type: '' }, extra || {});
    const r = rate(item, { wl, nameOf, typeOf, profiles: Object.keys(PROFILES) });
    const out = { aegis: r.standing ? r.standing.aegis : '' };
    for (const m of MAIN){
      const p = r.profiles[m];
      out[m] = p ? [p.score, Math.round(100 * Math.min(1, p.best.support / Math.min(3, p.curators))), Math.round(100 * p.best.colFrac), p.best.support, 0] : null;
    }
    const prep = prepare(hash, wl, nameOf, typeOf);
    if (prep && prep.trash.some(t => !t.names.length || t.names.every(n => have.has(n)))) for (const m of MAIN) if (out[m]) out[m][4] = prep.trash.some(t => (!t.mode || t.mode === m || t.mode === 'both') && (!t.names.length || t.names.every(n => have.has(n)))) ? 1 : 0;
    out.v2 = { c: Object.fromEntries(Object.entries(r.profiles).map(([k, p]) => [k, [p.score, p.conf[0]]])), v: r.verdict };
    return out;
  }

  /* ===================== explanation panel ===================== */
  const h = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const CONF = { high: ['High', 'hi'], medium: ['Medium', 'md'], low: ['Low', 'lo'], none: ['None', 'no'] };
  function whyHtml(item, ctx, opts){
    opts = opts || {};
    const r = rate(item, ctx), prep = prepare(r.borrowed || item.hash, ctx.wl, ctx.nameOf, ctx.typeOf);
    const lab = k => (prep && prep.label[k]) || k;
    const ids = Object.keys(PROFILES).filter(id => r.profiles[id]);
    if (r.verdict === 'exotic') return '<div class="why2"><p class="dim-lbl">Exotic: fixed perks, not scored against rolls.</p></div>';
    const vtxt = { keep: 'Keep', review: 'Review', dismantle: 'Dismantle candidate' }[r.verdict] || 'Review';
    // opts.detail: shown under the unified summary (weaponeval.js), which owns the verdict; this part is the curator detail
    let html = opts.detail ? '<div class="why2"><details class="ev-more why-cur" data-sec="curator"><summary class="why-h"><b>Curator detail by activity</b></summary>'
      : '<div class="why2"><div class="why-h"><b>Why this roll?</b><span class="wv ' + r.verdict + '">' + vtxt + (r.god ? ' · god roll' : '') + '</span></div>' +
      '<ul class="why-r">' + r.reasons.map(x => '<li>' + h(x) + '</li>').join('') + '</ul>';
    // 05L: under the unified summary each part is a folded section; nothing is removed
    const fold = (sec, title) => { if (opts.detail) html += '<details class="ev-more" data-sec="' + sec + '"><summary>' + title + '</summary>'; };
    const end = () => { if (opts.detail) html += '</details>'; };
    if (ids.length){
      fold('activity', 'Recommended rolls by activity');
      html += '<p class="dim-lbl why-scale">Curator match: how closely the perks follow curator picks (0 to 100). A different measure from the roll score above, which also weighs perk mechanics and stats.</p>' +
        '<table class="why-t"><tr><th>Activity</th><th title="Curator match with the perks this copy can select">Best here</th><th title="Curator match with the perks selected right now">Selected</th><th>Confidence</th><th>Backed by</th></tr>' +
        ids.map(id => { const p = r.profiles[id], c = CONF[p.conf]; return '<tr class="' + (id.includes('.') ? 'sub' : 'main') + '"><td>' + h(p.label) + (p.fallback ? ' <i title="No curator tagged a roll for this activity, so general ' + (p.mode === 'pve' ? 'PvE' : 'PvP') + ' picks are used">≈</i>' : '') + '</td><td><b>' + p.score + '</b></td><td>' + (p.selected ?? '–') + '</td><td><span class="cf ' + c[1] + '">' + c[0] + '</span></td><td>' + p.best.support + ' of ' + p.curators + '</td></tr>'; }).join('') + '</table>';
      end();
      fold('alts', 'Best and alternative rolls');
      // best complete rolls per main activity
      for (const id of opts.rolls || ['pve', 'pve.boss', 'pve.adds', 'pvp', 'pvp.3v3']){
        if (!r.profiles[id]) continue;
        const prof = Object.assign({ id }, PROFILES[id]);
        const v = validate(prep, ctx.pool);
        const br = bestRolls(prep, r.borrowed ? v.recs.map(x => Object.assign({}, x, { cols: prune(x.cols, item.have) })) : v.recs, prof, item.have, 3);
        if (!br.rolls.length) continue;
        html += '<div class="why-roll"><div class="why-rh">' + h(prof.label) + (br.fallback ? ' <i>(general ' + prof.mode.toUpperCase() + ' picks)</i>' : '') + '</div>' + br.rolls.map((x, i) => {
          const chip = (k, kind) => '<span class="pk ' + kind + (item.have.has(k) ? ' own' : ' miss') + '" title="' + (item.have.has(k) ? 'This copy has it' : 'This copy can\'t roll it') + '">' + h(lab(k)) + '</span>';
          const other = ['b', 'm', 'o'].map(c => (x.cols[c] || []).map((o, j) => chip(o.k, j === 0 ? 'best' : 'alt')).join('')).join('');
          const ms = mechScore(x.a, x.b || x.a, prof, item.type || '');
          return '<div class="why-c' + (i === 0 ? ' top' : '') + '"><span class="rk">' + (i === 0 ? 'Best' : 'Alt ' + i) + '</span>' + chip(x.a, i === 0 ? 'best' : 'alt') + (x.b ? chip(x.b, i === 0 ? 'best' : 'alt') : '') + other +
            '<span class="cn" title="' + h(x.curators.join(', ')) + '">' + x.n + ' curator' + (x.n === 1 ? '' : 's') + '</span>' +
            (ms.why.length ? '<div class="syn">' + ms.why.map(w => '<span title="Rule ' + w.id + ' (' + RULES_VERSION + ')">' + (w.d < 0 ? '▼ ' : '▲ ') + h(w.t) + '</span>').join('') + '</div>' : '') +
            (ms.unknown.length ? '<div class="syn est">Mechanics not tagged yet: ' + ms.unknown.map(k => h(lab(k))).join(', ') + '</div>' : '') + '</div>';
        }).join('') + '</div>';
      }
      end();
    }
    const adv = r.provisional || (r.changed && r.changed.length);
    if (adv) fold('advanced', 'Advanced curator analysis');
    if (r.provisional){
      html += '<div class="why-est"><div class="why-rh">Engine estimate <span class="estb" title="Ranked by the mechanics model ' + h(r.provisional.mech) + ' only. No curator has rated this weapon yet.">not a community pick</span></div>' +
        Object.entries(r.provisional.p).map(([id, list]) => '<div class="why-c"><span class="rk">' + h((PROFILES[id] || {}).label || id) + '</span>' +
          list.map((x, i) => '<span class="pk ' + (i ? 'alt' : 'best') + ' estp" title="Estimate ' + x.s + '/100' + (x.unknown.length ? ', some perks not tagged yet' : '') + '">' + h(x.an) + ' + ' + h(x.bn) + '</span>').join('') + '</div>').join('') + '</div>';
    }
    if (r.changed && r.changed.length){
      html += '<div class="why-chg"><div class="why-rh">What changed</div><ul class="why-r">' + r.changed.slice(0, 4).map(c => '<li><span class="dim-lbl">' + h((c.at || '').slice(0, 10)) + '</span> ' + h(c.why) + (c.before ? ' <span class="dim-lbl">Before: ' + h(c.before) + '</span>' : '') + '</li>').join('') + '</ul></div>';
    }
    if (adv) end();
    const st = r.standing || {};
    fold('sources', 'Methodology and data sources');
    html += '<div class="why-f"><span><b>Weapon standing</b> (not this roll): ' + (st.aegis ? 'Aegis ' + h(st.aegis) + ' tier · ' : '') + st.pveCurators + ' PvE and ' + st.pvpCurators + ' PvP curators recommend it</span>' +
      '<span><b>Data</b>: ' + r.recCount + ' distinct recommendations from ' + r.lines + ' list lines' + (r.dupes ? ' (' + r.dupes + ' duplicates merged)' : '') + (r.checked ? ', checked against the perk pool' + (r.invalid ? ' (' + r.invalid + ' impossible dropped)' : '') : '') + (r.borrowed ? ', borrowed from another version of this weapon' : '') + '</span>' +
      '<span><b>Sources</b>: ' + h(((ctx.wl && ctx.wl.sources) || []).join(', ')) + (ctx.fresh ? ' · lists from ' + h(ctx.fresh) : '') + ' · mechanics ' + MECH_VERSION + ' (estimate)</span>' +
      (r.protect.length ? '<span><b>Protected</b>: ' + h(r.protect.join(', ')) + '</span>' : '') + '<span class="dim-lbl">Engine ' + VERSION + '. Scores: 45% match to a curated roll, 30% curator agreement on the trait pair, 25% mechanics fit (estimate).</span></div>';
    end();
    return html + (opts.detail ? '</details></div>' : '</div>');
  }

  window.RollEngine = { VERSION, MECH_VERSION, RULES_VERSION, SOURCES, PROFILES, MECH, RULES, enabled, norm, curatorOf, roleText, colOf, prepare, validate, rate, split, bestRolls, mechScore, whyHtml,
    setTrust, setIntel, intelFor, provisional, EST_PROFILES, intel: () => INTEL, reliability, perkValue };
})();
