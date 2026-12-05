# 05J phone widths: the full weapon, armor and lookup detail panels and the page header, measured as rendered (not read from CSS).
# Synthetic fixtures only: the data sections of e2e_detail.py (weapon) and e2e_armor2.py (armor) with long labels and an origin column.
import json, asyncio, os, sys
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
def data(name):
    ns = {}; exec(open(os.path.join(HERE, name), encoding='utf-8').read().split('async def main')[0], ns); return ns
W, A, M = data('e2e_detail.py'), data('e2e_armor2.py'), data('e2e_mods.py')   # M: armor with mod sockets and an energy line
H = W['H']; ORIGIN = 700001
W['names'][ORIGIN] = 'Field-Tested Origin Trait With A Long Name'
W['lite'][str(ORIGIN)] = {"displayProperties": {"name": W['names'][ORIGIN], "icon": "/p.png"}, "itemTypeDisplayName": "Origin Trait", "itemType": 19}
W['full'][ORIGIN] = {"hash": ORIGIN, "displayProperties": W['lite'][str(ORIGIN)]['displayProperties'], "itemTypeDisplayName": "Origin Trait", "plug": {"plugCategoryIdentifier": "origins"}, "investmentStats": []}
sockets = W['full'][H]['sockets']['socketEntries']; sockets.append({"reusablePlugSetHash": 505}); W['plugsets'][505] = [ORIGIN]
W['full'][H]['sockets']['socketCategories'][1]['socketIndexes'].append(len(sockets) - 1)
for items in (W['prof']['itemComponents']['sockets']['data'].values()): items['sockets'].append({"plugHash": ORIGIN, "isVisible": True})
A['lite']['5']['displayProperties']['name'] = 'Wild Anthem Cloak of the Extraordinarily Long Name'
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:400]))
    if not c: errs.append(m)
# what sticks out of the panel (or the page) without a scroll area of its own to reach it
MEASURE = """sel => { const root = document.querySelector(sel); if (!root) return {missing: sel};
  const vw = document.documentElement.clientWidth, rr = root.getBoundingClientRect(), right = Math.min(vw, rr.right), left = Math.max(0, rr.left), out = [];
  for (const e of root.querySelectorAll('*')) { const r = e.getBoundingClientRect(); if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') continue;
    if (r.right <= right + 1 && r.left >= left - 1) continue;
    let p = e.parentElement, scroll = false; while (p && p !== root) { const o = getComputedStyle(p).overflowX; if ((o === 'auto' || o === 'scroll') && p.getBoundingClientRect().right <= right + 1) { scroll = true; break; } p = p.parentElement; }
    if (!scroll) out.push((e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.className.baseVal === undefined ? e.className : e.className.baseVal).trim().split(' ').join('.')) + ' ' + Math.round(r.left) + '..' + Math.round(r.right) + ' of ' + Math.round(right)); }
  const hidden = [...root.querySelectorAll('*')].concat(root).filter(e => { const s = getComputedStyle(e); return (s.overflowX === 'hidden' || s.overflowX === 'clip') && e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 40 && s.textOverflow !== 'ellipsis'; }).map(e => 'clips: ' + (e.id ? '#' + e.id : e.className));
  const own = [root, ...root.querySelectorAll('*')].filter(e => ['auto', 'scroll'].includes(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 2).map(e => (e.id ? '#' + e.id : String(e.className)) + ' ' + e.scrollWidth + '>' + e.clientWidth);
  return {out: out.slice(0, 8), n: out.length, hidden: hidden.slice(0, 4), scrollers: own.slice(0, 6), doc: document.documentElement.scrollWidth - vw}; }"""
