# Apply god perks for this weapon (PR 3)

One owned weapon copy, one activity roll, one confirmed run. Engine: `applyplan.js` (`window.ApplyPlan`, `apply-1.0.0`, no DOM, no requests of its own). Panel: `perkpanel.js` (`window.PerkPanel`, every page, Task 03A). Tests: `tests/apply_tests.js` (97 checks, via `tests/e2e_apply.py`), `tests/e2e_apply.py` (My Weapons), `tests/e2e_perk_pages.py` (every other owned weapon surface), speed `tests/perf_perk.py`.

## Opt in (off by default)
Settings, General: **Let this browser change perks on my weapons** (`#applyPerksOn`, localStorage `applyPerks = '1'`, asks before turning on). Per browser, so turning it on for a test changes nothing for anyone else. While off: no card `Apply perks` button, `#bulkApply` and `#dApply` refuse, the panel only says how to turn it on, `apReview` / `apGo` / `applyPerks` return at once, and the write call itself refuses (`apIo.insert`, plus `checkContext` code `off`), so turning it off mid run stops the rest. Since Task 03A the roll card's single perk buttons are covered too (not clickable while off, and the shared path refuses).

## Audit of what existed before
| Control | Before | Now |
|---|---|---|
| Card `Apply perks` (`data-act="apply"`) | Sent `InsertSocketPlugFree` straight away for every `swap` perk, pulled a vault copy to a character first (a transfer), no confirmation, no re-read, success = HTTP success | Opens the copy's detail with the Apply god perks panel. Nothing is sent from the card |
| Bulk actions `#bulkApply` | Same, for every selected weapon | One weapon at a time: with exactly one selected it opens that copy's panel, otherwise it says so. No bulk perk changes |
| Detail `#dApply` (your own perk grid picks) | Direct writes, auto pull | The same checked flow (fresh read, confirm, read back) with your picks as the plan |
| Roll popup perk buttons (stream.js `[data-swap]`) | One click, one perk, then re-read | Unchanged then. Changed in 05L: a click only selects, Apply asks for confirmation (`PerkPanel.picks`), `docs/05l-workflows.md` |

IDs and `data-*` hooks are unchanged. `applyPerks(i)` keeps its name and now only opens the panel.

## Bungie API contract (checked against bungie-net.github.io, Nov 29 2026)
- `POST /Destiny2/Actions/Items/InsertSocketPlugFree/`, scope `MoveEquipDestinyItems` (the scope the app already uses; no Advanced Write Action). Bungie: only for "free and reversible" socket actions; the character must be in a social space, in orbit, or offline. Body `{ plug: { socketIndex, socketArrayType: 0, plugItemHash }, itemId, characterId, membershipType }`. Marked "Preview" by Bungie.
- Read: `GET /Destiny2/{type}/Profile/{membershipId}/Item/{itemInstanceId}/?components=300,305,307,310` (instance, sockets, item common data, reusable plugs). `characterId` = the character holding the item (absent in the vault).
- Plug definition fields used: `plug.plugCategoryIdentifier`, `plug.insertionMaterialRequirementHash`, `plug.enabledMaterialRequirementHash`, `plug.isDummyPlug`. Reusable plug fields `canInsert` / `enabled` (component 310).
- No other endpoint, scope or host. No crafting, enhancing, buying, unlocking, transfers, equips or dismantling.

