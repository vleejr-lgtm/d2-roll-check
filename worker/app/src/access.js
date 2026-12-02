/* Second factor evidence for the admin routes: the Cloudflare Access application token (05I checkpoint 3). Approved
   for local, mocked implementation only: no Access application exists.

   Access, placed in front of /admin and /api/admin, adds a signed token to each request. It is accepted only when every
   check passes: RS256 signature by a key the team's certificate address publishes, the configured team as issuer, the
   application's audience tag, not expired, not issued in the future, issued within the last hour, an application token
   for an allowed e-mail, and MFA evidence (next paragraph). A password, a text message or a one time code alone is
   never accepted as MFA evidence, by either path below. The signature is verified before either path is even
   consulted (checkpoint 5, independent review round): an invalid signature never triggers the policy check's own
   outbound calls.

   MFA evidence is one of two independent things, never conflated (checkpoint 5, section 21, 22 and the
   independent review that followed it):
   1. amr (RFC 8176) containing "mfa", a security key ("hwk") or a platform key ("swk"). Cloudflare documents this
      as something Access reads from an identity provider; staging found it empty after a real Independent MFA
      (TOTP) login (section 21.1), confirmed as an open, undocumented gap in Cloudflare's own product (section
      21.3), not a defect here.
   2. The attested audience path (section 22, corrected in section 24): accepted only when ADMIN_AUD_ATTESTED_MFA
      is the literal secret value "true" AND a mandatory, read only policy check (policyMfaConfirmed below)
      passes right now, bound to this exact application id, audience, team and credential. This is never "amr is
      empty, so assume MFA": an empty amr on any other audience, or on this one without both the attestation and
      a passing policy check, still refuses exactly as before. If the policy check's own configuration is
      missing, ambiguous in any way, or it cannot reach Cloudflare's API, this path is disabled entirely; it
      never falls back to trusting the audience alone. Clearing ADMIN_AUD_ATTESTED_MFA disables only this second
      path; the first, amr based path is unconditional and keeps working on its own, exactly as before (it is
      just that Independent MFA alone does not currently populate amr, section 21). */
import { unb64 } from './util.js';

export const MAX_AGE = 60 * 60e3, SKEW = 60e3;
const STRONG = ['mfa', 'hwk', 'swk'];
const TEAM = /^[a-z0-9][a-z0-9-]{0,62}\.cloudflareaccess\.com$/;
export function accessConfig(env){
  const team = String(env.ACCESS_TEAM_DOMAIN || ''), aud = String(env.ACCESS_AUD || '');
  const emails = String(env.ADMIN_ACCESS_EMAILS || '').split(',').map(x => x.trim().toLowerCase()).filter(x => /^[^\s@,]+@[^\s@,]+$/.test(x));
  return TEAM.test(team) && /^[A-Za-z0-9_-]{16,128}$/.test(aud) && emails.length ? { team, aud, emails } : null;
}
export const part = s => JSON.parse(new TextDecoder().decode(unb64(s)));
export const hasStrongAmr = amr => Array.isArray(amr) && amr.some(m => STRONG.includes(m));
// evidence type for display only (checkpoint 5, section 22.5): never consulted for the authorization decision
// itself, so a defect here can show the wrong label but can never open or close the gate.
export function mfaEvidenceLabel(token){
  try { return hasStrongAmr(part(String(token || '').split('.')[1] || '').amr) ? 'amr' : 'attested-audience'; }
  catch { return 'attested-audience'; }
}

/* Read only Cloudflare policy verification (checkpoint 5, section 22.4, corrected section 24), mandatory whenever
   the attested audience path is used. Narrowest supported token: "Access: Apps and Policies Read" (confirmed to
   cover every call below: the application itself, the organization, and the application's policies; no write,
   edit or revoke scope). Deliberately narrow, not a universal Access policy evaluator (an independent review's
   own instruction): supports exactly one shape — one self-hosted application, one granting (allow) policy, both
   requiring Independent MFA, nothing else matching this application. Anything outside that exact shape refuses,
   it is never resolved or generalized further.

   Binding (never assume an id and an audience are interchangeable): the application is fetched by its own id,
   and its own returned id, audience, and type are checked against the configured values before anything else is
   trusted from it. A cached decision is keyed to the account, application, audience, team, and a one way hash of
   the credential (never the credential itself), so a configuration change can never reuse a stale decision made
   under a different configuration.

   Any doubt is false: a missing or malformed credential, an id or audience mismatch, a network failure, a
   timeout, a non-200 answer, an unexpected or incomplete shape, a disabled policy, zero or more than one
   granting policy, a bypass or unrecognized policy decision, an unpaginated or incomplete policy list, a
   disabled MFA setting at any of the three levels (organization, application, policy), or identity provider AMR
   matching turned back on (which could let a plain IdP otp substitute for Independent MFA again) — every one of
   these refuses. Residual, undetected risk, stated plainly: a *different*, sibling Access application covering
   an overlapping path on the same hostname, with its own weaker policy, would not be seen by this check at all
   (it only ever looks at the one application named by ACCESS_APP_ID); this check is not a general audit of every
   Access application on the account. */
