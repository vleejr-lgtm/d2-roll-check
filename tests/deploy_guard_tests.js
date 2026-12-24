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
  // Sanitized copies of what real wrangler 4.171.0 answered (Dec 15 2026): ids are made up, nothing here is an account value.
  const VID = '11111111-2222-4333-8444-555555555555', VID2 = '66666666-7777-4888-9999-aaaaaaaaaaaa';
  const dep = (at, versions, ann) => ({ id: 'aaaaaaaa-0000-4000-8000-000000000001', source: 'wrangler', strategy: 'percentage', annotations: ann || { 'workers/triggered_by': 'deployment' }, versions: versions === undefined ? [{ version_id: VID, percentage: 100 }] : versions, created_on: at });
  const ver = (id, tag, at, extra) => Object.assign({ id, annotations: Object.assign(tag === null ? {} : { 'workers/tag': tag }, { 'workers/triggered_by': 'version_upload' }), metadata: { created_on: at, source: 'wrangler', has_preview: true } }, extra || {});
  const file = path.join(tmp, 'd.json');
  const w = data => fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  const dr = (data, since) => { w(data); return run(['deployment', '--file', file, ...(since ? ['--since', since] : [])], f.root); };
  const vr = (data, id, since, depAt) => { w(data); return run(['version', '--file', file, '--id', id, '--build', f.build, ...(since ? ['--since', since] : []), ...(depAt ? ['--deployment', depAt] : [])], f.root); };
  const now = new Date().toISOString(), before = new Date(Date.now() - 700).toISOString();
  console.log('1. read-back: the deployment, then the exact version it serves');
  const dA = dr([dep(now)], now);
  ok(dA.code === 0 && JSON.parse(dA.out).versionId === VID, 'the newest deployment with one version at 100 percent gives that version id', dA);
  ok(dr([dep('2020-01-01T00:00:00Z'), dep(now)], now).code === 0, 'only the NEWEST deployment counts, whatever the order');
  ok(dr([dep(now, [{ version_id: VID, percentage: 50 }, { version_id: VID2, percentage: 50 }])], now).code === 1, 'a split deployment (two versions) fails');
  ok(dr([dep(now, [{ version_id: VID, percentage: 99 }])], now).code === 1, 'one version at less than 100 percent fails');
  ok(dr([dep(now, [{ version_id: VID, percentage: '100' }])], now).code === 1, 'a percentage that is not the number 100 fails');
  ok(dr([dep(now, [])], now).code === 1 && dr([dep(now, null)], now).code === 1, 'no versions fails');
  ok(dr([(() => { const x = dep(now); delete x.versions; return x; })()], now).code === 1, 'a deployment with no versions field fails');
  ok(dr([dep(now, [{ version_id: '--help', percentage: 100 }])], now).code === 1 && dr([dep(now, [{ version_id: 'abc', percentage: 100 }])], now).code === 1, 'a version id that is not a Worker version id fails (never reaches a command line)');
  ok(dr([dep('2020-01-01T00:00:00Z')], now).code === 1, 'an old deployment fails when a start time is given');
  ok(dr([dep('2020-01-01T00:00:00Z')]).code === 0, 'without a start time (-ReadBackOnly) an old deployment is read as history');
  ok(dr([dep(now), Object.assign(dep(now), { versions: [{ version_id: VID2, percentage: 100 }] })], now).code === 1, 'two newest deployments with the same time are ambiguous and fail');
  // The two answers the owner's real run produced (Dec 15 2026), kept as close to verbatim as is safe: only ids are placeholders,
  // the time strings keep Wrangler's own precision (6 and 5 fractional digits).
  const realDep = [{ id: '00000000-0000-4000-8000-0000000000d1', source: 'wrangler', strategy: 'percentage', annotations: { 'workers/triggered_by': 'deployment' }, versions: [{ version_id: VID, percentage: 100 }], created_on: '2026-12-07T07:31:48.374093Z' }];
  const realVer = { id: VID, annotations: { 'workers/tag': f.build, 'workers/triggered_by': 'version_upload' }, metadata: { created_on: '2026-12-07T07:31:47.56572Z', source: 'wrangler', has_preview: true } };
  const rA = dr(realDep), rB = vr(realVer, VID, undefined, JSON.parse(rA.out || '{}').createdOn);
  ok(rA.code === 0 && JSON.parse(rA.out).versionId === VID && rB.code === 0, 'the real answer shapes (6 and 5 digit times, no tag on the deployment) read back as historical', [rA, rB]);
  ok(dr(realDep, now).code === 1 && vr(realVer, VID, now).code === 1, 'the same real answers are too old for a run that started now');
  ok(dr(realDep, '2026-12-07T07:31:48Z').code === 0 && vr(realVer, VID, '2026-12-07T07:31:48Z', '2026-12-07T07:31:48.374093Z').code === 0, 'and fresh for a run that started at that moment');
  ok(dr([dep(now), Object.assign(dep(now), { created_on: undefined })], now).code === 1 && dr([Object.assign(dep(now), { created_on: 'yesterday' })], now).code === 1, 'a deployment with no readable time fails');
  ok(dr([], now).code === 1 && dr({}, now).code === 1 && dr({ deployments: [dep(now)] }, now).code === 1 && dr('not json', now).code === 1 && dr('', now).code === 1 && dr([null], now).code === 1, 'empty, wrapped, non JSON and malformed answers fail');
  ok(dr('\uFEFF' + JSON.stringify([dep(now)]), now).code === 0, 'a leading byte order mark is tolerated');
  ok(dr([dep(now, undefined, { 'workers/tag': f.build, 'workers/triggered_by': 'deployment' })], now).code === 0 && !('tag' in JSON.parse(dr([dep(now, undefined, { 'workers/tag': f.build })], now).out)), 'a deployment level tag is never read, even a matching one');
  ok(vr(ver(VID, f.build, before), VID, now, now).code === 0, 'the exact version carrying the build tag passes');
  ok(vr(ver(VID, f.build, before), VID).code === 0, 'without start or deployment time (-ReadBackOnly) a version passes on its tag alone');
  ok(vr(ver(VID, 'other', before), VID, now, now).code === 1, 'a different tag fails');
  ok(vr(ver(VID, null, before), VID, now, now).code === 1, 'no tag on the version fails');
  ok(vr(ver(VID, null, before, { tag: f.build }), VID).code === 1 && vr(ver(VID, null, before, { annotations: { 'workers/triggered_by': 'x' }, tag: f.build }), VID).code === 1, 'a top level tag field is never accepted');
  // The fixture's build id is the random short id of its commit. With digits only (about 1 in 43) toUpperCase() changes nothing,
  // so the case check uses a fixed id with letters, and first shows that the same id in the right case passes.
  const LETTERS = 'ab12cd34', vrLetters = tag => { w(ver(VID, tag, before)); return run(['version', '--file', file, '--id', VID, '--build', LETTERS], f.root); };
  ok(vrLetters(LETTERS).code === 0, 'a fixed build id with letters passes with its own tag');
  ok(vrLetters(LETTERS.toUpperCase()).code === 1 && vr(ver(VID, f.build + ' ', before), VID).code === 1, 'the tag must match exactly');
  ok(vr(ver(VID, [f.build], before), VID).code === 1 && vr(ver(VID, 5, before), VID).code === 1, 'a tag that is not a string fails');
  ok(vr(ver(VID2, f.build, before), VID, now, now).code === 1, 'an answer for a different version fails');
  ok(vr(ver(undefined, f.build, before), VID).code === 1, 'an answer with no id fails');
  ok(vr([ver(VID, f.build, before)], VID).code === 1 && vr('not json', VID).code === 1 && vr('null', VID).code === 1 && vr('', VID).code === 1, 'array, non JSON and empty answers fail');
  ok(vr(ver(VID, f.build, '2020-01-01T00:00:00Z'), VID, now, now).code === 1, 'an old version fails when a start time is given');
  ok(vr(ver(VID, f.build, new Date(Date.now() + 3600000).toISOString()), VID, now, now).code === 1, 'a version created after the deployment that uses it is inconsistent and fails');
  ok(vr(Object.assign(ver(VID, f.build, before), { metadata: {} }), VID).code === 1 && vr(Object.assign(ver(VID, f.build, before), { metadata: { created_on: 'soon' } }), VID).code === 1, 'a version with no readable time fails');
  ok(vr(ver(VID, f.build, before), 'not-a-version-id').code === 1, 'a bad version id argument fails');
  ok(vr(ver(VID, f.build, before), VID.toUpperCase()).code === 0, 'version ids compare without regard to case');
  ok(dr(JSON.stringify([dep(now, undefined, { 'workers/tag': f.build })]), now).code === 0 && vr(ver(VID, null, before, {}), VID, now, now).code === 1, 'a matching deployment level tag cannot satisfy the version check: the version still has to carry it');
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
  // Pre-Milestone-06 migration: --env production is now a supported target, built under the exact same
  // checks as staging (verify-deploy.js's own buildArgs, unchanged by this file). Still refuses a genuinely
  // unsupported target (never silently falls back to staging's own args for an unrecognized value).
  const prodPlan = run(['plan', '--root', f.root, '--build', f.build, '--env', 'production'], f.root);
  ok(prodPlan.code === 0 && JSON.parse(prodPlan.out).args.includes('production') && !JSON.parse(prodPlan.out).args.includes('staging'), 'a production plan is now accepted, with production (not staging) in its own arguments', prodPlan);
  ok(run(['plan', '--root', f.root, '--build', f.build, '--env', 'preview'], f.root).code === 1, 'an unsupported target (neither staging nor production) is still refused');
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
