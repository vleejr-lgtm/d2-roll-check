# 05K release readiness

Draft PR, not merged, not deployed. Engineering notes, not legal advice.

## Owner decision recorded (Dec 4 2026)
Local manifest optimization is on by default for eligible desktop browsers, with the memory safeguards. Trimmed definitions are not published and no R2 is provisioned.

## CodeQL alert 34 (prototype polluting assignment)
**Path.** A message to `gamedata.worker.js` (`ev.data.hashes`) chose which entries were read; the answer's keys were then assigned one by one to a new object (`part[k] = defs[k]`). A definition file can also carry an own key named `__proto__` (`JSON.parse` creates it), so "is it an own key" did not stop it. The page merged replies with `Object.assign`, where such a key replaces the object's prototype, and inherited keys could then have been saved as `ent:` records. `Object.prototype` itself was not reachable. Messages come from this page only and files from Bungie, so no practical exploit is known.

**Fix.** One test, `isHash` (a whole number up to 2^32-1), for every property name taken from outside. The worker validates the whole request (`readRequest`) and answers with `[hash, definition]` pairs. The page merges pairs through a `Map` and refuses a reply in another shape, falling back to per hash reads. Tables, item names, set names and trimmed fields follow the same rule. `tools/intel/sync.js` (Node, CI) was read: it assigns manifest keys to plain objects with no write below an outside key, and was not changed. All keys of the 18 real tables pass `isHash`; all 14,536 trimmed plugs are unchanged.

The in-game loadout loader merged whole parsed name, icon and color tables with `Object.assign`, the same class of problem in older code. It now uses `mergeByHash`, which builds a new object from hash named entries only.

## Where the local copy is made
All of these must hold: the browser reports at least 4 GB of device memory; it does not say it is a phone; the screen's short side is at least 600; no data saver or cellular or 2G or 3G connection; at least 400 MB of storage room is known to be free; the Settings switch is on; 150 or more plug definitions are asked for at once. Anything unknown counts as no.

| Case | Result | How it was checked |
|---|---|---|
| WebKit desktop, iPhone and iPad emulation | per hash reads, no item table | Playwright WebKit on Windows, by hand (not Safari on a device) |
| Chromium as a Pixel 7 | per hash reads | Playwright emulation, by hand |
| 2 GB, memory not reported, phone, phone asking for the desktop site | per hash reads | `tests/e2e_gamedata.py` |
| Firefox | per hash reads expected (it reports no device memory) | **not run**: Firefox is not installed |
| Worker cannot start or answers wrongly | per hash reads | `tests/e2e_gamedata.py` |
| Desktop Chromium | copy built | tests and benchmarks |

An Android tablet or a desktop touch device that reports enough memory is eligible.

## Your own data
- The worker can write only public data keys (`isPublicKey`); it refuses any other. Builds, tags, notes, preferences, import archives and sync records use other keys. Tested: build, full storage, removal and re-download leave them as they were.
- A build that fails while storing removes the parts it wrote. A full disk leaves per hash reads and a note not to retry for a day.
- **Browser eviction (limitation).** All of this site's storage is best effort. A browser short of disk space may delete the whole site's data at once, including builds, tags and notes. The copy adds about 51 MB (before compression), and the saved tables about 25 MB, to that same storage. The app does not ask for persistent storage (`navigator.storage.persist()`); that is a possible follow up. Back up all on Loadouts is the protection that exists today.

## Memory, interruption, versions, cleanup
- Measured peak: about 220 to 260 MB more browser memory for a few seconds. This is a measurement on one desktop, not a guaranteed ceiling. The data held is bounded: 4 MB per entry, 700 million characters read, 60,000 plugs and 200 million characters kept (the real table: 14,536 and 67 million).
- Interrupted or stalled download (180 s limit), truncated or odd shaped file: nothing is stored.
- A tab closed while parts are being stored: no record names them, so they are not used; the next build or a removal overwrites them. There is never more than one copy.
- A new item table path: the old copy is not used and is replaced at the next build. On a browser that can no longer build, an old copy stays until removed in Settings.
- The worker stops after 15 quiet seconds (tested) and after 200 s without an answer.

## Turning it off
Settings, Data & Privacy, "Faster game data": the switch (localStorage `localDefs` = `0`) stops building and reading and removes the copy. "Remove the copy" deletes only the plug copy; a build running in another tab finishes first and is then removed. A tab already open may build once more from a request it had already sent. Site wide: see below.

## Turning it off for the whole site
`config.js` with `localDefs: false` stops the copy being built or read. Nothing new is provisioned; both builds write that field.