export const DRIFT_CACHE_MS = 5 * 60e3, DRIFT_TIMEOUT = 5000;
let driftCache = null;    // { key, at, result } — a settled, cache-bound decision
let driftInFlight = null; // { key, promise } — coalesces concurrent checks for the same exact configuration
export function driftConfig(env){
  const token = String(env.ACCESS_POLICY_CHECK_TOKEN || ''), account = String(env.ACCESS_ACCOUNT_ID || ''), app = String(env.ACCESS_APP_ID || '');
  return /^[A-Za-z0-9_-]{30,}$/.test(token) && /^[0-9a-f]{32}$/i.test(account) && /^[0-9a-f-]{8,64}$/i.test(app) ? { token, account, app } : null;
}
async function sha256Hex(s){
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}
// the full parsed body (never just .result): callers that need result_info (pagination) read it themselves
async function cfApiFull(deps, token, path){
  try {
    const r = await deps.fetch('https://api.cloudflare.com/client/v4' + path, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(DRIFT_TIMEOUT), headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } });
    if (r.status !== 200) return null;
    const j = await r.json();
    return j && j.success === true ? j : null;
  } catch { return null; }
}
const cfResult = async (deps, token, path) => { const j = await cfApiFull(deps, token, path); return j && j.result !== undefined ? j.result : null; };
// exported for tests (reset the module level cache between cases); never called from application logic
export function resetDriftCache(){ driftCache = null; driftInFlight = null; }

async function runDriftCheck(deps, env, drift, cfg){
  const base = '/accounts/' + drift.account + '/access/';
  // 1. the application itself, fetched by id: bind id, audience and type before trusting anything else about it
  const app = await cfResult(deps, drift.token, base + 'apps/' + drift.app);
  if (!app || typeof app !== 'object') return false;
  if (String(app.id || '') !== drift.app) return false;
  const appAud = Array.isArray(app.aud) ? app.aud[0] : app.aud;
  if (typeof appAud !== 'string' || appAud !== cfg.aud) return false;
  if (app.type !== 'self_hosted') return false;
  // protected destinations: this application must actually cover the admin paths it is relied on to protect
  // (field name not fully confirmed against Cloudflare's documentation; both known shapes are accepted, and an
  // unrecognized shape refuses rather than skipping the check)
  let host = '';
  try { host = new URL(String(env.APP_ORIGIN || '')).host; } catch { /* host stays empty below */ }
  const destStrings = Array.isArray(app.destinations) ? app.destinations.map(d => (d && (d.uri || d.hostname)) || '').filter(Boolean)
    : Array.isArray(app.self_hosted_domains) ? app.self_hosted_domains.filter(x => typeof x === 'string') : null;
  if (!host || !destStrings || !destStrings.length) return false;
  if (!destStrings.some(d => d.includes(host) && d.includes('/admin'))) return false;
  if (!destStrings.some(d => d.includes(host) && d.includes('/api/admin'))) return false;
  const appMfa = app.mfa_config;
  if (!appMfa || typeof appMfa !== 'object' || appMfa.mfa_disabled === true) return false;
  // 2. the organization level setting
  const org = await cfResult(deps, drift.token, base + 'organizations');
  if (!org || typeof org !== 'object') return false;
  const orgMfa = org.mfa_config;
  if (!orgMfa || typeof orgMfa !== 'object') return false;
  if (!Array.isArray(orgMfa.allowed_authenticators) || !orgMfa.allowed_authenticators.includes('totp')) return false;
  if (orgMfa.amr_matching_enabled === true) return false; // identity provider AMR matching would reopen the gap this path exists to close
  // 3. the application's own policies: a narrow, exact shape only — exactly one granting (allow) policy, and
  // Cloudflare's own pagination metadata confirmed complete (never silently accept a partial list)
  const polBody = await cfApiFull(deps, drift.token, base + 'apps/' + drift.app + '/policies');
  if (!polBody || !Array.isArray(polBody.result)) return false;
  const info = polBody.result_info;
  if (!info || typeof info !== 'object' || !Number.isFinite(+info.total_count) || !Number.isFinite(+info.count) || +info.total_count > +info.count) return false;
  let allowCount = 0, allowMfaOk = true;
  for (const pol of polBody.result){
    if (!pol || typeof pol !== 'object' || typeof pol.decision !== 'string') return false; // any unrecognized or unresolved (e.g. a bare reusable policy reference) shape refuses
    if (pol.decision === 'bypass' || pol.decision === 'non_identity') return false; // any bypass or service-auth-style decision anywhere on this application refuses outright
    if (pol.decision !== 'allow' && pol.decision !== 'deny') return false; // any other, unrecognized decision value refuses
    if (pol.decision !== 'allow') continue; // a deny-only rule grants nothing; irrelevant to MFA evidence
    allowCount++;
    const pm = pol.mfa_config;
    if (!pm || typeof pm !== 'object' || pm.mfa_disabled === true || !Array.isArray(pm.allowed_authenticators) || !pm.allowed_authenticators.length) allowMfaOk = false;
  }
  if (allowCount !== 1) return false; // the one, narrowly supported shape: exactly one granting policy, never more, never zero
  return allowMfaOk;
}

