// Safe Apply Loadouts (Task 05E) unit tests. Run: node tests/applylo_tests.js  (tests/e2e_applylo_unit.py runs it in CI)
// applyloadout.js against a mocked Bungie world: opt-in, targets, plan (transfers, equips, perks, mods, capacity, donor,
// exotics, postmaster, class, cosmetics, costs, energy), the serialized executor with read back (success, no-op, stale,
// throttle, timeout, partial error, stale read back, cancel, account switch, token, concurrency), restore, request bodies.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const path = require('path');
const root = path.join(__dirname, '..');
global.ApplyPlan = require(path.join(root, 'applyplan.js'));
global.ModRules = require(path.join(root, 'modrules.js'));
const X = require(path.join(root, 'applyloadout.js'));
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, extra !== undefined ? JSON.stringify(extra) : ''); } };
const sec = t => console.log('\n# ' + t);

const SUB = 3284755031, K = 1498876634, E = 2465295065, P = 953998645, HELM = 3448274439, ARMS = 3551918588, CHEST = 14239492, LEGS = 20886954, CLS = 1585787867, VAULT = 138197802;
// ---- definitions ----
const defs = {};
const item = (h, n, b, tier, cls, sockets) => { defs[h] = { hash: h, displayProperties: { name: n }, inventory: { tierType: tier, bucketTypeHash: b }, classType: cls == null ? 3 : cls, sockets: sockets || { socketCategories: [] } }; };
const plug = (h, n, t, cat, extra) => { defs[h] = Object.assign({ hash: h, displayProperties: { name: n }, itemTypeDisplayName: t, plug: Object.assign({ plugCategoryIdentifier: cat }, (extra || {}).plug || {}) }, extra && extra.top || {}); };
const WSOCK = { socketCategories: [{ socketCategoryHash: 4241085061, socketIndexes: [0, 1, 2, 3] }] };
item(100, 'Fatebringer', K, 5, 3, WSOCK); item(101, 'Spare Scout', K, 5, 3, WSOCK); item(102, 'Riptide', E, 5); item(103, 'Gjallarhorn', P, 6); item(104, 'Ace of Spades', K, 6, 3, WSOCK); item(105, 'Rocket B', P, 5);
item(200, 'Warlock Helm', HELM, 5, 2); item(201, 'Sunbracers', ARMS, 6, 2); item(202, 'Warlock Robes', CHEST, 5, 2); item(203, 'Exotic Robes', CHEST, 6, 2); item(204, 'Hunter Helm', HELM, 5, 1); item(205, 'Plain Arms', ARMS, 5, 2);
item(300, 'Dawnblade', SUB, 5, 2);
plug(1, 'Arrowhead Brake', 'Barrel', 'barrels'); plug(2, 'Corkscrew Rifling', 'Barrel', 'barrels'); plug(3, 'Accurized Rounds', 'Magazine', 'magazines'); plug(4, 'Tactical Mag', 'Magazine', 'magazines');
plug(10, 'Outlaw', 'Trait', 'frames'); plug(11, 'Rapid Hit', 'Trait', 'frames'); plug(20, 'Kill Clip', 'Trait', 'frames'); plug(21, 'Rampage', 'Trait', 'frames');
plug(500, 'Empty Mod Socket', 'General Armor Mod', 'enhancements.v2_general'); plug(501, 'Weapons Mod', 'General Armor Mod', 'enhancements.v2_general', { plug: { energyCost: { energyCost: 3 } } });
plug(502, 'Super Mod', 'General Armor Mod', 'enhancements.v2_general', { plug: { energyCost: { energyCost: 3 } } }); plug(503, 'Big Mod', 'Helmet Armor Mod', 'enhancements.v2_head', { plug: { energyCost: { energyCost: 6 } } });
plug(504, 'Paid Mod', 'Helmet Armor Mod', 'enhancements.v2_head', { plug: { energyCost: { energyCost: 1 }, insertionMaterialRequirementHash: 77 } });
plug(505, 'Mystery Mod', 'Helmet Armor Mod', 'enhancements.v2_head'); plug(506, 'Hand Mod', 'Helmet Armor Mod', 'enhancements.v2_head', { plug: { energyCost: { energyCost: 2 } } });
plug(507, 'Small Mod', 'Helmet Armor Mod', 'enhancements.v2_head', { plug: { energyCost: { energyCost: 1 } } }); plug(508, 'Empty Mod Socket', 'Helmet Armor Mod', 'enhancements.v2_head');
plug(600, 'Crimson Shader', 'Shader', 'shader'); plug(601, 'Default Shader', 'Shader', 'shader'); plug(610, 'Balanced Tuning', 'Tuning', 'armor_tuning');
plug(700, 'Well of Radiance', 'Super', 'warlock.solar.supers'); plug(701, 'Heat Rises', 'Aspect', 'warlock.solar.aspects'); plug(702, 'Icarus Dash', 'Aspect', 'warlock.solar.aspects');

