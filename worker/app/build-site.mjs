// Builds the files the app worker serves (worker/app/.site, ignored by git): the same pages as GitHub Pages, plus the
// cloud scripts after core.js, a cloud config.js (the public API key only) and a _headers file with the security
// headers. Nothing is deployed by this. pages.yml and the GitHub Pages site are untouched.
//   node worker/app/build-site.mjs --api-key <the application's public API key> [--build <id>] [--out <dir>]   (staging, production)
//   node worker/app/build-site.mjs --api-key-stdin [--build <id>] [--out <dir>]            (05M M17: reads the key from stdin instead
//                                                                                            of a command-line argument, which a
//                                                                                            process listing on the same machine can
//                                                                                            read; build-staging-site.ps1 uses this)
//   node worker/app/build-site.mjs --local-development [--build <id>] [--out <dir>]                          (local testing only)
//   either form takes --local-defs off to turn the local plug copy off for that build
// A real build needs an explicit key of the shape Bungie issues (32 hex characters). The development placeholder is written only
// with --local-development (option `local: true`). The key is never printed or returned.
// --gateway-reads (Phase B, pre-Milestone-06 gateway work, not yet activated for any real environment): this
// build writes no apiKey field into config.js at all -- every Bungie read the frontend makes is expected to go
// through this app's own /api/bungie/* and /api/public/* worker routes instead (cloud/cloudmode.js route()),
// which carry the server's own, separately-provisioned credential. --api-key is refused together with this flag
// (nothing to pass; there is nothing to write). Built but inert: no existing build script passes this flag yet.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..', '..');
export const CLOUD_SCRIPTS = ['cloudapi.js', 'cloudsync.js', 'adapters.js', 'cloudmode.js', 'cloudui.js'];
// admin and public routes only the worker answers: never written to the site folder
const sha = s => "'sha256-" + createHash('sha256').update(s, 'utf8').digest('base64') + "'";

/* The content security policy of the pages. Scripts: this origin, the exact inline blocks of this build, and the few
   fixed inline handlers the pages use; no unsafe-inline and no eval for scripts. Styles keep unsafe-inline (the pages
   set style attributes). Connections: this origin and https (Bungie, community lists you add, DIM share links). */
