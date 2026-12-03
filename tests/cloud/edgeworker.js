// A stand in for Cloudflare's edge in front of the app worker, for browser tests only (05J, live finding of Dec 3 2026). It models what
// matters: TWO Access applications on one host with separate sessions (one for "/admin" and "/api/admin", one for everything else),
// a 302 to a login on ANOTHER origin when the right session is missing or expired, a signed Access token (valid, older than an hour, for
// another application) added to requests that pass, and Access logout. Sessions are real cookies set by the callback below, so a real
// browser carries them. Control and log endpoints answer only on the login host. Nothing here ships: server.mjs --edge bundles it in
// front of the real worker. Never used by the site, the real worker or any deployment.
const enc = new TextEncoder();
const b64 = x => btoa(String.fromCharCode(...new Uint8Array(x))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64s = s => b64(enc.encode(s));
const adminPath = p => p === '/admin' || p.startsWith('/admin/') || p === '/api/admin' || p.startsWith('/api/admin/');
let key, cfg = { kind: 'ok' };
const log = [];
async function token(env, kind){
  key = key || await crypto.subtle.importKey('jwk', env.EDGE.privateJwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000), E = env.EDGE;
  const body = { iss: 'https://' + E.team, aud: [kind === 'other-app' ? 'c'.repeat(64) : E.aud], exp: now + 3600, iat: kind === 'stale' ? now - 3700 : now - 10, nbf: now - 10, type: 'app', email: E.email, sub: 'owner-1' };
  const input = b64s(JSON.stringify({ alg: 'RS256', kid: E.kid, typ: 'JWT' })) + '.' + b64s(JSON.stringify(body));
  return input + '.' + b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(input)));
}
const cookie = (req, name) => (req.headers.get('Cookie') || '').split(/;\s*/).map(c => c.split('=')).find(c => c[0] === name)?.[1] || '';
const go = (to, extra) => new Response(null, { status: 302, headers: Object.assign({ Location: to }, extra) });
export function makeEdge(app){
  return {
    async fetch(req, env, ctx){
      const u = new URL(req.url), origin = env.APP_ORIGIN, login = 'https://access.test:' + new URL(origin).port;
      if (u.hostname === 'access.test'){
        if (u.pathname === '/login'){ const a = u.searchParams.get('app'); log.push('login:' + a);
          return go(origin + '/__access/callback?app=' + encodeURIComponent(a) + '&kind=' + (a === 'admin' ? cfg.kind : 'ok') + '&to=' + encodeURIComponent(u.searchParams.get('to') || '')); }
        if (u.pathname === '/__edge/config'){ cfg.kind = u.searchParams.get('kind') || 'ok'; return Response.json(cfg); }
        if (u.pathname === '/__edge/log'){ const out = Response.json(log.slice()); if (u.searchParams.get('clear')) log.length = 0; return out; }
        return new Response('not found', { status: 404 });
      }
      if (u.pathname === '/__access/callback'){        // what Access does after its login: set this application's session cookie, go back
        const a = u.searchParams.get('app') === 'admin' ? 'admin' : 'site', to = u.searchParams.get('to') || '';
        const back = to.startsWith(origin + '/') ? to : origin + '/';
        return go(back, { 'Set-Cookie': 'CF_' + a + '=' + (['ok', 'stale', 'expired'].includes(u.searchParams.get('kind')) ? u.searchParams.get('kind') : 'ok') + '; Path=/; Secure; HttpOnly; SameSite=Lax' });
      }
      if (u.pathname === '/cdn-cgi/access/logout'){    // assumes nothing: it ends BOTH sessions
        log.push('logout'); const to = u.searchParams.get('returnTo') || origin + '/admin';
        const h = new Headers({ Location: to.startsWith(origin + '/') ? to : origin + '/admin' });
        h.append('Set-Cookie', 'CF_admin=; Path=/; Secure; Max-Age=0'); h.append('Set-Cookie', 'CF_site=; Path=/; Secure; Max-Age=0');
        return new Response(null, { status: 302, headers: h });
      }
      const a = adminPath(u.pathname) ? 'admin' : 'site', st = cookie(req, 'CF_' + a);
      if (!st || st === 'expired'){ log.push('redirect:' + a + ':' + u.pathname); return go(login + '/login?app=' + a + '&to=' + encodeURIComponent(req.url)); }
      log.push('pass:' + a + ':' + req.method + ':' + u.pathname);
      const h = new Headers(req.headers); h.delete('Cf-Access-Jwt-Assertion');
      h.set('Cf-Access-Jwt-Assertion', await token(env, a === 'admin' ? st : 'ok'));
      return app.fetch(new Request(req, { headers: h }), env, ctx);
    },
    scheduled: app.scheduled
  };
}
