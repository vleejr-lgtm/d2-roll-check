# Armor Triage "Could not load mods: Origin header does not match the provided API key" (05J, Dec 2 2026)

Status: root cause found by code reading; mitigated in the app; no key, CORS, Bungie application or credential change was made.

## Root cause
Cloud mode (staging) splits Bungie traffic in two:
- Profile, item, vendor and membership reads go through the Worker (`/api/bungie/*`). The Worker uses the server held key and sends no Origin header, so Bungie accepts them.
- Public manifest and definition reads (`ent` / `entMany`, used by `loadMods` for armor mod definitions) are made by the browser directly, with the site's public key and the page's Origin.

Bungie checks the key's Origin Header setting against the page origin. When the key used in the staging build does not list the staging origin, Bungie answers ErrorCode 2108 with "Origin header does not match the provided API key". Profile reads still work, so the page loads and only the mods list fails. Legacy armor and Armor 3.0 use the same `loadMods` path, so both are affected equally.

## What changed (app only)
- `core.js` `bungieError`: recognises code 2108 / the message, shows a plain sentence naming the host and telling the user to tell the app owner, keeps Bungie's own wording in Details (`e.details`), marks `e.originBlocked`.
- `ent()` keeps its original bounded retry for an origin refusal: one retry after 1.5 s (two requests per definition); other transient Bungie errors (throttling, busy) keep up to three attempts (0, 1.5 s, 4 s). This was briefly changed to no retry and restored, because `tests/e2e_retry.py` requires a transient refusal to recover. A refusal that persists ends after at most two requests per definition (there is no long retry loop; `e2e_armor_mods_origin.py` bounds it) and then shows the plain message. `entMany` records misses and `entFailed(out)` reports them, so an empty list is never shown as success.
- `armor.html`: "Could not load mods." with Details and a Try again button (`#dModsRetry`).
- No key is ever shown. Regression test: `tests/e2e_armor_mods_origin.py`.

## Owner decision needed (nothing was done)
A. **Selected by the owner (Dec 2 2026); the owner inspects the developer portal separately.** Check the Bungie application used by the staging build: its Origin Header must include the staging origin. Owner action in the Bungie developer portal.
B. Not selected, not implemented. Would be: a Worker side definition read route (new route and deploy), so the browser never needs the keyed direct read.

## Audit of other callers
`ent` / `entMany` callers elsewhere (roll card, optimizer, Studio, Tower, Loadouts) still log a console warning and continue with missing names or icons; they fail soft and are not affected by this change. They hit the same refusal on the same origin until A or B is done.
