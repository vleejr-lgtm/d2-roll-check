// 05M M11/M12: service-worker cache ownership. Loads sw.js's real source into a sandboxed mock of the Service
// Worker globals (self, caches, location) -- not a reimplementation of its logic -- and drives its real
// 'install'/'activate' listeners against seeded fake Cache Storage state. Run: node tests/sw_tests.js
// (tests/e2e_sw_cache.py covers the parts that need a real browser: offline navigation, cross-cache isolation
// in a live fetch, and the private-route exclusion.)
'use strict';
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };

const SRC = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

function loadSW({ build = '__BUILD__', seeded = {} } = {}) {
  // seeded: { cacheName: true } -- which fake caches already "exist" in Cache Storage before activate runs
  const store = new Map(Object.entries(seeded).map(([k]) => [k, { matched: [] }]));
  const deleted = [];
  const listeners = {};
  const fakeCache = name => ({
    put: async () => {},
    match: async () => undefined,
    __name: name,
  });
  const caches = {
    keys: async () => [...store.keys()],
    open: async name => { if (!store.has(name)) store.set(name, { matched: [] }); return fakeCache(name); },
    delete: async name => { deleted.push(name); store.delete(name); return true; },
    match: async () => undefined, // the origin-wide form; sw.js must never call this directly after the fix
  };
  const self = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    clients: { claim: async () => {} },
  };
  const location = { origin: 'https://example.test' };
  let patched = SRC.replace("const CACHE = 'd2rc-__BUILD__';", "const CACHE = 'd2rc-" + build + "';");
  const sandbox = { self, caches, location, console, URL, Response };
  vm.createContext(sandbox);
  vm.runInContext(patched, sandbox, { filename: 'sw.js' });
  return { listeners, store, deleted, caches, cacheName: 'd2rc-' + build };
}

async function fireActivate(sw) {
  let waited;
  await sw.listeners.activate({ waitUntil: p => { waited = p; } });
  await waited;
}

