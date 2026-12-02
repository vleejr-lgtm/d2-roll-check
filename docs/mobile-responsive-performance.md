# 05J: D2 Command Center rebrand, universal UI and responsive performance (checkpoints 1 to 3, partial)

Status: **draft, checkpoint 2 of 5.** Baseline `origin/main` 6194ca0 (05I merged as a staging-validated foundation, no production cutover; automatic cloud sync, automated passkey enrollment and CPU acceptance remain separately tracked pre-launch items). Nothing here is deployed.

## Done in this checkpoint
| Area | Result | Test |
|---|---|---|
| Signed-in Home overflow (iPhone report, Nov 29) | Reproduced at 320 to 768 px: `#view-home .two` used `1.3fr / 1fr` tracks whose automatic minimum is their content; the nowrap feed rows made the track about 770 px wide, so rows ran past the viewport (clipped by `overflow-x: clip`, so the document did not scroll). Fix: `minmax(0, ...)` tracks, `min-width: 0` on grid children, feed metadata wraps under 640 px, smaller countdown and nav cards, footer strings wrap | `tests/e2e_overflow_home.py` (fails on any child outside the viewport that is not in a scroll container) |
| Signed-out pages, 14 routes x 5 widths | No overflow found | `tests/e2e_overflow.py` |
| Raw stat hashes (`Stat 144602215 72`) | Root cause: `loadouts.html` `statName` fell back to `'Stat ' + hash` and the name became the stored snapshot key. New `statview.js` (`StatView`) maps stored keys through the authoritative `ModRules` (`RULES.statHash`, `RULES.stats` for the order; no copy of the table), shows icon + number in game order, a total only when all six values exist, 100+ in gold with an accessible label, unknown hashes as "Other stat". Used by Loadouts build cards. Stored data is not changed | `tests/statview_tests.js` (each of the six hashes asserted individually against ModRules, order, total 506). **Open:** only Super (144602215) = 72 is confirmed from the owner's report; the pairing of the other five values (51/140/70/136/37) with hashes in the fixture follows the owner's list order and must be checked against the original screenshot (one table, `FIX` in the test) |
| Branding | Display name D2 Command Center in titles, header brand, shell, manifest, README, Home greeting; owner artwork `assets/brand/d2cc-guardians.webp` as lazy loaded signed-out Home hero and README banner | e2e_overflow |

Not changed on purpose: IndexedDB/localStorage keys, schema ids, portable format names, repository name, Pages URL, OAuth, Discord webhooks.

## Checkpoint 2
| Area | Result | Test |
|---|---|---|
| Overflow probe | The first probe treated `overflow-x: clip` on body as a scroll container and found nothing. Corrected to count only `auto` / `scroll`. It then found, and this checkpoint fixes: Settings roll engine select (446 px), Lookup input (`min-width: 320px` inline), Armor and Loadouts gate text, Today's 7 day table (now a labelled, focusable local scroll region) | `tests/e2e_overflow.py` (signed out and `SIGNED=1`, 14 routes x 5 widths, 0 offenders) |
| Capacity detail panel | New `capacity.js`: capacity meters on Vault and Characters are keyboard/touch buttons. The sheet says "3 of 3 slots occupied" separately from stack quantities, lists occupants with icons and quantities (currency amounts from the currency read), stack limits from one batched definition read after the click (shown only when read), unknown capacity never shown as full or empty, stale (over 6 h) note, read only statement, bottom sheet on phones, focus trap and restore, Escape, scroll lock, closes on account change. No Bungie action. Home has no capacity meters today; nothing added there | `tests/e2e_capacity.py` (Currency 3/3 fixture) |
| Armor Triage signed out | Expired sign-in is one compact reconnect strip (explanation collapsed, 44 px button); the duplicate expired banner is gone; no sign-in panel or expired banner while a public lookup is open; lookup field stays; private actions stay hidden. Auth code untouched | `tests/e2e_armor_gate.py` |
| Navigation drawer | Page behind is `inert`, scroll locked, Tab trapped in the drawer, Escape closes and restores focus to the burger, resize to desktop closes it. Header controls 44 px on phones | `tests/e2e_drawer.py` (320 px, three pages) |

Intentionally updated assertion: `tests/e2e_pin_layout.py` treated any header button taller than about two text lines as wrapped; 44 px touch targets are now excluded (a button over 46 px still counts).

## Test environment (resolved without touching another session's setup)
The legacy suite resolves `/home/claude/...` against drive root. This session maps a private drive with `subst R:` onto a scratchpad folder holding its own junctions (`R:\home\claude\{godroll-checker,probe,wl,tests}` -> this worktree) and `tests/out/home` -> `R:\home`. `C:\home` is not used or changed.

