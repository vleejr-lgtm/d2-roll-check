# Owner findings traceability: 05J, 05K, 05L, Prompt 06 (live staging review of 1e8a22f, Dec 2 2026)

Status words: **Done** (in this PR, tested), **Partial**, **Proposal** (document for independent review, no code), **Requirement** (recorded for a later milestone), **Owner check**, **Open**.

| ID | Finding | Milestone | Status | Where |
|---|---|---|---|---|
| A | `/admin` returns cross_site JSON after MFA until refreshed | 05J, security | **Reopened, round 2**: shell navigation scoped (done earlier); direct `/admin` with no app session now shows a sign in page (`adminsignin.js`, return `/admin`), API stays JSON; owner to re-test | `docs/05j-admin-navigation-proposal.md` |
| B1 | Home: 8 primary cards, 4x2, compact status rail | 05J | **Done** | `adminpage.js` `PRIMARY`; `e2e_admin_redesign.py` |
| B2 | Cards: Access & Security, Token & Credential Watch, Game & Manifest Data, Cloud Sync, Workers & Database, System Health, Alerts & Integrations, Reports & Audit Logs | 05J | **Done** | same |
| B3 | All twenty views kept in the sidebar (and a folded "All 20 views" list that search opens) | 05J | **Done** | same |
| B4 | Full width cinematic hero, icons, metallic gold, compact type, fewer repeated descriptions | 05J | **Reopened, round 2** (rebuilt 1:1 against the mockup, deviations in `docs/05j-admin-mockup-comparison.md`); earlier:  (Dec 2, compared with mockup image 01: the wordmark is now live text (italic, gold) centered in the hero, so it is never cropped; the artwork is positioned above its own baked in wordmark so there is no second copy; search and Refresh sit directly below the hero as in the mockup; 4x2 cards and compact rail kept; shorter wording) | `admin_home_r5_*`, `e2e_admin_redesign.py` |
| B5 | Detailed provenance in views / expandable details | 05J | **Partial** (Operations overview is folded; source notes are already on each view) | |
| B6 | Canonical `/admin`, mobile drawer, no invented metrics | 05J | **Done** | tests above and `e2e_admin_security.py` |
| C | Degraded sync incident: current or stale? | 05J | **Done** (read-only investigation: stale snapshot; GitHub dropped scheduled runs) | `docs/05j-incident-and-discord-investigation.md` |
| C2 | Quiet #d2-command-center | 05J | **Done** (no qualifying events; delivery not shown failing; first real community post still unproven; live test needs approval) | same |
| C3 | Message branding and channel names | 05J | **Done** (embeds already correct; comments, workflow header and docs fixed) | |
| D | Token & Credential Watch real feature | 05J plan, later build | **Proposal** (schema, permissions, scheduler, webhook) | `docs/05j-credential-watch-implementation-plan.md` |
| E1 | Shared item panel: bounded height, internal scroll, persistent header, accessible close | 05J | **Partial**: roll card already had it (05H); Characters card now shares the frame and close control (`[data-cpclose]`, test in `e2e_character.py`). Other surfaces use the roll card. | `theme.css` shared item panel block |
| E2 | **Reopened, round 2** (item panel frame v2: fixed header, single scroll region, wider panel, no mid word breaks, one armor protection line; geometry test `tests/e2e_item_panel.py`). Earlier: Overlapping messages, clipped content, repeated armor information, excessive height (owner images 03 to 06) | 05J | **Done** (Dec 2): image 03/04 the perk result ("Not sent: ...") overlapped its perk row: results now wrap onto their own line; panel length: stats in two columns (one on phones); image 05 clipped header: the Characters card keeps its name sticky at the top, the roll card's second title row is hidden there, and a loaded card starts at the top; image 06 duplicate Exodus Down Hood classification and protection: armor now uses the roll card's single evaluation section like weapons (`rollShown`). No write capability added. Images 07 to 13 are evidence for 05K, 05L and Prompt 06 only. | `theme.css` (05J item panel block), `character.html`, `tests/e2e_item_panel.py` |
| E3 | Obsolete "D2 Roll Check" visible branding | 05J | **Done** for visible UI text, messages and DIM export notes; not renamed: storage keys, credential names, portable format names (`d2rc.*`), the `app` field in exported files, the repository name | 15 files, tests updated |
| F | Optimizer one minute wait vs 0.48 s search | 05J measure, 05K fix | **Done** (instrumentation, `OptPerf`, test); **Requirement** (background preparation, cache reuse, auto readiness) | `docs/05k-optimizer-performance-requirements.md` |
| G | Universal equipment management | Prompt 06 / 05L | **Requirement** (this update) | `docs/prompt-06-equipment-management-requirements.md` |
| H1 | CodeQL js/xss and js/unvalidated-dynamic-method-call in `adminpage.js` | 05J, security | **Done** (alerts 30 and 31, line 417: the address text chose the view id and the handler) | `e2e_admin_security.py` |
| H2 | Traceable checklist | | **Done** | this file |
| H3 | Final regression on the exact candidate | 05J | **See the PR checkpoint** (run from the isolated drive `R:` on the pushed head) | |
| I | Armor Triage mods origin error | 05J | **Mitigated; owner decision A or B** | `docs/05j-armor-mods-origin-investigation.md`, `tests/e2e_armor_mods_origin.py` |
| J | CodeQL: `adminpage.js:321` incomplete multi-character sanitization; `build-site.mjs:39` key hashing | 05J, security | **Done** (HTML stripping helper removed, plain card text built from data, hostile input test; build time fingerprint removed, never prints the key); alert states to verify after CI | `e2e_admin_security.py`, `buildsite_tests.mjs` |
| K | Staging perk switch said "Bungie refused the change" | 05J | **Done** (blocked is reported as disabled in staging, nothing sent; perk controls off while the server restriction is active; guards unchanged) | `apply_tests.js`, `e2e_cloud_app.py`, `docs/05j-settings-redesign.md` |
| L | Technical Roll Intelligence out of player Settings; one health calculation | 05J | **Done** (one freshness rule in core.js, console and monitor; 14 h reads Behind schedule; technical content only in Command Operations; attribution kept in About & Credits) | `e2e_freshness.py`, `e2e_intel.py` |
| M | Settings redesigned around player preferences | 05J | **Done** (five sections, notice removed, Equipment Management and key fields removed from the player page, Weapon Recommendations, truthful cloud state; legacy rating method kept, dependencies reported) | `docs/05j-settings-redesign.md` |
| H4 | Screenshots with realistic inventory fixtures | 05J | **Partial** (synthetic Home and console shots; a large inventory fixture exists for Vault, not yet for item panels) | |

