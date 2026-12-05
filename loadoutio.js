/* Portable builds, DIM interoperability and sharing (window.LoadoutIO, Task 05B). No DOM, no storage of its own:
   it parses, validates, normalizes, maps against a read the page already has, and builds export objects.
   The page owns every click, the one outbound read (a public dim.gg share, only after you paste a link and press Read)
   and every save (Loadouts.store). Loaded in every page's <head> after loadouts.js; require()d by tests/interop_tests.js.
   See docs/loadout-interoperability.md (compatibility matrix, pinned references, limits).

   Formats in:  d2rc.build / d2rc.builds / d2rc.backup / d2rc.share (ours, v 1), a bare d2rc.loadout,
                a DIM Loadout (dim-api shapes/loadouts.ts), a DIM share answer {loadout, shareUrl},
                a DIM "Download Data Backup" file (dim-data.json: loadouts only), DIM loadout links
                (app / beta.destinyitemmanager.com/.../loadouts?loadout=<json>, also what D2ArmorPicker opens),
                dim.gg/<shareId> (public read), D2 Command Center share links (#share=...).
   Formats out: d2rc.build (portable), d2rc.builds, d2rc.backup (private), a DIM Loadout and its loadouts?loadout= link,
                a share link (URL fragment, never sent to a server), a Discord text summary.

   Imported data is data, never a command: DIM's clearArmor / clearWeapons / clearMods / clearSpace are kept inert,
   nothing here moves, equips or changes anything, and instance ids from a file only count when that exact copy is in
   the signed-in account's own read with the same item hash. Public shares never carry ids into a mapping. */
