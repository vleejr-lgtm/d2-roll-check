/* Safe Apply Loadouts (Task 05E). window.ApplyLoadout; tests/applylo_tests.js require()s it. No DOM, no requests of its
   own: the page hands it Bungie's answers and the calls it may make. See docs/apply-loadouts.md.

   1. targets(): what a saved build, a resolved template or an optimizer result asks for, as exact owned instances.
   2. plan(): one ordered list of steps from a fresh profile read: transfers (vault or character to the target
      character), equips, weapon perks (applyplan.js rules), armor mods (zero material cost, owned, energy checked),
      and every manual, blocked, unchanged or skipped part with its reason. Unspecified slots are never touched.
   3. execute(): rebuilds the plan from a fresh read right before the first write and refuses when it differs from the
      confirmed one, then sends one change at a time (min 500 ms between starts), reads the item back after each one
      and trusts only the read back. Stops on the first failure, unconfirmed result, unexpected change, cancel,
      account switch, opt-in off or short sign-in. A timed out write is never resent.
   4. restorePlan(): a new plan (reviewed and confirmed again) that puts back what was changed, only where the item
      still shows what the app set. No transactional rollback.

   Endpoints: TransferItem, EquipItem, InsertSocketPlugFree (scope MoveEquipDestinyItems; no Advanced Write Action).
   Never: PullFromPostmaster, EquipItems (bulk), InsertSocketPlug (AWA), Loadouts/* (in-game slots, 05G), locks,
   dismantle, purchase, upgrade, masterwork, crafting or anything with a material cost. Never moves other gear to make room. */
