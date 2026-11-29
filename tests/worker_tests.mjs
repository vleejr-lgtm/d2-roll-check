// Worker tests: /sync admin check and the keepalive cron, with Bungie and GitHub faked.
import worker from '../worker/token-worker.js';
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
const env = { ALLOWED_ORIGIN: 'https://site.example', BUNGIE_API_KEY: 'k', GITHUB_TOKEN: 'ghp_x', GITHUB_REPO: 'me/repo', ADMIN_BUNGIE_IDS: '111, 222' };
let calls = [], running = 0, wfState = 'active', lastOk = new Date(Date.now() - 2 * 3600e3).toISOString();
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (url, init) => {
  calls.push([url, (init && init.method) || 'GET', init && init.headers]);
  if (url.includes('GetMembershipsForCurrentUser')){
    const a = (init.headers || {}).Authorization || ''; const id = { 'Bearer ADMIN': '222', 'Bearer USER': '999' }[a];
    return id ? J({ Response: { bungieNetUser: { membershipId: id } } }) : J({ ErrorCode: 99 }, 401);
  }
  if (url.includes('/runs?') && url.includes('status=success')) return J({ workflow_runs: [{ updated_at: lastOk }] });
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

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
