// A software WebAuthn authenticator for the tests only (05I): it answers the dashboard's passkey ceremonies the way a
// phone passkey or a security key would, with an ES256 or RS256 key from node:crypto, attestation "none". The CBOR
// writer below builds fixtures; the worker itself never uses it (it verifies with @simplewebauthn/server).
import { createHash, generateKeyPairSync, sign, randomBytes } from 'node:crypto';
const b64 = x => Buffer.from(x).toString('base64url');
const sha = x => createHash('sha256').update(x).digest();

function cbor(v){
  const head = (major, n) => n < 24 ? Buffer.from([major << 5 | n]) : n < 256 ? Buffer.from([major << 5 | 24, n]) : n < 65536 ? Buffer.from([major << 5 | 25, n >> 8, n & 255]) : Buffer.concat([Buffer.from([major << 5 | 26]), Buffer.from([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255])]);
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string'){ const b = Buffer.from(v, 'utf8'); return Buffer.concat([head(3, b.length), b]); }
  if (Buffer.isBuffer(v) || v instanceof Uint8Array){ const b = Buffer.from(v); return Buffer.concat([head(2, b.length), b]); }
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  return cbor(new Map(Object.entries(v)));
}
const u32 = n => Buffer.from([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);

/* o: { alg: -7 | -257, counter: 0 (synced passkeys) or a start value that grows each use, be, bs (backup flags),
   transports }. Each ceremony takes the JSON options the worker sent and returns the JSON the browser would send;
   `bad` overrides fields to build the failing cases. */
export function authenticator(o = {}){
  const alg = o.alg || -7;
  const { privateKey, publicKey } = alg === -257 ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose = alg === -257 ? new Map([[1, 3], [3, -257], [-1, Buffer.from(jwk.n, 'base64url')], [-2, Buffer.from(jwk.e, 'base64url')]])
    : new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]);
  const id = randomBytes(32);
  const A = { id: b64(id), alg, cose: b64(cbor(cose)), counter: o.counter || 0, grows: !!o.counter, be: !!o.be, bs: !!o.bs, transports: o.transports || ['hybrid', 'internal'] };
  const flags = (bad, at) => (bad.up === false ? 0 : 1) | (bad.uv === false ? 0 : 4) | (A.be ? 8 : 0) | (A.bs ? 16 : 0) | (at ? 64 : 0);
  const client = (type, challenge, bad, origin) => Buffer.from(JSON.stringify(Object.assign({ type, challenge, origin, crossOrigin: false }, bad.client)));
  A.create = (opt, origin, bad = {}) => {
    const rp = bad.rpId || opt.rp.id;
    const authData = Buffer.concat([sha(rp), Buffer.from([flags(bad, true)]), u32(A.counter), Buffer.alloc(16), Buffer.from([0, id.length]), id, cbor(cose)]);
    const att = cbor(new Map([['fmt', bad.fmt || 'none'], ['attStmt', bad.fmt === 'packed' ? new Map([['alg', -7], ['sig', randomBytes(64)]]) : new Map()], ['authData', authData]]));
    return { id: A.id, rawId: A.id, type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'cross-platform',
      response: { clientDataJSON: b64(bad.clientDataJSON || client('webauthn.create', bad.challenge || opt.challenge, bad, bad.origin || origin)), attestationObject: b64(att), transports: A.transports } };
  };
  A.get = (opt, origin, bad = {}) => {
    if (A.grows && !bad.sameCounter) A.counter++;
    const rp = bad.rpId || opt.rpId;
    const authData = Buffer.concat([sha(rp), Buffer.from([flags(bad, false)]), u32(bad.counter !== undefined ? bad.counter : A.counter)]);
    const cd = bad.clientDataJSON || client('webauthn.get', bad.challenge || opt.challenge, bad, bad.origin || origin);
    const data = Buffer.concat([authData, sha(cd)]);
    const sig = sign('sha256', data, bad.key || privateKey);
    return { id: bad.id || A.id, rawId: bad.id || A.id, type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'cross-platform',
      response: { clientDataJSON: b64(cd), authenticatorData: b64(authData), signature: b64(sig), userHandle: undefined } };
  };
  return A;
}
// another key, for "signed by the wrong key"
export const otherKey = () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
// an enrollment code the way the owner makes one (docs/staging-setup.md): wa1.<e|r>.<bnet>.<rp>.<expiry s>.<43 random>
export const makeCode = (kind, bnet, rp, expMs) => 'wa1.' + kind + '.' + bnet + '.' + rp + '.' + Math.floor(expMs / 1000) + '.' + b64(randomBytes(32));
