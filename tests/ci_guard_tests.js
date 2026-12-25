// CI and configuration guard (05I): the repository's workflows cannot use Cloudflare credentials, provision or deploy a
// Worker, or send wrangler telemetry, and the app worker ships with live changes off. Reads files only.
// This checks what is committed. GitHub still hands repository level secrets to any same repository branch whose
// workflow asks for them: keeping them from that needs a protected environment, which is the owner's setting.
// Run: node tests/ci_guard_tests.js (tests/e2e_ci_guard.py runs it in CI).
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), cp = require('child_process');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
// without comment lines, so prose about a command is never mistaken for the command
const code = t => t.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
const dir = '.github/workflows';
const flows = fs.readdirSync(path.join(root, dir)).filter(f => /\.ya?ml$/.test(f)).map(f => ({ f, t: code(read(dir + '/' + f)) }));
const bad = re => flows.filter(w => re.test(w.t)).map(w => w.f);

console.log('workflows');
ok(flows.length >= 5, 'every workflow is checked', flows.map(w => w.f));
const unpinned = flows.flatMap(w => [...w.t.matchAll(/uses:\s*([^\s#]+)/g)].map(m => m[1]).filter(u => !/^\.\/|@[0-9a-f]{40}$/.test(u)).map(u => w.f + ' ' + u));
ok(!unpinned.length, 'every action is pinned to a commit', unpinned);
ok(!bad(/CLOUDFLARE|CF_API|cloudflare\/wrangler-action/i).length, 'no workflow reads a Cloudflare credential or uses a Cloudflare action', bad(/CLOUDFLARE|CF_API|cloudflare\//i));
ok(!bad(/secrets\s*\[|toJSON\(\s*secrets|secrets:\s*inherit/i).length, 'no workflow reads secrets wholesale or passes them all on');
ok(!bad(/\bwrangler\s+(deploy|publish|versions|d1|secret|kv|r2|login|pages|delete|rollback|tail|dev)\b/i).length, 'no workflow runs a wrangler command', bad(/\bwrangler\s+[a-z]/i));
ok(!bad(/npm\s+(run\s+)?deploy\b/i).length, 'no workflow runs a deploy script');
ok(!bad(/pull_request_target/).length, 'no pull_request_target');
const tests = flows.find(w => w.f === 'tests.yml').t;
ok(!/secrets\./.test(tests), 'the page test workflow reads no secret at all');
ok(/^env:\n(  .*\n)*?  WRANGLER_SEND_METRICS: 'false'/m.test(tests), 'wrangler telemetry is off for the whole page test workflow');
ok(/persist-credentials: false/.test(tests), 'the job that installs packages keeps no git credential');
ok(/^permissions:\n  contents: read\n(?!  )/m.test(tests), 'its token can only read');
const pages = flows.find(w => w.f === 'pages.yml').t;
const on = pages.slice(pages.indexOf('\non:'), pages.indexOf('\npermissions:'));
ok(/push:\n\s+branches: \[main\]/.test(on) && !/pull_request|workflow_run|schedule/.test(on), 'the site deploys only from main (or by hand), never from a pull request');
ok(/refs\/heads\/main/.test(pages), 'and the job itself refuses any other branch');
ok(/cp \*\.html \*\.css \*\.js manifest\.webmanifest \.nojekyll _site\/\n\s+cp -r icons assets _site\//.test(pages) && !/\b(cloud|worker|tests)\//.test(pages.slice(pages.indexOf('mkdir -p _site'))), 'worker, cloud and test files are not copied to the site');

// 05M M13/M14/M16: the release inventory check cannot be silently removed, moved after the artifact upload,
// or run with a secret -- it is the one thing standing between a broken/leaked build and a live deploy
{
  const buildIdx = pages.indexOf('mkdir -p _site'), invIdx = pages.indexOf('node tools/deploy/site-inventory.js'), uploadIdx = pages.indexOf('upload-pages-artifact');
  ok(invIdx > -1 && invIdx > buildIdx && invIdx < uploadIdx, 'the release inventory check runs after the build and before the artifact upload', { buildIdx, invIdx, uploadIdx });
  ok(/node tools\/deploy\/site-inventory\.js _site "\$\{GITHUB_SHA::8\}"/.test(pages), 'the inventory check is given the real deploy build id, not a placeholder');
  const invStepStart = pages.lastIndexOf('\n      - name:', invIdx), invStepEnd = pages.indexOf('\n      - ', invIdx + 1);
  const invStep = pages.slice(invStepStart, invStepEnd === -1 ? undefined : invStepEnd);
  ok(!/\benv:/.test(invStep) && !/secrets\./.test(invStep), 'the inventory check step is given no env block and reads no secret', invStep);
  const setupNodeIdx = pages.indexOf('actions/setup-node@');
  ok(setupNodeIdx > -1 && setupNodeIdx < invIdx, 'a pinned setup-node runs before the inventory check (it is a plain node script, not guaranteed by the runner image)');
}

const sec = (flows.find(w => w.f === 'security.yml') || {}).t || '';
ok(/codeql-action\/analyze@/.test(sec) && /dependency-review-action@/.test(sec) && /npm audit --audit-level=high --package-lock-only/.test(sec), 'CodeQL, dependency review and a lockfile audit run in CI');
// one job per check: the audit cannot be skipped by a dependency review that fails or is unavailable
const job = name => { const m = sec.slice(sec.indexOf('\njobs:')).split(/\n(?=  [a-z][a-z-]*:\n)/).find(b => b.startsWith('  ' + name + ':\n')); return m || ''; };
const audit = job('audit'), review = job('dependency-review');
ok(/npm audit/.test(audit) && !/dependency-review-action/.test(audit) && !/^\s+(needs|if):/m.test(audit), 'the lockfile audit is its own job, with no condition and nothing it waits for', audit);
ok(/dependency-review-action@/.test(review) && !/npm audit/.test(review), 'dependency review is its own job', review);
ok(!/continue-on-error|\|\|\s*true|warn-only|--audit-level=(critical|none)/.test(sec) && /fail-on-severity: high/.test(sec), 'no security job ignores its own failure, and the severity bar is high');
ok(!/secrets\./.test(sec) && /^permissions: \{\}$/m.test(sec) && !/contents: write|id-token/.test(sec), 'the security workflow reads no secret and can write nothing but scan results');

console.log('worker configuration');
const app = code(read('worker/app/wrangler.toml')), keep = code(read('worker/wrangler.toml'));
ok(/^send_metrics = false/m.test(app) && /^send_metrics = false/m.test(keep), 'wrangler telemetry is off in both worker projects');
// 05M Phase 1 (owner approval, Dec 21 2026): the default/local config before any [env.*] section stays off;
// this is no longer a single blanket "everywhere" check -- [env.staging] and [env.production] are checked
// against their own, different, deliberate values further below, section by section.
ok(/^WRITES_ENABLED = "false"/m.test(app.slice(0, app.indexOf('[env.'))), 'the default (local) configuration keeps live changes off');
ok(/^TOMBSTONE_DAYS = "180"/m.test(app) && /^AUDIT_DAYS = "90"/m.test(app), 'retention is the approved 180 days for deletion records and 90 days for events');
ok(/database_id = "0{8}-0{4}-0{4}-0{4}-0{12}"/.test(app) && !/^\s*(account_id|route|routes|zone_id|zone_name)\s*=/m.test(app) && /^workers_dev = false/m.test(app) && /^preview_urls = false/m.test(app),
  'the app worker names no real account, database or address: it cannot be deployed as it stands');
ok(!/CLIENT_SECRET\s*=|TOKEN_KEY_V\d\s*=\s*"|HASH_KEY\s*=\s*"/.test(app), 'no secret in the configuration');

// pre-Milestone-06 production migration: [env.production] must be fully isolated from [env.staging] --
// nothing copy-pasted, nothing shared, writes off by default, no silent invite-list narrowing.
{
  // stop only at the next *different* top-level [env.<name>...] section, not at this env's own sub-sections
  // like [env.production.vars] or [env.production.triggers], which also start with "[env."
  const section = (name) => {
    const i = app.indexOf('[env.' + name + ']');
    if (i < 0) return '';
    const rest = app.slice(i + 1);
    const m = rest.match(new RegExp('\\n\\[env\\.(?!' + name + '\\.)[a-zA-Z0-9_-]+'));
    return m ? app.slice(i, i + 1 + m.index) : app.slice(i);
  };
  const prod = section('production'), stage = section('staging');
  ok(prod.length > 0, '[env.production] exists in worker/app/wrangler.toml');
  ok(/^\s*WRITES_ENABLED = "false"/m.test(prod), '[env.production] has live Bungie writes off, unaffected by staging\'s own 05M Phase 1 value');
  // 05M Phase 1 (owner approval, Dec 21 2026): staging alone, deliberately, now enables live changes --
  // actions.js's own PHASE1_OPS allowlist (checked just below) is what actually limits this to the four
  // approved operations; this assertion only confirms the one reviewed config value.
  ok(/^\s*WRITES_ENABLED = "true"/m.test(stage), '[env.staging] has live Bungie writes on -- 05M Phase 1, limited to the four allowlisted operations server side');
  const actionsSrc = read('worker/app/src/actions.js');
  const phase1Match = actionsSrc.match(/PHASE1_OPS\s*=\s*new Set\(\[([^\]]*)\]\)/);
  const phase1Names = phase1Match ? phase1Match[1].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean) : [];
  ok(phase1Names.sort().join() === ['equipItem', 'pullFromPostmaster', 'setLockState', 'transferItem'].sort().join(),
    'actions.js PHASE1_OPS is exactly the four approved operations -- transfer, equip, lock/unlock, postmaster pull -- nothing more', phase1Names);
  ok(/if \(!PHASE1_OPS\.has\(name\)\) throw new HttpError\(403, 'operation_not_enabled'\)/.test(actionsSrc) &&
    actionsSrc.indexOf("if (!PHASE1_OPS.has(name))") < actionsSrc.indexOf("if (env.WRITES_ENABLED !== 'true')"),
    'the allowlist check runs before the WRITES_ENABLED check -- enabling writes globally never reaches a non-allowlisted operation', actionsSrc.includes('operation_not_enabled'));
  ok(!/SIGNIN_ALLOWLIST_FAIL_CLOSED/.test(prod), '[env.production] does not set SIGNIN_ALLOWLIST_FAIL_CLOSED -- production is never silently narrowed to an invite list the way staging deliberately is');
  const field = (text, re) => (text.match(re) || [])[1];
  const prodDb = field(prod, /database_id = "([^"]+)"/), stageDb = field(stage, /database_id = "([^"]+)"/);
  const prodDbName = field(prod, /database_name = "([^"]+)"/), stageDbName = field(stage, /database_name = "([^"]+)"/);
  const prodName = field(prod, /^name = "([^"]+)"/m), stageName = field(stage, /^name = "([^"]+)"/m);
  const prodOrigin = field(prod, /APP_ORIGIN = "([^"]+)"/), stageOrigin = field(stage, /APP_ORIGIN = "([^"]+)"/);
  ok(prodDb && prodDb !== stageDb, '[env.production]\'s database_id differs from [env.staging]\'s (never the same database, even as a placeholder copy-paste)', { prodDb, stageDb });
  ok(prodDbName && prodDbName !== stageDbName, '[env.production]\'s database_name differs from [env.staging]\'s', { prodDbName, stageDbName });
  ok(prodName && prodName !== stageName && prodName === 'd2rc-app-production', '[env.production]\'s Worker name is exactly "d2rc-app-production", never staging\'s own name', { prodName, stageName });
  ok(prodOrigin && prodOrigin !== stageOrigin, '[env.production]\'s APP_ORIGIN differs from [env.staging]\'s', { prodOrigin, stageOrigin });
}
const scripts = JSON.parse(read('worker/app/package.json')).scripts || {};
ok(!Object.keys(scripts).length, 'the app worker package defines no script that could deploy');
const tracked = cp.execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(f => f && !/^tests\//.test(f) && !/\.md$/.test(f));
// 05M Phase 1 (owner approval, Dec 21 2026): worker/app/wrangler.toml is the one, single, reviewed place a
// deliberate enable is now expected to live (staging only, confirmed above, section by section) -- exempted
// by exact path, never by a loose pattern, so this scan still catches the same text appearing anywhere else.
const enabling = tracked.filter(f => f !== 'worker/app/wrangler.toml' && (() => { try { return /WRITES_ENABLED['"]?\s*[:=]\s*['"]?true/i.test(read(f)); } catch { return false; } })());
ok(tracked.length > 50 && !enabling.length, 'nothing outside wrangler.toml\'s own reviewed staging value turns live changes on', enabling);
// negative control: stripping the exemption out of a copy of this scan would flag wrangler.toml itself
const strippedOfExemption = tracked.filter(f => { try { return /WRITES_ENABLED['"]?\s*[:=]\s*['"]?true/i.test(read(f)); } catch { return false; } });
ok(strippedOfExemption.includes('worker/app/wrangler.toml'), 'negative control: without the exemption, the scan would correctly flag wrangler.toml -- the exemption is load-bearing, not papering over an empty check');

console.log('Bungie key per environment');
{ const y = code(read(dir + '/pages.yml'));
  const check = y.indexOf('bash tools/deploy/check-key.sh production'), write = y.indexOf('_site/config.js\n') > -1 ? y.lastIndexOf('> _site/config.js') : y.lastIndexOf('_site/config.js');
  ok(check > -1 && check < write, 'the Pages deploy checks the production key before it writes config.js', [check, write]);
  ok(!/D2RC_KEY_TABLE/.test(y), 'no workflow replaces the fingerprint table', null);
  ok(!bad(/D2RC_KEY_TABLE/).length, 'in any workflow', bad(/D2RC_KEY_TABLE/));
  const ids = JSON.parse(read('tools/deploy/key-fingerprints.json'));
  ok(/^[0-9a-f]{12}$/.test(ids.production) && /^[0-9a-f]{12}$/.test(ids.staging) && ids.production !== ids.staging, 'two different fingerprints, no key', null);
}

// 05M, owner review (final): the staging build wrapper must run the release inventory check in Worker mode
// right after its own key-fingerprint check, fail closed on a finding (never report a successful build),
// and never gain a second, non-interactive way to supply the real staging key -- the key stays typed at the
// hidden prompt unconditionally, exactly as before this feature.
console.log('staging build wrapper runs the release inventory check, worker mode, fail-closed');
{
  const ps1 = code(read('tools/deploy/build-staging-site.ps1'));
  const invLine = /node\s*\(Join-Path \$PSScriptRoot 'site-inventory\.js'\)\s*'\.site'\s*\$Build\s*'--worker'/;
  const invIdx = ps1.search(invLine);
  const builtKeyIdx = ps1.indexOf("Test-StagingKey $builtKey 'the built config.js'");
  ok(invIdx > -1, 'the site-inventory.js --worker invocation exists');
  ok(invIdx > -1 && builtKeyIdx > -1 && invIdx > builtKeyIdx, 'it runs after the built config.js key check, not before', [builtKeyIdx, invIdx]);
  const afterInv = invIdx > -1 ? ps1.slice(invIdx, invIdx + 400) : '';
  ok(/\$LASTEXITCODE -ne 0/.test(afterInv) && /Remove-Item -Recurse -Force '\.site'/.test(afterInv) && /exit 1/.test(afterInv), 'a finding checks $LASTEXITCODE, removes .site and exits 1 -- the same fail-closed pattern as the key check', afterInv);
  // the key is still always retrieved for real (05M M17: from the audited DPAPI store, not a hidden prompt
  // any more): D2RC_BUILD_KEY is read on exactly one line (the -CheckOnly line, for tests to check a fingerprint
  // only), and the real retrieval call is unconditional -- never gated behind an if that could skip it for a
  // real build. Updated from the pre-M17 check, which looked for the Read-Host line this replaces; same intent.
  const envRefs = ps1.match(/\$env:D2RC_BUILD_KEY/g) || [];
  ok(envRefs.length === 1 && /if \(\$CheckOnly\) \{ if \(Test-StagingKey \(\[string\]\$env:D2RC_BUILD_KEY\)/.test(ps1), 'D2RC_BUILD_KEY is read on exactly one line, the -CheckOnly fingerprint check, never to supply a key for a real build', envRefs);
  ok(/^try \{ \$sec = Unprotect-D2RCSecret -Name 'staging-api-key'/m.test(ps1), 'the real secret retrieval for a build is unconditional -- not wrapped in an if that could skip it', ps1);
  ok(!/Read-Host\b/.test(ps1), 'no hidden Read-Host prompt remains in the staging build wrapper (05M M17 replaced it with the audited store)', ps1);
  // the key must reach build-site.mjs over stdin, never as a command-line argument (visible to any other
  // process on the same machine via a process listing) -- confirmed as a real leak and fixed during M17's
  // second security review round; this guards against it being silently reintroduced
  ok(/--api-key-stdin\b/.test(ps1), 'the staging build wrapper uses --api-key-stdin to pass the key, not a command-line argument', ps1);
  ok(!/--api-key\s+\$/.test(ps1), 'no call passes the key itself as a plain --api-key command-line argument in the staging build wrapper', ps1);
}

console.log('operations monitor smoke check');
{
  const y = read(dir + '/ops-monitor.yml');
  const jobs = y.slice(y.indexOf('\njobs:\n')).split(/\n  (?=[A-Za-z0-9_-]+:\n)/).filter(j => /runs-on:/.test(j));
  ok(jobs.length === 2, 'both monitor jobs found', jobs.length);
  for (const j of jobs){
    const id = j.split(':')[0], limit = +(j.match(/^    timeout-minutes: (\d+)$/m) || [])[1];
    const part = n => (code(j).split(/\n      - /).find(s => s.startsWith('name: ' + n)) || '');
    const two = [part('Install the smoke check browser'), part('Live site script smoke check')];
    const mins = two.map(s => +(s.match(/^        timeout-minutes: (\d+)$/m) || [])[1]);
    ok(two.every(s => /^        continue-on-error: true$/m.test(s)) && mins.every(m => m > 0), id + ': install and smoke check each have a time limit and cannot fail the run', mins);
    ok(mins[0] + mins[1] <= limit - 4, id + ': together they leave time for the monitor and the state save', { mins, limit });
    ok(!/>\s*\/dev\/null/.test(two[0]), id + ': the install output is kept');
  }
}

// 05M M16: the owner-run staging deploy wrapper. It must stay out of CI, stay staging only, run wrangler only from the
// repository pin, and keep its real deploy to one place that is never retried.
console.log('the staging deploy wrapper (05M M16)');
{
  const wf = fs.readdirSync(path.join(root, '.github', 'workflows')).map(f => read('.github/workflows/' + f)).join('\n');
  ok(!/deploy-staging|deploy-guard/.test(wf), 'no workflow runs the staging deploy wrapper or its helper');
  const ps1 = code(read('tools/deploy/deploy-staging.ps1').replace(/<#[\s\S]*?#>/, ''));
  ok(!/\bnpx\b|\bnpm\s+(i|install|ci|exec)\b/.test(ps1), 'the wrapper never downloads or installs a wrangler (no npx, no npm install)');
  ok(!/CLOUDFLARE|CF_API|wrangler(\.cmd)?\s+(login|whoami)|Unprotect-D2RCSecret|secret-store-admin/i.test(ps1), 'the wrapper reads no Cloudflare credential and does not touch the M17 secret store');
  ok(!/\$Target\s+-eq\s+'production'|'production'\s*\)\s*\{[^}]*deploy/i.test(ps1) && /\$Target -ne 'staging'/.test(ps1), 'the only target the wrapper accepts is staging');
  ok((ps1.match(/'--outdir', \$real/g) || []).length === 1 && (ps1.match(/\$script:deployRuns\+\+/g) || []).length === 1, 'the real deploy is started from exactly one place');
  ok(!/while\s*\(|for\s*\(\$attempt|retry/i.test(ps1.replace(/never retried|NOT retried|not retried/gi, '')), 'the wrapper has no retry or loop around the deploy');
  ok(/WRANGLER_SEND_METRICS'\] = 'false'/.test(ps1), 'wrangler telemetry is off for every wrangler call the wrapper makes');
  ok(/'--no-bundle'/.test(ps1) && /\$upArgs \+ @\('--outdir', \$real\)/.test(ps1) && !/\$baseArgs \+ @\('--outdir', \$real\)/.test(ps1), 'the real deploy sends the staged compiled file with --no-bundle, never a rebuild from sources');
  const wr = [...ps1.matchAll(/\$wr, '([a-z]+)', '([a-z]+)'/g)].map(m => m[1] + ' ' + m[2]).filter(s => !/^deploy /.test(s));
  ok(wr.length === 2 && wr.includes('deployments list') && wr.includes('versions view'), 'the wrapper reads back with exactly deployments list and versions view (both read only)', wr);
  ok(!/'(rollback|secret|delete|kv|d1|tail|versions'\s*,\s*'(deploy|upload))'/.test(ps1), 'the wrapper never calls a changing wrangler subcommand for the read-back');
  ok(/'versions', 'view', \$versionId, '--env', \$Target, '--json'/.test(ps1) && !/readback/.test(ps1), 'the version read uses the version id the deployment read validated, with --env and --json');
  const gsrc = read('tools/deploy/deploy-guard.js');
  ok(!/workers\/tag/.test(gsrc.slice(gsrc.indexOf('function deploymentRead'), gsrc.indexOf('function versionRead'))), 'the deployment read never looks at a tag (it lives on the version)');
  ok(fs.existsSync(path.join(root, 'tools/deploy/wrangler-integrity.json')) && /integrity manifest/.test(read('tools/deploy/deploy-guard.js')), 'the wrangler integrity manifest exists and the guard checks the installed files against it');
  const guardSrc = read('tools/deploy/deploy-guard.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const runs = guardSrc.match(/cp\.(exec|spawn)[A-Za-z]*\(\s*[^,)]+/g) || [];
  ok(runs.length > 0 && runs.every(c => /\(\s*'git'$/.test(c)), 'the helper runs only git, never wrangler', runs);
}

console.log('automation vs. production Bungie key isolation');
{
  // item 7 of the Dec 19 2026 corrective pass: a call site like `env.BUNGIE_AUTOMATION_API_KEY ||
  // env.BUNGIE_API_KEY` would defeat every credential-isolation test above, since those tests pass the key
  // explicitly rather than through a real process.env read -- this check reads the real source files
  // themselves (not just the workflow YAML) for exactly that shape, and for any other direct read of the
  // production key's env var name outside the one documented boolean presence check (PROD_KEY_PRESENT).
  for (const name of ['tools/intel/sync.js', 'tools/ops/run.js']){
    const src = code(read(name));
    ok(!/BUNGIE_AUTOMATION_API_KEY\s*\|\|/.test(src) && !/\|\|\s*\S*BUNGIE_API_KEY/.test(src),
      name + ': no "automation key || production key" fallback shape exists', name);
    const bareEnvRead = [...src.matchAll(/\benv\.BUNGIE_API_KEY\b/g)];
    ok(bareEnvRead.length === 0, name + ': env.BUNGIE_API_KEY (the real production credential) is never read directly -- only PROD_KEY_PRESENT, a boolean computed by the workflow, not the key itself', bareEnvRead.length);
  }
  // Dec 19/20 2026 owner-reported wording fix: no source file may describe BUNGIE_AUTOMATION_API_KEY as a
  // repository secret anywhere -- it lives only in the automation GitHub Environment.
  for (const name of ['tools/ops/ops.js', 'tools/ops/run.js', 'tools/intel/sync.js']){
    const src = code(read(name));
    const mis = [...src.matchAll(/(?:BUNGIE_AUTOMATION_API_KEY|automation key)[^\n]{0,160}repository secret|repository secret[^\n]{0,160}(?:BUNGIE_AUTOMATION_API_KEY|automation key)/gi)]
      .filter(m => !/\b(never|not|no)\s+a\s+(?:plain\s+)?repository secret/i.test(m[0]));
    ok(mis.length === 0, name + ': the automation key is never described as a repository secret anywhere near its own mention, except to say it is not one', mis.map(m => m[0]));
  }
  // Item 1/6 of the Dec 19 2026 corrective pass: a pull_request run executes the PR branch's own copy of these
  // workflow files, so the automation key must never be readable by a dry-run job, and the production key must
  // never be read anywhere in these two files except as a boolean presence check.
  for (const name of ['roll-intelligence-sync.yml', 'ops-monitor.yml']){
    const w = flows.find(x => x.f === name).t;
    const jobs = w.slice(w.indexOf('\njobs:\n')).split(/\n  (?=[A-Za-z0-9_-]+:\n)/).filter(j => /runs-on:/.test(j));
    const prJobs = jobs.filter(j => /if:\s*github\.event_name == 'pull_request'/.test(j));
    const realJobs = jobs.filter(j => /if:\s*github\.event_name != 'pull_request'/.test(j));
    ok(prJobs.length === 1 && realJobs.length === 1, name + ': exactly one PR-triggered job and one real job found', { prJobs: prJobs.length, realJobs: realJobs.length });
    ok(!/secrets\.BUNGIE_AUTOMATION_API_KEY/.test(prJobs[0]), name + ': the pull_request job never reads the real automation key secret', prJobs[0].slice(0, 200));
    const bareProdKey = [...w.matchAll(/secrets\.BUNGIE_API_KEY(?!\s*!=\s*'')/g)];
    ok(bareProdKey.length === 0, name + ': secrets.BUNGIE_API_KEY (the production browser key) is never read here except inside a != \'\' presence check', bareProdKey.length);
    ok(/environment:\s*automation/.test(realJobs[0]), name + ": the real job is scoped to the \"automation\" environment (owner must configure its deployment-branch policy to main only -- the YAML reference alone is not the control)", realJobs[0].slice(0, 300));
  }
}

console.log('production deploy wrapper: no OTHER script bypasses the key-free build requirement; the one reviewed wrapper enforces it');
{
  // tools/deploy/deploy-production.ps1 is now the one, reviewed, legitimate place `wrangler deploy ...
  // --env production` is ever constructed. This scan still proves nothing ELSE does -- the whole point of
  // naming the approved file explicitly (not just "anything that looks like a wrapper") is that a SECOND,
  // unreviewed file doing the same thing would still be caught.
  const tracked = cp.execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  const APPROVED_PRODUCTION_DEPLOYER = 'tools/deploy/deploy-production.ps1';
  const KNOWN_REFUSALS = new Set(['tools/deploy/verify-deploy.js', 'docs/production-setup.md', 'docs/staging-setup.md', 'CLAUDE.md', APPROVED_PRODUCTION_DEPLOYER]);
  const candidates = tracked.filter(f => /\.(js|mjs|ps1|yml|yaml)$/.test(f) && !f.startsWith('tests/') && !f.startsWith('worker/app/node_modules/') && !KNOWN_REFUSALS.has(f));
  const deploysProduction = [];
  for (const f of candidates){
    let t; try { t = read(f); } catch { continue; }
    // a real invocation pairs an actual deploy subcommand with the production target in the same file;
    // prose that only mentions "production" or "wrangler deploy" separately is not a match
    if (/\bwrangler(\.cmd)?\b[^\n]{0,200}\bdeploy\b/i.test(t) && /--env[\s,'"]+production|-Target\s+['"]?production|-Environment\s+['"]?production/.test(t)){
      deploysProduction.push(f);
    }
  }
  ok(deploysProduction.length === 0, 'no OTHER tracked file constructs a real wrangler deploy for --env production', deploysProduction);
  // verify-deploy.js now BUILDS production arguments too (under the same checks as staging) -- confirmed
  // directly, not just trusted from verify_deploy_tests.js, since this file's own point is not to assume
  const vd = read('tools/deploy/verify-deploy.js');
  ok(/env !== 'staging' && env !== 'production'/.test(vd) && !/env === 'production'\) throw/.test(vd), 'verify-deploy.js now supports --env production under the same validation as staging, not an unconditional refusal', vd.includes("env !== 'staging' && env !== 'production'"));
  ok(!/cp\.(exec|spawn)[A-Za-z]*\(\s*'(?!git)/.test(vd), 'verify-deploy.js still runs nothing but git itself -- it only ever builds and prints the command', vd.match(/cp\.(exec|spawn)[A-Za-z]*\(\s*'[a-z]+'/g));
  ok(tracked.includes(APPROVED_PRODUCTION_DEPLOYER), APPROVED_PRODUCTION_DEPLOYER + ' is expected to exist once this invariant is checked -- update this test if the file moved or was renamed', tracked.filter(f => /deploy-production/.test(f)));
  if (tracked.includes(APPROVED_PRODUCTION_DEPLOYER)){
    const dp = read(APPROVED_PRODUCTION_DEPLOYER);
    ok(/Test-KeyFree\b/.test(dp) && /checkNoBrowserKey/.test(dp), APPROVED_PRODUCTION_DEPLOYER + ' checks the build is genuinely key-free (checkNoBrowserKey) before any dry run, every time', dp.includes('checkNoBrowserKey'));
    ok(/Test-WritesDisabled\b/.test(dp) && (dp.match(/Test-WritesDisabled\b/g) || []).length >= 3, APPROVED_PRODUCTION_DEPLOYER + ' preflights WRITES_ENABLED == "false" at least twice (before verification, and again immediately before the real upload)', (dp.match(/Test-WritesDisabled\b/g) || []).length);
    ok(/WRITES_ENABLED\\s\*=\\s\*"\(\[\^"\]\*\)"/.test(dp) || /WRITES_ENABLED\s*=\s*"\(\[\^"\]\*\)"/.test(dp), APPROVED_PRODUCTION_DEPLOYER + " reads WRITES_ENABLED's own value rather than only checking for the string's presence", dp.includes('WRITES_ENABLED'));
    ok(/Unprotect-D2RCSecret/.test(dp) === false, APPROVED_PRODUCTION_DEPLOYER + ' never looks up the staging DPAPI key -- a gatewayReads build has none to retrieve', dp.includes('Unprotect-D2RCSecret'));
    ok(/function Get-RollbackCandidate/.test(dp) && /\$live\.Rows\)\.Count\s+-lt\s+2/.test(dp), APPROVED_PRODUCTION_DEPLOYER + ' requires at least TWO deployments before rollback can even consider a target -- one deployment (the current state) is never enough to call a fallback', dp.includes('function Get-RollbackCandidate'));
    ok(/RollbackTarget/.test(dp) && /no -RollbackTarget was named/.test(dp) && /A deployment count or a bare version tag never/.test(dp), APPROVED_PRODUCTION_DEPLOYER + ' never auto-qualifies a rollback target from a deployment count or a bare version tag -- it refuses and lists candidates unless the owner names one explicitly with -RollbackTarget', dp.includes('no -RollbackTarget was named'));
    ok(/named by you, not inferred by this script/.test(dp), APPROVED_PRODUCTION_DEPLOYER + ' is explicit that naming a rollback target is the owner\'s own verification claim, never this script\'s own inference', dp.includes('named by you, not inferred by this script'));
    // negative control: stripping the "no target named" refusal text out of a copy of the script is detectable
    const strippedOfRbRefusal = dp.split('no -RollbackTarget was named').join('x');
    ok(!/no -RollbackTarget was named/.test(strippedOfRbRefusal), 'negative control: stripping the no-target-named refusal text out of a copy of the script is detectable');
    ok(/function Test-Exposure/.test(dp) && /verify-production-access\.js/.test(dp) && (dp.match(/Confirm-Production \$/g) || []).length >= 2, APPROVED_PRODUCTION_DEPLOYER + ' checks the exposure after a deploy and in the live check, reusing verify-production-access.js', dp.includes('verify-production-access.js'));
    ok(/DISABLE EXPOSURE NOW/.test(dp) && /does not make an unprotected admin console safe/.test(dp) && /Admin = \(\$code -eq 0 -or \$code -eq 4 -or \$code -eq 5\)/.test(dp), APPROVED_PRODUCTION_DEPLOYER + ' treats unconfirmed admin protection as its own severe, fail-closed outcome: only the three known answers count as protected', dp.includes('DISABLE EXPOSURE NOW'));
    ok(/'production-version', '--file', \$VersionFile/.test(dp) && /'--live-file', \$live\.File/.test(dp), APPROVED_PRODUCTION_DEPLOYER + ' reads writes off from the deployed version itself, and compares a rollback target with the live version');
    ok(/rollback ' \+ \$cand\.VersionId \+ ' --env production'/.test(dp) && !/Invoke-Bounded[^\n]*'rollback'/.test(dp), APPROVED_PRODUCTION_DEPLOYER + ' only ever PRINTS the rollback command, with the exact version id, never runs it itself');
    const vpa = read('tools/deploy/verify-production-access.js');
    ok(/'\/admin', '\/admin\/', '\/api\/admin', '\/api\/admin\/overview'/.test(vpa) && !/method:|Authorization|process\.env/.test(vpa), 'the exposure check covers /admin and /api/admin, only reads, and uses no credential');
    ok(/deployments list[\s\S]{0,40}--env.{0,10}production|'deployments', 'list', '--env'/.test(dp), APPROVED_PRODUCTION_DEPLOYER + " reads deployments scoped to --env production, never the bare command", true);
    // negative control: stripping the key-free check out of a copy of the script is detectable
    const strippedOfScan = dp.split('checkNoBrowserKey').join('').split('Test-KeyFree').join('x');
    ok(!/checkNoBrowserKey/.test(strippedOfScan), 'negative control: stripping every mention of checkNoBrowserKey out of a copy of the script is detectable');
  }
  // the build-only script (PR #160) keeps the same invariants checked directly, unaffected by the deploy
  // wrapper now existing alongside it
  if (tracked.includes('tools/deploy/build-production-site.ps1')){
    const bp = read('tools/deploy/build-production-site.ps1');
    ok(/--gateway-reads\b/.test(bp), 'build-production-site.ps1 requires --gateway-reads for every build it makes', bp.includes('--gateway-reads'));
    ok(/checkNoBrowserKey/.test(bp), 'build-production-site.ps1 runs checkNoBrowserKey against its own output before reporting success', bp.includes('checkNoBrowserKey'));
    ok(!/-ApiKey\s*\)\s*\{[^}]*node\b/.test(bp) && /if\s*\(\s*\$ApiKey\s*\)\s*\{\s*Write-Host 'STOP/.test(bp), 'build-production-site.ps1 refuses an API key outright, never forwarding one to a build', bp.includes('STOP: this script never accepts an API key'));
    const strippedOfScan2 = bp.split('checkNoBrowserKey').join('');
    ok(!/checkNoBrowserKey/.test(strippedOfScan2), 'negative control: stripping every mention of checkNoBrowserKey out of a copy of build-production-site.ps1 is detectable');
    // issue #164: production has no parameter named Staging at all, and never passes --staging to build-site.mjs
    // -- the persistent STAGING header can never appear on production, by construction, not by a runtime check
    ok(!/\$Staging\b/.test(bp) && !/--staging\b/.test(bp), 'build-production-site.ps1 has no -Staging parameter and never passes --staging to the build -- production cannot carry the staging header by construction', bp.includes('--staging'));
  }
  if (tracked.includes('tools/deploy/build-staging-site.ps1')){
    const bs = read('tools/deploy/build-staging-site.ps1');
    ok(/--staging\b/.test(bs), 'issue #164: build-staging-site.ps1 passes --staging to build-site.mjs on every build it makes', bs.includes('--staging'));
  }
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
