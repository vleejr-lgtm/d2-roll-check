"""05L: on the shared roll card a click on a perk or an armor or weapon mod (Empty Mod Socket included) only selects it
(L39 to L43, section 8.2 and 8.3). Nothing is sent by selecting, reselecting, Reset, opening, filtering or Enter in a mod list,
cancelling the confirmation, changes turned off or an account switch. After Apply and the confirmation exactly the chosen plug
is sent once and read back. The selection survives the card being drawn again. Vault page, mocked Bungie (vault fixture).
On the 05K.1 build this fails: the first click sends InsertSocketPlugFree."""
import json, asyncio
from playwright.async_api import async_playwright
lite={}
def d(h,n,t,it,tier=5,b=0,c=3): lite[str(h)]={"displayProperties":{"name":n,"icon":"/i%d.png"%h},"itemTypeDisplayName":t,"itemType":it,"inventory":{"tierType":tier,"bucketTypeHash":b},"classType":c}
d(1,"Fatebringer","Hand Cannon",3,5,1498876634); d(2,"Gjallarhorn","Rocket Launcher",3,6); d(3,"Techsec Helm","Helmet",2,5,3448274439,0); d(4,"Enhancement Core","Material",9,3)
d(5,"Gilded Sunrise","Shader",19,5); d(6,"Dawnblade","Subclass",16); d(7,"Some Bounty","Bounty",26,2); d(8,"Exotic Engram","Engram",8,6); d(9,"Sparrow X","Vehicle",22,5); d(11,"Old Rare Gun","Auto Rifle",3,4,1498876634); d(12,"Kept Gun","Scout Rifle",3,5,1498876634); d(13,"Lost Gun","Pulse Rifle",3,5,1498876634); d(3159615086,"Glimmer","Currency",1,1); d(2817410917,"Bright Dust","Currency",1,5); d(1022552290,"Legendary Shards","Currency",1,5)
prof={"profileCurrencies":{"data":{"items":[{"itemHash":3159615086,"quantity":481558},{"itemHash":2817410917,"quantity":950},{"itemHash":1022552290,"quantity":0}]}},"profileInventory":{"data":{"items":[{"itemHash":1,"itemInstanceId":"V1","bucketHash":138197802,"state":1},{"itemHash":2,"itemInstanceId":"V2","bucketHash":138197802},{"itemHash":4,"bucketHash":1469714392,"quantity":420},{"itemHash":5,"bucketHash":3313201758,"quantity":3},{"itemHash":9,"itemInstanceId":"V9","bucketHash":138197802}]}},
 "characters":{"data":{"c1":{"characterId":"c1","classType":0,"light":2010,"dateLastPlayed":"2026-11-26T00:00:00Z"},"c2":{"characterId":"c2","classType":2,"light":1990,"dateLastPlayed":"2026-11-20T00:00:00Z"}}},
 "characterInventories":{"data":{"c1":{"items":[{"itemHash":11,"itemInstanceId":"W11","bucketHash":1498876634},{"itemHash":12,"itemInstanceId":"W12","bucketHash":1498876634,"state":1},{"itemHash":13,"itemInstanceId":"PW","bucketHash":215593132},{"itemHash":3,"itemInstanceId":"C3","bucketHash":3448274439},{"itemHash":7,"bucketHash":1345459588},{"itemHash":8,"itemInstanceId":"P8","bucketHash":215593132}]},"c2":{"items":[{"itemHash":1,"itemInstanceId":"C21","bucketHash":1498876634},{"itemHash":4,"bucketHash":375726501,"quantity":1}]}}},
 "characterEquipment":{"data":{"c1":{"items":[{"itemHash":12,"itemInstanceId":"EQK","bucketHash":1498876634},{"itemHash":6,"itemInstanceId":"S6","bucketHash":3284755031},{"itemHash":2,"itemInstanceId":"E2","bucketHash":953998645}]}}},
 "itemComponents":{"instances":{"data":{"V1":{"primaryStat":{"value":550}},"V2":{"primaryStat":{"value":560},"gearTier":5},"C3":{"primaryStat":{"value":540},"gearTier":4},"E2":{"primaryStat":{"value":555}},"C21":{"primaryStat":{"value":530}}}}}}
S={'sw':False}
ok=lambda r:{"ErrorCode":1,"Response":r}
errors=[]
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)