| Where | How | Takes effect |
|---|---|---|
| Production (Pages) | the owner sets the repository variable `D2RC_LOCAL_DEFS` to exactly `off`, then runs Deploy site by hand on main | after the deploy; the Pages CDN can serve the old `config.js` for about 10 minutes, and open tabs keep the old setting until reloaded |
| Staging | rebuild with `build-staging-site.ps1 -Build <id> -LocalDefsOff`, then deploy | after the deploy and a reload |

Unset or any other value leaves it on. Deleting the variable and deploying again turns it back on. The staging build refuses any value but `off` (`build-site.mjs --local-defs off`).

What it does **not** do:
- It deletes nothing. A copy already in a browser stays (about 51 MB), unused, until "Remove the copy" there or the browser evicts it. Settings then reads "Turned off for this site" and the box is locked; your own choice is kept.
- Definitions already answered from a copy were saved one by one, like Bungie's per hash answers, and are used until Bungie publishes a new manifest version. Neither switch clears them.
- A copy left in place is used again if the switch is turned back on, while the item table path is unchanged. If its contents were the problem, it has to be removed in each browser.
- It covers the plug copy only. The shared item names download and the small whole tables stay.

A code rollback is separate: see `production-setup.md` 9.7 (both environments; the check comes first, never raw Wrangler). Neither cleans a browser.

## Bungie notice (applied, owner approved Dec 4 2026)
Source: Bungie.net Terms of Use, "Game Content Usage Rules", https://www.bungie.net/7/en/Legal/terms (read Dec 4 2026, body dated April 1, 2024). Shared content must include this notice, which Settings, About & Credits now carries word for word:

> © Bungie, Inc. All rights reserved. Destiny, the Destiny Logo, Bungie and the Bungie logo are among the trademarks of Bungie, Inc.

The rules also say such use must be non commercial with no advertising or subscription revenue. The repository README and the `intel-data` README do not carry it (not part of this change).

## Audit of the published intel-data snapshot (nothing changed or deleted)
Published on the public `intel-data` branch and, except `known.json`, on the live site under `intel/`. Snapshot `20261129-0148-31ac7b`.

| Content | Extent |
|---|---|
| Weapon names, types, frame names with item hashes | 1,913 weapons (1,075 distinct names, 17 types, 32 frames) |
| Perk names in picks and estimates | 289 distinct |
| Perk description text | none verbatim (6,281 long item and perk descriptions checked); `known.json` holds 12 character fingerprints for 1,556 perk hashes |
| Icons, images, Bungie content paths | none |
| Bungie article titles and links | in the review notes |
| Whole definitions, stats, sockets | none |

The names are API data. The picks, scores and curator names are not Bungie's (they come from community lists and this project's engine; each list's own terms are tracked in `intel/sources.json`).

Recommended, in order: (1) add the notice above (done in the app); (2) put the snapshot in the same written question to Bungie as slim data; (3) only if Bungie objects, publish hashes in place of names and let each browser name them from its own copy (a schema change in the sync and the app). Do not delete published data before that answer.

## Loadout name field (fixed with this release)
`e2e_interop.py` failed once on its first attempt in two CI runs of this branch. Cause: the Loadout Studio redraws as definitions arrive and did not give focus back to the name field, so typing during a redraw was lost and the build was saved under its default name. The defect dates from 05H and reproduced on `main`; this branch made CI hit it more often. `studioview.js` now keeps focus and the whole selection in every field across a redraw; `tests/e2e_studio.py` forces a redraw while typing. No timeout or retry changed.

## Performance targets: blockers and limitations
**Release blockers (proposed):** none of the measured performance targets. The blockers are correctness and safety checks: CodeQL alert 34 closed, CI green, and the staging checks below.

**Documented limitations (proposed for acceptance):**
- Cold Optimizer on browsers without the local copy: about 15.7 s against a 15 s target. Unchanged from before this work.
- Vault search and long tasks at 4x CPU slowdown still miss; both are better than before.
- Item names on a next visit 3 to 7 percent slower; two cold pages at 4x CPU 6 percent slower.

**Minimum remaining measurements before 05K can be called complete:** cached page navigation p95 (target 100 ms) and warm app startup (1 s) with cached inventory display (500 ms), best taken during staging acceptance; one real phone.

## Shortest staging acceptance (needs your approval to deploy; nothing was deployed)
1. Build with `tools/deploy/build-staging-site.ps1` (it refuses a wrong key), deploy by the usual staging runbook.
2. Desktop Chrome or Edge, signed in: open Armor Optimizer. No console CSP errors; Settings shows "A copy is saved."; Command Operations, Browser Diagnostics, Game data shows one build.
3. Compare one armor mod cost, one weapon's stats and one Tower vendor name with the live site.
4. Settings: switch it off, reload. Optimizer still works; saved builds, tags and notes are there.
5. One phone: Optimizer opens and Settings reads "Not used on this browser or device."
