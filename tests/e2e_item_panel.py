"""05J owner staging findings (images 03 to 06): shared item panel. A perk result never overlaps its perk, stats use two columns
(shorter panel), the Characters card keeps its name at the top while scrolling and does not repeat the roll card's title row,
and armor classification / protection is printed once (the roll card carries it). Synthetic markup on the real theme.css, no network."""
import os, re
from playwright.sync_api import sync_playwright
ROOT = os.environ.get('D2_ROOT', '/home/claude/godroll-checker')
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)

# source level: the Characters popover treats armor like weapons (the roll card has the one evaluation section)
src = open(ROOT + '/character.html', encoding='utf-8').read()
check(re.search(r"const rollShown = i => .*WEAP_B\.has\(i\.defB \|\| i\.b\) \|\| ARMOR_B\.has\(i\.defB \|\| i\.b\)", src) is not None, 'rollShown covers armor buckets, so verdOnce prints no second classification block')
check("$('cPop').scrollTop = 0" in src, 'a roll card that finishes loading starts at the top of the panel')

STATS = ''.join('<div class="rp-stat"><span>Stat %d</span><i><em style="width:50%%"></em></i><b>%d</b></div>' % (k, 40 + k) for k in range(11))
PERK = ('<div class="rp-cols"><div class="rp-col"><div class="rp-cur"><span><b>Corkscrew Rifling</b><small>Enhanced Barrel</small></span></div>'
        '<div class="rp-alts"></div><div class="rp-st">Not sent: This copy is in the vault. Perk changes are only sent for a copy on a character: use Pull to character first, then try again.</div></div></div>')
def page(kind):
    head = '<div class="rp-head"><div><b>Giver\'s Blessing</b><span>Legendary Auto Rifle</span></div></div>'
    body = head + '<div class="rp-stats">' + STATS + '</div>' + PERK + ''.join('<p>filler line %d of a long evaluation section</p>' % k for k in range(30))
    if kind == 'cpop':
        return '<div class="cpop" id="p" style="left:20px;top:20px;width:330px;max-height:420px"><button type="button" class="rp-x" data-cpclose>x</button><h4>Giver\'s Blessing</h4><div class="cmeta">Auto Rifle</div>' + body + '</div>'
    return '<div class="rollpop" id="p" style="left:20px;top:20px"><button type="button" class="rp-x">x</button>' + body + '</div>'

with sync_playwright() as pw:
    b = pw.chromium.launch()
    for kind in ('cpop', 'rollpop'):
        for w in (1280, 390):
            c = b.new_context(viewport={'width': w, 'height': 800}); p = c.new_page()
            tmp = os.path.join(ROOT, 'tests', 'out', '_item_panel.html'); os.makedirs(os.path.dirname(tmp), exist_ok=True)
            open(tmp, 'w', encoding='utf-8').write('<link rel="stylesheet" href="../../theme.css"><style>:root .cpop{position:fixed;overflow:auto;background:#12161c;padding:14px}</style><body>' + page(kind) + '</body>')
            p.goto('file://' + (tmp if tmp.startswith('/') else '/' + tmp.replace(chr(92), '/'))); p.wait_for_timeout(400)
            R = p.evaluate("""() => { const q = s => document.querySelector(s), r = e => e.getBoundingClientRect();
              const cur = r(q('.rp-cur')), st = r(q('.rp-st')), stats = q('.rp-stats'), rows = [...document.querySelectorAll('.rp-stat')].map(e => Math.round(r(e).top));
              return { under: st.top >= cur.bottom - 1, stFull: Math.abs(r(q('.rp-col')).width - st.width) < 2, cols: getComputedStyle(stats).gridTemplateColumns.split(' ').length, distinctRows: new Set(rows).size,
                headShown: getComputedStyle(q('.rp-head')).display !== 'none', scrollX: document.documentElement.scrollWidth - innerWidth } }""")
            t = '%s %dpx' % (kind, w)
            check(R['under'] and R['stFull'], 'a perk result sits on its own line under the perk, never over it (%s)' % t)
            if w >= 641: check(R['cols'] == 2 and R['distinctRows'] <= 6, 'stats are in two columns: %d rows for 11 stats (%s)' % (R['distinctRows'], t))
            else: check(R['cols'] == 1, 'phones keep one stats column (%s)' % t)
            if kind == 'cpop':
                check(not R['headShown'], 'the roll card title row (a second copy of the name) is hidden in the Characters card (%s)' % t)
                p.evaluate("() => { document.getElementById('p').scrollTop = 600; }"); p.wait_for_timeout(100)
                H = p.evaluate("() => { const p = document.getElementById('p').getBoundingClientRect(), h = document.querySelector('.cpop h4').getBoundingClientRect(); return { top: h.top - p.top, vis: h.bottom > p.top && h.top < p.bottom, scrolled: document.getElementById('p').scrollTop } }")
                check(H['scrolled'] > 100 and H['vis'] and H['top'] < 30, 'after scrolling, the name stays at the top of the card (%s: %.0f px from the top)' % (t, H['top']))
            check(R['scrollX'] <= 0, 'no horizontal scroll (%s)' % t)
            c.close()
    b.close()
print('errors', errors)
