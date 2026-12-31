"""Moving something that was just moved (docs/05m-transfer-reliability.md), on the built cloud site with the real worker, a
local D1 and a fake Bungie whose single item read is some seconds behind, like the real one. Part 0 shows the fault as it
was on staging; the rest that the page now waits for Bungie's word, sends once, and never sends without it. Chromium runs
everything, WebKit the main path and the two tab part. Needs: npm ci in worker/app."""
import asyncio, json, os, re, subprocess, time
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(HERE)
errs = []
def check(c, m, x=None):
    print(('  ok   ' if c else '  FAIL ') + m + ('' if c or x is None else '  ' + str(x)[:600]), flush=True)
    if not c: errs.append(m)
C1, C2, KIN, VAULT, ME = '100501', '100502', 1498876634, 138197802, '100:100001'
ID = {str(1009010 + n): 700 + n for n in range(10)}
LITE = {str(h): {"displayProperties": {"name": 'Weapon %d' % h, "icon": "/i.png"}, "itemType": 3, "itemTypeDisplayName": "Pulse Rifle", "inventory": {"tierType": 5, "bucketTypeHash": KIN}, "classType": 3} for h in ID.values()}
DEFS = {'/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/%s/' % h: dict(d, hash=int(h)) for h, d in LITE.items()}
OTHER = ('1009050', 750)   # carried by the second character: what Make room would move aside
LITE['750'] = dict(LITE['700'], displayProperties={"name": 'Carried', "icon": "/i.png"}); DEFS['/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/750/'] = dict(LITE['750'], hash=750)
LOST = ('1009051', 751)   # in the second character's Postmaster
LITE['751'] = dict(LITE['700'], displayProperties={"name": 'Lost', "icon": "/i.png"}); DEFS['/Platform/Destiny2/Manifest/DestinyInventoryItemDefinition/751/'] = dict(LITE['751'], hash=751)
DEFS['/Platform/Destiny2/Manifest/DestinyInventoryBucketDefinition/%d/' % KIN] = {"hash": KIN, "itemCount": 30, "category": 3}
def profile():   # it never catches up: every copy is in the Vault, whatever was moved
    ch = {"classType": 1, "light": 2000, "raceHash": 1, "emblemPath": "/e.png"}
    return {"responseMintedTimestamp": "2026-12-28T10:00:00Z", "characters": {"data": {C1: dict(ch, characterId=C1, dateLastPlayed="2026-12-28T00:00:00Z"), C2: dict(ch, characterId=C2, dateLastPlayed="2026-12-01T00:00:00Z")}},
            "profileInventory": {"data": {"items": [{"itemHash": h, "itemInstanceId": i, "bucketHash": VAULT, "state": 0, "lockable": True} for i, h in ID.items()]}},
            "characterInventories": {"data": {C1: {"items": []}, C2: {"items": [{"itemHash": OTHER[1], "itemInstanceId": OTHER[0], "bucketHash": KIN, "state": 0, "lockable": True}, {"itemHash": LOST[1], "itemInstanceId": LOST[0], "bucketHash": 215593132, "state": 0, "lockable": True}]}}}, "characterEquipment": {"data": {C1: {"items": []}, C2: {"items": []}}}, "itemComponents": {"instances": {"data": {}}}}
CARDS = "JSON.parse(localStorage.getItem('stream') || '[]').filter(e => e.kind === 'txn')"
HOLDS = "Object.keys(localStorage).filter(k => k.startsWith('writeHold:')).length"
async def until(p, expr, timeout=30):   # the site's policy stops wait_for_function
    end = time.time() + timeout
    while time.time() < end:
        try:
            if await p.evaluate('!!(' + expr + ')'): return True
        except Exception: pass
        await asyncio.sleep(0.02)
    print('  page:', await p.evaluate("[document.getElementById('status').textContent, changesState(), JSON.stringify(D2RC_CLOUD.session), localStorage.getItem('gameChanges'), localStorage.getItem('acctOwner'), (localStorage.getItem('stream') || '').slice(0, 900)]"), flush=True)
    raise Exception("timed out waiting for " + expr)

