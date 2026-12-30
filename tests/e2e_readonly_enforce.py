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
- Transfers, Postmaster pulls, Make room, equips and locks: with the setting off the page is html.gc-ro (controls dimmed),
  Vault buttons, transfer, pullTo, setLock, pullFromPostmaster, Make room, EquipItem and a raw bungie() action call all
  refuse with zero requests leaving the page; on, exactly one TransferItem and one SetLockState; a tab turning it on or off
  is followed; a control drawn while on and clicked after it went off sends nothing; account A on and B read only in one
  browser; Characters equip refused at dispatch; an Armor bulk To vault refused when off and stopped after the first write
  when the setting goes off during the run.
- With the setting off a private build is still saved from the Studio and nothing is sent."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright
import _paths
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
            ctx = await b.new_context(viewport={'width': 1400, 'height': 1000}); await ctx.add_init_script(_paths.PLAYER_ON)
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
              document.getElementById('xm').click(); const m = (box.querySelector('.rp-modst') || {}).textContent || '';
              document.getElementById('xs').click(); const s = (box.querySelector('.rp-col .rp-st') || {}).textContent || '';
              return [m, s]; })()""" % (ARM, ARMH, ARM, ARMH))

        # ================= Loadouts, Studio, Armor Optimizer: read only cards =================
        ctx, pg = await fresh('loadouts.html#loadouts', '#loEquipped [data-roll="%s"]' % ARM)
        check(await pg.evaluate("[document.documentElement.dataset.cards, cardsReadOnly(), gameChanges('%s')]" % OWNER) == ['readonly', True, True], 'Loadouts declares read only inventory cards; Allow In-Game Changes on (the player turned it on)')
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
        check(c['pick'] >= 1 and 'Click a mod to choose another' in c['note'], 'Vault card, setting on: the mod editor is offered %s' % c)
        await jclick(pg, '#rollPop [data-modpick]'); await pg.wait_for_selector('#rollPop [data-modset*="|9120|"]', timeout=15000)
        n0 = len(INS())
        await jclick(pg, '#rollPop [data-modset*="|9120|"]'); await pg.wait_for_timeout(500)
        check(len(INS()) == n0, 'setting on: picking a mod sends nothing')
        await jclick(pg, '#rollPop [data-pendapply="mods"]'); await pg.wait_for_selector('.uic #uicOk', timeout=15000); await pg.click('#uicOk')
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
        n2 = len(W['actions'])
        await jclick(pg, '#rollPop [data-modset*="|9116|"]'); await pg.wait_for_selector('#rollPop [data-pendapply="mods"]', timeout=15000)
        await jclick(pg, '#rollPop [data-pendapply="mods"]'); await pg.wait_for_selector('.uic #uicOk', timeout=15000)
        asked = 'materials' in await pg.inner_text('.uic')
        await pg.evaluate(OFF_JS); await pg.wait_for_timeout(700); await pg.click('#uicOk'); await pg.wait_for_timeout(1500)
        st = await pg.evaluate("(document.querySelector('#rollPop .rp-modst') || {}).textContent || ''")
        st = [asked, st]
        check(st[0] and 'In-game changes are off' in st[1] and len(W['actions']) == n2 and plugat(ARM, 3) == 9120, 'turned off during the confirmation: checked again before the write, nothing sent %s' % st)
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

        # ================= transfers, Postmaster pulls, Make room, equips and locks (the four other groups) =================
        SENT = lambda: sum('/Actions/' in u for u in STATE['reqs'])   # every request that left the page for an action path
        INV, INV2 = '3104000000', '3204000000'   # Warlock helmet and gauntlets in the character inventory (not equipped)
        ctx, pg = await fresh('vault.html', '#vList [data-roll="%s"]' % INV)
        row = lambda a, iid: '#vList [data-act="%s"][data-id="%s"]' % (a, iid)
        await pg.evaluate(OFF_JS); await pg.wait_for_timeout(300)
        dim = await pg.evaluate("s => [document.documentElement.classList.contains('gc-ro'), getComputedStyle(document.querySelector(s)).opacity]", row('vault', INV))
        check(dim[0] and float(dim[1]) < 0.6, 'setting off: html.gc-ro and the Vault buttons are dimmed %s' % dim)
        s0, a0 = SENT(), len(W['actions'])
        for a in ('vault', 'lock'):
            await pg.evaluate("s => document.querySelector(s).click()", row(a, INV)); await pg.wait_for_timeout(500)
            msg = await pg.evaluate("(document.getElementById('status') || {}).textContent || ''")
            check('In-game changes are off' in msg, 'setting off: Vault %s refused with the reason (%s)' % (a, msg.strip()[:80]))
        await open_card(pg, '#vList [data-roll="%s"]' % INV)
        check(await pg.locator('#rollPop .rp-move').count() == 0, 'setting off: the roll card has no Move buttons')
        # every shared path refuses on its own (handler) and the dispatch refuses too (raw bungie / bungieAction calls)
        direct = await pg.evaluate("""async ([inv, cid]) => { const i = state.items.find(x => x.id === inv), out = [];
          const t = async (n, f) => { try { await f(); out.push(n + ': sent'); } catch (e){ out.push(n + ': ' + (e.readonly ? 'readonly' : e.message)); } };
          await t('transfer', () => transfer(i, true, cid)); await t('pullTo', () => pullTo(Object.assign({}, i, { charId: null }), cid));
          await t('setLock', () => setLock(i, true)); await t('postmaster', () => pullFromPostmaster({ id: '0', hash: 9101, qty: 1, charId: cid, name: 'x' }));
          await t('makeRoom', () => pmEnsureRoom(cid, i.hash, true, true).then(r => { if (r && r.err) throw Object.assign(new Error(r.err), { readonly: /in-game changes are off/i.test(r.err) }); }));
          await t('equip', () => bungieAction('/Destiny2/Actions/Items/EquipItem/', { itemId: inv, characterId: cid, membershipType: 3 }));
          await t('raw', () => bungie('/Destiny2/Actions/Items/TransferItem/', { itemId: inv }));
          return out; }""", [INV, 'w1'])
        check(all(x.endswith('readonly') or 'makeRoom' in x for x in direct), 'setting off: transfer, pullTo, lock, Postmaster pull, equip and a raw dispatch all refuse %s' % direct)
        check(SENT() == s0 and len(W['actions']) == a0, 'setting off: zero mutation requests left the page (%d)' % (SENT() - s0))
        # cross tab: another tab turns it on, this tab follows (class gone); then on: exactly one transfer and one lock
        pg2 = await ctx.new_page(); await pg2.goto(BASE + 'manifest.webmanifest')
        await pg2.evaluate("o => { const v = JSON.parse(localStorage.getItem('gameChanges')); v.owners[o].on = true; localStorage.setItem('gameChanges', JSON.stringify(v)); }", OWNER)
        await pg.wait_for_timeout(500)
        check(not await pg.evaluate("document.documentElement.classList.contains('gc-ro')"), 'turned on in another tab: this tab is no longer read only')
        a1 = len(W['actions'])
        await pg.evaluate("s => document.querySelector(s).click()", row('vault', INV)); await pg.wait_for_function("/Sent .* to the vault/.test(document.body.innerText)", timeout=15000)
        tr = [x for x in W['actions'][a1:] if 'TransferItem' in x[0]]
        check(len(tr) == 1 and where(INV) == 'vault', 'setting on: To vault sends exactly one TransferItem %s' % [x[0] for x in W['actions'][a1:]])
        a2 = len(W['actions'])
        await pg.wait_for_selector(row('lock', INV2), state='attached')
        await pg.evaluate("s => document.querySelector(s).click()", row('lock', INV2)); await pg.wait_for_timeout(800)
        check([x[0] for x in W['actions'][a2:]] == ['/Destiny2/Actions/Items/SetLockState/'], 'setting on: Lock sends exactly one SetLockState %s' % [x[0] for x in W['actions'][a2:]])
        # stale control: drawn while on, the setting goes off in this tab without an event; the click sends nothing
        await pg.evaluate("o => { const v = JSON.parse(localStorage.getItem('gameChanges')); v.owners[o].on = false; localStorage.setItem('gameChanges', JSON.stringify(v)); }", OWNER)
        s1, a3 = SENT(), len(W['actions'])
        await pg.evaluate("s => document.querySelector(s).click()", row('lock', INV2)); await pg.wait_for_timeout(600)
        check(SENT() == s1 and len(W['actions']) == a3, 'stale Lock button after the setting went off: nothing sent')
        await pg2.close(); await ctx.close()
        # account switching: B read only, A on, in one browser; the guard follows the signed-in account
        ctx, pg = await fresh('vault.html', '#vList [data-roll="%s"]' % INV2, "localStorage.setItem('gameChanges', JSON.stringify({v: 1, legacy: {perks: null, set: 1}, owners: {'B2:77': {on: false, src: 'user', at: 1}}}));")
        check(await pg.evaluate("[gameChangesOn(), document.documentElement.classList.contains('gc-ro')]") == [True, False], 'account A: on, not read only')
        W['acct'] = 'B'
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'TB2', exp:Date.now()+3600e3, bnetId:'B2'})); sessionStorage.clear()")
        await pg.reload(); await pg.wait_for_selector('#vList [data-roll]', timeout=30000); await pg.wait_for_timeout(500)
        s2 = SENT()
        r = await pg.evaluate("id => { const i = state.items.find(x => x.id === id); return setLock(i, true).then(() => 'sent', e => e.readonly ? 'readonly' : e.message); }", INV2)
        check(await pg.evaluate("[localStorage.getItem('acctOwner'), document.documentElement.classList.contains('gc-ro')]") == ['B2:77', True] and r == 'readonly' and SENT() == s2, 'account B (read only): read only class, a lock refused, nothing sent (%s)' % r)
        W['acct'] = 'A'
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'TA1', exp:Date.now()+3600e3, bnetId:'B1'})); sessionStorage.clear()")
        await pg.reload(); await pg.wait_for_selector('#vList [data-roll]', timeout=30000); await pg.wait_for_timeout(500)
        check(await pg.evaluate("[localStorage.getItem('acctOwner'), gameChangesOn(), document.documentElement.classList.contains('gc-ro')]") == [OWNER, True, False], 'back on account A: its own setting (on) is kept')
        await ctx.close()
        # ================= every write is bound to the account that started it =================
        B_ON = "localStorage.setItem('gameChanges', JSON.stringify({v: 1, legacy: {perks: null, set: 1}, owners: {'%s': {on: true, src: 'user', at: 1}, 'B2:77': {on: true, src: 'user', at: 1}}}));" % OWNER
        TO_B = "localStorage.setItem('auth', JSON.stringify({token:'TB2', exp:Date.now()+3600e3, bnetId:'B2'})); localStorage.setItem('acctOwner', 'B2:77'); accountReset('switch');"
        THROTTLE = (36, 'Too many requests. Please try again in a moment.')
        async def retry_case(switch_js, label, want):
            ctx, pg = await fresh('vault.html', '#vList [data-roll="%s"]' % INV2, B_ON)
            n = len(W['actions']); W['fail'] = {n + 1: THROTTLE}
            r = await pg.evaluate("""async ([id, sw]) => { const i = state.items.find(x => x.id === id);
              // the change comes during the wait before the retry, however slow the page is: Bungie's first answer (the throttle
              // refusal) is in and the page has just set its 350 ms retry timer (core.js throttleWait). No such timer = no change.
              const rf = window.fetch, rt = window.setTimeout; let answered = false, go; const waiting = new Promise(r => { go = r; });
              window.fetch = function (u){ const q = rf.apply(this, arguments); if (String(u && u.url || u).includes('/Actions/')) q.then(() => { answered = true; }, () => {}); return q; };
              window.setTimeout = function (f, ms){ if (answered && ms === 350) go(); return rt.apply(this, arguments); };
              const p = setLock(i, true).then(() => 'sent', e => e.stale ? 'stale' : e.readonly ? 'readonly' : e.message);
              await Promise.race([waiting, p]); window.fetch = rf; window.setTimeout = rt; eval(sw); return p; }""", [INV2, switch_js])
            sent = W['actions'][n:]; W['fail'] = {}
            check(r in want and len(sent) == (1 if 'sent' not in want else 2), 'throttle retry, %s: %s, %d request(s) sent %s' % (label, r, len(sent), [x[0] for x in sent]))
            await ctx.close()
        await retry_case(TO_B, 'another account (its setting on) signs in during the wait: the retry is not sent with its token', ('stale',))
        await retry_case("localStorage.removeItem('auth'); accountReset('signout');", 'sign out during the wait: the retry is not sent', ('stale', 'Sign in with Bungie first (top right).'))
        await retry_case("localStorage.setItem('auth', JSON.stringify({token:'TA2', exp:Date.now()+3600e3, bnetId:'B1'}));", 'same account renews its token during the wait: the retry goes through', ('sent',))
        # the token's Bungie id and acctOwner disagree (another account's token, this tab not resolved yet): no write
        ctx, pg = await fresh('vault.html', '#vList [data-roll="%s"]' % INV2, B_ON)
        n = len(W['actions']); s5 = SENT()
        r = await pg.evaluate("""async id => { const i = state.items.find(x => x.id === id);
          localStorage.setItem('auth', JSON.stringify({token:'TB2', exp:Date.now()+3600e3, bnetId:'B2'}));   // acctOwner still names account A (on)
          const a = await setLock(i, true).then(() => 'sent', e => e.readonly ? 'readonly' : e.message);
          const b = await bungie('/Destiny2/Actions/Items/SetLockState/', { itemId: id }).then(() => 'sent', e => e.readonly ? 'readonly' : e.message);
          return [gameChangesOn(), historyVisible(), a, b]; }""", INV2)
        check(r == [False, False, 'readonly', 'readonly'] and len(W['actions']) == n and SENT() == s5, 'token of account B while acctOwner is still A (A on): not authorized, nothing sent %s' % r)
        await ctx.close()
        # a sign-in without a Bungie id (or an empty one): reads keep working, no write is authorized
        for label, tok in (('missing', "{token:'TX', exp:Date.now()+3600e3}"), ('empty', "{token:'TX', exp:Date.now()+3600e3, bnetId:''}")):
            ctx, pg = await fresh('vault.html', '#vList [data-roll="%s"]' % INV2, B_ON)
            n = len(W['actions']); s6 = SENT()
            r = await pg.evaluate("""async ([id, tok]) => { const i = state.items.find(x => x.id === id);
              localStorage.setItem('auth', JSON.stringify(eval('(' + tok + ')')));   // acctOwner still names account A (on)
              const a = await setLock(i, true).then(() => 'sent', e => e.readonly ? 'readonly: ' + e.message : e.message);
              const b = await bungie('/Destiny2/Actions/Items/SetLockState/', { itemId: id }).then(() => 'sent', e => e.readonly ? 'readonly' : e.message);
              const c = await bungieAction('/Destiny2/Actions/Items/TransferItem/', { itemId: id }).then(() => 'sent', e => e.readonly || e.stale ? 'refused' : e.message);   // the binding (needs the id) refuses first
              const read = await bungie('/Destiny2/3/Profile/42/?components=100').then(r => !!r, e => e.message);
              return [auth.valid(), historyVisible(), gameChangesOn(), a, b, c, read]; }""", [INV2, tok])
            check(r[0] is True and r[1] is True and r[2] is False and r[3].startswith('readonly: Sign in again') and r[4] == 'readonly' and r[5] == 'refused' and r[6] is True,
                  'sign-in with a %s Bungie id: reads still work (history visible, profile read), every write refused %s' % (label, r))
            check(len(W['actions']) == n and SENT() == s6, 'sign-in with a %s Bungie id: zero mutation requests left the page' % label)
            await ctx.close()
        # another account signs in while the material cost confirmation is open: the mod is not sent
        ctx, pg = await fresh('vault.html', '#vList [data-roll="%s"]' % ARM, B_ON)
        await open_card(pg, '#vList [data-roll="%s"]' % ARM)
        await jclick(pg, '#rollPop [data-modpick]'); await pg.wait_for_selector('#rollPop [data-modset*="|9116|"]', timeout=15000)
        n = len(W['actions'])
        await jclick(pg, '#rollPop [data-modset*="|9116|"]'); await pg.wait_for_selector('#rollPop [data-pendapply="mods"]', timeout=15000)
        await jclick(pg, '#rollPop [data-pendapply="mods"]'); await pg.wait_for_selector('.uic #uicOk', timeout=15000)
        await pg.evaluate("() => { %s }" % TO_B); await pg.click('#uicOk'); await pg.wait_for_timeout(1500)
        st = await pg.evaluate("(document.querySelector('#rollPop .rp-modst') || {}).textContent || document.getElementById('status').textContent")
        # the copy is read again after the confirmation (no longer readable for the reset account) or the ticket stops it
        check(len(W['actions']) == n and ('account changed' in st or 'Failed' in st), 'another account signs in during the confirmation: refused, nothing sent (%s)' % st)
        await ctx.close()

        # Characters page: equip and moves refuse while off (dispatch and handler)
        ctx, pg = await fresh('character.html', '.ctile', '')
        await pg.evaluate(OFF_JS)
        s3 = SENT()
        r = await pg.evaluate("bungieAction('/Destiny2/Actions/Items/EquipItem/', { itemId: '%s', characterId: 'w1', membershipType: 3 }).then(() => 'sent', e => e.readonly ? 'readonly' : e.message)" % INV2)
        check(r == 'readonly' and SENT() == s3 and await pg.evaluate("document.documentElement.classList.contains('gc-ro')"), 'Characters, setting off: equip refused at dispatch, nothing sent (%s)' % r)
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
        await pg.click('#mApply'); await pg.wait_for_selector('.uic #uicOk'); await pg.click('#uicOk'); await pg.wait_for_function("/Mods applied/.test(document.body.innerText)", timeout=20000)
        check(len(INS()) - n4 == 1 and plugat(ARM, 3) == 9000, 'Armor Triage, setting on: exactly one InsertSocketPlugFree')
        await pg.wait_for_timeout(1500); await detail()
        await pg.evaluate(OFF_JS); await pg.wait_for_timeout(500)
        ro = await pg.evaluate("[document.querySelector('#dMods [data-slot=\"3\"]').disabled, !!document.getElementById('mOff'), !!document.getElementById('mApply'), document.querySelector('#dMods').previousElementSibling.querySelector('small').textContent]")
        check((not ro[0]) and ro[1] and not ro[2] and ro[3] == 'preview only: nothing is sent', 'Armor Triage, setting off: the open piece turns to preview only at once (05L: still inspectable, nothing can be sent) %s' % ro)
        # bulk run with the setting off: refused before anything; on, then turned off after the first write: stops there
        await pg.evaluate("closeArmor(); state.picked = new Set(['3104000000', '3204000000'])")
        s4 = SENT()
        await pg.evaluate("document.getElementById('bulkVault').click()"); await pg.wait_for_timeout(500)
        check(SENT() == s4 and 'In-game changes are off' in await pg.evaluate("document.getElementById('status').textContent"), 'Armor bulk To vault, setting off: refused, nothing sent')
        await pg.evaluate(ON_JS)
        # a browser without Web Locks (setting on): a run says why once, before its first item
        await pg.evaluate("Object.defineProperty(navigator, 'locks', { get: () => undefined, configurable: true }); setStatus(''); 0"); s4b = SENT()
        await pg.evaluate("document.getElementById('bulkVault').click()"); await pg.wait_for_timeout(500)
        said = await pg.evaluate("document.getElementById('status').textContent")
        check(SENT() == s4b and said.count('cannot change items safely') == 1 and 'failed' not in said, 'Armor bulk To vault without Web Locks: said once, nothing tried (%s)' % said.strip()[:90])
        await pg.evaluate("setStatus(''); 0"); await pg.evaluate("(async () => { await pullFromPostmaster({ id: '0', hash: 9101, qty: 1, charId: 'w1', name: 'x' }).catch(e => { window.__pm = [!!e.readonly, !!e.ambiguous]; }); })()")
        check(await pg.evaluate("window.__pm") == [True, False] and SENT() == s4b, 'and a Postmaster pull is Not sent, never unknown')
        await pg.evaluate("delete navigator.locks; 0")
        check(await pg.evaluate("writeWhy()") == '', 'with Web Locks again nothing is in the way')
        for iid in ('3104000000', '3204000000'):
            for a in ARMOR:
                if a[0] == iid: a[4] = 'inv'
        await pg.evaluate("""() => { ['3104000000', '3204000000'].forEach(id => { const i = byId(id); if (i){ i.charId = 'w1'; i.equipped = false; } });
          const orig = window.__origBungie = window.bungie; window.bungie = async (...a) => { const r = await orig(...a); if (String(a[0]).includes('/Actions/')) setGameChanges('%s', false, 'user'); return r; }; }""" % OWNER)
        a5 = len(W['actions'])
        await pg.evaluate("document.getElementById('bulkVault').click()"); await pg.wait_for_function("/Stopped: in-game changes are off/.test(document.getElementById('status').textContent)", timeout=15000)
        sent5 = [x[1]['itemId'] for x in W['actions'][a5:]]
        check(sent5 == ['3104000000'], 'Armor bulk To vault: turned off after the first write, the run stops; exactly one sent %s' % sent5)
        # the same run, another account (its setting on) signs in after the first write: the run stops there
        for iid in ('3104000000', '3204000000'):
            for a in ARMOR:
                if a[0] == iid: a[4] = 'inv'
        await pg.evaluate("""() => { window.bungie = window.__origBungie || window.bungie; setGameChanges('%s', true, 'user');
          const g = JSON.parse(localStorage.getItem('gameChanges')); g.owners['B2:77'] = { on: true, src: 'user', at: 1 }; localStorage.setItem('gameChanges', JSON.stringify(g));
          state.picked = new Set(['3104000000', '3204000000']); ['3104000000', '3204000000'].forEach(id => { const i = byId(id); if (i){ i.charId = 'w1'; i.equipped = false; } });
          const orig = window.__origBungie; window.bungie = async (...a) => { const r = await orig(...a); if (String(a[0]).includes('/Actions/')){ %s } return r; }; }""" % (OWNER, TO_B.replace("accountReset('switch');", "accountReset('switch'); state.acct = { membershipType: 3, membershipId: '77' };")))
        a6 = len(W['actions'])
        await pg.evaluate("document.getElementById('bulkVault').click()"); await pg.wait_for_function("/Stopped: in-game changes are off or the signed-in account changed/.test(document.getElementById('status').textContent)", timeout=15000)
        sent6 = [x[1]['itemId'] for x in W['actions'][a6:]]
        check(sent6 == ['3104000000'], 'Armor bulk To vault: another account signs in after the first write, the run stops; exactly one sent %s' % sent6)
        await ctx.close()
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
