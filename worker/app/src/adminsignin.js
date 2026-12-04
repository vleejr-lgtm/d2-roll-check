// The page a browser sees when it opens exactly /admin (a top level document navigation) and the gate says the Bungie session is
// missing, expired or too old (05J, owner finding). Never JSON for a person; /api/admin/* keeps answering JSON. It reveals nothing:
// the same page for every reason that sign in again can fix, and a plain refusal page for everything else. No session, Access or
// allow list decision is made here: the gate in admin.js already ran, and after the Bungie sign in the browser comes back to /admin
// and passes the same gate again (Cloudflare Access, owner allow list, fresh sign in, WebAuthn step-up all unchanged).
import { headers } from './util.js';

const CSS = 'html{background:#0A0B0D;color:#ECEFF3;font:16px/1.5 system-ui,sans-serif}body{max-width:30rem;margin:12vh auto;padding:0 1.25rem}'
  + 'h1{font-size:1.4rem;margin:0 0 .5rem;color:#E2B74B}p{color:#9AA4B2;margin:.5rem 0 1.25rem}'
  + 'button{font:inherit;font-weight:600;background:#E2B74B;color:#0A0B0D;border:0;border-radius:6px;padding:.6rem 1.1rem;cursor:pointer}'
  + 'button:focus-visible{outline:2px solid #ECEFF3;outline-offset:2px}small{display:block;margin-top:1.25rem;color:#687384}'
  + 'a.btn{display:inline-block;font-weight:600;background:#E2B74B;color:#0A0B0D;border-radius:6px;padding:.6rem 1.1rem;text-decoration:none}a.btn:focus-visible{outline:2px solid #ECEFF3;outline-offset:2px}';
async function cssHash(){
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(CSS)));
  let s = ''; for (const b of d) s += String.fromCharCode(b);
  return "'sha256-" + btoa(s) + "'";
}
const page = (title, body) => '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<meta name="robots" content="noindex"><title>' + title + '</title><style>' + CSS + '</style></head><body>' + body + '</body></html>';

// the one place that decides whether this request is a person opening the console
export const isAdminNavigation = req => req.method === 'GET' && new URL(req.url).pathname === '/admin'
  && req.headers.get('Sec-Fetch-Mode') === 'navigate' && req.headers.get('Sec-Fetch-Dest') === 'document';
export const RECOVERABLE = new Set(['signin_required', 'fresh_signin_required']);

// /admin itself only points the way. The Bungie sign in is a POST to /auth/login, a path the whole-site Access application protects,
// and the admin Access session does not authorize it. So the person first makes a top level GET navigation to /auth/console (also
// whole-site protected: Access signs them in there if it must and brings them back), and that page holds the form.
async function shell(html, status, csp){
  const h = headers({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': csp.replace('STYLE', await cssHash()) });
  return new Response(html, { status, headers: h });
}
const sayAgain = again => again ? 'Your sign in is older than 15 minutes. Sign in with Bungie again to open the console.' : 'Sign in with Bungie to open the console. You will come back here automatically.';
export async function signinPage(code, status){
  return shell(page('D2 Command Center: sign in', '<h1>Command Operations</h1><p>' + sayAgain(code === 'fresh_signin_required') + '</p>'
    + '<a class="btn" href="/auth/console">Continue to sign in</a>'
    + '<small>Cloudflare Access, the owner check and the passkey step still apply after you sign in.</small>'), status,
    "default-src 'none'; style-src STYLE; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
}
// GET /auth/console: the form, on a path the whole-site Access application covers. Same-origin referrer policy so the browser sends the
// exact Origin on the POST (under no-referrer it sends null and the exact origin check refuses it). The return address is fixed.
export async function startPage(again){
  return shell(page('D2 Command Center: sign in', '<h1>Command Operations</h1><p>' + sayAgain(again) + '</p>'
    + '<form method="post" action="/auth/login"><input type="hidden" name="return" value="/admin"><button type="submit">Sign in with Bungie</button></form>'
    + '<small>Cloudflare Access, the owner check and the passkey step still apply after you sign in.</small>'), 200,
    "default-src 'none'; style-src STYLE; form-action 'self' https://www.bungie.net; base-uri 'none'; frame-ancestors 'none'");
}
export async function deniedPage(){
  const h = headers({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src " + await cssHash() + "; base-uri 'none'; frame-ancestors 'none'" });
  return new Response(page('D2 Command Center', '<h1>Command Operations</h1><p>This account cannot open the console. If you are the owner, check that you used the right Cloudflare Access and Bungie accounts.</p>'), { status: 403, headers: h });
}

// L5 (05J): the Access team's signing keys could not be fetched, so nobody can be checked right now. This is an outage, not a refusal of
// the account, and the page says so. Nothing is let through, and the reason is never sent as text anywhere else.
export async function keysPage(){
  const h = headers({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src " + await cssHash() + "; base-uri 'none'; frame-ancestors 'none'" });
  return new Response(page('D2 Command Center: try again', '<h1>Command Operations</h1><p>Cloudflare Access could not be checked just now, so the console stays closed. Try again in a minute.</p><a class="btn" href="/admin">Try again</a>'), { status: 503, headers: h });
}

// The Cloudflare Access token is missing, old or not yet valid. A new Access login fixes that, so offer it: one link, to Access's own
// logout address on this site, whose return address is fixed to this site's /admin (built from the configured APP_ORIGIN, never from the
// request). It is a click, never an automatic redirect, so a person who still fails sees this page again and no loop can run.
export async function accessPage(env){
  const href = '/cdn-cgi/access/logout?returnTo=' + encodeURIComponent(String(env.APP_ORIGIN || '') + '/admin');
  const h = headers({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src " + await cssHash() + "; base-uri 'none'; frame-ancestors 'none'" });
  return new Response(page('D2 Command Center: refresh access', '<h1>Command Operations</h1><p>Your Cloudflare Access session needs to be refreshed. Sign in through Cloudflare Access again, then you come back here.</p>'
    + '<a class="btn" href="' + href + '">Refresh access</a><small>This ends your Cloudflare Access sign in for this site, so you may be asked to sign in again. The Bungie sign in, the owner check and the passkey step still apply afterwards.</small>'), { status: 403, headers: h });
}
