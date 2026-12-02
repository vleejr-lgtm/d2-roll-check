// Provider tokens at rest: AES-256-GCM with a fresh 96 bit nonce per encryption. The additional authenticated data
// binds a ciphertext to its account, grant, version and field, so a stored value cannot be moved to another row or
// replayed as an older version. Keys are Worker secrets (TOKEN_KEY_V<n>), never in D1. Rotation: add the next key,
// point TOKEN_KEY_CURRENT at it, keep the old one until every grant has been rewritten (README).
// This protects a copied database, not a compromised Worker, which holds the keys while it runs.
import { b64url, unb64 } from './util.js';

const enc = new TextEncoder(), dec = new TextDecoder();
async function keyFor(env, ver){
  const raw = env['TOKEN_KEY_V' + ver];
  if (!raw) throw new Error('token key ' + ver + ' is not available');
  return crypto.subtle.importKey('raw', unb64(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export const aadFor = (g, field) => ['d2rc.grant.v1', g.bnet_id, g.grant_id, g.version, field].join('|');
export async function seal(env, plain, aad){
  const ver = env.TOKEN_KEY_CURRENT, iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, await keyFor(env, ver), enc.encode(plain)));
  const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
  return ver + '.' + b64url(all);
}
export async function open(env, sealed, aad){
  const [ver, data] = String(sealed || '').split('.');
  const all = unb64(data || '');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: enc.encode(aad) }, await keyFor(env, ver), all.subarray(12));
  return dec.decode(pt);
}
