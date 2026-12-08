/* Service worker: makes the site installable and quick to open.
   - Pages (navigations, .html): network first, cached copy only when offline, so a deploy shows at once.
   - Versioned files (?v=<build>): cache first; a new deploy has a new ?v so it never serves an old script.
   - Never touches bungie.net, the god roll lists or anything on another site, never caches config.js, and never handles
     /api, /auth or /admin (the cloud origin's private routes).
   Cache ownership (05M M11/M12): every cache this app creates is named d2rc-<build>, where <build> is either the
   8 character build stamp or the literal __BUILD__ placeholder (unstamped local dev). On activation, only a cache
   whose name matches that exact shape AND isn't the current build is removed -- ownership proven, and stale.
   Anything else at this origin (a different app, a future second purpose of this one, or a name that merely starts
   with "d2rc" without matching the exact shape) is left alone on purpose: ownership is proven, never guessed. If a
   cache name is ever found that starts with "d2rc" but doesn't match OWN_CACHE, that's a legacy or ambiguous entry
   this code will never delete by itself -- it needs a human decision, not a looser pattern match here.
   Every cache read below opens this app's own named cache explicitly (never the origin-wide caches.match()), so a
   lookup can never return another cache's entry even if one happens to hold a request for the same URL. */
const CACHE = 'd2rc-__BUILD__';
// Local copy (start-server-https.ps1): the placeholder is never stamped, so ?v= never changes between edits. Versioned
// files then go network first too, or a browser that ran an older local copy keeps old scripts with a new page.
// (Split so the deploy's sed, which stamps every __BUILD__, leaves this comparison alone.)
const LOCAL = CACHE === 'd2rc-' + '__BUI' + 'LD__';
// Matches only this app's own cache names. This file is also deployed on the Worker origin (build-site.mjs
// copies and stamps every root .js file, sw.js included, and core.js registers it there too, over https,
// the same as the Pages origin) -- its build ids are NOT always 8 lowercase hex characters: the documented
// convention (docs/staging-setup.md section 7) is "-Build <commit sha>", a git commit sha of any valid
// length (a short prefix, 6 hex characters and up, or the full 40-character sha), optionally with a
// "-<n>" revision suffix for a redeploy of the same commit (abdf0f0-1, 6c91a22, 2d695c5-1, or the same
// suffix on a full 40-character sha), and build-site.mjs's own default when no --build is given is the
// literal "cloud". IMPORTANT: build-site.mjs itself enforces no shape at all on --build (`o.build ||
// 'cloud'`, no validation) -- this pattern is a convention check, not a guarantee. A build id ever given
// outside this convention (not hex, or a differently shaped tag) produces a cache this code will correctly
// NOT recognize as its own: by design (see above, "ownership proven, never guessed"), that cache is left
// alone forever as a legacy/ambiguous entry needing a human decision, the same as any other unmatched
// d2rc--prefixed name -- this is never broadened to a loose or ambiguous match, only the exact-length hex
// range a real commit sha can have. All of the shapes above, the GitHub Pages 8-hex stamp, and the
// unstamped local placeholder are accepted here; still never a loose prefix match -- a name that merely
// starts with "d2rc" but isn't exactly one of these shapes does not match and is left alone.
const OWN_CACHE = /^d2rc-([0-9a-f]{6,40}(-\d+)?|cloud|__BUILD__)$/;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE && OWN_CACHE.test(k)) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || /config\.js$/.test(url.pathname)) return;
  if (/^\/(api|auth|admin)(\/|$)/i.test(url.pathname)) return;   // cloud origin (05I): private answers are never cached
  const page = req.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/') || (LOCAL && url.searchParams.has('v'));
  if (page){
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      try { const r = await fetch(req); if (r.ok) c.put(url.pathname, r.clone()); return r; }
      catch { return (await c.match(url.pathname)) || (await c.match('index.html')) || Response.error(); }
    })());
    return;
  }
  if (url.searchParams.has('v') || /\/icons\//.test(url.pathname) || url.pathname.endsWith('.webmanifest')){
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const hit = await c.match(req); if (hit) return hit;
      const r = await fetch(req); if (r.ok) c.put(req, r.clone()); return r;
    })());
  }
});
