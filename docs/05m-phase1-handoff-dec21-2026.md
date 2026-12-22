# 05M Phase 1: handoff for a fresh session (Dec 21 2026)

Read this first. Full history: `docs/cloud-write-phase1.md` (every correction round in detail), project
memory `05m-phase1-staging-write-acceptance.md`. This page is the short version for picking the work back up.

## Update: API compatibility pass (open PR, not merged or deployed)

- Staging `4d34b0bb`: **served build confirmed** by the owner, `-ReadBackOnly -ServedBuild 4d34b0bb` exit 0.
  This supersedes the "not yet confirmed" line below.
- Branch `fix/05m-phase1-api-compat` carries PR #176's documentation plus the corrections in
  `docs/cloud-write-phase1.md`, "API compatibility pass" (restricted Postmaster items, #175, findings A to F).
  PR #176 is superseded by it; the owner closes #176 or merges it first.
- Acceptance checklist and release gates: same section.
- The pre-merge review's five blockers are corrected on the same branch (same document, "Pre-merge review";
  `tests/e2e_cloud_write_safety.py`). Non-blocking follow-ups: issue #178. Current head and checks: PR #177.

## Update: PR #173 merged and deployed to staging

This section supersedes the identifiers, the PR #173 row and "Next authorized task" below.

- PR #173 squash-merged from head `70b4f6130a8764eff64eb42b1b81041e563d8cda`. **`main`:**
  `4d34b0bbbb49c920f8bb063e377c4313f433ce12`. On that commit, Page tests and Security checks passed (dependency
  review does not run on a push).
- **Staging:** deployed build `4d34b0bb` with `deploy-staging.ps1`; Worker version
  `43566793-49f0-4d43-8e17-fbd28021c318`. Exit 21: Wrangler's read-back matches, **the served build id is not
  yet confirmed in the admin console**. Then run
  `.\tools\deploy\deploy-staging.ps1 -Build 4d34b0bb -ReadBackOnly -ServedBuild 4d34b0bb`.
- Rollback target (build `a018e0a8`): Worker version `96beb4da-c38b-454f-b3c2-ef0739e57da3`.
- **Production-write release blocker:** issue #175 (a held item cannot be released on cloud builds).
- Production is untouched: Pages stays disabled, production writes stay off.

### Live acceptance checklist (owner, staging)

1. The admin console shows Build `4d34b0bb`.
2. Lock, then unlock an item: each card reaches Verified.
3. Move an item from the vault to a character and back: each reaches Verified, or shows Unconfirmed and settles
   after Reload without anything moving twice.
4. Move an item between characters: one card for the whole move, ending Verified.
5. Equip an item, then restore the original: both Verified.
6. Pull from the Postmaster, if an eligible item is there.
7. A Verified floating card leaves after about 5 seconds and stays in Activity. It covers no controls on a
   phone and hides while a dialog or drawer is open.
8. Locked items show a solid padlock, unlocked ones an outline. A noted item shows the note mark on Vault and
   Characters.
9. An ornamented item shows the original on hover. "Show original icon" switches both ways by keyboard and by
   tap, on My Weapons and Armor Triage.
10. With in-game changes off, a change is refused with "Nothing was sent".

