# 05I requirements traceability

## The specification

`05I-Cloudflare-Secure-Auth-Sync-DIM-Migration-v2.md`, owned by the project owner. The original file was no longer in
its folder on Dec 1 2026. It was recovered from the attachment in the development session: **165 of 165 lines, with no
truncation or unreadable characters** (SHA-256 of the UTF-8 text with LF line endings:
`080051adc152bdb61d1f068f0e9c0a2f0ee89a11abdada24f2c084e2393b7862`; the file on disk may have differed in line endings,
which cannot be checked). A copy was saved beside the owner's other prompts with the suffix `.recovered.md`. It is not
committed to this public repository. No requirement is known to be missing and none was added.

One input the specification mentions was **never supplied**: the owner's own DIM JSON and weapon, armor and Ghost
exports ("private reference only"). The fixtures are modelled on DIM's source code instead.

Status: **Done** (built and tested locally), **Partial**, **Not done**, **Needs approval** (staging, real accounts or a
setting). "Done" never means deployed or verified in production.

| § | Requirement (summarized) | Status | Where or what is missing |
|---|---|---|---|
| 1 | Local first persistent sign-in, sync, DIM migration; keep identity, protections, optimizer | Partial | built locally; not deployed |
| 1 | Start only after the 05H hotfix is validated | **Overridden by the owner** | 05H signed-in acceptance still open |
| 1 | Isolated branch from fresh main, baseline recorded | Done | `05i-preflight.md` |
| 2 | Preflight and approval before provisioning | Done so far | nothing provisioned |
| 2 | Confirm plan limits, regions, backups, monitoring | Partial | limits in `capacity-and-cost.md`; **data location controls not examined** |
| 2 | Separate local, staging, production configurations | Partial | local only |
| 2 | Versioned migrations with local tests and rollback | Partial | migrations tested; production migration never run |
| 2 | Least privilege deploy token, protected deployment | Needs approval | repository level secrets |
| 3 | Audit OAuth, confidential app, scopes, callbacks | Needs approval | owner's current Bungie settings not verified |
| 3.1 | BFF, same origin, real cookie behaviour | Done (local) | topology B; real cookies in Chromium |
| 3.2 | Code flow, state, session rules, devices, revoke, delete | Done (local) | `authentication.md`; PKCE not documented by Bungie |
| 3.2 | Coordinated refresh | Done (local) | `refresh_tests.mjs` |
| 3.2 | Legacy browser auth migration | Partial | refresh path removed; players sign in again on the new address; no migration run |
| 3.2 | Named proxy, server side write checks | Done (local); writes disabled | parity with the website's plan and review rules **not done** |
| 4 | Versioned sync schema and classification | Done (local) | `cloud-sync.md`, `data-retention.md` |
| 4 | Account partitioning and validation | Done (local) | |
| 4 | Initial preview, conflicts, states, offline | Done (local) | other browsers untested |
| 4 | Incremental, idempotent, tombstones, retention | Done (local) | restore can undo deletions until re-applied (`disaster-recovery.md`) |
| 4 | Protection invariants | Done (local) | |
| 5 | One Import & Migration Center | Done (local) | `migrate.html`; share links stay on the Loadouts page |
| 5 | Inspect DIM schemas and licence | Partial | shapes read at pinned commits; **licence files not found at those commits, not re-verified** |
| 5.1 | All backup categories, preservation, matching, accounts | Done (local) | saved searches kept, not run; **no real export tried** |
| 5.1 | Map settings and preview defaults | Partial | optimizer targets and two assumptions; display preferences have no equivalent |
| 5.2 | Three spreadsheets, worker, limits, reconciliation | Partial | armor stats, energy, set and mods **not compared**; Ghost metadata beyond tags and notes not compared |
| 5.3 | Preview, commit, journal, undo, idempotent | Done (local) | source files are not copied by the app (the player keeps them) |
| 5.3 | Fixtures with large data; native backup | Done | synthetic |
| 6 | SOC 2 aligned controls and ASVS L2 | Partial | `soc2-controls.md`, `asvs-l2.md` (self assessment) |
| 6 | Threat model | Done | `threat-model.md`, not independently reviewed |
| 6 | Encryption and key management | Done in code | none created; platform at rest encryption not verified |
| 6 | Headers, CSRF, validation, rate limits | Partial | gaps: open sign-in, read limit needs a binding, push limit order, styles allow inline |
| 6 | CodeQL, dependency review, secret scan | Partial | dependency review passes since Dec 1 2026 (it was blocked by a repository setting); Gitleaks replaced by the project scanner |
| 6 | ZAP or equivalent | **Not done** | plan in `staging-validation-plan.md` |
| 6 | Security events, alerting | Partial | refusals not logged; no app worker alerts |
| 6 | Privacy notice, export, deletion, procedures | Partial | drafts; not approved; exercises not held |
| 7 | Benchmarks against main | Partial | page starts and migration measured; search, picker, memory, idle CPU, mobile not |
| 7 | Acceptance targets | Partial | startup and page times within targets locally; cloud API latency not measurable locally |
| 7 | Quota and burst tests, recovery objectives tested | **Not done** | estimates only; objectives proposed; one local restore test |
| 8 | Sign-in, devices, sync, migration interface | Done (local) | |
| 8.1 | Settings keeps source health; owner dashboard | Done (local); **owner decision: keep as built** | dashboard not deployed |
| 8.1 | Dashboard sections | Partial | Worker and database metrics, costs and performance history shown as unavailable |
| 8.1 | Step up for privileged actions | Needs approval | Access mocked; `amr` unverified; closed by default |
| 8.1 | Patch note filter | Done | `intel_tests.js` |
| 8.1 | Audit public artifacts | Partial | noted in `admin-operations.md` |
| 8.1 | Runbook and sanitized screenshots | Partial | `admin-operations.md`; **screenshots are produced by tests but not committed** |
| 9 | Test matrix | Partial | local suites; real browsers, devices, staging, drills not done |
| 10.3 | Migration center, dashboard, validation, responsive | Partial | as above |
| 10.4 | Documentation set | Done | this set; `docs/schema`, interoperability documents unchanged |
| 10.5 | Screenshots, diagrams, evidence, checklist | Partial | diagrams and checklists done; **before and after screenshots not committed** |
| 10.6 | Staging and production approvals | Needs approval | not started |
| 11 | Reference sources verified at implementation | Partial | Cloudflare and ASVS read Dec 1 2026; AICPA page unreadable; Bungie wiki behaviour read in preflight |

## Deferred by the owner (not 05I)

Kept for **05L** or another follow up:

- Update a private build from optimizer results; DIM templates to editable private builds; keep weapons, subclass, notes,
  artifact and fashion when armor changes; better mod replacement and energy resolution; clear separation of saving and
  applying.
- **My Weapons gear tier fallback** (`index.html`, `buildItems`): the pattern that reads a tier from a plug name holds a
  control character where a word boundary was meant, so the fallback never matches. Bungie's own `gearTier` is used
  first, so only items without it are affected. Present on `main`; deliberately not changed here.
