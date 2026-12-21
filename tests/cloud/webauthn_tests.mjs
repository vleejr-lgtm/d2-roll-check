// Admin passkeys (05I, docs/05i-webauthn-design.md): the WebAuthn step-up on every admin data and action route, its
// enrollment, recovery, removal, races and restore safety. Real worker modules, local D1 (workerd), fake Bungie, the
// mocked Access team (access.mjs) and a software authenticator (passkey.mjs). No network.
import fs from 'node:fs';
import { world, suite, splitSql, ORIGIN } from './harness.mjs';
import { accessTeam, accessEnv, accessTarget } from './access.mjs';
import { authenticator, otherKey, makeCode } from './passkey.mjs';
import { CHALLENGE_MS, STEPUP_MS, RECENT_MS, RECOVER_PHRASE } from '../../worker/app/src/webauthn.js';
import { sha256 } from '../../worker/app/src/util.js';
const { ok, done } = suite();
const T = await accessTeam();
let B;
const accessFetch = (u, i) => { const t = accessTarget(u);
  if (t === 'certs') return Promise.resolve(T.certs());
  if (t) return Promise.reject(new Error('unexpected Cloudflare request ' + u)); // other team paths, or the retired API
  return B.fetch(u, i); };
const W = await world({ deps: { fetch: accessFetch },
  env: Object.assign({ ADMIN_BNET_IDS: '100,200' }, accessEnv) });
B = W.B;
const RP = 'app.test', HOUR = 3600e3;
const POST_RESTORE = splitSql(fs.readFileSync(new URL('../../worker/app/ops/post-restore.sql', import.meta.url), 'utf8'));

// an admin browser: the session cookie plus the Access token Cloudflare would add (claims can be overridden)
async function admin(bnet = '100', claims = {}){
  const b = await W.signIn(bnet);
  b.claims = claims;
  b.tok = async () => T.token(W.now(), Object.assign({ amr: [] }, b.claims));
  b.aget = async (p, o = {}) => b.get(p, Object.assign({}, o, { headers: Object.assign({ 'Cf-Access-Jwt-Assertion': await b.tok() }, o.headers) }));
  b.apost = async (p, body, o = {}) => b.post(p, body, Object.assign({}, o, { headers: Object.assign({ 'Cf-Access-Jwt-Assertion': await b.tok() }, o.headers) }));
  return b;
}
const setCode = (kind = 'e', o = {}) => { const c = makeCode(kind, o.bnet || '100', o.rp || RP, o.exp || W.now() + 59 * 60e3); W.env.ADMIN_WA_ENROLL_CODE = c; return c; };
// the suite runs many ceremonies a minute: counters are cleared between calls except where section 11 tests them
let limits = false;
const relax = async () => { if (!limits) await W.db.prepare("DELETE FROM limits WHERE key LIKE 'wa%'").run(); };
const opts = async (b, purpose, extra = {}) => { await relax(); return b.apost('/api/admin/wa/options', Object.assign({ purpose }, extra)); };
const verify = async (b, purpose, response, extra = {}) => { await relax(); return b.apost('/api/admin/wa/verify', Object.assign({ purpose, response }, extra)); };
async function enroll(b, A, code, extra = {}, bad = {}){
  const o = await opts(b, extra.purpose || 'register', Object.assign({ code }, extra.purpose === 'recover' ? { confirm: RECOVER_PHRASE } : {}));
  if (o.status !== 200) return o;
  return verify(b, extra.purpose || 'register', A.create(o.json.options, ORIGIN, bad), Object.assign({ nickname: extra.nickname || 'Phone' }, extra.purpose === 'recover' ? { confirm: RECOVER_PHRASE } : {}));
}
async function stepUp(b, A, bad = {}){
  const o = await opts(b, 'authenticate');
  if (o.status !== 200) return o;
  return verify(b, 'authenticate', A.get(o.json.options, ORIGIN, bad));
}
const active = async (bnet = '100') => W.count('admin_wa_credentials', "bnet_id = '" + bnet + "' AND revoked_at IS NULL");
const err = r => r.json && r.json.error;
async function fresh(){ await W.reset(); delete W.env.ADMIN_WA_ENROLL_CODE; W.hooks = {}; }
// a ready owner: one ES256 passkey enrolled and a step-up done
async function ready(){
  await fresh(); const b = await admin(); const A = authenticator();
  const e = await enroll(b, A, setCode()); const s = await stepUp(b, A);
  if (e.status !== 200 || s.status !== 200) ok(false, 'setup', [e.json, s.json]);
  return { b, A };
}
const PROTECTED = [['GET', '/api/admin/overview'], ['GET', '/api/admin/events'], ['GET', '/api/admin/review'], ['GET', '/api/admin/wa/credentials'],
  ['POST', '/api/admin/review'], ['POST', '/api/admin/wa/revoke-stepups'], ['GET', '/api/admin/anything'], ['POST', '/api/admin/anything']];
const call = (b, [m, p]) => m === 'GET' ? b.aget(p) : b.apost(p, { id: 'news:x', state: 'open' });

