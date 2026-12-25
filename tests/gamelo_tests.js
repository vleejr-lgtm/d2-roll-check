// In-game loadout slots (Task 05G) unit tests. Run: node tests/gamelo_tests.js  (tests/e2e_gamelo_unit.py runs it in CI)
// gameloadouts.js against a mocked Bungie world: opt-in, manifest constants, component 206 reading, slot states (empty,
// populated, partial, missing, locked, unknown), equipped match, identifier validation, review binding (account,
// character, slot, fingerprint, equipped), request bodies (string ids), read back for every operation, the executor
// (verified, stale, refused, throttled, timeout landed / not landed, context refusal, partial, other slot changed,
// concurrency), protection holds, sanitized summary, and the loadouts.js protection merge. No live request.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const path = require('path');
const root = path.join(__dirname, '..');
const G = require(path.join(root, 'gameloadouts.js'));
const AL = require(path.join(root, 'applyloadout.js'));
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, extra !== undefined ? JSON.stringify(extra) : ''); } };
const sec = t => console.log('\n# ' + t);

const SUB = 3284755031, K = 1498876634, E = 2465295065, P = 953998645, HELM = 3448274439, ARMS = 3551918588, CHEST = 14239492, LEGS = 20886954, CLS = 1585787867, GHOST = 4023194814, VAULT = 138197802, PM = 215593132;
const BUCKETS = [SUB, K, E, P, HELM, ARMS, CHEST, LEGS, CLS];
// long ids above 2^53 (precision would be lost as numbers): they must stay strings end to end
const W1 = '2305843009301234561', W2 = '2305843009301234562', H1 = '2305843009301234563';
const CONST = { 1: { hash: 1, loadoutCountPerCharacter: 10, loadoutNameHashes: [11, 12, 13], loadoutIconHashes: [21, 22, 23], loadoutColorHashes: [31, 32, 33] } };
const C = G.constants(CONST);
const MEM = { owner: 'bn1:4611686018400000001', mt: 3 };

function storage(){ const m = {}; return { getItem: k => k in m ? m[k] : null, setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; }, m }; }

/* ---- the world: characters, items (where, equipped, sockets), loadout slots; writes change it ---- */
function world(o){
  o = o || {};
  const Wd = { calls: [], items: {}, slots: {}, fail: o.fail || null, staleReads: 0, readFail: 0, mint: 1 };
  const put = (id, hash, bucket, where, eq, sockets) => { Wd.items[id] = { id, hash, bucket, where, eq: !!eq, sockets: sockets || [hash * 10, hash * 10 + 1] }; };
  // Warlock 1: everything equipped, spares in inventory and vault
  const eq = (cid, pre) => BUCKETS.forEach((b, i) => put(pre + String(i).padStart(2, '0'), 1000 + i + (cid === H1 ? 50 : 0), b, cid, true));
  eq(W1, '90000000000000001'); eq(W2, '90000000000000002'); eq(H1, '90000000000000003');
  put('9000000000000000901', 1101, K, W1, false); put('9000000000000000902', 1102, E, 'vault', false); put('9000000000000000903', 1103, HELM, W2, false);
  put('9000000000000000904', 1104, ARMS, 'pm:' + W1, false);
  const eqIds = cid => BUCKETS.map(b => Object.values(Wd.items).find(x => x.where === cid && x.eq && x.bucket === b)).filter(Boolean);
  const slotFrom = (list, ident) => Object.assign({ nameHash: ident[0], iconHash: ident[1], colorHash: ident[2] }, { items: list.map(x => ({ itemInstanceId: x ? x.id : '0', plugItemHashes: x ? x.sockets.slice() : [] })) });
  const emptySlot = () => ({ nameHash: 0, iconHash: 0, colorHash: 0, items: BUCKETS.map(() => ({ itemInstanceId: '0', plugItemHashes: [] })) });
  for (const cid of [W1, W2, H1]) Wd.slots[cid] = [0, 1, 2, 3].map(() => emptySlot());
  // W1 slot 0: its equipped gear; slot 1: a loadout with a spare in inventory, one in the vault and one dismantled; slot 2 empty
  Wd.slots[W1][0] = slotFrom(eqIds(W1), [11, 21, 31]);
  const s1 = eqIds(W1).slice(); s1[1] = Wd.items['9000000000000000901']; s1[2] = Wd.items['9000000000000000902']; s1[4] = { id: '9000000000000000999', sockets: [5, 6] };
  Wd.slots[W1][1] = slotFrom(s1, [12, 22, 32]);
  Wd.slots[W2][0] = slotFrom(eqIds(W2), [13, 23, 33]);
  Wd.slots[H1] = Wd.slots[H1].slice(0, 2);   // the Hunter has only 2 unlocked slots
  Wd.profile = (opts) => {
    opts = opts || {};
    const P0 = { responseMintedTimestamp: 't' + (Wd.mint++), characters: { data: {} }, profileInventory: { data: { items: [] } }, characterInventories: { data: {} }, characterEquipment: { data: {} }, itemComponents: { instances: { data: {} }, sockets: { data: {} } } };
    for (const [cid, cls] of [[W1, 2], [W2, 2], [H1, 1]]){ P0.characters.data[cid] = { characterId: cid, classType: cls }; P0.characterInventories.data[cid] = { items: [] }; P0.characterEquipment.data[cid] = { items: [] }; }
    for (const x of Object.values(Wd.items)){
      const it = { itemHash: x.hash, itemInstanceId: x.id, bucketHash: x.bucket };
      if (x.where === 'vault') P0.profileInventory.data.items.push(Object.assign(it, { bucketHash: VAULT }));
      else if (x.where.startsWith('pm:')) P0.characterInventories.data[x.where.slice(3)].items.push(Object.assign(it, { bucketHash: PM }));
      else (x.eq ? P0.characterEquipment.data[x.where] : P0.characterInventories.data[x.where]).items.push(it);
      P0.itemComponents.sockets.data[x.id] = { sockets: x.sockets.map(h => ({ plugHash: h, isEnabled: true })) };
    }
    if (!opts.no206 && !Wd.no206) P0.characterLoadouts = { data: Object.fromEntries(Object.entries(Wd.slots).map(([cid, l]) => [cid, { loadouts: JSON.parse(JSON.stringify(l)) }])) };
    if (opts.noSockets) delete P0.itemComponents.sockets;
    return P0;
  };
  // the snapshot a read returns while Bungie is "still serving the old answer"
  Wd.frozen = null;
  Wd.read = async () => {
    if (Wd.readFail > 0){ Wd.readFail--; throw new Error('Bungie request timed out after 15 s'); }
    if (Wd.staleReads > 0 && Wd.frozen){ Wd.staleReads--; return Wd.frozen; }
    const p = Wd.profile(); return { read: AL.index(p), game: G.readGame(p), C };
  };
  Wd.write = async (pth, body) => {
    Wd.calls.push([pth, JSON.parse(JSON.stringify(body))]);
    if (Wd.staleReads) Wd.frozen = await (async () => { const p = Wd.profile(); return { read: AL.index(p), game: G.readGame(p), C }; })();
    const f = Wd.fail;
    if (f === 'context'){ const e = new Error('DestinyCannotPerformActionAtThisLocation'); e.code = 1671; throw e; }
    if (f === 'throttle'){ const e = new Error('Too many requests'); e.code = 36; e.wait = 30; throw e; }
    if (f === 'timeout-no'){ throw new Error('Bungie request timed out after 20 s'); }
    const cid = String(body.characterId), k = body.loadoutIndex, l = Wd.slots[cid];
    if (!l || !l[k]){ const e = new Error('Invalid loadout'); e.code = 1600; throw e; }
    const name = pth.split('/')[4];
    if (name === 'UpdateLoadoutIdentifiers') Object.assign(l[k], { nameHash: body.nameHash, iconHash: body.iconHash, colorHash: body.colorHash });
    else if (name === 'SnapshotLoadout'){ l[k] = slotFrom(eqIds(cid), [body.nameHash, body.iconHash, body.colorHash]); if (f === 'snap-partial') l[k].items[3].itemInstanceId = '0'; }
    else if (name === 'ClearLoadout') l[k] = emptySlot();
    else if (name === 'EquipLoadout'){
      for (const x of l[k].items){
        const it = Wd.items[String(x.itemInstanceId)]; if (!it || it.where.startsWith('pm:')) continue;
        if (f === 'equip-partial' && it.bucket === E) continue;
        for (const y of Object.values(Wd.items)) if (y.where === cid && y.eq && y.bucket === it.bucket) y.eq = false;
        it.where = cid; it.eq = true;
        if (f === 'equip-plugs' && it.bucket === K) it.sockets = [1, 2];
      }
    }
    if (f === 'other-slot') l[(k + 1) % l.length].nameHash = 13;
    if (f === 'timeout-landed') throw new Error('Bungie request timed out after 20 s');
  };
  return Wd;
}
const ctxOk = () => ({ ok: true });
const io = (Wd, o) => Object.assign({ key: 'k' + Math.random(), membershipType: MEM.mt, context: ctxOk, fresh: Wd.read, write: Wd.write, sleep: async () => {}, waits: [0, 1, 1] }, o || {});
async function rev(Wd, op){ const f = await Wd.read(); const r = G.review(Object.assign({ owner: MEM.owner, membershipType: MEM.mt }, op), f); r.at = Date.now(); return r; }

