# The display model for accepted inventory changes (tests/inventory_model_tests.js) run through node, so run_all.py and CI pick it up.
import subprocess, os
r = subprocess.run(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'inventory_model_tests.js')], capture_output=True, text=True, encoding='utf-8')
print(r.stdout[-6000:])
print('errors', [] if r.returncode == 0 else [r.stderr[-1500:] or 'inventory model tests failed'])
