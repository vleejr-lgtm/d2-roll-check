/* 05K shared game data (gamedata.js) and the local slim release tool (tools/manifest/release.js):
   node tests/gamedata_tests.js. Synthetic definitions only; no network. */
'use strict';
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const GD = require('../gamedata.js'), R = require('../tools/manifest/release.js'), ModRules = require('../modrules.js');
let pass = 0, fail = 0;
const check = (c, m) => { if (c){ pass++; console.log('  ok   ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const throws = (fn, re, m) => { try { fn(); check(false, m + ' (did not throw)'); } catch (e){ check(re.test(e.message), m + ' [' + e.message + ']'); } };
const tick = () => new Promise(r => setTimeout(r, 5));
const sha = b => crypto.createHash('sha256').update(Buffer.from(b)).digest('hex');

/* a tiny browser: storage, network and Web Locks the tests can break */
function world(){
  const w = { store: new Map(), files: new Map(), log: [], warns: [], broken: new Set(), saveData: false, config: {}, putFails: false, chains: new Map() };
  w.locks = { request(name, opts, fn){ const prev = w.chains.get(name) || Promise.resolve(); const run = prev.then(() => fn()); w.chains.set(name, run.catch(() => {})); return run; } };
  w.io = {
    get: async k => { const v = w.store.get(k); return v == null ? v : JSON.parse(v); },
    put: async (k, v) => { if (!w.putFails) w.store.set(k, JSON.stringify(v)); },
    fetch: async url => {
      w.log.push(url); await tick();
      if (w.broken.has(url) || w.broken.has('*')) throw new Error('network down');
      if (!w.files.has(url)) return { ok: false, status: 404 };
      const buf = Buffer.from(w.files.get(url));
      return { ok: true, status: 200, json: async () => JSON.parse(buf.toString('utf8')), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
    },
    locks: w.locks, digest: async b => sha(b), config: () => w.config, saveData: () => w.saveData,
    status: () => {}, warn: (m, e) => w.warns.push(m + ' ' + ((e && e.message) || ''))
  };
  w.page = () => GD.create(w.io);       // a new page or tab sharing this browser's storage
  w.serve = (p, o) => w.files.set('https://www.bungie.net' + p, JSON.stringify(o));
  w.hits = p => w.log.filter(u => u.endsWith(p)).length;
  return w;
}
const P = (t, v) => '/common/destiny2_content/json/en/' + t + '-' + v + '.json';
const man = (v, types) => ({ version: 'v' + v, jsonWorldComponentContentPaths: { en: Object.fromEntries(['DestinyInventoryItemLiteDefinition', 'DestinyEquipableItemSetDefinition', ...(types || [])].map(t => [t, P(t, v)])) } });
const items = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(100 + i), { hash: 100 + i, displayProperties: { name: 'Item ' + i, icon: '/i.png' }, itemType: 3, itemTypeDisplayName: 'Hand Cannon', classType: 3, inventory: { tierType: 5, bucketTypeHash: 7 } }]));
const SETS = { 1: { displayProperties: { name: 'Test Set' }, setItems: [100, 101] } };
const serveNames = (w, v, n) => { w.serve(P('DestinyInventoryItemLiteDefinition', v), items(n)); w.serve(P('DestinyEquipableItemSetDefinition', v), SETS); };
const LITE = 'DestinyInventoryItemLiteDefinition-1.json';

(async () => {
  /* ---- item names ---- */
  {
    const w = world(); serveNames(w, 1, 5);
    const a = w.page(), b = w.page();
    const [r1, r2, r3] = await Promise.all([a.liteDefs(man(1)), a.liteDefs(man(1)), b.liteDefs(man(1))]);
    check(w.hits(LITE) === 1, 'three callers on two pages at once: one download');
    check(Object.keys(r1.data).length === 5 && r3.data['100'].n === 'Item 0' && r2.sets['100'] === 'Test Set', 'all of them get the names and sets');
    check(JSON.stringify(r1.data['100']) === JSON.stringify({ n: 'Item 0', i: '/i.png', t: 'Hand Cannon', it: 3, tier: 5, b: 7, c: 3 }), 'row shape is the one pages already read (manifestArmor)');
    const r4 = await w.page().liteDefs(man(1));
    check(w.hits(LITE) === 1 && !r4.stale, 'same version later: no download');
    serveNames(w, 2, 6);
    const r5 = await w.page().liteDefs(man(2));
    check(w.hits('DestinyInventoryItemLiteDefinition-2.json') === 1 && Object.keys(r5.data).length === 6, 'new version: downloaded again');
    const fails = (p, re) => p.then(() => false, e => re.test(e.message));
    w.broken.add('*');
    check(await fails(w.page().liteDefs(man(3)), /network down/), 'failed download of a new version: an error, never the earlier names as current');
    check(JSON.parse(w.store.get('manifestArmor')).version === 'v2' && Object.keys(JSON.parse(w.store.get('manifestArmor')).data).length === 6, 'and the saved copy is untouched');
    w.broken.clear();
    check((await w.page().liteDefs(man(2))).version === 'v2', 'which still serves its own version without a download');
    const e = world(); e.broken.add('*');
    check(await fails(e.page().liteDefs(man(1)), /network down/) && !e.store.size, 'no saved copy and no network: an error, nothing saved');
  }
  {
    const w = world(); serveNames(w, 1, 3000); await w.page().liteDefs(man(1));
    const fails = (p, re) => p.then(() => false, e => re.test(e.message));
    serveNames(w, 2, 1000);
    check(await fails(w.page().liteDefs(man(2)), /much smaller/), 'a file under half the size of the saved one is refused');
    w.serve(P('DestinyInventoryItemLiteDefinition', 3), []);
    check(await fails(w.page().liteDefs(man(3)), /expected shape/), 'a file of the wrong shape is refused');
    w.serve(P('DestinyInventoryItemLiteDefinition', 4), {});
    check(await fails(w.page().liteDefs(man(4)), /empty/) && JSON.parse(w.store.get('manifestArmor')).version === 'v1', 'an empty file is refused; the saved copy stays');
  }
  {
    const w = world(); serveNames(w, 1, 5); w.files.delete('https://www.bungie.net' + P('DestinyEquipableItemSetDefinition', 1));
    const r = await w.page().liteDefs(man(1));
    check(JSON.stringify(r.sets) === '{}' && JSON.parse(w.store.get('manifestArmor')).setsMissing, 'sets unavailable: names still saved, sets marked missing');
    w.serve(P('DestinyEquipableItemSetDefinition', 1), SETS);
    const r2 = await w.page().liteDefs(man(1));
    check(r2.sets['101'] === 'Test Set' && w.hits(LITE) === 1 && !JSON.parse(w.store.get('manifestArmor')).setsMissing, 'next load fetches only the sets');
    const r3 = await w.page().liteDefs(man(1), { wantRaw: true });
    check(r3.raw && r3.raw['100'].displayProperties.name === 'Item 0', 'wantRaw gives the table itself (shader list)');
    const q = world(); serveNames(q, 1, 5); q.putFails = true;
    check(Object.keys((await q.page().liteDefs(man(1))).data).length === 5, 'storage full: the page still gets the data');
  }

  /* ---- property names from outside (CodeQL prototype pollution) ---- */
  {
    const BAD = ['__proto__', 'constructor', 'prototype'];
    const clean = o => Object.getPrototypeOf(o) === Object.prototype && !BAD.some(k => Object.prototype.hasOwnProperty.call(o, k)) && ({}).polluted === undefined;
    check([0, 1, 4294967295, '0', '12', '4294967295'].every(GD.isHash), 'isHash: whole numbers up to 2^32-1, as numbers or plain digits');
    check(![-1, 1.5, 4294967296, NaN, null, undefined, {}, [5], '', ' 12', '012', '-1', '1e3', '0x10', '4294967296', ...BAD, 'toString'].some(GD.isHash), 'isHash: everything else is refused');
    // JSON.parse makes these OWN keys, so an own-key test alone lets them through
    const evil = extra => '{"__proto__":{"polluted":1' + (extra || '') + '},"constructor":{"polluted":2},"prototype":{"polluted":3},';
    const w = world();
    const SD = 'DestinyStatDefinition';
    w.files.set('https://www.bungie.net' + P(SD, 1), evil() + '"5":{"hash":5},"6":{"hash":6}}');
    const d = w.page(); d.noteManifest(man(1, [SD]));
    const got = await d.answer(SD, ['__proto__', 'constructor', 'prototype', 5, 6]);
    check(clean(got) && Object.keys(got).join() === '5,6', 'a table with those names answers only for hashes');
    check(await d.peek(SD, '__proto__') === undefined && await d.peek(SD, 'constructor') === undefined, 'and a single lookup of them finds nothing');
    w.files.set('https://www.bungie.net' + P('DestinyInventoryItemLiteDefinition', 1), evil() + '"100":{"displayProperties":{"name":"A"}}}');
    w.files.set('https://www.bungie.net' + P('DestinyEquipableItemSetDefinition', 1), '{"1":{"displayProperties":{"name":"S"},"setItems":["__proto__","constructor",100]}}');
    const names = await d.liteDefs(man(1, [SD]));
    check(clean(names.data) && Object.keys(names.data).join() === '100' && clean(names.sets) && Object.keys(names.sets).join() === '100', 'item names and set names take hash keys only');
    const S = require('../slimrules.js');
    const slimmed = S.slim(JSON.parse(evil().slice(0, -1) + ',"hash":1,"plug":{}}'));
    check(clean(slimmed) && Object.keys(slimmed).join() === 'hash,plug', 'a trimmed definition never takes those field names');

    const req = o => Object.assign({ id: 1, op: 'answer', type: SD, hashes: [5], man: { version: 'v1', paths: { [SD]: P(SD, 1) } } }, o);
    const ok = GD.readRequest(req({ extra: 1, config: { localDefs: false, dataBase: 7, other: 1 } }));
    check(ok && !('extra' in ok) && ok.config.localDefs === false && ok.config.dataBase === undefined && !('other' in ok.config) && ok.mayBuild === false, 'a good request keeps only the expected fields');
    const BADREQ = [null, 5, 'x', [], {}, req({ id: '1' }), req({ id: 1.5 }), req({ op: 'clear' }), req({ type: '__proto__' }), req({ type: 'constructor' }), req({ type: 'DestinyVendorDefinition' }), req({ type: ['DestinyStatDefinition'] }),
      req({ hashes: '5' }), req({ hashes: [] }), req({ hashes: ['__proto__'] }), req({ hashes: [5, 'constructor'] }), req({ hashes: new Array(GD.MAX_HASHES + 1).fill(1) }),
      req({ man: null }), req({ man: { version: 1, paths: {} } }), req({ man: { version: 'v1', paths: JSON.parse('{"__proto__":"/common/destiny2_content/json/en/a-1.json"}') } }),
      req({ man: { version: 'v1', paths: { [SD]: 'https://evil.example/x.json' } } }), req({ man: { version: 'v1', paths: { [SD]: '/common/destiny2_content/json/en/../../x.json' } } })];
    check(BADREQ.every(q => GD.readRequest(q) === null), 'malformed requests are refused (' + BADREQ.length + ' shapes)');

    const into = new Map();
    check([null, 5, 'x', {}, { 0: [5, {}] }].every(l => GD.readPairs(into, l) === false) && into.size === 0, 'a reply that is not a list is refused');
    check(GD.readPairs(into, [['__proto__', { polluted: 1 }], ['constructor', {}], [5], [5, {}, 1], [6, 'x'], [7, null], [8, []], 'x', [9, { hash: 9 }]]) && [...into.keys()].join() === '9' && clean(Object.fromEntries(into)), 'bad entries in a reply are left out');
    check(GD.toPairs(JSON.parse(evil() + '"3":{"hash":3}}')).map(p => p[0]).join() === '3' && GD.toPairs(null).length === 0, 'only hash entries are sent');
    const held = { 1: { n: 'old' }, 2: { n: 'kept' } };
    const merged = GD.mergeByHash(held, JSON.parse('{"__proto__":{"polluted":1},"constructor":{"x":1},"prototype":{},"1":{"n":"new"},"3":{"n":"added"}}'));
    check(Object.keys(merged).join() === '1,2,3' && merged[1].n === 'new' && merged[2].n === 'kept' && clean(merged) && held[1].n === 'old' && Object.keys(GD.mergeByHash(undefined, null)).length === 0,
      'merging whole tables takes hash names only, the later table winning');
  }

  /* ---- whole tables ---- */
  const T = 'DestinyPlugSetDefinition', table = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [String(4000000000 + i), { hash: 4000000000 + i, reusablePlugItems: [] }]));
  const hs = n => Array.from({ length: n }, (_, i) => 4000000000 + i);
  const none = async () => [];
  {
    const w = world(); w.serve(P(T, 1), table);
    const a = w.page(); a.noteManifest(man(1, [T]));
    check(Object.keys(await a.prime(T, hs(5), none)).length === 0 && !w.log.length, 'a few hashes of a large table: no table download');
    check(Object.keys(await a.prime(T, hs(40), async hs => hs)).length === 0 && !w.log.length, 'hashes already saved one by one: no table download');
    const b = w.page(); b.noteManifest(man(1, [T]));
    const [x, y] = await Promise.all([a.prime(T, hs(20), none), b.prime(T, hs(30), none)]);
    check(w.hits(T + '-1.json') === 1 && Object.keys(x).length === 20 && Object.keys(y).length === 30, 'many hashes on two pages: the table once, unsigned hashes intact');
    check(x['4000000000'].hash === 4000000000, 'the definition is the table entry');
    const q = w.page(); q.noteManifest(man(1, [T]));
    let warm = 0; const get0 = w.io.get; w.io.get = k => { warm++; return get0(k); };
    check(Object.keys(await q.prime(T, hs(20), async hs => hs)).length === 0 && warm === 0, 'a warm page: nothing saved one by one is read from the table again');
    w.io.get = get0;
    const c = w.page(); c.noteManifest(man(1, [T]));
    check(Object.keys(await c.prime(T, hs(2), none)).length === 2 && (await c.peek(T, 4000000007)).hash === 4000000007 && w.hits(T + '-1.json') === 1, 'saved table answers any batch and single reads without a download');
    check((await c.peek(T, 123)) === undefined && Object.keys(await c.prime(T, [123, 4000000001], none)).length === 1, 'a hash the table lacks is left to the per hash read');
    w.serve(P(T, 2), { 4000000001: { hash: 4000000001, reusablePlugItems: [{ plugItemHash: 9 }] } });
    const d = w.page(); d.noteManifest(man(2, [T]));
    check((await d.peek(T, 4000000001)) === undefined, 'a new table file: the old copy is not used');
    let reads = 0; const get = w.io.get; w.io.get = k => { reads++; return get(k); };
    await d.peek(T, 4000000002); await d.peek(T, 4000000003);
    w.io.get = get;
    check(reads === 0, 'and the old record is not read again for every later single lookup');
    check((await d.prime(T, hs(20), none))['4000000001'].reusablePlugItems.length === 1 && w.hits(T + '-2.json') === 1, 'and the new one is fetched once');
  }
  {
    const w = world(); const a = w.page(); a.noteManifest(man(1, [T]));
    w.broken.add('*');
    check(Object.keys(await a.prime(T, hs(20), none)).length === 0, 'table download fails: nothing, no throw');
    const n = w.log.length; await a.prime(T, hs(30), none);
    check(w.log.length === n, 'and it is not retried on this page (no fallback storm)');
    w.broken.clear(); w.serve(P(T, 1), table); w.saveData = true;
    const b = w.page(); b.noteManifest(man(1, [T]));
    check(Object.keys(await b.prime(T, hs(20), none)).length === 0 && w.log.length === n, 'data saver: large tables are not downloaded');
    const c = w.page(); c.noteManifest({ version: 'v1', jsonWorldComponentContentPaths: { en: { [T]: 'https://example.invalid/x.json', DestinyStatDefinition: '/../x.json' } } });
    check(Object.keys(await c.prime(T, hs(20), none)).length === 0 && Object.keys(await c.prime('DestinyStatDefinition', [1, 2], none)).length === 0 && w.log.length === n, 'only Bungie content paths are fetched');
    const d = w.page();
    check(Object.keys(await d.prime(T, hs(20), none)).length === 0 && !d.covers(T), 'no manifest read yet: per hash as before');
    check(a.covers(T) && !a.covers('DestinyLoadoutNameDefinition') && !a.covers('DestinyInventoryItemDefinition'), 'only listed types are covered; item definitions only when slim data is configured');
    check(Object.keys(await a.prime('DestinyVendorDefinition', hs(40), none)).length === 0, 'types not listed are never fetched as tables');
    await a.clear();
    check(JSON.parse(w.store.get('defTable:' + T)) === null, 'clear forgets saved tables');
  }

  /* ---- a file can change without its version; a cached 404 is stepped past once ---- */
  {
    const fails = (p, re) => p.then(() => false, e => re.test(e.message));
    const w = world(); serveNames(w, 1, 5); await w.page().liteDefs(man(1));
    check(JSON.parse(w.store.get('manifestArmor')).path === P('DestinyInventoryItemLiteDefinition', 1), 'the saved names carry their content path');
    const moved = man(1); moved.jsonWorldComponentContentPaths.en.DestinyInventoryItemLiteDefinition = P('DestinyInventoryItemLiteDefinition', '1b');
    w.serve(P('DestinyInventoryItemLiteDefinition', '1b'), items(7));
    check(Object.keys((await w.page().liteDefs(moved)).data).length === 7, 'same version, new file: downloaded again');
    const old = JSON.parse(w.store.get('manifestArmor')); delete old.path; w.store.set('manifestArmor', JSON.stringify(old));
    const n = w.log.length; await w.page().liteDefs(moved);
    check(w.log.length === n && JSON.parse(w.store.get('manifestArmor')).path === P('DestinyInventoryItemLiteDefinition', '1b'), 'a copy saved without a path: no download, the path is recorded');
    const q = world(); serveNames(q, 1, 5);
    const url = 'https://www.bungie.net' + P('DestinyInventoryItemLiteDefinition', 1);
    q.files.set(url + '?d2rc', q.files.get(url)); q.files.delete(url);
    check(Object.keys((await q.page().liteDefs(man(1))).data).length === 5 && q.hits(LITE) === 1 && q.hits(LITE + '?d2rc') === 1, 'a cached error on the content path: one more try with the fixed query');
    const z = world();
    check(await fails(z.page().liteDefs(man(1)), /HTTP 404/) && z.log.filter(u => /Lite/.test(u)).length === 2, 'still missing: two requests, then the error');
    const odd = world(); const m = man(1); m.jsonWorldComponentContentPaths.en.DestinyInventoryItemLiteDefinition = '/elsewhere/lite.json';
    check(await fails(odd.page().liteDefs(m), /HTTP 404/) && odd.log.filter(u => /lite/.test(u)).length === 1, 'a path of another shape is never retried with a query');
  }

  /* ---- the item table split entry by entry ---- */
  {
    const S = require('../slimrules.js');
    const doc = { 1: { a: 'quote " brace } [ ' + String.fromCharCode(92), b: [1, { c: String.fromCharCode(92, 92) }], d: 'é–✓' }, 4294967295: { plug: {}, e: '{"x":1}' }, 3: {} };
    const text = JSON.stringify(doc);
    const read = parts => { const got = {}; const sp = S.splitter((k, e) => { got[k] = JSON.parse(e); }); parts.forEach(x => sp.push(x)); sp.end(); return JSON.stringify(got); };
    const want = read([text]);
    let bad = 0;
    for (let i = 0; i <= text.length; i++) for (const j of [i, Math.min(text.length, i + 1), Math.min(text.length, i + 7)]) if (read([text.slice(0, i), text.slice(i, j), text.slice(j)]) !== want) bad++;
    check(want === JSON.stringify(doc) && bad === 0 && read([...text]) === want, 'split at every offset and one character at a time: the same entries');
    const refused = t => { try { read([t]); return false; } catch { return true; } };
    check(refused(text.slice(0, -1)) && refused('[{"a":1}]') && refused(text + '{}') && refused('') && refused('<html></html>'), 'a truncated, extended, empty or other shaped body is refused');
    const big = S.splitter(() => {}, { entry: 50, total: 1000 });
    throws(() => big.push('{"1":{"a":"' + 'x'.repeat(100)), /too large/, 'one entry over the limit is refused');
  }
  /* ---- plug definitions trimmed in the browser ---- */
  {
    const ITEM = 'DestinyInventoryItemDefinition', S = require('../slimrules.js');
    const defs = {};
    for (let i = 0; i < 300; i++) defs[4000000000 + i] = { hash: 4000000000 + i, displayProperties: { name: 'Plug ' + i }, plug: { plugCategoryIdentifier: i % 2 ? 'enhancements.v2_general' : 'shader', energyCost: { energyCost: 3 } }, investmentStats: [{ statTypeHash: 1, value: i }], preview: { dropped: true } };
    defs[7] = { hash: 7, displayProperties: { name: 'A weapon, no plug' } };
    const hs = n => Array.from({ length: n }, (_, i) => 4000000000 + i);
    const streamed = w => { w.io.fetch0 = w.io.fetch; w.io.fetch = async url => { const r = await w.io.fetch0(url); if (r.ok){ const buf = new Uint8Array(await r.arrayBuffer());
      r.body = new ReadableStream({ start(c){ for (let i = 0; i < buf.length; i += 977) c.enqueue(buf.slice(i, i + 977)); c.close(); } }); } return r; };
      w.io.rules = { slim: S, mods: ModRules }; w.io.mayBuild = () => w.may !== false; return w; };
    const open = w => { const d = w.page(); d.noteManifest(man(1, [ITEM])); return d; };
    const none = async () => [];
    const w = streamed(world()); w.serve(P(ITEM, 1), defs);
    check(open(w).covers(ITEM) && Object.keys(await open(w).prime(ITEM, hs(100), none)).length === 0 && !w.log.length, 'a short list: no item table download');
    const a = open(w), b = open(w);
    const [x, y] = await Promise.all([a.prime(ITEM, [...hs(200), 7], none), b.prime(ITEM, hs(160), none)]);
    check(w.log.length === 1 && Object.keys(x).length === 200 && Object.keys(y).length === 160, 'a long list on two pages: one download, plug entries answered, the non plug left to Bungie');
    check(JSON.stringify(x[4000000001]) === JSON.stringify(S.slim(defs[4000000001])) && !('preview' in x[4000000001]), 'each answer is the definition minus the unused fields');
    const rec = JSON.parse(w.store.get('defLocal'));
    check(rec.path === P(ITEM, 1) && rec.count === 300 && rec.groups.sort().join() === 'plugs-armor,plugs-cosmetic', 'one record names the path and the groups');
    check(Object.keys(await open(w).prime(ITEM, hs(3), none)).length === 3 && w.log.length === 1, 'later pages answer even a short list from it');
    /* the player's own records share the database: no build, failure or removal touches them, and a part is never left over */
    {
      const MINE = ['loadouts:B1:42', 'd2rcArchive:B1:42', 'd2rcImport:B1:42', 'cloudSync:B1:42', 'cloudOwned:B1:42', 'acctStash:B1:42', 'towerMap', 'wlSlim', 'intel', 'tags', 'notes', 'ent:DestinyStatDefinition:5'];
      check(MINE.every(k => !GD.isPublicKey(k)) && GD.isPublicKey('defLocal') && GD.isPublicKey('defLocalChunk:plugs-armor'), 'the worker may write public data keys only');
      check([...new Set([...Object.values(S.GROUP), 'plugs-other'])].sort().join() === [...GD.LOCAL_GROUPS].sort().join(), 'every part a build can write is a part removal knows');
      const m = streamed(world()); m.serve(P(ITEM, 1), defs);
      for (const k of MINE) m.store.set(k, JSON.stringify({ mine: k }));
      const intact = () => MINE.every(k => m.store.get(k) === JSON.stringify({ mine: k }));
      const written = [], put = m.io.put; m.io.put = async (k, v) => { written.push(k); return put(k, v); };
      const noParts = () => GD.LOCAL_GROUPS.every(g => JSON.parse(m.store.get('defLocalChunk:' + g) || 'null') === null) && JSON.parse(m.store.get('defLocal') || 'null') === null;
      let parts = 0; m.io.put = async (k, v) => { written.push(k); if (k.startsWith('defLocalChunk') && v && ++parts === 2) return false; return put(k, v); };
      await open(m).prime(ITEM, hs(200), none);
      check(parts === 2 && noParts() && intact(), 'storage fills after the first part: that part is removed again');
      m.io.put = async (k, v) => { written.push(k); return put(k, v); };
      m.store.delete('defLocalFail');
      const d = open(m); await d.prime(ITEM, hs(200), none);
      check(JSON.parse(m.store.get('defLocal')).count === 300, 'built');
      m.config = { localDefs: false };
      check(Object.keys(await open(m).prime(ITEM, hs(200), none)).length === 0 && Object.keys(await d.prime(ITEM, hs(5), none)).length === 0, 'turned off: a saved copy is not read either, also by a page that had it in memory');
      await d.clearLocal();
      check(noParts() && intact(), 'removal takes the copy and nothing else');
      await d.clear();
      check(intact() && written.every(GD.isPublicKey), 'full re-download too; every key ever written is a public data key');
      m.config = {};
      for (const [limits, label] of [[{ plugs: 10 }, 'too many plugs'], [{ text: 2000 }, 'too much text']]){
        const t = streamed(world()); t.serve(P(ITEM, 1), defs); t.io.limits = limits;
        check(Object.keys(await open(t).prime(ITEM, hs(200), none)).length === 0 && !t.store.has('defLocal') && !t.store.has('defLocalChunk:plugs-armor') && JSON.parse(t.store.get('defLocalFail')).path === P(ITEM, 1), label + ': the build stops and stores nothing');
      }
    }
    const next = man(2, [ITEM]); const c = w.page(); c.noteManifest(next);
    check(Object.keys(await c.prime(ITEM, hs(3), none)).length === 0 && w.log.length === 1, 'a new content path: the old data is not used');
    w.serve(P(ITEM, 2), defs); w.may = false;
    check(Object.keys(await c.prime(ITEM, hs(200), none)).length === 0 && w.log.length === 1, 'a limited connection or device: no download');
    w.may = true; w.saveData = true;
    check(Object.keys(await c.prime(ITEM, hs(200), none)).length === 0 && w.log.length === 1, 'data saver: no download');
    w.saveData = false; w.config = { localDefs: false };
    check(Object.keys(await c.prime(ITEM, hs(200), none)).length === 0 && w.log.length === 1, 'switched off in config: no download');
    w.config = {};
    w.store.delete('defLocalChunk:plugs-armor');
    const d = open(w); const part = await d.prime(ITEM, hs(10), none);
    check(Object.keys(part).length === 5 && JSON.parse(w.store.get('defLocal')) === null, 'an evicted part: the rest answers, the record is dropped');
    await d.clear();
    check(JSON.parse(w.store.get('defLocalChunk:plugs-cosmetic')) !== undefined && JSON.parse(w.store.get('defLocalFail')) === null, 'clear runs without a record');

    const broken = streamed(world()); broken.files.set('https://www.bungie.net' + P(ITEM, 1), JSON.stringify(defs).slice(0, 5000));
    check(Object.keys(await open(broken).prime(ITEM, hs(200), none)).length === 0 && !broken.store.has('defLocal') && !broken.store.has('defLocalChunk:plugs-armor'), 'a truncated download stores nothing');
    const n = broken.log.length; await open(broken).prime(ITEM, hs(200), none);
    check(broken.log.length === n && JSON.parse(broken.store.get('defLocalFail')).path === P(ITEM, 1), 'and is not tried again for that file for a day, on any page');
    const full = streamed(world()); full.serve(P(ITEM, 1), defs);
    const put = full.io.put; full.io.put = async (k, v) => { if (k.startsWith('defLocalChunk')) return false; return put(k, v); };
    check(Object.keys(await open(full).prime(ITEM, hs(200), none)).length === 0 && !full.store.get('defLocal')?.includes('index'), 'storage full: no record claims data that is not there');
  }

  /* ---- the release tool ---- */
  const plug = (h, cat, extra) => Object.assign({ hash: h, displayProperties: { name: 'Plug ' + h, description: 'Ünïcode ✓', icon: '/p.png' }, itemType: 19,
    plug: { plugCategoryIdentifier: cat, energyCost: { energyCost: 3 } }, investmentStats: [{ statTypeHash: 2996146975, value: 10 }], translationBlock: { big: 1 }, quality: {}, collectibleHash: 5 }, extra || {});
  const tableOf = (n, bump) => {
    const o = { 1: { hash: 1, displayProperties: { name: 'Not a plug' } } };
    const cats = ['enhancements.v2_general', 'v400.weapon.mod_damage', 'shader', 'hunter.arc.supers', 'frames'];
    for (let i = 0; i < n; i++) o[String(3000000000 + i)] = plug(3000000000 + i, cats[i % cats.length]);
    if (bump) o['3000000000'] = plug(3000000000, cats[0], { itemTypeDisplayName: 'Changed' });
    return o;
  };
  const c1 = R.build(tableOf(60), { manifest: 'v1' }), again = R.build(JSON.parse(JSON.stringify(tableOf(60))), { manifest: 'v1' });
  check(c1.release.build === again.release.build && [...c1.files].every(([f, b]) => again.files.get(f).equals(b)), 'the same input gives the same bytes and the same build id');
  check(R.build(tableOf(60, true), { manifest: 'v1' }).release.build !== c1.release.build && R.build(tableOf(60), { manifest: 'v2' }).release.build !== c1.release.build, 'any content or manifest change: a new build id');
  check(c1.release.plugs === 60 && c1.release.chunks.map(c => c.name).includes('index') && c1.release.chunks.length >= 5, 'plugs only, partitioned by plug kind: ' + c1.release.chunks.map(c => c.name).join(' '));
  {
    const full = plug(3000000000, 'enhancements.v2_general'), s = R.slim(full);
    check(!('translationBlock' in s) && !('quality' in s) && s.collectibleHash === 5 && s.displayProperties.description === 'Ünïcode ✓', 'only the audited fields are dropped');
    check(JSON.stringify(ModRules.modFromDef(s)) === JSON.stringify(ModRules.modFromDef(full)), 'mod rules read the slim definition the same as the full one');
  }
  throws(() => R.build({ 5: plug(6, 'x') }, { manifest: 'v1' }), /not its definition hash/, 'a key that is not the definition hash is refused');
  throws(() => R.build({}, { manifest: 'v1' }), /No plug/, 'an empty table is refused');

  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'd2rc-data-'));
  const p1 = R.publish(out, c1, { expected: null });
  check(p1.published && R.readPointer(out).build === c1.release.build && R.verify(out, c1.release.build).plugs === 60, 'publish: files, then verify, then the pointer');
  check(R.publish(out, c1, {}).reason === 'unchanged', 'publishing the same build again does nothing');
  const c2 = R.build(tableOf(61), { manifest: 'v2' });
  throws(() => R.publish(out, c2, { expected: null }), /changed while this one was built/, 'a job that saw an older pointer cannot publish over a newer one');
  fs.writeFileSync(path.join(out, 'publish.lock'), '');
  throws(() => R.publish(out, c2, {}), /Another publish/, 'a held lock refuses a second publisher');
  fs.unlinkSync(path.join(out, 'publish.lock'));
  throws(() => R.publish(out, R.build(tableOf(20), { manifest: 'v2' }), {}), /nothing published/, 'a candidate that lost plugs is refused');
  const broken = { release: c2.release, files: new Map([...c2.files].slice(1)) };
  throws(() => R.publish(out, broken, {}), /ENOENT/, 'an incomplete upload never moves the pointer');
  check(R.readPointer(out).build === c1.release.build, 'the last good release is still current');
  R.publish(out, c2, { expected: c1.release.build });
  check(R.readPointer(out).build === c2.release.build && R.readPointer(out).previous === c1.release.build, 'the next release keeps the previous one');
  {
    const f = path.join(out, 'releases', c2.release.build, c2.release.chunks[1].file), good = fs.readFileSync(f);
    fs.writeFileSync(f, Buffer.concat([good, Buffer.from(' ')]));
    throws(() => R.verify(out, c2.release.build), /wrong length/, 'a changed file fails verification');
    const flip = Buffer.from(good); flip[flip.length - 3] ^= 1; fs.writeFileSync(f, flip);
    throws(() => R.verify(out, c2.release.build), /checksum/, 'same length, other bytes: checksum mismatch');
    throws(() => R.publish(out, c2, { expected: 'ffffffffffffffff' }), /changed while/, 'compare and set again');
    fs.writeFileSync(f, good);
  }
  R.rollback(out);
  check(R.readPointer(out).build === c1.release.build && R.readPointer(out).previous === c2.release.build, 'rollback moves the pointer to the previous verified release');
  const c3 = R.build(tableOf(62), { manifest: 'v3' }); R.publish(out, c3, {});
  const releases = () => fs.readdirSync(path.join(out, 'releases'));
  check(releases().length === 3, 'a replaced release stays during the grace period');
  R.cleanup(out, R.readPointer(out), { graceMs: 0, now: Date.now() + 1000 });
  check(releases().sort().join() === [c1.release.build, c3.release.build].sort().join(), 'cleanup keeps the current and previous releases only');

  /* ---- the browser reader on the tool's own output ---- */
  const web = () => {
    const w = world(); w.config = { dataBase: 'data/v1/' };
    const load = () => {
      const ptr = R.readPointer(out); w.files.set('data/v1/current.json', JSON.stringify(ptr));
      const dir = path.join(out, 'releases', ptr.build);
      for (const f of fs.readdirSync(dir)) w.files.set('data/v1/releases/' + ptr.build + '/' + f, fs.readFileSync(path.join(dir, f)));
      return ptr;
    };
    return { w, load };
  };
  const ITEM = 'DestinyInventoryItemDefinition', want = Array.from({ length: 40 }, (_, i) => 3000000000 + i);
  {
    const { w, load } = web(); load();
    const off = world(); const o = off.page(); o.noteManifest(man(3));
    check(Object.keys(await o.prime(ITEM, want, none)).length === 0 && !off.log.length, 'no dataBase configured: no request at all');
    const bad = world(); bad.config = { dataBase: '//example.invalid/' }; const bp = bad.page(); bp.noteManifest(man(3));
    await bp.prime(ITEM, want, none); bad.config = { dataBase: '../x/' }; await bp.prime(ITEM, want, none);
    check(!bad.log.length, 'dataBase must be a plain folder of this site');
    const a = w.page(); a.noteManifest(man(3));
    check(Object.keys(await a.prime(ITEM, want.slice(0, 3), none)).length === 0 && w.hits('release.json') === 1 && !w.log.some(u => /plugs-/.test(u)), 'a handful of plugs: no chunk download');
    const got = await a.prime(ITEM, [...want, 1], none);
    check(Object.keys(got).length === 40 && got['3000000000'].displayProperties.description === 'Ünïcode ✓' && !got['1'], 'plugs come from the chunks (UTF-8 digest agrees); other items are left to Bungie');
    const n = w.log.length;
    const b = w.page(); b.noteManifest(man(3));
    await b.prime(ITEM, want, none);
    check(w.log.slice(n).every(u => /current\.json|release\.json/.test(u)), 'second visit: only the catalog is read again, no chunk');
    w.broken.add('data/v1/current.json');
    const c = w.page(); c.noteManifest(man(3));
    check(Object.keys(await c.prime(ITEM, want, none)).length === 40, 'catalog unreachable: the last accepted release still answers');
    w.broken.clear();
    const d = w.page(); d.noteManifest(man(9));
    check(Object.keys(await d.prime(ITEM, want, none)).length === 0, 'a release of another manifest version is never used');
    // only the changed chunk is downloaded after an update
    R.publish(out, R.build(tableOf(62, true), { manifest: 'v4' }), {}); load();
    const m = w.log.length; const e = w.page(); e.noteManifest(man(4));
    const g = await e.prime(ITEM, want, none);
    const files = w.log.slice(m).filter(u => /\/(index|plugs-[a-z]+)\./.test(u));
    check(g['3000000000'].itemTypeDisplayName === 'Changed' && files.length === 1 && /plugs-armor/.test(files[0]), 'after an update only the changed chunk is downloaded: ' + files.join(' '));
  }
  {
    const { w, load } = web(); const ptr = load();
    const rel = R.verify(out, ptr.build), c = rel.chunks.find(x => x.name === 'plugs-weapon'), u = 'data/v1/releases/' + ptr.build + '/' + c.file;
    const bytes = Buffer.from(w.files.get(u)); bytes[bytes.length - 3] ^= 1; w.files.set(u, bytes);
    const a = w.page(); a.noteManifest(man(4));
    const got = await a.prime(ITEM, want, none);
    check(Object.keys(got).length > 0 && Object.keys(got).every(h => (Number(h) - 3000000000) % 5 !== 1) && !w.store.has('defChunk:plugs-weapon'), 'a corrupt chunk is rejected and not saved; the others still work');
    check(w.warns.some(x => /checksum|wrong length|rejected/.test(x)), 'and it is reported');
    const q = web(); q.load(); q.w.files.set('data/v1/current.json', '<html>oops</html>');
    const b = q.w.page(); b.noteManifest(man(4));
    check(Object.keys(await b.prime(ITEM, want, none)).length === 0, 'a broken catalog with nothing saved: Bungie as before');
  }
  fs.rmSync(out, { recursive: true, force: true });
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