console.log('1. the gate: no step-up, no admin data or action');
{
  await fresh(); const b = await admin();
  let bad = []; for (const r of PROTECTED){ const x = await call(b, r); if (x.status !== 403 || err(x) !== 'webauthn_required') bad.push([r, x.status, err(x)]); }
  ok(!bad.length, 'every protected route (' + PROTECTED.length + ', unknown ones too) answers webauthn_required', bad);
  bad = []; for (const p of ['/admin', '/admin/app.js', '/admin/app.css', '/api/admin/wa/status']){ const x = await b.aget(p); if (x.status !== 200) bad.push([p, x.status]); }
  ok(!bad.length, 'only the static shell and the passkey status are reachable before a step-up', bad);
  const st = (await b.aget('/api/admin/wa/status')).json;
  ok(st.stepUp === false && st.credentials === 0 && st.enroll === false && !JSON.stringify(st).includes('wa1.'), 'status: no step-up, no passkey, no code, never a code value', st);
  // a perfect amr and the retired attestation flag change nothing
  const b2 = await admin('100', { amr: ['pwd', 'mfa', 'hwk'] });
  const env = Object.assign({}, W.env, { ADMIN_AUD_ATTESTED_MFA: 'true', ACCESS_POLICY_CHECK_TOKEN: 'z'.repeat(40), ACCESS_ACCOUNT_ID: 'c'.repeat(32), ACCESS_APP_ID: '3f1c2a7e-5b4d-4e8a-9c21-6d0f8b7a1e55' });
  const x = await b2.get('/api/admin/overview', { headers: { 'Cf-Access-Jwt-Assertion': await b2.tok() }, env });
  ok(x.status === 403 && err(x) === 'webauthn_required', 'amr mfa/hwk plus ADMIN_AUD_ATTESTED_MFA=true and the old drift settings: still webauthn_required', x.json);
  // everything before the step-up still applies, exempt routes included, and no challenge is made
  const player = await W.signIn('101');
  const outs = [];
  outs.push(['player', err(await player.post('/api/admin/wa/options', { purpose: 'authenticate' }, { headers: { 'Cf-Access-Jwt-Assertion': await b.tok() } }))]);
  outs.push(['no Access token', err(await b.post('/api/admin/wa/options', { purpose: 'authenticate' }))]);
  outs.push(['empty Access subject', err(await (await admin('100', { sub: '' })).apost('/api/admin/wa/options', { purpose: 'authenticate' }))]);
  outs.push(['no Access subject', err(await (await admin('100', { sub: undefined })).apost('/api/admin/wa/options', { purpose: 'authenticate' }))]);
  outs.push(['Access not configured', err(await b.post('/api/admin/wa/options', { purpose: 'authenticate' }, { headers: { 'Cf-Access-Jwt-Assertion': await b.tok() }, env: Object.assign({}, W.env, { ACCESS_AUD: '' }) }))]);
  outs.push(['no CSRF header', err(await b.apost('/api/admin/wa/options', { purpose: 'authenticate' }, { headers: { 'X-D2RC-CSRF': '' } }))]);
  outs.push(['another origin', err(await b.apost('/api/admin/wa/options', { purpose: 'authenticate' }, { origin: 'https://evil.example' }))]);
  W.advance(16 * 60e3); outs.push(['stale sign-in', err(await b.apost('/api/admin/wa/options', { purpose: 'authenticate' }))]);
  const want = ['not_admin', 'access_required', 'access_required', 'access_required', 'access_unavailable', 'csrf', 'origin_not_allowed', 'fresh_signin_required'];
  ok(JSON.stringify(outs.map(o => o[1])) === JSON.stringify(want) && (await W.count('admin_wa_challenges')) === 0, 'player, missing or empty Access identity, no Access, CSRF, origin, stale sign-in: refused before any passkey work', outs);
}

console.log('2. enrollment needs the owner\'s out-of-band code');
{
  await fresh(); const b = await admin(), A = authenticator();
  const tries = [['no code', undefined], ['wrong code', makeCode('e', '100', RP, W.now() + HOUR - 60e3)]];
  setCode();
  const res = [];
  for (const [n, c] of tries) res.push([n, err(await opts(b, 'register', c === undefined ? {} : { code: c }))]);
  for (const [n, o] of [['another owner', { bnet: '200' }], ['another environment (RP ID)', { rp: 'other.test' }], ['expired', { exp: W.now() - 1000 }], ['valid for more than an hour', { exp: W.now() + HOUR + 120e3 }]]){
    const c = setCode('e', o); res.push([n, err(await opts(b, 'register', { code: c }))]);
  }
  { const c = setCode('r'); res.push(['a recovery code used to enroll', err(await opts(b, 'register', { code: c }))]); }
  { const c = setCode(); delete W.env.ADMIN_WA_ENROLL_CODE; res.push(['code not set in Cloudflare', err(await opts(b, 'register', { code: c }))]); }
  ok(res.every(([, e]) => e === 'code_required' || e === 'code_invalid') && (await W.count('admin_wa_challenges')) === 0, 'no, wrong, other owner, other environment, expired, too long lived, wrong kind or unset code: refused, no challenge', res);
  const code = setCode();
  const e1 = await enroll(b, A, code);
  ok(e1.status === 200 && e1.json.state === 'device-bound' && (await active()) === 1, 'the owner with the code enrolls a first passkey (ES256)', e1.json);
  ok(err(await opts(b, 'register', { code })) === 'code_invalid', 'the same code again: refused (spent), though it is still set and unexpired');
  const ev = (await W.db.prepare("SELECT type, outcome FROM events WHERE type LIKE 'admin_wa_%'").all()).results;
  ok(ev.some(x => x.type === 'admin_wa_enroll' && x.outcome === 'ok') && ev.some(x => x.outcome === 'code_invalid') && !(await W.db.prepare('SELECT * FROM events').all()).results.some(x => JSON.stringify(x).includes(A.id) || JSON.stringify(x).includes('wa1.')), 'audited with fixed outcomes; no credential id or code in events', ev);
  // a second passkey: the code AND a recent step-up
  const R = authenticator({ alg: -257 });
  ok(err(await enroll(b, R, setCode())) === 'webauthn_required', 'a second passkey with a code but no step-up: refused');
  ok(err(await enroll(b, R, undefined)) === 'code_required', 'a second passkey with a step-up but no code: refused');
  ok((await stepUp(b, A)).status === 200, 'step-up with the first passkey');
  ok(err(await opts(b, 'register', {})) === 'code_required', 'a stepped-up session alone cannot enroll (the code is never optional)');
  const e2 = await enroll(b, R, setCode(), { nickname: 'YubiKey' });
  ok(e2.status === 200 && (await active()) === 2, 'with a code and a recent step-up: a second, RS256 passkey', e2.json);
  W.advance(RECENT_MS + 1000);
  ok(err(await enroll(b, authenticator(), setCode())) === 'webauthn_required', 'a step-up older than 5 minutes is not recent enough to add one');
}

