# 05J staging deployment and owner-validation checklist

**Nothing here has been done. This is the plan for the staging approval gate.** No deployment, merge, secret, credential, infrastructure change or 05K work is authorized until the owner approves it. Production is out of scope: 05J must not reach production without a separate release approval.

## 1. What a staging deployment of the candidate would change
| Item | Detail |
|---|---|
| Code | The Worker and site built from the exact approved head of PR #80 (record the full SHA here at approval: `________`) |
| New configuration | One plain variable already in `worker/app/wrangler.toml`: `ENVIRONMENT = "staging"` in `[env.staging.vars]` (a non-secret label). Nothing else |
| Not needed / not done | No new secret, credential, Access policy, D1 migration (`0004` is not created), cron trigger, binding, permission, paid service or scheduler. `docs/staging-setup.md` remains the deployment runbook; this file lists only what 05J adds to validation |
| Data | No data migration. The Worker keeps its existing D1 database; the new console reads the same admin API routes |
| Rollback | Redeploy the previous staging version (owner action). No schema change, so the database is unaffected |

## 2. Gates before the owner deploys
1. GitHub CI on the exact head is green (owner verifies independently), including the secret scan, security workflow and the page tests.
2. `tests/e2e_env_guard.py` passes (the test environment serves the PR checkout).
3. Owner approves: the head SHA, deploying to **staging only**, and who runs the deploy.
4. Staging Access protection and the passkey enrollment path are already in place from 05I (unchanged by 05J). If they are not, stop.

## 3. Owner validation (record pass / fail and evidence)

### A. Command Operations console and existing passkey authentication
| # | Check | Expected |
|---|---|---|
| A1 | Open `/admin` signed out; also `/admin/` | `/admin`: 401, a page with one link to sign in, no data. `/admin/` (and any `utm_*`, `fbclid`, `v`, `b` parameter) answers a bare 308 to exactly `/admin` with no body, then the same 401. The address bar ends at `/admin` |
| A2 | Bungie sign-in without the admin Access login | A refusal or a refresh page, never data |
| A3 | Access plus Bungie sign-in, no passkey yet | Only the passkey screen (no console chrome, no data) |
| A4 | Verify with an existing passkey | Console opens at Command Operations Home |
| A5 | Header: environment label, passkey session time, **End session**, Reload | See B; End session returns to the passkey screen and every other browser must verify again |
| A6 | Walk all 20 views (address stays `/admin`, a view is only `#/name`; Home is plain `/admin`) from the sidebar (and the phone drawer) | Each shows real data or an honest "Unavailable / Not connected / Not tracked"; one view at a time; Back button works |
| A7 | Quotas, Workers, D1 views | CPU, requests, D1 usage, quota and error logs say Unavailable (no monitoring credential exists); no invented numbers |
| A8 | Credential Lifecycle | Every credential "Not tracked", no dates, provider links only; no storage or reminder exists |
| A9 | Network tab while browsing | Only the known `/api/admin/*` routes; GET only while viewing; responses `no-store`; no secret, webhook address or token anywhere on screen |
| A10 | Passkey Management | Add and remove behave as in 05I; the last passkey cannot be removed |
| A11 | Sign out on the player site (the account menu links there) | Console closes; the next visit needs Access, sign-in and a passkey again |

### B. Environment labeling
| # | Check | Expected |
|---|---|---|
| B1 | Header label on staging | **Staging** with the host, and **no** "(by address)" (declared by `ENVIRONMENT`) |
| B2 | `/api/admin/overview` (while stepped up) | `config.environment` is `"staging"` |
| B3 | If `ENVIRONMENT` is missing or invalid | Label says "(by address)" or "Environment not declared", never a confident Production |
| B4 | Before any production deploy (separate approval) | The production environment must declare `ENVIRONMENT = "production"`; verify it the same way |

### C. Artwork
| # | Check | Expected |
|---|---|---|
| C1 | Console home hero | The owner's Guardian artwork loads whole (not cropped), search inside the hero, section cards directly below, compact System Health / Needs attention / Quick links on the right; the artwork loads (served from `/admin/art/d2cc-guardians.webp`), text readable over it, no console error, no CSP violation |
| C2 | Signed-out Home on the staging site | Full artwork, title and tagline not cropped, below the sign-in copy (beside it from 1100 px) |
| C3 | Rights and placement | Owner records: artwork rights verified, final placement approved (or replaced). Emblem and favicon proofs (`docs/brand-proofs/`) approved or rejected; they are not wired in |

