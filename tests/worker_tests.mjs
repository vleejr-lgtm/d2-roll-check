// Worker tests: /sync admin check and the keepalive cron, with Bungie and GitHub faked.
import worker from '../worker/token-worker.js';
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
const env = { ALLOWED_ORIGIN: 'https://site.example', BUNGIE_API_KEY: 'k', GITHUB_TOKEN: 'ghp_x', GITHUB_REPO: 'me/repo', ADMIN_BUNGIE_IDS: '111, 222' };
let calls = [], running = 0, wfState = 'active', lastOk = new Date(Date.now() - 2 * 3600e3).toISOString();
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'Content-Type': 'application/json' } });
let lastBody = '', lastDispatch = '';
globalThis.fetch = async (url, init) => {
  calls.push([url, (init && init.method) || 'GET', init && init.headers]);
  if (init && init.body) lastBody = init.body;
  if (url.includes('GetMembershipsForCurrentUser')){
    const a = (init.headers || {}).Authorization || ''; const id = { 'Bearer ADMIN': '222', 'Bearer USER': '999' }[a];
    if (a === 'Bearer EXPIRED') return J({ ErrorCode: 99, ErrorStatus: 'WebAuthRequired', Response: {} });   // Bungie: 200 with an error code
    return id ? J({ ErrorCode: 1, Response: { bungieNetUser: { membershipId: id } } }) : J({ ErrorCode: 99 }, 401);
  }
  if (url.includes('/runs?') && url.includes('status=success')) return J({ workflow_runs: [{ updated_at: lastOk }] });
  if (url.includes('/runs?') && url.includes('event=workflow_dispatch')) return J({ workflow_runs: lastDispatch ? [{ created_at: lastDispatch }] : [] });
  if (url.includes('/runs?')) return J({ total_count: running });
  if (url.endsWith('/dispatches')) return new Response(null, { status: 204 });
  if (url.endsWith('/enable')) { wfState = 'active'; return new Response(null, { status: 204 }); }
  if (url.endsWith('roll-intelligence-sync.yml')) return J({ state: wfState });
  return J({}, 404);
};
const post = (auth, origin) => worker.fetch(new Request('https://w.example/sync', { method: 'POST', headers: Object.assign({ Origin: origin || env.ALLOWED_ORIGIN }, auth ? { Authorization: auth } : {}), body: '{}' }), env);
const dispatched = () => calls.filter(c => c[0].endsWith('/dispatches')).length;

console.log('worker /sync');
ok((await post('Bearer ADMIN', 'https://evil.example')).status === 403, 'other origins refused');
ok((await post('')).status === 401, 'no sign-in refused');
ok((await post('Bearer USER')).status === 403 && dispatched() === 0, 'signed in but not an admin: refused, nothing started');
running = 1; ok((await post('Bearer ADMIN')).status === 409 && dispatched() === 0, 'already running: refused'); running = 0;
const r = await post('Bearer ADMIN');
ok(r.status === 202 && dispatched() === 1, 'admin: workflow started');
ok(!JSON.stringify(await r.json()).includes('ghp_'), 'GitHub token never returned');
ok(calls.filter(c => c[0].includes('api.github.com')).every(c => (c[2] || {}).Authorization === 'Bearer ghp_x'), 'GitHub token only sent to api.github.com');
ok(calls.filter(c => c[0].includes('bungie.net')).every(c => !String(JSON.stringify(c[2])).includes('ghp_')), 'GitHub token never sent to Bungie');
const noSetup = await worker.fetch(new Request('https://w.example/sync', { method: 'POST', headers: { Origin: env.ALLOWED_ORIGIN, Authorization: 'Bearer ADMIN' } }), Object.assign({}, env, { GITHUB_TOKEN: '' }));
ok(noSetup.status === 501, 'without a GitHub token the route says not set up');

console.log('worker keepalive cron');
calls = []; await worker.scheduled({}, env, {});
ok(dispatched() === 0, 'recent good run: nothing to do');
wfState = 'disabled_inactivity'; lastOk = new Date(Date.now() - 40 * 3600e3).toISOString(); calls = [];
await worker.scheduled({}, env, {});
ok(calls.some(c => c[0].endsWith('/enable') && c[1] === 'PUT') && dispatched() === 1, 'paused workflow re-enabled and a run started');
calls = []; await worker.scheduled({}, Object.assign({}, env, { GITHUB_TOKEN: '' }), {});
ok(calls.length === 0, 'cron does nothing without the secret');

