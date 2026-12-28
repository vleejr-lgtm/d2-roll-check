/* The Bungie grant (access + refresh token) and its one coordinated refresh.

   D1 is the only coordinator: no in memory lock, so it holds across isolates, tabs and devices. Rules:

   1. A refresh token leaves at most once. Before the call the holder sets sent_at with a conditional update. While
      sent_at is set, nobody can take the lease for that version again.
   2. A lease that expires with sent_at empty never sent anything: another request may take it over.
      A lease that expires with sent_at set has an unknown outcome: the grant becomes reauth_required.
   3. Every write is conditional on grant_id, version and lease_id. A late answer from a holder that lost the lease, or
      from a grant replaced by a new sign-in, is dropped and can't damage the newer row.
   4. An unknown outcome (timeout, network failure, 5xx, unreadable answer) is reauth_required, never a replay and never
      a fallback to the old tokens. invalid_grant also ends every session of that account. Refused client credentials
      mean the token was not processed: the lease is released and the grant is left as it was. */
import { randomToken, HttpError } from './util.js';
import { seal, open, aadFor } from './vault.js';
import { tokenCall, TOKEN_TIMEOUT } from './bungie.js';
import { audit } from './audit.js';

export const MARGIN = 5 * 60e3;        // refresh when less than this is left
export const MIN_TTL = 60e3;           // an access token with less than this left is not used
export const LEASE = 30e3;             // longer than the token call timeout plus the write
export const WAIT_STEP = 400, MAX_WAIT = 8000, MAX_TURNS = 30;   // D1 Free allows 50 queries per request
if (LEASE <= TOKEN_TIMEOUT + 5000) throw new Error('lease must outlive the token call');

const reauth = () => new HttpError(401, 'reauth_required');
// can this grant still produce an access token, without a new sign-in?
export const grantUsable = (g, now) => !!g && g.status === 'active' && (g.access_exp - now > MIN_TTL || (!!g.refresh_enc && g.refresh_exp > now + MIN_TTL));
export const grantStatement = (db, bnetId) => db.prepare('SELECT * FROM grants WHERE bnet_id = ?1').bind(bnetId);
export const grantRow = (db, bnetId) => grantStatement(db, bnetId).first();

// a completed sign-in replaces whatever grant the account had
export async function saveGrant(deps, env, bnetId, t){
  const now = deps.now(), g = { bnet_id: bnetId, grant_id: randomToken(16), version: 1 };
  const access = await seal(env, t.access, aadFor(g, 'access'));
  const refresh = t.refresh ? await seal(env, t.refresh, aadFor(g, 'refresh')) : null;
  await env.DB.prepare(
    "INSERT INTO grants (bnet_id, grant_id, version, status, access_enc, refresh_enc, access_exp, refresh_exp, lease_id, lease_until, sent_at, reason, updated_at) " +
    "VALUES (?1, ?2, 1, 'active', ?3, ?4, ?5, ?6, NULL, NULL, NULL, NULL, ?7) " +
    "ON CONFLICT (bnet_id) DO UPDATE SET grant_id = excluded.grant_id, version = 1, status = 'active', access_enc = excluded.access_enc, " +
    "refresh_enc = excluded.refresh_enc, access_exp = excluded.access_exp, refresh_exp = excluded.refresh_exp, lease_id = NULL, lease_until = NULL, " +
    "sent_at = NULL, reason = NULL, updated_at = excluded.updated_at")
    .bind(bnetId, g.grant_id, access, refresh, now + t.expiresIn * 1000, t.refresh ? now + t.refreshExpiresIn * 1000 : 0, now).run();
  return { refreshExp: t.refresh ? now + t.refreshExpiresIn * 1000 : now + t.expiresIn * 1000 };
}

// conditional end of a grant: only the row (grant, version, lease) the caller looked at
async function fail(deps, env, g, lease, reason){
  const r = await env.DB.prepare(
    "UPDATE grants SET status = 'reauth_required', reason = ?1, access_enc = NULL, refresh_enc = NULL, lease_id = NULL, lease_until = NULL, sent_at = NULL, updated_at = ?2 " +
    "WHERE bnet_id = ?3 AND grant_id = ?4 AND version = ?5 AND status = 'active' AND lease_id = ?6")
    .bind(reason, deps.now(), g.bnet_id, g.grant_id, g.version, lease).run();
  if (r.meta.changes) await audit(deps, env, 'refresh', g.bnet_id, reason);
  return r.meta.changes === 1;
}

/* A usable access token for this account, refreshing it first when needed. Throws 401 reauth_required, or 503 when
   another request is refreshing and the current token is about to run out.
   `first`: the grant row (null: there is none) the caller read just now together with its own checks. It serves the first
   turn only; every later turn reads the row again, and every write here depends on the row still being the one that was read. */
