// inventory.js (05M Phase 1): the display model for accepted changes. Pure: fake storage, clock and account.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const make = require('../inventory.js');
let fails = 0, n = 0;
const check = (c, m, x) => { n++; if (!c){ fails++; console.log('FAIL ' + m + (x === undefined ? '' : '  ' + JSON.stringify(x))); } else console.log('ok   ' + m); };
const C1 = '501', C2 = '502', VAULT = 138197802, KIN = 1498876634, PM = 215593132, ARM = 3448274439;
const T = s => new Date(Date.UTC(2026, 11, 22, 10, 0, s)).toISOString();

function world(){
  const mem = new Map();
  const w = { now: 1e12, owner: '100:100001', mem };
  w.m = make({ store: { get: k => mem.has(k) ? mem.get(k) : null, set: (k, v) => mem.set(k, v), del: k => mem.delete(k) }, owner: () => w.owner, now: () => w.now });
  w.events = []; w.m.on((t, i) => w.events.push([t, i]));
  return w;
}
// items: { id: place } with places 'v', character id, id*, p:id. opts.locked: ids, opts.bucket: { id: hash }
function answer(mint, items, opts = {}){
  const inv = { [C1]: { items: [] }, [C2]: { items: [] } }, eq = { [C1]: { items: [] }, [C2]: { items: [] } }, vault = [];
  for (const [id, place] of Object.entries(items)){
    const slot = (opts.bucket || {})[id] || KIN;
    const x = { itemHash: 100 + +id, itemInstanceId: id, quantity: 1, state: (opts.locked || []).includes(id) ? 1 : 0, bucketHash: place === 'v' ? VAULT : place.startsWith('p:') ? PM : slot };
    if (place === 'v') vault.push(x); else if (place.endsWith('*')) eq[place.slice(0, -1)].items.push(x); else inv[place.replace('p:', '')].items.push(x);
  }
  return { responseMintedTimestamp: mint === null ? undefined : T(mint), profileInventory: { data: { items: vault } }, characterInventories: { data: inv }, characterEquipment: { data: eq }, itemComponents: { tag: 'mint ' + mint } };
}
function where(p){
  const out = {};
  for (const x of p.profileInventory.data.items) out[x.itemInstanceId] = 'v';
  for (const [c, v] of Object.entries(p.characterInventories.data)) for (const x of v.items) out[x.itemInstanceId] = x.bucketHash === PM ? 'p:' + c : c;
  for (const [c, v] of Object.entries(p.characterEquipment.data)) for (const x of v.items) out[x.itemInstanceId] = c + '*';
  return out;
}
const count = (p, id) => [].concat(p.profileInventory.data.items, ...Object.values(p.characterInventories.data).map(v => v.items), ...Object.values(p.characterEquipment.data).map(v => v.items)).filter(x => x.itemInstanceId === id).length;
const W = (op, itemId, characterId, more) => ({ op, body: Object.assign({ itemId, characterId }, more) });
const vaultIt = (w, id, cid) => w.m.accept(W('TransferItem', id, cid, { transferToVault: true }), { owner: w.owner, bucket: KIN });
const pull = (w, id, cid) => w.m.accept(W('TransferItem', id, cid, { transferToVault: false }), { owner: w.owner, bucket: KIN });
const equip = (w, id, cid) => w.m.accept(W('EquipItem', id, cid), { owner: w.owner, bucket: KIN });
const lock = (w, id, cid, state) => w.m.accept(W('SetLockState', id, cid, { state }), { owner: w.owner });
const M = '100001';
const draw = (w, a) => { w.m.observe(a, M); return w.m.view(a, M); };

