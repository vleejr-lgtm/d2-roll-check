# 05K.1 Player UI/UX modernization

Status: draft pull request. Not merged, not deployed, not checked on staging or on a physical phone.

- Base: `main` at `b3054d79f0a465329f51dcc266cc9768ce5faec4`.
- Branch: `feature/player-ui-ux-modernization`. The exact tested head and its checks are recorded on the pull request.
- No new framework, dependency, service, storage backend, schema or game write. No scoring, optimizer, sync, auth or
  protection rule changed.

## What changed

| Area | Before | After |
|---|---|---|
| Phone layout (preserved patch from `ux/mobile-responsive-preserved`, `4da0389`) | Panel close button could scroll away, headings clipped | Full panels fit, close stays in view, two row header. Cherry-picked without conflicts |
| Armor advice | A protected piece could read "not suggested for cleanup" on the card and "Dismantle this one" in the panel | Card, panel, badge tooltip and CSV note use one wording: protected or non candidate pieces are never told to be dismantled. Verdicts, protection and tags unchanged |
| Item panels | No dialog semantics, page scrolled behind | Dialog name, focus in and back to the card, Tab kept inside, page scroll locked |
| Card layouts | One layout | Detailed, Compact and Grid on My Weapons and Armor Triage |
| Roll score wording | A header score during a preview read as if it were the previewed roll | The panel says the line is about your copy and labels best on this copy against selected or previewed. Same numbers |
| Faster game data setting | A bare checkbox that deleted the saved copy when unticked | Explains itself, shows its state including a failed build, asks before deleting a saved copy |
| Today | Tall blank banners without art, long Lost Sector explanation | Compact header without art, explanation and seven day table fold, phone rows instead of a sideways table |
| Tower (1181 px and wider) | Vendor list ran past the map, blank band under it | List as tall as the map column, scrolls inside |
| Web app manifest | Requested without cookies | `crossorigin="use-credentials"` |
| Scroll lock | Restyled every node on the page | Plain padding |

## Component contracts

- `dialogA11y(el)` (core.js): for a panel shown and hidden by the `hidden` class with `.dname` and `.dclose`. It never
  closes the panel; the page keeps Escape, the close button and the backdrop. Stays out of the way while `uiConfirm`, the
  picker or the account picker is above it.
- `invViewSwitch(grid)` (core.js): inserts the switch before the grid and sets `iv-compact` or `iv-grid`. Style only.
  Saved per device in localStorage `invView`. Compact and Grid keep verdict, badges, equipped and postmaster lines,
  duplicate role, checkbox and footer actions.
- `ArmorView.whyFor(why, cleanup, protection)`: the one place armor reason text is made safe to show.
- Six stat row: `StatView.html` as before (Loadouts, Studio, Optimizer, Armor Triage, roll card). Characters still lists
  Bungie's character stats with its own markup.

## Routes

| Route | Change in this milestone |
|---|---|
| Home | None. Reviewed at 1400 px and 390 px |
| My Weapons, Weapon Lookup | Dialog behavior, score wording, card layouts (My Weapons) |
| Armor Triage | Safe advice wording, dialog behavior, card layouts |
| Vault, Characters, Postmaster | Preserved phone rules; Characters passes protection into the armor wording. Their own layouts (rows, tiles) are unchanged |
| Today | Layout |
| Tower | Wide screen layout |
| Vendors & Xûr, Shaders, Import | Manifest attribute only |
| Loadouts, Optimizer | Manifest attribute and the cheaper scroll lock. Reviewed at 1440 px and 390 px, no layout change |
| Settings | Faster game data |

## Acceptance matrix

"Test" means a mocked Playwright or node test in `tests/`. Nothing below was verified on a real device.

| ID | State | Evidence or reason |
|---|---|---|
| UX01 | Done | Cherry-pick, `e2e_mobile.py`, `e2e_shell.py` |
| UX02 | Done in emulation | `e2e_mobile.py` at 320, 375, 390, 440, 956x440, 768, 1440 |
| UX03 | Done in emulation | `e2e_drawer.py`, `e2e_shell.py` |
| UX04 | Done in emulation | `e2e_mobile.py` weapon, lookup and armor panels |
| UX05 | Partial | Compare table scrolls locally (tested). Tooltips were not reworked |
| UX06 | Partial | Armor wording now agrees across card, panel, roll card. The panels themselves were not merged into one shell |
| UX07 | Done (existing) | `e2e_detail.py`, `e2e_lookup_reset.py` |
| UX08 | Done | `e2e_armor_elig.py`, `e2e_detail.py` |
| UX09 | Partial | Three layouts on My Weapons and Armor Triage (`e2e_armor_elig.py`). Vault stays a row list, Characters stays tiles |
| UX10 | Partial | Existing shared row; Characters not moved to it |
| UX11 | Reviewed, no change | Existing Home, capacity and activity tests |
| UX12 | Done | `e2e_lost.py` and the Today tests |
| UX13 | Text fallback only | No verified entrance coordinates or usable art. Blocked task below |
| UX14 | Done for the layout | Tower tests; semantics unchanged |
| UX15 | **Deferred, owner approved** (Dec 4 2026) | Account level consent and automatic restore on a new device move to the Cloudflare production migration milestone. Nothing of it is implemented; see Open items |
| UX16, UX17 | Unchanged (existing behavior) | Existing cloud tests. No new onboarding |
| UX18, UX19 | Done | `e2e_gamedata.py` |
| UX20 | **Not tested** | Needs a physical iPhone |
| UX21 | Reviewed, no change | Existing Loadouts, Studio and optimizer tests. Workflow work belongs to 05L |
| UX22 | Partial | Manifest fix unverified behind Access. Stylesheet cause unknown |
| UX23 | Done (existing) | Account, sign-in and read only tests unchanged |
| UX24 | Done for Armor Triage | Table below. Other pages not measured |
| UX25 | Partial | Dialog focus and names tested. No contrast audit, zoom, reduced motion or device pass added here |
| UX26 | Unchanged | No new shipped file, `pages.yml` and the key guard untouched. Rollback below |

