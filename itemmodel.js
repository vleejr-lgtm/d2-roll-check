/* The shared weapon item model (window.ItemModel, Milestone 06). Which sockets of a weapon are perks, mods, masterwork
   or trackers, how perks are grouped into columns, and what each option means for one owned copy. Used by the full detail
   view (index.html) and the roll card (stream.js). Pure: no DOM, no storage, no requests. Read only: nothing here changes
   an item. */
(function (root){
'use strict';

const CAT_PERKS = 4241085061, CAT_INTRINSIC = 3956125808;

const normName = s => (s || '').toLowerCase().replace(/\benhanced\b/g, '').replace(/[^a-z0-9]/g, '');

/* ===================== what a plug is (from its definition) ===================== */
// the "weapon perks" category can also hold empty, enhancement and masterwork sockets, so each socket is classified by
// what its socket type accepts and what its plugs are
const NOT_PERK_CAT = /masterwork|shader|ornament|tracker|memento|weapon\.mod|v400\.weapon\.mod|enhancement|crafting|deepsight|catalyst|empty|transmog|weapon_level|level_tier/i;
const NOT_PERK_TYPE = /masterwork|tracker|memento|ornament|shader|catalyst|weapon mod|^mod$/i;
const isPerkPlug = p => {
  if (!p || !p.displayProperties || !p.displayProperties.icon) return false;
  const n = p.displayProperties.name || '', t = p.itemTypeDisplayName || '', pc = (p.plug && p.plug.plugCategoryIdentifier) || '';
  return !!n && !/^(empty|default|no )/i.test(n) && !NOT_PERK_CAT.test(pc) && !NOT_PERK_TYPE.test(t);
};
const plugCat = p => (p && p.plug && p.plug.plugCategoryIdentifier) || '';
const isModPlug = p => /weapon\.mod_|v400\.weapon\.mod/i.test(plugCat(p)) || /^weapon mod/i.test((p && p.itemTypeDisplayName) || '');
const isMwPlug = p => /masterworks\.stat|masterwork/i.test(plugCat(p)) && !/tracker|catalyst/i.test(plugCat(p));
const isEnhancedType = t => /enhanced/i.test(t || '');

// the roll card also works from the item names list, which has a type name and no category
const SKIP_PLUG = /shader|skins|tracker|memento|transmat|ornament|crafting\.|v400\.empty|\.empty|deprecated|weapon_frame_default|enhancements\.universal/i;
const liteCat = t => /shader/i.test(t) ? 'shader' : /ornament/i.test(t) ? 'ornament' : /tracker/i.test(t) ? 'tracker' : /memento/i.test(t) ? 'memento' : /transmat/i.test(t) ? 'transmat'
  : /intrinsic/i.test(t) ? 'intrinsics' : /masterwork/i.test(t) ? 'masterwork' : /origin/i.test(t) ? 'origin' : /catalyst/i.test(t) ? 'catalyst' : '';

/* ===================== the weapon's sockets (from its definition) ===================== */
// def: the weapon; stypes: its socket type definitions by hash. Socket types say which socket takes weapon mods and which
// takes the masterwork; a kill tracker socket sits among the perks and never becomes a column.
function socketPlan(def, stypes){
  const cats = (def.sockets && def.sockets.socketCategories) || [];
  const entries = (def.sockets && def.sockets.socketEntries) || [];
  const perkIdx = (cats.find(c => c.socketCategoryHash === CAT_PERKS) || {}).socketIndexes || [];
  const intrIdx = (cats.find(c => c.socketCategoryHash === CAT_INTRINSIC) || {}).socketIndexes || [];
  const accepts = k => ((stypes[(entries[k] || {}).socketTypeHash] || {}).plugWhitelist || []).map(w => w.categoryIdentifier || '').join(' ');
  const modIdx = entries.findIndex((e, k) => /weapon\.mod_|v400\.weapon\.mod/i.test(accepts(k)));
  const mwIdx = entries.findIndex((e, k) => /masterworks\.stat/i.test(accepts(k)));
  const trackers = new Set(perkIdx.filter(k => { const a = accepts(k).split(' '); return a.some(c => /masterworks\.trackers/.test(c)) && a.every(c => /masterworks\.trackers|mod_empty/.test(c)); }));
  return { cats, entries, perkIdx, intrIdx, modIdx, mwIdx, trackers };
}
// every plug a socket can have: its plug set (perks: only what can still roll), plus what this copy has.
// item: { owned: { socket: [hashes] }, cur: { socket: hash } } or null for a weapon you do not own
function pool(entry, sets, perk, item, k){
  const ps = sets[entry.randomizedPlugSetHash] || sets[entry.reusablePlugSetHash];
  let out = ps ? ps.reusablePlugItems.filter(p => !perk || p.currentlyCanRoll !== false).map(p => p.plugItemHash)
    : (entry.reusablePlugItems || []).map(p => p.plugItemHash);
  if (!out.length && entry.singleInitialItemHash) out = [entry.singleInitialItemHash];
  if (item){   // make sure this copy's own plugs are in the list
    for (const h of (item.owned[k] || [])) if (!out.includes(h)) out.push(h);
    if (item.cur[k] && !out.includes(item.cur[k])) out.push(item.cur[k]);
  }
  return [...new Set(out)];
}
// no socket type information: the mod and masterwork sockets from what the copy has in them
function fallbackSockets(modIdx, mwIdx, item, plugs){
  if (modIdx < 0 && item) modIdx = +(Object.keys(item.cur).find(k => isModPlug(plugs[item.cur[k]])) ?? -1);
  if (mwIdx < 0 && item) mwIdx = +(Object.keys(item.cur).find(k => isMwPlug(plugs[item.cur[k]])) ?? -1);
  return { modIdx, mwIdx };
}

/* ===================== perk columns ===================== */
/* rawCols: [{ socketIndex, pool }] of the perk category; plugs: definitions by hash. -> { columns, enhAvail }.
   Only real perks make a column. The enhanced and normal versions of a perk become one option (opts, or optsEnh with the
   Enhanced toggle); the version this copy has wins. Columns are labelled Barrel / Magazine (or the weapon's own word),
   Perk 1, Perk 2, Origin. */
function columns(rawCols, plugs, item, modIdx, mwIdx){
  const cols = rawCols.filter(c => c.socketIndex !== modIdx && c.socketIndex !== mwIdx)
    .map(c => ({ socketIndex: c.socketIndex, pool: c.pool.filter(h => isPerkPlug(plugs[h])) })).filter(c => c.pool.length);
  let enhAvail = false;
  for (const c of cols){
    const byName = new Map();
    for (const h of c.pool){
      const p = plugs[h]; if (!p) continue;
      const k = normName(p.displayProperties.name);
      const enh = isEnhancedType(p.itemTypeDisplayName);
      const mineHas = item && ((item.owned[c.socketIndex] || []).includes(h) || item.cur[c.socketIndex] === h);
      const v = byName.get(k) || { normal: 0, enhanced: 0, pick: 0, mine: false };
      if (enh) v.enhanced = v.enhanced || h; else v.normal = v.normal || h;
      if (!v.pick || (mineHas && !v.mine) || (!v.mine && v.pick === v.enhanced && !enh)) { v.pick = h; v.mine = v.mine || !!mineHas; }
      byName.set(k, v);
    }
    const vs = [...byName.values()];
    c.opts = vs.map(v => v.pick);
    c.optsEnh = vs.map(v => (v.mine ? v.pick : v.enhanced || v.pick));
    if (vs.some(v => v.enhanced && v.normal)) enhAvail = true;
  }
  let traitN = 0;
  for (const c of cols){
    const t = ((plugs[c.opts[0]] || {}).itemTypeDisplayName || '').replace(/^enhanced\s+/i, '');
    c.label = /origin/i.test(t) ? 'Origin' : /trait/i.test(t) ? 'Perk ' + (++traitN) : (t || 'Perk');
  }
  return { columns: cols, enhAvail };
}
/* What one option of a column is, for this copy and this preview. Versions of a perk (normal and enhanced) count as one.
   sel: the socket's selected plug (the copy's own or a preview pick); nameOf: plug hash -> name.
   onCopy: 'yes' this copy has it, 'no' it does not, 'unknown' nothing is known about this socket of the copy,
   'none' there is no copy (a weapon you do not own). */
function optionState(socketIndex, key, item, sel, nameOf){
  const same = h => !!h && normName(nameOf(h)) === key;
  const onCopy = !item ? 'none' : (item.owned[socketIndex] || []).some(same) || same(item.cur[socketIndex]) ? 'yes'
    : item.owned[socketIndex] || item.cur[socketIndex] ? 'no' : 'unknown';
  return { onCopy, owned: onCopy === 'yes', current: !!item && same(item.cur[socketIndex]), selected: same(sel) };
}

/* What one option (a perk name) is on one copy, from Bungie's own data for it.
   copy: { cur: { socket: hash }, reuse: { socket: [{ h, can }] } or null when Bungie sent no reusable plugs for the copy };
   null when there is no copy. state: 'available' the copy has it and can select it, 'listed' it has it but cannot now,
   'no' it does not have it, 'unknown' nothing says either way, 'none' there is no copy. Never 'no' without the data. */
function copyState(socketIndex, key, copy, nameOf){
  const same = h => !!h && !!key && normName(nameOf(h)) === key;
  if (!copy) return { installed: false, state: 'none' };
  const installed = same(copy.cur[socketIndex]);
  const found = ((copy.reuse || {})[socketIndex] || []).filter(p => same(p.h));
  const state = found.some(p => p.can) ? 'available' : installed ? 'available' : found.length ? 'listed'
    : copy.reuse && (copy.reuse[socketIndex] || copy.cur[socketIndex]) ? 'no' : 'unknown';
  return { installed, state };
}

/* ===================== the roll card's rows (one copy as Bungie reports it) ===================== */
/* src: { sockets, reuse, vendor } from components 305 and 310; P(hash) -> { h, n, i, t, desc, enh, cat } or null;
   entries: the weapon definition's socket entries (empty until it is read). Row kinds: frame, perk (the copy can switch),
   mod (single plug). set: the plug set of an editable mod socket. */
function rows(src, P, entries){
  const { sockets, reuse } = src, out = [];
  sockets.forEach((x, ix) => {
    if (!x.plugHash || x.isVisible === false) return;
    const act = P(x.plugHash); if (!act || SKIP_PLUG.test(act.cat)) return;
    const opts = (reuse[ix] || []).map(o => Object.assign(P(o.plugItemHash) || {}, { can: !src.vendor && o.canInsert !== false && o.enabled !== false })).filter(o => o.n && !SKIP_PLUG.test(o.cat || ''));
    const kind = /intrinsic/i.test(act.cat) ? 'frame' : opts.length > 1 ? 'perk' : 'mod';
    const set = (entries[ix] || {}).reusablePlugSetHash || 0;
    const editable = !src.vendor && kind === 'mod' && !!set && !/masterwork|intrinsic|origin|catalyst|tracker/i.test(act.cat);
    if (/^(Empty|Default) /i.test(act.n) && !editable) return;
    out.push({ ix, act, opts: kind === 'perk' ? opts : [], kind, set: editable ? set : 0, empty: /^Empty /i.test(act.n) });
  });
  return out;
}

const api = { CAT_PERKS, CAT_INTRINSIC, normName, isPerkPlug, isModPlug, isMwPlug, SKIP_PLUG, liteCat, socketPlan, pool, fallbackSockets, columns, optionState, copyState, rows };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.ItemModel = api;
})(typeof self !== 'undefined' ? self : this);