## Flow
1. **Preview** (no calls): activity select (every activity with a recommended roll this copy can select, with confidence and curator count), roll select (best, alternatives). Plan from the last scan, one row per perk socket: before, after, status.
2. **Review** (`#apReview`, reads only): reads this exact copy from Bungie, loads any missing plug definitions, rebuilds the plan, shows the confirmation naming the weapon, copy and character. Already optimal or nothing supported: nothing is sent and no Apply button.
3. **Apply** (`#apGo`): reads the copy again, refuses when the signature (copy, hash, character, every socket's before and after and status) differs from what was confirmed (new plan shown, new confirmation needed), or when the account, sign-in or copy check fails. Then one `InsertSocketPlugFree` at a time (600 ms apart, `bungieAction` throttle retry), each followed by a read back (up to 3 reads, 0 / 1.2 / 2.5 s, since Bungie can serve a cached read for a moment).
4. **Report**: applied, unchanged, failed, not verified, not tried, manual, with a safe manual instruction for everything left. `Check again and retry the rest` rebuilds the remaining plan from a fresh read and needs a new confirmation. `Restore previous perks` (only after something was applied) is its own plan with its own confirmation, offered only for perks still free to select.

## Rules
- A step is sent only when: the socket is a perk column (manifest socket category, same classification as the perk grid), the socket is enabled, the wanted plug is in the copy's reusable plugs with `canInsert` and `enabled`, the plug is a weapon perk with no material requirement and not a placeholder (enhancement / crafting / masterwork / mod plugs refused), and the perk selected now is also listed as free to select again (reversible). Everything else is a manual instruction.
- Enhanced versions are preferred only when free to select; an explicit pick keeps the exact plug.
- Success = the read back shows the plug. HTTP success with the old plug = not verified, stop. A different plug, or another socket changing = stop. An error answer whose read back shows the plug counts as applied, labelled.
- Context: signed in; ticket live, same `acctOwner` and membership as at confirmation, and the page's items read from that account (`state.itemsOwner`; never a signed-out name lookup); at least 2 minutes of sign-in left; same instance and weapon hash; on a character (vault and Postmaster refused with "Pull to character first", never moved automatically).
- One run at a time (`ApplyPlan.execute` lock plus the page's `AP.busy`): duplicate clicks do nothing.
- After a run: the copy's plugs come from the read back, `WeaponEval.markStale` marks its saved verdict out of date, the roll popup cache drops the item (`rollForget`), cards re-rate.
- Public Lookup and unowned previews: no panel. Exotics: no panel.

## Limitations
- Fixture and mock tested only. No live Bungie write was made. Needs an owner-approved live test on a chosen weapon in orbit.
- Reversibility check assumes Bungie lists the selected perk among the socket's reusable plugs (true in the profile data the app reads today). If a live copy does not, its steps show as manual, never sent.
- Bungie gives no "in orbit" flag before a write; a refusal is reported with the orbit note and nothing more is sent.
- Vault copies are not changed (pull first). Bungie's docs don't say socket changes work on vault items; the app doesn't guess.
- Bulk perk changes were removed on purpose (brief: no bulk or background application).

## Scoring explanation fix (found in the PR 3 screenshots)
The detail view said "Your selected perks score as well as the curated Boss DPS pick, so switching is optional" while the activity table showed 75 against 21, and the line above said to select the perks. Cause (weaponeval.js): the best selectable roll is never scored below the selected one, so when the selected perks (Reconstruction + One for All, rated on mechanics: 69) beat the curated pick (53), the curated score was replaced by the selected one and the sentence compared 69 with 69. The table is roll engine v2's curator match, a different measure. Now: each activity keeps the curated pick's own score (`pick`) apart; "optional" only when the selected roll scores at least that, with both numbers and the curator match named; otherwise "Select X and Y (roll score A against B now)"; the god roll line no longer says "select the perks instead of farming"; the curator table says what it measures. Verdicts and scores are unchanged.

## Production validation (after the owner approves merge and deploy)
1. Wait for the Pages deploy (up to 10 minutes of CDN cache), open https://vleejr-lgtm.github.io/d2-roll-check/index.html#weapons and sign in. Rescan inventory.
2. Check it is off: no `Apply perks` on cards; a weapon's detail says "Off in this browser".
3. Settings, General: tick **Let this browser change perks on my weapons** and confirm.
4. In game: go to orbit or a social space. Pick one test weapon that is on your current character (not the vault or Postmaster) and has a perk column with more than one choice.
5. Open it. In **Apply god perks**: pick the activity and roll, check the preview, click **Review**, check every row (Will change, Already selected, Manual), then **Apply**. The report must say "Applied and read back from Bungie". Check the perks in game.
6. Click **Restore previous perks**, Review, Apply. Check in game that the old perks are back.
7. Untick the setting afterwards if you want it off. If anything looks wrong, copy the report text (it holds no token or id beyond the last 6 digits of the copy).

## Rollback
- Instant, per browser: untick the setting (or run `localStorage.removeItem('applyPerks')`). Off is the default for every other browser.
- Perks on a weapon: **Restore previous perks** after a run, or switch them back in game (only free, reversible perk switches are ever made).
- Code: open a PR that reverts the squash merge commit (`git revert <sha>` on a new branch; main is protected), merge it. That alone does not change the live app (`disaster-recovery.md`, "Roll back a release"). No storage key or saved data changes shape in this PR (one new key, `applyPerks`), so a revert needs no data cleanup.

## Task 03A: every owned weapon surface, speed and feedback (`fix/perk-application-performance`)
The panel and every weapon perk change are one shared implementation now: `perkpanel.js` (`window.PerkPanel`) on every page, on top of `applyplan.js` (rules, plan, executor) and `weaponeval.js` (evaluation). My Weapons mounts it in the detail view; the roll card (stream.js) mounts it from its action line on Vault, Characters, All + vault, Postmaster and the Activity stream. No page has its own copy.

### Root cause analysis (measured before changing anything)
Mocked Bungie, reads 250 ms, socket changes 800 ms (`tests/perf_perk.py`, 400 weapons). Bungie time = union of the request intervals in the window; app time = the rest.

| Stage | Before | Cause |
|---|---|---|
| Single perk click (roll card) | 1 change + 1 full item read; no timeout; one global lock | Bungie's socket change dominates; the spinner had no stages and no bound, so a slow or lost answer looked like a spinner forever; the global lock silently ignored clicks on any other copy and on mods |
| Apply 2 changes | 3433 ms (Bungie 2393, app 1040): 2 changes + 3 item reads | a fixed 600 ms sleep between changes; a separate read back after every change even though Bungie's answer to the change carries the item; after the run `rerate()` re-rated every weapon and redrew every card |
| After a change, other pages | the copy marked out of date until the next My Weapons scan (hidden labeler frame = full inventory scan) | no way to re-rate one copy outside My Weapons |
| Manifest lookups | no repeat downloads (IndexedDB `ent:` cache, `entMany` in parallel) | not a cause |
| Duplicate requests | roll reads share one promise per copy (`rollCache`) | not a cause |

### What changed
- **No fixed sleeps**: changes are spaced at least 500 ms apart from the previous start (Bungie allows about 2 a second); `bungieAction` still retries a refusal carrying a throttle code, and nothing else.
- **Bungie's answer is the read back only when it is authoritative for this copy**: the answer to `InsertSocketPlugFree` carries the item. It confirms a step only when the answer's own item data names this exact instance id and weapon hash (never filled in from what was expected), it carries the full socket list, and that socket shows the new plug. Anything less (no item identity, another instance or hash, a partial or missing socket list, the old plug, an error, a timeout) and the copy is read separately (up to 3 reads). The mod list uses the same rule. Success is never HTTP success alone.
- **Bounded waits**: reads give up after 15 s, changes after 20 s (`bungie(path, body, plain, { timeout })`, AbortController). A timed out change is never retried automatically; the copy is read and the step is **Unconfirmed** (network errors too), and nothing more is sent.
- **Stages**: Validating, Applying (n of m), Verifying with Bungie, then Applied, Failed or Unconfirmed, on the panel and on the clicked perk's column. The click is acknowledged at once.
- **One lock per copy** (`ApplyPlan.busy(id)`): duplicate clicks on the same copy do nothing; other copies and other controls stay usable.
- **Targeted refresh**: My Weapons re-rates only the changed copy (`rerateOne`, then `finishRate(true)`, which compares every copy again, so duplicate roles, the junk and weaker duplicate suggestions and the DIM export come from fresh data). Other pages re-rate it with the same evaluation from the saved recommendations (`PerkPanel.reEvaluate`, `WeaponEval.entry`), re-order the duplicate ranks of that weapon, save it for every page and redraw (`d2rc:verdicts`). The copy's previous duplicate role (best for / potentially redundant) is dropped there, never carried over, until My Weapons compares every copy again. Cleanup candidacy always comes from the copy's own fresh evaluation (scores, confidence, protection), never from a duplicate role, and junk is only suggested for cleanup candidates. A change that could not be confirmed marks the copy out of date instead (never a cleanup candidate).
- **Single perk clicks** go through the same checked path (`PerkPanel.single` → `ApplyPlan.execute` in single mode): the opt-in setting, your own copy (the page's own profile read, `state.gear`), the account, a free, selectable, reversible weapon perk, on a character. The state the player saw is the starting point (no extra read before), one socket, one plug.
- **Mods** keep their own list and stay outside the perk setting (a different feature), with their own safeguards: own copy, same account, a confirmation when the mod's definition has a material cost, bounded waits, success only when Bungie shows the mod.
- Fixed while testing: the roll card closed when you scrolled inside it (any scroll closed it), so the lower buttons of a long card were unreachable; a card redraw kept the Apply panel and the perk click result.

### Measured after (same harness)
| Operation | Before | After |
|---|---|---|
| Apply 2 changes | 3432 ms total, Bungie 2377, app 1055; 2 changes + 3 reads | 2407 ms total, Bungie 1858, app 549; 2 changes + 1 read |
| Review | 402 ms, 1 read | 404 ms, 1 read |
| Re-rating after a change (400 weapons) | 64 ms (every weapon, then every card) | 39 ms (one weapon, then the shared steps) |
| Single perk click | 1112 ms total, Bungie 1068, app 44; 1 change + 1 item read | 864 ms total, Bungie 803, app 61; 1 change, no read (confirmed by Bungie's answer) |
App time after includes drawing the report, the targeted re-rating and redrawing the cards and the detail view. Live socket changes are slower than this mock; the stages and the 20 s bound are what changes the experience there.

### Route by route (owned weapons)
| Surface | Entry | Recommended rolls, activity, alternatives, confidence | Review / Apply / Retry / Restore | Single perk clicks | Explanations when not applicable | Full detail view | Refresh after a change |
|---|---|---|---|---|---|---|---|
| My Weapons detail (`index.html#weapons`, `#open=<id>`) | card click, card `Apply perks`, `#bulkApply` (one weapon) | panel (`#apMount`) | yes | perk grid previews, `#dApply` applies through the panel | yes | it is the full view | `rerateOne` |
| Vault (`vault.html`) | tile → roll card | `Review recommended perks (n)` opens the panel in the card | yes | roll card perk buttons | yes (vault copy: move it first, Move buttons in the card) | `Full weapon details` link | `reEvaluate`, tiles redraw |
| Characters, one character (`character.html`) | item card (`#cPop`) → roll card | same | yes | same | yes | link | same |
| Characters, All + vault | the same item card | same | yes | same | yes | link | same |
| Postmaster (📬 panel, Characters postmaster box) | row → roll card | same | yes (after a pull) | same | Postmaster: pull it first | link | same |
| Activity stream (every page) | entry → roll card | same | yes | same | yes | link | same |
| Weapon Lookup (`#lookup=<hash>`) | public | theoretical rolls only | **no** (read only) | none | n/a | n/a | n/a |
| Vendors, Xûr, Tower roll cards | vendor stock | community picks only | **no** (not an owned copy) | none (disabled) | n/a | n/a | n/a |
The Characters item card used to show the verdict, recommendation, protection and confidence twice (its own line and the roll card's summary); for weapons with a roll card the card's summary is now the one evaluation section (the page's line stays for armor and as a fallback when the card cannot load).

### Limitations
- Mocked Bungie only; no live write. Bungie's answer to `InsertSocketPlugFree` is documented as `DestinyItemChangeResponse` (with `item`); if live answers do not carry the sockets, every step falls back to a read (as before, without the sleep).
- Other pages need the recommendations My Weapons saves (`wlSlim`): a weapon picked up after the last scan shows "Stale or incomplete data" until My Weapons runs once.
- Off My Weapons, a changed copy shows no duplicate role (best for / potentially redundant) until the next My Weapons scan; the rank order is updated.
- Your own saved god roll (My god roll) only counts on My Weapons.
- Vault copies: perk changes are refused until the copy is on a character (Bungie does not document vault socket changes).

## Known issues (production, Nov 29)
- **Yeartide Apex, intermittent, deferred.** A single switch from Feeding Frenzy to Heal Clip ran into Bungie's rate limit (throttled answer). The read back that followed reported Heal Clip selected, but the perk icons on screen looked inconsistent with that. Choosing another recommended roll from the Roll dropdown afterwards worked normally. Not reproduced with fixtures, so not changed. If it recurs: capture the panel report (or the column status text) and the time, and check whether the card was redrawn from a throttled answer while the status came from the later read back. Monitoring of Bungie rate limits and latency is part of the Prompt 04 requirements.
  - **Monitoring (PR 4, docs/operations.md):** every perk run is counted in the browser (`opsTelemetry`: outcome, throttled answers, answer vs read back), Yeartide Apex runs are tagged `KI-03A-1`, and after a run that saw a throttled answer the copy is read once more 2.5 s later. If Bungie then shows different perks, the card is redrawn from that read, the verdict is marked out of date, the column and a notice say so, and the run counts as "differs" (Settings, Developer diagnostics, This browser; Maintenance required in `#d2-system-health` once an admin sends the browser report). Root cause still unconfirmed.

