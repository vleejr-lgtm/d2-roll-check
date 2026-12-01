# Tower 2.0: vendor intelligence

Branch `feature/tower-intelligence-v2`. Not merged.

## Task 03C (Nov 29): live notification accuracy and engine corrections (`fix/tower-live-notification-parity`)
Production check after #57, same character, same moment: in game Xûr and Zavala pulse, Rahool does not. The site showed Xûr with no notification signal, Zavala not pulsing, Rahool a static advisory (correct), 0 of 21 vendors needing attention. Nothing is hardcoded to a vendor; every rule below is general.

### What the live manifest shows (read Nov 29 2026, version 245114.26.10.13.2000-1, public endpoint, no account data)
- `DestinyProgressionDefinition` for Vanguard Rank (457612306), Crucible Rank, Gunsmith Rank, Xûr Rank (2411069437) and the other rank tracks: 16 steps and **no `rewardItems`**. So `rewardItemStates` in component 202 and in the vendor answer is empty for them: the 03B rank reward rule could not fire on live data for Zavala or Xûr.
- Rank rewards are offered as sale items under a display category whose `identifier` is `category.rank_rewards_seasonal` ("Rank Rewards"). Zavala, Xûr (2190858386) and the other rank vendors have it; their `failureStrings` include "Requires Next Rank", "Requires Next Major Rank", "Requires Rank 16 Completed", "Requires all previous rewards to be claimed". Zavala also has `category_vendor_rewards` ("Call to Arms Rewards") and `quartermaster_rewards` ("Weekly: Vanguard Arms Rewards").
- `DestinyVendorDefinition.factionHash` → `DestinyFactionDefinition.progressionHash` maps each rank vendor to its track (Zavala → Vanguard Tactical 611314723 → Vanguard Rank; Xûr → The Nine 1357903713 → Xûr Rank; Shaxx, Saint-14, Drifter, Banshee, Hawthorne likewise). Rahool, Saladin, Ada-1, Ikora, Tess have no rank track. `DestinyFactionDefinition.vendors` lists a vendor's own extra screens (Monument to Lost Lights and its per expansion screens, the Quest Archive screens, Eververse screens, a second Ikora screen).
- `DestinyVendorItemState` has more documented bits than the engine knew (SetDiscount, PriceDrop, Charity, SeasonalRewardExpiration, BestDeal, Popular, Paracausal, Cryptarch, ArtifactPerkOwned, Savings, Ineligible, ArtifactPerkBoosted); all are now named, Locked and Ineligible block a claim.

### Defects corrected
1. Rank track lookup no longer needs a `progressionHash` in the vendor answer: vendor answer, then the manifest faction, then the character's `factions` map (202).
2. Rank level and cap use explicit missing checks: a real rank 0 or cap 0 on the character no longer falls back to the vendor's 16 (which inferred a false rank reset).
3. RewardAvailable uses the same blocked evaluation as everything else (sale status, failure codes, unlocks, costs, Locked / Ineligible): a zero sale status with an unpaid cost or a failure code is a blocked advisory, never a confirmed notification.
4. RewardAvailable (or Free) together with Owned or Complete is "already acquired": listed in the diagnostics, never a notification. Bungie documents Owned as already acquired and Complete as rewards complete.
5. Grouping: the manifest faction first ("same faction as Commander Zavala in the manifest"), then the resolved track, then the name, a currency, a keyword. A sub screen Bungie marks `enabled: false` never lights its vendor (its signals go to the ignored list). A sub screen without its stock list makes the vendor `partial`, shown in `classes.data` and the diagnostics.
6. Xûr: the unproven "seen state" claim is gone. When he is here and no supported signal is present, the diagnostics list what was checked (rank states, Rank Rewards screen, RewardAvailable, Free, New, NexusAttention) and say the cause is not in Bungie's answer, without naming one.
7. Lifecycle: an incomplete next read reports `unverified` and nothing as cleared. Each cleared reason carries `confirmed`: claimed only when Bungie now shows the item Owned or Complete (or blocked), a rank reset only when the reset count went up or the rank is below the cap with rank data present. "Gone from the stock list" and "rank data missing" say "not confirmed".
8. Read ordering: `acceptRead(shown, next, current)` rejects an answer for another account or character than the one in view, a request started before the shown one, and an older profile or vendors `responseMintedTimestamp`; a newer request without timestamps is still drawn.

### New signal (general, from the manifest identifier)
- `action` (confirmed): a sale item in `category.rank_rewards_seasonal` you can take now (not blocked, not Owned / Complete). Bungie says the rank reward is claimable; that is the same tier as an Earned + ClaimAllowed rank reward.
- `new` (inferred, medium): a free item in a reward track screen (`category_vendor_rewards`, `quartermaster_rewards`) you can take now.
- A rank reward that needs the next rank or earlier rewards: no notification and no advisory (normal progress), one line in the diagnostics.

