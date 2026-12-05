# 05K first slice: measurements, limits and owner checklist

**These are local, simulated measurements. Nothing was measured on production, on staging, on a phone or through any real cache or CDN, and no world wide speed claim follows from them.**

## How they were taken
- Baseline: unchanged `c7e7f73` (05J.1's later commit changes no page). Candidate: this branch at `519e89c`.
- Same machine (Windows 11), Playwright Chromium, same harness, `tests/perf_05k.py`.
- Bungie is a mock. Each request waits 250 ms plus its gzip size at 20 Mbps. CORS preflights are not modelled.
- The public definition tables of manifest `245114.26.10.13.2000-1-bnet.66137` were downloaded once into a scratch folder (never committed).
- Routing large bodies through the harness adds its own time, equally to both. **Compare the columns; do not read the absolute times as what a player sees.**
- 10 runs per scenario (5 at 4x CPU throttling). With so few samples "p95" is close to the slowest run.

## Results (p50 / p95 ms)
| Scenario | Baseline | Candidate | Requests | Compressed bytes |
|---|---|---|---|---|
| Names for My Weapons, Armor, Vault, first visit | 17341 / 17474 | 9238 / 9266 | 6 → 5 | 5.74 MB → 2.88 MB |
| Same, next visit | 854 / 863 | 881 / 897 | 3 → 3 | 6 kB → 6 kB |
| Two pages opened cold at once | 14928 / 14948 | 8756 / 8840 | 5 → 4 | 5.74 MB → 2.87 MB |
| 300 small type lookups, first time | 4078 / 4612 | 812 / 818 | 300 → 5 | **101 kB → 860 kB** |
| Same, after a reload | 12 / 13 | **25 / 28** | 0 → 0 | 0 |
| 600 armor plug definitions, first time (shipped behaviour) | 19762 / 19791 | 19760 / 20234 | 600 → 600 | 1.18 MB |
| Same, after a reload | 38 / 43 | 38 / 39 | 0 | 0 |

### 4x CPU throttling
| Scenario | Baseline | Candidate |
|---|---|---|
| Names, first visit | 19916 / 20054 | 10779 / 10857 |
| Names, next visit | 1212 / 1502 | 1281 / 1282 |
| Small type lookups, first time | 4306 / 4851 | 1143 / 1152 |
| Same, after a reload | 57 / 77 | **102 / 104** |
| 600 plug definitions, first time | 20932 / 20947 | 20926 / 21410 |

### Main thread and memory (no network delay, so only local cost shows)
| 210 plug set and perk lookups | Baseline | Candidate |
|---|---|---|
| First time, 1x / 4x CPU | 209 / 380 ms | 524 / 859 ms |
| Longest task, first time, 4x | none over 50 ms | **160 ms** |
| JS heap added, first time | 0.4 MB | **9.2 MB** |
| After a reload, 1x / 4x | 11 / 51 ms | 21 / 83 ms |
| JS heap added, after a reload | 0.4 MB | 0.4 MB |

## Slim plug data (not enabled; local files only)
| | Baseline path | With `dataBase` pointing at a local release |
|---|---|---|
| 600 plug definitions, first time | 19762 ms, 600 requests, 1.18 MB | 4792 ms, 6 requests, 2.02 MB |
| After a reload | 38 ms | 70 ms |

Release built from the real table: 14,536 plugs, 2.0 MB compressed in six files (index 73 kB, armor 258 kB, cosmetic 1.24 MB, other 355 kB, subclass 67 kB, weapon 12 kB); 51 MB decoded; parsing the source 0.9 s and building 1.3 s in Node. Parity: all 14,536 definitions give the same `ModRules.modFromDef` and `plugKind` result, and every field that is not on the dropped list is identical.

**This is not what players get from this PR.** It needs the redistribution decision first.

## Second checkpoint: local plug data, worker, search (Dec 4 2026)
Everything above this heading describes the first slice (`519e89c`) and was measured with a different harness (large bodies routed through the browser tool). **Do not compare its absolute numbers with the ones below.** Here the baseline (`c7e7f73`) and the candidate are both served by a local server; Bungie is simulated (250 ms plus gzip size at 20 Mbps); headless Chromium, Windows 11 desktop; "x4" is 4x CPU throttling, a stand in for a slow machine and not a phone. 5 samples unless noted.

### Names, lookups and plug definitions (p50 / p95 ms)
| Scenario | Base x1 | Candidate x1 | Base x4 | Candidate x4 |
|---|---|---|---|---|
| Names, first visit | 4642 / 4716 | 2903 / 2931 | 7369 / 7501 | 4605 / 4627 |
| Names, next visit | 862 / 876 | 890 / 893 | 1206 / 1228 | 1288 / 1291 |
| Two pages cold | 2410 / 2448 | 2359 / 2399 | 3563 / 3635 | **3764 / 3800** |
| 300 small lookups, first time | 4101 / 4606 (300 requests, 101 kB) | 553 / 559 (5, 860 kB) | 4291 / 4749 | 595 / 595 |
| Same, after a reload | 13 / 14 | 7 / 8 | 56 / 60 | 32 / 33 |
| 600 plug definitions, first time | 19761 / 19769 (600 requests, 1.18 MB) | 5138 / 5369 (1, 8.8 MB in this harness; about 10.6 MB as Bungie serves it) | 20950 / 20965 | 5713 / 5741 |
| Same, after a reload | 36 / 37 | 21 / 22 | 165 / 170 | 99 / 99 |

No main thread task over 50 ms started during the plug definition steps. Names on a next visit are slightly slower than the baseline (3 to 7 percent), and two cold pages at 4x are 6 percent slower.

210 small lookups with no network delay: first time 208 / 377 ms on the baseline and 474 / 598 ms on the candidate (x1 / x4), after a reload 10 / 45 and 7 / 30. Page JS heap added went from 9.2 MB (first slice) to 0.4 MB, and the 160 ms task is gone.

### Armor Optimizer, time until items are ready (`tests/perf_05k_opt.py`)
Fixture account with 400 extra real plug hashes; the page's own `OptPerf` marks; median of 3.

| | Cold x1 | Cold x4 | Warm x1 | Warm x4 |
|---|---|---|---|---|
| Baseline | 15750 | 16320 | 346 | 539 |
| Candidate without the local copy | 15716 | 16430 | 336 | 492 |
| Candidate with the local copy | **7809** | **8432** | 333 | 487 |

Targets: warm under 3 s is met by all; cold under 15 s is met **only with the local copy**. These are local, simulated results; neither target is verified on a deployed site. Without it (Safari, Firefox, phones, limited connections) preparation is unchanged and just misses 15 s in this fixture. Optimizer results are identical either way (`tests/e2e_opt_localdefs.py`).

### Memory cost of building the local copy
Browser private memory, all test browser processes, sampled every 100 ms, two runs each: baseline peaks 172 and 176 MB; candidate while building 390 and 435 MB (largest single process 322 and 368 MB against about 105 MB). **The build costs about 220 to 260 MB for a few seconds.** It therefore runs only where the browser reports at least 4 GB of device memory and is not a phone. The page's own heap is not affected (the work is in a worker).

### Search and pickers
Loadout Studio, 1,520 items, 15 samples, p95, candidate against baseline: warm open 18.9 / 16.2 ms, pick 20.3 / 18.5, search 1.1 / 1.1, 1,200 cosmetics open 12.8 / 13.7 and search draw 91 / 92.8. Not changed by this work.

Vault search (`tests/bench_vault.py`, synthetic vault, ten searches, median / max ms):

| Items | Base x1 | Candidate x1 | Base x4 | Candidate x4 |
|---|---|---|---|---|
| 300 | 149 / 162 | 22 / 24 | 214 / 229 | 65 / 182 |
| 1,500 | 174 / 181 | 30 / 33 | 376 / 396 | 235 / 248 |
| 3,000 | 201 / 211 | 39 / 43 | 580 / 599 | 310 / 318 |

Two causes: the filter bar's counts read the search text again for every item and every filter group, and a fixed 120 ms wait. Counts are now read once per item (equal results, tested in `tests/view_tests.js`), and the wait is skipped where the last search drew in under 30 ms. The 50 ms desktop target is met up to 3,000 items. The throttled stand in is roughly halved and still above 50 ms. The count change also applies to My Weapons, whose search was not timed.

## First slice: what improved, what did not, what got worse
- Better: the item names are downloaded once instead of twice for someone who uses My Weapons and any other page, and once instead of once per tab. Small type lookups take far fewer requests on a first visit.
- Unchanged: item and plug definition reads, which dominate the Optimizer's preparation. **The 3.1 and `docs/05k-optimizer-performance-requirements.md` time to usable targets are not met**, and background preparation was not built.
- Worse: first time table use costs more bytes (a whole table for some of its rows), one long task on a slow CPU, about 9 MB of heap on that page, and warm repeat lookups take about 13 ms (1x) to 45 ms (4x) longer because each saved record is checked and then read. Under 100 ms at 1x; at 4x the candidate is at 102 ms.

## Targets in the 05K brief (section 8), after the second checkpoint
Local, simulated, desktop. Nothing was measured on a phone, staging or production.

| Target | Status | Condition |
|---|---|---|
| Optimizer usable under 15 s, cold | Local result only: met with the local copy (7.8 to 8.4 s), **missed without it** (about 15.7 to 16.4 s). **Not verified on a deployed site** | Without it: Safari, Firefox, phones, data saver, cellular |
| Optimizer usable under 3 s, warm | Local result only (under 0.6 s). **Not verified on a deployed site**; the staging check did not confirm it | |
| Optimizer output unchanged, with and without caches | Met (tested) | |
| Local search and filter p95 within 50 ms, desktop | Vault: met up to 3,000 items (maximum of ten searches 43 ms) | My Weapons search not timed |
| Same on a slow machine (4x CPU) | **Missed**: Vault 65 to 310 ms median | Roughly half the baseline |
| Picker feedback p95 within 100 ms | Met in Loadout Studio | |
| No avoidable main thread task over 50 ms | Met for definition reads. **Missed** for Vault at 4x (84 to 162 ms, smaller than the baseline) | |
| No full redownload on an unchanged version | Met (tested) | |
| No partial activation or mixed versions | Met in tests | |
| Names on a next visit; two cold pages at 4x | **Slightly slower** than the baseline (3 to 7 percent) | |
| Cached page navigation p95 within 100 ms | Not measured | |
| Warm app startup within 1 s, cached inventory within 500 ms | Not measured end to end | |
| Warm public edge response | Not applicable: no edge delivery exists | |

## Tests
- `tests/gamedata_tests.js` (66 checks), `tests/e2e_gamedata.py` (page level), through `tests/run_all.py`.
- Full suite on `519e89c` (first slice), locally on Windows: 123 tests, 0 failed, no retries.
- An earlier head failed two tests (`e2e_cloud_app.py`: its fixture served an empty item names file, now refused, so the fixture serves one item; `e2e_game_loadouts.py`: a real ordering regression from added awaits, fixed).

## Found on the way and fixed
`loadouts.html` fills one map with slot names, icons and colors from two places (whole tables and per hash reads), and the later answer used to win. The new read timing let an empty fixture answer replace a good one (`e2e_game_loadouts.py`). A per hash answer now only fills what is missing. With real data both sources agree.

Later changes, decisions, targets and the staging plan: `docs/05k-release-readiness.md`.

## Owner checklist before and after any merge
1. Signed in, open My Weapons, then Armor Triage, then Vault: item names appear, the names download happens once.
2. Compare a few definition backed values against the live site on the same game version: armor mod names and costs in Armor Triage, a weapon's detail view stats, Tower vendor names. A saved table now answers where the per hash read did; this could not be compared live.
3. A phone: first visit to a weapon detail view and Loadout Studio stays responsive.
4. Settings, re-download, then a page: data returns; tags, notes and builds are untouched.
5. Decide: may this project publish a trimmed copy of Bungie's definitions? (`docs/manifest-edge-architecture.md`)
6. Staging: rebuild with `tools/deploy/build-staging-site.ps1` and check pages load under its content security policy. Not done: no staging deployment was made.
