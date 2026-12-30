# Incident response (05I)

One person (the owner) detects, decides, acts and communicates. There is no on call cover. The app is live on Cloudflare
Workers. The switches below **have not been rehearsed** on the live app; check a command against current Wrangler documentation. Before any `wrangler` command: `$env:WRANGLER_SEND_METRICS = 'false'`.

## Severity

| Level | Examples | Start within |
|---|---|---|
| S1 | tokens or keys exposed, another player's data seen, unwanted in-game change, hostile code published | at once |
| S2 | sign-in or sync broken for everyone, data loss risk, quota exhaustion | same day |
| S3 | one feature broken, no data risk | 7 days |

## Steps for every incident

1. Write down the time, what was seen and by whom, in a private note. Never copy tokens or player data into it.
2. **Contain** (switches below). 3. Preserve evidence: export events and note the Time Travel timestamp.
4. Find the cause. 5. Fix, test, review, release. 6. Tell affected players what is known. 7. Write a short review:
cause, impact, what changes.

## Containment switches

| Stop | How |
|---|---|
| The whole API (pages still load) | set `TOKEN_KEY_CURRENT` to `0` and deploy: every request answers 503 `not_configured` |
| In-game changes | **First: the write switch**, console, Cloudflare Workers, Write control, **Turn all changes off** (or the database command in `write-control.md`). No deployment; a change already on its way is not cancelled. It exists from the first release that contains it. **Second:** `WRITES_ENABLED = "false"` and a deployment (`"false"` on the live app today, `"true"` on the test environment) |
| The dashboard | remove `ADMIN_BNET_IDS` or the Access settings |
| Every session | `DELETE FROM sessions` on the database |
| Every stored token | run the grant and session lines of `worker/app/ops/post-restore.sql` |
| The website | go back to an earlier Worker version (`disaster-recovery.md`, "Roll back a release"), or take the address offline in the Cloudflare dashboard. **Reverting `main` does not change the live site**; GitHub Pages is retired |
| Automation | disable the workflow on GitHub |

## In-game changes: what to do

1. Turn the write switch off.
2. Look at Write control: unfinished changes and changes without a clear answer. Look at Cloudflare's metrics for requests stopped for CPU.
3. Ask the players concerned what happened in the game. The app cannot see that.
4. Only then press **I checked these**, and open the switch again when the cause is understood.

## Scenarios

| Scenario | Actions |
|---|---|
| Bungie client secret exposed | rotate at the Bungie application page; update the secret; clear every grant and session; players sign in again |
| Token key exposed (with or without a database copy) | stop the API; add a new key and make it current; remove the old key; clear grants and sessions. If the database may have been copied, tell players and advise removing the app at bungie.net, Accounts and Linking |
| Hash key exposed | replace it; old event actors no longer match |
| Database copy exposed | as for the token key if keys may be exposed; tell players their builds, notes and account ids were readable |
| Suspected account takeover | ask the player to sign out everywhere and review Bungie account security; delete their sessions and grant |
| Script injection | stop the API or revert the release; clear sessions; fix and add a test |
| Cross account access | stop the API; identify affected accounts from events; notify; fix with a test |
| Repository or GitHub account compromise | revoke tokens and sessions on GitHub, rotate repository and Cloudflare secrets, review recent commits, workflows and deploys, redeploy a known good commit |
| Cloudflare account or deploy token compromise | revoke the token, rotate every Worker secret, review Workers, D1 and Access configuration |
| Leaked secret in the repository | rotate first, then remove from history; a public repository must be treated as read |
| Quota exhaustion or flood | find the account in events; delete its sessions; tighten limits; consider an allow list |
| Bad data published by the roll sync | `operations-runbook.md`, rollback |

## Breach assessment and notification

Within 72 hours of noticing (proposed): what data, whose, from when to when, whether it left the system, whether it can
still be misused. Notify affected players with plain facts and what to do. Whether any legal or provider notification is
required is the owner's decision with advice; this document does not decide it. Report abuse of Bungie credentials to
Bungie.

## Exercises (proposed, none held)

Twice a year, in staging: one restore with the recovery procedure, one key rotation, one tabletop of a leaked secret.
Record date, result and follow ups.
