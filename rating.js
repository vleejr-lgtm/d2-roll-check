/* PvE vs PvP rating, shared by every page (loaded in <head>, before each page's own script).

   modeSplit() scores one weapon roll separately for PvE and PvP from the merged wishlists:
     best   how much of the closest recommended roll this copy can have (selected or selectable perks)
     combo  how much of a recommended trait pair it has (the part that matters most)
     full   how many recommended rolls it fully matches (more lists agreeing = more confidence)
     Aegis  endgame tier nudges the PvE score (S +8 ... F -10)
   overall = 50% best + 35% combo + 15% min(full/3, 1), plus the Aegis nudge, 0..100.
   A roll on a community trash list for that mode scores 0. No rolls for a mode = null (not rated).
   Untagged rolls count for both modes, only when the weapon has no tagged rolls.

   Compact form (stored in localStorage verdicts:weapons so every page can draw it):
     { pve: [overall, combo%, best%, fullMatches, trashListed] | null, pvp: [...] | null }

   modeGraph() draws it: a five colour bar per mode, a letter grade, Keep / Maybe / Trash for that mode,
   and a one line lean ("Better for PvP"). */
(function(){
  const norm = s => (s || '').toLowerCase().replace(/\benhanced\b/g, '').replace(/[^a-z0-9]/g, '');
  const AEGIS = { S: 8, A: 5, B: 2, C: 0, D: -4, E: -7, F: -10 };

  function modeSplit(hash, have, nameOf, typeOf, wl){
    if (!wl || !wl.good) return null;
    // roll engine v2 (rollengine.js) answers in the same shape unless Settings switched back to the legacy engine
    if (window.RollEngine && RollEngine.enabled()) return RollEngine.split(hash, have, nameOf, typeOf, wl, { type: typeOf(hash) || '' });
    const owned = h => have.has(norm(nameOf(h)));
    const isTrait = h => /trait/i.test(typeOf(h) || '');
    const good = wl.good.get(hash) || [], bad = (wl.trash && wl.trash.get(hash)) || [];
    let aegis = ''; for (const e of good) if (e.at){ aegis = e.at; break; }
    const out = {};
    // untagged rolls only count when a weapon has no tagged ones (same rule as the detail view's rollsFor)
    const tagged = good.some(e => e.m);
    for (const m of ['pve', 'pvp']){
      const fits = e => (!e.m && !tagged) || e.m === 'both' || e.m === m;
      if (bad.filter(fits).some(e => !e.p.length || e.p.every(owned))){ out[m] = [0, 0, 0, 0, 1]; continue; }
      const rolls = good.filter(fits);
      if (!rolls.length){ out[m] = null; continue; }
      let best = 0, full = 0, combo = 0, seen = false;
      for (const e of rolls){
        const len = e.p.length;
        if (!len){ best = 1; full++; combo = 1; seen = true; continue; }   // whole weapon recommended
        const hit = e.p.filter(owned).length, f = hit / len;
        if (f > best) best = f;
        if (f === 1) full++;
        const ts = e.p.filter(isTrait);
        if (ts.length){ seen = true; const c = ts.filter(owned).length / ts.length; if (c > combo) combo = c; }
      }
      if (!seen) combo = best;
      let o = 100 * (0.5 * best + 0.35 * combo + 0.15 * Math.min(1, full / 3));
      if (m === 'pve' && aegis) o += AEGIS[aegis] || 0;
      out[m] = [Math.max(0, Math.min(100, Math.round(o))), Math.round(combo * 100), Math.round(best * 100), full, 0];
    }
    out.aegis = aegis;
    return out;
  }

  // what a whole weapon (no specific roll) is recommended for: rolls per mode and the most wanted traits
  function weaponModes(hash, nameOf, typeOf, wl){
    const good = (wl && wl.good && wl.good.get(hash)) || [];
    const res = { pve: { n: 0, traits: new Map() }, pvp: { n: 0, traits: new Map() }, aegis: '' };
    const tagged = good.some(e => e.m);
    for (const e of good){
      if (!e.m && tagged) continue;
      if (e.at && !res.aegis) res.aegis = e.at;
      for (const m of ['pve', 'pvp']){
        if (e.m && e.m !== 'both' && e.m !== m) continue;
        res[m].n++;
        for (const h of e.p) if (/trait/i.test(typeOf(h) || '')){ const n = nameOf(h); if (n) res[m].traits.set(n, (res[m].traits.get(n) || 0) + 1); }
      }
    }
    for (const m of ['pve', 'pvp']) res[m].top = [...res[m].traits].sort((a, b) => b[1] - a[1]).slice(0, 4).map(x => x[0]);
    return res;
  }

  const grade = o => o >= 88 ? 'S' : o >= 75 ? 'A' : o >= 60 ? 'B' : o >= 45 ? 'C' : o >= 30 ? 'D' : 'F';
  // the letter one mode's bar shows (a curator trash list is F whatever the score), '' without data
  const barGrade = s => !s ? '' : s[4] ? 'F' : grade(s[0]);
  // per mode strength words; never the verdict words (God roll, Keep, Close roll, Review, Trash, Not rated), which
  // belong to the weapon's one verdict (weaponeval.js)
  const call = s => !s ? ['none', 'No data'] : s[4] ? ['trash', 'Curator trash list'] : s[0] >= 70 ? ['keep', 'Strong'] : s[0] >= 45 ? ['maybe', 'Fair'] : ['trash', 'Weak'];
  function lean(sp){
    const e = sp && sp.pve, v = sp && sp.pvp;
    if (!e && !v) return 'No community rolls for this weapon in either mode.';
    if (!v) return e[0] >= 70 ? 'Rated for PvE only. Strong there.' : e[0] >= 45 ? 'Rated for PvE only. Middle of the pack.' : 'Rated for PvE only, and this roll is weak there.';
    if (!e) return v[0] >= 70 ? 'Rated for PvP only. Strong there.' : v[0] >= 45 ? 'Rated for PvP only. Middle of the pack.' : 'Rated for PvP only, and this roll is weak there.';
    const d = e[0] - v[0];
    if (e[0] >= 70 && v[0] >= 70) return 'Strong in both modes.';
    // never "safe to dismantle": the verdict, protection and cleanup state decide that, and only you act on it
    if (e[0] < 45 && v[0] < 45) return 'Weak in both modes. See the verdict and protection before deciding anything.';
    if (d >= 15) return 'Better for PvE' + (e[0] >= 70 ? '. Strong there.' : '.');
    if (d <= -15) return 'Better for PvP' + (v[0] >= 70 ? '. Strong there.' : '.');
    return 'About the same in both modes.';
  }
  // overall keep / trash from the better of the two modes
  function decide(sp){
    const e = sp && sp.pve, v = sp && sp.pvp;
    const se = e && !e[4] ? e[0] : e ? 0 : -1, sv = v && !v[4] ? v[0] : v ? 0 : -1;
    if (se < 0 && sv < 0) return { cls: 'none', text: 'Not rated', mode: '' };
    const m = se >= sv ? 'PvE' : 'PvP', s = Math.max(se, sv);
    if (se >= 70 && sv >= 70) return { cls: 'keep', text: 'Strong in both', mode: 'both' };
    return s >= 70 ? { cls: 'keep', text: 'Strong for ' + m, mode: m } : s >= 45 ? { cls: 'maybe', text: 'Fair, best in ' + m, mode: m } : { cls: 'trash', text: 'Weak in both', mode: '' };
  }

  const h = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function row(label, s, compact){
    const [cls, word] = call(s);
    const g = barGrade(s) || '–';
    const pct = s ? s[0] : 0;
    const tip = !s ? 'No ' + label + ' rolls on your lists' : s[4] ? 'On a community trash list for ' + label
      : label + ' score ' + s[0] + '/100 · trait pair ' + s[1] + '% · closest roll ' + s[2] + '% · fully matches ' + s[3] + ' recommended roll' + (s[3] === 1 ? '' : 's');
    return '<div class="mg-row" title="' + h(tip) + '"><span class="mg-m">' + label + '</span>' +
      '<span class="mg-bar' + (s ? '' : ' off') + '"><u style="left:' + pct + '%"></u>' + (s ? '<em style="left:' + pct + '%"></em>' : '') + '</span>' +
      '<b class="mg-g g' + g + '">' + g + '</b><span class="mg-v ' + cls + '">' + word + '</span></div>' +
      (!compact && s && !s[4] ? '<div class="mg-sub"><span>Trait pair<i><b style="width:' + s[1] + '%"></b></i></span><span>Closest roll<i><b style="width:' + s[2] + '%"></b></i></span><span>' + s[3] + ' full match' + (s[3] === 1 ? '' : 'es') + '</span></div>' : '');
  }
  function modeGraph(sp, opts){
    opts = opts || {};
    if (!sp) return '';
    const d = decide(sp);
    return '<div class="mg' + (opts.compact ? ' compact' : '') + '">' +
      (opts.compact ? '' : '<div class="mg-head"><span>PvE vs PvP</span><span class="mg-call ' + d.cls + '">' + d.text + '</span></div>') +
      row('PvE', sp.pve, opts.compact) + row('PvP', sp.pvp, opts.compact) +
      (opts.compact ? '' : '<div class="mg-lean">' + h(lean(sp)) + (sp.aegis ? ' <span class="mg-aegis">Aegis ' + h(sp.aegis) + ' tier</span>' : '') + '</div>') + '</div>';
  }
  // short text for tiles and the Activity stream: "PvE A · PvP D"
  function modeShort(sp){
    if (!sp) return '';
    const p = (l, s) => s ? l + ' ' + barGrade(s) : '';
    return [p('PvE', sp.pve), p('PvP', sp.pvp)].filter(Boolean).join(' · ');
  }
  // saved splits from the Weapons page scan (every page can read these by item instance id)
  // parsed once and kept for 3 s (pages call this for hundreds of tiles in one render)
  let cache = null, cacheAt = 0;
  // a saved verdict map belongs to the Destiny account that scanned it (owner = acctOwner then): never shown for another
  // account or while signed out. Maps saved before the owner stamp carry none and are put away per account (core.js).
  // the owner a cached map was parsed for: a switch in this tab (core.js switchOwner) changes acctOwner, and the next
  // read parses again instead of serving the previous account's map for the rest of the 3 s cache
  const ownerNow = () => { try { return localStorage.getItem('acctOwner') || ''; } catch { return ''; } };
  let cacheOwner = null, acacheOwner = null;
  function mapFor(raw){
    let m; try { m = JSON.parse(raw || 'null'); } catch { m = null; }
    if (!m || !m.m) return { m: {} };
    let cur = ''; try { cur = localStorage.getItem('acctOwner') || ''; } catch {}
    return m.owner && m.owner !== cur ? { m: {}, foreign: true } : m;
  }
  function savedSplit(id){
    if (!cache || Date.now() - cacheAt > 3000 || cacheOwner !== ownerNow()){
      cacheOwner = ownerNow();
      try { cache = mapFor(localStorage.getItem('verdicts:weapons')); } catch { cache = { m: {} }; }
      cacheAt = Date.now();
    }
    const x = cache.m[id]; return x && x[4] ? x[4] : null;
  }
  window.addEventListener('storage', e => { if (e.key === 'verdicts:weapons' || e.key === 'acctOwner') cache = null; if (e.key === 'verdicts:armor' || e.key === 'acctOwner') acache = null; });
  // keep / trash label for any weapon or armor instance, from the last Weapons / Armor triage scans
  let acache = null, acacheAt = 0;
  function savedLabel(id){
    savedSplit(id);   // refreshes the weapons cache
    const w = cache.m[id];
    if (w){
      const [v, , , old] = w, sp = w[4] || null;
      // the unified evaluation (weaponeval.js) when the Weapons page saved one: the same words as the card
      if (w[5] && window.WeaponView){ const t = WeaponView.tag(WeaponView.fromSaved(id)); if (t) return { tag: t.tag, cls: t.cls, label: t.label, short: modeShort(sp), split: sp, low: t.low, prot: t.prot }; }
      const L = { god: ['GOD', 'god', 'God roll'], keep: ['KEEP', 'keep', 'Keep'], close: ['CLOSE', 'close', 'Close roll'], review: ['REVIEW', 'review', 'Review'], trash: ['TRASH', 'trash', 'Trash'], exotic: ['EXO', 'exo', 'Exotic'] }[v] || (old ? ['OLD', 'old', 'Old gear'] : ['N/R', 'unr', 'Not rated']);
      return { tag: L[0], cls: L[1], label: L[2], short: modeShort(sp), split: sp };
    }
    if (!acache || Date.now() - acacheAt > 3000 || acacheOwner !== ownerNow()){ acacheOwner = ownerNow(); try { acache = mapFor(localStorage.getItem('verdicts:armor')); } catch { acache = { m: {} }; } acacheAt = Date.now(); }
    const a = acache.m[id];
    if (!a) return null;
    // the shared armor presentation (armorview.js): Protected, out of date and Not rated read the same everywhere
    if (window.ArmorView){ const t = ArmorView.tag(ArmorView.fromSaved(id)); if (t) return { tag: t.tag, cls: t.cls, label: t.label, short: '', split: null, prot: t.prot }; }
    const [v, , legacy, exotic] = a;
    const L = v === 'trash' ? ['TRASH', 'trash', 'Trash'] : legacy && exotic ? ['OLD', 'oldx', 'Old exotic'] : legacy || v === 'legacy' ? ['OLD', 'old', 'Old gear'] : v === 'review' ? ['REVIEW', 'review', 'Review'] : ['KEEP', 'keep', 'Keep'];
    return { tag: L[0], cls: L[1], label: L[2], short: '', split: null };
  }
  window.addEventListener('d2rc:account', () => { cache = null; acache = null; });
  Object.assign(window, { verdictOwner: ownerNow, verdictMap: mapFor, savedLabel, modeSplit, weaponModes, modeGraph, modeShort, modeDecide: decide, modeGrade: grade, barGrade, savedSplit });
})();