console.log('worker /ops/report (PR 4)');
const rep = (auth, body, origin) => worker.fetch(new Request('https://w.example/ops/report', { method: 'POST', headers: Object.assign({ Origin: origin || env.ALLOWED_ORIGIN, 'Content-Type': 'application/json' }, auth ? { Authorization: auth } : {}), body: typeof body === 'string' ? body : JSON.stringify(body) }), env);
const good = { report: { v: 1, at: '2026-11-29T12:00:00.000Z', days: 2, api: { 'action:InsertSocketPlugFree': { n: 4, thr: 1, p95: 1200 }, '/Destiny2/3/Profile/4611686018467000000/': { n: 1 } }, perks: { runs: 4, applied: 3, token: 'x' }, watch: [{ id: 'KI-03A-1', runs: 1 }, { id: '<b>', runs: 1 }], membershipId: '4611686018467000000' } };
calls = []; running = 0;
ok((await rep('Bearer ADMIN', good, 'https://evil.example')).status === 403, 'other origins refused');
ok((await rep('', good)).status === 401 && dispatched() === 0, 'no sign-in refused');
ok((await rep('Bearer USER', good)).status === 403 && dispatched() === 0, 'not an admin: refused');
ok((await rep('Bearer ADMIN', { report: { v: 9 } })).status === 400 && dispatched() === 0, 'unexpected report: refused');
ok((await rep('Bearer ADMIN', 'x'.repeat(9000))).status === 413, 'oversized body refused before any Bungie call');
running = 1; ok((await rep('Bearer ADMIN', good)).status === 409 && dispatched() === 0, 'monitor already running: refused'); running = 0;
calls = [];
const rr = await rep('Bearer ADMIN', good);
const d = calls.find(c => c[0].endsWith('/dispatches'));
ok(rr.status === 202 && d && d[0].includes('ops-monitor.yml'), 'admin: ops monitor started in report mode');
const sent = d ? JSON.parse(lastBody) : {};
const inner = sent.inputs ? JSON.parse(sent.inputs.client_report) : {};
ok(sent.inputs && sent.inputs.mode === 'report' && inner.api['action:InsertSocketPlugFree'].n === 4 && !JSON.stringify(inner).includes('4611686018467000000') && !('token' in inner.perks) && inner.watch.length === 1, 'only whitelisted numbers are forwarded (no ids, unknown fields dropped)', inner);
ok(calls.filter(c => c[0].includes('api.github.com')).every(c => (c[2] || {}).Authorization === 'Bearer ghp_x'), 'GitHub token only sent to GitHub');

console.log('worker sign-in checks and limits');
calls = [];
ok((await rep('Bearer EXPIRED', good)).status === 401 && dispatched() === 0, 'expired or revoked sign-in (Bungie ErrorCode 99): 401, nothing started');
calls = [];
ok((await rep('Bearer bad token<script>', good)).status === 401 && !calls.some(c => c[0].includes('bungie.net')), 'malformed token: 401 before any Bungie call');
const big = await worker.fetch(new Request('https://w.example/ops/report', { method: 'POST', headers: { Origin: env.ALLOWED_ORIGIN, Authorization: 'Bearer ADMIN', 'Content-Length': '90000' }, body: '{}' }), env);
ok(big.status === 413 && dispatched() === 0, 'announced oversized body: 413 before reading it');
lastDispatch = new Date(Date.now() - 3 * 60e3).toISOString();
ok((await rep('Bearer ADMIN', good)).status === 429 && dispatched() === 0, 'a second report within 10 minutes: 429, nothing started');
lastDispatch = new Date(Date.now() - 11 * 60e3).toISOString(); calls = [];
ok((await rep('Bearer ADMIN', good)).status === 202 && dispatched() === 1, 'after 10 minutes: accepted');
calls = [];
ok((await post('Bearer EXPIRED')).status === 401 && dispatched() === 0, '/sync: expired sign-in refused too');
const src = (await import('fs')).readFileSync(new URL('../worker/token-worker.js', import.meta.url), 'utf8');
ok(!/discord(app)?\.com/i.test(src) && !/DISCORD/.test(src), 'the worker never holds or calls a Discord webhook');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
