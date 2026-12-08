#!/usr/bin/env node
/* Accidentally committed secrets: scans every tracked file (git ls-files) for the shapes of the secrets this project
   uses. Runs on every pull request (tests.yml) and in the daily integrity check (ops-monitor.yml).
   Prints file and kind only, never the matched value. Exit code 1 when something is found.
   Fails closed (05M M03-M05): enumeration failure, and any unreadable tracked file that isn't one of the two
   documented exclusions below (an excluded binary extension, or a file over the size limit), are reported and
   fail the scan, instead of being silently skipped as if nothing was wrong.
   CLI: node tools/ops/secretscan.js [repo dir] */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');
const RULES = [
  ['Discord webhook URL', /https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/\d{5,}\/[A-Za-z0-9_-]{20,}/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/],
  ['Bungie API key in code', /(?:apiKey|X-API-Key|BUNGIE_API_KEY)['"]?\s*[:=]\s*['"][0-9a-f]{32}['"]/i],
  ['OAuth client secret', /client_secret['"]?\s*[:=]\s*['"][A-Za-z0-9._-]{20,}['"]/i],
  ['Cloudflare API token', /\bCLOUDFLARE_API_TOKEN\s*[:=]\s*['"]?[A-Za-z0-9_-]{35,}/],
  ['Bungie access token', /\b(?:access_token|refresh_token)['"]?\s*[:=]\s*['"]C[A-Za-z0-9+/=]{60,}['"]/]
];
// files that must never be committed at all
const NEVER = [/^config\.js$/, /(^|\/)\.env(\.|$)/, /\.pem$/, /(^|\/)\.dev\.vars$/];
// documented, intentional exclusions: a binary extension we don't scan, and (below) a size ceiling
const SKIP = /\.(png|jpe?g|webp|gif|ico|woff2?|pdf|zip)$/i;
const MAX_SIZE = 8 << 20;

// Enumerates tracked files. Throws on failure (bad repo, git missing, etc.) instead of returning an empty
// list, so a caller can never mistake "git failed" for "there is nothing to scan".
function files(root){
  return cp.execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\0').filter(Boolean);
}

function scan(root){
  const findings = [];
  const unreadable = [];
  let list;
  try { list = files(root); }
  catch (e) { return { findings, unreadable, files: 0, enumerationFailed: true, error: String((e && e.message) || e) }; }
  for (const f of list){
    if (NEVER.some(r => r.test(f))) { findings.push({ file: f, kind: 'file that must not be committed' }); continue; }
    if (SKIP.test(f)) continue; // documented binary exclusion
    let st;
    try { st = fs.statSync(path.join(root, f)); }
    catch (e) { unreadable.push({ file: f, reason: 'stat failed: ' + (e && e.code || 'unknown') }); continue; }
    if (st.size > MAX_SIZE) continue; // documented size exclusion
    let t;
    try { t = fs.readFileSync(path.join(root, f), 'utf8'); }
    catch (e) { unreadable.push({ file: f, reason: 'read failed: ' + (e && e.code || 'unknown') }); continue; }
    for (const [kind, re] of RULES) if (re.test(t)) findings.push({ file: f, kind });
  }
  return { findings, unreadable, files: list.length, enumerationFailed: false };
}

if (require.main === module){
  const root = process.argv[2] || path.join(__dirname, '..', '..');
  const r = scan(root);
  if (r.enumerationFailed){
    console.log('::error::secret scan could not enumerate tracked files (' + r.error + '); treated as a failed scan, not a clean one');
    process.exit(1);
  }
  for (const x of r.findings) console.log('::error file=' + x.file + '::possible ' + x.kind + ' (value not shown)');
  for (const x of r.unreadable) console.log('::error file=' + x.file + '::could not be read for scanning (' + x.reason + '); coverage is incomplete, treated as a failure');
  console.log('secret scan: ' + r.files + ' tracked files, ' + r.findings.length + ' finding' + (r.findings.length === 1 ? '' : 's') +
    (r.unreadable.length ? ', ' + r.unreadable.length + ' unreadable' : ''));
  process.exit((r.findings.length || r.unreadable.length) ? 1 : 0);
}
module.exports = { scan, files, RULES, NEVER, SKIP, MAX_SIZE };
