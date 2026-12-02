# 05I checkpoint 3: screens, sync hardening, owner dashboard, migration center (local only), for independent review

Branch `feature/cloud-auth-sync-dim-migration`, the same draft pull request. Not merged, not deployed. No Cloudflare
resource, credential, secret, OAuth setting or production configuration was used or changed. No Bungie request was
made: every Bungie answer in the tests is a fake. Server side Bungie writes stay disabled (`WRITES_ENABLED="false"`),
and the app worker's pages refuse every in-game change.

## 1. The approval's requirements (Dec 1 2026)

| Requirement | What was done | Evidence |
|---|---|---|
| Fix CRLF migration parsing; LF and CRLF regression tests; correct checkpoint 2 results | `splitSql` handles comments, strings, CRLF and CR; `docs/05i-checkpoint-2.md` 6a corrected | `tests/cloud/schema_tests.mjs` (12) |
| Remaining approved 05I specification | Sections 2 to 7; gaps in section 9 | |
| Impeccable instructions and DESIGN.md by hand, no engine | New screens follow `DESIGN.md` and the existing tokens. The Impeccable engine was not run, downloaded or contacted | |
| Charcoal and gold theme | Kept; new pages use the theme tokens | screenshots in the page tests |
| DIM Migration Center, cloud sign-in, device management, sync status, Command Operations | Sections 3 to 5 | `e2e_migrate.py`, `e2e_cloud_app.py`, `e2e_cloud_admin.py` |
| Cloudflare Access MFA, local and mocked only | `worker/app/src/access.js`; nothing created in Cloudflare | `tests/cloud/admin_tests.mjs` (32) |
| Retention 180 days (deletions) and 90 days (events) | `wrangler.toml`; deleted ids stay retired until account deletion | `sync_tests.mjs` 5a, `ci_guard_tests.js` |
| Cross tab fallback, account switch during sync, crash recovery, atomic or recoverable protection updates | Section 2 | `robust_tests.mjs` (30, 127 crash points), `e2e_cloud.py` |
| Server side writes disabled | Unchanged and guarded in CI | `ci_guard_tests.js`, `api_tests.mjs` |
| Destiny only patch note filter | `classifyNews`: Destiny kept, Marathon excluded with a reason, unclear quarantined; kept across syncs | `intel_tests.js` (60) |
| Monitor Worker CPU, document Free limits | Section 7 | `tests/cloud/cpu_bench.mjs` |

## 2. Sync safety (`cloud/cloudsync.js`)

- One tab at a time by Web Lock; without it, a 30 s lease in IndexedDB. Every state write carries the run's number, so
  an overtaken run writes nothing more.
- The run stops as soon as the page's account is no longer the owner it started for.
- Changes of more than one step are journaled and finished first. Protection is added before the state that needs it
  and released only afterwards. The build store now writes with compare and swap, so two tabs without Web Locks cannot
  silently replace each other's change.
- 127 injected crash points converge; removing the journal makes that test fail (checked once by hand).
- Adapters (`cloud/adapters.js`): tags and notes only for copies this account owns, preferences, optimizer settings,
  and saved searches by opt in. They are emptied, never deleted, and a missing record is never read as a deletion.

## 3. Cloud mode screens (app worker only)

The build step (`worker/app/build-site.mjs`) adds `cloud/` scripts to a copy of the pages: sign-in dialog with a
trusted device choice, account menu status, Settings panel with sync preview, conflicts, local only items, removed
item restore, device list and revoke, export, disconnect and delete (typed confirmation). The page holds a marker, not
a credential. Pages are served with a content security policy without `unsafe-inline` or `unsafe-eval` for scripts,
`frame-ancestors`, `nosniff`, referrer policy and HSTS. GitHub Pages is built as before and loads none of this.

## 4. Owner dashboard and Settings

`docs/admin-operations.md`. The dashboard is closed unless Access is configured and the token proves a second factor.
**The claim that proves it is not named in Cloudflare's documentation and must be verified in staging.** Player
Settings keeps source health and cache refresh; the owner lists and the operations status moved to the dashboard.

**Decided (owner, Dec 1 2026):** keep it as built. The pull request stays a draft until the dashboard is deployed and
validated in an approved rollout, so production keeps its current views until then.

## 5. Migration center

`docs/dim-migration.md`: formats, mapping, defaults, preview, fresh read, journal, undo, backup, limits and gaps.

## 6. Security evidence and threat notes for what is new

| Surface | Main risks | Controls | Residual |
|---|---|---|---|
| Imported files | script injection, prototype pollution, oversize, formula text, other accounts' ids, security settings smuggled in | text only rendering, bounded parsers in a worker, key filtering, exact id and item checks against a fresh read, foreign records excluded, journaled writes | real DIM files untried |
| Owner dashboard | forged or replayed Access token, stolen session, data leak, forged action | five server checks per request, RS256 verification, CSRF, origin, rate limit, counts only, strict policy | Access claim unverified; no real identity provider tested |
| Cloud pages | XSS reaching the session, cross site requests | HttpOnly cookie, CSP, CSRF header, exact origin | styles keep `unsafe-inline`; `connect-src` allows https |
| Sync | cross account records, resurrection, lost protection | owner from the session, retired ids, protect first, journal | cloud records from a newer app version stop a pull |
| CI | secrets, unpinned actions, dependency changes | no secret in test or security jobs, pinned actions, CodeQL, dependency review, lockfile audit, secret scan | repository level Cloudflare secrets (checkpoint 2, 8a) |

