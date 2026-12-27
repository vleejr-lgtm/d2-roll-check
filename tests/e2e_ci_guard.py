# CI and configuration guard (05I): node tests/ci_guard_tests.js, and the Ubuntu package download (tests/ubuntu_packages_tests.py).
import os, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__))
errs = []
r = subprocess.run(['node', os.path.join(HERE, 'ci_guard_tests.js')], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=240)
print('\n'.join(l for l in r.stdout.splitlines() if l.startswith('  FAIL')))   # first, by name: the end alone may not hold them
print(r.stdout[-3000:])
if r.returncode: errs.append('ci_guard_tests.js failed: ' + ((r.stderr or '')[-600:] or r.stdout[-600:]))
r = subprocess.run([sys.executable, os.path.join(HERE, 'ubuntu_packages_tests.py')], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=240, env=dict(os.environ, PYTHONUTF8='1'))
print('\n'.join(l for l in r.stdout.splitlines() if l.startswith('  FAIL')) + '\n' + '\n'.join(r.stdout.splitlines()[-1:]))
if r.returncode or ', 0 failed' not in r.stdout: errs.append('ubuntu_packages_tests.py failed: ' + ((r.stderr or '')[-600:] or r.stdout[-600:]))
print('errors', errs)
