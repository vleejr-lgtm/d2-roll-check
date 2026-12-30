/* Shared weapon presentation, search and filters (Task 02C). Loaded in <head> after weaponeval.js on every page.
   No scoring here: every verdict, grade, protection and cleanup state comes from the weaponeval.js result (the full
   result on My Weapons, its compact copy in verdicts:weapons by instance id everywhere else).

   - record(): one shape for an owned weapon on any page (fromItem on My Weapons, fromSaved elsewhere)
   - CATS / apply / counts / parse / match: one search and filter system. OR inside a category, AND across categories,
     search keywords are the same predicates as the chips, so "trash t5" and the Trash + Tier 5 filters give the same list
   - badges / tag / summaryHtml: the same verdict words, grades and protection everywhere
   Searching "trash" or "dismantle" only finds a verdict; it never authorizes anything. Cleanup candidates are their own
   filter: a protected or low confidence Trash weapon is never shown as safe to dismantle. */
(function(){
  const VERSION = 'view-1.2.0';
  const EV = () => window.WeaponEval;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
  const ELEMENTS = { 3373582085: 'kinetic', 2303181850: 'arc', 1847026933: 'solar', 3454344768: 'void', 151347233: 'stasis', 3949783978: 'strand' };
  const CLASS = ['Titan', 'Hunter', 'Warlock'];

  /* ---------- records ---------- */
  const mapV = v => v === 'unrated' ? 'notrated' : v === 'exotic' ? 'notrated' : v;
  // My Weapons item (index.html) with its full evaluation
  function fromItem(it, extra){
    const ev = it.ev, P = EV() ? EV().prefs() : { fav: {}, override: {} };
    const tags = (extra && extra.tags) || '';
    const m = x => x ? [x.score, x.selected, x.conf, x.label] : null;
    return Object.assign({ id: it.id, hash: it.hash, name: it.name, type: it.type || '', el: it.element || '', rar: it.tier, tier: it.gearTier || 0, power: it.power || 0,
      loc: it.loc || '', where: it.postmaster ? 'pm' : it.charId ? 'char' : 'vault', charName: it.charId ? (it.loc || '').replace(/\s*\(.*$/, '') : '',
      locked: !!it.locked, equipped: !!it.equipped, crafted: !!it.crafted, enh: !!it.enh, adept: /\((adept|timelost|harrowed)\)/i.test(it.name || ''),
      fav: /favorite/i.test(tags) || !!P.fav[it.id], dup: it.dupCount || 1, dupBest: it.dupRole ? it.dupRole.best : [], redundant: !!(it.dupRole && it.dupRole.redundant),
      exotic: it.tier === 6, perks: it.active || [], ov: (P.override || {})[it.id] || '' },
      ev ? { v: ev.verdict, god: ev.god || '', pe: m(ev.pve), pp: m(ev.pvp), bf: ev.bestFor || '', ac: actsOf(ev), conf: ev.confidence, rt: ev.recType,
        prot: ev.protection.status, pw: ev.protection.why, lo: ev.protection.loadout || 'unknown', cl: ev.cleanup, ch: ev.changes.map(c => c.perk), adv: ev.changesAdvised !== false,
        ms: ev.missing, aegis: ev.meta.aegis, why: ev.reasons[0] || '', reasons: ev.reasons, rn: ev.ratingNote || '', godBasis: ev.godBasis || '', rated: true }
        : { v: mapV(it.r ? it.r.verdict : 'unrated'), god: '', pe: null, pp: null, bf: '', ac: [], conf: '', rt: '', prot: it.locked ? 'protected' : 'none', pw: it.locked ? ['Locked'] : [], lo: 'unknown', cl: 'no', ch: [], ms: [], why: it.r ? it.r.reason : '', reasons: [], rated: !!it.r });
  }
  function actsOf(ev){ const T = EV().T; return Object.entries(ev.activities).filter(([, a]) => a.score != null && a.score >= T.keep).map(([k]) => k).concat(ev.bestId && !ev.activities[ev.bestId] ? [] : ev.bestId ? [ev.bestId] : []).filter((x, i, a) => a.indexOf(x) === i); }
  // any other page: live row facts plus the saved evaluation for this instance (null when the Weapons page hasn't rated it)
  function fromSaved(id, base){
    const c = EV() && EV().saved(id), P = EV() ? EV().prefs() : { fav: {}, override: {} };
    const live = !!base && typeof base.locked === 'boolean';   // the page knows the lock / equip state right now
    const r = Object.assign({ id, hash: 0, name: '', type: '', el: '', rar: 0, tier: 0, loc: '', where: 'vault', charName: '', locked: false, equipped: false, crafted: false, enh: false, adept: false,
      fav: false, dup: 1, dupBest: [], redundant: false, exotic: false, perks: [], ov: (P.override || {})[id] || '' }, base || {});
    if (P.fav[id]) r.fav = true;
    // exact instance only: an entry saved for another item hash under this id is never shown (Task 03D)
    const foreign = c && c.h && r.hash && +c.h !== +r.hash;
    if (!c || foreign) return Object.assign(r, { v: r.exotic ? 'notrated' : '', rated: false, pe: null, pp: null, ac: [], prot: r.locked ? 'protected' : 'none', pw: r.locked ? ['Locked'] : [], lo: 'unknown', cl: 'no', ch: [], ms: [], reasons: [] });
    // the item tier the page reads now (Bungie's instance value) wins over the one saved at the last scan, in the facts
    // and in the protection reason that names it
    const liveTier = +(base && base.tier) || 0, savedTier = +((c.mt || [])[1]) || 0;
    const tierWhy = w => /^Tier \d/.test(w) && liveTier ? 'Tier ' + liveTier + ' (harder to get again)' : w;
    return Object.assign(r, { v: c.v, god: c.g || '', pe: c.pe, pp: c.pp, bf: c.bf || '', ac: c.ac || [], conf: ({ h: 'high', m: 'medium', l: 'low', n: 'none' })[c.c] || c.c || '', rt: c.t || '',
      // live lock / equip state wins over the state at the last Weapons page scan
      prot: c.p, pw: (live ? (c.pw || []).filter(w => w !== 'Locked' && w !== 'Equipped').concat(r.locked ? ['Locked'] : [], r.equipped ? ['Equipped'] : []) : (c.pw || []).slice()).map(tierWhy).filter(w => !(/^Tier \d/.test(w) && liveTier && liveTier < 4)), lo: c.lo || 'unknown', cl: c.cl || 'no',
      ch: c.ch || [], adv: c.adv !== 0, rn: c.rn || '', ms: c.ms || [], up: c.up || [], aegis: (c.mt || [])[0] || '', tier: r.tier || (c.mt || [])[1] || 0, why: c.why || '', reasons: c.why ? [c.why] : [], godBasis: c.gb || '',
      // out of date: perks changed in the app since, another evaluator version, or rated more than 7 days ago
      stale: c.st ? 'Perks changed since it was rated' : c.ev && c.ev !== EV().VERSION ? 'Rated by an older evaluator' : liveTier && savedTier && liveTier !== savedTier ? 'Item tier changed since it was rated (Tier ' + savedTier + ' then, Tier ' + liveTier + ' now)' : EV().savedAt && Date.now() - EV().savedAt() > 7 * 864e5 ? 'Rated more than 7 days ago' : '',
      el: r.el || c.el || '', enh: r.enh || !!c.en, crafted: r.crafted || !!c.cr, adept: r.adept || !!c.ad, dup: c.dc || r.dup, dupBest: c.d || [], redundant: !!c.dr, perks: r.perks.length ? r.perks : (c.pk || []), rated: true }), liveLoadout(r, base), fixProt(r);
  }
  /* Saved loadouts (Task 03D, same rule as armorview.js eligibility): only this page's read says where a copy is now
     (base.loadout true / false from component 206). Without it (not sent, or a page that does not read loadouts) the
     membership is unknown: a membership the scan saw still protects, an absence it saw never makes a copy safe, and a
     cleanup candidate becomes manual review with the reason shown. A copy never gains candidacy here. */
  const LO_IN = 'Used in a saved loadout', LO_BEFORE = 'In a saved loadout at the last scan (no loadout data on this read)', LO_UNK = 'Saved loadout use unknown: Bungie did not send saved loadouts on this read';
  /* Saved D2 Command Center builds (loadouts.js, Task 05A) are checked live by exact instance id: a build protects its copies
     on every page at once, says so in its own words (never as a tag or a suggestion), and stops only after the build
     is deleted. An in-game loadout keeps the words above. */
  const LO_BUILD = 'In a saved build (D2 Command Center)';
  const PENDING = 'Waiting for Bungie to show a change';
  function liveLoadout(r, base){
    const L = window.Loadouts, bld = !!(L && r.id && L.has(r.id)), g = L && r.id ? L.gameHas(r.id) : null;
    let lo = base && base.loadout;
    const was = r.lo === 'yes' || r.pw.includes(LO_IN);
    r.pw = r.pw.filter(w => w !== LO_IN && w !== LO_BUILD && !/^Saved loadout use unknown/.test(w));
    const open = !r.id ? '' : typeof openWhy === 'function' ? openWhy(r.id) : window.InvModel && InvModel.open(r.id) ? PENDING : '';   // core.js: also a change Bungie never confirmed
    if (open){ if (!r.pw.includes(open)) r.pw.push(open); if (r.cl === 'candidate') r.cl = 'review'; }
    if (bld) lo = true;
    if (lo === true){ if (!bld || g === true) r.pw.push(LO_IN); if (bld) r.pw.push(LO_BUILD); r.lo = 'yes'; }
    else if (lo === false) r.lo = 'no';
    else { r.lo = 'unknown'; if (was) r.pw.push(LO_BEFORE); r.pw.push(LO_UNK); }
    if (r.lo !== 'no' && r.cl === 'candidate') r.cl = 'review';
  }
  // protection from the reasons, with the live lock / equip state: flagged reasons only flag, every other reason protects.
  // A copy locked since the last scan loses a cleanup candidacy; an unlocked one never gains one here (needs a new scan).
  const FLAG_ONLY = /^(Tier \d|Has \d|Strong for|Not enough research|Saved loadout use unknown)/;
  function fixProt(r){
    r.prot = r.pw.some(w => !FLAG_ONLY.test(w)) ? 'protected' : r.pw.length ? 'flagged' : 'none';
    if (r.ov === 'god' || r.ov === 'keep'){ if (!r.pw.includes('Your call')) r.pw.push('Your call'); r.prot = 'protected'; }
    if (r.prot === 'protected' && r.cl === 'candidate') r.cl = 'review';
    if (r.stale && r.cl === 'candidate') r.cl = 'review';   // an out of date verdict is never a cleanup candidate
    return r;
  }

  /* ---------- predicates ---------- */
  const ACT = { pve: 'pve', pvp: 'pvp', trials: 'pvp.3v3', competitive: 'pvp.comp', control: 'pvp.6v6', raids: 'pve.raid', gm: 'pve.gm', boss: 'pve.boss', adds: 'pve.adds' };
  const inAct = (r, k) => { const id = ACT[k]; if (!id) return false;
    if (k === 'pve' || k === 'pvp'){ const s = k === 'pve' ? r.pe : r.pp; return (s && s[0] >= ((EV() && EV().T.keep) || 70)) || r.ac.some(a => a === k || a.startsWith(k + '.')); }
    return r.ac.includes(id); };
  const lowConf = r => r.conf === 'low' || r.conf === 'none';
  /* Categories: OR inside a category, AND across. 'flags' is the exception: each flag narrows (AND), because "Crafted"
     plus "Locked" means crafted and locked. 'dungeons' has no activity profile of its own in the data: shown disabled. */
  const CATS = [
    { id: 'verdict', label: 'Verdict', op: 'or', items: [['god', 'God roll'], ['keep', 'Keep'], ['close', 'Close roll'], ['review', 'Review'], ['trash', 'Trash'], ['notrated', 'Not rated']], test: (r, k) => (r.v || 'notrated') === k },
    { id: 'rarity', label: 'Rarity', op: 'or', items: [['exotic', 'Exotic'], ['legendary', 'Legendary']], test: (r, k) => k === 'exotic' ? r.rar === 6 : r.rar === 5 },
    { id: 'lock', label: 'Lock', op: 'or', items: [['locked', 'Locked'], ['unlocked', 'Unlocked']], test: (r, k) => k === 'locked' ? r.locked : !r.locked },
    { id: 'flags', label: 'Inventory', op: 'and', items: [['equipped', 'Equipped'], ['crafted', 'Crafted'], ['enhanced', 'Enhanced'], ['adept', 'Adept'], ['duplicates', 'Duplicates'], ['favorites', 'Favorites'], ['protected', 'Protected'], ['cleanup', 'Cleanup candidates'], ['yourcall', 'Your call']],
      test: (r, k) => ({ equipped: r.equipped, crafted: r.crafted, enhanced: r.enh, adept: r.adept, duplicates: r.dup > 1, favorites: r.fav, protected: r.prot === 'protected', cleanup: r.cl === 'candidate', yourcall: !!r.ov })[k] },
    { id: 'activity', label: 'Activity', op: 'or', items: [['pve', 'PvE'], ['pvp', 'PvP'], ['trials', 'Trials'], ['competitive', 'Competitive'], ['control', 'Control'], ['raids', 'Raids'], ['dungeons', 'Dungeons', 'No separate dungeon profile in the curated data yet: use Raids'], ['gm', 'Grandmasters'], ['boss', 'Boss DPS'], ['adds', 'Add clear']], test: inAct },
    { id: 'rec', label: 'Recommendation', op: 'or', items: [['community', 'Community verified'], ['expert', 'Expert curated'], ['engine', 'Engine generated'], ['highconf', 'High confidence'], ['needsreview', 'Needs review'], ['research', 'Awaiting research']],
      test: (r, k) => ({ community: r.rt === 'community', expert: r.rt === 'expert', engine: r.rt === 'mechanical' || r.rt === 'provisional', highconf: r.conf === 'high', needsreview: r.v === 'review' || (r.rated && lowConf(r)), research: r.rt === 'insufficient' })[k] }
  ];
  const SELECTS = [['type', 'Type', r => r.type], ['el', 'Element', r => r.el], ['tier', 'Tier', r => r.tier ? 'Tier ' + r.tier : ''], ['where', 'Location', r => ({ vault: 'Vault', char: 'Character', pm: 'Postmaster' })[r.where]], ['char', 'Character', r => r.charName]];
  const DISABLED = new Set(['dungeons']);

  /* ---------- search ---------- */
  // multi-word terms first; every keyword maps to a chip (same predicate) or a select value
  const ALIAS = [
    ['god roll', 'verdict:god'], ['godroll', 'verdict:god'], ['god', 'verdict:god'], ['close roll', 'verdict:close'], ['close', 'verdict:close'], ['keep', 'verdict:keep'], ['review', 'verdict:review'],
    ['trash', 'verdict:trash'], ['dismantle', 'verdict:trash'], ['not rated', 'verdict:notrated'], ['unrated', 'verdict:notrated'],
    ['exotic', 'rarity:exotic'], ['legendary', 'rarity:legendary'], ['unlocked', 'lock:unlocked'], ['locked', 'lock:locked'],
    ['equipped', 'flags:equipped'], ['crafted', 'flags:crafted'], ['enhanced', 'flags:enhanced'], ['adept', 'flags:adept'], ['duplicates', 'flags:duplicates'], ['duplicate', 'flags:duplicates'], ['dupes', 'flags:duplicates'], ['dupe', 'flags:duplicates'],
    ['favorites', 'flags:favorites'], ['favorite', 'flags:favorites'], ['favourite', 'flags:favorites'], ['protected', 'flags:protected'], ['cleanup candidates', 'flags:cleanup'], ['cleanup candidate', 'flags:cleanup'], ['cleanup', 'flags:cleanup'],
    ['pve', 'activity:pve'], ['pvp', 'activity:pvp'], ['trials', 'activity:trials'], ['competitive', 'activity:competitive'], ['comp', 'activity:competitive'], ['control', 'activity:control'], ['raids', 'activity:raids'], ['raid', 'activity:raids'],
    ['grandmasters', 'activity:gm'], ['grandmaster', 'activity:gm'], ['gm', 'activity:gm'], ['boss dps', 'activity:boss'], ['boss', 'activity:boss'], ['dps', 'activity:boss'], ['add clear', 'activity:adds'], ['adds', 'activity:adds'],
    ['low confidence', 'conf:low'], ['high confidence', 'rec:highconf'], ['needs review', 'rec:needsreview'],
    ['kinetic', 'el:kinetic'], ['arc', 'el:arc'], ['solar', 'el:solar'], ['void', 'el:void'], ['stasis', 'el:stasis'], ['strand', 'el:strand'],
    ['vault', 'where:vault'], ['postmaster', 'where:pm'], ['titan', 'char:Titan'], ['hunter', 'char:Hunter'], ['warlock', 'char:Warlock'],
    ['tier 1', 'tier:1'], ['tier 2', 'tier:2'], ['tier 3', 'tier:3'], ['tier 4', 'tier:4'], ['tier 5', 'tier:5'], ['t1', 'tier:1'], ['t2', 'tier:2'], ['t3', 'tier:3'], ['t4', 'tier:4'], ['t5', 'tier:5']
  ].sort((a, b) => b[0].length - a[0].length);
  function parse(q){
    let s = ' ' + String(q || '').toLowerCase().replace(/\s+/g, ' ').trim() + ' ';
    const keys = [];
    for (const [term, key] of ALIAS){
      const t = ' ' + term + ' ';
      while (s.includes(t)){ keys.push(key); s = s.replace(t, ' '); }
    }
    return { keys: [...new Set(keys)], words: s.trim().split(' ').filter(Boolean) };
  }
  const hay = r => [r.name, r.type, r.el, r.loc, r.charName, (r.perks || []).join(' '), r.bf, r.kw || '', ...(r.ch || [])].join(' ').toLowerCase();
  // the search as filter state: same predicates as the chips
  function searchState(q){
    const p = parse(q), st = {};
    for (const k of p.keys){ const [c, v] = k.split(':'); (st[c] = st[c] || new Set()).add(v); }
    return { st, words: p.words };
  }
  function testCat(r, cat, set){
    if (!set || !set.size) return true;
    const C = CATS.find(c => c.id === cat);
    if (C){ const xs = [...set].filter(k => !DISABLED.has(k)); if (!xs.length) return false; return C.op === 'and' ? xs.every(k => C.test(r, k)) : xs.some(k => C.test(r, k)); }
    if (cat === 'conf') return [...set].some(k => k === 'low' ? lowConf(r) : r.conf === k);
    if (cat === 'tier') return [...set].some(k => String(r.tier) === String(k).replace(/\D/g, ''));
    if (cat === 'where') return [...set].includes(r.where);
    if (cat === 'el') return [...set].includes(r.el);
    if (cat === 'char') return [...set].some(k => r.charName === k);
    if (cat === 'type') return [...set].includes(r.type);
    return true;
  }
  /* state: { cat: Set(keys) } for chips and selects (selects use cat ids 'type', 'el', 'tier', 'where', 'char') */
  // opts.extraHay: page text for the free words too (e.g. the Vault's set and class names)
  function passes(r, state, q, skipCat, opts){
    for (const cat in state) if (cat !== skipCat && !testCat(r, cat, state[cat])) return false;
    if (q){ const s = searchState(q); for (const cat in s.st) if (!testCat(r, cat, s.st[cat])) return false;
      if (s.words.length){ const h = hay(r) + ' ' + ((opts && opts.extraHay) || ''); if (!s.words.every(w => h.includes(w))) return false; } }
    return true;
  }
  const apply = (list, state, q) => list.filter(r => passes(r, state || {}, q));
  // facet counts over the whole scope (never only the rendered page): items passing every other active category
  function counts(list, state, q){
    const out = {};
    // the search is the same for every facet, so it is read once per record; each facet then only applies the chips
    const hit = q ? list.filter(r => passes(r, {}, q)) : list;
    for (const C of CATS){ out[C.id] = {}; const base = hit.filter(r => passes(r, state || {}, '', C.id)); for (const [k] of C.items) out[C.id][k] = DISABLED.has(k) ? 0 : base.filter(r => C.test(r, k)).length; }
    for (const [id, , f] of SELECTS){ out[id] = {}; for (const r of hit.filter(x => passes(x, state || {}, '', id))){ const v = f(r); if (v) out[id][v] = (out[id][v] || 0) + 1; } }
    return out;
  }

  /* ---------- filter bar (one look everywhere; verdicts always visible, the rest folded) ---------- */
  const SKEY = 'wFilters';   // sessionStorage: the same filters on My Weapons and Vault for this browser session
  function loadState(){ try { const o = JSON.parse(sessionStorage.getItem(SKEY) || '{}'), st = {}; for (const k in o) if (Array.isArray(o[k]) && o[k].length) st[k] = new Set(o[k]); return st; } catch { return {}; } }
  function saveState(st){ try { const o = {}; for (const k in st) if (st[k] && st[k].size) o[k] = [...st[k]]; sessionStorage.setItem(SKEY, JSON.stringify(o)); } catch {} }
  function activeCount(st){ let n = 0; for (const k in st) n += st[k] ? st[k].size : 0; return n; }
  function barHtml(st, cnt, opts){
    opts = opts || {};
    const chip = (cat, k, l, tip) => { const on = st[cat] && st[cat].has(k), dis = DISABLED.has(k), n = (cnt[cat] || {})[k] || 0;
      return '<button type="button" class="chip wf-chip' + (on ? ' on' : '') + (dis ? ' off' : '') + (cat === 'verdict' ? ' wv-' + k : '') + '" data-wf="' + cat + ':' + k + '"' + (dis ? ' disabled' : '') + ' title="' + esc(tip || l) + '">' + esc(l) + (dis ? '' : '<b>' + n + '</b>') + '</button>'; };
    const verdicts = CATS[0];
    const total = (opts.total != null ? opts.total : 0);
    let h = '<div class="wf"><div class="wf-row wf-main"><button type="button" class="chip wf-chip wf-all' + (!(st.verdict && st.verdict.size) ? ' on' : '') + '" data-wf="verdict:*" title="All weapons in this view">All weapons<b>' + total + '</b></button>' +
      verdicts.items.map(([k, l]) => chip('verdict', k, l)).join('') + '</div>';
    const more = CATS.slice(1).map(C => '<div class="wf-row"><span class="wf-lbl">' + esc(C.label) + '</span>' + C.items.map(([k, l, tip]) => chip(C.id, k, l, tip)).join('') + '</div>').join('') +
      '<div class="wf-row wf-sel">' + SELECTS.filter(([id]) => !(opts.hide || []).includes(id)).map(([id, l]) => { const vals = Object.keys(cnt[id] || {}).sort(); const cur = st[id] && st[id].size ? [...st[id]][0] : '';
        return '<select data-wfs="' + id + '" title="' + esc(l) + '"><option value="">' + esc(l) + ': all</option>' + vals.map(v => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + ' (' + cnt[id][v] + ')</option>').join('') + '</select>'; }).join('') + '</div>';
    const n = activeCount(st) - (st.verdict ? st.verdict.size : 0);
    // stays open while you use it, and opens by itself when a filter inside it is on
    h += '<details class="wf-more"' + (opts.open || n ? ' open' : '') + '><summary>More filters' + (n ? ' <b class="wf-n">' + n + ' on</b>' : '') + ' <span class="dim-lbl">inventory, activity, recommendation, type, element, tier, location</span></summary>' + more + '</details>';
    const act = []; for (const cat in st) for (const k of st[cat] || []) act.push([cat, k]);
    if (act.length || opts.q) h += '<div class="wf-row wf-active"><span class="wf-lbl">Showing</span>' + act.map(([c, k]) => '<button type="button" class="chip wf-pill" data-wfx="' + esc(c + ':' + k) + '" title="Remove this filter">' + esc(labelOf(c, k)) + ' ✕</button>').join('') +
      (opts.q ? '<span class="chip wf-pill wf-q" title="Search box">“' + esc(opts.q) + '”</span>' : '') + '<button type="button" class="ghost wf-clear" data-wfclear="1">Clear filters</button></div>';
    return h + '</div>';
  }
  function labelOf(cat, k){ const C = CATS.find(c => c.id === cat); if (C){ const it = C.items.find(x => x[0] === k); return (cat === 'verdict' ? '' : C.label + ': ') + (it ? it[1] : k); } const S = SELECTS.find(s => s[0] === cat); return (S ? S[1] + ': ' : '') + k; }
  // one delegated handler; onChange(state) re-renders the page
  function wire(root, st, onChange, onClearSearch){
    if (!root || root._wf) { if (root) root._wfst = st; return; }
    root._wf = true; root._wfst = st;
    root.addEventListener('toggle', e => { if (e.target.classList && e.target.classList.contains('wf-more')) root._wfOpen = e.target.open; }, true);
    root.addEventListener('click', e => {
      const s = root._wfst, b = e.target.closest('[data-wf],[data-wfx],[data-wfclear]'); if (!b || b.disabled) return;
      if (b.dataset.wfclear){ for (const k in s) delete s[k]; if (onClearSearch) onClearSearch(); }
      else {
        const [cat, k] = (b.dataset.wf || b.dataset.wfx).split(':');
        if (k === '*'){ delete s.verdict; }
        else { const set = s[cat] || (s[cat] = new Set()); if (b.dataset.wfx || set.has(k)) set.delete(k); else set.add(k); if (!set.size) delete s[cat]; }
      }
      saveState(s); onChange(s);
    });
    root.addEventListener('change', e => { const sel = e.target.closest('[data-wfs]'); if (!sel) return; const s = root._wfst; if (sel.value) s[sel.dataset.wfs] = new Set([sel.value]); else delete s[sel.dataset.wfs]; saveState(s); onChange(s); });
  }

  /* ---------- badges (immediately visible, never color only) ---------- */
  const V = () => (EV() && EV().VERDICTS) || {};
  const gradeOf = s => s && s[0] != null && EV() ? EV().grade(s[0]) : '';
  function badges(r, opts){
    opts = opts || {};
    if (!r || !r.v) return r && r.exotic ? '<div class="wv-badges"><span class="vbadge v-none sm">EXOTIC</span></div>' : '';
    const ev = EV(); if (!ev) return '';
    const parts = opts.noVerdictBadge ? [] : [ev.badge(r.v, { mode: r.bf && r.v !== 'notrated' && !opts.noMode ? r.bf : '', small: opts.small, title: (V()[r.v] || {}).text + (r.why ? ': ' + r.why : '') })];
    if (r.v === 'god' && r.god) parts.push('<span class="wv-chip ' + (r.god === 'selected' ? 'ok' : 'act') + '" title="' + (r.god === 'selected' ? 'The god roll perks are selected now' : 'This copy has the god roll perks: select them, no need to farm another copy') + '">' + (r.god === 'selected' ? 'Selected' : 'Select perks') + '</span>');
    if (!opts.noGrades && (r.pe || r.pp)) parts.push('<span class="wv-chip gr" title="Roll score per mode: PvE ' + (r.pe ? r.pe[0] + '/100' : 'not rated') + ' · PvP ' + (r.pp ? r.pp[0] + '/100' : 'not rated') + '. The score weighs curator agreement, perk synergy, stats and activation; the verdict is about what curators recommend and how strong the evidence is.' + (r.rn ? ' ' + esc(r.rn) : '') + '">PvE ' + (gradeOf(r.pe) || '–') + ' · PvP ' + (gradeOf(r.pp) || '–') + '</span>');
    if (r.rated && (r.conf === 'low' || r.conf === 'none') && r.v !== 'notrated') parts.push('<span class="wv-chip warn" title="Few curators or missing data. ' + (r.v === 'trash' ? 'Not safe to dismantle on this alone.' : 'Check the reasons.') + '">Low confidence' + (r.v === 'trash' ? ' · not safe to dismantle' : '') + '</span>');
    if (r.prot === 'protected') parts.push('<span class="vbadge v-prot sm" title="' + esc(r.pw.join(', ')) + '">PROTECTED</span>');
    if (r.lo === 'yes') parts.push('<span class="wv-chip" title="Used in a saved loadout">Loadout</span>');
    else if (r.lo === 'unknown' && r.rated && r.v === 'trash') parts.push('<span class="wv-chip warn" title="Bungie did not share saved loadouts for this read, so loadout use is unknown">Loadout use unknown</span>');
    if (r.cl === 'candidate') parts.push('<span class="wv-chip cl" title="Weak with high confidence and nothing protects it. Manual review required; nothing is dismantled by the app.">Cleanup candidate</span>');
    else if (r.v === 'trash') parts.push('<span class="wv-chip" title="Trash rates the roll only. Protection, confidence or loadout data keep it out of cleanup.">Manual review</span>');
    if (r.stale) parts.push('<span class="wv-chip warn" title="' + esc(r.stale) + '. Open My Weapons to rate it again.">Rescan to update</span>');
    if (r.ov) parts.push('<span class="wv-chip you" title="Your own call for this copy. The computed verdict is unchanged.">Your call: ' + esc((V()[r.ov] || {}).text || r.ov) + '</span>');
    return '<div class="wv-badges">' + parts.join('') + '</div>';
  }
  // short tile tag (Characters page tiles, Activity stream)
  function tag(r){
    if (!r || !r.v) return null;
    const m = { god: ['GOD', 'god', 'God roll'], keep: ['KEEP', 'keep', 'Keep'], close: ['CLOSE', 'close', 'Close roll'], review: ['REVIEW', 'review', 'Review'], trash: ['TRASH', 'trash', 'Trash'], notrated: ['N/R', 'unr', 'Not rated'] }[r.v];
    return m ? { tag: m[0], cls: m[1], label: m[2] + (r.bf && r.v !== 'notrated' ? ' · ' + r.bf : ''), low: r.rated && (r.conf === 'low' || r.conf === 'none'), prot: r.prot === 'protected' } : null;
  }
  // popover summary (roll inspector on Vault, Characters, Postmaster, Activity): the same result as the card
  function summaryHtml(r){
    if (!r || !r.v) return '<div class="wv-sum dim-lbl">Not rated yet: open My Weapons to rate this copy.</div>';
    const line = (k, v) => v ? '<div class="wv-l"><span>' + k + '</span>' + v + '</div>' : '';
    return '<div class="wv-sum">' + badges(r, { small: true }) +
      (r.reasons && r.reasons[0] ? '<div class="wv-why">' + esc(r.reasons[0]) + '</div>' : '') +
      (r.rn ? '<div class="wv-why wv-rn">' + esc(r.rn) + '</div>' : '') +
      line('Select', r.ch && r.ch.length && r.adv !== false ? r.ch.map(esc).join(' + ') + ' <small>already on this copy</small>' : '') +
      line('Needs another copy', r.ms && r.ms.length ? r.ms.map(esc).join(', ') : '') +
      line('Optional upgrade', r.up && r.up.length ? r.up.map(esc).join(', ') + ' <small>best possible roll, another copy</small>' : '') +
      line('Weapon standing', (r.aegis ? 'Aegis ' + esc(r.aegis) + ' (the weapon, not this roll)' : '') + (r.tier ? (r.aegis ? ' · ' : '') + 'item Tier ' + r.tier : '')) +
      line('Protection', r.pw && r.pw.length ? esc(r.pw.join(', ')) : '') +
      line('Confidence', r.conf ? esc(r.conf) + (r.rt ? ' · ' + esc((EV().REC || {})[r.rt] || r.rt) : '') : '') +
      (r.dup > 1 ? line('Copies', r.dup + ' owned' + (r.dupBest.length ? ' · best for ' + esc(r.dupBest.join(', ')) : r.redundant ? ' · potentially redundant' : '')) : '') + '</div>';
  }

  /* The PvE / PvP bars (rating.js modeGraph) show the unified scores: overall per mode from the evaluation, the trait
     pair / closest roll / full match details from the curator split, the trash list flag kept. */
  function alignSplit(sp, ev){
    if (!ev) return sp;
    const out = Object.assign({}, sp || {});
    for (const m of ['pve', 'pvp']){ const s = sp && sp[m]; out[m] = ev[m] ? [ev[m].score, s ? s[1] : 0, s ? s[2] : 0, s ? s[3] : 0, s ? s[4] : 0] : null; }
    return out;
  }

  /* The letter a card shows in one column, for the letter grade sorts: 'aegis' = the weapon's Aegis tier in the card
     header, 'pve' / 'pvp' = the grade chip (drawn in every card layout), else the PvE / PvP bar of a copy without a
     chip. '' = no letter shown. No scoring here. */
  function cardGrade(it, col){
    if (col === 'aegis') return it.aegis || '';
    const r = it.rec, k = col === 'pve' ? 'pe' : 'pp';
    if (r && (r.pe || r.pp)) return gradeOf(r[k]);
    return it.split && window.barGrade ? window.barGrade(it.split[col]) : '';
  }
  // Compares two letters, S first (F first when reversed). No letter is last both ways; 0 = the caller's tie break.
  const LETTERS = 'SABCDEF';
  function compareGrades(a, b, reverse){
    const x = a ? LETTERS.indexOf(a) : -1, y = b ? LETTERS.indexOf(b) : -1;
    if (x < 0 || y < 0) return (x < 0) - (y < 0);
    return reverse ? y - x : x - y;
  }

  window.WeaponView = { VERSION, cardGrade, compareGrades, alignSplit, ELEMENTS, CATS, SELECTS, ALIAS, fromItem, fromSaved, parse, searchState, passes, apply, counts, barHtml, wire, loadState, saveState, badges, tag, summaryHtml, labelOf, actsOf };
})();
