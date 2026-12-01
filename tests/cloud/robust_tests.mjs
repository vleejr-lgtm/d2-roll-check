// Sync under stress: several tabs with and without Web Locks, an account switch in the middle of a run, a tab dying at
// any single operation, and protection of saved builds' exact copies at every one of those moments.
import { world, suite } from './harness.mjs';
import { devices, L, CS } from './devices.mjs';
const { ok, done } = suite();
const W = await world();
const { device, serverBuilds, live, fresh } = devices(W);
const ID = n => '6917529000000009' + String(n).padStart(3, '0');
const exact = builds => builds.flatMap(b => L.exactIds(b));

console.log('1. tabs without Web Locks: one lease, one writer');
{
  await fresh(); const a = await device(); await a.add('One', ID(1)); await a.enableAll();
  for (let i = 0; i < 6; i++) await a.add('Tab build ' + i, ID(10 + i));
  const tabs = [a.sync, a.tab(), a.tab(), a.tab()];
  const before = a.pushes.length;
  const rs = await Promise.all(tabs.map(t => t.sync()));
  const sent = a.pushes.slice(before).flatMap(p => p.ops.map(o => o.id));
  ok(rs.every(r => r.status === 'synced') && new Set(sent).size === sent.length && sent.length === 6, 'four tabs at once: they take turns, each change sent once', [rs.map(r => r.status), sent.length]);
  ok((await live()).length === 7 && !a.kvMap.has(CS.KV(a.owner) + ':lease'), 'converged, lease released');
}
{
  await fresh(); const a = await device(); await a.enableAll(); await a.add('Slow', ID(2));
  let release, reached; const held = new Promise(r => release = r), at = new Promise(r => reached = r);
  a.beforePush = async () => { reached(); await held; };
  const slow = a.sync.sync(); await at;
  const other = a.tab();
  const t0 = W.now(); let waited = other.sync(); await new Promise(r => setTimeout(r, 400));
  ok(a.pushes.length === 0, 'while one tab holds the lease, the other waits');
  W.advance(CS.LEASE_TTL + 1000);                                  // the first tab is frozen past its lease
  const o = await waited;
  const gen = (await a.state()).gen;
  release(); const s = await slow;
  ok(o.status === 'synced' && (await live()).join() === 'Slow', 'after the lease expires another tab takes over', o.status);
  ok(s.status === 'busy' && (await a.state()).gen === gen && (await a.state()).status === 'synced' && (await serverBuilds()).length === 1, 'the overtaken tab writes nothing more, and its late send changes nothing (same operation)', [s.status, s.error]);
}
{
  await fresh(); const a = await device(); await a.add('X', ID(3));
  const noUpdate = CS.createSync({ owner: a.owner, api: a.api, kv: { get: a.kv.get, set: a.kv.set }, now: W.now, lock: null, adapters: { build: CS.buildAdapter({ loadouts: L, store: a.store, owner: a.owner, storage: a.storage }) } });
  const r = await noUpdate.sync();
  ok(r.status === 'error' && /coordinate tabs/.test(r.error) && !a.pushes.length, 'storage that cannot coordinate tabs: sync refuses to run', r);
}
{
  await fresh(); const a = await device(); let inside = 0, most = 0, queue = Promise.resolve();
  const lock = fn => { const run = queue.then(async () => { inside++; most = Math.max(most, inside); try { return await fn(); } finally { inside--; } }); queue = run.catch(() => {}); return run; };
  await a.enableAll(); await a.add('L', ID(4));
  await Promise.all([a.tab({ lock }).sync(), a.tab({ lock }).sync(), a.tab({ lock }).sync()]);
  ok(most === 1 && (await live()).join() === 'L' && !a.kvMap.has(CS.KV(a.owner) + ':lease'), 'with a Web Lock the runs are serialized and no lease is used', most);
}
{
  // the saved build store itself, without a Web Lock: a competing write is detected, not silently replaced
  await fresh(); const a = await device();
  const results = await Promise.allSettled([a.add('P', ID(5)), a.add('Q', ID(6)), a.add('R', ID(7))]);
  const saved = results.filter(r => r.status === 'fulfilled').length;
  ok(saved >= 1 && (await a.list()).length === saved && results.filter(r => r.status === 'rejected').every(r => /changed in another tab/.test(r.reason.message)), 'three saves at once with no lock: each is kept or clearly refused', results.map(r => r.status));
  ok([ID(5), ID(6), ID(7)].every((id, i) => results[i].status !== 'fulfilled' || a.protects(id)), 'every saved build protects its copy');
}

console.log('2. the account changes during a run');
const signInAs = async (d, bnet) => { await d.br.signIn(bnet); };
for (const [when, hook] of [
  ['before the first read', (a, flip) => { a.afterCall = async p => { if (p.startsWith('/api/session')){ a.afterCall = null; await flip(); } }; }],
  ['between the pull and applying it', (a, flip) => { a.afterCall = async p => { if (p.startsWith('/api/sync/pull')){ a.afterCall = null; await flip(); } }; }],
  ['just before the send', (a, flip) => { a.beforePush = flip; }]]){
  for (const how of ['the page notices', 'only the server knows']){
    await fresh(); const a = await device(), b = await device();
    await a.add('A base', ID(20)); await a.enableAll(); await b.enableAll(); await b.add('From B', ID(21)); await b.sync.sync();
    await a.add('A local', ID(22));
    let alive = true;
    const engine = a.tab({ alive: () => alive, api: a.api });
    hook(a, async () => { await signInAs(a, '101'); if (how === 'the page notices') alive = false; });
    const r = await engine.sync();
    const other = (await W.db.prepare("SELECT COUNT(*) AS n FROM records WHERE owner LIKE '101:%'").first()).n;
    const mine = await a.names();
    ok(['reconnect', 'pending'].includes(r.status), 'account switch ' + when + ' (' + how + '): the run stops', [r.status, r.error]);
    ok(other === 0 && mine.every(n => ['A base', 'A local', 'From B'].includes(n)) && (how !== 'the page notices' || when !== 'between the pull and applying it' || !mine.includes('From B')), 'nothing of one account reaches the other, and nothing is applied after the page knows', [other, mine]);
    await a.br.signIn('100'); alive = true; const again = await a.sync.sync();
    ok(again.status === 'synced' && (await live()).join() === 'A base,A local,From B' && (await a.names()).join() === 'A base,A local,From B', 'back on the same account it finishes', [again.status, await live()]);
  }
}

