// What the admin dashboard may read and do. Counts and security events only: never a player's tokens, builds, notes,
// inventory or account ids (events carry a keyed hash). The one action marks a patch note as handled. Every route here
// is reached only after admin.js has passed the request.
import { HttpError, json, readJson, onlyKeys, headers, same } from './util.js';
import { csrfFor } from './sessions.js';
import { limit } from './limits.js';
import { audit, actorOf, auditRow, eventStatement } from './audit.js';
import { retentionDays } from './config.js';
import { page, script, style } from './adminpage.js';
import * as wa from './webauthn.js';
import { MODE_ROW, MODES, modeName, modeValue, ownerCount, unresolvedCount } from './writemode.js';
import { FRESH_MS } from './sessions.js';

const HTML_POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' https://raw.githubusercontent.com; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const file = (text, type, extra) => new Response(text, { status: 200, headers: headers(Object.assign({ 'Content-Type': type, 'X-Robots-Tag': 'noindex, nofollow' }, extra)) });
const REVIEW_STATES = ['acknowledged', 'open'];
const reviewId = v => typeof v === 'string' && /^[A-Za-z0-9._:/-]{1,200}$/.test(v);

async function overview(deps, env, sess){
  const db = env.DB, now = deps.now(), week = now - 7 * 864e5;
  const q = [
    db.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT bnet_id) AS accounts FROM sessions WHERE expires_at > ?1 AND ?1 - last_seen < idle_ms').bind(now),
    db.prepare('SELECT status, COUNT(*) AS n FROM grants GROUP BY status'),
    db.prepare('SELECT kind, deleted, COUNT(*) AS n FROM records GROUP BY kind, deleted'),
    db.prepare('SELECT COUNT(*) AS n FROM retired'),
    db.prepare('SELECT outcome, COUNT(*) AS n FROM action_ops GROUP BY outcome'),
    db.prepare("SELECT type, outcome, COUNT(*) AS n FROM events WHERE at >= ?1 AND type <> 'sync_requests' GROUP BY type, outcome ORDER BY n DESC LIMIT 60").bind(week),
    db.prepare("SELECT COUNT(*) AS n, MIN(at) AS oldest FROM events WHERE type <> 'sync_requests'"),
    // daily numbers of protocol.js: they share the log and its retention, but they are no security events
    db.prepare("SELECT at, outcome FROM events WHERE type = 'sync_requests' AND at >= ?1 ORDER BY at DESC LIMIT 60").bind(week)];
  const [s, g, r, ret, a, ev, all, sq] = await db.batch(q);
  return {
    at: now,
    sessions: s.results[0], grants: g.results, records: r.results, retiredIds: ret.results[0].n, changes: a.results,
    events: { week: ev.results, kept: all.results[0].n, oldest: all.results[0].oldest }, syncRequests: sq.results,
    // set at deploy time (wrangler deploy --define "D2CC_BUILD:'<tag>'"); absent in local runs and tests
    config: { build: typeof D2CC_BUILD === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(D2CC_BUILD) ? D2CC_BUILD : null, environment: ['local', 'staging', 'production'].includes(env.ENVIRONMENT) ? env.ENVIRONMENT : null, writes: env.WRITES_ENABLED === 'true' ? 'on' : 'off', tombstoneDays: retentionDays(env.TOMBSTONE_DAYS), auditDays: retentionDays(env.AUDIT_DAYS) },
    // what this session was checked with: Access (Independent MFA at Cloudflare's edge) and a passkey this Worker
    // verified itself, until the step-up ends (webauthn.js). Reporting only: the gate is admin.js.
    secondFactor: { access: 'Cloudflare Access (Independent MFA at the edge)', passkey: 'verified by this app', until: sess.wa_at ? Math.min(sess.wa_at + wa.STEPUP_MS, sess.auth_at + FRESH_MS) : null },
    // not connected: shown as unavailable, never as zero
    unavailable: ['Worker request and CPU metrics', 'D1 row usage and storage', 'Cost and quota', 'Error logs']
  };
}
async function events(env, url){
  const before = /^\d{1,15}$/.test(url.searchParams.get('before') || '') ? +url.searchParams.get('before') : Number.MAX_SAFE_INTEGER;
  const r = await env.DB.prepare("SELECT n, at, type, actor, outcome FROM events WHERE n < ?1 AND type <> 'sync_requests' ORDER BY n DESC LIMIT 100").bind(before).all();
  return { events: r.results };
}

// the global switch for changes in the game (writemode.js), and what says whether something went wrong. Counts only
async function writeControl(deps, env){
  const row = await env.DB.prepare('SELECT allow, updated_at FROM game_changes WHERE owner = ?1').bind(MODE_ROW).first();
  const u = await unresolvedCount(deps, env);
  const a = await env.DB.prepare("SELECT COUNT(*) AS n FROM action_ops WHERE outcome = 'ambiguous' AND at >= ?1").bind(deps.now() - 864e5).first();
  return { mode: modeName(row && row.allow), changedAt: row ? row.updated_at : null, deployment: env.WRITES_ENABLED === 'true' ? 'on' : 'off',
    owners: ownerCount(env), unresolved: u.n, lastUnresolvedAt: u.last, ambiguousDay: a.n, alerts: env.ALERT_WEBHOOK_URL ? 'on' : 'off' };
}
/* Setting the switch. Off is always taken. Opening it names the state the owner saw, so an old page cannot open it again after
   someone else closed it. The change and its event are one transaction. Setting it also marks unfinished changes as reviewed. */
