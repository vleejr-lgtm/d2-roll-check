"""05J: capacity detail panel. The Currency 3/3 case (sanitized fixture): slots occupied vs quantities, keyboard and
touch open, focus restore, Escape, account change closes it, unknown capacity is not called full, no network needed."""
import sys, os, json, time
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace(chr(92), '/')
NOW = int(time.time() * 1000)
errors = []
def check(c, m):
    print('OK ' if c else 'BAD', m)
    if not c: errors.append(m)
INIT = """(() => { localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1');
 localStorage.setItem('auth', JSON.stringify({token:'t', exp:Date.now()+36e5, bnetId:'1'})); localStorage.setItem('acctOwner','1:2'); })()"""
SETUP = """() => { state.defs = { 11: {n:'Glimmer Credit', i:'/c.png'}, 12: {n:'Dark Matter Ingot', i:'/d.png'}, 13: {n:'Salvage', i:'/s.png'}, 21: {n:'Mystery Cache', i:''} };
 state.vmoney = [{h:11,n:'Glimmer Credit',i:'',q:48210},{h:12,n:'Dark Matter Ingot',i:'',q:3}];
 state.spaceAt = Date.now();
 state.space = [
  {h:777, name:'Currency', currency:true, used:3, cap:3, holds:'', stacks:[{h:11,q:1},{h:12,q:1},{h:13,q:250}]},
  {h:778, name:'Consumables', used:2, cap:0, holds:'', stacks:[{h:21,q:5},{h:21,q:7}]},
  {h:779, name:'Modifications', used:0, cap:50, holds:'', stacks:[]}];
 document.getElementById('vOver').classList.remove('hidden'); document.getElementById('vOver').open = true;
 document.getElementById('vSpace').innerHTML = spaceHtml(); }"""
