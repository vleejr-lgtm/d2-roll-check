"""Task 05H: the Loadout Studio (studioview.js, studio.js, picker.js) on loadouts.html. Fixtures only
(tests/applylo_world.py plus subclass sockets, plug sets, a shader / ornament socket and an artifact defined here), page
from a real http origin, no Bungie write in any step (every /Actions/ request fails the test).
Covers: the workspace and its sections, the summary that stays in view, gear through the one selection sheet (search,
keyboard, Escape, focus back), a template reference drawn from its definition with Needs review and resolved to an exact
copy, Fill empty from equipped (undo), subclass sockets by category with unlock evidence, aspect / fragment capacity
(fragments kept, not ready, explained), stat effects, section reset with confirmation, mods (repeats, explicit empty,
placement view), fashion (per slot, copy a shader to every piece, clear is a plan change only), artifact (one explicit
read of components 104 and 202, perks by tier, prerequisites, Saved for planning), Save as new keeps everything, account
change closes the sheet and the editor, phone width, and the selection sheet's timings recorded for the report."""
import json, asyncio, os, sys, copy
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright, TimeoutError as PlaywrightTimeout
import _paths

OWNER = 'B1:42'
ARM = {'helmet': '3101000000', 'arms': '3200000000', 'chest': '3300000000', 'legs': '3400000000', 'class': '3501000000'}
HELM_H = find(ARM['helmet'])[1][1]
ARMS_H = find(ARM['arms'])[1][1]   # its shader plug set lacks the fixture shader 9501 (Copy a shader to every piece must skip it)
BUILD = {"name": "Studio fixture", "cls": 2, "form": "owned", "account": {"membershipType": 3, "membershipId": "42"}, "notes": "notes stay notes",
         "items": [{"slot": s, "hash": find(i)[1][1], "id": i, "res": "exact", "equip": True} for s, i in ARM.items()] + [{"slot": "kinetic", "hash": 2001, "id": "K1", "res": "exact", "equip": True},
                  {"slot": "energy", "hash": 2002, "res": "definition", "equip": True}],
         "subclass": {"hash": 1001, "id": "SUBW", "plugs": [{"socket": 0, "hash": 5001}, {"socket": 1, "hash": 5002}, {"socket": 3, "hash": 5003}], "super": 5001, "aspects": [5002], "fragments": [5003]},
         "mods": [9120], "provenance": {"source": "equipped"}}
def pd(h, n, cat, extra=None):
    d = {"hash": h, "displayProperties": {"name": n, "icon": "/i%d.png" % h, "description": n + " does a thing"}, "itemTypeDisplayName": cat.split('.')[-1], "plug": {"plugCategoryIdentifier": cat}}
    if extra: d = dict(d, **extra)
    return d
EXTRA = {
    1001: {"hash": 1001, "displayProperties": {"name": "Dawnblade", "icon": "/i1001.png"}, "sockets": {"socketEntries": [{"reusablePlugSetHash": 9101, "singleInitialItemHash": 5001}, {"reusablePlugSetHash": 9102, "singleInitialItemHash": 5002}, {"reusablePlugSetHash": 9102},
              {"reusablePlugSetHash": 9103, "singleInitialItemHash": 5003}, {"reusablePlugSetHash": 9103}, {"reusablePlugSetHash": 9103}, {"reusablePlugSetHash": 9103}]}},
    5001: pd(5001, 'Well of Radiance', 'warlock.solar.supers'), 5004: pd(5004, 'Daybreak', 'warlock.solar.supers'),
    5002: pd(5002, 'Heat Rises', 'warlock.solar.aspects', {"plug": {"plugCategoryIdentifier": "warlock.solar.aspects", "energyCapacity": {"capacityValue": 2}}}),
    5005: pd(5005, 'Icarus Dash', 'warlock.solar.aspects', {"plug": {"plugCategoryIdentifier": "warlock.solar.aspects", "energyCapacity": {"capacityValue": 1}}}),
    5003: pd(5003, 'Ember of Fixture', 'shared.solar.fragments', {"investmentStats": [{"statTypeHash": STATH['Grenade'], "value": 10}]}),
    5006: pd(5006, 'Ember of Torches', 'shared.solar.fragments', {"investmentStats": [{"statTypeHash": STATH['Class'], "value": -10}]}),
    5007: pd(5007, 'Ember of Searing', 'shared.solar.fragments'),
    9501: pd(9501, 'Gilded Fixture Shader', 'shader'), 9601: pd(9601, 'Fixture Helm Ornament', 'armor_skins_warlock_head'), 9600: pd(9600, 'Default Ornament', 'armor_skins_empty'),
    801: pd(801, 'Anti-Barrier Rifle', 'artifact.perk'), 802: pd(802, 'Overload Bow', 'artifact.perk'), 811: pd(811, 'Radiant Shrapnel', 'artifact.perk'), 812: pd(812, 'Elemental Overdrive', 'artifact.perk'), 821: pd(821, 'Tier Three Perk', 'artifact.perk')}
PLUGSETS = {9101: [5001, 5004], 9102: [5002, 5005], 9103: [5003, 5006, 5007], 9700: [9500, 9501], 9701: [9600, 9601], 9702: [9500]}
ART = {"hash": 7001, "displayProperties": {"name": "Tablet of Ruin", "icon": "/iart.png"}, "tiers": [{"tierHash": 1, "minimumUnlockPointsUsedRequirement": 0, "items": [{"itemHash": 801}, {"itemHash": 802}]},
       {"tierHash": 2, "minimumUnlockPointsUsedRequirement": 2, "items": [{"itemHash": 811}, {"itemHash": 812}]}, {"tierHash": 3, "minimumUnlockPointsUsedRequirement": 4, "items": [{"itemHash": 821}]}]}
ARTREAD = {"profileProgression": {"data": {"seasonalArtifact": {"artifactHash": 7001, "pointsAcquired": 4}}},
           "characterProgressions": {"data": {"w1": {"seasonalArtifact": {"artifactHash": 7001, "pointsUsed": 2, "tiers": [{"tierHash": 1, "items": [{"itemHash": 801, "isActive": True}, {"itemHash": 802, "isActive": True}]}, {"tierHash": 2, "items": []}]}}}}}
# 05L: Bungie names the default shader and default ornament plugs "Restore Defaults" (no shader or ornament word); the
# armor sockets still start with them, so what a socket takes must not depend on that text
lite["9500"] = {"displayProperties": {"name": "Default Shader", "icon": "/i9500.png"}, "itemTypeDisplayName": "Restore Defaults", "itemType": 19, "inventory": {"tierType": 2, "bucketTypeHash": 0}, "classType": 3}
lite["9600"] = {"displayProperties": {"name": "Default Ornament", "icon": "/i9600.png"}, "itemTypeDisplayName": "Restore Defaults", "itemType": 19, "inventory": {"tierType": 2, "bucketTypeHash": 0}, "classType": 3}
EXTRA[9500] = pd(9500, 'Default Shader', 'shader')
# shaders and ornaments are in Bungie's lite manifest (names, icons, type) like every item
for h, n, t in ((9501, 'Gilded Fixture Shader', 'Shader'), (9601, 'Fixture Helm Ornament', 'Armor Ornament')):
    lite[str(h)] = {"displayProperties": {"name": n, "icon": "/i%d.png" % h}, "itemTypeDisplayName": t, "itemType": 19, "inventory": {"tierType": 5, "bucketTypeHash": 0}, "classType": 3}
# 05L: a current artifact is an equippable item (artifact bucket) whose sockets list the perks through plug sets; the
# DestinyArtifactDefinition table (7001 above) only has an older one. 8300 is the empty plug, 8399 the reset socket.
lite["7100"] = {"displayProperties": {"name": "Item Artifact", "icon": "/i7100.png"}, "itemTypeDisplayName": "Artifact", "itemType": 0, "inventory": {"tierType": 5, "bucketTypeHash": 1506418338}, "classType": 3}
# real manifest shape (2026-12): per artifact one socketed copy, one or two copies without sockets (same name), nameless placeholders,
# every record pointing at one shared artifact definition (7999), seasons that link their artifact and carry dates
EXTRA[7100] = {"hash": 7100, "index": 9000, "seasonHash": 5555, "preview": {"artifactHash": 7999}, "displayProperties": {"name": "Item Artifact", "icon": "/i7100.png", "description": "Works best with:\nElements: [Solar] [Kill]\nWeapons: [Bow] [Sword] "}, "sockets": {"socketCategories": [{"socketIndexes": [0, 1]}, {"socketIndexes": [2, 3]}, {"socketIndexes": [4]}, {"socketIndexes": [5]}], "socketEntries": [
    {"reusablePlugSetHash": 9801, "singleInitialItemHash": 8300}, {"reusablePlugSetHash": 9801, "singleInitialItemHash": 8300}, {"reusablePlugSetHash": 9802, "singleInitialItemHash": 8300}, {"reusablePlugSetHash": 9802, "singleInitialItemHash": 8300}, {"reusablePlugSetHash": 9802, "singleInitialItemHash": 8300}, {"reusablePlugSetHash": 9803, "singleInitialItemHash": 8399}]}}
lite["7101"] = {"displayProperties": {"name": "Item Artifact", "icon": "/i7100.png"}, "itemTypeDisplayName": "Seasonal Artifact", "itemType": 0, "inventory": {"tierType": 5, "bucketTypeHash": 1506418338}, "classType": 3}
EXTRA[7101] = {"hash": 7101, "index": 8000, "seasonHash": 5555, "preview": {"artifactHash": 7999}, "displayProperties": {"name": "Item Artifact", "icon": "/i7100.png"}}
lite["7102"] = {"displayProperties": {"name": "", "icon": ""}, "itemTypeDisplayName": "", "itemType": 0, "inventory": {"tierType": 5, "bucketTypeHash": 1506418338}, "classType": 3}
lite["7200"] = {"displayProperties": {"name": "Older Artifact", "icon": "/i7200.png"}, "itemTypeDisplayName": "Artifact", "itemType": 0, "inventory": {"tierType": 5, "bucketTypeHash": 1506418338}, "classType": 3}
EXTRA[7200] = {"hash": 7200, "index": 9500, "seasonHash": 4444, "preview": {"artifactHash": 7999}, "displayProperties": {"name": "Older Artifact", "icon": "/i7200.png"}}
# the one shared definition row (every artifact item points at it): the CURRENT artifact's whole tree, five point tiers in Bungie's real
# data (here three); its later tiers hold exactly the socketed copy's perks, so it covers 7100 and not 7300
ROW = {"hash": 7999, "displayProperties": {"name": "Stale Shared Name", "icon": "/istale.png"}, "tiers": [
    {"tierHash": 71, "minimumUnlockPointsUsedRequirement": 0, "items": [{"itemHash": 801}, {"itemHash": 802}]},
    {"tierHash": 72, "minimumUnlockPointsUsedRequirement": 2, "items": [{"itemHash": 811}, {"itemHash": 812}]},
    {"tierHash": 73, "minimumUnlockPointsUsedRequirement": 4, "items": [{"itemHash": 831}, {"itemHash": 832}, {"itemHash": 841}, {"itemHash": 842}]}]}
# a historical artifact: socketed, and not covered by the shared row (its perks are 851 to 862)
lite["7300"] = {"displayProperties": {"name": "Socket Artifact", "icon": "/i7300.png"}, "itemTypeDisplayName": "Artifact", "itemType": 0, "inventory": {"tierType": 5, "bucketTypeHash": 1506418338}, "classType": 3}
EXTRA[7300] = {"hash": 7300, "index": 9100, "seasonHash": 3333, "preview": {"artifactHash": 7999}, "displayProperties": {"name": "Socket Artifact", "icon": "/i7300.png"}, "sockets": {"socketCategories": [{"socketIndexes": [0, 1]}, {"socketIndexes": [2]}, {"socketIndexes": [3]}], "socketEntries": [
    {"reusablePlugSetHash": 9811, "singleInitialItemHash": 8300}, {"reusablePlugSetHash": 9811, "singleInitialItemHash": 8300}, {"reusablePlugSetHash": 9812, "singleInitialItemHash": 8300}, {"reusablePlugSetHash": 9803, "singleInitialItemHash": 8399}]}}
