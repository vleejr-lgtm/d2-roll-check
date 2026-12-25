# App worker (05I) node suites in CI: tests/cloud/*.mjs against the real worker modules, a local D1 (workerd) and a
# fake Bungie. Needs the pinned dev dependencies: npm ci in worker/app. Fails, never skips, when they are missing.
import glob, os, re, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []
# every suite of the folder, so that a new one cannot be forgotten; these two have a test of their own
OWN = {'refresh': 'e2e_cloud_refresh.py', 'robust': 'e2e_cloud_robust.py'}
SUITES = [n for n in sorted(os.path.basename(p)[:-len('_tests.mjs')] for p in glob.glob(os.path.join(HERE, 'cloud', '*_tests.mjs'))) if n not in OWN]
if not os.path.isdir(os.path.join(HERE, '..', 'worker', 'app', 'node_modules', 'miniflare')):
    errs.append('worker/app dependencies are not installed: run npm ci in worker/app')
else:
    for name in SUITES:
        r = subprocess.run(['node', os.path.join(HERE, 'cloud', name + '_tests.mjs')], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=380)
        out = (r.stdout or '').strip().splitlines()
        print(name.ljust(10) + (out[-1] if out else '(no output)'))
        if r.returncode or not out or not re.fullmatch(r'[1-9]\d* passed, 0 failed', out[-1]):
            print('\n'.join(l for l in out if 'FAIL' in l)[-2000:])
            errs.append(name + '_tests.mjs failed (exit %s): ' % r.returncode + (r.stderr or '')[-600:])
    r = subprocess.run(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--bundle'], capture_output=True, text=True, timeout=120)
    print(r.stdout.strip())
    if r.returncode: errs.append('the worker does not bundle: ' + r.stderr[-600:])
print('errors', errs)
