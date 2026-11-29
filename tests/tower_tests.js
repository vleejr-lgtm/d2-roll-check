// Tower notification engine tests (towerintel.js). Run: node tests/tower_tests.js  (e2e_tower.py runs it in CI)
// Fixtures here are SYNTHETIC: shaped like Bungie's GetVendors answer, built by hand to cover each rule. They are not
// live data. Real cases come from the Calibration export on the Tower page (Vendor Intelligence Diagnostics).
const T = require('../towerintel.js');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
const ZAV = 69482069, SHX = 3603221665, XUR = 2190858386, SAL = 895295461, BAN = 672118013, RAH = 2255782930;
const GLIM = 3159615086, DUST = 2817410917, COIN = 800069450, VENG = 101, CENG = 102, ICIPH = 105, XCIPH = 106, EXENG = 107;
const N = { [GLIM]: 'Glimmer', [DUST]: 'Bright Dust', [COIN]: 'Strange Coin', [VENG]: 'Vanguard Engram', [CENG]: 'Crucible Engram', [ICIPH]: 'Iron Cipher', [XCIPH]: 'Exotic Cipher', [EXENG]: 'Exotic Engram', 900: 'Pulse', 901: 'Exotic HC', 902: 'Iron Bow', 903: 'Shader', 904: 'Package' };
const nameOf = h => N[h] || 'Item ' + h;
const sale = (h, costs, extra) => Object.assign({ itemHash: h, costs: costs.map(([c, q]) => ({ itemHash: c, quantity: q })), saleStatus: 0, augments: 0 }, extra || {});
const V = (vh, name, sales, o) => Object.assign({ vh, name, def: { failureStrings: ['Your inventory is full.'] }, vc: { vendorHash: vh, enabled: true }, sales: Object.fromEntries(sales.map((s, i) => [i, s])), catOf: {}, salesKnown: true, mapIcon: '/m.png', visible: true }, o || {});
const FRI = Date.UTC(2026, 10, 27, 18), TUE_AFTER = Date.UTC(2026, 11, 1, 17, 30), WED = Date.UTC(2026, 11, 2, 12);
const build = (raw, have, now) => T.buildTower(raw, { nameOf, have: have || {}, now: now || FRI });
const st = (tw, vh) => tw.vendors.find(v => v.vh === vh);

console.log('1. bitmasks');
ok(JSON.stringify(T.decodeAugments(8 | 512 | 131072)) === JSON.stringify(['New', 'NexusAttention', 'Free']), 'combined augments decode to every flag', T.decodeAugments(8 | 512 | 131072));
ok(T.decodeAugments(1 << 22).includes('bit 4194304'), 'unknown augment bits stay visible as "bit N"', T.decodeAugments(1 << 22));
ok(JSON.stringify(T.decodeReward(2 | 8)) === JSON.stringify(['Earned', 'ClaimAllowed']), 'reward states decode as flags, not a single value');
ok(JSON.stringify(T.decodeSale(1 | 2)) === JSON.stringify(['NoInventorySpace', 'NoFunds']), 'sale status decodes as flags');

