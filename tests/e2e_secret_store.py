# 05M M17: powershell tests/secret_store_tests.ps1 -- synthetic credentials only, no real secret touched. Tries
# pwsh (PowerShell 7, preinstalled on GitHub's ubuntu-latest and macos-latest runners) first, then falls back to
# Windows PowerShell (powershell.exe) for a local Windows run. If neither is found, that is reported as an
# explicit failure naming the gap, never silently skipped.
import os, shutil, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, 'secret_store_tests.ps1')
errs = []
exe = shutil.which('pwsh') or shutil.which('powershell')
if not exe:
    errs.append('neither pwsh nor powershell.exe is on PATH -- secret_store_tests.ps1 could not run at all')
else:
    r = subprocess.run([exe, '-NoProfile', '-NonInteractive', '-File', SCRIPT], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=120)
    print(r.stdout[-6000:])
    if r.returncode: errs.append('secret_store_tests.ps1 failed under %s: %s' % (exe, ((r.stderr or '')[-800:] or r.stdout[-800:])))
print('errors', errs)
