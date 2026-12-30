// Router and the checks every request passes. Same origin only: there is no CORS grant anywhere.
// createApp(overrides) exists for tests (clock, Bungie, hooks); the deployed Worker uses the defaults (index.js).
import { HttpError, json, same, redirect } from './util.js';
import { requireConfig, retentionDays } from './config.js';
import { login, callback } from './auth.js';
import { startTiming } from './timing.js';
import { readSession, sessionKey, csrfFor, clearSessionCookie } from './sessions.js';
import * as account from './account.js';
import * as sync from './sync.js';
import { read } from './bff.js';
import { publicRead } from './public.js';
import { alertUnresolved, CHECKED_SQL } from './writemode.js';
import { act, canSend } from './actions.js';
import { protocolCounter, logProtocol, NOT_MINE } from './protocol.js';
import { isAdminPath, requireAdmin, canonicalAdmin } from './admin.js';
import { adminRoute } from './adminapi.js';
import { isAdminNavigation, RECOVERABLE, signinPage, deniedPage, accessPage, startPage, keysPage } from './adminsignin.js';
import { verifyAccess, ACCESS_RECOVERABLE } from './access.js';

export function createApp(overrides){
  const countProtocol = protocolCounter();
  const deps = Object.assign({
    fetch: (url, init) => fetch(url, init),
    now: () => Date.now(),
    sleep: ms => new Promise(r => setTimeout(r, ms)),
    hook: async () => {},                    // test seam between the steps of a refresh, a push and a dispatch
    verifyAccess: null                       // default: the Cloudflare Access token's verified identity (closed unless configured)
  }, overrides);
  if (!deps.verifyAccess) deps.verifyAccess = (req, env) => verifyAccess(deps, env, req);

  // the one cross-site exception (05J, owner approved): a top level document navigation (GET) to exactly /admin,
  // which is how the browser arrives after the Cloudflare Access login. Everything else stays same-origin only.
  const shellNav = (req, url) => req.method === 'GET' && !!url && url.pathname === '/admin'
    && req.headers.get('Sec-Fetch-Mode') === 'navigate' && req.headers.get('Sec-Fetch-Dest') === 'document';
  const sameOrigin = (req, env, needOrigin, url) => {
    const site = req.headers.get('Sec-Fetch-Site');
    if (site && site !== 'same-origin' && !(site === 'none' && !needOrigin) && !(site === 'cross-site' && shellNav(req, url))) throw new HttpError(403, 'cross_site');
    const origin = req.headers.get('Origin');
    if ((needOrigin || origin) && origin !== env.APP_ORIGIN) throw new HttpError(403, 'origin_not_allowed');
  };

  async function api(req, env, ctx, url, path){
    const post = req.method === 'POST';
    // Phase 0 instrumentation: private Bungie reads and item actions are timed (timing.js). The header is only ever
    // added for a signed in request that passed every check below; nothing about the request itself changes.
    // If it cannot start, the request runs exactly as it would without it.
    let T = null;
    if (/^\/api\/(bungie|actions)\//.test(path)){ try { const made = startTiming(deps, env); env = made.env; T = made; } catch { T = null; } }
    sameOrigin(req, env, post);
    // An item change that can be sent at all reads its session together with everything else it asks the database for
    // (actions.js). Only when the code sent with it belongs to the cookie; anything else is judged here, as every other request.
    const change = post && path.match(/^\/api\/actions\/([A-Za-z]+)$/);
    if (change && canSend(env, change[1])){
      const k = await sessionKey(req);
      if (k && same(req.headers.get('X-D2RC-CSRF') || '', await csrfFor(k.token))) {
        try { return await (T ? T.run(() => act(T.deps, env, ctx, null, req, change[1], k)) : act(deps, env, ctx, null, req, change[1], k)); }
        catch (e){ if (e && e.code === 'signin_required') delete e.serverTiming; throw e; }   // no timing for a request that is not signed in
      }
    }
    const s = await readSession(deps, env, req);
    if (path === '/api/session' && !post){
      if (!s) return json({ signedIn: false }, 200, req.headers.get('Cookie') && /__Host-d2rc_s=/.test(req.headers.get('Cookie')) ? { 'Set-Cookie': clearSessionCookie() } : undefined);
      return json(Object.assign(await account.sessionInfo(deps, env, s), { csrf: await csrfFor(s.token) }));
    }
    if (!s) throw new HttpError(401, 'signin_required');
    if (!same(req.headers.get('X-D2RC-CSRF') || '', await csrfFor(s.token))) throw new HttpError(403, 'csrf');
    let m;
    if (!post){
      if ((m = path.match(/^\/api\/bungie\/([a-z]+)$/))) return T ? T.run(() => read(T.deps, env, ctx, s, req, url, m[1])) : read(deps, env, ctx, s, req, url, m[1]);
      if (path === '/api/sessions') return account.devices(deps, env, s);
      if (path === '/api/settings/game-changes') return account.gameChangesRead(env, s);
      if (path === '/api/account/export') return account.exportData(deps, env, s, url);
      if (path === '/api/sync/state'){ countProtocol(deps, env, ctx, req); return sync.state(deps, env, s); }
      if (path === '/api/sync/pull') return sync.pull(deps, env, s, url);
    } else {
      if (change) return T ? T.run(() => act(T.deps, env, ctx, s, req, change[1])) : act(deps, env, ctx, s, req, change[1]);
      if (path === '/api/sync/push') return sync.push(deps, env, s, req);
      if (path === '/api/settings/game-changes') return account.gameChangesWrite(deps, env, s, req);
      if (path === '/api/account/select') return account.selectAccount(env, s, req);
      if (path === '/api/sessions/revoke') return account.revokeDevice(deps, env, s, req);
      if (path === '/api/auth/logout') return account.logout(deps, env, s);
      if (path === '/api/auth/logout-all') return account.logoutAll(deps, env, s);
      if (path === '/api/account/disconnect') return account.disconnect(deps, env, s);
      if (path === '/api/account/delete') return account.deleteAccount(deps, env, s, req);
    }
    throw new HttpError(404, 'not_found');
  }

  async function route(req, env, ctx){
    requireConfig(env);
    const url = new URL(req.url), path = url.pathname;
    // one exact origin: a preview address or another host name never reaches private data
    if (url.origin !== env.APP_ORIGIN) throw new HttpError(421, 'wrong_host');
    if (req.method !== 'GET' && req.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
    if (req.method === 'GET'){ const to = canonicalAdmin(url); if (to) return redirect(to, undefined, 308); }
    if (isAdminPath(path)){
      sameOrigin(req, env, req.method === 'POST', url);
      let s;
      try { s = await requireAdmin(deps, env, req, path); }
      catch (e){
        // a person opening /admin never sees JSON: sign in again when that fixes it, a plain refusal otherwise (API routes stay JSON)
        if (e instanceof HttpError && isAdminNavigation(req)){
          if (RECOVERABLE.has(e.code)) return signinPage(e.code, e.status);
          if (e.code === 'access_required' && ACCESS_RECOVERABLE.has(e.reason)) return accessPage(env);
          if (e.code === 'access_required' && e.reason === 'access_keys_unavailable') return keysPage();
          if (e.status === 403 && e.code !== 'webauthn_required') return deniedPage();
        }
        throw e;
      }
      return adminRoute(deps, env, req, url, path, s);
    }
    // the site's own files are served by the asset binding; the bare address goes to the home page
    if (path === '/' && req.method === 'GET') return redirect('/index.html' + url.search);
    // the page with the Bungie button for the console (adminsignin.js): a top level GET, so Cloudflare Access can sign the person in to the
    // whole site first. A fresh session goes straight to /admin (fixed); anything else shows the form. /admin never redirects here by itself.
    if (path === '/auth/console' && req.method === 'GET'){
      const s = await readSession(deps, env, req);
      if (s && s.fresh) return redirect('/admin');
      return startPage(!!s);
    }
    if (path === '/auth/login' && req.method === 'POST'){ sameOrigin(req, env, true); return login(deps, env, req); }
    if (path === '/auth/callback' && req.method === 'GET') return callback(deps, env, req, url);
    // Phase B: public reads need no session and no account -- checked before api()'s own session gate, which
    // throws signin_required for anything it does not recognize. Same-origin discipline (no CORS grant) is
    // unchanged; this is simply the one branch that does not require a signed-in session behind it.
    if (req.method === 'GET' && path.startsWith('/api/public/')){
      sameOrigin(req, env, false, url);
      const m = path.match(/^\/api\/public\/([a-zA-Z]+)$/);
      if (!m) throw new HttpError(404, 'not_found');
      return publicRead(deps, env, req, url, m[1]);
    }
    if (path.startsWith('/api/')) return api(req, env, ctx, url, path);
    throw new HttpError(404, 'not_found');
  }

  return {
    deps,
    async fetch(req, env, ctx){
      try { return await route(req, env, ctx); }
      catch (e){
        const timed = e && e.serverTiming ? { 'Server-Timing': e.serverTiming } : {};
        if (e instanceof HttpError) return json(Object.assign({ error: e.code }, e.extra), e.status, Object.assign(timed, e.extra && e.extra.retryAfter ? { 'Retry-After': String(e.extra.retryAfter) } : {}));
        console.error('request failed:', e && e.name);   // never the message: it could carry request data
        return json({ error: 'internal' }, 500, timed);
      }
    },
    // expired temporary rows always; records and events only when the owner set a retention period. One failing step does
    // not stop the others. Every run leaves one event without an account (cleanup: ok or partial); a failed step fails the run
    async scheduled(event, env){
      if (!env.DB) return;
      const db = env.DB, now = deps.now();
      let failed = 0, left = false;
      const step = async f => { try { await f(); } catch (e){ failed++; console.error('cleanup step failed:', e && e.name); } };
      await step(() => db.batch([
        db.prepare('DELETE FROM oauth_states WHERE expires_at <= ?1').bind(now),
        db.prepare('DELETE FROM sessions WHERE expires_at <= ?1 OR ?1 - last_seen >= idle_ms').bind(now),
        db.prepare('DELETE FROM limits WHERE expires_at <= ?1 AND ' + NOT_MINE).bind(now),
        db.prepare('DELETE FROM admin_wa_challenges WHERE expires_at <= ?1').bind(now)
      ]));
      await step(() => logProtocol(db, now));   // its rows are left out above: a failure here must not look like "none seen"
      const t = retentionDays(env.TOMBSTONE_DAYS), a = retentionDays(env.AUDIT_DAYS), o = retentionDays(env.OPS_DAYS);
      if (a) await step(() => db.prepare('DELETE FROM events WHERE at < ?1').bind(now - a * 864e5).run());
      // an unfinished change nobody has checked yet is kept: deleting it would silently end its account's pause
      if (o) await step(() => db.batch([db.prepare('DELETE FROM sync_ops WHERE at < ?1').bind(now - o * 864e5), db.prepare("DELETE FROM action_ops WHERE at < ?1 AND (outcome <> 'pending' OR at <= " + CHECKED_SQL + ')').bind(now - o * 864e5)]));
      if (t) await step(async () => { left = (await sync.purgeDeletions(deps, env, t)).left; });   // the largest step last
      // written directly, not through audit(): a run that cannot record itself must not look like a good one
      await db.prepare("INSERT INTO events (at, type, actor, outcome) VALUES (?1, 'cleanup', '-', ?2)").bind(now, failed || left ? 'partial' : 'ok').run();
      await alertUnresolved(deps, env);   // after the run is recorded: says nothing unless a webhook is set, never fails the run
      if (failed) throw new Error('cleanup incomplete');
    }
  };
}
