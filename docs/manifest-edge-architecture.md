# Manifest delivery architecture (05K)

Status: draft PR. Nothing here is deployed, published or provisioned. No Cloudflare resource, credential, route or workflow was created or changed.

## What this slice changes
1. Item names are downloaded once per manifest version and shared by every page and tab (`gamedata.js`). Ten pages had their own copy of the loader, in two separate caches.
2. Definition types that are asked for many hashes at a time are read from Bungie's whole table, once per table file.
3. Plug definitions asked for in bulk (150 or more not yet saved) can be trimmed **in the browser** from Bungie's own item table, in a Web Worker (`gamedata.worker.js`, `slimrules.js`). Nothing is published; each browser keeps its own copy.
4. A slim file format for serving that data from this site, a builder and a local publisher exist and are tested. The browser reader is off: it runs only when `config.js` sets `dataBase`, and nothing sets it or publishes data.

## Delivery topology (unchanged)
```
Browser ── pages, scripts ──────────────► GitHub Pages (production)  or  Access protected Worker (staging)
        ── manifest, content files ─────► www.bungie.net            (definition files: no key, no account)
        ── per hash definitions, profile ► www.bungie.net/Platform  (API key; account reads with a token)
        ── (not enabled) data/v1/ ──────► this site's own origin     only if the owner approves publishing
```
Hosting, OAuth callback, BFF, session, WebAuthn, sync and D1 are untouched.

## Definition dependency map
| Data | Source | Used by | Cache key (IndexedDB `kv`) | Invalidated by |
|---|---|---|---|---|
| Item names (trimmed lite table) | content file | My Weapons, Lookup, Armor Triage, Vault, Characters, Today, Tower, Vendors, Shaders, Loadouts, Studio, Optimizer, Import | `manifestArmor` (older weapons only copy `manifest2` is read while current, then removed) | manifest version |
| Armor set names | content file | same | inside `manifestArmor` | manifest version |
| Small tables (stat, stat group, bucket, damage type, socket type, place, destination, faction, season, plug set, sandbox perk, objective) | content file when enough hashes are asked for, else per hash | detail view, roll card, Characters, Studio, Armor Triage, Tower, Vendors, Today | `defTable:<Type>` | the table's content path |
| Single definitions (item, vendor, loadout identifiers and anything above) | per hash API read | all | `ent:<Type>:<hash>` | manifest version |
| Plug items (optional) | this site, `data/v1/` | roll card, Armor Triage mods, Optimizer, Studio | `defRelease`, `defChunk:<name>` | release build id, chunk checksum |
| Activity tables | content files (`today.html`, unchanged) | Today | `manifestToday` | manifest version, schema |
| Shader list | derived from lite and collectible tables | Shaders | `manifestShaders` | manifest version, `v` |
| Set bonus text | set table and sandbox perks | Armor Triage, Optimizer | `armorSetInfo` | manifest version |
| Wishlists and roll intelligence | community lists, `intel-data` | Weapons, Lookup, Tower, Vendors | `wl:<url>`, `wlSlim`, `intel` | unchanged by 05K |
| Private data (profile, inventory, builds, tags) | Bungie account reads, this browser | account pages | never in any public cache | unchanged |

Settings and Home add no definition reads of their own. The shared build viewer (`#share=`) uses the Loadouts loaders. The owner console reads no definitions.

## Local transformation (used instead of publishing)
- The worker downloads the item table from `www.bungie.net`, splits it entry by entry (never one whole parse), keeps plug definitions without the unused fields, and stores them in parts with the content path. The record naming the parts is written last.
- It runs once per item table file, under a Web Lock, and only when the browser reports 4 GB or more of memory, is not a phone, has a screen of at least 600 on its short side, is not on a data saver or cellular connection and is known to have 400 MB of storage room. Settings, Data & Privacy turns it off for one browser and removes the copy; `localDefs: false` in `config.js` turns it off for everyone (Pages: repository variable `D2RC_LOCAL_DEFS` = `off`; staging: `-LocalDefsOff`). Details and limits: `docs/05k-release-readiness.md`.
- A failure, a short or truncated table or full storage leaves nothing half written, falls back to per hash reads and is not retried for a day.
- Cost: about 11 MB downloaded once per game update (against about 1.2 MB of per hash answers), about 51 MB of origin storage before compression, and a memory peak of about 220 to 260 MB for a few seconds. Benefit: `docs/performance-05k.md`.

