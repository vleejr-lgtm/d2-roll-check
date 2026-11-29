# Task 02D benchmark: legacy engine vs unified evaluation

Generated 2026-11-29 from the live public lists (Community / voltron, Aegis Endgame PvE, Monument PvE and PvP). eval-1.0.0, weights-2026.11.1, engine 2.0.0. Parsing the four lists: 1152 ms.
**73 weapons** across 18 weapon types, 292 synthetic copies (curated top roll, one trait swapped off the list, curated roll owned but not selected, both traits off the list). Named weapons found: Rose, Matador 64 (PvP first-choice roll), The Messenger (PvE first choice roll), Igneous Hammer (PvE first-choice roll), Mint Retrograde, Come to Pass, Steelfeather Repeater, Main Ingredient, Nox Perennial V (PvE first-choice roll), Liturgy, Gnawing Hunger, Fatebringer, Austringer, Funnelweb (god-pve), Fixed Odds (god-pve), Apex Predator (PvE first-choice roll), Hung Jury SR4 (PvP backup roll), Edge Transit (PvE first-choice roll), Cataclysmic, Ignition Code (god-pve), Rufus's Fury, Chroma Rush.
Not in the current lists by name (or exotic with fixed perks, not scored as a roll): Gjallarhorn, Calus Mini-Tool, Ikelos SMG v1.0.3, Sunshot.
Perk names come from the lists' comments (no API key), so mechanics and stats are partly unavailable here; in the app every perk is named from the manifest. Copies are synthetic, not a real inventory.

## Results

| Copy | n | Legacy god | Unified GOD | Unified KEEP | CLOSE | REVIEW | TRASH | Cleanup candidates |
|---|---|---|---|---|---|---|---|---|
| curated | 73 | 100% | 99% | 0% | 1% | 0% | 0% | 0% |
| swap | 73 | 1% | 0% | 4% | 96% | 0% | 0% | 0% |
| alt | 73 | 100% | 99% | 0% | 1% | 0% | 0% | 0% |
| off | 73 | 0% | 0% | 0% | 0% | 51% | 49% | 0% |

## Findings