## Performance

Armor Triage, synthetic armor, headless Chromium 153, 1440x900, warm file load, no throttling, this one desktop.
Before is the ported patch (`af4fed5`, which differs from `main` only in phone rules and a test). Times in ms; 60
samples each for render, open and close, 3 for load. These are lab numbers, not field responsiveness.

| Pieces | Build | render p50 / p95 | open panel p50 / p95 | close p50 / p95 | load median |
|---|---|---|---|---|---|
| 300 | before | 26 / 37 | 44 / 48 | 4.6 / 20 | 229 |
| 300 | after | 26 / 36 | 42 / 47 | 5.0 / 13 | 231 |
| 1,500 | before | 55 / 71 | 125 / 163 | 17 / 23 | 301 |
| 1,500 | after | 54 / 66 | 132 / 164 | 18 / 25 | 307 |
| 3,000 | before | 57 / 84 | 269 / 293 | 33 / 40 | 389 |
| 3,000 | after | 56 / 75 | 268 / 300 | 33 / 42 | 388 |

- A first run showed panel open about 35 percent slower at 1,500 and 3,000 pieces. Cause: the scroll lock set a custom
  property on `<html>`. Fixed; the table is after the fix.
- Unchanged and above the 50 ms goal: redrawing 600 cards, and opening a panel whose compare table holds every duplicate
  (the synthetic worst case puts all pieces in one group). Long tasks occur in both builds at 1,500 and up.
- Memory, phone CPU and network were not measured.

## Open items

| Item | Why | Needs |
|---|---|---|
| Cloud sync restores itself on a new device (**not implemented**) | Consent is stored only in each browser and the server has no consent field. Owner decision, Dec 4 2026: deferred to the Cloudflare production migration milestone. 05K.1 adds no sync schema, endpoint, cross origin workaround or production architecture change. Existing sync, status wording, Needs attention notices, saved builds, notes, tags, consent choices and account isolation stay as they are | Design it in that milestone: a server consent record (schema migration and endpoints) or a one tap restore prompt; an opt out must hold on every device and empty local data must never overwrite cloud builds |
| Lost Sector entrance map | No verified coordinates or art with usage rights | Verified source and permission |
| Stylesheet missing, "Save as new build" unclickable | Not reproduced to a cause. Candidates, unproven: the test server's small listen backlog under load; in an unstamped local service worker build a failed `?v=` request can fall back to a cached page. No player report | A narrow follow up that logs the failed request. No change made |
| Manifest behind Access | The attribute is in place and tested locally only | Approved staging deployment |
| Physical iPhone and a second mobile browser | Not available here | Owner |
| Follow-ups kept apart | Delayed Roll Intelligence sync; 11 tests that read public GitHub data | Separate operational work |

## Owner acceptance plan (after an approved staging deployment)

1. Confirm the staging build identity and that in-game changes are off.
2. Desktop: open a protected armor piece marked Trash. Card and panel must both say to keep or review it.
3. Desktop: switch Compact and Grid on My Weapons, reload, check it is remembered.
4. Phone: header, menu, a weapon panel and an armor panel; close button reachable.
5. Today on the phone; Tower on a wide screen.
6. Settings: Faster game data shows its state; unticking asks first.
7. Browser console on staging: no manifest CORS error.

## Handoff to 05L

- Reuse `dialogA11y`, `pageLock`, `uiConfirm`, the picker, `StatView`, `.seg`, and `invViewSwitch` for any card grid.
- Keep actual stats and targets apart as now; do not total targets.
- Build workflow, template lifecycle, mod and energy conflicts, artifact and slot round trips were not touched.
- Sync consent stays per browser until the Cloudflare production migration milestone (owner deferral above).
- Large compare tables and 600 card redraws are the known slow spots.

## Rollback

Revert the pull request's commits (or the single merge result) and let Pages redeploy. No data migration, schema or
stored value changes: `invView` is the only new key and older code ignores it.
