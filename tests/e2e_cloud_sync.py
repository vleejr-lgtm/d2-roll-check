# 05M Phase 1: inventory reconciliation against a Bungie that answers late, on the built cloud site. The checks live in
# tests/repro/inventory_sync.py. Five of them belong to Phase 3 (the app server refuses the second step of a two step
# move) and are expected to fail until then. This test passes only when exactly those five fail: anything else
# failing is a regression, and one of them starting to pass means this list and the Phase 3 record need updating.
import ast, os, subprocess, sys
PHASE3 = ['P3-1 both legs of a character to character move are sent while the reads still show the start',
          'P3-2 and the item is shown on the other character',
          'P3-3 a half way answer does not send it back to the vault',
          'P3-4 Vault to equipped: the move and the equip are both sent',
          'P3-5 and it is shown equipped']
here = os.path.dirname(os.path.abspath(__file__))
r = subprocess.run([sys.executable, os.path.join(here, 'repro', 'inventory_sync.py')], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=400)
lines = [x for x in r.stdout.splitlines() if x.startswith(('  ok', '  FAIL', 'errors ')) or (x and x[0].islower() and ' ' not in x)]
print('\n'.join(x[:300] for x in lines if not x.startswith('errors ')))
last = [x for x in r.stdout.splitlines() if x.startswith('errors ')]
got = ast.literal_eval(last[-1][7:]) if last else None
if got is None: errs = ['the reproduction did not finish: ' + r.stderr[-800:]]
else:
    errs = ['unexpected failure: ' + x for x in got if x not in PHASE3]
    errs += ['Phase 3 check no longer fails, update PHASE3 and the docs: ' + x for x in PHASE3 if x not in got]
    print('known Phase 3 failures: %d of %d' % (len([x for x in PHASE3 if x in got]), len(PHASE3)))
print('errors', errs)
