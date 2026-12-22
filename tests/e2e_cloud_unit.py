# App worker (05I) node suites in CI: tests/cloud/*.mjs against the real worker modules, a local D1 (workerd) and a
# fake Bungie. Needs the pinned dev dependencies: npm ci in worker/app. Fails, never skips, when they are missing.
import os, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []
if not os.path.isdir(os.path.join(HERE, '..', 'worker', 'app', 'node_modules', 'miniflare')):
    errs.append('worker/app dependencies are not installed: run npm ci in worker/app')
else:
    for name in ['schema', 'auth', 'api', 'public', 'sync', 'client', 'adapter', 'admin', 'webauthn', 'webauthn_workerd', 'admin_script_isolation', 'restore', 'buildsite', 'timing']:      # refresh: e2e_cloud_refresh.py
        r = subprocess.run(['node', os.path.join(HERE, 'cloud', name + '_tests.mjs')], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=380)
        out = (r.stdout or '').strip().splitlines()
        print(name.ljust(10) + (out[-1] if out else '(no output)'))
        if r.returncode:
            print('\n'.join(l for l in out if 'FAIL' in l)[-2000:])
            errs.append(name + '_tests.mjs failed: ' + (r.stderr or '')[-600:])
    r = subprocess.run(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--bundle'], capture_output=True, text=True, timeout=120)
    print(r.stdout.strip())
    if r.returncode: errs.append('the worker does not bundle: ' + r.stderr[-600:])
print('errors', errs)
