#!/usr/bin/env node
/* Accidentally committed secrets: scans every tracked file (git ls-files) for the shapes of the secrets this project
   uses. Runs on every pull request (tests.yml) and in the daily integrity check (ops-monitor.yml).
   Prints file and kind only, never the matched value. Exit code 1 when something is found.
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
const SKIP = /\.(png|jpe?g|webp|gif|ico|woff2?|pdf|zip)$/i;
function files(root){
  try { return cp.execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\0').filter(Boolean); }
  catch { return []; }
}
function scan(root){
  const findings = [];
  for (const f of files(root)){
    if (NEVER.some(r => r.test(f))) { findings.push({ file: f, kind: 'file that must not be committed' }); continue; }
    if (SKIP.test(f)) continue;
    let t; try { const st = fs.statSync(path.join(root, f)); if (st.size > 8 << 20) continue; t = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    for (const [kind, re] of RULES) if (re.test(t)) findings.push({ file: f, kind });
  }
  return { findings, files: files(root).length };
}
if (require.main === module){
  const root = process.argv[2] || path.join(__dirname, '..', '..');
  const r = scan(root);
  for (const x of r.findings) console.log('::error file=' + x.file + '::possible ' + x.kind + ' (value not shown)');
  console.log('secret scan: ' + r.files + ' tracked files, ' + r.findings.length + ' finding' + (r.findings.length === 1 ? '' : 's'));
  process.exit(r.findings.length ? 1 : 0);
}
module.exports = { scan, RULES };
