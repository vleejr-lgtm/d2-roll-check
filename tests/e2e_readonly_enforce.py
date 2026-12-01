"""05H readonly enforcement (acceptance failure #01 and finding #02). Fixtures only (tests/applylo_world.py), real http
origin; every Bungie write is recorded by the mock world and nothing talks to Bungie.
Covers:
- Loadouts, Studio and Armor Optimizer inventory cards are read only (<html data-cards="readonly">) with Allow In-Game
  Changes on and off: mods, perks and stats are shown, there is no live mod or perk editor, the card says where live
  changes are made; a stale editor button injected into the card sends nothing.
- The shared roll card mod editor (Vault): allowed with the setting on (exactly one InsertSocketPlugFree, confirmed by
  the read back); hidden and refused with it off; an open mod list closes when the setting goes off; the setting turned
  off while the material cost confirmation is open stops the write; another account's read only setting holds.
- Armor Triage mods: one write with the setting on; read only with it off; turned off after the Apply button was drawn,
  the click sends nothing.
- With the setting off a private build is still saved from the Studio and nothing is sent."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
OWNER = 'B1:42'
ARM, ARMH = '3100000000', 42000   # the equipped Warlock helmet: a stat mod in socket 3 (plug set 777)
# a mod whose definition says it costs materials: the page asks first (window.confirm)
DEFS[9116]['plug']['insertionMaterialRequirementHash'] = 5
INS = lambda: [a for a in W['actions'] if 'InsertSocketPlugFree' in a[0]]
OFF_JS = "setGameChanges('%s', false, 'user')" % OWNER
ON_JS = "setGameChanges('%s', true, 'user')" % OWNER

async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        async def fresh(page, ready, pre=''):
            ctx = await b.new_context(viewport={'width': 1400, 'height': 1000})
            await ctx.route('**/*', make_route(STATE))
            pg = await ctx.new_page(); pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
            await pg.goto(BASE + 'loadouts.html')
            await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}));" + pre)
            await pg.goto(BASE + page); await pg.reload()
            await pg.wait_for_selector(ready, timeout=30000, state='attached'); await pg.wait_for_timeout(500)
            return ctx, pg
        async def open_card(pg, sel, mods=True):
            await pg.mouse.move(2, 2)   # the mouse parked off the lists: a hover must not open another item's card
            await pg.evaluate("s => { const e = document.querySelector('#rollPop [data-rpclose]'); if (e) e.click(); document.querySelector(s).click(); }", sel)
            want = await pg.evaluate("s => document.querySelector(s).dataset.roll", sel)
            await pg.wait_for_function("id => { const b = document.querySelector('#rollPop:not(.hidden) [data-rollbox]'); return !!b && b.dataset.rollbox === id; }", arg=want, timeout=15000)
            # the full definitions redraw the card (editable mod sockets): wait for the mod row in its final form
            if mods: await pg.wait_for_function("!!document.querySelector('#rollPop .rp-mod.edit, #rollPop .rp-mod.ro')", timeout=15000)
            else: await pg.wait_for_timeout(1200)
        # clicks inside the card without moving the mouse (a moved mouse would hover a row behind it)
        async def jclick(pg, s):
            await pg.wait_for_selector(s, timeout=15000, state='attached'); await pg.evaluate("s => document.querySelector(s).click()", s)
        card = lambda pg: pg.evaluate("""(() => { const r = document.getElementById('rollPop');
          return { pick: r.querySelectorAll('[data-modpick]').length, set: r.querySelectorAll('[data-modset]').length, swap: r.querySelectorAll('[data-swap]').length,
                   ro: r.querySelectorAll('.rp-mod.ro').length, mods: r.querySelectorAll('.rp-mod').length, list: r.querySelectorAll('.rp-modlist').length,
                   note: (r.querySelector('.rp-hint') || {}).textContent || '', head: (r.querySelector('.rp-head') || {}).textContent || '' }; })()""")
        # a card drawn earlier (or a crafted button): the write handlers refuse on their own, whatever the markup says
        async def stale_clicks(pg):
            return await pg.evaluate("""(() => { const box = document.querySelector('#rollPop [data-rollbox]');
              box.insertAdjacentHTML('beforeend', '<div class="rp-modlist" id="xl"></div><div class="rp-col"><button class="rp-alt" id="xs" data-swap="K1|1|123|2001"></button></div><button id="xp" class="rp-mod edit" data-modpick="%s|3|777|%d"></button><button id="xm" data-modset="%s|3|9120|%d"></button>');
              document.getElementById('xm').click(); const m = (document.querySelector('#xl .rp-st') || box.querySelector('.rp-modlist .rp-st') || {}).textContent || '';
              document.getElementById('xs').click(); const s = (box.querySelector('.rp-col .rp-st') || {}).textContent || '';
              return [m, s]; })()""" % (ARM, ARMH, ARM, ARMH))

        # ================= Loadouts, Studio, Armor Optimizer: read only cards =================
        ctx, pg = await fresh('loadouts.html#loadouts', '#loEquipped [data-roll="%s"]' % ARM)
        check(await pg.evaluate("[document.documentElement.dataset.cards, cardsReadOnly(), gameChanges('%s')]" % OWNER) == ['readonly', True, True], 'Loadouts declares read only inventory cards; Allow In-Game Changes on (new account default)')
        for label, js in (('on', ON_JS), ('off', OFF_JS)):
            await pg.evaluate(js); await pg.wait_for_timeout(200)
            await open_card(pg, '#loEquipped [data-roll="%s"]' % ARM)
            c = await card(pg)
            check(c['pick'] == 0 and c['set'] == 0 and c['swap'] == 0 and c['list'] == 0, 'Loadouts card, setting %s: no live mod or perk editor %s' % (label, c))
            check(c['mods'] >= 1 and c['ro'] >= 1 and 'Read only here' in c['note'] and 'Vault' in c['note'] and 'Tier' in c['head'], 'Loadouts card, setting %s: mods and item details shown, where to change them explained' % label)
            m, s = await stale_clicks(pg)
            check('Read only here' in m and 'Nothing was sent' in m and 'Read only here' in s, 'Loadouts card, setting %s: stale mod and perk buttons refuse (%s | %s)' % (label, m, s))
        await open_card(pg, '#loEquipped [data-roll="K1"]', False)
        c = await card(pg)
        check(c['swap'] == 0 and c['pick'] == 0, 'Loadouts weapon card: no perk or mod editor %s' % c)
        # Armor Optimizer view: the Original build, result and compare tiles are the page's tile(), same read only card
        await pg.evaluate(ON_JS)
        await pg.evaluate("location.hash = '#optimizer'"); await pg.wait_for_selector('#loOptimizer', timeout=15000); await pg.wait_for_timeout(800)
        await pg.evaluate("id => { const r = state.items.find(x => x.id === id); document.body.insertAdjacentHTML('beforeend', '<div id=\"xopt\">' + tile(r, 'helmet') + '</div>'); }", ARM)
        await open_card(pg, '#xopt [data-roll="%s"]' % ARM)
        c = await card(pg)
        check(c['pick'] == 0 and c['set'] == 0 and c['ro'] >= 1 and 'Read only here' in c['note'], 'Armor Optimizer card, setting on: read only %s' % c)
        await pg.evaluate("document.getElementById('xopt').remove(); location.hash = '#loadouts'"); await pg.wait_for_timeout(500)
        # Studio with the setting off: a private build is still drafted and saved, nothing sent
        await pg.evaluate(OFF_JS)
        await pg.click('#loNew'); await pg.wait_for_selector('#leName', timeout=15000)
        await pg.fill('#leName', 'Read only save'); await pg.click('#leSaveNew'); await pg.wait_for_function("!state.draft", timeout=15000)
        saved = await pg.evaluate("Loadouts.store().list('%s').then(l => l.some(b => b.name === 'Read only save'))" % OWNER)
        check(saved, 'setting off: the Studio still saves a private build')
        check(not W['actions'], 'Loadouts, Studio and Optimizer: no Bungie write at any point %s' % W['actions'][:2])
        await ctx.close()

        # ================= the shared roll card mod editor (Vault) =================
        ctx, pg = await fresh('vault.html', '#vList [data-roll="%s"]' % ARM)
        sel = '#vList [data-roll="%s"]' % ARM
        await open_card(pg, sel)
        c = await card(pg)
        check(c['pick'] >= 1 and 'Click a mod to change it' in c['note'], 'Vault card, setting on: the mod editor is offered %s' % c)
        await jclick(pg, '#rollPop [data-modpick]'); await pg.wait_for_selector('#rollPop [data-modset*="|9120|"]', timeout=15000)
        n0 = len(INS())
        await jclick(pg, '#rollPop [data-modset*="|9120|"]')
        await pg.wait_for_function("!!document.querySelector('.toast') && /Mod changed/.test(document.body.innerText)", timeout=20000)
        check(len(INS()) - n0 == 1 and INS()[-1][1]['plug']['plugItemHash'] == 9120 and plugat(ARM, 3) == 9120, 'setting on: exactly one InsertSocketPlugFree, confirmed by the read back')
        # picker open, then the setting goes off (here, as Settings would): the list closes, the editor goes away
        await open_card(pg, sel)
        await jclick(pg, '#rollPop [data-modpick]'); await pg.wait_for_selector('#rollPop .rp-modlist:not(.hidden)', timeout=15000)
        await pg.evaluate(OFF_JS); await pg.wait_for_timeout(700)
        c = await card(pg)
        check(c['pick'] == 0 and c['set'] == 0 and c['list'] == 0 and c['ro'] >= 1 and 'Mod changes are off' in c['note'], 'setting turned off with a mod list open: the card is drawn again, read only %s' % c)
        n1 = len(W['actions'])
        m, s = await stale_clicks(pg)
        check('In-game changes are off' in m and 'Nothing was sent' in m and len(W['actions']) == n1, 'setting off: a stale mod button sends nothing (%s)' % m)
        # another tab turns it off while this tab's list is open: the storage event redraws the card here too
        await pg.evaluate(ON_JS); await open_card(pg, sel)
        await jclick(pg, '#rollPop [data-modpick]'); await pg.wait_for_selector('#rollPop .rp-modlist:not(.hidden)', timeout=15000)
        pg2 = await ctx.new_page(); await pg2.goto(BASE + 'manifest.webmanifest')
        await pg2.evaluate("o => { const v = JSON.parse(localStorage.getItem('gameChanges')); v.owners[o].on = false; v.owners[o].src = 'user'; localStorage.setItem('gameChanges', JSON.stringify(v)); }", OWNER)
        await pg.wait_for_timeout(800)
        c = await card(pg)
        check(c['pick'] == 0 and c['list'] == 0 and await pg.evaluate("[gameChanges('%s'), localStorage.getItem('applyPerks')]" % OWNER) == [False, '0'], 'turned off in another tab: this tab follows (card read only, perk switch off) %s' % c)
        await pg2.close()
        # turned off while the material cost confirmation is open: nothing is sent
        await pg.evaluate(ON_JS); await open_card(pg, sel)
        await jclick(pg, '#rollPop [data-modpick]'); await pg.wait_for_selector('#rollPop [data-modset*="|9116|"]', timeout=15000)
        await pg.evaluate("window.__conf = 0; window.confirm = () => { window.__conf++; %s; return true; }; 0" % OFF_JS)   # '; 0': an expression ending in a function would be called by Playwright
        n2 = len(W['actions'])
        await jclick(pg, '#rollPop [data-modset*="|9116|"]'); await pg.wait_for_timeout(1500)
        st = await pg.evaluate("[window.__conf, (document.querySelector('#rollPop .rp-modlist .rp-st') || {}).textContent || '']")
        check(st[0] == 1 and 'In-game changes are off' in st[1] and len(W['actions']) == n2 and plugat(ARM, 3) == 9120, 'turned off during the confirmation: checked again before the write, nothing sent %s' % st)
        # per account: account B is read only, account A keeps its own setting
        await pg.evaluate("v => { const g = JSON.parse(localStorage.getItem('gameChanges')); g.owners['B2:77'] = { on: false, src: 'user', at: 1 }; localStorage.setItem('gameChanges', JSON.stringify(g)); }", None)
        await pg.evaluate(ON_JS)
        W['acct'] = 'B'
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'TB2', exp:Date.now()+3600e3, bnetId:'B2'})); sessionStorage.clear()")
        await pg.reload(); await pg.wait_for_selector(sel, timeout=30000); await pg.wait_for_timeout(500)
        await open_card(pg, sel); c = await card(pg)
        check(await pg.evaluate("[localStorage.getItem('acctOwner'), modChangesOn()]") == ['B2:77', False] and c['pick'] == 0, 'account B (read only): no mod editor %s' % c)
        W['acct'] = 'A'
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'TA1', exp:Date.now()+3600e3, bnetId:'B1'})); sessionStorage.clear()")
        await pg.reload(); await pg.wait_for_selector(sel, timeout=30000); await pg.wait_for_timeout(500)
        await open_card(pg, sel); c = await card(pg)
        check(await pg.evaluate("[localStorage.getItem('acctOwner'), modChangesOn()]") == [OWNER, True] and c['pick'] >= 1, 'back on account A: its own setting (on) and the editor %s' % c)
        await ctx.close()
        # a read only account from the migration (an explicit applyPerks '0' before the setting existed) gets no mod editor
        ctx, pg = await fresh('vault.html', '#vList [data-roll="%s"]' % ARM, "localStorage.setItem('applyPerks','0');")
        await open_card(pg, '#vList [data-roll="%s"]' % ARM); c = await card(pg)
        r = await pg.evaluate("JSON.parse(localStorage.getItem('gameChanges')).owners['%s']" % OWNER)
        check(r['src'] == 'kept-read-only' and r['on'] is False and c['pick'] == 0 and c['ro'] >= 1, 'migrated read only account: mods read only too %s %s' % (r, c))
        await ctx.close()

        # ================= Armor Triage mods =================
        ctx, pg = await fresh('armor.html', '.acard', '')
        await pg.wait_for_function("typeof byId === 'function' && !!byId('%s')" % ARM, timeout=30000)
        async def detail():
            await pg.evaluate("id => openArmor(byId(id))", ARM); await pg.wait_for_selector('#dMods .modslot', timeout=15000); await pg.wait_for_timeout(300)
        await detail()
        sl = await pg.evaluate("[document.querySelector('#dMods [data-slot=\"3\"]').disabled, !!document.getElementById('mOff')]")
        check(sl == [False, False], 'Armor Triage, setting on: mod slots can be changed %s' % sl)
        await pg.click('#dMods [data-slot="3"]'); await pg.wait_for_selector('#mList [data-mod="9000"]', timeout=15000)
        await pg.click('#mList [data-mod="9000"]'); await pg.wait_for_selector('#mApply', timeout=5000)
        # staged, Apply drawn, then the setting goes off with no event in this tab: the click handler checks on its own
        await pg.evaluate("o => { const v = JSON.parse(localStorage.getItem('gameChanges')); v.owners[o].on = false; localStorage.setItem('gameChanges', JSON.stringify(v)); }", OWNER)
        n3 = len(W['actions'])
        await pg.click('#mApply'); await pg.wait_for_timeout(800)
        msg = await pg.evaluate("(document.getElementById('status') || {}).textContent || ''")
        check(len(W['actions']) == n3 and 'In-game changes are off' in msg and plugat(ARM, 3) != 9000, 'Armor Triage: turned off after Apply was drawn, the click sends nothing (%s)' % msg.strip()[:90])
        # on again: the staged change is still there only if live; stage again and apply: exactly one write
        await pg.evaluate(ON_JS); await pg.wait_for_timeout(300); await detail()
        await pg.click('#dMods [data-slot="3"]'); await pg.wait_for_selector('#mList [data-mod="9000"]', timeout=15000)
        await pg.click('#mList [data-mod="9000"]'); await pg.wait_for_selector('#mApply', timeout=5000)
        n4 = len(INS())
        await pg.click('#mApply'); await pg.wait_for_function("/Mods applied/.test(document.body.innerText)", timeout=20000)
        check(len(INS()) - n4 == 1 and plugat(ARM, 3) == 9000, 'Armor Triage, setting on: exactly one InsertSocketPlugFree')
        await pg.wait_for_timeout(1500); await detail()
        await pg.evaluate(OFF_JS); await pg.wait_for_timeout(500)
        ro = await pg.evaluate("[document.querySelector('#dMods [data-slot=\"3\"]').disabled, !!document.getElementById('mOff'), !!document.getElementById('mApply'), document.querySelector('#dMods').previousElementSibling.querySelector('small').textContent]")
        check(ro[0] and ro[1] and not ro[2] and ro[3] == 'read only', 'Armor Triage, setting off: the open piece turns read only at once %s' % ro)
        await ctx.close()
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
