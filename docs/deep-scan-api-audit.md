# Project Deep Scan: Bungie API and Manifest intelligence audit

Status: **research delivered with the gaps in section 10, proposal only, awaiting advisor and owner review.** Refreshed Dec 7 2026: 05L has since been released (main `177923a`), followed by the write safety hotfixes PR 90 (`ec01601`) and PR 91 (`10b83af`). Nothing here is implemented, scheduled or numbered. Issue: https://github.com/vleejr-lgtm/d2-roll-check/issues/87 . Read only research: no write call was sent, no game state changed, no credential printed, nothing deployed, 05L (PR 86) untouched. A second pass on Dec 7 2026 (`docs/deep-scan-source-record-2.md`) corrects findings 4 and 8 and adds access, privacy, caching and eligibility per capability.

Raw evidence in this folder: `docs/evidence/deep-scan/manifest-tables.csv` (all 98 manifest tables: definition counts, size, how often our code names the table, sampled top level fields) and `docs/evidence/deep-scan/openapi-endpoints.csv` (every path in Bungie's published OpenAPI with the scope its spec lists). Bungie's definition contents are not stored in the repo (see section 9).

## 1. Method and evidence

| Source | What was read | Date read | Limits |
|---|---|---|---|
| Downloaded Manifest | Manifest version `245114.26.10.13.2000-1-bnet.66137`, all 98 English component tables (about 398 MB), read with the staging key (fingerprint checked, never printed), kept in a temporary folder outside the repo and deleted after the relationship analysis | Dec 6 2026 | Static definitions only. Says what exists, never what a given account can do now |
| OpenAPI spec | `Bungie-net/api` `openapi.json`, version `2.21.9`, 135 paths, 828 schemas | Dec 6 2026 | Newest repository commit is 2025-12-02 ("Update for Renegades"). Nothing newer is documented there; anything shipped later is unverified |
| API docs site and README changelog | https://bungie-net.github.io/multi/index.html , https://github.com/Bungie-net/api (Updates list, FAQ) | Dec 6 2026 | The docs page was read in part (first 40 of 165 thousand characters verbatim) by a fetch helper; schema pages for difficulty tiers and the character activities component were not opened. The cross check against `openapi.json` covers schema facts |
| Platform help index | https://www.bungie.net/platform/destiny2/help/ | Dec 6 2026 | Endpoint index only. Lists two endpoints the public spec lacks (section 2) |
| Bungie API issue tracker | https://github.com/Bungie-net/api/issues , first page of open and closed | Dec 6 2026 | Titles and dates only; close comments not read. A closed issue is not proof of a fix |
| Bungie news and help center | Read in the built-in browser (read only, no sign in): the news list (`/7/en/News`, Destiny filter), two announcement articles, and help center articles found by searching "API" (Companion Guide, 9.7.0 support guide, account policy, server and update status) | Dec 6 2026 | A fetch helper could not read these pages (script rendered, 403); the browser could. At this first pass patch note and TWID bodies were not read. A later pass read much of them from Bungie's news feed, including the 9.7.0 notes by section: see `docs/deep-scan-change-log.md` section 1 for what was and was not read |
| Our code | Endpoint paths, `components=` lists and table names found by `git grep` on `origin/main` (`78c6139`; rechecked Dec 7 2026 on `177923a`, which includes 05L: same components, same action endpoints, and the same 27 manifest tables named in shipped code; rechecked again on `10b83af` after PR 90 and PR 91: the same 9 action endpoints, 27 tables and component lists) | Dec 6 2026 | Name matches are a rough consumer count (comments count too) |

Rule used throughout: a static definition (the manifest says it exists) is kept apart from live availability (a character or profile read says it applies to this account now). No live account response was read in this audit, so every live shape below is **unverified** unless shipped code already relies on it.

## 2. Findings that change plans

0. **Destiny 2 has reached its final live service update, which changes the value of every slice.** Bungie announced on May 21 2026 that Update 9.7.0 "Monument of Triumph" (released June 9 2026) is the final live service content update (https://www.bungie.net/7/en/News/Article/d2_may_21_2026). Since then only fix updates 9.7.0.1 to 9.7.0.6 appeared (last on Oct 20 2026) and the weekly This Week In Destiny series stops in the list after Jun 18 2026. On Sep 17 2026 Bungie said it is not done with Destiny and is bringing vaulted campaigns, destinations and raids back (https://www.bungie.net/7/en/News/Article/nextchapterofbungie). Bungie's 9.7.0 support guide states the Destiny 2 API and Companion App "will continue being available and supported" (https://help.bungie.net/hc/en-us/articles/49848696022548). Consequences: no new API features should be expected (the spec's last change is Dec 2025); the data we plan on is stable, which favours building on it; returning vaulted content will add manifest entries later, which is where manifest change intelligence earns its place; weekly rotation features (Today, Tower) depend on whatever rotations the game still runs, to be confirmed live. One oddity to verify: the manifest season 28 record says it started 2025-12-02, while Monument of Triumph shipped on June 9 2026, so definition dates are not a reliable calendar.

1. **Spec and manifest agree enough to plan against.** The published spec (Dec 2025) documents Orders, portal graph roots, difficulty tiers, selectable skulls and duration estimates, and the Dec 2026 manifest holds data for all of them. The live component shapes are still unproven.
2. **Two endpoints exist that the public spec does not list:** `Actions/Seasons/ClaimReward` and `Triumphs/Reward`, both marked `BnetWrite` in Bungie's own help index. The spec describes `BnetWrite` as reserved for Bungie.net and "not meant to be used by third party applications". This is the "historical season reward claim endpoint" in the issue: **classified unsupported, never to be built.**
3. **There is no endpoint to claim Orders rewards.** The API exposes only a count of earned, unclaimed Order rewards (`unclaimedOrderRewards` on character progression, component 202, plus `orderRewardsUnlockValueHashesToRewardItemHashes` in global constants, 5 entries). A reminder is possible, a claim is not. Progress toward an Order is an open request (tracker issue 2056).
4. **No numeric rate limit is documented** in any page read. Bungie's account policy only says that accessing the public Bungie.net and Companion web APIs is allowed in a manner that "does not create an unreasonable load" (https://help.bungie.net/hc/en-us/articles/360049517431). The only documented number is `InsertSocketPlugFree` "initially rate limited to 2 socket actions per second per user" (changelog, 2021). The 25 requests per second figure in our notes is community knowledge, **not confirmed by an official source**; do not state it as fact in code or UI. Every slice must be designed to stay well below "unreasonable load" (on demand reads, caching, no background polling of large components). Added Dec 7 2026: the API terms inside Bungie's Terms of Use also require reasonable request volumes, with no number (source record section 6).
5. **No official feed for known issues or maintenance exists in the spec.** `GlobalAlerts` (public) is the only alert endpoint (our ops monitor already reads it, section 4). Maintenance windows, API offline times and vital information are published as a web page, the help center article "Destiny Server and Update Status" (https://help.bungie.net/hc/en-us/articles/360049199271, a Nov 19 2026 maintenance entry was present). That page has no feed; the monitoring slice can link to it but must not promise a known issues feed or scrape it without owner approval.
6. **Shipped writes depend on endpoints the spec tags Preview:** `InsertSocketPlugFree` and `InsertSocketPlug`. Same tag on `GetPublicVendors`, both leaderboard endpoints and clan aggregate stats. Preview endpoints can change without notice. Standing risk for Apply god perks and the Studio, recorded here, no action now.
7. **Fireteam Finder is closed to us.** The 2025-07-29 changelog removed Fireteam Finder specs as "not available to 3rd-party apps". The manifest still carries 563 fireteam finder graphs, 563 activity sets and label tables: definition data with no matching API. The legacy `/Fireteam/` clan endpoints (scope `ReadGroups`) are in the spec; their behaviour in the current game is unverified.
8. **Open Bungie issues that limit exact promises:** portal graph roots return fireteam finder graph hashes, which a Bungie contributor says is intentional (2048); duration estimate text, reported unset, is set in all 318 definitions that have an estimate (2044, checked Dec 7 2026); which activities are weekly Vanguard Alerts is not exposed (2055, the constant points into the closed Fireteam Finder system); `InsertSocketPlugFree` does not work with Enhanced perks (2051, relevant to Apply god perks); selected skull hashes in PGCR are ambiguous (2062); a weekly surge flag is not in the API (2030, closed as stale).
9. **Bungie terms question is open.** Tracker issue 2076 (Nov 25 2026) asks whether a personal read only assistant is allowed; no answer visible. The terms themselves are public and are summarised in the source record, section 6. It matches our own open redistribution question (IP review carry forward, API Security Hardening) and gates anything that stores or republishes API derived data.

## 3. Manifest inventory (summary)

98 tables; full list with counts in `manifest-tables.csv`. Highlights and our use today:

| Group | Tables (definitions) | Used by us today |
|---|---|---|
| Items and gear | InventoryItem 38,894 (199 MB, lite copy 61 MB), PlugSet 5,422, SocketType 1,874, SocketCategory 65, Stat 79, StatGroup 112, EquipableItemSet 56, SandboxPerk 5,203, ItemCategory 130, ItemTierType 7, Trait 554, DamageType 7, ItemFilter 14 | Item, plug sets, sockets, stats, sets, perks, buckets, damage types: yes. ItemCategory, Trait, ItemFilter, ItemTierType, SocketCategory: no |
| Vendors and places | Vendor 2,170 (253 enabled), VendorGroup 11, Faction 82, Destination 142, Place 63, Location 1,228 | Vendor, Faction, Destination, Place yes. Location, VendorGroup no |
| Activities | Activity 4,069 (436 with a difficulty tier collection, 173 with selectable skulls, 318 with a duration estimate, 2,326 with modifiers, 1,519 with rewards), ActivityMode 75, ActivityType 83, ActivityModifier 351, DifficultyTierCollection 23, SelectableSkullCollection 279, SkullCollection 621, ActivityFamily 266, ActivityGraph 49, Interactable 141, LoadoutRestriction 14 | Activity, Mode, Type, Modifier, Milestone (Today). Difficulty tiers, skulls, families, graphs, interactables, loadout restrictions: **no** |
| Progression and journey | Record 6,168 (101 title records, 53 expiring), PresentationNode 2,375, Metric 402, Checklist 22, GuardianRank 11 plus constants, SocialCommendation 16 and 5 nodes, SeasonPass 23, Season 28, Progression 172, Objective 11,002, Milestone 31, EventCard 3 | Season, Milestone, Objective in part. **Record, PresentationNode, Metric, Checklist, GuardianRank, Commendation, SeasonPass, Progression: no** |
| Collections and rewards | Collectible 12,255 (11,526 with a source string), RewardMapping 8,581, RewardItemList 8,325, SackRewardItemList 6,639, MaterialRequirementSet 332, Lore 3,514 (6.2 MB). RewardSource has 0 rows | Collectible (shaders page). Rewards and lore: no |
| Loadouts | LoadoutConstants, Icon 21, Color 22, Name 22 | Yes (05G) |
| Unlocks (internal) | Unlock 58,193, UnlockValue 15,785, UnlockExpressionMapping 20,618, UnlockEvent 398, UnlockCountMapping 17 | No. Evaluating them for an account needs the `DestinyUnlockValueQuery` scope, which we do not hold; whether Bungie grants it to third parties is unverified |
| Other | Icon 26,645, ArtDyeReference 29,237, Fireteam Finder (8 tables), EntitlementOffer 1,189, SandboxPattern 1,402, character customization | Cosmetic or closed systems |

Global constants (one current row) carry the root hashes the slices need: active and legacy triumphs and seals, collections, collection badges, exotic catalysts, crafting, lore, metrics, medals, Guardian Ranks, `featuredItemsListHash`, `currentReleaseTraitHash`, `portalActivityGraphRootNodesWithIcons` (5), `orderRewardsUnlockValueHashesToRewardItemHashes` (5), `questItemTraitToFeaturedQuestImagePath` (4), `pathfinderConstants`. Read them from the manifest, never hard code them (same rule as armor rules).

Other facts: 494 exotic armor and weapon definitions; 219 definitions with a crafting block. Current season definition is season 28 ("Monument of Triumph", started 2025-12-02, open ended) and carries `sealPresentationNodeHash`, `seasonalChallengesPresentationNodeHash`, `seasonPassList` and `artifactItemHash` (05L already uses the last).

### Relationships between tables

Sampled 250 definitions per table and resolved every `*Hash` and `*Hashes` field against all tables (`docs/evidence/deep-scan/manifest-relationships.csv`, 128 fields that resolve at least 60 percent into one table; a few rows resolve into a table only because hash spaces overlap, for example `seasonalChallengesPresentationNodeHash`, and should be read as presentation nodes). The links the slices rely on:

| From | Field | Resolves in |
|---|---|---|
| Activity | `activityTypeHash`, `destinationHash`, `placeHash`, `activityModeHashes`, `modifiers[].activityModifierHash`, `challenges[].objectiveHash`, `activityGraphList[].activityGraphHash`, `traitHashes`, `activityLocationMappings[].locationHash` | ActivityType, Destination, Place, ActivityMode, ActivityModifier, Objective, ActivityGraph, Trait, Location |
| Milestone | `activities[].activityHash` | Activity |
| Season | `artifactItemHash`, `sealPresentationNodeHash`, `seasonPassList[].seasonPassHash` | InventoryItem, PresentationNode, SeasonPass |
| Collectible | `itemHash`, `parentNodeHashes`, `acquisitionInfo.acquireMaterialRequirementHash` | InventoryItem, PresentationNode, MaterialRequirementSet |
| PresentationNode | `parentNodeHashes`, `objectiveHash` | PresentationNode, Objective |
| Record | `objectiveHashes`, `parentNodeHashes`, `loreHash` | Objective, PresentationNode, Lore |
| InventoryItem | `collectibleHash`, `itemCategoryHashes`, `inventory.bucketTypeHash`, `inventory.tierTypeHash`, `investmentStats[].statTypeHash`, `stats.statGroupHash`, `traitHashes`, `metrics.availableMetricCategoryNodeHashes` | Collectible, ItemCategory, InventoryBucket, ItemTierType, Stat, StatGroup, Trait, PresentationNode |
| Vendor | `factionHash`, `itemList[].itemHash`, `groups[].vendorGroupHash`, `displayItemHash` | Faction, InventoryItem, VendorGroup, InventoryItem |

What this gives the roadmap: Guardian Journey is a tree walk from the global root nodes through PresentationNode to Record, Objective and Lore; Collections walk Collectible to its parent nodes and item; Readiness walks Activity to Modifier, Objective, Graph and difficulty or skull collections. No slice needs the Unlock tables.

## 4. Endpoint coverage

Spec counts: Destiny2 43 paths, GroupV2 35, Forum 10, User 9, Tokens 8, Social 8, Content 7, Fireteam 5, Trending 3, App 2, others 1 each (`openapi-endpoints.csv`). Our shipped code (main) calls: Manifest and entity definitions, `GetMembershipsForCurrentUser`, `GetMembershipsById`, player search by Bungie name, and the older `/Destiny2/SearchDestinyPlayer/` (**not in the current spec**, checked again Dec 7 2026; whether it still answers is untested), `GetProfile`, `GetCharacter`, `GetItem`, `GetVendors`, `GetVendor`, `GetPublicMilestones`, and the actions TransferItem, EquipItem, PullFromPostmaster, SetLockState, InsertSocketPlugFree, EquipLoadout, SnapshotLoadout, UpdateLoadoutIdentifiers, ClearLoadout.

Components used on main: 100, 102, 103, 104, 200, 201, 202, 204, 205, 206, 300, 304, 305, 307, 310, 400, 401, 402, 600, 800, 1200. **Not used:** 101, 105, 203, 301, 302, 303, 306, 308, 309, 500, 700, 900, 1000, 1100, 1300, 1400.

| Endpoint or component | Scope in spec | Status | Notes |
|---|---|---|---|
| Records 900, PresentationNodes 700, Metrics 1100 | ReadDestinyInventoryAndVault (privacy applies) | Missing, supported | Basis of Guardian Journey. Large responses, needs caching design |
| Profile 100 `currentGuardianRank`, `lifetimeHighestGuardianRank`, `renewedGuardianRank`, `seasonPassHashes`, `currentSeasonPassHash` | same | Component read, fields unused | Display only |
| Character progression 202 `unclaimedOrderRewards`, `checklists`, `milestones`, `quests` | same | 202 in use (Tower); these fields unused | Orders reminder, checklists, quest list |
| Character activities 204 `difficultyTierCollections`, `selectableSkullCollections` | same | 204 in use (Today); these fields unused | Readiness and modifier choices. Live shape unverified |
| Collectibles 800, Craftables 1300, SocialCommendations 1400 | same | 800 in use (shaders); 1300, 1400 missing | Craftables returns only initial shaping state, not reshaping (changelog 2022-02-22) |
| `GetCollectibleNodeDetails` | same | Missing | Per node collectibles for one character |
| PGCR, `GetActivityHistory`, `GetHistoricalStats*`, `GetUniqueWeaponHistory`, `GetDestinyAggregateActivityStats` | none | Missing, supported | Milestone 07 basis. Paging, volume and retention need design |
| `GetClanWeeklyRewardState`, GroupV2 members, clan aggregate stats and leaderboards (Preview) | mostly none; admin calls AdminGroups | Missing | Milestone 08. Preview endpoints need verification first. Privacy applies |
| `/Fireteam/*` legacy (5 paths) | ReadGroups | Unverified | Spec only |
| `GlobalAlerts`, `Settings`, `Content/Rss/NewsArticles`, `Content/Search*` | none | Partial | `GlobalAlerts` is read by the ops monitor (`tools/ops/run.js`) and the news RSS is an enabled source in the roll intelligence registry; neither is shown to players. `Settings` and `Content/Search*` unused |
| `/App/ApiUsage/{applicationId}` | ReadUserData (app owner sign in) | Missing | Needs the owner's token held server side; cannot run in a browser page. After API Security Hardening |
| `SetQuestTrackedState` | MoveEquipDestinyItems | Missing, **write** | Needs the full write review (consent per operation, account binding, read back) |
| `EquipItems` (batch) | MoveEquipDestinyItems | Missing, write | Could shorten Apply plans; needs its own review |
| `InsertSocketPlug` (non free) | AdvancedWriteActions | **Unsupported for us** | Needs the Advanced Write Action authorization (`Awa*`) |
| `ClaimReward` (seasons), `Triumphs/Reward` | BnetWrite | **Unsupported, never build** | Not in the public spec; scope not for third parties |
| `Tokens/*` | ReadAndApplyTokens, PartnerOfferGrant | Unsupported | Partner offers, not game rewards |
| `Social/Friends*`, `User/*` presence | ReadUserData, BnetWrite | Out of scope here | Presence belongs to Clan Command Center (number pending) |
| `Trending`, `Forum`, `CommunityContent` | none | Out of scope | Website features |

Scopes: nothing in the proposed slices needs a new scope except `ReadUserData` for `ApiUsage` (owner only, separate approval). **The scope for components 202 and 204 is itself unverified:** the spec's scope list says `ReadDestinyInventoryAndVault` covers everything private for Destiny 2 and marks `ReadDestinyVendorsAndAdvisors` obsolete (Destiny 1), while the README FAQ still names the latter for character activities and progressions. Our reads of 202 and 204 work with the scopes the app has today, so rely on live behaviour, not the documented scope.

## 5. Capability matrix by feature area (issue 87)

Statuses: Implemented, Partial, Planned (already in a milestone), Missing, Unsupported, Preview, Unverified. "Home" is a proposal; **no milestone number is assigned here**, the owner assigns numbers. `DS-n` are working names.

| # | Capability | Static source | Live source | Status today | Proposed home | Notes and limits |
|---|---|---|---|---|---|---|
| 1 | Guardian Rank and progress | GuardianRank 11, constants | Profile 100 | Missing | DS-1 | Cheap first slice |
| 2 | Triumphs, seals, titles (101 title records), objectives | Record 6,168, PresentationNode via global roots | 900, 700 | Missing | DS-1 | Private records read as hidden. Live shape unverified |
| 3 | Quests, challenges, checklists (22 lists) | Milestone 31, Objective 11,002, Checklist 22 | 202 | Partial (milestones on Today) | DS-1, extends Today | Seasonal challenges node from the season definition |
| 4 | Orders and unclaimed rewards reminder | Global constants | 202 `unclaimedOrderRewards` | Missing | DS-1 | Display only, no claim endpoint, no progress |
| 5 | Metrics and stat trackers | Metric 402 | 1100 | Missing | DS-1 | |
| 6 | Collections: exotics, catalysts, patterns, cosmetics | Collectible 12,255, global roots | 800, records for catalysts | Partial (shaders only) | DS-2, extends shaders.html | Exotic Class Item Intelligence v1 is queued: share the data layer, do not duplicate |
| 7 | Crafting patterns and shaping state | 219 crafting items, crafting root | 1300 | Missing | DS-2 | Initial shaping only |
| 8 | Acquisition sources | `sourceString` (11,526 of 12,255); RewardSource table empty | none | Partial | DS-2 | Do not invent sources |
| 9 | Activity readiness: modifiers, champions, difficulty tiers, selectable skulls | Activity, ActivityModifier 351, DifficultyTierCollection 23 | 204 | Partial (Today) | DS-3, extends Today | Live shape unverified |
| 10 | Rewards per activity, Portal | Activity `rewards`, `visibleRewards`, Portal roots (5), curator block | 204 | Missing | DS-3 | Roots point at Fireteam Finder graphs by design (2048); Portal tab removed in 9.7.0, so verify current use first |
| 11 | Duration estimates | Activity (318 of 4,069) | none | Missing | DS-3 | Text set in all 318 (Dec 7 2026); only 318 of 4,069 have an estimate: optional display |
| 12 | Personalized farming, build validation | Items, sources, loadout restrictions 14 | inventory, activity state | Missing | DS-3 after DS-2 | Reuse roll engine and loadout model; no new scoring without evidence |
| 13 | Smart vendor recommendations | Vendor 2,170 | 400 to 402 | Partial (Vendors, Tower) | DS-3, extends vendors.html | Vendor definitions are 39 MB: keep the slim path |
| 14 | PvP and PvE combat analytics | PGCR, stat definitions | PGCR, history, unique weapon history | Planned (07, PvP) | **Extend 07** | PvE raid and dungeon history is not in 07 today. Retention needs the terms answer |
| 15 | Clan roster, activity, rewards, stats | GroupV2 | members, weekly reward state, aggregate (Preview) | Planned (Clan Command Center, number pending) | Existing Clan Command Center scope | After API Security Hardening and privacy design |
| 16 | In game loadouts: equip, snapshot, identifiers, clear | LoadoutConstants | 206 | **Implemented** (05G) | none | Not new. Gaps: `EquipItems` batch, quest tracking |
| 17 | Quest tracking | none | 202 quests | Missing, write | DS-4 | `SetQuestTrackedState`, inside milestone 06 write framework. Owner decision |
| 18 | Guardian profiles, commendations | SocialCommendation 16, nodes 5 | 1400, 100 | Missing | DS-5 | Signed in account only unless the player allows lookups |
| 19 | Lore encyclopedia | Lore 3,514 (6.2 MB) | none | Missing | DS-5 | Fetch from Bungie in the browser; never stored in repo or worker |
| 20 | News, alerts, maintenance | none | `GlobalAlerts`, `Content/Rss/NewsArticles`, `Settings` | Partial (ops monitor and intel registry read them, players see nothing) | DS-6, extends ops monitor | No known issues feed; maintenance is a help center web page (finding 5). Patch notes: text readable in the news feed, partly read (`docs/deep-scan-change-log.md`) |
| 21 | API usage monitoring | none | `ApiUsage` (owner token) | Partial (browser local `opsTelemetry`) | DS-6 after API Security Hardening | Needs a server side token holder |
| 22 | Manifest change intelligence | all tables | Manifest endpoint | Partial (`manifest-operations.md`, `tools/manifest`) | DS-6 | Admin only; counts and names, never copies of definitions |
| 23 | Featured quests and items | `featuredItemsListHash`, `questItemTraitToFeaturedQuestImagePath` (4) | 202 quests | Missing | DS-3 | Behaviour unverified |
| 24 | Selectable modifiers, difficulty tiers (Portal) | see 9 | see 9 | Missing | DS-3 | Same slice as 9 |
| 25 | Season pass state | SeasonPass 23, Season | 100 | Missing | DS-1 | Read only. **Historical claim is unsupported** (finding 2) |
| 26 | Weekly Vanguard Alerts | constant into closed system | none | **Unsupported** | none | Tracker 2055 open |
| 27 | Fireteam Finder | 8 tables | none | **Unsupported** | none | Removed from third party spec |
| 28 | Dismantling, purchases, crafting, artifact perk changes, reward claims | n/a | none | **Unsupported** | none | Standing rule; UI says "Not available through Bungie's API" |

## 6. De-duplication and reconciliation

- 05G in game loadouts, 05E Apply, the Studio and the roll engine already cover loadout work: Deep Scan adds no loadout milestone.
- Exotic Class Item Intelligence v1 (held proposal) and DS-2 need the same data (collectibles, catalysts, patterns): one data layer, two consumers, built once.
- Milestone 06 Universal Equipment Management owns every write and editor surface. DS-4 and `EquipItems` go through it.
- Milestone 07 Crucible Intelligence owns PGCR and historical stats; PvE history is added to 07, not a new home.
- Clan Command Center (number pending; it was listed as 08, and 08 is now the Cloudflare production migration, confirmed Dec 6 2026) owns clan and presence, after the migration and API Security Hardening.
- Today, Tower, Vendors and Shaders are extended, never replaced. Existing IDs, storage keys and hooks stay.
- Project Secret Sauce and Clean House: no feature work here; Deep Scan only adds the redistribution and terms questions (section 9).
- 05M backlog (build stamp validation, strict deploys, staging key storage) is a prerequisite for every slice.

## 7. Dependency ordered roadmap (proposal)

Ordered by dependency and risk, not by date.

0. **Foundations (no feature):** the written question to Bungie (tracker 2076 and the owner's own), API Security Hardening (credential and data handling, details private), 05M deploy checks. Gate for anything that stores API derived data or runs server side.
1. **DS-0 Data layer:** one read only reader for presentation nodes, records, collectibles, metrics, checklists and global constants, cached per manifest version, large components requested only on demand, account isolation and fallbacks like the existing readers. Includes the read only live probe described in `docs/deep-scan-live-probe-plan.md` (plan only, not executed, needs the owner's written go ahead; results recorded as evidence).
2. **DS-1 Guardian Journey:** ranks, season pass state, triumphs, seals, titles, checklists, metrics, Orders reminder. Read only.
3. **DS-2 Collections and crafting:** exotics, catalysts, patterns, cosmetics, sources; feeds Exotic Class Item Intelligence v1.
4. **DS-3 Readiness, farming, vendors:** modifiers, difficulty tiers, selectable skulls, rewards, Portal, duration display, build validation, vendor recommendations, featured quests.
5. **07 extended, activity history:** PGCR, weapon usage, trends, PvE history. Needs the terms answer and a retention design.
6. **DS-4 Quest tracking and EquipItems batch:** only inside milestone 06's write framework, each with per operation consent. Owner decision.
7. **DS-5 Profiles, commendations, lore:** privacy first; lore fetched from Bungie.
8. **DS-6 Intelligence and monitoring:** alerts, news, manifest diff, API usage (after API Security Hardening). Admin console only.
9. **Secret Sauce gate 07A**, then the **Cloudflare production migration**, **08A**, then final readiness 09 (owner clarification Dec 6 2026; neither gate moves). **Clan Command Center** follows the migration, number pending the owner's approval (08 is the migration, confirmed Dec 6 2026; see `docs/master-roadmap.md`). Unchanged apart from added inputs: Preview endpoint verification and the privacy design.
10. **Secret Sauce gate 08A**, then **09 final readiness**: 08A runs after the migration and before 09.

DS-4 stays under milestone 06's security framework: `WRITES_ENABLED` false, Allow In-Game Changes, review and read back, disabled until the owner approves it explicitly.

## 8. Acceptance criteria

Common to every slice: read only unless stated; account isolation and signed out behaviour as today; private or disabled components shown as unavailable, never as zero; large responses requested only when the view opens; Bungie throttle handling through `bungie()`; no new storage key without listing it in `CLAUDE.md`; layout checked at 390, 820 and 1440 px with wider spacing; keyboard and screen reader names; loading, empty, error and stale states; performance measured with the repo's perf scripts (no regression on existing pages); every new write path classified in `tests/mutation_audit_tests.js`; documentation and a test file per slice.

- DS-0: a fixture per component shape; real shapes recorded as evidence, never called verified without it; cache invalidated by manifest version.
- DS-1: rank, triumph, seal and checklist counts match a recorded read; a private profile shows unavailable; the Orders reminder shows a count with no claim control.
- DS-2: catalyst and pattern lists match the manifest roots; owned state from 800 and records; unknown stays unknown.
- DS-3: only today's modifiers and tiers from the live character read; projections labelled; no duration shown when the text is unset.
- 07: stored history bounded and deletable; nothing about other players beyond what a PGCR shows publicly.
- DS-4: no tracking change without consent, bound to account and character, read back, Unconfirmed on timeout. Since PR 91 a write through `bungieAction()` is sent once and blocks its item on an unknown outcome, keyed on `itemId` or `itemReferenceHash`: an `EquipItems` batch (a list of ids) has neither and would not be guarded, and quest tracking has no automatic way to lift a block. Both need their own rule and tests.
- DS-6: alerts shown as Bungie sent them; a missing source says so.

## 9. Privacy, rate and redistribution

- Static definitions are Bungie data. The repo never stores them; the manifest downloaded for this audit lives outside the repo.
- Anything that republishes API derived text or images (lore, manifest diffs with names, analytics datasets) waits for Bungie's answer on redistribution (finding 9).
- Rate limits are not officially documented here: keep the existing throttle handling and add request counts to the owner telemetry before any heavy view.
- Bungie privacy settings can hide records, collectibles, progression and vendors; every view treats "private" and "disabled" as unavailable.

## 10. Open items, not verified

- Posts from Oct 2025 to mid May 2026 were searched by keyword, not read in full; the help center was read by a fixed list of searches, not in full (`docs/deep-scan-source-record-2.md` sections 1 and 3).
- No live response was read for components 104, 202, 204, 700, 900, 1100, 1300, 1400 or the Orders and difficulty tier fields.
- Spec version `2.21.9` is the last published; later in game changes are unknown.
- Whether `ClaimReward` and `Triumphs/Reward` accept any third party token: not tested and not to be tested.
- No numeric rate limit found in any official source.
- Access, privacy, caching and eligibility per capability are in the source record section 7, from the spec only: cells marked unverified or not stated need a live read.

## 11. Decisions requested from the owner

None of these blocks merging the research documents. Error code 38 was decided and fixed (source record section 5).

| # | Decision | Recommendation | Until decided |
|---|---|---|---|
| 1 | Live read only probe of the unverified components, once, on your own account | Authorize it as the first step of DS-0, not before. Run only when the app shows no unconfirmed change notice (probe script draft) | Live shapes and cells marked unverified stay unverified; the third research deliverable in issue 87 stays unticked |
| 2 | Written question to Bungie about stored and redistributed API data | Send it. First resolve the two bracketed owner notes in the draft, pick the channel and sender | DS-5, DS-6 and extended 07 stay blocked for server side storage and redistribution. Section 7 step 0 makes it a gate for anything that stores API derived data or runs server side |
| 3 | Full reading of posts from Oct 2025 to mid May 2026 | Skip it and accept the keyword search; the second research deliverable in issue 87 can then be ticked with the limit stated | That deliverable stays unticked |
| 4 | Roadmap placement: homes (section 5), order (section 7), milestone numbers | Approve homes and order; assign numbers only when a slice is scheduled. Confirm the order against the private Secret Sauce and Clean House records | No numbers; the fourth research deliverable stays unticked |
| 5 | DS-4, quest tracking write and `EquipItems` batch | Defer. Each is a new write that the write guard does not cover as it stands (section 8) | Not scheduled. If approved, only through milestone 06's write framework (section 7) |

See also: `docs/deep-scan-source-record-2.md` (second pass), `docs/deep-scan-ci-test-evidence.md` (test failure evidence, outside this scope), `docs/deep-scan-live-probe-script-DRAFT.md` (not run), `docs/deep-scan-05l-artifact-correction-plan.md`, `docs/deep-scan-05g-artifact-loadout-risk.md` (read only review of native loadout actions and the artifact), `docs/deep-scan-change-log.md` (dated change log and impact), `docs/deep-scan-live-probe-plan.md` (plan only, not executed), `docs/deep-scan-bungie-question-DRAFT.md` (not sent).