(function (root){
  'use strict';
  const VERSION = 'applylo-1.0.0';
  const AP = () => root.ApplyPlan || (typeof require === 'function' ? require('./applyplan.js') : null);
  const MR = () => root.ModRules || (typeof require === 'function' ? require('./modrules.js') : null);
  const VAULT = 138197802, PM = 215593132, SUBCLASS = 3284755031;
  const WEAPON = ['kinetic', 'energy', 'power'], ARMOR = ['helmet', 'arms', 'chest', 'legs', 'class'];
  const ORDER = ['subclass', 'kinetic', 'energy', 'power', 'helmet', 'arms', 'chest', 'legs', 'class', 'ghost'];
  const LABEL = { subclass: 'Subclass', kinetic: 'Kinetic', energy: 'Energy', power: 'Power', helmet: 'Helmet', arms: 'Arms', chest: 'Chest', legs: 'Legs', class: 'Class item', ghost: 'Ghost' };
  const CLASS = { 0: 'Titan', 1: 'Hunter', 2: 'Warlock', 3: 'Any class' };
  const MIN_SPACING = 500;                // item actions: space the starts, never a fixed sleep
  const READBACK_WAITS = [0, 1200, 2500]; // a read right after a change can come from a cache
  const TOKEN_START = 5 * 60e3, TOKEN_STEP = 90e3;
  const EMPTY_HASH = 2166136261;
  const KEY = 'applyLoadouts';
  const STATUS = { apply: 'Will change', unchanged: 'Already done', blocked: 'Blocked', manual: 'Manual', skip: 'Skipped',
    applied: 'Applied', failed: 'Failed', unconfirmed: 'Unconfirmed', nottried: 'Not tried', cancelled: 'Cancelled' };
  const READY = { ready: 'Ready', needs: 'Needs changes', theoretical: 'Theoretical', unsupported: 'Unsupported' };

  /* ===================== opt-in (per account, off by default) =====================
     localStorage applyLoadouts = {v: 1, owners: {"<bnetId>:<membershipId>": 1}}. Nothing else turns it on: not
     applyPerks, not an old value, not a missing owner. Only the Settings checkbox writes it. */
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

  /* ===================== Bungie data ===================== */
  const str = v => v == null ? '' : String(v);
  // one item from the profile read (components 102, 201, 205, 300, 305, 310): where it is, sockets, plugs, energy
  function index(p){
    const out = { items: {}, chars: {}, counts: {}, vault: 0, plugsKnown: !!(p && p.itemComponents && p.itemComponents.reusablePlugs), socketsKnown: !!(p && p.itemComponents && p.itemComponents.sockets),
      owned: null, minted: (p && p.responseMintedTimestamp) || null, partial: !(p && p.profileInventory && p.profileInventory.data && p.characterInventories && p.characterInventories.data && p.characterEquipment && p.characterEquipment.data) };
    const ic = (p && p.itemComponents) || {}, inst = (ic.instances || {}).data || {}, sk = (ic.sockets || {}).data || {}, rp = (ic.reusablePlugs || {}).data || {};
    for (const cid in ((p && p.characters && p.characters.data) || {})){ const c = p.characters.data[cid]; out.chars[str(cid)] = { id: str(cid), cls: c.classType }; }
    const add = (it, cid, eq) => {
      if (+it.bucketHash === 1506418338) (out.artifactHashes = out.artifactHashes || new Set()).add(+it.itemHash);   // the artifact bucket, instanced or not: which artifacts this account holds (Studio eligibility)
      if (!cid && it.bucketHash === VAULT) out.vault++;
      if (cid && !eq) (out.counts[cid] = out.counts[cid] || {})[it.bucketHash] = ((out.counts[cid] || {})[it.bucketHash] || 0) + 1;
      if (!it.itemInstanceId) return;
      const id = str(it.itemInstanceId), ins = inst[id] || {};
      out.items[id] = { id, hash: +it.itemHash, charId: cid || '', equipped: !!eq, postmaster: it.bucketHash === PM, vault: !cid, bucket: +it.bucketHash,
        sockets: sk[id] ? (sk[id].sockets || []).map(s => ({ h: +(s && s.plugHash) || 0, enabled: !s || s.isEnabled !== false })) : null,
        reusable: rp[id] ? Object.fromEntries(Object.entries(rp[id].plugs || {}).map(([k, a]) => [k, a.map(x => ({ h: +x.plugItemHash, canInsert: x.canInsert !== false, enabled: x.enabled !== false }))])) : {},
        energyCap: ins.energy && Number.isInteger(ins.energy.energyCapacity) ? ins.energy.energyCapacity : null, energyUsed: ins.energy && Number.isInteger(ins.energy.energyUsed) ? ins.energy.energyUsed : null, canEquip: ins.canEquip !== false };
    };
    for (const it of (((p || {}).profileInventory || {}).data || {}).items || []) add(it, '', false);
    for (const cid in (((p || {}).characterInventories || {}).data || {})) for (const it of p.characterInventories.data[cid].items || []) add(it, str(cid), false);
    for (const cid in (((p || {}).characterEquipment || {}).data || {})) for (const it of p.characterEquipment.data[cid].items || []) add(it, str(cid), true);
    // owned plugs (armor mods): profile and character plug sets (component 305), usable entries only
    const sets = [];
    if (p && p.profilePlugSets && p.profilePlugSets.data) sets.push(p.profilePlugSets.data.plugs || {});
    if (p && p.characterPlugSets && p.characterPlugSets.data) for (const cid in p.characterPlugSets.data) sets.push(p.characterPlugSets.data[cid].plugs || {});
    if (sets.length){ out.owned = new Set(); for (const s of sets) for (const k in s) for (const x of s[k] || []) if (x.canInsert !== false && x.enabled !== false) out.owned.add(+x.plugItemHash); }
    return out;
  }
  // one item from GET .../Item/{id}/?components=300,305,307,310 (the read back after each change)
  function itemFrom(resp, id){
    const r = resp || {}, d = (r.item && r.item.data) || {}, sk = r.sockets && r.sockets.data, rp = r.reusablePlugs && r.reusablePlugs.data;
    if (!d.itemHash) return null;
    return { id: str(d.itemInstanceId || id), hash: +d.itemHash, charId: r.characterId ? str(r.characterId) : '', vault: d.location === 2, postmaster: d.location === 4 || d.bucketHash === PM,
      equipped: !!((d.transferStatus || 0) & 1), bucket: +d.bucketHash || 0,
      sockets: sk ? (sk.sockets || []).map(s => ({ h: +(s && s.plugHash) || 0, enabled: !s || s.isEnabled !== false })) : null,
      reusable: rp ? Object.fromEntries(Object.entries(rp.plugs || {}).map(([k, a]) => [k, a.map(x => ({ h: +x.plugItemHash, canInsert: x.canInsert !== false, enabled: x.enabled !== false }))])) : {} };
  }

  /* ===================== what the build asks for =====================
     Every entry is one exact owned instance: {slot, id, hash, equip, plugs: [{socket, hash}] | null, sockets: [hash] | null}.
     Owned builds: res exact references only. Templates: only the copies chosen in the preview (choices {itemIndex: id}),
     never guessed. Optimizer results: the result's pieces plus the planned mods. Anything else is listed in `left`. */
  function targets(src, o){
    o = o || {};
    const want = [], left = [];
    const items = (src && src.items) || [];
    const push = (x, id, plugs, sockets) => want.push({ slot: x.slot, id: str(id), hash: +x.hash, equip: x.equip !== false, plugs: plugs || null, sockets: sockets || null });
    if (o.kind === 'result'){
      for (const x of items) push(x, x.id, (o.mods || []).filter(m => m.slot === x.slot).map(m => ({ socket: null, hash: +m.hash, general: true })), null);
      for (const x of (o.extra || [])) push(x, x.id, null, x.sockets);
    } else if (src && src.form === 'template'){
      items.forEach((x, i) => {
        const id = (o.choices || {})[i];
        if (id) push(x, id, x.plugs, null); else left.push({ slot: x.slot, hash: x.hash, why: 'No copy chosen (the app never picks one for you)' });
      });
    } else {
      for (const x of items){
        if (x.slot === 'unplaced'){ left.push({ slot: x.slot, hash: x.hash, why: 'Unknown slot' }); continue; }
        if (x.res === 'exact' && x.id) push(x, x.id, x.plugs, x.sockets);
        else left.push({ slot: x.slot, hash: x.hash, why: x.res === 'missing' ? 'Not in your inventory any more' : 'Not one exact copy (' + (x.res || 'definition') + '): resolve it in the editor first' });
      }
    }
    if (src && src.subclass && src.subclass.hash && o.kind !== 'result'){
      const id = src.form === 'template' ? (o.choices || {}).subclass : src.subclass.id;
      if (id) want.push({ slot: 'subclass', id: str(id), hash: +src.subclass.hash, equip: true, plugs: null, sockets: null, sub: src.subclass });
      else left.push({ slot: 'subclass', hash: src.subclass.hash, why: 'No subclass copy chosen' });
    } else if (o.kind === 'result' && o.subclass && o.subclass.id) want.push({ slot: 'subclass', id: str(o.subclass.id), hash: +o.subclass.hash, equip: true, plugs: null, sockets: null, sub: o.subclass });
    return { want, left };
  }

  /* ===================== plan ===================== */
  /* in: { target (character id), cls (build class, 3 = any), want (targets().want), left, read (index()), defs: {hash: full
     item definition} (items and plugs), caps: {bucketHash: itemCount}, vaultCap, perksOn (applyPerks), statCheck?: {ok, why},
     theoretical?: why, owner } */
  function plan(inp){
    const R = inp.read, defs = inp.defs || {}, target = str(inp.target), ch = R.chars[target];
    const steps = [], issues = [];
    const nm = h => ((defs[h] || {}).displayProperties || {}).name || '';
    const add = s => { s.n = steps.length; s.status = s.status || 'apply'; s.cost = 0; steps.push(s); return s; };
    if (!ch) return finish({ steps, issues: ['Pick a character'], unsupported: 'No target character' });
    if (inp.cls != null && inp.cls !== 3 && inp.cls !== ch.cls) return finish({ steps, issues: ['This is a ' + CLASS[inp.cls] + ' build; pick a ' + CLASS[inp.cls]], unsupported: 'Wrong class for this character' });
    if (R.partial) return finish({ steps, issues: ['Bungie did not send every inventory: nothing can be planned from a partial read'], unsupported: 'Partial read' });
    const room = {}; for (const b in (inp.caps || {})) room[b] = (inp.caps[b] || 0) - 1 - (((R.counts[target] || {})[b]) || 0);   // itemCount includes the equipped one
    let vaultFree = inp.vaultCap ? inp.vaultCap - R.vault : null;
    const finalEq = {};   // slot -> item id that will be equipped on the target
    for (const id in R.items){ const r = R.items[id]; if (r.charId === target && r.equipped){ const sl = slotOfBucket(r.bucket); if (sl) finalEq[sl] = id; } }
    const want = (inp.want || []).slice().sort((a, b) => ORDER.indexOf(a.slot) - ORDER.indexOf(b.slot));
    const seen = new Set();
    for (const t of want){
      const r = R.items[t.id], name = (r && nm(r.hash)) || nm(t.hash) || LABEL[t.slot] || 'Item';
      const base = { slot: t.slot, id: t.id, hash: t.hash, name };
      if (seen.has(t.id)){ add(Object.assign(base, { kind: 'manual', status: 'blocked', why: 'The same copy is listed twice' })); continue; }
      seen.add(t.id);
      if (!r){ add(Object.assign(base, { kind: 'item', status: 'blocked', code: 'missing', why: 'Not in this read (dismantled, or Bungie did not send it). Nothing else is used in its place' })); continue; }
      if (r.hash !== +t.hash){ add(Object.assign(base, { kind: 'item', status: 'blocked', code: 'mismatch', why: 'Bungie shows a different item for this id' })); continue; }
      const d = defs[r.hash] || {}, dc = d.classType != null ? d.classType : 3;
      if (dc !== 3 && dc !== ch.cls){ add(Object.assign(base, { kind: 'item', status: 'blocked', code: 'class', why: CLASS[dc] + ' gear cannot go on a ' + CLASS[ch.cls] })); continue; }
      if (r.postmaster){ add(Object.assign(base, { kind: 'item', status: 'manual', code: 'postmaster', why: 'In the Postmaster: pull it yourself first (the app never pulls from the Postmaster here)' })); continue; }
      const deps = [];
      if (r.charId !== target){
        if (t.slot === 'subclass'){ add(Object.assign(base, { kind: 'item', status: 'blocked', code: 'subclass', why: 'Subclasses cannot move between characters' })); continue; }
        if (r.equipped){ add(Object.assign(base, { kind: 'item', status: 'manual', code: 'donor', from: r.charId, why: 'Equipped on your ' + CLASS[(R.chars[r.charId] || {}).cls] + '. Equip something else there first; the app never unequips or swaps gear on another character' })); continue; }
        const b = (d.inventory || {}).bucketTypeHash || r.bucket;   // a vault copy reports the vault bucket: its slot is the definition's
        if (room[b] == null){ add(Object.assign(base, { kind: 'item', status: 'blocked', code: 'room', why: 'The size of this slot could not be read, so the app does not move it' })); continue; }
        if (room[b] <= 0){ add(Object.assign(base, { kind: 'item', status: 'blocked', code: 'room', why: 'No room in this slot on the ' + CLASS[ch.cls] + ' (the app never moves other gear to make room)' })); continue; }
        if (r.charId){
          if (vaultFree == null || vaultFree <= 0){ add(Object.assign(base, { kind: 'item', status: 'blocked', code: 'vault', why: vaultFree == null ? 'The vault size could not be read: moving between characters goes through it' : 'The vault is full: moving between characters goes through it' })); continue; }
          deps.push(add(Object.assign({}, base, { kind: 'vault', from: r.charId, why: 'From your ' + CLASS[(R.chars[r.charId] || {}).cls] + ' to the vault (on the way)' })).n);
        }
        deps.push(add(Object.assign({}, base, { kind: 'pull', from: '', to: target, deps: deps.slice(), why: 'From the vault to your ' + CLASS[ch.cls] })).n);
        room[b]--;
      }
      if (t.equip){
        if (r.charId === target && r.equipped) add(Object.assign({}, base, { kind: 'equip', status: 'unchanged', why: 'Already equipped' }));
        else {
          const prev = finalEq[t.slot];
          add(Object.assign({}, base, { kind: 'equip', deps: deps.slice(), exotic: (d.inventory || {}).tierType === 6, replaces: prev || '', why: prev ? 'Replaces ' + (nm((R.items[prev] || {}).hash) || 'the equipped item') + ' (it stays in your inventory)' : 'Equip' }));
        }
        finalEq[t.slot] = t.id;
      } else if (r.charId === target) add(Object.assign({}, base, { kind: 'carry', status: 'unchanged', why: 'Already on this character' }));
      if (t.slot === 'subclass') subSteps(t, r, base, deps);
      else if (WEAPON.includes(t.slot)) perkSteps(t, r, base, deps);
      else if (ARMOR.includes(t.slot)) modSteps(t, r, base, deps);
    }
    for (const l of (inp.left || [])) add({ slot: l.slot, hash: l.hash, name: nm(l.hash) || LABEL[l.slot] || 'Item', kind: 'item', status: 'blocked', code: 'unresolved', why: l.why });
    // a step whose dependency is blocked cannot run (deps always point to earlier steps: one pass in order)
    const depCheck = () => { for (const s of steps) if (s.status === 'apply' && (s.deps || []).some(n => steps[n].status !== 'apply' && steps[n].status !== 'unchanged')){ s.status = 'blocked'; s.code = 'dep'; s.why = 'Needs step ' + (s.deps.find(n => steps[n].status !== 'apply' && steps[n].status !== 'unchanged') + 1) + ', which cannot run'; } };
    depCheck();
    // exotics: one weapon and one armor piece, counted on what will really be equipped (equips that cannot run leave
    // the current item in place). An equip that would make two is blocked, never worked around.
    const nowEq = {}; for (const id in R.items){ const r = R.items[id]; if (r.charId === target && r.equipped){ const sl = slotOfBucket(r.bucket); if (sl) nowEq[sl] = id; } }
    for (let pass = 0; pass < 3; pass++){
      const fin = Object.assign({}, nowEq); for (const s of steps) if (s.kind === 'equip' && s.status === 'apply') fin[s.slot] = s.id;
      let changed = false;
      for (const grp of [WEAPON, ARMOR]){
        const ex = grp.filter(sl => fin[sl] && isExotic(R.items[fin[sl]], defs));
        if (ex.length < 2) continue;
        const keep = ex.filter(sl => !steps.some(s => s.kind === 'equip' && s.status === 'apply' && s.id === fin[sl]));
        for (const s of steps) if (s.kind === 'equip' && s.status === 'apply' && s.exotic && grp.includes(s.slot)){ changed = true; s.status = 'blocked'; s.code = 'exotic'; s.why = 'Two exotics: ' + keep.map(sl => nm(R.items[fin[sl]].hash) || LABEL[sl]).concat(s.name).join(' and ') + '. Add a non exotic ' + keep.map(sl => LABEL[sl]).join(' / ') + ' to the build, or change it in game'; }
      }
      if (!changed) break;
      depCheck();
    }
    if (inp.statCheck && !inp.statCheck.ok) issues.push(inp.statCheck.why);
    return finish({ steps, issues, theoretical: inp.theoretical, statBlock: inp.statCheck && !inp.statCheck.ok });

    function subSteps(t, r, base, deps){
      const sub = t.sub; if (!sub) return;
      const cur = new Set((r.sockets || []).map(s => s.h));
      const wantH = [sub.super, sub.abilities && sub.abilities.classAbility, sub.abilities && sub.abilities.movement, sub.abilities && sub.abilities.melee, sub.abilities && sub.abilities.grenade].concat(sub.aspects || [], sub.fragments || []).filter(Boolean);
      const miss = wantH.filter(h => !cur.has(+h));
      if (!r.sockets){ add(Object.assign({}, base, { kind: 'subplug', status: 'manual', why: 'Bungie did not send the subclass sockets: check abilities, aspects and fragments in game' })); return; }
      if (miss.length) add(Object.assign({}, base, { kind: 'subplug', status: 'manual', code: 'subclass', list: miss.map(h => nm(h) || 'Unknown plug'), why: 'Set in game: ' + miss.map(h => nm(h) || 'plug ' + h).join(', ') + ' (subclass changes are not sent by the app in this version)' }));
      else if (wantH.length) add(Object.assign({}, base, { kind: 'subplug', status: 'unchanged', why: 'Abilities, aspects and fragments already match' }));
    }
    function perkSteps(t, r, base, deps){
      const A = AP(), d = defs[r.hash];
      if (!r.sockets || !R.plugsKnown){ if (t.plugs || t.sockets) add(Object.assign({}, base, { kind: 'perk', status: 'manual', why: 'Bungie did not send this copy\'s perks' })); return; }
      const live = { id: r.id, hash: r.hash, charId: r.charId, sockets: r.sockets, reusable: r.reusable, hasSockets: true, hasPlugs: true };
      const cols = A.columns(d, defs, live), perkIdx = cols.map(c => c.socketIndex), labels = Object.fromEntries(cols.map(c => [c.socketIndex, c.label]));
      let want = [];
      if (t.plugs) want = t.plugs.filter(p => A.plugCheck(defs[p.hash]).ok || A.plugCheck(defs[p.hash]).code === 'paid').filter(p => p.socket == null || perkIdx.includes(p.socket)).map(p => ({ key: A.norm(nm(p.hash)), plugHash: p.hash, socketIndex: p.socket, name: nm(p.hash) }));
      else if (t.sockets) want = perkIdx.filter(i => t.sockets[i]).map(i => ({ key: A.norm(nm(t.sockets[i])), plugHash: t.sockets[i], socketIndex: i, name: nm(t.sockets[i]) }));
      want = want.filter(w => w.key);
      if (!want.length) return;
      const p = A.build(live, want, { defs, perkSockets: perkIdx, labels });
      for (const s of p.steps){
        const st = s.status === 'apply' ? (inp.perksOn ? 'apply' : 'blocked') : s.status === 'unchanged' ? 'unchanged' : 'manual';
        add(Object.assign({}, base, { kind: 'perk', status: st, socket: s.socketIndex, column: s.column, fromH: s.from.h, toH: s.to.h, fromN: s.from.name, toN: s.to.name || s.want, deps: deps.slice(),
          code: st === 'blocked' ? 'perksoff' : s.code, why: st === 'blocked' ? 'Weapon perk changes are off' : st === 'unchanged' ? 'Already selected' : st === 'manual' ? s.why : s.column + ': ' + (s.from.name || 'empty') + ' to ' + (s.to.name || s.want) }));
      }
    }
    function modSteps(t, r, base, deps){
      const wantPlugs = t.plugs ? t.plugs.slice() : t.sockets ? t.sockets.map((h, i) => ({ socket: i, hash: h })).filter(p => p.hash) : [];
      if (!wantPlugs.length) return;
      if (!r.sockets){ add(Object.assign({}, base, { kind: 'mod', status: 'manual', why: 'Bungie did not send this piece\'s sockets' })); return; }
      // one projection for Apply, the optimizer's result check and the Studio's placement view (Task 05H hotfix)
      const P = modProjection(r, wantPlugs, defs, { nm, owned: R.owned });
      for (const d of P.decisions) add(Object.assign({}, base, d));
      for (const c of P.changes) add(Object.assign({}, base, { kind: 'mod', status: P.bad ? 'manual' : 'apply', code: P.bad ? 'energy' : '', socket: c.socket, fromH: c.from, fromN: nm(c.from) || 'Empty', toH: c.to, toN: nm(c.to), deps: deps.slice(),
        why: P.bad ? P.bad : (nm(c.from) && !isEmptyPlug(c.from, defs) ? nm(c.from) + ' to ' : 'Insert ') + nm(c.to) + ' (energy ' + (P.used) + ' to ' + P.total + ' of ' + P.cap + ')' }));
    }
    function finish(o){
      const st = o.steps;
      // order: transfers to the vault, pulls, equips (subclass, then non exotics, then exotics), perks, mods
      const rank = s => ({ vault: 0, pull: 1, equip: 2, perk: 3, mod: 4 }[s.kind] != null ? { vault: 0, pull: 1, equip: 2, perk: 3, mod: 4 }[s.kind] : 9) * 100 + (s.kind === 'equip' ? (s.slot === 'subclass' ? 0 : s.exotic ? 2 : 1) * 10 : 0) + ORDER.indexOf(s.slot) / 100;
      const run = st.filter(s => s.status === 'apply').sort((a, b) => rank(a) - rank(b) || a.n - b.n);
      const n = k => st.filter(s => s.status === k).length;
      const counts = { apply: run.length, unchanged: n('unchanged'), blocked: n('blocked'), manual: n('manual'), skip: n('skip') };
      const theo = o.theoretical || (st.some(s => s.code === 'missing' || s.code === 'unresolved') ? 'Some gear of the build is not owned or not chosen' : '');
      const readiness = o.unsupported ? 'unsupported' : theo ? 'theoretical' : counts.blocked || counts.manual || o.statBlock ? 'needs' : 'ready';
      // the signature is the plan itself (never Bungie's minted time: it changes on every read even when nothing else does)
      const sig = [VERSION, target, inp.owner || ''].concat(st.map(s => [s.kind, s.id || '', s.socket != null ? s.socket : '', s.fromH || '', s.toH || '', s.from || '', s.replaces || '', s.status, s.why || ''].join(':'))).join('|');
      return { v: VERSION, target, cls: ch ? ch.cls : null, owner: inp.owner || '', steps: st, run: run.map(s => s.n), counts, issues: o.issues || [], readiness, unsupported: o.unsupported || '', theoretical: theo,
        canRun: !o.unsupported && !o.statBlock && run.length > 0, sig };
    }
  }
  /* The armor mods a plan wants on one piece, against what is plugged there now (Task 05H hotfix: shared by Apply, the
     Armor Optimizer's result check and the Studio's mod placement, so the three never disagree about energy).
     r: one item of index() (sockets [{h, enabled}], reusable, energyCap, energyUsed). want: [{hash, socket?}] (no socket =
     a socket of the same category: the same mod, an empty one, else the first free one, whose mod is then replaced).
     Mods already plugged in sockets the plan does not touch STAY (the app never removes a mod you plugged) and their
     energy counts. Returns { decisions (steps that are not changes), changes (ascending energy delta), used, total, cap,
     kept [{socket, hash, name, cost}], bad (why it cannot be sent, or ''), over (total > cap) }. */
  function modProjection(r, want, defs, o){
    o = o || {};
    const M = MR(), nm = o.nm || (h => ((((defs[h] || {}).displayProperties) || {}).name) || '');
    const catOf = h => (((defs[h] || {}).plug || {}).plugCategoryIdentifier || '');
    const kindOf = h => M.plugKind(catOf(h));
    const costOf = h => { const m = M.modFromDef(defs[h]); return m ? m.cost : null; };
    const ownedPlug = (h, i) => { const list = r.reusable && r.reusable[i]; if (list && list.length){ const x = list.find(p => p.h === +h); if (x) return x.canInsert && x.enabled; } return !!(o.owned && o.owned.has(+h)); };
    const decisions = [], changes = [], usedSockets = new Set();
    const isMod = h => ['general', 'slot', 'activity'].includes(kindOf(h)) && !isEmptyPlug(h, defs);
    for (const w of want){
      const wk = kindOf(w.hash);
      let i = w.socket;
      if (i == null){
        const same = (s, k) => !usedSockets.has(k) && catOf(s.h) && catOf(s.h) === catOf(w.hash);
        i = r.sockets.findIndex((s, k) => same(s, k) && s.h === +w.hash);
        if (i < 0) i = r.sockets.findIndex((s, k) => same(s, k) && isEmptyPlug(s.h, defs));
        if (i < 0) i = r.sockets.findIndex(same);
      }
      if (i == null || i < 0 || !r.sockets[i]){ decisions.push({ kind: 'mod', status: 'manual', toH: w.hash, toN: nm(w.hash), why: (nm(w.hash) || 'A mod') + ': no matching socket on this piece' }); continue; }
      usedSockets.add(i);
      const cur = r.sockets[i].h, ck = kindOf(cur);
      if (cur === +w.hash){ if (wk !== 'cosmetic' && !isEmptyPlug(w.hash, defs)) decisions.push({ kind: 'mod', status: 'unchanged', socket: i, toH: w.hash, toN: nm(w.hash), why: 'Already plugged' }); continue; }
      if (wk === 'cosmetic'){ decisions.push({ kind: 'mod', status: 'skip', socket: i, toH: w.hash, toN: nm(w.hash), why: 'Shaders and ornaments are not applied (cosmetics come later)' }); continue; }
      if (isEmptyPlug(w.hash, defs)){ decisions.push({ kind: 'mod', status: 'skip', socket: i, fromH: cur, fromN: nm(cur), why: 'The build has this socket empty; the app never removes a mod you have plugged' }); continue; }
      if (['tuning', 'masterwork', 'artifice', 'stats', 'intrinsic', 'weapon', 'subclass', 'unknown'].includes(wk)){ decisions.push({ kind: 'mod', status: 'manual', socket: i, fromH: cur, fromN: nm(cur), toH: w.hash, toN: nm(w.hash), why: (wk === 'tuning' ? 'Tuning' : wk === 'masterwork' ? 'Masterwork' : 'This socket') + ': set ' + (nm(w.hash) || 'it') + ' in game' }); continue; }
      const def = defs[w.hash], pl = (def && def.plug) || {};
      const why = !def ? 'Mod details could not be loaded' : !['general', 'slot', 'activity'].includes(wk) ? 'Not an armor mod' : pl.insertionMaterialRequirementHash || pl.enabledMaterialRequirementHash ? 'Costs materials in game, so the app does not do it' :
        costOf(w.hash) == null ? 'Unknown energy cost' : !['general', 'slot', 'activity', 'empty'].includes(ck) && !isEmptyPlug(cur, defs) ? 'The socket holds something that is not an armor mod' :
        catOf(cur) !== catOf(w.hash) ? 'This socket takes ' + (ck === 'slot' ? 'another slot\'s mods' : 'another kind of mod') + ', not ' + (nm(w.hash) || 'this mod') :
        !r.sockets[i].enabled ? 'This socket is disabled' : !ownedPlug(w.hash, i) ? 'You do not own this mod (or Bungie says it cannot be inserted here)' : '';
      if (why){ decisions.push({ kind: 'mod', status: 'manual', socket: i, fromH: cur, fromN: nm(cur), toH: w.hash, toN: nm(w.hash), code: 'mod', why: (nm(w.hash) || 'Mod') + ': ' + why }); continue; }
      changes.push({ socket: i, from: cur, to: +w.hash, delta: costOf(w.hash) - (isEmptyPlug(cur, defs) ? 0 : (costOf(cur) || 0)), curUnknown: !isEmptyPlug(cur, defs) && costOf(cur) == null });
    }
    const cap = r.energyCap;
    const used = r.sockets.reduce((a, s) => a + (isMod(s.h) ? (costOf(s.h) || 0) : 0), 0);
    const unknownNow = r.sockets.some(s => isMod(s.h) && costOf(s.h) == null);
    const total = used + changes.reduce((a, c) => a + c.delta, 0);
    const kept = r.sockets.map((s, k) => ({ socket: k, hash: s.h })).filter(x => !usedSockets.has(x.socket) && isMod(x.hash)).map(x => Object.assign(x, { name: nm(x.hash), cost: costOf(x.hash) }));
    const keptW = kept.length ? ': ' + kept.map(x => (x.name || 'a mod') + ' (' + (x.cost == null ? '?' : x.cost) + ')').join(', ') + (kept.length === 1 ? ' stays' : ' stay') + ' plugged (the app never removes a mod you plugged). Remove ' + (kept.length === 1 ? 'it' : 'them') + ' in game first, or plan replacements' : '';
    const bad = !changes.length ? '' : cap == null ? 'Energy capacity not read' : r.energyUsed != null && r.energyUsed !== used ? 'Bungie reports ' + r.energyUsed + ' energy used, the plugged mods add up to ' + used + ': not sent' : unknownNow || changes.some(c => c.curUnknown) ? 'A plugged mod has an unknown energy cost' : total > cap ? 'Needs ' + total + ' energy, the piece has ' + cap + keptW : '';
    // ascending energy change: every step in between stays within capacity (prefix sums of a sorted list peak at an end)
    changes.sort((a, b) => a.delta - b.delta || a.socket - b.socket);
    return { decisions, changes, used, total, cap, kept, bad, over: cap != null && total > cap };
  }
  const isExotic = (r, defs) => !!(r && ((defs[r.hash] || {}).inventory || {}).tierType === 6);
  // an empty socket: no plug, Bungie's null hash, or a plug named Empty ... / Default ...
  const isEmptyPlug = (h, defs) => !h || h === EMPTY_HASH || /^(empty|default)\b/i.test((((defs[h] || {}).displayProperties) || {}).name || '');
  const BUCKET_SLOT = { 3284755031: 'subclass', 1498876634: 'kinetic', 2465295065: 'energy', 953998645: 'power', 3448274439: 'helmet', 3551918588: 'arms', 14239492: 'chest', 20886954: 'legs', 1585787867: 'class', 4023194814: 'ghost' };
  const slotOfBucket = b => BUCKET_SLOT[b] || null;

  // what other characters, in-game loadouts and saved builds the plan touches (shown before the confirmation)
  function impact(pl, o){
    o = o || {};
    const out = [];
    for (const s of pl.steps){
      if (s.kind === 'vault' && s.status === 'apply') out.push((s.name || 'An item') + ' leaves your ' + CLASS[(o.clsOf || {})[s.from]] + (o.gameOf && o.gameOf(s.id) ? ' (in-game loadout ' + o.gameOf(s.id) + ' there will no longer find it on that character)' : ''));
      if (s.kind === 'equip' && s.status === 'apply' && s.replaces) out.push((o.nameOf ? o.nameOf(s.replaces) : 'The equipped item') + ' is unequipped and stays on this character');
    }
    return out;
  }

  /* ===================== execute ===================== */
  const running = new Set();
  /* confirmed: the plan shown when the player confirmed. io: { rebuild(): Promise<plan> (fresh read + plan),
     context(step|null): {ok, code, why} (opt-in, sign-in, account, token), cancelled(): bool, readItem(id): Promise<item>,
     write(step): Promise (TransferItem / EquipItem / InsertSocketPlugFree), sleep, stage(step, info), waits?, spacing?, key } */
  async function execute(confirmed, io){
    const rep = { v: VERSION, code: '', why: '', rows: [], pre: {}, calls: 0, reads: 0, target: confirmed && confirmed.target, t0: Date.now(), ms: 0 };
    const key = io.key || 'one';
    if (running.has(key)){ rep.code = 'busy'; rep.why = 'An apply is already running. Nothing was sent.'; return rep; }
    running.add(key);
    const sleep = io.sleep || (ms => new Promise(r => setTimeout(r, ms)));
    const spacing = io.spacing != null ? io.spacing : MIN_SPACING, waits = io.waits || READBACK_WAITS;
    const stage = (s, x) => { try { if (io.stage) io.stage(s, x || {}); } catch {} };
    try {
      const c0 = io.context(null); if (!c0.ok){ rep.code = c0.code; rep.why = c0.why + ' Nothing was sent.'; return rep; }
      let pl;
      try { pl = await io.rebuild(); } catch (e){ rep.code = 'read'; rep.why = 'Could not read your inventory again: ' + (e.message || e) + '. Nothing was sent.'; return rep; }
      if (!pl || pl.sig !== confirmed.sig){ rep.code = 'stale'; rep.fresh = pl || null; rep.why = 'Your inventory changed since you confirmed (or the plan would differ now). Nothing was sent. Review the new plan and confirm again.'; return rep; }
      rep.plan = pl;
      const order = pl.run.map(n => pl.steps[n]);
      for (const s of pl.steps) if (s.status !== 'apply') rep.rows.push(Object.assign({}, s, { result: s.status }));
      const done = new Set(pl.steps.filter(s => s.status === 'unchanged').map(s => s.n));
      let last = 0, stop = '', fresh = null;   // fresh: the read back of the step just done (Bungie's own answer moments ago)
      for (let k = 0; k < order.length; k++){
        const s = Object.assign({}, order[k]);
        if (stop){ rep.rows.push(Object.assign(s, { result: stop === 'cancelled' ? 'cancelled' : 'nottried' })); continue; }
        if (io.cancelled && io.cancelled()){ stop = 'cancelled'; rep.code = 'cancelled'; rep.why = 'Cancelled. Changes before this point stay; nothing more was sent.'; rep.rows.push(Object.assign(s, { result: 'cancelled' })); continue; }
        if ((s.deps || []).some(n => !done.has(n))){ rep.rows.push(Object.assign(s, { result: 'skip', why: 'Skipped: an earlier step it needs did not finish' })); continue; }
        const cx = io.context(s);
        if (!cx.ok){ stop = 'ctx'; rep.code = cx.code; rep.why = cx.why + ' Stopped before the remaining changes.'; rep.rows.push(Object.assign(s, { result: 'nottried' })); continue; }
        // what the item looked like right before (the pre-state kept for a later restore)
        let before;
        if (fresh && fresh.id === s.id) before = fresh;   // the same item again: its read back is the check, no second read
        else try { rep.reads++; before = await io.readItem(s.id); } catch (e){ stop = 'read'; rep.code = 'read'; rep.why = 'Could not read ' + s.name + ' before changing it. Stopped.'; rep.rows.push(Object.assign(s, { result: 'nottried' })); continue; }
        if (!rep.pre[s.id]) rep.pre[s.id] = snapItem(before);
        if ((s.kind === 'perk' || s.kind === 'mod') && before.charId === pl.target && ((before.sockets || [])[s.socket] || {}).h === s.toH){ rep.rows.push(Object.assign(s, { result: 'unchanged', why: 'Already shows it: nothing sent' })); done.add(s.n); continue; }
        const unsafe = check(s, before, pl);
        if (unsafe){ stop = 'changed'; rep.code = 'changed'; rep.why = s.name + ' changed since the plan (' + unsafe + '). Stopped: nothing more was sent.'; rep.rows.push(Object.assign(s, { result: 'nottried', why: unsafe })); continue; }
        const wait = last ? spacing - (Date.now() - last) : 0; if (wait > 0) await sleep(wait);
        fresh = null;
        stage(s, { phase: 'applying', k: k + 1, of: order.length });
        last = Date.now();
        let err = null;
        try { rep.calls++; await io.write(s); } catch (e){ err = e; }
        stage(s, { phase: 'verifying', k: k + 1, of: order.length });
        let after = null;
        for (const w of waits){
          if (w) await sleep(w);
          try { rep.reads++; after = await io.readItem(s.id); } catch (e){ after = null; continue; }
          if (reached(s, after, pl.target) || moved(s, before, after)) break;
        }
        const cls = err ? classify(err) : null;
        if (after && reached(s, after, pl.target)){
          const other = s.kind === 'perk' || s.kind === 'mod' ? (after.sockets || []).findIndex((x, i) => i !== s.socket && before.sockets && before.sockets[i] && x.h !== before.sockets[i].h) : -1;
          rep.rows.push(Object.assign(s, { result: 'applied', why: err ? 'Bungie reported an error, but the read back shows it done' : 'Confirmed by the read back' })); done.add(s.n); fresh = after;
          if (other >= 0){ stop = 'unexpected'; rep.code = 'unexpected'; rep.why = 'Another socket on ' + s.name + ' changed at the same time. Stopped: check it in game.'; }
          continue;
        }
        if (!after){ stop = 'unconfirmed'; rep.code = 'unconfirmed'; rep.why = 'Could not read ' + s.name + ' back. Refresh before trying again: nothing is resent.'; rep.rows.push(Object.assign(s, { result: 'unconfirmed', why: (cls ? cls.why + ' ' : '') + 'Not confirmed' })); continue; }
        if (cls && (cls.code === 'timeout' || cls.code === 'network') && !moved(s, before, after)){ stop = 'unconfirmed'; rep.code = 'unconfirmed'; rep.why = 'Bungie did not answer in time and ' + s.name + ' reads as before. It may still land: refresh before trying again. Nothing is resent.'; rep.rows.push(Object.assign(s, { result: 'unconfirmed', why: cls.why })); continue; }
        if (cls){ stop = 'failed'; rep.code = done.size > pl.steps.filter(x => x.status === 'unchanged').length ? 'partial' : cls.code; rep.why = cls.why; rep.rows.push(Object.assign(s, { result: 'failed', why: cls.why })); continue; }
        if (!moved(s, before, after)){ stop = 'unconfirmed'; rep.code = 'unconfirmed'; rep.why = 'Bungie accepted the change but ' + s.name + ' still reads as before. Refresh before trying again.'; rep.rows.push(Object.assign(s, { result: 'unconfirmed', why: 'Not visible in the read back yet' })); continue; }
        stop = 'mismatch'; rep.code = 'mismatch'; rep.why = s.name + ' shows something other than what was sent. Stopped: check it in game.'; rep.rows.push(Object.assign(s, { result: 'failed', why: 'Read back differs from the request' }));
      }
      const applied = rep.rows.filter(r => r.result === 'applied').length;
      if (!rep.code) rep.code = 'done';
      if (rep.code === 'done') rep.why = applied ? 'Applied and confirmed by Bungie: ' + applied + ' change' + (applied === 1 ? '' : 's') + '.' : 'Nothing needed changing.';
      if (rep.code !== 'done' && applied && rep.code !== 'partial' && rep.code !== 'cancelled') rep.partial = true;
      rep.rows.sort((a, b) => a.n - b.n);
      return rep;
    } finally { running.delete(key); rep.ms = Date.now() - rep.t0; stage(null, { phase: 'done', rep }); }
  }
  const busy = k => k == null ? running.size > 0 : running.has(k);
  function snapItem(x){ return x ? { id: x.id, hash: x.hash, charId: x.charId, vault: x.vault, equipped: x.equipped, sockets: x.sockets ? x.sockets.map(s => s.h) : null } : null; }
  // the item must still be where the plan expects it right before each write
  function check(s, b, pl){
    if (!b) return 'not found';
    if (b.postmaster) return 'now in the Postmaster';
    if (s.kind === 'vault') return b.charId !== s.from ? 'no longer on that character' : b.equipped ? 'now equipped there' : '';
    if (s.kind === 'pull') return b.charId === (s.restoreTo || pl.target) ? 'already on that character' : !b.vault ? 'not in the vault' : '';
    if (s.kind === 'equip') return b.charId !== pl.target ? 'not on this character' : '';
    if (s.kind === 'perk' || s.kind === 'mod'){ if (b.charId !== pl.target) return 'not on this character'; const h = ((b.sockets || [])[s.socket] || {}).h; return h !== s.fromH ? 'the socket shows something else now' : ''; }
    return '';
  }
  function reached(s, a, target){
    if (!a) return false;
    if (s.kind === 'vault') return a.vault && !a.charId;
    if (s.kind === 'pull') return a.charId === (s.restoreTo || target);
    if (s.kind === 'equip') return a.charId === target && a.equipped;
    if (s.kind === 'perk' || s.kind === 'mod') return ((a.sockets || [])[s.socket] || {}).h === s.toH;
    return false;
  }
  function moved(s, b, a){
    if (!a || !b) return false;
    if (s.kind === 'perk' || s.kind === 'mod') return ((a.sockets || [])[s.socket] || {}).h !== ((b.sockets || [])[s.socket] || {}).h;
    return a.charId !== b.charId || a.vault !== b.vault || a.equipped !== b.equipped;
  }
  function classify(e){
    // a lost or unreadable answer (core.js e.ambiguous): the change may have landed, so it is read back and never failed outright
    if (e && e.ambiguous && !/timed out/i.test(String(e.message || ''))) return { code: 'network', why: 'The answer from Bungie was lost or unreadable. It may have landed: nothing is resent.' };
    const A = AP();
    const c = A ? A.classify(e) : { code: 'bungie', why: String((e && e.message) || e) };
    if (c.code === 'context') c.why = 'Bungie refused: equipping and socket changes only work in orbit, a social space, or offline.';
    if (/no ?room|NoRoomInDestination|no item slots/i.test(String((e && e.message) || ''))) return { code: 'room', why: 'Bungie says there is no room. The app never moves other gear to make room.' };
    return c;
  }

  /* ===================== restore (a new plan) =====================
     From the report's pre-state: weapon perks and mods back where the copy still shows what the app set, the items that
     were equipped before equipped again (when they are still on the character), and moved items back to where they were
     (vault or their character). Anything changed since is left alone and listed. Returns targets for plan(). */
  function restoreSteps(rep, read){
    const out = [], skipped = [];
    const rows = (rep.rows || []).filter(r => r.result === 'applied');
    for (const r of rows.slice().reverse()){
      const pre = rep.pre[r.id], now = read.items[r.id];
      if (!pre || !now){ skipped.push((r.name || 'Item') + ': not in this read'); continue; }
      if (r.kind === 'perk' || r.kind === 'mod'){
        if (((now.sockets || [])[r.socket] || {}).h !== r.toH){ skipped.push(r.name + ': ' + (r.column || 'socket') + ' changed since, left alone'); continue; }
        out.push({ kind: r.kind, id: r.id, hash: r.hash, slot: r.slot, socket: r.socket, from: r.toH, to: r.fromH, name: r.name });
      }
      if (r.kind === 'equip' && r.replaces){
        const p = read.items[r.replaces];
        if (p && p.charId === rep.target && !p.equipped && now.equipped) out.push({ kind: 'equip', id: r.replaces, hash: p.hash, slot: r.slot, name: '' });
        else skipped.push((r.name || 'Item') + ': the item equipped before is not where it was');
      }
      if (r.kind === 'pull'){
        const reEquip = rows.some(x => x.kind === 'equip' && x.id === r.id && x.replaces);   // the item equipped before goes back first
        if (now.charId !== rep.target || (now.equipped && !reEquip)){ skipped.push((r.name || 'Item') + ': moved or equipped since, left alone'); continue; }
        const firstPre = rep.pre[r.id];
        out.push({ kind: 'back', id: r.id, hash: r.hash, slot: r.slot, to: firstPre && firstPre.charId ? firstPre.charId : '', name: r.name });
      }
    }
    return { steps: out, skipped };
  }
  // turn restore steps into a reviewed plan (same executor, same checks)
  function restorePlan(rep, read, defs, o){
    o = o || {};
    const r = restoreSteps(rep, read), target = rep.target, steps = [];
    const nm = h => ((defs[h] || {}).displayProperties || {}).name || '';
    const add = s => { s.n = steps.length; s.cost = 0; s.status = s.status || 'apply'; steps.push(s); return s; };
    let vaultFree = o.vaultCap ? o.vaultCap - read.vault : null;
    for (const x of r.steps){
      const base = { slot: x.slot, id: x.id, hash: x.hash, name: x.name || nm(x.hash) || LABEL[x.slot] };
      if (x.kind === 'perk' || x.kind === 'mod'){
        const it = read.items[x.id], list = (it.reusable || {})[x.socket] || [], p = list.find(q => q.h === x.to);
        const pc = x.kind === 'perk' ? AP().plugCheck(defs[x.to]) : { ok: !((defs[x.to] || {}).plug || {}).insertionMaterialRequirementHash };
        const ok = (p ? p.canInsert && p.enabled : x.kind === 'mod' && read.owned && read.owned.has(x.to)) && pc.ok && (x.kind !== 'perk' || o.perksOn);
        add(Object.assign(base, { kind: x.kind, socket: x.socket, fromH: x.from, toH: x.to, fromN: nm(x.from), toN: nm(x.to), status: ok ? 'apply' : 'manual', why: ok ? 'Back to ' + nm(x.to) : 'Cannot be selected again for free here: set ' + (nm(x.to) || 'it') + ' in game' }));
      } else if (x.kind === 'equip') add(Object.assign(base, { kind: 'equip', name: nm(x.hash) || 'Item', why: 'Equip again (it was equipped before)' }));
      else if (x.kind === 'back'){
        const v = add(Object.assign({}, base, { kind: 'vault', from: target, why: 'Back to the vault' }));
        if (x.to){
          if (vaultFree != null && vaultFree <= 0){ v.status = 'blocked'; v.why = 'The vault is full'; continue; }
          const bk = ((defs[x.hash] || {}).inventory || {}).bucketTypeHash, cap = (o.caps || {})[bk];
          if (cap == null || cap - 1 - (((read.counts[x.to] || {})[bk]) || 0) <= 0){ v.status = 'manual'; v.why = cap == null ? 'The size of that slot could not be read: move it back yourself' : 'No room back on that character: move it yourself'; continue; }
          add(Object.assign({}, base, { kind: 'pull', to: x.to, from: '', deps: [v.n], why: 'Back to your ' + CLASS[(read.chars[x.to] || {}).cls], restoreTo: x.to }));
        }
      }
    }
    const run = steps.filter(s => s.status === 'apply');
    const sig = [VERSION, 'restore', target].concat(steps.map(s => [s.kind, s.id, s.socket != null ? s.socket : '', s.toH || '', s.restoreTo || '', s.status].join(':'))).join('|');
    return { v: VERSION, restore: true, target, steps, run: run.map(s => s.n), counts: { apply: run.length, manual: steps.length - run.length, unchanged: 0, blocked: 0, skip: r.skipped.length }, issues: r.skipped, readiness: run.length ? 'ready' : 'needs', canRun: run.length > 0, sig, owner: rep.plan && rep.plan.owner };
  }

  /* ===================== the request bodies (the only writes) ===================== */
  function request(s, target, mt){
    if (s.kind === 'vault') return ['/Destiny2/Actions/Items/TransferItem/', { itemReferenceHash: +s.hash, stackSize: 1, transferToVault: true, itemId: s.id, characterId: s.from, membershipType: mt }];
    if (s.kind === 'pull') return ['/Destiny2/Actions/Items/TransferItem/', { itemReferenceHash: +s.hash, stackSize: 1, transferToVault: false, itemId: s.id, characterId: s.restoreTo || target, membershipType: mt }];
    if (s.kind === 'equip') return ['/Destiny2/Actions/Items/EquipItem/', { itemId: s.id, characterId: target, membershipType: mt }];
    if (s.kind === 'perk' || s.kind === 'mod') return ['/Destiny2/Actions/Items/InsertSocketPlugFree/', { plug: { socketIndex: s.socket, socketArrayType: 0, plugItemHash: +s.toH }, itemId: s.id, characterId: target, membershipType: mt }];
    throw new Error('Not an action the app sends: ' + s.kind);
  }

  // a sanitized summary (no ids, no tokens) kept per account in localStorage loApplyLog, last 10 runs
  function summary(rep, o){
    o = o || {};
    const n = k => (rep.rows || []).filter(r => r.result === k).length;
    return { at: Date.now(), build: String(o.name || '').slice(0, 80), cls: o.cls != null ? o.cls : null, code: rep.code, why: String(rep.why || '').slice(0, 300), restore: !!o.restore,
      counts: { applied: n('applied'), unchanged: n('unchanged'), failed: n('failed'), blocked: n('blocked'), manual: n('manual'), unconfirmed: n('unconfirmed'), skipped: n('skip') + n('nottried') + n('cancelled') },
      rows: (rep.rows || []).slice(0, 60).map(r => ({ k: r.kind, slot: r.slot, name: String(r.name || '').slice(0, 60), r: r.result, w: String(r.why || '').slice(0, 160) })) };
  }
  const LOG = 'loApplyLog';
  function logAdd(storage, owner, sum){
    if (!owner) return;
    let v; try { v = JSON.parse(storage.getItem(LOG) || 'null'); } catch { v = null; }
    if (!v || v.v !== 1 || typeof v.owners !== 'object') v = { v: 1, owners: {} };
    v.owners[owner] = [sum].concat(v.owners[owner] || []).slice(0, 10);
    try { storage.setItem(LOG, JSON.stringify(v)); } catch {}
  }
  function logGet(storage, owner){ try { const v = JSON.parse(storage.getItem(LOG) || 'null'); return (v && v.v === 1 && v.owners && v.owners[owner]) || []; } catch { return []; } }

  const api = { VERSION, KEY, LOG, MIN_SPACING, READBACK_WAITS, TOKEN_START, TOKEN_STEP, STATUS, READY, LABEL, CLASS, enabled, setEnabled, index, itemFrom, targets, plan, modProjection, impact, execute, busy,
    restoreSteps, restorePlan, request, summary, logAdd, logGet, classify, slotOfBucket };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ApplyLoadout = api;
})(typeof window !== 'undefined' ? window : globalThis);
