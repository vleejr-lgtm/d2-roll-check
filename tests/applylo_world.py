"""Shared fixture for the Task 05E page tests (e2e_apply_loadout.py, e2e_opt_workflow.py): the Armor 3.0 profile of
e2e_build_creator.py (three classes, 8 pieces per slot, tuning, stat mods, plug sets) turned into a mutable mocked
Bungie world. TransferItem, EquipItem and InsertSocketPlugFree change it like Bungie would; the single item read
answers from it. Every request is recorded; scripted failures, slow answers and no-op answers per action number.
Fixtures only: nothing here talks to Bungie."""
import json, asyncio, os
import sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'ops'))
from netguard import local_only
_here = os.path.dirname(os.path.abspath(__file__))
_src = open(os.path.join(_here, 'e2e_build_creator.py'), encoding='utf-8').read().split('\nasync def main():')[0]
exec(compile(_src, 'e2e_build_creator.py (fixture part)', 'exec'), globals())

VAULT = 138197802
ARMOR[:] = [list(a) for a in ARMOR]          # (iid, hash, cls, slot, where, exo, base), where: eq / inv / vault
WEAP = [['K1', 2001, 2, 'kinetic', 'eq'], ['K9', 2001, 2, 'kinetic', 'vault']]  # the equipped Fatebringer and a spare one in the vault
inst['K9'] = {"primaryStat": {"value": 551}}
W = {'actions': [], 'fail': {}, 'slow': 0, 'noop': {}, 'hold': None, 'acct': 'A'}
_prof = profile
def profile2():
    p = _prof()
    eqw = p['characterEquipment']['data']['w1']['items']
    eqw[:] = [x for x in eqw if x['itemInstanceId'] != 'K1']
    for iid, h, cls, slot, where in WEAP:
        x = it(h, iid, {'kinetic': K}[slot])
        if where == 'vault': p['profileInventory']['data']['items'].append(x)
        elif where == 'eq': p['characterEquipment']['data'][CHAR[cls]]['items'].append(x)
        else: p['characterInventories']['data'][CHAR[cls]]['items'].append(x)
    return p
def find(iid):
    for a in ARMOR:
        if a[0] == iid: return ('a', a)
    for w in WEAP:
        if w[0] == iid: return ('w', w)
    return (None, None)
def item_resp(iid):
    k, a = find(iid)
    if not a: return None
    where, cls, slot = (a[4], a[2], a[3])
    b = BUCK[slot] if k == 'a' else K
    r = {"item": {"data": {"itemHash": a[1], "itemInstanceId": iid, "location": 2 if where == 'vault' else 1, "bucketHash": VAULT if where == 'vault' else b, "transferStatus": 1 if where == 'eq' else 0}}}
    if where != 'vault': r["characterId"] = CHAR[cls]
    if iid in sockets: r["sockets"] = {"data": sockets[iid]}
    r["reusablePlugs"] = {"data": reus.get(iid, {"plugs": {}})}
    r["instance"] = {"data": inst.get(iid, {})}
    return r
def apply_action(path, b):
    k, a = find(str(b.get('itemId')))
    if 'TransferItem' in path:
        if b['transferToVault']: a[4] = 'vault'
        else:
            if CHAR[a[2]] != b['characterId']: raise Exception('wrong character')
            a[4] = 'inv'
    elif 'EquipItem' in path:
        for o in ARMOR + WEAP:
            if o[2] == a[2] and o[3] == a[3] and o[4] == 'eq': o[4] = 'inv'
        a[4] = 'eq'
    elif 'InsertSocketPlugFree' in path:
        sockets[str(b['itemId'])]['sockets'][b['plug']['socketIndex']]['plugHash'] = b['plug']['plugItemHash']
ok = lambda r: {"ErrorCode": 1, "Response": r}

def make_route(LOG):
    """The Bungie mock for a browser context (LOG is the test's request log; the fixture profile reads its own STATE)."""
    async def route(rt):
        u = rt.request.url
        if '127.0.0.1' in u: return await rt.continue_()
        LOG['reqs'].append(u)
        if '/Manifest/DestinyInventoryItemDefinition/' in u:
            h = int(u.rstrip('/').split('/')[-1]); dd = DEFS.get(h)
            if not dd and str(h) in lite: dd = dict(lite[str(h)], hash=h)
            if dd and str(h) in lite: dd = dict(dd, inventory=lite[str(h)]['inventory'], classType=lite[str(h)]['classType'])
            body = ok(dd or {"hash": h, "displayProperties": {"name": "Plug %d" % h}, "plug": {"plugCategoryIdentifier": ""}})
        elif '/Manifest/DestinyInventoryBucketDefinition/' in u:
            h = int(u.rstrip('/').split('/')[-1]); body = ok({"hash": h, "itemCount": 700 if h == VAULT else 10})
        elif '/Manifest/Destiny' in u: body = ok({})
        elif 'Destiny2/Manifest' in u: body = ok({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json", "DestinyEquipableItemSetDefinition": "/c/sets.json"}}})
        elif '/c/lite.json' in u: body = lite
        elif '/c/sets.json' in u: body = SETDEFS
        elif 'GetMembershipsForCurrentUser' in u:
            a = W['acct']
            body = ok({"destinyMemberships": [{"membershipType": 3, "membershipId": "42" if a == 'A' else "77"}], "primaryMembershipId": "42" if a == 'A' else "77", "bungieNetUser": {"membershipId": "B1" if a == 'A' else "B2", "cachedBungieGlobalDisplayName": "Fixture", "cachedBungieGlobalDisplayNameCode": 7}})
        elif '/Item/' in u:
            iid = u.split('/Item/')[1].split('/')[0]
            r = item_resp(iid); body = ok(r) if r else {"ErrorCode": 1623, "Message": "The item requested was not found"}
        elif '/Profile/' in u:
            c = u.split('components=')[-1]; LOG['comps'].append(c); LOG['profiles'] += 1; STATE['comps'].append(c)
            body = ok(profile2())
        elif '/Actions/' in u:
            b = json.loads(rt.request.post_data or '{}'); W['actions'].append([u.split('/Platform')[1], b]); n = len(W['actions'])
            if W['slow']: await asyncio.sleep(W['slow'])
            f = W['fail'].get(n)
            if f: body = {"ErrorCode": f[0], "ErrorStatus": "Fixture", "Message": f[1]}
            else:
                if not W['noop'].get(n): apply_action(u, b)
                body = ok(0)
        elif u.endswith('.png') or u.endswith('.jpg'): return await rt.fulfill(body=b'')
        else: return await local_only(rt)
        await rt.fulfill(body=json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": "application/json"})
    return route
errors = []
def check(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: errors.append(m)
def where(iid): return find(iid)[1][4]
def plugat(iid, i): return sockets[iid]['sockets'][i]['plugHash']
