# Armor Optimizer performance: 05K requirements (owner finding F)

Observation: about one minute before the Armor Optimizer was usable, while the search itself reported 0.48 s. The search time is not the application speed. 05J adds the measurement only; the fixes are 05K and are not started.

## 1. Instrumentation added in 05J (numbers only, nothing is sent)
`window.OptPerf` (optimizerview.js) and a `timing` object on every optimizer result (armoroptimizer.js). Read `OptPerf.report()` in the console; the first usable result also logs `[optimizer timing]`.

| Key | Meaning |
|---|---|
| `inventoryMs` | account lookup plus the profile read (inventory retrieval, loadouts.html `scan`) |
| `manifestMs` | waiting for the item manifest (`loadDefs`) after the profile arrived |
| `defsMs`, `defsWanted`, `defsNet` | armor plug and tuning definitions: time, how many hashes were missing from memory, Bungie requests the browser made (0 = everything came from the IndexedDB cache) |
| `ingestMs` | the whole read to optimizer-ready step (`OptView.ingest`) |
| `search_prepareMs` | request preparation and filtering |
| `search_workerStartMs` | time from starting the workers to the first message |
| `search_computeMs` | the search computation (what the page used to call the search time) |
| `search_cacheHit` | the result came from the in-memory result cache |
| `renderMs` | drawing the results |
| `searchTotalMs` | the whole run call to drawn results |
| `at_itemsReady`, `at_usable` | milliseconds from navigation start to optimizer-ready and to the first drawn result (**time to usable**) |
| `cacheWarm` | no Bungie definition request was needed |

Test: `tests/e2e_opt_workflow.py` asserts every phase is present, numeric, and that time to usable is not the computation time.

## 2. Measurement protocol for 05K (owner's inventory, not a synthetic one)
Record cold (cleared site data, first visit) and warm (second visit, same session, and a later session) runs, with: Bungie request count and bytes per phase, IndexedDB cache hits and misses (`ent:` and `manifestArmor`), worker start time, compute time, render time, total time to usable, device and browser. Report all phases together, never the computation alone. Compare against the 05J baseline in this document once recorded.

## 3. Requirements to add to 05K acceptance
1. **Background preparation:** start the profile read with components 304 and 310, the plug definition fetch and the request preparation as soon as Loadouts or the Optimizer link is opened or hovered, not on the first Optimize press.
2. **Cache reuse:** persist the armor plug and tuning definitions between visits (version keyed by manifest), read them in one IndexedDB pass, and skip any network request when all hashes are cached; keep the per-account result cache and show when a result is from cache.
3. **Automatic readiness:** the page shows a determinate "Preparing armor data (n of m)" state, enables Optimize the moment preparation completes, and with Auto optimize on runs the first search without a click.
4. **Worker startup:** create the worker pool during preparation so startup overlaps definition loading; keep the single-thread fallback.
5. **Budget:** time to usable on a warm cache under 3 s and on a cold cache under 15 s for the owner's inventory on a recent laptop, with the measured breakdown attached; any phase over 30% of total gets its own fix or an explanation.
6. **No regression of results:** exactness suite (`tests/optimizer_tests.js`) unchanged; results identical with and without caches.
7. **Honest reporting:** every UI and doc statement about speed names the total time to usable, with the computation time as a separate, labelled number.
