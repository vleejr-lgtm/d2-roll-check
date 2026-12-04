# Bungie API key per environment: the production check (bash, used by pages.yml) and the staging build wrapper
# (PowerShell) must each accept only their own key and fail closed on the other, an unknown or a missing one.
# Synthetic keys and a test table; no real key and no network.
import os, shutil, subprocess, sys, tempfile
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:300]))
    if not c: errs.append(m)
KEYS = {'production': 'synthetic-production-key', 'staging': 'synthetic-staging-key'}
# the first 12 hex of the SHA-256 of the two synthetic words above, worked out once (this test only runs the check scripts)
MARKS = {'production': '2b49f8b77deb', 'staging': '8aea398e7a95'}
tmp = tempfile.mkdtemp()
table = os.path.join(tmp, 'table.json')
with open(table, 'w', newline='\n') as f:
    f.write('{\n' + ',\n'.join('  "%s": "%s"' % (e, v) for e, v in MARKS.items()) + '\n}\n')
CASES = lambda env, other: [('its own key', KEYS[env], True), ('the %s key' % other, KEYS[other], False),
                            ('an unknown key', 'synthetic-unknown-key', False), ('no key', '', False)]
bash = shutil.which('bash')
if os.name == 'nt':
    git = shutil.which('git')
    guess = os.path.join(os.path.dirname(os.path.dirname(git)), 'bin', 'bash.exe') if git else ''
    bash = guess if os.path.exists(guess) else bash
shell = shutil.which('pwsh') or shutil.which('powershell')
check(bool(bash), 'bash is available'); check(bool(shell), 'PowerShell is available')

def run(cmd, extra):
    env = dict(os.environ); env.pop('BUNGIE_API_KEY', None); env.pop('D2RC_BUILD_KEY', None); env.update(extra)
    r = subprocess.run(cmd, cwd=REPO, env=env, capture_output=True, text=True, timeout=90)
    return r.returncode, r.stdout + r.stderr

for env, other in (('production', 'staging'), ('staging', 'production')):
    print('bash check, ' + env)
    for name, key, good in CASES(env, other):
        code, out = run([bash, 'tools/deploy/check-key.sh', env], {'BUNGIE_API_KEY': key, 'D2RC_KEY_TABLE': table.replace('\\', '/')})
        check((code == 0) == good, '%s: %s' % (name, 'accepted' if good else 'refused'), (code, out))
        check(not key or key not in out, 'the key is never printed', out)
print('bash check, misuse')
code, out = run([bash, 'tools/deploy/check-key.sh'], {'BUNGIE_API_KEY': KEYS['staging']})
check(code != 0, 'no environment named: refused', out)
code, out = run([bash, 'tools/deploy/check-key.sh', 'production'], {'BUNGIE_API_KEY': KEYS['production']})
check(code != 0, 'with the real table a synthetic key is refused', out)

print('PowerShell staging wrapper')
base = [shell, '-NoProfile', '-NonInteractive'] + (['-ExecutionPolicy', 'Bypass'] if os.name == 'nt' else []) + ['-File', os.path.join('tools', 'deploy', 'build-staging-site.ps1'), '-CheckOnly', '-Table', table]
for name, key, good in CASES('staging', 'production'):
    code, out = run(base, {'D2RC_BUILD_KEY': key})
    check((code == 0) == good, '%s: %s' % (name, 'accepted' if good else 'refused'), (code, out))
    check(not key or key not in out, 'the key is never printed', out)
print('Pages deploy: the local plug copy switch (05K), the lines of pages.yml themselves')
yml = open(os.path.join(REPO, '.github', 'workflows', 'pages.yml'), encoding='utf-8').read().splitlines()
start = next(i for i, l in enumerate(yml) if l.strip() == '# local-defs switch')
end = next(i for i in range(start, len(yml)) if '> _site/config.js' in yml[i])
check('D2RC_LOCAL_DEFS: ${{ vars.D2RC_LOCAL_DEFS }}' in '\n'.join(yml[:start]), 'the repository variable reaches the step through env')
check(not any('${{' in l for l in yml[start:end + 1]), 'nothing is interpolated into the script')
cfg = os.path.join(tmp, 'config.js').replace('\\', '/')
script = 'set -euo pipefail\n' + '\n'.join(l.strip() for l in yml[start:end + 1]).replace('_site/config.js', "'%s'" % cfg)
plain = 'window.D2RC_CONFIG = { apiKey: "k", clientId: "12" };\n'
for value, off in ((None, False), ('', False), ('on', False), ('anything', False), ('$(echo off)', False), ('off', True)):
    extra = {'BUNGIE_API_KEY': 'k', 'BUNGIE_CLIENT_ID': '12'}
    if value is not None: extra['D2RC_LOCAL_DEFS'] = value
    code, out = run([bash, '-c', script], extra)
    got = open(cfg, encoding='utf-8').read() if code == 0 else out
    check(code == 0 and got == (plain.replace(' };', ', localDefs: false };') if off else plain), 'D2RC_LOCAL_DEFS=%r writes %s' % (value, 'off' if off else 'the normal config'), got)
shutil.rmtree(tmp, ignore_errors=True)
print('errors', errs)
