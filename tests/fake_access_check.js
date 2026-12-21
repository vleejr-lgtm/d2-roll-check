#!/usr/bin/env node
/* Test double for tools/deploy/verify-production-access.js, used only inside deploy_production_fixture.js's
   throwaway repo (copied over the real file there, never touching the real one). The real script's own
   logic is independently covered by tests/verify_production_access_tests.js; this double only needs to
   mimic its EXIT CODE contract (0 = Access confirmed protected, 1 = not confirmed) so
   deploy-production.ps1's own branching on that result can be tested without a real network call.
   Controlled by FAKE_ACCESS_MODE: "ok" (default) or "fail". Logs every invocation (host checked) to
   FAKE_ACCESS_STATE/log.jsonl, the same way fake_wrangler.js logs to FAKE_WR_STATE, so a test can assert
   it was actually called with the expected host. */
'use strict';
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2);
const hi = args.indexOf('--host');
const host = hi >= 0 ? args[hi + 1] : '';
const mode = process.env.FAKE_ACCESS_MODE || 'ok';
const state = process.env.FAKE_ACCESS_STATE;
if (state) {
  fs.mkdirSync(state, { recursive: true });
  fs.appendFileSync(path.join(state, 'log.jsonl'), JSON.stringify({ host, mode }) + '\n');
}
if (mode === 'fail') { console.log('FAIL whole-site Access on /: got 200 with this app\'s own content, unauthenticated (fake)'); process.exit(1); }
console.log('ok   whole-site Access on /: redirect to acme.cloudflareaccess.com (fake)');
console.log('ok   whole-site Access also covers /api/public/manifest: redirect to acme.cloudflareaccess.com (fake)');
console.log('ok   admin Access + Independent MFA on /admin: redirect to acme.cloudflareaccess.com (fake)');
process.exit(0);
