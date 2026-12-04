# Game data operations (05K)

## Today (after this PR, if merged)
There is nothing to run. Browsers read Bungie's manifest and content files directly, as before.

- A player with odd or missing item names: Settings, re-download. It forgets item names, saved tables and chunks, not tags, notes or builds.
- Rollback: revert the merge commit. Older pages read `manifestArmor` as before; the extra `defTable:*` records are ignored. A browser whose `manifest2` was removed downloads the names once.

## Slim data tool (local only)
```
node tools/manifest/release.js build --items <DestinyInventoryItemDefinition.json> --manifest <version> --out <folder outside the repo>
node tools/manifest/release.js verify --out <folder>
node tools/manifest/release.js rollback --out <folder>
```
- Publish order: files, `release.json`, read back and verify everything, then `current.json` by rename.
- Refused: another publisher holding `publish.lock`; the pointer having moved since the build started (compare and set); a candidate with more than 10% fewer plugs; a published file name with different bytes.
- Retention: current and previous releases; older ones are removed after 7 days.
- A leftover `publish.lock` after a crash is removed by a person, after checking no publisher is running.
- Rollback points `current.json` at the previous verified release. Browsers pick it up on their next catalog read; one that already holds a matching release keeps working.

## Before any publishing is wired up (all need approval)
1. Owner decision on redistributing Bungie definitions.
2. Where it runs. The roll intelligence workflow already reads the manifest, but 05J.1 owns its scheduling and recovery; add a step there only in a reviewed change, never a second scheduler. The compare and set above is a file system rule: a git branch publisher needs its own check that the branch has not moved.
3. `pages.yml` copying `data/v1/` into the site, and `dataBase` in the written `config.js`.
4. Staging build copying the same files.
5. A short GitHub Pages cache means a pointer can be read stale for about ten minutes; readers refuse a release of another manifest version, so the effect is the per hash fallback.

## Owner diagnostics
No dashboard panel was added: there is nothing server side to report while publishing is off. The Command Operations console is unchanged.
