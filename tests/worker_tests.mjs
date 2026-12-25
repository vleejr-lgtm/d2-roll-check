// Keepalive worker tests: the cron with GitHub faked, and proof that it answers no web requests (05I removed the token
// pass-through and the browser triggered admin routes).
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
import worker from '../worker/keepalive-worker.js';
import fs from 'fs';
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
const env = { GITHUB_TOKEN: 'ghp_x', GITHUB_REPO: 'me/repo', ADMIN_BUNGIE_IDS: '111', BUNGIE_CLIENT_ID: '1', BUNGIE_CLIENT_SECRET: 'x', BUNGIE_API_KEY: 'k', ALLOWED_ORIGIN: 'https://site.example' };
let calls = [], running = 0, wfState = 'active', lastOk = new Date(Date.now() - 2 * 3600e3).toISOString();
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (url, init) => {
  calls.push([url, (init && init.method) || 'GET', init && init.headers]);
  if (url.includes('/runs?') && url.includes('status=success')) return J({ workflow_runs: [{ updated_at: lastOk }] });
  if (url.includes('/runs?')) return J({ total_count: running });
  if (url.endsWith('/dispatches')) return new Response(null, { status: 204 });
  if (url.endsWith('/enable')){ wfState = 'active'; return new Response(null, { status: 204 }); }
  if (url.endsWith('.yml')) return J({ state: wfState });
  return J({}, 404);
};
const dispatched = () => calls.filter(c => c[0].endsWith('/dispatches')).length;

console.log('keepalive cron');
await worker.scheduled({}, env, {});
ok(dispatched() === 0, 'recent good run: nothing to do');
wfState = 'disabled_inactivity'; lastOk = new Date(Date.now() - 40 * 3600e3).toISOString(); calls = [];
await worker.scheduled({}, env, {});
ok(calls.some(c => c[0].endsWith('/enable') && c[1] === 'PUT') && dispatched() === 1, 'paused workflow re-enabled and a run started');
running = 1; calls = [];
await worker.scheduled({}, env, {});
ok(dispatched() === 0, 'a run already queued or running: nothing started');
running = 0; calls = [];
await worker.scheduled({}, Object.assign({}, env, { GITHUB_TOKEN: '' }), {});
ok(calls.length === 0, 'cron does nothing without the secret');
calls = [];
await worker.scheduled({}, env, {});
ok(calls.length > 0 && calls.every(c => c[0].startsWith('https://api.github.com/repos/me/repo/')), 'the cron only ever calls GitHub for this repository', calls.map(c => c[0]));
ok(calls.every(c => (c[2] || {}).Authorization === 'Bearer ghp_x'), 'GitHub token only sent to GitHub');

console.log('no web routes (token pass-through and admin routes removed)');
calls = [];
for (const path of ['/', '/token', '/refresh', '/sync', '/ops/report']) for (const method of ['GET', 'POST', 'OPTIONS']){
  const r = await worker.fetch(new Request('https://w.example' + path, { method, headers: { Origin: env.ALLOWED_ORIGIN, Authorization: 'Bearer ADMIN' }, body: method === 'POST' ? JSON.stringify({ code: 'c', refresh_token: 'r' }) : undefined }), env);
  const t = await r.text();
  ok(r.status === 404 && !r.headers.get('Access-Control-Allow-Origin') && !t.includes('ghp_'), method + ' ' + path + ': 404, no CORS grant');
}
ok(calls.length === 0, 'no request reaches Bungie or GitHub from a web request');
const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const src = read('worker/keepalive-worker.js');
ok(!/bungie\.net|client_secret|grant_type|BUNGIE_CLIENT/i.test(src), 'no Bungie endpoint, secret or token exchange left in the source');
ok(!/discord(app)?\.com|DISCORD/.test(src), 'the worker never holds or calls a Discord webhook');
const site = ['core.js', 'index.html', '.github/workflows/pages.yml', '.github/workflows/ops-monitor.yml', 'tools/ops/run.js', 'tools/ops/ops.js'].map(read).join('\n');
ok(!/tokenProxy|BUNGIE_TOKEN_PROXY|refreshQuietly|token-worker/.test(site), 'the website, deploy and monitor have no token proxy path left');
ok(!/refresh_token|\/refresh/.test(read('core.js') + read('index.html')), 'the pages never send, receive or store a refresh token');
ok(/delete a\.refresh; delete a\.rexp/.test(read('core.js')), 'a leftover refresh token in localStorage is deleted on load');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
