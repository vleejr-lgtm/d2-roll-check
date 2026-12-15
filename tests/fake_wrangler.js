#!/usr/bin/env node
/* 05M M16 test double. Stands in for the pinned wrangler inside a throwaway fixture repository only
   (tests/deploy_staging_fixture.js copies it to <fixture>/worker/app/node_modules/wrangler/bin/wrangler.js).
   It never touches a network, a Cloudflare account or any credential: it writes a tiny "bundle", keeps a list of
   fake deployments in FAKE_WR_STATE and logs every call. FAKE_WR_MODE is a comma list that makes it misbehave on
   purpose, one failure per test. */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');
const args = process.argv.slice(2);
const mode = new Set((process.env.FAKE_WR_MODE || '').split(',').filter(Boolean));
const state = process.env.FAKE_WR_STATE;
if (!state) { console.error('fake wrangler: FAKE_WR_STATE is not set'); process.exit(99); }
fs.mkdirSync(state, { recursive: true });
fs.appendFileSync(path.join(state, 'log.jsonl'), JSON.stringify({ args, cwd: process.cwd() }) + '\n');
const depFile = path.join(state, 'deployments.json');
const readDeps = () => fs.existsSync(depFile) ? JSON.parse(fs.readFileSync(depFile, 'utf8')) : [];
const val = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

if (args[0] === 'deploy'){
  const dry = args.includes('--dry-run');
  const define = val('--define') || '';
  const m = /^D2CC_BUILD:'([^']*)'$/.exec(define);
  const outdir = val('--outdir');
  const counter = path.join(state, dry ? 'dry.count' : 'real.count');
  const n = (fs.existsSync(counter) ? +fs.readFileSync(counter, 'utf8') : 0) + 1;
  fs.writeFileSync(counter, String(n));
  if (dry && mode.has('dryfail')) { console.error('fake wrangler: the dry run failed on purpose'); process.exit(1); }
  if (dry && n === 1 && mode.has('mutate-on-dry1')) fs.appendFileSync(path.join(process.cwd(), '.site', 'core.js'), '\n// changed during the first dry run\n');
  if (dry && n === 2 && mode.has('mutate-on-dry2')) fs.appendFileSync(path.join(process.cwd(), '.site', 'core.js'), '\n// changed during the second dry run\n');
  let id = m ? m[1] : null;
  if (mode.has('wrongstamp')) id = 'deadbeef';
  let text;
  if (!m || mode.has('nodefine') || (!dry && mode.has('real-nodefine'))) text = "const build = typeof D2CC_BUILD === 'string' ? D2CC_BUILD : null;\nexport default { build };\n";
  else text = 'const build = "' + id + '";\nexport default { build };\n';
  if (dry && n === 2 && mode.has('second-differs')) text += '// a different bundle on the second dry run\n';
  if (!dry && mode.has('real-differs')) text += '// the uploaded bundle is not the verified one\n';
  if (outdir){ fs.mkdirSync(outdir, { recursive: true }); fs.writeFileSync(path.join(outdir, 'index.js'), text); }
  if (dry){ console.log('--dry-run: exiting now.'); process.exit(0); }
  if (mode.has('undeletable') && outdir){
    const locked = path.join(outdir, 'locked');
    fs.mkdirSync(locked); fs.writeFileSync(path.join(locked, 'f.txt'), 'x');
    fs.writeFileSync(path.join(state, 'locked.path'), locked);
    if (process.platform === 'win32') cp.execFileSync('icacls', [locked, '/deny', '*S-1-1-0:(OI)(CI)(DE,DC)'], { stdio: 'ignore' });
    else fs.chmodSync(locked, 0o555);
  }
  if (mode.has('hang')) { setTimeout(() => process.exit(0), 120000); return; }
  const record = () => { const d = readDeps(); d.push({ id: 'dep-' + (d.length + 1), created_on: new Date().toISOString(), annotations: { 'workers/tag': mode.has('rb-mismatch') ? 'other' : id } }); fs.writeFileSync(depFile, JSON.stringify(d)); };
  if (mode.has('deployfail')) { console.error('fake wrangler: the upload failed on purpose'); process.exit(1); }
  if (mode.has('deploy-then-fail')) { record(); console.error('fake wrangler: failed after uploading, on purpose'); process.exit(1); }
  record();
  console.log('Uploaded fake worker. Deployed.');
  process.exit(0);
}
if (args[0] === 'deployments' && args[1] === 'list'){
  if (mode.has('rb-fail')) { console.error('fake wrangler: not logged in'); process.exit(1); }
  let d = readDeps();
  if (mode.has('rb-notag')) d = d.map(x => ({ id: x.id, created_on: x.created_on }));
  if (mode.has('rb-stale')) d = d.map(x => Object.assign({}, x, { created_on: '2020-01-01T00:00:00.000Z' }));
  console.log(JSON.stringify(d));
  process.exit(0);
}
console.error('fake wrangler: unexpected command: ' + args.join(' '));
process.exit(98);
