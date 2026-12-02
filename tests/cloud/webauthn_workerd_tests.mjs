// The pinned passkey library inside workerd (05I, docs/05i-webauthn-design.md section 11): registration and
// authentication for ES256 (phone passkeys, security keys) and RS256 (Windows Hello on many TPMs), bundled the way the
// Worker is (tests/cloud/server.mjs) and run in Miniflare. The whole app path in workerd is e2e_cloud_admin.py.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { suite, Miniflare, convertV4MiniflareOptions, ORIGIN } from './harness.mjs';
import { authenticator, otherKey } from './passkey.mjs';
const { ok, done } = suite();
const require = createRequire(new URL('../../worker/app/package.json', import.meta.url));
const esbuild = require('esbuild');
const entry = `import { verifyRegistrationResponse, verifyAuthenticationResponse } from '@simplewebauthn/server';
const b64 = u => btoa(String.fromCharCode(...u)).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
const un = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export default { async fetch(req){
  const b = await req.json();
  try {
    if (b.kind === 'reg'){
      const r = await verifyRegistrationResponse({ response: b.response, expectedChallenge: b.challenge, expectedOrigin: b.origin, expectedRPID: b.rp, requireUserVerification: true, supportedAlgorithmIDs: [-7, -257] });
      return Response.json({ verified: r.verified, publicKey: b64(r.registrationInfo.credential.publicKey), counter: r.registrationInfo.credential.counter });
    }
    const r = await verifyAuthenticationResponse({ response: b.response, expectedChallenge: b.challenge, expectedOrigin: b.origin, expectedRPID: b.rp, requireUserVerification: true,
      credential: { id: b.response.id, publicKey: un(b.publicKey), counter: b.counter } });
    return Response.json({ verified: r.verified, userVerified: r.authenticationInfo.userVerified });
  } catch (e){ return Response.json({ error: String(e && e.message).slice(0, 200) }); }
} };`;
const out = await esbuild.build({ stdin: { contents: entry, resolveDir: fileURLToPath(new URL('../../worker/app/', import.meta.url)), loader: 'js' }, bundle: true, format: 'esm', platform: 'neutral',
  target: 'es2022', write: false, logLevel: 'silent', conditions: ['workerd', 'worker', 'browser'], mainFields: ['browser', 'module', 'main'] });
const mf = new Miniflare(convertV4MiniflareOptions({ cf: false, modules: true, script: out.outputFiles[0].text, compatibilityDate: '2026-11-01' }));
const call = async b => (await mf.dispatchFetch('http://x/', { method: 'POST', body: JSON.stringify(b) })).json();
const ch = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');

for (const [alg, name] of [[-7, 'ES256'], [-257, 'RS256']]){
  const A = authenticator({ alg, counter: 1 });
  let c = ch();
  const reg = await call({ kind: 'reg', response: A.create({ rp: { id: 'app.test' }, challenge: c }, ORIGIN), challenge: c, origin: ORIGIN, rp: 'app.test' });
  ok(reg.verified === true && reg.publicKey, name + ': registration verifies in workerd', reg);
  c = ch();
  const au = await call({ kind: 'auth', response: A.get({ rpId: 'app.test', challenge: c }, ORIGIN), challenge: c, origin: ORIGIN, rp: 'app.test', publicKey: reg.publicKey, counter: reg.counter });
  ok(au.verified === true && au.userVerified === true, name + ': authentication verifies in workerd', au);
  c = ch();
  const forged = await call({ kind: 'auth', response: A.get({ rpId: 'app.test', challenge: c }, ORIGIN, { key: alg === -7 ? otherKey() : undefined, uv: alg === -257 ? false : undefined }), challenge: c, origin: ORIGIN, rp: 'app.test', publicKey: reg.publicKey, counter: 99 });
  ok(forged.verified !== true, name + ': a wrong signature or missing UV is not verified in workerd', forged);
}
await mf.dispose();
process.exit(done() ? 1 : 0);