### Signals verified vs not
- Verified from Bungie's contract and the live manifest: the category identifiers, the faction → progression links, the empty `rewardItems`, the failure strings, the augment and sale status bits.
- Not verified against a live account here (no credentials used): whether Zavala's and Xûr's current pulse is a claimable item in their Rank Rewards screen. It is the most likely cause the API exposes. The before and after report below settles it.
- Still impossible to determine from the API: whether the player has looked at new stock or bounties (no seen state), quest step notifications that live outside vendor sales, and any pulse with none of the supported signals present. These stay "insufficient evidence" (no pulse), never a fabricated one.

### Before and after observations (admin view, Vendor Diagnostics)
1. Same character in game and on the site. Turn on Calibration mode and mark each vendor Pulsing / Not pulsing as the game shows it.
2. Save as before (`#twDiagBefore`).
3. Do one thing in game (claim one rank reward at Zavala, for example). Note which pulse stopped.
4. Refresh (↻), update the calibration marks, then Copy before and after (`#twDiagAfter`): both sanitized reports plus `diagnosticsDiff` (state, observation, item flags, rank per vendor).
The reports hold game hashes, decoded flags, counts, "enough / short" per cost and Bungie's response timestamps. No tokens, keys, membership or character ids, names, instance ids or currency balances.

## Task 03B (Nov 29): Director notifications apart from vendor intelligence (`fix/tower-notification-accuracy`)
Owner's live check, same character, same moment: in game Xûr and Commander Zavala pulse, Master Rahool does not. The site showed Xûr with no notification, Zavala "Available, nothing to do", Rahool amber "Blocked". Nothing below is hardcoded to these three vendors; the fixtures rebuild the situation and the rules are general.

### Root causes (from the code, checked against both screenshots)
- **Rahool amber**: an app rule, not a game signal. Any vendor currency you hold whose purchases are all blocked produced a `block` reason ("you hold 83 Enhancement Prisms but can't use it: need 1 Exotic Engram"), and `block` drew a pulsing amber glow. Holding upgrade materials without an Exotic Engram lit Rahool.
- **Affordable exchanges were green**: "you can spend X here" was an `action`, so owning a currency was treated like a game notification. The game does not pulse for that.
- **Zavala "nothing to do"**: rank rewards were read only from the vendor answer's `progression`, never from the character's own progressions (profile component 202, not requested). A rank at its cap was only a diagnostics note, and the idle text claimed "nothing to do" although Bungie exposes no seen state for bounties, quests or rank resets.
- **Xûr not pulsing**: `away` outranked everything, and a registry Xûr screen marked `enabled: false` made him away even when his live screen (folded in by name, e.g. "Xûr's Strange Gear Offers") was enabled. In his window with stock and no `New` flag, no rule could light him.
- The page read stayed "fresh" across a daily reset as long as it was under 10 minutes old.

### Classifications (every vendor, independent of each other)
`classes` per vendor (engine `buildTower`, shown in the diagnostics export): availability (here / away and the source), claimable rewards (rank rewards from 202 or the vendor answer, free items, rewards waiting), engrams (Rahool: the character's Engrams bucket), reputation (level, cap, at cap, source), exchanges you can afford, purchasable items, blocked purchases, new stock, quests and bounties on offer, Director tier with the reasons, advisories, data completeness.

### Director tier (what the map shows)
| Tier | State key | Map | Rules |
|---|---|---|---|
| Confirmed | `action` | green pulse ✦ | a signal Bungie exposes directly: rank reward Earned + ClaimAllowed (character progressions 202 first, the vendor answer second), sale Free and not Owned, RewardAvailable |
| Inferred | `new` | cyan pulse ★, labelled inferred with a confidence | New stock (`augments` New); NexusAttention (flag documented, meaning not); engrams in the Engrams bucket (Rahool, medium); rank at its cap (a reset is likely, medium; clears as soon as the progression shows the rank below the cap) |
| App advisory | `block` | **no glow, no pulse**: a small static ⓘ badge | blocked purchases (sale status, failure codes, unlocks, a currency you're short on), exchanges you can afford, rank reward earned but not ClaimAllowed. Listed in the vendor details under "App advisories (the page's own notes, not a game notification)" |
| None | `idle` | neutral | data complete, no signal: "No notification signal from Bungie" (never "nothing to do") |
| Insufficient evidence | `idle` or `block` | neutral, **never animated** | the vendor is here, sells items or takes your currency, but Bungie's answer has no signal for it (Xûr's weekend visit). The page says so instead of guessing |
| Unknown | `unknown` | gray dashed | Bungie didn't send the vendor component or this vendor's stock list |
| Unavailable | `away` | dimmed | Xûr outside Fri 17:00 to Tue 17:00 UTC, or every Xûr screen disabled |
Priority: away > confirmed > inferred > advisory > unknown > idle. An advisory never outranks or imitates a game notification. Stale (a failed refresh, over 10 minutes old, or **a daily reset at 17:00 UTC since the last read**) turns every lit pin gray dashed with the motion off. Reduced motion and the Glow animation setting are unchanged.

