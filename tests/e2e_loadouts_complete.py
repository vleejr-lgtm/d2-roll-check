"""Issue 230: Loadouts when Bungie's public limit refuses definition reads. It used to draw "0 armor mods" with no word
that anything was missing, and would save that as a build. Now it waits, says so, holds Save as build, and if it has to
give up says the list is not complete and offers Try again. Fixtures as e2e_loadouts.py; the refusal is made in the
page (the error the cloud build raises for HTTP 429). No Bungie write."""
import json, asyncio, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only, is_local

SUB, K, E, P, HELM, ARMS, CHEST, LEGS, CLS = 3284755031, 1498876634, 2465295065, 953998645, 3448274439, 3551918588, 14239492, 20886954, 1585787867
lite = {}
def d(h, n, t, it, tier, b, c=3): lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": it, "inventory": {"tierType": tier, "bucketTypeHash": b}, "classType": c}
d(1001, "Dawnblade", "Solar Subclass", 16, 5, SUB, 2); d(1002, "Arcstrider", "Arc Subclass", 16, 5, SUB, 1)
d(2001, "Fatebringer", "Hand Cannon", 3, 5, K); d(2002, "Riptide", "Fusion Rifle", 3, 5, E); d(2003, "Gjallarhorn", "Rocket Launcher", 3, 6, P); d(2004, "Spare Gun", "Scout Rifle", 3, 5, K)
d(3001, "Warlock Helm", "Helmet", 2, 5, HELM, 2); d(3006, "Sunbracers", "Gauntlets", 2, 6, ARMS, 2); d(3003, "Warlock Robes", "Chest Armor", 2, 5, CHEST, 2)
d(3004, "Warlock Boots", "Leg Armor", 2, 5, LEGS, 2); d(3005, "Warlock Bond", "Warlock Bond", 2, 5, CLS, 2); d(3101, "Hunter Helm", "Helmet", 2, 5, HELM, 1)
d(3007, "Ophidian Aspect", "Gauntlets", 2, 6, ARMS, 2)
PLUG = {5001: ("Well of Radiance", "warlock.solar.supers"), 5002: ("Heat Rises", "warlock.solar.aspects"), 5003: ("Ember of Torches", "shared.solar.fragments"),
        6001: ("Weapons Mod", "enhancements.v2_head"), 6002: ("Shader", "shader"), 8001: ("Outlaw", "frames"), 8002: ("Rampage", "frames")}
inst = {}; sockets = {}
def it(h, iid, b, pw=550, tier=4, st=0, plugs=None):
    inst[iid] = {"primaryStat": {"value": pw}, "gearTier": tier}
    if plugs: sockets[iid] = {"sockets": [{"plugHash": x, "isEnabled": True} for x in plugs]}
    return {"itemHash": h, "itemInstanceId": iid, "bucketHash": b, "state": st}
STATE = {'lo': True, 'acct': 'A', 'delay': 0, 'reqs': []}
def profile():
    w_eq = [it(1001, "SUB1", SUB, plugs=[5001, 5002, 5003]), it(2001, "K1", K, plugs=[8001, 8002]), it(2002, "E1", E), it(2003, "P1", P, tier=5),
            it(3001, "WH", HELM, plugs=[6001, 6002], st=1), it(3006, "WA", ARMS), it(3003, "WC", CHEST), it(3004, "WL", LEGS), it(3005, "WB", CLS)]
    p = {"profile": {"data": {"userInfo": {"bungieGlobalDisplayName": "Fixture", "bungieGlobalDisplayNameCode": 7}}},
         "profileInventory": {"data": {"items": [it(3001, "WH2", HELM, tier=3), it(3101, "HH", HELM), it(3007, "WA2", ARMS)]}},
         "characters": {"data": {
            "w1": {"characterId": "w1", "classType": 2, "light": 551, "dateLastPlayed": "2026-11-28T00:00:00Z", "emblemPath": "/em.png", "stats": {"1935470627": 551, "11": 120, "12": 45}},
            "h1": {"characterId": "h1", "classType": 1, "light": 530, "dateLastPlayed": "2026-11-20T00:00:00Z", "stats": {"11": 80}},
            "t1": {"characterId": "t1", "classType": 0, "light": 500, "dateLastPlayed": "2026-11-01T00:00:00Z", "stats": {}}}},
         "characterEquipment": {"data": {"w1": {"items": w_eq}, "h1": {"items": [it(1002, "SUBH", SUB)]}, "t1": {"items": []}}},
         "characterInventories": {"data": {"w1": {"items": [it(2004, "K2", K)]}, "h1": {"items": []}, "t1": {"items": []}}},
         "itemComponents": {"instances": {"data": inst}, "sockets": {"data": sockets}}}
    if STATE['lo']:
        z = {"itemInstanceId": "0", "plugItemHashes": []}
        p["characterLoadouts"] = {"data": {
            "w1": {"loadouts": [
                {"nameHash": 91, "colorHash": 92, "iconHash": 93, "items": [{"itemInstanceId": "SUB1", "plugItemHashes": [5001, 5002, 2166136261]}, {"itemInstanceId": "K1", "plugItemHashes": [8001]}, {"itemInstanceId": "E1", "plugItemHashes": []}, {"itemInstanceId": "WA", "plugItemHashes": []}]},
                {"nameHash": 0, "colorHash": 0, "iconHash": 0, "items": [z, z, z]},
                {"nameHash": 94, "colorHash": 92, "iconHash": 93, "items": [{"itemInstanceId": "K2", "plugItemHashes": []}, {"itemInstanceId": "GONE1", "plugItemHashes": []}]}]},
            "h1": {"loadouts": []}}}
    return p
