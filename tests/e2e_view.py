import os
bad = ['made to fail'] if os.environ.get('GITHUB_RUN_ATTEMPT') == '1' else []
print('  FAIL made to fail' if bad else '  ok   nothing')
print('errors', bad)