console.log('2b. ceremony timeout (hybrid/QR cross-device correction) and a cancelled ceremony');
{
  await fresh(); const b = await admin(), A = authenticator();
  const code1 = setCode();
  const o1 = await opts(b, 'register', { code: code1 });
  ok(o1.status === 200 && o1.json.options.timeout === 120000, 'registration options carry the 120 s ceremony timeout (was 60 s, too tight for hybrid/QR cross-device)', o1.json.options.timeout);
  ok(CHALLENGE_MS === 180000, 'the server-side challenge lifetime is 180 s (120 s ceremony + slack for the POST round trip after), not the old 120 s', CHALLENGE_MS);
  const e1 = await verify(b, 'register', A.create(o1.json.options, ORIGIN), { nickname: 'Primary' });
  ok(e1.status === 200 && (await active()) === 1, 'completing that first ceremony enrolls the primary passkey', e1.json);
  const o2 = await opts(b, 'authenticate');
  ok(o2.status === 200 && o2.json.options.timeout === 120000, 'authentication options carry the same 120 s ceremony timeout, once a passkey exists to authenticate with', o2.json.options.timeout);
  const s = await verify(b, 'authenticate', A.get(o2.json.options, ORIGIN));
  ok(s.status === 200, 'stepping up with it, to add a second (backup) passkey next', s.json);
  // the browser's navigator.credentials.create() rejecting (prompt closed, or its own timeout) never calls
  // /api/admin/wa/verify at all -- confirm directly that an abandoned ceremony (options requested, never
  // completed) leaves the enrollment code unspent, exactly as it would after a real cancel or timeout
  const code2 = setCode();
  const o3 = await opts(b, 'register', { code: code2 });
  ok(o3.status === 200, 'a second enrollment ceremony is started (backup passkey) and then abandoned, as if the QR/hybrid prompt timed out', o3.json);
  const codeHash = await sha256('d2rc.wa-code|' + code2);
  ok((await W.count('admin_wa_codes_used', "code_hash = '" + codeHash + "'")) === 0, 'after options() alone (the ceremony abandoned, verify never called): the code is not spent', codeHash);
  const retry = await opts(b, 'register', { code: code2 });
  ok(retry.status === 200, 'the same still-unspent code is accepted again on retry, with no need to regenerate or re-provision it', retry.json);
  const e2 = await verify(b, 'register', authenticator({ alg: -257 }).create(retry.json.options, ORIGIN), { nickname: 'Backup' });
  ok(e2.status === 200 && (await active()) === 2, 'and the retry completes enrollment of the backup passkey normally', e2.json);
}

console.log('3. enrollment edge cases');
{
  await fresh(); const b = await admin(), A = authenticator();
  // the code is bound to the challenge: change it in between and nothing is stored
  let o = await opts(b, 'register', { code: setCode() }); setCode();
  let r = await verify(b, 'register', A.create(o.json.options, ORIGIN), { nickname: 'x' });
  ok(err(r) === 'code_invalid' && (await active()) === 0, 'the code changed between options and verify: refused, nothing stored', r.json);
  for (const [n, bad, want] of [['attestation other than none', { fmt: 'packed' }, 'attestation_not_none'], ['no user verification', { uv: false }, 'verification_failed'], ['no user presence', { up: false }, 'verification_failed'],
    ['another RP ID', { rpId: 'evil.test' }, 'verification_failed'], ['another origin', { origin: 'https://evil.example' }, 'bad_client_data'], ['inside a frame', { client: { crossOrigin: true } }, 'cross_origin'], ['a top origin', { client: { topOrigin: 'https://evil.example' } }, 'cross_origin']]){
    const c = setCode(); o = await opts(b, 'register', { code: c }); r = await verify(b, 'register', A.create(o.json.options, ORIGIN, bad), { nickname: 'x' });
    if (err(r) !== want) ok(false, 'registration with ' + n + ' refused as ' + want, r.json);
  }
  ok((await active()) === 0, 'registration with attestation, missing UV or UP, another RP ID or origin, or a frame ceremony: each refused, nothing stored');
  // two sessions race with one code: exactly one credential
  const c = setCode(); const b2 = await admin();
  const [o1, o2] = await Promise.all([opts(b, 'register', { code: c }), opts(b2, 'register', { code: c })]);
  const [v1, v2] = await Promise.all([verify(b, 'register', authenticator().create(o1.json.options, ORIGIN), { nickname: 'a' }), verify(b2, 'register', authenticator().create(o2.json.options, ORIGIN), { nickname: 'b' })]);
  ok([v1.status, v2.status].sort().join() === '200,403' && (await active()) === 1, 'two concurrent enrollments with one code: exactly one credential', [v1.json, v2.json]);
  ok(err(await verify(b, 'register', authenticator().create({ rp: { id: RP }, challenge: 'A'.repeat(43) }, ORIGIN), { nickname: 'z' })) === 'challenge_invalid', 'a registration for a challenge never issued: refused');
  ok(err(await b.apost('/api/admin/wa/options', { purpose: 'register', code: c, extra: 1 })) === 'unknown_field', 'unknown fields refused');
}

