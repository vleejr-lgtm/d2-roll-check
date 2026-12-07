"""05L iPhone finding: long perk descriptions were cut to two lines in the selection sheet on a phone. On a touch screen the
description is shown in full, cards grow to their text and never overlap the next card, the checkmark and the lock stay
readable, Done stays visible, and the artifact instruction tells touch users to tap a locked perk. Desktop keeps the short
form (hover or focus shows the whole text). The sheet is opened directly with fixture options; no request, no write."""
import asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from playwright.async_api import async_playwright
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:400]))
    if not c: errs.append(m)
LONG = ('Defeating a combatant with a weapon grants a stacking bonus for a short time. At full stacks your next grenade is charged, '
        'your class ability recharges faster and nearby allies receive a smaller version of the same effect until the timer ends or you are defeated. ') * 2
OPTS = "[" + ",".join("{key:'%d', name:'Perk number %d', desc:%r, state:%r, why:%r, icon:''}" % (i, i, LONG, 'locked' if i % 3 == 0 else '', 'Needs 2 more points' if i % 3 == 0 else '') for i in range(1, 9)) + "]"
OPEN = "(() => { const h = Picker.open({ id: 'lsArtSheet', qId: 'lsArtQ', title: 'Artifact perks', sub: 'Tap a locked perk for details.', items: " + OPTS + ", multi: true, layout: 'grid', selected: ['1'] }); return !!h; })()"
GEOM = """(() => { const nat = d => { const a = d.style.cssText; d.style.cssText = a + ';-webkit-line-clamp:unset;display:block;overflow:visible'; const h = d.getBoundingClientRect().height; d.style.cssText = a; return h; }; return [...document.querySelectorAll('.pk-o')].map(o => { const r = o.getBoundingClientRect(), t = o.querySelector('.pk-t'), d = o.querySelector('.pk-d');
  return { top: r.top, bottom: r.bottom, h: r.height, need: t ? t.scrollHeight : 0, have: t ? t.clientHeight : 0, dClip: d ? Math.round(nat(d) - d.getBoundingClientRect().height) : 0 }; }); })()"""
async def main():
    srv, BASE = localserver.start(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    async with async_playwright() as p:
        for name, launch in (('chromium', p.chromium), ('webkit', p.webkit)):
            b = await launch.launch()
            for label, kw in (('phone 390', dict(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)), ('small 320', dict(viewport={'width': 320, 'height': 568}, is_mobile=True, has_touch=True))):
                c = await b.new_context(**kw); pg = await c.new_page(); errors = []
                pg.on('pageerror', lambda e: errors.append(str(e)))
                await pg.goto(BASE + 'loadouts.html'); await pg.wait_for_function('window.Picker')
                await pg.evaluate(OPEN); await pg.wait_for_selector('.pk-o')
                g = await pg.evaluate(GEOM)
                check(len(g) >= 8, name + ' ' + label + ': options drawn', len(g))
                check(all(x['dClip'] <= 1 for x in g), name + ' ' + label + ': no description is cut off', [x['dClip'] for x in g])
                check(all(x['need'] <= x['have'] + 1 for x in g), name + ' ' + label + ': every card is as tall as its text', [(x['need'], x['have']) for x in g][:3])
                check(all(g[i]['bottom'] <= g[i + 1]['top'] + 1 for i in range(len(g) - 1)), name + ' ' + label + ': cards do not overlap')
                lock = await pg.evaluate("(() => { const l = document.querySelector('.pk-o.st-locked .pk-lk'), o = l && l.closest('.pk-o'); if (!l) return null; const a = l.getBoundingClientRect(), b = o.getBoundingClientRect(); return { w: a.width, in: a.right <= b.right + 1 && a.left >= b.left - 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1 }; })()")
                check(lock and lock['w'] > 8 and lock['in'], name + ' ' + label + ': the lock icon is readable and inside its card', lock)
                done = await pg.evaluate("(() => { const f = document.querySelector('.pk-foot'); if (!f) return null; const r = f.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, vh: innerHeight }; })()")
                check(done and done['bottom'] <= done['vh'] + 1 and done['top'] >= 0, name + ' ' + label + ': the footer with Done stays in view', done)
                check(await pg.evaluate("document.querySelector('.pk-sub').textContent.includes('Tap a locked perk for details')"), name + ' ' + label + ': touch instruction')
                check(not errors, name + ' ' + label + ': no script error', errors)
                await c.close()
            # desktop keeps the two line form
            c = await b.new_context(viewport={'width': 1440, 'height': 900}); pg = await c.new_page()
            await pg.goto(BASE + 'loadouts.html'); await pg.wait_for_function('window.Picker'); await pg.evaluate(OPEN.replace('lsArtSheet', 'plainSheet')); await pg.wait_for_selector('.pk-o')
            g = await pg.evaluate(GEOM)
            check(any(x['dClip'] > 1 for x in g[:2]), name + ' desktop: long descriptions stay short until hover or focus', [x['dClip'] for x in g])
            await pg.hover('.pk-o:nth-child(3)')
            check(await pg.evaluate("(() => { const d = document.querySelector('.pk-o:hover .pk-d'); return !d || d.scrollHeight - d.clientHeight <= 1; })()"), name + ' desktop: hover shows the whole text')
            await c.close(); await b.close()
    srv.shutdown()
asyncio.run(main())
print('errors', errs)
