# Pre-Milestone-06 production migration: runs tests/build_production_tests.ps1 (the production build guard,
# build-only, against this repository's own worker/app; no Cloudflare credential, no wrangler call). Same
# pwsh / powershell fallback as e2e_deploy_staging.py; never silently skipped.
import os, shutil, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, 'build_production_tests.ps1')
errs = []
exe = shutil.which('pwsh') or shutil.which('powershell')
if not exe:
    errs.append('neither pwsh nor powershell.exe is on PATH -- build_production_tests.ps1 could not run at all')
else:
    r = subprocess.run([exe, '-NoProfile', '-NonInteractive', '-File', SCRIPT], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=300)
    print(r.stdout[-6000:])
    if r.returncode: errs.append('build_production_tests.ps1 failed under %s: %s' % (exe, ((r.stderr or '')[-800:] or r.stdout[-800:])))
print('errors', errs)
