# The deployment lock in the real production wrapper, against a FAKE wrangler and throwaway repositories (no Cloudflare, no credential).
# Same pwsh / powershell fallback as e2e_deploy_staging.py; never silently skipped.
import os, shutil, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, 'deploy_lock_tests.ps1')
errs = []
exe = shutil.which('pwsh') or shutil.which('powershell')
if not exe:
    errs.append('neither pwsh nor powershell.exe is on PATH -- deploy_lock_tests.ps1 could not run at all')
else:
    r = subprocess.run([exe, '-NoProfile', '-NonInteractive', '-File', SCRIPT, '-Only', 'production'], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=400)
    print(r.stdout[-6000:])
    if r.returncode: errs.append('deploy_lock_tests.ps1 failed under %s: %s' % (exe, ((r.stderr or '')[-800:] or r.stdout[-800:])))
print('errors', errs)
