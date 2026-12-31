/* One inventory state (05M Phase 1, docs/05m-phase1-plan.md): what the pages DRAW after Bungie accepts a change,
   while its profile answers are still late. Display only. No requests, no DOM.

   view(raw, membershipId)  a copy of a complete profile answer with the accepted changes applied; raw is never touched.
                            An answer older than one already drawn on this page is replaced by that whole answer.
   observe(raw, ...)        what a later answer says about each pending change (core.js reconcileTxns calls it).
   accept(write, info)      a write Bungie accepted (core.js bungieAction). Unknown and refused writes never enter.

   Verification, write holds, Apply Loadouts, in-game loadouts, perk checks and the optimizer read Bungie's answers as
   they are: nothing drawn here feeds them. A pending change lasts at most 3 minutes, then Bungie's answer is drawn.
   Ledger: localStorage invLedger {v, owner, seq, reads, items}, one account, deleted on sign out and account switch.
   An answer says something about a change only if it is newer than every answer seen before the write, and no older
   than the newest seen since (invMint {owner, mint, at}: refusal for 5 minutes, starting point for an hour,
   deleted with the ledger). An older or replayed
   answer can show the very state the write asks for; it proves nothing.
   Local switch: localStorage invModel = '0' draws Bungie's answers exactly as they arrive.

   The evidence part (starting, dropped, noted, evidence, look; docs/05m-verification-evidence.md) is separate from the
   drawing: it reads raw answers only, works with the drawing switched off, and says whether a later answer could prove a
   write. It never releases a write hold. */
