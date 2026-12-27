/* Local first cloud sync (window.CloudSync, 05I). The browser's own storage stays the working copy; this moves changes
   between it and the app worker. Loaded only on the app worker's pages (cloudmode.js decides when to call it);
   nothing here runs by itself: every sync is a call.

   createSync({ owner, api, kv, adapters, newOpId, now, lock, alive })
     api       cloudapi.js: session(), state(), pull(q), push(body)
     kv        { get(key), set(key, value), update(key, fn) }: update is one atomic read and write (idbKv below).
               State is kept at 'cloudSync:<owner>', the fallback tab lease at 'cloudSync:<owner>:lease'
     adapters  per kind: { list(), get(id), put(id, body, expectRev), remove(id, expectRev), copy(id, newId), newId(),
               content(body), hold(bodies, addOnly), gone(id) } (buildAdapter below is the saved build adapter).
               Records with natural ids (adapters.js) add empty() and merge(a, b): they are emptied, never deleted
     onProgress  optional: called with the number of changes still to send
     alive     () => false once the page's signed-in account is no longer this owner: the run stops

   Rules:
   - Off until you enable it, per account. Enabling never deletes anything and uploads only what you choose.
   - Changes are sent against the server revision they were made from. Anything that changed on both sides becomes a
     conflict you settle; both versions are kept until you do, and both keep protecting their items.
   - An operation is stored as sent before it leaves. After an interruption it is repeated with the same id (the server
     applies it once). If the server asks for a full read, or the account's cloud data was reset, nothing that may
     already have reached it is sent again on its own.
   - One tab at a time: a Web Lock, or where the browser has none, a timed lease in the same database. Every state
     write also carries the run's number, so a run that was overtaken writes nothing more.
   - An interrupted run is safe to repeat. Changes of more than one step are journaled and finished first. Protection
     is added before the state that needs it is written and released only afterwards.
   - "synced" is said only when every record of this device is in the cloud, except those the player chose to keep here
     (status() keptHere). Records that wait for a limit: "deferred", with wait { why, until }. Records the server refused or that
     may not have arrived: "partial", with kept and their reasons in localOnly. Offline, signed out and errors keep their own name.
   - A record deleted on another device is removed here only when this device has not changed it since; the removed
     version is kept in `removed`. A record missing after a purge is treated the same way and is never uploaded again. */
