// The admin gate with the mocked Cloudflare Access token, and the admin routes: who gets in, what they can see, and
// the one action. Real worker modules, local D1, fake Bungie, fake Access keys.
import { world, suite } from './harness.mjs';
import { accessTeam, accessEnv, TEAM, AUD, EMAIL } from './access.mjs';
import { resetDriftCache, DRIFT_CACHE_MS } from '../../worker/app/src/access.js';
const { ok, done } = suite();
const T = await accessTeam();
let B;
// the mandatory, read only policy drift check (checkpoint 5, section 22.4): a second mocked host, api.cloudflare.com,
// controlled by CF below. kind: 'good' | 'disabled' | 'bypass' | 'amrmatch' | 'empty' | 'badshape'; http/timeout force
// a transport failure instead. calls counts real requests made (not cache hits), so tests can assert caching works.
const DRIFT_ACCOUNT = 'c'.repeat(32), DRIFT_APP = 'd'.repeat(36);
const driftEnv = { ACCESS_POLICY_CHECK_TOKEN: 'z'.repeat(40), ACCESS_ACCOUNT_ID: DRIFT_ACCOUNT, ACCESS_APP_ID: DRIFT_APP };
const CF = { org: 'good', policies: 'good', http: null, timeout: false, calls: 0 };
const cfJson = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
function cfOrgBody(kind){
  if (kind === 'disabled') return { success: true, result: { mfa_config: { allowed_authenticators: [] } } };
  if (kind === 'amrmatch') return { success: true, result: { mfa_config: { allowed_authenticators: ['totp'], amr_matching_enabled: true } } };
  if (kind === 'badshape') return { success: true, result: { mfa_config: null } };
  return { success: true, result: { mfa_config: { allowed_authenticators: ['totp'], amr_matching_enabled: false }, mfa_required_for_all_apps: true } };
}
function cfPoliciesBody(kind){
  if (kind === 'bypass') return { success: true, result: [{ decision: 'bypass', mfa_config: { allowed_authenticators: ['totp'] } }] };
  if (kind === 'disabled') return { success: true, result: [{ decision: 'allow', mfa_config: { mfa_disabled: true } }] };
  if (kind === 'empty') return { success: true, result: [] };
  if (kind === 'badshape') return { success: true, result: [null] };
  return { success: true, result: [{ decision: 'allow', mfa_config: { allowed_authenticators: ['totp'], mfa_disabled: false } }] };
}
function cfApi(url){
  CF.calls++;
  if (CF.timeout) return Promise.reject(new DOMException('t', 'TimeoutError'));
  if (CF.http) return Promise.resolve(new Response('no', { status: CF.http }));
  if (/\/access\/organizations$/.test(url)) return Promise.resolve(cfJson(cfOrgBody(CF.org)));
  if (/\/access\/apps\/[^/]+\/policies$/.test(url)) return Promise.resolve(cfJson(cfPoliciesBody(CF.policies)));
  return Promise.resolve(new Response('not found', { status: 404 }));
}
const W = await world({ deps: { fetch: (u, i) => {
  const url = String(u);
  if (url.startsWith('https://' + TEAM + '/')) return url.endsWith('/cdn-cgi/access/certs') ? Promise.resolve(T.certs()) : Promise.reject(new Error('unexpected Access call ' + u));
  if (url.startsWith('https://api.cloudflare.com/client/v4/accounts/' + DRIFT_ACCOUNT + '/access/')) return cfApi(url);
  return B.fetch(u, i);
} }, env: Object.assign({ ADMIN_BNET_IDS: '100' }, accessEnv) });
B = W.B;
// every token below has no amr evidence: the only question each case answers is whether the attested audience
// path (and its mandatory drift check) correctly opens or refuses it.
const noAmr = async over => T.token(W.now(), Object.assign({ amr: [] }, over));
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

