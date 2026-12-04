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
   3. Optional slim plug data (docs/data-artifact-contract.md): only when config.js names dataBase. Nothing sets it and
      nothing publishes it: publishing Bungie definitions from this site is an owner decision that has not been made. */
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
const BUILD_ID = /^[0-9a-f]{16}$/, CHUNK_NAME = /^[a-z]+(?:-[a-z]+)*$/, CHUNK_FILE = /^[a-z]+(?:-[a-z]+)*\.[0-9a-f]{16}\.json$/;
const MAX_CHUNK = 64 * 1024 * 1024;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const plain = o => !!o && typeof o === 'object' && !Array.isArray(o);

function liteRow(d){
  const dp = d.displayProperties || {}, inv = d.inventory || {};
  return { n: dp.name || '', i: dp.icon || '', t: d.itemTypeDisplayName || '', it: d.itemType, tier: inv.tierType || 0, b: inv.bucketTypeHash || 0, c: d.classType };
}

/* io: get(key), put(key, value), fetch(url, what, init) -> Response, locks (navigator.locks or null), digest(ArrayBuffer)
   -> hex SHA-256, config() -> window.D2RC_CONFIG, saveData() -> bool, status(text), warn(text, error) */
function create(io){
  let man = null;                       // the manifest answer this page last saw: { version, paths }
  const inflight = new Map(), tables = new Map(), failed = new Set(), missed = new Set();
  const stats = { liteDownloads: 0, tableDownloads: 0, chunkDownloads: 0, tableHits: 0, fallbacks: 0 };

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
  async function locked(name, fn){
    if (!io.locks) return fn();
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let started = false;
    const tm = ctl ? setTimeout(() => ctl.abort(), io.lockWait || 90000) : 0;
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
    const data = {};
    for (const h in raw) if (plain(raw[h])) data[h] = liteRow(raw[h]);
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
      const raw = await bungieJson(path, 'armor set definitions'), sets = {};
      for (const h in raw){ const sd = raw[h] || {}; for (const ih of (sd.setItems || [])) sets[ih] = (sd.displayProperties || {}).name || ''; }
      return { sets, missing: false };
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
  const covers = type => !!man && (own(BULK, type) || (type === ITEM && !!dataBase()));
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
          return keep(t);
        } catch (e){ failed.add(path); io.warn(type + ' table unavailable, asking for each definition', e); return null; }
      });
    });
  }
  const pick = (table, hashes, out) => {
    for (const h of hashes) if (own(table, h) && plain(table[h])){ out[h] = table[h]; stats.tableHits++; }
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
      if (type === ITEM) return await slimDefs(want);
      const need = BULK[type];
      let table = await tableFor(type, false);
      if (!table){
        if (want.length < need || (need >= LARGE && io.saveData())) return {};
        table = await tableFor(type, true);
      }
      const out = table ? pick(table, want, {}) : {};
      stats.fallbacks += want.length - Object.keys(out).length;
      return out;
    } catch (e){ io.warn('Shared game data unavailable', e); return {}; }
  }
  // one definition: only from what is already saved or loaded, never a table download for a single hash
  async function peek(type, hash){
    try {
      if (!man || !own(BULK, type)) return undefined;
      const t = await tableFor(type, false);
      return t && own(t, hash) ? t[hash] : undefined;
    } catch { return undefined; }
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
      io.warn('Slim game data unavailable', e);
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
          return keep(t);
        } catch (e){ failed.add(c.sha256); io.warn('Game data chunk rejected', e); return null; }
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
    const out = {};
    await Promise.all([...by].map(async ([name, hs]) => {
      const c = rel.chunks.find(x => x.name === name);
      const t = c && await chunk(base, rel, c);
      if (t) pick(t, hs, out);
    }));
    stats.fallbacks += hashes.length - Object.keys(out).length;
    return out;
  }

  // Settings, Re-download: forget the saved tables and chunks. Public data only; nothing of the player's is touched.
  async function clear(){
    tables.clear(); failed.clear(); missed.clear(); release = null;
    for (const type in BULK) await io.put(tableKey(type), null);
    const rel = await io.get('defRelease');
    for (const c of (rel && rel.chunks) || []) if (CHUNK_NAME.test(c.name)) await io.put('defChunk:' + c.name, null);
    await io.put('defRelease', null);
  }

  return { noteManifest, liteDefs, covers, prime, peek, clear, stats: () => Object.assign({}, stats) };
}

const api = { create, liteRow, BULK, TABLE_PATH, DATA_FORMAT, DATA_SCHEMA };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.GameDataLib = api;
})(typeof self !== 'undefined' ? self : this);