async def work(pw, engine, app, ask):
    E = engine + ': '
    br = await getattr(pw, engine).launch(**({'args': ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']} if engine == 'chromium' else {})); print(engine, br.version, flush=True)
    ctx = await br.new_context(ignore_https_errors=True, service_workers='block', viewport={'width': 1280, 'height': 900})
    hdr = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json"}
    async def outside(rt):
        u = rt.request.url
        if u.startswith(app): return await rt.continue_()
        if u.endswith('/common/lite.json'): return await rt.fulfill(body=json.dumps(LITE), headers=hdr)
        if u.startswith('https://www.bungie.net/'): return await rt.fulfill(body='{}' if '/common/' in u else json.dumps({"ErrorCode": 1, "Response": {}}), headers=hdr)
        if u.endswith('.txt'): return await rt.fulfill(body='title:Test list\ndimwishlist:item=700&perks=1,2\n', headers=dict(hdr, **{'content-type': 'text/plain'}))   # a god roll list for My Weapons
        await rt.fulfill(status=404, body='', headers=hdr)
    await ctx.route('**/*', outside)
    r = await ctx.request.post(app + '/auth/login', headers={'Origin': app}, form={'trusted': '1'}, max_redirects=0)
    await ctx.request.get(app + '/auth/callback?code=web-100-%d&state=%s' % (time.time_ns(), re.search(r'[?&]state=([^&]+)', r.headers['location']).group(1)), max_redirects=0)
    answers = []   # what the app server said to each change
    async def note(rs):
        if '/api/actions/' in rs.url:
            try: answers.append((rs.status, (await rs.json()).get('error')))
            except Exception: answers.append((rs.status, '?'))
    ctx.on('response', lambda rs: asyncio.ensure_future(note(rs)))
    async def tab():
        p = await ctx.new_page(); await p.goto(app + '/vault.html')
        await until(p, "window.D2RC_CLOUD && D2RC_CLOUD.session && D2RC_CLOUD.session.signedIn && localStorage.getItem('acctOwner') === '%s' && state.acct && !state.scanning && document.querySelector('.vit')" % ME)
        await p.evaluate("setGameChanges('%s', true, 'user')" % ME); await until(p, "gameChangesOn('%s') === true" % ME)
        return p
    pg = await tab()
    ids = iter(list(ID) * 6)
    # Bungie catches up when the test says so (lag 0), never by the clock: a slow machine changes nothing
    LATE, LONG, SHORT = 6000000, "[0, .5, .5, 1, 2, 4, 6, 8]", "[0, .5, .5, .5, .5, .5, .5, .5]"   # seconds between the eight reads
    async def fresh(lag=LATE, waits=LONG):
        await asyncio.sleep(0.1)   # the last answer is noted
        ask('late %d' % lag); await pg.evaluate("InvModel.clear(); localStorage.setItem('stream', '[]'); settleAt.length = 0; settleGaveUp = 0; writeHold.clear(); 0")
        for p in ctx.pages: await p.evaluate("SETTLE_S.splice(0, SETTLE_S.length, ...%s); 0" % waits)
        answers.clear(); i = next(ids); fresh.w, fresh.r = len(ask('writes')), ask('itemreads'); return i
    sent = lambda: [w['op'] for w in ask('writes')[fresh.w:]]
    async def answered(n):   # what the app server answered, once it is all here
        end_ = time.time() + 10
        while len(answers) < n and time.time() < end_: await asyncio.sleep(0.02)
        return list(answers)
    item = lambda i, at: "{ id: '%s', hash: %d, name: 'W', charId: %s, loc: '%s' }" % (i, ID[i], json.dumps(at), 'Hunter' if at else 'Vault')
    OK = ".then(() => 'sent', e => (e.ambiguous ? 'UNKNOWN ' : e.readonly || e.held || e.stale ? 'not sent: ' : 'other: ') + e.message)"
    out = lambda i, to=C1: "transfer(%s, false, '%s')" % (item(i, None), to) + OK    # Vault to character
    back = lambda i, at=C1: "pullTo(%s, null)" % item(i, at) + OK                      # back to the Vault, as the buttons do
    begin = lambda p, js: p.evaluate("window.__p = " + js + "; 0")
    end = lambda p: p.evaluate("window.__p")
    WAITS = CARDS + "[0].wait === 1"
    async def held_up(js, p=None):
        """Starts a change that has to wait, sees it wait, lets Bungie catch up and answers what became of it."""
        p = p or pg; await begin(p, js); await until(p, WAITS); before = len(sent()); ask('lag 0'); r = await end(p); return r, before

    print('0. the fault, with the waiting switched off', flush=True)
    i = await fresh(); await pg.evaluate("window.__moved = InvModel.moved; InvModel.moved = () => null; 0")
    a, b = await pg.evaluate(out(i)), await pg.evaluate(back(i)); got = await answered(2)
    check(a == 'sent' and b.startswith('not sent') and got == [(200, None), (409, 'item_moved')] and sent() == ['TransferItem'], E + "0 moved out and straight back: the server's item read still shows the Vault, refused as item_moved, nothing sent", (a, b, got))
    await pg.evaluate("InvModel.moved = window.__moved; 0")

    print('1. straight back', flush=True)
    i = await fresh(); a = await pg.evaluate(out(i)); await begin(pg, back(i)); await until(pg, "document.querySelector('#txnFloat [data-txncancel]')")
    said = await pg.evaluate("document.querySelector('#txnFloat [data-txncancel]').closest('.sev').textContent")
    check('Waiting for Bungie' in said, E + '1 while it waits the card says so and offers Cancel', said)
    check(sent() == ['TransferItem'] and await pg.evaluate(HOLDS) == 0, E + '1 and nothing is sent or held yet', sent())
    ask('lag 0'); b = await end(pg); got = await answered(2); c = (await pg.evaluate(CARDS))[0]
    check((a, b) == ('sent', 'sent') and sent() == ['TransferItem'] * 2 and got == [(200, None)] * 2 and ask('where')[i] == 'vault', E + '1 both moves are sent once each, none refused', (a, b, sent(), got))
    check(c['status'] == 'accepted', E + '1 the card is Accepted, not Verified: the wait proves nothing about this change', c)
    i = await fresh(0); said = []
    for n in range(3):
        said.append(await pg.evaluate(out(i))); ask('lag %d' % LATE); r, before = await held_up(back(i)); said += [r, before]
    got = await answered(6)
    check(said == ['sent', 'sent', 1, 'sent', 'sent', 3, 'sent', 'sent', 5] and sent() == ['TransferItem'] * 6 and got == [(200, None)] * 6 and ask('where')[i] == 'vault', E + '1 six moves back and forth, every way back held up: each sent exactly once, in order', (said, got))

    print('2. two tabs and double clicks', flush=True)
    two = await tab(); i = await fresh(); await pg.evaluate(out(i))
    await begin(pg, back(i)); await until(pg, WAITS)
    again, other = await pg.evaluate(back(i)), await two.evaluate(back(i)); ask('lag 0'); first = await end(pg)
    check(first == 'sent' and again.startswith('not sent') and other.startswith('not sent') and sent() == ['TransferItem'] * 2, E + '2 a second click and a click in another tab while one waits: refused, one request in all', (first, again, other, sent()))
    i = await fresh(); await pg.evaluate(out(i)); b, before = await held_up(back(i), two); got = await answered(2)
    check(b == 'sent' and before == 1 and got == [(200, None)] * 2, E + '2 moved in one tab, back in the other: the other tab knows of the move and waits too', (b, before, got))
    i = await fresh(); await pg.evaluate(out(i)); await begin(pg, back(i)); await until(two, "document.querySelector('#txnFloat [data-txncancel]')")
    await two.evaluate("document.querySelector('#txnFloat [data-txncancel]').click()"); b = await end(pg); ask('lag 0'); await asyncio.sleep(1)
    check('Cancelled' in b and len(sent()) == 1, E + '2 Cancel in another tab stops it', (b, sent()))
    # every tab saves the whole card list, so one with an older copy can save over a waiting card (issue 226): no one cancelled
    i = await fresh(); await pg.evaluate(out(i)); await begin(pg, back(i)); await until(pg, WAITS)
    await two.evaluate("localStorage.setItem('stream', '[]')"); await until(pg, CARDS + '.length'); ask('lag 0'); b = await end(pg); c = (await pg.evaluate(CARDS))
    check(b == 'sent' and len(sent()) == 2 and [x['status'] for x in c[:1]] == ['accepted'], E + '2 a waiting card saved over by the other tab: put back, the change is sent once', (b, sent(), c))
    i = await fresh(); await pg.evaluate(out(i)); await begin(pg, back(i)); await until(two, "document.querySelector('#txnFloat [data-txncancel]')")
    await two.evaluate("(() => { document.querySelector('#txnFloat [data-txncancel]').click(); localStorage.setItem('stream', '[]'); })()"); b = await end(pg); ask('lag 0'); await asyncio.sleep(1)
    check('Cancelled' in b and len(sent()) == 1, E + '2 Cancel, then the card is saved over: still cancelled', (b, sent()))
    # the Activity list's own Clear removes the card too, and that one is the player's: nothing is sent
    CLEAR = "document.getElementById('streamClear').click()"
    for where, who in (('the same tab', None), ('the other tab', two), ('a tab whose older list lacks the card', two)):
        i = await fresh(); await pg.evaluate(out(i)); await begin(pg, back(i)); await until(pg, WAITS)
        if 'older' in where: await two.evaluate("(() => { localStorage.setItem('stream', '[]'); %s; })()" % CLEAR)
        else: await (who or pg).evaluate(CLEAR)
        b = await end(pg); ask('lag 0'); await asyncio.sleep(1)
        check('Cancelled' in b and len(sent()) == 1, E + '2 Clear in %s: a waiting change is not sent' % where, (b, sent()))

    i = await fresh(); await pg.evaluate(out(i)); await begin(pg, back(i)); await until(pg, WAITS); ask('next write network'); ask('lag 0'); b = await end(pg)
    n = len(await answered(2)); again, other = await pg.evaluate(back(i)), await two.evaluate(back(i)); await asyncio.sleep(0.3)
    marks = await two.evaluate("markGet('%s|i:%s').then(m => !!m)" % (ME, i))
    check(b.startswith('UNKNOWN') and again.startswith('not sent') and other.startswith('not sent') and marks and await pg.evaluate(HOLDS) == 1 and len(answers) == n, E + '2 a change that waited and whose outcome is then unknown: blocked in both tabs, by both marks, and never sent again', (b, again, other, marks, answers))

    if engine == 'chromium':
        print("3. nothing without Bungie's word", flush=True)
        REAL = "window.__real = window.__real || window.pmEnsureRoom; window.__room = 0; "
        i = await fresh(waits=SHORT); await pg.evaluate(out(i)); r0, t = ask('itemreads'), time.time(); b = await pg.evaluate(back(i))
        check(b.startswith('not sent') and 'still shows' in b and len(sent()) == 1, E + '3 Bungie never catches up: not sent', (b, sent()))
        check(ask('itemreads') - r0 == 8 and time.time() - t < 60, E + '3 and it stops by itself, after eight reads', ask('itemreads') - r0)
        check((await pg.evaluate(CARDS))[0]['status'] == 'notsent' and await pg.evaluate(HOLDS) == 0, E + '3 Not sent on the card, nothing held')
        i = await fresh(waits=SHORT); await pg.evaluate(out(i)); await pg.evaluate(REAL + "window.pmEnsureRoom = async () => { window.__room++; return {}; }; 0")
        b = await pg.evaluate("pullTo(%s, '%s')" % (item(i, C1), C2) + OK); room = await pg.evaluate("window.__room"); await pg.evaluate("window.pmEnsureRoom = window.__real; 0")
        check(b.startswith('not sent') and room == 0 and len(sent()) == 1, E + '3 to another character: no room is made for a move that cannot go', (b, room, sent()))
        i = await fresh(); await pg.evaluate(out(i)); await pg.evaluate("for (let n = 0; n < 22; n++) settleAt.push(Date.now()); 0"); r0 = ask('itemreads'); b = await pg.evaluate(back(i))
        check(b.startswith('not sent') and 'still shows' in b and ask('itemreads') - r0 == 2 and len(sent()) == 1, E + '3 the limit on reads is reached while it waits: not sent', (b, ask('itemreads') - r0))

        print('4. a real change elsewhere', flush=True)
        i = await fresh(0); await pg.evaluate(out(i)); ask('elsewhere %s %s' % (i, C2)); await asyncio.sleep(0.05); r0 = ask('itemreads'); b = await pg.evaluate(back(i))
        check(b.startswith('not sent') and 'somewhere else' in b and len(sent()) == 1 and ask('itemreads') - r0 == 1, E + '4 moved to a third place in game or another app: stops at once, nothing sent', (b, sent()))
        i = await fresh(0, SHORT); await pg.evaluate(out(i)); ask('elsewhere %s vault' % i); await asyncio.sleep(0.05); b = await pg.evaluate(back(i))
        check(b.startswith('not sent') and len(sent()) == 1, E + '4 moved back to the Vault elsewhere: looks like a late answer, so it waits, then nothing is sent', (b, sent()))

        print('5. the account, the setting, Cancel, time and a closed tab', flush=True)
        async def during(act, label, want, undo='0'):
            i = await fresh(); await pg.evaluate(out(i)); await begin(pg, back(i)); await until(pg, WAITS)
            await pg.evaluate(act); b = await end(pg); r0 = ask('itemreads'); ask('lag 0'); await pg.evaluate(undo); await asyncio.sleep(1.2)
            check(not b.startswith('UNKNOWN') and b != 'sent' and want in b and len(sent()) == 1 and ask('itemreads') == r0, E + '5 ' + label + ': nothing is sent, and nothing more is asked', (b, sent()))
        await during("document.querySelector('#txnFloat [data-txncancel]').click()", 'Cancel', 'Cancelled')
        await during("D2RC_CLOUD.session.consentOn = false; 0", 'in-game changes turned off while it waits', 'hanges are off', "D2RC_CLOUD.session.consentOn = true; 0")
        JUMP, NOW = "(() => { window.__now = window.__now || Date.now; Date.now = () => window.__now.call(Date) + 72e5; })()", "(() => { Date.now = window.__now; })()"
        await during(JUMP, 'the computer sleeps two hours while it waits', 'waited too long', NOW)
        i = await fresh(); await pg.evaluate(out(i)); await pg.evaluate("SETTLE_END.ms = 1500; 0"); b = await pg.evaluate(back(i)); await pg.evaluate("SETTLE_END.ms = 90000; 0")
        check('waited too long' in b and len(sent()) == 1, E + '5 the end comes by the clock, however many reads are left', (b, sent()))
        i = await fresh(); await pg.evaluate(out(i)); await held_up(back(i))
        await pg.evaluate(REAL + "window.pmEnsureRoom = async () => { %s; return {}; }; 0" % JUMP)
        ask('next item code:1623'); b = await pg.evaluate(out(i)); await pg.evaluate("window.pmEnsureRoom = window.__real; 0"); await pg.evaluate(NOW)   # missing once, so it waits first
        check('waited too long' in b and len(sent()) == 2, E + '5 or two hours pass while room is made, after the wait', (b, sent()))
        # the same while Make room looks for something to move aside: nothing else may move for an old click. Then that it does move it otherwise
        i = await fresh(); await pg.evaluate("window.__rules = itemRules; itemRules = async h => { const r = await window.__rules(h); if (+h === %d){ %s; } return r; }; 0" % (OTHER[1], JUMP))
        ask('next write code:1642'); await pg.evaluate("setStatus(''); pmToVault('%s', '%s', %d).then(() => 0)" % (C2, LOST[0], LOST[1])); await pg.evaluate("itemRules = window.__rules; 0"); await pg.evaluate(NOW); got = await answered(1)
        check(sent() == [] and len(got) == 1 and 'waited too long' in await pg.evaluate("document.getElementById('status').textContent"), E + '5 the same for a pull from the Postmaster panel: nothing is moved aside', (got, sent(), await pg.evaluate("document.getElementById('status').textContent")))
        for jump in (JUMP, '0'):
            i = await fresh(); await pg.evaluate("window.__rules = window.__rules || itemRules; itemRules = async h => { const r = await window.__rules(h); if (+h === %d){ %s; } return r; }; 0" % (OTHER[1], jump))
            ask('next write code:1642'); b = await pg.evaluate(out(i, C2)); await pg.evaluate("itemRules = window.__rules; 0"); await pg.evaluate(NOW if jump != '0' else '0'); went = [w['id'] for w in ask('writes')[fresh.w:]]
            if jump == '0': check(b == 'sent' and went == [OTHER[0], i], E + '5 no room: one item is moved aside, then the move is sent', (b, went)); await pg.evaluate("scan({ force: true, manual: true }).then(() => 0)")
            else: check('waited too long' in b and went == [], E + '5 the computer sleeps while something to move aside is looked for: nothing moves at all', (b, went))
        # and in the short wait after Bungie said it is too busy
        i = await fresh(); ask('next write code:36/3'); await begin(pg, out(i)); await answered(1); await asyncio.sleep(0.5); await pg.evaluate(JUMP); b = await end(pg); await pg.evaluate(NOW)
        check('too much time has passed' in b and not b.startswith('UNKNOWN') and sent() == [] and len(answers) == 1 and await pg.evaluate(HOLDS) == 0, E + '5 or after Bungie was too busy: not sent again', (b, sent(), answers))
        # the same while the mark is being saved in the database: for a change that waited, and for one that did not have to
        TAKE = "window.__take = window.__take || markTake; markTake = async (k, r, ...more) => { const had = await window.__take(k, r, ...more); %s; return had; }; 0" % JUMP
        i = await fresh(); await pg.evaluate(out(i)); await begin(pg, back(i)); await until(pg, WAITS); await pg.evaluate(TAKE); ask('lag 0'); b = await end(pg); await pg.evaluate(NOW)
        j = next(ids); c = await pg.evaluate(out(j)); await pg.evaluate("markTake = window.__take; 0"); await pg.evaluate(NOW)
        check('waited too long' in b and 'waited too long' in c and len(sent()) == 1 and await pg.evaluate(HOLDS) == 0 and await pg.evaluate("Promise.all([markGet('%s|i:%s'), markGet('%s|i:%s')]).then(m => m.every(x => !x))" % (ME, i, ME, j)), E + '5 or while the mark is saved: not sent, and nothing stays blocked', (b, c, sent()))
        i = await fresh(); await pg.evaluate(out(i)); await begin(pg, back(i)); await until(pg, WAITS); b = await pg.evaluate("setLock(%s, true)" % item(i, C1) + OK); ask('lag 0'); await end(pg)
        check('still waiting for Bungie' in b and sent() == ['TransferItem'] * 2, E + '5 a lock on the same copy meanwhile is refused with the true reason', (b, sent()))
        await during("localStorage.setItem('auth', JSON.stringify({ token: 'cloud-session', exp: Date.now() + 36e5, bnetId: '200', cloud: 1 })); localStorage.setItem('acctOwner', '200:200001'); 0", 'another account while it waits', 'account')
        await pg.evaluate("localStorage.setItem('auth', JSON.stringify({ token: 'cloud-session', exp: Date.now() + 36e5, bnetId: '100', cloud: 1 })); localStorage.setItem('acctOwner', '%s'); 0" % ME); await two.close(); await pg.close(); pg = await tab()
        c = await tab(); i = await fresh(); await pg.evaluate(out(i)); await begin(c, back(i)); await until(c, WAITS); await c.close(); ask('lag 0'); await asyncio.sleep(1.5)
        late = await pg.evaluate("(() => { const all = JSON.parse(localStorage.getItem('stream')); all.find(e => e.wait === 1).t -= 200000; localStorage.setItem('stream', JSON.stringify(all)); document.getElementById('btnStream').click(); const t = document.getElementById('streamList').textContent; document.getElementById('streamClose').click(); return t; })()")
        check(len(sent()) == 1 and await pg.evaluate(HOLDS) == 0 and 'was closed while this was waiting. Nothing was sent' in late, E + '5 the tab is closed while it waits: nothing sent, nothing held, and the card says so later', (sent(), late[:200]))
        # the same, but Cancel is pressed after its page is gone: the card must not stay at Cancelling for ever
        late = await pg.evaluate("(() => { const all = JSON.parse(localStorage.getItem('stream')); all.find(e => e.wait === 1).stop = 1; localStorage.setItem('stream', JSON.stringify(all)); document.getElementById('btnStream').click(); const c = document.querySelector('#streamList .sev.txn'), r = [c.textContent, !!c.querySelector('[data-txndismiss]')]; document.getElementById('streamClose').click(); return r; })()")
        check('Not sent' in late[0] and 'Cancelling' not in late[0] and late[1], E + '5 cancelled after its page was closed: Not sent, and it can be dismissed', late)
        i = await fresh(); await pg.evaluate(out(i)); await pg.evaluate("window.__ls = ls.set; ls.set = (k, v) => k === 'stream' ? undefined : window.__ls.call(ls, k, v); 0")
        await begin(pg, back(i)); await asyncio.sleep(0.8); ask('lag 0'); b = await end(pg); await pg.evaluate("ls.set = window.__ls; 0")
        check(b == 'sent' and len(sent()) == 2, E + '5 a card that cannot be saved (full storage) is not a Cancel', (b, sent()))
        i = await fresh(); await pg.evaluate("(() => { const m = document.createElement('div'); m.className = 'modal'; m.id = 'tm'; document.body.appendChild(m); })()")
        await pg.evaluate(out(i)); await begin(pg, back(i)); await until(pg, "document.querySelector('#txnFloat [data-txncancel]')")
        await asyncio.sleep(0.15)   # measured before the page has laid itself out, the button is still where it was not drawn (3 of 25 runs)
        hit = await pg.evaluate("(() => { const b = document.querySelector('#txnFloat [data-txncancel]'), r = b.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return at === b && document.querySelectorAll('#txnFloat .sev').length === 1 || [r.x, r.y, at && at.outerHTML.slice(0, 120), innerHeight, document.getElementById('txnFloat').className, [...document.querySelectorAll('#txnFloat, #txnFloat .sev')].map(e => { const q = e.getBoundingClientRect(); return [getComputedStyle(e).position, getComputedStyle(e).bottom, Math.round(q.y), Math.round(q.height), e.textContent.slice(0, 70)]; })]; })()")
        ask('lag 0'); await end(pg); await pg.evaluate("document.getElementById('tm').remove()")
        check(hit is True, E + '5 over an open item panel the waiting change, and only that, is shown with Cancel in reach', hit)

        print('6. Bungie answers something else', flush=True)
        i = await fresh(0); await pg.evaluate(out(i)); ask('next item code:1623'); b = await pg.evaluate(back(i))
        check(b == 'sent' and len(sent()) == 2, E + '6 missing for a moment: asked again, then sent once', (b, sent()))
        i = await fresh(0, SHORT); await pg.evaluate(out(i))
        for _ in range(8): ask('next item code:1623')
        b = await pg.evaluate(back(i)); check('does not show this item' in b and len(sent()) == 1, E + '6 missing all the time: not sent, and it does not claim an old place', (b, sent()))
        i = await fresh(); await pg.evaluate(out(i)); ask('next item network'); b = await pg.evaluate(back(i)); got = await answered(2)
        check(got[-1] == (409, 'item_moved') and len(sent()) == 1, E + "6 the first read fails: straight to the server, whose own check refuses as before", (b, got))
        for how in ('network', 'code:36'):
            i = await fresh(); await pg.evaluate(out(i)); await begin(pg, back(i)); await until(pg, WAITS); r0 = ask('itemreads'); ask('next item ' + how); b = await end(pg)
            check('could not be asked' in b and len(sent()) == 1 and ask('itemreads') - r0 == 1, E + '6 a later read fails (%s): not sent, not asked again' % how, (b, sent(), ask('itemreads') - r0))

        print('7. a run over several items', flush=True)
        w = await ctx.new_page(); await w.goto(app + '/index.html#weapons')
        await until(w, "typeof state === 'object' && !state.scanning && (state.chars || []).length === 2 && state.items.length >= 3 && gameChangesOn('%s') === true" % ME)
        i = await fresh(); j = next(ids); await pg.evaluate(out(i)); await pg.evaluate(out(j))
        RUN = "([a, b, c]) => { state.picked = new Set([a, b]); [a, b].forEach(x => { const k = byId(x); k.charId = c; k.equipped = false; }); window.__p = bulkRun('To vault', async k => { await pullTo(k, null); }); return 0; }"
        # every message is noted: the refresh that follows the two moves of the other tab can replace the last one at any moment
        await w.evaluate("(() => { const s = document.getElementById('status'); window.__said = []; new MutationObserver(() => window.__said.push(s.textContent)).observe(s, { childList: true, characterData: true, subtree: true }); })()")
        await w.evaluate(RUN, [i, j, C1]); await until(w, "document.querySelector('#txnFloat [data-txncancel]')"); await w.evaluate("document.querySelector('#txnFloat [data-txncancel]').click()"); await w.evaluate("window.__p.then(() => 0)")
        st = await w.evaluate("window.__said.join(' | ')")
        check('Cancelled' in st and len(sent()) == 2 and len(answers) == 2, E + '7 Cancel ends the run: nothing sent, the second item not tried', (st, sent()))
        await w.evaluate("SETTLE_S.splice(0, SETTLE_S.length, ...%s); 0" % SHORT); await w.evaluate(RUN, [i, j, C1]); await w.evaluate("window.__p.then(() => 0)"); got = await answered(3)
        check(len(sent()) == 2 and got[2:] == [(409, 'item_moved')], E + "7 a run waits in vain once, not for every item: the next goes straight to the server's check", (got, sent())); await w.close()

        print('8. what it costs', flush=True)
        i = await fresh(); await pg.evaluate(out(i))
        check(ask('itemreads') - fresh.r == 1, E + "8 a copy this app has not just moved: no added read (only the server's own)", ask('itemreads') - fresh.r)
        i = await fresh(0); await pg.evaluate(out(i)); r0 = ask('itemreads'); await pg.evaluate(back(i))
        check(ask('itemreads') - r0 == 2, E + '8 Bungie is up to date: one added read', ask('itemreads') - r0)
        i = await fresh(); await pg.evaluate(out(i)); e, before = await held_up("equipItem(%s, '%s')" % (item(i, C1), C1) + OK)
        check(e == 'sent' and before == 1 and sent() == ['TransferItem', 'EquipItem'], E + '8 an equip right after a move waits the same way', (e, sent()))
        i = await fresh(); await pg.evaluate("for (let n = 0; n < 24; n++) settleAt.push(Date.now()); 0"); await pg.evaluate(out(i)); r0 = ask('itemreads'); b = await pg.evaluate(back(i)); got = await answered(2)
        check(ask('itemreads') - r0 == 1 and got[-1] == (409, 'item_moved') and len(sent()) == 1, E + "8 past 24 reads in 3 minutes no more waiting: straight to the server's check, as before", (ask('itemreads') - r0, b))
        c = await pg.evaluate("(() => { opsFlush(); const t = localStorage.getItem('opsTelemetry') || '{}', c = {}; for (const d of Object.values(JSON.parse(t).lat || {})) for (const [k, v] of Object.entries(d.c || {})) c[k] = (c[k] || 0) + v; return { c, t }; })()")
        check(all(c['c'].get('settle.' + k, 0) > 0 for k in ('current', 'waited')) and '10090' not in c['t'], E + '8 the waits are counted as numbers under fixed names, no item named', {k: v for k, v in c['c'].items() if 'settle' in k})
    await br.close()

async def main():
    async with async_playwright() as pw:
        for engine in ('chromium', 'webkit'):
            srv = subprocess.Popen(['node', os.path.join(HERE, 'cloud', 'server.mjs'), '--site', '--writes-enabled'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=REPO)
            def ask(cmd): srv.stdin.write(cmd + '\n'); srv.stdin.flush(); return json.loads(srv.stdout.readline())
            try:
                line = srv.stdout.readline()
                if not line.startswith('{'): check(False, 'the local worker did not start (npm ci in worker/app?)', line); return
                info = json.loads(line)
                ask('items ' + json.dumps(dict({i: {'itemHash': h} for i, h in ID.items()}, **{OTHER[0]: {'itemHash': OTHER[1], 'characterId': C2}, LOST[0]: {'itemHash': LOST[1], 'characterId': C2}}))); ask('profile ' + json.dumps(profile())); ask('definitions ' + json.dumps(DEFS))
                ask('manifest ' + json.dumps({"version": "v-test", "jsonWorldComponentContentPaths": {"en": {"DestinyInventoryItemLiteDefinition": "/common/lite.json"}}}))
                await work(pw, engine, info['origin'], ask)
            finally:
                try: srv.stdin.close(); srv.wait(timeout=20)
                except Exception: srv.kill()
asyncio.run(main())
print('errors', errs)
