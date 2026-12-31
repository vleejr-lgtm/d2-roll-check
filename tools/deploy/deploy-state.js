#!/usr/bin/env node
/* The records behind the deployment lock (deploy-staging.ps1, deploy-production.ps1): one-time authorizations and deployment attempts.
   Local files only. It never runs a program, never talks to a network and never sees a credential.
   docs/production-setup.md section 9.9 explains it for the owner.

   <user profile>/.d2rc-deploy/
     authorizations/<env>-<id>.json   the owner's approval of ONE action, written by the owner's own process, never by the wrappers
     attempts/<env>-<id>.json         what became of it. The file exists = the authorization is used, whatever its state
     attempts/<env>-<id>.wrangler     wrangler's own report of a running deploy, only for its version id, removed when settled
     <env>.lock                       held open by the running wrapper (deploy-lock.psm1)

   Attempt states: sending (blocks) -> deployed | not-deployed | closed-by-owner. void: withdrawn before it was used. settle-used: a settle
   authorization that was used. Anything else, an unknown format or an unreadable file blocks the environment: nothing is guessed.
   Exit codes: 0 yes, with one line of JSON | 1 refused, the reason on stderr | 2 usage. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const guard = require('./deploy-guard.js');

// From the operating system, not from an environment variable: setting one must not lead to a second, empty lock folder.
const root = () => path.join(os.userInfo().homedir, '.d2rc-deploy');
const V = 1, MAX_LIFE = 2 * 3600e3, SKEW = 120e3, MAX_LIMIT = 1800;   // MAX_LIMIT: the longest time limit of an upload, in seconds
const ENVS = ['staging', 'production'], FINISHED = ['deployed', 'not-deployed', 'closed-by-owner', 'void', 'settle-used'];
const ID = /^[a-z0-9][a-z0-9-]{5,60}$/, UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, SHA256 = /^[0-9a-f]{64}$/, BUILD = /^([0-9a-f]{6,40})(-\d+)?$/;
const QUIET_DONE = 60e3, QUIET = 300e3   // after wrangler reported success | after everything else: a request may have lost only its answer;
const now = () => Date.now(), iso = t => new Date(t).toISOString();
class Refused extends Error {}
const no = m => { throw new Refused(m); };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const time = s => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(s) ? Date.parse(s) : NaN;
const envOk = e => ENVS.includes(e) ? e : no('the environment must be staging or production');
const idOk = i => typeof i === 'string' && ID.test(i) ? i : no('that is not an authorization id');
const file = (kind, env, id) => path.join(root(), kind, env + '-' + id + '.json');
const reportFile = (env, id) => path.join(root(), 'attempts', env + '-' + id + '.wrangler');

// one commit, however long it is written, with the same -n suffix
function sameBuild(a, b){
  const x = BUILD.exec(a || ''), y = BUILD.exec(b || '');
  return !!x && !!y && (x[2] || '') === (y[2] || '') && (x[1].startsWith(y[1]) || y[1].startsWith(x[1]));
}
// No folder is not the same as no deployment: it may have been moved or deleted. Only -Reconcile starts an empty one, and says so.
const there = () => fs.existsSync(path.join(root(), 'attempts'));
const haveRecords = () => { if (!there()) no('THERE ARE NO DEPLOYMENT RECORDS ON THIS COMPUTER (' + root() + '). If a deployment was ever made from here, find out where they went. Only if none was: -Reconcile starts an empty folder'); };
function prepare(){
  const r = root();
  try {
    for (const d of ['authorizations', 'attempts', 'tmp']) fs.mkdirSync(path.join(r, d), { recursive: true });
    const t = path.join(r, 'tmp', 'probe-' + process.pid + '-' + crypto.randomUUID()); fs.writeFileSync(t, 'x', { flag: 'wx' }); fs.unlinkSync(t);
  } catch (e){ no('the deployment records in ' + r + ' cannot be written (' + e.code + '). Nothing is deployed without them.'); }
  return r;
}
function temp(text){
  const t = path.join(root(), 'tmp', process.pid + '-' + crypto.randomUUID() + '.json'), h = fs.openSync(t, 'wx');
  try { fs.writeFileSync(h, text); fs.fsyncSync(h); } finally { fs.closeSync(h); }
  return t;
}
const text = o => JSON.stringify(o, null, 1) + '\n';
// Appears complete or not at all, and only if nothing has that name yet.
function create(f, o){
  const t = temp(text(o));
  try { fs.linkSync(t, f); return true; } catch (e){ if (e.code === 'EEXIST') return false; throw e; } finally { fs.unlinkSync(t); }
}
function replace(f, o){
  const t = temp(text(o));
  for (let i = 0; ; i++){
    try { fs.renameSync(t, f); return; }
    catch (e){ if (i >= 40 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); }   // a scanner may hold it for a moment
  }
}
const parse = b => { try { const o = JSON.parse(b); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };

// ---- authorizations ----
function authorization(env, id, want, runner){
  envOk(env); idOk(id);
  const f = file('authorizations', env, id);
  let a; try { a = parse(fs.readFileSync(f, 'utf8')); } catch (e){ no(e.code === 'ENOENT' ? 'there is no authorization "' + id + '" for ' + env : 'the authorization cannot be read (' + e.code + ')'); }
  if (!a) no('the authorization "' + id + '" is not readable');
  if (a.v !== V) no('the authorization has an unknown format');
  if (a.id !== id || a.environment !== env) no('the authorization is for another environment or id');
  if (a.action !== want.action) no('the authorization is for "' + String(a.action).slice(0, 20) + '", not for "' + want.action + '"');
  if (typeof a.runner !== 'string' || !a.runner || a.runner !== runner) no('the authorization belongs to another session. Only the session or terminal it was issued for may use it');
  const from = time(a.issuedAt), to = time(a.expiresAt), t = now();
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > MAX_LIFE) no('the authorization has no valid period of at most two hours');
  if (from > t + SKEW) no('the authorization was issued in the future: check the clock of this computer');
  if (t >= to) no('the authorization expired at ' + a.expiresAt + '. The owner has to approve again');
  if (want.action === 'deploy'){
    if (!/^[0-9a-f]{40}$/.test(a.commit || '') || !BUILD.test(a.build || '') || !a.commit.startsWith(BUILD.exec(a.build)[1])) no('the authorization does not name one build of one commit');
    if (a.build !== want.build) no('the authorization is for build ' + a.build + ', not ' + want.build);
    if (a.commit !== want.commit) no('the authorization is for another commit than this checkout');
    if (!/^\d{1,20}$/.test(a.accepted || '')) no('the authorization does not name the page test run by which this commit was accepted on main');
    if (a.expectLive !== 'none' && !UUID.test(a.expectLive || '')) no('the authorization does not say which version must be live before the deployment');
    if (a.liveBuild !== undefined && !BUILD.test(a.liveBuild)) no('the live build named in the authorization is not a build id');
    writesOk(env, a, want.writes);
  } else if (!ID.test(a.attempt || '') && !SHA256.test(a.attempt || '')) no('the settle authorization does not name one attempt');
  return a;
}
/* In-game writes in production are part of the one-time authorization, never of a command line alone. `writes` in the
   authorization is absent (writes off) or exactly "on"; `wanted` is what this deployment would send, "on" or "off". Both
   must say the same, and anything missing or mistyped is refused. Staging has writes on by decision and carries no field. */