## Items carried to later milestones
- 05K: optimizer readiness (F), Vault search on 3,000 items (earlier finding), shared item panel unification beyond the frame.
- 05L: subclass, armor energy and loadout logic shared with Prompt 06 section 4.
- Prompt 06: sections 1 to 8 of the requirements document.
- Owner checks: Access policy MFA requirement on the admin application; artwork rights; physical iPhone and Android checks (E and F of the staging checklist); Discord live test approval; Cloudflare keepalive cron history.

## CodeQL remediation evidence (alerts 30 `js/xss` and 31 `js/unvalidated-dynamic-method-call`, both `adminpage.js:417` of the PR merge commit)
Trace: `location.hash` fed `viewId()`, which returned the matched address text; `draw()` wrote it into `innerHTML` (`'<div id="v-' + id + ...`) and called `R[id](d)`, a handler looked up by that name (also `SRC[id]`).
Fix: `viewId()` only compares the address with the fixed view list and returns the list's own constant (and requires an exact `#/name`); `renderView(id, d)` is a `switch` with one case per view; `sourceKind(id)` likewise; the id is escaped where written; `reviews` is a null prototype map; `data-ack`, `data-copy` and `data-id` values are checked against allowlists before use; the search Enter key navigates only to a view in the fixed list. No alert was dismissed and no rule suppressed. CodeQL itself runs only in GitHub Actions, so the alerts clear when the next analysis of the PR runs; the regression test `tests/e2e_admin_security.py` covers hostile fragments (`__proto__`, `constructor`, markup injection, long and malformed values), forged data attributes and the source shape.

Note: the owner's personal inventory screenshots (images 01 to 14) are private design and defect evidence and are not committed. The committed screenshots under `docs/screenshots/05j/` are synthetic.

## CodeQL on the current head
Alerts 30 (`js/xss`) and 31 (`js/unvalidated-dynamic-method-call`) read `fixed` in GitHub on analysis commit 27270c29. Alert 29 (`js/xss-through-dom`, `shell.js:92`, the build token read from the script address and written into `innerHTML`) was open on the older commit 6d71c806; `shell.js` now keeps only `[A-Za-z0-9_.-]` (40 characters) of that value. It clears when the next analysis of the new head runs; nothing was dismissed or suppressed.

## CodeQL on head 8ee898f (verified Dec 3 2026)
Alerts 29, 30, 31, 32 and 33 all read `fixed` (no dismissal reason, none suppressed); zero open alerts on the PR merge ref and on the branch. All workflows passed on the head.
