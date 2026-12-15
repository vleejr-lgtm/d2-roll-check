// 05M M16: tools/deploy/deploy-guard.js (read-back parsing, digests, pin). Synthetic fixtures only; never runs wrangler.
// Run: node tests/deploy_guard_tests.js (tests/e2e_deploy_guard.py runs it in CI).
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const fx = require('./deploy_staging_fixture.js');
const guard = path.join(__dirname, '..', 'tools', 'deploy', 'deploy-guard.js');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
const run = (args, cwd) => { const r = cp.spawnSync(process.execPath, [guard, ...args], { cwd, encoding: 'utf8' }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-guard-'));
try {
  const f = fx.build(tmp);
  const dep = (tag, at) => ({ id: 'x', created_on: at, annotations: tag === null ? {} : { 'workers/tag': tag } });
  const file = path.join(tmp, 'd.json');
  const rb = (data, since) => { fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data)); return run(['readback', '--file', file, '--build', f.build, ...(since ? ['--since', since] : [])], f.root); };
  const now = new Date().toISOString();
  console.log('1. read-back');
  ok(rb([dep(f.build, now)], now).code === 0, 'the newest deployment carrying the build tag passes');
  ok(rb({ deployments: [dep(f.build, now)] }, now).code === 0, 'the object form passes too');
  ok(rb([dep('other', now)], now).code === 1, 'a different tag fails');
  ok(rb([dep(null, now)], now).code === 1, 'no tag at all fails');
  ok(rb([dep(f.build, '2020-01-01T00:00:00Z')], now).code === 1, 'an old deployment fails when a start time is given');
  ok(rb([dep(f.build, '2020-01-01T00:00:00Z'), dep('other', now)], now).code === 1, 'only the NEWEST deployment counts');
  ok(rb([], now).code === 1 && rb('not json', now).code === 1 && rb('', now).code === 1, 'empty and non JSON answers fail');
  ok(rb('\uFEFF' + JSON.stringify([dep(f.build, now)]), now).code === 0, 'a leading byte order mark is tolerated');
  console.log('2. digests');
  const d1 = JSON.parse(run(['digest', '--root', f.root], f.root).out).digest;
  ok(JSON.parse(run(['digest', '--root', f.root], f.root).out).digest === d1, 'the digest is stable');
  fs.appendFileSync(path.join(f.root, 'worker/app/.site/core.js'), 'x');
  ok(JSON.parse(run(['digest', '--root', f.root], f.root).out).digest !== d1, 'a changed site file changes the digest');
  fx.siteFor(f.root, f.build);
  ok(JSON.parse(run(['digest', '--root', f.root], f.root).out).digest === d1, 'restoring the site restores the digest');
  fs.writeFileSync(path.join(f.root, 'worker/app/node_modules/wrangler/package.json'), JSON.stringify({ name: 'wrangler', version: '9.9.8', bin: { wrangler: 'bin/wrangler.js' } }));
  ok(run(['pin', '--root', f.root], f.root).code === 1, 'a wrangler that is not the pinned version is refused');
  ok(run(['id', '--build', 'zz'], f.root).code === 1 && run(['id', '--build', f.build], f.root).code === 0, 'the id check accepts a good id only');
  ok(run(['plan', '--root', f.root, '--build', f.build, '--env', 'production'], f.root).code === 1, 'a production plan is refused');
  ok(run(['bogus'], f.root).code === 2, 'an unknown subcommand is a usage error');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