// ---- a mocked Bungie world (what reads return and writes change) ----
function world(o){
  o = o || {};
  const W = { items: {}, owned: new Set([501, 502, 503, 506, 507]), calls: [], fail: {}, chars: { w1: 2, h1: 1 } };
  const put = (id, hash, where, eq, sockets, reusable, energy) => { W.items[id] = { id, hash, where, eq: !!eq, sockets: sockets ? sockets.slice() : null, reusable: reusable || {}, energy: energy == null ? 10 : energy }; };
  const WR = { 0: [1, 2], 1: [3, 4], 2: [10, 11], 3: [20, 21] };
  put('K1', 100, 'vault', false, [1, 3, 11, 21], WR);
  put('K2', 101, 'w1', true, [1, 3, 10, 20], WR);
  put('E1', 102, 'w1', true, []); put('P1', 105, 'w1', true, []); put('P2', 103, 'h1', false, []); put('P3', 105, 'h1', true, []);
  put('ACE', 104, 'vault', false, [1, 3, 10, 20], WR);
  put('WH', 200, 'w1', true, [508, 600, 502], {}); put('WA', 205, 'w1', true, [500]); put('WC', 202, 'w1', true, [500]); put('XC', 203, 'vault', false, [500]); put('SB', 201, 'vault', false, [500]);
  put('WH2', 200, 'vault', false, [507, 500, 600], {}, 10); put('HH', 204, 'vault', false, [500]);
  put('SUB1', 300, 'w1', true, [700, 701]); put('PMX', 101, 'pm:w1', false, [1, 3, 10, 20], WR);
  if (o.mod) o.mod(W, put);
  W.profile = () => {
    const inv = { w1: [], h1: [] }, eq = { w1: [], h1: [] }, vault = [], sk = {}, rp = {}, inst = {};
    for (const id in W.items){
      const x = W.items[id], b = defs[x.hash].inventory.bucketTypeHash;
      const ent = { itemHash: x.hash, itemInstanceId: id, bucketHash: x.where === 'vault' ? VAULT : x.where.startsWith('pm:') ? 215593132 : b, state: 0 };
      if (x.where === 'vault') vault.push(ent); else if (x.where.startsWith('pm:')) inv[x.where.slice(3)].push(ent); else (x.eq ? eq : inv)[x.where].push(ent);
      if (x.sockets) sk[id] = { sockets: x.sockets.map(h => ({ plugHash: h, isEnabled: true })) };
      rp[id] = { plugs: Object.fromEntries(Object.entries(x.reusable).map(([k, a]) => [k, a.map(h => ({ plugItemHash: h, canInsert: true, enabled: true }))])) };
      inst[id] = { energy: Object.assign({ energyCapacity: x.energy }, x.energyUsed != null ? { energyUsed: x.energyUsed } : {}) };
    }
    for (let n = 0; n < (o.vaultFill || 0); n++) vault.push({ itemHash: 9, bucketHash: VAULT, quantity: 1 });
    for (let n = 0; n < (o.kFill || 0); n++) inv.w1.push({ itemHash: 101, itemInstanceId: 'F' + n, bucketHash: K });
    return { responseMintedTimestamp: 'm' + W.calls.length, characters: { data: { w1: { characterId: 'w1', classType: 2 }, h1: { characterId: 'h1', classType: 1 } } },
      profileInventory: { data: { items: vault } }, characterInventories: { data: { w1: { items: inv.w1 }, h1: { items: inv.h1 } } }, characterEquipment: { data: { w1: { items: eq.w1 }, h1: { items: eq.h1 } } },
      itemComponents: { instances: { data: inst }, sockets: { data: sk }, reusablePlugs: { data: rp } }, profilePlugSets: { data: { plugs: { 1: [...W.owned].map(h => ({ plugItemHash: h, canInsert: true, enabled: true })) } } } };
  };
  W.readItem = id => {
    const x = W.items[id]; if (!x) throw new Error('not found');
    if (W.staleReads > 0 && W.snapBefore){ W.staleReads--; const y = W.snapBefore[id]; if (y) return toResp(y); }
    return toResp(x);
  };
  const toResp = x => X.itemFrom({ characterId: x.where === 'vault' ? undefined : x.where.replace('pm:', ''), item: { data: { itemHash: x.hash, itemInstanceId: x.id, location: x.where === 'vault' ? 2 : x.where.startsWith('pm:') ? 4 : 1, bucketHash: defs[x.hash].inventory.bucketTypeHash, transferStatus: x.eq ? 1 : 0 } },
    sockets: x.sockets ? { data: { sockets: x.sockets.map(h => ({ plugHash: h, isEnabled: true })) } } : undefined, reusablePlugs: { data: { plugs: Object.fromEntries(Object.entries(x.reusable).map(([k, a]) => [k, a.map(h => ({ plugItemHash: h }))])) } } }, x.id);
  // one write, applied like Bungie would (or failing as scripted)
  W.write = async (pathName, body) => {
    W.calls.push([pathName, body]);
    const f = W.fail[W.calls.length]; if (f){ if (f.applyFirst) apply(pathName, body); throw Object.assign(new Error(f.msg), { code: f.code, ambiguous: f.ambiguous, http: f.http }); }
    if (W.noop && W.noop[W.calls.length]) return 0;
    apply(pathName, body); return 0;
  };
  function apply(pathName, b){
    const x = W.items[b.itemId];
    if (/TransferItem/.test(pathName)){ x.where = b.transferToVault ? 'vault' : b.characterId; x.eq = false; }
    else if (/EquipItem/.test(pathName)){ const bk = defs[x.hash].inventory.bucketTypeHash; for (const id in W.items){ const y = W.items[id]; if (y.where === b.characterId && y.eq && defs[y.hash].inventory.bucketTypeHash === bk) y.eq = false; } x.eq = true; }
    else if (/InsertSocketPlugFree/.test(pathName)){ x.sockets[b.plug.socketIndex] = b.plug.plugItemHash; }
  }
  return W;
}
const CAPS = { [K]: 10, [E]: 10, [P]: 10, [HELM]: 10, [ARMS]: 10, [CHEST]: 10, [LEGS]: 10, [CLS]: 10 };
const planFor = (W, want, o) => X.plan(Object.assign({ target: 'w1', cls: 2, want, left: [], read: X.index(W.profile()), defs, caps: CAPS, vaultCap: 700, perksOn: true, owner: 'B1:42' }, o || {}));
function io(W, o){
  o = o || {};
  const st = { cancel: false, ctx: o.ctx || (() => ({ ok: true })) };
  return { st, key: o.key || ('k' + Math.random()), sleep: () => Promise.resolve(), spacing: 0, waits: o.waits || [0],
    rebuild: o.rebuild || (async () => planFor(W, o.want, o.planOpts)), context: s => st.ctx(s), cancelled: () => st.cancel,
    readItem: async id => { if (o.readFail && o.readFail(id)) throw new Error('read failed'); return W.readItem(id); },
    write: async s => { if (o.onWrite) o.onWrite(s, st); const [p, b] = X.request(s, 'w1', 3); return W.write(p, b); }, stage: o.stage };
}
const T = (slot, id, hash, x) => Object.assign({ slot, id, hash, equip: true, plugs: null, sockets: null }, x || {});

