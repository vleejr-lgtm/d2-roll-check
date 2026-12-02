# 05J: D2 Command Center rebrand, universal UI and responsive performance (checkpoint 1)

Status: **draft, checkpoint 1 of 5.** Baseline `origin/main` 6194ca0 (05I merged as a staging-validated foundation, no production cutover; automatic cloud sync, automated passkey enrollment and CPU acceptance remain separately tracked pre-launch items). Nothing here is deployed.

## Done in this checkpoint
| Area | Result | Test |
|---|---|---|
| Signed-in Home overflow (iPhone report, Nov 29) | Reproduced at 320 to 768 px: `#view-home .two` used `1.3fr / 1fr` tracks whose automatic minimum is their content; the nowrap feed rows made the track about 770 px wide, so rows ran past the viewport (clipped by `overflow-x: clip`, so the document did not scroll). Fix: `minmax(0, ...)` tracks, `min-width: 0` on grid children, feed metadata wraps under 640 px, smaller countdown and nav cards, footer strings wrap | `tests/e2e_overflow_home.py` (fails on any child outside the viewport that is not in a scroll container) |
| Signed-out pages, 14 routes x 5 widths | No overflow found | `tests/e2e_overflow.py` |
| Raw stat hashes (`Stat 144602215 72`) | Root cause: `loadouts.html` `statName` fell back to `'Stat ' + hash` and the name became the stored snapshot key. New `statview.js` (`StatView`) maps stored keys through the six verified hashes (`ModRules.RULES.statHash`), shows icon + number in game order, a total only when all six values exist, 100+ in gold with an accessible label, unknown hashes as "Other stat". Used by Loadouts build cards. Stored data is not changed | `tests/statview_tests.js` (saved build 72/51/140/70/136/37 = 506) |
| Branding | Display name D2 Command Center in titles, header brand, shell, manifest, README, Home greeting; owner artwork `assets/brand/d2cc-guardians.webp` as lazy loaded signed-out Home hero and README banner | e2e_overflow |

Not changed on purpose: IndexedDB/localStorage keys, schema ids, portable format names, repository name, Pages URL, OAuth, Discord webhooks.

## Open for later checkpoints (not done)
- Stat component in Optimizer, Studio, Armor Triage, Characters; icon check against the live pinned definitions (icons render only when the page already holds the definitions, otherwise short names).
- Cloud sync wording: the static pages still say "browser only" / "no cloud sync". Sync is attached by the worker build (`worker/app/build-site.mjs`, `cloud/cloudmode.js`), so the wording must follow the mode there; not changed yet.
- Capacity detail panel, Armor Triage signed-out banner, nav drawer and toolbar overflow menu, Command Operations redesign and credential lifecycle, worker profiles (Eco/Balanced/Turbo), large inventory benchmarks, Discord display names, SVG emblem/favicons, before/after screenshots at all widths, WebKit and physical devices.
- Artwork rights verification and owner approval of final placement and icon proofs.

## Test status
Node unit suites (statview, loadout, studio, buildopt) pass. The legacy Playwright suite (`tests/run_all.py`) was **not** run: it needs the `C:\home\claude` junctions, which currently point at another worktree; repointing them would disturb that session. Run it from a machine set up per CLAUDE.md before release.
