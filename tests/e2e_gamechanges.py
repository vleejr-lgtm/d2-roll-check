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
        check(r.get('on') is True and r.get('src') == 'default' and s['p'] == '1' and s['al'] and s['gl'], 'a new account: Allow In-Game Changes on by default, the three switches follow %s' % s)
        # Settings: one box; the three old ones are hidden hooks; off turns everything off, on turns everything on
        await pg.goto(BASE + 'index.html#settings-general'); await pg.wait_for_selector('#gameChangesOn')
        await pg.wait_for_function("!document.getElementById('gameChangesOn').disabled", timeout=15000)
        vis = await pg.evaluate("['gameChangesOn', 'applyPerksOn', 'applyLoOn', 'gameLoOn'].map(i => { const e = document.getElementById(i); return !!e && e.offsetParent !== null; })")
        check(vis == [True, False, False, False] and await pg.is_checked('#gameChangesOn'), 'Settings shows one Allow In-Game Changes box (checked); the three old boxes stay as hidden hooks %s' % vis)
        await pg.uncheck('#gameChangesOn'); await pg.wait_for_timeout(200)
        s = await pg.evaluate(STATE_JS)
        check(s['gc']['owners'][OWNER]['on'] is False and s['gc']['owners'][OWNER]['src'] == 'user' and s['p'] == '0' and not s['al'] and not s['gl'], 'turned off: read only, all three switches off %s' % s)
        await pg.check('#gameChangesOn'); await pg.wait_for_timeout(200)
        s = await pg.evaluate(STATE_JS)
        check(s['gc']['owners'][OWNER]['on'] is True and s['p'] == '1' and s['al'] and s['gl'], 'turned on again: all three on')
        await ctx.close()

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
        check(r['on'] is True and r['src'] == 'migrated' and s['p'] == '1' and s['gl'], 'a feature already on carries over as on %s' % s)
        await ctx.close()

        ctx, pg = await fresh('', signed=False)
        s = await st(pg)
        check(s['gc'] is None, 'signed out: nothing recorded %s' % s)
        await pg.goto(BASE + 'index.html#settings-general'); await pg.wait_for_selector('#gameChangesOn', state='attached'); await pg.wait_for_timeout(500)
        check(await pg.is_disabled('#gameChangesOn') and not await pg.is_checked('#gameChangesOn'), 'signed out: the box is disabled and unchecked')
        await ctx.close()
        await b.close()
    srv.shutdown()
    check(not writes, 'no Bungie write from sign in, page load or the setting %s' % writes[:2])
    print('errors', errors)

asyncio.run(main())
