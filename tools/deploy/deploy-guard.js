#!/usr/bin/env node
/* 05M M16: helpers for tools/deploy/deploy-staging.ps1. Credential-free and Cloudflare-free: this file never runs
   wrangler, never reads a token and never prints the API key. It only reads files and runs `git`.

   CLI (every subcommand prints one JSON line on stdout, or a plain sentence on stderr with exit 1):
     node deploy-guard.js plan      --root <repo> --build <id> [--env staging]   deploy arguments (verify-deploy.js's own checks)
     node deploy-guard.js id        --build <id>                                 the build id is valid (shape and length only)
     node deploy-guard.js pin       --root <repo>                                the repository's pinned wrangler (never downloaded): versions, lockfile, installed bytes
     node deploy-guard.js env                                                    no deployment-altering environment variable is set (names only, never values)
     node deploy-guard.js stage     --from <outdir> --to <dir>                   copy the verified compiled Worker into its own upload folder
     node deploy-guard.js artifact  --dir <dir>                                  the upload folder holds exactly one file, index.js; its digest
     node deploy-guard.js key       --root <repo>                                .site/config.js holds the STAGING key (fingerprint only)
     node deploy-guard.js digest    --root <repo>                                digest of every deployment input (bytes on disk, not metadata)
     node deploy-guard.js wrangler-manifest --root <repo>                        print the integrity manifest of the installed wrangler (for a deliberate version bump)
     node deploy-guard.js bundle    --dir <outdir>                               digest of a compiled bundle directory
     node deploy-guard.js readback  --file <json> --build <id> [--since <iso>]   a deployments list answer shows this build tag

   Exit 0 = ok, 1 = refused or a finding, 2 = bad usage. */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), cp = require('child_process');
const { buildArgs, BUILD_ID, WORKER_BUILD_LIMIT } = require('./verify-deploy.js');

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const git = (root, args) => cp.execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const APP = 'worker/app';

// ---- the deploy arguments: verify-deploy.js's own validation and builder, nothing re-implemented here ----
function plan({ root, build, env }){
  return buildArgs({ build, tag: build, env: env || 'staging', cwd: root });
}