### API evidence used (profile `102,103,200,201,202,205,300`, vendors `400,401,402,600`)
- `characterProgressions.data[characterId].progressions[progressionHash].rewardItemStates` / `level` / `levelCap` (202, new): the character's own rank reward states for a vendor's reputation track; the vendor answer's `progression` is the fallback.
- Vendor component (400): `enabled`, `canPurchase`, `progression`. Sales (402): `augments`, `saleStatus`, `failureIndexes`, `unlockStatuses`, `costs`. Currency lookup (600). Character inventory: the Engrams bucket.
- Not exposed by Bungie, so never claimed: the Director's own pulse, an item's "seen" state, quest and bounty notification state, rank reset availability. Where these could matter the tier is inferred (labelled) or the vendor stays neutral with the diagnostics listing quests and bounties on offer.
- Vendor hashes and name aliases: unchanged registry (hash first, name second); folded screens and sub screens keep their own `enabled` flag (Xûr). Character specific: rank rewards, engrams and stock are read per character; currencies are account wide.

### Notification lifecycle (follow-up requirements, Nov 29)
- Every successful read (auto-refresh every 60 s while the page is visible, focus, ↻, character switch) classifies every vendor from scratch with the latest authenticated data. Nothing is remembered as "pulsing": a notification exists only while Bungie's data supports it.
- What the API shows and so clears a notification on the next read: a claimed rank reward (`rewardItemStates` Claimed), a reset rank (level below the cap; `currentResetCount` going up is reported as "rank reset confirmed by Bungie"), decrypted or moved engrams (Engrams bucket), a free item claimed (Owned), a reward collected (RewardAvailable gone), new stock seen or replaced (New gone). Several reasons: the pulse stays until the last one clears.
- Not exposed, so never claimed: whether a notification was dismissed or seen in game, quest and bounty notification state, Xûr's weekly seen state. These are "insufficient evidence" (neutral, no motion) or listed as possible reasons in the calibration row.
- `TI.transitions(previous, next)` lists what started, stopped or changed per vendor with the reason in words; the activity panel shows "Since the last read" (`#twChanges`) for 15 minutes. Map pins, vendor cards, filters and the attention count are drawn from the same read, together.
- Stale answers: `TI.newerRead` drops an answer that Bungie minted (`responseMintedTimestamp`) before the one on screen, so a slow read cannot bring back a notification a newer one cleared; the request sequence guard (`state.seq`) still drops answers for another character or account.
- No extra requests (the same profile and vendor reads, 202 added to the profile components), the existing backoff on failures, never a claim or a purchase.

### Calibration and diagnostics (Tower → Admin view)
- In game choice per vendor: **Pulsing / Not pulsing / Not sure** (the game shows a pulse or nothing; older reports with green / amber / cyan still read).
- Each row: in-game observation, the page's classification (confirmed / inferred / none / unknown), what the page actually drew (read from the DOM: pulse confirmed, pulse inferred, app advisory, no pulse, unknown), the Bungie fields behind every reason, missing components, confidence and the inference reason, character and read time (and a note when a daily reset passed since), and the defect type: classification (wrong call), rendering (right call drawn wrong) or unknown (Bungie didn't send enough).
- Export (Copy mismatch report / Copy diagnostics): sanitized JSON with game hashes, counts, decoded flags, classifications, components and refresh time. No tokens, account or character ids, Bungie names.
- Observations only validate rules; they never override a vendor's state.

