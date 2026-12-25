// 05M M13/M14/M16: tools/deploy/site-inventory.js. Builds disposable fixture directories (never the real
// _site) and checks the inventory/build-stamp logic directly, plus the CLI end to end with a synthetic key
// only. Run: node tests/site_inventory_tests.js (tests/e2e_site_inventory.py runs it in CI).
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const { checkInventory, checkBuildStamp, checkAssetReferences, checkNoBrowserKey, EXPECTED_ROOT, EXPECTED_DIRS } = require('../tools/deploy/site-inventory.js');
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
  for (const f of EXPECTED_ROOT) files[f] = f === 'sw.js' ? "const CACHE = 'd2rc-" + buildId + "';\nconst LOCAL = CACHE === 'd2rc-' + '__BUI' + 'LD__';\n"
    : f === 'manifest.webmanifest' ? '{"icons":[]}'   // valid JSON, no icon references -- nothing for checkAssetReferences to check by default
    : (/\.(html)$/.test(f) ? '<script src="core.js?v=' + buildId + '"></script>' : '/* ' + f + ' */');
  // a real image extension, not .keep, so the new icons//assets/ content check (DIR_SHAPES) stays clean by default
  for (const d of EXPECTED_DIRS) files[d + '/placeholder.png'] = '';
  files['config.js'] = 'window.D2RC_CONFIG = { apiKey: "not-a-real-secret-placeholder", clientId: "cloud" };\n';
  files['.nojekyll'] = '';   // a Pages-style build by default; a dedicated test deletes this to simulate a real Worker build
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