// ---- the pinned wrangler: exact version in package.json, the same in the lockfile, the same installed, and the
// installed files are the files the repository pinned (tools/deploy/wrangler-integrity.json) ----
const INTEGRITY = 'tools/deploy/wrangler-integrity.json';   // relative to the repository root being deployed
function walkFiles(dir, skipNested){
  const out = [];
  (function go(d, base){
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)){
      const rel = base ? base + '/' + e.name : e.name, full = path.join(d, e.name);
      if (e.isSymbolicLink()) throw new Error('refused: ' + rel + ' is a link or junction inside ' + path.basename(dir));
      if (e.isDirectory()){ if (skipNested && e.name === 'node_modules') continue; go(full, rel); }
      else if (e.isFile()) out.push([rel, full]);
    }
  })(dir, '');
  return out;
}
function installedIntegrity(root){
  const dir = path.join(root, APP, 'node_modules', 'wrangler');
  const h = crypto.createHash('sha256'); const files = walkFiles(dir, true);
  for (const [rel, full] of files) h.update(rel + ' ' + sha(fs.readFileSync(full)) + '\n');
  return { sha256: h.digest('hex'), files: files.length };
}
function pin(root){
  const app = path.join(root, APP);
  const read = f => JSON.parse(fs.readFileSync(path.join(app, f), 'utf8'));
  const pkg = read('package.json');
  const want = ((pkg.devDependencies || {}).wrangler || '');
  if (!/^\d+\.\d+\.\d+$/.test(want)) throw new Error('refused: worker/app/package.json must pin wrangler to one exact version (found "' + want + '")');
  const locks = read('package-lock.json').packages || {};
  const lock = locks['node_modules/wrangler'];
  if (!lock || lock.version !== want) throw new Error('refused: package-lock.json has wrangler ' + (lock ? lock.version : 'nowhere') + ', not the pinned ' + want);
  const installedFile = path.join(app, 'node_modules', 'wrangler', 'package.json');
  if (!fs.existsSync(installedFile)) throw new Error('refused: wrangler is not installed in worker/app. Run `npm ci` there. This script never downloads one.');
  const installed = JSON.parse(fs.readFileSync(installedFile, 'utf8'));
  if (installed.version !== want) throw new Error('refused: the installed wrangler is ' + installed.version + ', not the pinned ' + want + '. Run `npm ci` in worker/app.');
  // the installed files themselves, not just the version string in their package.json
  let manifest; try { manifest = JSON.parse(fs.readFileSync(path.join(root, INTEGRITY), 'utf8')); } catch (e) { throw new Error('refused: tools/deploy/wrangler-integrity.json is missing or unreadable'); }
  if (manifest.version !== want) throw new Error('refused: tools/deploy/wrangler-integrity.json is for wrangler ' + manifest.version + ', not the pinned ' + want + '. Regenerate it with `node tools/deploy/deploy-guard.js wrangler-manifest` after a deliberate version bump.');
  const have = installedIntegrity(root);
  if (have.sha256 !== manifest.sha256) throw new Error('refused: the installed wrangler files do not match the repository\'s integrity manifest (' + have.files + ' files hashed, expected ' + manifest.files + '). Run `npm ci` in worker/app.');
  // every package the compile step runs or bundles: the installed version must be the locked one
  const names = new Set(Object.keys(pkg.dependencies || {}).concat(Object.keys(pkg.devDependencies || {}).filter(n => n === 'wrangler')));
  if (locks['node_modules/esbuild']) names.add('esbuild');
  for (const n of names){
    const lk = locks['node_modules/' + n], f = path.join(app, 'node_modules', n, 'package.json');
    if (!lk) throw new Error('refused: package-lock.json has no entry for ' + n);
    if (!fs.existsSync(f)) throw new Error('refused: ' + n + ' is not installed in worker/app. Run `npm ci` there.');
    const v = JSON.parse(fs.readFileSync(f, 'utf8')).version;
    if (v !== lk.version) throw new Error('refused: the installed ' + n + ' is ' + v + ', the lockfile has ' + lk.version + '. Run `npm ci` in worker/app.');
  }
  const rel = typeof installed.bin === 'string' ? installed.bin : (installed.bin && installed.bin.wrangler) || 'bin/wrangler.js';
  const bin = path.resolve(app, 'node_modules', 'wrangler', rel);
  if (!fs.existsSync(bin)) throw new Error('refused: the installed wrangler has no entry file at ' + rel);
  return { version: want, bin, integrity: have.sha256.slice(0, 12) };
}

// ---- environment variables that change what wrangler builds, loads or talks to. Names only: no value is read out ----
const ENV_REFUSE = ['CLOUDFLARE_ENV', 'CLOUDFLARE_API_BASE_URL', 'CLOUDFLARE_API_ENVIRONMENT', 'NODE_OPTIONS', 'NODE_PATH', 'ESBUILD_BINARY_PATH', 'NODE_TLS_REJECT_UNAUTHORIZED'];
const ENV_WRANGLER_OK = ['WRANGLER_SEND_METRICS', 'WRANGLER_LOG', 'WRANGLER_LOG_PATH', 'WRANGLER_HIDE_BANNER'];
function envCheck(env){
  const bad = Object.keys(env).filter(k => ENV_REFUSE.includes(k.toUpperCase()) || (/^WRANGLER_/i.test(k) && !ENV_WRANGLER_OK.includes(k.toUpperCase())));
  if (bad.length) throw new Error('refused: these environment variables change what wrangler builds or where it talks, unset them for the deploy: ' + bad.sort().join(', '));
  return { checked: true };
}

