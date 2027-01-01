/* The one set of rules for trimming plug definitions (05K), used by the browser (gamedata.worker.js builds a local copy
   from Bungie's own item table) and by tools/manifest/release.js. Also splits that table entry by entry, so it is never
   held or parsed whole. Pure: no DOM, no storage, no requests. */
(function (root){
'use strict';

// fields of a plug definition no code in this repository reads (audited Dec 4 2026). Everything else is kept verbatim,
// so a field a later feature needs is there unless it is named here.
const DROP = ['translationBlock', 'action', 'quality', 'preview', 'backgroundColor', 'iconWatermarkShelved', 'iconWatermarkFeatured', 'displaySource',
  'uiItemDisplayStyle', 'tooltipStyle', 'secondaryIcon', 'acquireRewardSiteHash', 'acquireUnlockHash',
  'equippable', 'specialItemType', 'talentGrid'];
// ModRules.plugKind -> chunk
const GROUP = { cosmetic: 'plugs-cosmetic', weapon: 'plugs-weapon', subclass: 'plugs-subclass', tuning: 'plugs-armor', masterwork: 'plugs-armor',
  artifice: 'plugs-armor', general: 'plugs-armor', slot: 'plugs-armor', activity: 'plugs-armor', stats: 'plugs-armor', intrinsic: 'plugs-armor' };

const isObj = o => !!o && typeof o === 'object' && !Array.isArray(o);
/* The lean record of a plug (issue 230): only what Loadouts, the Optimizer and the mod and stat rules read. It is kept on
   its own, never as a definition: anything that needs a whole one (sockets, Apply, the Studio's editors) still reads it. */
function lean(def){
  const dp = def.displayProperties || {}, p = def.plug || {};
  const out = { hash: def.hash, displayProperties: { name: dp.name || '', icon: dp.icon || '', description: dp.description || '' }, itemTypeDisplayName: def.itemTypeDisplayName || '',
    plug: { plugCategoryIdentifier: p.plugCategoryIdentifier || '' }, investmentStats: def.investmentStats || [] };
  if (p.energyCost) out.plug.energyCost = p.energyCost;
  if (p.energyCapacity) out.plug.energyCapacity = p.energyCapacity;
  if (def.perks && def.perks.length) out.perks = def.perks;
  return out;
}
const isPlug = d => isObj(d) && isObj(d.plug);
const isHashKey = (h, d) => /^\d{1,10}$/.test(h) && +h <= 0xffffffff && (d.hash == null || String(d.hash) === h);
// real definitions have no field of these names; a copy never takes one (JSON.parse can make them own keys)
const NEVER = ['__proto__', 'constructor', 'prototype'];
function slim(def){ return Object.fromEntries(Object.keys(def).filter(k => !DROP.includes(k) && !NEVER.includes(k)).map(k => [k, def[k]])); }
const groupOf = (def, ModRules) => GROUP[ModRules.plugKind(def.plug.plugCategoryIdentifier)] || 'plugs-other';

/* splitter(onEntry, limits) -> { push(text), end() }. Takes a JSON object of objects in pieces and calls onEntry(key,
   entryText) for each top level value, in order. end() throws unless the whole object arrived. */
function splitter(onEntry, limits){
  const max = Object.assign({ entry: 4 * 1024 * 1024, total: 700 * 1024 * 1024 }, limits || {});
  let buf = '', i = 0, depth = 0, inStr = false, strStart = 0, key = null, start = -1, opened = false, closed = false, total = 0;
  const special = /["{}\[\]]/g;
  const fail = why => { throw new Error('Definition table: ' + why); };
  function scan(){
    for (;;){
      if (inStr){
        const q = buf.indexOf('"', i);
        if (q < 0){ i = buf.length; return; }
        let n = 0; for (let k = q - 1; k > strStart && buf.charCodeAt(k) === 92; k--) n++;
        i = q + 1;
        if (n % 2) continue;                       // an escaped quote
        inStr = false;
        if (depth === 1) key = buf.slice(strStart + 1, q);
        continue;
      }
      special.lastIndex = i;
      const m = special.exec(buf);
      if (!m){ i = buf.length; return; }
      const c = m[0], at = m.index;
      i = at + 1;
      if (closed) fail('text after the end');
      if (c === '"'){ if (!opened) fail('not an object'); inStr = true; strStart = at; }
      else if (c === '{' || c === '['){
        if (depth === 0){ if (c !== '{') fail('not an object'); opened = true; }
        else if (depth === 1) start = at;
        depth++;
      } else {
        depth--;
        if (depth < 0) fail('unbalanced');
        if (depth === 1 && start >= 0){ if (at + 1 - start > max.entry) fail('entry too large'); onEntry(key, buf.slice(start, at + 1)); start = -1; }
        if (depth === 0) closed = true;
      }
    }
  }
  return {
    push(text){
      total += text.length;
      if (total > max.total) fail('too large');
      buf += text;
      scan();
      // keep only what an unfinished entry or string still needs
      const cut = start >= 0 ? start : inStr ? strStart : i;
      if (cut){ buf = buf.slice(cut); i -= cut; strStart -= cut; if (start >= 0) start -= cut; }
      if (buf.length > max.entry) fail('entry too large');
    },
    end(){ if (!closed || inStr || depth) fail('incomplete'); }
  };
}

const api = { DROP, GROUP, slim, lean, groupOf, isPlug, isHashKey, splitter };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.SlimRules = api;
})(typeof self !== 'undefined' ? self : this);
