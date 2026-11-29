# Roll intelligence pipeline

Keeps the god roll data current with no daily upkeep, built for a clan of about eight people. It relies on public curators and Bungie's own data, not on the app's users. Everything runs on GitHub Actions and GitHub Pages; the Cloudflare worker you already have is optional.

## How it fits together

```
intel/sources.json (registry, on main, changed by PR)
        │
.github/workflows/roll-intelligence-sync.yml   every 6 h at :17 UTC, Run workflow, PR dry run
        │  node tools/intel/sync.js
        │    ├─ Bungie manifest: version check, tables downloaded only when the version changes
        │    ├─ wishlists: ETag / If-Modified-Since, retries 1 s, 2 s, 4 s, checks, last good copy kept
        │    ├─ Bungie news: patch note links for a human
        │    ├─ Clarity: skipped until permission is recorded
        │    ├─ rebuild with the app's own parser + rollengine.js, validated against manifest perk pools
        │    ├─ engine estimates for weapons no curator rated (labelled, never a verdict)
        │    ├─ diff: new weapons, changed picks and why, perk text changes to review
        │    └─ publish a checksummed snapshot only when validated data changed
        ▼
intel-data branch (force pushed single commit: last 20 snapshots + status files)
        │  publish → gh workflow run pages.yml
        ▼
GitHub Pages /intel/ (latest snapshot + status files)
        ▼
index.html: loadIntel() → RollEngine.setIntel / setTrust → Why panel, Settings → Roll Intelligence
```

### Existing pieces reused

- **Parser and engine**: `sync.js` loads the wishlist parser out of `index.html` and `rollengine.js` the same way the engine tests do. The published picks and the browser's picks come from the same code.
- **Pages deploy**: `pages.yml` copies the latest snapshot into the site. A publish starts it with `gh workflow run`.
- **Secrets**: the manifest uses the existing `BUNGIE_API_KEY` repo secret. No new secrets on GitHub.
- **Worker**: the sign-in worker gets two optional extras: an admin sync route and a keepalive cron.
- **Browser caches**: unchanged. The app still parses the lists itself; the published data adds estimates, change notes and health. It's cached in IndexedDB under the new key `intel` (30 minutes).

## Source registry (`intel/sources.json`)

Each source has `id`, `name`, `url`, `type` (`dim-wishlist`, `bungie-manifest`, `bungie-news`, `clarity`), `curator`, `appList` (the list name the app uses, so trust weights line up), `mode`, `enabled`, `trust` (0 to 3, default 1), `activities`, `license` (`ok`, `name`, `requires`) and `expect` (`minLines`, `minBytes`, `minWeapons`).

Runtime fields live in `intel-data/intel/state.json` per source: `lastSuccess`, `lastAttempt`, `status`, `version` (content checksum or manifest version), `etag`, `lastModified`, `lines`, `bytes`, `validation`, `usingLastGood`, `note`.

To add a source: add an entry with `license.ok: true` once you're sure you may use it, and open a PR. The PR runs a dry run against the real source. A new `dim-wishlist` needs no code change; `trust` scales how much each of its curators counts in the agreement score.

| Source | Status | Licence |
|---|---|---|
| DIM Community (voltron) | On | MIT |
| Aegis Endgame PvE | On | No license file; published for DIM import. Only derived picks are published |
| Giggletwig Monument PvE / PvP | On | Same as Aegis |
| Bungie manifest | On | Bungie API terms |
| Bungie news | On | Links only |
| Clarity | Off | No license file. Needs written permission (d2clarity.com/partnerships) |

## What happens to a new weapon

1. The manifest version changes, so the pipeline downloads the item and plug set tables and indexes every legendary weapon: name, type, intrinsic frame, and the perk pool per column.
2. Weapons not in last run's `known.json` are listed as new.
3. If curators list it, its picks are rebuilt, deduped by curator and validated against the pool.
4. If nobody does, the engine ranks every trait pair the pool allows for PvE, Boss DPS, Add clear, PvP and Trials using the versioned mechanics tags only. Pairs where neither perk is tagged get no estimate. The result is published as `prov` with the engine and mechanics versions, and shown as "Engine estimate, not a community pick".
5. When a trusted list rates it later, the next run replaces the estimate and records "Curator picks are now available (was an engine estimate)" with the old estimate as "Before".

An estimate never changes a verdict: a weapon with only an estimate stays Review.

## Reliability

