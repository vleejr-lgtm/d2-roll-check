# 05I: WebAuthn step-up for the admin dashboard

Status: **implemented locally and tested with mocks (Dec 1 2026). Not deployed, not migrated on any real database, no
enrollment code set anywhere.** PR #79 stays a draft. Proposed in `f1fb0eb`; this document is now the as-built design.

## 0. Owner decision (Dec 1 2026)

The owner approved application-level passkey authentication **in addition to** Cloudflare Independent MFA (Google
Authenticator at the edge). This supersedes any earlier decision or statement against adopting WebAuthn in the admin
path. Specifically:

- Phone passkeys (including cross-device sign-in with a QR code) and FIDO2 security keys such as a YubiKey are the
  expected authenticators. **Windows Hello is compatible but never required, and never the default assumption.**
- Synced passkeys and device bound credentials are both allowed; the dashboard labels which is which.
- At least two independently enrolled authenticators are supported (up to 10).
- The attested audience path is retired in the same change. Neither `amr` nor audience attestation can stand in for
  the passkey. The Cloudflare policy API token proposed for it is **not** created.
- Players never enroll or use admin passkeys.
- An admin dashboard on its own origin is deferred to a future hardening item (section 10).

## 1. The gate

`worker/app/src/admin.js` `requireAdmin`, in order, on every `/admin*` and `/api/admin*` request:

1. A server session (401 `signin_required`).
2. The session's Bungie id in `ADMIN_BNET_IDS` (403 `not_admin`).
3. A Bungie sign-in within 15 minutes (403 `fresh_signin_required`).
4. A Cloudflare Access application token that verifies (`access.js`): RS256 from the team's keys, issuer, exact
   audience, expiry, not before, issued within the hour, type `app`, an allowed e-mail, and a **nonempty subject**
   (403 `access_required`, or `access_unavailable` when Access is not configured). Access itself enforces
   Independent MFA at the edge. The answer is the identity `{iss, sub, email}`, never an MFA verdict.
5. **A passkey step-up** (403 `webauthn_required`): the session row carries a step-up made within 15 minutes, for
   the current RP ID, from the same Access identity (hash of `iss` and `sub`), with a credential that is still
   active (one indexed read).

Exempt from step 5 only, still behind steps 1 to 4 (`STEPUP_EXEMPT`, exact method and path): `GET /admin`,
`/admin/`, `/admin/app.js`, `/admin/app.css` and the console picture (the static shell, no data), `GET /api/admin/session` (the page token only), `GET /api/admin/wa/status`,
`POST /api/admin/wa/options`, `POST /api/admin/wa/verify` (they create the step-up). The `/api/admin/*` ones also
keep the CSRF header, same origin and rate limits. Everything else, unknown paths included, needs the step-up first.

## 2. Library

`@simplewebauthn/server` **14.1.0**, pinned exactly (`worker/app/package.json`, `package-lock.json`, 25 packages).
No cryptography of our own; the browser side has no library (native `parseCreationOptionsFromJSON` /
`parseRequestOptionsFromJSON` / `toJSON`, with a plain base64url conversion where a browser lacks them).

- Advisories checked (GitHub, Dec 1 2026): GHSA-6hxq-p678-4hr2 (fixed 13.3.2), GHSA-2g3p-m8c9-hhwh and
  GHSA-j3h4-m3m2-7p7j (fixed 14.0.2). All three concern attestation certificates; none affects 14.1.0, and this app
  refuses any attestation format but `none` before the library sees it, so no certificate is ever parsed or fetched.
  `npm audit --omit=dev`: 0 vulnerabilities.
- Defaults read in the 14.1.0 source and set explicitly anyway: `requireUserPresence: true`,
  `requireUserVerification: true`, `attestationType: 'none'`, algorithms `[-7, -257]`.
- workerd: verified, not just claimed: `tests/cloud/webauthn_workerd_tests.mjs` (ES256 and RS256 registration and
  authentication inside Miniflare) and `tests/e2e_cloud_admin.py` (the whole bundled app in workerd with Chromium's
  virtual USB security key).
- No published third-party audit exists for this or any Workers-capable WebAuthn library; FIDO conformance is
  self-run by the maintainer.

## 3. Ceremonies