(function(root){
  'use strict';
  // small pushes: Worker CPU grows with the bytes and records in one request (docs/05i-checkpoint-2.md, CPU)
  const BATCH = 25, BATCH_BYTES = 32 * 1024, KEEP_REMOVED = 50;
  // answers that ask to wait, and the longest wait this device believes (a wrong clock must not stop sync for days)
  const WAIT = ['daily_sync_limit', 'service_sync_limit', 'storage_full'], MAX_WAIT = 25 * 3600e3, MORE = 3;
  const KEPT_HERE = ['not_chosen', 'account_reset'];   // the player's choice, or waiting for it
  const LEASE_TTL = 30000, LEASE_STEP = 250, LEASE_WAIT = 10000;
  const KV = owner => 'cloudSync:' + owner;
  const LEASE = owner => KV(owner) + ':lease';
  const blank = owner => ({ v: 1, owner, gen: 0, journal: null, enabled: false, epoch: null, cursor: 0, floor: 0, kinds: '', known: {}, outbox: {}, conflicts: {}, localOnly: {}, refused: {}, removed: [], wait: null, unread: 0, status: 'local', lastSync: null, error: null });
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
    const webLocks = o.lock === null ? null : o.lock || (root.navigator && root.navigator.locks ? fn => root.navigator.locks.request('d2rc-cloud:' + owner, fn) : null);
    const sleep = o.sleep || (ms => new Promise(r => setTimeout(r, ms)));
    const me = randomOpId();
    let gen = 0, leased = false, applied = 0;   // applied: records this run changed on this device
    // the fallback: a lease another tab can only take once it has expired
    async function withLease(fn){
      const take = () => o.kv.update(LEASE(owner), cur => !cur || cur.holder === me || cur.until <= now() ? { holder: me, until: now() + LEASE_TTL } : cur);
      const from = now();
      for (let n = 0; ; n++){
        if ((await take()).holder === me) break;
        if (n * LEASE_STEP >= LEASE_WAIT || now() - from > LEASE_WAIT) throw new Stop('busy', 'Another tab is syncing');
        await sleep(LEASE_STEP);
      }
      leased = true;
      try { return await fn(); }
      finally { leased = false; await o.kv.update(LEASE(owner), cur => cur && cur.holder === me ? null : cur); }
    }
    // number this run: only the newest run may write the state
    async function fenced(fn){
      gen = (await o.kv.update(KV(owner), cur => Object.assign({}, cur || blank(owner), { gen: ((cur && cur.gen) || 0) + 1 }))).gen;
      const st = await load();
      if (st.journal){ await runJournal(st); }   // finish what an interrupted run started
      return fn();
    }
    let chain = Promise.resolve();
    const locked = fn => {
      const run = chain.then(() => {
        if (typeof o.kv.update !== 'function') throw new Stop('error', 'This browser storage cannot coordinate tabs safely');
        return webLocks ? webLocks(() => fenced(fn)) : withLease(() => fenced(fn));
      });
      chain = run.catch(() => {}); return run;
    };
    // called before anything is changed or sent: still the same account, and still this tab's turn
    async function guard(){
      if (o.alive && !o.alive()) throw new Stop('reconnect', 'The signed-in account changed');
      if (leased){
        const l = await o.kv.update(LEASE(owner), cur => cur && cur.holder === me ? { holder: me, until: now() + LEASE_TTL } : cur);
        if (!l || l.holder !== me) throw new Stop('busy', 'Another tab took over');
      }
    }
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
    const held = (st, kind) => [...Object.entries(st.conflicts).filter(([k, c]) => split(k)[0] === kind && c.remote && c.remote.body).map(([, c]) => c.remote.body),
      ...(st.journal && st.journal.kind === kind && st.journal.remote && st.journal.remote.body ? [st.journal.remote.body] : [])];
    async function writeState(st){
      const stored = await o.kv.update(KV(owner), cur => cur && cur.gen !== gen ? cur : Object.assign({}, st, { gen }));
      if (!stored || stored.gen !== gen) throw new Stop('busy', 'Another tab took over');
    }
    // protect first, then record, then release what is no longer needed: an interruption leaves more protection, never less
    async function save(st){
      for (const kind of Object.keys(adapters)) if (adapters[kind].hold) await adapters[kind].hold(held(st, kind), true);
      await writeState(st);
      for (const kind of Object.keys(adapters)) if (adapters[kind].hold) await adapters[kind].hold(held(st, kind), false);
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
      if (r.status === 429 || r.status >= 500){
        const stop = new Stop('retry', e || 'HTTP ' + r.status);
        // refused before anything was written. Any other failure may have been stored: it stays uncertain
        stop.refused = r.status === 429 || e === 'storage_full';
        if (WAIT.includes(e)) stop.wait = { why: e, until: now() + Math.min(MAX_WAIT, Math.max(60, +(r.data || {}).retryAfter || 3600) * 1000) };
        throw stop;
      }
      throw new Stop('error', e || 'HTTP ' + r.status);
    }
    const serverState = async () => { const s = expect(await api.state()); if (s.owner !== owner) throw new Stop('reconnect'); return s; };

    async function removeLocal(st, kind, id, local){
      st.removed = [{ kind, id, body: local.body, at: now() }, ...st.removed.filter(x => !(x.kind === kind && x.id === id))].slice(0, KEEP_REMOVED);
      await save(st);                                      // kept before it is removed
      await guard();
      await adapters[kind].remove(id, local.rev); applied++;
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
      // a record this device no longer lists is only "deleted here" when the adapter says it was removed (not merely unread)
      const changedHere = A.empty ? mine !== (k ? k.hash : await hashOf(rec.kind, A.empty()))
        : local ? !k || mine !== k.hash : !!k && (!A.gone || await A.gone(rec.id));
      if (!changedHere && !st.conflicts[key]){
        if (rec.deleted){ await removeLocal(st, rec.kind, rec.id, local); delete st.known[key]; }
        else { await guard(); await A.put(rec.id, rec.body, local ? local.rev : null); applied++; const after = await A.get(rec.id); st.known[key] = { rev: rec.rev, hash: await hashOf(rec.kind, after.body) }; }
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
            await guard();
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
        } else if (op && op.sent && !op.deleted && (A.empty || !all.floor)){
          // nothing of the kind can have been deleted and purged (tags, notes and preferences never are; other records only once the
          // account has a floor), so a record that is not there has not arrived. The same operation goes again: if the first one
          // still comes in late, the server applies it only once
          continue;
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
        await guard();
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
      st.unread = 0;
      for (const kind of Object.keys(adapters)){
        const A0 = adapters[kind];
        if (A0.unread) for (const id of await A0.unread()) if (!st.known[keyOf(kind, id)]) st.unread++;
        for (const item of await A0.list()){
          const key = keyOf(kind, item.id); seen.add(key);
          if (st.conflicts[key]) continue;
          const h = await hashOf(kind, item.body), k = st.known[key], why = st.localOnly[key];
          if (why){
            // tried again by itself: in doubt although it cannot have been deleted elsewhere (left behind by an earlier version),
            // and refused, but changed since
            if (why === 'unconfirmed_upload' ? !(A0.empty || !st.floor) : KEPT_HERE.includes(why) || (st.refused || {})[key] === h) continue;
            delete st.localOnly[key]; if (st.refused) delete st.refused[key];
          }
          if (k && k.hash === h){ if (st.outbox[key] && !st.outbox[key].sent) delete st.outbox[key]; continue; }
          want(key, kind, item.id, item.body, h, k ? k.rev : 0);
        }
      }
      // a record that is no longer here is not kept back any more: if the cloud has a version from before, its removal goes now
      for (const key of Object.keys(st.localOnly)) if (!seen.has(key)){ delete st.localOnly[key]; if (st.refused) delete st.refused[key]; }
      for (const [key, k] of Object.entries(st.known)){
        const [kind, id] = split(key);
        // an absence is a deletion only when the adapter says the record was removed, never when it could not be read
        const A = adapters[kind];
        if (!A || seen.has(key) || st.conflicts[key] || st.localOnly[key] || (A.gone && !await A.gone(id))) continue;
        if (!A.empty){ want(key, kind, id, null, null, k.rev); continue; }
        // emptied here: send the empty value (these ids are never deleted)
        const none = await hashOf(kind, A.empty());
        if (k.hash !== none) want(key, kind, id, A.empty(), none, k.rev);
      }
      for (const [key, op] of Object.entries(st.outbox)) if (!seen.has(key) && !st.known[key] && !op.sent) delete st.outbox[key];   // made and removed before it ever left
      // (an emptied natural record is in known, so its pending empty value stays)
      await save(st);
    }
    const waiting = st => !!st.wait && st.wait.until > now() && st.wait.until - now() <= MAX_WAIT;
    // sent: something went. repeated: the server had some of it already (an earlier answer was lost), the cloud may have moved on since
    async function pushChanges(st){
      let repeated = false, sent = false;
      const w = st.wait, there = w && w.key && st.known[w.key];
      if (!waiting(st) || (there && there.rev > w.rev)) st.wait = null;   // over, or another tab has sent what was refused
      if (st.wait && st.wait.why !== 'storage_full') return { sent, repeated };   // told to wait: receive only, ask for nothing, keep everything
      for (let round = 0; round < 100; round++){
        const batch = []; let bytes = 0;
        // removals first and by themselves: they make room, and go on while there is no room for anything new
        const all = Object.values(st.outbox), gone = all.filter(op => op.deleted);
        for (const op of gone.length || st.wait ? gone : all){
          const n = op.body ? JSON.stringify(op.body).length : 100;
          if (batch.length >= BATCH || (batch.length && bytes + n > BATCH_BYTES)) break;
          batch.push(op); bytes += n;
        }
        if (!batch.length) return { sent, repeated };
        const before = batch.map(op => op.sent);
        for (const op of batch) op.sent = true;
        await save(st);                                    // recorded as sent before it leaves
        let r;
        await guard();
        try { r = expect(await api.push({ owner, epoch: st.epoch, cursor: st.cursor, ops: batch.map(x => ({ opId: x.opId, kind: x.kind, id: x.id, baseRev: x.baseRev, deleted: x.deleted, body: x.body })) })); }
        catch (e){
          // the whole request was refused (needs a full read, over a limit, no room): this attempt applied nothing, so it leaves no
          // new doubt. A record whose earlier send is still in doubt stays so
          if (e.wait) { const key = keyOf(batch[0].kind, batch[0].id); st.wait = Object.assign({ key, rev: (st.known[key] || {}).rev || 0 }, e.wait); }
          if (e.status === 'resync' || e.refused){ batch.forEach((op, i) => op.sent = before[i]); await save(st); }
          throw e;
        }
        let settled = 0; sent = true;
        for (const res of r.results){
          const key = keyOf(res.kind, res.id), op = st.outbox[key];
          if (!op || op.opId !== res.opId) continue;
          settled++; delete st.outbox[key]; if (res.repeated) repeated = true;
          if (res.status === 'ok'){ if (op.deleted) delete st.known[key]; else st.known[key] = { rev: res.rev, hash: op.hash }; }
          else if (res.status === 'conflict') st.conflicts[key] = { reason: res.reason, remote: res.server };
          else if (res.status === 'gone'){ delete st.known[key]; if (!op.deleted) st.conflicts[key] = { reason: 'deleted', remote: { rev: 0, deleted: true, body: null } }; }
          else { st.localOnly[key] = res.reason || 'refused'; st.refused = Object.assign({}, st.refused, { [key]: op.hash }); }   // tried again once it changes
        }
        await save(st);
        if (o.onProgress) try { o.onProgress(Object.keys(st.outbox).length); } catch { /* only shown */ }
        if (!settled) throw new Stop('error', 'the answer did not match what was sent');
      }
      return { sent, repeated };
    }
    // the cloud data was deleted and started again: stop, keep everything here, send nothing until you choose
    async function reset(st){
      for (const kind of Object.keys(adapters)) for (const item of await adapters[kind].list()) st.localOnly[keyOf(kind, item.id)] = 'account_reset';
      Object.assign(st, { enabled: false, epoch: null, cursor: 0, floor: 0, known: {}, outbox: {}, conflicts: {}, refused: {}, wait: null, status: 'reset', error: null });
    }
    // records that are not in the cloud although the player did not choose that
    const kept = st => Object.values(st.localOnly).filter(why => why !== 'not_chosen').length;
    // what a run that came to its end may say
    const settledStatus = st => Object.keys(st.conflicts).length ? 'conflict' : Object.keys(st.outbox).length ? (waiting(st) ? 'deferred' : 'pending') : kept(st) ? 'partial' : st.unread ? 'unread' : 'synced';
    // localOnly older: the cloud has a version from before. status read again each time: a wait can end, and a state saved by an earlier version may say synced with records left behind
    const said = st => ['synced', 'deferred', 'partial', 'unread'].includes(st.status) ? settledStatus(st) : st.status;
    const summary = st => ({ applied, enabled: st.enabled, status: said(st), pending: Object.keys(st.outbox).length,
      kept: kept(st), keptHere: Object.keys(st.localOnly).length - kept(st), wait: waiting(st) ? { why: st.wait.why, until: st.wait.until } : null, unread: st.unread || 0,
      conflicts: Object.entries(st.conflicts).map(([key, c]) => ({ key, reason: c.reason, remote: c.remote })),
      localOnly: Object.entries(st.localOnly).map(([key, reason]) => ({ key, reason, older: !!st.known[key] })), removed: st.removed, lastSync: st.lastSync, error: st.error });

    /* Steps that must not be left half done (keeping your version as a copy): written down first, each step safe to
       repeat, finished before anything else runs. */
    async function runJournal(st){
      const j = st.journal, A = adapters[j.kind]; if (!A) return;
      const key = keyOf(j.kind, j.id);
      await guard();
      if (!(await A.get(j.newId)) && await A.get(j.id)) await A.copy(j.id, j.newId);
      if (j.then === 'takeRemote'){
        const local = await A.get(j.id);
        if (!local || await hashOf(j.kind, local.body) !== await hashOf(j.kind, j.remote.body)){ await guard(); await A.put(j.id, j.remote.body, local ? local.rev : null); }
        const after = await A.get(j.id); st.known[key] = { rev: j.remote.rev, hash: await hashOf(j.kind, after.body) };
      } else {
        const old = await A.get(j.id);
        if (old){ await guard(); await A.remove(j.id, old.rev); }
        delete st.known[key];
      }
      delete st.conflicts[key]; delete st.outbox[key]; delete st.localOnly[key];
      st.journal = null;
      await save(st);
    }
    async function runSync(){
      applied = 0;
      const st = await load();
      if (!st.enabled) return summary(st);
      st.status = 'syncing'; st.error = null; await save(st);
      try {
        await checkSession();
        if ((await serverState()).epoch !== st.epoch){ await reset(st); await save(st); return summary(st); }
        if (st.kinds !== kindsNow()){ st.kinds = kindsNow(); st.cursor = 0; }
        for (let pass = 0; ; pass++){
          try {
            await pullChanges(st); await diff(st);
            // what changed here while it was sending goes in the same run, a few times; what is left then is said as waiting.
            // After every send comes one more look, and that last look decides what is said below
            for (let n = 0; n <= MORE; n++){
              const went = await pushChanges(st);
              if (!went.sent) break;
              if (went.repeated) await pullChanges(st);
              await diff(st);
              if (!Object.keys(st.outbox).length) break;
            }
            if (!Object.keys(st.outbox).length) st.wait = null;
            break;
          }
          catch (e){ if (e.status !== 'resync' || pass >= 2) throw e; st.cursor = 0; }
        }
        st.status = settledStatus(st);
        if (st.status === 'synced' || (st.status === 'conflict' && !Object.keys(st.outbox).length && !kept(st))) st.lastSync = now();   // only a complete run
      } catch (e){
        if (e.status === 'busy') return Object.assign(summary(await load()), { status: 'busy', error: e.message });
        if (e.status === 'epoch'){ await reset(st); }
        else {
          st.status = e.wait && st.wait ? settledStatus(st) : e.status === 'reconnect' ? 'reconnect' : e.offline ? 'offline' : e.status === 'retry' || e.status === 'resync' ? 'pending' : 'error';
          st.error = String(e.message || e).slice(0, 200);
        }
      }
      await save(st);
      return summary(st);
    }

    return {
      status: async () => summary(await load()),
      // never rejects: what stopped it is the status
      sync: () => locked(runSync).catch(async e => Object.assign(summary(await load()), { status: e.offline ? 'offline' : e instanceof Stop ? (e.status === 'retry' || e.status === 'resync' ? 'pending' : e.status) : 'error', error: String(e.message || e).slice(0, 200) })),
      /* What enabling would do. Reads only. */
      preview: () => locked(async () => {
        await checkSession();
        const s = await serverState(), all = await readAll(s.epoch), out = { upload: [], download: [], same: [], conflicts: [] };
        const there = new Map(all.records.filter(r => adapters[r.kind]).map(r => [keyOf(r.kind, r.id), r]));
        for (const kind of Object.keys(adapters)) for (const item of await adapters[kind].list()){
          const key = keyOf(kind, item.id), r = there.get(key); there.delete(key);
          if (!r || (adapters[kind].empty && !r.deleted && await hashOf(kind, r.body) === await hashOf(kind, adapters[kind].empty()))) out.upload.push({ key, body: item.body });
          else if (!r.deleted && await hashOf(kind, r.body) === await hashOf(kind, item.body)) out.same.push({ key });
          else out.conflicts.push({ key, reason: r.deleted ? 'deleted' : 'changed', body: item.body, remote: r });
        }
        for (const [key, r] of there){
          const A = adapters[split(key)[0]];
          if (r.deleted || (A.empty && await hashOf(split(key)[0], r.body) === await hashOf(split(key)[0], A.empty()))) continue;
          const local = A.empty ? await A.get(split(key)[1]) : null;
          if (local && !local.absent){ if (await hashOf(split(key)[0], local.body) !== await hashOf(split(key)[0], r.body)) out.conflicts.push({ key, reason: 'changed', body: local.body, remote: r }); }
          else out.download.push({ key, body: r.body });
        }
        return out;
      }),
      /* Turn sync on. `upload` lists the keys of this device's own records to send; every other record the cloud does
         not have stays on this device only. `offered`: the keys the player was asked about. One made since then was never declined,
         so it goes like any new record. */
      enable: choice => locked(async () => {
        await checkSession();
        const s = await serverState(), st = await load(), all = await readAll(s.epoch);
        const there = new Set(all.records.map(r => keyOf(r.kind, r.id))), chosen = new Set((choice && choice.upload) || []), offered = choice && choice.offered ? new Set(choice.offered) : null;
        Object.assign(st, { enabled: true, epoch: s.epoch, cursor: 0, floor: s.floor, kinds: kindsNow(), known: {}, outbox: {}, conflicts: {}, localOnly: {}, refused: {}, wait: null, journal: null, status: 'pending', error: null });
        for (const kind of Object.keys(adapters)) for (const item of await adapters[kind].list()){
          const key = keyOf(kind, item.id);
          if (!there.has(key) && !chosen.has(key) && (!offered || offered.has(key))) st.localOnly[key] = 'not_chosen';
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
          await guard();
          await A.put(id, r.body, local ? local.rev : null);
          const after = await A.get(id); st.known[key] = { rev: r.rev, hash: await hashOf(kind, after.body) };
        };
        if (!['keepLocal', 'keepRemote', 'keepBoth'].includes(choice)) throw new Error('Choose keepLocal, keepRemote or keepBoth');
        const journal = async (then, remote) => { st.journal = { kind, id, newId: A.newId(), then, remote: remote || null }; await save(st); await runJournal(st); return summary(st); };
        if (r.deleted){
          if (local){
            if (choice !== 'keepRemote') return journal('forget');   // a new id: a deleted one never comes back
            await removeLocal(st, kind, id, local);
          }
          delete st.known[key];
        } else if (choice === 'keepRemote' || (choice === 'keepBoth' && !local)){
          if (local){ st.removed = [{ kind, id, body: local.body, at: now() }, ...st.removed].slice(0, KEEP_REMOVED); await save(st); }
          await takeRemote();
        } else if (choice === 'keepBoth' && A.merge){
          const merged = A.merge(local.body, r.body);
          await guard(); await A.put(id, merged, local.rev);
          st.known[key] = { rev: r.rev, hash: await hashOf(kind, r.body) };   // the merged value goes up from the cloud revision
        } else if (choice === 'keepBoth'){
          return journal('takeRemote', r);
        } else {
          st.known[key] = { rev: r.rev, hash: await hashOf(kind, r.body) };   // your version (or your deletion) goes up from this revision
        }
        delete st.conflicts[key]; delete st.outbox[key];
        await save(st);
        return summary(st);
      }),
      /* Send a record kept on this device only. One that was, or may have been, deleted in the cloud goes as a new copy. */
      upload: keys => locked(async () => {
        const st = await load();
        for (const key of Array.isArray(keys) ? keys : [keys]){
          const why = st.localOnly[key]; if (!why) continue;
          const [kind, id] = split(key), A = adapters[kind];
          if (why === 'unconfirmed_upload' && !A.empty){ st.journal = { kind, id, newId: A.newId(), then: 'forget', remote: null }; await save(st); await runJournal(st); }
          else { delete st.localOnly[key]; if (st.refused) delete st.refused[key]; }
          st.status = 'pending';   // on its way, not there yet
        }
        await save(st);   // once for all of them: thousands of records take one write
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
      newId: () => L.newId(),
      gone: async id => !(await store.get(owner, id)),
      list: async () => (await store.list(owner)).map(b => ({ id: b.id, body: b, rev: b.rev })),
      get,
      put: (id, body, expectRev) => store.applySynced(owner, body, { expectRev }),
      remove: (id, rev) => store.remove(owner, id, rev),
      // safe to repeat with the same new id
      copy: async (id, newId) => {
        if (newId && await get(newId)) return newId;
        const cur = await get(id); if (!cur) return null;
        const c = L.clone(cur.body, { name: (cur.body.name + ' (this device)').slice(0, 80) });
        c.archivedAt = cur.body.archivedAt;
        if (newId) c.id = newId;
        return (await store.save(owner, c)).id;
      },
      content: body => { const b = L.normalize(body); delete b.rev; delete b.updatedAt; return b; },
      // exact copies named by versions waiting in a conflict stay protected (read by Loadouts.protectedSet)
      // addOnly: add to what is held (before a state write); otherwise hold exactly these (after it)
      hold: async (bodies, addOnly) => {
        let ids = [...new Set(bodies.flatMap(b => { try { return L.exactIds(L.normalize(b)); } catch { return []; } }))];
        let v; try { v = JSON.parse(storage.getItem('loCloudHold') || 'null'); } catch { v = null; }
        if (!v || v.v !== 1 || !v.owners) v = { v: 1, owners: {} };
        if (addOnly){ if (!ids.length) return; ids = [...new Set([...(v.owners[owner] || []), ...ids])]; }
        if (ids.length) v.owners[owner] = ids; else if (!v.owners[owner]) return; else delete v.owners[owner];
        storage.setItem('loCloudHold', JSON.stringify(v));
      }
    };
  }

  /* The state store: IndexedDB with an atomic update (one transaction reads and writes). */
  function idbKv(openDb){
    const run = (mode, fn) => openDb().then(db => new Promise((res, rej) => {
      const t = db.transaction('kv', mode), out = { v: undefined };
      fn(t.objectStore('kv'), out);
      t.oncomplete = () => res(out.v); t.onerror = () => rej(t.error || new Error('Browser storage error')); t.onabort = () => rej(t.error || new Error('Browser storage write was aborted'));
    }));
    return {
      get: k => run('readonly', (s, out) => { const q = s.get(k); q.onsuccess = () => out.v = q.result; }),
      set: (k, v) => run('readwrite', s => { s.put(v, k); }),
      update: (k, fn) => run('readwrite', (s, out) => { const q = s.get(k); q.onsuccess = () => { const cur = q.result === undefined ? null : q.result, next = fn(cur); out.v = next; if (next === null){ if (cur !== null) s.delete(k); } else if (next !== cur) s.put(next, k); }; })
    };
  }

  root.CloudSync = { createSync, buildAdapter, idbKv, canon, KV, LEASE_TTL };
  if (typeof module === 'object' && module.exports) module.exports = root.CloudSync;
})(typeof window !== 'undefined' ? window : globalThis);
