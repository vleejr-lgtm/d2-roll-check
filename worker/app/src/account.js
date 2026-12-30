// The signed-in account: which Destiny membership, devices, server side Allow In-Game Changes, export, disconnect,
// delete. Everything is keyed by the session's own account; a request that names another one is refused.
import { HttpError, json, readJson, onlyKeys, isDigits } from './util.js';
import { listSessions, endSession, clearSessionCookie } from './sessions.js';
import { grantRow, grantUsable } from './grants.js';
import { limit } from './limits.js';
import { audit } from './audit.js';
import { exportPage } from './sync.js';
import { modeAllows, modeValue } from './writemode.js';

export const membershipsOf = me => ((me && me.destinyMemberships) || [])
  .filter(m => isDigits(String(m.membershipId || '')) && Number.isInteger(m.membershipType))
  .slice(0, 12).map(m => ({ id: String(m.membershipId), type: m.membershipType, cross: m.crossSaveOverride || 0 }));
// the same order as the website (core.js pickDestinyAccount): cross save, primary, the only one; else the player picks
export function pickMembership(me){
  const ms = membershipsOf(me);
  const cs = ms.find(m => m.cross && m.type === m.cross); if (cs) return cs;
  const pid = me && me.primaryMembershipId != null ? String(me.primaryMembershipId) : '';
  const pr = pid && ms.find(m => m.id === pid); if (pr) return pr;
  return ms.length === 1 ? ms[0] : null;
}
// account bound requests name the account they were started for; anything else is refused (stale tab, switched account)
export function requireOwner(s, owner){
  if (!s.owner) throw new HttpError(409, 'account_not_selected');
  if (owner !== s.owner) throw new HttpError(409, 'account_mismatch');
  return s.owner;
}

export async function sessionInfo(deps, env, s){
  const g = await grantRow(env.DB, s.bnet_id);
  return { signedIn: true, owner: s.owner, bnetId: s.bnet_id, membershipId: s.membership_id, membershipType: s.membership_type,
    memberships: JSON.parse(s.memberships).map(m => ({ membershipId: m.id, membershipType: m.type })),
    provider: grantUsable(g, deps.now()) ? 'ok' : 'reauth_required',
    session: { sid: s.sid, trusted: !!s.trusted, createdAt: s.created_at, expiresAt: s.expires_at, idleMs: s.idle_ms } };
}
export async function selectAccount(env, s, req){
  const b = await readJson(req, 500); onlyKeys(b, ['membershipId']);
  const m = JSON.parse(s.memberships).find(x => x.id === b.membershipId);
  if (!m) throw new HttpError(403, 'not_your_account');
  // an account change ends any admin passkey step-up on this session, and any passkey check already under way
  // cannot write one afterwards (the generation, webauthn.js): the owner verifies again
  await env.DB.batch([
    env.DB.prepare('UPDATE sessions SET membership_id = ?1, membership_type = ?2, wa_at = NULL, wa_cred = NULL, wa_sub = NULL, wa_rp = NULL WHERE id_hash = ?3').bind(m.id, m.type, s.id_hash),
    env.DB.prepare('UPDATE admin_wa_users SET gen = gen + 1 WHERE bnet_id = ?1').bind(s.bnet_id)]);
  return json({ ok: true, owner: s.bnet_id + ':' + m.id });
}

export const devices = async (deps, env, s) => json({ sessions: await listSessions(deps, env, s) });
export async function revokeDevice(deps, env, s, req){
  const b = await readJson(req, 500); onlyKeys(b, ['sid']);
  if (typeof b.sid !== 'string') throw new HttpError(400, 'bad_request');
  const r = await env.DB.prepare('DELETE FROM sessions WHERE sid = ?1 AND bnet_id = ?2').bind(b.sid, s.bnet_id).run();
  await audit(deps, env, 'session_revoke', s.bnet_id, r.meta.changes ? 'ok' : 'not_found');
  if (!r.meta.changes) throw new HttpError(404, 'not_found');
  return json({ ok: true }, 200, b.sid === s.sid ? { 'Set-Cookie': clearSessionCookie() } : undefined);
}
export async function logout(deps, env, s){
  await endSession(env, s);
  await audit(deps, env, 'signout', s.bnet_id, 'ok');
  return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
}
export async function logoutAll(deps, env, s){
  await env.DB.prepare('DELETE FROM sessions WHERE bnet_id = ?1').bind(s.bnet_id).run();
  await audit(deps, env, 'signout_all', s.bnet_id, 'ok');
  return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
}

