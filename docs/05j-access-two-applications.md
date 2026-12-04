# Two Cloudflare Access applications on the staging host (05J, Dec 3 2026)

## What is configured (docs/staging-setup.md section 3)
- **Whole-site application**: every path on the host, except the ones below.
- **Admin application**: `/admin` and `/api/admin`, MFA. A whole-site sign in alone does not pass the admin check.
- The two applications share one browser cookie, so the app must not assume two separate browser sessions, and it keeps its own checks (audience, one hour token age, sign in freshness, passkey) on every admin route.
Live finding (staging `af40fbb`): the console shell asked `/api/session`, a whole-site path. With only an admin Access session the whole-site application answered 302 to its login on another origin; the console's content security policy blocked the redirect ("Failed to fetch"). The recovery page's Bungie sign in POSTs to `/auth/login`, also whole-site, so an incognito browser failed the same way. No policy was changed to fix this: the app now stays inside what each application covers.

## Request map (every request the admin pages make)
| Request | Application | Note |
|---|---|---|
| `GET /admin`, `/admin/app.js`, `/admin/app.css` | admin | static shell |
| `GET /admin/art/d2cc-guardians.webp` | admin | the hero picture; was `/assets/brand/...` (whole-site), now served by the Worker from its assets behind the admin gate |
| `GET /api/admin/session` | admin | page token only (`{csrf}`); new; step-up exempt (needed before the passkey step), same gate as everything else |
| `GET/POST /api/admin/wa/*`, `/api/admin/overview`, `/events`, `/review` | admin | unchanged |
| `https://raw.githubusercontent.com/...` | none | public, CSP `connect-src` already allows it |
| `POST /auth/login`, `GET /auth/callback`, `GET /auth/console` | whole-site | only for the Bungie sign in |

## Sign in sequence (no Bungie session)
1. `GET /admin`: admin Access login if needed, back to `/admin`. The Worker shows a page with one link, "Continue to sign in" (`/auth/console`). `/admin` itself posts nothing.
2. Click: a top level `GET /auth/console` (whole-site). Cloudflare Access signs the browser in to the whole site if it must and returns to this exact address. A session that is already fresh is sent to `/admin` (fixed); anything else shows the form. The return address is never read from the request.
3. The form posts to `/auth/login` with the exact Origin (`Referrer-Policy: same-origin` on this page), the OAuth state is bound as before, Bungie answers, `/auth/callback` returns to `/admin` (fixed).
4. `/admin`: the admin gate, the console shell, `GET /api/admin/session`, the passkey step.

## Access logout and recovery
The "Refresh access" page appears only when the admin Access token is missing, expired, not yet valid or older than one hour. Its single link is `/cdn-cgi/access/logout?returnTo=<APP_ORIGIN>/admin`, built from configuration. We assume nothing about which Access sessions logout ends: the test edge ends both, and the console works either way because it needs only the admin session. After logout the browser returns to `/admin`, passes the admin Access login, and is at step 1 or at the console. Nothing redirects automatically: every step after the first Access login is a click, so a token that stays stale shows the page again and stops (checked in the browser test).

## Unchanged
The one hour Access token age (`access_stale` is confirmed live, no policy change approved), Bungie owner allow list, fresh sign in, verified Access identity, WebAuthn step-up, same origin and CSRF checks, content security policies, Cloudflare policies, credentials.

## Why the local tests missed it, and what covers it now
The earlier local server had no Access edge: tests injected the Access header into every request. `tests/cloud/edgeworker.js` (used by `server.mjs --edge`, tests only) now sits in front of the real worker in workerd and models two applications with separate cookie sessions, path protection, a 302 to a login on another origin, signed valid, stale and other-application tokens, and Access logout. `tests/e2e_cloud_access_edge.py` drives real clicks through it. Unit coverage: `tests/cloud/admin_tests.mjs` sections 3d to 3f.
