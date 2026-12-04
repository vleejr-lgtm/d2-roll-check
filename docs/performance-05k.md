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

## What improved, what did not, what got worse
- Better: the item names are downloaded once instead of twice for someone who uses My Weapons and any other page, and once instead of once per tab. Small type lookups take far fewer requests on a first visit.
- Unchanged: item and plug definition reads, which dominate the Optimizer's preparation. **The 3.1 and `docs/05k-optimizer-performance-requirements.md` time to usable targets are not met**, and background preparation was not built.
- Worse: first time table use costs more bytes (a whole table for some of its rows), one long task on a slow CPU, about 9 MB of heap on that page, and warm repeat lookups take about 13 ms (1x) to 45 ms (4x) longer because each saved record is checked and then read. Under 100 ms at 1x; at 4x the candidate is at 102 ms.

## Targets in the 05K brief (section 8)
| Target | Status |
|---|---|
| Data updates: no full redownload on an unchanged version | Met for item names and tables (tested) |
| Data integrity: no partial activation or mixed versions | Met in tests for this slice |
| No avoidable main thread task over 50 ms | **Missed** on a first table read at 4x CPU (160 ms) |
| Cached navigation, search and filter, picker, optimizer, 60 FPS, idle CPU | **Not measured** for this change |
| Warm app startup within 1 s, cached inventory within 500 ms | **Not measured** (the names step alone is about 0.3 s per page in this harness) |
| Warm public edge response | Not applicable: no edge delivery exists |
| Optimizer output unchanged | Optimizer unit and page tests pass; no engine file changed |

Not measured at all: signed in large inventory (1,500+ items, 50+ builds, 1,000+ cosmetics), import, sync, search and filter, memory on a device, any region.

## Tests
- `tests/gamedata_tests.js` (66 checks), `tests/e2e_gamedata.py` (page level), through `tests/run_all.py`.
- Full suite on `519e89c`, locally on Windows: 123 tests, 0 failed, no retries.
- An earlier head failed two tests (`e2e_cloud_app.py`: its fixture served an empty item names file, now refused, so the fixture serves one item; `e2e_game_loadouts.py`: a real ordering regression from added awaits, fixed).

## Known limitation found on the way (not changed here)
`loadouts.html` reads slot names, icons and colors both one by one and from whole tables into the same map; the last answer wins. With real data both are the same, so nothing shows, but it should be one source.

## Owner checklist before and after any merge
1. Signed in, open My Weapons, then Armor Triage, then Vault: item names appear, the names download happens once.
2. Compare a few definition backed values against the live site on the same game version: armor mod names and costs in Armor Triage, a weapon's detail view stats, Tower vendor names. A saved table now answers where the per hash read did; this could not be compared live.
3. A phone: first visit to a weapon detail view and Loadout Studio stays responsive.
4. Settings, re-download, then a page: data returns; tags, notes and builds are untouched.
5. Decide: may this project publish a trimmed copy of Bungie's definitions? (`docs/manifest-edge-architecture.md`)
6. Staging: rebuild with `tools/deploy/build-staging-site.ps1` and check pages load under its content security policy. Not done: no staging deployment was made.
