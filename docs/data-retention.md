# Data inventory and retention (05I app server, not deployed)

Classes: **Secret** (grants access), **Private** (a player's own content or identifiers), **Pseudonymous**, **Public**.

| Table or place | Content | Class | Kept | Removed by |
|---|---|---|---|---|
| `grants` | sealed access and refresh tokens, expiry | Secret | until replaced, disconnected, deleted; cleared when sign-in is needed again | player actions |
| `sessions` | cookie hash, device handle, account and membership ids, times | Private | until idle or absolute limit | sign out, revoke; daily cleanup |
| `oauth_states` | hashes of state and browser binding | Pseudonymous | 10 minutes | use; daily cleanup |
| `game_changes` | account, on or off | Private | while the account exists | delete account |
| `records` | synced builds, tags, notes, preferences, searches | Private | until deleted; a deletion keeps an empty record **180 days** | player; daily cleanup |
| `retired` | hashes of ids whose deletion record was purged | Pseudonymous | until the account's data is deleted | delete account |
| `sync_owners` | account, epoch, counters | Private | while the account exists | delete account |
| `sync_ops` | applied operation ids and payload hashes | Pseudonymous, keyed by account | **no limit approved** (`OPS_DAYS` unset) | delete account |
| `action_ops` | operation ids, operation names, outcomes (writes are off) | Private | **no limit approved** | delete account |
| `limits` | counters keyed by hashed address, session handle or **account id** | Private | window of up to an hour, then removed at the next daily cleanup | daily cleanup |
| `events` | time, type, outcome, keyed account hash | Pseudonymous | **90 days** | daily cleanup. **Not** removed by account deletion |
| `admin_reviews` | public article ids, state, keyed owner hash | Public ids | no limit | manual |
| Worker secrets | keys, client secret | Secret | until rotated | owner |
| D1 Time Travel | the whole database as it was | all of the above | **7 days** on the free plan | ages out |
| Cloudflare logs | request metadata if enabled | Private if URLs are logged | free Access logs 24 hours; Worker logs 3 days (free) | platform; keep request logging off |
| GitHub `intel-data`, `ops-data` | public roll and operations data | Public | latest, with limited history | workflows |
| Browser | `CLAUDE.md` lists the keys | the player's device | until the player removes them | player |

## Rules per class

| Class | Storage | In logs | In exports | Access |
|---|---|---|---|---|
| Secret | encrypted or hashed; keys outside the database | never | never | server code only |
| Private | owner scoped queries | never | the player's own export | the player; the operator through the database |
| Pseudonymous | keyed hashes | allowed in events | no | owner dashboard |
| Public | any | allowed | yes | anyone |

Encryption at rest of the database is the provider's and has not been verified for this project.

## Approved and undecided

Approved (owner, Dec 1 2026): deletion records 180 days with permanent resurrection protection until account deletion;
security events 90 days. Undecided: `sync_ops` and `action_ops` retention (proposal: 180 days for `sync_ops`, matching
deletion records, and 90 days for `action_ops`); whether account deletion should also remove the player's events early.
