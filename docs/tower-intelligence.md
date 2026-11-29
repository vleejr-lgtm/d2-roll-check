# Tower 2.0: vendor intelligence

Branch `feature/tower-intelligence-v2`. Not merged.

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
| Sale `augments` NexusAttention (512) | Action, labelled "meaning inferred" | Flag documented, effect on the map is a guess |
| Exchange you can afford that costs a non common currency | Action | From sale costs and balances |
| Any of the above with a non zero `saleStatus`, a `failureIndexes` entry, an unset `unlockStatuses` entry, or a cost you're short on | Blocked, with the vendor's own failure text | Documented fields |
| Items in the character's Engrams bucket (375726501) | Action on Master Rahool | **Inferred**: inventory, not a vendor field |
| No stock list for this vendor in the answer | Unknown, never "nothing to do" | Absence of data |
| Sale `augments` New (8) | New stock | Documented flag |
| Featured, Ending, OnSale, Owned, DailyOffer, Locked, unknown bits | Shown in diagnostics only | |
| `enabled === false` | Vendor away | Documented field |

Xûr: Bungie lists his shop all week, so the page uses the published Fri 17:00 to Tue 17:00 UTC window, and live `enabled: false` overrides it. `nextRefreshDate` is his stock refresh time, not when he leaves. He only glows when he has something for you, never just for being there.

## States

`action` (✦, green), `block` (⚠, amber), `new` (★, cyan), `idle` (no glow), `away` (dimmed), `unknown` (dashed ring, "?": Bungie didn't send the vendor or sales component), plus a stale flag when the last good read is over 10 minutes old or refreshes are failing. Each state has a symbol as well as a colour. The colours are the app's choice, not a claim about the game's. "No actionable rewards detected" is only shown when the data is complete; otherwise the page says "Vendor status unavailable".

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
- **Administration** (`tower.html#admin`, players never see it): opened from Settings → Administration (turn on Show developer tools) or the Admin view link that then appears next to the Tower title. It sits under the map on the same page, so calibration happens while looking at the map. Leaving it (`Back to player view`) stops Move pins and calibration. It is a view, not a security boundary: everything in it works only on the signed-in player's own data.
- **Tower Configuration** (`#twOpts`): Move pins, Reset pins, Use my map screenshot (IndexedDB `towerMap`), Remove screenshot. Saved positions live in `towerPos`.
- **Vendor Diagnostics** (`#twDiag`): per vendor hash, how it was identified, enabled and can-purchase, every item's raw and decoded augments and sale status, costs with balances, rank reward states raw and decoded, detected and ignored signals, missing components, Xûr's source, grouping decisions with confidence, and unmapped sub screens. **Copy diagnostics** gives a sanitized JSON (game hashes and counts only: no tokens, keys, account or character ids, names).
- **Calibration mode**: mark each pin as glowing, not glowing or not sure in game. The page compares that with its own decision, lists likely reasons for each mismatch, and **Copy mismatch report** includes sanitized data for those vendors to turn into test cases. It never changes the rules.

New localStorage keys: `towerChar`, `towerFilter`, `towerSummary` (vendor names and first reason only, for Home).

## Calibration (Settings → Administration → Show developer tools, then Tower → Admin view)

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
