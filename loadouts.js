/* Native Loadout Manager: model, account scoped store and saved build protection (window.Loadouts, Task 05A).
   No DOM and no Bungie requests of its own: pages pass the profile they already read. Loaded in every page's <head>
   after armorview.js, so WeaponEval.loadoutIds (the one saved loadout resolver) can add native builds to Bungie's
   in-game loadouts (component 206). Also require()d by tests/loadout_tests.js. See docs/loadout-model.md.

   Two forms of one versioned model (schema d2rc.loadout, v 1):
   - owned:    a private build of one Destiny account. Exact item instance ids (strings), exact sockets, preferences.
   - template: a portable build. Definition hashes, desired plugs, armor constraints, no account or instance ids.
   Only exact, resolved instance references of owned builds protect gear. A template's hash never protects a copy.

   Storage: IndexedDB kv 'loadouts:<owner>' (owner = acctOwner, "<bnetId>:<membershipId>") holds the account's builds.
   A small mirror in localStorage 'loIds:<owner>' lists the instance ids those builds reference, so every page can
   answer "is this copy in a saved build?" synchronously while it rates or cleans up. The mirror gains ids before the
   build is written and loses them only after IndexedDB confirms the change, so a failure never removes protection.
   Nothing here talks to Bungie, DIM or any other service. No cloud sync. */