console.log('6. the attested audience path and its mandatory policy drift check (checkpoint 5, section 22)');
{
  await W.reset(); resetDriftCache(); const owner = await W.signIn('100');
  let over_token = await noAmr();
  const req = env => owner.get('/api/admin/overview', { headers: { 'Cf-Access-Jwt-Assertion': over_token }, env: Object.assign({}, W.env, env) });

  ok((await req({})).json.error === 'mfa_required', 'empty amr, flag unset: refused exactly as before (no regression)');
  ok((await req(Object.assign({}, driftEnv))).json.error === 'mfa_required', 'empty amr, drift credentials present but the flag itself unset: still refused');
  ok((await req({ ADMIN_AUD_ATTESTED_MFA: 'true' })).json.error === 'mfa_required', 'flag set but no drift credentials configured at all: disabled, not a fallback');

  resetDriftCache(); CF.org = CF.policies = 'good'; CF.http = null; CF.timeout = false; CF.calls = 0;
  const attested = Object.assign({ ADMIN_AUD_ATTESTED_MFA: 'true' }, driftEnv);
  const ok1 = await req(attested);
  ok(ok1.status === 200 && ok1.json.mfaEvidence === 'attested-audience' && CF.calls === 2, 'empty amr, attested, policy confirmed: accepted, and the UI is told which kind of evidence this is', ok1.json);
  const ok2 = await req(attested);
  ok(ok2.status === 200 && CF.calls === 2, 'a second request within the cache window makes no further Cloudflare API call');

  const amrGood = await T.token(W.now());
  const ok3 = await owner.get('/api/admin/overview', { headers: { 'Cf-Access-Jwt-Assertion': amrGood }, env: Object.assign({}, W.env, attested) });
  ok(ok3.status === 200 && ok3.json.mfaEvidence === 'amr', 'a real amr value is still reported as amr, never relabelled, even with the flag on');

  resetDriftCache(); CF.calls = 0;
  over_token = await noAmr({ aud: ['e'.repeat(36)] });
  ok((await req(attested)).json.error === 'mfa_required' && CF.calls === 0, 'wrong (non admin) audience: refused before any drift check runs');
  over_token = await noAmr();

  for (const [name, mutate] of [
    ['org: independent MFA disabled', () => { CF.org = 'disabled'; }],
    ['org: identity provider AMR matching re-enabled', () => { CF.org = 'amrmatch'; }],
    ['org: unexpected shape', () => { CF.org = 'badshape'; }],
    ['policy: disabled', () => { CF.policies = 'disabled'; }],
    ['policy: a bypass decision exists', () => { CF.policies = 'bypass'; }],
    ['policy: none at all', () => { CF.policies = 'empty'; }],
    ['policy: unexpected shape', () => { CF.policies = 'badshape'; }]]){
    CF.org = CF.policies = 'good'; CF.http = null; CF.timeout = false; mutate(); resetDriftCache();
    const r = await req(attested);
    if (r.json.error !== 'mfa_required') ok(false, name + ': must refuse', r.json);
  }
  ok(true, '7 policy drift variants each refuse (disabled MFA, AMR matching reopened, bypass, no policy, and unexpected shapes)');

  for (const [name, mutate] of [['Cloudflare API answers an error status', () => { CF.http = 500; }], ['Cloudflare API times out', () => { CF.timeout = true; }]]){
    CF.org = CF.policies = 'good'; CF.http = null; CF.timeout = false; mutate(); resetDriftCache();
    const r = await req(attested);
    if (r.json.error !== 'mfa_required') ok(false, name + ': must refuse', r.json);
  }
  CF.http = null; CF.timeout = false; ok(true, 'an API error or timeout refuses, never falls back to trusting the audience alone');

  resetDriftCache(); CF.org = CF.policies = 'good';
  for (const [name, env] of [['token malformed', { ACCESS_POLICY_CHECK_TOKEN: 'short' }], ['account id malformed', { ACCESS_ACCOUNT_ID: 'not-hex' }], ['app id malformed', { ACCESS_APP_ID: '' }]]){
    resetDriftCache();
    const r = await req(Object.assign({ ADMIN_AUD_ATTESTED_MFA: 'true' }, driftEnv, env));
    if (r.json.error !== 'mfa_required') ok(false, 'missing or invalid drift configuration (' + name + '): must refuse', r.json);
  }
  ok(true, 'missing or invalid Cloudflare API credentials: refused, same as no configuration at all');

  resetDriftCache(); CF.calls = 0;
  const r1 = await req(attested); W.advance(DRIFT_CACHE_MS + 1000);
  const r2 = await req(attested);
  ok(r1.status === 200 && r2.status === 200 && CF.calls === 4, 'an expired cache entry is re-verified (2 fresh calls), not assumed still valid', CF.calls);

  resetDriftCache(); CF.calls = 0;
  const prodLike = Object.assign({}, W.env); delete prodLike.ACCESS_POLICY_CHECK_TOKEN; delete prodLike.ACCESS_ACCOUNT_ID; delete prodLike.ACCESS_APP_ID;
  ok((await req(Object.assign(prodLike, { ADMIN_AUD_ATTESTED_MFA: 'true' }))).json.error === 'mfa_required' && CF.calls === 0, 'an environment with no drift configuration of its own never inherits another environment\'s (staging/production isolation)');
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