// ---- the staging key in the built config.js (fingerprint only, never printed) ----
function keyKind(root){
  const table = JSON.parse(fs.readFileSync(path.join(__dirname, 'key-fingerprints.json'), 'utf8'));
  if (!/^[0-9a-f]{12}$/.test(table.staging || '') || !/^[0-9a-f]{12}$/.test(table.production || '') || table.staging === table.production) throw new Error('refused: the fingerprint table is incomplete');
  const file = path.join(root, APP, '.site', 'config.js');
  if (!fs.existsSync(file)) throw new Error('refused: .site/config.js is missing. Build the staging site first with build-staging-site.ps1.');
  const m = /apiKey: "([^"]*)"/.exec(fs.readFileSync(file, 'utf8'));
  if (!m || !m[1]) throw new Error('refused: .site/config.js holds no API key');
  const mark = sha(m[1]).slice(0, 12);
  if (mark === table.production) throw new Error('refused: .site/config.js holds the PRODUCTION key');
  if (mark !== table.staging) throw new Error('refused: .site/config.js holds an unknown key');
  return 'staging';
}

// ---- every input a deploy reads, as bytes on disk: sources, config, the generated site, the pinned tool ----
const SKIP_TOP = new Set(['node_modules', '.site', '.wrangler']);
function walk(dir, base, out){
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)){
    const full = path.join(dir, e.name), rel = base ? base + '/' + e.name : e.name;
    if (e.isSymbolicLink()) throw new Error('refused: .site contains a link or junction (' + rel + ')');
    if (e.isDirectory()) walk(full, rel, out); else if (e.isFile()) out.push([rel, full]);
  }
}
function digest(root){
  const app = path.join(root, APP);
  for (const e of fs.readdirSync(app)){
    if (/\.(example|sample)$/i.test(e)) continue;   // a documented template that wrangler never reads
    if (/^\.env(\..*)?$/.test(e) || /^\.dev\.vars(\..*)?$/.test(e)) throw new Error('refused: worker/app/' + e + ' exists. Wrangler would read it, and it is not part of the reviewed commit. Move it away for the deploy.');
    if (/^wrangler\.(json|jsonc)$/i.test(e)) throw new Error('refused: worker/app/' + e + ' exists next to wrangler.toml. Wrangler could prefer it. Only the reviewed wrangler.toml may configure a deploy.');
  }
  if (fs.existsSync(path.join(app, '.wrangler', 'deploy'))) throw new Error('refused: worker/app/.wrangler/deploy exists. It can redirect wrangler to another configuration file.');
  const h = crypto.createHash('sha256');
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  h.update('head ' + head + '\n');
  // the reviewed files are compared by their real bytes on disk against the blob ids committed at HEAD. This
  // catches a file that git status is told to ignore (assume-unchanged, skip-worktree) as well as a plain edit.
  const tracked = new Map();
  for (const line of git(root, ['ls-tree', '-r', '-z', 'HEAD', '--', APP]).split('\0').filter(Boolean)){
    const m = /^(\d+) blob ([0-9a-f]+)\t(.+)$/.exec(line); if (m) tracked.set(m[3], m[2]);
  }
  const disk = walkFiles(app, false).filter(([rel]) => !SKIP_TOP.has(rel.split('/')[0]));
  // flags that make git status blind to an edit
  for (const l of git(root, ['ls-files', '-v', '-z', '--', APP]).split('\0').filter(Boolean)){
    if (/^[a-z]/.test(l) || l[0] === 'S') throw new Error('refused: ' + l.slice(2) + ' is marked assume-unchanged or skip-worktree, so git status would not show an edit to it');
  }
  // git's own hash of each file as it would be committed (line endings normalised the way git does it) must be the
  // committed blob. The digest itself covers the raw bytes on disk, which are what wrangler reads.
  const keys = disk.map(([rel]) => APP + '/' + rel);
  const hashed = keys.length ? cp.execFileSync('git', ['hash-object', '--stdin-paths'], { cwd: root, encoding: 'utf8', input: keys.join('\n') + '\n', maxBuffer: 64 * 1024 * 1024 }).trim().split(/\r?\n/) : [];
  const seen = new Set();
  disk.forEach(([rel, full], i) => {
    const key = keys[i];
    if (!tracked.has(key)) throw new Error('refused: worker/app/' + rel + ' is on disk but is not part of the reviewed commit (an ignored or untracked file). Remove it for the deploy.');
    if (hashed[i] !== tracked.get(key)) throw new Error('refused: worker/app/' + rel + ' differs from the committed file, whatever git status says');
    h.update('src ' + rel + ' ' + sha(fs.readFileSync(full)) + '\n');
    seen.add(key);
  });
  for (const key of tracked.keys()) if (!seen.has(key)) throw new Error('refused: the reviewed file ' + key + ' is missing on disk');
  const p = pin(root);
  h.update('wrangler ' + p.version + ' ' + p.integrity + '\n');
  const site = path.join(app, '.site');
  if (!fs.existsSync(site)) throw new Error('refused: worker/app/.site is missing');
  const files = []; walk(site, '', files);
  for (const [rel, full] of files) h.update('site ' + rel + ' ' + sha(fs.readFileSync(full)) + '\n');
  return { digest: h.digest('hex'), siteFiles: files.length, sourceFiles: disk.length };
}

