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
     node deploy-guard.js deployment --file <json> [--since <iso>]               the newest deployment sends 100% to one version: its id
     node deploy-guard.js version   --file <json> --id <id> --build <id> [--since <iso>] [--deployment <iso>]   that exact version carries this build tag

   Exit 0 = ok, 1 = refused or a finding, 2 = bad usage. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), cp = require('child_process');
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
// Only wrangler's own saved login may be used. A token, key, e-mail or account in a variable (CLOUDFLARE_*, the older CF_*) would go around it,
// and would still work after `wrangler logout`: every such name is refused, also ones wrangler does not know today.
const ENV_CREDENTIAL = /^(CLOUDFLARE|CF)_/i;
// The saved login lies in the user's own folder. A variable that moves that folder would quietly use another login. `me`: tests only
function loginMoved(env, me = { home: os.userInfo().homedir, win: process.platform === 'win32' }){
  const P = me.win ? path.win32 : path.posix, norm = x => { const y = P.resolve(x); return me.win ? y.toLowerCase() : y; }, get = n => { const k = Object.keys(env).find(k => me.win ? k.toUpperCase() === n : k === n); return k === undefined ? undefined : env[k]; };
  const want = me.win ? { XDG_CONFIG_HOME: null, APPDATA: P.join(me.home, 'AppData', 'Roaming'), USERPROFILE: me.home } : { XDG_CONFIG_HOME: P.join(me.home, '.config') };
  return Object.keys(want).filter(n => get(n) && (want[n] === null || norm(get(n)) !== norm(want[n])));
}
// Files in worker/app that wrangler reads by itself, for EVERY command, also for a read or a rollback: a .env there can hold a login.
function strayFiles(root){
  const app = path.join(root, APP);
  for (const e of fs.readdirSync(app)){
    if (/\.(example|sample)$/i.test(e)) continue;   // a documented template that wrangler never reads
    if (/^\.env(\..*)?$/i.test(e) || /^\.dev\.vars(\..*)?$/i.test(e)) throw new Error('refused: worker/app/' + e + ' exists. Wrangler would read it, and it is not part of the reviewed commit. Move it away first.');
    if (/^wrangler\.(json|jsonc)$/i.test(e)) throw new Error('refused: worker/app/' + e + ' exists next to wrangler.toml. Wrangler could prefer it. Only the reviewed wrangler.toml may configure a deploy.');
  }
  if (fs.existsSync(path.join(app, '.wrangler', 'deploy'))) throw new Error('refused: worker/app/.wrangler/deploy exists. It can redirect wrangler to another configuration file.');
}
function envCheck(env){
  const login = Object.keys(env).filter(k => ENV_CREDENTIAL.test(k) && !ENV_REFUSE.includes(k.toUpperCase()));
  if (login.length) throw new Error('refused: Cloudflare settings or credentials in environment variables are not supported here, only the saved login of wrangler. Remove them from this terminal: ' + login.sort().join(', '));
  const moved = loginMoved(env);
  if (moved.length) throw new Error('refused: these variables move the folder in which wrangler keeps its login, so another login could be used. Remove or correct them in this terminal: ' + moved.join(', '));
  const bad = Object.keys(env).filter(k => ENV_REFUSE.includes(k.toUpperCase()) || (/^WRANGLER_/i.test(k) && !ENV_WRANGLER_OK.includes(k.toUpperCase())));
  if (bad.length) throw new Error('refused: these environment variables change what wrangler builds or where it talks, unset them for the deploy: ' + bad.sort().join(', '));
  return { checked: true };
}

