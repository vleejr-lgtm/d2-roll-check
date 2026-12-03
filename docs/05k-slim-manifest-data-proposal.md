# Slim manifest data for 05K: proposal only (recorded Dec 2 2026, not implemented, not approved)

Status: **proposal for 05K review.** No code, route, workflow or data product exists for it. Option B (a Worker side definition read route) is rejected for now. Credentials, Bungie settings and Worker routes are unchanged.

## Why
Item, mod, plug set and stat definitions are read one hash at a time from `/Destiny2/Manifest/<Type>/<hash>/` (`ent` / `entMany`, eight at a time, each with a CORS preflight). That endpoint checks the key's Origin, and its answers are cached at Bungie's edge (see `docs/05j-armor-mods-key-diagnostic.md`, round 3). The earlier staging 2107 failure could not be reproduced afterwards (owner run, Dec 2: every item, stat and plug set request with the exact staging Origin answers 200 / ErrorCode 1, the preflight succeeds, no Origin succeeds; a trailing slash and the Pages origin answer 2107; `example.invalid` unexpectedly succeeds). Caching is a hypothesis, not a confirmed root cause. The proposal does not depend on it: it removes per hash definition reads for the data the optimizer, Studio and Armor Triage need, which also serves the 05K performance requirements (`docs/05k-optimizer-performance-requirements.md`).

## Measured on manifest 245114.26.10.13.2000-1-bnet.66137
The tables behind the manifest index (`/common/destiny2_content/json/en/<Type>-<id>.json`) answer with `Access-Control-Allow-Origin: *`, `Cache-Control: public, max-age` of hours, no key and no Origin check.

| Table | Gzip | Uncompressed | Entries |
|---|---|---|---|
| DestinyPlugSetDefinition | 0.43 MB | 10.4 MB | 5,422 |
| DestinySandboxPerkDefinition | 0.39 MB | 2.5 MB | 5,203 |
| DestinyStatDefinition, StatGroup, EquipableItemSet | under 0.02 MB each | small | small |
| DestinyInventoryItemDefinition (full) | 10.6 MB | 199 MB | 38,894 |
| DestinyInventoryItemLiteDefinition (used today) | 3.1 MB | 61 MB | 38,894 |

The lite table has no `sockets`, `plug` or `investmentStats`, so it cannot answer mod questions. Slim extracts of the full table: plug items (name, icon, type, `plug`, `investmentStats`) 14,536 entries, about 1 MB gzip; armor socket lists (socket type, initial plug, plug set hashes) 5,893 entries, about 0.15 MB gzip.

## Proposed approach (for review)
1. **Small tables direct.** Plug sets, sandbox perks, stats, stat groups and equipable item sets: download once per manifest version from the CDN, keep in IndexedDB beside `manifestArmor`, answer `ent` / `entMany` for those types from them. No key, no Worker.
2. **Plug and armor socket data from a slim file.** Preferred: the existing Roll Intelligence sync (GitHub Actions, every 6 hours, already reads the manifest) publishes `plugs` and `armor-sockets` files, versioned by manifest version and checksummed, on the `intel-data` branch next to the snapshot, copied by `pages.yml` into the site's own files (the staging build copies them too). The browser reads them from its own origin: one request each, cached by manifest version, no Bungie key, no Worker request. Alternative: a Web Worker downloads the full item table (10.6 MB gzip), extracts only plug items and armor socket lists, stores them once per manifest version; no new pipeline but a first-run cost of seconds and about 200 MB of transient parse memory, poor on phones.
3. **Fallback.** A hash missing from the slim data falls back to the current per hash read (bounded retry), so nothing regresses; the failure message stays the plain one added in 05J.
4. **Correctness rules.** Slim files carry the manifest version and schema; a version mismatch refuses them; empty or shrunken data (halving) is rejected like `loadIntel` does; nothing in them is personal; no key material.

## Open questions for 05K review
- Slim file in the sync pipeline (new data product, ownership of its schema) versus the in browser extraction.
- Which fields the optimizer, Studio and `ModRules` really need (descriptions are the bulk of the size; names, icons, costs and stats may be enough for the first read, descriptions loaded on demand).
- Staleness window after a manifest change (the sync runs every 6 hours; the browser can fall back to per hash reads when its manifest version is newer than the file's).
- Whether the roll card and Vendors, which also use `ent`, should switch in the same change.
- Test plan: a fixture manifest, size and time budgets on a phone class device, a request count assertion (zero per hash reads on the optimizer path).
