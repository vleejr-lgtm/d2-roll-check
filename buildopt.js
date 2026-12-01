/* Build Creator and Armor Optimizer glue (window.BuildOpt, Task 05D). Pure: no DOM, no requests, no storage of its own
   (the settings store works on the Storage object it is given). Needs modrules.js and armoroptimizer.js; the search,
   the stat model and every number come from them (ArmorOptimizer.solve / run): this file never scores anything itself.
   Also require()d by tests/buildopt_tests.js. See docs/build-creator.md.

   What is here: the optimizer settings model (v 1, per account and class), activity presets (transparent starting
   points, not a meta), settings to engine request, settings to and from a saved build (stat targets, exotic, set
   bonuses, pins, upgrades, the extra optimizer choices), a result to a new build, the stat breakdown of a build or of
   equipped armor through the engine with the five pieces pinned, comparisons, sorting, energy left per piece, mod data
   from manifest definitions, and ranked suggestions when nothing matches (applied only when you accept one). */
(function(root){
  'use strict';
  const A = () => root.ArmorOptimizer, R = () => root.ModRules;
  const VERSION = 'bopt-1.0.0', SV = 1;
  const STATS = ['Weapons', 'Health', 'Class', 'Grenade', 'Super', 'Melee'];
  const SLOTS = ['helmet', 'arms', 'chest', 'legs', 'class'];
  const OBJ = ['priority', 'total', 'balanced'];
  const EXO = ['optional', 'none', 'any', 'hash'];
  const MW = ['current', 'assume', 'assume-legendary'];
  const TUNE = ['off', 'current', 'optimize'];
  const SUBC = ['equipped', 'none', 'build'];
  const SORTS = ['objective', 'power', 'changes', 'energy'];
  const LOCS = ['char', 'vault', 'pm'];
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const int = (v, a, b, d) => { const n = Math.round(+v); return Number.isFinite(n) && v !== '' && v != null ? clamp(n, a, b) : d; };
  const strId = v => v == null ? null : /^[A-Za-z0-9_-]{1,40}$/.test(String(v)) ? String(v) : null;

  /* ---------- activity presets ----------
     Starting points with their reasons, never a guaranteed meta. Basis: the community stat priorities recorded with
     Armor Triage (CLAUDE.md, Nov 2026): PvE Weapons is the most useful stat, Class + Weapons for high tier raids,
     Class + Melee for high tier solo, Super + Grenade for regular raids, Health mostly ignored in PvE; PvP Weapons 150+,
     then Super 70 to 100, then Health 120 to 150. Minimums are editable and only ever applied when you pick a preset. */
  const PRESETS = [
    { id: 'control', name: 'Control (casual PvP)', mode: 'pvp', order: ['Weapons', 'Super', 'Health', 'Class', 'Grenade', 'Melee'], mins: { Weapons: 100, Super: 50 },
      why: 'PvP: Weapons first, then Super, then Health. Lower floors than competitive play.' },
    { id: 'competitive', name: 'Competitive / Trials', mode: 'pvp', order: ['Weapons', 'Health', 'Super', 'Class', 'Grenade', 'Melee'], mins: { Weapons: 150, Health: 120, Super: 70 },
      why: 'PvP: Weapons 150+, Super 70 to 100, Health 120 to 150 (published PvP priorities).' },
    { id: 'raid', name: 'Raid (regular)', mode: 'pve', order: ['Super', 'Grenade', 'Weapons', 'Class', 'Melee', 'Health'], mins: { Super: 100, Grenade: 100 },
      why: 'PvE: Super + Grenade for regular raids; Health mostly ignored in PvE.' },
    { id: 'raid-high', name: 'Raid (high tier) / Grandmaster', mode: 'pve', order: ['Class', 'Weapons', 'Grenade', 'Super', 'Melee', 'Health'], mins: { Class: 100, Weapons: 100 },
      why: 'PvE: Class + Weapons for high tier raids and Grandmasters.' },
    { id: 'boss', name: 'Boss DPS', mode: 'pve', order: ['Weapons', 'Super', 'Grenade', 'Class', 'Melee', 'Health'], mins: { Weapons: 150, Super: 100 },
      why: 'PvE: Weapons + Super (Powerhouse is the consensus endgame DPS archetype).' },
    { id: 'solo', name: 'Solo high tier', mode: 'pve', order: ['Class', 'Melee', 'Weapons', 'Grenade', 'Super', 'Health'], mins: { Class: 100, Melee: 100 },
      why: 'PvE: Class + Melee for high tier solo content.' },
    { id: 'adclear', name: 'Add clear', mode: 'pve', order: ['Grenade', 'Class', 'Melee', 'Weapons', 'Super', 'Health'], mins: { Grenade: 120 },
      why: 'Assumption: ability uptime (Grenade first) for clearing adds. Not from a published guide.' },
  ];
  const presetOf = id => PRESETS.find(p => p.id === id) || null;

  /* ---------- settings (v 1) ---------- */
  function defaults(cls){
    return { v: SV, cls: [0, 1, 2].includes(+cls) ? +cls : 2, preset: null, order: STATS.slice(), stats: Object.fromEntries(STATS.map(s => [s, { min: 0, max: 200, ignore: false }])),
      objective: 'priority', strict: false, exotic: { mode: 'optional', hash: null }, pinned: [], excluded: [], sets: {}, minTier: 0, minPower: 0,
      locations: LOCS.slice(), includeLegacy: false, archetypes: [], search: '', autoMods: true, requiredMods: [], upgrades: { masterwork: 'current', tuning: 'current' },
      subclass: 'equipped', includeConditional: false, results: 10, sort: 'objective', prefer: [], autoRun: true };
  }
  function normalizeSettings(s, cls){
    const d = defaults(isObj(s) && [0, 1, 2].includes(+s.cls) ? +s.cls : cls);
    if (!isObj(s)) return d;
    const order = (Array.isArray(s.order) ? s.order : []).filter((x, i, a) => STATS.includes(x) && a.indexOf(x) === i);
    for (const x of STATS) if (!order.includes(x)) order.push(x);
    d.order = order;
    for (const x of STATS){ const c = isObj(s.stats) && isObj(s.stats[x]) ? s.stats[x] : {};
      d.stats[x] = { min: int(c.min, 0, 200, 0), max: int(c.max, 0, 200, 200), ignore: !!c.ignore }; }
    d.preset = presetOf(s.preset) ? s.preset : null;
    d.objective = OBJ.includes(s.objective) ? s.objective : 'priority';
    d.strict = !!s.strict;
    const ex = isObj(s.exotic) ? s.exotic : {};
    d.exotic = { mode: EXO.includes(ex.mode) ? ex.mode : 'optional', hash: Number.isInteger(+ex.hash) && +ex.hash > 0 ? +ex.hash : null };
    if (d.exotic.mode === 'hash' && !d.exotic.hash) d.exotic.mode = 'optional';
    // 05H: an exotic class item's perk pair (intrinsic plug hashes). Only with a specific exotic, and only when set, so
    // settings saved before 05H normalize (and reach the engine) exactly as they did
    const pk = d.exotic.mode === 'hash' && Array.isArray(ex.perks) ? [...new Set(ex.perks.map(Number).filter(h => Number.isInteger(h) && h > 0))].slice(0, 2) : [];
    if (pk.length) d.exotic.perks = pk;
    const ids = a => Array.isArray(a) ? [...new Set(a.map(strId).filter(Boolean))].slice(0, 50) : [];
    d.pinned = ids(s.pinned); d.excluded = ids(s.excluded).filter(x => !d.pinned.includes(x));
    d.sets = {}; if (isObj(s.sets)) for (const k of Object.keys(s.sets).slice(0, 3)){ const n = +s.sets[k]; if ((n === 2 || n === 4) && k.length <= 80) d.sets[k] = n; }
    d.minTier = int(s.minTier, 0, 5, 0); d.minPower = int(s.minPower, 0, 9999, 0);
    d.locations = Array.isArray(s.locations) ? LOCS.filter(l => s.locations.includes(l)) : LOCS.slice();
    if (!d.locations.length) d.locations = LOCS.slice();
    d.includeLegacy = !!s.includeLegacy;
    d.archetypes = Array.isArray(s.archetypes) ? s.archetypes.filter(a => A() && A().ARCH[a]).slice(0, 12) : [];
    d.search = String(s.search || '').slice(0, 80);
    d.autoMods = s.autoMods !== false;
    d.requiredMods = Array.isArray(s.requiredMods) ? s.requiredMods.map(h => +h).filter(h => Number.isInteger(h) && h > 0).slice(0, 15) : [];   // 05F: 15 = three mod sockets on each of five pieces; duplicates are kept
    const up = isObj(s.upgrades) ? s.upgrades : {};
    d.upgrades = { masterwork: MW.includes(up.masterwork) ? up.masterwork : 'current', tuning: TUNE.includes(up.tuning) ? up.tuning : 'current' };
    d.subclass = SUBC.includes(s.subclass) ? s.subclass : 'equipped';
    d.includeConditional = !!s.includeConditional;
    d.results = int(s.results, 1, 50, 10);
    d.sort = SORTS.includes(s.sort) ? s.sort : 'objective';
    d.autoRun = s.autoRun !== false;   // 05F: re-run after a settings change (debounced); false = manual (Optimize button only)
    d.prefer = Array.isArray(s.prefer) ? s.prefer.filter(p => p === 'fewest-changes' || p === 'fewest-upgrades') : [];
    return d;
  }
  // a preset changes the order and the minimums it names (other minimums go to 0); maximums and filters stay yours
  function applyPreset(s, id){
    const p = presetOf(id); if (!p) return s;
    const o = normalizeSettings(s);
    o.preset = p.id; o.order = p.order.slice();
    for (const x of STATS) o.stats[x] = { min: p.mins[x] || 0, max: o.stats[x].max, ignore: false };
    return o;
  }
  function moveStat(s, stat, dir){
    const o = normalizeSettings(s), i = o.order.indexOf(stat), j = i + dir;
    if (i < 0 || j < 0 || j >= o.order.length) return o;
    [o.order[i], o.order[j]] = [o.order[j], o.order[i]]; o.preset = null;
    return o;
  }
  function clearFilters(s){
    const o = normalizeSettings(s), d = defaults(o.cls);
    for (const k of ['minTier', 'minPower', 'locations', 'includeLegacy', 'archetypes', 'search', 'excluded']) o[k] = d[k];
    return o;
  }
  // 05F Clear all: every requirement off (six stats 0 to 200, not ignored; any exotic; no set goals, required mods,
  // pins, exclusions, search, tier, archetype or power filter). Order, ranking, upgrades, subclass, locations, result
  // count, sort and Auto optimize stay as you set them. The class is kept.
  function clearAll(s){
    const o = normalizeSettings(s), d = defaults(o.cls);
    o.stats = d.stats; o.preset = null; o.exotic = d.exotic; o.sets = {}; o.requiredMods = []; o.pinned = []; o.excluded = [];
    o.search = ''; o.minTier = 0; o.archetypes = []; o.minPower = 0;
    return normalizeSettings(o);
  }
  // 05F Reset defaults: the documented defaults (defaults(cls)) for the same class; Auto optimize keeps your choice (a
  // mode of the page, not a search setting)
  function resetDefaults(s){ const o = normalizeSettings(s); return Object.assign(defaults(o.cls), { autoRun: o.autoRun }); }

  /* ---------- settings store: localStorage optSettings = {v: 1, owners: {owner: {cls: settings}}} ----------
     Per Destiny account and class. Signed out there is no owner, so nothing is remembered. Display choices only:
     pinned and excluded instance ids are kept so a reload keeps your search, and never leave this browser. */
  const KEY = 'optSettings';
  function readAll(storage){ try { const o = JSON.parse(storage.getItem(KEY) || 'null'); return isObj(o) && o.v === 1 && isObj(o.owners) ? o : { v: 1, owners: {} }; } catch { return { v: 1, owners: {} }; } }
  function loadSettings(storage, owner, cls){
    if (!owner || !storage) return defaults(cls);
    const all = readAll(storage), mine = all.owners[owner] || {};
    return mine[cls] ? normalizeSettings(mine[cls], cls) : defaults(cls);
  }
  function saveSettings(storage, owner, s){
    if (!owner || !storage) return false;
    const all = readAll(storage), n = normalizeSettings(s);
    const mine = all.owners[owner] = all.owners[owner] || {};
    mine[n.cls] = n;
    const owners = Object.keys(all.owners); if (owners.length > 8) for (const o of owners.slice(0, owners.length - 8)) if (o !== owner) delete all.owners[o];
    try { storage.setItem(KEY, JSON.stringify(all)); return true; } catch { return false; }
  }

  /* ---------- settings to an engine request ----------
     ctx: { items (ArmorOptimizer.fromProfile records), modTable, modDefs {hash: ModRules mod}, modifiers, snapshot, nameOf }
     Nothing is relaxed: every choice goes to the engine as given and the engine refuses contradictions. */
  function searchIds(items, q){
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    return items.filter(it => { const hay = [it.name, it.arch, it.setName, it.slot, it.exotic ? 'exotic' : '', 'tier ' + (it.tier || 0), it.loc].join(' ').toLowerCase(); return words.every(w => hay.includes(w)); }).map(it => it.id);
  }
  function toRequest(s, ctx){
    ctx = ctx || {};
    const n = normalizeSettings(s), items = ctx.items || [];
    const stats = {};
    for (const x of STATS){ const c = n.stats[x]; stats[x] = { min: c.ignore ? 0 : c.min, max: c.ignore ? 200 : c.max, ignore: c.ignore, strictMax: n.strict && !c.ignore && c.max < 200 }; }
    const locs = n.locations.length === LOCS.length ? null : [].concat(n.locations.includes('vault') ? ['vault'] : [], n.locations.includes('pm') ? ['pm'] : [],
      n.locations.includes('char') ? [...new Set(items.filter(it => it.loc === 'char' && it.charId).map(it => 'char:' + it.charId))] : []);
    const mods = (n.requiredMods || []).map(h => (ctx.modDefs || {})[h]).filter(Boolean).map(m => ({ hash: m.hash, name: m.name, kind: m.kind, slot: m.slot, tag: m.tag, cost: m.cost, stats: m.stats, unlocked: m.unlocked }));
    const exPerks = n.exotic.perks && n.exotic.perks.length ? { requirePerks: n.exotic.perks.slice() } : {};
    return Object.assign({ v: 1, cls: n.cls, items, stats, order: n.order, objective: n.objective, exotic: { mode: n.exotic.mode, hash: n.exotic.hash }, sets: Object.assign({}, n.sets),
      pinned: n.pinned, excluded: n.excluded, onlyIds: searchIds(items, n.search), locations: locs, minTier: n.minTier, minPower: n.minPower,
      archetypes: n.archetypes.length ? n.archetypes : null, includeLegacy: n.includeLegacy, upgrades: n.upgrades, autoMods: n.autoMods,
      modTable: ctx.modTable || null, requiredMods: mods, modifiers: n.subclass === 'none' ? [] : (ctx.modifiers || []), includeConditional: n.includeConditional,
      prefer: n.prefer, limit: { results: n.results, ms: ctx.ms || 60000 }, snapshot: ctx.snapshot || null }, exPerks);
  }
  // what the request leaves out that you may not expect: shown above the Optimize button, never applied silently
  function requestNotes(s, ctx){
    const n = normalizeSettings(s), out = [];
    if (n.autoMods && !(ctx && ctx.modTable)) out.push('Stat mods: no mod data read, so minimums must be met by armor alone');
    if (n.strict && STATS.some(x => !n.stats[x].ignore && n.stats[x].max < 200)) out.push('Strict maximums: sets above a maximum are left out (not just scored lower)');
    if (n.upgrades.masterwork !== 'current') out.push('Assumes masterworks you have not made: such results are marked theoretical');
    if (n.includeConditional) out.push('Counts conditional (runtime) fragment stats: results are marked theoretical');
    if (n.search) out.push('Only armor matching "' + n.search + '"');
    if (n.minTier || n.minPower || n.locations.length < LOCS.length || n.archetypes.length || n.includeLegacy) out.push('Armor filters are on');
    // exotics Bungie reports without a gear tier (or exotic class items without an archetype) are left out by those filters,
    // unless it is the exotic you asked for by name; said, never silent
    const items = (ctx && ctx.items) || [];
    const noTier = n.minTier ? items.filter(it => it.cls === n.cls && it.exotic && !it.tier && !(n.exotic.mode === 'hash' && it.hash === n.exotic.hash)).length : 0;
    if (noTier) out.push(noTier + ' exotic piece' + (noTier === 1 ? '' : 's') + ' with no gear tier from Bungie left out by the Tier filter (pick it as the exotic to keep it)');
    const noArch = n.archetypes.length ? items.filter(it => it.cls === n.cls && it.exotic && !it.arch && !(n.exotic.mode === 'hash' && it.hash === n.exotic.hash)).length : 0;
    if (noArch) out.push(noArch + ' exotic piece' + (noArch === 1 ? '' : 's') + ' with no archetype (exotic class items keep their old rolls) left out by the archetype filter');
    return out;
  }

  /* ---------- settings and saved builds ----------
     Model fields first (stats.targets min / max / priority, exotic.armor, setBonuses, pinned, excluded, upgrades), the
     other choices in build.optimizer (an additive v 1 field kept by loadouts.js and portable exports). */
  function fromBuild(b, base){
    const o = normalizeSettings(base || defaults(b && [0, 1, 2].includes(b.cls) ? b.cls : 2), b && [0, 1, 2].includes(b.cls) ? b.cls : undefined);
    if (!isObj(b)) return o;
    if ([0, 1, 2].includes(b.cls)) o.cls = b.cls;
    const tg = (b.stats && b.stats.targets) || {}, opt = isObj(b.optimizer) ? b.optimizer : {};
    const pr = STATS.filter(x => tg[x] && tg[x].priority).sort((x, y) => tg[x].priority - tg[y].priority);
    o.order = (Array.isArray(opt.order) && opt.order.length ? opt.order : pr).filter(x => STATS.includes(x));
    for (const x of STATS) if (!o.order.includes(x)) o.order.push(x);
    for (const x of STATS){ const t = tg[x] || {}; o.stats[x] = { min: t.min != null ? t.min : 0, max: t.max != null ? t.max : 200, ignore: Array.isArray(opt.ignore) && opt.ignore.includes(x) }; }
    o.preset = null;
    if (OBJ.includes(opt.objective)) o.objective = opt.objective;
    o.strict = !!opt.strict;
    const exHash = b.exotic && b.exotic.armor, dim = isObj(b.ext) && isObj(b.ext.dim) ? b.ext.dim : {};
    // DIM's "no exotic" (-1) and "any exotic" (-2) are kept with an imported build (05B) and mean the same here
    const dimExo = dim.exoticArmorHash === -1 ? 'none' : dim.exoticArmorHash === -2 ? 'any' : null;
    o.exotic = exHash ? Object.assign({ mode: 'hash', hash: exHash }, Array.isArray(opt.exoticPerks) && opt.exoticPerks.length ? { perks: opt.exoticPerks.slice(0, 2) } : {}) : { mode: EXO.includes(opt.exoticMode) && opt.exoticMode !== 'hash' ? opt.exoticMode : dimExo || 'optional', hash: null };
    o.sets = {}; for (const sb of (b.setBonuses || [])) if (sb && sb.name && (sb.count === 2 || sb.count === 4) && b.form === 'template') o.sets[sb.name] = sb.count;
    if (isObj(opt.sets)) for (const k of Object.keys(opt.sets)) if (opt.sets[k] === 2 || opt.sets[k] === 4) o.sets[k] = opt.sets[k];
    if (b.form !== 'template'){ o.pinned = (b.pinned || []).map(strId).filter(Boolean); o.excluded = (b.excluded || []).map(strId).filter(Boolean).filter(x => !o.pinned.includes(x)); }
    else { o.pinned = []; o.excluded = []; }
    const up = b.upgrades || {};
    // DIM assumeArmorMasterwork: 1 none, 2 legendary, 3 all, 4 all plus artifice (kept in ext.dim by the 05B import)
    const dimMw = dim.assumeArmorMasterwork === 2 ? 'assume-legendary' : dim.assumeArmorMasterwork >= 3 ? 'assume' : dim.assumeArmorMasterwork === 1 ? 'current' : null;
    o.upgrades = { masterwork: MW.includes(opt.masterwork) ? opt.masterwork : dimMw || (up.masterworkArmor === true ? 'assume' : 'current'), tuning: TUNE.includes(opt.tuning) ? opt.tuning : 'current' };
    o.minTier = Number.isInteger(up.tierAssumption) ? clamp(up.tierAssumption, 0, 5) : int(opt.minTier, 0, 5, 0);
    if (opt.autoMods === false) o.autoMods = false;
    o.includeConditional = !!opt.conditional;
    o.includeLegacy = !!opt.includeLegacy;
    o.minPower = int(opt.minPower, 0, 9999, 0);
    o.archetypes = Array.isArray(opt.archetypes) ? opt.archetypes.filter(a => A() && A().ARCH[a]) : [];
    if (b.subclass && Array.isArray(b.subclass.fragments) && b.subclass.fragments.length) o.subclass = 'build';
    // required mods: what the build saved as required (05E); older builds get theirs from OptView (non stat mods of b.mods)
    if (Array.isArray(opt.requiredMods)) o.requiredMods = opt.requiredMods.slice();
    return normalizeSettings(o);
  }
  // what a build asks for that these settings can not apply (shown next to "From build", never dropped silently)
  function fromBuildNotes(b){
    const out = []; if (!isObj(b)) return out;
    const tg = (b.stats && b.stats.targets) || {};
    const legacy = STATS.filter(x => tg[x] && tg[x].legacy && tg[x].min == null);
    if (legacy.length) out.push('Old tier targets (' + legacy.join(', ') + ') are kept with the build but not used: set minimums here');
    if (b.form === 'template') for (const sb of (b.setBonuses || [])) if (sb && !sb.name && sb.count) out.push('A set goal (set ' + (sb.hash || '?') + ', ' + sb.count + ' pieces) could not be matched to a set name and is not applied');
    const dim = isObj(b.ext) && isObj(b.ext.dim) ? b.ext.dim : {};
    if (dim.assumeArmorMasterwork === 4) out.push('DIM "masterwork and artifice" assumption: artifice does not apply to Armor 3.0, treated as masterworked');
    return out;
  }
  // the fields of a build that carry these settings (merged into a draft: name, gear and notes stay yours)
  function buildFields(s, o){
    o = o || {};
    const n = normalizeSettings(s), targets = {};
    n.order.forEach((x, i) => { const c = n.stats[x]; if (c.ignore) return; const t = { min: c.min || null, priority: i + 1 }; if (c.max < 200) t.max = c.max; if (t.min != null || t.max != null || t.priority) targets[x] = t; });
    return { stats: { targets }, exotic: { armor: n.exotic.mode === 'hash' ? n.exotic.hash : null, weapon: null },
      setBonuses: Object.keys(n.sets).length ? Object.entries(n.sets).map(([name, count]) => ({ name, count })) : null,
      pinned: o.template ? [] : n.pinned.slice(), excluded: o.template ? [] : n.excluded.slice(),
      upgrades: { masterworkArmor: n.upgrades.masterwork === 'current' ? false : true, tierAssumption: n.minTier || null },
      optimizer: optimizerField(n) };
  }
  function optimizerField(n){
    return Object.assign({ v: 1, objective: n.objective, order: n.order.slice(), ignore: STATS.filter(x => n.stats[x].ignore), strict: n.strict, exoticMode: n.exotic.mode,
      masterwork: n.upgrades.masterwork, tuning: n.upgrades.tuning, autoMods: n.autoMods, conditional: n.includeConditional, minPower: n.minPower,
      includeLegacy: n.includeLegacy, archetypes: n.archetypes.slice(), sets: Object.assign({}, n.sets), requiredMods: n.requiredMods.slice() }, n.exotic.perks ? { exoticPerks: n.exotic.perks.slice() } : {});
  }

  /* ---------- a result to a new build (never an update of an existing one) ----------
     The armor of the set by exact instance id, the planned stat mods and required mods, your stat goals and these
     settings. Weapons and subclass only when asked (from what the character has equipped now); otherwise those slots
     stay unspecified, never empty commands. */
  function resultToBuild(set, s, ctx){
    ctx = ctx || {};
    const L = root.Loadouts, n = normalizeSettings(s);
    const lo = L.blank({ cls: n.cls, manifest: ctx.manifest || null, account: ctx.account || null, source: 'optimizer', name: ctx.name || nameFor(set, n) });
    const sock = ctx.sockets || {};
    lo.items = set.items.map(x => L.itemRef({ slot: x.slot, hash: x.hash, id: x.id, equip: true, sockets: sock[x.id] || null, cls: n.cls, plugs: placedPlugs(set, x.slot) }, L.FORM.OWNED));
    for (const x of (ctx.extra || [])) lo.items.push(L.itemRef(Object.assign({ equip: true }, x), L.FORM.OWNED));
    if (ctx.subclass) lo.subclass = ctx.subclass;
    // ctx.keepMods: mods of a source build the search does not use (unreadable, not armor mods, over 15, not required): kept, never dropped (05F)
    lo.mods = (set.autoMods || []).map(m => m.hash).concat(n.requiredMods.slice(), (ctx.keepMods || []).map(h => +h).filter(h => Number.isInteger(h) && h > 0));
    Object.assign(lo, buildFields(n));
    const exo = set.items.find(x => x.exotic);
    lo.exotic = { armor: exo ? exo.hash : null, weapon: null };
    lo.known.armor = 'manual'; lo.known.mods = 'manual'; lo.known.stats = 'manual';
    if (ctx.extra && ctx.extra.length) lo.known.weapons = 'manual';
    if (ctx.subclass) lo.known.subclass = 'read';
    lo.notes = ('Optimizer result #' + set.rank + ' (' + set.status + '). ' + STATS.map(x => x + ' ' + set.stats[x].total).join(', ') + '.' +
      (set.items.some(x => x.tuningChange) ? ' Tuning to change: ' + set.items.filter(x => x.tuningChange).map(x => x.name || x.slot).join(', ') + '.' : '') +
      (set.items.some(x => (x.assumes || []).length) ? ' Assumes: ' + set.items.flatMap(x => x.assumes || []).join(', ') + '.' : '')).slice(0, 4000);
    lo.provenance = Object.assign(lo.provenance, { source: 'optimizer', engine: (A() || {}).VERSION, rules: (R() || {}).RULES ? R().RULES.version : '', readAt: ctx.readAt || null });
    return L.normalize(lo);
  }
  /* 05H hotfix: a result onto a full copy of its source build. Only the equipped armor, the exotic, the mods and the search
     goals change; weapons (with their perks), subclass and fragments, artifact, cosmetics, notes, tags, name, id, revision
     and unknown fields stay as they were. o.keepMods: the source's mods the search does not use (kept, never dropped). */
  function mergeResult(base, set, s, o){
    o = o || {};
    const L = root.Loadouts, n = normalizeSettings(s), sock = o.sockets || {};
    const nb = JSON.parse(JSON.stringify(base));
    nb.items = (nb.items || []).filter(x => !(SLOTS.includes(x.slot) && x.equip !== false))
      .concat(set.items.map(x => L.itemRef({ slot: x.slot, hash: x.hash, id: x.id, equip: true, sockets: sock[x.id] || null, cls: n.cls, plugs: placedPlugs(set, x.slot) }, L.FORM.OWNED)));
    nb.mods = (set.autoMods || []).map(m => m.hash).concat(n.requiredMods.slice(), (o.keepMods || []).map(h => +h).filter(h => Number.isInteger(h) && h > 0));
    Object.assign(nb, buildFields(n));
    const exo = set.items.find(x => x.exotic);
    nb.exotic = Object.assign({}, nb.exotic || {}, { armor: exo ? exo.hash : null });
    nb.known = Object.assign({}, nb.known || {}, { armor: 'manual', mods: 'manual' });
    return nb;
  }
  // the mods the result places on one piece, as desired plugs without a socket index (05E Apply picks the socket of
  // that mod's category); null when the result places none there (then nothing is asked for that piece)
  function placedPlugs(set, slot){ const m = (set.placement || []).filter(p => p.slot === slot).map(p => ({ socket: null, hash: p.hash })); return m.length ? m : null; }
  function nameFor(set, n){
    const top = n.order.filter(x => !n.stats[x].ignore).slice(0, 3).map(x => x + ' ' + set.stats[x].total).join(' · ');
    return ('Optimized: ' + top).slice(0, 80);
  }

  /* ---------- the stat breakdown of a build (or equipped armor) through the engine ----------
     The build's five armor pieces are pinned and the engine evaluates exactly that set (same rules, same breakdown as a
     search result). armor: {slot: instance id}; mods: required mod records (what is plugged now, or the build's plan).
     Returns {ok: false, missing} when a slot has no piece in the read: no totals are invented for a missing piece. */
  function evaluatePieces(ids, items, o){
    o = o || {};
    const byId = {}; for (const it of items || []) byId[it.id] = it;
    const missing = SLOTS.filter(sl => !ids[sl] || !byId[ids[sl]]);
    if (missing.length) return { ok: false, missing, reason: 'Missing ' + missing.join(', ') + ' in this read' };
    const pieces = SLOTS.map(sl => byId[ids[sl]]);
    const cls = o.cls != null ? o.cls : pieces[0].cls;
    const req = { v: 1, cls, items: pieces.map(p => Object.assign({}, p, { cls })), pinned: SLOTS.map(sl => ids[sl]), stats: Object.fromEntries(STATS.map(x => [x, { min: 0, max: 200 }])),
      exotic: { mode: 'optional' }, includeLegacy: true, upgrades: { masterwork: o.masterwork || 'current', tuning: o.tuning || 'current' }, autoMods: false,
      requiredMods: (o.mods || []).filter(m => m && m.cost != null), modifiers: o.modifiers || [], includeConditional: !!o.includeConditional, limit: { results: 1 }, snapshot: o.snapshot || null };
    const r = A().solve(req, { noClosest: true });
    if (r.status === 'invalid') return { ok: false, missing: [], reason: (r.errors || []).join('; ') };
    if (!r.sets || !r.sets.length) return { ok: false, missing: [], reason: (r.why || []).join('; ') || 'These pieces do not form a valid set (two exotics, or the mods do not fit)' };
    const set = r.sets[0];
    const unknownMods = (o.mods || []).filter(m => m && m.cost == null).length;
    return { ok: true, set, stats: set.stats, total: STATS.reduce((a, x) => a + set.stats[x].total, 0), status: set.status, why: set.why.concat(unknownMods ? [unknownMods + ' mod' + (unknownMods === 1 ? '' : 's') + ' with an unread energy cost left out'] : []),
      energy: energyLeft(set, o.mods), engine: r.engine, rules: r.rules };
  }
  // the armor of a build: {slot: id} for equipped armor references
  function armorIds(b){ const o = {}; for (const x of (b && b.items) || []) if (SLOTS.includes(x.slot) && x.equip !== false && x.id) o[x.slot] = x.id; return o; }

  /* ---------- comparisons and sorting ---------- */
  function compare(a, b){
    // a and b: {stats: {stat: {total}}} (evaluatePieces results or result sets)
    const out = {};
    for (const x of STATS){ const va = a && a.stats ? a.stats[x].total : null, vb = b && b.stats ? b.stats[x].total : null; out[x] = { a: va, b: vb, diff: va != null && vb != null ? vb - va : null }; }
    const ta = a && a.stats ? STATS.reduce((s, x) => s + a.stats[x].total, 0) : null, tb = b && b.stats ? STATS.reduce((s, x) => s + b.stats[x].total, 0) : null;
    out.Total = { a: ta, b: tb, diff: ta != null && tb != null ? tb - ta : null };
    return out;
  }
  function changesFrom(set, equippedIds){ const eq = new Set(Object.values(equippedIds || {})); return set.items.filter(x => !eq.has(x.id)).length; }
  function avgPower(set){ return set.items.length ? Math.round(set.items.reduce((a, x) => a + (x.power || 0), 0) / set.items.length) : 0; }
  // the engine's rank is the objective order; the other sorts reorder the same top results (labelled on the page)
  function sortSets(sets, by, equippedIds){
    const a = (sets || []).slice();
    if (by === 'power') a.sort((x, y) => avgPower(y) - avgPower(x) || x.rank - y.rank);
    else if (by === 'changes') a.sort((x, y) => changesFrom(x, equippedIds) - changesFrom(y, equippedIds) || x.rank - y.rank);
    else if (by === 'energy') a.sort((x, y) => (x.autoEnergy || 0) - (y.autoEnergy || 0) || x.rank - y.rank);
    else a.sort((x, y) => x.rank - y.rank);
    return a;
  }
  // energy used and left per piece from the engine's placement (stat mods and required mods)
  function energyLeft(set, mods){
    const cost = {}; for (const m of (set.autoMods || [])) cost[m.hash] = m.cost; for (const m of (mods || [])) if (m && m.cost != null) cost[m.hash] = m.cost;
    const used = {}; for (const p of (set.placement || [])) used[p.slot] = (used[p.slot] || 0) + (cost[p.hash] || 0);
    return set.items.map(x => ({ slot: x.slot, id: x.id, cap: x.energy, used: used[x.slot] || 0, left: x.energy == null ? null : x.energy - (used[x.slot] || 0) }));
  }

  /* ---------- mod data from manifest definitions ----------
     defs: full plug definitions of the armor mod plug sets; owned: Set of plug hashes the account has unlocked.
     A stat mod is a general armor mod whose only unconditional stat is one of the six at +5 (minor) or +10 (major), with
     an energy cost read from its definition. Unknown costs stay unknown (never 0). */
  // an empty mod socket plug (no stats, no energy, or named so) is not a mod: it never takes a socket in the math
  const isEmptyMod = m => /empty|deprecated/i.test(m.name || '') || (!m.stats.length && !m.conditional.length && !m.cost);
  function modsFromDefs(defs, owned){
    const out = [];
    for (const d of Object.values(defs || {})){
      const m = R().modFromDef(d); if (!m || !(m.kind === 'general' || m.kind === 'slot') || isEmptyMod(m)) continue;
      out.push(Object.assign(m, { unlocked: owned ? owned.has(d.hash) : null }));
    }
    return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'general' ? -1 : 1) || String(a.slot).localeCompare(String(b.slot)) || a.name.localeCompare(b.name));
  }
  function modTableFrom(mods){
    const t = {};
    for (const m of mods || []){
      if (m.kind !== 'general' || m.cost == null || m.stats.length !== 1 || m.conditional.length) continue;
      const x = m.stats[0], V = R().RULES.statModValues;
      const size = x.value === V.major ? 'major' : x.value === V.minor ? 'minor' : null;
      if (!size || !STATS.includes(x.stat)) continue;
      const row = t[x.stat] = t[x.stat] || {}, cur = row[size];
      const better = !cur || (m.unlocked && !cur.unlocked) || (!!m.unlocked === !!cur.unlocked && m.cost < cur.cost);
      if (better) row[size] = { hash: m.hash, cost: m.cost, unlocked: m.unlocked === true, name: m.name };
    }
    return Object.keys(t).length ? t : null;
  }

  /* ---------- nothing matched: ranked suggestions (applied only when you accept one) ---------- */
  function suggestions(result, s, ctx){
    ctx = ctx || {};
    const n = normalizeSettings(s), out = [];
    if (!result || (result.sets && result.sets.length)) return out;
    const att = result.bestAttainable || {};
    for (const x of n.order){
      const c = n.stats[x], a = att[x];
      if (c.ignore || !c.min || !a) continue;
      const reach = n.autoMods && ctx.hasModTable ? a.withMods : a.armor;
      if (reach < c.min){ const to = Math.max(0, Math.floor(reach / 5) * 5); out.push({ id: 'min:' + x, rank: 1, text: 'Lower ' + x + ' from ' + c.min + ' to ' + to + ' (the most it can reach on its own under your filters)', patch: { stat: x, min: to } }); }
    }
    // each stat can be reached alone but not together: the closest set the engine found names what is reachable at once
    const near = result.closest && result.closest.sets && result.closest.sets[0];
    if (!out.length && near){
      const mins = {}; for (const x of n.order){ const c = n.stats[x]; if (!c.ignore && c.min && near.stats[x].total < c.min) mins[x] = Math.floor(near.stats[x].total / 5) * 5; }
      if (Object.keys(mins).length) out.push({ id: 'closest', rank: 1, text: 'Lower ' + Object.entries(mins).map(([x, v]) => x + ' to ' + v).join(', ') + ' (what the closest set you own reaches together)', patch: { mins } });
    }
    if (n.strict) out.push({ id: 'strict', rank: 2, text: 'Treat maximums as soft (score up to them, do not exclude sets above them)', patch: { strict: false } });
    if (n.exotic.mode === 'hash' || n.exotic.mode === 'any') out.push({ id: 'exotic', rank: 3, text: 'Make the exotic optional', patch: { exotic: { mode: 'optional', hash: null } } });
    if (Object.keys(n.sets).length) out.push({ id: 'sets', rank: 3, text: 'Drop the set bonus requirement', patch: { sets: {} } });
    if (n.upgrades.tuning !== 'optimize') out.push({ id: 'tuning', rank: 4, text: 'Try every tuning your Tier 5 pieces can take', patch: { upgrades: { tuning: 'optimize' } } });
    if (n.upgrades.masterwork === 'current') out.push({ id: 'mw', rank: 5, text: 'Assume masterworked armor (results then need upgrades: marked theoretical)', patch: { upgrades: { masterwork: 'assume' } } });
    if (!n.autoMods && ctx.hasModTable) out.push({ id: 'mods', rank: 4, text: 'Let stat mods close the gap', patch: { autoMods: true } });
    if (n.minTier || n.minPower || n.search || n.locations.length < LOCS.length || n.archetypes.length) out.push({ id: 'filters', rank: 4, text: 'Clear the armor filters', patch: { clearFilters: true } });
    if (n.excluded.length) out.push({ id: 'excluded', rank: 6, text: 'Allow the ' + n.excluded.length + ' excluded piece' + (n.excluded.length === 1 ? '' : 's') + ' again', patch: { excluded: [] } });
    if (n.pinned.length) out.push({ id: 'pinned', rank: 6, text: 'Unpin the ' + n.pinned.length + ' pinned piece' + (n.pinned.length === 1 ? '' : 's'), patch: { pinned: [] } });
    if (!n.includeLegacy) out.push({ id: 'legacy', rank: 7, text: 'Include legacy (Armor 2.0) pieces', patch: { includeLegacy: true } });
    if (n.subclass === 'none') out.push({ id: 'subclass', rank: 7, text: 'Count your subclass fragments', patch: { subclass: 'equipped' } });
    if (result.closest && result.closest.sets && result.closest.sets.length) out.push({ id: 'acquire', rank: 8, text: 'Or farm armor: the closest set you own is short of your minimums (listed below, labelled)', patch: null });
    return out.sort((a, b) => a.rank - b.rank);
  }
  function applySuggestion(s, sug){
    let o = normalizeSettings(s);
    const p = sug && sug.patch; if (!p) return o;
    if (p.clearFilters) return clearFilters(o);
    if (p.stat){ o.stats[p.stat].min = p.min; o.preset = null; return normalizeSettings(o); }
    if (p.mins){ for (const x in p.mins) if (o.stats[x]) o.stats[x].min = p.mins[x]; o.preset = null; return normalizeSettings(o); }
    if (p.upgrades) o.upgrades = Object.assign({}, o.upgrades, p.upgrades);
    for (const k of ['strict', 'exotic', 'sets', 'autoMods', 'excluded', 'pinned', 'includeLegacy', 'subclass']) if (k in p) o[k] = JSON.parse(JSON.stringify(p[k]));
    return normalizeSettings(o);
  }

  root.BuildOpt = { VERSION, SV, STATS, SLOTS, PRESETS, SORTS, LOCS, mergeResult, presetOf, defaults, normalizeSettings, applyPreset, moveStat, clearFilters, clearAll, resetDefaults,
    KEY, loadSettings, saveSettings, toRequest, requestNotes, searchIds, fromBuild, fromBuildNotes, buildFields, optimizerField, resultToBuild, placedPlugs, nameFor,
    evaluatePieces, armorIds, isEmptyMod, compare, changesFrom, avgPower, sortSets, energyLeft, modsFromDefs, modTableFrom, suggestions, applySuggestion };
  if (typeof module === 'object' && module.exports) module.exports = root.BuildOpt;
})(typeof window !== 'undefined' ? window : globalThis);
