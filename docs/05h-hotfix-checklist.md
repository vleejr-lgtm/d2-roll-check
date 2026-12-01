# 05H production hotfix: working checklist

Branch `fix/05h-optimizer-roundtrip` from main `16ba8438`. One PR. No merge, deploy, live Bungie write or 05I without the owner's approval. Folded into `docs/loadout-studio.md` before the PR leaves draft.

## A. Optimizer and Studio round trip (brief 1)
- [ ] `BuildOpt.mergeResult`: result armor, exotic, mods and goals onto a full copy of the source (weapons, perks, subclass, fragments, artifact, cosmetics, notes, tags, unknown fields kept)
- [ ] Private build: Update Current Build (revision checked) and Save as New (full copy)
- [ ] Template: Save as My Build (exact owned armor, template untouched, portable stays id-free)
- [ ] Studio draft: Open in optimizer keeps the draft (no discard); Use This Armor (undoable edit, back to Studio); Back to Studio
- [ ] Before / after preview: armor, exotic, stats, power, upgrades, theoretical; save vs apply wording; app dialog
- [ ] Saving never needs the in-game changes setting; theoretical results never applied
- [ ] Persistence: save, close, reopen, reload keep exotic and armor
- [ ] Test: Studio -> Optimizer -> Studio

## B. Allow In-Game Changes (brief 2; supersedes the three default-off opt-ins)
- [ ] One setting, per account (new key), on by default for a newly authorized account; explicit read-only choices kept; migration from applyPerks / applyLoadouts / gameLoadouts
- [ ] The three enforcement points stay (every write path still checks), driven by the one setting
- [ ] Local build work never depends on it; signed out never writes; no OAuth scope change
- [ ] In-game loadout name / icon / color: one Save, no extra confirmation (preflight, single dispatch, read back kept)
- [ ] Apply, perks, mods, overwrite, clear keep review and confirmation (and backups)
- [ ] App styled dialogs instead of native confirm where practical
- [ ] Settings text, CLAUDE.md, docs; tests for defaults and migration
- [x] Energy: one projection (`ApplyLoadout.modProjection`) for Apply, optimizer result check and Studio placement; plugged mods the plan keeps count and are named; result shows "Needs changes in game" instead of Apply

## C. Signed-in production defects (brief 3)
- [ ] Draft-only weapon perk editing in the Studio
- [ ] Draft-only armor mod editing without false sign-in errors
- [ ] Detect applied weapon ornaments, armor ornaments and shaders
- [ ] No false cosmetic compatibility errors with Use equipped fashion
- [ ] Weapon and armor popovers stay open while scrolling inside them
- [ ] Prismatic fragments: empty sockets never count as chosen or duplicates
- [ ] Remove one fragment (obvious control)
- [ ] Artifact: 12 active perks with 0 points earned
- [ ] Change artifact availability explained (current only when that is all Bungie gives)
- [ ] Artifact picker: no horizontal overflow, no clipped names
- [ ] In-game loadout count 20 of 10
- [ ] Exotic perk names instead of raw hashes
- [ ] Remove "Artifact: not supported yet"
- [ ] Item power consistent across the Studio
- [ ] Energy with retained, replaced and duplicate mods and real socket capacity; never remove mods silently
