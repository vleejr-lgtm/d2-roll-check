# 05K.1 Player UI/UX modernization

Status: merged (PR 85, main `78c613999e294d85f126d05d473203ac1fefdc4f`) and deployed to GitHub Pages on Dec 4 2026. The
acceptance items below describe the state during the milestone; incomplete device and artwork checks remain open. No legal
clearance is claimed for the artwork.

- Base: `main` at `b3054d79f0a465329f51dcc266cc9768ce5faec4`.
- Branch: `feature/player-ui-ux-modernization`. The exact tested head and its checks are recorded on the pull request.
- No new framework, dependency, service, storage backend, schema or game write. No scoring, optimizer, sync, auth or
  protection rule changed.
- New shipped files: ten banner images under `assets/brand/banners/` (see Artwork and icons).
- New stored value besides `invView`: sessionStorage `vOverview` (Vault overview open or closed, this tab only).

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

### Visual modernization (owner findings added during the milestone)

| Area | After |
|---|---|
| Shell and Home | Original line icons shared by the sidebar and Home cards, gold active row, cinematic Home, Guardian status with class symbols. Home no longer shows a Cloud Sync row; sync appears under Needs attention only when action is needed |
| Filtering | Shared pieces (`fbActive`, `fbEmpty`, a phone sheet for More filters): search first, removable active filters, Clear all, empty states with a way out. Same matching and counts |
| Page heads | Compact eyebrow and title on functional pages; banners only on Today, Tower, Vendors, Loadouts and Shaders |
| Characters | Emblem, stats and gear first; the account inventory follows the gear in One character view. An empty postmaster is one line on phones |
| Import | Three step guide (choose, preview, import) that follows the preview state |
| Settings | One surface per section |
| Build crafting | Class symbols, card action hierarchy, Studio section tabs and stat goal tiles, result stat tiles, lighter dual sliders. The text input rules had been boxing the two range inputs and pushing the thumbs off the track |
| Overlays | One edge and surface for item panels, confirmations, roll cards and the selection sheet. Notices stay above the Studio action bar and the optimizer toolbar (measured at six sizes) |

## Artwork and icons

- Banners: owner supplied fan concept art (the artwork package, not committed), copied as WebP, 39 to 113 kB each. Only
  the variant for the viewport is requested. Decorative only (empty alt), titles and controls are HTML. It is not Bungie
  art and not an accurate map. **Provenance review before public deployment is pending the owner; pushing this branch to
  the public repository already publishes the files.**
- Dec 4 2026, owner decision: emblems resembling the Destiny logo were painted out of `tower-desktop`,
  `shaders-desktop` and `shaders-mobile` (a script that fills from the surrounding pixels, with added grain; no
  generative tool; no replacement symbol). Same names, sizes and byte limits. The other banners and the screenshots are
  unchanged. Earlier versions remain in the public history.
- The fan concept art is unofficial and still shows franchise scenery and characters. The footer notices state this and
  non affiliation with Bungie; they grant no right, and no legal clearance or Bungie endorsement is claimed.
- Home art `assets/brand/d2cc-guardians.webp` is unchanged from 05J (its rights note in `docs/brand-proofs/README.md`
  still stands).
