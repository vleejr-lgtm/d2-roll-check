# Game data cache lifecycle (05K)

Browser storage is best effort. Everything below is public game data in IndexedDB `d2rollcheck`, store `kv` (no database version change).

| Key | Written | Replaced | Removed |
|---|---|---|---|
| `manifestArmor` `{version, path, data, sets, setsMissing?}` | first page that needs names for a version | next version or content path, after a good download | Settings re-download |
| `manifest2` | no longer written | n/a | after the shared copy is current |
| `defTable:<Type>` `{path, table}` | first time enough hashes are asked for | when the content path changes and the table is needed again | Settings re-download |
| `defLocal` `{path, index, count, groups}`, `defLocalChunk:<group>` `{path, table}` | the worker, first bulk plug read for an item table file | when the item table path changes and it is needed again | Settings re-download; dropped if a part is gone |
| `defLocalFail` `{path, at}` | a failed build | next failure | Settings re-download, Remove the copy |

The local plug copy is also removed by Settings, Data & Privacy ("Remove the copy" or switching it off) and by a build that fails while storing it. localStorage `localDefs = '0'` is that switch.
| `defRelease`, `defChunk:<name>` | only with `dataBase` | per chunk, when its checksum changes | Settings re-download |
| `ent:<Type>:<hash>` | per hash read (unchanged) | next version | unchanged |

## Rules
- One download in flight per file per page; other tabs wait on a Web Lock (`d2rc-data:*`) and then find it saved. Without Web Locks, or after 90 seconds, a second download happens instead of a hang.
- A record holds its version or path and its data together, so they cannot disagree. There is no half written state.
- Item names: a download that fails, is empty, has the wrong shape or is under half the saved size is an error and leaves the saved copy untouched. The earlier version's names are **not** used as current, because pages rate, protect and make room from them. The next page load tries again. Serving a stale copy with writes and cleanup labels switched off is a possible follow up.
- Tables and chunks: a failure is not retried on that page; lookups fall back to per hash reads.
- An answer taken from a table or chunk is also saved on its own (`ent:`), and hashes saved that way are never looked up in a table again: a warm page reads small records only.
- A table is downloaded only when at least N asked for hashes are not already saved (2 to 16 by table size, `GameData.BULK`). Large tables are skipped when the browser asks to save data. A single lookup never downloads a table.
- The item table is downloaded only to build the local plug copy (conditions in `manifest-edge-architecture.md`). The vendor table is never downloaded.
- A content file that fails is asked once more with a `?d2rc` query, because Bungie can keep an error answer for a day.
- Version changes take effect at the next page load that reads the manifest. A running optimizer search, draft or review keeps what it already holds in memory.

## Not changed
Account scoped data (verdicts, summaries, builds, tags, notes, sync), sign out and account switch, `Clear my cached account data`, the service worker.
