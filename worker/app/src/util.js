// Small shared helpers: random values, hashes, JSON answers, security headers, bounded request bodies.
const enc = new TextEncoder();

export class HttpError extends Error {
  constructor(status, code, extra){ super(code); this.status = status; this.code = code; this.extra = extra || null; }
}

export function b64url(bytes){
  let s = ''; const a = new Uint8Array(bytes);
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64(s){
  const t = atob(String(s).replace(/-/g, '+').replace(/_/g, '/'));
  const a = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) a[i] = t.charCodeAt(i);
  return a;
}
// 256 bit by default, from the platform's cryptographic random source
export const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export const sha256 = async s => b64url(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export async function hmac(secretB64, s){
  const k = await crypto.subtle.importKey('raw', unb64(secretB64), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', k, enc.encode(s)));
}
// constant time comparison of two strings
export function same(a, b){
  const x = enc.encode(String(a)), y = enc.encode(String(b));
  let d = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ (y[i % (y.length || 1)] || 0);
  return d === 0;
}

export const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Strict-Transport-Security': 'max-age=31536000',
  'Cross-Origin-Resource-Policy': 'same-origin'
};
export function headers(extra){
  const h = new Headers(SECURITY_HEADERS);
  for (const [k, v] of Object.entries(extra || {})) h.set(k, v);
  return h;
}
export const json = (obj, status = 200, extra) => new Response(JSON.stringify(obj), { status, headers: headers(Object.assign({ 'Content-Type': 'application/json' }, extra)) });
export function redirect(location, cookies, status = 303){
  const h = headers({ Location: location });
  for (const c of cookies || []) h.append('Set-Cookie', c);
  return new Response(null, { status, headers: h });
}

export function cookies(req){
  const out = {};
  for (const part of (req.headers.get('Cookie') || '').split(';')){
    const i = part.indexOf('='); if (i < 0) continue;
    const k = part.slice(0, i).trim(); if (!(k in out)) out[k] = part.slice(i + 1).trim();
  }
  return out;
}
// __Host- cookies: Secure, Path=/, no Domain. HttpOnly: page scripts never see them.
export const cookie = (name, value, maxAge) => name + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Lax' + (maxAge == null ? '' : '; Max-Age=' + Math.max(0, Math.floor(maxAge)));

// reads at most `max` bytes, whatever Content-Length claims
export async function readText(req, max){
  if (+(req.headers.get('Content-Length') || 0) > max) throw new HttpError(413, 'too_large');
  if (!req.body) return '';
  const reader = req.body.getReader(), parts = []; let n = 0;
  for (;;){
    const { done, value } = await reader.read(); if (done) break;
    n += value.byteLength; if (n > max){ await reader.cancel(); throw new HttpError(413, 'too_large'); }
    parts.push(value);
  }
  const all = new Uint8Array(n); let o = 0; for (const p of parts){ all.set(p, o); o += p.byteLength; }
  return new TextDecoder().decode(all);
}
export async function readJson(req, max){
  if (!/^application\/json\b/i.test(req.headers.get('Content-Type') || '')) throw new HttpError(415, 'json_required');
  let j; try { j = JSON.parse(await readText(req, max)); } catch (e){ if (e instanceof HttpError) throw e; throw new HttpError(400, 'bad_json'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new HttpError(400, 'bad_json');
  return j;
}
// exactly these keys and no others: a client cannot slip in fields the server fills itself
export function onlyKeys(obj, allowed){
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw new HttpError(400, 'unknown_field', { field: String(k).slice(0, 40) });
}
export const isDigits = (v, max = 20) => typeof v === 'string' && v.length <= max && /^\d+$/.test(v);
export const isOwner = v => typeof v === 'string' && /^\d{1,20}:\d{1,20}$/.test(v);
export const isUint32 = v => Number.isInteger(v) && v >= 0 && v <= 4294967295;
export const isOpId = v => typeof v === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(v);
