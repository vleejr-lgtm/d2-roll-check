// Apply god perks (PR 3) unit tests. Run: node tests/apply_tests.js  (tests/e2e_apply.py runs it in CI)
// applyplan.js with mocked Bungie answers: plan building, eligibility, account and copy checks, the serialized
// executor with read back, partial failure, stale state, restore, and the targets from the real roll engine.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const A = require(path.join(root, 'applyplan.js'));
let pass = 0, fail = 0;
const ok = (cond, msg, extra) => { if (cond){ pass++; console.log('  ok  ', msg); } else { fail++; console.log('  FAIL', msg, extra !== undefined ? JSON.stringify(extra) : ''); } };

// ---- fixture: one hand cannon copy, perk sockets 1 barrel, 2 magazine, 3 trait 1, 4 trait 2; 5 masterwork, 6 mod ----
const DEF = {
  900: ['Frame', 'Intrinsic', 'intrinsics'],
  1: ['Arrowhead Brake', 'Barrel', 'barrels'], 2: ['Corkscrew Rifling', 'Barrel', 'barrels'],
  3: ['Accurized Rounds', 'Magazine', 'magazines'], 4: ['Tactical Mag', 'Magazine', 'magazines'],
  10: ['Outlaw', 'Trait', 'frames'], 11: ['Rapid Hit', 'Trait', 'frames'], 30: ['Enhanced Outlaw', 'Enhanced Trait', 'frames'],
  20: ['Kill Clip', 'Trait', 'frames'], 21: ['Rampage', 'Trait', 'frames'], 22: ['Eye of the Storm', 'Trait', 'frames'],
  50: ['Tier 5: Handling', 'Masterwork', 'v400.plugs.weapons.masterworks.stat.handling'], 51: ['Tier 5: Range', 'Masterwork', 'v400.plugs.weapons.masterworks.stat.range'],
  60: ['Backup Mag', 'Weapon Mod', 'v400.weapon.mod_magazine'], 61: ['Counterbalance', 'Weapon Mod', 'v400.weapon.mod_guns'],
  70: ['Paid Perk', 'Trait', 'frames'], 71: ['Enhanced Kill Clip', 'Enhanced Trait', 'crafting.plugs.weapons.mods.enhancers']
};
const defs = {};
for (const h in DEF) defs[h] = { hash: +h, displayProperties: { name: DEF[h][0] }, itemTypeDisplayName: DEF[h][1], plug: { plugCategoryIdentifier: DEF[h][2] } };
defs[70].plug.insertionMaterialRequirementHash = 12345;   // costs materials
const OPTS = { defs, perkSockets: [1, 2, 3, 4], labels: { 1: 'Barrel', 2: 'Magazine', 3: 'Perk 1', 4: 'Perk 2' } };
const N = A.norm;
const plugs = (...hs) => hs.map(h => (typeof h === 'object' ? h : { plugItemHash: h }));
// Bungie's single item answer (components 300, 305, 307, 310)
function resp(o){
  o = o || {};
  const cur = o.cur || [900, 1, 3, 11, 21, 50, 60];
  const r = {
    characterId: o.charId === undefined ? 'c1' : o.charId,
    item: { data: { itemHash: o.hash || 4000, itemInstanceId: o.id || 'i1', location: o.location || 1, bucketHash: o.bucket || 1498876634 } },
    sockets: { data: { sockets: cur.map((h, i) => ({ plugHash: h, isEnabled: !(o.disabled || []).includes(i), isVisible: true })) } },
    reusablePlugs: { data: { plugs: o.reusable || { 1: plugs(1, 2), 2: plugs(3, 4), 3: plugs(10, 11, 30), 4: plugs(20, 21) } } }
  };
  if (o.noSockets) delete r.sockets;
  return r;
}
const live = o => A.liveFrom(resp(o), 'i1');
const W = (...names) => names.map(n => ({ key: N(n), role: 'trait', name: n }));
const step = (plan, i) => plan.steps.find(s => s.socketIndex === i);

console.log('1. Bungie data');
const L = live();
ok(L.id === 'i1' && L.hash === 4000 && L.charId === 'c1' && L.location === 1, 'item, instance and character read', L);
ok(L.sockets.length === 7 && L.sockets[3].h === 11 && L.reusable[3].length === 3 && L.reusable[3][0].canInsert, 'sockets and reusable plugs read');
const Lv = live({ charId: null, location: 2 });
ok(Lv.charId === '' && Lv.location === 2, 'vault copy: no character');
const scan = A.fromScan({ id: 'i1', hash: 4000, charId: 'c1', cur: { 0: 900, 1: 1, 3: 11, 4: 21 }, rp: { 3: plugs(10, 11) } });
ok(scan.src === 'scan' && scan.sockets[3].h === 11 && scan.sockets[2].h === 0 && scan.reusable[3].length === 2, 'scan data gives the same shape (preview only)');

