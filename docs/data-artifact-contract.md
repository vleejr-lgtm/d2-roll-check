# Slim plug data contract, `d2rc.data` schema 1 (05K)

Not enabled: serving this data from our site needs Bungie's written permission. The browser's own local copy (`gamedata.worker.js`) uses the same trimming rules (`slimrules.js`) but none of the files below. Local only. Builder and publisher: `tools/manifest/release.js`. Reader: `gamedata.js`. Tests: `tests/gamedata_tests.js`.

## Layout
```
data/v1/current.json                       the only mutable file
data/v1/releases/<build>/release.json      immutable
data/v1/releases/<build>/<name>.<sha16>.json
```

## current.json
`{ format: "d2rc.data", schema: 1, build, previous, manifest, locale, publishedAt }`

## release.json
`{ build, format, schema, manifest, locale, source, dropped: [field], plugs, chunks: [{ name, file, sha256, bytes, gzipBytes, count }] }`

- `build`: first 16 hex characters of the SHA-256 of the release body in stable form. Same content, same id.
- `sha256` and `bytes` describe the **decoded UTF-8 file** (what `fetch` returns after any transport compression), never a compressed body.
- Files are not stored precompressed. Compression is the server's `Content-Encoding`.
- `manifest`: Bungie's manifest version. A reader uses a release only when it equals the version it just read; otherwise it asks Bungie.

## Chunks
| name | contents |
|---|---|
| `index` | `{ hash: chunkName }` for every plug |
| `plugs-armor` | tuning, masterwork, artifice, general, slot, activity, stat and intrinsic plugs (`ModRules.plugKind`) |
| `plugs-weapon`, `plugs-subclass`, `plugs-cosmetic`, `plugs-other` | the rest, same classifier |

Each chunk is `{ hash: definition }` keyed by the unsigned hash. A definition is Bungie's entry verbatim minus the fields listed in `dropped` (audited as unread by this repository on Dec 4 2026). Add a field back before writing code that reads it. Entries that are not plugs are not included.

## Reader rules
Validate the pointer, then the release (format, schema, manifest, id and name shapes, sizes, at most 64 chunks); check each chunk's length, SHA-256 and entry count before saving it; keep a chunk whose checksum is unchanged; on any failure leave those hashes to the per hash read. A release the browser accepted before may be used when the catalog can't be read, only for the same manifest version.

## Version compatibility
A new field is additive. A changed meaning or layout bumps `schema`; readers refuse a schema they don't know. Roll intelligence keeps its own version and is not part of this contract.

## Change detection upstream
Bungie's content files answer with `Cache-Control` and no `ETag` or `Last-Modified` was observed (Dec 4 2026). The content **path** carries a hash and is the version: same path, same bytes assumed; new path, fetch.

## Not covered
Item definitions that are not plugs (armor and weapons), activities, vendors, wishlists, other languages (`en` only). Signed catalogs were not added: the pointer and the code are served by the same origin under the same controls.

## Source and attribution
Bungie definitions, obtained through the Destiny 2 manifest. Redistribution is not approved (`docs/manifest-edge-architecture.md`).
