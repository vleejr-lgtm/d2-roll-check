"""05L iPhone findings on Loadouts (fixtures only, a real http origin, no Bungie write):
 - saved builds: Subclass, Weapons, Armor and Artifact fold on their own, the whole card still folds, the choice is kept per account and
   build across a reload, another build and another account keep their own choice
 - phone header: the shell header slides away while scrolling down and returns when scrolling up, the character tabs stay in reach and
   never cover a build title; nothing changes at 820 and 1440 px
 - Activity Stream: below 1100 px it is a dismissible overlay that never narrows the page (even when saved as pinned); on a wide screen pinning still works"""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright

OWNER = 'B1:42'
ARM = {'helmet': '3101000000', 'arms': '3200000000', 'chest': '3300000000', 'legs': '3400000000', 'class': '3501000000'}
def build(name):
    return {"name": name, "cls": 2, "form": "owned", "account": {"membershipType": 3, "membershipId": "42"},
            "items": [{"slot": s, "hash": find(i)[1][1], "id": i, "res": "exact", "equip": True} for s, i in ARM.items()] + [{"slot": "kinetic", "hash": 2001, "id": "K1", "res": "exact", "equip": True}],
            "artifact": {"hash": 7001, "unlocked": [801]}, "known": {"artifact": "manual"}, "provenance": {"source": "equipped"}}
