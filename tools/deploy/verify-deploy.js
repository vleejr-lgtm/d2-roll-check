#!/usr/bin/env node
/* 05M M16: credential-free deploy-command builder and bundle verifier. This script never runs wrangler
   (dry-run included) and never reads, prints or needs any credential. Two independent uses:

   1. `node tools/deploy/verify-deploy.js --build <id> [--tag <id>] [--env staging]`
      Prints the exact command for the OWNER to run themselves:
        wrangler deploy --env <env> --strict --tag <tag> --define "D2CC_BUILD:'<build>'"
      Refuses first (prints the reason, never the command) on a dirty working tree, a --build/--tag that
      doesn't match HEAD's own short commit id, or --env production (refused outright, unconditionally --
      never by checking whether worker/app/wrangler.toml happens to define an [env.production] section;
      there is no production deploy wrapper yet, and a production deploy needs its own separate owner
      approval regardless of what the file contains) -- so a stale or uncommitted build is never deployed
      under the wrong label, and a production command is never printed by this tool. This is the
      fail-closed predeployment check: it runs before any `wrangler` command, and it is the owner's own
      hands that run the command it prints.

   2. `node tools/deploy/verify-deploy.js --check-bundle <dir> --build <id>`
      Checks a bundle directory the OWNER already produced with their own
      `wrangler deploy --dry-run --outdir <dir>` (never started by this script) for the expected build id as
      a literal value -- esbuild's --define replaces the bare D2CC_BUILD identifier with that literal
      string wherever it appears, so a correctly defined bundle contains the build id directly, not the
      text "D2CC_BUILD" -- reporting a finding without ever invoking wrangler.

   Exit 0: command printed / bundle reference found. Exit 1: refused, or a finding. Exit 2: bad usage. */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');

function gitHeadFull(cwd){
  return cp.execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
}
function gitIsDirty(cwd){
  return cp.execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' }).trim().length > 0;
}

// Matches sw.js's own OWN_CACHE convention and the documented one (docs/staging-setup.md section 7:
// "-Build <commit sha>"): any valid git commit sha length, a short prefix (6 hex characters and up) or the
// full 40-character sha, with an optional "-<n>" revision suffix for a redeploy of the same commit
// (abdf0f0-1, 6c91a22, 2d695c5-1, or the same suffix on a full sha). The literal "cloud" (build-site.mjs's
// own default when no --build is given) is deliberately NOT accepted here: this tool's whole point is to
// catch a build id that doesn't match a real commit, and "cloud" is a placeholder that was never meant to
// be handed to this check in the first place. HEAD matching below stays strict regardless of length: the
// build's commit portion, whatever its length, must be a genuine prefix of HEAD's own full sha -- a wider
// accepted length here never loosens that comparison.
const BUILD_ID = /^[0-9a-f]{6,40}(-\d+)?$/;
// worker/app/src/adminapi.js reads D2CC_BUILD back with its own shape check, /^[A-Za-z0-9_.-]{1,40}$/ --
// at most 40 characters total. A full 40-character sha plus a "-<n>" suffix is 42+ characters: it would
// pass BUILD_ID above (still real hex, still a valid revision suffix on its own), print a real deploy
// command, and the deployed Worker would then silently report its own build as null on the admin
// dashboard -- a genuine, confirmed breakage, not a hypothetical one. Checked directly against that file
// rather than guessed. The suffix stays valid on a SHORT id (there's room for it); only the combination
// that would overflow the Worker's own limit is refused.
const WORKER_BUILD_LIMIT = 40;

