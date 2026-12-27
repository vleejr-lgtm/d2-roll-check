// The admin gate with the mocked Cloudflare Access token and the passkey step-up, and the admin routes: who gets in,
// what they can see, and the one action. Real worker modules, local D1, fake Bungie, fake Access keys, a software
// passkey (passkey.mjs). The passkey ceremonies themselves are tested in webauthn_tests.mjs.
import { world, suite, ORIGIN } from './harness.mjs';
import { accessTeam, accessEnv, accessTarget } from './access.mjs';
import { authenticator, makeCode } from './passkey.mjs';
const { ok, done } = suite();
const T = await accessTeam();
let B, PK = null;
const W = await world({ deps: { fetch: (u, i) => {
  const t = accessTarget(u);
  if (t === 'certs') return Promise.resolve(T.certs());
  if (t === 'team') return Promise.reject(new Error('unexpected Access call ' + u));
  if (t === 'cloudflare-api') return Promise.reject(new Error('no Cloudflare API call is ever made: the attested audience check is retired'));
  return B.fetch(u, i);
} }, env: Object.assign({ ADMIN_BNET_IDS: '100' }, accessEnv) });
B = W.B;
const H = 3600;
const with_ = async (br, path, token, o = {}) => br[o.post ? 'post' : 'get'](path, ...(o.post ? [o.post, { headers: Object.assign({ 'Cf-Access-Jwt-Assertion': token }, o.headers), origin: o.origin }] : [{ headers: Object.assign({ 'Cf-Access-Jwt-Assertion': token }, o.headers) }]));
// the owner's passkey step-up on this browser's session (enrolling one first after a reset)
async function stepped(b){
  const h = async () => ({ headers: { 'Cf-Access-Jwt-Assertion': await T.token(W.now()) } });
  if (!PK || (await W.count('admin_wa_credentials')) === 0){
    PK = authenticator(); W.env.ADMIN_WA_ENROLL_CODE = makeCode('e', '100', 'app.test', W.now() + 59 * 60e3);
    const o = await b.post('/api/admin/wa/options', { purpose: 'register', code: W.env.ADMIN_WA_ENROLL_CODE }, await h());
    await b.post('/api/admin/wa/verify', { purpose: 'register', response: PK.create(o.json.options, ORIGIN), nickname: 'Phone' }, await h());
  }
  const o = await b.post('/api/admin/wa/options', { purpose: 'authenticate' }, await h());
  const v = await b.post('/api/admin/wa/verify', { purpose: 'authenticate', response: PK.get(o.json.options, ORIGIN) }, await h());
  if (v.status !== 200) throw new Error('step-up failed ' + JSON.stringify(v.json));
  return b;
}
const signedStepped = async bnet => stepped(await W.signIn(bnet));

