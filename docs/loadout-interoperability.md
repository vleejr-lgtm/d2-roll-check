# Portable builds, DIM interoperability and sharing (Task 05B)

Branch `feature/loadout-interoperability`, from main `f646db8` (05A merged). Scope: import, export and sharing of builds on
the Loadouts page. No optimizer (05C / 05D), no applying builds (05E), no writes to Bungie or DIM.

Code: `loadoutio.js` (`window.LoadoutIO`: parse, validate, normalize, map, export; no DOM, no storage), the Import and
Export dialogs and the shared build viewer in `loadouts.html`, additive model fields in `loadouts.js`.
Schema: [`docs/schema/d2rc-loadout-files.v1.schema.json`](schema/d2rc-loadout-files.v1.schema.json). Examples: [`docs/examples/`](examples/).

## 1. Compatibility contract

### Pinned references (read Nov 29 2026)

| Source | Revision | What was read |
|---|---|---|
| DIM app | `DestinyItemManager/DIM@b14bb3ef6a06` | `src/app/loadout/loadout-share/loadout-import.ts` (`decodeShareUrl`, `decodeUrlLoadout`, `preprocessReceivedLoadout`) and its test file, `LoadoutImportSheet.tsx`, `LoadoutShareSheet.tsx`, `loadout-type-converters.ts`, `loadout-drawer/LoadoutDrawerContainer.tsx` (opens `?loadout=` links), `storage/export-data.ts` (backup file), `dim-api/dim-api.ts` (`getSharedLoadout`), `config/i18n.json` (UI labels), `data/d2/generated-enums.ts` (stat and bucket hashes) |
| DIM API | `DestinyItemManager/dim-api@8510ede5d9dc` | `api/shapes/loadouts.ts`, `loadout-share.ts`, `export.ts`, `api/routes/loadout-share.ts`, `api/server.ts` (which routes need a key), `README.md` (terms for other tools) |
| D2ArmorPicker | `Mijago/D2ArmorPicker@74d906c476d1` | `src/app/services/dim.service.ts` (`generateDIMLink`: the only outbound format) |
| Bungie | in-game loadouts | component 206 through the 05A read only flow |

### Capability matrix