| Check | Where |
|---|---|
| RP ID = exactly `APP_ORIGIN`'s hostname, never a parent domain | `rpOf`, every option and verification |
| Origin = exactly `APP_ORIGIN` | our check on `clientDataJSON`, then the library |
| Type `webauthn.create` / `webauthn.get` | ours, then the library |
| No iframe ceremony: `crossOrigin` must be absent or `false`, `topOrigin` must be absent | ours (14.1.0 lets `crossOrigin: true` through when `topOrigin` is missing, and its registration verifier ignores both). Phone passkeys over the cross-device flow are unaffected: the browser on the computer still writes this origin and `crossOrigin: false` |
| Malformed client data refused | ours (strict UTF-8 JSON, a 43 character challenge) |
| User presence and user verification | `userVerification: 'required'` in options; `requireUserPresence`/`requireUserVerification: true` in verification |
| Algorithms ES256, RS256 only | options and registration |
| Attestation `none` only | ours, before the library |
| Credential ownership | an assertion's credential must be active, this owner's, this RP ID's |
| Synced state | BE (backup eligible) and BS (backed up) stored; shown as Synced passkey, Can sync (not backed up yet), Device bound; BS refreshed on each use |

## 4. Data

`worker/app/migrations/0003_admin_webauthn.sql`: `admin_wa_users` (a random user handle, never the Bungie id),
`admin_wa_credentials` (public key, algorithm, counter, transports, BE, BS, nickname, created, last used, soft
`revoked_at`), `admin_wa_challenges`, `admin_wa_codes_used`, `admin_wa_restores`, and four columns on `sessions`
(`wa_at`, `wa_cred`, `wa_sub`, `wa_rp`). Nothing stored is secret.

The step-up lives on the session row, so logout, logout everywhere, device revocation, disconnect, account deletion,
idle and absolute expiry all end it with no new code. Switching the Destiny account on the session clears it too.

## 5. Challenges, races and replay

- 32 random bytes, stored only as a hash with the session, owner, Access identity, purpose and RP ID; 120 s life;
  expired ones purged by the daily cron.
- Verification parses `clientDataJSON`, then **consumes the challenge first** (`DELETE ... RETURNING`, all six
  bindings in the `WHERE`), then checks origin, type and frames, then verifies. A refused attempt has spent its
  challenge; two submissions get one row.
- Counter: compare and swap (`... WHERE counter = old AND revoked_at IS NULL`, row count must be 1). The library
  refuses a counter that does not increase once either side is above 0 (possible clone: refused and audited, not
  auto-revoked). Synced passkeys report 0 every time; the one-time challenge is their replay guard.
- Step-up write: `UPDATE sessions ... WHERE id_hash = ? AND EXISTS (active credential)`, row count must be 1, so a
  revocation landing between verification and the write leaves no step-up (tested with a seam at that exact point).
- Removal: one statement that revokes only `WHERE` at least two credentials are active, plus clearing every step-up
  made with it, in one batch: two concurrent removals of the last two passkeys remove exactly one.
- Every conditional statement checks its own row count; batch atomicity is not relied on alone.
- **Final writes re-check everything they depend on, in the same statement** (independent review of `b13494a`):
  the session still exists, is inside its idle and absolute limits and is fresh; the credential is still active;
  where a step-up is required (a second passkey, removal), the session still holds one that is recent enough, from
  the same Access identity, with an active credential; and the owner's **generation** is unchanged.
  `admin_wa_users.gen` is bumped by End passkey sessions, recovery, an account switch and `post-restore.sql`; each
  challenge records it, and the step-up and removal writes require it to be the same. So a passkey check already
  under way when the owner ends passkey sessions can never write a step-up afterwards. Anything that no longer
  holds makes the write match no row: `stale_authorization`, nothing changed.
- Enrollment and recovery batches lead with the credential insert (which carries the session and step-up
  predicate); the code is spent, and for recovery the old passkeys revoked, the step-ups cleared and the generation
  bumped, only `WHERE` that new credential exists. If the credential insert matches nothing, nothing at all
  changes and the code stays unspent; if the code was already spent, the batch throws and rolls back.

## 6. Routes (`/api/admin/wa/`)

| Route | Step-up | Does |
|---|---|---|
| `GET status` | no | step-up yes/no and until when, active passkey count, whether a valid enrollment or recovery code is set (never its value) |
| `POST options` `{purpose, code?, cred?, confirm?}` | no (remove: yes) | authenticate, register, recover or remove options |
| `POST verify` `{purpose, response, nickname?, confirm?}` | no | the ceremony |
| `GET credentials` | yes | name, kind, transports, dates; never a public key |
| `POST revoke-stepups` | yes | ends every step-up of this owner |

