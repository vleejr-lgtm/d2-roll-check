// 05M M13/M14/M16: tools/deploy/site-inventory.js. Builds disposable fixture directories (never the real
// _site) and checks the inventory/build-stamp logic directly, plus the CLI end to end with a synthetic key
// only. Run: node tests/site_inventory_tests.js (tests/e2e_site_inventory.py runs it in CI).
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const { checkInventory, checkBuildStamp, EXPECTED_ROOT, EXPECTED_DIRS } = require('../tools/deploy/site-inventory.js');
const realReadFileSync = fs.readFileSync;
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };

function fixture(files){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-inv-'));
  for (const [name, content] of Object.entries(files)){
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

function cleanBuild(buildId){
  const files = {};
  for (const f of EXPECTED_ROOT) files[f] = f === 'sw.js' ? "const CACHE = 'd2rc-" + buildId + "';\nconst LOCAL = CACHE === 'd2rc-' + '__BUI' + 'LD__';\n" : (/\.(html)$/.test(f) ? '<script src="core.js?v=' + buildId + '"></script>' : '/* ' + f + ' */');
  for (const d of EXPECTED_DIRS) files[d + '/.keep'] = '';
  return files;
}

console.log('1. a clean build has no findings');
{
  const buildId = 'a1b2c3d4';
  const dir = fixture(cleanBuild(buildId));
  const findings = [...checkInventory(dir), ...checkBuildStamp(dir, buildId)];
  ok(findings.length === 0, 'no findings on an exact, correctly-stamped build', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('2. a missing required file is caught');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  delete files['armor.html'];
  const dir = fixture(files);
  const findings = checkInventory(dir);
  ok(findings.some(f => f.includes('missing required file: armor.html')), 'the missing file is named', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('3. an unexpected debug/private file is caught');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  files['debug-notes.html'] = '<p>never meant to ship</p>';
  files['.env'] = 'SHOULD_NEVER_BE_HERE=1';
  const dir = fixture(files);
  const findings = checkInventory(dir);
  ok(findings.some(f => f.includes('unexpected published file or directory: debug-notes.html')), 'an unexpected html file is caught', findings);
  ok(findings.some(f => f.includes('unexpected published file or directory: .env')), 'an unexpected dotfile is caught', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('4. a missing required directory is caught');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  delete files['icons/.keep'];
  const dir = fixture(files);
  const findings = checkInventory(dir);
  ok(findings.some(f => f.includes('missing required directory: icons')), 'the missing directory is named', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('5. Worker-only extras (cloud/, config.js, _headers) are allowed, not flagged');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  files['config.js'] = 'window.D2RC_CONFIG = { apiKey: "not-a-real-secret-placeholder", clientId: "cloud" };\n';
  files['_headers'] = '/*\n  X-Content-Type-Options: nosniff\n';
  files['cloud/cloudapi.js'] = '/* cloud */';
  const dir = fixture(files);
  const findings = checkInventory(dir);
  ok(findings.length === 0, 'a Worker-style build with its own extras is still clean', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('6. build-stamp mismatch is caught');
{
  const files = cleanBuild('a1b2c3d4');
  files['index.html'] = '<script src="core.js?v=wrongstamp"></script>';
  const dir = fixture(files);
  const findings = checkBuildStamp(dir, 'a1b2c3d4');
  ok(findings.some(f => f.includes('index.html') && f.includes('wrongstamp')), 'the mismatched ?v= is named with both the found and expected value', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('7. a leftover literal __BUILD__ (not the sw.js exception) is caught');
{
  const files = cleanBuild('a1b2c3d4');
  files['core.js'] = "const x = '__BUILD__';\n";
  const dir = fixture(files);
  const findings = checkBuildStamp(dir, 'a1b2c3d4');
  ok(findings.some(f => f.includes('core.js') && f.includes('__BUILD__')), 'an un-sedded placeholder outside sw.js is caught', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('8. sw.js\'s own documented split is never flagged as a leftover placeholder');
{
  const files = cleanBuild('a1b2c3d4'); // already contains the real sw.js split from cleanBuild()
  const dir = fixture(files);
  const findings = checkBuildStamp(dir, 'a1b2c3d4');
  ok(!findings.some(f => f.includes('sw.js')), 'sw.js itself has no finding', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('9. sw.js WOULD still be caught if it had a real, separate leftover placeholder beyond its own split');
{
  const files = cleanBuild('a1b2c3d4');
  files['sw.js'] = "const CACHE = 'd2rc-a1b2c3d4';\nconst LOCAL = CACHE === 'd2rc-' + '__BUI' + 'LD__';\nconst oops = '__BUILD__';\n";
  const dir = fixture(files);
  const findings = checkBuildStamp(dir, 'a1b2c3d4');
  ok(findings.some(f => f.includes('sw.js')), 'a genuine extra leftover in sw.js is still caught, not blanket-exempted', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('10. a runtime-built "?v=" + BUILD concatenation (inline <script> or .js source) is not a false positive');
{
  // the exact shape found live against this repo's own migrate.html (line 295) and several worker .js files:
  // '?v=' + v is normal code, not a literal reference, and must never be compared against the expected build id
  const files = cleanBuild('a1b2c3d4');
  files['index.html'] = '<script src="core.js?v=a1b2c3d4"></script>\n<script>try { w = new Worker(\'migration.worker.js\' + (v ? \'?v=\' + v : \'\')); } catch {}</script>';
  files['shell.js'] = "const q = ver ? '?v=' + ver : '';\n";
  const dir = fixture(files);
  const findings = checkBuildStamp(dir, 'a1b2c3d4');
  ok(findings.length === 0, 'runtime string-built ?v= references inside inline scripts or .js source never produce a finding', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('11. a real mismatched ?v= inside a nav link carrying a #fragment is still caught, fragment excluded from the comparison');
{
  const files = cleanBuild('a1b2c3d4');
  files['index.html'] = '<script src="core.js?v=a1b2c3d4"></script>\n<a href="armor.html?v=WRONGSTAMP#open=a9">Armor</a>\n<a href="index.html?v=a1b2c3d4#home">Home</a>';
  const dir = fixture(files);
  const findings = checkBuildStamp(dir, 'a1b2c3d4');
  ok(findings.some(f => f.includes('WRONGSTAMP')), 'a genuinely wrong stamp next to a #fragment is still caught', findings);
  ok(!findings.some(f => f.includes('#home')), 'a correct stamp next to a #fragment is never flagged (the fragment is excluded, not compared)', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('12. CLI end to end, synthetic credentials only, never printed');
{
  const buildId = 'a1b2c3d4';
  const fakeKey = 'not-a-real-secret-placeholder';
  const dir = fixture({ ...cleanBuild(buildId), 'config.js': 'window.D2RC_CONFIG = { apiKey: "' + fakeKey + '", clientId: "cloud" };\n' });
  const r = cp.spawnSync('node', [path.join(__dirname, '..', 'tools', 'deploy', 'site-inventory.js'), dir, buildId], { encoding: 'utf8' });
  ok(r.status === 0, 'a clean build (with a synthetic config.js) exits 0', r.stdout + r.stderr);
  ok(!(r.stdout + r.stderr).includes(fakeKey), 'the synthetic key never appears in the tool\'s own output');
  fs.rmSync(dir, { recursive: true, force: true });

  const dir2 = fixture(cleanBuild(buildId));
  delete require.cache[require.resolve('../tools/deploy/site-inventory.js')];
  fs.rmSync(path.join(dir2, 'armor.html'));
  const r2 = cp.spawnSync('node', [path.join(__dirname, '..', 'tools', 'deploy', 'site-inventory.js'), dir2, buildId], { encoding: 'utf8' });
  ok(r2.status === 1, 'a broken build exits 1 from the CLI, not just from the library function');
  fs.rmSync(dir2, { recursive: true, force: true });
}

console.log('13. EXPECTED_ROOT matches what pages.yml would actually build from this real checkout right now');
{
  // replicates pages.yml's own build steps exactly (cp *.html *.css *.js manifest.webmanifest .nojekyll,
  // cp -r icons assets, rm config.js, sed __BUILD__). The point of this check: if a root file is ever
  // added or removed without updating EXPECTED_ROOT in this same file, THIS test fails, not a future
  // production deploy.
  const repoRoot = path.join(__dirname, '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-inv-real-'));
  const rootFiles = fs.readdirSync(repoRoot).filter(f => /\.(html|css|js)$/.test(f) && f !== 'config.js');
  for (const f of [...rootFiles, 'manifest.webmanifest', '.nojekyll']) fs.copyFileSync(path.join(repoRoot, f), path.join(dir, f));
  for (const d of ['icons', 'assets']) fs.cpSync(path.join(repoRoot, d), path.join(dir, d), { recursive: true });
  const buildId = 'cafef00d';
  for (const f of fs.readdirSync(dir)){
    const full = path.join(dir, f);
    if (fs.statSync(full).isFile() && /\.(html|js)$/.test(f)) fs.writeFileSync(full, fs.readFileSync(full, 'utf8').split('__BUILD__').join(buildId));
  }
  const findings = [...checkInventory(dir), ...checkBuildStamp(dir, buildId)];
  ok(findings.length === 0, 'the real checkout, built the same way pages.yml does, matches EXPECTED_ROOT with no findings', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('14a. config.js, which holds the real API key on a Pages build, is never read into memory by checkBuildStamp at all -- not just never printed');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  files['config.js'] = 'window.D2RC_CONFIG = { apiKey: "the-real-secret-must-never-be-opened", clientId: "cloud" };\n';
  const dir = fixture(files);
  const seenPaths = [];
  fs.readFileSync = (p, ...rest) => { seenPaths.push(String(p)); return realReadFileSync(p, ...rest); };
  try {
    checkBuildStamp(dir, buildId);
  } finally {
    fs.readFileSync = realReadFileSync;
  }
  ok(!seenPaths.some(p => p.endsWith('config.js')), 'checkBuildStamp never calls readFileSync on config.js', seenPaths.filter(p => p.endsWith('.js')));
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('14. a Worker-style build stamp (hex + "-<n>" revision suffix, or the literal "cloud") is accepted, not a false "not a plausible build stamp"');
{
  for (const buildId of ['abdf0f0-1', '6c91a22', 'cloud', 'a'.repeat(40), 'b'.repeat(40) + '-2']){
    const files = cleanBuild(buildId);
    const dir = fixture(files);
    const findings = checkBuildStamp(dir, buildId);
    ok(findings.length === 0, 'Worker-style build id "' + buildId + '" produces no findings on its own correctly-stamped build', findings);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log('\n%d ok, %d failed', pass, fail);
process.exit(fail ? 1 : 0);
