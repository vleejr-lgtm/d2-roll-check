# M17: auditable staging-secret retrieval (05M Revision 2.1)

## Closure (Dec 14 2026)

**Status: COMPLETE within its approved scope, the staging API key integration.** Merged as PR #128, commit `3ab79ab591687bb62e6343e3eb24cce68e1784da`. This closes M17's acceptance text for the one secret that is wired in. It does not close anything listed under "Limits that remain".

### Owner operational acceptance (Dec 14 2026)

The owner ran the acceptance by hand in Windows PowerShell with a real staging key. Passed:

- The staging API key was provisioned interactively with `secret-store-admin.ps1`.
- The DPAPI store is outside every synchronized directory and Git repository.
- The store's ACL is limited to the current Windows account and the local Administrators group, with inheritance disabled; the secret entry inherits that ACL.
- A real staging build finished with no second credential prompt, exit code 0.
- The key's fingerprint matched the staging value `548353c7609e`, and the generated configuration matched staging.
- Site generation produced 43 files, 11 inline scripts and 4 allowed handlers; the release inventory was clean; the build id was `3ab79ab`.
- The attempt and success audit records share one correlation id, the success record carries the staging fingerprint, and the audit log inherits the restricted permissions.
- No plaintext credential appeared in the console or audit output that was reviewed.
- No live Cloudflare staging deployment was performed.

The raw console and audit output are not stored in this repository, and this record holds no machine name, account name, local path, credential value or audit identifier.

### Limits that remain (not closed by the acceptance)

- **Other secret types are not onboarded.** No real value is stored for `BUNGIE_CLIENT_SECRET`, `TOKEN_KEY_V1`, `HASH_KEY` or the Cloudflare deploy credential. Each needs its own owner decision (see "Future onboarding" below). `docs/disaster-recovery.md` still has no recovery procedure for losing the only copy of `TOKEN_KEY_V1` or `HASH_KEY`.
- **The audit log is not tamper-proof against the same Windows account.** It is an operational record, as stated in "Threat model and limits".
- **Cleanup after a forced termination cannot run.** `try`/`finally` does not run after `taskkill /F`, a crash or a power loss, so `.site` and the in-memory scrubbing are not guaranteed in that case.
- **A TLS failure was observed earlier in this work and its root cause was never determined.** The owner reported it; no details of it are recorded in this repository. The acceptance run did not reproduce it, which is not an explanation. Do not treat it as resolved.
- **The DPAPI-specific tests run only on Windows**, never in CI ("CI coverage" below).
- **The Access, `WRITES_ENABLED="false"` and pending-migration checks remain manual procedure** (`docs/staging-setup.md`). Nothing here automates them, and the automated staging Worker deploy enforcement of M16 is a separate open item.
- **M17 stays separate from API Security Hardening.** Their scope comparison is still pending the owner.

Nothing was reopened, no application code changed, no further credential was provisioned and nothing was deployed to Cloudflare for this closure.

**Updated after a second review round (Dec 14 2026).** Six further findings were investigated and fixed, each with
direct evidence, not assumed: non-Windows platforms now fail closed before any real provisioning or decryption,
not merely by documentation; `Resolve-RealPath` now resolves the nearest *existing* ancestor when the destination
itself does not exist yet (the real first-run case a `subst`/junction bypass would otherwise still get through);
the ACL hardening now removes a pre-existing *explicit* grant for an unrelated identity, which the original
`icacls /inheritance:r` + `/grant:r` combination left untouched (confirmed by direct test, not reasoned about);
a store root inside a git repository is now refused, not only one inside a synchronized directory; a stored file
that does not deserialize to a `SecureString` is rejected explicitly, with a sanitized message naming only the
type; and every exit path now disposes the `SecureString` it holds before throwing. Each is detailed in its own
section below, not just listed here.

