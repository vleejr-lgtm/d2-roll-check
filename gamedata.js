/* Shared public game data (05K): one copy of each definition download per upstream version, for every page and tab.
   window.GameData, loaded before core.js; also require()d by tests/gamedata_tests.js. No DOM.

   Public Bungie definitions only. Nothing about an account, a token or an inventory is read, stored or sent here, and no
   request carries the API key: the files come from the content paths in Bungie's own manifest (as the item names file
   always has).

   1. liteDefs(man): the trimmed item names every page uses (IndexedDB manifestArmor). One download per manifest version,
      shared in flight and between tabs. A bad or failed download throws and leaves the saved copy as it was; an
      earlier version's names are never handed out as current (pages rate, protect and make room from them).
   2. prime(type, hashes): definition types the app asks for many hashes of are taken from Bungie's whole table, once per
      table file, instead of one request per hash. Anything the table can't answer is left to the per hash read.
   3. Plug definitions, trimmed in this browser: gamedata.worker.js streams Bungie's own item table, keeps the plug
      entries and stores them for that content path. Nothing leaves the browser.
   4. Optional slim plug files from this site (docs/data-artifact-contract.md): only when config.js names dataBase.
      Nothing sets it and nothing publishes it: that would need Bungie's written permission.
   The page side hands work to the worker (io.remote); the worker runs this same file with io.rules. */
