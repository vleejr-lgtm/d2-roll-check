# Armor Triage origin error, second investigation: which key does the browser send? (Dec 2 2026)

Status: read only findings and a procedure. Nothing was deployed, changed or rotated. Option B is not implemented.
The owner confirmed the Bungie portal's Origin Header already holds `https://d2rc-app-staging.d2commandcenter.workers.dev`, so "the origin is missing" is not the cause. What remains is whether the browser sends a different key or a different Origin than the one the portal shows.

## Code findings
1. **Where the browser key comes from.** `worker/app/build-site.mjs` writes `config.js` as `window.D2RC_CONFIG = { apiKey: "<--api-key>", clientId: "cloud", cloud: true }`. It skips any `config.js` in the repository root (`f !== 'config.js'`), so a local development key can never be copied in; the legacy GitHub Pages `config.js` (written only by `pages.yml`) is never part of the staging build. The only source is the `--api-key` argument.
2. **A missing argument did not fail (fixed, see next steps).** `apiKey = o.apiKey || 'local-development-key'`: forgetting `--api-key` ships the placeholder and passes the shape check. (A placeholder would normally draw an invalid key answer, not an origin answer, but the diagnostic reports it.) The build also accepts any 8 to 64 character key, so a key from the wrong Bungie application (for example the GitHub Pages key, registered for github.io) passes every check and would produce exactly this message.
3. **Which key the failing requests use.** In cloud mode `cloud/cloudmode.js` replaces `bungie()`. Definition reads (`/Destiny2/Manifest/...`, what `loadMods` calls through `ent` / `entMany`) are not routed through the Worker, so they go straight to `www.bungie.net` with `X-API-Key: D2RC_CONFIG.apiKey` and the browser's own Origin (the page origin). Profile, item and vendor reads go through `/api/bungie/*` and use the Worker secret `BUNGIE_API_KEY` with no Origin. So **profile working proves only that the Worker secret is valid; it says nothing about the key in `config.js`.** The two can be different keys.
4. **Pages pick the key the same way.** Each page's `ls.get('apiKey')` returns `D2RC_CONFIG.apiKey` when both `apiKey` and `clientId` are set (they are in cloud mode), so a key left in this browser's localStorage is ignored. `config.js` loads before the page script on every page.
5. **Caches.** `sw.js` returns early for `config.js` (never cached by the service worker) and never touches bungie.net. `config.js` has no `?v=` and the staging `_headers` sets no Cache-Control for it, so the browser's normal HTTP revalidation applies; a stale copy is possible only in a browser that has not revalidated, and a hard reload or a private window removes that doubt. The diagnostic below compares a fresh copy to the page's copy.
6. **Staging is gated.** An unauthenticated request for `/config.js`, `/armor.html` and `/` answers a 302 (the access gate), so the deployed key cannot be read from outside; it must be read inside the owner's signed in browser. (I did not try to get around the gate.)
7. **A mislabel in my earlier change (not fixed here, no code changes were requested).** **Fixed after approval (Dec 2 2026):** `core.js` `bungieError` treated ErrorCode 2108 as the origin error. Bungie's origin error is 2107 (`OriginHeaderDoesNotMatchKey`); 2108 is `AccessNotPermittedByApplicationScope`. It now matches 2107 or the origin wording, and a 2108 keeps its own message (`tests/e2e_armor_mods_origin.py`).

