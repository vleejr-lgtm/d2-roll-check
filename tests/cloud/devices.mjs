// Browser "devices" for the sync engine tests: real cloudsync.js, cloudapi.js and loadouts.js store over a device's own
// storage and session cookie, talking to the real worker. A device can open several tabs (engines sharing storage).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export const L = require('../../loadouts.js'), CS = require('../../cloud/cloudsync.js'), API = require('../../cloud/cloudapi.js');
const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
// Loadouts.protectedSet reads the page's localStorage: each check points it at that device's own storage
let current = null; Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => current });

export function devices(W){
  const serverBuilds = async () => (await W.db.prepare("SELECT id, deleted, body FROM records WHERE kind = 'build' ORDER BY seq").all()).results;
  const live = async () => (await serverBuilds()).filter(r => !r.deleted).map(r => JSON.parse(r.body).name).sort();
  async function device(bnet = '100'){
    const br = await W.signIn(bnet, { trusted: true }), owner = br.owner;
    const kvMap = new Map(), ls = {};
    const D = { br, owner, kvMap, ls, offline: false, drop: 0, pushes: [], calls: 0, beforePush: null, afterCall: null,
      crash: null };   // crash(label): throws to simulate the tab dying at this operation
    const tick = label => { if (D.crash) D.crash(label); };
    const storage = { getItem: k => k in ls ? ls[k] : null, setItem: (k, v) => { tick('storage:' + k); ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
    storage.setItem('acctOwner', owner);
    const get = k => kvMap.has(k) ? copy(kvMap.get(k)) : undefined;
    const kv = {
      get: async k => { tick('get:' + k); return get(k); },
      set: async (k, v) => { tick('set:' + k); kvMap.set(k, copy(v)); },
      update: async (k, fn) => { tick('update:' + k); const cur = get(k) ?? null, next = fn(cur); if (next === null) kvMap.delete(k); else if (next !== cur) kvMap.set(k, copy(next)); return next === null ? null : copy(next); }
    };
    const loKv = { get: kv.get, set: kv.set, cas: async (k, rev, v) => { tick('cas:' + k); if (((get(k) || {}).rev || 0) !== rev) return false; kvMap.set(k, copy(v)); return true; } };
    D.storage = storage; D.kv = kv; D.store = L.makeStore(loKv, storage);
    const fetchLike = async (path, init) => {
      tick('fetch:' + path.split('?')[0]);
      if (D.offline) throw new TypeError('Failed to fetch');
      if (path.startsWith('/api/sync/push') && D.beforePush){ const f = D.beforePush; D.beforePush = null; await f(); }
      const r = await br.raw(init.method, path, { headers: init.headers, body: init.body });
      D.calls++;
      if (path.startsWith('/api/sync/push')){ D.pushes.push(JSON.parse(init.body)); if (D.drop > 0){ D.drop--; throw new TypeError('connection lost after the request was handled'); } }
      if (D.afterCall) await D.afterCall(path);
      tick('answer:' + path.split('?')[0]);
      return { status: r.status, json: async () => JSON.parse(r.text) };
    };
    D.api = API.createApi({ fetch: fetchLike });
    // another tab of the same browser: the same storage and cookie, its own API client and engine
    D.tab = (opts = {}) => CS.createSync(Object.assign({ owner: opts.owner || owner, api: API.createApi({ fetch: fetchLike }), kv, now: W.now, lock: null,
      adapters: { build: CS.buildAdapter({ loadouts: L, store: D.store, owner: opts.owner || owner, storage }) } }, opts));
    D.engine = (o = owner) => D.tab({ owner: o });
    D.sync = D.tab({ api: D.api });
    D.protects = id => { current = storage; return L.protectedSet(owner).ids.has(String(id)); };
    D.add = async (name, itemId, over) => D.store.save(owner, Object.assign(L.blank({ cls: 1, name, account: { membershipType: 3, membershipId: owner.split(':')[1] } }), { items: itemId ? [{ slot: 'helmet', hash: 30, id: itemId, res: 'exact' }] : [] }, over));
    D.edit = async (id, change) => { const b = await D.store.get(owner, id); change(b); return D.store.save(owner, b, { mode: 'update', baseRev: b.rev }); };
    D.list = () => D.store.list(owner);
    D.names = async () => (await D.store.list(owner)).map(b => b.name).sort();
    D.state = async () => copy(kvMap.get(CS.KV(owner)));
    D.enableAll = async () => { const p = await D.sync.preview(); return D.sync.enable({ upload: p.upload.map(x => x.key) }); };
    return D;
  }
  async function fresh(){ await W.reset(); W.hooks = {}; }
  return { device, serverBuilds, live, fresh };
}
