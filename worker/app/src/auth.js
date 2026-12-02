// Sign-in: Bungie's authorization code flow, run entirely by the server (confidential client).
//   POST /auth/login     same origin form post. One time state, bound to this browser by a short lived cookie.
//   GET  /auth/callback  the exact registered redirect. State consumed atomically, code exchanged once, the account
//                        resolved by Bungie with the new token (never from anything the browser says).
// Bungie documents no PKCE and no scope parameter; neither is sent.
import { HttpError, cookies, cookie, randomToken, sha256, redirect, readText, hmac } from './util.js';
import { tokenCall, platformOk, BUNGIE } from './bungie.js';
import { saveGrant } from './grants.js';
import { createSession, endByCookie, readSession, PRE_COOKIE } from './sessions.js';
import { limit } from './limits.js';
import { audit } from './audit.js';
import { pickMembership, membershipsOf } from './account.js';

export const STATE_TTL = 10 * 60e3;
const RETURN = /^(?:\/admin|\/(?:[a-z]+\.html)?(?:#[a-z0-9=-]{1,40})?)$/;   // /admin exactly (05J): no query, no other path
export const safeReturn = v => typeof v === 'string' && RETURN.test(v) ? v : '/';
const ipKey = async (env, req, what) => what + '|' + (await hmac(env.HASH_KEY, 'ip|' + (req.headers.get('CF-Connecting-IP') || 'unknown'))).slice(0, 24);
/* Defense in depth for an invitation-only deployment (checkpoint 5, finding H1). The primary control is Cloudflare
   Access in front of the whole host, approved for staging: an unapproved browser never reaches this far. This is a
   second, independent layer in case Access is ever missing or misconfigured.

   An empty or unset list is open (every Bungie account) exactly as before, UNLESS SIGNIN_ALLOWLIST_FAIL_CLOSED is
   the literal string "true" (set only in [env.staging.vars]), in which case an empty or unset list means nobody
   signs in: a defense in depth control that is itself left unconfigured must never fail open. Nothing here changes
   local development or today's production (neither sets that flag), and a populated list behaves identically
   either way. Verified in tests/cloud/auth_tests.mjs section 8. */
function signinAllowList(env){
  return String(env.SIGNIN_ALLOW_BNET_IDS || '').split(',').map(x => x.trim()).filter(x => /^\d+$/.test(x));
}
export function signinAllowed(env, bnetId){
  const allow = signinAllowList(env);
  if (allow.length) return allow.includes(bnetId);
  return env.SIGNIN_ALLOWLIST_FAIL_CLOSED !== 'true';
}

export async function login(deps, env, req){
  await limit(deps, env, await ipKey(env, req, 'login'), 30, 60);
  if (!/^application\/x-www-form-urlencoded\b/i.test(req.headers.get('Content-Type') || '')) throw new HttpError(415, 'form_required');
  const form = new URLSearchParams(await readText(req, 2000));
  const have = cookies(req)[PRE_COOKIE];
  const binding = have && /^[A-Za-z0-9_-]{43}$/.test(have) ? have : randomToken(32);   // reused so two tabs don't break each other
  const state = randomToken(32);
  await env.DB.prepare('INSERT INTO oauth_states (state_hash, binding_hash, trusted, return_to, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(await sha256(state), await sha256(binding), form.get('trusted') === '1' ? 1 : 0, safeReturn(form.get('return')), deps.now() + STATE_TTL).run();
  const url = BUNGIE + '/en/OAuth/Authorize?' + new URLSearchParams({ client_id: env.BUNGIE_CLIENT_ID, response_type: 'code', state });
  return redirect(url, [cookie(PRE_COOKIE, binding, STATE_TTL / 1000)]);
}

export async function callback(deps, env, req, url){
  await limit(deps, env, await ipKey(env, req, 'callback'), 30, 60);
  // a refused callback leaves the pre sign-in cookie alone: a stray or hostile link must not break a sign-in in progress
  const done = async (reason, bnet) => {
    await audit(deps, env, 'signin', bnet || '', reason);
    return redirect('/?signin=failed&reason=' + reason);
  };
  const state = url.searchParams.get('state') || '', code = url.searchParams.get('code') || '';
  const binding = cookies(req)[PRE_COOKIE] || '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(state) || !binding) return done('state');
  // single use: the row is removed by the same statement that reads it
  const st = await env.DB.prepare('DELETE FROM oauth_states WHERE state_hash = ?1 AND binding_hash = ?2 AND expires_at > ?3 RETURNING trusted, return_to')
    .bind(await sha256(state), await sha256(binding), deps.now()).first();
  if (!st) return done('state');
  if (url.searchParams.get('error')) return done('denied');
  if (!/^[A-Za-z0-9._~+/=-]{1,1024}$/.test(code)) return done('code');
  const t = await tokenCall(deps, env, { grant_type: 'authorization_code', code });
  if (t.kind !== 'ok' || !/^\d{1,20}$/.test(t.membershipId)) return done('exchange');
  const me = await platformOk(deps, env, '/User/GetMembershipsForCurrentUser/', t.access);
  const bnet = String(((me || {}).bungieNetUser || {}).membershipId || '');
  if (!me || bnet !== t.membershipId) return done('identity');
  if (!signinAllowed(env, bnet)) return done('not_allowed', bnet);
  const memberships = membershipsOf(me);
  if (!memberships.length) return done('no_destiny', bnet);
  const previous = await readSession(deps, env, req);
  const picked = pickMembership(me) || (previous && previous.bnet_id === bnet && memberships.find(m => m.id === previous.membership_id)) || null;
  const grant = await saveGrant(deps, env, bnet, t);
  await endByCookie(env, req);   // rotation: whatever session this browser had ends, a new id is issued
  const set = await createSession(deps, env, { bnetId: bnet, membershipId: picked && picked.id, membershipType: picked && picked.type,
    memberships, trusted: !!st.trusted, refreshExp: grant.refreshExp });
  await audit(deps, env, 'signin', bnet, 'ok');
  return redirect(st.return_to, [set, cookie(PRE_COOKIE, '', 0)]);
}
