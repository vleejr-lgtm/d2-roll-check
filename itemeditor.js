/* The shared, read only equipment view (window.ItemEditor, Milestone 06 PR B). One vocabulary for a weapon's perks on the
   full detail view (index.html) and the roll card (stream.js, every page): what is installed, what is only previewed, what
   this copy has, what is merely a possible roll, what is not known, and the PvE / PvP recommendations. The surfaces keep
   their own layout, ids and hooks and ask this file for the words, marks and the copy line.
   Read only: it never writes, never sends a change and keeps no storage. Opening "Possible rolls" reads the weapon and its
   few perk plug sets; names and icons come from the item list the page already holds, never one read per perk.
   Loaded after itemmodel.js; PerkPanel, RollEngine and core.js are used at call time. */
(function(){
'use strict';

const E = s => esc(s);
const nrm = s => ItemModel.normName(s);
const WORDS = {
  installed: 'Installed on this copy',
  selected: 'Selected for preview only, not installed',
  available: 'Available on this copy',
  listed: 'On this copy, not selectable now',
  no: 'Not on this copy: planning only',
  unknown: 'Not known whether this copy has it',
  none: 'Possible roll of this weapon',
  def: 'Default perk of this weapon'
};
const MODE = { pve: 'PvE', pvp: 'PvP' };
const RANK = { best: 'Recommended for ', alt: 'Alternative for ' };

// a vendor's roll is not a copy you own: the same facts in its own words
const VENDOR = { installed: 'Active on this vendor roll', available: 'Also on this vendor roll', no: 'Not on this roll', unknown: 'Not known whether this roll has it', none: 'Possible roll of this weapon' };
// st: { installed, selected, vendor, onCopy: available|listed|no|unknown|none, def }; mark: { pve, pvp: 'best'|'alt' } or undefined
function describe(st, mark){
  const out = [];
  if (st.vendor){ out.push(st.installed ? VENDOR.installed : VENDOR[st.onCopy] || VENDOR.unknown); }
  else if (st.installed) out.push(WORDS.installed);
  if (st.selected) out.push(WORDS.selected);
  if (!st.vendor && !st.installed) out.push(WORDS[st.onCopy] || WORDS.unknown);
  if (st.def) out.push(WORDS.def);
  for (const m in MODE) if (mark && mark[m]) out.push(RANK[mark[m]] + MODE[m]);
  return out.join('. ');
}
const stateClass = st => (st.installed ? ' ie-installed' : '') + (st.selected ? ' ie-selected' : '') + ' ie-' + st.onCopy;
const chips = mark => { const t = Object.keys(MODE).filter(m => mark && mark[m]).map(m => '<i class="ie-t ie-t-' + m + (mark[m] === 'alt' ? ' alt' : '') + '">' + MODE[m] + '</i>').join(''); return t ? '<span class="ie-tags" aria-hidden="true">' + t + '</span>' : ''; };
// the marks drawn on an option: a shape or a word each, never colour alone
function badge(st){
  return st.installed ? '<i class="ie-b ie-b-in" aria-hidden="true"></i>'
    : st.onCopy === 'unknown' ? '<i class="ie-b ie-b-unk" aria-hidden="true">?</i>'
    : st.onCopy === 'listed' ? '<i class="ie-b ie-b-lock" aria-hidden="true"></i>' : '';
}
const tags = (st, mark) => badge(st) + chips(mark);

/* ===================== PvE / PvP recommendations, the same on both surfaces ===================== */
const marksBy = new Map();   // weapon hash -> { map: perk name -> {pve, pvp}, why }
const marksJobs = new Map();
let marksGen = 0;
// the Vendors page's own list, but only for a weapon it covers (state.wlKey: what vendors are selling). The copy saved for
// other pages covers the weapons you own, so every other weapon is asked of it (PerkPanel.ctxFor).
function pageCtx(hash){
  const s = typeof state === 'object' && state;
  if (!s || !s.wl || !s.wl.good || !String(s.wlKey || '').split(',').includes(String(hash))) return null;
  const defs = s.defs || {};
  return { ctx: { wl: s.wl, nameOf: h => (defs[h] || {}).n || '', typeOf: h => (defs[h] || {}).t || '' } };
}
async function loadMarks(hash){
  if (((typeof state === 'object' && state && state.defs && state.defs[hash]) || {}).tier === 6) return { map: new Map(), why: 'Exotic: no recommended perks are marked.' };
  const got = pageCtx(hash) || (window.PerkPanel ? await PerkPanel.ctxFor(hash) : { why: 'Recommendations are not available on this page.' });
  const map = new Map(), ctx = got && got.ctx;
  if (!ctx || !ctx.wl || !window.RollEngine || !RollEngine.enabled()) return { map, why: (got && got.why) || 'No recommendations are loaded.' };
  const prep = RollEngine.prepare(+hash, ctx.wl, ctx.nameOf, ctx.typeOf);
  if (!prep) return { map, why: 'No recommended rolls are listed for this weapon.' };
  for (const mode in MODE){
    const br = RollEngine.bestRolls(prep, prep.recs, Object.assign({ id: mode }, RollEngine.PROFILES[mode]), null, 3);
    br.rolls.forEach((x, i) => {
      const add = (k, rank) => { if (!k) return; const v = map.get(k) || {}; if (v[mode] !== 'best') v[mode] = rank; map.set(k, v); };
      [x.a, x.b].forEach(k => add(k, i === 0 ? 'best' : 'alt'));
      ['b', 'm', 'o'].forEach(c => (x.cols[c] || []).forEach((o, j) => add(o.k, i === 0 && j === 0 ? 'best' : 'alt')));
    });
  }
  return { map, why: map.size ? '' : 'No recommended rolls are listed for this weapon.' };
}
// what is known now (null while it is being read); then() runs once it arrives
function marksNow(hash, then){
  hash = +hash;
  const have = marksBy.get(hash);
  if (have) return have;
  let job = marksJobs.get(hash);
  if (!job){
    const run = () => {
      const gen = marksGen;
      return loadMarks(hash).catch(() => ({ map: new Map(), why: 'The recommendations could not be read.' })).then(v => {
        if (gen !== marksGen) return run();
        marksBy.set(hash, v); marksJobs.delete(hash); return v;
      });
    };
    job = run();
    marksJobs.set(hash, job);
  }
  if (then) job.then(v => { if (v && (v.map.size || v.why)) then(v); });
  return null;
}
// new lists, a rescan or another account: read them again
function forgetMarks(){ marksGen++; marksBy.clear(); marksJobs.clear(); }

/* ===================== the copy line and the legend ===================== */
const clock = t => { try { return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
// info: { id, tier, power, loc, at } of one owned copy, { vendor: true } for stock, null for a weapon you do not own
function copyLine(info){
  if (!info) return '<div class="ie-copy ie-copy-none">No copy of yours here: every perk is a possible roll, for planning only.</div>';
  if (info.vendor) return '<div class="ie-copy ie-copy-none">Vendor roll: not a copy you own yet.</div>';
  const bits = [info.loc, info.tier ? 'Tier ' + info.tier : '', info.power ? 'Power ' + info.power : '', info.at ? 'Read ' + clock(info.at) : 'Read time not known'].filter(Boolean);
  return '<div class="ie-copy"><b>This copy</b> <span>' + bits.map(E).join(' · ') + '</span> <span class="ie-id">ID ' + E(info.id) + '</span></div>';
}
// opts: { copy (a copy of yours), vendor, why (no recommendations: the reason) }
function legend(opts){
  const key = (cls, mark, text) => '<li><span class="ie-k ' + cls + '" aria-hidden="true">' + mark + '</span>' + text + '</li>';
  return '<ul class="ie-legend" aria-label="What the marks mean">' +
    (opts.vendor ? key('ie-k-in', '', 'Active on this roll') + key('ie-k-have', '', 'On this roll') + key('ie-k-no', '', 'Not on this roll') + key('ie-k-unk', '?', 'Not known') :
    opts.copy ? key('ie-k-in', '', 'Installed') + key('ie-k-sel', '', 'Preview only') + key('ie-k-have', '', 'On this copy') +
      key('ie-k-no', '', 'Possible roll') + key('ie-k-unk', '?', 'Not known') : key('ie-k-sel', '', 'Preview only') + key('ie-k-no', '', 'Possible roll')) +
    (opts.why ? '<li class="ie-why">' + E(opts.why) + '</li>' : key('ie-k-tag', 'PvE', 'PvE pick') + key('ie-k-tag', 'PvP', 'PvP pick') + '<li class="ie-why">Dashed tag: alternative.</li>') + '</ul>';
}

/* ===================== the roll card: one copy's marks ===================== */
// copy: { cur: {socket: hash}, reuse: {socket: [{h, can}]} | null } (itemmodel.js copyState); nameOf: plug hash -> name
function cardState(ix, plugHash, copy, nameOf, selected){
  const c = ItemModel.copyState(ix, nrm(nameOf(plugHash)), copy, nameOf);
  return { installed: c.installed, onCopy: c.state, selected: !!selected };
}
// one perk of a vendor's roll: you get every perk the roll has, so none of them is "not selectable"
function vendorState(ix, plugHash, copy, nameOf){
  const c = ItemModel.copyState(ix, nrm(nameOf(plugHash)), copy, nameOf);
  return { installed: c.installed, onCopy: c.state === 'listed' ? 'available' : c.state, vendor: true };
}
// adds the recommendation tags to every drawn card of this weapon once they are known (or on redraw, at once)
function paintMarks(hash, v){
  document.querySelectorAll('[data-iehash="' + CSS.escape(String(hash)) + '"]').forEach(root => {
    root.querySelectorAll('[data-iek]').forEach(el => {
      if (el.querySelector('.ie-tags')) return;
      const mark = v.map.get(el.dataset.iek); if (!mark) return;
      (el.querySelector('.ie-tagslot') || el).insertAdjacentHTML('beforeend', chips(mark));
      const words = Object.keys(MODE).filter(m => mark[m]).map(m => RANK[mark[m]] + MODE[m]).join('. ');
      for (const a of ['title', 'aria-label']){ const old = el.getAttribute(a); if (old != null) el.setAttribute(a, old + '. ' + words); }
    });
    const why = root.querySelector('.ie-legend');
    if (why && v.why && !why.querySelector('.ie-why-late')) why.insertAdjacentHTML('beforeend', '<li class="ie-why ie-why-late">' + E(v.why) + '</li>');
  });
}

/* ===================== the roll card: possible rolls, read when opened ===================== */
const open = new Set();      // item ids whose section the player opened: a redrawn card keeps it
const made = new Map();      // weapon hash -> promise of its columns
async function possibleColumns(hash){
  const def = await ent('DestinyInventoryItemDefinition', +hash);
  const socks = (def && def.sockets) || {}, entries = socks.socketEntries || [];
  const idx = ((socks.socketCategories || []).find(c => c.socketCategoryHash === ItemModel.CAT_PERKS) || {}).socketIndexes || [];
  const wanted = idx.map(k => entries[k]).filter(Boolean).map(e => e.randomizedPlugSetHash || e.reusablePlugSetHash).filter(Boolean);
  const sets = await entMany('DestinyPlugSetDefinition', wanted);
  const miss = entFailed(sets); if (miss) throw miss.first;
  const raw = idx.map(k => ({ socketIndex: k, pool: ItemModel.pool(entries[k], sets, true, null, k) }));
  const L = (typeof state === 'object' && state && state.defs) || {}, plugs = {};
  const hashes = new Set(raw.flatMap(c => c.pool));
  if (hashes.size && ![...hashes].some(h => (L[h] || {}).n)) throw new Error('the item names are not loaded yet');
  for (const h of hashes){
    const l = L[h]; if (!l || !l.n || /\btracker$/i.test(l.n)) continue;
    plugs[h] = { displayProperties: { name: l.n, icon: l.i || '' }, itemTypeDisplayName: l.t || '', plug: { plugCategoryIdentifier: ItemModel.liteCat(l.t || '') } };
  }
  return { columns: ItemModel.columns(raw, plugs, null, -1, -1).columns, plugs };
}
const copies = new Map();    // item id -> { hash, copy } as its card last drew it
function bodyHtml(id, data){
  const c = copies.get(id) || { copy: null }, plugs = data.plugs, nameOf = h => ((plugs[h] || {}).displayProperties || {}).name || ((state.defs || {})[h] || {}).n || '';
  const m = marksBy.get(+c.hash);
  if (!data.columns.length) return '<p class="ie-note">This weapon has no perk columns to show.</p>';
  return '<p class="ie-note">Every perk this weapon can roll. For planning only: nothing here can be selected or applied.</p><div class="ie-cols">' +
    data.columns.map(col => '<div class="ie-col"><div class="ie-h">' + E(col.label) + '</div><ul>' + col.opts.map(h => {
      const st = c.vendor ? vendorState(col.socketIndex, h, c.copy, nameOf) : cardState(col.socketIndex, h, c.copy, nameOf);
      const mark = m && m.map.get(nrm(nameOf(h))), p = plugs[h].displayProperties;
      return '<li class="ie-o' + stateClass(st) + '" title="' + E(p.name + ': ' + describe(st, mark)) + '">' +
        (p.icon ? '<img decoding="async" src="https://www.bungie.net' + E(p.icon) + '" alt="">' : '<span class="ie-noimg"></span>') +
        '<span class="ie-n">' + E(p.name) + '</span>' + tags(st, mark) + '<span class="ie-sr">. ' + E(describe(st, mark)) + '</span></li>';
    }).join('') + '</ul></div>').join('') + '</div>';
}
const filled = new Map();    // item id -> data, for a redraw without a wait
function sectionHtml(id, hash, copy, vendor){
  copies.set(id, { hash: +hash, copy, vendor: !!vendor });
  const on = open.has(id), data = filled.get(id);
  return '<details class="ie-possible" data-iepossible="' + E(id) + '"' + (on ? ' open' : '') + '><summary>Possible rolls</summary><div class="ie-body">' +
    (on && data && data.hash === +hash ? bodyHtml(id, data) : on ? '<p class="ie-note" role="status">Reading the possible rolls…</p>' : '') + '</div></details>';
}
const bodies = id => [...document.querySelectorAll('[data-iepossible="' + CSS.escape(id) + '"] .ie-body')];
async function fill(id){
  const c = copies.get(id); if (!c) return;
  let job = made.get(c.hash);
  if (!job){ job = possibleColumns(c.hash); made.set(c.hash, job); job.catch(() => made.delete(c.hash)); }
  try {
    const data = await job;
    if (!open.has(id) || !copies.has(id)) return;
    filled.set(id, Object.assign({ hash: c.hash }, data));
    const draw = () => { if (open.has(id) && filled.has(id)){ const h = bodyHtml(id, filled.get(id)); bodies(id).forEach(b => { b.innerHTML = h; }); if (window.rollPlace) rollPlace(); } };
    marksNow(c.hash, draw);
    draw();
  } catch (e){
    bodies(id).forEach(b => { b.innerHTML = '<p class="ie-note err" role="status">The possible rolls could not be read: ' + E((e && e.message) || 'unknown error') + '</p><button type="button" class="ghost" data-ieretry="' + E(id) + '">Try again</button>'; });
  }
}
document.addEventListener('toggle', e => {
  const d = e.target; if (!d || !d.matches || !d.matches('details[data-iepossible]')) return;
  const id = d.dataset.iepossible;
  if (!d.open){ open.delete(id); return; }
  const first = !open.has(id); open.add(id);
  if (first || !filled.has(id)) fill(id);
}, true);
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-ieretry]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const sum = b.closest('details').querySelector('summary');
  b.parentElement.innerHTML = '<p class="ie-note" role="status">Reading the possible rolls…</p>'; sum.focus(); fill(b.dataset.ieretry);
}, true);
window.addEventListener('d2rc:account', () => { forgetMarks(); open.clear(); filled.clear(); copies.clear(); });

window.ItemEditor = { WORDS, describe, stateClass, tags, badge, chips, vendorState, marksNow, forgetMarks, paintMarks, copyLine, legend, cardState, sectionHtml };
})();
