"""By hand: before / after screenshots of the shared item panel with synthetic data (Festival Flight, Exodus Down Hood), desktop and
mobile. 'before' uses theme.css from git HEAD~ at the time of the 05J acceptance round (saved as tests/out/_theme_before.css);
'after' uses the working copy. Output: docs/screenshots/05j/item_panel_<before|after>_<kind>_<width>.png. Synthetic only."""
import os, sys, shutil
from playwright.sync_api import sync_playwright
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')); OUT = os.path.join(ROOT, 'docs', 'screenshots', '05j'); os.makedirs(OUT, exist_ok=True)
STATS = ['Impact', 'Range', 'Stability', 'Handling', 'Reload Speed', 'Aim Assistance', 'Airborne Effectiveness', 'Zoom', 'Recoil Direction', 'Ammo Generation', 'Magazine', 'Rounds Per Minute']
stats = ''.join('<div class="rp-stat"><span>%s</span><i><em style="width:%d%%"></em></i><b>%d</b></div>' % (s, 30 + 5 * k, 30 + 5 * k) for k, s in enumerate(STATS))
perks = ('<div class="rp-cols"><div class="rp-col"><div class="rp-cur"><span><b>Corkscrew Rifling</b><small>Enhanced Barrel</small></span></div><div class="rp-alts"></div>'
         '<div class="rp-st bad">Not sent: This copy is in the vault. Perk changes are only sent for a copy on a character: use Pull to character first, then try again.</div></div></div>')
armor = '<div class="wv-sum"><span class="vbadge v-keep sm">KEEP</span><div class="wv-l"><span>Armor</span>Warlock · Helmet · Tier 5 · Powerhouse · Exodus Down</div><div class="wv-l"><span>Protection</span>Locked, Used in a saved loadout</div></div>'
more = ''.join('<p>Evaluation line %d.</p>' % k for k in range(14))
head = '<div class="rp-head"><div><b>Festival Flight</b><span>Legendary Pulse Rifle</span></div></div>'
def page(kind, after):
    body = '<div class="rp-stats">' + stats + '</div>' + perks + armor + more
    if kind == 'cpop':
        inner = '<button type="button" class="rp-x" data-cpclose>x</button><h4>Exodus Down Hood</h4><div class="cmeta">Warlock Helmet · Legendary · Tier 5 · Power 2010</div><div class="rp">' + head + body + '</div>'
        pop = '<div class="cpop" id="p" style="left:12px;top:12px;width:330px">' + inner + '</div>'
    else:
        pop = '<div class="rollpop" id="p" style="left:12px;top:12px"><button type="button" class="rp-x" data-rpclose>x</button><div class="rp">' + head + body + '</div></div>'
    css = '../../theme.css' if after else '_theme_before.css'
    tail = '<script src="../../core.js"></script><script>watchItemPanel(document.getElementById("p"))</script>' if after else ''
    return '<link rel="stylesheet" href="%s"><style>:root .cpop,:root .rollpop{position:fixed;background:#12161c;border:1px solid #333;font-size:12.5px;color:#ecf0f3}body{--pinw:0px;margin:0;background:#0a0b0d}</style><body>%s%s</body>' % (css, pop, tail)
with sync_playwright() as pw:
    b = pw.chromium.launch()
    for after in (False, True):
        for kind in ('rollpop', 'cpop'):
            for w, h in ((1648, 928), (390, 844)):
                c = b.new_context(viewport={'width': w, 'height': h}); p = c.new_page(); f = os.path.join(ROOT, 'tests', 'out', '_shot.html')
                open(f, 'w', encoding='utf-8').write(page(kind, after)); p.goto('file:///' + f.replace(os.sep, '/')); p.wait_for_timeout(400)
                p.screenshot(path=os.path.join(OUT, 'item_panel_%s_%s_%d.png' % ('after' if after else 'before', kind, w))); c.close()
    b.close()
print('ok')
