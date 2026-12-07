/* In-game loadout slots (Task 05G). window.GameLoadouts; tests/gamelo_tests.js require()s it. No DOM, no requests of
   its own: the page hands it Bungie's answers and the one write it may make. See docs/in-game-loadout-management.md.

   Bungie contract (OpenAPI v2.21.9, checked Nov 30 2026; scope MoveEquipDestinyItems, the one the app already uses):
     POST /Destiny2/Actions/Loadouts/UpdateLoadoutIdentifiers/  {loadoutIndex, characterId, membershipType, colorHash, iconHash, nameHash}
     POST /Destiny2/Actions/Loadouts/SnapshotLoadout/           same body: saves what the character has EQUIPPED now
     POST /Destiny2/Actions/Loadouts/EquipLoadout/              {loadoutIndex, characterId, membershipType} (orbit, social space or offline)
     POST /Destiny2/Actions/Loadouts/ClearLoadout/              same body: clears the identifiers and items of the slot
   Read: profile component 206 (CharacterLoadouts): per character an array of slots in slot order (index = loadoutIndex),
   only the unlocked ones (DestinyLoadoutConstantsDefinition.loadoutCountPerCharacter is the maximum). Each slot:
   nameHash, colorHash, iconHash, items [{itemInstanceId, plugItemHashes}] (instance id 0 = nothing in that position).

   Rules: one write per confirmed operation; the review is bound to the account, membership type, character, slot index,
   the slot's fingerprint and what is equipped; it is rebuilt from a fresh read right before the write and nothing is sent
   when it differs. Only the read back counts. A timed out or ambiguous write is never resent. Never: dismantle, lock,
   unlock, purchase, materials, moving gear to make room, clearing or overwriting a slot as a side effect. */