{ // a late answer, then Bungie catching up, then older and newer
  const w = world(), a10 = answer(10, { 1: C1, 2: C1 });
  draw(w, a10); vaultIt(w, '1', C1);
  const v = draw(w, a10);
  check(where(v)['1'] === 'v' && where(v)['2'] === C1, 'accepted transfer is drawn over a late answer', where(v));
  check(where(a10)['1'] === C1 && !a10.d2ccView, 'the raw answer is never changed', where(a10));
  check(v.profileInventory.data.items[0].bucketHash === VAULT && w.m.waiting('1') && w.m.open('1') && !w.m.open('2'), 'vault bucket, waiting and open only for that copy');
  draw(w, answer(20, { 1: 'v', 2: C1 }));
  check(!w.m.waiting('1'), 'shown by Bungie: no longer waiting');
  check(where(draw(w, a10))['1'] === 'v', 'an older answer afterwards is replaced by the newer whole answer');
  check(draw(w, a10).itemComponents.tag === 'mint 20', 'whole answers only: no mixing of components');
  check(where(draw(w, answer(30, { 1: C2, 2: C1 })))['1'] === C2, 'a later move from outside is drawn');
}
{ // two items, one caught up
  const w = world(); draw(w, answer(10, { 1: C1, 2: C1 }));
  vaultIt(w, '1', C1); vaultIt(w, '2', C1);
  const v = draw(w, answer(20, { 1: 'v', 2: C1 }));
  check(where(v)['1'] === 'v' && where(v)['2'] === 'v', 'a half caught-up answer keeps the other transfer', where(v));
}
{ // counts and duplicates
  const w = world(); draw(w, answer(10, { 1: C1, 3: 'v' })); vaultIt(w, '1', C1);
  const v = draw(w, answer(10, { 1: C1, 3: 'v' }));
  check(v.profileInventory.data.items.length === 2 && count(v, '1') === 1, 'vault count includes the item, once', v.profileInventory.data.items.length);
}
{ // missing from an answer is not elsewhere
  const w = world(); draw(w, answer(10, { 1: C1, 2: C1 })); vaultIt(w, '1', C1);
  const v = draw(w, answer(20, { 2: C1 }));
  check(where(v)['1'] === 'v' && w.m.count() === 1, 'an item Bungie leaves out stays where it was accepted', where(v));
}
{ // equip: swap, both or neither
  const w = world(), a = answer(10, { 1: C1, 9: C1 + '*' });
  draw(w, a); equip(w, '1', C1);
  const v = draw(w, a);
  check(where(v)['1'] === C1 + '*' && where(v)['9'] === C1, 'equip moves the old weapon back to the character', where(v));
  check(w.m.open('9') && !w.m.waiting('9'), 'the displaced weapon is protected from Make room and cleanup');
  check(where(draw(w, answer(20, { 1: C1 + '*', 9: C1 })))['1'] === C1 + '*' && where(draw(w, a))['1'] === C1 + '*', 'older answer does not bring the old weapon back');
  check(where(draw(w, answer(30, { 1: C1, 9: C1 + '*' })))['9'] === C1 + '*', 'a newer external equip is drawn');
}
{ // equip B then C before Bungie shows either
  const w = world(), a = answer(10, { 1: C1, 2: C1, 9: C1 + '*' });
  draw(w, a); equip(w, '1', C1); equip(w, '2', C1);
  const v = draw(w, answer(20, { 1: C1, 2: C1, 9: C1 + '*' }));
  check(where(v)['2'] === C1 + '*' && where(v)['1'] === C1 && where(v)['9'] === C1, 'two equips: the last one is worn, A is not taken for a stranger', where(v));
  const half = draw(w, answer(30, { 1: C1 + '*', 2: C1, 9: C1 }));
  check(where(half)['2'] === C1 + '*' && where(half)['1'] === C1, 'and the first equip arriving late does not win', where(half));
}
{ // equip B then C: the replaced one settles too
  const w = world(), a = answer(10, { 1: C1, 2: C1, 9: C1 + '*' });
  draw(w, a); equip(w, '1', C1); equip(w, '2', C1);
  check(w.events.some(e => e[0] === 'replaced' && e[1].item === '1'), 'the replaced equip is announced');
  draw(w, answer(20, { 1: C1, 2: C1 + '*', 9: C1 }));
  check(!w.m.waiting('1') && !w.m.waiting('2') && w.m.unsettled() === 0, 'once Bungie shows the last one, neither is waiting', [w.m.waiting('1'), w.m.waiting('2'), w.m.unsettled()]);
  w.now += 181000; check(w.m.expire().length === 0, 'and neither is reported as never shown');
  const w2 = world(); draw(w2, a); equip(w2, '1', C1); equip(w2, '2', C1); w2.m.verified('2', 'EquipItem');
  check(w2.m.unsettled() === 0, 'the same when the last one is verified by a single item read');
}
{ // equip B (displaces A), vault A, then B is verified: A's own move is still unconfirmed
  const w = world(), a = answer(10, { 1: C1, 9: C1 + '*' }); draw(w, a); equip(w, '1', C1); vaultIt(w, '9', C1);
  w.m.verified('1', 'EquipItem');
  check(w.m.waiting('9') && w.m.unsettled() === 1, 'verifying the equip does not verify a later move of the displaced item', [w.m.waiting('9'), w.m.unsettled()]);
  w.now += 181000; const gone = w.m.expire();
  check(gone.some(g => g.item === '9' && !g.verified), 'so it is still reported if Bungie never shows it', gone);
}
{ // equip B then C, and C is never shown
  const w = world(), a = answer(10, { 1: C1, 2: C1, 9: C1 + '*' }); draw(w, a); equip(w, '1', C1); equip(w, '2', C1);
  w.now += 181000; const gone = w.m.expire();
  check(gone.find(g => g.item === '1').replaced && !gone.find(g => g.item === '2').replaced && w.m.count() === 0, 'at expiry the replaced equip is marked as replaced and nothing stays pending', gone);
}
{ // a third weapon equipped elsewhere
  const w = world(); draw(w, answer(10, { 1: C1, 7: C1, 9: C1 + '*' })); equip(w, '1', C1);
  const early = draw(w, answer(15, { 1: C1, 7: C1 + '*', 9: C1 }));
  check(where(early)['1'] === C1 + '*' && w.m.count() === 1, 'a swap made in game just before our equip is not taken for a later change', where(early));
  w.now += 31000;
  const v = draw(w, answer(20, { 1: C1, 7: C1 + '*', 9: C1 }));
  check(where(v)['7'] === C1 + '*' && where(v)['1'] === C1 && w.events.some(e => e[0] === 'external'), 'another weapon equipped outside wins and is reported', where(v));
}
{ // equip B (displaces A), then vault A
  const w = world(), a = answer(10, { 1: C1, 9: C1 + '*' });
  draw(w, a); equip(w, '1', C1); vaultIt(w, '9', C1);
  const v = draw(w, answer(20, { 1: C1, 9: C1 + '*' }));
  check(where(v)['9'] === 'v' && where(v)['1'] === C1 + '*', 'the displaced weapon can be vaulted while the reads still wear it', where(v));
}
{ // two legs of a character to character move, and a half way answer
  const w = world(); draw(w, answer(10, { 1: C1 })); vaultIt(w, '1', C1); pull(w, '1', C2);
  for (const [mint, at] of [[10, C1], [20, 'v']]) check(where(draw(w, answer(mint, { 1: at })))['1'] === C2, 'character move drawn over an answer showing ' + at);
}
{ // round trip: a pre-write answer already matches the end, so it proves nothing
  const w = world(); draw(w, answer(10, { 1: C1 })); vaultIt(w, '1', C1); pull(w, '1', C1);
  draw(w, answer(20, { 1: C1 }));
  check(where(draw(w, answer(30, { 1: 'v' })))['1'] === C1 && w.m.count() === 1, 'A to vault to A: the middle state arriving late is not believed');
}
{ // no baseline (a page that has not read the profile, e.g. tap to move there)
  const w = world(); vaultIt(w, '1', C1);
  check(where(w.m.view(answer(10, { 1: C1 }), M))['1'] === 'v', 'entry made without a read still draws');
  const w2 = world(); w2.m.accept(W('TransferItem', '1', C1, { transferToVault: false }), { owner: w2.owner });
  check(w2.m.count() === 0, 'a move to a character with no known slot is not guessed');
}
{ // lock
  const w = world(), a = answer(10, { 1: 'v', 2: 'v' }); draw(w, a); lock(w, '1', C1, true);
  const v = draw(w, a);
  check(v.profileInventory.data.items[0].state === 1 && v.profileInventory.data.items[1].state === 0 && !a.profileInventory.data.items[0].state, 'lock drawn on that copy only');
  draw(w, answer(20, { 1: 'v', 2: 'v' }, { locked: ['1'] }));
  check(draw(w, a).profileInventory.data.items[0].state === 1, 'older answer keeps it locked');
  check(draw(w, answer(30, { 1: 'v', 2: 'v' })).profileInventory.data.items[0].state === 0, 'a newer unlock from outside is drawn');
  const w2 = world(); draw(w2, a); lock(w2, '1', C1, true); lock(w2, '1', C1, false);
  check(draw(w2, answer(20, { 1: 'v', 2: 'v' }, { locked: ['1'] })).profileInventory.data.items[0].state === 0, 'lock then unlock: a late locked answer is not believed');
}
{ // postmaster pull
  const w = world(), a = answer(10, { 1: 'p:' + C1 }); draw(w, a);
  w.m.accept(W('PullFromPostmaster', '1', C1), { owner: w.owner, bucket: KIN });
  check(where(draw(w, a))['1'] === C1, 'a pulled item does not return to the postmaster');
}
{ // verified: not waiting, still protected
  const w = world(), a = answer(10, { 1: C1, 9: C1 + '*' }); draw(w, a); equip(w, '1', C1);
  check(w.m.unsettled() === 1, 'an open change is worth another read');
  w.m.verified('1', 'EquipItem');
  check(w.m.unsettled() === 0 && w.m.count() === 1, 'once verified nothing more is read for it');
  check(!w.m.waiting('1') && where(draw(w, a))['1'] === C1 + '*', 'verified by another read: mark goes, a late profile still does not undo it');
}
{ // three minutes, then Bungie
  const w = world(), a = answer(10, { 1: C1 }); draw(w, a); vaultIt(w, '1', C1);
  w.now += 179000; check(where(draw(w, a))['1'] === 'v', 'still pending just before 3 minutes');
  w.now += 2000;
  check(where(draw(w, a))['1'] === C1 && !w.m.open('1') && !w.m.waiting('1'), 'after 3 minutes Bungie\'s answer is drawn');
  const gone = w.m.expire();
  check(gone.length === 1 && w.events.some(e => e[0] === 'expired'), 'and it is reported as unresolved, not as verified', gone);
}
{ // older answers are not refused for ever
  const w = world(); draw(w, answer(100, { 1: C1 })); w.now += 301000;
  check(where(draw(w, answer(50, { 1: 'v' })))['1'] === 'v', 'after 5 minutes an older answer is taken');
  const w2 = world(); draw(w2, answer(100, { 1: C1 }));
  check(where(draw(w2, answer(null, { 1: 'v' })))['1'] === 'v', 'an answer with no mint time is drawn as is, never kept as the baseline');
  check(where(draw(w2, answer(90, { 1: 'v' })))['1'] === C1, 'the baseline is still the minted one');
  check(where(draw(w2, answer(100, { 1: 'v' })))['1'] === 'v', 'an equal mint time is drawn as is');
}
{ // partial answers, other players, unknown writes, the switch
  const w = world(); draw(w, answer(10, { 1: C1 })); vaultIt(w, '1', C1);
  const partial = { responseMintedTimestamp: T(5), characterInventories: { data: {} } };
  check(w.m.view(partial, M) === partial, 'a partial answer is left alone');
  const other = answer(10, { 1: C1 });
  check(w.m.view(other, '999999') === other && where(other)['1'] === C1, 'another player\'s profile is never touched');
  w.m.observe(answer(90, { 1: C2 }), '999999'); check(w.m.count() === 1, 'nor observed');
  check(w.m.accept(W('TransferItem', '0', C1, { transferToVault: true }), { owner: w.owner }) === null, 'a stack is never recorded');
  check(w.m.accept(W('InsertSocketPlugFree', '1', C1), { owner: w.owner }) === null, 'nor a perk change');
  check(w.m.accept(W('TransferItem', '1', C1, { transferToVault: true }), { owner: '200:2' }) === null, 'nor a write started under another account');
  w.mem.set('invModel', '0');
  const a = answer(10, { 1: C1 });
  check(w.m.view(a, M) === a && !w.m.open('1'), 'invModel = 0 draws Bungie\'s answers as they are');
}
{ // accounts
  const w = world(), a = answer(10, { 1: C1 }); draw(w, a); vaultIt(w, '1', C1);
  w.owner = '200:200002';
  check(!w.m.open('1') && w.m.count() === 0 && w.m.view(a, M) === a, 'nothing of one account is seen by another');
  w.owner = '200:100001';
  check(where(w.m.view(answer(5, { 1: C1 }), M))['1'] === C1, 'the other account does not inherit the newest answer either');
  w.owner = '100:100001'; w.m.clear();
  check(!w.mem.has('invLedger') && where(draw(w, a))['1'] === C1, 'clear deletes the ledger and the remembered answer');
}
{ // a shown change outlives its 3 minutes on a page that still holds the older answer
  const w = world(), a10 = answer(10, { 1: C1 }); draw(w, a10); vaultIt(w, '1', C1); lock(w, '1', C1, true);
  w.m.observe(answer(20, { 1: 'v' }, { locked: ['1'] }), M);   // a follow-up read, which pages do not draw from
  check(w.events.some(e => e[0] === 'shown'), 'a later read showing it is announced');
  w.now += 181000; check(w.m.expire().length === 0 && w.m.count() === 0, 'it leaves the ledger without being reported');
  const again = w.m.view(a10, M);
  check(where(again)['1'] === 'v' && again.profileInventory.data.items[0].state === 1, 'and drawing the older answer again does not undo it', where(again));
  check(where(draw(w, answer(30, { 1: C1 })))['1'] === C1, 'a newer answer still wins');
  w.now += 301000; check(where(w.m.view(a10, M))['1'] === C1, 'drawing an old answer again never goes back past a newer one, however late');
}
{ // equip B, then equip A back before Bungie shows either
  const w = world(), a = answer(10, { 1: C1, 9: C1 + '*' }); draw(w, a); equip(w, '1', C1); equip(w, '9', C1);
  draw(w, a);
  const mid = draw(w, answer(20, { 1: C1 + '*', 9: C1 }));
  check(where(mid)['9'] === C1 + '*' && where(mid)['1'] === C1, 'the middle state arriving late does not put B back on', where(mid));
}
{ // ordering: a shown change kept in memory must not be drawn over a later one, even after the ledger's numbering restarts
  const w = world(), a10 = answer(10, { 1: C1, 2: C1, 9: C1 + '*' }); draw(w, a10); equip(w, '1', C1);
  w.m.observe(answer(20, { 1: C1 + '*', 2: C1, 9: C1 }), M);
  w.now += 181000; w.m.expire();
  check(!w.mem.has('invLedger'), 'the ledger is empty again');
  equip(w, '2', C1);
  const v = where(w.m.view(a10, M));
  check(v['2'] === C1 + '*' && v['1'] === C1, 'the later equip is drawn over the earlier shown one', v);
}
// An answer older than the write can show the very state the write asks for (the item was there before). It proves nothing.
const still = (w, id) => w.m.waiting(id) && w.m.unsettled() === 1;
{ // A: transfer (independent review of 5b9fd734)
  const w = world(), a10 = answer(10, { 1: C1 }); draw(w, a10); vaultIt(w, '1', C1);
  const v = draw(w, answer(5, { 1: 'v' }));
  check(where(v)['1'] === 'v' && still(w, '1'), 'A: an older answer showing the destination does not settle a transfer', [where(v), w.m.waiting('1'), w.m.unsettled()]);
  check(where(draw(w, a10))['1'] === 'v', 'A: and the late answer after it is still drawn over', where(draw(w, a10)));
  draw(w, answer(20, { 1: 'v' })); check(!w.m.waiting('1'), 'A: a newer answer showing it does settle it');
}
{ // B: lock
  const w = world(), a10 = answer(10, { 1: 'v' }); draw(w, a10); lock(w, '1', C1, true);
  const v = draw(w, answer(5, { 1: 'v' }, { locked: ['1'] }));
  check(v.profileInventory.data.items[0].state === 1 && still(w, '1'), 'B: an older locked answer does not settle a lock', [v.profileInventory.data.items[0].state, w.m.waiting('1'), w.m.unsettled()]);
  check(draw(w, a10).profileInventory.data.items[0].state === 1, 'B: and the item stays locked');
  draw(w, answer(20, { 1: 'v' }, { locked: ['1'] })); check(!w.m.waiting('1'), 'B: a newer locked answer settles it');
}
{ // equip and Postmaster pull follow the same rule
  const w = world(), a = answer(10, { 1: C1, 9: C1 + '*' }); draw(w, a); equip(w, '1', C1);
  const v = draw(w, answer(5, { 1: C1 + '*', 9: C1 }));
  check(where(v)['1'] === C1 + '*' && w.m.waiting('1') && where(draw(w, a))['1'] === C1 + '*', 'an older equipped answer does not settle an equip', where(draw(w, a)));
  const w2 = world(), p = answer(10, { 1: 'p:' + C1 }); draw(w2, p);
  w2.m.accept(W('PullFromPostmaster', '1', C1), { owner: w2.owner, bucket: KIN });
  draw(w2, answer(5, { 1: C1 }));
  check(still(w2, '1') && where(draw(w2, p))['1'] === C1, 'nor does an older answer settle a Postmaster pull', where(draw(w2, p)));
}
{ // older than the newest answer seen, though newer than the write's own starting point
  const w = world(); draw(w, answer(10, { 1: C1 })); vaultIt(w, '1', C1);
  w.m.observe(answer(20, { 1: C1 }), M);      // a follow-up read: Bungie has not caught up
  w.m.observe(answer(15, { 1: 'v' }), M);     // then a replayed one from in between
  check(still(w, '1'), 'an answer older than the newest seen settles nothing');
  w.m.observe(answer(15, { 1: C2 }), M);
  check(w.m.count() === 1, 'and drops nothing either');
}
{ // the starting point is the newest answer anyone has seen, not only what this page drew
  const w = world(); w.m.observe(answer(10, { 1: C1 }), M); vaultIt(w, '1', C1);
  w.m.observe(answer(7, { 1: 'v' }), M);
  check(still(w, '1'), 'a read seen but never drawn still sets the starting point');
  const w2 = world(); w2.m.accept(W('TransferItem', '1', C1, { transferToVault: true }), { owner: w2.owner, bucket: KIN, mint: Date.parse(T(30)) });
  w2.m.observe(answer(20, { 1: 'v' }), M);
  check(still(w2, '1'), 'nor one older than the mint time the caller has seen');
  w2.m.observe(answer(31, { 1: 'v' }), M);
  check(!w2.m.waiting('1'), 'a newer one settles it');
  const w3 = world(); vaultIt(w3, '1', C1);
  w3.m.observe(answer(20, { 1: 'v' }), M);
  check(still(w3, '1'), 'with nothing to compare against, no profile answer settles it: verification or 3 minutes end it');
  w3.m.verified('1', 'TransferItem'); check(!w3.m.waiting('1'), 'and independent verification still does');
}
{ // what was seen is stored, not held by one page: two pages on one browser
  const a = world(), b = world(); b.m.env.store = a.m.env.store;
  draw(a, answer(10, { 1: C1 })); vaultIt(a, '1', C1); a.m.observe(answer(20, { 1: C1 }), M);
  b.m.observe(answer(15, { 1: 'v' }), M);
  check(still(a, '1'), 'another page\'s replayed answer settles nothing either', [a.m.waiting('1'), a.m.unsettled()]);
}
{ // a replay after an idle spell must not lower the starting point of the next write
  const a = world(); draw(a, answer(10, { 1: C1 })); a.now += 301000;
  const b = world(); b.m.env.store = a.m.env.store; b.now = a.now;
  draw(b, answer(3, { 1: C1 })); vaultIt(b, '1', C1); b.m.observe(answer(5, { 1: 'v' }), M);
  check(still(b, '1'), 'an idle spell later, an answer older than one seen before still settles nothing', [b.m.waiting('1'), b.m.unsettled()]);
  b.m.observe(answer(11, { 1: 'v' }), M); check(!b.m.waiting('1'), 'a newer one settles it');
  const c = world(); draw(c, answer(100, { 1: C1 })); c.now += 3601000;
  const d = world(); d.m.env.store = c.m.env.store; d.now = c.now;
  draw(d, answer(3, { 1: C1 })); vaultIt(d, '1', C1); d.m.observe(answer(5, { 1: 'v' }), M);
  check(!d.m.waiting('1'), 'after an hour the old mint time is forgotten, so a clock that went back cannot block for ever');
}
{ // a change really made elsewhere still comes through, and the remembered mint time does not outlive its use
  const w = world(); draw(w, answer(10, { 1: C1 })); vaultIt(w, '1', C1);
  check(where(draw(w, answer(20, { 1: C2 })))['1'] === C2, 'a newer answer with a third place (moved in DIM) is drawn');
  w.now += 301000; vaultIt(w, '1', C2); w.m.observe(answer(5, { 1: C2 }), M);
  check(w.mem.has('invLedger'), 'the change is pending');
  w.m.clear(); check(![...w.mem.keys()].some(k => k.startsWith('inv') && k !== 'invModel'), 'clear leaves nothing of the model behind', [...w.mem.keys()]);
}
{ // storage that fails
  const w = world(); const a = answer(10, { 1: C1 }); draw(w, a);
  w.m.env.store.set = () => { throw new Error('quota'); };
  let threw = false; try { vaultIt(w, '1', C1); draw(w, a); } catch { threw = true; }
  check(!threw && where(draw(w, a))['1'] === C1, 'full storage: no error, Bungie\'s answer is drawn');
  w.mem.set('invLedger', '{broken'); check(where(draw(w, a))['1'] === C1, 'a damaged ledger is ignored');
}
{ // follow-up read budget and pending patches
  const w = world(); let got = 0; for (let i = 0; i < 10; i++) if (w.m.claimRead(6)) got++;
  check(got === 6, 'at most 6 follow-up reads in 3 minutes', got);
  w.now += 181000; check(w.m.claimRead(6), 'then more are allowed');
  draw(w, answer(10, { 1: C1, 9: C1 + '*' })); equip(w, '1', C1); lock(w, '1', C1, true);
  const p = w.m.pending('1'), q = w.m.pending('9');
  check(p.where === C1 && p.equipped === true && p.locked === true && q.where === C1 && q.equipped === false, 'pending patch for pages that keep their own records', [p, q]);
}

