/* Second factor evidence for the admin routes: the Cloudflare Access application token (05I checkpoint 3). Approved
   for local, mocked implementation only: no Access application exists.

   Access, placed in front of /admin and /api/admin, adds a signed token to each request. It is accepted only when every
   check passes: RS256 signature by a key the team's certificate address publishes, the configured team as issuer, the
   application's audience tag, not expired, not issued in the future, issued within the last hour, an application token
   for an allowed e-mail, and an authentication method claim (amr, RFC 8176) that shows multi factor sign-in: "mfa", or
   a security key ("hwk", "swk"). A password, a text message or a one time code alone is not accepted.

   Cloudflare's documentation says some identity providers' methods are added to the token but does not name the claim.
   This reads `amr` and refuses a token without it. Staging must confirm what a real token carries before the dashboard
   is relied on; until then a missing claim keeps it closed. */
import { unb64 } from './util.js';

export const MAX_AGE = 60 * 60e3, SKEW = 60e3;
const STRONG = ['mfa', 'hwk', 'swk'];
const TEAM = /^[a-z0-9][a-z0-9-]{0,62}\.cloudflareaccess\.com$/;
export function accessConfig(env){
  const team = String(env.ACCESS_TEAM_DOMAIN || ''), aud = String(env.ACCESS_AUD || '');
  const emails = String(env.ADMIN_ACCESS_EMAILS || '').split(',').map(x => x.trim().toLowerCase()).filter(x => /^[^\s@,]+@[^\s@,]+$/.test(x));
  return TEAM.test(team) && /^[A-Za-z0-9_-]{16,128}$/.test(aud) && emails.length ? { team, aud, emails } : null;
}
const part = s => JSON.parse(new TextDecoder().decode(unb64(s)));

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
    if (!Array.isArray(body.amr) || !body.amr.some(m => STRONG.includes(m))) return false;
    // the team's published keys, from the configured address only
    const r = await deps.fetch(iss + '/cdn-cgi/access/certs', { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000) });
    if (r.status !== 200) return false;
    const jwk = ((await r.json()).keys || []).find(k => k.kid === head.kid && k.kty === 'RSA');
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64(sig), new TextEncoder().encode(h + '.' + p)) === true;
  } catch { return false; }
}