console.log('4. step-up verification');
{
  const { b, A } = await ready();
  ok((await b.aget('/api/admin/overview')).status === 200 && (await b.aget('/api/admin/wa/credentials')).status === 200, 'ES256 step-up: admin data opens');
  const st = (await b.aget('/api/admin/wa/status')).json;
  ok(st.stepUp === true && st.until > W.now(), 'status reports the step-up and when it ends');
  const cases = [['another origin', { origin: 'https://evil.example' }, 'bad_client_data'], ['inside a frame', { client: { crossOrigin: true } }, 'cross_origin'], ['a top origin', { client: { topOrigin: ORIGIN } }, 'cross_origin'],
    ['the wrong ceremony type', { client: { type: 'webauthn.create' } }, 'bad_client_data'], ['malformed client data', { clientDataJSON: Buffer.from('{not json') }, 'bad_client_data'],
    ['a challenge never issued', { challenge: 'B'.repeat(43) }, 'challenge_invalid'], ['another RP ID', { rpId: 'evil.test' }, 'verification_failed'],
    ['no user verification', { uv: false }, 'verification_failed'], ['no user presence', { up: false }, 'verification_failed'], ['signed by another key', { key: otherKey() }, 'verification_failed'],
    ['an unknown credential id', { id: Buffer.alloc(32, 7).toString('base64url') }, 'credential_unknown']];
  const outs = [];
  for (const [n, bad, want] of cases){ const o = await opts(b, 'authenticate'); const r = await verify(b, 'authenticate', A.get(o.json.options, ORIGIN, bad)); if (err(r) !== want) outs.push([n, r.status, err(r)]); }
  ok(!outs.length, cases.length + ' wrong assertions each refused for their own reason', outs);
  ok((await W.count('admin_wa_challenges')) === 2, 'every refused attempt that named its challenge spent it; only the malformed one and the never-issued one left theirs (each expires in 3 minutes)', await W.count('admin_wa_challenges'));
  // replay, expiry, other session, other purpose
  let o = await opts(b, 'authenticate'), resp = A.get(o.json.options, ORIGIN);
  const first = await verify(b, 'authenticate', resp), again = await verify(b, 'authenticate', resp);
  ok(first.status === 200 && err(again) === 'challenge_invalid', 'the same assertion twice: the replay is refused');
  o = await opts(b, 'authenticate'); W.advance(CHALLENGE_MS + 1000);
  ok(err(await verify(b, 'authenticate', A.get(o.json.options, ORIGIN))) === 'challenge_invalid', 'a challenge older than its lifetime: refused (stale response)');
  await b.signIn('100');
  const other = await admin(); o = await opts(other, 'authenticate');
  ok(err(await verify(b, 'authenticate', A.get(o.json.options, ORIGIN))) === 'challenge_invalid', 'a challenge issued to another session: refused');
  const sub2 = await admin('100', { sub: 'user-2' }); o = await opts(b, 'authenticate');
  ok(err(await verify(sub2, 'authenticate', A.get(o.json.options, ORIGIN))) === 'challenge_invalid', 'a challenge issued to another Access identity: refused');
  await stepUp(b, A); o = await opts(b, 'remove', { cred: A.id });
  ok(err(await verify(b, 'authenticate', A.get(o.json.options, ORIGIN))) === 'challenge_invalid', 'a challenge issued for another purpose: refused');
  o = await opts(b, 'authenticate'); resp = A.get(o.json.options, ORIGIN);
  const [c1, c2] = await Promise.all([verify(b, 'authenticate', resp), verify(b, 'authenticate', resp)]);
  ok([c1.status, c2.status].sort().join() === '200,403', 'two concurrent submissions of one challenge: exactly one wins', [c1.json, c2.json]);
  // another owner's passkey cannot step up this owner
  const b2 = await admin('200'), A2 = authenticator(); await enroll(b2, A2, setCode('e', { bnet: '200' }));
  o = await opts(b, 'authenticate');
  ok(err(await verify(b, 'authenticate', A2.get(o.json.options, ORIGIN))) === 'credential_unknown', 'another admin\'s credential: refused for this owner');
}

