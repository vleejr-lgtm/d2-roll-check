#!/usr/bin/env node
/* 05M M16: helpers for tools/deploy/deploy-staging.ps1. Credential-free and Cloudflare-free: this file never runs
   wrangler, never reads a token and never prints the API key. It only reads files and runs `git`.

   CLI (every subcommand prints one JSON line on stdout, or a plain sentence on stderr with exit 1):
     node deploy-guard.js plan      --root <repo> --build <id> [--env staging]   deploy arguments (verify-deploy.js's own checks)
     node deploy-guard.js id        --build <id>                                 the build id is valid (shape and length only)
     node deploy-guard.js pin       --root <repo>                                the repository's pinned wrangler (never downloaded)
     node deploy-guard.js key       --root <repo>                                .site/config.js holds the STAGING key (fingerprint only)
     node deploy-guard.js digest    --root <repo>                                digest of every deployment input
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

// ---- the pinned wrangler: exact version in package.json, the same in the lockfile, the same installed ----
function pin(root){
  const app = path.join(root, APP);
  const read = f => JSON.parse(fs.readFileSync(path.join(app, f), 'utf8'));
  const want = ((read('package.json').devDependencies || {}).wrangler || '');
  if (!/^\d+\.\d+\.\d+$/.test(want)) throw new Error('refused: worker/app/package.json must pin wrangler to one exact version (found "' + want + '")');
  const lock = (read('package-lock.json').packages || {})['node_modules/wrangler'];
  if (!lock || lock.version !== want) throw new Error('refused: package-lock.json has wrangler ' + (lock ? lock.version : 'nowhere') + ', not the pinned ' + want);
  const installedFile = path.join(app, 'node_modules', 'wrangler', 'package.json');
  if (!fs.existsSync(installedFile)) throw new Error('refused: wrangler is not installed in worker/app. Run `npm ci` there. This script never downloads one.');
  const installed = JSON.parse(fs.readFileSync(installedFile, 'utf8'));
  if (installed.version !== want) throw new Error('refused: the installed wrangler is ' + installed.version + ', not the pinned ' + want + '. Run `npm ci` in worker/app.');
  const rel = typeof installed.bin === 'string' ? installed.bin : (installed.bin && installed.bin.wrangler) || 'bin/wrangler.js';
  const bin = path.resolve(app, 'node_modules', 'wrangler', rel);
  if (!fs.existsSync(bin)) throw new Error('refused: the installed wrangler has no entry file at ' + rel);
  return { version: want, bin };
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

// ---- every input a deploy reads: sources at HEAD, the generated site, the pinned tool, no stray env files ----
function walk(dir, base, out){
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)){
    const full = path.join(dir, e.name), rel = base ? base + '/' + e.name : e.name;
    if (e.isSymbolicLink()) throw new Error('refused: .site contains a link (' + rel + ')');
    if (e.isDirectory()) walk(full, rel, out); else if (e.isFile()) out.push([rel, full]);
  }
}
function digest(root){
  const app = path.join(root, APP);
  for (const e of fs.readdirSync(app)){
    if (/^\.env(\..*)?$/.test(e) || /^\.dev\.vars(\..*)?$/.test(e)) throw new Error('refused: worker/app/' + e + ' exists. Wrangler would read it, and it is not part of the reviewed commit. Move it away for the deploy.');
  }
  const h = crypto.createHash('sha256');
  h.update('head ' + git(root, ['rev-parse', 'HEAD']).trim() + '\n');
  h.update(git(root, ['ls-tree', '-r', 'HEAD', '--', APP]));
  const p = pin(root);
  h.update('wrangler ' + p.version + '\n');
  const site = path.join(app, '.site');
  if (!fs.existsSync(site)) throw new Error('refused: worker/app/.site is missing');
  const files = []; walk(site, '', files);
  for (const [rel, full] of files) h.update('site ' + rel + ' ' + sha(fs.readFileSync(full)) + '\n');
  return { digest: h.digest('hex'), siteFiles: files.length };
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
    else if (cmd === 'bundle'){ if (!val('dir')) { console.error('usage: bundle --dir <dir>'); process.exit(2); } say(bundle(val('dir'))); }
    else if (cmd === 'readback'){
      if (!val('file') || !val('build')) { console.error('usage: readback --file <json> --build <id> [--since <iso>]'); process.exit(2); }
      const r = readback(fs.readFileSync(val('file'), 'utf8'), val('build'), val('since'));
      if (!r.ok) { console.error(r.reason); process.exit(1); }
      say(r);
    } else { console.error('usage: deploy-guard.js plan|id|pin|key|digest|bundle|readback'); process.exit(2); }
  } catch (e) { console.error(e.message); process.exit(1); }
}
if (require.main === module) main();
module.exports = { plan, pin, keyKind, digest, bundle, readback };