// 05M M16: the one place the deploy arguments are decided. buildCommand (the printed text for the owner) and
// tools/deploy/deploy-staging.ps1 (which runs the pinned Wrangler itself) both come from this array, so the two can
// never disagree. Still never runs wrangler.
function buildArgs({ build, tag, env = 'staging', cwd = process.cwd() }){
  if (!BUILD_ID.test(build || '')) throw new Error('--build must be a hex commit id (6-40 hex characters, short or full), optionally with a "-<n>" revision suffix');
  if ((build || '').length > WORKER_BUILD_LIMIT) throw new Error('refused: --build (' + build + ') is ' + build.length + ' characters -- worker/app/src/adminapi.js only accepts D2CC_BUILD up to ' + WORKER_BUILD_LIMIT + ' characters; a full 40-character sha has no room left for a "-<n>" revision suffix, and the deployed Worker would report its own build as null');
  tag = tag || build;
  // the documented convention (docs/staging-setup.md) uses one id for both --tag and --define D2CC_BUILD;
  // refusing a mismatch here, rather than silently deploying two different labels, is the point of this check
  if (tag !== build) throw new Error('refused: --tag (' + tag + ') and --build (' + build + ') must be the same value -- the documented convention uses one id for both, so a tagged release and its D2CC_BUILD define are always traceable to the same commit');
  // The production Cloudflare migration has its own, separate approval gate this tool does not decide.
  // worker/app/wrangler.toml does now define an [env.production] section (pre-Milestone-06 migration work,
  // placeholder values only, nothing deployed) -- this refusal is unconditional on purpose, checked by the
  // literal --env value, never by whether a section with that name happens to exist in the file. A production
  // deploy command needs its own build/deploy wrapper (this tool and tools/deploy/deploy-staging.ps1 are both
  // staging-only by design) and its own owner approval before this function should ever build one.
  if (env === 'production') throw new Error('refused: production deploys are not supported by this tool -- there is no production deploy wrapper yet, and deploying production needs its own separate owner approval regardless');
  if (env !== 'staging') throw new Error('--env must be staging (production is refused -- see above)');
  if (gitIsDirty(cwd)) throw new Error('refused: the working tree has uncommitted changes -- commit or discard them first, so the deployed code matches a real, reviewable commit');
  const headFull = gitHeadFull(cwd);
  // build may carry a "-<n>" revision suffix that HEAD's own id never has (that suffix numbers redeploys of
  // the same commit); compare only the commit-id portion. Checked against the FULL 40-character HEAD sha,
  // one way only (the build's prefix must be a genuine prefix of HEAD) -- comparing against the 8-character
  // --short=8 form let a 9th or 10th hex digit be anything at all, since a longer string can never be a
  // prefix of an 8-character one, so the reverse direction of that check always passed regardless of what
  // those extra characters were.
  const buildCommit = build.split('-')[0];
  if (!headFull.startsWith(buildCommit)) throw new Error('refused: --build (' + build + ') does not match HEAD\'s own commit (' + headFull.slice(0, 8) + '...) -- deploying a label that does not match the checked-out commit is exactly what this check exists to prevent');
  return ['deploy', '--env', env, '--strict', '--tag', tag, '--define', "D2CC_BUILD:'" + build + "'"];
}

function buildCommand(opts){
  const a = buildArgs(opts);
  return 'wrangler ' + a.slice(0, 7).join(' ') + ' "' + a[7] + '"';
}

function checkBundle(dir, build){
  const findings = [];
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { findings.push('not a directory: ' + dir); return findings; }
  if (!BUILD_ID.test(build || '')) { findings.push('--build must be a hex commit id (6-40 hex characters, short or full), optionally with a "-<n>" revision suffix'); return findings; }
  const files = fs.readdirSync(dir).filter(f => /\.(js|mjs|cjs)$/.test(f));
  if (!files.length) { findings.push('no bundled .js file found in: ' + dir); return findings; }
  // esbuild's --define "D2CC_BUILD:'<build>'" REPLACES the bare identifier D2CC_BUILD with the literal
  // string '<build>' wherever it appears in CODE -- a correctly defined bundle therefore no longer
  // CODE-references the identifier, it contains the build id itself as a quoted string literal. The real
  // source (worker/app/src/adminapi.js) has its own comment that says literally "D2CC_BUILD:'<tag>'", which
  // esbuild's default (non-minified) output preserves verbatim even once the real code reference is
  // correctly resolved -- so a bare substring match on "D2CC_BUILD" anywhere in the file would flag that
  // comment as a leftover unresolved identifier on a perfectly good deploy. The actual unresolved shape in
  // the real source is specifically `typeof D2CC_BUILD` (adminapi.js's own guard against the identifier
  // being undefined locally); once --define replaces it, "typeof D2CC_BUILD" as a substring is gone too
  // (it becomes "typeof 'a1b2c3d4'"), while the comment's unrelated mention of the bare name survives
  // either way. Matching that specific usage, not any appearance of the name, is what tells the two apart.
  const escaped = build.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const quotedLiteral = new RegExp('[\'"]' + escaped + '[\'"]');
  const bareIdentifier = /\btypeof\s+D2CC_BUILD\b/;
  let literalFound = false, bareLeftover = false;
  for (const f of files){
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    if (quotedLiteral.test(text)) literalFound = true;
    if (bareIdentifier.test(text)) bareLeftover = true;
  }
  if (bareLeftover) findings.push('a bundled file still contains "typeof D2CC_BUILD" unresolved -- the --define flag appears not to have been applied on the deploy that produced this bundle');
  else if (!literalFound) findings.push('no bundled file contains the build id "' + build + '" as a literal value -- the --define flag may be missing or set to a different value on the deploy that produced this bundle');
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
  if (!build){ console.error('usage: node verify-deploy.js --build <id> [--tag <id>] [--env staging]'); process.exit(2); }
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
module.exports = { buildArgs, buildCommand, checkBundle, gitHeadFull, gitIsDirty, BUILD_ID, WORKER_BUILD_LIMIT };
