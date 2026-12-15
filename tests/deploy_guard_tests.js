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
  console.log('3. inputs as bytes, integrity, environment, staging (PR 130 review)');
  fs.writeFileSync(path.join(f.root, 'worker/app/node_modules/wrangler/package.json'), JSON.stringify({ name: 'wrangler', version: '9.9.9', bin: { wrangler: 'bin/wrangler.js' } }));
  const ok0 = () => run(['digest', '--root', f.root], f.root).code === 0;
  ok(ok0(), 'a clean fixture digests');
  const srcFile = path.join(f.root, 'worker/app/src/index.js'), orig = fs.readFileSync(srcFile);
  cp.execFileSync('git', ['update-index', '--assume-unchanged', 'worker/app/src/index.js'], { cwd: f.root });
  fs.appendFileSync(srcFile, '// hidden edit\n');
  ok(run(['digest', '--root', f.root], f.root).code === 1 && /assume-unchanged/.test(run(['digest', '--root', f.root], f.root).err), 'an assume-unchanged edit is found');
  cp.execFileSync('git', ['update-index', '--no-assume-unchanged', 'worker/app/src/index.js'], { cwd: f.root });
  fs.writeFileSync(srcFile, orig);
  ok(ok0(), 'restored, it digests again');
  fs.writeFileSync(path.join(f.root, 'worker/app/x.local'), 'x');
  ok(run(['digest', '--root', f.root], f.root).code === 1, 'an ignored file in worker/app is refused');
  fs.rmSync(path.join(f.root, 'worker/app/x.local'));
  const dirDigest = () => JSON.parse(run(['digest', '--root', f.root], f.root).out).digest;
  const d0 = dirDigest();
  fs.mkdirSync(path.join(f.root, 'worker/app/.wrangler/tmp'), { recursive: true }); fs.writeFileSync(path.join(f.root, 'worker/app/.wrangler/tmp/x'), 'x');
  ok(dirDigest() === d0, "wrangler's own .wrangler/tmp does not change the digest");
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-link-'));
  try {
    fs.symlinkSync(target, path.join(f.root, 'worker/app/.site/lnk'), process.platform === 'win32' ? 'junction' : 'dir');
    const r = run(['digest', '--root', f.root], f.root);
    ok(r.code === 1 && /link or junction/.test(r.err), 'a link or junction inside the generated site is refused by the guard itself', r);
    fs.rmSync(path.join(f.root, 'worker/app/.site/lnk'), { recursive: true, force: true });
  } finally { fs.rmSync(target, { recursive: true, force: true }); }
  ok(ok0(), 'the digest works again after the link is removed');
  const wb = path.join(f.root, 'worker/app/node_modules/wrangler/bin/wrangler.js'), wOrig = fs.readFileSync(wb);
  fs.appendFileSync(wb, '//x');
  ok(run(['pin', '--root', f.root], f.root).code === 1, 'installed wrangler bytes that differ from the manifest are refused (same version)');
  fs.writeFileSync(wb, wOrig);
  ok(run(['pin', '--root', f.root], f.root).code === 0, 'and accepted again once restored');
  const envOf = e => cp.spawnSync(process.execPath, [guard, 'env'], { cwd: f.root, encoding: 'utf8', env: Object.assign({}, process.env, e) });
  ok(envOf({}).status === 0 && envOf({ CLOUDFLARE_API_TOKEN: 'SYNTHETIC-TOKEN-VALUE', WRANGLER_SEND_METRICS: 'false' }).status === 0, 'authentication and telemetry variables are allowed');
  const bad = envOf({ CLOUDFLARE_ENV: 'production-SECRETISH', WRANGLER_API_ENVIRONMENT: 'x' });
  ok(bad.status === 1 && /CLOUDFLARE_ENV/.test(bad.stderr) && /WRANGLER_API_ENVIRONMENT/.test(bad.stderr) && !/SECRETISH/.test(bad.stderr + bad.stdout), 'deployment altering variables are refused by name, never by value');
  const out1 = path.join(tmp, 'o1'), art = path.join(tmp, 'art');
  fs.mkdirSync(out1); fs.writeFileSync(path.join(out1, 'index.js'), 'const build = "x";\n'); fs.writeFileSync(path.join(out1, 'index.js.map'), '{}');
  const st = run(['stage', '--from', out1, '--to', art], f.root);
  ok(st.code === 0 && fs.readdirSync(art).join() === 'index.js' && fs.readFileSync(path.join(art, 'index.js'), 'utf8') === fs.readFileSync(path.join(out1, 'index.js'), 'utf8'), 'staging copies exactly index.js, byte for byte', st);
  ok(run(['artifact', '--dir', art], f.root).code === 0, 'a staged folder passes');
  fs.writeFileSync(path.join(art, 'extra.js'), 'x');
  ok(run(['artifact', '--dir', art], f.root).code === 1, 'an extra module beside the staged file is refused');
  fs.writeFileSync(path.join(out1, 'second.js'), 'x');
  ok(run(['stage', '--from', out1, '--to', path.join(tmp, 'art2')], f.root).code === 1, 'a compiled Worker made of more than one module is refused');
  // the committed manifest against the REAL installed wrangler (only where worker/app has been `npm ci`'d)
  const real = path.join(__dirname, '..');
  if (fs.existsSync(path.join(real, 'worker/app/node_modules/wrangler/package.json'))){
    const r = run(['pin', '--root', real], real);
    ok(r.code === 0, 'the repository\'s wrangler-integrity.json matches the really installed wrangler', r);
  } else console.log('  note: worker/app has no node_modules here, the real manifest check is skipped');
  ok(run(['bogus'], f.root).code === 2, 'an unknown subcommand is a usage error');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
