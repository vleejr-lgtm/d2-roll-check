#!/usr/bin/env node
/* Test fixture for tools/deploy/deploy-production.ps1. Reuses deploy_staging_fixture.js's own build() (the
   same throwaway repo, pinned fake wrangler, git commit) rather than duplicating it, then adds exactly
   what production needs beyond that: an [env.production] section in wrangler.toml, the two new scripts
   (deploy-production.ps1, build-production-site.ps1), and a .site/config.js with NO apiKey field
   (gatewayReads: true), matching a real --gateway-reads build -- never a synthetic key, since production
   carries none. Never touches the real repository, a network or a credential.
   usage: node tests/deploy_production_fixture.js <empty parent dir> */
'use strict';
const fs = require('fs'), path = require('path');
const repo = path.join(__dirname, '..');
const staging = require('./deploy_staging_fixture.js');

function write(root, rel, text){ const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }

function build(parent, opts = {}){
  const base = staging.build(parent);
  const root = base.root;
  // add [env.production] alongside the existing [env.staging] -- the same wrangler.toml, not a second file
  const tomlPath = path.join(root, 'worker/app/wrangler.toml');
  const writes = opts.writesEnabled === undefined ? 'false' : opts.writesEnabled;
  fs.appendFileSync(tomlPath, '\n[env.production]\nname = "fx-production"\n[env.production.vars]\nWRITES_ENABLED = "' + writes + '"\nAPP_ORIGIN = "https://fx-production.example.workers.dev"\n');
  for (const f of ['deploy-production.ps1', 'build-production-site.ps1'])
    write(root, 'tools/deploy/' + f, fs.readFileSync(path.join(repo, 'tools/deploy', f), 'utf8'));
  // Test-AccessProtected calls tools/deploy/verify-production-access.js by path -- replace it, in this
  // throwaway repo only, with a controllable double (FAKE_ACCESS_MODE). The real script's own logic is
  // independently covered by tests/verify_production_access_tests.js; this fixture only needs to exercise
  // deploy-production.ps1's own branching on that exit code, never a real network call.
  write(root, 'tools/deploy/verify-production-access.js', fs.readFileSync(path.join(__dirname, 'fake_access_check.js'), 'utf8'));
  // the fixture's own commit already happened inside staging.build(); everything added above (the
  // [env.production] section, the two new scripts, the rewritten config.js) must be committed too, or
  // deploy-production.ps1's own clean-tree check refuses every test here before it gets anywhere
  const cp = require('child_process');
  const git = a => cp.execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: root, encoding: 'utf8' });
  git(['add', '-A']); git(['commit', '-q', '-m', 'production fixture additions']);
  const build = git(['rev-parse', '--short=8', 'HEAD']).trim();
  siteForProduction(root, build, opts.includeKey);   // .site is gitignored, so re-stamp it with the real new HEAD's id after the second commit
  return Object.assign({}, base, { root, build });
}

// a clean, key-free (gatewayReads) production site for one build id
function siteForProduction(root, buildId, includeKey){
  const inv = require(path.join(repo, 'tools/deploy/site-inventory.js'));
  const site = path.join(root, 'worker/app/.site');
  fs.rmSync(site, { recursive: true, force: true });
  for (const f of inv.EXPECTED_ROOT)
    write(site, f, f === 'sw.js' ? "const CACHE = 'd2rc-" + buildId + "';\nconst LOCAL = CACHE === 'd2rc-' + '__BUI' + 'LD__';\n"
      : f === 'manifest.webmanifest' ? '{"icons":[]}'
      : /\.html$/.test(f) ? '<script src="core.js?v=' + buildId + '"></script>' : '/* ' + f + ' */');
  for (const d of inv.EXPECTED_DIRS) write(site, d + '/placeholder.png', '');
  write(site, '_headers', '/*\n  X-Test: 1\n');
  for (const f of inv.WORKER_REQUIRED_CLOUD) write(site, 'cloud/' + f, '/* ' + f + ' */');
  // the one thing a negative-control test needs to be able to break: a real gatewayReads build never has
  // an apiKey field at all; includeKey writes one anyway, to prove the key-free check catches it
  write(site, 'config.js', includeKey
    ? 'window.D2RC_CONFIG = { apiKey: "SYNTHETIC-LEAKED-KEY-NOT-REAL", clientId: "cloud", cloud: true, gatewayReads: true };\n'
    : 'window.D2RC_CONFIG = { clientId: "cloud", cloud: true, gatewayReads: true };\n');
}

if (require.main === module){
  const parent = process.argv[2];
  if (!parent) { console.error('usage: node tests/deploy_production_fixture.js <empty parent dir>'); process.exit(2); }
  const r = build(parent);
  console.log(JSON.stringify({ root: r.root, build: r.build }));
}
module.exports = { build, siteForProduction };