CLOSE = """sel => { const b = document.querySelector(sel); if (!b) return {missing: true}; const r = b.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return {inside: r.left >= 0 && r.right <= document.documentElement.clientWidth && r.top >= 0 && r.bottom <= innerHeight, hit: top === b || b.contains(top), size: [Math.round(r.width), Math.round(r.height)]}; }"""
SIZES = [(320, 640), (375, 812), (390, 844), (440, 956), (956, 440), (768, 1024), (1440, 900)]
ok = W['ok']
def weapon_route(full_profile=True):
    async def route(rt):
        u = rt.request.url
        if '/Manifest/DestinyInventoryItemDefinition/' in u: body = ok(W['full'].get(int(u.rstrip('/').split('/')[-1]), {}))
        elif '/Manifest/DestinyPlugSetDefinition/' in u: body = ok({"reusablePlugItems": [{"plugItemHash": h, "currentlyCanRoll": True} for h in W['plugsets'].get(int(u.rstrip('/').split('/')[-1]), [])]})
        elif '/Manifest/DestinyStatGroupDefinition/' in u: body = ok(W['statgroup'])
        elif '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": W['statdefs'].get(int(u.rstrip('/').split('/')[-1]), "")}})
        elif 'Destiny2/Manifest' in u: body = ok({"version": "v3", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
        elif 'lite.json' in u: body = W['lite']
        elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42"})
        elif 'SearchDestinyPlayerByBungieName' in u: body = ok([{"membershipType": 3, "membershipId": "42", "crossSaveOverride": 0}])
        elif '/Profile/' in u: body = ok(W['prof'])
        elif 'voltron' in u: return await rt.fulfill(body=W['wl'], headers={"access-control-allow-origin": "*"})
        elif 'raw.githubusercontent' in u: return await rt.fulfill(body="", headers={"access-control-allow-origin": "*"})
        elif u.endswith(('.png', '.jpg')): return await rt.fulfill(body=b'')
        else: return await rt.continue_()
        await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
    return route
async def armor_route(rt):
    u = rt.request.url
    if '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": A['statn'][int(u.rstrip('/').split('/')[-1])]}})
    elif '/Manifest/DestinyInventoryItemDefinition/' in u: body = ok(A['full'].get(int(u.rstrip('/').split('/')[-1]), {}))
    elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json", "DestinyEquipableItemSetDefinition": "/common/sets.json"}}})
    elif 'lite.json' in u: body = A['lite']
    elif 'sets.json' in u: body = {"77": {"displayProperties": {"name": "Techsec"}, "setItems": [1]}}
    elif 'GetMembershipsForCurrentUser' in u: body = ok({'destinyMemberships': [{'membershipType': 3, 'membershipId': '42'}], 'primaryMembershipId': '42'})
    elif 'SearchDestinyPlayerByBungieName' in u: body = ok([{"membershipType": 3, "membershipId": "42", "crossSaveOverride": 0}])
    elif '/Profile/' in u: body = ok(A['prof'])
    elif u.endswith('.png'): return await rt.fulfill(body=b'')
    else: return await rt.continue_()
    await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
async def mods_route(rt):
    u = rt.request.url; last = u.rstrip('/').split('/')[-1]
    if '/Manifest/DestinyStatDefinition/' in u: body = ok({"displayProperties": {"name": M['statn'][int(last)]}})
    elif '/Manifest/DestinyPlugSetDefinition/' in u: body = ok({'reusablePlugItems': [{'plugItemHash': x} for x in {'300': [980, 970, 972, 999], '301': [981, 973], '302': [982, 971]}[last]]})
    elif '/Manifest/DestinyInventoryItemDefinition/' in u: body = ok(M['full'].get(int(last), {}))
    elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json", "DestinyEquipableItemSetDefinition": "/common/sets.json"}}})
    elif 'lite.json' in u: body = M['lite']
    elif 'sets.json' in u: body = {"79": {"displayProperties": {"name": "Reverie Dawn"}, "setItems": [20]}}
    elif 'GetMembershipsForCurrentUser' in u: body = ok({'destinyMemberships': [{'membershipType': 3, 'membershipId': '42'}], 'primaryMembershipId': '42'})
    elif 'SearchDestinyPlayerByBungieName' in u: body = ok([{"membershipType": 3, "membershipId": "42", "crossSaveOverride": 0}])
    elif '/Profile/' in u: body = ok(M['prof'])
    elif u.endswith('.png'): return await rt.fulfill(body=b'')
    else: return await rt.continue_()
    await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
PAGES = ['today.html', 'character.html', 'loadouts.html#loadouts', 'loadouts.html#optimizer', 'armor.html', 'index.html#settings', 'index.html#lookup', 'vendors.html', 'vault.html', 'shaders.html', 'tower.html', 'migrate.html']
HEADER = """() => { const h = document.getElementById('hdrTitle'), vw = document.documentElement.clientWidth;
  for (const id of ['btnPM', 'btnReload']){ const e = document.getElementById(id); if (e){ e.classList.remove('hidden'); e.style.display = 'inline-flex'; } }
  const s = document.getElementById('charSel'); if (s){ s.classList.remove('hidden'); s.innerHTML = '<option>Warlock Titan Hunter 2020</option>'; } document.body.classList.add('authed');
  const cut = [h, ...h.querySelectorAll('*')].some(e => e.clientWidth && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'none');
  const off = [...document.querySelectorAll('body > header button, body > header select')].filter(e => e.getClientRects().length && !e.closest('.acct-menu')).filter(e => { const r = e.getBoundingClientRect(); return r.left < 0 || r.right > vw + 1; }).map(e => e.id);
  const top = document.querySelector('.sn-top');
  return { title: h.innerText.trim(), cut, off, brandBar: top ? Math.round(top.getBoundingClientRect().height) : null, doc: document.documentElement.scrollWidth - vw }; }"""
STRESS = "document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '*{letter-spacing:.02em !important; word-spacing:.04em !important}'; document.head.appendChild(s); });"
ROOT = 'file:///home/claude/godroll-checker/'

async def panel(pg, label, size):
    sel = '#detail .dpanel' if await pg.locator('#detail .dpanel').count() else '.dpanel'
    m = await pg.evaluate(MEASURE, sel)
    check(not m.get('missing') and m['n'] == 0 and m['doc'] <= 1, '%s %dx%d: nothing sticks out of the panel or page' % (label, *size), m)
    check(not m.get('hidden'), '%s %dx%d: nothing is cut off by hidden overflow' % (label, *size), m.get('hidden'))
    c = await pg.evaluate(CLOSE, '#dClose')
    check(not c.get('missing') and c['inside'] and c['hit'], '%s %dx%d: the close button is on screen and nothing covers it' % (label, *size), c)
    if os.environ.get('SHOW'): print(label, size, json.dumps(m)[:900])

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-web-security'])
        for size in SIZES:
            vp = {'width': size[0], 'height': size[1]}
            # weapon: owned copy, then the theoretical preview
            c = await b.new_context(viewport=vp); await c.add_init_script(STRESS); pg = await c.new_page(); pe = []; pg.on('pageerror', lambda e: pe.append(str(e)))
            await pg.route('**/*', weapon_route())
            await pg.goto(ROOT + 'index.html')
            await pg.evaluate("localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','12345'); location.hash='#weapons'")
            await pg.fill('#bungieName', 'Dup#1234'); await pg.evaluate("document.getElementById('btnScan').click()")
            await pg.wait_for_selector('.card[data-open="b"]', timeout=60000)
            await pg.evaluate("(() => { const s = document.getElementById('charSel'); if (s){ s.classList.remove('hidden'); s.innerHTML = '<option>Warlock Titan Hunter 2020</option>'; } for (const id of ['btnPM','btnReload']){ const e = document.getElementById(id); if (e){ e.classList.remove('hidden'); e.style.display = 'inline-flex'; } } document.body.classList.add('authed'); document.querySelector('header').classList.add('pm-on'); })()"); await pg.wait_for_timeout(100)
            ctl = await pg.evaluate("(() => ['snBurger','charSel','btnPM','btnReload','btnStream','acctBtn'].filter(id => document.getElementById(id) && getComputedStyle(document.getElementById(id)).display !== 'none').map(id => { const r = document.getElementById(id).getBoundingClientRect(); return {id, ok: r.width > 20 && r.left >= 0 && r.right <= document.documentElement.clientWidth + 1}; }))()")
            if size[0] < 1024: check(all(c['ok'] for c in ctl) and len(ctl) >= 5, 'header %dx%d: every control is on screen' % size, ctl)
            if os.environ.get('SHOTS'): await pg.wait_for_timeout(300); await pg.screenshot(path='m_head_%d.png' % size[0], clip={'x': 0, 'y': 0, 'width': size[0], 'height': 140})
            t = await pg.evaluate("(() => { const h = document.getElementById('hdrTitle'); if (!h) return null; const x = h.lastElementChild || h; return { text: h.innerText.trim(), cut: [...h.querySelectorAll('*'), h].some(e => e.clientWidth && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'none'), w: Math.round(h.getBoundingClientRect().width) }; })()")
            check(t and not t['cut'] and 'Weapons' in t['text'], 'header %dx%d: the page title is readable' % size, t)
            if size[0] <= 560:
                st = await pg.evaluate("(() => { document.body.insertAdjacentHTML('beforeend', '<div id=\"sp\" style=\"height:2000px\"></div>'); window.scrollTo(0, 600); const h = document.querySelector('body > header').getBoundingClientRect(), t = document.querySelector('.toolbar'); const r = t && getComputedStyle(t).position === 'sticky' ? t.getBoundingClientRect() : null; const out = { header: Math.round(h.bottom), toolbar: r && Math.round(r.top) }; document.getElementById('sp').remove(); window.scrollTo(0, 0); return out; })()")
                check(st['toolbar'] is None or abs(st['toolbar'] - st['header']) <= 1, 'a stuck toolbar sits flush under the two row header %dx%d' % size, st)
                if os.environ.get('SHOTS') and size[0] == 390:
                    await pg.evaluate("document.body.insertAdjacentHTML('beforeend', '<div id=\"sp\" style=\"height:2000px\"></div>'); window.scrollTo(0, 600)"); await pg.wait_for_timeout(200)
                    await pg.screenshot(path='m_toolbar.png', clip={'x': 0, 'y': 0, 'width': 390, 'height': 300}); await pg.evaluate("document.getElementById('sp').remove(); window.scrollTo(0, 0)")
            await pg.evaluate("document.querySelector('.card[data-open=\"b\"] .name').click()")
            await pg.wait_for_selector('.perk-o', timeout=20000); await pg.wait_for_timeout(300)
            check(await pg.locator('.pcol').count() >= 5, 'weapon %dx%d: five perk columns' % size, await pg.locator('.pcol').count())
            await panel(pg, 'weapon', size)
            dlg = await pg.evaluate("(() => { const d = document.getElementById('detail'); return { role: d.getAttribute('role'), modal: d.getAttribute('aria-modal'), name: d.getAttribute('aria-label'), focus: d.contains(document.activeElement), locked: document.documentElement.classList.contains('page-lock') }; })()")
            check(dlg['role'] == 'dialog' and dlg['modal'] == 'true' and dlg['name'] and dlg['focus'] and dlg['locked'], 'weapon %dx%d: a named modal dialog, focus inside, page behind locked' % size, dlg)
            for _ in range(60): await pg.keyboard.press('Tab')
            check(await pg.evaluate("document.getElementById('detail').contains(document.activeElement)"), 'weapon %dx%d: Tab stays inside the panel' % size)
            if os.environ.get('SHOTS'): await pg.screenshot(path='m_weapon_%d.png' % size[0])
            s = await pg.evaluate("(() => { let e = document.querySelector('.dpanel'); while (e && !(e.scrollHeight > e.clientHeight + 1 && ['auto','scroll'].includes(getComputedStyle(e).overflowY))) e = e.parentElement; if (!e) return null; e.scrollTop = e.scrollHeight; return { top: e.scrollTop, more: e.scrollHeight - e.clientHeight }; })()")
            check(s and s['top'] > 0, 'weapon %dx%d: the panel scrolls inside the window to its end' % size, s)
            if size[0] <= 640 or size[1] <= 600:
                c2 = await pg.evaluate(CLOSE, '#dClose')
                check(c2['inside'] and c2['hit'], 'weapon %dx%d: the close button is still there after scrolling' % size, c2)
            await pg.evaluate("document.querySelectorAll('.modal, .dpanel').forEach(e => e.scrollTop = 0)")
            await pg.evaluate("document.getElementById('dClose').click()")
            back = await pg.evaluate("(() => ({ locked: document.documentElement.classList.contains('page-lock'), card: !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('[data-open=\\\"b\\\"]')) }))()")
            check(not back['locked'] and back['card'], 'weapon %dx%d: closing unlocks the page and returns focus to the card' % size, back)
            if size[0] < 1024:
                await pg.evaluate("window.scrollTo(0, 0)"); await pg.click('#snBurger'); await pg.wait_for_timeout(350)
                d = await pg.evaluate("(() => { const a = document.querySelector('aside'); const sc = [a, ...a.querySelectorAll('*')].find(e => e.scrollHeight > e.clientHeight + 1 && ['auto','scroll'].includes(getComputedStyle(e).overflowY)); if (sc) sc.scrollTop = sc.scrollHeight; const last = [...a.querySelectorAll('a,button')].filter(e => e.getClientRects().length).pop(); const r = last.getBoundingClientRect(); return { onScreen: r.bottom <= innerHeight + 1 && r.top >= 0, open: a.getBoundingClientRect().right > 40, name: last.textContent.trim().slice(0, 20) }; })()")
                check(d['open'] and d['onScreen'], 'drawer %dx%d: opens and its last entry can be reached' % size, d)
                await pg.keyboard.press('Escape'); await pg.wait_for_timeout(350)
                check(await pg.evaluate("document.querySelector('aside').getBoundingClientRect().right <= 5"), 'drawer %dx%d: Escape closes it' % size)
            await pg.evaluate("location.hash = '#lookup=%d'" % H)
            await pg.wait_for_selector('.perk-o', timeout=20000); await pg.wait_for_timeout(300)
            await panel(pg, 'lookup preview', size)
            check(not pe, 'no page errors (weapon) %dx%d' % size, pe)
            await c.close()
            # armor
            c = await b.new_context(viewport=vp); await c.add_init_script(STRESS); pg = await c.new_page(); pe = []; pg.on('pageerror', lambda e: pe.append(str(e)))
            await pg.route('**/*', armor_route)
            await pg.goto(ROOT + 'armor.html'); await pg.evaluate("localStorage.setItem('apiKey','k')")
            await pg.fill('#bungieName', 'Dup#1234'); await pg.evaluate("document.getElementById('btnScan').click()")
            await pg.wait_for_selector('.card[data-open="MW"]', state='attached', timeout=30000)
            await pg.evaluate("document.querySelector('.card[data-open=\"MW\"] .name').click()")
            await pg.wait_for_selector('.cmp, .verdictbox', timeout=20000); await pg.wait_for_timeout(300)
            await panel(pg, 'armor', size)
            if os.environ.get('SHOTS'): await pg.screenshot(path='m_armor_%d.png' % size[0])
            v = await pg.evaluate("(() => { const b = document.querySelector('table.cmp tr:nth-child(2) td:last-child'); if (!b) return null; const r = b.getBoundingClientRect(); return {right: Math.round(r.right), left: Math.round(r.left), vw: document.documentElement.clientWidth}; })()")
            check(v is None or (v['left'] >= 0 and v['right'] <= v['vw'] + 1), 'armor %dx%d: the comparison verdict is visible without scrolling sideways' % size, v)
            check(not pe, 'no page errors (armor) %dx%d' % size, pe)
            await c.close()
        # armor with mod sockets: the socket cards, the energy line and the open mod list
        for size in SIZES:
            c = await b.new_context(viewport={'width': size[0], 'height': size[1]}); await c.add_init_script(STRESS); pg = await c.new_page(); pe = []; pg.on('pageerror', lambda e: pe.append(str(e)))
            await pg.route('**/*', mods_route)
            await pg.goto(ROOT + 'armor.html'); await pg.evaluate("localStorage.setItem('apiKey','k')")
            await pg.fill('#bungieName', 'Dup#1234'); await pg.evaluate("document.getElementById('btnScan').click()")
            await pg.wait_for_selector('.card', state='attached', timeout=30000)
            await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
            await pg.reload(); await pg.wait_for_selector('.card[data-open="RD1"]', state='attached', timeout=30000)
            await pg.evaluate("document.querySelector('.card[data-open=\"RD1\"] .name').click()")
            await pg.wait_for_selector('.modslot', timeout=20000); await pg.wait_for_timeout(300)
            check(await pg.locator('.modslot').count() >= 3 and await pg.locator('.energy').count() >= 1, 'armor mods %dx%d: socket cards and the energy line are drawn' % size)
            await panel(pg, 'armor mods', size)
            await pg.evaluate("document.querySelector('.modslot[data-slot=\"2\"]').click()"); await pg.wait_for_selector('.mopt', timeout=10000)
            await panel(pg, 'armor mod list', size)
            if os.environ.get('SHOTS'): await pg.screenshot(path='m_mods_%d.png' % size[0])
            check(not pe, 'no page errors (armor mods) %dx%d' % size, pe)
            await c.close()
        # the header on every other page, signed out, at the narrowest and the owner's width
        for w in (320, 440):
            c = await b.new_context(viewport={'width': w, 'height': 800}); await c.add_init_script(STRESS); pg = await c.new_page()
            await pg.route('**/*', lambda r: asyncio.ensure_future(r.abort() if r.request.url.startswith('http') else r.continue_()))
            for page in PAGES:
                await pg.goto(ROOT + page); await pg.wait_for_selector('#hdrTitle', state='attached', timeout=15000); await pg.wait_for_timeout(300)
                h = await pg.evaluate(HEADER)
                check(h['title'] and not h['cut'] and not h['off'] and h['doc'] <= 1, 'header %s %d: title whole, controls on screen' % (page, w), h)
                check(h['brandBar'] in (None, 52), 'the drawer brand bar keeps its height on %s %d' % (page, w), h['brandBar'])
                check(await pg.evaluate("(document.querySelector('link[rel=manifest]') || {}).crossOrigin") == 'use-credentials', 'the manifest is asked for with the sign-in cookie on %s' % page)
            if os.environ.get('SHOTS'):
                await pg.goto(ROOT + 'vault.html'); await pg.wait_for_timeout(500)
                await pg.evaluate("document.body.insertAdjacentHTML('beforeend', '<div style=\"height:1500px\"></div>'); window.scrollTo(0, 400)"); await pg.wait_for_timeout(300)
                await pg.screenshot(path='m_sticky_%d.png' % w, clip={'x': 0, 'y': 0, 'width': w, 'height': 260})
            await c.close()
        await b.close()
    print('errors', errs)
asyncio.run(main())
