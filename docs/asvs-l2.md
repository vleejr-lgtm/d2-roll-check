# OWASP ASVS 5.0.0, Level 2 control matrix (05I)

**A self assessment by the author of the code, not an audit, and not a claim of compliance.** Prepared Dec 1 2026.

- Standard: [OWASP ASVS 5.0.0](https://github.com/OWASP/ASVS/tree/v5.0.0/5.0/en) (May 2025), CC BY-SA 4.0. All 253
  Level 1 and Level 2 requirements are listed. The wording below is a short paraphrase for orientation; ids and levels
  were read through an automated page reader and **should be spot checked against the source** before outside use.
- Scope: the app worker deployment proposed by 05I (not deployed). Where the existing GitHub Pages site differs, the row
  says so.
- **Met** means the control is in the code and has local evidence. Nothing here has been verified on a deployment.

## Summary

| Chapter | Met | Partial | Not met | Not assessed | N/A |
|---|---|---|---|---|---|
| V1 Encoding and Sanitization | 5 | 5 | 0 | 1 | 16 |
| V2 Validation and Business Logic | 5 | 6 | 0 | 0 | 0 |
| V3 Web Frontend Security | 15 | 1 | 1 | 0 | 2 |
| V4 API and Web Service | 2 | 0 | 0 | 2 | 6 |
| V5 File Handling | 5 | 0 | 0 | 0 | 4 |
| V6 Authentication | 5 | 2 | 0 | 0 | 28 |
| V7 Session Management | 11 | 3 | 2 | 0 | 2 |
| V8 Authorization | 6 | 1 | 0 | 0 | 0 |
| V9 Self-contained Tokens | 6 | 0 | 0 | 0 | 1 |
| V10 OAuth and OIDC | 2 | 1 | 0 | 0 | 26 |
| V11 Cryptography | 8 | 4 | 0 | 0 | 2 |
| V12 Secure Communication | 3 | 0 | 0 | 3 | 3 |
| V13 Configuration | 8 | 3 | 0 | 2 | 0 |
| V14 Data Protection | 4 | 5 | 0 | 0 | 0 |
| V15 Secure Coding and Architecture | 9 | 4 | 0 | 0 | 0 |
| V16 Security Logging and Error Handling | 7 | 7 | 2 | 0 | 0 |
| V17 WebRTC | 0 | 0 | 0 | 0 | 7 |
| **Total (253)** | **101** | **42** | **5** | **8** | **97** |

## Not met

- **3.5.4** Separate applications on separate hosts: The owner dashboard shares the player app's origin (threat T9)
- **7.1.2** Documented concurrent session limit: No limit on sessions per account
- **7.4.5** Administrators can end sessions: No dashboard action; database access only
- **16.3.3** Log bypass attempts: Validation failures and rate limit hits are not recorded
- **16.4.3** Send logs to a separate system: None

## V1 Encoding and Sanitization

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 1.1.1 | 2 | Decode untrusted input once, before processing | Partial | JSON parsed once; share links and CSV bounded. Not verified for every input |
| 1.1.2 | 2 | Encode output as the last step before the interpreter | Partial | Pages escape at render; no central enforcement |
| 1.2.1 | 1 | Context correct output encoding | Partial | `esc()` per page; many copies omit the single quote (attributes use double quotes). Hostile text tests on import, loadouts, dashboard |
| 1.2.2 | 1 | Encode dynamic URLs, block unsafe schemes | Partial | Import link classifier refuses `javascript:`; dashboard links limited to bungie.net. Not audited for every link |
| 1.2.3 | 1 | Safe dynamic JavaScript and JSON | Met | No built script; server answers use `JSON.stringify`; stored bodies were serialized by the server |
| 1.2.4 | 1 | Parameterized database queries | Met | Every D1 statement binds values; only fixed table names are concatenated (`account.js`) |
| 1.2.5 | 1 | No OS command injection | N/A | The Worker runs no commands |
| 1.2.6 | 2 | LDAP injection | N/A | No LDAP |
| 1.2.7 | 2 | XPath injection | N/A | No XPath |
| 1.2.8 | 2 | LaTeX injection | N/A | No LaTeX |
| 1.2.9 | 2 | Escape regular expression metacharacters | Not assessed | Not audited |
| 1.3.1 | 1 | Sanitize rich text editor HTML | N/A | No rich text input |
| 1.3.2 | 1 | No eval or dynamic code execution | Met | No `eval` or `new Function` in shipped or worker code; cloud pages' policy has no `unsafe-eval` (`e2e_cloud_app.py`) |
| 1.3.3 | 2 | Sanitize before dangerous contexts | Partial | Import and sync bounds; not systematic |
| 1.3.4 | 2 | Sanitize user SVG | N/A | No user SVG |
| 1.3.5 | 2 | Sanitize user scriptable or template content | N/A | None accepted |
| 1.3.6 | 2 | SSRF allow list | Met | Worker calls fixed Bungie and Access addresses; clients supply no URL |
| 1.3.7 | 2 | No templates from untrusted input | N/A | No templating |
| 1.3.8 | 2 | JNDI injection | N/A | No JNDI |
| 1.3.9 | 2 | Memcache injection | N/A | No memcache |
| 1.3.10 | 2 | Format string injection | N/A | No format strings |
| 1.3.11 | 2 | Mail injection | N/A | No mail |
| 1.4.1 | 2 | Memory safe string handling | N/A | Managed runtime |
| 1.4.2 | 2 | Integer overflow checks | N/A | Managed runtime; ids kept as strings |
| 1.4.3 | 2 | Use after free | N/A | Managed runtime |
| 1.5.1 | 1 | Safe XML parsing | N/A | No XML |
| 1.5.2 | 2 | Safe deserialization | Met | JSON only; prototype keys dropped (`safeParse`); record shapes checked (`kinds.js`) |

## V2 Validation and Business Logic

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 2.1.1 | 1 | Documented input validation rules | Partial | `docs/cloud-sync.md`, `docs/dim-migration.md`; not every endpoint field listed |
| 2.1.2 | 2 | Documented consistency rules | Partial | Same; partial |
| 2.1.3 | 2 | Documented business limits | Partial | Quotas and rate limits in `docs/cloud-sync.md`; no global limit across accounts |
| 2.2.1 | 1 | Validate input against expectations | Met | `onlyKeys`, id patterns, size caps (`api_tests.mjs`, `sync_tests.mjs`) |
| 2.2.2 | 1 | Validate in a trusted layer | Met | Worker validates; browser checks are not trusted |
| 2.2.3 | 2 | Reasonable combinations of data | Partial | Build account must match owner; other combinations not checked server side |
| 2.3.1 | 1 | Steps in required order | Met | One time OAuth state; action claim before preflight |
| 2.3.2 | 2 | Business limits enforced | Partial | Per account record quotas and rate limits; no global storage limit |
| 2.3.3 | 2 | Transactions or rollback | Met | D1 batch with guard; browser journal (`robust_tests.mjs`) |
| 2.3.4 | 2 | Locking for limited resources | Met | Refresh lease, operation id claim, version guard |
| 2.4.1 | 2 | Anti automation controls | Partial | D1 limits on sign-in, sync and sensitive routes; reads need a binding; push limit runs after the body is read |

## V3 Web Frontend Security

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 3.2.1 | 1 | Responses not rendered in the wrong context | Met | API answers `default-src 'none'`, `nosniff` |
| 3.2.2 | 1 | Render text with safe functions | Partial | Escaped `innerHTML` is widespread rather than `textContent` |
| 3.3.1 | 1 | Secure cookies with prefix | Met | `__Host-` cookies, Secure (`e2e_cloud.py`) |
| 3.3.2 | 2 | SameSite set by purpose | Met | Lax |
| 3.3.3 | 2 | `__Host-` prefix | Met | Yes |
| 3.3.4 | 2 | HttpOnly, set only by header | Met | Yes; page holds a marker only |
| 3.4.1 | 1 | HSTS at least one year | Met | Set in code (local). Deployed header not verified; no `includeSubDomains` |
| 3.4.2 | 1 | Fixed or validated CORS | Met | No CORS grant |
| 3.4.3 | 2 | CSP with object-src and base-uri none | Met | Cloud pages: hashes, no `unsafe-inline` for scripts. Styles allow inline. The GitHub Pages site has no CSP |
| 3.4.4 | 2 | nosniff everywhere | Met | Worker answers and `_headers` (local) |
| 3.4.5 | 2 | Referrer policy | Met | Set |
| 3.4.6 | 2 | frame-ancestors | Met | `'self'` on pages, `'none'` on API and dashboard |
| 3.5.1 | 1 | Anti forgery protection | Met | CSRF header, exact Origin, Sec-Fetch-Site (`api_tests.mjs`) |
| 3.5.2 | 1 | Preflight reliance | N/A | Not relied on |
| 3.5.3 | 1 | Sensitive functions use POST | Met | All changes are POST |
| 3.5.4 | 2 | Separate applications on separate hosts | Not met | The owner dashboard shares the player app's origin (threat T9) |
| 3.5.5 | 2 | Check postMessage origin | N/A | Only same page workers exchange messages |
| 3.7.1 | 2 | Supported client technologies | Met | Standard web platform |
| 3.7.2 | 2 | Redirect allow list | Met | Return paths restricted by pattern; Bungie address fixed |

## V4 API and Web Service

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 4.1.1 | 1 | Correct Content-Type | Met | JSON, HTML, script and CSS types set |
| 4.1.2 | 2 | Only browser endpoints redirect to HTTPS | Not assessed | Edge configuration; not deployed |
| 4.1.3 | 2 | Intermediary headers cannot be forged | Met | Access token verified by signature; client address from the platform header (platform behaviour not verified) |
| 4.2.1 | 2 | Request smuggling | Not assessed | Platform responsibility; not tested |
| 4.3.1 | 2 | GraphQL cost limits | N/A | No GraphQL |
| 4.3.2 | 2 | GraphQL introspection | N/A | No GraphQL |
| 4.4.1 | 1 | WSS only | N/A | No WebSocket |
| 4.4.2 | 2 | WebSocket origin check | N/A | No WebSocket |
| 4.4.3 | 2 | WebSocket tokens | N/A | No WebSocket |
| 4.4.4 | 2 | WebSocket token issue | N/A | No WebSocket |

## V5 File Handling

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 5.1.1 | 2 | Documented file types and limits | Met | `docs/dim-migration.md`, `docs/loadout-interoperability.md`. Files stay in the browser |
| 5.2.1 | 1 | Size limits | Met | Import limits; server body caps |
| 5.2.2 | 1 | Content matches type | Met | Recognised by content and columns, not by name |
| 5.2.3 | 2 | Compressed size limits | Met | Share link decompression is capped |
| 5.3.1 | 1 | Uploads never executed | N/A | No server uploads |
| 5.3.2 | 1 | No path traversal from file names | N/A | No server file paths |
| 5.4.1 | 2 | Validate download file names | Met | Names are generated by the app |
| 5.4.2 | 2 | Encode file names in headers | N/A | No server downloads |
| 5.4.3 | 2 | Antivirus for served files | N/A | No files served from users |

## V6 Authentication

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 6.1.1 | 1 | Documented anti automation for credential attacks | N/A | No passwords: Bungie authenticates players |
| 6.1.2 | 2 | Password word list | N/A | No passwords: Bungie authenticates players |
| 6.1.3 | 2 | Document authentication pathways | Met | `docs/authentication.md` |
| 6.2.1 | 1 | Password length | N/A | No passwords: Bungie authenticates players |
| 6.2.2 | 1 | Change password | N/A | No passwords: Bungie authenticates players |
| 6.2.3 | 1 | Current password on change | N/A | No passwords: Bungie authenticates players |
| 6.2.4 | 1 | Common password check | N/A | No passwords: Bungie authenticates players |
| 6.2.5 | 1 | No composition rules | N/A | No passwords: Bungie authenticates players |
| 6.2.6 | 1 | Masked fields | N/A | No passwords: Bungie authenticates players |
| 6.2.7 | 1 | Allow password managers | N/A | No passwords: Bungie authenticates players |
| 6.2.8 | 1 | No truncation | N/A | No passwords: Bungie authenticates players |
| 6.2.9 | 2 | Long passwords | N/A | No passwords: Bungie authenticates players |
| 6.2.10 | 2 | No forced rotation | N/A | No passwords: Bungie authenticates players |
| 6.2.11 | 2 | Context word list | N/A | No passwords: Bungie authenticates players |
| 6.2.12 | 2 | Breached password check | N/A | No passwords: Bungie authenticates players |
| 6.3.1 | 1 | Brute force controls | N/A | No passwords: Bungie authenticates players; sign-in routes are rate limited |
| 6.3.2 | 1 | No default accounts | Met | None exist |
| 6.3.3 | 2 | Multi factor to access the application | Partial | Players: whatever their Bungie login uses, not visible to the app. Owner dashboard: Access second factor, claim unverified |
| 6.3.4 | 2 | No undocumented pathways | Met | One sign-in path; dashboard gate documented |
| 6.4.1 | 1 | Initial secrets | N/A | No passwords: Bungie authenticates players |
| 6.4.2 | 1 | No secret questions | N/A | No passwords: Bungie authenticates players |
| 6.4.3 | 2 | Reset keeps MFA | N/A | The app issues no authentication factors |
| 6.4.4 | 2 | Lost factor proofing | N/A | The app issues no authentication factors |
| 6.5.1 | 2 | One time secrets | N/A | The app issues no authentication factors |
| 6.5.2 | 2 | Hash lookup secrets | N/A | The app issues no authentication factors |
| 6.5.3 | 2 | Random seeds | N/A | The app issues no authentication factors |
| 6.5.4 | 2 | Secret entropy | N/A | The app issues no authentication factors |
| 6.5.5 | 2 | Code lifetimes | N/A | The app issues no authentication factors |
| 6.6.1 | 2 | Phone codes | N/A | The app issues no authentication factors |
| 6.6.2 | 2 | Code binding | N/A | The app issues no authentication factors |
| 6.6.3 | 2 | Code rate limits | N/A | The app issues no authentication factors |
| 6.8.1 | 2 | No spoofing across identity providers | Met | One provider; owner is `bnetId:membershipId` |
| 6.8.2 | 2 | Validate assertion signatures | Met | Access token signature verified; Bungie answers over TLS from the fixed host |
| 6.8.3 | 2 | SAML replay | N/A | No SAML |
| 6.8.4 | 2 | Verify authentication strength and recency | Partial | Dashboard needs a fresh sign-in and an Access `amr` claim that is unverified; Bungie reports no strength |

## V7 Session Management

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 7.1.1 | 2 | Documented timeouts and lifetime | Partial | `docs/authentication.md`; no formal justification against NIST values |
| 7.1.2 | 2 | Documented concurrent session limit | Not met | No limit on sessions per account |
| 7.1.3 | 2 | Documented federated session behaviour | Met | App sign-out does not revoke Bungie; documented |
| 7.2.1 | 1 | Verify sessions in the backend | Met | `sessions.js` |
| 7.2.2 | 1 | Dynamic tokens | Met | Yes |
| 7.2.3 | 1 | Random tokens of 128 bits or more | Met | 256 bit, hashed at rest |
| 7.2.4 | 1 | New token at sign-in | Met | Rotation (`auth_tests.mjs`) |
| 7.3.1 | 2 | Inactivity timeout | Met | 14 days trusted, 12 hours otherwise (simulated time) |
| 7.3.2 | 2 | Absolute lifetime | Met | 90 days trusted, 24 hours otherwise (simulated time) |
| 7.4.1 | 1 | Ended sessions cannot be used | Met | Rows deleted |
| 7.4.2 | 1 | End sessions when the account is deleted | Met | Delete and disconnect remove all |
| 7.4.3 | 2 | End others after a factor change | N/A | Factors are Bungie's |
| 7.4.4 | 2 | Easy sign out | Met | Header and Settings |
| 7.4.5 | 2 | Administrators can end sessions | Not met | No dashboard action; database access only |
| 7.5.1 | 2 | Re-authenticate before changing recovery attributes | N/A | No such attributes; delete and disconnect require a fresh sign-in |
| 7.5.2 | 2 | View and end sessions after re-authentication | Partial | Device list and revoke need a session, not a new sign-in |
| 7.6.1 | 2 | Provider session behaviour as documented | Partial | Documented; real Bungie behaviour unverified |
| 7.6.2 | 2 | Session creation needs user action | Met | Explicit sign-in |

## V8 Authorization

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 8.1.1 | 1 | Documented function and data rules | Met | `docs/security-architecture.md`, authorization table |
| 8.1.2 | 2 | Documented field rules | Partial | Described per route, not per field |
| 8.2.1 | 1 | Function level access | Met | Route checks (`api_tests.mjs`, `admin_tests.mjs`) |
| 8.2.2 | 1 | Object level access | Met | Owner taken from the session in every query |
| 8.2.3 | 2 | Field level access | Met | Unknown fields refused; server fills membership |
| 8.3.1 | 1 | Enforced in a trusted layer | Met | Worker |
| 8.4.1 | 2 | Tenant isolation | Met | Cross account tests in api, sync, client and adapter suites |

## V9 Self-contained Tokens

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 9.1.1 | 1 | Verify signature first | Met | Access token only (`access.js`, `admin_tests.mjs`) |
| 9.1.2 | 1 | Algorithm allow list, never none | Met | RS256 only |
| 9.1.3 | 1 | Keys from configured trusted source | Met | Team certificate address from configuration |
| 9.2.1 | 1 | Validity window | Met | exp, nbf, iat and one hour age |
| 9.2.2 | 2 | Token type checked | Met | `type` app |
| 9.2.3 | 2 | Audience checked | Met | Configured tag |
| 9.2.4 | 2 | Audience restriction when issuing | N/A | The app issues no such tokens |

## V10 OAuth and OIDC

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 10.1.1 | 2 | Tokens only where needed | Met | App worker keeps them server side. The GitHub Pages site holds a one hour token in the browser (existing public client) |
| 10.1.2 | 2 | Responses bound to the transaction | Met | State bound to the starting browser, single use |
| 10.2.1 | 2 | CSRF protection on code flow | Partial | App worker: state, M. The existing website sign-in builds `state` with `Math.random`. PKCE is not documented by Bungie |
| 10.2.2 | 2 | Mix-up defence | N/A | One authorization server |
| 10.3.1 | 2 | Resource server audience | N/A | The app is not a resource server for OAuth tokens |
| 10.3.2 | 2 | Claims enforcement | N/A | The app is not a resource server for OAuth tokens |
| 10.3.3 | 2 | Stable user identity | N/A | The app is not a resource server for OAuth tokens |
| 10.3.4 | 2 | Authentication strength claims | N/A | The app is not a resource server for OAuth tokens |
| 10.4.1 | 1 | Exact redirect match | N/A | Bungie is the authorization server |
| 10.4.2 | 1 | Single use codes | N/A | Bungie is the authorization server |
| 10.4.3 | 1 | Short lived codes | N/A | Bungie is the authorization server |
| 10.4.4 | 1 | Needed grants only | N/A | Bungie is the authorization server |
| 10.4.5 | 1 | Refresh rotation for public clients | N/A | Bungie is the authorization server |
| 10.4.6 | 2 | PKCE required | N/A | Bungie is the authorization server |
| 10.4.7 | 2 | Dynamic registration | N/A | Bungie is the authorization server |
| 10.4.8 | 2 | Refresh expiry | N/A | Bungie is the authorization server |
| 10.4.9 | 2 | User revocation | N/A | Bungie is the authorization server |
| 10.4.10 | 2 | Client authentication | N/A | Bungie is the authorization server |
| 10.4.11 | 2 | Scopes | N/A | Bungie is the authorization server |
| 10.5.1 | 2 | ID token replay | N/A | No OpenID Connect |
| 10.5.2 | 2 | Subject identifiers | N/A | No OpenID Connect |
| 10.5.3 | 2 | Issuer match | N/A | No OpenID Connect |
| 10.5.4 | 2 | Audience | N/A | No OpenID Connect |
| 10.5.5 | 2 | Logout tokens | N/A | No OpenID Connect |
| 10.6.1 | 2 | Response modes | N/A | No OpenID provider |
| 10.6.2 | 2 | Forced logout | N/A | No OpenID provider |
| 10.7.1 | 2 | Consent per request | N/A | Bungie is the authorization server |
| 10.7.2 | 2 | Clear consent | N/A | Bungie is the authorization server |
| 10.7.3 | 2 | Revoke consent | N/A | Bungie is the authorization server |

## V11 Cryptography

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 11.1.1 | 2 | Key management policy | Partial | Rotation and compromise steps documented; not mapped to NIST SP 800-57 |
| 11.1.2 | 2 | Key and algorithm inventory | Met | `docs/security-architecture.md` |
| 11.2.1 | 2 | Validated libraries | Met | Web Crypto only |
| 11.2.2 | 2 | Crypto agility | Partial | Key version in each ciphertext; algorithm fixed |
| 11.2.3 | 2 | 128 bit strength | Partial | AES-256 and SHA-256. Access signs with RSA keys chosen by Cloudflare (RSA 2048 is about 112 bits) |
| 11.3.1 | 1 | No insecure modes | Met | GCM only |
| 11.3.2 | 1 | Approved ciphers | Met | AES-GCM |
| 11.3.3 | 2 | Authenticated encryption | Met | GCM with account, grant, version and field bound |
| 11.4.1 | 1 | Approved hashes | Met | SHA-256 for security uses. FNV is used only to spot duplicate files and builds |
| 11.4.2 | 2 | Password hashing | N/A | No passwords |
| 11.4.3 | 2 | Collision resistant integrity hashes | Met | SHA-256 |
| 11.4.4 | 2 | Password key derivation | N/A | No passwords |
| 11.5.1 | 2 | Secure randomness | Partial | Worker uses `crypto.getRandomValues`. The website sign-in state uses `Math.random` |
| 11.6.1 | 2 | Approved key generation | Met | 32 random bytes, documented; none created yet |

## V12 Secure Communication

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 12.1.1 | 1 | Modern TLS only | Not assessed | Edge setting; not deployed |
| 12.1.2 | 2 | Recommended cipher suites | Not assessed | Edge setting |
| 12.1.3 | 2 | Client certificates | N/A | None |
| 12.2.1 | 1 | TLS without fallback | Met | All calls are https; HSTS |
| 12.2.2 | 1 | Publicly trusted certificates | Not assessed | Not deployed |
| 12.3.1 | 2 | Encrypt all connections | Met | Outbound calls https; D1 through the platform binding |
| 12.3.2 | 2 | Validate server certificates | Met | Platform default |
| 12.3.3 | 2 | Internal HTTP encrypted | N/A | No internal HTTP |
| 12.3.4 | 2 | Trusted internal certificates | N/A | None |

## V13 Configuration

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 13.1.1 | 2 | Documented communication needs | Met | `docs/security-architecture.md` |
| 13.2.1 | 2 | No static service credentials | Partial | Bungie requires a static client secret and API key |
| 13.2.2 | 2 | Least privilege | Not assessed | Deployment token scopes not verified |
| 13.2.3 | 2 | No default credentials | Met | None |
| 13.2.4 | 2 | Allow list external resources | Partial | Worker: fixed hosts. Cloud pages allow any https connection (wishlists you add) |
| 13.2.5 | 2 | Server outbound allow list | Met | Fixed in code, redirects refused. No platform egress control |
| 13.3.1 | 2 | Secrets in a vault, not in code | Not assessed | Designed for Worker secrets; none created. Secret scan on every pull request |
| 13.3.2 | 2 | Least privilege for secrets | Partial | Cloudflare CI secrets are repository level (checkpoint 2, 8a) |
| 13.4.1 | 1 | No source control data deployed | Met | Build copies named files only |
| 13.4.2 | 2 | Debug off | Met | No debug mode; telemetry off |
| 13.4.3 | 2 | No directory listings | Met | `not_found_handling` none (local) |
| 13.4.4 | 2 | No TRACE | Met | Worker accepts GET and POST; static asset behaviour not verified |
| 13.4.5 | 2 | No exposed internal endpoints | Met | Dashboard gated; test files not deployed |

## V14 Data Protection

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 14.1.1 | 2 | Classify sensitive data | Met | `docs/data-retention.md` |
| 14.1.2 | 2 | Rules per class | Partial | Same document; encryption at rest of build and note text relies on the platform and was not verified |
| 14.2.1 | 1 | No sensitive data in URLs | Partial | Tokens never. Account, character and item ids appear in API query strings; keep request URL logging off |
| 14.2.2 | 2 | No server caching | Met | `no-store` |
| 14.2.3 | 2 | No data to trackers | Met | None |
| 14.2.4 | 2 | Controls match the documentation | Partial | Not independently reviewed |
| 14.3.1 | 1 | Clear data when the session ends | Partial | Account caches are put away; builds, tags and notes stay in the browser by design |
| 14.3.2 | 2 | No-store for sensitive answers | Met | Yes |
| 14.3.3 | 2 | No sensitive data in browser storage | Partial | Cloud pages store no credential; builds and notes are local first. The website stores a one hour token |

## V15 Secure Coding and Architecture

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 15.1.1 | 1 | Remediation time frames | Partial | Proposed in `SECURITY.md`; owner approval pending |
| 15.1.2 | 2 | Component inventory | Partial | Lockfile; no SBOM |
| 15.1.3 | 2 | Document costly functions | Partial | `docs/worker-cpu.md`, `docs/capacity-and-cost.md` |
| 15.2.1 | 1 | No overdue components | Met | `npm audit` 0 findings (Dec 1 2026) |
| 15.2.2 | 2 | Resource exhaustion defences | Partial | Body caps, quotas, rate limits; open sign-in and per account quotas can fill free storage |
| 15.2.3 | 2 | No test code in production | Met | Build and Pages copy lists |
| 15.3.1 | 1 | Return only needed fields | Met | Named answers; Bungie reads limited to allowed components |
| 15.3.2 | 2 | No unintended redirects | Met | `redirect: 'manual'` |
| 15.3.3 | 2 | No mass assignment | Met | `onlyKeys` |
| 15.3.4 | 2 | Trusted client address | Met | Platform header (platform behaviour not verified) |
| 15.3.5 | 2 | Type checks and strict equality | Met | Server validators check types |
| 15.3.6 | 2 | Prototype pollution | Met | Keys filtered; own property checks |
| 15.3.7 | 2 | Parameter pollution | Met | Single reads of allow listed parameters |

## V16 Security Logging and Error Handling

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 16.1.1 | 2 | Log inventory | Met | `docs/security-architecture.md` |
| 16.2.1 | 2 | When, where, who, what | Partial | Time, type, keyed account, outcome; no source address or route |
| 16.2.2 | 2 | UTC time | Met | Epoch milliseconds |
| 16.2.3 | 2 | Only documented log destinations | Partial | Platform logging settings not decided |
| 16.2.4 | 2 | Correlatable format | Partial | Table rows; no export |
| 16.2.5 | 2 | No credentials in logs | Met | Fixed event fields; error name only (`api_tests.mjs`) |
| 16.3.1 | 2 | Log authentication attempts | Partial | Sign-in outcomes yes; rejected sessions no |
| 16.3.2 | 2 | Log failed authorization | Partial | Dashboard and changes-off refusals; not CSRF, origin or account mismatch |
| 16.3.3 | 2 | Log bypass attempts | Not met | Validation failures and rate limit hits are not recorded |
| 16.3.4 | 2 | Log unexpected errors | Partial | Error name to the platform console |
| 16.4.1 | 2 | No log injection | Met | Fixed types and outcomes |
| 16.4.2 | 2 | Protect logs | Partial | Dashboard is read only; anyone with database access can change rows |
| 16.4.3 | 2 | Send logs to a separate system | Not met | None |
| 16.5.1 | 2 | Generic errors | Met | Code only |
| 16.5.2 | 2 | Safe when dependencies fail | Met | Fail closed; local first |
| 16.5.3 | 2 | Fail closed | Met | Missing configuration, identity or evidence refuses |

## V17 WebRTC

| Id | L | Requirement (paraphrase) | Status | Evidence or gap |
|---|---|---|---|---|
| 17.1.1 | 2 | TURN relay limits | N/A | No WebRTC |
| 17.2.1 | 2 | DTLS key protection | N/A | No WebRTC |
| 17.2.2 | 2 | Cipher suites | N/A | No WebRTC |
| 17.2.3 | 2 | SRTP authentication | N/A | No WebRTC |
| 17.2.4 | 2 | Malformed SRTP | N/A | No WebRTC |
| 17.3.1 | 2 | Signalling floods | N/A | No WebRTC |
| 17.3.2 | 2 | Malformed signalling | N/A | No WebRTC |

## Next steps

1. Spot check ids, levels and wording against the source.
2. Staging: verify every **Not assessed** row and every "local" claim on real headers, TLS and platform behaviour.
3. Decide the Not met rows: separate dashboard host (3.5.4), a session limit (7.1.2), administrator session revocation
   (7.4.5), recording refusals (16.3.3), a separate log destination (16.4.3).
4. An independent reviewer repeats the assessment.
