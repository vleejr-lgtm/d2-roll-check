/* Admin passkeys: the WebAuthn step-up every admin data and action route needs (05I, docs/05i-webauthn-design.md).
   Cloudflare Access (Independent MFA at the edge), the signed Access token, the owner allow list and the 15 minute fresh
   sign-in all still come first (admin.js). This adds a second factor the Worker verifies itself: a passkey assertion,
   with user presence and user verification, from a credential the owner enrolled, bound to this session, this Access
   identity and this RP ID. Verification is @simplewebauthn/server (pinned, package-lock.json); nothing here does
   cryptography of its own. Players never reach this file: every route is behind the admin gate.

   Database races (all conditional statements check their own row counts; a batch is one transaction):
   - a challenge is deleted with RETURNING before the response is verified: two submissions, one row, one winner;
   - a step-up is written only WHERE the credential is still active, and the counter only WHERE it is unchanged;
   - a removal revokes only WHERE at least two credentials are active, in one statement;
   - an enrollment code is spent by an INSERT into admin_wa_codes_used in the same batch that stores the credential
     (and, for recovery, revokes the old ones): a used code throws, and the whole batch rolls back;
   - every final write re-checks, inside its own statement, what it depends on, never the state read when the
     request began: the session still exists, is within its limits and is fresh; the credential is still active;
     a recent step-up still holds where one is required; the owner's generation (admin_wa_users.gen, bumped by
     End passkey sessions, recovery, an account switch and a restore) is still the one the challenge saw; and, for
     a registration or recovery, the enrollment code is still inside its own validity window. A statement that
     matches nothing changes nothing, and its row count is checked (stale_authorization). A removal also re-checks
     the specific credential that signed the removal's own confirmation, not only the session's current step-up
     credential (they can differ: the owner may confirm a removal with any active passkey, not only the one that
     opened the session). */
import { HttpError, json, readJson, onlyKeys, randomToken, sha256, same, unb64, b64url } from './util.js';
import { audit } from './audit.js';
import { limit } from './limits.js';
import { FRESH_MS } from './sessions.js';

export const STEPUP_MS = 15 * 60e3;      // a step-up lasts at most this long (and never past the fresh sign-in)
export const RECENT_MS = 5 * 60e3;       // adding a second credential needs a step-up this recent
export const CHALLENGE_MS = 180e3;       // the ceremony's 120 s timeout, plus slack for the POST round trip after
export const CODE_MAX_MS = 60 * 60e3;    // an enrollment code may be valid for at most an hour
export const MAX_CREDS = 10;
export const ALGS = [-7, -257];          // ES256 (passkeys, security keys), RS256 (Windows Hello on many TPMs)
export const RECOVER_PHRASE = 'REVOKE ALL PASSKEYS';
const PURPOSES = ['authenticate', 'register', 'recover', 'remove'];
// lazy: the library is evaluated only when a passkey route runs (measured, docs/05i-webauthn-design.md section 11)
const lib = () => import('@simplewebauthn/server');
const helpers = () => import('@simplewebauthn/server/helpers');

/* The RP ID: exactly APP_ORIGIN's hostname, never a parent domain (config.js already requires APP_ORIGIN to be an
   https origin and nothing more). A port, used only locally, belongs to the origin, not the RP ID. */