with sync_playwright() as pw:
    b = getattr(pw, os.environ.get('BROWSER', 'chromium')).launch(args=['--disable-web-security'] if os.environ.get('BROWSER', 'chromium') == 'chromium' else [])
    for w in (375, 1280):
        c = b.new_context(viewport={'width': w, 'height': 800}); p = c.new_page(); errs = []
        p.on('pageerror', lambda e: errs.append(str(e)))
        p.route('**/*', lambda r: r.abort() if r.request.url.startswith('http') else r.continue_())
        p.add_init_script(INIT); p.goto('file:///' + root + '/vault.html'); p.wait_for_timeout(500)
        p.evaluate(SETUP)
        m = p.locator('[data-capdetail="777"]')
        check(m.get_attribute('role') == 'button' and m.get_attribute('tabindex') == '0', '%d: meter is a keyboard button' % w)
        m.focus(); p.keyboard.press('Enter'); p.wait_for_timeout(200)
        d = p.locator('.cp[role=dialog]' if w < 641 else '#cpInline'); txt = d.inner_text()
        check(d.count() == 1 and '3 of 3 slots occupied' in txt, '%d: Currency says 3 of 3 slots occupied' % w)
        # 05L: three currencies in three slots is normal, never "Full"
        mt = m.inner_text()
        check('Full' not in mt and '(full)' not in txt and 'frees a slot' not in txt and '3/3 slots occupied' in mt and 'full' not in (m.get_attribute('class') or ''), '%d: a currency category is not reported as full %r' % (w, mt))
        # and the read itself marks it: only categories whose every stack is a currency
        marks = p.evaluate("async () => { const keep = state.space; state.defs = Object.assign(state.defs || {}, { 901: {n:'G', t:'', it:1}, 902: {n:'M', t:'Material', it:9} }); entMany = async () => ({}); await readSpace({ profileInventory: { data: { items: [{itemHash:901, bucketHash:1469714392}, {itemHash:902, bucketHash:3313201758}] } } }); const r = state.space.map(b => [b.h, b.currency]); state.space = keep; return r }")
        check(dict(marks) == {1469714392: True, 3313201758: False}, '%d: readSpace marks currency only categories %s' % (w, marks))
        check('Glimmer Credit' in txt and '48,210' in txt and 'Dark Matter Ingot' in txt and 'Salvage' in txt, '%d: names and current quantities (currency amounts from the currency read)' % w)
        check('250' in txt and 'does not spend' in txt, '%d: stack quantity and read only statement' % w)
        check('stack limit' not in txt, '%d: no stack limit claimed when definitions were not read' % w)
        if w < 641:
            check(p.evaluate("() => document.activeElement.classList.contains('cp-x')"), '%d: phone sheet: focus moves into it' % w)
            check(p.evaluate("() => document.documentElement.classList.contains('page-lock')"), '%d: phone sheet: page scroll locked' % w)
        else:
            check(p.locator('.cp[role=dialog]').count() == 0, '%d: wide screen: no modal dialog' % w)
            check(p.evaluate("() => document.activeElement.getAttribute('data-capdetail')") == '777' and m.get_attribute('aria-expanded') == 'true', '%d: wide screen: focus stays on the meter, aria-expanded true' % w)
            check(not p.evaluate("() => document.documentElement.classList.contains('page-lock') || document.querySelector('main').hasAttribute('inert')"), '%d: wide screen: page not locked' % w)
        p.keyboard.press('Escape'); p.wait_for_timeout(100)
        check(d.count() == 0 and p.evaluate("() => document.activeElement.getAttribute('data-capdetail')") == '777', '%d: Escape closes and restores focus' % w)
        check(not p.evaluate("() => document.documentElement.classList.contains('page-lock')"), '%d: scroll lock released' % w)
        # unknown capacity is neither empty nor full; two stacks of one item are grouped
        p.locator('[data-capdetail="778"]').click(); p.wait_for_timeout(200)
        t2 = p.locator('.cp, #cpInline').inner_text()
        check('total slots unknown' in t2 and '(full)' not in t2 and '2 stacks' in t2 and '12' in t2, '%d: unknown capacity not shown as full, stacks grouped' % w)
        p.locator('.cp-x').click(); p.wait_for_timeout(100)
        # empty category
        p.locator('[data-capdetail="779"]').click(); p.wait_for_timeout(200)
        check('0</b> of <b>50' in p.locator('.cp-sum').inner_html() and '50 free' in p.locator('.cp-sum').inner_text(), '%d: empty category' % w)
        # manifest definitions read after the click: authentic icon, name and verified stack limits (mocked entMany; a missing limit stays unsaid)
        p.evaluate("() => { state.defs[13] = {n:'', i:''}; state.defs[11].i = ''; entMany = async () => ({ 11: {displayProperties:{name:'Glimmer Credit', icon:'/common/destiny2_content/icons/credit.png', hasIcon:true}, inventory:{maxStackSize:250000}}, 12: {displayProperties:{name:'Dark Matter Ingot', icon:'/d.png'}, inventory:{maxStackSize:10}}, 13: {displayProperties:{name:'Salvage', icon:'/common/destiny2_content/icons/salvage.png'}, inventory:{}} }); }")
        p.evaluate("() => CapacityPanel.close()")
        p.locator('[data-capdetail="777"]').click(); p.wait_for_timeout(300)
        t3 = p.locator('.cp, #cpInline').inner_text(); h3 = p.locator('.cp, #cpInline').inner_html()
        check('stack limit 250,000' in t3 and 'stack limit 10' in t3, '%d: verified stack limits shown' % w)
        check('https://www.bungie.net/common/destiny2_content/icons/credit.png' in h3 and 'salvage.png' in h3, '%d: manifest icons used (also for an item the lite table lacked)' % w)
        check('Salvage' in t3 and 'no stack limit above 1 read' in t3, '%d: item without a limit says so, no invented limit' % w)
        p.locator('.cp-x').click(); p.wait_for_timeout(100)
        # account change closes it and shows nothing of the old account afterwards
        p.evaluate("() => window.dispatchEvent(new CustomEvent('d2rc:account', {detail:{why:'switch'}}))"); p.wait_for_timeout(100)
        check(p.locator('.cp, #cpInline').count() == 0, '%d: account change closes the panel' % w)
        if w == 375:
            p.locator('[data-capdetail="777"]').click(); p.wait_for_timeout(200)
            box = p.locator('.cp-box').bounding_box()
            check(box['x'] >= 0 and box['x'] + box['width'] <= 376 and box['y'] + box['height'] <= 801, 'phone: sheet inside the viewport')
            p.screenshot(path=os.path.join(root, 'tests/out/capacity_375.png'))
        check(not errs, '%d: no page errors %s' % (w, errs[:2]))
        c.close()
    b.close()
print('errors', errors)
sys.exit(1 if errors else 0)