ok = lambda r: {"ErrorCode": 1, "Response": r}
errors = []
def check(c, m, x=None):
    print(('ok   ' if c else 'FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:500]))
    if not c: errors.append(m)
# refuse the two plug definitions that make the armor mod count, until window.__until (a time in ms)
REFUSE = """document.addEventListener('DOMContentLoaded', () => { const real = window.bungie;
  window.__until = Date.now() + Number(localStorage.getItem('t_ms') || 0); window.__refused = 0;
  window.bungie = async (path, ...rest) => {
    if (/DestinyInventoryItemDefinition\\/(6001|6002)\\//.test(path) && Date.now() < window.__until){ window.__refused++;
      throw Object.assign(new Error('Too many requests. Wait a minute and try again.'), { rateWait: Number(localStorage.getItem('t_wait')) }); }
    return real(path, ...rest); }; });"""
EQ = "document.getElementById('loEquipped').innerText"
async def until(pg, expr, timeout=40):
    for _ in range(int(timeout * 10)):
        try:
            if await pg.evaluate(expr): return True
        except Exception: pass
        await asyncio.sleep(0.1)
    return False
async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        perr = []; asked = []
        async def route(rt):
            u = rt.request.url
            if is_local(u): return await rt.continue_()
            if '/Manifest/DestinyInventoryItemDefinition/' in u:
                h = int(u.rstrip('/').split('/')[-1]); asked.append(h); n, c = PLUG.get(h, ('Plug %d' % h, ''))
                out = ok({"displayProperties": {"name": n, "icon": "/p.png"}, "plug": {"plugCategoryIdentifier": c}})
            elif '/Manifest/Destiny' in u: out = ok({"name": "Loadout"})
            elif 'Destiny2/Manifest' in u: out = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json"}}})
            elif '/c/lite.json' in u: out = lite
            elif 'GetMembershipsForCurrentUser' in u: out = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42"}], "primaryMembershipId": "42", "bungieNetUser": {"membershipId": "B1"}})
            elif '/Profile/' in u and '/Item/' not in u: out = ok(profile())
            elif u.endswith('.png') or u.endswith('.jpg'): return await rt.fulfill(body=b'')
            else: return await local_only(rt)
            await rt.fulfill(body=json.dumps(out), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
        async def page(refuse_ms, wait_s):
            ctx = await b.new_context(viewport={'width': 1280, 'height': 900})
            await ctx.route('**/*', route)
            await ctx.add_init_script("if (!sessionStorage.getItem('seeded')){ sessionStorage.setItem('seeded', '1'); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'})); localStorage.setItem('t_ms','%d'); localStorage.setItem('t_wait','%d'); }" % (refuse_ms, wait_s))
            await ctx.add_init_script(REFUSE)
            pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))
            del asked[:]
            await pg.goto(URL); await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
            return ctx, pg

        print('A. refused for a while', flush=True)
        ctx, pg = await page(7000, 3); await asyncio.sleep(1.5)
        t = await pg.evaluate(EQ)
        check('0 armor mods' not in t and 'Armor mods: loading' in t, 'while reading, never "0 armor mods"', t[-300:])
        check('Reading names and mods from Bungie' in t and await pg.locator('#loPlugNote').count() == 1, 'it says it is still reading')
        check(await pg.is_disabled('#loSaveEq'), 'Save as build waits for the names')
        check(await until(pg, "document.getElementById('loEquipped').innerText.includes('busy')", 8), 'it says Bungie is busy and that it goes on', await pg.evaluate(EQ))
        check(await until(pg, "document.getElementById('loEquipped').innerText.includes('1 armor mod')", 30), 'then the real count', (await pg.evaluate(EQ))[-300:])
        check(await pg.locator('#loPlugNote').count() == 0 and not await pg.is_disabled('#loSaveEq'), 'the note goes and Save as build works')
        check(sorted(asked) == sorted(set(asked)), 'no definition was fetched twice', sorted(asked))
        await ctx.close()

        print('B. refused for good', flush=True)
        ctx, pg = await page(600000, 1)
        check(await until(pg, "!!document.getElementById('loPlugRetry')", 40), 'gives up after a few waits and offers Try again', (await pg.evaluate(EQ))[-300:])
        t = await pg.evaluate(EQ)
        check('0 armor mods' not in t and 'could not be read' in t, 'and says the list is not complete, never zero', t[-300:])
        check(await pg.is_disabled('#loSaveEq'), 'an incomplete read cannot be saved as a build')
        n = await pg.evaluate('window.__refused'); await asyncio.sleep(5)
        check(await pg.evaluate('window.__refused') == n and n <= 12, 'retries stop', n)
        await pg.evaluate('window.__until = 0'); await pg.click('#loPlugRetry')
        check(await until(pg, "document.getElementById('loEquipped').innerText.includes('1 armor mod') && !document.getElementById('loPlugNote')", 20), 'Try again reads what was missing')
        check(sorted(asked) == sorted(set(asked)), 'still no definition fetched twice')
        await ctx.close()
        check(not perr, 'no page errors %s' % perr[:3])
        await b.close()
    srv.shutdown()
asyncio.run(main())
print('errors', errors)
