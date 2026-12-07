# Project Deep Scan: second research pass (Dec 7 2026)

Research only, read only. No sign in, no player data, no game call, no probe run, nothing sent to Bungie. Public manifest and news feed reads used the staging API key (fingerprint checked, never printed). Part of PR 88 (issue 87).

## 1. Scope of this pass

The list was fixed before reading, so the research has an end.

| Item | Result |
|---|---|
| Unread sections of the 9.7.0 patch notes | Read in full (section 2) |
| Posts from Oct 2025 to mid May 2026 (This Week in Destiny, older patch notes, dev posts) | **Searched by keyword, not read in full** (section 3) |
| Close comments on tracker issues cited by the audit | Read (section 4) |
| Spec schemas for privacy, eligibility, caching, difficulty tiers, character activities | Read from `openapi.json` 2.21.9 (sections 5 and 7) |
| Bungie Terms of Use, API terms, Privacy Policy | Terms read in full; Privacy Policy searched (section 6). The first pass had not read the API terms |
| Help center searches: API, privacy settings, cross save, account linking, expansion ownership, third party application, companion app, server and update status | Result lists seen for the first six (the site rate limited the other two; their main articles were read in the first pass). Articles opened: Cross Save Guide, Account Security Guide, third party application compatibility, the Dec 15 deprecation notice |
| `SearchDestinyPlayer` | Not in the current spec (only `SearchDestinyPlayerByBungieName` is). Whether the old path still answers was not tested |
| `loadoutCountPerCharacter` in the public manifest | Read (section 4) |
| Live shapes of components 104, 202, 204, 700, 900, 1100, 1300, 1400; legacy `/Fireteam/` behaviour; what native loadout writes do to the artifact | **Blocked.** Needs the live probe or a game write, both of which need the owner |

## 2. 9.7.0 sections read in this pass

