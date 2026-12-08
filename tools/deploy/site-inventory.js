#!/usr/bin/env node
/* Release inventory and build-stamp check (05M M13/M14/M16): verifies a built site folder (GitHub Pages'
   _site, or the Worker's .site) contains exactly the files this project expects -- no missing required
   file, no unintended extra (a debug/private file leaked through the wildcard copy in pages.yml or
   build-site.mjs) -- and that every cache-busted (?v=) reference and every file's own __BUILD__
   substitution matches the expected build id, with the one documented exception (sw.js's own unstamped
   local-dev split). Both builds read the same root .html/.css/.js files, so one inventory list serves
   both; the Worker's own extras (cloud/, config.js, _headers) are allowed but never required, which is
   the intentional hosting difference this check preserves rather than flags.
   Credential-free: never reads, prints or needs an API key or any secret. Reports file names and counts
   only.
   Maintained like other explicit lists in this project (CLAUDE.md's storage-key rule): add or remove a
   root .html/.css/.js file in the same commit that updates EXPECTED_ROOT below, or this check fails on
   the next build.
   CLI: node tools/deploy/site-inventory.js <built dir> <expected build id>
   Exit 0: inventory and build stamp both correct. Exit 1: one or more findings. */
'use strict';
const fs = require('fs'), path = require('path');

// Every file this project's GitHub Pages site (and, with the extras below, the Worker's .site) is expected
// to publish at its root, plus the directories copied whole. Keep in sync with the repo root's own
// *.html/*.css/*.js files -- update this list in the same commit that adds or removes one.
const EXPECTED_ROOT = [
  '.nojekyll', 'manifest.webmanifest',
  'armor.html', 'character.html', 'index.html', 'loadouts.html', 'migrate.html', 'shaders.html',
  'today.html', 'tower.html', 'vault.html', 'vendors.html',
  'applyloadout.js', 'applyplan.js', 'armoroptimizer.js', 'armoroptimizer.worker.js', 'armorview.js',
  'buildopt.js', 'capacity.js', 'core.js', 'gamedata.js', 'gamedata.worker.js', 'gameloadouts.js',
  'loadoutio.js', 'loadouts.js', 'migration.js', 'migration.worker.js', 'modrules.js', 'optimizerview.js',
  'perkpanel.js', 'picker.js', 'rating.js', 'rollengine.js', 'shell.js', 'slimrules.js', 'statview.js',
  'stream.js', 'studio.js', 'studioview.js', 'sw.js', 'theme.css', 'towerintel.js', 'weaponeval.js',
  'weaponview.js',
];
const EXPECTED_DIRS = ['icons', 'assets'];
// Allowed, never required: the Worker's own extras (cloud/ scripts and styles, its own config.js, the
// Cloudflare _headers file) and the Pages build's own config.js (written by pages.yml's build step before
// this check runs, holding the real API key -- its content is never read into this check at all, see the
// skip in checkBuildStamp's walk below) and its conditional roll-intelligence snapshot (intel/, copied only
// when the intel-data branch has one -- a missing branch just means no data yet, not a broken release).
const ALLOWED_EXTRA = new Set(['config.js', '_headers', 'cloud', 'intel']);

function checkInventory(dir){
  const findings = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const names = new Set(entries.map(e => e.name));
  for (const f of EXPECTED_ROOT) if (!names.has(f)) findings.push('missing required file: ' + f);
  for (const d of EXPECTED_DIRS) if (!names.has(d) || !fs.statSync(path.join(dir, d)).isDirectory()) findings.push('missing required directory: ' + d);
  const known = new Set([...EXPECTED_ROOT, ...EXPECTED_DIRS, ...ALLOWED_EXTRA]);
  for (const e of entries) if (!known.has(e.name)) findings.push('unexpected published file or directory: ' + e.name);
  return findings;
}

// Accepts both hosting origins' real build-id shapes: GitHub Pages' 8-hex sha (what pages.yml actually
// passes, ${GITHUB_SHA::8}), and the Worker origin's own documented convention (docs/staging-setup.md
// section 7: "-Build <commit sha>") -- any valid git commit sha length, a short prefix (6 hex characters
// and up) or the full 40-character sha, with an optional "-<n>" revision suffix for a redeploy of the same
// commit (abdf0f0-1, 6c91a22, or the same suffix on a full sha), or the literal "cloud", build-site.mjs's
// own default when no --build is given. Unlike verify-deploy.js (which refuses "cloud" because it is
// checking a value someone wants to USE for a NEW deploy), this tool is checking the stamp an EXISTING
// built site actually has, and "cloud" is a real, valid stamp build-site.mjs can produce -- rejecting it
// here would make every unstamped Worker build a false finding.
const BUILD_STAMP = /^([0-9a-f]{6,40}(-\d+)?|cloud)$/;

function checkBuildStamp(dir, buildId){
  const findings = [];
  if (!BUILD_STAMP.test(buildId)) { findings.push('expected build id "' + buildId + '" is not a plausible build stamp'); return findings; }
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })){
      const full = path.join(d, e.name), r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { walk(full, r); continue; }
      // config.js holds the real API key on a Pages build and is never expected to carry a build stamp or
      // a ?v= reference -- skipped before the read, not just before a finding, so this check never reads
      // the key into memory at all, matching the "never reads...any secret" guarantee above literally.
      if (/config\.js$/.test(e.name)) continue;
      if (!/\.(html|js|css)$/.test(e.name)) continue;
      const text = fs.readFileSync(full, 'utf8');
      if (text.includes('__BUILD__')){
        // the one documented exception: sw.js's own split so the deploy sed leaves its LOCAL comparison alone
        const withoutSplit = text.replace("'d2rc-' + '__BUI' + 'LD__'", '');
        const isSwSplitOnly = r === 'sw.js' && !withoutSplit.includes('__BUILD__');
        if (!isSwSplitOnly) findings.push(r + ' still contains the literal __BUILD__ placeholder');
      }
      // ?v= is only checked inside an actual src="..."/href="..." markup attribute, in .html files only.
      // .js/.css source (and inline <script> bodies, which this attribute-only match never reaches) build
      // these strings at runtime by concatenation ('?v=' + BUILD), which is not a literal reference and
      // would otherwise read as a false "?v= of \"\"" finding (found checking this against the real repo).
      // The attribute value is matched whole, so a trailing #fragment on a nav link is never swallowed
      // into the compared ?v= value.
      if (!e.name.endsWith('.html')) continue;
      for (const m of text.matchAll(/(?:src|href)="([^"]*)"/g)){
        const vm = /\?v=([^"#]*)/.exec(m[1]);
        if (vm && vm[1] !== buildId) findings.push(r + ' has a ?v= of "' + vm[1] + '", expected "' + buildId + '"');
      }
    }
  };
  walk(dir, '');
  return findings;
}

function main(){
  const [dir, buildId] = process.argv.slice(2);
  if (!dir || !buildId){ console.error('usage: node site-inventory.js <built dir> <expected build id>'); process.exit(2); }
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()){ console.error('not a directory: ' + dir); process.exit(2); }
  const findings = [...checkInventory(dir), ...checkBuildStamp(dir, buildId)];
  for (const f of findings) console.log('::error::' + f);
  console.log('site inventory: ' + (findings.length ? findings.length + ' finding(s)' : 'clean') + ' (' + dir + ', build ' + buildId + ')');
  process.exit(findings.length ? 1 : 0);
}

if (require.main === module) main();
module.exports = { checkInventory, checkBuildStamp, EXPECTED_ROOT, EXPECTED_DIRS, ALLOWED_EXTRA };
