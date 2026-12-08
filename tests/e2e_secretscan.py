# 05M M03-M05: node tests/secretscan_tests.js.
import os, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []
r = subprocess.run(['node', os.path.join(HERE, 'secretscan_tests.js')], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=120)
print(r.stdout[-4000:])
if r.returncode: errs.append('secretscan_tests.js failed: ' + ((r.stderr or '')[-600:] or r.stdout[-600:]))
print('errors', errs)
