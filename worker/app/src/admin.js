// The gate every admin page, data and action route must pass, before any handler is chosen. Order: session (401),
// server side allow list of Bungie.net ids (403), fresh sign-in (403), a verified Cloudflare Access token with a
// nonempty subject (403; Access enforces Independent MFA at the edge), then the Worker's own WebAuthn step-up (403
// webauthn_required, webauthn.js). A Bungie sign-in says nothing about multi factor authentication, a request header
// claiming it is not evidence, and neither the token's amr claim nor any audience setting replaces the step-up
// (05I, docs/05i-webauthn-design.md). Without Access configured, nothing passes.
import { HttpError, sha256 } from './util.js';
import { readSession } from './sessions.js';
import { audit } from './audit.js';
import { accessConfig, accessReason } from './access.js';
import { stepUpValid } from './webauthn.js';

/* The console has exactly one address: /admin (no trailing slash). "/admin/" and the tracking or build parameters people paste or
   share (utm_*, fbclid, gclid, ..., v, b) redirect permanently to it; every other parameter is kept, so nothing an authentication
   step needs is dropped (the Access and Bungie callbacks are handled elsewhere before this page is reached). A redirect reveals
   nothing, so it runs before the gate. The fragment (#/health) never reaches the server. */
export const TRACKING_PARAM = /^(utm_[a-z0-9_]+|fbclid|gclid|gbraid|wbraid|dclid|msclkid|mc_cid|mc_eid|igshid|yclid|_ga|_gl|ref_src|v|b)$/i;
export function canonicalAdmin(url){
  if (url.pathname !== '/admin' && url.pathname !== '/admin/') return null;
  const keep = new URLSearchParams(); let changed = url.pathname === '/admin/';
  for (const [k, v] of url.searchParams){ if (TRACKING_PARAM.test(k)) changed = true; else keep.append(k, v); }
  if (!changed) return null;
  const q = keep.toString();
  return '/admin' + (q ? '?' + q : '');
}
export const isAdminPath = p => /(^|\/)admin(\/|$|\.)/i.test(decodeSafe(p).replace(/\/{2,}/g, '/'));
function decodeSafe(p){ try { return decodeURIComponent(p); } catch { return p; } }

/* The only admin routes that work without a step-up, each still behind the session, owner, freshness and Access
   checks above it (and, for /api/admin/*, the CSRF header and same origin checks in adminapi.js and app.js): the
   static dashboard shell, which carries no data, and the passkey routes that create a step-up or an enrollment. */
export const STEPUP_EXEMPT = [
  ['GET', '/admin'], ['GET', '/admin/app.js'], ['GET', '/admin/app.css'],
  ['GET', '/api/admin/session'], ['GET', '/admin/art/d2cc-guardians.webp'], ['GET', '/api/admin/wa/status'], ['POST', '/api/admin/wa/options'], ['POST', '/api/admin/wa/verify']];
export const stepUpExempt = (method, path) => STEPUP_EXEMPT.some(([m, p]) => m === method && p === path);
const identityOk = id => !!id && typeof id === 'object' && typeof id.iss === 'string' && !!id.iss && typeof id.sub === 'string' && !!id.sub && id.sub.length <= 256;

export async function requireAdmin(deps, env, req, path){
  const s = await readSession(deps, env, req);
  if (!s) throw new HttpError(401, 'signin_required');
  const allow = String(env.ADMIN_BNET_IDS || '').split(',').map(x => x.trim()).filter(x => /^\d+$/.test(x));
  const deny = async (code, outcome, reason) => { await audit(deps, env, 'admin_denied', s.bnet_id, outcome || code); const e = new HttpError(403, code); if (reason) e.reason = reason; throw e; };
  if (!allow.includes(s.bnet_id)) await deny('not_admin');
  if (!s.fresh) await deny('fresh_signin_required');
  // deps.verifyAccess answers the verified Access identity ({iss, sub, email}) or null (access.js): anything else denies
  const id = await deps.verifyAccess(req, env, s);
  if (!identityOk(id)){ const r = accessReason(req); await deny(accessConfig(env) ? 'access_required' : 'access_unavailable', r, r); }
  s.access = id;
  s.accessSub = await sha256('d2rc.access|' + id.iss + '|' + id.sub);
  s.stepUp = await stepUpValid(deps, env, s);
  if (!s.stepUp && !stepUpExempt(req.method, path)) await deny('webauthn_required');
  return s;
}