/* Gear tier diamonds down the left edge of an item icon, like DIM. tierIcon wraps an <img> so the pips sit on it. */
(function(){
  function tierPips(t){
    t = Math.max(0, Math.min(5, +t || 0));
    return t ? '<span class="tpips t' + t + '" title="Tier ' + t + '">' + '<i></i>'.repeat(t) + '</span>' : '';
  }
  function tierIcon(imgHtml, t){ return +t ? '<span class="ticon">' + imgHtml + tierPips(t) + '</span>' : imgHtml; }
  Object.assign(window, { tierPips, tierIcon });
})();

/* Lock state icon (05M Phase 1 acceptance correction, then a second pass -- owner staging finding, Dec 21
   2026): a drawn padlock, colored through CSS (currentColor, theme.css), replacing the plain 🔒/🔓 emoji
   glyphs used before -- an emoji is a fixed-color OS font glyph that no page style can ever recolor, which
   is why the old icon looked the same (a gold padlock, hard to see against gold exotic backgrounds)
   regardless of state. Locked now draws as a SOLID filled body (highly visible at a glance, never confused
   with a faint outline) with its shackle stroked, not filled, the usual padlock convention; unlocked stays
   a thin neutral outline, matching the call sites that only ever draw it next to an explicit lock control
   (every call site that shows it as a pure status indicator -- character tiles, loadout roll chips, the
   Vault location line -- already renders it only for a LOCKED item; an unlocked item there shows nothing,
   so no change was needed to stop cluttering tiles with unlock indicators). Shape shares picker.js's own
   .pk-lk viewBox for a consistent drawn-icon look across the app. */
