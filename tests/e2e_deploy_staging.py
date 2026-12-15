# 05M M16: runs tests/deploy_staging_tests.ps1 (the staging deploy wrapper against a FAKE wrangler and synthetic fixtures;
# no real wrangler, no Cloudflare, no credential). Same pwsh / powershell fallback as e2e_secret_store.py; never silently skipped.
import os, shutil, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, 'deploy_staging_tests.ps1')
errs = []
exe = shutil.which('pwsh') or shutil.which('powershell')
if not exe:
    errs.append('neither pwsh nor powershell.exe is on PATH -- deploy_staging_tests.ps1 could not run at all')
else:
    r = subprocess.run([exe, '-NoProfile', '-NonInteractive', '-File', SCRIPT], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=900)
    print(r.stdout[-6000:])
    if r.returncode: errs.append('deploy_staging_tests.ps1 failed under %s: %s' % (exe, ((r.stderr or '')[-800:] or r.stdout[-800:])))
print('errors', errs)
