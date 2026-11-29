# Development progress (resume point)

Roadmap: four PRs, one at a time, each from the latest `main`, no merge without approval.
Briefs: Tower 2.0, Roll Intelligence v2 (updated master brief), Autonomous Operations, plus the "Development resume and updated requirements" brief (Nov 28 2026), which supersedes conflicting UI requirements.

## Done and merged
- Roll engine v2 (PR #47), roll intelligence pipeline (PR #48), actions/cache v5 (PR #49)
- Discord webhook test workflow (`.github/workflows/discord-webhook-test.yml`): both webhooks verified by the user

## PR 1: `feature/tower-intelligence-v2` (in progress, existing PR, do not merge before live calibration)

### Tower 2.0
- [x] Notification engine `towerintel.js` + `tests/tower_tests.js` (40 checks)
- [x] Character context, compare all, stale guard, backoff, activity panel, detail panel
- [x] Map rebuilt from the user's in-game screenshot (`/mnt/user-data/uploads/4d1f8d63-image.png`, 1200 x 675):
      `assets/tower-map.webp` (cleaned: UI and baked icons removed by exemplar fill / floor fill + line bridging),
      `assets/tower-lines.svg` (traced line layer). Scripts: `tools/towermap/clean.py`, `tools/towermap/lines.py`.
      Do not redo the image processing unless the reference changes.
- [x] Vendor positions measured from that screenshot (`VENDORS[].pos`, `at` = icon / glow / guess / edge). towerPos v3.
- [x] Pan, zoom (buttons, ctrl + wheel), reset, full screen, icon fallback (initials), unlisted vendors dimmed
- [x] The 5 regression failures fixed: icon fallback route order, stale only after the simulated outage, pan check,
      full screen fit, card overflow (theme.css buttons are nowrap: `.twrowv{white-space:normal}`)
- [x] Mobile feedback loop (grid column grew with the zoomed map + ResizeObserver) fixed: `.twlayout > *{min-width:0}`
- [x] Visual baselines `tests/fixtures/visual/tower_desktop.png`, `tower_mobile.png`
- [x] Tower dev tools moved to the admin view `tower.html#admin` (Tower Configuration, Vendor Diagnostics), reached from Settings → Administration

### Navigation and pages (resume brief sections 4 to 12)
- [x] Settings separate from Home; Settings groups: General, Roll Intelligence, Administration
- [x] Home = Guardian Command Center (signed in) / landing page (signed out)
- [x] My Weapons and Weapon Lookup as separate views, no top tabs, sidebar entries, old links still work
- [x] My Weapons loads from the signed-in account (cross save, primary, saved pick, account picker), no handle field, account isolation
- [x] Weapon Lookup public (no sign-in), landing page (recent, new, updated, browse by type / frame / activity), `#lookup=<hash>`, theoretical builder
- [x] tests/e2e_nav.py, docs, CLAUDE.md
- [x] Package `tower-intelligence-v2-final.zip`; PR #51 opened, CI green (Pillow added to tests.yml)
- [x] Live validation round 1 (Nov 28): owner saw only Rahool amber. Fixed from code review: location-less sub screens dropped, per-vendor missing stock, failureIndexes / unlocks, services per display category, engram signal (inferred), exclusive state filters, detail panel clutter and duplicates, tooltip over panel, stale rendering, desktop map fit, calibration table with classification vs rendering, account stash per owner, Home freshness states. New tests: tower_tests.js 12th section (65 checks), e2e_tower_states.py, e2e_nav.py account and first sign-in checks.
- [ ] Owner runs calibration against the game and sends the mismatch report; fix what it shows; owner approves; merge #51. PR 2 only after that.

### Deferred from PR 1 (documented, not built)
- Lookup filters for rarity, element, slot, ammo, source, craftable, adept, Trials / Comp / Control / GM / Raid DPS: the lite manifest and the snapshot don't carry them yet. PR 2 (activity scoring) is the natural place.
- Home: featured activities and vendor rewards beyond the Tower summary need Today / Vendors data saved the same way (`towerSummary` pattern).
- Operations Dashboard in Settings → Administration: PR 4.

## Task 01: Tower map accuracy and animated glows (`fix/tower-map-accuracy`, from main e0f00cf)
PR #51 and #52 merged; #52 deployed. Deployed assets verified equal to the repo, so caching was not the cause.
- [x] Root cause of the static ring: unclosed `:root{` in tower.html's style nested every rule, so `@keyframes` were dropped. Block closed; every page rule has an explicit `:root ` prefix (same specificity against theme.css). Computed style diff, 9 states, every element and property: 0 changes
- [x] Director style glow: halo breathe + short rays + ripple, 2.2 s, opacity/transform only, steady icon; amber = softer app note, no rays; neutral, away, unknown, stale static
- [x] Glow animation setting (Auto / On / Off, `towerMotion`), reduced motion note; refresh no longer paused by an open panel
- [x] Calibrated against the owner's in-game screenshot (icon glyph identity, transform fitted on 5 verified vendors, confirmed by wall edges): Xûr to his Bazaar IX icon, Saint-14 to the Hangar, Ikora confirmed, the three archives placed, landing zone on the fast travel icon, area labels moved. Map zones; olive fleck removed (the curved structure stays: it is real); duplicate pins folded
- [x] Rank at cap noted in diagnostics; calibration rows carry the map spot provenance
- [x] Tests: tower_tests.js 86 checks (new section 13 with an in-game calibration fixture), new e2e_tower_motion.py, e2e_tower.py and e2e_tower_states.py still pass. Fixture data only
- [ ] Owner: Move pins for Ada-1, Hawthorne and Amanda (not identifiable in the reference); same character, same moment calibration report
- [ ] Not verified live: no authorized test session was run by Claude
- [ ] Outstanding live calibration issue: the owner's in-game Director shows Zavala green and Rahool neutral, the site showed the opposite. No API evidence explains it yet (no documented field says a pin glows; Rahool amber comes from the app's own blocked note). Keep open until a same character, same moment calibration report settles it
- Not fixed here (scope): character.html, shaders.html and vault.html also open `:root{` without closing it (no keyframes there today). Moved to Task 02A as required cleanup

## Task 02A: required application-wide CSS cleanup (do first in 02A, not started)
- [ ] Close the malformed `:root{` blocks in `character.html`, `shaders.html` and `vault.html` the way tower.html was fixed in #53: close the variables rule, prefix each page rule with `:root ` so it keeps outranking theme.css, then run a computed style diff per page (every element, desktop / mobile / open panels) and expect 0 changes. Today those pages have no `@keyframes`, so nothing is visibly broken, but any animation added there would be silently dropped

## PR 2: Roll Intelligence v2 gaps (after PR 1 is merged)
Stat dimensions, meta tier vs roll quality, recommendation types, activity filters, clan favorites, equipped / loadout / niche protection, Clarity adapter behind a disabled flag (partnership email already drafted), benchmarks.

## PR 3: Apply God Perks for This Weapon (after PR 2)

## PR 4: Autonomous Operations (after PR 3)
Discord channels: `#d2-roll-check` (public, webhook "D2 Roll Intelligence", secret `DISCORD_UPDATES_WEBHOOK_URL`) and `#d2-system-health` (private, "D2 Operations", `DISCORD_HEALTH_WEBHOOK_URL`). The test workflow footer already says `#d2-roll-check`.

## Known test flakes
- `e2e_block`, `e2e_vault_inv` occasionally time out under `-j 4`; they pass on the automatic retry.
- Headless Chromium can refuse one element screenshot; `visual()` in e2e_tower.py retries once.
