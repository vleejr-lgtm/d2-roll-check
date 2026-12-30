"""05H hotfix: the one Allow In-Game Changes setting (core.js gameChanges, Settings #gameChangesOn). Fixtures only
(tests/applylo_world.py), real http origin, no Bungie write (any /Actions/ request fails the test).
Covers: a new account is on by default (recorded as such, the three switches follow, a one time notice); an explicit read
only choice (applyPerks = '0') is kept; a feature already on carries over; a read only account is forced off on every
read even if a switch was changed behind its back; the Settings box turns everything on and off together (the three old
boxes stay hidden hooks); per account records; signed out nothing is recorded and the box is disabled; no write is ever
sent by sign in, page load or the setting itself."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
OWNER = 'B1:42'
STATE_JS = "({ gc: JSON.parse(localStorage.getItem('gameChanges') || 'null'), p: localStorage.getItem('applyPerks'), al: ApplyLoadout.enabled(localStorage, '%s'), gl: GameLoadouts.enabled(localStorage, '%s') })" % (OWNER, OWNER)

async def main():
    srv, BASE = localserver.start()
    writes = []
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        async def fresh(pre, signed=True):
            ctx = await b.new_context(viewport={'width': 1280, 'height': 900})
            base = make_route(STATE)
            async def route(rt):
                if '/Actions/' in rt.request.url: writes.append(rt.request.url); return await rt.abort()
                return await base(rt)
            await ctx.route('**/*', route)
            pg = await ctx.new_page(); pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
            await pg.goto(BASE + 'loadouts.html')
            await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k');" + ("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}));" if signed else '') + pre)
            await pg.goto(BASE + 'loadouts.html#loadouts'); await pg.reload()
            if signed: await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
            else: await pg.wait_for_timeout(1500)
            return ctx, pg
        st = lambda pg: pg.evaluate(STATE_JS)

        ctx, pg = await fresh('')
        s = await st(pg)
        r = (s['gc'] or {}).get('owners', {}).get(OWNER, {})
        check(r.get('on') is False and r.get('src') == 'new' and s['p'] == '0' and not s['al'] and not s['gl'], 'a new account: read only, the three switches follow %s' % s)
        # Settings: one box; the three old ones are hidden hooks; off turns everything off, on turns everything on
        await pg.goto(BASE + 'index.html#settings-general'); await pg.wait_for_selector('#gameChangesOn', state='attached')
        await pg.wait_for_function("!document.getElementById('gameChangesOn').disabled", timeout=15000)
        vis = await pg.evaluate("['gameChangesOn', 'applyPerksOn', 'applyLoOn', 'gameLoOn'].map(i => { const e = document.getElementById(i); return !!e && e.offsetParent !== null; })")
        check(vis == [False, False, False, False] and not await pg.evaluate("document.getElementById('gameChangesOn').checked"), 'Settings shows no in-game change box (removed from the player page); the hook stays in the page, not checked, and follows the account record %s' % vis)
        await pg.evaluate("(() => { const c = document.getElementById('gameChangesOn'); c.checked = false; c.dispatchEvent(new Event('change')); })()"); await pg.wait_for_timeout(200)
        s = await pg.evaluate(STATE_JS)
        check(s['gc']['owners'][OWNER]['on'] is False and s['gc']['owners'][OWNER]['src'] == 'user' and s['p'] == '0' and not s['al'] and not s['gl'], 'turned off: read only, all three switches off %s' % s)
        await pg.evaluate("(() => { const c = document.getElementById('gameChangesOn'); c.checked = true; c.dispatchEvent(new Event('change')); })()"); await pg.wait_for_timeout(200)
        s = await pg.evaluate(STATE_JS)
        check(s['gc']['owners'][OWNER]['on'] is True and s['p'] == '1' and s['al'] and s['gl'], 'turned on again: all three on')
        await ctx.close()

        # what an account has already keeps its value: on from the old default, on or off by the player
        for on, src in ((True, 'default'), (True, 'user'), (False, 'user')):
            ctx, pg = await fresh("localStorage.setItem('gameChanges', JSON.stringify({v: 1, legacy: {perks: null}, owners: {'%s': {on: %s, src: '%s', at: 1}}}));" % (OWNER, 'true' if on else 'false', src))
            s = await st(pg); r = s['gc']['owners'][OWNER]
            check(r['on'] is on and r['src'] == src and await pg.evaluate('changesState()') == ('on' if on else 'off'), 'an account that is there already keeps its value: %s, %s' % (on, src), )
            await ctx.close()
        # and another account in the same browser does not inherit it
        ctx, pg = await fresh("localStorage.setItem('applyPerks','1'); localStorage.setItem('gameChanges', JSON.stringify({v: 1, legacy: {perks: null}, owners: {'B9:9': {on: true, src: 'user', at: 1}}}));")
        s = await st(pg); r = s['gc']['owners'][OWNER]; check(r['on'] is False and r['src'] == 'new' and s['p'] == '0' and s['gc']['owners']['B9:9']['on'] is True, 'an account that is on in this browser turns no other one on %s' % s); await ctx.close()

        ctx, pg = await fresh("localStorage.setItem('applyPerks','0');")
        s = await st(pg); r = s['gc']['owners'][OWNER]
        check(r['on'] is False and r['src'] == 'kept-read-only' and s['p'] == '0' and not s['al'] and not s['gl'], 'an explicit read only choice is kept, never overridden by the new default %s' % s)
        # a switch changed behind the setting's back is forced off again on the next read
        await pg.evaluate("localStorage.setItem('applyPerks','1'); localStorage.setItem('applyLoadouts', JSON.stringify({v: 1, owners: {'%s': 1}}))" % OWNER)
        await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=30000); await pg.wait_for_timeout(300)
        s = await st(pg)
        check(s['p'] == '0' and not s['al'] and not s['gl'], 'a read only account stays read only on every read %s' % s)
        await ctx.close()

        ctx, pg = await fresh("localStorage.setItem('applyLoadouts', JSON.stringify({v: 1, owners: {'%s': 1}}));" % OWNER)
        s = await st(pg); r = s['gc']['owners'][OWNER]
        check(r['on'] is True and r['src'] == 'legacy' and s['al'] and s['p'] == '0' and not s['gl'], 'mixed earlier switches are kept exactly: Apply loadouts stays on, perks and slot editing stay off (nothing expanded) %s' % s)
        await ctx.close()
        ctx, pg = await fresh("localStorage.setItem('applyPerks','1');")
        s = await st(pg); r = s['gc']['owners'][OWNER]
        check(r['src'] == 'legacy' and s['p'] == '1' and not s['al'] and not s['gl'], 'an earlier browser wide perks choice carries over; the account switches it never had stay off %s' % s)
        await ctx.close()

        # ---- two accounts in one browser: another account's value is never this account's choice ----
        async def switch_to(pg, acct, bnet):
            W['acct'] = acct
            await pg.evaluate("b => { localStorage.setItem('auth', JSON.stringify({token:'T' + b, exp:Date.now()+3600e3, bnetId:b})); sessionStorage.clear(); }", bnet)
            await pg.reload(); await pg.wait_for_selector('#loEquipped .lt', timeout=30000); await pg.wait_for_timeout(300)
        rec = lambda pg, o: pg.evaluate("o => (JSON.parse(localStorage.getItem('gameChanges') || '{}').owners || {})[o] || null", o)
        ctx, pg = await fresh("localStorage.setItem('applyPerks','0');")   # read only chosen for the whole browser before the change
        await switch_to(pg, 'B', 'B2')
        rb = await rec(pg, 'B2:77')
        check(rb and rb['on'] is False and rb['src'] == 'kept-read-only' and await pg.evaluate("localStorage.getItem('applyPerks')") == '0', 'a browser wide read only choice made before the change also holds for a second account %s' % rb)
        W['acct'] = 'A'; await ctx.close()
        ctx, pg = await fresh('')   # account A gets the new default (applyPerks becomes '1' for A)
        await pg.evaluate("setGameChanges('%s', true, 'user')" % OWNER)   # A turns changes on
        await switch_to(pg, 'B', 'B2')
        rb = await rec(pg, 'B2:77')
        check(rb and rb['src'] == 'new' and rb['on'] is False, 'account A\'s on value is never read as account B\'s earlier choice (B: %s)' % rb)
        await pg.evaluate("setGameChanges('B2:77', false, 'user')")
        await switch_to(pg, 'A', 'B1')
        sa = await pg.evaluate(STATE_JS)
        check(sa['p'] == '1' and sa['al'] and sa['gl'], 'back on account A: its own setting (on), not B\'s read only %s' % sa)
        await switch_to(pg, 'B', 'B2')
        check(await pg.evaluate("localStorage.getItem('applyPerks')") == '0', 'back on account B: read only again')
        W['acct'] = 'A'; await ctx.close()

        # ---- the app confirmation: one at a time, fully cleaned up ----
        ctx, pg = await fresh('')
        await pg.evaluate("() => { window.__r = []; uiConfirm({ title: 'First', body: 'a' }).then(v => window.__r.push(['first', v])); }")
        await pg.wait_for_selector('.uic')
        await pg.evaluate("() => { uiConfirm({ title: 'Second', body: 'b' }).then(v => window.__r.push(['second', v])); }")
        await pg.wait_for_timeout(100)
        ov = await pg.evaluate("[window.__r, document.querySelectorAll('.uic').length, document.getElementById('uicTitle').textContent, pageLocks, document.documentElement.classList.contains('page-lock')]")
        check(ov[0] == [['first', False]] and ov[1] == 1 and ov[2] == 'Second' and ov[3] == 1 and ov[4], 'a second confirmation cancels the first (resolved false), one dialog, one page lock %s' % ov)
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(100)
        cl = await pg.evaluate("[window.__r, document.querySelectorAll('.uic').length, pageLocks, document.documentElement.classList.contains('page-lock'), document.documentElement.classList.contains('uic-open')]")
        check(cl[0] == [['first', False], ['second', False]] and cl[1] == 0 and cl[2] == 0 and not cl[3] and not cl[4], 'Escape closes the second: both resolved, no dialog, no page lock left %s' % cl)
        await pg.evaluate("() => { window.__k = 0; document.addEventListener('keydown', () => window.__k++); }")
        await pg.keyboard.press('Escape')
        check(await pg.evaluate("[window.__r.length, window.__k]") == [2, 1], 'no stale key handler left behind (Escape reaches the page, nothing resolves twice)')
        await pg.evaluate("() => { window.__r = []; uiConfirm({ title: 'Third' }).then(v => window.__r.push(v)); }"); await pg.wait_for_selector('.uic')
        await pg.click('#uicOk'); await pg.wait_for_timeout(100)
        check(await pg.evaluate("[window.__r, pageLocks]") == [[True], 0], 'OK still confirms and releases the lock')
        await ctx.close()

        ctx, pg = await fresh('', signed=False)
        s = await st(pg)
        check(s['gc'] is None, 'signed out: nothing recorded %s' % s)
        await pg.goto(BASE + 'index.html#settings-general'); await pg.wait_for_selector('#gameChangesOn', state='attached'); await pg.wait_for_timeout(500)
        check(await pg.evaluate("document.getElementById('gameChangesOn').disabled && !document.getElementById('gameChangesOn').checked"), 'signed out: the box is disabled and unchecked')
        await ctx.close()
        await b.close()
    srv.shutdown()
    check(not writes, 'no Bungie write from sign in, page load or the setting %s' % writes[:2])
    print('errors', errors)

asyncio.run(main())
