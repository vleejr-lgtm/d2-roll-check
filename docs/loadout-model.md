# Loadout Manager: model, storage, protection and route architecture (Task 05A)

Branch `feature/loadout-manager`, from main `83f8f5f`. Scope: the native Loadout Manager page, the versioned model, account
scoped storage and saved build protection. No imports or exports (05B), no optimizer (05C / 05D), no writes to Destiny (05E).

## 1. Audit (before changes)

| Existing piece | What it gives the Loadout Manager | Reused as |
|---|---|---|
| Profile read (`bungie()`, components) | Characters (200), inventories (102, 201, 205), instances (300), sockets (305), in-game loadouts (206) | One read on the page: `100,102,200,201,205,206,300,305` |
| Manifest (`manifestArmor` lite cache, `ent` / `entMany`) | Names, icons, buckets, class, rarity, armor sets | Same cache as Armor, Vault, Characters; plug, loadout name / color / icon and stat definitions through `entMany` (IndexedDB `ent:`) |
| Account resolution (core.js `myAccount`, `acctTicket` / `ticketLive`, `accountReset`, `switchOwner`) | Automatic account, late answer guard, owner `<bnetId>:<membershipId>` | Builds are keyed by the same owner; every read and list load is ticketed |
| Characters page | Slot layout, tiles, tier pips | Same buckets and tile look (smaller) |
| PR2 saved loadout protection (`WeaponEval.loadoutIds`) | The one resolver every page uses for component 206 | Extended: in-game loadouts plus native builds (section 5) |
| Armor Triage + `armorview.js` (`ArmorView.eligibility`) | The one armor protection / cleanup decision | Gets a `build` flag and its own reason |
| Weapon evaluator `eval-1.1.0` + `weaponview.js` (`liveLoadout`) | Verdicts and protection for weapons | Gets the build reason live; scores unchanged |
| Item popovers (stream.js roll inspector) | `data-roll` roll cards | Used read only: the page never fills `state.gear`, so Move and perk buttons never appear or act |
| PR3 apply engine (applyplan.js, perkpanel.js) | Exact instance checks, serialized writes | Not used in 05A (no writes). 05E will reuse it |
| PR4 operations | Telemetry per endpoint class in `bungie()` | Unchanged; the page only adds reads (`read:profile`, manifest) |

Request cost: one profile read per refresh (90 s while visible, focus, ↻), manifest lite file from the shared cache, and
single definitions only for plugs, slot names, colors, icons and stats this read shows (cached in IndexedDB; plugs load
after the first draw). Account isolation boundary: the owner string; nothing is read for another owner.

## 2. The model (`d2rc.loadout`, v 1, `lo-1.0.0`)

One versioned model with two explicit forms:

| Field | Owned build (private) | Template (portable) |
|---|---|---|
| `form` | `owned` | `template` |
| `id`, `rev`, `createdAt`, `updatedAt`, `archivedAt` | `lo_<time>_<random>`, revision from 1 | new id when made; no account link |
| `account` | `{membershipType, membershipId}` (string) | always `null` |
| `items[]` | `{slot, hash, equip, id (instance, string), res, sockets[], cls}` | `{slot, hash, equip, plugs: [{socket, hash}]}` (no instance) |
| `subclass` | `{hash, id, super, abilities {classAbility, movement, melee, grenade}, aspects[], fragments[], other[]}` | same without `id` |
| `pinned`, `excluded` | instance ids | definition hashes |
| `name`, `notes`, `tags`, `cls` (0 Titan, 1 Hunter, 2 Warlock, 3 any) | yes | yes |
| `provenance` | source (`equipped`, `game-slot`, `blank`, `clone`, later `import-dim`, `import-json`), read time, character, slot | source `template` |
| `game.manifest` | manifest version at creation | same |
| `mods`, `cosmetics`, `setBonuses`, `artifact`, `exotic` | as read from the referenced copies | as declared |
| `stats.targets` | your goals `{min, priority}` per Armor 3.0 stat | same |
| `stats.snapshot` | Bungie's character stats at the time of an equipped snapshot, with `source` and `at` | never |
| `upgrades` | `masterworkArmor`, `tierAssumption` (unset until 05C) | same |
| `known` | per part: `read`, `manual`, `empty`, `partial`, `unavailable`, `unsupported` | same |
| `ext` | unknown fields, kept inert and written back unchanged | dropped when a template is made |

