"""05L follow up: Armor Triage mod Apply reports Verified only when Bungie shows the new mod on that exact copy.
Mocked Bungie only (tests/applylo_world.py) on a real http origin; every write is counted and nothing talks to Bungie.
Covers: verified from the item read and from Bungie's own answer, a delayed read back, an unreadable answer (landed and
not), a lost connection, accepted but never shown, an unreadable read back, a read back naming another copy, Bungie's
refusal, an explicit throttle then success, a piece changed in game before Apply, the confirmed plan surviving later
picks, no second run while one is going, and an account switch after the first write. No write is ever resent."""
import json, asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import localserver
from applylo_world import *
from playwright.async_api import async_playwright
import _paths

OWNER = 'B1:42'
ARM, ARMH = '3100000000', 42000   # the equipped Warlock helmet: a stat mod in socket 3
# a second mod socket (4) on this helmet, so a run has two changes
DEFS[ARMH]['sockets']['socketEntries'][4] = {"singleInitialItemHash": 9000, "reusablePlugSetHash": 777}
sockets[ARM]['sockets'][4] = {"plugHash": 9000, "isEnabled": True}
START = json.loads(json.dumps(sockets[ARM]))
STAT_MOD = START['sockets'][3]['plugHash']
S = {}
def reset(**kw):
    sockets[ARM] = json.loads(json.dumps(START))
    S.clear(); S.update({'writes': [], 'reads': 0, 'modes': {}, 'pending': None, 'badread': None}); S.update(kw)

def make(base):
    async def reply(rt, body, status=200, kind='application/json'):
        await rt.fulfill(status=status, body=body if isinstance(body, str) else json.dumps(body), headers={"access-control-allow-origin": "*", "content-type": kind})
    async def route(rt):
        u = rt.request.url
        if '/Manifest/DestinyPlugSetDefinition/' in u:
            return await reply(rt, ok({"reusablePlugItems": [{"plugItemHash": h} for h in (9000, 9111, 9112, 9120)]}))
        if '/Actions/Items/InsertSocketPlugFree' in u:
            b = json.loads(rt.request.post_data or '{}'); S['writes'].append((b['plug']['socketIndex'], b['plug']['plugItemHash'])); n = len(S['writes'])
            mode = S['modes'].get(n, 'ok')
            if mode == 'refuse': return await reply(rt, {"ErrorCode": 1676, "ErrorStatus": "Fixture", "Message": "Fixture says that socket cannot change here."})
            if mode == 'throttle': return await reply(rt, {"ErrorCode": 36, "ErrorStatus": "Fixture", "Message": "Too many requests."})
            if mode == 'delayed': S['pending'] = [2, b]; return await reply(rt, ok(0))
            if mode in ('ok', 'garbled-landed', 'badread', 'othercopy', 'short', 'answer', 'slow'): apply_action(u, b)
            if mode in ('badread', 'othercopy', 'short'): S['badread'] = mode
            if mode.startswith('garbled'): return await reply(rt, '<html>gateway</html>', 502, 'text/html')
            if mode == 'lost': return await rt.abort()
            if mode == 'slow': await asyncio.sleep(2.5)
            if mode == 'answer': return await reply(rt, ok({"item": item_resp(ARM)}))
            return await reply(rt, ok(0))
        if '/Item/' in u:
            if S['writes']: S['reads'] += 1
            if S['badread'] == 'badread': return await reply(rt, '<html>gateway</html>', 502, 'text/html')
            r = item_resp(u.split('/Item/')[1].split('/')[0])
            if S['badread'] == 'othercopy': r = json.loads(json.dumps(r)); r['item']['data']['itemInstanceId'] = '999'
            if S['badread'] == 'short': r = json.loads(json.dumps(r)); r['sockets']['data']['sockets'] = r['sockets']['data']['sockets'][:3]
            if S['pending']:
                if S['pending'][0] > 0: S['pending'][0] -= 1
                else: apply_action('InsertSocketPlugFree', S['pending'][1]); S['pending'] = None; r = item_resp(ARM)
            return await reply(rt, ok(r))
        await base(rt)
    return route

STATE = {'reqs': [], 'comps': [], 'profiles': 0}

