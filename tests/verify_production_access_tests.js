// Tests for tools/deploy/verify-production-access.js: public site, private admin. A fake fetch, no network, nothing deployed.
// Run: node tests/verify_production_access_tests.js
'use strict';
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const cp = require('child_process'), path = require('path');
const V = require('../tools/deploy/verify-production-access.js');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
const HOST = 'app.example.workers.dev', B = '0738878a';
const LOGIN = { status: 302, location: 'https://acme.cloudflareaccess.com/cdn-cgi/access/login/' + HOST + '?kid=x&meta=y' };
const good = () => ({ '/admin': LOGIN, '/admin/': LOGIN, '/api/admin': LOGIN, '/api/admin/overview': LOGIN, '/ADMIN': LOGIN, '/%61dmin': LOGIN,
  '/': { status: 303, location: '/index.html' }, '/index.html': { status: 200, body: '<!doctype html><script src="core.js?v=' + B + '"></script><link href="theme.css?v=' + B + '">' },
  '/config.js': { status: 200, body: 'window.D2RC_CONFIG = { clientId: "cloud", cloud: true, gatewayReads: true };' },
  '/api/public/manifest': { status: 200, body: '{"ErrorCode":1,"Response":{"version":"v"}}' }, '/api/session': { status: 200, body: '{"signedIn":false}' } });