(function(){
  const SHACKLE_SHUT = '<path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>';
  const SHACKLE_OPEN = '<path d="M5.5 7V5a2.5 2.5 0 0 1 5 0" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>';
  const BODY_SOLID = '<rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill="currentColor" stroke="none"/>';
  const BODY_OUTLINE = '<rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/>';
  function lockIcon(locked){
    const shape = locked ? (BODY_SOLID + SHACKLE_SHUT) : (BODY_OUTLINE + SHACKLE_OPEN);
    return '<svg class="lockicon ' + (locked ? 'locked' : 'unlocked') + '" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' + shape + '</svg>';
  }
  Object.assign(window, { lockIcon });
})();

/* Ornament-aware icon resolver (05M Phase 1 acceptance, owner approval Dec 21 2026): read only, never applies
   or removes anything. Bungie's own DestinyItemComponent carries overrideStyleItemHash on an instance when a
   cosmetic appearance (an applied ornament) is active -- already present in the same profile components
   every page already fetches (102/201/205), so this adds no request. The hash resolves through the same
   lite manifest table every page's state.defs already holds (the ornament "look" item is a normal catalog
   entry with its own icon), so there is no second manifest fetch either.
   Confirmed to apply to weapon ornaments (the reported case, Ace of Spades). NOT yet confirmed for armor or
   universal/transmog ornaments: if Bungie represents those through a socket plug rather than this field,
   state.defs[item.ornament] will simply be the wrong lookup and this falls back to the base icon -- a safe,
   correct result (never a wrong or invented appearance), not a bug, until that path is verified against a
   real profile response and, if needed, extended with a socket-based check. Never changes hash, instance id,
   name, rarity, power, stats, perks, ratings, tags, lock state or eligibility: only which icon string a
   caller draws. */
