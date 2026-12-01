# Security

D2 Roll Check is a personal, free Destiny 2 tool with one maintainer. It is not affiliated with Bungie or DIM and holds
no security certification.

## Reporting a problem

Please do not open a public issue with details that could be used against players. Use GitHub's private vulnerability
reporting for this repository (Security tab, **Report a vulnerability**) if it is enabled. If it is not, open an issue
that says only that you have a security report and ask for a private channel. Never include tokens, keys or another
person's data. *(Owner decision pending: enable private vulnerability reporting.)*

## What is covered

| Part | State |
|---|---|
| The website on GitHub Pages | in production |
| The app worker (`worker/app`, `cloud/`) | **not deployed**; local development only |

## Fix times (proposed, not yet approved)

| Severity | Aim |
|---|---|
| Critical: tokens, account takeover, others' data, unwanted in-game changes | start at once; disable the feature the same day |
| High | 7 days |
| Medium | 30 days |
| Low | next release |

A release is blocked while a critical or high finding is open. Dependency updates arrive weekly (Dependabot) and are
reviewed before merging.

## Checks on every change

Page and unit tests, a secret scan, CodeQL, dependency review (needs the repository's dependency graph) and an audit of
the app worker's lockfile. Actions are pinned to commits and test jobs receive no secrets.

## Documents

[Architecture](docs/security-architecture.md) · [Threat model](docs/threat-model.md) ·
[ASVS matrix](docs/asvs-l2.md) · [SOC 2 readiness](docs/soc2-controls.md) · [Privacy](docs/privacy.md) ·
[Retention](docs/data-retention.md) · [Incidents](docs/incident-response.md) ·
[Recovery](docs/disaster-recovery.md) · [Runbooks](docs/runbooks.md)