console.log('2. plans: supported exact instance, already optimal, alternate perk');
const p1 = A.build(L, W('Outlaw', 'Kill Clip'), OPTS);
ok(p1.apply === 2 && step(p1, 3).status === 'apply' && step(p1, 4).status === 'apply', 'two free perk changes planned', p1.steps.map(s => s.status));
ok(step(p1, 3).to.h === 30, 'enhanced version preferred when it is free to select', step(p1, 3).to);
ok(step(p1, 3).from.name === 'Rapid Hit' && step(p1, 4).to.name === 'Kill Clip' && step(p1, 3).column === 'Perk 1', 'before and after names and column');
ok(!p1.optimal && p1.manual === 0 && p1.charId === 'c1', 'not optimal, nothing manual');
const p2 = A.build(live({ cur: [900, 1, 3, 30, 20, 50, 60] }), W('Outlaw', 'Kill Clip'), OPTS);
ok(p2.optimal && p2.apply === 0 && p2.steps.every(s => s.status === 'unchanged'), 'already optimal: nothing to apply', p2.steps.map(s => s.status));
const p3 = A.build(L, W('Outlaw', 'Rampage'), OPTS);
ok(p3.apply === 1 && step(p3, 4).status === 'unchanged' && step(p3, 3).status === 'apply', 'alternate roll: only the differing perk changes');
const p4 = A.build(L, [{ key: N('Corkscrew Rifling'), role: 'b', name: 'Corkscrew Rifling', optional: true }].concat(W('Outlaw')), OPTS);
ok(step(p4, 1).status === 'apply' && step(p4, 1).to.h === 2, 'barrel from the recommendation is part of the plan');
ok(A.build(L, W('Outlaw', 'Kill Clip'), OPTS).sig === p1.sig, 'same copy and plan: same signature');
ok(A.build(live({ cur: [900, 1, 3, 10, 21, 50, 60] }), W('Outlaw', 'Kill Clip'), OPTS).sig !== p1.sig, 'a perk changed in game: different signature');
ok(A.build(live({ charId: 'c2' }), W('Outlaw', 'Kill Clip'), OPTS).sig !== p1.sig, 'moved to another character: different signature');

console.log('3. unavailable, paid, non perk, irreversible: never sent');
const un = A.build(live({ reusable: { 3: plugs(10, 11, 30), 4: plugs({ plugItemHash: 20, canInsert: false }, 21) } }), W('Outlaw', 'Kill Clip'), OPTS);
ok(step(un, 4).status === 'blocked' && step(un, 4).code === 'cannotinsert' && un.apply === 1 && un.manual === 1, 'canInsert false: manual, the other perk still planned', step(un, 4));
const dis = A.build(live({ reusable: { 3: plugs(10, 11), 4: plugs({ plugItemHash: 20, enabled: false }, 21) } }), W('Kill Clip'), OPTS);
ok(step(dis, 4).status === 'blocked' && step(dis, 4).code === 'notenabled', 'enabled false: manual');
const paid = A.build(live({ reusable: { 3: plugs(10, 11), 4: plugs(70, 21) } }), [{ key: N('Paid Perk'), name: 'Paid Perk' }], OPTS);
ok(step(paid, 4).status === 'blocked' && step(paid, 4).code === 'paid' && paid.apply === 0, 'a plug that costs materials is refused', step(paid, 4));
const enhPaid = A.build(live({ reusable: { 3: plugs(10, 11), 4: plugs(20, 21, 71) } }), W('Kill Clip'), OPTS);
ok(step(enhPaid, 4).to.h === 20, 'enhancement (crafting) plug never picked; the free normal perk is', step(enhPaid, 4).to);
const mw = A.build(live({ reusable: { 5: plugs(50, 51) } }), [{ key: N('Tier 5: Range'), socketIndex: 5, name: 'Tier 5: Range' }], OPTS);
ok(step(mw, 5).status === 'blocked' && step(mw, 5).code === 'notperksocket', 'masterwork socket: not a perk column, refused');
const mod = A.build(live({ reusable: { 2: plugs(3, 4, 61) } }), [{ key: N('Counterbalance'), socketIndex: 2, name: 'Counterbalance' }], OPTS);
ok(step(mod, 2).status === 'blocked' && step(mod, 2).code === 'notperk', 'a mod offered in a perk socket: refused');
const irr = A.build(live({ reusable: { 3: plugs(10, 30), 4: plugs(20, 21) } }), W('Outlaw'), OPTS);
ok(step(irr, 3).status === 'blocked' && step(irr, 3).code === 'irreversible', 'current perk not selectable again: might not be reversible, refused', step(irr, 3));
const ds = A.build(live({ disabled: [4] }), W('Kill Clip'), OPTS);
ok(step(ds, 4).status === 'blocked' && step(ds, 4).code === 'disabled', 'disabled socket: refused');
const miss = A.build(L, W('Eye of the Storm'), OPTS);
ok(miss.steps[0].status === 'missing' && miss.apply === 0 && miss.manual === 1, 'perk this copy does not have: listed, never sent');
const nodef = A.build(live({ reusable: { 3: plugs(10, 11, 999) } }), [{ key: '', plugHash: 999, socketIndex: 3 }], OPTS);
ok(nodef.apply === 0, 'unknown plug definition: never sent');
ok(A.plugCheck(defs[10]).ok && !A.plugCheck(defs[70]).ok && !A.plugCheck(defs[50]).ok && !A.plugCheck(null).ok, 'plugCheck: perk yes; paid, masterwork, missing no');

