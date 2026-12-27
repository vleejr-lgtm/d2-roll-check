// 05M M03-M05: tools/ops/secretscan.js must fail closed. Builds disposable temp git repos and asserts the
// scanner never reports a clean result when it could not actually read everything it should have.
// Run: node tests/secretscan_tests.js (tests/e2e_secretscan.py runs it in CI).
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const { scan } = require('../tools/ops/secretscan.js');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };

function tmpRepo(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secretscan-'));
  cp.execFileSync('git', ['init', '-q'], { cwd: dir });
  cp.execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  cp.execFileSync('git', ['config', 'user.name', 'test'], { cwd: dir });
  return dir;
}
function commit(dir, files){
  for (const [name, content] of Object.entries(files)){
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  cp.execFileSync('git', ['add', '-A'], { cwd: dir });
  cp.execFileSync('git', ['commit', '-q', '-m', 'fixture'], { cwd: dir });
}

console.log('invalid repository');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secretscan-norepo-'));
  const r = scan(dir);
  ok(r.enumerationFailed === true, 'a directory with no git repository fails closed, not clean', r);
  ok(r.findings.length === 0 && r.files === 0, 'reports zero files scanned, not a clean pass');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('injected git failure');
{
  const missing = path.join(os.tmpdir(), 'secretscan-does-not-exist-' + Date.now());
  const r = scan(missing);
  ok(r.enumerationFailed === true, 'a nonexistent root fails closed (git itself cannot run there)', r);
}

console.log('clean fixture');
{
  const dir = tmpRepo();
  commit(dir, { 'readme.md': '# nothing here\n', 'src/app.js': 'console.log("hi");\n' });
  const r = scan(dir);
  ok(r.enumerationFailed === false, 'enumeration succeeds');
  ok(r.files === 2, 'counts every tracked file exactly once', r.files);
  ok(r.findings.length === 0, 'no findings on a clean fixture', r.findings);
  ok(r.unreadable.length === 0, 'nothing unreadable on a clean fixture', r.unreadable);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('excluded binary (documented exclusion, must stay excluded)');
{
  const dir = tmpRepo();
  // a fake secret-shaped string inside a file whose extension is on the documented skip list
  commit(dir, { 'assets/fake.png': 'github_pat_' + 'x'.repeat(40) });
  const r = scan(dir);
  ok(r.findings.length === 0, 'a documented binary extension is never scanned, even if it looks like a secret', r.findings);
  ok(r.unreadable.length === 0, 'an intentionally skipped extension is not reported as unreadable', r.unreadable);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('unreadable tracked file (unexpected I/O failure, not a documented exclusion)');
{
  const dir = tmpRepo();
  commit(dir, { 'src/real.js': 'console.log(1);\n' });
  // tracked in git, but removed from the working tree: a real-world "unreadable tracked file" (deleted,
  // permission denied, a submodule gap, ...) without needing OS-specific permission tricks
  fs.rmSync(path.join(dir, 'src', 'real.js'));
  const r = scan(dir);
  ok(r.enumerationFailed === false, 'enumeration itself still succeeds (git ls-files lists it)');
  ok(r.unreadable.length === 1 && r.unreadable[0].file === 'src/real.js', 'the missing tracked file is reported as unreadable, not silently skipped', r.unreadable);
  ok(!r.unreadable[0].reason || !/[A-Za-z0-9+/]{20,}/.test(JSON.stringify(r.unreadable[0]).replace(/stat failed:\s*\w+|read failed:\s*\w+/, '')), 'the unreadable report carries no file content');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('marks');
{
  // marks tell one secret from another of the same kind in the same file
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secretscan-marks-')), git = (...a) => cp.execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  const put = (f, t) => { fs.writeFileSync(path.join(dir, f), t); git('add', '-A'); const r = scan(dir); return r.findings.find(x => x.file === f).marks; };
  const key = b => '-----BEGIN ' + 'PRIVATE KEY-----\n' + b + '\n-----END ' + 'PRIVATE KEY-----\n';
  const one = put('k.txt', key('AAAA')), two = put('k.txt', key('BBBB')), both = put('k.txt', key('AAAA') + key('BBBB'));
  ok(one.length === 1 && one[0] !== two[0] && both.includes(one[0]) && both.includes(two[0]), 'two private keys have different marks although their first line is the same');
  ok(put('.env', 'A=1')[0] !== put('.env', 'A=2')[0], 'a file that must not be committed: its mark follows its content');
  const tok = n => 'gh' + 'p_' + String(n).padStart(40, 'x') + '\n', many = n => Array.from({ length: n }, (_, i) => tok(i)).join('');
  const m60 = put('t.txt', many(60)), m61 = put('t.txt', many(61)); ok(m60.length === 50 && m61.some(m => !m60.includes(m)), 'more than 50 in one file: another one still changes the marks');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('synthetic finding (value must never be printed)');
{
  const dir = tmpRepo();
  const token = 'ghp_' + 'A1b2C3d4'.repeat(5); // fake, fixture-only shape matching the GitHub token rule
  commit(dir, { 'config/leaked.txt': 'token = "' + token + '"\n' });
  const r = scan(dir);
  ok(r.findings.length === 1 && r.findings[0].file === 'config/leaked.txt' && r.findings[0].kind === 'GitHub token', 'the planted secret is found and classified', r.findings);
  ok(JSON.stringify(r.findings).indexOf(token) === -1, 'the finding record itself never carries the matched value', r.findings);
  // also check the CLI's own stdout never leaks the value, only file/kind (the CLI exits 1 on a finding,
  // so the output is read from the thrown error, not a normal return)
  let out;
  try { out = cp.execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'ops', 'secretscan.js'), dir], { encoding: 'utf8' }); }
  catch (e) { out = e.stdout || ''; }
  ok(out.indexOf(token) === -1, 'the CLI output never prints the matched value either', out);
  const cli = ci => { try { return cp.execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'ops', 'secretscan.js'), dir], { encoding: 'utf8', env: Object.assign({}, process.env, { GITHUB_ACTIONS: ci }) }); } catch (e) { return (e.status === 1 ? '' : 'exit ' + e.status) + (e.stdout || ''); } };
  const local = cli(''), pub = cli('true');
  ok(/GitHub token in config\/leaked\.txt/.test(local) && !local.includes(token) && !local.includes(r.findings[0].marks[0]), 'on a PC: kind and file, no value and no digest', local);
  ok(/possible secret in 1 place/.test(pub) && !/leaked|GitHub token/.test(pub) && !pub.includes(token), 'in CI, whose logs are public: only how many', pub);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('CLI exit code');
{
  const dir = tmpRepo();
  commit(dir, { 'readme.md': 'clean\n' });
  let code = 0;
  try { cp.execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'ops', 'secretscan.js'), dir], { encoding: 'utf8' }); }
  catch (e) { code = e.status; }
  ok(code === 0, 'a clean repo exits 0');
  fs.rmSync(dir, { recursive: true, force: true });

  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'secretscan-norepo2-'));
  try { cp.execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'ops', 'secretscan.js'), dir2], { encoding: 'utf8' }); code = 0; }
  catch (e) { code = e.status; }
  ok(code === 1, 'a failed enumeration exits 1, not 0 (fail closed end to end)');
  fs.rmSync(dir2, { recursive: true, force: true });
}

console.log('\n%d ok, %d failed', pass, fail);
process.exit(fail ? 1 : 0);
