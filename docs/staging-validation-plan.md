# Staging security and browser validation plan

**A plan only. Nothing here has been run.** It needs: approved staging provisioning, a separate staging Bungie
confidential app, test accounts the owner controls, and approval to download any scanner or browser.

## Entry conditions

Staging has its own Worker, database, secrets and address; no production data; `WRITES_ENABLED="false"`; request logging
off; the owner knows the test window.

## 1. OWASP ZAP (or an equivalent the owner approves)

| Pass | Scope | Rules |
|---|---|---|
| Baseline (passive) | every page and public route, signed out | allowed once approved |
| Authenticated passive | signed in with a test account, normal use proxied through ZAP | redact cookies and ids from reports |
| Active scan | `/auth/*`, `/api/*`, `/admin*` on **staging only** | separate approval; rate limits expected; stop on instability |
| Excluded | bungie.net, github.com, cloudflareaccess.com, production | never scanned |

Check by hand: cookie flags, CSRF and origin refusals, cross account requests with two test accounts, replayed callback,
admin routes as a normal player, security headers on every response type including static files and errors, TLS
settings, caching headers, no tokens in any response or log.

Pass: no unresolved high or critical finding; every medium finding recorded with an owner decision. Keep the report
privately; commit only a sanitized summary. Do not upload code or reports to third party services.

## 2. Browsers and devices

| Browser | Device |
|---|---|
| Chrome (current), Edge (current), Firefox (current and ESR) | Windows desktop |
| Safari (current) | macOS, if available |
| Safari | a physical iPhone (and iPad if used) |
| Chrome | a physical Android phone |

For each:

| # | Check |
|---|---|
| B1 | Sign in, return to the same page; normal and trusted device |
| B2 | Close and reopen the browser: trusted stays signed in, other does not |
| B3 | Private window and strict tracking protection: sign-in works or fails with a clear message |
| B4 | No page reports a content security policy violation; the pages' controls work |
| B5 | Sync on two devices: preview, merge, conflict, offline change then reconnect |
| B6 | Revoke one device from another; sign out everywhere |
| B7 | Account switch: no data of the previous account visible |
| B8 | Import a **real** DIM export kept privately: preview counts match DIM; undo |
| B9 | Private backup and restore in a second browser |
| B10 | No sideways scrolling at 390 px; touch targets; keyboard on desktop |
| B11 | Installed to the home screen (iOS, Android): sign-in returns into the app |
| B12 | **Safari storage:** check whether stored builds survive a week without a visit (Safari may remove script storage for sites not installed); document the result |
| B13 | No console errors; Web Locks and compression features present or the fallback works |

Dashboard (desktop and one phone): signed out 401; player 403; owner without second factor 403; stale sign-in 403;
**inspect the real Access token for the `amr` claim** and record the claim names (never the token).

## 3. Timed checks

Token refresh after an hour; idle expiry after 12 hours (non trusted); a week of use for CPU percentiles and errors
(`worker-cpu.md`). 90 days cannot be verified before release: record it as unverified.

## 4. Automation that could run before staging

Playwright can drive Firefox and WebKit engines against the local worker. Installing those engines is a download that
needs approval; engine results do not replace real Safari or phones.

## Evidence to record

Date, build, browser and version, device, pass or fail per check, screenshot without personal data, and open defects.