## Likely causes, in order
1. The staging site was built with a key from a different Bungie application than the portal page the owner checked (wrong `--api-key`).
2. The build used the placeholder (no `--api-key`).
3. The page was opened from a different host than the one registered (for example a custom domain, or `http` instead of `https`, or a trailing path is irrelevant but the port or subdomain is exact).
4. A stale `config.js` (an earlier build's key) in that browser.
5. Bungie portal edit not yet applied or applied to a different application than the key (the Origin Header belongs to one application; a second application may have a similar name).

## Read only diagnostic (never prints a key)
**Step 1, in the owner's signed in browser on the staging site (DevTools console).** It prints a short fingerprint (12 hex characters of a SHA-256, not the key), a shape check, and the answers of three live definition requests made exactly as the failing ones are (same key, real Origin):
```js
(async () => {
  const fp = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
  const k = (window.D2RC_CONFIG || {}).apiKey || '';
  const fresh = await (await fetch('/config.js?nocache=' + Date.now(), { cache: 'no-store' })).text();
  const kf = (fresh.match(/apiKey:\s*"([^"]*)"/) || [])[1] || '';
  const probe = async (path, extra) => { try { const r = await fetch('https://www.bungie.net/Platform' + path, { headers: Object.assign({ 'X-API-Key': k }, extra || {}), cache: 'no-store' }); const j = await r.json().catch(() => ({})); return r.status + ' ErrorCode ' + j.ErrorCode + ' ' + j.ErrorStatus; } catch (e) { return 'network: ' + e.message; } };
  console.log({
    origin: location.origin,
    pageKey: { length: k.length, shape: /^[0-9a-f]{32}$/.test(k) ? '32 hex' : 'UNEXPECTED', fingerprint: await fp(k), isPlaceholder: k === 'local-development-key' },
    freshConfigSameAsPage: kf === k, freshFingerprint: await fp(kf),
    localStorageKeyIgnored: !!localStorage.getItem('apiKey'),
    serviceWorkerHoldsConfig: !!(await caches.match('/config.js')),
    manifest: await probe('/Destiny2/Manifest/'),
    definition: await probe('/Destiny2/Manifest/DestinyInventoryItemDefinition/1363886209/')
  });
})();
```
Read the output: `freshConfigSameAsPage: false` or `serviceWorkerHoldsConfig: true` = stale copy (cause 4). `isPlaceholder: true` = cause 2. `ErrorCode 2107 OriginHeaderDoesNotMatchKey` on `manifest` or `definition` with a real key reproduces the failure and proves it comes from this key and this origin. Copy the 12 hex `pageKey.fingerprint`.

**Step 2, on the owner's computer (PowerShell, read only, GET requests to Bungie's public Manifest endpoint):**
```powershell
.\tools\diag\key-origin-check.ps1 -DeployedFingerprint <the 12 hex from step 1>
```
It asks for the portal's API Key as hidden input (not echoed, stored or put on a command line) and prints the portal key's shape and fingerprint, whether the two fingerprints are equal, and Bungie's answers for the portal key with the staging Origin and with another Origin. Reading the result:
- fingerprints differ: the deployed key is not the portal key shown (cause 1 or 2). Rebuild the staging site with the correct `--api-key` (a deploy, needs approval).
- fingerprints equal and the portal key + staging Origin answers `ErrorCode 1`: the key and the origin are fine in Bungie's eyes, so the failure is a different request (step 1 shows which) or a stale copy.
- fingerprints equal and the portal key + staging Origin answers 2107: the portal setting is on a different application than this key, or has not taken effect; recheck which application owns this key.
Do not paste either key anywhere; the fingerprints and status lines are safe to share.

## Recommended next steps (none taken)
1. Owner runs steps 1 and 2 and shares the printed lines only.
2. If the keys differ: approve a staging rebuild with the correct `--api-key` and redeploy of the same commit.
3. **Done after approval:** `build-site.mjs` now requires `--api-key` (32 hex characters), refuses the placeholder unless `--local-development`, and prints the SHA-256 fingerprint (first 12 hex) of the key it wrote, never the key (`tests/cloud/buildsite_tests.mjs`). Local testing uses `--local-development`; `tests/cloud/server.mjs` passes `local: true`. After a rebuild, compare that printed fingerprint with the browser snippet's fingerprint and the portal key's.
4. ErrorCode 2107 fix: done (above).