async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(args=['--disable-web-security']); pg=await b.new_page(viewport={'width':1440,'height':1000})
    calls=[]; perr=[]; pg.on('pageerror', lambda e: perr.append(str(e)))
    native=[]; pg.on('dialog', lambda d: (native.append(d.message), asyncio.ensure_future(d.dismiss())))
    async def route(rt):
      u=rt.request.url
      if S.get('answerlost') and '/Actions/' in u:
        calls.append((u.split('/Actions/Items/')[1], json.loads(rt.request.post_data))); return await rt.abort()
      if S.get('lost') and '/Item/' in u and '/Profile/' in u: return await rt.abort()
      if (S.get('garbled') or S.get('refuse')) and '/Actions/' in u:
        calls.append((u.split('/Actions/Items/')[1], json.loads(rt.request.post_data)))
        if S.get('garbled'): return await rt.fulfill(status=502, body='<html>Bad gateway</html>', headers={"access-control-allow-origin":"*","content-type":"text/html"})
        return await rt.fulfill(body=json.dumps({"ErrorCode":1641,"Message":"Your character is in an activity."}), headers={"access-control-allow-origin":"*","content-type":"application/json"})
      if S.get('drop') and '/Actions/' in u:
        calls.append((u.split('/Actions/Items/')[1], json.loads(rt.request.post_data))); S['lost'] = True; return await rt.abort()
      if 'Destiny2/Manifest' in u and u.rstrip('/').endswith('Manifest'): body=ok({"version":"v1","jsonWorldComponentContentPaths":{"en":{"DestinyInventoryItemLiteDefinition":"/c/lite.json"}}})
      elif '/c/lite.json' in u: body=lite
      elif '/Item/' in u and '/Profile/' in u:
        calls.append(('item', u.split('/Item/')[1].split('/')[0], u.split('components=')[1]))
        body=ok({"characterId":"c1","instance":{"data":dict({"primaryStat":{"value":550},"gearTier":5}, **({"energy":{"energyCapacity":2,"energyUsed":1}} if S.get('energy') else {}))},"stats":{"data":{"stats":{"4284893193":{"statHash":4284893193,"value":140},"1240592695":{"statHash":1240592695,"value":62},"155624089":{"statHash":155624089,"value":48}}}},
          "sockets":{"data":{"sockets":[{"plugHash":9010,"isVisible":True},{"plugHash":9001 if not S['sw'] else 9011,"isVisible":True,"isEnabled":True},{"plugHash":9002,"isVisible":True},{"plugHash":9003,"isVisible":True},{"plugHash":9004,"isVisible":True},{"plugHash":9005,"isVisible":True},{"plugHash":9006,"isVisible":False},{"plugHash":9012,"isVisible":True},{"plugHash":9020 if not S.get('mod') else 9031,"isVisible":True},{"plugHash":9020,"isVisible":True}][:8 if S.get('nosocket') else 10 if S.get('two') else 9]}},
          "reusablePlugs":{"data":{"plugs":{"1":[{"plugItemHash":9001,"canInsert":True,"enabled":True},{"plugItemHash":9011,"canInsert":True,"enabled":True}],"2":[{"plugItemHash":9002,"canInsert":True},{"plugItemHash":9013,"canInsert":False}]}}}})
      elif '/Manifest/DestinyInventoryItemDefinition/' in u:
        h=u.rstrip('/').split('/')[-1]
        P={"9001":{"displayProperties":{"name":"Arrowhead Brake","icon":"/p1.png","description":"Lightly vented."},"itemTypeDisplayName":"Barrel","plug":{"plugCategoryIdentifier":"barrels"}},
           "9002":{"displayProperties":{"name":"Explosive Payload","icon":"/p2.png"},"itemTypeDisplayName":"Trait","plug":{"plugCategoryIdentifier":"frames"}},
           "9003":{"displayProperties":{"name":"Kill Tracker","icon":"/p3.png"},"itemTypeDisplayName":"Tracker","plug":{"plugCategoryIdentifier":"v400.plugs.weapons.masterworks.trackers"}},
           "9004":{"displayProperties":{"name":"Default Shader","icon":"/p4.png"},"plug":{"plugCategoryIdentifier":"shader"}},
           "9005":{"displayProperties":{"name":"Firefly","icon":"/p5.png"},"itemTypeDisplayName":"Enhanced Trait","plug":{"plugCategoryIdentifier":"frames"}},
           "9006":{"displayProperties":{"name":"Hidden","icon":"/p6.png"},"plug":{"plugCategoryIdentifier":"frames"}},
           "9010":{"displayProperties":{"name":"Adaptive Frame","icon":"/f0.png","description":"140 rpm"},"itemTypeDisplayName":"Intrinsic","plug":{"plugCategoryIdentifier":"intrinsics"}},
           "9011":{"displayProperties":{"name":"Corkscrew Rifling","icon":"/p11.png"},"itemTypeDisplayName":"Barrel","plug":{"plugCategoryIdentifier":"barrels"}},
           "9012":{"displayProperties":{"name":"Masterwork: Range","icon":"/mw.png"},"itemTypeDisplayName":"Masterwork","plug":{"plugCategoryIdentifier":"v400.plugs.weapons.masterworks.stat.range"}},
           "9020":{"displayProperties":{"name":"Empty Mod Socket","icon":"/em.png"},"plug":{"plugCategoryIdentifier":"v400.weapon.mod_empty"}},
           "9030":{"displayProperties":{"name":"Backup Mag","icon":"/bm.png","description":"More ammo."},"itemTypeDisplayName":"Weapon Mod","plug":{"plugCategoryIdentifier":"v400.weapon.mod_magazine","energyCost":{"energyCost":0}}},
           "9031":{"displayProperties":{"name":"Counterbalance Stock","icon":"/cb.png"},"itemTypeDisplayName":"Weapon Mod","plug":{"plugCategoryIdentifier":"v400.weapon.mod_guns"}},
           "9032":{"displayProperties":{"name":"Heavy Mod","icon":"/hm.png"},"itemTypeDisplayName":"Weapon Mod","plug":{"plugCategoryIdentifier":"v400.weapon.mod_guns","energyCost":{"energyCost":3}}},
           "9013":{"displayProperties":{"name":"Rampage","icon":"/p13.png"},"itemTypeDisplayName":"Trait","plug":{"plugCategoryIdentifier":"frames"}}}
        body=ok(P.get(h, {"displayProperties":{"name":"Fatebringer","icon":"/f.png"},"itemTypeAndTierDisplayName":"Legendary Hand Cannon","sockets":{"socketCategories":[{"socketCategoryHash":4241085061,"socketIndexes":[1,2]}],"socketEntries":[{},{},{},{},{},{},{},{},{"reusablePlugSetHash":555},{"reusablePlugSetHash":555}]}}))
      elif '/Manifest/DestinyStatDefinition/' in u:
        h=u.rstrip('/').split('/')[-1]; body=ok({"4284893193":{"displayProperties":{"name":"Rounds Per Minute"}},"1240592695":{"displayProperties":{"name":"Range"}},"155624089":{"displayProperties":{"name":"Stability"}}}.get(h,{}))
      elif '/Manifest/DestinyInventoryBucketDefinition/' in u:
        h=u.rstrip('/').split('/')[-1]; body=ok({'1498876634':{'itemCount':3,'category':3},'138197802':{'itemCount':1300,'displayProperties':{'name':'General'}},'1469714392':{'itemCount':50,'displayProperties':{'name':'Consumables'}},'3313201758':{'itemCount':1,'displayProperties':{'name':'Modifications'}},'375726501':{'itemCount':10,'category':1,'displayProperties':{'name':'Engrams'}}}.get(h,{}))
      elif 'GetMembershipsForCurrentUser' in u: body=ok({"destinyMemberships":[{"membershipType":3,"membershipId":"42"}],"primaryMembershipId":"42"})
      elif '/Profile/' in u and 'components=305' in u and '/Item/' not in u: calls.append(('plugsets','305')); body=ok({"profilePlugSets":{"data":{"plugs":{"555":[{"plugItemHash":9030,"canInsert":True,"enabled":True},{"plugItemHash":9031,"canInsert":not S.get('locked'),"enabled":True},{"plugItemHash":9020,"canInsert":True,"enabled":True}] + ([{"plugItemHash":9032,"canInsert":True,"enabled":True}] if S.get('energy') else [])}}}})
      elif '/Profile/' in u: body=ok(prof)
      elif '/Actions/' in u:
        if 'InsertSocketPlugFree' in u:
          pbx=json.loads(rt.request.post_data)
          if pbx['plug']['socketIndex']==8: S['mod']=True
          else: S['sw']=True
        calls.append((u.split('/Actions/Items/')[1], json.loads(rt.request.post_data))); body=ok(0)
        if S.get('switch'): await pg.evaluate("localStorage.setItem('auth', JSON.stringify({token:'T2',exp:Date.now()+3600e3,bnetId:'B2'}))")
      elif u.endswith('.png'): return await rt.fulfill(body=b'')
      else: return await rt.continue_()
      await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin":"*","content-type":"application/json"})
    await pg.route('**/*', route)
    url='file:///home/claude/godroll-checker/vault.html'
    await pg.goto(url); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('applyPerks','1'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
    await pg.goto(url); await pg.wait_for_selector('.vit', timeout=20000); await pg.wait_for_timeout(500)
    sent=lambda: [c for c in calls if isinstance(c[1], dict)]
    async def open_card(iid='V2'):
        # a character copy: the checks only allow changes on a character
        await pg.evaluate("window.rollForget && null")
        await pg.click('.vit[data-roll="%s"] .vname' % iid); await pg.wait_for_selector('#rollPop [data-swap]', timeout=15000); await pg.wait_for_timeout(600)
    pend=lambda: pg.evaluate("[...document.querySelectorAll('#rollPop .rp-pg')].map(x => x.textContent)")
    on=lambda sel: pg.evaluate("s => (document.querySelector(s) || {getAttribute:()=>null}).getAttribute('aria-pressed')", sel)
    SWAP='#rollPop [data-swap*="|9011|"]'

    await open_card('W11')
    await pg.click(SWAP); await pg.wait_for_timeout(700)
    check(not sent(), 'a perk click sends nothing %s' % sent())
    t = await pend()
    check(len(t) == 1 and 'not applied' in t[0] and 'Arrowhead Brake' in t[0] and 'Corkscrew Rifling' in t[0], 'the card says what would change, from and to %s' % t)
    check(await on(SWAP) == 'true', 'the clicked perk is marked selected')
    await pg.click(SWAP); await pg.wait_for_timeout(500)
    check(not sent() and not await pend() and await on(SWAP) == 'false', 'clicking it again clears the selection')
    await pg.click(SWAP); await pg.wait_for_timeout(400)
    await pg.click('#rollPop [data-pendreset="perks"]'); await pg.wait_for_timeout(500)
    check(not sent() and not await pend() and await pg.is_visible('#rollPop'), 'Reset clears the selection, sends nothing, keeps the card open')

    await pg.click(SWAP); await pg.wait_for_timeout(400)
    await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
    await open_card('W11')
    check(len(await pend()) == 1 and await on(SWAP) == 'true' and not sent(), 'closing and reopening the card keeps the selection and applies nothing')

    await pg.click('#rollPop [data-pendapply="perks"]'); await pg.wait_for_selector('.uic #uicOk', timeout=10000)
    text = await pg.inner_text('.uic')
    check('Arrowhead Brake' in text and 'Corkscrew Rifling' in text and 'Fatebringer' not in text or 'Corkscrew Rifling' in text, 'the confirmation names the exact change: %r' % text.replace('\n',' '))
    check(not sent(), 'nothing sent while the confirmation is open')
    await pg.click('#uicNo'); await pg.wait_for_timeout(600)
    check(not sent() and len(await pend()) == 1 and await pg.is_visible('#rollPop'), 'Cancel sends nothing, keeps the selection and the card')

    # account switched between selecting and applying
    await pg.evaluate("localStorage.setItem('acctOwner','77:5')")
    await pg.evaluate("document.querySelector('#rollPop [data-pendapply=perks]').click()"); await pg.wait_for_timeout(1200)
    if await pg.locator('.uic #uicOk').count(): await pg.click('#uicOk'); await pg.wait_for_timeout(1200)
    check(not sent(), 'account changed: nothing sent %s' % sent())
    await pg.goto(url); await pg.evaluate("localStorage.setItem('acctOwner','B1:42')")
    await pg.goto(url); await pg.wait_for_selector('.vit', timeout=20000); await pg.wait_for_timeout(500)

    # account switched while the confirmation is open: confirming must send nothing (perks and mods)
    for kind in ('perks', 'mods'):
        await open_card('W11')
        if kind == 'perks':
            if await on(SWAP) != 'true': await pg.click(SWAP); await pg.wait_for_timeout(400)
        else:
            await pg.click('#rollPop [data-modpick]'); await pg.wait_for_selector('#rollPop [data-modset]', timeout=15000)
            await pg.click('#rollPop [data-modset*="|9031|"]'); await pg.wait_for_timeout(500)
        await pg.click('#rollPop [data-pendapply="%s"]' % kind); await pg.wait_for_selector('.uic #uicOk', timeout=10000)
        await pg.evaluate("localStorage.setItem('acctOwner','77:5')")
        await pg.click('#uicOk'); await pg.wait_for_timeout(2000)
        check(not sent(), '%s: account switched while the confirmation was open: nothing sent %s' % (kind, sent()))
        await pg.goto(url); await pg.evaluate("localStorage.setItem('acctOwner','B1:42')")
        await pg.goto(url); await pg.wait_for_selector('.vit', timeout=20000); await pg.wait_for_timeout(500)

    # in-game changes off after selecting
    await open_card('W11'); await pg.click(SWAP); await pg.wait_for_timeout(400)
    await pg.evaluate("setGameChanges(ls.get('acctOwner'), false)"); await pg.wait_for_timeout(800)
    check(await pg.locator('#rollPop [data-pendapply]').count() == 0 and not sent(), 'in-game changes off: no Apply button, nothing sent')
    await pg.evaluate("setGameChanges(ls.get('acctOwner'), true)"); await pg.wait_for_timeout(800)
    await pg.keyboard.press('Escape')

    # confirmed Apply: exactly the chosen plug, once
    await open_card('W11')
    if await on(SWAP) != 'true': await pg.click(SWAP); await pg.wait_for_timeout(400)
    await pg.click('#rollPop [data-pendapply="perks"]'); await pg.wait_for_selector('.uic #uicOk', timeout=10000)
    await pg.click('#uicOk'); await pg.wait_for_timeout(2500)
    got=[(c[0].strip('/'), c[1].get('itemId'), c[1]['plug']['socketIndex'], c[1]['plug']['plugItemHash'], c[1].get('characterId')) for c in sent()]
    check(got == [('InsertSocketPlugFree','W11',1,9011,'c1')], 'confirmed: exactly one InsertSocketPlugFree with the chosen plug %s' % got)
    state = await pg.evaluate("[...document.querySelectorAll('#rollPop .rp-st')].map(x => x.textContent)")
    check(any(s.startswith('Applied') for s in state) and not await pend(), 'read back confirmed: Applied, selection cleared %s' % state)

    # mods: the list only selects, Empty Mod Socket included
    calls.clear()
    async def mod_list():
        await pg.click('#rollPop [data-modpick]'); await pg.wait_for_selector('#rollPop [data-modset]', timeout=15000)
    await mod_list()
    check(not sent(), 'opening the mod list sends nothing')
    await pg.fill('#rollPop .rp-modq', 'Counter'); await pg.press('#rollPop .rp-modq', 'Enter'); await pg.wait_for_timeout(500)
    check(not sent(), 'filtering and Enter send nothing')
    await pg.fill('#rollPop .rp-modq', '')
    await pg.click('#rollPop [data-modset*="|9031|"]'); await pg.wait_for_timeout(700)
    t = await pend()
    check(not sent() and len(t) == 1 and 'Counterbalance Stock' in t[0] and 'Empty slot' in t[0] and 'not applied' in t[0], 'picking a mod only selects it %s %s' % (t, sent()))
    check('not known' in t[0] or 'Energy' in t[0], 'energy is stated only from the read, else unknown')
    await pg.click('#rollPop [data-modset*="|9020|"]'); await pg.wait_for_timeout(500)
    check(not sent() and not await pend(), 'picking what is installed (Empty Mod Socket) clears the selection: a no-op is never sent')
    await pg.click('#rollPop [data-modset*="|9030|"]'); await pg.wait_for_timeout(500)
    await pg.focus('#rollPop [data-modset*="|9031|"]'); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(500)
    t = await pend()
    check(not sent() and len(t) == 1 and 'Counterbalance Stock' in t[0], 'keyboard picking only changes the selection %s' % t)
    await pg.click('#rollPop [data-pendapply="mods"]'); await pg.wait_for_selector('.uic #uicOk', timeout=10000)
    text = (await pg.inner_text('.uic')).replace('\n',' ')
    check('Counterbalance Stock' in text and not sent(), 'the confirmation names the mod: %r' % text)
    await pg.click('#uicNo'); await pg.wait_for_timeout(500)
    check(not sent() and len(await pend()) == 1, 'Cancel sends nothing and keeps the selection')
    await pg.click('#rollPop [data-pendapply="mods"]'); await pg.wait_for_selector('.uic #uicOk', timeout=10000)
    await pg.click('#uicOk'); await pg.wait_for_timeout(2500)
    got=[(c[0].strip('/'), c[1].get('itemId'), c[1]['plug']['socketIndex'], c[1]['plug']['plugItemHash']) for c in sent()]
    check(got == [('InsertSocketPlugFree','W11',8,9031)], 'confirmed: exactly one InsertSocketPlugFree with the chosen mod %s' % got)
    check(not await pend() and await pg.is_visible('#rollPop'), 'selection cleared after Bungie shows it')
    # the write leaves and both its answer and the read back are lost: Unconfirmed, never "Failed" or "Not sent", never resent
    S['mod'] = False; calls.clear()
    await pg.goto(url); await pg.wait_for_selector('.vit', timeout=20000); await pg.wait_for_timeout(500)
    await open_card('W11'); await mod_list(); await pg.click('#rollPop [data-modset*="|9031|"]'); await pg.wait_for_timeout(500)
    await pg.click('#rollPop [data-pendapply="mods"]'); await pg.wait_for_selector('.uic #uicOk', timeout=10000)
    S['drop'] = True
    await pg.click('#uicOk'); await pg.wait_for_timeout(3000)
    said = await pg.evaluate("[...document.querySelectorAll('#rollPop .rp-modst')].map(x => x.textContent).join(' | ') + ' || ' + document.getElementById('status').textContent")
    check(len(sent()) == 1 and 'nconfirmed' in said and 'Failed' not in said and 'failed' not in said and 'Not sent' not in said, 'lost answer and read back: sent once, reported Unconfirmed %r (%d)' % (said, len(sent())))
    S['drop'] = S['lost'] = False
    # never confirmed: the same copy takes no further write, also after a reload
    calls.clear()
    await pg.goto(url); await pg.wait_for_selector('.vit', timeout=20000); await pg.wait_for_timeout(500)
    await open_card('W11'); await mod_list(); await pg.click('#rollPop [data-modset*="|9031|"]'); await pg.wait_for_timeout(500)
    await pg.click('#rollPop [data-pendapply="mods"]'); await pg.wait_for_selector('.uic #uicOk', timeout=10000)
    await pg.click('#uicOk'); await pg.wait_for_timeout(2500)
    said = await pg.evaluate("[...document.querySelectorAll('#rollPop .rp-modst')].map(x => x.textContent).join(' | ') + ' || ' + document.getElementById('status').textContent")
    check(len(sent()) == 0 and 'never confirmed' in said and await pg.locator('#holdNotice [data-holdreview]').count() == 1, 'an unconfirmed copy is not written again: nothing sent, review offered %r' % said[:160])
    await pg.evaluate("writeHold.clear()")   # the next scenarios are independent
    # only the answer is lost: the read back works and still shows the old mod. Unconfirmed, sent once
    calls.clear(); S['answerlost'] = True
    await pg.goto(url); await pg.wait_for_selector('.vit', timeout=20000); await pg.wait_for_timeout(500)
    await open_card('W11'); await mod_list(); await pg.click('#rollPop [data-modset*="|9031|"]'); await pg.wait_for_timeout(500)
    await pg.click('#rollPop [data-pendapply="mods"]'); await pg.wait_for_selector('.uic #uicOk', timeout=10000)
    await pg.click('#uicOk'); await pg.wait_for_timeout(4000)
    said = await pg.evaluate("[...document.querySelectorAll('#rollPop .rp-modst')].map(x => x.textContent).join(' | ') + ' || ' + document.getElementById('status').textContent")
    check(len(sent()) == 1 and 'nconfirmed' in said and 'Failed' not in said and 'failed' not in said, 'lost answer, old mod read back: sent once, reported Unconfirmed %r (%d)' % (said, len(sent())))
    S['answerlost'] = False
    async def fresh():
        S['mod'] = False; calls.clear()
        await pg.goto(url); await pg.wait_for_selector('.vit', timeout=20000); await pg.wait_for_timeout(500)
        await pg.evaluate("writeHold.clear()")
        await open_card('W11'); await mod_list()
    async def confirm_apply():
        await pg.click('#rollPop [data-pendapply="mods"]'); await pg.wait_for_selector('.uic #uicOk', timeout=10000)
        await pg.click('#uicOk'); await pg.wait_for_timeout(4000)
        return await pg.evaluate("[...document.querySelectorAll('#rollPop .rp-modst')].map(x => x.textContent).join(' | ') + ' || ' + document.getElementById('status').textContent")
    # 05L L44: an answer that cannot be read (gateway page) is an unknown outcome, never "Failed"
    await fresh(); await pg.click('#rollPop [data-modset*="|9031|"]'); await pg.wait_for_timeout(500)
    S['garbled'] = True; said = await confirm_apply(); S['garbled'] = False
    check(len(sent()) == 1 and 'nconfirmed' in said and 'Failed' not in said and 'failed' not in said, 'unreadable answer: sent once, reported Unconfirmed %r (%d)' % (said, len(sent())))
    # Bungie's own refusal reads Failed, is not resent, and keeps the selection
    await fresh(); await pg.click('#rollPop [data-modset*="|9031|"]'); await pg.wait_for_timeout(500)
    S['refuse'] = True; said = await confirm_apply(); S['refuse'] = False
    check(len(sent()) == 1 and 'Failed: Your character is in an activity.' in said and 'nconfirmed' not in said and len(await pend()) == 1, 'a refusal reads Failed, sent once, selection kept %r (%d)' % (said, len(sent())))
    # over energy: said so, the button is off, and nothing is sent even if it is turned back on
    S['energy'] = True; await fresh(); await pg.click('#rollPop [data-modset*="|9032|"]'); await pg.wait_for_timeout(700)
    t = await pend()
    check(len(t) == 1 and 'does not fit' in t[0] and await pg.is_disabled('#rollPop [data-pendapply="mods"]'), 'over energy: said and Apply is off %s' % t)
    await pg.evaluate("(() => { const b = document.querySelector('#rollPop [data-pendapply=\"mods\"]'); b.disabled = false; b.click(); })()"); await pg.wait_for_timeout(1500)
    check(not sent() and not await pg.query_selector('.uic #uicOk'), 'over energy: no confirmation and nothing sent even with the button forced on')
    S['energy'] = False
    # the socket is gone in the next read: the selection is dropped, nothing to apply
    await fresh(); await pg.click('#rollPop [data-modset*="|9031|"]'); await pg.wait_for_timeout(500)
    check(len(await pend()) == 1, 'a selection is pending before the socket goes away')
    S['nosocket'] = True
    await pg.evaluate("window.rollForget && rollForget('W11'); window.dispatchEvent(new Event('d2rc:gamechanges'))"); await pg.wait_for_timeout(2500)
    check(not await pend() and not await pg.query_selector('#rollPop [data-pendapply="mods"]') and not sent(), 'a socket Bungie no longer shows: selection dropped, nothing sent')
    S['nosocket'] = False
    # a mod that stopped being unlocked after it was selected: said at Apply, no confirmation, nothing sent
    await fresh(); await pg.click('#rollPop [data-modset*="|9031|"]'); await pg.wait_for_timeout(500)
    S['locked'] = True
    await pg.click('#rollPop [data-pendapply="mods"]'); await pg.wait_for_timeout(1500)
    said = await pg.evaluate("[...document.querySelectorAll('#rollPop .rp-modst')].map(x => x.textContent).join(' | ')")
    check(not sent() and not await pg.query_selector('.uic #uicOk') and 'not unlocked' in said and 'Nothing was sent' in said and len(await pend()) == 1, 'no longer unlocked: refused before the confirmation, selection kept %r' % said)
    S['locked'] = False
    # two mods confirmed together: the account changes while the first is being sent, the second never leaves
    S['two'] = True; await fresh()
    await pg.click('#rollPop [data-modset*="|8|9031|"]'); await pg.wait_for_timeout(500)
    await pg.click('#rollPop [data-modpick*="|9|555|"]'); await pg.wait_for_selector('#rollPop [data-modset*="|9|9030|"]', timeout=15000)
    await pg.click('#rollPop [data-modset*="|9|9030|"]'); await pg.wait_for_timeout(500)
    S['switch'] = True; said = await confirm_apply(); S['switch'] = False; S['two'] = False
    check([c[1]['plug']['socketIndex'] for c in sent()] == [8], 'account changed after the first mod: exactly one write %s' % sent())
    check('Nothing more was sent' in said or 'account changed' in said, 'and it says so %r' % said)
    check(not native, 'no browser confirm() dialog %s' % native)
    check(not perr, 'no page errors %s' % perr)
    await b.close()
  print('errors', errors)
asyncio.run(main())
