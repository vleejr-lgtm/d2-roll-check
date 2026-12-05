# Before / after screenshots for Task 03D (run by hand, not part of run_all.py: no e2e_ prefix).
# Usage: python tests/shots_vault_parity.py <checkout dir> <out prefix>
# Loads the same mixed 1,507 item fixture as e2e_vault_parity.py into that checkout's vault.html (file://, Bungie mocked).
import sys, os, json, asyncio
from playwright.async_api import async_playwright
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'e2e_vault_parity.py'), encoding='utf-8').read()
exec(src[:src.index('async def main')])   # fixtures: lite, prof, weap_map, arm_map, OWNER, ok
base, out = sys.argv[1], sys.argv[2]

async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch(args=['--disable-web-security']); pg = await b.new_page(viewport={'width': 1440, 'height': 1000})
    async def route(rt):
      u = rt.request.url
      if 'Destiny2/Manifest' in u and u.rstrip('/').endswith('Manifest'): body = ok({"version": "v1", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
      elif '/c/lite.json' in u: body = lite
      elif '/Item/' in u and '/Profile/' in u:
        iid = u.split('/Item/')[1].split('/')[0]
        body = ok({"instance": {"data": inst.get(iid, {})}, "stats": {"data": {"stats": {}}}, "sockets": {"data": {"sockets": []}}, "reusablePlugs": {"data": {"plugs": {}}}})
      elif '/Manifest/' in u: body = ok({})
      elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42", "bungieNetUser": {"membershipId": "B1"}})
      elif '/Profile/' in u: body = ok(prof)
      elif u.endswith('.png'): return await rt.fulfill(body=b'')
      else: return await rt.continue_()
      await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
    await pg.route('**/*', route)
    url = 'file:///' + os.path.abspath(os.path.join(base, 'vault.html')).replace('\\', '/')
    await pg.goto(url)
    await pg.evaluate("([w, a, o]) => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('acctOwner', o); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3}));"
                      " localStorage.setItem('verdicts:weapons', JSON.stringify({at: Date.now(), owner: o, m: w})); localStorage.setItem('verdicts:armor', JSON.stringify({at: Date.now(), owner: o, v: 2, m: a})); }", [weap_map, arm_map, OWNER])
    await pg.goto(url); await pg.wait_for_selector('.vit', timeout=30000); await pg.wait_for_timeout(800)
    await pg.select_option('#vKind select', 'armor'); await pg.wait_for_timeout(600)
    print('armor count:', await pg.inner_text('#vCount'))
    await pg.screenshot(path=out + 'armor_desktop.png')
    await pg.evaluate("window.scrollTo(0, document.body.scrollHeight)"); await pg.wait_for_timeout(600)
    print('after scroll:', await pg.inner_text('#vCount'))
    await pg.screenshot(path=out + 'armor_end.png')
    await pg.evaluate("window.scrollTo(0, 0)")
    await pg.select_option('#vKind select', 'weapons'); await pg.wait_for_timeout(500)
    await pg.fill('#vSearch', 'riptide'); await pg.wait_for_timeout(600)
    await pg.click('.vit[data-roll="RIP5"] .vname'); await pg.wait_for_timeout(1500)
    await pg.screenshot(path=out + 'riptide_card.png')
    await pg.mouse.click(5, 5); await pg.wait_for_timeout(200)
    await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.fill('#vSearch', ''); await pg.select_option('#vKind select', 'armor'); await pg.wait_for_timeout(600)
    await pg.screenshot(path=out + 'armor_mobile.png')
    await b.close()
asyncio.run(main())