console.log('4. two perks, one socket; explicit picks');
const both = A.build(live({ reusable: { 3: plugs(10, 11, 20), 4: plugs(20, 21) } }), W('Outlaw', 'Kill Clip'), OPTS);
ok(step(both, 3).to.name === 'Outlaw' && step(both, 4).to.name === 'Kill Clip', 'a perk offered in two columns goes where the other one does not fit');
const pick = A.build(L, [{ socketIndex: 3, plugHash: 10, key: N('Outlaw'), role: 'pick', name: 'Outlaw' }], OPTS);
ok(step(pick, 3).to.h === 10, 'explicit pick keeps the exact plug chosen');

console.log('5. account and copy checks');
const exp = { id: 'i1', hash: 4000, signedIn: true, accountOk: true, tokenLeft: 30 * 60e3 };
ok(A.checkContext(L, exp).ok, 'own copy on a character: ok');
ok(A.checkContext(L, Object.assign({}, exp, { signedIn: false })).code === 'signin', 'signed out: refused');
ok(A.checkContext(L, Object.assign({}, exp, { accountOk: false })).code === 'account', 'other account: refused');
ok(A.checkContext(L, Object.assign({}, exp, { tokenLeft: 60e3 })).code === 'token', 'sign-in about to expire: refused');
ok(A.checkContext(live({ id: 'i2' }), exp).code === 'mismatch', 'different instance: refused');
ok(A.checkContext(live({ hash: 4001 }), exp).code === 'mismatch', 'different weapon hash: refused');
ok(A.checkContext(Lv, exp).code === 'vault', 'vault copy: refused with Pull first');
ok(A.checkContext(live({ bucket: A.PM_BUCKET }), exp).code === 'postmaster', 'postmaster copy: refused');
ok(A.checkContext(live({ noSockets: true }), exp).code === 'nodata', 'no socket data: refused');
ok(A.checkContext(L, Object.assign({}, exp, { enabled: false })).code === 'off', 'opt-in setting off: refused before anything else');
ok(A.checkContext(L, Object.assign({}, exp, { enabled: true })).ok, 'opt-in setting on: allowed');

