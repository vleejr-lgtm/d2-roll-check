"""05J owner acceptance round: the shared item panel (roll card #rollPop and Characters card #cPop), measured as rendered.
Real code on both surfaces (vault.html card, character.html card) plus a synthetic panel with the long stat labels from the owner's
findings (Ammo Generation, Airborne Effectiveness) and the Festival Flight / Exodus Down Hood style content. Geometry only, no network,
no live write. Checks per viewport (1648x928, 1280x720, 390x844): the panel is inside the window; the header (name, kind, close) is
visible and does not overlap the content; the only scroll region is .ip-scroll and it scrolls; stat labels never break mid word;
stat columns follow the panel width; a perk result sits under its perk; armor protection and loadout use are printed once.
Screenshots (synthetic only) go to tests/out/item_panel_<surface>_<w>.png."""
import os, re, sys, json, asyncio
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright
ROOT = os.environ.get('D2_ROOT', '/home/claude/godroll-checker')
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
ARM = '3100000000'; INV = '3104000000'
VIEWS = [(1648, 928), (1280, 720), (390, 844)]

# source level
src = open(ROOT + '/character.html', encoding='utf-8').read()
check(re.search(r"const rollShown = i => .*ARMOR_B\.has", src) is not None, 'Characters: armor uses the roll card evaluation section (rollShown), so no second classification block')
core = open(ROOT + '/core.js', encoding='utf-8').read(); css = open(ROOT + '/theme.css', encoding='utf-8').read()
check('function itemPanelFrame' in core and 'overflow-wrap:anywhere' not in css.split('item panel frame v2')[1].split('@media (max-width:640px){ :root .rollpop')[0], 'one frame helper; the new panel rules never use overflow-wrap:anywhere (the cause of mid word breaks)')

MEASURE = """() => {
  const q = s => document.querySelector(s), r = e => e.getBoundingClientRect(), vw = innerWidth, vh = innerHeight;
  const pop = q('#rollPop:not(.hidden)') || q('#cPop:not(.hidden)'); if (!pop) return { none: true };
  const top = pop.querySelector(':scope > .ip-top'), sc = pop.querySelector(':scope > .ip-scroll'), x = pop.querySelector('.ip-top .rp-x');
  const P = r(pop), T = top && r(top), S = sc && r(sc), X = x && r(x);
  // name / title text rect inside the header
  const nm = top && (top.querySelector('h4, .rp-head b')); const N = nm && r(nm);
  // stat labels: a word split over two lines has more than one rect at different tops
  let split = [];
  pop.querySelectorAll('.rp-stat span').forEach(sp => { const w = sp.textContent.trim().split(/\\s+/); const tn = sp.firstChild; if (!tn || tn.nodeType !== 3) return; let pos = 0; const t = tn.textContent;
    for (const word of w){ const i = t.indexOf(word, pos); if (i < 0) continue; pos = i + word.length; const rg = document.createRange(); rg.setStart(tn, i); rg.setEnd(tn, i + word.length); const tops = new Set([...rg.getClientRects()].map(z => Math.round(z.top))); if (tops.size > 1) split.push(word); } });
  const st = pop.querySelector('.rp-stats'), cols = st ? getComputedStyle(st).gridTemplateColumns.split(' ').length : 0;
  const stat = pop.querySelector('.rp-stat'), rowW = stat ? r(stat).width : 0;
  const cur = pop.querySelector('.rp-cur'), res = pop.querySelector('.rp-col > .rp-st');
  const over = [...pop.querySelectorAll('.ip-scroll *')].filter(e => { const b = r(e); return b.width > 0 && b.right > S.right + 1 && getComputedStyle(e).position !== 'fixed'; }).length;
  return { P: [P.left, P.top, P.right, P.bottom], T: T && [T.left, T.top, T.right, T.bottom], S: S && [S.left, S.top, S.right, S.bottom], X: X && [X.left, X.top, X.right, X.bottom], N: N && [N.left, N.top, N.right, N.bottom],
    vw, vh, split, cols, scrollable: sc && sc.scrollHeight > sc.clientHeight, popScroll: pop.scrollHeight - pop.clientHeight, docX: document.documentElement.scrollWidth - vw,
    resUnder: cur && res ? r(res).top >= r(cur).bottom - 1 : null, over, scW: S && S.right - S.left, statLabels: [...pop.querySelectorAll('.rp-stat span')].map(e => e.textContent),
    text: pop.innerText };
}"""