function writesOk(env, a, wanted){
  if (env !== 'production'){ if (a.writes !== undefined) no('only a production authorization may say anything about in-game writes'); return; }
  if (a.writes !== undefined && a.writes !== 'on') no('what the authorization says about in-game writes is not understood (it is "on", or nothing)');
  if (wanted !== 'on' && wanted !== 'off') no('it was not said whether this deployment has in-game writes on or off');
  if (wanted === 'on' && a.writes !== 'on') no('the authorization does not allow in-game writes, and this configuration has them on. The owner has to authorize writes for this deployment');
  if (wanted === 'off' && a.writes === 'on') no('the authorization allows in-game writes, but this configuration has them off. They do not match: ask the owner');
}
const runnerNow = () => process.env.CLAUDE_CODE_SESSION_ID || 'owner-terminal';

// ---- attempts ----
function readAttempt(f){
  let b; try { b = fs.readFileSync(f); } catch (e){ return { file: f, bad: 'cannot be read (' + e.code + ')', hash: '' }; }
  const o = parse(b), hash = sha(b), name = path.basename(f, '.json');
  if (!o) return { file: f, bad: 'is not readable', hash };
  if (o.v !== V || typeof o.state !== 'string' || !Array.isArray(o.events) || !ENVS.includes(o.environment) || name !== o.environment + '-' + o.id) return { file: f, bad: 'has an unknown format', hash };
  return { file: f, a: o, hash };
}
function attempts(env){ return fs.readdirSync(path.join(root(), 'attempts')).filter(n => n.startsWith(env + '-') && n.endsWith('.json')).sort().map(n => readAttempt(path.join(root(), 'attempts', n))); }
const blocking = env => attempts(envOk(env)).filter(x => x.bad || !FINISHED.includes(x.a.state));
const describe = x => x.bad ? path.basename(x.file) + ' ' + x.bad + ' (its SHA-256: ' + (x.hash || 'unknown') + ')' : 'attempt ' + x.a.id + ', build ' + x.a.build + ', started ' + x.a.startedAt;
function mustBeFree(env){
  const b = blocking(env);
  if (b.length) no('AN EARLIER DEPLOYMENT IS NOT SETTLED: ' + b.map(describe).join('; ') + '. Nobody knows yet what became of it, so nothing else is deployed to ' + env + '. Look first, with the same script: -Reconcile');
}
const unused = (env, id) => { if (fs.existsSync(file('attempts', env, id))) no('the authorization "' + id + '" was used already. One authorization is one attempt; another one needs a new approval of the owner'); };
const event = (a, what, more) => { a.events.push(Object.assign({ at: iso(now()), what }, more || {})); return a; };
function open(env, id){
  const x = readAttempt(file('attempts', envOk(env), idOk(id)));
  if (x.bad) no('the record of attempt ' + id + ' ' + x.bad);
  return x;
}
const save = (x, a) => { replace(x.file, a); if (FINISHED.includes(a.state)) fs.rmSync(reportFile(a.environment, a.id), { force: true }); return a; };

