"""05L owner acceptance (section 10, and the currency request): currency and material details on Vault and Characters.
Real clicks and keys on the real renderers with a sanitized fixture, no network:
 - a currency category with every slot used reads "3/3 slots occupied", never a red Full (meter, overview tile, details);
   a normal category that is full still says Full;
 - the details are discoverable: a visible Details label on each meter and overview tile, a hint line next to the
   currency chips, every one a keyboard button;
 - each stack row shows Bungie's description when it has one and a Where to use line built only from the vendor read
   (vendSales costs): vendors that take it, "no vendor ... takes it" after a read that lists none, "Not checked yet"
   with no read, nothing about a vendor whose rotation has passed, nothing invented;
 - a currency chip opens the same details (name, description, quantity, where to use) by click and by keyboard, Escape
   closes it and returns focus, and a click on a chip in the closed Characters summary does not open the panel behind it;
 - Vault and Characters give the same words. Desktop and phone."""
import sys, os, json, time
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
INIT = """(() => { localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1');
 localStorage.setItem('auth', JSON.stringify({token:'t', exp:Date.now()+36e5, bnetId:'1'})); localStorage.setItem('acctOwner','1:2'); })()"""
FUTURE = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(time.time() + 86400))
PAST = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(time.time() - 86400))
SALES = json.dumps({"at": int(time.time() * 1000), "vendors": [
    {"n": "Banshee-44", "due": FUTURE, "h": [900], "c": [11]}, {"n": "Old Rotation", "due": PAST, "h": [901], "c": [11, 12]}, {"n": "Spider", "due": FUTURE, "h": [902], "c": [11]}]})
SETUP = """() => { state.defs = { 11: {n:'Glimmer Credit', i:'/c.png', it:1}, 12: {n:'Dark Matter Ingot', i:'/d.png', it:1}, 13: {n:'Salvage', i:'/s.png'}, 21: {n:'Mystery Cache', i:''} };
 state.vmoney = [{h:11,n:'Glimmer Credit',i:'',q:48210},{h:12,n:'Dark Matter Ingot',i:'',q:3}];
 state.spaceAt = Date.now();
 state.space = [
  {h:777, name:'Currency', currency:true, used:3, cap:3, holds:'', stacks:[{h:11,q:1},{h:12,q:1},{h:13,q:250}]},
  {h:778, name:'Consumables', used:50, cap:50, holds:'', stacks:[{h:21,q:5}]},
  {h:779, name:'Modifications', used:10, cap:50, holds:'', stacks:[]}];
 const D = { 11: {displayProperties:{name:'Glimmer Credit', description:'The common currency of the City.', icon:'/c.png', hasIcon:true}, inventory:{maxStackSize:250000}},
             12: {displayProperties:{name:'Dark Matter Ingot', description:'', icon:'/d.png', hasIcon:true}, inventory:{maxStackSize:10}},
             13: {displayProperties:{name:'Salvage', description:'Scrap from a wrecked ship.', icon:'/s.png', hasIcon:true}, inventory:{maxStackSize:500}} };
 entMany = async (t, hs) => Object.fromEntries(hs.filter(h => D[h]).map(h => [h, D[h]]));
 ent = async (t, h) => D[h] || null; }"""
