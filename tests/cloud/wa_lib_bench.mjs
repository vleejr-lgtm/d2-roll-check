// CPU of the passkey library alone (05I), no D1, no request: verifyAuthenticationResponse for ES256 and RS256, and
// verifyRegistrationResponse, in Node's V8 (process.cpuUsage over many runs after a warm up). By hand:
// node tests/cloud/wa_lib_bench.mjs. Not a pass / fail test, and not Cloudflare's billed CPU.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { authenticator } from './passkey.mjs';
const require = createRequire(new URL('../../worker/app/package.json', import.meta.url));
const { verifyAuthenticationResponse, verifyRegistrationResponse } = await import(pathToFileURL(require.resolve('@simplewebauthn/server')).href);
const ORIGIN = 'https://app.test', RP = 'app.test', N = 300;
const ch = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
for (const [alg, name] of [[-7, 'ES256'], [-257, 'RS256']]){
  const A = authenticator({ alg });
  const regs = Array.from({ length: N }, () => { const c = ch(); return [A.create({ rp: { id: RP }, challenge: c }, ORIGIN), c]; });
  const reg = await verifyRegistrationResponse({ response: regs[0][0], expectedChallenge: regs[0][1], expectedOrigin: ORIGIN, expectedRPID: RP });
  const cred = { id: A.id, publicKey: reg.registrationInfo.credential.publicKey, counter: 0 };
  const auths = Array.from({ length: N }, () => { const c = ch(); return [A.get({ rpId: RP, challenge: c }, ORIGIN), c]; });
  const run = async (label, items, f) => {
    for (const x of items.slice(0, 30)) await f(x);           // warm up
    const c0 = process.cpuUsage(), t0 = performance.now();
    for (const x of items) await f(x);
    const c = process.cpuUsage(c0), cpu = (c.user + c.system) / 1000 / items.length, wall = (performance.now() - t0) / items.length;
    console.log((name + ' ' + label).padEnd(28), 'CPU per call', cpu.toFixed(3), 'ms   wall', wall.toFixed(3), 'ms   (' + items.length + ' calls)');
  };
  await run('authentication', auths, ([r, c]) => verifyAuthenticationResponse({ response: r, expectedChallenge: c, expectedOrigin: ORIGIN, expectedRPID: RP, credential: cred, requireUserVerification: true }));
  await run('registration', regs, ([r, c]) => verifyRegistrationResponse({ response: r, expectedChallenge: c, expectedOrigin: ORIGIN, expectedRPID: RP, requireUserVerification: true }));
}