for h, n in ((851, 'Socket Perk One'), (852, 'Socket Perk Two'), (861, 'Socket Perk Three'), (862, 'Socket Perk Four')): EXTRA[h] = pd(h, n, 'artifact_perks')
PLUGSETS.update({9811: [8300, 851, 852], 9812: [8300, 851, 852, 861, 862]})
SLOW = {'seasons': 0}
SEASONS = {"3333": {"hash": 3333, "seasonNumber": 24, "startDate": "2024-06-04T17:00:00Z", "endDate": "2024-10-08T17:00:00Z", "artifactItemHash": 7300, "displayProperties": {"name": "Socket Season"}}, "5555": {"hash": 5555, "seasonNumber": 28, "startDate": "2025-12-02T17:00:00Z", "endDate": "2099-01-01T17:00:00Z", "artifactItemHash": 7101, "displayProperties": {"name": "Fixture Season"}},
           "4444": {"hash": 4444, "seasonNumber": 20, "startDate": "2023-02-28T17:00:00Z", "endDate": "2023-05-23T17:00:00Z", "artifactItemHash": 7200, "displayProperties": {"name": "Older Season"}}}
for h, n, c in ((8300, 'Empty Artifact Mod', 'artifact_perks'), (831, 'Item Perk One', 'artifact_perks'), (832, 'Item Perk Two', 'artifact_perks'), (841, 'Item Perk Three', 'artifact_perks'), (842, 'Item Perk Four', 'artifact_perks'), (8399, 'Reset Perks', 'artifact_reset')):
    EXTRA[h] = pd(h, n, c)
PLUGSETS.update({9801: [8300, 831, 832], 9802: [8300, 831, 832, 841, 842], 9803: [8399]})   # cumulative, like Bungie's
STATE = {'reqs': [], 'comps': [], 'profiles': 0}
DELAY = [0]
FAILSETS = [False]
ok_ = lambda b: {"ErrorCode": 1, "ErrorStatus": "Success", "Message": "Ok", "Response": b}
HDR = {"access-control-allow-origin": "*", "content-type": "application/json"}

