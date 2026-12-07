# Deep Scan: does 9.7.0 change what native EquipLoadout and SnapshotLoadout do? (read only review)

> **Status Dec 7 2026:** the review below describes `2d695c5`. The wording and read back corrections were released with 05L (main `8f57f22`); the live shape and the effect of native writes remain unverified. See the status note in `docs/deep-scan-05l-artifact-correction-plan.md`.

Research only. Dated Dec 6 2026. Part of PR 88. Code reviewed at PR 86 head `2d695c5` (line numbers refer to that commit, not to main). **No game action was invoked, no request was sent to Bungie, and nothing in PR 86 was changed.** This is a code and documentation review.

## 1. The claim

Update 9.7.0 notes (UI/UX, Loadouts, Jun 9 2026, [source](https://www.bungie.net/7/en/News/Article/destiny_update_9_7_0)): in-game loadout slots go from 12 to 20, and "The Artifact and its perk selections will now be saved to Loadouts." Confidence in the statement: High (Bungie's own text). What it does at the API level: not documented.

## 2. What the API documentation says

From the OpenAPI definitions (spec 2.21.9, last commit Dec 2 2025, before 9.7.0):
- `DestinyLoadoutComponent` has `colorHash`, `iconHash`, `nameHash` and `items`; each item has `itemInstanceId` and `plugItemHashes`. There is no artifact field.
- The artifact is an inventory item (bucket 1506418338, which `applyloadout.js` already indexes), with sockets and plugs. A loadout item entry for it would fit the existing shape without any schema change. That is an inference, not a documented fact.
- `EquipLoadout` is described as "Equip a loadout"; `SnapshotLoadout` as "Snapshot a loadout with the currently equipped items". Neither description mentions the artifact, and the spec predates 9.7.0.
- Conclusion: the documentation neither confirms nor excludes that component 206 now carries the artifact and its selected perks, or that Equip applies them and Snapshot captures them. Confidence: Low to Medium that it does, from Bungie's wording.

## 3. What our code and text assume

- `docs/in-game-loadout-management.md` section 3 says "Artifact: Not part of 206, Written by the app: Never". That was written before 9.7.0 and was never verified against live data. It is now an unverified assumption.
- `gameloadouts.js` review notes for Equip (lines around 190 to 195) mention moved or skipped items, the Postmaster and orbit only. They do not mention the artifact. Snapshot notes (line 184) list "weapon perks, mods, subclass setup and cosmetics" saved as equipped, not the artifact. Overwrite and Clear notes (lines 177 and 198) say what is removed (name, icon, color, items) and not the artifact selection.
- `applyloadout.js index()` records every instanced item in `items`, the artifact included, so an artifact entry in a slot is not counted as missing by `slotView` as long as the profile read (201 or 205) lists it. That makes the earlier worry, a false "item no longer in your inventory" message, unlikely when the item is instanced. It would be labelled just "Item" because the artifact bucket is not in `CORE`.
- `#laSnap` (Save to an in-game slot after an Apply) snapshots what is equipped, so it would save the player's live artifact picks, not the planned ones shown on a saved build card. A player could expect the plan to be saved. This ties to the artifact testing now in progress on PR 86.
- Slot item handling: `CORE` maps nine equipment buckets; anything else is carried as `b<bucket>` in `equippedOf` and labelled "Item". **Tested against the unmodified code in a scratch fixture** (see the correction plan, section 2): when the profile read lists the equipped artifact, Equip and Snapshot read back as Verified. When the artifact is in a slot but the read does not list it, Equip's review says "1 item is no longer in your inventory" and a correct snapshot reads Partly done (`1 saved item that were not equipped`). Which case is real depends on the probe's join of 206 with 201 and 205.
- Studio wording ("Artifact perks are a plan: choose them in game", "Saved for planning") describes our own private plan and stays true. The risk is the separate in-game slot feature, not the Studio.
- Mutation classification: `tests/mutation_audit_tests.js` classifies by file and counts write paths per file (`gameloadouts.js` n: 1, class R). It records that a write path exists and is reviewed. It does not record what each operation changes, so it cannot notice a change in effect.
- Live confirmations (`loadouts.html` around lines 1440 and 1660) name the character and slot only. They do not name the artifact.

## 4. Is there a real risk?

Possibly, and it is unverified. If Bungie's change reaches the API:
1. **Equip** may change the player's active artifact perk selection as a side effect. Artifact perk changes are free in game, so the harm is a surprise, not a loss. Our review never warns about it.
2. **Snapshot** may save the artifact selection into the slot. Overwrite would replace a slot's earlier artifact selection with no warning; Clear would remove it.
3. **Read back**: tested. Verified when the read lists the artifact; a false "item no longer in your inventory" message and a false Partly done only when it does not.
4. Component 206 data shown in the Loadouts strip may omit or mislabel the artifact entry.

Severity: low to moderate (reversible, no cost, but undisclosed wording; the false messages are cosmetic). Likelihood: unknown until the shape is read.

## 5. Blocking acceptance test (proposed, no game writes)

This should block acceptance of three 05G in-game slot actions in PR 86 until it passes: Equip, Save current gear (Snapshot, including Overwrite and `#laSnap`) and Clear. **Edit name, icon and color** (`UpdateLoadoutIdentifiers`) only changes those three fields and is not blocked. It does not block the rest of 05L.

1. **Read only shape check** (probe plan row 11b, once the owner authorizes the probe). Entries in 206 carry only `itemInstanceId` and `plugItemHashes`, with no bucket, so the script joins them in memory against 205 and 201 (and 102 for the vault) to find the bucket, or matches the plug hashes to artifact perk definitions. For each slot it records only booleans and counts: slot count (expect 20), whether any item entry is in bucket 1506418338 or resolves to an artifact definition, number of plug hashes on it. No ids, hashes of the player's items, names or raw responses stored.
2. **Fixture test, no network** (written and run in a scratch copy, see the correction plan; to be added to `tests/gamelo_tests.js` after the owner authorizes): a 206 fixture with an artifact entry in a slot. Expected: `slotView` lists it by name as Artifact; review notes for Equip, Snapshot, Overwrite and Clear name the artifact; a correct snapshot read back is `verified`, not `partial`; the equip read back does not count the artifact as a missing core item.
3. **Wording test**: if the probe finds artifact data, each confirmation that sends a loadout action names that this changes (Equip), saves (Snapshot), replaces (Overwrite) or removes (Clear) the artifact perk selection.
4. **Live action test**: Equip and Snapshot on the owner's own account to compare artifact state before and after is a game write. It is **not requested here** and needs a separate explicit owner approval, a throwaway slot, and a record of the owner's current artifact picks first.

## 6. Proposed correction in PR 86 (proposal only, not applied)

Smallest change if step 1 finds artifact data:
- `gameloadouts.js`: add the artifact bucket to `CORE` as `artifact` with its label; treat it as a first class slot item in `slotView`, `review` notes and `verify` (snapshot `core` and equip read back).
- Add one sentence to the Equip, Snapshot, Overwrite and Clear review notes and to the live confirmation text.
- `docs/in-game-loadout-management.md` section 3: replace "Artifact: Not part of 206 / Never" with the verified behavior.
- `tests/gamelo_tests.js`: the fixture tests above; keep `mutation_audit_tests.js` unchanged but add a line to its notes that effects are reviewed in `docs/in-game-loadout-management.md`.
If step 1 finds no artifact entry (`absent`): that is weak evidence only (206 has no timestamp, and slots saved before 9.7.0 or without an artifact equipped would also show nothing). The wording warnings and the Unconfirmed reporting rule stay until separate evidence exists (an owner approved write test, or a slot the owner saved in game after 9.7.0 with an artifact equipped). `present` shows only that 206 carries an artifact entry, not what Equip does.

Until step 1 is done, the honest statement for acceptance is: unverified; the missing wording is a certain gap if the artifact is saved, and the false messages appear only if the read omits the artifact.

## 7. Public check that needs no account

`DestinyLoadoutConstantsDefinition.loadoutCountPerCharacter` in the public manifest shows whether the 12 to 20 slot change reached the API data. It needs no sign-in and no probe, and is a read of public data only. Run Dec 7 2026: the constant reads 10, so it does not show the 20 slot change (`docs/deep-scan-source-record-2.md` section 4).
