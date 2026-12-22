# 05M Phase 1: handoff for a fresh session (Dec 21 2026)

Read this first. Full history: `docs/cloud-write-phase1.md` (every correction round in detail), project
memory `05m-phase1-staging-write-acceptance.md`. This page is the short version for picking the work back up.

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