## Checkpoint 3 (started: sync wording only)
| Area | Result | Test |
|---|---|---|
| Sync wording in Loadouts | `syncWords()` in `loadouts.html` follows the real mode: browser only (Pages / local), checking, cloud sync off for the account, synced (with last sync time), saving, offline, error (edits kept, retried), conflict (count, nothing overwritten). The fixed "no cloud sync" / "not synchronized anywhere" text appears only in browser only mode. It reads `D2RC_CONFIG.cloud` and `D2RC_CLOUD.sync` set by the 05I worker build and redraws on `D2RC_CLOUD.onChange`. An unsent edit is never called synced. The sync engine and defaults are untouched | `tests/e2e_sync_words.py` |

Not yet verified: the wording against a real worker-served page (only the page functions with mocked sync summaries were tested), and the owner's desktop-to-iPhone check.

## Impeccable design review (instruction-only)
Loaded from `~/.claude/skills/impeccable` (v4.12.1, user-invoked skill, read directly; the launcher, `detect`, `shot`, live server and engine were **not** run, per the owner's instruction-only decision): `SKILL.md`, `reference/craft-floor.md`, `critique.md` and `critique-rubric.md`, `mode-operate.md`, `operate.md`, `adapt.md`, `layout.md`, `typeset.md`, plus this repo's `DESIGN.md` (no `PRODUCT.md` exists; context was not invented). Mode: Operate (Command Operations, Vault, Armor Triage, Loadouts) and Persuade for the signed-out Home banner. Method: single-context review with rendered Playwright screenshots (degraded run: no sub-agents, no detector). Scores were not computed because no deterministic Assessment B ran.

| Sev | Finding (checkpoints 1 and 2) | Resolution |
|---|---|---|
| P1 | Home banner was cropped (`object-fit: cover`, 320 px tall on desktop): the title and tagline baked into the owner artwork were cut off, and it sat above the sign in copy, duplicating the header identity and pushing the primary action down | Copy and sign in lead, artwork follows whole (aspect ratio kept, two columns from 1100 px). Rights and final placement are still pending the owner |
| P1 | "Jump to" on phones: eleven same size icon + heading + text cards took about 40% of Home and repeat the drawer (craft floor: same-size cards as page structure) | Two compact columns, 44 px rows, descriptions kept for screen readers; Home is about 22% shorter |
| P2 | Capacity detail was a modal on every screen size for read only information (craft floor: modal for a task needing no interruption) | Phones keep a bottom sheet; wider screens use an inline, non modal region under the strip (`aria-expanded`, no scroll lock, no inert) |
| P2 | Stat row used a unicode sigma as the total marker, 10.5 px `--faint` text under 4.5:1 (DESIGN.md: Ash never for body copy), off scale gaps (10 px) and extra sizes | "Total" word label, `--dim`, 12 / 11 px roles from the DESIGN scale, 12 px gaps; capacity panel title 15 px, `--dim` secondary text, 12 px gaps |
| P2 | Capacity meters had no 44 px target on touch | `min-height: 44px` on coarse pointers |
| P3 | Feed timestamp took its own line on phones | Inline at the end of the row |

Design brief carried into the Command Operations dashboard (Operate mode, DESIGN.md as authority): one family, five sizes, restrained color with gold only for the one primary action and key numbers; status always as a word beside its color (Normal, Approaching, Action required, Critical, Due soon, Expired, Unknown); the squint test must show overall status first, then the needs a person queue, then sections; no hero metric template, sparklines or progress rings; tables become labelled rows on phones (`data-label`); collapsed `details` for depth, no modals; skeleton and teaching empty states; unknown data in gray, never healthy; tabular numerals for countdowns; 44 px targets. Raw identifiers stay in deliberate diagnostic detail.

## Open for later checkpoints (not done)
- Stat component in Optimizer, Studio, Armor Triage, Characters; icon check against the live pinned definitions (icons render only when the page already holds the definitions, otherwise short names).
- Sync wording outside Loadouts (Settings, account menu, migration page) not reviewed yet.
- Toolbar overflow menu, Command Operations redesign and credential lifecycle, worker profiles (Eco/Balanced/Turbo), large inventory benchmarks, Discord display names, SVG emblem/favicons, before/after screenshots at all widths, WebKit and physical devices.
- Artwork rights verification and owner approval of final placement and icon proofs.

## Test status
Full legacy regression (`tests/run_all.py -j 4`, 103 tests incl. the new ones) on the private R: environment: 95 passed on the first run; the 8 failures were environmental or harness (6 cloud tests needed `npm ci` in `worker/app`, which was then run; my two overflow scripts lacked the `errors []` result line the runner requires). Those 8 were rerun alone and pass (reported as isolated reruns, not as a clean single full run). Node unit suites (statview, loadout, studio, buildopt) pass. Emulated Chromium only: no WebKit, no physical iPhone or Android yet.
