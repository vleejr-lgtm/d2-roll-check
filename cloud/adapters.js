/* Sync adapters (window.CloudAdapters, 05I) for the records whose ids already exist: an item's tags and note (keyed by
   the exact copy's instance id), per account preferences, and saved searches kept from an import. Saved builds use
   CloudSync.buildAdapter.

   These records are never deleted, only emptied: their id is the item itself, and a deleted id can never come back.

   Tags and notes are stored in this browser for every account together. Only the ids of copies the signed-in account
   owns (from its own read, ownership below) are listed, so another account's annotations are never uploaded. A copy
   that is no longer listed (dismantled, or not read yet) is left alone in the cloud: nothing is inferred from it. */
(function(root){
  'use strict';
  const OWNED = owner => 'cloudOwned:' + owner, ARCHIVE = owner => 'd2rcArchive:' + owner;
  const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  const stable = v => root.CloudSync.canon(v);

  /* The exact copies this account holds, learned from its own profile reads. A read with every inventory part replaces
     the set; a partial one only adds. */
  function ownership(o){
    const key = OWNED(o.owner);
    return {
      async ids(){ const r = await o.kv.get(key); return r && r.owner === o.owner ? new Set(r.ids) : new Set(); },
      // false: this browser has not read all of the account's gear yet (an entry from an earlier version does not say, and counts as read)
      async known(){ const r = await o.kv.get(key); return !!(r && r.owner === o.owner && r.whole !== false); },
      async note(profile){
        if (!profile) return false;
        const lists = [];
        const vault = profile.profileInventory && profile.profileInventory.data, inv = profile.characterInventories && profile.characterInventories.data, eq = profile.characterEquipment && profile.characterEquipment.data;
        if (vault) lists.push(vault.items);
        for (const set of [inv, eq]) if (set) for (const c of Object.values(set)) lists.push(c.items);
        const ids = lists.flatMap(l => (l || []).map(i => i.itemInstanceId)).filter(Boolean).map(String);
        if (!ids.length) return false;
        const whole = !!(vault && inv && eq);
        await o.kv.update(key, cur => ({ owner: o.owner, at: Date.now(), whole: whole || !!(cur && cur.owner === o.owner && cur.whole !== false), ids: [...new Set([...(!whole && cur && cur.owner === o.owner ? cur.ids : []), ...ids])] }));
        return true;
      }
    };
  }

  // shared shape of the "natural id" adapters: get() always answers (absent = empty), nothing is ever removed
  function natural(o){
    const emptyText = stable(o.empty());
    const get = async id => { const v = await o.read(id); const body = v === undefined ? o.empty() : v; return { id, body, rev: stable(body), absent: v === undefined || stable(v) === emptyText }; };
    return {
      empty: o.empty,
      content: o.content || (b => b),
      merge: o.merge,
      get,
      // `all`: every body at once. Reading the whole map again for each of thousands of ids made one look take a second
      list: async () => { const out = [], all = o.all ? await o.all() : null; for (const id of all ? all.keys() : await o.ids()){ const x = all ? { id, body: all.get(id), rev: stable(all.get(id)), absent: false } : await get(id); if (x.rev !== emptyText) out.push(x); } return out; },
      put: async (id, body, expectRev) => {
        const cur = await get(id);
        if (expectRev != null && cur.rev !== expectRev) throw new Error('That changed on this device while syncing');
        await o.write(id, stable(body) === emptyText ? undefined : clone(body));
      },
      // empty here, so the cloud copy should be emptied too (tags and notes also require the copy to be owned)
      gone: async id => (await get(id)).absent
    };
  }
  const owned = (o, o2) => {
    const check = () => { if ((o.storage.getItem('acctOwner') || '') !== o.owner) throw new Error('The signed-in account changed'); };
    const map = () => { check(); try { const v = JSON.parse(o.storage.getItem(o2.key) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { throw new Error('The saved ' + o2.key + ' cannot be read'); } };
    return natural({
      empty: o2.empty, content: o2.content, merge: o2.merge,
      ids: async () => { const mine = await o.ownership.ids(), m = map(); return Object.keys(m).filter(id => mine.has(id) && /^\d{1,20}$/.test(id)); },
      all: async () => { const mine = await o.ownership.ids(), m = map(); return new Map(Object.keys(m).filter(id => mine.has(id) && /^\d{1,20}$/.test(id)).map(id => [id, o2.toBody(m[id])])); },
      read: async id => { const v = map()[id]; return v === undefined ? undefined : o2.toBody(v); },
      write: async (id, body) => { const m = map(); if (body === undefined) delete m[id]; else m[id] = o2.fromBody(body); o.storage.setItem(o2.key, JSON.stringify(m)); }
    });
  };
  const gone = (a, o, key) => Object.assign(a, { gone: async id => (await o.ownership.ids()).has(id) && (await a.get(id)).absent,
    // ids written here that nobody can place yet, because this browser has not read the account's gear
    unread: async () => { if (await o.ownership.known()) return []; try { return Object.keys(JSON.parse(o.storage.getItem(key) || '{}')).filter(id => /^\d{1,20}$/.test(id)); } catch { return []; } } });

  const tagList = v => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : []).map(t => String(t).slice(0, 40)).slice(0, 12);
  function tags(o){
    return gone(owned(o, { key: 'tags', empty: () => ({ tags: [] }), toBody: v => ({ tags: tagList(v) }), fromBody: b => tagList(b.tags),
      merge: (a, b) => ({ tags: [...new Set([...a.tags, ...b.tags])].slice(0, 12) }) }), o, 'tags');
  }
  function notes(o){
    return gone(owned(o, { key: 'notes', empty: () => ({ note: '' }), toBody: v => ({ note: String(v || '').slice(0, 2000) }), fromBody: b => String(b.note || '').slice(0, 2000),
      merge: (a, b) => ({ note: a.note === b.note ? a.note : [a.note, b.note].filter(Boolean).join('\n---\n').slice(0, 2000) }) }), o, 'notes');
  }

  /* Preferences of this account: rollPrefs (favourite, protect, your call, activities) and the optimizer settings.
     Switches that allow in-game changes are never synced. */
  function settings(o){
    const check = () => { if ((o.storage.getItem('acctOwner') || '') !== o.owner) throw new Error('The signed-in account changed'); };
    const parse = k => { const t = o.storage.getItem(k); if (!t) return undefined; try { return JSON.parse(t); } catch { throw new Error('The saved ' + k + ' cannot be read'); } };
    const READ = {
      rollPrefs: () => parse('rollPrefs'),
      optSettings: () => { const v = parse('optSettings'); return v && v.v === 1 && v.owners ? v.owners[o.owner] : undefined; }
    };
    const WRITE = {
      rollPrefs: v => { if (v === undefined) o.storage.removeItem('rollPrefs'); else o.storage.setItem('rollPrefs', JSON.stringify(v)); },
      optSettings: v => { const all = parse('optSettings') || { v: 1, owners: {} }; if (v === undefined) delete all.owners[o.owner]; else all.owners[o.owner] = v; o.storage.setItem('optSettings', JSON.stringify(all)); }
    };
    const union = (a, b) => Object.assign({}, b || {}, a || {});
    return natural({
      empty: () => ({ value: null }),
      // keeping both never drops a protection or a favourite from either side
      merge: (a, b) => {
        if (!a.value) return b; if (!b.value) return a;
        const x = a.value, y = b.value;
        if (x.fav || x.protect || y.fav || y.protect) return { value: Object.assign({}, y, x, { fav: union(x.fav, y.fav), protect: union(x.protect, y.protect), override: union(x.override, y.override) }) };
        return { value: Object.assign({}, y, x) };
      },
      ids: async () => { check(); return Object.keys(READ); },
      read: async id => { check(); const v = READ[id] ? READ[id]() : undefined; return v === undefined || v === null ? undefined : { value: v }; },
      write: async (id, body) => { check(); if (WRITE[id]) WRITE[id](body === undefined ? undefined : body.value); }
    });
  }
  // saved searches kept from an import (migration center): synced only when you opt in
  function searches(o){
    const read = async () => { const r = await o.kv.get(ARCHIVE(o.owner)); return (r && r.owner === o.owner && r.searches) || {}; };
    return natural({
      empty: () => ({ q: '' }),
      ids: async () => Object.keys(await read()),
      read: async id => { const v = (await read())[id]; return v ? { q: String(v.q || '').slice(0, 500) } : undefined; },
      write: async (id, body) => { await o.kv.update(ARCHIVE(o.owner), cur => { const r = cur && cur.owner === o.owner ? cur : { owner: o.owner, searches: {} }; const s = Object.assign({}, r.searches); if (body === undefined) delete s[id]; else s[id] = Object.assign({}, s[id], { q: body.q }); return Object.assign({}, r, { searches: s }); }); }
    });
  }

  root.CloudAdapters = { ownership, tags, notes, settings, searches, OWNED, ARCHIVE };
  if (typeof module === 'object' && module.exports) module.exports = root.CloudAdapters;
})(typeof window !== 'undefined' ? window : globalThis);
