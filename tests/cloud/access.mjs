// A mocked Cloudflare Access team for the tests: its own RSA keys, the certificate address and application tokens.
// No real Access application, identity provider or Cloudflare account exists.
import { webcrypto } from 'node:crypto';
const b64 = x => Buffer.from(x).toString('base64url');
export const TEAM = 'test-team.cloudflareaccess.com', AUD = 'a'.repeat(32) + 'b'.repeat(32), EMAIL = 'owner@example.test';
export const accessEnv = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ADMIN_ACCESS_EMAILS: EMAIL };
/* Which mocked host an outbound request is for, by strict URL parsing (never a substring check): 'certs' only for
   exactly https://<TEAM>/cdn-cgi/access/certs (no port, credentials, query or fragment), 'team' for any other URL on
   the team host, 'cloudflare-api' for api.cloudflare.com, null for anything else, malformed URLs included. */
export function accessTarget(u){
  let x; try { x = new URL(String(u)); } catch { return null; }
  if (x.protocol !== 'https:' || x.port !== '' || x.username || x.password) return null;
  if (x.hostname === TEAM) return x.pathname === '/cdn-cgi/access/certs' && !x.search && !x.hash ? 'certs' : 'team';
  if (x.hostname === 'api.cloudflare.com') return 'cloudflare-api';
  return null;
}
const makeKey = () => webcrypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);

export async function accessTeam(){
  const keys = await makeKey(), other = await makeKey(), kid = 'kid-test-1';
  const jwk = Object.assign(await webcrypto.subtle.exportKey('jwk', keys.publicKey), { kid, alg: 'RS256', use: 'sig' });
  const T = {
    calls: 0, down: null, jwk, privateJwk: await webcrypto.subtle.exportKey('jwk', keys.privateKey),
    certs(){ T.calls++; if (T.down) return T.down(); return new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'Content-Type': 'application/json' } }); },
    // claims and header may override anything; sign: 'ok' | 'other' key | 'none'
    async token(now, claims = {}, header = {}, sign = 'ok'){
      const s = Math.floor(now / 1000);
      const body = Object.assign({ iss: 'https://' + TEAM, aud: [AUD], exp: s + 3600, iat: s - 10, nbf: s - 10, type: 'app', email: EMAIL, sub: 'user-1', amr: ['pwd', 'mfa'] }, claims);
      for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
      const head = Object.assign({ alg: 'RS256', kid, typ: 'JWT' }, header);
      const input = b64(JSON.stringify(head)) + '.' + b64(JSON.stringify(body));
      if (sign === 'none') return input + '.';
      const sig = await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', sign === 'other' ? other.privateKey : keys.privateKey, new TextEncoder().encode(input));
      return input + '.' + b64(new Uint8Array(sig));
    }
  };
  return T;
}
