// The admin gate with the mocked Cloudflare Access token, and the admin routes: who gets in, what they can see, and
// the one action. Real worker modules, local D1, fake Bungie, fake Access keys.
import { world, suite } from './harness.mjs';
import { accessTeam, accessEnv, TEAM, AUD, EMAIL } from './access.mjs';
import { resetDriftCache, DRIFT_CACHE_MS, policyMfaConfirmed, adminHost, parseDuration, parseMfaDuration } from '../../worker/app/src/access.js';
const { ok, done } = suite();
const T = await accessTeam();
let B;
// the mandatory, read only configuration check (checkpoint 5, sections 22.4, 24 and 25): a second mocked host,
// api.cloudflare.com. Every body below follows Cloudflare's published OpenAPI schema (cloudflare/api-schemas,
// section 25.2): field names, types and enums are the documented ones, never invented to make a test pass. A case
// changes the good bodies through CF.mut(bodies, objects); http/timeout force a transport failure. calls and urls
// count the real requests made (not cache hits). DRIFT_HOST matches harness.mjs's APP_ORIGIN ('https://app.test').
const DRIFT_ACCOUNT = 'c'.repeat(32), DRIFT_APP = '3f1c2a7e-5b4d-4e8a-9c21-6d0f8b7a1e55', POLICY_ID = '0b9e6c3d-2a1f-4c7b-8e5d-9f3a2b1c0d4e', DRIFT_HOST = 'app.test';
const driftEnv = { ACCESS_POLICY_CHECK_TOKEN: 'z'.repeat(40), ACCESS_ACCOUNT_ID: DRIFT_ACCOUNT, ACCESS_APP_ID: DRIFT_APP };
const CF = { mut: null, http: null, timeout: false, calls: 0, urls: [] };
const cfJson = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
const iso = ms => new Date(ms).toISOString();
function cfBodies(){
  const t = iso(W.now() - 30 * 60e3); // configuration last changed half an hour before the tokens below were issued
  const mfa = () => ({ allowed_authenticators: ['totp'], mfa_disabled: false, session_duration: '1h' });
  const policy = { id: POLICY_ID, name: 'Owner only', decision: 'allow', include: [{ email: { email: EMAIL } }], exclude: [], require: [], precedence: 1, reusable: false, session_duration: '1h', mfa_config: mfa(), created_at: t, updated_at: t };
  const app = { id: DRIFT_APP, aud: AUD, type: 'self_hosted', name: 'D2 Roll Check Staging Admin', domain: DRIFT_HOST + '/admin',
    destinations: [{ type: 'public', uri: DRIFT_HOST + '/admin' }, { type: 'public', uri: DRIFT_HOST + '/api/admin' }],
    session_duration: '1h', allow_authenticate_via_warp: false, app_launcher_visible: false, http_only_cookie_attribute: true, enable_binding_cookie: false,
    mfa_config: mfa(), policies: [Object.assign({}, policy)], created_at: t, updated_at: t };
  const org = { auth_domain: TEAM, name: 'test-team', allow_authenticate_via_warp: false, session_duration: '24h', mfa_required_for_all_apps: true,
    mfa_config: { allowed_authenticators: ['totp', 'security_key'], session_duration: '1h' }, created_at: t, updated_at: t };
  const env = result => ({ success: true, errors: [], messages: [], result });
  const b = { app: env(app), org: env(org), policies: Object.assign(env([policy]), { result_info: { page: 1, per_page: 50, count: 1, total_count: 1, total_pages: 1 } }) };
  if (CF.mut) CF.mut(b, { app, org, policy });
  return b;
}
function cfApi(url){
  CF.calls++; CF.urls.push(url.replace('https://api.cloudflare.com/client/v4/accounts/' + DRIFT_ACCOUNT, ''));
  if (CF.timeout) return Promise.reject(new DOMException('t', 'TimeoutError'));
  if (CF.http) return Promise.resolve(new Response('no', { status: CF.http }));
  const b = cfBodies();
  if (/\/access\/organizations$/.test(url)) return Promise.resolve(cfJson(b.org));
  if (/\/access\/apps\/[^/?]+\/policies(\?page=1&per_page=50)?$/.test(url)) return Promise.resolve(cfJson(b.policies)); // the exact query is asserted on its own
  if (/\/access\/apps\/[^/?]+$/.test(url)) return Promise.resolve(cfJson(b.app));
  return Promise.resolve(new Response('not found', { status: 404 }));
}
const cfFetch = (u, i) => String(u).startsWith('https://api.cloudflare.com/client/v4/accounts/' + DRIFT_ACCOUNT + '/access/') ? cfApi(String(u)) : Promise.reject(new Error('unexpected ' + u));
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