// ---- only what was merged may be deployed: the commit is main, or an ancestor of it, as this checkout last fetched it. Without a network: an
// old copy of main refuses too much, never too little. Whether its tests passed is not in git: the authorization names that run. ----
function onMain(root, commit){
  if (!/^[0-9a-f]{40}$/.test(commit || '')) throw new Error('refused: the commit of this checkout is not known');
  const g = a => cp.spawnSync('git', a, { cwd: root, encoding: 'utf8', env: Object.assign({}, process.env, { GIT_NO_REPLACE_OBJECTS: '1' }) });
  const m = g(['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main^{commit}']), main = (m.stdout || '').trim();
  if (m.status !== 0 || !/^[0-9a-f]{40}$/.test(main)) throw new Error('refused: this checkout does not know origin/main. Run `git fetch origin` first.');
  const r = g(['merge-base', '--is-ancestor', commit, main]);
  if (r.status !== 0) throw new Error('refused: commit ' + commit.slice(0, 12) + ' is not on main (origin/main is ' + main.slice(0, 12) + ' here). Only merged commits are deployed. If it was merged just now, run `git fetch origin`.');
  return { main };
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
  strayFiles(root);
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

// ---- Wrangler's own read-back, in two reads (real Wrangler 4.171.0, confirmed by the owner on Dec 15 2026) ----
// `deployments list --json` answers with deployments that carry NO build tag: each has `versions: [{version_id, percentage}]`
// and annotations that never hold `workers/tag`. The tag lives on the Worker version: `versions view <id> --json` answers
// `annotations["workers/tag"]`. So the first read only finds the one version that receives all traffic, and the second read
// matches that exact version to this build. Nothing in the deployment's own annotations is ever accepted as the tag.
const VERSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SKEW_MS = 120000;
const parseJson = text => { try { return JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (e) { return undefined; } };
const when = v => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v)) ? Date.parse(v) : NaN;

function deploymentRead(text, sinceIso){
  const list = parseJson(text);
  if (list === undefined) return { ok: false, reason: 'the deployments answer is not JSON' };
  if (!Array.isArray(list) || !list.length) return { ok: false, reason: 'the deployments answer lists no deployment' };
  const rows = [];
  for (const d of list){
    if (!d || typeof d !== 'object' || Array.isArray(d)) return { ok: false, reason: 'the deployments answer holds an entry that is not a deployment' };
    const t = when(d.created_on);
    if (!Number.isFinite(t)) return { ok: false, reason: 'a deployment in the answer has no readable time, so the newest one cannot be told' };
    rows.push({ d, t });
  }
  rows.sort((a, b) => b.t - a.t);
  if (rows.length > 1 && rows[0].t === rows[1].t) return { ok: false, reason: 'the two newest deployments have the same time, so the newest one is ambiguous' };
  const { d: newest, t } = rows[0];
  if (!Array.isArray(newest.versions) || newest.versions.length !== 1) return { ok: false, reason: 'the newest deployment does not send all traffic to exactly one version (' + (Array.isArray(newest.versions) ? newest.versions.length : 'none') + ' listed)' };
  const v = newest.versions[0];
  if (!v || typeof v !== 'object' || v.percentage !== 100) return { ok: false, reason: 'the newest deployment does not send 100 percent of traffic to its one version' };
  if (typeof v.version_id !== 'string' || !VERSION_ID.test(v.version_id)) return { ok: false, reason: 'the newest deployment lists a version id that is not a Worker version id' };
  if (sinceIso){
    const since = Date.parse(sinceIso);
    if (!Number.isFinite(since)) return { ok: false, reason: 'bad --since value' };
    if (t < since - SKEW_MS) return { ok: false, reason: 'the newest deployment is older than this run, so it is not the one this run made' };
  }
  const name = r => !r ? '' : typeof r.d.id === 'string' && /^[\w-]{1,100}$/.test(r.d.id) ? r.d.id : '?', before = rows[1];   // '': there is none, '?': it has no usable id
  return { ok: true, versionId: v.version_id.toLowerCase(), createdOn: new Date(t).toISOString(), deploymentId: name(rows[0]), previousId: name(before) };
}

