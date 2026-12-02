# 05I: WebAuthn step-up for the admin dashboard (design proposal)

Status: **proposal for independent architecture approval. Nothing here is implemented, migrated, provisioned or
deployed.** PR #79 stays a draft; `ADMIN_AUD_ATTESTED_MFA` stays unset. Written Dec 1 2026 against `312d723`.

Goal: the admin routes (`/admin*`, `/api/admin*`) accept a request only when the Worker itself has verified a
WebAuthn assertion, with user verification, from a credential the owner enrolled, bound to this session. That is
evidence that *this login* completed a second factor, which neither the Access `amr` claim (empty for Independent
MFA, `docs/05i-checkpoint-5-review.md` section 21) nor the attested audience path (configuration evidence only,
section 25) can give.

## 1. What stays, what changes

Kept, unchanged, in this order (`worker/app/src/admin.js` `requireAdmin`):

1. Cloudflare Access in front of `/admin*` and `/api/admin*`, with Independent MFA at the edge (staging-setup 3b).
2. Server session (401), `ADMIN_BNET_IDS` allow list (403 `not_admin`), fresh Bungie sign-in within 15 minutes
   (`FRESH_MS`, 403 `fresh_signin_required`).
3. The signed Access token: RS256 from the team's keys, issuer, `aud === ACCESS_AUD`, `type: app`, an allowed
   e-mail, issued within the hour (`access.js` `verifyAccess`, structural part). Missing or invalid: 403.

Added, last, and mandatory for every admin data and action route:

4. **WebAuthn step-up** (403 `webauthn_required`): the session row carries a step-up made with an active
   credential of this owner, for this RP ID, within the step-up window, and bound to the same Access identity.

Changed: `amr` and the attested audience path stop being authorization inputs. `verifyAccess` keeps every check
in item 3 and drops its MFA branch: an `amr` of `mfa`/`hwk`/`swk` no longer substitutes for step 4, and nothing
does. `amr` may still be shown on the dashboard as a fact. Section 12 retires the attested audience code.

Exempt from step 4 only (still behind items 1 to 3): `GET /admin/`, `/admin/app.js`, `/admin/app.css` (static,
no data) and the step-up and enrollment endpoints in section 6, which cannot require what they create.

## 2. Library

**`@simplewebauthn/server` 14.1.0** (MIT, published Nov 6 2026), server side only. Verified from the package
itself, not only its docs:

- Workers: the README lists "Cloudflare Workers"; the published `esm` build has no `node:` imports and uses
  `globalThis.crypto` (WebCrypto) for signature checks. The docs' tested targets are Node 22+ and Deno 2.4+, so
  Workers support is **claimed, not in their test matrix**: our own tests run it under workerd (miniflare), and
  live acceptance (section 11) covers the real runtime.
- Defaults read in the 14.1.0 source: `requireUserVerification = true` in both verifiers; `requireUserPresence =
  true`; `attestationType: 'none'`; `timeout: 60000`; default algorithms EdDSA, ES256, RS256; the server
  generates the challenge. Counter: throws when `(counter > 0 || stored > 0) && counter <= stored`.
