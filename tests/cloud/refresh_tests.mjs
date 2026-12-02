// The coordinated token refresh: concurrency, crashes at each step, expired leases, stale writers, ambiguous answers,
// storage failures, and a randomized run. The invariant throughout: a refresh token is sent to Bungie at most once.
import { world, suite, gate } from './harness.mjs';
import { LEASE, MAX_WAIT } from '../../worker/app/src/grants.js';
const { ok, done } = suite();
const W = await world();
const { B } = W;
const once = () => new Set(B.sentRefresh).size === B.sentRefresh.length;
// sign in, then move time so the access token has `leftMs` to live
async function setup(leftMs){
  await W.reset(); B.sentRefresh.length = 0; B.calls.length = 0; B.next = {}; W.hooks = {};
  const a = await W.signIn('100', { trusted: true });
  W.advance(B.expiresIn * 1000 - leftMs);
  return a;
}
const crash = () => { throw new Error('simulated crash'); };
const reauth = r => r.status === 401 && r.json && r.json.error === 'reauth_required';

console.log('1. one refresh for many requests');
{
  const a = await setup(2 * 60e3); B.delay = 30;
  const rs = await Promise.all(Array.from({ length: 25 }, () => a.profile()));
  ok(B.tokenCalls() === 1 && rs.every(r => r.status === 200), '25 concurrent reads with an expiring token: one refresh, all served', [B.tokenCalls(), rs.map(r => r.status)]);
  const b = await setup(-1000);
  const rs2 = await Promise.all(Array.from({ length: 25 }, () => b.profile()));
  ok(B.tokenCalls() === 1 && rs2.every(r => r.status === 200), '25 concurrent reads with an expired token: they wait for the one refresh', [B.tokenCalls(), rs2.map(r => r.status)]);
  B.delay = 0;
  const g = await W.grant('100');
  ok(g.version === 2 && !g.lease_id && g.sent_at === null && g.status === 'active', 'stored once, atomically, version 2, lease released', g);
  W.advance(56 * 60e3); await b.load();
  ok((await b.profile()).status === 200 && B.tokenCalls() === 2 && once(), 'the next refresh uses the rotated token');
  const c = await setup(20 * 60e3); await c.profile(); await c.load(); await c.get('/api/sessions');
  ok(B.tokenCalls() === 0, 'no refresh while the token is good, and none for session or device calls');
}

console.log('2. two devices share the grant');
{
  const a = await setup(60 * 60e3), b = await W.signIn('100'); W.advance(58 * 60e3); B.calls.length = 0; B.delay = 30;
  const rs = await Promise.all([...Array(8)].flatMap(() => [a.profile(), b.profile()]));
  B.delay = 0;
  ok(B.tokenCalls() === 1 && rs.every(r => r.status === 200) && once(), 'both devices at once: one refresh');
}

console.log('3. crashes and expired leases');
{
  const a = await setup(-1000);
  W.hooks.leased = [crash];
  ok((await a.profile()).status === 500 && B.tokenCalls() === 0, 'a holder that dies after taking the lease sent nothing');
  const g = await W.grant('100'); ok(g.lease_id && g.sent_at === null, 'its lease is left behind, unsent');
  W.advance(LEASE + 1000);
  ok((await a.profile()).status === 200 && B.tokenCalls() === 1 && once(), 'after the lease expires another request takes over and refreshes');
}
for (const [step, calls, label] of [['sent', 0, 'after marking the token as sent'], ['answered', 1, 'after Bungie answered, before storing']]){
  const a = await setup(-1000);
  W.hooks[step] = [crash];
  ok((await a.profile()).status === 500, 'holder dies ' + label);
  W.advance(LEASE + 1000);
  const r = await a.profile(), r2 = await a.profile();
  ok(reauth(r) && reauth(r2) && B.tokenCalls() === calls && once(), 'expired lease with an unknown outcome: sign in again, the token is not sent again', [r.json, B.tokenCalls()]);
  const g = await W.grant('100');
  ok(g.status === 'reauth_required' && g.reason === 'refresh_outcome_unknown' && g.access_enc === null && g.refresh_enc === null, 'old tokens are discarded, never used as a fallback');
  ok((await a.load()).provider === 'reauth_required' && (await a.get('/api/sync/state')).status === 200, 'the app session survives: cloud sync still works, Bungie needs a new sign-in');
  await a.signIn('100');
  ok((await a.profile()).status === 200, 'signing in again recovers');
}
{
  // while a live lease is held, a request with a still usable token does not wait and does not take over
  const a = await setup(70e3); const hold = gate(); W.hooks.sent = [hold.wait];
  const first = a.profile(); await hold.reached;
  const second = await a.profile();
  ok(second.status === 200 && B.tokenCalls() === 0, 'another request uses the current token while the refresh runs');
  W.advance(15e3);   // under a minute left on the token, the lease still has about 15 s
  const t0 = Date.now(), busy = await a.profile();
  ok(busy.status === 503 && busy.json.error === 'refresh_busy' && busy.headers.get('Retry-After') && Date.now() - t0 >= MAX_WAIT - 1000 && B.tokenCalls() === 0, 'token about to run out and the lease still live: waits, then asks to retry', [busy.status, busy.json]);
  hold.open(); ok((await first).status === 200 && B.tokenCalls() === 1, 'the holder finishes normally');
}

