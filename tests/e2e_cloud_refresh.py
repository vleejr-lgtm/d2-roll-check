# App worker (05I) token refresh suite on its own (it waits on real timers, so it gets its own time limit):
# tests/cloud/refresh_tests.mjs. Needs npm ci in worker/app. Fails, never skips, when that is missing.
import os, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []
if not os.path.isdir(os.path.join(HERE, '..', 'worker', 'app', 'node_modules', 'miniflare')):
    errs.append('worker/app dependencies are not installed: run npm ci in worker/app')
else:
    r = subprocess.run(['node', os.path.join(HERE, 'cloud', 'refresh_tests.mjs')], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=400)
    out = (r.stdout or '').strip().splitlines()
    print('refresh   ' + (out[-1] if out else '(no output)'))
    if r.returncode:
        print('\n'.join(l for l in out if 'FAIL' in l)[-2000:])
        errs.append('refresh_tests.mjs failed: ' + (r.stderr or '')[-600:])
print('errors', errs)