console.log('6. the attested audience path and its mandatory configuration check (checkpoint 5, sections 22, 24, 25)');
const resetCF = () => { CF.mut = null; CF.http = null; CF.timeout = false; };
const attested = Object.assign({ ADMIN_AUD_ATTESTED_MFA: 'true' }, driftEnv);
let owner6, tok6;
const req = (env, token) => owner6.get('/api/admin/overview', { headers: { 'Cf-Access-Jwt-Assertion': token || tok6 }, env: Object.assign({}, W.env, env) });
// one case: the good bodies with one change, a fresh check
async function gate(mut, env, token){ resetCF(); CF.mut = mut; resetDriftCache(); const r = await req(Object.assign({}, attested, env), token); resetCF(); return r; }
async function refuseAll(label, cases){
  let bad = 0;
  for (const [name, mut, env] of cases){ const r = await gate(mut, env); if (r.json.error !== 'mfa_required'){ bad++; ok(false, label + ': ' + name + ' must refuse', r.json); } }
  if (!bad) ok(true, label + ': ' + cases.length + ' unsafe variants each refused');
}
async function acceptAll(label, cases){
  let bad = 0;
  for (const [name, mut, env] of cases){ const r = await gate(mut, env); if (r.status !== 200){ bad++; ok(false, label + ': ' + name + ' must be accepted', r.json); } }
  if (!bad) ok(true, label + ': ' + cases.length + ' safe variants accepted (the refusals are not refusing everything)');
}
{
  await W.reset(); resetDriftCache(); resetCF(); owner6 = await W.signIn('100'); tok6 = await noAmr();

  ok((await req({})).json.error === 'mfa_required', 'empty amr, flag unset: refused exactly as before (no regression)');
  ok((await req(Object.assign({}, driftEnv))).json.error === 'mfa_required', 'empty amr, drift credentials present but the flag itself unset: still refused');
  ok((await req({ ADMIN_AUD_ATTESTED_MFA: 'true' })).json.error === 'mfa_required', 'flag set but no drift credentials configured at all: disabled, not a fallback');
  for (const v of ['TRUE', '1', 'yes', ' true']) if ((await req(Object.assign({}, driftEnv, { ADMIN_AUD_ATTESTED_MFA: v }))).json.error !== 'mfa_required') ok(false, 'flag value ' + JSON.stringify(v) + ' must not enable the path');
  ok(true, 'only the literal "true" enables the path');

  resetDriftCache(); resetCF(); CF.calls = 0; CF.urls = [];
  const ok1 = await req(attested);
  ok(ok1.status === 200 && ok1.json.mfaEvidence === 'attested-audience' && CF.calls === 3, 'empty amr, attested, application+organization+policies all confirmed: accepted (3 calls)', [ok1.json, CF.calls]);
  ok(JSON.stringify(CF.urls) === JSON.stringify(['/access/apps/' + DRIFT_APP, '/access/organizations', '/access/apps/' + DRIFT_APP + '/policies?page=1&per_page=50']), 'exactly the three documented read endpoints, the policy list asked for page 1 explicitly', CF.urls);
  const ok2 = await req(attested);
  ok(ok2.status === 200 && CF.calls === 3, 'a second request within the cache window makes no further Cloudflare API call');

  const ok3 = await req(attested, await T.token(W.now()));
  ok(ok3.status === 200 && ok3.json.mfaEvidence === 'amr', 'a real amr value is still reported as amr, never relabelled, even with the flag on');
  resetDriftCache(); CF.calls = 0; CF.http = 500;
  const ok4 = await req({}, await T.token(W.now()));
  ok(ok4.status === 200 && CF.calls === 0, 'the signed amr path needs neither the flag nor the configuration check (and makes no Cloudflare API call)', [ok4.json, CF.calls]);
  resetCF();

  resetDriftCache(); CF.calls = 0;
  ok((await req(attested, await noAmr({ aud: ['e'.repeat(64)] }))).json.error === 'mfa_required' && CF.calls === 0, 'wrong (non admin) audience: refused before any check runs');
  const tampered = tok6.split('.').map((seg, i) => i === 1 ? Buffer.from(JSON.stringify(Object.assign(JSON.parse(Buffer.from(seg, 'base64url')), { note: 'tampered-after-signing' }))).toString('base64url') : seg).join('.');
  const rForged = await req(attested, tampered);
  ok(rForged.json.error === 'mfa_required' && CF.calls === 0, 'a signature that no longer matches the payload: refused before any policy API call (zero calls)', [rForged.json, CF.calls]);

  await refuseAll('binding and earlier drift variants', [
    ['application: wrong id returned', (b, o) => { o.app.id = '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b'; }],
    ['application: wrong audience returned', (b, o) => { o.app.aud = 'c'.repeat(64); }],
    ['application: audience as an array (the schema says a string)', (b, o) => { o.app.aud = [AUD]; }],
    ['application: not self-hosted', (b, o) => { o.app.type = 'bookmark'; }],
    ['application: no destinations', (b, o) => { o.app.destinations = []; }],
    ['application: /api/admin missing', (b, o) => { o.app.destinations = o.app.destinations.slice(0, 1); }],
    ['application: MFA disabled', (b, o) => { o.app.mfa_config.mfa_disabled = true; }],
    ['application: mfa_config not an object', (b, o) => { o.app.mfa_config = 'on'; }],
    ['org: no MFA methods', (b, o) => { o.org.mfa_config.allowed_authenticators = []; }],
    ['org: no mfa_config', (b, o) => { delete o.org.mfa_config; }],
    ['policy: MFA disabled', (b, o) => { o.policy.mfa_config.mfa_disabled = true; }],
    ['policy: bypass', (b, o) => { o.policy.decision = 'bypass'; }],
    ['policy: service auth (non_identity)', (b, o) => { o.policy.decision = 'non_identity'; }],
    ['policy: none at all', b => { b.policies.result = []; b.policies.result_info.count = b.policies.result_info.total_count = 0; }],
    ['policy: a null entry', b => { b.policies.result = [null]; }],
    ['policy: two allow policies', (b, o) => { b.policies.result.push(Object.assign({}, o.policy, { id: 'a1b2c3d4-0000-4000-8000-000000000001', precedence: 2 })); b.policies.result_info.count = b.policies.result_info.total_count = 2; }],
    ['policy: two allow policies, one without MFA', (b, o) => { b.policies.result.push(Object.assign({}, o.policy, { id: 'a1b2c3d4-0000-4000-8000-000000000001', precedence: 2, mfa_config: { mfa_disabled: true } })); b.policies.result_info.count = b.policies.result_info.total_count = 2; }],
    ['policy: no decision field', (b, o) => { delete o.policy.decision; }],
    ['policy: unknown decision', (b, o) => { o.policy.decision = 'weird'; }],
    ['policy: more exist than were returned', b => { b.policies.result_info.total_count = 2; b.policies.result_info.total_pages = 2; }],
    ['policy: no pagination metadata', b => { delete b.policies.result_info; }],
    ['envelope: success false', b => { b.app.success = false; }],
    ['envelope: no result', b => { delete b.org.result; }]]);

  for (const [name, mutate] of [['Cloudflare API answers an error status', () => { CF.http = 500; }], ['Cloudflare API answers 403 (for example a token without the organizations permission)', () => { CF.http = 403; }], ['Cloudflare API times out', () => { CF.timeout = true; }]]){
    resetCF(); mutate(); resetDriftCache();
    if ((await req(attested)).json.error !== 'mfa_required') ok(false, name + ': must refuse');
  }
  resetCF(); ok(true, 'an API error, a permission refusal or a timeout refuses, never falls back to trusting the audience alone');

  for (const [name, env] of [['token malformed', { ACCESS_POLICY_CHECK_TOKEN: 'short' }], ['account id malformed', { ACCESS_ACCOUNT_ID: 'not-hex' }], ['app id empty', { ACCESS_APP_ID: '' }], ['app id not a UUID', { ACCESS_APP_ID: 'd'.repeat(36) }], ['APP_ORIGIN not https', { APP_ORIGIN: 'http://app.test' }]]){
    resetDriftCache(); CF.calls = 0;
    const r = await policyMfaConfirmed({ fetch: cfFetch, now: W.now }, Object.assign({}, W.env, attested, env), { aud: AUD, team: TEAM });
    if (r.ok !== false || CF.calls !== 0) ok(false, 'missing or invalid configuration (' + name + '): must refuse with no call', [r, CF.calls]);
  }
  ok(true, 'missing or invalid Cloudflare API configuration: refused before any call, same as no configuration at all');

  resetDriftCache(); resetCF(); CF.calls = 0;
  const r1 = await req(attested); W.advance(DRIFT_CACHE_MS + 1000);
  const r2 = await req(attested);
  ok(r1.status === 200 && r2.status === 200 && CF.calls === 6, 'an expired cache entry is re-verified (3 fresh calls), not assumed still valid', CF.calls);

  resetDriftCache(); resetCF();
  ok((await req(attested)).status === 200, 'cached a successful decision');
  W.advance(DRIFT_CACHE_MS + 1000); CF.http = 500;
  const r4 = await req(attested); CF.http = null;
  ok(r4.json.error === 'mfa_required', 'an expired successful cache entry, refreshed by a failing API call, is refused', r4.json);

  resetDriftCache(); resetCF(); CF.calls = 0;
  await req(attested); const callsAfterFirst = CF.calls;
  await req(Object.assign({}, attested, { ACCESS_APP_ID: '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d' }));
  ok(CF.calls > callsAfterFirst, 'changing the application id is a different cache key', [callsAfterFirst, CF.calls]);

  resetDriftCache(); resetCF(); CF.calls = 0;
  const [c1, c2] = await Promise.all([req(attested), req(attested)]);
  ok(c1.status === 200 && c2.status === 200 && CF.calls === 3, 'two concurrent requests for the same configuration share one in-flight check: exactly 3 calls', CF.calls);

  resetDriftCache(); resetCF(); await owner6.signIn('100'); tok6 = await noAmr();
  ok((await req(attested)).status === 200, 'a live, already-authorized session reads the dashboard normally');
  CF.mut = (b, o) => { o.policy.mfa_config.mfa_disabled = true; }; W.advance(DRIFT_CACHE_MS + 1000);
  const afterDrift = await req(attested);
  ok(afterDrift.json.error === 'mfa_required', 'the same session, same token, same cookie: refused on its very next request once drift is detected', afterDrift.json);
  resetCF();

  resetDriftCache(); resetCF(); CF.calls = 0;
  const prodLike = Object.assign({}, W.env); delete prodLike.ACCESS_POLICY_CHECK_TOKEN; delete prodLike.ACCESS_ACCOUNT_ID; delete prodLike.ACCESS_APP_ID;
  const isoR = await owner6.get('/api/admin/overview', { headers: { 'Cf-Access-Jwt-Assertion': tok6 }, env: Object.assign(prodLike, { ADMIN_AUD_ATTESTED_MFA: 'true' }) });
  ok(isoR.json.error === 'mfa_required' && CF.calls === 0, 'an environment with no drift configuration of its own never inherits another environment\'s', [isoR.json, CF.calls]);
}