| Requirement | How |
|---|---|
| Last known good data kept | Each list's last good copy is cached; `latest.json` only moves after a snapshot is written and read back |
| No empty or corrupt replacements | HTML pages, too few lines or bytes, a drop of over 40% or a 3x jump are rejected. A manifest with too few weapons or 20% fewer than before is rejected. A build with half the weapons or picks of the last one isn't published |
| Retries | Network errors, 429 and 5xx: 4 tries with 1, 2 and 4 s backoff plus jitter |
| Schema checks | Manifest needs version and content paths; news needs an article list; snapshot schema 1 is checked again in the browser |
| No needless downloads | ETag and If-Modified-Since on lists (GitHub raw answers 304); manifest tables only on a version change; download cache in actions/cache |
| Only publish on change | Checksum of the validated content (timestamps excluded). Status files update every run; snapshots and deploys only on change |
| Rollback | Last 20 snapshots with checksums. Run the workflow with `rollback` = a version; that pins it until a run with `unpin` |
| Monitoring | Failed run or a source with no good sync for 3 days opens (or comments on) an issue labelled `intel-sync`; the next healthy run closes it. Each run writes a summary table in Actions |
| 60 day schedule pause | GitHub pauses scheduled workflows in a public repo after 60 days without activity. The dashboard warns after 3 days with no good sync and says how to re-enable. The optional worker cron re-enables the workflow and starts a run when the last good one is over 12 h old |
| No overlapping runs | Workflow `concurrency` group, queue not cancel |
| Repo size | The data branch is one force pushed commit, so old snapshots don't pile up in git history |

## Sandbox updates

- **Perk and frame text**: every trait, intrinsic and origin description is fingerprinted. When Bungie changes one, the perk goes on the "Needs a human" list with the number of affected weapons and whether it has a mechanics tag. Those weapons are recalculated and their change note says "Perk or frame description changed (needs review)". Scores keep the current hand checked tag; nothing is reinterpreted automatically.
- **Patch notes**: Bungie news titles that look like updates or balance changes are listed with links, marked "to review".
- **Closing the loop**: after checking, update the tags in `rollengine.js` and bump `MECH_VERSION`. Open review items recorded against the old version move to done, and every weapon is recalculated with the reason "Engine or mechanics version changed".
- **Previous ratings**: kept in the snapshots, and each change note carries the previous top pick.

## Settings, Roll Intelligence

A drawer under Settings. It shows:

- engine version, last good sync, next expected sync, weapons indexed, validated picks, sources in use, engine estimates and data version
- a table of every source with its health: status, last good sync, last try, version, lines, trust, activities and licence, with stale sources highlighted
- new weapons, updated picks with the reason and the previous pick, and engine estimates
- what needs a human: perk text changes and patch notes
- the last 10 syncs

Warnings appear for a late sync, a probable schedule pause, a pin and stale sources.

**Admin sync.** "Run it on GitHub" opens the workflow page, where only people with write access can click Run workflow. With the optional worker set up (`worker/README.md`), "Run sync now" appears for signed in users. The worker checks the Bungie sign-in with Bungie, only accepts ids in `ADMIN_BUNGIE_IDS`, refuses while a run is queued or running, and keeps the GitHub token in Cloudflare.

## Tests

| File | What |
|---|---|
| `tests/intel_tests.js` (37 checks) | First publish; curator dedupe (9 lines → 3 curators); invalid picks dropped; estimates for unrated weapons; exotics skipped; trust weights; Clarity not downloaded; source health; patch notes; 304 path with no manifest download; new manifest with a new weapon and perk text change; only changed weapons recalculated; estimate replaced by curator picks with reason; shrinking list, HTML page, retries, persistent 500; empty manifest, manifest losing weapons, no API key; rollback, pin, unpin, bad rollback; snapshot pruning |
| `tests/worker_tests.mjs` (12 checks) | Origin check, sign-in required, non-admin refused, busy refused, admin starts a run, token never returned or sent to Bungie, not set up; cron re-enables a paused workflow and starts a run, does nothing without the secret |
| `tests/e2e_intel.py` | Runs both, then opens Settings with mocked published files: every dashboard section, no admin button without the worker, the Why panel estimate and change note, verdict stays Review |

Live check against the real lists (bungie.net isn't reachable from my sandbox, so the manifest was stood in by one built from the lists' perk data): 1,267 weapons, 22,102 validated picks, 120,064 duplicate lines merged, 6.3 s and 300 MB peak; the snapshot is 1.5 MB. The second run got 304s from GitHub, recalculated nothing and published nothing (3.2 s).

## Limits

- **Not run against Bungie yet.** The manifest and news code follow Bungie's documented API shapes and are covered by tests with fakes; the first real run happens when the workflow runs on GitHub. A PR dry run does that before merging.
- Scheduled workflows only run from the default branch, so the six hour schedule starts after merge. Before that, only the PR dry run and tests run.
- The real item definition table is large (hundreds of MB); the step uses 6 GB of heap on GitHub's 16 GB runners and only downloads it when the manifest version changes.
- Estimates only cover perks with mechanics tags (about 110). Weapons whose perks are all untagged get no estimate.
- The browser still downloads and parses the full lists for owned weapons. Serving the prebuilt picks instead would make first loads faster; not done here.
- Aegis and Giggletwig have no license files. Only derived picks with curator names are published, never the lists. Remove them from the registry if their authors object.

## Running it

- Locally: `node --max-old-space-size=6144 tools/intel/sync.js --data intel-data --cache .intel-cache --dry-run` (set `BUNGIE_API_KEY` in your shell; never in a file).
- On GitHub: Actions, Roll intelligence sync, Run workflow. Options: force, rollback, unpin.
- First run creates the `intel-data` branch. Don't protect that branch; the workflow force pushes it.