console.log('5. counters and passkey kinds');
{
  await fresh(); const b = await admin();
  const S = authenticator({ be: true, bs: true }), K = authenticator({ counter: 5, alg: -257 }), E = authenticator({ be: true });
  const s1 = await enroll(b, S, setCode()); ok(s1.json.state === 'synced', 'a synced passkey (backup eligible and backed up) is labelled synced', s1.json);
  ok((await stepUp(b, S)).status === 200 && (await stepUp(b, S)).status === 200, 'a synced passkey with counter 0 every time: accepted (the challenge is the replay guard)');
  const k1 = await enroll(b, K, setCode(), { nickname: 'Key' }); ok(k1.json.state === 'device-bound', 'a security key is labelled device bound', k1.json);
  ok((await stepUp(b, K)).status === 200, 'RS256 step-up with a counting key');
  ok(err(await stepUp(b, K, { sameCounter: true })) === 'counter_not_increased', 'that key\'s counter not increasing: refused (possible clone)');
  ok((await stepUp(b, K)).status === 200, 'a later, increasing counter works again (not auto revoked)');
  await stepUp(b, S);
  const e1 = await enroll(b, E, setCode(), { nickname: 'Eligible' }); ok(e1.json.state === 'backup-eligible', 'backup eligible but not backed up: labelled so', e1.json);
  await stepUp(b, S);
  const list = (await b.aget('/api/admin/wa/credentials')).json.credentials;
  ok(list.length === 3 && list.map(c => c.state).join() === 'synced,device-bound,backup-eligible' && list.every(c => !('public_key' in c) && !('publicKey' in c)), 'the list shows each kind, never a public key', list);
}

console.log('5b. End passkey sessions ends every verified session of the owner (05J: two browsers)');
{
  let { b, A } = await ready(); const other = await admin(); await stepUp(other, A);
  ok((await b.aget('/api/admin/overview')).status === 200 && (await other.aget('/api/admin/overview')).status === 200, 'two sessions are verified at the same time');
  await b.apost('/api/admin/wa/revoke-stepups', {});
  ok(err(await other.aget('/api/admin/overview')) === 'webauthn_required' && err(await b.aget('/api/admin/overview')) === 'webauthn_required', 'ending from one browser locks the other too');
  ok((await W.count('sessions', 'wa_at IS NOT NULL')) === 0, 'no session keeps a step-up');
}

console.log('6. the step-up is bound to the session, the Access identity and its lifetime');
{
  let { b, A } = await ready();
  W.advance(STEPUP_MS - 60e3); ok((await b.aget('/api/admin/overview')).status === 200, 'still valid just inside 15 minutes');
  W.advance(2 * 60e3); ok(err(await b.aget('/api/admin/overview')) === 'fresh_signin_required', 'past 15 minutes: closed (the fresh sign-in ends first)');
  await b.signIn('100'); ok(err(await b.aget('/api/admin/overview')) === 'webauthn_required', 'a new sign-in is a new session: no step-up carried over');
  await stepUp(b, A); b.claims = { sub: 'user-2' };
  ok(err(await b.aget('/api/admin/overview')) === 'webauthn_required', 'the same cookie with another Access identity: refused');
  b.claims = {};
  ok((await b.aget('/api/admin/overview')).status === 200, 'back to the identity that stepped up: open');
  await b.post('/api/account/select', { membershipId: '100001' });
  ok(err(await b.aget('/api/admin/overview')) === 'webauthn_required', 'switching the Destiny account ends the step-up');
  await stepUp(b, A);
  ok((await b.apost('/api/admin/wa/revoke-stepups', {})).status === 200 && err(await b.aget('/api/admin/overview')) === 'webauthn_required', 'End passkey sessions: this session must step up again');
  await stepUp(b, A); const copy = Object.assign({}, b.jar);
  await b.post('/api/auth/logout'); Object.assign(b.jar, copy);
  ok((await b.aget('/api/admin/overview')).status === 401, 'after logout the old cookie, step-up and all, is gone');
  ({ b, A } = await ready()); const d = await admin(); await stepUp(d, A);
  const sid = (await d.get('/api/sessions')).json.sessions.find(x => x.current).sid;
  await b.post('/api/sessions/revoke', { sid });
  ok((await d.aget('/api/admin/overview')).status === 401, 'a revoked device loses its step-up with its session');
  await stepUp(b, A); W.advance(13 * 3600e3);
  ok((await b.aget('/api/admin/overview')).status === 401, 'an expired session takes its step-up with it');
}

console.log('7. removal, revocation and their races');
{
  let { b, A } = await ready();
  ok(err(await opts(b, 'remove', { cred: A.id })) === undefined, 'removal options for the only passkey are offered');
  let o = await opts(b, 'remove', { cred: A.id });
  let r = await verify(b, 'remove', A.get(o.json.options, ORIGIN));
  ok(r.status === 409 && err(r) === 'last_credential' && (await active()) === 1, 'the last active passkey cannot be removed', r.json);
  const Y = authenticator(); await enroll(b, Y, setCode()); await stepUp(b, A);
  const fresh2 = await admin();
  ok(err(await opts(fresh2, 'remove', { cred: Y.id })) === 'webauthn_required', 'removal needs a step-up first');
  // two removals at once, each authorized: only one may succeed
  const oa = await opts(b, 'remove', { cred: A.id }), oy = await opts(b, 'remove', { cred: Y.id });
  const [ra, ry] = await Promise.all([verify(b, 'remove', A.get(oa.json.options, ORIGIN)), verify(b, 'remove', A.get(oy.json.options, ORIGIN))]);
  // the loser can be refused at either guard depending on real I/O timing (removeWith's own count/signer check, or
  // assert's counter CAS once the other request's removal already revoked the shared signing credential A): either
  // way nothing but the one winning removal takes effect
  const oks = [ra, ry].filter(x => x.status === 200).length, losers = [ra, ry].filter(x => x.status !== 200);
  ok(oks === 1 && losers.every(x => [403, 409].includes(x.status)) && (await active()) === 1, 'two concurrent removals of the last two passkeys: exactly one removed', [ra.json, ry.json]);
  const gone = ra.status === 200 ? A : Y, kept = ra.status === 200 ? Y : A;
  ok(err(await stepUp(b, gone)) === 'credential_unknown' || err(await stepUp(b, gone)) === 'challenge_invalid', 'a removed passkey cannot step up');
  ok((await stepUp(b, kept)).status === 200, 'the remaining one still works');
  // a step-up made with a passkey ends when that passkey is removed
  ({ b, A } = await ready()); const Z = authenticator(); await enroll(b, Z, setCode());
  const other = await admin(); await stepUp(other, Z);
  o = await opts(b, 'remove', { cred: Z.id }); await verify(b, 'remove', A.get(o.json.options, ORIGIN));
  ok(err(await other.aget('/api/admin/overview')) === 'webauthn_required', 'removing a passkey ends every step-up made with it');
  // a revocation landing between the signature check and the step-up write: no step-up
  const Q = authenticator(); await stepUp(b, A); await enroll(b, Q, setCode());
  const victim = await admin();
  W.hooks.wa_verified = [async () => { await W.db.prepare('UPDATE admin_wa_credentials SET revoked_at = 1 WHERE cred_id = ?1').bind(Q.id).run(); }];
  r = await stepUp(victim, Q);
  ok(err(r) === 'credential_changed' && err(await victim.aget('/api/admin/overview')) === 'webauthn_required', 'revoked while its assertion was being checked: no step-up is written', r.json);
}

