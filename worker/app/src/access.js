/* Second factor evidence for the admin routes: the Cloudflare Access application token (05I checkpoint 3). Approved
   for local, mocked implementation only: no Access application exists.

   Access, placed in front of /admin and /api/admin, adds a signed token to each request. It is accepted only when every
   check passes: RS256 signature by a key the team's certificate address publishes, the configured team as issuer, the
   application's audience tag, not expired, not issued in the future, issued within the last hour, an application token
   for an allowed e-mail, and MFA evidence (next paragraph). A password, a text message or a one time code alone is
   never accepted as MFA evidence, by either path below.

   MFA evidence is one of two independent things, never conflated (checkpoint 5, section 21 and 22):
   1. amr (RFC 8176) containing "mfa", a security key ("hwk") or a platform key ("swk"). Cloudflare documents this
      as something Access reads from an identity provider; staging found it empty after a real Independent MFA
      (TOTP) login (section 21.1), confirmed as an open, undocumented gap in Cloudflare's own product (section
      21.3), not a defect here.
   2. The attested audience path (section 22): accepted only when ADMIN_AUD_ATTESTED_MFA is the literal secret
      value "true" AND a mandatory, read only policy check (policyMfaConfirmed below) passes right now. This is
      never "amr is empty, so assume MFA": an empty amr on any other audience, or on this one without both the
      attestation and a passing policy check, still refuses exactly as before. If the policy check's own
      configuration is missing or it cannot reach Cloudflare's API, this path is disabled entirely; it never
      falls back to trusting the audience alone. */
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

/* Read only Cloudflare policy verification (checkpoint 5, section 22.4), mandatory whenever the attested audience
   path is used. Narrowest supported token: "Access: Apps and Policies Read" (that alone covers both calls below;
   no write, edit or revoke scope). A short, in memory cache bounds how often Cloudflare's API is called; nothing
   here is written to D1 or any durable store, and an isolate restart simply re-checks on the next request.
   Any doubt is false: a missing credential, a network failure, a timeout, a non-200 answer, an unexpected shape,
   a disabled policy, an empty allowed_authenticators list, a bypass decision, or identity provider AMR matching
   turned back on (which could let a plain IdP otp substitute for Independent MFA again) all refuse. */
export const DRIFT_CACHE_MS = 5 * 60e3, DRIFT_TIMEOUT = 5000;
let driftCache = null; // { at, ok } — module scope: one admin audience, cleared on every isolate restart
export function driftConfig(env){
  const token = String(env.ACCESS_POLICY_CHECK_TOKEN || ''), account = String(env.ACCESS_ACCOUNT_ID || ''), app = String(env.ACCESS_APP_ID || '');
  return /^[A-Za-z0-9_-]{30,}$/.test(token) && /^[0-9a-f]{32}$/i.test(account) && /^[0-9a-f-]{8,64}$/i.test(app) ? { token, account, app } : null;
}
async function cfApi(deps, token, path){
  try {
    const r = await deps.fetch('https://api.cloudflare.com/client/v4' + path, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(DRIFT_TIMEOUT), headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } });
    if (r.status !== 200) return null;
    const j = await r.json();
    return j && j.success === true && j.result !== undefined ? j.result : null;
  } catch { return null; }
}
// exported for tests (reset the module level cache between cases); never called from application logic
export function resetDriftCache(){ driftCache = null; }
export async function policyMfaConfirmed(deps, env){
  const cfg = driftConfig(env);
  if (!cfg) return false;
  const now = deps.now();
  if (driftCache && now - driftCache.at < DRIFT_CACHE_MS) return driftCache.ok;
  const ok = await (async () => {
    const org = await cfApi(deps, cfg.token, '/accounts/' + cfg.account + '/access/organizations');
    if (!org || typeof org !== 'object') return false;
    const orgMfa = org.mfa_config;
    if (!orgMfa || typeof orgMfa !== 'object') return false;
    if (!Array.isArray(orgMfa.allowed_authenticators) || !orgMfa.allowed_authenticators.includes('totp')) return false;
    if (orgMfa.amr_matching_enabled === true) return false; // identity provider AMR matching would reopen the gap this path exists to close
    const policies = await cfApi(deps, cfg.token, '/accounts/' + cfg.account + '/access/apps/' + cfg.app + '/policies');
    if (!Array.isArray(policies) || !policies.length) return false;
    let anyMfaRequired = false;
    for (const p of policies){
      if (!p || typeof p !== 'object') return false;
      if (p.decision === 'bypass') return false; // a bypass policy could let a request through with no MFA at all
      const pm = p.mfa_config;
      if (pm && typeof pm === 'object'){
        if (pm.mfa_disabled === true) return false;
        if (Array.isArray(pm.allowed_authenticators) && pm.allowed_authenticators.length) anyMfaRequired = true;
      }
    }
    return anyMfaRequired || (Array.isArray(orgMfa.allowed_authenticators) && orgMfa.allowed_authenticators.length > 0 && org.mfa_required_for_all_apps === true);
  })().catch(() => false);
  driftCache = { at: now, ok };
  return ok;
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
    const amrOk = hasStrongAmr(body.amr);
    if (!amrOk){
      // the attested audience path: mandatory, passing policy verification; never a fallback on amr being merely absent
      if (env.ADMIN_AUD_ATTESTED_MFA !== 'true') return false;
      if (!(await policyMfaConfirmed(deps, env))) return false;
    }
    // the team's published keys, from the configured address only — required either way
    const r = await deps.fetch(iss + '/cdn-cgi/access/certs', { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000) });
    if (r.status !== 200) return false;
    const jwk = ((await r.json()).keys || []).find(k => k.kid === head.kid && k.kty === 'RSA');
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64(sig), new TextEncoder().encode(h + '.' + p)) === true;
  } catch { return false; }
}
