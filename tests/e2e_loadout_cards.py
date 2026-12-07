"""Task 05C: compact, collapsible loadout cards on the Loadouts page (My builds, Imported templates, archived builds,
in-game loadout details). Fixtures only, Bungie mocked, real http origin (tests/localserver.py).
Covers: collapsed by default; what stays visible (name, class, source, gear icons, ownership, stat targets, Bungie
stats, mod count, actions); long imported notes kept out of the compact view and shown in full when opened; several
builds; Expand all / Collapse all per section; the choice remembered locally and kept across a refresh and a reload;
archived builds; in-game slot details; Edit and Export from a collapsed card; stored notes never cut; phone layout."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from playwright.async_api import async_playwright

SUB, K, E, P, HELM, ARMS, CHEST, LEGS, CLS = 3284755031, 1498876634, 2465295065, 953998645, 3448274439, 3551918588, 14239492, 20886954, 1585787867
lite = {}
def d(h, n, t, it, tier, b, c=3): lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
d(1001, "Dawnblade", "Solar Subclass", 16, 5, SUB, 2)
d(2001, "Fatebringer", "Hand Cannon", 3, 5, K); d(2002, "Riptide", "Fusion Rifle", 3, 5, E); d(2003, "Gjallarhorn", "Rocket Launcher", 3, 6, P)
d(3001, "Warlock Helm", "Helmet", 2, 5, HELM, 2); d(3006, "Sunbracers", "Gauntlets", 2, 6, ARMS, 2); d(3003, "Warlock Robes", "Chest Armor", 2, 5, CHEST, 2)
d(3004, "Warlock Boots", "Leg Armor", 2, 5, LEGS, 2); d(3005, "Warlock Bond", "Warlock Bond", 2, 5, CLS, 2)
PLUG = {5001: ("Well of Radiance", "warlock.solar.supers"), 5002: ("Heat Rises", "warlock.solar.aspects"), 5003: ("Ember of Torches", "shared.solar.fragments"), 6001: ("Weapons Mod", "enhancements.v2_head"), 6002: ("Shader", "shader")}
inst = {}; sockets = {}
def it(h, iid, b, plugs=None):
    inst[iid] = {"primaryStat": {"value": 550}, "gearTier": 4}
    if plugs: sockets[iid] = {"sockets": [{"plugHash": x, "isEnabled": True} for x in plugs]}
    return {"itemHash": h, "itemInstanceId": iid, "bucketHash": b, "state": 0}
def profile():
    eq = [it(1001, "SUB1", SUB, [5001, 5002, 5003]), it(2001, "K1", K), it(2002, "E1", E), it(2003, "P1", P), it(3001, "WH", HELM, [6001, 6002]), it(3006, "WA", ARMS), it(3003, "WC", CHEST), it(3004, "WL", LEGS), it(3005, "WB", CLS)]
    return {"profile": {"data": {"userInfo": {"bungieGlobalDisplayName": "Fixture", "bungieGlobalDisplayNameCode": 7}}}, "profileInventory": {"data": {"items": []}},
            "characters": {"data": {"w1": {"characterId": "w1", "classType": 2, "light": 551, "dateLastPlayed": "2026-11-28T00:00:00Z", "stats": {"11": 120}}}},
            "characterEquipment": {"data": {"w1": {"items": eq}}}, "characterInventories": {"data": {"w1": {"items": []}}},
            "characterLoadouts": {"data": {"w1": {"loadouts": [{"nameHash": 91, "colorHash": 0, "iconHash": 0, "items": [{"itemInstanceId": "SUB1", "plugItemHashes": [5001, 5002, 5003]}, {"itemInstanceId": "K1", "plugItemHashes": []}]}]}}},
            "itemComponents": {"instances": {"data": inst}, "sockets": {"data": sockets}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
errors = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)
REQS = []
LONG = ('Gameplay plan: open with Well, keep Heat Rises up, swap to the fusion for the boss. ' * 60)[:4000]

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 1000})
        async def route(rt):
            u = rt.request.url
            REQS.append(u)
            if '127.0.0.1' in u: return await rt.continue_()
            if '/Manifest/DestinyInventoryItemDefinition/' in u:
                h = int(u.rstrip('/').split('/')[-1]); n, c = PLUG.get(h, ('Plug %d' % h, ''))
                body = ok({"displayProperties": {"name": n, "icon": "/p.png"}, "plug": {"plugCategoryIdentifier": c}})
            elif '/Manifest/DestinyLoadoutNameDefinition/' in u: body = ok({"name": "Raid DPS"})
            elif '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": "Weapons"}})
            elif '/Manifest/Destiny' in u: body = ok({})
            elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
            elif '/c/lite.json' in u: body = lite
            elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42", "bungieNetUser": {"membershipId": "B1", "cachedBungieGlobalDisplayName": "Fixture", "cachedBungieGlobalDisplayNameCode": 7}})
            elif '/Profile/' in u: body = ok(profile())
            elif u.endswith('.png'): return await rt.fulfill(body=b'')
            else: return await rt.abort()
            await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); perr = []; pg.on('pageerror', lambda e: perr.append(str(e)))
        pg.on('dialog', lambda dg: asyncio.ensure_future(dg.accept()))
        await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
        await pg.goto(URL); await pg.wait_for_selector('#loEquipped .lt', timeout=20000); await pg.wait_for_timeout(600)
        # several builds: two owned, one archived, one imported template with long notes, subclass plugs and mods
        await pg.evaluate("""(async () => {
          const st = Loadouts.store(), acct = { membershipType: 3, membershipId: '42' };
          const eq = Loadouts.fromEquipped(state.snap, 'w1', { plugCategoryOf: plugCat, account: acct, name: 'Solar Well' });
          eq.stats.targets.Weapons = { min: 100, priority: 1 };
          await st.save('B1:42', eq, { mode: 'new' });
          const two = Loadouts.clone(eq, { name: 'Second build' }); two.notes = 'short note'; await st.save('B1:42', two, { mode: 'new' });
          const arch = await st.save('B1:42', Loadouts.clone(eq, { name: 'Old build' }), { mode: 'new' });
          await st.archive('B1:42', arch.id, true, arch.rev);
          const tpl = Loadouts.normalize({ schema: 'd2rc.loadout', form: 'template', name: 'Imported raid plan', cls: 2, notes: %s, tags: ['Raid'],
            subclass: { hash: 1001, super: 5001, aspects: [5002], fragments: [5003], plugs: [{ socket: 2, hash: 5001 }] }, items: [{ slot: 'kinetic', hash: 2001, plugs: [] }, { slot: 'arms', hash: 3006, plugs: [] }],
            mods: [6001, 6001], stats: { targets: { Grenade: { min: 150, priority: 1 }, Health: { min: 100, priority: 2 } } }, provenance: { source: 'import-dim', format: 'dimurl' } });
          await st.save('B1:42', tpl, { mode: 'new' });
          await loadBuilds(acctTicket()); render();
        })()""" % json.dumps(LONG))
        await pg.wait_for_timeout(400)
        cards = pg.locator('#loMine .lorow, #loImported .lorow')
        check(await cards.count() == 3 and await pg.locator('.lorow.open').count() == 0, 'several builds, all collapsed by default (archived hidden)')
        check(not await pg.locator('.lorow[data-build] .lo-more').first.is_visible() and LONG[:60] not in await pg.inner_text('#loImported'), 'long imported notes are not in the compact view')
        imp = await pg.inner_text('#loImported')
        check('Imported raid plan' in imp and 'Warlock' in imp and 'DIM import' in imp and 'You own 2 of 2' in imp and 'Grenade ≥ 150' in imp and '2 armor mods' in imp and 'Notes' in imp, 'compact template: name, class, source, ownership, stat targets, mod count, a Notes marker')
        mine = await pg.inner_text('#loMine')
        check('Solar Well' in mine and 'Protects 9 items' in mine and 'Weapons ≥ 100' in mine and 'Equipped snapshot from Bungie' in mine, 'compact owned build: protection, stat target and Bungie stats visible')
        check(await pg.locator('#loMine .lorow').first.locator('.lt').count() >= 9, 'gear icons visible when collapsed')
        acts = await pg.eval_on_selector_all('#loImported .lorow [data-bact]', 'e=>e.filter(x=>x.offsetParent).map(x=>x.dataset.bact)')
        check(acts == ['apply', 'opt', 'cmp', 'edit', 'export', 'dup', 'arch', 'del'], 'Apply (05E), Optimize, Compare (05D), Edit, Export, Duplicate, Archive, Delete visible on a collapsed card %s' % acts)
        hs = await pg.eval_on_selector_all('#loMine .lorow, #loImported .lorow', 'e=>e.map(x=>Math.round(x.getBoundingClientRect().height))')
        check(max(hs) < 300 and abs(hs[-1] - hs[0]) < 120, 'cards stay compact, the long-notes card included %s' % hs)
        await pg.screenshot(path='/home/claude/tests/loadout_cards_collapsed.png', full_page=True)

        # open one card: everything it held back
        await pg.click('#loImported .lorow [data-lotoggle]'); await pg.wait_for_timeout(100)
        more = await pg.inner_text('#loImported .lorow .lo-more')
        check(LONG[-80:].strip() in more.replace('\n', ' ') and len(LONG) == 4000, 'opened: the full 4,000 character notes')
        check('Well of Radiance' in more and 'Heat Rises' in more and 'Ember of Torches' in more and '2× Weapons Mod' in more and 'Grenade 150+' in more and 'Sunbracers' in more, 'opened: super, aspects, fragments, mods, stat goals and every piece')
        sg = await pg.evaluate("[...document.querySelectorAll('#loImported .lorow .lo-sub .lo-sg')].map(r => [r.querySelector('.lbl').textContent, r.querySelector('.lo-sgl').textContent.trim()])")
        gd_ = dict(sg)
        check(gd_.get('Super') == 'Well of Radiance' and gd_.get('Aspects') == 'Heat Rises' and gd_.get('Fragments') == 'Ember of Torches', '05L: subclass choices are grouped (Super, Aspects, Fragments) %s' % sg)
        pw = await pg.evaluate("({ sub: state.snap.items['SUB1'].power, kin: state.snap.items['K1'].power, pw: [...document.querySelectorAll('.lt[data-roll=SUB1] .pw')].length })")
        check(pw['sub'] == 0 and pw['kin'] == 550 and pw['pw'] == 0, '05L: Bungie sends a power value for the subclass; the read keeps it at 0 and no power badge is drawn, weapons keep theirs %s' % pw)
        head = await pg.evaluate("window.rollHtmlFor('SUB1', 1001).then(h => { const d = document.createElement('div'); d.innerHTML = h; const x = d.querySelector('.rp-head'); return x ? x.textContent : ''; })")
        check(head and 'Power' not in head, '05L: the subclass roll card shows no Power number %r' % head)
        check(await pg.get_attribute('#loImported .lorow [data-lotoggle]', 'aria-expanded') == 'true', 'chevron says expanded')
        key = await pg.get_attribute('#loImported .lorow', 'data-lokey')
        check(json.loads(await pg.evaluate("localStorage.getItem('loOpen')"))['owners']['B1:42'].get(key) == 1, 'the choice is remembered locally, under this account (loOpen)')
        rec = await pg.evaluate("(async () => Object.values((await cacheGet('loadouts:B1:42')).builds).find(b => b.name === 'Imported raid plan').notes)()")
        check(rec == LONG, 'stored notes are never cut by the card')
        await pg.screenshot(path='/home/claude/tests/loadout_cards_open.png', full_page=True)

        # refresh and reload keep it
        await pg.evaluate("scan({ silent: true })"); await pg.wait_for_timeout(900)
        check(await pg.locator('#loImported .lorow.open').count() == 1 and await pg.locator('#loMine .lorow.open').count() == 0, 'an inventory refresh keeps open and closed cards as they were')
        await pg.reload(); await pg.wait_for_selector('#loImported .lorow', timeout=20000); await pg.wait_for_timeout(500)
        check(await pg.locator('#loImported .lorow.open').count() == 1 and await pg.is_visible('#loImported .lorow .lo-more'), 'and a reload')

        # Expand all / Collapse all per section
        await pg.click('#loMine [data-loall="open"]'); await pg.wait_for_timeout(100)
        check(await pg.locator('#loMine .lorow.open').count() == 2 and await pg.locator('#loImported .lorow.open').count() == 1, 'Expand all opens every card of My builds only')
        await pg.click('#loImported [data-loall="close"]'); await pg.wait_for_timeout(100)
        check(await pg.locator('#loImported .lorow.open').count() == 0 and await pg.locator('#loMine .lorow.open').count() == 2, 'Collapse all closes the Imported templates only')
        await pg.click('#loMine [data-loall="close"]'); await pg.wait_for_timeout(100)
        check(await pg.locator('.lorow.open').count() == 0 and not json.loads(await pg.evaluate("localStorage.getItem('loOpen')"))['owners'].get('B1:42'), 'Collapse all everywhere: nothing open, nothing remembered as open')

        # archived builds are compact too
        await pg.check('#loArch'); await pg.wait_for_timeout(150)
        arch = pg.locator('#loMine .lorow.arch')
        check(await arch.count() == 1 and not await arch.locator('.lo-more').is_visible() and await arch.locator('[data-bact="arch"]').inner_text() == 'Restore', 'archived build: collapsed, Restore at hand')
        await pg.uncheck('#loArch')

        # actions work from a collapsed card
        await pg.locator('#loMine .lorow', has_text='Second build').locator('[data-bact="edit"]').click(); await pg.wait_for_selector('#leName')
        check(await pg.input_value('#leName') == 'Second build', 'Edit opens from a collapsed card')
        await pg.click('#leCancel'); await pg.wait_for_timeout(100)
        await pg.locator('#loMine .lorow', has_text='Second build').locator('[data-bact="export"]').click(); await pg.wait_for_selector('#lxJson')
        check('short note' not in await pg.inner_text('#lxJson'), 'Export opens from a collapsed card (notes still opt in)')
        await pg.click('#lxClose')

        # in-game loadout details
        await pg.click('#loGame [data-gslot="0"]'); await pg.wait_for_selector('#loGameDetail')
        check(not await pg.is_visible('#loGameDetail .lo-more') and await pg.locator('#loGameDetail .lt').count() >= 2, 'in-game slot details: compact (gear shown, details closed)')
        await pg.click('#loGameDetail [data-lotoggle]'); await pg.wait_for_timeout(100)
        gd = await pg.inner_text('#loGameDetail .lo-more')
        check('Heat Rises' in gd and 'Fatebringer' in gd, 'in-game slot details open on demand (aspects, pieces)')
        check('[object' not in await pg.evaluate("document.querySelector('main').textContent"), 'source line reads as text (no raw objects)')

        # preferences are per account: another account's choice opens nothing here; keyboard and aria-controls
        await pg.evaluate("(() => { const k = document.querySelector('#loMine .lorow').dataset.lokey; localStorage.setItem('loOpen', JSON.stringify({ v: 2, owners: { 'B2:77': { [k]: 1 } } })); renderMine(); })()")
        check(await pg.locator('#loMine .lorow.open').count() == 0, "another account's expansion choice never opens a card here")
        await pg.focus('#loMine .lorow [data-lotoggle]'); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(100)
        ac = await pg.get_attribute('#loMine .lorow [data-lotoggle]', 'aria-controls')
        check(await pg.locator('#loMine .lorow.open').count() == 1 and await pg.is_visible('#' + ac) and await pg.get_attribute('#' + ac, 'role') == 'region', 'keyboard opens a card; the chevron controls its labelled details region')
        lo = json.loads(await pg.evaluate("localStorage.getItem('loOpen')"))['owners']
        check(set(lo) == {'B1:42', 'B2:77'} and len(lo['B2:77']) == 1, 'each account keeps its own choices')
        await pg.keyboard.press('Enter'); await pg.wait_for_timeout(100)

        # phone
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(300)
        check(await pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), 'phone: no sideways scroll')
        vis = await pg.evaluate("[...document.querySelectorAll('#loMine .lorow [data-bact], #loMine .lorow [data-lotoggle]')].every(x => { const r = x.getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth + 1; })")
        check(vis, 'phone: chevrons and every action button on screen')
        await pg.click('#loMine .lorow [data-lotoggle]'); await pg.wait_for_timeout(100)
        check(await pg.locator('#loMine .lorow.open').count() == 1, 'phone: a card opens')
        await pg.screenshot(path='/home/claude/tests/loadout_cards_phone.png', full_page=True)
        check(not [u for u in REQS if '/Actions/' in u], 'no item action request (cards and details are read only)')
        check(not perr, 'no page errors %s' % perr[:2])
        await b.close()
    srv.shutdown()
    print('errors', errors)
asyncio.run(main())
