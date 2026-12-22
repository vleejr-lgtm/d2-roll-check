# 05M Phase 1: the keyboard / touch ornament toggle in the two item detail views. The button holds the state, so it
# switches both ways (keyboard and touch), and a mouse leaving the icon never undoes "show the original".
import base64, json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver, applylo_world as world
from urllib.parse import urlsplit
from playwright.async_api import async_playwright
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:300]))
    if not c: errs.append(m)
ORN = 999001
ARM, WEAPON = '3100000000', 'K1'
IMAGE_HOSTS = {'www.bungie.net'}   # the only host whose images this test answers
world.lite[str(ORN)] = {"displayProperties": {"name": "Fixture ornament", "icon": "/orn.png"}, "itemType": 19, "inventory": {"tierType": 5, "bucketTypeHash": 0}, "classType": 3}
for h in (42000, 2001): world.lite[str(h)]['displayProperties']['icon'] = '/base%d.png' % h
_profile = world.profile2
def ornamented():
    p = _profile()
    groups = [p['profileInventory']['data']] + list(p['characterInventories']['data'].values()) + list(p['characterEquipment']['data'].values())
    for g in groups:
        for x in g['items']:
            if x.get('itemInstanceId') in (ARM, WEAPON): x['overrideStyleItemHash'] = ORN
    return p
world.profile2 = ornamented
PX = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
SRC = "(() => { const i = document.getElementById('dOrnImg'); return i.getAttribute('src'); })()"
BTN = "[document.getElementById('dOrnToggle').getAttribute('aria-pressed'), document.getElementById('dOrnToggle').textContent]"

async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        for page, ready, opener, iid in (('armor.html', '.acard', "openArmor(byId(%s))", ARM), ('index.html#weapons', '.wcard', "document.querySelector('.wcard[data-open=' + JSON.stringify(%s) + ']').click()", WEAPON)):
            for touch in (False, True):
                how = 'touch' if touch else 'keyboard'
                ctx = await b.new_context(viewport={'width': 390, 'height': 844} if touch else {'width': 1400, 'height': 1000}, has_touch=touch, is_mobile=touch)
                await ctx.route('**/*', world.make_route(STATE))
                await ctx.route('https://raw.githubusercontent.com/**', lambda rt: rt.fulfill(body='dimwishlist:item=2001&perks=1\n', content_type='text/plain', headers={'access-control-allow-origin': '*'}))
                await ctx.route('**/*.png', lambda rt: rt.fulfill(body=PX, content_type='image/png') if urlsplit(rt.request.url).hostname in IMAGE_HOSTS else rt.continue_())
                pg = await ctx.new_page()
                errors = []
                pg.on('pageerror', lambda e: errors.append(str(e)))
                await pg.goto(BASE + 'loadouts.html')
                await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','c'); localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}));")
                await pg.goto(BASE + page)
                
                await pg.wait_for_selector(ready, timeout=30000, state='attached')
                await pg.wait_for_function("!state.scanning", timeout=30000)
                await pg.evaluate(opener % json.dumps(iid))
                await pg.wait_for_selector('#dOrnToggle', timeout=15000)
                async def press():
                    if touch: await pg.tap('#dOrnToggle')
                    else:
                        await pg.focus('#dOrnToggle'); await pg.keyboard.press('Enter')
                name = page.split('.')[0] + ', ' + how
                start = await pg.evaluate(SRC)
                check(start.endswith('/orn.png'), name + ': starts on the applied ornament', start)
                await press()
                check((await pg.evaluate(SRC)).endswith('.png') and '/base' in await pg.evaluate(SRC) and await pg.evaluate(BTN) == ['true', 'Show ornament icon'], name + ': first press shows the original', (await pg.evaluate(SRC), await pg.evaluate(BTN)))
                if not touch:
                    await pg.hover('#dOrnImg'); await pg.hover('#dOrnToggle')
                    check('/base' in await pg.evaluate(SRC), name + ': moving the mouse off the icon keeps the original', await pg.evaluate(SRC))
                await press()
                check((await pg.evaluate(SRC)) == start and await pg.evaluate(BTN) == ['false', 'Show original icon'], name + ': second press switches back to the ornament', (await pg.evaluate(SRC), await pg.evaluate(BTN)))
                await press()
                check('/base' in await pg.evaluate(SRC), name + ': and switches again', await pg.evaluate(SRC))
                check(not errors, name + ': no page errors', errors[:3])
                await ctx.close()
        await b.close()

asyncio.run(main())
print('errors', errs)
