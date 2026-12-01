// The admin gate with the mocked Cloudflare Access token, and the admin routes: who gets in, what they can see, and
// the one action. Real worker modules, local D1, fake Bungie, fake Access keys.
import { world, suite } from './harness.mjs';
import { accessTeam, accessEnv, TEAM, AUD, EMAIL } from './access.mjs';
const { ok, done } = suite();
const T = await accessTeam();
let B;
const W = await world({ deps: { fetch: (u, i) => String(u).startsWith('https://' + TEAM + '/') ? (String(u).endsWith('/cdn-cgi/access/certs') ? Promise.resolve(T.certs()) : Promise.reject(new Error('unexpected Access call ' + u))) : B.fetch(u, i) }, env: Object.assign({ ADMIN_BNET_IDS: '100' }, accessEnv) });
B = W.B;
const H = 3600;
const with_ = async (br, path, token, o = {}) => br[o.post ? 'post' : 'get'](path, ...(o.post ? [o.post, { headers: Object.assign({ 'Cf-Access-Jwt-Assertion': token }, o.headers), origin: o.origin }] : [{ headers: Object.assign({ 'Cf-Access-Jwt-Assertion': token }, o.headers) }]));

console.log('1. only a complete, valid second factor opens the gate');
{
  await W.reset(); const owner = await W.signIn('100');
  const good = await T.token(W.now());
  ok((await with_(owner, '/api/admin/overview', good)).status === 200, 'owner, fresh sign-in, valid token with mfa: allowed');
  ok((await with_(owner, '/api/admin/overview', await T.token(W.now(), { amr: ['hwk'] }))).status === 200, 'a security key counts');
  const cases = [
    ['no token', ''], ['not a token', 'abc'], ['four parts', good + '.x'], ['unsigned (alg none)', await T.token(W.now(), {}, { alg: 'none' }, 'none')],
    ['another algorithm named', await T.token(W.now(), {}, { alg: 'HS256' })], ['an unknown key id', await T.token(W.now(), {}, { kid: 'nope' })],
    ['signed by another key', await T.token(W.now(), {}, {}, 'other')], ['payload changed after signing', good.split('.').map((p, i) => i === 1 ? Buffer.from(JSON.stringify(Object.assign(JSON.parse(Buffer.from(p, 'base64url')), { email: 'x@y.z' }))).toString('base64url') : p).join('.')],
    ['another team', await T.token(W.now(), { iss: 'https://evil.cloudflareaccess.com' })], ['another application', await T.token(W.now(), { aud: ['c'.repeat(64)] })],
    ['expired', await T.token(W.now(), { exp: Math.floor(W.now() / 1000) - 1 })], ['no expiry', await T.token(W.now(), { exp: undefined })], ['not valid yet', await T.token(W.now(), { nbf: Math.floor(W.now() / 1000) + 600 })],
    ['issued in the future', await T.token(W.now(), { iat: Math.floor(W.now() / 1000) + 600 })], ['issued more than an hour ago', await T.token(W.now(), { iat: Math.floor(W.now() / 1000) - H - 60 })],
    ['an organization token', await T.token(W.now(), { type: 'org' })], ['another e-mail', await T.token(W.now(), { email: 'someone@example.test' })],
    ['no authentication method claim', await T.token(W.now(), { amr: undefined })], ['password only', await T.token(W.now(), { amr: ['pwd'] })], ['text message', await T.token(W.now(), { amr: ['pwd', 'sms'] })],
    ['a one time code alone', await T.token(W.now(), { amr: ['otp'] })], ['mfa as text, not a list', await T.token(W.now(), { amr: 'mfa' })]];
  for (const [name, token] of cases){
    const r = await with_(owner, '/api/admin/overview', token);
    if (r.status !== 403 || r.json.error !== 'mfa_required') ok(false, name + ' refused', r.json);
  }
  ok(true, cases.length + ' defective tokens are refused with mfa_required');
  for (const [name, f] of [['the certificate address fails', () => new Response('no', { status: 500 })], ['it redirects', () => new Response('', { status: 302, headers: { Location: 'https://evil.example/' } })], ['it times out', () => { throw new DOMException('t', 'TimeoutError'); }]]){
    T.down = f; ok((await with_(owner, '/api/admin/overview', good)).status === 403, name + ': refused'); T.down = null;
  }
  for (const [name, env] of [['team', { ACCESS_TEAM_DOMAIN: 'evil.example' }], ['audience', { ACCESS_AUD: '' }], ['e-mail list', { ADMIN_ACCESS_EMAILS: '' }]]){
    const r = await owner.get('/api/admin/overview', { headers: { 'Cf-Access-Jwt-Assertion': good }, env: Object.assign({}, W.env, env) });
    ok(r.status === 403 && r.json.error === 'mfa_unavailable', 'Access not configured (' + name + '): closed', r.json);
  }
  const calls = T.calls; await with_(owner, '/api/admin/overview', await T.token(W.now(), { iss: 'https://other.cloudflareaccess.com' }));
  ok(T.calls === calls, 'a token from another issuer causes no request anywhere');
}

