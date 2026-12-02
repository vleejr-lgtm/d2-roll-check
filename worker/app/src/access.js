/* Second factor evidence for the admin routes: the Cloudflare Access application token (05I checkpoint 3). Approved
   for local, mocked implementation only: no Access application exists.

   Access, placed in front of /admin and /api/admin, adds a signed token to each request. It is accepted only when every
   check passes: RS256 signature by a key the team's certificate address publishes, the configured team as issuer, the
   application's audience tag, not expired, not issued in the future, issued within the last hour, an application token
   for an allowed e-mail, and MFA evidence (next paragraph). A password, a text message or a one time code alone is
   never accepted as MFA evidence, by either path below. The signature is verified before either path is even
   consulted (checkpoint 5, independent review round): an invalid signature never triggers the policy check's own
   outbound calls.

   MFA evidence is one of two independent things, never conflated (checkpoint 5, sections 21 to 25):
   1. amr (RFC 8176) containing "mfa", a security key ("hwk") or a platform key ("swk"). Cloudflare documents this
      as something Access reads from an identity provider; staging found it empty after a real Independent MFA
      (TOTP) login (section 21.1), an open, undocumented gap in Cloudflare's own product (section 21.3).
   2. The attested audience path (sections 22, 24, 25): accepted only when ADMIN_AUD_ATTESTED_MFA is the literal
      secret value "true" AND a mandatory, read only configuration check (policyMfaConfirmed below) passes right
      now AND the token was issued after the configuration it relies on last changed. This is configuration
      evidence, not proof that this login completed MFA: it shows only that Access was configured to demand
      Independent MFA before minting a token for this audience. An empty amr on any other audience, or on this one
      without all three, still refuses exactly as before. Clearing ADMIN_AUD_ATTESTED_MFA disables only this second
      path; the first, amr based path is unconditional and keeps working on its own. */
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

/* Read only Cloudflare configuration check (checkpoint 5, section 22.4, corrected in sections 24 and 25), mandatory
   whenever the attested audience path is used. Every field below is from Cloudflare's published OpenAPI schema
   (cloudflare/api-schemas, read Dec 1 2026, section 25.2), never invented. Calls and the permission each needs
   (the schema's own x-api-token-group lists):
   - GET /accounts/{a}/access/apps/{id}                 "Access: Apps and Policies Read"
   - GET /accounts/{a}/access/apps/{id}/policies        "Access: Apps and Policies Read"
   - GET /accounts/{a}/access/organizations             "Access: Organizations Read" (NOT covered by the line above)
   One token with those two read groups and nothing else; no write, edit or revoke group.

   One narrow, owner only configuration is supported, nothing is generalized (section 25.3):
   - Application: the one configured id, its own aud equal to ACCESS_AUD, type self_hosted, exactly two public
     destinations, "<APP_ORIGIN host>/admin" and "<host>/api/admin" (a public uri covers its subpaths), no
     overrides, no other destination property or type, domain one of the two; token lifetime (session_duration,
     documented default 24h when absent) at most one hour; no WARP authentication, OPTIONS bypass, cloudflared
     auto authentication, clientless isolation URL, OAuth server or service token header.
   - Exactly one policy of any kind on the application: decision allow, no cross account resolution, its own
     session_duration (if set) at most one hour; the list must be provably complete (page 1, count, total_count
     and total_pages agree with the array actually returned) and agree with the application's embedded list.
   - Independent MFA, using Cloudflare's documented semantics (Policy > Application > Organization; a lower level
     that is not set inherits; "Disable MFA" at the application or a matching policy skips MFA, and a policy
     cannot re-enable MFA the application disabled): the organization applies its MFA settings to all
     applications (mfa_required_for_all_apps true) with at least one browser authenticator and an MFA session
     duration; no level disables MFA (mfa_disabled must be absent or exactly false); every allowed_authenticators
     list that is set is non-empty and holds only documented methods; EVERY MFA session_duration that is set, at
     any level, is at most one hour (so it does not matter which level wins); identity provider AMR matching is
     off (amr_matching_session_duration absent: "0m" still matches, on every login).
   - Freshness: the decision carries notBefore, the latest updated_at of the application, the policy and the
     organization. verifyAccess refuses a token issued before it, so a token minted before MFA was enforced, or
     under any earlier configuration, never passes (section 25.4).
   Anything missing, malformed, of the wrong type, or outside this shape refuses: it is never resolved further. */