Checks run on Dec 1 2026: `npm audit` of the app worker lockfile, 0 vulnerabilities. Dependency licences (133
packages, development only, never shipped): MIT, Apache-2.0, BSD, ISC, 0BSD, CC0, and LGPL-3.0-or-later in the image
library binaries Miniflare brings. Secret scan of tracked files: 0 findings. The project's secret rules over every
file version in 171 commits: one match, a made up Discord webhook sample in an old version of `tests/ops_tests.js`.

Not done: OWASP ZAP or an equivalent scan (nothing was downloaded), ASVS Level 2 matrix, the full threat model and
SOC 2 control matrix (checkpoint 4), penetration test, audit of actual deployed headers.

## 7. Performance

### Website, main `f4c39c84` against this branch

Ryzen 7 7800X3D, Chromium headless, local server, mocked Bungie with no delay, 700 vault items, 10 runs per cell,
alternating order. First = new browser profile. Local processing only; real network time is not in it.

| Page | Start | main p50 / p95 ms | branch p50 / p95 ms |
|---|---|---|---|
| Home | first / repeat | 123 / 128, 48 / 50 | 124 / 143, 48 / 51 |
| Settings | first / repeat | 59 / 61, 48 / 51 | 60 / 68, 48 / 54 |
| Vault | first / repeat | 85 / 88, 68 / 71 | 84 / 88, 67 / 70 |
| Characters | first / repeat | 51 / 68, 45 / 61 | 54 / 56, 48 / 55 |
| Loadouts | first / repeat | 70 / 108, 59 / 64 | 68 / 75, 57 / 80 |

No material change. The optimizer's files are unchanged, so it was not benchmarked again. Typing, search and picker
latency were not measured.

### Migration center, large file

60 builds, 5,000 tags and 3,000 searches: preview on screen in about 185 ms, no long task observed, a changed choice
about 26 ms. Engine alone with 1,600 items and the same records: read about 100 ms, preview about 90 ms.

### Worker CPU (local, not Cloudflare's billed time)

"Isolate" = V8 profiler busy time per request. Free limit 10 ms.

| Request | Isolate ms |
|---|---|
| Router only / session | 0.2 / 0.5 |
| Bungie read, small / 3 MB / 12 MB streamed | 0.8 / 0.8 / 2.9 |
| Read that refreshes the token | 6.8 |
| Sign-in callback | 11.4 |
| Live change (test only; writes are off) | 7.8 |
| Sync push: 1 / 5 / 10 / 20 / 50 builds | 7.1 / 9.0 / 9.4 / 10.9 / 15.6 |
| Sync pull 50 builds / export first page | 5.6 / 5.5 |
| Dashboard: overview / events / mark handled | 3.4 / 2.0 / 4.8 |
| Daily cleanup of 2,000 expired events | 1.6 |

**The Free plan is still not proven.** The sign-in callback and larger pushes are above or near 10 ms here, and runs
vary by about 2 to 3 ms. Production may be slower. No paid plan is proposed; measure in an approved staging deployment
first. Cloud API latency against a real network was not measured.

## 8. Test results

Local, Windows 11, Chromium, Node 26, fake Bungie, local D1, Dec 1 2026. Code at `76b726d`; later commits change
documentation only. CI results are recorded in the pull request.

| Run | Clean LF checkout | Clean CRLF checkout |
|---|---|---|
| Page tests (`run_all.py -j 4`) | 98 of 98, no retries | 98 of 98, no retries |
| Node suites (17) | 1,430 passed, 1 failed (clock flake below; 65 of 65 on rerun) | 1,431 passed, 0 failed |
| App worker suites (9): adapter, admin, api, auth, client, refresh, robust, schema, sync | 441, 0 failed | 441, 0 failed |
| Worker bundle and site build | build | build |
| Secret scan | 378 tracked files, 0 findings | 378, 0 findings |

An earlier full run in the working tree gave 96 of 98: `e2e_cloud.py` still expected the old landing address (the app
worker now sends the bare address to `/index.html`, and the test expects that), and `e2e_loadout_unit.py` met the known
flake, which fails while a timestamp contains `123`. Neither the flaky check nor its coverage was changed.

Test changes in this checkpoint: assertions moved with the owner content (`e2e_intel.py`, `e2e_ops.py` now check that
Settings does not show it and the dashboard does); one `intel_tests.js` count changed because TWID articles are kept,
as the specification requires; the cookie test's landing address; new suites for schema, admin, robust sync, adapters,
migration and their browser tests; more CI guard checks.

## 9. Not done, and known limits

- Checkpoint 4 documentation: `docs/cloud-sync.md`, `docs/authentication.md`, `SECURITY.md`, security architecture,
  threat model, SOC 2 controls and gaps, privacy notice, incident response, retention, disaster recovery, runbooks,
  diagrams, cost estimate, rollback plan, owner validation checklist.
- Browser evidence is Chromium on Windows and Linux CI only. Firefox, Edge, Safari, iOS and Android are untested.
- No real DIM export, Access token, Bungie answer or deployed header has been seen.
- No quota, burst, retry storm, backup restoration or recovery objective test.
- Server side live changes: disabled. No parity work enables them.
- `OPS_DAYS` has no approved value.
- Existing, not changed: in `index.html`, the fallback that reads a gear tier from a plug name never matches (the
  pattern holds a control character where a word boundary was meant). Bungie's own `gearTier` is used first.
- Existing intermittent tests: `loadout_tests.js` template check (clock text containing `123`),
  `e2e_build_creator.py` timing once in CI.
- Open 05H items and the 05L deferrals are unchanged.
