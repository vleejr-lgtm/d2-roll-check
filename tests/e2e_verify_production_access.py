# Pre-Milestone-06 production migration: node tests/verify_production_access_tests.js (a fake fetch, no
# real network, nothing deployed).
import os, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []
r = subprocess.run(['node', os.path.join(HERE, 'verify_production_access_tests.js')], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=60)
print(r.stdout[-3000:])
if r.returncode: errs.append('verify_production_access_tests.js failed: ' + ((r.stderr or '')[-600:] or r.stdout[-600:]))
print('errors', errs)