/** Before any work: may this session deploy this build at all? */
function check(o){
  prepare(); const a = authorization(o.env, o.id, { action: 'deploy', build: o.build, commit: o.commit, writes: o.writes }, runnerNow());
  unused(o.env, o.id); mustBeFree(o.env);
  return { expectLive: a.expectLive, liveBuild: a.liveBuild || '', expiresAt: a.expiresAt };
}
/** Is what is live what the owner expects, and is it another build? live: {none:true} or {versionId, deploymentId, tag}. pageBuild: the build
    the public page shows, '' when it could not be read, undefined where there is no public page (staging). */
function liveOk(a, build, live, pageBuild){
  if (live.none){ if (a.expectLive !== 'none') no('UNEXPECTED LIVE VERSION: nothing is live, the owner expects ' + a.expectLive); return { ok: true }; }
  if (!UUID.test(live.versionId || '') || !live.deploymentId || live.deploymentId === '?') no('the live version could not be identified');
  if (sameBuild(live.tag, build)) no('ALREADY LIVE: version ' + live.versionId + ' is build ' + live.tag + ' already. There is nothing to deploy');
  if (a.expectLive === 'none') no('UNEXPECTED LIVE VERSION: the owner expects that nothing is live, but version ' + live.versionId + ' is');
  if (live.versionId.toLowerCase() !== a.expectLive.toLowerCase()) no('UNEXPECTED LIVE VERSION: ' + live.versionId + ' is live, the owner expects ' + a.expectLive + '. Somebody else changed it: find out who, then ask the owner again');
  if (!BUILD.test(live.tag || '')){   // a secret change makes a version without a tag: which build it runs cannot be read from it
    if (sameBuild(pageBuild, build)) no('ALREADY LIVE: the public page serves build ' + pageBuild + ' already. There is nothing to deploy');
    if (!a.liveBuild) no('the live version carries no build id (a secret change makes such versions), and the authorization does not say which build it is. The same build could be live already');
    if (sameBuild(a.liveBuild, build)) no('ALREADY LIVE: the owner says that build ' + a.liveBuild + ' is live. There is nothing to deploy');
    if (pageBuild !== undefined && !BUILD.test(pageBuild)) no('the live version carries no build id, and the build the public page serves could not be read. The same build could be live already');
    if (pageBuild !== undefined && !sameBuild(pageBuild, a.liveBuild)) no('UNEXPECTED LIVE BUILD: the public page serves build ' + pageBuild + ', the owner expects ' + a.liveBuild);
  }
  return { ok: true };
}
function liveFrom(o){
  if (o.none) return { none: true };
  const d = guard.deploymentRead(fs.readFileSync(o.file, 'utf8')); if (!d.ok) no('what is live could not be read: ' + d.reason);
  return { versionId: d.versionId, deploymentId: d.deploymentId, previousId: d.previousId, createdOn: d.createdOn, tag: o.tag || '' };
}
function live(o){ return Object.assign(liveOk(authorization(o.env, o.id, { action: 'deploy', build: o.build, commit: o.commit, writes: o.writes }, runnerNow()), o.build, liveFrom(o), o.page), { live: liveFrom(o) }); }

