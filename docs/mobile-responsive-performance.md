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
| Command Operations (`worker/app/src/adminpage.js`) | Presentation only: status overview strip first, sticky section navigation, sections in priority order, labelled rows instead of sideways scrolling on phones, sources and freshness table (published snapshot versus this Worker's live read; Worker CPU, requests, D1 and quota shown as **not connected**), dismissible notice, skeleton loading, new Credentials section showing every credential as **Not tracked** with official provider links (no dates, nothing healthy). API, routes, Access gate, passkey step-up, session revocation and account isolation untouched | `tests/e2e_admin_redesign.py`, `tests/cred_status_tests.mjs` (status bands), `e2e_cloud_admin.py` and the cloud suites |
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

## Pending, not claimed
- **Physical iPhone and Android validation: pending (owner).** Checklist: Home at 320 to 430 px, drawer, capacity panel, notifications with Details, Armor Triage reconnect strip, Loadouts stat row, desktop to phone saved build sync, pinch zoom, safe areas, keyboard with a selector open.
- **WebKit (Safari engine) validation: pending.** Only Chromium emulation ran.
- Artwork rights verification and final placement; emblem and favicon approval before they are wired in.
- Command Operations on the real staging Worker (only mocked data was drawn); credential lifecycle storage, routes, scheduler, secret and reminders (proposal only).
- Settings, account menu and migration page sync wording; remaining before and after screenshots; large inventory benchmarks; INP.
- The 05I items that remain pre-launch requirements are not touched by 05J: automatic sync default, automated passkey enrollment, CPU acceptance, physical key testing.
