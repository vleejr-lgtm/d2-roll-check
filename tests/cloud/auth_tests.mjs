// Sign-in, sessions, request checks and the token vault. Real worker modules, local D1, fake Bungie.
import { world, suite, key, ORIGIN } from './harness.mjs';
const { ok, done } = suite();
const H = 3600e3, DAY = 24 * H;
const W = await world();
const { B } = W;

console.log('1. sign-in: one time state bound to the browser, exact flow');
{
  const a = W.browser(); B.user('100');
  ok((await a.raw('GET', '/auth/login')).status === 404, 'GET /auth/login does nothing (sign-in starts only with a same origin form post)');
  ok((await a.login({}, { origin: null })).status === 403 && (await a.login({}, { origin: 'https://evil.example' })).status === 403, 'sign-in without our Origin refused');
  ok((await a.login({}, { headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Sec-Fetch-Site': 'cross-site' } })).status === 403, 'cross site form post refused');
  const l = await a.login({ return: '/index.html#settings' });
  const u = new URL(l.location);
  ok(l.status === 303 && u.origin === 'https://www.bungie.net' && u.pathname === '/en/OAuth/Authorize', 'redirects to Bungie authorize');
  ok([...u.searchParams.keys()].sort().join() === 'client_id,response_type,state' && u.searchParams.get('response_type') === 'code', 'client_id, response_type=code and state only (no scope, no redirect_uri, no PKCE)');
  ok(/^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('state')), 'state is 256 random bits');
  ok(l.cookies.length === 1 && /^__Host-d2rc_pre=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/.test(l.cookies[0]), 'pre sign-in cookie: __Host-, Secure, HttpOnly, SameSite=Lax, 10 minutes', l.cookies);
  const state = u.searchParams.get('state'), cb = (s, code, br) => (br || a).raw('GET', '/auth/callback?code=' + code + '&state=' + s);
  const before = B.calls.length;
  ok(/reason=state/.test((await cb('A'.repeat(43), B.code('100'))).location), 'unknown state refused');
  await a.login({});   // keeps the same binding cookie
  const thief = W.browser();
  ok(/reason=state/.test((await cb(state, B.code('100'), thief)).location), 'callback in a browser without the pre cookie refused');
  await thief.login({});
  ok(/reason=state/.test((await cb(state, B.code('100'), thief)).location), 'callback in another browser (its own pre cookie) refused: forged or injected code');
  ok(B.calls.length === before, 'no Bungie call for any rejected state');
  const good = await a.raw('GET', '/auth/callback?code=' + B.code('100') + '&state=' + state);
  ok(good.status === 303 && good.location === '/index.html#settings', 'the right browser completes and returns to the page it came from', good.location);
  ok(good.headers.get('Referrer-Policy') === 'no-referrer' && good.headers.get('Cache-Control') === 'no-store', 'callback answer: no referrer, never cached');
  const sc = good.cookies.find(c => c.startsWith('__Host-d2rc_s=') && !/Max-Age=0/.test(c));
  ok(sc && /; Path=\/; Secure; HttpOnly; SameSite=Lax$/.test(sc), 'session cookie: __Host-, HttpOnly, Secure, Lax, session length when the device is not trusted', sc);
  const ex = B.calls.find(c => c.kind === 'exchange');
  ok(ex.headers.get('Authorization') === 'Basic ' + Buffer.from('4242:not-a-real-key').toString('base64') && !ex.headers.has('Origin'), 'code exchanged server side with the client secret, no Origin header');
  const n = B.calls.length;
  a.jar['__Host-d2rc_pre'] = l.cookies[0].split(';')[0].split('=')[1];
  ok(/reason=state/.test((await cb(state, B.code('100'))).location) && B.calls.length === n, 'replayed state refused, nothing sent to Bungie');
  const info = await a.load();
  ok(info.signedIn && info.owner === '100:100001' && info.provider === 'ok' && info.csrf && !('token' in info) && !JSON.stringify(info).includes('AT-'), 'session info: account and CSRF token, no Bungie token', info);
}
{
  const a = W.browser();
  const l = await a.login({}); const st = new URL(l.location).searchParams.get('state');
  W.advance(11 * 60e3);
  ok(/reason=state/.test((await a.raw('GET', '/auth/callback?code=' + B.code('100') + '&state=' + st)).location), 'a state older than 10 minutes refused');
  const go = async (q, how) => { const x = W.browser(); const r = await x.login({}); const s = new URL(r.location).searchParams.get('state'); if (how) B.queue(how[0], how[1]); const c = await x.raw('GET', '/auth/callback?state=' + s + q); return { r: c, x }; };
  let t = await go('&error=access_denied'); ok(/reason=denied/.test(t.r.location) && !t.x.jar['__Host-d2rc_s'], 'refusal at Bungie: no session');
  t = await go('&code=<script>'); ok(/reason=code/.test(t.r.location), 'malformed code refused');
  t = await go('&code=nope'); ok(/reason=exchange/.test(t.r.location) && !t.x.jar['__Host-d2rc_s'], 'a code Bungie refuses: no session');
  for (const how of ['timeout', 'http500', 'html']){ const c = B.code('100'), k = B.calls.length; t = await go('&code=' + c, ['exchange', how]); ok(/reason=exchange/.test(t.r.location) && B.calls.length === k + 1 && !t.x.jar['__Host-d2rc_s'], 'exchange ' + how + ': one attempt, no session, never retried'); }
  // the memberships answer names someone else than the token: no session
  B.user('200');
  const c = B.code('100'); const tok = () => new Response(JSON.stringify({ ErrorCode: 1, Response: { bungieNetUser: { membershipId: '200' }, destinyMemberships: [{ membershipId: '200001', membershipType: 3 }] } }), { status: 200 });
  const x = W.browser(); const r = await x.login({}); const s = new URL(r.location).searchParams.get('state'); B.queue('memberships', tok);
  ok(/reason=identity/.test((await x.raw('GET', '/auth/callback?code=' + c + '&state=' + s)).location) && !x.jar['__Host-d2rc_s'], 'token and Bungie identity disagree: no session');
  B.user('300', { memberships: [] });
  const y = W.browser(); const r2 = await y.signIn('300'); ok(/reason=no_destiny/.test(r2.location), 'no Destiny account: explicit failure');
}
{ const b = W.browser(); const r = await b.signIn('100', { return: '/admin' }); ok(r.location === '/admin', 'sign in started from the /admin recovery page returns to /admin', r.location); }
for (const bad of ['/admin?x=1', '/admin/', '/admin/app.js', '//admin', 'https://evil.example/', '//evil.example', '/\\evil', '/index.html?next=//evil', 'javascript:alert(1)', '/../admin', '/api/sync/state']){
  const b = W.browser(); const r = await b.signIn('100', { return: bad });
  if (r.location !== '/') ok(false, 'open redirect refused: ' + bad, r.location);
}
ok(true, 'return addresses outside the site fall back to /');

console.log('2. account selection');
{
  B.user('400', { memberships: [{ membershipId: '400001', membershipType: 1, crossSaveOverride: 0 }, { membershipId: '400002', membershipType: 2, crossSaveOverride: 0 }] });
  const a = await W.signIn('400'); const info = await a.load();
  ok(info.owner === null && info.memberships.length === 2, 'several accounts and none preferred: nothing is chosen for you');
  ok((await a.get('/api/bungie/profile?components=200')).json.error === 'account_not_selected', 'no account data until one is picked');
  ok((await a.post('/api/account/select', { membershipId: '100001' })).status === 403, 'another account cannot be selected');
  ok((await a.post('/api/account/select', { membershipId: '400002' })).json.owner === '400:400002', 'pick one of your own');
  await a.load(); ok((await a.profile()).status === 200, 'reads work after the pick');
  const old = a.jar['__Host-d2rc_s'];
  await a.signIn('400');
  ok((await a.load()).owner === '400:400002' && a.jar['__Host-d2rc_s'] !== old, 'signing in again keeps your pick and issues a new session id');
  B.user('401', { memberships: [{ membershipId: '401001', membershipType: 1, crossSaveOverride: 2 }, { membershipId: '401002', membershipType: 2, crossSaveOverride: 2 }], primary: '401001' });
  ok((await (await W.signIn('401')).load()).owner === '401:401002', 'cross save account wins (same order as the website)');
}

console.log('3. session fixation, rotation, sign-out, devices');
{
  await W.reset();
  const planted = 'p'.repeat(43);
  const a = W.browser(); a.jar['__Host-d2rc_s'] = planted; await a.signIn('100');
  ok(a.jar['__Host-d2rc_s'] !== planted, 'a planted session id is replaced at sign-in');
  const attacker = W.browser(); attacker.jar['__Host-d2rc_s'] = planted;
  ok((await attacker.load()).signedIn === false, 'the planted value never becomes a session');
  const first = a.jar['__Host-d2rc_s'], firstCsrf = a.csrf;
  await a.signIn('100');
  const stale = W.browser(); stale.jar['__Host-d2rc_s'] = first; stale.csrf = firstCsrf;
  ok((await stale.profile()).status === 401, 'the previous session id stops working after reauthentication');
  const stored = (await W.db.prepare('SELECT * FROM sessions').all()).results;
  ok(stored.length === 1 && !JSON.stringify(stored).includes(a.jar['__Host-d2rc_s']), 'only a hash of the session id is stored');
  const phone = await W.signIn('100', { trusted: true }), other = await W.signIn('101');
  const list = (await a.get('/api/sessions')).json.sessions;
  ok(list.length === 2 && list.filter(x => x.current).length === 1 && Object.keys(list[0]).sort().join() === 'createdAt,current,expiresAt,lastSeen,sid,trusted', 'device list: own sessions, timestamps only', list);
  const theirs = (await other.get('/api/sessions')).json.sessions[0].sid;
  ok((await a.post('/api/sessions/revoke', { sid: theirs })).status === 404 && (await other.profile()).status === 200, 'cannot revoke another account\'s session');
  const phoneSid = list.find(x => !x.current).sid;
  ok((await a.post('/api/sessions/revoke', { sid: phoneSid })).status === 200 && (await phone.profile()).status === 401, 'revoking a device ends it at once');
  const copy = W.browser(); copy.jar['__Host-d2rc_s'] = a.jar['__Host-d2rc_s']; copy.csrf = a.csrf; copy.owner = a.owner;
  const out = await a.post('/api/auth/logout');
  ok(out.status === 200 && out.cookies.some(c => /^__Host-d2rc_s=;.*Max-Age=0/.test(c)) && (await copy.profile()).status === 401, 'sign out: cookie cleared and the server forgets it (a copied cookie is dead)');
  const p2 = await W.signIn('100'), p3 = await W.signIn('100');
  await p2.post('/api/auth/logout-all');
  ok((await p2.profile()).status === 401 && (await p3.profile()).status === 401 && (await other.profile()).status === 200, 'sign out everywhere ends that account\'s sessions only');
}

console.log('4. idle and absolute limits (simulated time, not a 90 day observation)');
{
  await W.reset(); B.expiresIn = 400 * 86400;   // keep the access token fresh: this section is about sessions
  const short = await W.signIn('100'), long = await W.signIn('100', { trusted: true });
  const s = (await long.load()).session;
  ok(Math.abs(s.expiresAt - s.createdAt - 90 * DAY) < 5000 && s.idleMs === 14 * DAY, 'trusted device: 90 days at most, 14 days idle');
  ok(Math.abs((await short.load()).session.expiresAt - W.now() - DAY) < 5000, 'other device: 24 hours at most');
  W.advance(11 * H); ok((await short.profile()).status === 200, 'used within 12 h: still signed in');
  W.advance(11 * H); ok((await short.profile()).status === 200, 'activity extends the idle limit');
  W.advance(3 * H); ok((await short.profile()).status === 401, 'the 24 h absolute limit ends it however active it is');
  const idle = await W.signIn('100'); W.advance(12 * H + 60e3);
  ok((await idle.profile()).status === 401, '12 h idle: signed out');
  W.advance(13 * DAY - 2 * DAY); await long.profile(); W.advance(15 * DAY);
  ok((await long.profile()).status === 401, 'trusted device idle for 15 days: signed out');
  const k = await W.signIn('100', { trusted: true });
  for (let d = 0; d < 89; d += 13){ W.advance(Math.min(13, 89 - d) * DAY); await k.profile(); }
  ok((await k.profile()).status === 200, 'trusted and used every 13 days: still signed in at day 89');
  W.advance(2 * DAY); ok((await k.profile()).status === 401, 'day 91: sign in again');
  B.refreshExpiresIn = 30 * 86400;
  const r = await (await W.signIn('100', { trusted: true })).load();
  ok(Math.abs(r.session.expiresAt - r.session.createdAt - 30 * DAY) < 5000, 'a shorter Bungie authorization caps the session');
  B.refreshExpiresIn = 7776000; B.expiresIn = 3600;
}

console.log('5. request checks');
{
  await W.reset(); const a = await W.signIn('100');
  ok((await a.raw('GET', '/api/bungie/profile?components=200', { headers: { 'X-D2RC-Owner': a.owner } })).json.error === 'csrf', 'a read without the CSRF header refused');
  ok((await a.get('/api/bungie/profile?components=200', { headers: { 'X-D2RC-CSRF': 'x'.repeat(43) } })).json.error === 'csrf', 'a wrong CSRF token refused');
  const b = await W.signIn('101');
  ok((await a.post('/api/auth/logout', {}, { headers: { 'X-D2RC-CSRF': b.csrf } })).status === 403, 'another session\'s CSRF token refused');
  ok((await a.post('/api/auth/logout', {}, { origin: null })).status === 403, 'a write without Origin refused');
  ok((await a.post('/api/auth/logout', {}, { origin: 'https://evil.example' })).status === 403 && (await a.post('/api/auth/logout', {}, { origin: ORIGIN + '.evil.example' })).status === 403, 'other origins refused, look-alikes too');
  ok((await a.get('/api/sessions', { headers: { Origin: 'https://evil.example' } })).status === 403, 'a read carrying another Origin refused');
  for (const site of ['cross-site', 'same-site']) ok((await a.get('/api/sessions', { headers: { 'Sec-Fetch-Site': site } })).status === 403, site + ' request refused');
  ok((await a.raw('GET', '/api/session', { base: 'https://preview.app.test' })).status === 421, 'another host name never reaches data');
  const opt = await a.raw('OPTIONS', '/api/sync/push', { headers: { Origin: 'https://evil.example' } });
  ok(opt.status === 405 && ![...opt.headers.keys()].some(k => k.startsWith('access-control')), 'no preflight and no CORS grant anywhere');
  const r = await a.get('/api/sessions');
  ok(r.headers.get('Cache-Control') === 'no-store' && r.headers.get('X-Content-Type-Options') === 'nosniff' && /frame-ancestors 'none'/.test(r.headers.get('Content-Security-Policy')) && /max-age=\d+/.test(r.headers.get('Strict-Transport-Security')) && r.headers.get('Referrer-Policy') === 'no-referrer', 'security headers on private answers');
  const c = await W.signIn('100');
  ok((await c.post('/api/sessions/revoke', 'x'.repeat(5000))).status === 413, 'oversized body refused');
  ok((await c.post('/api/sessions/revoke', '[1]')).status === 400 && (await c.post('/api/sessions/revoke', { sid: 'a', extra: 1 })).json.error === 'unknown_field', 'malformed bodies and unknown fields refused');
  for (const missing of ['APP_ORIGIN', 'BUNGIE_CLIENT_SECRET', 'TOKEN_KEY_V1', 'HASH_KEY']){
    const res = await c.raw('GET', '/api/session', { env: Object.assign({}, W.env, { [missing]: '' }) });
    if (res.status !== 503) ok(false, 'missing ' + missing + ' fails closed', res.status);
  }
  ok((await c.raw('GET', '/api/session', { env: Object.assign({}, W.env, { APP_ORIGIN: 'http://app.test' }) })).status === 503, 'missing or insecure configuration fails closed (503)');
  W.advance(60e3 - (W.now() % 60e3) + 50);   // start of a rate limit window, so the 40 requests stay inside one
  let last = 0; for (let i = 0; i < 40; i++) last = (await W.browser().login({})).status;
  ok(last === 429, 'sign-in is rate limited per address');
  const far = W.browser(); far.ip = '198.51.100.9';
  ok((await far.login({})).status === 303, 'another address is not blocked');
}

console.log('6. tokens at rest');
{
  await W.reset(); B.issued.length = 0; W.seen.length = 0;
  const a = await W.signIn('100'), b = await W.signIn('101');
  await a.profile(); await b.profile();
  const dump = JSON.stringify(await Promise.all(['grants', 'sessions', 'oauth_states', 'events', 'limits'].map(async t => (await W.db.prepare('SELECT * FROM ' + t).all()).results)));
  ok(B.issued.every(t => !dump.includes(t)) && !dump.includes('not-a-real-key'), 'no token or secret in the database in plain text');
  ok(!dump.includes('203.0.113.7'), 'no raw IP address stored');
  const ev = (await W.db.prepare('SELECT * FROM events').all()).results;
  ok(ev.length > 0 && ev.every(e => /^[A-Za-z0-9_-]{16}$|^-$/.test(e.actor) && !/100001|101001|^100$/.test(e.actor + e.outcome)), 'security events carry a keyed hash, never an account id', ev.slice(0, 3));
  const g = await W.grant('100');
  ok(/^1\./.test(g.access_enc) && /^1\./.test(g.refresh_enc), 'ciphertext records its key version');
  // a ciphertext moved to another account's row does not decrypt (authenticated context)
  const gb = await W.grant('101');
  await W.db.prepare('UPDATE grants SET access_enc = ?1 WHERE bnet_id = ?2').bind(g.access_enc, '101').run();
  const n = B.calls.length, moved = await b.profile();
  ok(moved.status === 500 && B.calls.length === n, 'a token copied onto another row is rejected and never sent', moved.status);
  await W.db.prepare('UPDATE grants SET access_enc = ?1, version = version + 1 WHERE bnet_id = ?2').bind(gb.access_enc, '101').run();
  ok((await b.profile()).status === 500, 'a ciphertext presented as another version is rejected');
  // key rotation
  W.env.TOKEN_KEY_V2 = key(); W.env.TOKEN_KEY_CURRENT = '2';
  ok((await a.profile()).status === 200, 'after adding key 2, rows sealed with key 1 still open');
  W.advance(56 * 60e3); await a.load(); await a.profile();
  ok(/^2\./.test((await W.grant('100')).access_enc) && /^2\./.test((await W.grant('100')).refresh_enc), 'the next refresh seals with the new key');
  delete W.env.TOKEN_KEY_V1;
  ok((await a.profile()).status === 200, 'old key can be removed once rows are rewritten');
  ok(B.issued.every(t => !W.seen.some(s => s.includes(t))) && !W.seen.some(s => s.includes('not-a-real-key')), 'no response ever carried a Bungie token or the client secret');
}

console.log('7. housekeeping');
{
  await W.reset(); const a = await W.signIn('100');
  await a.login({}); W.advance(2 * DAY);
  await W.app.scheduled({}, W.env);
  ok((await W.count('limits')) === 0 && (await W.count('oauth_states')) === 0 && (await W.count('sessions')) === 0, 'the cron removes expired limits, sign-in states and sessions');
  ok((await W.count('events', "type <> 'cleanup'")) > 0 && (await W.count('grants')) === 1, 'events and grants are kept without a retention setting');
  W.env.AUDIT_DAYS = '1'; await W.app.scheduled({}, W.env); delete W.env.AUDIT_DAYS;
  ok((await W.count('events', "type <> 'cleanup'")) === 0, 'events are removed only when retention is set');
  const b = await W.signIn('100', { trusted: true });
  await W.db.prepare('UPDATE grants SET refresh_exp = 0, access_exp = 0').run();
  ok((await b.load()).provider === 'reauth_required' && (await b.profile()).json.error === 'reauth_required', 'an authorization that can no longer be renewed says so');
}

console.log('8. invitation-only sign-in: SIGNIN_ALLOW_BNET_IDS, defense in depth behind Cloudflare Access, fails closed on staging (checkpoint 5, H1)');
{
  const allow = ids => Object.assign({}, W.env, { SIGNIN_ALLOW_BNET_IDS: ids });
  const allowClosed = ids => Object.assign(allow(ids), { SIGNIN_ALLOWLIST_FAIL_CLOSED: 'true' });

  await W.reset();
  // unset or empty: every Bungie account signs in, exactly as local and today's production do
  {
    const a = W.browser(); B.user('100');
    const l = await a.login({});
    const state = new URL(l.location).searchParams.get('state');
    const r = await a.raw('GET', '/auth/callback?code=' + B.code('100') + '&state=' + state, { env: allow('') });
    ok(r.status === 303 && r.location === '/' && !!(await W.grant('100')), 'an empty allowlist signs in any account', r.location);
  }

  await W.reset();
  // set: an id outside the list is refused before any session or grant exists, and never from anything the browser sent
  {
    const a = W.browser(); B.user('999');
    const l = await a.login({});
    const state = new URL(l.location).searchParams.get('state');
    const r = await a.raw('GET', '/auth/callback?code=' + B.code('999') + '&state=' + state, { env: allow('100,200,300') });
    ok(/reason=not_allowed/.test(r.location), 'a bnet id outside the list is refused', r.location);
    ok(!(await W.grant('999')) && (await W.count('sessions')) === 0, 'no grant and no session are ever created for it');
    ok(!r.cookies.some(c => /^__Host-d2rc_s=/.test(c) && !/Max-Age=0/.test(c)), 'no live session cookie is set');
    ok((await W.count('events', "type = 'signin' AND outcome = 'not_allowed'")) === 1, 'the refusal is audited');
    const replay = await a.raw('GET', '/auth/callback?code=' + B.code('999') + '&state=' + state, { env: allow('100,200,300') });
    ok(/reason=state/.test(replay.location), 'the consumed state cannot be replayed to try again');
  }

  await W.reset();
  // set: a listed id signs in exactly as before; an allowlist never changes session or grant behaviour
  {
    const a = W.browser(); B.user('100');
    const l = await a.login({});
    const state = new URL(l.location).searchParams.get('state');
    const r = await a.raw('GET', '/auth/callback?code=' + B.code('100') + '&state=' + state, { env: allow('100,200') });
    ok(r.status === 303 && !!(await W.grant('100')) && (await W.count('sessions', "bnet_id = '100'")) === 1, 'a listed id signs in normally', r.location);
  }

  await W.reset();
  // SIGNIN_ALLOWLIST_FAIL_CLOSED = "true" (staging): an unset list refuses everyone, not just everyone outside it
  {
    const a = W.browser(); B.user('100');
    const l = await a.login({});
    const state = new URL(l.location).searchParams.get('state');
    const r = await a.raw('GET', '/auth/callback?code=' + B.code('100') + '&state=' + state, { env: allowClosed('') });
    ok(/reason=not_allowed/.test(r.location) && !(await W.grant('100')) && (await W.count('sessions')) === 0, 'fail closed: an empty list with the flag set refuses an otherwise valid account', r.location);
  }

  await W.reset();
  // the same flag, with no SIGNIN_ALLOW_BNET_IDS variable present at all (not merely an empty string): still closed
  {
    const a = W.browser(); B.user('100');
    const closedNoKey = Object.assign({}, W.env, { SIGNIN_ALLOWLIST_FAIL_CLOSED: 'true' });
    delete closedNoKey.SIGNIN_ALLOW_BNET_IDS;
    const l = await a.login({});
    const state = new URL(l.location).searchParams.get('state');
    const r = await a.raw('GET', '/auth/callback?code=' + B.code('100') + '&state=' + state, { env: closedNoKey });
    ok(/reason=not_allowed/.test(r.location) && !(await W.grant('100')), 'fail closed: a missing variable (not just an empty one) also refuses everyone', r.location);
  }

  await W.reset();
  // the fail closed flag never weakens a populated allowlist: a listed id still signs in, an unlisted one is still refused
  {
    const ok1 = W.browser(); B.user('100');
    const l1 = await ok1.login({});
    const s1 = new URL(l1.location).searchParams.get('state');
    const r1 = await ok1.raw('GET', '/auth/callback?code=' + B.code('100') + '&state=' + s1, { env: allowClosed('100,200') });
    ok(r1.status === 303 && !!(await W.grant('100')), 'fail closed: a listed id still signs in when the allowlist is populated', r1.location);

    const bad = W.browser(); B.user('777');
    const l2 = await bad.login({});
    const s2 = new URL(l2.location).searchParams.get('state');
    const r2 = await bad.raw('GET', '/auth/callback?code=' + B.code('777') + '&state=' + s2, { env: allowClosed('100,200') });
    ok(/reason=not_allowed/.test(r2.location) && !(await W.grant('777')), 'fail closed: an unlisted id is still refused the same way when the allowlist is populated', r2.location);
  }
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
