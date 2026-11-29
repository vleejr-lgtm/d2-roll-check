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
| Any of the above with a non zero `saleStatus` | Blocked, with the vendor's own failure text | Documented flags |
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

## How to check it in game

1. Open the Tower page signed in, with the in-game Director open on the Tower map.
2. Open `tower.html#admin`, then Vendor Diagnostics → Calibration mode → mark Zavala, Xûr, Shaxx and the others.
3. Copy the mismatch report and paste it to Claude Code. It holds game hashes and flags only.

Xûr is only there until Tuesday 17:00 UTC (9 AM Pacific).

## Tests

- `tests/tower_tests.js` (node, 40 checks, synthetic fixtures): bitmask decoding including unknown bits; rank reward states (ClaimAllowed, claimed, invisible); Zavala engram plus Glimmer exchange; Xûr coins, schedule edges, live disabled, idle when present with nothing to do; the Iron Cipher regression; grouping by reputation track, keyword and unique currency, and ambiguous words left unmapped; Free, NexusAttention, New and presentation flags; blocked reward failure text; common currencies; short Glimmer; balances without double counting and vault excluded; vendor currency lookup preferred; missing components; the same exchange on two screens; sanitized export; calibration.
- `tests/e2e_tower.py` (page): every state from the mocked answer, Iron Ciphers not on Shaxx, activity filters, detail panel with rank and signals, roll popup, pins not rebuilt on refresh, export with no ids or token, unmapped list, calibration, a character switch with a slow stale answer, Compare all badges, Bungie down keeps the last good data marked stale, Move pins, zoom, mobile layout, reduced motion.

## Limits

- The glow is rebuilt from documented fields; the game may also use things the API doesn't expose (quest steps, bounties, some event screens). Calibration reports are how to find those.
- Vendor hashes in the registry are Bungie's long standing ones; a vendor with a new hash is still found by name, and the diagnostics say "name".
- The fixtures are hand built in Bungie's response shape, not recorded live data.
- Map art permission: the map layers are derived from the owner's own in-game screenshot of Destiny 2. Bungie's Intellectual Property and Trademarks guidelines (help.bungie.net article 360049201911) tolerate non-commercial fan content, count asking for donations as commercial, and say the guidelines are not a grant of permission. D2 Roll Check is free, takes no donations and says it is not affiliated with Bungie, so it sits inside that policy, but it is tolerance, not a license. Recheck before adding donations, paid features or a commercial host. If Bungie objects, swap `assets/tower-map.webp` for a hand drawn recreation; pins and glows don't depend on it.
- Positions marked `guess` or `edge` have not been checked against the game. Use Calibration and Move pins, then copy the coordinates into `VENDORS`.
