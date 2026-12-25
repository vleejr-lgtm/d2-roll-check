// Native Loadout Manager model, store and protection (loadouts.js, Task 05A). Run: node tests/loadout_tests.js
// (tests/e2e_loadout_unit.py runs it in CI). Synthetic data only.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const store = {};
const mk = s => ({ getItem: k => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: k => { delete s[k]; } });
const ctx = { window: {}, localStorage: mk(store), sessionStorage: mk({}), console, addEventListener: () => {}, crypto: require('crypto').webcrypto, Date, JSON, Math };
ctx.window = ctx; vm.createContext(ctx);
for (const f of ['rating.js', 'rollengine.js', 'weaponeval.js', 'weaponview.js', 'armorview.js', 'loadouts.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx);
const L = ctx.Loadouts, W = ctx.WeaponEval, V = ctx.WeaponView, A = ctx.ArmorView;
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
const kvMap = new Map();
const kv = { get: async k => kvMap.has(k) ? JSON.parse(kvMap.get(k)) : undefined, set: async (k, v) => { kvMap.set(k, JSON.stringify(v)); } };
const ST = L.makeStore(kv, ctx.localStorage);
const OWNER = '111:4611686018467000001', OTHER = '222:4611686018467000002';

(async () => {
  console.log('1. model: forms, ids as strings, unknown fields, unavailable vs empty');
  const b = L.blank({ cls: 2, account: { membershipType: 3, membershipId: '4611686018467000001' } });
  ok(b.schema === 'd2rc.loadout' && b.v === 1 && b.form === 'owned' && /^lo_/.test(b.id) && b.rev === 1, 'blank owned build v1 with a stable id');
  ok(b.known.artifact === 'unsupported' && b.known.mods === 'unavailable' && b.mods === null && b.artifact === null, 'unread parts are unavailable / unsupported, never empty');
  ok(b.account.membershipId === '4611686018467000001', 'membership id kept as a string');
  const n = L.normalize({ name: 'x', items: [{ slot: 'helmet', hash: 5, id: '6917529999999999999' }, { slot: 'arms', hash: 7, id: 6917529999999999999 }, { slot: 'bogus', hash: 1 }], futureField: { a: 1 }, ext: { keep: true } });
  ok(n.items[0].id === '6917529999999999999' && n.items[0].res === 'exact', '64 bit instance id string kept exactly');
  ok(n.items[1].id === null && n.items[1].res === 'unresolved', 'a 64 bit id that arrived as a number (precision lost) is unresolved, never matched');
  ok(n.items.length === 2, 'unknown slots dropped');
  ok(n.ext.futureField.a === 1 && n.ext.keep === true, 'unknown fields kept inert in ext');
  ok(JSON.stringify(L.normalize(n).ext) === JSON.stringify(n.ext), 'ext survives a second normalize unchanged');
  let threw = ''; try { L.normalize({ schema: 'dim.loadout' }); } catch (e){ threw = e.message; }
  ok(/Not a D2 Command Center loadout/.test(threw), 'another schema is refused with a reason');
  threw = ''; try { L.normalize({ v: 9 }); } catch (e){ threw = e.message; }
  ok(/newer version/.test(threw), 'a newer version is refused, not silently downgraded');
  ok(L.normalize({ items: [] }).v === 1 && L.migrate({}).v === 1, 'v0 (no version) migrates to v1');
  ok(L.normalize({ mods: [] }).mods.length === 0 && L.normalize({}).mods === null, 'empty mods list differs from mods not read');

  console.log('2. template form: portable, no account or instance ids');
  // the checks below search every value for the private ids' digits, timestamps included, so this section runs on a
  // pinned clock whose digits cannot contain them (on the real clock it failed whenever the time held "123")
  const FIXED = Date.UTC(2026, 11, 5, 12);
  ctx.Date = class extends Date { constructor(...a){ if (a.length) super(...a); else super(FIXED); } static now(){ return FIXED; } };
  const own = L.normalize({ name: 'Own', cls: 1, account: { membershipType: 3, membershipId: '9' }, items: [{ slot: 'kinetic', hash: 2001, id: '123', sockets: [8001, 8002] }], pinned: ['123'] });
  const t = L.toTemplate(own);
  ok(t.form === 'template' && t.account === null && t.pinned.length === 0 && t.id !== own.id, 'template drops account, pins and the private id');
  ok(!('id' in t.items[0]) && t.items[0].hash === 2001 && t.items[0].plugs.map(p => p.hash).join() === '8001,8002', 'template keeps hash and desired plugs, no instance');
  ok(L.exactIds(t).length === 0, 'a template protects nothing');
  // every value in the template, at any depth: no membership id "9" and no value containing 123 (as text or a number).
  // Only the template's own random id (lo_<time>_<random>) is exempt: it can contain the digits by chance (was a flake)
  const leaves = []; (function walk(o, k){ if (o && typeof o === 'object') for (const [kk, v] of Object.entries(o)) walk(v, kk); else leaves.push([k, o]); })(t, '');
  ok(!JSON.stringify(t).includes('"9"') && !leaves.some(([k, v]) => String(v).includes('123') && !(k === 'id' && v === t.id)), 'no account or instance ids anywhere in the template');
  ok(t.createdAt === FIXED && t.updatedAt === FIXED && !/123|31415926/.test(String(FIXED)), 'the pinned clock is the one the template used, and holds none of the searched digits', [t.createdAt, t.updatedAt, FIXED]);
  // and the search still finds a leak: the same walk over a template with a private id planted deep inside
  const found = []; (function walk(o){ if (o && typeof o === 'object') Object.values(o).forEach(walk); else if (String(o).includes('123')) found.push(o); })(Object.assign({}, t, { ext: { deep: [{ id: '6917529000000000123' }] } }));
  ok(found.includes('6917529000000000123'), 'a planted private id would be found');
  // private data hidden in fields the model keeps opaque or does not know (ext, cosmetics, artifact, provenance, subclass)
  const SECRET = ['4611686018467999999', '6917529999999999999', 'Bearer-abc-token', 'refresh-xyz', '31415926'];
  const poisoned = L.normalize({ name: 'P', cls: 2, account: { membershipType: 3, membershipId: SECRET[0] }, subclass: { hash: 10, id: SECRET[1] },
    items: [{ slot: 'helmet', hash: 30, id: SECRET[1], sockets: [601] }], pinned: [SECRET[1]], excluded: [SECRET[1]],
    provenance: { source: 'equipped', from: { characterId: SECRET[4], readAt: 1 } }, stats: { snapshot: { source: 'bungie-character', at: 1, values: { 11: 1 } } },
    cosmetics: { bySlot: { helmet: [602], bogus: [SECRET[4]] }, instanceId: SECRET[1], nested: { token: SECRET[2] } },
    artifact: { unlocked: [701, SECRET[1]], owner: SECRET[0] }, futureAuth: { token: SECRET[2], refresh: SECRET[3] }, ext: { membershipId: SECRET[0] } });
  const pt = JSON.stringify(L.toTemplate(poisoned));
  ok(SECRET.every(x => !pt.includes(x)), 'template from a build with private data in unknown, opaque and nested fields carries none of it', SECRET.filter(x => pt.includes(x)));
  ok(pt.includes('602') && pt.includes('701') && pt.includes('601'), 'template keeps the definition hashes (cosmetic, artifact, plug)');
  ok(JSON.stringify(L.toTemplate(L.toTemplate(poisoned))) .length > 0 && L.toTemplate(L.normalize(JSON.parse(pt))).ext && Object.keys(L.toTemplate(L.normalize(JSON.parse(pt))).ext).length === 0, 'making a template again stays clean');
  ctx.Date = Date;   // the rest of the file runs on the real clock, as before

  console.log('3. clone vs update');
  const c = L.clone(own);
  ok(c.id !== own.id && c.rev === 1 && c.name === 'Own (copy)' && c.provenance.clonedFrom === own.id, 'clone: new id, rev 1, (copy), provenance');
  ok(own.name === 'Own', 'original untouched');

  console.log('4. snapshot, equipped, in-game slots');
  const defs = { 10: { n: 'Dawn', it: 16, tier: 5, b: 3284755031, c: 2 }, 20: { n: 'Gun', i: '/gun.png', it: 3, tier: 5, b: 1498876634, c: 3 }, 30: { n: 'Helm', it: 2, tier: 6, b: 3448274439, c: 2 }, 31: { n: 'Helm2', it: 2, tier: 6, b: 3448274439, c: 2 }, 40: { n: 'HHelm', it: 2, tier: 5, b: 3448274439, c: 1 },
    999: { n: 'Gun (Ornament)', i: '/gun-ornament.png' } };
  const p = { characters: { data: { w: { characterId: 'w', classType: 2, light: 10, dateLastPlayed: '2026-11-01', stats: { 11: 100, 1935470627: 10 } } } },
    characterEquipment: { data: { w: { items: [{ itemHash: 10, itemInstanceId: '1', bucketHash: 3284755031 }, { itemHash: 20, itemInstanceId: '2', bucketHash: 1498876634, overrideStyleItemHash: 999 }, { itemHash: 30, itemInstanceId: '3', bucketHash: 3448274439 }] } } },
    characterInventories: { data: { w: { items: [] } } }, profileInventory: { data: { items: [{ itemHash: 30, itemInstanceId: '4', bucketHash: 3448274439 }, { itemHash: 40, itemInstanceId: '5', bucketHash: 3448274439 }, { itemHash: 31, itemInstanceId: '6', bucketHash: 3448274439 }] } },
    itemComponents: { instances: { data: { 2: { primaryStat: { value: 500 }, gearTier: 5 } } }, sockets: { data: { 1: { sockets: [{ plugHash: 501 }, { plugHash: 502 }] }, 3: { sockets: [{ plugHash: 601 }, { plugHash: 602 }] } } } },
    characterLoadouts: { data: { w: { loadouts: [{ items: [{ itemInstanceId: '2', plugItemHashes: [] }, { itemInstanceId: '99', plugItemHashes: [] }] }, { items: [{ itemInstanceId: '0' }] }] } } } };
  const cat = { 501: 'warlock.solar.supers', 502: 'warlock.solar.aspects', 601: 'enhancements.v2_head', 602: 'shader' };
  const snap = L.snapshot(p, { defs, manifest: 'v1' });
  ok(snap.gameKnown && snap.game.w.length === 2 && snap.game.w[1].empty && snap.game.w[0].missing === 1, 'game slots: empty and missing counted');
  // 05M Phase 1 correction (source review, Dec 21 2026): the snapshot must keep overrideStyleItemHash as the
  // ornament field ornamentIcon() (rating.js) reads -- an item with no applied ornament (instance '1', '3')
  // must still fall back to the base icon unchanged.
  ok(snap.items['2'].ornament === 999 && snap.items['2'].hash === 20 && snap.items['2'].name === 'Gun', 'snapshot keeps overrideStyleItemHash as the ornament field, alongside the item\'s own identity', snap.items['2']);
  ok((snap.items['1'].ornament || 0) === 0 && (snap.items['3'].ornament || 0) === 0, 'an item with no applied ornament has no ornament field set');
  ctx.state = { defs };
  ok(ctx.ornamentIcon(snap.items['2']) === '/gun-ornament.png' && ctx.ornamentIcon(snap.items['2']) !== snap.items['2'].icon, 'ornamentIcon resolves a real, ornament-bearing Loadouts item to the ornament\'s own icon, not the base item icon');
  ok(ctx.ornamentIcon(snap.items['1']) === snap.items['1'].icon, 'and falls back to the base icon for an item with no applied ornament');
  const eq = L.fromEquipped(snap, 'w', { plugCategoryOf: h => cat[h], account: { membershipType: 3, membershipId: '9' } });
  ok(eq.items.map(x => x.id).join() === '2,3' && eq.subclass.id === '1' && eq.subclass.super === 501 && eq.subclass.aspects[0] === 502, 'from equipped: exact instances, subclass sorted');
  ok(eq.mods.join() === '601' && eq.known.mods === 'read' && eq.cosmetics.bySlot.helmet[0] === 602, 'armor mods apart from cosmetics');
  ok(eq.stats.snapshot.source === 'bungie-character' && eq.stats.snapshot.values[11] === 100 && !(1935470627 in eq.stats.snapshot.values), 'Bungie stats snapshot, power left out');
  ok(eq.exotic.armor === 30, 'exotic armor derived');
  const gs = L.fromGameSlot(snap, 'w', 0, {});
  ok(gs.items.length === 2 && gs.items[1].res === 'missing' && gs.items[1].slot === 'unplaced', 'game slot copy keeps a missing reference for review');
  ok(L.exactIds(gs).join() === '2' && L.needsReview(gs).length === 1, 'only the found copy protects');
  threw = ''; try { L.fromGameSlot(snap, 'w', 1, {}); } catch (e){ threw = e.message; }
  ok(/empty/.test(threw), 'an empty slot cannot be copied');
  const noGame = L.snapshot(Object.assign({}, p, { characterLoadouts: undefined }), { defs });
  ok(!noGame.gameKnown && Object.keys(noGame.game).length === 0, 'no component 206: unknown, not "no loadouts"');

  console.log('5. validation (basic only)');
  const bad = L.normalize({ cls: 1, items: [{ slot: 'helmet', hash: 30, id: '3' }, { slot: 'arms', hash: 31, id: '6' }, { slot: 'kinetic', hash: 30, id: '4' }] });
  const v = L.validate(bad, snap);
  ok(!v.ok && v.issues.some(i => /Warlock armor in a Hunter build/.test(i.text)) && v.issues.some(i => /does not go in the Kinetic/.test(i.text)) && v.issues.some(i => /one exotic armor/.test(i.text)), 'class, slot and exotic checks', v.issues);
  ok(/Basic checks only/.test(v.note), 'says it is not a feasibility check');

  console.log('6. store: account scoped, new vs update, revisions, delete after confirmation');
  const s1 = await ST.save(OWNER, L.normalize(Object.assign({}, eq, { account: { membershipType: 3, membershipId: '4611686018467000001' } })), { mode: 'new' });
  ok(s1.rev === 1 && (await ST.list(OWNER)).length === 1 && (await ST.list(OTHER)).length === 0, 'saved for one account; the other sees none');
  let m = ST.readMirror(OWNER);
  ok(Object.keys(m.ids).sort().join() === '1,2,3', 'mirror lists exact instances (subclass included)');
  const s2 = await ST.save(OWNER, s1, { mode: 'new' });
  ok(s2.id !== s1.id && (await ST.list(OWNER)).length === 2, 'save as new with an existing id makes a new build');
  const u = await ST.save(OWNER, Object.assign({}, s1, { name: 'Renamed' }), { mode: 'update', baseRev: 1 });
  ok(u.id === s1.id && u.rev === 2 && u.name === 'Renamed', 'update: same id, rev 2');
  threw = ''; try { await ST.save(OWNER, Object.assign({}, s1, { name: 'Stale' }), { mode: 'update', baseRev: 1 }); } catch (e){ threw = e.message; }
  ok(/changed since you opened it/.test(threw), 'update of an older revision is refused');
  threw = ''; try { await ST.save(OWNER, L.normalize({ account: { membershipType: 3, membershipId: '777' } }), {}); } catch (e){ threw = e.message; }
  ok(/another Destiny account/.test(threw), 'an owned build of another membership is refused');
  threw = ''; try { await ST.save('', b, {}); } catch (e){ threw = e.message; }
  ok(/Sign in/.test(threw), 'no owner, no save');
  await ST.remove(OWNER, s2.id);
  m = ST.readMirror(OWNER);
  ok(Object.keys(m.ids).sort().join() === '1,2,3', 'deleting one of two builds that share copies keeps their protection');
  const realSet = kv.set; kv.set = async () => {};
  threw = ''; try { await ST.remove(OWNER, s1.id); } catch (e){ threw = e.message; }
  kv.set = realSet;
  ok(/did not keep the change/.test(threw) && Object.keys(ST.readMirror(OWNER).ids).length === 3, 'a write that did not stick never removes protection');
  await ST.archive(OWNER, s1.id, true);
  ok(Object.keys(ST.readMirror(OWNER).ids).length === 3, 'archived builds still protect');
  ok(await ST.remove(OWNER, s1.id) === true && Object.keys(ST.readMirror(OWNER).ids).length === 0, 'delete confirmed: protection removed');
  kvMap.set('loadouts:' + OTHER, JSON.stringify({ v: 1, owner: OWNER, rev: 1, builds: {} }));
  threw = ''; try { await ST.list(OTHER); } catch (e){ threw = e.message; }
  ok(/another account/.test(threw), 'a record stamped for another owner is never read');

  console.log('7. reconcile: mirror rebuilt from IndexedDB');
  await ST.save(OWNER, L.normalize({ account: { membershipType: 3, membershipId: '4611686018467000001' }, items: [{ slot: 'kinetic', hash: 20, id: '2' }] }), {});
  delete store['loIds:' + OWNER];
  ok(await ST.reconcile(OWNER) === true && Object.keys(ST.readMirror(OWNER).ids).join() === '2', 'a cleared mirror is rebuilt');
  ok(await ST.reconcile(OWNER) === false, 'no change when they match');

  console.log('7b. storage failures never remove protection');
  const before = Object.keys(ST.readMirror(OWNER).ids).join();
  const brokenKv = { get: async () => { throw new Error('IndexedDB blocked'); }, set: async () => { throw new Error('IndexedDB blocked'); } };
  const SB = L.makeStore(brokenKv, ctx.localStorage);
  threw = ''; try { await SB.reconcile(OWNER); } catch (e){ threw = e.message; }
  ok(/blocked/.test(threw) && Object.keys(ST.readMirror(OWNER).ids).join() === before, 'unreadable IndexedDB: reconcile changes nothing');
  threw = ''; try { await SB.list(OWNER); } catch (e){ threw = e.message; }
  ok(/blocked/.test(threw), 'unreadable IndexedDB: the list is an error, never "no builds"');
  const emptyKv = L.makeStore({ get: async () => undefined, set: async () => {} }, ctx.localStorage);
  ok(await emptyKv.reconcile(OWNER) === false && Object.keys(ST.readMirror(OWNER).ids).join() === before, 'no saved record (cleared or another database): protection kept');
  const SW = L.makeStore({ get: kv.get, set: async () => { throw new Error('write failed'); } }, ctx.localStorage);   // reads work, the write fails
  threw = ''; try { await SW.save(OWNER, L.normalize({ account: { membershipType: 3, membershipId: '4611686018467000001' }, items: [{ slot: 'legs', hash: 20, id: '55' }] }), {}); } catch (e){ threw = e.message; }
  ok(/write failed/.test(threw) && L.protectedSet(OWNER).ids.has('55'), 'failed save: the copy stays protected (protection is added before the write)');
  const fullLs = { getItem: k => ctx.localStorage.getItem(k), setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {} };
  const SF = L.makeStore(kv, fullLs);
  const nBefore = (await ST.list(OWNER)).length;
  threw = ''; try { await SF.save(OWNER, L.normalize({ account: { membershipType: 3, membershipId: '4611686018467000001' }, items: [{ slot: 'arms', hash: 20, id: '66' }] }), {}); } catch (e){ threw = e.message; }
  ok(/could not record which items/.test(threw) && (await ST.list(OWNER)).length === nBefore, 'protection list full: the build is not saved (never saved unprotected)');
  const cur = (await ST.list(OWNER))[0];
  threw = ''; try { await SW.save(OWNER, Object.assign({}, cur, { items: [] }), { mode: 'update', baseRev: cur.rev }); } catch (e){ threw = e.message; }
  ok(threw && L.protectedSet(OWNER).ids.has('2'), 'failed update that drops an item: that item stays protected');
  threw = ''; try { await SW.archive(OWNER, cur.id, true, cur.rev); } catch (e){ threw = e.message; }
  ok(threw && L.protectedSet(OWNER).ids.has('2'), 'failed archive: protection unchanged');
  await ST.reconcile(OWNER);   // back to the confirmed state for the next section
  ok(!L.protectedSet(OWNER).ids.has('55'), 'reconcile against a readable record drops ids no saved build holds');

  console.log('8. shared resolver: in-game loadouts + saved builds');
  store.acctOwner = OWNER;
  const lo = W.loadoutIds({ characterLoadouts: { data: { w: { loadouts: [{ items: [{ itemInstanceId: '7' }] }] } } } });
  ok(lo.known && lo.ids.has('7') && lo.ids.has('2') && lo.game.has('7') && lo.builds.has('2'), 'both sources merged, each kept apart');
  ok(W.inLoadout(lo, '2') === true && W.inLoadout(lo, '7') === true && W.inLoadout(lo, '8') === false, 'inLoadout: true / false when both are known');
  const lo2 = W.loadoutIds({});
  ok(!lo2.known && W.inLoadout(lo2, '2') === true && W.inLoadout(lo2, '8') === null, 'no 206: a build copy is still protected, others unknown');
  store['loIds:' + OWNER] = '{broken';
  const lo3 = W.loadoutIds({ characterLoadouts: { data: {} } });
  ok(!lo3.known && W.inLoadout(lo3, '8') === null, 'unreadable build list: unknown, never safe');
  delete store['loIds:' + OWNER]; await ST.reconcile(OWNER);
  ok(W.inLoadout(W.loadoutIds({ characterLoadouts: { data: {} } }), '9') === false, 'reconciled again: known');
  store.acctOwner = OTHER;
  ok(W.inLoadout(W.loadoutIds({ characterLoadouts: { data: {} } }), '2') === false && !L.has('2'), 'another account: the first account\'s builds protect nothing');
  delete store.acctOwner;
  ok(L.protectedSet().known && L.protectedSet().ids.size === 0, 'signed out: nothing protected or shown');
  store.acctOwner = OWNER;

  console.log('9. reasons on every surface: a build is named as a build');
  W.loadoutIds({ characterLoadouts: { data: {} } });   // game read: 2 is in no in-game loadout
  store['verdicts:weapons'] = JSON.stringify({ at: Date.now(), owner: OWNER, m: { 2: ['trash', 'x', '1/1', 0, null, { v: 'trash', h: 20, p: 'none', pw: [], cl: 'candidate', c: 'h', ev: W.VERSION }] } });
  const wr = V.fromSaved('2', { hash: 20, locked: false, equipped: false, loadout: false });
  ok(wr.pw.includes('In a saved build (D2 Command Center)') && !wr.pw.includes('Used in a saved loadout') && wr.cl !== 'candidate' && wr.lo === 'yes', 'weapon: build protection, not a cleanup candidate', wr.pw);
  const ar = A.eligibility({ v: 'trash', rated: true, stale: '', equipped: false, locked: false, loadout: true, build: true, game: false, tags: [] });
  ok(ar.pw.includes('In a saved build (D2 Command Center)') && !ar.pw.includes('Used in a saved loadout') && ar.cl === 'review' && !ar.junk, 'armor: build protection, no junk');
  const both = A.eligibility({ v: 'trash', rated: true, loadout: true, build: true, game: true, tags: [] });
  ok(both.pw.includes('Used in a saved loadout') && both.pw.includes('In a saved build (D2 Command Center)'), 'in both: both reasons');
  ok(!wr.pw.some(w => /tag/i.test(w)), 'never shown as a tag');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
