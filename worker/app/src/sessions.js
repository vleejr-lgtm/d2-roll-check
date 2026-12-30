// Server sessions. The browser holds one opaque 256 bit id in an HttpOnly __Host- cookie; D1 holds its hash.
// Limits are enforced here, on every request: an idle limit and an absolute limit, longer for a trusted device.
import { cookies, cookie, randomToken, sha256 } from './util.js';

export const SESSION_COOKIE = '__Host-d2rc_s', PRE_COOKIE = '__Host-d2rc_pre';
const HOUR = 3600e3, DAY = 24 * HOUR;
export const LIMITS = { trusted: { idle: 14 * DAY, absolute: 90 * DAY }, other: { idle: 12 * HOUR, absolute: DAY } };
export const TOUCH_EVERY = 5 * 60e3;       // last_seen is written at most this often
export const FRESH_MS = 15 * 60e3;         // "fresh sign-in" for high risk account operations

// readable by the page's own script (from /api/session), derived from the cookie value it can never read
export const csrfFor = token => sha256('d2rc.csrf|' + token);

export async function createSession(deps, env, o){
  const token = randomToken(32), now = deps.now(), L = o.trusted ? LIMITS.trusted : LIMITS.other;
  const expires = Math.min(now + L.absolute, o.refreshExp || now);
  await env.DB.prepare(
    'INSERT INTO sessions (id_hash, sid, bnet_id, membership_id, membership_type, memberships, trusted, created_at, auth_at, last_seen, idle_ms, expires_at) ' +
    'VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?8, ?9, ?10)')
    .bind(await sha256(token), randomToken(12), o.bnetId, o.membershipId || null, o.membershipType == null ? null : o.membershipType,
      JSON.stringify(o.memberships), o.trusted ? 1 : 0, now, L.idle, expires).run();
  // trusted device: a persistent cookie up to the absolute limit; otherwise a browser session cookie
  return cookie(SESSION_COOKIE, token, o.trusted ? (expires - now) / 1000 : null);
}
export const clearSessionCookie = () => cookie(SESSION_COOKIE, '', 0);

// what the cookie names, before the database is asked: { token, id_hash }, or null
export async function sessionKey(req){
  const token = cookies(req)[SESSION_COOKIE];
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? { token, id_hash: await sha256(token) } : null;
}
export const sessionStatement = (db, hash) => db.prepare('SELECT * FROM sessions WHERE id_hash = ?1').bind(hash);
// The session is live and is this account's: the rule of acceptSession below as a condition, for a write that is batched with
// the read. ?hash, ?owner, ?now are the numbers of the three values in the statement it is put into.
export const sessionLive = (hash, owner, now) =>
  `EXISTS (SELECT 1 FROM sessions WHERE id_hash = ?${hash} AND bnet_id || ':' || membership_id = ?${owner} AND expires_at > ?${now} AND ?${now} - last_seen < idle_ms)`;

export async function readSession(deps, env, req){
  const k = await sessionKey(req);
  return k && acceptSession(env, k, await sessionStatement(env.DB, k.id_hash).first(), deps.now());
}
// the row as this request's session, or null. `now` is the time the row was asked for with
export async function acceptSession(env, { token, id_hash: hash }, s, now){
  if (!s) return null;
  // tidying and the time of use are not worth a refusal: the rule above and below is asked on every request
  if (now >= s.expires_at || now - s.last_seen >= s.idle_ms){
    try { await env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?1').bind(hash).run(); } catch { console.error('session not deleted'); /* it stays refused */ }
    return null;
  }
  if (now - s.last_seen >= TOUCH_EVERY){
    try { await env.DB.prepare('UPDATE sessions SET last_seen = ?1 WHERE id_hash = ?2').bind(now, hash).run(); s.last_seen = now; } catch { console.error('last_seen not stored'); /* the next request does it */ }
  }
  s.token = token;
  s.owner = s.membership_id ? s.bnet_id + ':' + s.membership_id : null;
  s.fresh = now - s.auth_at <= FRESH_MS;
  return s;
}
export const endSession = (env, s) => env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?1').bind(s.id_hash).run();
export async function endByCookie(env, req){
  const token = cookies(req)[SESSION_COOKIE];
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?1').bind(await sha256(token)).run();
}
export async function listSessions(deps, env, s){
  const now = deps.now();
  const r = await env.DB.prepare('SELECT sid, trusted, created_at, last_seen, idle_ms, expires_at FROM sessions WHERE bnet_id = ?1 ORDER BY created_at DESC LIMIT 100').bind(s.bnet_id).all();
  return r.results.filter(x => now < x.expires_at && now - x.last_seen < x.idle_ms)
    .map(x => ({ sid: x.sid, current: x.sid === s.sid, trusted: !!x.trusted, createdAt: x.created_at, lastSeen: x.last_seen, expiresAt: x.expires_at }));
}