Crucible (with Crucible Ops, Competitive, Trials, Iron Banner), Shooting Range, Renegades, Witch Queen, Sparrow Racing, Heavy Metal, Hunter, Titan and Warlock Exotic armor, Exotic ornaments, Anti-Champion 2.0, weapon general, Ammo System, Weapon Types, Exotic Weapons, weapon fixes, abilities (general, Titan, Hunter, Warlock) and Evergreen Eververse. Source: [9.7.0 notes](https://www.bungie.net/7/en/News/Article/destiny_update_9_7_0).

| Change | What it means for us | Confidence |
|---|---|---|
| Every weapon frame has a fixed anti Champion effect; the notes give the frame table | A readiness feature (DS-3) can show it. Prefer manifest data over copying the table | High for the statement |
| New aspects, melees and grenades; several aspects changed fragment slot counts | The Studio reads fragment capacity from definitions, so no code change is expected. Not checked against a live read | Medium |
| Enhanced weapon mods unlock at gear tier 3; crafted weapons and reshapeable raid adepts can reach tier 5 | Same item as change log row 4 | Medium |
| Armor ornaments of common to legendary quality can go on equipped Exotic armor | Studio fashion choices come from each piece's own plug sets, so they follow the data. Not checked live | Medium |
| Some Exotic weapons changed traits or gained catalyst perks | Roll and perk text comes from the manifest; the intel review queue covers perk text changes | Medium |
| Damage, ammo and ability tuning | No data shape we read | High |

## 3. Older posts (keyword search only)

Starting at Oct 2025 is a scope choice (the Renegades period, around the last spec change in Dec 2025). It is not where the news feed ends: the feed pages back past 2023, and older posts were not looked at. 57 posts dated Oct 2025 to mid May 2026 were searched for loadouts, vault and inventory capacity, postmaster, Guardian Rank, commendations, crafting, Collections, clan rewards, Fireteam Finder, companion app and Bungie.net. The matching lines were read; the rest of those posts was not. Findings worth keeping: 300 vault slots added in 9.5.0 (Dec 2 2025; the app reads capacity from the manifest); crafting for Dead Man's Tale no longer depends on expansion ownership (9.5.5.2); one This Week in Destiny notes that emblem grants show on Bungie.net and third party sites only after an in game login. Nothing found changes a finding in the audit. A full reading of these posts remains optional: 9.7.0 supersedes most of what they describe.

## 4. Corrections to the first pass

1. **Duration estimate text is set now.** In manifest `245114.26.10.13.2000-1-bnet.66137`, all 318 activities with a duration estimate have text. A Bungie contributor wrote on [tracker 2044](https://github.com/Bungie-net/api/issues/2044) that it was fixed (Dec 2025). The audit's "unset in many definitions" is out of date.
2. **The Portal graph roots point at Fireteam Finder graphs on purpose.** A Bungie contributor on [tracker 2048](https://github.com/Bungie-net/api/issues/2048) says those nodes are also used for Portal and that documentation was added. The issue was later closed as stale. It is not evidence of a wrong graph. 9.7.0 then removed the Portal tab, so current use is still unverified.
3. **Tracker 2030 (weekly surge flag) was closed as stale**, not answered. 2051, 2055, 2056, 2062 and 2076 are open with no comments.
4. **The manifest slot count is 10, not 20.** `loadoutCountPerCharacter` reads 10 in the manifest above. The repo already records Bungie listing 20 slots on a live read (`docs/loadout-studio.md`, "20 unlocked of 10"), and `gameloadouts.js` uses Bungie's answer. The change log's "20 slots follow the manifest" was wrong.
5. **Bungie's API terms address request volume and retention** (section 6). The audit relied on the account policy alone.

## 5. Error codes: one finding for the owner

The spec names the throttle codes 31, 35, 36, 37, 51, 54, 55, 56, 57 and 1672. **Code 38 is `ExternalServiceUnknown`, not a throttle.** `core.js` lists 38 in `ACTION_RETRY` (so a reviewed game write answered with 38 is sent again) and in `OPS_THROTTLE` (so it is counted as a throttle). `docs/in-game-loadout-management.md` calls 38 a throttle code. Whether Bungie ever returns 38 after applying a write is unknown. History: 38 entered `OPS_THROTTLE` with the operations work (`76b2841`) and `ACTION_RETRY` with 05G (`50f2f4a`). Neither commit message records a live answer with 38, and no test was found that sends 38. **No code was changed.** The probe script also treats 38 as throttled, which is harmless there because any error stops the run. `OPS_THROTTLE` also leaves out 31, 35 and 54 to 57.

**Resolved, 7 December 2026.** The paragraph above records the code as it was when this research was done; it no longer describes `core.js`. The owner classed it as a write safety priority, separate from 05M and this PR, and two hotfixes were merged and deployed that day:

- [PR 90](https://github.com/vleejr-lgtm/d2-roll-check/pull/90), main `ec01601`: no caller resends a write answered with 38, and telemetry counts 38 as an error.
- [PR 91](https://github.com/vleejr-lgtm/d2-roll-check/pull/91), main `10b83af`: every game write is sent once and retried only on throttle codes. A write with an unknown outcome blocks that item until a read shows the change or the player allows it. In-game loadout slot writes name no item and keep their own 05G hold instead.

Still true on `10b83af`: `OPS_THROTTLE` leaves out 31, 35 and 54 to 57, and 55 is not retried. Both pull requests record their remaining limits. Production was checked signed out with mocked Bungie answers only, so no live write behavior is verified.

## 6. Terms and privacy sources

[Bungie.net Terms of Use](https://www.bungie.net/7/en/Legal/terms) (text says last updated April 1 2024), which contains the "Bungie.net API Terms and Conditions". Paraphrased, not legal advice:

- API use is for approved, non commercial applications. Revenue of any kind makes a use commercial.
- Copies of API data may be kept only for uses the licence permits. Other reproduction, modification or distribution of the API or its data is not allowed.
- Calls carry the key issued to the developer, which is to be kept confidential.
- Request volume must stay reasonable in Bungie's judgment. No number is given.
- Applications must not sign in with Bungie.net cookies.
- Use must respect privacy and other rights. Bungie may change or end API access without notice.
- Content usage rules: no revenue, a required copyright and trademark notice when content is shared (the app shows it), and limits on using game names in titles.

[Privacy Policy](https://www.bungie.net/7/en/Legal/PrivacyPolicy) (last updated June 22 2026): it describes what Bungie collects. It says parts of a player's profile, including name and gaming statistics, can be seen by other players and by some third party sites and apps. A search of the page found no mention of the API.

How these terms apply to this application is an owner matter and is not assessed in this public file.

## 7. Access, privacy, caching, rate and eligibility per capability

Row numbers match the matrix in `docs/deep-scan-api-audit.md` section 5.

Common to every row: Bungie gives no numeric rate limit, so each reads on demand through `bungie()` and stops on a throttle answer. Every component answer carries `privacy` and `disabled` (`ComponentResponse`); either one means unavailable, never zero. Signed in, the app reads the player's own data with the scopes it has today. The endpoint list shows no scope for the read paths below; which private fields need the token was not tested.

Cache keys: **manifest** = per manifest version. **primary** = `responseMintedTimestamp`. **secondary** = `secondaryComponentsMintedTimestamp` (the spec lists presentation nodes, records, collectibles, metrics, string variables, craftables and transitory data).

Eligibility: `versionsOwned` reports the platform last played, so it can be wrong for Cross Save accounts (spec), and expansion licences do not move between platforms ([Cross Save Guide](https://help.bungie.net/hc/en-us/articles/360049498031)). Seasons, season passes and event cards do follow the profile. Use the per item state flags below instead of guessing from ownership.

| Row | Capability | Hidden from other players (spec) | Cache | Eligibility signal in the spec |
|---|---|---|---|---|
| 1 | Guardian Rank | not stated for 100 | primary | none stated |
| 2 | Triumphs, seals, titles | not stated for 700, 900 | secondary | `DestinyRecordState.EntitlementUnowned`; node `entitlementUnavailableMessage` |
| 3 | Quests, challenges, checklists | 202 only if the player allows progression viewing; 104 not stated | primary | which entries appear: unverified (live) |
| 4 | Orders reminder | as 202 | primary | unverified (live) |
| 5 | Metrics | not stated | secondary | none stated |
| 6 | Collections | not stated | secondary | `DestinyCollectibleState` (not acquired, invisible) |
| 7 | Crafting | not stated | secondary | craftable `visible`, `failedRequirementIndexes` |
| 8 | Acquisition sources | public definitions | manifest | none |
| 9, 24 | Readiness, modifiers, difficulty tiers | 204 only if the player allows progression viewing; the spec calls this data unreliable in some cases | primary | `canJoin`, `canLead`, `isVisible`, requirement failure indices |
| 10 | Rewards, Portal | as 204 | primary | `visibleRewards`, `isFocusedActivity` |
| 11 | Duration estimates | public definitions | manifest | none |
| 12 | Farming, build validation | 201 only if allowed; 205 visible to everyone; 206 not stated | primary | inherits rows 6 and 9 |
| 13 | Vendor recommendations | the player's own character | per vendor read, until its refresh date | sale failure indexes: unverified beyond what the app uses today |
| 14 | Activity history, PGCR | Bungie has a privacy refusal code (1665); which history it covers is unverified | per report; that a finished report never changes is our assumption | none stated |
| 15 | Clan | other members' settings apply: unverified (live) | not stated | clan membership |
| 16 | In game loadouts | not stated for 206 | primary | slot count is what Bungie returns; unlock rule unverified |
| 17 | Quest tracking (write) | own account only | read back after write | needs `MoveEquipDestinyItems` |
| 18 | Profiles, commendations | not stated for 100, 1400 | primary (secondary not listed for 1400) | none stated |
| 19 | Lore | public definitions | manifest | none |
| 20 | News, alerts | public | per request, no account data | none |
| 21 | API usage | app owner only (`ReadUserData`) | not stated | owner of the application |
| 22 | Manifest changes | public | manifest | none |
| 23 | Featured quests | as 202 | manifest plus primary | unverified (live) |
| 25 | Season pass state | 100 not stated | primary | `seasonPassHashes` follow the profile |
| 26 to 28 | Unsupported capabilities | not applicable | none | not applicable |

"Not stated" means the spec says nothing, not that the data is public.

## 8. Other notices

Bungie will remove the Destiny 2 Twitch extension and private messages on Bungie.net and the Companion app, targeting Dec 15 2026 ([notice](https://help.bungie.net/hc/en-us/articles/55360380960276)). The app uses neither.

## 9. What remains

Needs the owner: the live probe, the Bungie question, and whether the older posts need a full reading (the code 38 finding is resolved, section 5). Needs a game write, not requested: what native Equip and Snapshot do to the artifact.