- Icons: original SVG drawings in `shell.js`. The two researched Destiny icon sets give no usable permission for Bungie's
  marks (one is CC0 for its author's own rights only, one has no license), so neither is used. Bungie images that the
  pages already load from the manifest (items, stats, vendors, activities) are unchanged.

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

## Route by route visual matrix

"Full": the page got its own layout work. "Partial": shared system plus targeted changes, with the gap named. Screenshots
are synthetic and sent to the owner outside the repository.

| Route | State | Changed | Not done |
|---|---|---|---|
| Home | Full | Hero, cards, icons, right rail | Official Bungie symbols |
| Today | Full | Banner, summary row, Lost Sector spotlight, week strip, sections | Entrance map; reward art only where Bungie's data has it |
| Tower | Full | Banner, summary tiles, search, map first layout, vendor cards, phone list first | No new vendor art |
| Vendors & Xûr | Partial | Banner, summary tiles, vendor and card surfaces | The filter panel was not rebuilt on the shared pieces |
| Activity Stream | Partial | Timeline rail, unread tint | Header and controls unchanged |
| My Weapons | Partial | Page head, shared filters, card layouts | Cards keep their structure |
| Weapon Lookup | Full | Head, search first, grouped filters, More filters, active filters | |
| Armor Triage | Full | Head, search first filters, phone sheet | |
| Vault | Full | Overview, search and filter layout, empty states | Rows stay a list |
| Characters | Partial | Head, equipment first, stat tiles, slot surfaces | All + vault view only inherits the surfaces |
| Postmaster | Partial | Inherits the shared panel | No own redesign |
| Loadouts | Partial | Banner, class selector, card hierarchy, slots | Workflow unchanged (05L) |
| Loadout Studio | Partial | Section tabs, titled surfaces, stat goals, notes, action bar | Stat icons not checked against live manifest data |
| Armor Optimizer | Partial | Sliders, stat rows, result tiles, toolbar | Same layout and options |
| Shaders | Partial | Banner, gallery cards | Detail dialog unchanged |
| Import & migration | Full | Head and step guide | Preview tables unchanged |
| DIM export | Partial | Page head | Panel unchanged |
| Settings | Full | Section surfaces and head | Controls unchanged |
| Command Operations | Not changed | Reference only | |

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
| UX26 | Unchanged | `pages.yml` already copies `assets/`; it and the key guard are untouched. Rollback below |
| UX27 | Done in emulation | Shared filtering on desktop and phone: `e2e_overflow.py`, `e2e_parity.py`, `e2e_mobile.py` and the page tests |
| UX28 | Partial, awaiting owner | Approved design direction applied; matrix above |
| UX29 | Done with original drawings | See Artwork and icons |
| UX30 | Done | Home Guardian status without Cloud Sync; `e2e_sync_words.py` |
| UX31 | Done except the map | Today; `e2e_today.py`, `e2e_lost.py` |
| UX32 | Done for the layout | Tower; engine and glow semantics untouched |
| UX33 | Partial, awaiting owner | Site wide coverage; matrix above |
| UX34 | Done, provenance open | Banner artwork |
| UX35 | Done in emulation, awaiting owner | Build crafting refinement: Loadouts, Studio, optimizer and layout tests, populated fixtures |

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

Measured again at the end of the visual work, same desktop, `main` base against this branch:

| What | Before | After |
|---|---|---|
| Vault redraw, 798 item synthetic account, 200 rows drawn, 40 samples, p50 / p95 ms | 9.3 / 14.2 | 7.5 / 10.4 |
| Studio and selection sheet targets (`tests/perf_studio.py`, 20 samples) | all met | all met |

Landing pages request exactly one banner, the one for the viewport (Today, Tower, Vendors, Shaders, Loadouts at 1440 px
and 390 px). Banner weight is 39 to 113 kB. Not measured on a phone or over a real network.

## Open items

| Item | Why | Needs |
|---|---|---|
| Cloud sync restores itself on a new device (**not implemented**) | Consent is stored only in each browser and the server has no consent field. Owner decision, Dec 4 2026: deferred to the Cloudflare production migration milestone. 05K.1 adds no sync schema, endpoint, cross origin workaround or production architecture change. Existing sync, status wording, Needs attention notices, saved builds, notes, tags, consent choices and account isolation stay as they are | Design it in that milestone: a server consent record (schema migration and endpoints) or a one tap restore prompt; an opt out must hold on every device and empty local data must never overwrite cloud builds |
| Lost Sector entrance map | No verified coordinates or art with usage rights | Verified source and permission |
| Banner artwork provenance and rights | AI generated fan concepts supplied by the owner; generator and terms not recorded. Owner decided on Dec 4 2026 to remove only the logo like emblems and keep the rest | Fan art and trademark risks stay open, carried to later milestones |
| Visual rows marked Partial | See the route matrix | Owner decision after screenshots |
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

> **Out of date since Dec 21 2026:** a merge or a revert no longer changes the live site. Use `disaster-recovery.md`, "Roll back a release".

Revert the pull request's commits (or the single merge result) and let Pages redeploy. No data migration, schema or
stored value changes: `invView` and sessionStorage `vOverview` are the only new keys and older code ignores them.
