# Native Loadout Manager model, store and protection unit tests (tests/loadout_tests.js) run through node, so run_all.py and CI pick them up.
import subprocess, os
r = subprocess.run(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'loadout_tests.js')], capture_output=True, text=True)
print(r.stdout[-4000:])
print('errors', [] if r.returncode == 0 else [r.stderr[-1500:] or 'loadout tests failed'])
