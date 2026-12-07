# Project Deep Scan: Destiny 2 change log and application impact

Research only. Dated Dec 6 2026. Part of PR 88 (issue 87). Nothing here changes code, data rules or any deployment.

## 1. What was read, and what was not

**Dec 7 2026 second pass:** the 9.7.0 sections listed below as not read or read in part have now been read, and older posts were searched by keyword. See `docs/deep-scan-source-record-2.md`. The bullets below describe the first pass.

- Source: Bungie's public news feed (`Content/Rss/NewsArticles`, full article bodies). The feed held 150 articles; the newest is dated Dec 3 2026 and none of the Destiny articles is later than Oct 29 2026, so "no Destiny article in Nov or Dec 2026" is a checked statement. 76 are Destiny articles (Oct 7 2025 to Oct 29 2026).
- Read in full, no length cutoff: Update 9.7.0 sections Activities, Distortions, Pantheon 2.0, Updated Rewards, Raids and Dungeons Rotator, Feat Updates, Raids, Dungeons, Ops Categories, Fireteam Ops, Pinnacle Ops, Arena Ops, Solo Ops, Exotic Rotator, Activity Scoring Simplification, Bane Updates, UI/UX, Attune Anywhere, Destination Rewards, Armor Stats, Armor Set Bonuses, Armor Mods, Miscellaneous (both), Armor Fixes, General Fixes, Artifacts 2.0, Weapon perks, Power and Progression, Currencies and Materials, Experience, Bright Dust, Chronologs, Vendors, Product Updates, Destiny Announcements, Rewards Pass Updates, Monument to Seasons Past Updates, Bright Engram Focusing; Updates 9.7.0.1, 9.7.0.2, 9.7.0.3, 9.7.0.5, 9.7.0.6; the Oct 27 2026 Community Update; the Sep 17 2026 Next Chapter post.
- Read in part: Evergreen Eververse (opening, about 1,800 of 4,349 characters); Exotic Weapons (7,386 characters; only the catalyst lines were read, they match the Dev Insight: new catalyst perks for old Exotics); TWID Jun 4, Jun 11 and Jun 18 2026 and the "Monument of Triumph is live" post (keyword paragraphs, about 14 each); Dev Insights May 28, May 29 and Jun 4 2026 (the sections named in the log).
- Not read: 9.7.0 sections on Crucible, Shooting Range, Renegades, Sparrow Racing, Hunter, Titan and Warlock Exotics, Weapon Types, Weapon fixes, Abilities, Ammo System; all TWIDs before May 2026; all 9.1.5.x, 9.5.x posts beyond heading maps and the keyword spot checks quoted in the log. These sections change balance and visuals, not data shapes we read, but that is a judgment, not a verified fact.
- Not read at all: images, video, tables rendered as images, social posts, Discord, anything behind a sign in. Third party sites are not used as authority.
- Coverage gaps: no article exists in the feed for Update 9.7.0.4 or 9.5.0.4 (the numbering jumps); logged as "no article found", not as "no change".
- Method limit: this is a reading of text, not a diff of Bungie's data. Where a change would show in the manifest, the claim is "expected, unverified" until the manifest is compared (DS-0 and the probe plan).

Confidence key: **High** = stated in Bungie's own text and the effect on us follows directly. **Medium** = stated by Bungie, effect on our data inferred. **Low** = inferred, or only a hint in the text.

## 2. Change log

Publication date = the article date. Change date = when the change took effect for players, from the article text.

