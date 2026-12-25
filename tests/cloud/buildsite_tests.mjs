// 05J: the site build refuses a staging or production build without an explicit valid key, allows the development placeholder only
// with the explicit local option, and never prints or returns the key.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { suite } from './harness.mjs';
import { build, checkKey, PLACEHOLDER_KEY } from '../../worker/app/build-site.mjs';
const { ok, done } = suite();
const KEY = '0123456789abcdef0123456789ABCDEF';   // a made up value of the right shape
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'd2rc-bs-'));
const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message) && !e.message.includes(KEY); } };

console.log('1. key rules');
ok(throws(() => checkKey(undefined, false), /No API key given/), 'no key: refused for a real build');
ok(throws(() => checkKey('', false), /No API key given/), 'empty key: refused');
ok(throws(() => checkKey(PLACEHOLDER_KEY, false), /placeholder/), 'the placeholder is refused for a real build');
ok(throws(() => checkKey('abc', false), /unexpected shape/), 'a short key is refused');
ok(throws(() => checkKey('g'.repeat(32), false), /unexpected shape/), 'a non hex key is refused');
ok(throws(() => checkKey(KEY + '0', false), /unexpected shape/), 'a long key is refused');
ok(checkKey(KEY, false) === KEY, 'a 32 hex key is accepted');
ok(checkKey(undefined, true) === PLACEHOLDER_KEY && checkKey(PLACEHOLDER_KEY, true) === PLACEHOLDER_KEY, 'local development may use the placeholder');
ok(throws(() => checkKey('a b', true), /unexpected shape/), 'local development still checks the shape of a key it is given');

console.log('2. the build');
let out = tmp();
ok(throws(() => build({ out, build: 't' }), /No API key given/), 'build() with no key and no local option refuses');
ok(!fs.existsSync(path.join(out, 'config.js')), 'and writes no config.js');
let r = build({ out, build: 't', local: true });
ok(r.placeholder === true && /apiKey: "local-development-key"/.test(fs.readFileSync(path.join(out, 'config.js'), 'utf8')), 'local build writes the placeholder and says so');
out = tmp(); r = build({ out, build: 't', apiKey: KEY });
const cfg = fs.readFileSync(path.join(out, 'config.js'), 'utf8');
ok(cfg.includes('apiKey: "' + KEY + '"') && cfg.includes('cloud: true') && r.placeholder === false, 'a real build writes the key it was given into config.js');
ok(!('keyFingerprint' in r) && !Object.keys(r).some(k => /key|finger/i.test(k) && k !== 'placeholder'), 'the result has no key or fingerprint field');
ok(!JSON.stringify(r).includes(KEY), 'the result never contains the key');

console.log('3. command line');
const cli = args => spawnSync('node', [path.join('worker', 'app', 'build-site.mjs'), ...args], { cwd: path.resolve(import.meta.dirname, '..', '..'), encoding: 'utf8' });
let c = cli(['--out', tmp(), '--build', 't']);
ok(c.status === 1 && /build refused: No API key given/.test(c.stderr), 'no flags: refused with a plain reason', c.stderr);
c = cli(['--api-key', KEY, '--out', tmp(), '--build', 't']);
ok(c.status === 0 && /site built/.test(c.stdout) && !/fingerprint|sha-?256/i.test(c.stdout) && !c.stdout.includes(KEY) && !c.stderr.includes(KEY), 'with a key: builds, prints no fingerprint and never the key');
c = cli(['--api-key', PLACEHOLDER_KEY, '--out', tmp(), '--build', 't']);
ok(c.status === 1 && /placeholder/.test(c.stderr), 'the placeholder through --api-key is refused');
c = cli(['--local-development', '--out', tmp(), '--build', 't']);
ok(c.status === 0 && /development placeholder key written/.test(c.stdout), '--local-development builds with the placeholder and labels it');