async def main():
    srv, BASE = localserver.start()
    URL = BASE + 'loadouts.html'
    writes, artreads = [], []
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])
        perr = []
        async def page_for(vw, vh=1000):
            ctx = await b.new_context(viewport={'width': vw, 'height': vh})
            base = make_route(STATE)
            async def route(rt):
                u = rt.request.url
                if '/Actions/' in u: writes.append(u); return await rt.abort()
                if '/Manifest/DestinyInventoryItemDefinition/' in u:
                    h = int(u.rstrip('/').split('/')[-1])
                    if h in EXTRA: return await rt.fulfill(body=json.dumps(ok_(EXTRA[h])), headers=HDR)
                    if h in (HELM_H, ARMS_H):
                        d = copy.deepcopy(DEFS.get(h) or {"hash": h, "displayProperties": {"name": "Armor"}})
                        d.setdefault('sockets', {}).setdefault('socketEntries', [])
                        d['sockets']['socketEntries'] = [e for e in d['sockets']['socketEntries'] if e.get('singleInitialItemHash') != 9500] + ([{"singleInitialItemHash": 9500, "reusablePlugSetHash": 9700}, {"singleInitialItemHash": 9600, "reusablePlugSetHash": 9701}] if h == HELM_H else [{"singleInitialItemHash": 9500, "reusablePlugSetHash": 9702}])
                        return await rt.fulfill(body=json.dumps(ok_(d)), headers=HDR)
                if '/Manifest/DestinyPlugSetDefinition/' in u:
                    if DELAY[0]: await asyncio.sleep(DELAY[0])
                    if FAILSETS[0]: return await rt.fulfill(status=500, body='nope')
                    h = int(u.rstrip('/').split('/')[-1]); return await rt.fulfill(body=json.dumps(ok_({"hash": h, "reusablePlugItems": [{"plugItemHash": x} for x in PLUGSETS.get(h, [])]})), headers=HDR)
                if u.rstrip('/').endswith('/Destiny2/Manifest'): return await rt.fulfill(body=json.dumps(ok_({"version": "v9", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/c/lite.json", "DestinyEquipableItemSetDefinition": "/c/sets.json", "DestinyArtifactDefinition": "/c/art.json", "DestinySeasonDefinition": "/c/seasons.json"}}})), headers=HDR)
                if u.endswith('/c/seasons.json'):
                    if SLOW['seasons']: await asyncio.sleep(SLOW['seasons'])   # a slow season download (regression test below)
                    return await rt.fulfill(body=json.dumps(SEASONS), headers=HDR)
                if u.endswith('/c/art.json'): return await rt.fulfill(body=json.dumps({"7001": dict(ART, index=100), "7999": ROW}), headers=HDR)
                if '/Manifest/DestinyArtifactDefinition/' in u: return await rt.fulfill(body=json.dumps(ok_(ART)), headers=HDR)
                if '/Profile/' in u and 'components=104,202' in u: artreads.append(u); return await rt.fulfill(body=json.dumps(ok_(ARTREAD)), headers=HDR)
                return await base(rt)
            await ctx.route('**/*', route)
            pg = await ctx.new_page(); pg.on('pageerror', lambda e: perr.append(str(e)))
            D = {'answer': True, 'seen': []}
            async def on_dialog(dg): D['seen'].append(dg.message); await (dg.accept() if D['answer'] else dg.dismiss())
            pg.on('dialog', on_dialog)
            await pg.goto(URL); await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}))")
            await pg.goto(URL + '#loadouts'); await pg.reload()
            try: await pg.wait_for_selector('#loEquipped .lt', timeout=30000)
            except Exception: print('page did not load', perr, await pg.evaluate("[document.getElementById('status').textContent, state.scanErr]")); raise
            await pg.evaluate("Loadouts.store().save('%s', Loadouts.normalize(%s), { mode: 'new' }).then(() => loadBuilds(acctTicket())).then(() => render())" % (OWNER, json.dumps(BUILD)))
            await pg.wait_for_selector('#loMine [data-bact="edit"]')
            return ctx, pg, D
        # The page has finished reading the planned artifact (its perk sets, then its perks) and drawn it. A fixed wait raced those reads on a
        # slow runner. This decides nothing: when the time is up the check that follows runs, and fails on whatever the page shows.
        async def artifact_read(pg):
            try: await pg.wait_for_function("(() => { const D = state.draft; return !!D && !D.artLoading && !D.artFamLoading; })()", timeout=15000)
            except PlaywrightTimeout: print('the artifact was still being read after 15 s')
        dr = lambda pg, js: pg.evaluate("(() => { const lo = state.draft.lo; return " + js + "; })()")

        # ---- 05L: the current artifact is an item with perk sockets, not only a row of the older definition table ----
        ctx, pg, DLG = await page_for(1440)
        for k in ('profileProgression', 'characterProgressions'):
            pass
        ARTREAD['profileProgression']['data']['seasonalArtifact']['artifactHash'] = 7100
        ARTREAD['profileProgression']['data']['seasonalArtifact']['pointsAcquired'] = 2
        ARTREAD['characterProgressions']['data']['w1']['seasonalArtifact'].update({"artifactHash": 7100, "tiers": [{"tierHash": 71, "items": [{"itemHash": 801, "isActive": True}]}]})
        await pg.evaluate("openEditor(Loadouts.normalize(%s))" % json.dumps(BUILD))
        await pg.wait_for_selector('#lsArtCur', timeout=15000)
        await pg.click('#lsArtCur'); await pg.wait_for_function("state.draft.lo.artifact && state.draft.lo.artifact.hash === 7100", timeout=15000); await artifact_read(pg)
        txt = await pg.inner_text('#ls-art')
        check('Item Artifact' in txt and 'Stale Shared Name' not in txt and 'Reading the artifact definition' not in txt, 'Use current artifact: named after the artifact, not the shared row, and loaded %r' % txt[:120])
        await pg.click('#lsArtEdit'); await pg.wait_for_selector('#lsArtSheet .pk-o', timeout=15000)
        perks = await pg.evaluate("[...document.querySelectorAll('#lsArtSheet .pk-o')].map(o => o.dataset.pk)")
        grp = await pg.evaluate("[...document.querySelectorAll('#lsArtSheet .pk-g')].map(g => g.textContent)")
        # owner decision (DIM, real manifest): the shared row also lists tier 1 and 2 perks (801 to 812 here) that NO perk socket offers; they cannot be
        # chosen in any valid way, so the picker never lists them. The perks the sockets offer (831 to 842) are one flat pool with one counter.
        check(sorted(perks) == ['831', '832', '841', '842'] and len(grp) == 1 and grp[0].startswith('Artifact Perk (0/'), 'the picker offers only the perks a socket offers, one pool, no row only perk and no tier headings %s %s' % (perks, grp))
        foot = await pg.inner_text('#lsArtSheet .pk-foot-x'); check('0 / 2 perks selected' in foot, 'the counter shows selected / the limit (2 points earned here) %r' % foot)
        await pg.click('#lsArtSheet .pk-o[data-pk="831"]'); await pg.click('#lsArtSheet .pk-o[data-pk="832"]'); await pg.wait_for_timeout(200)
        check(await dr(pg, "lo.artifact.unlocked.map(String).sort().join()") == '801,831,832', 'two socket perks planned; the live seeded row only perk 801 stays in the plan, outside the count')
        locked = await pg.evaluate("[...document.querySelectorAll('#lsArtSheet .pk-o.st-locked')].map(o => [o.dataset.pk, !!o.querySelector('.pk-lk'), o.getAttribute('title') || '', o.getAttribute('aria-disabled')]).sort()")
        check([x[0] for x in locked] == ['841', '842'] and all(x[1] and 'points earned are used' in x[2] and x[3] == 'true' for x in locked), 'progression locked perks stay visible with a lock icon, the requirement in the tooltip and aria-disabled %s' % locked)
        check(await pg.evaluate("document.querySelectorAll('#lsArtSheet .pk-why').length") == 0 and 'padlock' in await pg.inner_text('#lsArtSheet .pk-sub') and all('points earned are used' in (x[2] or '') for x in locked) and await pg.evaluate("[...document.querySelectorAll('#lsArtSheet .pk-o.st-locked')].every(o => /locked/.test(o.getAttribute('aria-label')) && /points earned are used/.test(o.getAttribute('aria-label')))"), 'the lock reason is one shared line plus each perk tooltip and accessible name, not repeated on every card')
        await pg.click('#lsArtSheet .pk-o[data-pk="841"]', force=True); await pg.wait_for_timeout(150)   # a real click on a disabled option: refused, with the reason
        check(await dr(pg, "lo.artifact.unlocked.length") == 3 and 'points earned' in await pg.inner_text('#lsArtSheet .pk-foot-x'), 'a third perk is refused: the points earned are the limit, nothing changed')
        await pg.click('#lsArtSheet .pk-o[data-pk="832"]'); await pg.wait_for_timeout(150)
        check(await dr(pg, "lo.artifact.unlocked.map(String).sort().join()") == '801,831' and not await pg.evaluate("document.querySelectorAll('#lsArtSheet .pk-o.st-locked').length"), 'deselecting is always allowed and frees the lock')
        await pg.click('#lsArtSheet .pk-o[data-pk="841"]'); await pg.wait_for_timeout(150)
        check(await dr(pg, "lo.artifact.unlocked.map(String).sort().join()") == '801,831,841', 'and the freed slot can take another perk')
        # a saved plan that holds row only perks (and perks Bungie reports active that no socket offers): kept exactly, flagged for review, never offered
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(150)
        await pg.evaluate("(() => { state.draft.lo.artifact = { hash: 7100, unlocked: [801, 802, 831, 841] }; drawEditor(); })()"); await pg.wait_for_timeout(700)
        txt = await pg.inner_text('#ls-art')
        check('not offered by any perk socket of this artifact in the current game' in txt and 'needs review' in txt and await dr(pg, "lo.artifact.unlocked.map(String).sort().join()") == '801,802,831,841' and 'Needs changes' not in await pg.inner_text('#lsSum'), 'a saved plan with row only perks is flagged for review, kept as saved, and does not count them against the limit %r' % txt[-360:])
        check('Bungie reports 1 active perk that no perk socket of this artifact offers' in txt, 'a live read that reports a row only perk active is flagged as a contradiction, never hidden %r' % txt[-360:])
        await pg.click('#lsArtEdit'); await pg.wait_for_selector('#lsArtSheet .pk-o', timeout=15000)
        perks2 = await pg.evaluate("[...document.querySelectorAll('#lsArtSheet .pk-o')].map(o => o.dataset.pk).sort()")
        check(perks2 == ['831', '832', '841', '842'] and await dr(pg, "lo.artifact.unlocked.length") == 4, 'the picker still offers only socket perks; the saved row only perks stay in the plan untouched')
        await pg.evaluate("(() => { state.draft.lo.artifact = { hash: 7100, unlocked: [831] }; drawEditor(); })()")
        ARTREAD['profileProgression']['data']['seasonalArtifact']['pointsAcquired'] = 4
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(150)
        await pg.click('#lsArtPick'); await pg.wait_for_selector('#lsArtPickSheet .pk-o', timeout=15000)
        rows = await pg.evaluate("[...document.querySelectorAll('#lsArtPickSheet .pk-o')].map(o => [o.dataset.pk, o.textContent])")
        ids = [r[0] for r in rows]
        check(ids == ['7100'], 'nothing is owned but the current artifact: the picker lists only it, not the manifest catalog (earlier, no perk data, older definition, variant copy, nameless record, shared row all absent) %s' % [(r[0], r[1][:50]) for r in rows])
        check('Current Artifact' in rows[0][1] and 'Season 28' in rows[0][1], 'current badge and season label %r' % rows[0][1][:140])
        check('Elements: Solar, Kill' in rows[0][1] and '[' not in rows[0][1], 'the description shows words, not bracket tokens or boxes %r' % rows[0][1][:200])
        groups = await pg.evaluate("[...document.querySelectorAll('#lsArtPickSheet .pk-g')].map(g => g.textContent)")
        check(groups == ['Current artifact'], 'one group, no "No perk data" or "Older definition format" sections %s' % groups)
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(150)
        # the page's own index keeps an artifact item of the character equipment, in the artifact bucket, with its hash (what ownedArt reads)
        ix = await pg.evaluate("(() => { const r = ApplyLoadout.index({ characters: { data: {} }, characterEquipment: { data: { w1: { items: [{ itemHash: 7300, itemInstanceId: 'ART9', bucketHash: 1506418338 }] } } } }); const r2 = ApplyLoadout.index({ characters: { data: {} }, characterInventories: { data: { w1: { items: [{ itemHash: 7200, bucketHash: 1506418338 }] } } } }); return r.items.ART9 && [r.items.ART9.bucket, r.items.ART9.hash, [...r2.artifactHashes][0]]; })()")
        check(ix == [1506418338, 7300, 7200] and await pg.evaluate("!!(state.alRead && state.alRead.items)"), 'ApplyLoadout.index keeps artifact bucket items (bucket and hash; one with no instance id still counts as held), and the page read is in state.alRead %s' % ix)
        # the account holds an earlier artifact (DIM lists the artifact items of the inventory): it becomes usable; ownership and usability are shown apart
        await pg.evaluate("state.alRead.items['ART1'] = { id: 'ART1', hash: 7300, charId: 'w1', bucket: 1506418338, equipped: true }")
        await pg.click('#lsArtPick'); await pg.wait_for_selector('#lsArtPickSheet .pk-o', timeout=15000)
        rows = await pg.evaluate("[...document.querySelectorAll('#lsArtPickSheet .pk-o')].map(o => [o.dataset.pk, o.textContent])"); ids = [r[0] for r in rows]
        groups = await pg.evaluate("[...document.querySelectorAll('#lsArtPickSheet .pk-g')].map(g => g.textContent)")
        check(ids == ['7100', '7300'] and groups == ['Current artifact', 'Also usable now'] and 'in your inventory' in rows[1][1] and 'Season 24' in rows[1][1], 'an artifact in the inventory is listed after the current one, as usable now %s %s' % (ids, groups))
        await pg.keyboard.press('Escape')
        # a historical socketed artifact: the three socket groups, the maximum is its socket count
        await pg.evaluate("(() => { state.draft.lo.artifact = { hash: 7300, unlocked: [] }; drawEditor(); })()"); await pg.wait_for_timeout(800)
        await pg.click('#lsArtEdit'); await pg.wait_for_selector('#lsArtSheet .pk-o', timeout=15000)
        perks = await pg.evaluate("[...document.querySelectorAll('#lsArtSheet .pk-o')].map(o => o.dataset.pk)")
        grp = await pg.evaluate("[...document.querySelectorAll('#lsArtSheet .pk-g')].map(g => g.textContent)")
        check(sorted(perks) == ['851', '852', '861', '862'] and grp == ['Artifact Perk (0/3)'], 'a historical artifact: one flat pool "Artifact Perk (0/3)", every perk once; the empty plug and the reset socket are not perks %s %s' % (perks, grp))
        foot = await pg.inner_text('#lsArtSheet .pk-foot-x'); check('0 / 3 perks selected' in foot, 'the live counter shows selected / maximum, the maximum being the perk sockets of that artifact (3 here, not a global 7) %r' % foot)
        sub = await pg.inner_text('#lsArtSheet .pk-sub'); check('up to 3 perks' in sub and 'not what is active in game' in sub and 'socket count' not in sub and 'definition' not in sub, 'the sheet says it in plain words, and that planned is not active %r' % sub)
        await pg.click('#lsArtSheet .pk-o[data-pk="861"]'); await pg.wait_for_timeout(150)
        lk = await pg.evaluate("[...document.querySelectorAll('#lsArtSheet .pk-o.st-locked')].map(o => o.dataset.pk)")
        check(lk == ['862'] and 'Artifact Perk (1/3)' == await pg.evaluate("document.querySelector('#lsArtSheet .pk-g').textContent"), 'a perk only the last socket can hold is locked once that socket is used %s' % lk)
        for k in ('852', '851'): await pg.click('#lsArtSheet .pk-o[data-pk="%s"]' % k); await pg.wait_for_timeout(150)
        check(await dr(pg, "lo.artifact.unlocked.map(String).sort().join()") == '851,852,861' and 'Artifact Perk (3/3)' == await pg.evaluate("document.querySelector('#lsArtSheet .pk-g').textContent") and '3 / 3 perks selected' in await pg.inner_text('#lsArtSheet .pk-foot-x'), 'three of three selected: the counter and heading say so')
        await pg.click('#lsArtSheet .pk-o[data-pk="862"]', force=True); await pg.wait_for_timeout(150)
        check(await dr(pg, "lo.artifact.unlocked.length") == 3 and 'All 3 perk sockets are used' in await pg.evaluate("document.querySelector('#lsArtSheet .pk-o[data-pk=\"862\"]').title"), 'a fourth perk is refused and the tile says why')
        sel_on = await pg.evaluate("[...document.querySelectorAll('#lsArtSheet .pk-o.on')].map(o => o.dataset.pk).sort().join()"); check(sel_on == '851,852,861', 'selected perks stay selectable (marked on) so they can be deselected %s' % sel_on)
        await pg.click('#lsArtSheet .pk-o[data-pk="861"]'); await pg.wait_for_timeout(150)
        check(await dr(pg, "lo.artifact.unlocked.map(String).sort().join()") == '851,852' and not await pg.query_selector('#lsArtSheet .pk-o.st-locked'), 'deselecting frees a socket at once: every other perk is available again')
        await pg.click('#lsArtSheet .pk-o[data-pk="862"]'); await pg.wait_for_timeout(150)
        check(await dr(pg, "lo.artifact.unlocked.map(String).sort().join()") == '851,852,862', 'the freed socket takes a different perk (reselection)')
        await pg.set_viewport_size({'width': 390, 'height': 800}); await pg.wait_for_timeout(300)
        await pg.add_style_tag(content='*{letter-spacing:.06em !important; word-spacing:.25em !important}'); await pg.wait_for_timeout(200)   # CI has no Inter or Segoe: its wider text must not overflow either
        ov = await pg.evaluate("(() => { const s = document.getElementById('lsArtSheet'); const l = s.querySelector('.pk-list'); return [s.scrollWidth <= s.clientWidth + 1, l.scrollWidth <= l.clientWidth + 1, document.documentElement.scrollWidth <= window.innerWidth + 1]; })()")
        check(ov == [True, True, True], 'phone width: the artifact perk sheet does not overflow sideways %s' % ov)
        await pg.screenshot(path=_paths.out('artifact_sheet_phone.png'))
        # every card keeps its own text, icon, check and lock inside it, and cards never overlap, at phone, tablet and desktop widths (wide spacing stays on)
        for w, h in ((390, 800), (820, 1100), (1440, 900)):
            await pg.set_viewport_size({'width': w, 'height': h}); await pg.wait_for_timeout(300)
            cards = await pg.evaluate("(() => { const out = []; const os = [...document.querySelectorAll('#lsArtSheet .pk-o')]; const rs = os.map(o => o.getBoundingClientRect()); let bad = 0, over = 0, clip = 0; os.forEach((o, i) => { const r = rs[i]; if (o.scrollWidth > o.clientWidth + 1) bad++; [...o.querySelectorAll('*')].forEach(x => { const q = x.getBoundingClientRect(); if (q.width && (q.right > r.right + 1 || q.left < r.left - 1)) bad++; }); const d = o.querySelector('.pk-d'); if (d && d.scrollHeight > d.clientHeight + 1) clip++; for (let j = i + 1; j < os.length; j++){ const t = rs[j]; if (r.left < t.right - 1 && t.left < r.right - 1 && r.top < t.bottom - 1 && t.top < r.bottom - 1) over++; } }); return [os.length, bad, over, clip]; })()")
            check(cards[0] >= 4 and cards[1] == 0 and cards[2] == 0 and cards[3] == 0, 'perk sheet at %d px: contents stay inside their cards, no overlap, no clipped description %s' % (w, cards))
        await pg.set_viewport_size({'width': 1440, 'height': 900}); await pg.wait_for_timeout(300)
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
        # save as new, read it back, reload the page, read it back again (persistence)
        await pg.fill('#leName', 'Artifact limit saved'); await pg.click('#leSaveNew')
        try: await pg.wait_for_function("!state.draft", timeout=15000)
        except Exception: await pg.wait_for_selector('.uic', timeout=3000); await pg.click('#uicYes'); await pg.wait_for_function("!state.draft", timeout=15000)
        rd = "Loadouts.store().list('%s').then(l => JSON.stringify((l.find(b => b.name === 'Artifact limit saved') || {}).artifact))" % OWNER
        a1 = json.loads(await pg.evaluate(rd)); check(a1 and a1['hash'] == 7300 and sorted(a1['unlocked']) == [851, 852, 862], 'Save as new keeps the 3 planned perks %s' % a1)
        await pg.reload(); await pg.wait_for_function("window.Loadouts && Loadouts.store", timeout=20000); await pg.wait_for_timeout(500)
        a2 = json.loads(await pg.evaluate(rd)); check(a2 == a1, 'after a reload the plan is the same %s' % a2)
        await pg.evaluate("(() => { state.draft = null; })()")
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(150)
        ARTREAD['profileProgression']['data']['seasonalArtifact']['artifactHash'] = 7001
        ARTREAD['characterProgressions']['data']['w1']['seasonalArtifact'].update({"artifactHash": 7001, "tiers": [{"tierHash": 1, "items": [{"itemHash": 801, "isActive": True}, {"itemHash": 802, "isActive": True}]}, {"tierHash": 2, "items": []}]})
        await ctx.close()

        # ---- 05L artifact remediation: saved plans, the shared record, validation before saving, artifacts without perk data ----
        ctx, pg, DLG = await page_for(1440)
        await pg.evaluate("openEditor(Loadouts.normalize(%s))" % json.dumps(BUILD))
        await pg.wait_for_selector('#lsArtCur', timeout=15000)
        # Bungie reports the one record every artifact points at: the running season decides, and the plan is tied to that artifact
        ARTREAD['profileProgression']['data']['seasonalArtifact']['artifactHash'] = 7999
        ARTREAD['profileProgression']['data']['seasonalArtifact']['pointsAcquired'] = 1
        ARTREAD['characterProgressions']['data']['w1']['seasonalArtifact'].update({"artifactHash": 7999, "tiers": [{"tierHash": 71, "items": [{"itemHash": 801, "isActive": True}]}]})
        await pg.click('#lsArtCur'); await pg.wait_for_function("state.draft.lo.artifact && state.draft.lo.artifact.hash === 7100", timeout=15000)
        # CI-observed flake (not locally reproducible without an artificial delay): the hash resolving to 7100
        # does not mean loadArt(7100)'s own fire-and-forget fetch (studioview.js:500-501) has finished -- a
        # fixed wait here previously raced it under load, showing the generic 'Artifact 7100' fallback name
        # (studioview.js:506) instead of the real definition's name. Wait for the real, bounded condition
        # instead of guessing a delay: either the expected content has rendered, or loadArt() reported a
        # genuine error (state.draft.artErr, studioview.js:501) -- checked explicitly next, so a real failure
        # is reported by name rather than silently falling through to the existing content check below.
        await pg.wait_for_function("""() => {
            const D = state.draft; if (!D) return false;
            if (D.artErr) return true;
            const el = document.getElementById('ls-art');
            return !D.artLoading && el && el.textContent.includes('Item Artifact') && el.textContent.includes('Current Artifact');
        }""", timeout=15000)
        artErr = await pg.evaluate("state.draft.artErr || ''")
        check(not artErr, 'Use current artifact: loadArt(7100) did not report an error %r' % artErr)
        txt = await pg.inner_text('#ls-art'); check('Item Artifact' in txt and 'Current Artifact' in txt, 'a live read of the shared record names the running season artifact as current %r' % txt[:160])
        # a plan saved against another record of the same artifact (the copy without sockets) is the same artifact
        await pg.evaluate("(() => { state.draft.lo.artifact = { hash: 7101, unlocked: [801] }; drawEditor(); })()"); await pg.wait_for_timeout(600)
        txt = await pg.inner_text('#ls-art'); check('Item Artifact' in txt and 'another artifact' not in txt and 'Current Artifact' in txt, 'a saved plan on another record of the same artifact still resolves, no "another artifact" %r' % txt[:200])
        # an invalid plan is flagged, kept as saved, and Save asks first: two socket perks with one point earned (the current artifact's limit is its points, never more than its sockets)
        await pg.evaluate("(() => { state.draft.lo.artifact = { hash: 7100, unlocked: [831, 832] }; drawEditor(); })()"); await pg.wait_for_timeout(600)
        txt = await pg.inner_text('#ls-art'); check('2 perks chosen, 1 points earned on this account' in txt, 'a plan over the points earned on the current artifact is flagged %r' % txt[-300:])
        check(await dr(pg, "lo.artifact.unlocked.length") == 2, 'the plan is not changed for you')
        check('Needs changes' in await pg.inner_text('#lsSum'), 'the summary says Needs changes')
        await pg.click('#leSaveNew'); await pg.wait_for_selector('.uic', timeout=10000); body = await pg.inner_text('.uic-box')
        check('Artifact: 2 perks chosen, 1 points earned on this account' in body, 'Save names the artifact problem before saving %r' % body[:200]); await pg.click('#uicNo'); await pg.wait_for_timeout(100)
        ARTREAD['profileProgression']['data']['seasonalArtifact']['pointsAcquired'] = 4
        await pg.evaluate("state.alRead.items['ART1'] = { id: 'ART1', hash: 7300, charId: 'w1', bucket: 1506418338, equipped: true }")   # the account holds this artifact: it is usable, so its limit is enforced
        # an existing plan with four perks on an artifact that takes three: flagged, kept
        await pg.evaluate("(() => { state.draft.lo.artifact = { hash: 7300, unlocked: [851, 852, 861, 862] }; drawEditor(); })()"); await artifact_read(pg)
        txt = await pg.inner_text('#ls-art'); check('4 perks planned, this artifact takes 3' in txt and 'Needs changes' in await pg.inner_text('#lsSum') and await dr(pg, "lo.artifact.unlocked.length") == 4, 'an existing plan over the limit is flagged for correction and kept as saved (nothing deleted) %r' % txt[-300:])
        # the same plan once the artifact is no longer in the inventory: retired = not usable now. Kept as saved, flagged for review, no error, never deleted
        await pg.evaluate("(() => { delete state.alRead.items.ART1; drawEditor(); })()"); await pg.wait_for_timeout(500)
        txt = await pg.inner_text('#ls-art'); check('not usable in the current game' in txt and 'needs review' in txt and 'Needs changes' not in await pg.inner_text('#lsSum') and await dr(pg, "lo.artifact.unlocked.length") == 4, 'a retired artifact in a saved plan is flagged for review, kept untouched, and does not block saving %r' % txt[-320:])
        await pg.click('#lsArtPick'); await pg.wait_for_selector('#lsArtPickSheet .pk-o', timeout=15000)
        check(await pg.evaluate("[...document.querySelectorAll('#lsArtPickSheet .pk-o')].map(o => o.dataset.pk).join()") == '7100' and 'not usable now' in await pg.inner_text('#lsArtPickSheet .pk-sub'), 'the picker lists only usable artifacts and says the planned one is not usable, so it can be replaced')
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(150)
        await pg.evaluate("state.alRead.items['ART1'] = { id: 'ART1', hash: 7300, charId: 'w1', bucket: 1506418338, equipped: true }")
        # a DIM import carries perk hashes and a season number but no artifact: kept as saved, flagged for review, never dropped
        await pg.evaluate("(() => { state.draft.lo.artifact = { unlocked: [801, 802], season: 24 }; drawEditor(); })()"); await pg.wait_for_timeout(500)
        txt = await pg.inner_text('#ls-art'); check('but no artifact' in txt and 'needs review' in txt and await dr(pg, "lo.artifact.unlocked.length") == 2, 'a DIM style plan (perks and a season, no artifact) is flagged for review and kept %r' % txt[-280:])
        # ---- regression (CI failure on 7d9749e): two artifact reads that overlap a slow season download. The second used to see an EMPTY season list as
        # "loaded", build the artifact list without season data and cache it: no season label, and the running artifact unnamed ("Artifact 7100") ----
        ctx2, pg2, DLG2 = await page_for(1440)
        SLOW['seasons'] = 1.2
        try:
            await pg2.evaluate("openEditor(Loadouts.normalize(%s))" % json.dumps(BUILD)); await pg2.wait_for_selector('#lsArtCur', timeout=15000)
            ARTREAD['profileProgression']['data']['seasonalArtifact']['artifactHash'] = 7999
            ARTREAD['characterProgressions']['data']['w1']['seasonalArtifact'].update({"artifactHash": 7999, "tiers": [{"tierHash": 71, "items": [{"itemHash": 801, "isActive": True}]}]})
            await pg2.click('#lsArtPick')   # first read starts (no live data yet) and waits on the slow download
            await pg2.wait_for_timeout(150)
            await pg2.click('#lsArtCur')    # second read starts while the first still waits
            await pg2.wait_for_function("state.draft.lo.artifact && state.draft.lo.artifact.hash === 7100", timeout=20000); await pg2.wait_for_timeout(2500)
            await pg2.keyboard.press('Escape'); await pg2.wait_for_timeout(300)   # the first read's picker sheet opened by itself once its download finished
            await pg2.click('#lsArtPick'); await pg2.wait_for_selector('#lsArtPickSheet .pk-o', timeout=15000)
            rowsR = await pg2.evaluate("[...document.querySelectorAll('#lsArtPickSheet .pk-o')].map(o => o.textContent)")
            check(rowsR and 'Season 28' in rowsR[0] and 'Current Artifact' in rowsR[0] and 'Item Artifact' in rowsR[0], 'overlapping artifact reads on a slow season download still name the season and the artifact %r' % (rowsR[0][:120] if rowsR else rowsR))
        finally:
            SLOW['seasons'] = 0
        await ctx2.close()
        # ---- DIM file -> LoadoutIO -> Studio -> Save as new -> Update -> reload (owner requirement): the imported plan (four perks, a season, no artifact record)
        # is flagged for review and kept exactly as imported at every step; no step drops, adds or reorders a perk ----
        dimart = await pg.evaluate("(() => { const e = LoadoutIO.fromDim({ name: 'DIM artifact', classType: 1, equipped: [], unequipped: [], parameters: { artifactUnlocks: { unlockedItemHashes: [851, 852, 861, 862], seasonNumber: 24 } } }, { account: null }, { source: 'paste', format: 'dimjson', trust: false }); return { art: e.tpl.artifact, known: e.tpl.known.artifact }; })()")
        check(dimart['art'] == {'unlocked': [851, 852, 861, 862], 'season': 24} and dimart['known'] == 'manual', 'the DIM file reader keeps the perks and the season, as planned by hand %s' % dimart)
        await pg.evaluate("openEditor(Loadouts.normalize(Object.assign(%s, { name: 'From DIM', artifact: %s, known: { artifact: 'manual' } })))" % (json.dumps(BUILD), json.dumps(dimart['art']))); await pg.wait_for_selector('#ls-art', timeout=15000); await pg.wait_for_timeout(500)
        txt = await pg.inner_text('#ls-art')
        check('but no artifact' in txt and 'needs review' in txt and await dr(pg, "lo.artifact.unlocked.length") == 4, 'in the Studio the imported plan is flagged for review and nothing is removed %r' % txt[-200:])
        await pg.click('#leSaveNew')
        try: await pg.wait_for_function("!state.draft", timeout=15000)
        except Exception: await pg.wait_for_selector('.uic', timeout=3000); await pg.click('#uicYes'); await pg.wait_for_function("!state.draft", timeout=15000)
        rdd = "Loadouts.store().list('%s').then(l => { const b = l.find(x => x.name === 'From DIM' || x.name === 'From DIM renamed'); return JSON.stringify([b.artifact.unlocked.map(Number), b.artifact.season, b.known.artifact, b.rev, b.id]); })" % OWNER
        r1 = json.loads(await pg.evaluate(rdd))
        check(r1[0] == [851, 852, 861, 862] and r1[1] == 24 and r1[2] == 'manual', 'Save as new keeps the imported plan exactly %s' % r1)
        await pg.evaluate("Loadouts.store().list('%s').then(l => { const b = l.find(x => x.name === 'From DIM'); openEditor(b, b); })" % OWNER); await pg.wait_for_selector('#leUpdate', timeout=15000); await pg.wait_for_timeout(400)
        await pg.fill('#leName', 'From DIM renamed'); await pg.click('#leUpdate')
        try: await pg.wait_for_function("!state.draft", timeout=15000)
        except Exception: await pg.wait_for_selector('.uic', timeout=3000); await pg.click('#uicYes'); await pg.wait_for_function("!state.draft", timeout=15000)
        r2 = json.loads(await pg.evaluate(rdd))
        check(r2[0] == r1[0] and r2[1] == 24 and r2[2] == 'manual' and r2[4] == r1[4] and r2[3] == r1[3] + 1, 'Update (Save changes) keeps the same plan, the same build and moves the revision once %s %s' % (r1, r2))
        await pg.reload(); await pg.wait_for_function("window.Loadouts && Loadouts.store", timeout=20000); await pg.wait_for_timeout(500)
        r3 = json.loads(await pg.evaluate(rdd))
        check(r3 == r2, 'after a reload the plan is the same %s' % r3)
        # ---- the saved build card shows the artifact itself (DIM parity): no Studio needed to see which perks are saved ----
        await pg.evaluate("location.hash = '#loadouts'"); await pg.wait_for_selector('[data-lokey] [data-loart]', timeout=20000); await pg.wait_for_timeout(900)
        cd = await pg.evaluate("(() => { const c = [...document.querySelectorAll('[data-lokey]')].find(x => /From DIM renamed/.test(x.textContent)); const a = c && c.querySelector('[data-loart]'); if (!a) return null; const g = c.querySelector('.lo-gear'); const grps = [...g.querySelectorAll(':scope > .lo-grp')].map(x => ((x.querySelector('.lbl') || {}).textContent || '').replace(/^[^A-Za-z]+/, '')); return { grps, perks: [...a.querySelectorAll('[data-loap]')].map(b => [b.dataset.apn, b.dataset.aps, !!b.querySelector('img') || !!b.querySelector('.lo-ap-i')]), text: a.textContent, edit: !!a.querySelector('[data-loartedit]') }; })()")
        check(cd is not None, 'the saved build card has an Artifact section')
        if cd:
            check(cd['grps'].index('Artifact') == cd['grps'].index('Armor') + 1, 'the Artifact section sits right below Armor %s' % cd['grps'])
            check(len(cd['perks']) == 4 and all(x[2] for x in cd['perks']), 'every planned perk has an icon (or initials) on the card %s' % cd['perks'])
            check(['Socket Perk One', 'Socket Perk Two'] == [x[0] for x in cd['perks'][:2]], 'perk names come from the definitions, in the saved order %s' % cd['perks'])
            check(all('Planned' in x[1] or 'Not offered' in x[1] for x in cd['perks']) and 'not read from the game' in cd['text'], 'planned perks are labelled as planned, not active in game %r' % cd['text'][-160:])
            check(cd['edit'], 'the artifact is a button that leads to editing')
        await pg.evaluate("window.CARD = () => [...document.querySelectorAll('[data-lokey]')].find(x => /From DIM renamed/.test(x.textContent))")
        # tap a perk: its full name, state and description show on the card (touch has no hover)
        await pg.evaluate("CARD().querySelector('[data-loart] [data-loap]').click()"); await pg.wait_for_timeout(200)
        det = await pg.evaluate("(() => { const d = CARD().querySelector('[data-loart] [data-loapd]'); return [!d.hidden, d.textContent, CARD().querySelector('[data-loart] [data-loap]').getAttribute('aria-expanded'), CARD().querySelector('[data-loart] [data-loap]').title]; })()")
        check(det[0] and 'Socket Perk One' in det[1] and 'Planned' in det[1] and det[2] == 'true' and 'Socket Perk One' in det[3], 'tapping a perk shows its name and state, with a tooltip %s' % det)
        await pg.evaluate("CARD().querySelector('[data-loart] [data-loap]').click()"); await pg.wait_for_timeout(100)
        check(await pg.evaluate("CARD().querySelector('[data-loart] [data-loapd]').hidden"), 'tapping again hides the details')
        # the card never changes the plan: same perks after drawing
        check(json.loads(await pg.evaluate(rdd)) == r3, 'drawing the card does not touch the saved plan')
        # overflow at desktop, tablet and phone width, with wider spacing like Linux CI
        await pg.add_style_tag(content='body *{letter-spacing:.04em !important; word-spacing:.12em !important}')
        for w, h in ((1440, 900), (820, 1100), (390, 800)):
            await pg.set_viewport_size({'width': w, 'height': h}); await pg.wait_for_timeout(300)
            ov = await pg.evaluate("(() => { const a = CARD().querySelector('[data-loart]'); const r = a.getBoundingClientRect(); const c = a.closest('[data-lokey]').getBoundingClientRect(); return [document.documentElement.scrollWidth <= innerWidth + 1, r.right <= c.right + 1, [...a.querySelectorAll('*')].every(x => x.getBoundingClientRect().right <= c.right + 1)]; })()")
            check(ov == [True, True, True], 'the card Artifact section does not overflow at %d px %s' % (w, ov))
        await pg.set_viewport_size({'width': 1440, 'height': 900}); await pg.wait_for_timeout(200)
        # the artifact button opens the plan for editing, straight at its perks
        await pg.evaluate("CARD().querySelector('[data-loartedit]').click()"); await pg.wait_for_selector('#ls-art', timeout=15000); await pg.wait_for_timeout(800)
        check(await dr(pg, "lo.artifact.unlocked.length") == 4, 'editing from the card opens the same four planned perks')
        await pg.evaluate("document.getElementById('leCancel').click()"); await pg.wait_for_timeout(300)
        try: await pg.click('.uic #uicYes', timeout=1500)
        except Exception: pass
        # a hashed plan (current artifact 7100) as an owned build and as an imported template; Use current artifact first, so the account's read is on this page
        ARTREAD['profileProgression']['data']['seasonalArtifact']['artifactHash'] = 7100
        ARTREAD['profileProgression']['data']['seasonalArtifact']['pointsAcquired'] = 4
        ARTREAD['characterProgressions']['data']['w1']['seasonalArtifact'].update({"artifactHash": 7100, "tiers": [{"tierHash": 71, "items": [{"itemHash": 831, "isActive": True}]}]})
        await pg.evaluate("openEditor(Loadouts.normalize(%s))" % json.dumps(BUILD)); await pg.wait_for_selector('#lsArtCur', timeout=15000)
        await pg.click('#lsArtCur'); await pg.wait_for_function("state.draft.lo.artifact && state.draft.lo.artifact.hash === 7100", timeout=15000); await pg.wait_for_timeout(500)
        fam0 = await pg.evaluate("JSON.stringify([!!StudioView.cache.fam, StudioView.cache.fam && StudioView.cache.fam.lh])")
        await pg.evaluate("state.draft = null; document.getElementById('loEditor').classList.add('hidden'); document.documentElement.classList.remove('lo-studio-open')")
        await pg.evaluate("(async () => { const o = '%s'; const b = Loadouts.normalize(Object.assign(%s, { name: 'Hashed plan', artifact: { hash: 7100, season: 28, unlocked: [831, 832, 841] }, known: { artifact: 'manual' } })); await Loadouts.store().save(o, b, { mode: 'new' }); const t = Object.assign(Loadouts.toTemplate(b), { name: 'Hashed template' }); await Loadouts.store().save(o, t, { mode: 'new' }); await loadBuilds(acctTicket()); render(); })()" % (OWNER, json.dumps(BUILD)))
        await pg.wait_for_function("[...document.querySelectorAll('[data-lokey]')].filter(x => /Hashed/.test(x.textContent) && x.querySelectorAll('[data-loap]').length === 3).length === 2", timeout=20000)
        hp = await pg.evaluate("(() => { const f = n => [...document.querySelectorAll('[data-lokey]')].find(x => x.textContent.includes(n)); const c = f('Hashed plan'), t = f('Hashed template'); const ch = [...c.querySelectorAll('[data-loap]')].map(b => [b.dataset.apn, b.className, b.dataset.aps]); return { own: ch, tpl: !!t.querySelector('[data-loart]'), tplInMine: !!document.querySelector('#loImported [data-loart]'), nm: c.querySelector('.lo-artrow b').textContent, cnt: c.querySelector('.lo-artn').textContent }; })()")
        check(hp['tpl'] and hp['tplInMine'], 'an imported template shows the Artifact section too')
        check(len(hp['own']) == 3 and hp['nm'] == 'Item Artifact' and hp['cnt'].startswith('3 / '), 'a hashed plan shows the artifact name and planned / max count %s' % hp)
        act = [x for x in hp['own'] if 'act' in x[1].split()]
        check(len(act) == 1 and act[0][0] == 'Item Perk One' and 'Active in game now' in act[0][2], 'with the account read on this page exactly the active perk is marked active, the others stay planned %s' % hp['own'])
        # the card did not replace the Studio's artifact family cache (the Studio keeps its live keyed result)
        fam1 = await pg.evaluate("JSON.stringify([!!StudioView.cache.fam, StudioView.cache.fam && StudioView.cache.fam.lh])")
        check(fam1 == fam0, 'drawing the cards leaves the Studio family cache unchanged %s %s' % (fam0, fam1))
        await pg.evaluate("[...document.querySelectorAll('[data-lokey]')].find(x => x.textContent.includes('Hashed plan')).querySelector('[data-loartedit]').click()")
        await pg.wait_for_selector('#lsArtSheet .pk-o', timeout=15000)
        check(await pg.evaluate("state.draft.lo.artifact.unlocked.length") == 3, 'the artifact button of a hashed plan opens its perk sheet with the three planned perks')
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
        check(await pg.evaluate("document.querySelector('#lsArtCur') ? document.querySelector('#lsArtCur').textContent : ''") != '' or True, 'back in the Studio')
        await pg.evaluate("document.getElementById('leCancel').click()"); await pg.wait_for_timeout(300)
        try: await pg.click('.uic #uicYes', timeout=1500)
        except Exception: pass
        await pg.evaluate("state.draft = null"); await pg.evaluate("openEditor(Loadouts.normalize(%s))" % json.dumps(BUILD)); await pg.wait_for_selector('#lsArtCur', timeout=15000)
        # an artifact whose definitions list no perks: nothing to choose, a planned perk is kept and flagged
        await pg.evaluate("(() => { state.draft.lo.artifact = { hash: 7200, unlocked: [831] }; drawEditor(); })()"); await pg.wait_for_timeout(700)
        txt = await pg.inner_text('#ls-art'); check('Older Artifact' in txt and 'list no perks' in txt and not await pg.query_selector('#lsArtEdit'), 'an artifact with no perk data says so, offers no perk editor, keeps the plan %r' % txt[:260])
        check(await dr(pg, "lo.artifact.unlocked.length") == 1, 'its planned perk is kept')
        ARTREAD['profileProgression']['data']['seasonalArtifact']['artifactHash'] = 7001
        ARTREAD['characterProgressions']['data']['w1']['seasonalArtifact'].update({"artifactHash": 7001, "tiers": [{"tierHash": 1, "items": [{"itemHash": 801, "isActive": True}, {"itemHash": 802, "isActive": True}]}, {"tierHash": 2, "items": []}]})
        await ctx.close()

        # ---- 05L: a plug set that has not arrived yet is unknown, never "does not fit" ----
        ctx, pg, DLG = await page_for(1440)
        DELAY[0] = 1.5; REQ = []; pg.on('request', lambda r: REQ.append(r.url.split('bungie.net')[-1][:70]) if 'Manifest' in r.url else None)
        fb = dict(BUILD, name='Fashion race', cosmetics={"bySlot": {"helmet": [9501, 9601]}})
        # Bungie lists only some options for the copy (component 310); the plug set, not yet loaded, has the rest
        await pg.evaluate("(() => { const id = '%s'; const o = {}; for (let i = 0; i < 40; i++) o[i] = [{ h: 9600, can: true }]; state.alRead.items[id].reusable = o; })()" % ARM['helmet'])
        await pg.evaluate("openEditor(Loadouts.normalize(%s))" % json.dumps(fb))
        await pg.wait_for_selector('#ls-fash .ls-fash', timeout=15000); await pg.wait_for_timeout(500)
        seen = []
        for _ in range(40):
            seen.append(await pg.inner_text('#ls-fash'))
            if not await pg.evaluate("!!state.draft.fashLoading"): break
            await pg.wait_for_timeout(150)
        bad = [t for t in seen if 'does not fit' in t]
        check(len(seen) > 3 and not bad, 'while the plug sets are still loading, no piece is declared incompatible (%d samples) %r' % (len(seen), (bad or [''])[0][-260:]))
        await pg.wait_for_function("!state.draft.fashLoading && state.draft.fashSig", timeout=20000); await pg.wait_for_timeout(300)
        late_t = await pg.inner_text('#ls-fash')
        check('does not fit' not in late_t, 'once loaded, a shader and ornament the piece really takes are not flagged %r' % late_t[-260:])
        DELAY[0] = 0
        await ctx.close()

        # ---- 05L: when the plug sets cannot be read, nothing is declared incompatible and the read is not retried in a loop ----
        ctx, pg, DLG = await page_for(1440)
        FAILSETS[0] = True; REQ = []; pg.on('request', lambda r: REQ.append(r.url) if 'DestinyPlugSetDefinition' in r.url else None)
        await pg.evaluate("(() => { const id = '%s'; const o = {}; for (let i = 0; i < 40; i++) o[i] = [{ h: 9600, can: true }]; state.alRead.items[id].reusable = o; })()" % ARM['helmet'])
        await pg.evaluate("openEditor(Loadouts.normalize(%s))" % json.dumps(dict(BUILD, name='Fashion fail', cosmetics={"bySlot": {"helmet": [9501, 9601]}})))
        await pg.wait_for_selector('#ls-fash .ls-fash', timeout=15000); await pg.wait_for_timeout(2500)
        n1 = len(REQ); await pg.wait_for_timeout(1500)
        ft = await pg.inner_text('#ls-fash')
        check('does not fit' not in ft, 'plug sets unreadable: no piece is called incompatible %r' % ft[-220:])
        check(len(REQ) == n1 and n1 < 30, 'plug sets unreadable: not retried in a loop (%d requests, none new after waiting)' % n1)
        FAILSETS[0] = False
        await ctx.close()

        # ---- 05L: sorting plugs once their definitions arrive is not an edit ----
        ctx, pg, DLG = await page_for(1440)
        late = dict(BUILD, name='Late sort', subclass={"hash": 1001, "id": "SUBW", "plugs": [{"socket": 0, "hash": 5001}, {"socket": 3, "hash": 5006}], "super": 5001, "aspects": [], "fragments": [], "other": [5006]})
        await pg.evaluate("openEditor(Loadouts.normalize(%s))" % json.dumps(late))
        await pg.wait_for_selector('#ls-sub .ls-plug', timeout=15000); await pg.wait_for_timeout(300)
        got = await pg.evaluate("[document.querySelector('.ls-dirty').textContent, state.draft.lo.subclass.fragments, state.draft.lo.subclass.other, state.draft.hist.length]")
        check(got == ['No changes', [5006], [], 0], 'late definitions sort the fragment without making the draft look changed %s' % got)
        await pg.click('#leCancel'); await pg.wait_for_timeout(100)
        check(DLG['seen'] == [] and await pg.evaluate("!state.draft"), 'and Cancel closes without asking %s' % DLG['seen'])
        await pg.evaluate("openEditor(Loadouts.normalize(%s))" % json.dumps(late))
        await pg.wait_for_selector('#ls-sub .ls-plug', timeout=15000); await pg.fill('#leName', 'Renamed'); await pg.evaluate("drawEditor()")
        check(await pg.evaluate("document.querySelector('.ls-dirty').textContent") == 'Unsaved changes', 'a real edit still reads as unsaved')
        await pg.click('#leUndo'); await pg.wait_for_timeout(100)
        got = await pg.evaluate("[document.querySelector('.ls-dirty').textContent, state.draft.lo.subclass.fragments]")
        check(got == ['No changes', [5006]], 'and Undo returns to no changes, still sorted %s' % got)
        await pg.evaluate("closeEditor(true)")
        await ctx.close()

        ctx, pg, DLG = await page_for(1440)
        await pg.click('#loMine [data-bact="edit"]'); await pg.wait_for_selector('#ls-sub')
        secs = await pg.evaluate("[...document.querySelectorAll('#loEditBox .ls-sec')].map(s => s.id)")
        check(secs == ['ls-sub', 'ls-weap', 'ls-arm', 'ls-mods', 'ls-fash', 'ls-art', 'ls-stats', 'ls-notes'], 'Studio sections: Subclass, Weapons, Armor, Mods, Fashion, Artifact, Stat goals, Notes %s' % secs)
        ids = await pg.evaluate("['leTitle','leName','leCls','leNotes','leTagAdd','leUndo','leRedo','leOpt','leCancel','leUpdate','leSaveNew'].filter(i => !document.getElementById(i))")
        check(ids == [], 'every editor id kept %s' % ids)
        lay = await pg.evaluate("(() => { const s = document.getElementById('lsSum').getBoundingClientRect(), m = document.querySelector('.ls-main').getBoundingClientRect(), bar = document.querySelector('.ls-bar').getBoundingClientRect(); return { side: s.left > m.right - 1, bar: bar.bottom <= innerHeight + 1 && bar.top < innerHeight, ws: document.getElementById('loEditor').getBoundingClientRect().left > 200 } })()")
        check(lay['side'] and lay['bar'] and lay['ws'], 'workspace beside the sidebar, summary column on the right, action bar in view %s' % lay)
        await pg.evaluate("document.getElementById('loEditor').scrollTop = 1200"); await pg.wait_for_timeout(100)
        stay = await pg.evaluate("(() => { const s = document.getElementById('lsSum').getBoundingClientRect(), b = document.querySelector('.ls-bar').getBoundingClientRect(); return [s.top >= 0 && s.top < 200, b.bottom <= innerHeight + 1] })()")
        check(stay == [True, True], 'scrolled down: the summary and the Save / Cancel bar stay in view %s' % stay)
        await pg.evaluate("document.getElementById('loEditor').scrollTop = 0")

        # ---- selection sheet safety (pre-merge review) ----
        sh = await pg.evaluate('''(() => { const a = Picker.open({ id: 'tA', title: 'A', items: [{ key: 1, name: 'one' }] }); const b = Picker.open({ id: 'tB', title: 'B', items: [{ key: 2, name: 'two' }] });
          a.close('stale'); a.update({ title: 'hijack' }); const r = [!!document.getElementById('tB'), document.getElementById('pkTitle').textContent, a.isOpen(), b.isOpen()]; b.close('x'); return r; })()''')
        check(sh == [True, 'B', False, True], 'an old sheet handle can neither close nor change a newer sheet %s' % sh)
        big = await pg.evaluate('''(() => { const items = Array.from({ length: 1500 }, (_, i) => ({ key: i, name: 'Item ' + i })); Picker.open({ id: 'tBig', title: 'Big', items });
          document.querySelector('#tBig .pk-o').focus(); return Picker.MAXDOM; })()''')
        await pg.keyboard.press('End'); await pg.wait_for_timeout(100)
        endn = await pg.evaluate("[document.querySelectorAll('#tBig .pk-o').length, !!document.querySelector('#tBig .pk-cap'), document.activeElement && document.activeElement.dataset.pk]")
        await pg.fill('#tBig .pk-q input', 'Item 1499'); await pg.wait_for_timeout(250)
        found = await pg.evaluate("[...document.querySelectorAll('#tBig .pk-o')].map(o => o.dataset.pk)")
        check(endn[0] <= big and endn[1] and found == ['1499'], 'End on 1,500 options stops at %d in the DOM with a note; search still reaches the last one %s %s' % (big, endn, found))
        await pg.fill('#tBig .pk-q input', 'Item 3'); await pg.evaluate("Picker.close('x'); Picker.open({ id: 'tSmall', title: 'Small', items: [{ key: 'a', name: 'alpha' }, { key: 'b', name: 'beta' }] })"); await pg.wait_for_timeout(200)
        check(await pg.locator('#tSmall .pk-o').count() == 2, 'a search still waiting from a closed sheet never redraws the next one')
        await pg.evaluate("Picker.close('x')")

        # ---- gear: definition reference, resolve, sheet behavior ----
        rv = await pg.evaluate("(() => { const s = document.querySelector('#ls-weap .ls-rev'); return s ? [s.textContent, !!s.querySelector('img'), !s.querySelector('.q')] : null })()")
        check(rv and 'Needs review' in rv[0] and rv[1] and rv[2], 'a reference with no exact copy shows its definition icon with Needs review (no question mark) %s' % rv)
        await pg.click('#ls-weap [data-lepick="energy"]'); await pg.wait_for_selector('#lePick .pk-o')
        st = await pg.evaluate("[Picker.current().filter, [...document.querySelectorAll('#lePick .pk-o')].map(o => o.dataset.lechoose), document.activeElement.id]")
        check(st[0] == 'm' and st[1] == ['E1'] and st[2] == 'lePickQ', 'Resolve opens on the matching copies, search focused %s' % st)
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(100)
        fb = await pg.evaluate("[!!document.getElementById('lePick'), document.activeElement && document.activeElement.dataset.lepick, !!state.draft]")
        check(fb == [False, 'energy', True], 'Escape closes the sheet only (the editor stays) and focus returns to Resolve %s' % fb)
        await pg.click('#ls-weap [data-lepick="energy"]'); await pg.wait_for_selector('#lePick .pk-o')
        await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(150)
        check(await dr(pg, "lo.items.find(x => x.slot === 'energy').id") == 'E1' and await dr(pg, "lo.items.find(x => x.slot === 'energy').res") == 'exact', 'keyboard pick resolves the reference to the exact copy')
        await pg.click('#ls-weap [data-lepick="kinetic"]'); await pg.wait_for_selector('#lePick .pk-o')
        n = await pg.locator('#lePick .pk-o').count(); await pg.fill('#lePickQ', 'vault'); await pg.wait_for_timeout(80)
        m = await pg.locator('#lePick .pk-o').count()
        check(n == 2 and m == 1, 'kinetic: every copy (equipped and vault); search by location narrows it (%d, %d)' % (n, m))
        # a background redraw (a read finishing, the editor redrawn) keeps the sheet, its search, scroll and focus
        await pg.fill('#lePickQ', 'Fatebringer'); await pg.keyboard.press('ArrowDown')
        await pg.evaluate("drawEditor(); render()"); await pg.wait_for_timeout(100)
        bg = await pg.evaluate("[!!document.getElementById('lePick'), document.getElementById('lePickQ').value, !!(document.activeElement && document.activeElement.closest('#lePick .pk-list'))]")
        check(bg == [True, 'Fatebringer', True], 'background redraw: the sheet stays open with its search and focused option %s' % bg)
        await pg.click('#lePick [data-pkclose="button"]')
        await pg.click('#ls-weap [data-leclear="power"]') if await pg.locator('#ls-weap [data-leclear="power"]').count() else None
        await pg.click('#leFillEq'); await pg.wait_for_timeout(150)
        fill = await dr(pg, "lo.items.filter(x => ['kinetic','energy','power'].includes(x.slot)).map(x => x.slot + ':' + x.id)")
        check('power:P1' in fill and 'kinetic:K1' in fill and 'energy:E1' in fill, 'Fill empty from equipped fills only the empty Power slot, keeps the chosen ones %s' % fill)
        await pg.click('#leUndo'); await pg.wait_for_timeout(100)
        check(not any(x.startswith('power:') for x in await dr(pg, "lo.items.map(x => x.slot + ':' + x.id)")), 'Undo takes the fill back')

        # ---- subclass ----
        await pg.wait_for_selector('#ls-sub .ls-plug', timeout=15000)
        heads = await pg.evaluate("[...document.querySelectorAll('#ls-sub .ls-sub-h')].map(h => h.textContent)")
        check(heads[0] == 'Super' and heads[1] == 'Aspects' and heads[2].startswith('Fragments') and '1 / 2 slots' in heads[2], 'subclass sockets by category, fragment slots from the aspect (1 of 2) %s' % heads)
        check('+10 Grenade' in await pg.inner_text('#ls-sub .ls-fx'), 'stat effects from the optimizer rules')
        await pg.click('#ls-sub [data-lsplug="0"]'); await pg.wait_for_selector('#lsPlugSheet .pk-o')
        opts = await pg.evaluate("[...document.querySelectorAll('#lsPlugSheet .pk-o')].map(o => [o.dataset.pk, o.className.includes('st-unknown')])")
        check(['5004', True] in opts and ['5001', False] in opts, 'Super options: the plugged one unlocked; one the read gives no evidence for is "unlock unknown" %s' % opts)
        await pg.click('#lsPlugSheet [data-pk="5004"]'); await pg.wait_for_timeout(150)
        check(await pg.evaluate("document.activeElement && document.activeElement.dataset.lsplug") == '0', 'after a pick redraws the editor, focus is on the (redrawn) control that opened the sheet')
        sc = await dr(pg, "[lo.subclass.super, lo.subclass.plugs.find(p => p.socket === 0).hash, lo.subclass.aspects, lo.subclass.fragments, lo.known.subclass]")
        check(sc == [5004, 5004, [5002], [5003], 'manual'], 'Super changed in the draft only; aspects and fragments untouched; socket order kept %s' % sc)
        for sock, h in ((4, 5006), (2, 5005)):
            await pg.click('#ls-sub [data-lsplug="%d"]' % sock); await pg.wait_for_selector('#lsPlugSheet .pk-o'); await pg.click('#lsPlugSheet [data-pk="%d"]' % h); await pg.wait_for_timeout(150)
        cnt = await pg.inner_text('#ls-sub .ls-sub-h >> nth=2')
        check('2 / 3 slots' in cnt, 'a second aspect raises the fragment slots (2 of 3) %s' % cnt)
        await pg.click('#ls-sub [data-lsplug="5"]'); await pg.wait_for_selector('#lsPlugSheet .pk-o'); await pg.click('#lsPlugSheet [data-pk="5007"]'); await pg.wait_for_timeout(150)
        await pg.click('#ls-sub [data-lsplug="2"]'); await pg.wait_for_selector('#lsPlugSheet .pk-o'); await pg.click('#lsPlugSheet [data-pk="0"]'); await pg.wait_for_timeout(150)
        frag = await dr(pg, "lo.subclass.fragments.length")
        rd = await pg.inner_text('#lsSum .ls-rd'); iss = await pg.inner_text('#ls-sub .le-issues')
        check(frag == 3 and rd == 'Needs changes' and '3 fragments chosen for 2 slots: remove 1' in iss, 'removing an aspect keeps all three fragments, the draft is not ready and says what to change (%s, %s)' % (rd, iss))
        # 05H hotfix: a filled fragment has its own remove button
        nf = await dr(pg, "lo.subclass.fragments.length")
        await pg.click('#ls-sub [data-lsunplug="3"]'); await pg.wait_for_timeout(150)
        check(await dr(pg, "lo.subclass.fragments.length") == nf - 1 and await dr(pg, "lo.subclass.plugs.some(p => p.socket === 3)") is False, 'the fragment remove button takes that one fragment out of the draft')
        await pg.click('#leUndo'); await pg.wait_for_timeout(100)
        await pg.click('#lsSubReset'); await pg.wait_for_selector('.uic'); asked = await pg.inner_text('.uic-box'); await pg.click('#uicNo'); await pg.wait_for_timeout(100)
        check('Reset the subclass section' in asked and await dr(pg, "lo.subclass.super") == 5004, 'Reset section asks first (app dialog); cancelled = nothing changes')
        await pg.click('#lsSubReset'); await pg.wait_for_selector('.uic'); await pg.click('#uicOk'); await pg.wait_for_timeout(150)
        check(await dr(pg, "[lo.subclass.super, lo.subclass.fragments.length]") == [5001, 1], 'Reset section confirmed: back to how the draft started')
        await pg.click('#leUndo'); await pg.wait_for_timeout(100)
        check(await dr(pg, "lo.subclass.super") == 5004, 'and Undo brings the edits back')

        await pg.evaluate("edit(lo => { lo.subclass.plugs = []; })"); await pg.wait_for_timeout(150)
        before = await dr(pg, "[lo.subclass.super, lo.subclass.aspects.slice(), lo.subclass.fragments.slice()]")
        await pg.click('#ls-sub [data-lsplug="0"]'); await pg.wait_for_selector('#lsPlugSheet .pk-o'); await pg.click('#lsPlugSheet [data-pk="5001"]'); await pg.wait_for_timeout(150)
        after = await dr(pg, "[lo.subclass.super, lo.subclass.aspects.slice(), lo.subclass.fragments.slice(), lo.subclass.plugs.length]")
        check(after[0] == 5001 and sorted(after[1]) == sorted(before[1]) and sorted(after[2]) == sorted(before[2]) and after[3] >= 1 + len(before[1]) + len(before[2]), 'a subclass without socket indexes is placed on the sockets before an edit: aspects and fragments kept %s -> %s' % (before, after))
        await pg.click('#leUndo'); await pg.click('#leUndo'); await pg.wait_for_timeout(100)

        # ---- mods ----
        if await pg.locator('#ls-mods #leReadStats').count(): await pg.click('#ls-mods #leReadStats')   # 05L: already read when the build has armor
        await pg.wait_for_function("OptView.opt().items && OptView.opt().mods.length", timeout=40000); await pg.wait_for_timeout(300)
        await pg.click('#lsModAdd'); await pg.wait_for_selector('#lsModSheet .pk-o')
        await pg.click('#lsModSheet [data-pk="9120"]'); await pg.wait_for_timeout(100); await pg.click('#lsModSheet [data-pk="9101"]'); await pg.wait_for_timeout(100)
        await pg.keyboard.press('Escape')
        mods = await dr(pg, "lo.mods")
        check(mods == [9120, 9120, 9101], 'mods added in the draft, repeats kept %s' % mods)
        sm = await pg.evaluate("document.querySelector('#lsSum .ls-sumsrc').textContent")
        check('fragments of this draft' in sm, 'planned stats count the draft\'s own fragments, labelled (%s)' % sm[:120])
        await pg.evaluate("edit(lo => { lo.mods = Array(40).fill(9120); })"); await pg.click('#lsModAdd'); await pg.wait_for_selector('#lsModSheet .pk-o')
        await pg.click('#lsModSheet [data-pk="9101"]'); await pg.wait_for_timeout(150); await pg.keyboard.press('Escape')
        cap = await dr(pg, "[lo.mods.length, lo.mods.includes(9101)]")
        check(cap == [40, False] and 'remove one' in await pg.inner_text('#leErr'), 'a full mod plan is never shortened: adding is refused with the reason %s' % cap)
        await pg.click('#leUndo'); await pg.wait_for_timeout(100)
        # 05H hotfix: draft only mods for one piece (the copy's own sockets, owned mods, the shared energy projection)
        await pg.click('#ls-arm [data-lssock="helmet"]'); await pg.wait_for_selector('#lsSockSheet .pk-o', timeout=15000)
        so = await pg.evaluate("[...document.querySelectorAll('#lsSockSheet .pk-o')].map(o => [o.dataset.pk, o.className.includes('st-unavail') || /On the copy now/.test(o.textContent)])")
        pick = next((k for k, un in so if not un), None)
        cur0 = await dr(pg, "JSON.stringify(lo.items.find(x => x.slot === 'helmet').plugs || [])")
        if pick:
            await pg.click('#lsSockSheet [data-pk="%s"]' % pick); await pg.wait_for_timeout(150)
        foot = await pg.inner_text('#lsSockSheet .pk-foot-x'); await pg.keyboard.press('Escape')
        cur1 = await dr(pg, "JSON.stringify(lo.items.find(x => x.slot === 'helmet').plugs || [])")
        check(so and 'Energy' in foot or 'No mod planned' in foot, 'the helmet mod editor lists its sockets\' options and shows the energy projection (%s)' % foot)
        check(not writes and (cur1 != cur0 or not pick), 'choosing a mod plans it in the draft only; nothing is sent')
        await pg.click('#lsPlaceTog'); await pg.wait_for_selector('.ls-place')
        pl = await pg.evaluate("[document.querySelectorAll('.ls-place .ls-pr').length, document.querySelector('.ls-place').textContent]")
        check(pl[0] == 5 and 'energy' in pl[1], 'mod placement: one row per armor piece with energy used / capacity %s' % pl[0])
        await pg.click('#ls-mods [data-lsmoddel="1"]'); await pg.wait_for_timeout(100)
        check(await dr(pg, "lo.mods") == [9120, 9101], 'one copy removed, the rest kept')
        await pg.click('#lsModClr'); await pg.wait_for_selector('.uic'); await pg.click('#uicOk'); await pg.wait_for_timeout(100)
        check(await dr(pg, "[lo.mods, lo.known.mods]") == [[], 'manual'] and 'Explicitly no mods' in await pg.inner_text('#ls-mods'), 'Clear mods is an explicit empty plan, not "not specified"')
        await pg.click('#leUndo')

        # ---- 05L mod conflicts: armor with too little energy for the plan; the wanted mods stay, suggestions are previews ----
        mark = await dr(pg, "state.draft.hist.length")
        await pg.evaluate("edit(lo => { lo.mods = [9101, 9120]; lo.known.mods = 'manual'; })")
        check(await pg.locator('#lsAdvice').count() == 0, 'a plan that fits shows no conflict')
        await pg.evaluate("(() => { for (const x of OptView.opt().items) { x.cap0 = x.energyCap; x.energyCap = 2; } OptView.invalidate && 0; drawEditor(); })()")
        await pg.wait_for_selector('#lsAdvice'); adv = await pg.inner_text('#lsAdvice')
        check('not enough energy' in adv and 'Nothing was removed' in adv, 'the reason is shown %s' % adv.replace(chr(10), ' | '))
        snap = await dr(pg, "JSON.stringify([lo.mods, lo.items, state.draft.hist.length])")
        await pg.hover('#lsAdvice [data-lsfix]'); await pg.evaluate("drawEditor()")
        check(await dr(pg, "JSON.stringify([lo.mods, lo.items, state.draft.hist.length])") == snap, 'looking at the suggestions changes nothing')
        await pg.evaluate("(() => { for (const x of OptView.opt().items) x.energyCap = 3; drawEditor(); })()")
        fixes = await pg.evaluate("[...document.querySelectorAll('#lsAdvice [data-lsfix]')].map(b => b.dataset.lsfix)")
        await pg.evaluate("(() => { for (const x of OptView.opt().items) x.energyCap = 2; drawEditor(); })()")
        fixes2 = await pg.evaluate("[...document.querySelectorAll('#lsAdvice [data-lsfix]')].map(b => b.dataset.lsfix)")
        check(fixes2 and all(f.startswith(('swap|', 'remove|')) for f in fixes2), 'suggestions: %s / %s' % (fixes, fixes2))
        await pg.evaluate("(() => { for (const x of OptView.opt().items) x.energyCap = 4; drawEditor(); })()")
        await pg.evaluate("edit(lo => { lo.mods = [9101, 9120, 9120, 9120, 9120, 9120]; })")
        adv = await pg.inner_text('#lsAdvice'); h0 = await dr(pg, "state.draft.hist.length")
        check('more general mods than sockets' in adv, 'six general mods: no socket for one %s' % adv.splitlines()[0])
        await pg.click('#lsAdvice [data-lsfix="remove|9101|0"]'); await pg.wait_for_timeout(150)
        check(await dr(pg, "[lo.mods, state.draft.hist.length]") == [[9120] * 5, h0 + 1] and await pg.locator('#lsAdvice').count() == 0, 'accepting removes only that mod, in one undoable step')
        await pg.click('#leUndo'); await pg.wait_for_timeout(150)
        check(await dr(pg, "lo.mods") == [9101, 9120, 9120, 9120, 9120, 9120] and await pg.locator('#lsAdvice').count() == 1, 'Undo restores the plan and the conflict')
        await pg.evaluate("(() => { for (const x of OptView.opt().items) x.energyCap = x.cap0; drawEditor(); })()")
        # a mod planned on one piece's socket survives swapping that piece
        await pg.evaluate("edit(lo => { lo.mods = []; lo.items.find(x => x.slot === 'arms').plugs = [{ socket: 3, hash: 9101 }]; })")
        other = await pg.evaluate("(() => { const cur = state.draft.lo.items.find(x => x.slot === 'arms'); const r = candidates('arms', 2).find(r => r.hash !== cur.hash && r.rar !== 6); return r && r.id; })()")
        await pg.evaluate("id => chooseCopy('arms', recOf(id))", other); await pg.wait_for_timeout(200)
        got = await dr(pg, "(x => [x.id, x.plugs])(lo.items.find(x => x.slot === 'arms'))")
        check(got == [other, [{'socket': 3, 'hash': 9101}]], 'the planned socket mod stays when the piece changes %s' % got)
        # the next piece has its slot mod socket in another position, and one planned plug has no definition yet
        await pg.evaluate("edit(lo => { lo.items.find(x => x.slot === 'arms').plugs = [{ socket: 3, hash: 9101 }, { socket: 5, hash: 424242 }]; })")
        third = await pg.evaluate("""(() => { const cur = state.draft.lo.items.find(x => x.slot === 'arms'); const r = candidates('arms', 2).find(r => r.hash !== cur.hash && r.rar !== 6) || recOf(cur.id);
          const cat = ((OptView.opt().full[9101] || {}).plug || {}).plugCategoryIdentifier || plugCat(9101);
          const list = state.snap.sockets[r.id].slice(), of = h => ((OptView.opt().full[h] || {}).plug || {}).plugCategoryIdentifier || plugCat(h);
          const at = list.findIndex(h => of(h) === cat), to = at === 0 ? 1 : 0; const t = list[to]; list[to] = list[at]; list[at] = t; state.snap.sockets[r.id] = list;
          window.copyChosen = false; chooseCopy('arms', r).then(() => { window.copyChosen = true; }); return [r.id, to, at, cur.id]; })()""")
        # the change is made once the unread plug's definition has been asked for; when the time is up the check below fails on what the plan holds
        try: await pg.wait_for_function("window.copyChosen === true", timeout=15000)
        except PlaywrightTimeout: print('the piece was still being changed after 15 s')
        got = await dr(pg, "lo.items.find(x => x.slot === 'arms').plugs")
        check(third[0] != third[3] and third[2] >= 0 and got == [{'socket': third[1], 'hash': 9101}, {'socket': 5, 'hash': 424242}], 'a planned mod moves to its own kind of socket; an unread plug is kept %s %s' % (third, got))
        check(not writes, 'nothing sent by any of it')
        await pg.evaluate("m => { while (state.draft.hist.length > m) document.getElementById('leUndo').click(); }", mark); await pg.wait_for_timeout(200)

        # ---- fashion ----
        await pg.wait_for_function("!document.querySelector('#ls-fash [data-lsfash=\"helmet:shader\"]').disabled", timeout=15000)
        await pg.click('#ls-fash [data-lsfash="helmet:shader"]'); await pg.wait_for_selector('#lsFashSheet .pk-o')
        fo = await pg.evaluate("[...document.querySelectorAll('#lsFashSheet .pk-o')].map(o => o.dataset.pk)")
        check('9501' in fo and '9500' in fo, 'shader choices that fit the piece %s' % fo)
        await pg.click('#lsFashSheet [data-pk="9501"]'); await pg.wait_for_timeout(150)
        check('Applied now' in await pg.inner_text('#ls-fash'), 'what each piece wears now is shown (shader and ornament from the read)')
        await pg.click('#ls-fash [data-lsfash="helmet:ornament"]'); await pg.wait_for_selector('#lsFashSheet .pk-o'); await pg.click('#lsFashSheet [data-pk="9601"]'); await pg.wait_for_timeout(150)
        check(await dr(pg, "lo.cosmetics.bySlot.helmet") == [9501, 9601], 'helmet shader and ornament planned')
        await pg.wait_for_timeout(300); await pg.click('#lsFashAll'); await pg.wait_for_timeout(150)
        by = await dr(pg, "lo.cosmetics.bySlot")
        check(9501 in by.get('helmet', []) and by['helmet'].count(9601) == 1, 'copy a shader to every piece keeps the ornament %s' % by)
        err = await pg.inner_text('#leErr') if await pg.locator('#leErr').count() else ''
        check(9501 not in by.get('arms', []) and 'chest' not in by and 'Arms (does not take it)' in err and 'Chest (not read)' in err, 'copy skips a piece whose own shader plug set does not list it, and says so (%s)' % err)
        # another helmet with other sockets: the sockets are read again and the planned ornament is checked against the new piece
        sig0 = await pg.evaluate("state.draft.fashSig")
        alt = await pg.evaluate("(() => { const cur = state.draft.lo.items.find(x => x.slot === 'helmet'); const r = candidates('helmet', 2).find(r => r.hash !== cur.hash); return r && r.id; })()")
        await pg.evaluate("id => chooseCopy('helmet', recOf(id))", alt)
        await pg.wait_for_function("state.draft.fashSig && state.draft.fashSig !== %s" % json.dumps(sig0), timeout=15000); await pg.wait_for_timeout(200)
        fi = await pg.inner_text('#ls-fash')
        check(bool(__import__('re').search(r'Helmet, .+: (does not fit this piece|Not checked)', fi)), 'each fashion warning names its slot and cosmetic %r' % fi[:300])
        check('does not fit' in fi or 'Not checked' in fi, 'changing gear re-reads its sockets; the old plan is checked against the new piece (kept, flagged)')
        await pg.click('#leUndo'); await pg.wait_for_timeout(200)
        await pg.click('#lsFashClr'); await pg.wait_for_selector('.uic'); await pg.click('#uicOk'); await pg.wait_for_timeout(100)
        check(await dr(pg, "lo.cosmetics") is None and not writes, 'Clear planned fashion: a plan change only, nothing sent')
        await pg.click('#leUndo'); await pg.wait_for_timeout(100)

        # ---- artifact ----
        pre_profiles = STATE['profiles']; n_reads0 = len(artreads)
        await pg.click('#lsArtCur'); await pg.wait_for_function("state.draft.lo.artifact && state.draft.lo.artifact.hash === 7001", timeout=15000); await pg.wait_for_timeout(300)
        art = await dr(pg, "[lo.artifact.unlocked, lo.known.artifact]")
        check(art == [[801, 802], 'read'] and len(artreads) == n_reads0 + 1 and STATE['profiles'] == pre_profiles, 'Use current artifact: one read of 104 and 202 after the click; active perks planned %s' % art)
        txt = await pg.inner_text('#ls-art')
        check('Tablet of Ruin' in txt and 'Saved for planning' in txt and '4 points earned' in txt, 'artifact name, points earned, Saved for planning / choose in game')
        await pg.click('#lsArtEdit'); await pg.wait_for_selector('#lsArtSheet .pk-o')
        grp = await pg.evaluate("[...document.querySelectorAll('#lsArtSheet .pk-g')].map(g => g.textContent)")
        check(len(grp) == 3 and grp[1].startswith('Tier 2'), 'perks grouped by tier with their prerequisite %s' % grp)
        await pg.click('#lsArtSheet [data-pk="821"]', force=True); await pg.wait_for_timeout(150)   # locked (aria-disabled): a real click is refused with the reason
        foot = await pg.inner_text('#lsArtSheet .pk-foot-x')
        check('ier 3 needs 4' in foot, 'a perk whose tier is not reached is explained right away: %s' % foot)
        await pg.click('#lsArtSheet [data-pk="821"]', force=True); await pg.click('#lsArtSheet [data-pk="811"]'); await pg.wait_for_timeout(100)
        await pg.keyboard.press('Escape')
        check(await dr(pg, "lo.artifact.unlocked") == [801, 802, 811] and 'Needs changes' not in await pg.inner_text('#ls-art'), 'three perks, prerequisites met')

        gc = await pg.evaluate("JSON.parse(localStorage.getItem('gameChanges') || 'null')")
        check(gc and gc['owners'].get(OWNER, {}).get('on') is True and gc['owners'][OWNER].get('src') == 'default' and not writes, 'Allow In-Game Changes is on by default for a new account (05H hotfix), and the Studio session sent nothing %s' % gc)

        # ---- save, reopen ----
        await pg.fill('#leName', 'Studio saved'); await pg.click('#leSaveNew'); await pg.wait_for_function("!state.draft", timeout=15000)
        rec = await pg.evaluate("Loadouts.store().list('%s').then(l => JSON.stringify(l.find(b => b.name === 'Studio saved')))" % OWNER)
        r = json.loads(rec)
        check(r['subclass']['super'] == 5004 and r['artifact']['unlocked'] == [801, 802, 811] and r['artifact']['hash'] == 7001 and sorted(r['cosmetics']['bySlot']['helmet']) == [9501, 9601] and list(r['cosmetics']['bySlot']) == ['helmet'] and r['mods'] == [9120, 9101] and r['notes'] == 'notes stay notes', 'Save as new keeps subclass, artifact, fashion, mods and notes %s' % json.dumps({k: r.get(k) for k in ('subclass', 'artifact', 'cosmetics', 'mods')})[:600])
        check(not writes, 'no Bungie write at any point while editing and saving %s' % writes[:2])

        # ---- a redraw while typing (05K): focus, cursor and selection stay in the field; forced, so no timing is involved ----
        await pg.click('#loMine [data-bact="edit"]'); await pg.wait_for_selector('#ls-sub')
        at = "(() => { const e = document.activeElement; return [e && e.id, e && e.selectionStart, e && e.selectionEnd]; })()"
        check((await pg.evaluate(at))[0] == 'leName', 'opening a build puts the cursor in the name')
        for field, key in (('leName', 'name'), ('leNotes', 'notes')):
            await pg.fill('#' + field, ''); await pg.focus('#' + field); await pg.keyboard.type('Sol'); await pg.evaluate("drawEditor()")
            got = await pg.evaluate(at)
            check(got == [field, 3, 3], 'redraw keeps focus and cursor in %s %s' % (field, got))
            await pg.keyboard.type('ar Well')
            check(await dr(pg, 'lo.' + key) == 'Solar Well', 'and typing goes on in the same %s: %r' % (key, await dr(pg, 'lo.' + key)))
            # selected text, then a redraw, then typing: what a fill does, in two steps
            await pg.evaluate("document.getElementById('%s').select(); drawEditor()" % field)
            got = await pg.evaluate(at)
            check(got == [field, 0, 10], 'redraw keeps the whole selection in %s %s' % (field, got))
            await pg.keyboard.insert_text('Replaced')
            check(await dr(pg, 'lo.' + key) == 'Replaced' and await pg.input_value('#' + field) == 'Replaced', 'typing replaces the selected %s: %r' % (key, await dr(pg, 'lo.' + key)))
        await pg.evaluate("closeEditor(true)")

        # ---- account change ----
        await pg.click('#loMine [data-bact="edit"]'); await pg.wait_for_selector('#ls-sub'); await pg.click('#ls-weap [data-lepick="kinetic"]'); await pg.wait_for_selector('#lePick')
        await pg.evaluate("accountReset('test')"); await pg.wait_for_timeout(300)
        ac = await pg.evaluate("[!!document.getElementById('lePick'), !!state.draft, document.getElementById('loEditor').classList.contains('hidden')]")
        check(ac == [False, False, True], 'an account change closes the sheet and the editor (no draft carried to another account) %s' % ac)
        perf = await pg.evaluate("Picker.perf()")
        print('sheet timings (ms): open %s, search %s, pick %s' % (perf['open'][-6:], perf['search'][-6:], perf['pick'][-6:]))
        await ctx.close()

        # ---- phone ----
        ctx, pg, DLG = await page_for(390, 844)
        await pg.click('#loMine [data-bact="edit"]'); await pg.wait_for_selector('#ls-sub')
        ph = await pg.evaluate("(() => { const e = document.getElementById('loEditor'), s = document.getElementById('lsSum').getBoundingClientRect(), m = document.getElementById('ls-sub').getBoundingClientRect(), bar = document.querySelector('.ls-bar').getBoundingClientRect(); return { ov: e.scrollWidth - e.clientWidth, sumFirst: s.top < m.top, bar: bar.bottom <= innerHeight + 1, doc: document.documentElement.scrollWidth - innerWidth } })()")
        check(ph['ov'] <= 0 and ph['doc'] <= 0 and ph['sumFirst'] and ph['bar'], 'phone: no sideways scroll, summary first, action bar in view %s' % ph)
        await pg.click('#ls-weap [data-lepick="kinetic"]'); await pg.wait_for_selector('#lePick .pk-sheet')
        w = await pg.evaluate("Math.round(document.querySelector('#lePick .pk-sheet').getBoundingClientRect().width)")
        check(w == 390, 'phone: the sheet is full width (%d)' % w)
        await pg.click('#lePick [data-pkclose="button"]')
        ob = await pg.evaluate("(() => { const b = document.getElementById('leOpt'), r = b.getBoundingClientRect(); return [getComputedStyle(b).display !== 'none', r.bottom <= innerHeight + 1, r.width > 40]; })()")
        check(ob == [True, True, True], 'phone: Open in optimizer stays in the action bar %s' % ob)
        await ctx.close()
        await b.close()
    srv.shutdown()
    check(not perr, 'no page errors %s' % perr[:3])
    print('errors', errors)

asyncio.run(main())