(function (root){
  'use strict';
  const VERSION = 'gamelo-1.0.0';
  const KEY = 'gameLoadouts', HOLD = 'gameLoHold';
  const EMPTY_PLUG = 2166136261;
  const READBACK_WAITS = [0, 1500, 3000];
  const TOKEN_START = 5 * 60e3, REVIEW_MAX = 5 * 60e3;
  const ENDPOINT = { ident: 'UpdateLoadoutIdentifiers', snapshot: 'SnapshotLoadout', equip: 'EquipLoadout', clear: 'ClearLoadout' };
  const OP_WORD = { ident: 'Edit name, icon and color', snapshot: 'Save current gear to slot', equip: 'Equip loadout', clear: 'Clear slot' };
  const STATUS = { verified: 'Verified', partial: 'Partly done', failed: 'Failed', unconfirmed: 'Unconfirmed', stale: 'Changed since review', refused: 'Not sent', blocked: 'Not sent', busy: 'Not sent', done: 'Verified' };
  // equipment buckets an in-game loadout holds that this app reads (subclass, weapons, armor). Others (ghost and
  // cosmetics) are compared when they are present in both, never required.
  const CORE = { 3284755031: 'subclass', 1498876634: 'kinetic', 2465295065: 'energy', 953998645: 'power', 3448274439: 'helmet', 3551918588: 'arms', 14239492: 'chest', 20886954: 'legs', 1585787867: 'class', 1506418338: 'artifact' };
  const LABEL = { subclass: 'Subclass', kinetic: 'Kinetic', energy: 'Energy', power: 'Power', helmet: 'Helmet', arms: 'Arms', chest: 'Chest', legs: 'Legs', class: 'Class item', artifact: 'Artifact' };
  const str = v => v == null ? '' : String(v);
  // same rule as loadouts.js idStr: Bungie sends digits (kept as strings, 64 bit); a number past 2^53 lost its precision
  // and never identifies anything; 0 means nothing in that position
  const idOk = v => v != null && v !== 0 && (typeof v !== 'number' || Number.isSafeInteger(v)) && /^[A-Za-z0-9_-]{1,40}$/.test(str(v).trim()) && str(v).trim() !== '0';

  /* ===================== opt-in (per Destiny account, off by default) =====================
     localStorage gameLoadouts = {v: 1, owners: {"<bnetId>:<membershipId>": 1}}. Separate from applyPerks and
     applyLoadouts; nothing turns it on but the Settings checkbox, and an old or malformed value reads as off. */
  function enabled(storage, owner){
    if (!owner) return false;
    try { const v = JSON.parse(storage.getItem(KEY) || 'null'); return !!(v && v.v === 1 && v.owners && typeof v.owners === 'object' && v.owners[owner] === 1); } catch { return false; }
  }
  function setEnabled(storage, owner, on){
    if (!owner) throw new Error('Sign in first');
    let v; try { v = JSON.parse(storage.getItem(KEY) || 'null'); } catch { v = null; }
    if (!v || v.v !== 1 || !v.owners || typeof v.owners !== 'object') v = { v: 1, owners: {} };
    if (on) v.owners[owner] = 1; else delete v.owners[owner];
    storage.setItem(KEY, JSON.stringify(v));
  }

  /* ===================== manifest: the allowed names, icons and colors =====================
     DestinyLoadoutConstantsDefinition (one entry): loadoutCountPerCharacter and the name / icon / color hashes in index
     order. Without it nothing is editable (the allowed choices are unknown) and locked slots cannot be counted. */
  function constants(table){
    const d = table && typeof table === 'object' ? (table.loadoutCountPerCharacter != null ? table : Object.values(table)[0]) : null;
    if (!d || !Array.isArray(d.loadoutNameHashes)) return { known: false, count: null, names: [], icons: [], colors: [] };
    const u = a => (Array.isArray(a) ? a : []).map(Number).filter(h => Number.isInteger(h) && h > 0);
    return { known: true, count: Number.isInteger(d.loadoutCountPerCharacter) ? d.loadoutCountPerCharacter : null, names: u(d.loadoutNameHashes), icons: u(d.loadoutIconHashes), colors: u(d.loadoutColorHashes) };
  }
  // a requested set of identifiers: every hash must be one of Bungie's choices (never a free text name)
  function identOk(C, id){
    if (!C || !C.known) return { ok: false, why: 'The allowed loadout names, icons and colors could not be read from the manifest' };
    const bad = [];
    if (!C.names.includes(+id.nameHash)) bad.push('name');
    if (!C.icons.includes(+id.iconHash)) bad.push('icon');
    if (!C.colors.includes(+id.colorHash)) bad.push('color');
    return bad.length ? { ok: false, why: 'Not one of Bungie\'s choices: ' + bad.join(', ') } : { ok: true };
  }

  /* ===================== reading component 206 ===================== */
  function readGame(p){
    const d = p && p.characterLoadouts && p.characterLoadouts.data;
    const out = { known: !!(d && typeof d === 'object'), chars: {}, minted: (p && p.responseMintedTimestamp) || null };
    if (!out.known) return out;
    for (const cid in d){
      out.chars[str(cid)] = ((d[cid] || {}).loadouts || []).map((lo, k) => {
        const items = (lo.items || []).map(x => ({ id: idOk(x && x.itemInstanceId) ? str(x.itemInstanceId) : '', plugs: ((x && x.plugItemHashes) || []).map(h => +h || 0) }));
        return { index: k, nameHash: +lo.nameHash || 0, colorHash: +lo.colorHash || 0, iconHash: +lo.iconHash || 0, items, empty: !items.some(x => x.id) };
      });
    }
    return out;
  }
  // everything that identifies a slot's contents: the review is bound to it
  const fingerprint = g => !g ? 'none' : [g.index, g.nameHash, g.colorHash, g.iconHash].concat(g.items.map(x => x.id + ':' + x.plugs.filter(h => h && h !== EMPTY_PLUG).join('.'))).join('|');
  const identOf = g => g ? { nameHash: g.nameHash, iconHash: g.iconHash, colorHash: g.colorHash } : null;
  // the exact sentences shown before Equip, Save, Overwrite and Clear when the slot holds the artifact (or that cannot be ruled out); owner approved wording
  const ART_WORD = {
    equip: 'This slot also includes the artifact. Equipping it may change which artifact perks are selected on this character.',
    snapshot: 'This also saves your current artifact perk selection in the slot.',
    overwrite: 'This replaces the slot\'s saved artifact perk selection with your current one. It cannot be undone in game.',
    clear: 'This also removes the artifact perk selection saved in the slot.',
    plan: 'Your build\'s artifact perks are a plan in this app. The slot saves the artifact perks that are selected in game right now, not the planned ones.',
    unsure: 'Some items in this slot could not be identified in this read, so the app cannot rule out that this also affects your artifact perk selection.',
    unsureRead: 'Not confirmed: this read cannot identify every item in the slot, so it cannot show whether your artifact perk selection changed. Check the artifact in game.',
    unconfirmed: 'Not confirmed: this read cannot show which artifact perks are selected. Check the artifact in game.' };
  // what a character has equipped now (from ApplyLoadout.index: items with charId / equipped / bucket)
  function equippedOf(read, cid){
    const out = {};
    for (const id in (read && read.items) || {}){ const r = read.items[id]; if (r.charId === cid && r.equipped){ out[CORE[r.bucket] || 'b' + r.bucket] = id; } }
    return out;
  }
  const eqFp = eq => Object.keys(eq).sort().map(k => k + '=' + eq[k]).join(',');

  /* One slot as the strip shows it. state: populated, empty, partial (some referenced copies not in the read), missing
     (none of them), locked (not unlocked yet, from the constants count), unknown (no 206). match (only when the read
     has the character's equipment): equipped (everything equipped as saved), plugs (equipped, some sockets differ),
     transfer (some copies are in the vault or on another character), differs, unknown. */
  function slotView(g, ctx){
    ctx = ctx || {};
    const read = ctx.read, cid = str(ctx.cid);
    if (!g) return { state: 'unknown' };
    if (g.empty) return { index: g.index, state: 'empty', items: [], ident: identOf(g), fp: fingerprint(g) };
    const rows = g.items.filter(x => x.id).map(x => {
      const r = read && read.items ? read.items[x.id] : null;
      const slot = r ? CORE[r.bucket] || CORE[(ctx.bucketOf || (() => 0))(r.hash)] || '' : '';
      let where = !read ? 'unknown' : !r ? 'missing' : r.postmaster ? 'postmaster' : r.charId === cid ? (r.equipped ? 'equipped' : 'inventory') : r.vault ? 'vault' : 'other';
      let plugs = 'unknown';
      if (r && r.sockets){ const want = x.plugs.map((h, i) => [h, i]).filter(([h]) => h && h !== EMPTY_PLUG); plugs = want.every(([h, i]) => (r.sockets[i] || {}).h === h) ? 'same' : 'differs'; }
      return { id: x.id, hash: r ? r.hash : 0, slot, where, plugs, want: x.plugs };
    });
    const missing = rows.filter(x => x.where === 'missing').length;
    const state = !read ? 'populated' : missing === rows.length ? 'missing' : missing ? 'partial' : 'populated';
    let match = 'unknown';
    if (read && !read.partial && cid){
      const present = rows.filter(x => x.where !== 'missing');
      if (!present.length) match = 'differs';
      else if (present.some(x => x.where === 'vault' || x.where === 'other' || x.where === 'postmaster')) match = 'transfer';
      else if (present.some(x => x.where !== 'equipped')) match = 'differs';
      else if (present.some(x => x.plugs === 'differs')) match = 'plugs';
      else if (present.some(x => x.plugs === 'unknown')) match = 'equippedNoPlugs';
      else match = 'equipped';   // copies no longer owned are counted apart (missing), never as not equipped
    }
    return { index: g.index, state, items: rows, missing, match, ident: identOf(g), fp: fingerprint(g) };
  }
  // the strip for one character: Bungie's slots, then locked ones up to the manifest count (never guessed without it)
  function strip(game, cid, C, ctx){
    if (!game || !game.known) return { known: false, slots: [] };
    const list = game.chars[str(cid)];
    if (!list) return { known: false, slots: [], why: 'This character is not in Bungie\'s loadout answer' };
    const slots = list.map(g => Object.assign(slotView(g, Object.assign({}, ctx, { cid })), { g }));
    // 05H hotfix: Bungie's answer wins when it lists more slots than the manifest constant (an older constant once gave
    // "20 unlocked of 10"); locked slots are drawn only up to the manifest count and never past what Bungie sent
    const manifestMax = C && C.known && C.count != null ? C.count : null;
    const max = manifestMax != null ? Math.max(manifestMax, list.length) : null;
    if (manifestMax != null) for (let i = slots.length; i < manifestMax; i++) slots.push({ index: i, state: 'locked' });
    return { known: true, slots, unlocked: list.length, max, manifestMax, overManifest: manifestMax != null && list.length > manifestMax };
  }

  /* ===================== review =====================
     op: {kind: ident | snapshot | equip | clear, cid, index, ident?: {nameHash, iconHash, colorHash}, overwrite?: bool,
          expect?: {slot: instanceId} (snapshot of an applied build: these must be equipped), membershipType, owner}
     fresh: {read (ApplyLoadout.index), game (readGame), C (constants)}
     Returns {ok, canRun, issues[], notes[], sig, slot, before, ...}. Nothing here writes. */
  function review(op, fresh){
    const issues = [], notes = [];
    const R = fresh.read, G = fresh.game, C = fresh.C, cid = str(op.cid), k = +op.index;
    const out = { v: VERSION, kind: op.kind, cid, index: k, owner: str(op.owner), membershipType: op.membershipType, issues, notes, ok: false, canRun: false, op: Object.assign({}, op) };
    const fail = why => { issues.push(why); out.sig = sigOf(out); return out; };
    if (!ENDPOINT[op.kind]) return fail('Unknown operation');
    if (!idOk(cid)) return fail('No character');
    if (!Number.isInteger(k) || k < 0) return fail('No slot');
    if (!R || R.partial) return fail('Bungie did not send every inventory on this read: nothing is sent from a partial read');
    if (!R.chars[cid]) return fail('That character is not on this account');
    if (!G || !G.known) return fail('Bungie did not send your in-game loadouts on this read');
    const list = G.chars[cid] || [];
    const g = list[k];
    if (!g) return fail(C && C.known && C.count != null && k < C.count ? 'Slot ' + (k + 1) + ' is not unlocked yet on this character' : 'Slot ' + (k + 1) + ' is not in Bungie\'s answer');
    out.slot = g; out.fp = fingerprint(g); out.before = identOf(g);
    const view = slotView(g, { read: R, cid });
    out.view = view;
    /* 05L release safety (deep scan, owner approved): a slot may carry the artifact. Whether Equip, Save or Clear changes the artifact's perk
       selection is not established, so the warning is shown whenever the slot holds the artifact or that cannot be ruled out (an entry the
       read cannot place), and the read back never reports the artifact's perk selection as verified (see verify). */
    const artIn = view.items.some(x => x.slot === 'artifact');   // positively identified (the read names the entry's bucket as the artifact)
    const artUnsure = !artIn && view.items.some(x => x.where === 'missing' || (x.where !== 'unknown' && !x.slot));   // an item the read cannot place: not called an artifact, only an uncertainty

    const eq = equippedOf(R, cid); out.eqFp = eqFp(eq); out.equipped = eq;
    out.artifact = op.kind === 'snapshot' ? !!eq.artifact || (!g.empty && artIn) : op.kind === 'ident' ? false : artIn;
    out.artUnsure = op.kind !== 'ident' && !out.artifact && (artUnsure && (op.kind !== 'snapshot' || !g.empty));   // the page adds a line to the confirmation
    if (op.kind === 'ident'){
      const want = Object.assign(identOf(g), op.ident || {});
      const v = identOk(C, want); if (!v.ok) return fail(v.why);
      if (want.nameHash === g.nameHash && want.iconHash === g.iconHash && want.colorHash === g.colorHash) return fail('Nothing to change: pick another name, icon or color');
      out.want = want;
      if (g.empty) notes.push('This slot is empty. The game may not keep a name, icon or color on an empty slot; the read back shows what it kept');
      notes.push('Only the name, icon and color change. The gear saved in this slot and your other slots stay as they are');
    } else if (op.kind === 'snapshot'){
      // an empty slot has no valid identifiers yet: Bungie's first choices unless the player picked others
      const base = identOf(g);
      if (C && C.known) for (const [k2, list] of [['nameHash', C.names], ['iconHash', C.icons], ['colorHash', C.colors]]) if (!list.includes(base[k2]) && list.length) base[k2] = list[0];
      const want = Object.assign(base, op.ident || {});
      const v = identOk(C, want); if (!v.ok) return fail(v.why);
      out.want = want;
      if (!g.empty && !op.overwrite) return fail('Slot ' + (k + 1) + ' already holds a loadout. Overwriting it needs its own confirmation');
      if (out.artifact) notes.push(g.empty ? ART_WORD.snapshot : ART_WORD.overwrite); else if (out.artUnsure) notes.push(ART_WORD.unsure);
      if (!g.empty) notes.push('Overwrites what slot ' + (k + 1) + ' holds now (' + view.items.length + ' item' + (view.items.length === 1 ? '' : 's') + '). This cannot be undone in game');
      const core = Object.keys(eq).filter(s => LABEL[s]);
      if (!core.includes('subclass')) issues.push('No subclass is equipped on this character in this read');
      for (const s of ['kinetic', 'energy', 'power', 'helmet', 'arms', 'chest', 'legs', 'class']) if (!eq[s]) notes.push(LABEL[s] + ': nothing equipped (the slot saves what is equipped)');
      if (op.expect){
        // a build applied with 05E: each listed copy must be what is equipped now, or nothing is saved
        for (const [s, id] of Object.entries(op.expect)) if (eq[s] !== str(id)) issues.push((LABEL[s] || s) + ': the build\'s copy is not equipped (the apply did not finish this slot)');
        if (out.artifact) notes.push(ART_WORD.plan);
        notes.push('Weapon perks, mods, subclass setup and cosmetics are saved as they are on the equipped gear now. Fields the app could not apply or read are not guaranteed');
      }
      out.expect = op.expect || null;
    } else if (op.kind === 'equip'){
      if (g.empty) return fail('This slot is empty: nothing to equip');
      if (view.state === 'missing') return fail('None of this loadout\'s gear is in your inventory any more');
      if (view.missing) notes.push(view.missing + ' item' + (view.missing === 1 ? ' is' : 's are') + ' no longer in your inventory; the game equips the rest');
      const away = view.items.filter(x => x.where === 'vault' || x.where === 'other');
      if (away.length) notes.push(away.length + ' item' + (away.length === 1 ? ' is' : 's are') + ' in the vault or on another character. The game may move or skip ' + (away.length === 1 ? 'it' : 'them') + '; Prepare equip moves them first if you want to be sure');
      if (view.items.some(x => x.where === 'postmaster')) notes.push('Something is in the Postmaster: the game cannot equip it from there');
      if (out.artifact) notes.push(ART_WORD.equip); else if (out.artUnsure) notes.push(ART_WORD.unsure);
      if (view.match === 'equipped') notes.push('Everything in this slot already reads as equipped');
      notes.push('Works only in orbit, a social space or offline. Bungie refuses it during most activities');
    } else if (op.kind === 'clear'){
      if (g.empty) return fail('This slot is already empty');
      notes.push('Removes the name, icon, color and the ' + view.items.length + ' saved item' + (view.items.length === 1 ? '' : 's') + ' from slot ' + (k + 1) + '. It cannot be undone in game: restoring means equipping the gear and saving it again');
      if (out.artifact) notes.push(ART_WORD.clear); else if (out.artUnsure) notes.push(ART_WORD.unsure);
      notes.push('Your items stay in your inventory. Nothing is dismantled, and your private builds are not touched');
    }
    if (issues.length) { out.sig = sigOf(out); return out; }
    out.ok = true; out.canRun = true;
    out.sig = sigOf(out);
    return out;
  }
  // the signature binds the review to everything it was built from; a different fresh review means a new confirmation
  function sigOf(r){
    const w = r.want ? [r.want.nameHash, r.want.iconHash, r.want.colorHash].join('.') : '';
    const where = r.view && r.view.items ? r.view.items.map(x => x.id + '@' + x.where + '/' + x.plugs).join(',') : '';
    return [VERSION, r.kind, r.owner, r.membershipType, r.cid, r.index, r.fp || '', r.kind === 'snapshot' || r.kind === 'equip' ? r.eqFp || '' : '', r.kind === 'equip' ? where : '', w,
      r.expect ? Object.keys(r.expect).sort().map(k => k + '=' + r.expect[k]).join(',') : '', r.issues.join(';')].join('|');
  }

  /* ===================== the one request ===================== */
  function request(rv, membershipType){
    if (!rv || !rv.canRun) throw new Error('Not a reviewed operation');
    const base = { loadoutIndex: rv.index, characterId: str(rv.cid), membershipType: +membershipType };
    const path = '/Destiny2/Actions/Loadouts/' + ENDPOINT[rv.kind] + '/';
    if (rv.kind === 'ident' || rv.kind === 'snapshot') return [path, Object.assign(base, { colorHash: rv.want.colorHash, iconHash: rv.want.iconHash, nameHash: rv.want.nameHash })];
    return [path, base];
  }

  /* ===================== read back =====================
     state: verified (what was asked is what Bungie shows), partial (part of it), unchanged (reads as before),
     different (changed, but not as asked, or something else changed too), unknown (no 206 in the read). */
  function verify(rv, after){
    const G = after && after.game, R = after && after.read;
    if (!G || !G.known || !R) return { state: 'unknown', rows: [], why: 'The read back did not include your in-game loadouts' };
    const list = G.chars[rv.cid] || [], g = list[rv.index];
    if (!g) return { state: 'unknown', rows: [], why: 'Slot ' + (rv.index + 1) + ' is not in the read back' };
    const rows = [];
    const others = (rv.othersFp || []).filter((fp, i) => i !== rv.index && list[i] && fingerprint(list[i]) !== fp).length;
    const same = fingerprint(g) === rv.fp;
    const idEq = w => g.nameHash === w.nameHash && g.iconHash === w.iconHash && g.colorHash === w.colorHash;
    let state;
    if (rv.kind === 'ident'){
      const gearSame = g.items.map(x => x.id).join(',') === rv.slot.items.map(x => x.id).join(',');
      rows.push({ what: 'Name, icon and color', ok: idEq(rv.want) });
      rows.push({ what: 'Saved gear unchanged', ok: gearSame });
      state = idEq(rv.want) && gearSame ? 'verified' : same ? 'unchanged' : 'different';
    } else if (rv.kind === 'clear'){
      rows.push({ what: 'Slot empty', ok: g.empty });
      if (rv.artifact) rows.push({ what: 'Artifact perk selection', ok: null, why: ART_WORD.unconfirmed }); else if (rv.artUnsure) rows.push({ what: 'Unidentified items', ok: null, why: ART_WORD.unsureRead });
      state = g.empty ? 'verified' : same ? 'unchanged' : 'different';
    } else if (rv.kind === 'snapshot'){
      const ids = new Set(g.items.filter(x => x.id).map(x => x.id));
      const eq = rv.equipped || {};
      const core = Object.keys(eq).filter(s => LABEL[s] && s !== 'artifact');   // the artifact entry is reported apart (below): its perk selection cannot be read back here
      let got = 0;
      for (const s of core){ const ok = ids.has(eq[s]); if (ok) got++; rows.push({ what: LABEL[s], ok }); }
      const extra = [...ids].filter(id => !Object.values(eq).includes(id)).length;   // saved items that were not equipped (the equipped artifact is one of the equipped ids)
      if (extra) rows.push({ what: extra + ' saved item' + (extra === 1 ? '' : 's') + ' that were not equipped', ok: false });
      rows.push({ what: 'Name, icon and color', ok: idEq(rv.want) });
      if (rv.artifact) rows.push({ what: 'Artifact perk selection', ok: null, why: ART_WORD.unconfirmed }); else if (rv.artUnsure) rows.push({ what: 'Unidentified items', ok: null, why: ART_WORD.unsureRead });
      state = got === core.length && !extra && idEq(rv.want) ? 'verified' : same ? 'unchanged' : got ? 'partial' : 'different';
    } else {   // equip: every item still in the inventory is equipped on this character; plugs compared where read
      const cur = equippedOf(R, rv.cid), eqIds = new Set(Object.values(cur));
      let ok = 0, n = 0, plugBad = 0, plugUnknown = 0;
      for (const x of g.items.filter(x => x.id)){
        const r = R.items[x.id];
        if (!r){ rows.push({ what: 'An item of this loadout', ok: null, why: 'Not in your inventory' }); continue; }
        n++;
        const on = eqIds.has(x.id); if (on) ok++;
        let plugs = 'unknown';
        if (r.sockets){ const want = x.plugs.map((h, i) => [h, i]).filter(([h]) => h && h !== EMPTY_PLUG); plugs = want.every(([h, i]) => (r.sockets[i] || {}).h === h) ? 'same' : 'differs'; }
        if (on && plugs === 'differs') plugBad++;
        if (on && plugs === 'unknown') plugUnknown++;
        rows.push({ what: LABEL[CORE[r.bucket]] || 'Item', id: x.id, hash: r.hash, ok: on, plugs });
      }
      const before = rv.view && rv.view.items ? rv.view.items.filter(x => x.where === 'equipped').length : 0;
      state = n && ok === n && !plugBad ? 'verified' : ok === before && !plugBad ? 'unchanged' : ok ? 'partial' : 'different';
      if (rv.artifact) rows.push({ what: 'Artifact perk selection', ok: null, why: ART_WORD.unconfirmed }); else if (rv.artUnsure) rows.push({ what: 'Unidentified items', ok: null, why: ART_WORD.unsureRead });
      if (state === 'verified' && plugUnknown) rows.push({ what: 'Perks, mods and subclass setup', ok: null, why: 'Not compared (socket data not in the read)' });
      if (plugBad) rows.push({ what: 'Perks, mods or subclass setup', ok: false, why: plugBad + ' item' + (plugBad === 1 ? '' : 's') + ' equipped with other plugs than the loadout saved' });
    }
    if (others) { rows.push({ what: others + ' other slot' + (others === 1 ? '' : 's') + ' changed at the same time', ok: false }); if (state === 'verified') state = 'different'; }
    return { state, rows, slot: g };
  }

  /* ===================== errors ===================== */
  function classify(e){
    const m = String((e && e.message) || e || ''), c = e && e.code;
    if (/timed out/i.test(m)) return { code: 'timeout', why: 'Bungie did not answer in time' };
    if (/Could not download|Failed to fetch|NetworkError/i.test(m)) return { code: 'network', why: 'The connection failed before Bungie answered' };
    if (e && e.ambiguous) return { code: 'network', why: 'The answer from Bungie was lost or unreadable' + (e.http ? ' (HTTP ' + e.http + ')' : '') };
    if (c === 1671 || c === 1634 || /CannotPerformActionAtThisLocation|at this location|in orbit|social space/i.test(m)) return { code: 'context', why: 'Bungie refused: this only works in orbit, a social space or offline' };
    if (c === 1635) return { code: 'context', why: 'Bungie refused: that character is logged in on another device or not available' };
    if ([31, 35, 36, 37, 51, 54, 56, 57, 1672].includes(c) || /thrott|too many|too quickly/i.test(m)) return { code: 'rate', why: 'Bungie is rate limiting: wait a moment, then review again' + (e && e.wait ? ' (asked to wait ' + e.wait + ' s)' : '') };
    if (c === 99 || /auth|token|sign.?in/i.test(m)) return { code: 'auth', why: 'Your sign-in was refused: sign in again' };
    if (c === 1620 || c === 1623) return { code: 'notfound', why: 'Bungie could not find that character or item' };
    return { code: 'bungie', why: 'Bungie refused: ' + m.slice(0, 160) };
  }

  /* ===================== execute =====================
     confirmed: the review the player confirmed. io: { context(): {ok, code, why} (opt-in, sign-in, account, token),
     fresh(): Promise<{read, game, C}> (one profile read), write(path, body): Promise, sleep?, waits?, key, membershipType,
     stage?(phase) }. One write, never resent. */
  const running = new Set();
  async function execute(confirmed, io){
    const rep = { v: VERSION, kind: confirmed && confirmed.kind, code: '', why: '', rows: [], calls: 0, reads: 0, t0: Date.now(), ms: 0 };
    const key = io.key || 'one';
    if (running.has(key)){ rep.code = 'busy'; rep.why = 'Another in-game loadout change is running. Nothing was sent.'; return rep; }
    running.add(key);
    const sleep = io.sleep || (ms => new Promise(r => setTimeout(r, ms)));
    const stage = x => { try { if (io.stage) io.stage(x); } catch {} };
    try {
      if (!confirmed || !confirmed.canRun){ rep.code = 'blocked'; rep.why = 'This operation cannot run. Nothing was sent.'; return rep; }
      if (confirmed.at && Date.now() - confirmed.at > REVIEW_MAX){ rep.code = 'stale'; rep.why = 'This review is over 5 minutes old. Review again. Nothing was sent.'; return rep; }
      const c0 = io.context(); if (!c0.ok){ rep.code = 'refused'; rep.why = c0.why + ' Nothing was sent.'; return rep; }
      stage('checking');
      let fresh;
      try { rep.reads++; fresh = await io.fresh(); } catch (e){ rep.code = 'read'; rep.why = 'Could not read your characters again: ' + ((e && e.message) || e) + '. Nothing was sent.'; return rep; }
      const op = Object.assign({}, confirmed.op);
      const rv = review(op, fresh);
      if (rv.sig !== confirmed.sig){ rep.code = 'stale'; rep.fresh = rv; rep.why = 'Something changed since you reviewed it (the slot, what is equipped, or where the gear is). Nothing was sent. Review the new state and confirm again.'; return rep; }
      if (!rv.canRun){ rep.code = 'blocked'; rep.why = rv.issues.join('; ') + '. Nothing was sent.'; return rep; }
      rv.othersFp = (fresh.game.chars[rv.cid] || []).map(fingerprint);
      const c1 = io.context(); if (!c1.ok){ rep.code = 'refused'; rep.why = c1.why + ' Nothing was sent.'; return rep; }
      const [path, body] = request(rv, io.membershipType);
      rep.request = { endpoint: ENDPOINT[rv.kind], index: rv.index };
      stage('sending');
      let err = null;
      try { rep.calls++; await io.write(path, body); } catch (e){ err = e; }
      const cls = err ? classify(err) : null;
      // a refusal that Bungie answered (not a timeout or a network failure) changed nothing: one read confirms it
      stage('verifying');
      let v = null;
      for (const w of io.waits || READBACK_WAITS){
        if (w) await sleep(w);
        let after = null;
        try { rep.reads++; after = await io.fresh(); } catch { after = null; }
        if (!after) continue;
        v = verify(rv, after);
        if (v.state === 'verified' || v.state === 'different' || v.state === 'partial') break;
        if (cls && cls.code !== 'timeout' && cls.code !== 'network' && v.state === 'unchanged') break;
      }
      rep.rows = v ? v.rows : [];
      rep.after = v ? v.state : 'unknown';
      if (v && v.state === 'verified'){ rep.code = 'verified'; rep.why = err ? 'Bungie reported an error, but the read back shows it done.' : 'Done and confirmed by the read back.'; if (rv.artifact){ rep.artifactUnconfirmed = true; rep.why = 'The slot reads back as asked. The artifact perk selection is Unconfirmed: ' + ART_WORD.unconfirmed; } else if (rv.artUnsure){ rep.unsureUnconfirmed = true; rep.why = 'The slot reads back as asked. Some items could not be identified: ' + ART_WORD.unsureRead; } }   // 05L: never a bare Verified when the artifact part cannot be read back
      else if (!v || v.state === 'unknown'){ rep.code = 'unconfirmed'; rep.why = (cls ? cls.why + '. ' : '') + 'The slot could not be read back. Refresh before doing anything else: nothing is resent.'; }
      else if (v.state === 'partial'){ rep.code = 'partial'; rep.why = (cls ? cls.why + '. ' : '') + 'Only part of it shows in the read back. Check it in game.'; }
      else if (v.state === 'different'){ rep.code = 'unconfirmed'; rep.why = 'The slot changed, but not as asked (or something else changed at the same time). Check it in game: nothing is resent.'; }
      else if (cls && (cls.code === 'timeout' || cls.code === 'network')){ rep.code = 'unconfirmed'; rep.why = cls.why + ' and the slot reads as before. It may still land: refresh before trying again. Nothing is resent.'; }
      else if (cls){ rep.code = 'failed'; rep.why = cls.why + '.'; rep.err = cls.code; }
      else { rep.code = 'unconfirmed'; rep.why = 'Bungie accepted it, but the read back still shows the slot as before. Refresh in a moment: nothing is resent.'; }
      rep.review = rv;
      return rep;
    } finally { running.delete(key); rep.ms = Date.now() - rep.t0; stage('done'); }
  }
  const busy = k => k == null ? running.size > 0 : running.has(k);

  /* ===================== protection hold =====================
     An overwrite or clear that is not verified never releases protection: the copies the slot held stay protected
     (through Loadouts.protectedSet) until a later complete read of that slot settles what happened, or 7 days.
     localStorage gameLoHold = {v: 1, owners: {owner: {holds: [{at, cid, index, fp, ids: []}]}}} (instance ids only). */
  const HOLD_MAX = 7 * 864e5;
  function holdRead(storage){ try { const v = JSON.parse(storage.getItem(HOLD) || 'null'); if (v && v.v === 1 && v.owners && typeof v.owners === 'object') return v; } catch {} return { v: 1, owners: {} }; }
  function hold(storage, owner, h){
    if (!owner || !h || !(h.ids || []).length) return;
    const v = holdRead(storage), mine = v.owners[owner] = v.owners[owner] || { holds: [] };
    mine.holds = mine.holds.filter(x => !(x.cid === str(h.cid) && x.index === h.index)).concat({ at: Date.now(), cid: str(h.cid), index: h.index, fp: h.fp || '', ids: h.ids.map(str).slice(0, 20) }).slice(-20);
    storage.setItem(HOLD, JSON.stringify(v));
  }
  function held(storage, owner, now){
    if (!owner) return new Set();
    now = now || Date.now();
    const mine = holdRead(storage).owners[owner];
    return new Set(((mine && mine.holds) || []).filter(x => now - x.at < HOLD_MAX).flatMap(x => x.ids));
  }
  // a complete read of the slot settles it: whatever it shows now is the truth (component 206 protects what it holds)
  function settle(storage, owner, game){
    if (!owner || !game || !game.known) return 0;
    const v = holdRead(storage), mine = v.owners[owner]; if (!mine) return 0;
    const before = mine.holds.length;
    mine.holds = mine.holds.filter(x => Date.now() - x.at < HOLD_MAX && !(game.chars[x.cid] && game.chars[x.cid][x.index]));
    if (!mine.holds.length) delete v.owners[owner];
    if (before !== (mine.holds || []).length || !mine.holds.length) storage.setItem(HOLD, JSON.stringify(v));
    return before - ((v.owners[owner] || { holds: [] }).holds.length);
  }

  /* Prepare equip (transfer only): the slot's copies that are in the vault or on another character, as ApplyLoadout
     targets with equip false, so the 05E planner and executor move exactly those copies to this character and nothing
     else: no equip, no socket change, no Postmaster pull, no substitute copy, nothing moved to make room (the planner
     blocks a full slot and leaves a copy equipped elsewhere to you). Subclasses never move between characters. */
  function prepareTargets(view){
    const want = [], left = [];
    for (const x of (view && view.items) || []){
      if (x.where === 'vault' || x.where === 'other'){ if (x.slot === 'subclass') left.push({ slot: 'subclass', hash: x.hash, why: 'Subclasses cannot move between characters' }); else want.push({ slot: x.slot || 'unplaced', id: x.id, hash: x.hash, equip: false, plugs: null, sockets: null }); }
      else if (x.where === 'postmaster') left.push({ slot: x.slot || 'unplaced', hash: x.hash, why: 'In the Postmaster: pull it yourself first' });
      else if (x.where === 'missing') left.push({ slot: 'unplaced', hash: 0, why: 'No longer in your inventory (nothing else is used in its place)' });
    }
    return { want, left };
  }

  // a sanitized summary for loApplyLog and Operations: no ids, no tokens, no loadout content
  function summary(rep, o){
    o = o || {};
    return { at: Date.now(), build: ('In-game slot ' + ((rep.review && rep.review.index != null ? rep.review.index : o.index) + 1) + ': ' + (OP_WORD[rep.kind] || rep.kind)).slice(0, 80), cls: o.cls != null ? o.cls : null,
      code: rep.code, why: String(rep.why || '').slice(0, 300), restore: false,
      counts: { applied: rep.code === 'verified' ? 1 : 0, unchanged: 0, failed: rep.code === 'failed' ? 1 : 0, blocked: 0, manual: 0, unconfirmed: rep.code === 'unconfirmed' || rep.code === 'partial' ? 1 : 0, skipped: rep.calls ? 0 : 1 },
      rows: (rep.rows || []).slice(0, 20).map(r => ({ k: rep.kind, slot: '', name: String(r.what || '').slice(0, 60), r: r.ok ? 'applied' : r.ok === false ? 'failed' : 'skip', w: String(r.why || '').slice(0, 160) })) };
  }

  const api = { VERSION, KEY, HOLD, EMPTY_PLUG, READBACK_WAITS, TOKEN_START, REVIEW_MAX, ENDPOINT, OP_WORD, STATUS, CORE, LABEL, ART_WORD,
    enabled, setEnabled, prepareTargets, constants, identOk, readGame, fingerprint, identOf, equippedOf, slotView, strip, review, sigOf, request, verify, classify, execute, busy,
    hold, held, settle, summary };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.GameLoadouts = api;
})(typeof window !== 'undefined' ? window : globalThis);