// ---- a compiled bundle directory: the code files only ----
function bundle(dir){
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('not a directory: ' + dir);
  const names = fs.readdirSync(dir).filter(f => /\.(js|mjs|cjs)$/.test(f)).sort();
  if (!names.length) throw new Error('no bundled .js file in: ' + dir);
  const h = crypto.createHash('sha256');
  for (const n of names) h.update(n + ' ' + sha(fs.readFileSync(path.join(dir, n))) + '\n');
  return { digest: h.digest('hex'), files: names.length };
}

// ---- the verified compiled Worker, staged as the one file that gets uploaded. wrangler's --no-bundle upload reads
// this exact path and ALSO uploads any other module it finds beside it, so the folder must hold index.js and nothing else ----
function artifact(dir){
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('refused: the upload folder is missing');
  const names = fs.readdirSync(dir);
  if (names.length !== 1 || names[0] !== 'index.js') throw new Error('refused: the upload folder must hold exactly index.js, found: ' + (names.sort().join(', ') || 'nothing'));
  const f = path.join(dir, 'index.js');
  if (!fs.lstatSync(f).isFile()) throw new Error('refused: the staged index.js is not a plain file');
  return { digest: sha(fs.readFileSync(f)), file: f };
}
function stage(from, to){
  const b = bundle(from);
  const names = fs.readdirSync(from).filter(f => /\.(js|mjs|cjs)$/.test(f));
  if (names.length !== 1 || names[0] !== 'index.js') throw new Error('refused: the compiled Worker is not a single index.js (' + names.join(', ') + '), so it cannot be uploaded as one verified file');
  fs.mkdirSync(to, { recursive: true });
  fs.copyFileSync(path.join(from, 'index.js'), path.join(to, 'index.js'));
  const a = artifact(to);
  if (a.digest !== sha(fs.readFileSync(path.join(from, 'index.js')))) throw new Error('refused: the staged copy differs from the compiled Worker');
  return { digest: a.digest, file: a.file, bundleDigest: b.digest };
}