console.log('1. only a complete, valid Access token, then a passkey step-up, opens the gate');
{
  await W.reset(); const owner = await W.signIn('100');
  const good = await T.token(W.now());
  ok((await with_(owner, '/api/admin/overview', good)).json.error === 'webauthn_required', 'owner, fresh sign-in, valid Access token with amr mfa: still needs the passkey step-up');
  await stepped(owner);
  ok((await with_(owner, '/api/admin/overview', good)).status === 200, 'with the step-up: allowed');
  // 05J: the console header names the environment from a plain variable (never a secret); not declared = null, anything else is ignored
  const envOf = async v => (await owner.get('/api/admin/overview', { headers: { 'Cf-Access-Jwt-Assertion': good }, env: Object.assign({}, W.env, { ENVIRONMENT: v }) })).json.config.environment;
  ok(await envOf('staging') === 'staging' && await envOf('production') === 'production' && await envOf('local') === 'local', 'overview reports the declared environment');
  ok(await envOf(undefined) === null && await envOf('Prod; DROP') === null && await envOf('') === null, 'an undeclared or unknown environment value is null, never echoed');
  // amr is no input any more, in either direction: Independent MFA leaves it empty, and the passkey is the evidence
  let amrBad = [];
  for (const amr of [undefined, [], ['pwd'], ['pwd', 'sms'], ['otp'], 'mfa', ['hwk']]) if ((await with_(owner, '/api/admin/overview', await T.token(W.now(), { amr }))).status !== 200) amrBad.push(amr);
  ok(!amrBad.length, 'with the step-up, any amr (none, password, text message, one time code) is accepted: amr neither opens nor closes the gate', amrBad);
  const cases = [
    ['no token', ''], ['not a token', 'abc'], ['four parts', good + '.x'], ['unsigned (alg none)', await T.token(W.now(), {}, { alg: 'none' }, 'none')],
    ['another algorithm named', await T.token(W.now(), {}, { alg: 'HS256' })], ['an unknown key id', await T.token(W.now(), {}, { kid: 'nope' })],
    ['signed by another key', await T.token(W.now(), {}, {}, 'other')], ['payload changed after signing', good.split('.').map((p, i) => i === 1 ? Buffer.from(JSON.stringify(Object.assign(JSON.parse(Buffer.from(p, 'base64url')), { email: 'x@y.z' }))).toString('base64url') : p).join('.')],
    ['another team', await T.token(W.now(), { iss: 'https://evil.cloudflareaccess.com' })], ['another application', await T.token(W.now(), { aud: ['c'.repeat(64)] })],
    ['expired', await T.token(W.now(), { exp: Math.floor(W.now() / 1000) - 1 })], ['no expiry', await T.token(W.now(), { exp: undefined })], ['not valid yet', await T.token(W.now(), { nbf: Math.floor(W.now() / 1000) + 600 })],
    ['issued in the future', await T.token(W.now(), { iat: Math.floor(W.now() / 1000) + 600 })], ['issued more than an hour ago', await T.token(W.now(), { iat: Math.floor(W.now() / 1000) - H - 60 })],
    ['an organization token', await T.token(W.now(), { type: 'org' })], ['another e-mail', await T.token(W.now(), { email: 'someone@example.test' })],
    ['no subject', await T.token(W.now(), { sub: undefined })], ['an empty subject', await T.token(W.now(), { sub: '' })], ['a subject that is not text', await T.token(W.now(), { sub: 7 })]];
  for (const [name, token] of cases){
    const r = await with_(owner, '/api/admin/overview', token);
    if (r.status !== 403 || r.json.error !== 'access_required') ok(false, name + ' refused', r.json);
  }
  ok(true, cases.length + ' defective tokens are refused with access_required, step-up or not');
  for (const [name, f] of [['the certificate address fails', () => new Response('no', { status: 500 })], ['it redirects', () => new Response('', { status: 302, headers: { Location: 'https://evil.example/' } })], ['it times out', () => { throw new DOMException('t', 'TimeoutError'); }]]){
    T.down = f; ok((await with_(owner, '/api/admin/overview', good)).status === 403, name + ': refused'); T.down = null;
  }
  for (const [name, env] of [['team', { ACCESS_TEAM_DOMAIN: 'evil.example' }], ['audience', { ACCESS_AUD: '' }], ['e-mail list', { ADMIN_ACCESS_EMAILS: '' }]]){
    const r = await owner.get('/api/admin/overview', { headers: { 'Cf-Access-Jwt-Assertion': good }, env: Object.assign({}, W.env, env) });
    ok(r.status === 403 && r.json.error === 'access_unavailable', 'Access not configured (' + name + '): closed', r.json);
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
  const page = await with_(owner, '/admin', t);
  // every script tag in the page names a file, and no tag carries an inline style or handler
  const low = page.text.toLowerCase(), scripts = low.split('<script').slice(1);
  ok(page.status === 200 && /Command operations/.test(page.text) && scripts.length === 1 && scripts.every(x => x.startsWith(' src="/admin/app.js"></script')) && !/\s(style|on[a-z]+)\s*=/.test(low), 'the dashboard page, with no inline script or style', page.text);
  const csp = page.headers.get('Content-Security-Policy');
  ok(/script-src 'self';/.test(csp) && !/unsafe/.test(csp) && /frame-ancestors 'none'/.test(csp) && page.headers.get('Cache-Control') === 'no-store' && /noindex/.test(page.headers.get('X-Robots-Tag')), 'strict policy, never cached, not indexed', csp);
  ok((await with_(owner, '/admin/app.js', t)).headers.get('Content-Type').startsWith('text/javascript') && (await with_(owner, '/admin/app.css', t)).status === 200, 'its script and styles are behind the same gate');
  for (const p of ['/admin', '/admin/app.js', '/admin/app.css']){
    if ((await owner.get(p)).status !== 403 || (await W.browser().get(p)).status !== 401) ok(false, p + ' refused without the Access token or a session');
  }
  ok((await with_(owner, '/admin/secrets', t)).json.error === 'webauthn_required', 'an unknown page before the step-up: refused, not even a 404');
  await stepped(owner);
  ok((await with_(owner, '/admin/secrets', t)).status === 404 && (await with_(owner, '/admin', t, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status === 403, 'unknown pages 404; a cross site request without navigation metadata is refused');
}

console.log('3b. one canonical address: /admin');
{
  await W.reset(); const owner = await W.signIn('100'); const t = await T.token(W.now());
  const at = async (path, br = owner, token) => { const r = await br.get(path, token ? { headers: { 'Cf-Access-Jwt-Assertion': token } } : undefined); return { status: r.status, to: r.headers.get('location') }; };
  // a redirect reveals nothing, so it needs no session and no Access token: signed out, signed in, with or without the step-up
  for (const [from, to] of [['/admin/', '/admin'], ['/admin/?utm_source=newsletter', '/admin'], ['/admin?utm_source=x&utm_medium=y&utm_campaign=z', '/admin'], ['/admin?fbclid=1&gclid=2', '/admin'],
    ['/admin?v=1a2b3c4d', '/admin'], ['/admin?b=abc', '/admin'], ['/admin/?utm_source=x&v=1', '/admin'], ['/admin?utm_source=x&code=keepme&state=s1', '/admin?code=keepme&state=s1'], ['/admin?other=1', null]]){
    for (const [who, br] of [['signed out', W.browser()], ['signed in', owner]]){
      const r = await at(from, br);
      ok(to ? r.status === 308 && r.to === to : r.status !== 308 && r.status !== 301 && r.status !== 302, who + ': ' + from + (to ? ' -> ' + to + ' (308)' : ' is not redirected'), r);
    }
  }
  ok((await at('/admin')).status === 403 && (await at('/admin', W.browser())).status === 401, 'the canonical address itself stays behind the gate: no Access token 403, no session 401');
  ok((await at('/admin/app.js', W.browser())).status === 401 && (await at('/admin/app.css', W.browser())).status === 401 && !(await at('/admin/app.js?utm_source=x', W.browser())).to, 'the console script and styles are not redirected (paths under /admin/ stay)');
  // other routes are untouched: the app home redirect, an unknown path
  const home = await at('/', W.browser()); ok(home.status === 303 && home.to === '/index.html', 'the site root still goes to index.html', home);
  // an allowed page load at the canonical address is still a full page and carries no redirect
  await stepped(owner); const pg = await with_(owner, '/admin?keep=1', t);
  ok(pg.status === 200 && !pg.headers.get('location'), 'a parameter that is not tracking is kept and the page loads');
  // utility: the same rule as a pure function
  const { canonicalAdmin } = await import('../../worker/app/src/admin.js');
  const c = x => canonicalAdmin(new URL('https://h' + x));
  ok(c('/admin') === null && c('/admin/') === '/admin' && c('/admin?utm_x=1') === '/admin' && c('/administrator') === null && c('/admin/app.js?utm_source=a') === null && c('/api/admin/overview?utm_source=a') === null, 'canonicalAdmin touches only /admin and /admin/');
}

console.log('3c. the one cross-site exception: a top level GET navigation to exactly /admin (after the Access login)');
{
  await W.reset(); const owner = await W.signIn('100'); const t = await T.token(W.now());
  const nav = { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' };
  const go = (br, path, h, token = t) => with_(br, path, token, { headers: h });
  // before the step-up: the shell loads (the passkey gate must be reachable), private data does not
  const page = await go(owner, '/admin', nav);
  ok(page.status === 200 && /Command operations/.test(page.text), 'cross-site top level navigation to /admin loads the shell (before the step-up, so the passkey gate is reachable)');
  ok(!/"signedIn"|webauthn_required|"counts"/.test(page.text), 'the shell holds no admin data');
  ok((await go(owner, '/api/admin/overview', nav)).status === 403 && (await go(owner, '/api/admin/overview', nav)).json.error === 'cross_site', 'the same headers on /api/admin/overview: still cross_site');
  // the gate behind the exception is unchanged
  ok((await go(W.browser(), '/admin', nav)).status === 401, 'no session: 401');
  ok((await go(owner, '/admin', nav, '')).status === 403, 'no Access token: 403');
  { const r = await go(await W.signIn('101'), '/admin', nav); ok(r.status === 403 && !r.json && !/not_admin|"error"/.test(r.text), 'a non-owner: refused with a plain page that names no reason (3d)'); }
  // every neighbouring case stays refused
  const bad = [];
  const variants = [
    ['Dest iframe', { Dest: 'iframe' }], ['Dest script', { Dest: 'script' }], ['Dest image', { Dest: 'image' }], ['Dest empty', { Dest: 'empty' }], ['Dest object', { Dest: 'object' }], ['Dest missing', { Dest: null }],
    ['Mode cors', { Mode: 'cors' }], ['Mode no-cors', { Mode: 'no-cors' }], ['Mode same-origin', { Mode: 'same-origin' }], ['Mode missing', { Mode: null }],
    ['same-site', { Site: 'same-site' }], ['unknown site value', { Site: 'evil' }]];
  for (const [name, v] of variants){
    const h = Object.assign({}, nav); if ('Dest' in v) { if (v.Dest) h['Sec-Fetch-Dest'] = v.Dest; else delete h['Sec-Fetch-Dest']; }
    if ('Mode' in v) { if (v.Mode) h['Sec-Fetch-Mode'] = v.Mode; else delete h['Sec-Fetch-Mode']; }
    if ('Site' in v) h['Sec-Fetch-Site'] = v.Site;
    const r = await go(owner, '/admin', h); if (r.status !== 403 || r.json?.error !== 'cross_site') bad.push(name + ' ' + r.status);
  }
  ok(!bad.length, 'wrong Dest, wrong Mode, same-site and unknown site values are refused with cross_site', bad);
  for (const p of ['/admin/app.js', '/admin/app.css', '/admin/secrets', '/api/admin/overview', '/api/session', '/api/sessions']){
    const r = await go(owner, p, nav); if (r.status !== 403 || r.json?.error !== 'cross_site') bad.push(p + ' ' + r.status);
  }
  ok(!bad.length, 'other paths with navigation headers stay cross_site', bad);
  const post = await with_(owner, '/admin', t, { post: {}, headers: nav, origin: 'https://evil.example' });
  ok(post.status === 403, 'a cross-site POST to /admin is refused', post.status);
  // an Origin header that is present must still match
  ok((await go(owner, '/admin', Object.assign({ Origin: 'https://evil.example' }, nav))).json?.error === 'origin_not_allowed', 'a navigation carrying a foreign Origin is refused');
  ok((await go(owner, '/admin', { 'Sec-Fetch-Site': 'same-origin' })).status === 200 && (await go(owner, '/admin', {})).status === 200, 'same-origin and header-less requests behave as before');
  // after the step-up the API is still same-origin only
  await stepped(owner);
  ok((await go(owner, '/api/admin/overview', nav)).json.error === 'cross_site' && (await go(owner, '/api/admin/overview', {})).status === 200, 'with the step-up, a cross-site API read is refused, a same-origin one works');
}

console.log('3d. /admin opened by a person: sign in recovery, never raw JSON (05J, owner finding)');
{
  await W.reset(); const owner = await W.signIn('100'); const t = await T.token(W.now());
  const nav = { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', Accept: 'text/html' };
  const go = (br, path, h, token = t) => with_(br, path, token, { headers: h });
  // no session: a page with one button, not JSON
  const out = await go(W.browser(), '/admin', nav);
  ok(out.status === 401 && /text\/html/.test(out.headers.get('content-type')) && !out.json && !/signin_required|"error"/.test(out.text), 'no session: an HTML sign in page, no JSON text');
  ok(/<a class="btn" href="\/auth\/console">/.test(out.text) && !/<form/.test(out.text), '/admin only points to /auth/console (a top level GET): no form posts from a path the admin Access session may not cover');
  const startp = await go(W.browser(), '/auth/console', nav, '');
  ok(startp.status === 200 && /<form method="post" action="\/auth\/login">/.test(startp.text) && /name="return" value="\/admin"/.test(startp.text) && /same-origin/.test(startp.headers.get('referrer-policy') || ''), '/auth/console holds the form: posts to /auth/login, fixed /admin return, same-origin referrer policy');
  const csp = out.headers.get('content-security-policy') || '';
  ok(!/unsafe-inline|unsafe-eval/.test(csp) && /script|default-src 'none'/.test(csp) && !/script-src/.test(csp) && /form-action 'none'/.test(csp) && /style-src 'sha256-/.test(csp) && /form-action 'self' https:\/\/www\.bungie\.net/.test(startp.headers.get('content-security-policy') || ''), 'no script, a hashed style; /admin posts nowhere, /auth/console only to itself and bungie.net');
  ok(/no-store/.test(out.headers.get('cache-control') || ''), 'not cached');
  // the API stays JSON for the same missing session, with or without navigation headers
  for (const h of [{}, { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' }]){
    const a = await go(W.browser(), '/api/admin/overview', h); ok(a.status === 401 && a.json && a.json.error === 'signin_required', 'the admin API answers JSON signin_required');
  }
  ok((await go(W.browser(), '/admin', { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' })).json?.error === 'signin_required', 'a script request (fetch) to /admin still gets JSON');
  ok((await go(W.browser(), '/admin/app.js', nav)).json?.error === 'signin_required' && (await go(W.browser(), '/api/admin/overview', nav)).json?.error !== undefined, 'only /admin itself gets the page: other admin addresses stay JSON');
  // an old sign in: the same page, with its own sentence
  W.advance(16 * 60e3); const old = await go(owner, '/admin', nav, await T.token(W.now()));
  ok(old.status === 403 && !old.json && /older than 15 minutes/.test(old.text) && /href="\/auth\/console"/.test(old.text), 'an older sign in: the sign in page says so');
  // a missing Access token or a non-owner: plain refusal, no reason, no sign in button
  const cur = await W.signIn('100'); const t2 = await T.token(W.now());
  const noAccess = await go(cur, '/admin', nav, ''); ok(noAccess.status === 403 && !noAccess.json && !/auth\/login|access_required/.test(noAccess.text), 'no Access token: a plain refusal page that names nothing');
  const other = await go(await W.signIn('101'), '/admin', nav); ok(other.status === 403 && !/auth\/login|not_admin/.test(other.text), 'a non-owner: a plain refusal page');
  // signed in owner before the step-up: the shell loads (the passkey gate), unchanged
  const shell = await go(await W.signIn('100'), '/admin', nav); ok(shell.status === 200 && /Command operations/.test(shell.text), 'the owner with Access still gets the console shell');
  // open redirect and state: only /admin exactly may be asked for, and a bad return falls back to /
  const { safeReturn } = await import('../../worker/app/src/auth.js');
  const bad = ['//evil.example', 'https://evil.example', '/admin?x=1', '/admin/', '/admin/app.js', '/admin#/health', '\evil', '/\evil', '/admin%0d%0a', 'javascript:alert(1)', '/administrator', ' /admin'];
  ok(safeReturn('/admin') === '/admin' && bad.every(b => safeReturn(b) === '/' ), 'return accepts /admin exactly and nothing else (no external or path tricks)', bad.filter(b => safeReturn(b) !== '/'));
  const lg = await W.browser().post('/auth/login', 'return=%2Fadmin', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, origin: ORIGIN, raw: true });
  ok([303, 302].includes(lg.status) || lg.status === 415 || lg.status === 403, 'login endpoint still reachable for the form (shape checked in auth tests)', lg.status);
}

console.log('3e. Access failures: a reason in the audit, a recovery page only where a new Access login helps (05J, owner finding)');
{
  await W.reset(); const owner = await W.signIn('100'); const H = 3600;
  const nav = { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', Accept: 'text/html' };
  const sec = () => Math.floor(W.now() / 1000);
  const cases = [
    ['access_missing', '', true], ['access_expired', await T.token(W.now(), { exp: sec() - 1 }), true],
    ['access_stale', await T.token(W.now(), { iat: sec() - H - 60 }), true], ['access_not_yet_valid', await T.token(W.now(), { nbf: sec() + 600 }), true],
    ['access_audience', await T.token(W.now(), { aud: ['c'.repeat(64)] }), false], ['access_signature', await T.token(W.now(), {}, {}, 'other'), false],
    ['access_issuer', await T.token(W.now(), { iss: 'https://evil.cloudflareaccess.com' }), false], ['access_identity', await T.token(W.now(), { email: 'someone@example.test' }), false],
    ['access_malformed', 'abc', false]];
  for (const [reason, token, recoverable] of cases){
    const before = await W.count('events', "type = 'admin_denied' AND outcome = '" + reason + "'");
    const page = await with_(owner, '/admin', token, { headers: nav });
    const api = await with_(owner, '/api/admin/overview', token);
    const after = await W.count('events', "type = 'admin_denied' AND outcome = '" + reason + "'");
    ok(page.status === 403 && !page.json && after === before + 2, reason + ': refused, and the audit event carries the reason', [page.status, before, after]);
    ok(api.status === 403 && api.json.error === 'access_required' && !/access_[a-z_]+/.test(page.text.replace(/access_required/g, '')), reason + ': the browser sees no reason code');
    ok(recoverable ? /Refresh access/.test(page.text) : !/Refresh access/.test(page.text), reason + (recoverable ? ': offers the Access refresh' : ': a plain refusal, no refresh offered'));
    ok(!/eyJ|Cf-Access/.test(page.text), reason + ': no token text on the page');
  }
  const rec = await with_(owner, '/admin', '', { headers: Object.assign({ Referer: 'https://evil.example/' }, nav) });
  const href = (rec.text.match(/href="([^"]+)"/) || [])[1] || '';
  ok(href === '/cdn-cgi/access/logout?returnTo=' + encodeURIComponent(ORIGIN + '/admin'), 'the refresh link is fixed to this site\'s /admin', href);
  ok(!/<meta[^>]+refresh|<script|location\s*=/i.test(rec.text) && !rec.headers.get('location'), 'no automatic redirect: a click is needed, so there is no loop');
  const evil = await with_(owner, '/admin?returnTo=https://evil.example&next=//evil.example', '', { headers: nav });
  ok(!/evil\.example/.test(evil.text) && evil.headers.get('location') === null, 'a return address in the request is never used');
  const so = await with_(W.browser(), '/admin', await T.token(W.now()), { headers: nav });
  ok(/same-origin/.test(so.headers.get('referrer-policy') || ''), 'the sign in page sends Referrer-Policy: same-origin');
  const ok2 = await with_(await W.signIn('100'), '/admin', await T.token(W.now()), { headers: nav });
  ok(ok2.status === 200 && /no-referrer/.test(ok2.headers.get('referrer-policy') || ''), 'the console itself keeps no-referrer');
}

console.log('3f. The console starts under the admin Access application only (05J, two Access applications)');
{
  await W.reset(); const owner = await W.signIn('100'); const t = await T.token(W.now());
  const nav = { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', Accept: 'text/html' };
  const sess = await with_(owner, '/api/admin/session', t);
  ok(sess.status === 200 && Object.keys(sess.json).join() === 'csrf' && typeof sess.json.csrf === 'string', 'GET /api/admin/session answers the page token and nothing else (no data before the passkey step)', sess.json);
  ok((await with_(owner, '/api/admin/overview', t)).json.error === 'webauthn_required', 'the data routes still need the passkey step after it');
  ok((await with_(W.browser(), '/api/admin/session', t)).status === 401, 'without a Bungie session: 401');
  ok((await with_(await W.signIn('101'), '/api/admin/session', t)).json.error === 'not_admin', 'not the owner: refused');
  ok((await with_(owner, '/api/admin/session', '')).json.error === 'access_required', 'no Access token: refused');
  ok((await with_(owner, '/api/admin/session', t, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).json.error === 'cross_site', 'a cross-site request: refused');
  ok((await with_(owner, '/api/admin/session', t, { post: '{}', headers: { 'Content-Type': 'application/json' }, origin: ORIGIN })).status !== 200, 'only GET');
  W.advance(16 * 60e3); ok((await with_(owner, '/api/admin/session', await T.token(W.now()))).json.error === 'fresh_signin_required', 'an old sign in: refused');
  // /auth/console: a fresh session goes straight to /admin, anything else shows the form, nothing else is accepted
  const fresh = await W.signIn('100');
  const rd = await with_(fresh, '/auth/console', '', { headers: nav });
  ok(rd.status === 303 && rd.headers.get('location') === '/admin', 'a fresh session: /auth/console goes to /admin (fixed)', [rd.status, rd.headers.get('location')]);
  ok((await with_(fresh, '/auth/console?return=https://evil.example', '', { headers: nav })).headers.get('location') === '/admin', 'a return address in the request is ignored');
  ok((await with_(W.browser(), '/auth/console', '', { headers: nav })).status === 200, 'no session: the form');
  W.advance(16 * 60e3); const oldp = await with_(owner, '/auth/console', '', { headers: nav }); ok(oldp.status === 200 && /older than 15 minutes/.test(oldp.text), 'an old session: the form again, with its sentence, no redirect loop');
  // the console's picture comes through the admin gate, not from a whole-site path
  const art = await with_(await W.signIn('100'), '/admin/art/d2cc-guardians.webp', await T.token(W.now()));
  ok(art.status === 200 || art.status === 404, 'the admin art route exists behind the gate (200 with site assets, 404 without)', art.status);
  ok((await with_(W.browser(), '/admin/art/d2cc-guardians.webp', t)).status === 401, 'the art is behind the gate too');
  const page = await import('../../worker/app/src/adminpage.js');
  ok(!/\/assets\//.test(page.style + page.script + page.page), 'the console references no path outside /admin and /api/admin');
  ok(!/['"`]\/api\/(?!admin\/)/.test(page.script), 'the console script calls no /api path outside /api/admin');
}

console.log('4. what the owner sees: totals and events, never a player\'s data');
{
  await W.reset(); B.issued.length = 0;
  const player = await W.signIn('101'); await player.post('/api/settings/game-changes', { owner: player.owner, on: true });
  const st = (await player.get('/api/sync/state')).json;
  await player.post('/api/sync/push', { owner: player.owner, epoch: st.epoch, cursor: 0, ops: [{ opId: 'op-admin-privacy-0001', kind: 'note', id: '6917529000000000801', baseRev: 0, deleted: false, body: { note: 'PRIVATE-NOTE-TEXT' } }] });
  const owner = await signedStepped('100'); const t = await T.token(W.now());
  const ov = await with_(owner, '/api/admin/overview', t), ev = await with_(owner, '/api/admin/events', t);
  const all = ov.text + ev.text;
  ok(ov.status === 200 && ev.status === 200 && ov.json.records.some(r => r.kind === 'note' && r.n === 1) && ov.json.config.writes === 'off' && ov.json.config.tombstoneDays === null, 'totals and configuration', ov.json);
  ok(!/PRIVATE-NOTE-TEXT|6917529000000000801|101001|"101"|AT-|RT-|_enc|id_hash|__Host/.test(all) && !B.issued.some(x => all.includes(x)), 'no note text, item id, account id, token or session value');
  ok(ev.json.events.length > 0 && ev.json.events.every(e => /^[A-Za-z0-9_-]{16}$|^-$/.test(e.actor)), 'events carry a keyed hash only');
  // the daily numbers of old and current pages live in the same table, but they are no security events
  const kept = ov.json.events.kept, at = W.now() - 864e5; await W.db.batch([['old 37', at], ['old 2', at], ['current 20 or more', at], ['old 5', W.now() - 9 * 864e5]].map(([o, x]) => W.db.prepare("INSERT INTO events (at, type, actor, outcome) VALUES (?1, 'sync_requests', '-', ?2)").bind(x, o)));
  const ov2 = (await with_(owner, '/api/admin/overview', t)).json, ev2 = (await with_(owner, '/api/admin/events', t)).json;
  ok(!JSON.stringify([ov2.events, ev2]).includes('sync_requests') && ov2.events.kept - kept <= 2 && ov2.events.oldest > W.now() - 864e5, 'counted sync requests are not among the security events, their total or their oldest', ov2.events);
  ok(ov2.syncRequests.map(x => x.outcome).sort().join() === 'current 20 or more,old 2,old 37' && ov2.syncRequests.every(x => Object.keys(x).sort().join() === 'at,outcome'), 'they stand apart, seven days, a time of day end and a number', ov2.syncRequests);
  ok(ov.json.unavailable.length >= 3 && !('cpu' in ov.json), 'what is not connected is listed as unavailable, not shown as zero');
  ok(ov.json.secondFactor && ov.json.secondFactor.until > W.now() && !('mfaEvidence' in ov.json), 'the overview says what checked this session (Access and a passkey), no amr or attestation label', ov.json.secondFactor);
}

console.log('5. the one action');
{
  await W.reset(); const owner = await signedStepped('100'); const t = await T.token(W.now());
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
  ok((await act({ id: 'x', state: 'open' }, { origin: 'https://evil.example' })).status === 403 && (await act({ id: 'x', state: 'open' }, { token: '' })).status === 403, 'our origin and the Access token required for the action');
  for (const bad of [{ id: '<script>', state: 'open' }, { id: 'a', state: 'deleted' }, { id: 'a', state: 'open', actor: 'x' }, { state: 'open' }]) if ((await act(bad)).status !== 400) ok(false, 'bad body refused', bad);
  ok((await W.count('admin_reviews')) === 2, 'refused requests change nothing');
  W.advance(60e3 - (W.now() % 60e3) + 50);   // start of a rate limit window, so the loop stays inside one (a boundary mid-loop restarts the count: section 27 of docs/05i-checkpoint-5-review.md)
  let last = 200; for (let i = 0; i < 35; i++) last = (await act({ id: 'flood' + i, state: 'open' })).status;
  ok(last === 429, 'the action is rate limited');
  ok((await with_(owner, '/api/admin/overview', t)).status === 200, 'reading still works');
}


console.log('7. 05J corrections: the Access key outage page, the passkey end time, and the gate left as it was');
{
  await W.reset(); const owner = await W.signIn('100'); const t = await T.token(W.now());
  const nav = { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', Accept: 'text/html' };
  T.down = () => new Response('', { status: 500 });
  const page = await with_(owner, '/admin', t, { headers: nav }), api = await with_(owner, '/api/admin/overview', t);
  T.down = null;
  ok(page.status === 503 && !page.json && /could not be checked just now/.test(page.text) && /href="\/admin"/.test(page.text), 'keys unavailable: an honest try again page, not "this account cannot open the console"', page.status);
  ok(!/cannot open the console|access_keys|access_required/.test(page.text), 'it names no reason code and no account refusal');
  ok(api.status === 403 && api.json.error === 'access_required', 'the API answer is unchanged', api.json);
  await W.reset(); const o = await W.signIn('100'); const signedAt = W.now(); W.advance(5 * 60e3); await stepped(o);
  const ov = await with_(o, '/api/admin/overview', await T.token(W.now()));
  ok(ov.status === 200 && Math.abs(ov.json.secondFactor.until - (signedAt + 15 * 60e3)) < 2000, 'the passkey end time is the earlier of step up + 15 and sign in + 15', [ov.json.secondFactor, signedAt]);
  // an edge in front may add its own cross origin headers: the worker still refuses before any session, and grants nothing itself
  for (const p of ['/api/admin/session', '/api/session']){
    const x = await with_(o, p, await T.token(W.now()), { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors', Origin: 'https://example.com' } });
    ok(x.status === 403 && x.json.error === 'cross_site' && !x.headers.get('access-control-allow-origin') && !x.headers.get('access-control-allow-credentials') && !/csrf/.test(x.text), p + ': a cross-site fetch is refused with no data and no CORS grant', [x.status, x.json]);
  }
  const gate = await import('../../worker/app/src/admin.js');
  ok(JSON.stringify(gate.STEPUP_EXEMPT) === JSON.stringify([['GET', '/admin'], ['GET', '/admin/app.js'], ['GET', '/admin/app.css'], ['GET', '/api/admin/session'], ['GET', '/admin/art/d2cc-guardians.webp'], ['GET', '/api/admin/wa/status'], ['POST', '/api/admin/wa/options'], ['POST', '/api/admin/wa/verify']]), 'the step-up exempt list is unchanged');
  const src = gate.requireAdmin.toString(), order = ['readSession', 'not_admin', 'fresh_signin_required', 'verifyAccess', 'stepUpValid', 'webauthn_required'].map(x => src.indexOf(x));
  ok(order.every((v, i) => v > -1 && (!i || v > order[i - 1])), 'the gate checks run in the same order', order);
}

console.log('6. the retired attested audience flag opens nothing');
{
  await W.reset(); const owner = await W.signIn('100');
  const env = Object.assign({}, W.env, { ADMIN_AUD_ATTESTED_MFA: 'true', ACCESS_POLICY_CHECK_TOKEN: 'z'.repeat(40), ACCESS_ACCOUNT_ID: 'c'.repeat(32), ACCESS_APP_ID: '3f1c2a7e-5b4d-4e8a-9c21-6d0f8b7a1e55' });
  const r = await owner.get('/api/admin/overview', { headers: { 'Cf-Access-Jwt-Assertion': await T.token(W.now(), { amr: [] }) }, env });
  ok(r.status === 403 && r.json.error === 'webauthn_required', 'ADMIN_AUD_ATTESTED_MFA=true with the old check settings and an empty amr: webauthn_required, and no Cloudflare API call (the fetch above would throw)', r.json);
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
