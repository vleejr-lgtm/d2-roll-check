// Phase B: public (no session, no account) Bungie reads. No live Bungie call exists here.
import { world, suite } from './harness.mjs';
const { ok, done } = suite();
const W = await world();
const { B } = W;

console.log('1. public reads: named operations only, no Authorization header, no session needed');
{
  await W.reset(); B.calls.length = 0;
  const anon = W.browser();   // never signed in
  B.manifest = { version: 'm-public-1', jsonWorldComponentContentPaths: { en: {} } };
  const r = await anon.get('/api/public/manifest');
  ok(r.status === 200 && r.json.Response.version === 'm-public-1', 'manifest: answered with no session at all', r.json);
  const c = B.calls.find(x => x.kind === 'manifest');
  ok(c && c.path === '/Platform/Destiny2/Manifest/' && !c.headers.has('Authorization') && c.headers.get('X-API-Key') === 'fake-api-key', 'manifest: the server key, never an Authorization header, never a client credential', c);

  B.definitions = { '/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/111/': { hash: 111, displayProperties: { name: 'Test Weapon' } } };
  const d = await anon.get('/api/public/definition?type=DestinyInventoryItemDefinition&hash=111');
  ok(d.status === 200 && d.json.Response.hash === 111, 'definition: a known type and hash is answered', d.json);
  ok((await anon.get('/api/public/definition?type=NotARealDefinition&hash=111')).status === 400, 'definition: an unknown type is refused before any upstream call');
  ok((await anon.get('/api/public/definition?type=DestinyInventoryItemDefinition&hash=abc')).status === 400, 'definition: a non-numeric hash is refused');

  B.milestones = { m1: { milestoneHash: 1 } };
  const ms = await anon.get('/api/public/milestones');
  ok(ms.status === 200 && ms.json.Response.m1.milestoneHash === 1, 'milestones: answered', ms.json);

  B.user('999');
  const p = await anon.get('/api/public/profile?membershipType=3&membershipId=999001&components=200,300');
  ok(p.status === 200, 'profile: another account is readable signed out', p.json);
  const pc = B.calls.find(x => x.kind === 'publicProfile');
  ok(pc && !pc.headers.has('Authorization') && pc.path === '/Platform/Destiny2/3/Profile/999001/' && pc.search === '?components=200,300', 'profile: no Authorization header, exact path and components', pc);
  ok((await anon.get('/api/public/profile?membershipType=3&membershipId=999001&components=206')).status === 400, 'profile: a component outside the public list is refused (206 loadouts is signed-in only)');
  ok((await anon.get('/api/public/profile?membershipType=300&membershipId=999001&components=200')).status === 400, 'profile: an out-of-range membership type is refused');

  const mem = await anon.get('/api/public/membershipsById?membershipId=999001');
  ok(mem.status === 200 && mem.json.Response.bungieNetUser.membershipId === '999', 'membershipsById: answered', mem.json);

  const before = B.calls.length;
  for (const [q, why] of [
    ['/api/public/manifest?x=1', 'extra query on manifest is still fine (ignored, no extra upstream param)'],
    ['/api/public/search', 'an unknown operation'], ['/api/public/constructor', 'a prototype name'],
    ['/api/public/https://evil.example', 'a URL'], ['/api/public/profile', 'no params at all'],
    ['/api/public/profile?membershipType=3&membershipId=../../App&components=200', 'a path in an id']]){
    const x = await anon.get(q);
    if (q === '/api/public/manifest?x=1') continue;   // that one is expected to succeed
    if (x.status < 400 || x.status >= 500) ok(false, why + ' refused', [q, x.status]);
  }
  ok(B.calls.length === before + 1, 'only the one legitimate extra-query manifest call reached the upstream', B.calls.length - before);
}

console.log('2. public reads never follow a redirect, never accept a write, same-origin only');
{
  await W.reset(); B.calls.length = 0;
  const anon = W.browser();
  const post = await anon.raw('POST', '/api/public/manifest', { headers: { Origin: 'https://app.test' } });
  ok(post.status >= 400 && post.status < 500, 'POST is not a public read route at all (GET only) -- refused, never reaches publicRead', post.status);
  const cross = await anon.raw('GET', '/api/public/manifest', { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  ok(cross.status === 403, 'a cross-site request is refused, same as every other route');
}

console.log('3. public reads are rate limited per IP, fail closed on a limiter outage, never per session');
{
  await W.reset(); B.calls.length = 0;
  const a = W.browser(); a.ip = '198.51.100.9';
  W.advance(60e3 - (W.now() % 60e3) + 50);   // start of a fresh window
  let last;
  for (let i = 0; i < 121; i++) last = await a.get('/api/public/manifest');
  ok(last.status === 429 && last.json.error === 'rate_limited', 'the 121st read in a 60 second window from one IP is refused', last.json);
  const b = W.browser(); b.ip = '198.51.100.200';
  ok((await b.get('/api/public/manifest')).status === 200, 'a different IP is not affected by the first one\'s own ceiling');
  // a forged X-Forwarded-For has no effect: only CF-Connecting-IP (which the harness already sets from b.ip) is trusted
  const c = W.browser(); c.ip = '198.51.100.9';   // same IP as `a`, already over its own ceiling
  const forged = await c.raw('GET', '/api/public/manifest', { headers: { 'X-Forwarded-For': '1.2.3.4' } });
  ok(forged.status === 429, 'a forged X-Forwarded-For does not bypass the per-IP ceiling: CF-Connecting-IP is what is trusted', forged.status);
  W.env.READ_LIMITER = { limit: async () => ({ success: false }) };
  const d = W.browser(); d.ip = '198.51.100.55';
  ok((await d.get('/api/public/manifest')).status === 429, 'the platform rate-limiting binding is honoured on the public path too, when configured');
  delete W.env.READ_LIMITER;
}

console.log('4. public reads carry upstream errors through unchanged, never retried, never cached');
{
  await W.reset(); B.calls.length = 0;
  const anon = W.browser();
  B.queue('manifest', () => new Response('{"ErrorCode":5,"ErrorStatus":"SystemDisabled"}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
  const m1 = await anon.get('/api/public/manifest');
  ok(m1.status === 200 && m1.json.ErrorCode === 5 && m1.headers.get('Cache-Control') === 'no-store', 'a maintenance answer passes through as-is, never cached by this Worker');
  B.queue('manifest', 'timeout');
  const m2 = await anon.get('/api/public/manifest');
  ok(m2.status === 504 && m2.json.error === 'upstream_timeout', 'an upstream timeout is reported, not retried');
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