export const DRIFT_CACHE_MS = 5 * 60e3, DRIFT_TIMEOUT = 5000;
export const ADMIN_SESSION_MAX = MAX_AGE; // the approved admin session: one hour
const CHECK_VERSION = 'access-check-3';  // bump when the rules change: part of the cache key
export const ADMIN_PATHS = ['/admin', '/api/admin'];
const WEB_AUTH = ['totp', 'biometrics', 'security_key'], INFRA_AUTH = ['piv_key', 'ssh_fido2_key'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let driftCache = null;    // { key, at, result } — a settled, cache-bound decision
let driftInFlight = null; // { key, promise } — coalesces concurrent checks for the same exact configuration
export function driftConfig(env){
  const token = String(env.ACCESS_POLICY_CHECK_TOKEN || ''), account = String(env.ACCESS_ACCOUNT_ID || ''), app = String(env.ACCESS_APP_ID || '');
  const host = adminHost(env.APP_ORIGIN);
  return /^[A-Za-z0-9_-]{30,}$/.test(token) && /^[0-9a-f]{32}$/i.test(account) && UUID.test(app) && host ? { token, account, app: app.toLowerCase(), host } : null;
}
// the canonical admin hostname from APP_ORIGIN: https, no port, credentials, path, query or fragment; else null
export function adminHost(origin){
  let u; try { u = new URL(String(origin || '')); } catch { return null; }
  if (u.protocol !== 'https:' || u.port !== '' || u.username || u.password || u.pathname !== '/' || u.search || u.hash) return null;
  const h = u.hostname.toLowerCase();
  return /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(h) ? h : null;
}
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const isSet = x => x !== undefined && x !== null;
const flagOn = x => isSet(x) && x !== false; // a boolean flag that is present and anything but false counts as on
// Cloudflare's token lifetimes: "300ms", "2h45m" (units ns, us/µs, ms, s, m, h). Milliseconds, or null.
export function parseDuration(s){
  if (typeof s !== 'string' || !s || s.length > 64) return null;
  const U = { ns: 1e-6, us: 1e-3, 'µs': 1e-3, 'μs': 1e-3, ms: 1, s: 1e3, m: 60e3, h: 3600e3 };
  const re = /(\d+(?:\.\d+)?)(ns|us|µs|μs|ms|s|m|h)/y; let pos = 0, total = 0;
  while (pos < s.length){ re.lastIndex = pos; const m = re.exec(s); if (!m) return null; total += parseFloat(m[1]) * U[m[2]]; pos = re.lastIndex; }
  return Number.isFinite(total) ? total : null;
}
// MFA session durations: "Must be in minutes (m) or hours (h)", e.g. "5m", "24h". Milliseconds, or null.
export function parseMfaDuration(s){
  const m = typeof s === 'string' && /^(?:(\d{1,6})h)?(?:(\d{1,8})m)?$/.exec(s);
  return m && (m[1] || m[2]) ? (+(m[1] || 0)) * 3600e3 + (+(m[2] || 0)) * 60e3 : null;
}
const tsMs = x => { const t = typeof x === 'string' ? Date.parse(x) : NaN; return Number.isFinite(t) ? t : null; };
// one public destination uri, canonicalized (host lowercased, path exact); null for wildcards, schemes, ports,
// queries, fragments, encodings, credentials or whitespace
function canonUri(u){
  if (typeof u !== 'string' || /[\s*?#%:@\\]/.test(u)) return null;
  const i = u.indexOf('/');
  return i > 0 ? u.slice(0, i).toLowerCase() + u.slice(i) : null;
}
export function destinationsOk(app, host){
  const want = new Set(ADMIN_PATHS.map(p => host + p)), seen = new Set(), d = app.destinations;
  if (!Array.isArray(d) || d.length !== want.size) return false;
  for (const x of d){
    if (!isObj(x) || x.type !== 'public') return false; // private, worker, all_workers, MCP... or an unknown type: refused
    if (Object.keys(x).some(k => k !== 'type' && k !== 'uri' && k !== 'overrides')) return false; // never drop a property silently
    if (isSet(x.overrides) && !(Array.isArray(x.overrides) && x.overrides.length === 0)) return false; // any override (behavior "public" bypasses Access)
    const u = canonUri(x.uri);
    if (!u || !want.has(u) || seen.has(u)) return false;
    seen.add(u);
  }
  return seen.size === want.size && want.has(canonUri(app.domain));
}
// one level's mfa_config: {set: false} when not set (inherits), {set: true} when valid, null when it disables MFA or
// is malformed. authSet lists the documented methods allowed at that level.
function mfaLevel(m, authSet){
  if (!isSet(m)) return { set: false };
  if (!isObj(m)) return null;
  if (isSet(m.mfa_disabled) && m.mfa_disabled !== false) return null;
  if (isSet(m.allowed_authenticators)){
    const a = m.allowed_authenticators;
    if (!Array.isArray(a) || !a.length || !a.every(x => authSet.includes(x)) || !a.some(x => WEB_AUTH.includes(x))) return null;
  }
  if (isSet(m.session_duration)){ const d = parseMfaDuration(m.session_duration); if (d === null || d > ADMIN_SESSION_MAX) return null; }
  return { set: true };
}
function tokenLifetimeOk(s, required){
  if (!isSet(s)) return !required; // the application's own value is required: its documented default is 24h
  const d = parseDuration(s);
  return d !== null && d <= ADMIN_SESSION_MAX;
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
    return isObj(j) && j.success === true ? j : null;
  } catch { return null; }
}
const cfResult = async (deps, token, path) => { const j = await cfApiFull(deps, token, path); return j && isObj(j.result) ? j.result : null; };
// exported for tests (reset the module level cache between cases); never called from application logic
export function resetDriftCache(){ driftCache = null; driftInFlight = null; }

const NO = { ok: false };
async function runDriftCheck(deps, drift, cfg){
  const base = '/accounts/' + drift.account + '/access/';
  // 1. the application, fetched by id: bind id, audience and type before trusting anything else about it
  const app = await cfResult(deps, drift.token, base + 'apps/' + drift.app);
  if (!app || typeof app.id !== 'string' || app.id.toLowerCase() !== drift.app) return NO;
  if (typeof app.aud !== 'string' || app.aud !== cfg.aud || app.type !== 'self_hosted') return NO;
  if (!destinationsOk(app, drift.host)) return NO;
  // other ways in, or other token minting routes, on this application
  if (flagOn(app.options_preflight_bypass) || flagOn(app.skip_interstitial) || flagOn(app.use_clientless_isolation_app_launcher_url)) return NO;
  if (isSet(app.oauth_configuration) && !(isObj(app.oauth_configuration) && app.oauth_configuration.enabled === false)) return NO;
  if (isSet(app.read_service_tokens_from_header) && app.read_service_tokens_from_header !== '') return NO;
  if (!tokenLifetimeOk(app.session_duration, true)) return NO;
  const appMfa = mfaLevel(app.mfa_config, WEB_AUTH);
  if (!appMfa) return NO;
  // 2. the organization
  const org = await cfResult(deps, drift.token, base + 'organizations');
  if (!org) return NO;
  // WARP authentication: the application's own setting "always overrides the organization setting"
  if (flagOn(isSet(app.allow_authenticate_via_warp) ? app.allow_authenticate_via_warp : org.allow_authenticate_via_warp)) return NO;
  const om = org.mfa_config;
  if (org.mfa_required_for_all_apps !== true || !isObj(om)) return NO;
  if (!Array.isArray(om.allowed_authenticators) || !isSet(om.session_duration)) return NO;
  if (!mfaLevel(om, WEB_AUTH.concat(INFRA_AUTH))) return NO;
  if (isSet(om.amr_matching_session_duration)) return NO; // identity provider AMR matching on, for any duration
  // 3. the policies: exactly one, of any kind, provably the complete list
  const pol = await cfApiFull(deps, drift.token, base + 'apps/' + drift.app + '/policies?page=1&per_page=50');
  if (!pol || !Array.isArray(pol.result)) return NO;
  const list = pol.result, info = pol.result_info;
  if (!isObj(info) || info.page !== 1 || info.count !== list.length || info.total_count !== list.length) return NO;
  if (isSet(info.total_pages) && info.total_pages !== 1) return NO;
  if (isSet(info.per_page) && !(Number.isInteger(info.per_page) && info.per_page >= list.length)) return NO;
  if (list.length !== 1) return NO;
  const p = list[0];
  if (!isObj(p) || typeof p.id !== 'string' || !p.id || p.decision !== 'allow') return NO;
  if (isSet(p.policy_resolution_account_id) && p.policy_resolution_account_id !== '') return NO;
  if (isSet(p.connection_rules)) return NO; // infrastructure applications only
  if (!tokenLifetimeOk(p.session_duration, false)) return NO;
  if (!mfaLevel(p.mfa_config, WEB_AUTH)) return NO;
  if (isSet(app.policies)){ // the application's own embedded list must agree
    const e = app.policies;
    if (!Array.isArray(e) || e.length !== 1 || !isObj(e[0]) || e[0].id !== p.id || e[0].decision !== 'allow') return NO;
  }
  const times = [tsMs(app.updated_at), tsMs(p.updated_at), tsMs(org.updated_at)];
  if (times.some(t => t === null)) return NO;
  return { ok: true, notBefore: Math.max(...times) };
}

// { ok: true, notBefore } or { ok: false }; never throws
export async function policyMfaConfirmed(deps, env, cfg){
  const drift = driftConfig(env);
  if (!drift) return NO;
  // every value the decision depends on is in the key: never a decision made under another configuration
  const key = [CHECK_VERSION, drift.account, drift.app, cfg.aud, cfg.team, drift.host, (await sha256Hex(drift.token)).slice(0, 16)].join('|');
  const now = deps.now();
  if (driftCache && driftCache.key === key && now - driftCache.at < DRIFT_CACHE_MS) return driftCache.result;
  if (driftInFlight && driftInFlight.key === key) return driftInFlight.promise;
  const promise = runDriftCheck(deps, drift, cfg).catch(() => NO).then(result => {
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
    const pc = await policyMfaConfirmed(deps, env, cfg);
    // issued after the configuration it relies on last changed: never a token minted before MFA was enforced
    return pc.ok === true && Number.isFinite(pc.notBefore) && body.iat * 1000 > pc.notBefore;
  } catch { return false; }
}