(function (root, make){
  if (typeof module !== 'undefined' && module.exports) module.exports = make;
  else root.InvModel = make({
    store: { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => localStorage.setItem(k, v), del: k => { try { localStorage.removeItem(k); } catch {} } },
    owner: () => { try { return localStorage.getItem('acctOwner') || ''; } catch { return ''; } },
    now: () => Date.now(),
    // the copy of the evidence list that all tabs share (core.js, IndexedDB): entries proven or refused leave it too
    forget: (owner, ids, mint) => { if (typeof evForget === 'function') evForget(owner, ids, mint); },
    wipe: () => { if (typeof evWipe === 'function') evWipe(); }
  });
})(typeof window !== 'undefined' ? window : this, function createInvModel(env){
  const KEY = 'invLedger', HIGH_KEY = 'invMint', PENDING_MS = 180000, BASE_MS = 300000, FLOOR_MS = 3600000, STRANGER_MS = 30000;
  const VAULT_BUCKET = 138197802, PM_BUCKET = 215593132;
  const OPS = { TransferItem: 1, EquipItem: 1, SetLockState: 1, PullFromPostmaster: 1 };
  let base = null;             // { owner, raw, mint, at }: the newest complete answer this page has drawn
  let busyCount = 0;
  const settled = new Map();   // key -> a change Bungie has shown, kept while this page may still hold an older answer
  const drawn = new WeakSet(); // answers already drawn once: drawing one again must never go back past a newer one
  const listeners = [];
  const emit = (type, info) => { for (const fn of listeners) try { fn(type, info); } catch (e){ console.warn('inventory', e); } };

  const enabled = () => env.store.get('invModel') !== '0';
  const mintOf = p => Date.parse(p && p.responseMintedTimestamp) || 0;
  const complete = p => !!(p && p.profileInventory && p.profileInventory.data && p.characterInventories && p.characterInventories.data && p.characterEquipment && p.characterEquipment.data);
  const mine = mid => { const o = env.owner(); return !!o && (mid === undefined || String(o).split(':')[1] === String(mid)); };

  /* ---- the ledger ---- */
  const empty = owner => ({ v: 1, owner, seq: 0, reads: [], items: {} });
  function load(){
    const owner = env.owner();
    let l = null; try { l = JSON.parse(env.store.get(KEY) || 'null'); } catch { l = null; }
    return l && l.v === 1 && l.owner === owner && l.items ? l : empty(owner);
  }
  function save(l){
    try { if (Object.keys(l.items).length || l.reads.length) env.store.set(KEY, JSON.stringify(l)); else env.store.del(KEY); } catch { /* full storage: nothing pending is remembered, Bungie's answers are drawn */ }
  }
  // The newest answer any page or tab of this account has seen. It never goes down for an hour: a replay after an idle
  // spell must not lower the next write's starting point (floor). Refusing older answers lasts BASE_MS (high), and
  // after an hour it is forgotten, so a Bungie clock that went back cannot block anything for ever.
  function stored(){
    let h = null; try { h = JSON.parse(env.store.get(HIGH_KEY) || 'null'); } catch { h = null; }
    return h && h.owner === env.owner() && env.now() - h.at < FLOOR_MS ? h : null;
  }
  // invMint also carries the evidence part's list of changes (chg) and its blind time: kept whenever the mint is written
  function rawHigh(){ try { return JSON.parse(env.store.get(HIGH_KEY) || 'null') || {}; } catch { return {}; } }
  // Changes not proven yet that are about to be forgotten (sign out, another account) leave only a time, no ids: until
  // then nothing is proven, because an old answer could show one of them.
  const blindAfter = h => Array.isArray(h.chg) && h.chg.some(c => c && env.now() - c.at < FLOOR_MS) ? env.now() + FLOOR_MS : h.blind > env.now() ? h.blind : 0;
  let blindHere = 0;   // a change could not be saved: nothing is proven for an hour. Saved for other tabs once saving works again
  function putHigh(patch){
    const h = rawHigh(), same = h.owner === env.owner(), blind = Math.max(blindHere > env.now() ? blindHere : 0, same ? (h.blind > env.now() ? h.blind : 0) : blindAfter(h));
    const o = Object.assign({ owner: env.owner(), mint: 0, at: 0 }, same ? h : {}, patch);
    if (!patch.blind){ if (blind) o.blind = blind; else delete o.blind; }
    try { env.store.set(HIGH_KEY, JSON.stringify(o)); return true; } catch { return false; /* the entry's own starting point still holds */ }
  }
  // The list could not be saved (storage is full): the time alone is much smaller and usually fits in the room it leaves,
  // so that the next page knows it too.
  function goBlind(){
    blindHere = env.now() + FLOOR_MS;
    const old = env.store.get(HIGH_KEY), h = rawHigh(), same = h.owner === env.owner();
    env.store.del(HIGH_KEY);
    try { env.store.set(HIGH_KEY, JSON.stringify({ owner: env.owner(), mint: same && h.mint || 0, at: same && h.at || 0, blind: blindHere })); }
    catch { if (old) try { env.store.set(HIGH_KEY, old); } catch {} }
  }
  const floor = () => { const h = stored(); return h ? h.mint : 0; };
  const high = () => { const h = stored(); return h && env.now() - h.at < BASE_MS ? h.mint : 0; };
  function seenAnswer(m){
    if (!m || !env.owner() || m < floor()) return;
    putHigh({ mint: m, at: env.now() });
  }
  // may this answer speak for this change? e.mint is 0 when nothing had been seen to compare with: then none may
  const speaks = (e, m) => !!(m && e.mint && m > e.mint && m >= high());
  const live = (l, now) => Object.values(l.items).filter(e => e.until > now).sort((a, b) => a.seq - b.seq);
  const keep = (l, k, e) => settled.set(k, Object.assign({ owner: l.owner }, e));
  // what to draw: every live entry, plus shown ones the ledger has since dropped
  function drawing(l, now){
    for (const [k, e] of Object.entries(l.items)) if (e.seenMint) keep(l, k, e);
    const extra = [];
    for (const [k, e] of settled){ if (e.owner !== l.owner) settled.delete(k); else if (!l.items[k] || l.items[k].until <= now) extra.push(e); }
    return live(l, now).concat(extra).sort((a, b) => a.at - b.at || a.seq - b.seq);
  }

  /* ---- where each copy is in an answer. Places: 'v', a character id, id + '*' (equipped), 'p:' + id (postmaster) ---- */
  function places(p){
    const at = new Map();
    const add = (list, place, key) => { for (let n = 0; n < (list || []).length; n++){ const x = list[n]; if (x && x.itemInstanceId) at.set(String(x.itemInstanceId), { x, list, n, place: typeof place === 'function' ? place(x) : place, key }); } };
    add(((p.profileInventory || {}).data || {}).items, 'v', null);
    const inv = (p.characterInventories || {}).data || {}, eq = (p.characterEquipment || {}).data || {};
    for (const c in inv) add((inv[c] || {}).items, x => x.bucketHash === PM_BUCKET ? 'p:' + c : c, c);
    for (const c in eq) add((eq[c] || {}).items, c + '*', c);
    return at;
  }
  const charOf = place => place.replace(/^p:/, '').replace(/\*$/, '');
  const union = (...lists) => [...new Set([].concat(...lists).filter(x => x !== undefined && x !== null && x !== ''))];

  /* ---- an accepted write ---- write: { op, body }. info: { owner, hash, bucket (the item's own slot, from its
     definition) }. Returns the entry, or null when the change cannot be drawn (the page then keeps what it has). */
  function accept(write, info){
    info = info || {};
    const op = write && write.op, b = (write && write.body) || {}, id = String(b.itemId || ''), cid = String(b.characterId || '');
    if (!enabled() || !OPS[op] || !id || id === '0' || !env.owner() || (info.owner !== undefined && info.owner !== env.owner())) return null;
    const now = env.now(), l = load();
    const known = base && base.owner === l.owner ? base : null;
    const view0 = known ? places(overlay(known.raw, drawing(l, now), known.mint).out) : new Map();
    const raw = known ? places(known.raw) : new Map();
    const seen = raw.get(id), shown = view0.get(id);
    const hash = info.hash || b.itemReferenceHash || (shown && shown.x.itemHash) || (seen && seen.x.itemHash) || 0;
    const e = { seq: ++l.seq, item: id, hash, at: now, mint: Math.max(known ? known.mint : 0, floor(), +info.mint || 0), until: now + PENDING_MS, seenMint: 0, verified: false };
    if (op === 'SetLockState'){
      const old = l.items[id + '|l'];
      Object.assign(e, { kind: 'lock', value: !!b.state, was: old ? union(old.was, old.value === !!b.state ? [] : [old.value]) : [!b.state] });
      l.items[id + '|l'] = e;
    } else {
      const to = op === 'EquipItem' ? cid + '*' : op === 'TransferItem' && b.transferToVault ? 'v' : cid;
      const from = op === 'EquipItem' ? cid : op === 'PullFromPostmaster' ? 'p:' + cid : b.transferToVault ? cid : 'v';
      const old = l.items[id + '|p'];
      // the slot the item belongs in: where it sits on a character now, else its definition
      const rec = (seen && seen.x) || (shown && shown.x) || (old && old.rec) || null;
      const worn = rec && rec.bucketHash !== VAULT_BUCKET && rec.bucketHash !== PM_BUCKET ? rec.bucketHash : 0;
      const bucket = info.bucket || (old && old.bucket) || worn;
      if (to !== 'v' && !bucket) return null;
      Object.assign(e, { kind: 'place', to, bucket, was: union(old ? old.was.concat(old.to) : [], from, seen && seen.place, shown && shown.place).filter(x => x !== to || (old && old.was.includes(to)) || !!(seen && seen.place === to && shown && shown.place !== to)),
        rec: rec ? Object.assign({}, rec) : { itemHash: hash, itemInstanceId: id, bucketHash: bucket, quantity: 1, state: 0 } });
      if (op === 'EquipItem') equipOthers(l, e, cid, view0);
      l.items[id + '|p'] = e;
    }
    settled.delete(id + (op === 'SetLockState' ? '|l' : '|p'));
    save(l);
    emit('accept', { item: id, kind: e.kind });
    return e;
  }
  // the weapon or armor this equip displaces, plus everything earlier pending equips in the same slot displaced
  function equipOthers(l, e, cid, shownNow){
    let others = [];
    for (const [id, at] of shownNow) if (id !== e.item && at.place === cid + '*' && at.x.bucketHash === e.bucket) others.push(id);
    for (const k in l.items){
      const o = l.items[k];
      if (o.kind !== 'place' || o.item === e.item || o.to !== cid + '*' || o.bucket !== e.bucket) continue;
      others = others.concat(o.item, o.others || []);
      l.items[k] = Object.assign({}, o, { to: cid, was: union(o.was, o.to), others: undefined, seenMint: 0, replaced: true });
      settled.delete(k);
      emit('replaced', { item: o.item, by: e.item });
    }
    e.others = union(others).filter(x => x !== e.item);
  }

  /* ---- evidence: can a later answer prove this write? ----
     Only when the newest answer seen anywhere before it was complete, carried Bungie's time and showed the item in a
     different state ('new'), and no change of this app that such an answer may not contain yet could have put the item
     there. Those changes are remembered for an hour, across tabs and pages, also ones that make no card, until an answer
     proves them. 'repeat': the item was, or may have been, in the wanted state already, so an older answer would look the
     same. 'slot': an in-game loadout was equipped and may have moved it. 'none': nothing to compare with. */
  let seen = null;             // { owner, raw, mint, at (places, built when first needed) }: the newest complete answer seen
  let partMint = 0;            // the newest time on an answer that was not complete
  const kindOf = op => op === 'SetLockState' ? 'l' : 'p';
  // the state a write leaves the item in, and whether a state is what a write asked for
  const leaves = (op, b) => op === 'SetLockState' ? !!b.state : op === 'EquipItem' ? b.characterId + '*' : op === 'TransferItem' && b.transferToVault ? 'v' : String(b.characterId);
  function wanted(op, b, v){
    const cid = String(b.characterId || '');
    if (op === 'SetLockState') return v === !!b.state;
    if (op === 'EquipItem') return v === cid + '*';
    if (op === 'TransferItem' && b.transferToVault) return v === 'v';
    return v === cid || v === cid + '*' || (op === 'PullFromPostmaster' && v === 'v');
  }
  // true / false: a complete answer shows, or positively does not show, what the write asked for. null: it cannot say
  function look(p, op, body, at){
    const b = body || {}, id = String(b.itemId || '');
    if (!OPS[op] || !id || id === '0' || !complete(p)) return null;   // a stack: a quantity proves nothing
    const x = (at || places(p)).get(id); if (!x) return null;
    if (op !== 'SetLockState') return wanted(op, b, x.place);
    return x.x.state === undefined || x.x.state === null ? null : wanted(op, b, !!(x.x.state & 1));
  }
  function changes(){ const h = rawHigh(), now = env.now(); return h.owner === env.owner() && Array.isArray(h.chg) ? h.chg.filter(c => c && now - c.at < FLOOR_MS) : []; }
  const saveChanges = list => list.length > 1000 ? putHigh({ chg: [], blind: env.now() + FLOOR_MS }) : putHigh({ chg: list });
  const newest = () => Math.max(floor(), partMint, seen && seen.owner === env.owner() ? seen.mint : 0);
  // before a write leaves: judged and remembered. Returns { n, ev, mint }, or null for a write that moves or locks nothing
  // shared: the account's list as all tabs have it (core.js, read in the transaction that takes the change's mark). What one
  // tab writes to localStorage reaches another late, so this tab's own list alone could miss a change and call an old answer
  // proof. uid names the entry in both. The result's share is what the database keeps from now on. It also carries the time of
  // the newest answer behind it (one that proved and removed an entry included): a tab that has not seen an answer that new
  // has nothing to compare with, or it would miss the change that entry stood for.
  const entryId = c => c.u || c.n;
  function starting(op, body, shared, uid){
    const b = body || {}, id = String(b.itemId || ''), all = op === 'EquipLoadout', owner = env.owner();
    if (!owner || (!all && (!OPS[op] || !id || id === '0'))) return null;
    const list = changes(), have = new Set(list.map(entryId));
    for (const c of (shared && Array.isArray(shared.list) ? shared.list : [])) if (c && env.now() - c.at < FLOOR_MS && !have.has(entryId(c))) list.push(c);
    const theirs = shared && shared.mint && env.now() - shared.at < FLOOR_MS ? shared.mint : 0;
    const k = kindOf(op), out = { n: list.reduce((n, c) => Math.max(n, c.n + 1), env.now()), ev: 'none', mint: Math.max(newest(), theirs) };
    if (!all && !(Math.max(blindHere, rawHigh().blind || 0, shared && shared.blind || 0) > env.now())){
      if (list.some(c => c.k === k && c.i === id && wanted(op, b, c.v))) out.ev = 'repeat';
      else if (list.some(c => c.k === k && c.i === '*')) out.ev = 'slot';
      else if (seen && seen.owner === owner && seen.mint && seen.mint === out.mint && seen.mint === floor()){
        const was = look(seen.raw, op, b, seen.at || (seen.at = places(seen.raw)));
        out.ev = was === null ? 'none' : was ? 'repeat' : 'new';
      }
    }
    // op and body as sent, so any later answer can be asked about this change
    const c = { n: out.n, i: all ? '*' : id, k, v: all ? '' : leaves(op, b), at: env.now(), ev: out.ev, m: out.mint, op, c: String(b.characterId || ''), t: !!b.transferToVault };
    if (uid) c.u = out.u = uid;
    const next = list.concat(c);
    if (!saveChanges(next)){ out.ev = 'none'; goBlind(); }   // later changes must not count on this one being known
    const blind = Math.max(next.length > 1000 ? env.now() + FLOOR_MS : 0, shared && shared.blind > env.now() ? shared.blind : 0);
    out.share = { list: next.length > 1000 ? [] : next, mint: out.mint, at: theirs && out.mint === theirs ? shared.at : env.now() };
    if (blind) out.share.blind = blind;
    out.owner = owner;
    return out;
  }
  const forget = (owner, ids, mint) => { if (env.forget && ids.length) env.forget(owner, ids, mint || 0); };
  // refused: it changed nothing
  const dropped = t => { if (!t) return; saveChanges(changes().filter(c => entryId(c) !== (t.u || t.n))); forget(t.owner || env.owner(), [t.u || t.n]); };
  // every profile answer of this account, before anything is drawn from it
  function noted(p, membershipId){
    if (!p || p.d2ccView || !mine(membershipId)) return;
    const m = mintOf(p), owner = env.owner(); if (!m) return;
    if (!complete(p)){ partMint = Math.max(partMint, m); return; }
    if (seen && seen.owner === owner && m <= seen.mint) return;
    if (m >= floor()) seen = { owner, raw: p, mint: m, at: null };
    seenAnswer(m);
    const list = changes(); if (!list.length) return;
    let keepers = list;
    const at = places(p);
    for (const c of list) if (c.ev === 'new' && m > c.m && look(p, c.op, { itemId: c.i, characterId: c.c, transferToVault: c.t, state: c.v }, at))
      keepers = keepers.filter(o => !(o.i === c.i && o.k === c.k && o.n <= c.n));   // proven: this answer contains it and what came before
    if (keepers.length !== list.length){ saveChanges(keepers); forget(owner, list.filter(c => !keepers.includes(c)).map(entryId), m); }
  }
  // what could prove this write, with the newest answer seen by now: kept on its card
  const evidence = t => t ? { ev: t.ev, mint: newest() } : { ev: 'none', mint: newest() };

  /* ---- drawing ---- */
  const holds = (e, mint) => !(e.seenMint && mint && mint >= e.seenMint);   // an answer from before Bungie showed it
  // is the slot worn by something this equip knows nothing about?
  const strangerWorn = (e, at) => {
    if (!e.to.endsWith('*') || !(e.others || []).length) return false;
    for (const [id, x] of at) if (x.place === e.to && x.x.bucketHash === e.bucket && id !== e.item && !e.others.includes(id)) return true;
    return false;
  };
  function copyLists(p){
    const out = Object.assign({}, p);
    out.profileInventory = Object.assign({}, p.profileInventory, { data: Object.assign({}, p.profileInventory.data, { items: (p.profileInventory.data.items || []).slice() }) });
    for (const part of ['characterInventories', 'characterEquipment']){
      const data = {};
      for (const c in p[part].data) data[c] = Object.assign({}, p[part].data[c], { items: ((p[part].data[c] || {}).items || []).slice() });
      out[part] = Object.assign({}, p[part], { data });
    }
    return out;
  }
  function listFor(out, place){
    if (place === 'v') return out.profileInventory.data.items;
    const part = place.endsWith('*') ? out.characterEquipment : out.characterInventories, cid = charOf(place);
    if (!part.data[cid]) part.data[cid] = { items: [] };
    return part.data[cid].items;
  }
  function take(out, id){
    const at = places(out).get(id); if (!at) return null;
    at.list.splice(at.n, 1);
    return at.x;
  }
  function put(out, x, place, bucket){
    const y = Object.assign({}, x, { bucketHash: place === 'v' ? VAULT_BUCKET : bucket, d2ccMoved: true });
    listFor(out, place).push(y);
    return y;
  }
  function overlay(p, entries, mint){
    const out = copyLists(p), pending = [];
    for (const e of entries){
      if (!holds(e, mint)) continue;
      const at = places(out), cur = at.get(e.item);
      if (e.kind === 'lock'){
        if (cur && !!(cur.x.state & 1) !== e.value) cur.list[cur.n] = Object.assign({}, cur.x, { state: e.value ? (cur.x.state | 1) : (cur.x.state & ~1), d2ccLock: true });
        continue;
      }
      const place = cur ? cur.place : null, newer = speaks(e, mint);
      if (place && place !== e.to && !e.was.includes(place) && newer) continue;   // somewhere else: changed outside this app
      if (newer && env.now() - e.at >= STRANGER_MS && strangerWorn(e, at)) continue;
      if (place !== e.to){
        const x = cur ? take(out, e.item) : e.rec;
        if (!x) continue;
        if (e.to.endsWith('*')){
          const cid = charOf(e.to), worn = listFor(out, e.to);
          for (let n = worn.length - 1; n >= 0; n--) if (worn[n].bucketHash === e.bucket){ const [old] = worn.splice(n, 1); put(out, old, cid, e.bucket); }
        }
        put(out, x, e.to, e.bucket);
        pending.push(e.item);
      }
    }
    out.d2ccView = true;
    return { out, pending };
  }
  /* membershipId: whose answer this is. Anyone else's (a signed-out name lookup) is returned as it is. */
  function view(p, membershipId){
    if (!enabled() || !complete(p) || !mine(membershipId) || p.d2ccView) return p;
    const now = env.now(), owner = env.owner(), m = mintOf(p);
    if (base && base.owner !== owner) base = null;
    let answer = p;
    if (base && m && base.mint && m < base.mint && (now - base.at < BASE_MS || drawn.has(p))) answer = base.raw;   // whole answers only, never a mixture
    else if (m) base = { owner, raw: p, mint: m, at: now };
    seenAnswer(m);
    drawn.add(p);
    const out = overlay(answer, drawing(load(), now), mintOf(answer)).out;
    if (env.copied) try { env.copied(answer, out); } catch {}
    return out;
  }

  /* ---- what a later read says (the raw answer, whichever page or follow-up made it) ---- */
  function observe(p, membershipId){
    if (!enabled() || !complete(p) || !mine(membershipId) || p.d2ccView) return;
    const m = mintOf(p); if (!m || m < high()) return;   // older than what has been seen: nothing to learn
    seenAnswer(m);
    const now = env.now(), l = load(), at = places(p), changed = [];
    let dirty = false, shownNow = 0;
    const saw = (k, e) => { e.seenMint = m; dirty = true; shownNow++; keep(l, k, e); };
    for (const k of Object.keys(l.items)){
      const e = l.items[k];
      if (e.until <= now || e.seenMint) continue;
      const cur = at.get(e.item);
      if (!speaks(e, m)) continue;   // from before the write, or replayed: neither settles nor drops anything
      if (e.kind === 'lock'){
        // after a round trip (lock, then unlock) the old value proves nothing: keep until it expires
        if (cur && !!(cur.x.state & 1) === e.value && !e.was.includes(e.value)) saw(k, e);
        continue;
      }
      const place = cur ? cur.place : null;
      if (place === e.to){
        if (!e.was.includes(e.to)){
          saw(k, e);
          for (const [ok, o] of displacedBy(l, e)){ const x = at.get(o.item); if (x && x.place === o.to) saw(ok, o); }
        }
        continue;
      }
      // missing is not elsewhere: Bungie can leave an item out for a moment after a move
      if ((place && !e.was.includes(place)) || (now - e.at >= STRANGER_MS && strangerWorn(e, at))){ delete l.items[k]; dirty = true; changed.push({ item: e.item, kind: e.kind, hash: e.hash, verified: e.verified, replaced: !!e.replaced }); }
    }
    if (dirty) save(l);
    for (const c of changed) emit('external', c);
    if (shownNow) emit('shown', {});
  }
  // once an equip is confirmed, whatever it displaced is off the slot: those changes are done too
  const displacedBy = (l, e) => (e.others || []).map(id => [id + '|p', l.items[id + '|p']]).filter(([, o]) => o && o.kind === 'place' && !o.seenMint && o.seq < e.seq);
  // the card was verified by an independent read: no longer waiting, still protected from older answers
  function verified(itemId, op){
    const l = load(), e = l.items[String(itemId) + (op === 'SetLockState' ? '|l' : '|p')];
    if (!e || e.verified || e.until <= env.now()) return false;
    e.verified = true;
    for (const [, o] of displacedBy(l, e)) o.verified = true;
    save(l); emit('verified', { item: e.item, kind: e.kind });
    return true;
  }
  // entries past their 3 minutes go; those Bungie never showed are reported
  function expire(){
    const now = env.now(), l = load(), gone = [];
    let dirty = false;
    for (const k of Object.keys(l.items)){
      const e = l.items[k];
      if (e.until > now) continue;
      delete l.items[k]; dirty = true;
      if (!e.seenMint) gone.push({ item: e.item, kind: e.kind, hash: e.hash, verified: e.verified, replaced: !!e.replaced });
    }
    if (dirty) save(l);
    if (gone.length) emit('expired', gone);
    return gone;
  }
  const nextExpiry = () => { const a = live(load(), env.now()).map(e => e.until); return a.length ? Math.min(...a) : 0; };
  const latest = () => live(load(), env.now()).reduce((n, e) => Math.max(n, e.at), 0);
  // nothing here says anything about an item with an open change, so it is never a cleanup candidate and never moved
  // out of the way by Make room: the item itself and whatever an equip displaced
  function open(itemId){
    const id = String(itemId || '');
    return !!id && enabled() && live(load(), env.now()).some(e => e.item === id || (e.others || []).includes(id));
  }
  function waiting(itemId){
    const id = String(itemId || '');
    return !!id && enabled() && live(load(), env.now()).some(e => e.item === id && !e.verified && !e.seenMint);
  }
  /* Where the app's own accepted moves of the last 3 minutes took one copy: { to, was } ('v' or a character id; was: the
     places it left), or null. Also when a profile answer has shown the move already: that says nothing about the single
     item read the app server checks with. Never a reason to send, only a reason to ask Bungie again (core.js settleItem). */
  function moved(itemId){
    const id = String(itemId || ''); if (!id || id === '0' || !enabled()) return null;
    const e = live(load(), env.now()).filter(x => x.item === id && x.kind === 'place').pop(); if (!e) return null;
    const plain = p => p === 'v' ? 'v' : charOf(p), to = plain(e.to);
    return { to, was: union(e.was.map(plain)).filter(p => p !== to) };
  }
  /* What is pending for one copy, for pages that patch their own records instead of redrawing from an answer:
     { where, equipped } and / or { locked }. An equip's displaced item reads { where, equipped: false }. */
  function pending(itemId){
    const id = String(itemId || ''), out = {};
    if (!id || !enabled()) return out;
    for (const e of live(load(), env.now())){
      if (e.seenMint) continue;   // Bungie has shown it: the answers are right from here
      if (e.item === id && e.kind === 'lock') out.locked = e.value;
      else if (e.item === id && e.kind === 'place'){ out.where = e.to === 'v' ? 'v' : charOf(e.to); out.equipped = e.to.endsWith('*'); }
      else if (e.kind === 'place' && (e.others || []).includes(id)){ out.where = charOf(e.to); out.equipped = false; }
    }
    return out;
  }
  // at most `max` follow-up reads in any 3 minutes for this account, counted across tabs
  function claimRead(max){
    const now = env.now(), l = load();
    l.reads = l.reads.filter(t => now - t < PENDING_MS);
    if (l.reads.length >= max) return false;
    l.reads.push(now); save(l);
    return true;
  }
  function clear(){
    const blind = blindAfter(rawHigh());
    base = null; seen = null; partMint = 0; settled.clear(); env.store.del(KEY); env.store.del(HIGH_KEY); if (env.wipe) env.wipe();
    if (blind) try { env.store.set(HIGH_KEY, JSON.stringify({ owner: '', mint: 0, at: 0, blind })); } catch { blindHere = blind; }
  }
  const count = () => live(load(), env.now()).length;
  // changes neither verified nor shown yet: only these are worth another read
  const unsettled = () => live(load(), env.now()).filter(e => !e.verified && !e.seenMint).length;

  return {
    view, observe, accept, verified, expire, nextExpiry, latest, open, waiting, pending, moved, claimRead, clear, count, unsettled, enabled,
    starting, dropped, noted, evidence, look, blind: goBlind,
    forget: () => { base = null; settled.clear(); },
    on: fn => { listeners.push(fn); },
    busy: d => { busyCount = Math.max(0, busyCount + d); return busyCount; },
    isBusy: () => busyCount > 0,
    env, KEY, PENDING_MS
  };
});
