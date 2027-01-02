"""Milestone 06 PR B: recommendations on the Vendors page. That page's own god roll list holds only the weapons vendors
are selling, so the card of a weapon you own that nobody sells must come from the saved recommendations (wlSlim), while a
vendor's roll keeps using the page's list. Real Vendors page, fixtures only, Chromium."""
import json, asyncio
from playwright.async_api import async_playwright
import _paths, localserver

SOLD, OWNED = 1001, 1004
P1, P2, P3, P4 = 5001, 5002, 5003, 5004
lite = {
  str(SOLD): {"displayProperties": {"name": "Sold Hand Cannon", "icon": "/w.png"}, "itemTypeDisplayName": "Hand Cannon", "itemType": 3, "inventory": {"tierType": 5, "bucketTypeHash": 1498876634}},
  str(OWNED): {"displayProperties": {"name": "Owned Pulse", "icon": "/w.png"}, "itemTypeDisplayName": "Pulse Rifle", "itemType": 3, "inventory": {"tierType": 5, "bucketTypeHash": 1498876634}},
  str(P1): {"displayProperties": {"name": "Outlaw", "icon": "/p.png"}, "itemTypeDisplayName": "Trait", "itemType": 19},
  str(P2): {"displayProperties": {"name": "Rampage", "icon": "/p.png"}, "itemTypeDisplayName": "Trait", "itemType": 19},
  str(P3): {"displayProperties": {"name": "Arrowhead Brake", "icon": "/p.png"}, "itemTypeDisplayName": "Barrel", "itemType": 19},
  str(P4): {"displayProperties": {"name": "Appended Mag", "icon": "/p.png"}, "itemTypeDisplayName": "Magazine", "itemType": 19},
}
line = lambda h: "dimwishlist:item=%d&perks=%d,%d,%d,%d\n" % (h, P3, P4, P1, P2)
WL = "title:test\n//notes:great pve roll|tags:pve,god\n" + line(SOLD) + line(OWNED)
PLUGS = [P3, P4, P1, P2]
S = {"sockets": [{"plugHash": h, "isVisible": True} for h in PLUGS]}
REUSE = {"plugs": {"2": [{"plugItemHash": h, "canInsert": True, "enabled": True} for h in (P1, P2)]}}
FUTURE = '2099-01-01T17:00:00Z'
vendors = {
  "vendors": {"data": {"111": {"vendorHash": 111, "vendorLocationIndex": 0, "nextRefreshDate": FUTURE, "enabled": True}}},
  "categories": {"data": {"111": {"categories": [{"displayCategoryIndex": 0, "itemIndexes": [0]}]}}},
  "sales": {"data": {"111": {"saleItems": {"0": {"vendorItemIndex": 0, "itemHash": SOLD, "costs": [], "saleStatus": 0}}}}},
  "itemComponents": {"111": {"sockets": {"data": {"0": S}}, "reusablePlugs": {"data": {"0": REUSE}}}}}
ents = {
  "DestinyVendorDefinition/111": {"displayProperties": {"name": "Banshee-44", "icon": "/b.png"}, "visible": True, "locations": [{"destinationHash": 9001}], "displayCategories": [{"displayProperties": {"name": "Weekly Wares"}}], "failureStrings": []},
  "DestinyDestinationDefinition/9001": {"displayProperties": {"name": "The Last City"}, "placeHash": 8001},
  "DestinyPlaceDefinition/8001": {"displayProperties": {"name": "Earth"}},
}
prof = {"profileInventory": {"data": {"items": [{"itemHash": OWNED, "itemInstanceId": "own1", "state": 0}]}},
        "characters": {"data": {"c1": {"characterId": "c1", "classType": 1, "light": 550, "dateLastPlayed": "2026-11-25T00:00:00Z"}}},
        "characterInventories": {"data": {"c1": {"items": []}}}, "characterEquipment": {"data": {"c1": {"items": []}}},
        "itemComponents": {"instances": {"data": {"own1": {"primaryStat": {"value": 550}}}}}}
ITEM = {"item": {"data": {"itemHash": OWNED, "itemInstanceId": "own1", "bucketHash": 138197802}}, "instance": {"data": {"primaryStat": {"value": 550}}},
        "sockets": {"data": S}, "reusablePlugs": {"data": REUSE}, "stats": {"data": {"stats": {}}}}
ok = lambda r: {"ErrorCode": 1, "Response": r}
HDR = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}

