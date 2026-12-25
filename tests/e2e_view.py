import os
bad = ['made to fail'] if True else []
print('  FAIL made to fail' if bad else '  ok   nothing')
print('errors', bad)