Rules:
- **Unavailable is not empty.** `null` plus `known[x] = unavailable` means not read; `[]` plus `empty` means read and
  nothing there; a missing key reads as unavailable. The artifact is `unsupported` in this version (not part of the read).
- **Ids are strings.** Instance, membership and character ids are 64 bit. A number above 2^53 (precision already lost by
  `JSON.parse`) never identifies a copy: the reference becomes `res: unresolved`. Definition hashes are uint32 numbers.
- **Resolution** per owned reference: `exact` (one copy), `missing` (not in this read), `unresolved`, `ambiguous`,
  `definition` (hash only). Only `exact` references protect anything.
- **Migration:** `migrate()` steps old versions forward (no `v` = v 1). A newer version is refused with a reason, never
  downgraded. Another schema is refused.
- **Clone vs update:** clone = new id, rev 1, "(copy)", `provenance.clonedFrom`. Update = same id, rev + 1, only when the
  caller names the revision it edited (`store.save(owner, lo, {mode: 'update', baseRev})`). Save as new is the default;
  a draft of a build that changed in another tab is refused and stays open.
- **Templates are only made by `toTemplate`**: account, instance ids, pins, provenance, the stats snapshot and every unknown field are dropped; cosmetics and artifact keep definition hashes only. Tested with private ids and tokens hidden in unknown, opaque and nested fields.
- An open draft belongs to the account it was opened for; saving it under another account is refused, and an account switch closes it.
- What is **not** claimed: effective stats are never calculated (05C); set bonus rules are not evaluated (pieces per set
  only); armor mods are read from sockets but edited in game; in-game slots store applied plugs, not every socket
  (`perks: partial`). The page labels each of these.

## 3. Storage and ownership

- IndexedDB kv `loadouts:<owner>` = `{v, owner, rev, at, builds: {id: build}}`, through core.js `cacheGet` / `cacheSet`,
  written under a Web Lock (`d2rc-loadouts:<owner>`) and read back after every write (only a confirmed write counts).
  A record stamped for another owner is never read.
- localStorage `loIds:<owner>` = `{v, owner, rev, at, ids: {instanceId: [build names]}}`: the protection mirror, so every
  page answers synchronously. It holds instance ids and build names only.
- localStorage `loChar` (selected character, an account key put away like the other character picks), `loAllCls`,
  `loSort` (display choices).
- Sign out: the page drops builds and gear from memory and screen; nothing is deleted. Signed out, no owner is set, so no
  page reads or shows anyone's builds. Same account renewal keeps everything. Another account sees its own (empty) list.
- Survives reload. **No cloud sync**: builds live in this browser only. Cross device persistence would need its own
  architecture and approval (05B adds file backups). A public template id will never be used as authorization.

## 4. Route and data architecture

```
loadouts.html (#loadouts, #optimizer)
  scan(): getAccount → ticket → profile (one read) → Loadouts.snapshot(p) → names, colors, icons, stats → render
          → loadBuilds(ticket) (IndexedDB) → plug definitions in the background → render again
  sections: Equipped now (fromEquipped, Bungie stats), In-game loadouts (206, read only), My builds, Imported (05B)
  editor:   draft (undo, cancel), picker over the snapshot, Loadouts.validate, store.save(new | update)
loadouts.js (window.Loadouts, every page's <head> after armorview.js)
  model (normalize, migrate, clone, toTemplate, validate), snapshot readers, store (IndexedDB + mirror), protection
weaponeval.js loadoutIds(p) / inLoadout(lo, id)  ← the one resolver; weaponview.js / armorview.js add the build reason
```

Navigation: new sidebar group **Build Crafting** with Loadouts (`loadouts.html#loadouts`) and Armor Optimizer
(`loadouts.html#optimizer`, a labelled placeholder: no solver, no results).

The page is read only: no item action is ever sent from it (tested), and the roll card's Move / perk controls need
`state.gear`, which this page never fills.

## 5. Protection

`WeaponEval.loadoutIds(p)` returns `{known, ids, game, builds, gameKnown, buildsKnown}`. `WeaponEval.inLoadout(lo, id)`:
true when this read's in-game loadouts or the live build list hold the exact copy, false only when both are known and
neither does, else null (unknown). The build list is read live, so a build saved in another tab protects at once and a
confirmed delete stops protecting at once.

