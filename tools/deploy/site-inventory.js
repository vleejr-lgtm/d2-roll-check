#!/usr/bin/env node
/* Release inventory and build-stamp check (05M M13/M14/M16): verifies a built site folder (GitHub Pages'
   _site, or the Worker's .site, with --worker) contains exactly the files this project expects -- no
   missing required file, no unintended extra (a debug/private file leaked through the wildcard copy in
   pages.yml or build-site.mjs) -- and that every cache-busted (?v=) reference and every file's own
   __BUILD__ substitution matches the expected build id, with the one documented exception (sw.js's own
   unstamped local-dev split). Both builds read the same root .html/.css/.js files plus
   manifest.webmanifest, so one EXPECTED_ROOT list serves both; .nojekyll is Pages-only (checked directly:
   a real local Worker build, node worker/app/build-site.mjs --local-development, never writes one) and is
   only required without --worker. _headers and every file in cloud/ are the reverse: Worker-only, required
   only WITH --worker (build-site.mjs always writes both; a Pages build never has either, so they stay
   merely allowed, not required, without the flag). config.js is required on both regardless of --worker
   (presence only, see below) -- both pages.yml and build-site.mjs always write one.
   Owner review follow-up: EXPECTED_DIRS existing was never enough -- checkAssetReferences below verifies
   every KNOWN, fixed reference to an icons/ or assets/ file (manifest.webmanifest's own icon list, and
   every literal src=/href=/srcset= attribute in a root .html file) actually resolves to a real file, and
   checkInventory now also rejects a file of the wrong type (DIR_SHAPES) inside any directory this check
   admits wholesale -- icons/ and assets/ (image types only), and, when present, cloud/ (.js/.css only) and
   intel/ (.json only) -- since none of those are reviewed file by file the way a root .html/.js file is.
   Deliberately not a general asset crawl: no other directory is scanned this way, and only literal
   markup/JSON references are read, never a JS-constructed path (checked: no root .js file builds an
   assets/ or icons/ path string at runtime).
   Credential-free: never reads, prints or needs an API key or any secret. Reports file names and counts
   only.
   Maintained like other explicit lists in this project (CLAUDE.md's storage-key rule): add or remove a
   root .html/.css/.js file in the same commit that updates EXPECTED_ROOT below, or this check fails on
   the next build.
   CLI: node tools/deploy/site-inventory.js <built dir> <expected build id> [--worker]
   Exit 0: inventory and build stamp both correct. Exit 1: one or more findings. */
'use strict';
const fs = require('fs'), path = require('path');

// Every file this project's GitHub Pages site (and, with the extras below, the Worker's .site) is expected
// to publish at its root, plus the directories copied whole. Keep in sync with the repo root's own
// *.html/*.css/*.js files -- update this list in the same commit that adds or removes one.
const EXPECTED_ROOT = [
  'manifest.webmanifest',
  'armor.html', 'character.html', 'index.html', 'loadouts.html', 'migrate.html', 'shaders.html',
  'today.html', 'tower.html', 'vault.html', 'vendors.html',
  'applyloadout.js', 'applyplan.js', 'armoroptimizer.js', 'armoroptimizer.worker.js', 'armorview.js',
  'buildopt.js', 'capacity.js', 'core.js', 'gamedata.js', 'gamedata.worker.js', 'gameloadouts.js', 'inventory.js',
  'loadoutio.js', 'loadouts.js', 'migration.js', 'migration.worker.js', 'modrules.js', 'optimizerview.js',
  'itemmodel.js', 'itemeditor.js', 'perkpanel.js', 'picker.js', 'rating.js', 'rollengine.js', 'shell.js', 'slimrules.js', 'statview.js',
  'stream.js', 'studio.js', 'studioview.js', 'sw.js', 'theme.css', 'towerintel.js', 'weaponeval.js',
  'weaponview.js',
];
// GitHub Pages only: its own Jekyll-disable marker. build-site.mjs's own root glob (html/css/js plus
// manifest.webmanifest) never produces this file at all -- checked directly: a real local Worker build
// (node worker/app/build-site.mjs --local-development) never writes one, so requiring it unconditionally
// would fail every real Worker build, the opposite of the "both builds" claim above. Required only when
// not checking a Worker build (the --worker CLI flag / { worker: true } option below).
const PAGES_ONLY_ROOT = ['.nojekyll'];
const EXPECTED_DIRS = ['icons', 'assets'];
// config.js is required on both builds: pages.yml always writes one (removing any locally-copied one
// first, then writing the real one with the production key) and build-site.mjs always writes one (the
// public key plus clientId: "cloud") -- there is no real build on either origin that is missing it. Only
// its PRESENCE is required here; its content (the real API key on Pages) is never read, by this check or
// any other -- see the skip in checkBuildStamp's walk below.
const REQUIRED_GENERATED = ['config.js'];
// Allowed, never required for a PAGES build: the Worker's own extras (cloud/ scripts and styles, the
// Cloudflare _headers file) and the conditional roll-intelligence snapshot (intel/, copied only when the
// intel-data branch has one -- a missing branch just means no data yet, not a broken release).
const ALLOWED_EXTRA = new Set(['_headers', 'cloud', 'intel']);
// Worker-only, required only with --worker: build-site.mjs always writes _headers (its own Cloudflare
// security-header file) and the repo's own cloud/ directory, every file in it, with no filter of its own
// -- kept here as an explicit list, like EXPECTED_ROOT, so it stays in sync with the repo's real cloud/
// directory (update both in the same commit).
const WORKER_ONLY_ROOT = ['_headers'];
const WORKER_REQUIRED_CLOUD = ['adapters.js', 'cloud.css', 'cloudapi.js', 'cloudmode.js', 'cloudsync.js', 'cloudui.js'];
// Every directory this check admits, wholesale-copied or per-file-written at build time with no per-file
// review of its own (unlike a root .html/.js file, which is committed and reviewed) gets its own expected
// shape -- deny-by-extension, not a per-filename allowlist, since filenames inside these change often.
// icons/ and assets/ are always present (EXPECTED_DIRS, only png/jpg/webp/svg/ico/gif shipped today);
// cloud/ and intel/ are optional (ALLOWED_EXTRA) but checked the same way when present: build-site.mjs
// writes every file under the repo's own cloud/ verbatim with no extension filter of its own (checked:
// only .js and .css exist there today), and intel/ is the roll-intelligence pipeline's own published
// snapshot, .json only (CLAUDE.md's Roll intelligence pipeline section).
const DIR_SHAPES = {
  icons: /\.(png|jpe?g|webp|svg|ico|gif)$/i,
  assets: /\.(png|jpe?g|webp|svg|ico|gif)$/i,
  cloud: /\.(js|css)$/i,
  intel: /\.json$/i,
};