(async () => {
  sec('opt-in: per account, default off, nothing else enables it');
  const mem = { d: {}, getItem(k){ return k in this.d ? this.d[k] : null; }, setItem(k, v){ this.d[k] = String(v); } };
  ok(!X.enabled(mem, 'B1:42'), 'off by default');
  mem.setItem('applyPerks', '1'); ok(!X.enabled(mem, 'B1:42'), 'applyPerks does not enable loadout writes');
  mem.setItem('applyLoadouts', '1'); ok(!X.enabled(mem, 'B1:42'), 'a legacy / malformed value does not enable it');
  mem.setItem('applyLoadouts', JSON.stringify({ v: 1, owners: { 'B1:42': true } })); ok(!X.enabled(mem, 'B1:42'), 'only the exact value 1 counts');
  X.setEnabled(mem, 'B1:42', true); ok(X.enabled(mem, 'B1:42') && !X.enabled(mem, 'B2:77') && !X.enabled(mem, ''), 'on for this account only');
  X.setEnabled(mem, 'B1:42', false); ok(!X.enabled(mem, 'B1:42'), 'turned off again');

  sec('targets');
  const owned = { form: 'owned', items: [{ slot: 'kinetic', hash: 100, id: 'K1', res: 'exact', equip: true, sockets: [1, 3, 11, 21] }, { slot: 'helmet', hash: 200, id: null, res: 'missing' }, { slot: 'arms', hash: 201, id: 'SB', res: 'ambiguous' }], subclass: { hash: 300, id: 'SUB1', super: 700, aspects: [701] } };
  let tg = X.targets(owned);
  ok(tg.want.length === 2 && tg.want[0].id === 'K1' && tg.want[1].slot === 'subclass' && tg.left.length === 2, 'owned build: exact references only, the rest listed', tg);
  const tpl = { form: 'template', items: [{ slot: 'kinetic', hash: 100, plugs: [{ socket: 2, hash: 10 }] }, { slot: 'helmet', hash: 200, plugs: [] }], subclass: { hash: 300 } };
  tg = X.targets(tpl, {});
  ok(!tg.want.length && tg.left.length === 3, 'template: nothing chosen, nothing applied (no guessing)', tg);
  tg = X.targets(tpl, { choices: { 0: 'K1', subclass: 'SUB1' } });
  ok(tg.want.length === 2 && tg.want[0].plugs[0].hash === 10 && tg.left.length === 1, 'template: only the copies picked in the preview', tg);
  tg = X.targets({ items: [{ slot: 'helmet', hash: 200, id: 'WH2' }] }, { kind: 'result', mods: [{ slot: 'helmet', hash: 501 }] });
  ok(tg.want[0].plugs[0].general && tg.want[0].plugs[0].hash === 501, 'optimizer result: pieces with their planned mods');

  sec('plan: transfers, equips, capacity, donor, postmaster, class');
  let W = world(), pl = planFor(W, [T('kinetic', 'K1', 100)]);
  ok(pl.run.map(n => pl.steps[n].kind).join() === 'pull,equip' && pl.readiness === 'ready' && pl.canRun, 'vault weapon: pull then equip', pl.steps);
  ok(/Replaces Spare Scout/.test(pl.steps[1].why), 'equip says what it replaces');
  pl = planFor(W, [T('power', 'P2', 103)]);
  ok(pl.run.map(n => pl.steps[n].kind).join() === 'vault,pull,equip', 'other character, not equipped: through the vault');
  pl = planFor(W, [T('power', 'P3', 105)]);
  ok(pl.steps[0].code === 'donor' && pl.steps[0].status === 'manual' && !pl.canRun && pl.readiness === 'needs', 'equipped on another character: manual, never unequipped there');
  pl = planFor(W, [T('kinetic', 'PMX', 101)]);
  ok(pl.steps[0].code === 'postmaster' && !pl.canRun, 'Postmaster: manual, never pulled');
  pl = planFor(W, [T('helmet', 'HH', 204)]);
  ok(pl.steps[0].code === 'class' && pl.steps[0].status === 'blocked', 'Hunter armor on a Warlock: blocked');
  pl = planFor(W, [T('kinetic', 'GONE', 100)]);
  ok(pl.steps[0].code === 'missing' && pl.readiness === 'theoretical', 'missing copy: theoretical, nothing used in its place');
  pl = planFor(W, [T('kinetic', 'K1', 101)]);
  ok(pl.steps[0].code === 'mismatch', 'id with another hash: blocked');
  pl = planFor(W, [T('kinetic', 'K2', 101)]);
  ok(pl.steps.length === 1 && pl.steps[0].status === 'unchanged' && !pl.canRun && pl.readiness === 'ready', 'already equipped: no-op, nothing to run');
  pl = planFor(W, [T('kinetic', 'K1', 100)], { cls: 1 });
  ok(pl.readiness === 'unsupported' && !pl.canRun, 'Hunter build on a Warlock: unsupported');
  W = world({ kFill: 9 }); pl = planFor(W, [T('kinetic', 'K1', 100)]);
  ok(pl.steps[0].code === 'room' && !pl.canRun, 'full character slot: blocked, nothing moved to make room');
  W = world({ vaultFill: 700 }); pl = planFor(W, [T('power', 'P2', 103)]);
  ok(pl.steps[0].code === 'vault', 'full vault: character to character blocked');
  W = world(); pl = planFor(W, [T('kinetic', 'K1', 100, { equip: false })]);
  ok(pl.run.map(n => pl.steps[n].kind).join() === 'pull', 'carried, not equipped: pull only');
  pl = X.plan({ target: 'w1', cls: 2, want: [T('kinetic', 'K1', 100)], read: Object.assign(X.index(W.profile()), { partial: true }), defs, caps: CAPS });
  ok(pl.readiness === 'unsupported', 'partial read: nothing planned');
  pl = planFor(W, [T('subclass', 'SUB1', 300, { sub: { hash: 300, super: 700, aspects: [702] } })]);
  ok(pl.steps.some(s => s.kind === 'subplug' && s.status === 'manual' && /Icarus Dash/.test(s.why)), 'subclass aspects: manual instructions, never sent');

  sec('plan: exotics');
  W = world({ mod: W => { W.items.P1.hash = 103; } });
  pl = planFor(W, [T('kinetic', 'ACE', 104)]);
  ok(pl.steps.find(s => s.kind === 'equip').code === 'exotic' && /Gjallarhorn/.test(pl.steps.find(s => s.kind === 'equip').why), 'second exotic weapon while Gjallarhorn stays: blocked');
  W = world({ mod: (W) => { W.items.P1.hash = 103; W.items.P2.hash = 105; } });
  pl = planFor(W, [T('kinetic', 'ACE', 104), T('power', 'P2', 105)]);
  const ord = pl.run.map(n => pl.steps[n]).filter(s => s.kind === 'equip').map(s => s.id);
  ok(pl.canRun && ord.join() === 'P2,ACE', 'swap exotic slot: the legendary is equipped first, then the exotic', ord);
  W = world();
  pl = planFor(W, [T('chest', 'XC', 203), T('arms', 'SB', 201)]);
  ok(pl.steps.filter(s => s.code === 'exotic').length === 2, 'two exotic armor pieces: both equips blocked');

  // exotic arms equipped now; the build brings a legendary arms piece and an exotic chest
  W = world({ mod: (W, put) => { W.items.WA.hash = 201; put('PA', 205, 'vault', false, [500]); } });
  pl = planFor(W, [T('arms', 'PA', 205), T('chest', 'XC', 203)]);
  const eqo = pl.run.map(n => pl.steps[n]).filter(s => s.kind === 'equip').map(s => s.id);
  ok(pl.canRun && eqo.join() === 'PA,XC', 'exotic moves from arms to chest: the legendary arms first, then the exotic chest', eqo);
  pl = planFor(W, [T('arms', 'PA', 205), T('chest', 'XC', 203)], { caps: Object.assign({}, CAPS, { [ARMS]: 1 }) });
  ok(pl.steps.find(s => s.id === 'PA').code === 'room' && pl.steps.find(s => s.kind === 'equip' && s.id === 'XC').code === 'exotic', 'the legendary arms cannot move: the exotic chest is blocked too (the exotic arms stay)');
  pl = planFor(W, [T('arms', 'PA', 205)], { caps: { [K]: 10 } });
  ok(pl.steps[0].code === 'room' && /could not be read/.test(pl.steps[0].why), 'slot size not read: blocked, never assumed free');
  pl = planFor(W, [T('power', 'P2', 103)], { vaultCap: null });
  ok(pl.steps[0].code === 'vault' && /could not be read/.test(pl.steps[0].why), 'vault size not read: character to character blocked');
  W = world();
  const sA = planFor(W, [T('kinetic', 'K1', 100)]).sig; W.items.K2.eq = false; W.items.ACE.where = 'w1'; W.items.ACE.eq = true; W.items.ACE.hash = 101;
  ok(planFor(W, [T('kinetic', 'K1', 100)]).sig !== sA, 'another equipped item to replace changes the signature');

  sec('plan: weapon perks (applyplan rules)'); W = world();
  pl = planFor(W, [T('kinetic', 'K2', 101, { sockets: [2, 3, 11, 21] })]);
  const perks = pl.steps.filter(s => s.kind === 'perk');
  ok(perks.filter(s => s.status === 'apply').length === 3 && perks.filter(s => s.status === 'unchanged').length === 1, 'three perk changes, one already selected', perks.map(s => [s.socket, s.status]));
  pl = planFor(W, [T('kinetic', 'K2', 101, { sockets: [2, 3, 11, 21] })], { perksOn: false });
  ok(pl.steps.filter(s => s.kind === 'perk' && s.code === 'perksoff').length === 3 && !pl.canRun, 'Apply god perks off: perk changes blocked');
  pl = planFor(W, [T('kinetic', 'K2', 101, { plugs: [{ socket: 2, hash: 20 }] })]);
  ok(pl.steps.find(s => s.kind === 'perk').status === 'manual', 'perk not in that column: manual');

  sec('plan: armor mods');
  W = world();
  pl = planFor(W, [T('helmet', 'WH', 200, { sockets: [503, 600, 501] })]);
  let mods = pl.steps.filter(s => s.kind === 'mod');
  ok(mods.filter(s => s.status === 'apply').length === 2 && mods.find(s => s.socket === 0 && s.status === 'apply'), 'two mods inserted, shader left alone', mods.map(s => [s.socket, s.status, s.why]));
  W = world({ mod: W => { W.items.WH.energy = 8; } });
  pl = planFor(W, [T('helmet', 'WH', 200, { sockets: [503, 600, 502] })]);
  ok(pl.steps.find(s => s.kind === 'mod' && s.socket === 0).why.includes('energy 3 to 12') === false && pl.steps.find(s => s.kind === 'mod' && s.socket === 0).code === 'energy', 'over capacity: manual (9 of 8)', pl.steps);
  pl = planFor(W, [T('helmet', 'WH', 200, { sockets: [504, 600, 502] })]);
  ok(/Costs materials/.test(pl.steps.find(s => s.kind === 'mod').why), 'material cost: never sent');
  pl = planFor(W, [T('helmet', 'WH', 200, { sockets: [505, 600, 502] })]);
  ok(/Unknown energy cost/.test(pl.steps.find(s => s.kind === 'mod').why), 'unknown cost: never sent');
  W.owned.delete(503); pl = planFor(W, [T('helmet', 'WH', 200, { sockets: [503, 600, 502] })]);
  ok(/do not own/.test(pl.steps.find(s => s.kind === 'mod').why), 'mod not owned: manual');
  W = world();
  pl = planFor(W, [T('helmet', 'WH', 200, { sockets: [508, 601, 500] })]);
  ok(pl.steps.filter(s => s.status === 'skip').length === 2 && !pl.canRun, 'empty socket in the build: the plugged mod stays; cosmetics skipped');
  pl = planFor(W, [T('helmet', 'WH', 200, { plugs: [{ socket: 2, hash: 506 }] })]);
  ok(/takes another kind of mod/.test(pl.steps.find(s => s.kind === 'mod').why) && !pl.canRun, 'a helmet mod aimed at the general socket: manual, never sent (exact socket category)');
  W = world({ mod: W => { W.items.WH.energyUsed = 7; } });
  pl = planFor(W, [T('helmet', 'WH', 200, { sockets: [503, 600, 502] })]);
  ok(/Bungie reports 7 energy used/.test(pl.steps.find(s => s.kind === 'mod' && s.socket === 0).why), 'energy sum different from the energy Bungie reports: not sent');
  W = world();
  pl = planFor(W, [T('helmet', 'WH', 200, { plugs: [{ socket: 0, hash: 610 }] })]);
  ok(pl.steps[pl.steps.length - 1].status === 'manual' && /Tuning/.test(pl.steps[pl.steps.length - 1].why), 'tuning: manual');
  // ascending energy order on one piece: 7 + 1 + ... (cap 10): remove the big one first
  W = world({ mod: W => { W.items.WH.sockets = [503, 600, 500]; } });
  pl = planFor(W, [T('helmet', 'WH', 200, { sockets: [507, 600, 502] })]);
  const mo = pl.run.map(n => pl.steps[n]).map(s => s.socket);
  ok(pl.canRun && mo.join() === '0,2', 'energy decreasing change first (6 to 1, then +3)', mo);
  pl = planFor(W, [T('helmet', 'WH2', 200, { plugs: [{ socket: null, hash: 501, general: true }] })]);
  ok(pl.steps.find(s => s.kind === 'mod' && s.status === 'apply').socket === 1, 'optimizer stat mod goes in the empty general socket');
  W = world({ mod: W => { W.items.WH2.sockets = [507, 500, 600, 500]; } });
  pl = planFor(W, [T('helmet', 'WH2', 200, { plugs: [{ socket: null, hash: 506, general: true }, { socket: null, hash: 501, general: true }] })]);
  const ms = pl.steps.filter(s => s.kind === 'mod').map(s => [s.toH, s.socket, s.status]);
  ok(ms.some(m => m[0] === 506 && m[1] === 0) && ms.some(m => m[0] === 501 && m[1] === 1), 'placed slot mod goes to the slot socket, general mod to the general socket', ms);

  sec('execute: success, request bodies, read back');
  W = world();
  const wantA = [T('kinetic', 'K1', 100, { sockets: [2, 3, 11, 21] }), T('helmet', 'WH', 200, { sockets: [503, 600, 502] })];
  pl = planFor(W, wantA);
  let I = io(W, { want: wantA });
  let rep = await X.execute(pl, I);
  ok(rep.code === 'done' && rep.rows.filter(r => r.result === 'applied').length === 4, 'pull, equip, perk, mod applied and confirmed', rep.rows.map(r => [r.kind, r.result, r.why]));
  ok(W.calls.map(c => c[0].split('/')[4]).join() === 'TransferItem,EquipItem,InsertSocketPlugFree,InsertSocketPlugFree', 'only TransferItem, EquipItem, InsertSocketPlugFree', W.calls.map(c => c[0]));
  ok(JSON.stringify(W.calls[0][1]) === JSON.stringify({ itemReferenceHash: 100, stackSize: 1, transferToVault: false, itemId: 'K1', characterId: 'w1', membershipType: 3 }), 'transfer body exact');
  ok(JSON.stringify(W.calls[2][1]) === JSON.stringify({ plug: { socketIndex: 0, socketArrayType: 0, plugItemHash: 2 }, itemId: 'K1', characterId: 'w1', membershipType: 3 }), 'socket body exact');
  ok(W.items.K1.where === 'w1' && W.items.K1.eq && W.items.K2.where === 'w1' && !W.items.K2.eq && W.items.WH.sockets[0] === 503, 'world shows the build');
  ok(rep.pre.K1 && rep.pre.K1.vault && rep.pre.WH.sockets[0] === 508, 'pre-state captured for a restore');
  const sum = X.summary(rep, { name: 'Test', cls: 2 });
  ok(!JSON.stringify(sum).match(/K1|WH|w1|B1:42/) && sum.counts.applied === 4, 'summary has no ids', sum);
  rep = await X.execute(planFor(W, wantA), io(W, { want: wantA }));
  ok(rep.code === 'done' && /Nothing needed/.test(rep.why) && W.calls.length === 4, 'second run: no-op, nothing sent');

  sec('signature');
  W = world(); const s1 = planFor(W, wantA).sig; const pA = W.profile(); pA.responseMintedTimestamp = 'other';
  ok(X.plan({ target: 'w1', cls: 2, want: wantA, left: [], read: X.index(pA), defs, caps: CAPS, vaultCap: 700, perksOn: true, owner: 'B1:42' }).sig === s1, 'a new read of the same inventory gives the same plan signature (minted time ignored)');
  W.items.K1.where = 'h1'; ok(planFor(W, wantA).sig !== s1, 'a moved item changes the signature');

  sec('execute: guards');
  W = world(); pl = planFor(W, wantA);
  rep = await X.execute(pl, io(W, { want: wantA, ctx: () => ({ ok: false, code: 'off', why: 'Apply loadouts is off.' }) }));
  ok(rep.code === 'off' && !W.calls.length, 'opt-in off: nothing sent');
  W = world(); pl = planFor(W, wantA); W.items.K1.where = 'h1';
  rep = await X.execute(pl, io(W, { want: wantA }));
  ok(rep.code === 'stale' && !W.calls.length && rep.fresh, 'inventory changed after the confirmation: nothing sent, new plan offered');
  W = world(); pl = planFor(W, wantA);
  let n = 0;
  rep = await X.execute(pl, io(W, { want: wantA, ctx: s => (s && ++n === 2) ? { ok: false, code: 'account', why: 'The signed-in account changed.' } : { ok: true } }));
  ok(rep.code === 'account' && W.calls.length === 1 && rep.rows.filter(r => r.result === 'nottried').length === 3, 'account switch mid run: stops before the next write');
  W = world(); pl = planFor(W, wantA);
  rep = await X.execute(pl, io(W, { want: wantA, onWrite: (s, st) => { if (s.kind === 'equip') st.cancel = true; } }));
  ok(rep.code === 'cancelled' && W.calls.length === 2 && rep.rows.filter(r => r.result === 'cancelled').length === 2, 'cancel between steps', rep.rows.map(r => r.result));
  W = world(); pl = planFor(W, wantA);
  const k = 'same';
  const p1 = X.execute(pl, io(W, { want: wantA, key: k })), p2 = X.execute(pl, io(W, { want: wantA, key: k }));
  const [r1, r2] = await Promise.all([p1, p2]);
  ok(r2.code === 'busy' && r1.code === 'done' && W.calls.length === 4, 'double click: the second run refused');

  sec('execute: Bungie errors');
  W = world(); pl = planFor(W, wantA); W.fail[2] = { msg: 'Bungie request timed out after 20 s' };
  rep = await X.execute(pl, io(W, { want: wantA }));
  ok(rep.code === 'unconfirmed' && W.calls.length === 2 && rep.rows.find(r => r.kind === 'equip').result === 'unconfirmed', 'timeout, item unchanged: unconfirmed, never resent', rep);
  W = world(); pl = planFor(W, wantA); W.fail[2] = { msg: 'Bungie request timed out after 20 s', applyFirst: true };
  rep = await X.execute(pl, io(W, { want: wantA }));
  ok(rep.code === 'done' && rep.rows.find(r => r.kind === 'equip').result === 'applied' && W.calls.length === 4, 'timeout but the read back shows it: applied, continues');
  // 05G review: a lost or unreadable answer (core.js e.ambiguous: a cut connection, a gateway page) is read back, never failed outright, never resent
  W = world(); pl = planFor(W, wantA); W.fail[2] = { msg: 'Bungie API returned HTTP 502. Check that your API key Origin Header matches x', ambiguous: true, http: 502 };
  rep = await X.execute(pl, io(W, { want: wantA }));
  ok(rep.code === 'unconfirmed' && W.calls.length === 2 && rep.rows.find(r => r.kind === 'equip').result === 'unconfirmed' && /lost or unreadable/.test(rep.rows.find(r => r.kind === 'equip').why), 'lost answer, item unchanged: unconfirmed, never resent', rep.rows.map(r => [r.kind, r.result, r.why]));
  W = world(); pl = planFor(W, wantA); W.fail[2] = { msg: 'Could not download Bungie API (/Destiny2/Actions).', ambiguous: true, applyFirst: true };
  rep = await X.execute(pl, io(W, { want: wantA }));
  ok(rep.code === 'done' && rep.rows.find(r => r.kind === 'equip').result === 'applied' && W.calls.length === 4, 'connection lost after Bungie applied it: the read back shows it, applied, never resent');
  ok(X.classify(Object.assign(new Error('Bungie API returned HTTP 504'), { ambiguous: true })).code === 'network' && X.classify(new Error('Bungie request timed out after 20 s')).code === 'timeout', 'classify: lost answer is network (read back), timeout stays timeout');
  W = world(); pl = planFor(W, wantA); W.fail[3] = { msg: 'You are not in orbit (DestinyItemActionForbidden)' };
  rep = await X.execute(pl, io(W, { want: wantA }));
  ok(rep.code === 'partial' && rep.rows.filter(r => r.result === 'applied').length === 2 && rep.rows.find(r => r.result === 'failed') && rep.rows.filter(r => r.result === 'nottried').length === 1, 'partial error: what landed stays, the rest not tried', rep.rows.map(r => r.result));
  W = world(); pl = planFor(W, wantA); W.fail[1] = { msg: 'Too many requests: throttled', code: 36 };
  rep = await X.execute(pl, io(W, { want: wantA }));
  ok(rep.code === 'rate' && W.calls.length === 1, 'throttle beyond bungieAction retries: stops, nothing blindly resent');
  W = world(); pl = planFor(W, wantA); W.noop = { 1: true };
  rep = await X.execute(pl, io(W, { want: wantA }));
  ok(rep.code === 'unconfirmed' && W.calls.length === 1, 'accepted but not visible in the read back: unconfirmed, stops');
  W = world(); pl = planFor(W, wantA); W.snapBefore = JSON.parse(JSON.stringify(W.items)); W.staleReads = 0;
  // a read back from a cache: first read after the write still shows the old state, the next shows it
  let reads = 0;
  const I2 = io(W, { want: wantA, waits: [0, 1, 1] });
  const orig = I2.readItem; I2.readItem = async id => { reads++; if (reads === 2){ const y = W.snapBefore[id]; return X.itemFrom({ item: { data: { itemHash: y.hash, itemInstanceId: id, location: 2 } } }, id); } return orig(id); };
  rep = await X.execute(pl, I2);
  ok(rep.code === 'done', 'stale read back: read again until Bungie shows it', rep.why);
  W = world(); pl = planFor(W, wantA);
  rep = await X.execute(pl, io(W, { want: wantA, readFail: id => id === 'WH' }));
  ok(rep.code === 'read' && rep.rows.find(r => r.kind === 'mod' && r.socket === 0).result === 'nottried', 'cannot read before a write: stops');
  W = world(); pl = planFor(W, wantA);
  rep = await X.execute(pl, io(W, { want: wantA, onWrite: s => { if (s.kind === 'perk') W.items.WH.sockets[0] = 506; } }));
  ok(rep.code === 'changed' && rep.rows.find(r => r.kind === 'mod' && r.socket === 0).result === 'nottried', 'external change before a step: stops, not overwritten');
  W = world(); pl = planFor(W, wantA);
  rep = await X.execute(pl, io(W, { want: wantA, onWrite: s => { if (s.kind === 'perk') W.items.K1.sockets[1] = 4; } }));
  ok(rep.code === 'unexpected', 'another socket changed at the same time: stops');

  W = world(); pl = planFor(W, wantA);
  rep = await X.execute(pl, io(W, { want: wantA, onWrite: s => { if (s.kind === 'perk') W.items.WH.sockets[0] = 503; } }));
  ok(rep.code === 'done' && rep.rows.find(r => r.kind === 'mod' && r.socket === 0).result === 'unchanged' && W.calls.length === 3, 'a socket that already shows the planned mod: nothing sent for it', rep.rows.map(r => [r.kind, r.result]));

  sec('restore (a new reviewed plan)');
  W = world(); pl = planFor(W, wantA);
  rep = await X.execute(pl, io(W, { want: wantA }));
  W.items.WH.sockets[0] = 507;   // changed in game since
  const read = X.index(W.profile());
  const rp = X.restorePlan(rep, read, defs, { perksOn: true, vaultCap: 700 });
  ok(rp.restore && rp.issues.some(x => /changed since/.test(x)) && rp.steps.some(s => s.kind === 'perk' && s.toH === 1) && rp.steps.some(s => s.kind === 'equip' && s.id === 'K2') && rp.steps.some(s => s.kind === 'vault' && s.id === 'K1'), 'restore: perk back, previous weapon equipped, item back to the vault, the mod changed since left alone', rp.steps.map(s => [s.kind, s.id, s.status]));
  const calls0 = W.calls.length;
  const rr = await X.execute(rp, io(W, { rebuild: async () => X.restorePlan(rep, X.index(W.profile()), defs, { perksOn: true, vaultCap: 700 }) }));
  const rows = rr.rows.map(r => [r.kind, r.result]);
  ok(rr.code === 'done' && W.items.K2.eq && W.items.K1.where === 'vault' && W.items.K1.sockets[0] === 1 && W.items.WH.sockets[0] === 507, 'restore ran: previous state back, the outside change kept', rows);
  ok(W.calls.length - calls0 === 3, 'restore sent 3 changes');

  W = world(); const wantP = [T('power', 'P2', 103)]; pl = planFor(W, wantP);
  rep = await X.execute(pl, io(W, { want: wantP }));
  for (let q = 0; q < 9; q++) W.items['HF' + q] = { id: 'HF' + q, hash: 105, where: 'h1', eq: false, sockets: [], reusable: {}, energy: 10 };
  const rp2 = X.restorePlan(rep, X.index(W.profile()), defs, { perksOn: true, vaultCap: 700, caps: CAPS });
  ok(rep.code === 'done' && rp2.steps.some(s => s.kind === 'vault' && s.status === 'manual' && /No room back/.test(s.why)) && !rp2.steps.some(s => s.kind === 'pull'), 'restore: no room back on the other character, manual, nothing moved half way', rp2.steps.map(s => [s.kind, s.status]));

  sec('impact');
  W = world(); pl = planFor(W, [T('power', 'P2', 103)]);
  const im = X.impact(pl, { clsOf: { h1: 'Hunter' } });
  ok(im.length === 2, 'impact: item leaving the Hunter, item unequipped', im);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