console.log('4. the local plug copy switch (05K)');
const written = d => fs.readFileSync(path.join(d, 'config.js'), 'utf8');
out = tmp(); build({ out, build: 't', apiKey: KEY });
ok(!/localDefs/.test(written(out)), 'by default config.js says nothing about it (on)');
out = tmp(); build({ out, build: 't', apiKey: KEY, localDefs: 'off' });
ok(written(out) === 'window.D2RC_CONFIG = { apiKey: "' + KEY + '", clientId: "cloud", cloud: true, gatewayReads: false, localDefs: false };\n', 'off is written as localDefs: false');
ok(['on', '', 'Off', 'false', '0'].every(v => throws(() => build({ out: tmp(), build: 't', apiKey: KEY, localDefs: v }), /only the value off/)), 'any other value is refused');
out = tmp(); c = cli(['--api-key', KEY, '--out', out, '--build', 't', '--local-defs', 'off']);
ok(c.status === 0 && /localDefs: false/.test(written(out)), 'command line: --local-defs off');
ok([['--local-defs'], ['--local-defs', 'no'], ['--local-defs=off']].every(a => cli(['--api-key', KEY, '--out', tmp(), '--build', 't', ...a]).status === 1), 'command line: a missing, wrong or joined value is refused');

console.log('5. gatewayReads (Phase B, built but not yet used by any real build)');
out = tmp(); build({ out, build: 't', gatewayReads: true });
ok(written(out) === 'window.D2RC_CONFIG = { clientId: "cloud", cloud: true, gatewayReads: true };\n', 'no apiKey field at all, and the config says so');
ok(!written(out).includes(KEY), 'and the config genuinely contains no key-shaped value');
ok(throws(() => build({ out: tmp(), build: 't', gatewayReads: true, apiKey: KEY }), /is refused for a gatewayReads build/), 'passing --api-key together with gatewayReads is refused, not silently ignored');
// negative control: confirm the refusal above is actually load-bearing, not a check that always passes
ok(!throws(() => checkKey(KEY, false, false), /gatewayReads/), 'sanity: the same key is accepted without gatewayReads (so the refusal above is specific to the flag, not to the key)');
out = tmp(); c = cli(['--out', out, '--build', 't', '--gateway-reads']);
ok(c.status === 0 && /site built/.test(c.stdout) && /gatewayReads: true/.test(written(out)), 'command line: --gateway-reads needs no --api-key and builds');
c = cli(['--api-key', KEY, '--out', tmp(), '--build', 't', '--gateway-reads']);
ok(c.status === 1 && /is refused for a gatewayReads build/.test(c.stderr), 'command line: --gateway-reads together with --api-key is refused');
out = tmp(); build({ out, build: 't', apiKey: KEY });
ok(/gatewayReads: false/.test(written(out)), 'by default (no flag) the config says gatewayReads: false, so a page can tell the two build kinds apart');

console.log('6. staging (issue #164: the persistent STAGING header\'s one trusted source)');
out = tmp(); build({ out, build: 't', apiKey: KEY });
ok(!/staging/.test(written(out)), 'by default (no flag) config.js says nothing about staging at all');
out = tmp(); build({ out, build: 't', apiKey: KEY, staging: true });
ok(/staging: true/.test(written(out)), 'passing staging: true writes staging: true into config.js');
out = tmp(); build({ out, build: 't', gatewayReads: true, staging: true });
ok(written(out) === 'window.D2RC_CONFIG = { clientId: "cloud", cloud: true, gatewayReads: true, staging: true };\n', 'staging combines cleanly with gatewayReads (orthogonal flags; production never passes either together, this only proves neither breaks the other)');
out = tmp(); c = cli(['--api-key', KEY, '--out', out, '--build', 't', '--staging']);
ok(c.status === 0 && /staging: true/.test(written(out)), 'command line: --staging builds and writes staging: true');
out = tmp(); c = cli(['--api-key', KEY, '--out', out, '--build', 't']);
ok(c.status === 0 && !/staging/.test(written(out)), 'command line: without --staging, nothing staging-related is written at all');
process.exit(done() ? 1 : 0);
