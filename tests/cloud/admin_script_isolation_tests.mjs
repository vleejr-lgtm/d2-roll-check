// Direct regression for the real Wrangler bundle's effect on the admin dashboard's browser script (05I staging
// acceptance). `worker/app/src/adminpage.js` ships `client.toString()` to the browser as `/admin/app.js`'s whole
// content, not as part of the worker's own module graph, so (its own header says) "it must not use anything
// outside itself." Confirmed against a real `wrangler deploy --dry-run --env staging` bundle: Wrangler's esbuild
// keeps function names through bundling by default, which rewrote every named helper inside `client()`'s body
// into a call to a helper esbuild defines once, OUTSIDE that function — a reference `client.toString()` can never
// carry with it, so the extracted script threw `ReferenceError: __name is not defined` in the browser the moment
// it ran. Fixed in `worker/app/wrangler.toml` (`keep_names = false`).
//
// This bundles adminpage.js alone, the same way Wrangler would (`keep_names` read from wrangler.toml, never
// hardcoded here, so a future flip of that one line fails this test too), and actually RUNS the extracted script
// in total isolation: no outer scope at all beyond the handful of browser globals it is allowed to depend on. Any
// reference the bundler adds that isolation can't satisfy throws immediately and synchronously, exactly as it did
// in the real browser; this is the regression check `tests/admin_view.py` and the real-browser
// `tests/e2e_cloud_admin.py` could not provide, since neither one bundles adminpage.js the way Wrangler does.
import vm from 'node:vm';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { suite } from './harness.mjs';
const { ok, done } = suite();
const require = createRequire(new URL('../../worker/app/package.json', import.meta.url));
const esbuild = require('esbuild');

function wranglerKeepNames(){
  const text = fs.readFileSync(new URL('../../worker/app/wrangler.toml', import.meta.url), 'utf8');
  const m = /^\s*keep_names\s*=\s*(true|false)\s*$/m.exec(text);
  return m ? m[1] === 'true' : true; // Wrangler's own default when the line is absent, confirmed empirically
}

async function bundleAdminPage(keepNames){
  const entry = fileURLToPath(new URL('../../worker/app/src/adminpage.js', import.meta.url));
  const r = await esbuild.build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', write: false, logLevel: 'silent', keepNames });
  const code = r.outputFiles[0].text;
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
}

// runs the extracted script in a fresh vm context with only a minimal, deliberate set of browser-shaped globals;
// returns the thrown error, or null
// a reusable, writable fake element: just enough for client()'s own DOM writes (textContent, innerHTML,
// className, querySelectorAll) not to throw on their own, since that is not what this test checks
const fakeElement = () => ({ textContent: '', innerHTML: '', className: '', style: {}, classList: { add(){}, remove(){}, toggle(){}, contains(){ return false; } },
  addEventListener(){}, querySelectorAll(){ return []; }, querySelector(){ return null; }, focus(){},
  // 05J: the multi view console also sets attributes and the hidden flag on its chrome
  setAttribute(){}, removeAttribute(){}, hidden: false, dataset: {} });
function runIsolated(script){
  const context = {
    document: {
      getElementById(){ return fakeElement(); },
      querySelectorAll(){ return []; },
      addEventListener(){},
      createElement(){ return fakeElement(); }
    },
    fetch(){ return Promise.reject(new Error('no network in this isolated check')); },
    navigator: { clipboard: { writeText(){ return Promise.resolve(); }, readText(){ return Promise.resolve(''); } } },
    localStorage: { getItem(){ return null; }, setItem(){}, removeItem(){} },
    console: { error(){}, log(){}, warn(){} },
    setTimeout, clearTimeout, URL, Date, Math, JSON, Promise
  };
  context.window = context; context.globalThis = context;
  vm.createContext(context);
  try { vm.runInContext(script, context, { timeout: 2000, filename: 'admin-app.js' }); return null; }
  catch (e){ return e; }
}

console.log('1. the real Wrangler bundle of the admin page runs standalone with no outside reference');
{
  const keepNames = wranglerKeepNames();
  const mod = await bundleAdminPage(keepNames);
  ok(typeof mod.script === 'string' && mod.script.length > 5000, 'adminpage.js bundles the way Wrangler would and exports a real script', mod.script && mod.script.length);
  ok(typeof mod.page === 'string' && /Command operations/.test(mod.page), 'the page shell bundles too');
  const thrown = runIsolated(mod.script);
  ok(thrown === null, 'the bundled script runs in isolation with no ReferenceError (keep_names = ' + keepNames + ', from wrangler.toml)', thrown && [thrown.name, thrown.message, thrown.stack && thrown.stack.split('\n').slice(0, 2).join(' | ')]);
}

console.log('2. the exact previous defect is reproduced when keep_names is (hypothetically) true, and the fix is the only thing preventing it');
{
  const mod = await bundleAdminPage(true); // Wrangler's own default; never what wrangler.toml should say (section 1)
  const thrown = runIsolated(mod.script);
  // a vm context's errors belong to that context's own realm: compare .name (a string), never instanceof
  ok(thrown && thrown.name === 'ReferenceError' && /__name/.test(thrown.message), 'with keep_names true, the bundle does throw ReferenceError: __name is not defined, exactly as staging did: this is a real bundler behavior, not a guess, and wrangler.toml\'s keep_names = false is the only thing standing between it and every future build', thrown && [thrown.name, thrown.message]);
}

process.exit(done() ? 1 : 0);