Every cleanup and unlock path goes through it or checks `Loadouts.has(id)`:
My Weapons (`cleanOk`, `isProtected`, duplicate junk, bulk unlock `keepLocked`), Armor Triage (`elOf` → `ArmorView.eligibility`
with `build`, junk tag, CSV export, trash search, bulk unlock `keepLockedA`), Vault and Characters records, Postmaster and
Activity (stream.js), roll cards (`WeaponView.fromSaved` / `ArmorView.fromSaved`).

| Case | Result |
|---|---|
| Exact copy in a saved build | Protected, reason "In a saved build (D2 Roll Check)" (never shown as a tag or a suggestion) |
| Also in an in-game loadout | Both reasons |
| Template, definition hash, missing / unresolved / ambiguous reference | Protects nothing; shown as Needs review on the build |
| Archived build | Still protects until deleted |
| Mirror unreadable | Unknown: no cleanup candidate, Armor bulk unlock refuses |
| IndexedDB write fails (save, update, archive, delete) | Error, mirror unchanged or only gained ids (protection never removed) |
| IndexedDB unreadable | The store reads through its own strict calls (not `cacheGet`, which turns errors into "nothing stored"): the page says the builds could not be read, the mirror is not touched |
| Protection list cannot be written (storage full) | The build is not saved, so no build exists that does not protect its copies |
| Delete confirmed by a read back | Mirror rewritten; copies only that build held lose build protection |
| Mirror cleared, builds still in IndexedDB | Rebuilt on every page load (`Loadouts.boot` → `reconcile`) |
| No saved record in IndexedDB (cleared, evicted) | `reconcile` never removes ids: protection stays until a readable record says otherwise |
| Another account / signed out | That account's builds protect and show nothing |

No new write endpoint. Nothing here locks, unlocks, moves, equips or changes an in-game loadout.

## 6. Interoperability (built in 05B: see docs/loadout-interoperability.md)

Additive model fields, still `v 1`: owned items may carry desired `plugs` apart from their `sockets`, `crafted`,
`subclass.plugs` (socket positions), stat targets `max` and `legacy` (old DIM tiers), set bonus `hash`, artifact `season`
in templates, up to 80 item references. The design notes below were written before 05B and still hold.

- 05B: `toTemplate` is the portable export; imports normalize into `form: template` or into owned builds whose references
  are resolved only to an exact copy (`res: exact`), else `ambiguous` / `unresolved` (Needs review, no protection). DIM's
  published loadout shape (equipped / unequipped items with hash, optional instance id and socket overrides, stat
  constraints, mods, artifact) maps onto `items[].equip`, `id`, `sockets`, `stats.targets`, `mods`, `artifact`. That
  mapping and DIM's actual import paths are verified in 05B; nothing here claims DIM compatibility.
- 05C / 05D: the optimizer reads `stats.targets`, `pinned`, `excluded`, `upgrades`, and writes results as new drafts.
- 05E: applying a build reuses the PR3 exact instance and serialized write rules, behind its own opt in.

## 7. Tests

- `tests/loadout_tests.js` (node, through `e2e_loadout_unit.py`): 65 checks: forms, string ids and precision loss,
  unknown fields, unavailable vs empty, migration, templates, clone, snapshot, equipped, in-game slots (empty, missing),
  validation, store (account scope, new vs update, stale revision, another membership, delete after a confirmed write,
  failed write, archive), reconcile, the shared resolver (both sources, unknown, another account, signed out), reasons.
- `tests/e2e_loadouts.py` (http origin): the page end to end, see its docstring. Screenshots `tests/out/loadouts_*.png`,
  copied to `docs/screenshots/05a_*`.
- `tests/e2e_loadout_protect.py`: build protection on Armor Triage (cards, junk, CSV, trash search, bulk unlock), Vault,
  Characters, My Weapons rules; unreadable list; reconcile; delete restores candidacy; account reset.
- Existing sweeps include the page: `e2e_shell.py`, `e2e_pin_layout.py`, `e2e_account.py` (route sweep).

## Task 05H additions (additive in v 1)

- `artifact.hash` (the `DestinyArtifactDefinition` hash) next to `season` and `unlocked`; templates keep it (definition hashes only). An artifact plan is for planning: Bungie has no endpoint to change artifact perks.
- `cosmetics.bySlot` is edited by the Loadout Studio (one shader and one ornament per armor slot, kind by definition).
- `optimizer.exoticPerks`: an exotic class item perk pair (two intrinsic plug hashes) used with a specific exotic.
- Subclass edits keep `plugs [{socket, hash}]` in Bungie's socket order (DIM socket overrides, Apply).
