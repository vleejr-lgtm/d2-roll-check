# Cloud sync (app worker, not deployed)

Local first: the browser's own storage is the working copy. Sync is **off** until the player turns it on and sees a
preview. Design detail and evidence: `05i-checkpoint-2.md` sections 4 and 5, `05i-checkpoint-3.md` section 2.

## What syncs

| Kind | Id | Largest record | Per account | Source in the browser |
|---|---|---|---|---|
| `build` | build id | 64 kB | 500 | saved builds |
| `tag` | item instance id | 1 kB | 5,000 | tags, owned copies only |
| `note` | item instance id | 8 kB (2,000 characters) | 5,000 | notes, owned copies only |
| `setting` | `rollPrefs`, `optSettings` | 16 kB | 20 | preferences |
| `search` | search id | 1 kB | 200 | archived searches, **opt in** |

Never synced: inventory, manifest, tokens, import files, the import journal, in-game change switches, caches.

## Protocol

| Item | Value |
|---|---|
| Pull | 50 records per page, by change number |
| Push | up to 50 operations and 512 kB; the browser sends at most 25 records or 32 kB |
| Rate limits per session | 240 pulls, 60 pushes per minute |
| Concurrency | each operation names the revision it changed; one guarded database batch |
| Repeats | operation ids applied once |
| Deletions | empty record 180 days, then a hash that blocks the id until account deletion |
| `floor`, `epoch` | a device that missed purged deletions must read everything again; deleted or restored cloud data starts a new epoch and devices stop syncing |

Results per operation: `ok`, `conflict` (both versions kept until the player chooses), `gone`, `invalid`.

## When it runs

After sign-in, when the page becomes visible, when the network returns, after a local change, and **Sync now**. No timer
runs while idle. A first upload of more than about 1,500 records reaches the push limit, stops, and continues at the
next of these events.

## Safety

Protection of exact items is added before data that needs it is written and released only afterwards. One tab syncs at a
time. A run stops if the account changes. Records deleted elsewhere are removed here only if unchanged here, and the
removed version is kept. Tags and notes are emptied, never deleted.

## Limits

A record saved by a newer app version stops a device's pull with an error. Many pushes at the same moment for one account
can answer 503 and retry. Not tested across real devices or browsers other than Chromium.