(async () => {
  console.log('1. upgrade: old own build is removed, current build is kept');
  {
    const sw = loadSW({ build: 'b2222222', seeded: { 'd2rc-a1111111': 1, 'd2rc-b2222222': 1 } });
    await fireActivate(sw);
    ok(sw.deleted.includes('d2rc-a1111111'), 'the old build cache is deleted');
    ok(!sw.deleted.includes('d2rc-b2222222'), 'the current build cache is never deleted');
    ok([...sw.store.keys()].includes('d2rc-b2222222'), 'the current build cache still exists afterward');
  }

  console.log('2. unrelated cache (not ours at all) is preserved');
  {
    const sw = loadSW({ build: 'b2222222', seeded: { 'd2rc-a1111111': 1, 'other-app-v1': 1, 'workbox-precache-v2': 1 } });
    await fireActivate(sw);
    ok(sw.deleted.includes('d2rc-a1111111'), 'our own stale build is still deleted');
    ok(!sw.deleted.includes('other-app-v1'), 'a differently-named cache is never touched (M11, the exact live concern: unrelated Cache Storage entries)');
    ok(!sw.deleted.includes('workbox-precache-v2'), 'a cache from a different caching library is never touched');
  }

  console.log('3. ambiguous legacy cache (starts with d2rc- but does not match the exact shape) is preserved, not guessed at');
  {
    const sw = loadSW({ build: 'b2222222', seeded: { 'd2rc-a1111111': 1, 'd2rc-staging-v2': 1, 'd2rc-': 1, 'd2rc-abcdefgh': 1 } });
    await fireActivate(sw);
    ok(sw.deleted.includes('d2rc-a1111111'), 'a real old build (8 lowercase hex) is deleted');
    ok(!sw.deleted.includes('d2rc-staging-v2'), 'a d2rc- prefixed name that does not match the exact build shape is preserved, not guessed as ours');
    ok(!sw.deleted.includes('d2rc-'), 'a bare "d2rc-" with nothing after it is preserved');
    ok(!sw.deleted.includes('d2rc-abcdefgh'), '8 characters that are not all valid hex (g, h) is preserved -- the shape must match exactly, not loosely');
  }

  console.log('4. multiple own caches at once: only the ones that are not current are removed');
  {
    const sw = loadSW({ build: 'c3333333', seeded: { 'd2rc-a1111111': 1, 'd2rc-b2222222': 1, 'd2rc-c3333333': 1, 'unrelated-thing': 1 } });
    await fireActivate(sw);
    ok(sw.deleted.includes('d2rc-a1111111') && sw.deleted.includes('d2rc-b2222222'), 'both older own builds are removed');
    ok(!sw.deleted.includes('d2rc-c3333333') && !sw.deleted.includes('unrelated-thing'), 'the current build and the unrelated cache both survive');
  }

  console.log('5. the local (unstamped) placeholder cache name is recognized as our own and can be cleaned up on a real deploy');
  {
    const sw = loadSW({ build: 'd4444444', seeded: { 'd2rc-__BUILD__': 1 } });
    await fireActivate(sw);
    ok(sw.deleted.includes('d2rc-__BUILD__'), 'a leftover local-dev placeholder cache is proven ours and is cleaned up once a real build is active');
  }

  console.log('5b. the Worker origin\'s own build-id shapes (short hex + optional "-<n>" revision suffix, and the literal "cloud" default) are recognized as our own, not just the 8-hex Pages shape -- this file is also deployed and stamped on the Worker origin by build-site.mjs');
  {
    const sw = loadSW({ build: '6c91a22', seeded: { 'd2rc-abdf0f0-1': 1, 'd2rc-6c91a22': 1, 'd2rc-cloud': 1 } });
    await fireActivate(sw);
    ok(sw.deleted.includes('d2rc-abdf0f0-1'), 'a stale Worker build with a "-<n>" revision suffix is recognized as ours and deleted');
    ok(sw.deleted.includes('d2rc-cloud'), 'a stale cache from the unstamped Worker default ("cloud") is recognized as ours and deleted');
    ok(!sw.deleted.includes('d2rc-6c91a22'), 'the current Worker build (short hex, no suffix) is never deleted');
    ok([...sw.store.keys()].includes('d2rc-6c91a22'), 'the current Worker build cache still exists afterward');
  }

  console.log('5c. the literal "cloud" default cache is itself kept when it is the CURRENT build, not treated as always-stale');
  {
    const sw = loadSW({ build: 'cloud', seeded: { 'd2rc-6c91a22': 1, 'd2rc-cloud': 1 } });
    await fireActivate(sw);
    ok(sw.deleted.includes('d2rc-6c91a22'), 'an older stamped build is deleted once "cloud" is current');
    ok(!sw.deleted.includes('d2rc-cloud'), 'the current "cloud" build cache is never deleted just because its name is the unstamped default');
  }

  console.log('5d. a full 40-character commit sha (docs/staging-setup.md\'s own documented convention), with or without a "-<n>" revision suffix, is recognized as our own');
  {
    const full1 = 'a'.repeat(40), full2 = 'b'.repeat(40) + '-1';
    const sw = loadSW({ build: full1, seeded: { ['d2rc-' + full2]: 1, ['d2rc-' + full1]: 1 } });
    await fireActivate(sw);
    ok(sw.deleted.includes('d2rc-' + full2), 'a stale full-sha build with a revision suffix is recognized as ours and deleted');
    ok(!sw.deleted.includes('d2rc-' + full1), 'the current full-sha build is never deleted');
  }

  console.log('6. first install, nothing seeded: no deletion, no crash');
  {
    const sw = loadSW({ build: 'e5555555', seeded: {} });
    await fireActivate(sw);
    ok(sw.deleted.length === 0, 'nothing to delete on a fresh install');
  }

  console.log('7. caches.match() (the origin-wide form) is never called by the fetch handler -- cross-cache isolation (M11)');
  {
    const sw = loadSW({ build: 'f6666666', seeded: {} });
    let globalMatchCalled = false;
    const realMatch = sw.caches.match;
    sw.caches.match = async (...a) => { globalMatchCalled = true; return realMatch(...a); };
    const req = { method: 'GET', url: 'https://example.test/index.html', mode: 'navigate' };
    let responded = null;
    const event = { request: req, respondWith: p => { responded = p; } };
    sw.listeners.fetch(event);
    try { await responded; } catch { /* fetch() is undefined in this sandbox; only isolation is under test here */ }
    ok(!globalMatchCalled, 'the fetch handler opens its own named cache and never calls the origin-wide caches.match() (so it can never return another cache\'s entry)');
  }

  console.log('\n%d ok, %d failed', pass, fail);
  process.exit(fail ? 1 : 0);
})();