function versionRead(text, versionId, build, sinceIso, deploymentIso){
  if (typeof versionId !== 'string' || !VERSION_ID.test(versionId)) return { ok: false, reason: 'bad version id' };
  const v = parseJson(text);
  if (v === undefined) return { ok: false, reason: 'the version answer is not JSON' };
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, reason: 'the version answer is not one version' };
  if (typeof v.id !== 'string' || v.id.toLowerCase() !== versionId.toLowerCase()) return { ok: false, reason: 'the version answer is for a different version than the one deployed' };
  const ann = v.annotations;
  if (!ann || typeof ann !== 'object' || Array.isArray(ann) || typeof ann['workers/tag'] !== 'string') return { ok: false, reason: 'the deployed version shows no tag, so it cannot be matched to this build' };
  if (ann['workers/tag'] !== build) return { ok: false, reason: 'the deployed version carries tag "' + ann['workers/tag'].slice(0, 60) + '", not "' + build + '"' };
  const t = when(v.metadata && v.metadata.created_on);
  if (!Number.isFinite(t)) return { ok: false, reason: 'the deployed version has no readable creation time' };
  if (deploymentIso){
    const dt = Date.parse(deploymentIso);
    if (!Number.isFinite(dt)) return { ok: false, reason: 'bad deployment time' };
    if (t > dt + SKEW_MS) return { ok: false, reason: 'the deployed version was created after the deployment that uses it, which is inconsistent' };
  }
  if (sinceIso){
    const since = Date.parse(sinceIso);
    if (!Number.isFinite(since)) return { ok: false, reason: 'bad --since value' };
    if (t < since - SKEW_MS) return { ok: false, reason: 'the deployed version is older than this run, so it is not the one this run uploaded' };
  }
  return { ok: true };
}

// ---- production only: the settings a Worker version really carries. `versions view <id> --json` lists them under
// resources.bindings: variables with their text, secrets by name only. ----
function settingsOf(text, id){
  const v = parseJson(text);
  if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.id !== 'string' || typeof id !== 'string' || !VERSION_ID.test(id) || v.id.toLowerCase() !== id.toLowerCase()) return null;
  const b = v.resources && v.resources.bindings;
  if (!Array.isArray(b) || !b.length || b.some(x => !x || typeof x !== 'object' || typeof x.name !== 'string' || typeof x.type !== 'string')) return null;
  const db = b.filter(x => x.type === 'd1').map(x => [x.name, x.database_id || x.id || '']).sort();
  if (!db.length || db.some(x => typeof x[1] !== 'string' || !x[1])) return null;   // which database it uses must be readable
  const tag = v.annotations && v.annotations['workers/tag'];
  return { tag: typeof tag === 'string' ? tag.slice(0, 60) : '', text: n => { const m = b.filter(x => x.name === n); return m.length === 1 && m[0].type === 'plain_text' ? m[0].text : undefined; },
    names: b.filter(x => x.type !== 'plain_text').map(x => x.type + ' ' + x.name).sort(), db: JSON.stringify(db) };
}
// The one-time admin enrollment code exists only for minutes (docs/production-setup.md). The site never needs it, and going back to a
// version that still holds one would bring an old code back to life.
const TEMPORARY = 'secret_text ADMIN_WA_ENROLL_CODE';
// Which versions received all traffic here before, newest first, without the live one. For a rollback: nothing else is a way back.
function history(text){
  const d = deploymentRead(text); if (!d.ok) return d;
  const rows = parseJson(text).slice().sort((a, b) => when(b.created_on) - when(a.created_on)), earlier = [];
  for (const r of rows) for (const v of Array.isArray(r.versions) ? r.versions : []) if (v && v.percentage === 100 && VERSION_ID.test(v.version_id || '')){ const id = v.version_id.toLowerCase(); if (id !== d.versionId && !earlier.includes(id)) earlier.push(id); }
  return { ok: true, live: d.versionId, earlier };
}
// In-game writes are off in what is DEPLOYED, not only in wrangler.toml. With the live version given, also: may this one replace
// it? A version keeps the secrets it was made with, so an early one can lack secrets the site needs now. `accepted` holds names the
// owner knowingly does without (a release that added a secret the older build never used).
// Staging (env 'staging') has writes on by decision, so there the setting is only reported.
// writes: what the LIVE reading of production expects, 'off' unless a release with writes on was authorized ('on'). A version that
// is looked at as a way back (liveId given) must always have them off: a rollback never turns in-game writes on.
function productionVersion(text, id, liveText, liveId, accepted, env = 'production', writes = 'off'){
  const s = settingsOf(text, id);
  if (!s) return { ok: false, reason: 'the settings of version ' + String(id).slice(0, 40) + ' could not be read' };
  if (s.text('ENVIRONMENT') !== env) return { ok: false, reason: 'version ' + id + ' is not a ' + env + ' version (ENVIRONMENT)' };
  if (writes !== 'off' && writes !== 'on') return { ok: false, reason: 'the expected writes setting is neither "on" nor "off"' };
  const want = liveId === undefined ? writes : 'off';
  if (env === 'production' && s.text('WRITES_ENABLED') !== (want === 'on' ? 'true' : 'false')) return { ok: false, reason: 'version ' + id + ' does not have in-game writes ' + want + ' (WRITES_ENABLED is not "' + (want === 'on' ? 'true' : 'false') + '")' };
  if (liveId === undefined) return { ok: true, tag: s.tag };
  const l = settingsOf(liveText, liveId);
  if (!l) return { ok: false, reason: 'the settings of the live version could not be read, so the two cannot be compared' };
  if (s.db !== l.db) return { ok: false, reason: 'version ' + id + ' uses a different database than the live version' };
  if (!s.text('APP_ORIGIN') || s.text('APP_ORIGIN') !== l.text('APP_ORIGIN')) return { ok: false, reason: 'version ' + id + ' is made for a different address than the live version (APP_ORIGIN)' };
  if (s.names.includes(TEMPORARY) && !l.names.includes(TEMPORARY)) return { ok: false, reason: 'version ' + id + ' still holds a one-time admin enrollment code (ADMIN_WA_ENROLL_CODE). Going back would make that old code valid again' };
  const lacks = l.names.filter(n => n !== TEMPORARY && !s.names.includes(n)), known = new Set(accepted || []), missing = lacks.filter(n => !known.has(n.split(' ')[1]));
  if (missing.length) return { ok: false, reason: 'version ' + id + ' lacks what the live version has: ' + missing.join(', ') + '. If the older build is known not to need it, name it: -AcceptMissing ' + lacks.map(n => n.split(' ')[1]).join(',') };
  return { ok: true, tag: s.tag, accepted: lacks, extra: s.names.filter(n => !l.names.includes(n)), writes: String(s.text('WRITES_ENABLED')).slice(0, 20), liveWrites: String(l.text('WRITES_ENABLED')).slice(0, 20) };
}

