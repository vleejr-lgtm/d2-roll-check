# 05L artifact remediation: the artifact data model against the real Bungie manifest tables (tests/artifact_real_check.js).
# Needs D2RC_MANIFEST_DIR (tables downloaded by hand, never committed); without it the check says it was skipped and passes.
import subprocess, os
r = subprocess.run(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'artifact_real_check.js')], capture_output=True, text=True)
print('\n'.join(l for l in r.stdout[-4000:].splitlines() if not l.startswith('errors [')))   # the result line below is this test's own
print('errors', [] if r.returncode == 0 else [r.stderr[-1500:] or 'artifact real check failed'])