/** The last step before the upload. Everything is checked again, then the authorization is used up and the attempt is open: one file, one step. */
function begin(o){
  prepare(); const a = authorization(o.env, o.id, { action: 'deploy', build: o.build, commit: o.commit, writes: o.writes }, runnerNow()), l = liveFrom(o);
  unused(o.env, o.id); mustBeFree(o.env); liveOk(a, o.build, l, o.page);
  if (!/^[0-9a-f]{32}$/.test(o.folder || '')) no('bad folder name');
  if (!(o.limit >= 1 && o.limit <= MAX_LIMIT)) no('bad time limit');
  const t = now(), rec = event({ v: V, id: o.id, environment: o.env, build: o.build, commit: o.commit, writes: a.writes === 'on' ? 'on' : 'off', runner: a.runner, issuedBy: String(a.issuedBy || ''), expectLive: a.expectLive, accepted: a.accepted, liveBuild: a.liveBuild || '',
    previousDeployment: l.none ? '' : l.deploymentId, startedAt: iso(t), folder: o.folder, quietUntil: iso(t + o.limit * 1000 + QUIET), versionId: '', exitCode: null, state: 'sending', served: 'unconfirmed', proof: '', closedBy: '', events: [] }, 'sending');
  if (!create(file('attempts', o.env, o.id), rec)) no('the authorization "' + o.id + '" was used this very moment. Nothing was sent by this run');
  return { attempt: o.id, report: reportFile(o.env, o.id) };
}
// wrangler's report holds arguments and messages too: only the one version id is ever taken from it
function reported(env, id){
  let s; try { s = fs.readFileSync(reportFile(env, id), 'utf8'); } catch { return ''; }
  const d = s.split('\n').map(parse).filter(x => x && x.type === 'deploy');
  return d.length === 1 && d[0].version === 1 && UUID.test(d[0].version_id || '') ? d[0].version_id.toLowerCase() : '';
}
/** wrangler has ended, or was stopped. */
function ended(o){
  const x = open(o.env, o.id), a = x.a; if (a.state !== 'sending') no('attempt ' + o.id + ' is not running');
  a.versionId = reported(o.env, o.id); a.exitCode = o.how === 'exit' && Number.isInteger(o.code) ? o.code : null; a.quietUntil = iso(now() + (a.exitCode === 0 ? QUIET_DONE : QUIET));
  save(x, event(a, o.how === 'exit' ? 'wrangler ended' : 'wrangler was stopped', { code: a.exitCode, versionId: a.versionId }));
  return { versionId: a.versionId };
}
/** Right after a deploy that wrangler calls finished: is OUR version live, straight after the one that was live before? */
function confirm(o){
  const x = open(o.env, o.id), a = x.a, l = liveFrom(o); if (a.state !== 'sending') no('attempt ' + o.id + ' is not running');
  const seen = { versionId: l.versionId, deploymentId: l.deploymentId };
  const wrong = !a.versionId ? 'wrangler did not report which version it made' : l.versionId !== a.versionId ? 'version ' + l.versionId + ' is live, this run made ' + a.versionId
    : l.previousId !== a.previousDeployment ? 'another deployment (' + (l.previousId || 'none') + ') happened between the check and this one' : '';
  if (wrong){ save(x, event(a, 'read back does not fit', seen)); no('NOT CLEARLY OUR DEPLOYMENT: ' + wrong + '. The attempt stays open'); }
  a.state = 'deployed'; a.proof = 'version-id'; save(x, event(a, 'deployed', seen));
  return { versionId: a.versionId };
}
/** The build the Worker really serves, as the owner read it. Only for the version that is live. */
function served(o){
  const m = attempts(envOk(o.env)).filter(x => x.a && x.a.state === 'deployed' && x.a.versionId && x.a.versionId === String(o.version).toLowerCase());
  if (m.length !== 1) return { recorded: false };
  const a = m[0].a; a.served = o.shown === a.build ? 'confirmed' : 'mismatch';
  save(m[0], event(a, 'served build ' + a.served, { shown: String(o.shown).slice(0, 60) }));
  return { recorded: true, served: a.served };
}
/** Settles an open attempt from what is live. processes: none | found | unknown. o.settle: a settle authorization of the owner. */
function reconcile(o){
  prepare(); const b = blocking(o.env);
  if (!b.length) return { state: 'nothing open' };
  const auth = o.settle ? authorization(o.env, o.settle, { action: 'settle' }, runnerNow()) : null;
  let x = b[0];
  if (auth){ x = b.find(y => y.a ? y.a.id === auth.attempt : y.hash === auth.attempt); if (!x) no('the settle authorization names an attempt that is not open'); }
  else if (b.length > 1) no('more than one attempt is open. Each needs the owner: a settle authorization for each');
  const a = x.a; let times = '';
  if (o.processes === 'found') no('STILL RUNNING: a process of this attempt still exists on this computer. Wait until it has ended');
  if (a){
    const start = time(a.startedAt), quiet = time(a.quietUntil);
    // times that cannot be right (the clock was wrong when it started, or is wrong now) must not block for ever: then the owner decides
    if (!Number.isFinite(start) || !Number.isFinite(quiet) || now() < start - SKEW || quiet - now() > MAX_LIMIT * 1000 + QUIET + SKEW) times = 'its times do not fit the clock of this computer. If the clock is wrong now, correct it first';
    else if (now() < quiet) no('TOO EARLY: something of this attempt could still arrive. Try again after ' + a.quietUntil);
  }
  // A record that cannot be read does not say when its upload could still arrive: the longest possible wait, from the last change of the file
  if (!a){ const t = fs.statSync(x.file).mtimeMs, end = t + MAX_LIMIT * 1000 + QUIET;
    if (t > now() + SKEW) no('the record ' + x.bad + ', and the time of its file lies in the future, so the waiting time cannot be told. If the clock of this computer is wrong, correct it. If it is right, give the file the present time, then wait 35 minutes: (Get-Item "' + x.file + '").LastWriteTime = Get-Date');
    if (now() < end) no('TOO EARLY: the record ' + x.bad + ', so the longest waiting time counts. Try again after ' + iso(end)); }
  let seen = {}, l = null, why = '', next = '';
  try { l = liveFrom(o); seen = l.none ? { live: 'none' } : { versionId: l.versionId, deploymentId: l.deploymentId, tag: String(l.tag).slice(0, 60) }; } catch (e){ why = e.message; seen = { unreadable: true }; }
  if (!a) why = 'the record ' + x.bad;
  else if (times) why = times;
  else if (a.state !== 'sending') why = 'the record has the unknown state "' + String(a.state).slice(0, 30) + '"';
  else if (o.processes !== 'none') why = why || 'it could not be checked whether a process of this attempt still runs';
  if (!why){
    if (!a.versionId) a.versionId = reported(a.environment, a.id);   // the wrapper died before it could take it over
    const after = !l.none && l.previousId === a.previousDeployment && l.deploymentId !== a.previousDeployment, first = !a.previousDeployment;
    if (a.versionId && !l.none && l.versionId === a.versionId && after){ next = 'deployed'; a.proof = 'version-id'; }
    else if (!a.versionId && after && sameBuild(l.tag, a.build) && Date.parse(l.createdOn) >= time(a.startedAt) - SKEW){ next = 'deployed'; a.proof = 'build-tag'; a.versionId = l.versionId; }
    else if (!a.versionId && a.exitCode !== 0 && !first && !l.none && l.deploymentId === a.previousDeployment) next = 'not-deployed';
    else why = first && l.none ? 'nothing is live, and for a first deployment that alone proves nothing' : 'what is live is neither this attempt nor what was live before it' + (a.versionId ? ' (this attempt made version ' + a.versionId + ')' : '');
    if (next){ a.state = next; save(x, event(a, 'reconciled: ' + a.state, seen)); return { attempt: a.id, state: a.state, proof: a.proof, versionId: a.versionId, build: a.build }; }
  }
  if (!auth) no('NOT CLEAR: ' + why + '. The attempt stays open and nothing is deployed to ' + o.env + '. The owner decides; the wrapper then needs a settle authorization for ' + (a ? 'attempt ' + a.id : 'the record with SHA-256 ' + x.hash));
  // one use, for this one attempt. After a crash between the two steps the same authorization may finish the same attempt
  const used = file('attempts', o.env, auth.id), mark = event({ v: V, id: auth.id, environment: o.env, state: 'settle-used', attempt: auth.attempt, runner: auth.runner, issuedBy: String(auth.issuedBy || ''), events: [] }, 'settle authorization used', seen);
  if (!create(used, mark)){ const u = readAttempt(used); if (!u.a || u.a.state !== 'settle-used' || u.a.attempt !== auth.attempt) no('the settle authorization was used already'); }
  let done = a;
  if (!a){
    fs.copyFileSync(x.file, x.file + '.unreadable-' + (x.hash || 'x').slice(0, 12));
    const id = path.basename(x.file, '.json').slice(o.env.length + 1);
    done = { v: V, id, environment: o.env, build: '', state: '', served: 'unconfirmed', events: [] };
  }
  done.state = 'closed-by-owner'; done.closedBy = auth.id;
  save({ file: x.file }, event(done, 'closed by the owner', Object.assign({ because: why }, seen)));
  return { attempt: done.id, state: done.state, because: why };
}
/** Withdraws an authorization that was not used. Whoever creates the file first wins, so afterwards nothing can be sent with it. */
function voidIt(o){
  prepare(); envOk(o.env); idOk(o.id);
  if (!create(file('attempts', o.env, o.id), event({ v: V, id: o.id, environment: o.env, state: 'void', by: runnerNow(), events: [] }, 'void'))){
    const x = readAttempt(file('attempts', o.env, o.id)); if (!x.a || x.a.state !== 'void') no('it was used already');
  }
  return { state: 'void' };
}
/** May a rollback command be given? Only when every attempt here is settled. That time has passed settles nothing, and there is no switch around it. */
function settled(o){
  haveRecords();
  prepare(); const b = blocking(o.env); if (!b.length) return { ok: true };
  no('A DEPLOYMENT TO ' + o.env.toUpperCase() + ' IS NOT SETTLED: ' + b.map(describe).join('; ') + '. Its upload could still arrive and replace the version you go back to. That time has passed does not settle it. First: -Reconcile (sends nothing). '
    + 'If that says NOT CLEAR, the owner closes the attempt with a settle authorization. If the site must be stopped before that, take its address offline in the Cloudflare dashboard; do not roll back there either');
}
function show(o){
  if (!there()) return { missing: true, root: root(), blocking: [], open: [], state: 'unused' };
  prepare(); if (!o.id){ const b = blocking(o.env); return { root: root(), blocking: b.map(describe), open: b.map(x => ({ folder: x.a ? String(x.a.folder) : '', startedAt: x.a ? String(x.a.startedAt) : '' })) }; }
  const f = file('attempts', envOk(o.env), idOk(o.id)); if (!fs.existsSync(f)) return { state: 'unused' };
  const x = readAttempt(f); return x.bad ? { state: 'unreadable', sha256: x.hash } : { state: x.a.state, served: x.a.served || '', proof: x.a.proof || '', closedBy: x.a.closedBy || '', build: x.a.build || '', versionId: x.a.versionId || '', sha256: x.hash };
}

