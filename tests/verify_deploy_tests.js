// 05M M16: tools/deploy/verify-deploy.js. Never runs wrangler (confirmed below: this test never puts a
// wrangler binary on PATH at all, and the tool under test has no code path that shells out to one). Uses a
// disposable throwaway git repo to control HEAD and dirty-tree state without touching the real repo.
// Run: node tests/verify_deploy_tests.js (tests/e2e_verify_deploy.py runs it in CI).
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const { buildCommand, checkBundle } = require('../tools/deploy/verify-deploy.js');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
const throws = (f) => { try { f(); return null; } catch (e) { return e.message; } };

function tmpRepo(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-deploy-'));
  cp.execFileSync('git', ['init', '-q'], { cwd: dir });
  cp.execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  cp.execFileSync('git', ['config', 'user.name', 'test'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'readme.md'), 'x\n');
  cp.execFileSync('git', ['add', '-A'], { cwd: dir });
  cp.execFileSync('git', ['commit', '-q', '-m', 'fixture'], { cwd: dir });
  const head = cp.execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  const headFull = cp.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  return { dir, head, headFull };
}

console.log('1. a clean tree at the exact HEAD builds the expected command');
{
  const { dir, head } = tmpRepo();
  const cmd = buildCommand({ build: head, cwd: dir });
  ok(cmd === 'wrangler deploy --env staging --strict --tag ' + head + ' --define "D2CC_BUILD:\'' + head + '\'"', 'the command has --strict, --tag and --define D2CC_BUILD with the same id', cmd);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('2. a dirty working tree is refused, command never built');
{
  const { dir, head } = tmpRepo();
  fs.writeFileSync(path.join(dir, 'readme.md'), 'changed, not committed\n');
  const msg = throws(() => buildCommand({ build: head, cwd: dir }));
  ok(msg && /uncommitted/.test(msg), 'the refusal names the uncommitted change', msg);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('3. a build id that does not match HEAD is refused (the exact live bug this exists to prevent: a stale id deployed under the wrong label)');
{
  const { dir } = tmpRepo();
  const msg = throws(() => buildCommand({ build: 'ffffffff', cwd: dir }));
  ok(msg && /does not match HEAD/.test(msg), 'the refusal says the build id does not match HEAD', msg);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('4. a --tag that differs from --build is refused, not silently deployed as two different labels');
{
  const { dir, head } = tmpRepo();
  const msg = throws(() => buildCommand({ build: head, tag: 'ffffffff', cwd: dir }));
  ok(msg && /must be the same value/.test(msg), 'the refusal names the tag/build mismatch', msg);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('5. an invalid env is refused');
{
  const { dir, head } = tmpRepo();
  const msg = throws(() => buildCommand({ build: head, env: 'production-but-typo', cwd: dir }));
  ok(msg && /--env must be/.test(msg), 'the refusal names the bad env', msg);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('5b. --env production is now a supported target, built under the exact same checks as staging');
{
  const { dir, head } = tmpRepo();
  const cmd = buildCommand({ build: head, env: 'production', cwd: dir });
  ok(cmd === 'wrangler deploy --env production --strict --tag ' + head + ' --define "D2CC_BUILD:\'' + head + '\'"', 'production builds the expected command, env swapped in, nothing else different from staging', cmd);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('5b-ii. production still refuses a dirty tree and a build id that does not match HEAD -- not exempt from any other check');
{
  const { dir, head } = tmpRepo();
  fs.writeFileSync(path.join(dir, 'dirty.txt'), 'x');
  const dirtyMsg = throws(() => buildCommand({ build: head, env: 'production', cwd: dir }));
  ok(dirtyMsg && /uncommitted changes/.test(dirtyMsg), 'production still refuses a dirty tree', dirtyMsg);
  fs.rmSync(path.join(dir, 'dirty.txt'));
  const wrongMsg = throws(() => buildCommand({ build: 'deadbeef', env: 'production', cwd: dir }));
  ok(wrongMsg && /does not match HEAD/.test(wrongMsg), 'production still refuses a build id that does not match HEAD', wrongMsg);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('5c. a --build with a "-<n>" revision suffix matching HEAD\'s commit id is accepted (the real staging convention, e.g. abdf0f0-1)');
{
  const { dir, head } = tmpRepo();
  const build = head.slice(0, 7) + '-1';
  const cmd = buildCommand({ build, cwd: dir });
  ok(cmd.includes(build), 'a revision-suffixed build id matching HEAD\'s own commit is accepted, not refused', cmd);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('5d. a 10-character build id whose first 8 match HEAD but whose last 2 do not is still refused -- proves the HEAD check compares against the real full sha, not just the 8-character --short form (which could never prove a 9th/10th character wrong, since a longer string can never be its own prefix)');
{
  const { dir, headFull } = tmpRepo();
  const tenChars = headFull.slice(0, 10);
  const tamperedLast = tenChars.slice(0, 9) + (tenChars[9] === 'f' ? 'e' : 'f');
  const msg = throws(() => buildCommand({ build: tamperedLast, cwd: dir }));
  ok(msg && /does not match HEAD/.test(msg), 'a build id with a genuinely wrong 9th/10th hex character is refused, not accepted', { tamperedLast, headFull, msg });
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('5e. a full 40-character HEAD sha is accepted as --build (docs/staging-setup.md\'s own documented convention, "-Build <commit sha>"), with strict matching against the real full sha still enforced');
{
  const { dir, headFull } = tmpRepo();
  const cmd = buildCommand({ build: headFull, cwd: dir });
  ok(cmd.includes(headFull), 'the full 40-character HEAD sha is accepted, not refused as "too long"', cmd);
  const tampered = headFull.slice(0, 39) + (headFull[39] === 'f' ? 'e' : 'f');
  const msg = throws(() => buildCommand({ build: tampered, cwd: dir }));
  ok(msg && /does not match HEAD/.test(msg), 'a full-length sha with its last character tampered is still refused -- strict matching is not loosened by accepting longer ids', msg);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('5f. a full 40-character sha WITH a "-<n>" revision suffix is refused, even though it matches HEAD and the shape regex -- worker/app/src/adminapi.js only accepts D2CC_BUILD up to 40 characters total, so a 42-character value would deploy fine but leave the Worker reporting its own build as null');
{
  const { dir, headFull } = tmpRepo();
  const tooLong = headFull + '-1';   // 42 characters: a real commit, a valid suffix shape, still too long overall
  const msg = throws(() => buildCommand({ build: tooLong, cwd: dir }));
  ok(msg && /adminapi\.js/.test(msg) && /40 characters/.test(msg), 'the refusal names the Worker\'s own 40-character limit, not just "refused"', msg);
  // a short id WITH the same suffix shape still has room and is accepted (not a blanket ban on suffixes)
  const build = headFull.slice(0, 8) + '-1';
  const cmd = buildCommand({ build, cwd: dir });
  ok(cmd.includes(build), 'a short id with the same revision-suffix shape is still accepted -- only the combination that overflows 40 characters is refused', cmd);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('6. this module never shells out to a program named wrangler');
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'tools', 'deploy', 'verify-deploy.js'), 'utf8');
  ok(!/exec\w*\(\s*['"]wrangler/.test(src) && !/spawn\w*\(\s*['"]wrangler/.test(src), 'no exec/spawn call names wrangler anywhere in this file -- the command is only ever printed as a string');
}

console.log('7. checkBundle finds the define when present, and reports when it is missing -- correct esbuild --define semantics: the identifier is REPLACED by the literal, so a correct bundle contains the build id as a quoted string, not the text "D2CC_BUILD"');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-deploy-bundle-'));
  // this is what `wrangler deploy --define "D2CC_BUILD:'a1b2c3d4'"` actually produces: the bare identifier
  // is gone, replaced by the literal string value everywhere it appeared in the source.
  fs.writeFileSync(path.join(dir, 'worker.js'), "const x = 'a1b2c3d4';\n");
  ok(checkBundle(dir, 'a1b2c3d4').length === 0, 'a bundle containing the build id as a literal (the define correctly applied) has no finding');
  fs.writeFileSync(path.join(dir, 'worker.js'), "const x = null; // no define at all\n");
  const findings = checkBundle(dir, 'a1b2c3d4');
  ok(findings.length === 1 && /no bundled file contains the build id/.test(findings[0]), 'a bundle missing the define entirely is reported', findings);
  // the UNDEFINED shape -- the exact lines in worker/app/src/adminapi.js (33-34), verbatim: the bare
  // identifier is still present, unresolved, because --define was never applied (a local run, a test, or a
  // dry-run bundle produced without the flag). Must not be mistaken for success.
  fs.writeFileSync(path.join(dir, 'worker.js'),
    "    // set at deploy time (wrangler deploy --define \"D2CC_BUILD:'<tag>'\"); absent in local runs and tests\n" +
    "    config: { build: typeof D2CC_BUILD === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(D2CC_BUILD) ? D2CC_BUILD : null },\n");
  const findings2 = checkBundle(dir, 'a1b2c3d4');
  ok(findings2.length === 1 && /typeof D2CC_BUILD/.test(findings2[0]), 'a bundle with "typeof D2CC_BUILD" still unresolved (define not applied) is reported, not mistaken for success', findings2);
  // and the CORRECTLY DEFINED shape of those same real lines, comment included: esbuild replaces every
  // CODE reference to the bare D2CC_BUILD identifier with the literal string, but its default (non-
  // minified) output leaves a comment's own text completely untouched -- the comment above still says
  // "D2CC_BUILD:'<tag>'" literally even on a perfectly good deploy. A check that flagged any bare
  // appearance of the name (not just the specific unresolved-identifier usage) would wrongly flag this.
  fs.writeFileSync(path.join(dir, 'worker.js'),
    "    // set at deploy time (wrangler deploy --define \"D2CC_BUILD:'<tag>'\"); absent in local runs and tests\n" +
    "    config: { build: typeof 'a1b2c3d4' === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test('a1b2c3d4') ? 'a1b2c3d4' : null },\n");
  ok(checkBundle(dir, 'a1b2c3d4').length === 0, 'the same real lines, correctly defined, with the comment\'s own "D2CC_BUILD" text still present verbatim, has no finding', checkBundle(dir, 'a1b2c3d4'));
  // a full 40-character sha works the same way as a short one
  const full = 'c'.repeat(40);
  fs.writeFileSync(path.join(dir, 'worker.js'), "const x = '" + full + "';\n");
  ok(checkBundle(dir, full).length === 0, 'checkBundle also accepts a full 40-character build id', checkBundle(dir, full));
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('8. checkBundle on a nonexistent directory or bad build id fails closed, not silently clean');
{
  ok(checkBundle('/no/such/dir/at/all', 'a1b2c3d4').length > 0, 'a nonexistent bundle directory is a finding, not a clean pass');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-deploy-bundle2-'));
  ok(checkBundle(dir, 'not-hex!!').length > 0, 'an invalid build id is a finding, not a clean pass');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('9. CLI end to end: prints the command on success, never executes anything');
{
  const { dir, head } = tmpRepo();
  const r = cp.spawnSync('node', [path.join(__dirname, '..', 'tools', 'deploy', 'verify-deploy.js'), '--build', head], { cwd: dir, encoding: 'utf8' });
  ok(r.status === 0 && r.stdout.includes('wrangler deploy') && r.stdout.includes(head), 'the CLI prints the command for the owner to run themselves', r.stdout + r.stderr);
  ok(/never runs wrangler/.test(r.stdout), 'the CLI output itself says it never runs wrangler');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('10. CLI end to end: a refusal exits 1 and prints no command at all');
{
  const { dir } = tmpRepo();
  const r = cp.spawnSync('node', [path.join(__dirname, '..', 'tools', 'deploy', 'verify-deploy.js'), '--build', 'ffffffff'], { cwd: dir, encoding: 'utf8' });
  ok(r.status === 1, 'a mismatched build id exits 1');
  ok(!(r.stdout + r.stderr).includes('wrangler deploy --env'), 'no deploy command is printed on refusal');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('\n%d ok, %d failed', pass, fail);
process.exit(fail ? 1 : 0);