console.log('7. final adversarial review (checkpoint 5, section 25): each new control rejects the configuration it exists for');
{
  await W.reset(); resetDriftCache(); resetCF(); owner6 = await W.signIn('100'); tok6 = await noAmr();
  const dest = uris => (b, o) => { o.app.destinations = uris.map(uri => ({ type: 'public', uri })); };
  const H2 = DRIFT_HOST;

  // finding 1: exact, canonical host and path (the old substring check accepted most of these)
  await refuseAll('F1 destinations by substring', [
    ['a longer hostname that contains ours', dest(['evil' + H2 + '/admin', 'evil' + H2 + '/api/admin'])],
    ['our hostname as a prefix of another', dest([H2 + '.evil.example/admin', H2 + '.evil.example/api/admin'])],
    ['a path that merely starts with /admin', dest([H2 + '/administrator', H2 + '/api/administrator'])],
    ['/admin under another path', dest([H2 + '/x/admin', H2 + '/x/api/admin'])],
    ['a wildcard path', dest([H2 + '/admin*', H2 + '/api/admin*'])],
    ['a wildcard subdomain', dest(['*.' + H2 + '/admin', '*.' + H2 + '/api/admin'])],
    ['a trailing slash (does not cover /admin itself)', dest([H2 + '/admin/', H2 + '/api/admin/'])],
    ['a scheme', dest(['https://' + H2 + '/admin', 'https://' + H2 + '/api/admin'])],
    ['a port', dest([H2 + ':8443/admin', H2 + ':8443/api/admin'])],
    ['a query', dest([H2 + '/admin?x=1', H2 + '/api/admin'])],
    ['percent encoding', dest([H2 + '/%61dmin', H2 + '/api/admin'])],
    ['a different path case', dest([H2 + '/Admin', H2 + '/api/admin'])],
    ['the same path twice', dest([H2 + '/admin', H2 + '/admin'])],
    ['a third destination', dest([H2 + '/admin', H2 + '/api/admin', H2 + '/other'])],
    ['domain is not one of the two', (b, o) => { o.app.domain = H2; }],
    ['no domain', (b, o) => { delete o.app.domain; }],
    ['destinations absent, only the deprecated self_hosted_domains', (b, o) => { delete o.app.destinations; o.app.self_hosted_domains = [H2 + '/admin', H2 + '/api/admin']; }]]);
  await acceptAll('F1 canonical forms', [
    ['an upper case hostname', dest([H2.toUpperCase() + '/admin', H2.toUpperCase() + '/api/admin'])],
    ['the other order', dest([H2 + '/api/admin', H2 + '/admin'])],
    ['empty overrides', (b, o) => { o.app.destinations.forEach(d => { d.overrides = []; }); }]]);
  ok(adminHost('https://app.test') === 'app.test' && adminHost('https://APP.test/') === 'app.test' && ['http://app.test', 'https://app.test:8443', 'https://app.test/x', 'https://u:p@app.test', 'https://app.test/?q', '', 'app.test', 'https://localhost'].every(x => adminHost(x) === null), 'APP_ORIGIN is reduced to one canonical https hostname, or refused');

  // finding 2: destination types, overrides and other ways in
  await refuseAll('F2 destination types and overrides', [
    ['a public override on /admin/*', (b, o) => { o.app.destinations[0].overrides = [{ path_pattern: '/admin/*', behavior: 'public' }]; }],
    ['a public override on another path', (b, o) => { o.app.destinations[1].overrides = [{ path_pattern: '/api/admin/overview', behavior: 'public' }]; }],
    ['overrides not an array', (b, o) => { o.app.destinations[0].overrides = {}; }],
    ['a private destination', (b, o) => { o.app.destinations[1] = { type: 'private', hostname: H2, cidr: '10.0.0.0/8' }; }],
    ['a Worker destination', (b, o) => { o.app.destinations[1] = { type: 'worker', worker_id: 'w1' }; }],
    ['all Workers', (b, o) => { o.app.destinations[1] = { type: 'all_workers' }; }],
    ['preview Workers', (b, o) => { o.app.destinations[1] = { type: 'preview_worker', worker_id: 'w1' }; }],
    ['an MCP portal destination', (b, o) => { o.app.destinations[1] = { type: 'via_mcp_server_portal', mcp_server_id: 'm1' }; }],
    ['an unknown destination type', (b, o) => { o.app.destinations[1].type = 'public_v2'; }],
    ['no destination type', (b, o) => { delete o.app.destinations[1].type; }],
    ['an unknown destination property', (b, o) => { o.app.destinations[0].bypass = true; }],
    ['WARP authentication on the application', (b, o) => { o.app.allow_authenticate_via_warp = true; }],
    ['WARP authentication from the organization, the application silent', (b, o) => { delete o.app.allow_authenticate_via_warp; o.org.allow_authenticate_via_warp = true; }],
    ['WARP flag not a boolean', (b, o) => { o.app.allow_authenticate_via_warp = 'false'; }],
    ['OPTIONS preflight bypass', (b, o) => { o.app.options_preflight_bypass = true; }],
    ['cloudflared automatic authentication', (b, o) => { o.app.skip_interstitial = true; }],
    ['clientless isolation URL', (b, o) => { o.app.use_clientless_isolation_app_launcher_url = true; }],
    ['Access as an OAuth server (enabled defaults to true)', (b, o) => { o.app.oauth_configuration = { dynamic_client_registration: { enabled: true } }; }],
    ['service tokens read from a header', (b, o) => { o.app.read_service_tokens_from_header = 'X-Token'; }]]);
  await acceptAll('F2 documented safe values', [
    ['the application says no to WARP, overriding the organization', (b, o) => { o.app.allow_authenticate_via_warp = false; o.org.allow_authenticate_via_warp = true; }],
    ['OAuth configuration explicitly disabled', (b, o) => { o.app.oauth_configuration = { enabled: false }; }],
    ['flags explicitly false', (b, o) => { Object.assign(o.app, { options_preflight_bypass: false, skip_interstitial: false, use_clientless_isolation_app_launcher_url: false }); }]]);

  // finding 3: effective Independent MFA from documented fields only
  await refuseAll('F3 MFA requirement', [
    ['organization does not apply MFA to all applications', (b, o) => { o.org.mfa_required_for_all_apps = false; }],
    ['mfa_required_for_all_apps absent (documented default false)', (b, o) => { delete o.org.mfa_required_for_all_apps; }],
    ['mfa_required_for_all_apps as text', (b, o) => { o.org.mfa_required_for_all_apps = 'true'; }],
    ['organization authenticators absent', (b, o) => { delete o.org.mfa_config.allowed_authenticators; }],
    ['organization: SSH authenticators only (none for a browser)', (b, o) => { o.org.mfa_config.allowed_authenticators = ['piv_key']; }],
    ['organization: an undocumented method', (b, o) => { o.org.mfa_config.allowed_authenticators = ['totp', 'sms']; }],
    ['identity provider AMR matching on for 24h', (b, o) => { o.org.mfa_config.amr_matching_session_duration = '24h'; }],
    ['identity provider AMR matching on every login (0m is still on)', (b, o) => { o.org.mfa_config.amr_matching_session_duration = '0m'; }],
    ['AMR matching on, with the old fictional amr_matching_enabled false beside it', (b, o) => { o.org.mfa_config.amr_matching_enabled = false; o.org.mfa_config.amr_matching_session_duration = '1h'; }],
    ['application: mfa_disabled as text', (b, o) => { o.app.mfa_config.mfa_disabled = 'false'; }],
    ['application: empty authenticators', (b, o) => { o.app.mfa_config.allowed_authenticators = []; }],
    ['application: an infrastructure authenticator', (b, o) => { o.app.mfa_config.allowed_authenticators = ['piv_key']; }],
    ['application: an unknown authenticator', (b, o) => { o.app.mfa_config.allowed_authenticators = ['email']; }],
    ['application: authenticators not a list', (b, o) => { o.app.mfa_config.allowed_authenticators = 'totp'; }],
    ['application disables MFA, the policy requires it (a policy cannot re-enable it)', (b, o) => { o.app.mfa_config = { mfa_disabled: true }; }],
    ['policy: mfa_config not an object', (b, o) => { o.policy.mfa_config = true; }],
    ['policy: an unknown authenticator', (b, o) => { o.policy.mfa_config.allowed_authenticators = ['sms']; }],
    ['policy disables MFA, the application requires it (policy wins)', (b, o) => { o.policy.mfa_config = { mfa_disabled: true }; }]]);
  await acceptAll('F3 documented inheritance', [
    ['application and policy both inherit the organization (no mfa_config)', (b, o) => { delete o.app.mfa_config; delete o.policy.mfa_config; }],
    ['application custom, policy inherits', (b, o) => { delete o.policy.mfa_config; }],
    ['only security keys and biometrics', (b, o) => { o.app.mfa_config.allowed_authenticators = o.policy.mfa_config.allowed_authenticators = ['security_key', 'biometrics']; }],
    ['organization also allows SSH methods besides a browser one', (b, o) => { o.org.mfa_config.allowed_authenticators = ['totp', 'piv_key']; }]]);

  // finding 4: the one hour admin session, for token lifetime and every MFA session duration
  await refuseAll('F4 session durations', [
    ['application tokens for 24h', (b, o) => { o.app.session_duration = '24h'; }],
    ['application session absent (documented default 24h)', (b, o) => { delete o.app.session_duration; }],
    ['application 1h0m1s', (b, o) => { o.app.session_duration = '1h0m1s'; }],
    ['application session malformed', (b, o) => { o.app.session_duration = '1 hour'; }],
    ['application session negative', (b, o) => { o.app.session_duration = '-1h'; }],
    ['application session as a number', (b, o) => { o.app.session_duration = 3600; }],
    ['policy tokens for 2h (the policy value wins)', (b, o) => { o.policy.session_duration = '2h'; }],
    ['policy session malformed', (b, o) => { o.policy.session_duration = 'forever'; }],
    ['application MFA session 2h', (b, o) => { o.app.mfa_config.session_duration = '2h'; }],
    ['policy MFA session 61m', (b, o) => { o.policy.mfa_config.session_duration = '61m'; }],
    ['organization MFA session 24h (applies wherever nothing lower is set)', (b, o) => { o.org.mfa_config.session_duration = '24h'; }],
    ['organization MFA session absent', (b, o) => { delete o.org.mfa_config.session_duration; }],
    ['MFA session in seconds (only m and h are documented)', (b, o) => { o.app.mfa_config.session_duration = '3600s'; }],
    ['MFA session in days', (b, o) => { o.policy.mfa_config.session_duration = '1d'; }],
    ['MFA session empty', (b, o) => { o.app.mfa_config.session_duration = ''; }]]);
  await acceptAll('F4 within one hour', [
    ['application 59m59s, policy inherits', (b, o) => { o.app.session_duration = '59m59s'; delete o.policy.session_duration; }],
    ['policy 30m under a 1h application', (b, o) => { o.policy.session_duration = '30m'; }],
    ['MFA on every login (0m)', (b, o) => { o.app.mfa_config.session_duration = '0m'; }],
    ['MFA sessions set only at the organization', (b, o) => { delete o.app.mfa_config.session_duration; delete o.policy.mfa_config.session_duration; }]]);
  ok(parseDuration('2h45m') === 9900e3 && parseDuration('300ms') === 300 && parseDuration('1.5h') === 5400e3 && parseDuration('1h') === 3600e3 &&
     [undefined, '', 'h', '1', '1d', '1h ', ' 1h', '-1h', '1hh', '+1h'].every(x => parseDuration(x) === null) &&
     parseMfaDuration('1h') === 3600e3 && parseMfaDuration('90m') === 5400e3 && parseMfaDuration('1h30m') === 5400e3 &&
     ['', '1s', '1d', 'm', '1.5h', '1m1h'].every(x => parseMfaDuration(x) === null), 'duration parsers accept only the documented formats');

  // finding 5: the policy list is provably complete and agrees with the application
  await refuseAll('F5 pagination and completeness', [
    ['count does not match the array (2 returned, count 1)', (b, o) => { b.policies.result.push(Object.assign({}, o.policy, { id: 'a1b2c3d4-0000-4000-8000-000000000002' })); }],
    ['count 0 with one returned', b => { b.policies.result_info.count = 0; }],
    ['total_count as text', b => { b.policies.result_info.total_count = '1'; }],
    ['count as text', b => { b.policies.result_info.count = '1'; }],
    ['page 2', b => { b.policies.result_info.page = 2; }],
    ['page absent', b => { delete b.policies.result_info.page; }],
    ['total_pages 2', b => { b.policies.result_info.total_pages = 2; }],
    ['per_page smaller than what was returned', b => { b.policies.result_info.per_page = 0; }],
    ['result_info not an object', b => { b.policies.result_info = [1]; }],
    ['result not an array', b => { b.policies.result = { 0: b.policies.result[0] }; }],
    ['the application embeds two policies', (b, o) => { o.app.policies.push({ id: 'a1b2c3d4-0000-4000-8000-000000000003', decision: 'deny' }); }],
    ['the application embeds a different policy id', (b, o) => { o.app.policies[0] = Object.assign({}, o.app.policies[0], { id: 'a1b2c3d4-0000-4000-8000-000000000004' }); }],
    ['the application embeds a bypass', (b, o) => { o.app.policies[0] = Object.assign({}, o.app.policies[0], { decision: 'bypass' }); }],
    ['policy without an id', (b, o) => { delete o.policy.id; }]]);
  await acceptAll('F5 complete list', [['total_pages and per_page absent (optional in the schema)', b => { delete b.policies.result_info.total_pages; delete b.policies.result_info.per_page; }], ['no embedded list on the application', (b, o) => { delete o.app.policies; }]]);

  // finding 6: exactly one policy of any kind
  const deny = o => Object.assign({}, o.policy, { id: 'a1b2c3d4-0000-4000-8000-000000000005', decision: 'deny', precedence: 2, include: [{ everyone: {} }] });
  await refuseAll('F6 one policy only', [
    ['allow plus deny', (b, o) => { const d = deny(o); b.policies.result.push(d); o.app.policies.push({ id: d.id, decision: 'deny' }); b.policies.result_info.count = b.policies.result_info.total_count = 2; }],
    ['deny only', (b, o) => { b.policies.result = [deny(o)]; o.app.policies = [{ id: deny(o).id, decision: 'deny' }]; }],
    ['cross-account policy resolution', (b, o) => { o.policy.policy_resolution_account_id = 'e'.repeat(32); }],
    ['infrastructure connection rules', (b, o) => { o.policy.connection_rules = { ssh: { usernames: ['root'] } }; }]]);

  // finding 7: every configuration value the decision used is in the cache key
  {
    resetDriftCache(); resetCF(); CF.calls = 0;
    const deps = { fetch: cfFetch, now: W.now }, env1 = Object.assign({}, W.env, attested), cfg = { aud: AUD, team: TEAM };
    const a = await policyMfaConfirmed(deps, env1, cfg), callsA = CF.calls;
    const b2 = await policyMfaConfirmed(deps, Object.assign({}, env1, { APP_ORIGIN: 'https://other.test' }), cfg);
    ok(a.ok === true && b2.ok === false && CF.calls === callsA + 1, 'a different APP_ORIGIN within the cache window: checked afresh and refused (its destinations are for app.test), never the cached success', [a, b2, CF.calls]);
    const c = await policyMfaConfirmed(deps, env1, { aud: AUD, team: 'other-team.cloudflareaccess.com' });
    ok(c.ok === true && CF.calls === callsA + 4, 'a different team is a different cache key as well', CF.calls);
    const d = await policyMfaConfirmed(deps, Object.assign({}, env1, { ACCESS_POLICY_CHECK_TOKEN: 'y'.repeat(40) }), cfg);
    ok(d.ok === true && CF.calls === callsA + 7, 'and a different credential', CF.calls);
    const e = await policyMfaConfirmed(deps, env1, cfg);
    ok(e.ok === true && CF.calls === callsA + 10, 'back to the original configuration: checked afresh (one cache slot; another key\'s decision never answers for it)', CF.calls);
  }

  // finding 8: a token issued before the configuration it relies on last changed (for example a session from
  // before MFA was enforced) never passes, whichever of the three records changed
  {
    const now = () => iso(W.now() - 2000);
    await refuseAll('F8 tokens older than the configuration', [
      ['application changed after the token was issued', (b, o) => { o.app.updated_at = now(); }],
      ['policy changed after the token was issued', (b, o) => { o.policy.updated_at = now(); }],
      ['organization changed after the token was issued (for example MFA enforced there)', (b, o) => { o.org.updated_at = now(); }],
      ['application updated_at absent', (b, o) => { delete o.app.updated_at; }],
      ['policy updated_at malformed', (b, o) => { o.policy.updated_at = 'yesterday'; }],
      ['organization updated_at absent', (b, o) => { delete o.org.updated_at; }]]);
    const fresh = await noAmr({ iat: Math.floor(W.now() / 1000) });
    const r = await gate((b, o) => { o.policy.updated_at = now(); }, {}, fresh);
    ok(r.status === 200, 'a token issued after that change (a new login under the current configuration) is accepted', r.json);
  }
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