export async function policyMfaConfirmed(deps, env, cfg){
  const drift = driftConfig(env);
  if (!drift) return false;
  const key = drift.account + '|' + drift.app + '|' + cfg.aud + '|' + cfg.team + '|' + (await sha256Hex(drift.token)).slice(0, 16);
  const now = deps.now();
  if (driftCache && driftCache.key === key && now - driftCache.at < DRIFT_CACHE_MS) return driftCache.result;
  if (driftInFlight && driftInFlight.key === key) return driftInFlight.promise;
  const promise = runDriftCheck(deps, env, drift, cfg).catch(() => false).then(result => {
    driftCache = { key, at: deps.now(), result }; // always overwrites: a failed refresh never leaves a stale success in place
    if (driftInFlight && driftInFlight.key === key) driftInFlight = null;
    return result;
  });
  driftInFlight = { key, promise };
  return promise;
}

// true only for a fully valid token; any doubt is false
export async function verifyAccess(deps, env, req){
  const cfg = accessConfig(env);
  if (!cfg) return false;
  try {
    const token = req.headers.get('Cf-Access-Jwt-Assertion') || '';
    if (!token || token.length > 8192) return false;
    const [h, p, sig, extra] = token.split('.');
    if (!h || !p || !sig || extra !== undefined) return false;
    const head = part(h), body = part(p), now = deps.now();
    if (head.alg !== 'RS256' || typeof head.kid !== 'string') return false;
    const iss = 'https://' + cfg.team;
    if (body.iss !== iss) return false;
    if (!(Array.isArray(body.aud) ? body.aud : [body.aud]).includes(cfg.aud)) return false;
    if (!Number.isFinite(body.exp) || body.exp * 1000 <= now) return false;
    if (body.nbf !== undefined && !(Number.isFinite(body.nbf) && body.nbf * 1000 <= now + SKEW)) return false;
    if (!Number.isFinite(body.iat) || body.iat * 1000 > now + SKEW || now - body.iat * 1000 > MAX_AGE) return false;
    if (body.type !== 'app' || typeof body.email !== 'string' || !cfg.emails.includes(body.email.toLowerCase())) return false;
    // the team's published keys, from the configured address only, and the signature itself: verified before
    // either MFA evidence path is even consulted, so an invalid signature never triggers an outbound policy call
    const r = await deps.fetch(iss + '/cdn-cgi/access/certs', { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000) });
    if (r.status !== 200) return false;
    const jwk = ((await r.json()).keys || []).find(k => k.kid === head.kid && k.kty === 'RSA');
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const sigValid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64(sig), new TextEncoder().encode(h + '.' + p)) === true;
    if (!sigValid) return false;
    // only a cryptographically verified token ever reaches either MFA evidence path
    if (hasStrongAmr(body.amr)) return true;
    if (env.ADMIN_AUD_ATTESTED_MFA !== 'true') return false;
    return await policyMfaConfirmed(deps, env, cfg);
  } catch { return false; }
}