- False positive god rolls (an off-list or one-trait copy rated GOD): **0**.
- False negative god rolls (the most backed curated roll rated below KEEP): **1** (Brigand's Law close).
- Curated roll not rated GOD (disagrees with the curators): **1** of 73: Brigand's Law close (4 backing). KEEP here means one of several curators picks it.
- Incorrect Trash (a curated, one-trait or owned-curated copy rated TRASH): **0**.
- Incorrect cleanup candidates (a non off-list copy, or any only copy): **0**.
- Curated rolls with no activity at 70+ (missing activity recommendation): **24** (Igneous Hammer (PvE first-choice roll), Liturgy, Hung Jury SR4 (PvP backup roll), Wolftone Draw, Deliverance).
- Invalid perk combinations: not measurable here (no perk pools without the manifest). In the app the detail view validates against the real pool and drops impossible picks (`validate`).
- Legacy vs unified disagree on 78 of 292 copies:

| Legacy → unified | Copies | Copy kinds |
|---|---|---|
| close → review | 37 | off 37 |
| close → trash | 35 | off 35 |
| close → keep | 3 | swap 3 |
| god → close | 3 | swap 1, curated 1, alt 1 |

Off-list copies: no cleanup candidates in this data because confidence is lowered when mechanics and stats are unavailable (bench limitation); the app has both, so expect some there. That is the conservative direction: Trash stays a manual review.

## Speed (1500 owned copies)

- Evaluate 1500 copies: 418 ms (0.28 ms each); again from the cache: 3 ms.
- Facet counts over 1500 records (every chip): 4 ms. Search "trash t5" plus a combined filter: 8 ms (0 and 920 results).
- Total counted: 1500 of 1500.

## All copies

| Weapon | Type | Copy | Legacy | Unified | Best for | Best score | PvE | PvP | Conf | Backing |
|---|---|---|---|---|---|---|---|---|---|---|
| Rose | undefined | curated | god | god (selected) | PvE | 79 | A | C | low | 1 |
| Rose | undefined | swap | close | close | Trials 3v3 | 60 | D | B | none | 0 |
| Rose | undefined | alt | god | god (achievable) | PvE | 79 | A | B | low | 1 |
| Rose | undefined | off | close | review | PvP | 64 | F | B | low | 0 |
| Matador 64 (PvP first-choice roll) | undefined | curated | god | god (selected) | PvP | 83 | D | A | high | 4 |
| Matador 64 (PvP first-choice roll) | undefined | swap | close | close | Trials 3v3 | 48 | D | C | medium | 0 |
| Matador 64 (PvP first-choice roll) | undefined | alt | god | god (achievable) | PvP | 83 | D | A | high | 4 |
| Matador 64 (PvP first-choice roll) | undefined | off | close | trash | Grandmaster | 40 | D | D | low | 0 |
| The Messenger (PvE first choice roll) | undefined | curated | god | god (selected) | Control 6v6 | 73 | B | B | high | 3 |
| The Messenger (PvE first choice roll) | undefined | swap | close | close | Control 6v6 | 46 | D | C | high | 0 |
| The Messenger (PvE first choice roll) | undefined | alt | god | god (achievable) | Control 6v6 | 73 | B | B | high | 3 |
| The Messenger (PvE first choice roll) | undefined | off | close | review | Grandmaster | 55 | C | D | low | 0 |
| Igneous Hammer (PvE first-choice roll) | undefined | curated | god | god (selected) | PvE | 62 | B | F | medium | 2 |
| Igneous Hammer (PvE first-choice roll) | undefined | swap | close | close | PvE | 27 | F | F | medium | 0 |
| Igneous Hammer (PvE first-choice roll) | undefined | alt | god | god (achievable) | PvE | 62 | B | F | medium | 2 |
| Igneous Hammer (PvE first-choice roll) | undefined | off | close | trash | PvE | 13 | F | F | low | 0 |
| Mint Retrograde | undefined | curated | god | god (selected) | Boss DPS | 89 | S | – | low | 1 |
| Mint Retrograde | undefined | swap | close | close | Boss DPS | 71 | B | – | low | 0 |
| Mint Retrograde | undefined | alt | god | god (achievable) | Boss DPS | 89 | S | – | low | 1 |
| Mint Retrograde | undefined | off | close | review | Add clear | 62 | B | – | low | 0 |
| Come to Pass | Auto Rifle | curated | god | god (selected) | PvE | 80 | A | D | high | 4 |
| Come to Pass | Auto Rifle | swap | close | close | PvE | 37 | D | F | medium | 0 |
| Come to Pass | Auto Rifle | alt | god | god (achievable) | PvE | 80 | A | D | high | 4 |
| Come to Pass | Auto Rifle | off | close | trash | PvE | 22 | F | F | low | 0 |
| Steelfeather Repeater | Auto Rifle | curated | god | god (selected) | PvE | 100 | S | – | low | 1 |
| Steelfeather Repeater | Auto Rifle | swap | close | close | Grandmaster | 67 | B | – | none | 1 |
| Steelfeather Repeater | Auto Rifle | alt | god | god (achievable) | PvE | 100 | S | – | low | 1 |
| Steelfeather Repeater | Auto Rifle | off | close | review | Boss DPS | 66 | B | – | none | 0 |
| Main Ingredient | undefined | curated | god | god (selected) | PvE | 79 | A | F | low | 1 |
| Main Ingredient | undefined | swap | close | close | Boss DPS | 64 | B | F | none | 0 |
| Main Ingredient | undefined | alt | god | god (achievable) | PvE | 79 | A | F | low | 1 |
| Main Ingredient | undefined | off | close | review | PvE | 13 | F | F | none | 0 |
| Nox Perennial V (PvE first-choice roll) | Fusion Rifle | curated | god | god (selected) | Boss DPS | 78 | A | F | medium | 3 |
| Nox Perennial V (PvE first-choice roll) | Fusion Rifle | swap | close | close | Boss DPS | 75 | A | F | none | 1 |
| Nox Perennial V (PvE first-choice roll) | Fusion Rifle | alt | god | god (achievable) | Boss DPS | 78 | A | F | medium | 3 |
| Nox Perennial V (PvE first-choice roll) | Fusion Rifle | off | close | trash | Add clear | 33 | D | F | low | 0 |
| Liturgy | Grenade Launcher | curated | god | god (selected) | Add clear | 60 | C | B | medium | 3 |
| Liturgy | Grenade Launcher | swap | close | close | Control 6v6 | 34 | D | D | low | 0 |
| Liturgy | Grenade Launcher | alt | god | god (achievable) | PvE | 60 | C | B | high | 3 |
| Liturgy | Grenade Launcher | off | close | review | PvE | 54 | C | D | high | 0 |
| Gnawing Hunger | undefined | curated | god | god (selected) | Add clear | 95 | S | B | medium | 3 |
| Gnawing Hunger | undefined | swap | close | close | Add clear | 77 | A | C | medium | 0 |
| Gnawing Hunger | undefined | alt | god | god (achievable) | Add clear | 95 | S | B | medium | 3 |
| Gnawing Hunger | undefined | off | close | review | PvP | 48 | F | C | medium | 0 |
| Fatebringer | undefined | curated | god | god (selected) | PvE | 73 | B | B | high | 6 |
| Fatebringer | undefined | swap | close | close | PvE | 77 | A | B | high | 0 |
| Fatebringer | undefined | alt | god | god (achievable) | PvE | 73 | B | B | high | 6 |
| Fatebringer | undefined | off | close | trash | Add clear | 37 | D | D | medium | 0 |
| Austringer | Hand Cannon | curated | god | god (selected) | Add clear | 74 | B | D | medium | 3 |
| Austringer | Hand Cannon | swap | close | close | PvE | 37 | D | F | low | 1 |
| Austringer | Hand Cannon | alt | god | god (achievable) | Add clear | 74 | B | D | medium | 3 |
| Austringer | Hand Cannon | off | close | trash | Control 6v6 | 30 | F | D | medium | 0 |
| Funnelweb (god-pve) | Submachine Gun | curated | god | god (selected) | Add clear | 92 | S | D | medium | 6 |
| Funnelweb (god-pve) | Submachine Gun | swap | close | close | Add clear | 75 | A | D | none | 1 |
| Funnelweb (god-pve) | Submachine Gun | alt | god | god (achievable) | Add clear | 92 | S | D | medium | 6 |
| Funnelweb (god-pve) | Submachine Gun | off | close | trash | PvE | 18 | F | F | low | 0 |
| Fixed Odds (god-pve) | Machine Gun | curated | god | god (selected) | Add clear | 71 | B | F | medium | 6 |
| Fixed Odds (god-pve) | Machine Gun | swap | close | close | PvE | 55 | C | F | low | 1 |
| Fixed Odds (god-pve) | Machine Gun | alt | god | god (achievable) | Add clear | 71 | B | F | medium | 6 |
| Fixed Odds (god-pve) | Machine Gun | off | close | trash | Add clear | 37 | D | F | low | 0 |
| Apex Predator (PvE first-choice roll) | undefined | curated | god | god (selected) | Boss DPS | 78 | A | F | medium | 3 |
| Apex Predator (PvE first-choice roll) | undefined | swap | close | close | Add clear | 34 | D | F | medium | 0 |
| Apex Predator (PvE first-choice roll) | undefined | alt | god | god (achievable) | Boss DPS | 78 | A | F | medium | 3 |
| Apex Predator (PvE first-choice roll) | undefined | off | close | trash | Add clear | 27 | F | F | low | 0 |
| Hung Jury SR4 (PvP backup roll) | undefined | curated | god | god (selected) | Add clear | 61 | B | C | medium | 5 |
| Hung Jury SR4 (PvP backup roll) | undefined | swap | close | close | Dueling | 50 | C | C | medium | 0 |
| Hung Jury SR4 (PvP backup roll) | undefined | alt | god | god (achievable) | Add clear | 61 | B | C | medium | 5 |
| Hung Jury SR4 (PvP backup roll) | undefined | off | close | trash | PvE | 13 | F | F | medium | 0 |
| Edge Transit (PvE first-choice roll) | undefined | curated | god | god (selected) | PvE | 74 | B | D | medium | 2 |
| Edge Transit (PvE first-choice roll) | undefined | swap | close | close | Add clear | 53 | C | D | low | 0 |
| Edge Transit (PvE first-choice roll) | undefined | alt | god | god (achievable) | PvE | 74 | B | D | medium | 2 |
| Edge Transit (PvE first-choice roll) | undefined | off | close | review | Add clear | 31 | D | F | low | 0 |
| Cataclysmic | Linear Fusion Rifle | curated | god | god (selected) | PvE | 82 | A | C | high | 4 |
| Cataclysmic | Linear Fusion Rifle | swap | close | close | Boss DPS | 67 | B | D | low | 0 |
| Cataclysmic | Linear Fusion Rifle | alt | god | god (achievable) | PvE | 82 | A | C | high | 4 |
| Cataclysmic | Linear Fusion Rifle | off | close | trash | PvP | 41 | D | D | medium | 0 |
| Ignition Code (god-pve) | Grenade Launcher | curated | god | god (selected) | Control 6v6 | 77 | B | A | high | 4 |
| Ignition Code (god-pve) | Grenade Launcher | swap | close | close | PvP | 57 | C | C | high | 0 |
| Ignition Code (god-pve) | Grenade Launcher | alt | god | god (achievable) | Control 6v6 | 77 | B | A | high | 4 |
| Ignition Code (god-pve) | Grenade Launcher | off | close | trash | PvE | 5 | F | F | high | 0 |
| Rufus's Fury | Auto Rifle | curated | god | god (selected) | Boss DPS | 89 | S | F | medium | 4 |
| Rufus's Fury | Auto Rifle | swap | close | close | Grandmaster | 66 | B | F | low | 0 |
| Rufus's Fury | Auto Rifle | alt | god | god (achievable) | Boss DPS | 89 | S | F | medium | 4 |
| Rufus's Fury | Auto Rifle | off | close | trash | PvE | 18 | F | F | medium | 0 |
| Chroma Rush | undefined | curated | god | god (selected) | Add clear | 95 | S | B | medium | 6 |
| Chroma Rush | undefined | swap | close | close | Add clear | 77 | A | C | medium | 0 |
| Chroma Rush | undefined | alt | god | god (achievable) | Add clear | 95 | S | B | medium | 6 |
| Chroma Rush | undefined | off | close | trash | PvE | 13 | F | F | medium | 0 |
| The Last Breath (PvE first-choice roll) | Auto Rifle | curated | god | god (selected) | Add clear | 92 | S | D | medium | 5 |
| The Last Breath (PvE first-choice roll) | Auto Rifle | swap | close | close | PvE | 72 | B | D | high | 0 |
| The Last Breath (PvE first-choice roll) | Auto Rifle | alt | god | god (achievable) | Add clear | 92 | S | D | medium | 5 |
| The Last Breath (PvE first-choice roll) | Auto Rifle | off | close | review | Boss DPS | 66 | B | F | medium | 0 |
| Horror Story (PvE first-choice roll) | Auto Rifle | curated | god | god (selected) | Add clear | 75 | A | F | medium | 4 |
| Horror Story (PvE first-choice roll) | Auto Rifle | swap | close | close | Add clear | 73 | B | D | none | 1 |
| Horror Story (PvE first-choice roll) | Auto Rifle | alt | god | god (achievable) | Add clear | 75 | A | D | medium | 4 |
| Horror Story (PvE first-choice roll) | Auto Rifle | off | close | review | Add clear | 72 | B | D | medium | 0 |
| Ammit AR2 | Auto Rifle | curated | god | god (selected) | Add clear | 74 | B | F | medium | 4 |
| Ammit AR2 | Auto Rifle | swap | close | close | Add clear | 56 | C | F | none | 1 |
| Ammit AR2 | Auto Rifle | alt | god | god (achievable) | PvE | 74 | B | F | high | 4 |
| Ammit AR2 | Auto Rifle | off | close | review | PvE | 74 | B | F | high | 0 |
| Wolftone Draw | Combat Bow | curated | god | god (selected) | Add clear | 50 | C | C | medium | 5 |
| Wolftone Draw | Combat Bow | swap | close | close | PvP | 37 | D | D | medium | 0 |
| Wolftone Draw | Combat Bow | alt | god | god (achievable) | Add clear | 50 | C | C | medium | 5 |
| Wolftone Draw | Combat Bow | off | close | trash | PvE | 18 | F | F | medium | 0 |
| Fel Taradiddle | Combat Bow | curated | god | god (selected) | PvE | 100 | S | S | medium | 5 |
| Fel Taradiddle | Combat Bow | swap | close | close | Control 6v6 | 63 | D | B | low | 0 |
| Fel Taradiddle | Combat Bow | alt | god | god (achievable) | PvE | 100 | S | S | medium | 5 |
| Fel Taradiddle | Combat Bow | off | close | review | PvE | 72 | B | C | high | 0 |
| Accrued Redemption (first-choice PvE) | Combat Bow | curated | god | god (selected) | PvE | 91 | S | B | high | 3 |
| Accrued Redemption (first-choice PvE) | Combat Bow | swap | close | close | Grandmaster | 37 | D | D | low | 0 |
| Accrued Redemption (first-choice PvE) | Combat Bow | alt | god | god (achievable) | PvE | 91 | S | C | high | 3 |
| Accrued Redemption (first-choice PvE) | Combat Bow | off | close | trash | Control 6v6 | 38 | F | D | none | 0 |
| Deliverance | Fusion Rifle | curated | god | god (selected) | PvE | 60 | B | D | high | 4 |
| Deliverance | Fusion Rifle | swap | close | close | Grandmaster | 25 | F | F | low | 0 |
| Deliverance | Fusion Rifle | alt | god | god (achievable) | PvE | 60 | B | C | high | 4 |
| Deliverance | Fusion Rifle | off | close | review | PvE | 45 | C | D | high | 0 |
| Iterative Loop | Fusion Rifle | curated | god | god (selected) | PvE | 59 | C | F | high | 4 |
| Iterative Loop | Fusion Rifle | swap | close | close | Grandmaster | 37 | D | F | none | 0 |
| Iterative Loop | Fusion Rifle | alt | god | god (achievable) | PvE | 72 | B | C | high | 4 |
| Iterative Loop | Fusion Rifle | off | close | review | PvE | 72 | B | C | high | 0 |
| Riptide | Fusion Rifle | curated | god | god (selected) | Grandmaster | 70 | B | F | medium | 2 |
| Riptide | Fusion Rifle | swap | close | close | Boss DPS | 60 | B | F | medium | 0 |
| Riptide | Fusion Rifle | alt | god | god (achievable) | Grandmaster | 70 | B | D | medium | 2 |
| Riptide | Fusion Rifle | off | close | review | Boss DPS | 50 | C | D | medium | 0 |
| Albedo Wing (first-choice PvE) | Glaive | curated | god | god (selected) | PvE | 47 | C | D | medium | 2 |
| Albedo Wing (first-choice PvE) | Glaive | swap | close | close | Add clear | 50 | C | F | medium | 0 |
| Albedo Wing (first-choice PvE) | Glaive | alt | god | god (achievable) | PvE | 52 | C | D | medium | 2 |
| Albedo Wing (first-choice PvE) | Glaive | off | close | review | Add clear | 52 | C | F | medium | 0 |
| The Enigma | Glaive | curated | god | god (selected) | Add clear | 82 | A | D | medium | 4 |
| The Enigma | Glaive | swap | close | close | Control 6v6 | 72 | B | B | medium | 0 |
| The Enigma | Glaive | alt | god | god (achievable) | Add clear | 82 | A | C | medium | 4 |
| The Enigma | Glaive | off | close | review | PvE | 72 | B | C | high | 0 |
| Lubrae's Ruin (PvP first-choice roll) | Glaive | curated | god | god (selected) | PvE | 73 | B | C | medium | 2 |
| Lubrae's Ruin (PvP first-choice roll) | Glaive | swap | close | close | Control 6v6 | 44 | D | D | medium | 0 |
| Lubrae's Ruin (PvP first-choice roll) | Glaive | alt | god | god (achievable) | PvE | 73 | B | C | medium | 2 |
| Lubrae's Ruin (PvP first-choice roll) | Glaive | off | close | trash | Add clear | 43 | D | F | medium | 0 |
| Forbearance (god-pve) | Grenade Launcher | curated | god | god (selected) | Add clear | 96 | S | B | medium | 5 |
| Forbearance (god-pve) | Grenade Launcher | swap | close | close | Control 6v6 | 45 | C | D | medium | 0 |
| Forbearance (god-pve) | Grenade Launcher | alt | god | god (achievable) | Add clear | 96 | S | B | medium | 5 |
| Forbearance (god-pve) | Grenade Launcher | off | close | review | PvE | 51 | C | C | high | 0 |
| Deafening Whisper (god-pve) | Grenade Launcher | curated | god | god (selected) | Add clear | 65 | B | C | medium | 4 |
| Deafening Whisper (god-pve) | Grenade Launcher | swap | close | close | Control 6v6 | 62 | B | D | medium | 0 |
| Deafening Whisper (god-pve) | Grenade Launcher | alt | god | god (achievable) | Add clear | 65 | B | C | medium | 4 |
| Deafening Whisper (god-pve) | Grenade Launcher | off | close | review | Add clear | 62 | B | D | medium | 0 |
| Pardon Our Dust (god-pve) | Grenade Launcher | curated | god | god (selected) | Add clear | 82 | A | C | medium | 6 |
| Pardon Our Dust (god-pve) | Grenade Launcher | swap | close | close | Boss DPS | 75 | A | F | none | 1 |
| Pardon Our Dust (god-pve) | Grenade Launcher | alt | god | god (achievable) | Add clear | 82 | A | C | medium | 6 |
| Pardon Our Dust (god-pve) | Grenade Launcher | off | close | trash | PvE | 41 | D | F | high | 0 |
| Modified B-7 Pistol | Hand Cannon | curated | god | god (selected) | Add clear | 59 | C | D | medium | 2 |
| Modified B-7 Pistol | Hand Cannon | swap | close | close | Add clear | 45 | C | F | medium | 0 |
| Modified B-7 Pistol | Hand Cannon | alt | god | god (achievable) | Add clear | 59 | C | D | medium | 2 |
| Modified B-7 Pistol | Hand Cannon | off | close | trash | PvE | 13 | F | F | medium | 0 |
| Modified B-7 Pistol | Hand Cannon | curated | god | god (selected) | Add clear | 59 | C | D | medium | 2 |
| Modified B-7 Pistol | Hand Cannon | swap | close | close | Add clear | 45 | C | F | medium | 0 |
| Modified B-7 Pistol | Hand Cannon | alt | god | god (achievable) | Add clear | 59 | C | D | medium | 2 |
| Modified B-7 Pistol | Hand Cannon | off | close | trash | PvE | 13 | F | F | medium | 0 |
| Zaouli's Bane | Hand Cannon | curated | god | god (selected) | Add clear | 76 | A | C | medium | 5 |
| Zaouli's Bane | Hand Cannon | swap | close | close | Control 6v6 | 75 | A | C | medium | 0 |
| Zaouli's Bane | Hand Cannon | alt | god | god (achievable) | Add clear | 76 | A | C | medium | 5 |
| Zaouli's Bane | Hand Cannon | off | close | review | Add clear | 62 | B | D | medium | 0 |
| Briar's Contempt | Linear Fusion Rifle | curated | god | god (selected) | PvE | 87 | A | F | high | 4 |
| Briar's Contempt | Linear Fusion Rifle | swap | close | keep | PvE | 79 | A | D | low | 1 |
| Briar's Contempt | Linear Fusion Rifle | alt | god | god (achievable) | PvE | 87 | A | D | high | 4 |
| Briar's Contempt | Linear Fusion Rifle | off | close | review | Add clear | 48 | C | D | medium | 0 |
| Reed's Regret (god-pve) | Linear Fusion Rifle | curated | god | god (selected) | Boss DPS | 78 | A | F | medium | 5 |
| Reed's Regret (god-pve) | Linear Fusion Rifle | swap | close | close | Boss DPS | 75 | A | F | none | 1 |
| Reed's Regret (god-pve) | Linear Fusion Rifle | alt | god | god (achievable) | Boss DPS | 78 | A | D | medium | 5 |
| Reed's Regret (god-pve) | Linear Fusion Rifle | off | close | review | Add clear | 69 | B | D | medium | 0 |
| Taipan-4fr (god-pve) | Linear Fusion Rifle | curated | god | god (selected) | Boss DPS | 78 | A | F | medium | 6 |
| Taipan-4fr (god-pve) | Linear Fusion Rifle | swap | close | close | Boss DPS | 75 | A | F | none | 1 |
| Taipan-4fr (god-pve) | Linear Fusion Rifle | alt | god | god (achievable) | Boss DPS | 78 | A | F | medium | 6 |
| Taipan-4fr (god-pve) | Linear Fusion Rifle | off | close | trash | Add clear | 28 | F | F | low | 0 |
| Qullim's Terminus | Machine Gun | curated | god | god (selected) | PvE | 45 | C | F | high | 3 |
| Qullim's Terminus | Machine Gun | swap | close | close | PvE | 43 | D | F | none | 1 |
| Qullim's Terminus | Machine Gun | alt | god | god (achievable) | Champions | 54 | C | D | medium | 3 |
| Qullim's Terminus | Machine Gun | off | close | review | Champions | 48 | C | F | medium | 0 |
| Commemoration | Machine Gun | curated | god | god (selected) | Add clear | 90 | S | D | medium | 2 |
| Commemoration | Machine Gun | swap | close | close | Grandmaster | 80 | A | F | medium | 0 |
| Commemoration | Machine Gun | alt | god | god (achievable) | Add clear | 90 | S | C | medium | 2 |
| Commemoration | Machine Gun | off | close | trash | Control 6v6 | 44 | F | D | medium | 0 |
| Shattered Cipher | Machine Gun | curated | god | god (selected) | Add clear | 79 | A | D | medium | 5 |
| Shattered Cipher | Machine Gun | swap | close | close | Boss DPS | 63 | B | F | none | 1 |
| Shattered Cipher | Machine Gun | alt | god | god (achievable) | Add clear | 79 | A | D | medium | 5 |
| Shattered Cipher | Machine Gun | off | close | trash | Raids | 32 | D | F | medium | 0 |
| Forge's Pledge | Pulse Rifle | curated | god | god (selected) | Control 6v6 | 68 | B | B | medium | 2 |
| Forge's Pledge | Pulse Rifle | swap | close | close | Control 6v6 | 53 | F | C | high | 0 |
| Forge's Pledge | Pulse Rifle | alt | god | god (achievable) | Control 6v6 | 68 | B | B | medium | 2 |
| Forge's Pledge | Pulse Rifle | off | close | trash | PvE | 41 | D | F | high | 0 |
| The Third Axiom | Pulse Rifle | curated | god | god (selected) | Add clear | 95 | S | C | medium | 4 |
| The Third Axiom | Pulse Rifle | swap | close | close | Add clear | 49 | C | D | medium | 0 |
| The Third Axiom | Pulse Rifle | alt | god | god (achievable) | Add clear | 95 | S | C | medium | 4 |
| The Third Axiom | Pulse Rifle | off | close | trash | Control 6v6 | 38 | F | D | medium | 0 |
| Insidious | Pulse Rifle | curated | god | god (selected) | Control 6v6 | 68 | B | B | medium | 2 |
| Insidious | Pulse Rifle | swap | god | close | PvE | 68 | B | C | high | 0 |
| Insidious | Pulse Rifle | alt | god | god (achievable) | Control 6v6 | 68 | B | B | medium | 2 |
| Insidious | Pulse Rifle | off | close | trash | PvE | 18 | F | F | medium | 0 |
| Bump in the Night (god-pve) | Rocket Launcher | curated | god | god (selected) | Boss DPS | 86 | A | F | medium | 6 |
| Bump in the Night (god-pve) | Rocket Launcher | swap | close | close | Boss DPS | 75 | A | F | none | 1 |
| Bump in the Night (god-pve) | Rocket Launcher | alt | god | god (achievable) | Boss DPS | 86 | A | F | medium | 6 |
| Bump in the Night (god-pve) | Rocket Launcher | off | close | trash | PvE | 18 | F | F | medium | 0 |
| Red Herring (god-pve) | Rocket Launcher | curated | god | god (selected) | Add clear | 78 | A | F | medium | 4 |
| Red Herring (god-pve) | Rocket Launcher | swap | close | close | PvE | 36 | D | F | high | 0 |
| Red Herring (god-pve) | Rocket Launcher | alt | god | god (achievable) | Add clear | 78 | A | D | medium | 4 |
| Red Herring (god-pve) | Rocket Launcher | off | close | trash | Control 6v6 | 36 | F | D | none | 0 |
| Palmyra-B | Rocket Launcher | curated | god | god (selected) | Boss DPS | 78 | A | F | medium | 5 |
| Palmyra-B | Rocket Launcher | swap | close | close | Boss DPS | 75 | A | F | none | 1 |
| Palmyra-B | Rocket Launcher | alt | god | god (achievable) | Boss DPS | 78 | A | D | medium | 5 |
| Palmyra-B | Rocket Launcher | off | close | review | PvE | 57 | C | D | high | 0 |
| Servant Leader (PvP first-choice roll) | Scout Rifle | curated | god | god (selected) | Control 6v6 | 76 | A | A | high | 4 |
| Servant Leader (PvP first-choice roll) | Scout Rifle | swap | close | close | Dueling | 44 | D | D | medium | 0 |
| Servant Leader (PvP first-choice roll) | Scout Rifle | alt | god | god (achievable) | Control 6v6 | 76 | A | A | high | 4 |
| Servant Leader (PvP first-choice roll) | Scout Rifle | off | close | review | Boss DPS | 66 | B | F | medium | 0 |
| Contingency Plan (PvP first-choice roll) | Scout Rifle | curated | god | god (selected) | Add clear | 75 | A | B | medium | 4 |
| Contingency Plan (PvP first-choice roll) | Scout Rifle | swap | close | close | Add clear | 42 | D | D | none | 1 |
| Contingency Plan (PvP first-choice roll) | Scout Rifle | alt | god | god (achievable) | Add clear | 75 | A | B | medium | 4 |
| Contingency Plan (PvP first-choice roll) | Scout Rifle | off | close | trash | PvE | 13 | F | F | medium | 0 |
| Red Tape (first-choice PvE) | Scout Rifle | curated | god | god (selected) | PvE | 59 | D | C | high | 3 |
| Red Tape (first-choice PvE) | Scout Rifle | swap | close | close | Control 6v6 | 42 | F | D | low | 0 |
| Red Tape (first-choice PvE) | Scout Rifle | alt | god | god (achievable) | PvE | 59 | D | C | high | 3 |
| Red Tape (first-choice PvE) | Scout Rifle | off | close | trash | PvE | 18 | F | F | low | 0 |
| Without Remorse (god-pve) | Shotgun | curated | god | god (selected) | PvE | 63 | B | D | high | 5 |
| Without Remorse (god-pve) | Shotgun | swap | close | close | Control 6v6 | 45 | C | D | medium | 0 |
| Without Remorse (god-pve) | Shotgun | alt | god | god (achievable) | PvE | 63 | B | D | high | 5 |
| Without Remorse (god-pve) | Shotgun | off | close | review | Add clear | 62 | B | D | medium | 0 |
| Wastelander M5 (god-pve) | Shotgun | curated | god | god (selected) | Boss DPS | 68 | B | F | medium | 4 |
| Wastelander M5 (god-pve) | Shotgun | swap | close | close | PvE | 51 | C | F | low | 1 |
| Wastelander M5 (god-pve) | Shotgun | alt | god | god (achievable) | Boss DPS | 68 | B | D | medium | 4 |
| Wastelander M5 (god-pve) | Shotgun | off | close | trash | Control 6v6 | 30 | F | D | high | 0 |
| CALUS Mini-Tool (god-pve) | Shotgun | curated | god | god (selected) | Boss DPS | 80 | A | D | medium | 4 |
| CALUS Mini-Tool (god-pve) | Shotgun | swap | close | close | Boss DPS | 75 | A | F | none | 1 |
| CALUS Mini-Tool (god-pve) | Shotgun | alt | god | god (achievable) | Boss DPS | 80 | A | D | medium | 4 |
| CALUS Mini-Tool (god-pve) | Shotgun | off | close | review | Boss DPS | 66 | B | F | medium | 0 |
| Farewell (PvP first choice roll) | Sidearm | curated | god | god (selected) | Add clear | 92 | S | D | medium | 4 |
| Farewell (PvP first choice roll) | Sidearm | swap | close | close | Add clear | 75 | A | D | none | 1 |
| Farewell (PvP first choice roll) | Sidearm | alt | god | god (achievable) | Add clear | 92 | S | D | medium | 4 |
| Farewell (PvP first choice roll) | Sidearm | off | close | trash | PvE | 18 | F | F | medium | 0 |
| Brigand's Law | Sidearm | curated | god | close | Add clear | 66 | B | D | medium | 4 |
| Brigand's Law | Sidearm | swap | close | close | PvE | 51 | C | D | low | 1 |
| Brigand's Law | Sidearm | alt | god | close | Add clear | 66 | B | D | medium | 4 |
| Brigand's Law | Sidearm | off | trash | trash | Add clear | 31 | D | F | medium | 0 |
| A Swift Verdict (PvE first-choice roll) | Sidearm | curated | god | god (selected) | PvE | 62 | B | D | medium | 2 |
| A Swift Verdict (PvE first-choice roll) | Sidearm | swap | close | close | PvE | 57 | C | D | low | 1 |
| A Swift Verdict (PvE first-choice roll) | Sidearm | alt | god | god (achievable) | PvE | 62 | B | D | medium | 2 |
| A Swift Verdict (PvE first-choice roll) | Sidearm | off | close | trash | PvE | 18 | F | F | medium | 0 |
| Succession (god-pve) | Sniper Rifle | curated | god | god (selected) | PvE | 98 | S | D | high | 5 |
| Succession (god-pve) | Sniper Rifle | swap | close | close | Grandmaster | 80 | A | F | low | 0 |
| Succession (god-pve) | Sniper Rifle | alt | god | god (achievable) | PvE | 98 | S | D | high | 5 |
| Succession (god-pve) | Sniper Rifle | off | close | review | Add clear | 62 | B | D | medium | 0 |
| The Long Walk (PvE first-choice roll) | Sniper Rifle | curated | god | god (selected) | Boss DPS | 68 | B | C | medium | 6 |
| The Long Walk (PvE first-choice roll) | Sniper Rifle | swap | close | close | PvP | 51 | C | F | high | 0 |
| The Long Walk (PvE first-choice roll) | Sniper Rifle | alt | god | god (achievable) | Boss DPS | 68 | B | C | medium | 6 |
| The Long Walk (PvE first-choice roll) | Sniper Rifle | off | close | review | Boss DPS | 60 | B | F | medium | 0 |
| Conspiracy Honed | Sniper Rifle | curated | god | god (selected) | PvE | 84 | A | D | high | 3 |
| Conspiracy Honed | Sniper Rifle | swap | close | keep | PvE | 87 | A | D | low | 1 |
| Conspiracy Honed | Sniper Rifle | alt | god | god (achievable) | PvE | 84 | A | D | high | 3 |
| Conspiracy Honed | Sniper Rifle | off | close | review | Add clear | 45 | C | F | low | 0 |
| CALUS Mini-Tool (god-pve) | Submachine Gun | curated | god | god (selected) | Add clear | 67 | B | D | medium | 5 |
| CALUS Mini-Tool (god-pve) | Submachine Gun | swap | close | close | Control 6v6 | 46 | C | C | low | 0 |
| CALUS Mini-Tool (god-pve) | Submachine Gun | alt | god | god (achievable) | Add clear | 67 | B | C | medium | 5 |
| CALUS Mini-Tool (god-pve) | Submachine Gun | off | close | review | Add clear | 63 | B | D | medium | 0 |
| Submission (god-pve) | Submachine Gun | curated | god | god (selected) | Add clear | 68 | B | C | medium | 5 |
| Submission (god-pve) | Submachine Gun | swap | close | close | Boss DPS | 51 | C | C | medium | 0 |
| Submission (god-pve) | Submachine Gun | alt | god | god (achievable) | Add clear | 68 | B | C | medium | 5 |
| Submission (god-pve) | Submachine Gun | off | close | review | Add clear | 56 | C | D | medium | 0 |
| M-17 "Fast Talker" | Submachine Gun | curated | god | god (selected) | PvE | 72 | B | C | high | 3 |
| M-17 "Fast Talker" | Submachine Gun | swap | close | close | Grandmaster | 53 | C | D | low | 0 |
| M-17 "Fast Talker" | Submachine Gun | alt | god | god (achievable) | PvE | 72 | B | C | high | 3 |
| M-17 "Fast Talker" | Submachine Gun | off | close | review | PvE | 51 | C | C | high | 0 |
| The Other Half (PvE first-choice roll) | Sword | curated | god | god (selected) | PvE | 67 | B | D | high | 5 |
| The Other Half (PvE first-choice roll) | Sword | swap | close | keep | PvE | 73 | B | D | none | 1 |
| The Other Half (PvE first-choice roll) | Sword | alt | god | god (achievable) | PvE | 67 | B | D | high | 5 |
| The Other Half (PvE first-choice roll) | Sword | off | close | trash | Add clear | 43 | D | F | medium | 0 |
| Half-Truths (god-pve) | Sword | curated | god | god (selected) | PvE | 100 | S | D | medium | 5 |
| Half-Truths (god-pve) | Sword | swap | close | close | PvE | 36 | D | D | none | 1 |
| Half-Truths (god-pve) | Sword | alt | god | god (achievable) | PvE | 100 | S | D | medium | 5 |
| Half-Truths (god-pve) | Sword | off | close | review | Add clear | 57 | C | D | medium | 0 |
| Zephyr (first-choice PvE) | Sword | curated | god | god (selected) | PvE | 47 | C | D | high | 4 |
| Zephyr (first-choice PvE) | Sword | swap | close | close | Raids | 37 | D | F | medium | 0 |
| Zephyr (first-choice PvE) | Sword | alt | god | god (achievable) | PvE | 47 | C | D | high | 4 |
| Zephyr (first-choice PvE) | Sword | off | close | review | Raids | 47 | C | F | medium | 0 |
| Retraced Path | Trace Rifle | curated | god | god (selected) | PvE | 92 | S | D | high | 6 |
| Retraced Path | Trace Rifle | swap | close | close | Add clear | 80 | A | D | low | 0 |
| Retraced Path | Trace Rifle | alt | god | god (achievable) | PvE | 92 | S | D | high | 6 |
| Retraced Path | Trace Rifle | off | close | review | Add clear | 64 | B | D | low | 0 |
| Hollow Denial (PvE) | Trace Rifle | curated | god | god (selected) | PvE | 52 | C | F | high | 4 |
| Hollow Denial (PvE) | Trace Rifle | swap | close | close | PvE | 55 | C | F | low | 1 |
| Hollow Denial (PvE) | Trace Rifle | alt | god | god (achievable) | PvE | 52 | C | F | high | 4 |
| Hollow Denial (PvE) | Trace Rifle | off | close | trash | PvE | 18 | F | F | medium | 0 |
| Acasia's Dejection | Trace Rifle | curated | god | god (selected) | Boss DPS | 99 | S | B | medium | 5 |
| Acasia's Dejection | Trace Rifle | swap | close | close | Grandmaster | 80 | A | D | low | 0 |
| Acasia's Dejection | Trace Rifle | alt | god | god (achievable) | Boss DPS | 99 | S | B | medium | 5 |
| Acasia's Dejection | Trace Rifle | off | close | review | PvE | 72 | B | C | high | 0 |