**Updated after a third review round (Dec 14 2026, the owner's final acceptance pass).** Four more findings,
each with direct evidence:
1. **Trusted platform detection.** `Test-D2RCDpapiAvailable` read `$env:OS -eq 'Windows_NT'` on PowerShell 6+ --
   an ordinary environment variable a non-Windows machine could set to spoof "DPAPI available" when it is not.
   Fixed to read `$IsWindows` (a genuine, read-only automatic variable there) via `Get-Variable`, confirmed
   unaffected by a spoofed `$env:OS` (the vulnerable branch is PS6+ only; PS 5.1's own version check already
   short-circuits before it, confirmed directly on this session's machine).
2. **`Test-InsideGitRepo` now also checks the resolved physical path**, the same pattern already used for the
   synced-directory check: a junction or `subst` drive under a neutral name pointing into a repository is
   caught via `Resolve-RealPath`, not only a direct path. Confirmed with a genuine junction and a genuine
   `subst` drive, each pointed at this repository's own `tools/deploy` directory.
3. **Permissions and entry type are now verified at every retrieval, not only checked once at provisioning.**
   `Test-SecretEntryPermissionsSafe`, called from `Unprotect-D2RCSecret`, refuses if the store root or the
   entry file is itself a reparse point, or if either has an unexpected *explicit* Allow ACE (inherited entries
   on an unhardened directory are not inspected -- they grant nothing beyond what any ordinary directory
   already has). It only verifies, never modifies: confirmed by injecting an unauthorized grant into an
   already-hardened store and checking the ACL is byte-identical before and after the refusal.
4. **A cleanup that genuinely cannot succeed is now explicitly reported**, not silently swallowed by
   `-ErrorAction SilentlyContinue`. Confirmed by holding an exclusive file handle inside `.site` so
   `Remove-Item -Recurse` genuinely fails -- the build still fails, and two distinct warnings now print
   (the removal's own error, and a check that `.site` still exists afterward). The pre-existing,
   documented forced-termination limitation (no `finally` runs after `taskkill /F`, a crash, or power loss)
   is unchanged and still stated plainly, not claimed solved.

**A fourth, narrow correction followed (Dec 14 2026) to `Test-SecretEntryPermissionsSafe` itself, from a final
ACL-specific review of finding 3 above:**
- **Effective identities, not only explicit ones, are now checked -- including inherited grants.** The first
  version only inspected EXPLICIT Allow ACEs. Confirmed directly that this was a real gap: re-enabling
  inheritance on an already-hardened store (`icacls /inheritance:e`, reversing `Initialize-SecretStore`'s own
  `/inheritance:r`) lets an unrelated identity granted on the *parent* directory arrive at the store root as a
  purely INHERITED entry, which the explicit-only check let straight through. Fixed by checking every Allow
  ACE regardless of `IsInherited`. `NT AUTHORITY\SYSTEM` was added to the allowed-identities list as a
  necessary consequence: confirmed by direct inspection that SYSTEM is present via ordinary inheritance on any
  unmodified Windows directory (it already has access to the whole machine regardless, so allowing it is not a
  loosening).
- **A file's own ACL is now checked too, not only its containing directory's.** The first version returned
  `$true` unconditionally for any non-container path, reasoning that a file's permissions always come from its
  directory. Confirmed directly that this reasoning was wrong: NTFS lets a file carry its own distinct,
  explicit ACE independent of its parent (`icacls <file> /grant:r Everyone:(R)` succeeds and is visible in that
  file's own `Get-Acl`, unaffected by the directory's ACL). Fixed by removing the container-only shortcut; the
  same identity check now runs against both the store root and the entry file.
- **The store root's permissions are now verified before anything is written to it, including the audit
  *attempt* record.** The first version wrote the attempt record, then checked permissions -- meaning an
  attempt record for a retrieval doomed to be refused on unsafe permissions was itself written into a
  destination that same check would, one line later, call unsafe. Reordered so the root-permission check now
  runs first; if it fails, the function throws directly with **no audit record attempted at all** (the one
  path in this function that writes no record, and that is deliberate: the audit log's own integrity depends
  on the store root being safe first, so writing into a root this very check just found untrustworthy would
  be self-defeating). The requirement that an attempt is recorded before decryption, for every retrieval that
  reaches a store with safe permissions, is unchanged and reconfirmed by its own test.

Five new synthetic regression tests cover this correction directly (inherited-grant refusal, with an explicit
check that the unrelated identity really arrived as an inherited entry and not an explicit one; per-file ACL
refusal; no audit record written when the root is unsafe; the attempt record still written first on a safe
root), each with its own negative control producing exactly its targeted failure and nothing else, reverted
with a confirmed byte-identical diff. The full `secret_store_tests.ps1` suite (including every earlier round's
tests) passes unchanged.

**One remaining gap from that round was completed separately (Dec 14 2026): `Write-D2RCAuditRecord` itself now
verifies the audit log's own destination before appending to it, reusing `Test-SecretEntryPermissionsSafe`
rather than duplicating its logic.** Before this, the store root and the entry file were both verified at
every retrieval, but the audit log file that every phase (`attempt`, `failure`, `success`) is written to was
opened and appended to with no check of its own ACL or whether it was itself a reparse point. Fixed: the same
check now runs on the audit log path immediately before it is opened. An audit log with an unexpected
explicit or inherited grant injected into it is refused, and confirmed never modified while being refused
(byte-identical content before and after). An audit log that is itself a reparse point (standing in for a
real log living elsewhere) is refused rather than followed. Safe first-time creation is unaffected --
`Test-SecretEntryPermissionsSafe` already returns `$true` for a path that does not exist yet, so a freshly
provisioned store's very first attempt/success records are written exactly as before, confirmed by its own
test. Scoped narrowly to `Write-D2RCAuditRecord` and its one new check; no other finding reopened. Negative
control: disabling the check produced exactly the three targeted test failures (the ACE-injection refusal, the
never-modified assertion that depends on it, and the reparse-point refusal), nothing else, reverted with a
confirmed byte-identical diff.

Implements M17's own acceptance text (`docs/05m-revision-2.1-specification.md`): *"Staging secrets retrieval is
auditable and access-controlled; existing key fingerprints, Access, disabled writes and pending-migration checks
remain intact. No real secret values in evidence."* Scope boundary, from the spec's own "Scope and priorities"
section: *"Dedicated API security hardening owns key separation, Origin review and credential policy… Do not
expand 05M into any of these."* This work is the retrieval path only. It does not split the staging key, create a
second Bungie application, write a rotation procedure, or touch any live credential.

## Architecture

`tools/deploy/secret-store.psm1` is a small PowerShell module, key-agnostic by design (store and retrieve by
name) so a later API Security Hardening key split adds entries to the same store without any rework here.

- **Storage**: Windows DPAPI, via `Export-Clixml` / `Import-Clixml` of a `SecureString` (`Protect-D2RCSecret` /
  `Unprotect-D2RCSecret`). DPAPI ties the ciphertext to the Windows account and machine that created it. No new
  dependency, no paid service -- this is built into Windows PowerShell 5.1 and PowerShell 7.
- **Non-Windows fails closed before any real provisioning or decryption, enforced in code, not only documented.**
  On a non-Windows platform, `Export-Clixml`'s `SecureString` serialization silently falls back to a weaker,
  reversible encoding -- documented PowerShell behavior, not DPAPI -- rather than erroring. `Test-D2RCDpapiAvailable`
  is the one place platform is decided; `Protect-D2RCSecret` checks it before touching the filesystem at all, and
  `Unprotect-D2RCSecret` checks it after the plain file-existence check (which needs no DPAPI and stays useful on
  any platform) but before `Import-Clixml` is ever called. Verified by forcing the predicate to return `$false` via
  a module-scope override (the only thing that genuinely differs cross-platform) and confirming both functions
  refuse immediately -- `Protect-D2RCSecret` creates no file at all, and `Unprotect-D2RCSecret` refuses even
  against a real, already-stored entry, never attempting the decrypt.
- **Imported objects are validated as `SecureString` instances.** `Import-Clixml` deserializes whatever type the
  file's own XML declares; a tampered or corrupted file could declare something else. Anything other than a
  `SecureString` is rejected explicitly, with a message naming only the .NET type name, never the deserialized
  content -- tested directly against a file holding a plain string instead of a `SecureString`.
- **Location**: `%LOCALAPPDATA%\D2RollCheck\secrets` by default (overridable only for tests), with its ACL
  restricted to **exactly** the current Windows account and `BUILTIN\Administrators`. `icacls /reset` runs first,
  then `/inheritance:r`, then the two grants -- `/reset` was added after a direct test showed it was needed:
  `/inheritance:r` + `/grant:r` alone only replaces the *named* identities' own entries and leaves any
  pre-existing *explicit* grant for an unrelated identity (tested with `Everyone`) completely untouched. On
  Windows, if `icacls` is unavailable or fails, `Initialize-SecretStore` throws rather than silently leaving the
  directory with default or inherited permissions -- no enforcement is worse than none claimed. Every function that
  touches a path first checks it against `Test-SyncedDirectoryPath`, which refuses a path under the real
  `OneDrive`/`OneDriveCommercial` environment variables, or a path containing an exact `OneDrive`, `Dropbox`,
  `Google Drive` or `iCloud Drive` path segment (a documented heuristic for the last three, not a guarantee --
  it will not catch every possible sync-tool configuration, only the common default folder names). The check also
  resolves the path's real target via `GetFinalPathNameByHandle` (a Win32 API, called through P/Invoke -- no new
  dependency) before applying the text checks: a `subst` drive letter or an NTFS junction pointing into a synced
  folder is caught even when its own name says nothing about it. This was a real, reproduced bypass found and
  fixed during this implementation, not a theoretical one -- `CLAUDE.md` itself documents `subst R: ...` as a
  pattern this project's own tests already use, so it was checked directly (`subst Z: <the real OneDrive-backed
  checkout path>`, confirmed the unresolved check missed it, confirmed the resolved one catches it, reverted).
  **A second round caught a further gap in the same fix**: the real-path resolution only worked for a path that
  already exists, returning the *unresolved* text otherwise -- which is exactly the first-run case (the store
  root does not exist yet before its very first use). Fixed by walking up to the nearest existing ancestor,
  resolving that ancestor for real, and reattaching the still-missing tail; verified directly with a `subst`
  drive whose target is the synced root, pointed at a brand-new, not-yet-created subfolder under it.
- **The secret store root, and any explicit `-Root` override, is also refused inside a git repository** (walking
  up for a `.git` directory or file, covering a worktree or submodule), not only inside a synchronized directory
  -- prevents a stray override from landing inside this or any other checkout.
- **Synced-checkout refusal**: `build-staging-site.ps1` now refuses to run at all if its own script location is
  itself inside a synchronized directory, since the build's `.site\config.js` output (which has always contained
  the plaintext key, by design -- that is the deliverable) would otherwise sync a plaintext key to the cloud. This
  is a real, previously undocumented risk on this project's own primary checkout, which is under OneDrive; it was
  checked by path only (no content was read) and no plaintext secret file was found there as of this change.
- **Provisioning**: `tools/deploy/secret-store-admin.ps1 -Name staging-api-key`, run once by hand, interactively.
  This is the one place a value is still typed at a prompt -- it is not the "fallback" the M17 authorization
  forbids (that clause is about the automated *retrieval* path in `build-staging-site.ps1` never silently falling
  back to `Read-Host`; provisioning has always needed a human to type the value in somewhere, once).
- **Integration**: `build-staging-site.ps1`'s key line now reads `Unprotect-D2RCSecret -Name 'staging-api-key'
  -BuildId $Build -LogFingerprint -Root:$SecretRoot` in place of `Read-Host -AsSecureString`, returning a
  `SecureString` -- exactly the same type `Read-Host` returned. Every line after it (BSTR extraction, the existing
  `Test-StagingKey` fingerprint check, scrubbing in the `finally` block) is unchanged. The key is passed to
  `node build-site.mjs` over **stdin** (`--api-key-stdin`, new), not as a command-line argument any more -- a
  command-line argument is visible to any other process on the same machine via a process listing (`ps`,
  `Get-Process`'s `CommandLine`), which the M17 authorization names explicitly; this was found during review, not
  assumed safe, and fixed in `worker/app/build-site.mjs` (the original `--api-key <value>` form is kept for
  existing manual/local-development use, unaffected).
- **Fingerprint logging is opt-in** (`-LogFingerprint`), not recorded for every secret name by default. Only the
  staging API key call passes it; a future onboarded secret (client secret, encryption keys) would not, unless a
  specific reason to is decided at that time.

## Audit trail

Every retrieval writes two append-only JSON-line records to `<store root>\audit.log`, correlated by a GUID:

1. An **attempt** record, written *before* anything is decrypted. If this write fails, the function throws
   immediately -- nothing is decrypted at all (fail closed).
2. A **success** or **failure** record, written after the decrypt/validate step, carrying the secret's
   fingerprint (first 12 hex of SHA-256, this project's own existing non-secret convention -- see the Bungie key
   fingerprint table in `CLAUDE.md`) but never the value itself. If this second write fails, the function aborts
   and does not return the secret to the caller, even though decryption may have technically succeeded.

**What "success" means, stated precisely**: the audit log's `success` phase means the stored value was decrypted
and handed to the caller -- it is written by `Unprotect-D2RCSecret` itself, before `build-staging-site.ps1`'s own
`Test-StagingKey` has had a chance to compare it against the fingerprint table. If the stored value turns out to
match the *production* key's fingerprint, the build is still refused one step later by `Test-StagingKey` (unchanged,
pre-existing behavior) -- but the audit log for that retrieval still reads `success`, because the retrieval itself
genuinely did succeed. This module does not duplicate `Test-StagingKey`'s own accept/reject decision or log it a
second time; tested explicitly in `secret_store_tests.ps1` so this is not left as an unstated assumption.

Every field (timestamp, Windows user and domain, secret name, build id, fingerprint, detail) is written through
`ConvertTo-Json` on a hashtable, never string concatenation, and the two user-influenceable inputs (secret name,
build id) are validated against a fixed safe-character pattern *before* they ever reach the log writer -- so
neither can forge an extra log line or corrupt the file's structure. Concurrent retrievals are serialized by an
exclusive file open (`FileShare.None`) with a bounded retry, never a silent interleave or lost line (tested with
10 concurrent processes, below).

## Disposal and cleanup, including what cannot be guaranteed

- **`SecureString` and BSTR disposal on every exit path.** A double-free bug in an earlier version (the `catch`
  block freed the BSTR, then `finally` freed it again) was found by code review and fixed -- the `finally` block
  is now the only place that frees it. `Unprotect-D2RCSecret`'s outer `catch` now disposes `$secure` (if it is a
  real `SecureString` at that point) before rethrowing, in addition to the completion-audit-failure path, which
  already disposed it. `build-staging-site.ps1`'s own BSTR/variable scrubbing in its `finally` block (`ZeroFreeBSTR`,
  `Remove-Variable`) is unchanged from before M17.
- **`.site`/`config.js` cleanup on a graceful failure** -- unchanged from before M17, and still exercised directly:
  a production-fingerprint refusal, a build failure, and a release-inventory-check failure each remove `.site`
  before exiting. Confirmed in `secret_store_tests.ps1`'s script-level integration tests.
- **What cannot be guaranteed, stated plainly rather than silently assumed**: PowerShell's `try`/`finally` runs on
  a normal exception or a graceful exit, but not after a forced process kill (`taskkill /F`, a crashed host, a
  power loss). No script-level cleanup of any kind -- the pre-existing `.site` removal, the BSTR/variable
  scrubbing, or this change's own audit-log writes -- can run after that kind of termination. This is a pre-existing
  property of every `try`/`finally` block in this codebase, not something M17 introduces or could close; stated
  here because M17 was asked to verify it rather than leave it assumed.

## Threat model and limits, stated plainly

- DPAPI protects a stored secret against a different Windows account, a different machine, or a copy of the file
  taken elsewhere. It does **not** protect against the same account and machine: any code or person already able
  to run PowerShell as that user can call `Unprotect-D2RCSecret` themselves, exactly as this tooling does.
- The audit log is therefore **auditable on the documented path, not tamper-proof against that same identity** --
  a local process running as that user could in principle also append a forged line. Treat it as an operational
  record, a resource for answering "did someone retrieve this, when, for what build," not a security boundary
  against that one user.
- DPAPI is Windows-only. It cannot run on GitHub's `ubuntu-latest` CI runner (or any non-Windows platform). See
  "CI coverage" below for exactly what is and is not exercised there.

## Preserved, unchanged (stated explicitly per clause)

- **Staging vs. production fingerprint validation** -- `Test-StagingKey` in `build-staging-site.ps1`, and the
  `tools/deploy/key-fingerprints.json` table it reads, are untouched.
- **`WRITES_ENABLED="false"`, Cloudflare Access, and pending-migration checks** -- these remain **manual,
  documented procedure** in `docs/staging-setup.md`, exactly as before. Nothing in this change automates them;
  reporting them as "automated and intact" would overstate what exists. They are unaffected by this change either
  way: nothing here touches `wrangler.toml`, the Worker, or Access configuration.
- **`-CheckOnly`** -- unchanged; it never imports `secret-store.psm1` (confirmed: the `-CheckOnly` early exit in
  `build-staging-site.ps1` runs before the `Import-Module` line).
- **The release inventory / build-stamp check (`site-inventory.js --worker`)** -- unchanged, still runs
  immediately after the build, in the same `try`/`finally` as before.
- **CI credential and deployment restrictions** -- `tests/ci_guard_tests.js` already bans any workflow from
  reading a Cloudflare credential or running `wrangler`; this change does not touch any workflow file, and
  retrieval stays entirely on the owner's own machine, never in CI.

## What this change does NOT do (explicitly out of scope, per M17's own authorization)

- No real secret is provisioned for `BUNGIE_CLIENT_SECRET`, `TOKEN_KEY_V1`, `HASH_KEY`, or the Cloudflare deploy
  credential. Only the staging API key is wired into `build-staging-site.ps1`.
- No key is split, rotated, migrated, inspected, or changed. No Bungie application is created. No Origin review.
  Those stay with the separately tracked API Security Hardening milestone (referenced here by name only -- its
  own scope details live in the owner's private record, not this file).
- No new CI workflow or GitHub Environment secret was added.

## Future onboarding of the other staging secrets (documented, not done)

When API Security Hardening (or a separate owner decision) is ready to bring `BUNGIE_CLIENT_SECRET`, `TOKEN_KEY_V1`,
`HASH_KEY`, or the Cloudflare deploy credential into this same store, the pattern is identical to the staging API
key's: run `secret-store-admin.ps1 -Name <chosen-identifier>` once to provision it, then change the one call site
that currently reads it from an environment variable or a manual step to call `Unprotect-D2RCSecret -Name
<chosen-identifier>` instead. No change to `secret-store.psm1` itself is needed; it was written key-agnostic for
exactly this. `docs/disaster-recovery.md` does not currently have a documented recovery procedure for losing the
only copy of `TOKEN_KEY_V1`/`HASH_KEY` -- that gap exists independently of this change and is noted here for
whoever does that onboarding, not addressed by it.

## CI coverage, stated honestly

`.github/workflows/tests.yml` and `security.yml` both run on `ubuntu-latest`. `tests/secret_store_tests.ps1`
(reached via `tests/e2e_secret_store.py`, matching the existing pattern for `verify_deploy_tests.js` and
`site-inventory.js`) is written to run on any platform PowerShell 7 (`pwsh`, preinstalled on GitHub's
`ubuntu-latest` runner image per GitHub's own documented image contents) supports, and does run there: every
path-validation check (`Test-SyncedDirectoryPath`), every name/build-id injection guard, and the three
missing/empty/corrupt-entry and unwritable-audit-log failure paths are exercised on any platform, since they do
not touch DPAPI.

**The DPAPI-specific group -- the actual store/retrieve round trip, the audit log's real content, the ACL
access-denied path, and the 10-way concurrency test -- is Windows-only and is skipped with an explicit printed
note on any other platform, never silently omitted and never replaced with a mock standing in for real DPAPI
protection.** This was verified locally on this session's own Windows machine (evidence in the PR description):
every test, including the Windows-only group, passed there, with real `Export-Clixml`/`Import-Clixml` encryption
actually exercised, a full end-to-end `build-staging-site.ps1` run with a synthetic 32-hex key proving the
complete integration, and two negative controls (disabling the name-safety check; disabling the audit writer
entirely) each producing exactly the targeted test failures, then reverted with a confirmed byte-identical diff.
Whether `pwsh` is in fact present on this repository's actual `ubuntu-latest` CI runner, and therefore whether the
cross-platform group above is genuinely exercised there (as opposed to the Python wrapper reporting "pwsh not
found" as its own clear failure), was confirmed directly against the real CI log on the first push, not assumed.

## Negative-control tally, corrected (an earlier report undercounted this)

**Seven distinct negative controls** were used across all three review rounds, each targeting one specific fix:
disabling the name-safety check; disabling the audit writer entirely; disabling `icacls /reset`; disabling the
`SecureString` type check; disabling the non-Windows guard in `Protect-D2RCSecret`; disabling the ancestor-walk
resolution; and disabling the fail-closed-on-unresolvable-ancestor behavior. Round 3 added two more: disabling
`Test-SecretEntryPermissionsSafe` entirely, and reverting the failed-cleanup reporting to silent. That makes
**nine distinct negative controls** in total.

Two of the first-round controls (the name-safety check and the audit writer) were each **executed twice**: once
against the implementation as it stood before the first security advisor review, and once again, after that
review's fixes landed, to reconfirm the same control still produced the same targeted failure against the
changed code. That is a re-run of an existing control to reconfirm it, not a second distinct control. Counting
every execution rather than every distinct control gives 11 runs across 9 distinct controls -- an earlier report
in this project's history said "five total" while listing seven items in the same sentence, which was simply
wrong arithmetic, not a different count arrived at some other way. Every execution, of every control, produced
exactly its targeted failure (or a clean crash, for two of them, consistent with this project's own stated
testing philosophy that a crash is itself a failure signal) and nothing else, then was reverted with a
byte-identical diff confirmed each time.
