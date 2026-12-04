// A stand in for Cloudflare's edge in front of the app worker, for browser tests only (05J). It models what live staging showed:
// TWO Access applications on one host ("/admin" and "/api/admin"; everything else), each with its own sign in; ONE shared
// CF_Authorization cookie that the last application visited sets; a 302 to a login on ANOTHER origin when that application's sign in
// is missing or expired; the admin audience also accepted on whole site paths once the admin login has happened (and only then);
// and a logout that ends the admin sign in and the cookie but leaves the whole site sign in. EDGE_admin and EDGE_site stand for the
// sign ins Access keeps for each application (the real ones are not on this host). What Cloudflare does internally is not modelled.
// Nothing here ships: server.mjs --edge bundles it in front of the real worker.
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
        const kind = ['ok', 'stale', 'expired'].includes(u.searchParams.get('kind')) ? u.searchParams.get('kind') : 'ok', h = new Headers({ Location: back });
        h.append('Set-Cookie', 'EDGE_' + a + '=' + kind + '; Path=/; Secure; HttpOnly; SameSite=Lax');
        h.append('Set-Cookie', 'CF_Authorization=' + a + '; Path=/; Secure; HttpOnly; SameSite=Lax');
        return new Response(null, { status: 302, headers: h });
      }
      if (u.pathname === '/cdn-cgi/access/logout'){    // as observed: the admin sign in and the cookie end, the whole site sign in stays
        log.push('logout'); const to = u.searchParams.get('returnTo') || origin + '/admin';
        const h = new Headers({ Location: to.startsWith(origin + '/') ? to : origin + '/admin' });
        h.append('Set-Cookie', 'EDGE_admin=; Path=/; Secure; Max-Age=0'); h.append('Set-Cookie', 'CF_Authorization=; Path=/; Secure; Max-Age=0');
        return new Response(null, { status: 302, headers: h });
      }
      const a = adminPath(u.pathname) ? 'admin' : 'site', st = cookie(req, 'EDGE_' + a), adminSt = cookie(req, 'EDGE_admin');
      if (!st || st === 'expired'){ log.push('redirect:' + a + ':' + u.pathname); return go(login + '/login?app=' + a + '&to=' + encodeURIComponent(req.url)); }
      log.push('pass:' + a + ':' + req.method + ':' + u.pathname);
      const h = new Headers(req.headers); h.delete('Cf-Access-Jwt-Assertion');
      h.set('Cf-Access-Jwt-Assertion', await token(env, a === 'admin' ? st : adminSt === 'ok' ? 'ok' : 'other-app'));
      const res = await app.fetch(new Request(req, { headers: h }), env, ctx);
      if (req.headers.get('Sec-Fetch-Mode') !== 'navigate' || cookie(req, 'CF_Authorization') === a) return res;
      const out = new Response(res.body, res);                       // a page opened under the other application replaces the one cookie
      out.headers.append('Set-Cookie', 'CF_Authorization=' + a + '; Path=/; Secure; HttpOnly; SameSite=Lax');
      return out;
    },
    scheduled: app.scheduled
  };
}