def judge(m, tag, w):
    check(not m.get('none'), 'a panel is open (%s)' % tag)
    if m.get('none'): return
    P, T, S, X, N = m['P'], m['T'], m['S'], m['X'], m['N']
    check(P[0] >= -0.5 and P[1] >= -0.5 and P[2] <= m['vw'] + 0.5 and P[3] <= m['vh'] + 0.5, 'inside the window: %s (%s)' % ([round(v) for v in P], tag))
    check(T is not None and S is not None and T[3] <= S[1] + 1 and T[1] >= P[1] - 0.5, 'the header sits above the scroll region and inside the panel (%s)' % tag)
    check(X is not None and X[0] >= T[0] and X[2] <= T[2] + 0.5 and X[1] >= T[1] - 0.5 and X[3] <= T[3] + 0.5, 'the close control is inside the header (%s)' % tag)
    if N: check(N[2] <= X[0] + 1 or N[3] <= X[1] + 1 or N[1] >= X[3] - 1, 'the item name does not run under the close control (%s)' % tag)
    check(m['popScroll'] <= 1, 'the panel itself does not scroll, only .ip-scroll (%s)' % tag)
    check(not m['split'], 'no stat label breaks mid word (%s)%s' % (tag, ' ' + str(m['split']) if m['split'] else ''))
    if m['cols']:
        check((m['cols'] == 2) == (m['scW'] >= 460 + 28 - 0.5 or m['scW'] - 28 >= 460), 'stat columns follow the width: %d column(s) at %.0f px (%s)' % (m['cols'], m['scW'], tag))
    check(m['docX'] <= 0, 'no horizontal page scroll (%s)' % tag)
    if m['resUnder'] is not None: check(m['resUnder'], 'a perk result sits under its perk (%s)' % tag)

SYN_STATS = ['Impact', 'Range', 'Stability', 'Handling', 'Reload Speed', 'Aim Assistance', 'Airborne Effectiveness', 'Zoom', 'Recoil Direction', 'Ammo Generation', 'Magazine', 'Rounds Per Minute']
def synthetic(n_extra=0):
    stats = ''.join('<div class="rp-stat"><span>%s</span><i><em style="width:%d%%"></em></i><b>%d</b></div>' % (s, 30 + 5 * k, 30 + 5 * k) for k, s in enumerate(SYN_STATS))
    perks = ('<div class="rp-cols"><div class="rp-col"><div class="rp-cur"><img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><span><b>Corkscrew Rifling</b><small>Enhanced Barrel</small></span></div><div class="rp-alts"></div>'
             '<div class="rp-st bad">Not sent: This copy is in the vault. Perk changes are only sent for a copy on a character: use Pull to character first, then try again.</div></div></div>')
    more = ''.join('<p>Evaluation line %d. Festival Flight is an Aegis tier S weapon for this activity.</p>' % k for k in range(n_extra))
    return stats, perks, more