console.log('8. recovery');
{
  let { b, A } = await ready(); const Y = authenticator(); await enroll(b, Y, setCode()); await stepUp(b, A);
  const lost = await admin(), N = authenticator();
  ok(err(await opts(lost, 'recover', { code: setCode('r') })) === 'confirmation_required', 'recovery without the typed confirmation: refused');
  ok(err(await opts(lost, 'recover', { code: setCode('e'), confirm: RECOVER_PHRASE })) === 'code_invalid', 'recovery with an enrollment (not recovery) code: refused');
  let c = setCode('r');
  let r = await enroll(lost, N, c, { purpose: 'recover' }, { uv: false });
  ok(err(r) === 'verification_failed' && (await active()) === 2 && (await b.aget('/api/admin/overview')).status === 200, 'a failed recovery revokes nothing and ends no step-up', r.json);
  r = await enroll(lost, N, c, { purpose: 'recover' });
  ok(r.status === 200 && r.json.recovered === true, 'recovery with a valid recovery code and confirmation', r.json);
  ok((await active()) === 1 && (await W.count('admin_wa_credentials', 'revoked_at IS NOT NULL')) === 2, 'every earlier passkey is revoked, the new one is the only active one');
  ok(err(await b.aget('/api/admin/overview')) === 'webauthn_required' && err(await stepUp(b, A)) === 'credential_unknown', 'every earlier step-up ended; an earlier passkey no longer works');
  ok((await stepUp(lost, N)).status === 200, 'the recovered passkey steps up');
  ok(err(await opts(lost, 'recover', { code: c, confirm: RECOVER_PHRASE })) === 'code_invalid', 'the recovery code is spent');
}

console.log('9. a database restore cannot bring back revoked passkeys or spent codes');
{
  W.offset = 0; // post-restore.sql stamps the real time; the test clock must agree with it here
  let { b, A } = await ready(); const code = setCode(); const Y = authenticator();
  await stepUp(b, A); await enroll(b, Y, code);
  // the restore goes back to before that code was used: its record is gone, the code is still set and unexpired
  await W.db.prepare('DELETE FROM admin_wa_codes_used').run();
  await W.db.batch(POST_RESTORE.map(s => W.db.prepare(s)));
  ok((await active()) === 0 && (await W.count('sessions')) === 0 && (await W.count('admin_wa_challenges')) === 0, 'post-restore: every passkey revoked, sessions and challenges gone');
  b = await admin();
  ok(err(await opts(b, 'register', { code })) === 'code_invalid', 'a code that could predate the restore is refused, though its use record was rolled back');
  W.advance(2 * 60e3);
  const fresh3 = await enroll(b, authenticator(), setCode());
  ok(fresh3.status === 200, 'a new code issued after the restore re-enrolls the owner (controlled re-enrollment)', fresh3.json);
}

console.log('10. rate limits');
{
  const { b } = await ready(); limits = true; await W.db.prepare('DELETE FROM limits').run();
  W.advance(60e3 - (W.now() % 60e3) + 50);   // start of a rate limit window, so the loop stays inside one (a boundary mid-loop restarts the count: section 27 of docs/05i-checkpoint-5-review.md)
  let last; for (let i = 0; i < 21; i++) last = await opts(b, 'authenticate');
  ok(last.status === 429 && err(last) === 'rate_limited', 'more than 20 passkey calls a minute from one session: 429');
  limits = false;
}

console.log('11. players are untouched');
{
  await fresh(); const p = await W.signIn('101');
  ok((await p.get('/api/session')).json.signedIn === true && (await p.profile()).status === 200 && (await W.count('admin_wa_users')) === 0, 'a player signs in and reads with no passkey anywhere');
}