console.log('4. ambiguous answers are never replayed');
for (const how of ['timeout', 'network', 'http500', 'html']){
  const a = await setup(-1000); B.queue('refresh', how);
  const rs = [await a.profile(), await a.profile()]; W.advance(LEASE + 1000); rs.push(await a.profile());
  ok(rs.every(reauth) && B.tokenCalls() === 1 && once() && (await W.grant('100')).reason === 'refresh_outcome_unknown', how + ': one attempt, then sign in again', rs.map(r => r.json));
  ok((await W.count('sessions')) === 1, how + ': sessions are kept (nothing says the authorization was revoked)');
}
{
  const a = await setup(3 * 60e3); B.queue('refresh', 'timeout');
  ok(reauth(await a.profile()) && reauth(await a.profile()) && B.tokenCalls() === 1, 'even with a minutes-old access token left, an unknown outcome does not fall back to it');
}
{
  const a = await setup(-1000), b = await W.signIn('100'); W.advance(3600e3 + 1000); B.calls.length = 0; B.queue('refresh', 'invalid_grant');
  const r = await a.profile();
  ok(reauth(r) || r.status === 401, 'invalid_grant: sign in again', r.json);
  ok((await W.count('sessions')) === 0 && (await b.profile()).status === 401, 'invalid_grant ends every session of the account (revoked or expired at Bungie)');
  ok((await W.grant('100')).reason === 'invalid_grant' && B.tokenCalls() === 1, 'recorded, one attempt');
}
{
  const a = await setup(-1000); B.queue('refresh', 'invalid_client');
  const r = await a.profile(), g = await W.grant('100');
  ok(r.status === 503 && r.json.error === 'signin_unavailable' && g.status === 'active' && !g.lease_id && g.sent_at === null, 'our client credentials refused: nothing is thrown away, the lease is released', [r.json, g.status]);
  ok((await a.profile()).status === 200 && B.tokenCalls() === 2, 'once the configuration is fixed the same token works');
}
{
  const a = await setup(-1000); B.queue('refresh', 'norefresh');
  ok((await a.profile()).status === 200, 'an answer without a new refresh token still gives an access token');
  W.advance(3600e3); await a.load();
  ok(reauth(await a.profile()) && B.tokenCalls() === 1 && once(), 'the spent refresh token is not kept or reused');
}
{
  const a = await setup(-1000);
  B.queue('refresh', () => { for (const [k] of B.refresh) B.refresh.set(k, '999'); });   // the answer names another account
  ok((await a.profile()).status === 401 && (await W.grant('100')).reason === 'identity_mismatch' && (await W.count('sessions')) === 0, 'a refresh answering for a different account is rejected and ends the sessions');
}