PAGES = {'vault.html': """() => { document.getElementById('vOver').classList.remove('hidden'); document.getElementById('vOver').open = true;
   document.getElementById('vSpace').innerHTML = spaceHtml(); vaultGist(); document.getElementById('vGist').classList.remove('hidden'); }""",
         'character.html': """() => { const d = document.createElement('div'); d.id = 'tst'; (document.querySelector('main') || document.body).appendChild(d);
   d.innerHTML = acctInvHtml([]); wireAcctInv(); document.getElementById('cAcctInv').open = true; }"""}
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--disable-web-security'])
    for page_name, mount in PAGES.items():
        for w in (1280, 375):
            tag = '%s %d' % (page_name.split('.')[0], w)
            c = b.new_context(viewport={'width': w, 'height': 900}); p = c.new_page(); errs = []
            p.on('pageerror', lambda e: errs.append(str(e)))
            p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
            p.add_init_script(INIT); p.goto('file:///' + root + '/' + page_name); p.wait_for_timeout(500)
            p.evaluate(SETUP); p.evaluate(mount); p.wait_for_timeout(150)
            vault = page_name == 'vault.html'
            meter = p.locator('.vcap[data-capdetail="777"]').first
            mt = meter.inner_text()
            check('3/3 slots occupied' in mt and 'Full' not in mt and 'full' not in (meter.get_attribute('class') or ''), '%s: the currency meter reads 3/3 slots occupied, not Full %r' % (tag, mt))
            full = p.locator('.vcap[data-capdetail="778"]').first
            check('Full' in full.inner_text() and 'full' in (full.get_attribute('class') or ''), '%s: a normal category that is full still says Full' % tag)
            check(meter.locator('.vcap-d').is_visible() and meter.locator('.vcap-d').inner_text() == 'Details', '%s: the meter shows a visible Details label' % tag)
            check(p.locator('.vmoney-h').count() == 1 and 'details' in p.locator('.vmoney-h').inner_text().lower(), '%s: a hint says currencies and meters open details' % tag)
            if vault:
                tile = p.locator('#vGist .mtile[data-capdetail="777"]')
                tt = tile.inner_text() if tile.count() else ''
                check(tile.count() == 1 and '3/3' in tt and 'slots occupied' in tt and 'Full' not in tt and 'full' not in (tile.get_attribute('class') or ''), '%s: overview tile for the currency is neutral %r' % (tag, tt))
                ft = p.locator('#vGist .mtile[data-capdetail="778"]')
                check('Full' in ft.inner_text() and 'full' in (ft.get_attribute('class') or ''), '%s: overview tile of a full normal category still says Full' % tag)
                check(tile.locator('.vcap-d').is_visible() and tile.get_attribute('role') == 'button' and tile.get_attribute('tabindex') == '0', '%s: tile has a visible Details label and is a keyboard button' % tag)
                if w == 1280:
                    col = p.evaluate("() => getComputedStyle(document.querySelector('#vGist .mtile[data-capdetail=\"777\"] .v')).color")
                    check(col != 'rgb(229, 83, 75)', '%s: the currency tile number is not red (%s)' % (tag, col))
            # no vendor read yet: honest unknown, nothing guessed
            p.evaluate("localStorage.removeItem('vendSales')")
            meter.focus(); p.keyboard.press('Enter'); p.wait_for_timeout(300)
            d = p.locator('.cp[role=dialog], #cpInline').first; t = d.inner_text()
            check('3 of 3 slots occupied' in t and 'The common currency of the City.' in t, '%s: details show slots and Bungie\'s description' % tag)
            check(t.count('Where to use') == 3 and t.count('Not checked yet') == 3 and 'Spent at' not in t, '%s: no vendor read: each row says Not checked yet, no vendor named' % tag)
            p.keyboard.press('Escape'); p.wait_for_timeout(100)
            # with a vendor read
            p.evaluate("(s) => localStorage.setItem('vendSales', s)", SALES)
            meter.focus(); p.keyboard.press('Enter'); p.wait_for_timeout(300)
            t = p.locator('.cp[role=dialog], #cpInline').first.inner_text()
            gl = t.split('Dark Matter')[0]
            check('Spent at Banshee-44, Spider' in gl and 'Old Rotation' not in t, '%s: Glimmer is spent at the two current vendors, a past rotation is not listed' % tag)
            check('No vendor in your last vendor read takes it' in t.split('Dark Matter')[1].split('Salvage')[0], '%s: a read that lists no vendor for the item says so' % tag)
            check('Scrap from a wrecked ship.' in t, '%s: a material shows Bungie\'s description' % tag)
            p.locator('.cp-x').first.click(); p.wait_for_timeout(100)
            # a currency chip: click, description, quantity, where to use, Escape, focus back
            chip = p.locator('.vspace .vcur[data-inv="11"]').first
            check(chip.get_attribute('role') == 'button' and chip.get_attribute('tabindex') == '0', '%s: a currency chip is a keyboard button' % tag)
            chip.click(); p.wait_for_timeout(300)
            pop = p.locator('.invpop'); pt = pop.inner_text() if pop.count() else ''
            check('Glimmer Credit' in pt and 'The common currency of the City.' in pt and '48,210' in pt and 'Spent at Banshee-44, Spider' in pt and 'Where to use' in pt, '%s: chip details: name, description, quantity, where to use %r' % (tag, pt[:160]))
            p.keyboard.press('Escape'); p.wait_for_timeout(100)
            check(pop.count() == 0, '%s: Escape closes the chip details' % tag)
            chip.focus(); p.keyboard.press('Enter'); p.wait_for_timeout(300)
            check(p.locator('.invpop').count() == 1, '%s: Enter on a chip opens the details' % tag)
            p.keyboard.press('Escape'); p.wait_for_timeout(100)
            if not vault:
                # in the closed summary the chips sit inside <summary>: using one must not open the section behind it
                p.evaluate("document.getElementById('cAcctInv').open = false"); p.wait_for_timeout(50)
                p.locator('#cAcctInv > summary .vcur[data-inv="11"]').click(); p.wait_for_timeout(300)
                check(p.locator('.invpop').count() == 1 and not p.evaluate("document.getElementById('cAcctInv').open"), '%s: a summary chip opens details and leaves the section closed' % tag)
                p.keyboard.press('Escape')
            if w == 375: p.screenshot(path=os.path.join(root, 'tests/out/currency_%s_375.png' % page_name.split('.')[0]))
            check(not errs, '%s: no page errors %s' % (tag, errs[:2]))
            c.close()
    b.close()
print('errors', errors)
sys.exit(1 if errors else 0)
