/* Shared game data off the main thread (05K): downloads, parses, stores and searches the large definition files, and
   sends the page only the entries it asked for. It is gamedata.js again, running here.

   Public Bungie definitions only. It is given a manifest version, content paths and hashes: never a key, a token, an
   account or an inventory, and it requests only content files (and this site's own data folder when configured). */
'use strict';
const V = self.location.search;
importScripts('modrules.js' + V, 'slimrules.js' + V, 'gamedata.js' + V);

let conn = null;
const db = () => conn || (conn = new Promise((res, rej) => {
  const r = indexedDB.open('d2rollcheck', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); conn = null; }; d.onclose = () => { conn = null; }; res(d); };
  r.onerror = () => { conn = null; rej(r.error); };
}));
const get = async k => { try { const d = await db(); return await new Promise(res => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); }); } catch { return undefined; } };
// resolves true only when the record is really stored
const put = async (k, v) => { if (!self.GameDataLib.isPublicKey(k)) return false; try { const d = await db(); return await new Promise(res => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(true); t.onerror = () => res(false); t.onabort = () => res(false); }); } catch { return false; } };

let env = { config: {}, saveData: false, mayBuild: false };
const data = self.GameDataLib.create({
  get, put,
  fetch: (url, what, init) => fetch(url, init),
  locks: (self.navigator && self.navigator.locks) || null,
  room: async () => { try { const e = await self.navigator.storage.estimate(); return e.quota ? e.quota - e.usage : null; } catch { return null; } },
  digest: async buf => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join(''),
  config: () => env.config,
  saveData: () => env.saveData,
  mayBuild: () => env.mayBuild,
  rules: { slim: self.SlimRules, mods: self.ModRules },
  note: (note, info) => self.postMessage({ note, info }),
  status: () => {}, warn: (m, e) => console.warn(m, (e && e.message) || '')
});

const PART = 60;
self.onmessage = async ev => {
  const raw = ev.data;
  const q = self.GameDataLib.readRequest(raw);
  if (!q){
    if (raw && Number.isSafeInteger(raw.id)) self.postMessage({ id: raw.id, ok: false, error: 'Not a game data request' });
    return;
  }
  try {
    env = { config: q.config, saveData: q.saveData, mayBuild: q.mayBuild };
    data.noteManifest({ version: q.man.version, jsonWorldComponentContentPaths: { en: q.man.paths } });
    if (q.op === 'leanBuild'){
      const state = await data.leanBuild(read => self.postMessage({ id: q.id, progress: read }), q.force);
      self.postMessage({ id: q.id, ok: true, result: { state }, stats: data.stats() });
      return;
    }
    if (q.op === 'lean'){
      const got = await data.leanAnswer(q.hashes), pairs = self.GameDataLib.toPairs(got.answer);
      while (pairs.length > PART) self.postMessage({ id: q.id, part: pairs.splice(0, PART) });
      self.postMessage({ id: q.id, ok: true, pairs, have: got.have, stats: data.stats() });
      return;
    }
    if (q.op === 'peek'){
      const one = await data.peek(q.type, q.hashes[0]);
      self.postMessage({ id: q.id, ok: true, one: one === undefined ? null : one, stats: data.stats() });
      return;
    }
    // [hash, definition] pairs: nothing is ever assigned to a property named by the request. A long answer goes back in
    // parts, so the page never unpacks hundreds of definitions in one task.
    const pairs = self.GameDataLib.toPairs(await data.answer(q.type, q.hashes));
    while (pairs.length > PART) self.postMessage({ id: q.id, part: pairs.splice(0, PART) });
    self.postMessage({ id: q.id, ok: true, pairs, stats: data.stats() });
  } catch (e){ self.postMessage({ id: q.id, ok: false, error: String((e && e.message) || e) }); }
};
