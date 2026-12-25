import os
bad = ['made to fail'] if os.environ.get('GITHUB_EVENT_NAME') == 'pull_request' else []
print('  FAIL made to fail' if bad else '  ok   nothing')
print('errors', bad)