### D. Player-facing diagnostics removal
| # | Check | Expected |
|---|---|---|
| D1 | Settings | No Developer diagnostics, no switch, no Diagnostics link; the Roll Intelligence panel shows only status, last good sync, next expected, sources and one word per source; a line says where saved builds, tags and notes live |
| D2 | Visit `/index.html#settings-admin`, `/tower.html#admin` | Nothing technical opens |
| D3 | Footers on every page | "Bungie.net game data", no manifest or build identifiers |
| D4 | Tower vendor panel | Reasons and stock only: no hash, confidence or ignored-signal panel. The "Map settings" drawer holds only Move pins, Reset pins and the map screenshot controls |
| D5 | Vendors page | No "What Bungie sent" drawer |
| D6 | Go offline (airplane mode) and Refresh | A short plain message ("Could not download Bungie API. Check your connection, then try Refresh again."). **Details** says in plain words what happened and what to do; no URL, endpoint or browser error text |
| D7 | Saved build with the earlier raw stat values | Icons and numbers (Health, Melee, Grenade, Super, Class, Weapons and a total), no "Stat 1446..." text; hover or tap shows the name |
| D8 | Console, Browser Diagnostics view | This browser's request timings and perk change results appear here (the technical record that used to be in Settings) |

### E. Responsive UI (owner on a physical iPhone and an Android phone; desktop for the rest)
The automated runs (emulated Chromium and Playwright WebKit on Windows) are not a substitute for these.
| # | Check | Expected |
|---|---|---|
| E1 | Home signed in, 320 to 430 px portrait and landscape | No clipped rows, countdowns compact, armor rows wrap, footer wraps, Jump to is two compact columns |
| E2 | Header and drawer | Title readable beside Pull-to; drawer opens, focus stays inside, Escape or a tap outside closes it |
| E3 | Vault and Characters with a real inventory | Scrolls smoothly; search feedback acceptable (known: slow on 3,000 items, a proposed 05K requirement) |
| E4 | Capacity meters (Vault, Characters) | Bottom sheet on the phone; "N of M slots occupied" separate from quantities; manifest icons; stack limits only when known |
| E5 | Notifications | Compact, dismissible, do not hide controls or inventory; Details is plain |
| E6 | Armor Triage signed out with an expired sign-in | One compact reconnect strip; no duplicate banner; a public lookup still works |
| E7 | Loadouts, Studio, Optimizer | No horizontal page scroll; stat row icons and totals; worker profile control (Eco / Balanced / Turbo) does not start a search |
| E8 | Pinch zoom, safe areas, keyboard open on a selector | Zoom not disabled; nothing hidden behind browser chrome or the keyboard |
| E9 | Console on the phone and a tablet | Drawer navigation, labelled rows instead of sideways scrolling, targets about 44 px |

### F. Desktop to iPhone sync (05I automatic-sync default is still a pre-launch item: enable sync on both devices as before)
| # | Step | Expected |
|---|---|---|
| F1 | On desktop, sign in to staging and save a Warlock build | Loadouts header says it is syncing, then synced to your account with a last sync time |
| F2 | On the iPhone, sign in with the same Bungie account | The same build, name and stats appear; icons and numbers, no raw hash |
| F3 | Settings and Import & migration, both devices | Wording matches the real state (synced); no "browser only" claim while sync is on |
| F4 | Turn cloud sync off for the account on one device | Wording changes to local only (cloud sync is off) and says why |
| F5 | iPhone in airplane mode, edit the build | "Offline" / "saving" wording, never "synced" for an unsent edit; the edit sends on reconnect |
| F6 | Edit the same build on both devices before syncing | A conflict is named with a count; nothing is overwritten |
| F7 | Another Destiny account | Its builds and cache never appear in this account's views |
| F8 | Record any "service could not be reached" or 500 / CORS error | Route to the backend owner with the time; do not hide it |

## 4. Evidence to attach
Head SHA deployed; deploy time; screenshots for A4, A6, B1, C1, D1, D6, E1, E4, F2; the `/api/admin/overview` line from B2; the physical devices and OS / browser versions used; anything that failed with the time.

## 5. Explicitly not authorized by this checklist
Production deployment, merge, repository rename or URL change, DNS, Bungie application changes, new or rotated secrets, a Discord webhook test, credential metadata storage or reminders (see `05j-credential-lifecycle-proposal.md`), a monitoring token, any D1 migration, and any 05K, 05L or Prompt 06 work.
