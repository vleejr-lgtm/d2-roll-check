# Import and migration center (05I, `migrate.html`)

Brings data over from Destiny Item Manager (DIM), or moves it between browsers. Files are read in the browser and never
uploaded. Nothing changes in game and nothing is sent to DIM. Tested with synthetic files only (`tests/migration_fixtures.js`);
**no real DIM export has been imported yet**.

Shapes were read from `DestinyItemManager/dim-api@8510ede5d9dc` (`api/shapes/export.ts`, `item-annotations.ts`,
`search.ts`, `settings.ts`, `loadouts.ts`) and `DestinyItemManager/DIM@b14bb3ef6a06` (`spreadsheets.ts`,
`Columns.tsx`) on Dec 1 2026. The licence files returned 404 at those commits, so the licence was not re-verified then.
No DIM code is copied into this repository.

## Files accepted

| File | Recognised by |
|---|---|
| DIM data backup (JSON) | `loadouts`, `tags`, `itemHashTags`, `triumphs`, `searches` or `settings` at the root |
| DIM weapon, armor and Ghost spreadsheets (CSV) | column names, never the file name |
| D2 Roll Check build files, share and portable formats | `d2rc.*` (05B) and DIM loadout JSON |
| D2 Roll Check private account backup | `d2rc.account` v 1 |

Limits: 12 files, 25 MB each, 60 MB together; 20,000 rows, 200 columns, 8,000 characters per CSV value; 3,000,000 JSON
values, depth 24; 50,000 tags, 5,000 searches. Over a limit, the file is refused with the reason. Identical files are
counted once.

## What becomes what

| Source | Result | Default |
|---|---|---|
| Loadouts of this account (or, with cross save, a linked platform) | Builds. A copy is linked only when that exact id with the same item is in your current read; otherwise it stays a requirement. Nothing is substituted | selected |
| Loadouts of another account | Templates without any of their ids | **not selected** |
| Item tags (`favorite`, `keep`, `infuse`, `junk`, `archive`) and notes | Tag and note on that exact copy | new: selected; differing: keeps yours |
| Optimizer stat targets per class, masterwork assumption, automatic mods | `optSettings` for that class, DIM's order kept, stats DIM does not list ignored | new: selected; replacing: keeps yours |
| Saved searches | Text in the private archive. DIM search words (`is:`, `tag:` and the like) are marked; the text is never run | selected |
| Search history | Same archive | **off** |
| Tags on item types, tracked triumphs, other DIM settings, tags for copies you no longer have | Private archive | **not selected** |
| CSV rows | A comparison with your inventory (matched, changed, missing, power, tier, place, equipped, selected perks), and their tags and notes | comparison writes nothing |
| Destiny 1 records, another account's tags, notes and searches, placeholder ids such as `0`, unknown tag values, settings that look like keys, tokens, addresses or permissions, unknown root keys | Not imported; counted and named in the preview | |

Rules:

- A tag or note that differs is a conflict: keep mine, keep both, or use a named file. Replacing a tag never removes
  `favorite` or `keep`, because those protect a copy from cleanup suggestions. A `junk` tag never locks, unlocks, moves
  or deletes anything.
- Loadout notes, DIM ids and DIM's created and updated times are kept. Item amounts, DIM's clear settings (kept inert)
  and old stat tiers (kept as tiers) follow `docs/loadout-interoperability.md`.
- A spreadsheet is a record of the past. It never changes equipment, perks, energy, power or locations, and "listed"
  perks are not treated as switchable.

## Preview, commit and recovery

1. Files are parsed in `migration.worker.js` (the page parses them itself only if the worker cannot start). Cancel stops it.
2. Signed out, the preview shows counts only: no names, notes, searches or ids, and nothing can be written.
3. Signed in, one profile read (components 102, 200, 201, 205, 300, 305) and the item definitions the pages already use.
   A partial inventory answer stops the preview.
4. Import asks for confirmation, **reads the account again** and builds the plan again. If the result differs from what
   you saw, nothing is written and the new preview is shown.
5. A journal of before and after values is saved first (IndexedDB `d2rcImport:<owner>`, last 10 imports). Each value is
   written only while it still equals the "before" value. A failure rolls the import back. A closed tab leaves it
   "Interrupted", with Finish and Undo.
6. Undo restores only values that still equal what the import wrote, and removes only builds not edited since. Importing
   the same files again changes nothing.

Your source files are not copied or changed; keep them as your source backup. The journal holds the previous values.

## Private backup

`d2rc.account` v 1: this account's builds, tags and notes for copies it owns (current read, cloud ownership record or
named by a build), optimizer settings, roll preferences (favourites, protections, your calls) and the archive. No token
or key. It holds your own item ids: keep it private. Restore it in the center. Another account's backup offers its
builds as templates only. Protections are only ever added.

Not in the backup: tags and notes for copies not in the current read and not named by a build, saved results, activity
history, in-game loadout slots, display choices, and cloud sync state.

## Storage

| Where | What |
|---|---|
| localStorage `tags`, `notes`, `rollPrefs`, `optSettings` | as before |
| IndexedDB `loadouts:<owner>`, localStorage `loIds:<owner>` | builds and their protection, as before |
| IndexedDB `d2rcArchive:<owner>` | `{owner, searches: {id: {q, type, saved, lastUsage}}, dim: {itemHashTags, triumphs, settings, unresolved}}` |
| IndexedDB `d2rcImport:<owner>` | the import journal |

On the app worker version, tags, notes, builds and preferences sync as ordinary records when sync is on. Saved
searches sync only when you opt in. The archive's `dim` parts and the journal never sync. No file is uploaded.

## Known limits

- No real DIM export or spreadsheet has been tried. Column names beyond Id, Hash, Name, Tag, Notes, Owner, Equipped,
  Power, Tier and Perks are not used. How DIM names the extra perk columns was not verified; every column from the first
  `Perks` column on is read as a perk.
- Armor stats, energy, set and mods in spreadsheets are not compared.
- Ghost spreadsheets are recognised by an `Owner` column without `Type`, `Category` or `Equippable`.
- Saved searches are kept, not run: the app has no saved search list yet.
- There is no export back into a DIM data backup (DIM's restore replaces everything). The DIM tag CSV export is
  unchanged and still guards values that a spreadsheet could read as a formula.
- Without Web Locks, two tabs importing at the same instant are kept safe by the value checks, and one may report an error.

## Tests

`tests/migration_tests.js` (engine, 79 checks, with a large account: 1,600 items, 60 builds, 5,000 tags, 3,000
searches) and `tests/e2e_migrate.py` (browser). `tests/e2e_cloud_app.py` runs the center through the app worker under
its content security policy.