| # | Published | Change date | Source | Change | Area | Confidence |
|---|---|---|---|---|---|---|
| 1 | 2026-05-21 | 2026-06-09 | [announcement](https://www.bungie.net/7/en/News/Article/d2_may_21_2026) | 9.7.0 Monument of Triumph is the final live service update | Platform | High |
| 2 | 2026-06-09 | 2026-06-09 | [9.7.0 notes](https://www.bungie.net/7/en/News/Article/destiny_update_9_7_0) | Armor archetypes grow from 6 to 12 (adds Siegebreaker, Skirmisher, Demolitionist, Colossus, Reaver, Powerhouse), all from every Armor 3.0 source; Ghost Armorer mods stronger, chosen archetype drops about 1 in 2 | Gear | High |
| 3 | 2026-06-09 | 2026-06-09 | 9.7.0 notes | Armor set bonus changes (for example Smoke Jumper 2pc DR 50% to 40%, Wayward Psyche 4pc health 15 to 30 per second outside Crucible); more changes in 9.7.0.2 (Pit of Heresy, Exodus Down, Grasp of Avarice, King's Fall) | Gear | High |
| 4 | 2026-06-09 | 2026-06-09 | 9.7.0 notes, [Dev Insights May 29](https://www.bungie.net/7/en/News/Article/dev_insights_weapons_artifacts_focusing_preview) | Weapon gear tier upgrading: a weapon mod socket raises gear tier for a cost; unlocks enhanced perks and Tier 5 cosmetics, cannot add perks to columns; crafted weapons get a level boost tier mod | Gear | High |
| 5 | 2026-06-09 | 2026-06-09 | Dev Insights May 29 | 25 new catalysts, 9 perks added to stat only catalysts | Gear | High |
| 6 | 2026-06-09 | 2026-06-09 | 9.7.0 notes | Weapon perk rework: Tangle activator unified across Collective Action, Collective Pugilism, Cooling Baubles, Elemental Charge, Facet of Honor; origin traits changed (Advanced Reflexes, Gun and Run, Nanotech Tracers Missiles); Jolting Feedback, All-Star and more | Perks | High |
| 7 | 2026-06-09 | 2026-06-09 | 9.7.0 notes, Dev Insights May 29 | Anti Champion 2.0: effects moved out of artifacts into every weapon's intrinsic frame (Aggressive and High Impact Unstoppable, Precision and Adaptive Barrier, Lightweight and Rapid-Fire Overload, plus niche frames) | Perks | High |
| 8 | 2026-06-09 | 2026-06-09 | 9.7.0 notes | Artifacts 2.0: simpler perk choice, seven artifacts available, Anti Champion mods removed, New Gear bonus removed, artifact mods disabled in competitive Crucible | Artifacts | High |
| 9 | 2026-06-09 | 2026-06-09 | 9.7.0 notes | Vendor focusing for tiered gear; Zavala, Shaxx and Drifter rank reward tracks restored; Ada-1 shaders 3 to 6 a week, Legacy Armor no longer rotates, Threader bounties weekly (max 10 per class) | Vendors | High |
| 10 | 2026-06-09 | 2026-06-09 | Dev Insights May 29 | Focus tiers: weapons Tier 3 (300 to 399 power) or Tier 4 (400+), armor up to Tier 5 (520+) | Vendors | High |
| 11 | 2026-06-09 | 2026-06-09 | 9.7.0 notes | Bright Engram Focusing in Eververse; Recommendations system retired; Daily Offers tab by slot; Silver and Bright Dust stay valid | Vendors | High |
| 12 | 2026-06-09 | 2026-06-09 | 9.7.0 notes, [Dev Insights May 28](https://www.bungie.net/7/en/News/Article/dev_insights_return_of_the_director) | Portal tab removed; Portal ops built into the Director; Portal difficulty simplified (Normal C Tier 1 to Grandmaster S Tier 5, Ultimate S+ Tier 5); Distortions rotate through one destination each hour | Activities | High |
| 13 | 2026-06-09 | 2026-06-09 | 9.7.0 notes | Weekly raid and dungeon rotator (2 raids, 2 dungeons featured); Exotic rotator deprecated into Pinnacle Ops; Pinnacle Ops adds The Whisper and Zero Hour; dungeon lairs deprecated from Pinnacle Ops | Activities | High |
| 14 | 2026-06-09 | 2026-06-13 and 06-16 | 9.7.0 notes | Pantheon 2.0: first two activities live, full gauntlet Jun 13 10 AM PT, weekly boss rotation from Jun 16 reset | Activities | High |
| 15 | 2026-06-09 | 2026-06-09 | 9.7.0 notes | Feat reward grades 0 to 5 mapped to tiered drops; a Standard mode keeps weekly tiered rewards without feats | Rewards | High |
| 16 | 2026-06-09 | 2026-06-09 | 9.7.0 notes | Attune Anywhere: pick one weapon per category per activity from a menu in Inventory; raises that weapon's drop chance | Rewards | High |
| 17 | 2026-06-16 | 2026-06-16 | [9.7.0.1](https://www.bungie.net/7/en/News/Article/destiny_update_9_7_0_1) | Exotic armor acquired before 9.7.0 could have less mod energy than intended: fixed, only non Collections post Edge of Fate Exotics with an archetype | Gear | High |
| 18 | 2026-06-16 | 2026-06-16 | 9.7.0.1 | Zephyr left column perks rewritten in place; Pit of Heresy Tier 5 missing origin trait fixed; some craftable weapons could not gain gear tier fixed | Perks | High |
| 19 | 2026-06-23 | 2026-06-23 | [9.7.0.2](https://www.bungie.net/7/en/News/Article/destiny_update_9_7_0_2) | Pit of Heresy armor with Armor 2.0 masterwork fixed; set bonus reductions; Eververse iOS Companion fix | Gear | High |
| 20 | 2026-07-07 | 2026-07-07 | [9.7.0.3](https://www.bungie.net/7/en/News/Article/destiny_2_update_9_7_0_3) | Vanguard and Crucible reputation gain raised; focusing fixes for New Demotic, Iron Panoply, Backfang; Chronolog earning fix; Sparrow Racing now shows in Bungie.net Game History | Vendors, API | High |
| 21 | 2026-09-17 | 2026-09 onward | [Next Chapter](https://www.bungie.net/7/en/News/Article/nextchapterofbungie) | Vaulted campaigns, destinations and raids to return; Destiny called foundational | Platform | High |
| 22 | 2026-10-07 | 2026-10-07 | 9.7.0.5 | Back end change against reward and XP spam by cheat users | Rewards | Medium |
| 23 | 2026-10-20 | 2026-10-20 | 9.7.0.6 | Eververse fix: Bright Dust purchases could unlock extra cosmetics | Vendors | High |
| 24 | 2026-10-29 (post dated Oct 27) | none given | [Community Update](https://www.bungie.net/7/en/News/Article/bungiecommunityupdate_10_27) | Unvaulting first pass: Red War, Forsaken, Curse of Osiris, Warmind campaigns, their strikes, raids and raid lairs, Menagerie. Stretch goals: free roam, seasonal activities, raid weapon updates, PvP maps. Not planned: new light, seasonal story missions, Kell's Grave, seasonal hubs. Bungie says pre-production runs to about Jan or Feb 2027, then about 12 months of production; no release date is given. Next major Destiny comms targeted February 2027. | Platform | High for the statement, none for dates |
| 25 | 2025-12-02 (last commit) | n/a | [Bungie-net/api](https://github.com/Bungie-net/api), spec 2.21.9 | The public API definitions repository has had no commit since Dec 2 2025; no documented API change since then | API | Medium |
| 26 | 2026-06-09 | 2026-06-09 | 9.7.0 notes (Vendors) | Xûr and Banshee-44 reputation rank reward tracks restored (purchases grant Xûr reputation; dismantling grants Gunsmith reputation again); Saint-14 Trials track restored; Xûr gets new catalysts and tiered armor; Hawthorne clan engrams give tiered gear; Saladin Iron Banner keeps the Event Card with no rank track | Vendors | High |
| 27 | 2026-06-09 | 2026-06-09 | 9.7.0 notes (Vendors), [TWID Jun 4](https://www.bungie.net/7/en/News/Article/twid_06_04_2026) | Lodi added to the Tower (Bazaar near Ikora); Legendary Marks currency and Tenet plaques in the Tower courtyard open new vendors | Vendors, Tower | High |
| 28 | 2026-06-09 | 2026-06-09 | 9.7.0 notes (Chronologs, Currencies, Product Updates) | Chronologs become a featured currency; Chronolog Exchange weekly purchase limits; max stack limits changed (Strange Coins 777, Enhancement Cores 9999, Prisms 200, Ascendant Shard and Alloy 50, Raid Banner 999); Triumphant Rewards Pass has no expiration | Currencies | High |
| 29 | 2026-06-09 | 2026-06-09 | 9.7.0 notes (UI/UX) | In-game loadout slots 12 to 20; the Artifact and its perk selections are saved to Loadouts | Loadouts | High |
| 30 | 2026-06-09 | 2026-06-09 | 9.7.0 notes (UI/UX) | Destinations tab replaces the Portal tab; Nightfall and Vanguard playlists replaced by Ops; Nightfall Triumphs and metrics deprecated with progress preserved; Legends node replaced by Raids and Dungeons node | Activities | High |
| 31 | 2026-06-09 | 2026-06-09 | 9.7.0 notes (Power and Progression) | Power hard cap stays 550, no reset; reward power rules changed (Portal rewards no longer capped per difficulty; Collections drops at 300 up from 200) | Rewards | High |
| 32 | 2026-06-09 | 2026-06-09 | 9.7.0 notes (UI/UX, Miscellaneous) | Vault filter by anti-Champion capability; Vault Mode for vehicles, ships and sparrows; weapon tooltip shows unequipped barrels, magazines and traits; stat changes for reprised weapons (Battle Scar, Seventh Seraph line and others) | Gear | High |
| 33 | 2026-06-09 | 2026-06-09 | 9.7.0 notes (Activity Scoring, Rewards Pass) | Activity score simplified: difficulty gives a flat bonus (Normal B up to Ultimate S+; B = Tier 1 up to S = Tier 5), score no longer depends on Power or season pass | Activities | High |

## 3. API and third party signals

- No article in the 76 mentions a change to the public API, OAuth, rate limits, or the manifest format. The only API adjacent items: Companion app Eververse fix (9.7.0.2), Sparrow Racing in Bungie.net Game History (9.7.0.3), emblem grants visible on third party sites only after in game login (TWID May 14 2026). Confidence: Medium (absence of mention is not proof of no change).
- Bungie support says the API and Companion App stay available and supported after the final update ([help article](https://help.bungie.net/hc/en-us/articles/49848696022548)). High.
- Row 25 means: any shape change would be visible only by comparing the live manifest and profile responses, which is what the probe plan below is for.

## 4. Impact on this application

These are impact notes for planning, not tasks. Each names the file or rule it would touch. None is started.

| Change (row) | Where it touches us | Action to consider | Confidence |
|---|---|---|---|
| 12 archetypes (2) | CLAUDE.md meta table already lists all 12; `armor.html META_ARCH`; `modrules.js` | Check the meta table against current community data; no code change expected | High |
| Set bonus changes (3) | `META_SETS` text and `armorSetInfo` cache come from the manifest, so text follows Bungie; community tiers in `META_SETS` may be stale | Review tiers (owner decision, see rule: never invent tiers) | Medium |
| Weapon tier upgrading and crafted tier mod (4, 18) | `weaponeval.js` tier handling (`gearTier`), perk plug lists; upgraded weapons may carry new plug sets | Verify with a live probe that an upgraded copy keeps its instance id and shows the new tier in component 300 | Medium |
| Perk rework and Anti Champion 2.0 (6, 7) | `rollengine.js` `MECH_VERSION` mechanics tags; intel pipeline fingerprints (perk text changes already route to "Needs a human") | Confirm the review queue flagged the 9.7.0 perk text changes; bump `MECH_VERSION` only after a human check | Medium |
| Artifacts 2.0 (8) | `studio.js` artifact model (flat socket pool, owner decision Dec 6 2026) | Already designed for this; retest only if 104 live shape differs | Medium |
| Vendor changes (9 to 11) | `vendors.html`, `tower.html` registry (Zavala, Shaxx, Drifter tracks restored), `vendSales` | Re-verify rank reward track detection (category `category.rank_rewards_seasonal`) on live data | Medium |
| Portal tab removed, Director built in (12) | `today.html` featured activities and Portal category pill, Home "Weekly / Portal" | Check that `Weekly / Portal` classification still finds activities; may need a rename | Medium |
| Raid and dungeon rotator, feats, distortions (13 to 15) | `today.html` weekly milestones; no feature today for distortions or feats | Candidates for DS-3 readiness features; need live data first | Low |
| Attune Anywhere (16) | No known API surface for attunement selection | Do not build until a profile component is shown to carry it; unsupported otherwise | Low |
| Pre 9.7.0 Exotic energy fix (17) | `modrules.js` capacity read from Bungie's own energy data | None: we read capacity, we do not hard code it | High |
| In-game loadout slots 20 and artifact saved to loadouts (29) | The manifest constant reads 10 (Dec 7 2026); `gameloadouts.js` uses the number of slots Bungie returns, and the repo records a live read with 20; `studio.js` artifact plan is private to us | Verify with a live probe whether artifact selections appear in component 206; do not assume | Medium |
| Artifact saved in in-game loadouts (29) | 05G `EquipLoadout` could change a player's artifact perks and `SnapshotLoadout` could capture them; 05G's review and confirmation text do not name this. The Studio says the artifact is plan only with no endpoint, and Use current artifact reads 104 and 202; component 206 may now carry the data | **Unverified.** Probe 206 for artifact fields (probe plan row 11b). If confirmed, the 05G confirmation text and the Studio wording need a decision. Update Dec 7 2026: the wording decision was made and released with 05L; the 206 shape is still unverified | Low to Medium |
| Lodi, Legendary Marks, Xûr and Banshee tracks, Zavala and Shaxx tracks (26, 27) | `towerintel.js` VENDORS registry (hash by name fallback), Tower map pins, rank reward detection | Check Lodi is found by name as an unlisted vendor; verify Xûr's rank track appears in 202 | Medium |
| Chronologs and currency caps (28) | `core.js` currency handling, Vault space strip, capacity panel (stack limits only when the manifest gives one) | None expected; check the strip lists Chronologs and Legendary Marks with correct icons | Low |
| Destinations tab, Ops, Nightfall removed (30) | `today.html` category pills (Strikes / Nightfall, Weekly / Portal), `catsOf()` classification by name | Review classification against live activity names; likely a rename, owner approval needed for UI text | Medium |
| Score simplification (33) | No feature reads scoring | None | Low |
| Unvaulting (21, 24) | Manifest may regain old activities, raids, collectibles; Deep Scan DS-0 manifest diff and DS-6 alerts | Keep manifest diff in DS-6; no work now | Medium |

## 5. Gaps and honesty notes

- Nothing above was tested against live Bungie responses. The change log says what Bungie wrote; the impact column says what we expect.
- Patch notes list intent, not hash level data. Which plug, perk or item hashes changed needs a manifest comparison, which is a read only task for DS-0.
- Articles older than Oct 2025 and the Marathon content were not covered; they do not affect Destiny 2 data.

## 6. Changes in this repository since the audit

Not Bungie changes. Listed because they change what the audit says about our code.

| Date | Change | Effect on this research |
|---|---|---|
| Dec 7 2026 | [PR 89](https://github.com/vleejr-lgtm/d2-roll-check/pull/89), `177923a`: 05L release record | Statuses refreshed |
| Dec 7 2026 | [PR 90](https://github.com/vleejr-lgtm/d2-roll-check/pull/90), `ec01601`, deployed: error 38 is never resent or counted as a throttle | Resolves the finding in source record section 5 |
| Dec 7 2026 | [PR 91](https://github.com/vleejr-lgtm/d2-roll-check/pull/91), `10b83af`, deployed: writes sent once; an item with an unknown outcome is blocked until seen or allowed | Adds a constraint for DS-4 (audit section 8) and a side effect for the probe (probe script, "What it does"). Endpoints, components and tables unchanged |