console.log('12. races at the final write: every decision is re-checked by the write itself (local D1)');
{
  const codeUsed = code => sha256('d2rc.wa-code|' + code);
  const stepped = async b => (await b.aget('/api/admin/overview')).status === 200;
  const hookOnce = (name, f) => { W.hooks[name] = [f]; };
  // R1: End passkey sessions while another session's passkey check is under way
  let { b, A } = await ready(); const c = await admin();
  let o = await opts(c, 'authenticate'); const late = A.get(o.json.options, ORIGIN);
  await b.apost('/api/admin/wa/revoke-stepups', {});
  let r = await verify(c, 'authenticate', late);
  ok(err(r) === 'stale_authorization' && !(await stepped(c)), 'a passkey check whose challenge predates End passkey sessions cannot write a step-up afterwards', r.json);
  ok((await stepUp(c, A)).status === 200 && await stepped(c), 'a new check after it works');
  await stepUp(b, A);
  hookOnce('wa_write', async () => { await b.apost('/api/admin/wa/revoke-stepups', {}); });
  r = await stepUp(c, A);
  ok(err(r) === 'stale_authorization' && !(await stepped(c)) && (await W.count('sessions', 'wa_at IS NOT NULL')) === 0, 'End passkey sessions landing between the signature check and the write: no step-up anywhere', r.json);
  // R2: the session ends, or stops being fresh, while its check is under way
  hookOnce('wa_write', async () => { await c.post('/api/auth/logout'); });
  r = await stepUp(c, A);
  ok(err(r) === 'stale_authorization' && (await W.count('sessions', 'wa_at IS NOT NULL')) === 0, 'logged out mid-check: the write finds no session, writes nothing', r.json);
  const d = await admin();
  hookOnce('wa_write', async () => { W.advance(16 * 60e3); });
  r = await stepUp(d, A);
  ok(err(r) === 'stale_authorization' && (await W.count('sessions', 'wa_at IS NOT NULL')) === 0, 'the sign-in stops being fresh mid-check: no step-up written', r.json);
  // R3: an account switch mid-check (it bumps the generation)
  const e = await admin();
  hookOnce('wa_write', async () => { await e.post('/api/account/select', { membershipId: '100001' }); });
  r = await stepUp(e, A);
  ok(err(r) === 'stale_authorization' && !(await stepped(e)), 'an account switch mid-check: no step-up written', r.json);

  // R4: adding a second passkey while the step-up it relies on is ended, or the session is gone
  ({ b, A } = await ready()); await stepUp(b, A);
  const code = setCode(), Y = authenticator();
  hookOnce('wa_write', async () => { await b.apost('/api/admin/wa/revoke-stepups', {}); });
  r = await enroll(b, Y, code);
  ok(err(r) === 'stale_authorization' && (await active()) === 1, 'the step-up ended between the checks and the write: no passkey added', r.json);
  ok((await W.count('admin_wa_codes_used', "code_hash = '" + await codeUsed(code) + "'")) === 0, '...and the code was not spent');
  await stepUp(b, A); r = await enroll(b, Y, code);
  ok(r.status === 200 && (await active()) === 2, 'the same code then works once the owner verifies again', r.json);
  const b2 = await admin(), Z = authenticator(); await stepUp(b2, A); const code2 = setCode();
  hookOnce('wa_write', async () => { W.advance(16 * 60e3); });
  r = await enroll(b2, Z, code2);
  ok(err(r) === 'stale_authorization' && (await active()) === 2 && (await W.count('admin_wa_codes_used', "code_hash = '" + await codeUsed(code2) + "'")) === 0, 'the session stops being fresh before the write: nothing stored, the code not spent', r.json);
  // R5: the code is spent elsewhere right before the write: the credential insert is rolled back with it
  W.offset = 0; ({ b, A } = await ready()); await stepUp(b, A); const code3 = setCode(), Q = authenticator();
  hookOnce('wa_write', async () => { await W.db.prepare('INSERT INTO admin_wa_codes_used (code_hash, used_at) VALUES (?1, 1)').bind(await codeUsed(code3)).run(); });
  r = await enroll(b, Q, code3);
  ok(err(r) === 'code_invalid' && (await active()) === 1 && (await W.count('admin_wa_credentials', "cred_id = '" + Q.id + "'")) === 0, 'a code spent by someone else at the last moment: the batch rolls back, no credential', r.json);

  // R6: removal with an authorization that no longer holds
  ({ b, A } = await ready()); const Y2 = authenticator(); await stepUp(b, A); await enroll(b, Y2, setCode()); await stepUp(b, A);
  o = await opts(b, 'remove', { cred: Y2.id }); const rm = A.get(o.json.options, ORIGIN);
  await b.apost('/api/admin/wa/revoke-stepups', {});
  r = await verify(b, 'remove', rm);
  ok(err(r) === 'stale_authorization' && (await active()) === 2, 'a removal confirmed after End passkey sessions: refused, nothing removed', r.json);
  await stepUp(b, A); o = await opts(b, 'remove', { cred: Y2.id });
  hookOnce('wa_write', async () => { await b.apost('/api/admin/wa/revoke-stepups', {}); });
  r = await verify(b, 'remove', A.get(o.json.options, ORIGIN));
  ok(err(r) === 'stale_authorization' && (await active()) === 2, 'End passkey sessions landing right before the removal write: nothing removed', r.json);
  // R7: recovery and removal at the same time: the removal cannot act on the passkeys recovery replaced
  await stepUp(b, A); o = await opts(b, 'remove', { cred: Y2.id });
  const lost = await admin(), N = authenticator(), rc = setCode('r');
  hookOnce('wa_write', async () => {
    const ro = await opts(lost, 'recover', { code: rc, confirm: RECOVER_PHRASE });
    const rv = await verify(lost, 'recover', N.create(ro.json.options, ORIGIN), { confirm: RECOVER_PHRASE, nickname: 'New' });
    if (rv.status !== 200) ok(false, 'recovery inside the race', rv.json);
  });
  r = await verify(b, 'remove', A.get(o.json.options, ORIGIN));
  const left = (await W.db.prepare("SELECT cred_id FROM admin_wa_credentials WHERE bnet_id = '100' AND revoked_at IS NULL").all()).results.map(x => x.cred_id);
  ok(err(r) === 'stale_authorization' && left.length === 1 && left[0] === N.id, 'a removal racing a recovery: refused; only the recovered passkey remains', [r.json, left]);
  ok(err(await stepUp(b, A)) === 'credential_unknown' && (await stepUp(lost, N)).status === 200, 'the old passkeys are gone, the recovered one works');
  // R8: a recovery whose session stops being fresh before the write: nothing revoked, code not spent
  const lost2 = await admin(), N2 = authenticator(), rc2 = setCode('r');
  hookOnce('wa_write', async () => { W.advance(16 * 60e3); });
  r = await enroll(lost2, N2, rc2, { purpose: 'recover' });
  ok(err(r) === 'stale_authorization' && (await active()) === 1 && (await W.count('admin_wa_codes_used', "code_hash = '" + await codeUsed(rc2) + "'")) === 0, 'a recovery that goes stale before the write: nothing revoked, nothing added, the code not spent', r.json);
  // R9: a brand new owner's first ever enrollment must still work now that the registration write checks the
  // generation (the owner's admin_wa_users row, and its generation, is created before the first challenge is minted)
  await fresh();
  {
    const b2 = await admin(); const first = authenticator();
    const e1 = await enroll(b2, first, setCode());
    ok(e1.status === 200 && (await active()) === 1, 'a brand new owner enrolls a first passkey (handles the generation row not existing yet)', e1.json);
  }
  // R10: an account switch (it bumps the generation, like End passkey sessions) racing a brand new owner's very
  // first enrollment is refused exactly like any other invalidation, even though there is no step-up to lose yet
  await fresh();
  {
    const b3 = await admin(); const lostFirst = authenticator();
    hookOnce('wa_write', async () => { await b3.post('/api/account/select', { membershipId: '100001' }); });
    const r9 = await enroll(b3, lostFirst, setCode());
    ok(err(r9) === 'stale_authorization' && (await active()) === 0 && (await W.count('admin_wa_credentials')) === 0, "an account switch racing a brand new owner's first enrollment: refused, nothing stored", r9.json);
  }
  // recovery as the very first action (zero prior passkeys) is not blocked by the same generation check
  await fresh();
  {
    const b4 = await admin(); const firstRecover = authenticator();
    const r10 = await enroll(b4, firstRecover, setCode('r'), { purpose: 'recover' });
    ok(r10.status === 200 && (await active()) === 1, 'recovery as the very first action for a brand new owner still works', r10.json);
  }
  // R11: an enrollment code still live when the ceremony starts but expired by the moment of the final write
  W.offset = 0; ({ b, A } = await ready()); await stepUp(b, A);
  const shortCode = setCode('e', { exp: W.now() + 2000 }), S2 = authenticator();
  hookOnce('wa_write', async () => { W.advance(3000); });
  r = await enroll(b, S2, shortCode);
  ok(err(r) === 'stale_authorization' && (await active()) === 1 && (await W.count('admin_wa_codes_used', "code_hash = '" + await codeUsed(shortCode) + "'")) === 0, 'a code that expires between the ceremony and the final write: refused there, not spent', r.json);

  // R12: a removal confirmed by a third passkey, distinct from the session's own step-up credential (any active
  // passkey may confirm a removal); revoking that specific signer right before the write must still refuse the
  // removal, even though the session's own step-up credential is untouched (SESSION_STEPPED alone would miss this)
  ({ b, A } = await ready()); const B3 = authenticator(), C3 = authenticator();
  await enroll(b, B3, setCode()); await stepUp(b, A);
  await enroll(b, C3, setCode()); await stepUp(b, A);
  o = await opts(b, 'remove', { cred: B3.id });
  hookOnce('wa_write', async () => { await W.db.prepare('UPDATE admin_wa_credentials SET revoked_at = ?1 WHERE cred_id = ?2').bind(W.now(), C3.id).run(); });
  r = await verify(b, 'remove', C3.get(o.json.options, ORIGIN));
  ok(err(r) === 'stale_authorization' && (await active()) === 2, "a removal signed by a third passkey (not the session's step-up credential): revoking that signer right before the write refuses the removal", r.json);
  W.hooks = {};
  // the strict URL check the mocked fetch uses (CodeQL js/incomplete-url-substring-sanitization)
  const urls = [['https://test-team.cloudflareaccess.com/cdn-cgi/access/certs', 'certs'], ['https://test-team.cloudflareaccess.com.evil.example/cdn-cgi/access/certs', null],
    ['https://evil.example/?h=test-team.cloudflareaccess.com', null], ['https://evil-test-team.cloudflareaccess.com/cdn-cgi/access/certs', null],
    ['https://test-team.cloudflareaccess.com/cdn-cgi/access/certs?x=1', 'team'], ['https://test-team.cloudflareaccess.com:8443/cdn-cgi/access/certs', null], ['not a url', null]];
  ok(urls.every(([u, w]) => accessTarget(u) === w), 'test fetch routing parses URLs strictly: exact host and path, lookalikes and malformed URLs refused');
}

await W.mf.dispose();
process.exit(done() ? 1 : 0);
