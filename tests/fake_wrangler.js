#!/usr/bin/env node
/* 05M M16 test double. Stands in for the pinned wrangler inside a throwaway fixture repository only
   (tests/deploy_staging_fixture.js copies it to <fixture>/worker/app/node_modules/wrangler/bin/wrangler.js).
   It never touches a network, a Cloudflare account or any credential: it writes a tiny "bundle", keeps a list of
   fake deployments in FAKE_WR_STATE and logs every call. FAKE_WR_MODE is a comma list that makes it misbehave on
   purpose, one failure per test. */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process'), crypto = require('crypto');
const args = process.argv.slice(2);
const state = process.env.FAKE_WR_STATE;
// "name@after" only starts once a real deploy was called (what goes wrong before an upload is another matter)
const uploaded = !!state && fs.existsSync(path.join(state, 'real.count'));
const mode = new Set((process.env.FAKE_WR_MODE || '').split(',').filter(m => m && (!m.endsWith('@after') || uploaded)).map(m => m.replace('@after', '')));
if (!state) { console.error('fake wrangler: FAKE_WR_STATE is not set'); process.exit(99); }
fs.mkdirSync(state, { recursive: true });
// like the real one: a first program that only starts a second one with the same arguments and waits for it. The second does the work.
// detached: it does not end by itself with the first one, so a test sees whether the whole tree was really stopped
if (mode.has('tree') && args[0] === 'deploy' && !args.includes('--dry-run') && !process.env.FAKE_WR_CHILD){
  const c = cp.spawn(process.execPath, [__filename, ...args], { stdio: 'inherit', detached: true, windowsHide: true, env: Object.assign({}, process.env, { FAKE_WR_CHILD: '1' }) });
  fs.writeFileSync(path.join(state, 'pids.json'), JSON.stringify([process.pid, c.pid]));
  c.on('exit', x => process.exit(x === null ? 1 : x)); return;
}
fs.appendFileSync(path.join(state, 'log.jsonl'), JSON.stringify({ args, cwd: process.cwd() }) + '\n');
const depFile = path.join(state, 'deployments.json');
const verFile = path.join(state, 'versions.json');
const readVers = () => fs.existsSync(verFile) ? JSON.parse(fs.readFileSync(verFile, 'utf8')) : [];
const readDeps = () => fs.existsSync(depFile) ? JSON.parse(fs.readFileSync(depFile, 'utf8')) : [];
const val = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