export function policy(scriptHashes, handlerHashes){
  return ["default-src 'none'", "script-src 'self' " + [...scriptHashes, ...(handlerHashes.length ? ["'unsafe-hashes'", ...handlerHashes] : [])].join(' '),
    "style-src 'self' 'unsafe-inline'", "img-src 'self' https://www.bungie.net data: blob:", "font-src 'self'", "connect-src 'self' https:",
    "worker-src 'self'", "manifest-src 'self'", "frame-src 'self'", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'self' https://www.bungie.net", "object-src 'none'"].join('; ');
}
export function inlineScripts(html){
  const out = [];
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) out.push(m[1].replace(/\r\n?/g, '\n'));
  return out;
}
// inline event handlers in markup, in HTML and in the strings scripts build (attribute text, quotes unescaped)
export function handlers(text){
  const out = new Set();
  for (const m of text.matchAll(/[\s"'`](on[a-z]+)="([^"<>]*)"/g)) out.add(m[2].replace(/\\'/g, "'").replace(/&quot;/g, '"').replace(/&#39;/g, "'"));
  return [...out];
}

export const PLACEHOLDER_KEY = 'local-development-key';
// Never echoes the value in an error. A staging or production build must name a real key; only local: true may use the placeholder.
// Phase B, gatewayReads builds: this build no longer ships any key to the browser at all (every Bungie read the
// production frontend makes goes through this app's own server-held, server-side credential instead) -- --api-key
// is neither required nor accepted, so there is nothing for a build script invocation to accidentally leak.
export function checkKey(key, local, gatewayReads){
  if (gatewayReads){
    if (key) throw new Error('--api-key is refused for a gatewayReads build: no key is ever written to this build\'s own config.js, so none should be passed to this command either.');
    return '';
  }
  if (!key){
    if (local) return PLACEHOLDER_KEY;
    throw new Error('No API key given. Pass --api-key <the public API key of this environment Bungie application>; the development placeholder needs --local-development.');
  }
  if (key === PLACEHOLDER_KEY){
    if (local) return key;
    throw new Error('The development placeholder key cannot be used for a staging or production build (use --local-development only for local testing).');
  }
  if (local) { if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) throw new Error('The API key has an unexpected shape'); return key; }
  if (!/^[0-9a-fA-F]{32}$/.test(key)) throw new Error('The API key has an unexpected shape (expected 32 hexadecimal characters, length ' + String(key).length + ')');
  return key;
}
// the deployment switch for the local plug copy (05K): absent = on, "off" = off, anything else is refused so a typo cannot leave it on
export function checkLocalDefs(v){
  if (v === undefined) return '';
  if (v === 'off') return ', localDefs: false';
  throw new Error('--local-defs takes only the value off');
}
export function build(o = {}){
  const out = path.resolve(o.out || path.join(HERE, '.site')), id = o.build || 'cloud';
  const gatewayReads = !!o.gatewayReads, staging = !!o.staging;
  const apiKey = checkKey(o.apiKey, !!o.local, gatewayReads), localDefs = checkLocalDefs(o.localDefs);
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(path.join(out, 'cloud'), { recursive: true });
  const text = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n?/g, '\n').split('__BUILD__').join(id);
  const root = fs.readdirSync(ROOT).filter(f => /\.(html|css|js)$/.test(f) && f !== 'config.js').concat('manifest.webmanifest');
  const scriptHashes = new Set(), handlerHashes = new Set();
  for (const f of root){
    let t = text(f);
    if (f.endsWith('.html')){
      const tag = '<script src="core.js?v=' + id + '"></script>';
      if (!t.includes(tag)) throw new Error(f + ' does not load core.js as expected');
      t = t.replace(tag, [tag, ...CLOUD_SCRIPTS.map(s => '<script src="cloud/' + s + '?v=' + id + '"></script>')].join('\n'));
      // the cloud styles apply after the theme
      const theme = '<link rel="stylesheet" href="theme.css?v=' + id + '">';
      if (!t.includes(theme)) throw new Error(f + ' does not load theme.css as expected');
      t = t.replace(theme, theme + '\n<link rel="stylesheet" href="cloud/cloud.css?v=' + id + '">');
      for (const s of inlineScripts(t)) scriptHashes.add(sha(s));
    }
    if (/\.(html|js)$/.test(f)) for (const h of handlers(t)) handlerHashes.add(sha(h));
    fs.writeFileSync(path.join(out, f), t);
  }
  for (const f of fs.readdirSync(path.join(ROOT, 'cloud'))){ const t = text('cloud/' + f); for (const h of handlers(t)) handlerHashes.add(sha(h)); fs.writeFileSync(path.join(out, 'cloud', f), t); }
  for (const dir of ['icons', 'assets']) fs.cpSync(path.join(ROOT, dir), path.join(out, dir), { recursive: true });
  // public values only: no client secret, token or key material is ever written here. Phase B, gatewayReads
  // builds: no apiKey field at all (not even an empty one) -- its absence, not merely an empty string, is the
  // signal checked below (tools/ops/secretscan.js and site-inventory.js can verify there is nothing key-shaped
  // in this field without needing to know this build's own intent).
  // Issue #164: `staging: true` is the one trusted signal shell.js reads to show the persistent STAGING header
  // -- it is set only by passing --staging to THIS build, never by a runtime toggle or URL parameter, and only
  // tools/deploy/build-staging-site.ps1 ever passes it. build-production-site.ps1 has no such parameter at all.
  fs.writeFileSync(path.join(out, 'config.js'), 'window.D2RC_CONFIG = { ' + (gatewayReads ? '' : 'apiKey: "' + apiKey + '", ') + 'clientId: "cloud", cloud: true, gatewayReads: ' + gatewayReads + (staging ? ', staging: true' : '') + localDefs + ' };\n');
  const csp = policy([...scriptHashes].sort(), [...handlerHashes].sort());
  const headers = ['/*', '  Content-Security-Policy: ' + csp, '  X-Content-Type-Options: nosniff', '  Referrer-Policy: strict-origin-when-cross-origin', '  Strict-Transport-Security: max-age=31536000',
    '  X-Frame-Options: SAMEORIGIN', '  Cross-Origin-Opener-Policy: same-origin', '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()', ''];
  const long = headers.find(l => l.length > 2000);
  if (long) throw new Error('A header line is over Cloudflare\'s 2000 character limit (' + long.length + ')');
  fs.writeFileSync(path.join(out, '_headers'), headers.join('\n'));
  return { out, placeholder: apiKey === PLACEHOLDER_KEY, gatewayReads, scripts: scriptHashes.size, handlers: handlerHashes.size, csp, files: root.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)){
  const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
  let r;
  // a bare --local-defs (no value) is refused too
  const localDefs = process.argv.some(a => a.startsWith('--local-defs')) ? arg('local-defs') || '' : undefined;
  // 05M M17: --api-key-stdin reads the key from stdin (one line, trimmed) instead of argv, so it never appears
  // in a process listing (ps, Get-Process CommandLine) on this machine. --api-key is kept for existing manual use.
  const apiKey = process.argv.includes('--api-key-stdin') ? fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)[0] : arg('api-key');
  try { r = build({ apiKey, local: process.argv.includes('--local-development'), gatewayReads: process.argv.includes('--gateway-reads'), staging: process.argv.includes('--staging'), build: arg('build'), out: arg('out'), localDefs }); }
  catch (e){ console.error('build refused: ' + e.message); process.exit(1); }
  if (r.placeholder) console.log('development placeholder key written (local use only)');
  console.log('site built: ' + r.files + ' files, ' + r.scripts + ' inline scripts and ' + r.handlers + ' handlers allowed, in ' + r.out);
}