### Map (owner's second in-game screenshot, Nov 29, 1405 x 1008)
Fitted on six vendors identified by glyph in both screenshots (Xûr, Rahool, Banshee, Shaxx, Zavala, Ikora): site % = (0.06107 x − 14.109, 0.08200 y + 6.865), residual under 0.2 %, cross-checked on the Courtyard landing zone (predicted 52.34, 48.85; stored 52.36, 48.77).
- Added: the **Annex landing zone** (fast travel) at (9.28, 69.19) and the **ANNEX** area label (at the map's left edge, where the game prints it).
- Moved, verified by the vendor's own glyph: **The Drifter** from the left edge to the Annex (11.36, 59.18); **Ada-1** from a guessed Courtyard spot to the Annex at the map's left edge (in game 0.49, 37.86; drawn at 1.2). **Suraya Hawthorne**'s guessed spot is confirmed (15.27, 54.84).
- Not placed (identity not verifiable from either screenshot): a swirl glyph off the map image's left edge, a knot glyph at (7.57, 51.39), and the cross glyph at Ada-1's old spot (57.4, 60.3). Amanda Holliday stays a guess. Saladin and Eva stay on the edge.

### Limitations
- Fixtures are synthetic, built from the reported situation; no live vendor answer was read by Claude. The inferred rules (rank at cap, Xûr's visit, engrams) are the most likely explanations, not proven: the owner's calibration report is how to confirm or drop each one.
- Zavala pulsing for a reason other than an unclaimed reward or a rank reset (quests, bounties, a weekly track) cannot be seen in Bungie's data: it shows as neutral, and the calibration row lists the quests and bounties on offer as the possible reason.
- Xûr's in-game pulse during his visit is not reproducible from Bungie's data: his answer carries no reward, free item, claimable rank or seen state for his weekly stock. Only a New flag, a free item or a reward lights him; otherwise the page shows "insufficient evidence" and never animates him for being here.

## Why Zavala and Xûr didn't glow, and why Shaxx did

Found by reading the old `tower.html` code. Each cause shows up in tests with synthetic data. None of it has been confirmed against your live account yet; that's what the calibration export is for.

| Symptom | Cause in the old code | Fix |
|---|---|---|
| Shaxx glowing with "7 Iron Ciphers" | `parentOf()` ended with `if (/iron/i.test(text)) return Shaxx`. Any sub screen that wasn't otherwise matched and charged Iron Ciphers was folded into Shaxx, and `TURNIN` matched "cipher", so holding 7 made him glow. Nothing in Bungie's data links Iron Ciphers to Shaxx | Ambiguous words (iron, trials, osiris, cipher, exotic, engram, armor, weapons) never attach a sub screen. It joins a vendor only by name, by shared reputation track, or by a currency only that vendor charges; otherwise it's listed as unmapped in the diagnostics |
| Xûr not glowing | `TURNIN` had no "coin", so Strange Coins never counted. Also `costs.every(TURNIN)` failed for any exchange that also costs Glimmer | Any non common currency counts. Glimmer, Bright Dust, Silver, Legendary Shards, and anything 3+ Tower vendors charge, are common and never cause a glow |
| Zavala not glowing | Same `costs.every` problem for engram exchanges priced in engrams plus Glimmer. Free items on his weekly track (the `Free` flag) and `NexusAttention` weren't read. Balances only came from inventories | `Free`, `NexusAttention` and `RewardAvailable` are read, the weekly track folds in by keyword, and balances come from Bungie's vendor currency lookup (component 600) when present |
| Rank reward shown as "ready" when it couldn't be claimed | Earned and not Claimed was treated as ready | Ready needs `ClaimAllowed`. Earned without it shows as blocked |

## Live check, Nov 28: only Master Rahool amber, nothing green

Your live page showed 21 vendors, 1 needing attention (Rahool, amber), 0 rewards ready, 1 exchange, 18 "available". I can't read your account from here, so this is code review against Bungie's documented response shapes, not a replay of your data. These are the defects found, each with a fixture test:

| Defect | Effect on your page | Fix |
|---|---|---|
| Vendors with no location were dropped before grouping (`readVendors` kept only Tower destinations). Hidden reward tracks and sub screens, like "Weekly: Vanguard Arms Rewards", usually have no destination | Rewards waiting on those tracks could never light Zavala, Shaxx or anyone else: a likely cause of "nothing green" | Location-less vendors are kept as sub screen candidates (`subOnly`). They join a pin only by a verified link (name, reputation track, unique currency, single-vendor keyword) and never become pins themselves |
| "Bungie sent sales" was checked once for the whole answer | A vendor with no stock list of its own counted as "Available, nothing to do" | Checked per vendor (`noSales`): that vendor is Unknown (gray dashed), the others are unaffected |
| `failureIndexes` and `unlockStatuses` ignored when `saleStatus` was 0 | An item Bungie says can't be bought could count as an affordable exchange | Either one blocks the item, with the vendor's own failure text |
| Exchanges grouped by currency only | Rahool's services blurred into one line; the same "blocked" message could repeat | Each display category is a service (Materials Exchange, Focused Decoding...) with its own Ready / Open / Blocked status and missing requirements. One message per service and currency, duplicates removed, "Not enough currency" dropped when the exact shortfall is shown |
| Engrams waiting in your inventory not looked at | Rahool never lit for engrams | Engrams in the character's Engrams bucket light Rahool, labelled **inferred** (it's your inventory, not a vendor field) |
| Filters overlapped silently ("Available" counted vendors that were also blocked) | 18 available + 1 blocked + 1 attention didn't add up | State filters are now one per vendor and add up to All. "By reason" filters (Rewards ready, Currency exchanges) overlap on purpose and are labelled that way |
| Rahool's detail listed every currency his stock uses, held or not | Dozens of zero balance cosmetic tokens | The strip only shows currencies you hold. A zero shows only inside the line that explains a shortfall. Everything else moved to "Details from Bungie". A service blocked only by three or more different currencies you hold none of (a token per ornament) is one quiet "Not for you yet" line and its stock is folded; one or two missing currencies (an Exotic Cipher) are named as the requirement |
| Pin `title` tooltip | The browser tooltip covered the open detail panel | Removed; hover opens the panel itself, screen readers get the same text from `aria-label` |

What this doesn't prove: whether the game lights a pin for each of these signals. Rahool amber may be right (you hold a currency for a blocked service) or wrong. That's what calibration settles.

## Corrective pass, Nov 28 (branch `fix/tower-map-accuracy`, after #52 deployed at e0f00cf)

Deployed assets were checked first: `tower.html`, `towerintel.js` and `assets/tower-map.webp` on GitHub Pages at `?v=e0f00cf0` are byte for byte the repo files (JS differs only in CRLF line endings). Caching was not the cause.

| Owner report | Root cause found | Fix |
|---|---|---|
| The glow ring is static | The page `<style>` opens `:root{` on its first rule and never closes it (since the Tower page was added in #44). Chrome's CSS nesting reads every following rule as nested in `:root`. Normal rules still match, but `@keyframes` can't be nested, so `twspin`, `twpulse` and `twring` were dropped. The pins named animations that didn't exist, so nothing moved. The old test only checked that `animation-name` wasn't `none`, which passed. A second, separate cause: with the system's reduce motion setting on (Windows: Settings → Accessibility → Visual effects → Animation effects off), the page turned every glow off with no explanation | The `:root` block is now closed and every page rule carries an explicit `:root ` prefix, the same specificity nesting gave it, so theme.css still loses where it did. A computed style diff of every element in nine page states (desktop, wide, tablet, mobile, panels open, admin view, zoomed, signed out) found 0 changes against the old nested stylesheet; closing it without the prefix changed 1,600 to 5,000 properties per state. The keyframes now exist. New Director style glow: steady icon, a radial halo that breathes, short outward rays and a ripple, one 2.2 s cycle, opacity and transform only. Glow animation setting (Auto / On / Off, `towerMotion`); Auto follows the system and the page says when it is holding the glows still. The test now samples frames: opacity and transform must change |
| Map went stale while looking at a vendor | Auto refresh skipped whenever a vendor panel was open (hover opens one and it stays). After 10 minutes the map turned stale: dashed and still | Refresh also runs with a panel open. The panel is only redrawn when that vendor's data changed |
| IX icon in the lower Courtyard instead of the Bazaar | The icon is Xûr: the site draws Bungie's map glyph for his hash 2190858386, and the same IX glyph is in the Bazaar in game. His registry spot (48.08, 70.96) was matched by a glow, not by his icon | Moved onto his in-game icon (25.94, 34.02), see Calibration below |
| Leftover game marks on the map | An olive fleck on the curved structure east of the Courtyard stairs | `tools/towermap/residual.py` repaints the fleck only. (A first pass removed the whole curve; the in-game map shows it is real architecture, so it was put back.) |
| Possible duplicate pins | An unregistered screen with its own map icon (for example Xûr's Strange Gear Offers) became a second pin on the left edge | It now folds into the vendor its name points at (`folded` in the diagnostics) |

Amber is the page's own "blocked" note, not a glow the game shows. It pulses softer and slower than green and cyan, has no rays, keeps the ⚠ badge, and the legend says "not a game glow". Neutral, away, unknown and stale never move.

### Calibration against the owner's screenshots (Nov 28)

References: `In-Game-Tower.png` (Director, 2000 x 933, zoomed and cropped; authoritative) and `Website-Tower-PR52.png` (production before this branch). Not committed (owner screenshots).

1. **Identity first.** Each site pin shows Bungie's own `mapIcon` for that vendor's hash; the same glyph art appears in game. Matched: IX = Xûr, eagle = Saint-14, cube = Rahool, bullet = Banshee-44, swords = Shaxx, EU = Tess, Vanguard glyph = Zavala, mountain = Ikora, and from the site's activity list: box = Monument to Lost Lights, ⋈K = Monument to Seasons Past, crown = Quest Archive.
2. **Transform from verified vendors.** Rahool, Banshee, Tess, Shaxx and Zavala (measured on the original full screenshot) give game px = (-336.04 + 23.398 x%, -325.14 + 13.084 y%), aspect 1.788 (16:9), every residual under 1.1 px.
3. **Checked against architecture.** The map image warped by that transform was compared with the game screenshot's wall edges; no shift (±12 px) or scale (±1.5%) lines them up better.
4. **New spots** (map percent): Xûr 25.94, 34.02 (Bazaar); Saint-14 91.76, 45.33 (Hangar; the old 84.25, 54.22 was off); Ikora 19.41, 54.89 (her mountain icon, was a guess, unchanged within 0.07); Monument to Lost Lights 48.12, 69.41; Monument to Seasons Past 48.12, 64.29; Quest Archive 56.93, 55.57 (these three used to sit on the left edge); landing zone 52.36, 48.77 (the fast travel icon; the earlier 47.08, 46.67 was a different mark); area labels moved to where the game prints them. Unchanged and confirmed: Rahool, Banshee, Tess, Shaxx, Zavala.
5. **Left for manual calibration (`guess`):** Ada-1 (her arch glyph is not in the screenshot, and her guessed spot is on a different, four circle icon), Suraya Hawthorne (off the left of the crop), Amanda Holliday (her guessed spot is empty floor). Off map edge vendors (Saladin, Drifter, Eva) stay on the edge; the game also clamps Drifter's S to the left edge.
6. **In-game icons not identified** (no matching site pin): diamond west of the stairs, eye shield south of the stairs, four circle cross and tree east of the stairs, a clover and a Bazaar glyph clamped to the left edge, the large hexagon in the Hangar (an activity, not a vendor), the Destiny emblem shield at the top of the stairs. None were added.
7. **Zavala green, Rahool neutral in game** (site: Zavala nothing to do, Rahool amber). Still open: no documented field explains Zavala's glow, and Rahool's amber is the app's own blocked note. Needs a same character, same moment calibration report.

Regression: `tests/tower_tests.js` keeps the in-game icon pixels as a fixture and checks every identified vendor lands within 0.15 % of its pin.

Map landmarks: `TI.ZONES` (Bazaar, Courtyard, Hangar areas in map percent, measured on the map image) and `TI.LANDMARKS`. The only landmark drawn is the Courtyard landing zone (fast travel), at its in-game icon. Other landing zones aren't drawn because no reference shows them.

Zavala green in game, neutral on the site, and Rahool the other way round: these can't be settled from code. Screenshots from different times can show different states. The engine reads every documented signal; a rank at its cap is now listed in the diagnostics as a possible in-game reason (Bungie has no reset field), never as a glow. The calibration report (same character, same moment) is the way to find the missing signal.

### State priority (documented and tested)

`away` > `action` > `block` > `new` > `unknown` > `idle`. A vendor with one ready service and one blocked service is `action`, and the blocked service is still listed. Indicators: action = green, block = amber, new = cyan, idle = no glow, unknown = gray dashed ring, stale (last good read, refresh failing or over 10 minutes old) = every lit pin turns gray dashed with the glow muted.

## What Bungie's API exposes

There is **no field that says a map pin is glowing**. The page rebuilds it from these signals. "Verified" means the field is in Bungie's published API docs; how the game turns it into a glow is not documented.

| Signal | Used as | Confidence |
|---|---|---|
| `progression.rewardItemStates`: Earned + ClaimAllowed, not Claimed, not Invisible | Action: rank reward ready | Documented flags |
| Same, without ClaimAllowed | Blocked | Documented flags |
| Sale `augments` Free (131072), not Owned (128) | Action: free item | Documented flags |
| Sale `augments` RewardAvailable (2) | Action (Bungie marks it deprecated, still read) | Documented flags |
| Sale `augments` NexusAttention (512) | Inferred notification (was Action) | Flag documented, effect on the map is a guess |
| Exchange you can afford that costs a non common currency | App advisory since Task 03B (was Action) | From sale costs and balances |
| Any of the above with a non zero `saleStatus`, a `failureIndexes` entry, an unset `unlockStatuses` entry, or a cost you're short on | Blocked, with the vendor's own failure text | Documented fields |
| Items in the character's Engrams bucket (375726501) | Inferred notification on Master Rahool (was Action) | **Inferred**: inventory, not a vendor field |
| No stock list for this vendor in the answer | Unknown, never "nothing to do" | Absence of data |
| Sale `augments` New (8) | New stock | Documented flag |
| Featured, Ending, OnSale, Owned, DailyOffer, Locked, unknown bits | Shown in diagnostics only | |
| `enabled === false` | Vendor away | Documented field |

Xûr: Bungie lists his shop all week, so the page uses the published Fri 17:00 to Tue 17:00 UTC window, and live `enabled: false` overrides it. `nextRefreshDate` is his stock refresh time, not when he leaves. He only glows when he has something for you, never just for being there.

## States

Since Task 03B: `action` = confirmed notification (✦, green pulse), `new` = inferred notification (★, cyan pulse), `block` = app advisory (ⓘ badge, no glow, no pulse), `idle` = no notification signal (no glow), `away` (dimmed), `unknown` (dashed ring, "?": Bungie didn't send the vendor or sales component), plus a stale flag when the last good read is over 10 minutes old or refreshes are failing. Each state has a symbol as well as a colour. The colours are the app's choice, not a claim about the game's. "No actionable rewards detected" is only shown when the data is complete; otherwise the page says "Vendor status unavailable".

## Architecture

- `towerintel.js` (new, shared, no DOM): bit decoders, vendor registry (stable hashes, name fallback, role, default map spot), currency balances (vendor currency lookup first, then profile currencies, then profile plus character inventory, vault excluded, one source per item), common currency detection, `analyzeVendor`, sub screen grouping, `xurStatus`, `buildTower`, sanitized `diagnostics`, `calibrate`. Loaded after `shell.js` on the Tower page; tested in node.
- `tower.html`: reads Bungie (profile, then `GetVendors` with `400,401,402,600`), hands the answer to the engine, draws the result.
- `core.js`: `INTEL_REPO`, `intelGet`, `applyIntel`, `loadIntel` moved here from index.html, so the Tower shows curator picks on vendor weapons from the published roll intelligence. No second scoring engine.

## Page

- **Character**: `#twChar` (Auto = most recently played, a single character, or Compare all). Kept separate from the header Pull-to. Bungie doesn't say which character you're playing right now, and the page says so. Switching starts a new read, and a slower answer for the previous character is dropped (sequence check). Compare all reads every character and shows per character badges on each vendor row.
- **Map**: layered, 16:9 (`MAP_W` 2400 x `MAP_H` 1350). Bottom layer `assets/tower-map.webp`, cleaned from your in-game Tower map screenshot (menu text, player markers, notifications and the game's own vendor icons removed by `tools/towermap/clean.py`). Above it `assets/tower-lines.svg` (the traced linework, `tools/towermap/lines.py`), a labels SVG, then the pins as HTML, each a separate layer driven only by live Bungie data. Pin positions were measured from the same screenshot (`VENDORS[].pos`, `at` = `icon`, `glow`, `guess` for Ada, Ikora, Hawthorne and Amanda, `edge` for vendors off the map such as Saladin, Drifter and Eva). Zoom (`#twZoomIn`, `#twZoomOut`, ctrl + wheel, up to 4x), drag to pan, `#twZoomReset` fits the map, `#twFull` full screen (Esc leaves). A broken vendor icon falls back to the vendor's initials. Registry vendors Bungie didn't send today are shown dimmed as Not here, so every Tower vendor has a pin. Pins are updated in place, so a refresh doesn't restart their animation; under reduced motion the glow is static.
- **Vendor activity** (`#twSide`): every Tower vendor sorted by state, the first reasons, the relevant currency balance, and filter chips (All, Requires attention, Rewards ready, Currency exchanges, New stock, Blocked, Available, Unknown or stale), saved in `towerFilter`. Selecting a row highlights the pin and opens the detail panel. Under 1180 px it sits below the map.
- **Detail** (`#twPanel`): role, location, availability, rank and progress bar, the vendor currencies you hold (with where the number came from), each reason with its Bungie signal and whether it's account wide, folded sub screens, stock grouped by screen, can get / can't get and why, the community PvE and PvP pick for each weapon and whether this roll has it (or "engine estimate", or "awaiting research"), and the roll popup.
- **Refresh**: on open, on character switch, every 60 s while visible and idle, when the tab comes back, and with ↻. Failures keep the last good data, mark it stale and back off (1, 2, 4... up to 15 minutes). The manifest cache is separate and only reloads on a new manifest version.
- **Administration** (`tower.html#admin`, players never see it): opened from Settings → Developer diagnostics (turn on Show developer diagnostics) or the Admin view link that then appears next to the Tower title. It sits under the map on the same page, so calibration happens while looking at the map. Leaving it (`Back to player view`) stops Move pins and calibration. It is a view, not a security boundary: everything in it works only on the signed-in player's own data.
- **Tower Configuration** (`#twOpts`): Move pins, Reset pins, Use my map screenshot (IndexedDB `towerMap`), Remove screenshot. Saved positions live in `towerPos`.
- **Vendor Diagnostics** (`#twDiag`): per vendor hash, how it was identified, enabled and can-purchase, every item's raw and decoded augments and sale status, costs with balances, rank reward states raw and decoded, detected and ignored signals, missing components, Xûr's source, grouping decisions with confidence, and unmapped sub screens. **Copy diagnostics** gives a sanitized JSON (game hashes and counts only: no tokens, keys, account or character ids, names).
- **Calibration mode**: mark each pin as glowing, not glowing or not sure in game. The page compares that with its own decision, lists likely reasons for each mismatch, and **Copy mismatch report** includes sanitized data for those vendors to turn into test cases. It never changes the rules.

New localStorage keys: `towerChar`, `towerFilter`, `towerSummary` (vendor names and first reason only, for Home).

## Calibration (Settings → Developer diagnostics → Show developer diagnostics, then Tower → Admin view)

Vendor Diagnostics → **Calibration mode** shows one row per vendor Bungie sent: the in game indicator you pick (Green, Amber, Cyan, No glow, Not sure), what the page decided, what the page actually drew (read back from the pin's computed style), why it decided that with each Bungie signal, missing requirements, and confidence. A row is a **classification** mismatch when the page chose the wrong state and a **rendering** mismatch when the state is right but the pin is drawn wrong. **Copy mismatch report** gives sanitized JSON (`d2rc-tower-calibration` v2): per vendor rows, held vendor currencies as game hash and count, the raw and decoded flags for mismatched vendors, unmapped sub screens. No tokens, keys, account or character ids, or names.

## How to check it in game

1. Open the Tower page signed in, with the in-game Director open on the Tower map, on the same character (Auto = last played).
2. Open `tower.html#admin`, then Vendor Diagnostics → Calibration mode → pick the indicator for every vendor, including the ones with no glow.
3. Copy the mismatch report and paste it to Claude Code. It holds game hashes and flags only.

Xûr is only there until Tuesday 17:00 UTC (9 AM Pacific).

## Tests

- `tests/tower_tests.js` (node, 40 checks, synthetic fixtures): bitmask decoding including unknown bits; rank reward states (ClaimAllowed, claimed, invisible); Zavala engram plus Glimmer exchange; Xûr coins, schedule edges, live disabled, idle when present with nothing to do; the Iron Cipher regression; grouping by reputation track, keyword and unique currency, and ambiguous words left unmapped; Free, NexusAttention, New and presentation flags; blocked reward failure text; common currencies; short Glimmer; balances without double counting and vault excluded; vendor currency lookup preferred; missing components; the same exchange on two screens; sanitized export; calibration.
- `tests/e2e_tower.py` (page): every state from the mocked answer, Iron Ciphers not on Shaxx, activity filters, detail panel with rank and signals, roll popup, pins not rebuilt on refresh, export with no ids or token, unmapped list, calibration, a character switch with a slow stale answer, Compare all badges, Bungie down keeps the last good data marked stale, Move pins, zoom, mobile layout, reduced motion.

## Limits

- The glow is rebuilt from documented fields; the game may also use things the API doesn't expose (quest steps, bounties, some event screens). Calibration reports are how to find those.
- Vendor hashes in the registry are Bungie's long standing ones; a vendor with a new hash is still found by name, and the diagnostics say "name".
- The fixtures are hand built in Bungie's response shape, not recorded live data.
- Bungie API limits that stay: there is no "pin glows" field; the game's "seen" state for new items is per player and only partly reflected in the New flag; bounties, quest steps and seasonal screens may light a pin without any vendor field saying so; whether Bungie omits a vendor's stock list because it's empty or because it wasn't sent can't be told apart, so the page says Unknown; an exchange glow and the engram glow are inferences until calibration confirms them.
- Validation so far is fixture only (tests/tower_tests.js 65 checks, tests/e2e_tower.py, tests/e2e_tower_states.py). Nothing has been checked against a live authenticated account by me.
- Map art permission: the map layers are derived from the owner's own in-game screenshot of Destiny 2. Bungie's Intellectual Property and Trademarks guidelines (help.bungie.net article 360049201911) tolerate non-commercial fan content, count asking for donations as commercial, and say the guidelines are not a grant of permission. D2 Roll Check is free, takes no donations and says it is not affiliated with Bungie, so it sits inside that policy, but it is tolerance, not a license. Recheck before adding donations, paid features or a commercial host. If Bungie objects, swap `assets/tower-map.webp` for a hand drawn recreation; pins and glows don't depend on it.
- Positions marked `guess` or `edge` have not been checked against the game. Use Calibration and Move pins, then copy the coordinates into `VENDORS`.