console.log('2b. owner review: a missing config.js is caught -- both pages.yml and build-site.mjs always write one, so it is required, not merely allowed');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  delete files['config.js'];
  const dir = fixture(files);
  const findings = checkInventory(dir);
  ok(findings.some(f => f.includes('missing required file: config.js')), 'the missing config.js is named', findings);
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
  delete files['icons/placeholder.png'];
  const dir = fixture(files);
  const findings = checkInventory(dir);
  ok(findings.some(f => f.includes('missing required directory: icons')), 'the missing directory is named', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('5. a real Worker-style build (no .nojekyll, its own extras) is clean with --worker, and names .nojekyll missing without it -- proving the flag is what makes the difference, not a side effect');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  delete files['.nojekyll'];   // build-site.mjs never writes this -- checked directly against a real local build
  files['_headers'] = '/*\n  X-Content-Type-Options: nosniff\n';
  for (const f of require('../tools/deploy/site-inventory.js').WORKER_REQUIRED_CLOUD) files['cloud/' + f] = '/* cloud */';
  files['intel/latest.json'] = '{}';
  const dir = fixture(files);
  const findingsWorker = checkInventory(dir, { worker: true });
  ok(findingsWorker.length === 0, 'a Worker-style build with its own extras is clean under --worker', findingsWorker);
  const findingsPages = checkInventory(dir);
  ok(findingsPages.some(f => f.includes('missing required file: .nojekyll')), 'the same build, checked without --worker, correctly misses .nojekyll', findingsPages);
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
  // cp -r icons assets, rm config.js then write the real one, sed __BUILD__). The point of this check: if
  // a root file is ever added or removed without updating EXPECTED_ROOT in this same file, or a real
  // icon/asset reference is ever added without the file existing, THIS test fails, not a future
  // production deploy. Runs checkAssetReferences against the REAL repo's own manifest.webmanifest, icons/,
  // assets/ and html files -- the strongest evidence that every real reference resolves today.
  const repoRoot = path.join(__dirname, '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-inv-real-'));
  const rootFiles = fs.readdirSync(repoRoot).filter(f => /\.(html|css|js)$/.test(f) && f !== 'config.js');
  for (const f of [...rootFiles, 'manifest.webmanifest', '.nojekyll']) fs.copyFileSync(path.join(repoRoot, f), path.join(dir, f));
  for (const d of ['icons', 'assets']) fs.cpSync(path.join(repoRoot, d), path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.js'), 'window.D2RC_CONFIG = { apiKey: "not-a-real-secret-placeholder", clientId: "1234567890" };\n');
  const buildId = 'cafef00d';
  for (const f of fs.readdirSync(dir)){
    const full = path.join(dir, f);
    if (fs.statSync(full).isFile() && /\.(html|js)$/.test(f)) fs.writeFileSync(full, fs.readFileSync(full, 'utf8').split('__BUILD__').join(buildId));
  }
  const findings = [...checkInventory(dir), ...checkBuildStamp(dir, buildId), ...checkAssetReferences(dir)];
  ok(findings.length === 0, 'the real checkout, built the same way pages.yml does, matches EXPECTED_ROOT with no findings', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('13b. owner review: a real local Worker build (node worker/app/build-site.mjs) passes with --worker, proving the flag against the real build tool, not just a synthetic fixture');
{
  const repoRoot = path.join(__dirname, '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-inv-worker-'));
  const buildId = 'abcdef1';
  const r = cp.spawnSync('node', [path.join(repoRoot, 'worker', 'app', 'build-site.mjs'), '--local-development', '--build', buildId, '--out', dir], { encoding: 'utf8' });
  ok(r.status === 0, 'the real build-site.mjs ran clean (needs npm ci in worker/app)', r.stdout + r.stderr);
  const findings = [...checkInventory(dir, { worker: true }), ...checkBuildStamp(dir, buildId), ...checkAssetReferences(dir)];
  ok(findings.length === 0, 'a real local Worker build has no findings under --worker', findings);
  const findingsNoFlag = checkInventory(dir);
  ok(findingsNoFlag.some(f => f.includes('.nojekyll')), 'the same real Worker build, checked without --worker, correctly misses .nojekyll (the exact gap this flag exists for)', findingsNoFlag);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('14a. config.js, which holds the real API key on a Pages build, is never read into memory by any of the three check functions -- not just never printed');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  files['config.js'] = 'window.D2RC_CONFIG = { apiKey: "the-real-secret-must-never-be-opened", clientId: "cloud" };\n';
  const dir = fixture(files);
  const seenPaths = [];
  fs.readFileSync = (p, ...rest) => { seenPaths.push(String(p)); return realReadFileSync(p, ...rest); };
  try {
    checkInventory(dir);
    checkInventory(dir, { worker: true });
    checkBuildStamp(dir, buildId);
    checkAssetReferences(dir);
  } finally {
    fs.readFileSync = realReadFileSync;
  }
  ok(!seenPaths.some(p => p.endsWith('config.js')), 'none of checkInventory (either mode), checkBuildStamp or checkAssetReferences ever calls readFileSync on config.js', seenPaths.filter(p => p.endsWith('.js')));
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

console.log('15. owner review: a manifest.webmanifest icon referencing a missing file is caught');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  files['manifest.webmanifest'] = JSON.stringify({ icons: [{ src: 'icons/icon-512.png', sizes: '512x512' }] });
  const dir = fixture(files);
  const findings = checkAssetReferences(dir);
  ok(findings.some(f => f.includes('manifest.webmanifest') && f.includes('icons/icon-512.png')), 'the missing referenced icon is named with its source', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('16. owner review: an html src= referencing a missing asset is caught, a correct one with ?v=/#fragment is not');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  files['assets/brand.webp'] = '';   // the one that DOES exist
  files['today.html'] = '<img src="assets/missing-banner.webp?v=' + buildId + '">\n<img src="assets/brand.webp?v=' + buildId + '#frag">';
  const dir = fixture(files);
  const findings = checkAssetReferences(dir);
  ok(findings.some(f => f.includes('today.html') && f.includes('assets/missing-banner.webp')), 'the missing referenced asset is named with its source', findings);
  ok(!findings.some(f => f.includes('assets/brand.webp')), 'a reference to a real file is never flagged, ?v= and #fragment stripped first', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('17. owner review: an external URL or a data: URI is never treated as a first-party reference');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  files['today.html'] = '<img src="https://example.com/assets/not-ours.png"><img src="data:image/png;base64,assets/not-a-path">';
  const dir = fixture(files);
  const findings = checkAssetReferences(dir);
  ok(findings.length === 0, 'an absolute external URL and a data: URI are both ignored, not checked against the local filesystem', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('18. owner review: a non-image file inside icons/ or assets/ is caught, at any depth, without flagging real images');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  files['icons/.env'] = 'SHOULD_NEVER_BE_HERE=1';
  files['assets/sub/debug-notes.txt'] = 'leftover notes';
  files['icons/icon-192.png'] = '';   // a real-shaped image alongside the junk, must stay clean
  const dir = fixture(files);
  const findings = checkInventory(dir);
  ok(findings.some(f => f.includes('unexpected file inside icons/') && f.includes('.env')), 'a dotfile inside icons/ is caught', findings);
  ok(findings.some(f => f.includes('unexpected file inside assets/') && f.includes('sub/debug-notes.txt')), 'a non-image file nested inside a subdirectory of assets/ is still caught', findings);
  ok(!findings.some(f => f.includes('icon-192.png') || f.includes('placeholder.png')), 'real image files alongside the junk are never flagged', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('18b. owner review: cloud/ (Worker-only) is also checked -- a non-js/css file inside it is caught, real cloud scripts and styles are not');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  files['cloud/cloudapi.js'] = '/* real */';
  files['cloud/cloud.css'] = '/* real */';
  files['cloud/.env'] = 'SHOULD_NEVER_BE_HERE=1';
  files['cloud/notes.txt'] = 'leftover';
  const dir = fixture(files);
  const findings = checkInventory(dir);
  ok(findings.some(f => f.includes('unexpected file inside cloud/') && f.includes('.env')), 'a dotfile inside cloud/ is caught', findings);
  ok(findings.some(f => f.includes('unexpected file inside cloud/') && f.includes('notes.txt')), 'a non-js/css file inside cloud/ is caught', findings);
  ok(!findings.some(f => f.includes('cloudapi.js') || f.includes('cloud.css')), 'real cloud scripts and styles are never flagged', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('18c. owner review: intel/ (the roll-intelligence snapshot) is also checked -- a non-json file inside it is caught, real snapshot files are not');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  files['intel/latest.json'] = '{}';
  files['intel/v/20261208-0000-abc123/intel.json'] = '{}';
  files['intel/notes.txt'] = 'leftover';
  const dir = fixture(files);
  const findings = checkInventory(dir);
  ok(findings.some(f => f.includes('unexpected file inside intel/') && f.includes('notes.txt')), 'a non-json file inside intel/ is caught', findings);
  ok(!findings.some(f => f.includes('latest.json') || f.includes('intel.json')), 'real snapshot json files, including nested ones, are never flagged', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('19. owner review: a malformed manifest.webmanifest (not valid JSON) is caught, fail-closed, not silently ignored');
{
  const buildId = 'a1b2c3d4';
  const files = cleanBuild(buildId);
  files['manifest.webmanifest'] = '{ not valid json';
  const dir = fixture(files);
  const findings = checkAssetReferences(dir);
  ok(findings.some(f => f.includes('manifest.webmanifest') && f.includes('could not be parsed')), 'the malformed manifest is reported, not treated as having no icons', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('20. owner review (final): a missing Worker-specific dependency (_headers, cloud/ itself, or one required file inside it) fails --worker validation; a correctly built Worker package still passes');
{
  const { WORKER_REQUIRED_CLOUD } = require('../tools/deploy/site-inventory.js');
  const workerBuild = () => {
    const files = cleanBuild('a1b2c3d4');
    delete files['.nojekyll'];
    files['_headers'] = '/*\n  X-Content-Type-Options: nosniff\n';
    for (const f of WORKER_REQUIRED_CLOUD) files['cloud/' + f] = '/* cloud */';
    return files;
  };

  // positive control: the correctly built Worker package passes
  { const dir = fixture(workerBuild()); ok(checkInventory(dir, { worker: true }).length === 0, 'a correctly built Worker package (all required files present) passes --worker', checkInventory(dir, { worker: true })); fs.rmSync(dir, { recursive: true, force: true }); }

  // missing _headers
  { const files = workerBuild(); delete files['_headers']; const dir = fixture(files);
    const findings = checkInventory(dir, { worker: true });
    ok(findings.some(f => f.includes('missing required file: _headers')), 'a Worker build missing _headers fails --worker validation', findings);
    fs.rmSync(dir, { recursive: true, force: true }); }

  // cloud/ directory missing entirely
  { const files = workerBuild(); for (const f of WORKER_REQUIRED_CLOUD) delete files['cloud/' + f]; const dir = fixture(files);
    const findings = checkInventory(dir, { worker: true });
    ok(findings.some(f => f.includes('missing required directory: cloud')), 'a Worker build with no cloud/ directory at all fails --worker validation', findings);
    fs.rmSync(dir, { recursive: true, force: true }); }

  // one required cloud file missing (cloud/ exists, but incomplete)
  { const files = workerBuild(); delete files['cloud/cloudsync.js']; const dir = fixture(files);
    const findings = checkInventory(dir, { worker: true });
    ok(findings.some(f => f.includes('missing required file: cloud/cloudsync.js')), 'a Worker build missing one required cloud/ file fails --worker validation, named exactly', findings);
    fs.rmSync(dir, { recursive: true, force: true }); }

  // the same incomplete build is NOT flagged for this reason in Pages mode (cloud/ stays merely allowed)
  { const files = workerBuild(); delete files['cloud/cloudsync.js']; const dir = fixture(files);
    const findings = checkInventory(dir);
    ok(!findings.some(f => f.includes('cloudsync.js')), 'the same incomplete cloud/ is never flagged in Pages (non---worker) mode -- it is merely allowed there, not required', findings);
    fs.rmSync(dir, { recursive: true, force: true }); }
}

console.log('21. owner review (final): WORKER_REQUIRED_CLOUD stays in sync with the real repo -- unlike EXPECTED_ROOT, a new file silently added to cloud/ is never flagged by any other check, so this is the one place drift would go unnoticed');
{
  const { WORKER_REQUIRED_CLOUD } = require('../tools/deploy/site-inventory.js');
  const realCloud = fs.readdirSync(path.join(__dirname, '..', 'cloud')).filter(f => fs.statSync(path.join(__dirname, '..', 'cloud', f)).isFile()).sort();
  ok(JSON.stringify([...WORKER_REQUIRED_CLOUD].sort()) === JSON.stringify(realCloud), 'WORKER_REQUIRED_CLOUD lists exactly the files in the repo\'s own cloud/ directory, right now', { expected: realCloud, got: [...WORKER_REQUIRED_CLOUD].sort() });
  // CLOUD_SCRIPTS is the subset build-site.mjs actually injects as <script> tags into the Worker's HTML --
  // every one of those must be required, or the Worker page would silently load fewer scripts than expected
  const buildSiteSrc = fs.readFileSync(path.join(__dirname, '..', 'worker', 'app', 'build-site.mjs'), 'utf8');
  const m = /CLOUD_SCRIPTS\s*=\s*\[([^\]]*)\]/.exec(buildSiteSrc);
  const cloudScripts = m ? m[1].split(',').map(s => s.trim().replace(/['"]/g, '')).filter(Boolean) : null;
  ok(Array.isArray(cloudScripts) && cloudScripts.length > 0, 'CLOUD_SCRIPTS was found and parsed from the real build-site.mjs source', cloudScripts);
  ok(cloudScripts && cloudScripts.every(s => WORKER_REQUIRED_CLOUD.includes(s)), 'every script build-site.mjs actually loads into the Worker HTML is in WORKER_REQUIRED_CLOUD', { cloudScripts, WORKER_REQUIRED_CLOUD });
}

console.log('\nN. Phase B: checkNoBrowserKey (opt-in only, never called by checkInventory/checkBuildStamp/main)');
{
  // a real --gateway-reads build: no apiKey field, the marker present, nothing key-shaped anywhere
  const dir = fixture({ ...cleanBuild('a1b2c3d4'), 'config.js': 'window.D2RC_CONFIG = { clientId: "cloud", cloud: true, gatewayReads: true };\n' });
  ok(checkNoBrowserKey(dir).length === 0, 'a genuine gatewayReads build has no findings', checkNoBrowserKey(dir));
  fs.rmSync(dir, { recursive: true, force: true });
}
{
  // negative control: the SAME ordinary build fixture cleanBuild() already uses elsewhere in this file
  // (real apiKey field, no gatewayReads marker) must fail this check, proving it is load-bearing
  const dir = fixture(cleanBuild('a1b2c3d4'));
  const findings = checkNoBrowserKey(dir);
  ok(findings.some(f => f.includes('apiKey field')), 'an ordinary build (apiKey field present) is flagged', findings);
  ok(findings.some(f => f.includes('gatewayReads: true')), 'an ordinary build (no gatewayReads marker) is flagged', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}
{
  // a key-shaped value leaked somewhere else entirely (not config.js) must still be caught
  const dir = fixture({ ...cleanBuild('a1b2c3d4'), 'config.js': 'window.D2RC_CONFIG = { clientId: "cloud", cloud: true, gatewayReads: true };\n', 'cloud/cloudmode.js': '/* oops */ const leaked = "0123456789abcdef0123456789abcdef";' });
  const findings = checkNoBrowserKey(dir);
  ok(findings.some(f => f.includes('cloud/cloudmode.js') && f.includes('hexadecimal')), 'a key-shaped value anywhere in the build is caught, not just in config.js', findings);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('\n%d ok, %d failed', pass, fail);
process.exit(fail ? 1 : 0);
