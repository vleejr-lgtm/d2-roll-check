// 05J: the site build refuses a staging or production build without an explicit valid key, allows the development placeholder only
// with the explicit local option, and reports a short fingerprint (never the key).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { suite } from './harness.mjs';
import { build, checkKey, fingerprint, PLACEHOLDER_KEY } from '../../worker/app/build-site.mjs';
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
const fp = createHash('sha256').update(KEY).digest('hex').slice(0, 12);
ok(r.keyFingerprint === fp && fingerprint(KEY) === fp && /^[0-9a-f]{12}$/.test(fp), 'the result carries the first 12 hex of the SHA-256');
ok(!JSON.stringify(r).includes(KEY), 'the result never contains the key');

console.log('3. command line');
const cli = args => spawnSync('node', [path.join('worker', 'app', 'build-site.mjs'), ...args], { cwd: path.resolve(import.meta.dirname, '..', '..'), encoding: 'utf8' });
let c = cli(['--out', tmp(), '--build', 't']);
ok(c.status === 1 && /build refused: No API key given/.test(c.stderr), 'no flags: refused with a plain reason', c.stderr);
c = cli(['--api-key', KEY, '--out', tmp(), '--build', 't']);
ok(c.status === 0 && c.stdout.includes('fingerprint (SHA-256, first 12 hex): ' + fp) && !c.stdout.includes(KEY) && !c.stderr.includes(KEY), 'with a key: builds, prints the fingerprint, never the key');
c = cli(['--api-key', PLACEHOLDER_KEY, '--out', tmp(), '--build', 't']);
ok(c.status === 1 && /placeholder/.test(c.stderr), 'the placeholder through --api-key is refused');
c = cli(['--local-development', '--out', tmp(), '--build', 't']);
ok(c.status === 0 && /development placeholder, local use only/.test(c.stdout), '--local-development builds with the placeholder and labels it');
done();