async def main():
    srv, BASE = localserver.start()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--disable-web-security'])

        async def fresh(picks, **world):
            reset(**world)
            ctx = await b.new_context(viewport={'width': 1400, 'height': 1000}); await ctx.add_init_script(_paths.PLAYER_ON)
            await ctx.route('**/*', make(make_route(STATE)))
            pg = await ctx.new_page()
            await pg.goto(BASE + 'loadouts.html')
            await pg.evaluate("localStorage.clear(); localStorage.setItem('apiKey','k'); localStorage.setItem('auth', JSON.stringify({token:'T',exp:Date.now()+3600e3,bnetId:'B1'}));")
            await pg.goto(BASE + 'armor.html'); await pg.wait_for_selector('.acard', timeout=30000, state='attached')
            await pg.wait_for_function("typeof byId === 'function' && !!byId('%s') && !state.scanning" % ARM, timeout=30000)
            await pg.evaluate("id => openArmor(byId(id))", ARM); await pg.wait_for_selector('#dMods [data-slot="4"]', timeout=15000); await pg.wait_for_timeout(300)
            for slot, mod in picks:
                await pg.click('#dMods [data-slot="%d"]' % slot); await pg.wait_for_selector('#mList [data-mod="%d"]' % mod, timeout=15000)
                await pg.click('#mList [data-mod="%d"]' % mod); await pg.wait_for_selector('#mApply', timeout=5000)
            return ctx, pg

        async def confirm(pg):
            await pg.click('#mApply'); await pg.wait_for_selector('.uic #uicOk', timeout=10000); await pg.click('#uicOk')

        async def finish(pg):
            await pg.wait_for_function("!state.busy && !state.scanning && /verified|Verified|Nothing was sent|No mod was sent|Unconfirmed|Failed/.test(document.getElementById('status').textContent)", timeout=45000)
            await pg.wait_for_timeout(800)
            return await pg.evaluate("[document.getElementById('status').textContent, [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' ')]")

        async def run(picks, **world):
            ctx, pg = await fresh(picks, **world)
            await confirm(pg)
            st, toasts = await finish(pg)
            await ctx.close()
            return st, toasts

        ONE, TWO = [(3, 9000)], [(3, 9000), (4, 9111)]

        st, t = await run(ONE)
        check(len(S['writes']) == 1 and S['reads'] >= 1 and 'Verified: Bungie shows the change' in st and 'verified by Bungie' in t and plugat(ARM, 3) == 9000, 'accepted and shown by the item read: Verified, one write (%s)' % st)
        st, t = await run(ONE, modes={1: 'answer'})
        check(len(S['writes']) == 1 and S['reads'] == 0 and 'Verified' in st, 'Bungie\'s answer names this copy with the new mod: Verified without a read back')
        st, t = await run(TWO)
        check(S['writes'] == [(3, 9000), (4, 9111)] and 'all 2 changes' in st, 'two changes: each sent once and both verified %s' % S['writes'])
        st, t = await run(ONE, modes={1: 'delayed'})
        check(len(S['writes']) == 1 and S['reads'] >= 3 and 'Verified' in st, 'delayed: shown only by the third read back, still one write (%d reads, %s)' % (S['reads'], st))
        st, t = await run(ONE, modes={1: 'garbled-landed'})
        check(len(S['writes']) == 1 and 'Verified' in st, 'unreadable answer but the change landed: Verified from the read back (%s)' % st)

        for mode, label, want in (('garbled-lost', 'unreadable answer, nothing landed', 'lost or unreadable'),
                                  ('lost', 'connection lost on the write', 'lost or unreadable'),
                                  ('never', 'accepted but never shown', 'does not show the new mod yet'),
                                  ('badread', 'read back unreadable', 'could not be read back'),
                                  ('othercopy', 'read back names another copy', 'did not return this piece')):
            st, t = await run(TWO, modes={1: mode})
            check(len(S['writes']) == 1 and 'Unconfirmed' in st and want in st and 'Nothing is resent' in st and 'Not sent: Minor' in st and 'Removing ' in st and 'HTTP' not in st and 'Mods applied' not in st and 'verified by Bungie' not in t,
                  '%s: Unconfirmed, one write, the second mod not sent (%d: %s)' % (label, len(S['writes']), st))

        st, t = await run(TWO, modes={1: 'refuse'})
        check(len(S['writes']) == 1 and 'Failed' in st and 'Fixture says' in st and 'Not sent: Minor' in st and 'verified by Bungie' not in t, 'Bungie refuses: Failed with its message, nothing more sent (%s)' % st)
        st, t = await run(TWO, modes={2: 'garbled-lost'})
        check(len(S['writes']) == 2 and '1 of 2 verified' in st and 'Unconfirmed' in st and 'verified by Bungie' not in t, 'second change unclear: 1 of 2 verified, no resend (%s)' % st)
        st, t = await run(ONE, modes={1: 'throttle'})
        check(S['writes'] == [(3, 9000), (3, 9000)] and 'Verified' in st, 'an explicit throttle refusal is retried once, then Verified %s' % S['writes'])

        st, t = await run(ONE, modes={1: 'short'})
        check(len(S['writes']) == 1 and 'Unconfirmed' in st and 'Mods applied' not in st and 'verified by Bungie' not in t, 'a removal read back without that socket is Unconfirmed, never Verified (%s)' % st)

        # an unclear result outlives the quiet rescan and the 6 s fade of ordinary notices
        ctx, pg = await fresh(ONE, modes={1: 'never'})
        await confirm(pg); await finish(pg); await pg.wait_for_timeout(8000)
        kept = await pg.evaluate("(() => { const e = document.getElementById('status'); return [e.textContent, e.offsetParent !== null || getComputedStyle(e).display !== 'none']; })()")
        check('Unconfirmed' in kept[0] and kept[1], 'the Unconfirmed notice is still shown after 8 s %s' % kept)
        await ctx.close()

        # a vault piece changed in game: checked before the pull, so nothing at all is sent
        VAULT_PIECE = '3101000000'
        ctx, pg = await fresh(ONE)
        await pg.evaluate("id => { closeArmor(); openArmor(byId(id)); }", VAULT_PIECE); await pg.wait_for_selector('#dMods [data-slot="3"]', timeout=15000); await pg.wait_for_timeout(300)
        await pg.click('#dMods [data-slot="3"]'); await pg.wait_for_selector('#mList [data-mod="9120"]', timeout=15000)
        await pg.click('#mList [data-mod="9120"]'); await pg.wait_for_selector('#mApply', timeout=5000)
        was = sockets[VAULT_PIECE]['sockets'][3]['plugHash']; sockets[VAULT_PIECE]['sockets'][3]['plugHash'] = 9111
        n0 = len(W['actions'])
        await confirm(pg); st, t = await finish(pg)
        check(not S['writes'] and len(W['actions']) == n0 and where(VAULT_PIECE) == 'vault' and 'changed since you opened it' in st and 'Nothing was sent' in st,
              'vault piece changed in game: no pull and no mod sent (%s)' % st)
        sockets[VAULT_PIECE]['sockets'][3]['plugHash'] = was
        await ctx.close()

        # the piece changed in game after it was opened: checked before the first write
        ctx, pg = await fresh(ONE)
        sockets[ARM]['sockets'][3]['plugHash'] = 9120
        await confirm(pg); st, t = await finish(pg)
        check(not S['writes'] and 'changed since you opened it' in st and 'Nothing was sent' in st, 'changed in game before Apply: nothing sent (%s)' % st)
        await ctx.close()

        # the confirmed plan is what is sent, and a redraw during the run offers no second run
        ctx, pg = await fresh(TWO, modes={1: 'slow'})
        await confirm(pg)
        for _ in range(100):
            if S['writes']: break
            await pg.wait_for_timeout(50)
        during = await pg.evaluate("""id => { MODS[id].pend[4] = 9112; modsFollow(); return new Promise(r => setTimeout(() => {
            const a = document.getElementById('mApply'); const off = a ? a.disabled : null; if (a) a.click(); r([off, !!document.querySelector('.uic')]); }, 300)); }""", ARM)
        st, t = await finish(pg)
        check(during == [True, False], 'while a run is going the redrawn Apply is disabled and opens nothing %s' % during)
        check(S['writes'] == [(3, 9000), (4, 9111)] and 'Verified' in st, 'a pick made during the run does not change what was confirmed %s' % S['writes'])
        await ctx.close()

        # another account signs in after the first write, before its read back
        ctx, pg = await fresh(TWO)
        await pg.evaluate("""() => { const g = JSON.parse(localStorage.getItem('gameChanges')); g.owners['B2:77'] = { on: true, src: 'user', at: 1 }; localStorage.setItem('gameChanges', JSON.stringify(g));
            const orig = window.bungie; window.bungie = async (...a) => { const r = await orig(...a); if (String(a[0]).includes('/Actions/')){ window.bungie = orig;
              localStorage.setItem('auth', JSON.stringify({token:'TB2', exp:Date.now()+3600e3, bnetId:'B2'})); localStorage.setItem('acctOwner', 'B2:77'); accountReset('switch'); } return r; }; }""")
        W['acct'] = 'B'
        await confirm(pg); await pg.wait_for_timeout(5000)
        msg = await pg.evaluate("[document.getElementById('status').textContent, document.body.innerText]")
        check(len(S['writes']) == 1 and S['reads'] == 0, 'account switch after the first write: no read back with the other account and no second write %s reads %d' % (S['writes'], S['reads']))
        check('verified by Bungie' not in msg[1] and 'Mods applied' not in msg[1], 'account switch: nothing is reported as verified (%s)' % msg[0])
        check('Powerhouse' not in msg[0], 'account switch: the notice names no piece of the other account (%s)' % msg[0])
        W['acct'] = 'A'
        await ctx.close()
        await b.close()
    srv.shutdown()
    print('errors', errors)

asyncio.run(main())
