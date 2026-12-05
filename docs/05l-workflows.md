# 05L Loadout Studio, Optimizer and workflow corrections

Status: draft pull request. Not merged, not deployed, not checked on staging, on a physical device or against live Bungie.
Base: `main` at `78c613999e294d85f126d05d473203ac1fefdc4f`. Branch: `feature/loadout-studio-optimizer-workflows`.
All automated checks use synthetic data and a fake Bungie. No in-game change was made.

## What was wrong and why

| Area | Cause | How sure |
|---|---|---|
| Resolve, Update, reopen: slots return to Needs review | The editor offered Update on an imported template. A template cannot hold exact copies, so saving dropped every binding while saying Updated, and replaced the template's wanted perks with the picked copy's sockets | Reproduced on the base with a test |
| Subclass offered Vault, other character, drag and a power number | The generic item card treated a subclass as gear, and the requests were really sent | Reproduced |
| A click on a perk or mod on the roll card changed the weapon | The click handler wrote at once | Reproduced |
| Slot menu unreadable | The menu label had no text color (1.2:1 contrast) | Reproduced |
| Fragments shown as 0 / 0 slots, not counted by the optimizer | Plugs saved before their definitions were read were filed as "other" and never sorted again | Reproduced (module test) |
| Imported templates ignored search, sort, archive and All classes | Only My builds was drawn again | Found in the code; the test was not run against the base |
| Altar of Reflection listed as a Lost Sector | A description that mentions lost sectors matched | Inferred from synthetic definitions |
| Currency card "3/3 Full" in red | Currency categories use every slot by design | Inferred from synthetic data |
| Slot name, icon or color change reported Unconfirmed | Root cause not established. A read only Check again was added; nothing is resent | Open |
| "Character equipment cannot be changed" | Not reproduced. Equip on Characters sends one request for the right copy and character in the test. Vault items offer "To <character>", not Equip; with changes off or an expired session nothing is sent | Open, owner check |

**Templates saved before this change:** a template that was "updated" may now hold the picked copy's perks instead of
the original wanted perks. Importing the original DIM file again restores them. Owned builds were not affected.

**Baseline run:** the new and changed tests were run against `78c6139`; all twelve files in the focused list fail there
(template resolve, select then apply, subclass, studio units, weapon analysis, character inventory, slot menus, Today,
capacity, vault, Home, armor mods). Several stop at their first missing control, so later assertions in the same file
(the template filter ones among them) did not run on the base.

**Candidate run:** full local suite 130 of 130 passed; the last write wording fix after it was checked with the ten
affected files (10 of 10). CI results are on the pull request.

Why the earlier tests missed these: no test saved a resolved template and reloaded it; subclass tests did not open the
card; perk tests expected the click to write; no contrast assertion existed; subclass fixtures always had definitions;
filter tests looked at My builds only.

## Behavior now

- Template drafts save as **Save as My Build** (new private build, template unchanged). The store refuses a template
  carrying exact copies.
- Roll card perks and mods: a click selects; **Apply** shows a confirmation, then sends and reads back.
  Armor Triage's mod Apply asks first too.
- Weapon detail: verdict, grades, rolls and protection stay in sight; the analysis is folded into named sections.
- Inventory stacks show details on hover, keyboard focus or tap (view only).
- A build with chosen armor reads armor stats when it is opened.
- Today shows one card and one forecast; rotation calendars are under Destiny Resources. Home names today's sector.

## Compatibility and rollback

Known edge: opening the Studio on a draft whose subclass plugs are sorted only then can mark it changed, so closing
asks about discarding. No schema, storage key, database or API change. Builds repaired for fragment sorting are only rewritten on the next
Update, and the previous version reads them. Rollback is a revert of the pull request.

## Traceability (L01 to L77)

Done = a named check for this outcome passes locally. Existing = suites that were already on the base cover the area and
pass; the row's exact outcomes were not re-verified for 05L. Partial = part has evidence, the gap is named. Not done =
no new work or evidence.

