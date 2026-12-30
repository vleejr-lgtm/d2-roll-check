// A database restore goes back in time. This shows what that would bring back, and that worker/app/ops/post-restore.sql
// (docs/disaster-recovery.md) closes it. The "restore" copies every table out and back into the local D1: it stands in
// for D1 Time Travel, which only exists in a real account. Nothing leaves this machine.
import fs from 'node:fs';
import { world, suite, splitSql, ORIGIN } from './harness.mjs';
import { accessToken } from '../../worker/app/src/grants.js';
const { ok, done } = suite();
const W = await world(), B = W.B;
const SQL = splitSql(fs.readFileSync(new URL('../../worker/app/ops/post-restore.sql', import.meta.url), 'utf8'));
const TABLES = ['grants', 'sessions', 'oauth_states', 'game_changes', 'action_ops', 'sync_owners', 'records', 'retired', 'sync_ops', 'limits', 'events', 'admin_reviews', 'admin_wa_users', 'admin_wa_credentials', 'admin_wa_challenges', 'admin_wa_codes_used', 'admin_wa_restores'];
const copy = async () => Object.fromEntries(await Promise.all(TABLES.map(async t => [t, (await W.db.prepare('SELECT * FROM ' + t).all()).results])));
async function restore(shot){
  await W.resetTables();
  for (const [t, rows] of Object.entries(shot)) for (const r of rows){
    const k = Object.keys(r);
    await W.db.prepare('INSERT INTO ' + t + ' (' + k.join() + ') VALUES (' + k.map((_, i) => '?' + (i + 1)).join() + ')').bind(...k.map(x => r[x])).run();
  }
}
const apply = () => W.db.batch(SQL.map(s => W.db.prepare(s)));
const NOTE = '6917529000000000801';
const push = (b, st, opId, o) => b.post('/api/sync/push', { owner: b.owner, epoch: st.epoch, cursor: st.head, ops: [Object.assign({ opId, kind: 'note', id: NOTE, baseRev: 0, deleted: false, body: { note: 'kept' } }, o)] });

// history: signed in, changes allowed, one note in the cloud. The copy is taken here.
W.env.WRITES_ENABLED = 'true';   // a deployment that sends changes, its global switch open (W.reset)
await W.reset(); B.sentRefresh.length = 0;
const a = await W.signIn('100', { trusted: true });
await a.post('/api/settings/game-changes', { owner: a.owner, on: true });
const st0 = (await a.get('/api/sync/state')).json;
await push(a, st0, 'op-restore-test-0000001', {});
W.advance(B.expiresIn * 1000 - 2 * 60e3);              // the next read refreshes
const cookie = Object.assign({}, a.jar), shot = await copy(), at = W.offset;
// afterwards: the token is refreshed (the copied one is now spent), changes are turned off, the note is deleted, sign out
await a.load(); await a.profile();
await a.post('/api/settings/game-changes', { owner: a.owner, on: false });
const st1 = (await a.get('/api/sync/state')).json;
await push(a, st1, 'op-restore-test-0000002', { baseRev: 1, deleted: true, body: undefined });
await a.post('/api/auth/logout');
const sent = B.sentRefresh.length;
ok(sent === 1 && (await W.count('sessions')) === 0 && (await W.count('records', 'deleted = 1')) === 1, 'after the copy: one refresh, signed out, note deleted', [sent]);

console.log('1. a restore alone brings old authority back');
{
  await restore(shot); W.offset = at; Object.assign(a.jar, cookie);
  const s = await a.load();
  ok(s.signedIn === true, 'the signed out session works again');
  ok((await a.get('/api/settings/game-changes')).json.on === true, 'Allow In-Game Changes is on again');
  await a.profile();
  ok(B.sentRefresh.length === sent + 1 && B.sentRefresh[sent] === B.sentRefresh[sent - 1], 'the spent refresh token is sent to Bungie again', B.sentRefresh.length);
}

console.log('2. with the post-restore script');
{
  await restore(shot); await apply(); W.offset = at; Object.assign(a.jar, cookie); const calls = B.tokenCalls();
  ok((await a.get('/api/session')).json.signedIn === false, 'no old session works');
  const g = await W.grant('100');
  ok(g.status === 'reauth_required' && g.reason === 'restored' && g.access_enc === null && g.refresh_enc === null, 'every grant needs a new sign-in and holds no token', g);
  const e = await accessToken(W.app.deps, W.env, '100').then(() => null, x => x);
  ok(e && e.code === 'reauth_required' && B.tokenCalls() === calls, 'nothing is sent to Bungie with a restored token');
  ok((await W.count('game_changes', "owner = '*' AND allow <> 0")) === 0, 'the global write switch is off: nothing can be sent until the owner opens it again');
  ok((await W.count('game_changes', 'allow = 1')) === 0 && (await W.count('oauth_states')) === 0 && (await W.count('limits')) === 0, 'in-game changes off; pending sign-ins and counters cleared');
  const owner = shot.sync_owners[0];
  const now = await W.db.prepare('SELECT * FROM sync_owners').first();
  ok(now.epoch !== owner.epoch && now.seq === owner.seq, 'a new epoch for the account; its data is untouched');
  await a.signIn('100');
  const gc = (await a.get('/api/settings/game-changes')).json;
  ok(gc.on === false && gc.writesEnabled === false, 'still off after signing in again, and the deployment shows as closed', gc);
  const stale = await push(a, { epoch: owner.epoch, head: owner.seq }, 'op-restore-test-0000003', { baseRev: 1 });
  ok(stale.status === 409 && stale.json.error === 'epoch_changed', 'a device that knew the old data cannot push to it', stale.json);
  // the known limit the recovery procedure has to cover by hand
  const back = await W.db.prepare("SELECT deleted FROM records WHERE kind = 'note'").first();
  ok(back.deleted === 0, 'known limit: a record deleted after the restore point is live again and must be re-deleted');
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