async def main():
  errs = []; actions = []
  def check(c, what):
    print(('ok   ' if c else 'FAIL ') + what)
    if not c: errs.append(what)
  srv, base = localserver.start()
  try:
    async with async_playwright() as p:
      b = await p.chromium.launch(); ctx = await b.new_context(viewport={'width': 1400, 'height': 1000}, service_workers='block')
      async def route(rt):
        u = rt.request.url
        if u.startswith(base): return await rt.continue_()
        if rt.request.method == 'OPTIONS': return await rt.fulfill(status=204, headers=HDR)
        if u.endswith(('.png', '.jpg')): return await rt.fulfill(body=b'')
        if '/Actions/' in u: actions.append(u); body = ok(0)
        elif '/Destiny2/Manifest/' in u and u.rstrip('/').split('/')[-1].isdigit(): body = ok(ents.get('/'.join(u.rstrip('/').split('/')[-2:]), {}))
        elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}})
        elif 'lite.json' in u: body = lite
        elif 'GetMembershipsForCurrentUser' in u: body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42", "bungieNetUser": {"membershipId": "99"}})
        elif '/Item/' in u: body = ok(ITEM)
        elif '/Vendors/' in u: body = ok(vendors)
        elif '/Profile/' in u: body = ok(prof)
        elif 'voltron' in u: return await rt.fulfill(body=WL, headers={"access-control-allow-origin": "*"})
        else: return await rt.fulfill(body='', headers={"access-control-allow-origin": "*"})
        await rt.fulfill(body=json.dumps(body), headers=HDR)
      await ctx.route('**/*', route)
      pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
      await pg.goto(base + 'vendors.html')
      await pg.evaluate("""() => { localStorage.setItem('apiKey','k'); localStorage.setItem('clientId','1');
        localStorage.setItem('auth', JSON.stringify({token:'T', exp: Date.now() + 3600e3, bnetId: '99'}));
        localStorage.setItem('wlPresets', JSON.stringify({aegis:false,gigpve:false,gigpvp:false})); }""")
      await pg.goto(base + 'vendors.html'); await pg.wait_for_selector('.vgroup', timeout=30000); await pg.wait_for_timeout(500)
      # what My Weapons saves for other pages: the rolls of the weapons you own
      await pg.evaluate("""async ([text, owned]) => { const wl = parseWishlist(text, null, 0, '', new Set([owned]), 'test'); wl.sources = ['test'];
        await cacheSet('wlSlim', { sig: 'x', at: Date.now(), covered: [owned], info: [], wl }); PerkPanel.forgetLists(); }""", [WL, OWNED])
      keys = await pg.evaluate("String(state.wlKey).split(',')")
      check(str(SOLD) in keys and str(OWNED) not in keys, 'the Vendors list covers what is sold, not the weapon you only own (%s)' % keys)

      async def card(i, h):
        await pg.evaluate("""([i, h]) => { document.getElementById('rollPop').classList.add('hidden'); let e = document.getElementById('probe'); if (e) e.remove();
          e = document.createElement('div'); e.id = 'probe'; e.dataset.roll = i; e.dataset.rh = h; e.textContent = 'probe'; e.style.cssText = 'position:fixed;left:8px;top:80px;z-index:60'; document.body.appendChild(e); }""", [i, str(h)])
        await pg.evaluate("document.getElementById('probe').click()")
        await pg.wait_for_selector('#rollPop [data-rollbox="%s"] .ie-legend' % i, timeout=20000); await pg.wait_for_timeout(700)
        return await pg.inner_text('#rollPop'), await pg.locator('#rollPop .ie-t-pve').count()

      text, n = await card('own1', OWNED)
      check(n > 0 and 'PvE pick' in text, 'owned weapon nobody sells: its PvE recommendation is tagged (%d)' % n)
      check('No recommended rolls are listed' not in text, 'owned weapon nobody sells: never "no recommended rolls"')
      text, n = await card('v:111:0:%d' % SOLD, SOLD)
      check(n > 0 and 'PvE pick' in text, 'vendor roll: still tagged from the page list (%d)' % n)
      check('Active on this vendor roll' in await pg.evaluate("document.getElementById('rollPop').textContent"), 'vendor roll: keeps its own words')
      check(await pg.locator('#rollPop [data-swap]').count() == 0 and not actions, 'nothing to apply on the vendor roll, no item action sent')
      await b.close()
  finally: srv.shutdown()
  print('errors', errs)
asyncio.run(main())
