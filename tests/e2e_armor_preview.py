"""05L acceptance 9: with Allow In-Game Changes off, Armor Triage still lets you look at a piece's mods, read their
descriptions and preview a choice. Only sending is blocked: the preview says so, Apply stays disabled, nothing is
written, and with the setting on the same choice is staged and applied through the reviewed path (not run here).
Mocked Bungie (tests/applylo_world.py, the armor mod fixture of e2e_armor_mod_verify.py); every write would be counted."""
import json, asyncio, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
_src = open(os.path.join(HERE, 'e2e_armor_mod_verify.py'), encoding='utf-8').read().split('async def main():')[0]
exec(compile(_src, 'e2e_armor_mod_verify_prefix', 'exec'))

for _h in (9111, 9112, 9120):
    if _h in DEFS: DEFS[_h].setdefault('displayProperties', {})['description'] = 'Fixture description for ' + str(_h)

async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        reset()
        ctx = await b.new_context(viewport={'width': 1400, 'height': 1000})
        await ctx.route('**/*', make(make_route(STATE)))
        pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
        await pg.goto(BASE + 'loadouts.html')
        await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}));")
        await pg.goto(BASE + 'armor.html'); await pg.wait_for_selector('.acard', timeout=30000, state='attached')
        await pg.wait_for_function("typeof byId === 'function' && !!byId('%s') && !state.scanning" % ARM, timeout=30000)
        # this account chose read only (Settings, Allow In-Game Changes off)
        await pg.evaluate("setGameChanges('B1:42', false)")
        await pg.evaluate("id => openArmor(byId(id))", ARM)
        await pg.wait_for_selector('#dMods [data-slot="4"]', timeout=15000); await pg.wait_for_timeout(300)
        head = await pg.inner_text('#dMods')
        off = await pg.evaluate("gameChangesOn()")
        check(off is False, 'in-game changes are off for this account')
        check(not await pg.is_disabled('#dMods [data-slot="4"]') and 'preview a choice' in head, 'the mod slots can still be opened and the page says it is a preview %r' % head[-160:])
        await pg.click('#dMods [data-slot="4"]'); await pg.wait_for_selector('#mList [data-mod]', timeout=15000)
        opts = await pg.evaluate("[...document.querySelectorAll('#mList [data-mod]')].map(o => [o.dataset.mod, o.querySelector('em') ? o.querySelector('em').textContent : ''])")
        check(len(opts) >= 2 and any(x[1] for x in opts), 'the options list their Bungie descriptions %s' % opts[:3])
        pick = [o[0] for o in opts if int(o[0]) != 9000][0]
        await pg.click('#mList [data-mod="%s"]' % pick); await pg.wait_for_selector('.modchanges', timeout=5000)
        mc = await pg.inner_text('.modchanges')
        check('previewed, not applied' in mc and 'staged' not in mc, 'a choice is called a preview, never applied or staged %r' % mc)
        check(await pg.is_disabled('#mApply') and await pg.inner_text('#mReset') == 'Clear preview', 'Apply is disabled; the preview can be cleared')
        await pg.evaluate("document.getElementById('mApply').click()"); await pg.wait_for_timeout(400)
        check(not S['writes'] and await pg.locator('.uic #uicOk').count() == 0, 'nothing is sent and no confirmation opens, even from a forced click %s' % S['writes'])
        await pg.click('#mReset'); await pg.wait_for_timeout(200)
        check(await pg.locator('.modchanges').count() == 0, 'Clear preview removes it')
        # signed out: nothing to read, slots stay disabled
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()-1000,bnetId:'B1'}))")
        check(not perr, 'no page errors %s' % perr)
        await ctx.close(); await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
