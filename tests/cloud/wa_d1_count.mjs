// D1 statements per admin passkey request (05I), counted by hand: node tests/cloud/wa_d1_count.mjs. Not a pass / fail
// test. Every prepared statement that runs counts once (a batch counts each of its statements). Local D1, so these
// are statement counts, not Cloudflare's billed rows read or written.
import { world } from './harness.mjs';
import { accessTeam, accessEnv, accessTarget } from './access.mjs';
import { authenticator, makeCode } from './passkey.mjs';
import { ORIGIN } from './harness.mjs';
const T = await accessTeam();
let B;
const accessFetch = (u, i) => { const t = accessTarget(u);
  if (t === 'certs') return Promise.resolve(T.certs());
  if (t) return Promise.reject(new Error('unexpected Cloudflare request ' + u));
  return B.fetch(u, i); };
const W = await world({ deps: { fetch: accessFetch }, env: Object.assign({ ADMIN_BNET_IDS: '100' }, accessEnv) });
B = W.B;
const real = W.env.DB; let n = 0;
const wrapStmt = st => new Proxy(st, { get(t, k){ const v = t[k];
  if (k === 'bind') return (...a) => wrapStmt(v.apply(t, a));
  if (['run', 'first', 'all', 'raw'].includes(k)) return (...a) => { n++; return v.apply(t, a); };
  return typeof v === 'function' ? v.bind(t) : v; } });
W.env.DB = new Proxy(real, { get(t, k){ const v = t[k];
  if (k === 'prepare') return sql => wrapStmt(v.call(t, sql));
  if (k === 'batch') return stmts => { n += stmts.length; return v.call(t, stmts.map(s => s)); };
  return typeof v === 'function' ? v.bind(t) : v; } });
// a batch is handed the proxied statements; it reads their bound state through the proxy (checked: every request
// below answers 200)
const owner = await W.signIn('100'); const tok = async () => ({ 'Cf-Access-Jwt-Assertion': await T.token(W.now()) });
const A = authenticator(); W.env.ADMIN_WA_ENROLL_CODE = makeCode('e', '100', 'app.test', W.now() + 59 * 60e3);
const count = async (label, f) => { const a = n; const r = await f(); console.log(label.padEnd(52), String(n - a).padStart(3), ' status', r.status); return r; };
let o = await count('POST wa/options (register, first passkey)', async () => owner.post('/api/admin/wa/options', { purpose: 'register', code: W.env.ADMIN_WA_ENROLL_CODE }, { headers: await tok() }));
await count('POST wa/verify (register)', async () => owner.post('/api/admin/wa/verify', { purpose: 'register', response: A.create(o.json.options, ORIGIN), nickname: 'k' }, { headers: await tok() }));
await count('GET wa/status (before a step-up)', async () => owner.get('/api/admin/wa/status', { headers: await tok() }));
o = await count('POST wa/options (authenticate)', async () => owner.post('/api/admin/wa/options', { purpose: 'authenticate' }, { headers: await tok() }));
await count('POST wa/verify (authenticate: the step-up)', async () => owner.post('/api/admin/wa/verify', { purpose: 'authenticate', response: A.get(o.json.options, ORIGIN) }, { headers: await tok() }));
await count('GET overview (after the step-up)', async () => owner.get('/api/admin/overview', { headers: await tok() }));
await count('GET events (after the step-up)', async () => owner.get('/api/admin/events', { headers: await tok() }));
const p = await W.signIn('101');
await count('player GET /api/session (unchanged path)', async () => p.get('/api/session'));
await W.mf.dispose();
