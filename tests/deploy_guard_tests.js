// 05M M16: tools/deploy/deploy-guard.js (read-back parsing, digests, pin). Synthetic fixtures only; never runs wrangler.
// Run: node tests/deploy_guard_tests.js (tests/e2e_deploy_guard.py runs it in CI).
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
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
  console.log('1b. production: the settings the deployed version really has');
  {
    const V1 = VID, V2 = VID2, f1 = path.join(tmp, 'pv1.json'), f2 = path.join(tmp, 'pv2.json');
    const T = (name, text) => ({ type: 'plain_text', name, text }), S = name => ({ type: 'secret_text', name }), DB = id => ({ type: 'd1', name: 'DB', id }), A = T('APP_ORIGIN', 'https://a.example');
    const base = [T('ENVIRONMENT', 'production'), T('WRITES_ENABLED', 'false'), DB('db1'), S('BUNGIE_API_KEY'), S('HASH_KEY'), A];
    const put = (file, id, bindings) => fs.writeFileSync(file, JSON.stringify({ id, resources: { bindings } }));
    const one = (bindings, id) => { put(f1, V1, bindings); return run(['production-version', '--file', f1, '--id', id || V1], f.root); };
    const two = (target, live, ...more) => { put(f1, V1, target); put(f2, V2, live); return run(['production-version', '--file', f1, '--id', V1, '--live-file', f2, '--live-id', V2, ...more], f.root); };
    ok(one(base).code === 0, 'production with writes off passes, also without a build tag');
    const w = one([T('ENVIRONMENT', 'production'), T('WRITES_ENABLED', 'true'), DB('db1')]); ok(w.code === 1 && /writes off/.test(w.err), 'writes on is refused', w);
    // the live reading of an authorized release: writes on is expected, and then off is the mismatch
    const read = (bindings, ...more) => { put(f1, V1, bindings); return run(['production-version', '--file', f1, '--id', V1, ...more], f.root); };
    const on = [T('ENVIRONMENT', 'production'), T('WRITES_ENABLED', 'true'), DB('db1')];
    ok(read(on, '--writes', 'on').code === 0 && read(base, '--writes', 'off').code === 0, 'the live version with what is expected passes');
    const off1 = read(base, '--writes', 'on'); ok(off1.code === 1 && /writes on/.test(off1.err), 'expected on, live off: refused', off1);
    ok(['On', 'true', '', 'maybe'].every(v => read(on, '--writes', v).code === 1) && read(on, '--writes').code === 1, 'an expectation that is neither on nor off is refused');
    ok(['True', 'TRUE', ''].every(v => read([T('ENVIRONMENT', 'production'), T('WRITES_ENABLED', v), DB('db1')], '--writes', 'on').code === 1), 'a mistyped live value is never "on"');
    // a way back: always writes off, whatever is expected and whatever is live
    const liveOn = base.map(x => x.name === 'WRITES_ENABLED' ? T('WRITES_ENABLED', 'true') : x); const r1 = two(liveOn, base, '--writes', 'on'); const r2 = two(liveOn, liveOn, '--writes', 'on'); const r3 = two(base, liveOn);
    ok(r1.code === 1 && r2.code === 1 && /writes off/.test(r2.err), 'a rollback target with writes on is refused, also with --writes on', [r1, r2]);
    ok(r3.code === 0, 'and from a live version with writes on, a target with them off is a way back', r3);
    ok(one([T('ENVIRONMENT', 'production'), DB('db1')]).code === 1 && one([T('ENVIRONMENT', 'production'), S('WRITES_ENABLED')]).code === 1 && one([...base, T('WRITES_ENABLED', 'true')]).code === 1, 'writes setting missing, hidden as a secret, or given twice is refused');
    ok(one([T('ENVIRONMENT', 'staging'), T('WRITES_ENABLED', 'false')]).code === 1, 'a staging version is refused');
    ok(one(base, V2).code === 1 && one([]).code === 1 && (fs.writeFileSync(f1, 'nope'), run(['production-version', '--file', f1, '--id', V1], f.root).code === 1), 'another version, no settings, and an unreadable answer are refused');
    ok(two(base, base).code === 0 && two([...base, S('OLD_SECRET')], base).code === 0, 'a target with everything the live version has may replace it');
    const noHash = base.filter(x => x.name !== 'HASH_KEY'), m = two(noHash, base); ok(m.code === 1 && /HASH_KEY/.test(m.err) && !/BUNGIE_API_KEY/.test(m.err), 'a target without a secret the live version has is refused, naming it', m);
    ok(two(base.map(x => x.name === 'DB' ? DB('db2') : x), base).code === 1, 'a target on another database is refused');
    ok(two(base, []).code === 1, 'an unreadable live version is refused');
    const bareDb = base.map(x => x.name === 'DB' ? { type: 'd1', name: 'DB' } : x); ok(one(bareDb).code === 1 && two(bareDb, bareDb).code === 1, 'a database that cannot be told is refused, never taken as equal');
    ok(two(base.map(x => x.name === 'APP_ORIGIN' ? T('APP_ORIGIN', 'https://b.example') : x), base).code === 1 && two(base.filter(x => x !== A), base.filter(x => x !== A)).code === 1, 'a target for another, or an unknown, address is refused');
    const ack = two(noHash, base, '--accept-missing', 'HASH_KEY'); ok(ack.code === 0 && JSON.parse(ack.out).accepted.join() === 'secret_text HASH_KEY', 'a missing secret the owner names is accepted, and reported', ack);
    ok(two(noHash.filter(x => x.name !== 'BUNGIE_API_KEY'), base, '--accept-missing', 'HASH_KEY').code === 1, 'naming one does not cover another');
    const CODE = S('ADMIN_WA_ENROLL_CODE'), ex = two([...base, S('OLD')], base);
    ok(two(base, [...base, CODE]).code === 0 && /secret_text OLD/.test(ex.out), 'the one-time enrollment code is never required; anything extra is reported', ex);
    ok(two([...base, CODE], base).code === 1 && two([...base, CODE], [...base, CODE]).code === 0, 'a target that would bring an old enrollment code back is refused');
  }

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
  { // what wrangler itself would deploy, not what a line of the file seems to say
    const cfg = path.join(os.tmpdir(), 'guard-writes-' + process.pid + '.toml'), head = 'name = "x"\n', P = '[env.production]\nname = "p"\n[env.production.vars]\n';
    const writes = text => { fs.writeFileSync(cfg, text); const r = run(['writes', '--root', f.root, '--config', cfg], f.root); return r; };
    ok(JSON.parse(writes(head + P + 'WRITES_ENABLED = "false"\n').out).writes === 'off' && JSON.parse(writes(head + P + '# WRITES_ENABLED = "true"\nWRITES_ENABLED = "true"   # on\n').out).writes === 'on', 'writes: the plain forms are read');
    const decoy = '[env.production.define]\nWRITES_ENABLED = "false"\n';
    for (const [what, text] of [['a quoted key, with a decoy line in another table', head + P + '"WRITES_ENABLED" = "true"\n' + decoy], ['single quotes, with a decoy', head + P + "WRITES_ENABLED = 'true'\n" + decoy],
      ['a decoy inside a multi line string', head + P + '"WRITES_ENABLED" = "true"\nNOTE = \"\"\"\nWRITES_ENABLED = "false"\n\"\"\"\n'], ['a commented section heading before a decoy table', head + '# [env.production]\n[env.other.vars]\nWRITES_ENABLED = "false"\n' + P + 'WRITES_ENABLED = "true"\n']]){
      const r = writes(text); ok(!(r.code === 0 && JSON.parse(r.out).writes === 'off'), 'writes: never read as off while wrangler would deploy on: ' + what, r);
    }
    for (const [what, text] of [['mistyped', head + P + 'WRITES_ENABLED = "True"\n'], ['a bare boolean', head + P + 'WRITES_ENABLED = true\n'], ['missing', head + P + 'OTHER = "x"\n'], ['twice', head + P + 'WRITES_ENABLED = "false"\nWRITES_ENABLED = "true"\n'], ['no production section', head], ['unreadable', '[env.production\n']])
      ok(writes(text).code === 1, 'writes: refused when ' + what);
    fs.rmSync(cfg, { force: true });
  }
  // Pre-Milestone-06 migration: --env production is now a supported target, built under the exact same
  // checks as staging (verify-deploy.js's own buildArgs, unchanged by this file). Still refuses a genuinely
  // unsupported target (never silently falls back to staging's own args for an unrecognized value).
  const prodPlan = run(['plan', '--root', f.root, '--build', f.build, '--env', 'production'], f.root);
  ok(prodPlan.code === 0 && JSON.parse(prodPlan.out).args.includes('production') && !JSON.parse(prodPlan.out).args.includes('staging'), 'a production plan is now accepted, with production (not staging) in its own arguments', prodPlan);
  ok(run(['plan', '--root', f.root, '--build', f.build, '--env', 'preview'], f.root).code === 1, 'an unsupported target (neither staging nor production) is still refused');
  console.log('3. inputs as bytes, integrity, environment, staging (PR 130 review)');
  fs.writeFileSync(path.join(f.root, 'worker/app/node_modules/wrangler/package.json'), JSON.stringify({ name: 'wrangler', version: '9.9.9', main: 'index.js', bin: { wrangler: 'bin/wrangler.js' } }));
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
  const envOf = e => cp.spawnSync(process.execPath, [guard, 'env', '--root', f.root], { cwd: f.root, encoding: 'utf8', env: Object.assign({}, process.env, e) });
  ok(envOf({}).status === 0 && envOf({ WRANGLER_SEND_METRICS: 'false' }).status === 0, 'a clean terminal and the telemetry variable are allowed');
  for (const n of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_KEY', 'CLOUDFLARE_EMAIL', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_USER_SERVICE_KEY', 'CF_API_TOKEN', 'CF_API_KEY', 'CF_EMAIL', 'CF_ACCOUNT_ID', 'cloudflare_api_token', 'CLOUDFLARE_SOMETHING_NEW']){ const r = envOf({ [n]: 'SYNTHETIC-TOKEN-VALUE' }); ok(r.status === 1 && r.stderr.includes(n) && !/SYNTHETIC/.test(r.stderr + r.stdout), 'only the saved login: ' + n + ' is refused by name, its value is never shown', r.stderr); }
  for (const n of ['.env', '.env.staging', '.env.local', '.ENV', '.dev.vars', 'wrangler.jsonc']){ const p = path.join(f.root, 'worker/app', n); fs.writeFileSync(p, 'CLOUDFLARE_API_TOKEN=SYNTHETIC\n'); const r = envOf({}); fs.rmSync(p); ok(r.status === 1 && r.stderr.includes(n) && !/SYNTHETIC/.test(r.stderr), 'a file wrangler reads by itself is refused for every command, also a read: ' + n, r.stderr); }
  { const W = { home: 'C:\\Users\\me', win: true }, L = { home: '/home/me', win: false }, mv = require(guard).loginMoved;
    ok(!mv({ APPDATA: 'c:\\users\\ME\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\me' }, W).length && !mv({}, W).length && !mv({ XDG_CONFIG_HOME: '/home/me/.config' }, L).length && !mv({ HOME: '/x' }, L).length, 'the usual folders are fine');
    ok(mv({ xdg_config_home: 'C:\\Users\\me\\.config' }, W)[0] === 'XDG_CONFIG_HOME' && mv({ AppData: 'D:\\x' }, W)[0] === 'APPDATA' && mv({ USERPROFILE: 'D:\\x' }, W)[0] === 'USERPROFILE' && mv({ XDG_CONFIG_HOME: '/tmp/x' }, L).length === 1, 'a variable that moves the saved login is refused');
    const r = envOf({ XDG_CONFIG_HOME: path.join(tmp, 'elsewhere') }); ok(r.status === 1 && /XDG_CONFIG_HOME/.test(r.stderr) && !/elsewhere/.test(r.stderr), 'also by the command, without showing where', r.stderr); }
  { const r = envOf({ CLOUDFLARE_API_TOKEN: '' }); ok(r.status === 1, 'also when it is empty'); }
  { const G = a => cp.execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: f.root, encoding: 'utf8' }).trim(), head = G(['rev-parse', 'HEAD']), on = c => run(['main', '--root', f.root, '--commit', c], f.root), tree = G(['rev-parse', 'HEAD^{tree}']);
    try { G(['update-ref', '-d', 'refs/remotes/origin/main']); } catch {}
    ok(on(head).code === 1 && /git fetch origin/.test(on(head).err), 'a checkout that does not know origin/main deploys nothing', on(head));
    const next = G(['commit-tree', tree, '-p', head, '-m', 'later on main']), side = G(['commit-tree', tree, '-p', head, '-m', 'a branch']);
    G(['update-ref', 'refs/remotes/origin/main', next]);
    ok(on(next).code === 0 && on(head).code === 0, 'main itself and what was merged before it are accepted', on(head));
    ok(on(side).code === 1 && /is not on main/.test(on(side).err), 'a commit of a branch is refused, also with the same files', on(side));
    G(['update-ref', 'refs/remotes/origin/main', head]); ok(on(next).code === 1, 'an old copy of main refuses too much, never too little');
    const alone = G(['commit-tree', tree, '-m', 'never merged']), fake = G(['commit-tree', tree, '-p', alone, '-m', 'pretends']); G(['replace', head, fake]);
    ok(cp.spawnSync('git', ['merge-base', '--is-ancestor', alone, head], { cwd: f.root }).status === 0 && on(alone).code === 1, 'a git replacement that makes a commit look merged does not count'); G(['replace', '-d', head]);
    ok(on('main').code === 1 && on('0'.repeat(40)).code === 1, 'a name or an unknown commit is refused'); }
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
