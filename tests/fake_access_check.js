#!/usr/bin/env node
/* Test double for tools/deploy/verify-production-access.js, used only inside deploy_production_fixture.js's throwaway repo
   (copied over the real file there). The real script has its own tests (verify_production_access_tests.js); this one only
   mimics its exit codes, so deploy-production.ps1's branching can be tested without a network:
   0 as intended | 3 admin protection not confirmed | 4 only the site checks failed | 5 only Bungie's maintenance.
   FAKE_ACCESS_MODE: ok (default), admin, site, bungie, crash (an exit code the real one never uses).
   Every call's arguments go to FAKE_WR_STATE/access.jsonl. */
'use strict';
const fs = require('fs'), path = require('path');
const mode = process.env.FAKE_ACCESS_MODE || 'ok', state = process.env.FAKE_WR_STATE;
if (state){ fs.mkdirSync(state, { recursive: true }); fs.appendFileSync(path.join(state, 'access.jsonl'), JSON.stringify({ args: process.argv.slice(2), mode }) + '\n'); }
if (mode === 'admin'){ console.log('FAIL admin protection on /api/admin: HTTP 200 from behind Cloudflare Access (fake)'); process.exit(3); }
if (mode === 'site'){ console.log('FAIL the page is build x: serves build old (fake)'); process.exit(4); }
if (mode === 'bungie'){ console.log('FAIL game data through the public gateway: Bungie answered with error 5 (fake)'); process.exit(5); }
if (mode === 'crash') process.exit(1);
console.log('ok   the page is a stamped build: serves build ' + (process.env.FAKE_ACCESS_BUILD || 'fakebuild') + ' (fake)');