## Options compared for public data delivery
| | Bungie content files (used now) | GitHub Pages static `data/v1/` | R2 behind a custom domain | Public data Worker with private R2 binding |
|---|---|---|---|---|
| Infrastructure | none | none | new bucket, custom domain, cache rules | new Worker, bucket, route |
| Redistribution by us | none | yes | yes | yes |
| Cost | none | free; soft bandwidth limit | R2 operations and storage | R2 plus Worker requests |
| Cache control | Bungie's headers | fixed short max-age | ours | ours |
| Slim plug data | no | yes | yes | yes |
| Status | shipped in this PR | **needs Bungie permission** | blocked: not approved | blocked: not approved |

Recommendation: ship slices 1 and 2 (no new infrastructure, no redistribution). Publishing needs Bungie's written permission (below). If that is ever obtained, publish to GitHub Pages first and revisit R2 only if bandwidth or caching measurements call for it. R2 does not make a browser's parse or storage faster.

## Terms: what may be cached and what may not be published
Read on Dec 4 2026 from https://www.bungie.net/7/en/Legal/terms (the page shows "Last Updated: Jun 18 2021" in its header and "Last updated April 1, 2024" in the body). This is an engineering reading, not legal advice.

- The API Terms let an approved app use API Data for non-commercial purposes, and say it "may retain copies of API Data" for uses the licence permits.
- They also say it "may not otherwise reproduce, modify, distribute" any portion of the API or API Data. The licence is not sublicensable.
- So: each browser fetching definitions from Bungie and trimming or caching them for its own use stays within what the app already does. **Serving a copy of Bungie definitions from this project's own site needs Bungie's prior written permission.** An owner decision alone is not enough.
- The content file requests carry no API key. Treating them as part of the same terms is the cautious reading, and the one used here.
- The Content Usage Rules require a specific notice ("© Bungie, Inc. All rights reserved. Destiny, the Destiny Logo, Bungie and the Bungie logo are among the trademarks of Bungie, Inc.") with shared content. About & Credits carries an attribution and trademark sentence, not this wording. **Owner item; no UI was changed.**
- **Existing matter for the owner:** the roll intelligence snapshot (`intel-data` branch and `_site/intel/`) already publishes item names and perk pools derived from the manifest. It predates 05K and was not touched.

Decision for 05K: nothing publishes definition content. `tools/manifest/release.js` stays a local tool, no real extract is committed, and tests use synthetic definitions only.

## How established apps deliver the manifest
- Bungie's wiki describes calling `GetDestinyManifest` and downloading the listed files (one JSON per definition type, or SQLite). It says nothing about caching. The page was last edited in 2019.
- DIM (`src/app/manifest/manifest-service-json.ts`, read Dec 4 2026) downloads the tables straight from `www.bungie.net`, trims some of them in the browser, stores one IndexedDB record per table, keys its cache on the content **path** because "Bungie can update the manifest file without changing that version", parses its two huge tables as a stream in batches because parsing one whole can get the page killed on iOS Safari, and retries a failed table with a cache busting query.
- Bungie caches a 404 on a manifest path for a day (Bungie-net/api issue 826).

## Resources and credentials needed if R2 is ever approved
Not requested now. Each needs its own approval: R2 enabled on the account (billing details may be asked for), one Standard class bucket per environment, a publisher credential limited to that bucket (CI only, protected environment), a read binding for a Worker or a custom domain (never `r2.dev` in production), cache rules limited to the data host. The existing 05I deployment token has no R2 permission on record and must not be widened without approval.