(function(){
  function ornamentIcon(item){
    if (!item) return '';
    if (!item.ornament) return item.icon || '';
    const d = (typeof state === 'object' && state && state.defs || {})[item.ornament];
    return (d && d.i) || item.icon || '';
  }
  // Hover-to-reveal-original (05M Phase 1, P1 owner request, Dec 21 2026): DIM briefly shows the plain
  // underlying item icon on mouse hover even when an ornament is applied; the owner asked for the same on
  // every surface that already draws ornamentIcon(). A single delegated listener (registered once, here,
  // not per page or per tile) swaps an <img>'s src between the two data attributes ornAttrs() below adds --
  // no extra request, no second image element, no layout shift (both icons are the same asset dimensions).
  // Only ever reads item.icon/ornamentIcon(); never applies, removes or writes anything. Mouse only by
  // itself -- the two item-detail views (My Weapons, Armor Triage) add their own explicit, keyboard- and
  // touch-reachable toggle button alongside this for the one place a reveal is otherwise unreachable without
  // a mouse; the many small inventory tiles this also covers (Characters, Vault, Loadouts) have no
  // established keyboard affordance of their own to extend, and showing the original there is a pure
  // hover enhancement on top of an otherwise unchanged tile, not a replacement for anything.
  function escAttr(s){ return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
  function ornAttrs(item){
    if (!item || !item.ornament || !item.icon) return '';
    const orn = ornamentIcon(item);
    if (!orn || orn === item.icon) return '';
    return ' data-baseicon="https://www.bungie.net' + escAttr(item.icon) + '" data-ornicon="https://www.bungie.net' + escAttr(orn) + '"';
  }
  function ornSwap(e, toBase){
    const t = e.target && e.target.closest && e.target.closest('img[data-baseicon]'); if (!t) return;
    // ornrest: the toggle button asked for the original to stay, so leaving with the mouse must not undo it
    const want = toBase || t.dataset.ornrest === 'base' ? t.dataset.baseicon : t.dataset.ornicon;
    if (want && t.src !== want) t.src = want;
  }
  if (typeof document !== 'undefined'){   // loaded into a bare Node vm sandbox by several unit test harnesses (no DOM there)
    document.addEventListener('mouseover', e => ornSwap(e, true));
    document.addEventListener('mouseout', e => ornSwap(e, false));
  }
  Object.assign(window, { ornamentIcon, ornAttrs });
})();

/* Personal item notes, read only here (05M Phase 1, P1 owner request, Dec 21 2026): My Weapons and Armor
   Triage already have a full add/edit/delete notes feature of their own (localStorage `notes`, keyed by the
   item instance id so duplicate copies of the same weapon or armor piece keep separate notes, not touched
   by this file -- their own noteFor()/setNote() stay exactly as they were). This only adds a shared,
   read-only lookup and a small, discreet indicator so a page with no notes editor of its own (Vault,
   Characters) can still show that a note exists, without a second notes store or a second editing surface:
   the one place to actually write a note stays My Weapons / Armor Triage's own item-detail view. */
(function(){
  function noteStoreShared(){ try { return JSON.parse((typeof ls === 'object' && ls.get('notes')) || localStorage.getItem('notes') || '{}'); } catch { return {}; } }
  function noteForShared(id){ return (id && noteStoreShared()[id]) || ''; }
  // One drawn mark for "this copy has a note", the same on every page (owner, Dec 24 2026): a solid sheet with a cut corner
  // and two lines, in the lock's green and at the lock's size, told apart from it by shape. The thin dark edge keeps it
  // readable on any item art. Our own drawing. Nothing is drawn without a note.
  const SHEET = 'M4 2.5h8a1.5 1.5 0 0 1 1.5 1.5v5.6l-3.9 3.9H4A1.5 1.5 0 0 1 2.5 12V4A1.5 1.5 0 0 1 4 2.5z';
  function noteIcon(){
    return '<svg class="noteicon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="' + SHEET + '" fill="rgba(0,0,0,.8)" stroke="rgba(0,0,0,.8)" stroke-width="1.8"/>' +
      '<path d="' + SHEET + 'M4.9 5.2v1.5h6.2V5.2zM4.9 8.3v1.5h3.6V8.3z" fill="currentColor" fill-rule="evenodd"/></svg>';
  }
  function noteMark(id){
    const n = noteForShared(id); if (!n) return '';
    return '<span class="notemark" role="img" title="' + escAttr(n) + '" aria-label="Has a note">' + noteIcon() + '</span>';
  }
  // the marks of a small inventory tile (Characters): the lock, then the note, side by side in one row
  function tileMarks(locked, id){
    const m = (locked ? '<span class="lk">' + lockIcon(true) + '</span>' : '') + noteMark(id);
    return m ? '<span class="tmarks">' + m + '</span>' : '';
  }
  function escAttr(s){ return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
  Object.assign(window, { noteForShared, noteMark, tileMarks });
})();

/* Signed-in account lookup, cached for the browser session per sign-in token: every page used to ask Bungie
   GetMembershipsForCurrentUser on each load, a full round trip before the profile could even start. */
(function(){
  window.myMemberships = async function(bungieFn){
    let tok = '';
    try { tok = ((JSON.parse(localStorage.getItem('auth') || 'null') || {}).token || '').slice(-16); } catch {}
    try { const c = JSON.parse(sessionStorage.getItem('acctMe') || 'null'); if (c && tok && c.tok === tok && c.me) return c.me; } catch {}
    const me = await bungieFn('/User/GetMembershipsForCurrentUser/');
    try { if (tok) sessionStorage.setItem('acctMe', JSON.stringify({ tok, me: { destinyMemberships: me.destinyMemberships || [], primaryMembershipId: me.primaryMembershipId, bungieNetUser: me.bungieNetUser ? { membershipId: me.bungieNetUser.membershipId, uniqueName: me.bungieNetUser.uniqueName, cachedBungieGlobalDisplayName: me.bungieNetUser.cachedBungieGlobalDisplayName, cachedBungieGlobalDisplayNameCode: me.bungieNetUser.cachedBungieGlobalDisplayNameCode } : null } })); } catch {}
    return me;
  };
})();