function checkInventory(dir, opts){
  opts = opts || {};
  const findings = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const names = new Set(entries.map(e => e.name));
  for (const f of EXPECTED_ROOT) if (!names.has(f)) findings.push('missing required file: ' + f);
  if (!opts.worker) for (const f of PAGES_ONLY_ROOT) if (!names.has(f)) findings.push('missing required file: ' + f);
  if (opts.worker) for (const f of WORKER_ONLY_ROOT) if (!names.has(f)) findings.push('missing required file: ' + f);
  for (const f of REQUIRED_GENERATED) if (!names.has(f)) findings.push('missing required file: ' + f);
  for (const d of EXPECTED_DIRS) if (!names.has(d) || !fs.statSync(path.join(dir, d)).isDirectory()) findings.push('missing required directory: ' + d);
  if (opts.worker){
    if (!names.has('cloud') || !fs.statSync(path.join(dir, 'cloud')).isDirectory()) findings.push('missing required directory: cloud');
    else {
      const cloudNames = new Set(fs.readdirSync(path.join(dir, 'cloud')));
      for (const f of WORKER_REQUIRED_CLOUD) if (!cloudNames.has(f)) findings.push('missing required file: cloud/' + f);
    }
  }
  const known = new Set([...EXPECTED_ROOT, ...(opts.worker ? [] : PAGES_ONLY_ROOT), ...(opts.worker ? WORKER_ONLY_ROOT : []), ...REQUIRED_GENERATED, ...EXPECTED_DIRS, ...ALLOWED_EXTRA]);
  for (const e of entries) if (!known.has(e.name)) findings.push('unexpected published file or directory: ' + e.name);
  // every file inside one of DIR_SHAPES's directories, at any depth, must match that directory's own
  // expected shape. A dotfile (.env, .DS_Store, .git) or any other extension (a stray debug/text/script
  // file) is flagged rather than silently published.
  for (const [d, shape] of Object.entries(DIR_SHAPES)){
    const full = path.join(dir, d);
    if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) continue;
    const walk = (sub, rel) => {
      for (const e of fs.readdirSync(sub, { withFileTypes: true })){
        const r = rel + '/' + e.name;
        if (e.isDirectory()) { walk(path.join(sub, e.name), r); continue; }
        if (!shape.test(e.name)) findings.push('unexpected file inside ' + d + '/: ' + r.slice(d.length + 1) + ' (not an expected file type for ' + d + '/)');
      }
    };
    walk(full, d);
  }
  return findings;
}