| Direction | Format / version | Auth | CORS | Permission | Fields kept | Not kept / labelled | Evidence |
|---|---|---|---|---|---|---|---|
| In | D2 Roll Check portable build `d2rc.build` v1 | none | n/a (local file or paste) | ours | everything in the template form | nothing | unit (round trip), page (download, read back) |
| In | `d2rc.builds` v1 (several) | none | n/a | ours | each template | nothing | unit |
| In | `d2rc.backup` v1 (private) | signed in to restore | n/a | ours | every field; exact copies only for the same Destiny account | another account: comes in as templates, ids unused | unit (lossless round trip), page (file restore) |
| In | `d2rc.share` v1 (share link fragment) | none | n/a (never sent to a server) | ours | template, alias | notes and tags only if the author ticked them | unit, page (viewer signed out, save after sign in) |
| In | DIM Loadout JSON (dim-api `Loadout`) | none | n/a | public type package (`@destinyitemmanager/dim-api-types`) | name, class, notes, equipped and unequipped items, socket overrides, crafted date, stat constraints (order, min / max, old tiers as tiers), mods (repeats), modsByBucket, artifact unlocks and season, exotic, set bonus goals, masterwork assumption | clear flags kept inert; query, autoStatMods, perks, inGameIdentifiers... kept for a DIM export; emblem / ship / sparrow / artifact items kept for a DIM export; item amounts not kept | unit with DIM's own fixtures |
| In | DIM loadout link `https://app.` / `beta.destinyitemmanager.com/[...]/loadouts?loadout=<json>` | none | n/a (decoded locally) | DIM's documented link contract (`decodeShareUrl`) | as DIM Loadout JSON | as above | unit: DIM's three test links (DIM, guardian.report, D2ArmorPicker) |
| In | D2ArmorPicker | none | n/a | its only outbound format is the DIM link above | stat goals (current links `minStat`/`maxStat`, old links `minTier`), mods, exotic, masterwork assumption, items, fragments | D2AP's fake subclass id `12345` never maps (not in your read) | unit (pinned old link + current shape) |
| In | dim.gg share `dim.gg/<id>[/slug]` | **none** | `access-control-allow-origin: *` | `GET /loadout_share` is in dim-api's "can be accessed by any caller" block, before the API key middleware; DIM itself reads it without a sign-in | as DIM Loadout JSON; **ids never used** (public) | as above | live read Nov 30 2026 (200, open CORS, no key; unknown id 404), page test with the mocked endpoint |
| In | DIM data backup `dim-data.json` (Settings, Backup & Import, Download Data Backup) | none | n/a | `ExportResponse` shape | loadouts of Destiny 2 only; the signed-in profile selected, others listed unselected with ids dropped | settings, tags and notes, item hash tags, searches, triumphs: never imported (listed) | unit |
| In | In-game loadout slots | Bungie sign-in | Bungie | Bungie API | 05A read only flow (Save a copy as build) | unchanged | 05A tests |
| Out | `d2rc.build` / `d2rc.builds` | none | n/a | ours | template | instance, account, character ids, pins, provenance, Bungie stat snapshot | unit (privacy check), page |
| Out | `d2rc.backup` (private) | signed in | n/a | ours | every field of every build | anything named like a credential is dropped | unit, page |
| Out | DIM Loadout JSON (copy) | none | n/a | dim-api shape | hashes, socket overrides (subclass, weapons, ghost), stat constraints (`minStat` / `maxStat`), mods, modsByBucket, artifact (needs a season), exotic, masterwork assumption, set bonus goals (templates), DIM fields kept from an import. Instance ids **only** when you tick it on your own build | notes unless ticked, tags, Bungie stat snapshot, clear flags (never sent), set piece counts of owned builds | unit (shape, DIM round trip) |
| Out | Open in DIM / copy DIM link | none (DIM asks for its own sign-in) | n/a (a link) | DIM's link contract | as DIM Loadout JSON | links over 7500 characters: copy the JSON instead | **parser verified** (our link decodes under DIM's rules); **live DIM UI not verified** (needs the owner's DIM sign-in) |
| Out | dim.gg link creation | DIM sign-in + DIM API key | key bound origins only | needs a production key from DIM (dim-api README) | not offered | users open in DIM and make their own dim.gg link there | gated by design |
| Out | DIM backup restore file | n/a | n/a | DIM "Import Data Backup" **replaces** all of a user's tags, loadouts and settings (`Storage.ImportConfirmDimApi`) | **not offered** | | by design |
| Out | Share link `loadouts.html#share=1.<data>` | none | n/a | ours | template, alias, notes / tags if ticked | over 8000 characters: JSON file instead | unit, page |
| Out | Discord text | none | n/a | plain text you copy | title, class, activity (tags if ticked), exotic, weapons and perks, armor, subclass, aspects, fragments, stat goals, mods, artifact, link, attribution, source | never posted, no webhook | unit, page |

What we do **not** claim: that DIM imports our JSON directly (it has no UI for that; its import sheet takes links only),
that a link opened in DIM keeps fields DIM does not know, or that the live DIM app was tested here.

## 2. Import

Import builds (`#loImportBtn`, `#loImportBtn2`) opens `#loImport`: paste (`#liText`, Read `#liRead`), files (`#liFile`,
up to 10, 4 MB each), or links (up to 20 at once). Pipeline: parse (`safeParse`) → detect (`fromObject`) → validate →
normalize into the 05A model → preview → map to your gear → Save. Every entry shows source, format, class, exotic,
subclass, mods, artifact and season, stat goals (in priority order), warnings, fields kept but not used, losses, and the
mapping per item. Per entry: Import (on / off), rename, Save as (Template / My build / Restore), and If it is already
here (Save as new, Skip, or Replace a chosen build). Defaults: Save as new, Skip when the same content is already here.
Replace asks for a confirmation that names both builds; nothing is overwritten otherwise (the store gives a new id when
an imported id exists). In-game loadouts keep the 05A flow (In-game loadouts, Save a copy as build).

### Mapping to the recipient's gear (`resolve`, `toSave`)

| Status | Meaning | Saved as |
|---|---|---|
| Exact copy (yours) | the source carried an instance id, that copy is in **your** current read with the same item hash | exact reference (protects it) in My build mode |
| You own it, perks match | same item hash, a copy whose current plugs include every desired plug | requirement, unless you pick a copy |
| You own it, other perks | same item hash, other plugs | requirement, unless you pick a copy |
| Other version owned | same name and slot, another hash (reissue, adept, another exotic version) | requirement, unless you pick it |
| Missing: farm target | nothing like it | requirement (hash and desired plugs kept) |
| Not compared | signed out / no read | template |

- Ids are trusted only from sources that may be yours (a DIM link or JSON you paste, your own profile in a DIM backup,
  your own `d2rc.backup`) and only once the exact copy is found in your own read. dim.gg shares, share links, other
  profiles in a DIM backup and other accounts' backups never carry ids into a mapping (`foreignIds` counted and shown).
- Restoring a backup never trusts the file's claims: it needs the signed-in account to be the one in the backup and a
  current read, and only references whose copy is in that read with the same item hash stay exact. The rest become
  `missing` or `unresolved` (protect nothing) and the preview and the result say how many.
- Nothing is ever chosen for you except an exact copy. Candidates are sorted the same way every time (full perk match,
  matched perks, equipped, power, tier, id). Desired perks are kept even when no copy has them.
- Crafted / reshaped copies: the crafted date is kept and sent back to DIM; it is not used for matching (needs crafted
  objective data this read does not have), so a reshaped copy shows as You own it and you pick it.
- Only exact references of owned builds protect gear (05A rule, unchanged). Templates and requirements protect nothing.
  A mapped build goes through `Loadouts.store().save`, so the protection mirror gains its ids before the write.

### Fields

Kept: equipped and unequipped items, notes, repeated mods, bucket plugs (fashion), socket choices with their positions,
stat goals with order and ranges, set bonus goals, exotic choice, artifact perks and season, subclass with positions,
masterwork assumption. Old DIM tiers (`minTier` / `maxTier`, before Edge of Fate) stay tiers (`legacy`) and are never
read as stat values. Unknown DIM fields go to `ext.dim` (inert, ids stripped) and back to DIM on export; unknown native
fields go to `ext` (05A). DIM's `clearArmor`, `clearWeapons`, `clearMods`, `clearSpace` are stored as inert data,
shown as a warning, and never sent back.

Model additions (additive, still `v 1`): owned items may hold desired `plugs` apart from their `sockets`; `crafted`;
`subclass.plugs` (socket positions, also from equipped and in-game reads); stat targets `max` and `legacy`; set bonus
`hash`; artifact `season` in templates; up to 80 item references.

## 3. Export and sharing

Export (`data-bact="export"` on any build) opens `#loExport`: options Include notes (`#lxNotes`), Include tags
(`#lxTags`), Author alias (`#lxAlias`), all off by default.

- Portable JSON: Download `.json` (`#lxDl`), Copy (`#lxCopy`), preview (`#lxJson`). `privacyFindings` finds no account,
  character or instance ids in it (tested).
- DIM: Open in DIM ↗ (`#lxDimOpen`, new tab, no referrer), Copy DIM link, Copy DIM loadout JSON, Include my item instance
  ids (`#lxIds`, owned builds only, private). What is not sent is listed.
- Share link: Create (`#lxShareMake`), Copy (`#lxShareCopy`). The build is in the URL fragment (`#share=1.` deflate-raw +
  base64url, `0.` plain base64url as a fallback), never sent to a server, no backend and no commit per share. Limit
  8000 characters; larger builds get the JSON file. The dialog lists what is included and warns that anyone with the
  link can read it and that a copied link cannot be taken back.
- Discord text (`#lxDiscord`): plain text under 2000 characters, mentions disarmed, markdown in names escaped, the link
  in `<...>` so it does not embed. Copied by you; nothing is posted and no webhook is used from the browser. The clan
  intelligence service is untouched.
- Back up all (private) (`#loBackupBtn`): confirmation that it holds your instance references and membership id, then
  `d2rc-backup-<date>.json`. Never a token. Restores through Import.

Shared build viewer (`loadouts.html#share=...`): works signed out, reads only the manifest (names and icons), never an
account. Shows the gear, subclass plugs, mods, artifact, stat goals, author notes when included, the public link
warning, and (signed in) how much of it you own. Save a copy opens the import preview; signed out it keeps the link in
sessionStorage `loPendingShare` and opens the preview after sign in. Download JSON is the fallback.

## 4. Security

- Sizes: paste 1 MB, file 4 MB, depth 24, 300 000 values, strings 20 000 characters, 500 builds per file, 80 items per
  build, 120 mods, share link 8000 characters out / 12 000 in, 256 kB after decompression (a compression bomb stops
  there), dim.gg answer 512 kB, 10 s.
- Prototype pollution: the JSON reviver drops `__proto__`, `constructor` and `prototype` keys; tested after a merge.
- XSS: every imported string is drawn through `esc()`; no imported value becomes markup, a URL or a handler. Tested with
  `<img onerror>` and `<script>` names. Notes are text (`white-space: pre-wrap`).
- Links: https only for DIM hosts, no user name, password or port, host allowlist (`dim.gg`, `app.` / `beta.destinyitemmanager.com`,
  this site's own origin for share links). A bare share id is never fetched.
- The one outbound read: `GET https://api.destinyitemmanager.com/loadout_share?shareId=<[a-z0-9]{7,20}>`, only after you
  paste a dim.gg link and press Read. `credentials: omit`, no key, no referrer, `redirect: error` (a redirect is
  refused, so no SSRF or redirect target to validate), JSON content type and size checked. Records one view on DIM's
  side (DIM's own app does the same). The service worker never touches other origins.
- Secrets: anything named like a credential is dropped from every export (`scrubSecrets`); builds never hold the sign-in.
- Kept data that travels (DIM fields from an import, in a portable file, share link or a DIM link without your ids) is
  scrubbed of id-like keys, numbers too large for a definition hash and strings with 15 or more digits, which also drops
  a DIM search query that names item instances (`id:'6917...'`, as D2ArmorPicker writes). Item notes stay local. A
  final `privacyFindings` check stops a portable export or share link instead of letting anything private through.
- The import save and the backup are fixed to the account, read and build list they started with; a switch half way
  stops them, so nothing of one account is saved under or downloaded for another.
- Imported content is data: clear flags are inert, nothing moves, equips, locks or writes. No tabular export was added
  (the DIM CSV export is unchanged), so formula injection does not apply here.

## 5. Tests

- `tests/interop_tests.js` (node, via `tests/e2e_interop_unit.py`): 155 checks. Safe parsing, DIM's own link test cases
  at the pinned revision, the live dim.gg answer (sanitized), the D2ArmorPicker old and current shapes, DIM backup
  profiles, mapping statuses and foreign ids, native formats and versions, lossless backup round trip, duplicates, DIM
  export and DIM round trip (normalized fields equal; losses listed), share codec and bomb, the dim.gg read (no
  credentials, 404, network or CORS failure, redirect, wrong type, oversized), Discord text, documented examples against
  the schema.
- `tests/e2e_interop.py` (http origin): the viewer signed out (no account request, escaped text, warning, mobile), the
  pending share after sign in, import of a DIM link with your own id (exact), owned alternatives, another player's id,
  missing items, a copy picked by hand, protection mirror, duplicate skip and confirmed replace, dim.gg with no
  credentials, 404 and unreachable DIM with the manual path, refused inputs, export (no ids, notes opt in, DIM link,
  share link, Discord, download), private backup and file restore, account reset, no item action, no other host.
- Fixtures: `tests/fixtures/interop/` (DIM's test links, the live share answer; instance and membership ids replaced).
- Parser correctness is tested here. **Live interoperability with DIM's app is not**: it needs the owner's DIM sign-in.

### Owner checklist (live, not done here)

1. Hosted site, sign in, Loadouts, Export on a build, Open in DIM ↗. DIM opens its loadout editor with the items,
   subclass, mods and stat goals. Save it in DIM. Note anything missing.
2. In DIM, Share that loadout, copy the dim.gg link. Here: Import build, paste it, Read. Compare the preview with DIM.
3. In DIM, Settings, Backup & Import, Download Data Backup. Here: Import build, pick `dim-data.json`. Only loadouts
   appear; your profile is selected.
4. D2ArmorPicker: pick a result, Open in DIM, copy the URL from the address bar, paste it here.
5. Export a share link, open it in a private window (signed out), then Sign in to save a copy.
6. Paste the Discord text into a test channel and check it reads well.

## 6. Screenshots (fixtures)

Import preview with mapping ![import](screenshots/05b_import.png) · Export dialog ![export](screenshots/05b_export.png) ·
Shared build viewer signed out ![share](screenshots/05b_share_view.png) · Phone: ![share phone](screenshots/05b_share_mobile.png) ![import phone](screenshots/05b_import_mobile.png)

## Task 05H additions

- DIM export: planned fashion goes to `parameters.modsByBucket` by armor bucket; the artifact plan to `parameters.artifactUnlocks { unlockedItemHashes, seasonNumber }` (only with a season; otherwise listed as a loss). DIM has no artifact definition field, so `artifact.hash` does not survive a DIM round trip (perks and season do). The optimizer's exotic class item perk pair (`optimizer.exoticPerks`) has no DIM field (kept in D2 Roll Check files only).
- Checked against `dim-api` `api/shapes/loadouts.ts` (master `8510ede5`, Nov 30 2026). Tests: `tests/studio_tests.js` section 6.