const USE = { root: [], show: ['env'], check: ['env', 'id', 'build', 'commit'], live: ['env', 'id', 'build', 'commit'], begin: ['env', 'id', 'build', 'commit', 'folder', 'limit'], ended: ['env', 'id', 'how'],
  confirm: ['env', 'id', 'file'], served: ['env', 'version', 'shown'], reconcile: ['env', 'processes'], settled: ['env'], void: ['env', 'id'] };
const RUN = { root: o => { if (o.start !== 'yes') haveRecords(); const started = !there(); return { root: prepare(), started }; }, show, check, live, begin, ended, confirm, served, reconcile, settled, void: voidIt };
function main(argv){
  const cmd = argv[0], o = {};
  for (let i = 1; i < argv.length; i++){ const m = /^--([a-z]+)$/.exec(argv[i]); if (!m) { console.error('bad argument'); return 2; } if (m[1] === 'none') o.none = true; else o[m[1]] = argv[++i] === undefined ? '' : argv[i]; }
  if (!Object.hasOwn(USE, cmd || '') || USE[cmd].some(k => !o[k])){ console.error('usage: deploy-state.js ' + Object.keys(USE).map(k => k + USE[k].map(x => ' --' + x).join('')).join(' | ')); return 2; }
  if (o.limit) o.limit = +o.limit; if (o.code) o.code = +o.code;
  try { console.log(JSON.stringify(RUN[cmd](o))); return 0; }
  catch (e){ console.error(e instanceof Refused ? e.message : 'the deployment records could not be used: ' + (e.code || e.message)); return 1; }
}
if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { sameBuild, liveOk, root, FINISHED };