console.log('2. a valid token is not enough without the owner\'s session');
{
  await W.reset(); const good = await T.token(W.now());
  ok((await with_(W.browser(), '/api/admin/overview', good)).status === 401, 'signed out: 401');
  const player = await W.signIn('101');
  ok((await with_(player, '/api/admin/overview', good)).json.error === 'not_admin', 'another player with the token: 403');
  const owner = await W.signIn('100'); W.advance(16 * 60e3);
  ok((await with_(owner, '/api/admin/overview', await T.token(W.now()))).json.error === 'fresh_signin_required', 'an older sign-in: sign in again');
  await owner.signIn('100');
  W.env.ADMIN_BNET_IDS = '999';
  ok((await with_(owner, '/api/admin/overview', await T.token(W.now()))).json.error === 'not_admin', 'removed from the allow list: closed at the next request');
  W.env.ADMIN_BNET_IDS = '100';
  const t = await T.token(W.now()), copy = owner.jar['__Host-d2rc_s']; await owner.post('/api/auth/logout');
  owner.jar['__Host-d2rc_s'] = copy;
  ok((await with_(owner, '/api/admin/overview', t)).status === 401, 'a signed out session stays out');
}

console.log('3. the pages');
{
  await W.reset(); const owner = await W.signIn('100'); const t = await T.token(W.now());
  const page = await with_(owner, '/admin/', t);
  // every script tag in the page names a file, and no tag carries an inline style or handler
  const low = page.text.toLowerCase(), scripts = low.split('<script').slice(1);
  ok(page.status === 200 && /Command operations/.test(page.text) && scripts.length === 1 && scripts.every(x => x.startsWith(' src="/admin/app.js"></script')) && !/\s(style|on[a-z]+)\s*=/.test(low), 'the dashboard page, with no inline script or style', page.text);
  const csp = page.headers.get('Content-Security-Policy');
  ok(/script-src 'self';/.test(csp) && !/unsafe/.test(csp) && /frame-ancestors 'none'/.test(csp) && page.headers.get('Cache-Control') === 'no-store' && /noindex/.test(page.headers.get('X-Robots-Tag')), 'strict policy, never cached, not indexed', csp);
  ok((await with_(owner, '/admin/app.js', t)).headers.get('Content-Type').startsWith('text/javascript') && (await with_(owner, '/admin/app.css', t)).status === 200, 'its script and styles are behind the same gate');
  for (const p of ['/admin/', '/admin/app.js', '/admin/app.css']){
    if ((await owner.get(p)).status !== 403 || (await W.browser().get(p)).status !== 401) ok(false, p + ' refused without the second factor or a session');
  }
  ok((await with_(owner, '/admin/secrets', t)).status === 404 && (await with_(owner, '/admin/', t, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status === 403, 'unknown pages 404; cross site loads refused');
}

console.log('4. what the owner sees: totals and events, never a player\'s data');
{
  await W.reset(); B.issued.length = 0;
  const player = await W.signIn('101'); await player.post('/api/settings/game-changes', { owner: player.owner, on: true });
  const st = (await player.get('/api/sync/state')).json;
  await player.post('/api/sync/push', { owner: player.owner, epoch: st.epoch, cursor: 0, ops: [{ opId: 'op-admin-privacy-0001', kind: 'note', id: '6917529000000000801', baseRev: 0, deleted: false, body: { note: 'PRIVATE-NOTE-TEXT' } }] });
  const owner = await W.signIn('100'); const t = await T.token(W.now());
  const ov = await with_(owner, '/api/admin/overview', t), ev = await with_(owner, '/api/admin/events', t);
  const all = ov.text + ev.text;
  ok(ov.status === 200 && ev.status === 200 && ov.json.records.some(r => r.kind === 'note' && r.n === 1) && ov.json.config.writes === 'off' && ov.json.config.tombstoneDays === null, 'totals and configuration', ov.json);
  ok(!/PRIVATE-NOTE-TEXT|6917529000000000801|101001|"101"|AT-|RT-|_enc|id_hash|__Host/.test(all) && !B.issued.some(x => all.includes(x)), 'no note text, item id, account id, token or session value');
  ok(ev.json.events.length > 0 && ev.json.events.every(e => /^[A-Za-z0-9_-]{16}$|^-$/.test(e.actor)), 'events carry a keyed hash only');
  ok(ov.json.unavailable.length >= 3 && !('cpu' in ov.json), 'what is not connected is listed as unavailable, not shown as zero');
}

console.log('5. the one action');
{
  await W.reset(); const owner = await W.signIn('100'); const t = await T.token(W.now());
  const act = (body, o = {}) => with_(owner, '/api/admin/review', o.token ?? t, Object.assign({ post: body }, o));
  const r = await act({ id: 'news:blt1', state: 'acknowledged' });
  ok(r.status === 200 && r.json.changed, 'mark handled');
  const twice = await Promise.all([act({ id: 'news:blt2', state: 'acknowledged' }), act({ id: 'news:blt2', state: 'acknowledged' })]);
  const events = await W.count('events', "type = 'admin_review'");
  ok(twice.every(x => x.status === 200) && twice.filter(x => x.json.changed).length === 1 && events === 2, 'a double click is one change and one event', [twice.map(x => x.json), events]);
  const list = (await with_(owner, '/api/admin/review', t)).json.reviews;
  ok(list.length === 2 && list.every(x => x.state === 'acknowledged' && /^[A-Za-z0-9_-]{16}$/.test(x.actor)), 'state kept with a keyed actor', list);
  ok((await act({ id: 'news:blt1', state: 'open' })).json.changed, 'reopen');
  ok((await act({ id: 'x', state: 'open' }, { headers: { 'X-D2RC-CSRF': 'x'.repeat(43) } })).json.error === 'csrf', 'CSRF token required');
  ok((await act({ id: 'x', state: 'open' }, { origin: 'https://evil.example' })).status === 403 && (await act({ id: 'x', state: 'open' }, { token: '' })).status === 403, 'our origin and the second factor required for the action');
  for (const bad of [{ id: '<script>', state: 'open' }, { id: 'a', state: 'deleted' }, { id: 'a', state: 'open', actor: 'x' }, { state: 'open' }]) if ((await act(bad)).status !== 400) ok(false, 'bad body refused', bad);
  ok((await W.count('admin_reviews')) === 2, 'refused requests change nothing');
  let last = 200; for (let i = 0; i < 35; i++) last = (await act({ id: 'flood' + i, state: 'open' })).status;
  ok(last === 429, 'the action is rate limited');
  ok((await with_(owner, '/api/admin/overview', t)).status === 200, 'reading still works');
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
