# Manifest delivery architecture (05K)

Status: draft PR. Nothing here is deployed, published or provisioned. No Cloudflare resource, credential, route or workflow was created or changed.

## What this slice changes
1. Item names are downloaded once per manifest version and shared by every page and tab (`gamedata.js`). Ten pages had their own copy of the loader, in two separate caches.
2. Definition types that are asked for many hashes at a time are read from Bungie's whole table, once per table file.
3. A slim plug data format, a builder and a local publisher exist and are tested. The browser reader is off: it runs only when `config.js` sets `dataBase`, and nothing sets it or publishes data.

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
| Single definitions (item, vendor, loadout identifiers and anything above) | per hash API read | all | `ent:<Type>/<hash>` | manifest version |
| Plug items (optional) | this site, `data/v1/` | roll card, Armor Triage mods, Optimizer, Studio | `defRelease`, `defChunk:<name>` | release build id, chunk checksum |
| Activity tables | content files (`today.html`, unchanged) | Today | `manifestToday` | manifest version, schema |
| Shader list | derived from lite and collectible tables | Shaders | `manifestShaders` | manifest version, `v` |
| Set bonus text | set table and sandbox perks | Armor Triage, Optimizer | `armorSetInfo` | manifest version |
| Wishlists and roll intelligence | community lists, `intel-data` | Weapons, Lookup, Tower, Vendors | `wl:<url>`, `wlSlim`, `intel` | unchanged by 05K |
| Private data (profile, inventory, builds, tags) | Bungie account reads, this browser | account pages | never in any public cache | unchanged |

Settings and Home add no definition reads of their own. The shared build viewer (`#share=`) uses the Loadouts loaders. The owner console reads no definitions.

## Options compared for public data delivery
| | Bungie content files (used now) | GitHub Pages static `data/v1/` | R2 behind a custom domain | Public data Worker with private R2 binding |
|---|---|---|---|---|
| Infrastructure | none | none | new bucket, custom domain, cache rules | new Worker, bucket, route |
| Redistribution by us | none | yes | yes | yes |
| Cost | none | free; soft bandwidth limit | R2 operations and storage | R2 plus Worker requests |
| Cache control | Bungie's headers | fixed short max-age | ours | ours |
| Slim plug data | no | yes | yes | yes |
| Status | shipped in this PR | **owner decision** | blocked: not approved | blocked: not approved |

Recommendation: ship slices 1 and 2 (no new infrastructure, no redistribution). Decide the redistribution question before anything else. If it is approved, publish to GitHub Pages first and revisit R2 only if bandwidth or caching measurements call for it. R2 does not make a browser's parse or storage faster.

## Open decision: may this project publish Bungie definition content?
The slim data is a trimmed copy of Bungie definitions. The existing roll intelligence snapshot publishes names and perk pools; a plug definition set (names, descriptions, icons paths, stats) is more than that. The Bungie API terms were **not** reviewed to a conclusion in 05K, and a public URL is not a redistribution licence. Until the owner decides, nothing publishes it, no real extract is committed, and tests use synthetic definitions only.

Without it, the largest remaining cost is unchanged: armor and weapon **item** and plug definitions are still read one hash at a time (this is what makes the Optimizer slow to become usable). The full item table (10.6 MB compressed, 199 MB parsed) is too large to download in the browser for this.

## Resources and credentials needed if R2 is ever approved
Not requested now. Each needs its own approval: R2 enabled on the account (billing details may be asked for), one Standard class bucket per environment, a publisher credential limited to that bucket (CI only, protected environment), a read binding for a Worker or a custom domain (never `r2.dev` in production), cache rules limited to the data host. The existing 05I deployment token has no R2 permission on record and must not be widened without approval.

## Security
- Definition files are fetched with no API key, no token and no account data (`tests/e2e_gamedata.py`).
- Table paths must match Bungie's content path shape; `dataBase` must be a plain relative folder of this site. No arbitrary URL is fetched.
- Chunks are checked for length, SHA-256 and entry count before they are saved. A checksum finds corruption, not a hostile publisher: whoever can write `current.json` controls the data, so publishing must stay behind the same controls as the site's own code.
- Public data only goes into `defTable:*`, `defRelease` and `defChunk:*`. No private route, header or cookie is involved. The service worker still ignores other origins and `/api`, `/auth`, `/admin`.
- The staging content security policy already allows these reads (`connect-src 'self' https:`).
- Storage: the saved tables add up to about 25 MB uncompressed in the same origin storage that holds builds, tags and notes. A browser under storage pressure can evict an origin; that risk is not new (the item names are several MB today) but it grows. Writes that fail leave the page working from memory.

## Behaviour changes to review
- An item names file that is empty, malformed or under half the saved size is now refused (it used to be cached). A failed download stops the page as it did before; there is no stale fallback for names.
- `cacheSet` now also resolves when a write is aborted (storage full) instead of waiting forever.
- A single definition lookup is answered from a saved table when there is one, instead of the per hash read. The two come from the same Bungie content, but this could not be compared live: the per hash route needs the API key, which was not used. It is on the owner checklist in `docs/performance-05k.md`.