// what this deployment and the global switch (writemode.js) allow this account: the same two facts act() checks first
const open = (env, mode, s) => env.WRITES_ENABLED === 'true' && modeAllows(env, mode, s.bnet_id);
export async function gameChangesRead(env, s){
  if (!s.owner) throw new HttpError(409, 'account_not_selected');
  const r = await env.DB.prepare("SELECT (SELECT allow FROM game_changes WHERE owner = ?1) AS allow, (SELECT allow FROM game_changes WHERE owner = '*') AS mode").bind(s.owner).first();
  // exposed here (an existing, already step-up-free route) rather than a new endpoint, so the client can
  // gate its own write controls on both real facts together, never only the account's own consent.
  return json({ owner: s.owner, on: !!r.allow, writesEnabled: open(env, r.mode, s) });
}
export async function gameChangesWrite(deps, env, s, req){
  const b = await readJson(req, 500); onlyKeys(b, ['owner', 'on']);
  requireOwner(s, b.owner);
  if (typeof b.on !== 'boolean') throw new HttpError(400, 'bad_request');
  await limit(deps, env, 'gc|' + s.owner, 30, 60);
  await deps.hook('consent-write', { owner: s.owner });
  const mode = await modeValue(env.DB);
  // While changes are not open to this account, no new "on" is stored: it would start to count the moment the switch opens,
  // long after the player said it
  if (b.on && !open(env, mode, s)) throw new HttpError(403, 'writes_disabled');
  // on: only while this session still exists, so that a request already under way when the account was deleted leaves no
  // consent behind for the next sign-in. Off always counts (no row = off), also when the session has just ended.
  const r = !b.on ? await env.DB.prepare('UPDATE game_changes SET allow = 0, updated_at = ?1 WHERE owner = ?2').bind(deps.now(), s.owner).run()
    : await env.DB.prepare('INSERT INTO game_changes (owner, bnet_id, allow, updated_at) SELECT ?1, ?2, 1, ?3 WHERE EXISTS (SELECT 1 FROM sessions WHERE id_hash = ?4) ON CONFLICT (owner) DO UPDATE SET allow = excluded.allow, updated_at = excluded.updated_at')
      .bind(s.owner, s.bnet_id, deps.now(), s.id_hash).run();
  if (b.on && !r.meta.changes) throw new HttpError(401, 'signin_required');
  await audit(deps, env, 'game_changes', s.bnet_id, b.on ? 'on' : 'off');
  return json({ owner: s.owner, on: b.on, writesEnabled: open(env, mode, s) });
}

export async function exportData(deps, env, s, url){
  if (!s.owner) throw new HttpError(409, 'account_not_selected');
  await limit(deps, env, 'export|' + s.bnet_id, 60, 60);
  const cursor = /^\d{1,15}$/.test(url.searchParams.get('cursor') || '') ? +url.searchParams.get('cursor') : 0;
  const gc = await env.DB.prepare('SELECT allow FROM game_changes WHERE owner = ?1').bind(s.owner).first();
  const head = { format: 'd2rc.cloud-export', v: 1, owner: s.owner, allowInGameChanges: !!(gc && gc.allow), sessions: await listSessions(deps, env, s) };
  return exportPage(env, s.owner, cursor, head);
}

const needFresh = s => { if (!s.fresh) throw new HttpError(403, 'fresh_signin_required'); };
// forget the Bungie sign-in and every session. Synced data stays (delete is separate). Bungie documents no revoke call:
// removing the app's authorization is done on bungie.net, Settings, Accounts and Linking.
export async function disconnect(deps, env, s){
  needFresh(s);
  await limit(deps, env, 'danger|' + s.bnet_id, 10, 3600);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM grants WHERE bnet_id = ?1').bind(s.bnet_id),
    env.DB.prepare('DELETE FROM sessions WHERE bnet_id = ?1').bind(s.bnet_id)]);
  await audit(deps, env, 'disconnect', s.bnet_id, 'ok');
  return json({ ok: true, note: 'To remove the authorization at Bungie, use bungie.net, Settings, Accounts and Linking.' }, 200, { 'Set-Cookie': clearSessionCookie() });
}
// delete everything stored for this Bungie account, in one transaction. A later sign-in starts a new empty epoch.
export async function deleteAccount(deps, env, s, req){
  needFresh(s);
  const b = await readJson(req, 500); onlyKeys(b, ['confirm']);
  if (b.confirm !== 'DELETE') throw new HttpError(400, 'confirmation_required');
  await limit(deps, env, 'danger|' + s.bnet_id, 10, 3600);
  const db = env.DB, mine = '(SELECT owner FROM sync_owners WHERE bnet_id = ?1)';
  await db.batch([
    ...['records', 'retired', 'sync_ops'].map(t => db.prepare('DELETE FROM ' + t + ' WHERE owner IN ' + mine).bind(s.bnet_id)),
    db.prepare("DELETE FROM action_ops WHERE substr(owner, 1, length(?1) + 1) = ?1 || ':'").bind(s.bnet_id),
    db.prepare('DELETE FROM sync_owners WHERE bnet_id = ?1').bind(s.bnet_id),
    db.prepare('DELETE FROM game_changes WHERE bnet_id = ?1').bind(s.bnet_id),
    db.prepare('DELETE FROM grants WHERE bnet_id = ?1').bind(s.bnet_id),
    db.prepare('DELETE FROM sessions WHERE bnet_id = ?1').bind(s.bnet_id)]);
  await audit(deps, env, 'delete_account', s.bnet_id, 'ok');
  return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
}