console.log('5. stale writers');
{
  const a = await setup(-1000); const hold = gate(); W.hooks.answered = [hold.wait];
  const slow = a.profile(); await hold.reached;
  W.advance(LEASE + 1000);
  ok(reauth(await a.profile()), 'a second request after the lease expired: unknown outcome');
  hold.open(); const r = await slow;
  const g = await W.grant('100');
  ok(g.status === 'reauth_required' && g.version === 1 && g.access_enc === null && reauth(r), 'the late answer of the old holder is dropped, it cannot revive the grant', [g.status, g.version, r.status]);
}
for (const outcome of ['success', 'timeout', 'invalid_grant']){
  const a = await setup(-1000); const hold = gate();
  if (outcome === 'success') W.hooks.answered = [hold.wait];
  else { B.queue('refresh', async () => { await hold.wait(); if (outcome === 'timeout') throw new DOMException('t', 'TimeoutError'); B.refresh.clear(); }); }
  const slow = a.profile(); await hold.reached;
  const other = await W.signIn('100'); const fresh = await W.grant('100');
  hold.open(); await slow;
  const g = await W.grant('100');
  ok(g.status === 'active' && g.grant_id === fresh.grant_id && g.version === 1 && g.access_enc === fresh.access_enc && (await other.profile()).status === 200,
    'a new sign-in during an in-flight refresh (' + outcome + '): the new grant is untouched and its sessions live', [g.status, g.reason, await W.count('sessions')]);
}

console.log('6. storage failures while storing the answer');
{
  const failing = n => { const real = W.db; let left = n; return { prepare: sql => { const st = real.prepare(sql); if (!/^UPDATE grants SET version = /.test(sql)) return st;
        return { bind: (...v) => { const bound = st.bind(...v); return { run: async () => { if (left-- > 0) throw new Error('D1_ERROR: simulated'); return bound.run(); } }; } }; }, batch: s => real.batch(s) }; };
  const a = await setup(-1000);
  W.env.DB = failing(2); const r = await a.profile(); W.env.DB = W.db;
  ok(r.status === 200 && B.tokenCalls() === 1 && (await W.grant('100')).version === 2, 'two failed writes are retried against the database, not the provider');
  const b = await setup(-1000);
  W.env.DB = failing(3); const r2 = await b.profile(); W.env.DB = W.db;
  ok(r2.status === 503 && r2.json.error === 'storage_unavailable', 'a database that stays down: a clear error');
  W.advance(LEASE + 1000);
  ok(reauth(await b.profile()) && B.tokenCalls() === 1 && once(), 'the lost rotation ends in a new sign-in, never a replay');
}

console.log('7. randomized interleavings');
{
  let seed = 20261130; const rnd = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
  await W.reset(); B.sentRefresh.length = 0; B.calls.length = 0; B.next = {}; W.hooks = {};
  let devices = [await W.signIn('100', { trusted: true })], signins = 1, served = 0, refused = 0, bad = [];
  for (let i = 0; i < 120; i++){
    const roll = rnd(10);
    if (roll === 0){ W.hooks[['leased', 'sent', 'answered'][rnd(3)]] = [crash]; }
    else if (roll === 1) B.queue('refresh', ['timeout', 'network', 'http500', 'html'][rnd(4)]);
    else if (roll === 2){ devices.push(await W.signIn('100', { trusted: true })); signins++; if (devices.length > 3) devices.shift(); }
    W.advance([60e3, 20 * 60e3, 50 * 60e3, 61 * 60e3, LEASE + 1000][rnd(5)]);
    B.delay = rnd(3);
    const rs = await Promise.all(Array.from({ length: 1 + rnd(5) }, () => devices[rnd(devices.length)].profile()));
    for (const r of rs){ if (r.status === 200) served++; else if ([401, 500, 503].includes(r.status)) refused++; else bad.push(r.status); }
    const g = await W.grant('100');
    if (!g || g.status === 'reauth_required'){ W.hooks = {}; B.next = {}; devices = [await W.signIn('100', { trusted: true })]; signins++; }
    if (g && g.status === 'active' && g.sent_at !== null && !g.lease_id) bad.push('sent without a lease');
    if (!once()) { bad.push('refresh token replayed at step ' + i); break; }
  }
  B.delay = 0;
  ok(!bad.length && once() && served > 50, '120 random rounds (' + B.sentRefresh.length + ' refreshes, ' + signins + ' sign-ins, ' + served + ' served, ' + refused + ' refused): no token sent twice', bad);
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