if (args[0] === 'deploy'){
  const dry = args.includes('--dry-run'), noBundle = args.includes('--no-bundle');
  const define = val('--define') || '';
  const m = /^D2CC_BUILD:'([^']*)'$/.exec(define);
  const outdir = val('--outdir');
  const kind = dry ? (noBundle ? 'dryU' : 'dryC') : 'real';   // compile dry run | dry run of the upload command | the real deploy
  const counter = path.join(state, kind + '.count');
  const n = (fs.existsSync(counter) ? +fs.readFileSync(counter, 'utf8') : 0) + 1;
  fs.writeFileSync(counter, String(n));
  if (dry && !noBundle && mode.has('dryfail')) { console.error('fake wrangler: the dry run failed on purpose'); process.exit(1); }
  if (dry && noBundle && mode.has('dryufail')) { console.error('fake wrangler: the upload dry run failed on purpose'); process.exit(1); }
  if (kind === 'dryC' && n === 1 && mode.has('mutate-on-dry1')) fs.appendFileSync(path.join(process.cwd(), '.site', 'core.js'), '\n// changed during the first dry run\n');
  if (kind === 'dryC' && n === 2 && mode.has('mutate-on-dry2')) fs.appendFileSync(path.join(process.cwd(), '.site', 'core.js'), '\n// changed during the second compile\n');
  if (kind === 'dryU' && n === 2 && mode.has('mutate-on-dryu2')) fs.appendFileSync(path.join(process.cwd(), '.site', 'core.js'), '\n// changed during the last upload dry run\n');
  const wrote = (text) => { if (outdir){ fs.mkdirSync(outdir, { recursive: true }); fs.writeFileSync(path.join(outdir, 'index.js'), text); } };
  let text;
  if (noBundle){
    // what the real wrangler does with --no-bundle: needs the configuration, then reads the given file as the Worker
    if (!args.includes('--config')) { console.error('fake wrangler: A compatibility_date is required when uploading a Worker'); process.exit(1); }
    const file = args[1];
    if (!file || file.startsWith('--') || !fs.existsSync(file)) { console.error('fake wrangler: no Worker file at ' + file); process.exit(1); }
    if (args.includes('--define')) { console.error('fake wrangler: --define is meaningless with --no-bundle'); process.exit(1); }
    if (kind === 'dryU' && n === 1 && mode.has('extra-in-art')) fs.writeFileSync(path.join(path.dirname(file), 'extra.js'), 'export const x = 1;\n');
    if (kind === 'dryU' && n === 2 && mode.has('tamper-art-dryu2')) fs.appendFileSync(file, '\n// tampered before the upload\n');
    text = fs.readFileSync(file, 'utf8');
    if (kind === 'dryU' && n === 2 && mode.has('tamper-art-late')) fs.appendFileSync(file, '\n// changed right after wrangler read it\n');
    if (kind === 'dryU' && n === 1 && mode.has('upload-dry-differs')) text += '// the upload command would send something else\n';
    if (kind === 'real' && mode.has('real-differs')) text += '// the uploaded bundle is not the verified one\n';
    if (kind === 'real' && mode.has('real-nodefine')) text = "const build = typeof D2CC_BUILD === 'string' ? D2CC_BUILD : null;\nexport default { build };\n";
    if (kind === 'real' && mode.has('tamper-art-real')) fs.appendFileSync(file, '\n// changed while the upload ran\n');
  } else {
    let id = m ? m[1] : null;
    if (mode.has('wrongstamp')) id = 'deadbeef';
    if (!m || mode.has('nodefine')) text = "const build = typeof D2CC_BUILD === 'string' ? D2CC_BUILD : null;\nexport default { build };\n";
    else text = 'const build = "' + id + '";\nexport default { build };\n';
    if (kind === 'dryC' && n === 2 && mode.has('second-differs')) text += '// a different bundle on the second compile\n';
  }
  const tag = val('--tag');
  // Shapes copied from real wrangler 4.171.0 answers (sanitized): the deployment has versions[] and no build tag, the version has the tag.
  const record = () => {
    const d = readDeps(), vs = readVers(), vid = crypto.randomUUID(), now = Math.max(Date.now(), ...d.map(x => Date.parse(x.created_on) + 1));   // two in the same millisecond only where a test wants that (rb-tie)
    // resources.bindings as real wrangler 4.173.1 lists them (Dec 23 2026): variables with text, secrets by name only
    const envName = val('--env') || 'staging', sf = path.join(state, 'secrets.json'), secrets = fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, 'utf8')) : [];
    const resources = { bindings: [{ type: 'plain_text', name: 'ENVIRONMENT', text: envName }, { type: 'plain_text', name: 'WRITES_ENABLED', text: mode.has('live-writes-on') ? 'true' : 'false' },
      { type: 'plain_text', name: 'APP_ORIGIN', text: 'https://fx-' + envName + '.example.workers.dev' }, { type: 'd1', name: 'DB', id: 'db-' + envName, database_id: 'db-' + envName }, { type: 'assets', name: 'ASSETS' }, ...secrets.map(name => ({ type: 'secret_text', name }))] };
    vs.push({ id: vid, resources, annotations: Object.assign({}, mode.has('rb-notag') ? {} : { 'workers/tag': mode.has('rb-mismatch') ? 'other' : tag }, { 'workers/triggered_by': 'version_upload' }), metadata: { created_on: new Date(now - 700).toISOString().replace('Z', '72Z'), source: 'wrangler', has_preview: true } });
    d.push({ id: crypto.randomUUID(), source: 'wrangler', strategy: 'percentage', annotations: Object.assign({ 'workers/triggered_by': 'deployment' }, mode.has('dep-tag-only') ? { 'workers/tag': tag } : {}), versions: [{ version_id: vid, percentage: 100 }], created_on: new Date(now).toISOString().replace('Z', '093Z') });
    fs.writeFileSync(depFile, JSON.stringify(d)); fs.writeFileSync(verFile, JSON.stringify(vs));
    return vid;
  };
  wrote(text);
  if (kind === 'dryU' && n === 2 && mode.has('foreign-before-last-look')) record();   // somebody else deploys while this run still checks
  if (dry){ console.log('--dry-run: exiting now.'); process.exit(0); }
  if (mode.has('undeletable') && outdir){
    const locked = path.join(outdir, 'locked');
    fs.mkdirSync(locked); fs.writeFileSync(path.join(locked, 'f.txt'), 'x');
    fs.writeFileSync(path.join(state, 'locked.path'), locked);
    if (process.platform === 'win32') cp.execFileSync('icacls', [locked, '/deny', '*S-1-1-0:(OI)(CI)(DE,DC)'], { stdio: 'ignore' });
    else fs.chmodSync(locked, 0o555);
  }
  if (mode.has('hang')) { setTimeout(() => process.exit(0), 120000); return; }
  // what real wrangler 4.173.1 adds to WRANGLER_OUTPUT_FILE_PATH, only once the deploy has succeeded
  const report = id => { const f = process.env.WRANGLER_OUTPUT_FILE_PATH; if (f && !mode.has('no-report')) fs.appendFileSync(f, JSON.stringify({ type: 'wrangler-session', version: 1, wrangler_version: '9.9.9', command_line_args: args }) + '\n' + JSON.stringify({ type: 'deploy', version: 1, worker_name: 'fx', worker_tag: 't', version_id: id, targets: [], wrangler_environment: val('--env') }) + '\n'); };
  if (mode.has('hang-uploaded')) { record(); setTimeout(() => process.exit(0), 120000); return; }
  if (mode.has('deployfail')) { console.error('fake wrangler: the upload failed on purpose'); process.exit(1); }
  if (mode.has('deploy-then-fail')) { record(); console.error('fake wrangler: failed after uploading, on purpose'); process.exit(1); }
  if (mode.has('foreign-before')) record();   // somebody else deploys in the last seconds
  report(record());
  if (mode.has('foreign-after')) record();
  console.log('Uploaded fake worker. Deployed.');
  process.exit(0);
}
if (args[0] === 'deployments' && args[1] === 'list'){
  if (mode.has('rb-fail')) { console.error('fake wrangler: not logged in'); process.exit(1); }
  // reproduces the EXACT real Cloudflare answer observed against a genuinely fresh account during
  // preflight (Dec 21 2026): a Workers script that has never been deployed has no deployments to list at
  // all -- it 404s with this specific wording and code, it does not return an empty array.
  if (mode.has('rb-neverdeployed') || (mode.has('never-until-first') && !readDeps().length)) { console.error('X [ERROR] A request to the Cloudflare API\n(/accounts/fake-account/workers/scripts/fake-script/deployments) failed.\nThis Worker does not exist on your account. [code: 10007]'); process.exit(1); }
  // negative control: a DIFFERENT Cloudflare error code, worded similarly, must NOT be read as "first
  // deployment known" -- only the exact 10007 signal above may be.
  if (mode.has('rb-othercode')) { console.error('X [ERROR] A request to the Cloudflare API\n(/accounts/fake-account/workers/scripts/fake-script/deployments) failed.\nAuthentication error. [code: 10000]'); process.exit(1); }
  let d = readDeps();
  if (mode.has('rb-stale')) d = d.map(x => Object.assign({}, x, { created_on: '2020-01-01T00:00:00.000Z' }));
  if (mode.has('rb-split')) d = d.map(x => Object.assign({}, x, { versions: [{ version_id: x.versions[0].version_id, percentage: 50 }, { version_id: crypto.randomUUID(), percentage: 50 }] }));
  if (mode.has('rb-badpct')) d = d.map(x => Object.assign({}, x, { versions: [{ version_id: x.versions[0].version_id, percentage: 99 }] }));
  if (mode.has('rb-badid')) d = d.map(x => Object.assign({}, x, { versions: [{ version_id: '--help', percentage: 100 }] }));
  if (mode.has('rb-novers')) d = d.map(x => { const y = Object.assign({}, x); delete y.versions; return y; });
  if (mode.has('rb-notime')) d = d.map(x => { const y = Object.assign({}, x); delete y.created_on; return y; });
  if (mode.has('rb-tie')) d = d.concat(d.map(x => Object.assign({}, x, { id: crypto.randomUUID(), versions: [{ version_id: crypto.randomUUID(), percentage: 100 }] })));
  if (mode.has('rb-notjson')) { console.log('not json at all'); process.exit(0); }
  console.log(JSON.stringify(d));
  process.exit(0);
}
if (args[0] === 'versions' && args[1] === 'view'){
  if (mode.has('rbv-fail')) { console.error('fake wrangler: version lookup failed'); process.exit(1); }
  if (mode.has('rbv-hang')) { setTimeout(() => process.exit(0), 120000); return; }
  const id = args[2];
  let v = readVers().find(x => x.id === id);
  if (!v) { console.error('fake wrangler: no such version'); process.exit(1); }
  if (mode.has('rbv-otherid')) v = Object.assign({}, v, { id: crypto.randomUUID() });
  if (mode.has('rbv-othertag')) v = Object.assign({}, v, { annotations: Object.assign({}, v.annotations, { 'workers/tag': 'other' }) });
  if (mode.has('rbv-stale')) v = Object.assign({}, v, { metadata: Object.assign({}, v.metadata, { created_on: '2020-01-01T00:00:00.000Z' }) });
  if (mode.has('rbv-future')) v = Object.assign({}, v, { metadata: Object.assign({}, v.metadata, { created_on: new Date(Date.now() + 3600000).toISOString() }) });
  if (mode.has('rbv-notime')) v = Object.assign({}, v, { metadata: {} });
  if (mode.has('rbv-notjson')) { console.log('not json'); process.exit(0); }
  if (mode.has('rbv-array')) v = [v];
  console.log(JSON.stringify(v));
  process.exit(0);
}
console.error('fake wrangler: unexpected command: ' + args.join(' '));
process.exit(98);