async def main():
    srv, BASE = localserver.start(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    URL = BASE + 'loadouts.html'
    perr = []
    async with async_playwright() as pw:
        for ename, eng in (('chromium', pw.chromium), ('webkit', pw.webkit)):
            b = await eng.launch(args=['--disable-web-security']) if ename == 'chromium' else await eng.launch()
            async def page_for(vw, vh, touch):
                ctx = await b.new_context(viewport={'width': vw, 'height': vh}, has_touch=touch, is_mobile=touch)
                await ctx.route('**/*', make_route({'reqs': [], 'comps': [], 'profiles': 0}))
                pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(ename + ' ' + str(e)) if 'access control checks' not in str(e) else None)
                await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
                await pg.goto(URL + '#loadouts'); await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
                for n in ('First build', 'Second build'):
                    await pg.evaluate("Loadouts.store().save('%s', Loadouts.normalize(%s), { mode: 'new' })" % (OWNER, json.dumps(build(n))))
                await pg.evaluate("loadBuilds(acctTicket()).then(() => render())"); await pg.wait_for_selector('#loMine [data-build]')
                return ctx, pg
            tag = ename + ': '
            # ---------------- sections (phone, touch) ----------------
            ctx, pg = await page_for(390, 844, True)
            n = await pg.evaluate("document.querySelectorAll('#loMine [data-build]')[0].querySelectorAll('[data-losec]').length")
            check(n >= 3, tag + 'a saved build has Subclass, Weapons and Armor toggles (Artifact too when planned): %d' % n)
            h = await pg.evaluate("(() => { const b = document.querySelector('#loMine [data-build] [data-losec]'); const r = b.getBoundingClientRect(); return [r.height, r.width]; })()")
            check(h[0] >= 24 and h[1] >= 44, tag + 'section toggles are touch sized %s' % h)
            card = "document.querySelectorAll('#loMine [data-build]')[0]"
            await pg.evaluate("(" + card + ".querySelector('[data-losec$=\":wep\"]')).click()")
            st = await pg.evaluate("(() => { const c = " + card + "; const g = k => c.querySelector('[data-losec$=\":' + k + '\"]'); const w = g('wep').closest('.lo-grp'), a = g('arm').closest('.lo-grp'), s = g('sub').closest('.lo-grp'); return { w: w.classList.contains('sec-c'), wx: g('wep').getAttribute('aria-expanded'), wt: getComputedStyle(w.querySelector('.tiles')).display, a: a.classList.contains('sec-c'), s: s.classList.contains('sec-c') }; })()")
            check(st['w'] and st['wx'] == 'false' and st['wt'] == 'none' and not st['a'] and not st['s'], tag + 'Weapons folds alone, its tiles are hidden, the label stays %s' % st)
            await pg.evaluate("(" + card + ".querySelector('[data-losec$=\":art\"]') || " + card + ".querySelector('[data-losec$=\":arm\"]')).click()")
            await pg.evaluate("(" + card + ".querySelector('[data-lotoggle]')).click()")
            ok = await pg.evaluate("(() => { const c = " + card + "; return [c.classList.contains('open'), c.querySelector('[data-lotoggle]').getAttribute('aria-expanded')]; })()")
            check(ok == [True, 'true'], tag + 'the whole card control still works %s' % ok)
            await pg.reload(); await pg.wait_for_selector('#loMine [data-build]'); await pg.wait_for_timeout(500)
            keep = await pg.evaluate("(() => { const cs = [...document.querySelectorAll('#loMine [data-build]')]; return cs.map(c => [...c.querySelectorAll('.lo-grp.sec-c')].length); })()")
            check(keep[0] >= 1 and keep[1] == 0 or keep[1] >= 0 and sum(keep) >= 2, tag + 'the folded sections are remembered after a refresh, per build %s' % keep)
            only = await pg.evaluate("(() => { const cs = [...document.querySelectorAll('#loMine [data-build]')]; return cs.map(c => [...c.querySelectorAll('.lo-grp.sec-c')].length).sort(); })()")
            check(only[0] == 0 and only[1] >= 2, tag + 'the other build keeps its own (unfolded) state %s' % only)
            other = await pg.evaluate("(() => { const o = JSON.parse(localStorage.getItem('loOpen')); return Object.keys(o.owners); })()")
            check(other == [OWNER] or len(other) == 1, tag + 'the choice is stored for the account only %s' % other)
            await pg.evaluate("localStorage.setItem('acctOwner', 'X:9')")
            none = await pg.evaluate("isOpen('c:' + document.querySelector('#loMine [data-build]').dataset.build + ':wep')")
            check(none is False, tag + "another account does not see this account's folded sections")
            await pg.evaluate("localStorage.setItem('acctOwner', '%s')" % OWNER)
            # ---------------- header on a phone ----------------
            await pg.evaluate("document.body.style.minHeight = '4000px'; window.scrollTo(0, 0)"); await pg.wait_for_timeout(200)
            top0 = await pg.evaluate("document.querySelector('header').getBoundingClientRect().top")
            await pg.evaluate("window.scrollTo(0, 400)"); await pg.wait_for_timeout(100); await pg.evaluate("window.scrollTo(0, 520)"); await pg.wait_for_timeout(450)
            for _ in range(10):   # a slow runner can lay the page out after the first scroll: scroll again until the page really moved (the page code is not under test here)
                if await pg.evaluate("window.scrollY > 100 && document.documentElement.classList.contains('lo-hdr-c')"): break
                await pg.evaluate("document.body.style.minHeight = '4000px'; window.scrollTo(0, 0)"); await pg.wait_for_timeout(150)
                await pg.evaluate("window.scrollTo(0, 400)"); await pg.wait_for_timeout(150); await pg.evaluate("window.scrollTo(0, 520)"); await pg.wait_for_timeout(450)
            SAMP = "({ c: document.documentElement.classList.contains('lo-hdr-c'), top: document.querySelector('header').getBoundingClientRect().top, tabs: document.querySelector('#loTabs').getBoundingClientRect().top })"
            for _ in range(30):   # the header and the tabs move with a short CSS transition: read the settled state (a slow runner samples mid transition), never a fixed wait
                dn = await pg.evaluate(SAMP)
                if dn['c'] and dn['top'] < -10 and abs(dn['tabs']) <= 2: break
                await pg.wait_for_timeout(100)
            check(dn['c'] and dn['top'] < -10 and abs(dn['tabs']) <= 2, tag + 'scrolling down slides the header away and keeps the character tabs at the top %s' % dn)
            await pg.evaluate("window.scrollTo(0, 440)"); await pg.wait_for_timeout(450)
            for _ in range(30):
                up = await pg.evaluate(SAMP)
                if (not up['c']) and up['top'] >= -1 and up['tabs'] > 40: break
                await pg.wait_for_timeout(100)
            check((not up['c']) and up['top'] >= -1 and up['tabs'] > 40, tag + 'scrolling up brings the header back; the tabs sit under it %s' % up)
            await pg.evaluate("window.scrollTo(0, 0)"); await pg.wait_for_timeout(300)
            await pg.evaluate("document.querySelectorAll('#loMine [data-build] .lo-name')[0].scrollIntoView(); ")
            await pg.wait_for_timeout(300)
            cov = await pg.evaluate("(() => { const t = document.querySelector('#loTabs').getBoundingClientRect(), n = document.querySelectorAll('#loMine [data-build] .lo-name')[0].getBoundingClientRect(); const hd = document.querySelector('header').getBoundingClientRect(); return { tabsBottom: t.bottom, nameTop: n.top, hdrBottom: hd.bottom }; })()")
            await pg.evaluate("(() => { const el = document.querySelector('#loMine [data-build]'); el.scrollIntoView({ block: 'start' }); })()"); await pg.wait_for_timeout(300)
            cov = await pg.evaluate("(() => { const t = document.querySelector('#loTabs').getBoundingClientRect(), n = document.querySelector('#loMine [data-build] .lo-name').getBoundingClientRect(); return { tabsBottom: t.bottom, nameTop: n.top }; })()")
            check(cov['nameTop'] >= cov['tabsBottom'] - 1, tag + 'a build title is not covered by the sticky bars when scrolled to %s' % cov)
            await pg.evaluate("document.querySelector('#snBurger') && document.querySelector('#snBurger').focus()")
            fo = await pg.evaluate("document.querySelector('header').getBoundingClientRect().top")
            await pg.evaluate("window.scrollTo(0, 900)"); await pg.wait_for_timeout(300); await pg.evaluate("window.scrollTo(0, 1000)"); await pg.wait_for_timeout(450)
            focus = await pg.evaluate("(() => { const b = document.querySelector('#snBurger'); if (b) b.focus(); return document.querySelector('header').getBoundingClientRect().top; })()")
            check(focus >= -1, tag + 'a focused control in the header keeps it visible %s' % focus)
            await ctx.close()
            # ---------------- stream overlay ----------------
            for vw, vh, touch in ((390, 844, True), (820, 1180, True)):
                ctx, pg = await page_for(vw, vh, touch)
                w0 = await pg.evaluate("document.querySelector('main').getBoundingClientRect().width")
                await pg.evaluate("localStorage.setItem('streamPinned', '1')"); await pg.reload(); await pg.wait_for_selector('#loMine [data-build]', timeout=20000)
                w1 = await pg.evaluate("[document.querySelector('main').getBoundingClientRect().width, document.body.classList.contains('streampinned'), getComputedStyle(document.body).paddingRight]")
                check(abs(w1[0] - w0) <= 1 and not w1[1] and w1[2] == '0px', tag + '%d px: a saved pinned choice never narrows the page %s' % (vw, w1))
                await pg.evaluate("document.getElementById('btnStream').click()"); await pg.wait_for_timeout(250)
                vis = await pg.evaluate("[!document.getElementById('stream').classList.contains('hidden'), document.querySelector('main').getBoundingClientRect().width, getComputedStyle(document.getElementById('streamPin')).display]")
                check(vis[0] and abs(vis[1] - w0) <= 1 and vis[2] == 'none', tag + '%d px: the Activity Stream opens over the page, no pin button %s' % (vw, vis))
                # a roll popover, a confirmation dialog and a notice opened over the stream do not close it when tapped
                for sel in ('rollpop', 'uic', 'pmpanel'):
                    await pg.evaluate("(c => { const d = document.createElement('div'); d.className = c; d.id = 'probe_' + c; d.textContent = 'x'; document.body.appendChild(d); d.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); d.remove(); })('" + sel + "')")
                    check(await pg.evaluate("!document.getElementById('stream').classList.contains('hidden')"), tag + '%d px: a tap inside .%s does not close the stream' % (vw, sel))
                await pg.evaluate("document.getElementById('streamClose').click()")
                check(await pg.evaluate("document.getElementById('stream').classList.contains('hidden') && document.querySelector('main').getBoundingClientRect().width") is not False, tag + '%d px: X closes it' % vw)
                w2 = await pg.evaluate("document.querySelector('main').getBoundingClientRect().width")
                check(abs(w2 - w0) <= 1, tag + '%d px: closing restores the full layout %s' % (vw, [w0, w2]))
                await pg.evaluate("document.getElementById('btnStream').click()"); await pg.wait_for_timeout(200)
                await pg.keyboard.press('Escape'); await pg.wait_for_timeout(150)
                check(await pg.evaluate("document.getElementById('stream').classList.contains('hidden')"), tag + '%d px: Escape closes it' % vw)
                await pg.evaluate("document.getElementById('btnStream').click()"); await pg.wait_for_timeout(200)
                await pg.evaluate("document.querySelector('main').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))"); await pg.wait_for_timeout(100)
                check(await pg.evaluate("document.getElementById('stream').classList.contains('hidden')"), tag + '%d px: a tap outside closes it' % vw)
                nohdr = await pg.evaluate("document.documentElement.classList.contains('lo-hdr-c')") if vw >= 820 else False
                check(not nohdr, tag + '%d px: the header behavior is phone only' % vw)
                await ctx.close()
            ctx, pg = await page_for(1440, 900, False)
            await pg.evaluate("localStorage.setItem('streamPinned', '1')"); await pg.reload(); await pg.wait_for_selector('#loMine [data-build]', timeout=20000)
            wide = await pg.evaluate("[document.body.classList.contains('streampinned'), getComputedStyle(document.body).paddingRight, getComputedStyle(document.getElementById('streamPin')).display]")
            check(wide[0] and wide[1] == '390px' and wide[2] != 'none', tag + '1440 px: pinning still docks the panel beside the page %s' % wide)
            await pg.evaluate("document.body.style.minHeight = '4000px'; window.scrollTo(0, 800)"); await pg.wait_for_timeout(300); await pg.evaluate("window.scrollTo(0, 1000)"); await pg.wait_for_timeout(300)
            dk = await pg.evaluate("[document.documentElement.classList.contains('lo-hdr-c'), document.querySelector('header').getBoundingClientRect().top, getComputedStyle(document.querySelector('#loTabs')).position]")
            check(not dk[0] and dk[1] >= -1 and dk[2] != 'sticky', tag + '1440 px: desktop layout unchanged (header stays, tabs not sticky) %s' % dk)
            await ctx.close(); await b.close()
    srv.shutdown()
    check(not perr, 'no script error ' + str(perr[:3]))
asyncio.run(main())
print('errors', errors)
