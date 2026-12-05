# The host rules test routing relies on (tools/ops/netguard.py): lookalike and mentioned hosts are not the real one.
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import host_of, on_host, is_local

errors = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)

for u in ['https://www.bungie.net/Platform/x', 'https://bungie.net/', 'http://WWW.Bungie.NET./a', 'https://www.bungie.net:443/a?b=1']:
    check(on_host(u, 'bungie.net'), 'is bungie.net: ' + u)
for u in ['https://evilbungie.net/', 'https://bungie.net.evil.example/', 'https://evil.example/?bungie.net', 'https://evil.example/bungie.net/x',
          'https://www.bungie.net@evil.example/', 'https://evil.example/#https://www.bungie.net', 'file:///home/bungie.net.png', 'data:text/plain,bungie.net', 'https://[bad', '']:
    check(not on_host(u, 'bungie.net'), 'is not bungie.net: ' + u)
check(on_host('https://raw.githubusercontent.com/a', 'bungie.net', 'githubusercontent.com'), 'any of several domains')
check(host_of('https://api.destinyitemmanager.com/loadout_share?shareId=a') == 'api.destinyitemmanager.com', 'exact host of the DIM share read')
for u in ['file:///home/claude/x.html', 'data:image/png;base64,AA', 'blob:http://127.0.0.1:5/x', 'about:blank', 'http://127.0.0.1:8123/a', 'http://localhost/a', 'http://[::1]:9/a']:
    check(is_local(u), 'stays on this machine: ' + u)
for u in ['https://www.bungie.net/', 'http://127.0.0.1.evil.example/', 'http://evil.example/?127.0.0.1', 'http://localhost.evil.example/', 'http://127.0.0.1@evil.example/', 'ftp://127.0.0.1/', 'wss://evil.example/']:
    check(not is_local(u), 'would leave this machine: ' + u)
print('errors', errors)