{ // evidence: which later answers can prove a write (docs/05m-verification-evidence.md)
  const B = (itemId, characterId, more) => Object.assign({ itemId, characterId }, more);
  const eq = (w, id, c = C1) => w.m.starting('EquipItem', B(id, c)), lk = (w, id, state) => w.m.starting('SetLockState', B(id, C1, { state }));
  const toV = (w, id, c = C1) => w.m.starting('TransferItem', B(id, c, { transferToVault: true })), toC = (w, id, c) => w.m.starting('TransferItem', B(id, c, { transferToVault: false }));
  const see = (w, mint, items, opts) => { const a = answer(mint, items, opts); w.m.noted(a, M); return a; };
  let w = world();
  check(eq(w, '1').ev === 'none', 'evidence: nothing read yet: nothing to compare with');
  w = world(); see(w, 10, { 1: C1, 2: C1 + '*', 3: 'v', 4: 'p:' + C1 });
  check(eq(w, '1').ev === 'new' && eq(w, '2').ev === 'repeat' && eq(w, '9').ev === 'none', 'evidence: shown different, shown the same, not shown');
  w = world(); see(w, 10, { 1: C1, 2: C1 + '*', 3: 'v', 4: 'p:' + C1 }, { locked: ['3'] });
  check(lk(w, '1', true).ev === 'new' && lk(w, '3', true).ev === 'repeat' && toV(w, '1').ev === 'new' && toV(w, '3').ev === 'repeat' && toC(w, '2', C1).ev === 'repeat'
    && toC(w, '3', C2).ev === 'new' && w.m.starting('PullFromPostmaster', B('4', C1)).ev === 'new', 'evidence: each kind of write against where the item was');
  check(w.m.starting('TransferItem', B('0', C1, { itemReferenceHash: 5 })) === null && w.m.starting('InsertSocketPlugFree', B('1', C1)) === null, 'evidence: a stack and a perk change are never judged');
  // the case that fools a plain "newest answer showed something else": an old answer arrives in between
  w = world(); see(w, 10, { 1: C1, 2: C1 + '*' });
  eq(w, '1'); eq(w, '2'); see(w, 12, { 1: C1, 2: C1 + '*' });   // from before the first equip, or after the second: it cannot be told
  check(eq(w, '1').ev === 'repeat', 'evidence: an earlier equip that no answer has proven keeps the next one unproven');
  w = world(); see(w, 10, { 1: C1, 2: C1 + '*' });
  eq(w, '1'); see(w, 12, { 1: C1 + '*', 2: C1 }); const second = eq(w, '2'); see(w, 14, { 1: C1, 2: C1 + '*' });
  check(second.ev === 'new' && eq(w, '1').ev === 'new', 'evidence: once an answer proves each equip, the next can be proven too');
  // a refused write changed nothing; an open outcome might have
  w = world(); see(w, 10, { 1: C1 }); const refused = lk(w, '1', true); w.m.dropped(refused);
  check(lk(w, '1', true).ev === 'new' && lk(w, '1', true).ev === 'repeat', 'evidence: a refused write is forgotten, one that may have happened is not');
  // other tab: same storage, its own memory
  w = world(); see(w, 10, { 1: C1 });
  const tab = make({ store: { get: k => w.mem.has(k) ? w.mem.get(k) : null, set: (k, v) => w.mem.set(k, v), del: k => w.mem.delete(k) }, owner: () => w.owner, now: () => w.now });
  tab.noted(answer(20, { 1: C1 + '*' }), M);
  check(eq(w, '1').ev === 'none', 'evidence: another tab has seen a newer answer: this one\'s is no starting point');
  tab.starting('TransferItem', B('1', C1, { transferToVault: true })); see(w, 30, { 1: C1 });
  check(toV(w, '1').ev === 'repeat', 'evidence: another tab\'s change counts');
  // the list all tabs share (IndexedDB): what localStorage has not delivered yet still counts
  w = world(); see(w, 10, { 1: C1, 2: C1 + '*' }); const stale = w.mem.get('invMint');
  const first = w.m.starting('EquipItem', B('1', C1), null, 'u1'); w.mem.set('invMint', stale);
  const late = w.m.starting('EquipItem', B('1', C1), first.share, 'u2');
  check(first.ev === 'new' && late.ev === 'repeat' && late.share.list.map(c => c.u).join() === 'u1,u2', 'evidence: an entry only the shared list has counts, and stays in both', late);
  w.mem.set('invMint', stale); check(w.m.starting('EquipItem', B('1', C1), null, 'u3').ev === 'new', 'evidence: control, without the shared list the same tab would call it proof');
  w = world(); see(w, 10, { 1: C1, 2: C1 + '*' }); const loadout = w.m.starting('EquipLoadout', { characterId: C1 }, null, 'u4'); w.mem.delete('invMint'); see(w, 12, { 1: C1, 2: C1 + '*' });
  check(w.m.starting('EquipItem', B('1', C1), loadout.share, 'u5').ev === 'slot', 'evidence: a loadout equip in the shared list keeps places unproven');
  // what is proven or refused leaves the shared list too
  w = world(); const gone = []; w.m.env.forget = (o, ids) => gone.push(o, ...ids); see(w, 10, { 1: C1, 2: C1 + '*' });
  w.m.dropped(w.m.starting('SetLockState', B('1', C1, { state: true }), null, 'u6')); w.m.starting('EquipItem', B('1', C1), null, 'u7'); see(w, 12, { 1: C1 + '*', 2: C1 });
  check(gone.join() === '100:100001,u6,100:100001,u7', 'evidence: refused and proven entries are taken out of the shared list', gone);
  w = world(); see(w, 10, { 1: C1 }); check(w.m.starting('EquipItem', B('1', C1), { list: [], blind: w.now + 1 }, 'u8').ev === 'none', 'evidence: a blind time in the shared record counts');
  w = world(); let wiped = 0; w.m.env.wipe = () => wiped++; w.m.clear(); check(wiped === 1, 'evidence: sign out takes the shared list along');
  // a proof in one tab takes the entry out of the shared list, and leaves the time of the answer that proved it
  w = world(); see(w, 10, { 1: C1, 2: C1 + '*' }); const before = w.mem.get('invMint'); let db = null;
  w.m.env.forget = (o, ids, mint) => { db = { list: db.list.filter(c => !ids.includes(c.u)), mint: Math.max(db.mint, mint), at: w.now }; };
  db = w.m.starting('EquipItem', B('1', C1), null, 'x1').share; see(w, 20, { 1: C1 + '*', 2: C1 }); db = w.m.starting('EquipItem', B('2', C1), db, 'y1').share;
  const behind = make({ store: { get: k => k === 'invMint' ? before : w.mem.get(k) || null, set: () => {}, del: () => {} }, owner: () => w.owner, now: () => w.now });
  behind.noted(answer(10, { 1: C1, 2: C1 + '*' }), M); const blindly = behind.starting('EquipItem', B('1', C1), null, 'x2'), told = behind.starting('EquipItem', B('1', C1), db, 'x3');
  check(db.list.map(c => c.u).join() === 'y1' && db.mint === Date.parse(T(20)) && blindly.ev === 'new' && told.ev === 'none' && told.mint === Date.parse(T(20)),
    'evidence: after another tab\'s proof a tab that has not seen that answer proves nothing (control: without the shared record it would)', [db, blindly.ev, told.ev]);
  // answers without a time, partial ones, other accounts
  w = world(); see(w, null, { 1: C1 }); check(eq(w, '1').ev === 'none', 'evidence: an answer without a time is no starting point');
  w = world(); see(w, 10, { 1: C1 }); const part = answer(20, { 1: C1 }); delete part.characterEquipment; w.m.noted(part, M);
  const pt = eq(w, '1'); check(pt.ev === 'none' && pt.mint === Date.parse(T(20)), 'evidence: the newest answer was not complete');
  w = world(); w.m.noted(answer(10, { 1: C1 }), '999'); check(eq(w, '1').ev === 'none', 'evidence: another membership\'s answer is ignored');
  // an in-game loadout equip can move anything
  w = world(); see(w, 10, { 1: C1 }); w.m.starting('EquipLoadout', { loadoutIndex: 1, characterId: C1 });
  check(eq(w, '1').ev === 'slot' && eq(w, '1').ev === 'repeat' && lk(w, '1', true).ev === 'new', 'evidence: after an in-game loadout equip no place is certain; locks are');
  // time limit, sign out, account switch, drawing off, no storage
  w = world(); see(w, 10, { 1: C1 }); toV(w, '1'); w.now += 3600001; see(w, 20, { 1: C1 });
  check(toV(w, '1').ev === 'new', 'evidence: an unproven change is forgotten after an hour');
  w = world(); see(w, 10, { 1: C1 }); toV(w, '1'); w.m.clear(); see(w, 20, { 1: C1 });
  check(toV(w, '1').ev === 'none', 'evidence: after a sign out with an unproven change nothing is proven');
  w = world(); see(w, 10, { 1: C1 }); toV(w, '1'); w.m.clear();
  check(!w.mem.get('invMint').includes('501') && !w.mem.get('invMint').includes('100001'), 'evidence: and no id is left behind', w.mem.get('invMint'));
  w = world(); see(w, 10, { 1: C1 }); toV(w, '1'); w.owner = '200:5'; w.m.clear();   // the account name changes before the clearing does
  w.m.noted(answer(20, { 1: C1 }), '5'); check(eq(w, '1').ev === 'none', 'evidence: nor for the next account');
  w = world(); see(w, 10, { 1: C1 }); toV(w, '1'); w.owner = '200:5'; w.m.noted(answer(20, { 1: C1 }), '5');
  check(eq(w, '1').ev === 'none' && !w.mem.get('invMint').includes('100001'), 'evidence: nor when nothing was cleared at all', w.mem.get('invMint'));
  w.now += 3600001; w.m.noted(answer(30, { 1: C1 }), '5'); check(eq(w, '1').ev === 'new', 'evidence: until the hour is over');
  w = world(); see(w, 10, { 1: C1 }); w.m.clear(); check(!w.mem.has('invMint'), 'evidence: a sign out with nothing open leaves nothing');
  w = world(); w.mem.set('invModel', '0'); see(w, 10, { 1: C1 }); check(eq(w, '1').ev === 'new', 'evidence: works with the drawing switched off');
  w = world(); see(w, 10, { 1: C1 }); w.m.env.store.set = () => { throw new Error('full'); };
  check(eq(w, '1').ev === 'none', 'evidence: a change that cannot be remembered proves nothing');
  // the change that could not be remembered must not make a later one look proven
  w = world(); see(w, 10, { 1: C1, 2: C1 + '*' }); const put = w.m.env.store.set;
  w.m.env.store.set = () => { throw new Error('full'); }; eq(w, '1'); eq(w, '2'); w.m.env.store.set = put;
  check(eq(w, '1').ev === 'none' && JSON.parse(w.mem.get('invMint')).blind > w.now, 'evidence: nor does any later change for an hour, in other tabs too once saving works', w.mem.get('invMint'));
  w = world(); see(w, 10, { 1: C1 }); w.m.env.store.set = () => { throw new Error('full'); }; w.m.starting('EquipLoadout', { characterId: C1 }); w.m.env.store.set = put;
  check(eq(w, '1').ev === 'none', 'evidence: the same after an in-game loadout equip');
  // only the small marker fits: the next page (a new model on the same storage) knows too
  w = world(); see(w, 10, { 1: C1, 2: C1 + '*' }); const put2 = w.m.env.store.set;
  w.m.env.store.set = (k, v) => { if (v.length > 120) throw new Error('full'); put2(k, v); }; eq(w, '1'); eq(w, '2'); w.m.env.store.set = put2;
  const next = make({ store: { get: k => w.mem.has(k) ? w.mem.get(k) : null, set: (k, v) => w.mem.set(k, v), del: k => w.mem.delete(k) }, owner: () => w.owner, now: () => w.now });
  next.noted(answer(12, { 1: C1, 2: C1 + '*' }), M);
  check(next.starting('EquipItem', B('1', C1)).ev === 'none' && JSON.parse(w.mem.get('invMint')).mint === Date.parse(T(12)), 'evidence: a page opened after a failed save proves nothing either, and keeps the newest time', w.mem.get('invMint'));
  // reading an answer
  w = world(); const a = answer(10, { 1: C1 + '*', 3: 'v' }, { locked: ['3'] }), nolock = answer(10, { 1: C1 }); delete nolock.characterInventories.data[C1].items[0].state;
  check(w.m.look(a, 'EquipItem', B('1', C1)) === true && w.m.look(a, 'EquipItem', B('1', C2)) === false && w.m.look(a, 'EquipItem', B('7', C1)) === null
    && w.m.look(a, 'SetLockState', B('3', C1, { state: true })) === true && w.m.look(nolock, 'SetLockState', B('1', C1, { state: false })) === null && w.m.look(part, 'EquipItem', B('1', C1)) === null, 'evidence: look says yes, no, or cannot tell');
}
// ---- moved(): where the app's own accepted moves took a copy (core.js settleItem asks Bungie again because of it, never sends because of it)
{
  const w = world(), a = answer(10, { 1: 'v', 2: C1 });
  draw(w, a);
  check(w.m.moved('1') === null && w.m.moved('0') === null && w.m.moved('') === null, 'moved: nothing for a copy this app has not moved, or a stack');
  pull(w, '1', C1);
  let m = w.m.moved('1');
  check(m.to === C1 && m.was.length === 1 && m.was[0] === 'v', 'moved: from the Vault to a character', m);
  draw(w, answer(20, { 1: C1, 2: C1 }));
  check(w.m.moved('1') && w.m.moved('1').to === C1, 'moved: still known once a profile answer has shown it: the single item read can be older');
  vaultIt(w, '1', C1); m = w.m.moved('1');
  check(m.to === 'v' && m.was.includes(C1) && !m.was.includes('v'), 'moved: and back', m);
  equip(w, '2', C1); m = w.m.moved('2');
  check(m.to === C1 && !m.was.includes(C1), 'moved: an equip leaves the copy on its character', m);
  lock(w, '2', C1, true);
  check(w.m.moved('2').to === C1, 'moved: a lock says nothing about the place');
  w.now += w.m.PENDING_MS + 1;
  check(w.m.moved('1') === null && w.m.moved('2') === null, 'moved: forgotten after 3 minutes');
  const x = world(); draw(x, a); pull(x, '1', C1); x.owner = '200:200001';
  check(x.m.moved('1') === null, 'moved: nothing for another account');
  const off = world(); draw(off, a); pull(off, '1', C1); off.mem.set('invModel', '0');
  check(off.m.moved('1') === null, 'moved: nothing with the model switched off');
}
console.log('\n' + (n - fails) + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