(function(root){
  'use strict';
  const Lo = () => root.Loadouts;
  const FORMAT = { BUILD: 'd2rc.build', BUILDS: 'd2rc.builds', BACKUP: 'd2rc.backup', SHARE: 'd2rc.share' };
  const VERSION = 1;
  // pinned references the DIM shapes and link contract were read from (docs/loadout-interoperability.md)
  const REF = { dim: 'DestinyItemManager/DIM@b14bb3ef6a06', dimApi: 'DestinyItemManager/dim-api@8510ede5d9dc', d2ap: 'Mijago/D2ArmorPicker@74d906c476d1', checked: '2026-11-29' };
  const LIMITS = { file: 4000000, paste: 1000000, depth: 24, nodes: 300000, string: 20000, builds: 500, items: 80,
    shareChars: 8000, shareInput: 12000, shareRaw: 262144, fetchBytes: 524288, fetchMs: 10000, dimLink: 7500, discord: 2000 };
  const DIM_HOSTS = ['app.destinyitemmanager.com', 'beta.destinyitemmanager.com'];
  const DIM_API = 'https://api.destinyitemmanager.com/loadout_share';
  const DIM_APP = 'https://app.destinyitemmanager.com/loadouts';
  // Armor 3.0 stat hashes (DIM generated-enums StatHashes: the old Mobility ... Strength hashes, renamed in Edge of Fate)
  const STAT_HASH = { Weapons: 2996146975, Health: 392767087, Class: 1943323491, Grenade: 1735777505, Super: 144602215, Melee: 4244567218 };
  const STAT_OF = Object.fromEntries(Object.entries(STAT_HASH).map(([k, v]) => [v, k]));
  const UNSET_PLUG = 2166136261;
  const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const SECRET_KEY = /^(?:access_?token|refresh_?token|token|tokens|bearer|authorization|auth|apikey|api_key|x-api-key|password|secret|client_?secret|cookie|session)$/i;
  const DIM_LO_KEYS = new Set(['id', 'name', 'notes', 'classType', 'equipped', 'unequipped', 'parameters', 'createdAt', 'lastUpdatedAt', 'clearSpace']);
  const DIM_PARAM_MAPPED = new Set(['statConstraints', 'mods', 'modsByBucket', 'artifactUnlocks', 'exoticArmorHash', 'setBonuses', 'assumeArmorMasterwork', 'clearMods', 'clearWeapons', 'clearArmor']);
  const INERT = ['clearArmor', 'clearWeapons', 'clearMods', 'clearSpace'];

  const str = v => v == null ? '' : String(v);
  const clean = s => str(s).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').trim();
  const hashNum = v => { const n = typeof v === 'string' && /^\d{1,10}$/.test(v) ? +v : v; return Number.isInteger(n) && n > 0 && n <= 4294967295 ? n : null; };
  // ids read from a file: the 05A rule (strings, never a number that lost precision). They only ever count after the
  // exact copy is found in the signed-in account's own read. Ids written for DIM follow DIM's rule (digits only).
  const instId = v => typeof v === 'string' ? Lo().idStr(v) : null;
  const dimId = v => typeof v === 'string' && /^\d{1,32}$/.test(v) && v !== '0' ? v : null;
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const plain = v => JSON.parse(JSON.stringify(v === undefined ? null : v));

  /* ===================== safe JSON =====================
     Size first, then JSON.parse with a reviver that drops __proto__ / constructor / prototype keys (no prototype
     pollution through a later Object.assign), then a walk that bounds depth, node count and string length. */
  function byteLen(s){ try { return new TextEncoder().encode(s).length; } catch { return s.length * 3; } }
  // lim.nodes: the import center reads whole DIM backups, which hold more values than a pasted build may
  function safeParse(text, max, lim){
    max = max || LIMITS.paste;
    const maxNodes = (lim && lim.nodes) || LIMITS.nodes;
    if (typeof text !== 'string') throw new Error('Nothing to read');
    if (text.length > max || (text.length > max / 4 && byteLen(text) > max)) throw new Error('Too large (over ' + Math.round(max / 1e6 * 10) / 10 + ' MB). Nothing was read.');
    const t = text.replace(/^\uFEFF/, '').trim();
    if (!t) throw new Error('Nothing to read');
    let v;
    try { v = JSON.parse(t, (k, x) => BAD_KEYS.has(k) ? undefined : x); }
    catch { throw new Error('Not valid JSON. Paste the whole file, or a supported link.'); }
    let nodes = 0;
    (function walk(x, d){
      if (d > LIMITS.depth) throw new Error('Nested too deeply (over ' + LIMITS.depth + ' levels). Nothing was read.');
      if (++nodes > maxNodes) throw new Error('Too many values in one file. Nothing was read.');
      if (typeof x === 'string'){ if (x.length > LIMITS.string) throw new Error('A text value is too long (over ' + LIMITS.string + ' characters). Nothing was read.'); return; }
      if (typeof x === 'number' && !Number.isFinite(x)) throw new Error('Invalid number');
      if (Array.isArray(x)){ for (const y of x) walk(y, d + 1); return; }
      if (x && typeof x === 'object') for (const k of Object.keys(x)) walk(x[k], d + 1);
    })(v, 0);
    return v;
  }
  // drop anything that looks like a credential, at any depth (defense in depth: our builds never hold one)
  function scrubSecrets(v, d){
    d = d || 0;
    if (d > LIMITS.depth + 2) return null;
    if (Array.isArray(v)) return v.map(x => scrubSecrets(x, d + 1));
    if (!isObj(v)) return typeof v === 'string' && /^Bearer\s/i.test(v) ? '' : v;
    const o = {};
    for (const k of Object.keys(v)){ if (SECRET_KEY.test(k) || BAD_KEYS.has(k)) continue; o[k] = scrubSecrets(v[k], d + 1); }
    return o;
  }
  /* privacy check for anything that leaves as a portable build or share: account, character and instance ids, tokens.
     Returns a list of findings (empty = clean). Hashes are uint32 (10 digits at most); Bungie ids are 17 to 20 digits. */
  function privacyFindings(obj, opts){
    opts = opts || {};
    const out = [];
    (function walk(x, path){
      if (Array.isArray(x)){ x.forEach((y, i) => walk(y, path + '[' + i + ']')); return; }
      if (isObj(x)){ for (const k of Object.keys(x)){
        if (/membership|characterid|instance|^account$|^owner$|bnet|platform/i.test(k) && x[k] != null && x[k] !== '' && !(isObj(x[k]) && !Object.keys(x[k]).length)) out.push(path + '.' + k);
        if (SECRET_KEY.test(k)) out.push(path + '.' + k);
        if (k === 'notes' && opts.allowNotes) continue;
        walk(x[k], path + '.' + k);
      } return; }
      const s = String(x);
      if ((typeof x === 'number' && x > 4294967295) || (typeof x === 'string' && /(^|\D)\d{15,}(\D|$)/.test(s))) out.push(path);
      if (typeof x === 'string' && /bearer\s|eyJ[A-Za-z0-9_-]{10,}/i.test(s)) out.push(path);
    })(obj, '$');
    return out;
  }

  /* ===================== links ===================== */
  // dim.gg/<shareId>[/slug] (DIM's own pattern, but only with the dim.gg host: a bare word is never fetched)
  function dimGGId(text){
    const m = clean(text).match(/^(?:https?:\/\/)?(?:www\.)?dim\.gg\/([a-z0-9]{7,20})(?:\/[A-Za-z0-9._~%-]*)?\/?$/i);
    return m ? m[1].toLowerCase() : null;
  }
  // classify one pasted line; never fetches. selfOrigins = origins whose #share= links are ours.
  function classifyLink(text, selfOrigins){
    const t = clean(text);
    if (t.length > LIMITS.paste) throw new Error('That link is too long.');
    const id = dimGGId(t);
    if (id) return { kind: 'dimgg', shareId: id };
    let u; try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : 'https://' + t); } catch { return null; }
    if (u.username || u.password || u.port) throw new Error('Links with a user name, password or port are not accepted.');
    if (DIM_HOSTS.includes(u.hostname)){
      if (u.protocol !== 'https:') throw new Error('DIM links must use https.');
      if (!/\/loadouts\/?$/.test(u.pathname)) throw new Error('That DIM link is not a loadout link. In DIM, share the loadout and copy its link.');
      const raw = u.searchParams.get('loadout');
      if (!raw) throw new Error('That DIM link has no loadout in it.');
      return { kind: 'dimurl', dim: safeParse(raw, LIMITS.paste), host: u.hostname };
    }
    const selves = (selfOrigins || []).map(o => { try { return new URL(o).origin; } catch { return ''; } }).filter(Boolean);
    if (selves.includes(u.origin) && /^#share=/.test(u.hash)) return { kind: 'share', code: u.hash.slice(7) };
    if (u.protocol === 'http:' || u.protocol === 'https:') throw new Error('Links from ' + u.hostname + ' are not supported. Supported: dim.gg/<id>, app.destinyitemmanager.com/loadouts?loadout=..., D2 Command Center share links.');
    return null;
  }
  /* The one outbound read: DIM's public share endpoint (GET /loadout_share, open CORS, no key, no sign-in).
     https only, fixed host and path, id pattern checked, no credentials, no referrer, redirects refused, 10 s bound,
     size bound, JSON only. Records a view on DIM's side (DIM's own app does the same). */
  async function fetchDimShare(shareId, fetchImpl){
    if (!/^[a-z0-9]{7,20}$/.test(str(shareId))) throw new Error('Not a dim.gg share id');
    const f = fetchImpl || (root.fetch && root.fetch.bind(root));
    if (!f) throw new Error('This browser cannot read links');
    const url = DIM_API + '?shareId=' + encodeURIComponent(shareId);
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), LIMITS.fetchMs) : null;
    let r;
    try { r = await f(url, { method: 'GET', credentials: 'omit', mode: 'cors', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', headers: { Accept: 'application/json' }, signal: ctl ? ctl.signal : undefined }); }
    catch (e){ throw Object.assign(new Error(e && e.name === 'AbortError' ? 'DIM did not answer within 10 seconds.' : 'Could not reach DIM (offline, blocked by the browser, or DIM changed its rules).'), { code: 'network', manual: true }); }
    finally { if (timer) clearTimeout(timer); }
    if (r.status === 404) throw Object.assign(new Error('That dim.gg share does not exist (or DIM removed it).'), { code: 404 });
    if (!r.ok) throw Object.assign(new Error('DIM answered ' + r.status + '. Try again later.'), { code: r.status, manual: true });
    if (r.redirected || (r.url && r.url.split('?')[0] !== DIM_API)) throw new Error('DIM sent the request somewhere else; nothing was read.');
    const ct = (r.headers && r.headers.get && r.headers.get('content-type')) || '';
    if (!/json/i.test(ct)) throw new Error('DIM did not answer with a loadout.');
    const n = +((r.headers && r.headers.get && r.headers.get('content-length')) || 0);
    if (n > LIMITS.fetchBytes) throw new Error('DIM answered with more data than a loadout needs; nothing was read.');
    const text = await r.text();
    const obj = safeParse(text, LIMITS.fetchBytes);
    if (!isObj(obj) || !isObj(obj.loadout)) throw new Error('DIM did not answer with a loadout.');
    return { loadout: obj.loadout, shareUrl: /^https:\/\/dim\.gg\/[a-z0-9]{7,20}(\/[A-Za-z0-9._~%-]*)?$/i.test(str(obj.shareUrl)) ? obj.shareUrl : 'https://dim.gg/' + shareId };
  }

  /* ===================== reading formats =====================
     Every reader returns entries: { key, source, format, label, tpl (a normalized template: no account, no ids),
     ids (instance ids per tpl item, only from a source that may be yours; verified later against your read), subId,
     native (an owned build, only for a same account backup restore), sameAccount, selected, warnings, losses,
     unsupported, ignored, foreignIds, alias } */
  function entryBase(o){
    return Object.assign({ key: '', source: '', format: '', label: '', tpl: null, ids: [], subId: null, native: null, sameAccount: null, selected: true, warnings: [], losses: [], unsupported: [], ignored: [], foreignIds: 0, alias: '' }, o);
  }
  const DIM_FMT = { dimurl: 'DIM loadout link', dimgg: 'dim.gg share (public)', dimjson: 'DIM loadout JSON', dimshare: 'DIM share answer', dimbackup: 'DIM data backup (loadouts only)' };
  function slotOfHash(h, defs){ const d = defs && defs[h]; if (!d) return null; return Lo().SLOT_OF[d.b] || 'extra:' + (d.b || 0); }
  function socketPlugs(so, warn){
    if (so == null) return [];
    if (!isObj(so)){ warn('Socket choices in an unreadable shape were skipped'); return []; }
    const out = [];
    for (const k of Object.keys(so)){
      const i = /^\d{1,2}$/.test(k) ? +k : -1, h = hashNum(so[k]);
      if (i < 0 || i > 63 || !h){ warn('A socket choice with an invalid index or hash was skipped'); continue; }
      if (h !== UNSET_PLUG) out.push({ socket: i, hash: h });
    }
    return out.sort((a, b) => a.socket - b.socket).slice(0, 64);
  }
  /* A DIM Loadout (dim-api shapes/loadouts.ts) to a template plus the ids it carried.
     ctx: { defs (hash -> {n, b, tier, c}), plugCategoryOf, setName, account }. trust: may its ids be yours? */
  function fromDim(d, ctx, meta){
    ctx = ctx || {}; meta = meta || {};
    const L = Lo(), defs = ctx.defs || null;
    const e = entryBase({ source: meta.source || 'paste', format: meta.format || 'dimjson', label: DIM_FMT[meta.format || 'dimjson'] || 'DIM loadout' });
    const warn = m => { if (!e.warnings.includes(m)) e.warnings.push(m); }, lose = m => { if (!e.losses.includes(m)) e.losses.push(m); };
    if (!isObj(d)) throw new Error('Not a DIM loadout');
    const trust = !!meta.trust;
    const raw = { schema: L.SCHEMA, v: L.VERSION, form: L.FORM.TEMPLATE, name: clean(d.name).slice(0, 80) || 'DIM loadout', notes: '', cls: [0, 1, 2].includes(d.classType) ? d.classType : 3,
      items: [], subclass: null, mods: null, cosmetics: null, artifact: null, exotic: {}, setBonuses: null, stats: { targets: {} }, upgrades: {}, known: {}, ext: { dim: {} } };
    if (clean(d.name).length > 80) warn('Name shortened to 80 characters');
    if (d.notes != null){ const n = str(d.notes); raw.notes = n.slice(0, 4000); if (n.length > 4000) warn('Notes shortened to 4000 characters'); }
    const dimExt = raw.ext.dim;
    if (typeof d.id === 'string' && d.id.length <= 60) dimExt.id = clean(d.id);
    // when DIM made and last changed it: source facts, never this app's timestamps
    for (const k of ['createdAt', 'lastUpdatedAt']) if (Number.isSafeInteger(d[k]) && d[k] > 0) dimExt[k] = d[k];
    const extra = [], ids = [];
    let subId = null, nItems = 0, foreign = 0;
    const take = (list, equip) => {
      if (list == null) return;
      if (!Array.isArray(list)){ warn((equip ? 'Equipped' : 'Unequipped') + ' items in an unreadable shape were skipped'); return; }
      for (const it of list){
        if (!isObj(it)){ warn('An item in an unreadable shape was skipped'); continue; }
        const h = hashNum(it.hash);
        if (!h){ warn('An item with an invalid hash was skipped'); continue; }
        if (++nItems > LIMITS.items){ lose('More than ' + LIMITS.items + ' items: the rest were not imported'); continue; }
        const plugs = socketPlugs(it.socketOverrides, warn);
        const id = instId(it.id);
        if (id && !trust) foreign++;
        const slot = defs ? slotOfHash(h, defs) : null;
        if (slot === 'subclass'){
          if (equip && !raw.subclass){ raw.subclass = { hash: h, plugs, other: [] }; if (trust) subId = id; }
          else extra.push({ hash: h, equip, socketOverrides: it.socketOverrides && isObj(it.socketOverrides) ? Object.fromEntries(plugs.map(p => [p.socket, p.hash])) : undefined });
          continue;
        }
        if (slot && slot.startsWith('extra:')){   // emblem, ship, sparrow, artifact, consumables...: kept for DIM, not shown here
          extra.push(Object.assign({ hash: h, equip }, plugs.length ? { socketOverrides: Object.fromEntries(plugs.map(p => [p.socket, p.hash])) } : {}, Number.isSafeInteger(it.amount) && it.amount > 1 ? { amount: Math.min(it.amount, 9999) } : {}));
          continue;
        }
        const ref = { slot: slot || 'unplaced', hash: h, equip, plugs };
        if (Number.isSafeInteger(it.craftedDate) && it.craftedDate > 0) ref.crafted = it.craftedDate;
        if (Number.isSafeInteger(it.amount) && it.amount > 1) lose('Item amounts (consumables) are not kept');
        if (!slot) ref.note = defs ? 'Not in this copy of the manifest' : 'Slot not known yet';
        raw.items.push(ref); ids.push(trust ? id : null);
      }
    };
    take(d.equipped, true); take(d.unequipped, false);
    if (!defs) warn('Item names and slots load with the manifest; slots are placed when it is ready');
    if (extra.length){ dimExt.extraItems = extra; e.unsupported.push(extra.length + ' item' + (extra.length === 1 ? '' : 's') + ' outside weapons, armor, ghost and subclass (emblem, ship, sparrow, artifact...): kept for a DIM export, not shown'); }
    if (raw.items.some(x => x.slot === 'unplaced')) warn('Some items could not be placed in a slot (not in this copy of the manifest)');
    // parameters
    const p = isObj(d.parameters) ? d.parameters : {};
    if (d.parameters != null && !isObj(d.parameters)) warn('Loadout parameters in an unreadable shape were skipped');
    if (Array.isArray(p.statConstraints)){
      let pr = 0;
      const legacy = [];
      for (const c of p.statConstraints.slice(0, 12)){
        if (!isObj(c)) continue;
        const n = STAT_OF[hashNum(c.statHash)];
        if (!n){ lose('A stat target for an unknown stat (' + clean(c.statHash).slice(0, 12) + ') was not imported'); continue; }
        if (raw.stats.targets[n]) continue;
        const num = v => Number.isFinite(v) ? Math.max(0, Math.min(200, Math.round(v))) : null;
        const t = { priority: ++pr, min: num(c.minStat), max: num(c.maxStat) };
        if (t.max === 200) t.max = null;
        if (c.minTier != null || c.maxTier != null){
          const lg = { minTier: Number.isFinite(c.minTier) ? Math.max(0, Math.min(10, c.minTier | 0)) : null, maxTier: Number.isFinite(c.maxTier) ? Math.max(0, Math.min(10, c.maxTier | 0)) : null };
          if (lg.minTier != null || lg.maxTier != null){ t.legacy = lg; if (t.min == null && lg.minTier) legacy.push(n + ' tier ' + lg.minTier); }
        }
        raw.stats.targets[n] = t;
      }
      if (legacy.length) warn('Old tier targets (from before Edge of Fate): ' + legacy.join(', ') + '. Kept as tiers, not turned into stat values.');
      raw.known.stats = 'manual';
    }
    if (Array.isArray(p.mods)){ raw.mods = p.mods.map(hashNum).filter(Boolean).slice(0, 120); if (raw.mods.length < p.mods.length) warn('Mods with an invalid hash were skipped'); raw.known.mods = raw.mods.length ? 'manual' : 'empty'; }
    if (isObj(p.modsByBucket)){
      const bySlot = {}, other = {};
      for (const k of Object.keys(p.modsByBucket)){
        const b = hashNum(k), list = Array.isArray(p.modsByBucket[k]) ? p.modsByBucket[k].map(hashNum).filter(Boolean).slice(0, 20) : [];
        if (!b) continue;
        const s = L.SLOT_OF[b];
        if (s) bySlot[s] = list; else other[b] = list;
      }
      raw.cosmetics = { bySlot };
      if (Object.keys(other).length){ dimExt.modsByBucket = other; e.unsupported.push('Plugs for other buckets kept for a DIM export'); }
      raw.known.cosmetics = 'manual';
    }
    if (isObj(p.artifactUnlocks)){
      const a = p.artifactUnlocks, u = Array.isArray(a.unlockedItemHashes) ? a.unlockedItemHashes.map(hashNum).filter(Boolean).slice(0, 40) : [];
      raw.artifact = Object.assign({ unlocked: u }, Number.isInteger(a.seasonNumber) && a.seasonNumber > 0 && a.seasonNumber < 1000 ? { season: a.seasonNumber } : {});
      raw.known.artifact = 'manual';
      if (raw.artifact.season == null) warn('Artifact perks without a season number');
    }
    if (p.exoticArmorHash != null){
      const x = hashNum(p.exoticArmorHash);
      if (x) raw.exotic.armor = x;
      else if (p.exoticArmorHash === -1 || p.exoticArmorHash === -2){ dimExt.exoticArmorHash = p.exoticArmorHash; e.unsupported.push(p.exoticArmorHash === -1 ? 'Exotic choice: no exotic (kept for DIM)' : 'Exotic choice: any exotic (kept for DIM)'); }
    }
    if (isObj(p.setBonuses)){
      raw.setBonuses = Object.keys(p.setBonuses).map(k => ({ hash: hashNum(k), count: Math.max(0, Math.min(5, +p.setBonuses[k] | 0)), name: clean(ctx.setName ? ctx.setName(hashNum(k)) : '') })).filter(s => s.hash && s.count).slice(0, 12);
      raw.known.setBonuses = 'manual';
    }
    if (p.assumeArmorMasterwork != null){ const a = p.assumeArmorMasterwork; raw.upgrades.masterworkArmor = a >= 2 ? true : a === 1 ? false : null; dimExt.assumeArmorMasterwork = Number.isInteger(a) && a >= 1 && a <= 4 ? a : null; }
    const inert = {};
    for (const k of INERT){ const v = k === 'clearSpace' ? d.clearSpace : p[k]; if (typeof v === 'boolean') inert[k] = v; }
    if (Object.keys(inert).length) dimExt.inert = inert;
    const on = Object.keys(inert).filter(k => inert[k]);
    if (on.length) warn('DIM clear settings (' + on.join(', ') + ') are kept inert: D2 Command Center never removes gear or mods, and does not send them back to DIM.');
    const rest = {};
    for (const k of Object.keys(p)) if (!DIM_PARAM_MAPPED.has(k)) rest[k] = plain(p[k]);
    if (Object.keys(rest).length){ dimExt.parameters = scrubSecrets(rest); e.unsupported.push('DIM settings kept for a DIM export, not used here: ' + Object.keys(rest).slice(0, 8).join(', ')); }
    const top = {};
    for (const k of Object.keys(d)) if (!DIM_LO_KEYS.has(k)) top[k] = plain(d[k]);
    if (Object.keys(top).length){ dimExt.extra = stripIds(scrubSecrets(top)); e.unsupported.push('Unknown DIM fields kept as data: ' + Object.keys(top).slice(0, 8).join(', ')); }
    // what this template knows
    const W = L.WEAPON_SLOTS, A = L.ARMOR_SLOTS;
    raw.known.weapons = raw.items.some(x => W.includes(x.slot)) ? 'manual' : 'empty';
    raw.known.armor = raw.items.some(x => A.includes(x.slot)) ? 'manual' : 'empty';
    raw.known.ghost = raw.items.some(x => x.slot === 'ghost') ? 'manual' : 'empty';
    raw.known.subclass = raw.subclass ? 'partial' : 'empty';
    raw.known.perks = raw.items.some(x => x.plugs.length) ? 'manual' : 'empty';
    if (raw.subclass && ctx.plugCategoryOf) sortSubclass(raw.subclass, ctx.plugCategoryOf, raw.known);
    raw.provenance = { source: 'import-dim', at: Date.now(), app: 'd2rollcheck', format: e.format, from: e.source, ref: REF.dim };
    if (dimExt.id) raw.provenance.importKey = 'dim:' + dimExt.id;
    raw.game = { manifest: ctx.manifest || null };
    e.tpl = L.normalize(raw, { rarityOf: defs ? (h => (defs[h] || {}).tier) : null });
    if (!e.tpl.exotic.armor && raw.exotic.armor) e.tpl.exotic.armor = raw.exotic.armor;
    e.ids = ids.slice(0, e.tpl.items.length); e.subId = subId;
    e.foreignIds = foreign;
    if (foreign) e.warnings.push(foreign + ' item instance id' + (foreign === 1 ? '' : 's') + ' from another player (or a public share) dropped: items are matched to your own gear by definition and perks.');
    e.key = raw.provenance.importKey || '';
    return e;
  }
  /* Kept, opaque data (ext.dim, unknown DIM fields) can hold another player's or your own private ids anywhere.
     Before such data travels (portable file, share link, DIM link without your ids) drop: id-like keys (id, ids,
     ...Id, instance, membership, character, account, owner, platform, bnet), numbers that do not fit a definition hash, and strings with a run of 15 or more digits
     (so a DIM search query that names item instances, like id:'6917...', is dropped; is:weapon stays). */
  const PRIVATE_KEY = /^ids?$|Ids?$|_ids?$|instance|membership|character|account|owner|platform|bnet/i;
  function stripIds(v, d){
    d = d || 0;
    if (d > LIMITS.depth + 2) return null;
    if (Array.isArray(v)) return v.map(x => stripIds(x, d + 1)).filter(x => x !== undefined);
    if (isObj(v)){ const o = {}; for (const k of Object.keys(v)){ if (PRIVATE_KEY.test(k) || SECRET_KEY.test(k) || BAD_KEYS.has(k)) continue; const x = stripIds(v[k], d + 1); if (x !== undefined) o[k] = x; } return o; }
    if (typeof v === 'number') return Number.isFinite(v) && Math.abs(v) <= 4294967295 ? v : undefined;
    if (typeof v === 'string') return /\d{15,}/.test(v) || /^Bearer\s/i.test(v) ? undefined : v;
    return v;
  }
  function sortSubclass(s, cat, known){
    const t = Lo().subclassFrom(s.hash, null, (s.plugs || []).reduce((a, p) => { a[p.socket] = p.hash; return a; }, []), cat);
    Object.assign(s, { super: t.super, abilities: t.abilities, aspects: t.aspects, fragments: t.fragments, other: t.other });
    if (known) known.subclass = t.sorted ? 'manual' : 'partial';
    return s;
  }
  // native build object -> entry. owned + same account = restore (lossless); anything else becomes a template.
  function fromNative(b, ctx, meta){
    ctx = ctx || {}; meta = meta || {};
    const L = Lo();
    const e = entryBase({ source: meta.source || 'paste', format: meta.format || 'native', label: meta.label || 'D2 Command Center build' });
    const n = L.normalize(b);
    if (n.items.length >= LIMITS.items) e.warnings.push('Only the first ' + LIMITS.items + ' items were kept');
    const mine = ctx.account && n.account && n.account.membershipId && n.account.membershipId === String(ctx.account.membershipId);
    if (n.form === L.FORM.OWNED){
      e.sameAccount = !!mine;
      if (mine && meta.allowRestore !== false){ e.native = n; e.ids = n.items.map(x => x.id || null); e.subId = n.subclass && n.subclass.id || null; }
      else if (n.account && n.account.membershipId){ e.warnings.push(ctx.account ? 'Saved for another Destiny account: its item instance ids were dropped and items are matched to your gear instead.' : 'Sign in to restore exact copies; until then it is read as a template.'); e.foreignIds = L.exactIds(n).length; }
    }
    e.tpl = L.toTemplate(n);
    e.tpl.name = n.name; e.tpl.notes = n.notes; e.tpl.tags = n.tags.slice();
    e.tpl.provenance = Object.assign({}, e.tpl.provenance, { source: 'import-json', format: e.format, from: e.source, importKey: 'd2rc:' + n.id });
    e.key = 'd2rc:' + n.id; e.nativeId = n.id; e.nativeRev = n.rev;
    if (Object.keys(n.ext || {}).length) e.unsupported.push('Fields from a newer or other version kept as data: ' + Object.keys(n.ext).slice(0, 8).join(', '));
    if (n.known.artifact === 'unsupported' && n.artifact) e.warnings.push('Artifact data kept but not read');
    return e;
  }
  /* Parse whatever was pasted or picked (text) into entries. Links are classified; a dim.gg link returns
     { pending: 'dimgg', shareId } so the page can ask before reading it. Throws a plain reason when nothing fits. */
  function parseText(text, ctx, meta){
    ctx = ctx || {}; meta = meta || {};
    const t = str(text).trim();
    if (!t) throw new Error('Paste a build, a DIM link, or pick a file.');
    if (!/^[[{]/.test(t)){
      const lines = t.split(/\s+/).filter(Boolean);
      if (lines.length > 20) throw new Error('Too many links at once (20 at most).');
      const out = { entries: [], pending: [] };
      for (const line of lines){
        const c = classifyLink(line, ctx.selfOrigins);
        if (!c) throw new Error('Not a build or a supported link: ' + line.slice(0, 60));
        if (c.kind === 'dimgg') out.pending.push({ kind: 'dimgg', shareId: c.shareId, text: line });
        else if (c.kind === 'share') out.pending.push({ kind: 'share', code: c.code, text: line });
        else out.entries.push(...fromObject(c.dim, ctx, { source: 'link', format: 'dimurl', trust: true }).entries);
      }
      return out;
    }
    return fromObject(safeParse(t, meta.max || LIMITS.paste), ctx, meta);
  }
  function fromObject(obj, ctx, meta){
    ctx = ctx || {}; meta = meta || {};
    const out = { entries: [], pending: [], ignored: [], format: '' };
    const many = (list, fn) => { if (list.length > LIMITS.builds) throw new Error('More than ' + LIMITS.builds + ' builds in one file.'); list.forEach(fn); };
    if (Array.isArray(obj)){
      many(obj, x => { if (isObj(x) && x.schema) out.entries.push(fromNative(x, ctx, meta)); else if (isObj(x) && (x.equipped || x.unequipped || x.parameters)) out.entries.push(fromDim(x, ctx, Object.assign({ format: 'dimjson', trust: true }, meta))); else throw new Error('A list item is neither a build nor a DIM loadout'); });
      return out;
    }
    if (!isObj(obj)) throw new Error('Not a build');
    if (typeof obj.format === 'string' && /^d2rc\./.test(obj.format)){
      const v = obj.v == null ? 1 : obj.v;
      if (!Number.isInteger(v) || v < 1) throw new Error('Unreadable version');
      if (v > VERSION) throw new Error('Made by a newer version of D2 Command Center (' + clean(obj.format).slice(0, 30) + ' v' + v + '). Update the app to read it. Nothing was imported.');
      out.format = obj.format;
      if (obj.format === FORMAT.BUILD){ if (!isObj(obj.build)) throw new Error('The file has no build in it'); out.entries.push(fromNative(obj.build, ctx, Object.assign({ format: 'build', label: 'Portable build v' + v, allowRestore: false }, meta))); }
      else if (obj.format === FORMAT.BUILDS){ if (!Array.isArray(obj.builds)) throw new Error('The file has no builds in it'); many(obj.builds, b => out.entries.push(fromNative(b, ctx, Object.assign({ format: 'builds', label: 'Portable builds v' + v, allowRestore: false }, meta)))); }
      else if (obj.format === FORMAT.SHARE){ if (!isObj(obj.build)) throw new Error('The share has no build in it'); const e = fromNative(obj.build, ctx, Object.assign({ format: 'share', label: 'D2 Command Center share link', allowRestore: false }, meta)); e.alias = clean(obj.by).slice(0, 40); e.foreignIds = 0; out.entries.push(e); }
      else if (obj.format === FORMAT.BACKUP){
        if (!Array.isArray(obj.builds)) throw new Error('The backup has no builds in it');
        const acct = isObj(obj.account) ? obj.account : null;
        const mine = !!(ctx.account && acct && String(acct.membershipId) === String(ctx.account.membershipId));
        many(obj.builds, b => { const e = fromNative(b, ctx, Object.assign({ format: 'backup', label: 'Private backup v' + v, allowRestore: mine }, meta)); if (!mine) e.sameAccount = false; out.entries.push(e); });
        if (!mine) out.ignored.push(ctx.account ? 'This backup is from another Destiny account: builds come in as templates, their instance ids are not used.' : 'Sign in to restore exact copies from a backup.');
      }
      else throw new Error('Unknown D2 Command Center format ' + clean(obj.format).slice(0, 30));
      return out;
    }
    if (obj.schema != null){ out.format = 'native'; out.entries.push(fromNative(obj, ctx, Object.assign({ format: 'native', label: 'D2 Command Center build' }, meta))); return out; }
    if (isObj(obj.loadout) && (obj.shareUrl || obj.loadout.equipped || obj.loadout.parameters)){ out.format = 'dimshare'; out.entries.push(fromDim(obj.loadout, ctx, Object.assign({}, meta, { format: meta.format === 'dimgg' ? 'dimgg' : 'dimshare', trust: false }))); return out; }
    if (Array.isArray(obj.loadouts) && ('settings' in obj || 'tags' in obj || (obj.loadouts[0] && isObj(obj.loadouts[0].loadout)))){
      out.format = 'dimbackup';
      const me = ctx.account ? String(ctx.account.membershipId) : '';
      const profiles = new Set();
      many(obj.loadouts, x => {
        if (!isObj(x) || !isObj(x.loadout)) return;
        if (x.destinyVersion != null && x.destinyVersion !== 2){ out.d1 = (out.d1 || 0) + 1; return; }
        const pid = instId(str(x.platformMembershipId));
        const mine = !!(me && pid && pid === me);
        profiles.add(pid || '');
        const e = fromDim(x.loadout, ctx, Object.assign({}, meta, { format: 'dimbackup', trust: mine }));
        e.sameAccount = me ? mine : null;
        if (me && !mine){ e.selected = false; e.warnings.unshift('From another Destiny profile in this DIM backup (' + (pid ? 'membership ending ' + pid.slice(-4) : 'no membership') + '): not selected, its instance ids are not used.'); }
        out.entries.push(e);
      });
      if (out.d1) out.ignored.push(out.d1 + ' Destiny 1 loadout' + (out.d1 === 1 ? '' : 's') + ' skipped');
      const count = k => Array.isArray(obj[k]) ? obj[k].length : 0;
      const ign = [];
      if (obj.settings) ign.push('DIM settings');
      if (count('tags')) ign.push(count('tags') + ' item tags and notes');
      if (count('itemHashTags')) ign.push(count('itemHashTags') + ' item hash tags');
      if (count('searches')) ign.push(count('searches') + ' saved searches');
      if (count('triumphs')) ign.push('tracked triumphs');
      if (ign.length) out.ignored.push('Not imported (only loadouts are read): ' + ign.join(', ') + '. Tags go to DIM only through the CSV export.');
      if (profiles.size > 1) out.ignored.push('This backup holds loadouts for ' + profiles.size + ' Destiny profiles; only the signed-in one is selected.');
      return out;
    }
    if (Array.isArray(obj.equipped) || Array.isArray(obj.unequipped) || isObj(obj.parameters)){ out.format = 'dimjson'; out.entries.push(fromDim(obj, ctx, Object.assign({ format: 'dimjson', trust: true }, meta))); return out; }
    throw new Error('Not a format D2 Command Center reads. Supported: D2 Command Center builds and backups, DIM loadouts, DIM data backups, DIM and dim.gg links.');
  }

  /* ===================== mapping to the recipient's own gear =====================
     Per template item: exact (this account's copy, id verified in the read with the same hash), match (copies of the
     same item whose current plugs include every desired plug), differs (same item, other plugs), reissue (an item of
     the same name and slot but another hash: reissue, adept, other exotic version), missing (farm target), unknown
     (not signed in / no read). Deterministic order; nothing is ever chosen for you except an exact copy. */
  function resolve(e, snap, defs){
    const L = Lo(), tpl = e.tpl;
    defs = defs || {};
    const all = snap ? Object.values(snap.items) : [];
    const byHash = {};
    for (const r of all) (byHash[r.hash] = byHash[r.hash] || []).push(r);
    const nameOf = h => clean((defs[h] || {}).n).toLowerCase();
    const rows = tpl.items.map((x, i) => {
      const want = (x.plugs || []).map(p => p.hash).filter(Boolean);
      const row = { i, slot: x.slot, hash: x.hash, equip: x.equip !== false, want, status: 'unknown', chosen: null, cands: [], note: '' };
      if (!snap){ row.note = 'Sign in to compare with your gear'; return row; }
      const src = e.ids[i];
      if (src){ const r = snap.items[src]; if (r && r.hash === x.hash){ row.status = 'exact'; row.chosen = src; row.cands = [cand(r, want, snap)]; return row; } row.note = 'The copy in the source is not in your current read'; }
      const same = (byHash[x.hash] || []).map(r => cand(r, want, snap)).sort(order);
      if (same.length){ row.cands = same; row.status = same.some(c => c.full) ? 'match' : 'differs'; return row; }
      const nm = nameOf(x.hash), bucket = (defs[x.hash] || {}).b;
      const re = nm ? all.filter(r => r.hash !== x.hash && clean(r.name).toLowerCase() === nm && (!bucket || r.bucket === bucket)).map(r => cand(r, want, snap)).sort(order) : [];
      if (re.length){ row.cands = re; row.status = 'reissue'; return row; }
      row.status = 'missing';
      return row;
    });
    const sub = tpl.subclass && tpl.subclass.hash ? { hash: tpl.subclass.hash, status: !snap ? 'unknown' : (byHash[tpl.subclass.hash] || []).length ? 'match' : 'missing' } : null;
    const count = s => rows.filter(r => r.status === s).length;
    return { rows, sub, summary: { total: rows.length, exact: count('exact'), match: count('match'), differs: count('differs'), reissue: count('reissue'), missing: count('missing'), unknown: count('unknown') } };
  }
  function cand(r, want, snap){
    const have = new Set((snap.sockets[r.id] || []).filter(Boolean));
    const got = want.filter(h => have.has(h)).length;
    return { id: r.id, hash: r.hash, name: r.name, loc: r.loc, power: r.power || 0, tier: r.tier || 0, equipped: !!r.equipped, got, of: want.length, full: got === want.length, socketsKnown: !!snap.sockets[r.id] };
  }
  const order = (a, b) => (b.full - a.full) || (b.got - a.got) || (b.equipped - a.equipped) || (b.power - a.power) || (b.tier - a.tier) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const STATUS_WORD = { exact: 'Exact copy (yours)', match: 'You own it, perks match', differs: 'You own it, other perks', reissue: 'Other version owned', missing: 'Missing: farm target', unknown: 'Not compared' };

  /* What gets saved. mode: 'template' (portable, protects nothing), 'mapped' (your build: exact copies and the copies
     you picked by hand become exact references that protect; everything else stays a requirement), 'restore'
     (a same account backup: the build as it was saved). choices: { itemIndex: instanceId } picked in the preview. */
  function toSave(e, mapping, mode, o){
    o = o || {};
    const L = Lo();
    if (mode === 'restore'){
      if (!e.native) throw new Error('Only a backup from this Destiny account can be restored as it was');
      const b = L.normalize(e.native);
      if (!o.account || !b.account || String(o.account.membershipId) !== String(b.account.membershipId)) throw new Error('Only a backup from this Destiny account can be restored as it was');
      if (!o.snap || !o.snap.items) throw new Error('Wait until your inventory has been read, then restore');
      let changed = 0;
      b.items = b.items.map(x => {
        if (x.res !== 'exact' || !x.id) return x;
        const r = o.snap.items[x.id];
        if (r && r.hash === x.hash) return x;
        changed++;
        return Object.assign({}, x, { res: r ? 'unresolved' : 'missing', note: r ? 'In the backup, but that copy is another item in your inventory' : 'In the backup, but not in your inventory when restored' });
      });
      if (b.subclass && b.subclass.id){ const r = o.snap.items[b.subclass.id]; if (!r || r.hash !== b.subclass.hash){ b.subclass.id = null; changed++; } }
      e.restoreChanged = changed;
      if (o.name) b.name = clean(o.name).slice(0, 80) || b.name;
      b.provenance = Object.assign({}, b.provenance, { restoredAt: Date.now(), restoredFrom: e.format });
      return b;
    }
    const t = L.normalize(e.tpl);
    if (o.name) t.name = clean(o.name).slice(0, 80) || t.name;
    if (mode !== 'mapped') return t;
    if (!o.account || !o.account.membershipId) throw new Error('Sign in to map a build to your gear');
    const raw = plain(t);
    raw.form = L.FORM.OWNED; raw.account = { membershipType: +o.account.membershipType || 0, membershipId: String(o.account.membershipId) };
    const picks = o.choices || {};
    raw.items = t.items.map((x, i) => {
      const row = mapping && mapping.rows[i];
      const pick = picks[i] && row && row.cands.some(c => c.id === picks[i]) ? picks[i] : row && row.status === 'exact' ? row.chosen : null;
      return Object.assign({}, x, pick ? { id: pick, res: 'exact', sockets: o.snap && o.snap.sockets[pick] || null } : { id: null, res: 'definition' });
    });
    raw.provenance = Object.assign({}, t.provenance, { mapped: Date.now() });
    return L.normalize(raw);
  }

  /* ===================== duplicates ===================== */
  function fnv(s){ let h = 0x811c9dc5; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); }
  // content fingerprint: class, subclass and plugs, items (slot, hash, equipped, desired plugs), mods, targets. Not the name.
  function fingerprint(lo){
    const L = Lo(), t = lo.form === L.FORM.TEMPLATE ? lo : L.toTemplate(lo);
    const ps = a => (a || []).map(p => p.hash).sort((x, y) => x - y).join('.');
    const sc = t.subclass ? t.subclass.hash + ':' + (t.subclass.plugs ? ps(t.subclass.plugs) : [t.subclass.super].concat(t.subclass.aspects || [], t.subclass.fragments || []).filter(Boolean).sort().join('.')) : '-';
    const it = t.items.map(x => x.slot + ':' + x.hash + ':' + (x.equip !== false ? 1 : 0) + ':' + ps(x.plugs)).sort().join('|');
    const st = Object.entries(t.stats.targets || {}).map(([k, v]) => k + (v.min != null ? v.min : '') + '/' + (v.max != null ? v.max : '')).sort().join(',');
    return fnv([t.cls, sc, it, (t.mods || []).slice().sort((a, b) => a - b).join('.'), st].join('#'));
  }
  // existing builds this entry duplicates: same source key, same id (a backup of this browser), or the same content
  function duplicates(e, builds){
    const fp = fingerprint(e.native || e.tpl);
    const out = [];
    for (const b of builds || []){
      const why = [];
      if (e.nativeId && b.id === e.nativeId) why.push(b.rev === e.nativeRev ? 'same build, same revision' : 'same build, revision ' + b.rev + ' here vs ' + e.nativeRev);
      else if (e.key && b.provenance && b.provenance.importKey === e.key) why.push('imported from the same source before');
      if (fingerprint(b) === fp) why.push('same gear and settings');
      if (why.length) out.push({ id: b.id, name: b.name, rev: b.rev, form: b.form, why, same: why.some(w => /same gear/.test(w)) });
    }
    return out;
  }

  /* ===================== export ===================== */
  // the portable copy of a build: a template with only what the person chose to include (notes, tags, alias)
  function portable(lo, o){
    o = o || {};
    const L = Lo(), t = L.toTemplate(lo);
    const out = { schema: L.SCHEMA, v: L.VERSION, model: L.MODEL, form: L.FORM.TEMPLATE, name: t.name, cls: t.cls,
      notes: o.notes ? str(lo.notes).slice(0, 4000) : '', tags: o.tags ? t.tags.slice() : [],
      subclass: t.subclass, items: t.items, mods: t.mods, exotic: t.exotic, setBonuses: t.setBonuses, cosmetics: t.cosmetics, artifact: t.artifact,
      stats: { targets: t.stats.targets }, upgrades: t.upgrades, known: t.known, game: t.game };
    if (t.optimizer) out.optimizer = t.optimizer;   // Task 05D: optimizer choices (enums and stat names only)
    if (out.subclass) delete out.subclass.id;
    out.items = out.items.map(x => { const c = Object.assign({}, x); delete c.note; return c; });
    const dim = lo.ext && isObj(lo.ext.dim) ? lo.ext.dim : null;   // DIM fields kept from an import travel with the template (ids stripped)
    if (dim){ const keep = {}; for (const k of ['extraItems', 'parameters', 'modsByBucket', 'exoticArmorHash', 'assumeArmorMasterwork']) if (dim[k] != null) keep[k] = stripIds(scrubSecrets(dim[k])); if (Object.keys(keep).length) out.ext = { dim: keep }; }
    const res = scrubSecrets(out);
    // last guard: name, notes and tags are your own words; anything else that looks private stops the export
    const found = privacyFindings(Object.assign({}, res, { name: '', notes: '', tags: [] }));
    if (found.length) throw new Error('This build holds data that looks private (' + found.slice(0, 2).join(', ') + '). Nothing was exported.');
    return res;
  }
  function exportBuild(lo, o){ return { format: FORMAT.BUILD, v: VERSION, exportedAt: new Date().toISOString(), app: 'D2 Roll Check', build: portable(lo, o) }; }
  function exportBuilds(list, o){ return { format: FORMAT.BUILDS, v: VERSION, exportedAt: new Date().toISOString(), app: 'D2 Roll Check', builds: list.map(b => portable(b, o)) }; }
  // full private backup: every field of every build, owned instance references included. Never a token.
  function exportBackup(builds, account){
    const L = Lo();
    return scrubSecrets({ format: FORMAT.BACKUP, v: VERSION, private: true, warning: 'Private: contains references to your own item instances and your Destiny membership. Keep it to yourself.',
      exportedAt: new Date().toISOString(), app: 'D2 Roll Check', model: L.MODEL, account: account ? { membershipType: +account.membershipType || 0, membershipId: String(account.membershipId) } : null,
      builds: builds.map(b => L.normalize(b)) });
  }
  /* A DIM Loadout (dim-api shapes/loadouts.ts) from a build. Instance ids only with privateIds on an owned build's
     exact references (your own DIM, your own gear). Returns { loadout, losses, kept }. */
  function toDim(lo, o){
    o = o || {};
    const L = Lo(), losses = [], kept = [];
    const lose = m => { if (!losses.includes(m)) losses.push(m); };
    const own = lo.form === L.FORM.OWNED && o.privateIds;
    const equipped = [], unequipped = [];
    const sockets = plugs => { const so = {}; let lost = 0; for (const p of plugs || []){ if (p.socket == null) lost++; else so[p.socket] = p.hash; } if (lost) lose('Desired plugs without a socket position'); return Object.keys(so).length ? so : null; };
    if (lo.subclass && lo.subclass.hash){
      const it = { hash: lo.subclass.hash };
      if (own && dimId(lo.subclass.id)) it.id = lo.subclass.id;
      const so = lo.subclass.plugs ? sockets(lo.subclass.plugs) : null;
      if (so) it.socketOverrides = so;
      else if ([lo.subclass.super].concat(lo.subclass.aspects || [], lo.subclass.fragments || [], lo.subclass.other || []).some(Boolean)) lose('Subclass abilities, aspects and fragments (saved before socket positions were kept: resave it from the game to include them)');
      equipped.push(it);
    }
    for (const x of lo.items){
      if (!x.hash){ lose('A reference with no item hash'); continue; }
      const it = { hash: x.hash };
      if (own && x.res === 'exact' && dimId(x.id)) it.id = x.id;
      if (x.crafted) it.craftedDate = x.crafted;
      // weapons and ghost: desired plugs as socket overrides. Armor: mods go in parameters.mods, fashion in modsByBucket
      if (!L.ARMOR_SLOTS.includes(x.slot)){ const so = sockets(x.plugs); if (so) it.socketOverrides = so; }
      (x.equip !== false ? equipped : unequipped).push(it);
    }
    const dim = lo.ext && isObj(lo.ext.dim) ? lo.ext.dim : {};
    for (const x of Array.isArray(dim.extraItems) ? dim.extraItems : []){ const h = hashNum(x.hash); if (!h) continue; const it = { hash: h }; if (isObj(x.socketOverrides)) it.socketOverrides = x.socketOverrides; if (x.amount) it.amount = x.amount; (x.equip !== false ? equipped : unequipped).push(it); kept.push('extra items'); }
    const p = {};
    const tg = Object.entries(lo.stats.targets || {}).filter(([n, t]) => STAT_HASH[n] && t && (t.min != null || t.max != null || t.priority || t.legacy));
    tg.sort((a, b) => (a[1].priority || 99) - (b[1].priority || 99) || L.STATS.indexOf(a[0]) - L.STATS.indexOf(b[0]));
    if (tg.length) p.statConstraints = tg.map(([n, t]) => { const c = { statHash: STAT_HASH[n] }; if (t.min != null) c.minStat = t.min; if (t.max != null) c.maxStat = t.max; if (t.legacy && t.min == null && t.max == null){ if (t.legacy.minTier != null) c.minTier = t.legacy.minTier; if (t.legacy.maxTier != null) c.maxTier = t.legacy.maxTier; } return c; });
    if (Array.isArray(lo.mods) && lo.mods.length) p.mods = lo.mods.slice();
    const mb = {};
    if (lo.cosmetics && isObj(lo.cosmetics.bySlot)) for (const [s, l] of Object.entries(lo.cosmetics.bySlot)) if (L.BUCKET_OF[s] && Array.isArray(l) && l.length) mb[L.BUCKET_OF[s]] = l.map(hashNum).filter(Boolean);
    if (isObj(dim.modsByBucket)) for (const [b, l] of Object.entries(dim.modsByBucket)) if (hashNum(b) && Array.isArray(l)) mb[b] = l.map(hashNum).filter(Boolean);
    if (Object.keys(mb).length) p.modsByBucket = mb;
    if (lo.artifact && Array.isArray(lo.artifact.unlocked) && lo.artifact.unlocked.length){
      if (Number.isInteger(lo.artifact.season)) p.artifactUnlocks = { unlockedItemHashes: lo.artifact.unlocked.map(hashNum).filter(Boolean), seasonNumber: lo.artifact.season };
      else lose('Artifact perks without a season number (DIM needs the season)');
    }
    if (lo.exotic && lo.exotic.armor) p.exoticArmorHash = lo.exotic.armor; else if (dim.exoticArmorHash === -1 || dim.exoticArmorHash === -2) p.exoticArmorHash = dim.exoticArmorHash;
    if (Array.isArray(lo.setBonuses) && lo.setBonuses.length){
      const sb = {}; let named = 0;
      for (const s of lo.setBonuses){ if (s.hash && s.count >= 2) sb[s.hash] = s.count >= 4 ? 4 : 2; else named++; }
      if (Object.keys(sb).length && lo.form === L.FORM.TEMPLATE) p.setBonuses = sb;
      if (named || lo.form !== L.FORM.TEMPLATE) lose('Armor set counts (pieces you have, not set bonus goals) are not sent as DIM set bonus goals');
    }
    if (Number.isInteger(dim.assumeArmorMasterwork)) p.assumeArmorMasterwork = dim.assumeArmorMasterwork;
    else if (lo.upgrades && typeof lo.upgrades.masterworkArmor === 'boolean') p.assumeArmorMasterwork = lo.upgrades.masterworkArmor ? 3 : 1;
    const passed = isObj(dim.parameters) ? (own ? plain(dim.parameters) : stripIds(dim.parameters)) : {};
    if (isObj(dim.parameters) && !own && typeof dim.parameters.query === 'string' && !('query' in passed)) lose('DIM search query (it names item instances; included only with your own ids)');
    for (const [k, v] of Object.entries(passed)) if (!DIM_PARAM_MAPPED.has(k) && !(k in p)) { p[k] = v; kept.push(k); }
    if (dim.inert && Object.values(dim.inert).some(Boolean)) lose('DIM clear settings (' + Object.keys(dim.inert).filter(k => dim.inert[k]).join(', ') + '): never sent');
    if (lo.notes && !o.notes) lose('Notes (not included: tick Include notes)');
    if (lo.items.some(x => x.note)) lose('Notes on single items');
    if ((lo.pinned && lo.pinned.length) || (lo.excluded && lo.excluded.length)) lose('Pinned and excluded items');
    if (lo.upgrades && lo.upgrades.tierAssumption != null) lose('Tier assumption');
    if (lo.exotic && lo.exotic.weapon) kept.push('exotic weapon (as an equipped item)');
    if (lo.tags && lo.tags.length) lose('Tags (DIM loadouts have no tags)');
    if (lo.stats && lo.stats.snapshot) lose('Stats snapshot from Bungie (DIM calculates its own)');
    if (lo.known && lo.known.cosmetics === 'partial' && lo.cosmetics) kept.push('fashion read from the copies');
    const loadout = { id: 'd2rc', name: clean(lo.name).slice(0, 80) || 'D2 Command Center build', classType: [0, 1, 2].includes(lo.cls) ? lo.cls : 3, equipped, unequipped, clearSpace: false };
    if (o.notes && lo.notes) loadout.notes = str(lo.notes).slice(0, 4000);
    if (Object.keys(p).length) loadout.parameters = p;
    return { loadout: scrubSecrets(loadout), losses, kept: [...new Set(kept)] };
  }
  // DIM's external loadout link contract (DIM decodeShareUrl / decodeUrlLoadout: <host>/loadouts?loadout=<JSON>)
  function dimLink(loadout){
    const url = DIM_APP + '?loadout=' + encodeURIComponent(JSON.stringify(loadout));
    return { url, length: url.length, ok: url.length <= LIMITS.dimLink };
  }

  /* ===================== share links (URL fragment: never sent to any server) =====================
     #share=1.<base64url(deflate-raw(JSON))>, or 0.<base64url(JSON)> where the browser has no CompressionStream.
     At most 8000 characters (a large build gets the JSON file instead). Decoding is bounded: 12000 characters in,
     256 kB after decompression (a compressed bomb stops there), then the normal safe JSON checks. */
  const b64u = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const unb64u = s => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; };
  async function pipe(bytes, stream, cap){
    const w = stream.writable.getWriter();
    w.write(bytes).catch(() => {}); w.close().catch(() => {});
    const r = stream.readable.getReader(), parts = [];
    let n = 0;
    for (;;){
      const { done, value } = await r.read();
      if (done) break;
      n += value.length;
      if (cap && n > cap){ try { await r.cancel(); } catch {} throw new Error('The share link unpacks to more than ' + Math.round(cap / 1024) + ' kB; nothing was read.'); }
      parts.push(value);
    }
    const out = new Uint8Array(n); let o = 0; for (const p of parts){ out.set(p, o); o += p.length; }
    return out;
  }
  function sharePayload(lo, o){
    o = o || {};
    const p = { format: FORMAT.SHARE, v: VERSION, build: portable(lo, o) };
    const by = clean(o.alias).slice(0, 40);
    if (by) p.by = by;
    return p;
  }
  async function encodeShare(payload, opts){
    const json = JSON.stringify(payload), bytes = new TextEncoder().encode(json);
    let code = null;
    if (!(opts && opts.plain) && typeof CompressionStream === 'function'){ try { code = '1.' + b64u(await pipe(bytes, new CompressionStream('deflate-raw'))); } catch { code = null; } }
    if (!code) code = '0.' + b64u(bytes);   // no deflate-raw in this runtime: plain base64url, same limits
    return { code, length: code.length, ok: code.length <= LIMITS.shareChars, json };
  }
  async function decodeShare(code){
    code = str(code).trim();
    try { code = decodeURIComponent(code); } catch {}
    if (code.length > LIMITS.shareInput) throw new Error('That share link is too long to be one of ours.');
    const m = code.match(/^([01])\.([A-Za-z0-9_-]+)$/);
    if (!m) throw new Error('That share link is damaged or not from D2 Command Center.');
    let bytes;
    try { bytes = unb64u(m[2]); } catch { throw new Error('That share link is damaged.'); }
    if (m[1] === '1'){
      if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot open compressed share links. Ask for the JSON file instead.');
      try { bytes = await pipe(bytes, new DecompressionStream('deflate-raw'), LIMITS.shareRaw); }
      catch (e){ throw new Error(/unpacks/.test(e.message) ? e.message : 'That share link is damaged.'); }
    } else if (bytes.length > LIMITS.shareRaw) throw new Error('That share link is too large.');
    const obj = safeParse(new TextDecoder().decode(bytes), LIMITS.shareRaw);
    if (!isObj(obj) || obj.format !== FORMAT.SHARE) throw new Error('That link does not hold a D2 Command Center build.');
    if (!Number.isInteger(obj.v) || obj.v > VERSION) throw new Error('That share link was made by a newer version of D2 Command Center. Update the app to open it.');
    return obj;
  }

  /* ===================== Discord summary (plain text, copied by you; never posted) ===================== */
  function mdSafe(s){ return clean(s).replace(/[\\*_~`|>#\[\]]/g, '\\$&').replace(/@/g, '@\u200b').replace(/<(?=[@#:a!&])/g, '<\u200b').replace(/https?:\/\//gi, m => m.replace('//', '/\u200b/')); }
  function discordText(lo, o){
    o = o || {};
    const L = Lo(), name = h => mdSafe((o.nameOf && o.nameOf(h)) || ('Unknown item')), plug = h => mdSafe((o.plugName && o.plugName(h)) || ('Unknown plug'));
    const lines = ['**' + mdSafe(lo.name || 'Build') + '** · ' + (L.CLASS[lo.cls] || 'Any class')];
    if (o.tags && lo.tags && lo.tags.length) lines.push('Activity: ' + lo.tags.map(mdSafe).join(', '));
    const eq = lo.items.filter(x => x.equip !== false);
    const ex = [lo.exotic && lo.exotic.armor, lo.exotic && lo.exotic.weapon].filter(Boolean);
    if (ex.length) lines.push('Exotic: ' + ex.map(name).join(', '));
    const w = L.WEAPON_SLOTS.map(s => eq.find(x => x.slot === s)).filter(x => x && x.hash);
    if (w.length) lines.push('Weapons: ' + w.map(x => name(x.hash) + (x.plugs && x.plugs.length && o.plugName ? ' (' + x.plugs.filter(p => o.plugName(p.hash)).slice(0, 4).map(p => plug(p.hash)).join(', ') + ')' : '')).join(' · ').replace(/ \(\)/g, ''));
    const a = L.ARMOR_SLOTS.map(s => eq.find(x => x.slot === s)).filter(x => x && x.hash);
    if (a.length) lines.push('Armor: ' + a.map(x => name(x.hash)).join(', '));
    const sc = lo.subclass;
    if (sc && sc.hash){
      const parts = [name(sc.hash)];
      if (sc.super) parts.push('Super: ' + plug(sc.super));
      if (sc.aspects && sc.aspects.length) parts.push('Aspects: ' + sc.aspects.map(plug).join(', '));
      if (sc.fragments && sc.fragments.length) parts.push('Fragments: ' + sc.fragments.map(plug).join(', '));
      if (parts.length === 1 && sc.plugs && sc.plugs.length) parts.push(sc.plugs.length + ' abilities, aspects and fragments');
      lines.push('Subclass: ' + parts.join(' · '));
    }
    const tg = Object.entries(lo.stats.targets || {}).filter(([, t]) => t && (t.min != null || t.legacy || t.priority)).sort((x, y) => (x[1].priority || 99) - (y[1].priority || 99));
    if (tg.length) lines.push('Stats: ' + tg.map(([n, t]) => t.min != null ? n + ' ' + t.min + '+' + (t.max != null ? ' (max ' + t.max + ')' : '') : t.legacy && t.legacy.minTier ? n + ' tier ' + t.legacy.minTier + '+ (old tiers)' : n).join(', '));
    if (lo.mods && lo.mods.length){
      const c = {}; for (const h of lo.mods) c[h] = (c[h] || 0) + 1;
      lines.push('Mods: ' + Object.entries(c).map(([h, n]) => (n > 1 ? n + '× ' : '') + plug(+h)).join(', '));
    }
    if (lo.artifact && lo.artifact.unlocked && lo.artifact.unlocked.length) lines.push('Artifact' + (lo.artifact.season ? ' (season ' + lo.artifact.season + ')' : '') + ': ' + lo.artifact.unlocked.length + ' perks');
    if (o.link) lines.push('Build: <' + o.link + '>');
    const att = ['Made with D2 Command Center'];
    if (o.alias) att.push('by ' + mdSafe(o.alias).slice(0, 60));
    if (o.source) att.push('source: ' + mdSafe(o.source).slice(0, 60));
    lines.push('-# ' + att.join(' · '));
    let t = lines.join('\n');
    if (t.length > LIMITS.discord){ t = t.slice(0, LIMITS.discord - 20).replace(/\n[^\n]*$/, '') + '\n(shortened)'; }
    return t;
  }

  /* 05L recovery: before 05L, updating a template could replace its wanted perks with a picked copy's sockets. Builds
     made by Import & migration keep their original in the import journal (d2rcImport:<owner>). This lists the templates
     whose items or subclass now differ from that original, so the original can be ADDED as another template. Pure: it
     reads, and changes neither the saved template nor the journal. A template you edited yourself is listed too. */
  function differsFromImport(builds, journal){
    const L = Lo(), out = [];
    const sig = b => { const plugs = a => (a || []).map(p => p.socket + ':' + p.hash).sort();
      return JSON.stringify([(b.items || []).map(x => [x.slot, x.hash, x.equip !== false, plugs(x.plugs)]).sort(), b.subclass ? [b.subclass.hash, plugs(b.subclass.plugs)] : null]); };
    const txns = ((journal || {}).txns || []).filter(t => t.state === 'committed');
    for (const b of builds || []){
      if (b.form !== L.FORM.TEMPLATE || !(b.rev > 1) || (builds || []).some(x => x.provenance && x.provenance.recoveredFrom === b.id)) continue;
      let w = null; for (const t of txns){ w = (t.writes || []).find(x => x.type === 'build' && x.id === b.id && x.after); if (w) break; }
      if (!w) continue;
      let original; try { original = L.normalize(w.after); } catch { continue; }
      if (original.form === L.FORM.TEMPLATE && sig(original) !== sig(L.normalize(b))) out.push({ id: b.id, original });
    }
    return out;
  }

  root.LoadoutIO = { FORMAT, differsFromImport, VERSION, REF, LIMITS, DIM_HOSTS, DIM_API, DIM_APP, STAT_HASH, STAT_OF, STATUS_WORD,
    safeParse, scrubSecrets, privacyFindings, dimGGId, classifyLink, fetchDimShare,
    fromDim, fromNative, fromObject, parseText, sortSubclass, resolve, toSave, fingerprint, duplicates,
    portable, exportBuild, exportBuilds, exportBackup, toDim, dimLink, sharePayload, encodeShare, decodeShare, discordText, mdSafe };
  if (typeof module === 'object' && module.exports) module.exports = root.LoadoutIO;
})(typeof window !== 'undefined' ? window : globalThis);