(async () => {
  sec('opt-in (per account, off by default, separate key)');
  { const s = storage();
    ok(!G.enabled(s, MEM.owner), 'off by default');
    s.setItem('applyLoadouts', JSON.stringify({ v: 1, owners: { [MEM.owner]: 1 } })); s.setItem('applyPerks', '1');
    ok(!G.enabled(s, MEM.owner), 'applyLoadouts and applyPerks do not enable it');
    s.setItem('gameLoadouts', '1'); ok(!G.enabled(s, MEM.owner), 'an old or malformed value reads as off');
    s.setItem('gameLoadouts', JSON.stringify({ v: 2, owners: { [MEM.owner]: 1 } })); ok(!G.enabled(s, MEM.owner), 'another version reads as off');
    s.removeItem('gameLoadouts'); G.setEnabled(s, MEM.owner, true);
    ok(G.enabled(s, MEM.owner) && !G.enabled(s, 'bn2:999'), 'on for this account only');
    ok(!G.enabled(s, ''), 'no owner (signed out) is never on');
    G.setEnabled(s, MEM.owner, false); ok(!G.enabled(s, MEM.owner), 'turned off');
    let threw = false; try { G.setEnabled(s, '', true); } catch { threw = true; } ok(threw, 'cannot be turned on signed out'); }

  sec('manifest constants and identifier choices');
  ok(C.known && C.count === 10 && C.names.length === 3 && C.icons.join() === '21,22,23', 'constants read from DestinyLoadoutConstantsDefinition');
  ok(!G.constants(null).known && G.constants(null).count === null, 'no constants: unknown, slot count never assumed');
  ok(G.identOk(C, { nameHash: 12, iconHash: 23, colorHash: 31 }).ok, 'valid choices');
  ok(!G.identOk(C, { nameHash: 99, iconHash: 23, colorHash: 31 }).ok && /name/.test(G.identOk(C, { nameHash: 99, iconHash: 23, colorHash: 31 }).why), 'invalid name hash refused');
  ok(!G.identOk(C, { nameHash: 11, iconHash: 99, colorHash: 98 }).ok && /icon, color/.test(G.identOk(C, { nameHash: 11, iconHash: 99, colorHash: 98 }).why), 'invalid icon and color refused');
  ok(!G.identOk(G.constants(null), { nameHash: 11, iconHash: 21, colorHash: 31 }).ok, 'unknown choices: nothing editable');
  ok(!G.identOk(C, { nameHash: 'my build', iconHash: 21, colorHash: 31 }).ok, 'free text names are not identifiers');

  sec('component 206 and slot states');
  let Wd = world(), f = await Wd.read();
  ok(f.game.known && f.game.chars[W1].length === 4 && f.game.chars[H1].length === 2, 'slots per character in slot order, only the unlocked ones');
  ok(f.game.chars[W1][0].items[0].id === '9000000000000000100' && typeof f.game.chars[W1][0].items[0].id === 'string', 'instance ids stay strings');
  ok(f.game.chars[W1][2].empty && f.game.chars[W1][2].items.every(x => x.id === ''), 'instance id 0 = nothing (empty slot)');
  ok(!G.readGame({}).known, 'no 206 = unknown, never "no loadouts"');
  { const g = G.readGame({ characterLoadouts: { data: { c: { loadouts: [{ items: [{ itemInstanceId: 4611686018427387904, plugItemHashes: [] }, { itemInstanceId: 0 }, { itemInstanceId: '4611686018427387905' }] }] } } } });
    ok(g.chars.c[0].items[0].id === '' && g.chars.c[0].items[1].id === '' && g.chars.c[0].items[2].id === '4611686018427387905', 'a number past 2^53 never identifies a copy; a string id is kept exactly'); }
  let st = G.strip(f.game, W1, C, { read: f.read });
  ok(st.slots.length === 10 && st.slots.filter(s => s.state === 'locked').length === 6, 'locked slots up to the manifest count');
  ok(G.strip(f.game, W1, G.constants(null), { read: f.read }).slots.length === 4, 'no constants: no locked slots invented');
  ok(st.slots[0].state === 'populated' && st.slots[0].match === 'equipped', 'slot 0: populated, everything equipped as saved');
  ok(st.slots[1].state === 'partial' && st.slots[1].missing === 1 && st.slots[1].match === 'transfer', 'slot 1: partial (one dismantled), needs a transfer');
  ok(st.slots[1].items.find(x => x.id === '9000000000000000902').where === 'vault' && st.slots[1].items.find(x => x.id === '9000000000000000901').where === 'inventory', 'locations: vault, inventory');
  ok(st.slots[2].state === 'empty' && st.slots[3].state === 'empty', 'empty is not locked');
  ok(G.strip(f.game, H1, C, { read: f.read }).slots.filter(s => s.state === 'locked').length === 8, 'Hunter: 2 unlocked, 8 locked');
  ok(!G.strip({ known: false }, W1, C, {}).known, 'unknown 206: no strip');
  ok(!G.strip(f.game, '123', C, {}).known, 'a character not in the answer: unknown');
  { const p = Wd.profile({ noSockets: true }); const v = G.slotView(G.readGame(p).chars[W1][0], { read: AL.index(p), cid: W1 }); ok(v.match === 'equippedNoPlugs', 'no socket data: equipped, plugs not compared'); }
  { const p = Wd.profile(); const r = AL.index(p); r.items['9000000000000000101'].sockets[0].h = 1; const v = G.slotView(G.readGame(p).chars[W1][0], { read: r, cid: W1 }); ok(v.match === 'plugs', 'equipped with other plugs: plugs differ'); }
  { const v = G.slotView(f.game.chars[W2][0], { read: f.read, cid: W1 }); ok(v.match === 'transfer', 'same class, the other Warlock\'s slot: its gear is on another character'); }
  { const p = Wd.profile(); for (const x of p.characterLoadouts.data[W1].loadouts[0].items) x.itemInstanceId = '7000000000000000001'; const g = G.readGame(p); g.chars[W1][0].items.forEach((x, i) => x.id = '70000000000000000' + (10 + i)); const v = G.slotView(g.chars[W1][0], { read: AL.index(p), cid: W1 }); ok(v.state === 'missing' && v.match === 'differs', 'every copy gone: missing'); }
  ok(G.fingerprint(f.game.chars[W1][0]) !== G.fingerprint(f.game.chars[W1][1]) && G.fingerprint(null) === 'none', 'fingerprints tell slots apart');

  sec('review: identifiers');
  let r = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 12 } });
  ok(r.canRun && r.want.nameHash === 12 && r.want.iconHash === 21 && r.want.colorHash === 31, 'editing the name keeps the icon and color');
  ok((await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 11 } })).canRun === false, 'nothing changed: not sent');
  ok(!(await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 99 } })).canRun, 'invalid hash refused in the review');
  ok(!(await rev(Wd, { kind: 'ident', cid: H1, index: 5, ident: { nameHash: 12 } })).canRun && /not unlocked/.test((await rev(Wd, { kind: 'ident', cid: H1, index: 5, ident: { nameHash: 12 } })).issues[0]), 'locked slot refused');
  ok(!(await rev(Wd, { kind: 'ident', cid: '123', index: 0, ident: { nameHash: 12 } })).canRun, 'a character of another account refused');
  ok(!(await rev(Wd, { kind: 'ident', cid: W1, index: -1, ident: { nameHash: 12 } })).canRun, 'no slot refused');
  { const Wx = world(); Wx.no206 = true; ok(!(await rev(Wx, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 12 } })).canRun, 'no 206 in the read: refused'); }
  { const fx = await Wd.read(); fx.read.partial = true; ok(!G.review({ kind: 'ident', cid: W1, index: 0, ident: { nameHash: 12 }, owner: MEM.owner }, fx).canRun, 'partial read: refused'); }
  { const fx = await Wd.read(); fx.C = G.constants(null); ok(!G.review({ kind: 'ident', cid: W1, index: 0, ident: { nameHash: 12 }, owner: MEM.owner }, fx).canRun, 'unknown choices: refused'); }
  { const a = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 12 } }), b = await rev(Wd, { kind: 'ident', cid: W2, index: 0, ident: { nameHash: 12 } }), c = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 12 }, owner: 'bn2:5' });
    ok(a.sig !== b.sig && a.sig !== c.sig, 'the signature binds character and account'); }

  sec('request bodies');
  { const [p1, b1] = G.request(r, 3);
    ok(p1 === '/Destiny2/Actions/Loadouts/UpdateLoadoutIdentifiers/' && b1.characterId === W1 && typeof b1.characterId === 'string' && b1.loadoutIndex === 0 && b1.membershipType === 3 && b1.nameHash === 12 && b1.iconHash === 21 && b1.colorHash === 31, 'UpdateLoadoutIdentifiers body (all three identifiers, string character id)', b1);
    const e = await rev(Wd, { kind: 'equip', cid: W1, index: 1 }); const [p2, b2] = G.request(e, 3);
    ok(p2 === '/Destiny2/Actions/Loadouts/EquipLoadout/' && Object.keys(b2).sort().join() === 'characterId,loadoutIndex,membershipType' && b2.loadoutIndex === 1, 'EquipLoadout body', b2);
    const c = await rev(Wd, { kind: 'clear', cid: W1, index: 0 }); ok(G.request(c, 3)[0] === '/Destiny2/Actions/Loadouts/ClearLoadout/' && !('nameHash' in G.request(c, 3)[1]), 'ClearLoadout body');
    const s = await rev(Wd, { kind: 'snapshot', cid: W1, index: 2, ident: { nameHash: 13, iconHash: 23, colorHash: 33 } }); ok(G.request(s, 3)[0] === '/Destiny2/Actions/Loadouts/SnapshotLoadout/' && G.request(s, 3)[1].nameHash === 13, 'SnapshotLoadout body with the chosen identifiers');
    let threw = false; try { G.request({ canRun: false }, 3); } catch { threw = true; } ok(threw, 'no body for an unreviewed operation'); }

  sec('execute: identifiers (metadata only)');
  Wd = world(); r = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { colorHash: 33 } });
  let rep = await G.execute(r, io(Wd));
  ok(rep.code === 'verified' && Wd.calls.length === 1 && Wd.slots[W1][0].colorHash === 33 && Wd.slots[W1][0].nameHash === 11, 'verified, one call, only the color changed', rep);
  ok(rep.rows.every(x => x.ok) && rep.rows.some(x => /gear unchanged/.test(x.what)), 'read back confirms the gear did not change');
  ok(Wd.slots[W1][1].nameHash === 12 && Wd.slots[W2][0].nameHash === 13, 'other slots and characters untouched');

  sec('execute: stale review, refusals, concurrency');
  Wd = world(); r = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 13 } });
  Wd.slots[W1][0].iconHash = 22;   // changed in game after the review
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'stale' && !Wd.calls.length && rep.fresh && rep.fresh.canRun, 'slot changed after the review: nothing sent, a new review offered');
  Wd = world(); r = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 13 } }); r.at = Date.now() - 6 * 60e3;
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'stale' && !Wd.calls.length, 'a review over 5 minutes old: nothing sent');
  r = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 13 } });
  rep = await G.execute(r, io(Wd, { context: () => ({ ok: false, code: 'off', why: 'Turned off.' }) })); ok(rep.code === 'refused' && !Wd.calls.length, 'opt-in off: refused, nothing sent');
  rep = await G.execute(r, io(Wd, { context: () => ({ ok: false, code: 'account', why: 'The signed-in account changed.' }) })); ok(rep.code === 'refused' && /account/.test(rep.why) && !Wd.calls.length, 'account switched mid review: nothing sent');
  { let n = 0; rep = await G.execute(r, io(Wd, { context: () => (++n === 1 ? { ok: true } : { ok: false, code: 'token', why: 'Your sign-in ends in under 5 minutes.' }) })); ok(rep.code === 'refused' && !Wd.calls.length, 'token expiring between the fresh read and the write: nothing sent'); }
  { Wd = world(); r = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 13 } });
    const IO = io(Wd, { key: 'same' }); const [a, b] = await Promise.all([G.execute(r, IO), G.execute(r, IO)]);
    ok([a.code, b.code].sort().join() === 'busy,verified' && Wd.calls.length === 1, 'double click: one write, the second is refused as busy', [a.code, b.code]); }
  { Wd = world(); r = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 13 } }); r.canRun = false; rep = await G.execute(r, io(Wd)); ok(rep.code === 'blocked' && !Wd.calls.length, 'an operation that cannot run is never sent'); }
  { Wd = world(); r = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 13 } }); Wd.readFail = 1; rep = await G.execute(r, io(Wd)); ok(rep.code === 'read' && !Wd.calls.length, 'the fresh read failed: nothing sent'); }

  sec('execute: errors, timeouts, rate limits (never resent)');
  Wd = world({ fail: 'throttle' }); r = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 13 } });
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'failed' && rep.err === 'rate' && Wd.calls.length === 1 && /30 s/.test(rep.why), 'rate limited: failed with the wait Bungie asked for, not resent', rep.why);
  Wd = world({ fail: 'context' }); r = await rev(Wd, { kind: 'equip', cid: W1, index: 1 });
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'failed' && rep.err === 'context' && /orbit/.test(rep.why) && Wd.calls.length === 1, 'activity restriction: failed, explained', rep.why);
  Wd = world({ fail: 'timeout-no' }); r = await rev(Wd, { kind: 'clear', cid: W1, index: 0 });
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'unconfirmed' && Wd.calls.length === 1 && rep.reads === 4, 'timed out and reads as before: unconfirmed, read 3 times, never resent', [rep.code, rep.reads]);
  Wd = world({ fail: 'timeout-landed' }); r = await rev(Wd, { kind: 'clear', cid: W1, index: 0 });
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'verified' && /read back shows it done/.test(rep.why) && Wd.calls.length === 1, 'timed out but landed: verified by the read back');
  Wd = world(); r = await rev(Wd, { kind: 'clear', cid: W1, index: 0 }); Wd.staleReads = 2;
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'verified' && rep.reads === 4, 'cached answers after the write: read again until it shows', rep.reads);
  Wd = world(); r = await rev(Wd, { kind: 'clear', cid: W1, index: 0 }); Wd.staleReads = 9;
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'unconfirmed' && Wd.calls.length === 1, 'accepted but never visible: unconfirmed, not resent');
  Wd = world(); r = await rev(Wd, { kind: 'clear', cid: W1, index: 0 }); { const IO = io(Wd); let n = 0; IO.fresh = async () => { if (++n > 1) throw new Error('down'); return Wd.read(); }; rep = await G.execute(r, IO); }
  ok(rep.code === 'unconfirmed' && /could not be read back/.test(rep.why), 'read back impossible: unconfirmed');
  Wd = world({ fail: 'other-slot' }); r = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 13 } });
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'unconfirmed' && rep.rows.some(x => /other slot/.test(x.what)), 'another slot changed at the same time: not reported as verified');

  sec('execute: snapshot (save current gear)');
  Wd = world(); r = await rev(Wd, { kind: 'snapshot', cid: W1, index: 2, ident: { nameHash: 13, iconHash: 22, colorHash: 31 } });
  ok(r.canRun && !r.issues.length, 'empty slot: no overwrite confirmation needed');
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'verified' && Wd.slots[W1][2].items[0].itemInstanceId === '9000000000000000100' && Wd.slots[W1][2].nameHash === 13, 'saved the equipped gear with the chosen identifiers', rep.rows);
  r = await rev(Wd, { kind: 'snapshot', cid: W1, index: 1, ident: {} });
  ok(!r.canRun && /Overwriting/.test(r.issues[0]), 'occupied slot without the overwrite confirmation: refused');
  r = await rev(Wd, { kind: 'snapshot', cid: W1, index: 1, ident: {}, overwrite: true });
  ok(r.canRun && r.notes.some(x => /Overwrites/.test(x)) && r.want.nameHash === 12, 'occupied slot with the overwrite confirmation: allowed, current identifiers kept by default');
  { const a = await rev(Wd, { kind: 'snapshot', cid: W1, index: 1, overwrite: true }); const x = Object.values(Wd.items).find(y => y.where === W1 && y.eq && y.bucket === K), sp = Wd.items['9000000000000000901'];
    x.eq = false; sp.eq = true;   // equipped something else after the review
    rep = await G.execute(a, io(Wd)); ok(rep.code === 'stale' && Wd.calls.length === 1, 'equipment changed after the review: stale, nothing sent'); }
  Wd = world({ fail: 'snap-partial' }); r = await rev(Wd, { kind: 'snapshot', cid: W1, index: 3, ident: {} });
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'partial' && rep.rows.some(x => x.what === 'Power' && !x.ok), 'snapshot missing a piece: partly done, listed', rep.rows);
  // a build applied with 05E: the build's copies must be equipped, else no snapshot
  Wd = world(); r = await rev(Wd, { kind: 'snapshot', cid: W1, index: 2, expect: { kinetic: '9000000000000000901' } });
  ok(!r.canRun && /not equipped/.test(r.issues[0]), 'incomplete apply (a copy not equipped): snapshot stops');
  r = await rev(Wd, { kind: 'snapshot', cid: W1, index: 2, expect: { kinetic: '9000000000000000101' } });
  ok(r.canRun && r.notes.some(x => /not guaranteed/.test(x)), 'applied build fully equipped: snapshot allowed, unsupported fields explained');

  sec('execute: equip');
  Wd = world(); r = await rev(Wd, { kind: 'equip', cid: W1, index: 1 });
  ok(r.canRun && r.notes.some(x => /no longer in your inventory/.test(x)) && r.notes.some(x => /vault or on another character/.test(x)), 'review lists the missing and the transfer items');
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'verified' && Wd.items['9000000000000000901'].eq && Wd.items['9000000000000000902'].where === W1, 'equipped, every item still owned verified on the character', rep.rows);
  ok(rep.rows.some(x => x.ok === null && /Not in your inventory/.test(x.why)), 'the dismantled item is reported, not counted as a failure');
  Wd = world({ fail: 'equip-partial' }); r = await rev(Wd, { kind: 'equip', cid: W1, index: 1 });
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'partial' && rep.rows.filter(x => x.ok === false).length === 1, 'one item not equipped: partly done', rep.rows);
  Wd = world({ fail: 'equip-plugs' }); r = await rev(Wd, { kind: 'equip', cid: W1, index: 1 });
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'partial' && rep.rows.some(x => /other plugs/.test(x.why || '')), 'equipped with other plugs: not verified', rep.rows);
  Wd = world(); r = await rev(Wd, { kind: 'equip', cid: W1, index: 2 }); ok(!r.canRun && /empty/.test(r.issues[0]), 'empty slot: nothing to equip');
  Wd = world(); r = await rev(Wd, { kind: 'equip', cid: W1, index: 1 }); Wd.items['9000000000000000902'].where = W2;   // moved after the review
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'stale' && !Wd.calls.length, 'an item moved after the review: stale, nothing sent');

  sec('execute: clear');
  Wd = world(); r = await rev(Wd, { kind: 'clear', cid: W1, index: 1 });
  ok(r.canRun && r.notes.some(x => /cannot be undone/.test(x)) && r.notes.some(x => /Nothing is dismantled/.test(x)), 'review explains irreversibility and that nothing is dismantled');
  rep = await G.execute(r, io(Wd)); ok(rep.code === 'verified' && Wd.slots[W1][1].items.every(x => x.itemInstanceId === '0') && Object.keys(Wd.items).length === 31, 'cleared, every item still in the inventory', Object.keys(Wd.items).length);
  r = await rev(Wd, { kind: 'clear', cid: W1, index: 1 }); ok(!r.canRun && /already empty/.test(r.issues[0]), 'clearing an empty slot: refused');

  sec('protection hold (ambiguous clear or overwrite)');
  { const s = storage();
    G.hold(s, MEM.owner, { cid: W1, index: 1, ids: ['9000000000000000101', '9000000000000000901'] });
    ok(G.held(s, MEM.owner).has('9000000000000000901') && !G.held(s, 'bn2:9').size, 'held for this account only');
    ok(G.held(s, MEM.owner, Date.now() + 8 * 864e5).size === 0, 'a hold expires after 7 days');
    ok(G.settle(s, MEM.owner, { known: false }) === 0 && G.held(s, MEM.owner).size === 2, 'a read without 206 settles nothing');
    ok(G.settle(s, MEM.owner, { known: true, chars: { [W2]: [{}] } }) === 0 && G.held(s, MEM.owner).size === 2, 'a read without that slot settles nothing');
    ok(G.settle(s, MEM.owner, { known: true, chars: { [W1]: [{}, {}] } }) === 1 && G.held(s, MEM.owner).size === 0, 'a complete read of that slot settles it');
    // the loadouts.js protection merge (every page reads it without loading gameloadouts.js)
    global.window = global; global.localStorage = s;
    const L = require(path.join(root, 'loadouts.js'));
    s.setItem('acctOwner', MEM.owner);
    G.hold(s, MEM.owner, { cid: W1, index: 1, ids: ['9000000000000000777'] });
    s.setItem('loIds:' + MEM.owner, '{broken');
    const ps = L.protectedSet(MEM.owner);
    ok(ps.ids.has('9000000000000000777') && !ps.known, 'held ids protect even when the build mirror is unreadable (unknown stays unknown)');
    s.setItem('loIds:' + MEM.owner, JSON.stringify({ v: 1, owner: MEM.owner, rev: 1, at: 1, ids: { '9000000000000000555': ['A build'] } }));
    const ps2 = L.protectedSet(MEM.owner);
    ok(ps2.known && ps2.ids.has('9000000000000000777') && ps2.ids.has('9000000000000000555') && /not confirmed/.test(ps2.by['9000000000000000777'][0]), 'held ids merge with saved builds, with their own reason');
    ok(!L.protectedSet('bn2:9').ids.has('9000000000000000777'), 'another account: not protected by this hold');
    G.settle(s, MEM.owner, { known: true, chars: { [W1]: [{}, {}] } });
    ok(!L.protectedSet(MEM.owner).ids.has('9000000000000000777') && L.protectedSet(MEM.owner).ids.has('9000000000000000555'), 'settled: the hold goes, builds stay'); }

  sec('prepare equip (transfer only, through the 05E planner)');
  { global.ApplyPlan = require(path.join(root, 'applyplan.js')); global.ModRules = require(path.join(root, 'modrules.js'));
    Wd = world(); Wd.items['9000000000000000905'] = { id: '9000000000000000905', hash: 1105, bucket: CHEST, where: W2, eq: true, sockets: [1] };
    Wd.slots[W1][1].items[6] = { itemInstanceId: '9000000000000000905', plugItemHashes: [] };
    const fx = await Wd.read(); const v = G.slotView(fx.game.chars[W1][1], { read: fx.read, cid: W1 });
    const t = G.prepareTargets(v);
    ok(t.want.length === 2 && t.want.every(x => x.equip === false && !x.plugs && !x.sockets) && t.left.some(x => /No longer/.test(x.why)), 'targets: the vault copy and the copy on the other Warlock, nothing equipped, the dismantled one listed', t);
    const defs = {}; for (const x of Object.values(Wd.items)) defs[x.hash] = { hash: x.hash, displayProperties: { name: 'I' + x.hash }, inventory: { tierType: 5, bucketTypeHash: x.bucket }, classType: 3 };
    const caps = Object.fromEntries(BUCKETS.map(b => [b, 10]));
    const pl = AL.plan({ target: W1, cls: 2, want: t.want, left: t.left, read: fx.read, defs, caps, vaultCap: 600, perksOn: false, owner: MEM.owner });
    ok(pl.steps.filter(s => s.status === 'apply').every(s => s.kind === 'pull' || s.kind === 'vault'), 'only transfers are planned', pl.steps.map(s => s.kind + ':' + s.status));
    ok(pl.steps.some(s => s.code === 'donor' && s.status === 'manual'), 'a copy equipped on the other Warlock is left to you (never unequipped there)');
    ok(!pl.steps.some(s => s.kind === 'equip' || s.kind === 'perk' || s.kind === 'mod'), 'no equip, perk or mod step');
    const full = AL.plan({ target: W1, cls: 2, want: t.want, left: t.left, read: fx.read, defs, caps: Object.fromEntries(BUCKETS.map(b => [b, 1])), vaultCap: 600, perksOn: false, owner: MEM.owner });
    ok(full.steps.some(s => s.code === 'room' && s.status === 'blocked') && !full.steps.some(s => s.status === 'apply' && s.kind === 'pull'), 'no room on the character: blocked, nothing moved to make room');
    const pm = G.prepareTargets({ items: [{ id: '1', where: 'postmaster', slot: 'arms', hash: 5 }, { id: '2', where: 'other', slot: 'subclass', hash: 6 }] });
    ok(!pm.want.length && pm.left.length === 2, 'Postmaster copies and subclasses are never moved'); }

  sec('classify and summary');
  ok(G.classify(new Error('Bungie request timed out after 20 s')).code === 'timeout', 'timeout');
  ok(G.classify(Object.assign(new Error('x'), { code: 1634 })).code === 'context', 'not in orbit / tower');
  ok(G.classify(Object.assign(new Error('x'), { code: 1672 })).code === 'rate', 'throttled by the game server');
  ok(G.classify(Object.assign(new Error('Unauthorized'), { code: 99 })).code === 'auth', 'auth');
  ok(G.classify(Object.assign(new Error('Bungie API returned HTTP 502'), { ambiguous: true, http: 502 })).code === 'network', 'an unreadable answer (gateway page) is ambiguous, not a refusal');
  { Wd = world(); r = await rev(Wd, { kind: 'clear', cid: W1, index: 0 }); const IO = io(Wd); IO.write = async (p, b) => { Wd.calls.push([p, b]); throw Object.assign(new Error('Bungie API returned HTTP 502'), { ambiguous: true, http: 502 }); };
    rep = await G.execute(r, IO); ok(rep.code === 'unconfirmed' && Wd.calls.length === 1 && rep.reads === 4, 'lost answer, slot unchanged: unconfirmed after the full read back, never resent', [rep.code, rep.reads]); }
  { Wd = world(); r = await rev(Wd, { kind: 'clear', cid: W1, index: 0 }); const IO = io(Wd); IO.write = async (p, b) => { await Wd.write(p, b); throw Object.assign(new Error('Bungie API returned HTTP 502'), { ambiguous: true }); };
    rep = await G.execute(r, IO); ok(rep.code === 'verified' && Wd.calls.length === 1, 'lost answer after Bungie applied it: verified by the read back'); }
  { Wd = world(); r = await rev(Wd, { kind: 'clear', cid: W1, index: 0 }); rep = await G.execute(r, io(Wd));
    const sum = JSON.stringify(G.summary(rep, { cls: 2 }));
    ok(!/900000000000000|2305843009|bn1|4611686/.test(sum) && /In-game slot 1: Clear slot/.test(sum), 'summary: no instance, character or membership ids', sum.slice(0, 200)); }

  // 05H hotfix: more slots in Bungie's answer than the manifest constant: never "20 of 10"
  { const g = { known: true, chars: { C1: Array.from({ length: 20 }, (_, k) => ({ index: k, nameHash: 0, colorHash: 0, iconHash: 0, items: [], empty: true })) } };
    const st = G.strip(g, 'C1', { known: true, count: 10 }, {});
    ok(st.max === 20 && st.manifestMax === 10 && st.overManifest && st.slots.length === 20 && !st.slots.some(x => x.state === 'locked'), 'more slots than the manifest count: Bungie\'s 20 are used, none drawn locked', { max: st.max, n: st.slots.length });
    const st2 = G.strip({ known: true, chars: { C1: g.chars.C1.slice(0, 4) } }, 'C1', { known: true, count: 10 }, {});
    ok(st2.max === 10 && !st2.overManifest && st2.slots.filter(x => x.state === 'locked').length === 6, 'fewer slots than the manifest: the rest drawn locked as before'); }

  // 05L release safety (deep scan, owner approved wording and reporting rule): the artifact in a slot
  sec('artifact in a slot: wording, naming and the read back never says the artifact perk selection is verified');
  { const ART = 1506418338, ART_ID = '9000000000000000777';
    const withArtifact = (Wd, o) => { o = o || {};
      Wd.items[ART_ID] = { id: ART_ID, hash: 7001, bucket: ART, where: W1, eq: true, sockets: [71, 72] };
      if (o.hideFromRead){ const prof = Wd.profile; Wd.profile = opts => { const p = prof(opts); p.characterEquipment.data[W1].items = p.characterEquipment.data[W1].items.filter(x => x.itemInstanceId !== ART_ID); return p; }; }
      Wd.slots[W1][0].items.push({ itemInstanceId: ART_ID, plugItemHashes: [71, 72] });
      const w = Wd.write;
      Wd.write = async (pth, body) => { await w(pth, body); if (pth.split('/')[4] === 'SnapshotLoadout' && String(body.characterId) === W1) Wd.slots[W1][body.loadoutIndex].items.push({ itemInstanceId: ART_ID, plugItemHashes: [71, 72] }); };
      return Wd; };
    const ARTW = G.ART_WORD, has = (r, t) => r.notes.includes(t);
    ok(G.CORE[ART] === 'artifact' && G.LABEL.artifact === 'Artifact', 'the artifact bucket is named');
    ok(ARTW.equip === 'This slot also includes the artifact. Equipping it may change which artifact perks are selected on this character.' && ARTW.snapshot === 'This also saves your current artifact perk selection in the slot.' &&
       ARTW.overwrite === "This replaces the slot's saved artifact perk selection with your current one. It cannot be undone in game." && ARTW.clear === 'This also removes the artifact perk selection saved in the slot.' &&
       ARTW.plan === "Your build's artifact perks are a plan in this app. The slot saves the artifact perks that are selected in game right now, not the planned ones.", 'the approved sentences are exact');
    let Wd = withArtifact(world()), r, rep;
    { const f = await Wd.read(); const v = G.slotView(f.game.chars[W1][0], { read: f.read, cid: W1 }); ok(v.items.some(x => x.slot === 'artifact') && v.missing === 0, 'an artifact entry the read lists is named Artifact and not missing', v.items.map(x => x.slot)); }
    r = await rev(Wd, { kind: 'equip', cid: W1, index: 0 }); ok(r.artifact === true && has(r, ARTW.equip), 'Equip names the artifact');
    r = await rev(Wd, { kind: 'clear', cid: W1, index: 0 }); ok(r.artifact === true && has(r, ARTW.clear), 'Clear names the artifact');
    r = await rev(Wd, { kind: 'snapshot', cid: W1, index: 0, overwrite: true, ident: { nameHash: 12 } }); ok(r.artifact === true && has(r, ARTW.overwrite) && !has(r, ARTW.snapshot), 'Overwrite names the artifact');
    r = await rev(Wd, { kind: 'snapshot', cid: W1, index: 2, ident: { nameHash: 13, iconHash: 22, colorHash: 31 } }); ok(r.artifact === true && has(r, ARTW.snapshot), 'Save to an empty slot names the artifact (an artifact is equipped)');
    r = await rev(Wd, { kind: 'ident', cid: W1, index: 0, ident: { nameHash: 12 } }); ok(r.artifact === false && !r.notes.some(n => /artifact/i.test(n)), 'Edit name, icon and color has no artifact sentence');
    Wd = withArtifact(world()); r = await rev(Wd, { kind: 'snapshot', cid: W1, index: 2, ident: { nameHash: 13, iconHash: 22, colorHash: 31 } }); rep = await G.execute(r, io(Wd));
    ok(rep.code === 'verified' && rep.artifactUnconfirmed === true && /Unconfirmed/.test(rep.why) && rep.rows.some(x => x.what === 'Artifact perk selection' && x.ok === null && /Not confirmed/.test(x.why)), 'Snapshot: the rest verified, the artifact perk selection Unconfirmed', JSON.stringify(rep.rows.map(x => [x.what, x.ok])));
    Wd = withArtifact(world()); r = await rev(Wd, { kind: 'equip', cid: W1, index: 0 }); rep = await G.execute(r, io(Wd));
    ok(rep.rows.some(x => x.what === 'Artifact perk selection' && x.ok === null), 'Equip: the artifact perk selection Unconfirmed', JSON.stringify(rep.rows.map(x => [x.what, x.ok])));
    Wd = withArtifact(world()); r = await rev(Wd, { kind: 'clear', cid: W1, index: 0 }); rep = await G.execute(r, io(Wd));
    ok(rep.rows.some(x => x.what === 'Artifact perk selection' && x.ok === null), 'Clear: the artifact perk selection Unconfirmed', JSON.stringify(rep.rows.map(x => [x.what, x.ok])));
    Wd = withArtifact(world(), { hideFromRead: true }); r = await rev(Wd, { kind: 'equip', cid: W1, index: 0 });
    ok(r.artifact === false && r.artUnsure === true && has(r, ARTW.unsure) && !has(r, ARTW.equip) && !r.notes.some(n => /This slot also includes the artifact/.test(n)), 'an entry the read cannot place: a generic uncertainty, never called the artifact', JSON.stringify(r.notes));
    rep = await G.execute(r, io(Wd)); ok(rep.rows.some(x => x.what === 'Unidentified items' && x.ok === null) && rep.unsureUnconfirmed === true && !rep.artifactUnconfirmed && !rep.rows.some(x => /artifact/i.test(x.what)) && !/artifact perk selection is/i.test(rep.why), 'an entry the read cannot place: the read back stays Unconfirmed, named generically, never the artifact');
    // a dismantled (missing) item is not an artifact: generic uncertainty only
    Wd = world(); r = await rev(Wd, { kind: 'equip', cid: W1, index: 1 });
    ok(r.canRun && r.artifact === false && r.artUnsure === true && has(r, ARTW.unsure) && !has(r, ARTW.equip), 'a missing item: not labelled an artifact, generic uncertainty shown', JSON.stringify(r.notes));
    // an item the read lists in a bucket the app does not know: unknown, not an artifact
    { const UID = '9000000000000000888'; Wd = world(); Wd.items[UID] = { id: UID, hash: 7002, bucket: 999999, where: W1, eq: false, sockets: [] };
      Wd.slots[W1][0].items.push({ itemInstanceId: UID, plugItemHashes: [] });
      const f = await Wd.read(); const v = G.slotView(f.game.chars[W1][0], { read: f.read, cid: W1 });
      r = await rev(Wd, { kind: 'clear', cid: W1, index: 0 });
      ok(r.artifact === false && r.artUnsure === true && has(r, ARTW.unsure) && !has(r, ARTW.clear), 'an unrecognized item: generic uncertainty, no artifact sentence', JSON.stringify([v.items.map(x => x.slot), r.notes]));
      rep = await G.execute(r, io(Wd)); ok(rep.rows.some(x => x.what === 'Unidentified items' && x.ok === null) && !rep.rows.some(x => x.what === 'Artifact perk selection'), 'an unrecognized item: the read back reports Unconfirmed, generically'); }
    // a slot with only known gear and nothing missing carries neither sentence
    Wd = world(); r = await rev(Wd, { kind: 'clear', cid: W1, index: 0 }); ok(r.artifact === false && r.artUnsure === false && !r.notes.some(n => /artifact/i.test(n)), 'ordinary gear only: no artifact and no uncertainty sentence', JSON.stringify(r.notes));
    // a read back that is unavailable stays Unconfirmed, never verified
    Wd = withArtifact(world()); r = await rev(Wd, { kind: 'equip', cid: W1, index: 0 }); { const x = io(Wd); x.fresh = async () => { const f = await Wd.read(); if (Wd.calls.length) f.game = { known: false, chars: {} }; return f; };
      rep = await G.execute(r, x); ok(rep.code !== 'verified' && !rep.artifactUnconfirmed, 'read back unavailable: never reported verified, never a bare artifact claim', rep.code); }
    Wd = world(); r = await rev(Wd, { kind: 'equip', cid: W1, index: 0 }); ok(r.artifact === false && !r.notes.some(n => /artifact/i.test(n)), 'no artifact data: no artifact sentence');
    r = await rev(Wd, { kind: 'snapshot', cid: W1, index: 2, ident: { nameHash: 13, iconHash: 22, colorHash: 31 } }); rep = await G.execute(r, io(Wd));
    ok(!rep.rows.some(x => x.what === 'Artifact perk selection'), 'no artifact data: no artifact row'); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