export async function accessToken(deps, env, bnetId, first){
  if (first && first.bnet_id !== bnetId) throw new Error('the grant row of another account');
  const db = env.DB, start = deps.now();
  for (let turn = 0; turn < MAX_TURNS; turn++){
    const g = turn === 0 && first !== undefined ? first : await grantRow(db, bnetId), now = deps.now();
    if (!g || g.status !== 'active' || !g.access_enc) throw reauth();
    const left = g.access_exp - now;
    const use = () => open(env, g.access_enc, aadFor(g, 'access'));
    if (left > MARGIN) return use();
    if (!g.refresh_enc || g.refresh_exp <= now + MIN_TTL){ if (left > MIN_TTL) return use(); throw reauth(); }
    if (g.lease_id && g.lease_until > now){
      if (left > MIN_TTL) return use();                     // someone is refreshing and this token still works
      if (now - start > MAX_WAIT) throw new HttpError(503, 'refresh_busy', { retryAfter: 2 });
      await deps.sleep(WAIT_STEP); continue;
    }
    if (g.lease_id && g.sent_at != null){ await fail(deps, env, g, g.lease_id, 'refresh_outcome_unknown'); continue; }
    // take the lease: only on the exact row read, and only when nothing was ever sent for this version
    const lease = randomToken(16);
    const took = await db.prepare(
      "UPDATE grants SET lease_id = ?1, lease_until = ?2 WHERE bnet_id = ?3 AND grant_id = ?4 AND version = ?5 AND status = 'active' " +
      "AND sent_at IS NULL AND (lease_id IS NULL OR lease_until <= ?6)")
      .bind(lease, now + LEASE, bnetId, g.grant_id, g.version, now).run();
    if (took.meta.changes !== 1) continue;
    const refresh = await open(env, g.refresh_enc, aadFor(g, 'refresh'));
    await deps.hook('leased', g);
    const sentAt = deps.now();
    const mark = await db.prepare(
      "UPDATE grants SET sent_at = ?1, lease_until = ?2 WHERE bnet_id = ?3 AND grant_id = ?4 AND version = ?5 AND status = 'active' " +
      "AND lease_id = ?6 AND sent_at IS NULL AND lease_until > ?1")
      .bind(sentAt, sentAt + LEASE, bnetId, g.grant_id, g.version, lease).run();
    if (mark.meta.changes !== 1) continue;
    await deps.hook('sent', g);
    const t = await tokenCall(deps, env, { grant_type: 'refresh_token', refresh_token: refresh });
    await deps.hook('answered', g);
    if (t.kind === 'config'){
      await db.prepare('UPDATE grants SET lease_id = NULL, lease_until = NULL, sent_at = NULL WHERE bnet_id = ?1 AND grant_id = ?2 AND version = ?3 AND lease_id = ?4')
        .bind(bnetId, g.grant_id, g.version, lease).run();
      await audit(deps, env, 'refresh', bnetId, 'client_refused');
      if (left > MIN_TTL) return use();
      throw new HttpError(503, 'signin_unavailable');
    }
    if (t.kind !== 'ok' || (t.membershipId && t.membershipId !== bnetId)){
      const reason = t.kind === 'invalid' ? 'invalid_grant' : t.kind === 'ok' ? 'identity_mismatch' : 'refresh_outcome_unknown';
      const mine = await fail(deps, env, g, lease, reason);
      if (mine && reason !== 'refresh_outcome_unknown') await db.prepare('DELETE FROM sessions WHERE bnet_id = ?1').bind(bnetId).run();
      continue;
    }
    const next = { bnet_id: bnetId, grant_id: g.grant_id, version: g.version + 1 }, at = deps.now();
    const stmt = db.prepare(
      "UPDATE grants SET version = ?1, access_enc = ?2, refresh_enc = ?3, access_exp = ?4, refresh_exp = ?5, lease_id = NULL, lease_until = NULL, sent_at = NULL, updated_at = ?6 " +
      "WHERE bnet_id = ?7 AND grant_id = ?8 AND version = ?9 AND status = 'active' AND lease_id = ?10")
      .bind(next.version, await seal(env, t.access, aadFor(next, 'access')),
        t.refresh ? await seal(env, t.refresh, aadFor(next, 'refresh')) : null,   // no new refresh token: the old one is spent
        at + t.expiresIn * 1000, t.refresh ? (t.refreshExpiresIn ? at + t.refreshExpiresIn * 1000 : g.refresh_exp) : 0, at,
        bnetId, g.grant_id, g.version, lease);
    // a failed database write is retried (it is conditional, so repeating it is safe); the provider is not called again
    for (let n = 0; ; n++){
      try { await stmt.run(); break; }
      catch (e){ if (n >= 2) throw new HttpError(503, 'storage_unavailable'); await deps.sleep(100 * (n + 1)); }
    }
    // stored, or dropped as stale: either way the next read says what the account has now
  }
  throw new HttpError(503, 'refresh_busy', { retryAfter: 2 });
}
// the same, kept running if the browser goes away mid refresh: a started refresh is always recorded
export function tokenFor(deps, env, ctx, bnetId, first){
  const p = accessToken(deps, env, bnetId, first);
  if (ctx && ctx.waitUntil) ctx.waitUntil(p.catch(() => {}));
  return p;
}