(function (root){
'use strict';

const HOST = 'https://www.bungie.net';
const TABLE_PATH = /^\/common\/destiny2_content\/json\/[a-z-]+\/[A-Za-z0-9]+-[A-Za-z0-9-]+\.json$/;
// type -> how many hashes (not already saved one by one) make the whole table cheaper than asking for each.
// Compressed sizes measured Dec 4 2026 are in docs/performance-05k.md. The item table (10.6 MB) and the vendor table
// (39 MB decoded) are deliberately not here.
const BULK = {
  DestinyStatDefinition: 2, DestinyStatGroupDefinition: 2, DestinyInventoryBucketDefinition: 2, DestinyDamageTypeDefinition: 2,
  DestinyPlaceDefinition: 2, DestinyDestinationDefinition: 2, DestinyFactionDefinition: 2, DestinySeasonDefinition: 2,
  DestinySocketTypeDefinition: 4,
  DestinyPlugSetDefinition: 16, DestinySandboxPerkDefinition: 16, DestinyObjectiveDefinition: 16
};
const LARGE = 16;   // thresholds this high are the large tables: skipped when the browser asks to save data
const ITEM = 'DestinyInventoryItemDefinition';
const DATA_SCHEMA = 1, DATA_FORMAT = 'd2rc.data';
const SLIM_MIN = 24;   // fewer plug hashes than this: asking Bungie for each is cheaper than a chunk
const LOCAL_MIN = 150;                    // this many unsaved definitions at once before the item table is worth downloading
const LOCAL_RETRY = 24 * 3600 * 1000;     // a failed local build is not tried again for the same file for a day
const BUILD_ID = /^[0-9a-f]{16}$/, CHUNK_NAME = /^[a-z]+(?:-[a-z]+)*$/, CHUNK_FILE = /^[a-z]+(?:-[a-z]+)*\.[0-9a-f]{16}\.json$/;
const MAX_CHUNK = 64 * 1024 * 1024;
// the local copy: its parts, and the most a build may hold (the real table has 14,536 plugs, 67 million characters)
const LOCAL_GROUPS = ['plugs-armor', 'plugs-weapon', 'plugs-subclass', 'plugs-cosmetic', 'plugs-other'];
const LOCAL_MAX = { plugs: 60000, text: 200e6 };
// every storage key this module may write: public game data only, never a build, tag, note, setting or sync record
const isPublicKey = k => /^(?:manifestArmor|manifest2|plugLean|plugLeanFail|defRelease|defLocal|defLocalFail|defTable:[A-Za-z]+|defLocalChunk:[a-z-]+|defChunk:[a-z-]+)$/.test(k);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const plain = o => !!o && typeof o === 'object' && !Array.isArray(o);

/* Property names that come from outside (a downloaded table, a message) are only used when they are definition hashes.
   JSON.parse makes "__proto__" an own property, so "is it an own key" is not enough. */
const isHash = h => (typeof h === 'number' ? Number.isInteger(h) && h >= 0 : typeof h === 'string' && /^(?:0|[1-9]\d{0,9})$/.test(h)) && +h <= 0xffffffff;
// objects are built from pairs, never by assigning to a name that came from outside
const byHash = pairs => Object.fromEntries(pairs.filter(([h]) => isHash(h)));

// several maps keyed by definition hash as one new object, later maps winning; other names are never taken
const mergeByHash = (...maps) => byHash([].concat(...maps.map(m => Object.entries(m || {}))));

const MAX_HASHES = 50000;
const LEAN_V = 1, LEAN_MIN_ROOM = 60 * 1024 * 1024, LEAN_RETRY = 3600 * 1000;
const LEAN_PIECE = 64 * 1024, LEAN_PAUSE = 4 * 1024 * 1024;   // bytes of the item table decoded at once; pause spacing and the size of an oversized piece
/* What the worker accepts. -> the request with only the expected fields, or null. */
function readRequest(q){
  if (!plain(q) || !Number.isSafeInteger(q.id) || !['answer', 'peek', 'lean', 'leanBuild'].includes(q.op)) return null;
  const known = t => t === ITEM || own(BULK, t);
  if (typeof q.type !== 'string' || !known(q.type)) return null;
  if (!Array.isArray(q.hashes) || (!q.hashes.length && q.op !== 'leanBuild') || q.hashes.length > MAX_HASHES || !q.hashes.every(isHash)) return null;
  const m = q.man;
  if (!plain(m) || typeof m.version !== 'string' || !plain(m.paths)) return null;
  const paths = Object.entries(m.paths);
  if (!paths.every(([t, p]) => known(t) && typeof p === 'string' && TABLE_PATH.test(p))) return null;
  const c = plain(q.config) ? q.config : {};
  return { id: q.id, op: q.op, type: q.type, hashes: q.hashes.slice(), force: q.force === true, man: { version: m.version, paths: Object.fromEntries(paths) },
    config: { dataBase: typeof c.dataBase === 'string' ? c.dataBase : undefined, localDefs: c.localDefs === false ? false : undefined },
    saveData: !!q.saveData, mayBuild: !!q.mayBuild };
}
// definitions cross between worker and page as [hash, definition] pairs
const toPairs = defs => Object.entries(defs || {}).filter(([h, d]) => isHash(h) && plain(d));
/* Adds one reply part to a Map. false when it isn't a list at all; single bad entries are left out. */
function readPairs(into, list){
  if (!Array.isArray(list)) return false;
  for (const e of list) if (Array.isArray(e) && e.length === 2 && isHash(e[0]) && plain(e[1])) into.set(String(e[0]), e[1]);
  return true;
}

function liteRow(d){
  const dp = d.displayProperties || {}, inv = d.inventory || {};
  return { n: dp.name || '', i: dp.icon || '', t: d.itemTypeDisplayName || '', it: d.itemType, tier: inv.tierType || 0, b: inv.bucketTypeHash || 0, c: d.classType };
}

/* io (optional): remote { call(message), dead(), running(), reset() } on a page; rules { slim, mods } and mayBuild() in
   the worker. put resolves false when a record could not be stored (anything else counts as stored).
   io: get(key), put(key, value), fetch(url, what, init) -> Response, locks (navigator.locks or null), digest(ArrayBuffer)
   -> hex SHA-256, config() -> window.D2RC_CONFIG, saveData() -> bool, status(text), warn(text, error) */
function create(io){
  let man = null;                       // the manifest answer this page last saw: { version, paths }
  const inflight = new Map(), tables = new Map(), failed = new Set(), missed = new Set();
  const stats = { liteDownloads: 0, tableDownloads: 0, chunkDownloads: 0, tableHits: 0, fallbacks: 0, localBuilds: 0, localMs: 0, lastFailure: '' };
  const note = (kind, info) => { if (io.note) io.note(kind, info); };
  const warn = (stage, e) => { stats.lastFailure = stage; note('failed', { stage }); io.warn(stage, e); };

  function noteManifest(m){
    const paths = m && m.jsonWorldComponentContentPaths && m.jsonWorldComponentContentPaths.en;
    if (m && typeof m.version === 'string' && paths) man = { version: m.version, paths };
  }
  const once = (key, fn) => {
    let p = inflight.get(key);
    if (!p){ p = Promise.resolve().then(fn).finally(() => inflight.delete(key)); inflight.set(key, p); }
    return p;
  };
  // one tab downloads, the others wait and then find it saved. A browser without Web Locks, or a holder that never
  // finishes, only costs a second download: the wait is bounded.
  async function locked(name, fn, wait){
    if (!io.locks) return fn();
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let started = false;
    const tm = ctl ? setTimeout(() => ctl.abort(), io.lockWait || wait || 90000) : 0;
    try { return await io.locks.request('d2rc-data:' + name, ctl ? { signal: ctl.signal } : {}, () => { started = true; clearTimeout(tm); return fn(); }); }
    catch (e){ if (started) throw e; return fn(); }
    finally { clearTimeout(tm); }
  }
  async function json(url, what, init){
    const r = await io.fetch(url, what, init);
    if (r.ok === false) throw new Error(what + ' returned HTTP ' + r.status);
    return r.json();
  }
  const timeout = ms => (typeof AbortSignal === 'function' && AbortSignal.timeout) ? { signal: AbortSignal.timeout(ms) } : undefined;
  /* A file listed in Bungie's manifest. Bungie caches an error answer for a content path for up to a day (just after an
     update, for instance), so one more try asks past that cache with a fixed query. Only for a path of the expected shape. */
  async function bungieJson(path, what, ms){
    const get = url => json(url, what, ms ? timeout(ms) : undefined);
    try { return await get(HOST + path); }
    catch (e){
      if (!TABLE_PATH.test(path) || (e && (e.name === 'AbortError' || e.name === 'TimeoutError'))) throw e;
      return get(HOST + path + '?d2rc');
    }
  }

  /* ===================== 1. item names ===================== */
  const countOf = c => c && plain(c.data) ? Object.keys(c.data).length : 0;
  // Bungie can change the file without changing the version, so the content path is part of the identity. A copy saved
  // before the path was recorded counts for its version and gets the path written, so nobody downloads it again for that.
  const current = (c, version, path) => !!c && c.version === version && (!c.path || c.path === path) && countOf(c) > 0;
  const litePath = m => m.jsonWorldComponentContentPaths.en.DestinyInventoryItemLiteDefinition;

  async function downloadLite(m, prev){
    io.status('Downloading item definitions (first run only, about 30 to 60 MB)...');
    stats.liteDownloads++;
    const raw = await bungieJson(litePath(m), 'the Bungie item definitions file');
    if (!plain(raw)) throw new Error('The item definitions file is not in the expected shape');
    const data = byHash(Object.keys(raw).filter(h => plain(raw[h])).map(h => [h, liteRow(raw[h])]));
    const n = Object.keys(data).length, before = countOf(prev);
    if (!n) throw new Error('The item definitions file is empty');
    if (before > 1000 && n < before / 2) throw new Error('The item definitions file is much smaller than the saved one');
    return { raw, data };
  }
  // armor set names by item hash. Optional: older manifests don't have the table.
  async function downloadSets(m){
    const path = m.jsonWorldComponentContentPaths.en.DestinyEquipableItemSetDefinition;
    if (!path) return { sets: {}, missing: false };
    try {
      const raw = await bungieJson(path, 'armor set definitions'), pairs = [];
      for (const h in raw){ const sd = raw[h] || {}; for (const ih of (sd.setItems || [])) pairs.push([ih, (sd.displayProperties || {}).name || '']); }
      return { sets: byHash(pairs), missing: false };
    } catch (e){ io.warn('Set definitions unavailable', e); return { sets: {}, missing: true }; }
  }
  /* -> { data, sets, version, raw }. raw (the downloaded table) only with wantRaw. Throws when this version can't be had. */
  function liteDefs(m, opts){
    noteManifest(m);
    const wantRaw = !!(opts && opts.wantRaw), version = m.version;
    const path = litePath(m);
    return once('lite:' + path + ':' + version + (wantRaw ? ':raw' : ''), async () => {
      let c = await io.get('manifestArmor');
      if (current(c, version, path) && c.path && !c.setsMissing && !wantRaw) return { data: c.data, sets: c.sets || {}, version };
      return locked('lite', async () => {
        c = await io.get('manifestArmor');                    // another tab may have just saved it
        if (current(c, version, path)){
          let sets = c.sets || {};
          if (c.setsMissing){
            const s = await downloadSets(m);
            if (!s.missing){ sets = s.sets; await io.put('manifestArmor', { version, path, data: c.data, sets }); }
            else if (!c.path) await io.put('manifestArmor', Object.assign({}, c, { path }));
          } else if (!c.path) await io.put('manifestArmor', Object.assign({}, c, { path }));
          const out = { data: c.data, sets, version };
          if (wantRaw){ stats.liteDownloads++; out.raw = await bungieJson(path, 'the Bungie item definitions file'); }
          return out;
        }
        const got = await downloadLite(m, c), s = await downloadSets(m);   // a failure throws before anything is saved
        const rec = { version, path, data: got.data, sets: s.sets };
        if (s.missing) rec.setsMissing = true;
        await io.put('manifestArmor', rec);
        return { data: got.data, sets: s.sets, version, raw: wantRaw ? got.raw : undefined };
      });
    });
  }

  /* ===================== 2. whole definition tables ===================== */
  // whether this type can be answered from saved or whole data at all. Synchronous on purpose: for every other type the
  // caller does exactly what it did before, with no added await (pages have reads that race each other).
  const covers = type => !!man && (own(BULK, type) || (type === ITEM && (!!dataBase() || !!io.rules || !!remote())));
  const remote = () => io.remote && !io.remote.dead() ? io.remote : null;
  // what the worker needs to answer: the version and the public content paths, plus public flags. Nothing personal. Every
  // message carries all the paths: calls for several types are in flight together and share the worker's one manifest.
  const message = (op, type, hashes) => ({ op, type, hashes, man: { version: man.version, paths: Object.fromEntries([...Object.keys(BULK), ITEM].filter(t => TABLE_PATH.test(man.paths[t] || '')).map(t => [t, man.paths[t]])) },
    config: { dataBase: dataBase() || undefined, localDefs: (io.config() || {}).localDefs }, saveData: io.saveData(), mayBuild: !!(io.mayBuild && io.mayBuild()) });
  const tableKey = type => 'defTable:' + type;
  function tableFor(type, download){
    const path = man && man.paths[type];
    if (!path || !TABLE_PATH.test(path)) return Promise.resolve(null);
    const m = tables.get(type);
    if (m && m.path === path) return Promise.resolve(m.table);
    const fromStore = async () => {
      const c = await io.get(tableKey(type));
      return c && c.path === path && plain(c.table) ? c.table : null;     // a new file name is a new version
    };
    const keep = t => { tables.set(type, { path, table: t }); missed.delete(path); return t; };
    // a single lookup that found nothing saved doesn't read the (large) record again on every later one
    if (!download && missed.has(path)) return Promise.resolve(null);
    return once((download ? 'get:' : 'peek:') + type + ':' + path, async () => {
      let t = await fromStore();
      if (t) return keep(t);
      if (!download){ missed.add(path); return null; }
      if (failed.has(path)) return null;
      return locked('table:' + type, async () => {
        t = await fromStore();
        if (t) return keep(t);
        try {
          stats.tableDownloads++;
          t = await bungieJson(path, 'game data', 60000);
          const first = plain(t) ? t[Object.keys(t)[0]] : null;
          if (!plain(first)) throw new Error(type + ' table is not in the expected shape');
          await io.put(tableKey(type), { path, table: t });     // one record: path and contents can't disagree
          note('table');
          return keep(t);
        } catch (e){ failed.add(path); warn(type + ' table unavailable', e); return null; }
      });
    });
  }
  const pick = (table, hashes, out) => {   // out: a Map
    for (const h of hashes) if (isHash(h) && own(table, h) && plain(table[h])){ out.set(String(h), table[h]); stats.tableHits++; }
    return out;
  };
  /* hashes this page has no answer for yet -> { hash: definition } for those it can answer without per hash requests.
     loadSaved(hashes) reads, in one go, the ones already saved on their own for this manifest version, keeps them for the
     caller and returns their hashes: a warm page reads each record once and never a whole table. Never throws. */
  async function prime(type, hashes, loadSaved){
    try {
      if (!covers(type)) return {};
      const saved = new Set(await loadSaved(hashes));
      const want = hashes.filter(h => !saved.has(h));
      if (!want.length) return {};
      const w = remote();
      if (w){
        // a handful of item definitions is not worth starting a worker for
        if (type === ITEM && want.length < SLIM_MIN && !w.running()) return {};
        try { return await w.call(message('answer', type, want)); }
        catch (e){ warn('Game data worker unavailable', e); }
      }
      return await answer(type, want);
    } catch (e){ warn('Shared game data unavailable', e); return {}; }
  }
  // from whole or saved data, here: { hash: definition } for what it holds. In the worker, or when there is no worker.
  async function answer(type, want){
    if (!covers(type)) return {};
    if (type === ITEM) return dataBase() ? slimDefs(want) : io.rules ? localDefs(want) : {};
    const need = BULK[type];
    let table = await tableFor(type, false);
    if (!table){
      if (want.length < need || (need >= LARGE && io.saveData())) return {};
      table = await tableFor(type, true);
    }
    const out = Object.fromEntries(table ? pick(table, want, new Map()) : []);
    stats.fallbacks += want.length - Object.keys(out).length;
    return out;
  }
  // one definition: only from what is already saved or loaded, never a table download for a single hash
  async function peek(type, hash){
    try {
      if (!man || !own(BULK, type)) return undefined;
      const w = remote();
      if (w){
        try { const d = await w.call(message('peek', type, [hash])); return d === null ? undefined : d; }
        catch (e){ warn('Game data worker unavailable', e); }
      }
      const t = await tableFor(type, false);
      return t && isHash(hash) && own(t, hash) ? t[hash] : undefined;
    } catch { return undefined; }
  }

  /* ===================== plug definitions trimmed in this browser ===================== */
  const localKey = g => 'defLocalChunk:' + g;
  async function localRecord(path){
    const m = tables.get('local');
    if (m && m.path === path) return m;
    const r = await io.get('defLocal');
    if (!r || r.path !== path || !plain(r.index) || !Array.isArray(r.groups)) return null;
    tables.set('local', r);
    return r;
  }
  async function tableResponse(path){
    let r = await io.fetch(HOST + path, 'game data', timeout(180000)).catch(() => null);
    if (!r || r.ok === false) r = await io.fetch(HOST + path + '?d2rc', 'game data', timeout(180000));
    if (r.ok === false) throw new Error('HTTP ' + r.status);
    return r;
  }
  async function stream(path){ return (await tableResponse(path)).body.pipeThrough(new TextDecoderStream()).getReader(); }
  // the chunks first, the record that names them last: a worker stopped half way leaves nothing that looks complete
  async function buildLocal(path){
    const t0 = Date.now();
    let wrote = false;
    try {
      const S = io.rules.slim, mods = io.rules.mods;
      const index = {}, groups = {}, max = Object.assign({}, LOCAL_MAX, io.limits);
      let count = 0, held = 0;
      const split = S.splitter((h, text) => {
        if (text.indexOf('"plug"') < 0) return;
        const d = JSON.parse(text);
        if (!S.isPlug(d)) return;
        if (!S.isHashKey(h, d)) throw new Error('Item key ' + h + ' is not its definition hash');
        held += text.length;
        if (count >= max.plugs || held > max.text) throw new Error('The item table holds more than this browser will keep');
        const g = S.groupOf(d, mods);
        (groups[g] || (groups[g] = {}))[h] = S.slim(d);
        index[h] = g; count++;
      });
      const reader = await stream(path);
      for (;;){ const { done, value } = await reader.read(); if (done) break; split.push(value); }
      split.end();
      if (!count) throw new Error('No plug definitions in the item table');
      const prev = await io.get('defLocal');
      if (prev && prev.count > 1000 && count < prev.count / 2) throw new Error('The item table holds far fewer plugs than before');
      wrote = true;
      await io.put('defLocal', null);                       // the old record never describes new chunks
      for (const g in groups) if (await io.put(localKey(g), { path, table: groups[g] }) === false) throw new Error('Not enough storage');
      const rec = { path, index, count, groups: Object.keys(groups) };
      if (await io.put('defLocal', rec) === false) throw new Error('Not enough storage');
      for (const g in groups) tables.set(localKey(g), { path, table: groups[g] });
      tables.set('local', rec);
      stats.localBuilds++; stats.localMs = Date.now() - t0;
      note('built', { ms: stats.localMs, count });
      return rec;
    } catch (e){
      failed.add(path);
      if (wrote) await dropLocal();                         // no part is left behind to take up room
      await io.put('defLocalFail', { path, at: Date.now() });
      warn('Local plug data could not be built', e);
      return null;
    }
  }
  async function dropLocal(){
    await io.put('defLocal', null);
    for (const g of LOCAL_GROUPS){ await io.put(localKey(g), null); tables.delete(localKey(g)); }
    tables.delete('local');
  }
  async function localDefs(want){
    if ((io.config() || {}).localDefs === false) return {};   // turned off: neither built nor read
    const path = man.paths[ITEM];
    if (!path || !TABLE_PATH.test(path)) return {};
    let rec = await localRecord(path);
    if (!rec){
      if (want.length < LOCAL_MIN || failed.has(path) || io.saveData() || !(await io.mayBuild())) return {};
      const bad = await io.get('defLocalFail');
      if (bad && bad.path === path && Date.now() - bad.at < LOCAL_RETRY) return {};
      rec = await once('local:' + path, () => locked('item', async () => (await localRecord(path)) || buildLocal(path)));
      if (!rec) return {};
    }
    const by = new Map();
    for (const h of want) if (own(rec.index, h)){ const g = rec.index[h]; if (!by.has(g)) by.set(g, []); by.get(g).push(h); }
    const out = new Map();
    for (const [g, hs] of by){
      let m = tables.get(localKey(g));
      if (!m || m.path !== path) m = await io.get(localKey(g));
      if (!m || m.path !== path || !plain(m.table)){      // evicted or replaced: forget the record, ask Bungie
        tables.delete('local'); await io.put('defLocal', null); continue;
      }
      tables.set(localKey(g), m);
      pick(m.table, hs, out);
    }
    stats.fallbacks += want.length - out.size;
    return Object.fromEntries(out);
  }

  /* ===================== lean plug table (issue 230) ===================== */
  // One record, { v, path, count, table }: it is written only after the whole item table arrived and passed the checks,
  // and it replaces the record before it in that one write. A record of another item table is never answered from.
  const leanOk = (r, path) => plain(r) && r.v === LEAN_V && r.path === path && plain(r.table) && Number.isInteger(r.count) && r.count > 0;
  async function leanRecord(){
    const path = man && man.paths[ITEM];
    if (!path || !TABLE_PATH.test(path) || (io.config() || {}).localDefs === false) return null;
    const m = tables.get('lean');
    if (m && m.path === path) return m;
    const r = await io.get('plugLean');
    if (!leanOk(r, path)) return null;
    tables.set('lean', r);
    return r;
  }
  // { have, answer: {hash: record} } for the hashes the table holds. Never downloads.
  async function leanAnswer(want){
    const rec = await leanRecord();
    if (!rec) return { have: false, answer: {} };
    const out = new Map();
    pick(rec.table, want, out);
    return { have: true, answer: Object.fromEntries(out) };
  }
  // downloads the item table once for all tabs and keeps the lean rows. -> 'ready' | 'storage' | 'failed' | 'off'.
  // progress(characters read) only rises. force: the player asked again after a failure.
  const leanSay = new Set();   // everyone waiting on the build hears how far it is (each one's time limit restarts)
  async function leanBuild(progress, force){
    if (progress) leanSay.add(progress);
    try { return await leanBuild1(force); } finally { leanSay.delete(progress); }
  }
  async function leanBuild1(force){
    const path = man && man.paths[ITEM];
    if (!path || !TABLE_PATH.test(path) || (io.config() || {}).localDefs === false || !io.rules) return 'off';
    return once('lean:' + path, () => locked('lean', async () => {
      if (await leanRecord()) return 'ready';
      const bad = await io.get('plugLeanFail');
      // a failure waits an hour. A start with no end (the page was left, or the browser closed it for memory) may be tried
      // twice more, so leaving a page mid download costs nothing and a browser that cannot cope is not asked for ever
      const recent = plain(bad) && bad.path === path && Date.now() - bad.at < LEAN_RETRY;
      if (!force && recent && (bad.why || bad.starts >= 3)) return bad.why === 'storage' ? 'storage' : 'failed';
      await io.put('plugLeanFail', { path, at: Date.now(), starts: (recent && bad.starts || 0) + 1 });
      let why = 'failed', reader = null;
      try {
        if (io.room){ const room = await io.room(); if (room !== null && room < LEAN_MIN_ROOM){ why = 'storage'; throw new Error('Not enough storage'); } }
        const S = io.rules.slim, table = {}, max = Object.assign({}, LOCAL_MAX, io.limits);
        let count = 0, held = 0, read = 0, said = 0;
        const split = S.splitter((h, text) => {
          if (text.indexOf('"plug"') < 0) return;
          const d = JSON.parse(text);
          if (!S.isPlug(d)) return;
          if (!S.isHashKey(h, d)) throw new Error('Item key ' + h + ' is not its definition hash');
          const row = S.lean(Object.assign({}, d, { hash: +h }));
          held += text.length;
          if (count >= max.plugs || held > max.text) throw new Error('The item table holds more than this browser will keep');
          table[h] = row; count++;
        });
        // The table is about 200 MB. When it arrives faster than it is read, WebKit hands it over in pieces of 100 MB and
        // more, and decoding and splitting those whole copied them again and again (over 1 GB of memory). So the bytes are
        // taken LEAN_PIECE at a time. While working through such an oversized piece there is a pause every LEAN_PAUSE bytes
        // for the browser to free what is done with; pieces of ordinary size get none, as a pause only lets more pile up.
        const take = text => {
          split.push(text); read += text.length;
          if (read - said >= 4e6){ said = read; for (const say of leanSay) say(read); }
        };
        reader = (await tableResponse(path)).body.getReader();
        const decoder = new TextDecoder();
        for (let since = 0;;){
          const { done, value } = await reader.read(); if (done) break;
          for (let i = 0; i < value.length; i += LEAN_PIECE){
            const piece = value.subarray(i, i + LEAN_PIECE);
            take(decoder.decode(piece, { stream: true }));
            if ((since += piece.length) >= LEAN_PAUSE && value.length > LEAN_PAUSE){ since = 0; await new Promise(res => setTimeout(res, 0)); }
          }
        }
        take(decoder.decode());
        split.end();
        if (!count) throw new Error('No plug definitions in the item table');
        const prev = await io.get('plugLean');
        if (prev && prev.count > 1000 && count < prev.count / 2) throw new Error('The item table holds far fewer plugs than before');
        const rec = { v: LEAN_V, path, count, table };
        if (await io.put('plugLean', rec) === false){ why = 'storage'; throw new Error('Not enough storage'); }
        tables.set('lean', rec);
        await io.put('plugLeanFail', null);
        note('lean', { count });
        return 'ready';
      } catch (e){
        if (reader) reader.cancel().catch(() => {});                   // stop the download, drop what is queued
        await io.put('plugLeanFail', { path, at: Date.now(), why });   // the record before it stays where it is
        warn('Plug table could not be built', e);
        return why;
      }
    }, 600000));   // another tab may take minutes on a slow line: wait for it rather than download too
  }

  /* ===================== 3. optional slim plug data ===================== */
  let release = null;     // { version, promise }
  function dataBase(){
    const b = (io.config() || {}).dataBase;
    // this site's own folder only: never another host, never a path that climbs
    return typeof b === 'string' && /^(?:[a-z0-9_-]+\/)+$/i.test(b) ? b : null;
  }
  function validRelease(r, version){
    return plain(r) && r.format === DATA_FORMAT && r.schema === DATA_SCHEMA && r.manifest === version && BUILD_ID.test(r.build) && Array.isArray(r.chunks) &&
      r.chunks.length > 0 && r.chunks.length <= 64 && r.chunks.every(c => plain(c) && CHUNK_NAME.test(c.name) && CHUNK_FILE.test(c.file) && /^[0-9a-f]{64}$/.test(c.sha256) &&
        Number.isInteger(c.bytes) && c.bytes > 0 && c.bytes <= MAX_CHUNK && Number.isInteger(c.count));
  }
  async function readRelease(base, version){
    try {
      const cur = await json(base + 'current.json', 'game data catalog', Object.assign({ cache: 'no-cache' }, timeout(15000)));
      if (!plain(cur) || cur.format !== DATA_FORMAT || cur.schema !== DATA_SCHEMA || !BUILD_ID.test(cur.build)) throw new Error('Unknown game data catalog');
      if (cur.manifest !== version) return null;          // built from another manifest: ask Bungie instead
      const rel = await json(base + 'releases/' + cur.build + '/release.json', 'game data release', timeout(15000));
      if (!validRelease(rel, version) || rel.build !== cur.build) throw new Error('Game data release failed validation');
      await io.put('defRelease', rel);
      return rel;
    } catch (e){
      const saved = await io.get('defRelease');           // offline or a broken publish: the last release this browser accepted
      if (validRelease(saved, version)) return saved;
      warn('Slim game data unavailable', e);
      return null;
    }
  }
  function releaseFor(base){
    if (!release || release.version !== man.version) release = { version: man.version, promise: readRelease(base, man.version) };
    return release.promise;
  }
  function chunk(base, rel, c){
    const key = 'defChunk:' + c.name;
    const m = tables.get(key);
    if (m && m.path === c.sha256) return Promise.resolve(m.table);
    const keep = t => { tables.set(key, { path: c.sha256, table: t }); return t; };
    return once(key + ':' + c.sha256, async () => {
      const saved = await io.get(key);
      if (saved && saved.sha256 === c.sha256 && plain(saved.table)) return keep(saved.table);   // unchanged chunk: no download
      if (failed.has(c.sha256)) return null;
      return locked('chunk:' + c.name, async () => {
        const again = await io.get(key);
        if (again && again.sha256 === c.sha256 && plain(again.table)) return keep(again.table);
        try {
          stats.chunkDownloads++;
          const r = await io.fetch(base + 'releases/' + rel.build + '/' + c.file, 'game data', timeout(60000));
          if (r.ok === false) throw new Error('HTTP ' + r.status);
          const buf = await r.arrayBuffer();              // decoded bytes: what the digest and length describe
          if (buf.byteLength !== c.bytes) throw new Error(c.name + ': wrong length');
          if (await io.digest(buf) !== c.sha256) throw new Error(c.name + ': checksum mismatch');
          const t = JSON.parse(new TextDecoder().decode(buf));
          if (!plain(t) || Object.keys(t).length !== c.count) throw new Error(c.name + ': wrong entry count');
          await io.put(key, { sha256: c.sha256, table: t });
          note('chunk');
          return keep(t);
        } catch (e){ failed.add(c.sha256); warn('Game data chunk rejected', e); return null; }
      });
    });
  }
  async function slimDefs(hashes){
    const base = dataBase();
    if (!base) return {};
    const rel = await releaseFor(base);
    if (!rel) return {};
    const idx = rel.chunks.find(c => c.name === 'index');
    if (!idx) return {};
    if (hashes.length < SLIM_MIN && !tables.has('defChunk:index') && !(await io.get('defChunk:index'))) return {};
    const index = await chunk(base, rel, idx);
    if (!index) return {};
    const by = new Map();
    for (const h of hashes) if (own(index, h)){ const n = index[h]; if (!by.has(n)) by.set(n, []); by.get(n).push(h); }
    const out = new Map();
    await Promise.all([...by].map(async ([name, hs]) => {
      const c = rel.chunks.find(x => x.name === name);
      const t = c && await chunk(base, rel, c);
      if (t) pick(t, hs, out);
    }));
    stats.fallbacks += hashes.length - out.size;
    return Object.fromEntries(out);
  }

  // only the local plug copy. Stops a build here, and waits for one in another tab so it can't write after this.
  async function clearLocal(){
    if (io.remote) io.remote.reset();
    await locked('item', async () => { await dropLocal(); await io.put('defLocalFail', null); });
    await locked('lean', async () => { tables.delete('lean'); await io.put('plugLean', null); await io.put('plugLeanFail', null); });
    failed.clear();
  }
  // Settings, Re-download: forget the saved tables and chunks. Public data only; nothing of the player's is touched.
  async function clear(){
    tables.clear(); failed.clear(); missed.clear(); release = null;
    if (io.remote) io.remote.reset();   // the worker holds tables in memory
    await clearLocal();
    for (const type in BULK) await io.put(tableKey(type), null);
    const rel = await io.get('defRelease');
    for (const c of (rel && rel.chunks) || []) if (CHUNK_NAME.test(c.name)) await io.put('defChunk:' + c.name, null);
    await io.put('defRelease', null);
  }

  // the page's side of the lean table: asked of the worker when there is one, the only place it is built
  async function lean(hashes){
    const w = remote();
    if (!man || !w) return { have: false, answer: {} };
    const path = man.paths[ITEM];
    if (!path || !TABLE_PATH.test(path)) return { have: false, answer: {} };
    try {
      const got = await w.call(message('lean', ITEM, hashes.length ? hashes : [0]));
      const have = !!got.__have; delete got.__have;
      return { have, answer: got };
    } catch (e){ warn('Game data worker unavailable', e); return { have: false, answer: {} }; }
  }
  async function buildLean(progress, force){
    const w = remote();
    if (!man || !w) return 'off';
    try { return (await w.call(Object.assign(message('leanBuild', ITEM, []), { force: !!force }), progress)).state || 'failed'; }
    catch (e){ warn('Game data worker unavailable', e); return 'failed'; }
  }

  return { noteManifest, liteDefs, covers, prime, answer, peek, clear, clearLocal, lean, buildLean, leanAnswer, leanBuild, stats: () => Object.assign({}, stats) };
}

const api = { create, liteRow, isPublicKey, LOCAL_GROUPS, isHash, mergeByHash, readRequest, toPairs, readPairs, MAX_HASHES, BULK, TABLE_PATH, DATA_FORMAT, DATA_SCHEMA, LOCAL_MIN };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.GameDataLib = api;
})(typeof self !== 'undefined' ? self : this);
