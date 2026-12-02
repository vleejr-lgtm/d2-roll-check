# 05J: D2 Command Center rebrand, universal UI and responsive performance

**Status: draft PR #80, owner review gate.** Baseline `origin/main` 6194ca0 (05I merged as a staging-validated foundation; automatic cloud sync defaults, automated passkey enrollment and the CPU release gate remain separately tracked pre-launch items). Nothing is deployed, merged or renamed. No new storage, permission, secret, scheduler, notification, paid infrastructure or live Bungie write was added. 05K, 05L and Prompt 06 are not started.

Plans for later, approval-gated work: [credential lifecycle and Discord reminders proposal](05j-credential-lifecycle-proposal.md), [cutover, rollback and cleanup plan](05j-cutover-and-cleanup.md), brand proofs in `docs/brand-proofs/`.

## Design guidance (Impeccable, instruction-only)
Loaded from `~/.claude/skills/impeccable` (v4.12.1; user-invoked skill, read directly; the launcher, `detect`, `shot`, live server and engine were **not** run, per the owner's decision): `SKILL.md`, `reference/craft-floor.md`, `critique.md`, `critique-rubric.md`, `mode-operate.md`, `operate.md`, `adapt.md`, `layout.md`, `typeset.md`, and this repository's `DESIGN.md` (no `PRODUCT.md` exists; none was invented). It was applied to the responsive system, notifications, capacity panel, stat row, Home, and the Command Operations dashboard (Operate mode; Persuade for the signed-out Home banner). The review was single-context with rendered Playwright screenshots (no sub-agents, no detector), so no heuristic score was produced.

### Review of checkpoint 1 and 2 (and what was done)
| Sev | Finding | Resolution |
|---|---|---|
| P1 | Home banner cropped the title and tagline baked into the owner artwork (`object-fit: cover`) and sat above the sign in copy | Copy and sign in lead, artwork whole (aspect kept, two columns from 1100 px). **Rights and final placement pending the owner** |
| P1 | "Jump to" on phones: eleven same size cards repeating the drawer | Two compact columns, 44 px rows, descriptions kept for screen readers; signed in Home about 22% shorter |
| P2 | Capacity detail was a modal everywhere for read only information | Bottom sheet on phones, inline non modal region on wider screens |
| P2 | Stat row: unicode sigma, 10.5 px `--faint` text under 4.5:1, off scale gaps and sizes | Word "Total", `--dim`, DESIGN scale roles, 12 px gaps |
| P2 | Notifications covered inventory and showed long technical text | See Notifications below |
| P3 | Feed timestamp on its own line on phones | Inline |

## What changed
| Area | Result | Tests |
|---|---|---|
| Signed in Home overflow (iPhone report, Nov 29) | Root cause: `#view-home .two` used `1.3fr / 1fr` tracks whose automatic minimum is their content; nowrap feed rows made the track about 770 px, so rows ran past the viewport (clipped by `overflow-x: clip`, so the document did not scroll). Fixed with `minmax(0, ...)` tracks, `min-width: 0`, wrapping feed metadata, compact countdown and nav cards, wrapping footer strings, five stat tiles per row at tablet width | `tests/e2e_overflow_home.py` |
| Overflow probe, 14 routes x 5 widths, signed in and out | The first probe wrongly treated `overflow-x: clip` on body as a scroll container; corrected to count only `auto` / `scroll`. Found and fixed: Settings select, Lookup input, Armor and Loadouts gate text, Today's 7 day table (now a labelled focusable local scroll region) | `tests/e2e_overflow.py` (`SIGNED=1` too) |
| Shared stat row (`statview.js`) | Maps stored keys through the authoritative `ModRules` (hashes, names, order; no copy of the table), icon + number, game order, "Total" only with all six values (or the caller's own calculated total), 100+ in gold with an accessible label, archetype / tertiary marks, unknown hashes shown as "Other stat". Owner mappings verified against ModRules: Health 392767087 = 51, Melee 4244567218 = 37, Grenade 1735777505 = 140, Super 144602215 = 72, Class 1943323491 = 70, Weapons 2996146975 = 136, total 506. Used on Loadouts build cards and planned stats (`optimizerview.js cardStats`), Armor Triage cards (replacing the oversized bars), and the roll card of armor on Vault, Characters and every page that loads it. Optimizer targets, results and Compare already show Bungie stat icons with names and keep their own tables; Armor Triage's detail panel keeps its base-versus-mod breakdown | `tests/statview_tests.js` (every hash asserted individually, order, total, partial, 0, marks), `tests/e2e_statview_pages.py` |
| Capacity panel (`capacity.js`) | Click, tap or Enter / Space on a capacity meter. "3 of 3 slots occupied" separate from quantities; occupants with names, quantities (currency amounts from the currency read) and **manifest icons** (the lite table first, else the full definition read after the click); **stack limits only when the manifest gives one**; unknown capacity never shown as full or empty; stale note; read only statement; bottom sheet on phones (focus trap, Escape, scroll lock), inline region on wider screens; closes on account change. No Bungie action | `tests/e2e_capacity.py` |
| Notifications (`stream.js`, `theme.css`) | One compact notice (two lines at most) with Details, Copy (errors) and a dismiss button; Details shows the URL and technical lines; the whole message always stays in `#status` and is announced (`role="alert"` for errors); errors are never auto-hidden. The old "usually an ad blocker, browser shield or firewall" guess was removed from the network error text: it now states the URL and what the browser reported | `tests/e2e_notices.py` |
| Armor Triage signed out | Expired sign in is one compact reconnect strip; no duplicate expired banner and none while a public lookup is open; auth code untouched | `tests/e2e_armor_gate.py` |
| Navigation drawer | Page behind `inert`, scroll locked, Tab trapped, Escape restores focus to the burger, header controls 44 px on phones. No toolbar overflow menu was needed: nothing clips at 320 px | `tests/e2e_drawer.py` |
| Sync wording (Loadouts) | `syncWords()` follows the real mode: browser only, checking, cloud off, synced (last sync time), saving, offline, error, conflict; an unsent edit is never called synced. Only mocked sync summaries were tested; Settings, the account menu and the migration page were not reviewed | `tests/e2e_sync_words.py` |
| Command Operations (`worker/app/src/adminpage.js`) | Multi-view console with its own navigation, see "Owner requirements of Dec 2" below. Credentials show **Not tracked**; API, routes, Access gate, passkey step-up, session revocation and account isolation untouched | `tests/e2e_admin_redesign.py`, `tests/cred_status_tests.mjs` (status bands), `e2e_cloud_admin.py` and the cloud suites |
| Worker profiles (`armoroptimizer.js`, `optimizerview.js`) | Eco (1 worker), Balanced (default, up to 2, 1 on a 2 GB device), opt in Turbo (up to 4, the ceiling the previous default shipped; never all cores). A device preference (`localStorage optWorkers`); changing it never starts a search; the cache key and ranking ignore the worker count | `tests/worker_profile_tests.js`, `tests/e2e_worker_profiles_ui.py`, one / two / four workers identical in `e2e_optimizer_worker.py` |
| Discord display branding | Embed footers "D2 Command Center · ..." and channel `#d2-command-center` in payload builders and the webhook test workflow. Messages carry no `username` or `avatar_url`, so the webhook's own name (D2CC Intelligence / D2CC Operations, set by the owner) shows. Webhook ids, secrets, secret names, workflow ids and endpoints unchanged; no live message sent | `tests/ops_tests.js` footer check |
| Branding | Display name in titles, header, shell, manifest, README, Home; owner artwork `assets/brand/d2cc-guardians.webp` whole on the signed-out Home and in the README; emblem proof `docs/brand-proofs/d2cc-emblem.svg` (not wired in) | `e2e_overflow` |

Intentionally updated assertions (none deleted): `e2e_pin_layout.py` (44 px targets are not wrapped text), `e2e_cloud_admin.py` and `admin_view.py` (nine sections instead of eight; links allowlist now includes the fixed provider management pages and ignores same page section jumps), `ops_tests.js` (message text for the community channel).

Not changed on purpose: IndexedDB / localStorage keys, schema ids, portable format names, repository name, Pages URL, OAuth, webhooks.

## Lab measurements (emulation, not a device)
`tests/perf_05j.py`, desktop Chromium on one machine, Home at 390 px, CDP CPU throttling as a labelled stand-in for a mid range phone:

| | no throttle | 4x CPU |
|---|---|---|
| Signed in Home first render (goto to tiles) | 165 ms | 729 ms |
| Home layout shift (CLS) | 0.058 | 0.054 (target 0.1 or less) |
| Capacity panel, click to paint (median) | 32 ms | 30 ms (target 100 ms) |
| Notification to paint (median) | 33 ms | 32 ms |
| Shared stat row, 1,500 rows built at once | 15 ms | 91 ms (a list renders about 200 at a time, so about 12 ms per chunk) |

Not measured: INP (needs real input on a device), 1,500+ item Vault scrolling against the pre-05J baseline, 1,000+ definition cosmetic catalogs, optimizer Turbo benchmarking beyond the existing parity test, battery and thermal behavior. Turbo is capped at the previously shipped four workers until benchmarked.

Screenshots: `docs/screenshots/05j/` (Home signed in and signed out, before and after, 390 / 768 / 1280; synthetic fixtures; the offline sandbox's network error notice is removed from them). Before and after for Vault, Characters, Loadouts, Armor Optimizer and Loadout Studio were not captured: they need signed in fixtures with realistic inventories.


## Owner requirements of Dec 2 2026 (mandatory) and acceptance

Visual direction for the console: the owner's Command Operations concept image (layout inspiration, not a specification; no fictional metrics, no user management, no official logos). Impeccable (instruction-only) and `DESIGN.md` applied as above.

### 1. Technical clutter removed from player pages (boundary corrected Dec 2)
The first pass hid diagnostics behind a developer switch and an address (`#settings-admin`). That was not the requirement and is removed: **there is no player-accessible diagnostics panel, no developer mode and no bypass address.**

| Was reachable by players | Now |
|---|---|
| Settings "Developer diagnostics" group, the `adminMode` switch, `#settings-admin`, "Browser Diagnostics" | Removed (markup, handlers, the address). A leftover stored `adminMode` value is deleted on load and nothing reads it. The browser's request, perk change and loadout slot results are drawn by the console's **Browser Diagnostics** view (same origin, same storage) |
| Tower "Vendor Diagnostics", calibration mode, the admin view and link (`#admin`), "Details from Bungie" with vendor hashes | Removed. The engine keeps `TI.diagnostics`, `TI.diagnosticsDiff`, `TI.calibrate` (tested in `tower_tests.js` and against the page's real state in `e2e_tower.py`); the page keeps `drawnIndicator` as test support. **Consequence for the owner:** the pin placement and map screenshot tools lived in the same developer view; they are now an ordinary "Map settings" drawer on the Tower page (stored positions and screenshot still honored). Say if you want them removed or moved |
| Vendors "What Bungie sent" drawer (every vendor with hash, categories) | Removed with its per vendor computation |
| Manifest version in footers, build details, the Roll Intelligence panel (engine, data version, manifest, per source versions, line counts, trust, licences, snapshot pins) | Removed; Settings keeps status, last good sync, next expected, sources usable and one status word per source. Detail is in Command Operations (Roll Intelligence, Source Health, Manifest Health) |
| Raw "Item / Plug / Mod / Perk / Stat <hash>" fallbacks | "Unknown item / plug / mod / perk" or the stat name from `ModRules`. Stored hashes, exports and schema ids are unchanged |
| Notification technical text (API path, URL, `TypeError`) | **The notification and its Details are player-friendly:** a plain sentence with a next step, and Details says in plain words what happened and what to do. No URL, endpoint or browser error text appears even when expanded. The technical record stays in the browser console and request counts; the owner's view is the authenticated console |

Kept on purpose: game data processing and API calls; the engine diagnostics and their tests; human readable freshness; the local Bungie app setup help in Settings when no shared configuration exists (hidden on the hosted site). Secrets and tokens are not shown anywhere, including the console.

Regression: `e2e_player_clutter.py` (16 pages signed out and in, plus: no diagnostics elements anywhere, a stored `adminMode`, `#settings-admin`, `tower.html#admin` and the Vendors page open nothing technical), `e2e_notices.py` (Details plain even expanded), `e2e_intel.py`, `e2e_ops.py` (Settings has no diagnostics; the console's Browser Diagnostics shows the same telemetry), `e2e_nav.py`, `e2e_tower*.py`, `e2e_vendors.py`. The tests of the removed UI were replaced by tests that the UI is absent; the engine-level checks they covered still run.

### Sync wording audit (Settings, account menu, Import)
`syncWords()` (core.js) is the single source. Loadouts, **Settings** (`#setWhere`: "Your saved builds, tags and notes are kept ...") and the **Import & migration** page (lead sentence and the confirmation title and body) follow the real mode: this browser only, synced, cloud sync off, saving, offline, error, conflict. The account menu and the Settings "Cloud and devices" section already come from `cloud/cloudui.js` in the worker build and show the same states; the Pages build has no sync, so its static wording ("this browser") is accurate. Other statements about local storage (Lookup "Recently viewed", "My god rolls saved in this browser") are accurate in every mode because those are not synced kinds. Test: `e2e_sync_words.py` (all three pages, four modes, no browser-only claim when sync is on). Not tested against a real worker-served page with live sync (only mocked sync summaries).

### 2 and 3. Command Operations: dedicated navigation, one view at a time
`worker/app/src/adminpage.js` (presentation only): a sidebar (drawer under 1024 px: page behind inert, focus trapped, Escape closes, focus returns to the menu button) with the owner's five groups and twenty views, hash routes (`#/health`), Back button and title follow the view, skip link. Admin Home: system health summary, needs attention, nineteen clickable section cards (each with a live status where a data source exists), upcoming credential expirations (none verified), recent operational events (from the data the sources report), provider links (fixed official https URLs), operations overview, environment label, passkey session status and End session (the existing passkey step-up revocation), section search (Ctrl K).

| Section | View | Data source (nothing invented) |
|---|---|---|
| Overview | Home, System Health, Needs Attention | published ops snapshot, review queue, passkey list |
| Security | Authentication and Access; Passkey Management; Security Events; Credential Lifecycle | `/api/admin/overview`, `/wa/*`, `/events`; credentials: **Not tracked** (proposal only) |
| Infrastructure | Cloudflare Workers; D1 Database; Cloud Sync; Performance and Quotas | overview counts and config; CPU, requests, D1 usage, quota and error logs shown **Unavailable / Not connected** |
| Game Data | Manifest Health; Definition Lookup and Hash Diagnostics; Roll Intelligence; Source Health | ops versions and checks; hash lookup **not connected** (no manifest reader here, none invented); intel snapshot |
| Operations | Discord Integrations; Scheduled Workflows; Incidents; Audit Logs; Browser Diagnostics | ops notifications and configuration check (no webhook addresses); ops actions and schedule; incidents; recorded events; this browser's timings |

Environment label: derived from the page address (staging / local / production by name, otherwise "Environment not declared" with the host). An exact label needs an `ENVIRONMENT` setting on the Worker: a configuration change, not made here.

Security: no new route, query, permission, storage, migration, scheduler, credential or write. The page makes only the requests it already made (asserted in `e2e_admin_redesign.py`); every view is served inside the existing Access + Bungie session + passkey step-up gate; the gate screens hide the console chrome; no administrative data is in the public site files or caches; the admin page and script remain Worker-only. `tests/e2e_cloud_admin.py` (real Worker: signed out 401, Access required, passkey enrollment and step-up, revocation, no tokens or account ids on the page, CSP) was adapted to the multi-view layout and still passes.

Tests: `tests/e2e_admin_redesign.py` (groups and names, 19 cards, hash routing, one view at a time, Back, honest unknowns, search, only the known API routes and only GET while viewing, no secret-shaped text, links allowlist, drawer behavior, no overflow at 320/375/768/1280 in every view, environment labels), `tests/admin_view.py` helpers, `e2e_ops.py`, `e2e_intel.py`, `e2e_cloud_admin.py`. Updated assertions: nine sections became twenty views; link allowlist adds the fixed provider pages and ignores in-page `#/view` navigation.

Screenshots: `docs/screenshots/05j/admin_home_after_1440.png`, `admin_home_after_390.png`, `admin_drawer_after_390.png` (mock data; the hero artwork loads from the Worker's own assets in a real deployment and is not drawn by the test harness).

Not done, by design: user management, system actions menu, uptime percentage or any metric with no source (the concept image's fictional values); an editable credential store, reminders or a manifest definition lookup (separate approvals, see the proposal).

## Independent review findings of Dec 2 (commit `4b66c38`, run 46845375766) and fixes
CI reported four persistent failures (and one retry). Root causes, none fixed by loosening an assertion:

| Test | Cause | Fix |
|---|---|---|
| `e2e_loadouts` "equipped stats are Bungie's own, labelled" | The shared stat row hid the stat name when an icon was shown, and uppercased the name (DESIGN.md allows uppercase micro text for verdict badges only) | The name is always in the text (visually hidden beside an icon: screen readers, copy and search find it), the no-icon fallback shows the full readable name (not a 3 letter abbreviation), no uppercase. The assertion is unchanged |
| `e2e_interop` "an item you do not have: farm target" | The assertion expected the raw hash label ("Item 99999") that the owner required removed | Updated to assert the stronger contract: the row says "Unknown item", still says "Missing: farm target", and contains no hash |
| `e2e_armor_gate` "375: strip is compact" (138 px against 130) | Linux CI has no Inter or Segoe, so text is wider; the strip's height depended on how the title and hint wrapped | The strip is structurally bounded: title and button share a row, the title and the lookup hint are limited to two lines. The 130 px limit is unchanged |
| `e2e_overflow` "2 bad" (`character.html` 320: a button at 354; `today.html` 320: `.lsproj-tag` at 334) | The Characters mode switch (`.cmode`) and Today's projection tag could not wrap; wider Linux fonts pushed them past 320 px | Both wrap (`flex-wrap`, `max-width: 100%`). `e2e_overflow` now also runs every route and width with wider letter and word spacing, so a font difference cannot hide a failure again |
| `e2e_build_creator` "page stays responsive during the run (longest timer gap 219 ms over 796 ticks)" | A timing assertion on a shared, slower CI runner; it **failed once and passed on retry** (not a code change, not weakened) | Recorded here as the initial failure. Not changed: the assertion stays at its limit and may flake again on slow runners (see Known test flakes) |

**Why it passed locally: a test environment error of mine, disclosed.** I ran `run_all.py` from the C: path, so tests that serve the repo over HTTP (`localserver.py`, `/home/claude/godroll-checker`) resolved to `C:\home\claude\...`, which points at **another session's checkout**. Those tests (interop, loadouts and every other HTTP-origin test) were testing old code, so my earlier "112 passed" runs were not valid for them. They are reproducible only when run from the `R:` drive (private junctions to this worktree). CLAUDE.md now says so. The final run below used `R:`.

## Further validation
- **WebKit** (Playwright WebKit 26.6 on Windows, installed with `playwright install webkit`; this is the WebKit engine, **not Safari and not an iPhone**): `e2e_overflow` (every route and width, stress spacing on, signed in and out), `e2e_overflow_home`, `e2e_drawer`, `e2e_capacity`, `e2e_armor_gate`, `e2e_notices`, `e2e_statview_pages`, `e2e_sync_words`, `e2e_worker_profiles_ui`, `e2e_player_clutter`, `e2e_admin_redesign`: **all pass** (`BROWSER=webkit python tests/<test>.py`). Not run under WebKit: the Playwright suites that depend on Chromium-only flags or CDP.
- **Large inventory** (`tests/bench_vault.py`, 300 / 1,500 / 3,000 synthetic items, Vault page, 4x CPU throttling as a labelled stand-in for a phone, current branch against baseline `6194ca0`): rows drawn stay at 200 (DOM about 3,300 to 3,800 nodes whatever the inventory size). First rows 571 to 732 ms and next chunk 162 to 183 ms at 4x, within noise of the baseline (no regression: for example 1,500 items first rows 651 vs 688 ms, search feedback 403 vs 379 ms, worst long task 237 vs 227 ms). **Unmet targets, pre-existing and unchanged by 05J:** search feedback of 600 ms and a 440 ms long task at 3,000 items under 4x throttling (target 150 ms and 50 ms); at no throttle all are under 230 ms.
- **Screenshots** (`docs/screenshots/05j/`, synthetic fixtures, before = baseline `6194ca0`, after = this branch; 390 / 768 / 1440): Home signed in and out, Vault and Characters (1,500 items), Loadouts, Loadout Studio, Armor Optimizer, Command Operations home and drawer. They led to two more fixes (header title no longer squeezed to one letter by the Pull-to selector; Characters mode switch no longer clipped).
- **Staging preparation:** the admin hero asset `/assets/brand/d2cc-guardians.webp` is verified against the real local Worker: served as `image/webp` (over 50 KB), referenced by the console stylesheet, allowed by the admin CSP (`img-src 'self'`) and decoded by the browser (`e2e_cloud_admin.py`). **Environment label:** the console now prefers a declared value: the Worker reports `config.environment` from a plain `ENVIRONMENT` variable (`local` in `[vars]`, `staging` in `[env.staging.vars]`; a production environment must declare `production`); an undeclared or unknown value is `null`, never echoed; without a declared value the label is a guess from the address and says "(by address)" or "Environment not declared" (`admin_tests.mjs`, `e2e_admin_redesign.py`). The new variable takes effect only when an environment is deployed, which needs your approval. Nothing was deployed or configured remotely.

## Test results (exact)
- **Final full regression of this round: `python R:\home\claude\godroll-checker	estsun_all.py -j 4` from `R:\` on commit `191a384`: 112 tests, 0 failed** (the first run from `R:`, which for the first time exercised this branch's code in the HTTP-origin tests, found one real failure, `e2e_drawer` header clipped at 320 px from my header tweak; fixed and rerun). Emulated Chromium; WebKit subset above; no physical device.
- Earlier: a full run on `4332c9a` had 1 failure (`e2e_cloud_unit`, fixed); CI on `4b66c38` had the failures above.
- Node suites run directly: statview, cred status, worker profiles, ops, loadout, studio, buildopt, admin_tests, admin script isolation.

## Pending, not claimed
- **Physical iPhone and Android validation: pending (owner).** Checklist: Home at 320 to 430 px, drawer, capacity panel, notifications and Details, Armor Triage reconnect strip, Loadouts stat row, Vault with a large inventory, desktop to phone saved build sync, pinch zoom, safe areas, keyboard with a selector open. WebKit on Windows above is not a substitute.
- INP and real-user metrics (need a device); the unmet search and long-task targets at 3,000 items under throttling (pre-existing).
- Artwork rights and final placement; emblem and favicon approval before they are wired in.
- Command Operations on the real staging Worker (only mocked data and the local Worker test); credential lifecycle storage, routes, scheduler, secret and reminders (proposal only).
- The 05I items that remain pre-launch requirements are not touched by 05J: automatic sync default, automated passkey enrollment, CPU acceptance, physical key testing.