If the "Bungie never confirmed" notice appears, that item will stay blocked in that browser (#175). Do not try
to trigger it.

## Where things stand

**Phase 1 (cloud-mode live writes on staging: transfer, equip, lock/unlock, Postmaster pull) has live
acceptance evidence for all four core operations**, including the previously-deferred Postmaster retrieval
(Nameless Midnight, Warlock 2/21 → 1/21, confirmed both in-game and in D2 Command Center). This is basic
retrieval only — bulk retrieval and other special engram scenarios are not validated and are not claimed.

**The remaining gate before Phase 1 is fully accepted is: merge of PR #173 (below) and final staging
validation of its own changes.** Before production writes are enabled, the blocked-item recovery finding
(`docs/cloud-write-phase1.md`, "Open finding") also needs a decision. No further live acceptance testing of the four core operations themselves
is needed; that evidence is in.

## Exact identifiers

- **Production:** GitHub Pages, `https://vleejr-lgtm.github.io/d2-roll-check/`. `pages.yml` ("Deploy site")
  is **`disabled_manually`** — owner-initiated, approved, intentional (Dec 19 2026). Do not re-enable,
  redeploy, or call `gh workflow enable` on it until the owner says otherwise. Production's own Worker/D1
  migration prep (separate from this) is tracked in project memory
  `production-cloudflare-migration-prep-dec19.md` — pre-M06 priority, nothing deployed yet.
- **Staging:** Cloudflare Worker `d2rc-app-staging` at `https://d2rc-app-staging.d2commandcenter.workers.dev`.
  Served build **`a018e0a8`** (full SHA `a018e0a8c912061af5defd9db8fe33a9b270babe`), owner-confirmed in the
  admin console, `-ReadBackOnly -ServedBuild a018e0a8` exit 0. `WRITES_ENABLED=true` on staging only.
- **`main`:** `a018e0a8c912061af5defd9db8fe33a9b270babe` (PR #172 merged). Bungie key fingerprints: see
  `bungie-key-environment-mapping` memory / `CLAUDE.md`'s own table — production `d546160c4f8e`, staging
  `548353c7609e`, never cross them.

## Open and merged PRs (this stretch)

| PR | State | What |
|---|---|---|
| #167–#170 | merged | 05M Phase 1 server allowlist, `WRITES_ENABLED=true` on staging, consent-toggle fix, lock icon/cross-tab refresh/wording |
| #172 | merged, `a018e0a8` | Transaction cards, ornament-aware icons, visible engrams; three source-review correction rounds folded in before merge |
| **#173** | **open, awaiting owner merge authorization** | Transaction reconciliation on both read paths (the cloud path was added in the fourth correction round; the earlier version was inert on Worker builds), floating-card lifecycle, overlay guard, solid lock icon, note indicator, ornament hover and toggle. Exact head: see the PR. |

**Do not merge #173 without the owner's explicit go-ahead in a fresh session**, even though CI is green — the
instruction that opened it said to hold for review.

## What PR #173 actually does (read `docs/cloud-write-phase1.md`'s "Third correction round" section for detail)

- **Fourth round first:** `cloud/cloudmode.js` replaces `bungie()`, so anything hooked inside core.js
  `bungie()` does not run on staging or production unless cloudmode calls it too. Test such changes on the
  built site (`tests/e2e_cloud_txn_reconcile.py`).
- `core.js` `reconcileTxns()`: every write stamps its card with the exact expected Bungie body; any later
  ordinary GET (manual refresh, the page's own scan) reconciles a still-open card via the same trusted
  `holdShown()` already used elsewhere — never a new request, never resent. Only the most recent card per
  item instance is ever reconciled.
- `stream.js`: verified cards auto-dismiss from the floating view after ~5s (Activity record untouched);
  unconfirmed cards with no specific error explain themselves; the drawer-overlap guard is generalized to
  any `.modal`, the Postmaster drawer, a `uiConfirm()` dialog, or the mobile nav drawer.
- `rating.js` / `theme.css`: `lockIcon()` draws a solid filled body when locked; a shared read-only note
  indicator (`noteForShared`/`noteMark`) extends to Vault and Characters (My Weapons/Armor Triage's existing
  full notes editor is untouched); `ornAttrs()` + one delegated listener reveals the original icon on hover,
  with an explicit keyboard/touch toggle button in the two item-detail views.
- Two regressions found and fixed while testing (not reported by the owner): an unconditional
  `document.addEventListener` crashed Node-vm-based unit test harnesses; `#txnFloat` was missing
  `pointer-events:none` and, on mobile, genuinely overlapped `character.html`'s `#cMode` buttons — fixed by
  anchoring the mobile variant to the bottom, matching `#noticeStack`'s own convention.
- Tests: `tests/e2e_txn_reconcile_p1.py`, `tests/e2e_cloud_txn_reconcile.py`, `tests/e2e_ornament_toggle.py`. `tests/e2e_txn_ornament_engram.py`'s own
  account-isolation assertion was updated — CI caught that it had gone stale against the new reconciliation
  feature (a card stuck mid-flight through an account switch is now *expected* to resolve via a later read
  once genuinely back on the owning account; the old assertion predated that feature).

## Known limitations, honestly tracked (not blockers)

- **Ornament coverage:** confirmed for weapon ornaments (Ace of Spades) and the tested Warlock legendary
  helmet. Armor/universal/transmog ornament support is not independently confirmed against Bungie's raw
  data path — the resolver falls back to the base icon safely either way. Loadout Studio's own generic
  `picker.js` is not wired for ornaments (shared by non-inventory choices with no item-instance context).
- **Delayed verification observation:** a transaction card can still show "Verifying..." for a while on a
  live Bungie response delay — this is an observed characteristic of live propagation, not a defect; PR
  #173's reconciliation is the mitigation (self-heals via the next ordinary read), not a guarantee of
  instant confirmation.
- **Bulk/special Postmaster scenarios** (multiple items, special engram types) are not validated — only
  basic single-item retrieval is.

## Security and deployment boundaries (unchanged, still in force)

No OAuth, Cloudflare Access, MFA/passkey, or D1 schema changes have been made in this stretch. No new write
endpoints or allowlist expansion — the four Phase 1 operations are still the only ones. No production
deployment or `pages.yml` re-enablement. Staging deploys only through
`tools/deploy/deploy-staging.ps1`/`build-staging-site.ps1`, never a direct `wrangler` call. See
`CLAUDE.md`'s "Hard rules" and "Bungie API keys per environment" sections for the standing rules; nothing
here overrides them.

## Separately tracked, out of scope here

- **Project Secret Sauce** and **Project Clean House**: not started, not touched. See their own memory
  entries (`ip-review-carry-forward`) for current status.
- **Admin monitoring observations** (scheduled regression monitoring warning, website script monitoring
  warnings, two patch notes awaiting review, one registered staging passkey, unavailable Cloudflare
  request/CPU/storage/cost metrics): recorded as observed, not investigated or acted on this round. Any
  release-relevant monitoring failure among these should be reconciled before production promotion, but
  none of this implies a monitoring/credential/infrastructure remediation project — don't expand into one
  without the owner asking.
- **Milestone 06** and any roadmap expansion beyond Phase 1: not started.

## Next authorized task

None, pending the owner's decision. The owner's stated intent is to begin the next development phase in a
fresh session (possibly with a 1M-context model). Candidates named across this stretch's memory, not yet
authorized:
- Merge and deploy PR #173 to staging, then a final acceptance pass of its own changes specifically
  (reconciliation under a real delay, the mobile layout fix, the ornament hover, the lock icon, the notes
  indicator) — distinct from the four-operation acceptance already done.
- A production clan-beta release plan (named by the owner as a next step, not detailed yet).
- Project Secret Sauce / Project Clean House (separately tracked, no timeline set).

**Do not start any of these without the owner's explicit instruction in the new session.**

## Where to look for more

- `docs/cloud-write-phase1.md` — every correction round in full detail, in order.
- `CLAUDE.md` — project conventions, hard rules, localStorage keys, git workflow, advisor escalation policy.
- Project memory `05m-phase1-staging-write-acceptance.md` — the chronological acceptance record this
  handoff summarizes.
- Project memory `production-pages-downtime-dec19.md` and `production-cloudflare-migration-prep-dec19.md`
  — why production Pages is down and what's prepared for its eventual migration.
- Project memory `ip-review-carry-forward.md` — Secret Sauce / Clean House status.