/* What a production deployment of this configuration would set for in-game writes: 'off' or 'on'. Read with the pinned
   wrangler's own reader, the one the deployment uses, so that nothing in the file (quoted keys, strings, comments, other
   tables) can read one way here and another way there. The file's own text must say the same, once. Anything else is refused. */
function configuredWrites(root, config){
  const app = path.join(root, APP), file = config || path.join(app, 'wrangler.toml');
  let v;
  try {
    const w = require(require.resolve('wrangler', { paths: [app] }));
    v = (w.unstable_readConfig({ config: file, env: 'production' }, { hideWarnings: true }).vars || {}).WRITES_ENABLED;
  } catch { return { ok: false, reason: 'wrangler could not read the configuration, so what it would deploy is not known' }; }
  if (v !== 'false' && v !== 'true') return { ok: false, reason: '[env.production.vars].WRITES_ENABLED is not the literal string "false" or "true"' };
  const text = fs.readFileSync(file, 'utf8').replace(/\r/g, ''), lines = text.split('\n');
  const at = lines.indexOf('[env.production.vars]'), rest = at < 0 ? [] : lines.slice(at + 1), end = rest.findIndex(l => /^\s*\[/.test(l));
  const said = rest.slice(0, end < 0 ? rest.length : end).map(l => /^[ \t]*WRITES_ENABLED[ \t]*=[ \t]*"([^"]*)"[ \t]*(#.*)?$/.exec(l)).filter(Boolean);
  if (said.length !== 1 || said[0][1] !== v) return { ok: false, reason: 'the [env.production.vars] table of wrangler.toml does not say WRITES_ENABLED = "' + v + '" plainly and once, which is what wrangler would deploy' };
  return { ok: true, writes: v === 'true' ? 'on' : 'off' };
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
    else if (cmd === 'env'){ if (!val('root')) { console.error('usage: env --root <repo>'); process.exit(2); } const r = envCheck(process.env); strayFiles(val('root')); say(r); }
    else if (cmd === 'writes'){ if (!val('root')) { console.error('usage: writes --root <repo> [--config <wrangler.toml>]'); process.exit(2); } const r = configuredWrites(val('root'), val('config')); if (!r.ok) { console.error(r.reason); process.exit(1); } say(r); }
    else if (cmd === 'main'){ if (!val('root') || !val('commit')) { console.error('usage: main --root <repo> --commit <full commit>'); process.exit(2); } say(onMain(val('root'), val('commit'))); }
    else if (cmd === 'stage'){ if (!val('from') || !val('to')) { console.error('usage: stage --from <outdir> --to <dir>'); process.exit(2); } say(stage(val('from'), val('to'))); }
    else if (cmd === 'artifact'){ if (!val('dir')) { console.error('usage: artifact --dir <dir>'); process.exit(2); } say(artifact(val('dir'))); }
    else if (cmd === 'wrangler-manifest'){ if (!val('root')) { console.error('usage: wrangler-manifest --root <repo>'); process.exit(2); }
      const v = JSON.parse(fs.readFileSync(path.join(val('root'), APP, 'node_modules', 'wrangler', 'package.json'), 'utf8')).version, m = installedIntegrity(val('root'));
      console.log(JSON.stringify({ version: v, sha256: m.sha256, files: m.files }, null, 2)); }
    else if (cmd === 'bundle'){ if (!val('dir')) { console.error('usage: bundle --dir <dir>'); process.exit(2); } say(bundle(val('dir'))); }
    else if (cmd === 'deployment'){
      if (!val('file')) { console.error('usage: deployment --file <json> [--since <iso>]'); process.exit(2); }
      const r = deploymentRead(fs.readFileSync(val('file'), 'utf8'), val('since'));
      if (!r.ok) { console.error(r.reason); process.exit(1); }
      say(r);
    } else if (cmd === 'version'){
      if (!val('file') || !val('id') || !val('build')) { console.error('usage: version --file <json> --id <version id> --build <id> [--since <iso>] [--deployment <iso>]'); process.exit(2); }
      const r = versionRead(fs.readFileSync(val('file'), 'utf8'), val('id'), val('build'), val('since'), val('deployment'));
      if (!r.ok) { console.error(r.reason); process.exit(1); }
      say(r);
    } else if (cmd === 'history'){
      if (!val('file')) { console.error('usage: history --file <json>'); process.exit(2); }
      const r = history(fs.readFileSync(val('file'), 'utf8'));
      if (!r.ok) { console.error(r.reason); process.exit(1); }
      say(r);
    } else if (cmd === 'production-version' || cmd === 'staging-version'){
      if (!val('file') || !val('id') || (cmd === 'staging-version' && !val('live-file'))) { console.error('usage: ' + cmd + ' --file <json> --id <version id> [--live-file <json> --live-id <version id> [--accept-missing <NAME,NAME>]]'); process.exit(2); }
      const live = val('live-file') || val('live-id') ? [fs.readFileSync(val('live-file') || '', 'utf8'), val('live-id') || ''] : [];
      const r = productionVersion(fs.readFileSync(val('file'), 'utf8'), val('id'), live[0], live[1], live.length && val('accept-missing') ? val('accept-missing').split(',') : [], cmd.split('-')[0], args.includes('--writes') ? String(val('writes')) : 'off');
      if (!r.ok) { console.error(r.reason); process.exit(1); }
      say(r);
    } else { console.error('usage: deploy-guard.js plan|id|pin|env|main|key|digest|bundle|stage|artifact|wrangler-manifest|deployment|version|history|production-version|staging-version'); process.exit(2); }
  } catch (e) { console.error(e.message); process.exit(1); }
}
if (require.main === module) main();
module.exports = { plan, pin, envCheck, loginMoved, onMain, history, keyKind, digest, bundle, stage, artifact, installedIntegrity, deploymentRead, versionRead, productionVersion, configuredWrites, INTEGRITY };
