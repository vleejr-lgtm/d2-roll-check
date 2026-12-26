# SOC 2 readiness: controls, evidence and gaps (05I)

**This project is not SOC 2 compliant or certified, and nothing here claims it.** A SOC 2 report comes only from an
independent examination by a licensed firm over a defined scope and, for Type 2, a period of operation. Cloudflare's and
GitHub's own reports cover their services, not this application.

The five Trust Services Criteria categories (security, availability, processing integrity, confidentiality, privacy) are
used as headings. **The official AICPA text could not be read on Dec 1 2026**, so criterion numbers are deliberately not
cited and the grouping is the author's. An auditor would map these to the criteria.

"Owner" is the single maintainer. Status: In place, Partial, Gap.

## Security

| Requirement | Implementation | Evidence | Status | Gap | Review |
|---|---|---|---|---|---|
| Defined system and risks | `security-architecture.md`, `threat-model.md` | documents | Partial | no formal risk acceptance sign-off | each release |
| Access control | session and owner checks; dashboard gate | cloud test suites | Partial | nothing deployed; no access reviews | quarterly |
| Strong authentication for administrators | Cloudflare Access (designed) | `admin_tests.mjs` (mocked) | Gap | not configured; MFA claim unverified; GitHub, Cloudflare, Bungie account MFA owner reported only | quarterly |
| Encryption in transit and at rest | https; AES-GCM tokens | code, tests | Partial | platform at rest encryption and deployed TLS not verified | at staging |
| Change management | pull requests, branch protection, tests | CI history | Partial | single maintainer approves own changes; required checks configured and read back Dec 26 2026 | per change |
| Vulnerability management | CodeQL, secret scan, lockfile audit | `security.yml` | Partial | dependency review passes since Dec 1 2026 (was blocked by a repository setting); no scan of a running system; no penetration test | weekly |
| Logging and monitoring | security events; website operations monitor | `events`, `operations.md` | Partial | refusals not logged; no app worker alerting; no separate log store | monthly |
| Incident response | `incident-response.md` | document | Partial | never exercised | twice a year |
| Vendor management | Bungie, Cloudflare, GitHub listed | `privacy.md` | Gap | no vendor review records | yearly |
| Security awareness and policies | `SECURITY.md` | document | Gap | policies unapproved | yearly |

## Availability

| Requirement | Implementation | Evidence | Status | Gap | Review |
|---|---|---|---|---|---|
| Capacity | `capacity-and-cost.md` | estimates | Partial | estimates only; CPU limit unproven | at staging |
| Backup and recovery | D1 Time Travel (7 days free), local copies | `disaster-recovery.md`, `restore_tests.mjs` | Partial | no off platform backup; restore never run on D1; RPO and RTO not approved | twice a year |
| Degraded operation | local first; public pages need no cloud | tests | In place (local) | | |
| Availability monitoring | website monitor | `operations.md` | Gap | none for the app worker | |

## Processing integrity

| Requirement | Implementation | Evidence | Status | Gap | Review |
|---|---|---|---|---|---|
| Complete and accurate processing | revisions, guards, journals, previews, read back | sync, robust, migration tests | In place (local) | not observed in operation | each release |
| Validated inputs | server validators | tests | In place (local) | | |
| Corrections | undo, conflicts, export | tests | Partial | no operator correction procedure beyond SQL | |

## Confidentiality

| Requirement | Implementation | Evidence | Status | Gap | Review |
|---|---|---|---|---|---|
| Classification | `data-retention.md` | document | Partial | unapproved | yearly |
| Least privilege | owner scoped queries; aggregate only dashboard | tests | Partial | deployment token scope not verified; database administrator sees notes | quarterly |
| Disposal | delete account; retention cron | tests | Partial | backups age out over 7 days | |

## Privacy

| Requirement | Implementation | Evidence | Status | Gap | Review |
|---|---|---|---|---|---|
| Notice | `privacy.md` | draft | Gap | not approved, not shown in the app | yearly |
| Consent | sync off until turned on; searches opt in | tests | In place (local) | | |
| Access, export, deletion | export, disconnect, delete | `api_tests.mjs`, `e2e_cloud_app.py` | In place (local) | | |
| Requests and complaints | GitHub issues or the owner | | Gap | no private contact channel published | |

## What an auditor would still need

A defined system description and scope approved by management; named control owners; a period of operation with
evidence (access reviews, incident records, restore tests, vulnerability remediation, change approvals by a second
person); approved policies; vendor assessments; deployed configuration evidence; and an independent penetration test.