async function setWriteControl(deps, env, s, req){
  const b = await readJson(req, 500); onlyKeys(b, ['mode', 'from']);
  if (!Object.prototype.hasOwnProperty.call(MODES, b.mode)) throw new HttpError(400, 'bad_request');
  if (b.mode !== 'off' && b.from !== modeName(await modeValue(env.DB))) throw new HttpError(409, 'changed_meanwhile');
  const event = await auditRow(deps, env, 'write_mode', s.bnet_id, b.mode);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO game_changes (owner, bnet_id, allow, updated_at) VALUES (?1, ?1, ?2, ?3) ON CONFLICT (owner) DO UPDATE SET allow = excluded.allow, updated_at = excluded.updated_at')
      .bind(MODE_ROW, MODES[b.mode], deps.now()),
    eventStatement(env.DB, event)]);
  return writeControl(deps, env);
}

export async function adminRoute(deps, env, req, url, path, s){
  const get = req.method === 'GET';
  if (get && path === '/admin') return file(page, 'text/html; charset=utf-8', { 'Content-Security-Policy': HTML_POLICY });
  if (get && path === '/admin/app.js') return file(script, 'text/javascript; charset=utf-8');
  if (get && path === '/admin/app.css') return file(style, 'text/css; charset=utf-8');
  // the console's own picture, from the site's assets through the Worker: the shell must not depend on a path the
  // whole-site Access application protects (a second application on this host, with its own session)
  if (get && path === '/admin/art/d2cc-guardians.webp' && env.ASSETS){
    const r = await env.ASSETS.fetch(new Request(new URL('/assets/brand/d2cc-guardians.webp', url)));
    return r.status === 200 ? new Response(r.body, { status: 200, headers: headers({ 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=3600' }) }) : new Response(null, { status: 404, headers: headers() });
  }
  if (!path.startsWith('/api/admin/')) throw new HttpError(404, 'not_found');
  // the one answer that starts the console: the page token and nothing else. It sits under the admin Access application (the
  // shell used to ask /api/session, which the whole-site application protects). It passes the same gate as everything here
  // (Bungie session, owner, fresh sign in, verified Access identity, same origin); no data comes with it, so the passkey step comes after.
  if (get && path === '/api/admin/session') return json({ csrf: await csrfFor(s.token) });
  if (!same(req.headers.get('X-D2RC-CSRF') || '', await csrfFor(s.token))) throw new HttpError(403, 'csrf');
  await limit(deps, env, 'admin|' + s.sid, 120, 60);
  // passkeys (webauthn.js); status, options and verify are the only step-up exempt API routes (admin.js STEPUP_EXEMPT)
  if (get && path === '/api/admin/wa/status') return wa.status(deps, env, s);
  if (!get && path === '/api/admin/wa/options') return wa.options(deps, env, s, req);
  if (!get && path === '/api/admin/wa/verify') return wa.verify(deps, env, s, req);
  if (get && path === '/api/admin/wa/credentials') return wa.credentials(deps, env, s);
  if (!get && path === '/api/admin/wa/revoke-stepups') return wa.revokeStepUps(deps, env, s);
  if (get && path === '/api/admin/overview') return json(await overview(deps, env, s));
  if (get && path === '/api/admin/writes') return json(await writeControl(deps, env));
  if (!get && path === '/api/admin/writes') return json(await setWriteControl(deps, env, s, req));
  if (get && path === '/api/admin/events') return json(await events(env, url));
  if (get && path === '/api/admin/review'){
    const r = await env.DB.prepare('SELECT item_id, state, updated_at, actor FROM admin_reviews ORDER BY updated_at DESC LIMIT 500').all();
    return json({ reviews: r.results });
  }
  if (!get && path === '/api/admin/review'){
    const b = await readJson(req, 1000); onlyKeys(b, ['id', 'state']);
    if (!reviewId(b.id) || !REVIEW_STATES.includes(b.state)) throw new HttpError(400, 'bad_request');
    await limit(deps, env, 'adminw|' + s.bnet_id, 30, 60);
    // the same state again changes nothing (a double click is one change)
    const r = await env.DB.prepare('INSERT INTO admin_reviews (item_id, state, updated_at, actor) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (item_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at, actor = excluded.actor WHERE admin_reviews.state <> excluded.state')
      .bind(b.id, b.state, deps.now(), await actorOf(env, s.bnet_id)).run();
    if (r.meta.changes) await audit(deps, env, 'admin_review', s.bnet_id, b.state);
    return json({ ok: true, id: b.id, state: b.state, changed: !!r.meta.changes });
  }
  throw new HttpError(404, 'not_found');
}
