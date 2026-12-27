# Cloud sync (app worker)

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

## What each state means
"Synced" is said only when every record of this device is in the cloud, apart from those you chose to keep here. Anything else has its own name:

| State | Means | What happens next |
|---|---|---|
| Synced | nothing of this device is missing in the cloud; records you chose to keep here are counted | |
| Waiting to send | changes are not sent yet | the page tries again by itself, after a minute and then less often |
| Waiting, not all sent | the server asked to wait: a limit, or no room for new records. Deleting saved builds still works when there is no room | receives as usual, asks for nothing before the time (never more than 25 hours), then goes on when the app is open |
| Not all synced | the server does not take some records (too large, too many, not storable) | they stay on this device with the reason; tried again when you change them or ask for it. The cloud keeps the version before |
| Not confirmed | it is not known whether some saved builds arrived | they stay here; upload them as a copy if your other devices do not show them |
| Gear not read yet | this browser has tags or notes, but has not read the account's gear, so it cannot tell which belong to it | goes on after My Weapons or the Vault was opened |
| Offline, Sign in again, Sync problem, Conflict | as named | nothing is lost on this device |

A refusal that stored nothing leaves no doubt about a record. A lost answer does: the same operation is sent again under its own id,
and the server applies it once. After old deletions were removed from the account, a missing build may have been deleted on another
device, so it is not sent again without you. Tags, notes and preferences are never deleted, only emptied, so they always go again. Changes made during a run go in the same run, a few times; the rest is shown as waiting.
The panel draws every fact from its own number (conflicts, waiting, refused, older version kept, not confirmed, gear not read), so one
state never hides another. While a run goes on it shows how many changes are left, and the buttons stay where they are.
Tests: `tests/cloud/states_tests.mjs`, `tests/e2e_cloud_states.py`.

## Which sync rules a page follows (measurement only)
The page sends one fixed digit with its sync requests, `X-D2RC-Sync: 2`: the number of the sync rules in `cloud/cloudsync.js`, the same
for everybody. A tab that was never reloaded sends none. `worker/app/src/protocol.js` counts, after sign-in, the requests to
`/api/sync/state` without it ("old") and with it ("current"), two numbers for each UTC day for everybody together, at most 200 and 20.
No account, session, address, browser, build or time of a request is kept with them. Nothing is refused or answered differently.

- **They are requests, not people, devices or tabs**, and "none recorded" does not prove that no old page is open. A sign-in does not end
  an old tab either: signing in again in another tab of the same browser lets it go on.
- **At the limit the number stops, so read it as "at least".** "200 or more" old requests can be 200 or 20,000, from one busy tab or from
  many players. Two days at the limit cannot be compared: a fall from 20,000 to 300 looks the same. Only values under 200 show a trend.
  "20 or more" current requests says that there was ordinary traffic and nothing else, so old and current must never be divided to get a
  share. With fewer than 20 current requests the day was quiet, and a low old number says little.
- The count is no gate. Whatever it says, a later rule for uploads has to stop old pages by itself, before they send anything.
- **Kept:** the daily cleanup moves a finished day into the security log (type `sync_requests`, no account), where it leaves after
  `AUDIT_DAYS` (90 days). That is long enough to see seasons of rare players and needs no second rule for deletion.
- **Shown** only on the owner's page, Cloud Sync, apart from the security events.
- Released together with the sync states above: pages with those states but without the digit would count as old.

Test: `tests/cloud/protocol_tests.mjs`.