- Assurance: **no published third-party audit found.** Self-run FIDO conformance (Conformance Tools 1.3.4, "160
  passes and zero failures", from v0.7.0; a self validation, not a certification). Security fixes are published
  as GitHub Security Advisories (two in the 13.x/14.x line). Single maintainer, not open to outside
  contributions. "Audited where available": none is available for any of the Workers-capable options.
- Alternatives considered: `passwordless-id/webauthn` (dependency free, lists Workers, no conformance or audit
  statement found), `@oslojs/webauthn` (parsing only, signature verification not its job: we would compose the
  crypto ourselves, which this design forbids). SimpleWebAuthn is the most widely used and the only one with a
  conformance claim.
- Cost of that choice: 10 runtime dependencies (`@peculiar/*` ASN.1 and X.509, `reflect-metadata`, a CBOR
  parser), 25 packages in all. Pinned exactly in `worker/app/package-lock.json`, `npm ci` only, reviewed on
  upgrade like miniflare. `reflect-metadata` installs a global `Reflect` polyfill in the Worker.

Browser side: no library. The admin script calls `navigator.credentials.create` / `get` with options parsed by
`PublicKeyCredential.parseCreationOptionsFromJSON` / `parseRequestOptionsFromJSON` and sends `credential.toJSON()`.
Where a browser lacks those (checked at acceptance), a small base64url conversion of the same fields, no
cryptography. The admin page's CSP (`script-src 'self'`, no inline) is unchanged.

## 3. Authenticators

| Option | Value | Why |
|---|---|---|
| `rpID` | the exact `APP_ORIGIN` hostname (`adminHost()`, already in `access.js`) | never a parent domain; `workers.dev` is a public suffix |
| `expectedOrigin` | exactly `APP_ORIGIN` (one string) | no subdomains, no related origins |
| `expectedType` | `webauthn.create` / `webauthn.get` | |
| `crossOrigin` | refused by our code when `clientDataJSON.crossOrigin === true`, before the library is called | 14.1.0 accepts it when `topOrigin` is absent (a Safari allowance) and the registration verifier does not look at it; a JSON field check, no cryptography |
| `userVerification` | `required` in options, `requireUserVerification: true` in verify (explicit) | PIN, biometric or Windows Hello every time |
| `attestationType` | `none` | no attestation trust decisions to maintain |
| `supportedAlgorithmIDs` | `[-7, -257]` (ES256, RS256) | ES256: passkeys and security keys; RS256: Windows Hello on many TPMs. EdDSA left out until tested on Workers |
| `residentKey` | `preferred` | we always send `allowCredentials`, so discoverable keys are not needed |
| attachment / hints | none | Windows Hello, phone passkeys over hybrid (QR) and USB/NFC keys all offered |
| `excludeCredentials` | this owner's active credentials | no double enrollment |
| `timeout` | 60 s | |

Compatibility notes: a hardware key needs a FIDO2 PIN set (UV is required). Synced passkeys (iCloud Keychain,
Google Password Manager) report `credentialBackedUp`, usually counter 0, and extend trust to that cloud account.
**Owner decision:** allow synced passkeys (recorded and shown as "synced") or require device bound credentials
only. This proposal allows both and shows the type.

## 4. Data (migration `0003_admin_webauthn.sql`, proposed text, not created)

```sql
-- one random WebAuthn user handle per admin, never the Bungie id
CREATE TABLE admin_wa_users (
  bnet_id     TEXT PRIMARY KEY,
  user_handle TEXT NOT NULL UNIQUE        -- 32 random bytes, base64url
);
CREATE TABLE admin_wa_credentials (
  cred_id      TEXT PRIMARY KEY,          -- base64url credential id
  bnet_id      TEXT NOT NULL,
  rp_id        TEXT NOT NULL,             -- the RP ID it was made for; only the current RP ID is ever used
  public_key   TEXT NOT NULL,             -- COSE key, base64url (public, not a secret)
  alg          INTEGER NOT NULL,
  counter      INTEGER NOT NULL,
  transports   TEXT NOT NULL,             -- JSON list as reported
  device_type  TEXT NOT NULL,             -- singleDevice | multiDevice
  backed_up    INTEGER NOT NULL,
  nickname     TEXT NOT NULL,             -- owner chosen, 1-40 printable characters
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at   INTEGER                    -- soft removal: kept for the audit trail, never usable again
);
CREATE INDEX admin_wa_cred_owner ON admin_wa_credentials (bnet_id, rp_id);
CREATE TABLE admin_wa_challenges (
  challenge_hash TEXT PRIMARY KEY,        -- SHA-256 of the challenge
  session_hash   TEXT NOT NULL,           -- sessions.id_hash of the session that asked
  purpose        TEXT NOT NULL,           -- authenticate | register | remove
  bound          TEXT,                    -- for remove: the credential id it authorizes
  expires_at     INTEGER NOT NULL
);
-- one-time enrollment codes already used (section 7), by hash
CREATE TABLE admin_wa_codes_used (code_hash TEXT PRIMARY KEY, used_at INTEGER NOT NULL);
-- the step-up lives on the session row, so every existing way a session ends also ends it
ALTER TABLE sessions ADD COLUMN wa_at INTEGER;        -- when the step-up was verified
ALTER TABLE sessions ADD COLUMN wa_cred TEXT;         -- which credential
ALTER TABLE sessions ADD COLUMN wa_sub TEXT;          -- hash of the Access token's iss + sub at that moment
```

Session binding reuses `sessions`: logout, logout everywhere, device revocation, disconnect, account deletion,
idle and absolute expiry all delete the row, so the step-up dies with it, with no new code path. `readSession`
already loads the row (`SELECT *`), so checking the step-up costs **no extra D1 query** per admin request.

Step-up valid while all hold: `wa_at` within 15 minutes and the session still fresh (so in practice the admin
session ends with Bungie freshness, as today); `wa_cred` set; `wa_sub` equals the hash of the current Access
token's `iss` and `sub` (a different Access identity on the same cookie does not inherit it). Removing or
revoking a credential clears `wa_*` on every session that used it, in the same D1 batch, so no per request
credential lookup is needed. The cron also deletes expired challenges.

## 5. Challenges: expiry, one-time use, replay

- `options` creates 32 random bytes, stores only the hash with the session, the purpose and `expires_at = now +
  90 s` (60 s timeout plus slack). At most 5 pending per session (`limits.js`, existing).
- `verify` reads the challenge out of the response's `clientDataJSON`, then consumes it **before** verifying:
  `DELETE FROM admin_wa_challenges WHERE challenge_hash = ?1 AND session_hash = ?2 AND purpose = ?3 AND
  expires_at > ?4 RETURNING bound`. No row: refused. SQLite runs one statement at a time per database, so two
  concurrent submissions of the same challenge get exactly one row; a failed verification has still burnt it.
- Replay: a captured assertion carries a consumed challenge; a challenge from another session or purpose does not
  match; the library rejects a non-increasing non-zero counter (possible clone: refused, audited
  `counter`, the credential is **not** auto-revoked, the owner decides). Counter 0 authenticators rely on the
  challenge alone, as the spec intends.

## 6. Endpoints (all under `/api/admin/wa/`, so Access, the admin gate, CSRF header and origin checks apply)

| Route | Needs step-up | Does |
|---|---|---|
| `POST options` `{purpose}` | no | authenticate: `allowCredentials` = active credentials for this RP ID; register: needs a valid enrollment code first (section 7) |
| `POST verify` `{purpose, response, code?, nickname?}` | no (it is the step-up) | consumes the challenge, verifies, then: authenticate sets `wa_*` on this session; register stores the credential |
| `GET credentials` | yes | nickname, type, synced, created, last used. Never public keys |
| `POST remove` `{cred, assertion}` | yes, plus a fresh assertion bound to that removal | refuses removing the last active credential |
| `POST revoke-stepups` | yes | clears `wa_*` on every session of this owner (forces a new step-up everywhere) |

Rate limits (existing `limit()`): options 10 per minute per session, verify 10 per minute per session and 30 per
hour per admin; failures audited.

## 7. Enrollment: owner only, out of band

The danger is someone with the owner's ordinary session, or with script running in the owner's tab, adding their
own credential. A registration response cannot prove *whose* device made it (a software authenticator can write
any origin into `clientDataJSON`), so possession of a session is never enough to enroll.

**Every credential addition needs a single-use enrollment code that only the Cloudflare account can set:**

- The owner generates `v1.<expiry unix seconds>.<43 random base64url characters>` locally and runs
  `wrangler secret put ADMIN_WA_ENROLL_CODE --env staging` (a deployment, section 24.2 of the review). Expiry at
  most 1 hour ahead; the Worker refuses an expired, malformed or already used code (`admin_wa_codes_used`).
- `register` options and verify both require: the full gate in section 1 items 1 to 3; the code (constant time
  compare); for a second or later credential also a step-up within the last 5 minutes. The code is consumed in
  the same D1 batch that stores the credential.
- The owner then deletes the secret (`wrangler secret delete`). Even if forgotten, the code is spent and expires.
- First enrollment: enroll **two** authenticators in that window if possible (for example Windows Hello and a
  security key or phone), each needing its own code, or one code then a second code for the backup.
- What this defeats: a stolen session, a player account, an XSS payload, a forged registration: none can obtain a
  code, because only `wrangler secret put` on the owner's Cloudflare account creates one.

## 8. Recovery (lost every authenticator)

Same mechanism, never a weaker one: the owner sets a code with mode `recover`
(`v1r.<expiry>.<random>`). It works only with the full gate in section 1 items 1 to 3 (Bungie sign-in,
allow list, Access with Independent MFA), and on success it **revokes every existing credential and clears every
step-up**, then enrolls the new one; audited `admin_wa_recover`, and the dashboard shows "Recovered on ..." until
dismissed. There are no recovery codes stored anywhere and no path that skips Access or the Bungie sign-in. The
root of trust is the owner's Cloudflare account, which can already deploy any code, so this adds no new authority.

## 9. Environments and domains

- Staging and production are isolated three ways: separate D1 databases, separate secrets (enrollment codes are
  per environment), and the WebAuthn scope itself: credentials are bound by the browser to the RP ID, and the
  Worker uses only credentials whose stored `rp_id` equals the current one.
- Custom domain migration: changing `APP_ORIGIN` changes the RP ID, so every old credential stops being offered
  or accepted (by the browser and by `rp_id`). Procedure: deploy the new origin, set an enrollment code, enroll on
  the new domain through the full gate, confirm, then mark the old-RP credentials revoked. Related Origin
  Requests are **not** used (one origin, one RP ID).

## 10. Same-origin XSS and session protections

The player site and the admin dashboard share one origin. A script injected into any player page can call
`/api/admin/*` with the owner's cookies and read the CSRF value, so **WebAuthn does not stop script that rides an
already stepped-up session**, and it can trigger an OS passkey prompt the owner might approve. Measures:

- Bounded exposure: step-up only in a fresh session (at most 15 minutes), bound to the Access identity; the admin
  dashboard reads counts and events only, never player data (`adminapi.js`, unchanged).
- What script cannot do: enroll a credential (needs the out-of-band code, section 7), remove one silently (needs
  a fresh assertion bound to that removal, so an OS prompt; the last one cannot be removed), recover (code).
- Kept: strict admin CSP, `frame-ancestors 'none'`, `__Host-` HttpOnly session cookie, origin and CSRF checks.
- Residual, named: script with a live step-up can perform the one admin write (mark a patch note handled) and read
  the dashboard. **Stronger, optional later:** serve the admin dashboard from its own origin (a second Worker
  hostname, free), so player-page script is cross origin. Not proposed for this change.

## 11. Free tier (estimates unless marked measured)

- **Bundle, measured** (esbuild, ESM, the four functions only, Dec 1 2026): 683,247 bytes unminified (126,923
  gzip), 326,939 minified (90,337 gzip). Today's Worker bundle: 143,291 bytes (measured, `server.mjs --bundle`).
  So roughly 5 to 6 times larger unminified; far below the Free plan's 3 MB compressed limit.
- Startup: every isolate parses the larger bundle, player traffic included. **Estimate**: low milliseconds. To
  keep evaluation off player requests, load the library with a dynamic `import()` from the WebAuthn routes only;
  measure startup before and after with `cpu_bench.mjs` during implementation.
- CPU per verify, **estimate**: one ES256 or RS256 WebCrypto verify plus CBOR/ASN.1 parsing, well under the 10 ms
  Free limit; to be measured locally (`cpu_bench.mjs`) and then on staging.
- D1 per step-up, estimate: options 2 writes (limit, challenge); verify 1 delete-returning, 1 read (credential),
  1 batch of 2 writes (counter and last used, session), 1 audit insert. About 6 statements once per admin
  session. Per admin data request after step-up: **0 extra** (section 4).
- Requests: 2 per step-up (options, verify), a few per enrollment. Admin traffic only.

## 12. Retiring the attested audience path

It has never been enabled anywhere. Leaving it in place beside WebAuthn would be a second, competing mechanism.

1. The WebAuthn change makes step-up the only second factor decision (section 1): neither `amr` nor
   `ADMIN_AUD_ATTESTED_MFA` can authorize anything from that commit on.
2. **Recommended:** delete in that same change `policyMfaConfirmed`, `runDriftCheck` and helpers, the drift cache,
   `mfaEvidenceLabel`, the `ACCESS_POLICY_CHECK_TOKEN` / `ACCESS_ACCOUNT_ID` / `ACCESS_APP_ID` /
   `ADMIN_AUD_ATTESTED_MFA` documentation, and section 6 and 7 of `admin_tests.mjs`, replaced by one regression
   test: with `ADMIN_AUD_ATTESTED_MFA = "true"` and a perfect `amr`, a request without step-up is refused.
   Alternative if the reviewer prefers: keep the code unreachable until live acceptance, then delete. Either way
   it is never re-enabled; if WebAuthn fails acceptance, the dashboard stays closed, as it is today.
3. After live acceptance: confirm `wrangler secret list --env staging` shows neither secret; if the read token was
   ever created, delete it in the Cloudflare dashboard.

## 13. Tests

Targeted, in a new `tests/cloud/webauthn_tests.mjs` (real worker modules, local D1, a software authenticator in
the test only, ES256 and RS256 keys), each a negative test with its positive control:

- Gate: no step-up refused on every data and action route; static page and step-up endpoints reachable; step-up
  needed even with `amr: ['mfa']` and with `ADMIN_AUD_ATTESTED_MFA = "true"`; player session, not allow listed,
  stale sign-in, missing or wrong-audience Access token all refused before any WebAuthn work.
- Verify: UV flag missing refused; UP missing refused; wrong origin, wrong RP ID hash, wrong type, cross-origin
  `clientDataJSON` refused; unsupported algorithm refused; unknown, revoked or other-RP credential refused.
- Challenges: expired, reused, other session, other purpose, concurrent double submit (exactly one wins), challenge
  burnt by a failed verification.
- Counter: non-increasing non-zero counter refused and audited; counter 0 accepted.
- Binding: step-up does not survive logout, logout everywhere, device revocation, expiry or a new sign-in; a
  different Access `sub` on the same cookie refused; credential removal clears its step-ups.
- Enrollment: no code, wrong code, expired code, reused code, malformed code refused; a stepped-up session alone
  cannot enroll; second credential needs code and a recent step-up; `recover` revokes all and clears step-ups.
- Removal: needs a fresh bound assertion; last credential refused.
- Audit: every outcome writes a fixed type and outcome, never a credential id or key.
- Existing suites unchanged: `admin_tests.mjs` sections 1 to 5, `auth_tests.mjs`, `sessions`.

Live acceptance on staging (owner present, after a separate deployment approval): enroll Windows Hello in Edge or
Chrome on the owner's PC; enroll a backup (security key with PIN, or a phone passkey over QR); step-up with each;
confirm a session without step-up gets `webauthn_required`; remove the backup with an assertion; recovery drill
with a `recover` code; confirm an expired and a reused code are refused; confirm the dashboard labels synced
passkeys; read CPU time for the verify route in the Cloudflare dashboard (p99 under 8 ms, the project's existing
bar, `docs/worker-cpu.md`).

## 14. Decisions requested

1. Approve this architecture (sections 1 to 11).
2. Synced passkeys allowed, or device bound only (section 3).
3. Delete the attested audience code in the WebAuthn change (recommended) or after live acceptance (section 12).
4. Admin on its own origin later (section 10): yes, as a separate future item, or no.
