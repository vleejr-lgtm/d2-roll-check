# Authentication and sessions

## Website (production, unchanged by 05I except removal of an unused refresh path)

Public Bungie OAuth client. The browser holds `{token, exp, bnetId}` for about an hour; no refresh token. Renewal sends
the player through Bungie again. The `state` value is built with `Math.random` (known, to be replaced).

## App worker (not deployed)

One authentication path: Bungie's authorization code flow run by the server with a **confidential** client. The app has
no passwords and issues no second factors; account protection is Bungie's.

| Step | Rule |
|---|---|
| Start | same origin `POST /auth/login`; 30 per minute per hashed address |
| State | 256 bit, stored hashed, bound to a `__Host-d2rc_pre` cookie, 10 minutes, consumed by one delete |
| Callback | code exchanged once with the client secret; no retry |
| Identity | memberships read with the new token; the Bungie id must equal the token's `membership_id` |
| Account | cross save, else primary, else the only one, else the player picks |
| Return | only a path matching the app's own page pattern |
| Failure | back to the app with `reason`: `state`, `denied`, `code`, `exchange`, `identity`, `no_destiny` |

No scope, redirect address or PKCE is sent: Bungie documents none. Unverified against Bungie: PKCE support, token
rotation, error shapes during maintenance, whether a new sign-in cancels older refresh tokens.

| Session | Trusted device | Other |
|---|---|---|
| Idle limit | 14 days | 12 hours |
| Absolute limit | 90 days, never beyond Bungie's refresh expiry | 24 hours |
| Cookie | persistent | browser session |

- Cookie `__Host-d2rc_s`: HttpOnly, Secure, SameSite=Lax; only its hash is stored. A new id at each sign-in.
- Every API call needs `X-D2RC-CSRF`; changes need the exact Origin.
- No limit on the number of sessions per account.
- A sign-in is "fresh" for 15 minutes; disconnect, delete and the dashboard require it.
- Sign out ends this session; sign out everywhere ends all; revoke ends one device. None of these removes the app's
  authorization at Bungie (bungie.net, Settings, Accounts and Linking).
- 90 days is the target under Bungie's limits and was only simulated.

Token refresh rules, including crashes and unknown outcomes: `05i-checkpoint-2.md` section 3. A refresh token is sent
at most once, except after a database restore without the post-restore script (`disaster-recovery.md`).

Admin access: `admin-operations.md`.