| IDs | Status | Evidence and gap |
|---|---|---|
| L01 to L04 | Done | `e2e_opt_workflow`, `e2e_opt_source`, `e2e_hotfix_roundtrip` (existing) |
| L05 | Existing | `e2e_optimizer_worker`, `e2e_opt_source` |
| L06 | Done | `e2e_opt_workflow` (existing) |
| L07, L08 | Done | `e2e_template_resolve` |
| L09 | Done | `e2e_template_resolve` (double submit), `e2e_opt_source` (storage error) |
| L10 | Existing | `e2e_studio`, `applylo_tests` |
| L11 | Partial | Existing mod placement view shows what does not fit and keeps it. No guided alternative or relocation review was added (section 6) |
| L12 to L16 | Existing | `optimizer_tests`, `studio_tests`, `loadout_tests`, `e2e_opt_source`, cloud tests |
| L17 | Done | `e2e_cloud_app`, `e2e_cloud_robust` |
| L18 | Existing | `e2e_interop` |
| L19 | Done | `e2e_opt_source` (a new read marks results out of date) |
| L20 | Partial | `e2e_overflow`, popover at 360 px. No physical device |
| L21 | Existing | Signed out gates |
| L22 | Done | `e2e_template_resolve`, `e2e_hotfix_roundtrip` send nothing |
| L23 | Not done | No new performance measurement |
| L24 | Not done | 05H signed-in items were not re-checked; they stay deferred to the owner |
| L25 | Done | `e2e_opt_workflow` (build stats apart from equipped; no made up totals) |
| L26 | Existing | `e2e_opt_localdefs`, `e2e_gamedata` |
| L27 | Not done | Restore behavior unchanged; dependency stays with the Cloudflare migration |
| L28, L29 | Done | `e2e_studio`, `e2e_game_loadouts` |
| L30 to L32 | Done | `e2e_template_resolve` |
| L33 | Partial | `e2e_cloud_app` (binding kept through Update, sync, reload). Failed and conflicted saves are covered generically only |
| L34 | Partial | Reproduced and fixed in local mode. Staging was not used |
| L35, L36, L37 | Done | `studio_tests`, `e2e_template_resolve` |
| L38 | Done | `e2e_eval`, `e2e_apply` |
| L39, L40 | Done | `e2e_select_apply`, `e2e_apply`, `e2e_readonly_enforce` |
| L41 | Done | `e2e_template_resolve`, `e2e_studio` |
| L42 | Done | `docs/player-ui-ux-modernization.md` status corrected |
| L43 | Done | `e2e_select_apply`, `e2e_mods` |
| L44 | Partial | `e2e_select_apply`: writes off, account switch, lost answer read as Unconfirmed. Over energy and a refused mod have no new check |
| L45 | Partial | Fashion warnings now name the piece and cosmetic (`e2e_studio`). Whether the production warnings were legitimate could not be checked without the real data |
| L46 | Partial | `e2e_today2`: one card across characters. Delayed out of order reads were not added |
| L47, L48 | Partial | `e2e_today2`. Real Bungie definitions of the reported activity were not verified |
| L49, L50 | Done | `e2e_nav`, `e2e_overflow` |
| L51 | Done | No deploy, merge, live write, migration or settings change |
| L52, L53 | Done | `e2e_capacity`, `e2e_vault`, `e2e_subclass` |
| L54, L73 | Done | `e2e_subclass`: honest unavailable state. No subclass equip was added (Prompt 06) |
| L55, L59 | Partial | Supported Equip works in the test; the owner's report was not reproduced |
| L56, L57 | Done | `e2e_char_inv` |
| L58 | Partial | Narrow viewport tested. Missing definitions and account switch are handled in code without a dedicated test |
| L60 | Partial | `e2e_game_loadouts` contrast; not every state is asserted separately |
| L61, L65, L66 | Existing | `e2e_game_loadouts`, `gamelo_tests` |
| L62 to L64 | Done | `e2e_game_loadouts` |
| L67 | Partial | Contrast cause established; the unconfirmed read back cause is not |
| L68, L70, L71 | Done | `e2e_nav` |
| L69 | Partial | Shared resolver; no reset or late response test on Home |
| L72, L74, L75 | Partial | Real page paths for the repaired workflows. Not every state in every mode |
| L76 | Partial | Reproductions for the causes marked Reproduced above; inferred and open items have no failing baseline |
| L77 | Done | Owner checklist below |

## Owner checks (short)

1. Open an imported template, resolve slots, Save as My Build, reload: the picks stay.
2. On a weapon card, click a perk: nothing changes until Apply and the confirmation.
3. Characters: click a subclass; there is no Vault or move button. Equip a weapon in orbit.
4. Slot menu is readable. If a name or color change reads Unconfirmed, use Check again and note whether it ever updates.
5. Today and Vault: no Altar of Reflection under Lost Sectors; no red Full on currencies.
6. Studio Fashion: read the warnings now that they name the piece; say if one is wrong.
7. Phone: inventory details by tap, weapon analysis sections.