(function(root){
  'use strict';
  const SCHEMA = 'd2rc.loadout', VERSION = 1, MODEL = 'lo-1.0.0';
  const FORM = { OWNED: 'owned', TEMPLATE: 'template' };
  // slot key, bucket hash, label. Subclass first, like the in-game Character screen.
  const SLOTS = [['subclass', 3284755031, 'Subclass'], ['kinetic', 1498876634, 'Kinetic'], ['energy', 2465295065, 'Energy'], ['power', 953998645, 'Power'],
    ['helmet', 3448274439, 'Helmet'], ['arms', 3551918588, 'Arms'], ['chest', 14239492, 'Chest'], ['legs', 20886954, 'Legs'], ['class', 1585787867, 'Class item'],
    ['ghost', 4023194814, 'Ghost']];
  const SLOT_OF = Object.fromEntries(SLOTS.map(s => [s[1], s[0]])), BUCKET_OF = Object.fromEntries(SLOTS.map(s => [s[0], s[1]])), SLOT_LABEL = Object.fromEntries(SLOTS.map(s => [s[0], s[2]]));
  SLOT_LABEL.unplaced = 'Unknown slot';   // a reference Bungie or an import could not place (never protects)
  const WEAPON_SLOTS = ['kinetic', 'energy', 'power'], ARMOR_SLOTS = ['helmet', 'arms', 'chest', 'legs', 'class'];
  const CLASS = { 0: 'Titan', 1: 'Hunter', 2: 'Warlock', 3: 'Any class' };
  const STATS = ['Weapons', 'Health', 'Class', 'Grenade', 'Super', 'Melee'];   // Armor 3.0 stat names
  const TAGS = ['PvE', 'PvP', 'Raid', 'Dungeon', 'Nightfall', 'Trials', 'Gambit', 'Solo', 'Endgame', 'Casual'];
  // what a build knows about each part. read = from Bungie, manual = chosen by you, empty = read and nothing there,
  // partial = some of it, unavailable = not read (Bungie did not send it, or not part of this read),
  // unsupported = this version cannot read or write it at all. A missing key reads as unavailable, never as empty.
  const FIELDS = ['subclass', 'weapons', 'armor', 'mods', 'perks', 'cosmetics', 'artifact', 'setBonuses', 'stats', 'ghost'];
  const STATUS = ['read', 'manual', 'empty', 'partial', 'unavailable', 'unsupported'];
  const RES = ['exact', 'missing', 'unresolved', 'ambiguous', 'definition'];
  // top level keys this version understands; anything else goes to ext (kept, never read, written back unchanged)
  const KNOWN = new Set(['schema', 'v', 'model', 'form', 'id', 'rev', 'createdAt', 'updatedAt', 'archivedAt', 'name', 'notes', 'tags', 'cls', 'account', 'provenance',
    'game', 'subclass', 'items', 'mods', 'exotic', 'setBonuses', 'cosmetics', 'artifact', 'stats', 'pinned', 'excluded', 'upgrades', 'optimizer', 'known', 'ext']);

  const str = v => v == null ? '' : String(v);
  const MAX_SAFE = Number.MAX_SAFE_INTEGER;
  /* Instance, membership and character ids are 64 bit: always strings. A number above 2^53 has already lost digits
     (JSON.parse did it before we saw it), so it can never identify a copy: it is kept as text and marked unresolved. */
  function idStr(v){
    if (v == null || v === '' || v === 0 || v === '0') return null;
    if (typeof v === 'number') return Number.isSafeInteger(v) ? String(v) : null;
    const s = String(v).trim();
    return /^[A-Za-z0-9_-]{1,40}$/.test(s) && s !== '0' ? s : null;   // Bungie sends digits; fixtures and imports may use other ids
  }
  const lossy = v => typeof v === 'number' && !Number.isSafeInteger(v);
  const hashNum = v => { const n = Number(v); return Number.isInteger(n) && n > 0 && n <= 4294967295 ? n : null; };   // definition hashes are uint32
  const now = () => Date.now();
  const MAX_ITEMS = 80;   // equipped plus unequipped references (DIM loadouts can carry a few dozen)
  function newId(){
    let r = '';
    try { const a = new Uint8Array(9); (root.crypto || require('crypto').webcrypto).getRandomValues(a); r = Array.from(a, b => b.toString(36).padStart(2, '0')).join(''); }
    catch { r = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2); }
    return 'lo_' + now().toString(36) + '_' + r.slice(0, 14);
  }
  const clean = s => str(s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  const known0 = () => Object.fromEntries(FIELDS.map(f => [f, 'unavailable']));

  /* ===================== model ===================== */
  function blank(o){
    o = o || {};
    const t = now();
    const lo = { schema: SCHEMA, v: VERSION, model: MODEL, form: o.form === FORM.TEMPLATE ? FORM.TEMPLATE : FORM.OWNED, id: newId(), rev: 1, createdAt: t, updatedAt: t, archivedAt: null,
      name: clean(o.name) || 'New build', notes: '', tags: [], cls: [0, 1, 2, 3].includes(+o.cls) ? +o.cls : 3,
      account: null, provenance: { source: o.source || 'blank', at: t, app: 'd2rollcheck', model: MODEL },
      game: { manifest: o.manifest || null },
      subclass: null, items: [], mods: null, exotic: { armor: null, weapon: null }, setBonuses: null, cosmetics: null, artifact: null,
      stats: { targets: {}, snapshot: null }, pinned: [], excluded: [], upgrades: { masterworkArmor: null, tierAssumption: null }, optimizer: null,
      known: known0(), ext: {} };
    lo.known.artifact = 'unsupported'; lo.known.setBonuses = 'unavailable';
    if (o.account && lo.form === FORM.OWNED) lo.account = { membershipType: +o.account.membershipType || 0, membershipId: idStr(o.account.membershipId) };
    return lo;
  }
  // one item reference. Owned: exact instance (id) and the sockets it had. Template: hash and desired plugs only.
  function itemRef(x, form){
    const slot = SLOT_OF[+x.bucket] ? SLOT_OF[+x.bucket] : (BUCKET_OF[x.slot] || x.slot === 'unplaced' ? x.slot : null);
    const r = { slot, hash: hashNum(x.hash), equip: x.equip !== false };
    if (form === FORM.OWNED){
      const id = idStr(x.id);
      r.id = id;
      r.res = id ? (RES.includes(x.res) ? x.res : 'exact') : (x.res && x.res !== 'exact' && RES.includes(x.res) ? x.res : 'definition');
      if (lossy(x.id)){ r.id = null; r.res = 'unresolved'; r.note = 'Instance id lost precision before it reached the app'; }
      r.sockets = Array.isArray(x.sockets) ? x.sockets.map(h => hashNum(h)) : null;   // null = not read
      if (x.cls != null) r.cls = +x.cls;
      // desired socket choices (Task 05B imports): kept apart from the sockets this copy has; absent = none asked for
      if (Array.isArray(x.plugs)) r.plugs = plugList(x.plugs);
    } else {
      r.plugs = Array.isArray(x.plugs) ? plugList(x.plugs) :
        Array.isArray(x.sockets) ? x.sockets.map((h, k) => ({ socket: k, hash: hashNum(h) })).filter(p => p.hash) : [];
    }
    if (Number.isSafeInteger(+x.crafted) && +x.crafted > 0) r.crafted = +x.crafted;   // crafted date (seconds), matches reshaped copies
    if (x.note) r.note = clean(x.note).slice(0, 200);
    return r;
  }
  // desired plugs [{socket, hash}]: socket index 0..63 (null when unknown), uint32 hash; at most 64
  const plugList = a => a.filter(p => p && typeof p === 'object').map(p => ({ socket: Number.isInteger(+p.socket) && +p.socket >= 0 && +p.socket < 64 && p.socket !== null && p.socket !== '' ? +p.socket : null, hash: hashNum(p.hash) })).filter(p => p.hash).slice(0, 64);
  function subclassRef(s, form){
    if (!s || typeof s !== 'object') return null;
    const list = a => Array.isArray(a) ? a.map(hashNum).filter(Boolean) : null;
    const ab = s.abilities && typeof s.abilities === 'object' ? s.abilities : {};
    const r = { hash: hashNum(s.hash), super: hashNum(s.super), abilities: { classAbility: hashNum(ab.classAbility), movement: hashNum(ab.movement), melee: hashNum(ab.melee), grenade: hashNum(ab.grenade) },
      aspects: list(s.aspects), fragments: list(s.fragments), other: list(s.other) || [] };
    if (Array.isArray(s.plugs)) r.plugs = plugList(s.plugs);   // the plugs by socket index (what DIM's socket overrides need)
    if (form === FORM.OWNED){ r.id = idStr(s.id); }
    return r;
  }
  /* Accepts anything that claims to be a loadout and returns a clean v1 object, or throws with a plain reason.
     Older versions migrate step by step (migrate); fields this version does not know go to ext untouched. */
  function normalize(raw, opts){
    opts = opts || {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Not a loadout');
    if (raw.schema && raw.schema !== SCHEMA) throw new Error('Not a D2 Command Center loadout (schema ' + clean(raw.schema).slice(0, 40) + ')');
    const m = migrate(raw);
    if (m.v > VERSION) throw new Error('Saved by a newer version of the app (v' + m.v + '). Update the app to open it.');
    const form = m.form === FORM.TEMPLATE ? FORM.TEMPLATE : FORM.OWNED;
    const lo = blank({ form, cls: m.cls });
    lo.id = typeof m.id === 'string' && /^lo_[a-z0-9_]{6,60}$/.test(m.id) ? m.id : lo.id;
    lo.rev = Number.isInteger(m.rev) && m.rev > 0 ? m.rev : 1;
    lo.createdAt = +m.createdAt || lo.createdAt; lo.updatedAt = +m.updatedAt || lo.createdAt; lo.archivedAt = +m.archivedAt || null;
    lo.name = clean(m.name).slice(0, 80) || 'Untitled build';
    lo.notes = str(m.notes).slice(0, 4000);
    lo.tags = Array.isArray(m.tags) ? [...new Set(m.tags.map(t => clean(t).slice(0, 24)).filter(Boolean))].slice(0, 12) : [];
    if (m.provenance && typeof m.provenance === 'object') lo.provenance = Object.assign({}, m.provenance, { source: clean(m.provenance.source) || 'unknown' });
    if (m.game && typeof m.game === 'object') lo.game = { manifest: m.game.manifest ? clean(m.game.manifest).slice(0, 80) : null };
    lo.account = form === FORM.OWNED && m.account && typeof m.account === 'object' ? { membershipType: +m.account.membershipType || 0, membershipId: idStr(m.account.membershipId) } : null;
    lo.subclass = subclassRef(m.subclass, form);
    lo.items = Array.isArray(m.items) ? m.items.filter(x => x && typeof x === 'object').map(x => itemRef(x, form)).filter(x => x.slot && (x.hash || x.id || form === FORM.OWNED)).slice(0, MAX_ITEMS) : [];
    lo.mods = Array.isArray(m.mods) ? m.mods.map(hashNum).filter(Boolean) : null;
    lo.exotic = { armor: hashNum(m.exotic && m.exotic.armor), weapon: hashNum(m.exotic && m.exotic.weapon) };
    lo.setBonuses = Array.isArray(m.setBonuses) ? m.setBonuses.filter(s => s && (s.name || hashNum(s.hash))).map(s => { const o = { name: clean(s.name).slice(0, 60), count: Math.max(0, Math.min(5, +s.count || 0)) }; if (hashNum(s.hash)) o.hash = hashNum(s.hash); return o; }).slice(0, 12) : null;
    lo.cosmetics = m.cosmetics && typeof m.cosmetics === 'object' ? JSON.parse(JSON.stringify(m.cosmetics)) : null;
    lo.artifact = m.artifact && typeof m.artifact === 'object' ? JSON.parse(JSON.stringify(m.artifact)) : null;
    const st = m.stats && typeof m.stats === 'object' ? m.stats : {};
    lo.stats = { targets: {}, snapshot: null };
    const statN = v => v != null && v !== '' && Number.isFinite(+v) ? Math.max(0, Math.min(200, Math.round(+v))) : null;
    for (const n of STATS){ const t = st.targets && st.targets[n]; if (t && typeof t === 'object'){
      const min = statN(t.min), max = statN(t.max), lg = t.legacy && typeof t.legacy === 'object' ? t.legacy : null;
      const legacy = lg ? { minTier: Number.isFinite(+lg.minTier) && lg.minTier != null ? Math.max(0, Math.min(10, +lg.minTier | 0)) : null, maxTier: Number.isFinite(+lg.maxTier) && lg.maxTier != null ? Math.max(0, Math.min(10, +lg.maxTier | 0)) : null } : null;
      if (min != null || max != null || t.priority || legacy){ const o = { min, priority: t.priority ? Math.max(1, Math.min(6, +t.priority | 0)) : null }; if (max != null) o.max = max; if (legacy) o.legacy = legacy; lo.stats.targets[n] = o; } } }
    if (st.snapshot && typeof st.snapshot === 'object' && st.snapshot.values) lo.stats.snapshot = { source: clean(st.snapshot.source) || 'unknown', at: +st.snapshot.at || null, values: Object.fromEntries(Object.entries(st.snapshot.values).filter(([, v]) => Number.isFinite(+v)).map(([k, v]) => [clean(k).slice(0, 30), +v])) };
    const ids = a => Array.isArray(a) ? a.map(form === FORM.OWNED ? idStr : hashNum).filter(Boolean) : [];
    lo.pinned = ids(m.pinned); lo.excluded = ids(m.excluded);
    lo.upgrades = { masterworkArmor: typeof (m.upgrades || {}).masterworkArmor === 'boolean' ? m.upgrades.masterworkArmor : null, tierAssumption: Number.isInteger((m.upgrades || {}).tierAssumption) ? m.upgrades.tierAssumption : null };
    lo.optimizer = optimizerRef(m.optimizer);
    lo.known = known0();
    for (const f of FIELDS){ const s = m.known && m.known[f]; if (STATUS.includes(s)) lo.known[f] = s; }
    if (!(m.known && m.known.artifact)) lo.known.artifact = 'unsupported';
    // unknown fields: inert, kept as they came (both the old ext and anything this version does not understand)
    lo.ext = m.ext && typeof m.ext === 'object' && !Array.isArray(m.ext) ? JSON.parse(JSON.stringify(m.ext)) : {};
    for (const k of Object.keys(raw)) if (!KNOWN.has(k) && !opts.dropUnknown) lo.ext[k] = JSON.parse(JSON.stringify(raw[k]));
    if (form === FORM.TEMPLATE){ lo.account = null; }
    deriveExotic(lo, opts.rarityOf);
    return lo;
  }
  /* Armor Optimizer choices kept with a build (Task 05D, additive in v 1): only known keys, enums and small numbers.
     Pins and exclusions stay in pinned / excluded (instance ids, never in a template); stat goals in stats.targets. */
  const OPT_ENUM = { objective: ['priority', 'total', 'balanced'], exoticMode: ['optional', 'none', 'any', 'hash'], masterwork: ['current', 'assume', 'assume-legendary'], tuning: ['off', 'current', 'optimize'] };
  function optimizerRef(o){
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const r = { v: 1 };
    for (const k in OPT_ENUM) if (OPT_ENUM[k].includes(o[k])) r[k] = o[k];
    const statList = a => Array.isArray(a) ? a.filter((x, i, l) => STATS.includes(x) && l.indexOf(x) === i) : [];
    r.order = statList(o.order); r.ignore = statList(o.ignore);
    for (const k of ['strict', 'autoMods', 'conditional', 'includeLegacy']) if (typeof o[k] === 'boolean') r[k] = o[k];
    if (Number.isInteger(o.minPower) && o.minPower >= 0 && o.minPower < 10000) r.minPower = o.minPower;
    // the mods the player required (05E: kept apart from the automatic stat mods, so a build reopened in the optimizer keeps them)
    if (Array.isArray(o.requiredMods)) r.requiredMods = o.requiredMods.map(hashNum).filter(Boolean).slice(0, 15);
    // 05H: an exotic class item's perk pair (definition hashes, portable)
    if (Array.isArray(o.exoticPerks)){ const pk = o.exoticPerks.map(hashNum).filter(Boolean).slice(0, 2); if (pk.length) r.exoticPerks = pk; }
    r.archetypes = Array.isArray(o.archetypes) ? o.archetypes.filter(a => typeof a === 'string' && /^[A-Za-z]{3,20}$/.test(a)).slice(0, 12) : [];
    r.sets = {};
    if (o.sets && typeof o.sets === 'object') for (const k of Object.keys(o.sets).slice(0, 3)) if ((o.sets[k] === 2 || o.sets[k] === 4) && clean(k) && k.length <= 80) r.sets[clean(k)] = o.sets[k];
    return r;
  }
  // v0 (no v) had the same field names; future steps go here (v1 -> v2 ...). Never rewrites ext.
  function migrate(raw){
    const m = Object.assign({}, raw);
    if (m.v == null) m.v = 1;
    m.v = +m.v || 1;
    return m;
  }
  function deriveExotic(lo, rarityOf){
    if (typeof rarityOf !== 'function') return lo;
    const ex = lo.items.filter(x => x.hash && rarityOf(x.hash) === 6);
    lo.exotic = { armor: (ex.find(x => ARMOR_SLOTS.includes(x.slot)) || {}).hash || null, weapon: (ex.find(x => WEAPON_SLOTS.includes(x.slot)) || {}).hash || null };
    return lo;
  }
  /* Clone = a new build (new id, rev 1, "(copy)"), never touching the original. Update = the same id, rev + 1, and only
     when the caller names the revision it edited (store.save checks it). */
  function clone(lo, o){
    const c = normalize(lo), t = now();
    c.id = newId(); c.rev = 1; c.createdAt = t; c.updatedAt = t; c.archivedAt = null;
    c.name = (o && o.name) || (lo.name + ' (copy)').slice(0, 80);
    c.provenance = Object.assign({}, c.provenance, { source: 'clone', clonedFrom: lo.id, at: t });
    return c;
  }
  function toTemplate(lo){
    const t = normalize(Object.assign({}, lo, { form: FORM.TEMPLATE }), { dropUnknown: true });
    t.account = null; t.id = newId(); t.rev = 1; t.pinned = []; t.excluded = [];
    t.provenance = { source: 'template', at: now(), app: 'd2rollcheck', model: MODEL };
    t.stats.snapshot = null;
    t.ext = {};
    // cosmetics and artifact are kept opaque on owned builds; a template keeps only definition hashes from them, so
    // nothing private nested inside (instance ids, account data) can travel in a portable build
    const hashesOf = v => Array.isArray(v) ? v.map(hashNum).filter(Boolean) : [];
    t.cosmetics = t.cosmetics && t.cosmetics.bySlot && typeof t.cosmetics.bySlot === 'object'
      ? { bySlot: Object.fromEntries(Object.entries(t.cosmetics.bySlot).filter(([k]) => BUCKET_OF[k]).map(([k, v]) => [k, hashesOf(v)])) } : null;
    t.artifact = t.artifact && Array.isArray(t.artifact.unlocked) ? Object.assign({ unlocked: hashesOf(t.artifact.unlocked) }, Number.isInteger(t.artifact.season) && t.artifact.season > 0 && t.artifact.season < 1000 ? { season: t.artifact.season } : {},
      hashNum(t.artifact.hash) ? { hash: hashNum(t.artifact.hash) } : {}) : null   // 05H: the artifact definition (portable);
    return t;
  }
  // exact instance ids an owned build references (the only thing that protects a copy)
  function exactIds(lo){
    if (!lo || lo.form !== FORM.OWNED) return [];
    const out = lo.items.filter(x => x.id && x.res === 'exact').map(x => x.id);
    if (lo.subclass && lo.subclass.id) out.push(lo.subclass.id);
    return [...new Set(out)];
  }
  function needsReview(lo){
    if (!lo || lo.form !== FORM.OWNED) return [];
    return lo.items.filter(x => x.res !== 'exact' && x.res !== 'definition');
  }

  /* ===================== reading the profile a page already has =====================
     snapshot(p, ctx): ctx = { defs: hash -> {n, i, t, it, tier, b, c}, sets: hash -> set name, manifest, minted }
     Returns plain records for every instanced item, characters with Bungie's own stats, equipped items per character,
     sockets per instance (component 305), and the in-game loadout slots (component 206). gameKnown is false when
     Bungie did not send 206 (privacy, or a request without it): never read as "no loadouts". */
  function snapshot(p, ctx){
    ctx = ctx || {};
    const defs = ctx.defs || {}, sets = ctx.sets || {};
    const chars = (p && p.characters && p.characters.data) || {};
    const inst = (((p || {}).itemComponents || {}).instances || {}).data || {};
    const sockC = (((p || {}).itemComponents || {}).sockets || {}).data;
    const out = { at: now(), manifest: ctx.manifest || null, minted: (p && p.responseMintedTimestamp) || null, chars: [], items: {}, equipped: {}, sockets: {}, socketsKnown: !!sockC,
      game: {}, gameKnown: !!(p && p.characterLoadouts && p.characterLoadouts.data), partial: !(p && p.profileInventory && p.profileInventory.data && p.characterInventories && p.characterInventories.data) };
    const cls = c => CLASS[c] || 'Character';
    const order = Object.values(chars).sort((a, b) => new Date(b.dateLastPlayed) - new Date(a.dateLastPlayed));
    const same = {}; order.forEach(c => { same[c.classType] = (same[c.classType] || 0) + 1; });
    const seen = {};
    for (const c of order){
      seen[c.classType] = (seen[c.classType] || 0) + 1;
      out.chars.push({ id: str(c.characterId), cls: c.classType, name: cls(c.classType) + (same[c.classType] > 1 ? ' ' + seen[c.classType] : ''), light: c.light || 0, emblem: c.emblemPath || '', banner: c.emblemBackgroundPath || '', stats: c.stats || {}, last: c.dateLastPlayed || '' });
    }
    const charName = cid => (out.chars.find(c => c.id === cid) || {}).name || 'Character';
    const add = (it, cid, eq) => {
      if (!it || !it.itemInstanceId) return;
      const id = str(it.itemInstanceId), d = defs[it.itemHash] || {}, ins = inst[id] || {};
      const pm = it.bucketHash === 215593132;
      const bucket = d.b || it.bucketHash;
      const r = { id, hash: it.itemHash, name: d.n || '', icon: d.i || '', ornament: it.overrideStyleItemHash || 0, type: d.t || '', it: d.it, rar: d.tier || 0, cls: d.c != null ? d.c : 3, bucket, slot: SLOT_OF[bucket] || null,
        charId: cid || null, equipped: !!eq, postmaster: pm, locked: !!(it.state & 1), power: bucket === 3284755031 ? 0 : ins.primaryStat ? ins.primaryStat.value : 0, tier: ins.gearTier || 0,
        set: sets[it.itemHash] || '', loc: pm ? 'Postmaster (' + charName(cid) + ')' : cid ? charName(cid) + (eq ? ' (equipped)' : '') : 'Vault', defKnown: !!defs[it.itemHash] };
      out.items[id] = r;
      if (sockC && sockC[id]) out.sockets[id] = (sockC[id].sockets || []).map(s => s && s.plugHash ? s.plugHash : null);
      if (eq && cid && r.slot) (out.equipped[cid] = out.equipped[cid] || {})[r.slot] = id;
    };
    for (const it of (((p || {}).profileInventory || {}).data || {}).items || []) add(it, null, false);
    for (const cid in (((p || {}).characterInventories || {}).data || {})) for (const it of p.characterInventories.data[cid].items || []) add(it, cid, false);
    for (const cid in (((p || {}).characterEquipment || {}).data || {})) for (const it of p.characterEquipment.data[cid].items || []) add(it, cid, true);
    if (out.gameKnown){
      for (const cid in p.characterLoadouts.data){
        out.game[cid] = ((p.characterLoadouts.data[cid] || {}).loadouts || []).map((lo, k) => {
          const items = (lo.items || []).map(x => {
            const id = idStr(x.itemInstanceId), rec = id ? out.items[id] : null;
            return { id, rec: rec || null, plugs: (x.plugItemHashes || []).filter(h => h && h !== 2166136261), raw: (x.plugItemHashes || []).slice(0, 64), res: !id ? 'empty' : rec ? 'exact' : 'missing' };
          });
          const used = items.filter(x => x.res !== 'empty');
          return { index: k, cid, nameHash: lo.nameHash || 0, colorHash: lo.colorHash || 0, iconHash: lo.iconHash || 0, items, empty: !used.length, missing: used.filter(x => x.res === 'missing').length };
        });
      }
    }
    return out;
  }
  // instance ids in every in-game loadout slot of this read (same set WeaponEval.loadoutIds builds)
  function gameIds(snap){ const s = new Set(); for (const cid in snap.game) for (const g of snap.game[cid]) for (const x of g.items) if (x.id) s.add(x.id); return s; }

  /* Subclass plugs from Bungie's socket list, sorted by the plug's category (from full item definitions when the page
     has them: plugCategoryOf(hash) -> plug.plugCategoryIdentifier). Without categories every plug lands in other. */
  function subclassFrom(hash, id, plugs, plugCategoryOf){
    const s = { hash: hashNum(hash), id: idStr(id), super: null, abilities: { classAbility: null, movement: null, melee: null, grenade: null }, aspects: [], fragments: [], other: [] };
    let sorted = 0;
    s.plugs = (plugs || []).map((h, k) => ({ socket: k, hash: hashNum(h) })).filter(p => p.hash && p.hash !== 2166136261);
    for (const h of (plugs || []).filter(h => h && h !== 2166136261)){   // 2166136261 = unset plug in in-game loadouts
      const c = String((plugCategoryOf && plugCategoryOf(h)) || '');
      if (/\.supers?$/.test(c)){ s.super = h; sorted++; }
      else if (/class_abilities$/.test(c)){ s.abilities.classAbility = h; sorted++; }
      else if (/movement$/.test(c)){ s.abilities.movement = h; sorted++; }
      else if (/melee$/.test(c)){ s.abilities.melee = h; sorted++; }
      else if (/grenades$/.test(c)){ s.abilities.grenade = h; sorted++; }
      else if (/aspects?$/.test(c)){ s.aspects.push(h); sorted++; }
      else if (/fragments?$/.test(c)){ s.fragments.push(h); sorted++; }
      else if (!/shader|ornament|totem|empty/.test(c)) s.other.push(h);
    }
    s.sorted = sorted;
    return s;
  }
  // 05L: plugs filed under "other" before their definitions were read move to aspects / fragments once the category is
  // known (so the Studio, the optimizer and exports count them); nothing is dropped
  function resortSubclass(sc, catOf){
    if (!sc || !(sc.other || []).length) return false;
    let n = 0;
    sc.other = sc.other.filter(h => { const c = String((catOf && catOf(h)) || ''), k = /aspects?$/.test(c) ? 'aspects' : /fragments?$/.test(c) ? 'fragments' : null;
      if (!k) return true; sc[k] = sc[k] || []; sc[k].push(h); n++; return false; });
    return n > 0;
  }
  const isArmorMod = c => /^enhancements\./.test(c || '') && !/exotic|artifice|tuning|ornament/.test(c);
  const isCosmetic = c => /shader|skins|ornament|transmog/.test(c || '');
  function modsFrom(lo, snap, plugCategoryOf){
    if (!plugCategoryOf){ lo.known.mods = snap.socketsKnown ? 'partial' : 'unavailable'; return; }
    const mods = [], cos = {};
    let any = false, unread = false;   // a null category = that plug's definition has not been read: never counted as "no mod"
    for (const x of lo.items){
      if (!ARMOR_SLOTS.includes(x.slot) || !x.sockets) continue;
      any = true;
      for (const h of x.sockets){ if (!h) continue; const c = plugCategoryOf(h); if (c === null) unread = true; if (isArmorMod(c)) mods.push(h); else if (isCosmetic(c)) (cos[x.slot] = cos[x.slot] || []).push(h); }
    }
    lo.mods = any && (mods.length || !unread) ? mods : null;
    lo.known.mods = !any ? 'unavailable' : unread ? 'partial' : mods.length ? 'read' : 'empty';
    lo.cosmetics = any ? { bySlot: cos } : null;
    lo.known.cosmetics = any ? 'partial' : 'unavailable';
  }
  function setsFrom(lo, snap){
    const n = {};
    for (const x of lo.items){ if (!ARMOR_SLOTS.includes(x.slot)) continue; const r = x.id && snap.items[x.id]; if (r && r.set) n[r.set] = (n[r.set] || 0) + 1; }
    const armor = lo.items.filter(x => ARMOR_SLOTS.includes(x.slot) && x.id && snap.items[x.id]);
    lo.setBonuses = armor.length ? Object.entries(n).map(([name, count]) => ({ name, count })) : null;
    lo.known.setBonuses = armor.length ? 'partial' : 'unavailable';   // pieces per set from the manifest; bonus rules are not evaluated here
  }
  // a build from what a character has equipped right now
  function fromEquipped(snap, cid, o){
    o = o || {};
    const c = snap.chars.find(x => x.id === cid); if (!c) throw new Error('That character is not in this read');
    const lo = blank({ cls: c.cls, source: 'equipped', manifest: snap.manifest, account: o.account, name: o.name || c.name + ' equipped ' + new Date(snap.at).toLocaleDateString() });
    lo.provenance.from = { characterId: cid, readAt: snap.at, minted: snap.minted };
    const eq = snap.equipped[cid] || {};
    for (const [slot] of SLOTS){
      const id = eq[slot]; if (!id || slot === 'subclass') continue;
      const r = snap.items[id];
      lo.items.push(itemRef({ slot, hash: r.hash, id, equip: true, sockets: snap.sockets[id] || null, cls: r.cls }, FORM.OWNED));
    }
    if (eq.subclass){ const r = snap.items[eq.subclass]; lo.subclass = subclassFrom(r.hash, r.id, snap.sockets[r.id], o.plugCategoryOf); }
    lo.known.weapons = lo.items.some(x => WEAPON_SLOTS.includes(x.slot)) ? 'read' : 'empty';
    lo.known.armor = lo.items.some(x => ARMOR_SLOTS.includes(x.slot)) ? 'read' : 'empty';
    lo.known.ghost = eq.ghost ? 'read' : 'empty';
    lo.known.subclass = !eq.subclass ? 'empty' : !snap.sockets[eq.subclass] ? 'partial' : lo.subclass.sorted ? 'read' : 'partial';
    lo.known.perks = snap.socketsKnown ? 'read' : 'unavailable';
    modsFrom(lo, snap, o.plugCategoryOf); setsFrom(lo, snap);
    // Bungie's own character stats for the equipped state: a snapshot with its source and time, never recalculated
    const vals = {}; const names = o.statName || (h => h);
    for (const [h, v] of Object.entries(c.stats || {})) if (+h !== 1935470627) vals[names(+h)] = +v;
    lo.stats.snapshot = Object.keys(vals).length ? { source: 'bungie-character', at: snap.at, values: vals } : null;
    lo.known.stats = lo.stats.snapshot ? 'read' : 'unavailable';
    return deriveExotic(lo, o.rarityOf || (h => (Object.values(snap.items).find(r => r.hash === h) || {}).rar));
  }
  // a build from one in-game loadout slot (read only copy; the in-game slot is never changed)
  function fromGameSlot(snap, cid, index, o){
    o = o || {};
    const g = (snap.game[cid] || [])[index]; if (!g) throw new Error('That in-game loadout is not in this read');
    if (g.empty) throw new Error('That in-game loadout slot is empty');
    const c = snap.chars.find(x => x.id === cid) || { cls: 3, name: 'Character' };
    const lo = blank({ cls: c.cls, source: 'game-slot', manifest: snap.manifest, account: o.account, name: o.name || c.name + ' in-game loadout ' + (index + 1) });
    lo.provenance.from = { characterId: cid, slot: index, nameHash: g.nameHash, colorHash: g.colorHash, iconHash: g.iconHash, readAt: snap.at, minted: snap.minted };
    for (const x of g.items){
      if (x.res === 'empty') continue;
      if (x.res === 'missing'){ lo.items.push(itemRef({ slot: 'unplaced', hash: null, id: x.id, equip: true, res: 'missing', note: 'Not found in this read (dismantled, or not sent by Bungie)' }, FORM.OWNED)); continue; }
      const r = x.rec;
      if (r.slot === 'subclass'){ lo.subclass = subclassFrom(r.hash, r.id, x.raw || x.plugs, o.plugCategoryOf); continue; }
      if (!r.slot) continue;   // emblem, sparrow, ship and other buckets: kept out of 05A builds
      lo.items.push(itemRef({ slot: r.slot, hash: r.hash, id: r.id, equip: true, sockets: x.plugs.length ? x.plugs : null, cls: r.cls }, FORM.OWNED));
    }
    // items not in this read keep their id (slot unplaced, Needs review) and never protect anything
    lo.known.weapons = lo.items.some(x => WEAPON_SLOTS.includes(x.slot) && x.res === 'exact') ? 'read' : 'empty';
    lo.known.armor = lo.items.some(x => ARMOR_SLOTS.includes(x.slot)) ? 'read' : 'empty';
    lo.known.subclass = lo.subclass ? (lo.subclass.sorted ? 'read' : 'partial') : 'empty';
    lo.known.perks = 'partial';   // in-game loadouts store the plugs they apply, not every socket
    modsFrom(lo, snap, o.plugCategoryOf); setsFrom(lo, snap);
    lo.known.stats = 'unavailable';
    return deriveExotic(lo, o.rarityOf || (h => (Object.values(snap.items).find(r => r.hash === h) || {}).rar));
  }
  /* Basic checks only (class, slots, exotics, missing copies). Whether the stats and mods fit is the optimizer's job
     (Task 05C); nothing here claims a build is feasible. */
  function validate(lo, snap){
    const out = [];
    const rec = x => x.id && snap && snap.items[x.id];
    const bySlot = {};
    for (const x of lo.items){
      if (x.equip !== false && x.slot !== 'unplaced') bySlot[x.slot] = (bySlot[x.slot] || 0) + 1;
      if (lo.form === FORM.OWNED && x.res === 'missing') out.push({ level: 'warn', text: SLOT_LABEL[x.slot] + ': a referenced copy is not in this read (dismantled or not sent)' });
      if (lo.form === FORM.OWNED && (x.res === 'unresolved' || x.res === 'ambiguous')) out.push({ level: 'warn', text: SLOT_LABEL[x.slot] + ': needs review (' + x.res + ' reference)' });
      const r = rec(x);
      if (r && ARMOR_SLOTS.includes(x.slot) && lo.cls !== 3 && r.cls !== 3 && r.cls !== lo.cls) out.push({ level: 'error', text: (r.name || SLOT_LABEL[x.slot]) + ' is ' + CLASS[r.cls] + ' armor in a ' + CLASS[lo.cls] + ' build' });
      if (r && r.slot && r.slot !== x.slot) out.push({ level: 'error', text: (r.name || 'An item') + ' does not go in the ' + SLOT_LABEL[x.slot] + ' slot' });
    }
    for (const s in bySlot) if (bySlot[s] > 1) out.push({ level: 'error', text: 'More than one equipped item in ' + SLOT_LABEL[s] });
    if (snap){
      const ex = lo.items.filter(x => x.equip !== false && rec(x) && rec(x).rar === 6);
      if (ex.filter(x => ARMOR_SLOTS.includes(x.slot)).length > 1) out.push({ level: 'error', text: 'Only one exotic armor piece can be equipped' });
      if (ex.filter(x => WEAPON_SLOTS.includes(x.slot)).length > 1) out.push({ level: 'error', text: 'Only one exotic weapon can be equipped' });
    }
    return { ok: !out.some(i => i.level === 'error'), issues: out, note: 'Basic checks only (slots, class, copies). Stats and mod fit come from the Armor Optimizer rules: see the planned stats and mod placement.' };
  }

  /* A draft opened from a template, saved as your own build (05L). A template never holds instance ids (that is its
     privacy boundary, so normalize drops them): the exact copies picked in the draft live on in a new owned build and
     the template record is left as it was. Slots not resolved stay definition references; desired plugs stay desired.
     Pins and exclusions of a template are not instance ids, so they never become ids here. */
  function fromTemplate(draft, account, templateId){
    if (!account || !account.membershipId) throw new Error('Sign in to save your own build');
    const raw = JSON.parse(JSON.stringify(draft));
    raw.form = FORM.OWNED;
    raw.account = { membershipType: +account.membershipType || 0, membershipId: String(account.membershipId) };
    raw.items = (raw.items || []).map(x => x.id && x.res === 'exact' ? x : Object.assign({}, x, { id: null, res: 'definition' }));
    const ids = a => (a || []).filter(v => typeof v === 'string');
    raw.pinned = ids(raw.pinned); raw.excluded = ids(raw.excluded);
    raw.provenance = Object.assign({}, raw.provenance, { fromTemplate: templateId || null });
    const b = normalize(raw), t = now();
    b.id = newId(); b.rev = 1; b.createdAt = t; b.updatedAt = t; b.archivedAt = null;
    return b;
  }
  // true when a template form object carries exact copies, which saving it as a template would silently drop
  const templateHoldsCopies = lo => !!lo && lo.form === FORM.TEMPLATE && ((Array.isArray(lo.items) && lo.items.some(x => x && x.id && x.res === 'exact')) || !!(lo.subclass && lo.subclass.id));

  /* ===================== store (account scoped) ===================== */
  const KEY = owner => 'loadouts:' + owner, MIRROR = owner => 'loIds:' + owner;
  function makeStore(kv, storage, lock){
    const lsGet = k => { try { return storage.getItem(k); } catch { return null; } };
    const lsSet = (k, v) => { try { storage.setItem(k, v); return true; } catch { return false; } };
    const okOwner = o => typeof o === 'string' && /^[A-Za-z0-9_-]*:[A-Za-z0-9_-]+$/.test(o);
    const withLock = (owner, fn) => lock ? lock('d2rc-loadouts:' + owner, fn) : fn();
    async function read(owner){
      const r = await kv.get(KEY(owner));
      if (!r) return { v: 1, owner, rev: 0, at: 0, builds: {} };
      if (r.owner !== owner) throw new Error('Saved builds belong to another account');
      return r;
    }
    async function write(owner, rec){
      const was = rec.rev || 0;
      rec.rev = was + 1; rec.at = now();
      // one transaction that writes only over the revision that was read: without a Web Lock (05I), two tabs can't
      // silently replace each other's change
      if (kv.cas){ if (!await kv.cas(KEY(owner), was, rec)) throw new Error('Your saved builds changed in another tab. Try again. Nothing was changed.'); }
      else await kv.set(KEY(owner), rec);
      const back = await kv.get(KEY(owner));   // read back: only a confirmed write counts
      if (!back || back.rev !== rec.rev) throw new Error('Your browser did not keep the change (storage full or blocked). Nothing was changed.');
      return back;
    }
    // mirror: { v, owner, rev, at, ids: { instanceId: [build names] } }
    function mirrorOf(rec){
      const ids = {};
      for (const b of Object.values(rec.builds || {})) for (const id of exactIds(b)) (ids[id] = ids[id] || []).push(b.name);
      return { v: 1, owner: rec.owner, rev: rec.rev, at: now(), ids };
    }
    function readMirror(owner){
      const raw = lsGet(MIRROR(owner));
      if (raw == null) return { v: 1, owner, rev: 0, ids: {}, absent: true };
      try { const m = JSON.parse(raw); if (m && m.v === 1 && m.owner === owner && m.ids && typeof m.ids === 'object') return m; } catch {}
      return null;   // unreadable: unknown, never "no builds"
    }
    function addToMirror(owner, lo){
      const m = readMirror(owner) || { v: 1, owner, rev: 0, ids: {} };
      for (const id of exactIds(lo)){ const a = m.ids[id] = m.ids[id] || []; if (!a.includes(lo.name)) a.push(lo.name); }
      m.at = now(); delete m.absent;
      return lsSet(MIRROR(owner), JSON.stringify(m));
    }
    const setMirror = (owner, rec) => lsSet(MIRROR(owner), JSON.stringify(mirrorOf(rec)));
    return {
      async list(owner){ if (!okOwner(owner)) return []; const r = await read(owner); return Object.values(r.builds).map(b => normalize(b)); },
      async get(owner, id){ if (!okOwner(owner)) return null; const r = await read(owner); return r.builds[id] ? normalize(r.builds[id]) : null; },
      /* mode 'new' (default): always a new build (a fresh id when this one exists). mode 'update': the build with this id,
         only when baseRev is its current revision (another tab or an older draft never overwrites a newer one). */
      async save(owner, lo, o){
        o = o || {};
        if (!okOwner(owner)) throw new Error('Sign in to save builds');
        // never report a save that would lose what was picked (05L: Update on a template did exactly that)
        if (templateHoldsCopies(lo)) throw new Error('A template cannot keep your exact copies. Use Save as My Build; the template stays as it is.');
        let b = normalize(lo);
        if (b.form === FORM.OWNED && b.account && b.account.membershipId && owner.split(':')[1] !== b.account.membershipId) throw new Error('This build belongs to another Destiny account');
        return withLock(owner, async () => {
          const rec = await read(owner);
          if (o.mode === 'update'){
            const cur = rec.builds[b.id];
            if (!cur) throw new Error('That build is gone (deleted in another tab?). Save it as a new build instead.');
            if (o.baseRev !== cur.rev) throw new Error('That build changed since you opened it (revision ' + cur.rev + ' now, you edited ' + o.baseRev + '). Save as new or reopen it.');
            b.rev = cur.rev + 1; b.createdAt = cur.createdAt; b.updatedAt = now();
          } else {
            if (rec.builds[b.id]) b = Object.assign(b, { id: newId() });
            b.rev = 1; b.createdAt = b.createdAt || now(); b.updatedAt = now();
          }
          // protect first: the mirror gains the ids before the write; if it can't (storage full), nothing is saved
          if (!addToMirror(owner, b)) throw new Error('Your browser could not record which items this build protects (storage full or blocked). Nothing was saved.');
          rec.builds[b.id] = b;
          const back = await write(owner, rec);
          setMirror(owner, back);
          return normalize(back.builds[b.id]);
        });
      },
      /* A version of a build from another of your devices (05I cloud sync): same id, and only over the exact local
         revision the sync looked at (expectRev null = this device has no such build). The local revision always moves
         forward, so an editor opened on the old version cannot overwrite it. Same protection order as save. */
      async applySynced(owner, lo, o){
        if (!okOwner(owner)) throw new Error('Sign in to save builds');
        const b = normalize(lo);
        if (b.id !== (lo && lo.id)) throw new Error('This build has no usable id');
        if (b.form === FORM.OWNED && b.account && b.account.membershipId && owner.split(':')[1] !== b.account.membershipId) throw new Error('This build belongs to another Destiny account');
        return withLock(owner, async () => {
          const rec = await read(owner), cur = rec.builds[b.id], want = o ? o.expectRev : null;
          if (want == null ? !!cur : !cur || cur.rev !== want) throw new Error('That build changed on this device while syncing');
          if (cur) b.rev = Math.max(b.rev, cur.rev + 1);
          if (!addToMirror(owner, b)) throw new Error('Your browser could not record which items this build protects (storage full or blocked). Nothing was saved.');
          rec.builds[b.id] = b;
          const back = await write(owner, rec);
          setMirror(owner, back);
          return normalize(back.builds[b.id]);
        });
      },
      async archive(owner, id, on, baseRev){
        return withLock(owner, async () => {
          const rec = await read(owner), cur = rec.builds[id];
          if (!cur) throw new Error('That build is gone');
          if (baseRev != null && baseRev !== cur.rev) throw new Error('That build changed in another tab. Reopen it first.');
          cur.archivedAt = on ? now() : null; cur.rev++; cur.updatedAt = now();
          const back = await write(owner, rec); setMirror(owner, back);
          return normalize(back.builds[id]);
        });
      },
      // delete: only after IndexedDB confirms the build is gone does the mirror stop protecting its gear
      async remove(owner, id, baseRev){
        return withLock(owner, async () => {
          const rec = await read(owner), cur = rec.builds[id];
          if (!cur) return false;
          if (baseRev != null && baseRev !== cur.rev) throw new Error('That build changed in another tab. Reopen it before deleting.');
          delete rec.builds[id];
          const back = await write(owner, rec);
          if (back.builds[id]) throw new Error('The build is still there; nothing was removed.');
          setMirror(owner, back);
          return true;
        });
      },
      // reload check: rebuild the mirror from IndexedDB (another tab, a cleared localStorage). Returns true when it changed.
      async reconcile(owner){
        if (!okOwner(owner)) return false;
        const rec = await read(owner);   // throws when IndexedDB can't be read: nothing changes
        // no saved record (never saved, or storage cleared or not reachable): never removes protection the mirror holds
        if (!rec.rev) return false;
        const m = readMirror(owner), want = mirrorOf(rec);
        const same = m && !m.absent && JSON.stringify(Object.keys(m.ids).sort()) === JSON.stringify(Object.keys(want.ids).sort());
        if (same) return false;
        return setMirror(owner, rec);
      },
      readMirror, okOwner
    };
  }

  /* ===================== protection (synchronous, for every page) =====================
     protectedSet(owner): { known, ids: Set, by: { id: [build names] } }. known is false when the mirror cannot be read
     (then every copy's saved build use is unknown, which blocks cleanup and unlocking). No owner (signed out) = nothing
     of anyone's is protected or shown here; pages without a token never offer cleanup either. */
  let gameNote = { known: false, ids: new Set() };
  function storageOf(){ try { return root.localStorage || null; } catch { return null; } }
  function ownerNow(){ const s = storageOf(); try { return (s && s.getItem('acctOwner')) || ''; } catch { return ''; } }
  function protectedSet(owner){
    owner = owner == null ? ownerNow() : owner;
    if (!owner) return { known: true, ids: new Set(), by: {}, owner: '' };
    const s = storageOf(); if (!s) return { known: false, ids: new Set(), by: {}, owner };
    const st = makeStore({ get: async () => null, set: async () => {} }, s);
    const m = st.readMirror(owner);
    const hold = Object.assign(heldIds(s, owner), cloudHeld(s, owner));
    if (!m) return { known: false, ids: new Set(Object.keys(hold)), by: hold, owner };
    if (!Object.keys(hold).length) return { known: true, ids: new Set(Object.keys(m.ids)), by: m.ids, owner };
    const by = Object.assign({}, hold, m.ids);
    return { known: true, ids: new Set(Object.keys(by)), by, owner };
  }
  /* Task 05G: copies an in-game slot held before an overwrite or clear that Bungie did not confirm stay protected until a
     later read of that slot settles it (gameloadouts.js hold / settle, localStorage gameLoHold, at most 7 days). Read
     here so every page's protection includes them without loading gameloadouts.js. */
  function heldIds(s, owner){
    const out = {};
    try {
      const v = JSON.parse(s.getItem('gameLoHold') || 'null'), mine = v && v.v === 1 && v.owners && v.owners[owner];
      for (const h of (mine && mine.holds) || []) if (Date.now() - h.at < 7 * 864e5) for (const id of h.ids || []) out[String(id)] = ['In-game slot change not confirmed yet'];
    } catch {}
    return out;
  }
  /* 05I: copies named by a version of a build that is waiting for your choice (a sync conflict) stay protected until
     it is resolved (cloud/cloudsync.js writes localStorage loCloudHold {v: 1, owners: {owner: [ids]}}). */
  function cloudHeld(s, owner){
    const out = {};
    try {
      const v = JSON.parse(s.getItem('loCloudHold') || 'null'), ids = v && v.v === 1 && v.owners && v.owners[owner];
      for (const id of Array.isArray(ids) ? ids : []) out[String(id)] = ['In a build waiting for a sync choice'];
    } catch {}
    return out;
  }
  const has = id => !!id && protectedSet().ids.has(String(id));
  const namesFor = id => (protectedSet().by[String(id)] || []).slice(0, 3);
  // WeaponEval.loadoutIds notes this read's in-game set, so reasons can say which kind of saved loadout holds a copy
  function noteGame(ids, known){ gameNote = { known: !!known, ids: ids || new Set() }; }
  const gameHas = id => gameNote.known ? gameNote.ids.has(String(id)) : null;
  const REASON = 'In a saved build (D2 Command Center)';

  /* ===================== page helpers =====================
     The page's store uses core.js cacheGet / cacheSet (IndexedDB kv) and a Web Lock so two tabs never interleave writes. */
  let pageStore = null;
  function store(){
    if (pageStore) return pageStore;
    // strict kv (not core.js cacheGet / cacheSet, which turn errors into "nothing stored"): an IndexedDB error is an
    // error here, so an unreadable store never reads as "no builds" and never removes protection
    const req = (mode, fn) => root.idb().then(db => new Promise((res, rej) => {
      const t = db.transaction('kv', mode), q = fn(t.objectStore('kv'));
      t.oncomplete = () => res(q.result); t.onerror = () => rej(t.error || new Error('Browser storage error')); t.onabort = () => rej(t.error || new Error('Browser storage write was aborted'));
    }));
    const cas = (k, rev, v) => root.idb().then(db => new Promise((res, rej) => {
      let done = false;
      const t = db.transaction('kv', 'readwrite'), o = t.objectStore('kv'), q = o.get(k);
      q.onsuccess = () => { if (((q.result && q.result.rev) || 0) === rev){ o.put(v, k); done = true; } };
      t.oncomplete = () => res(done); t.onerror = () => rej(t.error || new Error('Browser storage error')); t.onabort = () => rej(t.error || new Error('Browser storage write was aborted'));
    }));
    const kv = { get: k => req('readonly', o => o.get(k)), set: (k, v) => req('readwrite', o => o.put(v, k)), cas };
    const lock = root.navigator && root.navigator.locks ? (name, fn) => root.navigator.locks.request(name, fn) : null;
    pageStore = makeStore(kv, storageOf(), lock);
    return pageStore;
  }
  // every page: once the page has loaded, make sure the mirror matches the builds in IndexedDB (fires d2rc:loadouts)
  async function boot(){
    const owner = ownerNow(); if (!owner || typeof root.cacheGet !== 'function') return;
    try { if (await store().reconcile(owner) && root.dispatchEvent) root.dispatchEvent(new CustomEvent('d2rc:loadouts', { detail: { owner, why: 'reconcile' } })); } catch {}
  }
  if (root.addEventListener){
    root.addEventListener('storage', e => { if (e.key && e.key.startsWith('loIds:')) { try { root.dispatchEvent(new CustomEvent('d2rc:loadouts', { detail: { why: 'other-tab' } })); } catch {} } });
    if (root.document) root.addEventListener('load', () => setTimeout(boot, 0));
  }

  root.Loadouts = { SCHEMA, VERSION, MODEL, FORM, SLOTS, SLOT_OF, BUCKET_OF, SLOT_LABEL, WEAPON_SLOTS, ARMOR_SLOTS, CLASS, STATS, TAGS, FIELDS, STATUS,
    idStr, hashNum, newId, blank, normalize, migrate, clone, toTemplate, fromTemplate, templateHoldsCopies, exactIds, needsReview, itemRef,
    snapshot, gameIds, fromEquipped, fromGameSlot, subclassFrom, resortSubclass, validate,
    makeStore, store, boot, protectedSet, has, namesFor, noteGame, gameHas, REASON, KEY, MIRROR };
  if (typeof module === 'object' && module.exports) module.exports = root.Loadouts;
})(typeof window !== 'undefined' ? window : globalThis);