console.log('2. Zavala: rank rewards and engrams');
let tw = build([V(ZAV, 'Commander Zavala', [sale(900, [[VENG, 1], [GLIM, 500]])], { vc: { enabled: true, progression: { level: 9, progressionHash: 11, rewardItemStates: [6, 10] } } })], { [VENG]: 2, [GLIM]: 9000 });
let z = st(tw, ZAV);
ok(z.state === 'action' && z.reasons.some(r => /Rank reward ready/.test(r.t)), 'Earned + ClaimAllowed rank reward → action', z.reasons.map(r => r.t));
ok(z.reasons.some(r => /spend 2 Vanguard Engrams/.test(r.t)), 'an engram exchange that also costs Glimmer still counts (old costs.every bug)', z.reasons.map(r => r.t));
tw = build([V(ZAV, 'Commander Zavala', [], { vc: { enabled: true, progression: { level: 9, rewardItemStates: [2] } } })]);
z = st(tw, ZAV);
ok(z.state === 'block' && /can't be claimed/.test(z.reasons[0].t), 'Earned without ClaimAllowed → blocked, not "ready to claim"', z.reasons);
tw = build([V(ZAV, 'Commander Zavala', [], { vc: { enabled: true, progression: { level: 9, rewardItemStates: [6, 7, 3] } } })]);
z = st(tw, ZAV);
ok(z.state === 'idle' && z.status === 'No notification signal from Bungie' && z.ignored.some(x => /invisible/.test(x)), 'claimed and invisible rewards ignored; idle says "No notification signal from Bungie" (not "nothing to do")', [z.state, z.ignored]);

console.log('3. Xûr: Strange Coins and availability');
const xurRaw = () => [V(XUR, 'Xûr', [sale(901, [[COIN, 3], [GLIM, 1000]]), sale(903, [[COIN, 99]])])];
tw = build(xurRaw(), { [COIN]: 7, [GLIM]: 50000 }, FRI);
let x = st(tw, XUR);
ok(x.state === 'block' && !x.glow && x.reasons.some(r => /spend 7 Strange Coins/.test(r.t) && r.k === 'advice') && x.classes.director.tier === 'insufficient evidence', 'Strange Coins are an app advisory; being here with stock is insufficient evidence for a pulse', x.reasons.map(r => r.k + ': ' + r.t));
ok(x.xur.here && /schedule/.test(x.xur.src), 'here inside Fri 17:00 to Tue 17:00 UTC', x.xur);
tw = build(xurRaw(), { [COIN]: 7, [GLIM]: 50000 }, TUE_AFTER);
ok(st(tw, XUR).state === 'away', 'Tuesday 17:30 UTC: away, no glow even with coins');
tw = build(xurRaw(), {}, FRI);
ok(st(tw, XUR).state === 'idle' && !st(tw, XUR).glow && /insufficient evidence/.test(st(tw, XUR).status) && st(tw, XUR).ignored.some(x => /seen state/.test(x)), 'present with stock and nothing actionable: no pulse, "insufficient evidence", the limit explained', st(tw, XUR).state);
tw = build([V(XUR, 'Xûr', [sale(901, [[COIN, 3]])], { vc: { enabled: false } })], { [COIN]: 7 }, FRI);
ok(st(tw, XUR).state === 'away' && /live/.test(st(tw, XUR).xur.src), 'live enabled=false wins over the schedule');
ok(T.xurStatus(null, WED).arrives === Date.UTC(2026, 11, 4, 17), 'next arrival is Friday 17:00 UTC');

console.log('4. Shaxx and Iron Ciphers');
const raw4 = [V(SHX, 'Lord Shaxx', [sale(900, [[CENG, 1]])]), V(5570, 'Armor', [sale(902, [[ICIPH, 1]])], { mapIcon: '', visible: true })];
tw = build(raw4, { [ICIPH]: 7, [CENG]: 0 });
const s4 = st(tw, SHX);
ok(!s4.reasons.some(r => /Iron Cipher/.test(r.t)) && s4.state === 'idle', 'Iron Ciphers are NOT attributed to Shaxx when nothing links the screen to him', s4.reasons);
ok(tw.unmapped.some(u => u.name === 'Armor' && /ambiguous|no verified link/.test(u.why)), 'the Iron Cipher screen is listed as unmapped instead', tw.unmapped);
tw = build([...raw4, V(SAL, 'Lord Saladin', [sale(902, [[ICIPH, 1], [GLIM, 100]])])], { [ICIPH]: 7, [GLIM]: 1000 });
ok(st(tw, SAL).state === 'block' && !st(tw, SAL).glow && tw.grouping.some(g => g.childName === 'Armor' && g.parentName === 'Lord Saladin' && /currency only Lord Saladin/.test(g.why)), 'with Saladin present, the screen joins him through the currency only he charges (an affordable exchange is an advisory, no glow)', tw.grouping);

console.log('5. sub vendor mapping');
const raw5 = [V(ZAV, 'Commander Zavala', [sale(900, [[GLIM, 10]])], { vc: { enabled: true, progression: { progressionHash: 77, rewardItemStates: [] } } }),
  V(5550, 'Weekly: Vanguard Arms Rewards', [sale(904, [], { augments: 131072 })], { mapIcon: '', visible: false }),
  V(5551, 'Reputation Rewards', [sale(904, [], { augments: 2 })], { mapIcon: '', visible: false, vc: { enabled: true, progression: { progressionHash: 77, rewardItemStates: [] } } }),
  V(5552, 'Trials Engram Focusing', [sale(900, [[XCIPH, 1]])], { mapIcon: '', visible: false })];
tw = build(raw5);
const g = n => tw.grouping.find(x => x.childName === n);
ok(g('Reputation Rewards') && g('Reputation Rewards').conf === 'high' && /reputation track/.test(g('Reputation Rewards').why), 'same reputation track → high confidence link', g('Reputation Rewards'));
ok(g('Weekly: Vanguard Arms Rewards') && /keyword/.test(g('Weekly: Vanguard Arms Rewards').why), 'unambiguous keyword "Vanguard" → Zavala, medium confidence');
ok(!g('Trials Engram Focusing') && tw.unmapped.some(u => u.name === 'Trials Engram Focusing'), '"Trials" alone is ambiguous: unmapped, shown in diagnostics');
z = st(tw, ZAV);
ok(z.state === 'action' && z.reasons.some(r => /Free item/.test(r.t) && /Weekly/.test(r.t)), 'free reward on the weekly sub screen lights Zavala, and says where it came from', z.reasons.map(r => r.t));

console.log('6. item flags');
tw = build([V(BAN, 'Banshee-44', [sale(900, [[GLIM, 10]], { augments: 16 | 64 | 4096 }), sale(903, [[GLIM, 10]], { augments: 128 | 131072 })])], { [GLIM]: 99999 });
let b = st(tw, BAN);
ok(b.state === 'idle', 'Featured, OnSale, DailyOffer and an Owned free item do not glow', b.reasons);
ok(b.ignored.some(x => /Featured/.test(x)) && b.ignored.some(x => /DailyOffer/.test(x)), 'presentation flags listed as ignored signals');
tw = build([V(BAN, 'Banshee-44', [sale(900, [[GLIM, 10]], { augments: 512 })])], { [GLIM]: 99999 });
b = st(tw, BAN);
ok(b.state === 'new' && b.reasons[0].src === 'sale augments: NexusAttention' && /inferred/.test(b.reasons[0].conf), 'NexusAttention is an inferred notification (the flag\'s meaning is not documented)', b.reasons);
tw = build([V(BAN, 'Banshee-44', [sale(900, [[GLIM, 10]], { augments: 8 })])], { [GLIM]: 99999 });
ok(st(tw, BAN).state === 'new', 'New only → new stock state');
tw = build([V(BAN, 'Banshee-44', [sale(900, [], { augments: 2, saleStatus: 1, failureIndexes: [0] })])]);
b = st(tw, BAN);
ok(b.state === 'block' && /inventory is full/.test(b.reasons[0].t), 'blocked reward uses the vendor\'s own failure text', b.reasons);

console.log('7. currencies');
tw = build([V(BAN, 'Banshee-44', [sale(900, [[GLIM, 10]])]), V(RAH, 'Master Rahool', [sale(903, [[DUST, 10]])])], { [GLIM]: 1e6, [DUST]: 1e5 });
ok(tw.vendors.every(v => v.state === 'idle'), 'Glimmer and Bright Dust never make a vendor glow');
const many = [1, 2, 3].map(i => V(9000 + i, 'Vendor ' + i, [sale(900, [[555, 5]])]));
tw = build(many, { 555: 100 });
ok(tw.common.includes(555) && tw.vendors.every(v => v.state === 'idle'), 'a currency 3 vendors charge counts as common', tw.common);
tw = build([V(RAH, 'Master Rahool', [sale(901, [[EXENG, 1], [GLIM, 100]])])], { [EXENG]: 1, [GLIM]: 50 });
const r7 = st(tw, RAH);
ok(r7.state === 'block' && /need 100 Glimmer/.test(r7.reasons[0].t), 'holding the engram but short on Glimmer → blocked with what is missing', r7.reasons);
const bal = T.balances({ profileCurrencies: { data: { items: [{ itemHash: GLIM, quantity: 500 }] } },
  profileInventory: { data: { items: [{ itemHash: COIN, quantity: 4, bucketHash: 1469714392 }, { itemHash: COIN, quantity: 9, bucketHash: 138197802 }, { itemHash: GLIM, quantity: 500 }] } },
  characterInventories: { data: { c1: { items: [{ itemHash: COIN, quantity: 3 }] } } } }, null, 'c1');
ok(bal.have[GLIM] === 500 && bal.src[GLIM] === 'profile currencies', 'Glimmer counted once even though it shows in two components', bal);
ok(bal.have[COIN] === 7 && /profile \+ character/.test(bal.src[COIN]), 'coins: profile + character, vault copies excluded', bal);
const bal2 = T.balances({ profileCurrencies: { data: { items: [{ itemHash: GLIM, quantity: 500 }] } } }, { currencyLookups: { data: { itemQuantities: { [GLIM]: 499, [COIN]: 2 } } } }, 'c1');
ok(bal2.have[GLIM] === 499 && bal2.src[COIN] === 'vendor currency lookup' && bal2.lookup, 'the vendor currency lookup (component 600) is preferred when present', bal2);

console.log('8. missing data');
tw = build([V(ZAV, 'Commander Zavala', [], { salesKnown: false })]);
z = st(tw, ZAV);
ok(z.state === 'unknown' && /Vendor status unavailable/.test(z.status) && !/No actionable/.test(z.status), 'no sales data → "Vendor status unavailable", never "nothing to collect"', z.status);
tw = build([V(ZAV, 'Commander Zavala', [], { vc: null })]);
ok(st(tw, ZAV).missing.includes('vendor component (400)'), 'missing vendor component reported');
ok(T.identify(424242, 'Commander Zavala').by === 'name' && T.identify(ZAV, 'X').by === 'hash', 'vendor identified by hash first, name as fallback');

console.log('9. duplicates across screens');
tw = build([V(ZAV, 'Commander Zavala', [sale(900, [[VENG, 1]])]), V(5553, 'Vanguard Engram Focusing', [sale(900, [[VENG, 1]])], { mapIcon: '', visible: false })], { [VENG]: 2 });
z = st(tw, ZAV);
ok(z.reasons.filter(r => /Vanguard Engram/.test(r.t) && /spend/.test(r.t)).length === 1, 'the same exchange on the pin and its sub screen is one reason', z.reasons.map(r => r.t));

console.log('10. diagnostics are sanitized');
const d = T.diagnostics(tw, { manifest: 'm1', characterClass: 'Warlock', at: FRI });
const txt = JSON.stringify(d);
ok(d.kind === 'd2rc-tower-diagnostics' && d.vendors[0].items[0].augmentsDecoded, 'raw and decoded flags in the export');
ok(!/membership|characterId|token|apiKey|Bearer|bungieName/i.test(txt), 'no ids, tokens or names in the export');

console.log('11. calibration');
tw = build(xurRaw(), {}, FRI);
tw = build(xurRaw(), {}, TUE_AFTER); const cal = T.calibrate(tw, { [XUR]: 'glow' });
ok(cal[0] && !cal[0].match && cal[0].defect === 'classification' && cal[0].possibleReasons.length, 'in game pulsing, page not (away): mismatch report with possible reasons', cal);
tw = build([V(XUR, 'Xûr', [sale(901, [[COIN, 3]], { augments: 8 })])], { [COIN]: 7 }, FRI);
ok(T.calibrate(tw, { [XUR]: 'glow' })[0].match, 'matching observation recorded as a match (new stock flagged by Bungie)');

console.log('12. live validation fixes (Nov 28): services, mixed costs, failures, missing stock, sub screens, engrams');
const MAT = 120, SHARD = 1022552290, ASC = 121; N[MAT] = 'Spoils'; N[ASC] = 'Ascendant Shard';
// Rahool shaped: Materials Exchange (common currency only, open), Focused Decoding (needs Exotic Ciphers you don't hold)
const rah = (have) => build([V(RAH, 'Master Rahool', [sale(904, [[GLIM, 1000], [SHARD, 10]]), sale(901, [[XCIPH, 1], [GLIM, 10000]]), sale(902, [[XCIPH, 1], [SHARD, 50]])],
  { catOf: { 0: 'Materials Exchange', 1: 'Focused Decoding', 2: 'Focused Decoding' } })], have);
let r12 = st(rah({ [GLIM]: 50000, [SHARD]: 400, [XCIPH]: 0 }), RAH);
const svc = n => r12.services.find(x => x.name === n);
ok(svc('Materials Exchange').status === 'open' && svc('Focused Decoding').status === 'blocked', 'services tracked separately: Materials Exchange open, Focused Decoding blocked', r12.services);
ok(svc('Focused Decoding').needs.some(w => /need 1 Exotic Cipher, you have 0/.test(w)), 'blocked service names the missing requirement', svc('Focused Decoding').needs);
ok(r12.state === 'idle' && !r12.glow, 'common currency only + no cipher: no glow, nothing forced', r12.state);
r12 = st(rah({ [GLIM]: 50000, [SHARD]: 400, [XCIPH]: 1 }), RAH);
ok(r12.state === 'block' && !r12.glow && r12.reasons.some(r => /^Focused Decoding: you can spend 1 Exotic Cipher/.test(r.t) && r.k === 'advice'), 'mixed cost (cipher + Glimmer) affordable: an app advisory naming the service, no glow', r12.reasons.map(r => r.t));
r12 = st(rah({ [GLIM]: 50, [SHARD]: 400, [XCIPH]: 1 }), RAH);
ok(r12.state === 'block' && svc('Focused Decoding').status === 'ready' && !r12.glow, 'one exchange short on Glimmer, the other affordable: the service is ready, still only an advisory', r12.reasons.map(r => r.t));
r12 = st(rah({ [GLIM]: 50, [SHARD]: 0, [XCIPH]: 1 }), RAH);
ok(r12.state === 'block' && r12.reasons.filter(r => r.k === 'block').length === 1, 'every cipher exchange short on a common currency: one amber reason, not one per item', r12.reasons.map(r => r.t));
ok(new Set(r12.reasons.map(r => r.t)).size === r12.reasons.length, 'no duplicate messages');
// failureIndexes / unlock statuses with saleStatus 0
let f12 = st(build([V(ZAV, 'Commander Zavala', [sale(900, [[VENG, 1]], { failureIndexes: [0] })])], { [VENG]: 3 }), ZAV);
ok(f12.state === 'block' && f12.items[0].blocked && /inventory is full/.test(f12.items[0].why.join()), 'failureIndexes with saleStatus 0 is blocked (vendor failure text used)', f12.items[0]);
f12 = st(build([V(ZAV, 'Commander Zavala', [sale(900, [[VENG, 1]], { unlockStatuses: [{ unlockHash: 1, isSet: false }] })])], { [VENG]: 3 }), ZAV);
ok(f12.state === 'block' && /Locked/.test(f12.items[0].why.join()), 'an unlock that is not set blocks the exchange');
f12 = st(build([V(ZAV, 'Commander Zavala', [sale(900, [[VENG, 5]], { saleStatus: 2 })])], { [VENG]: 3 }), ZAV);
ok(!f12.items[0].why.some(w => /Not enough currency/.test(w)) && f12.items[0].short.length === 1, '"Not enough currency" dropped when the exact shortfall is shown', f12.items[0].why);
// claimable reward
f12 = st(build([V(ZAV, 'Commander Zavala', [sale(904, [], { augments: 131072 })])]), ZAV);
ok(f12.state === 'action' && f12.counts.claimable === 1, 'free, not owned, no failure → claimable reward');
f12 = st(build([V(ZAV, 'Commander Zavala', [sale(904, [], { augments: 131072 | 128 })])]), ZAV);
ok(f12.state === 'idle', 'free but already owned → not a reward');
// cosmetic stock priced in tokens you hold none of: the service is "closed", one quiet line, no per-token shortfall list
r12 = st(rah({ [GLIM]: 50000, [SHARD]: 400 }), RAH);
{ const tw2 = build([V(RAH, 'Master Rahool', [sale(904, [[GLIM, 1]]), sale(903, [[777, 1]]), sale(903, [[778, 1]]), sale(903, [[779, 1]])], { catOf: { 0: 'Materials Exchange', 1: 'Ornaments', 2: 'Ornaments', 3: 'Ornaments' } })], { [GLIM]: 10 });
  const orn = st(tw2, RAH).services.find(x => x.name === 'Ornaments');
  ok(orn.status === 'closed' && orn.needs.length === 1 && /3 currencies you hold none of/.test(orn.needs[0]) && st(tw2, RAH).state === 'idle', 'zero-balance token stock: service closed, one summary line, no amber', orn); }
// incorrectly classified currency: a cosmetic token you hold none of never lights or blocks anything
f12 = st(build([V(BAN, 'Banshee-44', [sale(903, [[777, 1]]), sale(903, [[778, 1]]), sale(903, [[779, 1]])])], {}), BAN);
ok(f12.state === 'idle' && !f12.reasons.length, 'zero balance cosmetic currencies: no reason, no glow', f12.reasons);
// missing stock list for one vendor only
tw = build([V(ZAV, 'Commander Zavala', [], { noSales: true }), V(SHX, 'Lord Shaxx', [])]);
ok(st(tw, ZAV).state === 'unknown' && st(tw, SHX).state === 'idle', 'stock list missing for one vendor → that vendor unknown, the others unaffected', [st(tw, ZAV).state, st(tw, SHX).state]);
ok(st(tw, ZAV).conf === 'low', 'unknown state has low confidence');
// sub screen with no location (hidden weekly track) folds into its pin; an unlinked one is not a pin
tw = build([V(ZAV, 'Commander Zavala', []), V(5560, 'Weekly: Vanguard Arms Rewards', [sale(904, [], { augments: 131072 })], { mapIcon: '', visible: false, subOnly: true }),
  V(5561, 'Seasonal Ledger', [sale(904, [], { augments: 131072 })], { mapIcon: '/x.png', subOnly: true })]);
ok(st(tw, ZAV).state === 'action' && st(tw, ZAV).reasons.some(r => /Weekly: Vanguard Arms Rewards/.test(r.t)), 'location-less weekly track joins Zavala and lights him', st(tw, ZAV).reasons);
ok(!tw.vendors.some(v => v.vh === 5561) && tw.unmapped.some(u => u.name === 'Seasonal Ledger'), 'a location-less vendor with no link never becomes a pin, it is listed as unmapped');
// engrams waiting (inferred)
const prof = { characterInventories: { data: { c1: { items: [{ itemHash: EXENG, bucketHash: T.ENGRAM_BUCKET, quantity: 1 }, { itemHash: 5, bucketHash: 1 }] } } } };
ok(T.engramCount(prof, 'c1') === 1, 'engram count reads the Engrams bucket only');
f12 = st(T.buildTower([V(RAH, 'Master Rahool', [])], { nameOf, have: {}, now: FRI, engrams: 1 }), RAH);
ok(f12.state === 'new' && f12.glow && /inferred/.test(f12.reasons[0].conf) && f12.conf === 'medium', 'engrams in inventory: inferred Rahool notification, medium confidence', f12.reasons);
// state priority documented: away > action (confirmed) > new (inferred) > block (advisory) > unknown > idle
tw = build([V(ZAV, 'Commander Zavala', [sale(900, [[VENG, 1]]), sale(901, [[VENG, 9]]), sale(902, [], { augments: 8 })], { vc: { enabled: true, progression: { level: 9, progressionHash: 11, rewardItemStates: [10] } } })], { [VENG]: 2 });
ok(st(tw, ZAV).state === 'action' && st(tw, ZAV).reasons.map(r => r.k).join(',') === 'action,new,advice', 'confirmed outranks inferred, inferred outranks advisory; reasons in that order', st(tw, ZAV).reasons.map(r => r.k));
tw = build([V(ZAV, 'Commander Zavala', [sale(902, [], { augments: 8 })], { noSales: false })]);
ok(st(tw, ZAV).state === 'new' && T.INDICATOR.new === 'cyan' && T.INDICATOR.block === 'advisory' && T.INDICATOR.action === 'green' && T.INDICATOR.unknown === 'unknown' && T.PULSES.green && T.PULSES.cyan && !T.PULSES.advisory, 'indicator per state: confirmed green, inferred cyan (both pulse), advisory no pulse, unknown dashed');
// calibration rows: evidence, currencies held, defect type
tw = rah({ [GLIM]: 50, [SHARD]: 0, [XCIPH]: 1 });
let c12 = T.calibrate(tw, { [RAH]: 'pulse' }, { [RAH]: 'advisory' }, { [XCIPH]: 1 })[0];
ok(!c12.match && c12.defect === 'classification' && c12.evidence.length && c12.currencies[0].have === 1 && c12.missingRequirements.length && c12.possibleReasons.some(x => /advisory/.test(x)), 'calibration row: classification defect with evidence, held currency, missing requirement, and the advisory named as not a pulse', c12);
c12 = T.calibrate(tw, { [RAH]: 'none' }, { [RAH]: 'green' }, {})[0];
ok(!c12.match && /^rendering/.test(c12.defect), 'advisory decided but a pulse drawn → rendering defect', c12.defect);
ok(T.calibrate(tw, { [RAH]: 'none' }, { [RAH]: 'advisory' }, {})[0].match && T.calibrate(tw, { [RAH]: 'noglow' }, { [RAH]: 'advisory' }, {})[0].match, 'Rahool with materials but no engram: not pulsing in game = advisory only = match (old "noglow" reports too)');

console.log('13. map accuracy and Director style indicators (Nov 28 corrective)');
// placement: every registry spot is a percent of the 16:9 map; Xûr sits in the Bazaar zone, not the lower Courtyard
const vx = T.VENDORS.find(v => v.key === 'xur');
ok(T.inZone(vx.pos, 'bazaar') && !T.inZone(vx.pos, 'courtyard') && vx.at === 'icon', 'Xûr default spot is in the Bazaar, at his IX icon', vx);
// calibration fixture: icon centres measured on the owner's In-Game-Tower.png (2000 x 933 crop) and the fitted transform
// game px = (-336.04 + 23.398 x, -325.14 + 13.084 y). Every positively identified vendor must land within 0.15 % of its pin.
const GAME = { rahool: [766, 444], banshee: [700, 585], tess: [990, 533], shaxx: [710, 705], zavala: [943, 775], xur: [271, 120], saint14: [1811, 268], ikora: [118, 393],
  lostlights: [790, 583], seasonspast: [790, 516], questarchive: [996, 402] };
const off = Object.entries(GAME).map(([k, [gx, gy]]) => { const v = T.VENDORS.find(x => x.key === k); return [k, Math.max(Math.abs((gx + 336.04) / 23.398 - v.pos[0]), Math.abs((gy + 325.14) / 13.084 - v.pos[1]))]; });
ok(off.every(([, d]) => d < .15), 'every identified vendor matches its in-game icon within 0.15 % of the map', off.map(([k, d]) => k + ' ' + d.toFixed(3)));
ok(T.VENDORS.find(v => v.key === 'amanda').at === 'guess' && ['ada', 'hawthorne', 'drifter'].every(k => T.VENDORS.find(v => v.key === k).at === 'icon'), 'Ada-1, Hawthorne and the Drifter verified by their glyph on the Nov 29 screenshot; Amanda still a guess');
ok(T.inZone(T.VENDORS.find(v => v.key === 'saint14').pos, 'hangar') && T.inZone(T.VENDORS.find(v => v.key === 'ikora').pos, 'bazaar'), 'Saint-14 in the Hangar, Ikora in the Bazaar');
ok(T.identify(1, 'Monument to Lost Lights').id.key === 'lostlights' && T.identify(1, 'Quest Archive').by === 'name', 'archives without a verified hash are found by name');
ok(T.VENDORS.every(v => v.pos[0] >= 0 && v.pos[0] <= 100 && v.pos[1] >= 0 && v.pos[1] <= 100 && ['icon', 'glow', 'guess', 'edge', 'zone'].includes(v.at)), 'every registry spot is a map percent with a provenance tag');
ok(['zavala', 'shaxx', 'banshee', 'rahool', 'tess', 'lostlights', 'seasonspast', 'questarchive'].every(k => T.inZone(T.VENDORS.find(v => v.key === k).pos, 'courtyard')), 'icon-measured Courtyard vendors sit inside the Courtyard landmark');
ok(T.VENDORS.filter(v => v.at === 'edge').every(v => v.pos[0] < 5), 'off-map vendors stay on the left edge');
ok(T.LANDMARKS.length === 2 && T.LANDMARKS.every(m => m.kind === 'landing') && T.inZone(T.LANDMARKS[0].pos, 'courtyard') && Math.abs((889 + 336.04) / 23.398 - T.LANDMARKS[0].pos[0]) < .15 && T.LANDMARKS[1].key === 'annex-lz', 'two verified landing zones (Courtyard, Annex), non vendor markers');
// Xûr present / absent
let x13 = st(build([V(XUR, 'Xûr', [sale(901, [[COIN, 3]])])], { [COIN]: 5 }, Date.UTC(2026, 10, 28, 20)), XUR);
ok(x13.state === 'block' && !x13.glow && x13.xur.here && x13.reasons.some(r => r.k === 'advice'), 'Saturday: Xûr here, coins to spend are an advisory: no pulse', x13.state);
x13 = st(build([V(XUR, 'Xûr', [sale(901, [[COIN, 3]])])], { [COIN]: 5 }, Date.UTC(2026, 11, 2, 12)), XUR);
ok(x13.state === 'away' && !x13.glow, 'Wednesday: Xûr absent, no glow even with coins', x13.state);
// duplicate pins: an unregistered screen with its own map icon whose name points at a vendor folds into that vendor
tw = build([V(XUR, 'Xûr', [sale(901, [[COIN, 3]])]), V(7001, 'Xûr\'s Strange Gear Offers', [sale(903, [[COIN, 1]])]), V(7002, 'Lord Shaxx', [], { mapIcon: '/m.png' }), V(SHX, 'Lord Shaxx', [])], { [COIN]: 5 }, FRI);
ok(!tw.vendors.some(v => v.vh === 7001) && tw.folded.some(f => f.vh === 7001 && f.into === 'Xûr') && st(tw, XUR).subs.some(s => s.vh === 7001), 'Strange Gear screen with its own map icon joins Xûr, no second pin', tw.folded);
ok(tw.vendors.filter(v => v.key === 'shaxx').length === 1 && st(tw, SHX), 'a name-only twin of a hash-matched vendor is not a second pin', tw.vendors.map(v => v.name));
ok(tw.vendors.some(v => v.vh === 7001) === false && tw.vendors.length === 2, 'two pins for two vendors');
// mixed services: one ready and one blocked on the same vendor: action, both listed with their own status
tw = build([V(ZAV, 'Commander Zavala', [sale(900, [[VENG, 1]]), sale(901, [[XCIPH, 1], [GLIM, 99999]])], { catOf: { 0: 'Vanguard Engram', 1: 'Exotic Focusing' } })], { [VENG]: 2, [XCIPH]: 1, [GLIM]: 10 });
z = st(tw, ZAV);
const svc13 = Object.fromEntries(z.services.map(s => [s.name, s.status]));
ok(z.state === 'block' && !z.glow && svc13['Vanguard Engram'] === 'ready' && svc13['Exotic Focusing'] === 'blocked', 'open service + blocked service: advisories only (no game glow), Vanguard Engram ready, Exotic Focusing blocked', svc13);
ok(z.reasons.some(r => r.k === 'block' && /Exotic Cipher/.test(r.t)) && z.services.find(s => s.name === 'Exotic Focusing').needs.some(n => /Glimmer/.test(n)), 'the blocked service keeps its own reason and shortfall');
// missing evidence stays Unknown, never "nothing to do"
ok(st(build([V(ZAV, 'Commander Zavala', [], { vc: null })]), ZAV).state === 'unknown', 'no vendor component → unknown');
ok(st(build([V(ZAV, 'Commander Zavala', [], { noSales: true })]), ZAV).state === 'unknown', 'no stock list for this vendor → unknown');
ok(st(build([V(ZAV, 'Commander Zavala', [], { salesKnown: false })]), ZAV).state === 'unknown', 'no sales component → unknown, not "nothing to do"');
// rank at cap: the game likely offers a rank reset; Bungie has no field: an inferred notification
z = st(build([V(ZAV, 'Commander Zavala', [], { vc: { enabled: true, progression: { level: 16, levelCap: 16, rewardItemStates: [] } } })]), ZAV);
ok(z.state === 'new' && z.glow && z.reasons.some(r => r.key === 'cap' && /inferred/.test(r.conf)), 'rank at its cap: inferred notification (rank reset), labelled inferred', z.reasons);
// which indicators move
ok(T.MOTION.green === 'director' && T.MOTION.cyan === 'director' && T.MOTION.advisory === 'static' && T.MOTION.none === 'static' && T.MOTION.unknown === 'static', 'confirmed and inferred pulse Director style; the app advisory, neutral and unknown never move');

console.log('14. Task 03B: Director notification vs vendor intelligence (owner report Nov 29)');
// Rahool holds upgrade materials, no Exotic Engram: in game NOT pulsing. The page used to draw an amber glow.
const PRISM = 108, ASC3 = 109;
N[PRISM] = 'Enhancement Prism'; N[ASC3] = 'Ascendant Shard';
const rahRaw = () => [V(RAH, 'Master Rahool', [sale(950, [[PRISM, 1], [EXENG, 1]]), sale(951, [[ASC3, 1], [EXENG, 1]])], { catOf: { 0: 'Advanced Decryption', 1: 'Precision Decryption' } })];
let r14 = st(T.buildTower(rahRaw(), { nameOf, have: { [PRISM]: 83, [ASC3]: 29, [EXENG]: 0 }, now: FRI, engrams: 0 }), RAH);
ok(r14.state === 'block' && !r14.glow && r14.advisory && r14.classes.director.tier === 'none', 'Rahool with 83 Prisms and 29 Ascendant Shards but no Exotic Engram: advisory only, no Director notification', [r14.state, r14.classes.director]);
ok(r14.classes.advisory.some(t => /83 Enhancement Prisms but can't use it: need 1 Exotic Engram/.test(t)) && r14.classes.blockedPurchases === 2, 'the blocked purchase stays visible in the vendor details', r14.classes.advisory);
ok(T.calibrate({ vendors: [r14] }, { [RAH]: 'none' }, { [RAH]: 'advisory' }, {})[0].match, 'calibration: Rahool not pulsing in game = what the page shows');
r14 = st(T.buildTower(rahRaw(), { nameOf, have: { [PRISM]: 83, [EXENG]: 1 }, now: FRI, engrams: 1 }), RAH);
ok(r14.state === 'new' && r14.glow && r14.reasons[0].key === 'engrams', 'with an engram to decrypt: inferred notification first, the purchases stay advisories', r14.reasons.map(r => r.k + ': ' + r.t));
// Zavala pulsing in game: unclaimed rank reward from character progressions (202) when the vendor copy says nothing
let z14 = st(T.buildTower([V(ZAV, 'Commander Zavala', [], { vc: { enabled: true, progression: { level: 9, progressionHash: 77, rewardItemStates: [6] } } })],
  { nameOf, have: {}, now: FRI, progressions: { 77: { level: 9, levelCap: 16, rewardItemStates: [6, 10] } } }), ZAV);
ok(z14.state === 'action' && z14.reasons[0].src.startsWith('character progressions (202)') && z14.classes.claimableRewards === 1, 'Zavala: the character\'s own progression (202) shows an unclaimed rank reward → confirmed notification', z14.reasons);
z14 = st(T.buildTower([V(ZAV, 'Commander Zavala', [], { vc: { enabled: true, progression: { level: 16, levelCap: 16, progressionHash: 77, rewardItemStates: [6] } } })], { nameOf, have: {}, now: FRI }), ZAV);
ok(z14.state === 'new' && z14.classes.reputation.atCap && z14.classes.director.tier === 'inferred', 'Zavala at the rank cap: inferred (rank reset), never "nothing to do"', z14.classes);
// Xûr pulsing in game while the registry screen is disabled and his live screen is folded in
let x14 = T.buildTower([V(XUR, 'Xûr', [], { vc: { enabled: false } }), V(9901, 'Xûr\'s Strange Gear Offers', [sale(901, [[COIN, 3]])], { mapIcon: '', visible: true, subOnly: true, vc: { enabled: true } })], { nameOf, have: { [COIN]: 2 }, now: Date.UTC(2026, 10, 29, 20) });
let xv = st(x14, XUR);
ok(xv.xur.here && /live: Xûr's Strange Gear Offers is enabled/.test(xv.xur.src) && xv.state !== 'away' && !xv.glow && xv.classes.director.tier === 'insufficient evidence', 'Xûr: a disabled registry screen does not make him away while his live screen is enabled (Sunday); present alone is insufficient evidence, no pulse', [xv.state, xv.xur]);
x14 = T.buildTower([V(XUR, 'Xûr', [], { vc: { enabled: false } }), V(9901, 'Xûr\'s Strange Gear Offers', [sale(901, [[COIN, 3]])], { mapIcon: '', visible: true, subOnly: true, vc: { enabled: true } })], { nameOf, have: {}, now: WED });
ok(st(x14, XUR).state === 'away', 'outside his window he is away whatever the screens say');
// vendors with nothing: neutral, data complete
let n14 = st(build([V(BAN, 'Banshee-44', [sale(900, [[GLIM, 100]])])], { [GLIM]: 10 }), BAN);
ok(n14.state === 'idle' && !n14.glow && n14.status === 'No notification signal from Bungie' && n14.classes.data === 'complete', 'a vendor with nothing for you: neutral, "no notification signal", data complete');
// missing sub screen stock / unknown and stale
let u14 = st(build([V(BAN, 'Banshee-44', [], { noSales: true })]), BAN);
ok(u14.state === 'unknown' && /stock list/.test(u14.classes.data), 'missing stock list: unknown (never neutral)', u14.classes.data);
ok(!build([V(BAN, 'Banshee-44', [], { vc: null })]).vendors[0].glow && build([V(BAN, 'Banshee-44', [], { vc: null })]).vendors[0].state === 'unknown', 'no vendor component: unknown, no glow');
// character switching: the same vendor answers differently per character (engrams are per character)
const raR = () => [V(RAH, 'Master Rahool', [])];
ok(st(T.buildTower(raR(), { nameOf, have: {}, now: FRI, engrams: 2 }), RAH).state === 'new' && st(T.buildTower(raR(), { nameOf, have: {}, now: FRI, engrams: 0 }), RAH).state === 'idle', 'character switch: engrams on one character only light Rahool for that character');
// daily / weekly reset: Xûr's window and the next arrival
ok(T.xurStatus(null, Date.UTC(2026, 11, 1, 16, 59)).here && !T.xurStatus(null, Date.UTC(2026, 11, 1, 17, 0)).here, 'weekly reset: Xûr leaves at Tuesday 17:00 UTC exactly');
// pulsing vs neutral rendering, advisories separated from Director notifications
ok(T.MOTION[T.INDICATOR.block] === 'static' && T.MOTION[T.INDICATOR.new] === 'director' && T.MOTION[T.INDICATOR.action] === 'director' && T.MOTION[T.INDICATOR.idle] === 'static', 'only confirmed and inferred notifications pulse; advisories and neutral never move');
const d14 = T.diagnostics({ vendors: [r14], unmapped: [], grouping: [], folded: [], common: [] }, { at: FRI, characterClass: 'Warlock', resetPassed: false, components: '102,103,200,201,202,205,300 / 400,401,402,600' });
ok(d14.vendors[0].director && d14.vendors[0].classes && d14.refreshedAt && d14.components && !/membership|token|bnet/i.test(JSON.stringify(d14)), 'diagnostics export: Director tier, classifications, refresh time, components; nothing identifying', d14.vendors[0].director);

console.log('15. Task 03B lifecycle: notifications follow the account state on every read');
// one vendor read per step, the same character; rank states: 10 = Earned + ClaimAllowed, 6 = Earned + Claimed
const zav = (states, o) => T.buildTower([V(ZAV, 'Commander Zavala', [sale(900, [[GLIM, 10]])], { vc: { enabled: true, progression: Object.assign({ level: 9, levelCap: 16, progressionHash: 77, rewardItemStates: states }, o || {}) } })], { nameOf, have: {}, now: FRI });
let t0 = zav([10]), t1 = zav([6]);
let ch = T.transitions(t0, t1);
ok(st(t0, ZAV).glow && !st(t1, ZAV).glow && ch[0].change === 'stopped' && ch[0].cleared[0].why === 'rank reward claimed', 'reward available → claimed → the pulse stops, "rank reward claimed"', ch);
ok(T.buildTower([], {}).vendors.length === 0 && st(t1, ZAV).state === 'idle', 'after the claim: neutral, out of the attention count');
t0 = zav([6], { level: 16 }); t1 = zav([6], { level: 0, currentResetCount: 3 });
const t0r = zav([6], { level: 16, currentResetCount: 2 });
ch = T.transitions(t0r, t1);
ok(st(t0, ZAV).state === 'new' && st(t1, ZAV).state === 'idle' && ch[0].change === 'stopped' && ch[0].resetConfirmed && /rank reset/.test(ch[0].cleared[0].why), 'rank capped → reset (Bungie\'s reset count went up, rank below the cap) → the notification stops', ch);
t0 = zav([10, 10]); t1 = zav([6, 10]);
ch = T.transitions(t0, t1);
ok(st(t1, ZAV).glow && st(t1, ZAV).state === 'action' && !ch.some(c => c.change === 'stopped'), 'two rewards outstanding → one claimed → the notification stays', [st(t1, ZAV).state, ch]);
const t2 = zav([6, 6]);
ok(!st(t2, ZAV).glow && T.transitions(t1, t2)[0].change === 'stopped', 'all rewards claimed → the notification stops');
const t3 = zav([6, 6, 10]);
ch = T.transitions(t2, t3);
ok(st(t3, ZAV).glow && ch[0].change === 'started' && ch[0].added.length === 1, 'a new reward becomes available → the notification starts', ch);
// engrams collected (decrypted or moved): Rahool clears
const rah2 = n => T.buildTower([V(RAH, 'Master Rahool', [])], { nameOf, have: {}, now: FRI, engrams: n });
ch = T.transitions(rah2(2), rah2(0));
ok(ch[0].change === 'stopped' && /engrams/.test(ch[0].cleared[0].why), 'engrams decrypted → Rahool stops', ch);
// a free item collected: the item is Owned now
const free = owned => T.buildTower([V(BAN, 'Banshee-44', [sale(900, [], { augments: 131072 | (owned ? 128 : 0) })])], { nameOf, have: {}, now: FRI });
ch = T.transitions(free(false), free(true));
ok(ch[0].change === 'stopped' && ch[0].cleared[0].why === 'free item collected', 'free item claimed → the notification stops');
// Xûr present, nothing actionable: no unsupported pulse, ever
const xa = T.buildTower([V(XUR, 'Xûr', [sale(901, [[COIN, 3]]), sale(902, [[GLIM, 5]])])], { nameOf, have: { [COIN]: 9, [GLIM]: 99 }, now: Date.UTC(2026, 10, 29, 20) });
ok(!st(xa, XUR).glow && st(xa, XUR).classes.director.tier === 'insufficient evidence' && T.MOTION[T.INDICATOR[st(xa, XUR).state]] === 'static', 'Xûr present, sells items, takes your coins: no pulse (insufficient evidence)', st(xa, XUR).classes.director);
// missing or stale data: unknown, never "nothing to do"
ok(st(T.buildTower([V(ZAV, 'Commander Zavala', [], { salesKnown: false, vc: null })], { nameOf, have: {}, now: FRI }), ZAV).state === 'unknown', 'missing vendor data → unknown');
// weekly reset: the same answer, recalculated after Tuesday 17:00 UTC (Xûr leaves; New stock from the reset starts a notification)
ok(st(T.buildTower([V(XUR, 'Xûr', [sale(901, [[COIN, 3]])])], { nameOf, have: {}, now: Date.UTC(2026, 11, 1, 17, 1) }), XUR).state === 'away', 'weekly reset: Xûr away right after Tuesday 17:00 UTC');
ch = T.transitions(zav([6]), T.buildTower([V(ZAV, 'Commander Zavala', [sale(900, [[GLIM, 10]], { augments: 8 })], { vc: { enabled: true, progression: { level: 9, levelCap: 16, progressionHash: 77, rewardItemStates: [6] } } })], { nameOf, have: {}, now: WED }));
ok(ch[0] && ch[0].change === 'started' && ch[0].added[0].key === 'new', 'after the reset, new stock flagged by Bungie starts a notification', ch);
// character switching: each character's own progression and engrams
const pr2 = { c1: { 77: { level: 9, levelCap: 16, rewardItemStates: [10] } }, c2: { 77: { level: 9, levelCap: 16, rewardItemStates: [6] } } };
const zc = cid => st(T.buildTower([V(ZAV, 'Commander Zavala', [], { vc: { enabled: true, progression: { level: 9, progressionHash: 77, rewardItemStates: [] } } })], { nameOf, have: {}, now: FRI, progressions: pr2[cid] }), ZAV);
ok(zc('c1').state === 'action' && zc('c2').state === 'idle', 'character switch: the Hunter with an unclaimed rank reward pulses, the Warlock without does not');
// an older answer never brings back a cleared notification
ok(T.newerRead('2026-11-29T20:00:05Z', '2026-11-29T20:01:00Z') && !T.newerRead('2026-11-29T20:01:00Z', '2026-11-29T20:00:05Z') && T.newerRead('', '2026-11-29T20:00:05Z'), 'an answer minted before the one shown is dropped (no stale restore)');
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
