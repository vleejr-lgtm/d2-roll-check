/* Shared armor presentation, search and filters (Task 03D). Loaded in <head> after weaponview.js on every page.
   No scoring here: every classification comes from Armor Triage (armor.html triage(), saved per instance id in
   localStorage verdicts:armor). This file only reads that result, adds the live facts the page knows right now (lock,
   equipped, saved loadouts, location, tier) and shows it the same way on the Vault, Characters and roll cards.

   - fromSaved(id, base): one record per owned armor piece, exact instance id only. An entry saved for another item
     hash, another account (owner stamp) or a signed-out lookup is never used.
   - Classification words are Armor Triage's: Keep, Review, Get newer, Trash, plus Not rated. Protected and Cleanup
     candidate are overlays: a protected or out of date Trash piece is never a cleanup candidate, and missing data
     (no rating, no loadout data, an old save) never makes one.
   - CATS / passes / counts / barHtml / wire: the same filter bar look and behavior as weaponview.js (OR inside a
     category, AND across; search keywords are the chip predicates). Filters whose data was not saved say so.
   Nothing here changes the inventory. A Trash verdict never authorizes dismantling. */
(function(){
  const VERSION = 'aview-1.1.0';
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
  const CLASS = ['Titan', 'Hunter', 'Warlock'];
  const SLOT_B = { 3448274439: 'Helmet', 3551918588: 'Arms', 14239492: 'Chest', 20886954: 'Legs', 1585787867: 'Class item' };
  const SLOTS = ['Helmet', 'Arms', 'Chest', 'Legs', 'Class item'];
  const STALE_DAYS = 7;

  /* ---------- the saved Armor Triage map ---------- */
  let cache = null, cacheAt = 0;
  function map(){
    const own = window.verdictOwner ? window.verdictOwner() : '';
    if (!cache || Date.now() - cacheAt > 3000 || cache._own !== own){
      let raw = null; try { raw = localStorage.getItem('verdicts:armor'); } catch {}
      cache = window.verdictMap ? window.verdictMap(raw) : (() => { try { return JSON.parse(raw || 'null') || { m: {} }; } catch { return { m: {} }; } })();
      cache._own = own; cacheAt = Date.now();
    }
    return cache;
  }
  if (typeof window.addEventListener === 'function') window.addEventListener('storage', e => { if (e.key === 'verdicts:armor' || e.key === 'acctOwner') cache = null; });
  if (typeof window.addEventListener === 'function') window.addEventListener('d2rc:account', () => { cache = null; });
  const forget = () => { cache = null; };
  const saved = id => { const x = map().m[id]; return x || null; };
  const savedAt = () => map().at || 0;
  function tagsOf(id){
    try { const t = JSON.parse(localStorage.getItem('tags') || '{}')[id]; return Array.isArray(t) ? t : t ? [t] : []; } catch { return []; }
  }

  /* ---------- records ---------- */
  // base: what the page reads now { hash, name, type, rar, tier, cls, bucket, slot, set, power, loc, where, charName,
  // locked, equipped, loadout: true / false / null (component 206 on this read) }
  function fromSaved(id, base){
    const b = base || {}, x = saved(id), ext = x && x[4] && typeof x[4] === 'object' ? x[4] : null;
    const live = typeof b.locked === 'boolean';
    const hash = +b.hash || (ext && ext.h) || 0;
    const foreign = !!(ext && ext.h && b.hash && +ext.h !== +b.hash);
    const r = { id, hash, name: b.name || '', type: b.type || '', rar: b.rar || 0, exotic: b.rar === 6 || !!(x && x[3]), power: b.power || 0,
      cls: b.cls != null ? b.cls : ext ? ext.c : 3, slot: b.slot || SLOT_B[b.bucket] || (ext && ext.sl) || '', set: b.set || (ext && ext.s) || '',
      tier: +b.tier || 0, loc: b.loc || '', where: b.where || 'vault', charName: b.charName || '',
      locked: live ? !!b.locked : !!(ext && ext.lk), equipped: live ? !!b.equipped : !!(ext && ext.eq),
      arch: '', tert: '', total: 0, stats: null, mw: null, dup: 0, rank: '', v: '', why: '', legacy: false, rated: false, stale: '', foreign };
    r.clsName = CLASS[r.cls] || 'Any class';
    // saved loadouts: only this read's component 206 says where a piece is now (b.loadout true / false). Without it the
    // membership is unknown; a membership Armor Triage saw still protects, an absence it saw never makes a piece safe.
    const loNow = b.loadout === true || b.loadout === false ? b.loadout : null, loBefore = ext && ext.lo === 1;
    if (x && !foreign){
      r.rated = true; r.v = x[0] || 'keep'; r.why = x[1] || ''; r.legacy = !!x[2];
      if (ext){
        r.arch = ext.a || ''; r.tert = ext.x || ''; r.total = ext.tot || 0; r.mw = !!ext.mw; r.rank = ext.rk || '';
        r.dup = r.rank ? +r.rank.split('/')[1] || 0 : 1;
        const names = map().stats || ['Weapons', 'Health', 'Class', 'Grenade', 'Super', 'Melee'];
        if (Array.isArray(ext.st)) r.stats = Object.fromEntries(names.map((n, k) => [n, ext.st[k] || 0]));
        if (!r.tier && ext.t) r.tier = ext.t;
      }
      // out of date: saved by an older Armor Triage, the copy's tier changed, or the scan is old
      const savedTier = ext ? +ext.t || 0 : 0;
      r.stale = !ext ? 'Rated by an older Armor Triage' : savedTier && b.tier && +b.tier !== savedTier ? 'Tier changed since it was rated (Tier ' + savedTier + ' then, Tier ' + b.tier + ' now)'
        : savedAt() && Date.now() - savedAt() > STALE_DAYS * 864e5 ? 'Rated more than ' + STALE_DAYS + ' days ago' : '';
    }
    const tg = tagsOf(id);
    r.fav = tg.includes('favorite'); r.tagKeep = tg.includes('keep');
    const L = window.Loadouts, build = !!(L && id && L.has(id));
    return Object.assign(r, eligibility({ v: r.v, rated: r.rated, stale: r.stale, equipped: r.equipped, locked: r.locked, loadout: build ? true : loNow, loadoutBefore: loBefore, tags: tg, protect: protectedByYou(id),
      build, game: L && id ? L.gameHas(id) : null, pending: typeof openWhy === 'function' ? openWhy(id) : !!(window.InvModel && id && InvModel.open(id)) }));
  }
  const protectedByYou = id => { try { return !!((JSON.parse(localStorage.getItem('rollPrefs') || '{}').protect || {})[id]); } catch { return false; } };
  /* The one armor protection and cleanup decision (Task 03D), used by Armor Triage itself, the Vault, Characters, roll
     cards, Postmaster, Activity and the Armor Triage DIM export. The verdict is never changed here.
     f: { v, rated, stale, equipped, locked, loadout: true / false / null (this read's component 206; null = not sent), build: in a saved build,
          loadoutBefore: true when an earlier read saw it in a saved loadout, tags: [], protect: you protected it }
     Returns { lo: yes / no / unknown, pw: protection reasons, prot, flags, cl: candidate / review / no, clWhy, junk }.
     junk = the only case a junk tag may be suggested: a cleanup candidate. */
  // Armor Triage's reason starts "Dismantle this one." for Trash; that advice is shown only for a cleanup candidate
  // A protected piece is also never told to be dismantled by any other reason (old exotics: "then dismantle this one").
  const whyFor = (why, cl, prot) => {
    if (cl === 'candidate') return why || '';
    const s = String(why || '').replace(/^Dismantle this one\.\s*/, 'Weaker copy, not suggested for cleanup. ');
    return prot === 'protected' ? s.replace(/, then dismantle this one\./, '.') : s;
  };
  function eligibility(f){
    const tags = f.tags || [];
    const lo = f.loadout === true ? 'yes' : f.loadout === false ? 'no' : 'unknown';
    // f.build: a saved D2 Command Center build holds this exact piece (Task 05A); named as a build, never as a tag
    const pw = [].concat(f.equipped ? ['Equipped'] : [], f.locked ? ['Locked'] : [], lo === 'yes' && (!f.build || f.game === true) ? ['Used in a saved loadout'] : [], f.build ? ['In a saved build (D2 Command Center)'] : [],
      lo === 'unknown' && f.loadoutBefore ? ['In a saved loadout at the last read (Bungie did not send loadouts this time)'] : [],
      tags.includes('favorite') ? ['Favorite tag'] : [], tags.includes('keep') ? ['Tagged keep'] : [], f.protect ? ['You protected it'] : [], f.pending ? [typeof f.pending === 'string' ? f.pending : 'Waiting for Bungie to show a change'] : []);
    const flags = [].concat(lo === 'unknown' ? ['Saved loadout use unknown: Bungie did not send saved loadouts on this read'] : [], f.stale ? [f.stale] : []);
    const prot = pw.length ? 'protected' : 'none';
    const cl = f.v === 'trash' ? (f.rated && !f.stale && prot === 'none' && lo === 'no' ? 'candidate' : 'review') : 'no';
    const clWhy = f.v !== 'trash' ? '' : cl === 'candidate' ? 'Cleanup candidate: Trash by Armor Triage rules, nothing protects it and this read shows it in no saved loadout. Manual review required; nothing is dismantled by the app.'
      : 'Manual review required, no junk suggestion: ' + [].concat(pw, flags).join(', ') + '.';
    return { lo, pw, prot, flags, cl, clWhy, junk: cl === 'candidate' };
  }

  /* ---------- words ---------- */
  const VWORD = { keep: ['KEEP', 'keep', 'Keep', 'v-keep'], review: ['REVIEW', 'review', 'Review', 'v-review'], legacy: ['GET NEWER', 'old', 'Get newer', 'v-legacy'], trash: ['TRASH', 'trash', 'Trash', 'v-trash'] };
  const vkey = r => r.rated ? (VWORD[r.v] ? r.v : 'keep') : 'notrated';
  function tag(r){
    if (!r || !r.rated) return null;
    const k = vkey(r), w = VWORD[k];
    const old = r.legacy && r.exotic && k !== 'trash' ? ['OLD', 'oldx', 'Old exotic, get a new copy'] : null;
    // tiles keep their short tags (OLD for Get newer); the label carries the Armor Triage words
    return { tag: old ? old[0] : k === 'legacy' ? 'OLD' : w[0], cls: old ? old[1] : w[1], label: (old ? old[2] : w[2]) + (k === 'trash' && r.prot === 'protected' ? ' · protected' : ''), prot: r.prot === 'protected', low: !!r.stale };
  }
  function badges(r, opts){
    opts = opts || {};
    if (!r) return '';
    if (!r.rated) return '<div class="wv-badges"><span class="vbadge v-none sm" title="Armor Triage has not rated this piece yet: open Armor triage to rate it">NOT RATED</span>' + (r.prot === 'protected' ? '<span class="vbadge v-prot sm" title="' + esc(r.pw.join(', ')) + '">PROTECTED</span>' : '') + '</div>';
    const k = vkey(r), w = VWORD[k];
    const parts = ['<span class="vbadge ' + w[3] + (opts.small ? ' sm' : '') + '" title="' + esc('Armor Triage: ' + w[2] + (r.why ? ': ' + whyFor(r.why, r.cl, r.prot) : '')) + '">' + w[0] + '</span>'];
    if (r.prot === 'protected') parts.push('<span class="vbadge v-prot sm" title="' + esc(r.pw.join(', ')) + '">PROTECTED</span>');
    if (r.lo === 'yes'){ if (!opts.dedupe) parts.push('<span class="wv-chip" title="Used in a saved loadout">Loadout</span>'); }
    else if (r.lo === 'unknown' && k === 'trash' && !opts.dedupe) parts.push('<span class="wv-chip warn" title="Bungie did not share saved loadouts, so loadout use is unknown">Loadout use unknown</span>');
    if (r.cl === 'candidate') parts.push('<span class="wv-chip cl" title="' + esc(r.clWhy) + '">Cleanup candidate</span>');
    else if (k === 'trash' && !opts.dedupe) parts.push('<span class="wv-chip" title="' + esc(r.clWhy) + '">Manual review</span>');
    if (r.stale) parts.push('<span class="wv-chip warn" title="' + esc(r.stale) + '. Open Armor triage to rate it again.">Rescan to update</span>');
    return '<div class="wv-badges">' + parts.join('') + '</div>';
  }
  // facts line: class, slot, tier, archetype (+tertiary), set
  const facts = r => [r.clsName !== 'Any class' ? r.clsName : '', r.slot, r.tier ? 'Tier ' + r.tier : r.rated && r.legacy ? 'No tier (old armor)' : '', r.arch ? r.arch + (r.tert ? ' +' + r.tert : '') : '', r.set].filter(Boolean).join(' · ');
  function summaryHtml(r){
    if (!r) return '';
    const line = (k, v) => v ? '<div class="wv-l"><span>' + k + '</span>' + v + '</div>' : '';
    if (!r.rated) return '<div class="wv-sum">' + badges(r, { small: true }) + '<div class="wv-why dim-lbl">' + (r.foreign ? 'The saved rating is for a different item, so it is not shown. ' : '') + 'Not rated yet: open Armor triage to rate this piece.</div>' +
      line('Armor', esc(facts(r))) + line('Protection', r.pw.length ? esc(r.pw.join(', ')) : '') + '</div>';
    const st = r.stats ? Object.entries(r.stats).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([n, v]) => esc(n) + ' ' + v).join(', ') : '';
    // 05J: loadout use, protection and cleanup are said once. One Protection line names every reason (a saved loadout is one of them);
    // when nothing protects the piece it says what the saved loadouts read showed. The chips above are not repeated below.
    const loWord = ({ yes: '', no: 'not in any saved loadout', unknown: 'saved loadout use unknown (Bungie did not share loadouts), never treated as safe' })[r.lo];
    const prot = r.pw.length ? esc(r.pw.join(', ')) + (r.lo === 'unknown' ? '; ' + esc(loWord) : '') : esc(loWord || '');
    return '<div class="wv-sum">' + badges(r, { small: true, dedupe: true }) +
      (r.why ? '<div class="wv-why">' + esc(whyFor(r.why, r.cl, r.prot)) + '</div>' : '') +
      line('Armor', esc(facts(r))) +
      line('Base stats', st ? st + (r.total ? ' <small>total ' + r.total + '</small>' : '') : '') +
      line('Masterwork', r.mw == null ? '' : r.mw ? 'Masterworked or modded' : 'Not masterworked or modded') +
      line('Copies', r.dup > 1 ? 'Copy ' + esc(r.rank.replace('/', ' of ')) + ' with the same roll type' : '') +
      line('Protection', prot) +
      line('Cleanup', r.v === 'trash' ? esc(r.clWhy) : '') +
      (r.stale ? line('Out of date', esc(r.stale)) : '') + '</div>';
  }

  /* ---------- filters (same behavior as weaponview.js) ---------- */
  const CATS = [
    { id: 'verdict', label: 'Classification', op: 'or', items: [['keep', 'Keep'], ['review', 'Review'], ['legacy', 'Get newer'], ['trash', 'Trash'], ['notrated', 'Not rated']], test: (r, k) => vkey(r) === k },
    { id: 'cls', label: 'Class', op: 'or', items: [['0', 'Titan'], ['1', 'Hunter'], ['2', 'Warlock']], test: (r, k) => String(r.cls) === k },
    { id: 'slot', label: 'Slot', op: 'or', items: SLOTS.map(s => [s, s === 'Arms' ? 'Arms' : s]), test: (r, k) => r.slot === k },
    { id: 'tier', label: 'Tier', op: 'or', items: [['5', 'Tier 5'], ['4', 'Tier 4'], ['3', 'Tier 3'], ['2', 'Tier 2'], ['1', 'Tier 1'], ['0', 'No tier']], test: (r, k) => String(r.tier || 0) === k },
    { id: 'rarity', label: 'Rarity', op: 'or', items: [['exotic', 'Exotic'], ['legendary', 'Legendary'], ['other', 'Rare or lower']], test: (r, k) => k === 'exotic' ? r.rar === 6 : k === 'legendary' ? r.rar === 5 : r.rar > 0 && r.rar < 5 },
    { id: 'lock', label: 'Lock', op: 'or', items: [['locked', 'Locked'], ['unlocked', 'Unlocked']], test: (r, k) => k === 'locked' ? r.locked : !r.locked },
    { id: 'flags', label: 'Inventory', op: 'and', items: [['equipped', 'Equipped'], ['loadout', 'Saved loadout'], ['protected', 'Protected'], ['duplicates', 'Duplicates'], ['masterwork', 'Masterworked'], ['cleanup', 'Cleanup candidates'], ['stale', 'Out of date']],
      test: (r, k) => ({ equipped: r.equipped, loadout: r.lo === 'yes', protected: r.prot === 'protected', duplicates: r.dup > 1, masterwork: r.mw === true, cleanup: r.cl === 'candidate', stale: !!r.stale })[k] }
  ];
  // selects: values from the saved Armor Triage facts and the manifest; empty = not known for that piece
  const SELECTS = [['arch', 'Archetype', r => r.arch], ['tert', 'Tertiary stat', r => r.tert], ['top', 'Top base stat', r => r.stats ? Object.entries(r.stats).sort((a, b) => b[1] - a[1]).filter(x => x[1] > 0).map(x => x[0])[0] || '' : ''], ['set', 'Set bonus', r => r.set || (r.rated || r.slot ? 'No set bonus' : '')]];
  const ALIAS = [
    ['not rated', 'verdict:notrated'], ['unrated', 'verdict:notrated'], ['get newer', 'verdict:legacy'], ['old gear', 'verdict:legacy'], ['old', 'verdict:legacy'], ['keep', 'verdict:keep'], ['review', 'verdict:review'],
    ['trash', 'verdict:trash'], ['dismantle', 'verdict:trash'], ['titan', 'cls:0'], ['hunter', 'cls:1'], ['warlock', 'cls:2'],
    ['helmet', 'slot:Helmet'], ['helm', 'slot:Helmet'], ['gauntlets', 'slot:Arms'], ['gloves', 'slot:Arms'], ['arms', 'slot:Arms'], ['chest', 'slot:Chest'], ['legs', 'slot:Legs'], ['boots', 'slot:Legs'], ['class item', 'slot:Class item'],
    ['tier 1', 'tier:1'], ['tier 2', 'tier:2'], ['tier 3', 'tier:3'], ['tier 4', 'tier:4'], ['tier 5', 'tier:5'], ['t1', 'tier:1'], ['t2', 'tier:2'], ['t3', 'tier:3'], ['t4', 'tier:4'], ['t5', 'tier:5'],
    ['exotic', 'rarity:exotic'], ['legendary', 'rarity:legendary'], ['unlocked', 'lock:unlocked'], ['locked', 'lock:locked'],
    ['equipped', 'flags:equipped'], ['saved loadout', 'flags:loadout'], ['loadout', 'flags:loadout'], ['protected', 'flags:protected'], ['duplicates', 'flags:duplicates'], ['duplicate', 'flags:duplicates'], ['dupes', 'flags:duplicates'],
    ['masterworked', 'flags:masterwork'], ['masterwork', 'flags:masterwork'], ['cleanup candidates', 'flags:cleanup'], ['cleanup candidate', 'flags:cleanup'], ['cleanup', 'flags:cleanup'], ['out of date', 'flags:stale'], ['stale', 'flags:stale']
  ].sort((a, b) => b[0].length - a[0].length);
  function parse(q){
    let s = ' ' + String(q || '').toLowerCase().replace(/\s+/g, ' ').trim() + ' ';
    const keys = [];
    for (const [term, key] of ALIAS){ const t = ' ' + term + ' '; while (s.includes(t)){ keys.push(key); s = s.replace(t, ' '); } }
    return { keys: [...new Set(keys)], words: s.trim().split(' ').filter(Boolean) };
  }
  function searchState(q){ const p = parse(q), st = {}; for (const k of p.keys){ const i = k.indexOf(':'); const c = k.slice(0, i), v = k.slice(i + 1); (st[c] = st[c] || new Set()).add(v); } return { st, words: p.words }; }
  const hay = r => [r.name, r.type, r.loc, r.charName, r.clsName, r.slot, r.arch, r.tert, r.set, r.why].join(' ').toLowerCase();
  function testCat(r, cat, set){
    if (!set || !set.size) return true;
    const C = CATS.find(c => c.id === cat);
    if (C) return C.op === 'and' ? [...set].every(k => C.test(r, k)) : [...set].some(k => C.test(r, k));
    const S = SELECTS.find(x => x[0] === cat); if (S) return [...set].includes(S[2](r));
    return true;
  }
  function passes(r, state, q, skipCat, opts){
    for (const cat in state) if (cat !== skipCat && !testCat(r, cat, state[cat])) return false;
    if (q){ const s = searchState(q); for (const cat in s.st) if (!testCat(r, cat, s.st[cat])) return false;
      if (s.words.length){ const h = hay(r) + ' ' + ((opts && opts.extraHay) || ''); if (!s.words.every(w => h.includes(w))) return false; } }
    return true;
  }
  const apply = (list, state, q) => list.filter(r => passes(r, state || {}, q));
  // facet counts over the whole scope, never only the rendered rows
  function counts(list, state, q){
    const out = {};
    // as in weaponview.js: the search is read once per record, then each facet applies the chips
    const hit = q ? list.filter(r => passes(r, {}, q)) : list;
    for (const C of CATS){ out[C.id] = {}; const base = hit.filter(r => passes(r, state || {}, '', C.id)); for (const [k] of C.items) out[C.id][k] = base.filter(r => C.test(r, k)).length; }
    for (const [id, , f] of SELECTS){ out[id] = {}; for (const r of hit.filter(x => passes(x, state || {}, '', id))){ const v = f(r); if (v) out[id][v] = (out[id][v] || 0) + 1; } }
    return out;
  }
  const SKEY = 'aFilters';   // sessionStorage, like wFilters: this browser session only
  function loadState(){ try { const o = JSON.parse(sessionStorage.getItem(SKEY) || '{}'), st = {}; for (const k in o) if (Array.isArray(o[k]) && o[k].length) st[k] = new Set(o[k]); return st; } catch { return {}; } }
  function saveState(st){ try { const o = {}; for (const k in st) if (st[k] && st[k].size) o[k] = [...st[k]]; sessionStorage.setItem(SKEY, JSON.stringify(o)); } catch {} }
  function labelOf(cat, k){ const C = CATS.find(c => c.id === cat); if (C){ const it = C.items.find(x => x[0] === k); return (cat === 'verdict' ? '' : C.label + ': ') + (it ? it[1] : k); } const S = SELECTS.find(s => s[0] === cat); return (S ? S[1] + ': ' : '') + k; }
  function barHtml(st, cnt, opts){
    opts = opts || {};
    const chip = (cat, k, l) => { const on = st[cat] && st[cat].has(k), n = (cnt[cat] || {})[k] || 0;
      return '<button type="button" class="chip wf-chip' + (on ? ' on' : '') + (cat === 'verdict' ? ' wv-' + k : '') + '" data-af="' + esc(cat + ':' + k) + '" title="' + esc(l) + '">' + esc(l) + '<b>' + n + '</b></button>'; };
    const n0 = st.verdict ? st.verdict.size : 0;
    let h = '<div class="wf"><div class="wf-row wf-main"><button type="button" class="chip wf-chip wf-all' + (!n0 ? ' on' : '') + '" data-af="verdict:*" title="All armor in this view">All armor<b>' + (opts.total || 0) + '</b></button>' +
      CATS[0].items.map(([k, l]) => chip('verdict', k, l)).join('') + '</div>';
    const rated = opts.rated || 0, unknown = (opts.total || 0) - rated;
    const more = CATS.slice(1).map(C => '<div class="wf-row"><span class="wf-lbl">' + esc(C.label) + '</span>' + C.items.map(([k, l]) => chip(C.id, k, l)).join('') + '</div>').join('') +
      '<div class="wf-row wf-sel">' + SELECTS.map(([id, l]) => { const vals = Object.keys(cnt[id] || {}).sort(); const cur = st[id] && st[id].size ? [...st[id]][0] : '';
        return '<select data-afs="' + id + '" title="' + esc(l) + '"><option value="">' + esc(l) + ': all</option>' + vals.map(v => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + ' (' + cnt[id][v] + ')</option>').join('') + '</select>'; }).join('') + '</div>' +
      (unknown > 0 ? '<div class="wf-row dim-lbl af-na">' + unknown + ' piece' + (unknown === 1 ? ' has' : 's have') + ' no Armor Triage rating yet: archetype, stats, masterwork and duplicates are unknown for ' + (unknown === 1 ? 'it' : 'them') + ' (open Armor triage to rate).</div>' : '');
    const n = Object.keys(st).reduce((a, k) => a + (st[k] ? st[k].size : 0), 0) - n0;
    h += '<details class="wf-more"' + (opts.open || n ? ' open' : '') + '><summary>More filters' + (n ? ' <b class="wf-n">' + n + ' on</b>' : '') + ' <span class="dim-lbl">class, slot, tier, rarity, lock, loadout, archetype, set, stats</span></summary>' + more + '</details>';
    const act = []; for (const cat in st) for (const k of st[cat] || []) act.push([cat, k]);
    if (act.length || opts.q) h += '<div class="wf-row wf-active"><span class="wf-lbl">Showing</span>' + act.map(([c, k]) => '<button type="button" class="chip wf-pill" data-afx="' + esc(c + ':' + k) + '" title="Remove this filter">' + esc(labelOf(c, k)) + ' ✕</button>').join('') +
      (opts.q ? '<span class="chip wf-pill wf-q" title="Search box">“' + esc(opts.q) + '”</span>' : '') + '<button type="button" class="ghost wf-clear" data-afclear="1">Clear filters</button></div>';
    return h + '</div>';
  }
  function wire(root, st, onChange, onClearSearch){
    if (!root || root._af){ if (root) root._afst = st; return; }
    root._af = true; root._afst = st;
    root.addEventListener('toggle', e => { if (e.target.classList && e.target.classList.contains('wf-more')) root._afOpen = e.target.open; }, true);
    root.addEventListener('click', e => {
      const s = root._afst, b = e.target.closest('[data-af],[data-afx],[data-afclear]'); if (!b) return;
      if (b.dataset.afclear){ for (const k in s) delete s[k]; if (onClearSearch) onClearSearch(); }
      else {
        const v = b.dataset.af || b.dataset.afx, i = v.indexOf(':'), cat = v.slice(0, i), k = v.slice(i + 1);
        if (k === '*') delete s.verdict;
        else { const set = s[cat] || (s[cat] = new Set()); if (b.dataset.afx || set.has(k)) set.delete(k); else set.add(k); if (!set.size) delete s[cat]; }
      }
      saveState(s); onChange(s);
    });
    root.addEventListener('change', e => { const sel = e.target.closest('[data-afs]'); if (!sel) return; const s = root._afst; if (sel.value) s[sel.dataset.afs] = new Set([sel.value]); else delete s[sel.dataset.afs]; saveState(s); onChange(s); });
  }

  window.ArmorView = { VERSION, eligibility, whyFor, SLOT_B, SLOTS, CLASS, CATS, SELECTS, ALIAS, saved, savedAt, forget, fromSaved, tag, badges, facts, summaryHtml, parse, searchState, passes, apply, counts, barHtml, wire, loadState, saveState, labelOf };
})();