const calls = [];
const run = async (change, o) => {
  const map = Object.assign(good(), change);
  const fetch = async (url, init) => { const p = new URL(url).pathname; calls.push([p, init]); let a = map[p]; if (typeof a === 'function') a = a(); if (a instanceof Error) throw a;
    return { status: a.status, headers: { get: k => k.toLowerCase() === 'location' ? a.location || null : null }, text: async () => a.body || '' }; };
  const rs = await V.main(Object.assign({ host: HOST, build: B, fetch, sleep: async () => {} }, o)); return { rs, code: V.exitCode(rs), bad: rs.filter(r => !r.ok).map(r => r.id) };
};
(async () => {
  console.log('1. as intended');
  { const r = await run({}); ok(r.code === 0 && r.rs.length === 11, 'a public site with a private admin console passes all eleven checks', r);
    ok(calls.every(([, i]) => i.redirect === 'manual' && !i.method && !i.headers && !i.body), 'plain signed out GET requests that never follow a redirect', calls[0]);
    ok((await run({ '/': { status: 200, body: '<!DOCTYPE html>x' } })).code === 0, 'the page directly on / is fine too');
    ok((await run({}, { build: '' })).code === 0, 'without a build id any one stamped build is accepted'); }

  console.log('2. admin protection: only the Cloudflare Access login for this host counts');
  const page = { status: 200, body: '<!doctype html>admin' };
  // [what, answer, does it prove that the request got past Access]
  const answers = [['a page', page, true], ['JSON', { status: 200, body: '{}' }, true], ['200 with unknown content', { status: 200, body: 'hello' }, true], ['204', { status: 204 }, true],
    ['the app\'s own 401', { status: 401, body: '{"error":"signin_required"}' }, true], ['the app\'s own 403', { status: 403, body: '{"error":"forbidden"}' }, true], ['the app\'s own 404', { status: 404, body: '{"error":"not_found"}' }, true],
    ['the app\'s own 500', { status: 500, body: '{"error":"internal"}' }, true], ['the console\'s sign in page', { status: 401, body: '<!doctype html><title>Command operations</title>' }, true],
    ['a redirect inside the site', { status: 302, location: '/index.html' }, true], ['another host', { status: 302, location: 'https://acme.cloudflareaccess.com.evil.example/cdn-cgi/access/login/' + HOST }, true],
    ['a look-alike host', { status: 302, location: 'https://evilcloudflareaccess.com/cdn-cgi/access/login/' + HOST }, true], ['the login of another host', { status: 302, location: 'https://acme.cloudflareaccess.com/cdn-cgi/access/login/other.workers.dev' }, true],
    ['a plain http login', { status: 302, location: LOGIN.location.replace('https', 'http') }, true], ['a redirect with no address', { status: 302 }, true],
    ['a Cloudflare block page', { status: 403, body: '<!doctype html><title>Attention Required! | Cloudflare</title>' }, false], ['a rate limit', { status: 429, body: 'error code: 1015' }, false],
    ['an outage page', { status: 503, body: '<!doctype html>' }, false], ['no origin', { status: 522, body: 'error code: 522' }, false], ['a removed Worker', { status: 404, body: 'error code: 1042' }, false]];
  for (const p of V.ADMIN_PATHS) for (const [what, a, open] of answers){
    const r = await run({ [p]: a }), x = r.rs.find(y => y.id === p); if (!(r.code === 3 && r.bad.join() === p && x.open === open)) ok(false, p + ' answered by ' + what, x);
  }
  ok(!fail && V.ADMIN_PATHS.length === 6, 'none of 20 other answers passes on any of the six addresses (exit 3), and only real proof is called open');
  { const r = await run({ '/admin': new Error('ECONNRESET secret-detail') }); const x = r.rs.find(y => y.id === '/admin');
    ok(r.code === 3 && !x.open && /not confirmed/.test(x.detail) && !/secret-detail/.test(x.detail), 'a failed request is not confirmed, and not called open either', x);
    let n = 0; const r2 = await run({ '/admin': () => n++ ? LOGIN : new Error('reset') }); ok(r2.code === 0 && n === 2, 'one network failure is asked once more', n);
    n = 0; await run({ '/admin': () => { n++; return page; } }); ok(n === 1, 'an unprotected answer is never asked again in the hope of a better one', n); }

  console.log('3. the site');
  const site = async (change, id, m, o) => { const r = await run(change, o); ok(r.code === 4 && r.bad.includes(id), m, r.bad); return r.rs.find(x => x.id === id); };
  { const r = await run({ '/': LOGIN, '/index.html': LOGIN, '/config.js': LOGIN, '/api/public/manifest': LOGIN, '/api/session': LOGIN });
    ok(r.code === 4 && r.rs.filter(x => x.group === 'site').every(x => x.walled && /not public/.test(x.detail)), 'a login wall in front of players is a failure, named as such', r.bad); }
  await site({ '/': { status: 302, location: 'https://elsewhere.example/' } }, 'root', 'a redirect to another site');
  await site({ '/index.html': { status: 200, body: '<!doctype html>core.js?v=905ef605' } }, 'page', 'the old build is still served');
  await site({ '/index.html': { status: 200, body: '<!doctype html>a?v=' + B + ' b?v=905ef605' } }, 'page', 'a mix of two builds');
  await site({ '/index.html': { status: 200, body: '<!doctype html>a?v=__BUILD__' } }, 'page', 'an unstamped page', { build: '' });
  { const x = await site({ '/config.js': { status: 200, body: 'window.D2RC_CONFIG = { apiKey: "SYNTHETIC-KEY", clientId: "cloud", cloud: true, gatewayReads: true };' } }, 'config', 'a Bungie key in the browser');
    ok(x.keyExposed && !/SYNTHETIC/.test(JSON.stringify(x)), 'the key itself is never repeated', x); }
  await site({ '/config.js': { status: 200, body: 'window.D2RC_CONFIG = { clientId: "cloud", cloud: true, gatewayReads: true, staging: true };' } }, 'config', 'a staging build');
  await site({ '/config.js': { status: 200, body: 'window.D2RC_CONFIG = { clientId: "cloud", cloud: true, gatewayReads: false };' } }, 'config', 'a build without the gateway');
  { let n = 0; const r = await run({ '/api/public/manifest': () => { n++; return { status: 503, body: '{"ErrorCode":5}' }; } }, { waitMs: 60000 }); ok(r.code === 5 && r.bad.join() === 'api' && n === 1, 'Bungie in maintenance has its own exit code and is not waited out', { code: r.code, n }); }
  { const r = await run({ '/api/public/manifest': { status: 503, body: '{"ErrorCode":2101}' } }); ok(r.code === 4, 'Bungie refusing the key is a site failure, not maintenance', r.bad); }
  { const r = await run({ '/api/public/manifest': { status: 503, body: '{"ErrorCode":5}' }, '/api/session': { status: 500 } }); ok(r.code === 4, 'maintenance never covers another failure', r.bad); }
  await site({ '/api/session': { status: 200, body: '{"signedIn":true}' } }, 'session', 'a signed out request that is signed in');
  { const r = await run({ '/admin': page, '/index.html': { status: 500 } }); ok(r.code === 3, 'both wrong: the admin protection decides the exit code', r); }

  console.log('4. waiting for a new build');
  { let n = 0; const r = await run({ '/index.html': () => ({ status: 200, body: '<!doctype html>?v=' + (++n < 3 ? '905ef605' : B) }) }, { waitMs: 60000 }); ok(r.code === 0 && n === 3, 'the site checks repeat until the new build is served', n);
    let a = 0; const w = await run({ '/admin': () => { a++; return page; }, '/index.html': () => ({ status: 200, body: '<!doctype html>?v=905ef605' }) }, { waitMs: 30 }); ok(w.code === 3 && a === 1, 'the admin answer is never waited out', a); }

  console.log('5. command line');
  const cli = (...a) => cp.spawnSync(process.execPath, [path.join(__dirname, '../tools/deploy/verify-production-access.js'), ...a], { encoding: 'utf8' }).status;
  ok(cli() === 2 && cli('--host', 'https://x.example') === 2 && cli('--host', 'x.example/admin') === 2 && cli('--host', HOST, '--build', 'zz') === 2 && cli('--host', HOST, '--build') === 2 && cli('--host', HOST, '--wait', 'x') === 2, 'bad arguments are usage errors, never a pass');
  { const pre = path.join(require('os').tmpdir(), 'd2rc-crash-' + process.pid + '.js'); require('fs').writeFileSync(pre, 'delete globalThis.AbortController;');
    const r = cp.spawnSync(process.execPath, ['-r', pre, path.join(__dirname, '../tools/deploy/verify-production-access.js'), '--host', 'x.invalid'], { encoding: 'utf8' }); require('fs').unlinkSync(pre);
    ok(r.status === 3 && /the check itself stopped/.test(r.stderr), 'a crash of the check is never a pass', r); }
  ok(V.exitCode([]) === 3 && V.exitCode([{ group: 'site', ok: true }]) === 3, 'no admin answer at all is never a pass');
  { const r = await run({}, { adminOnly: true }); ok(r.code === 0 && r.rs.length === 6, 'admin only: the six admin addresses'); }
  console.log('\n%d ok, %d failed', pass, fail);
  process.exit(fail ? 1 : 0);
})();
