/* Local first cloud sync (window.CloudSync, 05I). The browser's own storage stays the working copy; this moves changes
   between it and the app worker. No page loads it yet and nothing here runs by itself: every sync is a call.

   createSync({ owner, api, kv, adapters, newOpId, now, lock })
     api       cloudapi.js: session(), state(), pull(q), push(body)
     kv        { get(key), set(key, value) }, state kept at 'cloudSync:<owner>'
     adapters  per kind: { list(), get(id), put(id, body, expectRev), remove(id, expectRev), copy(id), content(body), hold(list) }
               (buildAdapter below is the saved build adapter)

   Rules:
   - Off until you enable it, per account. Enabling never deletes anything and uploads only what you choose.
   - Changes are sent against the server revision they were made from. Anything that changed on both sides becomes a
     conflict you settle; both versions are kept until you do, and both keep protecting their items.
   - An operation is stored as sent before it leaves. After an interruption it is repeated with the same id (the server
     applies it once). If the server asks for a full read, or the account's cloud data was reset, nothing that may
     already have reached it is sent again on its own.
   - A record deleted on another device is removed here only when this device has not changed it since; the removed
     version is kept in `removed`. A record missing after a purge is treated the same way and is never uploaded again. */
(function(root){
  'use strict';
  // small pushes: Worker CPU grows with the bytes and records in one request (docs/05i-checkpoint-2.md, CPU)
  const BATCH = 25, BATCH_BYTES = 32 * 1024, KEEP_REMOVED = 50;
  const KV = owner => 'cloudSync:' + owner;
  const blank = owner => ({ v: 1, owner, enabled: false, epoch: null, cursor: 0, floor: 0, kinds: '', known: {}, outbox: {}, conflicts: {}, localOnly: {}, removed: [], status: 'local', lastSync: null, error: null });
  // stable text of a value (sorted keys), so two devices compare content, not property order
  const canon = v => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v);
  async function digest(text){
    const c = root.crypto || require('crypto').webcrypto;
    return Array.from(new Uint8Array(await c.subtle.digest('SHA-256', new TextEncoder().encode(text))), b => b.toString(16).padStart(2, '0')).join('');
  }
  function randomOpId(){
    const c = root.crypto || require('crypto').webcrypto;
    return 'op_' + Array.from(c.getRandomValues(new Uint8Array(18)), b => b.toString(16).padStart(2, '0')).join('');
  }
  class Stop extends Error { constructor(status, why){ super(why || status); this.status = status; } }

  function createSync(o){
    const owner = o.owner, api = o.api, adapters = o.adapters, now = o.now || (() => Date.now()), newOpId = o.newOpId || randomOpId;
    if (!/^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/.test(owner || '')) throw new Error('Sign in first');
    const lock = o.lock || (root.navigator && root.navigator.locks ? fn => root.navigator.locks.request('d2rc-cloud:' + owner, fn) : null);
    let chain = Promise.resolve();
    const locked = fn => { const run = chain.then(() => lock ? lock(fn) : fn()); chain = run.catch(() => {}); return run; };
    const keyOf = (kind, id) => kind + '/' + id;
    const split = key => { const i = key.indexOf('/'); return [key.slice(0, i), key.slice(i + 1)]; };
    const kindsNow = () => Object.keys(adapters).sort().join();
    const hashOf = (kind, body) => digest(canon(adapters[kind].content(body)));

    async function load(){
      const s = await o.kv.get(KV(owner));
      if (!s) return blank(owner);
      if (s.owner !== owner || s.v !== 1) throw new Error('This sync state belongs to another account');
      return s;
    }
    async function save(st){
      await o.kv.set(KV(owner), st);
      for (const kind of Object.keys(adapters)) if (adapters[kind].hold)
        await adapters[kind].hold(Object.entries(st.conflicts).filter(([k, c]) => split(k)[0] === kind && c.remote && c.remote.body).map(([, c]) => c.remote.body));
    }
    async function checkSession(){
      const s = await api.session();
      if (!s || !s.signedIn || s.owner !== owner) throw new Stop('reconnect');
      return s;
    }
    // an API answer that is not data: say what it means for sync
    function expect(r){
      if (r.status === 200) return r.data;
      const e = (r.data || {}).error || '';
      if (r.status === 401 || e === 'account_mismatch' || e === 'csrf' || e === 'account_not_selected') throw new Stop('reconnect', e);
      if (e === 'epoch_changed') throw new Stop('epoch', e);
      if (e === 'resync_required') throw new Stop('resync', e);
      if (r.status === 429 || r.status >= 500) throw new Stop('retry', e || 'HTTP ' + r.status);
      throw new Stop('error', e || 'HTTP ' + r.status);
    }
    const serverState = async () => { const s = expect(await api.state()); if (s.owner !== owner) throw new Stop('reconnect'); return s; };

    async function removeLocal(st, kind, id, local){
      st.removed = [{ kind, id, body: local.body, at: now() }, ...st.removed].slice(0, KEEP_REMOVED);
      await o.kv.set(KV(owner), st);                       // kept before it is removed
      await adapters[kind].remove(id, local.rev);
    }
    async function applyRemote(st, rec){
      const A = adapters[rec.kind]; if (!A) return;
      const key = keyOf(rec.kind, rec.id), k = st.known[key];
      if (k && rec.rev <= k.rev) return;                   // already have it (often this device's own change)
      const local = await A.get(rec.id);
      const mine = local ? await hashOf(rec.kind, local.body) : null;
      const theirs = rec.deleted ? null : await hashOf(rec.kind, rec.body);
      // a send of ours whose answer was lost, coming back: settled, even if this device has moved on since
      const sent = st.outbox[key];
      if (sent && sent.sent && sent.deleted === !!rec.deleted && (rec.deleted || sent.hash === theirs)){
        if (rec.deleted) delete st.known[key]; else st.known[key] = { rev: rec.rev, hash: theirs };
        delete st.outbox[key];
        return;
      }
      const agree = rec.deleted ? !local : mine === theirs;
      if (agree){
        if (rec.deleted) delete st.known[key]; else st.known[key] = { rev: rec.rev, hash: theirs };
        delete st.outbox[key]; delete st.conflicts[key]; delete st.localOnly[key];
        return;
      }
      const changedHere = local ? !k || mine !== k.hash : !!k;
      if (!changedHere && !st.conflicts[key]){
        if (rec.deleted){ await removeLocal(st, rec.kind, rec.id, local); delete st.known[key]; }
        else { await A.put(rec.id, rec.body, local ? local.rev : null); const after = await A.get(rec.id); st.known[key] = { rev: rec.rev, hash: await hashOf(rec.kind, after.body) }; }
        delete st.outbox[key];
        return;
      }
      st.conflicts[key] = { reason: rec.deleted ? 'deleted' : local ? 'changed' : 'deleted_here', remote: { rev: rec.rev, deleted: !!rec.deleted, body: rec.body } };
      delete st.outbox[key]; delete st.localOnly[key];
    }

    async function readAll(epoch){
      for (let attempt = 0; attempt < 3; attempt++){
        let cursor = 0, base = null; const records = [];
        try {
          for (;;){
            const p = expect(await api.pull({ owner, epoch, cursor, base: base || 0 }));
            if (base === null) base = p.floor;
            records.push(...p.records); cursor = p.cursor;
            if (!p.more) return { records, cursor, floor: p.floor };
          }
        } catch (e){ if (e.status !== 'resync') throw e; }
      }
      throw new Stop('retry', 'the cloud data kept changing');
    }
    // everything, applied only once the whole read arrived: a partial read never removes anything
    async function fullRead(st){
      const all = await readAll(st.epoch), there = new Map(all.records.map(r => [keyOf(r.kind, r.id), r]));
      for (const key of new Set([...Object.keys(st.known), ...Object.keys(st.outbox), ...Object.keys(st.conflicts)])){
        if (there.has(key)) continue;
        const [kind, id] = split(key), A = adapters[kind]; if (!A) continue;
        const k = st.known[key], op = st.outbox[key], local = await A.get(id);
        if (k || st.conflicts[key]){
          // it was in the cloud and is gone: deleted elsewhere and since purged
          if (local && k && !st.conflicts[key] && await hashOf(kind, local.body) === k.hash) await removeLocal(st, kind, id, local);
          else if (local) st.conflicts[key] = { reason: 'deleted', remote: { rev: 0, deleted: true, body: null } };
          if (!local) delete st.conflicts[key];
          delete st.known[key]; delete st.outbox[key];
        } else if (op && op.sent){
          // a create that may have arrived and been deleted since: never sent again on its own
          if (local) st.localOnly[key] = 'unconfirmed_upload';
          delete st.outbox[key];
        }
      }
      for (const r of all.records) await applyRemote(st, r);
      st.cursor = all.cursor; st.floor = all.floor;
      await save(st);
    }
    async function pullChanges(st){
      if (st.cursor === 0) return fullRead(st);
      for (;;){
        let p;
        try { p = expect(await api.pull({ owner, epoch: st.epoch, cursor: st.cursor, base: st.floor })); }
        catch (e){ if (e.status === 'resync') return fullRead(st); throw e; }
        for (const r of p.records) await applyRemote(st, r);
        st.cursor = p.cursor; st.floor = p.floor;
        await save(st);
        if (!p.more) return;
      }
    }
    async function diff(st){
      const seen = new Set();
      const want = (key, kind, id, body, hash, baseRev) => {
        const op = st.outbox[key];
        if (op && (op.sent || (op.hash === hash && op.deleted === (body === null)))) return;   // an unresolved send goes first, unchanged
        st.outbox[key] = { opId: newOpId(), kind, id, baseRev, deleted: body === null, body, hash, sent: false };
      };
      for (const kind of Object.keys(adapters)){
        for (const item of await adapters[kind].list()){
          const key = keyOf(kind, item.id); seen.add(key);
          if (st.conflicts[key] || st.localOnly[key]) continue;
          const h = await hashOf(kind, item.body), k = st.known[key];
          if (k && k.hash === h){ if (st.outbox[key] && !st.outbox[key].sent) delete st.outbox[key]; continue; }
          want(key, kind, item.id, item.body, h, k ? k.rev : 0);
        }
      }
      for (const [key, k] of Object.entries(st.known)){
        const [kind, id] = split(key);
        if (adapters[kind] && !seen.has(key) && !st.conflicts[key]) want(key, kind, id, null, null, k.rev);
      }
      for (const [key, op] of Object.entries(st.outbox)) if (!seen.has(key) && !st.known[key] && !op.sent) delete st.outbox[key];   // made and removed before it ever left
      for (const key of Object.keys(st.localOnly)) if (!seen.has(key)) delete st.localOnly[key];
      await save(st);
    }
    async function pushChanges(st){
      for (let round = 0; round < 100; round++){
        const batch = []; let bytes = 0;
        for (const op of Object.values(st.outbox)){
          const n = op.body ? JSON.stringify(op.body).length : 100;
          if (batch.length >= BATCH || (batch.length && bytes + n > BATCH_BYTES)) break;
          batch.push(op); bytes += n;
        }
        if (!batch.length) return;
        const before = batch.map(op => op.sent);
        for (const op of batch) op.sent = true;
        await save(st);                                    // recorded as sent before it leaves
        let r;
        try { r = expect(await api.push({ owner, epoch: st.epoch, cursor: st.cursor, ops: batch.map(x => ({ opId: x.opId, kind: x.kind, id: x.id, baseRev: x.baseRev, deleted: x.deleted, body: x.body })) })); }
        catch (e){
          // the whole request was refused for needing a full read: this attempt applied nothing
          if (e.status === 'resync'){ batch.forEach((op, i) => op.sent = before[i]); await save(st); }
          throw e;
        }
        let settled = 0;
        for (const res of r.results){
          const key = keyOf(res.kind, res.id), op = st.outbox[key];
          if (!op || op.opId !== res.opId) continue;
          settled++; delete st.outbox[key];
          if (res.status === 'ok'){ if (op.deleted) delete st.known[key]; else st.known[key] = { rev: res.rev, hash: op.hash }; }
          else if (res.status === 'conflict') st.conflicts[key] = { reason: res.reason, remote: res.server };
          else if (res.status === 'gone'){ delete st.known[key]; if (!op.deleted) st.conflicts[key] = { reason: 'deleted', remote: { rev: 0, deleted: true, body: null } }; }
          else { st.localOnly[key] = res.reason || 'refused'; }
        }
        await save(st);
        if (!settled) throw new Stop('error', 'the answer did not match what was sent');
      }
    }
    // the cloud data was deleted and started again: stop, keep everything here, send nothing until you choose
    async function reset(st){
      for (const kind of Object.keys(adapters)) for (const item of await adapters[kind].list()) st.localOnly[keyOf(kind, item.id)] = 'account_reset';
      Object.assign(st, { enabled: false, epoch: null, cursor: 0, floor: 0, known: {}, outbox: {}, conflicts: {}, status: 'reset', error: null });
    }
    const summary = st => ({ enabled: st.enabled, status: st.status, pending: Object.keys(st.outbox).length,
      conflicts: Object.entries(st.conflicts).map(([key, c]) => ({ key, reason: c.reason, remote: c.remote })),
      localOnly: Object.entries(st.localOnly).map(([key, reason]) => ({ key, reason })), removed: st.removed, lastSync: st.lastSync, error: st.error });

    async function runSync(){
      const st = await load();
      if (!st.enabled) return summary(st);
      st.status = 'syncing'; st.error = null; await save(st);
      try {
        await checkSession();
        if ((await serverState()).epoch !== st.epoch){ await reset(st); await save(st); return summary(st); }
        if (st.kinds !== kindsNow()){ st.kinds = kindsNow(); st.cursor = 0; }
        for (let pass = 0; ; pass++){
          try { await pullChanges(st); await diff(st); await pushChanges(st); break; }
          catch (e){ if (e.status !== 'resync' || pass >= 2) throw e; st.cursor = 0; }
        }
        st.status = Object.keys(st.conflicts).length ? 'conflict' : Object.keys(st.outbox).length ? 'pending' : 'synced';
        st.lastSync = now();
      } catch (e){
        if (e.status === 'epoch'){ await reset(st); }
        else {
          st.status = e.status === 'reconnect' ? 'reconnect' : e.offline ? 'offline' : e.status === 'retry' || e.status === 'resync' ? 'pending' : 'error';
          st.error = String(e.message || e).slice(0, 200);
        }
      }
      await save(st);
      return summary(st);
    }

    return {
      status: async () => summary(await load()),
      sync: () => locked(runSync),
      /* What enabling would do. Reads only. */
      preview: () => locked(async () => {
        await checkSession();
        const s = await serverState(), all = await readAll(s.epoch), out = { upload: [], download: [], same: [], conflicts: [] };
        const there = new Map(all.records.filter(r => adapters[r.kind]).map(r => [keyOf(r.kind, r.id), r]));
        for (const kind of Object.keys(adapters)) for (const item of await adapters[kind].list()){
          const key = keyOf(kind, item.id), r = there.get(key); there.delete(key);
          if (!r) out.upload.push({ key, body: item.body });
          else if (!r.deleted && await hashOf(kind, r.body) === await hashOf(kind, item.body)) out.same.push({ key });
          else out.conflicts.push({ key, reason: r.deleted ? 'deleted' : 'changed', body: item.body, remote: r });
        }
        for (const [key, r] of there) if (!r.deleted) out.download.push({ key, body: r.body });
        return out;
      }),
      /* Turn sync on. `upload` lists the keys of this device's own records to send; every other record the cloud does
         not have stays on this device only. */
      enable: choice => locked(async () => {
        await checkSession();
        const s = await serverState(), st = await load(), all = await readAll(s.epoch);
        const there = new Set(all.records.map(r => keyOf(r.kind, r.id))), chosen = new Set((choice && choice.upload) || []);
        Object.assign(st, { enabled: true, epoch: s.epoch, cursor: 0, floor: s.floor, kinds: kindsNow(), known: {}, outbox: {}, conflicts: {}, localOnly: {}, status: 'pending', error: null });
        for (const kind of Object.keys(adapters)) for (const item of await adapters[kind].list()){
          const key = keyOf(kind, item.id);
          if (!there.has(key) && !chosen.has(key)) st.localOnly[key] = 'not_chosen';
        }
        await save(st);
        return runSync();
      }),
      // keeps every record, here and in the cloud; unsent changes are simply no longer sent
      disable: () => locked(async () => { const st = await load(); Object.assign(st, { enabled: false, status: 'local' }); await save(st); return summary(st); }),
      /* choice: 'keepLocal' | 'keepRemote' | 'keepBoth'. Nothing is lost: keepRemote keeps your version in `removed`,
         and a version deleted in the cloud comes back only as a new copy. */
      resolve: (key, choice) => locked(async () => {
        const st = await load(), c = st.conflicts[key];
        if (!c) throw new Error('That conflict is already settled');
        const [kind, id] = split(key), A = adapters[kind], local = await A.get(id), r = c.remote;
        const takeRemote = async () => {
          await A.put(id, r.body, local ? local.rev : null);
          const after = await A.get(id); st.known[key] = { rev: r.rev, hash: await hashOf(kind, after.body) };
        };
        if (!['keepLocal', 'keepRemote', 'keepBoth'].includes(choice)) throw new Error('Choose keepLocal, keepRemote or keepBoth');
        if (r.deleted){
          if (local){
            if (choice === 'keepRemote') await removeLocal(st, kind, id, local);
            else { await A.copy(id); const again = await A.get(id); await A.remove(id, again.rev); }   // a new id: a deleted one never comes back
          }
          delete st.known[key];
        } else if (choice === 'keepRemote' || (choice === 'keepBoth' && !local)){
          if (local) st.removed = [{ kind, id, body: local.body, at: now() }, ...st.removed].slice(0, KEEP_REMOVED);
          await o.kv.set(KV(owner), st); await takeRemote();
        } else if (choice === 'keepBoth'){
          await A.copy(id); await takeRemote();
        } else {
          st.known[key] = { rev: r.rev, hash: await hashOf(kind, r.body) };   // your version (or your deletion) goes up from this revision
        }
        delete st.conflicts[key]; delete st.outbox[key];
        await save(st);
        return summary(st);
      }),
      /* Send a record kept on this device only. One that was, or may have been, deleted in the cloud goes as a new copy. */
      upload: key => locked(async () => {
        const st = await load(), why = st.localOnly[key];
        if (!why) return summary(st);
        const [kind, id] = split(key), A = adapters[kind];
        delete st.localOnly[key];
        if (why === 'unconfirmed_upload'){ await A.copy(id); const old = await A.get(id); await A.remove(id, old.rev); }
        await save(st);
        return summary(st);
      })
    };
  }

  /* Saved builds (loadouts.js store). The device's own revision and update time are not content: two devices holding
     the same build agree whatever their local counters say. */
  function buildAdapter(o){
    const L = o.loadouts, store = o.store, owner = o.owner, storage = o.storage;
    const get = async id => { const b = await store.get(owner, id); return b ? { id, body: b, rev: b.rev } : null; };
    return {
      list: async () => (await store.list(owner)).map(b => ({ id: b.id, body: b, rev: b.rev })),
      get,
      put: (id, body, expectRev) => store.applySynced(owner, body, { expectRev }),
      remove: (id, rev) => store.remove(owner, id, rev),
      copy: async id => {
        const cur = await get(id); if (!cur) return null;
        const c = L.clone(cur.body, { name: (cur.body.name + ' (this device)').slice(0, 80) });
        c.archivedAt = cur.body.archivedAt;
        return (await store.save(owner, c)).id;
      },
      content: body => { const b = L.normalize(body); delete b.rev; delete b.updatedAt; return b; },
      // exact copies named by versions waiting in a conflict stay protected (read by Loadouts.protectedSet)
      hold: async bodies => {
        const ids = [...new Set(bodies.flatMap(b => { try { return L.exactIds(L.normalize(b)); } catch { return []; } }))];
        let v; try { v = JSON.parse(storage.getItem('loCloudHold') || 'null'); } catch { v = null; }
        if (!v || v.v !== 1 || !v.owners) v = { v: 1, owners: {} };
        if (ids.length) v.owners[owner] = ids; else delete v.owners[owner];
        storage.setItem('loCloudHold', JSON.stringify(v));
      }
    };
  }

  root.CloudSync = { createSync, buildAdapter, canon, KV };
  if (typeof module === 'object' && module.exports) module.exports = root.CloudSync;
})(typeof window !== 'undefined' ? window : globalThis);
