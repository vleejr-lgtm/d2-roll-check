#!/usr/bin/env node
/* 05M M16 test fixture: builds a throwaway git repository that looks like this project as far as
   tools/deploy/deploy-staging.ps1 can tell (a pinned "wrangler" that is tests/fake_wrangler.js, a clean commit, a
   built worker/app/.site with SYNTHETIC keys) and prints one JSON line {root, build}. It copies the REAL deploy
   scripts, so the tests exercise the real code. Never touches the real repository, a network or a credential.
   usage: node tests/deploy_staging_fixture.js <empty parent dir> */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process'), crypto = require('crypto');
const repo = path.join(__dirname, '..');
const inv = require(path.join(repo, 'tools/deploy/site-inventory.js'));
const mark = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 12);
const STAGING_KEY = 'SYNTHETIC-STAGING-KEY-NOT-REAL', PRODUCTION_KEY = 'SYNTHETIC-PRODUCTION-KEY-NOT-REAL';

function write(root, rel, text){ const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
const git = (root, a) => cp.execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: root, encoding: 'utf8' });

function build(parent){
  const root = path.join(parent, 'fx');
  fs.mkdirSync(root, { recursive: true });
  git(root, ['init', '-q']);
  write(root, '.gitignore', 'worker/app/node_modules/\nworker/app/.site/\nworker/app/.wrangler/\nworker/app/.dev.vars\nworker/app/*.local\n');
  write(root, 'worker/app/package.json', JSON.stringify({ name: 'fx', private: true, dependencies: { 'dep-x': '1.0.0' }, devDependencies: { wrangler: '9.9.9' } }, null, 2));
  write(root, 'worker/app/package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/wrangler': { version: '9.9.9' }, 'node_modules/dep-x': { version: '1.0.0' } } }, null, 2));
  write(root, 'worker/app/wrangler.toml', 'name = "fx"\nmain = "src/index.js"\n[env.staging]\nname = "fx-staging"\n');
  write(root, 'worker/app/src/index.js', "export default { fetch(){ return new Response(typeof D2CC_BUILD === 'string' ? D2CC_BUILD : 'none'); } };\n");
  for (const f of ['deploy-staging.ps1', 'deploy-guard.js', 'verify-deploy.js', 'site-inventory.js', 'secret-store.psm1'])
    write(root, 'tools/deploy/' + f, fs.readFileSync(path.join(repo, 'tools/deploy', f), 'utf8'));
  write(root, 'tools/deploy/key-fingerprints.json', JSON.stringify({ staging: mark(STAGING_KEY), production: mark(PRODUCTION_KEY) }));
  // the pinned wrangler, installed and ignored, exactly where the wrapper looks for it
  write(root, 'worker/app/node_modules/wrangler/package.json', JSON.stringify({ name: 'wrangler', version: '9.9.9', bin: { wrangler: 'bin/wrangler.js' } }));
  write(root, 'worker/app/node_modules/wrangler/bin/wrangler.js', fs.readFileSync(path.join(__dirname, 'fake_wrangler.js'), 'utf8'));
  write(root, 'worker/app/node_modules/dep-x/package.json', JSON.stringify({ name: 'dep-x', version: '1.0.0' }));
  const g = require(path.join(repo, 'tools/deploy/deploy-guard.js'));
  const im = g.installedIntegrity(root);
  write(root, 'tools/deploy/wrangler-integrity.json', JSON.stringify({ version: '9.9.9', sha256: im.sha256, files: im.files }, null, 2));
  git(root, ['add', '-A']); git(root, ['commit', '-q', '-m', 'fixture']);
  const head = git(root, ['rev-parse', '--short=8', 'HEAD']).trim();
  siteFor(root, head);
  return { root, build: head, stagingKey: STAGING_KEY, productionKey: PRODUCTION_KEY };
}

// a clean Worker site for one build id (the shape site-inventory.js --worker expects), config.js with a synthetic key
function siteFor(root, buildId, key){
  const site = path.join(root, 'worker/app/.site');
  fs.rmSync(site, { recursive: true, force: true });
  for (const f of inv.EXPECTED_ROOT)
    write(site, f, f === 'sw.js' ? "const CACHE = 'd2rc-" + buildId + "';\nconst LOCAL = CACHE === 'd2rc-' + '__BUI' + 'LD__';\n"
      : f === 'manifest.webmanifest' ? '{"icons":[]}'
      : /\.html$/.test(f) ? '<script src="core.js?v=' + buildId + '"></script>' : '/* ' + f + ' */');
  for (const d of inv.EXPECTED_DIRS) write(site, d + '/placeholder.png', '');
  write(site, '_headers', '/*\n  X-Test: 1\n');
  for (const f of inv.WORKER_REQUIRED_CLOUD) write(site, 'cloud/' + f, '/* ' + f + ' */');
  write(site, 'config.js', 'window.D2RC_CONFIG = { apiKey: "' + (key || STAGING_KEY) + '", clientId: "cloud" };\n');
}

if (require.main === module){
  const parent = process.argv[2];
  if (!parent) { console.error('usage: node tests/deploy_staging_fixture.js <empty parent dir>'); process.exit(2); }
  const r = build(parent);
  console.log(JSON.stringify({ root: r.root, build: r.build }));
}
module.exports = { build, siteFor, STAGING_KEY, PRODUCTION_KEY, mark };