Rate limits: 20 passkey calls a minute per session, 60 an hour per owner; refusals audited (`admin_wa_stepup`,
`admin_wa_enroll`, `admin_wa_recover`, `admin_wa_remove`, `admin_wa_revoke` with fixed outcomes; never a credential
id, key or code).

## 7. Enrollment: owner only, out of band

Every new credential, the first one included, needs a single-use code that only the owner's Cloudflare account can
set: `ADMIN_WA_ENROLL_CODE`, format `wa1.<e|r>.<Bungie id>.<RP ID>.<expiry, unix seconds>.<43 random base64url>`.

- Bound to the owner (Bungie id) and the environment (RP ID) inside the code; to the session, purpose and
  challenge by the challenge row it is attached to; valid only until its expiry, never more than an hour ahead.
- Typed once into the dashboard, sent in a POST body, never in a URL, never stored by the page (the field is
  emptied), never logged or audited.
- Spent by an `INSERT` into `admin_wa_codes_used` in the same batch that stores the credential: a second use throws
  and the batch rolls back.
- A second or later passkey also needs a step-up within the last 5 minutes.
- Generating one (PowerShell, owner's machine; `<BUNGIE_ID>` is the id in `ADMIN_BNET_IDS`):

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); $r = [Convert]::ToBase64String($b).TrimEnd('=').Replace('+','-').Replace('/','_'); $exp = [DateTimeOffset]::UtcNow.AddMinutes(59).ToUnixTimeSeconds(); "wa1.e.<BUNGIE_ID>.d2rc-app-staging.d2commandcenter.workers.dev.$exp.$r"
```

**What the code does not defeat (stated plainly):** script injected into the same origin while the owner is enrolling
can read the code as it is typed, or swap the registration for one of its own, during that window. The code limits
enrollment to moments the owner chose and to a single use; it does not make enrollment safe against a compromised
page. Enroll from a fresh browser window with no other tabs of the app open, and check the passkey list afterwards
(it shows every passkey with its date).

## 8. Recovery

A recovery code (`wa1.r....`) plus the typed confirmation `REVOKE ALL PASSKEYS`, behind steps 1 to 4 of the gate. On
success, one batch spends the code, revokes every existing passkey, clears every step-up and stores the new one. A
failed recovery (bad signature, no user verification, wrong code) changes nothing. There are no stored recovery codes
and no path that skips Access or the Bungie sign-in. The root of trust is the owner's Cloudflare account.

## 9. Environments, domains, restores

- Staging and production: separate D1 databases, separate secrets, and the RP ID itself (browsers scope passkeys to
  it; the Worker uses only credentials whose stored RP ID is the current one).
- Custom domain later: a new `APP_ORIGIN` is a new RP ID, so old passkeys stop working. Set a new code, enroll on the
  new domain, then old-RP credentials can be revoked. Related Origin Requests are not used.
- Restore: `worker/app/ops/post-restore.sql` revokes every passkey, deletes open challenges (step-ups died with the
  deleted sessions) and records the restore time; the Worker then refuses any code that could have been issued
  before it (`expiry - 1 hour <= restore time`), because its spending may have been rolled back. Fail closed:
  the owner re-enrolls with a code made after the restore. Tested in `webauthn_tests.mjs` section 9.

## 10. Same-origin script

The player site and the dashboard share one origin. Script injected into a player page while the owner has a live
step-up can read the dashboard and mark a review item handled. It cannot enroll (needs the code, section 7 for the
enrollment window itself), cannot recover, and cannot remove a passkey without a fresh assertion (an OS prompt) and
never the last one. Kept: strict admin CSP, `frame-ancestors 'none'`, `__Host-` HttpOnly cookie, CSRF and origin
checks. A separate admin origin is the stronger fix, deferred to future hardening (owner decision).

## 11. Free tier: measurements (local) and estimates

All **local** (Ryzen 7 7800X3D, Windows, Dec 1 2026). None of these is Cloudflare-billed CPU; only staging can
measure that (`docs/worker-cpu.md`: pass when p99 is under 8 ms with no error 1102).

**Bundle, measured with Wrangler's own build** (`wrangler deploy --dry-run`, Wrangler 4.169.1, uploads nothing):

| Build | Size | gzip |
|---|---|---|
| Before (`f1fb0eb`) | 143.88 KiB | 41.62 KiB |
| After, library loaded with a dynamic `import()` (as built) | 1004.57 KiB | 187.09 KiB |
| After, the same with a static import (comparison only) | 875.35 KiB | 176.69 KiB |

Free plan limit: 3 MB compressed. The dynamic import is larger because a namespace `import()` keeps code a static
named import would tree-shake away.

**Does the dynamic import defer evaluation under Wrangler bundling? Yes.** Wrangler's output wraps the library in
lazy `__esm` init blocks that run on the first passkey route. Parsing still happens at startup. Import time of each
Wrangler bundle in a fresh Node process (V8, median of 25; a local proxy for isolate startup, not workerd's):
before 6.2 ms, dynamic 13.6 ms, static 20.7 ms. So the dynamic import roughly halves the added startup cost, for every
isolate, player traffic included. (Windows CPU counters tick in about 15 ms steps, so wall medians are reported.)

**CPU, the library alone** (`tests/cloud/wa_lib_bench.mjs`, Node V8, 300 calls after a warm up, no D1): ES256
authentication 0.21 ms, RS256 authentication 0.16 ms, ES256 registration 0.16 ms, RS256 registration 0.05 ms per call.

**Not CPU time, see `docs/worker-cpu.md` (found Dec 28 2026: these figures contain waiting).**
**CPU, whole requests in workerd** (`tests/cloud/cpu_bench.mjs`, V8 profiler busy time of the worker isolate, local
D1, average of 20; includes local binding and tracing overhead):

| Request | Isolate ms | For comparison |
|---|---|---|
| passkey options (authenticate) | 6.99 | admin mark handled 7.56 |
| passkey step-up verify, ES256 | 14.89 | full sign-in 16.36, sync push of 50 builds 15.58 |
| passkey step-up verify, RS256 | 13.04 | sign-in callback alone 7.87 |
| admin overview, with the Access token and step-up checks | 3.24 | GET /api/session 0.65 |

The per-function breakdown of the verify request is dominated by local D1 binding and tracing functions, with the
library's CBOR decoding and signature check under a millisecond; the library alone is about 0.2 ms. The verify
request runs 9 D1 statements. **Whether its billed CPU stays under 8 ms p99 is unknown until staging**, like the
sign-in and sync push routes that also measure above 10 ms locally. A step-up happens once per admin session (at most
every 15 minutes), never on player traffic. If staging shows it too high, the cheap lever is fewer statements in the
verify request (rate limit counters, audit), not paid infrastructure.

**D1 statements per request** (`tests/cloud/wa_d1_count.mjs`, local): register options 10, register verify 11,
status 5, authenticate options 6, authenticate verify 9, admin overview 10 (9 before: the step-up check adds one
indexed read per protected admin request), admin events 4, player `/api/session` 2 (unchanged). A step-up costs 15
statements across its 2 requests.

**Requests:** 2 per step-up (options, verify), at most one step-up per admin session; 2 per enrollment; player
traffic unaffected.

## 12. The attested audience path: retired in this change

Removed: `policyMfaConfirmed`, the drift check, its cache, `mfaEvidenceLabel`, the `mfaEvidence` field, and the
`ACCESS_POLICY_CHECK_TOKEN` / `ACCESS_ACCOUNT_ID` / `ACCESS_APP_ID` / `ADMIN_AUD_ATTESTED_MFA` settings and their
documentation. `admin_tests.mjs` section 6 and `webauthn_tests.mjs` section 1 show that `ADMIN_AUD_ATTESTED_MFA =
"true"` with the old settings and a perfect `amr` still gets `webauthn_required`, with no Cloudflare API call. After
live acceptance: confirm `wrangler secret list --env staging` shows neither old secret (they were never set).

## 13. Tests

- `tests/cloud/webauthn_tests.mjs` (87 checks): the gate (every protected route, exemptions, amr and the old flag), enrollment
  (no, wrong, other owner, other environment, expired, long lived, wrong kind, unset, reused code; code changed
  mid-ceremony; concurrent use), registration and assertion checks (origin, RP ID, type, frames, malformed data,
  missing UV, missing UP, wrong key, unknown or other owner's credential), challenges (never issued, expired,
  replayed, other session, other Access identity, other purpose, concurrent), counters and passkey kinds, binding
  (lifetime, new sign-in, other Access identity, account switch, end all, logout, device revocation, expiry),
  removal (last, concurrent, ends step-ups, revocation during verification), recovery (confirmation, wrong kind,
  failure changes nothing, success, spent), restore, rate limits, players untouched, and section 12, races at the
  final write (a seam right before each write, real local D1): End passkey sessions before or during a check,
  logout, loss of freshness and an account switch mid-check, a step-up ended or the session gone while a second
  passkey is being added (code left unspent), a code spent at the last moment (rolled back), removal after or during
  End passkey sessions, removal racing a recovery, a recovery going stale before its write.
- `tests/cloud/webauthn_workerd_tests.mjs`: ES256 and RS256 inside workerd.
- `tests/e2e_cloud_admin.py`: the dashboard in Chromium against the bundled worker in workerd, a virtual USB security
  key enrolled with the code and used for the step-up.
- `tests/cloud/admin_tests.mjs`, `api_tests.mjs`: the Access checks and the gate order, now ending in the step-up.
- By hand: `tests/cloud/cpu_bench.mjs` (it had passkey scenarios until Dec 28 2026; the corrected bench has none), `tests/cloud/wa_d1_count.mjs`.

## 14. Live acceptance (owner present, after a separate deployment approval)

See `docs/staging-setup.md` section 5, "Admin passkeys". Pass when: a session without a passkey gets
`webauthn_required` on data; the first passkey (a phone passkey over QR, or a YubiKey with its PIN) enrolls with a
code; a second, different authenticator enrolls with a second code after a step-up; each one steps up on its own; an
expired and a reused code are refused; removing one works with a passkey prompt and the last one cannot be removed;
a recovery drill with a recovery code replaces both; the dashboard labels synced and device bound correctly; the
code secret is deleted afterwards; verify CPU p99 under 8 ms in the Cloudflare dashboard (`docs/worker-cpu.md`).

## 15. Before production: enrollment ergonomics (requirement recorded, not implemented)

Staging acceptance (Dec 1 2026) worked exactly as designed — a one-time code the owner sets with `wrangler secret
put`/`delete`, typed only at Wrangler's own prompt — but confirmed it in practice as the owner's **only** path to
add or recover a passkey, including every *routine* addition, not only disaster recovery. The owner asked that
this be improved before production, while keeping every existing security property. Recorded here as a
requirement for a later round; nothing below is built.

- **A backend-generated, cryptographically secure, short-lived, single-use enrollment authorization that needs no
  manual secret.** The Worker itself issues the one-time authorization (still short-lived, still single-use, still
  bound to the owner, the environment, the session and the exact challenge it authorizes — the same properties
  `ADMIN_WA_ENROLL_CODE` has today), rather than the owner typing a value only a fresh `wrangler secret put` can
  produce.
- **Adding a passkey through the admin dashboard itself, after a fresh step-up with an existing passkey.** Once
  the owner has one passkey and is freshly verified with it, enrolling another should need no terminal at all —
  only a dashboard action, the same freshness guarantee the current second-passkey rule already enforces
  (`RECENT_MS`), carried by the backend-issued authorization above instead of a new secret.
- **No manual PowerShell or `wrangler secret` command for routine enrollment.** The command-line path becomes the
  exception, not the normal way to add a passkey.
- **Streamlined initial enrollment and disaster recovery, each with its own, independent owner authorization.**
  The very first passkey (no existing one to step up with) and full recovery (every passkey gone, or doubted) are
  the two cases that cannot bootstrap from an existing passkey's step-up; today both share one mechanism
  (`ADMIN_WA_ENROLL_CODE`, `wa1.e.` vs `wa1.r.`). The requirement is for each to keep a review-grade, owner-only
  authorization step of its own — not necessarily the same mechanism as each other, and not weaker than today's.
- **Every existing security property preserved exactly:** the generation check and every other final-write
  predicate (section 27's design, hardened in review rounds 16–17), the one-time, atomically consumed challenge,
  the counter compare-and-swap, revocation and recovery semantics, and the full audit trail. This is a change to
  *how* an authorization is obtained and delivered, never to what it is checked against or how it is spent.

Not yet decided: the exact mechanism for the backend-generated authorization (a signed, time-boxed token issued
through an already-authenticated dashboard action; a short-lived link; something else), and whether first
enrollment and recovery end up sharing one bootstrap mechanism or two separate ones. Both are design questions for
the round that takes this up, not settled here.
