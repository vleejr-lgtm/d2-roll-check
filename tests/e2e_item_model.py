# The shared weapon item model (tests/item_model_tests.js, Milestone 06) run through node, so run_all.py and CI pick it up.
import subprocess, os
r = subprocess.run(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'item_model_tests.js')], capture_output=True, text=True, encoding='utf-8', errors='replace')
print(r.stdout[-4000:])
print('errors', [] if r.returncode == 0 else [r.stderr[-1500:] or 'item model tests failed'])
