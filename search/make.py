"""Cuts single parts out of the real page tests, so they can be repeated. Usage: make.py TESTS_FOLDER"""
import sys, os
T = sys.argv[1]
def rd(p): return open(os.path.join(T, p), encoding='utf-8').read().replace('\r\n', '\n')
def wr(p, s): open(os.path.join(T, p), 'w', encoding='utf-8', newline='\n').write(s); compile(s, p, 'exec')
def one(s, a, b): assert s.count(a) == 1, (s.count(a), a); return s.replace(a, b)
# the two tab checks of e2e_verify_evidence.py, from file:// as in the test and from http as a player has it
s = rd('e2e_verify_evidence.py')
a, b = s.index("        print('V1 Autumn Wind"), s.index("        # another tab made the last read"); c = s.index("        # a change that makes no card"); d = s.rindex("        await b.close()")
s = s[:a] + s[b:c] + s[d:]
wr('part_v5_file.py', s)
h = one(s, "location.protocol === 'file:'", "location.protocol === 'http:'").replace("_paths.file_uri('", "(BASE + '")
wr('part_v5_http.py', one(h, "async def main():\n", "import localserver\nSRV, BASE = localserver.start()\nasync def main():\n"))
# control: the other tab in a storage of its own. The two checks must fail, and say so
wr('part_v5_apart.py', one(s, "two = await ctx.new_page()", "c2 = await b.new_context(); await c2.route('**/*bungie.net/**', route); await c2.add_init_script(\"localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','c'); localStorage.setItem('auth', JSON.stringify({token:'t',exp:Date.now()+3600e3,bnetId:'1'})); localStorage.setItem('acctOwner','1:1');\"); two = await c2.new_page()"))
# the account switch check, WebKit only (with everything of its pass before it, as in the test)
s = rd('e2e_write_retry.py'); wr('part_switch.py', one(s, "ENGINES = ('webkit', 'firefox')", "ENGINES = ('webkit',)"))
# the privacy check of e2e_cloud_sync.py
s = rd('repro/inventory_sync.py'); a = s.index("    for f in (equip_verified_but_not_shown"); b = s.index("        print(f.__name__)", a)
s = s[:a] + "    for f in (return_refused_while_item_read_is_late,):\n" + s[b:]
x = "        check(not [x for x in words if x in t['text']]"; s = one(s, x, "        import re as _re; print('  numbers stored: %d, of them with 9111 in it: %d; length %d' % (len(_re.findall(r'\\d+', t['text'])), len([n for n in _re.findall(r'\\d+', t['text']) if '9111' in n]), len(t['text'])))\n" + x)
s = one(s, "print('errors', errs)", "print('errors', [e for e in errs if not e.startswith('P3-')])   # the five known ones belong to the whole test")
wr('repro/part_privacy.py', s)
