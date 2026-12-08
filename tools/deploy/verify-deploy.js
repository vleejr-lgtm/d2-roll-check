#!/usr/bin/env node
/* 05M M16: credential-free deploy-command builder and bundle verifier. This script never runs wrangler
   (dry-run included) and never reads, prints or needs any credential. Two independent uses:

   1. `node tools/deploy/verify-deploy.js --build <id> [--tag <id>] [--env staging|production]`
      Prints the exact command for the OWNER to run themselves:
        wrangler deploy --env <env> --strict --tag <tag> --define "D2CC_BUILD:'<build>'"
      Refuses first (prints the reason, never the command) on a dirty working tree, or a --build/--tag that
      doesn't match HEAD's own short commit id -- so a stale or uncommitted build is never deployed under
      the wrong label. This is the fail-closed predeployment check: it runs before any `wrangler` command,
      and it is the owner's own hands that run the command it prints.

   2. `node tools/deploy/verify-deploy.js --check-bundle <dir> --build <id>`
      Checks a bundle directory the OWNER already produced with their own
      `wrangler deploy --dry-run --outdir <dir>` (never started by this script) for a reference to
      D2CC_BUILD together with the expected build id, reporting a finding without ever invoking wrangler.

   Exit 0: command printed / bundle reference found. Exit 1: refused, or a finding. Exit 2: bad usage. */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');

function gitHeadShort(cwd){
  return cp.execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
}
function gitIsDirty(cwd){
  return cp.execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' }).trim().length > 0;
}

function buildCommand({ build, tag, env = 'staging', cwd = process.cwd() }){
  if (!/^[0-9a-f]{6,10}$/.test(build || '')) throw new Error('--build must be a short hex commit id (6-10 hex characters)');
  tag = tag || build;
  // the documented convention (docs/staging-setup.md) uses one id for both --tag and --define D2CC_BUILD;
  // refusing a mismatch here, rather than silently deploying two different labels, is the point of this check
  if (tag !== build) throw new Error('refused: --tag (' + tag + ') and --build (' + build + ') must be the same value -- the documented convention uses one id for both, so a tagged release and its D2CC_BUILD define are always traceable to the same commit');
  if (!['staging', 'production'].includes(env)) throw new Error('--env must be staging or production');
  if (gitIsDirty(cwd)) throw new Error('refused: the working tree has uncommitted changes -- commit or discard them first, so the deployed code matches a real, reviewable commit');
  const head = gitHeadShort(cwd);
  if (build !== head) throw new Error('refused: --build (' + build + ') does not match HEAD\'s own short id (' + head + ') -- deploying a label that does not match the checked-out commit is exactly what this check exists to prevent');
  return 'wrangler deploy --env ' + env + ' --strict --tag ' + tag + ' --define "D2CC_BUILD:\'' + build + '\'"';
}

function checkBundle(dir, build){
  const findings = [];
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { findings.push('not a directory: ' + dir); return findings; }
  if (!/^[0-9a-f]{6,10}$/.test(build || '')) { findings.push('--build must be a short hex commit id'); return findings; }
  const files = fs.readdirSync(dir).filter(f => /\.(js|mjs|cjs)$/.test(f));
  if (!files.length) { findings.push('no bundled .js file found in: ' + dir); return findings; }
  let found = false;
  for (const f of files){
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    if (text.includes('D2CC_BUILD') && text.includes(build)) { found = true; break; }
  }
  if (!found) findings.push('no bundled file references D2CC_BUILD together with the expected build id "' + build + '" -- the --define flag may be missing or wrong on the deploy that produced this bundle');
  return findings;
}

function main(){
  const args = process.argv.slice(2);
  const val = n => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined; };
  const build = val('build');
  if (args.includes('--check-bundle')){
    const dir = val('check-bundle');
    if (!dir || !build){ console.error('usage: node verify-deploy.js --check-bundle <dir> --build <id>'); process.exit(2); }
    const findings = checkBundle(dir, build);
    for (const f of findings) console.log('::error::' + f);
    console.log(findings.length ? findings.length + ' finding(s)' : 'bundle check: D2CC_BUILD=' + build + ' found');
    process.exit(findings.length ? 1 : 0);
  }
  if (!build){ console.error('usage: node verify-deploy.js --build <id> [--tag <id>] [--env staging|production]'); process.exit(2); }
  try {
    const command = buildCommand({ build, tag: val('tag'), env: val('env') || 'staging' });
    console.log('Run this yourself -- this script never runs wrangler:');
    console.log('  ' + command);
    process.exit(0);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

if (require.main === module) main();
module.exports = { buildCommand, checkBundle, gitHeadShort, gitIsDirty };
