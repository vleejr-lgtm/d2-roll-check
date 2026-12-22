# 05M backlog (requirements only, nothing implemented)

From the 05L staging releases:
1. **Server build stamp validation.** Before any deployment, an automated check must confirm that the built bundle contains the intended build id and fail the deploy otherwise. The `abdf0f0-1` staging deploy lacked the `D2CC_BUILD` definition, so the server recorded no build.
2. **Strict deploys only.** Deploys use `--strict`, `--tag` and the build definition; a script should refuse to run without them.
3. **Secure staging credential storage.** Done within its scope (05M M17, PR 128 merged `3ab79ab`, owner acceptance Dec 14 2026): the staging API key is retrieved from a DPAPI protected, audited store (`docs/m17-staging-secret-retrieval.md`). The original text said the key existed only as a git ignored generated file in one worktree; that is no longer the case for the staging API key. Other secret types are not onboarded, and the limits in that document remain.
4. Keep: key fingerprint check (staging `548353c7609e`, production `d546160c4f8e`), `WRITES_ENABLED` `"false"` check, no pending migrations check, unauthenticated requests redirect to Access.

From the 05L release (Dec 7 2026):

5. **Live smoke check coverage.** `tools/ops/smoke.py` does not open `loadouts.html`, `loadouts.html#optimizer` or `migrate.html`. Add them. They were checked by hand at release with no script errors.

## Loadout quick actions on Characters (owner request, 2026-12-22)

**Backlog only. Not part of Phase 1. Recommended: Phase 4 or a later approved UI/UX milestone.**

Contextual action menus on the Warlock, Hunter, Titan and Vault column headers of the Characters inventory page:

- that character's saved loadouts, and the account wide saved builds from the Vault header
- in-game loadout slot previews, shown apart from D2 Command Center's own saved builds
- search and filter, a Manage loadouts shortcut, create and edit through the functions that already exist
- missing item and availability indicators
- desktop and phone

Requirements: keep the black and gold identity; reuse the existing loadout code (`loadouts.js`, `gameloadouts.js`,
`applyloadout.js`) rather than a second implementation; every change keeps today's authorization, review and
confirmation steps.

## Cache provenance measurement (deferred from 05M Phase 1, 2026-12-22)

Not built. Record mint newer, same or older per `CF-Cache-Status` word, and `Age`, separately for profile and item
reads, plus per read and body time in the preflight (`worker/app/src/timing.js`, `core.js`, Browser Diagnostics).
Measurement only. See `05m-phase1-plan.md` section 3. Needs its own pull request and approval.