console.log('6. execute (mocked Bungie)');
// a fake Bungie: holds the copy's plugs, records every call
function fake(o){
  o = o || {};
  const st = { cur: (o.cur || [900, 1, 3, 11, 21, 50, 60]).slice(), calls: [], reads: 0, inflight: 0, maxInflight: 0, n: 0, ok: true, charId: 'c1', id: 'i1' };
  const io = {
    read: async () => { st.reads++; if (o.readFail && st.reads >= o.readFail) throw new Error('Could not download Bungie API'); return live({ cur: st.cur, reusable: o.reusable, charId: st.charId, id: st.id }); },
    insert: async (s, plan) => {
      st.n++; st.inflight++; st.maxInflight = Math.max(st.maxInflight, st.inflight);
      st.calls.push({ socketIndex: s.socketIndex, plugItemHash: s.to.h, characterId: plan.charId });
      await new Promise(r => setTimeout(r, 5)); st.inflight--;
      if (o.failAt === st.n) throw new Error(o.failMsg || 'DestinySocketActionNotAllowed');
      if (o.ignore) return 0;                                    // HTTP success, nothing changed
      if (o.wrongAt === st.n){ st.cur[s.socketIndex] = 22; return 0; }
      if (o.landThenFail === st.n){ st.cur[s.socketIndex] = s.to.h; throw new Error('Request timed out'); }
      st.cur[s.socketIndex] = s.to.h;
      if (o.sideEffect === st.n) st.cur[1] = 2;                   // something else changed too
      if (o.switchAccount === st.n) st.ok = false;               // signed in as someone else meanwhile
      if (o.answer){   // Bungie's answer carries the item
        const a = resp({ cur: st.cur.slice(), id: o.answerId || st.id, hash: o.answerHash });
        if (o.answerShape === 'noitem') delete a.item;                                  // sockets but no item identity
        if (o.answerShape === 'short') a.sockets.data.sockets = a.sockets.data.sockets.slice(0, 5);   // part of the socket list
        if (o.answerShape === 'nosockets') delete a.sockets;
        return { item: a };
      }
      return 0;
    },
    context: lv => A.checkContext(lv, Object.assign({}, exp, { accountOk: st.ok })),
    sleep: async () => {}, gap: 0, waits: [0, 1, 1]
  };
  return { st, io };
}
const confirm = (want, cur, reusable) => { const lv = live({ cur, reusable }); return { plan: A.build(lv, want, OPTS), want, opts: OPTS }; };
(async () => {
  let f = fake(), c = confirm(W('Outlaw', 'Kill Clip'));
  let r = await A.execute(c, f.io);
  ok(r.code === 'done' && r.applied.length === 2 && f.st.n === 2, 'supported copy: both changes applied and read back', r.code);
  ok(f.st.calls[0].characterId === 'c1' && f.st.calls[0].socketIndex === 3 && f.st.calls[0].plugItemHash === 30, 'exact socket, plug and character sent', f.st.calls[0]);
  ok(f.st.reads >= 3 && f.st.maxInflight === 1, 'a fresh read before writing and after each change, one write at a time', [f.st.reads, f.st.maxInflight]);
  ok(r.before[3] === 11 && r.after[3] === 30 && r.after[4] === 20, 'before and after from Bungie reads');

  f = fake({ cur: [900, 1, 3, 30, 20, 50, 60] }); c = confirm(W('Outlaw', 'Kill Clip'), [900, 1, 3, 30, 20, 50, 60]);
  r = await A.execute(c, f.io);
  ok(r.code === 'optimal' && f.st.n === 0, 'already optimal: no write call', r.code);

  // stale: the copy changed in game after the player confirmed
  f = fake({ cur: [900, 1, 3, 10, 21, 50, 60] }); c = confirm(W('Outlaw', 'Kill Clip'));
  r = await A.execute(c, f.io);
  ok(r.code === 'stale' && f.st.n === 0 && r.plan && r.plan.apply === 1, 'stale state: refused, nothing sent, the new plan (only Kill Clip left) returned', r.code);

  // cross account: another account signed in between confirm and apply
  f = fake(); f.st.ok = false; c = confirm(W('Outlaw', 'Kill Clip'));
  r = await A.execute(c, f.io);
  ok(r.code === 'account' && f.st.n === 0, 'other account: refused before any write');
  f = fake(); f.st.id = 'i2'; r = await A.execute(confirm(W('Outlaw')), f.io);
  ok(r.code === 'mismatch' && f.st.n === 0, 'Bungie answers for another instance: refused');

  // setting turned off: refused before any write, and turned off mid sequence: the rest is not sent
  f = fake(); f.io.context = lv => A.checkContext(lv, Object.assign({}, exp, { enabled: false }));
  r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'off' && f.st.n === 0, 'Apply god perks off: no perk change request', r.code);
  f = fake(); let on = true; const ins0 = f.io.insert; f.io.insert = async (s, p) => { const x = await ins0(s, p); on = false; return x; };
  f.io.context = lv => A.checkContext(lv, Object.assign({}, exp, { enabled: on }));
  r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'off' && f.st.n === 1 && r.applied.length === 1 && r.notTried.length === 1, 'turned off mid sequence: the rest is not sent', r.code);
  // duplicate clicks: the second run is refused while the first is going
  f = fake(); c = confirm(W('Outlaw', 'Kill Clip'));
  const [x1, x2] = await Promise.all([A.execute(c, f.io), A.execute(c, f.io)]);
  ok(x1.code === 'done' && x2.code === 'busy' && f.st.n === 2, 'duplicate click: one run, two calls', [x1.code, x2.code, f.st.n]);
  ok(!A.busy(), 'lock released afterwards');

  // network error on the first write: nothing applied, the rest not tried
  f = fake({ failAt: 1, failMsg: 'Could not download Bungie API' }); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'unverified' && r.unverified.length === 1 && r.unverified[0].code === 'network' && r.notTried.length === 1 && r.applied.length === 0 && f.st.n === 1, 'network error: re-read, still the old perk: Unconfirmed, stop, the rest not tried', r.code);
  f = fake({ failAt: 1, failMsg: 'Bungie request timed out after 15 s' }); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'unverified' && r.unverified[0].code === 'timeout' && f.st.reads >= 2 && f.st.n === 1, 'timeout: the copy is read again before anything else, Unconfirmed, nothing more sent', [r.code, f.st.reads]);
  ok(A.classify(new Error('signal is aborted without reason')).code === 'timeout', 'an aborted request counts as a timeout');
  { const e = new Error('In-game changes are off for this account. Nothing was sent.'); e.readonly = true; const c = A.classify(e);
    ok(c.code === 'blocked' && c.why === e.message && !/Bungie refused/.test(c.why), 'a change the app itself blocked is reported as blocked, never as Bungie refusing it'); }
  ok(A.classify(new Error('Access not permitted')).why.startsWith('Bungie refused the change'), 'a real Bungie refusal keeps its wording');
  { const e = new Error('Bungie API returned HTTP 502. Check that your API key Origin Header matches https://x'); e.ambiguous = true; const c = A.classify(e);
    ok(c.code === 'network' && !/refused/.test(c.why), 'an unreadable answer is an unknown outcome, not a refusal', c.why); }
  f = fake({ failAt: 1, failMsg: 'Throttled: too many requests' }); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'rate' && /limiting/.test(r.why), 'rate limit: stop with a wait and retry note', r.why);
  f = fake({ failAt: 1, failMsg: 'Character must be in orbit or a social space' }); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'context' && /orbit/.test(r.why), 'not in orbit: explained', r.why);

  // Bungie's answer to the change carries this copy's sockets: that is the read back, no extra read
  f = fake({ answer: true }); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'done' && f.st.reads === 1 && r.applied.every(s => s.verified === 'answer'), 'answer shows the perks: verified from Bungie\'s answer, one read in total', [r.code, f.st.reads]);
  f = fake({ answer: true, answerId: 'other' }); r = await A.execute(confirm(W('Outlaw')), f.io);
  ok(r.code === 'done' && f.st.reads === 2 && r.applied[0].verified === 'read', 'answer for another instance is ignored: the copy is read back');
  for (const [shape, extra, what] of [['noitem', {}, 'sockets without the item\'s own instance id and hash'], ['', { answerHash: 4001 }, 'another weapon hash'],
    ['short', {}, 'only part of the socket list'], ['nosockets', {}, 'no socket data']]){
    f = fake(Object.assign({ answer: true, answerShape: shape }, extra)); r = await A.execute(confirm(W('Outlaw')), f.io);
    ok(r.code === 'done' && f.st.reads === 2 && r.applied[0].verified === 'read', 'answer with ' + what + ': not accepted, a separate read back confirms it', [r.code, f.st.reads, r.applied[0] && r.applied[0].verified]);
  }
  f = fake({ answer: true, ignore: true }); r = await A.execute(confirm(W('Outlaw')), f.io);
  ok(r.code === 'unverified', 'answer without the change (HTTP success alone): read back, Unconfirmed');
  // stages for the page: validating, applying, verifying, done (in that order)
  const seen = []; f = fake({ answer: true }); f.io.stage = s => seen.push(s); await A.execute(confirm(W('Outlaw')), f.io);
  ok(seen.join(',') === 'validating,applying,verifying,done', 'progress stages reported', seen);
  // one explicit perk click: the state the player saw, one socket, nothing else
  f = fake({ answer: true }); const pre = live();
  r = await A.execute({ single: true, pre, want: [{ socketIndex: 3, plugHash: 10, key: N('Outlaw'), role: 'pick', name: 'Outlaw' }], opts: OPTS }, f.io);
  ok(r.code === 'done' && f.st.reads === 0 && f.st.n === 1 && f.st.calls[0].plugItemHash === 10, 'single click: no extra read before, one change, confirmed by the answer', [r.code, f.st.reads, f.st.n]);
  f = fake(); r = await A.execute({ single: true, pre: live({ cur: [900, 1, 3, 10, 21, 50, 60] }), want: [{ socketIndex: 3, plugHash: 10, key: N('Outlaw'), name: 'Outlaw' }], opts: OPTS }, f.io);
  ok(r.code === 'optimal' && f.st.n === 0, 'single click on the perk already selected: nothing sent');
  f = fake(); r = await A.execute({ single: true, pre: live({ reusable: { 3: plugs(10, 11), 4: plugs(70, 21) } }), want: [{ socketIndex: 4, plugHash: 70, key: N('Paid Perk'), name: 'Paid Perk' }], opts: OPTS }, f.io);
  ok(r.code === 'manual' && f.st.n === 0 && /materials/.test(r.why), 'single click on a paid plug: refused, nothing sent', r.why);
  f = fake(); f.st.ok = false; r = await A.execute({ single: true, pre: live(), want: [{ socketIndex: 3, plugHash: 10, key: N('Outlaw') }], opts: OPTS }, f.io);
  ok(r.code === 'account' && f.st.n === 0, 'single click after an account switch: refused');
  // one lock per weapon: another copy can change at the same time, the same copy cannot
  const fa = fake({ answer: true }), fb = fake({ answer: true }); fb.st.id = 'i9';
  const cb = { plan: A.build(live({ id: 'i9' }), W('Outlaw'), OPTS), want: W('Outlaw'), opts: OPTS };
  fb.io.context = lv => A.checkContext(lv, Object.assign({}, exp, { id: 'i9' }));
  const [ra, rb] = await Promise.all([A.execute(confirm(W('Outlaw')), fa.io), A.execute(cb, fb.io)]);
  ok(ra.code === 'done' && rb.code === 'done', 'two different copies: both run', [ra.code, rb.code]);
  ok(r.t && typeof r.t.bungie === 'number' && typeof r.t.app === 'number', 'timings split into Bungie and app time');

  // partial failure: the first change worked, the second failed
  f = fake({ failAt: 2 }); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'partial' && r.applied.length === 1 && r.failed.length === 1 && r.after[3] === 30 && r.after[4] === 21, 'partial failure: one applied, one failed, state from the read back', [r.code, r.after]);

  // read back mismatch: Bungie said OK but nothing changed
  f = fake({ ignore: true }); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'unverified' && r.unverified.length === 1 && r.applied.length === 0 && r.notTried.length === 1 && f.st.n === 1, 'HTTP success alone is not success: not verified, stop', r.code);
  f = fake({ wrongAt: 1 }); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'mismatch' && r.failed.length === 1 && f.st.n === 1, 'unexpected plug read back: failed, stop', r.code);
  f = fake({ landThenFail: 1 }); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.applied.length === 2 && /reported an error/.test(r.applied[0].why), 'error answer but the read back shows the perk: counted from the read back', r.applied.map(s => s.why));
  f = fake({ readFail: 2 }); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'unverified' && r.unverified.length === 1 && f.st.n === 1, 'read back fails: not verified, stop');
  f = fake({ sideEffect: 1 }); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'unexpected' && r.applied.length === 1 && r.notTried.length === 1, 'another socket changed: stop', r.code);
  f = fake({ switchAccount: 1 }); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  ok(r.code === 'account' && r.applied.length === 1 && r.notTried.length === 1 && f.st.n === 1, 'account changed mid sequence: the rest is not sent', r.code);

  // restore what was applied, only on its own confirmed run
  f = fake(); r = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  const rw = A.restoreWant(r);
  ok(rw.length === 2 && rw[0].plugHash === 11 && rw[1].plugHash === 21, 'restore = the perks the copy had before', rw);
  const now = await f.io.read();
  const rp = A.build(now, rw, OPTS);
  ok(rp.apply === 2, 'restore plan: both still free to select');
  const r2 = await A.execute({ plan: rp, want: rw, opts: OPTS }, f.io);
  ok(r2.code === 'done' && f.st.cur[3] === 11 && f.st.cur[4] === 21, 'restored and read back');

  console.log('7. targets from the roll engine');
  const ctx = { window: {}, localStorage: { getItem: () => null }, console, addEventListener: () => {}, sessionStorage: { getItem: () => null, setItem: () => {} } };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'rating.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'rollengine.js'), 'utf8'), ctx);
  const idx = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  vm.runInContext(idx.slice(idx.indexOf('const WILDCARD'), idx.indexOf('/* ===================== APP')) + '\nthis.parseWishlist = parseWishlist;', ctx);
  const E = ctx.RollEngine;
  const TD = { 1: ['Arrowhead Brake', 'Barrel'], 2: ['Corkscrew Rifling', 'Barrel'], 3: ['Accurized Rounds', 'Magazine'], 4: ['Tactical Mag', 'Magazine'], 10: ['Outlaw', 'Trait'], 11: ['Rapid Hit', 'Trait'], 20: ['Kill Clip', 'Trait'], 21: ['Rampage', 'Trait'], 22: ['Opening Shot', 'Trait'], 23: ['Eye of the Storm', 'Trait'], 4000: ['Test Hand Cannon', 'Hand Cannon'] };
  const nameOf = h => (TD[h] || [])[0] || '', typeOf = h => (TD[h] || [])[1] || '';
  const cart = (bs, ms, t1, t2, notes) => '//notes:' + notes + '\n' + bs.flatMap(b => ms.map(m => 'dimwishlist:item=4000&perks=' + [b, m, t1, t2].join(','))).join('\n') + '\n\n';
  const wl = ctx.parseWishlist('title:A\n' + cart([2], [3], 10, 20, 'pandapaxxy (PvE): Outlaw + Kill Clip |tags:pve') + 'title:B\n' + cart([2], [3], 10, 20, 'yeezygt (PvE): same |tags:pve') +
    'title:C\n' + cart([1], [3], 11, 21, 'aegis (PvE): Rapid Hit + Rampage backup |tags:pve') + cart([1], [3], 22, 23, 'maggie (PvP): duel pick |tags:pvp'), null, 0, '', 'Community');
  wl.sources = ['Community'];
  const have = new Set(['Arrowhead Brake', 'Corkscrew Rifling', 'Accurized Rounds', 'Tactical Mag', 'Outlaw', 'Rapid Hit', 'Kill Clip', 'Rampage'].map(N));
  const it = { hash: 4000, name: 'Test Hand Cannon', type: 'Hand Cannon', tier: 5, have, sel: new Set(['Arrowhead Brake', 'Accurized Rounds', 'Rapid Hit', 'Rampage'].map(N)), copies: 1 };
  const T = A.targets(it, { wl, nameOf, typeOf, siblings: () => [] }, E);
  const pve = T.find(t => t.id === 'pve');
  ok(pve && pve.rolls[0].traits.join('+') === 'Outlaw+Kill Clip' && pve.rolls[0].curators === 2, 'PvE best selectable roll: Outlaw + Kill Clip, 2 curators', pve && pve.rolls[0]);
  ok(pve && pve.rolls.length >= 2 && pve.rolls[1].traits.join('+') === 'Rapid Hit+Rampage', 'alternative selectable roll listed', pve && pve.rolls.map(r => r.traits));
  ok(pve && ['high', 'medium', 'low'].includes(pve.conf), 'confidence carried', pve && pve.conf);
  ok(pve && pve.rolls[0].want.some(w => w.role === 'b' && w.key === N('Corkscrew Rifling') && w.optional), 'recommended barrel this copy has is an optional part of the plan');
  ok(!T.some(t => t.mode === 'pvp'), 'PvP pick this copy cannot select (no Opening Shot) is not offered', T.map(t => t.id));
  const tp = A.build(live({ cur: [900, 1, 3, 11, 21, 50, 60] }), pve.rolls[0].want, OPTS);
  ok(tp.apply === 3 && step(tp, 3).to.name === 'Enhanced Outlaw' && step(tp, 1).to.name === 'Corkscrew Rifling', 'targets turn into a plan for the exact sockets', tp.steps.map(s => s.status + ':' + s.to.name));
  ok(A.targets(Object.assign({}, it, { tier: 6 }), { wl, nameOf, typeOf }, E).length === 0, 'exotic: no targets');

  console.log('8. panel text');
  const html = A.panelHtml({ targets: T, act: 'pve', roll: 0, phase: 'review', plan: tp, weapon: 'Test <Hand> Cannon', where: 'Warlock', signedIn: true });
  ok(/Confirm/.test(html) && html.includes('Test &lt;Hand&gt; Cannon') && !html.includes('<Hand>'), 'confirmation names the exact weapon, escaped');
  ok(html.includes('id="apGo"') && /Apply 3 perk changes/.test(html) && html.includes('id="apCancel"'), 'Apply and Cancel in review');
  ok(/orbit, a social space, or offline/.test(html) && /nothing crafted, enhanced, bought, unlocked, moved or equipped/.test(html), 'requirements listed');
  const opt = A.panelHtml({ targets: T, act: 'pve', phase: 'pick', plan: p2, weapon: 'X', signedIn: true });
  ok(/Already selected on this copy/.test(opt) && !opt.includes('id="apReview"') && !opt.includes('id="apGo"'), 'already optimal: no Review or Apply button');
  const so = A.panelHtml({ targets: T, act: 'pve', phase: 'pick', plan: p1, weapon: 'X', signedIn: false });
  ok(/id="apReview" data-ap="review" disabled/.test(so), 'signed out: Review disabled');
  const rp2 = A.panelHtml({ targets: T, act: 'pve', phase: 'report', rep: r, weapon: 'X', signedIn: true, canRestore: true });
  ok(/2 applied/.test(rp2) && rp2.includes('id="apRestore"') && rp2.includes('id="apDone"'), 'report: counts, restore offered');
  f = fake({ failAt: 2 }); const rpf = await A.execute(confirm(W('Outlaw', 'Kill Clip')), f.io);
  const rph = A.panelHtml({ targets: T, act: 'pve', phase: 'report', rep: rpf, weapon: 'Gun', signedIn: true, canRetry: true });
  ok(/1 applied/.test(rph) && /1 failed/.test(rph) && /In game: open Gun, select Kill Clip in the Perk 2 column/.test(rph) && rph.includes('id="apRetry"'), 'partial failure: manual fallback and retry');

  console.log('9. static: only the free socket call');
  const src = fs.readFileSync(path.join(root, 'applyplan.js'), 'utf8');
  ok(!/fetch\(|XMLHttpRequest|TransferItem|EquipItem|SetLockState|PullFromPostmaster|InsertSocketPlug\//.test(src), 'applyplan.js makes no request of its own and names no other action');
  const pp = fs.readFileSync(path.join(root, 'perkpanel.js'), 'utf8');
  ok((pp.match(/\/Actions\//g) || []).length === 1 && pp.includes('InsertSocketPlugFree') && !/TransferItem|EquipItem|SetLockState|pullTo|transfer\(|setLock/.test(pp), 'shared panel (perkpanel.js): InsertSocketPlugFree only, no move, equip or lock');
  ok(/insert: \(step, plan\) => !on\(\)/.test(pp) && /enabled: on\(\)/.test(pp), 'shared panel: the opt-in setting is checked by the write call and the account check');
  const blk = idx.slice(idx.indexOf('/* ---- Apply god perks for this weapon'), idx.indexOf('// ---- tag tick boxes'));
  ok(blk.length > 500 && !/\/Actions\/|TransferItem|EquipItem|SetLockState|pullTo|transfer\(|setLock/.test(blk) && blk.includes('PerkPanel.mount'), 'My Weapons mounts the shared panel and writes nothing itself');
  // every weapon perk change in the roll card goes through the shared checked path; only the mod list writes on its own
  const sj = fs.readFileSync(path.join(root, 'stream.js'), 'utf8');
  const swapH = sj.slice(sj.indexOf("const b = e.target.closest('[data-swap]')"), sj.indexOf('/* Mod changes'));
  ok(swapH.length > 200 && swapH.includes('PerkPanel.picks') && !/bungieAction|InsertSocketPlug/.test(swapH), 'roll card perk clicks: the shared checked path, no direct write');
  ok((sj.match(/InsertSocketPlugFree/g) || []).length === 1 && sj.indexOf('InsertSocketPlugFree') > sj.indexOf('/* Mod changes'), 'stream.js writes a socket only in the mod list (its own safeguards)');
  ok(/String\(ad\.itemInstanceId \|\| ''\) === String\(id\) && \+ad\.itemHash === \+hash/.test(sj), 'mod list: Bungie\'s answer counts only when it names this exact copy (instance id and hash), else the copy is read');
  ok(/role: null/.test(pp) && !/prev\.dr/.test(pp), 'a change off My Weapons never carries the last scan\'s duplicate role over');
  // 05H readonly enforcement: the switch is perkEdit = not a read only page and perksOn()
  ok(/perkEdit = !ro && perksOn\(\)/.test(sj) && /perkEdit \? ' data-swap=/.test(sj) && !/[^.]perksOn\(\) \? ' data-swap=/.test(sj.replace(/perkEdit \? ' data-swap=/, '')), 'perk buttons are only clickable while perk changes are turned on (and never on a read only page)');
  const ap = idx.slice(idx.indexOf('async function applyPerks(i){'), idx.indexOf('async function runAction'));
  ok(!/pullTo|bungieAction|transfer\(/.test(ap), 'card and bulk Apply perks only open the review (no pull, no write)');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