async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        # ---- real surfaces: Vault roll card and Characters card ----
        for (w, h) in VIEWS:
            ctx = await b.new_context(viewport={'width': w, 'height': h}); await ctx.route('**/*', make_route(STATE))
            pg = await ctx.new_page()
            await pg.goto(BASE + 'loadouts.html')
            await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}));")
            await pg.goto(BASE + 'vault.html'); await pg.reload()
            await pg.wait_for_selector('#vList [data-roll="%s"]' % INV, timeout=30000, state='attached'); await pg.wait_for_timeout(400)
            await pg.evaluate("s => document.querySelector(s).scrollIntoView({block:'center'})", '#vList [data-roll="%s"]' % INV)
            await pg.evaluate("s => document.querySelector(s).click()", '#vList [data-roll="%s"]' % INV)
            await pg.wait_for_selector('#rollPop:not(.hidden) .ip-scroll [data-rollbox]', timeout=20000); await pg.wait_for_timeout(500)
            m = await pg.evaluate(MEASURE); judge(m, 'Vault card %dpx' % w, w)
            check(await pg.evaluate("document.querySelectorAll('#rollPop .rp-head').length") == 1, 'the roll card has one title row (Vault %dpx)' % w)
            await pg.screenshot(path=ROOT + '/tests/out/item_panel_vault_%d.png' % w)
            await ctx.close()
            ctx = await b.new_context(viewport={'width': w, 'height': h}); await ctx.route('**/*', make_route(STATE))
            pg = await ctx.new_page(); await pg.goto(BASE + 'loadouts.html')
            await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}));")
            await pg.goto(BASE + 'character.html'); await pg.reload()
            await pg.wait_for_selector('.ctile[data-item]', timeout=30000); await pg.wait_for_timeout(500)
            sel = '.ctile[data-item="%s"]' % INV
            if await pg.locator(sel).count() == 0: sel = '.ctile[data-item]'
            await pg.evaluate("s => { const e = document.querySelector(s); e.scrollIntoView({block:'center'}); e.click(); }", sel)
            await pg.wait_for_selector('#cPop:not(.hidden) .ip-scroll .rp', timeout=20000); await pg.wait_for_timeout(600)
            m = await pg.evaluate(MEASURE); judge(m, 'Characters card %dpx' % w, w)
            t = m['text']
            check(len(re.findall(r'(?i)saved loadout', t)) <= 2, 'armor loadout use is not repeated (Characters %dpx: %d mentions)' % (w, len(re.findall(r'(?i)saved loadout', t))))
            check(await pg.evaluate("document.querySelectorAll('#cPop .wv-sum').length") <= 1, 'one evaluation section in the Characters card (%dpx)' % w)
            # scroll: the header stays put while the content scrolls
            if m['scrollable']:
                before = await pg.evaluate("document.querySelector('#cPop .ip-top').getBoundingClientRect().top")
                await pg.evaluate("document.querySelector('#cPop .ip-scroll').scrollTop = 400")
                after = await pg.evaluate("document.querySelector('#cPop .ip-top').getBoundingClientRect().top")
                check(abs(before - after) < 1, 'the header does not move when the content scrolls (Characters %dpx)' % w)
            await pg.screenshot(path=ROOT + '/tests/out/item_panel_characters_%d.png' % w)
            await ctx.close()
        # ---- synthetic panel: long labels, long content, both surfaces, every viewport ----
        for kind in ('rollpop', 'cpop'):
            for (w, h) in VIEWS:
                ctx = await b.new_context(viewport={'width': w, 'height': h}); pg = await ctx.new_page()
                stats, perks, more = synthetic(40)
                head = '<div class="rp-head"><div><b>Festival Flight</b><span>Legendary Pulse Rifle</span></div></div>'
                body = '<div class="rp-stats">' + stats + '</div>' + perks + more
                if kind == 'cpop':
                    html = '<div class="cpop" id="cPop" style="left:12px;top:12px"><button type="button" class="rp-x" data-cpclose>x</button><h4>Exodus Down Hood</h4><div class="cmeta">Warlock Helmet · Legendary · Tier 5 · Power 2010</div><div class="rp" data-rollbox="x">' + head + body + '</div></div>'
                else:
                    html = '<div class="rollpop" id="rollPop" style="left:12px;top:12px"><button type="button" class="rp-x" data-rpclose>x</button><div class="rp" data-rollbox="x">' + head + body + '</div></div>'
                tmp = os.path.join(ROOT, 'tests', 'out', '_item_panel_syn.html'); os.makedirs(os.path.dirname(tmp), exist_ok=True)
                open(tmp, 'w', encoding='utf-8').write('<link rel="stylesheet" href="../../theme.css"><style>:root .cpop,:root .rollpop{position:fixed;background:#12161c;border:1px solid #333;font-size:12.5px;color:#ecf0f3}body{--pinw:0px;margin:0;background:#0a0b0d}</style><body>' + html + '<script src="../../core.js"></script><script>watchItemPanel(document.querySelector(".cpop,.rollpop"))</script></body>')
                await pg.goto('file://' + (tmp if tmp.startswith('/') else '/' + tmp.replace(chr(92), '/'))); await pg.wait_for_timeout(500)
                m = await pg.evaluate(MEASURE); judge(m, 'synthetic %s %dpx' % (kind, w), w)
                check(m['scrollable'], 'long content scrolls inside the panel (synthetic %s %dpx)' % (kind, w))
                check('Airborne Effectiveness' in m['statLabels'] and 'Ammo Generation' in m['statLabels'], 'the long labels are present and whole (synthetic %s %dpx)' % (kind, w))
                await pg.screenshot(path=ROOT + '/tests/out/item_panel_synthetic_%s_%d.png' % (kind, w))
                await ctx.close()
        # ---- armor summary: loadout use, protection and cleanup printed once ----
        pg = await (await b.new_context()).new_page()
        await pg.goto(BASE + 'armor.html'); await pg.wait_for_timeout(300)
        t = await pg.evaluate("""() => { const r = { rated: true, v: 'trash', why: 'Dismantle this one. Weaker roll than your other copy.', pw: ['Locked', 'Used in a saved loadout'], prot: 'protected', lo: 'yes', cl: 'review',
          clWhy: 'Manual review required, no junk suggestion: Locked, Used in a saved loadout.', clsName: 'Warlock', slot: 'Helmet', tier: 5, arch: 'Powerhouse', tert: 'Class', set: 'Exodus Down', stats: { Weapons: 30, Super: 20 }, total: 50, mw: true, dup: 1, rank: '1/1', flags: [] };
          const d = document.createElement('div'); d.innerHTML = ArmorView.summaryHtml(r); return d.innerText; }""")
        check(len(re.findall(r'(?i)saved loadout', t)) == 2, 'armor summary names the saved loadout once in Protection and once in the cleanup reason, not three or four times (%d)' % len(re.findall(r'(?i)saved loadout', t)))
        check('Saved loadouts' not in t and t.count('Protection') == 1, 'one Protection line, no separate Saved loadouts line')
        await b.close()
    srv.shutdown()
    print('errors', errors)
asyncio.run(main())