// Verifies every KNOWN, fixed reference to an icons/ or assets/ file resolves to a real file in the built
// package: manifest.webmanifest's own icon list, and every literal src=/href=/srcset= attribute in a root
// .html file that points at icons/ or assets/. Deliberately not a general asset crawl -- only these two
// known, finite reference points are read, the same root .html files checkBuildStamp's own walk already
// opens (manifest.webmanifest is JSON, so that walk's .html/.js/.css extension filter skips it; read
// separately here). A path built by JS at runtime is never matched (checked live: no root .js file
// references assets/ or icons/ at all today), and the attribute scan only matches a literal, already-
// resolved path in markup -- the same precedent as checkBuildStamp's own ?v= check.
// Known, accepted limits (none of these shapes exist in this repo today -- confirmed by test 13 running
// clean against the real checkout -- so none are worth the extra logic for a hypothetical): a reference
// written with a leading "./" or "/" (e.g. "/assets/x.png") is not recognized as matching "assets/x.png"
// and silently passes; a single-quoted attribute (src='...') is not matched at all, only double-quoted.
function checkAssetReferences(dir){
  const findings = [];
  const seen = new Set();
  const checkRef = (ref, source) => {
    if (/^(https?:|data:|\/\/)/.test(ref)) return;             // never a first-party reference
    const clean = ref.split('#')[0].split('?')[0];
    if (!/^(assets|icons)\//.test(clean)) return;                // only first-party icons/assets references
    const key = clean;
    if (seen.has(key)) return;
    seen.add(key);
    const full = path.join(dir, clean);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) findings.push(source + ' references "' + ref + '", which does not exist in the built package');
  };

  const manifestPath = path.join(dir, 'manifest.webmanifest');
  if (fs.existsSync(manifestPath)){
    try {
      const man = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      for (const icon of (man.icons || [])) if (icon && icon.src) checkRef(icon.src, 'manifest.webmanifest');
    } catch (e) { findings.push('manifest.webmanifest could not be parsed as JSON: ' + e.message); }
  }

  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.html'))){
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    // src=/href= are always a single URL; only srcset= has comma-separated candidates (each "<url> <size>")
    // -- splitting src=/href= on comma too would tear a data: URI's own base64 content apart at its first
    // comma, turning the tail of an embedded image into something that looks like a relative path.
    for (const m of text.matchAll(/(?:src|href)="([^"]*)"/g)) checkRef(m[1], f);
    for (const m of text.matchAll(/srcset="([^"]*)"/g)){
      for (const part of m[1].split(',')){
        const url = part.trim().split(/\s+/)[0];
        if (url) checkRef(url, f);
      }
    }
  }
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

// Phase B (pre-Milestone-06 gateway work, not yet wired into any real build path): verifies a build made
// with build-site.mjs's --gateway-reads option genuinely shipped no key-shaped value in any served file.
// Opt-in only -- never called by checkInventory, checkBuildStamp or main() below, which serve ordinary
// builds that legitimately carry the real key in config.js (checkBuildStamp explicitly skips config.js for
// exactly that reason). Call this only against a build actually made with --gateway-reads; running it
// against an ordinary build will correctly fail, since that build's config.js does carry a real key.
// Credential-free itself: never prints a matched value, file name and finding kind only.
const BUNGIE_KEY_SHAPE = /\b[0-9a-f]{32}\b/i;
function checkNoBrowserKey(dir){
  const findings = [];
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })){
      const full = path.join(d, e.name), r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { walk(full, r); continue; }
      if (!/\.(js|css|html|json|webmanifest)$/.test(e.name)) continue;
      let text;
      try { text = fs.readFileSync(full, 'utf8'); }
      catch (err) { findings.push(r + ' could not be read for scanning (' + (err && err.code || 'unknown') + ')'); continue; }
      if (BUNGIE_KEY_SHAPE.test(text)) findings.push(r + ' contains a 32-character hexadecimal value (possible API key)');
      if (r === 'config.js' && /\bapiKey\s*:/.test(text)) findings.push('config.js still has an apiKey field (expected none for a gatewayReads build)');
      if (r === 'config.js' && !/\bgatewayReads\s*:\s*true\b/.test(text)) findings.push('config.js does not say gatewayReads: true (not a gatewayReads build, or the marker is missing)');
    }
  };
  walk(dir, '');
  return findings;
}

function main(){
  const args = process.argv.slice(2);
  const worker = args.includes('--worker');
  const [dir, buildId] = args.filter(a => a !== '--worker');
  if (!dir || !buildId){ console.error('usage: node site-inventory.js <built dir> <expected build id> [--worker]'); process.exit(2); }
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()){ console.error('not a directory: ' + dir); process.exit(2); }
  const findings = [...checkInventory(dir, { worker }), ...checkBuildStamp(dir, buildId), ...checkAssetReferences(dir)];
  for (const f of findings) console.log('::error::' + f);
  console.log('site inventory: ' + (findings.length ? findings.length + ' finding(s)' : 'clean') + ' (' + dir + ', build ' + buildId + (worker ? ', worker' : '') + ')');
  process.exit(findings.length ? 1 : 0);
}

if (require.main === module) main();
module.exports = { checkInventory, checkBuildStamp, checkAssetReferences, checkNoBrowserKey, EXPECTED_ROOT, PAGES_ONLY_ROOT, WORKER_ONLY_ROOT, WORKER_REQUIRED_CLOUD, EXPECTED_DIRS, ALLOWED_EXTRA, REQUIRED_GENERATED, DIR_SHAPES };