export function rpOf(env){
  let u; try { u = new URL(String(env.APP_ORIGIN || '')); } catch { return null; }
  return u.protocol === 'https:' && u.origin === env.APP_ORIGIN && /^[a-z0-9.-]{1,253}$/.test(u.hostname) ? u.hostname : null;
}
const nowOf = deps => deps.now();
// a statement with :named parameters (each name bound once, numbered in order of first use)
function named(db, sql, p){
  const names = [];
  const text = sql.replace(/:([a-z]+)/g, (_, n) => { let i = names.indexOf(n); if (i < 0){ names.push(n); i = names.length - 1; } return '?' + (i + 1); });
  return db.prepare(text).bind(...names.map(n => { if (!(n in p)) throw new Error('unbound ' + n); return p[n]; }));
}
// the session (:sess, :bnet) still exists, is inside its idle and absolute limits, and is fresh, at :now
const LIVE = 'x.id_hash = :sess AND x.bnet_id = :bnet AND x.expires_at > :now AND :now - x.last_seen < x.idle_ms AND :now - x.auth_at <= :fresh';
const SESSION_LIVE = 'EXISTS (SELECT 1 FROM sessions x WHERE ' + LIVE + ')';
// ...and carries a step-up from this Access identity (:sub) and RP ID (:rp), made within :within, with an active credential
const SESSION_STEPPED = 'EXISTS (SELECT 1 FROM sessions x WHERE ' + LIVE + ' AND x.wa_at IS NOT NULL AND :now - x.wa_at <= :within AND x.wa_sub = :sub AND x.wa_rp = :rp' +
  ' AND EXISTS (SELECT 1 FROM admin_wa_credentials k WHERE k.cred_id = x.wa_cred AND k.bnet_id = :bnet AND k.rp_id = :rp AND k.revoked_at IS NULL))';
// the owner's generation is still the one the challenge saw
const GEN_SAME = '(SELECT u.gen FROM admin_wa_users u WHERE u.bnet_id = :bnet) = :gen';
const base = (deps, s, rp) => ({ sess: s.id_hash, bnet: s.bnet_id, now: nowOf(deps), fresh: FRESH_MS, sub: s.accessSub, rp });
const refuse = async (deps, env, s, type, why, status = 403) => { await audit(deps, env, type, s.bnet_id, why); throw new HttpError(status, why); };

/* The step-up check admin.js runs on every protected route: the session row carries a step-up from this Access
   identity, for this RP ID, still within the window, from a credential that is still active (one indexed read). */
export async function stepUpValid(deps, env, s){
  const rp = rpOf(env), now = nowOf(deps);
  if (!rp || !s.wa_at || !s.wa_cred || s.wa_rp !== rp || !s.accessSub || !same(s.wa_sub || '', s.accessSub)) return false;
  if (now - s.wa_at > STEPUP_MS || s.wa_at > now + 60e3) return false;
  const c = await env.DB.prepare('SELECT 1 AS ok FROM admin_wa_credentials WHERE cred_id = ?1 AND bnet_id = ?2 AND rp_id = ?3 AND revoked_at IS NULL')
    .bind(s.wa_cred, s.bnet_id, rp).first();
  return !!c;
}

/* Enrollment codes: wa1.<e|r>.<bnet id>.<rp id>.<expiry, unix seconds>.<43 random base64url>. Set by the owner only,
   with `wrangler secret put ADMIN_WA_ENROLL_CODE`; typed into the dashboard once (a POST body, never a URL, never
   stored by the page). e = enroll, r = recover. Bound to the owner and the environment (RP ID) inside the code, to
   the session and purpose by the challenge it is attached to, and spent with the credential it creates. */