## Security
- Definition files are fetched with no API key, no token and no account data (`tests/e2e_gamedata.py`).
- Table paths must match Bungie's content path shape; `dataBase` must be a plain relative folder of this site. No arbitrary URL is fetched.
- Chunks are checked for length, SHA-256 and entry count before they are saved. A checksum finds corruption, not a hostile publisher: whoever can write `current.json` controls the data, so publishing must stay behind the same controls as the site's own code.
- Public data only goes into `defTable:*`, `defLocal*`, `defRelease` and `defChunk:*`. The worker is given a version, content paths and hashes, never a key, token or account. No private route, header or cookie is involved. The service worker still ignores other origins and `/api`, `/auth`, `/admin`.
- The staging content security policy already allows these reads (`connect-src 'self' https:`).
- Storage: the saved tables add up to about 25 MB uncompressed in the same origin storage that holds builds, tags and notes. A browser under storage pressure can evict an origin; that risk is not new (the item names are several MB today) but it grows. Writes that fail leave the page working from memory.

## Behaviour changes to review
- An item names file that is empty, malformed or under half the saved size is now refused (it used to be cached). A failed download stops the page as it did before; there is no stale fallback for names.
- `cacheSet` now also resolves when a write is aborted (storage full) instead of waiting forever.
- A single definition lookup is answered from a saved table when there is one, instead of the per hash read. The two come from the same Bungie content, but this could not be compared live: the per hash route needs the API key, which was not used. It is on the owner checklist in `docs/performance-05k.md`.

## Cost scenarios (only if slim data is ever published; today's change costs nothing)
Cloudflare figures were read from the official pages on Dec 4 2026: R2 Standard $0.015 per GB-month, Class A $4.50 and Class B $0.36 per million, free monthly 10 GB-month, 1 million Class A and 10 million Class B, no egress charge, usage rounded up to the next billing unit; Workers Free 100,000 requests a day and 10 ms CPU, Paid from $5 a month with 10 million requests and 30 million CPU ms included. The pricing page did not say whether enabling R2 needs a payment method. A free allowance is not a spending cap.

**Assumptions, not measurements:** 4 releases a month; each active player loads 90 pages a month that need item definitions; the catalog and release file are each read on every one (worst case); 4 chunks change per release; 0.7 MB (armor path) to 2.0 MB (everything) per player per release, the measured gzip sizes; two releases kept (about 0.1 GB uncompressed).

| Active players | Reads a month | Transfer a month | R2 | Worker in front |
|---|---|---|---|---|
| 40 (a clan) | 7,840 | 0.1 to 0.3 GB | inside free allowance | inside free |
| 100 | 19,600 | 0.3 to 0.8 GB | inside free | inside free |
| 1,000 | 196,000 | 2.8 to 8 GB | inside free | inside free |
| 10,000 | 1,960,000 | 28 to 80 GB | inside free (Class B under 10 million) | about 65,000 a day on average, under the free 100,000, but an update day could pass it: plan on $5 a month |

Class A (publishing) stays under 100 a month. Failure and burst: readers do not retry a failed chunk on the same page and fall back to Bungie, so an outage does not multiply requests; a badly cached pointer costs extra catalog reads only. GitHub Pages instead of R2 would be free, but its published soft bandwidth limit (100 GB a month, from GitHub's documentation, not re-read today) is close to the 10,000 player upper figure. Infrequent Access storage is not suitable for these files.

Guardrails to approve before any activation: keep two releases, publish only when content changed (the build id), no scheduled retries beyond the existing sync, a billing alert, and removing `dataBase` from `config.js` as the off switch.

Platform notes for later: `r2.dev` is rate limited and for development only; a custom domain is needed for caching and access controls; the Workers Cache API holds entries per data center only and deleting there does not purge globally.
