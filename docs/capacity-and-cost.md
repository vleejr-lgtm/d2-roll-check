# Cost and capacity estimates

**Estimates from the code and stated assumptions. Nothing is measured in production and nothing is purchased.**

## Free plan limits (Cloudflare documentation, read Dec 1 2026)

| Limit | Free |
|---|---|
| Worker requests | 100,000 a day (static asset requests are free and not counted) |
| CPU per request / cron | 10 ms |
| Subrequests per request / cron triggers | 50 / 5 per account |
| D1 rows read / written | 5 million / 100,000 a day |
| D1 storage | 500 MB per database, 5 GB per account, 10 databases |
| D1 queries per request | 50 |
| D1 Time Travel | 7 days |
| Worker logs | 200,000 events a day, 3 days (pricing page announces a change from Dec 1 2026; new terms not stated) |
| Access logs | 24 hours. The free seat limit was **not stated** on the pages read |
| Rate limit binding | plan availability **not stated** |

Over a daily limit, requests or database queries fail until it resets; nothing is billed on the free plan. Requests that
run the worker first answer 429 when over the limit.

Sources: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/),
[D1 limits](https://developers.cloudflare.com/d1/platform/limits/),
[D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/),
[static assets](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/),
[Access log retention](https://developers.cloudflare.com/cloudflare-one/insights/logs/).

## Assumptions per active player per day

3 visits; 60 account reads; 10 sync calls (8 pulls, 2 pushes of 5 records); about 500 synced records stored; one sign-in a
week. Row counts are rough: an indexed insert counts more than one written row.

## Daily use

| Players | Worker requests | D1 rows written | D1 rows read | Share of free limits (requests / writes / reads) |
|---|---|---|---|---|
| 10 (small clan) | about 800 to 2,100 | about 1,000 | about 13,000 | 2% / 1% / 0.3% |
| 100 | about 8,000 to 21,000 | about 10,000 | about 130,000 | 21% / 10% / 3% |
| 400 | about 32,000 to 84,000 | about 40,000 | about 520,000 (more as libraries grow) | up to 84% / 40% / 10% |

Requests reach the limit first, somewhere above 400 active players. **The 10 ms CPU limit is the real constraint**
(`worker-cpu.md`), independent of player count.

## One off work

A first upload of 50 builds and 2,000 tags: about 85 push requests, about 12,000 rows written and under 100,000 rows read
(12% of a day's writes). It exceeds 60 pushes a minute, so it finishes in a second pass.

## Storage

| | Estimate |
|---|---|
| Typical player (50 builds, 2,000 tags) | about 0.4 MB |
| 100 typical players | about 40 MB of 500 MB |
| One account filling every quota | about 78 MB (builds 32 MB, notes 40 MB, tags 5 MB) |
| Accounts that could fill the database | about 6 |

Because any Bungie account may sign in, add a global storage guard or an allow list before opening it widely
(`threat-model.md` T12).

## Money

| Item | Cost |
|---|---|
| GitHub Pages, Actions for a public repository | $0 |
| Cloudflare free plan | $0 |
| Workers paid plan, if ever needed | from $5 a month (10 million requests and 30 million CPU ms included) |
| A custom domain (optional, not required) | about $10 to $15 a year |
| Penetration test or SOC 2 examination (not planned) | quoted by the provider |

Operating time: about an hour a week of routine checks (`runbooks.md`), an estimate.