// ---- Wrangler's own answer to `deployments list --json`: does the newest deployment carry this build's tag? ----
function readback(text, build, sinceIso){
  let data;
  try { data = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (e) { return { ok: false, reason: 'the deployments answer is not JSON' }; }
  const list = Array.isArray(data) ? data : (data && Array.isArray(data.deployments) ? data.deployments : null);
  if (!list || !list.length) return { ok: false, reason: 'the deployments answer lists no deployment' };
  const time = d => Date.parse(d.created_on || d.createdOn || d.created || '');
  const newest = list.slice().sort((a, b) => (time(b) || 0) - (time(a) || 0))[0];
  const ann = newest.annotations || {};
  const tag = ann['workers/tag'] !== undefined ? ann['workers/tag'] : (newest.tag !== undefined ? newest.tag : undefined);
  if (tag === undefined) return { ok: false, reason: 'the newest deployment shows no tag, so it cannot be matched to this build' };
  if (tag !== build) return { ok: false, reason: 'the newest deployment carries tag "' + String(tag).slice(0, 60) + '", not "' + build + '"' };
  if (sinceIso){
    const since = Date.parse(sinceIso), t = time(newest);
    if (!Number.isFinite(since)) return { ok: false, reason: 'bad --since value' };
    if (!Number.isFinite(t)) return { ok: false, reason: 'the newest deployment has no readable time' };
    if (t < since - 120000) return { ok: false, reason: 'the newest deployment with this tag is older than this run' };
  }
  return { ok: true };
}

function main(){
  const args = process.argv.slice(2), cmd = args[0];
  const val = n => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined; };
  const say = o => console.log(JSON.stringify(o));
  try {
    if (cmd === 'plan'){ if (!val('root') || !val('build')) { console.error('usage: plan --root <repo> --build <id> [--env staging]'); process.exit(2); } say({ args: plan({ root: val('root'), build: val('build'), env: val('env') }) }); }
    else if (cmd === 'id'){ const b = val('build') || ''; if (!BUILD_ID.test(b) || b.length > WORKER_BUILD_LIMIT) { console.error('refused: the build id must be 6-40 hex characters with an optional -<n> suffix, at most ' + WORKER_BUILD_LIMIT + ' characters in all'); process.exit(1); } say({ build: b }); }
    else if (cmd === 'pin'){ if (!val('root')) { console.error('usage: pin --root <repo>'); process.exit(2); } say(pin(val('root'))); }
    else if (cmd === 'key'){ if (!val('root')) { console.error('usage: key --root <repo>'); process.exit(2); } say({ key: keyKind(val('root')) }); }
    else if (cmd === 'digest'){ if (!val('root')) { console.error('usage: digest --root <repo>'); process.exit(2); } say(digest(val('root'))); }
    else if (cmd === 'env'){ say(envCheck(process.env)); }
    else if (cmd === 'stage'){ if (!val('from') || !val('to')) { console.error('usage: stage --from <outdir> --to <dir>'); process.exit(2); } say(stage(val('from'), val('to'))); }
    else if (cmd === 'artifact'){ if (!val('dir')) { console.error('usage: artifact --dir <dir>'); process.exit(2); } say(artifact(val('dir'))); }
    else if (cmd === 'wrangler-manifest'){ if (!val('root')) { console.error('usage: wrangler-manifest --root <repo>'); process.exit(2); }
      const v = JSON.parse(fs.readFileSync(path.join(val('root'), APP, 'node_modules', 'wrangler', 'package.json'), 'utf8')).version, m = installedIntegrity(val('root'));
      console.log(JSON.stringify({ version: v, sha256: m.sha256, files: m.files }, null, 2)); }
    else if (cmd === 'bundle'){ if (!val('dir')) { console.error('usage: bundle --dir <dir>'); process.exit(2); } say(bundle(val('dir'))); }
    else if (cmd === 'readback'){
      if (!val('file') || !val('build')) { console.error('usage: readback --file <json> --build <id> [--since <iso>]'); process.exit(2); }
      const r = readback(fs.readFileSync(val('file'), 'utf8'), val('build'), val('since'));
      if (!r.ok) { console.error(r.reason); process.exit(1); }
      say(r);
    } else { console.error('usage: deploy-guard.js plan|id|pin|env|key|digest|bundle|stage|artifact|wrangler-manifest|readback'); process.exit(2); }
  } catch (e) { console.error(e.message); process.exit(1); }
}
if (require.main === module) main();
module.exports = { plan, pin, envCheck, keyKind, digest, bundle, stage, artifact, installedIntegrity, readback, INTEGRITY };
