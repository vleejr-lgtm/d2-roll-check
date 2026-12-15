# 05M M16: node tests/deploy_guard_tests.js.
import os, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []
r = subprocess.run(['node', os.path.join(HERE, 'deploy_guard_tests.js')], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=120)
print(r.stdout[-4000:])
if r.returncode: errs.append('deploy_guard_tests.js failed: ' + ((r.stderr or '')[-600:] or r.stdout[-600:]))
print('errors', errs)
