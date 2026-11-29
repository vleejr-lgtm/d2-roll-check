# Apply god perks for this weapon (PR 3)

One owned weapon copy, one activity roll, one confirmed run. Engine: `applyplan.js` (`window.ApplyPlan`, `apply-1.0.0`, no DOM, no requests of its own). Page: index.html detail view (`apHtml`, `apReview`, `apGo`). Tests: `tests/apply_tests.js` (80 checks, via `tests/e2e_apply.py`) and `tests/e2e_apply.py` (page, mocked stateful Bungie).

## Opt in (off by default)
Settings, General: **Let this browser change perks on my weapons** (`#applyPerksOn`, localStorage `applyPerks = '1'`, asks before turning on). Per browser, so turning it on for a test changes nothing for anyone else. While off: no card `Apply perks` button, `#bulkApply` and `#dApply` refuse, the panel only says how to turn it on, `apReview` / `apGo` / `applyPerks` return at once, and the write call itself refuses (`apIo.insert`, plus `checkContext` code `off`), so turning it off mid run stops the rest. The roll popup's single perk buttons (stream.js, older feature) are not part of this and are not affected.

## Audit of what existed before
| Control | Before | Now |
|---|---|---|
| Card `Apply perks` (`data-act="apply"`) | Sent `InsertSocketPlugFree` straight away for every `swap` perk, pulled a vault copy to a character first (a transfer), no confirmation, no re-read, success = HTTP success | Opens the copy's detail with the Apply god perks panel. Nothing is sent from the card |
| Bulk actions `#bulkApply` | Same, for every selected weapon | One weapon at a time: with exactly one selected it opens that copy's panel, otherwise it says so. No bulk perk changes |
| Detail `#dApply` (your own perk grid picks) | Direct writes, auto pull | The same checked flow (fresh read, confirm, read back) with your picks as the plan |
| Roll popup perk buttons (stream.js `[data-swap]`) | One click, one perk, then re-read | Unchanged (an existing inventory action on a single explicit click) |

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
- Code: open a PR that reverts the squash merge commit (`git revert <sha>` on a new branch; main is protected), merge it; Pages redeploys from main. No storage key or saved data changes shape in this PR (one new key, `applyPerks`), so a revert needs no data cleanup.