export function parseCode(v){
  const m = /^wa1\.([er])\.(\d{1,20})\.([a-z0-9.-]{1,253})\.(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(String(v || ''));
  return m ? { kind: m[1], bnet: m[2], rp: m[3], exp: +m[4] * 1000 } : null;
}
const codeHash = code => sha256('d2rc.wa-code|' + code);
// the code configured right now, if it is valid for this owner, environment and purpose; never echoes it
async function liveCode(deps, env, s, kind){
  const code = typeof env.ADMIN_WA_ENROLL_CODE === 'string' ? env.ADMIN_WA_ENROLL_CODE : '';
  const c = parseCode(code), now = nowOf(deps);
  if (!c || c.kind !== kind || c.bnet !== s.bnet_id || c.rp !== rpOf(env) || c.exp <= now || c.exp - now > CODE_MAX_MS) return null;
  const hash = await codeHash(code);
  // a code is issued at most CODE_MAX_MS before it expires: one that could predate the last restore is refused
  const [used, rs] = await env.DB.batch([env.DB.prepare('SELECT 1 AS u FROM admin_wa_codes_used WHERE code_hash = ?1').bind(hash), env.DB.prepare('SELECT MAX(at) AS at FROM admin_wa_restores')]);
  if (used.results.length) return null;
  const restored = rs.results[0] && rs.results[0].at;
  return restored && c.exp - CODE_MAX_MS <= restored ? null : { code, hash, exp: c.exp };
}

// also the one place admin_wa_users rows are created: called before any challenge for this owner is minted, so the
// owner's generation always exists (never the -1 fallback) by the time a registration or recovery challenge records it
async function userHandle(env, bnet){
  await env.DB.prepare('INSERT INTO admin_wa_users (bnet_id, user_handle) VALUES (?1, ?2) ON CONFLICT (bnet_id) DO NOTHING').bind(bnet, randomToken(32)).run();
  return (await env.DB.prepare('SELECT user_handle FROM admin_wa_users WHERE bnet_id = ?1').bind(bnet).first()).user_handle;
}
const activeCreds = (env, s, rp) => env.DB.prepare('SELECT cred_id, transports FROM admin_wa_credentials WHERE bnet_id = ?1 AND rp_id = ?2 AND revoked_at IS NULL ORDER BY created_at')
  .bind(s.bnet_id, rp).all().then(r => r.results);
const transportsOf = t => { try { const a = JSON.parse(t); return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; } catch { return []; } };

async function newChallenge(deps, env, s, purpose, rp, bound){
  const challenge = randomToken(32);
  // the challenge records the owner's generation now (no admin_wa_users row yet: -1, which no step-up write matches)
  await env.DB.prepare('INSERT INTO admin_wa_challenges (challenge_hash, session_hash, bnet_id, access_sub, purpose, rp_id, bound, gen, expires_at) ' +
    'VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, COALESCE((SELECT gen FROM admin_wa_users WHERE bnet_id = ?3), -1), ?8)')
    .bind(await sha256(challenge), s.id_hash, s.bnet_id, s.accessSub, purpose, rp, bound || null, nowOf(deps) + CHALLENGE_MS).run();
  return challenge;
}
// one use, only by the session, owner, Access identity, purpose and RP ID it was made for, before it expires
async function takeChallenge(deps, env, s, purpose, rp, challenge){
  const row = await env.DB.prepare('DELETE FROM admin_wa_challenges WHERE challenge_hash = ?1 AND session_hash = ?2 AND bnet_id = ?3 AND access_sub = ?4 AND purpose = ?5 AND rp_id = ?6 AND expires_at > ?7 RETURNING bound, gen')
    .bind(await sha256(challenge), s.id_hash, s.bnet_id, s.accessSub, purpose, rp, nowOf(deps)).first();
  return row || null;
}

/* Our own checks on clientDataJSON before the library sees it (a JSON field check, not cryptography): the exact
   origin and type, no iframe ceremony (crossOrigin true or any topOrigin), a well formed challenge. Phone
   passkeys over the cross-device (hybrid) flow are not affected: the browser on this computer still writes this
   origin and crossOrigin false. */
// step 1, before the challenge is taken: well formed JSON naming a well formed challenge (else nothing to spend)
function clientData(resp){
  let c;
  try { c = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(unb64(resp && resp.response && resp.response.clientDataJSON))); }
  catch { throw new HttpError(400, 'bad_client_data'); }
  if (!c || typeof c !== 'object' || Array.isArray(c) || typeof c.challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(c.challenge)) throw new HttpError(400, 'bad_client_data');
  return c;
}
// step 2, after the challenge is spent: so a wrong origin or a frame ceremony burns the challenge it named
function clientDataCheck(c, type, env){
  if (c.type !== type || c.origin !== env.APP_ORIGIN) return 'bad_client_data';
  if (c.crossOrigin !== undefined && c.crossOrigin !== false) return 'cross_origin';
  if (c.topOrigin !== undefined) return 'cross_origin';
  return null;
}
function shapeOk(r, kind){
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !/^[A-Za-z0-9_-]{16,1364}$/.test(r.id) || r.rawId !== r.id || r.type !== 'public-key') return false;
  const x = r.response;
  if (!x || typeof x !== 'object' || typeof x.clientDataJSON !== 'string') return false;
  return kind === 'create' ? typeof x.attestationObject === 'string' : typeof x.authenticatorData === 'string' && typeof x.signature === 'string';
}
const nickOk = v => typeof v === 'string' && /^[\p{L}\p{N} ._()'-]{1,40}$/u.test(v);
const stateOf = (be, bs) => bs ? 'synced' : be ? 'backup-eligible' : 'device-bound';

/* ---- routes, all under /api/admin/wa/ (admin.js has already checked session, owner, freshness and Access) ---- */

// exempt from step-up: what the page needs to know before it can ask for one
export async function status(deps, env, s){
  const rp = rpOf(env), creds = rp ? await activeCreds(env, s, rp) : [];
  // Issue #164: this route is step-up exempt (admin.js STEPUP_EXEMPT), reachable before enrollment,
  // verification or recovery -- the one place the Worker's own declared, trusted ENVIRONMENT can reach the
  // gate screens, which run before /api/admin/overview is ever fetched. Same validated value, same null
  // pattern, as adminapi.js's own overview -- a second reading of one trusted source, never a second source.
  return json({ stepUp: !!s.stepUp, until: s.stepUp ? s.wa_at + STEPUP_MS : null, credentials: creds.length,
    enroll: !!(await liveCode(deps, env, s, 'e')), recover: !!(await liveCode(deps, env, s, 'r')),
    environment: ['local', 'staging', 'production'].includes(env.ENVIRONMENT) ? env.ENVIRONMENT : null });
}

export async function options(deps, env, s, req){
  const b = await readJson(req, 2000); onlyKeys(b, ['purpose', 'code', 'cred', 'confirm']);
  const rp = rpOf(env);
  if (!rp || !PURPOSES.includes(b.purpose)) throw new HttpError(400, 'bad_request');
  await limit(deps, env, 'wa|' + s.sid, 20, 60); await limit(deps, env, 'wah|' + s.bnet_id, 60, 3600);
  const { generateAuthenticationOptions, generateRegistrationOptions } = await lib();
  const creds = await activeCreds(env, s, rp);
  if (b.purpose === 'authenticate' || b.purpose === 'remove'){
    if (!creds.length) throw new HttpError(403, 'webauthn_enroll_required');
    let bound = null;
    if (b.purpose === 'remove'){
      if (!s.stepUp) await refuse(deps, env, s, 'admin_wa_remove', 'webauthn_required');
      if (typeof b.cred !== 'string' || !creds.some(c => c.cred_id === b.cred)) throw new HttpError(404, 'not_found');
      bound = b.cred;
    }
    const challenge = await newChallenge(deps, env, s, b.purpose, rp, bound);
    const o = await generateAuthenticationOptions({ rpID: rp, challenge: unb64(challenge), userVerification: 'required', timeout: 120000,
      allowCredentials: creds.map(c => ({ id: c.cred_id, transports: transportsOf(c.transports) })) });
    return json({ purpose: b.purpose, options: o });
  }
  // register / recover: an out-of-band code the owner set through Cloudflare, never a session alone
  const kind = b.purpose === 'recover' ? 'r' : 'e';
  const type = b.purpose === 'recover' ? 'admin_wa_recover' : 'admin_wa_enroll';
  if (typeof b.code !== 'string') await refuse(deps, env, s, type, 'code_required');
  const live = await liveCode(deps, env, s, kind);
  if (!live || !same(b.code, live.code)) await refuse(deps, env, s, type, 'code_invalid');
  if (b.purpose === 'recover'){
    if (b.confirm !== RECOVER_PHRASE) throw new HttpError(400, 'confirmation_required');
  } else if (creds.length){
    if (creds.length >= MAX_CREDS) throw new HttpError(409, 'too_many_credentials');
    if (!s.stepUp || nowOf(deps) - s.wa_at > RECENT_MS) await refuse(deps, env, s, type, 'webauthn_required');
  }
  // the owner's generation row first: so a first ever challenge records the real current generation, never -1
  const userID = await userHandle(env, s.bnet_id);
  const challenge = await newChallenge(deps, env, s, b.purpose, rp, live.hash);
  const o = await generateRegistrationOptions({ rpName: 'D2 Roll Check admin', rpID: rp, userName: 'owner', userDisplayName: 'D2 Roll Check owner',
    userID: unb64(userID), challenge: unb64(challenge), timeout: 120000, attestationType: 'none',
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' }, supportedAlgorithmIDs: ALGS,
    excludeCredentials: b.purpose === 'recover' ? [] : creds.map(c => ({ id: c.cred_id, transports: transportsOf(c.transports) })) });
  return json({ purpose: b.purpose, options: o });
}

export async function verify(deps, env, s, req){
  const b = await readJson(req, 24000); onlyKeys(b, ['purpose', 'response', 'nickname', 'confirm']);
  const rp = rpOf(env);
  if (!rp || !PURPOSES.includes(b.purpose)) throw new HttpError(400, 'bad_request');
  await limit(deps, env, 'wa|' + s.sid, 20, 60); await limit(deps, env, 'wah|' + s.bnet_id, 60, 3600);
  const create = b.purpose === 'register' || b.purpose === 'recover';
  const type = { authenticate: 'admin_wa_stepup', remove: 'admin_wa_remove', register: 'admin_wa_enroll', recover: 'admin_wa_recover' }[b.purpose];
  if (!shapeOk(b.response, create ? 'create' : 'get')) await refuse(deps, env, s, type, 'bad_response', 400);
  let cd;
  try { cd = clientData(b.response); }
  catch (e){ await refuse(deps, env, s, type, 'bad_client_data', 400); }
  // spent here, whatever happens next: a failed check or verification cannot be retried with the same challenge
  const ch = await takeChallenge(deps, env, s, b.purpose, rp, cd.challenge);
  if (!ch) await refuse(deps, env, s, type, 'challenge_invalid');
  const bad = clientDataCheck(cd, create ? 'webauthn.create' : 'webauthn.get', env);
  if (bad) await refuse(deps, env, s, type, bad);
  return create ? register(deps, env, s, b, rp, cd, ch, type) : assert(deps, env, s, b, rp, cd, ch, type);
}

async function register(deps, env, s, b, rp, cd, ch, type){
  const recover = b.purpose === 'recover';
  if (recover && b.confirm !== RECOVER_PHRASE) await refuse(deps, env, s, type, 'confirmation_required', 400);
  const nickname = b.nickname === undefined ? 'Passkey' : b.nickname;
  if (!nickOk(nickname)) throw new HttpError(400, 'bad_nickname');
  const { verifyRegistrationResponse } = await lib(), { decodeAttestationObject } = await helpers();
  // attestation "none" only: no certificate chain is ever parsed or fetched
  let fmt;
  try { fmt = decodeAttestationObject(unb64(b.response.response.attestationObject)).get('fmt'); } catch { fmt = null; }
  if (fmt !== 'none') await refuse(deps, env, s, type, 'attestation_not_none');
  let v;
  try {
    v = await verifyRegistrationResponse({ response: b.response, expectedChallenge: cd.challenge, expectedOrigin: env.APP_ORIGIN, expectedRPID: rp,
      expectedType: 'webauthn.create', requireUserPresence: true, requireUserVerification: true, supportedAlgorithmIDs: ALGS });
  } catch { v = null; }
  if (!v || v.verified !== true || !v.registrationInfo) await refuse(deps, env, s, type, 'verification_failed');
  const info = v.registrationInfo, cred = info.credential;
  if (cred.id !== b.response.id) await refuse(deps, env, s, type, 'verification_failed');
  // the code must still be the one this challenge was made for, and still unused and unexpired
  const live = await liveCode(deps, env, s, recover ? 'r' : 'e');
  if (!live || live.hash !== ch.bound) await refuse(deps, env, s, type, 'code_invalid');
  if (!recover){
    const n = (await activeCreds(env, s, rp)).length;
    if (n >= MAX_CREDS) throw new HttpError(409, 'too_many_credentials');
    if (n && (!s.stepUp || nowOf(deps) - s.wa_at > RECENT_MS)) await refuse(deps, env, s, type, 'webauthn_required');
  }
  const alg = (await helpers()).decodeCredentialPublicKey(cred.publicKey).get(3);
  await deps.hook('wa_write', { purpose: b.purpose }); // test seam: just before the final write
  const db = env.DB, p = Object.assign(base(deps, s, rp), { cred: cred.id, pk: b64url(cred.publicKey), alg, counter: cred.counter,
    tr: JSON.stringify((b.response.response.transports || []).filter(x => typeof x === 'string').slice(0, 8)),
    be: info.credentialDeviceType === 'multiDevice' ? 1 : 0, bs: info.credentialBackedUp ? 1 : 0, nick: nickname, code: live.hash, exp: live.exp,
    max: MAX_CREDS, within: RECENT_MS, gen: ch.gen });
  const NEW = 'EXISTS (SELECT 1 FROM admin_wa_credentials n WHERE n.cred_id = :cred AND n.bnet_id = :bnet AND n.created_at = :now)';
  const ACTIVE = '(SELECT COUNT(*) FROM admin_wa_credentials a WHERE a.bnet_id = :bnet AND a.rp_id = :rp AND a.revoked_at IS NULL)';
  // 1. the credential, only if, right now: the session is live and fresh, the owner's generation is still the one the
  //    challenge saw (no End passkey sessions, recovery, account switch or restore since), the code is still inside
  //    its own validity window, and (enrollment) there is room and either no active passkey yet or a step-up from
  //    the last 5 minutes still on this session
  const insert = 'INSERT INTO admin_wa_credentials (cred_id, bnet_id, rp_id, public_key, alg, counter, transports, backup_eligible, backed_up, nickname, created_at) ' +
    'SELECT :cred, :bnet, :rp, :pk, :alg, :counter, :tr, :be, :bs, :nick, :now WHERE ' + SESSION_LIVE + ' AND ' + GEN_SAME + ' AND :now < :exp' +
    (recover ? '' : ' AND ' + ACTIVE + ' < :max AND (' + ACTIVE + ' = 0 OR ' + SESSION_STEPPED + ')');
  const stmts = [named(db, insert, p),
    // 2. the code is spent only together with that credential; a code already spent throws and rolls everything back
    named(db, 'INSERT INTO admin_wa_codes_used (code_hash, used_at) SELECT :code, :now WHERE ' + NEW, p)];
  if (recover) stmts.push(
    named(db, 'UPDATE admin_wa_credentials SET revoked_at = :now WHERE bnet_id = :bnet AND revoked_at IS NULL AND cred_id <> :cred AND ' + NEW, p),
    named(db, 'UPDATE sessions SET wa_at = NULL, wa_cred = NULL, wa_sub = NULL, wa_rp = NULL WHERE bnet_id = :bnet AND ' + NEW, p),
    named(db, 'UPDATE admin_wa_users SET gen = gen + 1 WHERE bnet_id = :bnet AND ' + NEW, p));
  let r;
  try { r = await db.batch(stmts); }
  catch { await refuse(deps, env, s, type, 'code_invalid'); } // a used code, or a credential id already known: nothing changed
  if (r[0].meta.changes !== 1) await refuse(deps, env, s, type, 'stale_authorization'); // nothing matched: nothing changed
  if (r[1].meta.changes !== 1) await refuse(deps, env, s, type, 'code_invalid');
  await audit(deps, env, type, s.bnet_id, 'ok');
  return json({ ok: true, state: stateOf(info.credentialDeviceType === 'multiDevice', info.credentialBackedUp), recovered: recover });
}

async function assert(deps, env, s, b, rp, cd, ch, type){
  const db = env.DB;
  const c = await db.prepare('SELECT cred_id, public_key, counter, backup_eligible FROM admin_wa_credentials WHERE cred_id = ?1 AND bnet_id = ?2 AND rp_id = ?3 AND revoked_at IS NULL')
    .bind(b.response.id, s.bnet_id, rp).first();
  if (!c) await refuse(deps, env, s, type, 'credential_unknown');
  const { verifyAuthenticationResponse } = await lib();
  let v;
  try {
    v = await verifyAuthenticationResponse({ response: b.response, expectedChallenge: cd.challenge, expectedOrigin: env.APP_ORIGIN, expectedRPID: rp,
      expectedType: 'webauthn.get', requireUserVerification: true, credential: { id: c.cred_id, publicKey: unb64(c.public_key), counter: c.counter } });
  } catch (e){ v = { verified: false, counter: /counter/i.test(String(e && e.message)) }; }
  if (v.counter) await refuse(deps, env, s, type, 'counter_not_increased');
  if (!v || v.verified !== true || !v.authenticationInfo || v.authenticationInfo.userVerified !== true) await refuse(deps, env, s, type, 'verification_failed');
  const ai = v.authenticationInfo, now = nowOf(deps);
  await deps.hook('wa_verified', { cred: c.cred_id }); // test seam: a revocation can land exactly here
  // compare and swap: a concurrent use, a revocation or a replay between the read and here changes nothing
  const u = await db.prepare('UPDATE admin_wa_credentials SET counter = ?1, backed_up = ?2, last_used_at = ?3 WHERE cred_id = ?4 AND bnet_id = ?5 AND revoked_at IS NULL AND counter = ?6')
    .bind(ai.newCounter, ai.credentialBackedUp ? 1 : 0, now, c.cred_id, s.bnet_id, c.counter).run();
  if (u.meta.changes !== 1) await refuse(deps, env, s, type, 'credential_changed');
  await deps.hook('wa_write', { purpose: b.purpose }); // test seam: just before the final write
  if (b.purpose === 'remove') return removeWith(deps, env, s, rp, ch, c.cred_id, type);
  // the step-up, only if, right now: the session still exists, is live and fresh, the credential is still active, and
  // nobody ended the passkey sessions (or recovered, or switched account) since this challenge was made
  const p = Object.assign(base(deps, s, rp), { cred: c.cred_id, gen: ch.gen });
  const w = await named(db, 'UPDATE sessions AS x SET wa_at = :now, wa_cred = :cred, wa_sub = :sub, wa_rp = :rp WHERE ' + LIVE +
    ' AND EXISTS (SELECT 1 FROM admin_wa_credentials k WHERE k.cred_id = :cred AND k.bnet_id = :bnet AND k.rp_id = :rp AND k.revoked_at IS NULL) AND ' + GEN_SAME, p).run();
  if (w.meta.changes !== 1) await refuse(deps, env, s, type, 'stale_authorization');
  await audit(deps, env, type, s.bnet_id, 'ok');
  return json({ ok: true, until: p.now + STEPUP_MS });
}

async function removeWith(deps, env, s, rp, ch, signer, type){
  const db = env.DB, p = Object.assign(base(deps, s, rp), { target: ch.bound, gen: ch.gen, within: STEPUP_MS, signer });
  // the credential that signed this removal's own confirmation assertion, still active right now: it need not be
  // the session's current step-up credential (any active passkey may confirm a removal), so SESSION_STEPPED alone
  // (which only re-checks the session's wa_cred) would miss the signer itself being revoked between the signature
  // check in assert() and this write
  const SIGNER_ACTIVE = 'EXISTS (SELECT 1 FROM admin_wa_credentials g WHERE g.cred_id = :signer AND g.bnet_id = :bnet AND g.rp_id = :rp AND g.revoked_at IS NULL)';
  // one statement: never the last active credential, and only while this session still holds a valid step-up, the
  // signing credential is still active, and the generation the removal's challenge saw still holds, whatever runs
  // at the same time
  const r = await db.batch([
    named(db, 'UPDATE admin_wa_credentials SET revoked_at = :now WHERE cred_id = :target AND bnet_id = :bnet AND rp_id = :rp AND revoked_at IS NULL AND ' +
      '(SELECT COUNT(*) FROM admin_wa_credentials c2 WHERE c2.bnet_id = :bnet AND c2.rp_id = :rp AND c2.revoked_at IS NULL) >= 2 AND ' + SESSION_STEPPED + ' AND ' + SIGNER_ACTIVE + ' AND ' + GEN_SAME, p),
    db.prepare('UPDATE sessions SET wa_at = NULL, wa_cred = NULL, wa_sub = NULL, wa_rp = NULL WHERE wa_cred = ?1 AND ' +
      'EXISTS (SELECT 1 FROM admin_wa_credentials WHERE cred_id = ?1 AND revoked_at IS NOT NULL)').bind(ch.bound)]);
  if (r[0].meta.changes !== 1){
    // nothing changed; say why: the last passkey, or the authorization no longer holds
    const n = await db.prepare('SELECT COUNT(*) AS n FROM admin_wa_credentials WHERE bnet_id = ?1 AND rp_id = ?2 AND revoked_at IS NULL').bind(s.bnet_id, rp).first();
    const still = await db.prepare('SELECT 1 AS t FROM admin_wa_credentials WHERE cred_id = ?1 AND revoked_at IS NULL').bind(ch.bound).first();
    await refuse(deps, env, s, type, still && n.n < 2 ? 'last_credential' : 'stale_authorization', still && n.n < 2 ? 409 : 403);
  }
  await audit(deps, env, type, s.bnet_id, 'ok');
  return json({ ok: true });
}

// protected (step-up required): the list, and ending every step-up of this owner
export async function credentials(deps, env, s){
  const r = await env.DB.prepare('SELECT cred_id, nickname, backup_eligible, backed_up, transports, created_at, last_used_at FROM admin_wa_credentials WHERE bnet_id = ?1 AND rp_id = ?2 AND revoked_at IS NULL ORDER BY created_at')
    .bind(s.bnet_id, rpOf(env)).all();
  return json({ credentials: r.results.map(c => ({ id: c.cred_id, nickname: c.nickname, state: stateOf(c.backup_eligible, c.backed_up), transports: transportsOf(c.transports),
    createdAt: c.created_at, lastUsedAt: c.last_used_at, current: c.cred_id === s.wa_cred })) });
}
export async function revokeStepUps(deps, env, s){
  // the generation first: a passkey check already under way cannot write a step-up after this
  await env.DB.batch([env.DB.prepare('UPDATE admin_wa_users SET gen = gen + 1 WHERE bnet_id = ?1').bind(s.bnet_id),
    env.DB.prepare('UPDATE sessions SET wa_at = NULL, wa_cred = NULL, wa_sub = NULL, wa_rp = NULL WHERE bnet_id = ?1').bind(s.bnet_id)]);
  await audit(deps, env, 'admin_wa_revoke', s.bnet_id, 'ok');
  return json({ ok: true });
}
