# Proposal for independent review: opening `/admin` right after Cloudflare Access (security sensitive, NOT implemented)

Status: **implemented in PR #80 after the owner approved the narrow form (Dec 2 2026)**: `app.js` `shellNav`, tests in `tests/cloud/admin_tests.mjs` section 3c. Not deployed; a staging redeploy needs approval. The text below is the original proposal.

## 1. What happens today (traced in code)
`app.js` runs `sameOrigin(req, env, post)` for every `/admin*` request, including the page itself (`GET /admin`):

```
const site = req.headers.get('Sec-Fetch-Site');
if (site && site !== 'same-origin' && !(site === 'none' && !needOrigin)) throw new HttpError(403, 'cross_site');
```

After the Cloudflare Access login (and again after MFA) the browser reaches `/admin` through a redirect that began at `d2commandcenter.cloudflareaccess.com`. A navigation whose redirect chain crossed sites carries `Sec-Fetch-Site: cross-site`, so the Worker answers `403 {"error":"cross_site"}` as JSON. A manual refresh is a fresh navigation (`same-origin` or `none`), so it works. This matches the owner's report. The same check protects every API route and must keep doing so.

## 2. Narrowest correction (proposed)
Allow `cross-site` only when ALL of these hold, and nowhere else:
1. method is `GET` and the path is exactly `/admin` (after the existing `/admin/` redirect; `/admin/app.js` and `/admin/app.css` are same-origin sub-requests and are not touched);
2. `Sec-Fetch-Mode: navigate` and `Sec-Fetch-Dest: document` (a top level page load, never `fetch`, `iframe`, `script`, `image`, `form` or `object`);
3. no `Origin` header is trusted or required for this case (GET navigations carry none).

Everything after `sameOrigin` is unchanged: Access JWT verification (issuer, audience, expiry, email), Bungie session, owner allow list, fresh sign-in window, WebAuthn step-up, CSRF on writes, session revocation, and every `/api/*` origin restriction.

Sketch:

```
const navToShell = req.method === 'GET' && url.pathname === '/admin'
  && req.headers.get('Sec-Fetch-Mode') === 'navigate' && req.headers.get('Sec-Fetch-Dest') === 'document';
if (site && site !== 'same-origin' && !(site === 'none' && !needOrigin) && !(site === 'cross-site' && navToShell)) throw new HttpError(403, 'cross_site');
```

## 3. Why this does not widen the attack surface
- The response is the static shell. It holds no player or admin data; data comes only from `/api/admin/*`, which stays same-origin only, `no-store` and behind the full gate.
- A GET never changes state. A hostile site can at most navigate a victim to `/admin`, where the shell loads and its API calls fail without Access, session and passkey.
- Framing is not enabled: `Sec-Fetch-Dest: document` excludes iframes, and the page keeps its `frame-ancestors 'none'` policy.
- `same-site` and every other value stay refused. Browsers set Fetch Metadata headers themselves and page script cannot override them. A non-browser client can send any header, but still has to pass Access, the session, the allow list and the passkey, which is the real boundary. This rule is defence in depth for browsers, not authentication.

## 4. Tests required with the change
`tests/cloud/admin_tests.mjs` and `api_tests.mjs`:
- a cross-site navigation to `/admin` loads the shell only for an allowed identity, and still returns the existing 401 / 403 answers for no Access token, no session, a non-owner, a stale sign-in, no step-up;
- cross-site with `Dest: iframe | script | image | empty`, any other `Mode`, `POST`, or any other path (`/admin/app.js`, `/api/admin/overview`, `/api/session`, `/auth/*`) is still `403 cross_site`;
- `same-site` is still refused; header forging combinations;
- `tests/e2e_cloud_admin.py` (real browser): a cross-origin navigation lands on the console without a manual refresh.

## 5. Alternatives considered
- Do nothing: the owner refreshes once after MFA. Works, but poor.
- Serve a tiny same-origin redirect: the first request is still cross-site, so it needs the same exception.
- Drop the Fetch Metadata check for `/admin`: wider than this proposal; rejected.

## 6. Rollout
Review, approval, then staging only. Rollback = redeploy the previous version. No secret, policy, migration or Access change is involved.


## Round 2 (Dec 2 2026): sign in recovery page
A browser navigation to exactly `/admin` that fails with `signin_required` or `fresh_signin_required` now gets an HTML sign in page (`worker/app/src/adminsignin.js`): a POST form to `/auth/login` with `return=/admin` (allowed exactly by `auth.js` `RETURN`), CSP with no script and `form-action 'self' https://www.bungie.net`. Other refusals show a plain denied page naming no reason. API routes keep JSON. Access, MFA, allow list, freshness, WebAuthn and audit are unchanged and still checked after return.
