/* The Cloudflare Access application token on the admin routes (05I checkpoint 3). Access, placed in front of /admin
   and /api/admin with Independent MFA, adds a signed token to each request. It is accepted only when every check
   passes: RS256 signature by a key the team's certificate address publishes, the configured team as issuer, the
   application's audience tag, not expired, not issued in the future, issued within the last hour, an application
   token for an allowed e-mail, and a nonempty subject. The answer is the verified identity, never an MFA verdict:
   Independent MFA leaves amr empty (docs/05i-checkpoint-5-review.md section 21) and the second factor this app
   verifies itself is the WebAuthn step-up (webauthn.js). Neither amr nor any audience setting can stand in for it;
   the attested audience path (sections 22 to 25) is retired (docs/05i-webauthn-design.md section 12). */
import { unb64 } from './util.js';

export const MAX_AGE = 60 * 60e3, SKEW = 60e3;
const TEAM = /^[a-z0-9][a-z0-9-]{0,62}\.cloudflareaccess\.com$/;
export function accessConfig(env){
  const team = String(env.ACCESS_TEAM_DOMAIN || ''), aud = String(env.ACCESS_AUD || '');
  const emails = String(env.ADMIN_ACCESS_EMAILS || '').split(',').map(x => x.trim().toLowerCase()).filter(x => /^[^\s@,]+@[^\s@,]+$/.test(x));
  return TEAM.test(team) && /^[A-Za-z0-9_-]{16,128}$/.test(aud) && emails.length ? { team, aud, emails } : null;
}
export const part = s => JSON.parse(new TextDecoder().decode(unb64(s)));
// the verified identity { iss, sub, email } for a fully valid token; any doubt is null
export async function verifyAccess(deps, env, req){
  const cfg = accessConfig(env);
  if (!cfg) return null;
  try {
    const token = req.headers.get('Cf-Access-Jwt-Assertion') || '';
    if (!token || token.length > 8192) return null;
    const [h, p, sig, extra] = token.split('.');
    if (!h || !p || !sig || extra !== undefined) return null;
    const head = part(h), body = part(p), now = deps.now();
    if (head.alg !== 'RS256' || typeof head.kid !== 'string') return null;
    const iss = 'https://' + cfg.team;
    if (body.iss !== iss) return null;
    if (!(Array.isArray(body.aud) ? body.aud : [body.aud]).includes(cfg.aud)) return null;
    if (!Number.isFinite(body.exp) || body.exp * 1000 <= now) return null;
    if (body.nbf !== undefined && !(Number.isFinite(body.nbf) && body.nbf * 1000 <= now + SKEW)) return null;
    if (!Number.isFinite(body.iat) || body.iat * 1000 > now + SKEW || now - body.iat * 1000 > MAX_AGE) return null;
    if (body.type !== 'app' || typeof body.email !== 'string' || !cfg.emails.includes(body.email.toLowerCase())) return null;
    if (typeof body.sub !== 'string' || !body.sub || body.sub.length > 256) return null;
    // the team's published keys, from the configured address only, and the signature itself
    const r = await deps.fetch(iss + '/cdn-cgi/access/certs', { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000) });
    if (r.status !== 200) return null;
    const jwk = ((await r.json()).keys || []).find(k => k.kid === head.kid && k.kty === 'RSA');
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    if (await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64(sig), new TextEncoder().encode(h + '.' + p)) !== true) return null;
    return { iss, sub: body.sub, email: body.email.toLowerCase() };
  } catch { return null; }
}
