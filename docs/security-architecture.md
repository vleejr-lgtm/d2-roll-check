# Security architecture (05I)

**Status: designed and tested locally. Nothing described under "App worker" is deployed.** Production today is the static
site on GitHub Pages with a public Bungie OAuth client.

## 1. Two deployments

| | Website (production today) | App worker (proposed, not deployed) |
|---|---|---|
| Host | GitHub Pages | Cloudflare Worker with static assets and D1, one origin |
| Bungie client | Public, one hour token in the browser | Confidential, tokens only on the server |
| Sign-in lasts | About an hour | Up to 90 days on a trusted device |
| Data | In the browser | In the browser first; optional sync to D1 |
| In-game changes | By Allow In-Game Changes | Refused by the pages and off on the server |
| Security headers | GitHub's defaults, no CSP | CSP, HSTS, nosniff, referrer policy, frame rules |
| Owner dashboard | None | `/admin/`, closed unless Cloudflare Access is configured |

## 2. Components and trust boundaries

```mermaid
flowchart LR
  subgraph B["Browser (untrusted by the server)"]
    P["Pages and cloud scripts"]
    L[("localStorage and IndexedDB:<br/>builds, tags, notes, caches")]
    P <--> L
  end
  subgraph CF["Cloudflare account (owner)"]
    AS["Static assets<br/>(page files, _headers)"]
    W["App worker<br/>router, sessions, proxy, sync, admin"]
    D[("D1: sessions, sealed tokens,<br/>synced records, events")]
    S["Worker secrets:<br/>client secret, API key, token keys, hash key"]
    A["Cloudflare Access<br/>(in front of /admin)"]
    W <--> D
    S --> W
    A --> W
  end
  BU["Bungie.net"]
  GH["GitHub<br/>(code, public roll and operations data, CI)"]
  P -- "page files" --> AS
  P -- "same origin, __Host- cookie, CSRF header" --> W
  P -- "public reads with the API key" --> BU
  P -- "public data" --> GH
  W -- "OAuth, named reads" --> BU
  A -- "signing keys" --> W
```

Trust boundaries: (1) browser to Worker: everything from the browser is untrusted; (2) Worker to Bungie: one fixed host,
no redirects; (3) Worker to D1 and secrets: Cloudflare's platform; (4) owner to the dashboard: Access plus app session;
(5) GitHub to the site: whoever can merge to `main` controls what players run.

## 3. Data flows

```mermaid
sequenceDiagram
  participant U as Browser
  participant W as App worker
  participant D as D1
  participant G as Bungie
  U->>W: POST /auth/login (same origin form)
  W->>D: store hashed state, 10 minutes
  W-->>U: redirect to Bungie, pre sign-in cookie
  U->>G: approve
  G-->>U: redirect with code and state
  U->>W: GET /auth/callback
  W->>D: consume state once
  W->>G: exchange code (client secret)
  W->>G: read memberships with the new token
  W->>D: seal tokens (AES-GCM), new session hash
  W-->>U: __Host- session cookie
  U->>W: GET /api/bungie/profile (cookie, CSRF)
  W->>D: session, grant (refresh once if needed)
  W->>G: named read
  W-->>U: Bungie answer, streamed
```

```mermaid
sequenceDiagram
  participant S as Browser sync
  participant W as App worker
  participant D as D1
  S->>W: GET /api/sync/state
  S->>W: GET /api/sync/pull (cursor)
  W->>D: records above the cursor
  W-->>S: records, new cursor
  Note over S: merge locally, conflicts kept for the player
  S->>W: POST /api/sync/push (operations with base revisions)
  W->>D: read current rows, then one guarded batch
  W-->>S: per operation: ok, conflict, gone or invalid
```

Import files never leave the browser (`docs/dim-migration.md`). Only normalized records sync.

## 4. Authorization

| Route group | Needs | Owner comes from |
|---|---|---|
| Static page files | nothing | not personal |
| `POST /auth/login`, `GET /auth/callback` | same origin form; state bound to the browser; rate limit | Bungie's answer |
| `GET /api/session` | same origin | the session cookie |
| `GET /api/bungie/<name>` | session, CSRF, matching `X-D2RC-Owner` (except memberships) | session |
| `GET/POST /api/sync/*`, `/api/account/export`, `/api/settings/game-changes` | session, CSRF, matching owner; POST needs exact Origin | session |
| `/api/auth/logout*`, `/api/sessions*`, `/api/account/select` | session, CSRF, Origin | session (Bungie account) |
| `/api/account/disconnect`, `/delete` | also a sign-in under 15 minutes old; delete needs `DELETE` typed | session |
| `/api/actions/*` | **disabled**: `WRITES_ENABLED` must be `true`; then session, CSRF, Origin, owner, server side Allow In-Game Changes, fresh item check, one dispatch | session |
| `GET /auth/console` | same origin or top level navigation; shows the sign in form, never data | the session cookie |
| `/admin*`, `/api/admin/*` | session, `ADMIN_BNET_IDS`, fresh sign-in, verified Access token (one hour age), then the app's own passkey step-up; data needs CSRF; the action needs Origin. `GET /api/admin/session` answers the page token only, before the step-up | session and Access |

Unknown paths under `/admin` pass the gate before answering 404.

## 5. Keys and secrets (inventory)

None of these exist yet.

| Name | Use | Algorithm | Rotation |
|---|---|---|---|
| `TOKEN_KEY_V<n>`, `TOKEN_KEY_CURRENT` | seal Bungie tokens | AES-256-GCM, random 96 bit nonce, bound to account, grant, version, field | add V(n+1), switch current, remove V(n) when no row uses it |
| `HASH_KEY` | keyed hashes of addresses and account ids | HMAC-SHA-256 | replace; old event actors stop matching |
| `BUNGIE_CLIENT_SECRET` | token endpoint | issued by Bungie | at the Bungie application page |
| `BUNGIE_API_KEY` | API calls (also public in pages) | issued by Bungie | at the Bungie application page |
| Session ids | browser session | 256 bit random, SHA-256 stored | new at every sign-in |
| Cloudflare deploy token (GitHub secret, owner reported) | deployment, not used by any workflow | Cloudflare | owner |
| Access signing keys | verified, not held | RSA by Cloudflare | Cloudflare rotates |

TLS certificates are managed by the platforms.

## 6. External communication

| From | To | Why |
|---|---|---|
| Worker | `www.bungie.net` | token, reads, (disabled) actions |
| Worker | `<team>.cloudflareaccess.com/cdn-cgi/access/certs` | admin token keys |
| Browser | `www.bungie.net` | manifest, images, public reads |
| Browser | `raw.githubusercontent.com` | published roll and operations data, community wishlists |
| Browser | `api.destinyitemmanager.com` | a DIM share link the player pasted, on click |
| Browser | any https address the player adds as a wishlist | their choice |

## 7. Logs

| Log | Content | Kept |
|---|---|---|
| D1 `events` | time, fixed type, fixed outcome, keyed account hash | 90 days |
| Worker console | `request failed:` and an error name | platform setting, not decided |
| Cloudflare request logs and Access logs | **request URLs can contain account and item ids**: keep request logging off or redacted | not configured |
| GitHub Actions | CI output; no player data | GitHub's retention |
| Browser `opsTelemetry` | counts and timings, no ids | 7 days |

Event types today: `signin`, `refresh`, `session_revoke`, `signout`, `signout_all`, `disconnect`, `delete_account`,
`game_changes`, `action`, `sync_push` (storage errors), `admin_denied`, `admin_review`. Refused CSRF, origin, rate limit
and validation requests are **not** recorded.
