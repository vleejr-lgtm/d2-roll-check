# Deep Scan: read only live component probe plan

> Dec 7 2026: written before the 05L release. Before any authorized run, check the script's preconditions against current main and run its offline tests again.

**Status: PLAN ONLY. NOT EXECUTED. Do not run until the owner authorizes in writing in chat.** Owner decision Dec 6 2026: the plan is provisionally acceptable; the run waits until 05L staging acceptance is finished and the owner has reviewed the exact script. Part of PR 88 (issue 87), research only.

The exact script (revision 2, after owner review) is drafted in `docs/deep-scan-live-probe-script-DRAFT.md` with offline tests (not run). The owner authorizes the exact revised text separately. The probe verifies response shapes only; it cannot prove the effects of native loadout writes.

## 1. Purpose

Confirm the real shape of profile components the audit could not verify from documentation (104, 202, 204, 700, 800, 900, 1100, 1300, 1400 and the unvaulting related manifest entries), so DS-0 can be sized. No feature depends on it yet.

## 2. Rules

- One run, on the owner's own account, started and watched by the owner. No schedule, no polling, no retry loop.
- Read only. No call to any `/Actions/` path, no `POST` except the OAuth token exchange the app already performs, no call that changes state. The in app guard (`bungie()` refusing `/Destiny2/Actions/`) stays on; the probe does not enable Allow In-Game Changes.
- Permissions: Bungie OAuth scopes are set on the application registration, not chosen per request. The app already uses `MoveEquipDestinyItems` for transfers (docs/apply-god-perks.md, docs/apply-loadouts.md), so the probe token may carry it. The safeguard is therefore not the token, it is that no `/Actions/` path is called, the core.js `bungie()` guard that refuses `/Destiny2/Actions/` while Allow In-Game Changes is off stays on, and the probe adds no scope and never requests `BnetWrite` or `AdvancedWriteActions`. The registered scope list is checked by the owner before the run.
- A dedicated probe script outside the shipped app, or the browser console on a signed in local page; the script writes nothing to app storage itself and adds no code to the repository (reads through `bungie()` have the side effects listed in the script draft).
- Local origin only (`https://localhost:8443/`, key checked against the table in CLAUDE.md; never cross keys). On staging the browser holds no Bungie token in cloud mode (05I), so a console probe there would have to go through the worker's gated proxy; that path is out of scope for this plan and would need its own plan and approval. The probe uses the owner's existing local session; nothing is typed, stored or printed.

- **Allow In-Game Changes must be off for the account before the run.** The 05H default turns it on for an account with no earlier state, and the `bungie()` guard only refuses `/Actions/` paths while it is off. The owner confirms `html.gc-ro` is set on the page before the run.
- **Every Bungie Platform request goes through core.js `bungie()`.** No raw `fetch` to the Platform API, because nothing guards one. The single exception, named in the script draft: one `GET` of the manifest's public `DestinyLoadoutConstantsDefinition` file (exact path pattern, no key, no cookies) to read the slot limit.

## 3. Calls, components and expected data

| # | Request | Components | Expected (from OpenAPI, unverified live) |
|---|---|---|---|
| 1 | `GET /Destiny2/Manifest/` | none | version, `jsonWorldComponentContentPaths`; compare table list to the saved inventory (98 tables) |
| 2 | `GET /Destiny2/{type}/Profile/{id}/` | 100 | profile summary and character ids |
| 3 | same | 104 | profile progression: artifact and checklists shape |
| 4 | same | 202 | character progressions: ranks, factions, milestones |
| 5 | same | 204 | character activities (lost sector, featured activities) |
| 6 | same | 700 | presentation nodes (seals, titles, Triumph tree) |
| 7 | same | 800 | collectibles (owned state flags) |
| 8 | same | 900 | records: Triumphs, objectives, seal state |
| 9 | same | 1100 | metrics |
| 10 | same | 1300 | craftables |
| 11 | same | 1400 | social commendations |
| 11b | same | 206, joined in memory with 201, 205 (and 102) | in-game loadouts: slot count, and whether any artifact or perk selection fields are present (see change log row 29) |
| 12 | `GET /Destiny2/{membershipType}/Account/{destinyMembershipId}/Stats/` | n/a | lifetime stats shape (only if 07 extended is still wanted; path from `openapi-endpoints.csv`) |

Component numbers are the spec's `DestinyComponentType` values: 104 ProfileProgression, 202 CharacterProgressions, 204 CharacterActivities, 206 CharacterLoadouts (added, to check the 20 slot count and artifact data), 700 PresentationNodes, 800 Collectibles, 900 Records, 1100 Metrics, 1300 Craftables, 1400 SocialCommendations.

Calls 3 to 11 are issued as three requests of at most four components each, to keep each response small. Total: about 6 requests.

## 4. Rate and volume limits

Bungie documents no numeric limit and an acceptable use rule of no unreasonable load. The probe: sequential requests, 1 second apart, at most 10 requests in total, honouring any `ThrottleSeconds` or `Retry-After` and stopping on `ErrorCode` 36, 37, 38, 51 or 1672 with no retry. No new key, no parallelism, no background repeat.

## 5. Redaction and handling

Raw responses are never saved, committed, pasted into chat or posted anywhere. The probe records only: HTTP status, `ErrorCode`, top level key names, per component whether the key is present, array lengths and object key counts, value types, and hash counts. Never recorded: access tokens, cookies, membership or instance ids, Bungie names, character ids, item or record values, or any account data. Output is a small JSON of shapes and counts, reviewed by the owner before it is stored under `docs/evidence/deep-scan/`.

## 6. Stop conditions

Stop and report on: Allow In-Game Changes on, `html.gc-ro` missing, any request not sent through `bungie()`, any unexpected `/Actions/` path in the call list, any scope request beyond read, any 5xx or throttle answer, any response that contains data the redaction rule cannot safely summarize.

## 6b. Evidence rules (owner, Dec 6 2026)

No credentials, tokens, account identifiers or raw profile responses may be captured in evidence. The script prints and stores only counts, booleans, value types and key names, as described above; the script itself is shown to the owner for review before any run, and the output is reviewed before it is committed. If a field cannot be summarized safely, it is dropped, not masked.

## 7. What authorizes it

A message from the owner in chat saying to run the probe, after the owner has reviewed the exact script and 05L staging acceptance is finished. Silence, a merged PR, or approval of the roadmap does not authorize it.