console.log('3. the tab dies at any single operation');
/* One scenario with every kind of work: new, edited and deleted builds on both sides, an edit conflict settled with
   Keep both, and a deletion conflict settled with Keep this device. Run it once to count device B's operations, then once
   for each of them with the tab dying there, restart, and finish. */
async function scenario(crashAt){
  await fresh(); const a = await device(), b = await device();
  const x = await a.add('X', ID(101)), y = await a.add('Y', ID(102)), g = await a.add('G', ID(103));
  await a.enableAll(); await b.enableAll();
  await a.edit(x.id, t => { t.name = 'X desktop'; t.items.push({ slot: 'arms', hash: 31, id: ID(104), res: 'exact' }); });
  await a.store.remove(a.owner, y.id); await a.store.remove(a.owner, g.id); await a.add('Z', ID(105)); await a.sync.sync();
  await b.edit(x.id, t => { t.name = 'X phone'; t.items = [{ slot: 'helmet', hash: 30, id: ID(106), res: 'exact' }]; });
  await b.edit(g.id, t => { t.name = 'G kept'; });
  await b.add('W', ID(107));
  let n = 0, died = false, atDeath = null;
  b.crash = label => { if (died) throw new Error('dead'); if (++n === crashAt){ died = true; atDeath = label; throw new Error('tab died at ' + label); } };
  const run = async () => {
    await b.sync.sync();
    const s = await b.sync.status();
    for (const c of s.conflicts) await b.sync.resolve(c.key, c.reason === 'changed' ? 'keepBoth' : 'keepLocal').catch(e => { if (!/already settled/.test(e.message)) throw e; });
    await b.sync.sync();
  };
  try { await run(); } catch (e){ if (!died) throw e; }
  // the moment after the crash: every copy a build on this device names is still protected
  b.crash = null;
  // ...and so is every copy named by a version waiting in a recorded conflict or an unfinished step
  const st = await b.state() || { conflicts: {} };
  const waiting = exact([...Object.values(st.conflicts || {}), st.journal].filter(c => c && c.remote && c.remote.body).map(c => L.normalize(c.remote.body)));
  const unprotected = died ? [...exact(await b.list()), ...waiting].filter(id => !b.protects(id)) : [];
  // a new tab, after any lease has expired
  W.advance(CS.LEASE_TTL + 1000);
  b.sync = b.tab({ api: b.api });
  await b.store.reconcile(b.owner);
  for (let i = 0; i < 3; i++) await run();
  await a.sync.sync(); await b.sync.sync();
  const server = (await live()), na = await a.names(), nb = await b.names();
  const lost = ['X desktop', 'X phone (this device)', 'G kept (this device)', 'Z', 'W'].filter(name => !server.includes(name));
  const status = await b.sync.status();
  const heldLeft = JSON.parse(b.ls.loCloudHold || '{"owners":{}}').owners[b.owner] || [];
  return { n, atDeath, died, unprotected, server, na, nb, lost, status, heldLeft, protectedAll: exact(await b.list()).every(id => b.protects(id)) && exact(await a.list()).every(id => a.protects(id)) };
}
{
  const clean = await scenario(0);
  const expected = 'G kept (this device),W,X desktop,X phone (this device),Z';
  ok(clean.server.join() === expected && clean.na.join() === expected && clean.nb.join() === expected && clean.status.status === 'synced', 'without a crash: both devices and the cloud agree', clean);
  const total = clean.n, bad = [];
  let crashes = 0;
  for (let k = 1; k <= total; k++){
    const r = await scenario(k);
    if (!r.died) continue;
    crashes++;
    const dup = r.server.length !== new Set(r.server).size;
    // a build removed by the user stays removed, nothing is lost or doubled, both devices agree, nothing stays unprotected
    if (r.unprotected.length || r.lost.length || dup || r.server.includes('Y') || r.server.join() !== r.na.join() || r.server.join() !== r.nb.join() || r.status.status !== 'synced' || !r.protectedAll || r.heldLeft.length)
      bad.push({ k, at: r.atDeath, server: r.server, nb: r.nb, status: r.status.status, unprotected: r.unprotected, lost: r.lost, held: r.heldLeft });
  }
  ok(crashes > 80 && !bad.length, 'a crash at each of ' + crashes + ' operations: recovered, nothing lost, doubled or resurrected, protection kept throughout', bad.slice(0, 4));
}

console.log('4. a record that cannot be read is not a deletion');
{
  await fresh(); const a = await device(); await a.add('Keep me', ID(200)); await a.enableAll();
  const real = CS.buildAdapter({ loadouts: L, store: a.store, owner: a.owner, storage: a.storage });
  const partial = CS.createSync({ owner: a.owner, api: a.api, kv: a.kv, now: W.now, lock: null, adapters: { build: Object.assign({}, real, { list: async () => [] }) } });
  const n = a.pushes.length, r = await partial.sync();
  ok(a.pushes.length === n && (await live()).join() === 'Keep me' && r.pending === 0, 'an adapter that lists nothing but says the record still exists: nothing is deleted', r);
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
