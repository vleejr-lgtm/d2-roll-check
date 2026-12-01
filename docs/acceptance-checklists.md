# Staging and production acceptance checklists

Each stage needs the owner's explicit approval to start. Nothing below is done.

**Standing rule (owner, Dec 1 2026):** pull request #79 stays a draft until the replacement private dashboard is
deployed and validated as part of an explicitly approved rollout. GitHub Pages production does not change until then.
Because `pages.yml` deploys only from `main`, the staging and production worker are deployed from the branch under that
approval, not by merging.

## A. Before staging

- [ ] Owner approves the exact resources, names, region, permissions, quotas, cost exposure and rollback
- [x] Dependency graph enabled; dependency review passes (`7e7efd1`, Security checks run 46713402232)
- [ ] All CI checks pass on the exact commit, including the combined CodeQL check
- [ ] Decide: who may sign in (T12); dashboard hostname (T9); retention of operation ids
- [ ] Cloudflare secrets moved to a protected environment, token scope reduced
- [ ] A separate **confidential** Bungie app for staging; its redirect registered after the address is known
- [ ] Secrets generated and stored in a password manager; entered through Cloudflare, never in chat or files

## B. Staging provisioning

- [ ] Worker, D1 and migrations 0001 and 0002; real database id in a staging configuration that is not committed with secrets
- [ ] `WRITES_ENABLED="false"`; request logging off; cron present
- [ ] Access application for `/admin*` and `/api/admin*` with an MFA identity provider and the owner only policy
- [ ] Built site deployed; response headers checked on pages, API and dashboard

## C. Staging validation

- [ ] `staging-validation-plan.md`: ZAP passes, browsers and devices B1 to B13
- [ ] Sign-in, renewal after an hour, revocation on bungie.net, account switch, two devices
- [ ] Bungie behaviour recorded: PKCE, rotation, maintenance errors, `invalid_client`
- [ ] Dashboard: access refused for everyone but the owner with a second factor; `amr` confirmed or the rule revised and re-reviewed
- [ ] Dashboard shows what Settings no longer does, with real published data
- [ ] CPU percentiles within target (`worker-cpu.md`); no 1102
- [ ] Restore exercise on staging D1 with `post-restore.sql`; key rotation exercise
- [ ] No real item writes; no unwanted request to Bungie observed
- [ ] Import of the owner's real DIM export verified privately

## D. Before production

- [ ] Independent review of the final commit; no open critical or high finding
- [ ] ASVS Not assessed rows verified; Not met rows accepted in writing or fixed
- [ ] Privacy notice approved and linked in the app; private contact decided
- [ ] Recovery objectives approved; backup decision made
- [ ] Separate production Bungie app, Worker, database, secrets and Access application, each approved
- [ ] Migration plan for players: private backup on the website, restore on the new address, sign in again
- [ ] Rollback rehearsed: worker rollback, website unaffected

## E. Production release (separate approval)

- [ ] Deploy the reviewed commit; run the smoke checks: sign in, read, sync preview, sign out, dashboard denial
- [ ] Owner validates the dashboard in production
- [ ] Only then: take PR #79 out of draft, merge, confirm the Pages deploy, and check Settings, Import & migration and
      sign-in on the website
- [ ] Watch events, errors and CPU for a week
- [ ] Record the release, the commit and the results in `progress.md`

## Separate approvals that this list does not give

Live Bungie writes through the worker; paid services; DNS or domain changes; changes to the existing public OAuth app.
